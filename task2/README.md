# Task 2 — API Rate Limiter

JavaScript (Node.js), no dependencies.

A request at time `t` is **accepted** if fewer than `N` requests have already been accepted in the
window `(t - W, t]`; otherwise it is **rejected**. Both functions return the zero-based indices of
the rejected requests.

- **Part A:** `rejected(timestamps, N, W)` applies one shared limit to all requests.
- **Part B:** `rejected_per_client(requests, N, W)` takes `[clientId, timestamp]` pairs and applies the
  same limit to each client separately.

**Input order:** Part A's timestamps are guaranteed sorted in non-decreasing order by the task.
Part B's wording doesn't repeat this, so `rejected_per_client` **assumes** each client's
timestamps arrive in non-decreasing order (true whenever the whole list is in time order, as in the
official example). If a client's requests arrived out of order, results could be wrong, because an
entry removed as expired could still be needed for an earlier timestamp that comes later.

## Run the tests

From the repository root (needs Node.js 18 or newer):

```
node --test task2/test.js
```

## How it works

**Part A:** keep a queue of the timestamps of *accepted* requests, oldest first. For each new request at
time `t`:

1. Remove requests from the front of the queue while their timestamp is `<= t - W`, since they have left the window.
2. The queue length is now the number of accepted requests in the window.
3. If that is less than `N`, accept the request and add `t` to the queue. Otherwise record its index as rejected.

**Part B:** the same steps, but each client has its own queue. A `Map` from client id to
`{ accepted, head }` finds a client's queue in O(1), and one client's requests never touch another's queue.

**Exclusive lower boundary:** the window is `(t - W, t]`, so a request at exactly `t - W` is *outside*
it. That's why expired entries are removed with `<= t - W`, not `< t - W`.

**Rejected requests aren't queued:** the rule counts only *accepted* requests, so a rejected request
must never use up part of the limit. Putting it in the queue would wrongly cause later requests to be rejected.

**The head-index queue:** `Array.shift()` moves every remaining element, which costs O(n) per removal.
Instead each queue is a plain array plus a `head` index pointing at its oldest live entry; removing
the oldest entry is just `head++`. The live part of the queue is `accepted.length - head`.

## Complexity

- **Time: O(n)** for n requests. Each request is added to a queue at most once and removed at most
  once, so all the `while` loops together do at most n removals. Everything else per request is O(1).
  There is no rescanning of the request history, so it is never O(n²).
- **Space: O(n).** The accepted timestamps are kept in arrays (the head index skips expired entries
  but doesn't free them), plus one Map entry per client in Part B (O(number of clients)) and the output list.

## Across multiple servers

Keep the rate-limit state in a shared store such as Redis, with one key per client (e.g. a sorted set of accepted timestamps), instead of in each server's memory.
Each check runs as one atomic operation, e.g. a Lua script that removes expired entries, counts, and adds the request only if under `N`.
Because the script is atomic, concurrent requests on different servers can't both see a free slot and together exceed the limit.
