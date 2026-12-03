```javascript
// https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand
// https://www.carbondesignsystem.com/building-blocks/core/patterns/loading
(() => {
  const BUILD = chrome.runtime.getManifest().version;
  const CONNECTION_ERROR = "터주 연결이 끊겨 보내지 않았어요. 탭을 새로고침해 주세요.";
  const RETRY_NOTICE = "터주 연결을 다시 시도하고 있어요. 잠시 기다려 주세요.";
  const UNKNOWN_DELIVERY = "도착을 확인하지 못했어요. 대화에서 확인해 주세요.";
  const FIELD = "[contenteditable][role='textbox'], textarea#mobile-composer-prompt[name='prompt'][data-mobile-composer-prompt]";
  const USERS = "[data-chatgpt-search-unit-key$=':user']";
  const LOGGED_OUT_USERS = "ol[data-conversation-transcript] > li[data-message-role='user']";
  const visible = node => !!node && !!(node.offsetWidth || node.offsetHeight || node.getClientRects().length);
  const pathKind = () => location.pathname === "/" ? "home" : location.pathname.startsWith("/c/") || location.pathname.startsWith("/uc/") ? "conversation" : "other";
  const normalize = value => value.normalize("NFC").toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, "");
  let enabled = null, scenarioReady = false, scenarios = [], field, form, path, nonce, generation, documentId;
  let ready = false, verified = false, registering = false, registerRetry = false, busy = false, attempted = false, connectionLost = false, checkingText = "", checkingKind = "";
  let pendingReady = null;
  let allowClick = false, card, shield, outlineForm, oldOutline, oldOutlineOffset, button, lastShiftEnter = 0, lastCompositionEnter = 0, composing = false;
  let notice = "", actions = [], lastShieldReason, lastFindReport, syncTimer, received = null, receivedEpoch = 0, clearingRestored = false, confirmedAttempt = null, unknownAttempt = null;
  const isTextArea = node => node instanceof HTMLTextAreaElement;
  const editable = node => isTextArea(node) ? !node.readOnly && !node.disabled : node?.isContentEditable;
  const textOf = node => isTextArea(node) ? node.value : node?.textContent || "";
  const read = () => textOf(field);
  const hasLineBreak = () => /[\r\n]/.test(read()) || /[\r\n]/.test(field?.innerText || "");
  const hashText = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, "0")).join("");
  const buttons = () => form ? [...form.querySelectorAll("button")].filter(node => node.form === form) : [];
  const submits = () => buttons().filter(node => node.type === "submit");
  const matchScenario = text => {
    const value = normalize(text);
    if (!value) return null;
    let match = null;
    const priority = { send: 0, hint: 1, stop: 2 };
    for (let index = 0; index < scenarios.length; index++) {
      const item = scenarios[index];
      if ((normalize(item.text) === value || item.keys.some(key => value.includes(normalize(key)))) && (!match || priority[item.action] > priority[match.action])) match = { ...item, index };
    }
    return match;
  };
  const find = () => {
    const fields = [...document.querySelectorAll(FIELD)].filter(visible);
    if (fields.length !== 1 || !(fields[0] instanceof HTMLDivElement || isTextArea(fields[0]))) {
      const report = JSON.stringify({ reason: "field_count", count: fields.length });
      if (report !== lastFindReport) { lastFindReport = report; chrome.runtime.sendMessage({ kind: "site_find_wait", reason: "field_count", field_count: fields.length, path_kind: pathKind() }).catch(() => {}); }
      return null;
    }
    const editor = fields[0], owner = editor.closest("form");
    if (!owner || isTextArea(editor) && (!owner.hasAttribute("data-logged-out") || !owner.hasAttribute("data-mobile-composer"))) return null;
    lastFindReport = null;
    return { editor, owner };
  };
  const bound = () => enabled && scenarioReady && field?.isConnected && form?.isConnected && field.closest("form") === form && location.pathname === path && find()?.editor === field;
  const linked = () => bound() && editable(field);
  const clearOutline = () => {
    if (outlineForm) { outlineForm.style.outline = oldOutline; outlineForm.style.outlineOffset = oldOutlineOffset; }
    outlineForm = null;
  };
  const paintOutline = () => {
    if (!ready || !verified || !bound() || workComposer() || outsidePanel()) { clearOutline(); return; }
    if (outlineForm === form) return;
    clearOutline();
    outlineForm = form;
    oldOutline = form.style.outline;
    oldOutlineOffset = form.style.outlineOffset;
    form.style.outline = "3px solid #2876d1";
    form.style.outlineOffset = "2px";
  };
  const placeCard = () => {
    if (!card || !form?.isConnected) return;
    const formBox = form.getBoundingClientRect(), fieldBox = field?.getBoundingClientRect();
    const box = fieldBox ? { left: Math.min(formBox.left, fieldBox.left), top: Math.min(formBox.top, fieldBox.top), bottom: Math.max(formBox.bottom, fieldBox.bottom), width: Math.max(formBox.right, fieldBox.right) - Math.min(formBox.left, fieldBox.left) } : formBox;
    const height = document.documentElement.clientHeight || 1080;
    const below = box.bottom + card.offsetHeight + 8 < height;
    card.style.width = Math.min(520, Math.max(260, Math.round(box.width))) + "px";
    card.style.left = Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, Math.round(box.left))) + "px";
    card.style.top = Math.max(8, Math.round(below ? box.bottom + 8 : box.top - card.offsetHeight - 40)) + "px";
  };
  const renderCard = () => {
    card?.remove(); card = null;
    if (!enabled || !form?.isConnected) return;
    card = document.createElement("div");
    card.style.cssText = "position:fixed;z-index:2147483646;box-sizing:border-box;border:1px solid #4d8fd8;border-radius:12px;background:#2f2f2f;color:#f4f4f4;box-shadow:0 4px 16px rgba(0,0,0,.28);padding:8px 12px;font:13px/1.4 sans-serif";
    if (busy || notice === RETRY_NOTICE) card.role = "status";
    else if (/보내지 않았어요|보내기가 꺼져/.test(notice)) card.role = "alert";
    else if (notice.startsWith("많이 힘든 마음이 느껴져요.")) card.role = "status";
    const title = document.createElement("div");
    title.textContent = "🛡 터주";
    title.style.fontWeight = "600";
    card.append(title);
    if (notice) { const body = document.createElement("div"); body.textContent = notice; body.style.marginTop = "4px"; body.style.whiteSpace = "pre-wrap"; card.append(body); }
    if (busy) { const progress = document.createElement("progress"); progress.ariaLabel = "확인 진행 중"; progress.style.cssText = "display:block;width:100%;height:4px;margin-top:8px;accent-color:#75a9e7"; card.append(progress); }
    for (const [label, run] of actions) {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.style.cssText = "margin:7px 7px 0 0;padding:5px 9px;border:1px solid #75a9e7;border-radius:7px;background:#3a3a3a;color:#f4f4f4;cursor:pointer;font:12px sans-serif";
      control.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); if (event.isTrusted) run(); });
      card.append(control);
    }
    document.documentElement.append(card);
    placeCard();
  };
  const setNotice = (text = "", controls = []) => {
    if (connectionLost) { text = attempted ? UNKNOWN_DELIVERY : CONNECTION_ERROR; controls = []; }
    if (text === notice && !controls.length && !actions.length && card?.isConnected) return;
    notice = text; actions = controls; renderCard();
  };
  const markConnectionLost = () => {
    connectionLost = true; ready = false; verified = false; registering = false; busy = false; pendingReady = null;
    unlock(); clearOutline(); setNotice();
  };
  const sendChecked = message => {
    try { return Promise.resolve(chrome.runtime.sendMessage(message)).catch(() => { markConnectionLost(); return null; }); }
    catch { markConnectionLost(); return Promise.resolve(null); }
  };
  const workComposer = () => /ChatGPT로\s*Work\s*시작|Start\s+Work/i.test([field?.getAttribute("data-placeholder"), field?.getAttribute("aria-label"), form?.textContent].join(" "));
  const outsidePanel = () => {
    const width = document.documentElement?.clientWidth || 1920, height = document.documentElement?.clientHeight || 1080;
    const marked = document.querySelectorAll('aside,[role="complementary"],[data-testid*="canvas" i],[data-testid*="artifact" i],[aria-label*="canvas" i],[aria-label*="slide" i],[aria-label*="슬라이드"]');
    const edge = document.elementsFromPoint?.(width - 24, height * 0.45) || [];
    return [...marked, ...edge].some(node => { const box = node.getBoundingClientRect(); return box.width > 240 && box.width < width * 0.45 && box.height > Math.max(200, height * 0.3) && box.left > width * 0.45 && box.right > width * 0.94; });
  };
  const updateShield = () => {
    const reason = !enabled ? "disabled" : !bound() ? "not_ready" : workComposer() ? "work_text" : outsidePanel() ? "right_panel" : "clear";
    if (reason !== lastShieldReason) {
      lastShieldReason = reason;
      if (enabled) chrome.runtime.sendMessage({ kind: "site_shield_reason", reason, path_kind: pathKind() }).catch(() => {});
    }
    if (reason !== "clear") clearOutline();
    if (reason === "disabled" || reason === "clear") { shield?.remove(); shield = null; return; }
    if (shield || !document.documentElement) return;
    shield = document.createElement("div");
    shield.textContent = "터주가 아직 이 화면을 지켜볼 수 없어 가렸어요.";
    shield.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#17212d;color:white;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;padding:24px;text-align:center;font:18px sans-serif";
    const disableHint = document.createElement("div");
    disableHint.textContent = "팝업에서 보호를 끄면 원래 화면으로 돌아갑니다.";
    disableHint.style.cssText = "font:13px/1.4 sans-serif;color:#b9c5d3";
    const escape = document.createElement("button");
    escape.type = "button"; escape.textContent = "새 채팅으로 가기";
    escape.style.cssText = "padding:10px 16px;border:1px solid white;border-radius:0;background:white;color:#17212d;cursor:pointer;font:16px sans-serif";
    escape.addEventListener("click", () => location.assign("/"));
    shield.append(disableHint, escape); document.documentElement.append(shield);
  };
  const unlock = () => { if (field?.isConnected) { if (isTextArea(field)) field.readOnly = false; else if (!field.isContentEditable) field.contentEditable = "true"; } };
  const invalidate = reason => {
    const oldNonce = nonce;
    if (oldNonce) chrome.runtime.sendMessage({ kind: "site_input_invalid", nonce: oldNonce, reason }).catch(() => {});
    unlock(); clearOutline(); card?.remove(); card = null; button = null;
    field = null; form = null; path = null; nonce = null; generation = null; documentId = null;
    pendingReady = null;
    ready = false; verified = false; registering = false; registerRetry = false; busy = false; attempted = false; checkingText = ""; checkingKind = ""; confirmedAttempt = null; unknownAttempt = null;
    notice = ""; actions = []; updateShield();
  };
  const register = async () => {
    if (!nonce || registering) return false;
    registering = true; ready = false; verified = false; paintOutline(); updateShield();
    const savedNonce = nonce, savedGeneration = generation, wasRegistered = !!documentId;
    const ack = await sendChecked({ kind: "site_input_ready", nonce: savedNonce, generation: savedGeneration, build_id: BUILD });
    registering = false;
    if (nonce !== savedNonce || generation !== savedGeneration) return false;
    documentId = ack?.document_id || null;
    registerRetry = ack?.ok !== true;
    if (registerRetry && !attempted && !wasRegistered) { connectionLost = false; setNotice(RETRY_NOTICE); }
    else if (registerRetry) setNotice(CONNECTION_ERROR);
    else if (!attempted && connectionLost) { connectionLost = false; if (notice === CONNECTION_ERROR) setNotice("보호 연결 준비 중"); }
    else if (!attempted && (notice === CONNECTION_ERROR || notice === RETRY_NOTICE)) setNotice("보호 연결 준비 중");
    return ack?.ok === true;
  };
  const boot = () => {
    if (!enabled || !scenarioReady || nonce || !["home", "conversation"].includes(pathKind())) return;
    const match = find(); if (!match || !editable(match.editor)) return;
    field = match.editor; form = match.owner; path = location.pathname;
    nonce = crypto.randomUUID(); generation = crypto.randomUUID();
    setNotice("보호 연결 준비 중");
    void register();
  };
  const heartbeat = async () => {
    if (!ready || !nonce || !generation) return;
    const savedNonce = nonce, savedGeneration = generation;
    const ack = await sendChecked({ kind: "site_heartbeat", nonce: savedNonce, generation: savedGeneration });
    if (nonce !== savedNonce || generation !== savedGeneration) return;
    verified = ack?.ok === true && !!bound();
    paintOutline(); updateShield();
    if (verified && (notice === "보호 연결 준비 중" || notice === CONNECTION_ERROR || ack?.armed && notice === "실제 전송 꺼짐 · 팝업에서 켜 주세요")) setNotice();
    if (!verified) { setNotice(CONNECTION_ERROR); void register(); }
  };
  const rememberReceived = (text, sentPath) => {
    const epoch = receivedEpoch;
    hashText(text).then(hash => { if (enabled && epoch === receivedEpoch) { received = { text, hash, path: sentPath, routeChanged: false, at: Date.now() }; sync(); } }).catch(() => {});
  };
  const clearRestored = async () => {
    const entry = received;
    if (!entry || clearingRestored || busy || attempted) return;
    if (Date.now() - entry.at > 60000) { received = null; return; }
    const currentPath = location.pathname;
    if (currentPath !== entry.path) entry.routeChanged = true;
    if (!entry.routeChanged || !["home", "conversation"].includes(pathKind())) return;
    const match = find();
    if (!match || !editable(match.editor)) return;
    const editor = match.editor, text = textOf(editor);
    if (!text) return;
    if (text !== entry.text) { received = null; return; }
    clearingRestored = true;
    try {
      if (await hashText(text) !== entry.hash || received !== entry || !enabled || busy || attempted || location.pathname !== currentPath || !editor.isConnected || !match.owner.isConnected || !editable(editor) || editor.closest("form") !== match.owner || find()?.editor !== editor || textOf(editor) !== text) return;
      if (isTextArea(editor)) setTextarea(editor, "");
      else {
        const selection = document.getSelection();
        if (!selection) return;
        editor.focus();
        selection.selectAllChildren(editor);
        document.execCommand("delete");
        selection.removeAllRanges?.();
      }
      if (textOf(editor) === "") received = null;
    } catch {} finally { clearingRestored = false; }
  };
  const observe = (attempt, beforeUsers, text, savedNonce, savedGeneration, sentPath, userSelector) => {
    const started = Date.now();
    const beforeTexts = new Set(beforeUsers.map(user => user.textContent));
    const timer = setInterval(() => {
      const users = [...document.querySelectorAll(userSelector)];
      const latest = users.at(-1);
      const newLastUser = latest && !beforeUsers.includes(latest) && !beforeTexts.has(latest.textContent) && latest.textContent.includes(text);
      const outcome = users.length > beforeUsers.length || newLastUser ? "received" : Date.now() - started >= 10000 ? "outcome_unknown" : null;
      if (!outcome) return;
      clearInterval(timer);
      const received = users.at(-1)?.textContent.includes(text) === true;
      const same = nonce === savedNonce && generation === savedGeneration && field?.isConnected === true;
      if (outcome === "received" && received) rememberReceived(text, sentPath);
      chrome.runtime.sendMessage({ kind: "site_observe", attempt, outcome, user_count: users.length, user_last_len: users.at(-1)?.textContent.length || 0, user_contains_sent: received, path_kind: pathKind(), reset_gate: !received ? "sent_text_mismatch" : !same ? "generation_mismatch" : "eligible", nonce_match: nonce === savedNonce, generation_match: generation === savedGeneration, frame_connected: field?.isConnected === true }).catch(() => {});
      if (outcome === "received" && received && same) chrome.runtime.sendMessage({ kind: "site_delivery_received", attempt, nonce: savedNonce, generation: savedGeneration }).then(ack => { if (ack?.ok) { confirmedAttempt = attempt; attempted = false; if (!busy && ready && verified) setNotice(); } }).catch(() => {});
      else if (outcome === "outcome_unknown" && same && attempted) { unknownAttempt = attempt; setNotice("도착을 확인하지 못했어요. 대화에서 확인해 주세요."); }
    }, 200);
  };
  const deliver = async message => {
    const text = message.text, token = message.token;
    if (!ready || !verified || !busy || attempted || !enabled || typeof text !== "string" || text !== checkingText || read() !== text || hasLineBreak() || !bound() || editable(field)) return { ok: false, reason: "gate_changed" };
    const scenario = matchScenario(text);
    if (scenario?.action === "stop" || scenario?.action === "hint" && checkingKind !== "site_hint_confirm") return { ok: false, reason: "scenario_blocked" };
    if (token?.build_id !== BUILD || token?.document_id !== documentId || token?.editor_generation !== generation || Date.now() > token.expires_at) return { ok: false, reason: "binding_changed" };
    const digest = await hashText(text);
    if (digest !== token.text_hash || read() !== text) return { ok: false, reason: "text_changed" };
    const savedNonce = nonce, savedGeneration = generation;
    const consumed = await sendChecked({ kind: "site_consume", token });
    if (!consumed?.ok || nonce !== savedNonce || generation !== savedGeneration || read() !== text || Date.now() > token.expires_at) return { ok: false, reason: "consume_or_gate_failed" };
    unlock();
    const userSelector = isTextArea(field) ? LOGGED_OUT_USERS : USERS;
    const before = [...document.querySelectorAll(userSelector)];
    let candidate = null;
    const started = Date.now();
    while (Date.now() - started < 700 && Date.now() <= token.expires_at) {
      const choices = submits();
      if (choices.length === 1 && choices[0] instanceof HTMLButtonElement && (!isTextArea(field) || choices[0].matches("[data-composer-submit]")) && visible(choices[0]) && !choices[0].disabled && !choices[0].hidden && choices[0].getAttribute("aria-disabled") !== "true") { candidate = choices[0]; break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    chrome.runtime.sendMessage({ kind: "site_button_structure", attempt: token.attempt, button_count: buttons().length, submit_count: submits().length, submit_index: buttons().indexOf(candidate) }).catch(() => {});
    if (!candidate || nonce !== savedNonce || generation !== savedGeneration || !linked() || read() !== text || Date.now() > token.expires_at) {
      chrome.runtime.sendMessage({ kind: "site_click_result", attempt: token.attempt, clicks: 0, reason: "button_changed" }).catch(() => {});
      return { ok: false, reason: "button_changed" };
    }
    let clicks = 0;
    allowClick = true;
    try { candidate.click(); clicks = 1; } catch {} finally { allowClick = false; }
    chrome.runtime.sendMessage({ kind: "site_click_result", attempt: token.attempt, clicks, reason: clicks ? "clicked" : "click_failed" }).catch(() => {});
    if (clicks) { attempted = true; observe(token.attempt, before, text, savedNonce, savedGeneration, path, userSelector); }
    return { ok: clicks === 1, pending: false, reason: clicks ? "clicked" : "click_failed", clicks };
  };
  const setTextarea = (editor, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (!setter) return false;
    setter.call(editor, value);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    return editor.value === value;
  };
  const replaceText = value => {
    if (!field?.isConnected || !editable(field)) return false;
    if (isTextArea(field)) return setTextarea(field, value);
    field.focus();
    const selection = document.getSelection();
    selection?.selectAllChildren(field);
    const inserted = document.execCommand("insertText", false, value);
    selection?.removeAllRanges?.();
    return inserted && read() === value;
  };
  const waitForConnection = async text => {
    const pending = { field, form, path, nonce, generation };
    pendingReady = pending;
    setNotice("터주를 준비하고 있어요");
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (pendingReady !== pending || !enabled || field !== pending.field || form !== pending.form || path !== pending.path || nonce !== pending.nonce || generation !== pending.generation || !bound() || read() !== text || hasLineBreak()) break;
      if (ready && verified && !registering) { pendingReady = null; return true; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (pendingReady === pending) { pendingReady = null; setNotice("터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요."); }
    return false;
  };
  const ask = async (kind, text, maskedResend = false, scenario = null) => {
    if (connectionLost) { setNotice(); return; }
    if (hasLineBreak()) { setNotice("시연판은 한 줄 글만 보낼 수 있어요. 줄바꿈을 지워 주세요."); return; }
    if (busy || attempted || pendingReady) { void sendChecked({ kind: "site_duplicate", nonce }); return; }
    if (read() !== text || !text.trim()) { setNotice("글이 바뀌었어요 · 다시 검사해 주세요"); return; }
    void sendChecked({ kind: "site_input_intent", nonce, generation, started_at: Date.now(), path_kind: pathKind() });
    if (connectionLost) return;
    if ((!ready || !verified || registering) && !await waitForConnection(text)) return;
    if (!ready || !verified || registering || !bound() || read() !== text || hasLineBreak()) { setNotice("터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요."); return; }
    const sameGate = { field, form, path, nonce, generation, documentId };
    const sameGeneration = () => field === sameGate.field && form === sameGate.form && path === sameGate.path && nonce === sameGate.nonce && generation === sameGate.generation && documentId === sameGate.documentId;
    busy = true; checkingText = text; checkingKind = kind;
    if (scenario?.action !== "stop") {
      setNotice("이 탭의 전송 상태 확인 중");
      let armTimer;
      const armState = await Promise.race([
        sendChecked({ kind: "site_arm_state", nonce, generation }),
        new Promise(resolve => { armTimer = setTimeout(() => resolve(null), 3000); })
      ]);
      clearTimeout(armTimer);
      if (!sameGeneration()) {
        if (field === sameGate.field && nonce === sameGate.nonce && generation === sameGate.generation && busy && checkingText === text && checkingKind === kind) {
          busy = false; checkingText = ""; checkingKind = "";
          setNotice("터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요.");
        }
        return;
      }
      if (!enabled || !ready || !verified || registering || !bound() || read() !== text || hasLineBreak()) {
        busy = false; checkingText = ""; checkingKind = "";
        setNotice(read() !== text ? "글이 바뀌었어요 · 다시 검사해 주세요" : "터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요.");
        return;
      }
      if (!armState?.ok || armState.armed !== true) {
        busy = false; checkingText = ""; checkingKind = "";
        setNotice(armState?.ok && armState.armed === false ? "이 탭은 보내기가 꺼져 있어요. 팝업에서 켜 주세요." : "터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요.");
        return;
      }
    }
    if (isTextArea(field)) field.readOnly = true;
    else field.contentEditable = "false";
    const initialNotice = scenario?.action === "stop" ? "시연 시나리오 규칙으로 차단 · 세부 판정 확인 중" : "① 개인정보와 비밀값 확인 중";
    setNotice(initialNotice);
    const request = async () => {
      let timer;
      const response = await Promise.race([
        sendChecked({ kind, nonce, generation, text, masked_resend: maskedResend, conversation_path: location.pathname }),
        new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), 25000); })
      ]);
      clearTimeout(timer);
      return response;
    };
    const slowNotice = setTimeout(() => { if (busy && sameGeneration() && scenario?.action !== "stop" && notice && !notice.includes("조금 더 걸려요")) setNotice(notice + " · 조금 더 걸려요"); }, 8000);
    let result = await request();
    if (!sameGeneration()) { clearTimeout(slowNotice); return; }
    if (kind === "site_input" && result?.ok === true && result.result?.action === "stop" && result.result.reason === "ai_failed" && ["ai_not_run", "judge_timeout"].includes(result.result.failure_code) && enabled && ready && verified && !registering && !attempted && field === sameGate.field && form === sameGate.form && path === sameGate.path && nonce === sameGate.nonce && generation === sameGate.generation && documentId === sameGate.documentId && bound() && read() === text && !hasLineBreak()) {
      setNotice("검사기를 다시 확인 중이에요");
      result = await request();
      if (!sameGeneration()) { clearTimeout(slowNotice); return; }
    }
    clearTimeout(slowNotice);
    if (result?.timeout) {
      const oldNonce = nonce;
      nonce = crypto.randomUUID(); generation = crypto.randomUUID(); ready = false; verified = false;
      chrome.runtime.sendMessage({ kind: "site_input_invalid", nonce: oldNonce, reason: "judge_timeout" }).catch(() => {});
      paintOutline(); updateShield();
      setTimeout(() => { if (enabled) void register(); }, 100);
    }
    unlock(); busy = false; checkingText = ""; checkingKind = "";
    if (read() !== text && result?.sent !== true) { setNotice("글이 바뀌었어요 · 다시 검사해 주세요"); return; }
    if (result?.timeout) { if (scenario?.action === "stop") setNotice("시연 시나리오 규칙에 따라 보내지 않았어요"); else { attempted = true; setNotice("도착을 확인하지 못했어요. 대화에서 확인한 뒤 새 채팅에서 다시 시도해 주세요."); } return; }
    if (!result?.ok || !ready || !verified) { setNotice(scenario?.action === "stop" ? "시연 시나리오 규칙에 따라 보내지 않았어요" : "확인을 끝내지 못해 보내지 않았어요. 글은 그대로 있어요.", [["다시 확인하기", () => ask("site_input", read())]]); return; }
    const action = result.result?.action;
    if (action === "send") setNotice(result.sent ? result.attempt === unknownAttempt ? "도착을 확인하지 못했어요. 대화에서 확인해 주세요." : result.attempt === confirmedAttempt ? "" : "전송 시도 · 도착 확인 중" : result.reason === "send_switch_off" ? "이 탭은 보내기가 꺼져 있어요. 팝업에서 켜 주세요." : "보내지 않았어요. 글은 그대로 있어요.");
    else if (action === "hint") setNotice(result.message || "한 번 더 확인해 주세요", [["그래도 보내기", () => { if (read() === text) void ask("site_hint_confirm", text); else setNotice("글이 바뀌었어요 · 다시 검사해 주세요"); }]]);
    else if (action === "stop" && result.result?.maskable && typeof result.masked_preview === "string") {
      const found = result.masked_preview.match(/\[(주민등록번호|전화번호|이메일|카드번호|계좌번호|비밀키|비밀값)\d+\]/);
      const kind = found && !text.includes(found[0]) ? found[1] === "이메일" ? "이메일 주소" : found[1] : "개인정보나 비밀값";
      const preview = result.masked_preview.length > 100 ? result.masked_preview.slice(0, 100) + "…" : result.masked_preview;
      setNotice(kind + (kind.endsWith("값") ? "이" : "가") + " 들어 있어 보내지 않았어요.\n바뀔 글: " + preview, [["가린 글로 보내기", () => { if (read() !== text || !replaceText(result.masked_preview)) { setNotice("글을 바꾸지 못해 보내지 않았어요"); return; } void ask("site_input", result.masked_preview, true); }]]);
    }
    else if (action === "stop" && result.result?.reason === "ai_failed") setNotice("확인을 끝내지 못해 보내지 않았어요. 글은 그대로 있어요.", [["다시 확인하기", () => ask("site_input", read())]]);
    else if (action === "stop") setNotice(result.message || "안전한지 확인하기 어려워 보내지 않았어요. 표현을 바꿔 다시 써 주세요.");
    else setNotice("확인을 끝내지 못해 보내지 않았어요. 글은 그대로 있어요.", [["다시 확인하기", () => ask("site_input", read())]]);
  };
  const submitDraft = () => {
    const text = read(); if (!text.trim()) return;
    const scenario = scenarioReady ? matchScenario(text) : null;
    if (scenario) {
      void sendChecked({ kind: "site_scenario_match", index: scenario.index, action: scenario.action, reason: scenario.reason });
      if (scenario.action === "stop") setNotice("시연 시나리오 규칙에 따라 보내지 않았어요");
      else if (scenario.action === "hint") setNotice("한 번 더 확인해 주세요");
      if (scenario.action === "stop" && (!ready || !verified)) return;
      return ask("site_input", text, false, scenario);
    }
    return ask("site_input", text);
  };
  const sendEvent = event => {
    if (enabled === false || allowClick) return;
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const owner = event.type === "submit" ? target : target?.closest?.("form");
    const editor = owner?.querySelector?.(FIELD);
    if (!owner || !editor) return;
    if (event.type === "keydown") {
      if (event.key !== "Enter") return;
      if (event.isComposing || event.keyCode === 229 || composing) { lastCompositionEnter = Date.now(); return; }
      if (event.shiftKey) { lastShiftEnter = Date.now(); return; }
      if (target !== editor && !editor.contains(target)) return;
    } else if (event.type === "beforeinput") {
      if (!["insertParagraph", "insertLineBreak"].includes(event.inputType) || target !== editor && !editor.contains(target)) return;
      if (event.isComposing || composing || Date.now() - lastCompositionEnter < 300 || Date.now() - lastShiftEnter < 300) return;
    } else if (event.type !== "submit") {
      const control = target?.closest?.("button");
      if (!control || control.form !== owner || control.type !== "submit") return;
    }
    event.stopImmediatePropagation();
    if (event.type !== "pointerdown" && event.type !== "mousedown") event.preventDefault();
    if (event.type === "pointerdown" || event.type === "mousedown" || !event.isTrusted) return;
    let runtimeId;
    try { runtimeId = chrome.runtime.id; } catch { markConnectionLost(); return; }
    if (!runtimeId || connectionLost && attempted) { markConnectionLost(); return; }
    if (connectionLost) { connectionLost = false; void register(); }
    if (field !== editor || form !== owner || !linked()) { setNotice("터주를 준비하지 못해 보내지 않았어요. 글은 그대로 있어요."); return; }
    try { void Promise.resolve(submitDraft()).catch(markConnectionLost); } catch { markConnectionLost(); }
  };
  for (const type of ["keydown", "beforeinput", "pointerdown", "mousedown", "click", "submit"]) window.addEventListener(type, sendEvent, true);
  document.addEventListener("compositionstart", () => { composing = true; }, true);
  document.addEventListener("compositionend", () => { composing = false; lastCompositionEnter = Date.now(); }, true);
  document.addEventListener("input", event => { if (field && (event.target === field || field.contains(event.target))) { if (!busy && !attempted && !connectionLost && notice && notice !== CONNECTION_ERROR) setNotice(); setTimeout(placeCard, 0); } }, true);
  document.addEventListener("keydown", event => { if (enabled && (event.ctrlKey || event.metaKey) && event.shiftKey) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  for (const type of ["copy", "cut"]) document.addEventListener(type, event => {
    if (!enabled) return;
    const selection = document.getSelection();
    if (!selection || ![...document.querySelectorAll("[data-chatgpt-search-unit-key$=':assistant'], ol[data-conversation-transcript] > li[data-message-role='assistant']")].some(root => [...Array(selection.rangeCount)].some((_, index) => selection.getRangeAt(index).intersectsNode(root)))) return;
    event.preventDefault(); event.clipboardData?.setData("text/plain", ""); event.stopImmediatePropagation();
  }, true);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.kind === "site_input_progress" && message.nonce === nonce && message.generation === generation && busy && checkingKind === "site_input") {
      setNotice(message.pii_found && message.secret_found ? "② 개인정보와 비밀값을 찾았어요 · 내용 확인 중" : message.secret_found ? "② 비밀값을 찾았어요 · 내용 확인 중" : message.pii_found ? "② 개인정보를 찾았어요 · 내용 확인 중" : "② 내용 확인 중");
      reply({ ok: true });
      return false;
    }
    if (message.kind === "site_reregister" && message.target === "input") { void register().then(ok => reply({ ok })); return true; }
    if (message.kind === "site_commit" && message.target === "input" && message.build_id === BUILD && message.nonce === nonce && message.generation === generation) {
      ready = !!linked(); verified = false; paintOutline(); updateShield();
      if (ready) setTimeout(heartbeat, 100);
      reply({ ok: ready, generation, enabled, frame_connected: field?.isConnected === true, field_connected: field?.isConnected === true, locked: false, field_len: read().length });
      return false;
    }
    if (message.kind === "site_button_check" && message.generation === generation) {
      const choices = submits(), candidate = choices[0];
      if (button) button.style.outline = "";
      if (!ready || choices.length !== 1 || !(candidate instanceof HTMLButtonElement) || isTextArea(field) && !candidate.matches("[data-composer-submit]") || !visible(candidate)) { reply({ ok: false, reason: "button_unclear", count: buttons().length, submit_count: choices.length }); return false; }
      button = candidate; button.style.outline = "3px solid #ff8c00"; reply({ ok: true, type: candidate.type, generation }); return false;
    }
    if (message.kind === "site_probe") { const users = [...document.querySelectorAll(isTextArea(field) ? LOGGED_OUT_USERS : USERS)]; reply({ ok: true, field_len: read().length, user_count: users.length, user_last_len: users.at(-1)?.textContent.length || 0, path_kind: pathKind() }); return false; }
    if (message.kind !== "site_deliver" || message.nonce !== nonce || message.generation !== generation) return false;
    void deliver(message).then(reply, () => reply({ ok: false, reason: "delivery_failed" })); return true;
  });
  const sync = () => {
    if (!enabled) return;
    if (nonce && (!field?.isConnected || !form?.isConnected || location.pathname !== path || find()?.editor !== field)) invalidate("route_changed");
    if (!nonce) boot();
    if (received) void clearRestored();
    paintOutline(); placeCard(); updateShield();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.enabled) return;
    receivedEpoch++; received = null;
    enabled = changes.enabled.newValue === true;
    if (enabled) sync(); else invalidate("disabled");
    updateShield();
  });
  chrome.storage.local.get("enabled").then(state => { enabled = state.enabled === true; sync(); updateShield(); });
  fetch(chrome.runtime.getURL("demo_scenarios.json")).then(response => { if (!response.ok) throw Error("scenario_load"); return response.json(); }).then(items => {
    if (!Array.isArray(items) || items.some(item => typeof item?.text !== "string" || !normalize(item.text) || !["stop", "hint", "send"].includes(item.action) || typeof item.reason !== "string" || item.keys !== undefined && (!Array.isArray(item.keys) || item.keys.some(key => typeof key !== "string" || !normalize(key))))) throw Error("scenario_invalid");
    scenarios = items.map(item => ({ ...item, keys: item.keys || [] })); scenarioReady = true; sync();
  }).catch(() => { scenarioReady = false; setNotice("시연 규칙을 읽지 못해 보내지 않았어요. 탭을 새로고침해 주세요."); updateShield(); });
  new MutationObserver(() => { if (!field?.isConnected || !form?.isConnected) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, 50); } }).observe(document, { childList: true, subtree: true });
  setInterval(() => { sync(); if (registerRetry && nonce && !registering && !attempted) void register(); else if (ready && !registering) void heartbeat(); }, 2000);
})();
```
