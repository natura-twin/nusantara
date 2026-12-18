/* Digital Twin Kawasan IKN - CesiumJS
   CRS: EPSG:32750 (orthophoto, DTM, jangkar model) -> WGS84 via proj4 */
(() => {
'use strict';
const C = window.TWIN_CONFIG;
C.models.lod2 = C.models.lod2 || C.models.lod1 || [];
const { Cartesian2, Cartesian3, Cartographic, Color, HeadingPitchRoll, HeadingPitchRange } = Cesium;
const rad = Cesium.Math.toRadians, deg = Cesium.Math.toDegrees;
const BLUE = Color.fromCssColorString('#0066CC');
const TEAL = Color.fromCssColorString('#0D7A7A');
const CORAL = Color.fromCssColorString('#DC2626');
const WHITE = Color.WHITE;
const prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* CRS helpers (proj4) */
Object.entries(C.crs.defs).forEach(([k, v]) => proj4.defs(k, v));
const LOCAL = C.crs.local;
const utmToLL = (e, n) => proj4(LOCAL, 'EPSG:4326', [e, n]);
const llToUTM = (lon, lat) => proj4('EPSG:4326', LOCAL, [lon, lat]);
const zone = +/\+zone=(\d+)/.exec(C.crs.defs[LOCAL])[1];
const lon0 = zone * 6 - 183;
const convergence = (lon, lat) => Math.atan(Math.tan(rad(lon - lon0)) * Math.sin(rad(lat)));
const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';

/* DOM helpers */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const ICON_GO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

document.title = C.title;
$('#siteTitle').textContent = C.title;
if (C.ionToken) Cesium.Ion.defaultAccessToken = C.ionToken;

/* Viewer */
const viewer = new Cesium.Viewer('cesiumContainer', {
  baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
  navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false,
  infoBox: false, selectionIndicator: false, shadows: false
});
const scene = viewer.scene, camera = viewer.camera, globe = scene.globe, canvas = scene.canvas;
globe.depthTestAgainstTerrain = true;
globe.baseColor = Color.fromCssColorString('#14252C');
scene.backgroundColor = Color.fromCssColorString('#0A1317');
viewer.clock.shouldAnimate = false;
viewer.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

/* Theme switcher (light / dark) */
const themeBtn = $('#btnTheme');
function applyTheme(theme, persist = false) {
  const dark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.setAttribute('aria-label', dark ? 'Ganti ke mode terang' : 'Ganti ke mode gelap');
  scene.backgroundColor = Color.fromCssColorString(dark ? '#070E12' : '#0E1C22');
  if (persist) {
    try { localStorage.setItem('ikn-theme', dark ? 'dark' : 'light'); } catch (_) {}
  }
}
const savedTheme = (() => { try { return localStorage.getItem('ikn-theme'); } catch (_) { return null; } })();
const initialTheme = savedTheme || 'light';
applyTheme(initialTheme, false);
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next, true);
});

/* Range slider live feedback */
function syncRangeVisual(input, outputEl, formatFn) {
  const min = Number(input.min || 0), max = Number(input.max || 100), val = Number(input.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--range-p', `${pct.toFixed(1)}%`);
  if (outputEl && formatFn) outputEl.textContent = formatFn(val);
}
function attachScrubFeedback(input, outputEl) {
  let timer;
  const start = () => {
    if (!outputEl) return;
    outputEl.classList.add('is-scrubbing');
    clearTimeout(timer);
    timer = setTimeout(() => outputEl.classList.remove('is-scrubbing'), 350);
  };
  input.addEventListener('input', start);
}

/* Layer opacity fade transitions */
const layerFades = new WeakMap();
function fadeLayer(layer, show, targetAlpha = 1) {
  if (!layer) return;
  const prev = layerFades.get(layer);
  if (prev) cancelAnimationFrame(prev);

  if (prefersReducedMotion()) {
    layer.show = show;
    layer.alpha = show ? targetAlpha : 0;
    return;
  }

  const from = layer.show ? layer.alpha : 0;
  const to = show ? targetAlpha : 0;
  if (show) layer.show = true;
  const start = performance.now();
  const dur = 240;

  const tick = now => {
    const u = Math.min(1, (now - start) / dur);
    const e = u * (2 - u);
    layer.alpha = from + (to - from) * e;
    if (u < 1) {
      layerFades.set(layer, requestAnimationFrame(tick));
    } else {
      layerFades.delete(layer);
      if (!show) {
        layer.show = false;
        layer.alpha = targetAlpha;
      }
    }
  };
  layerFades.set(layer, requestAnimationFrame(tick));
}

/* Basemap global */
const basemapLayers = {};
async function createBasemap(b) {
  let layer;
  if (b.type === 'google-2d') {
    if (!b.apiKey) throw new Error('API key Google belum diisi di config.js');
    const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${b.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapType: b.mapType || 'satellite', language: 'id-ID', region: 'ID' })
    });
    if (!r.ok) throw new Error('Google Map Tiles API: HTTP ' + r.status);
    const s = await r.json();
    layer = new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
      url: `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${s.session}&key=${b.apiKey}`,
      maximumLevel: b.maxZoom || 21, credit: '© Google'
    }));
  } else if (b.type === 'ion') {
    layer = Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(b.assetId));
  } else {
    layer = new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
      url: b.url, maximumLevel: b.maxZoom || 19, credit: b.credit
    }));
  }
  viewer.imageryLayers.add(layer);
  viewer.imageryLayers.lowerToBottom(layer);
  return layer;
}
async function setBasemap(id) {
  Object.values(basemapLayers).forEach(l => { l.show = false; });
  if (id === 'none') return;
  const b = C.basemaps.find(x => x.id === id);
  try {
    if (!basemapLayers[id]) basemapLayers[id] = await createBasemap(b);
    Object.values(basemapLayers).forEach(l => { l.show = false; });
    basemapLayers[id].show = true;
  } catch (e) { toast(`${b.name}: ${e.message}`); console.error(e); }
}

/* Orthophoto lokal */
let orthoLayer = null, orthoRect = null, orthoTargetAlpha = 1, orthoUiControl = null;
function initOrthophoto() {
  const o = C.orthophoto, [a, b, c, d] = o.bboxUTM;
  if (!(c > a && d > b)) { console.warn('bboxUTM orthophoto belum diisi'); return; }
  const ll = [[a, b], [c, b], [c, d], [a, d]].map(([e, n]) => utmToLL(e, n));
  const lons = ll.map(p => p[0]), lats = ll.map(p => p[1]);
  orthoRect = Cesium.Rectangle.fromDegrees(Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats));

  if (o.ionAssetId) {
    orthoLayer = Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(o.ionAssetId));
    orthoLayer.errorEvent.addEventListener(e => { console.error(e); toast('Orthophoto ion gagal dimuat: ' + (e.message || e)); });
    viewer.imageryLayers.add(orthoLayer);
  } else {
    orthoLayer = viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
      url: o.url, tilingScheme: new Cesium.WebMercatorTilingScheme(),
      rectangle: orthoRect, minimumLevel: o.minZoom, maximumLevel: o.maxZoom
    }));
  }
}

/* Tutupan lahan */
let classLayer = null, classRect = null, classTargetAlpha = 0.5;
function initClassification() {
  const k = C.classification;
  if (!k || k.enabled === false) return;
  const [a, b, c, d] = k.bboxUTM;
  if (!(c > a && d > b)) { console.warn('bboxUTM tutupan lahan belum valid'); return; }
  const ll = [[a, b], [c, b], [c, d], [a, d]].map(([e, n]) => utmToLL(e, n));
  const lons = ll.map(p => p[0]), lats = ll.map(p => p[1]);
  classRect = Cesium.Rectangle.fromDegrees(Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats));

  if (k.ionAssetId) {
    classLayer = Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(k.ionAssetId));
    classLayer.errorEvent.addEventListener(e => { console.error(e); toast('Tutupan lahan ion gagal dimuat: ' + (e.message || e)); });
    viewer.imageryLayers.add(classLayer);
  } else {
    const prov = new Cesium.UrlTemplateImageryProvider({
      url: k.url.replace(/ /g, '%20'),
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      rectangle: classRect, minimumLevel: k.minZoom, maximumLevel: k.maxZoom
    });
    let warned = false;
    prov.errorEvent.addEventListener(err => {
      if (!warned) { warned = true; toast('Tile tutupan lahan tidak ditemukan. Cek folder dan url di config.js'); }
      err.retry = false;
    });
    classLayer = viewer.imageryLayers.addImageryProvider(prov);
  }
  classTargetAlpha = k.opacity ?? 0.75;
  classLayer.alpha = classTargetAlpha;
  classLayer.show = k.showByDefault !== false;
}

/* Terrain DTM */
const terrainCache = {};
async function getTerrain(key) {
  const cfg = C.terrain[key];
  if (!cfg) throw new Error(`Konfigurasi terrain ${key} tidak ditemukan`);
  if (!terrainCache[key]) {
    terrainCache[key] = (async () => {
      if (cfg.type === 'ion') {
        if (!cfg.assetId) throw new Error(`Asset ID ${key} belum diisi`);
        return await Cesium.CesiumTerrainProvider.fromIonAssetId(cfg.assetId, { requestVertexNormals: true });
      }
      return await Cesium.CesiumTerrainProvider.fromUrl(cfg.url, { requestVertexNormals: true });
    })().catch(error => { delete terrainCache[key]; throw error; });
  }
  return terrainCache[key];
}

async function setTerrain(key) {
  try {
    if (key === 'none') {
      scene.terrainProvider = new Cesium.EllipsoidTerrainProvider();
      return true;
    }
    const provider = await getTerrain(key);
    scene.terrainProvider = provider;
    const msg = `Terrain ${key.toUpperCase()} aktif`;
    if (document.body.classList.contains('is-welcome') && window.TwinWelcomePromise) {
      window.TwinWelcomePromise.then(() => toast(msg));
    } else {
      toast(msg);
    }
    return true;
  } catch (e) {
    toast(`Terrain ${key.toUpperCase()} gagal dimuat: ${e.message}`);
    console.error('Kesalahan pemuatan terrain:', e);
    return false;
  }
}

/* Model SketchUp */
async function resolveHeight(a, lon, lat) {
  if (a.hType === 'ellipsoid') return a.h || 0;
  if (a.hType === 'orthometric') return (a.h || 0) + (C.terrain.geoidUndulation || 0);
  try {
    const [p] = await Cesium.sampleTerrainMostDetailed(await getTerrain('dtm'), [Cartographic.fromDegrees(lon, lat)]);
    return p.height + (a.h || 0);
  } catch (e) { console.warn('Sampling DTM gagal, memakai tinggi nol', e); return a.h || 0; }
}
async function anchorMatrix(m) {
  const [lon, lat] = utmToLL(m.anchor.e, m.anchor.n);
  const h = await resolveHeight(m.anchor, lon, lat);
  const conv = C.applyGridConvergence ? convergence(lon, lat) : 0;
  const origin = Cartesian3.fromDegrees(lon, lat, h);
  const hpr = new HeadingPitchRoll(rad(m.heading || 0) + conv, 0, 0);
  return Cesium.Transforms.headingPitchRollToFixedFrame(origin, hpr);
}
async function loadGltf(m, url) {
  const model = await Cesium.Model.fromGltfAsync({
    url, modelMatrix: await anchorMatrix(m), scale: m.scale || 1,
    shadows: Cesium.ShadowMode.ENABLED, allowPicking: true,
    id: { id: m.id, name: m.name, attributes: m.attributes },
    distanceDisplayCondition: m.maxDistance ? new Cesium.DistanceDisplayCondition(0, m.maxDistance) : undefined
  });
  scene.primitives.add(model);
  if (!model.ready) {
    await new Promise((resolve, reject) => {
      const offOk = model.readyEvent.addEventListener(() => { offOk(); offErr(); resolve(); });
      const offErr = model.errorEvent.addEventListener(e => { offOk(); offErr(); reject(e); });
    });
  }
  return { obj: model, sphere: () => model.boundingSphere };
}
async function loadIonTileset(m) {
  const ts = await Cesium.Cesium3DTileset.fromIonAssetId(m.ionAssetId, {
    maximumScreenSpaceError: m.sse || 8, shadows: Cesium.ShadowMode.ENABLED
  });
  const [lon, lat] = utmToLL(m.anchor.e, m.anchor.n);
  const targetH = await resolveHeight(m.anchor, lon, lat);
  const conv = C.applyGridConvergence ? convergence(lon, lat) : 0;

  const origin = Cesium.Matrix4.getTranslation(ts.root.transform, new Cartesian3());
  if (Cartesian3.equals(origin, Cartesian3.ZERO)) throw new Error('Tileset tanpa base point (root transform kosong)');

  const M4 = Cesium.Matrix4, s = m.scale || 1;
  const enuFrom = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
  const enuTo = Cesium.Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat, targetH));
  const local = M4.fromTranslationQuaternionRotationScale(
    Cartesian3.ZERO,
    Cesium.Quaternion.fromAxisAngle(Cartesian3.UNIT_Z, -(rad(m.heading || 0) + conv)),
    new Cartesian3(s, s, s)
  );
  ts.modelMatrix = M4.multiply(enuTo, M4.multiply(local, M4.inverseTransformation(enuFrom, new M4()), new M4()), new M4());
  ts.attributes = m.attributes;
  ts.modelName = m.name;
  ts.modelId = m.id;
  scene.primitives.add(ts);
  return { obj: ts, sphere: () => ts.boundingSphere };
}
async function loadModel(m) {
  if (m.ionAssetId) {
    try {
      return await loadIonTileset(m);
    } catch (e) {
      console.warn(`${m.id}: bukan 3D Tiles (${e.message}), mencoba sebagai glTF`);
      const res = await Cesium.IonResource.fromAssetId(m.ionAssetId);
      return await loadGltf(m, res);
    }
  }
  if (m.type === '3dtiles') {
    const ts = await Cesium.Cesium3DTileset.fromUrl(m.url, { maximumScreenSpaceError: m.sse || 8, shadows: Cesium.ShadowMode.ENABLED });
    if (m.heightOffset) {
      const c = Cartographic.fromCartesian(ts.boundingSphere.center);
      const a = Cartesian3.fromRadians(c.longitude, c.latitude, 0), b = Cartesian3.fromRadians(c.longitude, c.latitude, m.heightOffset);
      ts.modelMatrix = Cesium.Matrix4.fromTranslation(Cartesian3.subtract(b, a, new Cartesian3()));
    }
    scene.primitives.add(ts);
    return { obj: ts, sphere: () => ts.boundingSphere };
  }
  return loadGltf(m, m.url);
}
const loaded = {};

/* 3D target pulse ring effect */
function pulseTarget(lon, lat, maxRadius = 85) {
  if (prefersReducedMotion()) return;
  viewer.entities.removeById('focus-pulse');
  const start = performance.now();
  const dur = 1400;
  const rProp = new Cesium.CallbackProperty(() => {
    const u = Math.min(1, (performance.now() - start) / dur);
    const e = 1 - Math.pow(1 - u, 3);
    return 12 + (maxRadius - 12) * e;
  }, false);
  const cProp = new Cesium.CallbackProperty(() => {
    const u = Math.min(1, (performance.now() - start) / dur);
    return BLUE.withAlpha(0.55 * (1 - u));
  }, false);

  viewer.entities.add({
    id: 'focus-pulse',
    position: Cartesian3.fromDegrees(lon, lat),
    ellipse: {
      semiMajorAxis: rProp,
      semiMinorAxis: rProp,
      material: new Cesium.ColorMaterialProperty(cProp),
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
    }
  });
  setTimeout(() => viewer.entities.removeById('focus-pulse'), dur + 60);
}

/* Penerbangan kamera mulus */
const lerpN = (a, b, u) => a + (b - a) * u;
const smootherN = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (u * (u * 6 - 15) + 10); };
let flight = null;

function focusPoint() {
  const mid = new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
  return globe.pick(camera.getPickRay(mid), scene) || camera.pickEllipsoid(mid, Cesium.Ellipsoid.WGS84);
}
function lookState(target) {
  const inv = Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(target), new Cesium.Matrix4());
  const o = Cesium.Matrix4.multiplyByPoint(inv, camera.positionWC, new Cartesian3());
  const range = Cartesian3.magnitude(o);
  return { range, pitch: Math.asin(Cesium.Math.clamp(-o.z / range, -1, 1)), heading: Math.atan2(-o.x, -o.y) };
}
function cancelFlight() { if (flight) flight.cancel(); }

function smoothFlyTo(target, o = {}) {
  cancelFlight();
  if (typeof orbitStopFn === 'function') orbitStopFn();
  if (scene.mode !== Cesium.SceneMode.SCENE3D) {
    camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, o.range || 500), { duration: o.duration ?? 1.5 });
    return Promise.resolve(false);
  }
  const c0 = focusPoint() || Cartesian3.fromRadians(camera.positionCartographic.longitude, camera.positionCartographic.latitude, 0);
  const s0 = lookState(c0);
  const g0 = Cartographic.fromCartesian(c0), g1 = Cartographic.fromCartesian(target);
  const s1 = { heading: o.heading ?? s0.heading, pitch: o.pitch ?? rad(-40), range: o.range ?? 500 };
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const dLon = wrap(g1.longitude - g0.longitude), dHd = wrap(s1.heading - s0.heading);
  const d = Cartesian3.distance(c0, target);
  const lr0 = Math.log(s0.range), lr1 = Math.log(s1.range);
  const peak = Math.max(s0.range, s1.range, d * 0.55);
  const arc = peak > Math.max(s0.range, s1.range) * 1.05 ? Math.log(peak) - (lr0 + lr1) / 2 : 0;
  const dur = (o.duration ?? Math.min(5, Math.max(1.6, 1.3 + 0.35 * Math.abs(lr0 - lr1) + 0.35 * Math.log10(1 + d / 100)))) * 1000;
  const sse0 = globe.maximumScreenSpaceError;
  globe.maximumScreenSpaceError = Math.max(sse0, 3);

  return new Promise(resolve => {
    let prog = 0, last = null, done = false;
    const place = f => {
      const e = smootherN(f);
      camera.lookAt(
        Cartesian3.fromRadians(g0.longitude + dLon * e, lerpN(g0.latitude, g1.latitude, e), lerpN(g0.height, g1.height, e)),
        new HeadingPitchRange(s0.heading + dHd * e, lerpN(s0.pitch, s1.pitch, e), Math.exp(lerpN(lr0, lr1, e) + arc * Math.sin(Math.PI * e))));
    };
    const end = ok => {
      if (done) return; done = true;
      scene.preRender.removeEventListener(step);
      canvas.removeEventListener('pointerdown', cancel, true);
      canvas.removeEventListener('wheel', cancel, true);
      document.removeEventListener('keydown', onKey);
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      globe.maximumScreenSpaceError = sse0;
      flight = null;
      resolve(ok);
    };
    const cancel = () => end(false);
    const onKey = e => { if (e.key === 'Escape') cancel(); };
    const step = () => {
      const now = performance.now(), dt = last === null ? 0 : Math.min(now - last, 50);
      last = now; prog += dt / dur; place(Math.min(1, prog)); if (prog >= 1) end(true);
    };
    flight = { cancel };
    canvas.addEventListener('pointerdown', cancel, true);
    canvas.addEventListener('wheel', cancel, true);
    document.addEventListener('keydown', onKey);
    scene.preRender.addEventListener(step);
  });
}
function flyToSphere(s, o = {}) {
  const c = Cartographic.fromCartesian(s.center);
  pulseTarget(deg(c.longitude), deg(c.latitude), Math.max(s.radius * 1.15, 55));
  return smoothFlyTo(s.center, { range: o.range ?? Math.max(s.radius * 2.6, 120), pitch: o.pitch ?? rad(-35), heading: o.heading, duration: o.duration });
}
function flyToRect(rect) {
  const s = Cesium.BoundingSphere.fromRectangle3D(rect, Cesium.Ellipsoid.WGS84, 0);
  return smoothFlyTo(s.center, { range: s.radius * 2.2, pitch: rad(-60) });
}

/* Panel layer */
let uid = 0;
const layersPane = $('#tabLayers');
const radioGroups = new Map();

function group(title) {
  const g = el('div', { className: 'group' }, el('h2', {}, title));
  layersPane.append(g);
  return g;
}

function layerRow(g, { type, name, label, checked, onChange, flyTo }) {
  const id = 'c' + (uid++);
  const input = el('input', { type, name: name || id, id, checked });
  const st = el('span', { className: 'status' });
  const row = el('div', { className: `row${checked ? ' is-active' : ''}` },
    el('label', { htmlFor: id }, input, el('span', { title: label }, label)), st);

  if (type === 'radio' && name) {
    if (!radioGroups.has(name)) radioGroups.set(name, []);
    radioGroups.get(name).push({ input, row });
  }

  input.addEventListener('change', () => {
    if (type === 'radio') {
      if (!input.checked) return;
      (radioGroups.get(name) || []).forEach(item => item.row.classList.toggle('is-active', item.input.checked));
    } else {
      row.classList.toggle('is-active', input.checked);
    }
    onChange(input.checked);
  });

  if (flyTo) {
    const b = el('button', {
      className: 'go',
      type: 'button',
      title: 'Zoom ke ' + label,
      'aria-label': 'Zoom ke ' + label,
      innerHTML: ICON_GO
    });
    b.addEventListener('click', flyTo);
    row.append(b);
  }
  g.append(row);
  return { input, st, row };
}

function buildOpacityControl(parentGroup, initialAlpha, visible, onAlpha) {
  const wrap = el('div', { className: `opacity-wrap${visible ? '' : ' is-hidden'}` });
  const inner = el('div', { className: 'opacity' });
  const valOut = el('span', { className: 'opacity-val', textContent: Math.round(initialAlpha * 100) + '%' });
  const rng = el('input', {
    type: 'range', min: 0, max: 1, step: 0.05, value: initialAlpha,
    'aria-label': 'Opasitas layer'
  });
  syncRangeVisual(rng, valOut, v => Math.round(v * 100) + '%');
  attachScrubFeedback(rng, valOut);
  rng.addEventListener('input', () => {
    const v = +rng.value;
    syncRangeVisual(rng, valOut, x => Math.round(x * 100) + '%');
    onAlpha(v);
  });
  inner.append(
    el('div', { className: 'opacity-head' }, el('span', { textContent: 'Opasitas' }), valOut),
    rng
  );
  wrap.append(inner);
  parentGroup.append(wrap);
  return {
    setVisible: show => {
      wrap.classList.toggle('is-hidden', !show);
      rng.disabled = !show;
    }
  };
}

function homeTarget() {
  const h = C.home, [a, b, c, d] = C.orthophoto.bboxUTM;
  let e = h.e, n = h.n;
  if (e == null || n == null) {
    if (c > a && d > b) { e = (a + c) / 2; n = (b + d) / 2; }
    else { const m = [...C.models.lod3, ...C.models.lod1].find(x => x.anchor); if (m) { e = m.anchor.e; n = m.anchor.n; } }
  }
  return e ? utmToLL(e, n) : null;
}

function goHome(duration = 2) {
  const t = homeTarget();
  if (!t) return;
  const target = Cartesian3.fromDegrees(t[0], t[1], 0), range = C.home.range || 2500;
  const pitch = rad(C.home.pitchDeg || -45), heading = rad(C.home.headingDeg || 0);
  if (duration === 0) {
    camera.lookAt(target, new HeadingPitchRange(heading, pitch, range));
    camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    return;
  }
  smoothFlyTo(target, { range, pitch, heading, duration });
}

/* Animasi pembuka */
function waitGlobeTiles(maxMs, minMs) {
  return new Promise(res => {
    const t0 = performance.now(); let seen = false, settled = false;
    const finish = () => {
      if (settled) return; settled = true; off(); clearTimeout(to);
      setTimeout(res, Math.max(0, minMs - (performance.now() - t0)));
    };
    const off = globe.tileLoadProgressEvent.addEventListener(n => { if (n > 0) seen = true; else if (seen) finish(); });
    const to = setTimeout(finish, maxMs);
  });
}

function positionEarthStart() {
  const I = C.intro || {};
  const R0 = I.startRange || 24000000;
  const startLon = I.startLon ?? 0, startLat = I.startLat ?? 0;
  camera.lookAt(Cartesian3.fromDegrees(startLon, startLat, 0), new HeadingPitchRange(0, -Math.PI / 2, R0));
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}

function playIntro() {
  const I = C.intro || {}, t = homeTarget();
  if (I.enabled === false || !t || prefersReducedMotion()) return Promise.resolve(false);

  const dur = (I.durationSec || 10) * 1000;
  const R0 = I.startRange || 24000000, R1 = C.home.range || 2500;
  const startLon = I.startLon ?? 0, startLat = I.startLat ?? 0, lon1 = t[0], lat1 = t[1];
  const dLon = ((lon1 - startLon + 540) % 360) - 180;
  const zk = I.zoomEase ?? 1.6, ca = I.rotationCoupling ?? 0.95;
  const hd1 = rad(C.home.headingDeg || 0), pt1 = rad(C.home.pitchDeg || -45);

  const clamp01 = x => Math.min(1, Math.max(0, x));
  const lerp = (a, b, u) => a + (b - a) * u;
  const smooth = (a, b, x) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };
  const smoother = x => { const u = clamp01(x); return u * u * u * (u * (u * 6 - 15) + 10); };

  const place = f => {
    const g = smoother(Math.pow(f, zk));
    const range = R0 * Math.pow(R1 / R0, g);
    const r = 1 - Math.pow((range - R1) / (R0 - R1), ca);
    camera.lookAt(Cartesian3.fromDegrees(startLon + dLon * r, lerp(startLat, lat1, r), 0),
      new HeadingPitchRange(lerp(0, hd1, smooth(0.5, 1, g)), lerp(-Math.PI / 2, pt1, smooth(0.35, 1, g)), range));
  };

  const ctrl = scene.screenSpaceCameraController, inputsOn = ctrl.enableInputs;
  const sse0 = globe.maximumScreenSpaceError;
  ctrl.enableInputs = false;
  globe.maximumScreenSpaceError = I.motionSSE ?? 4;
  document.body.classList.add('intro-run');
  place(0);

  return waitGlobeTiles(2200, 250).then(() => new Promise(resolve => {
    const skip = el('button', { className: 'intro-skip', type: 'button', textContent: 'Lewati animasi' });
    $('.stage').append(skip);
    let prog = 0, last = null, done = false;
    const onKey = e => { if (e.key === 'Escape') finish(); };
    const finish = () => {
      if (done) return; done = true;
      scene.preRender.removeEventListener(step);
      document.removeEventListener('keydown', onKey);
      place(1); camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      ctrl.enableInputs = inputsOn; globe.maximumScreenSpaceError = sse0; skip.remove();
      document.body.classList.remove('intro-run');
      resolve(true);
    };
    const step = () => {
      const now = performance.now();
      const dt = last === null ? 0 : Math.min(now - last, 50);
      last = now; prog += dt / dur;
      const f = Math.min(1, prog); place(f); if (f >= 1) finish();
    };
    skip.addEventListener('click', finish);
    document.addEventListener('keydown', onKey);
    scene.preRender.addEventListener(step);
  }));
}

function buildLayerPanel() {
  let g = group('Peta Global');
  const bm = [...C.basemaps, { id: 'none', name: 'Tanpa peta dasar' }];
  bm.forEach(b => layerRow(g, {
    type: 'radio', name: 'basemap', label: b.name, checked: b.id === C.defaultBasemap,
    onChange: () => setBasemap(b.id)
  }));

  g = group('Orthophoto IKN');
  if (orthoLayer) {
    let orthoOp;
    const orthoRow = layerRow(g, {
      type: 'checkbox', label: C.orthophoto.name, checked: true,
      onChange: v => {
        fadeLayer(orthoLayer, v, orthoTargetAlpha);
        orthoOp?.setVisible(v);
      },
      flyTo: () => flyToRect(orthoRect)
    });
    orthoOp = buildOpacityControl(g, 1, true, v => {
      orthoTargetAlpha = v;
      if (orthoLayer.show) orthoLayer.alpha = v;
    });
    orthoUiControl = { row: orthoRow, op: orthoOp };
  } else {
    g.append(el('p', { className: 'hint' }, 'Isi orthophoto.bboxUTM di config.js untuk mengaktifkan layer ini.'));
  }

  if (classLayer) {
    const kc = C.classification;
    g = group('Tutupan Lahan');
    let classOp;
    layerRow(g, {
      type: 'checkbox', label: kc.name, checked: classLayer.show,
      onChange: v => {
        fadeLayer(classLayer, v, classTargetAlpha);
        classOp?.setVisible(v);
        if (window.TwinLegend) window.TwinLegend.setVisible(v);
      },
      flyTo: () => flyToRect(classRect)
    });
    classOp = buildOpacityControl(g, classTargetAlpha, classLayer.show, v => {
      classTargetAlpha = v;
      if (classLayer.show) classLayer.alpha = v;
    });
  }

  g = group('Model Permukaan');
  const tr = ['dtm'].filter(k => C.terrain[k]).map(k => [k, C.terrain[k].name || k.toUpperCase()]);
  tr.push(['none', 'Tanpa Terrain']);
  tr.forEach(([k, label]) => layerRow(g, {
    type: 'radio', name: 'terrain', label, checked: k === C.terrain.default,
    onChange: () => setTerrain(k)
  }));

  [['Bangunan Ikonik', C.models.lod3], ['Bangunan Lainnya', C.models.lod1]].forEach(([title, list]) => {
    g = group(title);
    if (!list.length) g.append(el('p', { className: 'hint' }, 'Belum ada model.'));
    list.forEach(m => {
      const r = layerRow(g, {
        type: 'checkbox', label: m.name, checked: true,
        onChange: v => {
          if (loaded[m.id]) loaded[m.id].obj.show = v;
          if (!v && activeBuildingId === m.id) closePopup();
        },
        flyTo: () => {
          if (!loaded[m.id]) return;
          flyToSphere(loaded[m.id].sphere());
          if (C.models.lod3.includes(m)) openBuildingInspector(m, loaded[m.id]);
        }
      });
      if (C.models.lod3.includes(m)) {
        const setHover = on => window.TwinLabels?.hover(on ? m.id : null);
        r.row.addEventListener('pointerenter', () => setHover(true));
        r.row.addEventListener('pointerleave', () => setHover(false));
      }
      r.row.setAttribute('aria-busy', 'true');
      r.st.replaceChildren(el('span', { className: 'skeleton-pill', 'aria-label': 'Memuat model' }));
      m._ui = r;
    });
  });
}

async function loadAllModels() {
  const all = [...C.models.lod3, ...C.models.lod1];
  await Promise.all(all.map(async m => {
    try {
      loaded[m.id] = await loadModel(m);
      loaded[m.id].obj.show = m._ui.input.checked;
      if (C.models.lod3.includes(m) && window.TwinLabels) window.TwinLabels.add(m, loaded[m.id]);
      m._ui.row.removeAttribute('aria-busy');
      m._ui.st.className = 'status is-ready';
      m._ui.st.textContent = 'Aktif';
    } catch (e) {
      m._ui.row.removeAttribute('aria-busy');
      m._ui.st.className = 'status err';
      m._ui.st.textContent = 'Gagal';
      m._ui.st.title = String(e.message || e);
      console.error(m.id, e);
    }
  }));
}

/* Tabs (sliding indicator & keyboard navigation) */
const tabBtns = $$('.tab');
const tabIndicator = $('.tab-indicator');
function activateTab(t) {
  const idx = tabBtns.indexOf(t);
  tabBtns.forEach((x, i) => {
    const active = x === t;
    x.classList.toggle('active', active);
    x.setAttribute('aria-selected', String(active));
    x.setAttribute('tabindex', active ? '0' : '-1');
    if (active && tabIndicator) tabIndicator.style.transform = `translateX(${i * 100}%)`;
  });
  $$('.tabpane').forEach(p => {
    const active = p.id === t.dataset.tab;
    p.classList.toggle('active', active);
    p.hidden = !active;
  });
}
tabBtns.forEach((t, idx) => {
  t.addEventListener('click', () => activateTab(t));
  t.addEventListener('keydown', e => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabBtns.length;
    if (e.key === 'ArrowLeft') next = (idx - 1 + tabBtns.length) % tabBtns.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabBtns.length - 1;
    tabBtns[next].focus();
    activateTab(tabBtns[next]);
  });
});

/* Sidebar drawer & mobile backdrop */
const sidebarEl = $('#sidebar');
const sidebarBtn = $('#btnSidebar');
const backdropEl = $('#sidebarBackdrop');
const isMobileLayout = () => window.matchMedia('(max-width: 760px)').matches;

function setSidebarOpen(open) {
  sidebarEl.classList.toggle('closed', !open);
  sidebarBtn.setAttribute('aria-expanded', String(open));
  if (isMobileLayout() && open) {
    backdropEl.hidden = false;
    requestAnimationFrame(() => backdropEl.classList.add('is-open'));
  } else {
    backdropEl.classList.remove('is-open');
    setTimeout(() => { if (!backdropEl.classList.contains('is-open')) backdropEl.hidden = true; }, 320);
  }
  setTimeout(() => viewer.resize(), 330);
}
if (isMobileLayout()) setSidebarOpen(false);
sidebarBtn.addEventListener('click', () => setSidebarOpen(sidebarEl.classList.contains('closed')));
backdropEl.addEventListener('click', () => setSidebarOpen(false));
window.addEventListener('resize', () => {
  if (!isMobileLayout()) {
    backdropEl.classList.remove('is-open');
    backdropEl.hidden = true;
  } else if (!sidebarEl.classList.contains('closed')) {
    backdropEl.hidden = false;
    backdropEl.classList.add('is-open');
  }
});

/* Toolbar & camera presets */
$('#btnHome').addEventListener('click', () => goHome(1.5));
$('#btnZoomIn').addEventListener('click', () => camera.zoomIn(camera.positionCartographic.height * 0.4));
$('#btnZoomOut').addEventListener('click', () => camera.zoomOut(camera.positionCartographic.height * 0.6));
$('#btnFull').addEventListener('click', () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
$('#btnMode').addEventListener('click', () => scene.mode === Cesium.SceneMode.SCENE3D ? scene.morphTo2D(0.6) : scene.morphTo3D(0.6));
scene.morphComplete.addEventListener(() => { $('#btnMode').textContent = scene.mode === Cesium.SceneMode.SCENE3D ? '3D' : '2D'; });

function centerPoint() { return globe.pick(camera.getPickRay(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2)), scene); }
function tilt(pitch) {
  const c = centerPoint(); if (!c) return;
  smoothFlyTo(c, { range: Cartesian3.distance(camera.position, c), pitch, duration: 1.2 });
}
$('#btnTopDown').addEventListener('click', () => tilt(-Math.PI / 2));
$('#btnOblique').addEventListener('click', () => tilt(rad(-45)));
$('#btnShot').addEventListener('click', () => {
  scene.render();
  const a = el('a', { href: canvas.toDataURL('image/png'), download: 'digital-twin-ikn.png' });
  a.click();
  toast('Tangkapan layar disimpan');
});
$('#compass').addEventListener('click', () => {
  const c = centerPoint(); if (!c) return;
  const s = lookState(c);
  smoothFlyTo(c, { heading: 0, pitch: s.pitch, range: s.range, duration: 0.9 });
});
let lastCompassDeg = -1;
scene.preRender.addEventListener(() => {
  const hd = Math.round(((deg(camera.heading) % 360) + 360) % 360);
  $('#compass svg').style.transform = `rotate(${-deg(camera.heading)}deg)`;
  if (hd !== lastCompassDeg) {
    lastCompassDeg = hd;
    $('#compass').title = `Arahkan kamera ke utara (${String(hd).padStart(3, '0')}°)`;
  }
});

/* Pencahayaan matahari, atmosfer dinamis & preset waktu */
const tz = C.timezoneOffsetHours || 0;
if (scene.fog) scene.fog.enabled = true;

function applyAtmosphere(hr) {
  if (!scene.skyAtmosphere) return;
  let hue = 0, sat = 0, bright = 0, fogD = 0.00018;
  if (hr >= 16.5 && hr <= 19.2) {
    const w = 1 - Math.abs(hr - 17.85) / 1.35;
    hue = -0.05 * w;
    sat = 0.14 * w;
    bright = -0.08 * w;
    fogD = 0.00024;
  } else if (hr >= 5.5 && hr < 8.5) {
    const w = 1 - Math.abs(hr - 7) / 1.5;
    hue = -0.02 * w;
    sat = 0.08 * w;
    bright = 0.04 * w;
    fogD = 0.00022;
  } else if (hr < 5.5 || hr > 19.2) {
    bright = -0.22;
    sat = -0.1;
    fogD = 0.00026;
  }
  scene.skyAtmosphere.hueShift = hue;
  scene.skyAtmosphere.saturationShift = sat;
  scene.skyAtmosphere.brightnessShift = bright;
  if (scene.fog) scene.fog.density = fogD;
}

function sunPhaseLabel(hr) {
  if (hr < 5) return 'Dini Hari';
  if (hr < 10) return 'Pagi';
  if (hr < 14.5) return 'Siang';
  if (hr < 17.5) return 'Sore';
  if (hr < 19) return 'Senja';
  return 'Malam';
}
function applyTime() {
  const rng = $('#rngHour'), hr = +rng.value, d = new Date();
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + (hr - tz) * 3600e3;
  viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(t));
  applyAtmosphere(hr);
  syncRangeVisual(rng, $('#outHour'), v => {
    const hh = String(Math.floor(v) % 24).padStart(2, '0');
    const mm = String(Math.round((v % 1) * 60)).padStart(2, '0');
    return `${hh}:${mm} · ${sunPhaseLabel(v)}`;
  });
  $$('[data-sun-hour]').forEach(btn => {
    btn.classList.toggle('is-active', Math.abs(Number(btn.dataset.sunHour) - hr) < 0.01);
  });
}
attachScrubFeedback($('#rngHour'), $('#outHour'));
$('#rngHour').addEventListener('input', applyTime);
$('#chkShadow').addEventListener('change', e => {
  viewer.shadows = e.target.checked;
  globe.enableLighting = e.target.checked;
});
$$('[data-sun-hour]').forEach(btn => {
  btn.addEventListener('click', () => {
    $('#rngHour').value = btn.dataset.sunHour;
    const chk = $('#chkShadow');
    if (!chk.checked) {
      chk.checked = true;
      viewer.shadows = true;
      globe.enableLighting = true;
    }
    applyTime();
  });
});
applyTime();

/* Cursor telemetry & copy */
function pickPos(p) {
  let c = scene.pickPositionSupported ? scene.pickPosition(p) : undefined;
  if (!Cesium.defined(c)) c = globe.pick(camera.getPickRay(p), scene);
  return c;
}
let lastMove = 0, lastCursorText = '';
const handler = new Cesium.ScreenSpaceEventHandler(canvas);
handler.setInputAction(mv => {
  const now = performance.now(); if (now - lastMove < 60) return; lastMove = now;
  if (!M.mode && !document.body.classList.contains('is-welcome')) {
    const hoverPick = scene.pick(mv.endPosition);
    let hoverId = null, interactive = false;
    if (hoverPick instanceof Cesium.Cesium3DTileFeature) {
      hoverId = hoverPick.primitive && hoverPick.primitive.modelId;
      interactive = true;
    } else if (hoverPick && hoverPick.id) {
      if (hoverPick.id instanceof Cesium.Entity) {
        interactive = Boolean(hoverPick.id.id && (String(hoverPick.id.id).startsWith('wx:') || String(hoverPick.id.id).startsWith('aq:') || String(hoverPick.id.id).startsWith('rp:')));
      } else if (hoverPick.id.name) {
        hoverId = hoverPick.id.id;
        interactive = true;
      }
    }
    canvas.style.cursor = interactive ? 'pointer' : '';
    window.TwinLabels?.hover(hoverId);
  }
  const c = pickPos(mv.endPosition);
  if (M.cur && !M.cur.done) M.cur.hover = c || null;
  if (!c) return;
  const g = Cartographic.fromCartesian(c), lon = deg(g.longitude), lat = deg(g.latitude), [e, n] = llToUTM(lon, lat);
  const llTxt = `Lon ${fmt(lon, 6)}, Lat ${fmt(lat, 6)}`;
  const utmTxt = `E ${fmt(e, 1)}, N ${fmt(n, 1)} (${LOCAL})`;
  lastCursorText = `${llTxt} | ${utmTxt}`;
  $('#stLonLat').textContent = llTxt;
  $('#stUTM').textContent = utmTxt;
  $('#stElev').textContent = `Tinggi ${fmt(g.height, 1)} m`;
}, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

$('#btnCopyCoords').addEventListener('click', async () => {
  if (!lastCursorText) return toast('Arahkan kursor ke peta untuk membaca koordinat');
  try {
    await navigator.clipboard.writeText(lastCursorText);
    toast('Koordinat disalin ke papan klip');
  } catch (_) {
    toast(lastCursorText);
  }
});

let lastScale = 0;
scene.postRender.addEventListener(() => {
  const now = performance.now(); if (now - lastScale < 300) return; lastScale = now;
  $('#stCam').textContent = `Kamera ${fmt(camera.positionCartographic.height, 0)} m`;
  const w = canvas.clientWidth, h = canvas.clientHeight, x = Math.floor(w / 2);
  const a = globe.pick(camera.getPickRay(new Cartesian2(x, h - 10)), scene), b = globe.pick(camera.getPickRay(new Cartesian2(x + 100, h - 10)), scene);
  if (!a || !b) { $('#scaleText').textContent = ''; return; }
  const mpp = Cartesian3.distance(a, b) / 100, target = mpp * 120, p = 10 ** Math.floor(Math.log10(target));
  const nice = [5, 2, 1].find(k => k * p <= target) * p;
  $('#scaleBar').style.width = (nice / mpp) + 'px';
  $('#scaleText').textContent = nice >= 1000 ? (nice / 1000) + ' km' : nice + ' m';
});

/* Pencarian koordinat */
const searchInput = $('#searchInput');
const searchClear = $('#btnSearchClear');
searchInput.addEventListener('input', () => { searchClear.hidden = searchInput.value.length === 0; });
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.hidden = true;
  searchInput.focus();
});

$('#searchForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const v = searchInput.value.trim().split(/[\s,;]+/).map(Number);
  if (v.length < 2 || v.some(isNaN)) return toast('Format valid: lon, lat atau E, N (UTM)');
  const [lon, lat] = (Math.abs(v[0]) > 360 || Math.abs(v[1]) > 360) ? utmToLL(v[0], v[1]) : v;
  viewer.entities.removeById('search-pin');
  viewer.entities.add({
    id: 'search-pin',
    position: Cartesian3.fromDegrees(lon, lat),
    point: {
      pixelSize: 11, color: WHITE, outlineColor: BLUE, outlineWidth: 3,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Infinity
    }
  });
  pulseTarget(lon, lat, 75);
  smoothFlyTo(Cartesian3.fromDegrees(lon, lat), { range: 400, pitch: rad(-45) });
});

/* Building & feature inspector popup */
let popupCloseTimer = null;
let activeBuildingId = null;
let lastPopupOpener = null;

function closePopup(restoreFocus = false) {
  const p = $('#popup');
  if (p.hidden) return;
  p.classList.remove('is-open');
  activeBuildingId = null;
  if (window.TwinLabels) window.TwinLabels.select(null);
  clearTimeout(popupCloseTimer);
  const finish = () => { p.hidden = true; };
  if (prefersReducedMotion()) finish();
  else popupCloseTimer = setTimeout(finish, 240);
  if (restoreFocus && lastPopupOpener && typeof lastPopupOpener.focus === 'function') {
    lastPopupOpener.focus();
  }
  lastPopupOpener = null;
}

function showPopup(title, rows, opts = {}) {
  const p = $('#popup');
  clearTimeout(popupCloseTimer);
  p.replaceChildren();
  activeBuildingId = opts.buildingId || null;
  lastPopupOpener = opts.opener || null;
  if (window.TwinLabels) window.TwinLabels.select(activeBuildingId);

  const close = el('button', { className: 'popup-close', type: 'button', title: 'Tutup informasi', 'aria-label': 'Tutup dialog informasi', innerHTML: ICON_CLOSE });
  close.addEventListener('click', () => closePopup(true));

  const head = el('header', { className: 'popup-head' },
    el('h3', { id: 'popupTitle', className: 'popup-title', textContent: title }),
    close
  );

  const table = el('table', { className: 'kv' });
  rows.forEach(([k, v]) => table.append(el('tr', {}, el('td', { textContent: k }), el('td', { textContent: String(v) }))));
  const body = el('div', { className: 'popup-body' }, table);
  p.append(head, body);

  if (opts.flyFn || opts.copyText) {
    const actions = el('div', { className: 'popup-actions' });
    if (opts.flyFn) {
      const flyBtn = el('button', { type: 'button', className: 'btn primary-soft', textContent: 'Fokus Kamera' });
      flyBtn.addEventListener('click', opts.flyFn);
      actions.append(flyBtn);
    }
    if (opts.copyText) {
      const copyBtn = el('button', { type: 'button', className: 'btn', textContent: 'Salin Koordinat' });
      copyBtn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(opts.copyText); toast('Koordinat objek disalin'); }
        catch (_) { toast(opts.copyText); }
      });
      actions.append(copyBtn);
    }
    p.append(actions);
  }

  p.hidden = false;
  requestAnimationFrame(() => p.classList.add('is-open'));
}

function openBuildingInspector(m, entry, opener = null) {
  const [lon, lat] = utmToLL(m.anchor.e, m.anchor.n);
  const rows = Object.entries(m.attributes || {}).map(([k, v]) => [k, v]);
  if (window.TwinSim?.getBuildingStatusRows) {
    rows.push(...window.TwinSim.getBuildingStatusRows(m.id));
  }
  rows.push(['Lon / Lat', `${fmt(lon, 6)}, ${fmt(lat, 6)}`]);
  rows.push(['E / N (UTM)', `${fmt(m.anchor.e, 1)}, ${fmt(m.anchor.n, 1)}`]);
  const copyText = `${fmt(lon, 6)}, ${fmt(lat, 6)} | E ${fmt(m.anchor.e, 1)}, N ${fmt(m.anchor.n, 1)}`;
  showPopup(m.name, rows, {
    kicker: 'Bangunan IKN · LOD 3',
    buildingId: m.id,
    opener,
    copyText,
    flyFn: () => flyToSphere(entry.sphere())
  });
}

function onClickInfo(pos) {
  const pick = scene.pick(pos), c = pickPos(pos);
  let title = 'Titik Terpilih', kicker = 'Koordinat Spasial', buildingId = null, flyFn = null, copyText = null;
  const rows = [];
  if (pick instanceof Cesium.Entity || (pick && pick.id instanceof Cesium.Entity)) return;

  if (pick instanceof Cesium.Cesium3DTileFeature) {
    const ts = pick.primitive;
    title = (ts && ts.modelName) || (pick.hasProperty('name') && pick.getProperty('name')) || 'Bangunan';
    buildingId = ts && ts.modelId;
    kicker = 'Bangunan 3D';
    Object.entries((ts && ts.attributes) || {}).forEach(([k, v]) => rows.push([k, v]));
    pick.getPropertyIds().slice(0, 25).forEach(k => rows.push([k, pick.getProperty(k)]));
  } else if (pick && pick.id && pick.id.name) {
    title = pick.id.name;
    buildingId = pick.id.id;
    kicker = 'Model Bangunan 3D';
    Object.entries(pick.id.attributes || {}).forEach(([k, v]) => rows.push([k, v]));
    const node = pick.detail && pick.detail.node && pick.detail.node.name;
    if (node) rows.push(['Elemen', node]);
  }
  if (c) {
    const g = Cartographic.fromCartesian(c), lon = deg(g.longitude), lat = deg(g.latitude), [e, n] = llToUTM(lon, lat);
    if (buildingId && window.TwinSim?.getBuildingStatusRows) {
      rows.push(...window.TwinSim.getBuildingStatusRows(buildingId));
    }
    rows.push(['Lon / Lat', `${fmt(lon, 6)}, ${fmt(lat, 6)}`], ['E / N', `${fmt(e, 1)}, ${fmt(n, 1)}`], ['Tinggi elipsoid', fmt(g.height, 2) + ' m']);
    copyText = `${fmt(lon, 6)}, ${fmt(lat, 6)} | E ${fmt(e, 1)}, N ${fmt(n, 1)}`;
    pulseTarget(lon, lat, 45);
    flyFn = () => smoothFlyTo(c, { range: 260, pitch: rad(-38) });
  }
  showPopup(title, rows, { kicker, buildingId, flyFn, copyText });
}

/* Pengukuran spasial, profil elevasi DTM, dan garis pandang 3D */
const M = { mode: null, cur: null };
const geod = new Cesium.EllipsoidGeodesic();
const carto = c => Cartographic.fromCartesian(c);
const measureEntities = [];
let profileHoverEntity = null;

function addMeasureEntity(opts) {
  const ent = viewer.entities.add(opts);
  measureEntities.push(ent);
  return ent;
}

function clearMeasureEntities() {
  measureEntities.forEach(ent => viewer.entities.remove(ent));
  measureEntities.length = 0;
  if (profileHoverEntity) {
    viewer.entities.remove(profileHoverEntity);
    profileHoverEntity = null;
  }
}

function horiz(a, b) {
  const A = carto(a), B = carto(b);
  geod.setEndPoints(A, B);
  return geod.surfaceDistance;
}

function describe(m) {
  const pts = (m.hover && !m.done) ? [...m.pts, m.hover] : m.pts;
  if (m.mode === 'dist' && pts.length > 1) {
    let d3 = 0, d2 = 0;
    for (let i = 1; i < pts.length; i++) {
      d3 += Cartesian3.distance(pts[i - 1], pts[i]);
      d2 += horiz(pts[i - 1], pts[i]);
    }
    return `Jarak miring ${fmt(d3)} m\nJarak datar ${fmt(d2)} m`;
  }
  if (m.mode === 'area' && pts.length > 2) {
    const u = pts.map(c => { const g = carto(c); return llToUTM(deg(g.longitude), deg(g.latitude)); });
    let s = 0, per = 0;
    u.forEach((p, i) => {
      const q = u[(i + 1) % u.length];
      s += p[0] * q[1] - q[0] * p[1];
      per += Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    return `Luas ${fmt(Math.abs(s) / 2)} m²  (${fmt(Math.abs(s) / 20000, 4)} ha)\nKeliling ${fmt(per)} m`;
  }
  if (m.mode === 'height' && pts.length > 1) {
    const h = pts.map(c => carto(c).height);
    return `Beda tinggi ${fmt(Math.abs(h[1] - h[0]))} m\nJarak datar ${fmt(horiz(pts[0], pts[1]))} m`;
  }
  if (m.mode === 'profile' && pts.length > 1) {
    let d2 = 0;
    for (let i = 1; i < pts.length; i++) d2 += horiz(pts[i - 1], pts[i]);
    return `Jalur profil ${fmt(d2)} m`;
  }
  if (m.mode === 'los') {
    return pts.length > 1 ? `Jarak pandang ${fmt(horiz(pts[0], pts[1]))} m` : 'Klik titik target';
  }
  return 'Klik titik berikutnya';
}

function newMeasure(first) {
  const m = { mode: M.mode, pts: [first], hover: null, done: false };
  const pos = () => (m.hover && !m.done) ? [...m.pts, m.hover] : m.pts;
  const P = Cesium.CallbackProperty;
  const strokeColor = m.mode === 'profile' ? TEAL : BLUE.brighten(0.15, new Color());
  const common = { width: 3, material: strokeColor, depthFailMaterial: WHITE.withAlpha(0.85) };

  if (m.mode === 'area') {
    addMeasureEntity({ polygon: { hierarchy: new P(() => new Cesium.PolygonHierarchy(pos()), false), material: BLUE.withAlpha(0.32), perPositionHeight: true } });
    addMeasureEntity({ polyline: { positions: new P(() => pos().length > 2 ? [...pos(), pos()[0]] : pos(), false), ...common } });
  } else if (m.mode !== 'los') {
    addMeasureEntity({ polyline: { positions: new P(pos, false), ...common } });
  } else {
    addMeasureEntity({ polyline: { positions: new P(pos, false), width: 2.5, material: BLUE.withAlpha(0.75) } });
  }

  addMeasureEntity({
    position: new P(() => pos()[pos().length - 1], false),
    label: {
      text: new P(() => describe(m), false),
      font: '600 13px IBM Plex Sans, sans-serif',
      fillColor: WHITE,
      showBackground: true,
      backgroundColor: Color.fromCssColorString('#0F172A').withAlpha(0.92),
      horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
      pixelOffset: new Cartesian2(14, -14),
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    }
  });
  return m;
}

async function samplePathTerrain(pts, steps = 36) {
  const segs = [];
  let totalDist = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = horiz(pts[i - 1], pts[i]);
    segs.push({ a: carto(pts[i - 1]), b: carto(pts[i]), start: totalDist, len: d });
    totalDist += d;
  }
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const targetD = (totalDist * i) / steps;
    const seg = segs.find(s => targetD <= s.start + s.len) || segs[segs.length - 1];
    const u = seg.len > 0 ? Math.min(1, Math.max(0, (targetD - seg.start) / seg.len)) : 0;
    const lon = seg.a.longitude + (seg.b.longitude - seg.a.longitude) * u;
    const lat = seg.a.latitude + (seg.b.latitude - seg.a.latitude) * u;
    const fallbackH = seg.a.height + (seg.b.height - seg.a.height) * u;
    samples.push({ dist: targetD, carto: new Cartographic(lon, lat, fallbackH), fallbackH });
  }
  const hasTerrain = !(scene.terrainProvider instanceof Cesium.EllipsoidTerrainProvider);
  if (hasTerrain) {
    try {
      const sampled = await Cesium.sampleTerrainMostDetailed(scene.terrainProvider, samples.map(s => new Cartographic(s.carto.longitude, s.carto.latitude, 0)));
      sampled.forEach((c, idx) => {
        if (Number.isFinite(c.height)) samples[idx].height = c.height;
        else samples[idx].height = samples[idx].fallbackH;
      });
    } catch (_) {
      samples.forEach(s => { s.height = s.fallbackH; });
    }
  } else {
    samples.forEach(s => { s.height = s.fallbackH; });
  }
  return { totalDist, samples, hasTerrain };
}

function renderProfileChart(container, data) {
  const { totalDist, samples, hasTerrain } = data;
  const heights = samples.map(s => s.height);
  const minH = Math.min(...heights), maxH = Math.max(...heights);
  const spanH = Math.max(1, maxH - minH);
  const W = 264, H = 96, padX = 4, padY = 8;

  const coords = samples.map((s, i) => {
    const x = padX + (i / (samples.length - 1)) * (W - padX * 2);
    const y = padY + (1 - (s.height - minH) / spanH) * (H - padY * 2);
    return { x, y, s };
  });
  const linePts = coords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPts = `${coords[0].x.toFixed(1)},${H - padY} ${linePts} ${coords[coords.length - 1].x.toFixed(1)},${H - padY}`;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'profile-svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('aria-label', 'Grafik profil elevasi terrain');

  const defs = document.createElementNS(svgNS, 'defs');
  const grad = document.createElementNS(svgNS, 'linearGradient');
  grad.id = 'profGrad';
  grad.setAttribute('x1', '0'); grad.setAttribute('y1', '0');
  grad.setAttribute('x2', '0'); grad.setAttribute('y2', '1');
  const st1 = document.createElementNS(svgNS, 'stop');
  st1.setAttribute('offset', '0%'); st1.setAttribute('stop-color', '#0D7A7A'); st1.setAttribute('stop-opacity', '0.36');
  const st2 = document.createElementNS(svgNS, 'stop');
  st2.setAttribute('offset', '100%'); st2.setAttribute('stop-color', '#0D7A7A'); st2.setAttribute('stop-opacity', '0.02');
  grad.append(st1, st2);
  defs.append(grad);

  const area = document.createElementNS(svgNS, 'polygon');
  area.setAttribute('points', areaPts);
  area.setAttribute('fill', 'url(#profGrad)');

  const line = document.createElementNS(svgNS, 'polyline');
  line.setAttribute('points', linePts);
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', 'var(--accent)');
  line.setAttribute('stroke-width', '2');
  line.setAttribute('stroke-linecap', 'round');
  line.setAttribute('stroke-linejoin', 'round');

  const guide = document.createElementNS(svgNS, 'line');
  guide.setAttribute('y1', padY); guide.setAttribute('y2', H - padY);
  guide.setAttribute('stroke', 'var(--primary)');
  guide.setAttribute('stroke-width', '1');
  guide.setAttribute('stroke-dasharray', '3 3');
  guide.style.opacity = '0';

  const dot = document.createElementNS(svgNS, 'circle');
  dot.setAttribute('r', '4');
  dot.setAttribute('fill', 'var(--primary)');
  dot.setAttribute('stroke', '#FFFFFF');
  dot.setAttribute('stroke-width', '1.5');
  dot.style.opacity = '0';

  svg.append(defs, area, line, guide, dot);

  const readout = el('div', { className: 'profile-hover-readout', textContent: 'Arahkan kursor pada grafik untuk melacak titik pada peta' });

  const updateCursor = clientX => {
    const rect = svg.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const idx = Math.min(coords.length - 1, Math.max(0, Math.round(u * (coords.length - 1))));
    const pt = coords[idx];
    guide.setAttribute('x1', pt.x); guide.setAttribute('x2', pt.x); guide.style.opacity = '1';
    dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y); dot.style.opacity = '1';
    readout.textContent = `Jarak ${fmt(pt.s.dist, 1)} m · Elevasi ${fmt(pt.s.height, 2)} m`;
    const worldPos = Cartesian3.fromRadians(pt.s.carto.longitude, pt.s.carto.latitude, pt.s.height + 1.5);
    if (!profileHoverEntity) {
      profileHoverEntity = viewer.entities.add({
        position: worldPos,
        point: { pixelSize: 10, color: TEAL, outlineColor: WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY }
      });
    } else {
      profileHoverEntity.position = worldPos;
    }
  };
  svg.addEventListener('pointermove', e => updateCursor(e.clientX));
  svg.addEventListener('pointerleave', () => {
    guide.style.opacity = '0';
    dot.style.opacity = '0';
    readout.textContent = 'Arahkan kursor pada grafik untuk melacak titik pada peta';
  });

  const stats = el('div', { className: 'profile-stats' },
    el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Panjang Jalur' }), el('span', { className: 'stat-mini-val', textContent: totalDist >= 1000 ? fmt(totalDist / 1000, 2) + ' km' : fmt(totalDist, 1) + ' m' })),
    el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Beda Tinggi' }), el('span', { className: 'stat-mini-val', textContent: fmt(maxH - minH, 2) + ' m' })),
    el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Elevasi Min' }), el('span', { className: 'stat-mini-val', textContent: fmt(minH, 2) + ' m' })),
    el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Elevasi Maks' }), el('span', { className: 'stat-mini-val', textContent: fmt(maxH, 2) + ' m' }))
  );

  container.replaceChildren(
    el('div', { className: 'analysis-head' },
      el('span', { className: 'analysis-title', textContent: 'Profil Elevasi DTM' }),
      el('span', { className: `analysis-badge ${hasTerrain ? 'is-clear' : 'is-blocked'}`, textContent: hasTerrain ? 'DTM Aktif' : 'Elipsoid' })
    ),
    el('div', { className: 'profile-svg-wrap' }, svg, readout),
    stats
  );
  container.hidden = false;
  container.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

async function buildElevationProfile(pts) {
  const card = $('#profileCard');
  card.hidden = false;
  card.replaceChildren(
    el('div', { className: 'analysis-head' }, el('span', { className: 'analysis-title', textContent: 'Profil Elevasi DTM' })),
    el('p', { className: 'hint', textContent: 'Mengambil sampel elevasi terrain...' })
  );
  try {
    const data = await samplePathTerrain(pts, 36);
    renderProfileChart(card, data);
  } catch (e) {
    card.replaceChildren(
      el('div', { className: 'analysis-head' }, el('span', { className: 'analysis-title', textContent: 'Profil Elevasi DTM' })),
      el('p', { className: 'hint', textContent: 'Gagal mengambil profil elevasi: ' + (e.message || e) })
    );
  }
}

async function analyzeLineOfSight(pA, pB) {
  const card = $('#losCard');
  card.hidden = false;
  card.replaceChildren(
    el('div', { className: 'analysis-head' }, el('span', { className: 'analysis-title', textContent: 'Analisis Garis Pandang' })),
    el('p', { className: 'hint', textContent: 'Menghitung visibilitas terhadap terrain...' })
  );

  const gA = carto(pA), gB = carto(pB);
  const startPos = Cartesian3.fromRadians(gA.longitude, gA.latitude, gA.height + 2);
  const endPos = Cartesian3.fromRadians(gB.longitude, gB.latitude, gB.height + 1);
  const data = await samplePathTerrain([pA, pB], 32);

  const h0 = gA.height + 2, h1 = gB.height + 1;
  let blockedAt = null;
  for (let i = 1; i < data.samples.length - 1; i++) {
    const u = i / (data.samples.length - 1);
    const rayH = h0 + (h1 - h0) * u;
    if (data.samples[i].height > rayH + 0.25) {
      blockedAt = { sample: data.samples[i], pos: Cartesian3.fromRadians(data.samples[i].carto.longitude, data.samples[i].carto.latitude, data.samples[i].height) };
      break;
    }
  }

  if (blockedAt) {
    addMeasureEntity({ polyline: { positions: [startPos, blockedAt.pos], width: 3.5, material: TEAL } });
    addMeasureEntity({ polyline: { positions: [blockedAt.pos, endPos], width: 3.5, material: CORAL } });
    addMeasureEntity({ position: blockedAt.pos, point: { pixelSize: 10, color: CORAL, outlineColor: WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY } });
  } else {
    addMeasureEntity({ polyline: { positions: [startPos, endPos], width: 3.5, material: TEAL } });
  }

  const dist = data.totalDist;
  const slopeDeg = dist > 0 ? deg(Math.atan2(h1 - h0, dist)) : 0;
  card.replaceChildren(
    el('div', { className: 'analysis-head' },
      el('span', { className: 'analysis-title', textContent: 'Analisis Garis Pandang' }),
      el('span', { className: `analysis-badge ${blockedAt ? 'is-blocked' : 'is-clear'}`, textContent: blockedAt ? 'Terhalang' : 'Terlihat Penuh' })
    ),
    el('div', { className: 'profile-stats' },
      el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Jarak Pandang' }), el('span', { className: 'stat-mini-val', textContent: fmt(dist, 1) + ' m' })),
      el('div', { className: 'stat-mini' }, el('span', { className: 'stat-mini-label', textContent: 'Sudut Elevasi' }), el('span', { className: 'stat-mini-val', textContent: fmt(slopeDeg, 1) + '°' }))
    ),
    blockedAt
      ? el('p', { className: 'hint', style: 'margin-top:8px', textContent: `Terhalang kontur pada jarak ${fmt(blockedAt.sample.dist, 1)} m dari titik pengamat.` })
      : el('p', { className: 'hint', style: 'margin-top:8px', textContent: 'Garis pandang bebas hambatan dari titik pengamat (+2 m) ke target.' })
  );
  card.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

function addMeasurePoint(c) {
  addMeasureEntity({ position: c, point: { pixelSize: 8, color: WHITE, outlineColor: BLUE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY } });
  if (!M.cur || M.cur.done) M.cur = newMeasure(c);
  else M.cur.pts.push(c);
  if (M.mode === 'height' && M.cur.pts.length === 2) finishMeasure();
  else if (M.mode === 'los' && M.cur.pts.length === 2) {
    finishMeasure();
    setMeasureMode(null);
  }
}

function finishMeasure() {
  if (!M.cur || M.cur.done) return;
  M.cur.done = true;
  M.cur.hover = null;
  if (M.cur.mode === 'profile' && M.cur.pts.length >= 2) buildElevationProfile(M.cur.pts);
  if (M.cur.mode === 'los' && M.cur.pts.length === 2) analyzeLineOfSight(M.cur.pts[0], M.cur.pts[1]);
}

const MODE_LABELS = {
  dist: 'Ukur Jarak',
  area: 'Ukur Luas',
  height: 'Ukur Tinggi',
  profile: 'Profil Elevasi',
  los: 'Garis Pandang'
};
const MODE_HINTS = {
  dist: 'Klik titik jalur, klik kanan selesai',
  area: 'Klik titik poligon, klik kanan selesai',
  height: 'Klik titik dasar lalu titik puncak',
  profile: 'Klik 2+ titik melintasi terrain, lalu Selesai',
  los: 'Klik titik pengamat lalu titik target'
};

function setMeasureMode(mode) {
  finishMeasure();
  M.mode = M.mode === mode ? null : mode;
  M.cur = null;
  $$('[data-measure]').forEach(b => {
    const on = b.dataset.measure === M.mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  canvas.style.cursor = M.mode ? 'crosshair' : '';
  const bar = $('#measureBar');
  if (M.mode) {
    $('#measureBarLabel').textContent = MODE_LABELS[M.mode] || 'Mode Ukur';
    $('.measure-bar-hint').textContent = MODE_HINTS[M.mode] || 'Klik titik pada peta';
    bar.hidden = false;
  } else {
    bar.hidden = true;
  }
}
$$('[data-measure]').forEach(b => b.addEventListener('click', () => setMeasureMode(b.dataset.measure)));
$('#btnFinishMeasure').addEventListener('click', () => {
  finishMeasure();
  setMeasureMode(null);
  toast('Pengukuran selesai');
});
$('#btnCancelMeasure').addEventListener('click', () => setMeasureMode(null));
$('#btnClearMeasure').addEventListener('click', () => {
  setMeasureMode(null);
  M.cur = null;
  clearMeasureEntities();
  $('#profileCard').hidden = true;
  $('#profileCard').replaceChildren();
  $('#losCard').hidden = true;
  $('#losCard').replaceChildren();
  toast('Semua pengukuran dan analisis dihapus');
});

/* Tirai Pembanding Peta (Split-Screen Swipe) */
let swipeActive = false;
let splitRatio = 0.5;
const swipeBtn = $('#btnSwipeToggle');
const swipeDiv = $('#swipeDivider');
const swipeHandle = $('#swipeHandle');

function applySplitRatio(r) {
  splitRatio = Math.min(0.92, Math.max(0.08, r));
  scene.splitPosition = splitRatio;
  swipeDiv.style.left = (splitRatio * 100).toFixed(2) + '%';
  swipeHandle.setAttribute('aria-valuenow', String(Math.round(splitRatio * 100)));
}

function setSwipeActive(on) {
  if (on && !orthoLayer) {
    toast('Layer Orthophoto belum tersedia untuk dibandingkan');
    return;
  }
  swipeActive = on;
  swipeBtn.classList.toggle('on', on);
  swipeBtn.setAttribute('aria-pressed', String(on));
  swipeDiv.hidden = !on;

  if (on) {
    if (!orthoLayer.show) {
      fadeLayer(orthoLayer, true, orthoTargetAlpha);
      if (orthoUiControl) {
        orthoUiControl.row.input.checked = true;
        orthoUiControl.row.row.classList.add('is-active');
        orthoUiControl.op.setVisible(true);
      }
    }
    orthoLayer.splitDirection = Cesium.SplitDirection.RIGHT;
    if (classLayer) classLayer.splitDirection = Cesium.SplitDirection.RIGHT;
    applySplitRatio(splitRatio);
    toast('Geser pembatas di peta untuk membandingkan Peta Dasar dan Ortho IKN');
  } else {
    if (orthoLayer) orthoLayer.splitDirection = Cesium.SplitDirection.NONE;
    if (classLayer) classLayer.splitDirection = Cesium.SplitDirection.NONE;
  }
}
swipeBtn.addEventListener('click', () => setSwipeActive(!swipeActive));

let draggingSwipe = false;
swipeHandle.addEventListener('pointerdown', e => {
  draggingSwipe = true;
  swipeHandle.setPointerCapture(e.pointerId);
});
swipeHandle.addEventListener('pointermove', e => {
  if (!draggingSwipe) return;
  const rect = $('.stage').getBoundingClientRect();
  applySplitRatio((e.clientX - rect.left) / rect.width);
});
swipeHandle.addEventListener('pointerup', () => { draggingSwipe = false; });
swipeHandle.addEventListener('pointercancel', () => { draggingSwipe = false; });
swipeHandle.addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const step = e.shiftKey ? 0.08 : 0.03;
  if (e.key === 'ArrowLeft') applySplitRatio(splitRatio - step);
  if (e.key === 'ArrowRight') applySplitRatio(splitRatio + step);
  if (e.key === 'Home') applySplitRatio(0.08);
  if (e.key === 'End') applySplitRatio(0.92);
});

/* Orbit 360 dan Tur Landmark IKN */
let orbitStopFn = null;
let tourStopFn = null;
const orbitBtn = $('#btnOrbitToggle');
const tourBtn = $('#btnTourToggle');

function stopMotionModes() {
  if (orbitStopFn) orbitStopFn();
  if (tourStopFn) tourStopFn();
}

function startOrbit() {
  if (prefersReducedMotion()) {
    toast('Orbit otomatis dinonaktifkan sesuai preferensi reduce-motion');
    return;
  }
  stopMotionModes();
  cancelFlight();
  const target = focusPoint() || (() => {
    const t = homeTarget();
    return t ? Cartesian3.fromDegrees(t[0], t[1], 0) : null;
  })();
  if (!target) return;

  const state = lookState(target);
  let heading = state.heading;
  let last = null;
  const speedRad = rad(11);

  const step = () => {
    const now = performance.now();
    const dt = last === null ? 0 : Math.min(now - last, 50);
    last = now;
    heading += speedRad * (dt / 1000);
    camera.lookAt(target, new HeadingPitchRange(heading, state.pitch, state.range));
  };
  const stop = () => {
    scene.preRender.removeEventListener(step);
    canvas.removeEventListener('pointerdown', stop, true);
    canvas.removeEventListener('wheel', stop, true);
    camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    orbitBtn.classList.remove('on');
    orbitBtn.setAttribute('aria-pressed', 'false');
    orbitBtn.querySelector('span').textContent = 'Orbit 360° Fokus Kamera';
    orbitStopFn = null;
  };
  orbitStopFn = stop;
  orbitBtn.classList.add('on');
  orbitBtn.setAttribute('aria-pressed', 'true');
  orbitBtn.querySelector('span').textContent = 'Hentikan Orbit 360°';
  canvas.addEventListener('pointerdown', stop, true);
  canvas.addEventListener('wheel', stop, true);
  scene.preRender.addEventListener(step);
}
orbitBtn.addEventListener('click', () => {
  if (orbitStopFn) orbitStopFn();
  else startOrbit();
});

const landmarkChipsWrap = $('#landmarkChips');
function buildLandmarkChips() {
  if (!landmarkChipsWrap) return;
  landmarkChipsWrap.replaceChildren();
  C.models.lod3.forEach(m => {
    const chip = el('button', { type: 'button', className: 'chip-btn', textContent: m.name });
    chip.dataset.landmarkId = m.id;
    chip.addEventListener('pointerenter', () => window.TwinLabels?.hover(m.id));
    chip.addEventListener('pointerleave', () => window.TwinLabels?.hover(null));
    chip.addEventListener('focus', () => window.TwinLabels?.hover(m.id));
    chip.addEventListener('blur', () => window.TwinLabels?.hover(null));
    chip.addEventListener('click', () => {
      stopMotionModes();
      if (!loaded[m.id]) return toast(`${m.name} masih dimuat`);
      $$('.chip-btn', landmarkChipsWrap).forEach(x => x.classList.toggle('is-active', x === chip));
      flyToSphere(loaded[m.id].sphere());
      openBuildingInspector(m, loaded[m.id], chip);
    });
    landmarkChipsWrap.append(chip);
  });
}
buildLandmarkChips();

function startLandmarkTour() {
  if (prefersReducedMotion()) {
    toast('Tur otomatis dinonaktifkan sesuai preferensi reduce-motion');
    return;
  }
  const ready = C.models.lod3.filter(m => loaded[m.id]);
  if (!ready.length) return toast('Model landmark masih dimuat');

  stopMotionModes();
  let stopped = false;
  let timer = null;
  let idx = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    cancelFlight();
    canvas.removeEventListener('pointerdown', stop, true);
    canvas.removeEventListener('wheel', stop, true);
    tourBtn.classList.remove('on');
    tourBtn.setAttribute('aria-pressed', 'false');
    tourBtn.textContent = 'Tur Otomatis';
    tourStopFn = null;
  };

  tourStopFn = stop;
  tourBtn.classList.add('on');
  tourBtn.setAttribute('aria-pressed', 'true');
  tourBtn.textContent = 'Hentikan Tur';
  canvas.addEventListener('pointerdown', stop, true);
  canvas.addEventListener('wheel', stop, true);

  const nextStop = async () => {
    if (stopped) return;
    const m = ready[idx % ready.length];
    idx++;
    $$('.chip-btn', landmarkChipsWrap).forEach(x => x.classList.toggle('is-active', x.dataset.landmarkId === m.id));
    openBuildingInspector(m, loaded[m.id]);
    const ok = await flyToSphere(loaded[m.id].sphere(), { duration: 2.6 });
    if (stopped || !ok) return;
    timer = setTimeout(nextStop, 2600);
  };
  nextStop();
}
tourBtn.addEventListener('click', () => {
  if (tourStopFn) tourStopFn();
  else startLandmarkTour();
});

handler.setInputAction(ev => {
  if (M.mode) { const c = pickPos(ev.position); if (c) addMeasurePoint(c); }
  else if (window.TwinSim?.handleMapClick?.(ev.position, pickPos)) return;
  else onClickInfo(ev.position);
}, Cesium.ScreenSpaceEventType.LEFT_CLICK);
handler.setInputAction(() => {
  if (M.mode) { finishMeasure(); setMeasureMode(null); }
}, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (orbitStopFn || tourStopFn) { stopMotionModes(); return; }
  if (!$('#popup').hidden) { closePopup(true); return; }
  if (M.mode) { setMeasureMode(null); return; }
  if (isMobileLayout() && !sidebarEl.classList.contains('closed')) { setSidebarOpen(false); sidebarBtn.focus(); }
});

function emitBoot(progress, label) {
  document.dispatchEvent(new CustomEvent('twin:boot', { detail: { progress, label } }));
}

/* Inisialisasi utama: render model bumi berjalan langsung, animasi masuk dimulai setelah klik tombol masuk */
(async function start() {
  positionEarthStart();
  initOrthophoto();
  initClassification();
  buildLayerPanel();
  window.TwinApp = {
    viewer, scene, camera, el, $, $$, fmt, toast,
    showPopup, closePopup, openBuildingInspector,
    utmToLL, llToUTM, homeTarget, flyToSphere, flyToTarget: smoothFlyTo,
    loaded, models: C.models, getTerrain, applyAtmosphere, applyTime,
    getSunHour: () => +$('#rngHour').value,
    syncRangeVisual, attachScrubFeedback, prefersReducedMotion, pickPos, convergence
  };
  if (window.TwinSensors) window.TwinSensors.init(window.TwinApp);
  if (window.TwinSim) window.TwinSim.init(window.TwinApp);
  setBasemap(C.defaultBasemap);
  emitBoot(32, 'Menyiapkan peta 3D kawasan...');

  const terrainReady = (C.terrain.default !== 'none' ? setTerrain(C.terrain.default) : Promise.resolve(true)).then(ok => {
    emitBoot(68, 'Memuat model...');
    return ok;
  });

  const modelsReady = terrainReady.then(async () => {
    await loadAllModels();
    window.TwinSim?.onModelsReady?.();
    emitBoot(100, 'Kawasan 3D siap dijelajahi');
  });

  if (!$('#welcomeOverlay') && window.TwinResolveWelcome) window.TwinResolveWelcome(true);
  if (window.TwinWelcomePromise) await window.TwinWelcomePromise;
  document.body.classList.remove('is-welcome');

  const played = await playIntro();
  if (!played) goHome(0);
  await modelsReady;
})();
})();
