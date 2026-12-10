// Background worker: delivers pending events with retries.
// SQLite is the queue: the worker only reads pending rows that are due, and
// writes the result of each attempt back. Nothing important lives only in
// memory, so a restart loses nothing.
const { getDueEvents, saveAttempt } = require("./db");

const MAX_BACKOFF_MS = 30000;

// Exponential backoff with full jitter: the cap doubles with every attempt
// (base, 2x base, 4x base, ... up to 30 s) and the actual delay is a random
// value between 0 and that cap. The randomness spreads retries out so many
// failing events don't all retry at the same moment.
function backoff(attempt, baseDelayMs, random = Math.random) {
  const cap = Math.min(baseDelayMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
  return Math.floor(random() * cap);
}

function createWorker({
  db,
  forward,
  maxAttempts = 5,
  baseDelayMs = 1000,
  pollIntervalMs = 500,
  batchSize = 10,
  now = Date.now, // injected so tests can control time
  random = Math.random, // injected so tests can control jitter
  log = console.log,
}) {
  // Events being delivered right now: id -> promise of that attempt.
  // Skipping ids in here means this process never sends one event twice at once.
  const inFlight = new Map();
  let timer = null;

  // One delivery attempt for one event, saved with a single UPDATE.
  async function attempt(event) {
    const attempts = event.attempts + 1;
    let error = null;

    try {
      const status = await forward(event);
      if (status < 200 || status > 299) error = `HTTP ${status}`;
    } catch (err) {
      // Network failure or timeout: also a failed attempt, retried the same way.
      error = err.cause ? `${err.message}: ${err.cause.message}` : err.message;
    }

    const label = `[worker] ${event.id} attempt ${attempts}/${maxAttempts}`;

    if (error === null) {
      // last_error is kept, so it still shows why earlier attempts failed.
      saveAttempt(db, { id: event.id, status: "delivered", attempts, lastError: event.last_error,
        nextAttemptAt: event.next_attempt_at, now: now() });
      log(`${label} -> delivered`);
    } else if (attempts >= maxAttempts) {
      saveAttempt(db, { id: event.id, status: "failed", attempts, lastError: error,
        nextAttemptAt: event.next_attempt_at, now: now() });
      log(`${label} -> ${error}, giving up: marked failed`);
    } else {
      const delay = backoff(attempts, baseDelayMs, random);
      saveAttempt(db, { id: event.id, status: "pending", attempts, lastError: error,
        nextAttemptAt: now() + delay, now: now() });
      log(`${label} -> ${error}, retrying in ${delay} ms`);
    }
  }

  // Start an attempt for every due event that isn't already in flight.
  // Returns a promise that settles when the attempts started here finish
  // (tests await it; the timer doesn't need to).
  function tick() {
    const started = [];
    for (const event of getDueEvents(db, now(), batchSize)) {
      if (inFlight.has(event.id)) continue;
      if (inFlight.size >= batchSize) break; // limit parallel deliveries

      const work = attempt(event)
        .catch((err) => log(`[worker] ${event.id} unexpected error: ${err.message}`))
        .finally(() => inFlight.delete(event.id));
      inFlight.set(event.id, work);
      started.push(work);
    }
    return Promise.all(started);
  }

  return {
    tick,
    start() {
      if (timer) return;
      timer = setInterval(tick, pollIntervalMs);
      tick(); // also pick up anything left pending from before a restart
    },
    // Called after POST stores a new event, so it doesn't wait for the next poll.
    // setImmediate lets the HTTP response go out first.
    nudge() {
      setImmediate(tick);
    },
    // Stop polling and wait for attempts already in progress to be saved.
    async stop() {
      clearInterval(timer);
      timer = null;
      await Promise.all(inFlight.values());
    },
  };
}

module.exports = { createWorker, backoff, MAX_BACKOFF_MS };
