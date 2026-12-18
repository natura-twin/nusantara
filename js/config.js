/* ==========================================================================
   KONFIGURASI DIGITAL TWIN
   Semua data lokal memakai EPSG:32750 (UTM 50S). Cesium bekerja di WGS84
   (EPSG:4326, tinggi elipsoid) sehingga konversi dilakukan oleh proj4 di app.js.
   ========================================================================== */
window.TWIN_CONFIG = {
  title: 'NATURA: Nusantara Advanced Twin and Urban Reality Application',
  timezoneOffsetHours: 8,          // WITA = 8, WIB = 7, WIT = 9 (untuk simulasi bayangan)

  ionToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6Im4wdGdHZ1BtUlg1cHpzTTgiLCJqdGkiOiJhNjQ5N2IzZi0wY2JmLTQzYjMtYmM3Yy0wZWQ3MzZjZTY3N2MiLCJpZCI6NTY2MDg2LCJzdWIiOiJ6a3ludXNhIiwiaXNzIjoiaHR0cHM6Ly9hcGkuY2VzaXVtLmNvbSIsImF1ZCI6ImRhdGEtaWtuIiwiaWF0IjoxNzk3MTQ4Njc3fQ.KfWKdPqOiP78UxxgFBSvmOeLFZUt8uVPUex-DbG7Rdk',                    // opsional, hanya jika memakai aset Cesium ion

  /* ---- Sistem koordinat ------------------------------------------------ */
  crs: {
    local: 'EPSG:32750',
    defs: { 'EPSG:32750': '+proj=utm +zone=50 +south +datum=WGS84 +units=m +no_defs' }
  },
  // Koreksi konvergensi grid (UTM) -> utara sejati pada model SketchUp.
  applyGridConvergence: true,

  /* ---- Tampilan awal ---------------------------------------------------- */
  // Jika e/n dikosongkan, dipakai titik tengah bboxUTM orthophoto.
  home: { e: null, n: null, range: 2500, pitchDeg: -45, headingDeg: 0 },

    /* ---- Animasi pembuka -------------------------------------------------- */
    intro: {
    enabled: true,
    durationSec: 8,           // lama animasi
    startRange: 24000000,      // jarak kamera di awal (m); sekitar 24.000 km = bumi tampak utuh
    startLon: 0,               // titik awal bujur
    startLat: 0,               // titik awal lintang
    zoomEase: 1.6,             // >1 = awal lebih pelan (bumi sempat tampak berputar); 1 = seperti biasa
    rotationCoupling: 0.95,    // 1 = sisa rotasi persis sebanding jarak kamera (paling mulus); lebih kecil = rotasi lebih panjang tapi lebih cepat di akhir
    motionSSE: 4               // kualitas tile selama animasi (2 = tajam tapi lebih berat)
  },

  /* ---- Basemap global: Esri World Imagery (EPSG:3857) ------------------- */
  basemaps: [
    { id: 'esri', name: 'Esri World Imagery', type: 'xyz', maxZoom: 19,
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      credit: 'Esri, Maxar, Earthstar Geographics' }
  ],
  defaultBasemap: 'esri',

  /* ---- Orthophoto lokal (EPSG:32750 -> tile XYZ 3857) ------------------- */
  // url HARUS berupa pola tile hasil gdal2tiles, bukan path file .tif
  // bboxUTM = [minE, minN, maxE, maxN]
  orthophoto: {
    name: 'Ortho IKN',
    ionAssetId: 6254365,
    bboxUTM: [466169.7200, 9890784.7608, 469120.9880, 9894207.9828]
  },
  /* ---- Raster tutupan lahan ---- */
  classification: {
    enabled: true,
    name: 'Tutupan Lahan',
    ionAssetId: 6254335,
    bboxUTM: [466169.7200, 9890784.7608, 469120.9880, 9894207.9828],
    opacity: 0.50, showByDefault: true,
    legend: [
  { value: 1, label: 'Badan Air',       color: '#3b36c8' },
  { value: 2, label: 'Area Terbangun',  color: '#f1df60' },
  { value: 3, label: 'Lahan Terbuka',   color: '#957d51' },
  { value: 4, label: 'Vegetasi',        color: '#63d96c' }
]
  },

  /* Terrain DTM (quantized-mesh, tinggi elipsoid) */
  terrain: {
  default: 'dtm',
  dtm: {
    name: 'DTM Kawasan IKN',
    type: 'ion',
    assetId: 6252993
  },
  geoidUndulation: 0
},

  /* ---- Model SketchUp --------------------------------------------------- */
  // anchor  : posisi titik (0,0,0) model SketchUp dalam EPSG:32750 (e, n) + tinggi (h)
  // hType   : 'terrain' (h = offset di atas DTM) | 'ellipsoid' | 'orthometric'
  // heading : rotasi tambahan (derajat, searah jarum jam) bila model tidak sejajar grid
  // scale   : 1 jika SketchUp diekspor dalam meter; 0.0254 jika inci
  // maxDistance : (opsional) model hanya tampil bila kamera lebih dekat dari nilai ini (m)
  //
  // Dikosongkan dulu agar tidak ada error. Aktifkan setelah file GLB tersedia:
  models: {
  lod3: [
    { id: 'masjid', name: 'Masjid IKN', ionAssetId: 6254379,
      anchor: { e: 469032, n: 9891830.3, h: 0, hType: 'terrain' }, heading: 290, scale: 1.1,
      attributes: { Fungsi: 'Tempat Ibadah', Lantai: 4 } },
    { id: 'otorita', name: 'Gedung Otorita IKN', ionAssetId: 6254347,
      anchor: { e: 467716.214, n: 9892282.828, h: 0, hType: 'terrain' }, heading: 60, scale: 0.75,
      attributes: { Fungsi: 'Pemerintah', Lantai: 6 } },
    { id: 'gereja', name: 'Basilika Santo Fransiskus Xaverius', ionAssetId: 6254381,
      anchor: { e: 468737.3, n: 9891580.5, h: 0, hType: 'terrain' }, heading: 107, scale: 0.75,
      attributes: { Fungsi: 'Tempat Ibadah', Lantai: 4 } },
    { id: 'bi', name: 'Gedung Bank Indonesia', ionAssetId: 6254345,
      anchor: { e: 467094.2, n: 9893484.5, h: 0, hType: 'terrain' }, heading: 85, scale: 0.6,
      attributes: { Fungsi: 'Ekonomi', Lantai: 4 } }
  ],
  lod1: [
    { id: 'kawasan', name: 'Bangunan Kawasan IKN', ionAssetId: 6254341,
      anchor: { e: 467090.52, n: 9892702.3, h: 0, hType: 'terrain' }, heading: 90, scale: 1,
      attributes: { Fungsi: 'Bangunan' } }
  ]
},
    /* ---- Sensor realtime --------------------------------------------------- */
  sensors: {
    enabled: true,
    openMeteo:   { enabled: true, intervalMin: 15, grid: { cols: 1, rows: 1 } },
    iqair:      { enabled: true, apiKey: '28f03bc9-a84c-45ea-ba60-bff92913836b', intervalMin: 60},
    petaBencana: { enabled: true, intervalMin: 5, hours: 168, padDeg: 1.0, disaster: '' }   // disaster: 'flood' dst. bila ingin menyaring
  }
};