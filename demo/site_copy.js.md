```javascript
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.mozilla.org/en-US/docs/Web/API/Document/createTextNode
// https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver
// https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollHeight
// https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
const nonce = new URLSearchParams(location.search).get("nonce");
const label = document.getElementById("label");
const body = document.getElementById("body");
let lastHeight = 0;
const reportHeight = (force = false) => {
  const bodyRect = document.body.getBoundingClientRect();
  const contentRect = body.getBoundingClientRect();
  const paddingBottom = parseFloat(window.getComputedStyle(document.body).paddingBottom) || 0;
  const rootOverflow = document.documentElement.scrollHeight > document.documentElement.clientHeight ? document.documentElement.scrollHeight : 0;
  const height = Math.ceil(Math.max(document.body.scrollHeight, rootOverflow, bodyRect.height, contentRect.bottom - bodyRect.top + paddingBottom));
  if (height > 0 && (force || height !== lastHeight)) { lastHeight = height; window.parent.postMessage({ kind: "copy_resize", nonce, height }, "*"); }
  return height;
};
const observer = new ResizeObserver(() => reportHeight());
observer.observe(document.body);
observer.observe(body);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.nonce !== nonce) return false;
  if (message.kind === "copy_ping") { reply({ ok: true }); return false; }
  if (message.kind === "copy_measure") { reply({ ok: true, nonce, height: reportHeight(true) }); return false; }
  if (message.kind === "copy_clear") { body.textContent = ""; reply({ ok: true }); return false; }
  if (message.kind === "copy_set" && typeof message.text === "string") {
    label.textContent = message.label === "가린 답" ? "🛡 터주가 가린 답 · 시연판" : message.label === "답 가림" ? "🛡 답을 가렸어요 · 시연판" : message.label === "터주 안내" ? "🛡 터주 안내 · 시연판 — 원래 답은 가렸어요" : message.label === "규칙 검사만 한 답" ? "🛡 AI 확인이 늦어 규칙 검사만 했어요 · 시연판" : "🛡 터주가 확인한 답 · 시연판";
    body.replaceChildren();
    let end = 0;
    for (const match of message.text.matchAll(/\*\*([^\n*]+)\*\*/g)) {
      if (match.index > end) body.append(document.createTextNode(message.text.slice(end, match.index)));
      const strong = document.createElement("strong");
      strong.textContent = match[1];
      body.append(strong);
      end = match.index + match[0].length;
    }
    if (end < message.text.length) body.append(document.createTextNode(message.text.slice(end)));
    reportHeight();
    reply({ ok: true });
  }
  return false;
});
```
