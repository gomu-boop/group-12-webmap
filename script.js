/* ==========================================================================
   Tacloban Hazard & Evacuation WebGIS - script.js
   Modules covered: 4 (L.map), 5 (basemaps), 6 (coordinate variables + marker),
   7/8 (GeoJSON, data from CSV), 9 (fetch + L.geoJSON), 10 (popups),
   11 (conditional styling), 12 (integration)
   ========================================================================== */
'use strict';

/* --------------------------------------------------------------------------
   MODULE 6 - coordinates stored in variables, plotted directly with L.marker
   Reference point: Tacloban City (NGA GeoNames place coordinates).
   Replace with the City Hall / CDRRMO coordinates if you want a specific office.
   -------------------------------------------------------------------------- */
const REFERENCE_NAME = 'Tacloban City reference point';
const REFERENCE_LAT = 11.24333;
const REFERENCE_LNG = 125.00472;

/* --------------------------------------------------------------------------
   Risk vocabulary and colours (must match style.css and the legend)
   -------------------------------------------------------------------------- */
const RANK = { 'Unavailable': -1, 'Safe / None': 0, 'Low': 1, 'Moderate': 2, 'High': 3 };
const COLORS = {
  'High': '#d62828',
  'Moderate': '#f77f00',
  'Low': '#2e9e48',
  'Safe / None': '#8a96a3',
  'Unavailable': '#c9ced4',
  'Evacuation': '#1a56db'
};
const DATA = {
  poi: 'data/poi.geojson',
  evac: 'data/evacuation_centers.geojson',
  flood: 'data/flood_hazard.geojson',
  landslide: 'data/landslide_hazard.geojson'
};
/* Optional administrative boundary: no boundary file was supplied for this project.
   data/boundary.geojson is included (Tacloban City boundary); set to false to hide it. */
const HAS_BOUNDARY = true;
if (HAS_BOUNDARY) DATA.boundary = 'data/boundary.geojson';

/* State shared by the functions below */
let floodData = null, landslideData = null;       // hazard FeatureCollections (null = not loaded)
let poiFeatures = [], evacFeatures = [];          // point features with analysis results
const markerIndex = {};                           // feature id -> Leaflet layer (for search)
let nearestLine = null;                           // dashed line shown while a POI popup is open

/* --------------------------------------------------------------------------
   Small helpers
   -------------------------------------------------------------------------- */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/* Never show "undefined" / "null" / empty text in a pop-up */
function show(value, fallback = 'Not available') {
  return (value === undefined || value === null || String(value).trim() === '') ? fallback : escapeHtml(value);
}
function showStatus(message) {
  const box = document.getElementById('status');
  box.textContent = message;
  box.hidden = false;
}
function normalizeLevel(raw) {
  const v = String(raw || '').trim().toUpperCase();
  if (v === 'HIGH') return 'High';
  if (v === 'MEDIUM' || v === 'MODERATE') return 'Moderate';
  if (v === 'LOW') return 'Low';
  return null;                                    // invalid / unknown class
}
/* MODULE 11 - conditional colour for a risk level (if / else) */
function riskColor(level) {
  if (level === 'High') return COLORS['High'];
  else if (level === 'Moderate') return COLORS['Moderate'];
  else if (level === 'Low') return COLORS['Low'];
  else if (level === 'Safe / None') return COLORS['Safe / None'];
  return COLORS['Unavailable'];
}
function badgeClass(level) {
  switch (level) {
    case 'High': return 'badge--high';
    case 'Moderate': return 'badge--moderate';
    case 'Low': return 'badge--low';
    case 'Safe / None': return 'badge--safe';
    default: return 'badge--unavailable';
  }
}
function badge(level) {
  return '<span class="badge ' + badgeClass(level) + '">' + escapeHtml(level.toUpperCase()) + '</span>';
}
function worstOf(a, b) { return RANK[a] >= RANK[b] ? a : b; }

/* --------------------------------------------------------------------------
   MODULE 4 - initialise the map (centre + zoom on the study area)
   -------------------------------------------------------------------------- */
const map = L.map('map', {
  center: [REFERENCE_LAT, REFERENCE_LNG],
  zoom: 12,
  zoomControl: true
});

/* --------------------------------------------------------------------------
   MODULE 5 - raster tile basemaps + layer switcher
   -------------------------------------------------------------------------- */
const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const esriImagery = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
});

/* Panes keep the draw order fixed, whatever order layers are switched on or off:
   flood < landslide < boundary < (reference marker) < nearest-center line < evacuation centers < POIs.
   Points of interest and evacuation centers are always on top of every other layer. */
map.createPane('floodPane').style.zIndex = 410;
map.createPane('landslidePane').style.zIndex = 420;
map.createPane('boundaryPane').style.zIndex = 430;
map.createPane('linePane').style.zIndex = 630;
map.createPane('evacPane').style.zIndex = 640;
map.createPane('poiPane').style.zIndex = 650;

/* Overlay layers (filled after the data is loaded) */
const floodLayer = L.layerGroup();
const landslideLayer = L.layerGroup();
const evacLayer = L.layerGroup();
const poiLayer = L.layerGroup();
const boundaryLayer = L.layerGroup();

const layerControl = L.control.layers(
  { 'OpenStreetMap': osm, 'Esri World Imagery (satellite)': esriImagery },
  {},
  { collapsed: window.innerWidth < 700 }      // start collapsed on phones so the map stays visible
).addTo(map);

/* MODULE 6 - the primary reference location plotted directly with L.marker */
L.marker([REFERENCE_LAT, REFERENCE_LNG], { title: REFERENCE_NAME, zIndexOffset: -100 })
  .addTo(map)
  .bindPopup('<div class="pop"><h3>' + escapeHtml(REFERENCE_NAME) + '</h3>' +
             '<p class="pop__sub">Coordinates: ' + REFERENCE_LAT.toFixed(5) + ', ' + REFERENCE_LNG.toFixed(5) + '</p></div>');

/* --------------------------------------------------------------------------
   MODULE 9 - load GeoJSON with fetch(), with error handling
   -------------------------------------------------------------------------- */
async function loadJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' returned HTTP ' + response.status);
  const json = await response.json();
  if (!json || json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
    throw new Error(url + ' is not a valid GeoJSON FeatureCollection');
  }
  return json;
}

/* --------------------------------------------------------------------------
   SPATIAL ANALYSIS
   Point-in-polygon test of a point against a hazard layer (Turf.js).
   Highest class wins: High > Moderate > Low. No polygon hit = "Safe / None".
   If the layer is missing or has no valid classes = "Unavailable" (never Safe).
   -------------------------------------------------------------------------- */
function classifyPoint(pointFeature, hazardFC) {
  if (!hazardFC || typeof turf === 'undefined') return 'Unavailable';
  let best = 'Safe / None', anyValid = false;
  for (const hz of hazardFC.features) {
    const level = normalizeLevel(hz.properties && hz.properties.risk_level);
    if (!level || !hz.geometry) continue;         // invalid classification: ignore polygon
    anyValid = true;
    if (RANK[level] > RANK[best] && turf.booleanPointInPolygon(pointFeature, hz)) best = level;
  }
  return anyValid ? best : 'Unavailable';
}

/* Straight-line (great-circle, haversine) distance in metres */
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function formatDistance(m) {
  return m < 1000 ? Math.round(m) + ' meters' : (m / 1000).toFixed(2) + ' km';
}
function nearestEvac(pointFeature) {
  const [lng, lat] = pointFeature.geometry.coordinates;
  let best = null;
  for (const ev of evacFeatures) {
    const [elng, elat] = ev.geometry.coordinates;
    const d = haversine(lat, lng, elat, elng);
    if (!best || d < best.distance) best = { feature: ev, distance: d };
  }
  return best;                                    // null when there are no evacuation centers
}

/* Add the analysis results to the feature properties */
function analyse(features) {
  for (const f of features) {
    const p = f.properties = f.properties || {};
    const flood = classifyPoint(f, floodData);
    const slide = classifyPoint(f, landslideData);
    /* Compare with the values pre-computed from the original polygons (data pipeline) */
    if ((p.flood_hazard && p.flood_hazard !== flood && flood !== 'Unavailable') ||
        (p.landslide_hazard && p.landslide_hazard !== slide && slide !== 'Unavailable')) {
      console.warn('Analysis differs from pre-computed attributes for', p.id);
    }
    p.flood_hazard = flood;
    p.landslide_hazard = slide;
    p.overall_risk = worstOf(flood, slide);
  }
}

/* --------------------------------------------------------------------------
   MODULE 10 - pop-ups built from feature.properties
   -------------------------------------------------------------------------- */
function coordsText(feature) {
  const [lng, lat] = feature.geometry.coordinates;
  return lat.toFixed(5) + ', ' + lng.toFixed(5);
}

function poiPopup(feature) {
  const p = feature.properties;
  const near = nearestEvac(feature);
  let evacHtml;
  if (near) {
    const ep = near.feature.properties;
    evacHtml =
      '<dl><dt>Nearest center</dt><dd><strong>' + show(ep.name) + '</strong></dd>' +
      '<dt>Distance</dt><dd><strong>' + formatDistance(near.distance) + '</strong> (straight line)</dd>' +
      '<dt>Capacity / remarks</dt><dd>' + show(ep.capacity_or_notes) + '</dd></dl>' +
      '<p class="pop__fine">Straight-line distance, not road or travel distance.</p>';
  } else {
    evacHtml = '<p>Evacuation center data is not available.</p>';
  }
  return '<div class="pop">' +
    '<h3>LOCATION: ' + show(p.name) + '</h3>' +
    '<p class="pop__sub">Feature type: ' + show(p.feature_type, 'Point of Interest') + '<br>Coordinates: ' + coordsText(feature) + '</p>' +
    '<div class="pop__block"><h4>POINT OF INTEREST INFORMATION</h4>' +
      '<dl><dt>ID</dt><dd>' + show(p.id) + '</dd><dt>Remarks</dt><dd>' + show(p.capacity_or_notes) + '</dd></dl></div>' +
    '<div class="pop__block"><h4>FLOOD HAZARD ASSESSMENT</h4>' +
      '<div class="pop__hazard"><span>Flood hazard</span>' + badge(p.flood_hazard) + '</div></div>' +
    '<div class="pop__block"><h4>LANDSLIDE HAZARD ASSESSMENT</h4>' +
      '<div class="pop__hazard"><span>Landslide hazard</span>' + badge(p.landslide_hazard) + '</div></div>' +
    '<div class="pop__block"><h4>EVACUATION INFORMATION</h4>' + evacHtml + '</div>' +
    '</div>';
}

function evacPopup(feature) {
  const p = feature.properties;
  let warn = '';
  if (RANK[p.flood_hazard] > 0 || RANK[p.landslide_hazard] > 0) {
    const parts = [];
    if (RANK[p.flood_hazard] > 0) parts.push(p.flood_hazard + ' flood hazard');
    if (RANK[p.landslide_hazard] > 0) parts.push(p.landslide_hazard + ' landslide hazard');
    warn = '<p class="pop__warn"><strong>Caution:</strong> this center lies inside a ' + escapeHtml(parts.join(' and ')) + ' area.</p>';
  }
  return '<div class="pop">' +
    '<h3>EVACUATION CENTER: ' + show(p.name) + '</h3>' +
    '<p class="pop__sub">Feature type: ' + show(p.feature_type, 'Evacuation Center') + '<br>Coordinates: ' + coordsText(feature) + '</p>' +
    '<div class="pop__block"><h4>CENTER INFORMATION</h4>' +
      '<dl><dt>ID</dt><dd>' + show(p.id) + '</dd><dt>Capacity / remarks</dt><dd>' + show(p.capacity_or_notes) + '</dd></dl></div>' +
    '<div class="pop__block"><h4>HAZARD EXPOSURE OF THIS CENTER</h4>' +
      '<div class="pop__hazard"><span>Flood hazard</span>' + badge(p.flood_hazard) + '</div>' +
      '<div class="pop__hazard"><span>Landslide hazard</span>' + badge(p.landslide_hazard) + '</div>' + warn + '</div>' +
    '</div>';
}

function hazardPopup(feature) {
  const p = feature.properties;
  return '<div class="pop"><h3>' + show(p.hazard_type) + ' hazard area</h3>' +
    '<div class="pop__hazard"><span>Class</span>' + badge(normalizeLevel(p.risk_level) || 'Unavailable') + '</div>' +
    '<p class="pop__fine">Original class in dataset: ' + show(p.original_class) + '</p></div>';
}

/* --------------------------------------------------------------------------
   MODULE 11 - conditional styling
   -------------------------------------------------------------------------- */
/* Hazard polygons: colour by class. Flood = solid outline, landslide = dashed. */
function hazardStyle(kind) {
  return function (feature) {
    const level = normalizeLevel(feature.properties.risk_level);
    const color = riskColor(level);
    const isFlood = kind === 'Flood';
    return {
      color: color,
      weight: isFlood ? 1 : 1.5,
      dashArray: isFlood ? null : '5 4',
      opacity: 0.9,
      fillColor: color,
      fillOpacity: isFlood ? 0.35 : 0.25
    };
  };
}

/* POIs: circle marker coloured by the highest of the two hazard classes */
function poiPointToLayer(feature, latlng) {
  return L.circleMarker(latlng, {
    pane: 'poiPane',
    radius: 9,
    color: '#ffffff',
    weight: 2,
    fillColor: riskColor(feature.properties.overall_risk),
    fillOpacity: 1
  });
}

/* Evacuation centers: blue square marker with a cross (different shape + colour) */
function evacPointToLayer(feature, latlng) {
  return L.marker(latlng, {
    pane: 'evacPane',
    icon: L.divIcon({
      className: '',
      html: '<div class="evac-icon" aria-hidden="true">+</div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      popupAnchor: [0, -12]
    }),
    title: feature.properties.name || 'Evacuation center'
  });
}

/* --------------------------------------------------------------------------
   Build the layers
   -------------------------------------------------------------------------- */
function buildHazardLayer(fc, kind, pane, group, label) {
  if (!fc) return;
  const layer = L.geoJSON(fc, {
    pane: pane,
    renderer: L.canvas({ pane: pane }),
    style: hazardStyle(kind),
    onEachFeature: (feature, lyr) => lyr.bindPopup(hazardPopup(feature))
  });
  group.addLayer(layer);
  group.addTo(map);
  layerControl.addOverlay(group, label);
}

/* MODULE 10: onEachFeature extracts feature.properties and binds the pop-up */
function poiOnEachFeature(feature, layer) {
  layer.bindPopup(() => poiPopup(feature), { maxWidth: 300 });
  markerIndex[feature.properties.id] = layer;
  layer.on('popupopen', () => {
    const near = nearestEvac(feature);
    if (!near) return;
    const [lng, lat] = feature.geometry.coordinates;
    const [elng, elat] = near.feature.geometry.coordinates;
    if (nearestLine) map.removeLayer(nearestLine);
    nearestLine = L.polyline([[lat, lng], [elat, elng]], { pane: 'linePane', color: COLORS['Evacuation'], weight: 3, dashArray: '6 6', interactive: false }).addTo(map);
  });
  layer.on('popupclose', () => {
    if (nearestLine) { map.removeLayer(nearestLine); nearestLine = null; }
  });
}

/* Filter definitions for the sidebar select */
const FILTERS = {
  'all': () => true,
  'flood-high': p => p.flood_hazard === 'High',
  'landslide-high': p => p.landslide_hazard === 'High',
  'both-high': p => p.flood_hazard === 'High' && p.landslide_hazard === 'High',
  'any-hazard': p => RANK[p.flood_hazard] > 0 || RANK[p.landslide_hazard] > 0,
  'no-hazard': p => p.flood_hazard === 'Safe / None' && p.landslide_hazard === 'Safe / None'
};

function renderPOIs() {
  const key = document.getElementById('hazard-filter').value;
  const test = FILTERS[key] || FILTERS['all'];
  const visible = poiFeatures.filter(f => test(f.properties));
  poiLayer.clearLayers();
  for (const k of Object.keys(markerIndex)) { if (k.startsWith('POI')) delete markerIndex[k]; }
  poiLayer.addLayer(L.geoJSON({ type: 'FeatureCollection', features: visible }, {
    pointToLayer: poiPointToLayer,
    onEachFeature: poiOnEachFeature
  }));
  const msg = document.getElementById('filter-count');
  msg.textContent = visible.length === 0
    ? 'No points of interest match this filter.'
    : 'Showing ' + visible.length + ' of ' + poiFeatures.length + ' points of interest.';
}

/* --------------------------------------------------------------------------
   Dashboard (all numbers come from the analysis results)
   -------------------------------------------------------------------------- */
function countBy(features, field) {
  const c = { 'High': 0, 'Moderate': 0, 'Low': 0, 'Safe / None': 0, 'Unavailable': 0 };
  for (const f of features) c[f.properties[field]] += 1;
  return c;
}
function barsHtml(counts, total) {
  return '<div class="bars">' + ['High', 'Moderate', 'Low', 'Safe / None'].concat(counts['Unavailable'] ? ['Unavailable'] : []).map(level => {
    const pct = total ? (counts[level] / total) * 100 : 0;
    return '<div class="bar-row"><span>' + level + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + pct.toFixed(1) + '%;background:' + riskColor(level) + '"></span></span>' +
      '<span class="bar-count">' + counts[level] + '</span></div>';
  }).join('') + '</div>';
}
function renderDashboard() {
  const total = poiFeatures.length;
  const fl = countBy(poiFeatures, 'flood_hazard'), ls = countBy(poiFeatures, 'landslide_hazard');
  const evFl = evacFeatures.filter(f => RANK[f.properties.flood_hazard] > 0).length;
  const evLs = evacFeatures.filter(f => RANK[f.properties.landslide_hazard] > 0).length;
  document.getElementById('dashboard').innerHTML =
    '<div class="dashboard__totals">' +
      '<div class="stat"><span class="stat__num">' + total + '</span><span class="stat__label">Points of interest</span></div>' +
      '<div class="stat"><span class="stat__num">' + evacFeatures.length + '</span><span class="stat__label">Evacuation centers</span></div>' +
    '</div>' +
    '<h3>Flood hazard (POIs)</h3>' + barsHtml(fl, total) +
    '<h3>Landslide hazard (POIs)</h3>' + barsHtml(ls, total) +
    '<p class="dashboard__note">Evacuation centers inside a flood zone: <strong>' + evFl + '</strong> of ' + evacFeatures.length +
    '. Inside a landslide zone: <strong>' + evLs + '</strong> of ' + evacFeatures.length + '.</p>';
}

/* --------------------------------------------------------------------------
   Legend (matches the symbology used on the map)
   -------------------------------------------------------------------------- */
function addLegend() {
  const legend = L.control({ position: 'bottomleft' });
  legend.onAdd = function () {
    const div = L.DomUtil.create('details', 'legend');
    div.open = window.innerWidth >= 700;          // collapsed by default on phones
    L.DomEvent.disableClickPropagation(div);
    const row = (cls, color, text) => '<div class="legend__row"><span class="swatch ' + cls + '" style="background:' + color + '"></span><span>' + text + '</span></div>';
    div.innerHTML =
      '<summary><strong>Legend</strong></summary>' +
      '<h4>Hazard zones</h4>' +
      row('swatch--solid', 'rgba(214,40,40,.45)', 'High') +
      row('swatch--solid', 'rgba(247,127,0,.45)', 'Moderate') +
      row('swatch--solid', 'rgba(46,158,72,.45)', 'Low') +
      '<div class="legend__row"><span class="swatch swatch--solid" style="background:#fff"></span><span>Flood = solid outline</span></div>' +
      '<div class="legend__row"><span class="swatch swatch--dashed" style="background:#fff"></span><span>Landslide = dashed outline</span></div>' +
      '<h4>Points of interest (highest risk)</h4>' +
      row('swatch--circle', COLORS['High'], 'High') +
      row('swatch--circle', COLORS['Moderate'], 'Moderate') +
      row('swatch--circle', COLORS['Low'], 'Low') +
      row('swatch--circle', COLORS['Safe / None'], 'Safe / None (no hazard polygon)') +
      '<h4>Facilities</h4>' +
      row('swatch--square', COLORS['Evacuation'], 'Evacuation center') +
      '<div class="legend__row"><span>&#128205;</span><span>Reference point</span></div>';
    return div;
  };
  legend.addTo(map);
}

/* --------------------------------------------------------------------------
   Downloads: bottom-right control with links to the GeoJSON layers and the CSS.
   Plain <a download> links, so they work on GitHub Pages (files are same-origin).
   -------------------------------------------------------------------------- */
function addDownloadControl() {
  const files = [
    { href: DATA.poi, label: 'Points of interest (GeoJSON)' },
    { href: DATA.evac, label: 'Evacuation centers (GeoJSON)' },
    { href: DATA.flood, label: 'Flood hazard (GeoJSON)' },
    { href: DATA.landslide, label: 'Landslide hazard (GeoJSON)' }
  ];
  if (HAS_BOUNDARY) files.push({ href: DATA.boundary, label: 'Administrative boundary (GeoJSON)' });
  files.push({ href: 'style.css', label: 'Stylesheet (CSS)' });

  const control = L.control({ position: 'bottomright' });
  control.onAdd = function () {
    const div = L.DomUtil.create('details', 'legend downloads');
    L.DomEvent.disableClickPropagation(div);
    div.innerHTML = '<summary><strong>&#11015; Downloads</strong></summary>' +
      files.map(f => '<a class="downloads__link" href="' + f.href + '" download>' + escapeHtml(f.label) + '</a>').join('') +
      '<p class="downloads__note">Hazard layers are the web-sized (simplified) versions.</p>';
    return div;
  };
  control.addTo(map);
}

/* --------------------------------------------------------------------------
   Search
   -------------------------------------------------------------------------- */
function setupSearch() {
  const list = document.getElementById('search-list');
  const names = poiFeatures.concat(evacFeatures).map(f => f.properties.name).filter(Boolean);
  list.innerHTML = names.map(n => '<option value="' + escapeHtml(n) + '"></option>').join('');

  document.getElementById('search-form').addEventListener('submit', event => {
    event.preventDefault();
    const q = document.getElementById('search-input').value.trim().toLowerCase();
    const msg = document.getElementById('search-message');
    if (!q) { msg.textContent = 'Type a name first.'; return; }
    const all = poiFeatures.concat(evacFeatures);
    const hit = all.find(f => String(f.properties.name).toLowerCase() === q) ||
                all.find(f => String(f.properties.name).toLowerCase().includes(q));
    if (!hit) { msg.textContent = 'No location matches "' + document.getElementById('search-input').value + '".'; return; }

    /* Make sure the target is visible: reset the filter / switch the layer on */
    const isPoi = hit.properties.feature_type === 'Point of Interest';
    if (isPoi && !poiLayer._map) poiLayer.addTo(map);
    if (!isPoi && !evacLayer._map) evacLayer.addTo(map);
    if (isPoi && !markerIndex[hit.properties.id]) {
      document.getElementById('hazard-filter').value = 'all';
      renderPOIs();
    }
    const [lng, lat] = hit.geometry.coordinates;
    map.setView([lat, lng], 16, { animate: false });   // no animation so the pop-up can pan into view
    const layer = markerIndex[hit.properties.id];
    if (layer) layer.openPopup();
    msg.textContent = 'Zoomed to ' + hit.properties.name + '.';
  });
}

/* --------------------------------------------------------------------------
   MODULE 12 - put everything together
   -------------------------------------------------------------------------- */
async function init() {
  addLegend();
  addDownloadControl();

  /* Load all files; one failure must not stop the others */
  const names = Object.keys(DATA);
  const results = await Promise.allSettled(names.map(n => loadJSON(DATA[n])));
  const loaded = {}, problems = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') loaded[names[i]] = r.value;
    else if (names[i] !== 'boundary') problems.push(names[i] + ' layer could not be loaded');
    else console.info('No boundary layer provided (data/boundary.geojson); skipping it.');
  });
  if (location.protocol === 'file:') {
    problems.push('open this page through a web server (or GitHub Pages) so the data files can load');
  }
  if (typeof turf === 'undefined') problems.push('the Turf.js library did not load, so hazard classes are unavailable');
  if (problems.length) showStatus('Notice: ' + problems.join('; ') + '.');

  floodData = loaded.flood || null;
  landslideData = loaded.landslide || null;
  poiFeatures = loaded.poi ? loaded.poi.features : [];
  evacFeatures = loaded.evac ? loaded.evac.features : [];

  /* Spatial analysis (point-in-polygon) for POIs and evacuation centers */
  analyse(poiFeatures);
  analyse(evacFeatures);

  /* Hazard polygons */
  buildHazardLayer(floodData, 'Flood', 'floodPane', floodLayer, 'Flood hazard');
  buildHazardLayer(landslideData, 'Landslide', 'landslidePane', landslideLayer, 'Landslide hazard');

  /* Optional boundary */
  if (loaded.boundary) {
    boundaryLayer.addLayer(L.geoJSON(loaded.boundary, { pane: 'boundaryPane', style: { color: '#14283b', weight: 2.5, fill: false } }));
    boundaryLayer.addTo(map);
    layerControl.addOverlay(boundaryLayer, 'Administrative boundary');
  }

  /* Evacuation centers */
  evacLayer.addLayer(L.geoJSON({ type: 'FeatureCollection', features: evacFeatures }, {
    pointToLayer: evacPointToLayer,
    onEachFeature: (feature, layer) => {
      layer.bindPopup(() => evacPopup(feature), { maxWidth: 300 });
      markerIndex[feature.properties.id] = layer;
    }
  }));
  evacLayer.addTo(map);
  layerControl.addOverlay(evacLayer, 'Evacuation centers');

  /* Points of interest (re-rendered whenever the filter changes) */
  poiLayer.addTo(map);
  layerControl.addOverlay(poiLayer, 'Points of interest');
  renderPOIs();
  document.getElementById('hazard-filter').addEventListener('change', renderPOIs);

  renderDashboard();
  setupSearch();

  /* Frame the study area */
  const pts = poiFeatures.concat(evacFeatures).map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]]);
  if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [40, 40] });

  window.addEventListener('resize', () => map.invalidateSize());
}

init().catch(err => {
  console.error(err);
  showStatus('Something went wrong while starting the map: ' + err.message);
});
