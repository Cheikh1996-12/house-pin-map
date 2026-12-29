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
  newAddress: document.getElementById("new-address"),
  newAddressGo: document.getElementById("new-address-go"),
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
  avoidSearch: document.getElementById("avoid-search"),
  avoidAdd: document.getElementById("avoid-add"),
  avoidCurrent: document.getElementById("avoid-current"),
  avoidClosed: document.getElementById("avoid-closed"),
  avoidResults: document.getElementById("avoid-results"),
  avoidList: document.getElementById("avoid-list"),
  avoidFinish: document.getElementById("avoid-finish"),
  avoidCancel: document.getElementById("avoid-cancel"),
  avoidDrawActions: document.getElementById("avoid-draw-actions"),
  avoidHint: document.getElementById("avoid-hint"),
};

const map = L.map("map", { zoomControl: false }).setView([20, 0], 2);
L.control.zoom({ position: "topright" }).addTo(map);
map.createPane("addressPane").style.zIndex = 410;
map.createPane("routePane").style.zIndex = 450;
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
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
let turnSignMarker = null;
let routeControlMarkers = [];
let routeControlRequest = 0;
let cityControlMarkers = [];
let cityControls = null;
let cityControlsPromise = null;
let visibleAddressMarkers = [];
let visibleAddressRequest = 0;
let startSearchTimer = null;
let startSearchAbort = null;
let searchTimer = null;
let searchAbort = null;
let avoidSearchTimer = null;
let avoidSearchAbort = null;
let lastAvoidRoute = null;
let closureDraft = [];
let closureLabel = "";
let closureDraftLayer = null;
let closureLayer = null;

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function formatDistance(meters) {
  if (meters == null || !Number.isFinite(meters)) return "—";
  if (meters < 1000) return `${Math.round(meters)} ${t("unit.m")}`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} ${t("unit.km")}`;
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
  const latStr = Number(lat).toFixed(6);
  const lngStr = Number(lng).toFixed(6);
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
  els.pin.value = place.pin;
  els.notes.value = place.notes || "";
  els.radius.value = place.radius || "";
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
    radius = Number(els.radius.value);
    if (!Number.isFinite(radius) || radius < 10 || radius > 500) {
      return { error: t("form.badRadius") };
    }
  }
  return { value: { name, pin, notes, lat, lng, radius } };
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
    const bits = [t("place.radius", { n: placeRadius(place) })];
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
  return t("arrival.detail", { distance: formatDistance(match.distance), n: pos ? Math.round(pos.accuracy) : 0 });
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
    els.gpsStatus.append(strong, document.createTextNode(` · ${t("gps.accurate", { n: accuracy })}`));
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
    els.nearestStatus.textContent = t("status.nearWeak", { name: lead.place.name, distance: formatDistance(lead.distance), n: Math.round(pos.accuracy) });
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
  if (state.nav.active && startMarker) showStartMarker();
  if (state.nav.active && state.nav.follow) {
    const driving = state.settings.mode !== "foot";
    const followLat = driving && carMotion.lat != null ? carMotion.lat : ll[0];
    const followLng = driving && carMotion.lng != null ? carMotion.lng : ll[1];
    keepRouteInView(followLat, followLng, !driving);
  }
  refreshPositionUi();
}

const GPS_OPTIONS = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
const gpsFilter = { lat: null, lng: null, variance: 0, time: 0, accuracy: Infinity, rejected: 0, samples: [], speed: 0, heading: null, last: null };
let gpsWatchId = null;
let gpsLastSeen = 0;
let startAddressFix = null;
let startAddressPending = false;
let previewGpsOrigin = null;

function resetGpsFilter() {
  Object.assign(gpsFilter, { lat: null, lng: null, variance: 0, time: 0, accuracy: Infinity, rejected: 0, samples: [], speed: 0, heading: null, last: null });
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
  });
  return { ...fix, accuracy };
}

function weightedGpsCenter(samples) {
  const average = (list) => {
    let total = 0;
    let lat = 0;
    let lng = 0;
    for (const sample of list) {
      const weight = 1 / (sample.accuracy * sample.accuracy);
      total += weight;
      lat += sample.lat * weight;
      lng += sample.lng * weight;
    }
    return { lat: lat / total, lng: lng / total, total };
  };
  const best = Math.min(...samples.map((sample) => sample.accuracy));
  const good = samples.filter((sample) => sample.accuracy <= Math.max(best * 2, best + 8));
  const first = average(good);
  const kept = good.filter((sample) => distanceMeters(first.lat, first.lng, sample.lat, sample.lng) <= Math.max(sample.accuracy * 2, 12));
  const center = average(kept.length ? kept : good);
  const spread = Math.sqrt(kept.reduce((sum, sample) => sum + distanceMeters(center.lat, center.lng, sample.lat, sample.lng) ** 2, 0) / Math.max(1, kept.length));
  const accuracy = Math.max(3, Math.min(best, Math.max(Math.sqrt(1 / center.total), spread, best * 0.6)));
  return { lat: center.lat, lng: center.lng, accuracy, count: kept.length };
}

function moveGpsPoint(lat, lng, heading, meters) {
  const rad = (heading * Math.PI) / 180;
  return {
    lat: lat + (meters * Math.cos(rad)) / 110540,
    lng: lng + (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180)),
  };
}

function filterGpsFix(fix, time) {
  const accuracy = Math.max(3, Number(fix.accuracy) || 50);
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
  gpsFilter.last = { lat: fix.lat, lng: fix.lng, time };
  const reported = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : null;
  const speed = reported ?? (step > accuracy * 1.5 + 3 ? step / stepTime : 0);
  let heading = Number.isFinite(fix.heading) && speed > 0.8 ? fix.heading : null;
  if (heading == null && speed > 0.8 && step > Math.max(4, accuracy)) {
    heading = bearingDegrees(previous.lat, previous.lng, fix.lat, fix.lng);
  }
  const moving = speed > 0.9 || jump > Math.max(accuracy, gpsFilter.accuracy) * 1.8 + 5;

  if (!moving) {
    gpsFilter.samples = gpsFilter.samples.filter((sample) => time - sample.time < 20000);
    gpsFilter.samples.push({ lat: fix.lat, lng: fix.lng, accuracy, time });
    if (gpsFilter.samples.length > 20) gpsFilter.samples.shift();
    const center = weightedGpsCenter(gpsFilter.samples);
    Object.assign(gpsFilter, {
      lat: center.lat,
      lng: center.lng,
      accuracy: center.accuracy,
      variance: center.accuracy * center.accuracy,
      time,
      speed: 0,
    });
    return { ...fix, lat: center.lat, lng: center.lng, accuracy: center.accuracy, speed: reported ?? 0 };
  }

  gpsFilter.samples = [{ lat: fix.lat, lng: fix.lng, accuracy, time }];
  const dt = Math.max(elapsed, 0.2);
  if (gpsFilter.speed > 0.9 && gpsFilter.heading != null) {
    const predicted = moveGpsPoint(gpsFilter.lat, gpsFilter.lng, gpsFilter.heading, gpsFilter.speed * Math.min(dt, 3));
    gpsFilter.lat = predicted.lat;
    gpsFilter.lng = predicted.lng;
  }
  const drift = Math.max(speed, 2) * 0.8 + 2;
  gpsFilter.variance += dt * drift * drift + (gpsFilter.speed > 0.9 ? 0 : jump * jump * 0.25);
  const gain = gpsFilter.variance / (gpsFilter.variance + accuracy * accuracy);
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
  const time = position.timestamp || Date.now();
  gpsLastSeen = Date.now();
  if (gpsFilter.lat != null && time <= gpsFilter.time) return;
  const fix = filterGpsFix({ lat: latitude, lng: longitude, accuracy, heading, speed }, time);
  if (fix) applyGpsFix(fix);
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

async function preciseGpsFix({ target = 10, wait = 8000 } = {}) {
  if (state.sim.active || !("geolocation" in navigator) || !window.isSecureContext) return state.gps;
  if (gpsErrorKey === "gps.denied") return state.gps;
  const settled = () => {
    if (!state.gps || gpsFilter.lat == null || Date.now() - gpsFilter.time > 4000) return false;
    if (gpsFilter.speed > 0.9) return state.gps.accuracy <= Math.max(target, 15);
    return state.gps.accuracy <= target && gpsFilter.samples.length >= 3;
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
      if (gpsFilter.samples.length >= 5 && Date.now() - improvedAt > 3000 && Date.now() - started > 4000) break;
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
  const turn = step.turn || turnFromText(step.instructionEn || step.instruction);
  if (street && distance >= 15) {
    if (turn === "left") return t("nav.speakLeft", { street, meters: distance });
    if (turn === "right") return t("nav.speakRight", { street, meters: distance });
    if (turn === "uturn") return t("nav.speakUturn", { street, meters: distance });
    return t("nav.speakStraight", { street, meters: distance });
  }
  if (street && turn === "left") return t("nav.speakLeftNow", { street });
  if (street && turn === "right") return t("nav.speakRightNow", { street });
  if (distance >= 15) return t("nav.speakMeters", { instruction: step.instruction, meters: distance });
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
    .filter((place) => place.name.toLowerCase().includes(q) || (place.notes || "").toLowerCase().includes(q))
    .slice(0, 4)
    .map((place) => ({
      title: place.name,
      subtitle: t("search.savedHouse"),
      name: place.name,
      lat: place.lat,
      lng: place.lng,
      source: "saved",
    }));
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
  if (cityControls && !keepControls) renderPittsburghCityControls();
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
  const distance = Math.max(0, Math.round(meters));
  const direction = turnDirectionLabel(turn);
  const label = street
    ? t("nav.turnSign", { direction, street, meters: distance })
    : `${direction} · ${distance} ${t("unit.m")}`;
  return `<div class="turn-sign" data-turn="${escapeHtml(turn)}" role="img" aria-label="${escapeHtml(label)}"><span class="turn-sign-arrow" aria-hidden="true">${turnArrowSvg(turn)}</span><span class="turn-sign-copy"><span class="turn-sign-dir">${escapeHtml(direction)}</span>${street ? `<span class="turn-sign-street">${escapeHtml(street)}</span>` : ""}<span class="turn-sign-meters"><strong>${distance}</strong><span>${escapeHtml(t("unit.m"))}</span></span></span></div>`;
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
}

function selectDestination(dest, { start = false } = {}) {
  state.destination = {
    name: dest.name || dest.title,
    lat: dest.lat,
    lng: dest.lng,
    source: dest.source || "search",
  };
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
  if (els.newAddress) els.newAddress.value = "";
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
  if (els.newAddress) els.newAddress.value = "";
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
  return buildRoute(data.trip);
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
  const style = state.nav.active
    ? {
      halo: { color: "#ffffff", weight: 21, opacity: 0.95 },
      casing: { color: "#0b6b34", weight: 17, opacity: 1 },
      line: { color: "#1fbf5a", weight: 12, opacity: 1 },
      shine: { color: "#8ef0ad", weight: 3, opacity: 0.55 },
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
  if (cityControls) renderPittsburghCityControls();
}

function clearRouteControls() {
  routeControlRequest += 1;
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
  const spacing = Math.max(22, total / 160);
  const points = [];
  let last = -Infinity;
  for (let i = 0; i < route.coords.length; i += 1) {
    if (i === 0 || i === route.coords.length - 1 || route.cum[i] - last >= spacing) {
      points.push(route.coords[i]);
      last = route.cum[i];
    }
  }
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

function addRouteControl(controls, kind, lat, lng, route, maxDistance) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const proj = nearestOnRoute(lat, lng, route.coords, route.cum);
  if (proj.distance > maxDistance) return;
  if (controls.some((item) => item.kind === kind && distanceMeters(item.lat, item.lng, lat, lng) < 12)) return;
  controls.push({ kind, lat, lng, along: proj.along });
}

async function fetchPittsburghRouteControls(route) {
  if (!routeTouchesPittsburgh(route)) return [];
  const box = routeControlBounds(route);
  if (box.north - box.south > 0.45 || box.east - box.west > 0.55) return [];
  const params = new URLSearchParams({
    south: String(box.south),
    west: String(box.west),
    north: String(box.north),
    east: String(box.east),
  });
  const response = await fetch(`/api/pittsburgh-controls?${params}`);
  if (!response.ok) throw new Error("pittsburgh controls failed");
  const data = await response.json();
  const controls = [];
  for (const point of data.signals || []) addRouteControl(controls, "signal", point.lat, point.lng, route, 32);
  for (const point of data.stops || []) addRouteControl(controls, "stop", point.lat, point.lng, route, 34);
  return controls;
}

async function fetchOsmRouteControls(route) {
  const sampled = downsampleRoutePoints(route);
  const points = sampled.points;
  if (points.length < 2) return [];
  const radius = Math.ceil(sampled.spacing / 2 + 18);
  const line = points.map(([lat, lng]) => `${lat},${lng}`).join(",");
  const query = `[out:json][timeout:25];
(
  node(around:${radius},${line})[highway=traffic_signals];
  node(around:${radius},${line})[highway=stop];
  node(around:${radius},${line})[traffic_sign~"(^|;)stop($|;)",i];
);
out body;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  let data = null;
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!response.ok) throw new Error("route controls failed");
      data = await response.json();
      break;
    } catch {
      data = null;
    }
  }
  if (!data?.elements) return [];
  const controls = [];
  for (const node of data.elements) {
    const stopTag = String(node.tags?.traffic_sign || "");
    const kind = node.tags?.highway === "stop" || /(^|;)stop($|;)/i.test(stopTag)
      ? "stop"
      : node.tags?.highway === "traffic_signals" ? "signal" : "";
    if (!kind) continue;
    addRouteControl(controls, kind, node.lat, node.lon, route, kind === "stop" ? 34 : 30);
  }
  return controls;
}

async function fetchRouteControls(route) {
  const controls = [];
  if (routeTouchesPittsburgh(route)) {
    try {
      controls.push(...await fetchPittsburghRouteControls(route));
    } catch {
      // Keep OpenStreetMap results if the city inventory is unavailable.
    }
  }
  try {
    const osm = await fetchOsmRouteControls(route);
    for (const item of osm) addRouteControl(controls, item.kind, item.lat, item.lng, route, item.kind === "stop" ? 34 : 30);
  } catch {
    // City data can still stand on its own inside Pittsburgh.
  }
  return controls;
}

function mergeProviderSignals(route, controls) {
  for (const step of route.steps || []) {
    if (!step.trafficSignal) continue;
    if (controls.some((item) => item.kind === "signal" && distanceMeters(item.lat, item.lng, step.lat, step.lng) < 22)) continue;
    controls.push({ kind: "signal", lat: step.lat, lng: step.lng, along: step.along || 0 });
  }
  return controls;
}

function mapTouchesPittsburgh() {
  const bounds = map.getBounds();
  return bounds.getNorth() >= 39.72 && bounds.getSouth() <= 41.18 && bounds.getEast() >= -80.55 && bounds.getWest() <= -79.08;
}

function clearCityControlMarkers() {
  for (const marker of cityControlMarkers) marker.remove();
  cityControlMarkers = [];
}

function controlsOnRoute(route) {
  if (route.cityControls) return route.cityControls;
  const cell = 0.001;
  const grid = new Set();
  const key = (x, y) => `${x}:${y}`;
  for (let i = 0; i < route.coords.length; i += 1) {
    const [lat, lng] = route.coords[i];
    const next = route.coords[i + 1] || route.coords[i];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(next[0] - lat), Math.abs(next[1] - lng)) / (cell / 2)));
    for (let s = 0; s <= steps; s += 1) {
      const x = Math.floor((lat + ((next[0] - lat) * s) / steps) / cell);
      const y = Math.floor((lng + ((next[1] - lng) * s) / steps) / cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) grid.add(key(x + dx, y + dy));
      }
    }
  }
  const onRoute = new Set();
  for (const control of cityControls) {
    if (!grid.has(key(Math.floor(control.lat / cell), Math.floor(control.lng / cell)))) continue;
    const limit = control.kind === "stop" ? 34 : 32;
    if (nearestOnRoute(control.lat, control.lng, route.coords, route.cum).distance <= limit) onRoute.add(control);
  }
  route.cityControls = onRoute;
  return onRoute;
}

function renderPittsburghCityControls() {
  clearCityControlMarkers();
  if (!cityControls || !mapTouchesPittsburgh() || map.getZoom() < 14) return;
  const bounds = map.getBounds().pad(0.12);
  const zoom = map.getZoom();
  const route = routeLine && state.nav.route ? state.nav.route : null;
  const onRoute = route ? controlsOnRoute(route) : null;
  const occupied = new Set();
  const spacing = zoom < 16 ? 34 : 0;
  const ordered = onRoute && zoom < 17 ? onRoute : cityControls;
  for (const control of ordered) {
    if (!bounds.contains([control.lat, control.lng])) continue;
    const nearby = onRoute ? onRoute.has(control) : true;
    if (onRoute && !nearby && zoom < 17) continue;
    if (onRoute && spacing) {
      const point = map.project([control.lat, control.lng], zoom);
      const slot = `${Math.floor(point.x / spacing)}:${Math.floor(point.y / spacing)}`;
      if (occupied.has(slot)) continue;
      occupied.add(slot);
    }
    const marker = L.marker([control.lat, control.lng], {
      icon: routeControlIcon(control.kind),
      interactive: false,
      keyboard: false,
      zIndexOffset: nearby ? 640 : 300,
      opacity: nearby ? 1 : 0.45,
    }).addTo(map);
    if (onRoute) marker.getElement()?.classList.add(!nearby ? "route-muted-control" : zoom < 16 ? "route-overview-control" : "route-focus-control");
    marker.controlKind = control.kind;
    marker.cityControl = true;
    cityControlMarkers.push(marker);
  }
}

async function ensurePittsburghCityControls() {
  if (!mapTouchesPittsburgh()) {
    clearCityControlMarkers();
    return;
  }
  if (!cityControls) {
    if (!cityControlsPromise) {
      cityControlsPromise = fetch("/api/pittsburgh-controls?all=1")
        .then((response) => {
          if (!response.ok) throw new Error("pittsburgh city controls failed");
          return response.json();
        })
        .then((data) => {
          const controls = [];
          for (const point of data.signals || []) {
            if (Number.isFinite(point.lat) && Number.isFinite(point.lng)) controls.push({ kind: "signal", lat: point.lat, lng: point.lng });
          }
          for (const point of data.stops || []) {
            if (Number.isFinite(point.lat) && Number.isFinite(point.lng)) controls.push({ kind: "stop", lat: point.lat, lng: point.lng });
          }
          cityControls = controls;
          window.pittsburghControlCounts = {
            signals: (data.signals || []).length,
            stops: (data.stops || []).length,
            total: controls.length,
          };
          return controls;
        })
        .catch(() => {
          cityControlsPromise = null;
          return null;
        });
    }
    await cityControlsPromise;
  }
  if (cityControls && mapTouchesPittsburgh()) clearRouteControls();
  renderPittsburghCityControls();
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

function drawRouteControls(route) {
  clearRouteControls();
  if (cityControls && mapTouchesPittsburgh()) return;
  const controls = route.controls || [];
  for (const control of controls) {
    const marker = L.marker([control.lat, control.lng], {
      icon: routeControlIcon(control.kind),
      interactive: false,
      keyboard: false,
      zIndexOffset: 650,
    }).addTo(map);
    marker.controlAlong = control.along;
    marker.controlKind = control.kind;
    routeControlMarkers.push(marker);
  }
  syncRouteControlVisibility();
}

function syncRouteControlVisibility() {
  const route = state.nav.route;
  let along = -Infinity;
  if (state.nav.active && route) {
    const guide = state.gps || state.routeStart;
    if (guide) along = nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum).along;
  }
  for (const marker of routeControlMarkers) {
    const passed = state.nav.active && marker.controlAlong < along - 8;
    marker.setOpacity(passed ? 0 : 1);
  }
}

async function showRouteControls(route) {
  if (!route) return;
  if (route.controls) {
    drawRouteControls(route);
    return;
  }
  const requestId = routeControlRequest + 1;
  routeControlRequest = requestId;
  let controls = [];
  try {
    controls = await fetchRouteControls(route);
  } catch {
    controls = [];
  }
  if (requestId !== routeControlRequest) return;
  route.controls = mergeProviderSignals(route, controls);
  if (routeLine) drawRouteControls(route);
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
  };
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
  els.avoidList.replaceChildren();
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
    els.avoidList.append(item);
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
      L.polyline(latlngs, {
        color: "#e08b7a",
        weight: 8,
        opacity: 0.9,
        interactive: false,
        className: "closure-line",
      }).addTo(closureLayer);
    }
  }
}

function drawClosureDraft() {
  if (closureDraftLayer) {
    closureDraftLayer.remove();
    closureDraftLayer = null;
  }
  if (!closureDraft.length) return;
  closureDraftLayer = L.polyline(closureDraft.map((point) => [point.lat, point.lng]), {
    color: "#e4c56a",
    weight: 6,
    dashArray: "6 8",
    interactive: false,
  }).addTo(map);
}

function syncClosureUi() {
  els.avoidCurrent.setAttribute("aria-pressed", state.closing ? "true" : "false");
  els.avoidDrawActions.hidden = !state.closing;
  document.getElementById("map").classList.toggle("map-crosshair", state.closing || state.armed);
  if (els.avoidHint) els.avoidHint.textContent = state.closing ? t("avoid.tap") : t("avoid.hint");
}

function startClosureMark(label = "") {
  state.closing = true;
  state.armed = false;
  syncArmUi();
  closureDraft = [];
  closureLabel = String(label || els.avoidSearch.value || "").trim();
  drawClosureDraft();
  syncClosureUi();
  setSearchStatus(t("avoid.tap"));
}

function cancelClosureMark() {
  state.closing = false;
  closureDraft = [];
  closureLabel = "";
  drawClosureDraft();
  syncClosureUi();
}

function snapClosurePoint(lat, lng) {
  const route = state.nav.route || lastAvoidRoute;
  if (!route?.coords?.length) return { lat, lng };
  const hit = nearestOnRoute(lat, lng, route.coords, route.cum);
  if (hit.distance > 35) return { lat, lng };
  let best = route.coords[0];
  let bestDist = Infinity;
  for (const coord of route.coords) {
    const dist = distanceMeters(lat, lng, coord[0], coord[1]);
    if (dist < bestDist) {
      best = coord;
      bestDist = dist;
    }
  }
  return { lat: best[0], lng: best[1] };
}

function routeSliceBetween(start, end) {
  const route = state.nav.route || lastAvoidRoute;
  if (!route?.coords?.length) return null;
  const a = nearestOnRoute(start.lat, start.lng, route.coords, route.cum);
  const b = nearestOnRoute(end.lat, end.lng, route.coords, route.cum);
  if (a.distance > 40 || b.distance > 40) return null;
  const from = Math.min(a.along, b.along);
  const to = Math.max(a.along, b.along);
  const points = [];
  for (let i = 0; i < route.coords.length; i += 1) {
    if (route.cum[i] + 1 < from || route.cum[i] - 1 > to) continue;
    points.push({ lat: route.coords[i][0], lng: route.coords[i][1] });
  }
  return points.length ? points : null;
}

function addClosurePoint(latlng) {
  closureDraft.push(snapClosurePoint(latlng.lat, latlng.lng));
  drawClosureDraft();
  setSearchStatus(t("avoid.tap"));
}

function finishClosureMark() {
  if (!closureDraft.length) {
    setSearchStatus(t("avoid.needPoints"));
    return;
  }
  let points = closureDraft.slice();
  if (points.length >= 2) {
    const sliced = routeSliceBetween(points[0], points[points.length - 1]);
    if (sliced) points = sliced;
  }
  const name = closureLabel
    ? t("avoid.namedSegment", { name: closureLabel })
    : t("avoid.segment");
  const closure = normalizeClosure({
    id: `closure-${Date.now()}`,
    name,
    points,
    polygon: bufferClosure(points),
  });
  state.settings.closures.push(closure);
  persist();
  cancelClosureMark();
  els.avoidSearch.value = "";
  els.avoidResults.replaceChildren();
  renderAvoidList();
  drawClosures();
  setSearchStatus(t("avoid.closedAdded", { name: closure.name }));
  recalculateForAvoid();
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
  return closure.points.some((point, index) => {
    if (index === 0) return distanceMeters(lat, lng, point.lat, point.lng) < 22;
    const prev = closure.points[index - 1];
    const hit = closestPointOnSegment(lat, lng, prev, point);
    return distanceMeters(lat, lng, hit.lat, hit.lng) < 22;
  }) || (closure.points.length === 1 && distanceMeters(lat, lng, closure.points[0].lat, closure.points[0].lng) < 28);
}

function routeHitsClosure(route) {
  return state.settings.closures.some((closure) => route.coords.some(([lat, lng]) => pointHitsClosure(lat, lng, closure)));
}

function routeStretchAhead(meters = 150) {
  const route = state.nav.route || lastAvoidRoute;
  const guide = state.gps || routeOrigin();
  if (!route?.coords?.length || !guide) return null;
  const proj = nearestOnRoute(guide.lat, guide.lng, route.coords, route.cum);
  const end = proj.along + meters;
  const points = [];
  for (let i = 0; i < route.coords.length; i += 1) {
    if (route.cum[i] + 1 < proj.along || route.cum[i] - 1 > end) continue;
    points.push({ lat: route.coords[i][0], lng: route.coords[i][1] });
  }
  return points.length ? points : [{ lat: guide.lat, lng: guide.lng }];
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

async function searchAvoidStreets(query) {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    els.avoidResults.replaceChildren();
    return [];
  }
  if (avoidSearchAbort) avoidSearchAbort.abort();
  avoidSearchAbort = new AbortController();
  setSearchStatus(t("avoid.searching"));
  const anchor = routeAnchor();
  let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=6`;
  if (anchor) url += `&lat=${anchor.lat}&lon=${anchor.lng}`;
  const response = await fetch(url, { signal: avoidSearchAbort.signal });
  if (!response.ok) throw new Error("street search failed");
  const data = await response.json();
  const results = (data.features || []).map((feature) => {
    const props = feature.properties || {};
    const [lng, lat] = feature.geometry.coordinates;
    const name = props.name || props.street || "";
    const streetLike = props.osm_key === "highway" || props.type === "street" || (!props.housenumber && Boolean(name));
    return {
      name,
      title: name,
      subtitle: [props.city || props.locality || props.district, props.state, props.country].filter(Boolean).join(", "),
      lat,
      lng,
      streetLike,
    };
  }).filter((item) => item.streetLike && item.name && Number.isFinite(item.lat) && Number.isFinite(item.lng));
  els.avoidResults.replaceChildren();
  for (const result of results) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const title = document.createElement("strong");
    title.textContent = result.title;
    const subtitle = document.createElement("span");
    subtitle.textContent = result.subtitle || t("search.address");
    button.append(title, subtitle);
    button.addEventListener("click", () => addAvoidStreet(result));
    item.append(button);
    els.avoidResults.append(item);
  }
  setSearchStatus(results.length ? t("search.found", { n: results.length }) : t("avoid.none"));
  return results;
}

function recalculateForAvoid() {
  if (state.nav.route) lastAvoidRoute = state.nav.route;
  state.nav.route = null;
  clearRouteLine();
  if (state.nav.active && state.gps) state.nav.rerouteFromGps = true;
  if (state.destination && routeOrigin()) fetchRoute({ previewOnly: !state.nav.active });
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
    startClosureMark(els.avoidSearch.value.trim());
    return;
  }
  setSearchStatus(t("avoid.lookingUp"));
  try {
    const points = routeStretchAhead(150);
    const street = currentRouteStreet() || (await lookupCurrentStreet())?.name || "";
    if (!points) {
      setSearchStatus(t("avoid.noCurrent"));
      return;
    }
    closureDraft = points;
    closureLabel = street;
    finishClosureMark();
  } catch {
    setSearchStatus(t("avoid.noCurrent"));
  }
}

function addAvoidStreet(street) {
  const name = String(street?.name || "").trim();
  if (!name) {
    setSearchStatus(t("avoid.needName"));
    return;
  }
  els.avoidSearch.value = name;
  els.avoidResults.replaceChildren();
  if (Number.isFinite(Number(street.lat)) && Number.isFinite(Number(street.lng))) {
    map.setView([Number(street.lat), Number(street.lng)], Math.max(map.getZoom(), 16));
  }
  startClosureMark(name);
}

async function addAvoidStreetFromInput() {
  const typed = els.avoidSearch.value.trim();
  if (typed.length < 2) {
    startClosureMark();
    return;
  }
  const first = els.avoidResults.querySelector("button");
  if (first) {
    first.click();
    return;
  }
  try {
    const results = await searchAvoidStreets(typed);
    if (!results.length) {
      startClosureMark(typed);
      return;
    }
    addAvoidStreet(results[0]);
  } catch (error) {
    if (error.name === "AbortError") return;
    startClosureMark(typed);
  }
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

function keepRouteInView(lat, lng, animate = false) {
  if (!state.nav.active || !state.nav.follow) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  let center = [lat, lng];
  let zoom = Math.max(map.getZoom(), navZoom());
  const route = state.nav.route;
  const offRoute = state.nav.phase === "OFF_ROUTE" || state.nav.phase === "RECALCULATING" || Boolean(state.sim.offset);
  if (route?.coords?.length && offRoute) {
    const proj = nearestOnRoute(lat, lng, route.coords, route.cum);
    if (proj.distance > 20) {
      const onRoute = pointAlongRoute(route, proj.along);
      const ahead = pointAlongRoute(route, proj.along + 40);
      const bounds = L.latLngBounds([[lat, lng], [onRoute.lat, onRoute.lng], [ahead.lat, ahead.lng]]);
      const fit = map.getBoundsZoom(bounds, false, L.point(120, 120));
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
    if (state.closing) {
      scheduleFollowResume();
      return;
    }
    state.nav.follow = true;
    const pos = vehiclePosition();
    if (pos) keepRouteInView(pos.lat, pos.lng, true);
  }, 5000);
}

function setNavLayout(on) {
  if (document.body.classList.contains("navigating") === on) return;
  document.body.classList.toggle("navigating", on);
  styleRouteLine();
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

function animateDrivingCar(route, targetAlong, lat, lng, heading) {
  const duration = 460;
  const onRoute = route && Number.isFinite(targetAlong) && carMotion.route === route && carMotion.along != null;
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
    setCarPose(point.lat, point.lng, point.heading);
    carMotion.along = along;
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
    return;
  }
  window.walkMarker.setLatLng([lat, lng]).addTo(map);
  const el = window.walkMarker.getElement()?.querySelector(".walk-glyph");
  if (el) el.style.transform = `rotate(${heading}deg)`;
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
    setWalkPose(point.lat, point.lng, point.heading);
    walkMotion.along = along;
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
  state.nav.follow = true;
  state.nav.progress = null;
  state.nav.rerouteRetryAt = 0;
  clearTimeout(followResumeTimer);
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
  } else if (routeLine) {
    map.fitBounds(routeLine.getBounds(), { padding: [48, 48], maxZoom: 17 });
  }
  renderDestinationCard();
}

function stopNavigation({ keepDestination = true } = {}) {
  state.nav.active = false;
  state.nav.arrived = false;
  state.nav.phase = "IDLE";
  state.nav.bannerClosed = false;
  state.nav.follow = true;
  state.nav.progress = null;
  state.nav.rerouteRetryAt = 0;
  clearTimeout(followResumeTimer);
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
  if (state.sim.active) resetGpsFilter();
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
  const typedNew = els.newAddress ? els.newAddress.value.trim() : "";
  if (typedNew.length >= 3 && (!state.destination || typedNew !== state.destination.name)) {
    const found = await lookupPlace(typedNew);
    if (found) return found;
  }
  const typed = els.addressSearch.value.trim();
  if (state.destination && (!typed || typed === state.destination.name)) return state.destination;
  if (typed.length < 3) return typedNew.length >= 3 ? lookupPlace(typedNew) : null;
  return lookupPlace(typed, { includeSaved: true });
}

async function goToNewAddress() {
  const typed = els.newAddress.value.trim();
  if (typed.length < 3) {
    setSearchStatus(t("newAddr.need"));
    return;
  }
  setSearchStatus(t("newAddr.looking"));
  try {
    const dest = await lookupPlace(typed);
    if (!dest) {
      setSearchStatus(t("newAddr.none"));
      return;
    }
    const start = await resolveStartInput().catch(() => null);
    if (start) setRouteStart(start, { refetch: false });
    selectDestination(dest);
    els.newAddress.value = dest.name || typed;
    showStartMarker();
    if (!routeOrigin()) {
      setSearchStatus(t("route.needStart"));
      return;
    }
    const ok = await fetchRoute({ previewOnly: true });
    if (ok) setSearchStatus(t("newAddr.set", { name: state.destination.name }));
  } catch {
    setSearchStatus(t("search.failed"));
  }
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
  els.radiusReadout.textContent = `${state.settings.defaultRadius} ${t("unit.m")}`;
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
  if (els.avoidCurrent) els.avoidCurrent.textContent = t("avoid.current");
  if (els.avoidClosed) els.avoidClosed.textContent = t("avoid.closed");
  syncClosureUi();
  drawClosures();
  renderDestinationCard();
  showStartMarker();
  showDestinationMarker();
  renderArrival(activeMatches(effectivePosition()));
  updateNavigation();
  if (!state.destination) setSearchStatus(t("search.hint"));
  renderPittsburghCityControls();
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
  if (els.newAddress) els.newAddress.value = "";
  searchTimer = setTimeout(() => runSearch(els.addressSearch.value), 320);
});

els.addressSearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  clearTimeout(searchTimer);
  submitSearchField(els.addressSearch, els.searchResults, (place) => selectDestination(place));
});

els.newAddress.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  goToNewAddress();
});

els.newAddressGo.addEventListener("click", () => goToNewAddress());

els.avoidSearch.addEventListener("input", () => {
  clearTimeout(avoidSearchTimer);
  avoidSearchTimer = setTimeout(() => {
    searchAvoidStreets(els.avoidSearch.value).catch((error) => {
      if (error.name === "AbortError") return;
      setSearchStatus(t("avoid.failed"));
    });
  }, 320);
});

els.avoidSearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  addAvoidStreetFromInput();
});

els.avoidAdd.addEventListener("click", () => addAvoidStreetFromInput());
els.avoidCurrent.addEventListener("click", () => {
  if (state.closing) finishClosureMark();
  else startClosureMark(els.avoidSearch.value.trim());
});
els.avoidClosed.addEventListener("click", () => avoidThisStreet());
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

map.on("dragstart", () => {
  if (!state.nav.active) return;
  state.nav.follow = false;
  clearTimeout(followResumeTimer);
});

map.on("dragend", () => {
  if (state.nav.active && !state.nav.follow) scheduleFollowResume();
});

map.on("moveend", () => {
  ensurePittsburghCityControls();
  refreshVisibleAddresses();
});

ensurePittsburghCityControls();
refreshVisibleAddresses();

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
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
  if (state.gps || !gpsErrorKey) {
    showFormMessage(t("gps.refining"), "");
    await preciseGpsFix();
  }
  if (!state.gps) {
    showFormMessage(gpsMessage() || t("gps.waiting"), "");
    return;
  }
  state.armed = false;
  syncArmUi();
  setDraft(state.gps.lat, state.gps.lng);
  if (state.gps.accuracy > 80) {
    showFormMessage(t("form.gpsWeak", { n: Math.round(state.gps.accuracy) }), "warn");
  } else {
    showFormMessage(t("form.gpsSet", { n: Math.round(state.gps.accuracy) }), "good");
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
  els.radiusReadout.textContent = `${state.settings.defaultRadius} ${t("unit.m")}`;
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
  const pos = state.nav.active ? state.gps : (state.preview || state.gps);
  if (!pos) {
    showFormMessage(gpsMessage() || t("gps.none"), "");
    return;
  }
  if (state.nav.active) {
    state.nav.follow = true;
    clearTimeout(followResumeTimer);
    const vehicle = vehiclePosition() || pos;
    keepRouteInView(vehicle.lat, vehicle.lng, true);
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
  if (!state.armed) return;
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
  if (!routeLine || state.nav.active) return;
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
els.radiusReadout.textContent = `${state.settings.defaultRadius} ${t("unit.m")}`;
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
startGps();
setTimeout(() => map.invalidateSize(), 150);
