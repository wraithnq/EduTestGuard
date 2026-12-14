(() => {
  const syncConfig = (cfg) => {
    window.dispatchEvent(
      new CustomEvent('__etg_cfg_sync__', {
        detail: JSON.stringify(cfg)
      })
    );
  };

  chrome.storage.local.get({ enabled: true, showBadge: true }, (res) => {
    syncConfig(res);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    chrome.storage.local.get({ enabled: true, showBadge: true }, (res) => {
      syncConfig(res);
    });
  });
})();