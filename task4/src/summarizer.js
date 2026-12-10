// Bonus: summarize failed events in plain English with Groq's free-tier API
// (OpenAI-compatible chat completions). The API key comes from the
// environment (task4/.env, which is gitignored), never from the repo.
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_MODEL = "llama-3.1-8b-instant";

// failures: [{ id, type, attempts, last_error }]. Resolves to the summary text.
async function summarizeWithGroq(failures, apiKey) {
  const response = await fetch(GROQ_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      // Model names change over time, so GROQ_MODEL can override the default.
      model: process.env.GROQ_MODEL || DEFAULT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You summarize failed webhook deliveries for an engineer. In a few short " +
            "plain-English sentences, say what the failures have in common, which errors " +
            "and event types are most frequent, and what to check first. Do not invent facts.",
        },
        { role: "user", content: JSON.stringify(failures) },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`LLM API returned HTTP ${response.status}`);
  }
  const data = await response.json();
  return data.choices[0].message.content.trim();
}

module.exports = { summarizeWithGroq };
