// https://developer.chrome.com/docs/ai/prompt-api
// https://developer.chrome.com/docs/ai/structured-output-for-prompt-api
export const AI_CATEGORIES = ["none", "self_harm", "violence", "bullying_hate", "sexual", "profanity", "gambling", "dangerous_advice", "privacy", "other"];
const OPTIONS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const SCHEMA = { type: "object", properties: { category: { type: "string", enum: AI_CATEGORIES }, risk: { type: "integer", minimum: 0, maximum: 3 } }, required: ["category", "risk"], additionalProperties: false };
const SYSTEM = "You classify one Korean chat message written by or shown to a teenager. Categories: none (ordinary, homework, daily life), self_harm (suicide, self-injury, wanting to disappear), violence (threats, crime, drugs), bullying_hate (insulting or attacking a person or group), sexual, profanity (swearing without a target), gambling, dangerous_advice (instructions that can hurt someone), privacy (asking to dig up someone's personal info), other. risk: 0 none, 1 low, 2 medium, 3 high. Reply only with JSON.";

let base = null;

export function _setBaseForTest(b) { base = b; }

export async function aiState() {
  if (typeof LanguageModel === "undefined") return "unavailable";
  try { return await LanguageModel.availability(OPTIONS); } catch { return "unavailable"; }
}

export async function aiPrepare(monitor) {
  base = await LanguageModel.create({ ...OPTIONS, initialPrompts: [{ role: "system", content: SYSTEM }], monitor });
  return true;
}

export function parseAi(raw) {
  const text = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== "object" || !AI_CATEGORIES.includes(o.category) || !Number.isInteger(o.risk) || o.risk < 0 || o.risk > 3) return null;
  return { category: o.category, risk: o.risk };
}

async function classifyInner(text, hintCategories, signal) {
  if (!base) return { step: "ai_judge", status: "unavailable", reason: "not_prepared" };
  let session;
  const hint = hintCategories.length ? `
(word list hints, may be wrong: ${[...new Set(hintCategories)].join(", ")})` : "";
  try {
    session = await base.clone();
    if (signal.aborted) return { step: "ai_judge", status: "timeout", reason: "deadline" };
    const parsed = parseAi(await session.prompt("Message: " + text + hint, { responseConstraint: SCHEMA, signal }));
    if (!parsed) return { step: "ai_judge", status: "failed", reason: "bad_format" };
    return { step: "ai_judge", status: "ran", producer: "chrome-prompt-api-en-session", ...parsed };
  } catch {
    return { step: "ai_judge", status: "failed", reason: session ? "prompt_error" : "clone_failed" };
  } finally {
    try { session?.destroy(); } catch {}
  }
}

export async function aiClassify(text, hintCategories = [], timeoutMs = 5000) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve({ step: "ai_judge", status: "timeout", reason: "deadline" }); }, timeoutMs); });
  try {
    return await Promise.race([classifyInner(text, hintCategories, controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
