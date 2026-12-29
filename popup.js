const enabled = document.getElementById('enabled');
const status = document.getElementById('status');
const grantStatus = document.getElementById('grantStatus');
const enableSite = document.getElementById('enableSite');
const allowGrant = document.getElementById('allowGrant');
const denyGrant = document.getElementById('denyGrant');
const revokeGrant = document.getElementById('revokeGrant');

let currentStatus = null;
const params = new URLSearchParams(location.search);
const fixedTabId = params.has('requestTabId') && Number.isFinite(Number(params.get('requestTabId')))
  ? Number(params.get('requestTabId')) : null;

function renderEnabled(on) {
  enabled.checked = on;
  status.dataset.state = on ? 'on' : 'off';
  status.textContent = on ? '已开启' : '已暂停';
}

function renderGrant(state) {
  const granted = !!(state && state.granted);
  const requested = !!(state && state.requested);
  if (granted) grantStatus.textContent = '当前页已开启';
  else if (requested) grantStatus.textContent = '网页请求开启';
  else if (state && state.origin) grantStatus.textContent = '当前页未开启';
  else if (state && state.fileAccessMissing) grantStatus.textContent = '请允许访问文件网址';
  else grantStatus.textContent = '此页面不支持';
  enableSite.hidden = !(state && state.origin && !granted && !requested);
  allowGrant.hidden = !requested;
  denyGrant.hidden = !requested;
  revokeGrant.hidden = !granted;
}

async function refreshGrant() {
  try {
    const response = await chrome.runtime.sendMessage(fixedTabId !== null
      ? { type: 'getStatus', tabId: fixedTabId }
      : { type: 'getStatus' });
    if (response && response.ok) {
      currentStatus = response;
      renderGrant(response);
      return;
    }
  } catch (_) {}
  currentStatus = null;
  grantStatus.textContent = '状态不可用';
  enableSite.hidden = true;
  allowGrant.hidden = true;
  denyGrant.hidden = true;
  revokeGrant.hidden = true;
}

async function act(type) {
  const tabId = fixedTabId !== null ? fixedTabId : (currentStatus && currentStatus.tabId);
  if (typeof tabId !== 'number') return;
  try { await chrome.runtime.sendMessage({ type, tabId }); } catch (_) {}
  if (fixedTabId !== null) { window.close(); return; }
  await refreshGrant();
}

enableSite.addEventListener('click', () => act('enableSite'));
allowGrant.addEventListener('click', () => act('approveSite'));
denyGrant.addEventListener('click', () => act('denySite'));
revokeGrant.addEventListener('click', () => act('revokeSite'));

chrome.storage.local.get({ enabled: true }, (value) => {
  renderEnabled(value.enabled !== false);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) renderEnabled(changes.enabled.newValue !== false);
  if (area === 'session') refreshGrant();
});

enabled.addEventListener('change', () => {
  const on = enabled.checked;
  chrome.storage.local.set({ enabled: on }, () => renderEnabled(on));
});

refreshGrant();
