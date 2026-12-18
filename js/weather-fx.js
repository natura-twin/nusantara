/* ==========================================================================
   EFEK CUACA 3D PADA AREA KAJIAN
   Hujan, awan badai, petir, dan peredupan cahaya digambar di koordinat dunia
   (bukan overlay 2D di layar), sehingga ikut bergerak/zoom bersama kamera dan
   hanya terjadi di dalam tapak kawasan kajian.
   ========================================================================== */
(() => {
'use strict';

function create(viewer, area) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const { Cartesian2, Cartesian3, Color, Matrix4 } = Cesium;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const toRad = Cesium.Math.toRadians;
  const M_PER_LAT = 111320;
  const mPerLon = lat => 111320 * Math.cos(toRad(lat));

  /* ---------- Sprite ---------- */
  const rainSprite = (() => {
    const c = document.createElement('canvas');
    c.width = 12;
    c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(6, 0, 6, 64);
    gr.addColorStop(0.0, 'rgba(210,228,245,0)');
    gr.addColorStop(0.4, 'rgba(210,228,245,0.55)');
    gr.addColorStop(0.9, 'rgba(235,245,255,0.8)');
    gr.addColorStop(1.0, 'rgba(255,255,255,0)');
    g.strokeStyle = gr;
    g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(6, 3);
    g.lineTo(6, 61);
    g.stroke();
    return c;
  })();

  const cloudSprite = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    for (let i = 0; i < 12; i++) {
      const x = rnd(70, 186), y = rnd(80, 176), r = rnd(46, 82);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(70,80,98,0.5)');
      gr.addColorStop(0.6, 'rgba(84,94,112,0.26)');
      gr.addColorStop(1, 'rgba(96,106,124,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
    }
    return c;
  })();

  /* ---------- Util geometri ---------- */
  const enuAt = (lon, lat, h) => Cesium.Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat, h));
  const axis = (m, i) => new Cartesian3(m[i], m[i + 1], m[i + 2]);   // 0 = timur, 4 = utara, 8 = atas

  function windWorld(m, windMs, windDirDeg) {
    const to = toRad((windDirDeg + 180) % 360);   // arah angin meteorologi = arah datang
    const east = axis(m, 0), north = axis(m, 4);
    const out = new Cartesian3();
    Cartesian3.multiplyByScalar(east, Math.sin(to) * windMs, out);
    Cartesian3.add(out, Cartesian3.multiplyByScalar(north, Math.cos(to) * windMs, new Cartesian3()), out);
    return out;
  }

  /* Pusat kotak efek digeser agar tetap berada di dalam tapak area kajian */
  function clampCenter(f, widthM) {
    const halfLat = widthM / 2 / M_PER_LAT;
    const halfLon = widthM / 2 / mPerLon(f.lat);
    const lonLo = area.west + halfLon, lonHi = area.east - halfLon;
    const latLo = area.south + halfLat, latHi = area.north - halfLat;
    return {
      lon: lonLo < lonHi ? clamp(f.lon, lonLo, lonHi) : (area.west + area.east) / 2,
      lat: latLo < latHi ? clamp(f.lat, latLo, latHi) : (area.south + area.north) / 2
    };
  }

  /* ---------- Status ---------- */
  let kind = null;
  let rain = null;
  let clouds = null;
  let wash = null;
  let strikeEnts = [];
  let clock = 0;
  let nextFlash = 1.6;
  let flashAge = 99;
  let flashAmp = 0;
  let lastCloudK = -1;

  const washColor = new Color(0.06, 0.09, 0.16, 0.2);
  const boltColor = new Color(0.86, 0.92, 1.0, 1.0);
  const glowColor = new Color(0.75, 0.86, 1.0, 0);
  const cloudGlowColor = new Color(0.82, 0.9, 1.0, 0);

  /* ---------- Peredupan area kajian (poligon menempel di tanah & bangunan) ---------- */
  function buildWash() {
    const flat = [];
    area.polygonLL.forEach(([lon, lat]) => flat.push(lon, lat));
    wash = viewer.entities.add({
      polygon: {
        hierarchy: Cartesian3.fromDegreesArray(flat),
        material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(() => washColor, false)),
        classificationType: Cesium.ClassificationType.BOTH
      }
    });
  }

  /* ---------- Hujan: partikel jatuh dalam ruang 3D di atas area kajian ---------- */
  function buildRain() {
    const emitter = new Cesium.BoxEmitter(new Cartesian3(800, 800, 20));
    const vel = new Cartesian3();
    const sys = scene.primitives.add(new Cesium.ParticleSystem({
      image: rainSprite,
      startColor: Color.fromCssColorString('#CFE3F5').withAlpha(0.5),
      endColor: Color.fromCssColorString('#CFE3F5').withAlpha(0.3),
      imageSize: new Cartesian2(0.45, 9),
      sizeInMeters: true,
      minimumParticleLife: 6,
      maximumParticleLife: 7,
      minimumSpeed: 0.01,
      maximumSpeed: 0.02,
      minimumMass: 0.85,
      maximumMass: 1.15,
      emissionRate: 800,
      emitter,
      lifetime: 1e9,
      updateCallback: p => { Cartesian3.multiplyByScalar(vel, p.mass, p.velocity); }
    }));
    rain = { sys, emitter, vel };
  }

  function updateRain(o, f) {
    const k = o.intensity;
    const speed = 26 + 10 * k;
    const topH = 200;
    const dist = Cartesian3.distance(camera.positionWC, Cartesian3.fromDegrees(f.lon, f.lat, f.elev));
    const w = clamp(dist * 1.3, 450, 1500);
    const c = clampCenter(f, w);
    const m = enuAt(c.lon, c.lat, f.elev + topH);

    const life = (topH + 30) / speed;
    rain.sys.minimumParticleLife = life;
    rain.sys.maximumParticleLife = life * 1.1;
    rain.sys.modelMatrix = m;
    rain.emitter.dimensions = new Cartesian3(w, w, 20);

    /* kerapatan tetap per volume: hujan terlihat sebagai tirai tipis, tidak menutup pandangan */
    const density = 3.2e-5 + 3.6e-5 * k;
    rain.sys.emissionRate = clamp(density * w * w * (topH + 30) / life, 200, 2200);

    const windMs = (o.windKmh / 3.6) * 0.6;
    const down = Cartesian3.multiplyByScalar(axis(m, 8), -speed, new Cartesian3());
    Cartesian3.add(down, windWorld(m, windMs, o.windDirDeg), rain.vel);
  }

  /* ---------- Awan badai di atas area kajian ---------- */
  function buildClouds() {
    const emitter = new Cesium.BoxEmitter(new Cartesian3(2000, 2000, 60));
    const vel = new Cartesian3();
    const sys = scene.primitives.add(new Cesium.ParticleSystem({
      image: cloudSprite,
      startColor: Color.fromCssColorString('#3F4A5E').withAlpha(0.2),
      endColor: Color.fromCssColorString('#5A6578').withAlpha(0.04),
      minimumImageSize: new Cartesian2(500, 500),
      maximumImageSize: new Cartesian2(950, 950),
      sizeInMeters: true,
      minimumParticleLife: 40,
      maximumParticleLife: 70,
      minimumSpeed: 0.01,
      maximumSpeed: 0.02,
      emissionRate: 2.5,
      bursts: [new Cesium.ParticleBurst({ time: 0, minimum: 70, maximum: 90 })],
      emitter,
      lifetime: 1e9,
      updateCallback: p => { Cartesian3.clone(vel, p.velocity); }
    }));
    clouds = { sys, emitter, vel };
    lastCloudK = -1;
  }

  function updateClouds(o) {
    const cLon = (area.west + area.east) / 2, cLat = (area.south + area.north) / 2;
    const wM = (area.east - area.west) * mPerLon(cLat) * 1.15;
    const hM = (area.north - area.south) * M_PER_LAT * 1.15;
    const m = enuAt(cLon, cLat, area.zMax() + 600);
    clouds.sys.modelMatrix = m;
    clouds.emitter.dimensions = new Cartesian3(wM, hM, 60);
    Cartesian3.clone(windWorld(m, (o.windKmh / 3.6) * 0.3, o.windDirDeg), clouds.vel);
    if (Math.abs(o.intensity - lastCloudK) > 0.02) {
      lastCloudK = o.intensity;
      clouds.sys.startColor = Color.fromCssColorString('#3F4A5E').withAlpha(0.12 + 0.14 * o.intensity);
    }
  }

  /* ---------- Petir: batang kilat 3D, cahaya awan, dan cahaya di tanah ---------- */
  function clearStrike() {
    while (strikeEnts.length) viewer.entities.remove(strikeEnts.pop());
  }

  function makeStrike(f) {
    clearStrike();
    /* titik sambaran acak di sekitar titik pandang, selalu di dalam area kajian */
    const a = rnd(0, Math.PI * 2), r = Math.sqrt(Math.random()) * 650;
    const lon = clamp(f.lon + Math.sin(a) * r / mPerLon(f.lat), area.west, area.east);
    const lat = clamp(f.lat + Math.cos(a) * r / M_PER_LAT, area.south, area.north);
    const ground = area.groundAt(lon, lat) ?? f.elev;
    const H = Math.max(area.zMax() + 550 - ground, 450);
    const frame = enuAt(lon, lat, ground);

    const toWorld = ([x, y, z]) => Matrix4.multiplyByPoint(frame, new Cartesian3(x, y, z), new Cartesian3());
    const walk = (x0, y0, z0, dz, steps, spread, drift) => {
      const pts = [[x0, y0, z0]];
      for (let i = 1; i <= steps; i++) {
        const p = pts[i - 1];
        pts.push([p[0] + rnd(-spread, spread) + drift[0], p[1] + rnd(-spread, spread) + drift[1], z0 - dz * i / steps]);
      }
      return pts;
    };

    const main = walk(0, 0, H, H, 18, H / 18 * 0.42, [0, 0]);
    const paths = [{ pts: main, width: 5 }];
    [5, 9, 13].forEach(i => {
      const [x, y, z] = main[i];
      const ang = rnd(0, Math.PI * 2);
      paths.push({ pts: walk(x, y, z, rnd(80, 170), 5, 14, [Math.sin(ang) * 14, Math.cos(ang) * 14]), width: 2.4 });
    });

    paths.forEach(p => {
      strikeEnts.push(viewer.entities.add({
        polyline: {
          positions: p.pts.map(toWorld),
          width: p.width,
          arcType: Cesium.ArcType.NONE,
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.28,
            color: new Cesium.CallbackProperty(() => boltColor, false)
          }),
          show: new Cesium.CallbackProperty(() => flashAmp > 0.02, false)
        }
      }));
    });

    /* cahaya di tanah: tiga cakram bertumpuk meniru gradasi */
    [[900, 0.35], [560, 0.5], [280, 0.75]].forEach(([radius, mult]) => {
      const col = new Color(0.75, 0.86, 1.0, 0);
      strikeEnts.push(viewer.entities.add({
        position: Cartesian3.fromDegrees(lon, lat, ground),
        ellipse: {
          semiMajorAxis: radius,
          semiMinorAxis: radius,
          material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(() => {
            col.alpha = clamp(0.16 * flashAmp * mult * 2, 0, 0.3);
            return col;
          }, false)),
          classificationType: Cesium.ClassificationType.BOTH
        }
      }));
    });

    /* awan menyala saat kilat */
    strikeEnts.push(viewer.entities.add({
      position: Cartesian3.fromDegrees(lon, lat, ground + H + 40),
      ellipsoid: {
        radii: new Cartesian3(420, 420, 110),
        material: new Cesium.ColorMaterialProperty(new Cesium.CallbackProperty(() => {
          cloudGlowColor.alpha = clamp(0.5 * flashAmp, 0, 0.5);
          return cloudGlowColor;
        }, false))
      }
    }));
  }

  function tickLightning(dt, o, f) {
    nextFlash -= dt;
    flashAge += dt;
    if (nextFlash <= 0) {
      nextFlash = rnd(2.6, 5.4);
      flashAge = 0;
      makeStrike(f);
    }
    if (flashAge < 0.55) {
      /* dua kedipan dalam satu sambaran */
      flashAmp = flashAge < 0.16 ? 1 : flashAge < 0.24 ? 0.25 : Math.max(0, 1 - (flashAge - 0.24) / 0.31);
    } else {
      flashAmp = 0;
    }
    boltColor.alpha = clamp(flashAmp, 0, 1);
  }

  /* ---------- Siklus hidup ---------- */
  function clearVisuals() {
    if (rain) { try { scene.primitives.remove(rain.sys); } catch (_) {} rain = null; }
    if (clouds) { try { scene.primitives.remove(clouds.sys); } catch (_) {} clouds = null; }
    if (wash) { viewer.entities.remove(wash); wash = null; }
    clearStrike();
    flashAmp = 0;
    flashAge = 99;
    nextFlash = 1.6;
    kind = null;
  }

  return {
    /* o: { type: 'storm' | 'haze', intensity 0..1, windKmh, windDirDeg, reducedMotion } */
    draw(o, dt = 0) {
      if (kind !== o.type) {
        clearVisuals();
        kind = o.type;
        buildWash();
        if (kind === 'storm') { buildRain(); buildClouds(); }
      }
      clock += dt;
      const k = o.intensity;
      const f = area.focus();

      if (kind === 'storm') {
        updateRain(o, f);
        updateClouds(o);
        if (o.reducedMotion) flashAmp = 0;
        else tickLightning(dt, o, f);
        washColor.red = 0.06; washColor.green = 0.09; washColor.blue = 0.16;
        washColor.alpha = (0.1 + 0.16 * k) * (1 - 0.85 * flashAmp);
      } else {
        washColor.red = 0.69; washColor.green = 0.57; washColor.blue = 0.41;
        washColor.alpha = 0.1 + 0.26 * k;
      }
      return { flash: flashAmp };
    },
    clear() {
      clearVisuals();
    }
  };
}

window.TwinWeatherFX = { create };
})();
