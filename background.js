// Ctrl Blocker background service worker: native helper bridge + one-shot per-document grants.
const HOST_NAME = 'com.ctrlblocker.helper';
let port = null;
let queue = Promise.resolve();
let stateVersion = 0;
let lastComputedState = null;
const CODE_TO_VK = {
  KeyW: 0x57, KeyA: 0x41, KeyS: 0x53, KeyD: 0x44,
  KeyQ: 0x51, KeyE: 0x45, KeyR: 0x52, KeyF: 0x46, KeyG: 0x47, KeyZ: 0x5a, KeyH: 0x48,
  Space: 0x20, Tab: 0x09, ArrowUp: 0x26, ArrowDown: 0x28, ArrowLeft: 0x25, ArrowRight: 0x27,
  Digit1: 0x31, Digit2: 0x32, Digit3: 0x33, Digit4: 0x34, Digit5: 0x35,
  Digit6: 0x36, Digit7: 0x37, Digit8: 0x38, Digit9: 0x39
};

async function pageKey(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') {
      // File origins serialize to "null". Bind the grant to this local path plus the top document ID.
      if (u.host || !/^\/[a-z]:\/.*\.html?$/i.test(u.pathname)) return null;
      if (!await chrome.extension.isAllowedFileSchemeAccess()) return null;
      return 'file://' + u.pathname;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch (_) {
    return null;
  }
}

function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

async function readSession() {
  return chrome.storage.session.get({ grants: {}, pending: {}, docs: {}, locks: {} });
}

async function getTopFrame(tabId) {
  try {
    const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
    return frame && frame.documentId ? frame : null;
  } catch (_) {
    return null;
  }
}

function mutateSession(mutator) {
  return enqueue(async () => {
    const s = await readSession();
    const result = await mutator(s);
    await chrome.storage.session.set({
      grants: s.grants || {},
      pending: s.pending || {},
      docs: s.docs || {},
      locks: s.locks || {}
    });
    return result;
  });
}

async function syncBadge(tabId) {
  try {
    const s = await readSession();
    const pending = !!s.pending[String(tabId)];
    await chrome.action.setBadgeText({ tabId, text: pending ? '?' : '' });
    if (pending) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563eb' });
  } catch (_) {}
}

async function deriveState(tab, session, enabled) {
  const tabId = tab ? tab.id : null;
  const k = tabId === null ? null : String(tabId);
  const origin = tab ? await pageKey(tab.url || '') : null;
  const docId = k ? session.docs[k] : null;
  const localHtml = !!tab && /^file:\/\/\/[a-z]:\/[^?#]*\.html?(?:[?#]|$)/i.test(tab.url || '');
  const grant = k ? session.grants[k] : null;
  const pending = k ? session.pending[k] : null;
  const lock = k ? session.locks[k] : null;
  const granted = !!(grant && origin && docId && grant.origin === origin && grant.documentId === docId);
  const requested = !!(pending && origin && docId && pending.origin === origin && pending.documentId === docId);
  const keyboardLocked = !!(lock && lock.locked && docId && lock.documentId === docId);
  return {
    enabled: enabled !== false,
    origin,
    tabId,
    granted,
    requested,
    fileAccessMissing: localHtml && !origin,
    keyboardLocked,
    // The native helper only takes browser-reserved hotkeys while the grant is active
    // and Keyboard Lock is not already handling the fullscreen page.
    siteActive: granted && enabled !== false && !keyboardLocked
  };
}

async function computeState() {
  const local = await chrome.storage.local.get({ enabled: true });
  const session = await readSession();
  let tab = null;
  try { [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); } catch (_) {}
  const state = await deriveState(tab, session, local.enabled);
  lastComputedState = state;
  return state;
}

function publishState() {
  // Every state snapshot is published from the same serial queue as mutations,
  // so an older snapshot cannot overwrite a newer revoke/disable/lock state.
  return enqueue(async () => {
    const state = await computeState();
    stateVersion = Math.max(Date.now(), stateVersion + 1);
    if (port) {
      try { port.postMessage({ type: 'setState', enabled: state.enabled, siteActive: state.siteActive, version: stateVersion }); } catch (_) {}
    }
    if (typeof state.tabId === 'number') {
      try {
        chrome.tabs.sendMessage(state.tabId, { type: 'ctrlBlockerGameMode', active: state.granted && state.enabled }, { frameId: 0 }).catch(() => {});
      } catch (_) {}
    }
  });
}

async function forwardBlockedKey(msg) {
  // Only the first keydown of a press is missing in the page; the browser delivers the real keyup itself.
  if (msg.down !== true || msg.repeat === true) return;
  let state = lastComputedState;
  if (!state) { try { state = await computeState(); } catch (_) { return; } }
  if (!state || !state.siteActive || typeof state.tabId !== 'number') return;
  try {
    chrome.tabs.sendMessage(state.tabId, {
      type: 'ctrlBlockerBlockedKey',
      vk: msg.vk,
      mods: msg.mods,
      down: true,
      time: typeof msg.time === 'number' ? msg.time : Date.now()
    }, { frameId: 0 }).catch(() => {});
  } catch (_) {}
}

let lastPopupAttempt = 0;
let requestPopupWindowId = null;
let requestPopupTargetTabId = null;

async function autoOpenRequestPopup(tabId) {
  const now = Date.now();
  if (now - lastPopupAttempt < 1200) return;
  lastPopupAttempt = now;
  const popupUrl = chrome.runtime.getURL('popup.html') + '?requestTabId=' + encodeURIComponent(String(tabId));
  let windowId = null;
  try { const tab = await chrome.tabs.get(tabId); windowId = tab ? tab.windowId : null; } catch (_) {}
  try {
    if (chrome.action && typeof chrome.action.openPopup === 'function') {
      try {
        if (typeof windowId === 'number') await chrome.action.openPopup({ windowId });
        else await chrome.action.openPopup();
        return;
      } catch (_) {}
    }
  } catch (_) {}
  // Fallback when openPopup needs a gesture: keep one extension window, but retarget it for each request.
  try {
    if (requestPopupWindowId !== null) {
      if (requestPopupTargetTabId !== tabId) {
        const [popupTab] = await chrome.tabs.query({ windowId: requestPopupWindowId, active: true });
        if (!popupTab) throw new Error('Request popup tab is unavailable');
        await chrome.tabs.update(popupTab.id, { url: popupUrl });
      }
      await chrome.windows.update(requestPopupWindowId, { focused: true });
      requestPopupTargetTabId = tabId;
      return;
    }
  } catch (_) {
    requestPopupWindowId = null;
    requestPopupTargetTabId = null;
  }
  try {
    const created = await chrome.windows.create({
      url: popupUrl,
      type: 'popup',
      width: 420,
      height: 620,
      focused: true
    });
    requestPopupWindowId = created && typeof created.id === 'number' ? created.id : null;
    requestPopupTargetTabId = requestPopupWindowId === null ? null : tabId;
  } catch (_) {}
}

function ensurePort() {
  if (port) return port;
  try {
    port = chrome.runtime.connectNative(HOST_NAME);
    port.onMessage.addListener((msg) => {
      if (msg && msg.type === 'blockedKey') { forwardBlockedKey(msg); return; }
      if (msg && msg.type === 'state' && typeof msg.enabled === 'boolean') {
        chrome.storage.local.set({ enabled: msg.enabled });
      }
    });
    port.onDisconnect.addListener(() => { port = null; });
    publishState();
  } catch (_) {
    port = null;
  }
  return port;
}

// Old versions kept a persistent allowlist on disk. Remove it; permissions are one-shot now.
chrome.storage.local.remove(['allowedOrigins', 'fullscreenLock']);

chrome.runtime.onStartup.addListener(() => { ensurePort(); });
chrome.runtime.onInstalled.addListener(() => { ensurePort(); });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ensureHelper') {
    ensurePort();
    publishState();
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === 'getModeState') {
    if (!sender.tab || sender.frameId !== 0) { sendResponse({ ok: false, active: false }); return false; }
    (async () => {
      try {
        const local = await chrome.storage.local.get({ enabled: true });
        const session = await readSession();
        const tab = await chrome.tabs.get(sender.tab.id);
        const state = await deriveState(tab, session, local.enabled);
        sendResponse({ ok: true, active: !!(state && state.granted && state.enabled) });
      } catch (_) { sendResponse({ ok: false, active: false }); }
    })();
    return true;
  }
  if (msg.type === 'pageKeyup') {
    if (!sender.tab || sender.frameId !== 0 || typeof msg.code !== 'string') return;
    const vk = CODE_TO_VK[msg.code];
    if (vk !== undefined && lastComputedState && lastComputedState.siteActive && port) {
      try { port.postMessage({ type: 'pageKeyup', vk }); } catch (_) {}
    }
    return;
  }
  if (msg.type === 'contentReady') {
    if (sender.tab && sender.frameId === 0 && port) {
      // Do not persist page URLs: helper.log must not become a browsing history.
      try { port.postMessage({ type: 'log', text: 'content ready v' + msg.version }); } catch (_) {}
    }
    return;
  }
  if (msg.type === 'pageCtrlUp') {
    if (sender.tab && sender.frameId === 0 && lastComputedState && lastComputedState.siteActive && port) {
      try { port.postMessage({ type: 'pageCtrlUp' }); } catch (_) {}
    }
    return;
  }
  if (msg.type === 'requestSite') {
    if (!sender.tab || sender.frameId !== 0 || !sender.documentId) { sendResponse({ ok: false }); return false; }
    const tabId = sender.tab.id;
    const senderDoc = sender.documentId;
    mutateSession(async (s) => {
      const origin = await pageKey(sender.url || sender.tab.url || '');
      if (!origin) return { ok: false };
      // The sender's documentId is only a claim; verify it against the browser's current top frame.
      const frame = await getTopFrame(tabId);
      if (!frame || frame.documentId !== senderDoc) return { ok: false };
      if (await pageKey(frame.url) !== origin) return { ok: false };
      const k = String(tabId);
      s.docs[k] = frame.documentId;
      // A new request always invalidates any older grant for this tab.
      delete s.grants[k];
      delete s.pending[k];
      s.pending[k] = { origin, documentId: frame.documentId, requestedAt: Date.now() };
      return { ok: true };
    }).then((result) => {
      if (result && result.ok) {
        syncBadge(tabId);
        publishState();
        autoOpenRequestPopup(tabId);
      }
      sendResponse(result);
    });
    return true;
  }
  if (msg.type === 'keyboardLockState') {
    if (!sender.tab || sender.frameId !== 0 || !sender.documentId) { sendResponse({ ok: false }); return false; }
    const tabId = sender.tab.id;
    const senderDoc = sender.documentId;
    mutateSession(async (s) => {
      const frame = await getTopFrame(tabId);
      if (!frame || frame.documentId !== senderDoc) return { ok: false };
      const k = String(tabId);
      if (msg.locked) s.locks[k] = { documentId: senderDoc, locked: true };
      else if (!s.locks[k] || s.locks[k].documentId === senderDoc) delete s.locks[k];
      return { ok: true };
    }).then((result) => {
      if (result && result.ok) publishState();
      sendResponse(result);
    });
    return true;
  }
  const fromExtensionPage = String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  if (msg.type === 'enableSite') {
    if (!fromExtensionPage || typeof msg.tabId !== 'number') { sendResponse({ ok: false }); return false; }
    const tabId = msg.tabId;
    const k = String(tabId);
    mutateSession(async (s) => {
      const frame = await getTopFrame(tabId);
      if (!frame) return { ok: false };
      let tab = null;
      try { tab = await chrome.tabs.get(tabId); } catch (_) { tab = null; }
      const origin = tab ? await pageKey(tab.url || '') : null;
      if (!origin || (await pageKey(frame.url) !== origin)) return { ok: false };
      s.docs[k] = frame.documentId;
      s.grants[k] = { origin, documentId: frame.documentId, grantedAt: Date.now() };
      delete s.pending[k];
      return { ok: true };
    }).then((result) => { syncBadge(tabId); publishState(); sendResponse(result); });
    return true;
  }
  if (msg.type === 'getStatus') {
    (async () => {
      const local = await chrome.storage.local.get({ enabled: true });
      const session = await readSession();
      let tab = null;
      if (typeof msg.tabId === 'number') {
        try { tab = await chrome.tabs.get(msg.tabId); } catch (_) { tab = null; }
      } else {
        try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch (_) {}
      }
      sendResponse({ ok: true, ...(await deriveState(tab, session, local.enabled)) });
    })();
    return true;
  }
  if (msg.type === 'approveSite' || msg.type === 'denySite' || msg.type === 'revokeSite') {
    if (!fromExtensionPage || typeof msg.tabId !== 'number') { sendResponse({ ok: false }); return false; }
    const tabId = msg.tabId;
    const k = String(tabId);
    if (msg.type === 'approveSite') {
      mutateSession(async (s) => {
        const pending = s.pending[k];
        if (!pending) return { ok: false };
        const frame = await getTopFrame(tabId);
        if (!frame || frame.documentId !== pending.documentId) return { ok: false };
        if (await pageKey(frame.url) !== pending.origin) return { ok: false };
        s.docs[k] = frame.documentId;
        s.grants[k] = { origin: pending.origin, documentId: frame.documentId, grantedAt: Date.now() };
        delete s.pending[k];
        return { ok: true };
      }).then((result) => { syncBadge(tabId); publishState(); sendResponse(result); });
    } else {
      mutateSession((s) => {
        delete s.pending[k];
        delete s.grants[k];
        return { ok: true };
      }).then((result) => { syncBadge(tabId); publishState(); sendResponse(result); });
    }
    return true;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) publishState();
});
chrome.tabs.onActivated.addListener(() => { publishState(); });
chrome.tabs.onRemoved.addListener((tabId) => {
  mutateSession((s) => {
    const k = String(tabId);
    delete s.grants[k];
    delete s.pending[k];
    delete s.docs[k];
    delete s.locks[k];
  });
});
chrome.windows.onFocusChanged.addListener(() => { publishState(); });
chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  mutateSession((s) => {
    const k = String(details.tabId);
    const newDoc = details.documentId;
    if (s.grants[k] && s.grants[k].documentId !== newDoc) delete s.grants[k];
    if (s.pending[k] && s.pending[k].documentId !== newDoc) delete s.pending[k];
    if (s.locks[k] && s.locks[k].documentId !== newDoc) delete s.locks[k];
    s.docs[k] = newDoc;
  }).then(() => { syncBadge(details.tabId); publishState(); });
});

ensurePort();
