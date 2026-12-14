const toggleEnabled = document.getElementById('toggleEnabled');
const toggleBadge = document.getElementById('toggleBadge');
const statusBadge = document.getElementById('statusBadge');

function updateStatusUI(enabled) {
  if (enabled) {
    statusBadge.textContent = 'АКТИВНО';
    statusBadge.className = 'status on';
  } else {
    statusBadge.textContent = 'ВЫКЛ';
    statusBadge.className = 'status off';
  }
}

chrome.storage.local.get({ enabled: true, showBadge: true }, (res) => {
  toggleEnabled.checked = res.enabled;
  toggleBadge.checked = res.showBadge;
  updateStatusUI(res.enabled);
});

toggleEnabled.addEventListener('change', () => {
  const enabled = toggleEnabled.checked;
  updateStatusUI(enabled);
  chrome.storage.local.set({ enabled });
});

toggleBadge.addEventListener('change', () => {
  const showBadge = toggleBadge.checked;
  chrome.storage.local.set({ showBadge });
});