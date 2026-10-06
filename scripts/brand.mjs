// Draws Episodic's icon and writes every brand asset from one definition: the iOS Icon Composer
// bundle, the PNG icons and splash images, and the website's favicons. No dependencies.
//
//   node scripts/brand.mjs
//
// The mark is a play button cut into three episodes. Change the shapes or colors here and rerun.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Same as `tint` in src/constants/theme.ts. */
const TINT = { light: '#B0216A', dark: '#FF74B4' };
/** The icon background, top to bottom. Icon Composer makes its own gradient from TINT.light. */
const GRADIENT = ['#BA3C7C', '#961C5A'];
const WHITE = '#FFFFFF';

// Geometry on the 1024 x 1024 icon canvas. The triangle sits a little right of center so it looks centered.
const CANVAS = 1024;
const LEFT = 300;
const RIGHT = 800;
const TOP = 232;
const BOTTOM = 792;
const GAP = 40;
const OUTER_RADIUS = 40;
const CUT_RADIUS = 14;

/** Corner points of the three pieces, clockwise, each with its corner radius. */
function glyph() {
  const middle = (TOP + BOTTOM) / 2;
  const width = (RIGHT - LEFT - 2 * GAP) / 3;
  const topAt = (x) => TOP + ((middle - TOP) * (x - LEFT)) / (RIGHT - LEFT);
  const bottomAt = (x) => BOTTOM - ((BOTTOM - middle) * (x - LEFT)) / (RIGHT - LEFT);
  return [0, 1, 2].map((i) => {
    const x0 = LEFT + i * (width + GAP);
    const x1 = x0 + width;
    if (i === 2) {
      return [
        [x0, topAt(x0), CUT_RADIUS],
        [RIGHT, middle, OUTER_RADIUS],
        [x0, bottomAt(x0), CUT_RADIUS],
      ];
    }
    const r = i === 0 ? OUTER_RADIUS : CUT_RADIUS;
    return [
      [x0, topAt(x0), r],
      [x1, topAt(x1), CUT_RADIUS],
      [x1, bottomAt(x1), CUT_RADIUS],
      [x0, bottomAt(x0), r],
    ];
  });
}

function roundedSquare(size, radius) {
  return [
    [0, 0, radius],
    [size, 0, radius],
    [size, size, radius],
    [0, size, radius],
  ];
}

// Rounded corners --------------------------------------------------------------------------------

function unit(x, y) {
  const length = Math.hypot(x, y);
  return [x / length, y / length];
}

/** Where each corner's arc starts and ends, and its center. */
function corners(points) {
  return points.map(([x, y, r], i) => {
    const [px, py] = points[(i + points.length - 1) % points.length];
    const [nx, ny] = points[(i + 1) % points.length];
    const a = unit(px - x, py - y);
    const b = unit(nx - x, ny - y);
    const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1])));
    const along = r / Math.tan(angle / 2);
    const bisector = unit(a[0] + b[0], a[1] + b[1]);
    const toCenter = r / Math.sin(angle / 2);
    return {
      r,
      from: [x + a[0] * along, y + a[1] * along],
      to: [x + b[0] * along, y + b[1] * along],
      center: [x + bisector[0] * toCenter, y + bisector[1] * toCenter],
    };
  });
}

const num = (n) => String(Math.round(n * 100) / 100);

function svgPath(points) {
  const list = corners(points);
  let d = `M${num(list[0].to[0])} ${num(list[0].to[1])}`;
  for (let i = 1; i <= list.length; i++) {
    const c = list[i % list.length];
    d += `L${num(c.from[0])} ${num(c.from[1])}A${num(c.r)} ${num(c.r)} 0 0 1 ${num(c.to[0])} ${num(c.to[1])}`;
  }
  return `${d}Z`;
}

/** The rounded shape as a dense polygon, for drawing pixels. */
function outline(points) {
  const result = [];
  for (const c of corners(points)) {
    const start = Math.atan2(c.from[1] - c.center[1], c.from[0] - c.center[0]);
    let end = Math.atan2(c.to[1] - c.center[1], c.to[0] - c.center[0]);
    while (end < start) end += 2 * Math.PI;
    for (let s = 0; s <= 24; s++) {
      const angle = start + ((end - start) * s) / 24;
      result.push([c.center[0] + c.r * Math.cos(angle), c.center[1] + c.r * Math.sin(angle)]);
    }
  }
  return result;
}

// Pixels -----------------------------------------------------------------------------------------

function hex(color) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
}

/** An image of premultiplied RGBA values from 0 to 1. */
function image(size) {
  return { size, data: new Float32Array(size * size * 4) };
}

/** Signed distance from a point to a polygon: negative inside. */
function distance(polygon, px, py) {
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const ex = xj - xi;
    const ey = yj - yi;
    const wx = px - xi;
    const wy = py - yi;
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    if (yi > py !== yj > py && px < (ex * (py - yi)) / ey + xi) inside = !inside;
  }
  return (inside ? -1 : 1) * Math.sqrt(best);
}

/**
 * Paints shapes given in canvas units onto `img`, scaled by `scale` and moved by `offset` pixels.
 * `color` is a hex string or a function of the pixel position returning one.
 */
function paint(img, shapes, color, { scale = img.size / CANVAS, offset = [0, 0] } = {}) {
  for (const shape of shapes) {
    const polygon = outline(shape).map(([x, y]) => [x * scale + offset[0], y * scale + offset[1]]);
    const xs = polygon.map((p) => p[0]);
    const ys = polygon.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1);
    const x1 = Math.min(img.size - 1, Math.ceil(Math.max(...xs)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1);
    const y1 = Math.min(img.size - 1, Math.ceil(Math.max(...ys)) + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        // Coverage from the distance to the edge gives smooth, antialiased edges.
        const alpha = Math.max(0, Math.min(1, 0.5 - distance(polygon, x + 0.5, y + 0.5)));
        if (alpha === 0) continue;
        const rgb = hex(typeof color === 'function' ? color(x, y) : color);
        const i = (y * img.size + x) * 4;
        for (let c = 0; c < 3; c++) img.data[i + c] = rgb[c] * alpha + img.data[i + c] * (1 - alpha);
        img.data[i + 3] = alpha + img.data[i + 3] * (1 - alpha);
      }
    }
  }
  return img;
}

function gradient(size) {
  const [top, bottom] = GRADIENT.map(hex);
  return (_x, y) => {
    const t = (y + 0.5) / size;
    return `#${top.map((c, i) => Math.round((c + (bottom[i] - c) * t) * 255).toString(16).padStart(2, '0')).join('')}`;
  };
}

/** The glyph placed in a square `size` pixels wide, at `share` of the icon's size. */
function glyphIn(size, share) {
  const scale = (size / CANVAS) * share;
  const shift = (size - CANVAS * scale) / 2;
  return { scale, offset: [shift, shift] };
}

// PNG files --------------------------------------------------------------------------------------

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** Encodes `img` as a PNG. Opaque images are saved without an alpha channel, as App Store icons must be. */
function png(img, { opaque }) {
  const { size, data } = img;
  const channels = opaque ? 3 : 4;
  const stride = size * channels;
  const rows = [];
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const alpha = data[i + 3];
      if (opaque && alpha < 0.999) throw new Error(`Pixel ${x},${y} is see-through in an opaque image`);
      for (let c = 0; c < 3; c++) {
        const value = opaque ? data[i + c] : alpha > 0 ? data[i + c] / alpha : 0;
        row[x * channels + c] = Math.round(Math.max(0, Math.min(1, value)) * 255);
      }
      if (!opaque) row[x * channels + 3] = Math.round(alpha * 255);
    }
    rows.push(filterRow(row, previous, channels));
    previous = row;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Picks the PNG row filter with the smallest output, which keeps gradients small. */
function filterRow(row, previous, channels) {
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let best = null;
  let bestScore = Infinity;
  for (let type = 0; type < 5; type++) {
    const out = Buffer.alloc(row.length + 1);
    out[0] = type;
    let score = 0;
    for (let i = 0; i < row.length; i++) {
      const left = i >= channels ? row[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][type];
      const value = (row[i] - predicted) & 0xff;
      out[i + 1] = value;
      score += value < 128 ? value : 256 - value;
    }
    if (score < bestScore) {
      best = out;
      bestScore = score;
    }
  }
  return best;
}

// SVG files --------------------------------------------------------------------------------------

function glyphSvg(color) {
  return glyph()
    .map((shape) => `<path fill="${color}" d="${svgPath(shape)}"/>`)
    .join('');
}

const iconSvg = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS} ${CANVAS}">`,
  `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset="1" stop-color="${GRADIENT[1]}"/></linearGradient></defs>`,
  `<path fill="url(#bg)" d="${svgPath(roundedSquare(CANVAS, 230))}"/>`,
  glyphSvg(WHITE),
  '</svg>\n',
].join('');

// Icon Composer bundle: the glyph as one layer on a background Icon Composer fills from the tint.
// Xcode turns it into the Liquid Glass icon on iOS 26 and flat icons for older versions.
const tint = hex(TINT.light).map((c) => c.toFixed(5));
const iconJson = {
  fill: { 'automatic-gradient': `extended-srgb:${tint.join(',')},1.00000` },
  groups: [
    {
      layers: [{ 'image-name': 'glyph.svg', name: 'glyph' }],
      shadow: { kind: 'neutral', opacity: 0.5 },
      translucency: { enabled: true, value: 0.5 },
    },
  ],
  'supported-platforms': { circles: ['watchOS'], squares: 'shared' },
};

// Output -----------------------------------------------------------------------------------------

function write(path, contents) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
  console.log(`${path} (${contents.length} bytes)`);
}

/** Full-bleed icon: the system rounds the corners. */
function flatIcon(size) {
  const img = paint(image(size), [roundedSquare(CANVAS, 0)], gradient(size));
  return paint(img, glyph(), WHITE);
}

// iOS: Liquid Glass icon from Icon Composer, plus the plain icon Expo uses elsewhere.
write(
  'assets/episodic.icon/Assets/glyph.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">${glyphSvg(WHITE)}</svg>\n`,
);
write('assets/episodic.icon/icon.json', `${JSON.stringify(iconJson, null, 2)}\n`);
write('assets/images/icon.png', png(flatIcon(1024), { opaque: true }));

// Splash screen: the glyph in the tint color, on the app's own background.
for (const [file, color] of [
  ['assets/images/splash-icon.png', TINT.light],
  ['assets/images/splash-icon-dark.png', TINT.dark],
]) {
  write(file, png(paint(image(264), glyph(), color, glyphIn(264, CANVAS / 600)), { opaque: false }));
}

// Android adaptive icon: the glyph has to stay inside the middle 66 of 108 dp, which every mask keeps.
write('assets/images/android-icon-background.png', png(paint(image(512), [roundedSquare(CANVAS, 0)], gradient(512)), { opaque: true }));
write('assets/images/android-icon-foreground.png', png(paint(image(512), glyph(), WHITE, glyphIn(512, 0.62)), { opaque: false }));
write('assets/images/android-icon-monochrome.png', png(paint(image(432), glyph(), WHITE, glyphIn(432, 0.62)), { opaque: false }));

// Web app favicon, and the website's icons.
const favicon = paint(image(48), [roundedSquare(CANVAS, 230)], gradient(48));
write('assets/images/favicon.png', png(paint(favicon, glyph(), WHITE), { opaque: false }));
write('site/src/static/favicon.svg', iconSvg);
write('site/src/static/apple-touch-icon.png', png(flatIcon(180), { opaque: true }));

// The web app's install icons (public/ is copied into the web export). They also show in notifications.
const roundedIcon = (size) => paint(paint(image(size), [roundedSquare(CANVAS, 230)], gradient(size)), glyph(), WHITE);
write('public/icon-192.png', png(roundedIcon(192), { opaque: false }));
write('public/icon-512.png', png(roundedIcon(512), { opaque: false }));
// Maskable icons get cropped to a circle or squircle, so the glyph stays inside the middle 80%.
const maskable = paint(paint(image(512), [roundedSquare(CANVAS, 0)], gradient(512)), glyph(), WHITE, glyphIn(512, 0.8));
write('public/icon-maskable-512.png', png(maskable, { opaque: true }));
write('public/apple-touch-icon.png', png(flatIcon(180), { opaque: true }));
