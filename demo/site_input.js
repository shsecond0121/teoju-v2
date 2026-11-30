// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
const nonce = new URLSearchParams(location.search).get("nonce");
const draft = document.getElementById("draft");
const send = document.getElementById("send");
const confirm = document.getElementById("confirm");
const masked = document.getElementById("masked");
const preview = document.getElementById("preview");
const state = document.getElementById("state");
let ready = false, busy = false, attempted = false, confirmationDone = false, pendingText = "", previewText = "";
const reset = () => { confirm.hidden = true; masked.hidden = true; preview.style.display = "none"; pendingText = ""; previewText = ""; };
const setReady = value => { ready = value; draft.disabled = !value || busy || attempted; send.disabled = !value || busy || attempted; state.textContent = value ? "입력 가능" : "보호 준비 중"; };
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.nonce !== nonce) return false;
  if (message.kind === "site_frame_theme") {
    const valid = value => typeof value === "string" && (/^#[0-9a-f]{6}$/i.test(value) || /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(value));
    if (valid(message.background) && valid(message.foreground) && message.background !== message.foreground) {
      document.documentElement.style.setProperty("--surface", message.background);
      document.documentElement.style.setProperty("--ink", message.foreground);
    }
    reply({ ok: true });
    return false;
  }
  if (message.kind === "teoju_site_confirmation_result") {
    confirmationDone = true;
    state.textContent = message.clicks === 1 ? "전송 시도 · 수신 확인 전" : "전송 중단 · " + message.reason + " · 보호를 끈 뒤 사이트 칸을 직접 지우세요";
    if (message.clicks === 1) { draft.value = ""; reset(); }
    reply({ ok: true });
    return false;
  }
  if (message.kind !== "site_frame_state") return false;
  if (message.delivery_received === true) attempted = false;
  setReady(message.ready === true);
  reply({ ok: true });
  return false;
});
draft.addEventListener("input", () => { reset(); if (ready && !busy && !attempted) state.textContent = "입력 가능"; });
const display = response => {
  const action = response?.result?.action;
  if (response?.attempt) attempted = true;
  if (response?.state === "awaiting_confirmation") { if (!confirmationDone) state.textContent = "사이트 ↑ 손 확인 대기 · 주황 테두리를 확인하세요"; }
  else if (action === "send" && response?.sent === true) { state.textContent = "전송 시도 · 수신 확인 전"; draft.value = ""; reset(); }
  else if (action === "hint" && response?.prepared === true) { pendingText = draft.value; state.textContent = response.message || "한 번 더 확인해 주세요"; confirm.hidden = false; }
  else if (action === "stop" && response?.result?.maskable && typeof response.masked_preview === "string") { previewText = response.masked_preview; preview.textContent = previewText; preview.style.display = "block"; masked.hidden = false; state.textContent = response.message || "보내기를 멈췄어요"; }
  else if (response?.reason === "send_switch_off") state.textContent = "시험 전송 스위치가 꺼져 있어 보내지 않았어요";
  else state.textContent = response?.message || response?.reason || "검사 실패 · 보내기 중단";
};
const ask = async (kind, text, maskedResend = false) => {
  if (!ready || busy || attempted || !text.trim()) {
    if (busy || attempted) chrome.runtime.sendMessage({ kind: "site_duplicate", nonce }).catch(() => {});
    return;
  }
  busy = true;
  send.disabled = true;
  draft.disabled = true;
  confirm.hidden = true;
  masked.hidden = true;
  state.textContent = "검사 중";
  try { display(await chrome.runtime.sendMessage({ kind, nonce, text, masked_resend: maskedResend })); }
  catch { state.textContent = "검사 연결 실패 · 보내기 중단"; }
  busy = false;
  send.disabled = !ready || attempted;
  draft.disabled = !ready || attempted;
};
send.addEventListener("click", () => ask("site_input", draft.value));
confirm.addEventListener("click", () => { if (pendingText && pendingText === draft.value) ask("site_hint_confirm", pendingText); });
masked.addEventListener("click", () => { if (!previewText) return; const text = previewText; draft.value = text; reset(); ask("site_input", text, true); });
draft.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  ask("site_input", draft.value);
});
