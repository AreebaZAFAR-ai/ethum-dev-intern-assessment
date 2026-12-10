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
