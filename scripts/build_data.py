"""
build_data.py - data pipeline for the Interactive Hazard & Evacuation WebGIS (Tacloban City)

Run from the repository root:   python scripts/build_data.py <folder with the source layers>

Source layers expected in that folder (the files supplied for the project):
  point_ha_tac.gpkg            12 points of interest (POI)
  evac_center.geojson          9 evacuation centers
  flood_of_tacloban.zip        flood hazard polygons   (field CLASS_LVL: LOW / MEDIUM / HIGH)
  landslide_of_tacloban.zip    landslide hazard polygons (field LEVEL:    LOW / MEDIUM / HIGH)

Steps
  1. Read the point layers, check CRS / geometry validity / duplicates.
  2. Write data/raw_data.csv  (the raw CSV used for the Module 8 CSV -> GeoJSON conversion).
  3. Convert the CSV to data/poi.geojson and data/evacuation_centers.geojson
     (GeoJSON order is [longitude, latitude]; all CSV attributes are preserved).
  4. Point-in-polygon analysis on the ORIGINAL (unsimplified) hazard polygons:
     highest intersecting class wins (High > Moderate > Low); no polygon = "Safe / None".
     The result is written to the point properties (flood_hazard, landslide_hazard).
  5. Write web-sized hazard layers (data/flood_hazard.geojson, data/landslide_hazard.geojson):
     one dissolved feature per class, lightly simplified, 5-decimal coordinates.
"""
import sys, csv, json, zipfile, tempfile, os
import geopandas as gpd
from shapely.geometry import mapping

SRC = sys.argv[1] if len(sys.argv) > 1 else "."
OUT = "data"
RANK = {"Safe / None": 0, "Low": 1, "Moderate": 2, "High": 3}
NORMALIZE = {"LOW": "Low", "MEDIUM": "Moderate", "MODERATE": "Moderate", "HIGH": "High"}
SIMPLIFY_DEG = 0.00008          # about 9 m; keeps the visual shape, keeps file size web-friendly


def read_zip_shp(zpath):
    tmp = tempfile.mkdtemp()
    zipfile.ZipFile(zpath).extractall(tmp)
    shp = [f for f in os.listdir(tmp) if f.endswith(".shp")][0]
    return gpd.read_file(os.path.join(tmp, shp))


def check(name, g):
    print(f"{name}: {len(g)} features, CRS={g.crs}, invalid={int((~g.is_valid).sum())}, "
          f"duplicate geometries={int(g.geometry.duplicated().sum())}")
    assert g.crs.to_epsg() == 4326, f"{name} is not WGS84"


# ---- 1. read ---------------------------------------------------------------
poi = gpd.read_file(os.path.join(SRC, "point_ha_tac.gpkg"))
evac = gpd.read_file(os.path.join(SRC, "evac_center.geojson"))
flood = read_zip_shp(os.path.join(SRC, "flood_of_tacloban.zip"))
slide = read_zip_shp(os.path.join(SRC, "landslide_of_tacloban.zip"))
for n, g in [("POI", poi), ("Evacuation centers", evac), ("Flood", flood), ("Landslide", slide)]:
    check(n, g)

# ---- 2. raw CSV ------------------------------------------------------------
# The source points carry no names or capacities, so name = id (placeholder) and
# capacity_or_notes = "Not available".  Edit data/raw_data.csv and re-run steps 3-5
# (or edit the GeoJSON names) as soon as real names are known.
rows = []
for prefix, ftype, g in [("POI", "Point of Interest", poi), ("EVAC", "Evacuation Center", evac)]:
    for i, r in enumerate(g.itertuples(), start=1):
        rows.append({
            "id": f"{prefix}-{i:02d}",
            "name": f"{prefix}-{i:02d}",
            "feature_type": ftype,
            "latitude": round(r.geometry.y, 6),
            "longitude": round(r.geometry.x, 6),
            "capacity_or_notes": "Not available",
        })
os.makedirs(OUT, exist_ok=True)
with open(f"{OUT}/raw_data.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    w.writeheader(); w.writerows(rows)

# ---- 3. CSV -> GeoJSON -----------------------------------------------------
def csv_to_geojson(rows):
    return {"type": "FeatureCollection", "features": [{
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [float(r["longitude"]), float(r["latitude"])]},
        "properties": {k: v for k, v in r.items()},
    } for r in rows]}

with open(f"{OUT}/raw_data.csv", encoding="utf-8") as f:
    raw = list(csv.DictReader(f))
poi_fc = csv_to_geojson([r for r in raw if r["feature_type"] == "Point of Interest"])
evac_fc = csv_to_geojson([r for r in raw if r["feature_type"] == "Evacuation Center"])

# ---- 4. point-in-polygon on the original polygons --------------------------
def classify(fc, haz, field):
    haz = haz.assign(_c=haz[field].astype(str).str.upper().map(NORMALIZE))
    assert haz["_c"].notna().all(), f"unexpected class values in {field}"
    pts = gpd.GeoDataFrame(
        {"i": range(len(fc["features"]))},
        geometry=gpd.points_from_xy([f["geometry"]["coordinates"][0] for f in fc["features"]],
                                    [f["geometry"]["coordinates"][1] for f in fc["features"]]),
        crs=4326)
    j = gpd.sjoin(pts, haz[["_c", "geometry"]], how="left", predicate="intersects")
    best = j.groupby("i")["_c"].agg(lambda s: max(s.dropna(), key=RANK.get, default="Safe / None"))
    return best.to_dict()

for fc in (poi_fc, evac_fc):
    fl, ls = classify(fc, flood, "CLASS_LVL"), classify(fc, slide, "LEVEL")
    for i, feat in enumerate(fc["features"]):
        feat["properties"]["flood_hazard"] = fl[i]
        feat["properties"]["landslide_hazard"] = ls[i]

json.dump(poi_fc, open(f"{OUT}/poi.geojson", "w"), indent=1)
json.dump(evac_fc, open(f"{OUT}/evacuation_centers.geojson", "w"), indent=1)

# ---- 5. web-sized hazard layers --------------------------------------------
def write_hazard(g, field, kind, path):
    g = g.assign(risk_level=g[field].astype(str).str.upper().map(NORMALIZE))
    g = g.dissolve(by="risk_level", as_index=False)
    feats = []
    for r in g.itertuples():
        geom = r.geometry.simplify(SIMPLIFY_DEG, preserve_topology=True)
        feats.append({"type": "Feature", "geometry": mapping(geom),
                      "properties": {"hazard_type": kind, "risk_level": r.risk_level,
                                     "original_class": {"Moderate": "MEDIUM"}.get(r.risk_level, r.risk_level.upper())}})
    txt = json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":"))
    # trim to 5 decimals (about 1 m)
    import re
    txt = re.sub(r"(\d+\.\d{5})\d+", r"\1", txt)
    open(path, "w").write(txt)
    print(path, round(len(txt) / 1e6, 2), "MB")

write_hazard(flood, "CLASS_LVL", "Flood", f"{OUT}/flood_hazard.geojson")
write_hazard(slide, "LEVEL", "Landslide", f"{OUT}/landslide_hazard.geojson")
print("done")
