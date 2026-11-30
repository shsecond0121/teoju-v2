// https://developer.chrome.com/docs/ai/prompt-api#model_download
// https://developer.chrome.com/docs/extensions/reference/api/storage
import { aiState } from "./ai.js";

const OPTIONS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const enabled = document.getElementById("enabled");
const prepare = document.getElementById("prepare");
const check = document.getElementById("check");
const arm = document.getElementById("arm");
const exportButton = document.getElementById("export");
const state = document.getElementById("state");
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = tab?.id;
const ask = message => Number.isInteger(tabId) ? chrome.runtime.sendMessage({ ...message, tab_id: tabId }).catch(() => null) : Promise.resolve(null);
let model = "unknown";
const show = text => { state.textContent = text; };
const refresh = async () => {
  const [judge, site] = await Promise.all([ask({ target: "worker", kind: "teoju_judge_status" }), ask({ kind: "site_state" })]);
  model = await aiState();
  if (!judge?.prepared) { show(judge?.preparing ? "검사기 준비 중" : model === "unavailable" ? "이 Chrome에서 검사기를 쓸 수 없어요" : "검사기 준비 필요"); return; }
  show(site?.ready ? "입력·출력·검사기 준비됨" + (site.armed ? " · 이번 손 시험 전송 켜짐" : " · 실제 전송 꺼짐") : "검사기 준비됨 · 사이트 결합 대기");
};
prepare.addEventListener("click", async () => {
  prepare.disabled = true;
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
    if (!result?.ok) { show("검사기 준비 실패 · 전송 중지"); return; }
    await ask({ kind: "site_commit_request" });
    await refresh();
    setTimeout(refresh, 1000);
  } catch { show("검사기 준비 실패 · 전송 중지"); }
  finally { prepare.disabled = false; }
});
check.addEventListener("click", async () => {
  const result = await ask({ kind: "site_button_check" });
  show(result?.ok ? "네 번째 단추에 주황 테두리 표시 · 화면 ↑인지 눈으로 확인하세요 · 현재 type=" + result.type : "단추 후보 불명확 · 전송 중지");
});
arm.addEventListener("click", async () => {
  const result = await ask({ kind: "site_arm" });
  show(result?.ok ? "이번 손 시험 전송 켜짐 · 검사 뒤 한 번만 시도" : "전송 스위치 차단 · 결합 상태를 확인하세요");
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
const saved = await chrome.storage.local.get("enabled");
enabled.checked = saved.enabled === true;
enabled.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: enabled.checked });
  if (!enabled.checked) await ask({ kind: "site_disable" });
  else await ask({ kind: "site_commit_request" });
  await refresh();
});
refresh();
setTimeout(refresh, 1000);
