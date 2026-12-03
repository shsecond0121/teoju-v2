```javascript
// https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
const ALLOWED = { input: ["send", "hint", "stop"], output: ["show", "mask", "hide"] };
const CLOSED = { input: "stop", output: "hide" };

export function checkVerdict(direction, resp) {
  if (!ALLOWED[direction]) return { action: "stop", reason: "bad_direction", maskable: false };
  const action = resp?.result?.action;
  if (resp?.ok !== true || !ALLOWED[direction].includes(action)) return { action: CLOSED[direction], reason: "ai_failed", failure_code: "verdict_closed", maskable: false };
  const maskable = resp.result.maskable === true && typeof resp.masked_preview === "string";
  if (action === "mask" && !maskable) return { action: "hide", reason: "ai_failed", failure_code: "mask_preview_missing", maskable: false };
  return { action, reason: String(resp.result.reason || ""), failure_code: resp.result.failure_code || null, maskable };
}
```
