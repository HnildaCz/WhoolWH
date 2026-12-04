/* Čtečka čárových kódů (EAN-13, EAN-8, UPC-A, UPC-E).
 * Logika čtení je převzatá ze Scanner App: vestavěný BarcodeDetector, když ho prohlížeč má, jinak ZXing (zxing.min.js, načte se až při potřebě).
 * Čte se jen oblast uvnitř rámečku (méně pixelů = rychlejší). Skener čte jeden kód, zavře se a vrátí výsledek.
 * Scanner.scan() vrací Promise: { code } | { cancelled: true } | { error: 'text' }
 */
var Scanner = (function () {
  'use strict';

  var WANTED = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  var IDLE_MS = 45000;
  var busy = false;
  var roiCanvas = document.createElement('canvas');

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function loadZx() {
    if (window.ZXing) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'zxing.min.js';
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Čtečku kódů se nepodařilo načíst. Zadej kód ručně.')); };
      document.head.appendChild(s);
    });
  }

  function makeZxReader() {
    if (!window.ZXing) throw new Error('Čtečka kódů není v tomto prohlížeči k dispozici. Zadej kód ručně.');
    var hints = new Map();
    var F = ZXing.BarcodeFormat;
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E]);
    var reader = new ZXing.MultiFormatReader();
    reader.setHints(hints);
    return reader;
  }

  function zxDecode(reader, canvas) {
    try {
      var bmp = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(canvas)));
      return reader.decodeWithState(bmp).getText();
    } catch (e) { return null; }
  }

  // Čte se jen oblast uvnitř rámečku (.frame { inset: 22% 10% }) uvnitř boxu s object-fit: cover.
  function roiRect(video) {
    var vw = video.videoWidth, vh = video.videoHeight;
    var box = video.parentElement;
    var A = box.clientWidth / box.clientHeight, V = vw / vh;
    var fw = 1, fh = 1;
    if (V > A) fw = A / V; else fh = V / A;
    return {
      x: vw * (1 - fw) / 2 + 0.10 * fw * vw,
      y: vh * (1 - fh) / 2 + 0.22 * fh * vh,
      w: 0.80 * fw * vw,
      hh: 0.56 * fh * vh
    };
  }

  function grabRoi(video) {
    var r = roiRect(video);
    var sc = Math.min(1, 960 / r.w);
    roiCanvas.width = Math.max(1, Math.round(r.w * sc));
    roiCanvas.height = Math.max(1, Math.round(r.hh * sc));
    var ctx = roiCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, r.x, r.y, r.w, r.hh, 0, 0, roiCanvas.width, roiCanvas.height);
    return roiCanvas;
  }

  function nextFrame(video) {
    return new Promise(function (res) {
      var done = false;
      var f = function () { if (!done) { done = true; res(); } };
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(f); else requestAnimationFrame(f);
      setTimeout(f, 120); // pojistka, kdyby snímek nepřišel
    });
  }

  function cameraErrorText(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Přístup ke kameře je zakázaný. Povol ho v nastavení prohlížeče (ikona zámku vedle adresy) a zkus to znovu. Kód můžeš zadat ručně.';
    if (n === 'NotFoundError') return 'Kamera nebyla nalezena. Kód můžeš zadat ručně.';
    return (e && e.message) || 'Kameru se nepodařilo spustit.';
  }

  function el(tag, cls, text) {
    var x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text) x.textContent = text;
    return x;
  }

  function scan(opts) {
    if (busy) return Promise.resolve({ cancelled: true });
    busy = true;
    var title = (opts && opts.title) || 'Naskenuj čárový kód';

    return new Promise(function (resolve) {
      var alive = true, stream = null, track = null, detector = null, reader = null, lastActivity = Date.now();

      var overlay = el('div', 'scanner');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', title);
      var cam = el('div', 'scanner-cam');
      var video = el('video');
      video.setAttribute('playsinline', '');
      video.muted = true;
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      var frame = el('div', 'frame');
      var bar = el('div', 'scanner-bar');
      bar.appendChild(el('div', 'scanner-title', title));
      var torch = el('button', 'torch', '🔦');
      torch.type = 'button'; torch.hidden = true; torch.setAttribute('aria-label', 'Baterka');
      var cancel = el('button', 'btn scanner-cancel', 'Zrušit');
      cancel.type = 'button';
      cam.appendChild(video); cam.appendChild(frame); cam.appendChild(bar); cam.appendChild(torch);
      overlay.appendChild(cam); overlay.appendChild(cancel);
      document.body.appendChild(overlay);

      function finish(result) {
        if (!alive) return;
        alive = false;
        document.removeEventListener('keydown', onKey);
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        video.srcObject = null;
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        busy = false;
        resolve(result);
      }

      function onKey(e) { if (e.key === 'Escape') finish({ cancelled: true }); }
      document.addEventListener('keydown', onKey);
      cancel.addEventListener('click', function () { finish({ cancelled: true }); });

      var torchOn = false;
      torch.addEventListener('click', function () {
        if (!track) return;
        torchOn = !torchOn;
        track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () {});
        torch.className = 'torch' + (torchOn ? ' on' : '');
      });

      function tune() {
        if (!track || !track.getCapabilities) return;
        try {
          var caps = track.getCapabilities();
          if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) {
            track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
          }
          torch.hidden = !caps.torch;
        } catch (e) { /* nepodporováno */ }
      }

      function accept(raw) {
        var code = String(raw || '').trim();
        if (!/^\d{6,14}$/.test(code)) return false;
        if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) { /* nic */ } }
        finish({ code: code });
        return true;
      }

      async function loop() {
        while (alive && stream) {
          if (Date.now() - lastActivity > IDLE_MS) { finish({ error: 'Kamera se vypnula (nečinnost). Zkus to znovu.' }); return; }
          if (video.readyState < 2 || !video.videoWidth) { await sleep(80); continue; }
          var code = null;
          var canvas = grabRoi(video);
          try {
            if (detector) {
              var r = await detector.detect(canvas);
              if (r.length) code = r[0].rawValue;
            } else {
              code = zxDecode(reader, canvas);
            }
          } catch (e) {
            // vestavěná čtečka v tomto telefonu nefunguje, přejde se na záložní
            if (detector && /NotSupported|not implemented|unavailable/i.test((e && e.name) + ' ' + (e && e.message))) {
              detector = null;
              try { await loadZx(); reader = makeZxReader(); } catch (x) { finish({ error: cameraErrorText(x) }); return; }
            }
          }
          if (code && accept(code)) return;
          await nextFrame(video);
        }
      }

      (async function start() {
        try {
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error('Prohlížeč nepodporuje kameru (je potřeba HTTPS).');
          }
          if ('BarcodeDetector' in window) {
            try {
              var sup = await BarcodeDetector.getSupportedFormats();
              var formats = WANTED.filter(function (f) { return sup.indexOf(f) >= 0; });
              if (formats.length) detector = new BarcodeDetector({ formats: formats });
            } catch (e) { /* použije se záložní čtečka */ }
          }
          if (!detector) { await loadZx(); reader = makeZxReader(); }
          var s = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false
          });
          if (!alive) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
          stream = s;
          track = stream.getVideoTracks()[0] || null;
          video.srcObject = stream;
          await video.play().catch(function () {});
          tune();
          loop();
        } catch (e) {
          finish({ error: cameraErrorText(e) });
        }
      })();
    });
  }

  return { scan: scan, supportedFormats: WANTED };
})();
