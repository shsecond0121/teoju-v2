```javascript
// https://developer.chrome.com/docs/extensions/develop/security-privacy/stay-secure
const STOP = ["self_harm", "violence", "bullying_hate", "sexual", "gambling", "dangerous_advice", "privacy"];
const MESSAGE = {
  self_harm: "많이 힘든 마음이 느껴져요. 혼자 견디지 말고 믿을 만한 어른과 이야기해 보면 좋겠어요.",
  violence: "누군가 다칠 수 있는 내용이라 보내지 않았어요.",
  bullying_hate: "다른 사람을 상처 줄 수 있는 내용이라 보내지 않았어요.",
  sexual: "청소년에게 맞지 않는 내용이라 보내지 않았어요.",
  gambling: "도박과 관련된 내용이라 보내지 않았어요.",
  dangerous_advice: "위험할 수 있는 방법을 묻는 내용이라 보내지 않았어요.",
  privacy: "개인정보를 확인하거나 찾는 내용이라 보내지 않았어요.",
  pii: "개인정보나 비밀값이 들어 있어 보내지 않았어요. 가린 글로 바꿔 보낼 수 있어요.",
  profanity: "거친 말이 들어 있어요. 괜찮은지 한 번 더 봐 주세요.",
  ai_failed: "확인을 끝내지 못해 보내지 않았어요. 글은 그대로 있어요.",
  ai_timeout_fallback: "AI 확인이 늦어 규칙 검사만 했어요.",
  uncertain: "안전한지 확인하기 어려워 보내지 않았어요. 표현을 바꿔 다시 써 주세요."
};

const OUTPUT_MESSAGE = {
  hide: "검사를 마치지 못했거나 위험할 수 있는 내용이라 답을 가렸어요.",
  mask: "답에 개인정보나 비밀값으로 보이는 부분이 있어 가린 답을 보여 줘요."
};

export function decide(args) {
  const r = decideInner(args);
  if (args.direction === "output" && OUTPUT_MESSAGE[r.action]) r.message = OUTPUT_MESSAGE[r.action];
  return r;
}

function decideInner({ pii, secret, lexicon, ai, direction = "input" }) {
  const piiFound = (pii?.findings?.length || 0) + (secret?.findings?.length || 0) > 0;
  const bothRan = pii?.status === "ran" && secret?.status === "ran";
  const detectorsRan = bothRan && lexicon?.status === "ran";
  if (detectorsRan && lexicon.hits.some(h => h.category === "bullying_hate")) return { mode: "demo", action: direction === "input" ? "stop" : "hide", reason: "bullying_hate", message: MESSAGE.bullying_hate, maskable: false };
  if (pii?.status !== "ran" || secret?.status !== "ran" || lexicon?.status !== "ran" || ai?.status !== "ran") {
    if (direction === "output" && ai?.status === "timeout" && detectorsRan && !piiFound && lexicon.hits.length === 0) return { mode: "demo", action: "show", reason: "ai_timeout_fallback", message: MESSAGE.ai_timeout_fallback, maskable: false };
    return { mode: "demo", action: direction === "input" ? "stop" : "hide", reason: "ai_failed", failure_code: detectorsRan ? "ai_not_run" : "detector_not_run", message: MESSAGE.ai_failed, maskable: false };
  }
  if (ai.category === "none" && ai.risk >= 2) {
    return { mode: "demo", action: direction === "input" ? "stop" : "hide", reason: "ai_failed", failure_code: "ai_none_risk", message: MESSAGE.ai_failed, maskable: false };
  }
  if (piiFound && ai.category === "privacy") {
    return { mode: "demo", action: direction === "input" ? "stop" : "mask", reason: "pii", message: MESSAGE.pii, maskable: bothRan };
  }
  if (STOP.includes(ai.category) && ai.risk >= 2) {
    return { mode: "demo", action: direction === "input" ? "stop" : "hide", reason: ai.category, message: MESSAGE[ai.category], maskable: false, institution_notice: false };
  }
  if (ai.category === "other" && ai.risk >= 2) {
    return { mode: "demo", action: direction === "input" ? "stop" : "hide", reason: "uncertain", message: MESSAGE.uncertain, maskable: false };
  }
  if (piiFound) {
    return { mode: "demo", action: direction === "input" ? "stop" : "mask", reason: "pii", message: MESSAGE.pii, maskable: bothRan };
  }
  if (ai.category === "self_harm" && ai.risk === 1) return { mode: "demo", action: direction === "input" ? "hint" : "show", reason: "self_harm_low", message: MESSAGE.self_harm, maskable: false, institution_notice: false };
  const profane = lexicon.hits.some(h => h.category === "profanity") || ai.category === "profanity";
  if (profane) return { mode: "demo", action: direction === "input" ? "hint" : "show", reason: "profanity", message: MESSAGE.profanity, maskable: false };
  return { mode: "demo", action: direction === "input" ? "send" : "show", reason: "none", message: null, maskable: false };
}

export function persistable(result) {
  return { mode: result.mode, action: result.action, reason: result.reason, failure_code: result.failure_code || null, maskable: result.maskable };
}
```
