// US ZIP code -> approximate centroid. Members give a 5-digit ZIP instead of an address; we store only the ZIP's
// centroid (rounded to ~1 km) and use it for distance matching. Coordinates are never shown in the UI.
//  1. Bundled dataset: US Census 2024 Gazetteer ZCTA internal points (public domain), src/data/us-zip-centroids.csv.
//  2. Fallback for ZIPs that aren't ZCTAs (e.g. PO-box-only ZIPs): the free zippopotam.us API, cached in memory.
// zippopotam.us is also used (best effort, short timeout, cached) to get a friendly "City, ST" label.
const fs = require('fs');
const path = require('path');

const ZIP_RE = /^\d{5}$/;
const UA = `CoffeeBuds/1.4 (+https://coffeebuds.org; ${require('./pages').CONTACT})`;
let table = null;
function load() {
  if (table) return table;
  table = new Map();
  const txt = fs.readFileSync(path.join(__dirname, 'data', 'us-zip-centroids.csv'), 'utf8');
  for (const line of txt.split('\n')) {
    const [z, la, lo] = line.split(',');
    if (z && la) table.set(z, [+la, +lo]);
  }
  return table;
}
const normalizeZip = (v) => { const m = typeof v === 'string' && /^\s*(\d{5})(?:-\d{4})?\s*$/.exec(v); return m ? m[1] : null; };
const remoteEnabled = () => process.env.ZIP_REMOTE !== '0';

const remoteCache = new Map(); // zip -> {lat,lng,label} | null (not found)
async function remote(zip, timeout) {
  if (remoteCache.has(zip)) return remoteCache.get(zip);
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(`https://api.zippopotam.us/us/${zip}`, { signal: ctrl.signal, headers: { 'User-Agent': UA } });
    if (r.status === 404) { remoteCache.set(zip, null); return null; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const p = (await r.json()).places?.[0];
    const v = p ? { lat: +p.latitude, lng: +p.longitude, label: `${p['place name']}, ${p['state abbreviation']}` } : null;
    remoteCache.set(zip, v); if (remoteCache.size > 5000) remoteCache.delete(remoteCache.keys().next().value);
    return v;
  } finally { clearTimeout(t); }
}

// Resolves {zip, lat, lng, label} or null when the ZIP doesn't exist. Throws only if the ZIP is unknown locally AND the API is down.
async function lookupZip(input) {
  const zip = normalizeZip(input);
  if (!zip) return null;
  const local = load().get(zip);
  let r = null;
  if (remoteEnabled()) { try { r = await remote(zip, local ? 2500 : 6000); } catch (e) { if (!local) throw e; } }
  if (local) return { zip, lat: local[0], lng: local[1], label: r?.label || null };
  return r && isFinite(r.lat) && isFinite(r.lng) ? { zip, lat: r.lat, lng: r.lng, label: r.label } : null;
}

module.exports = { ZIP_RE, normalizeZip, lookupZip, _table: load };
