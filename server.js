const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");
const { pipeline } = require("stream/promises");

const root = __dirname;
const port = Number(process.env.PORT) || 8765;
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const PITTSBURGH_SIGNALS = "79ddcc74-33d2-4735-9b95-4169c7d0413d";
const PITTSBURGH_STOPS = "d078a6b5-83a3-4723-a3a9-5371cfe1cc0c";

const METRO_CONTROL_BOX = { south: 39.68, west: -80.62, north: 41.22, east: -78.98 };
const METRO_CONTROL_COUNTIES = [
  "Allegheny",
  "Westmoreland",
  "Washington",
  "Beaver",
  "Butler",
  "Fayette",
  "Lawrence",
  "Armstrong",
];
const CONTROL_CACHE = [
  path.join(root, ".cache", "metro-controls-v3.json"),
  path.join(root, "data", "metro-controls-v3.json"),
].find((file) => fs.existsSync(file)) || path.join(root, ".cache", "metro-controls-v3.json");

function readBox(url) {
  const south = Number(url.searchParams.get("south"));
  const west = Number(url.searchParams.get("west"));
  const north = Number(url.searchParams.get("north"));
  const east = Number(url.searchParams.get("east"));
  if (![south, west, north, east].every(Number.isFinite)) return null;
  if (south < METRO_CONTROL_BOX.south || north > METRO_CONTROL_BOX.north || west < METRO_CONTROL_BOX.west || east > METRO_CONTROL_BOX.east) return null;
  if (north <= south || east <= west) return null;
  return { south, west, north, east };
}

function readAddressBox(url) {
  const south = Number(url.searchParams.get("south"));
  const west = Number(url.searchParams.get("west"));
  const north = Number(url.searchParams.get("north"));
  const east = Number(url.searchParams.get("east"));
  if (![south, west, north, east].every(Number.isFinite)) return null;
  if (north <= south || east <= west) return null;
  const box = {
    south: Math.max(south, METRO_CONTROL_BOX.south),
    west: Math.max(west, METRO_CONTROL_BOX.west),
    north: Math.min(north, METRO_CONTROL_BOX.north),
    east: Math.min(east, METRO_CONTROL_BOX.east),
  };
  if (box.north <= box.south || box.east <= box.west) return null;
  if (box.north - box.south > 0.45 || box.east - box.west > 0.55) return null;
  return box;
}

async function queryWprdc(sql) {
  const response = await fetch(`https://data.wprdc.org/api/3/action/datastore_search_sql?sql=${encodeURIComponent(sql)}`);
  if (!response.ok) throw new Error("wprdc failed");
  const data = await response.json();
  if (!data.success || !Array.isArray(data.result?.records)) throw new Error("wprdc failed");
  return data.result.records
    .map((row) => ({ lat: Number(row.latitude), lng: Number(row.longitude) }))
    .filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lng));
}

let pittsburghCityCache = null;
let pittsburghCityLoad = null;

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const crosses = (yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInGeometry(lng, lat, geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons || []) {
    if (!polygon?.[0] || !pointInRing(lng, lat, polygon[0])) continue;
    if (polygon.slice(1).some((hole) => pointInRing(lng, lat, hole))) continue;
    return true;
  }
  return false;
}

function countyForPoint(counties, lat, lng) {
  for (const county of counties) {
    if (pointInGeometry(lng, lat, county.geometry)) return county.name;
  }
  return "";
}

function controlKey(kind, lat, lng) {
  return `${kind}:${lat.toFixed(4)}:${lng.toFixed(4)}`;
}

function addMetroControl(bucket, kind, lat, lng, county) {
  if (!county || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (lat < METRO_CONTROL_BOX.south || lat > METRO_CONTROL_BOX.north || lng < METRO_CONTROL_BOX.west || lng > METRO_CONTROL_BOX.east) return;
  const key = controlKey(kind, lat, lng);
  if (bucket.seen.has(key)) return;
  for (const other of bucket.nearby.get(key.slice(0, key.lastIndexOf(":"))) || []) {
    if (Math.abs(other.lat - lat) < 0.00018 && Math.abs(other.lng - lng) < 0.00022) return;
  }
  const item = { lat, lng, county, kind };
  bucket.seen.add(key);
  const nearKey = `${kind}:${lat.toFixed(3)}`;
  if (!bucket.nearby.has(nearKey)) bucket.nearby.set(nearKey, []);
  bucket.nearby.get(nearKey).push(item);
  bucket.items.push(item);
}

async function loadMetroCounties() {
  const where = "STATE='42' AND COUNTY IN ('003','005','007','019','051','073','125','129')";
  const params = new URLSearchParams({
    where,
    outFields: "NAME,COUNTY,GEOID",
    returnGeometry: "true",
    outSR: "4326",
    f: "geojson",
  });
  const response = await fetch(`https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?${params}`, {
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error("county boundaries failed");
  const data = await response.json();
  return (data.features || []).map((feature) => ({
    name: String(feature.properties?.NAME || "").replace(/ County$/, ""),
    geometry: feature.geometry,
  })).filter((county) => county.name && county.geometry);
}

async function loadPennDotSignals() {
  const features = [];
  for (const layer of [3, 4]) {
    let offset = 0;
    for (;;) {
      const params = new URLSearchParams({
        where: "STATUS='Operational'",
        outFields: "SIGNAL_ID,STATUS",
        returnGeometry: "true",
        outSR: "4326",
        geometry: `${METRO_CONTROL_BOX.west},${METRO_CONTROL_BOX.south},${METRO_CONTROL_BOX.east},${METRO_CONTROL_BOX.north}`,
        geometryType: "esriGeometryEnvelope",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        resultOffset: String(offset),
        resultRecordCount: "2000",
        f: "json",
      });
      const response = await fetch(`https://gis.penndot.gov/arcgis/rest/services/tsams/tsams/MapServer/${layer}/query?${params}`, {
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) throw new Error("penndot signals failed");
      const data = await response.json();
      if (data.error) throw new Error(data.error.message || "penndot signals failed");
      const page = data.features || [];
      features.push(...page);
      if (page.length < 2000) break;
      offset += page.length;
    }
  }
  return features
    .map((feature) => ({
      id: feature.attributes?.SIGNAL_ID,
      lat: Number(feature.geometry?.y),
      lng: Number(feature.geometry?.x),
    }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
}

async function loadOsmCountyControls(county) {
  const query = `[out:json][timeout:180];
area["ISO3166-2"="US-PA"]["admin_level"="4"]->.pa;
area["name"="${county} County"]["boundary"="administrative"]["admin_level"="6"](area.pa)->.a;
(
  node(area.a)["highway"="traffic_signals"];
  node(area.a)["highway"="stop"];
  node(area.a)["traffic_sign"~"(^|;)stop($|;)",i];
);
out body;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const endpoint = endpoints[attempt % endpoints.length];
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "house-pin-map",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok) throw new Error(`overpass ${response.status}`);
      const data = await response.json();
      return (data.elements || []).map((node) => {
        const stopTag = String(node.tags?.traffic_sign || "");
        const kind = node.tags?.highway === "stop" || /(^|;)stop($|;)/i.test(stopTag)
          ? "stop"
          : node.tags?.highway === "traffic_signals" ? "signal" : "";
        return { kind, lat: Number(node.lat), lng: Number(node.lon), county };
      }).filter((item) => item.kind && Number.isFinite(item.lat) && Number.isFinite(item.lng));
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 12000));
    }
  }
  throw lastError || new Error("overpass failed");
}

function summarizeControls(signals, stops) {
  const byCounty = {};
  for (const county of METRO_CONTROL_COUNTIES) byCounty[county] = { signals: 0, stops: 0 };
  for (const point of signals) {
    if (byCounty[point.county]) byCounty[point.county].signals += 1;
  }
  for (const point of stops) {
    if (byCounty[point.county]) byCounty[point.county].stops += 1;
  }
  return {
    signals,
    stops,
    signalCount: signals.length,
    stopCount: stops.length,
    total: signals.length + stops.length,
    byCounty,
  };
}

async function pittsburghControlsAll() {
  if (pittsburghCityCache) return pittsburghCityCache;
  if (pittsburghCityLoad) return pittsburghCityLoad;
  pittsburghCityLoad = (async () => {
    if (fs.existsSync(CONTROL_CACHE)) {
      const cached = JSON.parse(fs.readFileSync(CONTROL_CACHE, "utf8"));
      if (cached?.version === 3 && Array.isArray(cached.signals) && Array.isArray(cached.stops)) {
        pittsburghCityCache = summarizeControls(cached.signals, cached.stops);
        console.log(`metro controls loaded from cache: ${pittsburghCityCache.total}`);
        return pittsburghCityCache;
      }
    }
    const counties = await loadMetroCounties();
    const signalBucket = { items: [], seen: new Set(), nearby: new Map() };
    const stopBucket = { items: [], seen: new Set(), nearby: new Map() };
    const [citySignals, cityStops, pennSignals] = await Promise.all([
      queryWprdc(`SELECT latitude, longitude FROM "${PITTSBURGH_SIGNALS}" LIMIT 2000`),
      queryWprdc(`SELECT latitude, longitude FROM "${PITTSBURGH_STOPS}" WHERE description = 'Stop' LIMIT 12000`),
      loadPennDotSignals(),
    ]);
    for (const point of citySignals) addMetroControl(signalBucket, "signal", point.lat, point.lng, countyForPoint(counties, point.lat, point.lng));
    for (const point of pennSignals) addMetroControl(signalBucket, "signal", point.lat, point.lng, countyForPoint(counties, point.lat, point.lng));
    for (const point of cityStops) addMetroControl(stopBucket, "stop", point.lat, point.lng, countyForPoint(counties, point.lat, point.lng));
    for (const county of METRO_CONTROL_COUNTIES) {
      try {
        const osm = (await loadOsmCountyControls(county)).filter((point) => countyForPoint(counties, point.lat, point.lng) === county);
        for (const point of osm) {
          if (point.kind === "signal") addMetroControl(signalBucket, "signal", point.lat, point.lng, county);
          else addMetroControl(stopBucket, "stop", point.lat, point.lng, county);
        }
        console.log(`${county} osm controls: ${osm.length}`);
      } catch (error) {
        console.log(`${county} osm controls failed: ${error.message}`);
      }
    }
    const signals = signalBucket.items.map(({ lat, lng, county }) => ({ lat, lng, county }));
    const stops = stopBucket.items.map(({ lat, lng, county }) => ({ lat, lng, county }));
    pittsburghCityCache = summarizeControls(signals, stops);
    fs.mkdirSync(path.dirname(CONTROL_CACHE), { recursive: true });
    fs.writeFileSync(CONTROL_CACHE, JSON.stringify({ version: 3, signals, stops }));
    console.log(`metro controls loaded: ${pittsburghCityCache.signalCount} signals, ${pittsburghCityCache.stopCount} stops`);
    return pittsburghCityCache;
  })().catch((error) => {
    pittsburghCityLoad = null;
    throw error;
  });
  return pittsburghCityLoad;
}

async function pittsburghControls(box) {
  try {
    const cache = await pittsburghControlsAll();
    const inside = (point) => point.lat >= box.south && point.lat <= box.north && point.lng >= box.west && point.lng <= box.east;
    return {
      signals: cache.signals.filter(inside),
      stops: cache.stops.filter(inside),
    };
  } catch {
    return pittsburghControlsFromCity(box);
  }
}

async function pittsburghControlsFromCity(box) {
  const bounds = `latitude >= ${box.south} AND latitude <= ${box.north} AND longitude >= ${box.west} AND longitude <= ${box.east}`;
  const [signals, stops] = await Promise.all([
    queryWprdc(`SELECT latitude, longitude FROM "${PITTSBURGH_SIGNALS}" WHERE ${bounds} LIMIT 800`),
    queryWprdc(`SELECT latitude, longitude FROM "${PITTSBURGH_STOPS}" WHERE description = 'Stop' AND ${bounds} LIMIT 2500`),
  ]);
  return { signals, stops };
}

const ADDRESS_CACHE = path.join(root, ".cache", "metro-addresses-v2.ndjson");
const ADDRESS_ARCHIVE = [
  path.join(root, ".cache", "metro-addresses-v2.ndjson.gz"),
  path.join(root, "data", "metro-addresses-v2.ndjson.gz"),
].find((file) => fs.existsSync(file)) || path.join(root, "data", "metro-addresses-v2.ndjson.gz");
const ADDRESS_SHARD_DIR = path.join(root, ".cache", "address-shards");
const ADDRESS_INDEX = path.join(ADDRESS_SHARD_DIR, "index.json");
const METRO_COUNTIES = ["Allegheny", "Westmoreland", "Beaver", "Butler", "Washington", "Fayette", "Lawrence", "Armstrong"];

let pittsburghAddressCache = null;
let pittsburghAddressLoad = null;
let pittsburghAddressProgress = { loading: false, county: "", loaded: 0 };
let addressStoreReady = null;
let searchIndex = null;
let searchIndexReady = null;
const searchResultCache = new Map();

function normalizeAddress(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\bSTREET\b/g, "ST")
    .replace(/\bAVENUE\b/g, "AVE")
    .replace(/\bROAD\b/g, "RD")
    .replace(/\bDRIVE\b/g, "DR")
    .replace(/\bBOULEVARD\b/g, "BLVD")
    .replace(/\bLANE\b/g, "LN")
    .replace(/\bCOURT\b/g, "CT")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function titleCase(value) {
  return cleanText(value).toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

function pointFromGeometry(feature) {
  const lat = Number(feature?.geometry?.y);
  const lng = Number(feature?.geometry?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < 39.6 || lat > 41.3 || lng < -80.7 || lng > -79.1) return null;
  return { lat, lng };
}

function makeAddress(county, address, number, street, municipality, zip, lat, lng, aliases) {
  const full = cleanText(address);
  const streetName = cleanText(street);
  if (!full || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const place = cleanText(municipality);
  const extra = cleanText(aliases);
  const postal = cleanText(zip);
  return {
    address: full,
    number: number == null ? "" : String(number).replace(/\.0$/, ""),
    street: streetName,
    municipality: place,
    aliases: extra,
    county,
    zip: postal,
    lat,
    lng,
    key: normalizeAddress([full, place, extra, county, postal].filter(Boolean).join(" ")),
    streetKey: normalizeAddress([streetName || full, place, extra, county].filter(Boolean).join(" ")),
  };
}

function arcgisSources() {
  return [
    {
      county: "Allegheny",
      url: "https://gisdata.alleghenycounty.us/arcgis/rest/services/Addressing/Addressing_AddressPoints/MapServer/0/query",
      where: "STATUS='ACTIVE'",
      idField: "OBJECTID",
      pageSize: 1000,
      outFields: "FULL_ADDRESS,ADDR_NUM,ST_PREFIX,ST_NAME,ST_TYPE,MUNICIPALITY,ZIP_CODE,UNIT",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        const street = [attrs.ST_PREFIX, attrs.ST_NAME, attrs.ST_TYPE].filter(Boolean).join(" ");
        const unit = cleanText(attrs.UNIT);
        const address = [attrs.FULL_ADDRESS, unit && !String(attrs.FULL_ADDRESS || "").includes(unit) ? unit : ""].filter(Boolean).join(" ");
        return makeAddress("Allegheny", address, attrs.ADDR_NUM, street, attrs.MUNICIPALITY, attrs.ZIP_CODE, point.lat, point.lng);
      },
    },
    {
      county: "Westmoreland",
      url: "https://gis.westmorelandcountypa.gov/arcgis/rest/services/Hosted/Address_Points/FeatureServer/1/query",
      where: "1=1",
      idField: "objectid",
      pageSize: 2000,
      outFields: "fulladdr,add_number,st_predir,st_name,st_postyp,st_posdir,inc_muni,post_comm,post_code,unit",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        const street = [attrs.st_predir, attrs.st_name, attrs.st_postyp, attrs.st_posdir].filter(Boolean).join(" ");
        const address = cleanText(attrs.fulladdr) || [attrs.add_number, street, attrs.unit].filter((part) => cleanText(part)).join(" ");
        return makeAddress("Westmoreland", address, attrs.add_number, street || address, cleanText(attrs.post_comm) || attrs.inc_muni, attrs.post_code, point.lat, point.lng, attrs.inc_muni);
      },
    },
    {
      county: "Beaver",
      url: "https://gis.beavercountypa.gov/server/rest/services/InfoAtlas/Addresses/MapServer/7/query",
      where: "1=1",
      idField: "OBJECTID",
      pageSize: 2000,
      outFields: "ADDRESS,ST_NAME,MCN,Add_Number,Post_Code,Post_Comm",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        return makeAddress("Beaver", attrs.ADDRESS, attrs.Add_Number, attrs.ST_NAME, cleanText(attrs.Post_Comm) || attrs.MCN, attrs.Post_Code, point.lat, point.lng, attrs.MCN);
      },
    },
    {
      county: "Butler",
      url: "https://mapservices.pasda.psu.edu/server/rest/services/pasda/ButlerCounty/MapServer/2/query",
      where: "1=1",
      idField: "OBJECTID",
      pageSize: 1000,
      outFields: "FULLADDR,County",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        const full = cleanText(attrs.FULLADDR);
        const number = (full.match(/^\d+[A-Z]?/) || [""])[0];
        const street = full.replace(/^\d+[A-Z]?\s+/, "");
        return makeAddress("Butler", full, number, street, "", "", point.lat, point.lng);
      },
    },
    {
      county: "Washington",
      url: "https://mapservices.pasda.psu.edu/server/rest/services/pasda/WashingtonCounty/MapServer/0/query",
      where: "1=1",
      idField: "OBJECTID",
      pageSize: 1000,
      outFields: "Add_Number,St_PreDir,StreetName,St_PosTyp,St_PosDir,Inc_Muni,Post_Comm,Post_Code,Unit",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        const street = [attrs.St_PreDir, attrs.StreetName, attrs.St_PosTyp, attrs.St_PosDir].filter((part) => cleanText(part)).join(" ");
        const address = [attrs.Add_Number, street, attrs.Unit].filter((part) => cleanText(part)).join(" ");
        return makeAddress("Washington", address, attrs.Add_Number, street, cleanText(attrs.Post_Comm) || attrs.Inc_Muni, attrs.Post_Code, point.lat, point.lng, attrs.Inc_Muni);
      },
    },
    {
      county: "Fayette",
      url: "https://mapservices.pasda.psu.edu/server/rest/services/pasda/FayetteCounty/MapServer/3/query",
      where: "1=1",
      idField: "OBJECTID_1",
      pageSize: 2000,
      outFields: "FULL_ADDRE,Add_Number,St_PreDir,St_Name,St_PosTyp,St_PosDir,Inc_Muni,Post_Comm,Post_Code,Unit",
      map(feature) {
        const point = pointFromGeometry(feature);
        const attrs = feature.attributes || {};
        if (!point) return null;
        const street = [attrs.St_PreDir, attrs.St_Name, attrs.St_PosTyp, attrs.St_PosDir].filter((part) => cleanText(part)).join(" ");
        const address = cleanText(attrs.FULL_ADDRE) || [attrs.Add_Number, street, attrs.Unit].filter((part) => cleanText(part)).join(" ");
        return makeAddress("Fayette", address, attrs.Add_Number, street || address, cleanText(attrs.Post_Comm) || attrs.Inc_Muni, attrs.Post_Code, point.lat, point.lng, attrs.Inc_Muni);
      },
    },
  ];
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function officialCount(source) {
  const params = new URLSearchParams({
    where: source.where,
    returnCountOnly: "true",
    f: "json",
  });
  const data = await fetchJson(`${source.url}?${params}`);
  if (data.error) throw new Error(data.error.message || "address count failed");
  return Number(data.count) || 0;
}

async function fetchAddressPage(source, offset) {
  const params = new URLSearchParams({
    where: source.where,
    outFields: source.outFields,
    returnGeometry: "true",
    outSR: "4326",
    resultOffset: String(offset),
    resultRecordCount: String(source.pageSize),
    orderByFields: source.idField,
    f: "json",
  });
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const data = await fetchJson(`${source.url}?${params}`);
      if (data.error) throw new Error(data.error.message || "address page failed");
      return data.features || [];
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("address page failed");
}

async function loadArcGisCounty(source) {
  const official = await officialCount(source);
  const addresses = [];
  const step = source.pageSize;
  const batch = 4;
  for (let offset = 0; offset < official + step; offset += step * batch) {
    const pages = await Promise.all(Array.from({ length: batch }, (_, index) => fetchAddressPage(source, offset + index * step)));
    let empty = 0;
    for (const features of pages) {
      if (!features.length) empty += 1;
      for (const feature of features) {
        const item = source.map(feature);
        if (item) addresses.push(item);
      }
    }
    pittsburghAddressProgress.loaded = (pittsburghAddressProgress.base || 0) + addresses.length;
    if (empty === pages.length) break;
  }
  return { official, addresses };
}

async function latestOpenAddressesJob(sourceName) {
  const list = await fetchJson(`https://batch.openaddresses.io/api/data?layer=addresses&source=${encodeURIComponent(sourceName)}`);
  const entry = Array.isArray(list) ? list[0] : null;
  if (!entry) throw new Error("openaddresses source missing");
  for (const jobId of [entry.latest_job, entry.job]) {
    if (!jobId) continue;
    const job = await fetchJson(`https://batch.openaddresses.io/api/job/${jobId}`);
    if (job.status === "Success" && job.count) return job;
  }
  throw new Error("openaddresses job unavailable");
}

async function loadOpenAddressesCounty(county, sourceName) {
  const job = await latestOpenAddressesJob(sourceName);
  const response = await fetch(`https://v2.openaddresses.io/batch-prod/job/${job.id}/source.geojson.gz`, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error("openaddresses download failed");
  const text = zlib.gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8");
  const addresses = [];
  for (const line of text.split(/\n/)) {
    if (!line.trim()) continue;
    const feature = JSON.parse(line);
    const coords = feature.geometry?.coordinates || [];
    const props = feature.properties || {};
    const street = cleanText(props.street);
    const number = cleanText(props.number);
    const address = [number, street, cleanText(props.unit)].filter(Boolean).join(" ");
    const item = makeAddress(county, address, number, street, props.city, props.postcode, Number(coords[1]), Number(coords[0]));
    if (item) addresses.push(item);
  }
  return { official: Number(job.count) || addresses.length, addresses, job: job.id };
}

function indexAddresses(addresses) {
  const streets = new Map();
  const byNumber = new Map();
  for (const item of addresses) {
    if (item.number) {
      if (!byNumber.has(item.number)) byNumber.set(item.number, []);
      byNumber.get(item.number).push(item);
    }
    const streetId = `${item.county}|${item.streetKey}`;
    if (item.streetKey && !streets.has(streetId)) {
      streets.set(streetId, {
        address: item.street || item.address,
        street: item.street || item.address,
        municipality: item.municipality,
        county: item.county,
        zip: item.zip,
        lat: item.lat,
        lng: item.lng,
        key: item.streetKey,
        streetKey: item.streetKey,
      });
    }
  }
  return { streets: [...streets.values()], byNumber };
}

function summarize(addresses, byCounty) {
  const official = METRO_COUNTIES.reduce((sum, county) => sum + (byCounty[county]?.official || 0), 0);
  const loaded = addresses.length;
  return {
    loaded,
    official,
    coverage: official ? Math.round((loaded / official) * 1000) / 10 : 0,
    byCounty,
  };
}

function addressSourceFile() {
  if (fs.existsSync(ADDRESS_CACHE)) return ADDRESS_CACHE;
  return null;
}

async function ensureAddressArchiveUnpacked() {
  if (fs.existsSync(ADDRESS_CACHE)) return ADDRESS_CACHE;
  if (!fs.existsSync(ADDRESS_ARCHIVE)) return null;
  fs.mkdirSync(path.dirname(ADDRESS_CACHE), { recursive: true });
  const temp = `${ADDRESS_CACHE}.tmp`;
  await pipeline(
    fs.createReadStream(ADDRESS_ARCHIVE),
    zlib.createGunzip(),
    fs.createWriteStream(temp),
  );
  fs.renameSync(temp, ADDRESS_CACHE);
  return ADDRESS_CACHE;
}

function readAddressIndex() {
  if (!fs.existsSync(ADDRESS_INDEX)) return null;
  try {
    const index = JSON.parse(fs.readFileSync(ADDRESS_INDEX, "utf8"));
    if (index?.version === 2 && index.loaded > 0) return index;
  } catch {
    return null;
  }
  return null;
}

async function buildAddressShards(source) {
  fs.mkdirSync(ADDRESS_SHARD_DIR, { recursive: true });
  const writers = {};
  const bounds = {};
  const counts = {};
  for (const county of METRO_COUNTIES) {
    writers[county] = fs.createWriteStream(path.join(ADDRESS_SHARD_DIR, `${county}.ndjson`));
    counts[county] = 0;
  }
  const input = fs.createReadStream(source);
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let header = null;
  let loaded = 0;
  for await (const line of lines) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (!header) {
      header = row;
      continue;
    }
    const county = row.county;
    if (!writers[county] || !Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
    writers[county].write(`${line}\n`);
    counts[county] += 1;
    loaded += 1;
    const box = bounds[county] || { south: row.lat, west: row.lng, north: row.lat, east: row.lng };
    box.south = Math.min(box.south, row.lat);
    box.west = Math.min(box.west, row.lng);
    box.north = Math.max(box.north, row.lat);
    box.east = Math.max(box.east, row.lng);
    bounds[county] = box;
  }
  await Promise.all(Object.values(writers).map((writer) => new Promise((resolve, reject) => {
    writer.end(() => resolve());
    writer.on("error", reject);
  })));
  const byCounty = {};
  for (const county of METRO_COUNTIES) {
    byCounty[county] = {
      ...(header?.byCounty?.[county] || { official: 0 }),
      loaded: counts[county],
    };
  }
  const official = METRO_COUNTIES.reduce((sum, county) => sum + (byCounty[county]?.official || 0), 0);
  const index = {
    version: 2,
    loaded,
    official,
    coverage: official ? Math.round((loaded / official) * 1000) / 10 : 0,
    byCounty,
    bounds,
  };
  fs.writeFileSync(ADDRESS_INDEX, JSON.stringify(index));
  return index;
}

async function ensureAddressStore() {
  if (addressStoreReady) return addressStoreReady;
  addressStoreReady = (async () => {
    const existing = readAddressIndex();
    if (existing) return existing;
    pittsburghAddressProgress = { loading: true, county: "cache", loaded: 0, base: 0 };
    const source = await ensureAddressArchiveUnpacked();
    if (!source) throw new Error("address archive missing");
    const index = await buildAddressShards(source);
    pittsburghAddressProgress = { loading: false, county: "", loaded: index.loaded, base: index.loaded };
    console.log(`metro address shards ready: ${index.loaded}`);
    return index;
  })().catch((error) => {
    addressStoreReady = null;
    pittsburghAddressProgress.loading = false;
    throw error;
  });
  return addressStoreReady;
}

async function* iterateShard(county) {
  const file = path.join(ADDRESS_SHARD_DIR, `${county}.ndjson`);
  if (!fs.existsSync(file)) return;
  const input = fs.createReadStream(file);
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    const row = JSON.parse(line);
    row.key = row.key || normalizeAddress([row.address, row.municipality, row.aliases, row.county, row.zip].filter(Boolean).join(" "));
    row.streetKey = row.streetKey || normalizeAddress([row.street || row.address, row.municipality, row.aliases, row.county].filter(Boolean).join(" "));
    yield row;
  }
}

function boxesOverlap(a, b) {
  return a.south <= b.north && a.north >= b.south && a.west <= b.east && a.east >= b.west;
}

async function addressesInBox(box, limit = 700) {
  const index = await ensureAddressStore();
  const results = [];
  for (const county of METRO_COUNTIES) {
    const countyBox = index.bounds?.[county];
    if (!countyBox || !boxesOverlap(box, countyBox)) continue;
    for await (const row of iterateShard(county)) {
      if (row.lat < box.south || row.lat > box.north || row.lng < box.west || row.lng > box.east) continue;
      results.push({
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        county: row.county,
        municipality: row.municipality,
      });
      if (results.length >= limit) return results;
    }
  }
  return results;
}

async function readAddressCache() {
  return ensureAddressStore();
}

async function writeAddressCache(cache) {
  fs.mkdirSync(path.dirname(ADDRESS_CACHE), { recursive: true });
  const temp = `${ADDRESS_CACHE}.tmp`;
  const output = fs.createWriteStream(temp);
  output.write(`${JSON.stringify({ version: 2, byCounty: cache.byCounty })}\n`);
  for (const item of cache.addresses) output.write(`${JSON.stringify(item)}\n`);
  await new Promise((resolve, reject) => {
    output.end(() => resolve());
    output.on("error", reject);
  });
  fs.renameSync(temp, ADDRESS_CACHE);
}

async function loadPittsburghAddresses() {
  if (pittsburghAddressCache) return pittsburghAddressCache;
  if (pittsburghAddressLoad) return pittsburghAddressLoad;
  pittsburghAddressProgress = { loading: true, county: "cache", loaded: 0, base: 0 };
  pittsburghAddressLoad = (async () => {
    const cached = await readAddressCache();
    if (cached) {
      pittsburghAddressCache = cached;
      pittsburghAddressProgress = { loading: false, county: "", loaded: cached.loaded, base: cached.loaded };
      console.log(`metro addresses indexed from disk: ${cached.loaded}`);
      return cached;
    }
    const addresses = [];
    const byCounty = {};
    for (const source of arcgisSources()) {
      pittsburghAddressProgress.county = source.county;
      pittsburghAddressProgress.base = addresses.length;
      try {
        const result = await loadArcGisCounty(source);
        for (const item of result.addresses) addresses.push(item);
        byCounty[source.county] = {
          loaded: result.addresses.length,
          official: result.official,
          source: "county-gis",
        };
        console.log(`${source.county}: ${result.addresses.length}/${result.official}`);
      } catch (error) {
        byCounty[source.county] = { loaded: 0, official: 0, source: "county-gis", error: error.message };
        console.log(`${source.county} failed: ${error.message}`);
      }
    }
    for (const [county, sourceName] of [["Lawrence", "us/pa/lawrence"], ["Armstrong", "us/pa/armstrong"]]) {
      pittsburghAddressProgress.county = county;
      pittsburghAddressProgress.base = addresses.length;
      try {
        const result = await loadOpenAddressesCounty(county, sourceName);
        for (const item of result.addresses) addresses.push(item);
        byCounty[county] = {
          loaded: result.addresses.length,
          official: result.official,
          source: "openaddresses",
          job: result.job,
        };
        pittsburghAddressProgress.loaded = addresses.length;
        console.log(`${county}: ${result.addresses.length}/${result.official}`);
      } catch (error) {
        byCounty[county] = { loaded: 0, official: 0, source: "openaddresses", error: error.message };
        console.log(`${county} failed: ${error.message}`);
      }
    }
    const indexed = indexAddresses(addresses);
    const cache = {
      addresses,
      streets: indexed.streets,
      byNumber: indexed.byNumber,
      streetsLoaded: indexed.streets.length,
      ...summarize(addresses, byCounty),
    };
    await writeAddressCache(cache);
    pittsburghAddressCache = cache;
    pittsburghAddressProgress = { loading: false, county: "", loaded: cache.loaded, base: cache.loaded };
    console.log(`metro addresses loaded: ${cache.loaded}`);
    return cache;
  })().catch((error) => {
    pittsburghAddressLoad = null;
    pittsburghAddressProgress.loading = false;
    throw error;
  });
  return pittsburghAddressLoad;
}

function addressSubtitle(item) {
  const place = titleCase(item.municipality);
  const county = item.county ? `${item.county} County` : "";
  return [[place, "PA"].filter(Boolean).join(", "), county, item.zip].filter(Boolean).join(" · ");
}

function internValue(list, ids, value) {
  const key = value || "";
  if (ids.has(key)) return ids.get(key);
  const id = list.length;
  list.push(key);
  ids.set(key, id);
  return id;
}

async function buildSearchIndex() {
  const streets = [];
  const streetIds = new Map();
  const places = [];
  const placeIds = new Map();
  const streetKey = [];
  const streetPlace = [];
  const streetCounty = [];
  const streetLat = [];
  const streetLng = [];
  const streetPrefix = new Map();
  const address = [];
  const number = [];
  const zip = [];
  const lat = [];
  const lng = [];
  const streetOf = [];
  const placeOf = [];
  const countyOf = [];
  const byNumber = new Map();

  for (let countyIndex = 0; countyIndex < METRO_COUNTIES.length; countyIndex += 1) {
    const county = METRO_COUNTIES[countyIndex];
    for await (const row of iterateShard(county)) {
      const streetName = row.street || row.address || "";
      const streetIdName = `${county}|${row.municipality || ""}|${streetName}`;
      let streetId = streetIds.get(streetIdName);
      if (streetId == null) {
        streetId = streets.length;
        streets.push(streetName);
        streetIds.set(streetIdName, streetId);
        streetPlace.push(row.municipality || "");
        streetCounty.push(county);
        streetLat.push(row.lat);
        streetLng.push(row.lng);
        const key = normalizeAddress([streetName, row.municipality, county].filter(Boolean).join(" "));
        streetKey.push(key);
        const token = key.slice(0, 3);
        if (!streetPrefix.has(token)) streetPrefix.set(token, []);
        streetPrefix.get(token).push(streetId);
      }
      const id = address.length;
      address.push(row.address || "");
      number.push(row.number || "");
      zip.push(row.zip || "");
      lat.push(row.lat);
      lng.push(row.lng);
      streetOf.push(streetId);
      placeOf.push(internValue(places, placeIds, row.municipality || ""));
      countyOf.push(countyIndex);
      if (row.number) {
        if (!byNumber.has(row.number)) byNumber.set(row.number, []);
        byNumber.get(row.number).push(id);
      }
    }
  }

  return {
    streets,
    places,
    streetKey,
    streetPlace,
    streetCounty,
    streetLat,
    streetLng,
    streetPrefix,
    address,
    number,
    zip,
    lat,
    lng,
    streetOf,
    placeOf,
    countyOf,
    byNumber,
  };
}

async function ensureSearchIndex() {
  if (searchIndex) return searchIndex;
  if (!searchIndexReady) {
    searchIndexReady = (async () => {
      await ensureAddressStore();
      searchIndex = await buildSearchIndex();
      console.log(`metro search index ready: ${searchIndex.address.length} rssMB ${memorySnapshot().rssMB}`);
      return searchIndex;
    })().catch((error) => {
      searchIndexReady = null;
      throw error;
    });
  }
  return searchIndexReady;
}

function houseKey(index, id) {
  return normalizeAddress([
    index.address[id],
    index.places[index.placeOf[id]],
    METRO_COUNTIES[index.countyOf[id]],
    index.zip[id],
  ].filter(Boolean).join(" "));
}

function scoreHay(hay, needle, tokens, addressText) {
  if (!hay) return 0;
  if (hay === needle || normalizeAddress(addressText) === needle) return 100;
  if (hay.startsWith(needle) || normalizeAddress(addressText) === needle) return 95;
  if (normalizeAddress(addressText).startsWith(needle)) return 90;
  if (tokens.every((token) => hay.includes(token))) return 70;
  return 0;
}

async function searchPittsburghAddresses(query) {
  const needle = normalizeAddress(query);
  if (needle.length < 3) return [];
  if (searchResultCache.has(needle)) return searchResultCache.get(needle);
  const index = await ensureSearchIndex();
  const tokens = needle.split(" ").filter(Boolean);
  const scored = [];

  if (/^\d/.test(needle)) {
    const houseNumber = (needle.match(/^\d+/) || [""])[0];
    for (const id of index.byNumber.get(houseNumber) || []) {
      const score = scoreHay(houseKey(index, id), needle, tokens, index.address[id]);
      if (!score) continue;
      scored.push({
        score,
        kind: "house",
        title: index.address[id],
        municipality: index.places[index.placeOf[id]],
        county: METRO_COUNTIES[index.countyOf[id]],
        zip: index.zip[id],
        lat: index.lat[id],
        lng: index.lng[id],
      });
    }
  } else {
    const candidates = index.streetPrefix.get(needle.slice(0, 3)) || [];
    for (const streetId of candidates) {
      const score = scoreHay(index.streetKey[streetId], needle, tokens, index.streets[streetId]);
      if (!score) continue;
      scored.push({
        score,
        kind: "street",
        title: index.streets[streetId],
        municipality: index.streetPlace[streetId],
        county: index.streetCounty[streetId],
        zip: "",
        lat: index.streetLat[streetId],
        lng: index.streetLng[streetId],
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const results = scored.slice(0, 8).map((item) => ({
    title: item.title,
    subtitle: addressSubtitle(item),
    name: item.title,
    lat: item.lat,
    lng: item.lng,
    county: item.county,
    kind: item.kind,
  }));
  searchResultCache.set(needle, results);
  if (searchResultCache.size > 60) {
    const oldest = searchResultCache.keys().next().value;
    searchResultCache.delete(oldest);
  }
  return results;
}

function nearestAddress(lat, lng, radius = 45) {
  const index = searchIndex;
  if (!index) return null;
  const dLat = radius / 110540;
  const scaleX = 111320 * Math.cos((lat * Math.PI) / 180);
  const dLng = radius / scaleX;
  let best = -1;
  let bestDistance = radius;
  for (let id = 0; id < index.lat.length; id += 1) {
    const dy = index.lat[id] - lat;
    if (dy > dLat || dy < -dLat) continue;
    const dx = index.lng[id] - lng;
    if (dx > dLng || dx < -dLng) continue;
    if (!index.number[id]) continue;
    const distance = Math.hypot(dx * scaleX, dy * 110540);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = id;
    }
  }
  if (best < 0) return null;
  const place = titleCase(index.places[index.placeOf[best]]).replace(/^City Of /i, "");
  let street = titleCase(index.address[best]);
  if (place && street.toLowerCase().endsWith(` ${place.toLowerCase()}`)) {
    street = street.slice(0, -(place.length + 1)).trim();
  }
  return {
    address: street,
    place,
    label: [street, place].filter(Boolean).join(", "),
    lat: index.lat[best],
    lng: index.lng[best],
    distance: Math.round(bestDistance * 10) / 10,
  };
}

function memorySnapshot() {
  const memory = process.memoryUsage();
  const mb = (value) => Math.round((value / 1024 / 1024) * 10) / 10;
  return {
    rssMB: mb(memory.rss),
    heapUsedMB: mb(memory.heapUsed),
    heapTotalMB: mb(memory.heapTotal),
  };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/api/pittsburgh-controls") {
    const send = (loader) => {
      loader.then((payload) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
        res.end(JSON.stringify(payload));
      }).catch(() => {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "pittsburgh data unavailable" }));
      });
    };
    if (url.searchParams.get("stats") === "1") {
      send(pittsburghControlsAll().then((cache) => ({
        signalCount: cache.signalCount,
        stopCount: cache.stopCount,
        total: cache.total,
        byCounty: cache.byCounty,
      })));
      return;
    }
    if (url.searchParams.get("all") === "1") {
      send(pittsburghControlsAll());
      return;
    }
    const box = readBox(url);
    if (!box) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "invalid bounds" }));
      return;
    }
    send(pittsburghControls(box));
    return;
  }
  if (pathname === "/api/memory") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
    res.end(JSON.stringify(memorySnapshot()));
    return;
  }
  if (pathname === "/api/nearest-address") {
    const lat = Number(url.searchParams.get("lat"));
    const lng = Number(url.searchParams.get("lng"));
    const valid = Number.isFinite(lat) && Number.isFinite(lng);
    res.writeHead(valid ? 200 : 400, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
    const radius = Math.min(45, Math.max(15, Number(url.searchParams.get("radius")) || 35));
    res.end(JSON.stringify(valid ? { result: nearestAddress(lat, lng, radius) } : { error: "invalid location" }));
    return;
  }
  if (pathname === "/api/pittsburgh-addresses") {
    const query = url.searchParams.get("q") || "";
    const box = readAddressBox(url);
    loadPittsburghAddresses().then(async (cache) => {
      let payload;
      if (url.searchParams.get("stats") === "1") {
        payload = {
          loaded: cache.loaded,
          official: cache.official,
          coverage: cache.coverage,
          byCounty: cache.byCounty,
          memory: memorySnapshot(),
        };
      } else if (box) {
        const results = await addressesInBox(box);
        payload = { results, loaded: results.length, coverage: cache.coverage, memory: memorySnapshot() };
      } else {
        payload = { results: await searchPittsburghAddresses(query), loaded: cache.loaded, coverage: cache.coverage, memory: memorySnapshot() };
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(JSON.stringify(payload));
    }).catch(() => {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "pittsburgh addresses unavailable" }));
    });
    return;
  }
  if (pathname === "/") pathname = "/index.html";
  const file = path.normalize(path.join(root, pathname));
  if (!file.startsWith(root)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(file, (error, bytes) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const name = path.basename(file).toLowerCase();
    const ext = path.extname(file).toLowerCase();
    const type = name === "manifest.json" ? "application/manifest+json" : (types[ext] || "application/octet-stream");
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    res.end(bytes);
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`house-pin-map listening on ${port}`);
  ensureAddressStore()
    .then(() => ensureSearchIndex())
    .catch((error) => {
      console.log(`metro address store failed: ${error.message}`);
    });
  pittsburghControlsAll().catch(() => {});
});
