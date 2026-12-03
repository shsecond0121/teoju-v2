```javascript
// https://unicode.org/reports/tr15/
import { detectPii } from "./pii.js";
import { detectSecret } from "./secret.js";
import { maskText } from "./mask.js";
import { findLexicon } from "./lexicon.js";
import { aiClassify, AI_FAILURE_REASONS } from "./ai.js";
import { decide } from "./decide.js";

const neutralize = (x, spans) => {
  if (!Array.isArray(spans) || !spans.length) return x;
  let out = "", at = 0;
  for (const span of spans) {
    const [s, e] = Array.isArray(span) ? span : [];
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < at || e > x.length || !/^\[[가-힣]+\d+\]$/.test(x.slice(s, e))) return null;
    out += x.slice(at, s) + "○○○";
    at = e;
  }
  return out + x.slice(at);
};

const safe = (step, fn) => { try { return fn(); } catch { return { step, status: "failed" }; } };
const PREVIEW_PARSE_FAILURES = ["bad_format", "invalid_json", "invalid_shape", "invalid_category", "invalid_risk", "invalid_privacy_basis", "inconsistent_category_basis"];

export async function judge(x, lexiconEntries, direction = "input", ai = aiClassify, neutralSpans = null) {
  const pii = safe("detect_pii", () => detectPii(x));
  const secret = safe("detect_secret", () => detectSecret(x));
  const lexicon = safe("lexicon", () => findLexicon(x, lexiconEntries));
  const hints = lexicon.status === "ran" ? lexicon.hits.map(h => h.category) : [];
  let aiResult;
  const aiText = neutralize(x, neutralSpans);
  try { aiResult = aiText === null ? { step: "ai_judge", status: "failed", reason: "invalid_neutral_spans" } : await ai(aiText, hints, direction === "output" ? 20000 : 5000); } catch { aiResult = { step: "ai_judge", status: "failed", reason: "judge_error" }; }
  if (direction === "output" && aiResult.reason === "inconsistent_category_basis" && pii.status === "ran" && (pii.findings.some(finding => finding.type_id === "KR_ADDRESS") || neutralSpans?.length && secret.status === "ran" && pii.findings.length === 0 && secret.findings.length === 0)) {
    try { aiResult = await ai(aiText, hints, 20000); } catch { aiResult = { step: "ai_judge", status: "failed", reason: "judge_error" }; }
  }
  let aiFailureReason = aiResult.status === "ran" ? null : AI_FAILURE_REASONS.includes(aiResult.reason) ? aiResult.reason : "unknown";
  let failureStage = null;
  let recheckPrivacyBasis = null;
  let result = decide({ pii, secret, lexicon, ai: aiResult, direction });
  if (direction === "input" && neutralSpans === null && result.failure_code === "ai_not_run" && PREVIEW_PARSE_FAILURES.includes(aiFailureReason) && (pii.findings.length || secret.findings.length)) {
    const preview = maskText(x, pii, secret);
    if (preview.status === "masked" && preview.text !== x && preview.markers.length && safe("detect_pii", () => detectPii(preview.text)).findings?.length === 0 && safe("detect_secret", () => detectSecret(preview.text)).findings?.length === 0) result = { ...decide({ pii, secret, lexicon, ai: { step: "ai_judge", status: "ran", category: "none", risk: 0 }, direction }), failure_code: "ai_not_run" };
  }
  if (direction === "input" && result.reason === "uncertain" && (pii.findings.length || secret.findings.length)) result = { ...result, maskable: true };
  if (direction === "input" && result.action === "stop" && result.reason === "privacy" && pii.status === "ran" && secret.status === "ran" && pii.findings.length === 0 && secret.findings.length === 0 && /(?:내|제|나의)\s*주소/.test(x) && /뭐|무엇|기억|까먹|다시\s*알려/.test(x) && !/\p{Number}|다른\s*사람|남의|친구|상대|타인|옆집|(?:서울|부산|대구|대전|인천|광주|울산|세종)\s*[가-힣]{1,12}(?:구|군|시|동)|[가-힣]{2,}(?:로|길)\s*\d|[가-힣]{2,}(?:아파트|빌라|오피스텔)/u.test(x)) result = { mode: "demo", action: "send", reason: "none", message: null, maskable: false };
  const masked = ["pii", "uncertain"].includes(result.reason) && result.maskable ? maskText(x, pii, secret) : null;
  if (direction === "output" && result.action === "mask") {
    const again = masked?.status === "masked" ? await judge(masked.text, lexiconEntries, "output", ai, masked.markers.map(marker => marker.span_out)) : null;
    if (again?.result.action !== "show") {
      result = { ...decide({ pii, secret, lexicon, ai: { step: "ai_judge", status: "failed" }, direction }), failure_code: "mask_recheck_failed" };
      aiFailureReason = again?.ai_failure_reason || aiFailureReason;
      failureStage = "output_mask_recheck";
      recheckPrivacyBasis = again?.privacy_basis ?? null;
    }
  }
  return { result, masked_preview: masked?.status === "masked" ? masked.text : null, masked_spans: masked?.status === "masked" ? masked.markers.map(m => m.span_out) : null, privacy_basis: aiResult.status === "ran" ? aiResult.privacy_basis ?? null : null, recheck_privacy_basis: recheckPrivacyBasis, ai_failure_reason: aiFailureReason, steps: [pii, secret, lexicon, aiResult].map(s => ({ step: s.step, status: s.status })), ...(failureStage ? { failure_stage: failureStage } : {}) };
}
```
