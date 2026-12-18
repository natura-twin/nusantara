/* ==========================================================================
   Sensor realtime untuk digital twin
   - Open-Meteo     : cuaca saat ini + prakiraan hujan 12 jam (tanpa API key)
   - IQAir          : AQI kota terdekat (butuh API key gratis, paket Community)
   - PetaBencana.id : laporan bencana warga (banjir, gempa, kebakaran, dst.)
   ========================================================================== */
(() => {
'use strict';

const WMO = {
  0: 'Cerah', 1: 'Cerah berawan', 2: 'Berawan sebagian', 3: 'Mendung', 45: 'Berkabut', 48: 'Kabut beku',
  51: 'Gerimis ringan', 53: 'Gerimis', 55: 'Gerimis lebat', 56: 'Gerimis beku', 57: 'Gerimis beku lebat',
  61: 'Hujan ringan', 63: 'Hujan sedang', 65: 'Hujan lebat', 66: 'Hujan beku', 67: 'Hujan beku lebat',
  71: 'Salju ringan', 73: 'Salju', 75: 'Salju lebat', 77: 'Butiran salju',
  80: 'Hujan lokal ringan', 81: 'Hujan lokal sedang', 82: 'Hujan lokal lebat', 85: 'Salju lokal', 86: 'Salju lokal lebat',
  95: 'Badai petir', 96: 'Badai petir + es', 99: 'Badai petir + es lebat'
};
const DIRS = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
const dirText = d => DIRS[Math.round((((d % 360) + 360) % 360) / 45) % 8];

const HAZARD = {
  flood:      { label: 'Banjir',         color: '#1F6FB5', tag: 'BJ' },
  earthquake: { label: 'Gempa',          color: '#7A5C3E', tag: 'GM' },
  fire:       { label: 'Kebakaran',      color: '#C0392B', tag: 'KB' },
  haze:       { label: 'Kabut asap',     color: '#7B8696', tag: 'KA' },
  wind:       { label: 'Angin kencang',  color: '#2E8B8B', tag: 'AN' },
  volcano:    { label: 'Gunung api',     color: '#8E3B8E', tag: 'GA' }
};

const aqiColor = v => v <= 50 ? '#2E8B57' : v <= 100 ? '#D4A017' : v <= 150 ? '#E67E22' : v <= 200 ? '#C0392B' : v <= 300 ? '#8E3B8E' : '#5B1A2E';
const aqiLabel = v => v <= 50 ? 'Baik' : v <= 100 ? 'Sedang' : v <= 150 ? 'Tidak sehat bagi kelompok sensitif' : v <= 200 ? 'Tidak sehat' : v <= 300 ? 'Sangat tidak sehat' : 'Berbahaya';
const POLL = { p2: 'PM2.5', p1: 'PM10', o3: 'O₃', n2: 'NO₂', s2: 'SO₂', co: 'CO' };
const IQ_ERR = {
  incorrect_api_key: 'API key IQAir salah', api_key_expired: 'API key IQAir kedaluwarsa',
  call_limit_reached: 'Batas panggilan IQAir tercapai (5/menit, 500/hari). Coba lagi nanti',
  too_many_requests: 'Terlalu banyak permintaan ke IQAir, coba lagi nanti',
  city_not_found: 'IQAir tidak menemukan kota terdekat', no_nearest_station: 'IQAir tidak punya data di dekat lokasi ini',
  forbidden: 'Akses IQAir ditolak', permission_denied: 'Paket IQAir tidak mengizinkan endpoint ini'
};

const km = ([lo1, la1], [lo2, la2]) => {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

async function getJSON(url, headers = {}, timeoutMs = 20000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (r.status === 401 || r.status === 403) throw new Error('Akses ditolak (cek API key)');
    if (r.status === 429) throw new Error('Terlalu banyak permintaan (rate limit), coba lagi nanti');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Waktu tunggu habis');
    if (e instanceof TypeError) throw new Error('Gagal terhubung (jaringan atau CORS diblokir)');
    throw e;
  } finally { clearTimeout(t); }
}

function initImpl(A) {
  const { viewer, scene, el, $, fmt, toast, showPopup, utmToLL } = A;
  const C = window.TWIN_CONFIG, cfg = C.sensors || {};
  if (cfg.enabled === false) {
    toast('Sensor realtime dinonaktifkan melalui config.js.');
    return;
  }

  const tz = C.timezoneOffsetHours || 0;
  const tzName = { 7: 'WIB', 8: 'WITA', 9: 'WIT' }[tz] || ('UTC' + (tz >= 0 ? '+' : '') + tz);
  const p2 = n => String(n).padStart(2, '0');
  const fmtTime = iso => {
    const d = new Date(new Date(iso).getTime() + tz * 3600e3);
    return isNaN(d) ? '–' : `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} ${tzName}`;
  };

  /* ---------- Area studi (lon/lat) dari bbox orthophoto ---------- */
  const [a, b, c, d] = C.orthophoto.bboxUTM;
  let area;
  if (c > a && d > b) {
    const ll = [[a, b], [c, b], [c, d], [a, d]].map(([e, n]) => utmToLL(e, n));
    const lo = ll.map(p => p[0]), la = ll.map(p => p[1]);
    area = [Math.min(...lo), Math.min(...la), Math.max(...lo), Math.max(...la)];
  } else {
    const h = A.homeTarget() || [116.7, -1];
    area = [h[0] - 0.02, h[1] - 0.02, h[0] + 0.02, h[1] + 0.02];
  }
  const center = [(area[0] + area[2]) / 2, (area[1] + area[3]) / 2];
  const padded = p => [area[0] - p, area[1] - p, area[2] + p, area[3] + p];

  /* ---------- Marker ---------- */
  const badgeCache = {};
  function badge(text, fill) {
    const key = text + fill; if (badgeCache[key]) return badgeCache[key];
    const cv = document.createElement('canvas'); cv.width = 56; cv.height = 68;
    const g = cv.getContext('2d');
    g.fillStyle = fill; g.strokeStyle = '#FFFFFF'; g.lineWidth = 3;
    g.beginPath(); g.arc(28, 28, 23, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(17, 46); g.lineTo(28, 66); g.lineTo(39, 46); g.closePath(); g.fill();
    g.fillStyle = '#FFFFFF'; g.font = '600 20px Outfit, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 28, 29);
    return badgeCache[key] = cv;
  }
  const registry = new Map();
  function addMarker(ds, id, lon, lat, img, payload) {
    registry.set(id, payload);
    ds.entities.add({
      id, position: Cesium.Cartesian3.fromDegrees(lon, lat),
      billboard: {
        image: img, width: 30, height: 36, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY
      }
    });
  }
  const clearSource = (ds, prefix) => { ds.entities.removeAll(); [...registry.keys()].forEach(k => k.startsWith(prefix) && registry.delete(k)); };
  const flyTo = (lon, lat) => A.flyToTarget(Cesium.Cartesian3.fromDegrees(lon, lat), { range: 600, pitch: Cesium.Math.toRadians(-40) });

  new Cesium.ScreenSpaceEventHandler(scene.canvas).setInputAction(ev => {
    const p = scene.pick(ev.position);
    if (p && p.id instanceof Cesium.Entity && registry.has(p.id.id)) {
      const r = registry.get(p.id.id);
      showPopup(r.title, r.rows, { kicker: 'Sensor Lingkungan' });
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  const kv = rows => el('table', { className: 'kv' }, ...rows.map(([k, v]) =>
    el('tr', {}, el('td', { textContent: k }), el('td', { textContent: String(v) }))));

  /* ==========================================================
     1) Open-Meteo
     ========================================================== */
  const om = cfg.openMeteo || {};
  const dsWeather = new Cesium.CustomDataSource('sensor-weather'); viewer.dataSources.add(dsWeather);
  function weatherPoints() {
    const g = om.grid || { cols: 1, rows: 1 }, pts = [];
    for (let i = 0; i < g.cols; i++) for (let j = 0; j < g.rows; j++)
      pts.push({ lon: area[0] + (area[2] - area[0]) * (i + 0.5) / g.cols, lat: area[1] + (area[3] - area[1]) * (j + 0.5) / g.rows });
    return pts;
  }
  async function loadWeather(src) {
    const pts = weatherPoints();
    const cur = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m';
    const url = 'https://api.open-meteo.com/v1/forecast?' +
      `latitude=${pts.map(p => p.lat.toFixed(4)).join(',')}&longitude=${pts.map(p => p.lon.toFixed(4)).join(',')}` +
      `&current=${cur}&hourly=precipitation,precipitation_probability&forecast_hours=12&timezone=auto&wind_speed_unit=kmh`;
    const j = await getJSON(url);
    if (j.error) throw new Error(j.reason || 'Open-Meteo error');
    const arr = Array.isArray(j) ? j : [j];
    clearSource(dsWeather, 'wx:');
    let first, headline = '–';
    arr.forEach((r, i) => {
      const w = r.current, u = r.current_units, h = r.hourly || {};
      const rain12 = (h.precipitation || []).reduce((s, v) => s + (v || 0), 0);
      if (i === 0 && w) {
        liveWeather = {
          tempC: Number(w.temperature_2m),
          humidity: Number(w.relative_humidity_2m),
          rainMm: Number(w.precipitation),
          windKmh: Number(w.wind_speed_10m),
          windDirDeg: Number(w.wind_direction_10m),
          windGustKmh: Number(w.wind_gusts_10m)
        };
      }
      const pop = Math.max(0, ...(h.precipitation_probability || [0]));
      const rows = [
        ['Kondisi', WMO[w.weather_code] || ('Kode ' + w.weather_code)],
        ['Suhu', `${fmt(w.temperature_2m, 1)} ${u.temperature_2m} (terasa ${fmt(w.apparent_temperature, 1)})`],
        ['Kelembapan', `${fmt(w.relative_humidity_2m, 0)} ${u.relative_humidity_2m}`],
        ['Hujan saat ini', `${fmt(w.precipitation, 1)} ${u.precipitation}`],
        ['Hujan 12 jam ke depan', `${fmt(rain12, 1)} mm (peluang maks ${fmt(pop, 0)}%)`],
        ['Angin', `${fmt(w.wind_speed_10m, 1)} ${u.wind_speed_10m} dari ${dirText(w.wind_direction_10m)}`],
        ['Hembusan maks', `${fmt(w.wind_gusts_10m, 1)} ${u.wind_gusts_10m}`],
        ['Tekanan', `${fmt(w.pressure_msl, 0)} ${u.pressure_msl}`],
        ['Awan', `${fmt(w.cloud_cover, 0)} ${u.cloud_cover}`],
        ['Waktu data', `${String(w.time).replace('T', ' ')} ${r.timezone_abbreviation || ''}`],
        ['Sumber', 'Open-Meteo.com (CC BY 4.0)']
      ];
      if (i === 0) {
        first = rows;
        const condition = WMO[w.weather_code] || ('Kode ' + w.weather_code);
        headline = `${fmt(w.temperature_2m, 1)}°C · ${condition}`;
        src.cardData = {
          value: `${fmt(w.temperature_2m, 1)}°C`,
          caption: 'Suhu kawasan',
          chip: `${condition} · RH ${fmt(w.relative_humidity_2m, 0)}%`
        };
      }
      addMarker(dsWeather, `wx:${i}`, r.longitude ?? pts[i].lon, r.latitude ?? pts[i].lat,
        badge(Math.round(w.temperature_2m) + '°', '#2563EB'), { title: 'Cuaca (Open-Meteo)', rows });
    });
    src.body?.replaceChildren(kv(first.slice(0, 8)));
    return { summary: `${arr.length} titik`, headline, cards: { weather: src.cardData } };
  }

  /* ==========================================================
     2) IQAir AirVisual
     ========================================================== */
  const iq = cfg.iqair || {};
  const dsAQ = new Cesium.CustomDataSource('sensor-aq'); viewer.dataSources.add(dsAQ);
  async function loadAQ(src) {
    if (!iq.apiKey) {
      clearSource(dsAQ, 'aq:');
      src.body?.replaceChildren(el('p', { className: 'hint', textContent: 'Isi sensors.iqair.apiKey di config.js. Daftar gratis (paket Community) di iqair.com/air-pollution-data-api.' }));
      return {
        summary: 'API key belum diisi', warn: true,
        cards: { aq: { value: '–', caption: 'Kualitas udara', chip: 'API key kosong', tone: 'warn' } }
      };
    }
    const url = `https://api.airvisual.com/v2/nearest_city?lat=${center[1].toFixed(4)}&lon=${center[0].toFixed(4)}&key=${encodeURIComponent(iq.apiKey)}`;
    const j = await getJSON(url);
    if (j.status !== 'success') { const m = (j.data && j.data.message) || 'gagal'; throw new Error(IQ_ERR[m] || ('IQAir: ' + m)); }
    const r = j.data, pol = (r.current || {}).pollution || {}, wx = (r.current || {}).weather || {};
    const [lon, lat] = r.location.coordinates, dist = km(center, [lon, lat]), aqi = pol.aqius;
    clearSource(dsAQ, 'aq:');
    const rows = [
      ['AQI (US)', `${aqi} · ${aqiLabel(aqi)}`],
      ['Polutan utama', POLL[pol.mainus] || pol.mainus || '–'],
      ['AQI (China)', pol.aqicn != null ? `${pol.aqicn} (${POLL[pol.maincn] || pol.maincn || '–'})` : '–'],
      ['Kota terdekat', [r.city, r.state, r.country].filter(Boolean).join(', ')],
      ['Jarak dari pusat area', fmt(dist, 1) + ' km'],
      ['Waktu data', fmtTime(pol.ts)]
    ];
    if (wx.tp != null) rows.push(['Suhu (IQAir)', fmt(wx.tp, 0) + ' °C'], ['Kelembapan', fmt(wx.hu, 0) + ' %'], ['Tekanan', fmt(wx.pr, 0) + ' hPa'], ['Angin', fmt(wx.ws, 1) + ' m/s']);
    rows.push(['Sumber', 'IQAir AirVisual (data tingkat kota)']);
    addMarker(dsAQ, 'aq:city', lon, lat, badge(String(aqi), aqiColor(aqi)), { title: `Kualitas udara · ${r.city}`, rows });
    const go = el('button', { className: 'sensor-event-link', type: 'button', textContent: `Ke lokasi data (${fmt(dist, 1)} km dari pusat area)` });
    go.addEventListener('click', () => flyTo(lon, lat));
    src.body?.replaceChildren(kv(rows.slice(0, 6)), go,
      el('p', { className: 'sensor-empty-note', textContent: 'Data disediakan oleh IQAir.' }));
    const pollutant = POLL[pol.mainus] || pol.mainus || 'Polutan tidak diketahui';
    return {
      summary: `AQI ${aqi} ${aqiLabel(aqi).toLowerCase()}`,
      cards: { aq: {
        value: Number.isFinite(Number(aqi)) ? String(aqi) : '–',
        caption: 'Kualitas udara',
        chip: `${aqiLabel(aqi)} · ${pollutant}`,
        tone: Number(aqi) <= 50 ? 'good' : Number(aqi) <= 100 ? 'moderate' : 'bad'
      } }
    };
  }

  /* ==========================================================
     3) PetaBencana.id
     ========================================================== */
  const pb = cfg.petaBencana || {};
  const dsReports = new Cesium.CustomDataSource('sensor-reports'); viewer.dataSources.add(dsReports);
  async function loadReports() {
    const periodHours = Math.min(Number(pb.hours) || 168, 168);
    const q = new URLSearchParams({ geoformat: 'geojson', timeperiod: String(periodHours * 3600) });
    if (pb.disaster) q.set('disaster', pb.disaster);
    const j = await getJSON(`https://api.petabencana.id/reports?${q}`);
    const fc = (j.result && j.result.features) ? j.result : j;
    const bb = padded(pb.padDeg ?? 1.0);
    const feats = (fc.features || []).filter(f => {
      const g = f.geometry && f.geometry.coordinates;
      return g && g[0] >= bb[0] && g[0] <= bb[2] && g[1] >= bb[1] && g[1] <= bb[3];
    }).map(f => ({ f, dist: km(center, f.geometry.coordinates) })).sort((x, y) => x.dist - y.dist);
    clearSource(dsReports, 'rp:');
    feats.forEach(({ f, dist }, i) => {
      const p = f.properties || {}, hz = HAZARD[p.disaster_type] || { label: p.disaster_type || 'Bencana', color: '#3C4656', tag: '!' };
      const [lon, lat] = f.geometry.coordinates;
      const rows = [['Jenis', hz.label], ['Waktu', fmtTime(p.created_at)], ['Jarak dari pusat area', fmt(dist, 1) + ' km']];
      if (p.title && p.title.trim()) rows.push(['Judul', p.title.trim()]);
      if (p.text) rows.push(['Keterangan', p.text]);
      if (p.source) rows.push(['Kanal', p.source]);
      if (p.url) rows.push(['Tautan', p.url]);
      rows.push(['Sumber', 'PetaBencana.id']);
      addMarker(dsReports, `rp:${p.pkey || i}`, lon, lat, badge(hz.tag, hz.color), { title: `Laporan ${hz.label.toLowerCase()}`, rows });
    });
    const fireEvents = feats.filter(({ f }) => (f.properties || {}).disaster_type === 'fire');
    const quakeEvents = feats.filter(({ f }) => (f.properties || {}).disaster_type === 'earthquake');

    function fillIncidentDetail(body, events, label) {
      if (!body) return;
      const rows = [
        ['Periode', `${periodHours} jam terakhir`],
        ['Jumlah laporan', String(events.length)],
        ['Sumber', 'PetaBencana.id']
      ];
      if (events.length) {
        const nearest = events.reduce((best, item) => item.dist < best.dist ? item : best, events[0]);
        const props = nearest.f.properties || {};
        rows.push(['Terdekat', `${fmt(nearest.dist, 1)} km`]);
        if (props.created_at) rows.push(['Waktu terbaru', fmtTime(props.created_at)]);
      }
      body.replaceChildren(kv(rows));
      if (events.length) {
        body.append(el('div', { className: 'sensor-event-list' }, ...events.slice(0, 5).map(({ f, dist }) => {
          const props = f.properties || {};
          const item = el('button', {
            className: 'sensor-event-link',
            type: 'button',
            textContent: `${label} · ${fmtTime(props.created_at)} · ${fmt(dist, 1)} km`
          });
          item.addEventListener('click', () => flyTo(f.geometry.coordinates[0], f.geometry.coordinates[1]));
          return item;
        })));
      } else {
        body.append(el('p', { className: 'sensor-empty-note', textContent: `Tidak ada laporan ${label.toLowerCase()} pada area dan periode ini.` }));
      }
    }

    fillIncidentDetail(cardDetailBodies.fire, fireEvents, 'Kebakaran');
    fillIncidentDetail(cardDetailBodies.quake, quakeEvents, 'Gempa');

    const nearestDistance = events => events.length ? Math.min(...events.map(x => x.dist)) : null;
    const fireNearest = nearestDistance(fireEvents);
    const quakeNearest = nearestDistance(quakeEvents);
    return {
      headline: feats.length ? `${feats.length} laporan` : 'Tidak ada laporan',
      summary: `${feats.length} laporan bencana`,
      cards: {
        fire: {
          value: String(fireEvents.length),
          caption: 'Kebakaran',
          chip: fireNearest == null ? 'Tidak ada laporan' : `Terdekat ${fmt(fireNearest, 1)} km`,
          tone: fireEvents.length ? 'warm' : 'neutral'
        },
        quake: {
          value: String(quakeEvents.length),
          caption: 'Gempa',
          chip: quakeNearest == null ? 'Tidak ada laporan' : `Terdekat ${fmt(quakeNearest, 1)} km`,
          tone: quakeEvents.length ? 'violet' : 'neutral'
        }
      }
    };
  }

  /* ---------- Panel sensor mengambang ---------- */
  const cardDetailBodies = {};
  const sources = [
    { id: 'weather', name: 'Cuaca · Open-Meteo', cfg: om, ds: dsWeather, load: loadWeather, every: om.intervalMin || 15, cardIds: ['weather'] },
    { id: 'aq', name: 'Kualitas udara · IQAir', cfg: iq, ds: dsAQ, load: loadAQ, every: iq.intervalMin || 60, cardIds: ['aq'] },
    { id: 'reports', name: 'Bencana · PetaBencana.id', cfg: pb, ds: dsReports, load: loadReports, every: pb.intervalMin || 5, cardIds: ['fire', 'quake'] }
  ];

  const icons = {
    air: `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="wind-line wind-line-a" d="M7 16h24c5 0 5-7 0-7-2 0-3 1-4 3"/><path class="wind-line wind-line-b" d="M5 24h33c6 0 6 9 0 9-2 0-4-1-4-3"/><path class="wind-line wind-line-c" d="M10 32h14"/></svg>`,
    weather: `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="thermo-stem" d="M20 10a5 5 0 0 1 10 0v19a9 9 0 1 1-10 0V10Z"/><path class="thermo-mercury" d="M25 18v17"/><circle class="thermo-bulb" cx="25" cy="36" r="4"/></svg>`,
    fire: `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="flame-outer" d="M25 5c2 9-7 11-4 19 2-2 4-5 4-8 8 7 12 13 9 21-2 6-7 9-14 8-8-1-13-7-12-15 1-6 5-10 10-15-1 7 1 9 3 10 4-7 2-13 4-20Z"/><path class="flame-inner" d="M24 27c1 4-3 6-2 10 1 2 3 3 5 2 4-2 3-7 0-10l-3-2Z"/></svg>`,
    quake: `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="pulse-line" d="M5 25h8l5-13 8 26 6-17 4 4h7"/><circle class="pulse-dot" cx="26" cy="38" r="2.5"/></svg>`
  };
  const ICON_REFRESH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`;
  const ICON_CHEVRON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;

  const hud = el('aside', { id: 'sensorHud', className: 'hud sensor-hud', 'aria-label': 'Panel sensor realtime' });
  const collapseBtn = el('button', {
    className: 'sensor-head-btn sensor-collapse-btn', type: 'button',
    title: 'Ciutkan panel sensor', 'aria-label': 'Ciutkan panel sensor',
    innerHTML: ICON_CHEVRON
  });
  collapseBtn.setAttribute('aria-expanded', 'true');
  const refreshBtn = el('button', {
    className: 'sensor-head-btn sensor-refresh-all', type: 'button',
    title: 'Perbarui semua sensor', 'aria-label': 'Perbarui semua sensor',
    innerHTML: ICON_REFRESH
  });

  const grid = el('div', { className: 'sensor-grid' });
  const collapseBody = el('div', { className: 'sensor-collapse-body' },
    el('div', { className: 'sensor-collapse-inner' }, grid));

  hud.append(
    el('header', { className: 'sensor-panel-head' },
      el('div', { className: 'sensor-heading' },
        el('strong', { textContent: 'Kondisi Kawasan' })
      ),
      el('div', { className: 'sensor-head-actions' }, refreshBtn, collapseBtn)
    ),
    collapseBody
  );
  document.querySelector('.stage').append(hud);
  if (window.matchMedia('(max-width: 760px)').matches) {
    hud.classList.add('collapsed');
    collapseBtn.title = 'Bentangkan panel sensor';
    collapseBtn.setAttribute('aria-label', collapseBtn.title);
    collapseBtn.setAttribute('aria-expanded', 'false');
  }

  const cardRefs = {};
  const cardDefinitions = [
    { id: 'aq', title: 'Kualitas Udara', icon: 'air', tone: 'amber', value: '–', caption: 'Kualitas udara', chip: 'Memuat…' },
    { id: 'weather', title: 'Suhu', icon: 'weather', tone: 'blue', value: '–', caption: 'Suhu kawasan', chip: 'Memuat…' },
    { id: 'fire', title: 'Kebakaran', icon: 'fire', tone: 'coral', value: '–', caption: 'Kebakaran', chip: 'Memuat…' },
    { id: 'quake', title: 'Gempa', icon: 'quake', tone: 'violet', value: '–', caption: 'Gempa', chip: 'Memuat…' }
  ];

  function makeCard(def, index) {
    const value = el('div', { className: 'sensor-value', textContent: def.value });
    const caption = el('div', { className: 'sensor-caption', textContent: def.caption });
    const chip = el('div', { className: 'sensor-chip', textContent: def.chip });
    const detailBody = el('div', { className: 'sensor-detail-body' });
    const details = el('details', { className: 'sensor-details' },
      el('summary', { textContent: 'Detail' }), detailBody);
    const card = el('section', { className: `sensor-card sensor-card--${def.tone}`, style: `--card-index:${index}` },
      el('div', { className: 'sensor-card-top' },
        el('div', { className: 'sensor-icon', innerHTML: icons[def.icon] })
      ),
      value,
      caption,
      chip,
      details
    );
    cardRefs[def.id] = { card, value, caption, chip, detailBody };
    if (def.id === 'fire') cardDetailBodies.fire = detailBody;
    if (def.id === 'quake') cardDetailBodies.quake = detailBody;
    grid.append(card);
  }
  cardDefinitions.forEach(makeCard);
  sources.find(src => src.id === 'weather').body = cardRefs.weather.detailBody;
  sources.find(src => src.id === 'aq').body = cardRefs.aq.detailBody;

  function updateCard(id, data) {
    const ref = cardRefs[id];
    if (!ref || !data) return;
    ref.value.textContent = data.value ?? '–';
    ref.caption.textContent = data.caption || '';
    ref.chip.textContent = data.chip || 'Tersedia';
    ref.chip.className = `sensor-chip${data.tone ? ` sensor-chip--${data.tone}` : ''}`;
    ref.card.removeAttribute('aria-busy');
    ref.card.classList.remove('is-error', 'is-loading');
    ref.card.classList.add('is-updating');
    setTimeout(() => ref.card.classList.remove('is-updating'), 1450);
  }

  function setSourceState(src, state) {
    src.cardIds.forEach(id => {
      const ref = cardRefs[id];
      if (!ref) return;
      const isLoading = state === 'loading';
      ref.card.classList.toggle('is-loading', isLoading);
      ref.card.classList.toggle('is-error', state === 'error');
      if (isLoading) {
        ref.card.setAttribute('aria-busy', 'true');
        ref.value.replaceChildren(el('span', { className: 'skeleton-bar skeleton-bar--lg', 'aria-hidden': 'true' }));
        ref.chip.className = 'sensor-chip sensor-chip--neutral';
        ref.chip.replaceChildren(el('span', { className: 'skeleton-bar skeleton-bar--sm', 'aria-hidden': 'true' }));
      } else {
        ref.card.removeAttribute('aria-busy');
      }
    });
  }

  collapseBtn.addEventListener('click', () => {
    const collapsed = hud.classList.toggle('collapsed');
    collapseBtn.title = collapsed ? 'Bentangkan panel sensor' : 'Ciutkan panel sensor';
    collapseBtn.setAttribute('aria-label', collapseBtn.title);
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  let refreshInProgress = false;
  const sourceRunners = [];
  sources.forEach(src => {
    let loading = false;
    src.run = async () => {
      if (loading) return;
      loading = true;
      setSourceState(src, 'loading');
      try {
        const result = await src.load(src);
        Object.entries(result.cards || {}).forEach(([id, data]) => updateCard(id, data));
      } catch (e) {
        console.error(`[sensor:${src.id}]`, e);
        setSourceState(src, 'error');
        src.cardIds.forEach(id => {
          const ref = cardRefs[id];
          if (ref) {
            ref.value.textContent = '–';
            ref.chip.className = 'sensor-chip sensor-chip--bad';
            ref.chip.textContent = 'Tidak tersedia';
          }
        });
        toast(`${src.name}: ${e.message || e}`);
      } finally {
        loading = false;
      }
    };
    sourceRunners.push(src);
    src.ds.show = true;
    if (src.cfg.enabled !== false) src.run();
    else setSourceState(src, 'error');
    setInterval(() => {
      if (!document.hidden && src.cfg.enabled !== false) src.run();
    }, src.every * 60e3);
  });

  refreshBtn.addEventListener('click', async () => {
    if (refreshInProgress) return;
    refreshInProgress = true;
    refreshBtn.classList.add('is-spinning');
    try { await Promise.all(sourceRunners.map(src => src.cfg.enabled !== false ? src.run() : Promise.resolve())); }
    finally {
      refreshInProgress = false;
      refreshBtn.classList.remove('is-spinning');
    }
  });
}

let liveWeather = null;
let started = false;
function init(A) {
  if (started) return;
  if (!A || !A.$('.stage')) {
    console.error('[sensors] Elemen .stage tidak ditemukan di index.html');
    A?.toast?.('Panel Sensor: elemen .stage tidak ditemukan');
    return;
  }
  started = true;
  try { initImpl(A); }
  catch (e) {
    console.error('[sensors] gagal dimulai', e);
    A.toast('Modul sensor gagal dimulai: ' + (e.message || e));
  }
}
window.TwinSensors = { init, getLiveWeather: () => liveWeather };
if (window.TwinApp) init(window.TwinApp);
})();
