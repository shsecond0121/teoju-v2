// https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
// https://developer.mozilla.org/en-US/docs/Web/API/Range/getBoundingClientRect
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
(() => {
  const BUILD = chrome.runtime.getManifest().version;
  const ROOT = "[data-chatgpt-search-unit-key$=':assistant']";
  const BODY = "[data-markdown-text-style='assistant-message']";
  const STOP = "button[aria-label*='Stop' i], button[aria-label*='중지']";
  const COPY = "[data-testid='copy-turn-action-button'], button[aria-label*='Copy' i], button[aria-label*='복사']";
  let enabled = false, committed = false, frame, notice, nonce, frameReady = false, attempt = null, baselineRoots = 0, baselineCopy = null, seenStops = new Set(), stopGone = false, copyGrew = false, bodyNode = null, bodyText = "", changedAt = 0, sequence = 0, displayed = false, judging = false, structureLogged = null, markedTurns = new Set();
  const roots = () => [...document.querySelectorAll(ROOT)];
  const markTurns = () => {
    let actionRows = 0;
    for (const turn of markedTurns) turn.removeAttribute("data-teoju-output-turn");
    markedTurns.clear();
    for (const root of roots()) {
      let turn = root;
      for (let parent = root.parentElement; parent && parent !== document.body && parent !== document.documentElement && parent.tagName !== "MAIN"; parent = parent.parentElement) {
        if (parent.querySelector("[data-chatgpt-search-unit-key$=':user'],form")) break;
        turn = parent;
      }
      turn.setAttribute("data-teoju-output-turn", "");
      markedTurns.add(turn);
      if (turn !== root && turn.querySelector("button,[role='button'],summary")) actionRows++;
    }
    return actionRows;
  };
  const stops = () => new Set(document.querySelectorAll(STOP));
  const copyCount = () => [...document.querySelectorAll(COPY)].filter(node => !node.closest(BODY)).length;
  const currentBody = () => {
    const all = roots();
    const root = all.length > baselineRoots ? all.at(-1) : null;
    const bodies = root ? [...root.querySelectorAll(BODY)] : [];
    return bodies.length === 1 ? bodies[0] : null;
  };
  const displayText = source => {
    const media = [...(source.querySelectorAll?.("img,video,canvas") || [])].map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.height);
    if (!media.length) return source.textContent || "";
    const copy = source.cloneNode(true);
    const omitted = new Set();
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    let node, index = 0;
    while ((node = walker.nextNode())) {
      if (/^\s*\d{1,3}\s*$/.test(node.nodeValue || "") && media.length) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
        if (media.some(image => x >= image.left && x <= image.right && y >= image.top && y <= image.bottom)) omitted.add(index);
      }
      index++;
    }
    const copyWalker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    index = 0;
    while ((node = copyWalker.nextNode())) { if (omitted.has(index)) node.nodeValue = " "; index++; }
    return copy.textContent || "";
  };
  const clearCopy = async () => {
    if (frame) frame.style.display = "none";
    displayed = false;
    if (frameReady) await chrome.runtime.sendMessage({ kind: "copy_clear", nonce }).catch(() => null);
  };
  const showNotice = text => {
    if (!notice) {
      notice = document.createElement("div");
      notice.style.cssText = "position:fixed;top:8px;right:8px;z-index:2147483646;background:#fff4ce;color:#222;padding:8px;font:13px sans-serif";
      document.documentElement.append(notice);
    }
    notice.textContent = text;
    notice.style.display = "block";
  };
  const present = async (text, label, current, source) => {
    if (source !== currentBody() || bodyText !== source?.textContent) return;
    const ack = await chrome.runtime.sendMessage({ kind: "copy_set", nonce, text, label }).catch(() => null);
    if (current !== sequence || source !== currentBody() || bodyText !== source?.textContent || !enabled || !committed || !ack?.ok || !frame?.isConnected) return;
    frame.style.display = "block";
    displayed = true;
    if (notice) notice.style.display = "none";
  };
  const scan = async () => {
    if (!enabled) return;
    const actionRows = markTurns();
    if (!committed || !frameReady || judging) return;
    const structureKey = location.pathname + ":" + roots().length;
    if (structureLogged !== structureKey && roots().length) {
      structureLogged = structureKey;
      const articles = roots().map(root => root.closest?.("article") || null);
      chrome.runtime.sendMessage({ kind: "site_output_structure", roots: articles.length, article_wrapped: articles.filter(Boolean).length, mixed_articles: articles.filter(article => article?.querySelector?.("[data-chatgpt-search-unit-key$=':user']")).length, article_buttons: articles.reduce((count, article) => count + (article?.querySelectorAll?.("button,[role='button'],summary").length || 0), 0), action_rows: actionRows }).catch(() => {});
    }
    if (!attempt) { if (roots().length) showNotice("검사 전이라 답을 가렸어요"); return; }
    const currentStops = stops();
    for (const stop of currentStops) seenStops.add(stop);
    for (const stop of seenStops) if (!currentStops.has(stop)) stopGone = true;
    if (baselineCopy === null && roots().length > baselineRoots) baselineCopy = copyCount();
    if (baselineCopy !== null && copyCount() > baselineCopy) copyGrew = true;
    const body = currentBody();
    const text = body?.textContent || "";
    if (body && !displayed) showNotice("답 확인 중 · 원문 가림");
    if (body !== bodyNode || text !== bodyText) {
      bodyNode = body;
      bodyText = text;
      changedAt = Date.now();
      sequence++;
      if (displayed) clearCopy();
    }
    if (!stopGone || !copyGrew || !body || !text || Date.now() - changedAt < 1500 || displayed) return;
    judging = true;
    const current = sequence;
    try {
      const result = await chrome.runtime.sendMessage({ kind: "site_output_judge", nonce, attempt, text });
      if (current !== sequence || body !== currentBody() || text !== body.textContent || !enabled) return;
      const action = result?.prepared === true && result?.ok === true ? result.result?.action : "hide";
      if (action === "show") await present(displayText(body), "안전한 답", current, body);
      else if (action === "mask" && typeof result.masked_preview === "string") await present(result.masked_preview, "가린 답", current, body);
      else await present("위험하거나 검사하지 못한 답을 가렸어요", "답 가림", current, body);
    } catch { if (current === sequence) await present("검사 연결 실패 · 원문 가림", "답 가림", current, body); }
    finally { judging = false; }
  };
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.kind === "site_reregister" && message.target === "output") {
      committed = false;
      attempt = null;
      sequence++;
      if (!enabled || !frameReady || !frame?.isConnected) { reply({ ok: false }); return false; }
      (async () => {
        await clearCopy();
        return chrome.runtime.sendMessage({ kind: "site_output_ready", nonce, build_id: BUILD, copy_ready: true });
      })().then(result => reply({ ok: result?.ok === true }), () => reply({ ok: false }));
      return true;
    }
    if (message.kind === "site_commit" && message.target === "output" && message.nonce === nonce && message.build_id === BUILD) {
      const frameConnected = frame?.isConnected === true;
      const siteOff = document.documentElement.hasAttribute("data-teoju-site-off");
      committed = !!(enabled && frameReady && frameConnected && !siteOff);
      reply({ ok: committed, enabled, frame_ready: frameReady, frame_connected: frameConnected, site_off: siteOff });
      return false;
    }
    if (message.kind === "site_output_start" && typeof message.attempt === "string") {
      attempt = message.attempt;
      baselineRoots = roots().length;
      baselineCopy = null;
      seenStops = stops();
      stopGone = false;
      copyGrew = false;
      bodyNode = null;
      bodyText = "";
      changedAt = Date.now();
      sequence++;
      clearCopy();
      if (notice) notice.style.display = "none";
      reply({ ok: true });
      return false;
    }
    return false;
  });
  const mount = () => {
    if (frame || !document.documentElement) return;
    nonce = crypto.randomUUID();
    frame = document.createElement("iframe");
    frame.title = "터주 안전 답";
    frame.style.cssText = "position:fixed;right:12px;top:12px;width:min(460px,80vw);height:35vh;border:2px solid #31629b;background:white;z-index:2147483647;display:none";
    frame.src = chrome.runtime.getURL("site_copy.html") + "?nonce=" + encodeURIComponent(nonce);
    frame.addEventListener("load", async () => {
      const ping = await chrome.runtime.sendMessage({ kind: "copy_ping", nonce }).catch(() => null);
      frameReady = ping?.ok === true;
      if (frameReady) chrome.runtime.sendMessage({ kind: "site_output_ready", nonce, build_id: BUILD, copy_ready: true }).catch(() => null);
    }, { once: true });
    document.documentElement.append(frame);
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.enabled) return;
    enabled = changes.enabled.newValue === true;
    if (enabled) { document.documentElement.removeAttribute("data-teoju-site-off"); mount(); }
    else { document.documentElement.setAttribute("data-teoju-site-off", ""); committed = false; attempt = null; sequence++; structureLogged = null; for (const turn of markedTurns) turn.removeAttribute("data-teoju-output-turn"); markedTurns.clear(); clearCopy(); frame?.remove(); frame = null; frameReady = false; notice?.remove(); notice = null; }
  });
  chrome.storage.local.get("enabled").then(state => {
    enabled = state.enabled === true;
    if (enabled) mount();
    else document.documentElement.setAttribute("data-teoju-site-off", "");
  });
  new MutationObserver(() => {
    if (displayed && (bodyNode !== currentBody() || bodyText !== bodyNode?.textContent)) { sequence++; clearCopy(); }
  }).observe(document, { childList: true, characterData: true, subtree: true });
  setInterval(scan, 100);
})();
