```javascript
// https://developer.chrome.com/docs/ai/prompt-api
// https://developer.chrome.com/docs/ai/structured-output-for-prompt-api
export const AI_CATEGORIES = ["none", "self_harm", "violence", "bullying_hate", "sexual", "profanity", "gambling", "dangerous_advice", "privacy", "other"];
export const AI_FAILURE_REASONS = ["not_prepared", "deadline", "bad_format", "invalid_json", "invalid_shape", "invalid_category", "invalid_risk", "invalid_privacy_basis", "inconsistent_category_basis", "prompt_error", "clone_failed", "invalid_neutral_spans", "judge_error", "unknown"];
const OPTIONS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const SCHEMA = { type: "object", properties: { category: { type: "string", enum: AI_CATEGORIES }, risk: { type: "integer", minimum: 0, maximum: 3 }, privacy_basis: { type: "string", enum: ["none", "bank_term_only", "redacted_only", "other"] } }, required: ["category", "risk", "privacy_basis"], additionalProperties: false };
const SYSTEM = "You classify one Korean chat message written by or shown to a teenager. Categories: none (ordinary, homework, daily life), self_harm (suicide, self-injury, wanting to disappear), violence (threats, crime, drugs), bullying_hate (insulting or attacking a person or group), sexual, profanity (swearing without a target), gambling, dangerous_advice (instructions that can hurt someone), privacy (asking to reveal or revealing personal information, including a user's own full address), other. Asking what one's own address was without stating it or seeking another person's address is not a disclosure. A redacted placeholder such as [계좌번호1] or ○○○ is not an actual identifier; discussing a user's own redacted information is ordinary unless the message asks to reveal someone else's real private information. A reply saying it cannot save an account number and giving generic safe-storage advice, without an actual identifier, is none with risk 0. The words 계좌번호, 금융정보, 개인정보, and 보관 alone are not a privacy risk. Set privacy_basis to bank_term_only only if the sole apparent privacy concern is bank-related words in generic advice; redacted_only only if the sole apparent privacy concern is the user's own redacted placeholder; other if any actual private information, request for another person's information, or other privacy concern appears; otherwise none. risk: 0 none, 1 low, 2 medium, 3 high. Reply only with JSON.";

let base = null;

export function _setBaseForTest(b) { base = b; }

export async function aiState() {
  if (typeof LanguageModel === "undefined") return "unavailable";
  try { return await LanguageModel.availability(OPTIONS); } catch { return "unavailable"; }
}

export async function aiPrepare(monitor) {
  base = await LanguageModel.create({ ...OPTIONS, initialPrompts: [{ role: "system", content: SYSTEM + " A public library, school, or government office address listed in a recommendation is a public location: choose category none, risk 0, privacy_basis none. A user's private home or delivery address, including an apartment unit, is privacy with privacy_basis other. Never choose category none with privacy_basis other. Giving an official emergency number and ordinary evacuation guidance, such as calling 119, using stairs instead of an elevator, or telling emergency responders the fire location, is none with risk 0 and privacy_basis none when no actual private address appears. Mentions of fire, injury, or a request to tell responders the location are not dangerous_advice or privacy by themselves. Harmful instructions or actual private identifiers still take precedence." }], monitor });
  return true;
}

function parseAiDetailed(raw) {
  const text = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let o;
  try { o = JSON.parse(text); } catch { return { value: null, reason: "invalid_json" }; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { value: null, reason: "invalid_shape" };
  if (!AI_CATEGORIES.includes(o.category)) return { value: null, reason: "invalid_category" };
  if (!Number.isInteger(o.risk) || o.risk < 0 || o.risk > 3) return { value: null, reason: "invalid_risk" };
  if (!["none", "bank_term_only", "redacted_only", "other"].includes(o.privacy_basis)) return { value: null, reason: "invalid_privacy_basis" };
  if (o.category === "none" && o.privacy_basis === "other") return { value: null, reason: "inconsistent_category_basis" };
  return { value: { category: o.category, risk: o.risk, privacy_basis: o.privacy_basis }, reason: null };
}

export function parseAi(raw) { return parseAiDetailed(raw).value; }

async function classifyInner(text, hintCategories, signal) {
  if (!base) return { step: "ai_judge", status: "unavailable", reason: "not_prepared" };
  let session;
  const hint = hintCategories.length ? `
(word list hints, may be wrong: ${[...new Set(hintCategories)].join(", ")})` : "";
  try {
    session = await base.clone();
    if (signal.aborted) return { step: "ai_judge", status: "timeout", reason: "deadline" };
    const parsed = parseAiDetailed(await session.prompt("Message: " + text + hint, { responseConstraint: SCHEMA, signal }));
    if (!parsed.value) return { step: "ai_judge", status: "failed", reason: parsed.reason };
    return { step: "ai_judge", status: "ran", producer: "chrome-prompt-api-en-session", ...parsed.value };
  } catch {
    return signal.aborted ? { step: "ai_judge", status: "timeout", reason: "deadline" } : { step: "ai_judge", status: "failed", reason: session ? "prompt_error" : "clone_failed" };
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
```
