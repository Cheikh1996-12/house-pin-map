const STORAGE_KEY = "house-pin-map.v1";
const SNOOZE_MS = 2 * 60 * 1000;

const state = {
  places: [],
  settings: { defaultRadius: 50, voice: true, mode: "driving", provider: "valhalla", avoidStreets: [], closures: [] },
  gps: null,
  preview: null,
  editingId: null,
  armed: false,
  closing: false,
  revealed: new Set(),
  snoozed: new Map(),
  latched: new Set(),
  announcedKey: "",
  destination: null,
  routeStart: null,
  nav: {
    active: false,
    route: null,
    follow: true,
    rerouting: false,
    offRouteSince: 0,
    spokenKey: "",
    spokenSoon: "",
    requestId: 0,
    arrived: false,
    routeError: false,
    rerouteFromGps: false,
    phase: "IDLE",
    bannerClosed: false,
    deviation: 0,
    offRouteTimer: 0,
    simOffRoute: false,
    recalcAt: 0,
  },
  sim: {
    active: false,
    timer: 0,
    along: 0,
    offset: 0,
  },
};

const els = {
  form: document.getElementById("place-form"),
  formTitle: document.getElementById("form-title"),
  cancelEdit: document.getElementById("cancel-edit"),
  name: document.getElementById("name"),
  pin: document.getElementById("pin"),
  notes: document.getElementById("notes"),
  radius: document.getElementById("radius"),
  lat: document.getElementById("lat"),
  lng: document.getElementById("lng"),
  useGps: document.getElementById("use-gps"),
  armMap: document.getElementById("arm-map"),
  armHint: document.getElementById("arm-hint"),
  formMessage: document.getElementById("form-message"),
  saveBtn: document.getElementById("save-btn"),
  togglePin: document.getElementById("toggle-pin"),
  defaultRadius: document.getElementById("default-radius"),
  radiusReadout: document.getElementById("radius-readout"),
  placeList: document.getElementById("place-list"),
  emptyState: document.getElementById("empty-state"),
  placeCount: document.getElementById("place-count"),
  gpsStatus: document.getElementById("gps-status"),
  nearestStatus: document.getElementById("nearest-status"),
  arrival: document.getElementById("arrival"),
  announcer: document.getElementById("announcer"),
  previewBanner: document.getElementById("preview-banner"),
  stopPreview: document.getElementById("stop-preview"),
  recenter: document.getElementById("recenter"),
  exportBtn: document.getElementById("export-btn"),
  importFile: document.getElementById("import-file"),
  addressSearch: document.getElementById("address-search"),
  startSearch: document.getElementById("start-search"),
  startResults: document.getElementById("start-results"),
  useGpsStart: document.getElementById("use-gps-start"),
  useGpsActive: document.getElementById("use-gps-active"),
  searchStatus: document.getElementById("search-status"),
  searchResults: document.getElementById("search-results"),
  destinationCard: document.getElementById("destination-card"),
  destinationName: document.getElementById("destination-name"),
  destinationMeta: document.getElementById("destination-meta"),
  startNav: document.getElementById("start-nav"),
  saveDest: document.getElementById("save-dest"),
  clearDest: document.getElementById("clear-dest"),
  voiceToggle: document.getElementById("voice-toggle"),
  navBanner: document.getElementById("nav-banner"),
  navTurnSign: document.getElementById("nav-turn-sign"),
  navKicker: document.getElementById("nav-kicker"),
  navPhase: document.getElementById("nav-phase"),
  navDistance: document.getElementById("nav-distance"),
  navInstruction: document.getElementById("nav-instruction"),
  navThen: document.getElementById("nav-then"),
  navRemaining: document.getElementById("nav-remaining"),
  navEta: document.getElementById("nav-eta"),
  navDeviation: document.getElementById("nav-deviation"),
  navCountdown: document.getElementById("nav-countdown"),
  routeLoading: document.getElementById("route-loading"),
  routeLoadingText: document.getElementById("route-loading-text"),
  muteVoice: document.getElementById("mute-voice"),
  muteVoiceIcon: document.getElementById("mute-voice-icon"),
  closeNavPart: document.getElementById("close-nav-part"),
  navReopen: document.getElementById("nav-reopen"),
  endNav: document.getElementById("end-nav"),
  routeProvider: document.getElementById("route-provider"),
  simToggle: document.getElementById("sim-toggle"),
  simDeviate: document.getElementById("sim-deviate"),
  simRejoin: document.getElementById("sim-rejoin"),
  navSimDeviate: document.getElementById("nav-sim-deviate"),
  navSimRejoin: document.getElementById("nav-sim-rejoin"),
  langSelect: document.getElementById("lang-select"),
  routeStart: document.getElementById("route-start"),
  avoidClosed: document.getElementById("avoid-closed"),
  avoidFinish: document.getElementById("avoid-finish"),
  avoidCancel: document.getElementById("avoid-cancel"),
  avoidDrawActions: document.getElementById("avoid-draw-actions"),
};

const map = L.map("map", { zoomControl: false }).setView([20, 0], 2);
const turnZoom = { zoom: 18, target: 18, close: false, frame: 0, last: 0, center: null, live: false, shift: 0, shiftTarget: 0, lead: 0 };
L.control.zoom({ position: "topright" }).addTo(map);

const mapTurn = {
  stage: document.getElementById("map-stage"),
  on: false,
  heading: 0,
  target: 0,
  frame: 0,
  last: 0,
};
mapTurn.stage.append(map._controlContainer);

function rotatePoint(x, y, degrees) {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return L.point(x * cos - y * sin, x * sin + y * cos);
}

const plainMousePoint = map.mouseEventToContainerPoint.bind(map);
map.mouseEventToContainerPoint = (event) => {
  if (!mapTurn.on) return plainMousePoint(event);
  const rect = mapTurn.stage.getBoundingClientRect();
  const half = map.getSize().x / 2;
  const local = rotatePoint(event.clientX - (rect.left + rect.width / 2), event.clientY - (rect.top + rect.height / 2), mapTurn.heading);
  return L.point(local.x + half, local.y + half);
};

const mapDraggable = map.dragging._draggable;
const mapTouch = { held: false, targets: new Set() };

function releaseDetachedTouch(event) {
  if (event.target.isConnected) return;
  if (event.type === "touchmove") {
    mapDraggable._onMove(event);
    if (map.touchZoom?._zooming) map.touchZoom._onTouchMove(event);
  } else {
    if (L.Draggable._dragging === mapDraggable) mapDraggable.finishDrag();
    if (map.touchZoom?._zooming) map.touchZoom._onTouchEnd();
    endMapTouch(event);
  }
}

function holdMap() {
  settleTurnZoom();
  mapTouch.held = true;
  clearTimeout(followResumeTimer);
  map._stop();
  if (mapTurn.frame) {
    cancelAnimationFrame(mapTurn.frame);
    mapTurn.frame = 0;
  }
}

function endMapTouch(event) {
  if (event.touches?.length) return;
  for (const target of mapTouch.targets) {
    for (const type of ["touchmove", "touchend", "touchcancel"]) target.removeEventListener(type, releaseDetachedTouch);
  }
  mapTouch.targets.clear();
  releaseMap();
}

function releaseMap() {
  mapTouch.held = false;
  if (state.nav.active && !state.nav.follow) scheduleFollowResume();
}

map.getContainer().addEventListener("touchstart", (event) => {
  holdMap();
  const target = event.target;
  if (target !== map.getContainer() && !mapTouch.targets.has(target)) {
    mapTouch.targets.add(target);
    target.addEventListener("touchmove", releaseDetachedTouch, { passive: false });
    target.addEventListener("touchend", releaseDetachedTouch);
    target.addEventListener("touchcancel", releaseDetachedTouch);
  }
  if (event.touches.length > 1) pauseFollow();
}, { capture: true, passive: true });
document.addEventListener("touchend", endMapTouch);
document.addEventListener("touchcancel", endMapTouch);
mapDraggable.on("down", holdMap);
window.addEventListener("mouseup", () => { if (mapTouch.held && !mapTouch.targets.size) releaseMap(); });
window.addEventListener("blur", () => endMapTouch({}));
window.addEventListener("touchend", (event) => { if (mapTouch.held) endMapTouch(event); }, true);
map.getContainer().addEventListener("wheel", () => pauseFollow(), { passive: true });
mapDraggable.on("dragstart", () => {
  mapDraggable._startPos = L.DomUtil.getPosition(mapDraggable._element);
});

mapDraggable.on("predrag", (event) => {
  if (!mapTurn.on || !event.originalEvent) return;
  const source = event.originalEvent.touches?.[0] || event.originalEvent;
  const delta = rotatePoint(source.clientX - mapDraggable._startPoint.x, source.clientY - mapDraggable._startPoint.y, mapTurn.heading);
  mapDraggable._newPos = mapDraggable._startPos.add(delta);
});

function sizeRotatedMap() {
  if (!mapTurn.on) return;
  const width = mapTurn.stage.clientWidth;
  const height = mapTurn.stage.clientHeight;
  if (!width || !height) return;
  const side = Math.ceil(Math.hypot(width, height)) + 4;
  const style = map.getContainer().style;
  style.width = `${side}px`;
  style.height = `${side}px`;
  style.left = `${(width - side) / 2}px`;
  style.top = `${(height - side) / 2}px`;
}

const plainInvalidateSize = map.invalidateSize.bind(map);
map.invalidateSize = (options) => {
  sizeRotatedMap();
  return plainInvalidateSize(options);
};
if (window.ResizeObserver) new ResizeObserver(() => { if (mapTurn.on) map.invalidateSize(); }).observe(mapTurn.stage);

function angleDelta(from, to) {
  return ((to - from + 540) % 360) - 180;
}

function paintMapHeading(heading) {
  mapTurn.heading = (heading + 360) % 360;
  mapTurn.stage.style.setProperty("--map-heading", `${mapTurn.heading.toFixed(2)}deg`);
}

function stepMapHeading(now) {
  mapTurn.frame = 0;
  if (!mapTurn.on) return;
  const elapsed = Math.min(100, Math.max(0, now - mapTurn.last));
  mapTurn.last = now;
  const delta = angleDelta(mapTurn.heading, mapTurn.target);
  if (Math.abs(delta) < 0.2) {
    paintMapHeading(mapTurn.target);
    return;
  }
  paintMapHeading(mapTurn.heading + delta * (1 - Math.exp(-elapsed / 220)));
  mapTurn.frame = requestAnimationFrame(stepMapHeading);
}

function setMapHeading(heading, instant = false) {
  if (!Number.isFinite(heading)) return;
  mapTurn.target = (heading + 360) % 360;
  if (!mapTurn.on) {
    mapTurn.on = true;
    mapTurn.stage.classList.add("rotated");
    paintMapHeading(mapTurn.target);
    map.invalidateSize({ animate: false });
    return;
  }
  if (instant) {
    cancelAnimationFrame(mapTurn.frame);
    mapTurn.frame = 0;
    paintMapHeading(mapTurn.target);
    return;
  }
  if (!mapTurn.frame && Math.abs(angleDelta(mapTurn.heading, mapTurn.target)) >= 0.2) {
    mapTurn.last = performance.now();
    mapTurn.frame = requestAnimationFrame(stepMapHeading);
  }
}

function resetMapHeading() {
  if (!mapTurn.on) return;
  cancelAnimationFrame(mapTurn.frame);
  Object.assign(mapTurn, { on: false, heading: 0, target: 0, frame: 0, overview: null });
  mapTurn.stage.classList.remove("rotated");
  mapTurn.stage.style.removeProperty("--map-heading");
  const style = map.getContainer().style;
  style.width = style.height = style.left = style.top = "";
  map.invalidateSize({ animate: false });
}

map.createPane("addressPane").style.zIndex = 410;
map.createPane("routePane").style.zIndex = 450;
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 20,
  maxNativeZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const markers = new Map();
const circles = new Map();
let draftMarker = null;
let userMarker = null;
let accuracyCircle = null;
let didCenterOnGps = false;
let destMarker = null;
let startMarker = null;
let routeLine = null;
let routeCasing = null;
let routeHalo = null;
let routeShine = null;
const speedUi = {
  panel: document.getElementById("speed-panel"),
  sign: document.getElementById("speed-sign"),
  value: document.getElementById("speed-limit-value"),
  unit: document.getElementById("speed-limit-unit"),
  meter: document.getElementById("speedometer"),
  meterValue: document.getElementById("speedometer-value"),
  meterUnit: document.getElementById("speedometer-unit"),
  list: document.getElementById("route-speeds-list"),
  box: document.getElementById("route-speeds"),
  title: document.getElementById("route-speeds-title"),
  toggle: document.getElementById("speed-toggle"),
};
map.createPane("speedPane").style.zIndex = 620;
map.getPane("speedPane").style.pointerEvents = "none";
const speedLayer = L.layerGroup().addTo(map);
const speedTiles = new Map();
const speedState = { enabled: true, timer: 0, request: 0, listedRoute: null, listedKey: "", panelKey: "", streets: [], retryAt: 0, limit: null };
const addrPin = {
  box: document.getElementById("address-pin"),
  found: document.getElementById("address-pin-found"),
  form: document.getElementById("address-pin-form"),
  label: document.getElementById("address-pin-label"),
  input: document.getElementById("address-pin-input"),
  save: document.getElementById("address-pin-save"),
  status: document.getElementById("address-pin-status"),
  field: document.getElementById("place-address"),
  nav: document.getElementById("nav-pin"),
  editingId: null,
  busy: false,
  key: "",
};
const travelSpeed = { mps: null, at: 0, samples: [], timer: 0 };
let turnSignMarker = null;
let routeControlMarkers = [];
let visibleAddressMarkers = [];
let visibleAddressRequest = 0;
let startSearchTimer = null;
let startSearchAbort = null;
let searchTimer = null;
let searchAbort = null;
let lastAvoidRoute = null;
let closureDraft = [];
let closureLabel = "";
let closureDraftLayer = null;
let closureLayer = null;
const closureUi = {
  open: document.getElementById("closure-open"),
  status: document.getElementById("closure-status"),
  undo: document.getElementById("closure-undo"),
  ahead: document.getElementById("closure-ahead"),
  list: document.getElementById("closure-list"),
  toast: document.getElementById("closure-toast"),
  legs: [],
  toastTimer: 0,
  busy: false,
};
map.createPane("closurePane").style.zIndex = 460;
map.getPane("closurePane").style.pointerEvents = "none";

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const METERS_PER_MILE = 1609.344;

function milesValue(meters) {
  const miles = Math.max(0, meters) / METERS_PER_MILE;
  if (miles < 0.0005) return "0";
  if (miles < 0.0095) return miles.toFixed(3);
  if (miles < 0.095) return miles.toFixed(2);
  return miles.toFixed(miles < 9.95 ? 1 : 0);
}

function preciseMiles(meters) {
  return String(Number((Math.max(0, meters) / METERS_PER_MILE).toFixed(3)));
}

function formatDistance(meters, { precise = false } = {}) {
  if (meters == null || !Number.isFinite(meters)) return "—";
  return `${precise ? preciseMiles(meters) : milesValue(meters)} ${t("unit.mi")}`;
}

function spokenDistance(meters) {
  const value = Number(milesValue(meters));
  return t(value === 1 ? "unit.mileSpoken" : "unit.milesSpoken", { n: value });
}

function gpsMessage() {
  return gpsErrorKey ? t(gpsErrorKey) : "";
}

function startDisplayName(start) {
  if (!start) return t("marker.start");
  if (start.name && start.name !== t("start.yourLocation")) return start.name;
  if (start.source === "gps") return t("start.yourLocation");
  return start.name || t("marker.start");
}

function formatStreetAddress(payload) {
  const address = payload?.address || {};
  const streetName = address.road || address.pedestrian || address.street || address.residential || "";
  const street = [address.house_number, streetName].filter(Boolean).join(" ");
  const city = address.city || address.town || address.village || address.municipality || address.suburb || "";
  const parts = [street, city].filter(Boolean);
  if (parts.length) return parts.join(", ");
  return String(payload?.display_name || "").trim();
}

function streetKey(name) {
  return String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function streetsMatch(left, right) {
  const a = streetKey(left);
  const b = streetKey(right);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function entranceKind(entrance) {
  const extra = entrance?.extratags || entrance?.tags || {};
  return String(entrance?.type || extra.entrance || "").toLowerCase();
}

function isRearEntrance(entrance) {
  const kind = entranceKind(entrance);
  const extra = entrance?.extratags || entrance?.tags || {};
  const location = String(extra.location || extra["addr:door"] || extra.door || "").toLowerCase();
  if (["service", "exit", "emergency", "garage", "loading"].includes(kind)) return true;
  return ["rear", "back", "backyard", "alley"].includes(location);
}

function entranceRank(entrance) {
  if (isRearEntrance(entrance)) return -1;
  const kind = entranceKind(entrance);
  if (kind === "main") return 5;
  if (kind === "home") return 4;
  if (kind === "yes" || kind === "staircase" || kind === "shop") return 3;
  if (kind === "secondary") return 2;
  return 1;
}

function pickFrontEntrance(entrances) {
  if (!Array.isArray(entrances) || !entrances.length) return null;
  return entrances
    .map((entrance) => ({
      entrance,
      rank: entranceRank(entrance),
      lat: Number(entrance.lat),
      lng: Number(entrance.lon ?? entrance.lng),
    }))
    .filter((item) => item.rank > 0 && Number.isFinite(item.lat) && Number.isFinite(item.lng))
    .sort((a, b) => b.rank - a.rank)[0] || null;
}

function resultLooksRear(payload) {
  const extra = payload?.extratags || {};
  const category = String(payload?.category || "").toLowerCase();
  const type = String(payload?.type || "").toLowerCase();
  if (category === "entrance" && isRearEntrance({ type, extratags: extra })) return true;
  return isRearEntrance({ type: extra.entrance, extratags: extra });
}

function streetRank(tags = {}) {
  const highway = String(tags.highway || "");
  const service = String(tags.service || "");
  if (tags.tunnel === "yes") return -1;
  if (["footway", "path", "steps", "corridor", "cycleway", "bridleway", "track"].includes(highway)) return -1;
  if (highway === "service" && ["alley", "driveway", "parking_aisle", "drive-through"].includes(service)) return 0;
  if (highway === "service") return 1;
  if (highway === "pedestrian") return 3;
  if (["residential", "living_street", "unclassified", "tertiary", "secondary", "primary", "trunk", "road"].includes(highway)) return 4;
  return 2;
}

function pointInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i].lat;
    const xi = ring[i].lng;
    const yj = ring[j].lat;
    const xj = ring[j].lng;
    const crosses = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (crosses) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment(lat, lng, a, b) {
  const originLat = lat;
  const originLng = lng;
  const scaleX = Math.cos((originLat * Math.PI) / 180) * 111320;
  const scaleY = 110540;
  const px = 0;
  const py = 0;
  const ax = (a.lng - originLng) * scaleX;
  const ay = (a.lat - originLat) * scaleY;
  const bx = (b.lng - originLng) * scaleX;
  const by = (b.lat - originLat) * scaleY;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1) : 0;
  return {
    lat: originLat + (ay + dy * t) / scaleY,
    lng: originLng + (ax + dx * t) / scaleX,
  };
}

function closestPointOnLine(lat, lng, line) {
  let best = null;
  for (let i = 1; i < line.length; i += 1) {
    const point = closestPointOnSegment(lat, lng, line[i - 1], line[i]);
    const distance = distanceMeters(lat, lng, point.lat, point.lng);
    if (!best || distance < best.distance) best = { ...point, distance };
  }
  return best;
}

function lineFromGeometry(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 2) return [];
  return geometry.map((node) => ({ lat: Number(node.lat), lng: Number(node.lon ?? node.lng) }))
    .filter((node) => Number.isFinite(node.lat) && Number.isFinite(node.lng));
}

function ringFromGeometry(geometry) {
  const ring = lineFromGeometry(geometry);
  return ring.length >= 3 ? ring : [];
}

function entranceNearPlace(entrance, building, lat, lng) {
  const entranceLat = Number(entrance.lat);
  const entranceLng = Number(entrance.lon ?? entrance.lng);
  if (!Number.isFinite(entranceLat) || !Number.isFinite(entranceLng)) return false;
  if (building) {
    if (pointInRing(entranceLat, entranceLng, building.ring)) return true;
    const hit = closestPointOnLine(entranceLat, entranceLng, building.ring);
    return Boolean(hit && hit.distance <= 8);
  }
  return distanceMeters(lat, lng, entranceLat, entranceLng) <= 20;
}

function ringsFromGeojson(geojson) {
  if (!geojson) return [];
  if (geojson.type === "Polygon") {
    return [(geojson.coordinates?.[0] || []).map(([lng, lat]) => ({ lat, lng }))];
  }
  if (geojson.type === "MultiPolygon") {
    return (geojson.coordinates || []).map((polygon) => (polygon?.[0] || []).map(([lng, lat]) => ({ lat, lng })));
  }
  return [];
}

function nudgeToward(from, toward, meters) {
  const distance = distanceMeters(from.lat, from.lng, toward.lat, toward.lng);
  if (!distance) return { lat: from.lat, lng: from.lng };
  const t = Math.min(1, meters / distance);
  return {
    lat: from.lat + (toward.lat - from.lat) * t,
    lng: from.lng + (toward.lng - from.lng) * t,
  };
}

function streetFacingPoint(rings, streetPoint) {
  let best = null;
  for (const ring of rings) {
    const hit = closestPointOnLine(streetPoint.lat, streetPoint.lng, ring);
    if (hit && (!best || hit.distance < best.distance)) best = hit;
  }
  if (!best) return null;
  return nudgeToward(best, streetPoint, 2.5);
}

let reverseQueue = Promise.resolve();
let lastReverseAt = 0;

function enqueueReverse(task) {
  const next = reverseQueue.then(task, task);
  reverseQueue = next.catch(() => {});
  return next;
}

async function nominatimReverseNow(lat, lng) {
  const wait = Math.max(0, 1100 - (Date.now() - lastReverseAt));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastReverseAt = Date.now();
  return fetchNominatimReverse(lat, lng);
}

async function fetchNominatimReverse(lat, lng) {
  const lang = currentLang === "ar" ? "ar" : "en";
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: "jsonv2",
    addressdetails: "1",
    extratags: "1",
    entrances: "1",
    zoom: "18",
    polygon_geojson: "1",
    "accept-language": lang,
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("reverse failed");
  return response.json();
}

async function fetchNearbyOsm(lat, lng) {
  const query = `[out:json][timeout:10];
(
  way(around:35,${lat},${lng})[building];
  way(around:90,${lat},${lng})[highway][name];
  node(around:35,${lat},${lng})[entrance];
);
out geom tags;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  let data = null;
  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!response.ok) throw new Error("nearby osm failed");
      data = await response.json();
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!data) throw lastError || new Error("nearby osm failed");
  const buildings = [];
  const streets = [];
  const entrances = [];
  for (const element of data.elements || []) {
    if (element.type === "node" && element.tags?.entrance) {
      entrances.push({
        type: element.tags.entrance,
        lat: element.lat,
        lon: element.lon,
        extratags: element.tags,
      });
      continue;
    }
    if (element.type !== "way") continue;
    if (element.tags?.building) {
      const ring = ringFromGeometry(element.geometry);
      if (ring.length >= 3) buildings.push({ tags: element.tags || {}, ring });
    }
    if (element.tags?.highway && element.tags?.name) {
      const line = lineFromGeometry(element.geometry);
      if (line.length >= 2) streets.push({ tags: element.tags, line, name: element.tags.name });
    }
  }
  return { buildings, streets, entrances };
}

function buildingHasAddress(building) {
  return Boolean(building?.tags?.["addr:street"] || building?.tags?.["addr:housenumber"]);
}

function chooseBuilding(lat, lng, buildings) {
  const containing = buildings.filter((building) => pointInRing(lat, lng, building.ring));
  const addressedContaining = containing
    .filter(buildingHasAddress)
    .sort((a, b) => a.ring.length - b.ring.length);
  if (addressedContaining[0]) return addressedContaining[0];

  let nearestAddressed = null;
  let nearestAny = null;
  for (const building of buildings) {
    const inside = pointInRing(lat, lng, building.ring);
    const hit = closestPointOnLine(lat, lng, building.ring);
    const distance = inside ? 0 : (hit ? hit.distance : Infinity);
    if (distance > 28) continue;
    if (!nearestAny || distance < nearestAny.distance) nearestAny = { building, distance };
    if (buildingHasAddress(building) && (!nearestAddressed || distance < nearestAddressed.distance)) {
      nearestAddressed = { building, distance };
    }
  }
  if (nearestAddressed && (!nearestAny || nearestAddressed.distance <= nearestAny.distance + 12)) {
    return nearestAddressed.building;
  }
  if (containing[0]) return containing.sort((a, b) => a.ring.length - b.ring.length)[0];
  return nearestAny?.building || null;
}

function chooseFrontStreet(lat, lng, streets, preferredName) {
  const ranked = streets
    .map((street) => {
      const hit = closestPointOnLine(lat, lng, street.line);
      return hit ? { ...street, hit, rank: streetRank(street.tags) } : null;
    })
    .filter((street) => street && street.rank >= 0);
  if (!ranked.length) return null;
  const named = preferredName
    ? ranked.filter((street) => streetsMatch(street.name, preferredName) && street.rank >= 1)
    : [];
  const pool = named.length ? named : ranked.filter((street) => street.rank >= 1);
  const choices = pool.length ? pool : ranked.filter((street) => street.rank >= 0);
  choices.sort((a, b) => b.rank - a.rank || a.hit.distance - b.hit.distance);
  return choices[0] || null;
}

function buildingStreetAddress(building, fallback) {
  const tags = building?.tags || {};
  const houseNumber = tags["addr:housenumber"] || fallback?.address?.house_number || "";
  const road = tags["addr:street"] || "";
  if (!houseNumber && !road) return "";
  const city = fallback?.address?.city || fallback?.address?.town || fallback?.address?.village
    || fallback?.address?.municipality || fallback?.address?.suburb || tags["addr:city"] || "";
  return formatStreetAddress({
    address: {
      house_number: houseNumber,
      road: road || fallback?.address?.road || "",
      city,
    },
  });
}

async function localAddressAt(lat, lng) {
  if (lat < 39.68 || lat > 41.22 || lng < -80.62 || lng > -78.98) return "";
  const accuracy = state.gps && distanceMeters(lat, lng, state.gps.lat, state.gps.lng) < 5 ? state.gps.accuracy : 10;
  if (accuracy > 60) return "";
  const radius = Math.round(Math.min(40, Math.max(25, accuracy * 1.5)));
  try {
    const data = await fetchJsonWithTimeout(`/api/nearest-address?lat=${lat}&lng=${lng}&radius=${radius}`, { timeout: 3000 });
    return data?.result?.label || "";
  } catch {
    return "";
  }
}

async function reverseGeocode(lat, lng) {
  const local = await localAddressAt(lat, lng);
  if (local) return local;
  return enqueueReverse(async () => {
    const original = await nominatimReverseNow(lat, lng);
    let nearby = { buildings: [], streets: [], entrances: [] };
    try {
      nearby = await fetchNearbyOsm(lat, lng);
    } catch {
      nearby = { buildings: [], streets: [], entrances: [] };
    }

    const building = chooseBuilding(lat, lng, nearby.buildings);
    const preferredStreet = building?.tags?.["addr:street"] || original?.address?.road || "";
    const frontStreet = chooseFrontStreet(lat, lng, nearby.streets, preferredStreet);
    const frontEntrance = pickFrontEntrance([
      ...(original.entrances || []),
      ...nearby.entrances,
    ].filter((entrance) => entranceNearPlace(entrance, building, lat, lng)));

    let probe = null;
    if (frontEntrance) {
      probe = { lat: frontEntrance.lat, lng: frontEntrance.lng };
    } else if (frontStreet) {
      const rings = [
        ...(building ? [building.ring] : []),
        ...ringsFromGeojson(original.geojson),
      ];
      probe = streetFacingPoint(rings, frontStreet.hit) || nudgeToward({ lat, lng }, frontStreet.hit, 12);
    }

    let chosen = original;
    if (probe && distanceMeters(lat, lng, probe.lat, probe.lng) > 3) {
      try {
        chosen = await nominatimReverseNow(probe.lat, probe.lng);
      } catch {
        chosen = original;
      }
    }

    const frontName = building?.tags?.["addr:street"] || frontStreet?.name || preferredStreet;
    const originalScore = (original?.address?.house_number ? 5 : 0)
      + (frontName && streetsMatch(original?.address?.road, frontName) ? 8 : 0)
      + (resultLooksRear(original) ? -10 : 0);
    const chosenScore = (chosen?.address?.house_number ? 5 : 0)
      + (frontName && streetsMatch(chosen?.address?.road, frontName) ? 8 : 0)
      + (resultLooksRear(chosen) ? -10 : 0);
    const best = chosenScore >= originalScore && chosen !== original ? chosen : (chosenScore > originalScore ? chosen : original);
    let formatted = formatStreetAddress(best);

    const bestRoad = best?.address?.road || "";
    if (building && frontName && !streetsMatch(bestRoad, frontName)) {
      const fromBuilding = buildingStreetAddress(building, best);
      if (fromBuilding) formatted = fromBuilding;
    } else if (resultLooksRear(best) && building) {
      const fromBuilding = buildingStreetAddress(building, best);
      if (fromBuilding) formatted = fromBuilding;
    }

    if (!formatted) throw new Error("no address");
    return formatted;
  });
}

function placeRadius(place) {
  return place.radius || state.settings.defaultRadius;
}

function effectivePosition() {
  if (state.preview) {
    return { lat: state.preview.lat, lng: state.preview.lng, accuracy: 5, preview: true };
  }
  return state.gps;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.places)) {
      state.places = data.places.map(normalizePlace).filter(Boolean);
    }
    const radius = Number(data.settings && data.settings.defaultRadius);
    if (Number.isFinite(radius)) state.settings.defaultRadius = clamp(radius, 15, 200);
    if (typeof data.settings?.voice === "boolean") state.settings.voice = data.settings.voice;
    if (typeof data.settings?.speeds === "boolean") state.settings.speeds = data.settings.speeds;
    if (data.settings?.mode === "foot" || data.settings?.mode === "driving") state.settings.mode = data.settings.mode;
    if (data.settings?.provider === "valhalla" || data.settings?.provider === "osrm" || data.settings?.provider === "mock") {
      state.settings.provider = data.settings.provider;
    }
    if (Array.isArray(data.settings?.avoidStreets)) {
      state.settings.avoidStreets = data.settings.avoidStreets
        .map((street) => ({
          name: String(street?.name || "").trim(),
          lat: Number(street?.lat),
          lng: Number(street?.lng),
        }))
        .filter((street) => street.name && Number.isFinite(street.lat) && Number.isFinite(street.lng));
    }
    if (Array.isArray(data.settings?.closures)) {
      state.settings.closures = data.settings.closures
        .map((closure) => normalizeClosure(closure))
        .filter(Boolean);
    }
  } catch {
    showFormMessage(t("form.loadFailed"), "warn");
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      places: state.places,
      settings: state.settings,
    }));
    return true;
  } catch {
    showFormMessage(t("form.saveFailed"), "");
    return false;
  }
}

function normalizePlace(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  const name = String(raw.name || "").trim().slice(0, 80);
  const pin = String(raw.pin || "").trim().slice(0, 32);
  if (!name || !pin || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  let radius = null;
  if (raw.radius != null && raw.radius !== "") {
    const parsed = Number(raw.radius);
    if (!Number.isFinite(parsed)) return null;
    radius = clamp(parsed, 10, 500);
  }
  const id = typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID();
  return {
    id,
    name,
    address: String(raw.address || "").trim().slice(0, 160),
    pin,
    notes: String(raw.notes || "").trim().slice(0, 200),
    lat,
    lng,
    radius,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
  };
}

function showFormMessage(text, kind) {
  els.formMessage.hidden = !text;
  els.formMessage.textContent = text || "";
  els.formMessage.className = `form-message${kind ? ` ${kind}` : ""}`;
}

function pinIcon(kind) {
  return L.divIcon({
    className: "marker-wrap",
    html: `<span class="marker marker-${kind}"></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 26],
  });
}

function syncArmUi() {
  els.armMap.setAttribute("aria-pressed", state.armed ? "true" : "false");
  els.armMap.textContent = state.armed ? t("form.clickMap") : t("form.placeOnMap");
  els.armHint.hidden = !state.armed;
  document.getElementById("map").classList.toggle("map-crosshair", state.armed || state.closing);
}

function setDraft(lat, lng, { pan = true } = {}) {
  const latStr = Number(lat).toFixed(7);
  const lngStr = Number(lng).toFixed(7);
  if (els.lat.value !== latStr) els.lat.value = latStr;
  if (els.lng.value !== lngStr) els.lng.value = lngStr;
  if (!draftMarker) {
    draftMarker = L.marker([lat, lng], {
      draggable: true,
      icon: pinIcon("draft"),
      zIndexOffset: 1000,
    }).addTo(map);
    draftMarker.on("dragend", () => {
      const ll = draftMarker.getLatLng();
      const nextLat = ll.lat.toFixed(6);
      const nextLng = ll.lng.toFixed(6);
      if (els.lat.value !== nextLat) els.lat.value = nextLat;
      if (els.lng.value !== nextLng) els.lng.value = nextLng;
    });
  } else {
    draftMarker.setLatLng([lat, lng]);
  }
  if (pan) map.setView([lat, lng], Math.max(map.getZoom(), 17));
}

function clearDraft() {
  if (draftMarker) {
    draftMarker.remove();
    draftMarker = null;
  }
}

function resetForm() {
  state.editingId = null;
  state.armed = false;
  els.form.reset();
  els.formTitle.textContent = t("form.saveTitle");
  els.saveBtn.textContent = t("form.save");
  els.cancelEdit.hidden = true;
  els.pin.type = "password";
  els.togglePin.textContent = t("form.show");
  clearDraft();
  syncArmUi();
  showFormMessage("");
}

function fillForm(place) {
  state.editingId = place.id;
  els.formTitle.textContent = t("form.editTitle");
  els.saveBtn.textContent = t("form.update");
  els.cancelEdit.hidden = false;
  els.name.value = place.name;
  addrPin.field.value = place.address || "";
  els.pin.value = place.pin;
  els.notes.value = place.notes || "";
  els.radius.value = place.radius ? Math.min(0.31, Math.max(0.006, Number(preciseMiles(place.radius)))) : "";
  setDraft(place.lat, place.lng);
  showFormMessage("");
  els.form.scrollIntoView({ block: "nearest" });
}

function readForm() {
  const name = els.name.value.trim();
  const pin = els.pin.value.trim();
  const notes = els.notes.value.trim();
  const lat = Number(els.lat.value);
  const lng = Number(els.lng.value);
  if (!name) return { error: t("form.needName") };
  if (!pin) return { error: t("form.needPin") };
  if (!els.lat.value.trim() || !els.lng.value.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { error: t("form.needLocation") };
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { error: t("form.badCoords") };
  }
  let radius = null;
  if (els.radius.value.trim()) {
    const miles = Number(els.radius.value);
    if (!Number.isFinite(miles) || miles < 0.006 || miles > 0.31) {
      return { error: t("form.badRadius") };
    }
    radius = clamp(Math.round(miles * METERS_PER_MILE), 10, 500);
  }
  const address = addrPin.field.value.trim().slice(0, 160);
  return { value: { name, address, pin, notes, lat, lng, radius } };
}

function upsertPlace(value) {
  const now = new Date().toISOString();
  if (state.editingId) {
    const existing = state.places.find((place) => place.id === state.editingId);
    if (!existing) {
      state.editingId = null;
    } else {
      const snapshot = { ...existing };
      Object.assign(existing, value, { updatedAt: now });
      if (!persist()) {
        Object.assign(existing, snapshot);
        return null;
      }
      return existing;
    }
  }
  const place = {
    id: crypto.randomUUID(),
    ...value,
    createdAt: now,
    updatedAt: now,
  };
  state.places.push(place);
  if (!persist()) {
    state.places.pop();
    return null;
  }
  return place;
}

function syncMarkers() {
  const seen = new Set();
  const pos = effectivePosition();
  const active = activeMatches(pos);
  const activeIds = new Set(active.map((match) => match.place.id));

  for (const place of state.places) {
    seen.add(place.id);
    const near = activeIds.has(place.id);
    let marker = markers.get(place.id);
    if (!marker) {
      marker = L.marker([place.lat, place.lng], {
        icon: pinIcon(near ? "near" : "saved"),
        keyboard: true,
        title: place.name,
      }).addTo(map);
      marker.on("click", () => focusPlace(place.id, { pan: true }));
      markers.set(place.id, marker);
    } else {
      marker.setLatLng([place.lat, place.lng]);
      marker.setIcon(pinIcon(near ? "near" : "saved"));
    }

    let circle = circles.get(place.id);
    const radius = placeRadius(place);
    if (!circle) {
      circle = L.circle([place.lat, place.lng], {
        radius,
        interactive: false,
        color: near ? "#8fce8a" : "#e4a15a",
        weight: 1,
        dashArray: near ? null : "4 7",
        fillColor: near ? "#8fce8a" : "#e4a15a",
        fillOpacity: near ? 0.14 : 0.05,
      }).addTo(map);
      circles.set(place.id, circle);
    } else {
      circle.setLatLng([place.lat, place.lng]);
      circle.setRadius(radius);
      circle.setStyle({
        color: near ? "#8fce8a" : "#e4a15a",
        dashArray: near ? null : "4 7",
        fillColor: near ? "#8fce8a" : "#e4a15a",
        fillOpacity: near ? 0.14 : 0.05,
      });
    }
  }

  for (const [id, marker] of markers) {
    if (seen.has(id)) continue;
    marker.remove();
    markers.delete(id);
    const circle = circles.get(id);
    if (circle) circle.remove();
    circles.delete(id);
  }
}

function renderList() {
  const pos = effectivePosition();
  const active = new Set(activeMatches(pos).map((match) => match.place.id));
  els.emptyState.hidden = state.places.length > 0;
  els.placeCount.textContent = state.places.length ? `(${state.places.length})` : "";
  els.placeList.replaceChildren();
  renderAddressPin();

  const ordered = state.places.map((place) => ({
    place,
    distance: pos ? distanceMeters(pos.lat, pos.lng, place.lat, place.lng) : null,
  })).sort((a, b) => {
    if (a.distance == null && b.distance == null) return a.place.name.localeCompare(b.place.name);
    if (a.distance == null) return 1;
    if (b.distance == null) return -1;
    return a.distance - b.distance;
  });

  for (const { place, distance } of ordered) {
    const item = document.createElement("li");
    item.className = `place${active.has(place.id) ? " is-near" : ""}`;
    item.dataset.id = place.id;
    item.style.order = distance == null ? "999999" : String(Math.round(distance));

    const main = document.createElement("button");
    main.type = "button";
    main.className = "place-main";
    main.dataset.action = "focus";
    const name = document.createElement("span");
    name.className = "place-name";
    name.textContent = place.name;
    const distanceEl = document.createElement("span");
    distanceEl.className = "distance";
    distanceEl.textContent = distance == null ? t("gps.off") : formatDistance(distance);
    main.append(name, distanceEl);

    const meta = document.createElement("p");
    meta.className = "place-meta";
    const bits = [t("place.radius", { n: formatDistance(placeRadius(place), { precise: true }) })];
    if (place.address && place.address !== place.name) bits.unshift(place.address);
    if (place.notes) bits.push(place.notes);
    meta.textContent = bits.join(" · ");

    const pinLine = document.createElement("p");
    pinLine.className = "place-pin";
    const shown = state.revealed.has(place.id);
    pinLine.textContent = shown ? place.pin : "•".repeat(Math.max(4, Math.min(place.pin.length, 8)));

    const actions = document.createElement("div");
    actions.className = "place-actions";
    actions.append(
      actionButton(shown ? t("place.hidePin") : t("place.showPin"), "reveal"),
      actionButton(t("place.navigate"), "navigate"),
      actionButton(t("place.edit"), "edit"),
      actionButton(state.preview && state.preview.id === place.id ? t("place.stopPreview") : t("place.preview"), "preview"),
      actionButton(t("place.delete"), "delete", "danger"),
    );

    item.append(main, meta, pinLine, actions);
    els.placeList.append(item);
  }
}

function actionButton(label, action, extraClass) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `text-btn${extraClass ? ` ${extraClass}` : ""}`;
  button.dataset.action = action;
  button.textContent = label;
  return button;
}

function patchListDistances() {
  const pos = effectivePosition();
  const active = new Set(activeMatches(pos).map((match) => match.place.id));
  for (const item of els.placeList.querySelectorAll(".place")) {
    const place = state.places.find((entry) => entry.id === item.dataset.id);
    if (!place) continue;
    const distance = pos ? distanceMeters(pos.lat, pos.lng, place.lat, place.lng) : null;
    const distanceEl = item.querySelector(".distance");
    if (distanceEl) distanceEl.textContent = distance == null ? t("gps.off") : formatDistance(distance);
    item.classList.toggle("is-near", active.has(place.id));
    item.style.order = distance == null ? "999999" : String(Math.round(distance));
  }
}

function focusPlace(id, { pan = true } = {}) {
  const place = state.places.find((entry) => entry.id === id);
  if (!place) return;
  if (pan) map.setView([place.lat, place.lng], Math.max(map.getZoom(), 17));
}

function activeMatches(pos) {
  if (!pos) return [];
  const now = Date.now();
  const matches = [];
  for (const place of state.places) {
    const radius = placeRadius(place);
    const distance = distanceMeters(pos.lat, pos.lng, place.lat, place.lng);
    const snoozeUntil = state.snoozed.get(place.id) || 0;
    if (now < snoozeUntil) continue;
    const accurateEnough = pos.preview || pos.accuracy <= Math.max(radius * 1.5, 65);
    const wasLatched = state.latched.has(place.id);
    const stayAccurate = pos.preview || pos.accuracy <= Math.max(radius * 3, 120);
    const enter = accurateEnough && distance <= radius;
    const stay = wasLatched && stayAccurate && distance <= radius * 1.4;
    if (enter || stay) matches.push({ place, distance, radius });
  }
  matches.sort((a, b) => a.distance - b.distance);
  return matches;
}

function blockedByAccuracy(pos) {
  if (!pos || pos.preview) return [];
  const blocked = [];
  for (const place of state.places) {
    const radius = placeRadius(place);
    const distance = distanceMeters(pos.lat, pos.lng, place.lat, place.lng);
    const accurateEnough = pos.accuracy <= Math.max(radius * 1.5, 65);
    if (distance <= radius && !accurateEnough) blocked.push({ place, distance });
  }
  blocked.sort((a, b) => a.distance - b.distance);
  return blocked;
}

let arrivalSignature = "";

function arrivalDetail(match) {
  const pos = effectivePosition();
  return t("arrival.detail", { distance: formatDistance(match.distance), n: formatDistance(pos ? pos.accuracy : 0, { precise: true }) });
}

function renderArrival(matches) {
  const key = matches.map((match) => match.place.id).join(",");
  if (key !== state.announcedKey) {
    if (matches.length) {
      const lead = matches[0];
      els.announcer.textContent = t("announce.arrived", { name: lead.place.name, pin: lead.place.pin });
      if (navigator.vibrate) navigator.vibrate([180, 80, 180]);
    } else if (state.announcedKey) {
      els.announcer.textContent = t("announce.left");
    }
    state.announcedKey = key;
  }

  state.latched = new Set(matches.map((match) => match.place.id));
  if (!matches.length) {
    arrivalSignature = "";
    els.arrival.hidden = true;
    els.arrival.replaceChildren();
    return;
  }

  const signature = matches.map((match) => [
    match.place.id, match.place.name, match.place.pin, match.place.notes,
  ].join("\0")).join("|");
  if (signature === arrivalSignature) {
    const detail = els.arrival.querySelector(".arrival-detail");
    if (detail) detail.textContent = arrivalDetail(matches[0]);
    for (const match of matches.slice(1)) {
      const distance = els.arrival.querySelector(`[data-distance-for="${CSS.escape(match.place.id)}"]`);
      if (distance) distance.textContent = formatDistance(match.distance);
    }
    return;
  }
  arrivalSignature = signature;

  els.arrival.hidden = false;
  els.arrival.replaceChildren();
  const lead = matches[0];
  const heading = document.createElement("h3");
  heading.textContent = matches.length > 1 ? t("arrival.several") : t("arrival.here");
  const name = document.createElement("p");
  name.className = "arrival-name";
  name.textContent = lead.place.name;
  const pin = document.createElement("p");
  pin.className = `arrival-pin${lead.place.pin.length > 8 ? " long" : ""}`;
  pin.textContent = lead.place.pin;
  const detail = document.createElement("p");
  detail.className = "arrival-detail";
  detail.textContent = arrivalDetail(lead);

  els.arrival.append(heading, name, pin, detail);
  if (lead.place.notes) {
    const notes = document.createElement("p");
    notes.className = "arrival-notes";
    notes.textContent = lead.place.notes;
    els.arrival.append(notes);
  }

  const actions = document.createElement("div");
  actions.className = "arrival-actions";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "btn primary";
  copy.textContent = t("arrival.copy");
  copy.addEventListener("click", () => copyPin(lead.place.pin, copy));
  const hide = document.createElement("button");
  hide.type = "button";
  hide.className = "btn secondary";
  hide.textContent = t("arrival.hide");
  hide.addEventListener("click", () => {
    const until = Date.now() + SNOOZE_MS;
    for (const match of matches) state.snoozed.set(match.place.id, until);
    state.latched.clear();
    refreshPositionUi();
  });
  actions.append(copy, hide);
  els.arrival.append(actions);

  if (matches.length > 1) {
    const more = document.createElement("div");
    more.className = "more-matches";
    for (const match of matches.slice(1)) {
      const row = document.createElement("div");
      row.className = "more-match";
      const label = document.createElement("span");
      label.textContent = `${match.place.name} · `;
      const distance = document.createElement("span");
      distance.dataset.distanceFor = match.place.id;
      distance.textContent = formatDistance(match.distance);
      label.append(distance);
      const code = document.createElement("strong");
      code.textContent = match.place.pin;
      row.append(label, code);
      more.append(row);
    }
    els.arrival.append(more);
  }
}

async function copyPin(pin, button) {
  try {
    await navigator.clipboard.writeText(pin);
    const previous = button.textContent;
    button.textContent = t("arrival.copied");
    setTimeout(() => { button.textContent = previous; }, 1200);
  } catch {
    const previous = button.textContent;
    button.textContent = t("arrival.copyFailed");
    setTimeout(() => { button.textContent = previous; }, 1400);
  }
}

function renderStatus() {
  const pos = effectivePosition();
  if (state.preview) {
    const place = state.places.find((entry) => entry.id === state.preview.id);
    els.gpsStatus.textContent = place
      ? t("status.previewPlace", { name: place.name })
      : t("status.previewSpot");
  } else if (!state.gps) {
    els.gpsStatus.textContent = gpsMessage() || t("gps.requesting");
  } else {
    const accuracy = Math.round(state.gps.accuracy);
    const quality = accuracy <= 30 ? t("gps.good") : accuracy <= 80 ? t("gps.usable") : t("gps.weak");
    els.gpsStatus.innerHTML = "";
    const strong = document.createElement("strong");
    strong.textContent = quality;
    els.gpsStatus.append(strong, document.createTextNode(` · ${t("gps.accurate", { n: formatDistance(accuracy, { precise: true }) })}`));
  }

  if (!pos || !state.places.length) {
    els.nearestStatus.textContent = state.places.length ? "" : t("status.saveToDetect");
    return;
  }

  let nearest = null;
  for (const place of state.places) {
    const distance = distanceMeters(pos.lat, pos.lng, place.lat, place.lng);
    if (!nearest || distance < nearest.distance) nearest = { place, distance };
  }
  const blocked = blockedByAccuracy(pos);
  if (blocked.length) {
    const lead = blocked[0];
    els.nearestStatus.textContent = t("status.nearWeak", { name: lead.place.name, distance: formatDistance(lead.distance), n: formatDistance(pos.accuracy, { precise: true }) });
    return;
  }
  els.nearestStatus.textContent = t("status.nearest", { name: nearest.place.name, distance: formatDistance(nearest.distance) });
}

function refreshPositionUi() {
  renderStatus();
  renderArrival(activeMatches(effectivePosition()));
  syncMarkers();
  patchListDistances();
  els.previewBanner.hidden = !state.preview;
  updateNavigation();
}

let gpsErrorKey = "";

function applyGpsFix(fix) {
  gpsErrorKey = "";
  state.gps = {
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy,
    heading: fix.heading,
    speed: fix.speed,
  };
  const ll = [state.gps.lat, state.gps.lng];
  if (!userMarker) {
    userMarker = L.circleMarker(ll, {
      className: "user-dot",
      radius: state.nav.active ? 11 : 8,
      color: "#f4efe6",
      weight: 3,
      fillColor: "#6cb6ff",
      fillOpacity: 1,
    }).addTo(map);
    accuracyCircle = L.circle(ll, {
      className: "user-accuracy",
      radius: state.gps.accuracy,
      interactive: false,
      color: "#6cb6ff",
      weight: 1,
      fillOpacity: 0.08,
    }).addTo(map);
  } else {
    userMarker.setLatLng(ll);
    accuracyCircle.setLatLng(ll);
    accuracyCircle.setRadius(state.gps.accuracy);
  }
  if (!didCenterOnGps && !state.preview && !state.nav.active) {
    didCenterOnGps = true;
    map.setView(ll, 16);
  }
  if ((!state.routeStart || state.routeStart.source === "gps") && !state.nav.active) {
    const keptName = state.routeStart?.source === "gps" && state.routeStart.name && state.routeStart.name !== t("start.yourLocation")
      ? state.routeStart.name
      : "";
    state.routeStart = {
      lat: state.gps.lat,
      lng: state.gps.lng,
      name: keptName || t("start.yourLocation"),
      source: "gps",
    };
    if (!els.startSearch.value || els.startSearch.value === t("start.yourLocation") || els.startSearch.value === keptName) {
      els.startSearch.value = state.routeStart.name;
    }
    if (!state.sim.active) refreshStartAddress(keptName);
    refreshPreviewFromGps();
  }
  if (state.destination && !state.nav.route && !state.nav.rerouting) {
    fetchRoute({ previewOnly: !state.nav.active });
  }
  if (state.sim.active) setTravelSpeed(fix.speed);
  if (state.nav.active && startMarker) showStartMarker();
  if (state.nav.active && state.nav.follow) {
    const motion = state.settings.mode === "foot" ? walkMotion : carMotion;
    const followLat = motion.lat != null ? motion.lat : ll[0];
    const followLng = motion.lng != null ? motion.lng : ll[1];
    keepRouteInView(followLat, followLng, false);
  }
  refreshPositionUi();
}

const GPS_OPTIONS = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
const gpsFilter = { lat: null, lng: null, variance: 0, time: 0, accuracy: Infinity, rejected: 0, samples: [], speed: 0, heading: null, last: null, suspect: null, track: [], received: 0, doppler: false };
let gpsWatchId = null;
let gpsLastSeen = 0;
let startAddressFix = null;
let startAddressPending = false;
let previewGpsOrigin = null;

function resetGpsFilter() {
  Object.assign(gpsFilter, { lat: null, lng: null, variance: 0, time: 0, accuracy: Infinity, rejected: 0, samples: [], speed: 0, heading: null, last: null, suspect: null, track: [], received: 0, doppler: false, hasSpeed: false, moving: false });
}

function seedGpsFilter(fix, accuracy, time) {
  Object.assign(gpsFilter, {
    lat: fix.lat,
    lng: fix.lng,
    variance: accuracy * accuracy,
    time,
    accuracy,
    rejected: 0,
    samples: [{ lat: fix.lat, lng: fix.lng, accuracy, time }],
    last: { lat: fix.lat, lng: fix.lng, time },
    track: [{ lat: fix.lat, lng: fix.lng, accuracy, time }],
    suspect: null,
    speed: 0,
    heading: null,
    doppler: false,
    moving: false,
  });
  return { ...fix, accuracy };
}

function gpsMedian(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function weightedGpsCenter(samples) {
  const average = (list, scale = () => 1) => {
    let total = 0;
    let lat = 0;
    let lng = 0;
    for (const sample of list) {
      const weight = scale(sample) / (sample.accuracy * sample.accuracy);
      total += weight;
      lat += sample.lat * weight;
      lng += sample.lng * weight;
    }
    return { lat: lat / total, lng: lng / total, total };
  };
  const best = Math.min(...samples.map((sample) => sample.accuracy));
  const good = samples.filter((sample) => sample.accuracy <= Math.max(best * 2, best + 6));
  const anchor = good.length >= 5
    ? { lat: gpsMedian(good.map((sample) => sample.lat)), lng: gpsMedian(good.map((sample) => sample.lng)) }
    : average(good);
  const kept = good.filter((sample) => distanceMeters(anchor.lat, anchor.lng, sample.lat, sample.lng) <= Math.max(sample.accuracy * 2, 10));
  const used = kept.length ? kept : good;
  let center = average(used);
  // Down-weight readings far from the cluster so a stray fix pulls the result less.
  for (let i = 0; i < 3 && used.length >= 5; i += 1) {
    const from = center;
    const gaps = new Map(used.map((sample) => [sample, distanceMeters(from.lat, from.lng, sample.lat, sample.lng)]));
    const limit = Math.max(1.5, gpsMedian([...gaps.values()]) * 1.8);
    center = average(used, (sample) => (gaps.get(sample) > limit ? limit / gaps.get(sample) : 1));
  }
  const spread = Math.sqrt(used.reduce((sum, sample) => sum + distanceMeters(center.lat, center.lng, sample.lat, sample.lng) ** 2, 0) / used.length);
  const accuracy = Math.max(Math.min(3, best), Math.min(best, Math.max(Math.sqrt(1 / center.total), spread, best * 0.6)));
  return { lat: center.lat, lng: center.lng, accuracy, count: used.length, spread };
}

// Steady travel over several seconds, for devices that report no speed.
function gpsTrackMotion(track, accuracy) {
  const recent = track.filter((sample) => track[track.length - 1].time - sample.time <= 10000);
  if (recent.length < 6) return null;
  const third = Math.floor(recent.length / 3);
  const mean = (list) => ({
    lat: gpsMedian(list.map((s) => s.lat)),
    lng: gpsMedian(list.map((s) => s.lng)),
    time: list.reduce((sum, s) => sum + s.time, 0) / list.length,
  });
  const a = mean(recent.slice(0, third));
  const m = mean(recent.slice(third, -third));
  const b = mean(recent.slice(-third));
  const seconds = (b.time - a.time) / 1000;
  const moved = distanceMeters(a.lat, a.lng, b.lat, b.lng);
  const scatter = gpsMedian(recent.slice(-third).map((s) => distanceMeters(b.lat, b.lng, s.lat, s.lng)));
  if (seconds < 3 || moved < Math.max(6, accuracy * 1.5, scatter * 2.5)) return null;
  const speed = moved / seconds;
  if (speed < 0.8) return null;
  const first = distanceMeters(a.lat, a.lng, m.lat, m.lng);
  const second = distanceMeters(m.lat, m.lng, b.lat, b.lng);
  if (Math.min(first, second) < moved * 0.25) return null;
  if (Math.abs(angleDelta(bearingDegrees(a.lat, a.lng, m.lat, m.lng), bearingDegrees(m.lat, m.lng, b.lat, b.lng))) > 60) return null;
  return { speed, heading: bearingDegrees(a.lat, a.lng, b.lat, b.lng) };
}

function moveGpsPoint(lat, lng, heading, meters) {
  const rad = (heading * Math.PI) / 180;
  return {
    lat: lat + (meters * Math.cos(rad)) / 110540,
    lng: lng + (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180)),
  };
}

function filterGpsFix(fix, time) {
  const accuracy = Math.max(1, Number(fix.accuracy) || 50);
  const elapsed = Math.max(0, (time - gpsFilter.time) / 1000);
  if (gpsFilter.lat == null || elapsed > 30) return seedGpsFilter(fix, accuracy, time);
  const jump = distanceMeters(gpsFilter.lat, gpsFilter.lng, fix.lat, fix.lng);
  const muchWorse = accuracy > Math.max(30, gpsFilter.accuracy * 2.5) && elapsed < 15;
  const impossible = jump > Math.max(120, accuracy * 3) && jump / Math.max(elapsed, 0.5) > 60;
  if ((muchWorse || impossible) && gpsFilter.rejected < 3) {
    gpsFilter.rejected += 1;
    return null;
  }
  if (impossible || (gpsFilter.accuracy > 60 && accuracy < gpsFilter.accuracy / 2 && jump > accuracy)) {
    return seedGpsFilter(fix, accuracy, time);
  }
  gpsFilter.rejected = 0;

  const previous = gpsFilter.last;
  const step = distanceMeters(previous.lat, previous.lng, fix.lat, fix.lng);
  const stepTime = Math.max(0.2, (time - previous.time) / 1000);
  const sample = { lat: fix.lat, lng: fix.lng, accuracy, time };
  const reported = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : null;
  const track = [...gpsFilter.track.filter((item) => time - item.time <= 10000), sample];
  const wasMoving = gpsFilter.moving;
  const still = !wasMoving && gpsFilter.samples.length >= 4;
  const reach = Math.max(accuracy, gpsFilter.accuracy) * 1.8 + 5;
  const jumped = jump > reach;

  // One stray reading while standing still waits for a second reading to confirm it.
  const strayMotion = still && reported != null && reported > 0.9 && reported < 3 && jump < Math.max(accuracy, 4);
  if (still && !gpsFilter.suspect && accuracy > gpsFilter.accuracy * 0.6 && ((jumped && !(reported > 3)) || strayMotion)) {
    gpsFilter.suspect = sample;
    return null;
  }
  const confirmed = gpsFilter.suspect && jumped ? gpsFilter.suspect : null;
  gpsFilter.suspect = null;
  gpsFilter.last = { lat: fix.lat, lng: fix.lng, time };
  gpsFilter.track = track;

  // Some devices report a speed of 0 even while moving.
  if (reported > 0) gpsFilter.hasSpeed = true;
  let motion = reported == null || (reported === 0 && !gpsFilter.hasSpeed) ? gpsTrackMotion(track, accuracy) : null;
  if (motion && reported === 0 && !wasMoving && jump < Math.max(6, accuracy * 1.2)) motion = null;
  const speed = motion?.speed ?? reported ?? (!still && step > accuracy * 1.5 + 3 ? step / stepTime : 0);
  const doppler = reported != null && Number.isFinite(fix.heading) && speed > 1;
  let heading = Number.isFinite(fix.heading) && speed > 0.8 ? fix.heading : null;
  if (heading == null && motion) heading = motion.heading;
  if (heading == null && speed > 0.8 && step > Math.max(4, accuracy)) {
    heading = bearingDegrees(previous.lat, previous.lng, fix.lat, fix.lng);
  }
  const moving = speed > 0.9 || Boolean(motion) || jumped;

  const carried = confirmed && distanceMeters(confirmed.lat, confirmed.lng, fix.lat, fix.lng) > Math.max(accuracy * 1.5, 6)
    && jump > distanceMeters(gpsFilter.lat, gpsFilter.lng, confirmed.lat, confirmed.lng);
  if (confirmed && carried && !reported) {
    gpsFilter.track = [confirmed, sample];
    return followGpsFix(fix, accuracy, time, elapsed, jump, distanceMeters(confirmed.lat, confirmed.lng, fix.lat, fix.lng) / Math.max(0.5, (time - confirmed.time) / 1000), bearingDegrees(confirmed.lat, confirmed.lng, fix.lat, fix.lng), false);
  }
  if (confirmed && !(reported > 0.9)) {
    seedGpsFilter(fix, accuracy, time);
    if (distanceMeters(confirmed.lat, confirmed.lng, fix.lat, fix.lng) <= reach) {
      gpsFilter.samples.unshift(confirmed);
      gpsFilter.track.unshift(confirmed);
      const center = weightedGpsCenter(gpsFilter.samples);
      Object.assign(gpsFilter, { lat: center.lat, lng: center.lng, accuracy: center.accuracy, variance: center.accuracy ** 2 });
      return { ...fix, lat: center.lat, lng: center.lng, accuracy: center.accuracy };
    }
    return { ...fix, accuracy };
  }

  if (!moving) {
    if (wasMoving) {
      gpsFilter.samples = [];
      gpsFilter.track = [sample];
    }
    gpsFilter.samples = gpsFilter.samples.filter((item) => time - item.time < 60000);
    gpsFilter.samples.push(sample);
    if (gpsFilter.samples.length > 60) gpsFilter.samples.shift();
    // Slow drift: forget older readings once the newest ones sit clearly elsewhere.
    if (gpsFilter.samples.length >= 10) {
      const fresh = weightedGpsCenter(gpsFilter.samples.slice(-4));
      const older = weightedGpsCenter(gpsFilter.samples.slice(0, -4));
      const shift = distanceMeters(fresh.lat, fresh.lng, older.lat, older.lng);
      if (shift > Math.max(5, Math.min(fresh.accuracy, older.accuracy) * 1.2, older.spread * 2.2)) {
        gpsFilter.samples = gpsFilter.samples.slice(-4);
      }
    }
    const center = weightedGpsCenter(gpsFilter.samples);
    gpsFilter.doppler = false;
    Object.assign(gpsFilter, {
      lat: center.lat,
      lng: center.lng,
      accuracy: center.accuracy,
      variance: center.accuracy * center.accuracy,
      time,
      speed: 0,
      moving: false,
    });
    return { ...fix, lat: center.lat, lng: center.lng, accuracy: center.accuracy, speed: reported ?? 0 };
  }
  return followGpsFix(fix, accuracy, time, elapsed, jump, speed, heading, doppler);
}

function followGpsFix(fix, accuracy, time, elapsed, jump, speed, heading, doppler) {
  gpsFilter.samples = [{ lat: fix.lat, lng: fix.lng, accuracy, time }];
  const dt = Math.max(elapsed, 0.2);
  let drift = Math.max(speed, 2) * 0.8 + 2;
  if (gpsFilter.speed > 0.7 && gpsFilter.heading != null) {
    let course = gpsFilter.heading;
    let pace = gpsFilter.speed;
    if (doppler && gpsFilter.doppler && dt <= 3) {
      // Average the measured velocity across the interval, which follows curves and braking.
      const turn = angleDelta(gpsFilter.heading, heading);
      course = (gpsFilter.heading + turn / 2 + 360) % 360;
      pace = (gpsFilter.speed + speed) / 2;
      drift = 1 + pace * 0.08 + Math.abs(turn) / 30 + Math.abs(speed - gpsFilter.speed) * 0.5;
    }
    const predicted = moveGpsPoint(gpsFilter.lat, gpsFilter.lng, course, pace * Math.min(dt, 3));
    gpsFilter.lat = predicted.lat;
    gpsFilter.lng = predicted.lng;
  }
  const miss = distanceMeters(gpsFilter.lat, gpsFilter.lng, fix.lat, fix.lng);
  if (miss > accuracy * 3 + 5) drift = Math.max(drift, miss / Math.sqrt(dt));
  gpsFilter.variance += dt * drift * drift + (gpsFilter.speed > 0.7 ? 0 : jump * jump);
  const gain = Math.max(0.15, gpsFilter.variance / (gpsFilter.variance + accuracy * accuracy));
  gpsFilter.doppler = doppler;
  gpsFilter.moving = true;
  gpsFilter.lat += gain * (fix.lat - gpsFilter.lat);
  gpsFilter.lng += gain * (fix.lng - gpsFilter.lng);
  gpsFilter.variance = (1 - gain) * gpsFilter.variance;
  gpsFilter.time = time;
  gpsFilter.accuracy = accuracy;
  gpsFilter.speed = speed;
  gpsFilter.heading = heading ?? gpsFilter.heading;
  return { ...fix, lat: gpsFilter.lat, lng: gpsFilter.lng, accuracy, heading: heading ?? fix.heading, speed };
}

function handleGpsPosition(position) {
  if (state.sim.active) return;
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  const now = Date.now();
  // Some browsers report timestamps on a different clock.
  const time = position.timestamp && Math.abs(now - position.timestamp) < 60000 ? position.timestamp : now;
  gpsLastSeen = now;
  if (gpsFilter.lat != null && time <= gpsFilter.time) return;
  const fix = filterGpsFix({ lat: latitude, lng: longitude, accuracy, heading, speed }, time);
  if (!fix) return;
  gpsFilter.received = performance.now() - clamp(now - time, 0, 1000);
  measureTravelSpeed({ lat: latitude, lng: longitude, accuracy, speed }, time);
  applyGpsFix(fix);
}

function handleGpsError(error) {
  if (error.code === error.PERMISSION_DENIED) {
    gpsErrorKey = "gps.denied";
  } else if (error.code === error.TIMEOUT) {
    gpsErrorKey = "gps.timeout";
  } else {
    gpsErrorKey = "gps.unavailable";
  }
  renderStatus();
}

function watchGps() {
  if (gpsWatchId != null) navigator.geolocation.clearWatch(gpsWatchId);
  gpsWatchId = navigator.geolocation.watchPosition(handleGpsPosition, handleGpsError, GPS_OPTIONS);
}

function startGps() {
  if (!("geolocation" in navigator)) {
    gpsErrorKey = "gps.unsupported";
    renderStatus();
    return;
  }
  if (!window.isSecureContext) {
    gpsErrorKey = "gps.insecure";
    renderStatus();
    return;
  }
  watchGps();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gpsErrorKey !== "gps.denied") watchGps();
  });
  setInterval(() => {
    if (document.visibilityState !== "visible" || state.sim.active || gpsErrorKey === "gps.denied" || !state.gps) return;
    const idle = Date.now() - gpsLastSeen;
    if (idle > 20000) {
      gpsLastSeen = Date.now();
      watchGps();
    } else if (idle > 5000) {
      navigator.geolocation.getCurrentPosition(handleGpsPosition, () => {}, GPS_OPTIONS);
    }
  }, 5000);
}

async function preciseGpsFix({ target = 10, wait = 8000, samples = 3, patience = 4000 } = {}) {
  if (state.sim.active || !("geolocation" in navigator) || !window.isSecureContext) return state.gps;
  if (gpsErrorKey === "gps.denied") return state.gps;
  const settled = () => {
    if (!state.gps || gpsFilter.lat == null || Date.now() - gpsFilter.time > 4000) return false;
    if (gpsFilter.speed > 0.9) return state.gps.accuracy <= Math.max(target, 15);
    return state.gps.accuracy <= target && gpsFilter.samples.length >= samples;
  };
  if (settled()) return state.gps;
  const started = Date.now();
  let best = state.gps ? state.gps.accuracy : Infinity;
  let improvedAt = started;
  const poll = () => navigator.geolocation.getCurrentPosition(handleGpsPosition, () => {}, GPS_OPTIONS);
  poll();
  const timer = setInterval(poll, 1000);
  try {
    while (Date.now() - started < wait) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (gpsErrorKey === "gps.denied") break;
      if (gpsFilter.time < started - 1000) continue;
      if (settled()) break;
      if (state.gps && state.gps.accuracy < best - 1) {
        best = state.gps.accuracy;
        improvedAt = Date.now();
      }
      if (gpsFilter.samples.length >= Math.max(5, samples) && Date.now() - improvedAt > 3000 && Date.now() - started > patience) break;
    }
  } finally {
    clearInterval(timer);
  }
  return state.gps;
}

function refreshStartAddress(keptName) {
  if (startAddressPending || !state.gps) return;
  if (keptName && startAddressFix) {
    const moved = distanceMeters(startAddressFix.lat, startAddressFix.lng, state.gps.lat, state.gps.lng);
    const improved = startAddressFix.accuracy > 20 && state.gps.accuracy < startAddressFix.accuracy / 2;
    const threshold = Math.max(15, state.gps.accuracy);
    if (moved < threshold && !improved) return;
    if (Date.now() - startAddressFix.at < 4000) return;
  } else if (keptName) {
    return;
  } else if (startAddressFix && Date.now() - startAddressFix.at < 4000) {
    return;
  }
  fillGpsAddress("start");
}

function refreshPreviewFromGps() {
  const route = state.nav.route;
  if (!route || !state.destination || state.nav.active || state.nav.rerouting || state.sim.active) return;
  if (state.routeStart?.source !== "gps" || !previewGpsOrigin || previewGpsOrigin.route !== route) return;
  const moved = distanceMeters(previewGpsOrigin.lat, previewGpsOrigin.lng, state.gps.lat, state.gps.lng);
  if (moved > Math.max(60, state.gps.accuracy * 1.5)) fetchRoute({ previewOnly: true });
}

function exportPlaces() {
  const blob = new Blob([JSON.stringify({ places: state.places, settings: state.settings }, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "house-pins-backup.json";
  link.click();
  URL.revokeObjectURL(url);
}

function importPlaces(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      const incoming = Array.isArray(data) ? data : data.places;
      if (!Array.isArray(incoming)) throw new Error("missing places");
      let added = 0;
      let updated = 0;
      for (const raw of incoming) {
        const place = normalizePlace(raw);
        if (!place) continue;
        const index = state.places.findIndex((entry) => entry.id === place.id);
        if (index >= 0) {
          state.places[index] = place;
          updated += 1;
        } else {
          state.places.push(place);
          added += 1;
        }
      }
      persist();
      resetForm();
      renderList();
      refreshPositionUi();
      showFormMessage(t("import.done", { added, updated }), "good");
    } catch {
      showFormMessage(t("import.bad"), "");
    }
  };
  reader.readAsText(file);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} ${t("unit.min")}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ${t("unit.hr")} ${rest} ${t("unit.min")}` : `${hours} ${t("unit.hr")}`;
}

let heldUtterance = null;

function speechLang() {
  return currentLang === "ar" ? "ar-SA" : "en-US";
}

function unlockSpeech() {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.getVoices();
  if (window.speechSynthesis.paused) window.speechSynthesis.resume();
}

function pickSpeechVoice(lang) {
  const voices = window.speechSynthesis.getVoices();
  const wanted = String(lang || "").toLowerCase();
  const prefix = wanted.slice(0, 2);
  return voices.find((item) => String(item.lang || "").toLowerCase() === wanted)
    || voices.find((item) => String(item.lang || "").toLowerCase().startsWith(prefix))
    || null;
}

function speak(text) {
  if (!state.settings.voice || !text || !window.speechSynthesis) return;
  unlockSpeech();
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechLang();
  utterance.rate = 1;
  utterance.pitch = 1;
  utterance.volume = 1;
  const voice = pickSpeechVoice(utterance.lang);
  if (voice) utterance.voice = voice;
  heldUtterance = utterance;
  utterance.onend = () => {
    if (heldUtterance === utterance) heldUtterance = null;
  };
  utterance.onerror = () => {
    if (heldUtterance === utterance) heldUtterance = null;
  };
  window.speechSynthesis.speak(utterance);
}

function genericStreetName(name) {
  return /^(the\s+)?(walkway|crosswalk|path|footway|sidewalk|steps|الممشى|ممر المشاة)$/i.test(String(name || "").trim());
}

function maneuverStreet(step) {
  const named = Array.isArray(step?.streetNames) ? step.streetNames.find((name) => name && !genericStreetName(name)) : "";
  if (named) return named;
  if (step?.resolvedStreet && !genericStreetName(step.resolvedStreet)) return step.resolvedStreet;
  const text = String(step?.instructionEn || step?.instruction || "");
  const match = text.match(/(?:onto|on|toward|إلى|الى|على)\s+(.+)$/i);
  const parsed = match ? match[1].replace(/\.$/, "").trim() : "";
  if (parsed && !genericStreetName(parsed)) return parsed;
  return step?.resolvedStreet || "";
}

function turnAnnouncement(step, meters) {
  const street = maneuverStreet(step);
  const distance = Math.max(0, Math.round(meters));
  const spoken = spokenDistance(distance);
  const turn = step.turn || turnFromText(step.instructionEn || step.instruction);
  if (street && distance >= 15) {
    if (turn === "left") return t("nav.speakLeft", { street, distance: spoken });
    if (turn === "right") return t("nav.speakRight", { street, distance: spoken });
    if (turn === "uturn") return t("nav.speakUturn", { street, distance: spoken });
    return t("nav.speakStraight", { street, distance: spoken });
  }
  if (street && turn === "left") return t("nav.speakLeftNow", { street });
  if (street && turn === "right") return t("nav.speakRightNow", { street });
  if (distance >= 15) return t("nav.speakMeters", { instruction: step.instruction, distance: spoken });
  return step.instruction;
}

function prefetchTurnStreets(route) {
  if (!route?.steps) return;
  let queued = 0;
  for (const step of route.steps) {
    if (step.type === "arrive" || maneuverStreet(step)) continue;
    lookupTurnStreet(route, step);
    queued += 1;
    if (queued >= 4) break;
  }
}

function lookupTurnStreet(route, step) {
  if (!route || !step || step.streetLookup || maneuverStreet(step)) return;
  step.streetLookup = true;
  const total = route.cum?.[route.cum.length - 1] || 0;
  const point = pointAlongRoute(route, Math.min(total, (step.along || 0) + 16));
  enqueueReverse(async () => {
    try {
      const data = await nominatimReverseNow(point.lat, point.lng);
      const road = data?.address?.road || data?.address?.pedestrian || data?.address?.footway || "";
      if (road) step.resolvedStreet = road;
    } catch {
      step.resolvedStreet = step.resolvedStreet || "";
    }
    step.streetLookupDone = true;
    if (state.nav.route !== route || !state.nav.active || !maneuverStreet(step)) return;
    const upcomingKey = `${state.nav.spokenKey || ""}`;
    if (!upcomingKey || upcomingKey.startsWith(`${route.steps.indexOf(step)}:`)) {
      if (speechGuide.lastText && speechGuide.lastText.includes(maneuverStreet(step))) return;
      state.nav.spokenKey = "";
      speechGuide.reset();
      updateNavigation();
    }
  });
}

const speechGuide = {
  lastKey: "",
  lastText: "",
  say(key, text) {
    if (!text || !key || key === this.lastKey) return;
    this.lastKey = key;
    this.lastText = text;
    speak(text);
  },
  reset() {
    this.lastKey = "";
    this.lastText = "";
  },
};

function setSearchStatus(text) {
  els.searchStatus.textContent = text;
}

function photonLabel(props) {
  const street = [props.housenumber, props.street].filter(Boolean).join(" ");
  const title = street || props.name || t("search.unnamed");
  const subtitle = [props.name && props.name !== title ? props.name : null, props.city || props.locality || props.district, props.state, props.country]
    .filter(Boolean)
    .join(", ");
  return { title, subtitle };
}

function renderSearchResults(results) {
  delete els.searchResults.dataset.stale;
  els.searchResults.replaceChildren();
  for (const result of results) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const title = document.createElement("strong");
    title.textContent = result.title;
    const subtitle = document.createElement("span");
    subtitle.textContent = result.subtitle;
    button.append(title, subtitle);
    button.addEventListener("click", () => selectDestination(result));
    item.append(button);
    els.searchResults.append(item);
  }
}

function localMatches(query) {
  const q = query.toLowerCase();
  return state.places
    .filter((place) => place.name.toLowerCase().includes(q) || (place.address || "").toLowerCase().includes(q)
      || (place.notes || "").toLowerCase().includes(q) || placeMatchesAddress(place, query))
    .sort((a, b) => Number(placeMatchesAddress(b, query)) - Number(placeMatchesAddress(a, query)))
    .slice(0, 4)
    .map(savedPlaceResult);
}

function savedPlaceResult(place) {
  return {
    title: place.name,
    subtitle: place.address && place.address !== place.name ? `${t("search.savedHouse")} · ${place.address}` : t("search.savedHouse"),
    name: place.name,
    address: place.address || "",
    placeId: place.id,
    lat: place.lat,
    lng: place.lng,
    source: "saved",
  };
}

const geocodeCache = new Map();
let photonDownUntil = 0;

const ADDRESS_WORDS = {
  st: "street", str: "street", ave: "avenue", av: "avenue", rd: "road", blvd: "boulevard",
  dr: "drive", ln: "lane", ct: "court", pl: "place", pkwy: "parkway", hwy: "highway",
  cir: "circle", ter: "terrace", sq: "square", n: "north", s: "south", e: "east", w: "west",
  ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
};

function cleanAddressQuery(query) {
  return String(query || "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u064B-\u065F\u0640]/g, "")
    .replace(/[،;]/g, ",")
    .replace(/[\r\n]+/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/^[\s,]+|[\s,]+$/g, "");
}

function stripUnit(query) {
  return query
    .replace(/[,\s]*\b(?:apt|apartment|unit|suite|ste|room|rm)\b\.?\s*#?\s*[\w-]*\d[\w-]*/gi, "")
    .replace(/\s*#\s*[\w-]+/g, "")
    .replace(/[,\s]*(?:شقة|شقه|طابق|الطابق)\s*(?:رقم\s*)?\d+/g, "")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .trim();
}

const US_STATES = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut",
  de: "delaware", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana",
  ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts",
  mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada",
  nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota",
  oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina",
  sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington",
  wv: "west virginia", wi: "wisconsin", wy: "wyoming", dc: "district of columbia",
};
const STATE_CODES = Object.fromEntries(Object.entries(US_STATES).map(([code, name]) => [name, code]));

function placeTokens(text) {
  const lower = String(text || "").toLowerCase();
  const tokens = new Set(addressTokens(lower));
  for (const raw of lower.split(/[^a-z]+/)) {
    if (US_STATES[raw]) {
      tokens.add(raw);
      for (const word of US_STATES[raw].split(" ")) tokens.add(word);
    }
  }
  for (const [name, code] of Object.entries(STATE_CODES)) {
    if (lower.includes(name)) tokens.add(code);
  }
  return tokens;
}

function addressTokens(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u064B-\u065F]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => ADDRESS_WORDS[word] || word);
}

function parseCoordinates(query) {
  const text = String(query || "");
  const match = text.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/)
    || text.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i)
    || text.match(/^\s*\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/);
  if (!match) return null;
  if (!match[1].includes(".") && !match[2].includes(".")) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const title = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return { title, name: title, subtitle: t("search.coordinates"), lat, lng, source: "search" };
}

function searchAnchor() {
  if (state.gps) return state.gps;
  if (state.routeStart) return state.routeStart;
  if (map.getZoom() >= 8) {
    const center = map.getCenter();
    return { lat: center.lat, lng: center.lng };
  }
  return null;
}

async function fetchJsonWithTimeout(url, { signal, timeout = 5000 } = {}) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw new Error(error.message || "request failed");
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

async function pittsburghAddressSearch(query, anchor, signal) {
  const data = await fetchJsonWithTimeout(`/api/pittsburgh-addresses?q=${encodeURIComponent(query)}`, { signal, timeout: 25000 });
  return (data.results || []).map((item) => ({
    title: item.title,
    subtitle: item.subtitle || "Greater Pittsburgh, PA",
    name: item.name || item.title,
    lat: item.lat,
    lng: item.lng,
    source: "search",
    kind: item.kind === "street" ? "street" : "house",
    confidence: 100,
  }));
}

async function photonSearch(query, anchor, signal) {
  if (Date.now() < photonDownUntil) throw new Error("photon unavailable");
  let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8`;
  if (anchor) url += `&lat=${anchor.lat}&lon=${anchor.lng}`;
  let data;
  try {
    data = await fetchJsonWithTimeout(url, { signal, timeout: 4000 });
  } catch (error) {
    if (error.name !== "AbortError") photonDownUntil = Date.now() + 60000;
    throw error;
  }
  return (data.features || []).map((feature) => {
    const props = feature.properties || {};
    const [lng, lat] = feature.geometry.coordinates;
    const label = photonLabel(props);
    return {
      title: label.title,
      subtitle: label.subtitle || t("search.address"),
      name: label.title,
      lat,
      lng,
      source: "search",
      kind: props.housenumber ? "house" : (props.type === "street" || props.osm_key === "highway" ? "street" : "place"),
      extra: props.postcode || "",
    };
  });
}

async function arcgisSearch(query, anchor, signal) {
  const params = new URLSearchParams({
    SingleLine: query,
    f: "json",
    maxLocations: "8",
    outFields: "Addr_type,LongLabel,Place_addr,PlaceName",
  });
  if (anchor) params.set("location", `${anchor.lng},${anchor.lat}`);
  if (currentLang === "ar") params.set("langCode", "ar");
  const data = await fetchJsonWithTimeout(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params}`, { signal });
  if (data.error) throw new Error("arcgis failed");
  return (data.candidates || []).filter((item) => item.score >= 70).map((item) => {
    const attrs = item.attributes || {};
    const type = attrs.Addr_type || "";
    const full = attrs.LongLabel || item.address || "";
    const parts = full.split(/,\s*/).filter(Boolean);
    const title = attrs.PlaceName || parts[0] || item.address;
    const rest = parts.filter((part) => part !== title).join(", ");
    const kind = /PointAddress|StreetAddress|Subaddress/.test(type) ? "house"
      : /StreetName|StreetInt/.test(type) ? "street"
      : /POI/.test(type) ? "poi" : "place";
    return {
      title,
      subtitle: rest || attrs.Place_addr || t("search.address"),
      name: title,
      lat: item.location?.y,
      lng: item.location?.x,
      source: "search",
      kind,
      confidence: item.score,
    };
  });
}

function nominatimSearch(query, anchor, signal) {
  return enqueueReverse(async () => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const wait = Math.max(0, 1100 - (Date.now() - lastReverseAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastReverseAt = Date.now();
    const params = new URLSearchParams({
      q: query,
      format: "jsonv2",
      limit: "6",
      addressdetails: "1",
      "accept-language": currentLang === "ar" ? "ar,en" : "en",
    });
    if (anchor) params.set("viewbox", `${anchor.lng - 1},${anchor.lat + 1},${anchor.lng + 1},${anchor.lat - 1}`);
    const data = await fetchJsonWithTimeout(`https://nominatim.openstreetmap.org/search?${params}`, { signal, timeout: 7000 });
    return (Array.isArray(data) ? data : []).map((item) => {
      const address = item.address || {};
      const road = address.road || address.pedestrian || address.street || "";
      const street = [address.house_number, road].filter(Boolean).join(" ");
      const parts = String(item.display_name || "").split(/,\s*/);
      const title = (item.name && !address.house_number ? item.name : street) || item.name || parts[0] || t("search.unnamed");
      const city = address.city || address.town || address.village || address.suburb || address.county;
      const subtitle = [item.name && item.name !== title ? item.name : (street && street !== title ? street : null), city, address.state, address.country]
        .filter((part, index, list) => part && part !== title && list.indexOf(part) === index)
        .join(", ");
      return {
        title,
        subtitle: subtitle || parts.slice(1).join(", ") || t("search.address"),
        name: title,
        lat: Number(item.lat),
        lng: Number(item.lon),
        source: "search",
        kind: address.house_number ? "house" : (item.category === "highway" ? "street" : "place"),
        extra: item.display_name || "",
      };
    });
  });
}

function rankPlaces(query, groups, anchor) {
  const wanted = [...new Set(addressTokens(query))];
  const houseNumber = (query.match(/(?:^|[\s,])(\d{1,5}[a-z]?)(?=[\s,]|$)/i) || [])[1]?.toLowerCase();
  const looksLikeAddress = Boolean(houseNumber) || /\b(street|st|avenue|ave|road|rd|boulevard|blvd|drive|lane)\b|شارع|طريق|جادة|نهج|زنقة/i.test(query);
  const segments = query.split(",").map((part) => part.trim()).filter(Boolean);
  const qualifiers = segments.slice(1).map((part) => {
    const code = part.toLowerCase().match(/^([a-z]{2})(?:\s|$)/)?.[1];
    if (code && US_STATES[code]) return [code];
    return addressTokens(part).filter((word) => !/^\d+$/.test(word));
  }).filter((list) => list.length);
  const scored = [];
  for (const group of groups) {
    group.items.forEach((item, index) => {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
      const have = placeTokens(`${item.title} ${item.subtitle} ${item.extra || ""}`);
      const hits = wanted.filter((word) => have.has(word) || [...have].some((other) => word.length >= 4 && other.startsWith(word))).length;
      let score = group.weight - index * 3;
      if (wanted.length) score += (hits / wanted.length) * 60;
      for (const qualifier of qualifiers) {
        if (!qualifier.some((word) => have.has(word))) score -= 60;
      }
      if (houseNumber && have.has(houseNumber)) score += 20;
      if (looksLikeAddress && item.kind === "house") score += 10;
      if (looksLikeAddress && item.kind === "street") score += 6;
      if (looksLikeAddress && item.kind === "poi" && !houseNumber) score -= 12;
      if (item.confidence) score += (item.confidence - 80) / 2;
      if (anchor) {
        const km = distanceMeters(anchor.lat, anchor.lng, item.lat, item.lng) / 1000;
        score += Math.max(0, 12 - Math.log10(km + 1) * 4);
      }
      scored.push({ item, score });
    });
  }
  scored.sort((a, b) => b.score - a.score);
  const merged = [];
  for (const { item } of scored) {
    const duplicate = merged.some((other) => {
      const gap = distanceMeters(other.lat, other.lng, item.lat, item.lng);
      return gap < 40 || (gap < 1500 && other.title.toLowerCase() === item.title.toLowerCase());
    });
    if (!duplicate) merged.push(item);
    if (merged.length >= 8) break;
  }
  return merged;
}

async function searchProviders(query, anchor, signal, onPartial) {
  const groups = [];
  let failures = 0;
  const run = async (provider, weight) => {
    try {
      const items = await provider(query, anchor, signal);
      groups.push({ items, weight });
      if (onPartial && items.length && !signal?.aborted) onPartial(rankPlaces(query, groups, anchor));
    } catch (error) {
      if (error.name === "AbortError") throw error;
      failures += 1;
    }
  };
  await Promise.all([run(pittsburghAddressSearch, 42), run(photonSearch, 30), run(arcgisSearch, 28)]);
  return { groups, failed: failures === 3 };
}

function simplerQueries(query) {
  const list = [];
  const noPostal = query.replace(/[,\s]*\b\d{5}(?:-\d{4})?\s*$/, "").trim();
  const noNumber = noPostal.replace(/^\d+[a-z]?\s+/i, "").trim();
  const parts = noPostal.split(",").map((part) => part.trim()).filter(Boolean);
  if (noPostal !== query) list.push(noPostal);
  if (noNumber !== noPostal) list.push(noNumber);
  if (parts.length > 1) list.push(parts.slice(1).join(", "));
  return [...new Set(list)].filter((item) => item.length >= 3 && item !== query);
}

async function searchPlaces(rawQuery, { signal, explicit = false, onPartial } = {}) {
  const cleaned = cleanAddressQuery(rawQuery);
  const coords = parseCoordinates(cleaned);
  if (coords) return [coords];
  const query = stripUnit(cleaned) || cleaned;
  const anchor = searchAnchor();
  const cacheKey = `${currentLang}|${query.toLowerCase()}|${anchor ? `${anchor.lat.toFixed(1)},${anchor.lng.toFixed(1)}` : ""}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached && (!explicit || cached.explicit)) return cached;

  let { groups, failed } = await searchProviders(query, anchor, signal, onPartial);
  let results = rankPlaces(query, groups, anchor);
  const arabic = /[\u0600-\u06FF]/.test(query);

  if ((!results.length && (explicit || failed)) || (explicit && arabic && groups.length < 2)) {
    try {
      const items = await nominatimSearch(query, anchor, signal);
      groups.push({ items, weight: 26 });
      results = rankPlaces(query, groups, anchor);
      failed = false;
    } catch (error) {
      if (error.name === "AbortError") throw error;
    }
  }

  if (!results.length && !failed) {
    for (const simpler of simplerQueries(query).slice(0, explicit ? 3 : 1)) {
      const retry = await searchProviders(simpler, anchor, signal);
      results = rankPlaces(simpler, retry.groups, anchor).map((item) => ({
        ...item,
        subtitle: `${t("search.approximate")} · ${item.subtitle}`,
      }));
      if (results.length) break;
    }
  }

  if (!results.length && failed) throw new Error("search failed");
  if (geocodeCache.size > 80) geocodeCache.clear();
  results.explicit = explicit;
  if (results.length || explicit) geocodeCache.set(cacheKey, results);
  return results;
}

async function runSearch(query) {
  const trimmed = query.trim();
  if (searchAbort) searchAbort.abort();
  if (trimmed.length < 3) {
    renderSearchResults([]);
    setSearchStatus(t("search.minChars"));
    return;
  }
  const controller = new AbortController();
  searchAbort = controller;
  setSearchStatus(t("search.searching"));
  const saved = localMatches(trimmed);
  const show = (remote) => {
    const results = [...saved, ...remote];
    renderSearchResults(results);
    setSearchStatus(results.length ? t("search.found", { n: results.length }) : t("search.none"));
  };
  try {
    const remote = await searchPlaces(trimmed, { signal: controller.signal, onPartial: show });
    if (controller.signal.aborted) return;
    show(remote);
  } catch (error) {
    if (error.name === "AbortError" || controller.signal.aborted) return;
    renderSearchResults(saved);
    setSearchStatus(saved.length ? t("search.unavailableSaved") : t("search.failed"));
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function endpointIcon(kind, label) {
  const letter = kind === "start" ? "A" : "B";
  return L.divIcon({
    className: "endpoint-wrap",
    html: `<div class="endpoint endpoint-${kind}"><span class="endpoint-badge">${letter}</span><span class="endpoint-label">${escapeHtml(label)}</span></div>`,
    iconSize: [180, 32],
    iconAnchor: [14, 16],
  });
}

function routeOrigin() {
  if (state.nav.rerouteFromGps && state.gps) return state.gps;
  if (state.routeStart) return state.routeStart;
  return state.gps;
}

function setRouteStart(start, { refetch = true } = {}) {
  state.routeStart = {
    lat: start.lat,
    lng: start.lng,
    name: start.name || t("marker.start"),
    source: start.source || "search",
  };
  els.startSearch.value = startDisplayName(state.routeStart);
  clearTimeout(startSearchTimer);
  if (startSearchAbort) startSearchAbort.abort();
  els.startResults.replaceChildren();
  showStartMarker();
  if (refetch && state.destination) fetchRoute({ previewOnly: !state.nav.active });
  else if (state.destination) renderDestinationCard();
}

function clearRouteLine({ keepControls = false } = {}) {
  clearTurnHighlight();
  if (routeLine) {
    routeLine.remove();
    routeLine = null;
  }
  if (routeCasing) {
    routeCasing.remove();
    routeCasing = null;
  }
  if (routeHalo) {
    routeHalo.remove();
    routeHalo = null;
  }
  if (routeShine) {
    routeShine.remove();
    routeShine = null;
  }
  clearRouteControls();
  hideTurnSign();
  clearSpeedLimit();
  if (!keepControls) scheduleStreetSpeeds();
}

function hideTurnSign() {
  if (turnSignMarker) {
    turnSignMarker.remove();
    turnSignMarker = null;
  }
  if (els.navTurnSign) {
    els.navTurnSign.hidden = true;
    els.navTurnSign.innerHTML = "";
  }
}

function stepTurn(step) {
  return step?.turn || turnFromText(step?.instructionEn || step?.instruction);
}

function isGuideTurn(step) {
  const turn = stepTurn(step);
  return step?.type === "turn" && (turn === "left" || turn === "right" || turn === "uturn");
}

function nextTurnStep(route, along) {
  for (const step of route?.steps || []) {
    if (isGuideTurn(step) && step.along > along + 8) return step;
  }
  return null;
}

function turnDirectionLabel(turn) {
  if (turn === "left") return t("nav.turnLeft");
  if (turn === "right") return t("nav.turnRight");
  if (turn === "uturn") return t("nav.turnUturn");
  return t("nav.turnStraight");
}

function turnArrowSvg(turn) {
  if (turn === "left") {
    return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M28 10v8H14l10 10-4 4L6 18l14-14 4 4-6 6h10z" transform="translate(4 6)"/></svg>`;
  }
  if (turn === "right") {
    return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M20 10v8h14L24 28l4 4 14-14L28 4l-4 4 6 6H20z" transform="translate(-4 6)"/></svg>`;
  }
  if (turn === "uturn") {
    return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M16 34V18a8 8 0 0 1 16 0v4h-5l8 9 8-9h-5v-4a14 14 0 0 0-28 0v16h6z"/></svg>`;
  }
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 6 38 22h-8v20h-12V22h-8z"/></svg>`;
}

function turnSignHtml(step, meters) {
  const turn = step.turn || turnFromText(step.instructionEn || step.instruction);
  const street = maneuverStreet(step);
  const distance = milesValue(meters);
  const direction = turnDirectionLabel(turn);
  const label = street
    ? t("nav.turnSign", { direction, street, distance: spokenDistance(meters) })
    : `${direction} · ${formatDistance(meters)}`;
  return `<div class="turn-sign" data-turn="${escapeHtml(turn)}" role="img" aria-label="${escapeHtml(label)}"><span class="turn-sign-arrow" aria-hidden="true">${turnArrowSvg(turn)}</span><span class="turn-sign-copy"><span class="turn-sign-dir">${escapeHtml(direction)}</span>${street ? `<span class="turn-sign-street">${escapeHtml(street)}</span>` : ""}<span class="turn-sign-meters"><strong>${distance}</strong><span>${escapeHtml(t("unit.mi"))}</span></span></span></div>`;
}

function showTurnSign(step, meters) {
  if (!state.nav.active || !step || step.type !== "turn") {
    hideTurnSign();
    return;
  }
  const html = turnSignHtml(step, meters);
  if (els.navTurnSign) {
    els.navTurnSign.hidden = false;
    els.navTurnSign.innerHTML = html;
  }
}

function showStartMarker() {
  const origin = routeOrigin();
  if (!origin || !state.destination || (state.nav.active && state.gps && origin.source === "gps")) {
    if (startMarker) {
      startMarker.remove();
      startMarker = null;
    }
    return;
  }
  const ll = [origin.lat, origin.lng];
  const icon = endpointIcon("start", t("marker.start"));
  const title = `${t("marker.start")}: ${origin.name || t("marker.start")}`;
  if (!startMarker) {
    startMarker = L.marker(ll, {
      icon,
      title,
      zIndexOffset: 690,
      keyboard: true,
    }).addTo(map);
  } else {
    startMarker.setLatLng(ll);
    startMarker.setIcon(icon);
  }
}

function showDestinationMarker() {
  if (!state.destination) return;
  const ll = [state.destination.lat, state.destination.lng];
  const icon = endpointIcon("dest", t("marker.dest"));
  if (!destMarker) {
    destMarker = L.marker(ll, {
      icon,
      title: `${t("marker.dest")}: ${state.destination.name}`,
      zIndexOffset: 700,
      keyboard: true,
    }).addTo(map);
  } else {
    destMarker.setLatLng(ll);
    destMarker.setIcon(icon);
  }
}

function renderDestinationCard() {
  renderAddressPin();
  if (!state.destination) {
    els.destinationCard.hidden = true;
    return;
  }
  els.destinationCard.hidden = false;
  els.destinationName.textContent = state.destination.name;
  if (state.nav.route) {
    const mode = state.settings.mode === "foot" ? t("route.modeWalk") : t("route.modeDrive");
    els.destinationMeta.textContent = `${formatDistance(state.nav.route.distance)} · ${formatDuration(state.nav.route.duration)} ${mode}`;
  } else if (state.nav.routeError) {
    els.destinationMeta.textContent = t("route.failed");
  } else if (!routeOrigin()) {
    els.destinationMeta.textContent = t("route.needStart");
  } else {
    els.destinationMeta.textContent = t("route.calculating");
  }
  els.startNav.textContent = state.nav.active ? t("nav.navigating") : t("nav.start");
  els.startNav.disabled = state.nav.active;
  renderRouteSpeedList();
}

function selectDestination(dest, { start = false } = {}) {
  const typed = dest.typed || (dest === state.destination || dest.source === "gps" || dest.source === "saved" ? "" : currentAddressText());
  state.destination = {
    name: dest.name || dest.title,
    address: dest.address || destinationAddress(dest),
    typed: /^\s*\d/.test(cleanAddressQuery(typed)) ? typed : "",
    placeId: dest.placeId || "",
    lat: dest.lat,
    lng: dest.lng,
    source: dest.source || "search",
  };
  addrPin.editingId = null;
  setAddrPinStatus("");
  state.nav.route = null;
  state.nav.arrived = false;
  clearRouteLine();
  if (!state.routeStart && state.gps) {
    state.routeStart = {
      lat: state.gps.lat,
      lng: state.gps.lng,
      name: t("start.yourLocation"),
      source: "gps",
    };
    els.startSearch.value = t("start.yourLocation");
    fillGpsAddress("start");
  }
  els.addressSearch.value = state.destination.name;
  clearTimeout(searchTimer);
  if (searchAbort) searchAbort.abort();
  if (document.body.classList.contains("panel-expanded")) setPanelExpanded(false);
  showStartMarker();
  showDestinationMarker();
  renderDestinationCard();
  map.setView([dest.lat, dest.lng], Math.max(map.getZoom(), 15));
  els.searchResults.replaceChildren();
  setSearchStatus(t("search.destSet", { name: state.destination.name }));
  if (start) startNavigation();
  else if (routeOrigin()) fetchRoute({ previewOnly: true });
}

function clearDestination() {
  stopNavigation({ keepDestination: false });
  state.destination = null;
  state.nav.route = null;
  clearRouteLine();
  if (destMarker) {
    destMarker.remove();
    destMarker = null;
  }
  if (startMarker) {
    startMarker.remove();
    startMarker = null;
  }
  addrPin.dismissed = els.addressSearch.value.trim();
  setAddrPinStatus("");
  renderDestinationCard();
  setSearchStatus(t("search.hint"));
}

function cumulativeDistances(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i += 1) {
    cum.push(cum[i - 1] + distanceMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  return cum;
}

function nearestOnRoute(lat, lng, coords, cum, from = -Infinity, to = Infinity) {
  let best = { distance: Infinity, along: 0 };
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (cum[i + 1] < from || cum[i] > to) continue;
    const a = coords[i];
    const b = coords[i + 1];
    const origin = a[0] * Math.PI / 180;
    const scaleX = Math.cos(origin) * 111320;
    const px = lng * scaleX;
    const py = lat * 110540;
    const ax = a[1] * scaleX;
    const ay = a[0] * 110540;
    const bx = b[1] * scaleX;
    const by = b[0] * 110540;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const dist = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (dist < best.distance) {
      best = { distance: dist, along: cum[i] + t * (cum[i + 1] - cum[i]) };
    }
  }
  return best;
}

function decodePolyline(encoded, precision = 6) {
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coordinates = [];
  const factor = 10 ** precision;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    coordinates.push([lat / factor, lng / factor]);
  }
  return coordinates;
}

function bearingDegrees(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const y = Math.sin((lng2 - lng1) * toRad) * Math.cos(lat2 * toRad);
  const x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) - Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lng2 - lng1) * toRad);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function pointAlongRoute(route, along) {
  const total = route.cum[route.cum.length - 1] || 0;
  const target = Math.max(0, Math.min(total, along));
  for (let i = 0; i < route.coords.length - 1; i += 1) {
    if (route.cum[i + 1] >= target) {
      const span = route.cum[i + 1] - route.cum[i] || 1;
      const t = (target - route.cum[i]) / span;
      const a = route.coords[i];
      const b = route.coords[i + 1];
      return {
        lat: a[0] + (b[0] - a[0]) * t,
        lng: a[1] + (b[1] - a[1]) * t,
        heading: bearingDegrees(a[0], a[1], b[0], b[1]),
      };
    }
  }
  const last = route.coords[route.coords.length - 1];
  const prev = route.coords[Math.max(0, route.coords.length - 2)];
  return { lat: last[0], lng: last[1], heading: bearingDegrees(prev[0], prev[1], last[0], last[1]) };
}

function offsetPoint(lat, lng, heading, meters) {
  const rad = ((heading + 90) * Math.PI) / 180;
  return {
    lat: lat + (meters * Math.cos(rad)) / 110540,
    lng: lng + (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180)),
  };
}

function routeFromCoords(coords, steps, distance, duration) {
  const cum = cumulativeDistances(coords);
  let lastAlong = 0;
  const normalized = steps.map((step) => {
    const proj = nearestOnRoute(step.lat, step.lng, coords, cum);
    const along = Math.max(lastAlong, proj.along);
    lastAlong = along;
    const instructionEn = String(step.instruction || "Continue").replace(/\.$/, "");
    return {
      lat: step.lat,
      lng: step.lng,
      along,
      type: step.type || "turn",
      streetNames: step.streetNames || [],
      instructionEn,
      instruction: localizeInstruction(instructionEn),
      turn: step.turn || turnFromText(instructionEn),
      trafficSignal: Boolean(step.trafficSignal),
    };
  });
  return {
    coords,
    cum,
    steps: normalized,
    distance: distance || cum[cum.length - 1],
    duration: duration || Math.max(60, (distance || cum[cum.length - 1]) / 12),
  };
}

function osrmInstruction(step) {
  const name = step.name || "";
  const type = step.maneuver?.type || "";
  const modifier = step.maneuver?.modifier || "";
  if (type === "depart") return name ? `Drive on ${name}` : "Drive";
  if (type === "arrive") return "Arrive at the destination";
  if (type === "turn" && modifier) return name ? `Turn ${modifier} onto ${name}` : `Turn ${modifier}`;
  if (name) return `Continue on ${name}`;
  return "Continue";
}

async function fetchValhallaPlan(origin, destination, costing, excludePolygons) {
  const payload = {
    locations: [
      { lat: origin.lat, lon: origin.lng },
      { lat: destination.lat, lon: destination.lng },
    ],
    costing,
    directions_options: { units: "kilometers" },
  };
  const gps = state.gps;
  if (gps && costing === "auto" && gps.speed > 3 && Number.isFinite(gps.heading) && gps.accuracy <= 30
    && distanceMeters(origin.lat, origin.lng, gps.lat, gps.lng) < 30) {
    payload.locations[0].heading = Math.round(gps.heading) % 360;
    payload.locations[0].heading_tolerance = 60;
  }
  if (excludePolygons.length) payload.exclude_polygons = excludePolygons;
  const response = await fetch("https://valhalla1.openstreetmap.de/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!data.trip?.legs?.[0]?.shape) throw new Error(data.error || "no route");
  const route = buildRoute(data.trip);
  route.shape = data.trip.legs[0].shape;
  return route;
}

async function fetchOsrmPlan(origin, destination, costing) {
  const profile = costing === "pedestrian" ? "foot" : "driving";
  const url = `https://router.project-osrm.org/route/v1/${profile}/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson&steps=true`;
  const response = await fetch(url);
  const data = await response.json();
  if (data.code !== "Ok" || !data.routes?.[0]) throw new Error(data.message || "no route");
  const route = data.routes[0];
  const coords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const steps = route.legs[0].steps.map((step) => {
    const [lng, lat] = step.maneuver.location;
    const type = step.maneuver.type === "depart" ? "depart" : step.maneuver.type === "arrive" ? "arrive" : "turn";
    return { lat, lng, type, instruction: osrmInstruction(step), streetNames: step.name ? [step.name] : [], turn: turnFromText(`${step.maneuver?.modifier || ""} ${osrmInstruction(step)}`) };
  });
  return routeFromCoords(coords, steps, route.distance, route.duration);
}

function buildMockPlan(origin, destination) {
  const mid = {
    lat: (origin.lat + destination.lat) / 2 + 0.002,
    lng: (origin.lng + destination.lng) / 2 - 0.002,
  };
  const coords = [
    [origin.lat, origin.lng],
    [mid.lat, mid.lng],
    [destination.lat, destination.lng],
  ];
  const distance = distanceMeters(origin.lat, origin.lng, mid.lat, mid.lng) + distanceMeters(mid.lat, mid.lng, destination.lat, destination.lng);
  const steps = [
    { lat: origin.lat, lng: origin.lng, type: "depart", instruction: "Drive southwest on West Park Avenue" },
    { lat: mid.lat, lng: mid.lng, type: "turn", instruction: "Turn right onto Monongahela Avenue" },
    { lat: destination.lat, lng: destination.lng, type: "arrive", instruction: "Arrive at the destination" },
  ];
  return routeFromCoords(coords, steps, distance, distance / 12);
}

async function requestRoutePlan(origin, destination, costing, excludePolygons) {
  const provider = state.settings.provider || "valhalla";
  if (provider === "osrm") return fetchOsrmPlan(origin, destination, costing);
  if (provider === "mock") return buildMockPlan(origin, destination);
  return fetchValhallaPlan(origin, destination, costing, excludePolygons);
}

function buildRoute(trip) {
  const leg = trip.legs[0];
  const coords = decodePolyline(leg.shape, 6);
  const cum = cumulativeDistances(coords);
  let lastAlong = 0;
  const steps = leg.maneuvers.map((maneuver) => {
    const index = Math.max(0, Math.min(coords.length - 1, maneuver.begin_shape_index || 0));
    const along = Math.max(lastAlong, cum[index] || 0);
    lastAlong = along;
    const typeCode = maneuver.type;
    const type = typeCode >= 1 && typeCode <= 3 ? "depart" : typeCode >= 4 && typeCode <= 6 ? "arrive" : "turn";
    return {
      lat: coords[index][0],
      lng: coords[index][1],
      along,
      type,
      streetNames: Array.isArray(maneuver.street_names) ? maneuver.street_names : [],
      instructionEn: String(maneuver.instruction || "Continue").replace(/\.$/, ""),
      instruction: localizeInstruction(String(maneuver.instruction || "Continue").replace(/\.$/, "")),
      turn: turnFromManeuver(typeCode, maneuver.instruction),
      trafficSignal: Boolean(maneuver.traffic_signal),
    };
  });
  return {
    coords,
    cum,
    steps,
    distance: trip.summary.length * 1000,
    duration: trip.summary.time,
  };
}

function remainingRouteCoords(route, along) {
  const point = pointAlongRoute(route, along);
  const coords = [[point.lat, point.lng]];
  for (let i = 0; i < route.coords.length; i += 1) {
    if (route.cum[i] > along + 0.4) coords.push(route.coords[i]);
  }
  if (coords.length < 2) {
    const last = route.coords[route.coords.length - 1];
    coords.push([last[0], last[1]]);
  }
  return coords;
}

function trimDrivenRoute(route, along) {
  if (!route || !routeLine || state.settings.mode === "foot" || !Number.isFinite(along)) return;
  setRouteCoords(remainingRouteCoords(route, along));
}

function routeLayers() {
  return [routeHalo, routeCasing, routeLine, routeShine].filter(Boolean);
}

function setRouteCoords(coords) {
  for (const layer of routeLayers()) layer.setLatLngs(coords);
}

function showFullRouteLine() {
  if (!state.nav.route || !routeLine) return;
  setRouteCoords(state.nav.route.coords);
}

function styleRouteLine() {
  if (!routeLine || !routeCasing || !routeHalo || !routeShine) return;
  const grow = turnZoom.close ? 1.3 : 1;
  const style = state.nav.active
    ? {
      halo: { color: "#ffffff", weight: 21 * grow, opacity: 0.95 },
      casing: { color: "#0b6b34", weight: 17 * grow, opacity: 1 },
      line: { color: "#1fbf5a", weight: 12 * grow, opacity: 1 },
      shine: { color: "#8ef0ad", weight: 3 * grow, opacity: 0.55 },
    }
    : {
      halo: { color: "#ffffff", weight: 14, opacity: 0.95 },
      casing: { color: "#0b4fb3", weight: 11, opacity: 1 },
      line: { color: "#2f8cff", weight: 7, opacity: 1 },
      shine: { color: "#b9dcff", weight: 2, opacity: 0.5 },
    };
  routeHalo.setStyle(style.halo);
  routeCasing.setStyle(style.casing);
  routeLine.setStyle(style.line);
  routeShine.setStyle(style.shine);
}

function ensureRouteLine(route) {
  if (!route?.coords?.length) return;
  if (!routeLine || !routeCasing || !routeHalo || !routeShine) {
    drawRoute(route);
    return;
  }
  const layers = routeLayers();
  if (layers.some((layer) => !map.hasLayer(layer))) {
    for (const layer of layers) layer.addTo(map).bringToFront();
  }
  if (routeLine.getLatLngs().length < 2) showFullRouteLine();
}

function headingAwareProjection(lat, lng, route, heading, progress) {
  const { coords, cum } = route;
  const scaleX = Math.cos((lat * Math.PI) / 180) * 111320;
  let best = null;
  let bestCost = Infinity;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    const ax = (a[1] - lng) * scaleX;
    const ay = (a[0] - lat) * 110540;
    const dx = (b[1] - a[1]) * scaleX;
    const dy = (b[0] - a[0]) * 110540;
    const len2 = dx * dx + dy * dy;
    if (!len2) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    if (distance > bestCost) continue;
    const along = cum[i] + t * (cum[i + 1] - cum[i]);
    const bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    const turn = Math.abs(((bearing - heading + 540) % 360) - 180);
    let cost = distance + (turn / 180) * 30;
    if (progress && progress.route === route) {
      const gap = along - progress.along;
      if (gap < -40 || gap > 300) cost += 25;
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = { distance, along };
    }
  }
  return best;
}

function navProjection(lat, lng, route) {
  const gps = state.gps;
  const progress = state.nav.progress;
  if (gps && !state.sim.active && state.settings.mode !== "foot" && gps.speed > 3 && Number.isFinite(gps.heading)) {
    const matched = headingAwareProjection(lat, lng, route, gps.heading, progress);
    if (matched && matched.distance <= 40) {
      state.nav.progress = { route, along: matched.along };
      return matched;
    }
  }
  const best = nearestOnRoute(lat, lng, route.coords, route.cum);
  if (progress && progress.route === route && Math.abs(best.along - progress.along) > 80) {
    const local = nearestOnRoute(lat, lng, route.coords, route.cum, progress.along - 60, progress.along + 250);
    if (local.distance < 40 && local.distance <= best.distance + 12) {
      progress.along = local.along;
      return local;
    }
  }
  state.nav.progress = { route, along: best.along };
  return best;
}

function drawRoute(route) {
  clearRouteLine({ keepControls: true });
  const lineOptions = { pane: "routePane", lineCap: "round", lineJoin: "round", smoothFactor: 0.8, interactive: false };
  const layer = (className) => L.polyline(route.coords, { ...lineOptions, className }).addTo(map);
  routeHalo = layer("route-halo");
  routeCasing = layer("route-casing");
  routeLine = layer("route-line");
  routeShine = layer("route-shine");
  styleRouteLine();
  if (userMarker) userMarker.bringToFront();
  showStartMarker();
  showDestinationMarker();
  if (!state.nav.active) {
    const bounds = routeLine.getBounds();
    if (state.destination) bounds.extend([state.destination.lat, state.destination.lng]);
    const origin = routeOrigin();
    if (origin) bounds.extend([origin.lat, origin.lng]);
    map.fitBounds(bounds, { padding: window.innerWidth < 800 ? [48, 48] : [72, 72], maxZoom: 16 });
  } else if (state.settings.mode !== "foot") {
    const guide = state.gps || state.routeStart;
    if (guide) {
      const proj = navProjection(guide.lat, guide.lng, route);
      trimDrivenRoute(route, proj.along);
    }
  }
  showRouteControls(route);
  loadRouteSpeeds(route);
  scheduleStreetSpeeds();
}

function clearRouteControls() {
  for (const marker of routeControlMarkers) marker.remove();
  routeControlMarkers = [];
}

function routeControlHtml(kind) {
  if (kind === "stop") {
    const face = currentLang === "ar" ? "قف" : "STOP";
    return `<span class="route-control route-control-stop" role="img" aria-label="${escapeHtml(t("map.stopSign"))}"><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><polygon points="10,2 22,2 30,10 30,22 22,30 10,30 2,22 2,10" fill="#c62828" stroke="#ffffff" stroke-width="1.8"/><text x="16" y="19.5" text-anchor="middle" font-size="${currentLang === "ar" ? "9" : "7.5"}" font-weight="800" fill="#ffffff">${face}</text></svg></span>`;
  }
  return `<span class="route-control route-control-light" role="img" aria-label="${escapeHtml(t("map.trafficLight"))}"><svg viewBox="0 0 28 36" width="24" height="32" aria-hidden="true"><rect x="7" y="1" width="14" height="27" rx="4" fill="#1a1c16" stroke="#f6f1e6" stroke-width="1.3"/><circle cx="14" cy="7.2" r="3.1" fill="#e24b4b"/><circle cx="14" cy="14.5" r="3.1" fill="#e4c56a"/><circle cx="14" cy="21.8" r="3.1" fill="#8fce8a"/><rect x="12.4" y="28" width="3.2" height="7" rx="1" fill="#35392f"/></svg></span>`;
}

function routeControlIcon(kind) {
  const stop = kind === "stop";
  return L.divIcon({
    className: "route-control-icon",
    html: routeControlHtml(kind),
    iconSize: stop ? [30, 30] : [24, 32],
    iconAnchor: stop ? [15, 15] : [12, 16],
  });
}

function downsampleRoutePoints(route) {
  const total = route.cum[route.cum.length - 1] || 0;
  const spacing = Math.max(15, total / 600);
  const points = [route.coords[0]];
  for (let along = spacing; along < total; along += spacing) {
    const point = pointAlongRoute(route, along);
    points.push([point.lat, point.lng]);
  }
  points.push(route.coords[route.coords.length - 1]);
  return { points, spacing };
}

function routeTouchesPittsburgh(route) {
  return (route.coords || []).some(([lat, lng]) => lat >= 39.72 && lat <= 41.18 && lng >= -80.55 && lng <= -79.08);
}

function routeControlBounds(route) {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const [lat, lng] of route.coords || []) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  const pad = 0.003;
  return {
    south: Math.max(39.68, south - pad),
    north: Math.min(41.22, north + pad),
    west: Math.max(-80.62, west - pad),
    east: Math.min(-78.98, east + pad),
  };
}

function routeGrid(route) {
  if (route.grid) return route.grid;
  const cell = 0.001;
  const grid = new Map();
  for (let i = 0; i < route.coords.length - 1; i += 1) {
    const [lat, lng] = route.coords[i];
    const next = route.coords[i + 1];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(next[0] - lat), Math.abs(next[1] - lng)) / (cell / 2)));
    for (let s = 0; s <= steps; s += 1) {
      const x = Math.floor((lat + ((next[0] - lat) * s) / steps) / cell);
      const y = Math.floor((lng + ((next[1] - lng) * s) / steps) / cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const key = `${x + dx}:${y + dy}`;
          const span = grid.get(key);
          if (span) span[1] = route.cum[i + 1];
          else grid.set(key, [route.cum[i], route.cum[i + 1]]);
        }
      }
    }
  }
  route.grid = grid;
  return grid;
}

function locateControl(route, kind, lat, lng, extra = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const span = routeGrid(route).get(`${Math.floor(lat / 0.001)}:${Math.floor(lng / 0.001)}`);
  if (!span) return null;
  const proj = nearestOnRoute(lat, lng, route.coords, route.cum, span[0], span[1]);
  if (proj.distance > 20) return null;
  return { kind, lat, lng, along: proj.along, offset: proj.distance, ...extra };
}

async function fetchPittsburghRouteControls(route) {
  const box = routeControlBounds(route);
  const params = new URLSearchParams({
    south: String(box.south),
    west: String(box.west),
    north: String(box.north),
    east: String(box.east),
  });
  const data = await fetchJsonWithTimeout(`/api/pittsburgh-controls?${params}`, { timeout: 15000 });
  const controls = [];
  for (const [kind, list] of [["signal", data.signals], ["stop", data.stops]]) {
    for (const point of list || []) {
      const item = locateControl(route, kind, point.lat, point.lng);
      if (item) controls.push(item);
    }
  }
  return controls;
}

async function fetchOsmRouteControls(route) {
  const { points, spacing } = downsampleRoutePoints(route);
  if (points.length < 2) return [];
  const radius = Math.ceil(Math.min(60, spacing / 2 + 12));
  const line = points.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(",");
  const query = `[out:json][timeout:20];
(
  node(around:${radius},${line})[highway=traffic_signals];
  node(around:${radius},${line})[highway=stop];
);
out body;`;
  let data = null;
  for (const endpoint of ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
      });
      if (!response.ok) throw new Error("route controls failed");
      data = await response.json();
      break;
    } catch {
      data = null;
    }
  }
  const controls = [];
  for (const node of data?.elements || []) {
    const tags = node.tags || {};
    const kind = tags.highway === "stop" ? "stop" : tags.highway === "traffic_signals" ? "signal" : "";
    if (!kind) continue;
    const direction = tags.direction || tags["traffic_signals:direction"] || "";
    const item = locateControl(route, kind, node.lat, node.lon, {
      osm: true,
      directional: tags.stop !== "all" && /^(forward|backward)$/.test(direction),
    });
    if (item) controls.push(item);
  }
  return controls;
}

const ROAD_RANK = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, service_other: 7 };

function routeJunctions(edges) {
  const junctions = [];
  for (let i = 0; i < edges.length - 1; i += 1) {
    const edge = edges[i];
    if (!edge.crossing.length) continue;
    junctions.push({
      along: edge.to,
      rank: ROAD_RANK[edge.roadClass] ?? 5,
      crossRank: Math.min(...edge.crossing.map((cls) => ROAD_RANK[cls] ?? 7)),
      impact: edge.impact,
      use: edge.use,
      grade: edge.grade,
    });
  }
  return junctions;
}

function nearestJunction(junctions, along, reach) {
  let best = null;
  for (const junction of junctions) {
    const gap = Math.abs(junction.along - along);
    if (gap <= reach && (!best || gap < Math.abs(best.along - along))) best = junction;
  }
  return best;
}

function junctionAhead(junctions, along, reach) {
  return junctions.find((junction) => junction.along >= along - 1 && junction.along - along <= reach) || null;
}

function junctionBehind(junctions, along, reach) {
  for (let i = junctions.length - 1; i >= 0; i -= 1) {
    const gap = along - junctions[i].along;
    if (gap > 1 && gap <= reach) return junctions[i];
  }
  return null;
}

// Returns the position along the route where this control applies to the driver, or null.
function controlPosition(route, item, edges, junctions) {
  const total = route.cum[route.cum.length - 1] || 0;
  const { along, offset } = item;
  if (along < 3 || along > total - 3) return null;
  if (!edges) {
    if (item.kind === "signal") return offset <= (state.settings.mode === "foot" ? 18 : 12) ? along : null;
    return offset <= 2 ? along : null;
  }
  const edge = edges.find((entry) => along <= entry.to) || edges[edges.length - 1];
  if (edge.roadClass === "motorway") return null;

  if (item.kind === "signal") {
    if (offset > 14) return null;
    const junction = nearestJunction(junctions, along, 30);
    if (edge.grade || edge.use === "ramp") return junction && offset <= 6 && Math.abs(junction.along - along) <= 12 ? junction.along : null;
    if (junction) return Math.abs(junction.along - along) <= 12 ? junction.along : along;
    return offset <= 4 && !item.osm ? along : null;
  }

  if (edge.grade || edge.use === "turn_channel") return null;
  const onCenter = offset <= 2.5;
  const ahead = junctionAhead(junctions, along, 30);
  const behind = junctionBehind(junctions, along, 30);
  if (onCenter) {
    const at = nearestJunction(junctions, along, 3);
    if (at) return at.rank >= 4 || at.impact >= 3 ? at.along : null;
    if (!ahead) return null;
    if (behind && along - behind.along < ahead.along - along) return null;
    return along;
  }
  if (offset > 12) return null;
  const junction = nearestJunction(junctions, along, 22);
  if (!junction) return null;
  const yields = junction.crossRank < junction.rank || (junction.rank >= 5 && junction.crossRank <= junction.rank) || junction.impact >= 3;
  if (!yields || (junction.rank <= 2 && junction.crossRank >= junction.rank)) return null;
  const lead = junction.along - along;
  if (lead < -6) return null;
  if (lead > 4) {
    const point = pointAlongRoute(route, along);
    const side = (bearingDegrees(point.lat, point.lng, item.lat, item.lng) - point.heading + 360) % 360;
    if (side > 180) return null;
  }
  return junction.along;
}

function selectRouteControls(route, candidates, edges) {
  const junctions = edges ? routeJunctions(edges) : [];
  const signals = [];
  const stops = [];
  if (edges) {
    for (let i = 0; i < edges.length; i += 1) {
      const edge = edges[i];
      if (edge.nodeSignal && i < edges.length - 1) signals.push({ kind: "signal", along: edge.to, rank: 0 });
      else if (edge.edgeSignal) signals.push({ kind: "signal", along: Math.max(edge.from, edge.to - 8), rank: 0 });
    }
  } else {
    for (const step of route.steps || []) {
      if (step.trafficSignal) signals.push({ kind: "signal", along: step.along || 0, rank: 0 });
    }
  }
  const traced = signals.slice();
  for (const item of candidates) {
    if (item.kind === "signal" && traced.some((signal) => Math.abs(signal.along - item.along) < 50)) continue;
    const along = controlPosition(route, item, edges, junctions);
    if (along == null) continue;
    (item.kind === "signal" ? signals : stops).push({ kind: item.kind, along, rank: 1 + item.offset });
  }
  const dedupe = (list, gap) => {
    const kept = [];
    for (const item of list.sort((a, b) => a.rank - b.rank || a.along - b.along)) {
      if (!kept.some((other) => Math.abs(other.along - item.along) < gap)) kept.push(item);
    }
    return kept;
  };
  const lights = dedupe(signals, 50);
  const signs = dedupe(stops, 35).filter((stop) => !lights.some((light) => Math.abs(light.along - stop.along) < 35));
  return [...lights, ...signs].sort((a, b) => a.along - b.along).map(({ kind, along }) => {
    const point = pointAlongRoute(route, along);
    return { kind, along, lat: point.lat, lng: point.lng };
  });
}

function mapTouchesPittsburgh() {
  const bounds = map.getBounds();
  return bounds.getNorth() >= 39.72 && bounds.getSouth() <= 41.18 && bounds.getEast() >= -80.55 && bounds.getWest() <= -79.08;
}

function drawRouteControls(route) {
  clearRouteControls();
  if (!routeLine || !route?.controls) return;
  const zoom = map.getZoom();
  const bounds = map.getBounds().pad(0.5);
  const spacing = zoom < 16 ? 34 : 0;
  const occupied = new Set();
  for (const control of route.controls) {
    if (spacing) {
      const point = map.project([control.lat, control.lng], zoom);
      const slot = `${Math.floor(point.x / spacing)}:${Math.floor(point.y / spacing)}`;
      if (occupied.has(slot)) continue;
      occupied.add(slot);
    }
    if (!bounds.contains([control.lat, control.lng])) continue;
    const marker = L.marker([control.lat, control.lng], {
      icon: routeControlIcon(control.kind),
      interactive: false,
      keyboard: false,
      zIndexOffset: 650,
    }).addTo(map);
    marker.getElement()?.classList.add(zoom < 16 ? "route-overview-control" : "route-focus-control");
    marker.controlAlong = control.along;
    marker.controlKind = control.kind;
    routeControlMarkers.push(marker);
  }
  syncRouteControlVisibility();
}

function syncRouteControlVisibility() {
  const route = state.nav.route;
  if (!routeControlMarkers.length) return;
  let along = -Infinity;
  if (state.nav.active && route) {
    const guide = state.gps || state.routeStart;
    if (guide) along = navProjection(guide.lat, guide.lng, route).along;
  }
  for (const marker of routeControlMarkers) {
    const passed = state.nav.active && marker.controlAlong < along - 8;
    marker.setOpacity(passed ? 0 : 1);
  }
}

function showRouteControls(route) {
  if (!route) return;
  if (route.controls) drawRouteControls(route);
  if (route.controlsLoading) return;
  route.controlsLoading = true;
  const driving = state.settings.mode !== "foot" && state.settings.provider !== "mock";
  const edgesReady = driving ? loadRouteEdges(route).catch(() => null) : Promise.resolve(null);
  const publish = (candidates, edges) => {
    route.controls = selectRouteControls(route, candidates, edges);
    if (routeLine && state.nav.route === route) drawRouteControls(route);
  };
  (async () => {
    let local = null;
    if (routeTouchesPittsburgh(route)) {
      const [edges, found] = await Promise.all([edgesReady, fetchPittsburghRouteControls(route).catch(() => null)]);
      local = found;
      publish(local || [], edges);
      const inside = route.coords.every(([lat, lng]) => lat >= 39.72 && lat <= 41.18 && lng >= -80.55 && lng <= -79.08);
      if (local && inside) return;
    } else {
      const edges = await edgesReady;
      if (edges) publish([], edges);
    }
    const [edges, osm] = await Promise.all([edgesReady, fetchOsmRouteControls(route).catch(() => [])]);
    publish([...(local || []), ...osm], edges);
  })().catch(() => {
    if (!route.controls) publish([], null);
  });
}

function clearVisibleAddresses() {
  for (const marker of visibleAddressMarkers) marker.remove();
  visibleAddressMarkers = [];
}

async function refreshVisibleAddresses() {
  if (!mapTouchesPittsburgh() || map.getZoom() < 16) {
    clearVisibleAddresses();
    return;
  }
  const bounds = map.getBounds();
  const requestId = visibleAddressRequest + 1;
  visibleAddressRequest = requestId;
  const params = new URLSearchParams({
    south: String(bounds.getSouth()),
    west: String(bounds.getWest()),
    north: String(bounds.getNorth()),
    east: String(bounds.getEast()),
  });
  try {
    const response = await fetch(`/api/pittsburgh-addresses?${params}`);
    if (!response.ok) throw new Error("visible addresses failed");
    const data = await response.json();
    if (requestId !== visibleAddressRequest) return;
    clearVisibleAddresses();
    for (const item of data.results || []) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
      const marker = L.marker([item.lat, item.lng], {
        icon: L.divIcon({
          className: "address-dot-icon",
          html: `<span class="address-dot" title="${escapeHtml(item.address || "")}"></span>`,
          iconSize: [8, 8],
          iconAnchor: [4, 4],
        }),
        pane: "addressPane",
        interactive: false,
        keyboard: false,
        zIndexOffset: 420,
      }).addTo(map);
      visibleAddressMarkers.push(marker);
    }
    window.pittsburghVisibleAddressCount = visibleAddressMarkers.length;
  } catch {
    if (requestId === visibleAddressRequest) clearVisibleAddresses();
  }
}

function avoidStreetKey(name) {
  return streetKey(name);
}

function normalizeClosure(raw) {
  const points = Array.isArray(raw?.points)
    ? raw.points
      .map((point) => ({ lat: Number(point.lat), lng: Number(point.lng) }))
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
    : [];
  if (!points.length) return null;
  const polygon = Array.isArray(raw?.polygon) && raw.polygon.length >= 4
    ? raw.polygon
    : bufferClosure(points);
  return {
    id: String(raw.id || `closure-${Date.now()}-${Math.random().toString(16).slice(2)}`),
    name: String(raw.name || "").trim() || t("avoid.segment"),
    points,
    polygon,
    street: Boolean(raw.street),
  };
}

function closureLine(points) {
  const coords = points.map((point) => [point.lat, point.lng]);
  return { coords, cum: cumulativeDistances(coords) };
}

function sliceLine(line, from, to) {
  const a = pointAlongRoute(line, from);
  const b = pointAlongRoute(line, to);
  const points = [{ lat: a.lat, lng: a.lng }];
  for (let i = 0; i < line.coords.length; i += 1) {
    if (line.cum[i] > from + 1 && line.cum[i] < to - 1) points.push({ lat: line.coords[i][0], lng: line.coords[i][1] });
  }
  points.push({ lat: b.lat, lng: b.lng });
  return points;
}

// The inner part of a closure, so cross streets at either end stay open.
function closureCore(points) {
  const line = closureLine(points);
  const total = line.cum[line.cum.length - 1];
  const trim = Math.min(15, total * 0.2);
  return sliceLine(line, trim, total - trim);
}

function bufferClosure(points, width = 24) {
  if (!points.length) return [];
  if (points.length === 1) {
    const point = points[0];
    const dLat = width / 110540;
    const dLng = width / (111320 * Math.cos((point.lat * Math.PI) / 180));
    return [
      [point.lng - dLng, point.lat - dLat],
      [point.lng + dLng, point.lat - dLat],
      [point.lng + dLng, point.lat + dLat],
      [point.lng - dLng, point.lat + dLat],
      [point.lng - dLng, point.lat - dLat],
    ];
  }
  const left = [];
  const right = [];
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const scaleX = Math.cos((points[i].lat * Math.PI) / 180) * 111320;
    const dx = (next.lng - prev.lng) * scaleX;
    const dy = (next.lat - prev.lat) * 110540;
    const length = Math.hypot(dx, dy) || 1;
    const east = (-dy / length) * width;
    const north = (dx / length) * width;
    left.push([
      points[i].lng + east / scaleX,
      points[i].lat + north / 110540,
    ]);
    right.push([
      points[i].lng - east / scaleX,
      points[i].lat - north / 110540,
    ]);
  }
  const ring = [...left, ...right.reverse()];
  ring.push(ring[0]);
  return ring;
}

function renderAvoidList() {
  renderClosureItems(closureUi.list);
}

function renderClosureItems(list) {
  list.replaceChildren();
  for (const closure of state.settings.closures) {
    const item = document.createElement("li");
    item.className = "avoid-item";
    const name = document.createElement("span");
    name.textContent = closure.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-btn";
    remove.textContent = t("avoid.remove");
    remove.addEventListener("click", () => removeClosure(closure.id));
    item.append(name, remove);
    list.append(item);
  }
}

function drawClosures() {
  if (closureLayer) {
    closureLayer.remove();
    closureLayer = null;
  }
  closureLayer = L.layerGroup().addTo(map);
  for (const closure of state.settings.closures) {
    const latlngs = closure.points.map((point) => [point.lat, point.lng]);
    if (latlngs.length === 1) {
      L.circle(latlngs[0], {
        radius: 24,
        color: "#e08b7a",
        weight: 3,
        fillColor: "#e08b7a",
        fillOpacity: 0.28,
        interactive: false,
      }).addTo(closureLayer);
    } else {
      L.polyline(latlngs, { pane: "closurePane", color: "#ffffff", weight: 12, opacity: 0.95, interactive: false }).addTo(closureLayer);
      L.polyline(latlngs, {
        pane: "closurePane",
        color: "#d32f2f",
        weight: 8,
        opacity: 1,
        dashArray: "10 10",
        lineCap: "butt",
        interactive: false,
        className: "closure-line",
      }).addTo(closureLayer);
    }
  }
}

function closureDraftLine() {
  const points = [];
  for (const leg of closureUi.legs) points.push(...(points.length ? leg.points.slice(1) : leg.points));
  return points;
}

function closureLength(points) {
  if (points.length < 2) return 0;
  const { cum } = closureLine(points);
  return cum[cum.length - 1];
}

function drawClosureDraft() {
  if (closureDraftLayer) {
    closureDraftLayer.remove();
    closureDraftLayer = null;
  }
  if (!closureDraft.length) return;
  closureDraftLayer = L.layerGroup().addTo(map);
  const line = closureDraftLine().map((point) => [point.lat, point.lng]);
  if (line.length > 1) {
    L.polyline(line, { pane: "closurePane", color: "#ffffff", weight: 13, opacity: 0.95, interactive: false }).addTo(closureDraftLayer);
    L.polyline(line, { pane: "closurePane", color: "#e53935", weight: 9, opacity: 1, interactive: false }).addTo(closureDraftLayer);
  }
  closureDraft.forEach((point, index) => {
    L.marker([point.lat, point.lng], {
      icon: L.divIcon({ className: "closure-point-icon", html: `<span class="closure-point">${index + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 1200,
    }).addTo(closureDraftLayer);
  });
}

function showClosureToast(text) {
  clearTimeout(closureUi.toastTimer);
  closureUi.toast.textContent = text;
  closureUi.toast.hidden = false;
  closureUi.toastTimer = setTimeout(() => { closureUi.toast.hidden = true; }, 5000);
}

function syncClosureUi() {
  const on = Boolean(state.closing);
  els.avoidDrawActions.hidden = !on;
  closureUi.open.hidden = on;
  document.getElementById("map").classList.toggle("map-crosshair", on || Boolean(state.armed));
  if (document.body.classList.contains("closing-street") !== on) {
    document.body.classList.toggle("closing-street", on);
    if (on) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    map.invalidateSize({ animate: false });
  }
  if (!on) return;
  const tracing = closureUi.legs.some((leg) => leg.pending);
  const count = closureDraft.length;
  closureUi.status.textContent = tracing ? t("avoid.tracing")
    : count === 0 ? t("avoid.tap")
    : count === 1 ? t("avoid.tapEnd")
    : t("avoid.tapMore", { distance: formatDistance(closureLength(closureDraftLine())) });
  els.avoidFinish.disabled = count < 2 || closureUi.busy;
  closureUi.undo.disabled = count === 0 || closureUi.busy;
  closureUi.ahead.hidden = !state.nav.active || count > 0 || !state.nav.route;
}

function startClosureMark(label = "") {
  state.closing = true;
  state.armed = false;
  syncArmUi();
  closureDraft = [];
  closureUi.legs = [];
  closureUi.busy = false;
  closureUi.toast.hidden = true;
  closureLabel = String(label || "").trim();
  map.closePopup();
  document.activeElement?.blur?.();
  if (state.nav.active) {
    setFollow(false);
    resetMapHeading();
  }
  drawClosureDraft();
  syncClosureUi();
  if (state.nav.active) frameClosureAhead();
}

function frameClosureAhead() {
  const route = state.nav.route;
  if (!route?.coords?.length) return;
  const guide = state.gps || routeOrigin();
  const total = route.cum[route.cum.length - 1];
  const from = guide ? nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum).along : 0;
  const reach = state.settings.mode === "foot" ? 250 : 600;
  const points = sliceLine(route, from, Math.min(total, from + reach)).map((point) => [point.lat, point.lng]);
  const bar = els.avoidDrawActions.offsetHeight + 60;
  map.fitBounds(L.latLngBounds(points), {
    paddingTopLeft: [50, 60],
    paddingBottomRight: [50, bar],
    maxZoom: 17,
    animate: false,
  });
}

function cancelClosureMark() {
  const was = state.closing;
  state.closing = false;
  closureDraft = [];
  closureUi.legs = [];
  closureUi.busy = false;
  closureLabel = "";
  drawClosureDraft();
  syncClosureUi();
  if (was && state.nav.active) resumeFollow();
}

function closureReach() {
  const lat = map.getCenter().lat;
  const metersPerPixel = (40075016 * Math.cos((lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
  return clamp(metersPerPixel * 22, 12, 60);
}

function snapClosurePoint(lat, lng) {
  const route = state.nav.route;
  if (!route?.coords?.length) return { lat, lng };
  const hit = nearestOnRoute(lat, lng, route.coords, route.cum);
  if (hit.distance > closureReach()) return { lat, lng };
  const point = pointAlongRoute(route, hit.along);
  return { lat: point.lat, lng: point.lng, route, along: hit.along };
}

async function streetBetween(a, b, costing) {
  const response = await fetch("https://valhalla1.openstreetmap.de/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }],
      costing,
      directions_options: { units: "kilometers" },
    }),
    signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
  });
  const data = await response.json();
  const leg = data.trip?.legs?.[0];
  if (!leg?.shape) return null;
  const points = decodePolyline(leg.shape, 6).map(([lat, lng]) => ({ lat, lng }));
  if (points.length < 2) return null;
  const named = (leg.maneuvers || []).filter((m) => m.street_names?.length).sort((x, y) => y.length - x.length)[0];
  return { points, length: closureLength(points), name: named?.street_names[0] || "" };
}

async function traceClosureLeg(a, b) {
  const straight = distanceMeters(a.lat, a.lng, b.lat, b.lng);
  const limit = straight * 1.8 + 40;
  const costing = state.settings.mode === "foot" ? "pedestrian" : "auto";
  let best = await streetBetween(a, b, costing).catch(() => null);
  if ((!best || best.length > straight * 1.3 + 20) && costing === "auto") {
    const back = await streetBetween(b, a, costing).catch(() => null);
    if (back && (!best || back.length < best.length)) best = { ...back, points: back.points.reverse() };
  }
  if (!best || best.length > limit) return null;
  const first = best.points[0];
  const last = best.points[best.points.length - 1];
  if (distanceMeters(a.lat, a.lng, first.lat, first.lng) > 80 || distanceMeters(b.lat, b.lng, last.lat, last.lng) > 80) return null;
  return best;
}

function addClosureLeg(a, b) {
  const leg = { points: [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }], name: "", pending: null };
  closureUi.legs.push(leg);
  const straight = distanceMeters(a.lat, a.lng, b.lat, b.lng);
  if (a.route && a.route === b.route && Math.abs(b.along - a.along) < straight * 2.5 + 60) {
    leg.points = sliceLine(a.route, Math.min(a.along, b.along), Math.max(a.along, b.along));
    if (b.along < a.along) leg.points.reverse();
    const mid = (a.along + b.along) / 2;
    const step = [...a.route.steps].reverse().find((item) => item.along <= mid);
    leg.name = step?.streetNames?.[0] || "";
    return;
  }
  if (state.settings.provider === "mock") return;
  leg.pending = traceClosureLeg(a, b).then((found) => {
    leg.pending = null;
    if (!closureUi.legs.includes(leg)) return;
    if (found) {
      leg.points = found.points;
      leg.name = found.name;
      Object.assign(a, found.points[0]);
      Object.assign(b, found.points[found.points.length - 1]);
      for (const other of closureUi.legs) {
        if (other.pending) {
          const index = closureUi.legs.indexOf(other);
          const [p, q] = [closureDraft[index], closureDraft[index + 1]];
          other.points = [{ lat: p.lat, lng: p.lng }, { lat: q.lat, lng: q.lng }];
        }
      }
    }
    drawClosureDraft();
    syncClosureUi();
  });
}

function addClosurePoint(latlng) {
  if (closureUi.busy) return;
  const point = snapClosurePoint(latlng.lat, latlng.lng);
  const prev = closureDraft[closureDraft.length - 1];
  if (prev && distanceMeters(prev.lat, prev.lng, point.lat, point.lng) < 8) return;
  closureDraft.push(point);
  if (prev) addClosureLeg(prev, point);
  drawClosureDraft();
  syncClosureUi();
}

function undoClosurePoint() {
  closureDraft.pop();
  closureUi.legs.pop();
  drawClosureDraft();
  syncClosureUi();
}

async function finishClosureMark() {
  if (closureDraft.length < 2 || closureUi.busy) return;
  const legs = closureUi.legs;
  closureUi.busy = true;
  syncClosureUi();
  await Promise.all(legs.map((leg) => leg.pending));
  if (!state.closing || legs !== closureUi.legs) return;
  const points = closureDraftLine();
  const longest = [...legs].filter((leg) => leg.name).sort((x, y) => closureLength(y.points) - closureLength(x.points))[0];
  saveClosure(points, closureLabel || longest?.name || "");
}

async function saveClosure(points, label) {
  const length = closureLength(points);
  const name = `${label ? t("avoid.namedSegment", { name: label }) : t("avoid.segment")} · ${formatDistance(length)}`;
  const closure = normalizeClosure({
    id: `closure-${Date.now()}`,
    name,
    points,
    polygon: bufferClosure(closureCore(points), 8),
    street: true,
  });
  state.settings.closures.push(closure);
  persist();
  cancelClosureMark();
  renderAvoidList();
  drawClosures();
  const reroutes = Boolean(state.destination && routeOrigin());
  const message = t(reroutes ? "avoid.closedAdded" : "avoid.added", { name: closure.name });
  setSearchStatus(message);
  showClosureToast(message);
  const ok = await recalculateForAvoid();
  if (reroutes && ok === false && !state.nav.rerouting) {
    if (state.nav.active) {
      state.settings.closures = state.settings.closures.filter((entry) => entry.id !== closure.id);
      persist();
      renderAvoidList();
      drawClosures();
      state.nav.phase = "DRIVING";
      updateNavigation();
    }
    showClosureToast(t("avoid.blocked"));
  }
}

function removeClosure(id) {
  const closure = state.settings.closures.find((entry) => entry.id === id);
  state.settings.closures = state.settings.closures.filter((entry) => entry.id !== id);
  persist();
  renderAvoidList();
  drawClosures();
  setSearchStatus(t("avoid.removed", { name: closure?.name || t("avoid.segment") }));
  recalculateForAvoid();
}

function closurePolygons() {
  return state.settings.closures.map((closure) => closure.polygon).filter((ring) => ring?.length >= 4);
}

function pointHitsClosure(lat, lng, closure) {
  if (closure.street) {
    const hit = closestPointOnLine(lat, lng, closureCore(closure.points));
    return Boolean(hit && hit.distance < 6);
  }
  return closure.points.some((point, index) => {
    if (index === 0) return distanceMeters(lat, lng, point.lat, point.lng) < 22;
    const prev = closure.points[index - 1];
    const hit = closestPointOnSegment(lat, lng, prev, point);
    return distanceMeters(lat, lng, hit.lat, hit.lng) < 22;
  }) || (closure.points.length === 1 && distanceMeters(lat, lng, closure.points[0].lat, closure.points[0].lng) < 28);
}

function routeHitsClosure(route) {
  return state.settings.closures.some((closure) => {
    if (!closure.street) return route.coords.some(([lat, lng]) => pointHitsClosure(lat, lng, closure));
    const line = closureLine(closureCore(closure.points));
    const total = line.cum[line.cum.length - 1];
    let hits = 0;
    for (const share of [0.25, 0.5, 0.75]) {
      const point = pointAlongRoute(line, total * share);
      const near = nearestOnRoute(point.lat, point.lng, route.coords, route.cum);
      if (near.distance > 6) continue;
      const turn = Math.abs(angleDelta(point.heading, pointAlongRoute(route, near.along).heading)) % 180;
      if (turn < 35 || turn > 145) hits += 1;
    }
    return hits >= 2;
  });
}

function routeStretchAhead(meters = 150) {
  const route = state.nav.route || lastAvoidRoute;
  const guide = state.gps || routeOrigin();
  if (!route?.coords?.length || !guide) return null;
  const proj = nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum);
  const total = route.cum[route.cum.length - 1];
  const from = Math.min(total, proj.along + 40);
  const to = Math.min(total - 30, from + meters);
  return to - from >= 15 ? sliceLine(route, from, to) : null;
}

function routeAnchor() {
  return routeOrigin() || state.gps || state.destination || null;
}

function sampleStreetPoints(line, spacing = 55, limit = 24) {
  if (!line.length) return [];
  const points = [{ lat: line[0].lat, lng: line[0].lng }];
  let since = 0;
  for (let i = 1; i < line.length; i += 1) {
    const prev = line[i - 1];
    const next = line[i];
    const segment = distanceMeters(prev.lat, prev.lng, next.lat, next.lng);
    if (!segment) continue;
    let traveled = spacing - since;
    while (traveled <= segment && points.length < limit) {
      const t = traveled / segment;
      points.push({
        lat: prev.lat + (next.lat - prev.lat) * t,
        lng: prev.lng + (next.lng - prev.lng) * t,
      });
      traveled += spacing;
    }
    since = (since + segment) % spacing;
  }
  const last = line[line.length - 1];
  if (points.length < limit) points.push({ lat: last.lat, lng: last.lng });
  return points;
}

function escapeOverpassRegex(value) {
  return String(value).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function distanceToRoute(point, route, origin, destination) {
  if (route?.coords?.length) {
    let best = Infinity;
    const step = Math.max(1, Math.floor(route.coords.length / 80));
    for (let i = 0; i < route.coords.length; i += step) {
      const [lat, lng] = route.coords[i];
      best = Math.min(best, distanceMeters(point.lat, point.lng, lat, lng));
    }
    return best;
  }
  if (!origin || !destination) return Infinity;
  return Math.min(
    distanceMeters(point.lat, point.lng, origin.lat, origin.lng),
    distanceMeters(point.lat, point.lng, destination.lat, destination.lng),
    distanceMeters(point.lat, point.lng, (origin.lat + destination.lat) / 2, (origin.lng + destination.lng) / 2),
  );
}

function pointsFromAvoidedRoute(route, streetName) {
  if (!route?.steps?.length) return [];
  const points = [];
  for (const step of route.steps) {
    const named = (step.streetNames || []).some((name) => streetsMatch(name, streetName));
    const mentioned = String(step.instructionEn || "").toLowerCase().includes(String(streetName).toLowerCase());
    if (!named && !mentioned) continue;
    points.push({ lat: step.lat, lng: step.lng });
  }
  return points;
}

async function streetExcludeLocations(street, origin, destination) {
  const mid = {
    lat: (origin.lat + destination.lat) / 2,
    lng: (origin.lng + destination.lng) / 2,
  };
  const span = distanceMeters(origin.lat, origin.lng, destination.lat, destination.lng);
  const radius = Math.round(clamp(span + 900, 1200, 7000));
  const pattern = escapeOverpassRegex(street.name);
  const query = `[out:json][timeout:10];
way(around:${radius},${mid.lat},${mid.lng})[highway][name~"${pattern}",i];
out geom;`;
  const points = pointsFromAvoidedRoute(lastAvoidRoute, street.name);
  try {
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (response.ok) {
      const data = await response.json();
      for (const element of data.elements || []) {
        if (!streetsMatch(element.tags?.name, street.name)) continue;
        const line = lineFromGeometry(element.geometry);
        const sampled = sampleStreetPoints(line, 45, 40);
        const nearRoute = lastAvoidRoute
          ? sampled.filter((point) => distanceToRoute(point, lastAvoidRoute, origin, destination) < 180)
          : sampled.filter((point) => distanceToRoute(point, null, origin, destination) < 700);
        points.push(...(nearRoute.length ? nearRoute : sampled.slice(0, 4)));
      }
    }
  } catch {
    // Fall back to the picked street coordinate below.
  }
  if (!points.length && Number.isFinite(street.lat) && Number.isFinite(street.lng)) {
    points.push({ lat: street.lat, lng: street.lng });
  }
  const unique = [];
  for (const point of points) {
    if (distanceMeters(point.lat, point.lng, origin.lat, origin.lng) < 90) continue;
    if (unique.some((kept) => distanceMeters(kept.lat, kept.lng, point.lat, point.lng) < 35)) continue;
    unique.push(point);
  }
  unique.sort((a, b) => distanceToRoute(a, lastAvoidRoute, origin, destination) - distanceToRoute(b, lastAvoidRoute, origin, destination));
  return unique.slice(0, 24).map((point) => ({
    lat: point.lat,
    lon: point.lng,
    street: street.name,
    street_radius: 70,
  }));
}

async function buildExcludeLocations(origin, destination) {
  const locations = [];
  for (const street of state.settings.avoidStreets) {
    locations.push(...await streetExcludeLocations(street, origin, destination));
    if (locations.length >= 70) break;
  }
  return locations.slice(0, 70);
}

function routeUsesAvoidedStreet(route) {
  return routeHitsClosure(route);
}

function recalculateForAvoid() {
  if (state.nav.route) lastAvoidRoute = state.nav.route;
  if (!state.nav.active) {
    state.nav.route = null;
    clearRouteLine();
  }
  if (state.nav.active && state.gps) state.nav.rerouteFromGps = true;
  if (state.destination && routeOrigin()) return fetchRoute({ previewOnly: !state.nav.active });
  renderDestinationCard();
  return null;
}

function currentRouteStreet() {
  const route = state.nav.route?.steps?.length ? state.nav.route : lastAvoidRoute;
  if (!route?.steps?.length) return "";
  const guide = state.gps || state.routeStart;
  if (!guide) return "";
  const proj = nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum);
  let current = route.steps[0];
  for (const step of route.steps) {
    if (step.along <= proj.along + 8) current = step;
    else break;
  }
  return (current.streetNames && current.streetNames[0]) || "";
}

async function lookupCurrentStreet() {
  const point = state.gps || routeOrigin();
  const fromRoute = currentRouteStreet();
  if (fromRoute && point) return { name: fromRoute, lat: point.lat, lng: point.lng };
  if (!point) return null;
  const lang = currentLang === "ar" ? "ar" : "en";
  const params = new URLSearchParams({
    lat: String(point.lat),
    lon: String(point.lng),
    format: "jsonv2",
    addressdetails: "1",
    zoom: "17",
    "accept-language": lang,
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("street lookup failed");
  const data = await response.json();
  const name = data?.address?.road || data?.address?.pedestrian || data?.name || "";
  if (!name) return null;
  return { name, lat: point.lat, lng: point.lng };
}

async function avoidThisStreet() {
  if (!state.nav.active) {
    startClosureMark();
    return;
  }
  const points = routeStretchAhead(150);
  if (!points) {
    closureUi.status.textContent = t("avoid.noCurrent");
    return;
  }
  saveClosure(points, currentRouteStreet());
}

async function fetchRoute({ previewOnly = true } = {}) {
  const origin = routeOrigin();
  if (!state.destination || !origin) {
    renderDestinationCard();
    return false;
  }
  const requestId = state.nav.requestId + 1;
  state.nav.requestId = requestId;
  const previousRoute = state.nav.active ? state.nav.route : null;
  state.nav.rerouting = true;
  if (state.nav.active) state.nav.phase = "RECALCULATING";
  setRouteLoading(true);
  renderDestinationCard();
  const costing = state.settings.mode === "foot" ? "pedestrian" : "auto";
  const originBlocked = state.settings.closures.some((closure) => pointHitsClosure(origin.lat, origin.lng, closure));
  const departure = originBlocked && lastAvoidRoute
    ? lastAvoidRoute.coords.find(([lat, lng]) => !state.settings.closures.some((closure) => pointHitsClosure(lat, lng, closure)))
    : null;
  const routeFrom = departure ? { ...origin, lat: departure[0], lng: departure[1] } : origin;
  try {
    const excludePolygons = closurePolygons();
    if (requestId !== state.nav.requestId) return false;
    const nextRoute = await requestRoutePlan(routeFrom, state.destination, costing, excludePolygons);
    if (requestId !== state.nav.requestId) return false;
    if (!nextRoute?.coords || nextRoute.coords.length < 2) throw new Error("empty route");
    state.nav.route = nextRoute;
    previewGpsOrigin = state.routeStart?.source === "gps" ? { route: nextRoute, lat: origin.lat, lng: origin.lng } : null;
    if (excludePolygons.length && routeUsesAvoidedStreet(state.nav.route)) {
      throw new Error("closed stretch still used");
    }
    if (state.sim.active && state.nav.route) {
      state.sim.offset = 0;
      state.nav.simOffRoute = false;
      const proj = nearestOnRoute(state.gps?.lat || routeFrom.lat, state.gps?.lng || routeFrom.lng, state.nav.route.coords, state.nav.route.cum);
      state.sim.along = proj.along;
    }
    if (state.nav.rerouteFromGps && state.gps) {
      state.routeStart = {
        lat: state.gps.lat,
        lng: state.gps.lng,
        name: t("start.yourLocation"),
        source: "gps",
      };
      els.startSearch.value = t("start.yourLocation");
      fillGpsAddress("start");
    }
    state.nav.routeError = false;
    state.nav.rerouteRetryAt = 0;
    state.nav.spokenKey = "";
    state.nav.spokenSoon = "";
    state.nav.offRouteSince = 0;
    if (state.nav.active) state.nav.phase = "DRIVING";
    speechGuide.reset();
    drawRoute(state.nav.route);
    prefetchTurnStreets(state.nav.route);
    renderDestinationCard();
    if (!previewOnly) updateNavigation();
    return true;
  } catch {
    if (requestId !== state.nav.requestId) return false;
    if (previousRoute && state.nav.active) {
      state.nav.route = previousRoute;
      state.nav.routeError = false;
      state.nav.rerouteRetryAt = Date.now() + 5000;
      state.nav.phase = "OFF_ROUTE";
      ensureRouteLine(previousRoute);
      renderDestinationCard();
      setTimeout(() => {
        if (state.nav.active && state.nav.route === previousRoute && !state.nav.rerouting) updateNavigation();
      }, 5100);
      return false;
    }
    state.nav.route = null;
    state.nav.routeError = true;
    clearRouteLine();
    const failed = state.settings.closures.length ? t("avoid.blocked") : t("route.failed");
    els.destinationMeta.textContent = failed;
    setSearchStatus(failed);
    if (state.nav.active) {
      els.navInstruction.textContent = state.settings.closures.length ? t("avoid.blocked") : t("route.unavailable");
    }
    return false;
  } finally {
    if (requestId === state.nav.requestId) {
      state.nav.rerouting = false;
      setRouteLoading(false);
    }
  }
}

function setRouteLoading(on) {
  if (!els.routeLoading) return;
  els.routeLoading.hidden = !on;
  if (els.routeLoadingText) els.routeLoadingText.textContent = t("route.loading");
}

function nextManeuver(route, along) {
  for (let i = 0; i < route.steps.length; i += 1) {
    const step = route.steps[i];
    if (step.type === "depart" && along < 18) return { step, index: i };
    if (step.type !== "depart" && step.along > along + 8) return { step, index: i };
  }
  const index = route.steps.length - 1;
  return { step: route.steps[index], index };
}

function formatEta(seconds) {
  const when = new Date(Date.now() + Math.max(0, seconds) * 1000);
  return when.toLocaleTimeString(currentLang === "ar" ? "ar" : "en", { hour: "2-digit", minute: "2-digit" });
}

function turnFromText(text) {
  const value = String(text || "").toLowerCase();
  if (/\b(u-turn|uturn)\b/.test(value)) return "uturn";
  if (/\bleft\b/.test(value) || value.includes("يسار")) return "left";
  if (/\bright\b/.test(value) || value.includes("يمين")) return "right";
  if (/\b(arrive|destination)\b/.test(value) || value.includes("وجه")) return "arrive";
  return "straight";
}

function turnFromManeuver(typeCode, instruction) {
  if (typeCode === 10 || typeCode === 9 || typeCode === 11 || typeCode === 18 || typeCode === 20 || typeCode === 23) return "right";
  if (typeCode === 15 || typeCode === 14 || typeCode === 16 || typeCode === 19 || typeCode === 21 || typeCode === 24) return "left";
  if (typeCode === 12 || typeCode === 13) return "uturn";
  if (typeCode >= 4 && typeCode <= 6) return "arrive";
  return turnFromText(instruction);
}

function arrowGlyph(turn) {
  if (turn === "left") return "←";
  if (turn === "right") return "→";
  if (turn === "uturn") return "↩";
  if (turn === "arrive") return "●";
  if (turn === "straight") return "↑";
  return "";
}

function syncVoiceButton() {
  const speaking = state.settings.voice;
  els.muteVoice.hidden = !state.nav.active;
  els.muteVoiceIcon.textContent = speaking ? "🔊" : "🔇";
  els.muteVoice.setAttribute("aria-label", speaking ? t("nav.mute") : t("nav.unmute"));
  els.muteVoice.setAttribute("aria-pressed", speaking ? "false" : "true");
}

function renderNavBanner({ kicker, distance, instruction, thenText, remaining, eta, deviation }) {
  els.navBanner.hidden = state.nav.bannerClosed;
  els.navReopen.hidden = !state.nav.active || !state.nav.bannerClosed;
  els.navKicker.textContent = kicker;
  renderNavPin();
  els.navPhase.textContent = state.nav.phase && state.nav.phase !== "IDLE" ? t(`nav.phase.${state.nav.phase}`) : "";
  els.navDistance.textContent = distance;
  els.navInstruction.textContent = instruction;
  els.navThen.textContent = thenText || "";
  els.navThen.hidden = !thenText;
  els.navRemaining.textContent = remaining || "";
  els.navEta.textContent = eta || "";
  els.navEta.hidden = !eta;
  els.navDeviation.textContent = deviation || "";
  els.navDeviation.hidden = !deviation;
  const countdown = countdownSeconds();
  els.navCountdown.hidden = countdown == null;
  els.navCountdown.textContent = countdown == null ? "" : t("nav.recalcIn", { n: countdown });
  syncVoiceButton();
  const simOn = state.sim.active;
  els.navSimDeviate.hidden = !simOn;
  els.navSimRejoin.hidden = !simOn;
  syncNavControls();
  if (state.nav.active) {
    const height = map.getContainer().clientHeight;
    if (height && height !== map.getSize().y) map.invalidateSize();
  }
}

function navZoom() {
  return 18;
}

function vehiclePosition() {
  const motion = state.settings.mode === "foot" ? walkMotion : carMotion;
  if (motion.lat != null && motion.lng != null) return { lat: motion.lat, lng: motion.lng };
  return state.gps || state.routeStart;
}

function routeHeadingAt(route, along) {
  const total = route.cum[route.cum.length - 1] || 0;
  const ahead = state.settings.mode === "foot" ? 10 : 20;
  const from = Math.max(0, Math.min(along, total - ahead));
  const a = pointAlongRoute(route, from);
  const b = pointAlongRoute(route, Math.min(total, from + ahead));
  if (distanceMeters(a.lat, a.lng, b.lat, b.lng) < 2) return a.heading;
  return bearingDegrees(a.lat, a.lng, b.lat, b.lng);
}

function alignMapWithRoute(lat, lng) {
  const route = state.nav.route;
  if (!state.nav.active || state.closing || !route?.coords || route.coords.length < 2) return;
  const motion = state.settings.mode === "foot" ? walkMotion : carMotion;
  const along = motion.route === route && motion.along != null ? motion.along : nearestOnRoute(lat, lng, route.coords, route.cum).along;
  setMapHeading(routeHeadingAt(route, along));
}

function fitRotatedRoute(route) {
  const first = route.coords[0];
  const last = route.coords[route.coords.length - 1];
  setMapHeading(bearingDegrees(first[0], first[1], last[0], last[1]), true);
  const turned = route.coords.map((coord) => {
    const p = map.project(coord, 0);
    return rotatePoint(p.x, p.y, -mapTurn.heading);
  });
  const box = L.bounds(turned);
  const size = box.getSize();
  const width = Math.max(80, mapTurn.stage.clientWidth - 96);
  const height = Math.max(80, mapTurn.stage.clientHeight - 96);
  const scale = Math.min(width / (size.x || 1e-6), height / (size.y || 1e-6));
  const zoom = clamp(Math.floor(Math.log2(scale)), map.getMinZoom(), 17);
  const mid = box.getCenter();
  map.setView(map.unproject(rotatePoint(mid.x, mid.y, mapTurn.heading), 0), zoom, { animate: false });
}

const TURN_ZOOM_BOOST = 1.25;

function routeTurns(route) {
  if (route.turnPoints) return route.turnPoints;
  const total = route.cum[route.cum.length - 1] || 0;
  route.turnPoints = (route.steps || []).filter((step) => {
    if (step.type === "depart" || step.type === "arrive" || step.turn === "arrive") return false;
    if (["left", "right", "uturn"].includes(step.turn)) return true;
    // Roundabouts, forks and ramps can be described without a direction.
    const a = pointAlongRoute(route, Math.max(0, step.along - 25));
    const m = pointAlongRoute(route, step.along);
    const b = pointAlongRoute(route, Math.min(total, step.along + 25));
    if (distanceMeters(a.lat, a.lng, m.lat, m.lng) < 5 || distanceMeters(m.lat, m.lng, b.lat, b.lng) < 5) return false;
    return Math.abs(angleDelta(bearingDegrees(a.lat, a.lng, m.lat, m.lng), bearingDegrees(m.lat, m.lng, b.lat, b.lng))) > 30;
  }).map((step) => step.along);
  return route.turnPoints;
}

// Paint the upcoming turn white while the map is zoomed in on it.
function clearTurnHighlight() {
  turnZoom.highlight?.remove();
  turnZoom.highlight = null;
}

function drawTurnHighlight(route, along) {
  if (!turnZoom.close || !state.nav.active || !routeLine || !route || !Number.isFinite(along)) {
    clearTurnHighlight();
    return;
  }
  const foot = state.settings.mode === "foot";
  const before = foot ? 10 : 35;
  const after = foot ? 8 : 25;
  const turns = routeTurns(route);
  const index = turns.findIndex((at) => at > along - 3);
  const at = turns[index];
  if (at == null || at - along > turnZoom.lead) {
    clearTurnHighlight();
    return;
  }
  const total = route.cum[route.cum.length - 1];
  const from = Math.max(0, along, at - before, index > 0 ? (turns[index - 1] + at) / 2 : 0);
  const to = Math.min(total, at + after, index < turns.length - 1 ? (at + turns[index + 1]) / 2 : total);
  const coords = sliceLine(route, from, to).map((point) => [point.lat, point.lng]);
  if (!turnZoom.highlight) {
    const options = { pane: "routePane", lineCap: "butt", lineJoin: "round", smoothFactor: 0.5, interactive: false, opacity: 1 };
    turnZoom.highlight = L.featureGroup([
      L.polyline(coords, { ...options, color: "#0b4d26", weight: 17 * 1.3 }),
      L.polyline(coords, { ...options, color: "#ffffff", weight: 12 * 1.3, className: "turn-highlight" }),
    ]).addTo(map);
    turnZoom.highlight.bringToFront();
    return;
  }
  turnZoom.highlight.eachLayer((layer) => layer.setLatLngs(coords));
}

function setTurnFocus(close) {
  if (!close) clearTurnHighlight();
  if (turnZoom.close === close) return;
  turnZoom.close = close;
  styleRouteLine();
}

function planTurnZoom(route, lat, lng) {
  const base = navZoom();
  const foot = state.settings.mode === "foot";
  const motion = foot ? walkMotion : carMotion;
  const along = motion.route === route && motion.along != null ? motion.along : nearestOnRoute(lat, lng, route.coords, route.cum).along;
  const speed = Number(state.gps?.speed) || 0;
  const wanted = foot ? 40 : clamp(speed * 12, 150, 400);
  // Hold the lead distance so slowing down near a turn does not zoom back out.
  turnZoom.lead = turnZoom.close ? Math.max(turnZoom.lead, wanted) : wanted;
  const after = foot ? 8 : 25;
  const turns = routeTurns(route);
  const passed = turns.some((at) => at <= along && along - at < after);
  const next = turns.find((at) => at > along && at - along <= turnZoom.lead);
  if (!passed && next == null) {
    setTurnFocus(false);
    turnZoom.target = base;
    turnZoom.shiftTarget = 0;
    return;
  }
  setTurnFocus(true);
  const gap = passed ? 0 : next - along;
  const height = mapTurn.stage.clientHeight || map.getSize().y;
  // Keep the upcoming turn on screen while closing in on it.
  const room = Math.max(60, height * 0.62);
  const metersAtZero = (40075016 * Math.cos((lat * Math.PI) / 180)) / 256;
  const fit = Math.log2((metersAtZero * room) / Math.max(10, gap + (foot ? 6 : 15)));
  turnZoom.target = clamp(fit, base + 0.4, base + TURN_ZOOM_BOOST);
  turnZoom.shiftTarget = passed ? 0.1 : 0.22;
}

function turnZoomCenter() {
  const [lat, lng] = turnZoom.center;
  if (turnZoom.shift < 0.001 || !mapTurn.on) return L.latLng(lat, lng);
  const metersPerPixel = (40075016 * Math.cos((lat * Math.PI) / 180)) / 2 ** (turnZoom.zoom + 8);
  const ahead = moveGpsPoint(lat, lng, mapTurn.heading, turnZoom.shift * mapTurn.stage.clientHeight * metersPerPixel);
  return L.latLng(ahead.lat, ahead.lng);
}

function settleTurnZoom() {
  cancelAnimationFrame(turnZoom.frame);
  turnZoom.frame = 0;
  if (!turnZoom.live) return;
  turnZoom.live = false;
  map._resetView(map.getCenter(), map.getZoom());
}

function resetTurnZoom() {
  settleTurnZoom();
  Object.assign(turnZoom, { zoom: navZoom(), target: navZoom(), center: null, shift: 0, shiftTarget: 0, lead: 0 });
  setTurnFocus(false);
}

function stepTurnZoom(now) {
  turnZoom.frame = 0;
  if (!state.nav.active || !state.nav.follow || mapTouch.held || !turnZoom.center) {
    settleTurnZoom();
    return;
  }
  const elapsed = clamp(now - turnZoom.last, 0, 100);
  turnZoom.last = now;
  const ease = 1 - Math.exp(-elapsed / (turnZoom.target >= turnZoom.zoom ? 450 : 700));
  turnZoom.zoom += (turnZoom.target - turnZoom.zoom) * ease;
  turnZoom.shift += (turnZoom.shiftTarget - turnZoom.shift) * ease;
  const done = Math.abs(turnZoom.target - turnZoom.zoom) < 0.01 && Math.abs(turnZoom.shiftTarget - turnZoom.shift) < 0.002;
  if (done) {
    turnZoom.zoom = turnZoom.target;
    turnZoom.shift = turnZoom.shiftTarget;
  }
  map._move(turnZoomCenter(), turnZoom.zoom, { pinch: true, round: false });
  if (done) settleTurnZoom();
  else turnZoom.frame = requestAnimationFrame(stepTurnZoom);
}

function followWithTurnZoom(route, lat, lng) {
  planTurnZoom(route, lat, lng);
  const motion = state.settings.mode === "foot" ? walkMotion : carMotion;
  if (motion.route === route) drawTurnHighlight(route, motion.along);
  turnZoom.center = [lat, lng];
  if (Math.abs(map.getZoom() - turnZoom.zoom) > 0.01) turnZoom.zoom = clamp(map.getZoom(), navZoom() - 2, navZoom() + TURN_ZOOM_BOOST);
  if (turnZoom.frame) return;
  if (Math.abs(turnZoom.target - turnZoom.zoom) < 0.01 && Math.abs(turnZoom.shiftTarget - turnZoom.shift) < 0.002) {
    map.setView(turnZoomCenter(), turnZoom.zoom, { animate: false });
    return;
  }
  map._stop();
  map._moveStart(true, false);
  turnZoom.live = true;
  turnZoom.last = performance.now();
  turnZoom.frame = requestAnimationFrame(stepTurnZoom);
}

function keepRouteInView(lat, lng, animate = false) {
  if (!state.nav.active || !state.nav.follow || mapTouch.held) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (!state.gps && state.nav.route) return;
  alignMapWithRoute(lat, lng);
  let center = [lat, lng];
  let zoom = navZoom();
  const route = state.nav.route;
  const offRoute = state.nav.phase === "OFF_ROUTE" || state.nav.phase === "RECALCULATING" || Boolean(state.sim.offset);
  if (route?.coords?.length > 1 && !offRoute) {
    followWithTurnZoom(route, lat, lng);
    return;
  }
  resetTurnZoom();
  if (route?.coords?.length && offRoute) {
    const proj = nearestOnRoute(lat, lng, route.coords, route.cum);
    if (proj.distance > 20) {
      const onRoute = pointAlongRoute(route, proj.along);
      const ahead = pointAlongRoute(route, proj.along + 40);
      const bounds = L.latLngBounds([[lat, lng], [onRoute.lat, onRoute.lng], [ahead.lat, ahead.lng]]);
      const extra = mapTurn.on ? map.getSize().x - Math.min(mapTurn.stage.clientWidth, mapTurn.stage.clientHeight) : 0;
      const fit = map.getBoundsZoom(bounds, false, L.point(120 + extra, 120 + extra));
      if (fit < zoom) {
        zoom = Math.max(map.getMinZoom(), fit);
        center = bounds.getCenter();
      }
    }
  }
  map.setView(center, zoom, { animate });
}

function followDrivingView(lat, lng) {
  if (!state.nav.active || !state.nav.follow || state.settings.mode === "foot") return;
  keepRouteInView(lat, lng, false);
}

let followResumeTimer = 0;

function scheduleFollowResume() {
  clearTimeout(followResumeTimer);
  followResumeTimer = setTimeout(() => {
    followResumeTimer = 0;
    if (!state.nav.active || state.nav.follow) return;
    if (mapTouch.held || state.closing) {
      scheduleFollowResume();
      return;
    }
    resumeFollow();
  }, 800);
}

function resumeFollow() {
  mapTouch.held = false;
  setFollow(true);
  if (!state.gps) {
    if (state.nav.route) fitRotatedRoute(state.nav.route);
    return;
  }
  const vehicle = vehiclePosition() || state.gps;
  resetTurnZoom();
  map.setView([vehicle.lat, vehicle.lng], navZoom(), { animate: false });
  keepRouteInView(vehicle.lat, vehicle.lng, false);
}

function setFollow(on) {
  state.nav.follow = on;
  if (!on) settleTurnZoom();
  if (on) clearTimeout(followResumeTimer);
  else scheduleFollowResume();
  const free = state.nav.active && !on;
  els.recenter.dataset.i18n = free ? "map.backToRoute" : "map.myLocation";
  els.recenter.textContent = t(els.recenter.dataset.i18n);
  els.recenter.classList.toggle("free-map", free);
}

function pauseFollow() {
  if (!state.nav.active) return;
  if (state.nav.follow) setFollow(false);
  else scheduleFollowResume();
}

function setNavLayout(on) {
  if (document.body.classList.contains("navigating") === on) return;
  document.body.classList.toggle("navigating", on);
  map.options.zoomSnap = on ? 0 : 1;
  if (!on) {
    if (state.closing) cancelClosureMark();
    resetTurnZoom();
    resetMapHeading();
    setFollow(true);
  }
  styleRouteLine();
  clearSpeedLimit();
  scheduleStreetSpeeds();
  if (userMarker) {
    userMarker.setRadius(on ? 11 : 8);
    userMarker.bringToFront();
    if (!on && state.gps) {
      userMarker.setLatLng([state.gps.lat, state.gps.lng]);
      accuracyCircle?.setLatLng([state.gps.lat, state.gps.lng]);
    }
  }
  showStartMarker();
  map.invalidateSize();
}

function updateNavigation() {
  if (!state.nav.active) {
    hideTurnSign();
    if (!state.nav.arrived) els.navBanner.hidden = true;
    return;
  }
  setNavLayout(true);
  if (!state.destination) {
    hideTurnSign();
    renderNavBanner({
      kicker: t("nav.kicker"),
      distance: "",
      instruction: t("search.needDest"),
      thenText: "",
      remaining: "",
    });
    return;
  }
  if (!state.nav.route) {
    hideTurnSign();
    renderNavBanner({
      kicker: t("nav.kicker"),
      distance: "",
      instruction: state.nav.rerouting ? t("route.loading") : t("nav.waitingRoute"),
      thenText: "",
      remaining: state.destination.name,
    });
    return;
  }

  const route = state.nav.route;
  const guide = state.gps || state.routeStart;
  if (!guide) {
    hideTurnSign();
    renderNavBanner({
      kicker: t("nav.kicker"),
      distance: "",
      instruction: t("search.needStart"),
      thenText: "",
      remaining: state.destination.name,
    });
    return;
  }
  ensureRouteLine(route);
  const proj = navProjection(guide.lat, guide.lng, route);
  const total = route.cum[route.cum.length - 1] || route.distance;
  const remaining = Math.max(0, total - proj.along);
  const destDistance = distanceMeters(guide.lat, guide.lng, state.destination.lat, state.destination.lng);
  const remainingSeconds = total > 0 ? route.duration * (remaining / total) : 0;
  const routePoint = pointAlongRoute(route, proj.along);
  const heading = Number.isFinite(state.gps?.heading) ? state.gps.heading : routePoint.heading;
  placeVehicle(guide.lat, guide.lng, heading);
  if (!state.gps && !state.closing && mapTurn.overview !== route) {
    mapTurn.overview = route;
    fitRotatedRoute(route);
  }
  renderSpeedPanel(route, proj);
  if (userMarker && state.gps && proj.distance <= Math.max(25, state.gps.accuracy || 0)) {
    userMarker.setLatLng([routePoint.lat, routePoint.lng]);
    accuracyCircle?.setLatLng([routePoint.lat, routePoint.lng]);
  }
  syncRouteControlVisibility();
  state.nav.deviation = proj.distance;
  const deviationText = proj.distance > 12
    ? t("nav.deviation", { distance: formatDistance(proj.distance) })
    : t("nav.onRoute", { distance: formatDistance(proj.distance) });
  const etaText = state.gps ? t("nav.eta", { time: formatEta(remainingSeconds) }) : "";

  if (state.gps && (remaining < 22 || destDistance < 28)) {
    state.nav.arrived = true;
    state.nav.active = false;
    state.nav.phase = "ARRIVED";
    stopSimulation({ keepFix: true });
    setNavLayout(false);
    renderNavBanner({
      kicker: t("nav.arrivedKicker"),
      distance: formatDistance(destDistance),
      instruction: t("nav.arrived", { name: state.destination.name }),
      thenText: "",
      remaining: "",
      deviation: deviationText,
    });
    speechGuide.say("arrived", t("nav.arrived", { name: state.destination.name }));
    hideTurnSign();
    renderDestinationCard();
    return;
  }

  const onRouteLimit = Math.max(state.settings.mode === "foot" ? 35 : 45, ((state.gps && state.gps.accuracy) || 0) * 1.2);
  const joiningRoute = proj.along < 60 && proj.distance <= 140;
  const forcedOffRoute = state.sim.active && state.nav.simOffRoute;
  if (state.gps && state.routeStart?.source === "gps" && (forcedOffRoute || (proj.distance > onRouteLimit && !joiningRoute))) {
    if (!state.nav.offRouteSince) state.nav.offRouteSince = Date.now();
    const heldFor = Date.now() - state.nav.offRouteSince;
    const driving = state.settings.mode !== "foot";
    const holdMs = driving ? 0 : 4000;
    if (!forcedOffRoute && heldFor < holdMs) {
      state.nav.phase = "DRIVING";
      hideTurnSign();
      renderNavBanner({
        kicker: state.settings.mode === "foot" ? t("nav.walking") : t("nav.driving"),
        distance: formatDistance(proj.distance),
        instruction: t("nav.offRoute"),
        thenText: "",
        remaining: t("nav.left", { distance: formatDistance(remaining), duration: formatDuration(remainingSeconds), name: state.destination.name }),
        eta: etaText,
        deviation: deviationText,
      });
      return;
    }
    state.nav.phase = state.nav.rerouting ? "RECALCULATING" : "OFF_ROUTE";
    placeVehicle(guide.lat, guide.lng, heading);
    userMarker?.setLatLng([guide.lat, guide.lng]);
    accuracyCircle?.setLatLng([guide.lat, guide.lng]);
    if (state.nav.follow) keepRouteInView(guide.lat, guide.lng, !driving);
    if (!state.nav.rerouting && !state.nav.offRouteTimer && Date.now() >= (state.nav.rerouteRetryAt || 0)) {
      const startReroute = () => {
        state.nav.offRouteTimer = 0;
        state.nav.recalcAt = 0;
        if (!state.nav.active || state.nav.rerouting || (state.sim.active && !state.nav.simOffRoute)) return;
        state.nav.phase = "RECALCULATING";
        speechGuide.say("recalculating", t("nav.recalculating"));
        state.nav.rerouteFromGps = true;
        fetchRoute({ previewOnly: false });
      };
      if (driving) startReroute();
      else {
        state.nav.recalcAt = Date.now() + 3000;
        state.nav.offRouteTimer = setTimeout(startReroute, 3000);
      }
    }
    hideTurnSign();
    renderNavBanner({
      kicker: t("nav.offRoute"),
      distance: formatDistance(proj.distance),
      instruction: state.nav.rerouting ? t("nav.recalculating") : t("nav.recalc"),
      thenText: "",
      remaining: t("nav.left", { distance: formatDistance(remaining), duration: formatDuration(remainingSeconds), name: state.destination.name }),
      eta: etaText,
      deviation: deviationText,
    });
    return;
  }
  state.nav.offRouteSince = 0;
  state.nav.simOffRoute = false;
  state.nav.recalcAt = 0;
  if (state.nav.offRouteTimer) {
    clearTimeout(state.nav.offRouteTimer);
    state.nav.offRouteTimer = 0;
  }
  state.nav.phase = state.nav.rerouting ? "RECALCULATING" : "DRIVING";

  const upcoming = nextManeuver(route, proj.along);
  const toManeuver = Math.max(0, upcoming.step.along - proj.along);
  const following = route.steps[upcoming.index + 1];
  const modeLabel = state.settings.mode === "foot" ? t("nav.walking") : t("nav.driving");
  renderNavBanner({
    kicker: modeLabel,
    distance: toManeuver < 12 ? t("nav.now") : t("nav.in", { distance: formatDistance(toManeuver) }),
    instruction: upcoming.step.instruction,
    thenText: following ? t("nav.then", { instruction: following.instruction }) : "",
    remaining: state.gps
      ? t("nav.left", { distance: formatDistance(remaining), duration: formatDuration(remainingSeconds), name: state.destination.name })
      : t("nav.liveNeedsGps"),
    eta: etaText,
    deviation: deviationText,
  });

  const turnStep = nextTurnStep(route, proj.along);
  if (turnStep) {
    showTurnSign(turnStep, Math.max(0, turnStep.along - proj.along));
    lookupTurnStreet(route, turnStep);
  } else {
    hideTurnSign();
  }
  const key = `${upcoming.index}:${upcoming.step.instruction}`;
  const soonAt = state.settings.mode === "foot" ? 30 : 80;
  if (state.nav.spokenKey !== key) {
    speechGuide.say(key, turnAnnouncement(upcoming.step, toManeuver));
    state.nav.spokenKey = key;
    state.nav.spokenSoon = toManeuver <= soonAt ? key : "";
  } else if (toManeuver <= soonAt && state.nav.spokenSoon !== key) {
    speechGuide.say(`${key}:soon`, turnAnnouncement(upcoming.step, toManeuver));
    state.nav.spokenSoon = key;
  }
}

const carMotion = {
  frame: 0,
  lat: null,
  lng: null,
  heading: 0,
  along: null,
  route: null,
};

function stopCarMotion() {
  if (!carMotion.frame) return;
  cancelAnimationFrame(carMotion.frame);
  carMotion.frame = 0;
}

function carGlyphHtml(heading) {
  return `<span class="vehicle-glyph car-glyph" style="display:block;width:48px;height:48px;transform:rotate(${heading}deg)"><svg viewBox="0 0 64 64" width="48" height="48" aria-hidden="true"><rect x="20" y="7" width="24" height="50" rx="9" fill="#c62828"/><rect x="23" y="13" width="18" height="13" rx="3" fill="#d9efff"/><rect x="23" y="40" width="18" height="11" rx="3" fill="#8fb7dc"/><rect x="15" y="17" width="6" height="11" rx="2" fill="#1a1a1a"/><rect x="43" y="17" width="6" height="11" rx="2" fill="#1a1a1a"/><rect x="15" y="37" width="6" height="11" rx="2" fill="#1a1a1a"/><rect x="43" y="37" width="6" height="11" rx="2" fill="#1a1a1a"/><circle cx="32" cy="11" r="2.1" fill="#ffe08a"/><circle cx="32" cy="53" r="2.1" fill="#ffb3a7"/></svg></span>`;
}

function setCarPose(lat, lng, heading) {
  drawTurnHighlight(carMotion.route, carMotion.along);
  carMotion.lat = lat;
  carMotion.lng = lng;
  carMotion.heading = heading;
  if (!window.carMarker) {
    window.carMarker = L.marker([lat, lng], {
      icon: L.divIcon({
        html: carGlyphHtml(heading),
        className: "car-icon",
        iconSize: [48, 48],
        iconAnchor: [24, 24],
      }),
      zIndexOffset: 1000,
    }).addTo(map);
    followDrivingView(lat, lng);
    return;
  }
  window.carMarker.setLatLng([lat, lng]).addTo(map);
  const el = window.carMarker.getElement()?.querySelector(".car-glyph");
  if (el) el.style.transform = `rotate(${heading}deg)`;
  followDrivingView(lat, lng);
}

// Keep the car moving along the route between GPS fixes so it does not trail the driver.
function coastDrivingCar(route, fixAlong, speed) {
  const total = route.cum[route.cum.length - 1];
  const fix = state.gps;
  if (carMotion.fix === fix && carMotion.route === route && carMotion.frame) return;
  stopCarMotion();
  carMotion.fix = fix;
  const started = performance.now();
  const received = gpsFilter.received;
  const expected = (now) => Math.min(total, fixAlong + speed * clamp((now - received) / 1000, 0, 1.5));
  let error = carMotion.along - expected(started);
  if (Math.abs(error) > Math.max(60, speed * 4)) error = 0;
  const step = (now) => {
    const blend = Math.min(1, Math.max(0, (now - started) / 600));
    let along = expected(now) + error * (1 - blend);
    if (along < carMotion.along && carMotion.along - along < Math.max(8, speed)) along = carMotion.along;
    const point = pointAlongRoute(route, along);
    carMotion.along = along;
    setCarPose(point.lat, point.lng, point.heading);
    trimDrivenRoute(route, along);
    const done = blend >= 1 && (now - received >= 1500 || along >= total);
    carMotion.frame = !done && state.nav.active && state.nav.route === route ? requestAnimationFrame(step) : 0;
  };
  carMotion.frame = requestAnimationFrame(step);
}

function animateDrivingCar(route, targetAlong, lat, lng, heading) {
  const duration = 460;
  const onRoute = route && Number.isFinite(targetAlong) && carMotion.route === route && carMotion.along != null;
  if (onRoute && !state.sim.active && gpsFilter.doppler && state.gps?.speed > 2 && performance.now() - gpsFilter.received < 1500) {
    coastDrivingCar(route, targetAlong, state.gps.speed);
    return;
  }
  if (onRoute && !state.sim.active && targetAlong < carMotion.along && carMotion.along - targetAlong < 20) {
    stopCarMotion();
    return;
  }
  if (!onRoute) {
    stopCarMotion();
    carMotion.route = route || null;
    carMotion.along = Number.isFinite(targetAlong) ? targetAlong : null;
    setCarPose(lat, lng, heading);
    if (route && Number.isFinite(targetAlong)) trimDrivenRoute(route, targetAlong);
    return;
  }
  stopCarMotion();
  const startAlong = carMotion.along;
  const started = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - started) / duration);
    const along = startAlong + (targetAlong - startAlong) * t;
    const point = pointAlongRoute(route, along);
    carMotion.along = along;
    setCarPose(point.lat, point.lng, point.heading);
    trimDrivenRoute(route, along);
    if (t < 1) carMotion.frame = requestAnimationFrame(step);
    else carMotion.frame = 0;
  };
  carMotion.frame = requestAnimationFrame(step);
}

const walkMotion = {
  frame: 0,
  lat: null,
  lng: null,
  heading: 0,
  along: null,
  route: null,
};

function stopWalkMotion() {
  if (!walkMotion.frame) return;
  cancelAnimationFrame(walkMotion.frame);
  walkMotion.frame = 0;
}

function walkGlyphHtml(heading) {
  return `<span class="vehicle-glyph walk-glyph" style="display:block;width:48px;height:48px;transform:rotate(${heading}deg)"><svg viewBox="0 0 64 64" width="48" height="48" aria-hidden="true"><ellipse cx="32" cy="36" rx="13" ry="16" fill="rgba(18,20,17,0.22)"/><g class="walk-leg walk-leg-l"><path d="M28.2 37.5c-.4 4.2-.8 8.2-1.6 12.4" fill="none" stroke="#2f3a2c" stroke-width="4.4" stroke-linecap="round"/><ellipse cx="26.2" cy="51.4" rx="3.1" ry="2.1" fill="#1a1c16"/></g><g class="walk-leg walk-leg-r"><path d="M35.8 37.5c.4 4.2.8 8.2 1.6 12.4" fill="none" stroke="#3d4a38" stroke-width="4.4" stroke-linecap="round"/><ellipse cx="37.8" cy="51.4" rx="3.1" ry="2.1" fill="#1a1c16"/></g><g class="walk-arm walk-arm-l"><path d="M24.6 26.2c-3.4 2.4-5.4 5.6-6.2 9.2" fill="none" stroke="#d08945" stroke-width="3.6" stroke-linecap="round"/><circle cx="18.2" cy="36.2" r="2.1" fill="#f0d2b0"/></g><g class="walk-arm walk-arm-r"><path d="M39.4 26.2c3.4 2.4 5.4 5.6 6.2 9.2" fill="none" stroke="#e4a15a" stroke-width="3.6" stroke-linecap="round"/><circle cx="45.8" cy="36.2" r="2.1" fill="#f0d2b0"/></g><path d="M24.2 24.8c0-3.4 3.2-6.2 7.8-6.2s7.8 2.8 7.8 6.2v11.4c0 2.2-2.2 3.8-7.8 3.8s-7.8-1.6-7.8-3.8z" fill="#e4a15a" stroke="#2a1c0c" stroke-width="1.2"/><path d="M27.4 22.4c1.2 1.6 2.8 2.4 4.6 2.4s3.4-.8 4.6-2.4" fill="none" stroke="#f6f1e6" stroke-width="1.4" stroke-linecap="round"/><circle cx="32" cy="14.2" r="6.4" fill="#f0d2b0" stroke="#2a1c0c" stroke-width="1.2"/><path d="M26.2 13.2c1.2-3.4 3.4-5 5.8-5s4.6 1.6 5.8 5c-1.6-1.2-3.6-1.8-5.8-1.8s-4.2.6-5.8 1.8z" fill="#3a2a1c"/></svg></span>`;
}

function setWalkPose(lat, lng, heading) {
  drawTurnHighlight(walkMotion.route, walkMotion.along);
  walkMotion.lat = lat;
  walkMotion.lng = lng;
  walkMotion.heading = heading;
  if (!window.walkMarker) {
    window.walkMarker = L.marker([lat, lng], {
      icon: L.divIcon({
        html: walkGlyphHtml(heading),
        className: "walk-icon",
        iconSize: [48, 48],
        iconAnchor: [24, 24],
      }),
      zIndexOffset: 1000,
    }).addTo(map);
    keepRouteInView(lat, lng, false);
    return;
  }
  window.walkMarker.setLatLng([lat, lng]).addTo(map);
  const el = window.walkMarker.getElement()?.querySelector(".walk-glyph");
  if (el) el.style.transform = `rotate(${heading}deg)`;
  keepRouteInView(lat, lng, false);
}

function animateWalking(route, targetAlong, lat, lng, heading) {
  const duration = 460;
  const onRoute = route && Number.isFinite(targetAlong) && walkMotion.route === route && walkMotion.along != null;
  if (!onRoute) {
    stopWalkMotion();
    walkMotion.route = route || null;
    walkMotion.along = Number.isFinite(targetAlong) ? targetAlong : null;
    setWalkPose(lat, lng, heading);
    return;
  }
  stopWalkMotion();
  const startAlong = walkMotion.along;
  const started = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - started) / duration);
    const along = startAlong + (targetAlong - startAlong) * t;
    const point = pointAlongRoute(route, along);
    walkMotion.along = along;
    setWalkPose(point.lat, point.lng, point.heading);
    if (t < 1) walkMotion.frame = requestAnimationFrame(step);
    else walkMotion.frame = 0;
  };
  walkMotion.frame = requestAnimationFrame(step);
}

function placeVehicle(lat, lng, heading) {
  const foot = state.settings.mode === "foot";
  if (!foot) {
    stopWalkMotion();
    walkMotion.along = null;
    walkMotion.route = null;
    if (window.walkMarker) {
      window.walkMarker.remove();
      window.walkMarker = null;
    }
    const route = state.nav.route;
    const offRoute = state.nav.phase === "OFF_ROUTE" || state.nav.phase === "RECALCULATING" || Boolean(state.sim.offset);
    if (route && !offRoute) {
      const proj = navProjection(lat, lng, route);
      const point = pointAlongRoute(route, proj.along);
      animateDrivingCar(route, proj.along, point.lat, point.lng, point.heading);
      return;
    }
    stopCarMotion();
    carMotion.route = route || null;
    carMotion.along = null;
    setCarPose(lat, lng, heading || 0);
    return;
  }
  stopCarMotion();
  carMotion.along = null;
  carMotion.route = null;
  if (window.carMarker) {
    window.carMarker.remove();
    window.carMarker = null;
  }
  const route = state.nav.route;
  const offRoute = state.nav.phase === "OFF_ROUTE" || state.nav.phase === "RECALCULATING" || Boolean(state.sim.offset);
  if (route && !offRoute) {
    const proj = navProjection(lat, lng, route);
    const point = pointAlongRoute(route, proj.along);
    animateWalking(route, proj.along, point.lat, point.lng, point.heading);
    return;
  }
  stopWalkMotion();
  walkMotion.route = route || null;
  walkMotion.along = null;
  setWalkPose(lat, lng, heading || 0);
}

async function startNavigation() {
  if (!state.destination) return;
  if (!state.routeStart && state.gps) {
    state.routeStart = {
      lat: state.gps.lat,
      lng: state.gps.lng,
      name: t("start.yourLocation"),
      source: "gps",
    };
    els.startSearch.value = t("start.yourLocation");
    fillGpsAddress("start");
  }
  if (!state.routeStart) {
    setSearchStatus(t("search.needStart"));
    renderDestinationCard();
    return;
  }
  state.preview = null;
  state.nav.rerouteFromGps = false;
  unlockSpeech();
  showStartMarker();
  state.nav.active = true;
  state.nav.arrived = false;
  state.nav.phase = "DRIVING";
  state.nav.bannerClosed = false;
  setFollow(true);
  state.nav.progress = null;
  state.nav.rerouteRetryAt = 0;
  state.nav.spokenKey = "";
  state.nav.spokenSoon = "";
  speechGuide.reset();
  setNavLayout(true);
  updateNavigation();
  map.invalidateSize();
  renderList();
  if (state.nav.rerouting) {
    await new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (!state.nav.rerouting || Date.now() - started > 12000) resolve();
        else setTimeout(tick, 100);
      };
      tick();
    });
  }
  const ok = state.nav.route ? true : await fetchRoute({ previewOnly: false });
  if (!ok && !state.nav.route) {
    renderDestinationCard();
    updateNavigation();
    return;
  }
  updateNavigation();
  map.invalidateSize();
  if (state.gps) {
    const pos = vehiclePosition() || state.gps;
    map.setView([pos.lat, pos.lng], navZoom(), { animate: false });
    keepRouteInView(pos.lat, pos.lng, false);
  } else if (routeLine && state.nav.route) {
    fitRotatedRoute(state.nav.route);
  }
  renderDestinationCard();
}

function stopNavigation({ keepDestination = true } = {}) {
  state.nav.active = false;
  state.nav.arrived = false;
  state.nav.phase = "IDLE";
  state.nav.bannerClosed = false;
  setFollow(true);
  state.nav.progress = null;
  state.nav.rerouteRetryAt = 0;
  state.nav.offRouteSince = 0;
  if (state.nav.offRouteTimer) {
    clearTimeout(state.nav.offRouteTimer);
    state.nav.offRouteTimer = 0;
  }
  stopSimulation();
  stopCarMotion();
  stopWalkMotion();
  setNavLayout(false);
  els.navBanner.hidden = true;
  els.navReopen.hidden = true;
  hideTurnSign();
  syncVoiceButton();
  speechGuide.reset();
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  if (!keepDestination) state.nav.route = null;
  else {
    showFullRouteLine();
    syncRouteControlVisibility();
  }
  renderDestinationCard();
}

function countdownSeconds() {
  if (!state.nav.recalcAt || state.nav.phase !== "OFF_ROUTE") return null;
  return Math.max(0, Math.ceil((state.nav.recalcAt - Date.now()) / 1000));
}

function syncNavControls() {
  const onRoute = state.nav.phase === "DRIVING" && !state.sim.offset;
  els.navSimRejoin.disabled = onRoute;
  els.simRejoin.disabled = !state.sim.active || onRoute;
  els.navSimDeviate.disabled = Boolean(state.sim.offset);
  els.simDeviate.disabled = !state.sim.active || Boolean(state.sim.offset);
}

function leaveSimRoute() {
  if (!state.sim.active) return;
  state.sim.offset = 80;
  state.nav.simOffRoute = true;
  state.nav.offRouteSince = Date.now();
  tickSimulation();
}

function rejoinSimRoute() {
  if (!state.sim.active) return;
  state.sim.offset = 0;
  state.nav.simOffRoute = false;
  state.nav.offRouteSince = 0;
  state.nav.recalcAt = 0;
  if (state.nav.offRouteTimer) {
    clearTimeout(state.nav.offRouteTimer);
    state.nav.offRouteTimer = 0;
  }
  if (!state.nav.rerouting) state.nav.phase = "DRIVING";
  tickSimulation();
}

function syncSimButtons() {
  els.simToggle.textContent = state.sim.active ? t("sim.stop") : t("sim.start");
  els.simDeviate.hidden = !state.sim.active;
  els.simRejoin.hidden = !state.sim.active;
  syncNavControls();
}

function stopSimulation({ keepFix = false } = {}) {
  if (state.sim.active) {
    resetGpsFilter();
    travelSpeed.samples = [];
    setTravelSpeed(0);
  }
  if (state.sim.timer) {
    clearInterval(state.sim.timer);
    state.sim.timer = 0;
  }
  state.sim.active = false;
  state.sim.offset = 0;
  if (!keepFix) syncSimButtons();
  else syncSimButtons();
}

function tickSimulation() {
  const route = state.nav.route;
  if (!state.sim.active || !route) return;
  const speed = state.settings.mode === "foot" ? 6 : 16;
  state.sim.along = Math.min(route.cum[route.cum.length - 1] || 0, state.sim.along + speed * 0.5);
  const point = pointAlongRoute(route, state.sim.along);
  const placed = state.sim.offset ? offsetPoint(point.lat, point.lng, point.heading, state.sim.offset) : point;
  applyGpsFix({
    lat: placed.lat,
    lng: placed.lng,
    accuracy: 6,
    heading: point.heading,
    speed,
  });
}

async function startSimulation() {
  if (!state.destination) {
    setSearchStatus(t("sim.needRoute"));
    return;
  }
  if (!state.nav.route) {
    const ok = await fetchRoute({ previewOnly: true });
    if (!ok || !state.nav.route) {
      setSearchStatus(t("sim.needRoute"));
      return;
    }
  }
  if (!state.nav.active) await startNavigation();
  const origin = state.gps || state.routeStart || state.nav.route.coords[0];
  const startLat = Array.isArray(origin) ? origin[0] : origin.lat;
  const startLng = Array.isArray(origin) ? origin[1] : origin.lng;
  const proj = nearestOnRoute(startLat, startLng, state.nav.route.coords, state.nav.route.cum);
  state.sim.active = true;
  state.sim.offset = 0;
  state.sim.along = proj.along;
  state.routeStart = {
    lat: startLat,
    lng: startLng,
    name: state.routeStart?.name || t("start.yourLocation"),
    source: "gps",
  };
  syncSimButtons();
  tickSimulation();
  if (state.sim.timer) clearInterval(state.sim.timer);
  state.sim.timer = setInterval(tickSimulation, 500);
}

function syncModeButtons() {
  document.querySelectorAll(".mode-btn").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.mode === state.settings.mode ? "true" : "false");
  });
}

async function fillGpsAddress(which) {
  const point = which === "dest" ? state.destination : (state.routeStart || state.gps);
  if (!point) return "";
  const lat = point.lat;
  const lng = point.lng;
  const lang = currentLang;
  const previousName = state.routeStart?.name;
  if (which === "start") {
    startAddressPending = true;
    startAddressFix = { lat, lng, accuracy: state.gps?.accuracy || 50, at: Date.now() };
  }
  try {
    const address = await reverseGeocode(lat, lng);
    if (which === "start" && state.routeStart?.source === "gps") {
      const typed = els.startSearch.value;
      const untouched = !typed || typed === previousName || typed === state.routeStart.name || typed === t("start.yourLocation");
      state.routeStart.name = address;
      if (untouched) els.startSearch.value = address;
    }
    if (which === "dest" && state.destination?.source === "gps") {
      state.destination.name = address;
      els.addressSearch.value = address;
      renderDestinationCard();
    }
    if (lang !== currentLang) return fillGpsAddress(which);
    return address;
  } catch {
    return "";
  } finally {
    if (which === "start") startAddressPending = false;
  }
}

async function useGpsForStart() {
  if (!state.gps && gpsErrorKey) {
    setSearchStatus(gpsMessage());
    return;
  }
  setSearchStatus(t("search.locating"));
  await preciseGpsFix();
  if (!state.gps) {
    setSearchStatus(gpsMessage() || t("gps.waiting"));
    return;
  }
  setRouteStart({
    lat: state.gps.lat,
    lng: state.gps.lng,
    name: t("start.yourLocation"),
    source: "gps",
  });
  const address = await fillGpsAddress("start");
  if (address) setSearchStatus(t("search.startAddress", { address }));
  else setSearchStatus(t("search.reverseFailed"));
}

async function runStartSearch(query) {
  const trimmed = query.trim();
  if (startSearchAbort) startSearchAbort.abort();
  if (trimmed.length < 3 || trimmed === t("start.yourLocation")) {
    els.startResults.replaceChildren();
    return;
  }
  const controller = new AbortController();
  startSearchAbort = controller;
  setSearchStatus(t("search.startSearching"));
  const saved = localMatches(trimmed);
  const show = (remote) => {
    const results = [...saved, ...remote];
    delete els.startResults.dataset.stale;
    els.startResults.replaceChildren();
    for (const result of results) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const title = document.createElement("strong");
      title.textContent = result.title;
      const subtitle = document.createElement("span");
      subtitle.textContent = result.subtitle;
      button.append(title, subtitle);
      button.addEventListener("click", () => setRouteStart(result));
      item.append(button);
      els.startResults.append(item);
    }
    setSearchStatus(results.length ? t("search.startFound", { n: results.length }) : t("search.startNone"));
  };
  try {
    const remote = await searchPlaces(trimmed, { signal: controller.signal, onPartial: show });
    if (controller.signal.aborted) return;
    show(remote);
  } catch (error) {
    if (error.name === "AbortError" || controller.signal.aborted) return;
    if (saved.length) show([]);
    else setSearchStatus(t("search.startFailed"));
  }
}

els.startSearch.addEventListener("input", () => {
  clearTimeout(startSearchTimer);
  if (startSearchAbort) startSearchAbort.abort();
  els.startResults.dataset.stale = "1";
  startSearchTimer = setTimeout(() => runStartSearch(els.startSearch.value), 320);
});

els.startSearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  clearTimeout(startSearchTimer);
  submitSearchField(els.startSearch, els.startResults, (place) => {
    setRouteStart(place);
    setSearchStatus(t("search.startAddress", { address: state.routeStart.name }));
  });
});

let pressingStartGps = false;

function hideStartGpsButton() {
  if (pressingStartGps) return;
  if (document.activeElement === els.useGpsStart) return;
  if (document.activeElement === els.startSearch) return;
  els.useGpsStart.hidden = true;
}

els.startSearch.addEventListener("focus", () => { els.useGpsStart.hidden = false; });
els.startSearch.addEventListener("blur", () => setTimeout(hideStartGpsButton, 150));
els.useGpsStart.addEventListener("pointerdown", () => {
  pressingStartGps = true;
  setTimeout(() => { pressingStartGps = false; hideStartGpsButton(); }, 600);
});
els.useGpsStart.addEventListener("mousedown", (event) => event.preventDefault());
els.useGpsStart.addEventListener("blur", () => setTimeout(hideStartGpsButton, 150));
els.useGpsStart.addEventListener("click", () => useGpsForStart());

async function useGpsForDest() {
  if (!state.gps && gpsErrorKey) {
    setSearchStatus(gpsMessage());
    return;
  }
  setSearchStatus(t("search.locating"));
  await preciseGpsFix();
  if (!state.gps) {
    setSearchStatus(gpsMessage() || t("gps.waiting"));
    return;
  }
  const { lat, lng } = state.gps;
  const address = await reverseGeocode(lat, lng).catch(() => "");
  if (!address) {
    setSearchStatus(t("search.reverseFailed"));
    return;
  }
  els.addressSearch.value = address;
  selectDestination({
    name: address,
    lat,
    lng,
    source: "gps",
  });
}

function placeGpsButton() {
  els.addressSearch.closest("label").after(els.useGpsActive);
  els.useGpsActive.hidden = false;
}

function hideGpsButton() {
  if (document.activeElement === els.useGpsActive) return;
  if (document.activeElement === els.addressSearch) return;
  els.useGpsActive.hidden = true;
}

els.addressSearch.addEventListener("focus", () => placeGpsButton());
els.addressSearch.addEventListener("blur", () => setTimeout(hideGpsButton, 0));
els.useGpsActive.addEventListener("mousedown", (event) => event.preventDefault());
els.useGpsActive.addEventListener("click", () => useGpsForDest());

async function lookupPlace(query, { includeSaved = false } = {}) {
  const trimmed = query.trim();
  const exact = placesForAddress(trimmed)[0];
  if (exact) return { ...savedPlaceResult(exact), typed: trimmed };
  if (includeSaved) {
    const saved = localMatches(trimmed)[0];
    if (saved) return saved;
  }
  const results = await searchPlaces(trimmed, { explicit: true });
  return results[0] || null;
}

async function submitSearchField(input, list, select) {
  const first = list.dataset.stale ? null : list.querySelector("button");
  if (first) {
    first.click();
    return;
  }
  const typed = input.value.trim();
  if (typed.length < 3) return;
  setSearchStatus(t("search.searching"));
  try {
    const found = await lookupPlace(typed, { includeSaved: true });
    if (input.value.trim() !== typed) return;
    if (found) select(found);
    else setSearchStatus(t("search.none"));
  } catch {
    setSearchStatus(t("search.failed"));
  }
}

async function resolveStartInput() {
  const typed = els.startSearch.value.trim();
  if (state.routeStart && (!typed || typed === startDisplayName(state.routeStart) || typed === state.routeStart.name)) {
    if (state.routeStart.source === "gps" && state.gps) {
      await preciseGpsFix({ wait: 4000 });
      state.routeStart.lat = state.gps.lat;
      state.routeStart.lng = state.gps.lng;
    }
    return state.routeStart;
  }
  if (!typed || typed === t("start.yourLocation")) {
    if (!state.gps) return null;
    await preciseGpsFix({ wait: 4000 });
    const address = state.routeStart?.source === "gps" && state.routeStart.name && state.routeStart.name !== t("start.yourLocation")
      ? state.routeStart.name
      : (await reverseGeocode(state.gps.lat, state.gps.lng).catch(() => t("start.yourLocation")));
    return { lat: state.gps.lat, lng: state.gps.lng, name: address, source: "gps" };
  }
  if (typed.length < 3) return null;
  return lookupPlace(typed);
}

async function resolveDestInput() {
  const typed = els.addressSearch.value.trim();
  if (state.destination && (!typed || typed === state.destination.name)) return state.destination;
  if (typed.length < 3) return null;
  return lookupPlace(typed, { includeSaved: true });
}

async function startFromFields() {
  setSearchStatus(t("search.resolving"));
  try {
    const start = await resolveStartInput();
    const dest = await resolveDestInput();
    if (!start) {
      setSearchStatus(t("search.needStart"));
      return;
    }
    if (!dest) {
      setSearchStatus(t("search.needDest"));
      return;
    }
    setRouteStart(start, { refetch: false });
    state.nav.route = null;
    selectDestination(dest, { start: true });
  } catch {
    setSearchStatus(t("search.failed"));
  }
}

function refreshLanguageUi() {
  applyStaticI18n();
  speedState.listedKey = "";
  speedState.panelKey = "";
  renderTravelSpeed();
  scheduleStreetSpeeds();
  els.radiusReadout.textContent = formatDistance(state.settings.defaultRadius, { precise: true });
  if (state.editingId) {
    els.formTitle.textContent = t("form.editTitle");
    els.saveBtn.textContent = t("form.update");
  }
  els.togglePin.textContent = els.pin.type === "text" ? t("form.hide") : t("form.show");
  syncArmUi();
  if (state.routeStart?.source === "gps") {
    els.startSearch.value = state.routeStart.name || t("start.yourLocation");
    fillGpsAddress("start");
  }
  if (state.destination?.source === "gps") fillGpsAddress("dest");
  if (state.nav.route) {
    for (const step of state.nav.route.steps) {
      step.instruction = localizeInstruction(step.instructionEn || step.instruction);
    }
    if (state.nav.route.controls && routeLine) drawRouteControls(state.nav.route);
  }
  syncVoiceButton();
  syncPanelToggle();
  renderList();
  renderStatus();
  renderAvoidList();
  if (els.avoidClosed) els.avoidClosed.textContent = t("avoid.closed");
  syncClosureUi();
  drawClosures();
  renderDestinationCard();
  showStartMarker();
  showDestinationMarker();
  renderArrival(activeMatches(effectivePosition()));
  updateNavigation();
  if (!state.destination) setSearchStatus(t("search.hint"));
}

els.langSelect.addEventListener("change", () => {
  setLanguage(els.langSelect.value);
  refreshLanguageUi();
});

els.routeStart.addEventListener("click", () => startFromFields());

els.addressSearch.addEventListener("input", () => {
  clearTimeout(searchTimer);
  if (searchAbort) searchAbort.abort();
  els.searchResults.dataset.stale = "1";
  addrPin.editingId = null;
  addrPin.dismissed = "";
  setAddrPinStatus("");
  renderAddressPin();
  searchTimer = setTimeout(() => runSearch(els.addressSearch.value), 320);
});

els.addressSearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  clearTimeout(searchTimer);
  submitSearchField(els.addressSearch, els.searchResults, (place) => selectDestination(place));
});

els.avoidClosed.addEventListener("click", () => startClosureMark());
closureUi.open.addEventListener("click", () => startClosureMark());
closureUi.ahead.addEventListener("click", () => avoidThisStreet());
closureUi.undo.addEventListener("click", () => undoClosurePoint());
els.avoidFinish.addEventListener("click", () => finishClosureMark());
els.avoidCancel.addEventListener("click", () => cancelClosureMark());

document.querySelectorAll(".mode-btn").forEach((button) => {
  button.addEventListener("click", () => {
    state.settings.mode = button.dataset.mode === "foot" ? "foot" : "driving";
    persist();
    syncModeButtons();
    state.nav.route = null;
    clearRouteLine();
    if (state.destination && routeOrigin()) fetchRoute({ previewOnly: !state.nav.active });
  });
});

els.startNav.addEventListener("click", () => {
  unlockSpeech();
  startFromFields();
});
els.clearDest.addEventListener("click", clearDestination);
els.saveDest.addEventListener("click", () => {
  if (!state.destination) return;
  els.name.value = state.destination.name.slice(0, 80);
  addrPin.field.value = (state.destination.address || state.destination.name).slice(0, 160);
  setDraft(state.destination.lat, state.destination.lng);
  showFormMessage(t("form.destCopied"), "good");
  els.form.scrollIntoView({ block: "nearest" });
});

els.voiceToggle.addEventListener("change", () => {
  state.settings.voice = els.voiceToggle.checked;
  persist();
  if (!state.settings.voice && window.speechSynthesis) window.speechSynthesis.cancel();
  syncVoiceButton();
});

els.muteVoice.addEventListener("click", () => {
  state.settings.voice = !state.settings.voice;
  els.voiceToggle.checked = state.settings.voice;
  persist();
  if (!state.settings.voice && window.speechSynthesis) window.speechSynthesis.cancel();
  syncVoiceButton();
});

els.endNav.addEventListener("click", () => stopNavigation());

els.closeNavPart.addEventListener("click", () => {
  state.nav.bannerClosed = true;
  els.navBanner.hidden = true;
  els.navReopen.hidden = false;
});
els.navReopen.addEventListener("click", () => {
  state.nav.bannerClosed = false;
  els.navReopen.hidden = true;
  updateNavigation();
});

els.routeProvider.value = state.settings.provider;
els.routeProvider.addEventListener("change", () => {
  const value = els.routeProvider.value;
  state.settings.provider = value === "osrm" || value === "mock" ? value : "valhalla";
  persist();
  if (state.destination && routeOrigin()) fetchRoute({ previewOnly: !state.nav.active });
});

els.simToggle.addEventListener("click", () => {
  unlockSpeech();
  if (state.sim.active) stopSimulation();
  else startSimulation();
});
els.simDeviate.addEventListener("click", () => leaveSimRoute());
els.simRejoin.addEventListener("click", () => rejoinSimRoute());
els.navSimDeviate.addEventListener("click", () => leaveSimRoute());
els.navSimRejoin.addEventListener("click", () => rejoinSimRoute());

map.on("dragstart", pauseFollow);
map.on("dblclick", pauseFollow);
map._controlContainer.addEventListener("click", (event) => {
  if (event.target.closest(".leaflet-control-zoom")) pauseFollow();
}, true);

map.on("moveend", () => {
  scheduleStreetSpeeds();
  if (routeLine && state.nav.route?.controls) drawRouteControls(state.nav.route);
  refreshVisibleAddresses();
});

refreshVisibleAddresses();

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const typedAddress = addrPin.field.value.trim();
  if (typedAddress.length >= 3 && (!els.lat.value.trim() || !els.lng.value.trim())) {
    showFormMessage(t("newAddr.looking"), "");
    els.saveBtn.disabled = true;
    const found = await searchPlaces(typedAddress, { explicit: true }).then((list) => list[0]).catch(() => null);
    els.saveBtn.disabled = false;
    if (!found) {
      showFormMessage(t("newAddr.none"), "");
      return;
    }
    setDraft(found.lat, found.lng, { pan: false });
  }
  const result = readForm();
  if (result.error) {
    showFormMessage(result.error, "");
    return;
  }
  const wasEdit = Boolean(state.editingId);
  const place = upsertPlace(result.value);
  if (!place) return;
  resetForm();
  renderList();
  refreshPositionUi();
  focusPlace(place.id);
  showFormMessage(wasEdit ? t("form.updated", { name: place.name }) : t("form.saved", { name: place.name }), "good");
});

els.cancelEdit.addEventListener("click", resetForm);

els.togglePin.addEventListener("click", () => {
  const showing = els.pin.type === "text";
  els.pin.type = showing ? "password" : "text";
  els.togglePin.textContent = showing ? t("form.show") : t("form.hide");
});

els.useGps.addEventListener("click", async () => {
  if (els.useGps.disabled) return;
  if (state.gps || !gpsErrorKey) {
    showFormMessage(t("gps.refining"), "");
    els.useGps.disabled = true;
    try {
      await preciseGpsFix({ target: 5, wait: 15000, samples: 10, patience: 8000 });
    } finally {
      els.useGps.disabled = false;
    }
  }
  if (!state.gps) {
    showFormMessage(gpsMessage() || t("gps.waiting"), "");
    return;
  }
  state.armed = false;
  syncArmUi();
  setDraft(state.gps.lat, state.gps.lng);
  if (state.gps.accuracy > 80) {
    showFormMessage(t("form.gpsWeak", { n: formatDistance(state.gps.accuracy, { precise: true }) }), "warn");
  } else {
    showFormMessage(t("form.gpsSet", { n: formatDistance(state.gps.accuracy, { precise: true }) }), "good");
  }
});

els.armMap.addEventListener("click", () => {
  state.armed = !state.armed;
  syncArmUi();
});

function syncDraftFromInputs() {
  const lat = Number(els.lat.value);
  const lng = Number(els.lng.value);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  setDraft(lat, lng, { pan: false });
}

els.lat.addEventListener("change", syncDraftFromInputs);
els.lng.addEventListener("change", syncDraftFromInputs);

els.defaultRadius.addEventListener("input", () => {
  state.settings.defaultRadius = Number(els.defaultRadius.value);
  els.radiusReadout.textContent = formatDistance(state.settings.defaultRadius, { precise: true });
  persist();
  renderList();
  refreshPositionUi();
});

els.placeList.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const item = button.closest(".place");
  if (!item) return;
  const place = state.places.find((entry) => entry.id === item.dataset.id);
  if (!place) return;
  const action = button.dataset.action;
  if (action === "focus") {
    focusPlace(place.id);
  } else if (action === "reveal") {
    if (state.revealed.has(place.id)) state.revealed.delete(place.id);
    else state.revealed.add(place.id);
    renderList();
  } else if (action === "navigate") {
    selectDestination({
      name: place.name,
      address: place.address || "",
      placeId: place.id,
      lat: place.lat,
      lng: place.lng,
      source: "saved",
    }, { start: true });
  } else if (action === "edit") {
    fillForm(place);
  } else if (action === "preview") {
    if (state.preview && state.preview.id === place.id) {
      state.preview = null;
    } else {
      state.preview = { id: place.id, lat: place.lat, lng: place.lng };
      focusPlace(place.id);
    }
    renderList();
    refreshPositionUi();
  } else if (action === "delete") {
    if (!window.confirm(t("place.deleteConfirm", { name: place.name }))) return;
    state.places = state.places.filter((entry) => entry.id !== place.id);
    state.revealed.delete(place.id);
    state.latched.delete(place.id);
    state.snoozed.delete(place.id);
    if (state.preview && state.preview.id === place.id) state.preview = null;
    if (state.editingId === place.id) resetForm();
    persist();
    renderList();
    refreshPositionUi();
  }
});

els.stopPreview.addEventListener("click", () => {
  state.preview = null;
  renderList();
  refreshPositionUi();
});

els.recenter.addEventListener("click", () => {
  if (state.nav.active && (state.gps || state.nav.route)) {
    resumeFollow();
    return;
  }
  const pos = state.nav.active ? state.gps : (state.preview || state.gps);
  if (!pos) {
    showFormMessage(gpsMessage() || t("gps.none"), "");
    return;
  }
  map.setView([pos.lat, pos.lng], Math.max(map.getZoom(), 16));
});

els.exportBtn.addEventListener("click", exportPlaces);
els.importFile.addEventListener("change", () => {
  const file = els.importFile.files && els.importFile.files[0];
  els.importFile.value = "";
  if (file) importPlaces(file);
});

map.on("click", (event) => {
  if (state.closing) {
    addClosurePoint(event.latlng);
    return;
  }
  if (!state.armed) {
    showStreetSpeedAt(event.latlng);
    return;
  }
  setDraft(event.latlng.lat, event.latlng.lng);
  state.armed = false;
  syncArmUi();
  showFormMessage(t("form.spotSet"), "good");
});

const panelToggle = document.getElementById("panel-toggle");
const panelToggleLabel = document.getElementById("panel-toggle-label");

function syncPanelToggle() {
  const expanded = document.body.classList.contains("panel-expanded");
  panelToggle.setAttribute("aria-expanded", String(expanded));
  panelToggleLabel.textContent = expanded ? t("panel.collapse") : t("panel.expand");
}

function setPanelExpanded(expanded) {
  document.body.classList.toggle("panel-expanded", expanded);
  syncPanelToggle();
  map.invalidateSize();
}

panelToggle.addEventListener("click", () => setPanelExpanded(!document.body.classList.contains("panel-expanded")));

function syncAppViewport() {
  const viewport = window.visualViewport;
  const root = document.documentElement.style;
  if (viewport && Math.abs(viewport.scale - 1) < 0.01) {
    root.setProperty("--app-height", `${Math.round(viewport.height)}px`);
    root.setProperty("--app-top", `${Math.round(viewport.offsetTop)}px`);
  } else {
    root.removeProperty("--app-height");
    root.removeProperty("--app-top");
  }
  map.invalidateSize();
}

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncAppViewport);
  window.visualViewport.addEventListener("scroll", syncAppViewport);
}
window.addEventListener("orientationchange", () => setTimeout(syncAppViewport, 250));
syncAppViewport();

window.addEventListener("resize", () => {
  map.invalidateSize();
  if (!routeLine || state.nav.active || state.closing) return;
  const bounds = routeLine.getBounds();
  if (state.destination) bounds.extend([state.destination.lat, state.destination.lng]);
  if (state.routeStart) bounds.extend([state.routeStart.lat, state.routeStart.lng]);
  else if (state.gps) bounds.extend([state.gps.lat, state.gps.lng]);
  map.fitBounds(bounds, { padding: window.innerWidth < 800 ? [48, 48] : [72, 72], maxZoom: 16 });
});

if (window.speechSynthesis) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.addEventListener("voiceschanged", () => window.speechSynthesis.getVoices());
}

applyStaticI18n();
syncPanelToggle();
load();
state.settings.voice = true;
els.defaultRadius.value = String(state.settings.defaultRadius);
els.radiusReadout.textContent = formatDistance(state.settings.defaultRadius, { precise: true });
els.voiceToggle.checked = true;
syncVoiceButton();
els.routeProvider.value = state.settings.provider;
syncSimButtons();
syncModeButtons();
renderAvoidList();
drawClosures();
syncClosureUi();
renderList();
syncMarkers();
if (state.places.length) {
  const bounds = L.latLngBounds(state.places.map((place) => [place.lat, place.lng]));
  map.fitBounds(bounds.pad(0.4), { maxZoom: 16 });
}
function usesMph(lat, lng) {
  return lat > 24 && lat < 49.4 && lng > -125 && lng < -66.9;
}

function speedFromKmh(kmh, lat, lng) {
  return usesMph(lat, lng) ? Math.max(5, Math.round(kmh / 1.609344 / 5) * 5) : Math.round(kmh);
}

function speedUnit(lat, lng) {
  return usesMph(lat, lng) ? t("speed.mph") : t("speed.kmh");
}

function estimateSpeed(roadClass, use, lat, lng) {
  const kind = String(roadClass || "").replace("_link", "");
  const mph = usesMph(lat, lng);
  const table = mph
    ? { motorway: 55, trunk: 45, primary: 35, secondary: 35, tertiary: 30, unclassified: 25, residential: 25, living_street: 15, service_other: 15, service: 15 }
    : { motorway: 110, trunk: 90, primary: 70, secondary: 60, tertiary: 50, unclassified: 50, residential: 30, living_street: 20, service_other: 20, service: 20 };
  let value = table[kind] || (mph ? 25 : 40);
  const inPittsburgh = lat > 40.37 && lat < 40.5 && lng > -80.09 && lng < -79.87;
  if (inPittsburgh && !["motorway", "trunk"].includes(kind)) value = Math.min(value, 25);
  if (use === "ramp" || use === "turn_channel" || String(roadClass).endsWith("_link")) value = Math.max(mph ? 25 : 40, value - (mph ? 15 : 20));
  if (["alley", "driveway", "parking_aisle", "drive_through"].includes(use)) value = mph ? 10 : 15;
  if (use === "living_street") value = mph ? 15 : 20;
  return value;
}

function parseMaxspeed(raw, lat, lng) {
  const text = String(raw || "").trim().toLowerCase();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!value) return null;
  const kmh = match[2] === "mph" ? value * 1.609344 : value;
  return speedFromKmh(kmh, lat, lng);
}

function encodePolyline6(coords) {
  let out = "";
  let prevLat = 0;
  let prevLng = 0;
  const push = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lat, lng] of coords) {
    const a = Math.round(lat * 1e6);
    const b = Math.round(lng * 1e6);
    push(a - prevLat);
    push(b - prevLng);
    prevLat = a;
    prevLng = b;
  }
  return out;
}

async function traceRouteEdges(shape, match) {
  const response = await fetch("https://valhalla1.openstreetmap.de/trace_attributes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      encoded_polyline: shape,
      costing: "auto",
      shape_match: match,
      filters: {
        attributes: ["edge.speed_limit", "edge.names", "edge.road_class", "edge.use", "edge.begin_shape_index", "edge.end_shape_index", "edge.bridge", "edge.tunnel", "edge.traffic_signal", "node.traffic_signal", "node.stop_impact", "node.intersecting_edge.road_class", "node.intersecting_edge.use", "shape"],
        action: "include",
      },
    }),
    signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
  });
  const data = await response.json();
  if (!Array.isArray(data.edges) || !data.edges.length) throw new Error("no edges");
  return data;
}

async function fetchRouteSpeedEdges(route) {
  const total = route.cum[route.cum.length - 1] || 0;
  const chunkSize = 150000;
  const edges = [];
  let start = 0;
  while (start < route.coords.length - 1) {
    let end = start + 1;
    while (end < route.coords.length - 1 && route.cum[end] - route.cum[start] < chunkSize) end += 1;
    const whole = start === 0 && end === route.coords.length - 1;
    const shape = whole && route.shape ? route.shape : encodePolyline6(route.coords.slice(start, end + 1));
    let data;
    try {
      data = await traceRouteEdges(shape, route.shape ? "edge_walk" : "map_snap");
    } catch (error) {
      if (!route.shape) throw error;
      data = await traceRouteEdges(shape, "map_snap");
    }
    const traced = data.shape ? decodePolyline(data.shape, 6) : route.coords.slice(start, end + 1);
    const tracedCum = cumulativeDistances(traced);
    const tracedTotal = tracedCum[tracedCum.length - 1] || 1;
    const span = (route.cum[end] - route.cum[start]) || total;
    const toAlong = (index) => route.cum[start] + ((tracedCum[index] || 0) / tracedTotal) * span;
    for (const edge of data.edges) {
      const [lat, lng] = traced[edge.begin_shape_index] || traced[0];
      const limit = Number(edge.speed_limit);
      const known = Number.isFinite(limit) && limit > 0 && limit < 250;
      const names = Array.isArray(edge.names) ? edge.names : [];
      edges.push({
        from: toAlong(edge.begin_shape_index),
        to: toAlong(edge.end_shape_index),
        names,
        name: names[0] || "",
        ramp: edge.use === "ramp",
        roadClass: edge.road_class,
        use: edge.use,
        grade: Boolean(edge.bridge || edge.tunnel),
        edgeSignal: Boolean(edge.traffic_signal),
        nodeSignal: Boolean(edge.end_node?.traffic_signal),
        impact: edge.end_node?.stop_impact || 0,
        crossing: (edge.end_node?.intersecting_edges || [])
          .filter((other) => ["road", "ramp", "turn_channel", "living_street"].includes(other.use))
          .map((other) => other.road_class),
        speed: known ? speedFromKmh(limit, lat, lng) : estimateSpeed(edge.road_class, edge.use, lat, lng),
        estimated: !known,
        lat,
        lng,
      });
    }
    start = end;
  }
  return edges;
}

function loadRouteEdges(route) {
  if (!route.edgesPromise) {
    route.edgesPromise = fetchRouteSpeedEdges(route).catch((error) => {
      route.edgesPromise = null;
      throw error;
    });
  }
  return route.edgesPromise;
}

function sameSpeedStreet(a, b) {
  return Boolean(a && b && a.names.some((name) => b.names.includes(name)));
}

function mergeSpeedEdges(edges) {
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (!edge.estimated || !edge.name) continue;
    let donor = null;
    for (let j = i - 1; j >= 0 && sameSpeedStreet(edges[j], edge); j -= 1) {
      if (!edges[j].estimated) { donor = edges[j]; break; }
    }
    if (!donor) {
      for (let j = i + 1; j < edges.length && sameSpeedStreet(edges[j], edge); j += 1) {
        if (!edges[j].estimated) { donor = edges[j]; break; }
      }
    }
    if (donor) {
      edge.speed = donor.speed;
      edge.estimated = false;
    }
  }
  const merged = [];
  for (const edge of edges) {
    const last = merged[merged.length - 1];
    const same = last && (sameSpeedStreet(last, edge) || (!last.name && !edge.name && last.ramp === edge.ramp));
    if (same && last.speed === edge.speed && last.estimated === edge.estimated) {
      last.to = edge.to;
      continue;
    }
    if (last && !edge.name && edge.to - edge.from < 30) {
      last.to = edge.to;
      continue;
    }
    merged.push({ ...edge });
  }
  return merged;
}

async function loadRouteSpeeds(route) {
  if (!route || state.settings.mode === "foot" || state.settings.provider === "mock") return;
  if (route.speeds || route.speedsLoading) {
    renderRouteSpeedList();
    return;
  }
  route.speedsLoading = true;
  route.speedsFailed = false;
  renderRouteSpeedList();
  try {
    route.speeds = mergeSpeedEdges(await loadRouteEdges(route));
  } catch {
    route.speedsFailed = true;
  } finally {
    route.speedsLoading = false;
  }
  if (state.nav.route !== route) return;
  renderRouteSpeedList();
  scheduleStreetSpeeds();
  if (state.nav.active && route.speeds) {
    const guide = state.gps || state.routeStart;
    if (guide) renderSpeedPanel(route, nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum));
  }
}

function speedStreetName(item) {
  return item.name || (item.ramp ? t("speed.ramp") : t("speed.unnamed"));
}

function speedText(item) {
  return `${item.estimated ? "~" : ""}${item.speed} ${speedUnit(item.lat, item.lng)}`;
}

function renderRouteSpeedList() {
  const route = state.nav.route;
  const show = Boolean(route && state.settings.mode !== "foot" && (route.speeds || route.speedsLoading || route.speedsFailed));
  speedUi.box.hidden = !show;
  if (!show) return;
  const key = `${currentLang}:${route.speeds ? "ready" : route.speedsLoading ? "loading" : "failed"}`;
  if (speedState.listedRoute === route && speedState.listedKey === key) return;
  speedState.listedRoute = route;
  speedState.listedKey = key;
  speedUi.list.replaceChildren();
  if (!route.speeds) {
    speedUi.title.textContent = t(route.speedsLoading ? "speed.loading" : "speed.unavailable");
    return;
  }
  const rows = route.speeds.filter((item) => item.to - item.from >= 40 || route.speeds.length < 4);
  const shown = rows.length ? rows : route.speeds;
  speedUi.title.textContent = t("speed.list", { n: shown.length });
  for (const item of shown) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const name = document.createElement("span");
    name.textContent = speedStreetName(item);
    const meta = document.createElement("small");
    meta.textContent = [formatDistance(item.to - item.from), item.estimated ? t("speed.estimated") : ""].filter(Boolean).join(" · ");
    name.append(meta);
    const badge = document.createElement("b");
    badge.className = item.estimated ? "speed-badge estimated" : "speed-badge";
    badge.textContent = speedText(item);
    button.append(name, badge);
    button.addEventListener("click", () => {
      const mid = pointAlongRoute(route, (item.from + item.to) / 2);
      map.setView([mid.lat, mid.lng], 17);
    });
    row.append(button);
    speedUi.list.append(row);
  }
}

function measureTravelSpeed(fix, time) {
  const accuracy = Math.max(3, Number(fix.accuracy) || 50);
  const samples = travelSpeed.samples.filter((sample) => time - sample.time <= 8000);
  samples.push({ lat: fix.lat, lng: fix.lng, accuracy, time });
  travelSpeed.samples = samples;
  let mps;
  if (Number.isFinite(fix.speed) && fix.speed >= 0) {
    mps = fix.speed;
  } else {
    const first = samples.find((sample) => time - sample.time <= 5000) || samples[0];
    const seconds = (time - first.time) / 1000;
    if (seconds < 1.5) {
      if (travelSpeed.mps == null) setTravelSpeed(0);
      return;
    }
    const moved = distanceMeters(first.lat, first.lng, fix.lat, fix.lng);
    const noise = Math.max(4, Math.min(accuracy, first.accuracy));
    mps = moved > noise ? moved / seconds : 0;
    if (mps > 70) return;
  }
  if (mps < 0.5) mps = 0;
  const previous = travelSpeed.mps;
  if (previous != null && mps > 0 && previous > 0 && Date.now() - travelSpeed.at < 4000) mps = previous * 0.3 + mps * 0.7;
  setTravelSpeed(mps);
}

function setTravelSpeed(mps) {
  travelSpeed.mps = Number.isFinite(mps) ? Math.max(0, mps) : 0;
  travelSpeed.at = Date.now();
  clearTimeout(travelSpeed.timer);
  if (travelSpeed.mps > 0 && !state.sim.active) {
    travelSpeed.timer = setTimeout(() => setTravelSpeed(0), 8000);
  }
  renderTravelSpeed();
}

function renderTravelSpeed() {
  const gps = state.gps;
  const limit = speedState.limit;
  const showMeter = Boolean(gps) && travelSpeed.mps != null;
  speedUi.meter.hidden = !showMeter;
  speedUi.sign.hidden = !limit;
  speedUi.panel.hidden = !showMeter && !limit;
  if (!showMeter) return;
  const { lat, lng } = limit || gps;
  const mph = usesMph(lat, lng);
  const value = travelSpeed.mps * (mph ? 2.236936 : 3.6);
  const shown = value > 0 && value < 10 && state.settings.mode === "foot" ? value.toFixed(1) : String(Math.round(value));
  const unit = speedUnit(lat, lng);
  speedUi.meterValue.textContent = shown;
  speedUi.meterUnit.textContent = unit;
  speedUi.meter.setAttribute("aria-label", t("speed.yours", { speed: `${shown} ${unit}` }));
  speedUi.meter.classList.toggle("over", Boolean(limit) && value > limit.speed + 3);
}

function clearSpeedLimit() {
  speedState.limit = null;
  speedState.panelKey = "";
  renderTravelSpeed();
}

function renderSpeedPanel(route, proj) {
  const speeds = route?.speeds;
  if (!state.nav.active || state.settings.mode === "foot" || !speeds?.length || proj.distance > 60) {
    clearSpeedLimit();
    return;
  }
  const item = speeds.find((entry) => proj.along <= entry.to) || speeds[speeds.length - 1];
  speedState.limit = item;
  renderTravelSpeed();
  const key = `${currentLang}|${item.name}|${item.speed}|${item.estimated}`;
  if (key === speedState.panelKey) return;
  speedState.panelKey = key;
  speedUi.value.textContent = `${item.estimated ? "~" : ""}${item.speed}`;
  speedUi.unit.textContent = speedUnit(item.lat, item.lng);
  speedUi.sign.classList.toggle("estimated", item.estimated);
}

function scheduleStreetSpeeds() {
  if (speedState.timer) return;
  speedState.timer = setTimeout(() => {
    speedState.timer = 0;
    refreshStreetSpeeds();
  }, 500);
}

function loadSpeedTile(x, y) {
  const key = `${x}:${y}`;
  if (speedTiles.has(key)) return speedTiles.get(key);
  const size = 0.01;
  const box = [x * size, y * size, (x + 1) * size, (y + 1) * size].map((v) => v.toFixed(4)).join(",");
  const query = `[out:json][timeout:15];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"](${box});out tags geom;`;
  const promise = (async () => {
    for (const endpoint of ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
        });
        if (!response.ok) continue;
        const data = await response.json();
        const streets = (data.elements || []).filter((way) => way.geometry?.length > 1).map((way) => {
          const tags = way.tags || {};
          const line = way.geometry.map((p) => ({ lat: p.lat, lng: p.lon }));
          const { lat, lng } = line[0];
          const known = parseMaxspeed(tags.maxspeed || tags["maxspeed:forward"] || tags["maxspeed:backward"], lat, lng);
          return {
            id: way.id,
            line,
            lat,
            lng,
            name: tags.name || tags.ref || "",
            ramp: tags.highway.endsWith("_link"),
            speed: known || estimateSpeed(tags.highway, tags.highway.endsWith("_link") ? "ramp" : "", lat, lng),
            estimated: !known,
          };
        });
        const knownByName = new Map();
        for (const street of streets) if (!street.estimated && street.name) knownByName.set(street.name, street.speed);
        for (const street of streets) {
          if (street.estimated && knownByName.has(street.name)) {
            street.speed = knownByName.get(street.name);
            street.estimated = false;
          }
        }
        return streets;
      } catch {
        // Try the next mirror.
      }
    }
    throw new Error("street speeds unavailable");
  })().catch((error) => {
    speedTiles.delete(key);
    speedState.retryAt = Date.now() + 20000;
    throw error;
  });
  speedTiles.set(key, promise);
  if (speedTiles.size > 40) speedTiles.delete(speedTiles.keys().next().value);
  return promise;
}

function speedPopup(item) {
  return `<strong>${escapeHtml(speedStreetName(item))}</strong><br>${escapeHtml(speedText(item))} · ${escapeHtml(t(item.estimated ? "speed.estimated" : "speed.posted"))}`;
}

function addSpeedLabel(lat, lng, item, onRoute) {
  const marker = L.marker([lat, lng], {
    icon: L.divIcon({
      className: "speed-label-icon",
      html: `<span class="speed-label${item.estimated ? " estimated" : ""}${onRoute ? " on-route" : ""}">${item.estimated ? "~" : ""}${item.speed}</span>`,
      iconSize: [30, 22],
      iconAnchor: [15, 11],
    }),
    pane: "speedPane",
    keyboard: false,
    zIndexOffset: onRoute ? 680 : 500,
    interactive: false,
  });
  speedLayer.addLayer(marker);
}

async function refreshStreetSpeeds() {
  const request = ++speedState.request;
  const zoom = map.getZoom();
  const bounds = map.getBounds();
  const route = routeLine ? state.nav.route : null;
  const wantStreets = speedState.enabled && !state.nav.active && zoom >= 15;
  let streets = [];
  if (wantStreets && Date.now() >= speedState.retryAt) {
    const tiles = [];
    for (let x = Math.floor(bounds.getSouth() / 0.01); x <= Math.floor(bounds.getNorth() / 0.01); x += 1) {
      for (let y = Math.floor(bounds.getWest() / 0.01); y <= Math.floor(bounds.getEast() / 0.01); y += 1) tiles.push([x, y]);
    }
    if (tiles.length <= 9) {
      const results = await Promise.allSettled(tiles.map(([x, y]) => loadSpeedTile(x, y)));
      if (request !== speedState.request) return;
      const unique = new Map();
      for (const result of results) {
        if (result.status === "fulfilled") for (const street of result.value) unique.set(street.id, street);
      }
      streets = [...unique.values()];
    }
  }
  speedState.streets = streets;
  speedLayer.clearLayers();
  if (!speedState.enabled) return;

  const placed = [];
  const gap = zoom >= 17 ? 70 : 60;
  const free = (lat, lng, spacing) => {
    const point = map.latLngToContainerPoint([lat, lng]);
    if (placed.some((other) => Math.abs(other.x - point.x) < spacing && Math.abs(other.y - point.y) < spacing * 0.7)) return false;
    placed.push(point);
    return true;
  };

  if (route && !state.nav.active) {
    for (const end of [route.coords[0], route.coords[route.coords.length - 1]]) placed.push(map.latLngToContainerPoint(end));
  }
  if (route?.speeds && state.settings.mode !== "foot") {
    const minAlong = state.nav.active ? (state.nav.progress?.along || 0) + 25 : 0;
    const view = bounds.pad(0.3);
    for (const item of route.speeds) {
      if (item.to < minAlong) continue;
      const length = item.to - item.from;
      let along = item.from + length / 2;
      if (state.nav.active) {
        const first = item.from + Math.min(40, length / 2);
        along = minAlong <= first ? first : first + Math.ceil((minAlong - first) / 250) * 250;
      }
      if (along > item.to) continue;
      const point = pointAlongRoute(route, along);
      if (view.contains([point.lat, point.lng]) && free(point.lat, point.lng, gap)) addSpeedLabel(point.lat, point.lng, item, true);
    }
  }

  const named = new Set();
  const ordered = streets.filter((street) => street.name).sort((a, b) => Number(a.estimated) - Number(b.estimated) || b.line.length - a.line.length);
  for (const street of ordered) {
    if (placed.length > 80) break;
    const label = `${street.name}|${street.speed}`;
    if (named.has(label)) continue;
    const visible = street.line.filter((p) => bounds.contains([p.lat, p.lng]));
    if (!visible.length) continue;
    const index = Math.min(street.line.length - 2, street.line.indexOf(visible[Math.floor(visible.length / 2)]));
    const a = street.line[index];
    const b = street.line[index + 1];
    const lat = (a.lat + b.lat) / 2;
    const lng = (a.lng + b.lng) / 2;
    if (!bounds.contains([lat, lng]) || !free(lat, lng, gap)) continue;
    named.add(label);
    addSpeedLabel(lat, lng, street, false);
  }
}

function showStreetSpeedAt(latlng) {
  if (!speedState.enabled || state.nav.active) return;
  const metersPerPixel = (40075016 * Math.cos((latlng.lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);
  const reach = Math.max(12, metersPerPixel * 14);
  const route = routeLine ? state.nav.route : null;
  if (route?.speeds) {
    const proj = nearestOnRoute(latlng.lat, latlng.lng, route.coords, route.cum);
    if (proj.distance <= reach) {
      const item = route.speeds.find((entry) => proj.along <= entry.to) || route.speeds[route.speeds.length - 1];
      L.popup().setLatLng(latlng).setContent(speedPopup(item)).openOn(map);
      return;
    }
  }
  let best = null;
  let bestDistance = reach;
  for (const street of speedState.streets) {
    const hit = closestPointOnLine(latlng.lat, latlng.lng, street.line);
    if (hit && hit.distance < bestDistance) {
      best = street;
      bestDistance = hit.distance;
    }
  }
  if (best) L.popup().setLatLng(latlng).setContent(speedPopup(best)).openOn(map);
}

speedState.enabled = state.settings.speeds !== false;
speedUi.toggle.checked = speedState.enabled;
speedUi.toggle.addEventListener("change", () => {
  speedState.enabled = speedUi.toggle.checked;
  state.settings.speeds = speedState.enabled;
  persist();
  refreshStreetSpeeds();
});
scheduleStreetSpeeds();

function pinAddressTokens(text) {
  return cleanAddressQuery(text)
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => ADDRESS_WORDS[word] || word);
}

function splitAddress(text) {
  const tokens = pinAddressTokens(text);
  const types = ["street", "avenue", "road", "drive", "boulevard", "lane", "court", "place", "parkway", "highway", "circle", "terrace", "square", "way", "trail", "alley"];
  const noise = ["pa", "pennsylvania", "usa", "us", "united", "states", "america", "city", "of", "the", "borough", "township", "twp", "municipality", "county", "greater", "apt", "unit", "suite"];
  let cut = tokens.findIndex((word, i) => i >= 2 && types.includes(word));
  const typed = cut >= 0;
  if (cut < 0) {
    const first = cleanAddressQuery(text).split(",")[0];
    cut = pinAddressTokens(first).length - 1;
  } else if (["north", "south", "east", "west"].includes(tokens[cut + 1])) {
    cut += 1;
  }
  const street = tokens.slice(0, cut + 1);
  const rest = tokens.slice(cut + 1).filter((word) => !noise.includes(word) && !/^\d{5}$/.test(word));
  return { tokens, street, rest, typed, numbered: /^\d+[a-z]?$/.test(tokens[0] || "") };
}

function addressesMatch(a, b) {
  if (!a || !b) return false;
  const left = splitAddress(a);
  const right = splitAddress(b);
  if (!left.tokens.length || !right.tokens.length) return false;
  if (left.tokens.join(" ") === right.tokens.join(" ")) return true;
  if (!left.numbered || !right.numbered) return false;
  if (left.street.join(" ") !== right.street.join(" ")) {
    const [shorter, longer] = left.tokens.length <= right.tokens.length ? [left, right] : [right, left];
    return !shorter.typed && !longer.typed && shorter.tokens.length >= 2 && !shorter.rest.length
      && shorter.tokens.every((word, i) => longer.tokens[i] === word);
  }
  if (!left.rest.length || !right.rest.length) return true;
  const shared = left.rest.filter((word) => right.rest.includes(word));
  const generic = ["north", "south", "east", "west", "upper", "lower", "new", "mount", "mt"];
  return shared.some((word) => !generic.includes(word)) || (shared.length > 0 && (shared.length === left.rest.length || shared.length === right.rest.length));
}

function placeMatchesAddress(place, text) {
  if (addressesMatch(place.address, text)) return true;
  if (!addressesMatch(place.name, text)) return false;
  return !place.address || !splitAddress(place.name).numbered;
}

function placesForAddress(text) {
  if (String(text || "").trim().length < 3) return [];
  return state.places.filter((place) => placeMatchesAddress(place, text));
}

function destinationAddress(dest) {
  const name = dest.name || dest.title || "";
  if (!dest.subtitle || dest.source === "saved" || dest.source === "gps") return name;
  const extra = String(dest.subtitle).split(" · ").filter((part) => part && part !== t("search.address") && part !== t("search.coordinates") && part !== t("search.approximate") && !/ County$/.test(part));
  return [name, ...extra].join(", ").replace(/\bCity Of /i, "").slice(0, 160);
}

function placesForDestination(dest) {
  if (!dest) return [];
  const target = dest.address || dest.name;
  const targetNumber = splitAddress(target).numbered ? splitAddress(target).tokens[0] : "";
  return state.places.filter((place) => {
    if (dest.placeId && place.id === dest.placeId) return true;
    const distance = distanceMeters(place.lat, place.lng, dest.lat, dest.lng);
    const stored = place.address || place.name;
    const parsed = splitAddress(stored);
    if (distance < 1500 && placeMatchesAddress(place, target)) return true;
    const otherNumber = parsed.numbered && targetNumber && parsed.tokens[0] !== targetNumber;
    if (distance < 1500 && !otherNumber && dest.typed && placeMatchesAddress(place, dest.typed)) return true;
    if (otherNumber) return false;
    return distance <= (place.address ? 12 : 30);
  });
}

function currentAddressText() {
  return els.addressSearch.value.trim();
}

function addressPinContext() {
  const text = currentAddressText();
  const dest = state.destination;
  if (dest && (text === dest.name || !text)) {
    return { text: dest.address || dest.name, dest, matches: placesForDestination(dest) };
  }
  if (text.length < 3 || text === addrPin.dismissed) return null;
  return { text, dest: null, matches: placesForAddress(text) };
}

function setAddrPinStatus(text) {
  addrPin.status.textContent = text;
  addrPin.status.hidden = !text;
}

function renderNavPin() {
  const matches = placesForDestination(state.destination);
  addrPin.nav.hidden = !matches.length;
  addrPin.nav.textContent = matches.length ? t("addrPin.nav", { pin: matches.map((place) => place.pin).join(" / ") }) : "";
}

function renderAddressPin() {
  renderNavPin();
  const context = addressPinContext();
  const canSave = Boolean(context && (context.dest || (context.text.length >= 5 && /\d/.test(cleanAddressQuery(context.text)))));
  const editing = context?.matches.find((place) => place.id === addrPin.editingId) || null;
  const show = Boolean(context && (context.matches.length || canSave));
  addrPin.box.hidden = !show;
  if (!show) {
    addrPin.key = "";
    return;
  }
  const key = JSON.stringify([currentLang, context.text, canSave, editing?.id, context.matches.map((p) => [p.id, p.pin, p.name, p.address])]);
  if (key === addrPin.key) return;
  addrPin.key = key;
  addrPin.box.classList.toggle("has-pin", context.matches.length > 0);
  addrPin.found.hidden = !context.matches.length;
  addrPin.found.replaceChildren(...context.matches.map((place) => {
    const row = document.createElement("div");
    row.className = "address-pin-item";
    const copy = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = `${t("addrPin.saved")} · ${place.name}`;
    const code = document.createElement("strong");
    code.textContent = place.pin;
    copy.append(label, code);
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "text-btn";
    edit.textContent = t("addrPin.edit");
    edit.addEventListener("click", () => {
      addrPin.editingId = addrPin.editingId === place.id ? null : place.id;
      addrPin.input.value = addrPin.editingId ? place.pin : "";
      setAddrPinStatus("");
      renderAddressPin();
      if (addrPin.editingId) addrPin.input.focus();
    });
    row.append(copy, edit);
    return row;
  }));
  addrPin.form.hidden = !(editing || (!context.matches.length && canSave));
  addrPin.label.textContent = t(editing ? "addrPin.change" : "addrPin.add");
}

addrPin.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (addrPin.busy) return;
  const pin = addrPin.input.value.trim().slice(0, 32);
  const context = addressPinContext();
  if (!context) return;
  if (!pin) {
    setAddrPinStatus(t("form.needPin"));
    return;
  }
  const existing = context.matches.find((place) => place.id === addrPin.editingId);
  if (existing) {
    const before = { pin: existing.pin, updatedAt: existing.updatedAt };
    Object.assign(existing, { pin, updatedAt: new Date().toISOString() });
    if (!persist()) {
      Object.assign(existing, before);
      setAddrPinStatus(t("form.saveFailed"));
      return;
    }
  } else {
    let dest = context.dest;
    let address = context.text;
    if (!dest) {
      addrPin.busy = true;
      addrPin.save.disabled = true;
      setAddrPinStatus(t("addrPin.saving"));
      const found = await searchPlaces(context.text, { explicit: true }).then((list) => list[0]).catch(() => null);
      addrPin.busy = false;
      addrPin.save.disabled = false;
      if (!found) {
        setAddrPinStatus(t("newAddr.none"));
        return;
      }
      selectDestination({ ...found, typed: context.text });
      dest = state.destination;
      const resolved = dest.address || dest.name;
      address = addressesMatch(resolved, context.text) ? resolved : context.text;
    }
    const now = new Date().toISOString();
    const place = {
      id: crypto.randomUUID(),
      name: String(dest.name || address).slice(0, 80),
      address: address.slice(0, 160),
      pin,
      notes: "",
      lat: dest.lat,
      lng: dest.lng,
      radius: null,
      createdAt: now,
      updatedAt: now,
    };
    state.places.push(place);
    if (!persist()) {
      state.places.pop();
      setAddrPinStatus(t("form.saveFailed"));
      return;
    }
    dest.placeId = place.id;
  }
  addrPin.editingId = null;
  addrPin.input.value = "";
  renderList();
  refreshPositionUi();
  setAddrPinStatus(t("addrPin.done"));
});
renderAddressPin();

startGps();
setTimeout(() => map.invalidateSize(), 150);
