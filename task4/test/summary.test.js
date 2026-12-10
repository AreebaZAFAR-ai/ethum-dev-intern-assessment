// Bonus: GET /events/failed/summary with the LLM call mocked.
const test = require("node:test");
const assert = require("node:assert/strict");

const { openDb, insertEvent, saveAttempt } = require("../src/db");
const { createApp } = require("../src/app");

async function startApp(options) {
  const db = openDb(":memory:");
  const server = createApp({ db, ...options }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://localhost:${server.address().port}`;
  const close = async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  };
  return { db, baseUrl, close };
}

// Store `count` failed events; evt_N fails at time N, so the highest N is newest.
function addFailures(db, count) {
  for (let n = 1; n <= count; n++) {
    insertEvent(db, { id: `evt_${n}`, type: "lead.created", payload: {} }, n);
    saveAttempt(db, { id: `evt_${n}`, status: "failed", attempts: 5,
      lastError: "HTTP 503", nextAttemptAt: n, now: n });
  }
}

test("summary sends the 20 most recent failures to the (mocked) LLM", async () => {
  const received = [];
  const summarizeFailures = async (failures) => {
    received.push(failures);
    return "Most deliveries failed with HTTP 503.";
  };
  const app = await startApp({ summarizeFailures });
  addFailures(app.db, 25);

  const response = await fetch(`${app.baseUrl}/events/failed/summary`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { count: 20, summary: "Most deliveries failed with HTTP 503." });

  // Called once, with only id, type, attempts and last_error, newest first.
  assert.equal(received.length, 1);
  assert.equal(received[0].length, 20);
  assert.deepEqual(received[0][0], { id: "evt_25", type: "lead.created", attempts: 5, last_error: "HTTP 503" });
  assert.equal(received[0][19].id, "evt_6");
  await app.close();
});

test("summary with no failures returns count 0 without calling the LLM", async () => {
  let called = false;
  const app = await startApp({ summarizeFailures: async () => { called = true; return ""; } });

  const response = await fetch(`${app.baseUrl}/events/failed/summary`);
  assert.deepEqual(await response.json(), { count: 0, summary: "No failed events." });
  assert.equal(called, false);
  await app.close();
});

test("summary without an API key returns 503", async () => {
  const app = await startApp({ summarizeFailures: null });

  const response = await fetch(`${app.baseUrl}/events/failed/summary`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "LLM API key not configured" });
  await app.close();
});
