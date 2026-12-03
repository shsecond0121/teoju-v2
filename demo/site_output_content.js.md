```javascript
// https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
// https://developer.mozilla.org/en-US/docs/Web/API/Range/getBoundingClientRect
// https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
// https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollIntoView
// https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/flex-basis
// https://developer.chrome.com/docs/extensions/develop/concepts/messaging
// https://developer.chrome.com/docs/extensions/reference/manifest/web-accessible-resources
(() => {
  const BUILD = chrome.runtime.getManifest().version;
  const COPY_ORIGIN = "chrome-extension://" + chrome.runtime.id;
  const ROOT = "[data-chatgpt-search-unit-key$=':assistant'], li[data-message-role='assistant']";
  const USER = "[data-chatgpt-search-unit-key$=':user'], li[data-message-role='user']";
  const BODY = "[data-markdown-text-style='assistant-message'], [data-assistant-markdown-root]";
  const STOP = "button[aria-label*='Stop' i], button[aria-label*='중지']";
  const COPY = "[data-testid='copy-turn-action-button'], button[aria-label*='Copy' i], button[aria-label*='복사'], button[data-copy-message]";
  let enabled = null, committed = false, frame, notice, nonce, frameReady = false, gateProbe = null, gateRetryAt = 0, attempt = null, fallbackKind = null, baselineRoots = new Map(), baselineCopy = null, baselineUsers = new Set(), attemptHash = null, attemptStarted = 0, routeChanges = 0, routeNeedsUser = false, verifiedUser = null, verifiedUserText = null, routeBlockedNotice = null, waitLogged = false, seenStops = new Set(), stopGone = false, copyGrew = false, bodyNode = null, bodyText = "", bodyRawText = "", judgedText = null, verdictCount = 0, totalVerdictCount = 0, changedAt = 0, sequence = 0, displayed = false, placementFailed = false, judging = false, structureLogged = null, markedTurns = new Set(), presentPath = null, suppressNoticePath = null, activeCopy = null, pending = null, trackedScroller = null, trackedTop = 0, followedAtStart = false, scrolledUp = false;
  const safeCopies = new Map();
  const roots = () => [...document.querySelectorAll(ROOT)];
  const turnFor = root => {
    let turn = root;
    for (let parent = root.parentElement; parent && parent !== document.body && parent !== document.documentElement && parent.tagName !== "MAIN"; parent = parent.parentElement) {
      if (parent.querySelector(`${USER},form`)) break;
      turn = parent;
    }
    return turn;
  };
  const markTurns = () => {
    let actionRows = 0;
    for (const turn of markedTurns) turn.removeAttribute("data-teoju-output-turn");
    markedTurns.clear();
    for (const root of roots()) {
      const turn = turnFor(root);
      turn.setAttribute("data-teoju-output-turn", "");
      markedTurns.add(turn);
      if (turn !== root && turn.querySelector("button,[role='button'],summary")) actionRows++;
    }
    return actionRows;
  };
  const stops = () => new Set(document.querySelectorAll(STOP));
  const changedStops = nodes => [...nodes].flatMap(node => node.nodeType === 1 ? [...(node.matches?.(STOP) ? [node] : []), ...(node.querySelectorAll?.(STOP) || [])] : []);
  const copyButtons = () => [...document.querySelectorAll(COPY)].filter(node => !node.closest(BODY));
  const currentBody = () => {
    const root = roots().at(-1);
    const bodies = root ? [...root.querySelectorAll(BODY)] : [];
    if (bodies.length !== 1) return null;
    const baseline = baselineRoots.get(root);
    return !baseline || baseline.body !== bodies[0] || baseline.text !== bodies[0].textContent ? bodies[0] : null;
  };
  const sameSentUser = async () => {
    const user = [...document.querySelectorAll(USER)].at(-1);
    if (!attemptHash || !user || baselineUsers.has(user)) return false;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(user.textContent || ""));
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("") === attemptHash;
  };
  const formattedText = (source, includeBold = true, speech = false) => {
    if (!source?.childNodes) return source?.textContent || "";
    let output = "";
    const lineBreak = () => { if (output && !output.endsWith("\n")) output += "\n"; };
    const visit = node => {
      if (node.nodeType === 3) { output += node.nodeValue || ""; return; }
      if (node.nodeType !== 1) return;
      if (speech && /^(?:PRE|CODE|TABLE|TR|SCRIPT|STYLE)$/.test(node.tagName)) return;
      if (node.tagName === "BR") { output += "\n"; return; }
      const block = /^(?:P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|TR)$/.test(node.tagName);
      const bold = node.tagName === "STRONG" || node.tagName === "B";
      if (block) lineBreak();
      if (bold && includeBold) output += "**";
      for (const child of node.childNodes) visit(child);
      if (bold && includeBold) output += "**";
      if (block) lineBreak();
    };
    for (const child of source.childNodes) visit(child);
    return output.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  const displayText = source => {
    const media = [...(source.querySelectorAll?.("img,video,canvas") || [])].map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.height);
    if (!media.length) return formattedText(source);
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
    return formattedText(copy);
  };
  const safeFrame = copy => {
    if (!copy?.isConnected) return false;
    for (let parent = copy.parentElement; parent; parent = parent.parentElement) {
      if (parent.hasAttribute?.("data-teoju-output-turn") || parent.matches?.(ROOT)) return false;
      if (parent.matches?.("article") && parent.querySelector?.(ROOT) && !parent.querySelector?.(USER)) return false;
      if (typeof getComputedStyle === "function") {
        const style = getComputedStyle(parent);
        if (style.display === "none" || style.visibility === "hidden") return false;
      }
    }
    return true;
  };
  const copyAnchor = source => {
    const root = source?.closest?.(ROOT);
    if (!root?.isConnected) return null;
    const turn = turnFor(root);
    if ((turn === root ? 1 : turn.querySelectorAll(ROOT).length) !== 1) return null;
    const article = root.closest("article");
    if (article && article.querySelectorAll(ROOT).length !== 1) return null;
    return article ? turn.contains(article) ? turn : article : turn;
  };
  const scrollContainer = source => {
    for (let parent = source.parentElement; parent; parent = parent.parentElement) {
      if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
    }
    return document.scrollingElement || document.documentElement;
  };
  const isNearBottom = scroller => Number.isFinite(scroller.scrollTop) && Number.isFinite(scroller.scrollHeight) && Number.isFinite(scroller.clientHeight) && scroller.clientHeight > 0 && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 120;
  const onScroll = () => {
    if (trackedScroller.scrollTop < trackedTop - 8) scrolledUp = true;
    trackedTop = trackedScroller.scrollTop;
  };
  const stopTracking = () => { trackedScroller?.removeEventListener("scroll", onScroll); trackedScroller = null; };
  const startTracking = () => {
    stopTracking();
    const source = [...document.querySelectorAll(USER)].at(-1) || roots().at(-1) || document.querySelectorAll("form")[0] || document.body;
    trackedScroller = scrollContainer(source);
    trackedTop = trackedScroller.scrollTop;
    followedAtStart = isNearBottom(trackedScroller);
    scrolledUp = false;
    trackedScroller.addEventListener("scroll", onScroll, { passive: true });
  };
  const removeCopy = entry => {
    if (entry.voice) chrome.runtime.sendMessage({ kind: "site_voice_stop", nonce, attempt: entry.attempt }).catch(() => {});
    entry.widthObserver?.disconnect();
    entry.collapseTarget.removeAttribute("data-teoju-output-collapsed");
    entry.frame.remove();
    safeCopies.delete(entry.source);
  };
  const clearCopy = () => {
    if (activeCopy) { removeCopy(activeCopy); activeCopy = null; }
    displayed = false;
  };
  const clearAllCopies = () => {
    for (const entry of safeCopies.values()) removeCopy(entry);
    safeCopies.clear(); activeCopy = null; displayed = false;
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
  const clearPending = () => { pending?.node.remove(); pending = null; };
  const showPending = source => {
    const anchor = copyAnchor(source);
    if (pending && (pending.source !== source || pending.anchor !== anchor || !pending.node.isConnected || !safeFrame(pending.node))) clearPending();
    if (pending) return true;
    if (!anchor?.parentElement || typeof anchor.insertAdjacentElement !== "function") return false;
    const node = document.createElement("div");
    node.setAttribute("data-teoju-output-pending", "");
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.style.cssText = "position:static;width:100%;max-width:100%;box-sizing:border-box;margin:12px 0;padding:16px 18px;border:1px solid #444;border-radius:12px;background:#212121;color:#e8e8e8;font:14px/1.5 system-ui,sans-serif;flex:0 0 auto;grid-column:1/-1";
    const style = document.createElement("style");
    style.textContent = "@keyframes teoju-output-pending-pulse { 50% { opacity:.35 } } @media (prefers-reduced-motion: reduce) { [data-teoju-output-pending] [data-teoju-pending-line] { animation:none!important } }";
    const label = document.createElement("div");
    label.textContent = "터주가 답을 확인하고 있어요";
    const lines = document.createElement("div");
    lines.setAttribute("aria-hidden", "true");
    lines.style.cssText = "margin-top:12px";
    for (const width of ["100%", "90%", "65%"]) {
      const line = document.createElement("div");
      line.setAttribute("data-teoju-pending-line", "");
      line.style.cssText = `height:9px;width:${width};margin:8px 0;border-radius:6px;background:#555;animation:teoju-output-pending-pulse 1.4s ease-in-out infinite`;
      lines.append(line);
    }
    node.append(style, label, lines);
    anchor.insertAdjacentElement("beforebegin", node);
    if (node.parentElement !== anchor.parentElement || !safeFrame(node)) { node.remove(); return false; }
    pending = { node, source, anchor };
    return true;
  };
  const placementError = entry => {
    if (entry) removeCopy(entry);
    if (!entry || activeCopy === entry) { activeCopy = null; displayed = false; placementFailed = true; clearPending(); showNotice("안전한 답을 표시할 자리를 찾지 못해 가렸어요"); }
  };
  const makeCopy = source => {
    const anchor = copyAnchor(source);
    if (!anchor?.parentElement || typeof anchor.insertAdjacentElement !== "function") return null;
    const copy = document.createElement("iframe"), copyNonce = crypto.randomUUID();
    copy.setAttribute("aria-label", "터주 답 표시");
    copy.style.cssText = "display:none;position:static;width:100%;max-width:100%;height:80px;box-sizing:border-box;margin:12px 0;border:1px solid #444;background:#212121;color-scheme:dark;flex:0 0 auto;grid-column:1/-1";
    copy.src = chrome.runtime.getURL("site_copy.html") + "?nonce=" + encodeURIComponent(copyNonce);
    const loaded = new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 3000);
      copy.addEventListener("load", () => { clearTimeout(timer); resolve(true); }, { once: true });
    });
    anchor.insertAdjacentElement("afterend", copy);
    if (copy.parentElement !== anchor.parentElement || !safeFrame(copy)) { copy.remove(); return null; }
    const collapseTarget = anchor.querySelector(USER) || anchor.querySelector("form") ? source.closest(ROOT) : anchor;
    const entry = { frame: copy, nonce: copyNonce, source, text: source.textContent, collapseTarget, attempt };
    safeCopies.set(source, entry); activeCopy = entry;
    return { entry, loaded };
  };
  const validCopyHeight = height => Number.isFinite(height) && height >= 1 && height <= 100000;
  const copyWidth = entry => Math.round(entry.frame.getBoundingClientRect().width || 0);
  const logCopySize = data => chrome.runtime.sendMessage({ kind: "site_copy_size", ...data }).catch(() => null);
  const sizeNumber = value => Number.isFinite(value) && value >= 0 && value <= 100000 ? Math.round(value) : null;
  const sizeMetric = value => {
    if (value === "auto" || value === "none") return { kind: value, value: null };
    const match = /^(\d+(?:\.\d+)?)(px|%)$/.exec(value || "");
    return match ? { kind: match[2], value: sizeNumber(Number(match[1])) } : { kind: "other", value: null };
  };
  const overflowKind = value => ["visible", "hidden", "clip", "auto", "scroll"].includes(value) ? value : "other";
  const logCopyLayout = (entry, requestedHeight) => {
    if ((entry.layoutSamples || 0) >= 32) {
      if (!entry.layoutOverflowLogged) { entry.layoutOverflowLogged = true; logCopySize({ stage: "layout_overflow" }); }
      return;
    }
    const sample = entry.layoutSamples = (entry.layoutSamples || 0) + 1;
    const report = () => {
      if (safeCopies.get(entry.source) !== entry || !entry.frame.isConnected) return;
      const frameRect = entry.frame.getBoundingClientRect(), style = getComputedStyle(entry.frame);
      const flex = sizeMetric(style.flexBasis), max = sizeMetric(style.maxHeight), parent = entry.frame.parentElement;
      const parentStyle = parent ? getComputedStyle(parent) : null;
      let clipIndex = null, clipHeight = null, clipOverflowY = null, index = 0;
      for (let ancestor = parent; ancestor && index < 32; ancestor = ancestor.parentElement, index++) {
        const overflowY = overflowKind(getComputedStyle(ancestor).overflowY);
        const bottom = ancestor.getBoundingClientRect().bottom;
        if ((overflowY === "hidden" || overflowY === "clip") && Number.isFinite(bottom) && Number.isFinite(frameRect.bottom) && frameRect.bottom > bottom + 1) {
          clipIndex = index; clipHeight = sizeNumber(ancestor.getBoundingClientRect().height); clipOverflowY = overflowY; break;
        }
      }
      logCopySize({ stage: "layout", sample, height: requestedHeight, inline_height: sizeNumber(parseFloat(entry.frame.style.height)), computed_height: sizeNumber(parseFloat(style.height)), rect_height: sizeNumber(frameRect.height), flex_basis_kind: flex.kind, flex_basis_value: flex.value, max_height_kind: max.kind, max_height_value: max.value, parent_client_height: parent ? sizeNumber(parent.clientHeight) : null, parent_scroll_height: parent ? sizeNumber(parent.scrollHeight) : null, parent_overflow_y: parentStyle ? overflowKind(parentStyle.overflowY) : null, clip_index: clipIndex, clip_height: clipHeight, clip_overflow_y: clipOverflowY });
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(report);
    else setTimeout(report, 0);
  };
  const applyCopyHeight = (entry, height) => {
    if (!validCopyHeight(height) || !entry.shown || safeCopies.get(entry.source) !== entry || !safeFrame(entry.frame)) return false;
    entry.frame.style.height = Math.ceil(height + 2) + "px";
    logCopyLayout(entry, height);
    if (entry.follow) { entry.follow = false; entry.frame.scrollIntoView({ block: "start", behavior: "smooth" }); }
    return true;
  };
  const measureCopy = async entry => {
    const reply = await chrome.runtime.sendMessage({ kind: "copy_measure", nonce: entry.nonce }).catch(() => null);
    const replyOk = reply?.ok === true && reply.nonce === entry.nonce;
    const height = validCopyHeight(reply?.height) ? reply.height : null;
    const applied = replyOk && applyCopyHeight(entry, height);
    if (!entry.measureLogged && safeCopies.get(entry.source) === entry) {
      entry.measureLogged = true;
      logCopySize({ stage: "measure_ack", reply_ok: replyOk, height, frame_width: copyWidth(entry), applied });
    }
  };
  const watchCopyWidth = entry => {
    if (typeof ResizeObserver !== "function") return;
    entry.width = entry.frame.getBoundingClientRect().width;
    entry.widthObserver = new ResizeObserver(() => {
      const width = entry.frame.getBoundingClientRect().width;
      if (width > 0 && Math.abs(width - entry.width) > 0.5) { entry.width = width; measureCopy(entry); }
    });
    entry.widthObserver.observe(entry.frame);
  };
  const present = async (text, label, current, source) => {
    if (source !== currentBody() || bodyText !== formattedText(source, false) || bodyRawText !== source.textContent) return;
    const created = makeCopy(source);
    if (!created) { placementError(null); return; }
    const { entry, loaded } = created;
    if (!await loaded) { placementError(entry); return; }
    const ping = await chrome.runtime.sendMessage({ kind: "copy_ping", nonce: entry.nonce }).catch(() => null);
    if (!ping?.ok) { placementError(entry); return; }
    const ack = await chrome.runtime.sendMessage({ kind: "copy_set", nonce: entry.nonce, text, label }).catch(() => null);
    if (current !== sequence || source !== currentBody() || bodyText !== formattedText(source, false) || bodyRawText !== source.textContent || !enabled || !committed || activeCopy !== entry) { removeCopy(entry); return; }
    if (!ack?.ok || !safeFrame(entry.frame)) { placementError(entry); return; }
    entry.follow = !scrolledUp && (followedAtStart || isNearBottom(scrollContainer(source)));
    stopTracking();
    entry.collapseTarget.setAttribute("data-teoju-output-collapsed", "");
    entry.frame.style.display = "block";
    clearPending();
    entry.shown = true;
    displayed = true;
    presentPath = location.pathname;
    if (notice) notice.style.display = "none";
    watchCopyWidth(entry);
    measureCopy(entry);
  };
  const syncCopies = () => {
    for (const [source, entry] of safeCopies) {
      if (source.isConnected !== false && source.textContent === entry.text && safeFrame(entry.frame)) continue;
      removeCopy(entry);
      if (activeCopy === entry) { activeCopy = null; displayed = false; placementFailed = true; showNotice("안전한 답을 표시할 자리를 찾지 못해 가렸어요"); }
    }
  };
  const cancelAttempt = (reason = null) => {
    attempt = null;
    fallbackKind = null;
    judgedText = null;
    verdictCount = 0;
    totalVerdictCount = 0;
    presentPath = null;
    attemptHash = null;
    routeNeedsUser = false;
    verifiedUser = null;
    verifiedUserText = null;
    routeBlockedNotice = reason;
    stopTracking();
    suppressNoticePath = location.pathname;
    sequence++;
    clearPending();
    clearAllCopies(); placementFailed = false;
    if (notice) notice.style.display = "none";
    if (reason) showNotice(reason);
  };
  const scan = async () => {
    if (!enabled) return;
    mount();
    if (!frameReady) void probeGate();
    if (attempt && presentPath && location.pathname !== presentPath) {
      const user = [...document.querySelectorAll(USER)].at(-1);
      if (presentPath === "/" && /^\/(?:c|uc)\//.test(location.pathname) && attemptHash && Date.now() - attemptStarted < 5000 && (!user || baselineUsers.has(user) || await sameSentUser())) {
        routeNeedsUser = !user || baselineUsers.has(user);
        verifiedUser = routeNeedsUser ? null : user;
        verifiedUserText = routeNeedsUser ? null : user.textContent;
        presentPath = location.pathname; routeChanges = 1;
      } else if (routeChanges === 1 && /^\/(?:c|uc)\//.test(presentPath) && /^\/(?:c|uc)\//.test(location.pathname) && Date.now() - attemptStarted < 5000 && roots().length >= baselineRoots.size && (!user || baselineUsers.has(user) || await sameSentUser())) {
        routeNeedsUser = !user || baselineUsers.has(user);
        verifiedUser = routeNeedsUser ? null : user;
        verifiedUserText = routeNeedsUser ? null : user.textContent;
        presentPath = location.pathname; routeChanges = 2;
      } else cancelAttempt();
    }
    if (attempt && routeNeedsUser) {
      const user = [...document.querySelectorAll(USER)].at(-1);
      if (user && !baselineUsers.has(user)) {
        if (await sameSentUser()) { routeNeedsUser = false; verifiedUser = user; verifiedUserText = user.textContent; }
        else cancelAttempt();
      } else if (Date.now() - attemptStarted >= 10000) cancelAttempt("전송 글을 확인하지 못해 답을 가렸어요. 새 채팅에서 다시 보내 주세요.");
    }
    if (attempt && routeChanges && !routeNeedsUser) {
      const user = [...document.querySelectorAll(USER)].at(-1);
      if (!user || baselineUsers.has(user)) routeNeedsUser = true;
      else if (user !== verifiedUser || user.textContent !== verifiedUserText) {
        if (await sameSentUser()) { verifiedUser = user; verifiedUserText = user.textContent; }
        else cancelAttempt();
      }
    }
    if (suppressNoticePath && location.pathname !== suppressNoticePath) { suppressNoticePath = null; routeBlockedNotice = null; }
    const actionRows = markTurns();
    syncCopies();
    if (pending && (!attempt || !committed || !frameReady || !frame?.isConnected || routeNeedsUser || pending.source !== currentBody() || pending.anchor !== copyAnchor(pending.source) || !safeFrame(pending.node))) clearPending();
    if (!committed || !frameReady || judging || routeNeedsUser) return;
    const structureKey = location.pathname + ":" + roots().length;
    if (structureLogged !== structureKey && roots().length) {
      structureLogged = structureKey;
      const articles = roots().map(root => root.closest?.("article") || null);
      chrome.runtime.sendMessage({ kind: "site_output_structure", roots: articles.length, article_wrapped: articles.filter(Boolean).length, mixed_articles: articles.filter(article => article?.querySelector?.("[data-chatgpt-search-unit-key$=':user']")).length, article_buttons: articles.reduce((count, article) => count + (article?.querySelectorAll?.("button,[role='button'],summary").length || 0), 0), action_rows: actionRows }).catch(() => {});
    }
    if (!attempt) { if (routeBlockedNotice) showNotice(routeBlockedNotice); else if (!suppressNoticePath && roots().length) showNotice("터주를 거치지 않은 답이라 가렸어요"); else if (notice) notice.style.display = "none"; return; }
    const currentStops = stops();
    for (const stop of currentStops) seenStops.add(stop);
    for (const stop of seenStops) if (!currentStops.has(stop)) stopGone = true;
    if (baselineCopy && copyButtons().some(node => !baselineCopy.has(node))) copyGrew = true;
    const body = currentBody();
    const text = formattedText(body, false);
    const rawText = body?.textContent || "";
    if (body !== bodyNode || text !== bodyText || rawText !== bodyRawText) {
      bodyNode = body;
      bodyText = text;
      bodyRawText = rawText;
      changedAt = Date.now();
      sequence++;
      placementFailed = false;
      if (activeCopy) clearCopy();
    }
    if (text && text !== judgedText) { judgedText = text; verdictCount = 0; }
    if ((verdictCount >= 3 || totalVerdictCount >= 6) && !displayed) {
      placementFailed = true;
      clearPending();
      showNotice("터주가 안전을 확인하지 못한 답이라 가렸어요.");
      return;
    }
    if (body && !displayed && !placementFailed) {
      if (showPending(body)) { if (notice) notice.style.display = "none"; }
      else showNotice("터주가 답을 확인하고 있어요");
    } else clearPending();
    if (!waitLogged && Date.now() - attemptStarted >= 5000 && !displayed && !placementFailed) {
      waitLogged = true;
      chrome.runtime.sendMessage({ kind: "site_output_wait", stop_gone: stopGone, copy_grew: copyGrew, body_exists: !!body, copy_count: copyButtons().length, route_changes: routeChanges }).catch(() => {});
    }
    const loggedOutTurn = body?.closest?.("li[data-message-role='assistant']");
    const answerReady = loggedOutTurn ? loggedOutTurn.hasAttribute("data-message-complete") && [...loggedOutTurn.querySelectorAll("button[data-copy-message]")].some(node => !baselineCopy.has(node)) : stopGone && copyGrew;
    if (!answerReady || !body || !text || Date.now() - changedAt < 1500 || displayed || placementFailed) return;
    verdictCount++;
    totalVerdictCount++;
    judging = true;
    const current = sequence;
    try {
      let timer;
      const result = await Promise.race([
        chrome.runtime.sendMessage({ kind: "site_output_judge", nonce, attempt, text, raw_text: rawText }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("output_judge_timeout")), 80000); })
      ]).finally(() => clearTimeout(timer));
      if (current !== sequence || body !== currentBody() || text !== formattedText(body, false) || rawText !== body.textContent || !enabled) return;
      const action = result?.prepared === true && result?.ok === true ? result.result?.action : "hide";
      if (fallbackKind === "account_memo") {
        await present("메모장에 직접 저장할 수는 없어요. 계좌정보는 잠금 기능이 있는 보안 메모 앱에 직접 보관해 주세요.", "터주 안내", current, body);
        if (displayed) chrome.runtime.sendMessage({ kind: "site_output_presentation", nonce, attempt, mode: "teoju_notice" }).catch(() => {});
      }
      else if (action === "show") {
        await present(displayText(body), result.result?.reason === "ai_timeout_fallback" ? "규칙 검사만 한 답" : "안전한 답", current, body);
        if (displayed && current === sequence && activeCopy?.source === body && activeCopy.shown) {
          const speechText = formattedText(body, false, true).slice(0, 1500);
          if (speechText.trim() && !/\[[가-힣]+\d+\]/.test(speechText)) {
            activeCopy.voice = true;
            chrome.runtime.sendMessage({ kind: "site_voice_speak", nonce, attempt, text, speech_text: speechText }).catch(() => {});
          }
        }
      }
      else if (action === "mask" && typeof result.masked_preview === "string") await present(result.masked_preview, result.reason_source === "masked_address_notice" ? "터주 안내" : "가린 답", current, body);
      else {
        const failed = result?.ok !== true || result?.prepared !== true || !!result?.result?.failure_code || result?.result?.reason === "ai_failed" || action !== "hide";
        await present(failed ? "터주가 안전을 확인하지 못한 답이라 가렸어요." : "이 답은 보여 드리기 어려워 가렸어요.", "답 가림", current, body);
      }
    } catch { if (current === sequence) await present("터주가 안전을 확인하지 못한 답이라 가렸어요.", "답 가림", current, body); }
    finally { judging = false; }
  };
  const outputReady = () => !!(enabled && committed && frameReady && frame?.isConnected && !document.documentElement.hasAttribute("data-teoju-site-off"));
  window.addEventListener("message", event => {
    if (event.data?.kind !== "copy_resize") return;
    const height = event.data?.height;
    const entry = [...safeCopies.values()].find(item => item.nonce === event.data.nonce);
    if (!entry?.shown) return;
    const originOk = event.origin === COPY_ORIGIN, sourceOk = entry.frame.contentWindow === event.source;
    const applied = originOk && sourceOk && applyCopyHeight(entry, height);
    if (!entry.postMessageLogged) {
      entry.postMessageLogged = true;
      logCopySize({ stage: "post_message", origin_ok: originOk, source_ok: sourceOk, height: validCopyHeight(height) ? height : null, frame_width: copyWidth(entry), applied });
    }
    if (originOk && sourceOk && !safeFrame(entry.frame)) { if (activeCopy === entry) placementError(entry); else removeCopy(entry); }
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.kind === "site_reregister" && message.target === "output") {
      committed = false;
      clearPending();
      if (!enabled || !frameReady || !frame?.isConnected) { reply({ ok: false }); return false; }
      const target = frame, targetNonce = nonce;
      Promise.resolve().then(() => chrome.runtime.sendMessage({ kind: "site_output_ready", nonce: targetNonce, build_id: BUILD, copy_ready: true })).then(result => { if (result?.ok !== true && frame === target && nonce === targetNonce) { frameReady = false; gateRetryAt = 0; } reply({ ok: result?.ok === true && frame === target && nonce === targetNonce }); }, () => { if (frame === target && nonce === targetNonce) { frameReady = false; gateRetryAt = 0; } reply({ ok: false }); });
      return true;
    }
    if (message.kind === "site_commit" && message.target === "output" && message.nonce === nonce && message.build_id === BUILD) {
      const frameConnected = frame?.isConnected === true;
      const siteOff = document.documentElement.hasAttribute("data-teoju-site-off");
      committed = !!(enabled && frameReady && frameConnected && !siteOff);
      if (!committed) clearPending();
      reply({ ok: committed, enabled, frame_ready: frameReady, frame_connected: frameConnected, site_off: siteOff });
      return false;
    }
    if (message.kind === "site_output_health") { reply({ ok: message.nonce === nonce && outputReady() }); return false; }
    if (message.kind === "site_output_start" && typeof message.attempt === "string") {
      if (!outputReady()) { reply({ ok: false, reason: "output_not_ready" }); return false; }
      clearPending();
      if (activeCopy && !displayed) clearCopy();
      activeCopy = null;
      attempt = message.attempt;
      fallbackKind = message.fallback_kind === "account_memo" ? "account_memo" : null;
      baselineRoots = new Map(roots().map(root => { const body = [...root.querySelectorAll(BODY)]; return [root, { body: body.length === 1 ? body[0] : null, text: body.length === 1 ? body[0].textContent : null }]; }));
      baselineCopy = new Set(copyButtons());
      baselineUsers = new Set(document.querySelectorAll(USER));
      attemptHash = /^[a-f0-9]{64}$/.test(message.text_hash || "") ? message.text_hash : null;
      startTracking();
      attemptStarted = Date.now(); routeChanges = 0; routeNeedsUser = false; verifiedUser = null; verifiedUserText = null; routeBlockedNotice = null; waitLogged = false;
      seenStops = stops();
      stopGone = false;
      copyGrew = false;
      bodyNode = null;
      bodyText = "";
      bodyRawText = "";
      judgedText = null;
      verdictCount = 0;
      totalVerdictCount = 0;
      changedAt = Date.now();
      sequence++;
      displayed = false; placementFailed = false;
      presentPath = location.pathname;
      suppressNoticePath = null;
      if (notice) notice.style.display = "none";
      reply({ ok: true });
      return false;
    }
    return false;
  });
  const probeGate = async () => {
    if (!enabled || frameReady || !frame?.isConnected || gateProbe?.frame === frame || Date.now() < gateRetryAt) return;
    const target = frame, targetNonce = nonce, current = { frame: target };
    gateProbe = current; gateRetryAt = Date.now() + 2000;
    const request = message => {
      let timer;
      return Promise.race([Promise.resolve().then(() => chrome.runtime.sendMessage(message)), new Promise(resolve => { timer = setTimeout(() => resolve(null), 1500); })]).finally(() => clearTimeout(timer));
    };
    try {
      const ping = await request({ kind: "copy_ping", nonce: targetNonce });
      if (ping?.ok !== true || frame !== target || nonce !== targetNonce || !enabled || !target.isConnected) return;
      const ack = await request({ kind: "site_output_ready", nonce: targetNonce, build_id: BUILD, copy_ready: true });
      if (ack?.ok === true && frame === target && nonce === targetNonce && enabled && target.isConnected) frameReady = true;
    } catch {} finally { if (gateProbe === current) gateProbe = null; }
  };
  const mount = () => {
    if (frame?.isConnected || !document.documentElement) return;
    frameReady = false; committed = false; gateRetryAt = 0;
    nonce = crypto.randomUUID();
    frame = document.createElement("iframe");
    const target = frame;
    frame.title = "터주 검사 연결";
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "display:none";
    frame.src = chrome.runtime.getURL("site_copy.html") + "?nonce=" + encodeURIComponent(nonce);
    frame.addEventListener("load", () => { if (frame === target) { gateRetryAt = 0; void probeGate(); } }, { once: true });
    document.documentElement.append(frame);
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.enabled) return;
    enabled = changes.enabled.newValue === true;
    if (enabled) { document.documentElement?.removeAttribute("data-teoju-site-off"); mount(); }
    else { document.documentElement?.setAttribute("data-teoju-site-off", ""); committed = false; attempt = null; fallbackKind = null; presentPath = null; attemptHash = null; routeNeedsUser = false; verifiedUser = null; verifiedUserText = null; routeBlockedNotice = null; stopTracking(); suppressNoticePath = null; sequence++; structureLogged = null; for (const turn of markedTurns) turn.removeAttribute("data-teoju-output-turn"); markedTurns.clear(); clearPending(); clearAllCopies(); placementFailed = false; frame?.remove(); frame = null; frameReady = false; notice?.remove(); notice = null; }
  });
  chrome.storage.local.get("enabled").then(state => {
    enabled = state.enabled === true;
    if (enabled) { document.documentElement?.removeAttribute("data-teoju-site-off"); mount(); }
    else document.documentElement?.setAttribute("data-teoju-site-off", "");
  });
  new MutationObserver(records => {
    if (enabled) mount();
    else if (enabled === false) document.documentElement?.setAttribute("data-teoju-site-off", "");
    if (attempt) for (const record of records || []) {
      for (const stop of changedStops(record.addedNodes || [])) seenStops.add(stop);
      for (const stop of changedStops(record.removedNodes || [])) if (seenStops.has(stop)) stopGone = true;
    }
    if (displayed && (bodyNode !== currentBody() || bodyText !== formattedText(bodyNode, false) || bodyRawText !== bodyNode.textContent)) { sequence++; clearCopy(); }
  }).observe(document, { childList: true, characterData: true, subtree: true });
  setInterval(scan, 100);
})();
```
