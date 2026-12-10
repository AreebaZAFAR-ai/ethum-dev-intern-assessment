// Entry point: load config, open the DB, start the HTTP server and worker.
const path = require("node:path");

// Optional .env file in task4/. process.loadEnvFile throws if the file is
// missing (or on Node versions without it); defaults are used then.
try {
  process.loadEnvFile(path.join(__dirname, "..", ".env"));
} catch {
  // no .env: fine
}

const { openDb } = require("./db");
const { createApp } = require("./app");
const { createWorker } = require("./worker");
const { forward } = require("./forwarder");
const { summarizeWithGroq } = require("./summarizer");

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || "events.db";
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 5);
const BASE_DELAY_MS = Number(process.env.BASE_DELAY_MS || 1000);

const db = openDb(DB_PATH);
const worker = createWorker({ db, forward, maxAttempts: MAX_ATTEMPTS, baseDelayMs: BASE_DELAY_MS });
// Bonus summary endpoint: only enabled when GROQ_API_KEY is set.
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const summarizeFailures = GROQ_API_KEY ? (failures) => summarizeWithGroq(failures, GROQ_API_KEY) : null;

const app = createApp({ db, onEventAccepted: () => worker.nudge(), summarizeFailures });

const server = app.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT} (db: ${DB_PATH})`);
  worker.start();
});

// Graceful shutdown: stop taking requests, let in-progress deliveries save
// their result, then close the DB. Anything still pending is picked up on
// the next start.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);
  server.close();
  await worker.stop();
  db.close();
  process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
