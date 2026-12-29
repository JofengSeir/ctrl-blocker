// Ctrl Blocker content script.
// Runs at document_start in every frame, but does nothing until this document is granted game mode.
(() => {
  'use strict';
  if (location.protocol === 'file:' && (location.host || !/^\/[a-z]:\/.*\.html?$/i.test(location.pathname))) return;

  let enabled = true;
  let gameActive = false;
  let keyboardLocked = false;
  let keyboardLockGeneration = 0;

  // Only conventional gameplay keys are blocked while game mode is active.
  // Ctrl+C/V/F5, Ctrl+T/N, Ctrl+Shift+... (non-game keys) stay normal browser shortcuts.
  const GAME_KEY_CODES = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyG', 'KeyZ', 'KeyH',
    'Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'
  ]);
  const GAME_KEY_CODES_ARRAY = Array.from(GAME_KEY_CODES);

  function shouldBlockKey(event) {
    if (!enabled || !gameActive || !event.ctrlKey) return false;
    if (event.altKey || event.metaKey) return false;
    if (!GAME_KEY_CODES.has(event.code)) return false;
    if (typeof event.getModifierState === 'function' && event.getModifierState('AltGraph')) return false;
    return true;
  }

  function blockKey(event) {
    if (!shouldBlockKey(event)) return;
    // Only prevent the browser default. The page still receives the event.
    event.preventDefault();
  }

  function blockCtrlPointer(event) {
    if (!enabled || !gameActive || !event.ctrlKey) return;
    event.preventDefault();
  }

  const captureOptions = { capture: true, passive: false };
  window.addEventListener('keydown', blockKey, captureOptions);
  window.addEventListener('keypress', blockKey, captureOptions);
  window.addEventListener('keyup', blockKey, captureOptions);
  window.addEventListener('wheel', blockCtrlPointer, captureOptions);
  window.addEventListener('pointerdown', blockCtrlPointer, captureOptions);
  window.addEventListener('pointerup', blockCtrlPointer, captureOptions);
  window.addEventListener('mousedown', blockCtrlPointer, captureOptions);
  window.addEventListener('mouseup', blockCtrlPointer, captureOptions);
  window.addEventListener('click', blockCtrlPointer, captureOptions);
  window.addEventListener('auxclick', blockCtrlPointer, captureOptions);
  window.addEventListener('dblclick', blockCtrlPointer, captureOptions);

  function reportKeyboardLock(locked) {
    try {
      chrome.runtime.sendMessage({ type: 'keyboardLockState', locked }, () => { void chrome.runtime.lastError; });
    } catch (_) {}
  }

  // In game mode + HTML fullscreen, lock only the gameplay key codes. Other shortcuts stay with the browser.
  function releaseKeyboardLock() {
    keyboardLockGeneration++;
    try { navigator.keyboard.unlock(); } catch (_) {}
    keyboardLocked = false;
    if (document.documentElement) document.documentElement.dataset.ctrlBlockerKeyboardLock = 'unlocked';
    reportKeyboardLock(false);
  }

  function syncKeyboardLock() {
    if (window.top !== window) return;
    const canLock = enabled && gameActive && !!document.fullscreenElement &&
      navigator.keyboard && typeof navigator.keyboard.lock === 'function';
    if (keyboardLocked && !canLock) releaseKeyboardLock();
    if (canLock && !keyboardLocked) {
      try {
        keyboardLocked = true;
        keyboardLockGeneration++;
        const generation = keyboardLockGeneration;
        const pending = navigator.keyboard.lock(GAME_KEY_CODES_ARRAY);
        if (pending && typeof pending.then === 'function') {
          pending.then(() => {
            if (generation !== keyboardLockGeneration) return;
            if (!enabled || !gameActive || !document.fullscreenElement) { releaseKeyboardLock(); return; }
            if (document.documentElement) document.documentElement.dataset.ctrlBlockerKeyboardLock = 'locked';
            reportKeyboardLock(true);
          }).catch(() => {
            if (generation !== keyboardLockGeneration) return;
            keyboardLocked = false;
            if (document.documentElement) document.documentElement.dataset.ctrlBlockerKeyboardLock = 'error';
            reportKeyboardLock(false);
          });
        } else {
          if (document.documentElement) document.documentElement.dataset.ctrlBlockerKeyboardLock = 'locked';
          reportKeyboardLock(true);
        }
      } catch (_) {
        keyboardLocked = false;
        reportKeyboardLock(false);
      }
    }
  }

  document.addEventListener('fullscreenchange', syncKeyboardLock, true);

  // A page can only ask; the extension popup decides. Pages never get an allow button.
  function showToast(message) {
    if (!document.documentElement) return;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    const box = document.createElement('div');
    box.textContent = message;
    box.style.cssText = 'padding:10px 14px;border-radius:10px;background:#121826;color:#f2f6ff;font:13px/1.5 system-ui,"Microsoft YaHei",sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.14);white-space:nowrap;';
    root.appendChild(box);
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), 3500);
  }

  function requestGameMode() {
    if (window.top !== window) return;
    if (gameActive) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:' && location.protocol !== 'file:') return;
    try {
      chrome.runtime.sendMessage({ type: 'requestSite' }, (response) => {
        if (chrome.runtime.lastError || !response || !response.ok) return;
        showToast('此网页申请 Ctrl 游戏模式（仅本次页面有效）：请在弹窗里点「允许」。');
      });
    } catch (_) {}
  }

  window.addEventListener('ctrl-blocker:request-game-mode', requestGameMode);
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'ctrl-blocker:request-game-mode') requestGameMode();
    else if (data.type === 'ctrl-blocker:keyboard-unlocked' && window.top === window) {
      keyboardLockGeneration++;
      keyboardLocked = false;
      if (document.documentElement) document.documentElement.dataset.ctrlBlockerKeyboardLock = 'unlocked';
      reportKeyboardLock(false);
    }
  });

  // The native helper swallows browser-reserved game hotkeys and reports each blocked press.
  // We synthesize only the missing initial keydown. The browser still delivers the real keyup.
  const VK_KEY_MAP = {
    0x57: ['KeyW', 'w'], 0x41: ['KeyA', 'a'], 0x53: ['KeyS', 's'], 0x44: ['KeyD', 'd'],
    0x51: ['KeyQ', 'q'], 0x45: ['KeyE', 'e'], 0x52: ['KeyR', 'r'], 0x46: ['KeyF', 'f'],
    0x47: ['KeyG', 'g'], 0x5a: ['KeyZ', 'z'], 0x48: ['KeyH', 'h'],
    0x20: ['Space', ' '], 0x09: ['Tab', 'Tab'],
    0x26: ['ArrowUp', 'ArrowUp'], 0x28: ['ArrowDown', 'ArrowDown'],
    0x25: ['ArrowLeft', 'ArrowLeft'], 0x27: ['ArrowRight', 'ArrowRight']
  };
  for (let vk = 0x31; vk <= 0x39; vk++) VK_KEY_MAP[vk] = ['Digit' + (vk - 0x30), String(vk - 0x30)];

  const lastKeyupAt = Object.create(null);
  const relayedCodes = new Set();
  const RELAY_KEY_CODES = new Set();
  for (const k in VK_KEY_MAP) RELAY_KEY_CODES.add(VK_KEY_MAP[k][0]);

  window.addEventListener('keyup', (event) => {
    if (!event.isTrusted) return;
    if (RELAY_KEY_CODES.has(event.code)) lastKeyupAt[event.code] = Date.now();
    if (event.code === 'ControlLeft' || event.code === 'ControlRight') {
      if (relayedCodes.size) {
        relayedCodes.clear();
        try { chrome.runtime.sendMessage({ type: 'pageCtrlUp' }, () => { void chrome.runtime.lastError; }); } catch (_) {}
      }
      return;
    }
    if (relayedCodes.delete(event.code)) {
      try { chrome.runtime.sendMessage({ type: 'pageKeyup', code: event.code }, () => { void chrome.runtime.lastError; }); } catch (_) {}
    }
  }, true);

  function clearRelayedCodes() {
    if (!relayedCodes.size) return;
    relayedCodes.clear();
    try { chrome.runtime.sendMessage({ type: 'pageCtrlUp' }, () => { void chrome.runtime.lastError; }); } catch (_) {}
  }
  // A real keyup may never arrive after losing focus. Clear the dedupe set and helper relay bookkeeping.
  window.addEventListener('blur', clearRelayedCodes, true);

  function relayBlockedKey(msg) {
    if (window.top !== window) return;
    if (!enabled) return; // background forwards only while this document is granted; avoid dropping the first press during approval
    if (msg.down !== true) return; // real keyup handles release; never synthesize a duplicate keyup
    const info = VK_KEY_MAP[msg.vk];
    if (!info) return;
    // Different modifier hotkeys can fire for the same held physical key (for example Ctrl+W then Ctrl+Shift+W).
    if (relayedCodes.has(info[0])) return;
    const time = Number(msg.time) || 0;
    if (time && lastKeyupAt[info[0]] && time < lastKeyupAt[info[0]]) return; // stale down after a newer real release
    const mods = Number(msg.mods) || 0;
    const ctrl = (mods & 0x0002) !== 0;
    const shift = (mods & 0x0004) !== 0;
    const alt = (mods & 0x0001) !== 0;
    const key = info[1].length === 1 && shift ? info[1].toUpperCase() : info[1];
    // Dispatch on document (bubbles to window); dispatch on activeElement would be filtered by game keyboards.
    const target = document;
    try {
      target.dispatchEvent(new KeyboardEvent('keydown', {
        key, code: info[0], bubbles: true, cancelable: true, composed: true,
        ctrlKey: ctrl, shiftKey: shift, altKey: alt, metaKey: false,
        repeat: false
      }));
      relayedCodes.add(info[0]);
    } catch (_) {}
  }

  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return;
      if (msg && msg.type === 'ctrlBlockerBlockedKey') {
        relayBlockedKey(msg);
        sendResponse({ ok: true });
      } else if (msg && msg.type === 'ctrlBlockerGameMode') {
        gameActive = msg.active === true;
        if (!gameActive) relayedCodes.clear();
        syncKeyboardLock();
      }
    });
  } catch (_) {}

  try {
    chrome.storage.local.get({ enabled: true }, (value) => {
      enabled = value.enabled !== false;
      syncKeyboardLock();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.enabled) {
        enabled = changes.enabled.newValue !== false;
        syncKeyboardLock();
      }
    });
  } catch (_) {}

  try {
    chrome.runtime.sendMessage({ type: 'getModeState' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.ok) return;
      gameActive = response.active === true;
      syncKeyboardLock();
    });
  } catch (_) {}

  try {
    chrome.runtime.sendMessage({ type: 'contentReady', version: chrome.runtime.getManifest().version }, () => { void chrome.runtime.lastError; });
  } catch (_) {}

  try {
    const pending = chrome.runtime.sendMessage({ type: 'ensureHelper' });
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (_) {}
})();
