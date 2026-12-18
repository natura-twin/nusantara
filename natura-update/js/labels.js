/* Label nama bangunan LOD 3 */
(() => {
'use strict';
const cfg = Object.assign({ enabled: true, maxDistance: 8000, nearFade: 60 }, (window.TWIN_CONFIG || {}).labels);
const stage = document.querySelector('.stage');
if (!stage || cfg.enabled === false) return;

const layer = document.createElement('div');
layer.className = 'bld-layer';
stage.append(layer);

const items = [];
let wired = false;

function make(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text) n.textContent = text;
  return n;
}

function wire(A) {
  if (wired) return; wired = true;
  const { scene, camera } = A;
  const scratch = new Cesium.Cartesian2();
  const occluder = new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, camera.positionWC);

  scene.postRender.addEventListener(() => {
    const is3D = scene.mode === Cesium.SceneMode.SCENE3D;
    occluder.cameraPosition = camera.positionWC;
    for (const it of items) {
      let op = 0, p = null;
      if (it.entry.obj.show !== false && (!is3D || occluder.isPointVisible(it.pos))) {
        p = scene.cartesianToCanvasCoordinates(it.pos, scratch);
        if (p) {
          const d = Cesium.Cartesian3.distance(camera.positionWC, it.pos);
          op = Math.min(1, (cfg.maxDistance - d) / (cfg.maxDistance * 0.25)) * Math.min(1, (d - cfg.nearFade) / cfg.nearFade);
          it.root.style.zIndex = String(Math.max(1, 5000 - Math.round(d / 4)));
        }
      }
      if (p && op > 0.02) {
        if (it.hidden) { it.root.style.display = 'block'; it.hidden = false; }
        it.root.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
        it.root.style.opacity = op.toFixed(2);
      } else if (!it.hidden) {
        it.root.style.display = 'none'; it.hidden = true;
      }
    }
  });
}

function select(id) {
  for (const it of items) {
    it.card.classList.toggle('is-selected', Boolean(id && it.m.id === id));
  }
}

function hover(id) {
  for (const it of items) {
    it.card.classList.toggle('is-hovered', Boolean(id && it.m.id === id));
  }
}

function add(m, entry) {
  const A = window.TwinApp;
  if (!A || !entry) return;
  wire(A);

  const s = entry.sphere();
  const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(s.center, new Cesium.Cartesian3());
  const lift = m.labelHeight ?? s.radius * 0.55;
  const pos = Cesium.Cartesian3.add(s.center, Cesium.Cartesian3.multiplyByScalar(up, lift, new Cesium.Cartesian3()), new Cesium.Cartesian3());

  const card = make('button', 'bld-card');
  card.type = 'button';
  card.title = 'Fokus & lihat info ' + m.name;
  card.setAttribute('aria-label', 'Fokus dan buka informasi ' + m.name);
  card.append(make('span', '', m.name));
  card.addEventListener('click', () => {
    A.flyToSphere(entry.sphere());
    if (A.openBuildingInspector) A.openBuildingInspector(m, entry, card);
  });

  const root = make('div', 'bld-label');
  root.style.display = 'none';
  root.append(make('i', 'bld-stem'), make('i', 'bld-dot'), card);
  layer.append(root);
  items.push({ m, entry, pos, root, card, hidden: true });
}

window.TwinLabels = { add, select, hover };
})();
