// SQLite storage. The events table is both the record of every event and
// the worker's queue: an event is "in the queue" while its status is pending.
const Database = require("better-sqlite3");

function openDb(dbPath = "events.db") {
  const db = new Database(dbPath);

  // WAL lets readers (GET requests) work while the worker is writing.
  db.pragma("journal_mode = WAL");
  // If another connection holds the write lock, wait up to 5 s instead of failing.
  db.pragma("busy_timeout = 5000");

  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id              TEXT PRIMARY KEY,
      type            TEXT NOT NULL,
      payload         TEXT NOT NULL,              -- JSON string
      status          TEXT NOT NULL CHECK (status IN ('pending', 'delivered', 'failed')),
      attempts        INTEGER NOT NULL DEFAULT 0,
      last_error      TEXT,
      next_attempt_at INTEGER NOT NULL,           -- ms since epoch
      created_at      INTEGER NOT NULL,
      updated_at      INTEGER NOT NULL
    );
    -- The worker's query filters on status and next_attempt_at.
    CREATE INDEX IF NOT EXISTS idx_events_status_next
      ON events (status, next_attempt_at);
  `);

  return db;
}

// Insert a new pending event in ONE atomic statement. If the id already
// exists, the PRIMARY KEY makes SQLite skip the insert ("DO NOTHING").
// Returns 1 if the event was stored, 0 if it was a duplicate.
function insertEvent(db, { id, type, payload }, now) {
  const result = db
    .prepare(
      `INSERT INTO events (id, type, payload, status, attempts, next_attempt_at, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', 0, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`
    )
    .run(id, type, JSON.stringify(payload), now, now, now);
  return result.changes;
}

function getEvent(db, id) {
  return db.prepare("SELECT * FROM events WHERE id = ?").get(id);
}

// Pending events whose next attempt is due, oldest first.
function getDueEvents(db, now, limit) {
  return db
    .prepare(
      `SELECT * FROM events
       WHERE status = 'pending' AND next_attempt_at <= ?
       ORDER BY next_attempt_at
       LIMIT ?`
    )
    .all(now, limit);
}

// Save the outcome of one delivery attempt in a single UPDATE.
function saveAttempt(db, { id, status, attempts, lastError, nextAttemptAt, now }) {
  db.prepare(
    `UPDATE events
     SET status = ?, attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(status, attempts, lastError, nextAttemptAt, now, id);
}

// Always returns all three statuses, with 0 for any that have no events.
function countByStatus(db) {
  const counts = { pending: 0, delivered: 0, failed: 0 };
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM events GROUP BY status").all();
  for (const row of rows) {
    counts[row.status] = row.n;
  }
  return counts;
}

// Most recently failed events first (used by the bonus summary endpoint).
function getRecentFailures(db, limit) {
  return db
    .prepare(
      `SELECT id, type, attempts, last_error FROM events
       WHERE status = 'failed'
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(limit);
}

module.exports = {
  openDb,
  insertEvent,
  getEvent,
  getDueEvents,
  saveAttempt,
  countByStatus,
  getRecentFailures,
};
