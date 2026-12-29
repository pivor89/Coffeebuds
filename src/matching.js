// Core matching logic (pure, unit-tested)
const EARTH_RADIUS_MI = 3958.8;
const MATCH_RADIUS_MI = 15; // maximum (and default) match radius
const MIN_RADIUS_MI = 1;

// Clamp a radius to an integer in [1, 15]. Missing/blank -> fallback (default 15); non-numeric -> null (caller rejects).
function clampRadius(v, fallback = MATCH_RADIUS_MI) {
  if (v == null || v === '') return fallback;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(MATCH_RADIUS_MI, Math.max(MIN_RADIUS_MI, Math.round(n)));
}

function haversineMiles(lat1, lng1, lat2, lng2) {
  const r = (d) => (d * Math.PI) / 180;
  const dLat = r(lat2 - lat1), dLng = r(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(a));
}

function normalizeTopic(t) {
  return String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Words that carry no topic meaning on their own; a topic made only of these never loosely matches another.
const STOP_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'with', 'my', 'your', 'how', 'basic', 'intro', 'introduction', 'beginn', 'advanced', 'tip', '101', 'learn', 'learning', 'teach', 'teaching', 'class', 'classe', 'lesson', 'lesson', 'course', 'course', 'help', 'tip', 'beginn', 'skill', 'skills']);

// Light stemming: lowercase, strip punctuation, drop a trailing plural "s"/"es" (cookies -> cookie, classes -> class).
function topicTokens(t) {
  return normalizeTopic(t).replace(/[^\p{L}\p{N}+#]+/gu, ' ').split(' ').filter(Boolean).map((w) => {
    if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  });
}

/**
 * Forgiving topic match: equal after normalizing, or every meaningful word of the shorter topic appears in the longer one
 * ("AI" ~ "AI tools", "cookie" ~ "Baking cookies"). Single short words (< 3 chars, except "ai") and filler words don't
 * loosely match, so "C" never matches "C++" and "tips" never matches "photography tips".
 */
function topicsMatch(a, b) {
  const na = normalizeTopic(a), nb = normalizeTopic(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = topicTokens(a), tb = topicTokens(b);
  if (!ta.length || !tb.length) return false;
  if (ta.join(' ') === tb.join(' ')) return true;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const meaningful = short.filter((w) => !STOP_WORDS.has(w));
  if (!meaningful.length) return false;
  if (meaningful.length === 1 && meaningful[0].length < 3 && meaningful[0] !== 'ai') return false;
  const set = new Set(long);
  return meaningful.every((w) => set.has(w));
}

function oppositeRole(role) {
  if (role === 'learn') return 'teach';
  if (role === 'teach') return 'learn';
  throw new Error('invalid role: ' + role);
}

/**
 * users: [{id, lat, lng, max_distance_mi?, topics:[{topic, role}]}]
 * shop: {lat, lng}; invite: {creatorId, role, topic}
 * radius: the invite's radius (1-15 mi). A user is only included if distance <= min(radius, their max_distance_mi).
 * Returns [{userId, distance}] sorted by distance.
 */
function findRecipients(users, shop, invite, radius = MATCH_RADIUS_MI) {
  const topic = normalizeTopic(invite.topic);
  const want = oppositeRole(invite.role);
  const out = [];
  for (const u of users) {
    if (u.id === invite.creatorId) continue;
    if (u.lat == null || u.lng == null || isNaN(u.lat) || isNaN(u.lng)) continue;
    if (!(u.topics || []).some((t) => t.role === want && topicsMatch(t.topic, topic))) continue;
    const limit = Math.min(clampRadius(radius) ?? MATCH_RADIUS_MI, clampRadius(u.max_distance_mi) ?? MATCH_RADIUS_MI);
    const d = haversineMiles(shop.lat, shop.lng, u.lat, u.lng);
    if (d <= limit) out.push({ userId: u.id, distance: Math.round(d * 10) / 10 });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

module.exports = { haversineMiles, normalizeTopic, topicsMatch, topicTokens, oppositeRole, findRecipients, clampRadius, MATCH_RADIUS_MI, MIN_RADIUS_MI };
