```javascript
// https://developer.chrome.com/docs/ai/prompt-api#model_download
// https://developer.chrome.com/docs/extensions/reference/api/storage
import { aiState } from "./ai.js";

const OPTIONS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const enabled = document.getElementById("enabled");
const voice = document.getElementById("voice");
const prepare = document.getElementById("prepare");
const retry = document.getElementById("retry");
const check = document.getElementById("check");
const arm = document.getElementById("arm");
const exportButton = document.getElementById("export");
const headline = document.getElementById("headline");
const state = document.getElementById("state");
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = tab?.id;
const ask = message => Number.isInteger(tabId) ? chrome.runtime.sendMessage({ ...message, tab_id: tabId }).catch(() => null) : Promise.resolve(null);
let model = "unknown";
let refreshVersion = 0;
const show = text => { state.textContent = text; };
const showHeadline = (text, status) => { headline.textContent = text; headline.dataset.state = status; };
const refresh = async () => {
  const version = ++refreshVersion;
  const [judge, site] = await Promise.all([ask({ target: "worker", kind: "teoju_judge_status" }), ask({ kind: "site_state" })]);
  const nextModel = await aiState();
  if (version !== refreshVersion) return;
  model = nextModel;
  arm.setAttribute("aria-checked", site?.armed ? "true" : "false");
  arm.disabled = !enabled.checked || (!site?.armed && !site?.ready);
  retry.hidden = !enabled.checked || !site?.warm_failed || site?.warm_checking;
  if (!enabled.checked) showHeadline("○ 꺼짐", "off");
  else if (judge?.prepared && site?.warm_ready && site?.ready) showHeadline(site.armed ? "● 보호 중 · 보내기 켜짐" : "● 보호 중 · 보내기 꺼짐", "ready");
  else showHeadline("◐ 준비 중", "pending");
  if (!enabled.checked) { show("ChatGPT 보호 꺼짐"); return; }
  if (site?.warm_checking) { show("검사기 실제 판정 확인 중 · 보내기 대기"); return; }
  if (site?.warm_failed) { show("터주를 준비하지 못했어요. 다시 준비해 주세요."); return; }
  if (!judge?.prepared) { show(judge?.preparing ? "검사기 준비 중" : model === "unavailable" ? "이 Chrome에서 검사기를 쓸 수 없어요" : "검사기 준비 필요"); return; }
  if (!site?.warm_ready) { show("검사기 판정 확인 대기 · 사이트 결합 대기"); return; }
  show(site?.ready ? "" : "검사기 준비됨 · 사이트 결합 대기");
};
const prepareModel = async () => {
  prepare.disabled = true;
  retry.hidden = true;
  retry.disabled = true;
  if (enabled.checked) showHeadline("◐ 준비 중", "pending");
  try {
    model = await aiState();
    if (model === "unavailable") { show("이 Chrome에서 검사기를 쓸 수 없어요"); return; }
    if (model !== "available") {
      show("모델 내려받는 중 0%");
      const session = await LanguageModel.create({ ...OPTIONS, monitor: monitor => monitor.addEventListener("downloadprogress", event => show("모델 내려받는 중 " + Math.round(event.loaded * 100) + "%")) });
      session.destroy();
    }
    show("검사기 불러오는 중");
    const result = await ask({ target: "worker", kind: "teoju_judge_prepare" });
    if (!result?.ok) { show("터주를 준비하지 못했어요. 다시 준비해 주세요."); return; }
    await ask({ kind: "site_commit_request" });
    setTimeout(refresh, 1000);
  } catch { show("터주를 준비하지 못했어요. 다시 준비해 주세요."); }
  finally { prepare.disabled = false; retry.disabled = false; await refresh(); }
};
prepare.addEventListener("click", prepareModel);
retry.addEventListener("click", prepareModel);
check.addEventListener("click", async () => {
  const result = await ask({ kind: "site_button_check" });
  show(result?.ok ? "네 번째 단추에 주황 테두리 표시 · 화면 ↑인지 눈으로 확인하세요 · 현재 type=" + result.type : "단추 후보 불명확 · 전송 중지");
});
arm.addEventListener("click", async () => {
  arm.disabled = true;
  const site = await ask({ kind: "site_state" });
  const result = await ask({ kind: site?.armed ? "site_disarm" : "site_arm" });
  await refresh();
  if (!result?.ok) show("전송 스위치 차단 · 결합 상태를 확인하세요");
});
exportButton.addEventListener("click", async () => {
  const result = await ask({ kind: "site_export" });
  if (!result?.ok) { show("결과 내려받기 실패"); return; }
  const url = URL.createObjectURL(new Blob([JSON.stringify({ build: chrome.runtime.getManifest().version, events: result.events }, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "TEOJU_DEMO_SEND_" + new Date().toISOString().replaceAll(":", "-") + ".json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
const saved = await chrome.storage.local.get(["enabled", "voice_enabled"]);
enabled.checked = saved.enabled === true;
voice.checked = saved.voice_enabled === true;
voice.addEventListener("change", async () => {
  await chrome.storage.local.set({ voice_enabled: voice.checked });
  await chrome.runtime.sendMessage({ kind: "site_voice_toggle", tab_id: tabId, enabled: voice.checked }).catch(() => null);
});
enabled.addEventListener("change", async () => {
  showHeadline(enabled.checked ? "◐ 준비 중" : "○ 꺼짐", enabled.checked ? "pending" : "off");
  await chrome.storage.local.set({ enabled: enabled.checked });
  if (!enabled.checked) await ask({ kind: "site_disable" });
  else await ask({ kind: "site_commit_request" });
  await refresh();
});
refresh();
setTimeout(refresh, 1000);
```
