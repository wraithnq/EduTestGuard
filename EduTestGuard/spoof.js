(() => {
  // Только в основном окне (не во вложенных мелких iframe)
  const isTopWindow = window.top === window.self;

  let config = {
    enabled: true,
    showBadge: true
  };

  // 1. Маскировка подмененных функций под [native code]
  const nativeToString = Function.prototype.toString;
  const spoofedFns = new WeakMap();

  const maskAsNative = (fn, name) => {
    spoofedFns.set(fn, `function ${name || fn.name || ''}() { [native code] }`);
    return fn;
  };

  Function.prototype.toString = maskAsNative(function toString() {
    if (spoofedFns.has(this)) {
      return spoofedFns.get(this);
    }
    return nativeToString.call(this);
  }, 'toString');

  // 2. Сохраняем оригинальные дескрипторы для чистого отключения через меню
  const origAddEventListener = EventTarget.prototype.addEventListener;
  const origHasFocus = Document.prototype.hasFocus;
  const origFsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement') ||
                     Object.getOwnPropertyDescriptor(Document.prototype, 'webkitFullscreenElement');
  const origHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  const origVisDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  const origInnerWDesc = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origInnerHDesc = Object.getOwnPropertyDescriptor(window, 'innerHeight');

  const getRealFsElement = () => {
    try {
      return origFsDesc && origFsDesc.get ? origFsDesc.get.call(document) : null;
    } catch (_) {
      return null;
    }
  };

  let isSpoofedFullscreen = false;
  let lastFsTarget = null;
  let exitedFullscreenSpoofed = false;
  let hideTimer = null;

  // 3. Индикатор "от паранои": закрытый Shadow DOM (сайт не видит его в DOM)
  let badgePill = null;

  const ensureBadge = () => {
    if (!isTopWindow || badgePill) return badgePill;
    const parent = document.body || document.documentElement;
    if (!parent) return null;

    const host = document.createElement('div');
    host.style.cssText =
      'all: initial !important; position: fixed !important; top: 6px !important; left: 50% !important; transform: translateX(-50%) !important; z-index: 2147483647 !important; pointer-events: none !important;';

    const shadow = host.attachShadow({ mode: 'closed' });
    const pill = document.createElement('div');
    pill.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 99px;
      background: rgba(15, 23, 20, 0.78);
      border: 1px solid rgba(34, 197, 94, 0.55);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      opacity: 0;
      transform: scale(0.8);
      transition: opacity 0.2s ease, transform 0.2s ease;
    `;
    pill.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;

    shadow.appendChild(pill);
    parent.appendChild(host);
    badgePill = pill;
    return pill;
  };

  const updateBadgeVisibility = (pulse = false) => {
    if (!isTopWindow) return;
    const pill = ensureBadge();
    if (!pill) return;

    if (!config.enabled || !config.showBadge) {
      pill.style.opacity = '0';
      return;
    }

    if (exitedFullscreenSpoofed) {
      clearTimeout(hideTimer);
      pill.style.opacity = '1';
      pill.style.transform = pulse ? 'scale(1.18)' : 'scale(1)';
      if (pulse) {
        setTimeout(() => {
          if (badgePill) badgePill.style.transform = 'scale(1)';
        }, 180);
      }
    } else if (pulse) {
      // Если тест без полноэкранного режима, но сработала защита от смены вкладки/окна
      pill.style.opacity = '1';
      pill.style.transform = 'scale(1.15)';
      setTimeout(() => {
        if (badgePill) badgePill.style.transform = 'scale(1)';
      }, 180);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (!exitedFullscreenSpoofed && badgePill) {
          badgePill.style.opacity = '0';
        }
      }, 4000);
    } else {
      pill.style.opacity = '0';
    }
  };

  // Слушаем переключение тумблеров из меню расширения
  origAddEventListener.call(window, '__etg_cfg_sync__', (e) => {
    try {
      const next = JSON.parse(e.detail);
      config = { ...config, ...next };
      if (!config.enabled) {
        isSpoofedFullscreen = false;
        exitedFullscreenSpoofed = false;
      }
      updateBadgeVisibility(false);
    } catch (_) {}
  });

  // 4. Перехват входа в fullscreen
  ['requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen']
    .forEach((method) => {
      const orig = Element.prototype[method];
      if (typeof orig === 'function') {
        Element.prototype[method] = maskAsNative(function (...args) {
          if (!config.enabled) {
            return orig.apply(this, args);
          }
          lastFsTarget = this;
          isSpoofedFullscreen = true;
          exitedFullscreenSpoofed = false;
          updateBadgeVisibility(false);
          return orig.apply(this, args).catch(() => Promise.resolve());
        }, method);
      }
    });

  // 5. События слежки (включая мобильные pagehide и freeze)
  const alwaysBlockedEvents = new Set([
    'visibilitychange',
    'webkitvisibilitychange',
    'blur',
    'focusout',
    'mouseleave',
    'pagehide',
    'freeze'
  ]);

  EventTarget.prototype.addEventListener = maskAsNative(function addEventListener(type, listener, options) {
    if (config.enabled) {
      const evt = String(type).toLowerCase();
      if (alwaysBlockedEvents.has(evt)) return;
      if (evt === 'resize' && isSpoofedFullscreen) return;
    }
    return origAddEventListener.call(this, type, listener, options);
  }, 'addEventListener');

  const captureGuard = (e) => {
    if (!config.enabled) return;
    const evt = e.type.toLowerCase();

    if (evt.includes('fullscreenchange')) {
      const realEl = getRealFsElement();
      if (realEl) {
        lastFsTarget = realEl;
        isSpoofedFullscreen = true;
        exitedFullscreenSpoofed = false;
        updateBadgeVisibility(false);
        return;
      }
      if (isSpoofedFullscreen) {
        // Пользователь вышел из fullscreen — блокируем утечку и зажигаем галочку
        e.stopImmediatePropagation();
        exitedFullscreenSpoofed = true;
        updateBadgeVisibility(true);
      }
      return;
    }

    if (evt === 'resize') {
      if (isSpoofedFullscreen) {
        e.stopImmediatePropagation();
        updateBadgeVisibility(true);
      }
      return;
    }

    // Сработала защита от переключения вкладки / шторки / другого приложения
    e.stopImmediatePropagation();
    updateBadgeVisibility(true);
  };

  [
    ...alwaysBlockedEvents,
    'fullscreenchange',
    'webkitfullscreenchange',
    'mozfullscreenchange',
    'msfullscreenchange',
    'resize'
  ].forEach((evt) => {
    origAddEventListener.call(window, evt, captureGuard, true);
    origAddEventListener.call(document, evt, captureGuard, true);
  });

  // 6. Подмена свойств Document и Window с откатом при выключении в меню
  const defineProp = (obj, prop, getter) => {
    try {
      Object.defineProperty(obj, prop, {
        get: maskAsNative(getter, `get ${prop}`),
        configurable: true
      });
    } catch (_) {}
  };

  const fakeFsGetter = () => {
    if (!config.enabled) return getRealFsElement();
    return isSpoofedFullscreen ? (lastFsTarget || document.documentElement) : getRealFsElement();
  };

  ['fullscreenElement', 'webkitFullscreenElement', 'mozFullScreenElement', 'msFullscreenElement']
    .forEach((p) => defineProp(Document.prototype, p, fakeFsGetter));

  defineProp(Document.prototype, 'hidden', () => {
    if (!config.enabled && origHiddenDesc && origHiddenDesc.get) {
      return origHiddenDesc.get.call(document);
    }
    return false;
  });
  defineProp(Document.prototype, 'webkitHidden', () => false);

  defineProp(Document.prototype, 'visibilityState', () => {
    if (!config.enabled && origVisDesc && origVisDesc.get) {
      return origVisDesc.get.call(document);
    }
    return 'visible';
  });
  defineProp(Document.prototype, 'webkitVisibilityState', () => 'visible');

  Document.prototype.hasFocus = maskAsNative(function hasFocus() {
    if (!config.enabled) return origHasFocus.call(document);
    return true;
  }, 'hasFocus');

  defineProp(window, 'innerWidth', () => {
    if (!config.enabled || !isSpoofedFullscreen) {
      return origInnerWDesc && origInnerWDesc.get ? origInnerWDesc.get.call(window) : window.outerWidth;
    }
    return screen.width;
  });

  defineProp(window, 'innerHeight', () => {
    if (!config.enabled || !isSpoofedFullscreen) {
      return origInnerHDesc && origInnerHDesc.get ? origInnerHDesc.get.call(window) : window.outerHeight;
    }
    return screen.height;
  });

  // 7. Разблокировка копирования и выделения текста
  ['copy', 'cut', 'paste', 'contextmenu', 'selectstart'].forEach((evt) => {
    origAddEventListener.call(window, evt, (e) => {
      if (config.enabled) e.stopPropagation();
    }, true);
  });
})();