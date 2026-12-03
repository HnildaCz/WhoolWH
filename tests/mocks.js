// Model Google služeb pro testy backendu (Sheet v paměti včetně živých vzorců, Properties, Cache, Lock, Drive).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

// ---------- mini-vyhodnocení vzorců (jen to, co backend používá: IF, IFERROR, *, =, odkazy na buňky) ----------

function colToNum(letters) { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }

function evalFormula(text, getCell) {
  const src = text.replace(/^=/, '');
  let pos = 0;
  const peek = () => src[pos];
  function skip() { while (src[pos] === ' ') pos++; }
  function parseExpr() {
    const left = parseMul();
    skip();
    if (peek() === '=') { pos++; const right = parseMul(); return () => left() === right(); }
    return left;
  }
  function parseMul() {
    let left = parsePrimary();
    skip();
    while (peek() === '*') {
      pos++;
      const l = left, r = parsePrimary();
      left = () => {
        const a = l(), b = r();
        if (typeof a !== 'number' || typeof b !== 'number') throw new Error('#VALUE!');
        return a * b;
      };
      skip();
    }
    return left;
  }
  function parsePrimary() {
    skip();
    const ch = peek();
    if (ch === '"') {
      const end = src.indexOf('"', pos + 1);
      const v = src.slice(pos + 1, end);
      pos = end + 1;
      return () => v;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(pos));
    if (num && !/^[A-Za-z$]/.test(ch)) { pos += num[0].length; return () => Number(num[0]); }
    const ref = /^\$?([A-Z]{1,3})\$?(\d+)/.exec(src.slice(pos));
    const fn = /^([A-Z]+)\(/.exec(src.slice(pos));
    if (fn) {
      pos += fn[0].length;
      const args = [];
      skip();
      while (peek() !== ')') {
        args.push(parseExpr());
        skip();
        if (peek() === ',') { pos++; skip(); }
      }
      pos++;
      if (fn[1] === 'IF') return () => (args[0]() ? args[1]() : args[2]());
      if (fn[1] === 'IFERROR') return () => { try { const v = args[0](); if (typeof v === 'number' && !isFinite(v)) return args[1](); return v; } catch (e) { return args[1](); } };
      throw new Error('Nepodporovaná funkce ' + fn[1]);
    }
    if (ref) {
      pos += ref[0].length;
      const c = colToNum(ref[1]), r = Number(ref[2]);
      return () => getCell(r, c);
    }
    throw new Error('Nelze přečíst vzorec: ' + text);
  }
  const f = parseExpr();
  return f();
}

// ---------- Sheet ----------

class MockRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(this.sheet.cell(this.r + i, this.c + j));
      out.push(row);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(arr) {
    for (let i = 0; i < arr.length; i++) for (let j = 0; j < arr[i].length; j++) this.sheet.put(this.r + i, this.c + j, arr[i][j]);
    return this;
  }
  setValue(v) { this.sheet.put(this.r, this.c, v); return this; }
  setFormula(f) { this.sheet.put(this.r, this.c, f); return this; }
  setNumberFormat(fmt) { for (let j = 0; j < this.nc; j++) this.sheet.formats[this.c + j] = fmt; return this; }
  setFontWeight() { return this; }
}

class MockSheet {
  constructor(name) { this.name = name; this.rows = []; this.formulas = {}; this.formats = {}; this.frozen = 0; }
  getName() { return this.name; }
  raw(r, c) { const row = this.rows[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  cell(r, c) {
    const f = this.formulas[r + ',' + c];
    if (f) {
      try { return evalFormula(f, (rr, cc) => this.cell(rr, cc)); } catch (e) { return '#ERROR'; }
    }
    return this.raw(r, c);
  }
  put(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    const row = this.rows[r - 1];
    while (row.length < c) row.push('');
    if (typeof v === 'string' && v.charAt(0) === '=') { this.formulas[r + ',' + c] = v; row[c - 1] = ''; }
    else { delete this.formulas[r + ',' + c]; row[c - 1] = v; }
  }
  getLastRow() {
    let last = 0;
    this.rows.forEach((row, i) => { if (row.some((v) => v !== '' && v !== undefined)) last = i + 1; });
    Object.keys(this.formulas).forEach((k) => { last = Math.max(last, Number(k.split(',')[0])); });
    return last;
  }
  getLastColumn() {
    let last = 0;
    this.rows.forEach((row) => { row.forEach((v, j) => { if (v !== '' && v !== undefined) last = Math.max(last, j + 1); }); });
    Object.keys(this.formulas).forEach((k) => { last = Math.max(last, Number(k.split(',')[1])); });
    return last;
  }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  getRange(r, c, nr, nc) {
    if (typeof r !== 'number') throw new Error('Mock podporuje jen getRange(řádek, sloupec, ...)');
    return new MockRange(this, r, c, nr || 1, nc || 1);
  }
  appendRow(arr) {
    const r = this.getLastRow() + 1;
    arr.forEach((v, j) => this.put(r, j + 1, v));
  }
  deleteRow(r) {
    this.rows.splice(r - 1, 1);
    const moved = {};
    Object.keys(this.formulas).forEach((k) => {
      const [fr, fc] = k.split(',').map(Number);
      if (fr === r) return;
      const nr = fr > r ? fr - 1 : fr;
      const text = this.formulas[k].replace(/(\$?[A-Z]{1,3}\$?)(\d+)/g, (m, col, row) => (Number(row) > r ? col + (Number(row) - 1) : m));
      moved[nr + ',' + fc] = text;
    });
    this.formulas = moved;
  }
  setFrozenRows(n) { this.frozen = n; }
  // pomůcka pro testy: tabulka jako pole objektů podle záhlaví
  table() {
    const hdr = this.rows[0] || [];
    const out = [];
    for (let r = 2; r <= this.getLastRow(); r++) {
      const o = {};
      hdr.forEach((h, j) => { if (h !== '') o[h] = this.cell(r, j + 1); });
      out.push(o);
    }
    return out;
  }
  headers() { return (this.rows[0] || []).filter((h) => h !== ''); }
}

class MockSpreadsheet {
  constructor() { this.sheets = [new MockSheet('List 1')]; }
  getId() { return 'SS1'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/SS1/edit'; }
  getSpreadsheetTimeZone() { return 'Europe/Prague'; }
  getSheetByName(n) { return this.sheets.filter((s) => s.name === n)[0] || null; }
  insertSheet(n) { const s = new MockSheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets.slice(); }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

// ---------- ostatní služby ----------

function makeProps(store) {
  return {
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); }
  };
}

function pad(n, l) { return String(n).padStart(l || 2, '0'); }

function makeDrive() {
  const files = {};
  let seq = 0;
  const folder = { getId: () => 'FOLDER1', createFile: (blob) => {
    const id = 'FILE' + (++seq);
    files[id] = { id, name: blob.name, type: blob.type, bytes: blob.bytes, trashed: false, sharing: null };
    return { getId: () => id, setSharing: (a, p) => { files[id].sharing = [a, p]; } };
  } };
  return {
    files,
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' },
      createFolder: () => folder, getFolderById: () => folder,
      getFileById: (id) => { if (!files[id]) throw new Error('Not found'); return { setTrashed: (t) => { files[id].trashed = t; } }; }
    }
  };
}

/**
 * Vytvoří izolované prostředí s nahraným backendem.
 * opts: { pin, props (sdílené úložiště vlastností), ss (sdílená tabulka), drive, start (čas v ms) }
 */
function makeBackend(opts) {
  const o = opts || {};
  const pin = o.pin === undefined ? 'testovaci-heslo-123' : o.pin;
  const ss = o.ss || new MockSpreadsheet();
  const store = o.props || {};
  const cacheStore = o.cache || {};
  const drive = o.drive || makeDrive();
  const clock = o.clock || { now: o.start || Date.UTC(2026, 11, 3, 12, 0, 0) };

  class MockDate extends Date {
    constructor(...a) { if (a.length === 0) super(clock.now); else super(...a); }
    static now() { return clock.now; }
  }

  let uuid = 0;
  const ctx = {
    console, JSON, Math, Number, String, Object, Array, Error, RegExp, Date: MockDate, isNaN, isFinite,
    SpreadsheetApp: { getActive: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => makeProps(store) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cacheStore ? cacheStore[k] : null), put: (k, v) => { cacheStore[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: drive.DriveApp,
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; }, getContent() { return t; } }) },
    Logger: { log() {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(String(s)).digest()).map((b) => (b > 127 ? b - 256 : b)),
      getUuid: () => 'uuid-' + (++uuid) + '-' + crypto.randomUUID(),
      formatDate: (d, tz, fmt) => {
        const dd = new Date(d.getTime());
        const date = dd.getUTCFullYear() + '-' + pad(dd.getUTCMonth() + 1) + '-' + pad(dd.getUTCDate());
        return fmt === 'yyyy-MM-dd' ? date : date + ' ' + pad(dd.getUTCHours()) + ':' + pad(dd.getUTCMinutes()) + ':' + pad(dd.getUTCSeconds());
      },
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, type, name) => ({ bytes, type, name })
    }
  };
  vm.createContext(ctx);
  const core = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Core.gs'), 'utf8');
  let code = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Code.gs'), 'utf8');
  if (pin !== null) code = code.replace("const PIN = 'ZMEN-MA-NA-VLASTNI-HESLO';", "const PIN = " + JSON.stringify(pin) + ";");
  vm.runInContext(core + '\n' + code, ctx, { filename: 'backend' });

  let ridSeq = 0;
  const api = {
    ss, store, cacheStore, drive, clock, ctx, pin,
    setup() { vm.runInContext('setup()', ctx); },
    run(expr) { return vm.runInContext(expr, ctx); },
    // surové volání API (bez tokenu, pokud ho nedodáš)
    raw(req) {
      ctx.__e = { postData: { contents: JSON.stringify(req) } };
      const out = vm.runInContext('doPost(__e)', ctx);
      return JSON.parse(out.getContent());
    },
    doGet() { return vm.runInContext('doGet()', ctx).getContent(); },
    token: null,
    login(p) {
      const r = api.raw({ action: 'login', pin: p === undefined ? pin : p });
      if (r.ok) api.token = r.token;
      return r;
    },
    // volání s tokenem a jedinečným rid
    call(action, fields) {
      if (!api.token) { const l = api.login(); if (!l.ok) throw new Error('Přihlášení v testu selhalo: ' + JSON.stringify(l)); }
      return api.raw(Object.assign({ action, token: api.token, rid: 'rid' + (++ridSeq) + 'abcdef' }, fields || {}));
    },
    sheet(name) { return ss.getSheetByName(name); }
  };
  return api;
}

module.exports = { makeBackend, MockSpreadsheet, MockSheet, evalFormula };
