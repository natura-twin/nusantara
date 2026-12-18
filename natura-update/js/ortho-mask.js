/* Mask tapak orthophoto (bukan bounding box), dibaca dari alpha tile lokal XYZ Web Mercator */
(() => {
'use strict';
const ROOT = 'data/Ortho_Tiles';
const Z = 16;
const TS = 256;
let pending = null;

const loadTile = (x, y) => new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = `${ROOT}/${Z}/${x}/${y}.png`;
});

async function build(west, south, east, north) {
  const n = 2 ** Z;
  const fx = lon => (lon + 180) / 360 * n;
  const fy = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  const x0 = Math.floor(fx(west)), x1 = Math.floor(fx(east));
  const y0 = Math.floor(fy(north)), y1 = Math.floor(fy(south));
  const w = (x1 - x0 + 1) * TS, h = (y1 - y0 + 1) * TS;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const jobs = [];
  let loadedCount = 0;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      jobs.push(loadTile(x, y).then(img => {
        if (!img) return;
        loadedCount++;
        g.drawImage(img, (x - x0) * TS, (y - y0) * TS, TS, TS);
      }));
    }
  }
  await Promise.all(jobs);
  if (!loadedCount) return null;

  const image = g.getImageData(0, 0, w, h);
  const px = image.data;
  const total = w * h;
  const outside = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;

  /* Kosong = transparan, atau kolar nodata hitam/putih murni */
  const isEmpty = i => {
    const k = i * 4;
    if (px[k + 3] < 128) return true;
    const r = px[k], gr = px[k + 1], b = px[k + 2];
    return (r <= 3 && gr <= 3 && b <= 3) || (r >= 252 && gr >= 252 && b >= 252);
  };
  const visit = i => {
    if (!outside[i] && isEmpty(i)) {
      outside[i] = 1;
      stack[top++] = i;
    }
  };

  /* Flood fill dari tepi dan piksel transparan, agar objek gelap/terang di dalam foto tidak ikut terbuang */
  for (let i = 0; i < total; i++) {
    const x = i % w, y = (i / w) | 0;
    if (px[i * 4 + 3] < 128 || x === 0 || y === 0 || x === w - 1 || y === h - 1) visit(i);
  }
  while (top) {
    const i = stack[--top];
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < total - w) visit(i + w);
  }

  for (let i = 0; i < total; i++) {
    const v = outside[i] ? 0 : 255;
    const k = i * 4;
    px[k] = px[k + 1] = px[k + 2] = v;
    px[k + 3] = 255;
  }
  g.putImageData(image, 0, 0);

  return {
    canvas,
    west: x0 / n * 360 - 180,
    east: (x1 + 1) / n * 360 - 180,
    north: latOf(y0),
    south: latOf(y1 + 1),
    contains(lon, lat) {
      const ix = Math.floor((fx(lon) - x0) * TS);
      const iy = Math.floor((fy(lat) - y0) * TS);
      return ix >= 0 && iy >= 0 && ix < w && iy < h && !outside[iy * w + ix];
    }
  };
}

window.TwinOrthoMask = {
  get(west, south, east, north) {
    if (!pending) {
      pending = build(west, south, east, north)
        .catch(e => { console.error('[ortho-mask]', e); return null; })
        .then(mask => { if (!mask) pending = null; return mask; });
    }
    return pending;
  }
};
})();
