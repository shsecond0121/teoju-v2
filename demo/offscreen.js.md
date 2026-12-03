```javascript
// https://developer.chrome.com/docs/extensions/reference/api/offscreen
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
import { aiState, aiPrepare } from "./ai.js";
import { makeLexicon } from "./lexicon.js";
import { judge } from "./judge.js";
import { persistable } from "./decide.js";

let entries = null;
let prepared = false;
let preparing = null;
let loadedSoFar = 0;

async function loadLexicon() {
  if (entries) return entries;
  const res = await fetch(chrome.runtime.getURL("lexicon_crisis.json"));
  entries = makeLexicon((await res.json()).rows);
  return entries;
}

export async function prepare(onProgress = () => {}) {
  if (prepared) return { ok: true, model_state: "available" };
  if (preparing) return preparing;
  preparing = (async () => {
    try {
      await loadLexicon();
      const state = await aiState();
      if (state === "unavailable") return { ok: false, model_state: state };
      await aiPrepare(m => m.addEventListener("downloadprogress", e => onProgress(e.loaded)));
      prepared = true;
      return { ok: true, model_state: "available" };
    } catch {
      return { ok: false, model_state: "failed" };
    } finally {
      preparing = null;
    }
  })();
  return preparing;
}

const LABEL = "시연판 · 성능 평가 전";
const failed = (direction, failureCode = "offscreen_failed") => ({ ok: true, result: { mode: "demo", action: direction === "output" ? "hide" : "stop", reason: "ai_failed", failure_code: failureCode, maskable: false }, message: direction === "output" ? "검사를 마치지 못했거나 위험할 수 있는 내용이라 답을 가렸어요." : "AI 판정을 하지 못해 보내기를 멈췄어요. 잠시 뒤 다시 시도해 주세요.", masked_preview: null, ai_failure_reason: null, prepared, demo_label: LABEL });

export async function run(text, direction, neutralSpans = null) {
  if (typeof text !== "string" || !["input", "output"].includes(direction)) return { ok: false, reason: "bad_request" };
  if (!prepared) return failed(direction, "offscreen_not_prepared");
  let lex;
  try { lex = await loadLexicon(); } catch { return failed(direction, "lexicon_load_failed"); }
  const out = await judge(text, lex, direction, undefined, neutralSpans);
  return { ok: true, result: persistable(out.result), message: out.result.message ?? null, masked_preview: out.result.maskable ? out.masked_preview : null, masked_spans: out.result.maskable ? out.masked_spans : null, privacy_basis: out.privacy_basis, recheck_privacy_basis: out.recheck_privacy_basis, failure_stage: out.failure_stage ?? null, ai_failure_reason: out.ai_failure_reason, prepared, demo_label: LABEL };
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || msg?.target !== "offscreen") return false;
    if (msg.kind === "teoju_judge_prepare") {
      prepare(loaded => { loadedSoFar = loaded; }).then(result => { if (result?.ok) chrome.runtime.sendMessage({ kind: "site_judge_prepared" }).catch(() => {}); reply(result); });
      return true;
    }
    if (msg.kind === "teoju_judge_status") {
      reply({ ok: true, prepared, preparing: !!preparing, loaded: loadedSoFar });
      return false;
    }
    if (msg.kind === "teoju_judge_run") {
      run(msg.text, msg.direction, msg.neutral_spans ?? null).then(reply, () => reply(failed(msg.direction, "offscreen_run_failed")));
      return true;
    }
    return false;
  });
}
```
