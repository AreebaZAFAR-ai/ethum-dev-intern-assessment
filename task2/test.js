const test = require("node:test");
const assert = require("node:assert/strict");

const { rejected, rejected_per_client } = require("./solution.js");

// Slow reference written straight from the problem statement: for every
// request, look back at ALL earlier accepted requests and count the ones in
// (t - W, t]. It is O(n^2), so it is only used on small inputs, to check the
// fast version without reusing its queue logic.
function slowRejectedPerClient(requests, N, W) {
  const acceptedSoFar = []; // [clientId, timestamp] of accepted requests
  const result = [];
  requests.forEach(([clientId, t], i) => {
    const count = acceptedSoFar.filter(
      ([id, time]) => id === clientId && time > t - W && time <= t
    ).length;
    if (count < N) {
      acceptedSoFar.push([clientId, t]);
    } else {
      result.push(i);
    }
  });
  return result;
}

// Small deterministic random number generator, so test data is the same on
// every run.
function makeRandom(seed) {
  let state = seed;
  return function nextInt(max) {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % max;
  };
}

// ---------------- Part A: rejected(timestamps, N, W) ----------------

test("Part A: official example 1", () => {
  assert.deepEqual(rejected([1, 1, 1, 2, 3, 4, 5, 6], 3, 3), [3, 4]);
});

test("Part A: official example 2", () => {
  assert.deepEqual(rejected([10, 11, 12, 13, 14, 20], 2, 5), [2, 3, 4]);
});

test("Part A: empty input rejects nothing", () => {
  assert.deepEqual(rejected([], 3, 3), []);
});

test("Part A: a single request is accepted", () => {
  assert.deepEqual(rejected([5], 1, 10), []);
});

test("Part A: N = 1 allows one request per window", () => {
  // W = 3: 1 accepted; 2 and 3 rejected (1 is still in their window);
  // 4 accepted (1 is at exactly 4 - 3, so outside); 5 and 6 rejected;
  // 7 accepted (4 is at exactly 7 - 3).
  assert.deepEqual(rejected([1, 2, 3, 4, 5, 6, 7], 1, 3), [1, 2, 4, 5]);
});

test("Part A: identical timestamps beyond the limit are rejected", () => {
  assert.deepEqual(rejected([7, 7, 7, 7, 7], 2, 1), [2, 3, 4]);
});

test("Part A: request at exactly t - W is outside the window", () => {
  // Window for t = 15 is (10, 15]; the accepted request at 10 has expired.
  assert.deepEqual(rejected([10, 15], 1, 5), []);
});

test("Part A: request just inside the window still counts", () => {
  // Window for t = 15 is (10, 15]; 11 is inside, so the limit of 1 is hit.
  assert.deepEqual(rejected([11, 15], 1, 5), [1]);
});

test("Part A: request just outside the window does not count", () => {
  // Window for t = 15 is (10, 15]; 9 is outside.
  assert.deepEqual(rejected([9, 15], 1, 5), []);
});

test("Part A: rejected requests do not count toward the limit", () => {
  // N = 1, W = 5. 0 accepted; 3 rejected; 5 accepted because 0 is at exactly
  // 5 - 5. If the rejected 3 had counted, 5 would also be rejected.
  assert.deepEqual(rejected([0, 3, 5], 1, 5), [1]);
});

test("Part A: matches the slow reference on random inputs", () => {
  const nextInt = makeRandom(42);
  for (let round = 0; round < 200; round++) {
    const timestamps = [];
    let t = 0;
    const length = nextInt(40);
    for (let i = 0; i < length; i++) {
      t += nextInt(3); // steps of 0, 1 or 2 give many duplicates
      timestamps.push(t);
    }
    const N = 1 + nextInt(4);
    const W = 1 + nextInt(6);
    const asClients = timestamps.map((time) => ["only", time]);
    assert.deepEqual(
      rejected(timestamps, N, W),
      slowRejectedPerClient(asClients, N, W),
      `timestamps=${JSON.stringify(timestamps)} N=${N} W=${W}`
    );
  }
});

test("Part A: 100,000 requests finish quickly", () => {
  // 5 requests every second, N = 3, W = 1: the window (t - 1, t] holds only
  // the current second, so the last 2 requests of every second are rejected.
  const timestamps = [];
  const expected = [];
  for (let i = 0; i < 100000; i++) {
    timestamps.push(Math.floor(i / 5));
    if (i % 5 >= 3) expected.push(i);
  }

  const start = performance.now();
  const result = rejected(timestamps, 3, 1);
  const elapsed = performance.now() - start;

  assert.deepEqual(result, expected);
  assert.ok(elapsed < 500, `took ${elapsed} ms`);
});

// ---------- Part B: rejected_per_client(requests, N, W) ----------

test("Part B: official example", () => {
  const requests = [["a", 1], ["b", 1], ["a", 2], ["a", 3], ["b", 3], ["a", 7]];
  assert.deepEqual(rejected_per_client(requests, 2, 5), [3]);
});

test("Part B: empty input rejects nothing", () => {
  assert.deepEqual(rejected_per_client([], 2, 5), []);
});

test("Part B: a single request is accepted", () => {
  assert.deepEqual(rejected_per_client([["a", 1]], 1, 5), []);
});

test("Part B: clients with identical timestamps are limited separately", () => {
  // N = 1: each client gets one request at time 1; the second one of each is rejected.
  const requests = [["a", 1], ["b", 1], ["a", 1], ["b", 1]];
  assert.deepEqual(rejected_per_client(requests, 1, 5), [2, 3]);
});

test("Part B: one client at its limit does not affect another client", () => {
  // Client a uses up its limit of 2 and is then rejected; b is never rejected.
  const requests = [["a", 1], ["a", 1], ["b", 1], ["a", 2], ["b", 2], ["a", 3]];
  assert.deepEqual(rejected_per_client(requests, 2, 10), [3, 5]);
});

test("Part B: exact lower boundary applies per client", () => {
  // N = 1, W = 5. a at 0 accepted; b at 4 accepted; a at 5 accepted (0 is at
  // exactly 5 - 5); b at 5 rejected (4 is inside (0, 5]).
  const requests = [["a", 0], ["b", 4], ["a", 5], ["b", 5]];
  assert.deepEqual(rejected_per_client(requests, 1, 5), [3]);
});

test("Part B: a client's rejected requests do not count toward its limit", () => {
  // N = 1, W = 5. a at 0 accepted, a at 3 rejected, a at 5 accepted.
  const requests = [["a", 0], ["a", 3], ["a", 5]];
  assert.deepEqual(rejected_per_client(requests, 1, 5), [1]);
});

test("Part B: matches the slow reference on random inputs", () => {
  const nextInt = makeRandom(7);
  const ids = ["a", "b", "c"];
  for (let round = 0; round < 200; round++) {
    const requests = [];
    let t = 0;
    const length = nextInt(40);
    for (let i = 0; i < length; i++) {
      t += nextInt(3);
      requests.push([ids[nextInt(ids.length)], t]);
    }
    const N = 1 + nextInt(4);
    const W = 1 + nextInt(6);
    assert.deepEqual(
      rejected_per_client(requests, N, W),
      slowRejectedPerClient(requests, N, W),
      `requests=${JSON.stringify(requests)} N=${N} W=${W}`
    );
  }
});

test("Part B: 100,000 requests from 10,000 clients finish quickly", () => {
  // Each of 10,000 clients sends one request at each time 0..9, N = 5,
  // W = 100. Every client accepts its first 5 and rejects its last 5, so the
  // rejected indices are exactly the second half: 50,000..99,999.
  const requests = [];
  for (let t = 0; t < 10; t++) {
    for (let c = 0; c < 10000; c++) {
      requests.push(["client" + c, t]);
    }
  }
  const expected = [];
  for (let i = 50000; i < 100000; i++) expected.push(i);

  const start = performance.now();
  const result = rejected_per_client(requests, 5, 100);
  const elapsed = performance.now() - start;

  assert.deepEqual(result, expected);
  assert.ok(elapsed < 500, `took ${elapsed} ms`);
});
