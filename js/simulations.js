/* ==========================================================================
   SIMULASI DIGITAL TWIN KAWASAN IKN (NATURA)
   - Banjir Kawasan (intensitas & durasi hujan -> genangan dari raster DTM, terpotong tapak orthophoto)
   - Kebakaran Gedung & Karhutla (api 3D, asap berangin, & kerusakan hangus)
   - Gempa Bumi & Keruntuhan (gelombang P/S, PGA per gedung, & roboh fisika)
   ========================================================================== */
(() => {
'use strict';

const MODES = [
  {
    id: 'flood',
    name: 'Banjir',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s6 6.4 6 10.5a6 6 0 1 1-12 0C6 9.4 12 3 12 3Z"/><path d="M3 20c2-1.2 4-1.2 6 0s4 1.2 6 0 4-1.2 6 0"/></svg>'
  },
  {
    id: 'fire',
    name: 'Kebakaran',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c2.2 3.2 5.5 5.4 5.5 10.2a5.5 5.5 0 1 1-11 0c0-2.1.8-4.1 2-5.6.3 1.7 1.3 2.7 2.5 2.7-.2-2.7.4-5.1 1-7.3Z"/></svg>'
  },
  {
    id: 'quake',
    name: 'Gempa',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 13h4l2.5-6 3.5 11 3-8 2.5 3H22"/><path d="M5 20h14"/></svg>'
  }
];

const WIND_DIRS = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
const windCardinal = degVal => WIND_DIRS[Math.round((((degVal % 360) + 360) % 360) / 45) % 8];

function createSprites() {
  const mk = (size, drawFn) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    drawFn(c.getContext('2d'), size);
    return c;
  };
  return {
    fire: mk(64, (g, s) => {
      const r = s / 2;
      const gr = g.createRadialGradient(r, r * 1.06, 2, r, r, r);
      gr.addColorStop(0.00, 'rgba(255, 250, 220, 0.98)');
      gr.addColorStop(0.28, 'rgba(255, 190, 64, 0.92)');
      gr.addColorStop(0.58, 'rgba(239, 86, 24, 0.68)');
      gr.addColorStop(0.85, 'rgba(153, 27, 27, 0.22)');
      gr.addColorStop(1.00, 'rgba(120, 20, 15, 0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }),
    smoke: mk(64, (g, s) => {
      const r = s / 2;
      const puffs = [
        [r, r, r * 0.88, 0.72],
        [r * 0.76, r * 0.88, r * 0.56, 0.48],
        [r * 1.24, r * 0.92, r * 0.54, 0.44]
      ];
      puffs.forEach(([cx, cy, rad, a]) => {
        const gr = g.createRadialGradient(cx, cy, 2, cx, cy, rad);
        gr.addColorStop(0.0, `rgba(255, 255, 255, ${a})`);
        gr.addColorStop(0.55, `rgba(235, 238, 242, ${a * 0.55})`);
        gr.addColorStop(1.0, 'rgba(220, 225, 232, 0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, s, s);
      });
    }),
    ember: mk(32, (g, s) => {
      const r = s / 2;
      const gr = g.createRadialGradient(r, r, 1, r, r, r);
      gr.addColorStop(0.0, 'rgba(255, 248, 214, 1)');
      gr.addColorStop(0.4, 'rgba(251, 146, 60, 0.9)');
      gr.addColorStop(1.0, 'rgba(234, 88, 12, 0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }),
    rain: (() => {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 64;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(8, 0, 8, 64);
      gr.addColorStop(0.0, 'rgba(215, 235, 255, 0)');
      gr.addColorStop(0.35, 'rgba(215, 235, 255, 0.55)');
      gr.addColorStop(0.85, 'rgba(235, 245, 255, 0.85)');
      gr.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
      g.strokeStyle = gr;
      g.lineWidth = 2.2;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(8, 4);
      g.lineTo(8, 60);
      g.stroke();
      return c;
    })()
  };
}

function initImpl(A) {
  const { viewer, scene, camera, el, $, $$, fmt, toast, utmToLL, llToUTM } = A;
  const C = window.TWIN_CONFIG;
  const { Cartesian2, Cartesian3, Cartographic, Color, HeadingPitchRoll, Matrix4, Quaternion } = Cesium;
  const rad = Cesium.Math.toRadians;
  const deg = Cesium.Math.toDegrees;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  const tabPane = $('#tabSim');
  const simHud = $('#simHud');
  if (!tabPane) return;

  const sprites = createSprites();
  const [minE, minN, maxE, maxN] = C.orthophoto.bboxUTM;
  const bboxCornersLL = [[minE, minN], [maxE, minN], [maxE, maxN], [minE, maxN]].map(([e, n]) => utmToLL(e, n));
  const areaMinLon = Math.min(...bboxCornersLL.map(p => p[0]));
  const areaMaxLon = Math.max(...bboxCornersLL.map(p => p[0]));
  const areaMinLat = Math.min(...bboxCornersLL.map(p => p[1]));
  const areaMaxLat = Math.max(...bboxCornersLL.map(p => p[1]));
  const areaCenterLon = (areaMinLon + areaMaxLon) * 0.5;
  const areaCenterLat = (areaMinLat + areaMaxLat) * 0.5;
  const orthoRect = Cesium.Rectangle.fromDegrees(areaMinLon, areaMinLat, areaMaxLon, areaMaxLat);

  /* ---------------- Footprint Orthophoto (mask tile lokal, bukan bounding box) ---------------- */
  let footprint = null;
  let footprintPromise = null;

  function bboxFootprint() {
    return {
      source: 'bbox',
      contains: (lon, lat) => {
        const [e, n] = llToUTM(lon, lat);
        return e >= minE && e <= maxE && n >= minN && n <= maxN;
      }
    };
  }

  function withTimeout(promise, ms, label = 'Timeout') {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function ensureFootprint() {
    if (footprint) return Promise.resolve(footprint);
    if (!footprintPromise) {
      footprintPromise = (async () => {
        let mask = null;
        try {
          if (window.TwinOrthoMask?.get) {
            mask = await withTimeout(
              window.TwinOrthoMask.get(areaMinLon, areaMinLat, areaMaxLon, areaMaxLat),
              6000,
              'Timeout mask orthophoto'
            );
          }
        } catch (e) {
          console.warn('[banjir] mask orthophoto gagal', e);
        }
        if (mask) {
          footprint = { source: 'ortho', contains: mask.contains };
        } else {
          console.warn('[banjir] data/Ortho_Tiles tidak terbaca, memakai bounding box');
          footprint = bboxFootprint();
        }
        return footprint;
      })();
    }
    return footprintPromise;
  }

  const defaultAtmo = {
    fogDensity: scene.fog ? scene.fog.density : 0.00018,
    fogColor: scene.fog && scene.fog.color ? scene.fog.color.clone() : Color.fromCssColorString('#D7E4F0')
  };

  /* ---------------- Building Physics Registry ---------------- */
  const buildingMeta = new Map();

  async function resolveDtmProvider() {
    if (scene.terrainProvider && !(scene.terrainProvider instanceof Cesium.EllipsoidTerrainProvider)) {
      return scene.terrainProvider;
    }
    const prov = await withTimeout(A.getTerrain('dtm'), 6000, 'Timeout memuat DTM');
    return prov && !(prov instanceof Cesium.EllipsoidTerrainProvider) ? prov : null;
  }

  async function sampleElev(lon, lat, fallback = 30) {
    try {
      const prov = await resolveDtmProvider();
      if (prov) {
        const [p] = await withTimeout(
          Cesium.sampleTerrainMostDetailed(prov, [Cartographic.fromDegrees(lon, lat)]),
          5000,
          'Timeout sampel tinggi titik'
        );
        if (p && Number.isFinite(p.height)) return p.height;
      }
    } catch (_) {}
    return fallback;
  }

  /* ---------------- Raster DTM kawasan & model hidrologi ---------------- */
  const FLOOD_CELL_M = 28;          // jarak titik sampel DTM (~7k titik agar cepat & akurat)
  const FLOOD_PX_SCALE = 2;         // resolusi kanvas genangan terhadap grid DTM
  const FLOOD_RUNOFF_COEF = 0.7;    // koefisien limpasan
  const FLOOD_DRAIN_MM_HR = 8;      // kapasitas drainase + infiltrasi (mm/jam)
  const FLOOD_TIMES_H = [1, 2, 6, 10, 24, 48, 72];
  const FLOOD_PRESETS_H = [1, 6, 24, 72];
  const FLOOD_PLAY_SEC = 14;        // lama animasi 0 jam -> durasi hujan

  let dem = null;
  let demPromise = null;
  let demState = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
  let demErrorMsg = '';

  function ensureDEM() {
    if (dem) { demState = 'ready'; return Promise.resolve(dem); }
    if (!demPromise) {
      demState = 'loading';
      demErrorMsg = '';
      if (S.mode === 'flood') renderControls();
      demPromise = buildDEM()
        .then(d => {
          dem = d;
          demState = 'ready';
          if (S.mode === 'flood') updateFloodTable();
          return d;
        })
        .catch(e => {
          demPromise = null;
          demState = 'error';
          demErrorMsg = e?.message || 'Gagal membaca data DTM';
          if (S.mode === 'flood') renderControls();
          throw e;
        });
    }
    return demPromise;
  }

  async function buildDEM() {
    const fp = await ensureFootprint();
    const midLat = (areaMinLat + areaMaxLat) / 2;
    const mLon = 111320 * Math.cos(rad(midLat));
    const mLat = 110574;
    const cols = Math.max(8, Math.ceil((areaMaxLon - areaMinLon) * mLon / FLOOD_CELL_M) + 1);
    const rows = Math.max(8, Math.ceil((areaMaxLat - areaMinLat) * mLat / FLOOD_CELL_M) + 1);
    const dx = (areaMaxLon - areaMinLon) * mLon / (cols - 1);
    const dy = (areaMaxLat - areaMinLat) * mLat / (rows - 1);
    const lonAt = f => lerp(areaMinLon, areaMaxLon, f);
    const latAt = f => lerp(areaMaxLat, areaMinLat, f);   // f = 0 di utara

    const elev = new Float32Array(cols * rows).fill(NaN);
    const idx = [], cartos = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const lon = lonAt(i / (cols - 1)), lat = latAt(j / (rows - 1));
        if (fp.contains(lon, lat)) {
          idx.push(j * cols + i);
          cartos.push(Cartographic.fromDegrees(lon, lat, 0));
        }
      }
    }
    if (!idx.length) throw new Error('area orthophoto kosong');

    let valid = 0, hasDTM = false;
    try {
      const prov = await resolveDtmProvider();
      if (prov) {
        const centerCarto = Cartographic.fromDegrees(areaCenterLon, areaCenterLat, 0);
        const maxAvail = prov.availability?.computeMaximumLevelAtPosition?.(centerCarto);
        const rawLevels = (Number.isFinite(maxAvail) && maxAvail > 0)
          ? [Math.min(maxAvail, 14), Math.min(maxAvail, 12)]
          : [14, 12];
        const levelsToTry = [...new Set(rawLevels.filter(l => l >= 1))];

        for (const lvl of levelsToTry) {
          valid = 0;
          const CH = 4000;
          try {
            for (let s0 = 0; s0 < cartos.length; s0 += CH) {
              const slice = cartos.slice(s0, s0 + CH);
              const res = await withTimeout(
                Cesium.sampleTerrain(prov, lvl, slice),
                10000,
                `Timeout sampel DTM level ${lvl}`
              );
              res.forEach((c, q) => {
                if (Number.isFinite(c.height)) { elev[idx[s0 + q]] = c.height; valid++; }
              });
            }
            if (valid > idx.length * 0.5) { hasDTM = true; break; }
          } catch (lvlErr) {
            console.warn(`[banjir] Sampel DTM level ${lvl} gagal:`, lvlErr);
          }
          idx.forEach(k => { elev[k] = NaN; });
        }
      }
    } catch (e) {
      console.warn('[banjir] DTM tidak dapat disampel', e);
    }
    if (!hasDTM) {
      toast('DTM tidak terbaca, simulasi memakai elevasi pendekatan');
      idx.forEach((k, q) => {
        const [e, n] = llToUTM(cartos[q].longitude * 180 / Math.PI, cartos[q].latitude * 180 / Math.PI);
        const ddx = (e - (minE + maxE) * 0.5) / 1400;
        const ddy = (n - (minN + maxN) * 0.5) / 1400;
        elev[k] = 26 + 14 * (Math.sin(ddx * 2.1) * Math.cos(ddy * 1.8) + 1) * 0.5;
      });
    }

    const vals = [];
    idx.forEach(k => { if (Number.isFinite(elev[k])) vals.push(elev[k]); });
    if (vals.length < 10) throw new Error('DTM tidak memiliki data pada area orthophoto');
    const sorted = Float32Array.from(vals).sort();
    const N = sorted.length;
    const prefix = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) prefix[i + 1] = prefix[i] + sorted[i];
    const cellA = dx * dy;

    // Elevasi per piksel kanvas (bilinear dari grid DTM), kosong di luar tapak orthophoto
    const OW = (cols - 1) * FLOOD_PX_SCALE + 1;
    const OH = (rows - 1) * FLOOD_PX_SCALE + 1;
    const pxElev = new Float32Array(OW * OH).fill(NaN);
    const noise = new Float32Array(OW * OH);
    for (let oy = 0; oy < OH; oy++) {
      const fy = oy / (OH - 1);
      const lat = latAt(fy);
      const v = fy * (rows - 1);
      const j0 = Math.min(rows - 2, Math.floor(v)), tv = v - j0;
      for (let ox = 0; ox < OW; ox++) {
        const fx = ox / (OW - 1);
        const p = oy * OW + ox;
        noise[p] = ((((ox * 73856093) ^ (oy * 19349663)) >>> 0) % 1000) / 1000;
        if (!fp.contains(lonAt(fx), lat)) continue;
        const u = fx * (cols - 1);
        const i0 = Math.min(cols - 2, Math.floor(u)), tu = u - i0;
        let sum = 0, wsum = 0;
        for (let b = 0; b < 4; b++) {
          const ii = i0 + (b & 1), jj = j0 + (b >> 1);
          const h = elev[jj * cols + ii];
          if (!Number.isFinite(h)) continue;
          const w = ((b & 1) ? tu : 1 - tu) * ((b >> 1) ? tv : 1 - tv) + 1e-6;
          sum += h * w; wsum += w;
        }
        if (wsum > 0) pxElev[p] = sum / wsum;
      }
    }

    return { cols, rows, OW, OH, pxElev, noise, sorted, prefix, N, cellA, totalAreaM2: N * cellA,
      zMin: sorted[0], zMax: sorted[N - 1], hasDTM };
  }

  function demCountBelow(z) {
    let lo = 0, hi = dem.N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (dem.sorted[mid] < z) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function demVolumeAt(z) {
    const k = demCountBelow(z);
    return dem.cellA * (k * z - dem.prefix[k]);
  }

  // Muka air datar yang menampung volume limpasan V (m3) pada cekungan DTM
  function demLevelForVolume(V) {
    let lo = dem.zMin, hi = dem.zMax + V / dem.totalAreaM2 + 1;
    for (let it = 0; it < 48; it++) {
      const mid = (lo + hi) / 2;
      if (demVolumeAt(mid) < V) lo = mid; else hi = mid;
    }
    return hi;
  }

  // Keadaan genangan setelah `hours` jam hujan dengan intensitas `rain` mm/jam
  function floodState(hours, rain) {
    const netRate = Math.max(0, FLOOD_RUNOFF_COEF * rain - FLOOD_DRAIN_MM_HR);
    const netMm = netRate * hours;
    const V = netMm / 1000 * dem.totalAreaM2;
    if (V <= 0) return { hasWater: false, z: dem.zMin - 1, areaHa: 0, areaPct: 0, maxDepth: 0, netMm: 0 };
    const z = demLevelForVolume(V);
    const k = demCountBelow(z);
    return { hasWater: true, z, areaHa: k * dem.cellA / 10000, areaPct: k / dem.N * 100, maxDepth: z - dem.zMin, netMm };
  }

  function fmtHours(h) {
    if (h < 1) return `${Math.round(h * 60)} mnt`;
    return (Number.isInteger(h) || h >= 10) ? `${Math.round(h)} jam` : `${fmt(h, 1)} jam`;
  }

  async function captureBuildings() {
    const all = [...(A.models.lod3 || []), ...(A.models.lod1 || [])];
    await Promise.all(all.map(async m => {
      const entry = A.loaded[m.id];
      if (!entry || !entry.obj || buildingMeta.has(m.id)) return;
      const obj = entry.obj;
      const sphere = entry.sphere();
      const c = Cartographic.fromCartesian(sphere.center);
      const anchorLL = utmToLL(m.anchor.e, m.anchor.n);
      const lon = Number.isFinite(c.longitude) ? deg(c.longitude) : anchorLL[0];
      const lat = Number.isFinite(c.latitude) ? deg(c.latitude) : anchorLL[1];
      const groundH = await sampleElev(lon, lat, Math.max(0, c.height - sphere.radius * 0.35));
      const pivotPos = Cartesian3.fromDegrees(lon, lat, groundH);
      const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pivotPos);
      const invEnu = Matrix4.inverseTransformation(enu, new Matrix4());
      const isTileset = obj instanceof Cesium.Cesium3DTileset;
      const floors = Number(m.attributes?.Lantai) || (m.id === 'kawasan' ? 4 : 5);
      const heightEst = clamp(sphere.radius * 0.72, 14, 68);
      const seed = [...m.id].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);

      buildingMeta.set(m.id, {
        m,
        entry,
        obj,
        isTileset,
        lon,
        lat,
        groundH,
        pivotPos,
        enu,
        invEnu,
        radius: clamp(sphere.radius * 0.45, 16, 85),
        floors,
        heightEst,
        seed,
        origMatrix: obj.modelMatrix.clone(),
        origStyle: isTileset ? obj.style : null,
        origColor: !isTileset && obj.color ? obj.color.clone() : Color.WHITE.clone(),
        origBlendMode: obj.colorBlendMode,
        origBlendAmount: obj.colorBlendAmount,
        state: {
          dx: 0, dy: 0, dz: 0,
          yaw: 0, pitch: 0, roll: 0,
          scaleZ: 1,
          tintHex: null,
          tintAmt: 0,
          floodDepth: 0,
          burnRatio: 0,
      quakePga: 0,
      quakeStatus: 'Utuh',
      collapseTiltDeg: 0,
      collapseSinkM: 0
        }
      });
    }));
  }

  function applyBuildingVisuals(b, cfg) {
    const st = b.state;
    const dx = cfg.dx ?? 0;
    const dy = cfg.dy ?? 0;
    const dz = cfg.dz ?? 0;
    const yaw = cfg.yaw ?? 0;
    const pitch = cfg.pitch ?? 0;
    const roll = cfg.roll ?? 0;
    const scaleZ = cfg.scaleZ ?? 1;

    st.dx = dx; st.dy = dy; st.dz = dz;
    st.yaw = yaw; st.pitch = pitch; st.roll = roll; st.scaleZ = scaleZ;

    const hasMotion = Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dz) > 1e-4 ||
      Math.abs(yaw) > 1e-5 || Math.abs(pitch) > 1e-5 || Math.abs(roll) > 1e-5 || Math.abs(scaleZ - 1) > 1e-4;

    if (hasMotion) {
      const localMat = Matrix4.fromTranslationQuaternionRotationScale(
        new Cartesian3(dx, dy, dz),
        Quaternion.fromHeadingPitchRoll(new HeadingPitchRoll(yaw, pitch, roll)),
        new Cartesian3(1, 1, scaleZ)
      );
      const worldDelta = Matrix4.multiply(b.enu, Matrix4.multiply(localMat, b.invEnu, new Matrix4()), new Matrix4());
      b.obj.modelMatrix = Matrix4.multiply(worldDelta, b.origMatrix, new Matrix4());
    } else {
      b.obj.modelMatrix = b.origMatrix.clone();
    }

    const tintAmt = clamp(cfg.tintAmt ?? 0, 0, 0.92);
    const tintHex = cfg.tintHex || null;
    const tintChanged = st.tintHex !== tintHex || Math.abs(st.tintAmt - tintAmt) > 0.015;
    if (tintChanged) {
      st.tintHex = tintHex;
      st.tintAmt = tintAmt;
      try {
        if (tintHex && tintAmt > 0.015) {
          if (b.isTileset) {
            b.obj.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.MIX;
            b.obj.colorBlendAmount = tintAmt;
            b.obj.style = new Cesium.Cesium3DTileStyle({ color: `color('${tintHex}', 1.0)` });
          } else {
            b.obj.colorBlendMode = Cesium.ColorBlendMode.MIX;
            b.obj.colorBlendAmount = tintAmt;
            b.obj.color = Color.fromCssColorString(tintHex);
          }
        } else {
          if (b.isTileset) {
            b.obj.style = b.origStyle || undefined;
            if (b.origBlendMode !== undefined) b.obj.colorBlendMode = b.origBlendMode;
            if (b.origBlendAmount !== undefined) b.obj.colorBlendAmount = b.origBlendAmount;
          } else {
            b.obj.color = b.origColor.clone();
            if (b.origBlendMode !== undefined) b.obj.colorBlendMode = b.origBlendMode;
            if (b.origBlendAmount !== undefined) b.obj.colorBlendAmount = b.origBlendAmount;
          }
        }
      } catch (e) {
        console.warn('Tinting model dilewati:', b.m.id, e.message);
      }
    }
  }

  function restoreAllBuildings() {
    for (const b of buildingMeta.values()) {
      b.state.floodDepth = 0;
      b.state.burnRatio = 0;
      b.state.quakePga = 0;
      b.state.quakeStatus = 'Utuh';
      b.state.collapseTiltDeg = 0;
      b.state.collapseSinkM = 0;
      applyBuildingVisuals(b, { dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, roll: 0, scaleZ: 1, tintHex: null, tintAmt: 0 });
    }
  }

  /* ---------------- Particle & Primitive Lifecycle ---------------- */
  const simEntities = [];
  const simPrimitives = [];
  const particleSystems = [];

  function addSimEntity(opts) {
    const ent = viewer.entities.add(opts);
    simEntities.push(ent);
    return ent;
  }

  function clearSimVisuals() {
    while (simEntities.length) viewer.entities.remove(simEntities.pop());
    while (simPrimitives.length) {
      const p = simPrimitives.pop();
      try { scene.primitives.remove(p); } catch (_) {}
    }
    while (particleSystems.length) {
      const ps = particleSystems.pop();
      try { scene.primitives.remove(ps.sys); } catch (_) {}
    }
  }

  function makeParticleSystem({
    lon, lat, height, image, emissionRate, emitter,
    minSize, maxSize, minLife, maxLife, minSpeed, maxSpeed,
    startColor, endColor, startScale = 1, endScale = 1,
    windSpeedMs = 0, windAzimuthDeg = 120, buoyancy = 0, gravity = 0,
    bursts = undefined, sizeInMeters = true, fixedImageSize = false
  }) {
    const pos = Cartesian3.fromDegrees(lon, lat, height);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
    const up = new Cartesian3(enu[8], enu[9], enu[10]);
    const east = new Cartesian3(enu[0], enu[1], enu[2]);
    const north = new Cartesian3(enu[4], enu[5], enu[6]);

    // Meteorological wind direction = direction wind blows FROM; convert to TO vector
    const toRad = rad((windAzimuthDeg + 180) % 360);
    const wE = Math.sin(toRad) * windSpeedMs;
    const wN = Math.cos(toRad) * windSpeedMs;
    const windVel = new Cartesian3(
      east.x * wE + north.x * wN,
      east.y * wE + north.y * wN,
      east.z * wE + north.z * wN
    );
    const scratch = new Cartesian3();

    const sys = scene.primitives.add(new Cesium.ParticleSystem({
      image,
      startColor,
      endColor,
      startScale,
      endScale,
      minimumParticleLife: minLife,
      maximumParticleLife: maxLife,
      minimumSpeed: minSpeed,
      maximumSpeed: maxSpeed,
      ...(fixedImageSize
        ? { imageSize: new Cartesian2(minSize, maxSize) }
        : { minimumImageSize: new Cartesian2(minSize, minSize), maximumImageSize: new Cartesian2(maxSize, maxSize) }),
      sizeInMeters,
      emissionRate,
      bursts,
      emitter,
      lifetime: 1e9,
      modelMatrix: enu,
      updateCallback: (p, dt) => {
        if (buoyancy !== 0) {
          Cartesian3.multiplyByScalar(up, buoyancy * dt, scratch);
          Cartesian3.add(p.velocity, scratch, p.velocity);
        }
        if (gravity !== 0) {
          Cartesian3.multiplyByScalar(up, -gravity * dt, scratch);
          Cartesian3.add(p.velocity, scratch, p.velocity);
        }
        if (windSpeedMs > 0.05) {
          Cartesian3.multiplyByScalar(windVel, dt * 0.45, scratch);
          Cartesian3.add(p.velocity, scratch, p.velocity);
        }
      }
    }));

    const rec = { sys, up, east, north, windVel, windSpeedMs, enu, lon, lat, height };
    particleSystems.push(rec);
    return rec;
  }

  function restoreAtmosphere() {
    A.applyAtmosphere(A.getSunHour());
    if (scene.fog) {
      scene.fog.density = defaultAtmo.fogDensity;
      if (scene.fog.color) scene.fog.color = defaultAtmo.fogColor.clone();
    }
    viewer.clock.shouldAnimate = false;
    A.applyTime();
  }

  /* ---------------- Raster Genangan (digambar menempel di terrain) ---------------- */
  let floodStarting = false;
  let floodCanvases = null;
  let floodCanvasShown = null;
  let floodSlot = 0;
  let floodLastZ = NaN;
  let floodLastMs = 0;
  let floodImg = null;
  const emptyCanvas = document.createElement('canvas');
  emptyCanvas.width = emptyCanvas.height = 1;

  // Warna air alami: biru kehijauan pucat di tepi (dangkal) -> biru tua (dalam)
  const FLOOD_LUT_STEP = 0.05;
  const FLOOD_LUT = (() => {
    const stops = [
      [0.0, 150, 198, 206, 0.46],
      [0.6, 96, 160, 188, 0.62],
      [2.0, 56, 122, 164, 0.76],
      [5.0, 26, 84, 136, 0.88]
    ];
    const n = Math.round(6 / FLOOD_LUT_STEP) + 1;
    const lut = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const d = i * FLOOD_LUT_STEP;
      let a = stops[0], b = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (d >= stops[k][0] && d <= stops[k + 1][0]) { a = stops[k]; b = stops[k + 1]; break; }
      }
      const t = b[0] === a[0] ? 0 : clamp((d - a[0]) / (b[0] - a[0]), 0, 1);
      for (let c = 0; c < 4; c++) lut[i * 4 + c] = lerp(a[c + 1], b[c + 1], t);
    }
    return lut;
  })();

  function ensureFloodCanvases() {
    if (floodCanvases) return;
    floodCanvases = [0, 1].map(() => {
      const c = document.createElement('canvas');
      c.width = dem.OW;
      c.height = dem.OH;
      return c;
    });
    floodImg = new ImageData(dem.OW, dem.OH);
  }

  function paintFlood(z, force = false) {
    ensureFloodCanvases();
    const now = performance.now();
    if (!force && (Math.abs(z - floodLastZ) < 0.015 || now - floodLastMs < 110)) return;
    floodLastZ = z;
    floodLastMs = now;

    const data = floodImg.data;
    const pe = dem.pxElev, nz = dem.noise;
    const maxI = (FLOOD_LUT.length / 4) - 1;
    for (let p = 0, q = 0; p < pe.length; p++, q += 4) {
      const d = z - pe[p];            // NaN (di luar tapak) -> perbandingan salah
      if (!(d > 0.02)) { data[q + 3] = 0; continue; }
      const li = Math.min(maxI, (d / FLOOD_LUT_STEP + 0.5) | 0) * 4;
      const br = 1 + (nz[p] - 0.5) * 0.10;
      const edge = d < 0.15 ? d / 0.15 : 1;
      data[q] = FLOOD_LUT[li] * br;
      data[q + 1] = FLOOD_LUT[li + 1] * br;
      data[q + 2] = FLOOD_LUT[li + 2] * br;
      data[q + 3] = FLOOD_LUT[li + 3] * edge * 255;
    }
    const target = floodCanvases[floodSlot];
    target.getContext('2d').putImageData(floodImg, 0, 0);
    floodCanvasShown = target;
    floodSlot ^= 1;
  }

  /* ---------------- Simulation State ---------------- */
  const S = {
    mode: 'flood',
    running: false,
    paused: false,
    elapsed: 0,
    pickTargetMode: null, // 'fire' | 'quake' | null
    rainSys: null,
    // Flood params
    flood: {
      rainMmHr: 60,
      durationH: 10,
      hour: 0,
      playing: false,
      waterElev: NaN,
      areaHa: 0,
      areaPct: 0,
      maxDepthM: 0,
      netMm: 0,
      affectedCount: 0,
      maxBuildingDepth: 0
    },
    // Fire params
    fire: {
      targetId: 'otorita',
      customSpot: null, // { lon, lat, elev, label }
      intensity: 0.15, // 0..1
      windKmh: 22,
      windDirDeg: 135,
      spreadEnabled: true,
      extinguishing: false,
      hotspots: [], // active particle sets + burn records
      tempC: 31,
      pm25: 18,
      maxDamagePct: 0
    },
    // Quake params
    quake: {
      mag: 7.4,
      depthKm: 12,
      epicenter: null, // { lon, lat, label }
      camShake: true,
      triggered: false,
      aftershockCount: 0,
      tSinceQuake: 0,
      lastCamOffset: new Cartesian3(),
      pWaveRad: 0,
      sWaveRad: 0,
      maxPga: 0,
      collapsedCount: 0,
      damagedCount: 0,
      dustSpawned: new Set()
    }
  };

  /* ---------------- Wind Telemetry Sync ---------------- */
  function syncLiveWindIfAvailable() {
    const w = window.TwinSensors?.getLiveWeather?.();
    if (!w) return;
    if (Number.isFinite(w.windKmh) && w.windKmh > 0) {
      S.fire.windKmh = Math.round(clamp(w.windKmh, 5, 65));
    }
    if (Number.isFinite(w.windDirDeg)) {
      S.fire.windDirDeg = Math.round(((w.windDirDeg % 360) + 360) % 360);
    }
  }

  /* ---------------- Core Engine Tick ---------------- */
  let lastTickMs = 0;
  let uiSyncAccum = 0;

  let shakeOffsetRight = 0;
  let shakeOffsetUp = 0;

  function resetCameraShake() {
    if (shakeOffsetRight !== 0) { camera.moveRight(-shakeOffsetRight); shakeOffsetRight = 0; }
    if (shakeOffsetUp !== 0) { camera.moveUp(-shakeOffsetUp); shakeOffsetUp = 0; }
  }

  function clearAllSimulations(keepMode = true) {
    resetCameraShake();
    S.running = false;
    S.paused = false;
    S.elapsed = 0;
    S.pickTargetMode = null;
    S.rainSys = null;
    S.flood.hour = 0;
    S.flood.playing = false;
    floodCanvasShown = null;
    floodLastZ = NaN;
    S.fire.hotspots = [];
    S.fire.extinguishing = false;
    S.fire.intensity = 0.15;
    S.fire.tempC = 31;
    S.fire.pm25 = 18;
    S.fire.maxDamagePct = 0;
    S.quake.triggered = false;
    S.quake.tSinceQuake = 0;
    S.quake.dustSpawned.clear();
    S.quake.collapsedCount = 0;
    S.quake.damagedCount = 0;
    S.quake.maxPga = 0;
    clearSimVisuals();
    restoreAllBuildings();
    restoreAtmosphere();
    if (!keepMode) S.mode = 'flood';
    updateModeDots();
    renderControls();
    updateHud();
  }

  /* --- 1. FLOOD ENGINE --- */
  async function startFlood(replay = true) {
    clearSimVisuals();
    restoreAllBuildings();
    await captureBuildings();
    if (!dem) toast('Membaca DTM kawasan untuk simulasi banjir...');
    try {
      await ensureDEM();
    } catch (e) {
      console.error('[banjir] DTM / area orthophoto gagal diproses', e);
      toast('Simulasi banjir gagal: ' + (e.message || e));
      return;
    }
    if (S.mode !== 'flood') return;
    clearSimVisuals();
    ensureFloodCanvases();
    floodCanvasShown = null;
    floodLastZ = NaN;

    const F = S.flood;
    S.running = true;
    S.paused = false;
    S.elapsed = 0;
    F.hour = replay ? 0 : F.durationH;
    F.playing = replay;

    addSimEntity({
      rectangle: {
        coordinates: orthoRect,
        material: new Cesium.ImageMaterialProperty({
          image: new Cesium.CallbackProperty(() => floodCanvasShown || emptyCanvas, false),
          transparent: true
        }),
        classificationType: Cesium.ClassificationType.TERRAIN
      }
    });

    const fPt = focusGroundLL();
    S.rainSys = makeParticleSystem({
      lon: fPt.lon,
      lat: fPt.lat,
      height: dem.zMax + 185,
      image: sprites.rain,
      emissionRate: clamp(F.rainMmHr * 1.2, 25, 220),
      emitter: new Cesium.BoxEmitter(new Cartesian3(320, 320, 20)),
      minSize: 0.45,
      maxSize: 3.4,
      minLife: 1.4,
      maxLife: 2.0,
      minSpeed: 28,
      maxSpeed: 38,
      startColor: Color.fromCssColorString('#DDF0FF').withAlpha(0.62),
      endColor: Color.fromCssColorString('#E8F5FF').withAlpha(0.18),
      windSpeedMs: 5.5,
      windAzimuthDeg: 140,
      gravity: 18,
      fixedImageSize: true,
      sizeInMeters: true
    });

    viewer.clock.shouldAnimate = true;
    applyFloodFrame(0);
    renderControls();
    updateHud();
    toast(replay ? 'Animasi genangan banjir dimulai dari jam ke-0' : `Genangan setelah ${fmtHours(F.durationH)} hujan`);
  }

  function applyFloodFrame(dt) {
    if (!dem) return;
    const F = S.flood;

    if (F.playing && !S.paused && dt > 0) {
      F.hour = Math.min(F.durationH, F.hour + dt * F.durationH / FLOOD_PLAY_SEC);
      if (F.hour >= F.durationH) F.playing = false;
    }

    const st = floodState(F.hour, F.rainMmHr);
    paintFlood(st.z);
    F.waterElev = st.hasWater ? st.z : NaN;
    F.areaHa = st.areaHa;
    F.areaPct = st.areaPct;
    F.maxDepthM = st.maxDepth;
    F.netMm = st.netMm;

    // Pencahayaan mendung sesuai intensitas hujan
    if (scene.skyAtmosphere) {
      const k = clamp(F.rainMmHr / 150, 0.2, 1);
      scene.skyAtmosphere.brightnessShift = -0.22 * k;
      scene.skyAtmosphere.saturationShift = -0.26 * k;
      if (scene.fog) scene.fog.density = 0.00028 + 0.00025 * k;
    }

    // Tirai hujan mengikuti pusat pandangan kamera
    if (S.rainSys) {
      const fPt = focusGroundLL();
      const pos = Cartesian3.fromDegrees(fPt.lon, fPt.lat, dem.zMax + 185);
      S.rainSys.sys.modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
      S.rainSys.sys.emissionRate = F.rainMmHr > 10 ? clamp(F.rainMmHr * 1.2, 20, 230) : 0;
    }

    // Kedalaman genangan pada tiap bangunan (hanya yang berada di tapak orthophoto)
    const level = st.hasWater ? st.z : -Infinity;
    let aff = 0;
    let maxD = 0;
    for (const b of buildingMeta.values()) {
      const d = (st.hasWater && footprint && footprint.contains(b.lon, b.lat)) ? Math.max(0, level - b.groundH) : 0;
      b.state.floodDepth = d;
      if (d > 0.05) {
        aff++;
        if (d > maxD) maxD = d;
        applyBuildingVisuals(b, {
          tintHex: '#2a4a57',
          tintAmt: clamp(0.20 + d * 0.07, 0.20, 0.52)
        });
      } else {
        applyBuildingVisuals(b, { tintHex: null, tintAmt: 0 });
      }
    }
    F.affectedCount = aff;
    F.maxBuildingDepth = maxD;
  }

  function onFloodParamChange(jumpToEnd) {
    const F = S.flood;
    if (S.running && S.mode === 'flood') {
      if (jumpToEnd) { F.hour = F.durationH; F.playing = false; }
      else F.hour = Math.min(F.hour, F.durationH);
      applyFloodFrame(0);
    }
    updateFloodChips();
    updateFloodTable();
    syncLiveMetricsUI();
    updateHud();
  }

  function setFloodDuration(h) {
    S.flood.durationH = h;
    const rng = $('#rngFloodDur');
    if (rng) {
      rng.value = String(h);
      A.syncRangeVisual(rng, rng.previousElementSibling?.querySelector('output'), fmtHours);
    }
    if (S.mode === 'flood' && !S.running && !floodStarting) {
      floodStarting = true;
      startFlood(false).finally(() => { floodStarting = false; });
    }
    onFloodParamChange(true);
  }

  function updateFloodChips() {
    $$('[data-flood-h]', tabPane).forEach(b => {
      b.classList.toggle('is-active', Number(b.dataset.floodH) === S.flood.durationH);
    });
  }

  function buildFloodTable() {
    if (demState === 'loading') {
      return el('div', { className: 'sim-empty-state', id: 'floodTable' },
        el('div', { textContent: 'Membaca elevasi DTM kawasan...' }),
        el('span', { className: 'skeleton-bar', style: 'width:100%;height:8px;margin-top:8px;' })
      );
    }
    if (demState === 'error') {
      const retryBtn = el('button', { type: 'button', className: 'btn compact', textContent: 'Muat Ulang DTM' });
      retryBtn.addEventListener('click', () => {
        ensureDEM().then(() => renderControls()).catch(() => {});
      });
      return el('div', { className: 'sim-empty-state is-error', id: 'floodTable' },
        el('div', { textContent: 'Proyeksi DTM gagal dimuat: ' + demErrorMsg }),
        el('div', { className: 'sim-empty-actions' }, retryBtn)
      );
    }
    if (!dem) {
      const loadBtn = el('button', { type: 'button', className: 'btn compact', textContent: 'Hitung Proyeksi DTM' });
      loadBtn.addEventListener('click', () => {
        ensureDEM().then(() => renderControls()).catch(() => {});
      });
      return el('div', { className: 'sim-empty-state', id: 'floodTable' },
        el('div', { textContent: 'Data elevasi DTM belum dihitung untuk tabel proyeksi.' }),
        el('div', { className: 'sim-empty-actions' }, loadBtn)
      );
    }

    const wrap = el('div', { className: 'flood-table', id: 'floodTable' });
    wrap.append(el('div', { className: 'flood-row is-head' },
      el('span', { textContent: 'Durasi' }),
      el('span', { textContent: 'Luas genangan' }),
      el('span', { textContent: 'Dalam maks.' })
    ));
    FLOOD_TIMES_H.forEach(h => {
      const st = floodState(h, S.flood.rainMmHr);
      const row = el('button', {
        type: 'button',
        className: 'flood-row' + (S.flood.durationH === h ? ' is-active' : ''),
        'aria-pressed': String(S.flood.durationH === h),
        title: `Tampilkan genangan setelah ${h} jam hujan`
      },
        el('span', { textContent: `${h} jam` }),
        el('span', { textContent: `${fmt(st.areaHa, 1)} ha (${fmt(st.areaPct, 0)}%)` }),
        el('span', { textContent: `${fmt(st.maxDepth, 1)} m` })
      );
      row.dataset.floodH = String(h);
      row.addEventListener('click', () => setFloodDuration(h));
      wrap.append(row);
    });
    return wrap;
  }

  function updateFloodTable() {
    const t = $('#floodTable', tabPane);
    if (t) t.replaceWith(buildFloodTable());
  }

  /* --- 2. FIRE & THERMAL DAMAGE ENGINE --- */
  function fireOriginData(targetId) {
    if (targetId === 'custom' && S.fire.customSpot) {
      return { ...S.fire.customSpot, b: findNearestBuilding(S.fire.customSpot.lon, S.fire.customSpot.lat, 55) };
    }
    if (targetId === 'karhutla') {
      const [lon, lat] = utmToLL(minE + (maxE - minE) * 0.72, minN + (maxN - minN) * 0.78);
      return { lon, lat, elev: null, label: 'Zona Hutan / Karhutla IKN', b: null };
    }
    const b = buildingMeta.get(targetId);
    if (b) return { lon: b.lon, lat: b.lat, elev: b.groundH, label: b.m.name, b };
    return { lon: areaCenterLon, lat: areaCenterLat, elev: null, label: 'Kawasan IKN', b: null };
  }

  function findNearestBuilding(lon, lat, maxMeters = 80) {
    const pt = Cartesian3.fromDegrees(lon, lat, 0);
    let best = null, bestD = maxMeters;
    for (const b of buildingMeta.values()) {
      const bPt = Cartesian3.fromDegrees(b.lon, b.lat, 0);
      const d = Cartesian3.distance(pt, bPt);
      if (d < bestD + b.radius * 0.5) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  function spawnFireHotspot({ lon, lat, elev, label, b, initialPower = 0.25 }) {
    const windMs = S.fire.windKmh / 3.6;
    const radFootprint = b ? clamp(b.radius * 0.55, 8, 28) : 18;
    const baseH = elev + (b ? Math.min(8, b.heightEst * 0.22) : 1.5);

    const flame = makeParticleSystem({
      lon, lat, height: baseH,
      image: sprites.fire,
      emissionRate: 48,
      emitter: new Cesium.CircleEmitter(radFootprint),
      minSize: 7, maxSize: 13,
      minLife: 0.7, maxLife: 1.5,
      minSpeed: 5, maxSpeed: 10,
      startColor: Color.fromCssColorString('#FFF3C4').withAlpha(0.95),
      endColor: Color.fromCssColorString('#DC2626').withAlpha(0.15),
      startScale: 1.0, endScale: 0.25,
      windSpeedMs: windMs * 0.28,
      windAzimuthDeg: S.fire.windDirDeg,
      buoyancy: 6.5
    });

    const smoke = makeParticleSystem({
      lon, lat, height: baseH + 8,
      image: sprites.smoke,
      emissionRate: 28,
      emitter: new Cesium.CircleEmitter(radFootprint * 0.85),
      minSize: 14, maxSize: 26,
      minLife: 3.4, maxLife: 5.8,
      minSpeed: 6, maxSpeed: 11,
      startColor: Color.fromCssColorString('#1F242B').withAlpha(0.72),
      endColor: Color.fromCssColorString('#6B7280').withAlpha(0.03),
      startScale: 0.7, endScale: 3.5,
      windSpeedMs: windMs,
      windAzimuthDeg: S.fire.windDirDeg,
      buoyancy: 3.2
    });

    const embers = makeParticleSystem({
      lon, lat, height: baseH + 4,
      image: sprites.ember,
      emissionRate: 26,
      emitter: new Cesium.CircleEmitter(radFootprint * 0.9),
      minSize: 1.4, maxSize: 2.8,
      minLife: 1.6, maxLife: 3.2,
      minSpeed: 7, maxSpeed: 14,
      startColor: Color.fromCssColorString('#FDE047').withAlpha(0.95),
      endColor: Color.fromCssColorString('#EA580C').withAlpha(0.0),
      startScale: 1.0, endScale: 0.3,
      windSpeedMs: windMs * 1.15,
      windAzimuthDeg: S.fire.windDirDeg,
      buoyancy: 3.5
    });

    // Burn scar and glowing heat core on ground
    const scarEnt = addSimEntity({
      position: Cartesian3.fromDegrees(lon, lat, elev + 0.5),
      ellipse: {
        semiMajorAxis: new Cesium.CallbackProperty(() => radFootprint * (1.2 + S.fire.intensity * 1.35), false),
        semiMinorAxis: new Cesium.CallbackProperty(() => radFootprint * (1.1 + S.fire.intensity * 1.2), false),
        material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(() => {
          const glow = S.fire.extinguishing ? 0.15 : S.fire.intensity;
          return Color.lerp(Color.fromCssColorString('#1F1612'), Color.fromCssColorString('#7C2D12'), glow * 0.65, new Color()).withAlpha(0.62);
        }, false)),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
      }
    });

    return { lon, lat, elev, label, b, flame, smoke, embers, scarEnt, power: initialPower, spreadDone: false };
  }

  async function startFire(flyFocus = true) {
    clearSimVisuals();
    restoreAllBuildings();
    await captureBuildings();

    S.running = true;
    S.paused = false;
    S.elapsed = 0;
    S.fire.extinguishing = false;
    S.fire.intensity = 0.22;
    S.fire.hotspots = [];
    S.fire.maxDamagePct = 0;

    const origin = fireOriginData(S.fire.targetId);
    if (origin.elev == null) origin.elev = await sampleElev(origin.lon, origin.lat, 32);

    S.fire.hotspots.push(spawnFireHotspot({ ...origin, initialPower: 0.25 }));

    if (flyFocus) {
      if (origin.b) A.flyToSphere(origin.b.entry.sphere(), { duration: 1.5 });
      else A.flyToTarget(Cartesian3.fromDegrees(origin.lon, origin.lat, origin.elev), { range: 420, pitch: rad(-36), duration: 1.5 });
    }

    viewer.clock.shouldAnimate = true;
    applyFireFrame(0);
    renderControls();
    updateHud();
    toast(`Simulasi kebakaran aktif di ${origin.label}`);
  }

  function applyFireFrame(dt) {
    if (!S.fire.hotspots.length) return;
    if (!S.paused && dt > 0) {
      if (S.fire.extinguishing) {
        S.fire.intensity = Math.max(0.0, S.fire.intensity - dt * 0.14);
      } else {
        S.fire.intensity = Math.min(1.0, S.fire.intensity + dt * 0.048);
      }
    }

    const k = S.fire.intensity;
    const windMs = S.fire.windKmh / 3.6;

    // Optional realistic downwind ember spread
    if (S.fire.spreadEnabled && !S.fire.extinguishing && k > 0.62 && S.fire.hotspots.length < 3) {
      const main = S.fire.hotspots[0];
      if (!main.spreadDone) {
        main.spreadDone = true;
        const toRad = rad((S.fire.windDirDeg + 180) % 360);
        const [e0, n0] = llToUTM(main.lon, main.lat);
        const jumpM = 48 + S.fire.windKmh * 1.4;
        const [lon2, lat2] = utmToLL(e0 + Math.sin(toRad) * jumpM, n0 + Math.cos(toRad) * jumpM);
        const b2 = findNearestBuilding(lon2, lat2, 65);
        sampleElev(lon2, lat2, main.elev).then(h2 => {
          if (S.running && S.mode === 'fire' && S.fire.hotspots.length < 3) {
            S.fire.hotspots.push(spawnFireHotspot({
              lon: b2 ? b2.lon : lon2,
              lat: b2 ? b2.lat : lat2,
              elev: b2 ? b2.groundH : h2,
              label: b2 ? b2.m.name : 'Api Rambat Lahan',
              b: b2,
              initialPower: 0.45
            }));
            toast(`Percikan bara menyebar searah angin ke ${b2 ? b2.m.name : 'area sekitar'}`);
          }
        });
      }
    }

    let maxBurn = 0;
    for (const hs of S.fire.hotspots) {
      // Update dynamic wind velocity on active particle emitters
      [hs.flame, hs.smoke, hs.embers].forEach(rec => {
        const toRad = rad((S.fire.windDirDeg + 180) % 360);
        const mult = rec === hs.flame ? 0.28 : rec === hs.embers ? 1.15 : 1.0;
        const wE = Math.sin(toRad) * windMs * mult;
        const wN = Math.cos(toRad) * windMs * mult;
        rec.windSpeedMs = windMs * mult;
        rec.windVel.x = rec.east.x * wE + rec.north.x * wN;
        rec.windVel.y = rec.east.y * wE + rec.north.y * wN;
        rec.windVel.z = rec.east.z * wE + rec.north.z * wN;
      });

      hs.flame.sys.emissionRate = S.fire.extinguishing ? k * 25 : 18 + k * 95;
      hs.flame.sys.startScale = 0.65 + k * 0.95;
      hs.embers.sys.emissionRate = S.fire.extinguishing ? k * 10 : 8 + k * 42;
      hs.smoke.sys.emissionRate = S.fire.extinguishing ? 14 + k * 18 : 16 + k * 46;
      hs.smoke.sys.startColor = S.fire.extinguishing
        ? Color.fromCssColorString('#94A3B8').withAlpha(0.55)
        : Color.fromCssColorString('#18181B').withAlpha(0.55 + k * 0.28);

      // Permanent cumulative burn damage on affected building
      if (hs.b) {
        const targetBurn = clamp((k - 0.12) / 0.85, 0, 1);
        hs.b.state.burnRatio = Math.max(hs.b.state.burnRatio, targetBurn);
        const br = hs.b.state.burnRatio;
        if (br > maxBurn) maxBurn = br;

        const sagDz = br > 0.68 ? -((br - 0.68) / 0.32) * Math.min(2.4, hs.b.heightEst * 0.08) : 0;
        const leanRad = br > 0.68 ? ((br - 0.68) / 0.32) * rad(3.2) : 0;
        // Blend from ember-scorched orange-brown during active blaze -> dark charcoal ash once burned
        const charHex = (!S.fire.extinguishing && k > 0.55) ? '#3b1810' : '#1b1411';
        applyBuildingVisuals(hs.b, {
          dz: sagDz,
          roll: leanRad,
          scaleZ: 1 - br * 0.05,
          tintHex: br > 0.06 ? charHex : null,
          tintAmt: clamp(br * 0.88, 0, 0.88)
        });
      }
    }

    S.fire.maxDamagePct = Math.round(maxBurn * 100);
    S.fire.tempC = Math.round(31 + k * (S.fire.extinguishing ? 210 : 880));
    S.fire.pm25 = Math.round(18 + k * (S.fire.extinguishing ? 95 : 340) + (S.fire.hotspots.length - 1) * 70);

    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = -0.09 * k;
      scene.skyAtmosphere.hueShift = 0.03 * k;
      if (scene.fog) scene.fog.density = defaultAtmo.fogDensity + 0.00032 * k;
    }
  }

  /* --- 3. EARTHQUAKE & STRUCTURAL COLLAPSE ENGINE --- */
  function quakeEpicenterData() {
    if (S.quake.epicenter) return S.quake.epicenter;
    const [lon, lat] = utmToLL(minE + (maxE - minE) * 0.44, minN + (maxN - minN) * 0.52);
    return { lon, lat, label: 'Zona Sesar KIPP Tengah' };
  }

  function computePgaG(mag, depthKm, horizDistM) {
    const rKm = Math.hypot(horizDistM / 1000, depthKm);
    const pga = 0.052 * Math.pow(10, 0.47 * (mag - 5.0)) / Math.pow(rKm + 4.2, 1.3);
    return clamp(pga, 0.01, 1.25);
  }

  function mmiLabel(pga) {
    if (pga < 0.04) return 'III (Lemah)';
    if (pga < 0.10) return 'V (Sedang)';
    if (pga < 0.20) return 'VI (Kuat)';
    if (pga < 0.36) return 'VII (Merusak)';
    if (pga < 0.58) return 'VIII (Berat)';
    return 'IX+ (Ekstrem)';
  }

  async function triggerQuake(isAftershock = false) {
    if (!isAftershock) {
      clearSimVisuals();
      restoreAllBuildings();
      S.quake.dustSpawned.clear();
      S.quake.aftershockCount = 0;
    } else {
      S.quake.aftershockCount++;
    }
    await captureBuildings();

    const epi = quakeEpicenterData();
    const epiH = await sampleElev(epi.lon, epi.lat, 30);

    S.running = true;
    S.paused = false;
    S.elapsed = 0;
    S.quake.triggered = true;
    S.quake.tSinceQuake = 0;
    S.quake.pWaveRad = 20;
    S.quake.sWaveRad = 10;

    if (!isAftershock) {
      // Epicenter pin + animated P-wave & S-wave ground rings
      addSimEntity({
        position: Cartesian3.fromDegrees(epi.lon, epi.lat, epiH + 2),
        point: {
          pixelSize: 12,
          color: Color.fromCssColorString('#DC2626'),
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
        }
      });
      addSimEntity({
        position: Cartesian3.fromDegrees(epi.lon, epi.lat, epiH),
        ellipse: {
          semiMajorAxis: new Cesium.CallbackProperty(() => Math.max(15, S.quake.pWaveRad), false),
          semiMinorAxis: new Cesium.CallbackProperty(() => Math.max(15, S.quake.pWaveRad), false),
          fill: false,
          outline: true,
          outlineColor: new Cesium.CallbackProperty(() => Color.fromCssColorString('#0EA5E9').withAlpha(clamp(1 - S.quake.pWaveRad / 4200, 0, 0.85)), false),
          outlineWidth: 3,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
        }
      });
      addSimEntity({
        position: Cartesian3.fromDegrees(epi.lon, epi.lat, epiH),
        ellipse: {
          semiMajorAxis: new Cesium.CallbackProperty(() => Math.max(15, S.quake.sWaveRad), false),
          semiMinorAxis: new Cesium.CallbackProperty(() => Math.max(15, S.quake.sWaveRad), false),
          material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(() => {
            const a = clamp(1 - S.quake.sWaveRad / 3800, 0, 0.24);
            return Color.fromCssColorString('#EA580C').withAlpha(a);
          }, false)),
          outline: true,
          outlineColor: new Cesium.CallbackProperty(() => Color.fromCssColorString('#EF4444').withAlpha(clamp(1 - S.quake.sWaveRad / 3800, 0, 0.9)), false),
          outlineWidth: 4,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
        }
      });
    }

    viewer.clock.shouldAnimate = true;
    applyQuakeFrame(0);
    renderControls();
    updateHud();
    toast(isAftershock ? `Gempa susulan M ${fmt(S.quake.mag - 0.6, 1)} mengguncang kawasan` : `Gempa M ${fmt(S.quake.mag, 1)} dipicu di ${epi.label}`);
  }

  function applyQuakeFrame(dt) {
    if (!S.quake.triggered) return;
    if (!S.paused && dt > 0) S.quake.tSinceQuake += dt;

    const t = S.quake.tSinceQuake;
    // Visually scaled wave speed across 3km KIPP so user clearly sees wavefronts reach buildings
    S.quake.pWaveRad = 20 + t * 920;
    S.quake.sWaveRad = Math.max(0, t - 0.6) * 520;

    const epi = quakeEpicenterData();
    const epiPt = Cartesian3.fromDegrees(epi.lon, epi.lat, 0);
    const [epiE, epiN] = llToUTM(epi.lon, epi.lat);
    const effMag = Math.max(4.5, S.quake.mag - (S.quake.aftershockCount > 0 ? 0.5 : 0));

    let maxPga = 0, collapsed = 0, damaged = 0;

    for (const b of buildingMeta.values()) {
      const bPt = Cartesian3.fromDegrees(b.lon, b.lat, 0);
      const distM = Cartesian3.distance(epiPt, bPt);
      const pga = computePgaG(effMag, S.quake.depthKm, distM);
      b.state.quakePga = Math.max(b.state.quakePga, pga);
      if (b.state.quakePga > maxPga) maxPga = b.state.quakePga;

      const tP = distM / 920;
      const tS = 0.6 + distM / 520;
      const duration = 11.5;

      // Differential structural threshold per building (tall or low-ductility clusters yield slightly earlier)
      const yieldPga = b.m.id === 'masjid' || b.m.id === 'gereja' ? 0.39 : 0.34;
      const severePga = 0.19;

      // Oscillation amplitude
      let dx = 0, dy = 0, dz = 0, swayPitch = 0, swayRoll = 0;
      if (t > tP && t < tS + duration) {
        if (t < tS) {
          // P-wave: vertical high-frequency compression pulse
          const pEnv = Math.sin(((t - tP) / Math.max(0.2, tS - tP)) * Math.PI);
          dz += Math.sin(t * 36 + b.seed) * 0.25 * pga * pEnv;
        } else {
          // S-wave: strong horizontal shear & structural resonance
          const tsRel = t - tS;
          const ramp = Math.min(1, tsRel / 0.8);
          const decay = Math.exp(-0.22 * tsRel);
          const env = ramp * decay;
          const omega = 10.5 / Math.sqrt(Math.max(2, b.floors));
          const sw1 = Math.sin(tsRel * omega * 2.1 + b.seed * 0.13);
          const sw2 = Math.cos(tsRel * omega * 1.7 + b.seed * 0.29);
          const ampM = clamp(pga * 2.4, 0.08, 2.2) * env;
          dx += sw1 * ampM;
          dy += sw2 * ampM;
          dz += Math.sin(tsRel * 22 + b.seed) * 0.16 * pga * env;
          swayPitch = rad(clamp(pga * 7.5, 0.3, 6.5)) * sw2 * env;
          swayRoll = rad(clamp(pga * 7.5, 0.3, 6.5)) * sw1 * env;
        }
      }

      // Permanent progressive collapse or residual tilt after S-wave peak
      const [bE, bN] = llToUTM(b.lon, b.lat);
      const dirAngle = Math.atan2(bE - epiE, bN - epiN) + ((b.seed % 7) - 3) * 0.22;
      let resTiltRad = 0, resSinkM = 0, scaleZ = 1, tintHex = null, tintAmt = 0;

      if (b.state.quakePga >= yieldPga && t > tS + 1.1) {
        const u = clamp((t - (tS + 1.1)) / 3.0, 0, 1);
        const easeFall = u * u; // gravity-accelerated collapse
        const targetTiltDeg = b.m.id === 'kawasan' ? 19 + (b.seed % 9) : 30 + (b.seed % 22);
        const targetSinkM = b.heightEst * (b.m.id === 'kawasan' ? 0.36 : 0.46);
        resTiltRad = rad(targetTiltDeg) * easeFall;
        resSinkM = -targetSinkM * easeFall;
        scaleZ = 1 - 0.16 * easeFall;
        tintHex = '#6e675f';
        tintAmt = 0.56 * easeFall;

        b.state.quakeStatus = u > 0.55 ? 'Roboh' : 'Runtuh Progresif';
        b.state.collapseTiltDeg = targetTiltDeg * easeFall;
        b.state.collapseSinkM = Math.abs(resSinkM);
        collapsed++;

        // Spawn expanding concrete dust plume + rubble footprint once at structural failure onset
        if (u > 0.18 && !S.quake.dustSpawned.has(b.m.id)) {
          S.quake.dustSpawned.add(b.m.id);
          makeParticleSystem({
            lon: b.lon, lat: b.lat, height: b.groundH + 2,
            image: sprites.smoke,
            emissionRate: 24,
            emitter: new Cesium.CircleEmitter(clamp(b.radius * 0.75, 16, 48)),
            minSize: 16, maxSize: 34,
            minLife: 4.0, maxLife: 6.8,
            minSpeed: 3, maxSpeed: 9,
            startColor: Color.fromCssColorString('#D6D0C4').withAlpha(0.76),
            endColor: Color.fromCssColorString('#A8A29E').withAlpha(0.02),
            startScale: 1.0, endScale: 4.6,
            bursts: [new Cesium.ParticleBurst({ time: 0.1, minimum: 45, maximum: 70 })],
            windSpeedMs: 3.5,
            windAzimuthDeg: 130,
            buoyancy: 1.1
          });
          addSimEntity({
            position: Cartesian3.fromDegrees(b.lon, b.lat, b.groundH + 0.4),
            ellipse: {
              semiMajorAxis: clamp(b.radius * 0.95, 22, 65),
              semiMinorAxis: clamp(b.radius * 0.80, 18, 55),
              rotation: dirAngle,
              material: Color.fromCssColorString('#57534E').withAlpha(0.58),
              outline: true,
              outlineColor: Color.fromCssColorString('#EF4444').withAlpha(0.7),
              outlineWidth: 2,
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
            }
          });
        }
      } else if (b.state.quakePga >= severePga && t > tS + 1.0) {
        const u = clamp((t - (tS + 1.0)) / 2.4, 0, 1);
        const tiltDeg = 4 + (b.seed % 6);
        resTiltRad = rad(tiltDeg) * u;
        resSinkM = -1.8 * u;
        tintHex = '#78716C';
        tintAmt = 0.28 * u;
        b.state.quakeStatus = 'Rusak / Miring';
        b.state.collapseTiltDeg = tiltDeg * u;
        b.state.collapseSinkM = Math.abs(resSinkM);
        damaged++;
      } else {
        b.state.quakeStatus = t > tS && t < tS + duration ? 'Berguncang' : 'Utuh';
      }

      const fallPitch = resTiltRad * Math.cos(dirAngle);
      const fallRoll = resTiltRad * Math.sin(dirAngle);

      applyBuildingVisuals(b, {
        dx, dy,
        dz: dz + resSinkM,
        pitch: swayPitch + fallPitch,
        roll: swayRoll + fallRoll,
        scaleZ,
        tintHex,
        tintAmt
      });
    }

    S.quake.maxPga = maxPga;
    S.quake.collapsedCount = collapsed;
    S.quake.damagedCount = damaged;

    // Zero-sum seismic camera tremor during peak S-wave (no residual drift)
    if (S.quake.camShake && !S.paused && !A.prefersReducedMotion() && t > 0.7 && t < 11.0) {
      const sEnv = Math.exp(-0.26 * (t - 0.7)) * clamp(effMag / 8.0, 0.3, 1.0);
      if (sEnv > 0.04) {
        const camDist = Math.max(150, camera.positionCartographic.height || 500);
        const meterAmp = clamp(camDist * 0.0022 * sEnv, 0.15, 2.0);
        const nextR = Math.sin(t * 34) * meterAmp;
        const nextU = Math.cos(t * 29) * meterAmp * 0.75;
        camera.moveRight(nextR - shakeOffsetRight);
        camera.moveUp(nextU - shakeOffsetUp);
        shakeOffsetRight = nextR;
        shakeOffsetUp = nextU;
      } else {
        resetCameraShake();
      }
    } else {
      resetCameraShake();
    }
  }

  function focusGroundLL() {
    const ray = camera.getPickRay(new Cartesian2(scene.canvas.clientWidth * 0.5, scene.canvas.clientHeight * 0.5));
    const hit = ray ? scene.globe.pick(ray, scene) : null;
    if (hit) {
      const c = Cartographic.fromCartesian(hit);
      return { lon: deg(c.longitude), lat: deg(c.latitude), elev: Number.isFinite(c.height) ? c.height : 30 };
    }
    return { lon: areaCenterLon, lat: areaCenterLat, elev: 30 };
  }

  scene.preRender.addEventListener(() => {
    const now = performance.now();
    const dt = lastTickMs ? Math.min(0.05, (now - lastTickMs) / 1000) : 0;
    lastTickMs = now;
    if (!S.running) return;

    if (!S.paused) S.elapsed += dt;
    if (S.mode === 'flood') applyFloodFrame(dt);
    else if (S.mode === 'fire') applyFireFrame(dt);
    else if (S.mode === 'quake') applyQuakeFrame(dt);

    uiSyncAccum += dt;
    if (uiSyncAccum >= 0.16) {
      uiSyncAccum = 0;
      syncLiveMetricsUI();
      updateHud();
    }
  });

  /* ---------------- UI Construction (#tabSim & #simHud) ---------------- */
  function updateModeDots() {
    $$('.sim-mode-btn', tabPane).forEach(btn => {
      const id = btn.dataset.simMode;
      btn.classList.toggle('is-active', id === S.mode);
      btn.setAttribute('aria-pressed', String(id === S.mode));
    });
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `T+${mm}:${ss}`;
  }

  function currentStatusPill() {
    if (!S.running) return { text: 'Siaga', cls: '' };
    if (S.paused) return { text: 'Dijeda', cls: 'is-live' };
    if (S.mode === 'flood') {
      return { text: S.flood.playing ? 'Berjalan' : 'Selesai', cls: 'is-live' };
    }
    if (S.mode === 'fire') {
      return { text: S.fire.extinguishing ? 'Dipadamkan' : 'Berkobar', cls: S.fire.extinguishing ? 'is-live' : 'is-hazard' };
    }
    return { text: 'Aktif', cls: 'is-hazard' };
  }

  function updateHud() {
    if (!simHud) return;
    if (!S.running) {
      simHud.hidden = true;
      simHud.classList.remove('is-hazard', 'is-quake');
      return;
    }
    const modeObj = MODES.find(m => m.id === S.mode) || MODES[0];
    simHud.classList.toggle('is-hazard', S.mode === 'fire');
    simHud.classList.toggle('is-quake', S.mode === 'quake');

    let statText = '';
    if (S.mode === 'flood') {
      const F = S.flood;
      statText = `${fmtHours(F.hour)} · Genangan ${fmt(F.areaHa, 1)} ha · Maks ${fmt(F.maxDepthM, 1)} m`;
    } else if (S.mode === 'fire') {
      statText = `${formatClock(S.elapsed)} · ${S.fire.tempC} °C · Rusak ${S.fire.maxDamagePct}%`;
    } else {
      statText = `${formatClock(S.elapsed)} · M ${fmt(S.quake.mag, 1)} · PGA ${fmt(S.quake.maxPga, 2)} g · ${S.quake.collapsedCount} roboh`;
    }

    simHud.replaceChildren(
      el('span', { className: 'sim-hud-badge' },
        el('i', { className: 'sim-hud-dot', 'aria-hidden': 'true' }),
        el('span', { textContent: modeObj.name })
      ),
      el('span', { className: 'sim-hud-stats', textContent: statText }),
      el('div', { className: 'sim-hud-actions' },
        (() => {
          const b = el('button', { type: 'button', className: 'measure-pill-btn ghost', textContent: S.paused ? 'Lanjut' : 'Jeda' });
          b.addEventListener('click', () => {
            S.paused = !S.paused;
            updateHud();
            renderControls();
          });
          return b;
        })(),
        (() => {
          const r = el('button', { type: 'button', className: 'measure-pill-btn', textContent: 'Pulihkan' });
          r.addEventListener('click', () => {
            clearAllSimulations(true);
            toast('Kondisi kawasan dipulihkan ke normal');
          });
          return r;
        })()
      )
    );
    simHud.hidden = false;
  }

  function makeSlider({ id, label, min, max, step, value, format, onInput }) {
    const inp = el('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), value: String(value) });
    const out = el('output', { className: 'slider-badge', htmlFor: id, textContent: format(Number(value)) });
    A.syncRangeVisual(inp, out, format);
    A.attachScrubFeedback(inp, out);
    inp.addEventListener('input', () => {
      const v = Number(inp.value);
      A.syncRangeVisual(inp, out, format);
      onInput(v, out);
    });
    return el('div', { className: 'slider-block' },
      el('div', { className: 'slider-head' }, el('label', { htmlFor: id, textContent: label }), out),
      inp
    );
  }

  function renderMetricsBlock(items) {
    const grid = el('div', { className: 'sim-metrics-grid', id: 'simMetricsGrid' });
    items.forEach(([k, v, id]) => {
      grid.append(el('div', { className: 'stat-mini' },
        el('span', { className: 'stat-mini-label', textContent: k }),
        el('span', { className: 'stat-mini-val', id, textContent: v })
      ));
    });
    return grid;
  }

  function buildingImpactBadge(b) {
    if (!S.running) return { badgeText: 'Siaga', cls: 'is-idle' };
    let badgeText = 'Aman', cls = 'is-ok';
    if (S.mode === 'flood') {
      const d = b.state.floodDepth;
      if (d > 1.0) { badgeText = `Tergenang ${fmt(d, 1)} m`; cls = 'is-danger'; }
      else if (d > 0.05) { badgeText = `Terendam ${fmt(d, 2)} m`; cls = 'is-warn'; }
      else { badgeText = 'Kering'; cls = 'is-ok'; }
    } else if (S.mode === 'fire') {
      const pct = Math.round(b.state.burnRatio * 100);
      if (pct >= 55) { badgeText = `Hangus ${pct}%`; cls = 'is-danger'; }
      else if (pct > 5) { badgeText = `Terbakar ${pct}%`; cls = 'is-warn'; }
      else { badgeText = 'Aman'; cls = 'is-ok'; }
    } else if (S.mode === 'quake') {
      if (b.state.quakeStatus === 'Roboh' || b.state.quakeStatus === 'Runtuh Progresif') {
        badgeText = `Roboh · ${fmt(b.state.quakePga, 2)}g`; cls = 'is-danger';
      } else if (b.state.quakeStatus === 'Rusak / Miring') {
        badgeText = `Miring ${fmt(b.state.collapseTiltDeg, 0)}°`; cls = 'is-warn';
      } else if (S.quake.triggered) {
        badgeText = `${fmt(b.state.quakePga, 2)}g · Utuh`; cls = 'is-ok';
      } else {
        badgeText = 'Siaga'; cls = 'is-idle';
      }
    }
    return { badgeText, cls };
  }

  function renderBuildingImpactList() {
    const wrap = el('div', { className: 'sim-impact-list', id: 'simImpactList' });
    const list = [...buildingMeta.values()];
    if (!list.length) {
      wrap.append(el('p', { className: 'hint', textContent: 'Memuat daftar model bangunan kawasan...' }));
      return wrap;
    }
    list.forEach(b => {
      const { badgeText, cls } = buildingImpactBadge(b);
      const badgeEl = el('span', { className: `sim-impact-badge ${cls}`, textContent: badgeText });
      badgeEl.dataset.simBadgeFor = b.m.id;
      const item = el('button', { type: 'button', className: 'sim-impact-item', title: 'Fokus kamera ke ' + b.m.name },
        el('span', { className: 'sim-impact-name', textContent: b.m.name }),
        badgeEl
      );
      item.addEventListener('click', () => A.flyToSphere(b.entry.sphere()));
      wrap.append(item);
    });
    return wrap;
  }

  function syncLiveMetricsUI() {
    if (!tabPane.classList.contains('active')) return;
    const statusEl = $('#simStatusPill', tabPane);
    if (statusEl) {
      const st = currentStatusPill();
      statusEl.textContent = st.text;
      statusEl.className = 'sim-head-status' + (st.cls ? ' ' + st.cls : '');
    }

    if (S.mode === 'flood') {
      const F = S.flood;
      const set = (id, v) => { const n = $('#' + id); if (n) n.textContent = v; };
      set('mFloodElev', Number.isFinite(F.waterElev) ? fmt(F.waterElev, 1) + ' m' : 'Belum tergenang');
      set('mFloodArea', `${fmt(F.areaHa, 1)} ha (${fmt(F.areaPct, 0)}%)`);
      set('mFloodDepth', fmt(F.maxDepthM, 1) + ' m');
      set('mFloodBld', `${F.affectedCount} gedung`);
      set('mFloodProgText', `${fmtHours(F.hour)} / ${fmtHours(F.durationH)}`);
      const fill = $('#mFloodProgBar');
      if (fill) {
        const pct = F.durationH > 0 ? clamp((F.hour / F.durationH) * 100, 0, 100) : 0;
        fill.style.width = `${pct.toFixed(1)}%`;
      }
    } else if (S.mode === 'fire') {
      const set = (id, v) => { const n = $('#' + id); if (n) n.textContent = v; };
      set('mFireTemp', `${S.fire.tempC} °C`);
      set('mFireDmg', `${S.fire.maxDamagePct}%`);
      set('mFirePm', `${S.fire.pm25} µg/m³`);
      set('mFireSpots', `${S.fire.hotspots.length} titik`);
    } else if (S.mode === 'quake') {
      const set = (id, v) => { const n = $('#' + id); if (n) n.textContent = v; };
      set('mQuakePga', fmt(S.quake.maxPga, 2) + ' g');
      set('mQuakeMmi', mmiLabel(S.quake.maxPga));
      set('mQuakeCol', `${S.quake.collapsedCount} roboh`);
      set('mQuakeDmg', `${S.quake.damagedCount} miring`);
    }

    const imp = $('#simImpactList');
    if (imp) {
      const badges = $$('[data-sim-badge-for]', imp);
      if (badges.length !== buildingMeta.size) {
        imp.replaceWith(renderBuildingImpactList());
      } else {
        badges.forEach(elBadge => {
          const b = buildingMeta.get(elBadge.dataset.simBadgeFor);
          if (!b) return;
          const { badgeText, cls } = buildingImpactBadge(b);
          if (elBadge.textContent !== badgeText) elBadge.textContent = badgeText;
          const nextCls = `sim-impact-badge ${cls}`;
          if (elBadge.className !== nextCls) elBadge.className = nextCls;
        });
      }
    }
  }

  let floodDetailsOpen = false;

  function renderControls() {
    tabPane.replaceChildren();

    // 1. Pilihan Skenario (3-kolom seimbang)
    const modeGrid = el('div', { className: 'sim-mode-grid', role: 'group', 'aria-label': 'Pilih jenis simulasi' });
    MODES.forEach(m => {
      const btn = el('button', {
        type: 'button',
        className: 'sim-mode-btn' + (S.mode === m.id ? ' is-active' : ''),
        'aria-pressed': String(S.mode === m.id)
      });
      btn.dataset.simMode = m.id;
      btn.innerHTML = `<span class="sim-mode-ico">${m.icon}</span><span class="sim-mode-name">${m.name}</span>`;
      btn.addEventListener('click', () => {
        if (S.mode === m.id) return;
        if (S.running) clearAllSimulations(true);
        S.mode = m.id;
        syncLiveWindIfAvailable();
        updateModeDots();
        renderControls();
      });
      modeGrid.append(btn);
    });
    tabPane.append(el('div', { className: 'group' }, el('h2', { textContent: 'Pilih Simulasi' }), modeGrid));

    // 2. Parameter & Kendali
    const paramGroup = el('div', { className: 'group' });
    const statusInfo = currentStatusPill();
    const statusBadge = el('span', {
      id: 'simStatusPill',
      className: 'sim-head-status' + (statusInfo.cls ? ' ' + statusInfo.cls : ''),
      textContent: statusInfo.text
    });

    if (S.mode === 'flood') {
      const F = S.flood;
      const chips = el('div', { className: 'sim-preset-row', role: 'group', 'aria-label': 'Preset durasi hujan' });
      FLOOD_PRESETS_H.forEach(h => {
        const b = el('button', {
          type: 'button',
          className: 'chip-btn' + (F.durationH === h ? ' is-active' : ''),
          'aria-pressed': String(F.durationH === h),
          textContent: `${h} jam`
        });
        b.dataset.floodH = String(h);
        b.addEventListener('click', () => setFloodDuration(h));
        chips.append(b);
      });

      paramGroup.append(
        el('div', { className: 'group-head-row' }, el('h2', { textContent: 'Banjir Kawasan (DTM)' }), statusBadge),
        el('p', { className: 'hint', textContent: 'Limpasan hujan mengisi cekungan DTM mulai dari elevasi terendah kawasan.' }),
        makeSlider({
          id: 'rngFloodRain', label: 'Intensitas hujan', min: 10, max: 200, step: 5, value: F.rainMmHr,
          format: v => `${Math.round(v)} mm/jam`,
          onInput: v => { F.rainMmHr = v; onFloodParamChange(false); }
        }),
        makeSlider({
          id: 'rngFloodDur', label: 'Durasi hujan', min: 1, max: 72, step: 1, value: F.durationH,
          format: fmtHours,
          onInput: v => { F.durationH = v; onFloodParamChange(true); }
        }),
        chips
      );

      if (S.running) {
        const pct = F.durationH > 0 ? clamp((F.hour / F.durationH) * 100, 0, 100) : 0;
        const fill = el('div', { className: 'sim-progress-fill', id: 'mFloodProgBar' });
        fill.style.width = `${pct.toFixed(1)}%`;
        paramGroup.append(
          el('div', { className: 'sim-progress-wrap' },
            el('div', { className: 'sim-progress-head' },
              el('span', { textContent: 'Progres genangan' }),
              el('strong', { id: 'mFloodProgText', textContent: `${fmtHours(F.hour)} / ${fmtHours(F.durationH)}` })
            ),
            el('div', { className: 'sim-progress-track' }, fill)
          )
        );
      }

      const act = el('div', { className: 'sim-actions-row' });
      const runBtn = el('button', {
        type: 'button',
        className: 'btn btn-primary-sim',
        textContent: S.running ? 'Putar Ulang' : 'Mulai Simulasi'
      });
      runBtn.addEventListener('click', () => {
        if (!S.running) {
          if (floodStarting) return;
          floodStarting = true;
          startFlood(true).finally(() => { floodStarting = false; });
        } else {
          F.hour = 0;
          F.playing = true;
          S.paused = false;
          renderControls();
          updateHud();
        }
      });
      act.append(runBtn);

      if (S.running) {
        const pauseBtn = el('button', {
          type: 'button',
          className: 'btn ghost compact',
          textContent: S.paused ? 'Lanjut' : 'Jeda'
        });
        pauseBtn.addEventListener('click', () => {
          S.paused = !S.paused;
          renderControls();
          updateHud();
        });
        act.append(pauseBtn);
      }

      const rstBtn = el('button', {
        type: 'button',
        className: 'btn ghost',
        textContent: 'Surutkan',
        disabled: !S.running
      });
      rstBtn.addEventListener('click', () => { clearAllSimulations(true); toast('Genangan banjir disurutkan'); });
      act.append(rstBtn);
      paramGroup.append(act);
    } else if (S.mode === 'fire') {
      paramGroup.append(
        el('div', { className: 'group-head-row' }, el('h2', { textContent: 'Kebakaran & Sebaran Asap' }), statusBadge)
      );
      const sel = el('select', { id: 'selFireTarget', className: 'sim-select', 'aria-label': 'Titik awal kebakaran' });
      [...(A.models.lod3 || []), ...(A.models.lod1 || [])].forEach(m => {
        sel.append(el('option', { value: m.id, textContent: m.name, selected: S.fire.targetId === m.id }));
      });
      sel.append(el('option', { value: 'karhutla', textContent: 'Zona Hutan / Karhutla IKN', selected: S.fire.targetId === 'karhutla' }));
      if (S.fire.customSpot) {
        sel.append(el('option', { value: 'custom', textContent: S.fire.customSpot.label, selected: S.fire.targetId === 'custom' }));
      }
      sel.addEventListener('change', () => {
        S.fire.targetId = sel.value;
        if (S.running) startFire(true);
      });

      const pickBtn = el('button', {
        type: 'button',
        className: 'btn compact' + (S.pickTargetMode === 'fire' ? ' on' : ''),
        'aria-pressed': String(S.pickTargetMode === 'fire'),
        textContent: S.pickTargetMode === 'fire' ? 'Batal Pilih' : 'Pilih di Peta'
      });
      pickBtn.addEventListener('click', () => {
        S.pickTargetMode = S.pickTargetMode === 'fire' ? null : 'fire';
        renderControls();
        if (S.pickTargetMode) toast('Klik gedung atau lahan pada peta 3D untuk menaruh titik api');
      });

      const spreadChk = el('input', { type: 'checkbox', id: 'chkFireSpread', className: 'switch-input', checked: S.fire.spreadEnabled });
      spreadChk.addEventListener('change', () => { S.fire.spreadEnabled = spreadChk.checked; });

      paramGroup.append(
        el('div', { className: 'sim-field' },
          el('div', { className: 'tool-subrow', style: 'margin-top:0;margin-bottom:5px;' },
            el('label', { className: 'sim-field-label', htmlFor: 'selFireTarget', style: 'margin:0;', textContent: 'Titik awal kebakaran' }),
            pickBtn
          ),
          sel
        ),
        ...(S.pickTargetMode === 'fire'
          ? [el('p', { className: 'sim-pick-note', textContent: 'Klik gedung atau area di peta 3D untuk memicu titik api.' })]
          : []),
        makeSlider({
          id: 'rngFireWind', label: 'Kecepatan angin', min: 4, max: 60, step: 2, value: S.fire.windKmh,
          format: v => `${Math.round(v)} km/jam`,
          onInput: v => { S.fire.windKmh = v; }
        }),
        makeSlider({
          id: 'rngFireDir', label: 'Arah datang angin', min: 0, max: 355, step: 5, value: S.fire.windDirDeg,
          format: v => `${Math.round(v)}° · ${windCardinal(v)}`,
          onInput: v => { S.fire.windDirDeg = v; }
        }),
        el('label', { className: 'switch-row', htmlFor: 'chkFireSpread' },
          el('span', { className: 'switch-label', textContent: 'Penjalaran bara searah angin' }),
          el('span', { className: 'switch-control' }, spreadChk, el('span', { className: 'switch-track', 'aria-hidden': 'true' }, el('span', { className: 'switch-thumb' })))
        )
      );

      const act = el('div', { className: 'sim-actions-row' });
      const runBtn = el('button', {
        type: 'button',
        className: 'btn btn-primary-sim is-danger',
        textContent: S.running ? (S.fire.extinguishing ? 'Kobar Ulang' : 'Padamkan Api') : 'Picu Kebakaran'
      });
      runBtn.addEventListener('click', () => {
        if (!S.running) startFire(true);
        else {
          S.fire.extinguishing = !S.fire.extinguishing;
          toast(S.fire.extinguishing ? 'Pemadaman dimulai, kerusakan hangus tetap tercatat' : 'Api kembali berkobar');
          renderControls();
        }
      });
      act.append(runBtn);

      if (S.running) {
        const pauseBtn = el('button', {
          type: 'button',
          className: 'btn ghost compact',
          textContent: S.paused ? 'Lanjut' : 'Jeda'
        });
        pauseBtn.addEventListener('click', () => {
          S.paused = !S.paused;
          renderControls();
          updateHud();
        });
        act.append(pauseBtn);
      }

      const rstBtn = el('button', {
        type: 'button',
        className: 'btn ghost',
        textContent: 'Pulihkan',
        disabled: !S.running
      });
      rstBtn.addEventListener('click', () => { clearAllSimulations(true); toast('Gedung dan zona dipulihkan'); });
      act.append(rstBtn);
      paramGroup.append(act);
    } else if (S.mode === 'quake') {
      const epi = quakeEpicenterData();
      paramGroup.append(
        el('div', { className: 'group-head-row' }, el('h2', { textContent: 'Skenario Gempa Bumi' }), statusBadge)
      );
      const pickBtn = el('button', {
        type: 'button',
        className: 'btn compact' + (S.pickTargetMode === 'quake' ? ' on' : ''),
        'aria-pressed': String(S.pickTargetMode === 'quake'),
        textContent: S.pickTargetMode === 'quake' ? 'Batal Pilih' : 'Pilih di Peta'
      });
      pickBtn.addEventListener('click', () => {
        S.pickTargetMode = S.pickTargetMode === 'quake' ? null : 'quake';
        renderControls();
        if (S.pickTargetMode) toast('Klik lokasi episenter gempa pada peta 3D');
      });

      const shakeChk = el('input', { type: 'checkbox', id: 'chkCamShake', className: 'switch-input', checked: S.quake.camShake });
      shakeChk.addEventListener('change', () => { S.quake.camShake = shakeChk.checked; });

      paramGroup.append(
        el('div', { className: 'sim-location-row' },
          el('div', { className: 'sim-location-meta' },
            el('span', { className: 'sim-location-kicker', textContent: 'Pusat episenter' }),
            el('span', { className: 'sim-location-val', textContent: epi.label })
          ),
          pickBtn
        ),
        ...(S.pickTargetMode === 'quake'
          ? [el('p', { className: 'sim-pick-note', textContent: 'Klik titik pada peta 3D untuk memindahkan episenter gempa.' })]
          : []),
        makeSlider({
          id: 'rngQuakeMag', label: 'Magnitudo', min: 4.8, max: 8.2, step: 0.1, value: S.quake.mag,
          format: v => `M ${fmt(v, 1)}`,
          onInput: v => { S.quake.mag = v; }
        }),
        makeSlider({
          id: 'rngQuakeDepth', label: 'Kedalaman hiposenter', min: 8, max: 50, step: 2, value: S.quake.depthKm,
          format: v => `${Math.round(v)} km`,
          onInput: v => { S.quake.depthKm = v; }
        }),
        el('label', { className: 'switch-row', htmlFor: 'chkCamShake' },
          el('span', { className: 'switch-label', textContent: 'Getaran seismik kamera' }),
          el('span', { className: 'switch-control' }, shakeChk, el('span', { className: 'switch-track', 'aria-hidden': 'true' }, el('span', { className: 'switch-thumb' })))
        )
      );

      const act = el('div', { className: 'sim-actions-row' });
      const runBtn = el('button', {
        type: 'button',
        className: 'btn btn-primary-sim is-quake',
        textContent: S.quake.triggered ? 'Gempa Susulan' : 'Picu Gempa'
      });
      runBtn.addEventListener('click', () => triggerQuake(S.quake.triggered));
      act.append(runBtn);

      if (S.running) {
        const pauseBtn = el('button', {
          type: 'button',
          className: 'btn ghost compact',
          textContent: S.paused ? 'Lanjut' : 'Jeda'
        });
        pauseBtn.addEventListener('click', () => {
          S.paused = !S.paused;
          renderControls();
          updateHud();
        });
        act.append(pauseBtn);
      }

      const rstBtn = el('button', {
        type: 'button',
        className: 'btn ghost',
        textContent: 'Pulihkan',
        disabled: !S.running
      });
      rstBtn.addEventListener('click', () => { clearAllSimulations(true); toast('Seluruh struktur bangunan dipulihkan'); });
      act.append(rstBtn);
      paramGroup.append(act);
    }

    tabPane.append(paramGroup);

    // 3. Ringkasan Dampak & Status Bangunan
    const impactGroup = el('div', { className: 'group' });
    impactGroup.append(el('h2', { textContent: S.running ? 'Ringkasan Dampak' : 'Pratinjau & Status Bangunan' }));

    if (!S.running) {
      if (S.mode === 'flood') {
        impactGroup.append(
          el('div', { className: 'sim-empty-state', textContent: 'Pilih durasi pada tabel proyeksi atau tekan Mulai Simulasi untuk melihat genangan di peta 3D.' }),
          el('h3', { className: 'sim-subhead', textContent: 'Proyeksi Genangan DTM' }),
          buildFloodTable()
        );
      } else {
        impactGroup.append(
          el('div', {
            className: 'sim-empty-state',
            textContent: S.mode === 'fire'
              ? 'Belum ada kebakaran aktif. Pilih titik awal atau klik peta, lalu tekan Picu Kebakaran.'
              : 'Belum ada gempa dipicu. Atur magnitudo dan episenter, lalu tekan Picu Gempa.'
          }),
          el('h3', { className: 'sim-subhead', textContent: 'Bangunan Terpantau' }),
          renderBuildingImpactList()
        );
      }
    } else {
      if (S.mode === 'flood') {
        const F = S.flood;
        impactGroup.append(renderMetricsBlock([
          ['Muka Air', Number.isFinite(F.waterElev) ? fmt(F.waterElev, 1) + ' m' : 'Belum tergenang', 'mFloodElev'],
          ['Luas Genangan', `${fmt(F.areaHa, 1)} ha (${fmt(F.areaPct, 0)}%)`, 'mFloodArea'],
          ['Kedalaman Maks', fmt(F.maxDepthM, 1) + ' m', 'mFloodDepth'],
          ['Terdampak', `${F.affectedCount} gedung`, 'mFloodBld']
        ]));
        const det = el('details', { className: 'sim-details', open: floodDetailsOpen },
          el('summary', { textContent: 'Tabel proyeksi durasi hujan' }),
          buildFloodTable()
        );
        det.addEventListener('toggle', () => { floodDetailsOpen = det.open; });
        impactGroup.append(det);
      } else if (S.mode === 'fire') {
        impactGroup.append(renderMetricsBlock([
          ['Suhu Inti', `${S.fire.tempC} °C`, 'mFireTemp'],
          ['Kerusakan', `${S.fire.maxDamagePct}%`, 'mFireDmg'],
          ['Estimasi PM2.5', `${S.fire.pm25} µg/m³`, 'mFirePm'],
          ['Titik Api', `${S.fire.hotspots.length} titik`, 'mFireSpots']
        ]));
      } else if (S.mode === 'quake') {
        impactGroup.append(renderMetricsBlock([
          ['PGA Maks', fmt(S.quake.maxPga, 2) + ' g', 'mQuakePga'],
          ['Skala MMI', mmiLabel(S.quake.maxPga), 'mQuakeMmi'],
          ['Struktur Roboh', `${S.quake.collapsedCount} roboh`, 'mQuakeCol'],
          ['Rusak / Miring', `${S.quake.damagedCount} miring`, 'mQuakeDmg']
        ]));
      }
      impactGroup.append(
        el('h3', { className: 'sim-subhead', textContent: 'Status Bangunan' }),
        renderBuildingImpactList()
      );
    }

    tabPane.append(impactGroup);
  }

  /* ---------------- Map Click Picking & Inspector Integration ---------------- */
  function handleMapClick(screenPos, pickPosFn) {
    if (!S.pickTargetMode) return false;
    const mode = S.pickTargetMode;
    const c = pickPosFn(screenPos);
    if (!c) return true;
    const g = Cartographic.fromCartesian(c);
    const lon = deg(g.longitude), lat = deg(g.latitude);
    const elev = Number.isFinite(g.height) ? g.height : 30;
    const [e, n] = llToUTM(lon, lat);

    S.pickTargetMode = null;
    if (mode === 'fire') {
      const b = findNearestBuilding(lon, lat, 60);
      S.fire.customSpot = {
        lon: b ? b.lon : lon,
        lat: b ? b.lat : lat,
        elev: b ? b.groundH : elev,
        label: b ? b.m.name : `Titik Pilihan (${fmt(e, 0)}, ${fmt(n, 0)})`
      };
      S.fire.targetId = 'custom';
      startFire(false);
    } else if (mode === 'quake') {
      S.quake.epicenter = { lon, lat, label: `Episenter (${fmt(e, 0)}, ${fmt(n, 0)})` };
      triggerQuake(false);
    }
    return true;
  }

  function getBuildingStatusRows(buildingId) {
    const b = buildingMeta.get(buildingId);
    if (!b || !S.running) return [];
    const rows = [];
    if (S.mode === 'flood') {
      rows.push(['Simulasi Banjir', b.state.floodDepth > 0.05 ? `Tergenang ${fmt(b.state.floodDepth, 2)} m` : 'Aman / Tidak tergenang']);
    } else if (S.mode === 'fire') {
      const pct = Math.round(b.state.burnRatio * 100);
      rows.push(['Simulasi Kebakaran', pct > 0 ? `Terbakar ${pct}% (${pct >= 55 ? 'Hangus Berat' : 'Terdampak'})` : 'Aman']);
    } else if (S.mode === 'quake') {
      rows.push(['Simulasi Gempa', `${b.state.quakeStatus} (PGA ${fmt(b.state.quakePga, 2)} g)`]);
      if (b.state.collapseTiltDeg > 0.5) {
        rows.push(['Deformasi Struktur', `Miring ${fmt(b.state.collapseTiltDeg, 1)}° · Amblas ${fmt(b.state.collapseSinkM, 1)} m`]);
      }
    }
    return rows;
  }

  syncLiveWindIfAvailable();
  renderControls();

  const simTabBtn = $('#tabBtnSim');
  if (simTabBtn) {
    simTabBtn.addEventListener('click', () => {
      if (S.mode === 'flood' && demState === 'idle') {
        ensureDEM().catch(e => console.warn('[banjir]', e));
      }
    });
  }

  Object.assign(window.TwinSim, {
    onModelsReady: () => {
      captureBuildings().then(() => {
        setTimeout(() => {
          ensureDEM().catch(e => console.warn('[banjir]', e));
        }, 400);
        renderControls();
      });
    },
    handleMapClick,
    getBuildingStatusRows,
    reset: () => clearAllSimulations(true)
  });
}

let initialized = false;
function init(A) {
  if (initialized || !A) return;
  initialized = true;
  try { initImpl(A); }
  catch (e) {
    console.error('[simulations] gagal dimulai', e);
    A.toast?.('Modul simulasi gagal dimulai: ' + (e.message || e));
  }
}

window.TwinSim = { init };
if (window.TwinApp) init(window.TwinApp);
})();
