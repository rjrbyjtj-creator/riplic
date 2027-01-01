'use strict';
const api = window.REPLIKOrbitHud;
const status = document.getElementById('skydiveStatusText');
const stop = document.getElementById('skydiveStopBtn');
const usage = document.getElementById('skydiveUsagePill');
const usageClose = document.getElementById('skydiveUsageClose');
const labels = {
  starting: 'در حال راه‌اندازی موتور...',
  connecting: 'در حال اتصال به سرور',
  pairing: 'در انتظار جفت‌سازی',
  ready: 'ORBIT فعال',
  working: 'در حال انجام عملیات...',
  approval: 'در انتظار تأیید شما',
  live: 'Gemini Live فعال',
  offline: 'ارتباط قطع شد',
  error: 'خطای موتور ORBIT'
};
function setState(state) {
  status.textContent = labels[state] || labels.ready;
  document.body.dataset.state = state;
}
api.onEvent((event) => {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'status') setState(event.state);
  if (event.type === 'engine-stopped') {
    setState('offline');
    stop.disabled = false;
  }
});
stop.addEventListener('click', async (event) => {
  event.stopPropagation();
  stop.disabled = true;
  setState('starting');
  try {
    await api.stopOrbit();
    setState('offline');
  } catch (error) {
    setState('error');
    stop.disabled = false;
  }
});
usageClose.addEventListener('click', (event) => {
  event.stopPropagation();
  usage.hidden = true;
});
setState('ready');
