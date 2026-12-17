/* JB Resize: screens, cropping, making the file, saving. Everything runs on the device. */
(function () {
  'use strict';
  const E = window.RSEngine;
  const main = document.getElementById('main');
  const SETTINGS = 'rs-settings-v1', THEME = 'rs-theme';
  const MAX_SIDE = 4000, WORK_SIDE = 1600;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg, ms) {
    const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms || 3200);
  }
  function busy(on, text) { document.getElementById('busy').hidden = !on; if (text) document.getElementById('busy-text').textContent = text; }
  const num = (v, d) => { v = parseFloat(v); return isFinite(v) ? v : d; };
  const round = (v, n) => { const p = Math.pow(10, n || 0); return Math.round(v * p) / p; };

  // ---------- settings ----------
  function presetSettings(p) {
    return { preset: p.id, mode: p.mode, w: p.w, h: p.h, unit: p.unit, dpi: p.dpi, min: p.min, max: p.max };
  }
  const DEFAULTS = {
    photo: Object.assign(presetSettings(E.PRESETS[0]), { fmt: 'jpg', bright: 0, pad: false }),
    signature: Object.assign(presetSettings(E.PRESETS[3]), { fmt: 'jpg', clean: true, strength: 60, ink: 'keep', pad: false })
  };
  function loadSettings() {
    const d = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS) || '{}');
      ['photo', 'signature'].forEach(k => { if (s[k]) Object.keys(d[k]).forEach(key => { if (s[k][key] !== undefined) d[k][key] = s[k][key]; }); });
    } catch (e) { }
    return d;
  }
  function saveSettings() { try { localStorage.setItem(SETTINGS, JSON.stringify(S.set)); } catch (e) { } }

  const S = { kind: 'photo', src: null, name: '', crop: null, set: loadSettings(), result: null, gen: 0 };
  const cur = () => S.set[S.kind];

  function target() {
    const c = cur();
    if (c.mode === 'exact') {
      const w = E.toPx(c.w, c.unit, c.dpi), h = E.toPx(c.h, c.unit, c.dpi);
      if (w > 0 && h > 0) return { exact: true, w: Math.min(w, 6000), h: Math.min(h, 6000), aspect: w / h };
      return { exact: false, long: 0 };
    }
    return { exact: false, long: E.toPx(c.w, c.unit, c.dpi) };
  }
  function aspect() { const t = target(); return t.exact ? t.aspect : 0; }

  // ---------- loading pictures ----------
  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  function toCanvas(img) {
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  async function openFile(file, kind) {
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(heic|heif|jpe?g|png|webp|gif|bmp)$/i.test(file.name)) { toast('Please choose a picture (JPG, PNG or WebP).'); return; }
    busy(true, 'Opening the picture…');
    try {
      const img = await loadImage(file);
      setSource(toCanvas(img), file.name, kind);
    } catch (e) {
      toast(/\.hei[cf]$/i.test(file.name) ? 'This browser cannot open HEIC photos. Send the photo as JPG, or set the iPhone camera to "Most Compatible".' : 'This picture could not be opened. Try a JPG or PNG.', 6000);
    } finally { busy(false); }
  }
  function setSource(canvas, name, kind) {
    S.src = canvas; S.name = name || kind; S.kind = kind || S.kind; S.result = null; S.crop = null;
    resetCrop(true);
    if (location.hash !== '#/edit') location.hash = '#/edit'; else renderEdit();
  }
  async function openSample(kind) {
    busy(true, 'Opening the sample…');
    try {
      const r = await fetch(kind === 'signature' ? 'samples/sample-signature.jpg' : 'samples/sample-photo.jpg');
      if (!r.ok) throw new Error('sample');
      const b = await r.blob();
      const img = await loadImage(new File([b], 'sample.jpg', { type: 'image/jpeg' }));
      setSource(toCanvas(img), kind === 'signature' ? 'sample-signature' : 'sample-photo', kind);
    } catch (e) { toast('The sample could not be opened. Check the internet connection and try again.'); }
    finally { busy(false); }
  }

  // ---------- crop ----------
  function resetCrop(auto) {
    if (!S.src) return;
    const a = aspect(), W = S.src.width, H = S.src.height;
    if (auto && S.kind === 'signature') { if (findSignature(true)) return; }
    if (S.kind === 'photo' && a) {
      // a photo: centre the box a little above the middle, as faces usually are
      const c = E.cropForAspect(W, H, a);
      if (c.h < H) c.y = Math.max(0, (H - c.h) * 0.35);
      S.crop = c;
    } else S.crop = E.cropForAspect(W, H, a);
  }
  function findSignature(quiet) {
    const W = S.src.width, H = S.src.height, k = Math.min(1, 900 / Math.max(W, H));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d'); g.drawImage(S.src, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height);
    E.cleanSignature(img, cur().strength, 'black');
    const b = E.inkBox(img, 0.1);
    if (!b) { if (!quiet) toast('No clear signature was found. Move the box by hand.'); return false; }
    let box = { x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k };
    const a = aspect();
    box = a ? E.growToAspect(box, a, W, H) : E.fitCrop(box, W, H, 0);
    S.crop = box;
    return true;
  }
  function turnSource(dir) {
    const s = S.src, c = document.createElement('canvas');
    c.width = s.height; c.height = s.width;
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2); g.rotate(dir * Math.PI / 2); g.drawImage(s, -s.width / 2, -s.height / 2);
    S.src = c; resetCrop(true); renderEdit(); schedule(0);
  }

  // ---------- making the file ----------
  function stepDown(src, sx, sy, sw, sh, tw, th) {
    let cur = src, cx = sx, cy = sy, cw = sw, ch = sh;
    while (cw > tw * 2 && ch > th * 2) {
      const nw = Math.max(tw, Math.round(cw / 2)), nh = Math.max(th, Math.round(ch / 2));
      const t = document.createElement('canvas'); t.width = nw; t.height = nh;
      const g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
      cur = t; cx = 0; cy = 0; cw = nw; ch = nh;
    }
    const o = document.createElement('canvas'); o.width = tw; o.height = th;
    const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, tw, th); g.imageSmoothingQuality = 'high';
    g.drawImage(cur, cx, cy, cw, ch, 0, 0, tw, th);
    return o;
  }
  function workCanvas() {
    const c = S.crop, k = Math.min(1, WORK_SIDE / Math.max(c.w, c.h));
    const w = Math.max(1, Math.round(c.w * k)), h = Math.max(1, Math.round(c.h * k));
    const wc = stepDown(S.src, c.x, c.y, c.w, c.h, w, h);
    const s = cur();
    if (S.kind === 'signature' && s.clean) {
      const g = wc.getContext('2d'), img = g.getImageData(0, 0, w, h);
      E.cleanSignature(img, s.strength, s.ink); g.putImageData(img, 0, 0);
    } else if (S.kind === 'photo' && s.bright) {
      const g = wc.getContext('2d'), img = g.getImageData(0, 0, w, h);
      E.brighten(img, s.bright); g.putImageData(img, 0, 0);
    }
    return wc;
  }
  const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), type, q));

  async function make() {
    if (!S.src || !S.crop) return;
    const gen = ++S.gen, s = cur(), t = target();
    const fmt = s.fmt === 'png' ? 'png' : 'jpg', type = fmt === 'png' ? 'image/png' : 'image/jpeg';
    const L = E.limits(s.min, s.max);
    setResultWaiting(true);
    try {
      const wc = workCanvas();
      if (gen !== S.gen) return;
      let tw, th;
      if (t.exact) { tw = t.w; th = t.h; }
      else {
        const long = t.long > 0 ? t.long : Math.max(S.crop.w, S.crop.h);
        const k = Math.min(1, long / Math.max(S.crop.w, S.crop.h));
        tw = Math.max(1, Math.round(S.crop.w * k)); th = Math.max(1, Math.round(S.crop.h * k));
      }
      const cache = new Map();
      const render = scale => {
        const w = Math.max(1, Math.round(tw * scale)), h = Math.max(1, Math.round(th * scale)), key = w + 'x' + h;
        if (!cache.has(key)) cache.set(key, stepDown(wc, 0, 0, wc.width, wc.height, w, h));
        return cache.get(key);
      };
      let res;
      if (fmt === 'jpg') {
        if (t.exact) res = await E.searchQuality(q => toBlob(render(1), type, q), L.minBytes, L.maxBytes);
        else res = await E.searchScale((sc, q) => toBlob(render(sc), type, q), L.minBytes, L.maxBytes, 0.6);
      } else {
        // PNG has no quality setting: only the pixel size changes the file size
        let scale = 1, b = await toBlob(render(1), type);
        if (!t.exact) for (let i = 0; i < 12 && b.size > L.maxBytes; i++) { scale *= Math.max(0.35, Math.min(0.92, Math.sqrt(L.maxBytes / b.size) * 0.95)); b = await toBlob(render(scale), type); }
        res = { q: 1, out: b, scale, status: b.size > L.maxBytes ? 'big' : b.size < L.minBytes ? 'small' : 'ok' };
      }
      if (gen !== S.gen) return;
      const scale = res.scale || 1, ow = Math.max(1, Math.round(tw * scale)), oh = Math.max(1, Math.round(th * scale));
      let bytes = new Uint8Array(await res.out.arrayBuffer());
      const dpi = Math.round(num(s.dpi, 0));
      bytes = fmt === 'png' ? E.setPngDpi(bytes, dpi) : E.setJpegDpi(bytes, dpi);
      let status = bytes.length > L.maxBytes ? 'big' : bytes.length < L.minBytes ? 'small' : 'ok', padded = false;
      if (status === 'small' && fmt === 'jpg' && s.pad) {
        bytes = E.padJpeg(bytes, Math.min(L.maxBytes, L.minBytes + 512));
        padded = true; status = bytes.length >= L.minBytes && bytes.length <= L.maxBytes ? 'ok' : status;
      }
      const blob = new Blob([bytes], { type });
      if (S.result && S.result.url) URL.revokeObjectURL(S.result.url);
      S.result = { blob, url: URL.createObjectURL(blob), w: ow, h: oh, bytes: bytes.length, q: res.q, status, padded, fmt, dpi, L, minKB: s.min, maxKB: s.max, exact: t.exact,
        name: E.fileName(S.name, S.kind, ow, oh, bytes.length, fmt) };
    } catch (e) {
      console.error(e);
      S.result = { error: true };
    }
    if (gen === S.gen) { setResultWaiting(false); drawResult(); }
  }
  let timer = null;
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(make, ms == null ? 350 : ms); }

  // ---------- screens ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h === 'about') return renderAbout();
    if (h === 'edit' && S.src) return renderEdit();
    if (h === 'edit') { location.replace('#/'); return; }
    renderHome();
  }

  function renderHome() {
    document.title = 'JB Resize';
    main.innerHTML =
      '<section class="hero"><h1>Make a photo or signature fit the form.</h1>' +
      '<p>Crop it, set the size in pixels or centimetres and the file size in KB. JB Resize finds the best quality that fits, and gives signatures white paper and dark ink.</p>' +
      '<div class="hero-actions"><button type="button" class="primary" data-act="pick" data-kind="photo">Choose a photo</button>' +
      '<button type="button" class="primary" data-act="pick" data-kind="signature">Choose a signature</button>' +
      (S.src ? '<a class="secondary btn" href="#/edit">Back to my ' + (S.kind === 'signature' ? 'signature' : 'photo') + '</a>' : '') + '</div>' +
      '<div class="privacy"><span class="lock" aria-hidden="true">🔒</span><p><strong>Your pictures never leave this device.</strong> JB Resize has no server. Everything is done inside your browser, and nothing is uploaded, even when you are online.</p></div></section>' +
      '<section class="install-banner" id="install-banner" hidden><div><strong>Install JB Resize</strong><p>Add it to your home screen. It works without internet.</p></div><button type="button" class="primary" id="install-main">Install app</button></section>' +
      '<h2 class="section-title">How it works</h2><ul class="tool-grid">' +
      tile('①', 'Choose', 'A photo or a signature, from the gallery or the camera') +
      tile('②', 'Crop', 'Drag the box. Signatures are found and framed for you') +
      tile('③', 'Set the size', 'Pixels, cm or mm, and the KB range the form allows') +
      tile('④', 'Save', 'Download or share the file, ready to upload') + '</ul>' +
      '<h2 class="section-title">Try it with a sample</h2><ul class="template-grid">' +
      '<li><button type="button" class="template" data-act="sample" data-kind="photo"><span class="t-mark" aria-hidden="true">☺</span><strong>Passport-style photo</strong><span class="muted small">Crop a wide photo to 200 × 230 pixels between 20 and 50 KB.</span></button></li>' +
      '<li><button type="button" class="template" data-act="sample" data-kind="signature"><span class="t-mark" aria-hidden="true">✍</span><strong>Signature on paper</strong><span class="muted small">Whiten a shadowed photo of a signature and fit it to 140 × 60 pixels, 10 to 20 KB.</span></button></li></ul>' +
      '<p class="footnote">The sizes in JB Resize are common examples, not official rules. Always check the numbers in your form’s own instructions. The samples are an invented person and an invented signature. <a href="#/about">How JB Resize works</a></p>';
    refreshInstall();
  }
  function tile(ic, t, d) { return '<li><div class="tool-tile"><span class="ic" aria-hidden="true">' + ic + '</span><strong>' + esc(t) + '</strong><span class="muted small">' + esc(d) + '</span></div></li>'; }

  function renderAbout() {
    document.title = 'How it works · JB Resize';
    main.innerHTML = '<article class="prose"><p><a href="#/" class="back">← Home</a></p><h1>How JB Resize works</h1>' +
      '<h2>Nothing is uploaded</h2><p>JB Resize is a web page that runs on your phone or computer. It has no server and no account. Your picture is read into memory, changed there and handed back to you as a download. Only your size choices are remembered, in this browser.</p>' +
      '<h2>Size in pixels, centimetres or inches</h2><p>Forms give the size either in pixels or in centimetres. For centimetres, millimetres and inches, JB Resize turns the size into pixels using the DPI (dots per inch) you choose: 3.5 cm at 300 DPI is 413 pixels. The DPI is also written into the file, for forms that check it.</p>' +
      '<h2>File size in KB</h2><p>JB Resize saves the picture as a JPG again and again at different quality levels and keeps the best quality that stays under the largest size allowed. Some forms count a KB as 1,000 bytes and some as 1,024, so JB Resize aims inside the range both ways. The exact number of bytes is shown too.</p>' +
      '<p>With “Any size”, JB Resize keeps the shape of your crop and makes the picture smaller until the file fits, without letting the quality drop too far.</p>' +
      '<p>A very small picture can stay under the smallest size allowed even at the best quality. You can then make the picture bigger if the form allows, or tick “Add filler to reach the minimum size”. That adds empty space inside the file; the picture itself does not change.</p>' +
      '<h2>Signatures</h2><p>A photo of a signature usually has grey paper and a shadow. JB Resize measures how bright the paper is in each part of the picture, turns the paper white and makes the ink darker. You can keep the ink’s own colour or make it black or blue. “Find the signature” puts the crop box around the ink, leaving out marks further away.</p>' +
      '<h2>PNG</h2><p>PNG keeps every detail and has no quality setting, so only the pixel size changes the file size. Choose PNG only if the form asks for it.</p>' +
      '<h2>Good to know</h2><p>The sizes listed in JB Resize are common examples, not the rules of any exam or office. Always check the form’s own instructions. JB Resize does not change faces, backgrounds or what a photo shows.</p></article>';
  }

  function seg(path, val, opts) {
    return '<div class="seg" role="group">' + opts.map(o => '<button type="button" data-set="' + path + '" data-val="' + o[0] + '" aria-pressed="' + (String(val) === String(o[0])) + '">' + esc(o[1]) + '</button>').join('') + '</div>';
  }
  function presetOptions() {
    const s = cur();
    const list = E.PRESETS.filter(p => p.kind === S.kind || p.kind === 'any');
    return list.map(p => '<option value="' + p.id + '"' + (s.preset === p.id ? ' selected' : '') + '>' + esc(p.label) + '</option>').join('') +
      '<option value="custom"' + (s.preset === 'custom' ? ' selected' : '') + '>My own size</option>';
  }
  function unitSelect(u) {
    return '<select data-set="unit" aria-label="Unit">' + [['px', 'pixels'], ['cm', 'cm'], ['mm', 'mm'], ['in', 'inches']].map(o => '<option value="' + o[0] + '"' + (u === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>';
  }

  function renderEdit() {
    if (!S.src) { renderHome(); return; }
    const s = cur(), sig = S.kind === 'signature', t = target();
    document.title = (sig ? 'Signature' : 'Photo') + ' · JB Resize';
    const unitPx = s.unit === 'px';
    let sizeFields;
    if (s.mode === 'exact') {
      sizeFields = '<div class="dims"><label class="field"><span>Width</span><input type="number" inputmode="decimal" min="0" step="any" class="num-in" data-set="w" value="' + esc(s.w) + '"></label><span class="x" aria-hidden="true">×</span>' +
        '<label class="field"><span>Height</span><input type="number" inputmode="decimal" min="0" step="any" class="num-in" data-set="h" value="' + esc(s.h) + '"></label></div>';
    } else {
      sizeFields = '<label class="field"><span>Longest side at most</span><input type="number" inputmode="decimal" min="0" step="any" class="num-in" data-set="w" value="' + esc(s.w || '') + '"><small class="muted">Leave empty to keep the picture as large as the file size allows.</small></label>';
    }
    const pxNote = t.exact ? (unitPx ? '' : '<p class="muted small">That is ' + t.w + ' × ' + t.h + ' pixels at ' + esc(s.dpi) + ' DPI.</p>') : (t.long && !unitPx ? '<p class="muted small">That is ' + t.long + ' pixels at ' + esc(s.dpi) + ' DPI.</p>' : '');
    main.innerHTML =
      '<div class="dhead"><a href="#/" class="back">← Home</a><div class="kind-row"><h1 style="margin:0">' + (sig ? 'Signature' : 'Photo') + '</h1>' +
      '<div class="seg" role="group" aria-label="Kind of picture"><button type="button" data-act="kind" data-kind="photo" aria-pressed="' + !sig + '">Photo</button><button type="button" data-act="kind" data-kind="signature" aria-pressed="' + sig + '">Signature</button></div></div></div>' +
      '<div class="edit-grid"><div>' +
      '<section class="card"><h2>1. Crop</h2><div class="crop-stage" id="stage"><canvas id="stage-c"></canvas><div class="crop-box" id="cbox" tabindex="0" role="group" aria-label="Crop box. Drag to move, drag a corner to resize, or use the arrow keys."><span class="h nw" data-h="nw"></span><span class="h ne" data-h="ne"></span><span class="h sw" data-h="sw"></span><span class="h se" data-h="se"></span></div></div>' +
      '<p class="crop-info muted small" id="crop-info"></p>' +
      '<div class="btn-row"><button type="button" class="secondary small-btn" data-act="turn" data-dir="-1" aria-label="Turn left">⟲ Turn</button><button type="button" class="secondary small-btn" data-act="turn" data-dir="1" aria-label="Turn right">⟳ Turn</button>' +
      '<button type="button" class="secondary small-btn" data-act="whole">Largest box</button>' + (sig ? '<button type="button" class="secondary small-btn" data-act="find">Find the signature</button>' : '') +
      '<button type="button" class="secondary small-btn" data-act="pick" data-kind="' + S.kind + '">Choose another</button></div></section>' +
      '<section class="card"><h2>2. Size</h2>' +
      '<label class="field"><span>Common sizes</span><select data-set="preset">' + presetOptions() + '</select><small class="muted">Examples only. Check your form’s instructions and change the numbers to match.</small></label>' +
      '<div class="field"><span>Picture size</span>' + seg('mode', s.mode, [['exact', 'Exact size'], ['any', 'Any size']]) + '</div>' +
      '<div class="form-grid"><label class="field"><span>Unit</span>' + unitSelect(s.unit) + '</label><label class="field"><span>DPI</span><input type="number" inputmode="numeric" min="50" max="1200" step="1" class="num-in" data-set="dpi" value="' + esc(s.dpi) + '"><small class="muted">Dots per inch. Written into the file.</small></label></div>' +
      sizeFields + pxNote +
      '<div class="form-grid"><label class="field"><span>Smallest file</span><div class="in-unit"><input type="number" inputmode="decimal" min="0" step="any" class="num-in" data-set="min" value="' + esc(s.min) + '"><span class="u">KB</span></div></label>' +
      '<label class="field"><span>Largest file</span><div class="in-unit"><input type="number" inputmode="decimal" min="0" step="any" class="num-in" data-set="max" value="' + esc(s.max) + '"><span class="u">KB</span></div></label></div>' +
      '<div class="field"><span>File type</span>' + seg('fmt', s.fmt, [['jpg', 'JPG'], ['png', 'PNG']]) + '</div>' +
      (sig ?
        '<h3>Clean the signature</h3><label class="check"><input type="checkbox" data-set="clean"' + (s.clean ? ' checked' : '') + '> White paper and dark ink</label>' +
        '<div' + (s.clean ? '' : ' class="off-body"') + '><label class="field"><span>Strength</span><div class="slider-row"><input type="range" min="0" max="100" step="5" data-set="strength" value="' + esc(s.strength) + '"' + (s.clean ? '' : ' disabled') + '><output>' + esc(s.strength) + '</output></div><small class="muted">Higher removes more of the grey paper and faint lines.</small></label>' +
        '<div class="field"><span>Ink colour</span>' + seg('ink', s.ink, [['keep', 'Keep'], ['black', 'Black'], ['blue', 'Blue']]) + '</div></div>'
        : '<h3>Adjust</h3><label class="field"><span>Brightness</span><div class="slider-row"><input type="range" min="-40" max="40" step="5" data-set="bright" value="' + esc(s.bright) + '"><output>' + (s.bright > 0 ? '+' : '') + esc(s.bright) + '</output></div></label>') +
      '</section></div>' +
      '<div class="sticky-result"><section class="card" id="result-card" aria-live="polite"><h2>3. Your file</h2><div id="result"></div></section></div></div>';
    drawStage();
    drawResult();
    if (!S.result) schedule(0);
  }

  // stage drawing and crop handles
  let stageK = 1;
  function drawStage() {
    const cv = document.getElementById('stage-c'); if (!cv || !S.src) return;
    const maxW = Math.min(1400, S.src.width);
    const k = Math.min(1, maxW / S.src.width);
    cv.width = Math.round(S.src.width * k); cv.height = Math.round(S.src.height * k);
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(S.src, 0, 0, cv.width, cv.height);
    placeBox();
  }
  function placeBox() {
    const cv = document.getElementById('stage-c'), box = document.getElementById('cbox'); if (!cv || !box || !S.crop) return;
    const r = cv.getBoundingClientRect();
    stageK = (r.width || cv.width) / S.src.width;
    const c = S.crop;
    box.style.left = c.x * stageK + 'px'; box.style.top = c.y * stageK + 'px';
    box.style.width = c.w * stageK + 'px'; box.style.height = c.h * stageK + 'px';
    const info = document.getElementById('crop-info');
    if (info) info.textContent = 'Crop: ' + Math.round(c.w) + ' × ' + Math.round(c.h) + ' pixels of ' + S.src.width + ' × ' + S.src.height + (aspect() ? '. The box keeps the shape of the size you chose.' : '.');
  }
  window.addEventListener('resize', () => { if (document.getElementById('stage-c')) placeBox(); });

  let drag = null;
  main.addEventListener('pointerdown', e => {
    const box = e.target.closest && e.target.closest('#cbox'); if (!box || !S.crop) return;
    e.preventDefault();
    const h = e.target.dataset && e.target.dataset.h;
    const c = S.crop;
    drag = { id: e.pointerId, h, sx: e.clientX, sy: e.clientY, c0: Object.assign({}, c) };
    if (h) drag.anchor = { x: h.indexOf('w') >= 0 ? c.x + c.w : c.x, y: h.indexOf('n') >= 0 ? c.y + c.h : c.y };
    try { box.setPointerCapture(e.pointerId); } catch (er) { }
  });
  main.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const W = S.src.width, H = S.src.height, a = aspect();
    const dx = (e.clientX - drag.sx) / stageK, dy = (e.clientY - drag.sy) / stageK;
    if (!drag.h) {
      S.crop = E.fitCrop({ x: drag.c0.x + dx, y: drag.c0.y + dy, w: drag.c0.w, h: drag.c0.h }, W, H, 0);
    } else {
      const c0 = drag.c0, an = drag.anchor;
      const px = Math.max(0, Math.min(W, (drag.h.indexOf('w') >= 0 ? c0.x : c0.x + c0.w) + dx));
      const py = Math.max(0, Math.min(H, (drag.h.indexOf('n') >= 0 ? c0.y : c0.y + c0.h) + dy));
      const right = drag.h.indexOf('e') >= 0, down = drag.h.indexOf('s') >= 0;
      let w = Math.max(12, right ? px - an.x : an.x - px), h = Math.max(12, down ? py - an.y : an.y - py);
      const maxW = right ? W - an.x : an.x, maxH = down ? H - an.y : an.y;
      if (a) {
        w = Math.max(w, h * a); h = w / a;
        if (w > maxW) { w = maxW; h = w / a; }
        if (h > maxH) { h = maxH; w = h * a; }
      } else { w = Math.min(w, maxW); h = Math.min(h, maxH); }
      S.crop = { x: right ? an.x : an.x - w, y: down ? an.y : an.y - h, w, h };
    }
    placeBox();
  });
  function endDrag(e) { if (!drag || e.pointerId !== drag.id) return; drag = null; S.result = null; schedule(150); }
  main.addEventListener('pointerup', endDrag);
  main.addEventListener('pointercancel', endDrag);

  // keyboard: arrows move the box when it has focus
  main.addEventListener('keydown', e => {
    if (!e.target.closest || !e.target.closest('#cbox') || !S.crop) return;
    const step = (e.shiftKey ? 20 : 4) / stageK, m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!m) return; e.preventDefault();
    S.crop = E.fitCrop({ x: S.crop.x + m[0] * step, y: S.crop.y + m[1] * step, w: S.crop.w, h: S.crop.h }, S.src.width, S.src.height, 0);
    placeBox(); schedule();
  });

  // ---------- result ----------
  function setResultWaiting(on) { const card = document.getElementById('result-card'); if (card) card.setAttribute('aria-busy', on ? 'true' : 'false'); if (on) { const r = document.getElementById('result'); if (r && !r.querySelector('img')) r.innerHTML = '<p class="muted">Making the file…</p>'; } }
  function drawResult() {
    const el = document.getElementById('result'); if (!el) return;
    const r = S.result;
    if (!r) { el.innerHTML = '<p class="muted">Making the file…</p>'; return; }
    if (r.error) { el.innerHTML = '<p class="field-err">The file could not be made. Check the sizes and try again.</p>'; return; }
    const range = (r.minKB ? esc(r.minKB) + '–' : 'up to ') + esc(r.maxKB) + ' KB';
    let status;
    if (r.status === 'ok') status = '<div class="status ok"><p>✓ ' + E.kbText(r.bytes) + ', inside ' + range + '.</p>' + (r.padded ? '<p>Filler was added to reach the smallest size. The picture is unchanged.</p>' : '') + '</div>';
    else if (r.status === 'small') status = '<div class="status warn"><p>' + E.kbText(r.bytes) + ' is under the smallest size, ' + esc(r.minKB) + ' KB, even at the best quality.</p>' +
      '<p>Make the picture bigger if the form allows' + (r.fmt === 'jpg' ? ', or add filler, which leaves the picture as it is.' : '.') + '</p>' +
      (r.fmt === 'jpg' ? '<label class="check"><input type="checkbox" data-set="pad"' + (cur().pad ? ' checked' : '') + '> Add filler to reach the minimum size</label>' : '') + '</div>';
    else status = '<div class="status warn"><p>' + E.kbText(r.bytes) + ' is over the largest size, ' + esc(r.maxKB) + ' KB.</p><p>' + (r.fmt === 'png' ? (r.exact ? 'Choose JPG, or a smaller picture size.' : 'Choose JPG.') : r.exact ? 'Choose a smaller picture size, or crop less detail.' : 'Set a smaller longest side.') + '</p></div>';
    const tiny = r.w < 180;
    el.innerHTML = '<div class="result-box"><img src="' + r.url + '" alt="The finished ' + (S.kind === 'signature' ? 'signature' : 'photo') + '" width="' + r.w + '" height="' + r.h + '"' + (tiny ? ' class="tiny"' : '') + '></div>' + status +
      '<div class="tiles three"><div class="tile ' + (r.status === 'ok' ? 'good' : 'warn') + '"><span class="t-label">File size</span><span class="t-value">' + E.kbText(r.bytes) + '</span><span class="t-sub">' + r.bytes.toLocaleString('en-IN') + ' bytes</span></div>' +
      '<div class="tile"><span class="t-label">Pixels</span><span class="t-value">' + r.w + ' × ' + r.h + '</span><span class="t-sub">' + (r.dpi ? r.dpi + ' DPI' : '') + '</span></div>' +
      '<div class="tile"><span class="t-label">Quality</span><span class="t-value">' + (r.fmt === 'png' ? 'PNG' : Math.round(r.q * 100) + '%') + '</span><span class="t-sub">' + (r.fmt === 'png' ? 'every detail kept' : r.q >= 0.8 ? 'high' : r.q >= 0.55 ? 'good' : 'low') + '</span></div></div>' +
      '<p class="muted small">' + esc(r.name) + '</p>' +
      '<div class="btn-row"><button type="button" class="primary" data-act="save">Save</button>' + (canShare(r) ? '<button type="button" class="secondary" data-act="share">Share</button>' : '') + '</div>';
  }
  function canShare(r) { try { return !!(navigator.canShare && navigator.canShare({ files: [new File([r.blob], r.name, { type: r.blob.type })] })); } catch (e) { return false; } }
  function save() {
    const r = S.result; if (!r || !r.blob) return;
    const a = document.createElement('a'); a.href = r.url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove();
    toast('Saved ' + r.name);
  }
  async function share() {
    const r = S.result; if (!r || !r.blob) return;
    try { await navigator.share({ files: [new File([r.blob], r.name, { type: r.blob.type })], title: r.name }); }
    catch (e) { if (e && e.name !== 'AbortError') toast('Sharing did not work. Use Save instead.'); }
  }

  // ---------- events ----------
  const pick = document.getElementById('pick');
  let pickKind = 'photo';
  pick.addEventListener('change', () => { const f = pick.files && pick.files[0]; if (f) openFile(f, pickKind).then(() => { pick.value = ''; }); });

  function applyPreset(id) {
    const s = cur(); s.preset = id;
    const p = E.PRESETS.find(x => x.id === id);
    if (p) Object.assign(s, presetSettings(p));
  }
  function setValue(key, val) {
    const s = cur();
    if (key === 'preset') { applyPreset(val); }
    else if (key === 'mode') { s.mode = val; s.preset = 'custom'; if (val === 'any') { s.w = s.unit === 'px' ? 1200 : s.w; s.h = 0; } else if (!(+s.h > 0)) { s.w = 200; s.h = 230; s.unit = 'px'; } }
    else if (key === 'unit') {
      // keep the same real size when the unit changes
      const old = s.unit;
      if (old !== val) { ['w', 'h'].forEach(k => { const px = E.toPx(s[k], old, s.dpi); if (px) s[k] = val === 'px' ? px : round(E.fromPx(px, val, s.dpi), val === 'mm' ? 0 : 2); }); }
      s.unit = val; s.preset = 'custom';
    }
    else if (['w', 'h', 'dpi', 'min', 'max', 'strength', 'bright'].indexOf(key) >= 0) { s[key] = val === '' ? '' : num(val, s[key]); if (['w', 'h', 'dpi', 'min', 'max'].indexOf(key) >= 0) s.preset = 'custom'; }
    else s[key] = val;
    saveSettings();
  }
  const reshape = ['preset', 'mode', 'unit', 'w', 'h', 'dpi'];
  function afterChange(key, final) {
    if (reshape.indexOf(key) >= 0) {
      const a = aspect();
      if (a && S.crop) {
        if (S.kind === 'signature') { if (!findSignature(true)) S.crop = E.growToAspect(S.crop, a, S.src.width, S.src.height); }
        else S.crop = E.growToAspect(S.crop, a, S.src.width, S.src.height);
      }
      if (final) renderEdit(); else placeBox();
    } else if (final && ['fmt', 'ink', 'clean', 'pad'].indexOf(key) >= 0) renderEdit();
    S.result && (S.result.stale = true);
    schedule(final ? 0 : 350);
  }

  main.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    if (b.dataset.set) { setValue(b.dataset.set, b.dataset.val); afterChange(b.dataset.set, true); return; }
    if (act === 'pick') { pickKind = b.dataset.kind || 'photo'; pick.click(); }
    else if (act === 'sample') openSample(b.dataset.kind);
    else if (act === 'kind') { if (S.kind !== b.dataset.kind) { S.kind = b.dataset.kind; S.result = null; resetCrop(true); renderEdit(); } }
    else if (act === 'turn') turnSource(+b.dataset.dir);
    else if (act === 'whole') { S.crop = E.cropForAspect(S.src.width, S.src.height, aspect()); placeBox(); schedule(0); }
    else if (act === 'find') { if (findSignature(false)) { placeBox(); schedule(0); } }
    else if (act === 'save') save();
    else if (act === 'share') share();
  });
  main.addEventListener('input', e => {
    const t = e.target; if (!t.dataset || !t.dataset.set) return;
    if (t.type === 'range') { const o = t.parentNode.querySelector('output'); if (o) o.textContent = (t.dataset.set === 'bright' && +t.value > 0 ? '+' : '') + t.value; }
    if (t.type === 'checkbox' || t.tagName === 'SELECT') return;
    setValue(t.dataset.set, t.value); afterChange(t.dataset.set, false);
  });
  main.addEventListener('change', e => {
    const t = e.target; if (!t.dataset || !t.dataset.set) return;
    const v = t.type === 'checkbox' ? t.checked : t.value;
    setValue(t.dataset.set, v); afterChange(t.dataset.set, true);
  });
  document.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault(); });
  document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) { e.preventDefault(); openFile(f, S.src ? S.kind : 'photo'); } });

  // ---------- theme ----------
  const themeBtn = document.getElementById('theme');
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
    themeBtn.textContent = t === 'light' ? 'Light' : t === 'dark' ? 'Dark' : 'Auto';
    themeBtn.setAttribute('aria-label', 'Theme: ' + themeBtn.textContent + '. Change theme');
  }
  themeBtn.addEventListener('click', () => {
    let c = 'auto'; try { c = localStorage.getItem(THEME) || 'auto'; } catch (e) { }
    const next = c === 'auto' ? 'light' : c === 'light' ? 'dark' : 'auto';
    try { localStorage.setItem(THEME, next); } catch (e) { }
    applyTheme(next);
  });
  try { applyTheme(localStorage.getItem(THEME) || 'auto'); } catch (e) { applyTheme('auto'); }

  // ---------- install ----------
  let installPrompt = null, workerReady = !('serviceWorker' in navigator);
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function isInstalled() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function refreshInstall() {
    const can = !isInstalled() && ((installPrompt !== null && workerReady) || isIOS);
    const banner = document.getElementById('install-banner'), top = document.getElementById('install-top');
    if (banner) banner.hidden = !can;
    if (top) top.hidden = !can || !!banner;
  }
  function startInstall() {
    if (installPrompt) { const p = installPrompt; p.prompt(); p.userChoice.then(c => { if (c && c.outcome === 'accepted') installPrompt = null; refreshInstall(); }); return; }
    if (isIOS) { const dlg = document.getElementById('ios-install'); if (dlg && dlg.showModal) dlg.showModal(); else alert('To install: tap Share, then Add to Home Screen.'); }
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; refreshInstall(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; refreshInstall(); });
  document.addEventListener('click', e => { const t = e.target; if (t && (t.id === 'install-main' || t.id === 'install-top')) startInstall(); });
  window.addEventListener('hashchange', () => { refreshInstall(); route(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { });
    navigator.serviceWorker.ready.then(() => { workerReady = true; refreshInstall(); });
  }

  window.RSApp = { S, make, openSample };
  route();
})();
