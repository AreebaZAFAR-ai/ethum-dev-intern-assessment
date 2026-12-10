# Technical Assessment

## Task 1

Rebuild a hidden word from rules like `"P>E"` (P is immediately followed by E).

**Run the tests** (Python 3, standard library only), from the repository root:

```
python -m unittest discover task1 -v
```

**Approach:** Remove duplicate rules with a set, then build a successor map and a predecessor
map in one pass. Any letter with two different successors or predecessors, or a self-rule like
`A>A`, means `IMPOSSIBLE`. There must be exactly one letter with no predecessor; walk from it
along the successors, and if the walk doesn't reach every letter, return `IMPOSSIBLE`.

**Complexity:** O(n) time for n rules. Each rule is handled once in constant time, and the walk
visits at most 26 letters.

## Task 2

API rate limiter (overall and per client), written in JavaScript. Details are in
[task2/README.md](task2/README.md).

**Run the tests** (Node.js 18+, no dependencies), from the repository root:

```
node --test task2/test.js
```

## Task 3

CSV cleaning pipeline: normalizes, validates and deduplicates `task3/contacts.csv` (Python 3, standard
library only).

**Run the pipeline** from `task3/`. It writes `clean.csv` and `rejected.csv` next to the input file:

```
cd task3
python pipeline.py contacts.csv
```

**Run the tests**, from the repository root:

```
python -m unittest discover task3 -v
```

**Design:** one streaming pass over the rows (O(n) time). Each row is trimmed, normalized and
validated in the order missing_email → invalid_email → invalid_date, where the first failure wins.
Valid rows go into a dict keyed by email. Duplicate emails are merged field by field: each field
takes its value from the most recent row (latest `updated_at`) where that field isn't empty, so an
empty field in a newer row is filled from an older one. Each merged field remembers which row's date
it came from, so with three or more duplicates the result is the same in any order. On equal dates
the later row in the file counts as newer; this tie-break is an implementation choice.

**Complexity:** time O(n) for n rows, assuming O(1) dict operations. Space O(u + r), where u is the
number of unique valid emails (the dict) and r the number of rejected rows (kept in a list until
`rejected.csv` is written).

**Malformed rows (assumption):** a row with too few columns has its missing values treated as empty,
then is validated normally. A row with too many columns is rejected, because its values can't be
trusted to be in the right columns. Its reason is the first check that fails, or `invalid_date` if
none fail, since only three reason codes exist. The same `invalid_date` fallback is used for any
unexpected error on a row, and for a line the CSV reader can't parse at all (its id is left empty).
The pipeline always continues with the next row.

**How this changes for a 5 GB file:** reading is already streamed, and rejects should be written to
`rejected.csv` as they're found instead of kept in a list. The email → record dict may not fit in
memory, so either (a) sort by email externally (sort chunks, write sorted runs to disk, then merge
the runs) so duplicates sit next to each other and can be merged one group at a time, or (b) load
rows into SQLite/DuckDB and deduplicate with SQL. To go faster, partition rows by a hash of the
email so each worker handles its own emails in parallel.

## Task 4

Event intake service: Node.js 18+, Express and SQLite (`better-sqlite3`). It accepts events,
stores each id only once, and forwards events in the background to
`https://httpbin.org/status/200,500,503` with retries.

**Install and run:**

```
cd task4
npm install
npm start
```

It listens on `http://localhost:3000`. Optional settings go in `task4/.env` (see `.env.example`):
`PORT`, `DB_PATH`, `FORWARD_URL`, `MAX_ATTEMPTS`, `BASE_DELAY_MS`.

**Try it (curl):**

```
curl -X POST http://localhost:3000/events -H "Content-Type: application/json" -d "{\"id\":\"evt_123\",\"type\":\"lead.created\",\"payload\":{\"name\":\"Ada\"}}"
# send the same request again -> 200 with "duplicate": true
curl http://localhost:3000/events/evt_123
curl http://localhost:3000/stats
```

**Try it (PowerShell):**

```
$body = '{"id":"evt_123","type":"lead.created","payload":{"name":"Ada"}}'
Invoke-RestMethod -Method Post -Uri http://localhost:3000/events -ContentType "application/json" -Body $body
Invoke-RestMethod -Method Post -Uri http://localhost:3000/events -ContentType "application/json" -Body $body   # duplicate
Invoke-RestMethod http://localhost:3000/events/evt_123
Invoke-RestMethod http://localhost:3000/stats
```

**Run the tests:**

```
cd task4
npm test
```

The tests use a fake `forward` function and a controllable clock, so they never call the network or wait.

**Bonus: `GET /events/failed/summary`.** This sends the id, type, attempts and last error of the 20 most
recently failed events to Groq and returns `{"count": n, "summary": "..."}`. Put `GROQ_API_KEY=...` in
`task4/.env`, which is gitignored and never committed. Without a key it returns 503. With no failures it
returns count 0 without calling the LLM.

**Design notes:**

- **The database is the queue.** Each event is a row in SQLite. A background worker checks every 500 ms
  (and immediately after a new event arrives) for `pending` rows whose `next_attempt_at` has passed.
  POST only inserts the row and returns, so it never waits for forwarding.
- **Atomic idempotency.** POST runs one `INSERT ... ON CONFLICT(id) DO NOTHING`. The PRIMARY KEY
  guarantees only one insert per id, even for simultaneous identical requests. `changes === 0` means it
  was a duplicate (200), `changes === 1` means it was new (201).
- **Retries with exponential backoff and full jitter.** After failed attempt n, the next try waits a random
  time between 0 and `min(BASE_DELAY_MS × 2^(n-1), 30 s)`. After 5 failed attempts the event is marked
  `failed`. The attempt count and last error are saved after every attempt in a single UPDATE.
- **Restart safety.** All state is stored in SQLite, so after a restart the worker simply finds the
  `pending` rows again (including ones in the middle of retrying) and continues. On Ctrl+C the server stops
  accepting requests and lets attempts in progress save their result before closing the database.

**3 things to change before production:**

1. **A real queue for multiple workers.** Use Redis/BullMQ or SQS, or Postgres with row locking
   (`SELECT ... FOR UPDATE SKIP LOCKED`). Then several workers or service instances can run without sending the
   same event twice. The in-memory in-flight set only protects a single process.
2. **Security.** Verify webhook signatures (HMAC), require authentication, add rate limiting, and set an
   explicit request body size limit.
3. **Observability.** Use structured logs, metrics (queue depth, delivery latency, failure rate) and alerting.
   Add a dead-letter queue for failed events, with a manual replay endpoint.
