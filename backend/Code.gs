/**
 * SKLAD VLNY – backend (Google Apps Script vázaný na Google Sheet)
 *
 * Soubory v Apps Scriptu: Core.gs (sdílená logika, nemění se) a tento Code.gs.
 * Google Sheet je databáze, Google Drive ukládá fotky, webová apka (GitHub Pages) volá tento skript jako API.
 * Postup nasazení je v souboru NAVOD.md.
 */

// ====== NASTAVENÍ – ZMĚŇ PŘED PRVNÍM SPUŠTĚNÍM ======
const PIN = 'ZMEN-MA-NA-VLASTNI-HESLO'; // heslo pro přihlášení (min. 8 znaků)
// =====================================================

const SH = {
  ITEMS: 'Položky', CATS: 'Kategorie', FIELDS: 'Pole', LISTS: 'Číselníky',
  BATCHES: 'Dávky', LOG: 'Pohyby', SETTINGS: 'Nastavení'
};
const FIXED_KEYS = ['id', 'cat', 'ean', 'stav', 'min', 'foto', 'g', 'm', 'created', 'updated'];
const CAT_HEADERS = ['Klíč', 'Název', 'Jednotka', 'Pořadí', 'Aktivní'];
const FIELD_HEADERS = ['Kategorie', 'Klíč', 'Název', 'Typ', 'Seznam', 'Jednotka', 'Povinné', 'Výchozí', 'Pořadí', 'Viditelné'];
const LIST_HEADERS = ['Seznam', 'Hodnota', 'Pořadí'];
const BATCH_HEADERS = ['ID dávky', 'ID položky', 'Datum', 'Množství původně', 'Množství zbývá', 'Cena za jednotku s DPH', 'Cena celkem s DPH', 'Dodavatel', 'Poznámka'];
const LOG_HEADERS = ['Čas', 'ID položky', 'Kategorie', 'Popis položky', 'Akce', 'Změna', 'Nový stav', 'Jednotka', 'Cena/jedn.', 'Cena celkem', 'Spotřebované dávky', 'Poznámka'];
const SETTINGS_HEADERS = ['Klíč', 'Hodnota'];

const FOLDER_NAME = 'Sklad vlny - fotky';
const PROP_FOLDER = 'FOTO_FOLDER_ID';
const PROP_SS = 'SS_ID';
const PROP_AUTH = 'AUTH';
const PROP_TOKENS = 'TOKENS';
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const HISTORY_LIMIT = 300;

// ---------- jednorázové nastavení / aktualizace (spustit ručně z editoru) ----------

function setup() {
  if (!PIN || PIN === 'ZMEN-MA-NA-VLASTNI-HESLO' || PIN.length < 8) {
    throw new Error('Nejdřív nahoře v kódu změň konstantu PIN na vlastní heslo (min. 8 znaků).');
  }
  resetCaches_();
  const ss = SpreadsheetApp.getActive();
  PropertiesService.getScriptProperties().setProperty(PROP_SS, ss.getId());
  resetCaches_();

  makeSheet_(SH.CATS, CAT_HEADERS, Core.DEFAULT_CATEGORIES.map(function (c, i) { return [c.key, c.name, c.unit, i + 1, 'ano']; }), [1, 2, 3, 5]);
  makeSheet_(SH.FIELDS, FIELD_HEADERS, Core.DEFAULT_FIELDS.map(function (x, i) {
    return [x.cat, x.key, x.name, x.type, x.list, x.unit, x.required ? 'ano' : 'ne', x.def, i + 1, 'ano'];
  }), [1, 2, 3, 4, 5, 6, 7, 8, 10]);
  const listRows = [];
  Object.keys(Core.DEFAULT_LISTS).forEach(function (name) {
    Core.DEFAULT_LISTS[name].forEach(function (v, i) { listRows.push([name, v, i + 1]); });
  });
  makeSheet_(SH.LISTS, LIST_HEADERS, listRows, [1, 2]);
  makeSheet_(SH.BATCHES, BATCH_HEADERS, [], [1, 2, 3, 8, 9]);
  makeSheet_(SH.LOG, LOG_HEADERS, [], [1, 2, 3, 4, 5, 8, 11, 12]);
  makeSheet_(SH.SETTINGS, SETTINGS_HEADERS, [['Měna', 'Kč'], ['Ceny', 's DPH']], [1, 2]);

  // Položky: pevné sloupce + sloupce polí
  let items = ss.getSheetByName(SH.ITEMS);
  if (!items) items = ss.insertSheet(SH.ITEMS);
  if (items.getLastRow() === 0) {
    items.getRange(1, 1, 1, Core.FIXED_HEADERS.length).setValues([Core.FIXED_HEADERS]).setFontWeight('bold');
    items.setFrozenRows(1);
  }
  resetCaches_();
  ensureStructure_();
  formatItems_();
  fillFormulas_();

  ['List 1', 'Sheet1', 'List1'].forEach(function (n) {
    const sh = ss.getSheetByName(n);
    if (sh && ss.getSheets().length > 1 && sh.getLastRow() <= 1 && sh.getLastColumn() <= 1) ss.deleteSheet(sh);
  });
  getFolder_();
  Logger.log('Hotovo. Pokud jsi kód jen aktualizoval, nasaď novou verzi webové aplikace (viz NAVOD.md).');
}

function makeSheet_(name, headers, rows, textCols) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    (textCols || []).forEach(function (col) { sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@'); });
    if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
  return sh;
}

// ---------- web app ----------

function doGet() {
  return ContentService.createTextOutput('Sklad vlny API běží.');
}

function doPost(e) {
  resetCaches_();
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handle_(req);
  } catch (err) {
    out = { ok: false, code: (err && err.code) || 'ERR', error: String(err && err.message ? err.message : err) };
    if (err && err.extra) Object.keys(err.extra).forEach(function (k) { out[k] = err.extra[k]; });
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message, extra) {
  const err = new Error(message);
  err.code = code;
  if (extra) err.extra = extra;
  return err;
}

function handle_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (req.action === 'authStatus') return authStatusOut_();
    if (req.action === 'login') return login_(req);
    if (!tokenOk_(req.token)) throw fail_('AUTH', 'Přihlášení vypršelo. Přihlas se znovu.');
    // opakované odeslání téhož požadavku (např. po výpadku sítě) se nesmí provést dvakrát
    const cache = CacheService.getScriptCache();
    const rid = Core.isRid(req.rid) ? 'rid_' + req.rid : '';
    const hit = rid ? cache.get(rid) : null;
    if (hit) return JSON.parse(hit);
    const out = dispatch_(req);
    if (rid && out && out.ok) {
      const txt = JSON.stringify(out);
      if (txt.length < 90000) cache.put(rid, txt, 900);
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}

function dispatch_(req) {
  switch (req.action) {
    case 'state': return { ok: true, state: getState_() };
    case 'history': return history_(req);
    case 'itemCreate': return itemCreate_(req);
    case 'itemUpdate': return itemUpdate_(req);
    case 'itemDelete': return itemDelete_(req);
    case 'receive': return receive_(req);
    case 'issue': return issue_(req);
    case 'setStock': return setStock_(req);
    case 'undo': return undo_(req);
    case 'categoryNew': return categoryNew_(req);
    case 'fieldNew': return fieldNew_(req);
    case 'fieldEdit': return fieldEdit_(req);
    case 'listAdd': return listAdd_(req);
    case 'listRemove': return listRemove_(req);
    default: throw new Error('Neznámá akce: ' + req.action);
  }
}

// ---------- přihlášení, blokace, tokeny ----------

function sha256hex_(s) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s));
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function checkPin_(p) {
  if (typeof p !== 'string' || p.length !== PIN.length) return false;
  let diff = 0;
  for (let i = 0; i < PIN.length; i++) diff |= PIN.charCodeAt(i) ^ p.charCodeAt(i);
  return diff === 0;
}

function loadJson_(key, def) {
  const raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) return def;
  try { return JSON.parse(raw); } catch (e) { return def; }
}

function saveJson_(key, val) {
  PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(val));
}

function authStatusOut_() {
  const s = Core.authStatus(loadJson_(PROP_AUTH, null), Date.now());
  return { ok: true, locked: s.locked, until: s.until, attemptsLeft: s.attemptsLeft, maxAttempts: Core.LOCK_AFTER };
}

function login_(req) {
  const now = Date.now();
  const st = loadJson_(PROP_AUTH, null);
  const status = Core.authStatus(st, now);
  if (status.locked) {
    // během blokace se nepřijme nic, ani správné heslo (jinak by šlo heslo dál hádat)
    return { ok: false, code: 'LOCKED', error: 'Přihlášení je dočasně zablokováno.', locked: true, until: status.until, attemptsLeft: 0, maxAttempts: Core.LOCK_AFTER };
  }
  if (checkPin_(req.pin)) {
    saveJson_(PROP_AUTH, Core.authRegisterSuccess());
    const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    const tokens = Core.pruneTokens(loadJson_(PROP_TOKENS, {}), now, Core.MAX_TOKENS - 1);
    const exp = now + Core.TOKEN_TTL_MS;
    tokens[sha256hex_(token)] = { exp: exp, ph: sha256hex_(PIN) };
    saveJson_(PROP_TOKENS, tokens);
    return { ok: true, token: token, expires: exp };
  }
  const next = Core.authRegisterFail(st, now);
  saveJson_(PROP_AUTH, next);
  const s2 = Core.authStatus(next, now);
  return {
    ok: false, code: s2.locked ? 'LOCKED' : 'BADPIN',
    error: s2.locked ? 'Příliš mnoho pokusů. Přihlášení je zablokováno.' : 'Špatné heslo.',
    locked: s2.locked, until: s2.until, attemptsLeft: s2.attemptsLeft, maxAttempts: Core.LOCK_AFTER
  };
}

function tokenOk_(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 100) return false;
  const tokens = loadJson_(PROP_TOKENS, {});
  return Core.tokenValid(tokens[sha256hex_(token)], Date.now(), sha256hex_(PIN));
}

// ---------- přístup k tabulce ----------

let _ss = null;
let _shCache = {};
let _cols = null;
let _tz = null;
let _cfg = null;      // kategorie, pole a seznamy (načtou se jednou za požadavek)
let _items = null;    // položky (cache za požadavek, maže se při zápisu)
let _batches = null;  // dávky (cache za požadavek)
let _struct = false;  // záhlaví listu Položky už bylo zkontrolováno

function resetCaches_() { _ss = null; _shCache = {}; _cols = null; _tz = null; _cfg = null; _items = null; _batches = null; _struct = false; }

function cfg_() {
  if (!_cfg) _cfg = { cats: readCategoriesRaw_(), fields: readFieldsRaw_(), lists: readListsRaw_() };
  return _cfg;
}
function configChanged_() { _cfg = null; _cols = null; _struct = false; }

function ss_() {
  if (!_ss) {
    const id = PropertiesService.getScriptProperties().getProperty(PROP_SS);
    _ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  }
  return _ss;
}

function sheet_(name) {
  if (_shCache[name]) return _shCache[name];
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Chybí list „' + name + '“. Spusť funkci setup().');
  _shCache[name] = s;
  return s;
}

function str_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd HH:mm:ss');
  return Core.str(v);
}

function tz_() {
  if (!_tz) _tz = ss_().getSpreadsheetTimeZone();
  return _tz;
}

function now_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss'); }
function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }

function headerRow_(sh) {
  return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(str_);
}

function readRows_(name, width) {
  const sh = sheet_(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, width).getValues();
}

function isYes_(v) {
  const t = Core.fold(v);
  return v === true || t === 'ano' || t === 'true' || t === '1';
}

function colLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ---------- konfigurace: kategorie, pole, seznamy ----------

function readCategories_() { return cfg_().cats; }
function readFields_() { return cfg_().fields; }
function readLists_() { return cfg_().lists; }

function readCategoriesRaw_() {
  return readRows_(SH.CATS, 5).map(function (r, i) {
    return { row: i + 2, key: str_(r[0]), name: str_(r[1]), unit: str_(r[2]) === 'g' ? 'g' : 'ks', order: Number(r[3]) || 0, active: str_(r[4]) === '' || isYes_(r[4]) };
  }).filter(function (c) { return c.key !== '' && c.active; }).sort(function (a, b) { return a.order - b.order; });
}

function readFieldsRaw_() {
  return readRows_(SH.FIELDS, 10).map(function (r, i) {
    return {
      row: i + 2, cat: str_(r[0]), key: str_(r[1]), name: str_(r[2]), type: str_(r[3]) || 'text', list: str_(r[4]), unit: str_(r[5]),
      required: isYes_(r[6]), def: str_(r[7]), order: Number(r[8]) || 0, visible: str_(r[9]) === '' || isYes_(r[9])
    };
  }).filter(function (x) { return x.cat !== '' && x.key !== ''; });
}

function readListsRaw_() {
  const out = {};
  readRows_(SH.LISTS, 3).map(function (r) { return { list: str_(r[0]), value: str_(r[1]), order: Number(r[2]) || 0 }; })
    .filter(function (x) { return x.list !== '' && x.value !== ''; })
    .sort(function (a, b) { return a.order - b.order; })
    .forEach(function (x) { (out[x.list] = out[x.list] || []).push(x.value); });
  return out;
}

function fieldsByCat_(fields) {
  const out = {};
  readCategories_().forEach(function (c) { out[c.key] = Core.categoryFields(fields, c.key); });
  return out;
}

function categoryOrFail_(cat) {
  const c = readCategories_().filter(function (x) { return x.key === cat; })[0];
  if (!c) throw new Error('Kategorie neexistuje.');
  return c;
}

// záhlaví sloupce pro klíč pole = podle prvního pole s tímto klíčem
function headerForKey_(fields, key) {
  const f = fields.filter(function (x) { return x.key === key; })[0];
  return f ? Core.headerFor(f) : '';
}

function fieldKeys_(fields) {
  const seen = {}, out = [];
  fields.forEach(function (x) { if (!seen[x.key]) { seen[x.key] = true; out.push(x.key); } });
  return out;
}

// doplní chybějící sloupce polí do listu Položky
function ensureStructure_() {
  if (_struct) return;
  const sh = sheet_(SH.ITEMS);
  const fields = readFields_();
  let hdr = headerRow_(sh);
  let changed = false;
  Core.FIXED_HEADERS.forEach(function (h) {
    if (hdr.indexOf(h) === -1) throw new Error('V listu Položky chybí sloupec „' + h + '“. Vrať ho, nebo spusť setup().');
  });
  fieldKeys_(fields).forEach(function (key) {
    const h = headerForKey_(fields, key);
    if (Core.FIXED_HEADERS.indexOf(h) >= 0) throw new Error('Název pole „' + h + '“ koliduje s pevným sloupcem.');
    if (hdr.indexOf(h) === -1) {
      sh.getRange(1, hdr.length + 1).setValue(h).setFontWeight('bold');
      hdr.push(h);
      changed = true;
    }
  });
  if (changed) { _cols = null; }
  _struct = true;
}

// textové sloupce (kód, ID, časy) zůstanou textem; číselné sloupce zůstanou čísly
function formatItems_() {
  const sh = sheet_(SH.ITEMS);
  const hdr = headerRow_(sh);
  ['ID', 'EAN', 'Foto ID', 'Vytvořeno', 'Upraveno'].forEach(function (h) {
    const i = hdr.indexOf(h);
    if (i >= 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
  });
}

function cols_() {
  if (_cols) return _cols;
  const sh = sheet_(SH.ITEMS);
  const hdr = headerRow_(sh);
  const fixed = {};
  FIXED_KEYS.forEach(function (k, i) {
    const idx = hdr.indexOf(Core.FIXED_HEADERS[i]);
    if (idx === -1) throw new Error('V listu Položky chybí sloupec „' + Core.FIXED_HEADERS[i] + '“. Spusť setup().');
    fixed[k] = idx;
  });
  const fields = readFields_();
  const fieldCol = {};
  fieldKeys_(fields).forEach(function (key) {
    const idx = hdr.indexOf(headerForKey_(fields, key));
    if (idx >= 0) fieldCol[key] = idx;
  });
  _cols = { fixed: fixed, fieldCol: fieldCol, width: hdr.length };
  return _cols;
}

function totalFormulas_(row) {
  const c = cols_();
  const st = colLetter_(c.fixed.stav + 1) + row;
  const cat = '$' + colLetter_(c.fixed.cat + 1) + row;
  const h = c.fieldCol.hmotnost !== undefined ? colLetter_(c.fieldCol.hmotnost + 1) + row : null;
  const n = c.fieldCol.navin !== undefined ? colLetter_(c.fieldCol.navin + 1) + row : null;
  const g = '=IF(' + cat + '="vlna",' + (h ? 'IFERROR(' + st + '*' + h + ',"")' : '""') + ',IF(' + cat + '="vyplen",' + st + ',""))';
  const m = '=IF(' + cat + '="vlna",' + (n ? 'IFERROR(' + st + '*' + n + ',"")' : '""') + ',"")';
  return { g: g, m: m };
}

function fillFormulas_() {
  _cols = null;
  const sh = sheet_(SH.ITEMS);
  const c = cols_();
  const last = sh.getLastRow();
  for (let r = 2; r <= last; r++) {
    const f = totalFormulas_(r);
    sh.getRange(r, c.fixed.g + 1).setFormula(f.g);
    sh.getRange(r, c.fixed.m + 1).setFormula(f.m);
  }
}

// ---------- položky ----------

function rowToItem_(r, row, c, fields) {
  const vals = {};
  const catFields = fields.filter(function (x) { return x.cat === str_(r[c.fixed.cat]); }); // jen pole své kategorie (i skrytá)
  fieldKeys_(catFields).forEach(function (key) {
    const idx = c.fieldCol[key];
    const raw = idx === undefined ? '' : r[idx];
    const f = catFields.filter(function (x) { return x.key === key; })[0];
    if (f && f.type === 'cislo') { const n = Core.parseNumber(raw); vals[key] = isNaN(n) ? '' : n; }
    else vals[key] = str_(raw);
  });
  const it = {
    row: row, id: str_(r[c.fixed.id]), cat: str_(r[c.fixed.cat]), ean: str_(r[c.fixed.ean]),
    stav: Number(r[c.fixed.stav]) || 0, min: r[c.fixed.min] === '' ? '' : (isNaN(Number(r[c.fixed.min])) ? '' : Number(r[c.fixed.min])),
    foto: str_(r[c.fixed.foto]), vals: vals, created: str_(r[c.fixed.created]), updated: str_(r[c.fixed.updated])
  };
  return it;
}

function readItems_() {
  if (_items) return _items;
  ensureStructure_();
  const sh = sheet_(SH.ITEMS);
  const last = sh.getLastRow();
  if (last < 2) { _items = []; return _items; }
  const c = cols_();
  const fields = readFields_();
  const vals = sh.getRange(2, 1, last - 1, c.width).getValues();
  _items = vals.map(function (r, i) { return rowToItem_(r, i + 2, c, fields); }).filter(function (it) { return it.id !== ''; });
  return _items;
}

function findItem_(id) {
  const t = Core.str(id);
  if (!t) return null;
  const it = readItems_().filter(function (x) { return x.id === t; })[0];
  return it || null;
}

function publicItem_(it) {
  const t = Core.totals(it);
  return { id: it.id, cat: it.cat, ean: it.ean, stav: it.stav, min: it.min, foto: it.foto, vals: it.vals, created: it.created, updated: it.updated, g: t.g, m: t.m };
}

// zapíše položku do řádku (zachová sloupce, které apka nezná)
function writeItem_(it, isNew) {
  const sh = sheet_(SH.ITEMS);
  const c = cols_();
  const fields = readFields_();
  let arr;
  if (isNew) { arr = []; for (let i = 0; i < c.width; i++) arr.push(''); }
  else arr = sh.getRange(it.row, 1, 1, c.width).getValues()[0];
  arr[c.fixed.id] = it.id; arr[c.fixed.cat] = it.cat; arr[c.fixed.ean] = it.ean; arr[c.fixed.stav] = it.stav;
  arr[c.fixed.min] = it.min; arr[c.fixed.foto] = it.foto; arr[c.fixed.created] = it.created; arr[c.fixed.updated] = it.updated;
  fieldKeys_(fields).forEach(function (key) {
    const idx = c.fieldCol[key];
    if (idx === undefined) return;
    if (it.vals[key] !== undefined) arr[idx] = it.vals[key];
  });
  if (isNew) {
    arr[c.fixed.g] = ''; arr[c.fixed.m] = '';
    sh.appendRow(arr);
    it.row = sh.getLastRow();
  } else {
    arr[c.fixed.g] = ''; arr[c.fixed.m] = '';
    sh.getRange(it.row, 1, 1, c.width).setValues([arr]);
  }
  const f = totalFormulas_(it.row);
  sh.getRange(it.row, c.fixed.g + 1).setFormula(f.g);
  sh.getRange(it.row, c.fixed.m + 1).setFormula(f.m);
  _items = null;
}

function allocId_(prefix, existingIds) {
  const props = PropertiesService.getScriptProperties();
  const key = 'SEQ_' + prefix;
  let max = Number(props.getProperty(key)) || 0;
  existingIds.forEach(function (id) { if (String(id).indexOf(prefix + '-') === 0) max = Math.max(max, Core.idNumber(id)); });
  max += 1;
  props.setProperty(key, String(max));
  let n = String(max);
  while (n.length < 4) n = '0' + n;
  return prefix + '-' + n;
}

// ---------- dávky ----------

function readBatches_() {
  if (_batches) return _batches;
  _batches = readRows_(SH.BATCHES, 9).map(function (r, i) {
    return {
      row: i + 2, id: str_(r[0]), item: str_(r[1]), date: str_(r[2]).slice(0, 10), qty: Number(r[3]) || 0, left: Number(r[4]) || 0,
      unitPrice: r[5] === '' ? '' : Number(r[5]), total: r[6] === '' ? '' : Number(r[6]), supplier: str_(r[7]), note: str_(r[8])
    };
  }).filter(function (b) { return b.id !== ''; });
  return _batches;
}

function publicBatch_(b) {
  return { id: b.id, item: b.item, date: b.date, qty: b.qty, left: b.left, unitPrice: b.unitPrice, total: b.total, supplier: b.supplier, note: b.note };
}

function itemBatches_(itemId) {
  return readBatches_().filter(function (b) { return b.item === itemId; });
}

function appendBatch_(itemId, date, mb, supplier, note) {
  const all = readBatches_();
  const id = allocId_('D', all.map(function (b) { return b.id; }));
  sheet_(SH.BATCHES).appendRow([id, itemId, date, mb.qty, mb.qty, mb.unitPrice === '' ? '' : mb.unitPrice, mb.total === '' ? '' : mb.total, supplier, note]);
  _batches = null;
  return id;
}

function setBatchLeft_(b, left) {
  sheet_(SH.BATCHES).getRange(b.row, 5).setValue(Core.round6(left));
  b.left = Core.round6(left);
}

function dateArg_(v) {
  const t = Core.str(v);
  if (!t) return today_();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) throw new Error('Datum musí být ve tvaru RRRR-MM-DD.');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) throw new Error('Neplatné datum.');
  return t;
}

function textArg_(v, max, label) {
  const t = Core.str(v);
  if (t.length > max) throw new Error(label + ' je příliš dlouhé (max. ' + max + ' znaků).');
  return t;
}

// ---------- historie (list Pohyby) ----------

function log_(it, action, change, newStav, unit, unitPrice, total, detail, note) {
  const fields = readFields_();
  const desc = Core.describe(it, readCategories_(), fields);
  const sh = sheet_(SH.LOG);
  sh.appendRow([now_(), it.id, it.cat, desc, action, change, newStav, unit, unitPrice === undefined ? '' : unitPrice, total === undefined ? '' : total, detail ? JSON.stringify(detail) : '', note || '']);
  return sh.getLastRow();
}

function readLog_() {
  return readRows_(SH.LOG, 12).map(function (r, i) {
    return {
      row: i + 2, time: str_(r[0]), item: str_(r[1]), cat: str_(r[2]), desc: str_(r[3]), action: str_(r[4]), change: r[5] === '' ? '' : Number(r[5]),
      stav: r[6] === '' ? '' : Number(r[6]), unit: str_(r[7]), unitPrice: r[8] === '' ? '' : Number(r[8]), total: r[9] === '' ? '' : Number(r[9]),
      detail: str_(r[10]), note: str_(r[11])
    };
  });
}

function history_(req) {
  const id = Core.str(req.id);
  const limit = Math.min(Math.max(Number(req.limit) || HISTORY_LIMIT, 1), 1000);
  const rows = readLog_().filter(function (x) { return !id || x.item === id; }).reverse().slice(0, limit);
  return { ok: true, rows: rows.map(function (x) { delete x.row; return x; }) };
}

// ---------- čtení stavu ----------

function getState_() {
  const fields = readFields_();
  return {
    categories: readCategories_().map(function (c) { return { key: c.key, name: c.name, unit: c.unit }; }),
    fields: fields.map(function (x) { return { cat: x.cat, key: x.key, name: x.name, type: x.type, list: x.list, unit: x.unit, required: x.required, def: x.def, order: x.order, visible: x.visible }; }),
    lists: readLists_(),
    items: readItems_().map(publicItem_),
    batches: readBatches_().filter(function (b) { return b.left > 0; }).map(publicBatch_)
  };
}

function itemOut_(id) {
  const it = findItem_(id);
  return { item: it ? publicItem_(it) : null, batches: itemBatches_(id).filter(function (b) { return b.left > 0; }).map(publicBatch_) };
}

// ---------- akce: položky ----------

function prepareValues_(cat, rawVals, existing, excludeId, rawEan) {
  const fields = readFields_();
  const byCat = fieldsByCat_(fields);
  const catFields = byCat[cat] || [];
  const v = Core.validateValues(catFields, readLists_(), rawVals || {});
  if (v.errors.length) throw new Error(v.errors.join(' '));
  const vals = Object.assign({}, existing || {}, v.values);
  const e = Core.validateEan(rawEan);
  if (e.error) throw new Error(e.error);
  const allItems = readItems_();
  const dup = Core.findDuplicate(allItems, byCat, cat, vals, e.ean, excludeId);
  if (dup) {
    throw fail_('DUP', dup.type === 'ean' ? 'Položka s tímto EAN už existuje.' : 'Taková položka už existuje.', { dup: { type: dup.type, id: dup.item.id } });
  }
  return { vals: vals, ean: e.ean };
}

function itemCreate_(req) {
  const cat = categoryOrFail_(req.cat);
  const prep = prepareValues_(cat.key, req.vals, null, '', req.ean);
  const mn = Core.validateMin(req.min);
  if (mn.error) throw new Error(mn.error);
  // počáteční naskladnění se ověří předem, aby se nic nezapsalo napůl
  let init = null;
  if (req.initial && Core.str(req.initial.qty) !== '') {
    const q = Core.toStockQty({ cat: cat.key, vals: prep.vals }, cat.unit, req.initial.qty, cat.unit);
    if (q.error) throw new Error(q.error);
    const mb = Core.makeBatch(cat.unit, q.qty, req.initial.price, req.initial.priceTotal);
    if (mb.error) throw new Error(mb.error);
    init = { mb: mb, date: dateArg_(req.initial.date), supplier: textArg_(req.initial.supplier, 100, 'Dodavatel'), note: textArg_(req.initial.note, 200, 'Poznámka') };
  }
  const all = readItems_();
  const id = allocId_('P', all.map(function (x) { return x.id; }));
  let foto = '';
  if (req.photo) foto = savePhoto_(req.photo, id);
  const ts = now_();
  const it = { row: 0, id: id, cat: cat.key, ean: prep.ean, stav: 0, min: mn.min, foto: foto, vals: prep.vals, created: ts, updated: ts };
  writeItem_(it, true);
  log_(it, 'založení', 0, 0, cat.unit, '', '', null, '');
  if (init) applyReceive_(it, cat, init.mb, init.date, init.supplier, init.note);
  return Object.assign({ ok: true }, itemOut_(id));
}

function itemUpdate_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const prep = prepareValues_(it.cat, req.vals, it.vals, it.id, req.ean === undefined ? it.ean : req.ean);
  let mn = { min: it.min };
  if (req.min !== undefined) { mn = Core.validateMin(req.min); if (mn.error) throw new Error(mn.error); }
  let foto = it.foto;
  if (req.photo) {
    const old = it.foto;
    foto = savePhoto_(req.photo, it.id);
    if (old) trashPhoto_(old);
  } else if (req.removePhoto && it.foto) {
    trashPhoto_(it.foto);
    foto = '';
  }
  it.vals = prep.vals; it.ean = prep.ean; it.min = mn.min; it.foto = foto; it.updated = now_();
  writeItem_(it, false);
  log_(it, 'úprava', 0, it.stav, cat.unit, '', '', null, '');
  return Object.assign({ ok: true }, itemOut_(it.id));
}

function itemDelete_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  if (req.mode === 'issueAll') {
    if (it.stav > Core.EPS) applyIssue_(it, cat, it.stav, 'vyskladnění celé zásoby');
    return Object.assign({ ok: true }, itemOut_(it.id));
  }
  if (req.mode !== 'delete') throw new Error('Neplatný způsob smazání.');
  log_(it, 'smazání', -it.stav, 0, cat.unit, '', '', null, '');
  sheet_(SH.ITEMS).deleteRow(it.row);
  _items = null;
  if (it.foto) trashPhoto_(it.foto);
  return { ok: true, deleted: it.id };
}

// ---------- akce: pohyby zásob ----------

function applyReceive_(it, cat, mb, date, supplier, note) {
  const batchId = appendBatch_(it.id, date, mb, supplier, note);
  it.stav = Core.round6(it.stav + mb.qty);
  it.updated = now_();
  writeItem_(it, false);
  return log_(it, 'naskladnění', mb.qty, it.stav, cat.unit, mb.unitPrice, mb.total, { batch: batchId }, note || supplier ? [supplier, note].filter(Boolean).join(' · ') : '');
}

function receive_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const q = Core.toStockQty(it, cat.unit, req.qty, cat.unit);
  if (q.error) throw new Error(q.error);
  const mb = Core.makeBatch(cat.unit, q.qty, req.price, req.priceTotal);
  if (mb.error) throw new Error(mb.error);
  applyReceive_(it, cat, mb, dateArg_(req.date), textArg_(req.supplier, 100, 'Dodavatel'), textArg_(req.note, 200, 'Poznámka'));
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// odečte množství (v jednotce skladu) z dávek podle FIFO; vrací { consumed, total }
function consumeFifo_(it, qty) {
  const batches = itemBatches_(it.id);
  const r = Core.fifoConsume(batches, qty);
  if (!r.ok) throw new Error('Skladem je jen ' + Core.fmt(r.available, 3) + '.');
  let total = 0, priced = true;
  r.consumed.forEach(function (x) {
    const b = batches.filter(function (y) { return y.id === x.id; })[0];
    setBatchLeft_(b, b.left - x.q);
    if (b.unitPrice === '') priced = false; else total += x.q * b.unitPrice;
  });
  return { consumed: r.consumed, total: priced ? Core.round2(total) : '' };
}

function applyIssue_(it, cat, qty, note, noteExtra) {
  if (it.stav - qty < -Core.EPS) throw new Error('Skladem je jen ' + Core.fmt(it.stav, 3) + '.');
  const r = consumeFifo_(it, qty);
  it.stav = Core.round6(it.stav - qty);
  if (Math.abs(it.stav) < Core.EPS) it.stav = 0;
  it.updated = now_();
  writeItem_(it, false);
  const unitPrice = r.total === '' ? '' : Core.round6(r.total / qty);
  return log_(it, 'výdej', -qty, it.stav, cat.unit, unitPrice, r.total, { consumed: r.consumed }, [note, noteExtra].filter(Boolean).join(' · '));
}

function issue_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const q = Core.toStockQty(it, cat.unit, req.qty, req.unit);
  if (q.error) throw new Error(q.error);
  const asG = cat.unit === 'ks' && Core.str(req.unit) === 'g';
  applyIssue_(it, cat, q.qty, '', asG ? 'zadáno v g: ' + Core.fmt(Core.parseNumber(req.qty), 3) : '');
  return Object.assign({ ok: true }, itemOut_(it.id));
}

function setStock_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const n = Core.parseNumber(req.count);
  if (isNaN(n) || n < 0 || n > 1e7) throw new Error('Stav musí být číslo od 0.');
  const target = Core.round6(n);
  if (cat.unit === 'ks' && cat.key !== 'vlna' && !Core.isInt(target)) throw new Error('Počet kusů musí být celé číslo.');
  const diff = Core.round6(target - it.stav);
  if (Math.abs(diff) < Core.EPS) return Object.assign({ ok: true }, itemOut_(it.id));
  if (diff > 0) {
    const batchId = appendBatch_(it.id, today_(), { qty: diff, unitPrice: '', total: '' }, '', 'oprava stavu');
    it.stav = target;
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'oprava stavu', diff, it.stav, cat.unit, '', '', { batch: batchId }, '');
  } else {
    const r = consumeFifo_(it, -diff);
    it.stav = target;
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'oprava stavu', diff, it.stav, cat.unit, '', '', { consumed: r.consumed }, '');
  }
  return Object.assign({ ok: true }, itemOut_(it.id));
}

const UNDOABLE = ['naskladnění', 'výdej', 'oprava stavu'];

function undo_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const rows = readLog_().filter(function (x) { return x.item === it.id && UNDOABLE.indexOf(x.action) >= 0; });
  const last = rows[rows.length - 1];
  if (!last) throw new Error('Není co vracet.');
  let detail = {};
  try { detail = JSON.parse(last.detail || '{}'); } catch (e) { detail = {}; }
  const batches = itemBatches_(it.id);
  let newStav = it.stav;
  if (detail.batch) {
    const b = batches.filter(function (x) { return x.id === detail.batch; })[0];
    if (!b) throw new Error('Dávka už neexistuje, vrácení nejde provést.');
    if (Math.abs(b.left - b.qty) > Core.EPS) throw new Error('Dávka už byla částečně spotřebována, vrácení nejde provést.');
    newStav = Core.round6(it.stav - b.qty);
    if (newStav < -Core.EPS) throw new Error('Vrácením by stav klesl pod nulu.');
    sheet_(SH.BATCHES).deleteRow(b.row);
    _batches = null;
  } else if (detail.consumed && detail.consumed.length) {
    let back = 0;
    detail.consumed.forEach(function (x) {
      const b = batches.filter(function (y) { return y.id === x.id; })[0];
      if (!b) throw new Error('Dávka ' + x.id + ' už neexistuje, vrácení nejde provést.');
    });
    detail.consumed.forEach(function (x) {
      const b = readBatches_().filter(function (y) { return y.id === x.id; })[0];
      setBatchLeft_(b, b.left + x.q);
      back += x.q;
    });
    newStav = Core.round6(it.stav + back);
  } else {
    throw new Error('Tento záznam nejde vrátit.');
  }
  it.stav = newStav;
  it.updated = now_();
  writeItem_(it, false);
  sheet_(SH.LOG).getRange(last.row, 5).setValue(last.action + ' (vráceno)');
  log_(it, 'vrácení', Core.round6(-last.change), it.stav, cat.unit, '', '', null, 'vráceno: ' + last.action);
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// ---------- akce: struktura a seznamy ----------

function configOut_() {
  const s = getState_();
  return { categories: s.categories, fields: s.fields, lists: s.lists };
}

function categoryNew_(req) {
  const name = textArg_(req.name, 40, 'Název');
  if (!name) throw new Error('Zadej název kategorie.');
  const unit = req.unit === 'g' ? 'g' : 'ks';
  const key = Core.slugify(name);
  if (!key) throw new Error('Název kategorie obsahuje jen nepovolené znaky.');
  const cats = readRows_(SH.CATS, 5).map(function (r) { return str_(r[0]); });
  if (cats.indexOf(key) >= 0) throw new Error('Taková kategorie už existuje.');
  const order = cats.length + 1;
  sheet_(SH.CATS).appendRow([key, name, unit, order, 'ano']);
  configChanged_();
  return Object.assign({ ok: true, key: key }, configOut_());
}

function fieldNew_(req) {
  const cat = categoryOrFail_(req.cat);
  const name = textArg_(req.name, 40, 'Název');
  if (!name) throw new Error('Zadej název pole.');
  const type = req.type;
  if (Core.FIELD_TYPES.indexOf(type) === -1) throw new Error('Neplatný typ pole.');
  const unit = textArg_(req.unit, 10, 'Jednotka');
  const key = Core.slugify(name);
  if (!key) throw new Error('Název pole obsahuje jen nepovolené znaky.');
  const fields = readFields_();
  if (fields.some(function (x) { return x.cat === cat.key && x.key === key; })) throw new Error('Pole se stejným názvem už v kategorii je.');
  const existing = fields.filter(function (x) { return x.key === key; })[0];
  const probe = { name: existing ? existing.name : name, unit: existing ? existing.unit : unit };
  if (Core.FIXED_HEADERS.indexOf(Core.headerFor(probe)) >= 0) throw new Error('Tento název je vyhrazený. Zvol jiný.');
  let list = '';
  if (type === 'vyber') {
    list = Core.str(req.list) || (cat.key + '_' + key);
    if (!/^[A-Za-z0-9_]{1,60}$/.test(list)) throw new Error('Neplatný název seznamu.');
  }
  const maxOrder = fields.filter(function (x) { return x.cat === cat.key; }).reduce(function (m, x) { return Math.max(m, x.order); }, 0);
  const def = textArg_(req.def, 60, 'Výchozí hodnota');
  sheet_(SH.FIELDS).appendRow([cat.key, key, existing ? existing.name : name, type, list, existing ? existing.unit : unit, req.required === false ? 'ne' : 'ano', def, maxOrder + 1, 'ano']);
  configChanged_();
  const hadCol = cols_().fieldCol[key] !== undefined;
  ensureStructure_();
  _cols = null;
  if (!hadCol && (key === 'hmotnost' || key === 'navin')) fillFormulas_();
  return Object.assign({ ok: true, key: key }, configOut_());
}

function fieldEdit_(req) {
  const fields = readFields_();
  const fd = fields.filter(function (x) { return x.cat === req.cat && x.key === req.key; })[0];
  if (!fd) throw new Error('Pole neexistuje.');
  const sh = sheet_(SH.FIELDS);
  const newName = req.name === undefined ? fd.name : textArg_(req.name, 40, 'Název');
  const newUnit = req.unit === undefined ? fd.unit : textArg_(req.unit, 10, 'Jednotka');
  if (!newName) throw new Error('Zadej název pole.');
  if (newName !== fd.name || newUnit !== fd.unit) {
    const oldHeader = Core.headerFor(fd);
    const newHeader = Core.headerFor({ name: newName, unit: newUnit });
    if (Core.FIXED_HEADERS.indexOf(newHeader) >= 0) throw new Error('Tento název je vyhrazený. Zvol jiný.');
    const hdr = headerRow_(sheet_(SH.ITEMS));
    if (newHeader !== oldHeader && hdr.indexOf(newHeader) >= 0) throw new Error('Sloupec s tímto názvem už existuje.');
    const idx = hdr.indexOf(oldHeader);
    if (idx >= 0) sheet_(SH.ITEMS).getRange(1, idx + 1).setValue(newHeader);
    // název a jednotka jsou společné pro všechny kategorie se stejným klíčem
    fields.filter(function (x) { return x.key === fd.key; }).forEach(function (x) {
      sh.getRange(x.row, 3).setValue(newName);
      sh.getRange(x.row, 6).setValue(newUnit);
    });
  }
  if (req.required !== undefined) sh.getRange(fd.row, 7).setValue(req.required ? 'ano' : 'ne');
  if (req.def !== undefined) sh.getRange(fd.row, 8).setValue(textArg_(req.def, 60, 'Výchozí hodnota'));
  if (req.visible !== undefined) sh.getRange(fd.row, 10).setValue(req.visible ? 'ano' : 'ne');
  configChanged_();
  return Object.assign({ ok: true }, configOut_());
}

function listArg_(name) {
  const l = Core.str(name);
  if (!/^[A-Za-z0-9_]{1,60}$/.test(l)) throw new Error('Neplatný seznam.');
  return l;
}

function listAdd_(req) {
  const list = listArg_(req.list);
  const value = textArg_(req.value, 60, 'Hodnota');
  if (!value) throw new Error('Zadej hodnotu.');
  const known = readFields_().some(function (x) { return x.list === list; }) || (readLists_()[list] !== undefined);
  if (!known) throw new Error('Seznam neexistuje.');
  const cur = readLists_()[list] || [];
  const hit = cur.filter(function (x) { return Core.fold(x) === Core.fold(value); })[0];
  if (!hit) {
    const rows = readRows_(SH.LISTS, 3).filter(function (r) { return str_(r[0]) === list; });
    const order = rows.reduce(function (m, r) { return Math.max(m, Number(r[2]) || 0); }, 0) + 1;
    sheet_(SH.LISTS).appendRow([list, value, order]);
    configChanged_();
  }
  return { ok: true, value: hit || value, lists: readLists_() };
}

function listRemove_(req) {
  const list = listArg_(req.list);
  const value = Core.str(req.value);
  const sh = sheet_(SH.LISTS);
  const rows = readRows_(SH.LISTS, 3);
  let removed = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (str_(rows[i][0]) === list && Core.fold(rows[i][1]) === Core.fold(value)) { sh.deleteRow(i + 2); removed++; }
  }
  if (!removed) throw new Error('Hodnota v seznamu není.');
  configChanged_();
  return { ok: true, lists: readLists_() };
}

// ---------- fotky na Drive ----------

function getFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_FOLDER);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* složka smazána – vytvoříme novou */ }
  }
  const f = DriveApp.createFolder(FOLDER_NAME);
  props.setProperty(PROP_FOLDER, f.getId());
  return f;
}

function savePhoto_(dataUrl, id) {
  const m = /^data:(image\/jpeg|image\/png|image\/webp);base64,(.+)$/.exec(String(dataUrl));
  if (!m) throw new Error('Nepodporovaný formát fotky.');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error('Fotka je příliš velká.');
  const ext = m[1] === 'image/png' ? 'png' : (m[1] === 'image/webp' ? 'webp' : 'jpg');
  const blob = Utilities.newBlob(bytes, m[1], String(id).replace(/[^\w-]/g, '_') + '_' + Date.now() + '.' + ext);
  const file = getFolder_().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

function trashPhoto_(fotoId) {
  try { DriveApp.getFileById(fotoId).setTrashed(true); } catch (e) { /* už neexistuje */ }
}
