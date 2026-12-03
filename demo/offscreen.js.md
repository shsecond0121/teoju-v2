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

let voice = null;
let voiceToken = 0;
let voiceSource = null;
let voiceContext = null;
let voiceRuns = Promise.resolve();
const runVoice = (piper, ort, session, config, ids) => (voiceRuns = voiceRuns.then(() => piper.synthesize(ort, session, config, ids), () => piper.synthesize(ort, session, config, ids)));

function loadVoice() {
  if (!voice) voice = (async () => {
    const ort = await import("./voice/ort.wasm.min.mjs");
    const piper = await import("./voice/piper_voice.js");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = chrome.runtime.getURL("voice/");
    const config = await (await fetch(chrome.runtime.getURL("voice/ko_KR-kss-medium.onnx.json"))).json();
    const session = await ort.InferenceSession.create(chrome.runtime.getURL("voice/ko_KR-kss-medium.onnx"), { executionProviders: ["wasm"] });
    return { config, session, ort, piper };
  })().catch(error => { voice = null; throw error; });
  return voice;
}

export function stopVoice() {
  voiceToken++;
  try { voiceSource?.stop(); } catch {}
  voiceSource = null;
}

export function playChunk(samples, rate, token, onStart = () => {}) {
  return new Promise((resolve, reject) => {
    if (token !== voiceToken) return resolve(false);
    if (!voiceContext) voiceContext = new AudioContext();
    let peak = 0;
    for (const x of samples) peak = Math.max(peak, Math.abs(x));
    const buffer = voiceContext.createBuffer(1, samples.length, rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = peak < 1e-8 ? 0 : Math.max(-1, Math.min(1, samples[i] / peak));
    const source = voiceContext.createBufferSource();
    source.buffer = buffer;
    source.connect(voiceContext.destination);
    source.onended = () => { if (voiceSource === source) voiceSource = null; resolve(token === voiceToken); };
    voiceSource = source;
    voiceContext.resume().then(() => {
      if (token !== voiceToken) { if (voiceSource === source) voiceSource = null; return resolve(false); }
      source.start();
      onStart();
    }).catch(error => { if (voiceSource === source) voiceSource = null; if (token === voiceToken) reject(error); else resolve(false); });
  });
}

export async function speakVoice(text, onStarted) {
  stopVoice();
  const token = voiceToken;
  const { config, session, ort, piper } = await loadVoice();
  const phonemes = await piper.phonemize(globalThis.createPiperPhonemize, text, file => chrome.runtime.getURL("voice/" + file));
  const sentences = piper.sentenceIds(phonemes, config);
  let pending = sentences.length ? runVoice(piper, ort, session, config, sentences[0]) : null;
  let started = false;
  for (let i = 0; i < sentences.length; i++) {
    const samples = await pending;
    if (token !== voiceToken) return;
    pending = i + 1 < sentences.length ? runVoice(piper, ort, session, config, sentences[i + 1]) : null;
    const onStart = started ? undefined : () => { started = true; onStarted(token); };
    if (!await playChunk(samples, config.audio.sample_rate, token, onStart)) return;
  }
  if (!started) throw new Error("voice_empty");
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || msg?.target !== "offscreen") return false;
    if (msg.kind === "teoju_voice_speak") {
      let answered = false;
      const answer = value => { if (!answered) { answered = true; reply(value); } };
      if (typeof msg.text !== "string" || !msg.text.trim()) { answer({ ok: false, reason: "bad_text" }); return false; }
      speakVoice(msg.text, token => answer({ ok: true, token })).then(() => answer({ ok: false, reason: "stale" }), () => answer({ ok: false, reason: "voice_failed" }));
      return true;
    }
    if (msg.kind === "teoju_voice_stop") {
      if (msg.token === undefined || msg.token === voiceToken) stopVoice();
      reply({ ok: true });
      return false;
    }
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
