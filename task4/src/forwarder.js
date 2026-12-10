// The real HTTP call. The worker gets this function injected, so tests can
// pass a fake one instead and never touch the network.
const DEFAULT_FORWARD_URL = "https://httpbin.org/status/200,500,503";

// POST the event to FORWARD_URL. Resolves to the HTTP status code; rejects
// on network errors and on the 10 s timeout.
async function forward(event) {
  // Read the URL on every call, so a value loaded from .env is always used.
  const url = process.env.FORWARD_URL || DEFAULT_FORWARD_URL;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: event.id, type: event.type, payload: JSON.parse(event.payload) }),
    signal: AbortSignal.timeout(10000),
  });
  await response.arrayBuffer(); // read the body so the connection is released
  return response.status;
}

module.exports = { forward };
