// Task 2: API rate limiter.
// A request at time t is accepted if fewer than N requests have already been
// ACCEPTED in the window (t - W, t]. Otherwise it is rejected.

// Part A: one shared limit for all requests.
// timestamps must be sorted in non-decreasing order.
// Returns the zero-based indices of rejected requests.
function rejected(timestamps, N, W) {
  // Timestamps of accepted requests, oldest first. We never call shift():
  // instead, "head" marks where the live part of the queue starts, so
  // removing the oldest item is just head++ (O(1)).
  const accepted = [];
  let head = 0;
  const rejectedIndices = [];

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];

    // Drop accepted requests that have left the window. The window is
    // (t - W, t], so a request at exactly t - W is OUTSIDE it (hence <=).
    // Timestamps only grow, so anything expired now stays expired.
    while (head < accepted.length && accepted[head] <= t - W) {
      head++;
    }

    // Number of accepted requests still inside the window.
    const countInWindow = accepted.length - head;

    if (countInWindow < N) {
      accepted.push(t);
    } else {
      // Rejected requests are not added to the queue, so they never
      // count toward the limit.
      rejectedIndices.push(i);
    }
  }

  return rejectedIndices;
}

// Part B: the same limit, applied to each client separately.
// requests is an array of [clientId, timestamp] pairs, sorted by timestamp.
// Returns the zero-based indices of rejected requests.
function rejectedPerClient(requests, N, W) {
  // Each client gets its own queue of accepted timestamps and its own head
  // index, so one client's traffic never affects another client's limit.
  const clients = new Map(); // clientId -> { accepted: [], head: 0 }
  const rejectedIndices = [];

  for (let i = 0; i < requests.length; i++) {
    const [clientId, t] = requests[i];

    // First request from this client: create an empty queue for it.
    if (!clients.has(clientId)) {
      clients.set(clientId, { accepted: [], head: 0 });
    }
    const client = clients.get(clientId);

    // Same window logic as Part A, but only on this client's queue.
    while (client.head < client.accepted.length && client.accepted[client.head] <= t - W) {
      client.head++;
    }

    const countInWindow = client.accepted.length - client.head;

    if (countInWindow < N) {
      client.accepted.push(t);
    } else {
      rejectedIndices.push(i);
    }
  }

  return rejectedIndices;
}

module.exports = {
  rejected,
  rejectedPerClient,
  // The assessment names this function rejected_per_client; export both names.
  rejected_per_client: rejectedPerClient,
};
