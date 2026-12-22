# Interactive Hazard & Evacuation WebGIS - Tacloban City

An interactive Leaflet web map that shows flood-prone areas, landslide-prone areas and evacuation centers in Tacloban City, Leyte, Philippines. Every point of interest (POI) is tested against both hazard layers, and its pop-up shows its flood class, its landslide class and the nearest evacuation center.

Final project for a web mapping course.

## Study area
Tacloban City, Eastern Visayas (Region 8). Data extent: about 124.91 to 125.03 E, 11.19 to 11.34 N.

## Datasets
All data are the project datasets supplied by the author. Nothing was invented.

| Layer | Source file | Features | Notes |
|---|---|---|---|
| Points of interest | `point_ha_tac.gpkg` | 15 | Points only; the file has no name or other attributes |
| Evacuation centers | `evac_center.geojson` | 9 | Points only; no name or capacity attributes |
| Flood hazard | `flood_of_tacloban.zip` (shapefile) | 3 multipolygons (class field `CLASS_LVL`: LOW, MEDIUM, HIGH) | About 12,500 polygon parts |
| Landslide hazard | `landslide_of_tacloban.zip` (shapefile) | 3 multipolygons (class field `LEVEL`: LOW, MEDIUM, HIGH) | About 10,500 polygon parts |
| Administrative boundary | `TAC_BOUNDARY.geojson` | 1 multipolygon (Tacloban City) | Simplified for the web; all 24 points lie inside it |

All layers are in WGS84 (EPSG:4326), geometries are valid, and there are no duplicate points.

**Known limits of the supplied data**
- The POIs and evacuation centers have no names or capacities. Their names are the placeholders `POI-01` ... `POI-15` and `EVAC-01` ... `EVAC-09`, and capacity/remarks show "Not available". Replace them in `data/raw_data.csv` and re-run the data build (below).
- The hazard classes were read from the supplied fields; `MEDIUM` is displayed as "Moderate".

## Data conversion (Module 8)
`scripts/build_data.py` does the whole pipeline:
1. Reads the source layers, checks CRS, geometry validity and duplicates.
2. Writes `data/raw_data.csv` (id, name, feature_type, latitude, longitude, capacity_or_notes).
3. Converts the CSV to `data/poi.geojson` and `data/evacuation_centers.geojson` (coordinates in `[longitude, latitude]` order, all CSV attributes kept).
4. Runs the point-in-polygon analysis on the original, unsimplified hazard polygons and stores `flood_hazard` and `landslide_hazard` on each point.
5. Writes web-sized hazard layers (`flood_hazard.geojson`, `landslide_hazard.geojson`): one dissolved feature per class, lightly simplified (about 9 m) with 5-decimal coordinates, to keep each file around 1.6 MB.

Run: `python scripts/build_data.py <folder with the source files>` (needs `geopandas`).

## Spatial analysis method
- The browser repeats the analysis live with Turf.js `booleanPointInPolygon` on the shipped hazard polygons; the pop-ups and dashboard use those results.
- Two independent classifications per point: flood and landslide.
- A point inside a High polygon is High, Moderate polygon is Moderate, Low polygon is Low. If it touches several classes, the highest wins (High > Moderate > Low).
- A point in no polygon is "Safe / None". If a hazard layer is missing or has no valid classes, the result is "Unavailable", never Safe.
- Nearest evacuation center: great-circle (haversine) distance to every center. **This is straight-line distance, not road or travel distance.**
- Check: the shipped, simplified polygons give exactly the same classes as the original polygons for all 24 points (0 differences).

## Features
- Basemaps: OpenStreetMap and Esri World Imagery (layer switcher).
- Toggle layers: flood hazard, landslide hazard, evacuation centers, POIs and the administrative boundary.
- Search by name, with zoom and pop-up.
- Hazard filter (High flood, High landslide, both High, any hazard, no hazard).
- Hazard summary dashboard calculated from the analysis results.
- POI pop-ups with the nearest center; a dashed line to that center appears while the pop-up is open.
- Download button (bottom right) for the GeoJSON layers and the stylesheet.
- Legend that matches the map symbols; responsive layout.
- Points of interest and evacuation centers always draw on top of the hazard zones and the boundary.

## Technologies
HTML5, CSS3 (Grid and Flexbox), JavaScript, Leaflet 1.9.4, Turf.js 6.5.0, Python (geopandas) for data preparation.

## Run locally
Browsers block `fetch()` of local files, so use a small web server:
```
cd Interactive-Hazard-Evacuation-WebGIS
python -m http.server 8000
```
Then open http://localhost:8000.

## Deploy with GitHub Pages
1. Create a new empty repository on GitHub named `Interactive-Hazard-Evacuation-WebGIS`.
2. In this folder run:
   ```
   git init
   git add .
   git commit -m "Hazard and evacuation WebGIS"
   git branch -M main
   git remote add origin https://github.com/<your-username>/Interactive-Hazard-Evacuation-WebGIS.git
   git push -u origin main
   ```
3. On GitHub open **Settings, Pages**. Under "Build and deployment" choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then Save.
4. After a minute the site is at `https://<your-username>.github.io/Interactive-Hazard-Evacuation-WebGIS/`.
5. Open it and check that the map, pop-ups, filter and search work.

## Boundary
`data/boundary.geojson` is the Tacloban City boundary. It is drawn as a dark outline and can be switched off in the layer panel. To use a different boundary, replace the file (WGS84).

## Reference location (Module 6)
The marker uses the Tacloban City place coordinates (11.24333, 125.00472, NGA GeoNames) because no City Hall or CDRRMO coordinates were supplied. Change `REFERENCE_NAME`, `REFERENCE_LAT` and `REFERENCE_LNG` at the top of `script.js` to use a specific office.

## Module compliance checklist
| # | Module | Where | Status |
|---|---|---|---|
| 1 | Web tech fundamentals and HTML structure | `index.html` (HTML5, metadata, header/main/aside/section/footer, CDN links) | Implemented |
| 2 | CSS basics | `style.css` (typography, disaster-response colours, styled legend/pop-ups/dashboard) | Implemented |
| 3 | Map container, layouts, box model | `#map` with explicit size, margin/padding/border/box-sizing, Grid and Flexbox, responsive rules | Implemented |
| 4 | Hello, Map | `L.map()` with centre and zoom, then framed to the data | Implemented |
| 5 | Raster tiles and basemaps | OSM + Esri World Imagery with `L.tileLayer()` and `L.control.layers()` | Implemented |
| 6 | Plotting points with coordinate variables | `REFERENCE_LAT/LNG` constants and `L.marker()` | Implemented |
| 7 | Anatomy of GeoJSON | `data/*.geojson` (FeatureCollections, Point and MultiPolygon, [lng, lat]) | Implemented |
| 8 | CSV to GeoJSON | `data/raw_data.csv` and `scripts/build_data.py` | Implemented |
| 9 | Loading GeoJSON | `fetch()` + `L.geoJSON()` with load-error handling | Implemented |
| 10 | Interactive pop-ups | `onEachFeature`, `bindPopup()`, no undefined values | Implemented |
| 11 | Conditional styling | `riskColor()` (if/else), `badgeClass()` (switch), `style` and `pointToLayer` | Implemented |
| 12 | Capstone | All of the above integrated; tested with no console errors | Implemented |
| 13 | Not identified (no course materials supplied) | - | **Pending: add the requirement here once known** |

## Testing done
Run in headless Chromium against the local server (map tiles and CDN libraries were stubbed or served locally because the test environment has no internet):
- All four data files load; no console errors or warnings.
- Dashboard (15 POIs): flood High 0 / Moderate 1 / Low 3 / Safe 11; landslide High 3 / Moderate 1 / Low 0 / Safe 11; 1 of 9 evacuation centers is inside a Moderate flood zone.
- Pop-ups show no undefined values; search, all filters, basemap switching and layer toggles work.
- No horizontal scrolling at 390 px width.

Not tested here: the live GitHub Pages site and the real OpenStreetMap and Esri tiles. Check these after you deploy.
