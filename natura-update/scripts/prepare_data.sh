#!/usr/bin/env bash
# Konversi data EPSG:32750 -> format yang dibaca Cesium. Butuh: GDAL >= 3.1, dan Cesium Terrain Builder (ctb-tile).
# ctb-tile via Docker:  docker run -v "$PWD":/data tumgis/ctb-quantized-mesh ctb-tile ...
set -euo pipefail
IN=input; OUT=data; WORK=work
ORTHO=$IN/orthophoto.tif      # EPSG:32750, RGB(A)
DTM=$IN/dtm.tif               # EPSG:32750, 1 band, meter
DSM=$IN/dsm.tif
mkdir -p "$OUT/orthophoto" "$OUT/terrain" "$WORK"

# 1) Orthophoto -> tile XYZ (Web Mercator). Alpha dipakai agar area kosong transparan.
gdalwarp -t_srs EPSG:3857 -r bilinear -dstalpha -of VRT "$ORTHO" "$WORK/ortho_3857.vrt"
gdal2tiles.py --xyz -z 14-22 --processes=4 -w none "$WORK/ortho_3857.vrt" "$OUT/orthophoto"

# 2) DTM / DSM -> quantized-mesh. Cesium menuntut EPSG:4326 dengan tinggi ELIPSOID.
#    Jika DEM Anda ortometrik (MSL), pakai baris -s_srs/-t_srs bergeoid (butuh grid geoid PROJ):
#    -s_srs "EPSG:32750+3855" -t_srs "EPSG:4326+4979"
for N in dtm dsm; do
  gdalwarp -s_srs EPSG:32750 -t_srs EPSG:4326 -r bilinear -dstnodata -9999 \
           -co COMPRESS=DEFLATE "$IN/$N.tif" "$WORK/${N}_4326.tif"
  mkdir -p "$OUT/terrain/$N"
  ctb-tile -f Mesh -C -N -o "$OUT/terrain/$N" "$WORK/${N}_4326.tif"   # tile mesh + normal
  ctb-tile -f Mesh -C -N -l -o "$OUT/terrain/$N" "$WORK/${N}_4326.tif" # layer.json
done
echo "Selesai. Jalankan:  python3 -m http.server 8080   lalu buka http://localhost:8080"
