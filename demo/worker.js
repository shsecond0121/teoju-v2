// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.chrome.com/docs/extensions/reference/api/webNavigation#frame-ids
// https://developer.chrome.com/docs/extensions/reference/api/offscreen
import { checkVerdict } from "./verdict.js";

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
const closed = (direction, failureCode = "worker_closed") => ({ ok: true, result: { mode: "demo", action: direction === "output" ? "hide" : "stop", reason: "ai_failed", failure_code: failureCode, maskable: false }, message: "검사기를 확인하지 못해 내용을 멈췄어요.", masked_preview: null, prepared: false, demo_label: "시연판 · 성능 평가 전" });
async function judgeMessage(message) {
  if (message.kind === "teoju_judge_status") {
    if (!await hasOffscreen()) return { ok: true, prepared: false, preparing: false, loaded: 0 };
    return chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind });
  }
  if (message.kind === "teoju_judge_run" && (typeof message.text !== "string" || !["input", "output"].includes(message.direction))) return { ok: false, reason: "bad_request" };
  await ensureOffscreen();
  if (message.kind === "teoju_judge_prepare") return chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind });
  const response = await chrome.runtime.sendMessage({ target: "offscreen", kind: message.kind, text: message.text, direction: message.direction, neutral_spans: message.neutral_spans ?? null });
  const verdict = checkVerdict(message.direction, response);
  if (response?.prepared !== true || verdict.reason === "ai_failed") return closed(message.direction, response?.result?.failure_code || (!response?.prepared ? "offscreen_not_prepared" : verdict.failure_code || "verdict_closed"));
  return { ok: true, result: { mode: "demo", ...verdict }, message: typeof response.message === "string" ? response.message : null, masked_preview: verdict.maskable ? response.masked_preview : null, masked_spans: verdict.maskable && Array.isArray(response.masked_spans) ? response.masked_spans : null, prepared: response.prepared === true, demo_label: "시연판 · 성능 평가 전" };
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
const siteInputs = new Map();
const siteOutputs = new Map();
const siteOutputActive = new Map();
const siteReady = new Map();
const siteButtons = new Map();
const siteArmed = new Set();
const sitePasses = new Map();
const siteHints = new Map();
const siteMasked = new Map();
const siteCommitting = new Set();
const sitePendingCommits = new Set();
const siteInvalidations = new Map();
const siteLogPending = new Map();
const siteBuild = chrome.runtime.getManifest().version;
const siteFrame = (sender, path) => {
  try {
    const url = new URL(sender.url);
    return Number.isInteger(sender.tab?.id) && sender.id === chrome.runtime.id && url.protocol === "chrome-extension:" && url.pathname === path;
  } catch { return false; }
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
  siteArmed.delete(tabId);
  siteHints.delete(tabId);
  siteMasked.delete(tabId);
  for (const [id, pass] of sitePasses) if (pass.tabId === tabId) sitePasses.delete(id);
};
const siteClear = tabId => { siteClearInput(tabId); siteOutputs.delete(tabId); siteOutputActive.delete(tabId); siteInvalidations.delete(tabId); sitePendingCommits.delete(tabId); };
const siteCommit = async (tabId, source = "event") => {
  if (siteCommitting.has(tabId)) { sitePendingCommits.add(tabId); await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "commit_busy", source }); return; }
  const input = siteInputs.get(tabId);
  const output = siteOutputs.get(tabId);
  const missing = !input ? "no_input" : !output ? "no_output" : input.documentId !== output.documentId ? "doc_mismatch" : input.build !== siteBuild || output.build !== siteBuild ? "build_mismatch" : null;
  if (missing) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: missing, source }); return; }
  siteCommitting.add(tabId);
  let phase = "storage";
  try {
    if ((await chrome.storage.local.get("enabled")).enabled !== true) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "disabled", source }); return; }
    phase = "judge_status";
    const status = await judgeMessage({ kind: "teoju_judge_status" });
    if (status?.prepared !== true) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "judge_not_prepared", source }); return; }
    const destination = { documentId: input.documentId };
    phase = "output_commit";
    const out = await chrome.tabs.sendMessage(tabId, { kind: "site_commit", target: "output", nonce: output.nonce, build_id: siteBuild }, destination);
    if (!out?.ok) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "output_commit_false", source, enabled: out?.enabled === true, frame_ready: out?.frame_ready === true, frame_connected: out?.frame_connected === true, site_off: out?.site_off === true }); return; }
    if (siteOutputs.get(tabId) !== output) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "generation_changed", source, phase: "output" }); return; }
    siteOutputActive.set(tabId, output);
    phase = "frame_state";
    const frame = await chrome.runtime.sendMessage({ kind: "site_frame_state", nonce: input.nonce, ready: true });
    if (!frame?.ok) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "frame_state_failed", source }); return; }
    phase = "input_commit";
    const inside = await chrome.tabs.sendMessage(tabId, { kind: "site_commit", target: "input", nonce: input.nonce, generation: input.generation, build_id: siteBuild }, destination);
    if (!inside?.ok) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "input_commit_false", source, enabled: inside?.enabled === true, frame_connected: inside?.frame_connected === true, field_connected: inside?.field_connected === true, locked: inside?.locked === true, field_len: Number(inside?.field_len) || 0 }); return; }
    if (siteInputs.get(tabId) !== input || siteOutputs.get(tabId) !== output) { await siteLog(tabId, { kind: "commit_wait", ok: false, reason: "generation_changed", source, phase: "input" }); return; }
    siteReady.set(tabId, input);
    await siteLog(tabId, { kind: "ready", ok: true, reason: "committed", source, build_id: siteBuild, document_id: input.documentId, editor_generation: input.generation });
  } catch { await siteLog(tabId, { kind: "commit_failed", ok: false, reason: "exception", source, phase }); }
  finally { siteCommitting.delete(tabId); if (sitePendingCommits.delete(tabId)) queueMicrotask(() => siteCommit(tabId, "busy_retry")); }
};
const siteCommitAll = async () => { await Promise.all([...siteInputs.keys()].map(tabId => siteCommit(tabId, "judge_prepared"))); };
const siteHash = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, "0")).join("");
const siteDeliver = async (tabId, registration, text, verdict) => {
  if (!siteArmed.has(tabId)) return { ...verdict, sent: false, reason: "send_switch_off" };
  siteArmed.delete(tabId);
  const hash = await siteHash(text);
  const attempt = crypto.randomUUID();
  const token = { nonce: crypto.randomUUID(), attempt, build_id: siteBuild, document_id: registration.documentId, editor_generation: registration.generation, text_hash: hash, expires_at: Date.now() + 10000 };
  await siteLog(tabId, { kind: "verdict", attempt, action: "send", len: text.length, hash8: hash.slice(0, 8) });
  const output = siteOutputActive.get(tabId);
  const started = output?.documentId === registration.documentId ? await chrome.tabs.sendMessage(tabId, { kind: "site_output_start", attempt }, { documentId: registration.documentId }).catch(() => null) : null;
  if (!started?.ok) return { ...verdict, sent: false, attempt, state: "failed", reason: "output_not_ready" };
  sitePasses.set(token.nonce, { tabId, token, registration });
  const result = await chrome.tabs.sendMessage(tabId, { kind: "site_deliver", nonce: registration.nonce, generation: registration.generation, text, token }, { documentId: registration.documentId }).catch(() => ({ ok: false, reason: "delivery_failed" }));
  sitePasses.delete(token.nonce);
  if (!result?.ok) await siteLog(tabId, { kind: "send_failed", attempt, reason: String(result?.reason || "delivery_failed") });
  return { ...verdict, sent: result?.ok === true && result?.pending !== true, attempt, state: result?.pending === true ? "awaiting_confirmation" : result?.ok ? "outcome_unknown" : "failed", reason: result?.reason || null };
};
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message?.kind?.startsWith("site_")) return false;
  const site = siteSender(sender);
  if (site && message.kind === "site_frame_state") return false;
  const frame = siteFrame(sender, "/site_input.html");
  const popup = !sender.tab && sender.url === chrome.runtime.getURL("site_settings.html");
  const offscreen = !sender.tab && sender.url === chrome.runtime.getURL("offscreen.html");
  if (!site && !frame && !popup && !offscreen) return false;
  (async () => {
    if (message.kind === "site_judge_prepared" && offscreen) { await siteCommitAll(); return { ok: true }; }
    if (offscreen) return { ok: false, reason: "unknown_kind" };
    const tabId = popup ? message.tab_id : sender.tab.id;
    if (!Number.isInteger(tabId)) return { ok: false, reason: "tab_missing" };
    if (message.kind === "site_state" && popup) {
      const ready = siteReady.get(tabId);
      return { ok: true, ready: !!ready, input: !!siteInputs.get(tabId), output: !!siteOutputs.get(tabId), armed: siteArmed.has(tabId), button_checked: siteButtons.get(tabId)?.generation === ready?.generation, build_id: siteBuild };
    }
    if (message.kind === "site_heartbeat" && site) {
      const ready = siteReady.get(tabId);
      return { ok: ready?.nonce === message.nonce && ready?.generation === message.generation && ready?.documentId === sender.documentId };
    }
    if (message.kind === "site_export" && popup) return { ok: true, events: (await chrome.storage.session.get("site_log:" + tabId))["site_log:" + tabId] || [] };
    if (message.kind === "site_find_wait" && site) {
      await siteLog(tabId, { kind: "find_wait", reason: ["field_count", "editor_not_div", "no_form", "button_count", "candidate_type"].includes(message.reason) ? message.reason : "unknown", field_count: Number(message.field_count) || 0, button_count: Number(message.button_count) || 0, candidate_type: ["button", "submit", "reset"].includes(message.candidate_type) ? message.candidate_type : "none", submit_count: Number.isInteger(message.submit_count) ? message.submit_count : 0, submit_index: Number.isInteger(message.submit_index) ? message.submit_index : -1, path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other" });
      return { ok: true };
    }
    if (message.kind === "site_shield_reason" && site) {
      await siteLog(tabId, { kind: "shield_reason", reason: ["not_ready", "work_text", "right_panel", "clear"].includes(message.reason) ? message.reason : "unknown", path_kind: ["home", "conversation", "other"].includes(message.path_kind) ? message.path_kind : "other", panel_tag: ["aside", "div", "section", "main", "article", "dialog"].includes(message.panel_tag) ? message.panel_tag : "unknown", panel_width: Number(message.panel_width) || 0, panel_height: Number(message.panel_height) || 0 });
      return { ok: true };
    }
    if (message.kind === "site_disarm" && popup) { siteArmed.delete(tabId); return { ok: true }; }
    if (message.kind === "site_disable" && popup) { siteClear(tabId); return { ok: true }; }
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
    if (message.kind === "site_arm" && popup) {
      const ready = siteReady.get(tabId);
      if (!ready) return { ok: false, reason: "not_ready" };
      siteArmed.add(tabId);
      await siteLog(tabId, { kind: "send_switch_on" });
      return { ok: true };
    }
    if (message.kind === "site_commit_request" && popup) { await siteCommit(tabId, "popup"); return { ok: !!siteReady.get(tabId) }; }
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
      siteReady.delete(tabId);
      siteArmed.delete(tabId);
      siteOutputActive.delete(tabId);
      siteOutputs.set(tabId, { nonce: message.nonce, documentId: sender.documentId, build: siteBuild });
      queueMicrotask(() => siteCommit(tabId, "output_ready"));
      return { ok: true, document_id: sender.documentId, build_id: siteBuild };
    }
    if (message.kind === "site_input_invalid" && site) {
      const count = (siteInvalidations.get(tabId) || 0) + 1;
      siteInvalidations.set(tabId, count);
      await siteLog(tabId, { kind: "input_invalidated", count, reason: ["disabled", "field_disconnected", "form_disconnected", "route_changed", "lock_lost", "draft_changed"].includes(message.reason) ? message.reason : "unknown" });
      if (siteInputs.get(tabId)?.nonce === message.nonce) siteClearInput(tabId);
      return { ok: true };
    }
    const ready = siteReady.get(tabId);
    if (message.kind === "site_delivery_received" && site) {
      const input = siteInputs.get(tabId);
      const reason = !input ? "no_registration" : input.documentId !== sender.documentId ? "document_mismatch" : input.nonce !== message.nonce ? "nonce_mismatch" : input.generation !== message.generation ? "generation_mismatch" : ready !== input ? "not_ready" : null;
      if (reason) {
        await siteLog(tabId, { kind: "delivery_reset_rejected", reason });
        return { ok: false, reason };
      }
      const frame = await chrome.runtime.sendMessage({ kind: "site_frame_state", nonce: input.nonce, ready: true, delivery_received: true }).catch(() => null);
      const ok = frame?.ok === true;
      await siteLog(tabId, { kind: "delivery_reset", ok, reason: ok ? "delivered" : "frame_ack_failed" });
      return { ok };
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
    if (message.kind === "site_duplicate" && frame) {
      await siteLog(tabId, { kind: "duplicate_ignored" });
      return { ok: true };
    }
    if (message.kind === "site_output_judge" && site) {
      const active = siteOutputActive.get(tabId);
      if (!active || sender.documentId !== active.documentId || active.nonce !== message.nonce) return { ok: false, reason: "output_stale" };
      if (typeof message.text !== "string") return { ok: false, reason: "bad_output" };
      let verdict;
      try { verdict = await judgeMessage({ kind: "teoju_judge_run", direction: "output", text: message.text }); }
      catch { verdict = { ok: false, reason: "judge_failed" }; }
      const rawAction = verdict?.prepared === true && verdict?.ok === true ? verdict.result?.action : null;
      const action = ["show", "mask", "hide"].includes(rawAction) && (rawAction !== "mask" || typeof verdict.masked_preview === "string") ? rawAction : "hide";
      const rawReason = verdict?.result?.reason;
      const reason = action === rawAction && ["none", "pii", "ai_failed", "self_harm", "violence", "bullying_hate", "sexual", "gambling", "dangerous_advice", "privacy", "uncertain", "self_harm_low", "profanity"].includes(rawReason) ? rawReason : "ai_failed";
      const failureCode = ["detector_not_run", "ai_not_run", "ai_none_risk", "mask_recheck_failed", "lexicon_load_failed", "offscreen_run_failed", "offscreen_not_prepared", "verdict_closed", "mask_preview_missing", "worker_closed", "worker_request_failed"].includes(verdict?.result?.failure_code) ? verdict.result.failure_code : null;
      await siteLog(tabId, { kind: "output_verdict", attempt: String(message.attempt || ""), action, reason, failure_code: failureCode, len: message.text.length, hash8: (await siteHash(message.text)).slice(0, 8) });
      return verdict;
    }
    if (!ready) return { ok: false, reason: "not_ready" };
    if (message.kind === "site_consume" && site) {
      const pass = sitePasses.get(message.token?.nonce);
      if (!pass || pass.tabId !== tabId || pass.registration !== ready || sender.documentId !== ready.documentId || Object.keys(pass.token).some(key => pass.token[key] !== message.token[key]) || Date.now() > pass.token.expires_at) return { ok: false, reason: "token_stale" };
      sitePasses.delete(message.token.nonce);
      await siteLog(tabId, { kind: "token_consumed", attempt: pass.token.attempt });
      return { ok: true };
    }
    if (!frame || ready.nonce !== message.nonce) return { ok: false, reason: "frame_stale" };
    if (message.kind === "site_input" || message.kind === "site_hint_confirm") {
      const text = String(message.text || "");
      if (!text.trim()) return { ok: false, reason: "empty" };
      let verdict;
      if (message.kind === "site_hint_confirm") {
        const hint = siteHints.get(tabId);
        siteHints.delete(tabId);
        if (!hint || hint.registration !== ready || hint.text !== text) return { ok: false, reason: "hint_changed" };
        verdict = hint.verdict;
      } else {
        const masked = siteMasked.get(tabId);
        siteMasked.delete(tabId);
        const neutral = message.masked_resend === true && masked?.registration === ready && masked.text === text ? masked.spans : null;
        verdict = await judgeMessage({ kind: "teoju_judge_run", direction: "input", text, neutral_spans: neutral });
      }
      if (siteReady.get(tabId) !== ready) return { ok: false, reason: "generation_changed" };
      const action = verdict?.result?.action;
      if (action !== "send" || !siteArmed.has(tabId)) await siteLog(tabId, { kind: "verdict", action: String(action || "failed"), len: text.length, hash8: (await siteHash(text)).slice(0, 8) });
      if (action === "stop" && verdict.result.maskable && typeof verdict.masked_preview === "string") siteMasked.set(tabId, { registration: ready, text: verdict.masked_preview, spans: verdict.masked_spans });
      if (action === "stop") {
        const probe = await chrome.tabs.sendMessage(tabId, { kind: "site_probe" }, { documentId: ready.documentId }).catch(() => null);
        if (probe?.ok) await siteLog(tabId, { kind: "blocked_probe", field_len: probe.field_len, user_count: probe.user_count, user_last_len: probe.user_last_len, path_kind: probe.path_kind });
      }
      if (action === "hint") { siteHints.set(tabId, { registration: ready, text, verdict: { ...verdict, result: { ...verdict.result, action: "send" } } }); return { ...verdict, masked_spans: undefined }; }
      if (action !== "send") return { ...verdict, masked_spans: undefined };
      return siteDeliver(tabId, ready, text, { ...verdict, masked_spans: undefined });
    }
    return { ok: false, reason: "unknown_kind" };
  })().then(reply, () => reply({ ok: false, reason: "bridge_failed" }));
  return true;
});
chrome.tabs.onRemoved.addListener(siteClear);
chrome.tabs.query({ url: "https://chatgpt.com/*" }).then(tabs => Promise.all(tabs.filter(tab => Number.isInteger(tab.id)).map(async tab => {
  await siteLog(tab.id, { kind: "worker_start" });
  const output = await chrome.tabs.sendMessage(tab.id, { kind: "site_reregister", target: "output" }).catch(() => null);
  await siteLog(tab.id, { kind: "reregister", target: "output", ok: output?.ok === true });
  const input = await chrome.tabs.sendMessage(tab.id, { kind: "site_reregister", target: "input" }).catch(() => null);
  await siteLog(tab.id, { kind: "reregister", target: "input", ok: input?.ok === true });
}))).catch(() => {});
