/* ==========================================================================
   Jendela legenda tutupan lahan
   Membaca TWIN_CONFIG.classification.legend dan menampilkannya sebagai kartu
   mengambang di kiri bawah peta, selaras dengan panel sensor.
   ========================================================================== */
(() => {
'use strict';
const k = (window.TWIN_CONFIG || {}).classification;
const stage = document.querySelector('.stage');
if (!k || k.enabled === false || !stage || !Array.isArray(k.legend) || !k.legend.length) return;

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

const ICON_CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const toggle = el('button', {
  className: 'sensor-head-btn legend-collapse-btn',
  type: 'button',
  title: 'Ciutkan atau bentangkan legenda',
  'aria-label': 'Ciutkan atau bentangkan legenda',
  innerHTML: ICON_CHEVRON
});
toggle.setAttribute('aria-expanded', 'true');

const head = el('div', { className: 'legend-head' },
  el('div', { className: 'sensor-heading' },
    el('strong', { textContent: k.name || 'Tutupan Lahan' })),
  toggle);

const list = el('ul', { className: 'legend-list' });
k.legend.forEach((it, i) => {
  const sw = el('i', { className: 'legend-swatch', 'aria-hidden': 'true' });
  sw.style.background = it.color;
  const li = el('li', { className: 'legend-item', title: it.label }, sw, el('span', { textContent: it.label }));
  li.style.setProperty('--i', i);
  list.append(li);
});

const collapseBody = el('div', { className: 'legend-collapse-body' },
  el('div', { className: 'legend-collapse-inner' }, list));

const hud = el('aside', { className: 'legend-hud', id: 'legendHud' }, head, collapseBody);
hud.setAttribute('aria-label', 'Legenda ' + (k.name || 'tutupan lahan'));
stage.append(hud);

toggle.addEventListener('click', () => {
  const closed = hud.classList.toggle('collapsed');
  toggle.setAttribute('aria-expanded', String(!closed));
});

let hideTimer = null;
window.TwinLegend = {
  setVisible: v => {
    clearTimeout(hideTimer);
    if (v) {
      hud.hidden = false;
      requestAnimationFrame(() => hud.classList.remove('is-hiding'));
    } else {
      hud.classList.add('is-hiding');
      hideTimer = setTimeout(() => { hud.hidden = true; }, 220);
    }
  }
};
hud.hidden = k.showByDefault === false;
})();
