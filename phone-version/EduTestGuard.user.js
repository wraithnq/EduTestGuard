// ==UserScript==
// @name         EduTest Guard iOS
// @namespace    edutest.guard.ios
// @version      2.1
// @description  Защита от отслеживания выхода из полноэкранного режима и потери фокуса на iOS
// @match        *://*.vseosvita.ua/*
// @match        *://*.naurok.com.ua/*
// @match        *://*.naurok.ua/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(() => {
  if (window.__etg_ios_loaded__) return;
  window.__etg_ios_loaded__ = true;

  const isTopWindow = window.top === window.self;
  const STORAGE_KEY = '_ui_pref_cache_v2';

  // Загрузка сохраненных настроек тумблеров
  let config = {
    enabled: true,
    showBadge: true
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      config = { ...config, ...saved };
    }
  } catch (_) {}

  const saveConfig = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (_) {}
  };

  // 1. Маскировка подмененных методов под [native code]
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

  // 2. Сохраняем оригинальные дескрипторы для чистого отключения из меню
  const origAddEventListener = EventTarget.prototype.addEventListener;
  const origHasFocus = Document.prototype.hasFocus;
  const origFsDesc =
    Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement') ||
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
  let spoofTriggered = false;
  let menuOpen = false;
  let hideTimer = null;

  // 3. Сенсорное мини-меню + зеленая галочка в closed Shadow DOM (невидимо для сайта)
  let uiRefs = null;

  const ensureUI = () => {
    if (!isTopWindow || uiRefs) return uiRefs;
    const parent = document.body || document.documentElement;
    if (!parent) return null;

    const host = document.createElement('div');
    host.style.cssText =
      'all: initial !important; position: fixed !important; top: calc(env(safe-area-inset-top, 0px) + 6px) !important; left: 50% !important; transform: translateX(-50%) !important; z-index: 2147483647 !important; pointer-events: none !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important;';

    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = `
      .wrap {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
      }
      .pill {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        min-width: 24px;
        height: 24px;
        padding: 0 7px;
        border-radius: 99px;
        background: rgba(18, 22, 20, 0.85);
        border: 1px solid rgba(74, 222, 128, 0.6);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        transition: opacity 0.2s ease, transform 0.2s ease, border-color 0.2s ease;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }
      .pill.idle {
        opacity: 0.22;
        border-color: rgba(148, 163, 184, 0.4);
      }
      .pill.active {
        opacity: 1;
        border-color: rgba(74, 222, 128, 0.85);
      }
      .pill.off {
        opacity: 0.35;
        border-color: rgba(248, 113, 113, 0.6);
      }
      .panel {
        pointer-events: auto;
        width: 225px;
        padding: 12px;
        border-radius: 14px;
        background: rgba(20, 22, 26, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        color: #f8fafc;
        display: none;
        flex-direction: column;
        gap: 10px;
      }
      .panel.open {
        display: flex;
      }
      .head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 13px;
        font-weight: 600;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .tag {
        font-size: 10px;
        padding: 2px 6px;
        border-radius: 99px;
        font-weight: 700;
      }
      .tag.on { background: rgba(34, 197, 94, 0.2); color: #4ade80; }
      .tag.off { background: rgba(239, 68, 68, 0.2); color: #f87171; }
      .row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 12px;
      }
      .sub {
        font-size: 10px;
        color: #94a3b8;
        margin-top: 1px;
      }
      .sw {
        position: relative;
        width: 38px;
        height: 22px;
        flex-shrink: 0;
      }
      .sw input { opacity: 0; width: 0; height: 0; }
      .sl {
        position: absolute;
        inset: 0;
        background: #334155;
        border-radius: 22px;
        transition: 0.2s;
      }
      .sl:before {
        content: "";
        position: absolute;
        width: 16px;
        height: 16px;
        left: 3px;
        bottom: 3px;
        background: #fff;
        border-radius: 50%;
        transition: 0.2s;
      }
      input:checked + .sl { background: #22c55e; }
      input:checked + .sl:before { transform: translateX(16px); }
    `;

    const wrap = document.createElement('div');
    wrap.className = 'wrap';

    const pill = document.createElement('div');
    pill.className = 'pill idle';
    pill.innerHTML = `
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;

    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="head">
        <span>EduTest Guard</span>
        <span class="tag on" id="etgStatus">ВКЛ</span>
      </div>
      <div class="row">
        <div>
          <div>Защита фокуса</div>
          <div class="sub">Скрывать выход и вкладки</div>
        </div>
        <label class="sw">
          <input type="checkbox" id="etgEnable" ${config.enabled ? 'checked' : ''}>
          <span class="sl"></span>
        </label>
      </div>
      <div class="row">
        <div>
          <div>Галочка сверху</div>
          <div class="sub">Индикатор срабатывания</div>
        </div>
        <label class="sw">
          <input type="checkbox" id="etgBadge" ${config.showBadge ? 'checked' : ''}>
          <span class="sl"></span>
        </label>
      </div>
    `;

    wrap.appendChild(pill);
    wrap.appendChild(panel);
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    parent.appendChild(host);

    const statusTag = panel.querySelector('#etgStatus');
    const enableCb = panel.querySelector('#etgEnable');
    const badgeCb = panel.querySelector('#etgBadge');

    const syncPanelState = () => {
      statusTag.textContent = config.enabled ? 'ВКЛ' : 'ВЫКЛ';
      statusTag.className = config.enabled ? 'tag on' : 'tag off';
    };
    syncPanelState();

    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      panel.classList.toggle('open', menuOpen);
    });

    enableCb.addEventListener('change', () => {
      config.enabled = enableCb.checked;
      if (!config.enabled) {
        isSpoofedFullscreen = false;
        spoofTriggered = false;
      }
      saveConfig();
      syncPanelState();
      refreshBadge(false);
    });

    badgeCb.addEventListener('change', () => {
      config.showBadge = badgeCb.checked;
      saveConfig();
      refreshBadge(false);
    });

    // Закрытие мини-меню при тапе мимо него
    origAddEventListener.call(
      document,
      'touchstart',
      (e) => {
        if (menuOpen && e.target !== host) {
          menuOpen = false;
          panel.classList.remove('open');
        }
      },
      { passive: true, capture: true }
    );

    uiRefs = { pill, panel };
    return uiRefs;
  };

  const refreshBadge = (pulse = false) => {
    if (!isTopWindow) return;
    const ui = ensureUI();
    if (!ui) return;

    const { pill } = ui;
    const svg = pill.querySelector('svg');

    if (!config.enabled) {
      pill.className = 'pill off';
      if (svg) svg.setAttribute('stroke', '#f87171');
      return;
    }

    if (svg) svg.setAttribute('stroke', '#4ade80');

    if (spoofTriggered && config.showBadge) {
      clearTimeout(hideTimer);
      pill.className = 'pill active';
      if (pulse) {
        pill.style.transform = 'scale(1.22)';
        setTimeout(() => {
          if (ui.pill) ui.pill.style.transform = 'scale(1)';
        }, 180);
      }
    } else {
      // Еле заметная полупрозрачная кнопка-якорь для открытия меню в любой момент
      pill.className = 'pill idle';
    }
  };

  // Инициализация UI как только появится body
  if (document.readyState === 'loading') {
    origAddEventListener.call(document, 'DOMContentLoaded', () => refreshBadge(false), { once: true });
  } else {
    refreshBadge(false);
  }

  // 4. Эмуляция и перехват Fullscreen API (важно для iOS Safari, где нативный fullscreen часто недоступен)
  ['requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen'].forEach(
    (method) => {
      const orig = Element.prototype[method];
      Element.prototype[method] = maskAsNative(function (...args) {
        if (!config.enabled) {
          return typeof orig === 'function' ? orig.apply(this, args) : Promise.reject();
        }
        lastFsTarget = this;
        isSpoofedFullscreen = true;
        spoofTriggered = true;
        refreshBadge(true);
        if (typeof orig === 'function') {
          return orig.apply(this, args).catch(() => Promise.resolve());
        }
        return Promise.resolve();
      }, method);
    }
  );

  // 5. Блокировка всех iOS-событий сворачивания, переключения вкладок и шторки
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
        return;
      }
      if (isSpoofedFullscreen) {
        e.stopImmediatePropagation();
        spoofTriggered = true;
        refreshBadge(true);
      }
      return;
    }

    if (evt === 'resize') {
      if (isSpoofedFullscreen) {
        e.stopImmediatePropagation();
        spoofTriggered = true;
        refreshBadge(true);
      }
      return;
    }

    // Сработала защита при сворачивании Safari, открытии шторки или другого приложения
    e.stopImmediatePropagation();
    spoofTriggered = true;
    refreshBadge(true);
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

  // 6. Подмена геттеров Document и Window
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
    return isSpoofedFullscreen ? lastFsTarget || document.documentElement : getRealFsElement();
  };

  ['fullscreenElement', 'webkitFullscreenElement', 'mozFullScreenElement', 'msFullscreenElement'].forEach((p) =>
    defineProp(Document.prototype, p, fakeFsGetter)
  );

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

  // 7. Разблокировка копирования и выделения текста на iOS
  ['copy', 'cut', 'paste', 'contextmenu', 'selectstart'].forEach((evt) => {
    origAddEventListener.call(
      window,
      evt,
      (e) => {
        if (config.enabled) e.stopPropagation();
      },
      true
    );
  });

  const unlockStyle = document.createElement('style');
  unlockStyle.textContent = '* { -webkit-user-select: text !important; user-select: text !important; }';
  (document.head || document.documentElement).appendChild(unlockStyle);
})();