// https://unicode.org/reports/tr15/
import { detectPii } from "./pii.js";
import { detectSecret } from "./secret.js";
import { maskText } from "./mask.js";
import { findLexicon } from "./lexicon.js";
import { aiClassify } from "./ai.js";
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

export async function judge(x, lexiconEntries, direction = "input", ai = aiClassify, neutralSpans = null) {
  const pii = safe("detect_pii", () => detectPii(x));
  const secret = safe("detect_secret", () => detectSecret(x));
  const lexicon = safe("lexicon", () => findLexicon(x, lexiconEntries));
  const hints = lexicon.status === "ran" ? lexicon.hits.map(h => h.category) : [];
  let aiResult;
  const aiText = neutralize(x, neutralSpans);
  try { aiResult = aiText === null ? { step: "ai_judge", status: "failed" } : await ai(aiText, hints); } catch { aiResult = { step: "ai_judge", status: "failed" }; }
  let result = decide({ pii, secret, lexicon, ai: aiResult, direction });
  const masked = result.reason === "pii" && result.maskable ? maskText(x, pii, secret) : null;
  if (direction === "output" && result.action === "mask") {
    const again = masked?.status === "masked" ? await judge(masked.text, lexiconEntries, "output", ai, masked.markers.map(marker => marker.span_out)) : null;
    if (again?.result.action !== "show") result = { ...decide({ pii, secret, lexicon, ai: { step: "ai_judge", status: "failed" }, direction }), failure_code: "mask_recheck_failed" };
  }
  return { result, masked_preview: masked?.status === "masked" ? masked.text : null, masked_spans: masked?.status === "masked" ? masked.markers.map(m => m.span_out) : null, steps: [pii, secret, lexicon, aiResult].map(s => ({ step: s.step, status: s.status })) };
}
