/* SKLAD VLNY – webová apka (PWA). Čistý JavaScript bez knihoven. Sdílená logika je v core.js (objekt Core). */
(function () {
  'use strict';

  var EPS = Core.EPS;

  // ====================== pomůcky ======================

  function h(tag, props) {
    var el = document.createElement(tag);
    var p = props || {};
    Object.keys(p).forEach(function (k) {
      var v = p[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = true;
      else if (k === 'disabled') el.disabled = true;
      else if (k === 'selected') el.selected = true;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }

  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function $(id) { return document.getElementById(id); }

  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* nic */ } }
  };

  function toast(msg, kind, action) {
    var t = h('div', { class: 'toast' + (kind === 'err' ? ' err' : '') }, h('span', { text: msg }));
    var drop = function () { if (t.parentNode) t.parentNode.removeChild(t); };
    if (action) {
      t.appendChild(h('button', { type: 'button', class: 'toast-act', text: action.label, onclick: function () { drop(); action.onclick(); } }));
    }
    $('toasts').appendChild(t);
    setTimeout(drop, kind === 'err' ? 6000 : (action ? 8000 : 3000));
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? Number(m[3]) + '. ' + Number(m[2]) + '. ' + m[1] : String(s || '');
  }
  function fmtTime(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
    return m ? Number(m[3]) + '. ' + Number(m[2]) + '. ' + m[4] + ':' + m[5] : String(s || '');
  }
  function money(n) { return n === '' || n === null || n === undefined ? '–' : Core.fmt(n, 2) + ' Kč'; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function newRid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }

  // ====================== stav ======================

  function normData(d) {
    var x = d || { categories: [], fields: [], lists: {}, items: [], batches: [] };
    if (!x.products) x.products = [];
    if (!x.locations) x.locations = [];
    if (!x.settings) x.settings = { rate: 0, reserve: Core.DEFAULT_RESERVE };
    if (x.settings.reserve === undefined) x.settings.reserve = Core.DEFAULT_RESERVE;
    return x;
  }

  var S = {
    url: LS.get('sv_url', ''), token: LS.get('sv_token', ''), expires: LS.get('sv_exp', 0),
    data: normData(LS.get('sv_cache', null)),
    screen: 'sklad', f: { q: '', cat: '', vals: {}, low: false, limit: 80 },
    offline: false, flash: null, detail: null, pdetail: null, histFilter: '', pq: '', salesF: { product: '', from: '', to: '', showReturned: false }
  };

  function saveCache() { LS.set('sv_cache', S.data); }

  function byId(id) { return S.data.items.filter(function (x) { return x.id === id; })[0] || null; }
  function catOf(key) { return S.data.categories.filter(function (c) { return c.key === key; })[0] || null; }
  function fieldsOf(catKey, all) { return Core.categoryFields(S.data.fields, catKey, all); }
  function batchesOf(id) { return S.data.batches.filter(function (b) { return b.item === id; }); }
  function unitOf(it) { var c = catOf(it.cat); return c ? c.unit : 'ks'; }

  function fieldsByCat() {
    var out = {};
    S.data.categories.forEach(function (c) { out[c.key] = fieldsOf(c.key); });
    return out;
  }

  function itemTitle(it) {
    var parts = [];
    fieldsOf(it.cat).forEach(function (f) { if (f.type !== 'cislo' && it.vals[f.key] !== '' && it.vals[f.key] !== undefined) parts.push(it.vals[f.key]); });
    if (parts.length) return parts.join(' · ');
    var c = catOf(it.cat);
    return c ? c.name : it.cat;
  }

  function itemSub(it) {
    var parts = [];
    fieldsOf(it.cat).forEach(function (f) {
      if (f.type === 'cislo' && it.vals[f.key] !== '' && it.vals[f.key] !== undefined) {
        parts.push((fieldsOf(it.cat).filter(function (x) { return x.type === 'cislo'; }).length > 1 ? f.name + ' ' : '') + Core.fmt(it.vals[f.key], 3) + (f.unit ? ' ' + f.unit : ''));
      }
    });
    return parts.join(' · ');
  }

  function stockText(it) {
    return Core.fmt(it.stav, unitOf(it) !== 'ks' ? 1 : 2) + ' ' + unitOf(it);
  }

  function manualViewUrl(id) { return 'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/view'; }
  function manualDownloadUrl(id) { return 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id); }
  function manualsOf(p) { return p.manuals || []; }
  function manualBadge(p) {
    var n = manualsOf(p).length;
    if (!n) return null;
    return h('span', { class: 'mbadge', title: 'Produkt má návod (PDF)', text: '📄 Návod' + (n > 1 ? ' · ' + n + ' PDF' : '') });
  }

  function thumbUrl(id, size) { return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + (size || 200); }

  // ====================== komunikace se serverem ======================

  function NetError(msg) { var e = new Error(msg); e.net = true; return e; }

  function rawPost(body) {
    return fetch(S.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .catch(function () { throw NetError('Bez připojení'); })
      .then(function (res) {
        if (!res.ok) throw NetError('Server vrátil chybu ' + res.status);
        return res.json().catch(function () { throw NetError('Neplatná odpověď serveru'); });
      });
  }

  // čtení (bez fronty)
  function readCall(action, fields) {
    return rawPost(Object.assign({ action: action, token: S.token }, fields || {})).then(function (res) {
      if (!res.ok && res.code === 'AUTH') { goLogin(); throw new Error(res.error); }
      if (!res.ok) throw new Error(res.error || 'Chyba');
      return res;
    });
  }

  // přímé volání zápisu mimo frontu (velké PDF se nesmí ukládat do paměti zařízení); bez připojení selže
  function directCall(action, fields) {
    return rawPost(Object.assign({ action: action, token: S.token, rid: newRid() }, fields || {})).then(function (res) {
      if (!res.ok && res.code === 'AUTH') { goLogin(); throw new Error(res.error); }
      if (!res.ok) { var e = new Error(res.error || 'Chyba'); e.res = res; throw e; }
      S.offline = false;
      applyResponse(res);
      return res;
    });
  }

  // fronta zápisů: ukládá se v zařízení, přežije zavření apky; každý požadavek nese jedinečné ID (server ho nezpracuje dvakrát)
  var queue = LS.get('sv_queue', []);
  var waiters = {};
  var draining = false;
  var retryTimer = null;

  function saveQueue() { LS.set('sv_queue', queue); }

  function mutate(action, fields) {
    var rid = newRid();
    queue.push({ rid: rid, action: action, fields: fields || {} });
    saveQueue();
    updateSync();
    var p = new Promise(function (resolve, reject) {
      waiters[rid] = { resolve: resolve, reject: reject };
      // když server dlouho neodpovídá, uživatele nezdržujeme; změna zůstane ve frontě
      setTimeout(function () {
        if (waiters[rid]) { var w = waiters[rid]; delete waiters[rid]; w.resolve({ ok: true, queued: true }); }
      }, 8000);
    });
    drain();
    return p;
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; drain(); }, 5000);
  }

  function drain() {
    if (draining) return;
    draining = true;
    var loop = function () {
      if (!queue.length) { draining = false; updateSync(); return; }
      if (!S.token) { draining = false; updateSync(); return; }
      var op = queue[0];
      rawPost(Object.assign({ action: op.action, token: S.token, rid: op.rid }, op.fields)).then(function (res) {
        S.offline = false;
        if (!res.ok && res.code === 'AUTH') { draining = false; goLogin(); return; }
        queue.shift(); saveQueue();
        var w = waiters[op.rid];
        applyResponse(res);
        if (w) { delete waiters[op.rid]; if (res.ok) w.resolve(res); else { var e = new Error(res.error || 'Chyba'); e.res = res; w.reject(e); } }
        else if (!res.ok) { toast(res.error || 'Změnu se nepodařilo uložit.', 'err'); }
        if (!res.ok) refresh(true);
        loop();
      }).catch(function () {
        S.offline = true; draining = false; updateSync(); scheduleRetry();
      });
      updateSync();
    };
    loop();
  }

  function applyResponse(res) {
    if (!res || !res.ok) return;
    var d = S.data;
    if (res.state) { S.data = d = normData(res.state); }
    if (res.categories) {
      d.categories = res.categories; d.fields = res.fields; d.lists = res.lists;
      (d.items || []).forEach(function (it) { var c = res.categories.filter(function (x) { return x.key === it.cat; })[0]; if (c) it.alts = c.alts || []; });
    }
    else if (res.lists) d.lists = res.lists;
    if (res.deleted) {
      d.items = d.items.filter(function (x) { return x.id !== res.deleted; });
      d.batches = d.batches.filter(function (x) { return x.item !== res.deleted; });
    } else if (res.item) {
      var i = -1;
      d.items.forEach(function (x, k) { if (x.id === res.item.id) i = k; });
      if (i >= 0) d.items[i] = res.item; else d.items.push(res.item);
      d.batches = d.batches.filter(function (x) { return x.item !== res.item.id; }).concat(res.batches || []);
    }
    if (res.items) {
      res.items.forEach(function (it) {
        var k = -1;
        d.items.forEach(function (x, n) { if (x.id === it.id) k = n; });
        if (k >= 0) d.items[k] = it; else d.items.push(it);
      });
      var ids = res.items.map(function (x) { return x.id; });
      d.batches = d.batches.filter(function (x) { return ids.indexOf(x.item) < 0; }).concat(res.batches || []);
    }
    if (res.product) {
      var pi = -1;
      d.products.forEach(function (x, n) { if (x.id === res.product.id) pi = n; });
      if (pi >= 0) d.products[pi] = res.product; else d.products.push(res.product);
    }
    if (res.locations) d.locations = res.locations;
    if (res.deletedProduct) d.products = d.products.filter(function (x) { return x.id !== res.deletedProduct; });
    if (res.settings) d.settings = res.settings;
    saveCache();
    renderView();
    refreshDetail();
    refreshProductDetail();
  }

  function refresh(silent) {
    if (!S.token) return Promise.resolve();
    return readCall('state').then(function (res) {
      if (queue.length) return;      // nejdřív se odešle fronta, pak se data načtou znovu
      S.data = normData(res.state); saveCache(); renderView(); refreshDetail(); refreshProductDetail();
    }).catch(function (e) {
      if (!silent) toast(e && e.net ? 'Bez připojení – zobrazena poslední uložená data.' : (e.message || 'Obnovení se nezdařilo.'), 'err');
    });
  }

  function updateSync() {
    var el = $('sync');
    if (!el) return;
    el.className = 'sync';
    if (S.offline && queue.length) { el.textContent = '⚠ Offline – čeká ' + queue.length; el.className = 'sync warn'; }
    else if (S.offline) { el.textContent = '⚠ Offline'; el.className = 'sync warn'; }
    else if (queue.length) el.textContent = '⏳ Ukládám… (' + queue.length + ')';
    else el.textContent = '';
  }

  window.addEventListener('beforeunload', function (e) {
    if (queue.length) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('online', function () { drain(); });

  // ====================== okna ======================

  var modalStack = [];

  function openModal(title, build, opts) {
    var bg = h('div', { class: 'modal-bg' });
    var body = h('div', {});
    var m = { bg: bg, body: body, onClose: opts && opts.onClose };
    var close = function () {
      var i = modalStack.indexOf(m);
      if (i >= 0) modalStack.splice(i, 1);
      if (bg.parentNode) bg.parentNode.removeChild(bg);
      if (m.onClose) m.onClose();
    };
    m.close = close;
    var head = h('div', { class: 'modal-head' }, h('h2', { text: title }), h('button', { class: 'icon-btn', 'aria-label': 'Zavřít', text: '✕', onclick: close }));
    bg.appendChild(h('div', { class: 'modal', role: 'dialog', 'aria-label': title }, head, body));
    $('modals').appendChild(bg);
    modalStack.push(m);
    build(body, m);
    return m;
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modalStack.length) modalStack[modalStack.length - 1].close();
  });

  // ---------- výběr s vyhledáváním ----------
  // Každý <select> s víc než SELECT_SEARCH_MIN volbami se místo nativního seznamu otevře v okně s hledáním nahoře.
  var SELECT_SEARCH_MIN = 8;

  function selectTitle(sel) {
    var lab = sel.closest ? sel.closest('label') : null;
    var sp = lab ? lab.querySelector('span') : null;
    var t = sp ? sp.textContent.replace(/\s*\*\s*$/, '').trim() : '';
    return t || sel.getAttribute('aria-label') || 'Vyber hodnotu';
  }

  function openSelectSearch(sel) {
    var opts = Array.prototype.filter.call(sel.options, function (o) { return !o.disabled; });
    openModal(selectTitle(sel), function (body) {
      var q = h('input', { type: 'search', placeholder: '🔍 Hledat', 'aria-label': 'Hledat ve výběru', autocomplete: 'off' });
      var list = h('div', { class: 'selpick' });
      var m = modalStack[modalStack.length - 1];
      var draw = function () {
        clear(list);
        var t = Core.fold(q.value);
        var matched = 0;
        opts.forEach(function (o) {
          var special = o.value === '' || o.value === '__new__';
          if (t && !special && Core.fold(o.text).indexOf(t) < 0) return;
          if (t && o.value === '') return;
          if (!special) matched++;
          list.appendChild(h('button', {
            type: 'button', class: 'selrow' + (o.value === sel.value ? ' on' : ''), text: o.text, 'data-value': o.value,
            onclick: function () {
              m.close();
              sel.value = o.value;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }));
        });
        if (t && !matched) list.insertBefore(h('div', { class: 'empty', text: 'Nic nenalezeno.' }), list.firstChild);
        // hodnota, která v seznamu není: nabídnout rychlé založení (jen u výběrů, které umí přidat novou hodnotu)
        var typed = q.value.trim();
        if (typed && typeof sel._createValue === 'function' && !opts.some(function (o) { return Core.fold(o.text) === t; })) {
          list.insertBefore(h('button', {
            type: 'button', class: 'selrow selnew', 'data-new': '1', text: '＋ Založit „' + typed + '“',
            onclick: function () { confirmCreate(typed); }
          }), list.firstChild);
        }
      };
      var confirmCreate = function (v) {
        if (v.length > 60) { toast('Hodnota může mít nejvýš 60 znaků.', 'err'); return; }
        choose('Založit novou hodnotu?', 'Opravdu chcete založit novou hodnotu „' + v + '“?', [
          { label: 'Ano, založit', value: 'y', cls: 'primary' }, { label: 'Ne', value: null }]).then(function (a) {
          if (!a) return;
          m.close();
          sel._createValue(v);
        });
      };
      q.addEventListener('input', draw);
      body.appendChild(q);
      body.appendChild(list);
      draw();
      setTimeout(function () { q.focus(); }, 150);
    });
  }

  function searchableSelect(e) {
    var t = e.target;
    if (!t || t.tagName !== 'SELECT' || t.multiple || t.disabled || t.hasAttribute('data-native')) return false;
    if (t.options.length <= SELECT_SEARCH_MIN) return false;
    e.preventDefault();
    t.blur();
    openSelectSearch(t);
    return true;
  }
  document.addEventListener('mousedown', searchableSelect, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') searchableSelect(e);
  }, true);

  // dialog s volbou; vrací Promise s hodnotou zvolené možnosti (null = zrušeno)
  function choose(title, text, options) {
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (v, m) { if (!done) { done = true; m.close(); resolve(v); } };
      openModal(title, function (body, m) {
        body.appendChild(h('p', { text: text }));
        options.forEach(function (o) {
          body.appendChild(h('button', { class: 'btn block ' + (o.cls || ''), style: 'margin:6px 0', text: o.label, onclick: function () { finish(o.value, m); } }));
        });
      }, { onClose: function () { if (!done) { done = true; resolve(null); } } });
    });
  }

  function showErr(node, msg) {
    clear(node);
    if (msg) node.appendChild(h('div', { class: 'banner err', text: msg }));
  }

  // provede akci s blokací tlačítka a výpisem chyby; vrací výsledek nebo null
  function act(btn, errNode, action, fields) {
    var label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Ukládám…';
    showErr(errNode, '');
    return mutate(action, fields).then(function (res) {
      btn.disabled = false; btn.textContent = label;
      return res;
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = label;
      showErr(errNode, e.message || 'Chyba');
      if (e.res && e.res.code === 'DUP') offerDuplicate(e.res.dup);
      return null;
    });
  }

  function offerDuplicate(dup) {
    if (!dup) return;
    if (dup.type === 'product') {
      var pr = prodById(dup.id);
      if (!pr) return;
      choose('Takový produkt už existuje', pr.name + ' (' + pr.id + ')', [
        { label: 'Přejít na existující produkt', value: 'go', cls: 'primary' }, { label: 'Zavřít', value: null }
      ]).then(function (v) { if (v === 'go') { closeAllModals(); openProduct(pr.id); } });
      return;
    }
    var it = byId(dup.id);
    if (!it) return;
    choose(dup.type === 'ean' ? 'EAN už existuje' : 'Taková položka už existuje', itemTitle(it) + ' (' + dup.id + ')', [
      { label: 'Přejít na existující položku', value: 'go', cls: 'primary' }, { label: 'Zavřít', value: null }
    ]).then(function (v) { if (v === 'go') { closeAllModals(); openDetail(dup.id); } });
  }

  function closeAllModals() { modalStack.slice().forEach(function (m) { m.close(); }); }

  // ====================== přihlášení ======================

  function goLogin() {
    S.token = ''; LS.del('sv_token'); LS.del('sv_exp');
    closeAllModals();
    renderView();
  }

  function logout() {
    if (queue.length && !window.confirm('Ve frontě čeká ' + queue.length + ' neuložených změn. Opravdu se odhlásit?')) return;
    LS.del('sv_queue'); queue = [];
    goLogin();
  }

  var loginTimer = null;

  function renderLogin() {
    var view = $('view');
    clear(view);
    $('top').hidden = true; $('nav').hidden = true;
    var url = h('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/…/exec', value: S.url, autocomplete: 'off', 'aria-label': 'Adresa API' });
    var pin = h('input', { type: 'password', placeholder: 'Heslo', autocomplete: 'current-password', 'aria-label': 'Heslo' });
    var info = h('div', { class: 'attempts', id: 'attempts' });
    var err = h('div', {});
    var btn = h('button', { class: 'btn primary block', type: 'submit', text: 'Přihlásit' });
    var until = 0;

    function showStatus(st) {
      clearInterval(loginTimer);
      info.className = 'attempts';
      if (!st) { info.textContent = ''; btn.disabled = false; return; }
      if (st.locked) {
        until = st.until; btn.disabled = true;
        var tick = function () {
          var left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
          info.className = 'attempts locked';
          info.textContent = '🔒 Přihlášení je zablokováno. Zkus to za ' + Math.floor(left / 60) + ':' + pad(left % 60);
          if (left <= 0) { clearInterval(loginTimer); loadStatus(); }
        };
        tick(); loginTimer = setInterval(tick, 1000);
      } else {
        btn.disabled = false;
        info.textContent = 'Zbývá pokusů: ' + st.attemptsLeft + ' z ' + (st.maxAttempts || Core.LOCK_AFTER);
      }
    }

    function normUrl() {
      var u = url.value.trim();
      if (u && !/^https:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u)) return null;
      return u;
    }

    function loadStatus() {
      var u = normUrl();
      if (!u) { showStatus(null); return; }
      S.url = u;
      rawPost({ action: 'authStatus' }).then(function (r) { if (r.ok) showStatus(r); }).catch(function () { showStatus(null); });
    }

    var form = h('form', { onsubmit: function (e) {
      e.preventDefault();
      showErr(err, '');
      var u = normUrl();
      if (!u) { showErr(err, 'Adresa API musí začínat https://'); return; }
      if (!pin.value) { showErr(err, 'Zadej heslo.'); return; }
      S.url = u; LS.set('sv_url', u);
      btn.disabled = true;
      rawPost({ action: 'login', pin: pin.value }).then(function (r) {
        pin.value = '';
        if (r.ok) {
          S.token = r.token; S.expires = r.expires; LS.set('sv_token', r.token); LS.set('sv_exp', r.expires);
          S.offline = false;
          start();
        } else {
          btn.disabled = false;
          showErr(err, r.error || 'Přihlášení se nezdařilo.');
          showStatus(r);
        }
      }).catch(function () { btn.disabled = false; showErr(err, 'Server není dostupný. Zkontroluj adresu a připojení.'); });
    } },
    h('label', { class: 'f' }, h('span', { text: 'Adresa API' }), url),
    h('label', { class: 'f' }, h('span', { text: 'Heslo' }), pin),
    info, err, btn);

    url.addEventListener('change', loadStatus);
    view.appendChild(h('div', { class: 'login' },
      h('h1', { text: '🧶 Sklad vlny' }),
      h('div', { class: 'card' }, form),
      h('p', { class: 'muted small', text: 'Po přihlášení zůstaneš přihlášený 7 dní. Po 5 špatných heslech se přihlášení na 15 minut zablokuje.' })));
    loadStatus();
    setTimeout(function () { (S.url ? pin : url).focus(); }, 50);
  }

  // ====================== obrazovky ======================

  function renderView() {
    if (!S.token) { renderLogin(); return; }
    clearInterval(loginTimer);
    $('top').hidden = false; $('nav').hidden = false;
    Array.prototype.forEach.call($('nav').querySelectorAll('button'), function (b) { b.className = b.getAttribute('data-screen') === S.screen ? 'on' : ''; });
    if (S.screen === 'sklad') renderSklad();
    else if (S.screen === 'produkty') renderProducts();
    else if (S.screen === 'historie') renderHistory();
    else if (S.screen === 'prodeje') renderSales();
    else renderSettings();
  }

  // ---------- Sklad ----------

  function renderSklad() {
    var view = $('view');
    clear(view);
    var q = h('input', { type: 'search', placeholder: '🔍 Hledat (název, barva, EAN, ID…)', value: S.f.q, 'aria-label': 'Hledat', oninput: function () { S.f.q = q.value; S.f.limit = 80; renderList(); } });
    var chips = h('div', { class: 'chips' });
    var addChip = function (key, label) {
      chips.appendChild(h('button', { class: 'chip' + (S.f.cat === key ? ' on' : ''), text: label, onclick: function () { S.f.cat = key; S.f.vals = {}; S.f.limit = 80; renderSklad(); } }));
    };
    addChip('', 'Vše');
    S.data.categories.forEach(function (c) { addChip(c.key, c.name); });
    var filters = h('div', { class: 'filters' });
    if (S.f.cat) {
      fieldsOf(S.f.cat).filter(function (f) { return f.type === 'vyber'; }).forEach(function (f) {
        var used = {};
        S.data.items.filter(function (it) { return it.cat === S.f.cat && it.vals[f.key]; }).forEach(function (it) { used[it.vals[f.key]] = true; });
        var sel = h('select', { 'aria-label': f.name, onchange: function () { S.f.vals[f.key] = sel.value; S.f.limit = 80; renderList(); } },
          h('option', { value: '', text: f.name + ': vše' }),
          Object.keys(used).sort(function (a, b) { return a.localeCompare(b, 'cs'); }).map(function (v) { return h('option', { value: v, text: v, selected: S.f.vals[f.key] === v }); }));
        filters.appendChild(sel);
      });
    }
    var low = h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.f.low, onchange: function (e) { S.f.low = e.target.checked; renderList(); } }), 'Jen nízký stav');
    var scanBtn = h('button', { type: 'button', class: 'btn', 'aria-label': 'Skenovat kód', title: 'Skenovat kód', text: '📷', onclick: function () { scanFor('find'); } });
    view.appendChild(h('div', { class: 'row lineq' }, q, scanBtn));
    view.appendChild(h('div', { class: 'row', style: 'margin:6px 0' },
      h('button', { class: 'btn small grow', text: '📷 Naskladnit', onclick: function () { scanFor('receive'); } }),
      h('button', { class: 'btn small grow', text: '📷 Vydat', onclick: function () { scanFor('issue'); } })));
    view.appendChild(chips); view.appendChild(filters); view.appendChild(low);
    view.appendChild(h('div', { id: 'totals', class: 'totals' }));
    view.appendChild(h('div', { id: 'list' }));
    view.appendChild(h('button', { class: 'fab left', 'aria-label': 'Nová položka', title: 'Nová položka', text: '＋', onclick: function () { openCreate(); } }));
    renderList();
  }

  function filteredItems() {
    var list = Core.searchItems(S.data.items, S.data.categories, S.f.q, { cat: S.f.cat, vals: S.f.vals, low: S.f.low });
    var order = {};
    S.data.categories.forEach(function (c, i) { order[c.key] = i; });
    return list.sort(function (a, b) {
      return (order[a.cat] - order[b.cat]) || itemTitle(a).localeCompare(itemTitle(b), 'cs', { numeric: true }) || itemSub(a).localeCompare(itemSub(b), 'cs', { numeric: true });
    });
  }

  function renderList() {
    var box = $('list'), tot = $('totals');
    if (!box) return;
    clear(box);
    var list = filteredItems();
    var t = Core.categoryTotals(list);
    var parts = [t.items + ' ' + (t.items === 1 ? 'položka' : (t.items >= 2 && t.items <= 4 ? 'položky' : 'položek'))];
    if (S.f.cat) {
      var c = catOf(S.f.cat);
      parts.push(Core.fmt(t.stav, c && c.unit !== 'ks' ? 1 : 2) + ' ' + (c ? c.unit : 'ks'));
    }
    if (t.g > 0 && (!S.f.cat || S.f.cat === 'vlna' || S.f.cat === 'vyplen')) parts.push('celkem ' + Core.fmt(t.g, 1) + ' g');
    if (t.m > 0) parts.push('celkem ' + Core.fmt(t.m, 1) + ' m');
    tot.textContent = parts.join(' · ');
    if (!list.length) {
      box.appendChild(h('div', { class: 'empty' }, S.data.items.length ? 'Nic nenalezeno.' : 'Sklad je zatím prázdný. Přidej první položku tlačítkem ＋.'));
      return;
    }
    list.slice(0, S.f.limit).forEach(function (it) { box.appendChild(itemCard(it)); });
    if (list.length > S.f.limit) {
      box.appendChild(h('button', { class: 'btn block', text: 'Zobrazit další (' + (list.length - S.f.limit) + ')', onclick: function () { S.f.limit += 80; renderList(); } }));
    }
  }

  function itemCard(it) {
    var cat = catOf(it.cat);
    var tt = Core.totals(it);
    var extra = [];
    if (tt.g !== null && it.cat === 'vlna') extra.push(Core.fmt(tt.g, 1) + ' g');
    if (tt.m !== null) extra.push(Core.fmt(tt.m, 1) + ' m');
    var thumb = it.foto ? h('img', { class: 'thumb', src: thumbUrl(it.foto, 160), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb', text: '🧶' });
    return h('div', { class: 'card item' + (Core.isLow(it) ? ' low' : ''), onclick: function () { openDetail(it.id); }, 'data-id': it.id },
      thumb,
      h('div', { class: 'grow' },
        h('div', { class: 'title', text: itemTitle(it) }),
        h('div', { class: 'sub' }, h('span', { class: 'tag', text: cat ? cat.name : it.cat }), itemSub(it)),
        extra.length ? h('div', { class: 'sub', text: extra.join(' · ') }) : null),
      h('div', { class: 'qty' }, h('b', { text: Core.fmt(it.stav, unitOf(it) !== 'ks' ? 1 : 2) }), h('div', { class: 'sub', text: unitOf(it) }),
        Core.isLow(it) ? h('div', { class: 'sub neg', text: 'nízký stav' }) : null),
      h('button', { type: 'button', class: 'quick-add', 'aria-label': 'Rychle naskladnit: ' + itemTitle(it), text: '＋',
        onclick: function (e) { e.stopPropagation(); openReceive(it, { quick: true }); } }));
  }

  // ---------- Historie ----------

  function histRows(rows, box, filterText) {
    clear(box);
    var words = Core.fold(filterText).split(' ').filter(Boolean);
    var shown = rows.filter(function (r) {
      var hay = Core.fold([r.item, r.desc, r.action, r.note].join(' '));
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
    if (!shown.length) { box.appendChild(h('div', { class: 'empty', text: 'Žádné záznamy.' })); return; }
    shown.forEach(function (r) {
      var ch = r.change === '' ? '' : (r.change > 0 ? '+' : '') + Core.fmt(r.change, 2) + ' ' + r.unit;
      var price = r.total !== '' && r.total !== undefined ? money(r.total) : '';
      box.appendChild(h('div', { class: 'row' },
        h('div', { class: 'grow' },
          h('div', {}, h('b', { text: r.action }), ' · ', r.desc),
          h('div', { class: 'muted small', text: fmtTime(r.time) + ' · ' + r.item + (r.note ? ' · ' + r.note : '') })),
        h('div', { style: 'text-align:right' },
          h('div', { class: r.change > 0 ? 'pos' : (r.change < 0 ? 'neg' : ''), text: ch }),
          h('div', { class: 'muted small', text: [price, r.stav !== '' ? 'stav ' + Core.fmt(r.stav, 2) : ''].filter(Boolean).join(' · ') }))));
    });
  }

  function renderHistory() {
    var view = $('view');
    clear(view);
    var box = h('div', { class: 'hist' }, h('div', { class: 'empty', text: 'Načítám…' }));
    var rows = [];
    var q = h('input', { type: 'search', placeholder: '🔍 Filtr historie', value: S.histFilter, oninput: function () { S.histFilter = q.value; histRows(rows, box, q.value); } });
    view.appendChild(h('h2', { text: 'Historie pohybů' }));
    view.appendChild(q);
    view.appendChild(box);
    readCall('history', { limit: 300 }).then(function (r) { rows = r.rows; histRows(rows, box, q.value); })
      .catch(function (e) { clear(box); box.appendChild(h('div', { class: 'empty', text: e.net ? 'Bez připojení – historii nelze načíst.' : (e.message || 'Historii se nepodařilo načíst.') })); });
  }

  // ---------- Prodeje ----------

  function renderSales() {
    var view = $('view');
    clear(view);
    var f = S.salesF;
    var box = h('div', {}, h('div', { class: 'empty', text: 'Načítám…' }));
    var issues = null;
    var selP = h('select', { 'aria-label': 'Produkt' });
    var from = h('input', { type: 'date', value: f.from, 'aria-label': 'Od' });
    var to = h('input', { type: 'date', value: f.to, 'aria-label': 'Do' });
    var ret = h('input', { type: 'checkbox', 'aria-label': 'Zobrazit vrácené' });
    ret.checked = !!f.showReturned;
    var draw = function () {
      if (!issues) return;
      f.product = selP.value; f.from = from.value; f.to = to.value; f.showReturned = ret.checked;
      drawSales(box, issues, f);
    };
    var setRange = function (a, b) { from.value = a; to.value = b; draw(); };
    var chips = h('div', { class: 'chips' },
      h('button', { class: 'chip', type: 'button', text: 'Vše', onclick: function () { setRange('', ''); } }),
      h('button', { class: 'chip', type: 'button', text: 'Tento měsíc', onclick: function () { var d = todayStr(); setRange(d.slice(0, 8) + '01', d); } }),
      h('button', { class: 'chip', type: 'button', text: 'Letos', onclick: function () { var d = todayStr(); setRange(d.slice(0, 4) + '-01-01', d); } }));
    [selP, from, to, ret].forEach(function (x) { x.addEventListener('change', draw); });
    view.appendChild(h('h2', { text: 'Prodeje' }));
    view.appendChild(h('label', { class: 'f' }, h('span', { text: 'Produkt' }), selP));
    view.appendChild(h('div', { class: 'row' },
      h('label', { class: 'f grow' }, h('span', { text: 'Od' }), from),
      h('label', { class: 'f grow' }, h('span', { text: 'Do' }), to)));
    view.appendChild(chips);
    view.appendChild(h('label', { class: 'row small' }, ret, h('span', { text: ' Zobrazit i vrácené výdeje' })));
    view.appendChild(box);
    readCall('sales').then(function (r) {
      issues = r.issues;
      var s = Core.salesSummary(issues, {});
      selP.appendChild(h('option', { value: '', text: 'Všechny produkty' }));
      s.products.forEach(function (x) { selP.appendChild(h('option', { value: x.id, text: x.name })); });
      selP.value = f.product && s.products.some(function (x) { return x.id === f.product; }) ? f.product : '';
      draw();
    }).catch(function (e) { clear(box); box.appendChild(h('div', { class: 'empty', text: e.net ? 'Bez připojení – prodeje nelze načíst.' : (e.message || 'Prodeje se nepodařilo načíst.') })); });
  }

  function drawSales(box, issues, f) {
    clear(box);
    var all = Core.salesSummary(issues, { from: f.from, to: f.to });
    var s = Core.salesSummary(issues, { product: f.product, from: f.from, to: f.to, showReturned: f.showReturned });
    var t = s.totals, ta = all.totals;
    var tbl = h('table', { class: 'kv', 'aria-label': 'Souhrn prodejů' });
    var line = function (k, v, cls) { tbl.appendChild(h('tr', { class: cls || '' }, h('td', { text: k }), h('td', { style: 'text-align:right', text: v }))); };
    line('Tržby', money(ta.revenue));
    line('Náklady (materiál)', money(ta.cost));
    line('Zisk celkem', money(ta.profit), 'sum');
    if (f.product) {
      line('Tržby – vybraný produkt', money(t.revenue));
      line('Náklady – vybraný produkt', money(t.cost));
      line('Zisk z vybraného produktu', money(t.profit), 'sum');
    }
    box.appendChild(h('div', { class: 'card' }, tbl,
      h('div', { class: 'muted small', text: 'Zisk = prodejní cena − skutečně spotřebovaný materiál (bez práce a rezervy). Počítá se jen u výdejů s cenou.' })));
    if (ta.unpricedCount) box.appendChild(h('div', { class: 'banner', text: 'Bez ceny: ' + ta.unpricedCount + ' výdejů (' + ta.unpricedPieces + ' ks) – do tržeb a zisku se nepočítají.' }));
    if (ta.incomplete) box.appendChild(h('div', { class: 'banner', text: 'U ' + ta.incomplete + ' výdejů chyběla cena části materiálu, náklady jsou nižší než ve skutečnosti.' }));
    if (!f.showReturned && ta.returned) box.appendChild(h('div', { class: 'muted small', text: 'Vrácené výdeje (' + ta.returned + ') jsou skryté a nepočítají se.' }));
    if (!s.rows.length) { box.appendChild(h('div', { class: 'empty', text: 'Žádné prodeje.' })); return; }
    s.rows.forEach(function (r) {
      var right = r.priced ? money(r.priceTotal) : 'bez ceny';
      var sub = fmtTime(r.time) + ' · ' + r.pieces + ' ks' + (r.material !== null ? ' · materiál ' + money(r.material) : '') + (r.returned ? ' · vráceno' : '');
      box.appendChild(h('div', { class: 'row sale' },
        h('div', { class: 'grow' }, h('div', {}, h('b', { text: r.name })), h('div', { class: 'muted small', text: sub })),
        h('div', { style: 'text-align:right' }, h('div', { text: right }),
          r.profit !== null ? h('div', { class: 'small ' + (r.profit >= 0 ? 'pos' : 'neg'), text: 'zisk ' + money(r.profit) }) : h('div', {}))));
    });
  }

  // ---------- Nastavení ----------

  function listLabel(name) {
    var used = S.data.fields.filter(function (f) { return f.list === name; }).map(function (f) {
      var c = catOf(f.cat);
      return f.name + (c ? ' (' + c.name + ')' : '');
    });
    return used.length ? used.join(', ') : name;
  }

  function locationsCard() {
    var card = h('div', { class: 'card', id: 'loccard' });
    card.appendChild(h('div', { class: 'row' }, h('b', { class: 'grow', text: 'Umístění' }), h('span', { class: 'muted small', text: 'první = hlavní' })));
    var list = locations();
    var used = {};
    S.data.batches.forEach(function (b) { used[b.loc] = true; });
    list.forEach(function (l, i) {
      card.appendChild(h('div', { class: 'row locset', 'data-id': l.id },
        h('div', { class: 'grow' }, h('div', { text: l.name }), i === 0 ? h('div', { class: 'muted small', text: 'hlavní umístění' }) : null),
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Posunout nahoru ' + l.name, text: '↑', disabled: i === 0, onclick: function () { locCall('locationMove', { id: l.id, dir: 'up' }); } }),
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Posunout dolů ' + l.name, text: '↓', disabled: i === list.length - 1, onclick: function () { locCall('locationMove', { id: l.id, dir: 'down' }); } }),
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Přejmenovat ' + l.name, text: 'Přejmenovat', onclick: function () {
          textPrompt('Přejmenovat umístění', 'Název', l.name, 'Uložit').then(function (v) { if (v) locCall('locationRename', { id: l.id, name: v }); });
        } }),
        h('button', { class: 'btn small danger', type: 'button', 'aria-label': 'Smazat ' + l.name, text: 'Smazat', onclick: function () {
          if (used[l.id]) { toast('V umístění „' + l.name + '“ je zásoba. Nejdřív ji přesuň jinam.', 'err'); return; }
          choose('Smazat umístění?', '„' + l.name + '“ se odstraní ze seznamu.', [{ label: 'Smazat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) { if (a) locCall('locationDelete', { id: l.id }); });
        } })));
    });
    var unsorted = S.data.batches.filter(function (b) { return !locations().some(function (l) { return l.id === b.loc; }); });
    if (unsorted.length) card.appendChild(h('div', { class: 'banner', text: 'Část zásoby je „Nezatříděno“. Přesuň ji v detailu položky tlačítkem Přesunout.' }));
    card.appendChild(h('button', { class: 'btn small', type: 'button', style: 'margin-top:8px', text: '＋ Přidat umístění', onclick: function () {
      textPrompt('Nové umístění', 'Název', '', 'Přidat').then(function (v) { if (v) locCall('locationAdd', { name: v }); });
    } }));
    return card;
  }

  // změny seznamu umístění jdou přímo na server (bez fronty), ať se hned ukáže případná chyba
  function locCall(action, fields) {
    return directCall(action, fields).catch(function (e) { toast(e.net ? 'Bez připojení – seznam umístění nejde změnit.' : (e.message || 'Změna se nezdařila.'), 'err'); });
  }

  function renderSettings() {
    var view = $('view');
    clear(view);
    // každá sekce je rozbalovací; po otevření Nastavení je rozbalená jen poslední (stav se nepamatuje mezi návštěvami)
    var secs = [], body;
    var sec = function (title) {
      var inner = h('div', { class: 'sect-body' });
      var d = h('details', { class: 'sect', 'data-title': title }, h('summary', { text: title }), inner);
      secs.push(d); view.appendChild(d);
      return inner;
    };
    body = sec('Umístění');
    body.appendChild(locationsCard());
    body = sec('Kategorie a pole');
    S.data.categories.forEach(function (c) {
      var card = h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', { class: 'grow', text: c.name }), h('span', { class: 'muted small', text: 'stav v ' + c.unit })));
      Core.categoryFields(S.data.fields, c.key, true).forEach(function (f) {
        card.appendChild(h('div', { class: 'row', style: 'padding:6px 0;border-top:1px solid var(--line)' },
          h('div', { class: 'grow' }, h('div', { text: f.name + (f.unit ? ' (' + f.unit + ')' : '') + (f.visible ? '' : ' – skryté') }),
            h('div', { class: 'muted small', text: { text: 'text', cislo: 'číslo', vyber: 'výběr', ano_ne: 'ano/ne' }[f.type] + (f.required ? ' · povinné' : ' · nepovinné') + (f.def ? ' · výchozí: ' + f.def : '') })),
          h('button', { class: 'btn small', text: 'Upravit', onclick: function () { openEditField(f); } }),
          h('button', { class: 'btn small ghost', text: 'Smazat', onclick: function () { askDeleteField(c, f); } })));
      });
      card.appendChild(altsBlock(c));
      card.appendChild(h('div', { class: 'spacer' }));
      card.appendChild(h('div', { class: 'row' },
        h('button', { class: 'btn small', text: '＋ Přidat pole', onclick: function () { openAddField(c); } }),
        h('button', { class: 'btn small ghost', text: 'Smazat kategorii', onclick: function () {
          choose('Smazat kategorii?', 'Kategorie „' + c.name + '“ zmizí i s jejími poli. Jde to jen u prázdné kategorie (bez položek).', [
            { label: 'Smazat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
            if (a) mutate('categoryDelete', { cat: c.key }).then(function () { toast('Kategorie smazána.'); }).catch(function (e) { toast(e.message, 'err'); });
          });
        } })));
      body.appendChild(card);
    });
    body.appendChild(h('button', { class: 'btn block', text: '＋ Nová kategorie', onclick: openAddCategory }));

    body = sec('Seznamy hodnot');
    Object.keys(S.data.lists).sort().forEach(function (name) {
      var card = h('div', { class: 'card' }, h('b', { text: listLabel(name) }), h('div', { class: 'spacer' }));
      S.data.lists[name].forEach(function (v) {
        card.appendChild(h('span', { class: 'listchip' }, v, h('button', { 'aria-label': 'Odebrat ' + v, text: '✕', onclick: function () {
          var why = Core.listValueDeleteProblem(name, v, S.data.items, S.data.fields, S.data.categories);
          if (why) { showBlocked('Hodnotu nejde odebrat', '„' + v + '“: ' + why); return; }
          choose('Odebrat hodnotu?', 'Hodnota „' + v + '“ zmizí z nabídky.', [
            { label: 'Odebrat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
            if (a) mutate('listRemove', { list: name, value: v }).catch(function (e) { toast(e.message, 'err'); });
          });
        } })));
      });
      card.appendChild(h('button', { class: 'btn small', text: '＋ Přidat', onclick: function () { openAddListValue(name); } }));
      body.appendChild(card);
    });

    body = sec('Práce a materiál');
    var rateIn = h('input', { type: 'text', inputmode: 'decimal', value: Core.fmt(S.data.settings.rate || 0, 2), 'aria-label': 'Hodinová sazba' });
    var reserveIn = h('input', { type: 'text', inputmode: 'decimal', value: Core.fmt(reservePct(), 2), 'aria-label': 'Rezerva materiálu' });
    var rateErr = h('div', {});
    var rateBtn = h('button', { class: 'btn primary', text: 'Uložit', onclick: function () {
      act(rateBtn, rateErr, 'settingsSet', { rate: rateIn.value, reserve: reserveIn.value }).then(function (r) { if (r) toast('Nastavení uloženo.'); });
    } });
    body.appendChild(h('div', { class: 'card' },
      h('label', { class: 'f' }, h('span', { text: 'Výchozí hodinová sazba (Kč / hod)' }), rateIn),
      h('div', { class: 'muted small', text: 'Platí pro všechny produkty, u konkrétního produktu ji lze přepsat.' }),
      h('label', { class: 'f' }, h('span', { text: 'Rezerva materiálu u vlny a výplně (%)' }), reserveIn),
      h('div', { class: 'muted small', text: 'O tolik víc vlny a výplně se počítá na každý produkt do nákladů a do počtu vyrobitelných kusů. Odpis ze skladu při vyskladnění zůstává přesný.' }),
      rateErr, rateBtn));

    body = sec('Aplikace');
    body.appendChild(h('div', { class: 'card' },
      h('div', { class: 'muted small', text: 'Přihlášen do ' + new Date(S.expires).toLocaleDateString('cs-CZ') + (queue.length ? ' · ve frontě ' + queue.length : '') }),
      h('div', { class: 'spacer' }),
      h('a', { class: 'btn', href: 'manual.pdf', target: '_blank', rel: 'noopener', text: '📖 Zobrazit manuál' }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', text: 'Odhlásit', onclick: logout })));
    if (!S.setOpen) { S.setOpen = {}; S.setOpen[secs[secs.length - 1].getAttribute('data-title')] = true; }
    secs.forEach(function (d) {
      d.open = !!S.setOpen[d.getAttribute('data-title')];
      d.addEventListener('toggle', function () { S.setOpen[d.getAttribute('data-title')] = d.open; });
    });
  }

  function textPrompt(title, label, initial, okLabel) {
    return new Promise(function (resolve) {
      var done = false;
      openModal(title, function (body, m) {
        var inp = h('input', { type: 'text', value: initial || '', maxlength: '60' });
        var err = h('div', {});
        var ok = function () { var v = inp.value.trim(); if (!v) { showErr(err, 'Zadej hodnotu.'); return; } done = true; m.close(); resolve(v); };
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
        body.appendChild(h('label', { class: 'f' }, h('span', { text: label }), inp));
        body.appendChild(err);
        body.appendChild(h('button', { class: 'btn primary block', text: okLabel || 'Uložit', onclick: ok }));
        setTimeout(function () { inp.focus(); }, 50);
      }, { onClose: function () { if (!done) { done = true; resolve(null); } } });
    });
  }

  function openAddListValue(list, after) {
    textPrompt('Nová hodnota', 'Hodnota', '', 'Přidat').then(function (v) {
      if (v) addListValue(list, v, after);
    });
  }

  // založí hodnotu v seznamu (hned lokálně, na server odešle); after(hodnota) ji předvybere ve formuláři
  function addListValue(list, v, after) {
    var cur = S.data.lists[list] || [];
    if (!cur.some(function (x) { return Core.fold(x) === Core.fold(v); })) { S.data.lists[list] = cur.concat([v]); saveCache(); }
    mutate('listAdd', { list: list, value: v }).then(function (res) {
      var val = res && res.value ? res.value : v;
      if (after) after(val);
      renderView();
    }).catch(function (e) { toast(e.message, 'err'); });
    if (after) after(v);
  }

  // další jednotky kategorie (převod přes číselné pole položky)
  function altsBlock(c) {
    var numFields = Core.categoryFields(S.data.fields, c.key, true).filter(function (f) { return f.type === 'cislo'; });
    var alts = c.alts || [];
    var box = h('div', { style: 'padding:8px 0;border-top:1px solid var(--line)' }, h('div', { class: 'muted small', text: 'Další jednotky pro zadávání množství' }));
    var save = function (list) {
      mutate('categoryAltsSet', { cat: c.key, alts: list }).then(function () { toast('Jednotky uloženy.'); }).catch(function (e) { toast(e.message, 'err'); });
    };
    if (!alts.length) box.appendChild(h('div', { class: 'muted small', text: 'Žádné. Množství se zadává jen v ' + c.unit + '.' }));
    alts.forEach(function (a) {
      var f = numFields.filter(function (x) { return x.key === a.field; })[0];
      box.appendChild(h('div', { class: 'row', style: 'padding:4px 0' },
        h('div', { class: 'grow', text: a.unit + ' – přepočet z pole „' + (f ? f.name : a.field) + '“' }),
        h('button', { class: 'btn small ghost', 'aria-label': 'Odebrat jednotku ' + a.unit, text: 'Odebrat', onclick: function () {
          save(alts.filter(function (x) { return x.unit !== a.unit; }));
        } })));
    });
    box.appendChild(h('button', { class: 'btn small', text: '＋ Přidat jednotku', onclick: function () {
      if (!numFields.length) { toast('Nejdřív přidej kategorii číselné pole (např. hmotnost klubka).', 'err'); return; }
      openModal('Další jednotka – ' + c.name, function (body, m) {
        var unit = h('input', { type: 'text', maxlength: '10', placeholder: 'např. g, m, kg', 'aria-label': 'Jednotka' });
        var fld = h('select', { 'aria-label': 'Pole pro přepočet' }, numFields.map(function (f) { return h('option', { value: f.key, text: f.name + (f.unit ? ' (' + f.unit + ')' : '') }); }));
        var err = h('div', {});
        var btn = h('button', { class: 'btn primary block', text: 'Přidat', onclick: function () {
          var u = Core.normalizeUnit(unit.value);
          if (!u) { showErr(err, 'Neplatná jednotka. Použij 1 až 10 znaků, začít musí písmenem.'); return; }
          act(btn, err, 'categoryAltsSet', { cat: c.key, alts: alts.concat([{ unit: u, field: fld.value }]) }).then(function (r) { if (r) { m.close(); toast('Jednotka přidána.'); } });
        } });
        body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Jednotka' }), unit));
        body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Přepočítá se z pole' }), fld));
        body.appendChild(h('div', { class: 'muted small', text: 'Pole říká, kolik této jednotky je v 1 ' + c.unit + ' (u klubka: hmotnost = g v 1 ks, návin = m v 1 ks).' }));
        body.appendChild(err); body.appendChild(btn);
      });
    } }));
    return box;
  }

  function openAddCategory() {
    openModal('Nová kategorie', function (body, m) {
      var name = h('input', { type: 'text', maxlength: '40' });
      var UNITS = ['ks', 'g', 'kg', 'm', 'cm', 'ml', 'l', 'balení'];
      var unit = h('select', { 'aria-label': 'Jednotka' }, UNITS.map(function (u) { return h('option', { value: u, text: u === 'ks' ? 'kusy (ks, jen celá čísla)' : u }); }).concat([h('option', { value: '__own', text: 'Jiná (napíšu vlastní)…' })]));
      var own = h('input', { type: 'text', maxlength: '10', placeholder: 'např. role', 'aria-label': 'Vlastní jednotka', hidden: true });
      unit.addEventListener('change', function () { own.hidden = unit.value !== '__own'; if (!own.hidden) own.focus(); });
      var err = h('div', {});
      var btn = h('button', { class: 'btn primary block', text: 'Vytvořit', onclick: function () {
        if (!name.value.trim()) { showErr(err, 'Zadej název.'); return; }
        var chosen = unit.value === '__own' ? own.value.trim() : unit.value;
        if (!Core.normalizeUnit(chosen)) { showErr(err, 'Neplatná jednotka. Použij 1 až 10 znaků, začít musí písmenem (např. m, l, kg, role).'); return; }
        act(btn, err, 'categoryNew', { name: name.value.trim(), unit: chosen }).then(function (r) { if (r) { m.close(); toast('Kategorie vytvořena. Přidej jí pole.'); } });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Název' }), name));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Stav se vede v' }), unit, own, h('div', { class: 'muted small', text: 'Jiná jednotka než ks umožní desetinná čísla (např. 2,5 m). Cena se zadává za celé balení/dávku.' })));
      body.appendChild(err); body.appendChild(btn);
    });
  }

  function openAddField(c) {
    openModal('Nové pole – ' + c.name, function (body, m) {
      var name = h('input', { type: 'text', maxlength: '40' });
      var type = h('select', {}, h('option', { value: 'text', text: 'Text' }), h('option', { value: 'cislo', text: 'Číslo (desetinné)' }), h('option', { value: 'vyber', text: 'Výběr ze seznamu' }), h('option', { value: 'ano_ne', text: 'Ano / ne' }));
      var unit = h('input', { type: 'text', maxlength: '10', placeholder: 'např. mm' });
      var req = h('input', { type: 'checkbox', checked: true });
      var def = h('input', { type: 'text', maxlength: '60' });
      var err = h('div', {});
      var unitWrap = h('label', { class: 'f' }, h('span', { text: 'Jednotka (nepovinné)' }), unit);
      var upd = function () { unitWrap.hidden = type.value !== 'cislo'; };
      type.addEventListener('change', upd); upd();
      var btn = h('button', { class: 'btn primary block', text: 'Přidat pole', onclick: function () {
        if (!name.value.trim()) { showErr(err, 'Zadej název.'); return; }
        act(btn, err, 'fieldNew', { cat: c.key, name: name.value.trim(), type: type.value, unit: type.value === 'cislo' ? unit.value.trim() : '', required: req.checked, def: def.value.trim() })
          .then(function (r) { if (r) { m.close(); toast('Pole přidáno.'); } });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Název pole' }), name));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Typ' }), type));
      body.appendChild(unitWrap);
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Výchozí hodnota (nepovinné)' }), def));
      body.appendChild(h('label', { class: 'chk' }, req, 'Povinné pole'));
      body.appendChild(h('p', { class: 'muted small', text: 'Pole „Výběr ze seznamu“ si hodnoty vede v listu Číselníky; nové hodnoty přidáš při zadávání položky.' }));
      body.appendChild(err); body.appendChild(btn);
    });
  }

  function showBlocked(title, text) {
    return choose(title, text, [{ label: 'Rozumím', value: null }]);
  }

  function askDeleteField(c, f) {
    var why = Core.fieldDeleteProblem(f, S.data.items, S.data.categories, S.data.fields);
    if (why) { showBlocked('Pole nejde smazat', '„' + f.name + '“: ' + why); return; }
    choose('Smazat pole?', 'Pole „' + f.name + '“ se odstraní z kategorie ' + c.name + '.', [
      { label: 'Smazat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
      if (a) mutate('fieldDelete', { cat: c.key, key: f.key }).then(function () { toast('Pole smazáno.'); }).catch(function (e) { toast(e.message, 'err'); });
    });
  }

  function openEditField(f) {
    openModal('Pole – ' + f.name, function (body, m) {
      var name = h('input', { type: 'text', value: f.name, maxlength: '40' });
      var unit = h('input', { type: 'text', value: f.unit, maxlength: '10' });
      var def = h('input', { type: 'text', value: f.def, maxlength: '60' });
      var req = h('input', { type: 'checkbox', checked: f.required });
      var vis = h('input', { type: 'checkbox', checked: f.visible });
      var err = h('div', {});
      var btn = h('button', { class: 'btn primary block', text: 'Uložit', onclick: function () {
        var fields = { cat: f.cat, key: f.key, name: name.value.trim(), required: req.checked, visible: vis.checked, def: def.value.trim() };
        if (f.type === 'cislo') fields.unit = unit.value.trim();
        act(btn, err, 'fieldEdit', fields).then(function (r) { if (r) { m.close(); toast('Uloženo.'); } });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Název (platí pro všechny kategorie se stejným polem)' }), name));
      if (f.type === 'cislo') body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Jednotka' }), unit));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Výchozí hodnota' }), def));
      body.appendChild(h('label', { class: 'chk' }, req, 'Povinné pole'));
      body.appendChild(h('label', { class: 'chk' }, vis, 'Zobrazovat (skrytí pole nesmaže data ve Sheetu)'));
      body.appendChild(err); body.appendChild(btn);
    });
  }

  // ====================== formulář položky ======================

  // sada vstupů pro pole kategorie; read() vrací surové hodnoty
  function fieldForm(catKey, values, onChange) {
    var node = h('div', {});
    var inputs = {};
    fieldsOf(catKey).forEach(function (f) {
      var cur = values && values[f.key] !== undefined ? values[f.key] : '';
      var label = f.name + (f.unit ? ' (' + f.unit + ')' : '');
      var input;
      if (f.type === 'vyber') {
        var build = function (sel) {
          clear(sel);
          sel.appendChild(h('option', { value: '', text: '— vyber —' }));
          (S.data.lists[f.list] || []).forEach(function (v) { sel.appendChild(h('option', { value: v, text: v, selected: Core.fold(v) === Core.fold(cur) })); });
          sel.appendChild(h('option', { value: '__new__', text: '＋ Nová hodnota…' }));
        };
        input = h('select', {});
        build(input);
        input._createValue = function (v) {
          addListValue(f.list, v, function (val) { cur = val; build(input); input.value = val; if (onChange) onChange(); });
        };
        input.addEventListener('change', function () {
          if (input.value === '__new__') {
            input.value = cur === '__new__' ? '' : (cur || '');
            openAddListValue(f.list, function (val) { cur = val; build(input); input.value = val; if (onChange) onChange(); });
          } else { cur = input.value; if (onChange) onChange(); }
        });
      } else if (f.type === 'ano_ne') {
        input = h('select', {}, h('option', { value: '', text: '— vyber —' }), h('option', { value: 'ano', text: 'ano', selected: Core.fold(cur) === 'ano' }), h('option', { value: 'ne', text: 'ne', selected: Core.fold(cur) === 'ne' }));
        input.addEventListener('change', function () { if (onChange) onChange(); });
      } else {
        input = h('input', { type: 'text', inputmode: f.type === 'cislo' ? 'decimal' : 'text', value: cur === '' ? '' : (f.type === 'cislo' ? Core.fmt(cur, 6) : cur), maxlength: '200' });
        input.addEventListener('input', function () { if (onChange) onChange(); });
      }
      inputs[f.key] = input;
      node.appendChild(h('label', { class: 'f' }, h('span', {}, label, f.required ? h('span', { class: 'req', text: ' *' }) : ''), input));
    });
    return {
      node: node,
      read: function () { var out = {}; Object.keys(inputs).forEach(function (k) { out[k] = inputs[k].value; }); return out; }
    };
  }

  function resizeImage(file) {
    var max = 1000;
    var draw = function (img, w, h2) {
      var scale = Math.min(1, max / Math.max(w, h2));
      var c = document.createElement('canvas');
      c.width = Math.round(w * scale); c.height = Math.round(h2 * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    };
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (b) { return draw(b, b.width, b.height); })
        .catch(function () { return viaImg(); });
    }
    return viaImg();
    function viaImg() {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { try { resolve(draw(img, img.naturalWidth, img.naturalHeight)); } catch (e) { reject(e); } URL.revokeObjectURL(url); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Fotku se nepodařilo načíst.')); };
        img.src = url;
      });
    }
  }

  // výběr fotky; getPhoto() = { photo: dataUrl } | { removePhoto: true } | {}
  function photoPicker(currentId) {
    var state = { dataUrl: '', removed: false };
    var prev = h('div', {});
    var file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Fotka' });
    var show = function () {
      clear(prev);
      var src = state.dataUrl || (!state.removed && currentId ? thumbUrl(currentId, 400) : '');
      prev.appendChild(src ? h('img', { class: 'bigphoto', src: src, alt: 'Fotka', style: 'cursor:default;max-height:180px' }) : h('div', { class: 'muted small', text: 'Bez fotky' }));
    };
    var cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-label': 'Vyfotit' });
    [file, cam].forEach(function (inp) {
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        resizeImage(f).then(function (d) { state.dataUrl = d; state.removed = false; show(); })
          .catch(function (e) { toast(e.message || 'Fotku se nepodařilo zpracovat.', 'err'); });
      });
    });
    show();
    var node = h('div', { class: 'f' }, h('div', { class: 'muted small', text: 'Fotka (zmenšená na max. 1000 px)' }), prev,
      h('div', { class: 'row', style: 'margin-top:6px' },
        h('button', { type: 'button', class: 'btn small', text: '📷 Vyfotit', onclick: function () { cam.click(); } }),
        h('button', { type: 'button', class: 'btn small', text: '🖼 Z galerie', onclick: function () { file.click(); } }),
        h('button', { type: 'button', class: 'btn small ghost', text: 'Odebrat', onclick: function () { state.dataUrl = ''; state.removed = true; show(); } })), file, cam);
    return {
      node: node,
      get: function () { return state.dataUrl ? { photo: state.dataUrl } : (state.removed && currentId ? { removePhoto: true } : {}); }
    };
  }

  function openCreate(prefill) {
    var pre = prefill || {};
    openModal('Nová položka', function (body, m) {
      var catKey = pre.cat || S.f.cat || (S.data.categories[0] && S.data.categories[0].key) || '';
      var cat = h('select', { 'aria-label': 'Kategorie' }, S.data.categories.map(function (c) { return h('option', { value: c.key, text: c.name, selected: c.key === catKey }); }));
      var holder = h('div', {});
      var form = null;
      var stockBox = h('div', { class: 'card' });
      var ean = h('input', { type: 'text', inputmode: 'numeric', value: pre.ean || '', maxlength: '40', placeholder: 'nepovinné' });
      var min = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'nepovinné' });
      var photo = photoPicker('');
      var err = h('div', {});
      var qty = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'nepovinné' });
      var price = h('input', { type: 'text', inputmode: 'decimal' });
      var priceLabel = h('span', {});
      var date = h('input', { type: 'date', value: todayStr() });
      var supplier = h('input', { type: 'text', maxlength: '100' });
      var qtyLabel = h('span', {});
      var unitSel = h('select', { 'aria-label': 'Jednotka počátečního množství' });
      var unitBox = h('label', { class: 'f' }, h('span', { text: 'Jednotka množství' }), unitSel);
      var curUnit = function () { var c = catOf(cat.value); return unitSel.value || (c ? c.unit : 'ks'); };
      var totalPrice = function () { var c = catOf(cat.value); return !!(c && c.unit !== 'ks'); };
      function refreshLabels() {
        var c = catOf(cat.value);
        qtyLabel.textContent = 'Počáteční množství (' + curUnit() + ')';
        priceLabel.textContent = totalPrice() ? (c && curUnit() !== c.unit ? 'Cena celé dodávky (Kč, s DPH)' : 'Cena celé dávky (Kč, s DPH)') : (c && curUnit() !== c.unit ? 'Cena za celý 1 ks (Kč, s DPH)' : 'Cena za 1 ks (Kč, s DPH)');
      }
      // seznam jednotek se sestaví jen při změně kategorie; změna jednotky přepíše jen popisky
      function refreshUnits() {
        var c = catOf(cat.value);
        clear(unitSel);
        var list = c ? [c.unit].concat((c.alts || []).map(function (a) { return a.unit; })) : ['ks'];
        list.forEach(function (u) { unitSel.appendChild(h('option', { value: u, text: u })); });
        unitSel.value = list[0];
        unitBox.hidden = list.length < 2;
        refreshLabels();
      }
      unitSel.addEventListener('change', refreshLabels);

      function build(values) {
        clear(holder);
        var c = catOf(cat.value);
        var vals = values || Core.defaultsFor(fieldsOf(cat.value));
        form = fieldForm(cat.value, vals);
        holder.appendChild(form.node);
        refreshUnits();
      }
      cat.addEventListener('change', function () { build(null); });
      build(pre.vals || null);

      stockBox.appendChild(h('b', { text: 'Počáteční naskladnění (nepovinné)' }));
      stockBox.appendChild(unitBox);
      var picker = receivePicker(function () { return Core.parseNumber(qty.value); }, function () { return curUnit(); });
      qty.addEventListener('input', picker.refresh);
      unitSel.addEventListener('change', picker.refresh);
      stockBox.appendChild(h('label', { class: 'f' }, qtyLabel, qty));
      stockBox.appendChild(h('div', { class: 'muted small', text: 'Umístění' }));
      stockBox.appendChild(picker.node);
      stockBox.appendChild(h('label', { class: 'f' }, priceLabel, price));
      stockBox.appendChild(h('label', { class: 'f' }, h('span', { text: 'Datum nákupu' }), date));
      stockBox.appendChild(h('label', { class: 'f' }, h('span', { text: 'Dodavatel' }), supplier));

      var similar = h('button', { type: 'button', class: 'btn small', text: 'Vybrat podobnou existující…', onclick: function () {
        openSimilar(cat.value, function (it) {
          // použít jako předlohu: přepne formulář na hodnoty vybrané položky
          m.close(); openCreate({ cat: it.cat, vals: Object.assign({}, it.vals) });
        }, function (it) { m.close(); openDetail(it.id); });
      } });

      var btn = h('button', { class: 'btn primary block', text: 'Vytvořit položku', onclick: function () {
        var c = catOf(cat.value);
        var raw = form.read();
        var v = Core.validateValues(fieldsOf(cat.value), S.data.lists, raw);
        if (v.errors.length) { showErr(err, v.errors.join(' ')); return; }
        var e = Core.validateEan(ean.value); if (e.error) { showErr(err, e.error); return; }
        var mn = Core.validateMin(min.value); if (mn.error) { showErr(err, mn.error); return; }
        var dup = Core.findDuplicate(S.data.items, fieldsByCat(), cat.value, v.values, e.ean);
        if (dup) { showErr(err, dup.type === 'ean' ? 'Položka s tímto EAN už existuje.' : 'Taková položka už existuje.'); offerDuplicate({ type: dup.type, id: dup.item.id }); return; }
        var fields = { cat: cat.value, vals: raw, ean: e.ean, min: mn.min };
        Object.assign(fields, photo.get());
        if (qty.value.trim() !== '') {
          var iu = curUnit();
          var q = Core.toStockQty({ cat: cat.value, vals: v.values, alts: c.alts }, c.unit, qty.value, iu);
          if (q.error) { showErr(err, q.error); return; }
          var tot = totalPrice();
          var mb = Core.makeBatch(c.unit, q.qty, tot ? '' : price.value, tot ? price.value : '', iu !== c.unit);
          if (mb.error) { showErr(err, mb.error); return; }
          var pk = picker.get();
          if (pk.error) { showErr(err, pk.error); return; }
          fields.initial = { qty: qty.value, parts: pk.parts, unit: iu, date: date.value || todayStr(), supplier: supplier.value.trim() };
          if (tot) fields.initial.priceTotal = price.value; else fields.initial.price = price.value;
        }
        act(btn, err, 'itemCreate', fields).then(function (r) {
          if (!r) return;
          m.close();
          if (r.queued) toast('Uloženo do fronty, odešle se po připojení.');
          else { toast('Položka vytvořena.'); if (r.item) openDetail(r.item.id); }
        });
      } });

      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Kategorie' }), cat));
      body.appendChild(similar);
      body.appendChild(holder);
      body.appendChild(eanLabel('EAN (čárový kód)', ean, ''));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Minimum zásob (upozornění)' }), min));
      body.appendChild(photo.node);
      body.appendChild(stockBox);
      body.appendChild(err);
      body.appendChild(btn);
    });
  }

  function openSimilar(catKey, onTemplate, onOpen) {
    openModal('Podobné položky', function (body) {
      var q = h('input', { type: 'search', placeholder: '🔍 Hledat v kategorii' });
      var list = h('div', {});
      var draw = function () {
        clear(list);
        var found = Core.searchItems(S.data.items, S.data.categories, q.value, { cat: catKey });
        if (!found.length) { list.appendChild(h('div', { class: 'empty', text: 'Nic nenalezeno.' })); return; }
        found.slice(0, 30).forEach(function (it) {
          list.appendChild(h('div', { class: 'card' },
            h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', { text: itemTitle(it) }), h('div', { class: 'sub muted', text: itemSub(it) + ' · skladem ' + stockText(it) }))),
            h('div', { class: 'row', style: 'margin-top:8px' },
              h('button', { class: 'btn small primary', text: 'Použít jako předlohu', onclick: function () { onTemplate(it); } }),
              h('button', { class: 'btn small', text: 'Otevřít / naskladnit', onclick: function () { onOpen(it); } }))));
        });
      };
      q.addEventListener('input', draw);
      body.appendChild(q); body.appendChild(list);
      draw();
    });
  }

  function openEdit(it) {
    openModal('Upravit položku', function (body, m) {
      var form = fieldForm(it.cat, it.vals);
      var ean = h('input', { type: 'text', inputmode: 'numeric', value: it.ean, maxlength: '40' });
      var min = h('input', { type: 'text', inputmode: 'decimal', value: it.min === '' ? '' : Core.fmt(it.min, 6) });
      var photo = photoPicker(it.foto);
      var err = h('div', {});
      var btn = h('button', { class: 'btn primary block', text: 'Uložit změny', onclick: function () {
        var raw = form.read();
        var v = Core.validateValues(fieldsOf(it.cat), S.data.lists, raw);
        if (v.errors.length) { showErr(err, v.errors.join(' ')); return; }
        var e = Core.validateEan(ean.value); if (e.error) { showErr(err, e.error); return; }
        var mn = Core.validateMin(min.value); if (mn.error) { showErr(err, mn.error); return; }
        var dup = Core.findDuplicate(S.data.items, fieldsByCat(), it.cat, Object.assign({}, it.vals, v.values), e.ean, it.id);
        if (dup) { showErr(err, dup.type === 'ean' ? 'Položka s tímto EAN už existuje.' : 'Taková položka už existuje.'); offerDuplicate({ type: dup.type, id: dup.item.id }); return; }
        var fields = { id: it.id, vals: raw, ean: e.ean, min: mn.min };
        Object.assign(fields, photo.get());
        act(btn, err, 'itemUpdate', fields).then(function (r) { if (r) { m.close(); toast(r.queued ? 'Uloženo do fronty.' : 'Uloženo.'); } });
      } });
      body.appendChild(h('p', { class: 'muted small', text: 'Kategorii nelze měnit. Stav se mění naskladněním, výdejem nebo opravou stavu.' }));
      body.appendChild(form.node);
      body.appendChild(eanLabel('EAN', ean, it.id));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Minimum zásob' }), min));
      body.appendChild(photo.node);
      body.appendChild(err); body.appendChild(btn);
    });
  }

  // ====================== detail a akce se zásobou ======================

  function openDetail(id) {
    var existing = S.detail;
    if (existing && existing.modal && modalStack.indexOf(existing.modal) >= 0) existing.modal.close();
    var it = byId(id);
    if (!it) return;
    S.flash = null;
    var modal = openModal(itemTitle(it), function (body) {
      S.detail = { id: id, body: body, modal: null };
      fillDetail(body, id);
    }, { onClose: function () { if (S.detail && S.detail.id === id) S.detail = null; } });
    if (S.detail) S.detail.modal = modal;
  }

  function refreshDetail() {
    if (S.detail && S.detail.body.isConnected) {
      if (!byId(S.detail.id)) { if (S.detail.modal) S.detail.modal.close(); return; }
      fillDetail(S.detail.body, S.detail.id);
    }
  }

  function fillDetail(body, id) {
    var it = byId(id);
    if (!it) return;
    clear(body);
    var cat = catOf(it.cat);
    var tt = Core.totals(it);
    var unit = unitOf(it);
    if (S.flash && S.flash.id === id) {
      body.appendChild(h('div', { class: 'banner' }, S.flash.text, ' ', h('button', { class: 'btn small', style: 'margin-left:8px', text: 'Vrátit zpět', onclick: function (e) { doUndo(it, e.target); } })));
    }
    if (it.foto) body.appendChild(h('img', { class: 'bigphoto', src: thumbUrl(it.foto, 800), alt: 'Fotka', onclick: function () { openZoom(it.foto); } }));
    var rows = [['Kategorie', cat ? cat.name : it.cat], ['ID', it.id]];
    fieldsOf(it.cat).forEach(function (f) {
      var v = it.vals[f.key];
      if (v === '' || v === undefined) return;
      rows.push([f.name, f.type === 'cislo' ? Core.fmt(v, 3) + (f.unit ? ' ' + f.unit : '') : v]);
    });
    if (it.ean) rows.push(['EAN', it.ean]);
    rows.push(['Na skladě', stockText(it)]);
    if (tt.g !== null) rows.push(['Celková hmotnost', Core.fmt(tt.g, 1) + ' g']);
    if (tt.m !== null) rows.push(['Celkový návin', Core.fmt(tt.m, 1) + ' m']);
    if (it.min !== '') rows.push(['Minimum', Core.fmt(it.min, 2) + ' ' + unit + (Core.isLow(it) ? ' (pod minimem!)' : '')]);
    var bt = batchesOf(id);
    var avg = Core.averageUnitPrice(bt);
    if (avg !== null) rows.push(['Průměrná nákupní cena', Core.fmt(avg, unit !== 'ks' ? 4 : 2) + ' Kč/' + unit]);
    var sl = stockLocs(it);
    if (sl.length) rows.push(['Umístění', sl.map(function (x) { return x.name + ': ' + Core.fmt(x.qty, 3) + ' ' + unit; }).join('\n')]);
    body.appendChild(h('table', { class: 'kv' }, rows.map(function (r) { return h('tr', {}, h('td', { text: r[0] }), h('td', { class: r[0] === 'Umístění' ? 'pre' : '', text: String(r[1]) })); })));

    body.appendChild(h('div', { class: 'row', style: 'margin:12px 0' },
      h('button', { class: 'btn primary grow', text: '＋ Naskladnit', onclick: function () { openReceive(it); } }),
      h('button', { class: 'btn grow', text: '− Vydat', onclick: function () { openIssue(it); } })));

    body.appendChild(h('h3', { text: 'Dávky na skladě' }));
    if (!bt.length) body.appendChild(h('div', { class: 'muted', text: 'Žádné dávky.' }));
    bt.slice().sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : Core.idNumber(a.id) - Core.idNumber(b.id)); }).forEach(function (b) {
      body.appendChild(h('div', { class: 'row small', style: 'padding:4px 0;border-bottom:1px solid var(--line)' },
        h('div', { class: 'grow', text: fmtDate(b.date) + (b.supplier ? ' · ' + b.supplier : '') + ' · ' + locName(b.loc) }),
        h('div', { text: 'zbývá ' + Core.fmt(b.left, 2) + ' z ' + Core.fmt(b.qty, 2) + ' ' + unit + ' · ' + (b.unitPrice === '' ? 'bez ceny' : Core.fmt(b.unitPrice, unit !== 'ks' ? 4 : 2) + ' Kč/' + unit) }),
        h('button', { class: 'btn small', 'aria-label': 'Upravit cenu dávky ' + b.id, text: '✎ Cena', onclick: function () { openBatchPrice(it, b); } })));
    });

    body.appendChild(h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', { class: 'btn small', text: '✎ Upravit', onclick: function () { openEdit(it); } }),
      h('button', { class: 'btn small', text: 'Oprava stavu', onclick: function () { openSetStock(it); } }),
      h('button', { class: 'btn small', text: 'Přesunout', onclick: function () { openMove(it); } }),
      h('button', { class: 'btn small', text: 'Vrátit poslední operaci', onclick: function (e) { doUndo(it, e.target); } }),
      h('button', { class: 'btn small', text: 'Historie', onclick: function () { openItemHistory(it); } }),
      h('button', { class: 'btn small danger', text: 'Smazat', onclick: function () { askDelete(it); } })));
  }

  function doUndo(it, btn) {
    choose('Vrátit poslední operaci?', 'Vrátí se poslední naskladnění, výdej, přesun, oprava stavu nebo úprava ceny dávky této položky.', [
      { label: 'Vrátit', value: 'y', cls: 'primary' }, { label: 'Zrušit', value: null }]).then(function (a) {
      if (!a) return;
      mutate('undo', { id: it.id }).then(function (r) { if (r && !r.queued) { S.flash = { id: it.id, text: 'Poslední operace vrácena.' }; refreshDetail(); } })
        .catch(function (e) { toast(e.message || 'Vrácení se nezdařilo.', 'err'); });
    });
  }

  function openZoom(fotoId) {
    var z = h('div', { class: 'zoom', onclick: function () { z.parentNode.removeChild(z); } }, h('img', { src: thumbUrl(fotoId, 1600), alt: 'Fotka' }));
    document.body.appendChild(z);
  }

  function openItemHistory(it) {
    openModal('Historie – ' + itemTitle(it), function (body) {
      var box = h('div', { class: 'hist' }, h('div', { class: 'empty', text: 'Načítám…' }));
      body.appendChild(box);
      readCall('history', { id: it.id, limit: 300 }).then(function (r) { histRows(r.rows, box, ''); })
        .catch(function (e) { clear(box); box.appendChild(h('div', { class: 'empty', text: e.message || 'Nelze načíst.' })); });
    });
  }

  function unitLabel(it, main, u) {
    if (it.cat === 'vlna' && main === 'ks' && u === 'ks') return 'Kusy (klubka)';
    return { g: 'Gramy', m: 'Metry' }[u] || u;
  }


  // ====================== umístění ======================

  function locations() { return S.data.locations || []; }
  function locName(id) { var l = locations().filter(function (x) { return x.id === id; })[0]; return l ? l.name : Core.UNSORTED_NAME; }
  function mainLoc() { return locations().length ? locations()[0].id : ''; }
  // zásoba položky po umístěních (jen kladná), pořadí: hlavní první, nezatříděno nakonec
  function stockLocs(it) { return Core.locStock(S.data.batches, it.id, locations()); }
  function locOption(l, sel, extra) { return h('option', { value: l.id, selected: sel }, l.name + (extra ? ' · ' + extra : '')); }

  /**
   * Výběr umístění při příjmu. První řádek dostává zbytek množství, další řádky mají vlastní množství.
   * getTotal(): celkové zadané množství (číslo nebo NaN), unitText(): jednotka pro popisek.
   * get() vrací { parts: [{ loc, qty }] } nebo { error }.
   */
  function receivePicker(getTotal, unitText) {
    var node = h('div', { class: 'locpick' });
    var rows = [{ loc: mainLoc(), qty: '' }];
    var render = function () {
      clear(node);
      var total = getTotal();
      var others = rows.slice(1).reduce(function (s, r) { var n = Core.parseNumber(r.qty); return s + (isNaN(n) ? 0 : n); }, 0);
      rows.forEach(function (r, i) {
        var used = rows.filter(function (x, k) { return k !== i; }).map(function (x) { return x.loc; });
        var sel = h('select', { 'aria-label': i === 0 ? 'Umístění' : 'Další umístění ' + i });
        locations().filter(function (l) { return used.indexOf(l.id) < 0; }).forEach(function (l) { sel.appendChild(locOption(l, l.id === r.loc)); });
        sel.addEventListener('change', function () { r.loc = sel.value; render(); });
        var right;
        if (i === 0) {
          var rest = isNaN(total) ? null : Core.round6(total - others);
          right = h('div', { class: 'locqty muted', text: rest === null ? '' : (rest > 0 ? Core.fmt(rest, 3) + ' ' + unitText() : '0') });
        } else {
          var q = h('input', { type: 'text', inputmode: 'decimal', value: r.qty, 'aria-label': 'Množství v umístění ' + i, placeholder: unitText() });
          q.addEventListener('input', function () { r.qty = q.value; var t0 = node.querySelector('.locqty'); if (t0) { var tt = getTotal(); var ot = rows.slice(1).reduce(function (s, x) { var n = Core.parseNumber(x.qty); return s + (isNaN(n) ? 0 : n); }, 0); t0.textContent = isNaN(tt) ? '' : (tt - ot > 0 ? Core.fmt(Core.round6(tt - ot), 3) + ' ' + unitText() : '0'); } });
          right = h('div', { class: 'row', style: 'gap:6px;flex:1' }, q, h('button', { type: 'button', class: 'btn small', 'aria-label': 'Odebrat umístění ' + i, text: '✕', onclick: function () { rows.splice(i, 1); render(); } }));
        }
        node.appendChild(h('div', { class: 'row locrow' }, h('div', { class: 'grow' }, sel), right));
      });
      if (rows.length < locations().length) {
        node.appendChild(h('button', { type: 'button', class: 'btn small', text: '＋ Rozdělit do dalšího místa', onclick: function () {
          var used = rows.map(function (x) { return x.loc; });
          var next = locations().filter(function (l) { return used.indexOf(l.id) < 0; })[0];
          if (next) { rows.push({ loc: next.id, qty: '' }); render(); }
        } }));
      }
    };
    render();
    return {
      node: node,
      refresh: function () { var t0 = node.querySelector('.locqty'); if (!t0) return; var tt = getTotal(); var ot = rows.slice(1).reduce(function (s, x) { var n = Core.parseNumber(x.qty); return s + (isNaN(n) ? 0 : n); }, 0); t0.textContent = isNaN(tt) ? '' : (tt - ot > 0 ? Core.fmt(Core.round6(tt - ot), 3) + ' ' + unitText() : '0'); },
      get: function () {
        if (!locations().length) return { error: 'Nejdřív přidej aspoň jedno umístění v Nastavení.' };
        var total = getTotal();
        if (isNaN(total) || total <= 0) return { error: 'Zadej množství.' };
        var parts = [], sum = 0;
        for (var i = 1; i < rows.length; i++) {
          var n = Core.parseNumber(rows[i].qty);
          if (isNaN(n) || n <= 0) return { error: 'Zadej množství u každého dalšího umístění.' };
          sum += n; parts.push({ loc: rows[i].loc, qty: rows[i].qty.trim() });
        }
        var rest = Core.round6(total - sum);
        if (rest <= 0) return { error: 'Do prvního umístění nezbývá nic. Zmenši množství v dalších místech.' };
        parts.unshift({ loc: rows[0].loc, qty: Core.fmt(rest, 6) });
        return { parts: parts };
      }
    };
  }

  /**
   * Výběr odkud vzít množství. list = zásoba po umístěních (Core.locStock). setNeed(n) přepočítá rozpis;
   * když v jednom místě množství nestačí, přibude výběr dalšího místa pro zbytek.
   */
  function allocPicker(list, unitText, quietShort) {
    var node = h('div', { class: 'locpick' });
    var sel = [];
    var need = 0;
    var avail = function (id) { var x = list.filter(function (l) { return l.id === id; })[0]; return x ? x.qty : 0; };
    var compute = function () {
      var rest = need, parts = [];
      sel.forEach(function (id) {
        if (rest <= EPS) return;
        var take = Math.min(avail(id), rest);
        if (take > EPS) { parts.push({ loc: id, q: Core.round6(take) }); rest = Core.round6(rest - take); }
      });
      return { parts: parts, rest: rest > EPS ? rest : 0 };
    };
    var fill = function () {
      if (!sel.length && list.length) sel.push(Core.suggestAlloc(need > 0 ? need : 0.000001, list).parts[0] ? Core.suggestAlloc(need > 0 ? need : 0.000001, list).parts[0].loc : list[0].id);
      var guard = 0;
      var c = compute();
      while (c.rest > EPS && guard++ < 20) {
        var unused = list.filter(function (l) { return sel.indexOf(l.id) < 0; }).sort(function (a, b) { return b.qty - a.qty; });
        if (!unused.length) break;
        sel.push(unused[0].id);
        c = compute();
      }
      // přebytečné řádky bez odběru zmizí
      var used = c.parts.map(function (x) { return x.loc; });
      sel = sel.filter(function (id, i) { return i === 0 || used.indexOf(id) >= 0; });
    };
    var render = function () {
      clear(node);
      if (!list.length) { node.appendChild(h('div', { class: 'muted small', text: 'Není skladem.' })); return; }
      fill();
      var c = compute();
      sel.forEach(function (id, i) {
        var s = h('select', { 'aria-label': i === 0 ? 'Odkud vzít' : 'Zbytek vzít z ' + i });
        list.filter(function (l) { return l.id === id || sel.indexOf(l.id) < 0; }).forEach(function (l) { s.appendChild(locOption(l, l.id === id, Core.fmt(l.qty, 3) + ' ' + unitText())); });
        s.addEventListener('change', function () { sel[i] = s.value; render(); if (api.onChange) api.onChange(); });
        var part = c.parts.filter(function (x) { return x.loc === id; })[0];
        if (i > 0) {
          var prev = sel[i - 1];
          var pp = c.parts.filter(function (x) { return x.loc === prev; })[0];
          node.appendChild(h('div', { class: 'banner', style: 'margin:6px 0', text: 'V umístění „' + locName(prev) + '“ je jen ' + Core.fmt(avail(prev), 3) + ' ' + unitText() + (pp ? ', zbytek vezmi z:' : ', vezmi z:') }));
        }
        node.appendChild(h('div', { class: 'row locrow' }, h('div', { class: 'grow' }, s), h('div', { class: 'locqty muted', text: part ? '− ' + Core.fmt(part.q, 3) + ' ' + unitText() : '' })));
      });
      if (c.rest > EPS && !quietShort) node.appendChild(h('div', { class: 'banner err', text: 'Celkem je skladem o ' + Core.fmt(c.rest, 3) + ' ' + unitText() + ' méně, než je potřeba.' }));
    };
    var api = {
      node: node,
      onChange: null,
      setNeed: function (n) { need = Core.round6(Number(n) || 0); render(); },
      parts: function () { return compute().parts; },
      short: function () { return compute().rest; }
    };
    render();
    return api;
  }

  // chybí hmotnost/návin klubka potřebný k přepočtu: zeptá se a uloží ho do položky jako referenci; vrací upravenou položku nebo null
  function askReference(it, missing) {
    return new Promise(function (resolve) {
      var done = false;
      var main = unitOf(it);
      var f = fieldsOf(it.cat, true).filter(function (x) { return x.key === missing.field; })[0];
      var fname = f ? f.name : missing.field;
      openModal('Chybí údaj pro přepočet', function (body, m) {
        var inp = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Hodnota pro přepočet' });
        var err = h('div', {});
        var btn = h('button', { class: 'btn primary block', text: 'Uložit a pokračovat', onclick: function () {
          var n = Core.parseNumber(inp.value);
          if (isNaN(n) || n <= 0) { showErr(err, 'Zadej číslo větší než 0.'); return; }
          var vals = {};
          Object.keys(it.vals || {}).forEach(function (k) { vals[k] = it.vals[k] === null || it.vals[k] === undefined ? '' : String(it.vals[k]); });
          vals[missing.field] = String(n);
          act(btn, err, 'itemUpdate', { id: it.id, vals: vals }).then(function (r) {
            if (!r) return;
            var copy = Object.assign({}, it, { vals: Object.assign({}, it.vals) });
            copy.vals[missing.field] = n;
            done = true; m.close(); resolve(copy);
          });
        } });
        body.appendChild(h('p', { text: 'U této položky není vyplněno „' + fname + '“. Zadej, kolik ' + missing.unit + ' připadá na 1 ' + main + '. Uloží se do položky jako reference a příště už se nebude ptát.' }));
        body.appendChild(h('label', { class: 'f' }, h('span', { text: fname + ' (' + missing.unit + ' na 1 ' + main + ')' }), inp));
        body.appendChild(err); body.appendChild(btn);
        setTimeout(function () { inp.focus(); }, 50);
      }, { onClose: function () { if (!done) { done = true; resolve(null); } } });
    });
  }

  // úprava ceny za jednotku u dávky, která je ještě na skladě (platí pro zbylou zásobu a další výdeje)
  function openBatchPrice(it, b) {
    var unit = unitOf(it);
    openModal('Cena dávky – ' + itemTitle(it), function (body, m) {
      var price = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Cena za jednotku', value: b.unitPrice === '' ? '' : Core.fmt(b.unitPrice, 6) });
      var info = h('div', { class: 'muted small' });
      var err = h('div', {});
      var upd = function () {
        var p = Core.parseNumber(price.value);
        info.textContent = p >= 0 && !isNaN(p)
          ? 'Celá dávka (' + Core.fmt(b.qty, 3) + ' ' + unit + '): ' + Core.fmt(Core.round2(p * b.qty), 2) + ' Kč · zbývající zásoba (' + Core.fmt(b.left, 3) + ' ' + unit + '): ' + Core.fmt(Core.round2(p * b.left), 2) + ' Kč'
          : '';
      };
      price.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Uložit cenu', onclick: function () {
        var v = Core.validateUnitPrice(price.value);
        if (v.error) { showErr(err, v.error); return; }
        act(btn, err, 'batchPrice', { id: it.id, batch: b.id, price: price.value }).then(function (r) {
          if (!r) return;
          m.close();
          if (r.queued) toast('Úprava ceny čeká na odeslání.');
          else { S.flash = { id: it.id, text: 'Cena dávky upravena.' }; refreshDetail(); }
        });
      } });
      body.appendChild(h('div', { class: 'muted small', text: fmtDate(b.date) + (b.supplier ? ' · ' + b.supplier : '') + ' · ' + locName(b.loc) + ' · zbývá ' + Core.fmt(b.left, 3) + ' z ' + Core.fmt(b.qty, 3) + ' ' + unit }));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Cena za 1 ' + unit + ' (Kč, s DPH)' }), price));
      body.appendChild(info);
      body.appendChild(h('p', { class: 'muted small', text: 'Změna platí pro zbylou zásobu a další výdeje. Už provedené výdeje a prodeje se nemění. Jde vrátit tlačítkem „Vrátit poslední operaci“.' }));
      body.appendChild(err); body.appendChild(btn);
      upd();
    });
  }

  function openReceive(it, opts) {
    var quick = !!(opts && opts.quick);
    var unit = unitOf(it);
    var choices = Core.unitsOf(it, unit);
    var cur = unit;
    var isTotal = function () { return unit !== 'ks'; };
    openModal('Naskladnit – ' + itemTitle(it), function (body, m) {
      var qty = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Množství' });
      var price = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Cena' });
      var date = h('input', { type: 'date', value: todayStr() });
      var supplier = h('input', { type: 'text', maxlength: '100' });
      var note = h('input', { type: 'text', maxlength: '200' });
      var info = h('div', { class: 'muted small' });
      var err = h('div', {});
      var qtyLabel = h('span', {});
      var priceLabel = h('span', {});
      var picker = receivePicker(function () { return Core.parseNumber(qty.value); }, function () { return cur; });
      var upd = function () {
        picker.refresh();
        qtyLabel.textContent = 'Množství (' + cur + ')';
        priceLabel.textContent = isTotal() ? (cur === unit ? 'Cena celé dávky (Kč, s DPH)' : 'Cena celé dodávky (Kč, s DPH)') : (cur === unit ? 'Cena za 1 ks (Kč, s DPH)' : 'Cena za celý 1 ks (Kč, s DPH)');
        var im = cur === 'ks' && unit === 'ks' ? 'numeric' : 'decimal';
        if (qty.getAttribute('inputmode') !== im) qty.setAttribute('inputmode', im);
        var q = Core.parseNumber(qty.value), p = Core.parseNumber(price.value);
        if (cur !== unit) {
          var conv = Core.toStockQty(it, unit, qty.value, cur);
          var addInfo = function () {
            if (!(p >= 0) || isNaN(p)) return '';
            return isTotal() ? ' · cena za 1 ' + unit + ': ' + Core.fmt(p / conv.qty, 4) + ' Kč' : ' · cena dávky: ' + Core.fmt(Core.round2(p * conv.qty), 2) + ' Kč (' + Core.fmt(p, 2) + ' Kč za celý 1 ' + unit + ')';
          };
          info.textContent = conv.qty ? 'Přidá se ' + Core.fmt(conv.qty, 3) + ' ' + unit + addInfo() : (conv.error && qty.value.trim() ? conv.error : '');
        } else if (unit !== 'ks') {
          info.textContent = q > 0 && p >= 0 ? 'Cena za ' + unit + ': ' + Core.fmt(p / q, 4) + ' Kč' : '';
        } else {
          info.textContent = q > 0 && p >= 0 ? 'Celkem: ' + Core.fmt(q * p, 2) + ' Kč' : '';
        }
      };
      qty.addEventListener('input', upd); price.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Naskladnit', onclick: function () {
        var q = Core.toStockQty(it, unit, qty.value, cur);
        if (q.missing) {
          askReference(it, q.missing).then(function (it2) { if (it2) { it = it2; btn.click(); } });
          return;
        }
        if (q.error) { showErr(err, q.error); return; }
        var mb = Core.makeBatch(unit, q.qty, isTotal() ? '' : price.value, isTotal() ? price.value : '', cur !== unit);
        if (mb.error) { showErr(err, mb.error); return; }
        var pk = picker.get();
        if (pk.error) { showErr(err, pk.error); return; }
        var fields = { id: it.id, qty: qty.value, parts: pk.parts, unit: cur, date: date.value || todayStr(), supplier: supplier.value.trim(), note: note.value.trim() };
        if (isTotal()) fields.priceTotal = price.value; else fields.price = price.value;
        act(btn, err, 'receive', fields).then(function (r) {
          if (!r) return;
          m.close();
          if (quick) {
            toast(r.queued ? 'Naskladnění čeká na odeslání.' : 'Naskladněno ' + Core.fmt(q.qty, 3) + ' ' + unit + ': ' + itemTitle(it), undefined, r.queued ? null : {
              label: 'Vrátit zpět',
              onclick: function () {
                mutate('undo', { id: it.id }).then(function (u) { if (u) toast(u.queued ? 'Vrácení čeká na odeslání.' : 'Naskladnění vráceno.'); })
                  .catch(function (e) { toast(e.message || 'Vrácení se nezdařilo.', 'err'); });
              }
            });
            return;
          }
          S.flash = { id: it.id, text: r.queued ? 'Naskladnění čeká na odeslání.' : 'Naskladněno ' + Core.fmt(q.qty, 3) + ' ' + unit + '.' };
          refreshDetail();
        });
      } });
      if (choices.length > 1) {
        var seg = h('div', { class: 'row', style: 'margin-bottom:6px' });
        choices.forEach(function (u) {
          seg.appendChild(h('button', { type: 'button', class: 'chip' + (u === cur ? ' on' : ''), 'data-m': u, text: unitLabel(it, unit, u), onclick: function () {
            cur = u;
            Array.prototype.forEach.call(seg.querySelectorAll('button'), function (x) { x.className = 'chip' + (x.getAttribute('data-m') === cur ? ' on' : ''); });
            upd();
          } }));
        });
        body.appendChild(h('div', { class: 'muted small', text: 'Jednotka, ve které zadáváš množství' }));
        body.appendChild(seg);
      }
      body.appendChild(h('label', { class: 'f' }, qtyLabel, qty));
      body.appendChild(h('div', { class: 'muted small', text: 'Umístění' }));
      body.appendChild(picker.node);
      body.appendChild(h('label', { class: 'f' }, priceLabel, price));
      body.appendChild(info);
      var more = [
        h('label', { class: 'f' }, h('span', { text: 'Datum nákupu' }), date),
        h('label', { class: 'f' }, h('span', { text: 'Dodavatel (nepovinné)' }), supplier),
        h('label', { class: 'f' }, h('span', { text: 'Poznámka (nepovinné)' }), note)
      ];
      if (quick) body.appendChild(h('details', { class: 'actual' }, h('summary', { text: 'Další možnosti (datum, dodavatel, poznámka)' }), more));
      else more.forEach(function (x) { body.appendChild(x); });
      body.appendChild(err); body.appendChild(btn);
      upd();
      setTimeout(function () { qty.focus(); }, 50);
    });
  }

  function openIssue(it) {
    var unit = unitOf(it);
    var choices = Core.unitsOf(it, unit);
    var mode = unit;
    openModal('Vydat – ' + itemTitle(it), function (body, m) {
      var qty = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Množství' });
      var info = h('div', { class: 'muted small' });
      var err = h('div', {});
      var seg = h('div', { class: 'row', style: 'margin-bottom:6px' });
      var label = h('span', {});
      var picker = allocPicker(stockLocs(it), function () { return unit; });
      var upd = function () {
        label.textContent = 'Množství (' + mode + ')';
        var tt = Core.totals(it);
        var avail = 'Skladem: ' + stockText(it) + (it.cat === 'vlna' && tt.g !== null ? ' (= ' + Core.fmt(tt.g, 1) + ' g)' : '');
        var q = Core.toStockQty(it, unit, qty.value, mode);
        info.textContent = avail + (q.qty ? ' · odečte se ' + Core.fmt(q.qty, 3) + ' ' + unit : '');
        picker.setNeed(q.qty || 0);
        Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) { b.className = 'chip' + (b.getAttribute('data-m') === mode ? ' on' : ''); });
      };
      choices.forEach(function (mm) {
        seg.appendChild(h('button', { type: 'button', class: 'chip', 'data-m': mm, text: unitLabel(it, unit, mm), onclick: function () { mode = mm; upd(); } }));
      });
      qty.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Vydat', onclick: function () {
        var q = Core.toStockQty(it, unit, qty.value, mode);
        if (q.error) { showErr(err, q.error); return; }
        if (q.qty - it.stav > EPS) { showErr(err, 'Skladem je jen ' + stockText(it) + '.'); return; }
        if (picker.short() > EPS) { showErr(err, 'Skladem je jen ' + stockText(it) + '.'); return; }
        var factor = q.qty > 0 ? Core.parseNumber(qty.value) / q.qty : 1;
        var parts = picker.parts().map(function (x) { return { loc: x.loc, qty: mode === unit ? Core.fmt(x.q, 6) : Core.fmt(Core.round6(x.q * factor), 6) }; });
        if (!parts.length) { showErr(err, 'Vyber umístění, odkud se materiál vydá.'); return; }
        act(btn, err, 'issue', { id: it.id, qty: qty.value, parts: parts, unit: mode }).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Výdej čeká na odeslání.' : 'Vydáno ' + Core.fmt(q.qty, 3) + ' ' + unit + '.' };
          refreshDetail();
        });
      } });
      if (choices.length > 1) body.appendChild(seg);
      body.appendChild(h('label', { class: 'f' }, label, qty));
      body.appendChild(h('div', { class: 'muted small', text: 'Odkud' }));
      body.appendChild(picker.node);
      body.appendChild(info); body.appendChild(err); body.appendChild(btn);
      upd();
      setTimeout(function () { qty.focus(); }, 50);
    });
  }

  function openMove(it) {
    var unit = unitOf(it);
    var choices = Core.unitsOf(it, unit);
    var mode = unit;
    openModal('Přesunout – ' + itemTitle(it), function (body, m) {
      var have = stockLocs(it);
      if (!have.length) { body.appendChild(h('div', { class: 'empty', text: 'Položka není skladem, není co přesouvat.' })); return; }
      var from = h('select', { 'aria-label': 'Z umístění' });
      have.forEach(function (x) { from.appendChild(locOption({ id: x.id, name: x.name }, false, Core.fmt(x.qty, 3) + ' ' + unit)); });
      var to = h('select', { 'aria-label': 'Do umístění' });
      var qty = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Množství k přesunu' });
      var err = h('div', {});
      var seg = h('div', { class: 'row', style: 'margin-bottom:6px' });
      var label = h('span', {});
      var info = h('div', { class: 'muted small' });
      var availIn = function () { var x = have.filter(function (y) { return y.id === from.value; })[0]; return x ? x.qty : 0; };
      var upd = function () {
        label.textContent = 'Množství (' + mode + ')';
        var a = availIn();
        var txt = 'V tomto umístění je ' + Core.fmt(a, 3) + ' ' + unit;
        if (mode !== unit) {
          var one = Core.toStockQty(it, unit, 1, mode);
          if (!one.error && one.qty > 0) txt += ' (= ' + Core.fmt(a / one.qty, 1) + ' ' + mode + ')';
        }
        var q = Core.toStockQty(it, unit, qty.value, mode);
        info.textContent = txt + (q.qty && mode !== unit ? ' · přesune se ' + Core.fmt(q.qty, 3) + ' ' + unit : '');
        Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) { b.className = 'chip' + (b.getAttribute('data-m') === mode ? ' on' : ''); });
      };
      var fillTo = function () {
        clear(to);
        locations().filter(function (l) { return l.id !== from.value; }).forEach(function (l) { to.appendChild(locOption(l, false)); });
        upd();
      };
      from.addEventListener('change', fillTo);
      choices.forEach(function (mm) {
        seg.appendChild(h('button', { type: 'button', class: 'chip', 'data-m': mm, text: unitLabel(it, unit, mm), onclick: function () { mode = mm; upd(); } }));
      });
      qty.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Přesunout', onclick: function () {
        var q = Core.toStockQty(it, unit, qty.value, mode);
        if (q.error) { showErr(err, q.error); return; }
        var avail = have.filter(function (x) { return x.id === from.value; })[0];
        if (!avail || q.qty - avail.qty > EPS) { showErr(err, 'V umístění „' + locName(from.value) + '“ je jen ' + Core.fmt(avail ? avail.qty : 0, 3) + ' ' + unit + '.'); return; }
        if (!to.value) { showErr(err, 'Vyber cílové umístění.'); return; }
        act(btn, err, 'move', { id: it.id, from: from.value, to: to.value, qty: qty.value, unit: mode }).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Přesun čeká na odeslání.' : 'Přesunuto ' + Core.fmt(q.qty, 3) + ' ' + unit + ' do „' + locName(to.value) + '“.' };
          refreshDetail();
        });
      } });
      if (choices.length > 1) body.appendChild(seg);
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Z umístění' }), from));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Do umístění' }), to));
      body.appendChild(h('label', { class: 'f' }, label, qty));
      body.appendChild(info); body.appendChild(err); body.appendChild(btn);
      fillTo();
      setTimeout(function () { qty.focus(); }, 50);
    });
  }

  function openSetStock(it) {
    openModal('Oprava stavu – ' + itemTitle(it), function (body, m) {
      var have = stockLocs(it);
      var opts = locations().map(function (l) { return { id: l.id, name: l.name }; });
      if (have.some(function (x) { return x.id === ''; })) opts.push({ id: '', name: Core.UNSORTED_NAME });
      var start = have.length === 1 ? have[0].id : mainLoc();
      var lsel = h('select', { 'aria-label': 'Umístění' });
      opts.forEach(function (l) { lsel.appendChild(locOption(l, l.id === start)); });
      var curIn = function (id) { var x = have.filter(function (y) { return y.id === id; })[0]; return x ? x.qty : 0; };
      var cnt = h('input', { type: 'text', inputmode: 'decimal', value: Core.fmt(curIn(start), 3), 'aria-label': 'Skutečný stav' });
      var err = h('div', {});
      var lab = h('span', {});
      var upd = function () { lab.textContent = 'Skutečný stav v tomto umístění (' + unitOf(it) + ')'; };
      lsel.addEventListener('change', function () { cnt.value = Core.fmt(curIn(lsel.value), 3); upd(); });
      var btn = h('button', { class: 'btn primary block', text: 'Nastavit stav', onclick: function () {
        var n = Core.parseNumber(cnt.value);
        if (isNaN(n) || n < 0) { showErr(err, 'Stav musí být číslo od 0.'); return; }
        act(btn, err, 'setStock', { id: it.id, loc: lsel.value, count: cnt.value }).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Oprava čeká na odeslání.' : 'Stav v umístění „' + locName(lsel.value) + '“ nastaven na ' + Core.fmt(n, 3) + ' ' + unitOf(it) + '.' };
          refreshDetail();
        });
      } });
      body.appendChild(h('p', { class: 'muted small', text: 'Inventura: nastaví přesný stav v jednom umístění. Rozdíl se zapíše do historie jako oprava stavu.' }));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Umístění' }), lsel));
      body.appendChild(h('label', { class: 'f' }, lab, cnt));
      upd();
      body.appendChild(err); body.appendChild(btn);
      setTimeout(function () { cnt.focus(); cnt.select(); }, 50);
    });
  }

  function askDelete(it) {
    var hasStock = it.stav > EPS;
    var opts = hasStock
      ? [{ label: 'Smazat úplně', value: 'delete', cls: 'danger' }, { label: 'Jen vyskladnit celou zásobu', value: 'issueAll' }, { label: 'Zrušit', value: null }]
      : [{ label: 'Smazat', value: 'delete', cls: 'danger' }, { label: 'Zrušit', value: null }];
    choose(hasStock ? 'Smazat položku?' : 'Opravdu smazat položku?',
      hasStock ? itemTitle(it) + ' – na skladě je ještě ' + stockText(it) + '. Smazat položku úplně, nebo jen vyskladnit celou zásobu (položka zůstane se stavem 0)?'
        : itemTitle(it) + ' – položka se odstraní ze skladu (historie ve Sheetu zůstane).', opts).then(function (mode) {
      if (!mode) return;
      mutate('itemDelete', { id: it.id, mode: mode }).then(function (r) {
        if (!r) return;
        if (mode === 'delete') { if (S.detail && S.detail.modal) S.detail.modal.close(); toast(r.queued ? 'Smazání čeká na odeslání.' : 'Položka smazána.'); }
        else { S.flash = { id: it.id, text: r.queued ? 'Vyskladnění čeká na odeslání.' : 'Celá zásoba vyskladněna.' }; refreshDetail(); }
      }).catch(function (e) { toast(e.message || 'Akci se nepodařilo provést.', 'err'); });
    });
  }

  // ====================== čtečka kódů ======================

  // vrací Promise s naskenovaným kódem, nebo null (zrušeno / chyba, ta se ukáže jako hláška)
  function scanCode(title) {
    return Scanner.scan({ title: title }).then(function (r) {
      if (r.error) { toast(r.error, 'err'); return null; }
      return r.code || null;
    });
  }

  function offerCreateWithEan(code) {
    choose('EAN není ve skladu', 'Kód ' + code + ' ve skladu není. Založit novou položku s tímto EAN?', [
      { label: 'Založit novou položku', value: 'new', cls: 'primary' }, { label: 'Zrušit', value: null }
    ]).then(function (v) { if (v === 'new') openCreate({ ean: code }); });
  }

  // mode: 'find' (otevře detail), 'receive' (naskladnění), 'issue' (výdej)
  function scanFor(mode) {
    var title = mode === 'receive' ? 'Naskenuj kód pro naskladnění' : (mode === 'issue' ? 'Naskenuj kód pro výdej' : 'Naskenuj kód položky');
    scanCode(title).then(function (code) {
      if (!code) return;
      var it = Core.findByEan(S.data.items, code);
      if (!it) {
        if (mode === 'issue') { toast('Položka s EAN ' + code + ' není ve skladu, nelze vydat.', 'err'); return; }
        offerCreateWithEan(code);
        return;
      }
      if (mode === 'receive') openReceive(it);
      else if (mode === 'issue') openIssue(it);
      else openDetail(it.id);
    });
  }

  // pole EAN s tlačítkem skeneru
  function eanLabel(text, input, excludeId) {
    var btn = h('button', { type: 'button', class: 'btn small', 'aria-label': 'Skenovat EAN', text: '📷', onclick: function () {
      scanCode('Naskenuj EAN položky').then(function (code) {
        if (!code) return;
        input.value = code;
        var ex = Core.findByEan(S.data.items, code);
        if (ex && ex.id !== excludeId) toast('Tento EAN už má položka ' + itemTitle(ex) + '.', 'err');
      });
    } });
    return h('label', { class: 'f' }, h('span', { text: text }), h('div', { class: 'row lineq' }, input, btn));
  }

  // ====================== produkty ======================

  function prodById(id) { return S.data.products.filter(function (p) { return p.id === id; })[0] || null; }

  function itemsMap() { var m = {}; S.data.items.forEach(function (it) { m[it.id] = it; }); return m; }
  function unitsMap() { var m = {}; S.data.categories.forEach(function (c) { m[c.key] = c.unit; }); return m; }
  function batchesMap() {
    var m = {};
    S.data.batches.forEach(function (b) { (m[b.item] = m[b.item] || []).push(b); });
    return m;
  }

  function reservePct() { var r = S.data.settings.reserve; return r === undefined ? Core.DEFAULT_RESERVE : r; }

  function costOfProduct(p) {
    return Core.productCost(p, itemsMap(), batchesMap(), unitsMap(), S.data.settings.rate || 0, reservePct());
  }

  // řádek složení produktu: typ (kategorie) před názvem, např. „Oči · černá · kulaté“
  function lineLabel(l) {
    var it = byId(l.item);
    if (!it) return '(smazaná položka ' + l.item + ')';
    var c = catOf(it.cat);
    var type = c ? c.name : it.cat;
    var title = itemTitle(it);
    return title === type ? title : type + ' \u00b7 ' + title;
  }

  function qtyText(l) { return Core.fmt(l.qty, 3) + ' ' + l.unit; }

  function unitChoices(it) {
    var c = catOf(it.cat);
    if (!c) return ['ks'];
    return Core.unitsOf(it, c.unit);
  }

  function firstPhotoThumb(p) {
    return p.fotky && p.fotky.length ? h('img', { class: 'thumb', src: thumbUrl(p.fotky[0], 160), alt: '', loading: 'lazy' }) : h('div', { class: 'thumb', text: '🎁' });
  }

  function renderProducts() {
    var view = $('view');
    clear(view);
    var q = h('input', { type: 'search', placeholder: '🔍 Hledat produkt', value: S.pq, 'aria-label': 'Hledat produkt', oninput: function () { S.pq = q.value; drawProducts(); } });
    view.appendChild(q);
    view.appendChild(h('div', { id: 'plist' }));
    view.appendChild(h('button', { class: 'fab', 'aria-label': 'Nový produkt', title: 'Nový produkt', text: '＋', onclick: function () { openProductEditor(null); } }));
    drawProducts();
  }

  // název položky v pruhu o chybějícím materiálu: typ (kategorie) + textová pole, bez pole „Kde je uloženo“
  function shortageTitle(it) {
    var c = catOf(it.cat);
    var parts = [c ? c.name : it.cat];
    // číselná pole se přidají (Velikost, Šířka…), kromě přepočtových (hmotnost klubka, návin)
    var conv = {};
    Core.altsOf(it).forEach(function (a) { conv[a.field] = true; });
    fieldsOf(it.cat).forEach(function (f) {
      var v = it.vals[f.key];
      if (v === '' || v === undefined || v === null) return;
      if (Core.fold(f.name) === 'kde je ulozeno') return;
      if (f.type === 'cislo') {
        if (conv[f.key]) return;
        parts.push(Core.fmt(v, 3) + (f.unit ? ' ' + f.unit : ''));
        return;
      }
      parts.push(v);
    });
    return parts.join(' \u00b7 ');
  }

  // chybějící materiál na další kus; jen když nejde vyrobit ani jeden (jinak null). full = podrobně pro detail produktu.
  // Každý řádek je proklik na chybějící položku.
  function shortageNode(p, full) {
    var im = itemsMap();
    var sh = Core.shortage(p, im, unitsMap(), reservePct());
    if (!sh.length) return null;
    var row = function (x, text) {
      var open = function (e) { e.stopPropagation(); openDetail(x.item); };
      return h('div', { class: 'short-row', role: 'button', tabindex: '0', 'data-item': x.item, text: text, onclick: open, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } } });
    };
    var one = function (x) { return shortageTitle(im[x.item]); };
    if (full) {
      return h('div', { class: 'short', 'data-shortage': '1' },
        h('b', { text: 'Na další kus chybí:' }),
        sh.map(function (x) {
          return row(x, one(x) + ' \u2013 mám ' + Core.fmt(x.have, 2) + ', potřebuji ' + Core.fmt(x.need, 2) + ' ' + x.unit + ' (chybí ' + Core.fmt(x.missing, 2) + ')');
        }));
    }
    var shown = sh.slice(0, 2);
    return h('div', { class: 'short', 'data-shortage': '1' },
      shown.map(function (x) { return row(x, 'Chybí ' + one(x) + ': mám ' + Core.fmt(x.have, 2) + ' z ' + Core.fmt(x.need, 2) + ' ' + x.unit); }),
      sh.length > shown.length ? h('div', { text: '+ dalších položek: ' + (sh.length - shown.length) }) : null);
  }

  function drawProducts() {
    var box = $('plist');
    if (!box) return;
    clear(box);
    var words = Core.fold(S.pq).split(' ').filter(Boolean);
    var list = S.data.products.filter(function (p) {
      var hay = Core.fold([p.id, p.name, p.note].join(' '));
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    }).sort(function (a, b) { return a.name.localeCompare(b.name, 'cs', { numeric: true }); });
    if (!list.length) {
      box.appendChild(h('div', { class: 'empty', text: S.data.products.length ? 'Nic nenalezeno.' : 'Zatím žádné produkty. Přidej první tlačítkem ＋.' }));
      return;
    }
    var im = itemsMap(), um = unitsMap();
    list.forEach(function (p) {
      var c = costOfProduct(p);
      var can = Core.producible(p, im, um, reservePct());
      box.appendChild(h('div', { class: 'card item', 'data-id': p.id, onclick: function () { openProduct(p.id); } },
        firstPhotoThumb(p),
        h('div', { class: 'grow' },
          h('div', { class: 'title', text: p.name }),
          manualBadge(p) || h('span', {}),
          h('div', { class: 'sub', text: 'Náklady ' + money(c.total) + (c.complete ? '' : ' (neúplné)') }),
          can === 0 ? shortageNode(p, false) : null),
        p.lines.length
          ? h('div', { class: 'qty' }, h('b', { text: String(can) }), h('div', { class: 'sub', text: 'lze vyrobit' }))
          : h('div', { class: 'qty' }, h('div', { class: 'sub', text: 'bez materiálu' }))));
    });
  }

  function costTable(p) {
    var c = costOfProduct(p);
    var rows = c.lines.map(function (l) {
      var res = l.factor > 1 ? ' (+' + Core.fmt(reservePct(), 2) + ' % rezerva)' : '';
      return h('tr', {}, h('td', { text: lineLabel(l) + ' – ' + qtyText(l) + res }), h('td', { text: l.cost === null ? 'bez ceny' : money(l.cost) }));
    });
    rows.push(h('tr', {}, h('td', { text: 'Materiál' }), h('td', { text: money(c.material) })));
    rows.push(h('tr', {}, h('td', { text: 'Práce (' + Core.fmt(p.hours, 2) + ' h × ' + Core.fmt(c.rate, 2) + ' Kč)' }), h('td', { text: money(c.labor) })));
    rows.push(h('tr', { class: 'sum' }, h('td', { text: 'Náklady celkem' }), h('td', { text: money(c.total) })));
    return { node: h('table', { class: 'kv' }, rows), cost: c };
  }

  function openProduct(id) {
    if (S.pdetail && S.pdetail.modal && modalStack.indexOf(S.pdetail.modal) >= 0) S.pdetail.modal.close();
    var p = prodById(id);
    if (!p) return;
    S.flash = null;
    var modal = openModal(p.name, function (body) {
      S.pdetail = { id: id, body: body, modal: null };
      fillProduct(body, id);
    }, { onClose: function () { if (S.pdetail && S.pdetail.id === id) S.pdetail = null; } });
    if (S.pdetail) S.pdetail.modal = modal;
  }

  function refreshProductDetail() {
    if (S.pdetail && S.pdetail.body.isConnected) {
      if (!prodById(S.pdetail.id)) { if (S.pdetail.modal) S.pdetail.modal.close(); return; }
      fillProduct(S.pdetail.body, S.pdetail.id);
    }
  }

  function fillProduct(body, id) {
    var p = prodById(id);
    if (!p) return;
    clear(body);
    if (S.flash && S.flash.id === id) {
      body.appendChild(h('div', { class: 'banner' }, S.flash.text, ' ', h('button', { class: 'btn small', style: 'margin-left:8px', text: 'Vrátit zpět', onclick: function () { undoProductIssue(p); } })));
    }
    if (p.fotky.length) {
      body.appendChild(h('div', { class: 'photos' }, p.fotky.map(function (f) {
        return h('img', { class: 'thumb big', src: thumbUrl(f, 400), alt: 'Fotka', onclick: function () { openZoom(f); } });
      })));
    }
    if (p.note) body.appendChild(h('p', { text: p.note }));
    var mans = manualsOf(p);
    var msec = manualsSection(p);
    if (mans.length) {
      var total = mans.reduce(function (s, m) { return s + (Number(m.size) || 0); }, 0);
      body.appendChild(h('div', { class: 'manual-banner' },
        h('div', { class: 'grow' }, h('b', { text: 'Tento produkt má návod' }), h('div', { class: 'small', text: mans.length + ' PDF · celkem ' + Core.fmtBytes(total) })),
        mans.length === 1
          ? h('a', { class: 'btn small', href: manualViewUrl(mans[0].file), target: '_blank', rel: 'noopener', text: 'Otevřít' })
          : h('button', { class: 'btn small', type: 'button', text: 'Zobrazit', onclick: function () { msec.scrollIntoView({ block: 'center' }); } })));
    }
    var ct = costTable(p);
    body.appendChild(h('h3', { text: 'Složení a náklady' }));
    body.appendChild(ct.node);
    if (!ct.cost.complete) body.appendChild(h('div', { class: 'banner err', text: 'Některé položky nemají cenu, součet je neúplný.' }));
    if (p.lines.length) {
      var can = Core.producible(p, itemsMap(), unitsMap(), reservePct());
      body.appendChild(h('p', { class: 'muted', text: 'Ze současného skladu lze vyrobit: ' + can + ' ks' + (reservePct() > 0 ? ' (u vlny a výplně počítáno s rezervou ' + Core.fmt(reservePct(), 2) + ' %)' : '') }));
      var shDetail = can === 0 ? shortageNode(p, true) : null;
      if (shDetail) body.appendChild(shDetail);
    } else {
      body.appendChild(h('p', { class: 'muted', text: 'Produkt nemá žádný materiál (slouží jen jako úložiště návodu), proto se nevyskladňuje.' }));
    }
    body.appendChild(msec);
    if (p.lines.length) body.appendChild(h('div', { class: 'row', style: 'margin:12px 0' },
      h('button', { class: 'btn primary grow', text: '− Vyskladnit', onclick: function () { openProductIssue(p); } })));
    body.appendChild(h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'btn small', text: '✎ Upravit', onclick: function () { openProductEditor(p); } }),
      h('button', { class: 'btn small', text: 'Klonovat', onclick: function () { openProductEditor(p, true); } }),
      p.lines.length ? h('button', { class: 'btn small', text: 'Vrátit poslední výdej', onclick: function () { undoProductIssue(p); } }) : null,
      h('button', { class: 'btn small', text: 'Historie', onclick: function () { openProductHistory(p); } }),
      h('button', { class: 'btn small danger', text: 'Smazat', onclick: function () { askDeleteProduct(p); } })));
  }


  function manualsSection(p) {
    var box = h('div', { class: 'card manuals' });
    box.appendChild(h('div', { class: 'row' }, h('b', { class: 'grow', text: 'Návody (PDF)' }), h('span', { class: 'muted small', text: 'limit ' + Math.round(Core.MAX_MANUAL_BYTES / 1048576) + ' MB / soubor' })));
    var mans = manualsOf(p);
    if (!mans.length) box.appendChild(h('div', { class: 'muted small', style: 'padding:6px 0', text: 'Zatím žádný návod.' }));
    mans.forEach(function (m) {
      box.appendChild(h('div', { class: 'row mrow' },
        h('div', { class: 'grow' }, h('div', { class: 'mname', text: m.name }), h('div', { class: 'muted small', text: Core.fmtBytes(m.size) + (m.added ? ' · přidáno ' + fmtTime(m.added).split(' ')[0] : '') })),
        h('a', { class: 'btn small', href: manualViewUrl(m.file), target: '_blank', rel: 'noopener', 'aria-label': 'Otevřít ' + m.name, text: 'Otevřít' }),
        h('a', { class: 'btn small', href: manualDownloadUrl(m.file), target: '_blank', rel: 'noopener', 'aria-label': 'Stáhnout ' + m.name, text: 'Stáhnout' }),
        h('button', { class: 'btn small danger', type: 'button', 'aria-label': 'Smazat ' + m.name, text: 'Smazat', onclick: function () { askDeleteManual(p, m); } })));
    });
    box.appendChild(h('button', { class: 'btn primary block', type: 'button', style: 'margin-top:8px', text: '＋ Přidat PDF', onclick: function () { openAddManual(p); } }));
    return box;
  }

  function askDeleteManual(p, m) {
    choose('Smazat návod?', m.name + ' – soubor se odstraní z produktu i z Disku.', [
      { label: 'Smazat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
      if (!a) return;
      directCall('manualDelete', { id: p.id, manual: m.id }).then(function () { toast('Návod smazán.'); })
        .catch(function (e) { toast(e.net ? 'Bez připojení – návod nejde smazat.' : (e.message || 'Smazání se nezdařilo.'), 'err'); });
    });
  }

  function openAddManual(p) {
    openModal('Přidat návod – ' + p.name, function (body, m) {
      var file = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true, 'aria-label': 'PDF soubor' });
      var chosen = null;
      var info = h('div', {});
      var err = h('div', {});
      var bar = h('div', { class: 'progress', hidden: true }, h('div', { class: 'progress-in' }));
      var go = h('button', { class: 'btn primary block', type: 'button', text: 'Nahrát', disabled: true, onclick: function () {
        if (!chosen) return;
        var label = go.textContent;
        go.disabled = true; go.textContent = 'Nahrávám…'; bar.hidden = false; showErr(err, '');
        readAsDataUrl(chosen).then(function (data) {
          return directCall('manualAdd', { id: p.id, name: Core.manualFileName(chosen.name), data: data });
        }).then(function () {
          m.close();
          toast('Návod přidán.');
        }).catch(function (e) {
          go.disabled = false; go.textContent = label; bar.hidden = true;
          showErr(err, e.net ? 'Bez připojení – PDF se nepodařilo nahrát. Zkus to znovu.' : (e.message || 'Nahrání se nezdařilo.'));
        });
      } });
      var pick = h('button', { class: 'btn block', type: 'button', text: 'Vybrat PDF', onclick: function () { file.click(); } });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        file.value = '';
        clear(info); showErr(err, '');
        chosen = null; go.disabled = true;
        if (!f) return;
        var v = Core.validateManualFile(f.name, f.size, f.type);
        info.appendChild(h('div', { class: 'filebox' + (v.error ? ' bad' : '') },
          h('div', { class: 'grow' }, h('div', { class: 'mname', text: f.name }), h('div', { class: 'muted small', text: Core.fmtBytes(f.size) }))));
        if (v.error) { showErr(err, v.error); pick.textContent = 'Vybrat jiný soubor'; return; }
        chosen = f; go.disabled = false; pick.textContent = 'Vybrat jiný soubor';
      });
      body.appendChild(h('p', { class: 'muted small', text: 'Jeden produkt může mít víc PDF. Soubor se uloží na Disk beze změny, největší povolená velikost je ' + Math.round(Core.MAX_MANUAL_BYTES / 1048576) + ' MB. Kdo má odkaz, soubor uvidí (stejně jako fotky).' }));
      body.appendChild(file); body.appendChild(pick); body.appendChild(info); body.appendChild(err); body.appendChild(bar); body.appendChild(go);
    });
  }

  function readAsDataUrl(f) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('Soubor se nepodařilo přečíst.')); };
      r.readAsDataURL(f);
    });
  }

  function undoProductIssue(p) {
    choose('Vrátit poslední výdej produktu?', 'Vrátí se poslední nevrácené vyskladnění produktu „' + p.name + '“ a všechny jeho položky se vrátí na sklad.', [
      { label: 'Vrátit', value: 'y', cls: 'primary' }, { label: 'Zrušit', value: null }]).then(function (a) {
      if (!a) return;
      mutate('productUndo', { id: p.id }).then(function (r) {
        if (r && !r.queued) { S.flash = { id: p.id, text: 'Výdej vrácen.' }; refreshProductDetail(); }
      }).catch(function (e) { toast(e.message || 'Vrácení se nezdařilo.', 'err'); });
    });
  }

  function askDeleteProduct(p) {
    choose('Opravdu smazat produkt?', p.name + ' – produkt se odstraní. Položky skladu se nemění a historie výdejů ve Sheetu zůstane.', [
      { label: 'Smazat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
      if (!a) return;
      mutate('productDelete', { id: p.id }).then(function (r) {
        if (S.pdetail && S.pdetail.modal) S.pdetail.modal.close();
        toast(r && r.queued ? 'Smazání čeká na odeslání.' : 'Produkt smazán.');
      }).catch(function (e) { toast(e.message || 'Smazání se nezdařilo.', 'err'); });
    });
  }

  function openProductHistory(p) {
    openModal('Historie – ' + p.name, function (body) {
      var box = h('div', {}, h('div', { class: 'empty', text: 'Načítám…' }));
      body.appendChild(box);
      readCall('productHistory', { id: p.id }).then(function (r) {
        clear(box);
        box.appendChild(h('h3', { text: 'Vyskladnění' }));
        if (!r.issues.length) box.appendChild(h('div', { class: 'muted', text: 'Zatím nic nevyskladněno.' }));
        r.issues.forEach(function (x) {
          box.appendChild(h('div', { class: 'row small', style: 'padding:6px 0;border-bottom:1px solid var(--line)' },
            h('div', { class: 'grow' }, h('b', { text: x.pieces + ' ks' }), x.status ? ' (' + x.status + ')' : '',
              h('div', { class: 'muted', text: fmtTime(x.time) + ' · ' + x.id })),
            h('div', { style: 'text-align:right' },
              h('div', { text: 'náklady ' + money(x.cost) + '/ks' }),
              h('div', { class: 'muted', text: x.price === '' ? 'bez prodejní ceny' : 'prodáno ' + money(x.price) + '/ks' }))));
        });
        box.appendChild(h('h3', { text: 'Verze' }));
        r.versions.forEach(function (v) {
          var lines = v.data && v.data.lines ? v.data.lines.map(function (l) { return lineLabel(l) + ' ' + qtyText(l); }).join(', ') : '';
          box.appendChild(h('div', { class: 'small', style: 'padding:6px 0;border-bottom:1px solid var(--line)' },
            h('div', {}, h('b', { text: 'Verze ' + v.version }), ' · ' + v.change),
            h('div', { class: 'muted', text: fmtTime(v.time) + (v.data ? ' · ' + v.data.name + (v.data.hours ? ' · ' + Core.fmt(v.data.hours, 2) + ' h' : '') : '') }),
            lines ? h('div', { class: 'muted', text: lines }) : null));
        });
      }).catch(function (e) { clear(box); box.appendChild(h('div', { class: 'empty', text: e.message || 'Nelze načíst.' })); });
    });
  }

  function openProductIssue(p) {
    openModal('Vyskladnit – ' + p.name, function (body, m) {
      var pieces = h('input', { type: 'text', inputmode: 'numeric', value: '1', 'aria-label': 'Počet kusů' });
      var price = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'nepovinné', 'aria-label': 'Prodejní cena' });
      var info = h('div', { class: 'muted small' });
      var miss = h('div', {});
      var err = h('div', {});
      var edited = {};      // itemId -> text zadaný uživatelem (jen upravené řádky)
      var inputs = {};      // itemId -> input
      var rowsBox = h('div', {});
      var c0 = Core.productCost(p, itemsMap(), batchesMap(), unitsMap(), S.data.settings.rate || 0, 0);
      var unitPriceOf = {};
      c0.lines.forEach(function (l) { unitPriceOf[l.item] = l.unitPrice; });

      var pickers = {}, prow = {};
      var pbox = h('div', { class: 'card' }, h('b', { text: 'Odkud vzít materiál' }));
      p.lines.forEach(function (l) {
        var it0 = byId(l.item);
        if (!it0 || pickers[l.item]) return;
        var pk = allocPicker(stockLocs(it0), function () { return unitOf(it0); }, true);
        pickers[l.item] = pk;
        prow[l.item] = h('div', { class: 'pickrow' }, h('div', { class: 'small', text: lineLabel(l) }), pk.node);
        pbox.appendChild(prow[l.item]);
      });

      var actualMap = function () { var a = {}; Object.keys(edited).forEach(function (k) { a[k] = edited[k]; }); return a; };

      var upd = function () {
        clear(miss);
        var v = Core.validatePieces(pieces.value);
        if (v.error) { info.textContent = ''; return; }
        var n = Core.productNeeds(p, itemsMap(), unitsMap(), v.pieces, actualMap());
        // předvyplnit neupravené řádky podle počtu kusů
        n.needs.forEach(function (x) {
          var inp = inputs[x.item];
          if (inp && edited[x.item] === undefined) inp.value = Core.fmt(x.planned, 3);
        });
        Object.keys(pickers).forEach(function (id) {
          var nd = n.needs.filter(function (x) { return x.item === id; })[0];
          prow[id].hidden = !nd || nd.need <= EPS;
          pickers[id].setNeed(nd ? nd.need : 0);
        });
        var mat = 0, known = true;
        n.needs.forEach(function (x) {
          var up = unitPriceOf[x.item];
          if (up === null || up === undefined) { if (x.need > 0) known = false; return; }
          mat += x.need * up;
        });
        mat = Core.round2(mat);
        var labor = Core.round2(c0.labor * v.pieces);
        var sp = Core.validateSalePrice(price.value);
        var txt = 'Materiál (bez rezervy): ' + (known ? money(mat) : money(mat) + ' + část bez ceny');
        if (!sp.error && sp.price !== null && sp.price !== undefined && sp.price !== '' && known) {
          txt += ' · zisk z prodeje: ' + money(Core.round2(Number(sp.price) * v.pieces - mat));
        }
        info.textContent = txt + (labor ? ' · práce (jen v nákladech výrobku): ' + money(labor) : '');
        if (n.invalid.length) {
          miss.appendChild(h('div', { class: 'banner err' }, 'Neplatná skutečná spotřeba u: ' + n.invalid.map(function (id) { var it = byId(id); return it ? itemTitle(it) : id; }).join(', ')));
        }
        if (n.missing.length) {
          miss.appendChild(h('div', { class: 'banner err' }, 'Na skladě nestačí: ' + n.missing.map(function (x) {
            var it = byId(x.item);
            return (it ? itemTitle(it) : x.item) + ' (chybí ' + Core.fmt(x.missing, 3) + ' ' + (it ? unitOf(it) : '') + ')';
          }).join('; ')));
        }
      };

      p.lines.forEach(function (l) {
        var it = byId(l.item);
        var inp = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Skutečná spotřeba: ' + lineLabel(l) });
        inp.addEventListener('input', function () { edited[l.item] = inp.value; upd(); });
        inputs[l.item] = inp;
        rowsBox.appendChild(h('label', { class: 'f' }, h('span', { text: lineLabel(l) + ' (' + l.unit + ')' }), inp));
      });
      var details = h('details', { class: 'actual' }, h('summary', { text: 'Upravit skutečnou spotřebu' }),
        h('div', { class: 'muted small', text: 'Předvyplněno podle složení × počet kusů. Přepiš, pokud se spotřebovalo jiné množství (0 = nespotřebuje se). Náklady se počítají z reálných dávek.' }),
        rowsBox);

      pieces.addEventListener('input', upd);
      price.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Vyskladnit', onclick: function () {
        var v = Core.validatePieces(pieces.value);
        if (v.error) { showErr(err, v.error); return; }
        var sp = Core.validateSalePrice(price.value);
        if (sp.error) { showErr(err, sp.error); return; }
        var n = Core.productNeeds(p, itemsMap(), unitsMap(), v.pieces, actualMap());
        if (n.invalid.length) { showErr(err, 'Skutečná spotřeba musí být číslo 0 nebo větší (v jednotce řádku).'); return; }
        if (n.missing.length) { showErr(err, 'Na skladě nestačí, vyskladnění nejde provést.'); return; }
        var fields = { id: p.id, pieces: pieces.value, price: price.value };
        if (Object.keys(edited).length) fields.actual = actualMap();
        fields.alloc = {};
        for (var k = 0; k < n.needs.length; k++) {
          var nd = n.needs[k];
          if (nd.need <= EPS) continue;
          var pk = pickers[nd.item];
          if (!pk || pk.short() > EPS || !pk.parts().length) { showErr(err, 'Vyber umístění u každého materiálu, odkud se vydá.'); return; }
          fields.alloc[nd.item] = pk.parts();
        }
        act(btn, err, 'productIssue', fields).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: p.id, text: r.queued ? 'Výdej čeká na odeslání.' : 'Vyskladněno ' + v.pieces + ' ks produktu.' };
          refreshProductDetail();
        });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Počet kusů' }), pieces));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Prodejní cena za 1 kus (Kč, s DPH) – nepovinné' }), price));
      if (p.lines.length) { body.appendChild(pbox); body.appendChild(details); }
      body.appendChild(info); body.appendChild(miss); body.appendChild(err); body.appendChild(btn);
      upd();
      setTimeout(function () { pieces.focus(); pieces.select(); }, 50);
    });
  }

  // výběr fotek (až 5): current = ID souborů na Drive
  function multiPhoto(current) {
    var MAX = 5;
    var keep = (current || []).slice();
    var removed = [];
    var added = [];
    var prev = h('div', { class: 'photos' });
    var file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Fotka' });
    var total = function () { return keep.length + added.length; };
    var show = function () {
      clear(prev);
      keep.forEach(function (id) {
        prev.appendChild(h('div', { class: 'ph' }, h('img', { class: 'thumb big', src: thumbUrl(id, 300), alt: '' }),
          h('button', { type: 'button', class: 'x', 'aria-label': 'Odebrat fotku', text: '✕', onclick: function () { keep = keep.filter(function (x) { return x !== id; }); removed.push(id); show(); } })));
      });
      added.forEach(function (d, i) {
        prev.appendChild(h('div', { class: 'ph' }, h('img', { class: 'thumb big', src: d, alt: '' }),
          h('button', { type: 'button', class: 'x', 'aria-label': 'Odebrat fotku', text: '✕', onclick: function () { added.splice(i, 1); show(); } })));
      });
      if (!total()) prev.appendChild(h('div', { class: 'muted small', text: 'Bez fotek' }));
    };
    var cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-label': 'Vyfotit' });
    [file, cam].forEach(function (inp) {
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        if (total() >= MAX) { toast('Nejvýš ' + MAX + ' fotek.', 'err'); return; }
        resizeImage(f).then(function (d) { added.push(d); show(); }).catch(function (e) { toast(e.message || 'Fotku se nepodařilo zpracovat.', 'err'); });
      });
    });
    show();
    return {
      node: h('div', { class: 'f' }, h('div', { class: 'muted small', text: 'Fotky (max. 5, každá zmenšená na 1000 px)' }), prev,
        h('div', { class: 'row', style: 'margin-top:6px' },
          h('button', { type: 'button', class: 'btn small', text: '📷 Vyfotit', onclick: function () { cam.click(); } }),
          h('button', { type: 'button', class: 'btn small', text: '🖼 Z galerie', onclick: function () { file.click(); } })), file, cam),
      get: function () { return { photosAdd: added.slice(), photosRemove: removed.slice() }; }
    };
  }

  // editor produktu: product = null (nový), existující (úprava) nebo s clone=true (klon jako nový)
  function openProductEditor(product, clone) {
    var editing = product && !clone;
    var title = editing ? 'Upravit produkt' : (clone ? 'Klon produktu' : 'Nový produkt');
    openModal(title, function (body, m) {
      var name = h('input', { type: 'text', maxlength: String(Core.PRODUCT_NAME_MAX), value: product ? (clone ? product.name + ' (kopie)' : product.name) : '', 'aria-label': 'Název' });
      var note = h('textarea', { rows: '2', maxlength: String(Core.PRODUCT_NOTE_MAX), 'aria-label': 'Poznámka' });
      note.value = product ? product.note : '';
      var hours = h('input', { type: 'text', inputmode: 'decimal', value: product && product.hours ? Core.fmt(product.hours, 3) : '', placeholder: '0', 'aria-label': 'Hodiny' });
      var rate = h('input', { type: 'text', inputmode: 'decimal', value: product && product.rate !== null && product.rate !== undefined ? Core.fmt(product.rate, 2) : '', placeholder: 'výchozí ' + Core.fmt(S.data.settings.rate || 0, 2), 'aria-label': 'Sazba' });
      var lines = product ? product.lines.map(function (l) { return { item: l.item, qty: Core.fmt(l.qty, 6), unit: l.unit }; }) : [];
      var linesBox = h('div', {});
      var costBox = h('div', {});
      var photos = multiPhoto(editing ? product.fotky : []);
      var err = h('div', {});

      function draft() {
        return { name: name.value, note: note.value, hours: hours.value, rate: rate.value, lines: lines.map(function (l) { return { item: l.item, qty: l.qty, unit: l.unit }; }) };
      }

      function drawCost() {
        clear(costBox);
        var d = draft();
        var v = Core.validateProduct(d, itemsMap(), unitsMap());
        if (!v.product.lines.length) return;
        var ct = costTable(v.product);
        costBox.appendChild(h('h3', { text: 'Náklady' }));
        costBox.appendChild(ct.node);
        if (!ct.cost.complete) costBox.appendChild(h('div', { class: 'muted small', text: 'Některé položky nemají cenu, součet je neúplný.' }));
      }

      function drawLines() {
        clear(linesBox);
        if (!lines.length) linesBox.appendChild(h('div', { class: 'muted small', text: 'Zatím žádné položky (materiál je nepovinný, produkt může obsahovat jen návod).' }));
        lines.forEach(function (l, i) {
          var it = byId(l.item);
          var q = h('input', { type: 'text', inputmode: 'decimal', value: l.qty, 'aria-label': 'Množství' });
          q.addEventListener('input', function () { l.qty = q.value; drawCost(); });
          var units = it ? unitChoices(it) : ['ks'];
          var u = h('select', { 'aria-label': 'Jednotka' }, units.map(function (x) { return h('option', { value: x, text: x, selected: x === l.unit }); }));
          u.addEventListener('change', function () { l.unit = u.value; drawCost(); });
          if (units.indexOf(l.unit) < 0) l.unit = units[0];
          linesBox.appendChild(h('div', { class: 'card' },
            h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', { text: it ? itemTitle(it) : '(smazaná položka ' + l.item + ')' }),
              h('div', { class: 'sub muted', text: it ? (catOf(it.cat) ? catOf(it.cat).name : '') + ' · skladem ' + stockText(it) : '' })),
              h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Odebrat řádek', text: '✕', onclick: function () { lines.splice(i, 1); drawLines(); drawCost(); } })),
            h('div', { class: 'row lineq', style: 'margin-top:6px' }, q, u)));
        });
      }

      var addBtn = h('button', { type: 'button', class: 'btn', text: '＋ Přidat položku', onclick: function () {
        pickItem(lines.map(function (l) { return l.item; }), function (it) {
          lines.push({ item: it.id, qty: '', unit: unitChoices(it)[0] });
          drawLines(); drawCost();
        });
      } });
      [name, hours, rate].forEach(function (x) { x.addEventListener('input', drawCost); });

      // PDF návody při zakládání produktu (u existujícího produktu se přidávají v jeho detailu)
      var pdfs = [];
      var pdfBox = h('div', {});
      var pdfFile = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, hidden: true, 'aria-label': 'PDF návody' });
      var drawPdfs = function () {
        clear(pdfBox);
        pdfs.forEach(function (f, i) {
          pdfBox.appendChild(h('div', { class: 'filebox' },
            h('div', { class: 'grow' }, h('div', { class: 'mname', text: f.name }), h('div', { class: 'muted small', text: Core.fmtBytes(f.size) })),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Odebrat PDF', text: '✕', onclick: function () { pdfs.splice(i, 1); drawPdfs(); } })));
        });
      };
      pdfFile.addEventListener('change', function () {
        var fl = Array.prototype.slice.call(pdfFile.files || []);
        pdfFile.value = '';
        var problems = [];
        fl.forEach(function (f) {
          var v = Core.validateManualFile(f.name, f.size, f.type);
          if (v.error) problems.push(f.name + ': ' + v.error);
          else if (pdfs.length >= Core.MAX_PRODUCT_MANUALS) problems.push(f.name + ': Produkt může mít nejvýše ' + Core.MAX_PRODUCT_MANUALS + ' PDF.');
          else pdfs.push(f);
        });
        showErr(err, problems.join(' '));
        drawPdfs();
      });
      var pdfNode = h('div', {},
        h('h3', { text: 'Návody (PDF, nepovinné)' }),
        h('div', { class: 'muted small', text: 'Až ' + Core.MAX_PRODUCT_MANUALS + ' souborů, každý do ' + Math.round(Core.MAX_MANUAL_BYTES / 1048576) + ' MB. Nahrají se hned po vytvoření produktu.' }),
        pdfFile, pdfBox,
        h('button', { type: 'button', class: 'btn', style: 'margin-top:6px', text: '＋ Přidat PDF', onclick: function () { pdfFile.click(); } }));
      var uploadPdfs = function (product, btn) {
        var failed = [];
        btn.disabled = true;
        return pdfs.reduce(function (chain, f, i) {
          return chain.then(function () {
            btn.textContent = 'Nahrávám návod ' + (i + 1) + ' z ' + pdfs.length + '…';
            return readAsDataUrl(f).then(function (data) {
              return directCall('manualAdd', { id: product.id, name: Core.manualFileName(f.name), data: data });
            }).catch(function () { failed.push(f.name); });
          });
        }, Promise.resolve()).then(function () { return failed; });
      };

      var btn = h('button', { class: 'btn primary block', text: editing ? 'Uložit změny' : 'Vytvořit produkt', onclick: function () {
        var d = draft();
        var v = Core.validateProduct(d, itemsMap(), unitsMap());
        if (v.errors.length) { showErr(err, v.errors.join(' ')); return; }
        var dup = Core.findProductDuplicate(S.data.products, itemsMap(), unitsMap(), v.product, editing ? product.id : '');
        if (dup) { showErr(err, 'Produkt se stejným složením už existuje: ' + dup.name + '.'); offerDuplicate({ type: 'product', id: dup.id }); return; }
        var fields = Object.assign({}, d, photos.get());
        if (editing) fields.id = product.id;
        act(btn, err, editing ? 'productUpdate' : 'productCreate', fields).then(function (r) {
          if (!r) return;
          if (r.queued) { m.close(); toast(!editing && pdfs.length ? 'Produkt je ve frontě a odešle se po připojení. PDF přidej v jeho detailu.' : 'Uloženo do fronty, odešle se po připojení.'); return; }
          var done = function (failed) {
            m.close();
            if (failed && failed.length) toast('Produkt je vytvořen, ale PDF se nenahrála: ' + failed.join(', ') + '. Přidej je v detailu produktu.', 'err');
            else toast(editing ? 'Uloženo.' : (pdfs.length ? 'Produkt vytvořen, návody nahrány.' : 'Produkt vytvořen.'));
            if (!editing && r.product) { S.screen = 'produkty'; renderView(); openProduct(r.product.id); }
          };
          if (!editing && r.product && pdfs.length) uploadPdfs(r.product, btn).then(done); else done();
        });
      } });

      body.appendChild(h('label', { class: 'f' }, h('span', {}, 'Název', h('span', { class: 'req', text: ' *' })), name));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Poznámka (nepovinné)' }), note));
      body.appendChild(h('h3', { text: 'Složení' }));
      body.appendChild(linesBox);
      body.appendChild(addBtn);
      body.appendChild(h('div', { class: 'row', style: 'margin-top:12px' },
        h('label', { class: 'f grow' }, h('span', { text: 'Hodiny práce' }), hours),
        h('label', { class: 'f grow' }, h('span', { text: 'Sazba Kč/h (nepovinné)' }), rate)));
      body.appendChild(costBox);
      body.appendChild(photos.node);
      if (!editing) body.appendChild(pdfNode);
      body.appendChild(err);
      body.appendChild(btn);
      drawLines(); drawCost();
    });
  }

  // výběr položky ze skladu (včetně těch s nulovým stavem)
  function pickItem(exclude, onPick) {
    openModal('Vybrat položku', function (body, m) {
      var q = h('input', { type: 'search', placeholder: '🔍 Hledat (název, barva, EAN, ID…)', 'aria-label': 'Hledat' });
      var catSel = h('select', { 'aria-label': 'Kategorie' }, h('option', { value: '', text: 'Všechny kategorie' }),
        S.data.categories.map(function (c) { return h('option', { value: c.key, text: c.name }); }));
      var list = h('div', {});
      var draw = function () {
        clear(list);
        var found = Core.searchItems(S.data.items, S.data.categories, q.value, { cat: catSel.value }).filter(function (it) { return exclude.indexOf(it.id) < 0; });
        if (!found.length) { list.appendChild(h('div', { class: 'empty', text: 'Nic nenalezeno.' })); return; }
        found.slice(0, 40).forEach(function (it) {
          list.appendChild(h('div', { class: 'card item', onclick: function () { m.close(); onPick(it); } },
            h('div', { class: 'grow' }, h('div', { class: 'title', text: itemTitle(it) }),
              h('div', { class: 'sub', text: (catOf(it.cat) ? catOf(it.cat).name : '') + ' · ' + itemSub(it) })),
            h('div', { class: 'qty' }, h('b', { text: Core.fmt(it.stav, unitOf(it) !== 'ks' ? 1 : 2) }), h('div', { class: 'sub', text: unitOf(it) }))));
        });
      };
      q.addEventListener('input', draw); catSel.addEventListener('change', draw);
      var scanB = h('button', { type: 'button', class: 'btn', 'aria-label': 'Skenovat kód', title: 'Skenovat kód', text: '📷', onclick: function () {
        scanCode('Naskenuj kód položky').then(function (code) {
          if (!code) return;
          var it = Core.findByEan(S.data.items, code);
          if (!it) { toast('Položka s EAN ' + code + ' není ve skladu.', 'err'); return; }
          if (exclude.indexOf(it.id) >= 0) { toast('Tato položka už je ve složení.', 'err'); return; }
          m.close(); onPick(it);
        });
      } });
      body.appendChild(h('div', { class: 'row lineq' }, q, scanB)); body.appendChild(catSel); body.appendChild(list);
      draw();
      setTimeout(function () { q.focus(); }, 50);
    });
  }

  // ====================== start ======================

  function start() {
    if (S.token && S.expires && S.expires < Date.now()) goLogin();
    renderView();
    updateSync();
    if (S.token) { refresh(true).then(function () { drain(); }); drain(); }
  }

  function init() {
    Array.prototype.forEach.call($('nav').querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { var sc = b.getAttribute('data-screen'); if (sc !== S.screen) S.setOpen = null; S.screen = sc; renderView(); window.scrollTo(0, 0); });
    });
    $('btn-refresh').addEventListener('click', function () { drain(); refresh(false); });
    var m = /[#&]u=([^&]+)/.exec(location.hash || '');
    if (m) {
      try { S.url = decodeURIComponent(m[1]); LS.set('sv_url', S.url); } catch (e) { /* nic */ }
      history.replaceState(null, '', location.pathname + location.search);
    }
    start();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () { /* instalace na plochu prostě nebude */ });
    }
  }

  window.addEventListener('DOMContentLoaded', init);
  window.__sv = { S: S, Core: Core, queue: function () { return queue; } }; // pro testy v prohlížeči
})();
