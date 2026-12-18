/* ---------- Penerbangan kamera mulus (pengganti camera.flyTo*) ---------- */
const lerpN = (a, b, u) => a + (b - a) * u;
const smootherN = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (u * (u * 6 - 15) + 10); };
let flight = null;

function focusPoint() {                                   // titik yang sedang dilihat di tengah layar
  const mid = new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
  return globe.pick(camera.getPickRay(mid), scene) || camera.pickEllipsoid(mid, Cesium.Ellipsoid.WGS84);
}
function lookState(target) {                              // kamera dinyatakan sebagai (heading, pitch, range) terhadap target
  const inv = Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(target), new Cesium.Matrix4());
  const o = Cesium.Matrix4.multiplyByPoint(inv, camera.positionWC, new Cartesian3());
  const range = Cartesian3.magnitude(o);
  return { range, pitch: Math.asin(Cesium.Math.clamp(-o.z / range, -1, 1)), heading: Math.atan2(-o.x, -o.y) };
}
function cancelFlight() { if (flight) flight.cancel(); }

function smoothFlyTo(target, o = {}) {
  cancelFlight();
  if (scene.mode !== Cesium.SceneMode.SCENE3D) {
    camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, o.range || 500), { duration: o.duration ?? 1.5 });
    return Promise.resolve(false);
  }
  const c0 = focusPoint() || Cartesian3.fromRadians(camera.positionCartographic.longitude, camera.positionCartographic.latitude, 0);
  const s0 = lookState(c0);
  const g0 = Cartographic.fromCartesian(c0), g1 = Cartographic.fromCartesian(target);
  const s1 = { heading: o.heading ?? s0.heading, pitch: o.pitch ?? rad(-40), range: o.range ?? 500 };
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));            // selisih sudut terpendek
  const dLon = wrap(g1.longitude - g0.longitude), dHd = wrap(s1.heading - s0.heading);
  const d = Cartesian3.distance(c0, target);
  const lr0 = Math.log(s0.range), lr1 = Math.log(s1.range);
  const peak = Math.max(s0.range, s1.range, d * 0.55);               // jarak jauh: kamera naik dulu agar gerak geser tetap lembut
  const arc = peak > Math.max(s0.range, s1.range) * 1.05 ? Math.log(peak) - (lr0 + lr1) / 2 : 0;
  const dur = (o.duration ?? Math.min(5, Math.max(1.6, 1.3 + 0.35 * Math.abs(lr0 - lr1) + 0.35 * Math.log10(1 + d / 100)))) * 1000;
  const sse0 = globe.maximumScreenSpaceError;
  globe.maximumScreenSpaceError = Math.max(sse0, 3);                 // tile sedikit lebih ringan selama terbang

  return new Promise(resolve => {
    let prog = 0, last = null, done = false;
    const place = f => {
      const e = smootherN(f);                                         // satu kurva untuk semua komponen: posisi, arah, jarak
      camera.lookAt(
        Cartesian3.fromRadians(g0.longitude + dLon * e, lerpN(g0.latitude, g1.latitude, e), lerpN(g0.height, g1.height, e)),
        new HeadingPitchRange(s0.heading + dHd * e, lerpN(s0.pitch, s1.pitch, e), Math.exp(lerpN(lr0, lr1, e) + arc * Math.sin(Math.PI * e))));
    };
    const end = ok => {
      if (done) return; done = true;
      scene.preRender.removeEventListener(step);
      canvas.removeEventListener('pointerdown', cancel, true); canvas.removeEventListener('wheel', cancel, true);
      document.removeEventListener('keydown', onKey);
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      globe.maximumScreenSpaceError = sse0; flight = null; resolve(ok);
    };
    const cancel = () => end(false);                                  // sentuhan pengguna membatalkan penerbangan
    const onKey = e => { if (e.key === 'Escape') cancel(); };
    const step = () => {
      const now = performance.now(), dt = last === null ? 0 : Math.min(now - last, 50);   // frame lama tidak membuat kamera melompat
      last = now; prog += dt / dur; place(Math.min(1, prog)); if (prog >= 1) end(true);
    };
    flight = { cancel };
    canvas.addEventListener('pointerdown', cancel, true); canvas.addEventListener('wheel', cancel, true);
    document.addEventListener('keydown', onKey);
    scene.preRender.addEventListener(step);
  });
}
function flyToSphere(s, o = {}) {                                     // dipakai tombol zoom layer dan label bangunan
  return smoothFlyTo(s.center, { range: o.range ?? Math.max(s.radius * 2.6, 120), pitch: o.pitch ?? rad(-35), heading: o.heading });
}
function flyToRect(rect) {
  const s = Cesium.BoundingSphere.fromRectangle3D(rect, Cesium.Ellipsoid.WGS84, 0);
  return smoothFlyTo(s.center, { range: s.radius * 2.2, pitch: rad(-60) });
}
