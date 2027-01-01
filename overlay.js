'use strict';

const api = window.REPLIKOverlay;
const target = document.getElementById('target');
const label = document.getElementById('targetLabel');
const line = document.getElementById('routeLine');
let hideTimer = null;

const actionLabels = {
  move_mouse: 'حرکت نشانگر',
  left_click: 'کلیک چپ',
  right_click: 'کلیک راست',
  double_click: 'دابل‌کلیک',
  drag: 'کشیدن',
  scroll: 'پیمایش'
};
function clearPointer() {
  clearTimeout(hideTimer);
  target.className = 'target';
  line.style.opacity = '0';
}

function showPointer(event) {
  const x = Number(event.x);
  const y = Number(event.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  clearTimeout(hideTimer);
  const phase = ['preview', 'running', 'complete', 'cancelled'].includes(event.phase) ? event.phase : 'preview';
  const hasEnd = event.hasEnd === true && Number.isFinite(Number(event.x2)) && Number.isFinite(Number(event.y2));
  const atEnd = hasEnd && (phase === 'running' || phase === 'complete');
  target.style.left = Math.round((atEnd ? Number(event.x2) : x) - 9) + 'px';
  target.style.top = Math.round((atEnd ? Number(event.y2) : y) - 9) + 'px';
  target.className = 'target visible ' + phase;
  label.textContent = actionLabels[event.action] || 'اقدام ORBIT';

  if (hasEnd) {
    line.setAttribute('x1', String(x));
    line.setAttribute('y1', String(y));
    line.setAttribute('x2', String(Number(event.x2)));
    line.setAttribute('y2', String(Number(event.y2)));
    line.style.opacity = '.72';
  } else {
    line.style.opacity = '0';
  }

  if (event.phase === 'complete' || event.phase === 'cancelled') {
    hideTimer = setTimeout(clearPointer, event.phase === 'complete' ? 850 : 300);
  }
}

api.onEvent((event) => {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'pointer') showPointer(event);
  else if (event.type === 'clear-pointer') clearPointer();
});
