// API tests: idempotency (including concurrent requests), validation, stats.
// The app runs on a random free port (listen(0)) with an in-memory database.
const test = require("node:test");
const assert = require("node:assert/strict");

const { openDb, saveAttempt } = require("../src/db");
const { createApp } = require("../src/app");

let db;
let server;
let baseUrl;

test.beforeEach(async () => {
  db = openDb(":memory:");
  server = createApp({ db }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://localhost:${server.address().port}`;
});

test.afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function postRaw(rawBody) {
  const response = await fetch(`${baseUrl}/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: rawBody,
  });
  return { status: response.status, body: await response.json() };
}

const postEvent = (event) => postRaw(JSON.stringify(event));

function rowCount(id) {
  return db.prepare("SELECT COUNT(*) AS n FROM events WHERE id = ?").get(id).n;
}

const EVENT = { id: "evt_123", type: "lead.created", payload: { name: "Ada" } };

// ---------------- Idempotency ----------------

test("same id twice: first is created, second is reported as a duplicate", async () => {
  const first = await postEvent(EVENT);
  const second = await postEvent(EVENT);

  assert.equal(first.status, 201);
  assert.deepEqual(first.body, { id: "evt_123", status: "pending", duplicate: false });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body, { id: "evt_123", duplicate: true, status: "pending" });
  assert.equal(rowCount("evt_123"), 1);
});

test("10 identical requests at the same time store the event exactly once", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => postEvent(EVENT)));

  const created = results.filter((r) => r.status === 201 && r.body.duplicate === false);
  const duplicates = results.filter((r) => r.status === 200 && r.body.duplicate === true);
  assert.equal(created.length, 1);
  assert.equal(duplicates.length, 9);
  assert.equal(rowCount("evt_123"), 1);
});

// ---------------- Validation ----------------

test("missing id is rejected with 400 and a clear message", async () => {
  const { status, body } = await postEvent({ type: "lead.created", payload: {} });
  assert.equal(status, 400);
  assert.equal(body.error, "invalid event");
  assert.deepEqual(body.details, ["id must be a non-empty string"]);
});

test("payload that is not an object is rejected with 400", async () => {
  for (const payload of [null, [1, 2], "text", 5]) {
    const { status, body } = await postEvent({ id: "evt_1", type: "lead.created", payload });
    assert.equal(status, 400, `payload ${JSON.stringify(payload)}`);
    assert.deepEqual(body.details, ["payload must be a JSON object"]);
  }
});

test("malformed JSON gets a 400 JSON error, not an HTML page", async () => {
  const { status, body } = await postRaw('{"id": "evt_1", ');
  assert.equal(status, 400);
  assert.equal(body.error, "malformed JSON");
  assert.equal(body.details.length, 1);
});

test("a rejected body is not stored", async () => {
  await postEvent({ id: "evt_bad", type: "", payload: {} });
  assert.equal(rowCount("evt_bad"), 0);
});

// ---------------- GET endpoints ----------------

test("GET /events/:id returns the event with status and attempts, or 404", async () => {
  await postEvent(EVENT);

  const found = await fetch(`${baseUrl}/events/evt_123`);
  const body = await found.json();
  assert.equal(found.status, 200);
  assert.equal(body.id, "evt_123");
  assert.deepEqual(body.payload, { name: "Ada" });
  assert.equal(body.status, "pending");
  assert.equal(body.attempts, 0);
  assert.equal(body.last_error, null);

  const missing = await fetch(`${baseUrl}/events/nope`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "event not found" });
});

test("GET /stats counts events by status, with 0 for empty statuses", async () => {
  const empty = await (await fetch(`${baseUrl}/stats`)).json();
  assert.deepEqual(empty, { pending: 0, delivered: 0, failed: 0 });

  for (const id of ["a", "b", "c", "d"]) {
    await postEvent({ id, type: "t", payload: {} });
  }
  const finish = (id, status) =>
    saveAttempt(db, { id, status, attempts: 1, lastError: null, nextAttemptAt: 0, now: Date.now() });
  finish("a", "delivered");
  finish("b", "delivered");
  finish("c", "failed");

  const stats = await (await fetch(`${baseUrl}/stats`)).json();
  assert.deepEqual(stats, { pending: 1, delivered: 2, failed: 1 });
});
