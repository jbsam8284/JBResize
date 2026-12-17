/* JB Resize engine: sizes, file-size search, signature cleaning and file headers.
   No page code here, so it can be tested on its own with Node. */
(function (root) {
  'use strict';

  const UNITS = { px: 1, cm: 1 / 2.54, mm: 1 / 25.4, in: 1 };

  // Common sizes. They are starting points only: forms state their own numbers.
  const PRESETS = [
    { id: 'p200', kind: 'photo', label: 'Photo 200 × 230 px, 20–50 KB', mode: 'exact', w: 200, h: 230, unit: 'px', dpi: 200, min: 20, max: 50 },
    { id: 'p35', kind: 'photo', label: 'Photo 3.5 × 4.5 cm, 20–100 KB', mode: 'exact', w: 3.5, h: 4.5, unit: 'cm', dpi: 300, min: 20, max: 100 },
    { id: 'p600', kind: 'photo', label: 'Square photo 600 × 600 px, 50–200 KB', mode: 'exact', w: 600, h: 600, unit: 'px', dpi: 300, min: 50, max: 200 },
    { id: 's140', kind: 'signature', label: 'Signature 140 × 60 px, 10–20 KB', mode: 'exact', w: 140, h: 60, unit: 'px', dpi: 200, min: 10, max: 20 },
    { id: 's35', kind: 'signature', label: 'Signature 3.5 × 1.5 cm, 10–30 KB', mode: 'exact', w: 3.5, h: 1.5, unit: 'cm', dpi: 300, min: 10, max: 30 },
    { id: 'a100', kind: 'any', label: 'Any size, under 100 KB', mode: 'any', w: 1200, h: 0, unit: 'px', dpi: 200, min: 0, max: 100 },
    { id: 'a50', kind: 'any', label: 'Any size, under 50 KB', mode: 'any', w: 1000, h: 0, unit: 'px', dpi: 200, min: 0, max: 50 },
    { id: 'a20', kind: 'any', label: 'Any size, under 20 KB', mode: 'any', w: 600, h: 0, unit: 'px', dpi: 200, min: 0, max: 20 }
  ];

  function toPx(value, unit, dpi) {
    const v = +value, d = +dpi || 200;
    if (!isFinite(v) || v <= 0) return 0;
    if (unit === 'px' || !UNITS[unit]) return Math.round(v);
    return Math.max(1, Math.round(v * UNITS[unit] * d));
  }
  function fromPx(px, unit, dpi) {
    if (unit === 'px' || !UNITS[unit]) return px;
    return px / ((+dpi || 200) * UNITS[unit]);
  }

  // Forms count a KB as 1,000 or 1,024 bytes. Aim inside the range either way.
  function limits(minKB, maxKB) {
    const mn = Math.max(0, +minKB || 0), mx = Math.max(0, +maxKB || 0);
    let minBytes = Math.ceil(mn * 1024), maxBytes = mx ? Math.floor(mx * 1000) : Infinity;
    let strict = true;
    if (minBytes > maxBytes) { minBytes = Math.ceil(mn * 1000); maxBytes = Math.floor(mx * 1024); strict = false; }
    return { minBytes, maxBytes, strict };
  }

  // Find the best JPEG quality that keeps the file at or under maxBytes.
  // encode(q) resolves to an object with a numeric .size (a Blob works).
  async function searchQuality(encode, minBytes, maxBytes, opts) {
    const o = opts || {};
    const lo0 = o.lo != null ? o.lo : 0.05, hi0 = o.hi != null ? o.hi : 1, steps = o.steps || 9;
    const tries = [];
    const run = async q => { const r = await encode(q); tries.push({ q, size: r.size }); return r; };
    let best = await run(hi0);
    if (best.size <= maxBytes) return { q: hi0, out: best, status: best.size >= minBytes ? 'ok' : 'small', tries };
    let low = await run(lo0);
    if (low.size > maxBytes) return { q: lo0, out: low, status: 'big', tries };
    let lo = lo0, hi = hi0, out = low;
    for (let i = 0; i < steps; i++) {
      const mid = (lo + hi) / 2;
      const r = await run(mid);
      if (r.size <= maxBytes) { lo = mid; out = r; if (r.size >= minBytes && maxBytes - r.size < maxBytes * 0.03) break; }
      else hi = mid;
    }
    return { q: lo, out, status: out.size >= minBytes ? 'ok' : 'small', tries };
  }

  // "Any size": keep the shape and shrink the picture until the file fits.
  // encode(scale, q) resolves to {size}. Quality stays at or above qFloor.
  async function searchScale(encode, minBytes, maxBytes, qFloor) {
    let scale = 1, res = null;
    for (let i = 0; i < 12; i++) {
      res = await searchQuality(q => encode(scale, q), minBytes, maxBytes, { lo: qFloor, steps: 7 });
      res.scale = scale;
      if (res.status !== 'big') return res;
      const ratio = maxBytes / res.out.size;
      scale *= Math.max(0.35, Math.min(0.92, Math.sqrt(ratio) * 0.95));
      if (scale < 0.02) break;
    }
    return res;
  }

  function cropForAspect(srcW, srcH, aspect) {
    if (!aspect || !isFinite(aspect)) return { x: 0, y: 0, w: srcW, h: srcH };
    let w = srcW, h = w / aspect;
    if (h > srcH) { h = srcH; w = h * aspect; }
    return { x: (srcW - w) / 2, y: (srcH - h) / 2, w, h };
  }

  // Keep a crop box inside the picture and, if asked, at a fixed shape.
  function fitCrop(c, srcW, srcH, aspect, minSize) {
    const m = minSize || 8;
    let { x, y, w, h } = c;
    w = Math.max(m, Math.min(w, srcW)); h = Math.max(m, Math.min(h, srcH));
    if (aspect) {
      if (w / h > aspect) w = h * aspect; else h = w / aspect;
      if (w > srcW) { w = srcW; h = w / aspect; }
      if (h > srcH) { h = srcH; w = h * aspect; }
    }
    x = Math.max(0, Math.min(x, srcW - w)); y = Math.max(0, Math.min(y, srcH - h));
    return { x, y, w, h };
  }

  function luminance(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }

  // Paper brightness around each spot, so shadows across a photographed page are evened out.
  function paperLevel(lum, w, h) {
    const B = Math.max(8, Math.round(Math.min(w, h) / 10));
    const bw = Math.ceil(w / B), bh = Math.ceil(h / B);
    const grid = new Float32Array(bw * bh);
    const hist = new Uint32Array(256);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      hist.fill(0); let n = 0;
      const x1 = Math.min(w, (bx + 1) * B), y1 = Math.min(h, (by + 1) * B);
      for (let y = by * B; y < y1; y++) for (let x = bx * B; x < x1; x++) { hist[lum[y * w + x] | 0]++; n++; }
      let k = Math.floor(n * 0.1), v = 255;
      while (v > 0 && k >= hist[v]) { k -= hist[v]; v--; }
      grid[by * bw + bx] = Math.max(v, 30);
    }
    // smooth, and do not let a block full of ink pull the level down
    const sm = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let mx = 0, s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = bx + dx, Y = by + dy; if (X < 0 || Y < 0 || X >= bw || Y >= bh) continue;
        const g = grid[Y * bw + X]; s += g; n++; if (g > mx) mx = g;
      }
      sm[by * bw + bx] = Math.max(s / n, mx * 0.9);
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / B - 0.5)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
        const a = sm[y0 * bw + x0] * (1 - tx) + sm[y0 * bw + x1] * tx;
        const b = sm[y1 * bw + x0] * (1 - tx) + sm[y1 * bw + x1] * tx;
        out[y * w + x] = a * (1 - ty) + b * ty;
      }
    }
    return out;
  }

  const INK = { blue: [22, 45, 150], black: [0, 0, 0] };

  // Turn the paper white and the ink dark. img = {data, width, height} (ImageData).
  // strength 0..100. ink: 'keep' | 'black' | 'blue'. Returns the share of the picture that is ink.
  function cleanSignature(img, strength, ink) {
    const { data: d, width: w, height: h } = img;
    const n = w * h, lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = luminance(d, i * 4);
    const paper = paperLevel(lum, w, h);
    const s = Math.max(0, Math.min(100, strength == null ? 60 : strength)) / 100;
    const hi = 0.93 - 0.18 * s;   // at or above this share of the paper level: white
    const lo = hi - 0.42 + 0.12 * s; // at or below: full ink
    const col = INK[ink];
    let inkCount = 0;
    for (let i = 0; i < n; i++) {
      const r = lum[i] / paper[i];
      let t = (r - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t; // 1 = white
      t = t * t * (3 - 2 * t);
      const j = i * 4;
      if (t < 0.5) inkCount++;
      if (col) {
        d[j] = col[0] + (255 - col[0]) * t; d[j + 1] = col[1] + (255 - col[1]) * t; d[j + 2] = col[2] + (255 - col[2]) * t;
      } else {
        // keep the ink's own colour, made a little deeper
        const k = 1 - t;
        d[j] = 255 - (255 - d[j] * 0.8) * k; d[j + 1] = 255 - (255 - d[j + 1] * 0.8) * k; d[j + 2] = 255 - (255 - d[j + 2] * 0.8) * k;
      }
      d[j + 3] = 255;
    }
    return inkCount / n;
  }

  // Box around the ink after cleaning, with a margin. Returns null when there is no clear ink.
  // The signature is taken as the biggest patch of ink plus the ink close to it, so stray
  // marks, printed words or the edge of the paper further away are left out.
  function inkBox(img, pad) {
    const { data: d, width: w, height: h } = img;
    const f = Math.max(1, Math.ceil(Math.max(w, h) / 320));
    const gw = Math.ceil(w / f), gh = Math.ceil(h / f);
    const g = new Uint8Array(gw * gh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (luminance(d, (y * w + x) * 4) < 128) g[((y / f) | 0) * gw + ((x / f) | 0)] = 1;
    }
    // join strokes that nearly touch
    const m2 = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < gw && Y < gh && g[Y * gw + X]) { on = 1; break; }
      }
      m2[y * gw + x] = on;
    }
    const lab = new Int32Array(gw * gh), comps = [], stack = [];
    for (let i = 0; i < gw * gh; i++) {
      if (!m2[i] || lab[i]) continue;
      const c = { n: 0, x0: gw, y0: gh, x1: -1, y1: -1 }, id = comps.length + 1;
      lab[i] = id; stack.push(i);
      while (stack.length) {
        const k = stack.pop(), x = k % gw, y = (k / gw) | 0;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        if (x > 0 && m2[k - 1] && !lab[k - 1]) { lab[k - 1] = id; stack.push(k - 1); }
        if (x < gw - 1 && m2[k + 1] && !lab[k + 1]) { lab[k + 1] = id; stack.push(k + 1); }
        if (y > 0 && m2[k - gw] && !lab[k - gw]) { lab[k - gw] = id; stack.push(k - gw); }
        if (y < gh - 1 && m2[k + gw] && !lab[k + gw]) { lab[k + gw] = id; stack.push(k + gw); }
      }
      comps.push(c);
    }
    if (!comps.length) return null;
    comps.sort((a, b) => b.n - a.n);
    const main = comps[0];
    if (main.n < 6) return null;
    const box = { x0: main.x0, y0: main.y0, x1: main.x1, y1: main.y1 };
    const used = new Uint8Array(comps.length); used[0] = 1;
    for (let changed = true; changed;) {
      changed = false;
      const reach = Math.max(4, Math.round(Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.18));
      comps.forEach((c, i) => {
        if (used[i]) return;
        if (c.x1 < box.x0 - reach || c.x0 > box.x1 + reach || c.y1 < box.y0 - reach || c.y0 > box.y1 + reach) return;
        used[i] = 1; changed = true;
        box.x0 = Math.min(box.x0, c.x0); box.y0 = Math.min(box.y0, c.y0); box.x1 = Math.max(box.x1, c.x1); box.y1 = Math.max(box.y1, c.y1);
      });
    }
    const x0 = box.x0 * f, y0 = box.y0 * f, x1 = Math.min(w - 1, box.x1 * f + f - 1), y1 = Math.min(h - 1, box.y1 * f + f - 1);
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    const p = pad == null ? 0.08 : pad;
    const m = Math.round(Math.max(x1 - x0, y1 - y0) * p);
    const X0 = Math.max(0, x0 - m), Y0 = Math.max(0, y0 - m), X1 = Math.min(w, x1 + 1 + m), Y1 = Math.min(h, y1 + 1 + m);
    return { x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0 };
  }

  // Grow a box to a set shape around its centre, staying inside the picture where possible.
  function growToAspect(b, aspect, srcW, srcH) {
    let w = b.w, h = b.h;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    if (w > srcW) { w = srcW; h = w / aspect; }
    if (h > srcH) { h = srcH; w = h * aspect; }
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return fitCrop({ x: cx - w / 2, y: cy - h / 2, w, h }, srcW, srcH, aspect);
  }

  function brighten(img, amount) {
    const a = +amount || 0; if (!a) return;
    const d = img.data, k = a / 100;
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) {
      const v = d[i + c] / 255;
      const o = k > 0 ? 1 - Math.pow(1 - v, 1 + k * 1.5) : Math.pow(v, 1 - k * 1.5);
      d[i + c] = Math.round(o * 255);
    }
  }

  // ---------- file headers ----------
  function setJpegDpi(bytes, dpi) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = Math.max(1, Math.min(65535, Math.round(+dpi || 0)));
    if (!(b[0] === 0xFF && b[1] === 0xD8) || !dpi) return b;
    if (b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46 && b[10] === 0) {
      const o = new Uint8Array(b);
      o[13] = 1; o[14] = v >> 8; o[15] = v & 255; o[16] = v >> 8; o[17] = v & 255;
      return o;
    }
    const app0 = [0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1, v >> 8, v & 255, v >> 8, v & 255, 0, 0];
    const o = new Uint8Array(b.length + app0.length);
    o.set(b.subarray(0, 2), 0); o.set(app0, 2); o.set(b.subarray(2), 2 + app0.length);
    return o;
  }

  function readJpegDpi(bytes) {
    const b = bytes;
    if (b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46 && b[13] === 1) return (b[14] << 8) | b[15];
    return 0;
  }

  // Adds empty comment blocks so a JPEG reaches a minimum size. The picture is unchanged.
  function padJpeg(bytes, targetBytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let need = targetBytes - b.length;
    if (need <= 0) return b;
    const segs = [];
    while (need > 0) {
      const body = Math.max(1, Math.min(65533, need - 4));
      const seg = new Uint8Array(body + 4);
      seg[0] = 0xFF; seg[1] = 0xFE; seg[2] = (body + 2) >> 8; seg[3] = (body + 2) & 255;
      seg.fill(0x20, 4);
      segs.push(seg); need -= seg.length;
    }
    // after SOI and APP0 (if there is one)
    let at = 2;
    if (b[2] === 0xFF && b[3] === 0xE0) at = 4 + ((b[4] << 8) | b[5]);
    const total = b.length + segs.reduce((s, x) => s + x.length, 0);
    const o = new Uint8Array(total);
    o.set(b.subarray(0, at), 0); let p = at;
    segs.forEach(s => { o.set(s, p); p += s.length; });
    o.set(b.subarray(at), p);
    return o;
  }

  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b, s, e) { let c = 0xFFFFFFFF; for (let i = s; i < e; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  function setPngDpi(bytes, dpi) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!(b[0] === 0x89 && b[1] === 0x50) || !dpi) return b;
    const ppm = Math.round(dpi / 0.0254);
    // drop any pHYs already there
    const parts = [b.subarray(0, 8)];
    let p = 8, ihdrEnd = 0;
    while (p + 8 <= b.length) {
      const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
      const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      const end = p + 12 + len;
      if (type !== 'pHYs') parts.push(b.subarray(p, end));
      if (type === 'IHDR') ihdrEnd = parts.length;
      p = end;
    }
    const ch = new Uint8Array(21);
    ch[3] = 9; ch.set([0x70, 0x48, 0x59, 0x73], 4);
    const dv = new DataView(ch.buffer);
    dv.setUint32(8, ppm); dv.setUint32(12, ppm); ch[16] = 1;
    dv.setUint32(17, crc32(ch, 4, 17));
    parts.splice(ihdrEnd, 0, ch);
    const total = parts.reduce((s, x) => s + x.length, 0);
    const o = new Uint8Array(total); let q = 0;
    parts.forEach(x => { o.set(x, q); q += x.length; });
    return o;
  }

  function kbText(bytes) {
    const kb = bytes / 1024;
    return (kb < 10 ? kb.toFixed(1) : Math.round(kb).toString()) + ' KB';
  }

  function fileName(base, kind, w, h, bytes, ext) {
    const clean = String(base || '').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || kind;
    return clean + '_' + w + 'x' + h + '_' + Math.max(1, Math.round(bytes / 1024)) + 'KB.' + ext;
  }

  const api = { UNITS, PRESETS, toPx, fromPx, limits, searchQuality, searchScale, cropForAspect, fitCrop, cleanSignature, inkBox, growToAspect, brighten, setJpegDpi, readJpegDpi, padJpeg, setPngDpi, crc32, kbText, fileName, paperLevel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RSEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
