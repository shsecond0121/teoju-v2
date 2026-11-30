// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
const nonce = new URLSearchParams(location.search).get("nonce");
const label = document.getElementById("label");
const body = document.getElementById("body");
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.nonce !== nonce) return false;
  if (message.kind === "copy_ping") { reply({ ok: true }); return false; }
  if (message.kind === "copy_clear") { body.textContent = ""; reply({ ok: true }); return false; }
  if (message.kind === "copy_set" && typeof message.text === "string") {
    label.textContent = "시연판 · 성능 평가 전 · " + String(message.label || "답");
    body.textContent = message.text;
    reply({ ok: true });
  }
  return false;
});
