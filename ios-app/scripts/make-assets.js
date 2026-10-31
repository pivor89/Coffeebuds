// Generates the iOS app icon (every size) and launch splash from the gold "CB" monogram.
// Source: ../assets/icon-source.jpg (same art as the website icons, see ../scripts/icons.js). Run: npm run assets
const sharp = require('sharp'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const src = path.join(root, 'assets', 'icon-source.jpg');
const xc = path.join(__dirname, '..', 'ios', 'App', 'App', 'Assets.xcassets');
const FX = 0.503, FY = 0.482, FW = 0.361; // monogram centre x/y and width, as fractions of the source (see scripts/icons.js)

// Square crop centred on the monogram; k = side as a multiple of the monogram width. Edge pixels extend the gradient.
async function square(k) {
  const meta = await sharp(src).metadata();
  const side = Math.round(k * FW * meta.width), CX = FX * meta.width, CY = FY * meta.height;
  const left = Math.round(CX - side / 2), top = Math.round(CY - side / 2);
  const pad = { left: Math.max(0, -left), top: Math.max(0, -top), right: Math.max(0, left + side - meta.width), bottom: Math.max(0, top + side - meta.height) };
  const ext = await sharp(src).extend({ ...pad, extendWith: 'copy' }).toBuffer();
  return sharp(ext).extract({ left: left + pad.left, top: top + pad.top, width: side, height: side }).png().toBuffer();
}

// Every iPhone / iPad / App Store slot (points x scale). Apple rejects icons with alpha, so all are flattened RGB.
const SLOTS = [
  ['iphone', 20, [2, 3]], ['iphone', 29, [2, 3]], ['iphone', 40, [2, 3]], ['iphone', 60, [2, 3]],
  ['ipad', 20, [1, 2]], ['ipad', 29, [1, 2]], ['ipad', 40, [1, 2]], ['ipad', 76, [1, 2]], ['ipad', 83.5, [2]],
  ['ios-marketing', 1024, [1]],
];

(async () => {
  const icon = await square(1.6); // monogram ~62% of the icon width, same framing as the web icons
  const dir = path.join(xc, 'AppIcon.appiconset'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const images = []; const written = new Set();
  for (const [idiom, pt, scales] of SLOTS) for (const s of scales) {
    const px = Math.round(pt * s), file = `AppIcon-${px}.png`;
    if (!written.has(px)) { await sharp(icon).resize(px, px, { kernel: 'lanczos3' }).flatten({ background: '#2B1D14' }).removeAlpha().png({ compressionLevel: 9 }).toFile(path.join(dir, file)); written.add(px); }
    images.push({ filename: file, idiom, scale: `${s}x`, size: `${pt}x${pt}` });
  }
  fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2) + '\n');

  // Launch splash: 2732x2732 (scaled to fill), monogram ~20% wide so it stays clear of the crop on every iPhone.
  const sp = path.join(xc, 'Splash.imageset'); fs.rmSync(sp, { recursive: true, force: true }); fs.mkdirSync(sp, { recursive: true });
  // Background: a smooth espresso gradient. Foreground: the monogram, feathered with a radial mask.
  const S = 2732, M = 640;
  // Espresso radial gradient sampled from the source art (warm centre, darker edges).
  const bg = await sharp(Buffer.from(`<svg width="${S}" height="${S}"><defs><radialGradient id="b" cx="0.5" cy="0.5" r="0.75"><stop offset="0" stop-color="rgb(58,35,17)"/><stop offset="0.45" stop-color="rgb(42,25,12)"/><stop offset="1" stop-color="rgb(22,13,8)"/></radialGradient></defs><rect width="${S}" height="${S}" fill="url(#b)"/></svg>`)).png().toBuffer();
  const mask = Buffer.from(`<svg width="${M}" height="${M}"><defs><radialGradient id="g"><stop offset="0.55" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient></defs><rect width="${M}" height="${M}" fill="url(#g)"/></svg>`);
  const mono = await sharp(await square(1.5)).resize(M, M).joinChannel(await sharp(mask).greyscale().raw().toBuffer(), { raw: { width: M, height: M, channels: 1 } }).png().toBuffer();
  const splash = await sharp(bg).composite([{ input: mono, gravity: 'center' }]).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
  const names = ['splash-2732x2732-2.png', 'splash-2732x2732-1.png', 'splash-2732x2732.png'];
  for (const n of names) fs.writeFileSync(path.join(sp, n), splash);
  fs.writeFileSync(path.join(sp, 'Contents.json'), JSON.stringify({ images: names.map((filename, i) => ({ idiom: 'universal', filename, scale: `${i + 1}x` })), info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
  // Store-ready 1024 icon for App Store Connect, alongside the listing copy.
  const store = path.join(root, 'appstore'); fs.mkdirSync(store, { recursive: true });
  await sharp(icon).resize(1024, 1024).removeAlpha().png().toFile(path.join(store, 'app-icon-1024.png'));
  console.log(`iOS assets: ${written.size} icon sizes, ${images.length} slots, splash 2732x2732`);
})().catch((e) => { console.error(e); process.exit(1); });
