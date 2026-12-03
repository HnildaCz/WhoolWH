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

  function toast(msg, kind) {
    var t = h('div', { class: 'toast' + (kind === 'err' ? ' err' : ''), text: msg });
    $('toasts').appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, kind === 'err' ? 6000 : 3000);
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

  var S = {
    url: LS.get('sv_url', ''), token: LS.get('sv_token', ''), expires: LS.get('sv_exp', 0),
    data: LS.get('sv_cache', null) || { categories: [], fields: [], lists: {}, items: [], batches: [] },
    screen: 'sklad', f: { q: '', cat: '', vals: {}, low: false, limit: 80 },
    offline: false, flash: null, detail: null, histFilter: ''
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
    return Core.fmt(it.stav, unitOf(it) === 'g' ? 1 : 2) + ' ' + unitOf(it);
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
    if (res.state) { S.data = d = res.state; }
    if (res.categories) { d.categories = res.categories; d.fields = res.fields; d.lists = res.lists; }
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
    saveCache();
    renderView();
    refreshDetail();
  }

  function refresh(silent) {
    if (!S.token) return Promise.resolve();
    return readCall('state').then(function (res) {
      if (queue.length) return;      // nejdřív se odešle fronta, pak se data načtou znovu
      S.data = res.state; saveCache(); renderView(); refreshDetail();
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
    else if (S.screen === 'historie') renderHistory();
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
    view.appendChild(q); view.appendChild(chips); view.appendChild(filters); view.appendChild(low);
    view.appendChild(h('div', { id: 'totals', class: 'totals' }));
    view.appendChild(h('div', { id: 'list' }));
    view.appendChild(h('button', { class: 'fab', 'aria-label': 'Nová položka', title: 'Nová položka', text: '＋', onclick: function () { openCreate(); } }));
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
      parts.push(Core.fmt(t.stav, c && c.unit === 'g' ? 1 : 2) + ' ' + (c ? c.unit : 'ks'));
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
      h('div', { class: 'qty' }, h('b', { text: Core.fmt(it.stav, unitOf(it) === 'g' ? 1 : 2) }), h('div', { class: 'sub', text: unitOf(it) }),
        Core.isLow(it) ? h('div', { class: 'sub neg', text: 'nízký stav' }) : null));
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

  // ---------- Nastavení ----------

  function listLabel(name) {
    var used = S.data.fields.filter(function (f) { return f.list === name; }).map(function (f) {
      var c = catOf(f.cat);
      return f.name + (c ? ' (' + c.name + ')' : '');
    });
    return used.length ? used.join(', ') : name;
  }

  function renderSettings() {
    var view = $('view');
    clear(view);
    view.appendChild(h('h2', { text: 'Kategorie a pole' }));
    S.data.categories.forEach(function (c) {
      var card = h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', { class: 'grow', text: c.name }), h('span', { class: 'muted small', text: 'stav v ' + c.unit })));
      Core.categoryFields(S.data.fields, c.key, true).forEach(function (f) {
        card.appendChild(h('div', { class: 'row', style: 'padding:6px 0;border-top:1px solid var(--line)' },
          h('div', { class: 'grow' }, h('div', { text: f.name + (f.unit ? ' (' + f.unit + ')' : '') + (f.visible ? '' : ' – skryté') }),
            h('div', { class: 'muted small', text: { text: 'text', cislo: 'číslo', vyber: 'výběr', ano_ne: 'ano/ne' }[f.type] + (f.required ? ' · povinné' : ' · nepovinné') + (f.def ? ' · výchozí: ' + f.def : '') })),
          h('button', { class: 'btn small', text: 'Upravit', onclick: function () { openEditField(f); } })));
      });
      card.appendChild(h('div', { class: 'spacer' }));
      card.appendChild(h('button', { class: 'btn small', text: '＋ Přidat pole', onclick: function () { openAddField(c); } }));
      view.appendChild(card);
    });
    view.appendChild(h('button', { class: 'btn block', text: '＋ Nová kategorie', onclick: openAddCategory }));

    view.appendChild(h('h2', { text: 'Seznamy hodnot' }));
    Object.keys(S.data.lists).sort().forEach(function (name) {
      var card = h('div', { class: 'card' }, h('b', { text: listLabel(name) }), h('div', { class: 'spacer' }));
      S.data.lists[name].forEach(function (v) {
        card.appendChild(h('span', { class: 'listchip' }, v, h('button', { 'aria-label': 'Odebrat ' + v, text: '✕', onclick: function () {
          choose('Odebrat hodnotu?', '„' + v + '“ zmizí z nabídky. Už zadané položky s touto hodnotou zůstanou, při úpravě ji bude potřeba změnit.', [
            { label: 'Odebrat', value: 'y', cls: 'danger' }, { label: 'Zrušit', value: null }]).then(function (a) {
            if (a) mutate('listRemove', { list: name, value: v }).catch(function (e) { toast(e.message, 'err'); });
          });
        } })));
      });
      card.appendChild(h('button', { class: 'btn small', text: '＋ Přidat', onclick: function () { openAddListValue(name); } }));
      view.appendChild(card);
    });

    view.appendChild(h('h2', { text: 'Aplikace' }));
    view.appendChild(h('div', { class: 'card' },
      h('div', { class: 'muted small', text: 'Přihlášen do ' + new Date(S.expires).toLocaleDateString('cs-CZ') + (queue.length ? ' · ve frontě ' + queue.length : '') }),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn', text: 'Odhlásit', onclick: logout })));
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
      if (!v) return;
      var cur = S.data.lists[list] || [];
      if (!cur.some(function (x) { return Core.fold(x) === Core.fold(v); })) { S.data.lists[list] = cur.concat([v]); saveCache(); }
      mutate('listAdd', { list: list, value: v }).then(function (res) {
        var val = res && res.value ? res.value : v;
        if (after) after(val);
        renderView();
      }).catch(function (e) { toast(e.message, 'err'); });
      if (after) after(v);
    });
  }

  function openAddCategory() {
    openModal('Nová kategorie', function (body, m) {
      var name = h('input', { type: 'text', maxlength: '40' });
      var unit = h('select', {}, h('option', { value: 'ks', text: 'kusy (ks)' }), h('option', { value: 'g', text: 'gramy (g)' }));
      var err = h('div', {});
      var btn = h('button', { class: 'btn primary block', text: 'Vytvořit', onclick: function () {
        if (!name.value.trim()) { showErr(err, 'Zadej název.'); return; }
        act(btn, err, 'categoryNew', { name: name.value.trim(), unit: unit.value }).then(function (r) { if (r) { m.close(); toast('Kategorie vytvořena. Přidej jí pole.'); } });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Název' }), name));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Stav se vede v' }), unit));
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
    file.addEventListener('change', function () {
      if (!file.files || !file.files[0]) return;
      resizeImage(file.files[0]).then(function (d) { state.dataUrl = d; state.removed = false; show(); })
        .catch(function (e) { toast(e.message || 'Fotku se nepodařilo zpracovat.', 'err'); });
      file.value = '';
    });
    show();
    var node = h('div', { class: 'f' }, h('div', { class: 'muted small', text: 'Fotka (zmenšená na max. 1000 px)' }), prev,
      h('div', { class: 'row', style: 'margin-top:6px' },
        h('button', { type: 'button', class: 'btn small', text: '📷 Vybrat / vyfotit', onclick: function () { file.click(); } }),
        h('button', { type: 'button', class: 'btn small ghost', text: 'Odebrat', onclick: function () { state.dataUrl = ''; state.removed = true; show(); } })), file);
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
      var ean = h('input', { type: 'text', inputmode: 'numeric', value: '', maxlength: '40', placeholder: 'nepovinné' });
      var min = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'nepovinné' });
      var photo = photoPicker('');
      var err = h('div', {});
      var qty = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'nepovinné' });
      var price = h('input', { type: 'text', inputmode: 'decimal' });
      var priceLabel = h('span', {});
      var date = h('input', { type: 'date', value: todayStr() });
      var supplier = h('input', { type: 'text', maxlength: '100' });
      var qtyLabel = h('span', {});

      function build(values) {
        clear(holder);
        var c = catOf(cat.value);
        var vals = values || Core.defaultsFor(fieldsOf(cat.value));
        form = fieldForm(cat.value, vals);
        holder.appendChild(form.node);
        qtyLabel.textContent = 'Počáteční množství (' + (c ? c.unit : 'ks') + ')';
        priceLabel.textContent = c && c.unit === 'g' ? 'Cena celé dávky (Kč, s DPH)' : 'Cena za 1 ks (Kč, s DPH)';
      }
      cat.addEventListener('change', function () { build(null); });
      build(pre.vals || null);

      stockBox.appendChild(h('b', { text: 'Počáteční naskladnění (nepovinné)' }));
      stockBox.appendChild(h('label', { class: 'f' }, qtyLabel, qty));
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
          var q = Core.toStockQty({ cat: cat.value, vals: v.values }, c.unit, qty.value, c.unit);
          if (q.error) { showErr(err, q.error); return; }
          var mb = Core.makeBatch(c.unit, q.qty, c.unit === 'g' ? '' : price.value, c.unit === 'g' ? price.value : '');
          if (mb.error) { showErr(err, mb.error); return; }
          fields.initial = { qty: qty.value, date: date.value || todayStr(), supplier: supplier.value.trim() };
          if (c.unit === 'g') fields.initial.priceTotal = price.value; else fields.initial.price = price.value;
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
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'EAN (čárový kód)' }), ean));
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
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'EAN' }), ean));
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
    if (avg !== null) rows.push(['Průměrná nákupní cena', Core.fmt(avg, unit === 'g' ? 4 : 2) + ' Kč/' + unit]);
    body.appendChild(h('table', { class: 'kv' }, rows.map(function (r) { return h('tr', {}, h('td', { text: r[0] }), h('td', { text: String(r[1]) })); })));

    body.appendChild(h('div', { class: 'row', style: 'margin:12px 0' },
      h('button', { class: 'btn primary grow', text: '＋ Naskladnit', onclick: function () { openReceive(it); } }),
      h('button', { class: 'btn grow', text: '− Vydat', onclick: function () { openIssue(it); } })));

    body.appendChild(h('h3', { text: 'Dávky na skladě' }));
    if (!bt.length) body.appendChild(h('div', { class: 'muted', text: 'Žádné dávky.' }));
    bt.slice().sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : Core.idNumber(a.id) - Core.idNumber(b.id)); }).forEach(function (b) {
      body.appendChild(h('div', { class: 'row small', style: 'padding:4px 0;border-bottom:1px solid var(--line)' },
        h('div', { class: 'grow', text: fmtDate(b.date) + (b.supplier ? ' · ' + b.supplier : '') }),
        h('div', { text: 'zbývá ' + Core.fmt(b.left, 2) + ' z ' + Core.fmt(b.qty, 2) + ' ' + unit + ' · ' + (b.unitPrice === '' ? 'bez ceny' : Core.fmt(b.unitPrice, unit === 'g' ? 4 : 2) + ' Kč/' + unit) })));
    });

    body.appendChild(h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', { class: 'btn small', text: '✎ Upravit', onclick: function () { openEdit(it); } }),
      h('button', { class: 'btn small', text: 'Oprava stavu', onclick: function () { openSetStock(it); } }),
      h('button', { class: 'btn small', text: 'Vrátit poslední operaci', onclick: function (e) { doUndo(it, e.target); } }),
      h('button', { class: 'btn small', text: 'Historie', onclick: function () { openItemHistory(it); } }),
      h('button', { class: 'btn small danger', text: 'Smazat', onclick: function () { askDelete(it); } })));
  }

  function doUndo(it, btn) {
    choose('Vrátit poslední operaci?', 'Vrátí se poslední naskladnění, výdej nebo oprava stavu této položky.', [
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

  function openReceive(it) {
    var unit = unitOf(it);
    openModal('Naskladnit – ' + itemTitle(it), function (body, m) {
      var qty = h('input', { type: 'text', inputmode: unit === 'g' ? 'decimal' : 'numeric', 'aria-label': 'Množství' });
      var price = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Cena' });
      var date = h('input', { type: 'date', value: todayStr() });
      var supplier = h('input', { type: 'text', maxlength: '100' });
      var note = h('input', { type: 'text', maxlength: '200' });
      var info = h('div', { class: 'muted small' });
      var err = h('div', {});
      var upd = function () {
        var q = Core.parseNumber(qty.value), p = Core.parseNumber(price.value);
        info.textContent = unit === 'g'
          ? (q > 0 && p >= 0 ? 'Cena za gram: ' + Core.fmt(p / q, 4) + ' Kč' : '')
          : (q > 0 && p >= 0 ? 'Celkem: ' + Core.fmt(q * p, 2) + ' Kč' : '');
      };
      qty.addEventListener('input', upd); price.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Naskladnit', onclick: function () {
        var q = Core.toStockQty(it, unit, qty.value, unit);
        if (q.error) { showErr(err, q.error); return; }
        var mb = Core.makeBatch(unit, q.qty, unit === 'g' ? '' : price.value, unit === 'g' ? price.value : '');
        if (mb.error) { showErr(err, mb.error); return; }
        var fields = { id: it.id, qty: qty.value, date: date.value || todayStr(), supplier: supplier.value.trim(), note: note.value.trim() };
        if (unit === 'g') fields.priceTotal = price.value; else fields.price = price.value;
        act(btn, err, 'receive', fields).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Naskladnění čeká na odeslání.' : 'Naskladněno ' + Core.fmt(q.qty, 2) + ' ' + unit + '.' };
          refreshDetail();
        });
      } });
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Množství (' + unit + ')' }), qty));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: unit === 'g' ? 'Cena celé dávky (Kč, s DPH)' : 'Cena za 1 ks (Kč, s DPH)' }), price));
      body.appendChild(info);
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Datum nákupu' }), date));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Dodavatel (nepovinné)' }), supplier));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Poznámka (nepovinné)' }), note));
      body.appendChild(err); body.appendChild(btn);
      setTimeout(function () { qty.focus(); }, 50);
    });
  }

  function openIssue(it) {
    var unit = unitOf(it);
    var canG = it.cat === 'vlna';
    var mode = 'ks';
    openModal('Vydat – ' + itemTitle(it), function (body, m) {
      var qty = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Množství' });
      var info = h('div', { class: 'muted small' });
      var err = h('div', {});
      var seg = h('div', { class: 'row', style: 'margin-bottom:6px' });
      var label = h('span', {});
      var upd = function () {
        label.textContent = 'Množství (' + (unit === 'g' ? 'g' : mode) + ')';
        var avail = 'Skladem: ' + stockText(it) + (canG ? ' (= ' + Core.fmt(Core.totals(it).g, 1) + ' g)' : '');
        var q = Core.toStockQty(it, unit, qty.value, unit === 'g' ? 'g' : mode);
        info.textContent = avail + (q.qty ? ' · odečte se ' + Core.fmt(q.qty, 3) + ' ' + unit : '');
        Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) { b.className = 'chip' + (b.getAttribute('data-m') === mode ? ' on' : ''); });
      };
      if (canG) {
        ['ks', 'g'].forEach(function (mm) {
          seg.appendChild(h('button', { type: 'button', class: 'chip', 'data-m': mm, text: mm === 'ks' ? 'Kusy (klubka)' : 'Gramy', onclick: function () { mode = mm; upd(); } }));
        });
      }
      qty.addEventListener('input', upd);
      var btn = h('button', { class: 'btn primary block', text: 'Vydat', onclick: function () {
        var q = Core.toStockQty(it, unit, qty.value, unit === 'g' ? 'g' : mode);
        if (q.error) { showErr(err, q.error); return; }
        if (q.qty - it.stav > EPS) { showErr(err, 'Skladem je jen ' + stockText(it) + '.'); return; }
        act(btn, err, 'issue', { id: it.id, qty: qty.value, unit: unit === 'g' ? 'g' : mode }).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Výdej čeká na odeslání.' : 'Vydáno ' + Core.fmt(q.qty, 3) + ' ' + unit + '.' };
          refreshDetail();
        });
      } });
      if (canG) body.appendChild(seg);
      body.appendChild(h('label', { class: 'f' }, label, qty));
      body.appendChild(info); body.appendChild(err); body.appendChild(btn);
      upd();
      setTimeout(function () { qty.focus(); }, 50);
    });
  }

  function openSetStock(it) {
    openModal('Oprava stavu – ' + itemTitle(it), function (body, m) {
      var cnt = h('input', { type: 'text', inputmode: 'decimal', value: Core.fmt(it.stav, 3) });
      var err = h('div', {});
      var btn = h('button', { class: 'btn primary block', text: 'Nastavit stav', onclick: function () {
        var n = Core.parseNumber(cnt.value);
        if (isNaN(n) || n < 0) { showErr(err, 'Stav musí být číslo od 0.'); return; }
        act(btn, err, 'setStock', { id: it.id, count: cnt.value }).then(function (r) {
          if (!r) return;
          m.close();
          S.flash = { id: it.id, text: r.queued ? 'Oprava čeká na odeslání.' : 'Stav nastaven na ' + Core.fmt(n, 3) + ' ' + unitOf(it) + '.' };
          refreshDetail();
        });
      } });
      body.appendChild(h('p', { class: 'muted small', text: 'Inventura: nastaví přesný stav. Rozdíl se zapíše do historie jako oprava stavu.' }));
      body.appendChild(h('label', { class: 'f' }, h('span', { text: 'Skutečný stav (' + unitOf(it) + ')' }), cnt));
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

  // ====================== start ======================

  function start() {
    if (S.token && S.expires && S.expires < Date.now()) goLogin();
    renderView();
    updateSync();
    if (S.token) { refresh(true).then(function () { drain(); }); drain(); }
  }

  function init() {
    Array.prototype.forEach.call($('nav').querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { S.screen = b.getAttribute('data-screen'); renderView(); window.scrollTo(0, 0); });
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
