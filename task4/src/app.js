// HTTP routes. createApp builds the Express app but does not listen, so tests
// can start it on a random port and server.js can start it on PORT.
const express = require("express");
const { insertEvent, getEvent, countByStatus, getRecentFailures } = require("./db");

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

// Returns a list of problems with the body; an empty list means it's valid.
function validateEvent(body) {
  if (!isPlainObject(body)) {
    return ["body must be a JSON object"];
  }
  const details = [];
  if (!isNonEmptyString(body.id)) details.push("id must be a non-empty string");
  if (!isNonEmptyString(body.type)) details.push("type must be a non-empty string");
  if (!isPlainObject(body.payload)) details.push("payload must be a JSON object");
  return details;
}

// onEventAccepted is called after a new event is stored; server.js uses it to
// wake the worker early. It's a callback so the POST never waits on delivery.
// summarizeFailures(failures) -> Promise<string> calls the LLM (bonus); it is
// null when no API key is configured. Injected so tests can mock it.
function createApp({ db, onEventAccepted = () => {}, summarizeFailures = null }) {
  const app = express();
  app.use(express.json());

  app.post("/events", (req, res) => {
    const details = validateEvent(req.body);
    if (details.length > 0) {
      return res.status(400).json({ error: "invalid event", details });
    }

    const { id, type, payload } = req.body;

    // Idempotency: one atomic INSERT ... ON CONFLICT DO NOTHING. There is no
    // "check if it exists, then insert" step, so two identical requests at
    // the same time can't both insert: the PRIMARY KEY lets only one win.
    const changes = insertEvent(db, { id, type, payload }, Date.now());

    if (changes === 1) {
      onEventAccepted();
      return res.status(201).json({ id, status: "pending", duplicate: false });
    }

    // Already stored: report it as a duplicate with its current status.
    const existing = getEvent(db, id);
    return res.status(200).json({ id, duplicate: true, status: existing.status });
  });

  app.get("/stats", (req, res) => {
    res.json(countByStatus(db));
  });

  // Bonus. Registered before /events/:id so the route order is obvious.
  app.get("/events/failed/summary", async (req, res) => {
    if (!summarizeFailures) {
      return res.status(503).json({ error: "LLM API key not configured" });
    }
    const failures = getRecentFailures(db, 20);
    if (failures.length === 0) {
      // Nothing to summarize, so don't spend an LLM call.
      return res.json({ count: 0, summary: "No failed events." });
    }
    try {
      const summary = await summarizeFailures(failures);
      return res.json({ count: failures.length, summary });
    } catch (err) {
      return res.status(502).json({ error: "LLM request failed", details: [err.message] });
    }
  });

  app.get("/events/:id", (req, res) => {
    const event = getEvent(db, req.params.id);
    if (!event) {
      return res.status(404).json({ error: "event not found" });
    }
    return res.json({
      id: event.id,
      type: event.type,
      payload: JSON.parse(event.payload), // stored as a JSON string
      status: event.status,
      attempts: event.attempts,
      last_error: event.last_error,
      // Stored as ms since epoch; returned as readable ISO 8601 strings.
      created_at: new Date(event.created_at).toISOString(),
      updated_at: new Date(event.updated_at).toISOString(),
    });
  });

  // Error handler (four arguments). Without it, malformed JSON would get
  // Express's default HTML error page.
  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "malformed JSON", details: [err.message] });
    }
    if (err.type === "entity.too.large") {
      return res.status(413).json({ error: "request body too large", details: [err.message] });
    }
    console.error(err);
    return res.status(500).json({ error: "internal server error" });
  });

  return app;
}

module.exports = { createApp, validateEvent };
