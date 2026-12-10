// Worker tests: retries, backoff and restart safety. forward() is a fake that
// returns scripted results, and the clock is a variable we move by hand, so
// there is no network and no real waiting.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDb, insertEvent, getEvent, saveAttempt } = require("../src/db");
const { createWorker, backoff, MAX_BACKOFF_MS } = require("../src/worker");

// A fake forward(): each call uses the next scripted result. A number is an
// HTTP status; an Error is thrown like a network failure.
function scriptedForward(results) {
  const calls = [];
  async function forward(event) {
    const result = results[Math.min(calls.length, results.length - 1)];
    calls.push(event.id);
    if (result instanceof Error) throw result;
    return result;
  }
  forward.calls = calls;
  return forward;
}

function setup(results) {
  const db = openDb(":memory:");
  const clock = { time: 1_000_000 };
  const forward = scriptedForward(results);
  const worker = createWorker({
    db,
    forward,
    maxAttempts: 5,
    baseDelayMs: 1000,
    now: () => clock.time,
    random: () => 0.5, // fixed jitter so delays are predictable
    log: () => {},
  });
  insertEvent(db, { id: "evt_1", type: "lead.created", payload: {} }, clock.time);
  return { db, clock, forward, worker };
}

// Run attempts until the event is no longer pending, jumping the clock to
// each retry time. Returns the final row.
async function runUntilDone({ db, clock, worker }) {
  for (let round = 0; round < 20; round++) {
    await worker.tick();
    const row = getEvent(db, "evt_1");
    if (row.status !== "pending") return row;
    clock.time = row.next_attempt_at;
  }
  throw new Error("event never finished");
}

test("fails with 500, 503, then 200: delivered after 3 attempts", async () => {
  const ctx = setup([500, 503, 200]);
  const row = await runUntilDone(ctx);

  assert.equal(row.status, "delivered");
  assert.equal(row.attempts, 3);
  assert.equal(ctx.forward.calls.length, 3);
});

test("always failing: marked failed after exactly 5 attempts with last error", async () => {
  const ctx = setup([503]);
  const row = await runUntilDone(ctx);

  assert.equal(row.status, "failed");
  assert.equal(row.attempts, 5);
  assert.equal(row.last_error, "HTTP 503");
  assert.equal(ctx.forward.calls.length, 5);

  // A failed event is never picked up again.
  await ctx.worker.tick();
  assert.equal(ctx.forward.calls.length, 5);
});

test("network error counts as a failure and is retried", async () => {
  const ctx = setup([new Error("connect ECONNREFUSED"), 200]);

  await ctx.worker.tick();
  const afterError = getEvent(ctx.db, "evt_1");
  assert.equal(afterError.status, "pending");
  assert.equal(afterError.attempts, 1);
  assert.equal(afterError.last_error, "connect ECONNREFUSED");

  const row = await runUntilDone(ctx);
  assert.equal(row.status, "delivered");
  assert.equal(row.attempts, 2);
});

test("a retry waits for its backoff delay before running", async () => {
  const ctx = setup([500, 200]);
  await ctx.worker.tick(); // attempt 1 fails

  // With base 1000 ms and jitter 0.5, attempt 1's delay is 500 ms.
  const row = getEvent(ctx.db, "evt_1");
  assert.equal(row.next_attempt_at, ctx.clock.time + 500);

  ctx.clock.time += 499; // not yet due
  await ctx.worker.tick();
  assert.equal(ctx.forward.calls.length, 1);

  ctx.clock.time += 1; // now due
  await ctx.worker.tick();
  assert.equal(ctx.forward.calls.length, 2);
  assert.equal(getEvent(ctx.db, "evt_1").status, "delivered");
});

test("backoff grows with the attempt number and stays within [0, cap]", () => {
  // Largest possible delay (jitter close to 1) doubles each attempt up to 30 s.
  const largest = [1, 2, 3, 4, 5, 6].map((n) => backoff(n, 1000, () => 0.999999));
  assert.deepEqual(largest, [999, 1999, 3999, 7999, 15999, 29999]);
  for (let i = 1; i < largest.length; i++) {
    assert.ok(largest[i] > largest[i - 1]);
  }

  // With real randomness, every delay stays between 0 and its cap.
  for (let attempt = 1; attempt <= 10; attempt++) {
    const cap = Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    for (let i = 0; i < 200; i++) {
      const delay = backoff(attempt, 1000);
      assert.ok(delay >= 0 && delay <= cap, `attempt ${attempt}: ${delay} not in [0, ${cap}]`);
    }
  }
});

test("after a restart, a new worker on the same DB file delivers pending events", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "task4-"));
  const dbPath = path.join(folder, "events.db");

  // "Before the restart": one new event and one that is mid-retry.
  const before = openDb(dbPath);
  insertEvent(before, { id: "evt_new", type: "t", payload: {} }, 1000);
  insertEvent(before, { id: "evt_retry", type: "t", payload: {} }, 1000);
  saveAttempt(before, { id: "evt_retry", status: "pending", attempts: 2,
    lastError: "HTTP 503", nextAttemptAt: 2000, now: 1500 });
  before.close();

  // "After the restart": a brand-new connection and worker.
  const after = openDb(dbPath);
  const forward = scriptedForward([200]);
  const worker = createWorker({ db: after, forward, now: () => 5000, log: () => {} });
  await worker.tick();

  assert.equal(getEvent(after, "evt_new").status, "delivered");
  assert.equal(getEvent(after, "evt_retry").status, "delivered");
  assert.equal(getEvent(after, "evt_retry").attempts, 3); // continued from 2
  assert.equal(forward.calls.length, 2);

  after.close();
  fs.rmSync(folder, { recursive: true, force: true });
});
