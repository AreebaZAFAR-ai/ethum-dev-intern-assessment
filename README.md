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
