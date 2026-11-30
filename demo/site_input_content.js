// https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
// https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand
// https://developer.mozilla.org/en-US/docs/Web/API/Document/elementsFromPoint
// https://developer.mozilla.org/en-US/docs/Web/API/Window/getComputedStyle
// https://www.w3.org/TR/WCAG21/#contrast-minimum
(() => {
  const BUILD = chrome.runtime.getManifest().version;
  const FIELD = "[contenteditable='true'][role='textbox'], [contenteditable='false'][role='textbox']";
  const USERS = "[data-chatgpt-search-unit-key$=':user']";
  const visible = node => !!node && !!(node.offsetWidth || node.offsetHeight || node.getClientRects().length);
  const pathKind = () => location.pathname === "/" ? "home" : location.pathname.startsWith("/c/") ? "conversation" : "other";
  let enabled = true, field, form, button, frame, warning, shield, nonce, generation, documentId, path, ready = false, allowInsert = false, allowClick = false, attempted = false, booting = false, frameLoaded = false, pendingConfirm = null, lastFindReport, lastShieldReason, lastTheme;
  const read = () => field?.textContent || "";
  const locked = () => field?.getAttribute("contenteditable") === "false" && !field.isContentEditable;
  const buttons = () => form ? [...form.querySelectorAll("button")].filter(node => node.form === form) : [];
  const submits = list => list.filter(node => node.type === "submit");
  const workComposer = () => {
    const hint = [field?.getAttribute("data-placeholder"), field?.getAttribute("aria-label"), form?.textContent, form?.querySelector?.("[data-placeholder]")?.getAttribute("data-placeholder")].join(" ");
    return /ChatGPT로\s*Work\s*시작|Start\s+Work/i.test(hint);
  };
  const outsidePanel = () => {
    const width = document.documentElement?.clientWidth || 1920;
    const height = document.documentElement?.clientHeight || 1080;
    const marked = document.querySelectorAll('aside,[role="complementary"],[data-testid*="canvas" i],[data-testid*="artifact" i],[aria-label*="canvas" i],[aria-label*="slide" i],[aria-label*="슬라이드"]');
    const atRightEdge = document.elementsFromPoint?.(width - 24, height * 0.45) || [];
    const panel = [...marked, ...atRightEdge].find(node => {
      const box = node.getBoundingClientRect();
      return box.width > 240 && box.width < width * 0.45 && box.height > Math.max(200, height * 0.3) && box.left > width * 0.45 && box.left + box.width > width * 0.94;
    });
    if (!panel) return null;
    const box = panel.getBoundingClientRect();
    return { tag: panel.tagName?.toLowerCase() || "unknown", width: Math.round(box.width), height: Math.round(box.height) };
  };
  const show = text => {
    if (!warning) {
      warning = document.createElement("div");
      warning.style.cssText = "position:fixed;top:8px;left:8px;z-index:2147483647;background:#fff4ce;color:#222;padding:8px;font:13px sans-serif";
      document.documentElement.append(warning);
    }
    warning.textContent = text;
  };
  const updateShield = () => {
    const work = enabled && ready && workComposer();
    const panel = enabled && ready && !work ? outsidePanel() : null;
    const reason = !enabled ? "disabled" : !ready ? "not_ready" : work ? "work_text" : panel ? "right_panel" : "clear";
    if (reason !== lastShieldReason) {
      lastShieldReason = reason;
      if (enabled) chrome.runtime.sendMessage({ kind: "site_shield_reason", reason, path_kind: pathKind(), panel_tag: panel?.tag, panel_width: panel?.width, panel_height: panel?.height }).catch(() => {});
    }
    if (reason === "disabled" || reason === "clear") { shield?.remove(); shield = null; return; }
    if (shield || !document.documentElement) return;
    shield = document.createElement("div");
    shield.textContent = "보호 준비 중 · 결합되지 않았거나 외부 생성물이 있는 화면을 가렸어요. 팝업에서 보호를 끄면 원래 화면으로 돌아갑니다.";
    shield.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#17212d;color:white;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;padding:24px;text-align:center;font:18px sans-serif";
    const escape = document.createElement("button");
    escape.type = "button";
    escape.textContent = "새 채팅으로 가기";
    escape.style.cssText = "padding:10px 16px;border:1px solid white;border-radius:0;background:white;color:#17212d;cursor:pointer;font:16px sans-serif";
    escape.addEventListener("click", () => location.assign("/"));
    shield.append(escape);
    document.documentElement.append(shield);
  };
  const clearButton = () => { if (button) button.style.outline = ""; button = null; };
  const invalidate = reason => {
    if (pendingConfirm) pendingConfirm.finish("generation_changed");
    if (nonce) chrome.runtime.sendMessage({ kind: "site_input_invalid", nonce, reason }).catch(() => {});
    clearButton();
    frame?.remove();
    frame = null;
    frameLoaded = false;
    lastTheme = null;
    nonce = null;
    ready = false;
    attempted = false;
    updateShield();
  };
  const place = () => {
    if (!frame || !field?.isConnected) return;
    const box = field.getBoundingClientRect();
    const height = 172;
    frame.style.left = Math.max(8, Math.round(box.left)) + "px";
    frame.style.top = Math.max(8, Math.round(box.top - height - 8)) + "px";
    frame.style.width = Math.max(300, Math.min(520, Math.round(box.width))) + "px";
    frame.style.height = height + "px";
  };
  const syncTheme = () => {
    if (!frameLoaded || !frame?.isConnected || !field?.isConnected) return;
    const rgb = value => {
      const match = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([01](?:\.\d+)?))?\s*\)$/.exec(value || "");
      if (!match || (match[4] !== undefined && Number(match[4]) !== 1)) return null;
      const channels = match.slice(1, 4).map(Number);
      return channels.some(channel => channel > 255) ? null : channels;
    };
    const luminance = channels => channels.map(value => { const x = value / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    let background;
    for (let node = field; node; node = node.parentElement) {
      background = rgb(getComputedStyle(node).backgroundColor);
      if (background) break;
    }
    const dark = background ? luminance(background) < 0.18 : matchMedia("(prefers-color-scheme: dark)").matches;
    const ink = rgb(getComputedStyle(field).color);
    const surface = background && ink ? background.map((value, index) => value * 0.92 + ink[index] * 0.08) : null;
    const contrast = surface && ink ? (Math.max(luminance(surface), luminance(ink)) + 0.05) / (Math.min(luminance(surface), luminance(ink)) + 0.05) : 0;
    const foreground = contrast >= 4.5 ? "rgb(" + ink.join(", ") + ")" : dark ? "#f5f5f5" : "#202020";
    const surfaceColor = contrast >= 4.5 ? "rgb(" + background.join(", ") + ")" : dark ? "#212121" : "#f4f4f4";
    const theme = JSON.stringify([surfaceColor, foreground]);
    if (theme === lastTheme) return;
    lastTheme = theme;
    frame.style.backgroundColor = surfaceColor;
    chrome.runtime.sendMessage({ kind: "site_frame_theme", nonce, background: surfaceColor, foreground }).catch(() => {});
  };
  const find = () => {
    const fail = (reason, fieldCount, buttonCount = 0, candidateType = "none", submitCount = 0, submitIndex = -1) => {
      const report = { kind: "site_find_wait", reason, field_count: fieldCount, button_count: buttonCount, candidate_type: candidateType, submit_count: submitCount, submit_index: submitIndex, path_kind: pathKind() };
      const key = JSON.stringify(report);
      if (key !== lastFindReport) { lastFindReport = key; chrome.runtime.sendMessage(report).catch(() => {}); }
      return null;
    };
    const fields = [...document.querySelectorAll(FIELD)].filter(visible);
    if (fields.length !== 1) return fail("field_count", fields.length);
    if (!(fields[0] instanceof HTMLDivElement)) return fail("editor_not_div", fields.length);
    const editor = fields[0];
    const owner = editor.closest("form");
    if (!owner) return fail("no_form", fields.length);
    lastFindReport = null;
    return { editor, owner };
  };
  const observe = (attempt, before, text, savedNonce, savedGeneration) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const users = [...document.querySelectorAll(USERS)];
      const count = users.length;
      const outcome = count > before ? "received" : Date.now() - started >= 10000 ? "outcome_unknown" : null;
      if (!outcome) return;
      clearInterval(timer);
      const received = users.at(-1)?.textContent.includes(text) === true;
      const nonceMatch = nonce === savedNonce;
      const generationMatch = generation === savedGeneration;
      const frameConnected = frame?.isConnected === true;
      const resetGate = outcome !== "received" ? "not_received" : !received ? "sent_text_mismatch" : !nonceMatch ? "nonce_mismatch" : !generationMatch ? "generation_mismatch" : !frameConnected ? "frame_disconnected" : "eligible";
      chrome.runtime.sendMessage({ kind: "site_observe", attempt, outcome, user_count: count, user_last_len: users.at(-1)?.textContent.length || 0, user_contains_sent: received, path_kind: pathKind(), reset_gate: resetGate, nonce_match: nonceMatch, generation_match: generationMatch, frame_connected: frameConnected }).catch(() => {});
      if (resetGate === "eligible") {
        chrome.runtime.sendMessage({ kind: "site_delivery_received", attempt, nonce: savedNonce, generation: savedGeneration }).then(result => { if (result?.ok) attempted = false; }).catch(() => {});
      }
    }, 200);
  };
  const confirmCandidate = (candidate, token, before, text) => {
    clearButton();
    button = candidate;
    button.style.outline = "3px solid #ff8c00";
    const dialog = document.createElement("div");
    dialog.style.cssText = "position:fixed;top:48px;left:12px;z-index:2147483647;max-width:360px;background:white;color:#222;border:2px solid #ff8c00;padding:12px;font:16px/1.4 sans-serif";
    const prompt = document.createElement("div");
    prompt.textContent = "ChatGPT ↑는 누르지 마세요. 주황 테두리가 ↑에 있으면 아래 초록색 맞음을, 아니면 회색 아님을 누르세요.";
    prompt.style.cssText = "margin-bottom:12px";
    const yes = document.createElement("button");
    yes.type = "button";
    yes.textContent = "맞음";
    yes.style.cssText = "display:inline-block;border:2px solid #146c43;border-radius:0;background:#146c43;color:white;padding:8px 16px;margin-right:12px;font:600 16px sans-serif;cursor:pointer";
    const no = document.createElement("button");
    no.type = "button";
    no.textContent = "아님";
    no.style.cssText = "display:inline-block;border:2px solid #68737d;border-radius:0;background:#f5f5f5;color:#222;padding:8px 16px;font:600 16px sans-serif;cursor:pointer";
    dialog.append(prompt, yes, no);
    document.documentElement.append(dialog);
    const savedNonce = nonce, savedGeneration = generation, savedPath = path;
    const finish = decision => {
      if (pendingConfirm?.finish !== finish) return;
      pendingConfirm = null;
      clearTimeout(timer);
      clearInterval(heartbeat);
      const dialogConnected = dialog.isConnected && visible(dialog);
      dialog.remove();
      let reason = decision, clicks = 0;
      if (decision === "confirmed") {
        const list = buttons();
        const choices = submits(list);
        if (!ready || !enabled || nonce !== savedNonce || generation !== savedGeneration || location.pathname !== savedPath || !field?.isConnected || !form?.isConnected || !locked() || read() !== text || !dialogConnected) reason = "button_changed";
        else if (choices.length !== 1 || choices[0] !== candidate || !(candidate instanceof HTMLButtonElement) || !visible(candidate) || candidate.disabled || candidate.hidden || candidate.getAttribute("aria-disabled") === "true") reason = "button_unclear";
        else {
          allowClick = true;
          try { candidate.click(); clicks = 1; reason = "clicked"; }
          catch { reason = "click_failed"; }
          finally { allowClick = false; }
          if (clicks === 1) observe(token.attempt, before, text, savedNonce, savedGeneration);
        }
      }
      clearButton();
      if (!clicks && enabled) show("전송 중단 · " + reason + " · 보호를 끈 뒤 사이트 칸을 직접 지우세요");
      chrome.runtime.sendMessage({ kind: "site_click_result", attempt: token.attempt, clicks, reason }).catch(() => {});
      chrome.runtime.sendMessage({ kind: "teoju_site_confirmation_result", nonce: savedNonce, clicks, reason }).catch(() => {});
    };
    for (const [control, decision] of [[yes, "confirmed"], [no, "button_rejected"]]) control.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted) finish(decision);
    });
    const heartbeat = setInterval(() => {
      chrome.runtime.sendMessage({ kind: "site_heartbeat", nonce: savedNonce, generation: savedGeneration }).then(ack => {
        if (!ack?.ok) finish("binding_changed");
      }, () => finish("binding_changed"));
    }, 20000);
    const timer = setTimeout(() => finish("confirm_timeout"), 60000);
    pendingConfirm = { finish, attempt: token.attempt };
  };
  const block = event => {
    if (!enabled || allowClick) return;
    const target = event.target;
    const owner = target.closest?.("form");
    const composer = target.matches?.("[contenteditable], textarea") || owner?.querySelector("[contenteditable], textarea");
    if (!composer && !(field && (target === field || field.contains(target) || target === form || target === button))) return;
    if (allowInsert && event.type === "beforeinput" && event.inputType === "insertText") return;
    const directButtonClick = event.type === "click" && button && (target === button || target.closest?.("button") === button);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (directButtonClick) chrome.runtime.sendMessage({ kind: "site_click_blocked", attempt: pendingConfirm?.attempt || "", pending_confirmation: !!pendingConfirm, path_kind: pathKind() }).catch(() => {});
  };
  for (const type of ["keydown", "keypress", "keyup", "beforeinput", "paste", "drop", "compositionstart", "compositionupdate", "compositionend", "click", "submit"]) document.addEventListener(type, block, true);
  document.addEventListener("keydown", event => {
    if (!enabled || !(event.ctrlKey || event.metaKey) || !event.shiftKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  for (const type of ["copy", "cut"]) document.addEventListener(type, event => {
    if (!enabled) return;
    const selection = document.getSelection();
    if (!selection || ![...document.querySelectorAll("[data-chatgpt-search-unit-key$=':assistant']")].some(root => [...Array(selection.rangeCount)].some((_, index) => selection.getRangeAt(index).intersectsNode(root)))) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", "");
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener("focusin", event => { if (enabled && !allowInsert && event.target.matches?.("[contenteditable], textarea")) { event.target.blur(); frame?.focus(); } }, true);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.kind === "site_reregister" && message.target === "input") {
      if (pendingConfirm) pendingConfirm.finish("generation_changed");
      ready = false;
      updateShield();
      if (!enabled || !nonce || !generation || !frame?.isConnected || !field?.isConnected || !locked() || location.pathname !== path) { reply({ ok: false }); return false; }
      const savedNonce = nonce, savedGeneration = generation;
      (async () => {
        const paused = await chrome.runtime.sendMessage({ kind: "site_frame_state", nonce: savedNonce, ready: false });
        if (!paused?.ok || nonce !== savedNonce || generation !== savedGeneration) return { ok: false };
        const ack = await chrome.runtime.sendMessage({ kind: "site_input_ready", nonce: savedNonce, generation: savedGeneration, build_id: BUILD });
        if (nonce !== savedNonce || generation !== savedGeneration) return { ok: false };
        documentId = ack?.document_id;
        return { ok: ack?.ok === true };
      })().then(reply, () => reply({ ok: false }));
      return true;
    }
    if (message.kind === "site_commit" && message.target === "input" && message.build_id === BUILD && message.nonce === nonce && message.generation === generation) {
      const frameConnected = frame?.isConnected === true;
      const fieldConnected = field?.isConnected === true;
      const fieldLocked = locked();
      const fieldLen = read().length;
      ready = !!(enabled && frameConnected && fieldConnected && fieldLocked && !fieldLen);
      updateShield();
      reply({ ok: ready, generation, enabled, frame_connected: frameConnected, field_connected: fieldConnected, locked: fieldLocked, field_len: fieldLen });
      return false;
    }
    if (message.kind === "site_button_check" && message.generation === generation) {
      const list = buttons();
      const choices = submits(list);
      const candidate = choices[0];
      clearButton();
      if (!ready || choices.length !== 1 || !(candidate instanceof HTMLButtonElement) || !visible(candidate)) {
        reply({ ok: false, reason: !ready ? "not_ready" : choices.length !== 1 ? "submit_count" : !(candidate instanceof HTMLButtonElement) ? "candidate_not_button" : "candidate_hidden", count: list.length, submit_count: choices.length, submit_index: list.indexOf(candidate), type: candidate instanceof HTMLButtonElement ? candidate.type : "none", visible: visible(candidate) });
        return false;
      }
      button = candidate;
      button.style.outline = "3px solid #ff8c00";
      reply({ ok: true, type: button.type, generation });
      return false;
    }
    if (message.kind === "site_probe") {
      const users = [...document.querySelectorAll(USERS)];
      reply({ ok: true, field_len: read().length, user_count: users.length, user_last_len: users.at(-1)?.textContent.length || 0, path_kind: pathKind() });
      return false;
    }
    if (message.kind !== "site_deliver" || message.nonce !== nonce || message.generation !== generation) return false;
    (async () => {
      const text = message.text;
      const token = message.token;
      if (!ready || attempted || !enabled || typeof text !== "string" || !field?.isConnected || !frame?.isConnected || !locked() || read() || location.pathname !== path) return { ok: false, reason: "gate_changed" };
      if (token?.build_id !== BUILD || token?.document_id !== documentId || token?.editor_generation !== generation || Date.now() > token.expires_at) return { ok: false, reason: "binding_changed" };
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, "0")).join("");
      if (hash !== token.text_hash) return { ok: false, reason: "text_changed" };
      attempted = true;
      const consumed = await chrome.runtime.sendMessage({ kind: "site_consume", token });
      if (!consumed?.ok || !field.isConnected || !locked() || read() || location.pathname !== path) return { ok: false, reason: "consume_or_gate_failed" };
      const before = document.querySelectorAll(USERS).length;
      let reason = "button_unclear", candidate = null;
      try {
        field.contentEditable = "true";
        allowInsert = true;
        field.focus();
        const selection = document.getSelection();
        selection?.selectAllChildren(field);
        selection?.collapseToEnd();
        document.execCommand("insertText", false, text);
      } finally { allowInsert = false; field.contentEditable = "false"; }
      if (read() !== text || !locked()) reason = "insert_failed";
      else {
        const started = Date.now();
        while (Date.now() - started < 1000) {
          const list = buttons();
          const choices = submits(list);
          const current = choices[0];
          if (choices.length === 1 && current instanceof HTMLButtonElement && visible(current) && !current.disabled && !current.hidden && current.getAttribute("aria-disabled") !== "true" && field.isConnected && location.pathname === path) { candidate = current; reason = "confirmation_pending"; break; }
          if (!field.isConnected || !form.isConnected || location.pathname !== path || !ready) { reason = "button_changed"; break; }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
      const finalButtons = buttons();
      const finalSubmits = submits(finalButtons);
      chrome.runtime.sendMessage({ kind: "site_button_structure", attempt: token.attempt, button_count: finalButtons.length, submit_count: finalSubmits.length, submit_index: finalButtons.indexOf(finalSubmits[0]) }).catch(() => {});
      if (candidate) { confirmCandidate(candidate, token, before, text); return { ok: true, pending: true, reason }; }
      show("전송 중단 · " + reason + " · 보호를 끈 뒤 사이트 칸을 직접 지우세요");
      chrome.runtime.sendMessage({ kind: "site_click_result", attempt: token.attempt, clicks: 0, reason }).catch(() => {});
      return { ok: false, reason, clicks: 0, state: "failed" };
    })().then(reply, () => reply({ ok: false, reason: "delivery_failed" }));
    return true;
  });
  const boot = async () => {
    updateShield();
    if (!enabled || booting || frame || !["home", "conversation"].includes(pathKind())) return;
    const match = find();
    if (!match) return;
    if (match.editor.textContent) { show("기존 글이 있어 보호를 시작하지 못했어요 · 글을 지우고 새로고침하세요"); return; }
    booting = true;
    field = match.editor;
    form = match.owner;
    path = location.pathname;
    nonce = crypto.randomUUID();
    generation = crypto.randomUUID();
    const currentNonce = nonce;
    const currentGeneration = generation;
    frameLoaded = false;
    lastTheme = null;
    field.contentEditable = "false";
    frame = document.createElement("iframe");
    frame.title = "터주 시연판 입력";
    frame.style.cssText = "position:fixed;z-index:2147483646;border:0;border-radius:0;box-shadow:0 5px 20px rgba(0,0,0,.2);overflow:hidden";
    frame.src = chrome.runtime.getURL("site_input.html") + "?nonce=" + encodeURIComponent(nonce);
    frame.addEventListener("load", async () => {
      if (!enabled || nonce !== currentNonce || generation !== currentGeneration) return;
      frameLoaded = true;
      syncTheme();
      const ack = await chrome.runtime.sendMessage({ kind: "site_input_ready", nonce: currentNonce, generation: currentGeneration, build_id: BUILD }).catch(() => null);
      if (nonce !== currentNonce || generation !== currentGeneration) return;
      documentId = ack?.document_id;
      if (!ack?.ok) show("시연판 입력 준비 실패 · 보내기 잠김");
      booting = false;
    }, { once: true });
    document.documentElement.append(frame);
    place();
    syncTheme();
    updateShield();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.enabled) return;
    enabled = changes.enabled.newValue === true;
    if (enabled) boot();
    else { invalidate("disabled"); if (field?.isConnected) field.contentEditable = "true"; warning?.remove(); warning = null; updateShield(); }
  });
  updateShield();
  chrome.storage.local.get("enabled").then(state => { enabled = state.enabled === true; if (enabled) boot(); else updateShield(); });
  setInterval(() => {
    if (!enabled) return;
    if (!frame) { boot(); return; }
    if (!field?.isConnected || !form?.isConnected || location.pathname !== path || !locked() || (ready && read() && !attempted)) {
      const reason = !field?.isConnected ? "field_disconnected" : !form?.isConnected ? "form_disconnected" : location.pathname !== path ? "route_changed" : !locked() ? "lock_lost" : "draft_changed";
      invalidate(reason);
      boot();
      return;
    }
    place();
    syncTheme();
    updateShield();
  }, 150);
})();
