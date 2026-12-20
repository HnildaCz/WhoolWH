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
  BATCHES: 'Dávky', LOG: 'Pohyby', SETTINGS: 'Nastavení',
  PRODUCTS: 'Produkty', RECIPE: 'Složení', VERSIONS: 'Verze produktů', PISSUES: 'Výdeje produktů', MANUALS: 'Návody', LOCATIONS: 'Umístění'
};
const FIXED_KEYS = ['id', 'cat', 'ean', 'stav', 'min', 'foto', 'g', 'm', 'created', 'updated'];
const CAT_HEADERS = ['Klíč', 'Název', 'Jednotka', 'Pořadí', 'Aktivní', 'Další jednotky'];
const ALTS_HEADER = 'Další jednotky';
const FIELD_HEADERS = ['Kategorie', 'Klíč', 'Název', 'Typ', 'Seznam', 'Jednotka', 'Povinné', 'Výchozí', 'Pořadí', 'Viditelné'];
const LIST_HEADERS = ['Seznam', 'Hodnota', 'Pořadí'];
const BATCH_HEADERS = ['ID dávky', 'ID položky', 'Datum', 'Množství původně', 'Množství zbývá', 'Cena za jednotku s DPH', 'Cena celkem s DPH', 'Dodavatel', 'Poznámka'];
const LOG_HEADERS = ['Čas', 'ID položky', 'Kategorie', 'Popis položky', 'Akce', 'Změna', 'Nový stav', 'Jednotka', 'Cena/jedn.', 'Cena celkem', 'Spotřebované dávky', 'Poznámka'];
const SETTINGS_HEADERS = ['Klíč', 'Hodnota'];
const PRODUCT_HEADERS = ['ID', 'Název', 'Poznámka', 'Hodiny práce', 'Hodinová sazba (přepsaná)', 'Fotky', 'Vytvořeno', 'Upraveno'];
const RECIPE_HEADERS = ['ID produktu', 'ID položky', 'Množství', 'Jednotka'];
const VERSION_HEADERS = ['Čas', 'ID produktu', 'Verze', 'Změna', 'Data'];
const PISSUE_HEADERS = ['ID výdeje', 'Čas', 'ID produktu', 'Název', 'Kusů', 'Materiál/ks', 'Práce/ks', 'Náklady/ks', 'Náklady celkem', 'Prodejní cena/ks', 'Prodejní cena celkem', 'Stav', 'Detail'];
const MANUAL_HEADERS = ['ID', 'ID produktu', 'Název souboru', 'ID souboru na Disku', 'Velikost (B)', 'Přidáno'];
const LOC_HEADERS = ['ID', 'Název'];
const DEFAULT_LOCATIONS = ['Skříň obývák', 'Skříň ložnice'];
const BATCH_LOC_HEADER = 'Umístění';
const LOC_NAME_MAX = 40;
const RATE_KEY = 'Hodinová sazba';
const RESERVE_KEY = 'Rezerva materiálu (%)';
const MAX_PRODUCT_PHOTOS = 5;

const FOLDER_NAME = 'Sklad vlny - fotky';
const PROP_FOLDER = 'FOTO_FOLDER_ID';
const MANUAL_FOLDER_NAME = 'Sklad vlny - návody';
const PROP_MANUAL_FOLDER = 'MANUAL_FOLDER_ID';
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

  makeSheet_(SH.CATS, CAT_HEADERS, Core.DEFAULT_CATEGORIES.map(function (c, i) { return [c.key, c.name, c.unit, i + 1, 'ano', Core.stringifyAlts(Core.DEFAULT_ALTS[c.key] || [])]; }), [1, 2, 3, 5, 6]);
  ensureAltsColumn_();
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
  makeSheet_(SH.PRODUCTS, PRODUCT_HEADERS, [], [1, 2, 3, 6, 7, 8]);
  makeSheet_(SH.RECIPE, RECIPE_HEADERS, [], [1, 2, 4]);
  makeSheet_(SH.VERSIONS, VERSION_HEADERS, [], [1, 2, 4, 5]);
  makeSheet_(SH.PISSUES, PISSUE_HEADERS, [], [1, 2, 3, 4, 12, 13]);
  makeSheet_(SH.MANUALS, MANUAL_HEADERS, [], [1, 2, 3, 4, 6]);
  ensureLocationsSheet_();
  ensureRateSetting_();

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

// starší list Kategorie nemá sloupec „Další jednotky“: přidá ho a vlně dá původní jednotky (g, m)
function ensureAltsColumn_() {
  const sh = sheet_(SH.CATS);
  if (str_(sh.getRange(1, 6).getValue()) === ALTS_HEADER) return false;
  sh.getRange(1, 6).setValue(ALTS_HEADER).setFontWeight('bold');
  sh.getRange(1, 6, sh.getMaxRows(), 1).setNumberFormat('@');
  const last = sh.getLastRow();
  if (last >= 2) {
    const keys = sh.getRange(2, 1, last - 1, 1).getValues();
    keys.forEach(function (k, i) {
      const def = Core.DEFAULT_ALTS[str_(k[0])];
      if (def) sh.getRange(i + 2, 6).setValue(Core.stringifyAlts(def));
    });
  }
  _cfg = null;
  return true;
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
    case 'batchPrice': return batchPrice_(req);
    case 'issue': return issue_(req);
    case 'setStock': return setStock_(req);
    case 'undo': return undo_(req);
    case 'categoryNew': return categoryNew_(req);
    case 'categoryDelete': return categoryDelete_(req);
    case 'categoryAltsSet': return categoryAltsSet_(req);
    case 'fieldNew': return fieldNew_(req);
    case 'fieldEdit': return fieldEdit_(req);
    case 'listAdd': return listAdd_(req);
    case 'fieldDelete': return fieldDelete_(req);
    case 'listRemove': return listRemove_(req);
    case 'productCreate': return productCreate_(req);
    case 'productUpdate': return productUpdate_(req);
    case 'productDelete': return productDelete_(req);
    case 'productIssue': return productIssue_(req);
    case 'productUndo': return productUndo_(req);
    case 'productHistory': return productHistory_(req);
    case 'sales': return sales_();
    case 'move': return moveStock_(req);
    case 'locationAdd': return locationAdd_(req);
    case 'locationRename': return locationRename_(req);
    case 'locationDelete': return locationDelete_(req);
    case 'locationMove': return locationMove_(req);
    case 'manualAdd': return manualAdd_(req);
    case 'manualDelete': return manualDelete_(req);
    case 'settingsSet': return settingsSet_(req);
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
let _prods = null;    // produkty (cache za požadavek)
let _mans = null;     // návody (cache za požadavek)
let _locs = null;     // umístění (cache za požadavek)
let _lp = null;       // ceny posledních dávek (cache za požadavek)
let _struct = false;  // záhlaví listu Položky už bylo zkontrolováno

function resetCaches_() { _ss = null; _shCache = {}; _cols = null; _tz = null; _cfg = null; _items = null; _batches = null; _prods = null; _mans = null; _locs = null; _lp = null; _struct = false; }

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
  const hasAlts = str_(sheet_(SH.CATS).getRange(1, 6).getValue()) === ALTS_HEADER;
  return readRows_(SH.CATS, 6).map(function (r, i) {
    const key = str_(r[0]);
    // bez sloupce „Další jednotky“ (starý list před spuštěním setup) platí výchozí jednotky vlny
    const alts = hasAlts ? Core.parseAlts(str_(r[5])) : (Core.DEFAULT_ALTS[key] || []);
    return { row: i + 2, key: key, name: str_(r[1]), unit: Core.normalizeUnit(str_(r[2])) || 'ks', order: Number(r[3]) || 0, active: str_(r[4]) === '' || isYes_(r[4]), alts: alts };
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

function altsForCat_(catKey) {
  const c = readCategories_().filter(function (x) { return x.key === catKey; })[0];
  return c ? c.alts : [];
}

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
  it.alts = altsForCat_(it.cat);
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
  const lp = lastPrices_()[it.id];
  return { id: it.id, cat: it.cat, ean: it.ean, stav: it.stav, min: it.min, foto: it.foto, vals: it.vals, created: it.created, updated: it.updated, alts: it.alts || [], g: t.g, m: t.m, lastPrice: lp === undefined ? '' : lp };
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
  _batches = readRows_(SH.BATCHES, 10).map(function (r, i) {
    return {
      row: i + 2, id: str_(r[0]), item: str_(r[1]), date: str_(r[2]).slice(0, 10), qty: Number(r[3]) || 0, left: Number(r[4]) || 0,
      unitPrice: r[5] === '' ? '' : Number(r[5]), total: r[6] === '' ? '' : Number(r[6]), supplier: str_(r[7]), note: str_(r[8]), loc: effLoc_(str_(r[9]))
    };
  }).filter(function (b) { return b.id !== ''; });
  return _batches;
}

// cena za jednotku z poslední dávky každé položky (i vyčerpané), pro výpočet ceny při stavu 0
function lastPrices_() {
  const all = readBatches_();
  if (_lp && _lp.src === all) return _lp.map;
  const best = {};
  all.forEach(function (x) {
    if (x.unitPrice === '') return;
    const cur = best[x.item];
    if (!cur || x.date > cur.date || (x.date === cur.date && Core.idNumber(x.id) > Core.idNumber(cur.id))) best[x.item] = x;
  });
  const map = {};
  Object.keys(best).forEach(function (k) { map[k] = best[k].unitPrice; });
  _lp = { src: all, map: map };
  return map;
}

function publicBatch_(b) {
  return { id: b.id, item: b.item, date: b.date, qty: b.qty, left: b.left, unitPrice: b.unitPrice, total: b.total, supplier: b.supplier, note: b.note, loc: b.loc };
}

function itemBatches_(itemId) {
  return readBatches_().filter(function (b) { return b.item === itemId; });
}

function appendBatch_(itemId, date, mb, supplier, note, loc) {
  const all = readBatches_();
  const id = allocId_('D', all.map(function (b) { return b.id; }));
  sheet_(SH.BATCHES).appendRow([id, itemId, date, mb.qty, mb.qty, mb.unitPrice === '' ? '' : mb.unitPrice, mb.total === '' ? '' : mb.total, supplier, note, loc || '']);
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
    categories: readCategories_().map(function (c) { return { key: c.key, name: c.name, unit: c.unit, alts: c.alts }; }),
    fields: fields.map(function (x) { return { cat: x.cat, key: x.key, name: x.name, type: x.type, list: x.list, unit: x.unit, required: x.required, def: x.def, order: x.order, visible: x.visible }; }),
    lists: readLists_(),
    items: readItems_().map(publicItem_),
    batches: readBatches_().filter(function (b) { return b.left > 0; }).map(publicBatch_),
    products: readProducts_().map(publicProduct_),
    locations: publicLocations_(),
    settings: { rate: readRate_(), reserve: readReserve_() }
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
  if (req.initial && (Core.str(req.initial.qty) !== '' || (Array.isArray(req.initial.parts) && req.initial.parts.length))) {
    const probe = { cat: cat.key, vals: prep.vals, alts: cat.alts };
    const iu = Core.str(req.initial.unit) || cat.unit;
    const rp = receiveParts_(probe, cat, iu, Object.assign({}, req.initial));
    const mb = Core.makeBatch(cat.unit, rp.total, req.initial.price, req.initial.priceTotal, iu !== cat.unit);
    if (mb.error) throw new Error(mb.error);
    init = { parts: rp.parts, mb: mb, date: dateArg_(req.initial.date), supplier: textArg_(req.initial.supplier, 100, 'Dodavatel'), note: addedInNote_(textArg_(req.initial.note, 200, 'Poznámka'), cat.unit, iu, Array.isArray(req.initial.parts) && req.initial.parts.length ? req.initial.parts.reduce(function (a, x) { return a + (Core.parseNumber(x.qty) || 0); }, 0) : req.initial.qty) };
  }
  const all = readItems_();
  const id = allocId_('P', all.map(function (x) { return x.id; }));
  let foto = '';
  if (req.photo) foto = savePhoto_(req.photo, id);
  const ts = now_();
  const it = { row: 0, id: id, cat: cat.key, ean: prep.ean, stav: 0, min: mn.min, foto: foto, vals: prep.vals, created: ts, updated: ts };
  writeItem_(it, true);
  log_(it, 'založení', 0, 0, cat.unit, '', '', null, '');
  if (init) applyReceive_(it, cat, init.mb, init.date, init.supplier, init.note, init.parts);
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
  const using = readProducts_().filter(function (p) {
    return p.lines.some(function (l) { return l.item === it.id; });
  });
  if (using.length) {
    throw new Error('Položka je použita v produktu: ' + using.slice(0, 3).map(function (p) { return p.id + ' ' + p.name; }).join(', ') + (using.length > 3 ? ' a dalších' : '') + '. Nejdřív ji odeber ze složení, nebo ji jen vyskladni.');
  }
  log_(it, 'smazání', -it.stav, 0, cat.unit, '', '', null, '');
  sheet_(SH.ITEMS).deleteRow(it.row);
  _items = null;
  if (it.foto) trashPhoto_(it.foto);
  return { ok: true, deleted: it.id };
}

// ---------- akce: pohyby zásob ----------

// rozdělení příjmu do umístění: parts [{ loc, qty }] (qty v jednotce ru) nebo jedno umístění req.loc, jinak hlavní
function receiveParts_(it, cat, ru, req) {
  const locs = readLocations_();
  if (!locs.length) throw new Error('Nejdřív přidej aspoň jedno umístění v Nastavení.');
  const raw = Array.isArray(req.parts) && req.parts.length ? req.parts : [{ loc: req.loc !== undefined && req.loc !== '' ? req.loc : locs[0].id, qty: req.qty }];
  const seen = {};
  const parts = raw.map(function (x) {
    const loc = Core.str(x.loc);
    if (!locs.some(function (l) { return l.id === loc; })) throw new Error('Vyber platné umístění.');
    if (seen[loc]) throw new Error('Umístění „' + locName_(loc) + '“ je vybrané dvakrát.');
    seen[loc] = true;
    const q = Core.toStockQty(it, cat.unit, x.qty, ru);
    if (q.error) throw new Error(q.error);
    if (q.qty <= 0) throw new Error('Množství v každém umístění musí být větší než 0.');
    return { loc: loc, qty: q.qty };
  });
  const total = Core.round6(parts.reduce(function (a, x) { return a + x.qty; }, 0));
  return { parts: parts, total: total };
}

function locNote_(parts) {
  return 'umístění: ' + parts.map(function (x) { return parts.length > 1 ? locName_(x.loc) + ' ' + Core.fmt(x.qty, 3) : locName_(x.loc); }).join(', ');
}

function applyReceive_(it, cat, mb, date, supplier, note, parts) {
  const ps = parts && parts.length ? parts : [{ loc: (readLocations_()[0] || { id: '' }).id, qty: mb.qty }];
  const ids = [];
  let rest = mb.total;
  ps.forEach(function (x, i) {
    let tot = '';
    if (mb.total !== '') {
      tot = i === ps.length - 1 ? Core.round2(rest) : Core.round2(mb.total * x.qty / mb.qty);
      rest = Core.round2(rest - tot);
    }
    ids.push(appendBatch_(it.id, date, { qty: x.qty, unitPrice: mb.unitPrice, total: tot }, supplier, note, x.loc));
  });
  it.stav = Core.round6(it.stav + mb.qty);
  it.updated = now_();
  writeItem_(it, false);
  const logNote = [supplier, note, locNote_(ps)].filter(Boolean).join(' · ');
  return log_(it, 'naskladnění', mb.qty, it.stav, cat.unit, mb.unitPrice, mb.total, ids.length === 1 ? { batch: ids[0] } : { batches: ids }, logNote);
}

// poznámka k dávce, když se přijímá v jiné jednotce než hlavní („zadáno v g: 90“)
function addedInNote_(note, mainUnit, unit, qty) {
  if (!unit || unit === mainUnit) return note;
  const t = 'zadáno v ' + unit + ': ' + Core.fmt(Core.parseNumber(qty), 3);
  return note ? note + ' · ' + t : t;
}

function receive_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const ru = Core.str(req.unit) || cat.unit;
  const rp = receiveParts_(it, cat, ru, req);
  const mb = Core.makeBatch(cat.unit, rp.total, req.price, req.priceTotal, ru !== cat.unit);
  if (mb.error) throw new Error(mb.error);
  const enteredQty = Array.isArray(req.parts) && req.parts.length ? req.parts.reduce(function (a, x) { return a + (Core.parseNumber(x.qty) || 0); }, 0) : req.qty;
  applyReceive_(it, cat, mb, dateArg_(req.date), textArg_(req.supplier, 100, 'Dodavatel'), addedInNote_(textArg_(req.note, 200, 'Poznámka'), cat.unit, ru, enteredQty), rp.parts);
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// úprava ceny za jednotku u dávky, která je ještě na skladě; platí jen pro zbylou zásobu a další výdeje (dřívější výdeje se nemění)
function setBatchPrice_(b, unitPrice, total) {
  sheet_(SH.BATCHES).getRange(b.row, 6, 1, 2).setValues([[unitPrice, total]]);
  _batches = null;
}

function batchPrice_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const b = itemBatches_(it.id).filter(function (x) { return x.id === Core.str(req.batch); })[0];
  if (!b) throw new Error('Dávka neexistuje.');
  if (!(b.left > Core.EPS)) throw new Error('Dávka je už spotřebovaná, cenu nejde měnit.');
  const p = Core.validateUnitPrice(req.price);
  if (p.error) throw new Error(p.error);
  const total = Core.round2(p.price * b.qty);
  const old = { unitPrice: b.unitPrice, total: b.total };
  setBatchPrice_(b, p.price, total);
  it.updated = now_();
  writeItem_(it, false);
  const fmtP = function (x) { return x === '' ? 'bez ceny' : Core.fmt(x, 4) + ' Kč/' + cat.unit; };
  log_(it, 'úprava ceny', 0, it.stav, cat.unit, p.price, total, { batch: b.id, old: old }, 'dávka ' + b.id + ': ' + fmtP(old.unitPrice) + ' → ' + fmtP(p.price));
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// odečte množství (v jednotce skladu) z dávek podle FIFO (loc: jen z daného umístění, '' = nezatříděno); vrací { consumed, total }
function consumeFifo_(it, qty, loc) {
  let batches = itemBatches_(it.id);
  if (loc !== undefined) batches = batches.filter(function (b) { return b.loc === loc; });
  const r = Core.fifoConsume(batches, qty);
  if (!r.ok) throw new Error((loc !== undefined ? 'V umístění „' + locName_(loc) + '“ je jen ' : 'Skladem je jen ') + Core.fmt(r.available, 3) + '.');
  let total = 0, priced = true;
  r.consumed.forEach(function (x) {
    const b = batches.filter(function (y) { return y.id === x.id; })[0];
    setBatchLeft_(b, b.left - x.q);
    if (b.unitPrice === '') priced = false; else total += x.q * b.unitPrice;
  });
  return { consumed: r.consumed, total: priced ? Core.round2(total) : '' };
}

// stav položky po umístěních: { idUmístění: množství }
function stockByLoc_(itemId) {
  const m = {};
  itemBatches_(itemId).forEach(function (b) { if (b.left > 0) m[b.loc] = Core.round6((m[b.loc] || 0) + b.left); });
  return m;
}

// zkontroluje rozpis odběru po umístěních (parts [{ loc, q }], q v jednotce skladu) proti zásobě a potřebě; poslední díl dorovná zaokrouhlení
function checkParts_(it, parts, need) {
  if (!Array.isArray(parts) || !parts.length) throw new Error('Vyber umístění, odkud se materiál vezme.');
  const have = stockByLoc_(it.id);
  const seen = {};
  const out = parts.map(function (x) {
    const loc = Core.str(x.loc);
    if (seen[loc]) throw new Error('Umístění „' + locName_(loc) + '“ je vybrané dvakrát.');
    seen[loc] = true;
    const q = Core.round6(Number(x.q));
    if (!isFinite(q) || q <= 0) throw new Error('Množství v umístění musí být větší než 0.');
    return { loc: loc, q: q };
  });
  const sum = Core.round6(out.reduce(function (a, x) { return a + x.q; }, 0));
  if (Math.abs(sum - need) > 1e-4) throw new Error('Rozpis po umístěních (' + Core.fmt(sum, 3) + ') nesedí s množstvím (' + Core.fmt(need, 3) + ').');
  const diff = Core.round6(need - out.slice(0, -1).reduce(function (a, x) { return a + x.q; }, 0));
  out[out.length - 1].q = diff;
  out.forEach(function (x) {
    if (x.q - (have[x.loc] || 0) > Core.EPS) throw new Error('V umístění „' + locName_(x.loc) + '“ je jen ' + Core.fmt(have[x.loc] || 0, 3) + ', požadováno ' + Core.fmt(x.q, 3) + '.');
  });
  return out;
}

function partsNote_(parts) {
  return 'z: ' + parts.map(function (x) { return locName_(x.loc) + ' ' + Core.fmt(x.q, 3); }).join(', ');
}

// parts: už zkontrolovaný rozpis, nebo null (FIFO přes všechna umístění)
function applyIssue_(it, cat, qty, note, noteExtra, action, detailExtra, parts) {
  if (it.stav - qty < -Core.EPS) throw new Error('Skladem je jen ' + Core.fmt(it.stav, 3) + '.');
  let r;
  if (parts) {
    r = { consumed: [], total: 0 };
    let priced = true;
    parts.forEach(function (x) {
      const c = consumeFifo_(it, x.q, x.loc);
      r.consumed = r.consumed.concat(c.consumed);
      if (c.total === '') priced = false; else r.total += c.total;
    });
    r.total = priced ? Core.round2(r.total) : '';
  } else {
    r = consumeFifo_(it, qty);
  }
  it.stav = Core.round6(it.stav - qty);
  if (Math.abs(it.stav) < Core.EPS) it.stav = 0;
  it.updated = now_();
  writeItem_(it, false);
  const unitPrice = r.total === '' ? '' : Core.round6(r.total / qty);
  const row = log_(it, action || 'výdej', -qty, it.stav, cat.unit, unitPrice, r.total, Object.assign({ consumed: r.consumed }, detailExtra || {}), [note, noteExtra, parts ? partsNote_(parts) : ''].filter(Boolean).join(' · '));
  return { row: row, total: r.total };
}

function issue_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const asU = Core.str(req.unit) && Core.str(req.unit) !== cat.unit ? Core.str(req.unit) : '';
  let qty, parts = null, entered = req.qty;
  if (Array.isArray(req.parts) && req.parts.length) {
    parts = req.parts.map(function (x) {
      const q = Core.toStockQty(it, cat.unit, x.qty, req.unit);
      if (q.error) throw new Error(q.error);
      return { loc: x.loc, q: q.qty };
    });
    qty = Core.round6(parts.reduce(function (a, x) { return a + x.q; }, 0));
    entered = req.parts.reduce(function (a, x) { return a + (Core.parseNumber(x.qty) || 0); }, 0);
    parts = checkParts_(it, parts, qty);
  } else {
    const q = Core.toStockQty(it, cat.unit, req.qty, req.unit);
    if (q.error) throw new Error(q.error);
    qty = q.qty;
  }
  applyIssue_(it, cat, qty, '', asU ? 'zadáno v ' + asU + ': ' + Core.fmt(Core.parseNumber(entered), 3) : '', undefined, undefined, parts);
  return Object.assign({ ok: true }, itemOut_(it.id));
}

function setStock_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const n = Core.parseNumber(req.count);
  if (isNaN(n) || n < 0 || n > 1e7) throw new Error('Stav musí být číslo od 0.');
  const target = Core.round6(n);
  if (cat.unit === 'ks' && !Core.altsOf(it).length && !Core.isInt(target)) throw new Error('Počet kusů musí být celé číslo.');
  const hasLoc = req.loc !== undefined && req.loc !== null;
  const loc = hasLoc ? Core.str(req.loc) : undefined;
  if (hasLoc && loc !== '' && !readLocations_().some(function (l) { return l.id === loc; })) throw new Error('Vyber platné umístění.');
  const current = hasLoc ? (stockByLoc_(it.id)[loc] || 0) : it.stav;
  const diff = Core.round6(target - current);
  if (Math.abs(diff) < Core.EPS) return Object.assign({ ok: true }, itemOut_(it.id));
  const where = hasLoc ? 'umístění: ' + locName_(loc) : '';
  if (diff > 0) {
    const dest = hasLoc ? loc : (readLocations_()[0] || { id: '' }).id;
    if (dest === '') throw new Error('Do „Nezatříděno“ se přidávat nedá, vyber umístění.');
    const batchId = appendBatch_(it.id, today_(), { qty: diff, unitPrice: '', total: '' }, '', 'oprava stavu', dest);
    it.stav = Core.round6(it.stav + diff);
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'oprava stavu', diff, it.stav, cat.unit, '', '', { batch: batchId }, where || 'umístění: ' + locName_(dest));
  } else {
    const r = consumeFifo_(it, -diff, loc);
    it.stav = Core.round6(it.stav + diff);
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'oprava stavu', diff, it.stav, cat.unit, '', '', { consumed: r.consumed }, where);
  }
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// přesun zásoby mezi umístěními; req: { id, from ('' = nezatříděno), to, qty, unit }
function moveStock_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const locs = readLocations_();
  const from = Core.str(req.from), to = Core.str(req.to);
  if (!locs.some(function (l) { return l.id === to; })) throw new Error('Vyber cílové umístění.');
  if (from === to) throw new Error('Zdrojové a cílové umístění jsou stejné.');
  if (from !== '' && !locs.some(function (l) { return l.id === from; })) throw new Error('Vyber platné zdrojové umístění.');
  const q = Core.toStockQty(it, cat.unit, req.qty, req.unit);
  if (q.error) throw new Error(q.error);
  if (q.qty <= 0) throw new Error('Množství musí být větší než 0.');
  const batches = itemBatches_(it.id).filter(function (b) { return b.loc === from; });
  const r = Core.fifoConsume(batches, q.qty);
  if (!r.ok) throw new Error('V umístění „' + locName_(from) + '“ je jen ' + Core.fmt(r.available, 3) + '.');
  const moves = [];
  r.consumed.forEach(function (x) {
    const b = batches.filter(function (y) { return y.id === x.id; })[0];
    if (Math.abs(b.left - x.q) < Core.EPS) {
      sheet_(SH.BATCHES).getRange(b.row, 10).setValue(to);
      b.loc = to;
      moves.push({ batch: b.id, q: x.q });
    } else {
      setBatchLeft_(b, b.left - x.q);
      const total = b.unitPrice === '' ? '' : Core.round2(b.unitPrice * x.q);
      const nid = appendBatch_(it.id, b.date, { qty: x.q, unitPrice: b.unitPrice, total: total }, b.supplier, b.note, to);
      moves.push({ batch: b.id, to: nid, q: x.q });
    }
  });
  _batches = null;
  it.updated = now_();
  writeItem_(it, false);
  log_(it, 'přesun', 0, it.stav, cat.unit, '', '', { moves: moves, from: from, to: to, q: q.qty }, locName_(from) + ' → ' + locName_(to) + ': ' + Core.fmt(q.qty, 3));
  return Object.assign({ ok: true }, itemOut_(it.id));
}

// ---------- umístění ----------

function ensureLocationsSheet_() {
  if (!ss_().getSheetByName(SH.LOCATIONS)) {
    const rows = DEFAULT_LOCATIONS.map(function (n, i) { return ['U-' + ('000' + (i + 1)).slice(-4), n]; });
    makeSheet_(SH.LOCATIONS, LOC_HEADERS, rows, [1, 2]);
    PropertiesService.getScriptProperties().setProperty('SEQ_U', String(rows.length));
    _shCache = {};
  }
  const bs = ss_().getSheetByName(SH.BATCHES);
  if (bs && Core.str(bs.getRange(1, 10).getValue()) === '') bs.getRange(1, 10).setValue(BATCH_LOC_HEADER).setFontWeight('bold');
}

function readLocations_() {
  if (_locs) return _locs;
  ensureLocationsSheet_();
  _locs = readRows_(SH.LOCATIONS, 2).map(function (r, i) {
    return { row: i + 2, id: str_(r[0]), name: str_(r[1]) };
  }).filter(function (l) { return l.id !== '' && l.name !== ''; });
  return _locs;
}

// umístění dávky: známé ID, jinak '' (nezatříděno) – i když řádek umístění někdo ve Sheetu smazal
function effLoc_(raw) {
  const id = Core.str(raw);
  if (id === '') return '';
  return (_locs || readLocations_()).some(function (l) { return l.id === id; }) ? id : '';
}

function locName_(id) {
  const l = readLocations_().filter(function (x) { return x.id === id; })[0];
  return l ? l.name : 'Nezatříděno';
}

function publicLocations_() {
  return readLocations_().map(function (l) { return { id: l.id, name: l.name }; });
}

function locNameArg_(v, excludeId) {
  const name = Core.str(v).replace(/\s+/g, ' ');
  if (!name) throw new Error('Zadej název umístění.');
  if (name.length > LOC_NAME_MAX) throw new Error('Název umístění může mít nejvýš ' + LOC_NAME_MAX + ' znaků.');
  if (Core.fold(name) === Core.fold('Nezatříděno')) throw new Error('Tento název je vyhrazený pro zásobu bez umístění.');
  if (readLocations_().some(function (l) { return l.id !== excludeId && Core.fold(l.name) === Core.fold(name); })) throw new Error('Umístění s tímto názvem už existuje.');
  return name;
}

function locationAdd_(req) {
  const name = locNameArg_(req.name, '');
  const id = allocId_('U', readLocations_().map(function (l) { return l.id; }));
  sheet_(SH.LOCATIONS).appendRow([id, name]);
  _locs = null; _batches = null;
  return { ok: true, locations: publicLocations_() };
}

function locationRename_(req) {
  const l = readLocations_().filter(function (x) { return x.id === Core.str(req.id); })[0];
  if (!l) throw new Error('Umístění neexistuje.');
  const name = locNameArg_(req.name, l.id);
  sheet_(SH.LOCATIONS).getRange(l.row, 2).setValue(name);
  _locs = null;
  return { ok: true, locations: publicLocations_() };
}

function locationDelete_(req) {
  const locs = readLocations_();
  const l = locs.filter(function (x) { return x.id === Core.str(req.id); })[0];
  if (!l) throw new Error('Umístění neexistuje.');
  const used = readBatches_().filter(function (b) { return b.loc === l.id && b.left > 0; });
  if (used.length) {
    const n = {};
    used.forEach(function (b) { n[b.item] = true; });
    throw new Error('V umístění „' + l.name + '“ je zásoba (' + Object.keys(n).length + ' položek). Nejdřív ji přesuň jinam.');
  }
  if (locs.length <= 1) throw new Error('Musí zůstat aspoň jedno umístění.');
  sheet_(SH.LOCATIONS).deleteRow(l.row);
  _locs = null; _batches = null;
  return { ok: true, locations: publicLocations_() };
}

// přesune umístění v seznamu o jedno nahoru/dolů (první = hlavní)
function locationMove_(req) {
  const locs = readLocations_();
  const i = locs.map(function (x) { return x.id; }).indexOf(Core.str(req.id));
  if (i < 0) throw new Error('Umístění neexistuje.');
  const j = req.dir === 'up' ? i - 1 : (req.dir === 'down' ? i + 1 : -1);
  if (j < 0 || j >= locs.length) return { ok: true, locations: publicLocations_() };
  const sh = sheet_(SH.LOCATIONS);
  sh.getRange(locs[i].row, 1, 1, 2).setValues([[locs[j].id, locs[j].name]]);
  sh.getRange(locs[j].row, 1, 1, 2).setValues([[locs[i].id, locs[i].name]]);
  _locs = null;
  return { ok: true, locations: publicLocations_() };
}

const UNDOABLE = ['naskladnění', 'výdej', 'oprava stavu', 'přesun', 'úprava ceny'];

function undo_(req) {
  const it = findItem_(req.id);
  if (!it) throw new Error('Položka neexistuje.');
  const cat = categoryOrFail_(it.cat);
  const rows = readLog_().filter(function (x) { return x.item === it.id && (UNDOABLE.indexOf(x.action) >= 0 || x.action === PRODUCT_ISSUE_ACTION); });
  const last = rows[rows.length - 1];
  if (!last) throw new Error('Není co vracet.');
  if (last.action === PRODUCT_ISSUE_ACTION) throw new Error('Poslední operací je výdej produktu. Vrať ho v detailu produktu.');
  let detail = {};
  try { detail = JSON.parse(last.detail || '{}'); } catch (e) { detail = {}; }
  const batches = itemBatches_(it.id);
  let newStav = it.stav;
  const addedIds = detail.batches || (detail.batch ? [detail.batch] : []);
  if (last.action === 'úprava ceny') {
    // vrácení úpravy ceny: dávce se vrátí původní cena (dávka musí být ještě na skladě)
    const b = batches.filter(function (x) { return x.id === detail.batch; })[0];
    if (!b || !(b.left > Core.EPS) || !detail.old) throw new Error('Dávka už neexistuje nebo je spotřebovaná, vrácení nejde provést.');
    const ou = detail.old.unitPrice === undefined || detail.old.unitPrice === null ? '' : detail.old.unitPrice;
    const ot = detail.old.total === undefined || detail.old.total === null ? '' : detail.old.total;
    setBatchPrice_(b, ou, ot);
    sheet_(SH.LOG).getRange(last.row, 5).setValue(last.action + ' (vráceno)');
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'vrácení', 0, it.stav, cat.unit, '', '', null, 'vráceno: úprava ceny dávky ' + b.id);
    return Object.assign({ ok: true }, itemOut_(it.id));
  }
  if (last.action === 'přesun') {
    // vrácení přesunu: celé dávky se vrátí do původního místa, rozdělené se slijí zpět do zdrojové dávky
    const from = Core.str(detail.from);
    const mv = detail.moves || [];
    if (!mv.length) throw new Error('Tento záznam nejde vrátit.');
    if (from !== '' && !readLocations_().some(function (l) { return l.id === from; })) throw new Error('Původní umístění už neexistuje, vrácení nejde provést.');
    const cur = readBatches_();
    const find = function (id) { return cur.filter(function (y) { return y.id === id; })[0]; };
    mv.forEach(function (x) {
      const b = find(x.batch);
      if (!b) throw new Error('Dávka ' + x.batch + ' už neexistuje, vrácení nejde provést.');
      if (x.to) {
        const n = find(x.to);
        if (!n || Math.abs(n.left - n.qty) > Core.EPS || Math.abs(n.qty - x.q) > Core.EPS) throw new Error('Přesunutá zásoba už byla použita, vrácení nejde provést.');
      } else if (Math.abs(b.left - x.q) > Core.EPS || b.loc !== Core.str(detail.to)) {
        throw new Error('Přesunutá zásoba už byla použita, vrácení nejde provést.');
      }
    });
    const toDelete = [];
    mv.forEach(function (x) {
      const b = find(x.batch);
      if (x.to) {
        setBatchLeft_(b, Core.round6(b.left + x.q));
        toDelete.push(find(x.to));
      } else {
        sheet_(SH.BATCHES).getRange(b.row, 10).setValue(from);
      }
    });
    toDelete.sort(function (a, b) { return b.row - a.row; }).forEach(function (b) { sheet_(SH.BATCHES).deleteRow(b.row); });
    _batches = null;
    sheet_(SH.LOG).getRange(last.row, 5).setValue(last.action + ' (vráceno)');
    it.updated = now_();
    writeItem_(it, false);
    log_(it, 'vrácení', 0, it.stav, cat.unit, '', '', null, 'vráceno: přesun ' + locName_(from) + ' ← ' + locName_(Core.str(detail.to)));
    return Object.assign({ ok: true }, itemOut_(it.id));
  }
  if (addedIds.length) {
    const bs = addedIds.map(function (id) {
      const b = batches.filter(function (x) { return x.id === id; })[0];
      if (!b) throw new Error('Dávka už neexistuje, vrácení nejde provést.');
      if (Math.abs(b.left - b.qty) > Core.EPS) throw new Error('Dávka už byla částečně spotřebována nebo přesunuta, vrácení nejde provést.');
      return b;
    });
    const qty = Core.round6(bs.reduce(function (a, b) { return a + b.qty; }, 0));
    newStav = Core.round6(it.stav - qty);
    if (newStav < -Core.EPS) throw new Error('Vrácením by stav klesl pod nulu.');
    bs.slice().sort(function (a, b) { return b.row - a.row; }).forEach(function (b) { sheet_(SH.BATCHES).deleteRow(b.row); });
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

// ---------- produkty (krok 2) ----------

const PRODUCT_ISSUE_ACTION = 'výdej produktu';

function unitsMap_() {
  const m = {};
  readCategories_().forEach(function (c) { m[c.key] = c.unit; });
  return m;
}

function itemsById_() {
  const m = {};
  readItems_().forEach(function (it) { m[it.id] = it; });
  return m;
}

function batchesByItem_() {
  const m = {};
  readBatches_().forEach(function (b) {
    if (b.left > 0) (m[b.item] = m[b.item] || []).push(b);
  });
  return m;
}

function readSetting_(key) {
  const rows = readRows_(SH.SETTINGS, 2);
  for (let i = 0; i < rows.length; i++) {
    if (str_(rows[i][0]) === key) return { row: i + 2, value: rows[i][1] };
  }
  return null;
}

function writeSetting_(key, value) {
  const cur = readSetting_(key);
  if (cur) sheet_(SH.SETTINGS).getRange(cur.row, 2).setValue(value);
  else sheet_(SH.SETTINGS).appendRow([key, value]);
}

function ensureRateSetting_() {
  if (!readSetting_(RATE_KEY)) writeSetting_(RATE_KEY, 0);
  if (!readSetting_(RESERVE_KEY)) writeSetting_(RESERVE_KEY, Core.DEFAULT_RESERVE);
}

function readRate_() {
  const c = readSetting_(RATE_KEY);
  const n = c ? Number(c.value) : 0;
  return isNaN(n) ? 0 : n;
}

// rezerva materiálu v % (vlna, výplň); když řádek chybí nebo je prázdný, platí výchozí hodnota
function readReserve_() {
  const c = readSetting_(RESERVE_KEY);
  if (!c || c.value === '' || c.value === null) return Core.DEFAULT_RESERVE;
  const n = Number(c.value);
  return isNaN(n) ? Core.DEFAULT_RESERVE : n;
}

function settingsSet_(req) {
  const hasRate = req.rate !== undefined && req.rate !== null;
  const hasReserve = req.reserve !== undefined && req.reserve !== null;
  if (!hasRate && !hasReserve) throw new Error('Není co ukládat.');
  let rate = null, reserve = null;
  if (hasRate) {
    rate = Core.parseNumber(req.rate);
    if (isNaN(rate) || rate < 0 || rate > 1e6) throw new Error('Hodinová sazba musí být číslo od 0.');
  }
  if (hasReserve) {
    reserve = Core.parseNumber(req.reserve);
    if (isNaN(reserve) || reserve < 0 || reserve > 100) throw new Error('Rezerva materiálu musí být číslo od 0 do 100 (%).');
  }
  if (hasRate) writeSetting_(RATE_KEY, Core.round2(rate));
  if (hasReserve) writeSetting_(RESERVE_KEY, Core.round2(reserve));
  return { ok: true, settings: { rate: readRate_(), reserve: readReserve_() } };
}

function readProducts_() {
  if (_prods) return _prods;
  const byProd = {};
  readRows_(SH.RECIPE, 4).forEach(function (r, i) {
    const pid = str_(r[0]);
    if (!pid) return;
    (byProd[pid] = byProd[pid] || []).push({ item: str_(r[1]), qty: Number(r[2]) || 0, unit: str_(r[3]) || 'ks', row: i + 2 });
  });
  _prods = readRows_(SH.PRODUCTS, 8).map(function (r, i) {
    const lines = byProd[str_(r[0])] || [];
    return {
      row: i + 2, id: str_(r[0]), name: str_(r[1]), note: str_(r[2]), hours: Number(r[3]) || 0,
      rate: r[4] === '' || r[4] === null ? null : Number(r[4]),
      fotky: str_(r[5]).split(',').map(function (x) { return x.trim(); }).filter(Boolean),
      created: str_(r[6]), updated: str_(r[7]),
      lines: lines.map(function (l) { return { item: l.item, qty: l.qty, unit: l.unit }; }),
      lineRows: lines.map(function (l) { return l.row; })
    };
  }).filter(function (p) { return p.id !== ''; });
  return _prods;
}

function publicProduct_(p) {
  return { id: p.id, name: p.name, note: p.note, hours: p.hours, rate: p.rate, fotky: p.fotky, manuals: manualsOf_(p.id), lines: p.lines, created: p.created, updated: p.updated };
}

function findProduct_(id) {
  const t = Core.str(id);
  return t ? (readProducts_().filter(function (p) { return p.id === t; })[0] || null) : null;
}

// zapíše produkt (řádek v Produkty) a nahradí jeho složení
function writeProduct_(p, isNew) {
  const sh = sheet_(SH.PRODUCTS);
  const row = [p.id, p.name, p.note, p.hours, p.rate === null ? '' : p.rate, p.fotky.join(','), p.created, p.updated];
  if (isNew) sh.appendRow(row);
  else sh.getRange(p.row, 1, 1, row.length).setValues([row]);
  const rec = sheet_(SH.RECIPE);
  if (!isNew) {
    (p.lineRows || []).slice().sort(function (a, b) { return b - a; }).forEach(function (r) { rec.deleteRow(r); });
  }
  p.lines.forEach(function (l) { rec.appendRow([p.id, l.item, l.qty, l.unit]); });
  _prods = null;
}

function prepareProduct_(req, excludeId) {
  const byId = itemsById_();
  const units = unitsMap_();
  const v = Core.validateProduct(req, byId, units);
  if (v.errors.length) throw new Error(v.errors.join(' '));
  const dup = Core.findProductDuplicate(readProducts_(), byId, units, v.product, excludeId);
  if (dup) throw fail_('DUP', 'Produkt se stejným složením už existuje: ' + dup.id + ' ' + dup.name + '.', { dup: { type: 'product', id: dup.id } });
  return v.product;
}

function linesKey_(lines) {
  return lines.map(function (l) { return l.item + '|' + Core.round6(l.qty) + '|' + l.unit; }).sort().join(';');
}

function appendVersion_(p, change) {
  const sh = sheet_(SH.VERSIONS);
  const n = readRows_(SH.VERSIONS, 2).filter(function (r) { return str_(r[1]) === p.id; }).length + 1;
  const data = { name: p.name, note: p.note, hours: p.hours, rate: p.rate, lines: p.lines };
  sh.appendRow([now_(), p.id, n, change, JSON.stringify(data)]);
}

function savePhotos_(p, adds, removes) {
  const rem = Array.isArray(removes) ? removes : [];
  rem.forEach(function (id) {
    if (p.fotky.indexOf(id) >= 0) { trashPhoto_(id); p.fotky = p.fotky.filter(function (x) { return x !== id; }); }
  });
  const add = Array.isArray(adds) ? adds : [];
  if (p.fotky.length + add.length > MAX_PRODUCT_PHOTOS) throw new Error('Produkt může mít nejvýš ' + MAX_PRODUCT_PHOTOS + ' fotek.');
  add.forEach(function (d) { p.fotky.push(savePhoto_(d, p.id)); });
}

function productCreate_(req) {
  const norm = prepareProduct_(req, '');
  const ids = readProducts_().map(function (x) { return x.id; });
  const ts = now_();
  const p = { row: 0, id: allocId_('PR', ids), name: norm.name, note: norm.note, hours: norm.hours, rate: norm.rate, fotky: [], created: ts, updated: ts, lines: norm.lines, lineRows: [] };
  if (Array.isArray(req.photosAdd) && req.photosAdd.length > MAX_PRODUCT_PHOTOS) throw new Error('Produkt může mít nejvýš ' + MAX_PRODUCT_PHOTOS + ' fotek.');
  savePhotos_(p, req.photosAdd, []);
  writeProduct_(p, true);
  appendVersion_(p, 'vytvořeno');
  return { ok: true, product: publicProduct_(findProduct_(p.id)) };
}

function productUpdate_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  const norm = prepareProduct_(req, p.id);
  const changed = [];
  if (norm.name !== p.name) changed.push('název');
  if (norm.note !== p.note) changed.push('poznámka');
  if (norm.hours !== p.hours) changed.push('hodiny');
  if ((norm.rate === null ? '' : norm.rate) !== (p.rate === null ? '' : p.rate)) changed.push('sazba');
  if (linesKey_(norm.lines) !== linesKey_(p.lines)) changed.push('složení');
  const photoCount = p.fotky.length + (Array.isArray(req.photosAdd) ? req.photosAdd.length : 0);
  if (photoCount > MAX_PRODUCT_PHOTOS + (Array.isArray(req.photosRemove) ? req.photosRemove.length : 0)) throw new Error('Produkt může mít nejvýš ' + MAX_PRODUCT_PHOTOS + ' fotek.');
  savePhotos_(p, req.photosAdd, req.photosRemove);
  p.name = norm.name; p.note = norm.note; p.hours = norm.hours; p.rate = norm.rate; p.lines = norm.lines;
  p.updated = now_();
  writeProduct_(p, false);
  if (changed.length) appendVersion_(p, 'změněno: ' + changed.join(', '));
  return { ok: true, product: publicProduct_(findProduct_(p.id)) };
}

function productDelete_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  const rec = sheet_(SH.RECIPE);
  p.lineRows.slice().sort(function (a, b) { return b - a; }).forEach(function (r) { rec.deleteRow(r); });
  sheet_(SH.PRODUCTS).deleteRow(p.row);
  _prods = null;
  p.fotky.forEach(trashPhoto_);
  removeManualsOf_(p.id);
  return { ok: true, deletedProduct: p.id };
}

function readProductIssues_() {
  return readRows_(SH.PISSUES, 13).map(function (r, i) {
    return {
      row: i + 2, id: str_(r[0]), time: str_(r[1]), product: str_(r[2]), name: str_(r[3]), pieces: Number(r[4]) || 0,
      material: r[5] === '' ? '' : Number(r[5]), labor: r[6] === '' ? '' : Number(r[6]), cost: r[7] === '' ? '' : Number(r[7]),
      costTotal: r[8] === '' ? '' : Number(r[8]), price: r[9] === '' ? '' : Number(r[9]), priceTotal: r[10] === '' ? '' : Number(r[10]),
      status: str_(r[11]), detail: str_(r[12])
    };
  }).filter(function (x) { return x.id !== ''; });
}

// změněné položky a jejich dávky (pro odpověď po výdeji / vrácení produktu)
function itemsOut_(ids) {
  const out = { items: [], batches: [] };
  ids.forEach(function (id) {
    const o = itemOut_(id);
    if (o.item) { out.items.push(o.item); out.batches = out.batches.concat(o.batches); }
  });
  return out;
}

function productIssue_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  if (!p.lines.length) throw new Error('Produkt bez materiálu (jen návod) se nevyskladňuje.');
  const pc = Core.validatePieces(req.pieces);
  if (pc.error) throw new Error(pc.error);
  const sp = Core.validateSalePrice(req.price);
  if (sp.error) throw new Error(sp.error);
  const byId = itemsById_();
  const units = unitsMap_();
  const actual = req.actual && typeof req.actual === 'object' ? req.actual : null;
  const needs = Core.productNeeds(p, byId, units, pc.pieces, actual);
  if (needs.unresolved.length) throw new Error('Ve složení je položka, kterou nelze přepočítat nebo už neexistuje: ' + needs.unresolved.join(', ') + '. Uprav složení produktu.');
  if (needs.invalid.length) {
    throw new Error('Neplatná skutečná spotřeba u: ' + needs.invalid.map(function (id) { return byId[id] ? Core.describe(byId[id], readCategories_(), readFields_()) : id; }).join('; ') + '. Zadej číslo od 0 v jednotce ze složení.');
  }
  if (needs.missing.length) {
    throw fail_('MISSING', 'Na skladě nestačí: ' + needs.missing.map(function (m) {
      const it = byId[m.item];
      const cat = readCategories_().filter(function (c) { return c.key === it.cat; })[0];
      return Core.describe(it, readCategories_(), readFields_()) + ' (chybí ' + Core.fmt(m.missing, 3) + ' ' + (cat ? cat.unit : '') + ')';
    }).join('; ') + '.', { missing: needs.missing });
  }
  // odkud se materiál vezme: alloc { idPoložky: [{ loc, q }] } (q v jednotce skladu); bez něj FIFO přes všechna umístění
  const alloc = req.alloc && typeof req.alloc === 'object' ? req.alloc : null;
  const partsOf = {};
  if (alloc) {
    needs.needs.forEach(function (n) {
      if (n.need <= Core.EPS) return;
      const it = byId[n.item];
      const label = Core.describe(it, readCategories_(), readFields_());
      try { partsOf[n.item] = checkParts_(it, alloc[n.item], n.need); } catch (e) { throw new Error(label + ': ' + e.message); }
    });
  }
  const rate = readRate_();
  const labor = Core.productCost(p, byId, {}, units, rate, 0);   // z ní jen práce a sazba; materiál se počítá ze skutečné spotřeby
  const id = allocId_('VP', readProductIssues_().map(function (x) { return x.id; }));
  const note = id + ' ' + p.id + ' ' + p.name + ' ×' + pc.pieces;
  let materialTotal = 0, complete = true, edited = false;
  const lines = [];
  needs.needs.forEach(function (n) {
    if (Math.abs(n.used - n.planned) > Core.EPS) edited = true;
    if (n.need <= Core.EPS) { lines.push({ item: n.item, planned: n.planned, used: 0, unit: n.unit, cost: 0 }); return; }
    const it = findItem_(n.item);
    const r = applyIssue_(it, categoryOrFail_(it.cat), n.need, note, '', PRODUCT_ISSUE_ACTION, { vydej: id }, partsOf[n.item] || null);
    if (r.total === '') complete = false; else materialTotal += r.total;
    lines.push({ item: n.item, planned: n.planned, used: n.used, unit: n.unit, cost: r.total });
  });
  materialTotal = Core.round2(materialTotal);
  const materialPer = Core.round2(materialTotal / pc.pieces);
  const costTotal = Core.round2(materialTotal + labor.labor * pc.pieces);
  const detail = { complete: complete, edited: edited, rate: labor.rate, materialTotal: materialTotal, lines: lines };
  sheet_(SH.PISSUES).appendRow([
    id, now_(), p.id, p.name, pc.pieces, materialPer, labor.labor, Core.round2(costTotal / pc.pieces), costTotal,
    sp.price, sp.price === '' ? '' : Core.round2(sp.price * pc.pieces), '', JSON.stringify(detail)
  ]);
  const out = itemsOut_(needs.needs.map(function (n) { return n.item; }));
  return Object.assign({ ok: true, issue: id }, out);
}

// přehled všech výdejů produktů pro záložku Prodeje (bez podrobností řádků)
function sales_() {
  const issues = readProductIssues_().reverse().slice(0, 5000).map(function (x) {
    let d = {};
    try { d = JSON.parse(x.detail || '{}'); } catch (e) { d = {}; }
    return {
      id: x.id, time: x.time, product: x.product, name: x.name, pieces: x.pieces, material: x.material, labor: x.labor, cost: x.cost,
      costTotal: x.costTotal, price: x.price, priceTotal: x.priceTotal, status: x.status,
      materialTotal: typeof d.materialTotal === 'number' ? d.materialTotal : '', complete: d.complete !== false
    };
  });
  return { ok: true, issues: issues };
}

function productUndo_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  const issues = readProductIssues_().filter(function (x) { return x.product === p.id && x.status === ''; });
  const last = issues[issues.length - 1];
  if (!last) throw new Error('Není co vracet.');
  const rows = readLog_().filter(function (x) {
    if (x.action !== PRODUCT_ISSUE_ACTION) return false;
    try { return JSON.parse(x.detail || '{}').vydej === last.id; } catch (e) { return false; }
  });
  if (!rows.length) throw new Error('Záznamy výdeje se nenašly, vrácení nejde provést.');
  // nejdřív kontrola všeho, potom změny
  rows.forEach(function (x) {
    const it = findItem_(x.item);
    if (!it) throw new Error('Položka ' + x.item + ' už neexistuje, vrácení nejde provést.');
    JSON.parse(x.detail).consumed.forEach(function (c) {
      if (!readBatches_().some(function (b) { return b.id === c.id; })) throw new Error('Dávka ' + c.id + ' už neexistuje, vrácení nejde provést.');
    });
  });
  const touched = [];
  rows.forEach(function (x) {
    const it = findItem_(x.item);
    const cat = categoryOrFail_(it.cat);
    let back = 0;
    JSON.parse(x.detail).consumed.forEach(function (c) {
      const b = readBatches_().filter(function (y) { return y.id === c.id; })[0];
      setBatchLeft_(b, b.left + c.q);
      back += c.q;
    });
    it.stav = Core.round6(it.stav + back);
    it.updated = now_();
    writeItem_(it, false);
    sheet_(SH.LOG).getRange(x.row, 5).setValue(x.action + ' (vráceno)');
    log_(it, 'vrácení', Core.round6(back), it.stav, cat.unit, '', '', null, 'vráceno: ' + last.id + ' ' + p.name);
    touched.push(it.id);
  });
  sheet_(SH.PISSUES).getRange(last.row, 12).setValue('vráceno');
  return Object.assign({ ok: true, issue: last.id }, itemsOut_(touched));
}

function productHistory_(req) {
  const id = Core.str(req.id);
  const issues = readProductIssues_().filter(function (x) { return !id || x.product === id; }).reverse().map(function (x) { delete x.row; delete x.detail; return x; });
  const versions = readRows_(SH.VERSIONS, 5).filter(function (r) { return !id || str_(r[1]) === id; }).map(function (r) {
    let data = null;
    try { data = JSON.parse(str_(r[4])); } catch (e) { data = null; }
    return { time: str_(r[0]), product: str_(r[1]), version: Number(r[2]) || 0, change: str_(r[3]), data: data };
  }).reverse();
  return { ok: true, issues: issues.slice(0, HISTORY_LIMIT), versions: versions.slice(0, HISTORY_LIMIT) };
}

// ---------- akce: struktura a seznamy ----------

function configOut_() {
  const s = getState_();
  return { categories: s.categories, fields: s.fields, lists: s.lists };
}

function categoryNew_(req) {
  const name = textArg_(req.name, 40, 'Název');
  if (!name) throw new Error('Zadej název kategorie.');
  const rawUnit = Core.str(req.unit);
  const unit = rawUnit === '' ? 'ks' : Core.normalizeUnit(rawUnit);
  if (!unit) throw new Error('Neplatná jednotka. Použij 1 až 10 znaků, začít musí písmenem (např. m, l, ml, kg, role).');
  const key = Core.slugify(name);
  if (!key) throw new Error('Název kategorie obsahuje jen nepovolené znaky.');
  const cats = readRows_(SH.CATS, 5).map(function (r) { return str_(r[0]); });
  if (cats.indexOf(key) >= 0) throw new Error('Taková kategorie už existuje.');
  const order = cats.length + 1;
  sheet_(SH.CATS).appendRow([key, name, unit, order, 'ano']);
  configChanged_();
  return Object.assign({ ok: true, key: key }, configOut_());
}

function categoryAltsSet_(req) {
  const cat = categoryOrFail_(req.cat);
  const raw = Array.isArray(req.alts) ? req.alts : [];
  if (raw.length > 6) throw new Error('Nejvýš 6 dalších jednotek.');
  const fields = readFields_().filter(function (x) { return x.cat === cat.key; });
  const out = [];
  raw.forEach(function (a) {
    const u = Core.normalizeUnit(a && a.unit);
    if (!u) throw new Error('Neplatná jednotka. Použij 1 až 10 znaků, začít musí písmenem.');
    if (u === cat.unit) throw new Error('Jednotka ' + u + ' je hlavní jednotka kategorie.');
    if (out.some(function (x) { return x.unit === u; })) throw new Error('Jednotka ' + u + ' je tam dvakrát.');
    const f = fields.filter(function (x) { return x.key === Core.str(a.field); })[0];
    if (!f || f.type !== 'cislo') throw new Error('Pro jednotku ' + u + ' vyber číselné pole kategorie, ze kterého se přepočítá (např. hmotnost klubka).');
    out.push({ unit: u, field: f.key });
  });
  ensureAltsColumn_();
  sheet_(SH.CATS).getRange(cat.row, 6).setValue(Core.stringifyAlts(out));
  configChanged_();
  _items = null;
  return Object.assign({ ok: true }, configOut_());
}

const PROTECTED_CATS = ['vlna', 'vyplen']; // používá je výpočet produktů (návin, rezerva)

function categoryDelete_(req) {
  const cat = categoryOrFail_(req.cat);
  if (PROTECTED_CATS.indexOf(cat.key) >= 0) throw new Error('Kategorii ' + cat.name + ' nelze smazat, aplikace s ní počítá u produktů.');
  const count = readItems_().filter(function (it) { return it.cat === cat.key; }).length;
  if (count) throw new Error('Kategorie není prázdná (položek: ' + count + '). Nejdřív smaž její položky.');
  const rows = readFields_().filter(function (x) { return x.cat === cat.key; }).map(function (x) { return x.row; }).sort(function (a, b) { return b - a; });
  rows.forEach(function (r) { sheet_(SH.FIELDS).deleteRow(r); });
  sheet_(SH.CATS).deleteRow(cat.row);
  configChanged_();
  return Object.assign({ ok: true, deleted: cat.key }, configOut_());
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

function fieldDelete_(req) {
  const fields = readFields_();
  const fd = fields.filter(function (x) { return x.cat === req.cat && x.key === req.key; })[0];
  if (!fd) throw new Error('Pole neexistuje.');
  const problem = Core.fieldDeleteProblem(fd, readItems_(), readCategories_(), fields);
  if (problem) throw new Error(problem);
  sheet_(SH.FIELDS).deleteRow(fd.row);
  configChanged_();
  _items = null;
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
  const problem = Core.listValueDeleteProblem(list, value, readItems_(), readFields_(), readCategories_());
  if (problem) throw new Error(problem);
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

// ---------- PDF návody k produktům ----------

function ensureManualsSheet_() {
  if (!ss_().getSheetByName(SH.MANUALS)) {
    makeSheet_(SH.MANUALS, MANUAL_HEADERS, [], [1, 2, 3, 4, 6]);
    _shCache = {};
  }
}

function readManuals_() {
  if (_mans) return _mans;
  ensureManualsSheet_();
  _mans = readRows_(SH.MANUALS, 6).map(function (r, i) {
    return { row: i + 2, id: str_(r[0]), product: str_(r[1]), name: str_(r[2]), file: str_(r[3]), size: Number(r[4]) || 0, added: str_(r[5]) };
  }).filter(function (m) { return m.id !== ''; });
  return _mans;
}

function manualsOf_(productId) {
  return readManuals_().filter(function (m) { return m.product === productId; }).map(function (m) {
    return { id: m.id, name: m.name, file: m.file, size: m.size, added: m.added };
  });
}

function getManualFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_MANUAL_FOLDER);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* složka smazána – vytvoříme novou */ }
  }
  const f = DriveApp.createFolder(MANUAL_FOLDER_NAME);
  props.setProperty(PROP_MANUAL_FOLDER, f.getId());
  return f;
}

// req: { id: ID produktu, name: název souboru, data: 'data:application/pdf;base64,…' }
function manualAdd_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  const m = /^data:application\/pdf;base64,([A-Za-z0-9+\/=\s]+)$/.exec(String(req.data));
  if (!m) throw new Error('Nahrát jde jen soubor PDF.');
  const existing = manualsOf_(p.id);
  if (existing.length >= Core.MAX_PRODUCT_MANUALS) throw new Error('Produkt může mít nejvýš ' + Core.MAX_PRODUCT_MANUALS + ' návodů.');
  const bytes = Utilities.base64Decode(m[1].replace(/\s+/g, ''));
  const v = Core.validateManualFile(Core.str(req.name) || 'navod.pdf', bytes.length, 'application/pdf');
  if (v.error) throw new Error(v.error);
  // PDF začíná znaky %PDF
  if (!(bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70)) throw new Error('Soubor není platné PDF.');
  const blob = Utilities.newBlob(bytes, 'application/pdf', String(p.id) + '_' + Date.now() + '_' + v.name);
  const file = getManualFolder_().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const id = allocId_('N', readManuals_().map(function (x) { return x.id; }));
  sheet_(SH.MANUALS).appendRow([id, p.id, v.name, file.getId(), bytes.length, now_()]);
  _mans = null;
  return { ok: true, product: publicProduct_(findProduct_(p.id)) };
}

// req: { id: ID produktu, manual: ID návodu }
function manualDelete_(req) {
  const p = findProduct_(req.id);
  if (!p) throw new Error('Produkt neexistuje.');
  const m = readManuals_().filter(function (x) { return x.id === Core.str(req.manual) && x.product === p.id; })[0];
  if (!m) throw new Error('Návod neexistuje.');
  sheet_(SH.MANUALS).deleteRow(m.row);
  _mans = null;
  trashPhoto_(m.file);
  return { ok: true, product: publicProduct_(findProduct_(p.id)) };
}

function removeManualsOf_(productId) {
  const mine = readManuals_().filter(function (x) { return x.product === productId; });
  mine.slice().sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sheet_(SH.MANUALS).deleteRow(x.row); });
  _mans = null;
  mine.forEach(function (x) { trashPhoto_(x.file); });
}
