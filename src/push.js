// Push notifications for the iOS app (Capacitor) via Apple Push Notification service (APNs).
// Token-based auth (.p8 key, ES256 JWT) over HTTP/2, using only Node built-ins. When APNS_* isn't configured this is a no-op,
// so the website and local dev never try to push.
//
// TODO(Alex, once the Apple Developer account exists):
//   1. developer.apple.com → Certificates, IDs & Profiles → Keys → "+" → enable "Apple Push Notifications service (APNs)" → download the .p8 (one-time download).
//   2. On Render (Environment), set:
//        APNS_KEY_ID      the 10-character Key ID shown next to the key
//        APNS_TEAM_ID     your 10-character Team ID (Membership page)
//        APNS_KEY         the full contents of the .p8 file (paste as-is; literal "\n" sequences are also accepted)
//        APNS_BUNDLE_ID   org.coffeebuds.app (default)
//        APNS_PRODUCTION  1 for TestFlight / App Store builds; leave unset for builds run from Xcode (sandbox APNs)
//   3. Make sure the App ID org.coffeebuds.app has the "Push Notifications" capability enabled (ios-app/BUILD-IOS.md).
// Never commit the .p8 key to the repo.
const http2 = require('http2');
const crypto = require('crypto');

const cfg = () => ({
  keyId: process.env.APNS_KEY_ID || '', teamId: process.env.APNS_TEAM_ID || '',
  key: String(process.env.APNS_KEY || '').replace(/\\n/g, '\n'),
  bundleId: process.env.APNS_BUNDLE_ID || 'org.coffeebuds.app',
  host: process.env.APNS_PRODUCTION === '1' ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com',
});
const enabled = () => { const c = cfg(); return !!(c.keyId && c.teamId && c.key.includes('PRIVATE KEY')); };
const b64url = (b) => Buffer.from(b).toString('base64url');
const validToken = (t) => typeof t === 'string' && /^[a-fA-F0-9]{64,200}$/.test(t);

// APNs provider token: ES256 JWT, valid up to 1h; Apple asks to refresh no more than every 20 minutes, so cache ~50 min.
let jwtCache = { token: null, at: 0, kid: null };
function providerToken(now = Date.now(), c = cfg()) {
  if (jwtCache.token && jwtCache.kid === c.keyId && now - jwtCache.at < 50 * 60e3) return jwtCache.token;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId }));
  const body = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(now / 1000) }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: c.key, dsaEncoding: 'ieee-p1363' });
  jwtCache = { token: `${head}.${body}.${b64url(sig)}`, at: now, kid: c.keyId };
  return jwtCache.token;
}
// Apple payload. Keep it small (4 KB limit) and free of private details: it shows on the lock screen.
function payload({ title = 'CoffeeBuds', body, inviteId } = {}) {
  return { aps: { alert: { title, body: String(body || '').slice(0, 180) }, sound: 'default' }, ...(inviteId ? { invite_id: inviteId } : {}) };
}
// Sends one alert to each device token. Returns tokens Apple says are dead (caller deletes them).
async function sendToTokens(tokens, msg) {
  if (!enabled() || !tokens.length) return [];
  const c = cfg(), dead = [], json = JSON.stringify(payload(msg));
  const client = http2.connect(c.host);
  client.on('error', (e) => console.error('apns:', e.message));
  try {
    await Promise.all(tokens.map((t) => new Promise((resolve) => {
      const req = client.request({ ':method': 'POST', ':path': `/3/device/${t}`, authorization: `bearer ${providerToken()}`,
        'apns-topic': c.bundleId, 'apns-push-type': 'alert', 'apns-priority': '10', 'content-type': 'application/json' });
      let status = 0, data = '';
      req.setTimeout(10e3, () => { req.close(); resolve(); });
      req.on('response', (h) => { status = h[':status']; });
      req.on('data', (d) => { data += d; });
      req.on('end', () => {
        if (status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(data))) dead.push(t);
        else if (status !== 200) console.error(`apns ${status}: ${data.slice(0, 200)}`);
        resolve();
      });
      req.on('error', (e) => { console.error('apns:', e.message); resolve(); });
      req.end(json);
    })));
  } finally { client.close(); }
  return dead;
}
module.exports = { enabled, validToken, providerToken, payload, sendToTokens };
