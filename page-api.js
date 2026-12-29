// Main-world page API. Browser pages call window.requestCtrlBlockerGameMode() to ask for web-game mode.
(function () {
  'use strict';
  if (location.protocol === 'file:' && (location.host || !/^\/[a-z]:\/.*\.html?$/i.test(location.pathname))) return;
  if (window.__ctrlBlockerPageApiInstalled) return;
  window.__ctrlBlockerPageApiInstalled = true;
  window.requestCtrlBlockerGameMode = function () {
    try {
      // Use one bridge only; emitting both DOM and postMessage requests would send duplicates.
      window.postMessage({ type: 'ctrl-blocker:request-game-mode' }, '*');
      return true;
    } catch (_) {
      return false;
    }
  };

  // If the page itself releases Keyboard Lock, tell the isolated content script so the native helper resumes blocking.
  try {
    const proto = window.Keyboard && window.Keyboard.prototype;
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'unlock') : null;
    if (proto && descriptor && typeof descriptor.value === 'function') {
      const originalUnlock = descriptor.value;
      Object.defineProperty(proto, 'unlock', {
        configurable: false,
        enumerable: descriptor.enumerable,
        writable: false,
        value: function () {
          const result = originalUnlock.apply(this, arguments);
          try { window.postMessage({ type: 'ctrl-blocker:keyboard-unlocked' }, '*'); } catch (_) {}
          return result;
        }
      });
    }
  } catch (_) {}
})();
