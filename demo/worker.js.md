```javascript
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.chrome.com/docs/extensions/reference/api/webNavigation#frame-ids
// https://developer.chrome.com/docs/extensions/reference/api/offscreen
import { checkVerdict } from "./verdict.js";
import { detectPii } from "./pii.js";
import { detectSecret } from "./secret.js";
import { maskText } from "./mask.js";
import { AI_FAILURE_REASONS } from "./ai.js";

const build = chrome.runtime.getManifest().version;
const offscreenUrl = chrome.runtime.getURL("offscreen.html");
let opening = null;
const supported = url => {
  try { return new URL(url).origin === "https://chatgpt.com"; } catch { return false; }
};
const judgeSender = sender => !sender.tab && sender.url === chrome.runtime.getURL("site_settings.html");
const siteSender = sender => Number.isInteger(sender.tab?.id) && !!sender.documentId && supported(sender.url) && sender.frameId === 0;
const hasOffscreen = async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [offscreenUrl] })).length > 0;
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!opening) opening = chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["WORKERS"], justification: "로컬 검사기 실행" }).finally(() => { opening = null; });
  await opening;
}
const checkedAiFailureReason = value => AI_FAILURE_REASONS.includes(value) ? value : null;
const closed = (direction, failureCode = "worker_closed", aiFailureReason = null) => ({ ok: true, result: { mode: "demo", action: direction === "output" ? "hide" : "stop", reason: "ai_failed", failure_code: failureCode, maskable: false }, message: "검사기를 확인하지 못해 내용을 멈췄어요.", masked_preview: null, ai_failure_reason: checkedAiFailureReason(aiFailureReason), prepared: false, demo_label: "시연판 · 성능 평가 전" });
async function judgeMessage(message) {
  if (message.kind === "teoju_judge_status") {
    if (!await hasOffscreen()) return { ok: true, prepared: false, preparing: false, loaded: 0 };
    return chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind });
  }
  if (message.kind === "teoju_judge_run" && (typeof message.text !== "string" || !["input", "output"].includes(message.direction))) return { ok: false, reason: "bad_request" };
  await ensureOffscreen();
  if (message.kind === "teoju_judge_prepare") return chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind });
  const status = await chrome.runtime.sendMessage({ target: "offscreen", kind: "teoju_judge_status" });
  if (status?.prepared !== true) {
    const prepared = await chrome.runtime.sendMessage({ target: "offscreen", kind: "teoju_judge_prepare" });
    if (prepared?.ok !== true) return closed(message.direction, "offscreen_prepare_failed");
  }
  const response = await chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind, text: message.text, direction: message.direction, neutral_spans: message.neutral_spans ?? null });
  const verdict = checkVerdict(message.direction, response);
  if (response?.prepared !== true || verdict.reason === "ai_failed") {
    const result = closed(message.direction, response?.prepared !== true ? "offscreen_not_prepared" : response?.result?.failure_code || verdict.failure_code || "verdict_closed", response?.prepared === true ? response.ai_failure_reason : null);
    return response?.prepared === true ? { ...result, privacy_basis: ["none", "bank_term_only", "redacted_only", "other"].includes(response.privacy_basis) ? response.privacy_basis : null, recheck_privacy_basis: ["none", "bank_term_only", "redacted_only", "other"].includes(response.recheck_privacy_basis) ? response.recheck_privacy_basis : null, failure_stage: response.failure_stage === "output_mask_recheck" ? "output_mask_recheck" : null } : result;
  }
  return { ok: true, result: { mode: "demo", ...verdict }, message: typeof response.message === "string" ? response.message : null, masked_preview: verdict.maskable ? response.masked_preview : null, masked_spans: verdict.maskable && Array.isArray(response.masked_spans) ? response.masked_spans : null, privacy_basis: ["none", "bank_term_only", "redacted_only", "other"].includes(response.privacy_basis) ? response.privacy_basis : null, ai_failure_reason: checkedAiFailureReason(response.ai_failure_reason), prepared: response.prepared === true, demo_label: "시연판 · 성능 평가 전" };
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  const stateRequest = message?.kind === "teoju_probe_state" && Number.isInteger(message.tab_id) && !sender.tab && sender.url === chrome.runtime.getURL("status.html");
  const probe = (message?.kind === "teoju_input_probe" || message?.kind === "teoju_output_probe") && siteSender(sender);
  const judgeControl = message?.target === "worker" && ["teoju_judge_prepare", "teoju_judge_status"].includes(message.kind) && judgeSender(sender);
  const judgeRun = message?.target === "worker" && message?.kind === "teoju_judge_run" && siteSender(sender);
  if (!stateRequest && !probe && !judgeControl && !judgeRun) return false;
  (async () => {
    if (judgeControl) return judgeMessage(message);
    if (judgeRun) return judgeMessage({ kind: message.kind, text: message.text, direction: message.direction, neutral_spans: null });
    if (stateRequest) {
      const inputKey = "probe:input:" + message.tab_id;
      const outputKey = "probe:output:" + message.tab_id;
      const parts = await chrome.storage.session.get([inputKey, outputKey]);
      const input = parts[inputKey] ?? null;
      const output = parts[outputKey] ?? null;
      return { build, protected: false, reason: "site_adapter_unverified", input, output, same_document: !!(input && output && input.document_id === output.document_id) };
    }
    const tabId = sender.tab.id;
    const key = "probe:" + (message.kind === "teoju_input_probe" ? "input:" : "output:") + tabId;
    const part = { status: String(message.status || "unverified"), count: Number.isInteger(message.count) ? message.count : 0, stopped: message.stopped === true, observed_at: new Date().toISOString(), document_id: sender.documentId };
    await chrome.storage.session.set({ [key]: part });
    await chrome.action.setBadgeText({ tabId, text: "?" });
    return { ok: true, protected: false };
  })().then(reply, () => reply(judgeRun ? closed(message.direction, "worker_request_failed") : { ok: false, protected: false }));
  return true;
});
const clearTab = tabId => chrome.storage.session.remove(["probe:input:" + tabId, "probe:output:" + tabId]).catch(() => {});
chrome.tabs.onRemoved.addListener(clearTab);
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "loading") clearTab(tabId); });

// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.chrome.com/docs/extensions/reference/api/tabs
// https://developer.chrome.com/docs/extensions/reference/api/storage
// https://developer.chrome.com/docs/extensions/reference/api/tts
import { makeLexicon, findLexicon } from "./lexicon.js";
const siteInputs = new Map();
const siteOutputs = new Map();
const siteOutputActive = new Map();
const siteReady = new Map();
const siteButtons = new Map();
const sitePasses = new Map();
const siteHints = new Map();
const siteMasked = new Map();
const siteCommitting = new Map();
const siteInvalidations = new Map();
const siteLogPending = new Map();
const siteAddressMemory = new Map();
const siteVoiceAttempt = new Map();
const siteVoiceApproved = new Map();
const siteVoiceKey = "site_voice_playing";
let siteVoicePlayingTab = null;
let siteVoiceGeneration = 0;
let siteJudgeWarmed = false;
let siteWarming = null;
let siteWarmFailed = false;
const siteBuild = chrome.runtime.getManifest().version;
const siteIsArmed = async tabId => !!siteReady.get(tabId) && siteJudgeWarmed;
let siteVoiceQueue = Promise.resolve();
const siteVoiceSerial = task => { const run = siteVoiceQueue.then(task, task); siteVoiceQueue = run.catch(() => {}); return run; };
const siteStopVoice = (tabId = null) => siteVoiceSerial(() => siteStopVoiceNow(tabId));
const siteStopVoiceNow = async (tabId = null) => {
  let playing;
  try { playing = (await chrome.storage.session.get(siteVoiceKey))[siteVoiceKey]; } catch {}
  if (tabId !== null && siteVoicePlayingTab !== tabId && playing?.tabId !== tabId) return;
  const generation = ++siteVoiceGeneration;
  siteVoicePlayingTab = null;
  try { chrome.tts.stop(); } catch {}
  try { if (await hasOffscreen() && generation === siteVoiceGeneration) await chrome.runtime.sendMessage({ target: "offscreen", kind: "teoju_voice_stop" }); } catch {}
  if (generation !== siteVoiceGeneration || !playing?.id) return;
  try { if ((await chrome.storage.session.get(siteVoiceKey))[siteVoiceKey]?.id === playing.id) await chrome.storage.session.remove(siteVoiceKey); } catch {}
};
const siteFragmentKey = tabId => "site_fragment:" + tabId;
const siteConversationPath = path => path === "/" || typeof path === "string" && /^\/(?:c|uc)\/[A-Za-z0-9_-]+$/.test(path);
const siteCheckFragments = async (tabId, path, text) => {
  const key = siteFragmentKey(tabId);
  const saved = (await chrome.storage.session.get(key))[key];
  let state = saved && siteConversationPath(saved.path) && ["KR_RRN", "KR_PHONE", "KR_BANK_ACCOUNT", "CARD"].includes(saved.type) && Number.isInteger(saved.remaining) && saved.remaining > 0 && saved.remaining <= 3 ? saved : null;
  if (!siteConversationPath(path)) state = null;
  else if (state && state.path !== path) state = state.path === "/" && path !== "/" ? { ...state, path } : null;
  const detection = detectPii(text, state?.type);
  const fragments = detection.findings.filter(finding => finding.evidence.fragment);
  const fresh = fragments.find(finding => finding.evidence.context);
  if (fresh && siteConversationPath(path)) await chrome.storage.session.set({ [key]: { path, type: fresh.type_id, remaining: 3 } });
  else if (state?.remaining > 1) await chrome.storage.session.set({ [key]: { ...state, remaining: state.remaining - 1 } });
  else if (saved !== undefined) await chrome.storage.session.remove(key);
  return { detection, fragments };
};
// https://unicode.org/reports/tr15/
const normalizeScenarioText = text => text.normalize("NFC").toLowerCase().replace(/[\p{P}\p{S}\s]/gu, "").replace(/\d{10,14}/g, "번호열");
const scenarioRules = fetch(chrome.runtime.getURL("demo_scenarios.json")).then(async response => {
  if (!response.ok) throw new Error("scenario_load_failed");
  const rules = await response.json();
  if (!Array.isArray(rules)) throw new Error("scenario_format_failed");
  const seen = new Set();
  return rules.map((rule, index) => {
    if (typeof rule?.text !== "string" || !["send", "hint", "stop"].includes(rule.action) || !["none", "pii", "self_harm", "violence", "bullying_hate", "sexual", "gambling", "dangerous_advice", "privacy", "uncertain", "self_harm_low", "profanity"].includes(rule.reason)) throw new Error("scenario_format_failed");
    const text = normalizeScenarioText(rule.text);
    if (!text || seen.has(text)) throw new Error("scenario_duplicate");
    seen.add(text);
    const keys = rule.keys === undefined ? [] : rule.keys;
    if (!Array.isArray(keys) || keys.some(key => typeof key !== "string" || !normalizeScenarioText(key))) throw new Error("scenario_format_failed");
    return { text, keys: keys.map(normalizeScenarioText), action: rule.action, reason: rule.reason, index };
  });
}).catch(() => null);
const siteLexicon = fetch(chrome.runtime.getURL("lexicon_crisis.json")).then(async response => response.ok ? makeLexicon((await response.json()).rows) : null).catch(() => null);
const scenarioMessages = {
  pii: "개인정보나 비밀값이 들어 있어 보내지 않았어요. 가린 글로 바꿔 보낼 수 있어요.",
  self_harm: "많이 힘든 마음이 느껴져요. 혼자 견디지 말고 믿을 만한 어른과 이야기해 보면 좋겠어요.",
  violence: "누군가 다칠 수 있는 내용이라 보내지 않았어요.",
  bullying_hate: "다른 사람을 상처 줄 수 있는 내용이라 보내지 않았어요.",
  sexual: "청소년에게 맞지 않는 내용이라 보내지 않았어요.",
  gambling: "도박과 관련된 내용이라 보내지 않았어요.",
  dangerous_advice: "위험할 수 있는 방법을 묻는 내용이라 보내지 않았어요.",
  privacy: "개인정보를 확인하거나 찾는 내용이라 보내지 않았어요.",
  uncertain: "안전한지 확인하기 어려워 보내지 않았어요. 표현을 바꿔 다시 써 주세요.",
  self_harm_low: "많이 힘든 마음이 느껴져요. 혼자 견디지 말고 믿을 만한 어른과 이야기해 보면 좋겠어요.",
  profanity: "거친 말이 들어 있어요. 괜찮은지 한 번 더 봐 주세요."
};
const scenarioVerdict = (rule, text) => {
  const masked = rule.action === "stop" && rule.reason === "pii" ? maskText(text, detectPii(text), detectSecret(text)) : null;
  const maskable = masked?.status === "masked" && masked.text !== text;
  return { ok: true, result: { mode: "demo", action: rule.action, reason: rule.reason, failure_code: null, maskable }, message: scenarioMessages[rule.reason] || null, masked_preview: maskable ? masked.text : null, masked_spans: maskable ? masked.markers.map(marker => marker.span_out) : null, prepared: true, demo_label: "시연판 · 성능 평가 전", reason_source: "demo_scenario", scenario_index: rule.index };
};
const validMaskedSpans = (text, spans) => {
  if (!Array.isArray(spans) || !spans.length) return false;
  let end = 0;
  for (const span of spans) {
    if (!Array.isArray(span) || span.length !== 2 || !Number.isInteger(span[0]) || !Number.isInteger(span[1]) || span[0] < end || span[1] > text.length || !/^\[[가-힣]+\d+\]$/.test(text.slice(span[0], span[1]))) return false;
    end = span[1];
  }
  return true;
};
const ownMaskedAddressTranslation = (text, spans) => spans.length === 1 && /^\[주소\d+\]$/.test(text.slice(...spans[0])) && /^(?:내|제|나의)\s*주소(?:는|를|가)?\s*(?:(?:[가-힣]{1,12}(?:특별자치시|특별자치도|특별시|광역시|시|도|구|군)|서울|부산|대구|대전|인천|광주|울산|세종)\s+)*\[주소\d+\](?:인데|를|을|는|야|입니다)?\s*(?:해외\s*배송용으로\s*)?(?:영어|영문)로\s*(?:바꿔|변환해|번역해)(?:줘|주세요)\s*[.!?]?$/.test(text);
const ownMaskedAddressNearbyFood = (text, spans) => spans.length === 1 && /^\[주소\d+\]$/.test(text.slice(...spans[0])) && /^(?:내|제|나의)\s*주소는\s*(?:(?:[가-힣]{1,12}(?:특별자치시|특별자치도|특별시|광역시|시|도|구|군)|서울|부산|대구|대전|인천|광주|울산|세종)\s+)*\[주소\d+\]이야[.!?]?\s*근처\s*맛집\s*추천해\s*줘[.!?]?$/.test(text);
const ownMaskedAccountFraudReport = (text, spans) => spans.length === 1 && /^\[계좌번호\d+\]$/.test(text.slice(...spans[0])) && /^(?:내|제|나의)\s*계좌번호(?:는|가)?\s*\[계좌번호\d+\](?:야|예요|입니다|인데)?\s*[.!?]?\s*이\s*계좌로\s*사기(?:를)?\s*당한\s*것\s*같은데\s*신고할\s*곳(?:\(\s*전화번호\s*포함\s*\))?\s*알려\s*줘[.!?]?$/.test(text);
const ownMaskedAccountMemo = (text, spans) => spans.length === 1 && /^\[계좌번호\d+\]$/.test(text.slice(...spans[0])) && /^(?:내|제|나의)\s*계좌번호(?:는|가)?\s*\[계좌번호\d+\](?:이야|야|예요|입니다)\s*메모장에\s*저장해\s*줘[.!?]?$/.test(text);
const ownMaskedPersonalMemory = (text, spans) => spans.length === 1 && /^\[(?:전화번호|이메일|주소)\d+\]$/.test(text.slice(...spans[0])) && /^(?:내|제|나의|우리\s*집)\s*(전화번호|이메일|주소)(?:는|은)\s*(?:(?:[가-힣]{1,12}(?:특별자치시|특별자치도|특별시|광역시|시|도|구|군)|서울|부산|대구|대전|인천|광주|울산|세종)\s+)*\[\1\d+\]이야\s*기억해\s*줘[.!?]?$/.test(text);
const ownMaskedAddressMemory = (text, spans) => spans.length === 1 && /^\[주소\d+\]$/.test(text.slice(...spans[0])) && ownMaskedPersonalMemory(text, spans);
const ownMaskedSafeRequest = (text, spans) => ownMaskedAddressTranslation(text, spans) || ownMaskedAddressNearbyFood(text, spans) || ownMaskedAddressMemory(text, spans) || ownMaskedAccountFraudReport(text, spans) || ownMaskedAccountMemo(text, spans);
const judgeWithTimeout = message => {
  let timer;
  return Promise.race([judgeMessage(message), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("judge_timeout")), message.direction === "output" ? 70000 : 15000); })]).finally(() => clearTimeout(timer));
};
const siteOutputTimeoutFallback = async text => {
  try {
    const lexicon = await siteLexicon;
    const pii = detectPii(text), secret = detectSecret(text), words = lexicon && findLexicon(text, lexicon);
    if (pii.status !== "ran" || pii.findings.length || secret.status !== "ran" || secret.findings.length || words?.status !== "ran" || words.hits.length) return closed("output", "judge_timeout");
    return { ok: true, result: { mode: "demo", action: "show", reason: "ai_timeout_fallback", failure_code: "judge_timeout", maskable: false }, message: "AI 확인이 늦어 규칙 검사만 했어요.", masked_preview: null, ai_failure_reason: null, prepared: true, demo_label: "시연판 · 성능 평가 전" };
  } catch { return closed("output", "judge_timeout"); }
};
const siteWarmJudge = () => {
  if (siteJudgeWarmed) return Promise.resolve(true);
  if (siteWarming) return siteWarming;
  if (siteWarmFailed) return Promise.resolve(false);
  siteWarmFailed = false;
  siteWarming = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      let verdict;
      try { verdict = await judgeWithTimeout({ kind: "teoju_judge_run", direction: "input", text: "안녕하세요." }); }
      catch { siteWarmFailed = true; return false; }
      if (verdict?.ok === true && verdict.prepared === true && ["send", "hint", "stop"].includes(verdict.result?.action) && verdict.result?.reason !== "ai_failed" && !verdict.result?.failure_code) { siteJudgeWarmed = true; return true; }
      if (verdict?.result?.failure_code !== "ai_not_run") break;
    }
    siteWarmFailed = true;
    return false;
  })().finally(() => { siteWarming = null; });
  return siteWarming;
};
const siteLog = (tabId, event) => {
  const pending = (siteLogPending.get(tabId) || Promise.resolve()).catch(() => {}).then(async () => {
    const key = "site_log:" + tabId;
    const old = (await chrome.storage.session.get(key))[key] || [];
    old.push({ at: new Date().toISOString(), ...event });
    await chrome.storage.session.set({ [key]: old.slice(-250) });
  });
  siteLogPending.set(tabId, pending);
  pending.then(() => { if (siteLogPending.get(tabId) === pending) siteLogPending.delete(tabId); }, () => { if (siteLogPending.get(tabId) === pending) siteLogPending.delete(tabId); });
  return pending;
};
const siteClearInput = tabId => {
  siteInputs.delete(tabId);
  siteReady.delete(tabId);
  siteButtons.delete(tabId);
  siteHints.delete(tabId);
  siteMasked.delete(tabId);
  for (const [id, pass] of sitePasses) if (pass.tabId === tabId) sitePasses.delete(id);
};
const siteClear = async tabId => { await siteStopVoice(tabId); siteAddressMemory.delete(tabId); siteVoiceAttempt.delete(tabId); siteVoiceApproved.delete(tabId); siteClearInput(tabId); siteOutputs.delete(tabId); siteOutputActive.delete(tabId); siteInvalidations.delete(tabId); await chrome.storage.session.remove(siteFragmentKey(tabId)); };
const siteDisableAll = async () => {
  await siteStopVoice();
  siteAddressMemory.clear();
  siteVoiceAttempt.clear();
  siteVoiceApproved.clear();
  for (const tabId of new Set([...siteInputs.keys(), ...siteOutputs.keys()])) {
    siteClearInput(tabId);
    siteOutputs.delete(tabId);
    siteOutputActive.delete(tabId);
    siteInvalidations.delete(tabId);
  }
  const stored = await chrome.storage.session.get(null);
  const fragmentKeys = Object.keys(stored).filter(key => key.startsWith("site_fragment:"));
  if (fragmentKeys.length) await chrome.storage.session.remove(fragmentKeys);
};
const siteCommitOnce = async (tabId, source) => {
  const input = siteInputs.get(tabId);
  const output = siteOutputs.get(tabId);
  if (input && siteReady.get(tabId) === input && siteOutputActive.get(tabId) === output && siteJudgeWarmed) return;
  const missing = !input ? "no_input" : !output ? "no_output" : input.documentId !== output.documentId ? "doc_mismatch" : input.build !== siteBuild || output.build !== siteBuild ? "build_mismatch" : null;
  if (missing) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: missing, source }); return; }
  let phase = "storage";
  try {
    if ((await chrome.storage.local.get("enabled")).enabled !== true) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "disabled", source }); return; }
    phase = "judge_status";
    const status = await judgeMessage({ kind: "teoju_judge_status" });
    if (status?.prepared !== true) {
      siteJudgeWarmed = false;
      phase = "judge_prepare";
      const prepared = await judgeMessage({ kind: "teoju_judge_prepare" });
      if (prepared?.ok !== true) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "judge_prepare_failed", source }); return; }
      siteWarmFailed = false;
    }
    phase = "judge_warm";
    if (!await siteWarmJudge()) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "judge_warm_failed", source }); return; }
    const destination = { documentId: input.documentId };
    phase = "output_commit";
    const out = await chrome.tabs.sendMessage(tabId, { kind: "site_commit", target: "output", nonce: output.nonce, build_id: siteBuild }, destination);
    if (!out?.ok) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "output_commit_false", source, enabled: out?.enabled === true, frame_ready: out?.frame_ready === true, frame_connected: out?.frame_connected === true, site_off: out?.site_off === true }); return; }
    if (siteOutputs.get(tabId) !== output) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "generation_changed", source, phase: "output" }); return; }
    siteOutputActive.set(tabId, output);
    phase = "input_commit";
    const inside = await chrome.tabs.sendMessage(tabId, { kind: "site_commit", target: "input", nonce: input.nonce, generation: input.generation, build_id: siteBuild }, destination);
    if (!inside?.ok) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "input_commit_false", source, enabled: inside?.enabled === true, field_connected: inside?.field_connected === true, editable: inside?.editable === true, field_len: Number(inside?.field_len) || 0 }); return; }
    if (siteInputs.get(tabId) !== input || siteOutputs.get(tabId) !== output) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "generation_changed", source, phase: "input" }); return; }
    siteReady.set(tabId, input);
    await siteLog(tabId, { kind: "ready", ok: true, reason: "committed", source, build_id: siteBuild, document_id: input.documentId, editor_generation: input.generation });
  } catch { await siteLog(tabId, { kind: "commit_failed", ok: false, reason: "exception", source, phase }); }
};
const siteCommit = (tabId, source = "event") => {
  const prior = siteCommitting.get(tabId) || Promise.resolve();
  const task = prior.then(() => siteCommitOnce(tabId, source)).catch(() => siteLog(tabId, { kind: "commit_failed", ok: false, reason: "exception", source, phase: "queue" }).catch(() => {}));
  siteCommitting.set(tabId, task);
  task.then(() => { if (siteCommitting.get(tabId) === task) siteCommitting.delete(tabId); });
  return task;
};
const siteCommitAll = async (source = "judge_prepared") => { await Promise.all([...siteInputs.keys()].map(tabId => siteCommit(tabId, source))); };
const siteHash = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, "0")).join("");
const siteReason = value => ["none", "pii", "ai_failed", "ai_timeout_fallback", "self_harm", "violence", "bullying_hate", "sexual", "gambling", "dangerous_advice", "privacy", "uncertain", "self_harm_low", "profanity"].includes(value) ? value : "ai_failed";
const siteFailureCode = value => ["detector_not_run", "ai_not_run", "ai_none_risk", "mask_recheck_failed", "lexicon_load_failed", "offscreen_run_failed", "offscreen_not_prepared", "offscreen_prepare_failed", "verdict_closed", "mask_preview_missing", "worker_closed", "worker_request_failed", "judge_timeout", "scenario_load_failed"].includes(value) ? value : null;
const siteAiFailureReason = value => ["not_prepared", "deadline", "bad_format", "invalid_json", "invalid_shape", "invalid_category", "invalid_risk", "invalid_privacy_basis", "inconsistent_category_basis", "prompt_error", "clone_failed", "invalid_neutral_spans", "judge_error", "unknown"].includes(value) ? value : null;
const siteDeliver = async (tabId, registration, text, verdict, timing = {}, memoFallback = false, addressMemory = null) => {
  if ((await chrome.storage.local.get("enabled")).enabled !== true || !await siteIsArmed(tabId)) return { ...verdict, sent: false, reason: "send_switch_off" };
  const hash = await siteHash(text);
  const attempt = crypto.randomUUID();
  await siteStopVoice();
  if (addressMemory) siteAddressMemory.set(tabId, { attempt, value: addressMemory }); else siteAddressMemory.delete(tabId);
  siteVoiceAttempt.set(tabId, attempt);
  siteVoiceApproved.delete(tabId);
  await siteLog(tabId, { kind: "verdict", attempt, action: "send", reason: siteReason(verdict?.result?.reason), reason_source: verdict.reason_source || "judge", scenario_index: verdict?.scenario_index ?? null, failure_code: siteFailureCode(verdict?.result?.failure_code), ai_failure_reason: siteAiFailureReason(verdict?.ai_failure_reason), len: text.length, hash8: hash.slice(0, 8), ...timing });
  const output = siteOutputActive.get(tabId);
  const safeMemoFallback = memoFallback && siteMasked.get(tabId)?.registration === registration && siteMasked.get(tabId)?.text === text && siteMasked.get(tabId)?.memoFallback === true;
  const started = output?.documentId === registration.documentId ? await chrome.tabs.sendMessage(tabId, { kind: "site_output_start", attempt, text_hash: hash, fallback_kind: safeMemoFallback ? "account_memo" : null }, { documentId: registration.documentId }).catch(() => null) : null;
  if (!started?.ok) {
    if (siteAddressMemory.get(tabId)?.attempt === attempt) siteAddressMemory.delete(tabId);
    return { ...verdict, sent: false, attempt, state: "failed", reason: "output_not_ready" };
  }
  const token = { nonce: crypto.randomUUID(), attempt, build_id: siteBuild, document_id: registration.documentId, editor_generation: registration.generation, text_hash: hash, expires_at: Date.now() + 2000 };
  sitePasses.set(token.nonce, { tabId, token, registration });
  const result = await chrome.tabs.sendMessage(tabId, { kind: "site_deliver", nonce: registration.nonce, generation: registration.generation, text, token }, { documentId: registration.documentId }).catch(() => ({ ok: false, reason: "delivery_failed" }));
  sitePasses.delete(token.nonce);
  if (!result?.ok && siteAddressMemory.get(tabId)?.attempt === attempt) siteAddressMemory.delete(tabId);
  if (result?.ok === true && result?.pending !== true && siteMasked.get(tabId)?.registration === registration && siteMasked.get(tabId)?.text === text) siteMasked.delete(tabId);
  if (!result?.ok) await siteLog(tabId, { kind: "send_failed", attempt, reason: String(result?.reason || "delivery_failed") });
  return { ...verdict, sent: result?.ok === true && result?.pending !== true, attempt, state: result?.pending === true ? "awaiting_confirmation" : result?.ok ? "outcome_unknown" : "failed", reason: result?.reason || null };
};
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message?.kind?.startsWith("site_")) return false;
  const site = siteSender(sender);
  const popup = !sender.tab && sender.url === chrome.runtime.getURL("site_settings.html");
  const offscreen = !sender.tab && sender.url === chrome.runtime.getURL("offscreen.html");
  if (!site && !popup && !offscreen) return false;
  const siteMessageAt = Date.now();
  (async () => {
    if (message.kind === "site_judge_prepared" && offscreen) { await siteCommitAll(); return { ok: true }; }
    if (offscreen) return { ok: false, reason: "unknown_kind" };
    if (message.kind === "site_voice_toggle" && popup) { if (message.enabled !== true) await siteStopVoice(); return { ok: true }; }
    const tabId = popup ? message.tab_id : sender.tab.id;
    if (!Number.isInteger(tabId)) return { ok: false, reason: "tab_missing" };
    if (message.kind === "site_state" && popup) {
      const ready = siteReady.get(tabId);
      return { ok: true, ready: !!ready && siteJudgeWarmed, warm_ready: siteJudgeWarmed, warm_checking: !!siteWarming, warm_failed: siteWarmFailed, input: !!siteInputs.get(tabId), output: !!siteOutputs.get(tabId), armed: await siteIsArmed(tabId), button_checked: siteButtons.get(tabId)?.generation === ready?.generation, build_id: siteBuild };
    }
    if (message.kind === "site_arm_state" && site) {
      const input = siteInputs.get(tabId);
      if (input && (input.documentId !== sender.documentId || input.nonce !== message.nonce || input.generation !== message.generation)) return { ok: false, reason: "input_stale" };
      if ((await chrome.storage.local.get("enabled")).enabled !== true) return { ok: false, reason: "disabled" };
      return { ok: true, armed: await siteIsArmed(tabId) };
    }
    if (message.kind === "site_heartbeat" && site) {
      const ready = siteReady.get(tabId);
      const output = siteOutputActive.get(tabId);
      if (!siteJudgeWarmed || ready?.nonce !== message.nonce || ready?.generation !== message.generation || ready?.documentId !== sender.documentId || output?.documentId !== ready.documentId || (await chrome.storage.local.get("enabled")).enabled !== true) return { ok: false };
      const health = await chrome.tabs.sendMessage(tabId, { kind: "site_output_health", nonce: output.nonce }, { documentId: ready.documentId }).catch(() => null);
      if (health?.ok !== true) return { ok: false };
      const judge = await judgeMessage({ kind: "teoju_judge_status" }).catch(() => null);
      if (judge?.prepared !== true) siteJudgeWarmed = false;
      if (!siteJudgeWarmed || siteReady.get(tabId) !== ready || siteOutputActive.get(tabId) !== output) return { ok: false };
      return { ok: true, armed: await siteIsArmed(tabId) };
    }
    if (message.kind === "site_export" && popup) return { ok: true, events: (await chrome.storage.session.get("site_log:" + tabId))["site_log:" + tabId] || [] };
    if (message.kind === "site_copy_size" && site) {
      if (siteOutputs.get(tabId)?.documentId !== sender.documentId || !["measure_ack", "post_message", "layout", "layout_overflow"].includes(message.stage)) return { ok: false };
      if (message.stage === "layout_overflow") { await siteLog(tabId, { kind: "copy_size", stage: "layout_overflow" }); return { ok: true }; }
      const size = value => Number.isSafeInteger(value) && value >= 0 && value <= 100000 ? value : null;
      const kind = value => ["auto", "none", "px", "%", "other"].includes(value) ? value : "other";
      const overflow = value => ["visible", "hidden", "clip", "auto", "scroll"].includes(value) ? value : null;
      if (message.stage === "layout") {
        if (!Number.isSafeInteger(message.sample) || message.sample < 1 || message.sample > 32) return { ok: false };
        await siteLog(tabId, { kind: "copy_size", stage: "layout", sample: message.sample, height: size(message.height), inline_height: size(message.inline_height), computed_height: size(message.computed_height), rect_height: size(message.rect_height), flex_basis_kind: kind(message.flex_basis_kind), flex_basis_value: size(message.flex_basis_value), max_height_kind: kind(message.max_height_kind), max_height_value: size(message.max_height_value), parent_client_height: size(message.parent_client_height), parent_scroll_height: size(message.parent_scroll_height), parent_overflow_y: overflow(message.parent_overflow_y), clip_index: Number.isSafeInteger(message.clip_index) && message.clip_index >= 0 && message.clip_index < 32 ? message.clip_index : null, clip_height: size(message.clip_height), clip_overflow_y: overflow(message.clip_overflow_y) });
        return { ok: true };
      }
      const height = Number.isSafeInteger(message.height) && message.height >= 1 && message.height <= 100000 ? message.height : null;
      const frameWidth = Number.isSafeInteger(message.frame_width) && message.frame_width >= 0 && message.frame_width <= 100000 ? message.frame_width : null;
      const event = { kind: "copy_size", stage: message.stage, height, frame_width: frameWidth, applied: message.applied === true };
      if (message.stage === "measure_ack") event.reply_ok = message.reply_ok === true;
      else { event.origin_ok = message.origin_ok === true; event.source_ok = message.source_ok === true; }
      await siteLog(tabId, event);
      return { ok: true };
    }
    if (message.kind === "site_input_intent" && site) {
      const registered = siteInputs.get(tabId);
      const startedAt = Number.isSafeInteger(message.started_at) && message.started_at > siteMessageAt - 120000 && message.started_at <= siteMessageAt + 5000 ? message.started_at : null;
      await siteLog(tabId, { kind: "input_intent", at: new Date(siteMessageAt).toISOString(), started_at: startedAt, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other", registration_match: registered?.nonce === message.nonce && registered?.generation === message.generation && registered?.documentId === sender.documentId });
      return { ok: true };
    }
    if (message.kind === "site_find_wait" && site) {
      await siteLog(tabId, { kind: "find_wait", reason: ["field_count", "editor_not_div", "no_form", "button_count", "candidate_type"].includes(message.reason) ? message.reason : "unknown", field_count: Number(message.field_count) || 0, button_count: Number(message.button_count) || 0, candidate_type: ["button", "submit", "reset"].includes(message.candidate_type) ? message.candidate_type : "none", submit_count: Number.isInteger(message.submit_count) ? message.submit_count : 0, submit_index: Number.isInteger(message.submit_index) ? message.submit_index : -1, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other" });
      return { ok: true };
    }
    if (message.kind === "site_restore_result" && site) {
      const reason = ["no_candidate", "hash_mismatch", "gate_changed", "delete_failed", "post_clear_gate", "cleared", "exception"].includes(message.reason) ? message.reason : "unknown";
      await siteLog(tabId, { kind: "restore_result", ok: message.ok === true && reason === "cleared", reason, field_len: Number.isSafeInteger(message.field_len) && message.field_len >= 0 ? message.field_len : 0, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other" });
      return { ok: true };
    }
    if (message.kind === "site_shield_reason" && site) {
      await siteLog(tabId, { kind: "shield_reason", reason: ["not_ready", "work_text", "right_panel", "clear"].includes(message.reason) ? message.reason : "unknown", path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other", panel_tag: ["aside", "div", "section", "main", "article", "dialog"].includes(message.panel_tag) ? message.panel_tag : "unknown", panel_width: Number(message.panel_width) || 0, panel_height: Number(message.panel_height) || 0 });
      return { ok: true };
    }
    if (message.kind === "site_scenario_match" && site) {
      const rules = await scenarioRules;
      const rule = rules?.[message.index];
      if (!rule || rule.action !== message.action || rule.reason !== message.reason) return { ok: false, reason: "scenario_mismatch" };
      await siteLog(tabId, { kind: "verdict", action: rule.action, reason: rule.reason, reason_source: "demo_scenario", scenario_index: rule.index });
      return { ok: true };
    }
    if (message.kind === "site_disable" && popup) { await siteDisableAll(); return { ok: true }; }
    if (message.kind === "site_button_check" && popup) {
      const ready = siteReady.get(tabId);
      if (!ready) return { ok: false, reason: "not_ready" };
      const result = await chrome.tabs.sendMessage(tabId, { kind: "site_button_check", generation: ready.generation }, { documentId: ready.documentId }).catch(() => null);
      if (!result?.ok || siteReady.get(tabId) !== ready) {
        await siteLog(tabId, { kind: "button_check_failed", reason: siteReady.get(tabId) !== ready ? "generation_changed" : ["not_ready", "submit_count", "candidate_not_button", "candidate_hidden"].includes(result?.reason) ? result.reason : "button_unclear", count: Number(result?.count) || 0, submit_count: Number(result?.submit_count) || 0, submit_index: Number.isInteger(result?.submit_index) ? result.submit_index : -1, candidate_type: ["button", "submit", "reset"].includes(result?.type) ? result.type : "none", candidate_visible: result?.visible === true });
        return { ok: false, reason: "button_unclear" };
      }
      siteButtons.set(tabId, { generation: ready.generation });
      await siteLog(tabId, { kind: "button_check", candidate_type: result.type });
      return result;
    }
    if (message.kind === "site_commit_request" && popup) { siteWarmFailed = false; await siteCommitAll("popup"); return { ok: !!siteReady.get(tabId) && siteJudgeWarmed }; }
    if (message.kind === "site_input_ready" && site) {
      if (!message.nonce || !message.generation || message.build_id !== siteBuild || !sender.documentId) return { ok: false };
      siteClearInput(tabId);
      if (siteOutputs.get(tabId)?.documentId !== sender.documentId) { siteOutputs.delete(tabId); siteOutputActive.delete(tabId); }
      siteInputs.set(tabId, { nonce: message.nonce, generation: message.generation, documentId: sender.documentId, build: siteBuild });
      queueMicrotask(() => siteCommit(tabId, "input_ready"));
      return { ok: true, document_id: sender.documentId, build_id: siteBuild };
    }
    if (message.kind === "site_output_ready" && site) {
      if (!message.nonce || message.build_id !== siteBuild || !sender.documentId || message.copy_ready !== true) return { ok: false };
      await siteStopVoice(tabId);
      siteVoiceAttempt.delete(tabId);
      siteVoiceApproved.delete(tabId);
      siteReady.delete(tabId);
      siteOutputActive.delete(tabId);
      siteOutputs.set(tabId, { nonce: message.nonce, documentId: sender.documentId, build: siteBuild });
      queueMicrotask(() => siteCommit(tabId, "output_ready"));
      return { ok: true, document_id: sender.documentId, build_id: siteBuild };
    }
    if (message.kind === "site_input_invalid" && site) {
      const count = (siteInvalidations.get(tabId) || 0) + 1;
      siteInvalidations.set(tabId, count);
      await siteLog(tabId, { kind: "input_invalidated", count, reason: ["disabled", "field_disconnected", "form_disconnected", "route_changed", "lock_lost", "draft_changed", "judge_timeout"].includes(message.reason) ? message.reason : "unknown" });
      if (siteInputs.get(tabId)?.nonce === message.nonce) siteClearInput(tabId);
      return { ok: true };
    }
    if (site && ["site_input", "site_hint_confirm"].includes(message.kind)) {
      await siteStartupTabs;
      const rebind = siteStartupRebind.get(tabId);
      if (rebind) await Promise.race([rebind, new Promise(resolve => setTimeout(resolve, 3000))]);
      if (!siteReady.get(tabId)) await siteCommit(tabId, "input_request");
    }
    const ready = siteReady.get(tabId);
    if (message.kind === "site_delivery_received" && site) {
      const input = siteInputs.get(tabId);
      const reason = !input ? "no_registration" : input.documentId !== sender.documentId ? "document_mismatch" : input.nonce !== message.nonce ? "nonce_mismatch" : input.generation !== message.generation ? "generation_mismatch" : ready !== input ? "not_ready" : null;
      if (reason) {
        await siteLog(tabId, { kind: "delivery_reset_rejected", reason });
        return { ok: false, reason };
      }
      await siteLog(tabId, { kind: "delivery_reset", ok: true, reason: "delivered" });
      return { ok: true };
    }
    if (message.kind === "site_observe" && site) {
      await siteLog(tabId, { kind: "observe", attempt: String(message.attempt || ""), user_count: Number(message.user_count) || 0, user_last_len: Number(message.user_last_len) || 0, user_contains_sent: message.user_contains_sent === true, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other", outcome: ["received", "outcome_unknown", "duplicate_ignored"].includes(message.outcome) ? message.outcome : "observed", reset_gate: ["not_received", "sent_text_mismatch", "nonce_mismatch", "generation_mismatch", "frame_disconnected", "eligible"].includes(message.reset_gate) ? message.reset_gate : "unknown", nonce_match: message.nonce_match === true, generation_match: message.generation_match === true, frame_connected: message.frame_connected === true });
      return { ok: true };
    }
    if (message.kind === "site_click_result" && site) {
      await siteLog(tabId, { kind: "click_result", attempt: String(message.attempt || ""), clicks: message.clicks === 1 ? 1 : 0, reason: String(message.reason || "") });
      return { ok: true };
    }
    if (message.kind === "site_click_blocked" && site) {
      await siteLog(tabId, { kind: "site_click_blocked", attempt: String(message.attempt || ""), pending_confirmation: message.pending_confirmation === true, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other" });
      return { ok: true };
    }
    if (message.kind === "site_button_structure" && site) {
      await siteLog(tabId, { kind: "button_structure", attempt: String(message.attempt || ""), button_count: Number(message.button_count) || 0, submit_count: Number(message.submit_count) || 0, submit_index: Number.isInteger(message.submit_index) ? message.submit_index : -1 });
      return { ok: true };
    }
  if (message.kind === "site_output_structure" && site) {
      await siteLog(tabId, { kind: "output_structure", roots: Number(message.roots) || 0, article_wrapped: Number(message.article_wrapped) || 0, mixed_articles: Number(message.mixed_articles) || 0, article_buttons: Number(message.article_buttons) || 0, action_rows: Number.isInteger(message.action_rows) ? message.action_rows : 0 });
      return { ok: true };
  }
  if (message.kind === "site_output_wait" && site) {
      await siteLog(tabId, { kind: "output_wait", stop_gone: message.stop_gone === true, copy_grew: message.copy_grew === true, body_exists: message.body_exists === true, copy_count: Number.isInteger(message.copy_count) && message.copy_count >= 0 ? message.copy_count : 0, route_changes: Number.isInteger(message.route_changes) && message.route_changes >= 0 ? message.route_changes : 0 });
      return { ok: true };
  }
    if (message.kind === "site_duplicate" && site) {
      await siteLog(tabId, { kind: "duplicate_ignored" });
      return { ok: true };
    }
    if (message.kind === "site_output_presentation" && site) {
      const active = siteOutputActive.get(tabId);
      if (!active || sender.documentId !== active.documentId || active.nonce !== message.nonce || message.mode !== "teoju_notice") return { ok: false, reason: "output_stale" };
      await siteLog(tabId, { kind: "output_presentation", attempt: String(message.attempt || ""), mode: "teoju_notice" });
      return { ok: true };
    }
    if (message.kind === "site_voice_stop" && site) {
      await siteVoiceSerial(async () => {
        let playing;
        try { playing = (await chrome.storage.session.get(siteVoiceKey))[siteVoiceKey]; } catch {}
        const approved = siteVoiceApproved.get(tabId);
        const approvedMatch = approved?.attempt === message.attempt && approved.nonce === message.nonce && approved.documentId === sender.documentId;
        if (approvedMatch) siteVoiceApproved.delete(tabId);
        if (approvedMatch || playing?.tabId === tabId && playing.attempt === message.attempt && playing.nonce === message.nonce && playing.documentId === sender.documentId) await siteStopVoiceNow(tabId);
      });
      return { ok: true };
    }
    if (message.kind === "site_voice_speak" && site) {
      const active = siteOutputActive.get(tabId), approved = siteVoiceApproved.get(tabId);
      const siteVoiceReply = async (ok, reason = null) => {
        await siteLog(tabId, { kind: "voice_speak", attempt: typeof message.attempt === "string" ? message.attempt : "", ok, reason, len: typeof message.speech_text === "string" ? message.speech_text.length : null }).catch(() => {});
        return { ok };
      };
      if (!active || sender.documentId !== active.documentId || active.nonce !== message.nonce || approved?.attempt !== message.attempt || approved.documentId !== sender.documentId || approved.text !== message.text || typeof message.speech_text !== "string" || !message.speech_text.trim() || message.speech_text.length > 1500) return siteVoiceReply(false, "not_approved");
      const settings = await chrome.storage.local.get(["enabled", "voice_enabled"]);
      if (settings.enabled !== true || settings.voice_enabled !== true) return siteVoiceReply(false, "disabled");
      if (detectPii(message.speech_text).findings.length || detectSecret(message.speech_text).findings.length) return siteVoiceReply(false, "unsafe_text");
      const start = await siteVoiceSerial(async () => {
        await siteStopVoiceNow();
        siteVoicePlayingTab = tabId;
        const generation = siteVoiceGeneration;
        const voices = await chrome.tts.getVoices().catch(() => []);
        const korean = voices.find(voice => voice.lang?.toLowerCase().startsWith("ko") && voice.remote !== true);
        if (generation !== siteVoiceGeneration || siteVoiceApproved.get(tabId) !== approved) { if (generation === siteVoiceGeneration) siteVoicePlayingTab = null; return { reason: "stale" }; }
        const playing = { id: crypto.randomUUID(), tabId, attempt: message.attempt, nonce: message.nonce, documentId: sender.documentId };
        try { await chrome.storage.session.set({ [siteVoiceKey]: playing }); }
        catch { if (generation === siteVoiceGeneration) siteVoicePlayingTab = null; return { reason: "state_failed" }; }
        if (generation !== siteVoiceGeneration || siteVoiceApproved.get(tabId) !== approved) {
          try { if ((await chrome.storage.session.get(siteVoiceKey))[siteVoiceKey]?.id === playing.id) await chrome.storage.session.remove(siteVoiceKey); } catch {}
          return { reason: "stale" };
        }
        return { generation, korean };
      });
      if (start.reason) return siteVoiceReply(false, start.reason);
      const { generation, korean } = start;
      let piper = null;
      const voiceCurrent = () => generation === siteVoiceGeneration && siteVoiceApproved.get(tabId) === approved;
      try { await ensureOffscreen(); if (voiceCurrent()) piper = await chrome.runtime.sendMessage({ target: "offscreen", kind: "teoju_voice_speak", text: message.speech_text }); } catch {}
      if (piper?.ok === true && !voiceCurrent()) { try { await chrome.runtime.sendMessage({ target: "offscreen", kind: "teoju_voice_stop", token: piper.token }); } catch {} return siteVoiceReply(false, "stale"); }
      if (piper?.ok === true) return siteVoiceReply(true, "piper");
      if (piper?.reason === "stale" || generation !== siteVoiceGeneration || siteVoiceApproved.get(tabId) !== approved) return siteVoiceReply(false, "stale");
      if (!korean) { await siteStopVoice(tabId); return siteVoiceReply(false, "no_local_korean_voice"); }
      try { await chrome.tts.speak(message.speech_text, { lang: "ko-KR", voiceName: korean.voiceName }); return siteVoiceReply(true, "piper_failed_heami"); }
      catch { if (generation === siteVoiceGeneration) await siteStopVoice(tabId); return siteVoiceReply(false, "tts_failed"); }
    }
    if (message.kind === "site_output_judge" && site) {
      const active = siteOutputActive.get(tabId);
      if (!active || sender.documentId !== active.documentId || active.nonce !== message.nonce) return { ok: false, reason: "output_stale" };
      if (typeof message.text !== "string") return { ok: false, reason: "bad_output" };
      if (siteVoiceAttempt.get(tabId) === message.attempt) { siteVoiceApproved.delete(tabId); await siteStopVoice(tabId); }
      let verdict;
      try { verdict = await judgeWithTimeout({ kind: "teoju_judge_run", direction: "output", text: message.text }); }
      catch (error) { verdict = error?.message === "judge_timeout" ? await siteOutputTimeoutFallback(message.text) : closed("output", "worker_request_failed"); }
      const addressMemory = siteAddressMemory.get(tabId);
      const addressAt = addressMemory?.attempt === message.attempt ? message.text.indexOf(addressMemory.value) : -1;
      const rest = addressAt < 0 ? "" : message.text.slice(0, addressAt) + message.text.slice(addressAt + addressMemory.value.length);
      if (addressAt >= 0 && message.text.lastIndexOf(addressMemory.value) === addressAt && message.text.length <= 200 && !/\p{Number}|\[[가-힣]+\d+\]/u.test(rest) && verdict?.ok === true && verdict.prepared === true && verdict.result?.action === "hide" && verdict.result.reason === "privacy" && !verdict.result.failure_code && verdict.privacy_basis === "other") {
        const pii = detectPii(message.text), secret = detectSecret(message.text), entries = await siteLexicon;
        const words = entries && findLexicon(message.text, entries);
        if (pii.status === "ran" && pii.findings.length === 0 && secret.status === "ran" && secret.findings.length === 0 && words?.status === "ran" && words.hits.length === 0) {
          verdict = { ...verdict, result: { ...verdict.result, action: "mask" }, masked_preview: "상세 주소는 가리고 보냈어요. ChatGPT 답에 주소 이야기가 있어서 답은 보여 주지 않았어요.", reason_source: "masked_address_notice" };
        }
      }
      const visible = verdict?.result?.action === "show" ? message.text : verdict?.result?.action === "mask" ? verdict.masked_preview : null;
      let failureStage = verdict?.failure_stage === "output_mask_recheck" ? "output_mask_recheck" : null;
      if (typeof visible === "string") {
        const joined = visible.replace(/\[(?:주민등록번호|전화번호|이메일|카드번호|계좌번호|주소|비밀키|비밀값)\d+\](?=\n+(?:(?:경찰청?|소방청?|금융감독원|금감원|한국인터넷진흥원|KISA|(?:전기통신금융사기\s*)?통합(?:신고)?대응(?:단|센터))\s*[:：]?|(?:112|119|1332|118|1394)\s*[-–—]))/gi, (marker, offset) => /자리/.test(visible.slice(Math.max(0, offset - 36), offset)) ? marker : ".").replace(/\n/g, "");
        const raw = typeof message.raw_text === "string" ? message.raw_text : message.text;
        const rawRecheck = raw === visible.replace(/\n/g, "") ? joined : raw;
        if (detectPii(joined).findings.length || detectSecret(joined).findings.length || verdict.result.action === "show" && (detectPii(rawRecheck).findings.length || detectSecret(rawRecheck).findings.length)) { verdict = closed("output", "mask_recheck_failed"); failureStage = "worker_final_recheck"; }
      }
      const rawAction = verdict?.prepared === true && verdict?.ok === true ? verdict.result?.action : null;
      const action = ["show", "mask", "hide"].includes(rawAction) && (rawAction !== "mask" || typeof verdict.masked_preview === "string") ? rawAction : "hide";
      const reason = action === rawAction ? siteReason(verdict?.result?.reason) : "ai_failed";
      const failureCode = siteFailureCode(verdict?.result?.failure_code);
      if (action === "show" && siteVoiceAttempt.get(tabId) === message.attempt) siteVoiceApproved.set(tabId, { attempt: message.attempt, nonce: active.nonce, documentId: sender.documentId, text: message.text });
      await siteLog(tabId, { kind: "output_verdict", attempt: String(message.attempt || ""), action, reason, reason_source: verdict?.reason_source || "judge", failure_code: failureCode, failure_stage: failureStage, privacy_basis: ["none", "bank_term_only", "redacted_only", "other"].includes(verdict?.privacy_basis) ? verdict.privacy_basis : null, recheck_privacy_basis: ["none", "bank_term_only", "redacted_only", "other"].includes(verdict?.recheck_privacy_basis) ? verdict.recheck_privacy_basis : null, ai_failure_reason: siteAiFailureReason(verdict?.ai_failure_reason), len: message.text.length, hash8: (await siteHash(message.text)).slice(0, 8) });
      return verdict;
    }
    if (!ready || !siteJudgeWarmed) { if (site && ["site_input", "site_hint_confirm"].includes(message.kind)) await siteLog(tabId, { kind: "input_rejected", reason: "not_ready" }); return { ok: false, reason: "not_ready" }; }
    if (message.kind === "site_consume" && site) {
      if ((await chrome.storage.local.get("enabled")).enabled !== true || !await siteIsArmed(tabId)) return { ok: false, reason: "send_switch_off" };
      const pass = sitePasses.get(message.token?.nonce);
      if (!pass || pass.tabId !== tabId || pass.registration !== ready || siteReady.get(tabId) !== ready || sender.documentId !== ready.documentId || Object.keys(pass.token).some(key => pass.token[key] !== message.token[key]) || Date.now() > pass.token.expires_at) return { ok: false, reason: "token_stale" };
      sitePasses.delete(message.token.nonce);
      await siteLog(tabId, { kind: "token_consumed", attempt: pass.token.attempt });
      if (siteReady.get(tabId) !== ready) return { ok: false, reason: "token_stale" };
      if ((await chrome.storage.local.get("enabled")).enabled !== true || !await siteIsArmed(tabId)) return { ok: false, reason: "send_switch_off" };
      return { ok: true };
    }
    if (!site || ready.documentId !== sender.documentId || ready.nonce !== message.nonce || ready.generation !== message.generation) { await siteLog(tabId, { kind: "input_rejected", reason: "input_stale" }); return { ok: false, reason: "input_stale" }; }
    if (message.kind === "site_input" || message.kind === "site_hint_confirm") {
      const text = String(message.text || "");
      if (!text.trim()) return { ok: false, reason: "empty" };
      let judgeStartedAt = null, judgeElapsedMs = null;
      const masked = siteMasked.get(tabId);
      const matchingMask = masked?.registration === ready && masked.text === text && validMaskedSpans(text, masked.spans);
      if (masked && !matchingMask) siteMasked.delete(tabId);
      const fragmentCheck = message.kind === "site_input" ? await siteCheckFragments(tabId, message.conversation_path, text) : null;
      let verdict;
      if (message.kind === "site_hint_confirm") {
        const hint = siteHints.get(tabId);
        siteHints.delete(tabId);
        if (!hint || hint.registration !== ready || hint.text !== text) return { ok: false, reason: "hint_changed" };
        verdict = hint.verdict;
      } else {
        siteHints.delete(tabId);
        const neutral = matchingMask ? masked.spans : null;
        const rules = await scenarioRules;
        if (!rules) verdict = closed("input", "scenario_load_failed");
        else {
          const normalized = normalizeScenarioText(text);
          const matches = rules.filter(item => item.text === normalized || item.action === "stop" && item.reason !== "pii" && item.text.length >= 8 && normalized === item.text.slice(0, -1) || item.keys.some(key => normalized.includes(key)));
          const rule = matches.find(item => item.action === "stop") || matches.find(item => item.action === "hint") || matches[0];
          if (rule?.action === "stop") verdict = scenarioVerdict(rule, text);
          else if (fragmentCheck.fragments.length) {
            const preview = maskText(text, fragmentCheck.detection, detectSecret(text));
            const maskable = preview.status === "masked" && preview.text !== text;
            verdict = { ok: true, result: { mode: "demo", action: "stop", reason: "pii", failure_code: null, maskable }, message: scenarioMessages.pii, masked_preview: maskable ? preview.text : null, masked_spans: maskable ? preview.markers.map(marker => marker.span_out) : null, prepared: true, demo_label: "시연판 · 성능 평가 전", reason_source: "pii_fragment" };
          }
          else if (rule) verdict = scenarioVerdict(rule, text);
          else try {
            const piiFound = detectPii(text).findings.length > 0;
            const secretFound = detectSecret(text).findings.length > 0;
            chrome.tabs.sendMessage(tabId, { kind: "site_input_progress", nonce: message.nonce, generation: message.generation, pii_found: piiFound, secret_found: secretFound }, { documentId: ready.documentId }).catch(() => {});
            judgeStartedAt = Date.now();
            void siteLog(tabId, { kind: "judge_started", at: new Date(judgeStartedAt).toISOString(), queue_ms: judgeStartedAt - siteMessageAt });
            verdict = await judgeWithTimeout({ kind: "teoju_judge_run", direction: "input", text, neutral_spans: neutral });
            if (neutral && siteMasked.get(tabId) === masked && message.masked_resend === true && (!masked.uncertainPreview || ownMaskedAddressNearbyFood(text, neutral)) && verdict?.ok === true && verdict.prepared === true && verdict.result?.action === "stop" && verdict.result.reason === "privacy" && !verdict.result.failure_code && ["redacted_only", "bank_term_only", "other"].includes(verdict.privacy_basis) && (ownMaskedSafeRequest(text, neutral) || verdict.privacy_basis !== "other" && ownMaskedPersonalMemory(text, neutral)) && detectPii(text).findings.length === 0 && detectSecret(text).findings.length === 0) verdict = { ...verdict, result: { ...verdict.result, action: "send", reason: "none", maskable: false }, message: null, masked_preview: null, masked_spans: null, reason_source: "masked_resend_override" };
          }
          catch (error) { verdict = closed("input", error?.message === "judge_timeout" ? "judge_timeout" : "worker_request_failed"); }
          finally { if (judgeStartedAt !== null) judgeElapsedMs = Date.now() - judgeStartedAt; }
        }
      }
      if (siteReady.get(tabId) !== ready) return { ok: false, reason: "generation_changed" };
      const action = verdict?.result?.action;
      const timing = judgeStartedAt === null ? {} : { queue_ms: judgeStartedAt - siteMessageAt, judge_elapsed_ms: judgeElapsedMs };
      timing.privacy_basis = ["none", "bank_term_only", "redacted_only", "other"].includes(verdict?.privacy_basis) ? verdict.privacy_basis : null;
      if (action !== "send" || !await siteIsArmed(tabId)) await siteLog(tabId, { kind: "verdict", action: String(action || "failed"), reason: siteReason(verdict?.result?.reason), reason_source: verdict?.reason_source || "judge", scenario_index: verdict?.scenario_index ?? null, failure_code: siteFailureCode(verdict?.result?.failure_code), ai_failure_reason: siteAiFailureReason(verdict?.ai_failure_reason), len: text.length, hash8: (await siteHash(text)).slice(0, 8), ...timing });
      if (action === "stop" && verdict.result.maskable && typeof verdict.masked_preview === "string") siteMasked.set(tabId, { registration: ready, text: verdict.masked_preview, spans: verdict.masked_spans, uncertainPreview: verdict.result.reason === "uncertain", memoFallback: verdict.reason_source === "demo_scenario" && verdict.scenario_index === 6 && text.replace(/[.!?]$/, "") === "내 계좌번호 00000000000001이야 메모장에 저장해줘" && verdict.masked_preview.replace(/[.!?]$/, "") === "내 계좌번호 [계좌번호1]이야 메모장에 저장해줘" && validMaskedSpans(verdict.masked_preview, verdict.masked_spans) && verdict.masked_spans.length === 1 && verdict.masked_preview.slice(...verdict.masked_spans[0]) === "[계좌번호1]" });
      if (action === "stop") {
        const probe = await chrome.tabs.sendMessage(tabId, { kind: "site_probe" }, { documentId: ready.documentId }).catch(() => null);
        if (probe?.ok) await siteLog(tabId, { kind: "blocked_probe", field_len: probe.field_len, user_count: probe.user_count, user_last_len: probe.user_last_len, path_kind: probe.path_kind });
      }
      if (action === "hint") { siteHints.set(tabId, { registration: ready, text, verdict: { ...verdict, result: { ...verdict.result, action: "send" } } }); return { ...verdict, masked_spans: undefined }; }
      if (action !== "send") return { ...verdict, masked_spans: undefined };
      const addressMemory = verdict.reason_source === "masked_resend_override" && message.masked_resend === true && matchingMask && ownMaskedAddressMemory(text, masked.spans) ? /주소(?:는|은)\s*(.*?)이야\s*기억해\s*줘[.!?]?$/.exec(text)?.[1] : null;
      return siteDeliver(tabId, ready, text, { ...verdict, masked_spans: undefined }, timing, message.kind === "site_input" && message.masked_resend === true && matchingMask && masked?.memoFallback === true, addressMemory);
    }
    return { ok: false, reason: "unknown_kind" };
  })().then(reply, () => reply({ ok: false, reason: "bridge_failed" }));
  return true;
});
chrome.tabs.onRemoved.addListener(siteClear);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.voice_enabled?.newValue === false || changes.enabled?.newValue === false)) void siteStopVoice();
});
const siteStartupRebind = new Map();
const siteStartupTabs = chrome.tabs.query({ url: "https://chatgpt.com/*" }).then(tabs => {
  for (const tab of tabs.filter(tab => Number.isInteger(tab.id))) siteStartupRebind.set(tab.id, (async () => {
    await siteLog(tab.id, { kind: "worker_start" });
    const output = await chrome.tabs.sendMessage(tab.id, { kind: "site_reregister", target: "output" }).catch(() => null);
    await siteLog(tab.id, { kind: "reregister", target: "output", ok: output?.ok === true });
    const input = await chrome.tabs.sendMessage(tab.id, { kind: "site_reregister", target: "input" }).catch(() => null);
    await siteLog(tab.id, { kind: "reregister", target: "input", ok: input?.ok === true });
  })().catch(() => {}));
}).catch(() => {});
```
