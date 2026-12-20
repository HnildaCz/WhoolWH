/**
 * SKLAD VLNY – sdílená logika (čisté funkce bez závislosti na Google službách ani prohlížeči).
 *
 * Tento soubor je JEDINÝ zdroj pravdy. Kopie jsou generovány příkazem `npm run sync`:
 *   backend/Core.gs   (Google Apps Script)
 *   web/core.js       (webová apka)
 * Testy hlídají, že kopie jsou shodné.
 */
var Core = (function () {
  'use strict';

  var EPS = 1e-6;
  var LOCK_AFTER = 5;                    // počet špatných hesel před zablokováním
  var LOCK_MS = 15 * 60 * 1000;          // délka blokace
  var FAIL_WINDOW_MS = 15 * 60 * 1000;   // v jakém okně se špatné pokusy počítají
  var TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // platnost přihlášení: 7 dní
  var MAX_TOKENS = 30;

  // Pevné sloupce listu Položky (za nimi následují sloupce polí)
  var FIXED_HEADERS = ['ID', 'Kategorie', 'EAN', 'Stav', 'Minimum', 'Foto ID', 'Celkem g', 'Celkem m', 'Vytvořeno', 'Upraveno'];

  var COLORS = ['bílá', 'černá', 'šedá', 'béžová', 'krémová', 'hnědá', 'červená', 'růžová', 'oranžová', 'žlutá', 'zelená', 'modrá', 'fialová'];

  var DEFAULT_CATEGORIES = [
    { key: 'vlna', name: 'Vlna', unit: 'ks' },
    { key: 'oci', name: 'Oči', unit: 'ks' },
    { key: 'haceky', name: 'Háčky', unit: 'ks' },
    { key: 'vyplen', name: 'Výplň', unit: 'g' },
    { key: 'krabicky', name: 'Krabičky', unit: 'ks' },
    { key: 'obalky', name: 'Obálky', unit: 'ks' }
  ];

  function f(cat, key, name, type, list, unit, required, def) {
    return { cat: cat, key: key, name: name, type: type, list: list || '', unit: unit || '', required: required !== false, def: def || '', visible: true };
  }

  var DEFAULT_FIELDS = [
    f('vlna', 'znacka', 'Značka', 'vyber', 'znacka_vlna'),
    f('vlna', 'barva', 'Barva', 'vyber', 'barva_vlna'),
    f('vlna', 'navin', 'Návin', 'cislo', '', 'm'),
    f('vlna', 'hmotnost', 'Hmotnost klubka', 'cislo', '', 'g'),
    f('oci', 'barva', 'Barva', 'vyber', 'barva_oci', '', true, 'černá'),
    f('oci', 'velikost', 'Velikost', 'cislo', '', 'mm'),
    f('oci', 'tvar', 'Tvar', 'vyber', 'tvar_oci'),
    f('haceky', 'velikost', 'Velikost', 'cislo', '', 'mm'),
    f('haceky', 'typ', 'Typ', 'vyber', 'typ_hacku'),
    f('krabicky', 'sirka', 'Šířka', 'cislo', '', 'cm'),
    f('krabicky', 'delka', 'Délka', 'cislo', '', 'cm'),
    f('krabicky', 'vyska', 'Výška', 'cislo', '', 'cm'),
    f('krabicky', 'zavek', 'Typ závěru', 'vyber', 'zavek'),
    f('obalky', 'sirka', 'Šířka', 'cislo', '', 'cm'),
    f('obalky', 'delka', 'Délka', 'cislo', '', 'cm'),
    f('obalky', 'zavek', 'Typ závěru', 'vyber', 'zavek')
  ];

  var DEFAULT_LISTS = {
    barva_vlna: COLORS.slice(),
    barva_oci: COLORS.slice(),
    znacka_vlna: [],
    tvar_oci: ['kulaté', 'oválné', 's pojistkou'],
    typ_hacku: ['basic', 'ergonomický', 'průměrný'],
    zavek: ['samolepicí', 'bez závěru', 'zip', 'tlačítko']
  };

  var FIELD_TYPES = ['text', 'cislo', 'vyber', 'ano_ne'];

  // ---------- základní pomůcky ----------

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function round6(n) { return Math.round(n * 1e6) / 1e6; }
  function round2(n) { return Math.round(n * 100) / 100; }

  // hledání bez ohledu na diakritiku, velikost písmen a mezery navíc
  function fold(s) {
    return str(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // "1,5" / "1.5" / "1 000,5" -> číslo; cokoliv jiného -> NaN
  function parseNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    var t = str(v).replace(/\s+/g, '').replace(',', '.');
    if (t === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
    return Number(t);
  }

  // číslo pro zobrazení v češtině (čárka, bez zbytečných nul)
  function fmt(n, maxDec) {
    if (n === null || n === undefined || n === '' || !isFinite(Number(n))) return '';
    var d = maxDec === undefined ? 2 : maxDec;
    var s = String(Math.round(Number(n) * Math.pow(10, d)) / Math.pow(10, d));
    return s.replace('.', ',');
  }

  function isInt(n) { return isFinite(n) && Math.floor(n) === n; }

  function isRid(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(v); }

  // ---------- kategorie a pole ----------

  function headerFor(field) {
    return field.unit ? field.name + ' (' + field.unit + ')' : field.name;
  }

  // pole kategorie seřazená podle pořadí; hidden=true vrátí i skrytá
  function categoryFields(allFields, cat, includeHidden) {
    return allFields.filter(function (x) { return x.cat === cat && (includeHidden || x.visible); })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }

  function defaultsFor(fields) {
    var out = {};
    fields.forEach(function (x) { if (x.def !== '' && x.def !== undefined) out[x.key] = x.def; });
    return out;
  }

  function stockUnit(categories, cat) {
    var c = categories.filter(function (x) { return x.key === cat; })[0];
    return c ? c.unit : '';
  }

  function slugify(s) {
    var t = fold(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return t;
  }

  // ---------- validace hodnot polí ----------

  /**
   * fields: pole definic kategorie (jen viditelná se validují)
   * lists:  { nazevSeznamu: [hodnoty] }
   * values: { klíč: surová hodnota }
   * Vrací { values: vyčištěné hodnoty, errors: [texty] }
   */
  function validateValues(fields, lists, values) {
    var out = {}, errors = [];
    fields.forEach(function (fd) {
      if (!fd.visible) return;
      var raw = values ? values[fd.key] : undefined;
      var label = fd.name;
      var empty = raw === undefined || raw === null || str(raw) === '';
      if (empty) {
        if (fd.required) errors.push('Vyplň pole „' + label + '“.');
        out[fd.key] = '';
        return;
      }
      if (fd.type === 'cislo') {
        var n = parseNumber(raw);
        if (isNaN(n) || n <= 0) errors.push('Pole „' + label + '“ musí být číslo větší než 0.');
        else if (n > 1e9) errors.push('Pole „' + label + '“ je příliš velké.');
        else out[fd.key] = round6(n);
      } else if (fd.type === 'vyber') {
        var list = (lists && lists[fd.list]) || [];
        var want = fold(raw), hit = null;
        for (var i = 0; i < list.length; i++) if (fold(list[i]) === want) { hit = list[i]; break; }
        if (hit === null) errors.push('Hodnota „' + str(raw) + '“ není v seznamu pole „' + label + '“.');
        else out[fd.key] = hit;
      } else if (fd.type === 'ano_ne') {
        var t = fold(raw);
        if (raw === true || t === 'ano' || t === 'true' || t === '1') out[fd.key] = 'ano';
        else if (raw === false || t === 'ne' || t === 'false' || t === '0') out[fd.key] = 'ne';
        else errors.push('Pole „' + label + '“ musí být ano nebo ne.');
      } else {
        var s = str(raw);
        if (s.length > 200) errors.push('Pole „' + label + '“ je příliš dlouhé (max. 200 znaků).');
        else out[fd.key] = s;
      }
    });
    return { values: out, errors: errors };
  }

  function validateEan(v) {
    var e = str(v).replace(/\s+/g, '');
    if (e.length > 40) return { error: 'EAN je příliš dlouhý.' };
    return { ean: e };
  }

  function validateMin(v) {
    if (v === undefined || v === null || str(v) === '') return { min: '' };
    var n = parseNumber(v);
    if (isNaN(n) || n < 0 || n > 1e9) return { error: 'Minimum musí být číslo od 0.' };
    return { min: round6(n) };
  }

  // ---------- duplicity ----------

  function itemKey(cat, fields, values) {
    var parts = fields.filter(function (x) { return x.visible; }).map(function (fd) {
      var v = values[fd.key];
      if (fd.type === 'cislo') return fd.key + '=' + (v === '' || v === undefined ? '' : String(round6(Number(v))));
      return fd.key + '=' + fold(v);
    });
    return cat + '|' + parts.join('|');
  }

  /**
   * items: [{ id, cat, ean, vals }]   fieldsByCat: { cat: [pole] }
   * Vrací { type: 'pole'|'ean', item } nebo null.
   */
  /** Klíč EAN pro porovnání: bez mezer a bez úvodních nul (UPC-A se často čte jako EAN-13 s nulou navíc). */
  function eanKey(v) {
    var e = str(v).replace(/\s+/g, '');
    return /^\d+$/.test(e) ? (e.replace(/^0+/, '') || '0') : e;
  }

  /** Najde položku podle EAN (porovnání přes eanKey) nebo null. */
  function findByEan(items, code) {
    var k = eanKey(code);
    if (k === '') return null;
    for (var i = 0; i < items.length; i++) {
      if (eanKey(items[i].ean) === k) return items[i];
    }
    return null;
  }

  function findDuplicate(items, fieldsByCat, cat, values, ean, excludeId) {
    var key = itemKey(cat, fieldsByCat[cat] || [], values);
    var e = eanKey(ean);
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (excludeId && it.id === excludeId) continue;
      if (e !== '' && eanKey(it.ean) === e) return { type: 'ean', item: it };
    }
    for (var j = 0; j < items.length; j++) {
      var it2 = items[j];
      if (excludeId && it2.id === excludeId) continue;
      if (it2.cat === cat && itemKey(cat, fieldsByCat[cat] || [], it2.vals) === key) return { type: 'pole', item: it2 };
    }
    return null;
  }

  // ---------- celkové hodnoty ----------

  /** Celkem gramů a metrů položky (jen vlna a výplň; jinak null). */
  function totals(item) {
    var stav = Number(item.stav) || 0;
    if (item.cat === 'vlna') {
      var h = Number(item.vals && item.vals.hmotnost), m = Number(item.vals && item.vals.navin);
      return { g: h > 0 ? round6(stav * h) : null, m: m > 0 ? round6(stav * m) : null };
    }
    if (item.cat === 'vyplen') return { g: round6(stav), m: null };
    return { g: null, m: null };
  }

  function categoryTotals(items) {
    var g = 0, m = 0, ks = 0, n = 0;
    items.forEach(function (it) {
      var t = totals(it);
      if (t.g !== null) g += t.g;
      if (t.m !== null) m += t.m;
      ks += Number(it.stav) || 0;
      n++;
    });
    return { items: n, stav: round6(ks), g: round6(g), m: round6(m) };
  }

  // ---------- množství a dávky ----------

  // ---------- další jednotky kategorie ----------
  // Kategorie může mít kromě hlavní jednotky další (např. vlna: ks + g + m). Převod určuje číselné pole položky:
  // pole = kolik další jednotky připadá na 1 hlavní jednotku (hmotnost klubka = g na 1 ks, návin = m na 1 ks).
  var DEFAULT_ALTS = { vlna: [{ unit: 'g', field: 'hmotnost' }, { unit: 'm', field: 'navin' }] };

  /** "g=hmotnost;m=navin" -> [{unit, field}] (neplatné části se přeskočí) */
  function parseAlts(text) {
    var out = [];
    str(text).split(';').forEach(function (part) {
      var kv = part.split('=');
      if (kv.length !== 2) return;
      var u = normalizeUnit(kv[0]), fld = str(kv[1]);
      if (u && /^[A-Za-z0-9_]{1,60}$/.test(fld) && !out.some(function (a) { return a.unit === u; })) out.push({ unit: u, field: fld });
    });
    return out;
  }

  function stringifyAlts(alts) {
    return (alts || []).map(function (a) { return a.unit + '=' + a.field; }).join(';');
  }

  /** další jednotky položky (item.alts z kategorie, jinak výchozí pro vlnu) */
  function altsOf(item) {
    if (item && Array.isArray(item.alts)) return item.alts;
    return (item && DEFAULT_ALTS[item.cat]) || [];
  }

  function altOf(item, unit, catUnit) {
    if (!unit || unit === catUnit) return null;
    var list = altsOf(item);
    for (var i = 0; i < list.length; i++) if (list[i].unit === unit) return list[i];
    return null;
  }

  /** všechny jednotky položky: hlavní první */
  function unitsOf(item, catUnit) {
    return [catUnit].concat(altsOf(item).map(function (a) { return a.unit; }));
  }

  /**
   * Převod zadaného množství na jednotku skladu.
   * catUnit: 'ks' (celá čísla) nebo jiná jednotka (g, m, l … desetinná čísla); unit: co uživatel zadal
   * Vrací { qty } nebo { error }.
   */
  function toStockQty(item, catUnit, qty, unit) {
    var n = parseNumber(qty);
    if (isNaN(n) || n <= 0) return { error: 'Množství musí být číslo větší než 0.' };
    if (n > 1e7) return { error: 'Množství je příliš velké.' };
    var u = str(unit) || catUnit;
    var alt = altOf(item, u, catUnit);
    if (alt) {
      var f = Number(item.vals && item.vals[alt.field]);
      if (!(f > 0)) return { error: 'Položka nemá vyplněnou hodnotu pro přepočet na ' + u + ' (pole ' + alt.field + ').', missing: { field: alt.field, unit: u } };
      return { qty: round6(n / f) };
    }
    if (catUnit !== 'ks') {
      if (u !== catUnit) return { error: catUnit === 'g' ? 'Výplň se eviduje v gramech.' : 'Tato kategorie se eviduje v jednotce ' + catUnit + '.' };
      return { qty: round6(n) };
    }
    if (u === 'ks') {
      if (!isInt(n)) return { error: 'Počet kusů musí být celé číslo.' };
      return { qty: n };
    }
    return { error: 'Tato kategorie nemá jednotku ' + u + '.' };
  }

  /** cena za 1 jednotku skladu při úpravě ceny dávky: číslo od 0 do 1e9 (nebo { error }) */
  function validateUnitPrice(raw) {
    var p = parseNumber(raw);
    if (isNaN(p) || p < 0 || p > 1e9) return { error: 'Zadej cenu od 0.' };
    return { price: round6(p) };
  }

  /**
   * Příjem: vytvoří parametry dávky.
   * ks-kategorie: price = cena za 1 ks s DPH (qty celé číslo; při zadání v jiné jednotce, např. 50 g vlny, je to cena za celý 1 ks a qty je desetinné)
   * jiná kategorie: priceTotal = cena za celou dávku s DPH
   * (forceTotal = zadáno v jiné jednotce než hlavní; priceTotal u ks-kategorie platí jen zpětně pro staré požadavky z fronty)
   */
  function makeBatch(catUnit, qty, price, priceTotal, forceTotal) {
    var q = parseNumber(qty);
    if (isNaN(q) || q <= 0) return { error: 'Množství musí být číslo větší než 0.' };
    if (q > 1e7) return { error: 'Množství je příliš velké.' };
    if (catUnit === 'ks' && forceTotal && str(price) !== '') {
      // jiná jednotka u kategorie v ks (např. 50 g vlny): cena je za celý 1 ks (klubko), cena dávky se dopočítá poměrem
      var pu = parseNumber(price);
      if (isNaN(pu) || pu < 0 || pu > 1e9) return { error: 'Zadej cenu za celý 1 ks (od 0).' };
      return { qty: round6(q), unitPrice: round6(pu), total: round2(pu * round6(q)) };
    }
    if (catUnit !== 'ks' || forceTotal) {
      if (catUnit === 'ks' && str(priceTotal) === '') return { error: 'Zadej cenu za celý 1 ks (od 0).' };
      var t = parseNumber(priceTotal);
      if (isNaN(t) || t < 0 || t > 1e9) return { error: 'Zadej cenu celé dávky (od 0).' };
      return { qty: round6(q), unitPrice: round6(t / q), total: round2(t) };
    }
    if (!isInt(q)) return { error: 'Počet kusů musí být celé číslo.' };
    var p = parseNumber(price);
    if (isNaN(p) || p < 0 || p > 1e9) return { error: 'Zadej cenu za 1 ks (od 0).' };
    return { qty: q, unitPrice: round6(p), total: round2(p * q) };
  }

  /**
   * Jednotka skladu nové kategorie: 1–10 znaků, začíná písmenem (kvůli bezpečnému zápisu do Sheetu), jinak písmena, číslice, tečka, mezera.
   * 'ks' a 'g' se sjednotí na malá písmena. Vrací '' když je neplatná.
   */
  function normalizeUnit(raw) {
    var u = str(raw).replace(/\s+/g, ' ');
    if (!/^[A-Za-z\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F. ]{0,9}$/.test(u)) return '';
    var l = u.toLowerCase();
    return l === 'ks' || l === 'g' ? l : u.replace(/\s+$/, '');
  }

  function idNumber(id) {
    var m = /(\d+)\s*$/.exec(String(id));
    return m ? Number(m[1]) : 0;
  }

  function nextId(prefix, existingIds) {
    var max = 0;
    existingIds.forEach(function (id) {
      if (String(id).indexOf(prefix + '-') === 0) max = Math.max(max, idNumber(id));
    });
    var n = String(max + 1);
    while (n.length < 4) n = '0' + n;
    return prefix + '-' + n;
  }

  function sumLeft(batches) {
    return round6(batches.reduce(function (a, b) { return a + (Number(b.left) || 0); }, 0));
  }

  /**
   * FIFO: odečte qty z dávek od nejstarší (datum, pak číslo dávky).
   * batches: [{ id, date, left }]
   * Vrací { ok: true, consumed: [{ id, q }] } nebo { ok: false, available }.
   */
  function fifoConsume(batches, qty) {
    var avail = sumLeft(batches);
    if (qty - avail > EPS) return { ok: false, available: avail };
    var sorted = batches.filter(function (b) { return Number(b.left) > 0; }).sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return idNumber(a.id) - idNumber(b.id);
    });
    var need = qty, consumed = [];
    for (var i = 0; i < sorted.length && need > EPS; i++) {
      var take = Math.min(Number(sorted[i].left), need);
      take = round6(take);
      if (take > 0) { consumed.push({ id: sorted[i].id, q: take }); need = round6(need - take); }
    }
    return { ok: true, consumed: consumed };
  }

  /** Průměrná nákupní cena za jednotku ze zbývajících dávek (vážená, bez dávek bez ceny). */
  function averageUnitPrice(batches) {
    var q = 0, total = 0;
    batches.forEach(function (b) {
      var left = Number(b.left) || 0;
      if (left > 0 && b.unitPrice !== '' && b.unitPrice !== null && b.unitPrice !== undefined) {
        q += left;
        total += left * Number(b.unitPrice);
      }
    });
    return q > 0 ? round6(total / q) : null;
  }


  // ---------- produkty (krok 2) ----------

  /**
   * Množství ve složení produktu. Kategorie s dalšími jednotkami (vlna) smí být v hlavní jednotce desetinně (0,5 ks), další jednotky se přepočítají přes pole položky.
   * Ostatní kategorie se řídí jako běžný výdej (ks celé číslo, výplň v g).
   */
  function recipeQty(item, catUnit, qty, unit) {
    var u = str(unit) || catUnit;
    if (catUnit === 'ks' && u === 'ks' && altsOf(item).length) {
      var n = parseNumber(qty);
      if (isNaN(n) || n <= 0) return { error: 'Množství musí být číslo větší než 0.' };
      if (n > 1e7) return { error: 'Množství je příliš velké.' };
      return { qty: round6(n) };
    }
    return toStockQty(item, catUnit, qty, u);
  }

  // Kategorie, u kterých se k potřebě materiálu na 1 kus připočítává rezerva (v procentech z Nastavení).
  var RESERVE_CATS = ['vlna', 'vyplen'];
  var DEFAULT_RESERVE = 10;

  /** Násobitel potřeby materiálu: 1 + procento / 100 pro kategorie s rezervou, jinak 1. */
  function reserveFactor(cat, pct) {
    var p = Number(pct);
    if (!(p > 0) || RESERVE_CATS.indexOf(cat) < 0) return 1;
    return 1 + p / 100;
  }

  var PRODUCT_NAME_MAX = 100, PRODUCT_NOTE_MAX = 500, PRODUCT_MAX_LINES = 60;

  /**
   * Kontrola a normalizace produktu.
   * raw: { name, note, hours, rate, lines: [{ item, qty, unit }] }
   * itemsById: { id: item }; units: { catKey: 'ks'|'g' }
   * Vrací { product, errors }.
   */
  function validateProduct(raw, itemsById, units) {
    var errors = [];
    var r = raw || {};
    var name = str(r.name), note = str(r.note);
    if (!name) errors.push('Zadej název produktu.');
    if (name.length > PRODUCT_NAME_MAX) errors.push('Název je příliš dlouhý (max. ' + PRODUCT_NAME_MAX + ' znaků).');
    if (note.length > PRODUCT_NOTE_MAX) errors.push('Poznámka je příliš dlouhá (max. ' + PRODUCT_NOTE_MAX + ' znaků).');
    var hours = 0;
    if (str(r.hours) !== '') {
      hours = parseNumber(r.hours);
      if (isNaN(hours) || hours < 0 || hours > 10000) { errors.push('Počet hodin musí být číslo od 0.'); hours = 0; }
    }
    var rate = null;
    if (str(r.rate) !== '') {
      rate = parseNumber(r.rate);
      if (isNaN(rate) || rate < 0 || rate > 1e6) { errors.push('Hodinová sazba musí být číslo od 0.'); rate = null; }
    }
    var lines = [], seen = {};
    var raws = Array.isArray(r.lines) ? r.lines : [];
    if (raws.length > PRODUCT_MAX_LINES) errors.push('Složení je příliš dlouhé (max. ' + PRODUCT_MAX_LINES + ' řádků).');
    raws.slice(0, PRODUCT_MAX_LINES).forEach(function (l, i) {
      var id = str(l && l.item);
      var it = itemsById[id];
      var label = 'Řádek ' + (i + 1) + ': ';
      if (!it) { errors.push(label + 'položka neexistuje.'); return; }
      if (seen[id]) { errors.push(label + 'položka je ve složení dvakrát.'); return; }
      seen[id] = true;
      var catUnit = units[it.cat] || 'ks';
      var unit = str(l.unit) || catUnit;
      var q = recipeQty(it, catUnit, l.qty, unit);
      if (q.error) { errors.push(label + q.error); return; }
      lines.push({ item: id, qty: round6(parseNumber(l.qty)), unit: unit });
    });
    return { product: { name: name, note: note, hours: round6(hours), rate: rate, lines: lines }, errors: errors };
  }

  /** Množství řádku v jednotce skladu (nebo null, když položka chybí / nejde přepočítat). */
  function lineStockQty(line, itemsById, units) {
    var it = itemsById[line.item];
    if (!it) return null;
    var r = recipeQty(it, units[it.cat] || 'ks', line.qty, line.unit);
    return r.error ? null : r.qty;
  }

  /**
   * Cena produktu. batchesByItem: { id: [dávky se zbývajícím množstvím] }; položka může mít lastPrice (cena poslední dávky).
   * Cena za jednotku skladu = průměr dávek skladem, jinak cena poslední dávky, jinak bez ceny.
   */
  function productCost(product, itemsById, batchesByItem, units, defaultRate, reservePct) {
    var material = 0, complete = true, lines = [];
    product.lines.forEach(function (l) {
      var it = itemsById[l.item];
      var sq = lineStockQty(l, itemsById, units);
      var up = null;
      if (it) {
        up = averageUnitPrice(batchesByItem[l.item] || []);
        if (up === null && it.lastPrice !== '' && it.lastPrice !== null && it.lastPrice !== undefined) up = Number(it.lastPrice);
      }
      var f = it ? reserveFactor(it.cat, reservePct) : 1;
      var cost = sq !== null && up !== null ? round2(sq * f * up) : null;
      if (cost === null) complete = false; else material += cost;
      lines.push({ item: l.item, qty: l.qty, unit: l.unit, stockQty: sq, unitPrice: up, cost: cost, factor: f });
    });
    var rate = product.rate !== null && product.rate !== undefined && product.rate !== '' ? Number(product.rate) : (Number(defaultRate) || 0);
    var labor = round2((Number(product.hours) || 0) * rate);
    material = round2(material);
    return { lines: lines, material: material, labor: labor, rate: rate, total: round2(material + labor), complete: complete };
  }

  /**
   * Kolik kusů lze vyrobit z aktuálního skladu (0, když cokoli chybí nebo nejde přepočítat).
   * U vlny a výplně se potřeba na kus zvětší o rezervu (reservePct); výsledek se zaokrouhluje vždy dolů na celé kusy.
   */
  function producible(product, itemsById, units, reservePct) {
    if (!product.lines.length) return 0;
    var min = Infinity;
    for (var i = 0; i < product.lines.length; i++) {
      var l = product.lines[i];
      var sq = lineStockQty(l, itemsById, units);
      if (sq === null || sq <= 0) return 0;
      var it = itemsById[l.item];
      var have = Number(it.stav) || 0;
      min = Math.min(min, Math.floor((have + EPS) / (sq * reserveFactor(it.cat, reservePct))));
    }
    return isFinite(min) ? min : 0;
  }

  /**
   * Co chybí na výrobu dalšího kusu. Vrací jen tehdy, když nejde vyrobit ani jeden kus (producible = 0),
   * jinak []. Pro každý řádek, kde zásoba nestačí: { item, unit, have, need, missing } v jednotce řádku složení,
   * potřeba včetně rezervy u vlny a výplně. Řádky, které nejdou přepočítat, a smazané položky se přeskočí.
   */
  function shortage(product, itemsById, units, reservePct) {
    if (!product.lines.length || producible(product, itemsById, units, reservePct) > 0) return [];
    var out = [];
    product.lines.forEach(function (l) {
      var it = itemsById[l.item];
      var sq = lineStockQty(l, itemsById, units);
      if (!it || sq === null || sq <= 0) return;
      var f = reserveFactor(it.cat, reservePct);
      var have = Number(it.stav) || 0;
      if (sq * f - have <= EPS) return;
      var perStock = Number(l.qty) / sq;   // jednotek řádku na 1 jednotku skladu
      out.push({ item: l.item, unit: l.unit, have: round6(have * perStock), need: round6(Number(l.qty) * f), missing: round6((sq * f - have) * perStock) });
    });
    return out;
  }

  /**
   * Potřebné množství všech řádků pro daný počet kusů a seznam chybějících.
   * actual (nepovinné): { idPoložky: skutečně spotřebované množství za všechny kusy v jednotce řádku složení }.
   * Bez něj se bere množství ze složení × počet kusů (bez rezervy). 0 = položka se nespotřebuje.
   * Vrací { needs: [{ item, need (v jednotce skladu), planned, used (v jednotce řádku), unit }], missing, unresolved, invalid }.
   */
  function productNeeds(product, itemsById, units, pieces, actual) {
    var needs = [], missing = [], unresolved = [], invalid = [];
    product.lines.forEach(function (l) {
      var sq = lineStockQty(l, itemsById, units);
      var it = itemsById[l.item];
      if (sq === null) { unresolved.push(l.item); return; }
      var need = round6(sq * pieces);
      var planned = round6(Number(l.qty) * pieces);
      var used = planned;
      var ov = actual ? actual[l.item] : undefined;
      if (ov !== undefined && ov !== null && str(ov) !== '') {
        var n = parseNumber(ov);
        if (isNaN(n) || n < 0 || n > 1e7) { invalid.push(l.item); return; }
        if (n === 0) { need = 0; used = 0; }
        else {
          var r = recipeQty(it, units[it.cat] || 'ks', n, l.unit);
          if (r.error) { invalid.push(l.item); return; }
          need = r.qty; used = round6(n);
        }
      }
      var have = Number(it.stav) || 0;
      needs.push({ item: l.item, need: need, planned: planned, used: used, unit: l.unit });
      if (need - have > EPS) missing.push({ item: l.item, need: need, have: have, missing: round6(need - have) });
    });
    return { needs: needs, missing: missing, unresolved: unresolved, invalid: invalid };
  }

  // ---------- prodeje ----------

  function salesRowMaterial(x) {
    if (x.materialTotal !== '' && x.materialTotal !== undefined && x.materialTotal !== null) return Number(x.materialTotal);
    if (x.material === '' || x.material === undefined || x.material === null) return null;
    return round2(Number(x.material) * Number(x.pieces));
  }

  /**
   * Přehled prodejů z výdejů produktů. issues: [{ id, time, product, name, pieces, material, materialTotal, price, priceTotal, status, complete }]
   * opts: { product, from, to (YYYY-MM-DD), showReturned }
   * Zisk = prodejní cena celkem − materiál (bez práce). Vrácené výdeje se do součtů nepočítají. Výdeje bez ceny jsou zvlášť.
   * Vrací { rows, totals, products }.
   */
  function salesSummary(issues, opts) {
    var o = opts || {};
    var rows = [], seen = {}, products = [];
    var t = { count: 0, pieces: 0, revenue: 0, cost: 0, profit: 0, unpricedCount: 0, unpricedPieces: 0, unpricedCost: 0, incomplete: 0, returned: 0 };
    (issues || []).forEach(function (x) {
      if (!seen[x.product]) { seen[x.product] = true; products.push({ id: x.product, name: x.name }); }
      var day = String(x.time || '').slice(0, 10);
      if (o.product && x.product !== o.product) return;
      if (o.from && day < o.from) return;
      if (o.to && day > o.to) return;
      var returned = str(x.status) !== '';
      if (returned) { t.returned++; if (!o.showReturned) return; }
      var mat = salesRowMaterial(x);
      var priced = x.priceTotal !== '' && x.priceTotal !== undefined && x.priceTotal !== null;
      var row = {
        id: x.id, time: x.time, product: x.product, name: x.name, pieces: x.pieces, price: x.price,
        priceTotal: priced ? Number(x.priceTotal) : null, material: mat, priced: priced, returned: returned,
        incomplete: x.complete === false, profit: priced && mat !== null ? round2(Number(x.priceTotal) - mat) : null
      };
      rows.push(row);
      if (returned) return;
      if (priced) {
        t.count++; t.pieces += Number(x.pieces) || 0;
        t.revenue += row.priceTotal;
        if (mat !== null) { t.cost += mat; }
        if (row.incomplete) t.incomplete++;
      } else {
        t.unpricedCount++; t.unpricedPieces += Number(x.pieces) || 0;
        if (mat !== null) t.unpricedCost += mat;
      }
    });
    t.revenue = round2(t.revenue); t.cost = round2(t.cost); t.unpricedCost = round2(t.unpricedCost);
    t.profit = round2(t.revenue - t.cost);
    products.sort(function (a, b) { return fold(a.name) < fold(b.name) ? -1 : 1; });
    return { rows: rows, totals: t, products: products };
  }

  /** Klíč složení pro hledání duplicit: stejné položky a stejná množství (v jednotce skladu). */
  function productKey(product, itemsById, units) {
    return product.lines.map(function (l) {
      var sq = lineStockQty(l, itemsById, units);
      return l.item + '|' + (sq === null ? 'x' + l.qty + l.unit : String(round6(sq)));
    }).sort().join(';');
  }

  function findProductDuplicate(products, itemsById, units, product, excludeId) {
    var key = productKey(product, itemsById, units);
    if (key === '') return null;   // produkt bez materiálu (jen návod) se s jiným nepovažuje za duplicitní
    for (var i = 0; i < products.length; i++) {
      if (excludeId && products[i].id === excludeId) continue;
      if (productKey(products[i], itemsById, units) === key) return products[i];
    }
    return null;
  }



  // ---------- umístění ----------

  var UNSORTED_NAME = 'Nezatříděno';

  /**
   * Zásoba položky po umístěních z dávek: [{ id, name, qty }] – nejdřív umístění v pořadí seznamu (hlavní první), nakonec nezatříděno (id '').
   * Dávky s neznámým umístěním se počítají do nezatříděno. Bez zásoby se umístění vynechá, pokud není includeEmpty.
   */
  function locStock(batches, itemId, locations, includeEmpty) {
    var known = {}, qty = {};
    (locations || []).forEach(function (l) { known[l.id] = true; qty[l.id] = 0; });
    qty[''] = 0;
    (batches || []).forEach(function (b) {
      if (itemId && b.item !== itemId) return;
      var l = known[b.loc] ? b.loc : '';
      qty[l] = round6(qty[l] + (Number(b.left) || 0));
    });
    var out = (locations || []).map(function (l) { return { id: l.id, name: l.name, qty: qty[l.id] }; });
    out.push({ id: '', name: UNSORTED_NAME, qty: qty[''] });
    return out.filter(function (x) { return includeEmpty ? (x.id !== '' || x.qty > 0) : x.qty > EPS; });
  }

  /**
   * Návrh odkud vzít množství need: první umístění v pořadí, kde to samo stačí; jinak se bere od největší zásoby dál.
   * list: výstup locStock. Vrací { parts: [{ loc, q }], short } (short > 0 = celkem je zásoby méně).
   */
  function suggestAlloc(need, list) {
    var n = round6(Number(need) || 0);
    if (n <= 0) return { parts: [], short: 0 };
    var avail = list.filter(function (x) { return x.qty > EPS; });
    for (var i = 0; i < avail.length; i++) {
      if (avail[i].qty + EPS >= n) return { parts: [{ loc: avail[i].id, q: n }], short: 0 };
    }
    var sorted = avail.slice().sort(function (a, b) { return b.qty - a.qty; });
    var parts = [], rest = n;
    for (var j = 0; j < sorted.length && rest > EPS; j++) {
      var take = round6(Math.min(sorted[j].qty, rest));
      parts.push({ loc: sorted[j].id, q: take });
      rest = round6(rest - take);
    }
    return { parts: parts, short: rest > EPS ? rest : 0 };
  }

  // ---------- PDF návody k produktům ----------

  var MAX_MANUAL_BYTES = 15 * 1024 * 1024, MAX_PRODUCT_MANUALS = 10, MANUAL_NAME_MAX = 120;

  /** Velikost souboru česky: 1,2 MB, 340 kB. */
  function fmtBytes(n) {
    var b = Number(n) || 0;
    if (b >= 1048576) return fmt(b / 1048576, 1) + ' MB';
    if (b >= 1024) return fmt(b / 1024, 0) + ' kB';
    return b + ' B';
  }

  /** Název souboru bez cesty, max délka, vždy končí na .pdf. */
  function manualFileName(name) {
    var n = str(name).split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
    if (!/\.pdf$/i.test(n)) n = n + '.pdf';
    if (n.length > MANUAL_NAME_MAX) n = n.slice(0, MANUAL_NAME_MAX - 4).replace(/\s+$/, '') + '.pdf';
    return n;
  }

  /** Kontrola souboru před nahráním: PDF, nepráznivý, do 15 MB. Vrací { name } nebo { error }. */
  function validateManualFile(name, size, type) {
    var n = str(name);
    var isPdf = /\.pdf$/i.test(n) || str(type).toLowerCase() === 'application/pdf';
    if (!n || !isPdf) return { error: 'Nahrát jde jen soubor PDF.' };
    var s = Number(size);
    if (!isFinite(s) || s <= 0) return { error: 'Soubor je prázdný.' };
    if (s > MAX_MANUAL_BYTES) return { error: 'Soubor má ' + fmtBytes(s) + ' – velikost souboru povoluje stanovený limit ' + Math.round(MAX_MANUAL_BYTES / 1048576) + ' MB.' };
    return { name: manualFileName(n) };
  }

  /** Počet kusů při vyskladnění produktu: celé číslo 1 a víc. */
  function validatePieces(v) {
    var n = parseNumber(v);
    if (isNaN(n) || !isInt(n) || n < 1 || n > 10000) return { error: 'Počet kusů musí být celé číslo od 1.' };
    return { pieces: n };
  }

  /** Nepovinná prodejní cena za 1 kus. */
  function validateSalePrice(v) {
    if (str(v) === '') return { price: '' };
    var p = parseNumber(v);
    if (isNaN(p) || p < 0 || p > 1e9) return { error: 'Prodejní cena musí být číslo od 0.' };
    return { price: round2(p) };
  }

  // ---------- hledání a filtry (web) ----------

  function searchText(item, categories) {
    var cat = categories.filter(function (c) { return c.key === item.cat; })[0];
    var parts = [item.id, item.ean, cat ? cat.name : item.cat];
    Object.keys(item.vals || {}).forEach(function (k) {
      var v = item.vals[k];
      parts.push(v);
      if (typeof v === 'number') parts.push(fmt(v, 3)); // i zápis s českou čárkou (2,5)
    });
    return fold(parts.join(' '));
  }

  function isLow(item) {
    return item.min !== '' && item.min !== null && item.min !== undefined && Number(item.stav) < Number(item.min);
  }

  /**
   * filters: { cat, vals: { klíč: hodnota }, low: bool }
   * Každé slovo v dotazu musí být obsaženo (bez diakritiky a velikosti písmen).
   */
  function searchItems(items, categories, query, filters) {
    var flt = filters || {};
    var words = fold(query).split(' ').filter(Boolean);
    return items.filter(function (it) {
      if (flt.cat && it.cat !== flt.cat) return false;
      if (flt.low && !isLow(it)) return false;
      if (flt.vals) {
        var keys = Object.keys(flt.vals);
        for (var i = 0; i < keys.length; i++) {
          if (flt.vals[keys[i]] === '' || flt.vals[keys[i]] === undefined) continue;
          if (fold(it.vals[keys[i]]) !== fold(flt.vals[keys[i]])) return false;
        }
      }
      if (!words.length) return true;
      var hay = searchText(it, categories);
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
  }

  /** Krátký popis položky pro historii a seznamy. */
  function describe(item, categories, fields) {
    var cat = categories.filter(function (c) { return c.key === item.cat; })[0];
    var parts = [cat ? cat.name : item.cat];
    (fields || []).filter(function (x) { return x.cat === item.cat && x.visible; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); })
      .forEach(function (fd) {
        var v = item.vals ? item.vals[fd.key] : '';
        if (v === '' || v === undefined) return;
        parts.push(fd.type === 'cislo' ? fmt(v, 3) + (fd.unit ? ' ' + fd.unit : '') : v);
      });
    return parts.join(' · ');
  }

  /** Výčet položek pro hlášku „kde se používá“ (max 3 + „a N dalších“). */
  function usageList(used, categories, fields) {
    var names = used.slice(0, 3).map(function (it) { return describe(it, categories, fields); });
    var more = used.length - names.length;
    return names.join('; ') + (more > 0 ? ' a ' + more + (more === 1 ? ' další' : more < 5 ? ' další' : ' dalších') : '');
  }

  /** Smí se pole smazat? Vrací text důvodu, nebo '' když ano. */
  function fieldDeleteProblem(fd, items, categories, fields) {
    if (!fd) return 'Pole neexistuje.';
    var inCat = (fields || []).filter(function (x) { return x.cat === fd.cat; });
    if (inCat.length <= 1) return 'Je to poslední pole v kategorii. Kategorie musí mít aspoň jedno pole.';
    var cat = (categories || []).filter(function (c) { return c.key === fd.cat; })[0];
    if (cat && (cat.alts || []).some(function (a) { return a.field === fd.key; })) {
      return 'Pole se používá k přepočtu jednotek kategorie ' + cat.name + '.';
    }
    var used = (items || []).filter(function (it) {
      if (it.cat !== fd.cat) return false;
      var v = it.vals ? it.vals[fd.key] : '';
      return v !== '' && v !== undefined && v !== null;
    });
    if (used.length) return 'Pole se používá u položek (' + used.length + '): ' + usageList(used, categories, fields) + '.';
    return '';
  }

  /** Smí se hodnota odebrat ze seznamu? Vrací text důvodu, nebo ''. */
  function listValueDeleteProblem(list, value, items, fields, categories) {
    var f = fold(value);
    var users = (fields || []).filter(function (x) { return x.list === list; });
    var asDefault = users.filter(function (x) { return x.def !== '' && x.def !== undefined && fold(x.def) === f; })[0];
    if (asDefault) return 'Hodnota je výchozí u pole „' + asDefault.name + '“ v kategorii ' + ((categories || []).filter(function (c) { return c.key === asDefault.cat; })[0] || { name: asDefault.cat }).name + '.';
    var used = (items || []).filter(function (it) {
      return users.some(function (x) {
        return x.cat === it.cat && it.vals && it.vals[x.key] !== undefined && fold(it.vals[x.key]) === f;
      });
    });
    if (used.length) return 'Hodnota se používá u položek (' + used.length + '): ' + usageList(used, categories, fields) + '.';
    return '';
  }

  // ---------- přihlášení: blokace a tokeny ----------

  function authStatus(state, now) {
    var st = state || {};
    if (st.until && st.until > now) return { locked: true, until: st.until, attemptsLeft: 0 };
    var recent = (st.fails || []).filter(function (t) { return now - t < FAIL_WINDOW_MS; });
    return { locked: false, until: 0, attemptsLeft: Math.max(0, LOCK_AFTER - recent.length) };
  }

  function authRegisterFail(state, now) {
    var st = state || {};
    if (st.until && st.until > now) return { fails: [], until: st.until };
    var recent = (st.fails || []).filter(function (t) { return now - t < FAIL_WINDOW_MS; });
    recent.push(now);
    if (recent.length >= LOCK_AFTER) return { fails: [], until: now + LOCK_MS };
    return { fails: recent, until: 0 };
  }

  function authRegisterSuccess() { return { fails: [], until: 0 }; }

  function tokenValid(rec, now, pinHash) {
    return !!rec && rec.exp > now && rec.ph === pinHash;
  }

  // zahodí prošlé tokeny a nechá nejvýš max nejnovějších
  function pruneTokens(map, now, max) {
    var keys = Object.keys(map || {}).filter(function (k) { return map[k].exp > now; })
      .sort(function (a, b) { return map[b].exp - map[a].exp; })
      .slice(0, max || MAX_TOKENS);
    var out = {};
    keys.forEach(function (k) { out[k] = map[k]; });
    return out;
  }

  return {
    EPS: EPS, LOCK_AFTER: LOCK_AFTER, LOCK_MS: LOCK_MS, FAIL_WINDOW_MS: FAIL_WINDOW_MS,
    TOKEN_TTL_MS: TOKEN_TTL_MS, MAX_TOKENS: MAX_TOKENS,
    FIXED_HEADERS: FIXED_HEADERS, FIELD_TYPES: FIELD_TYPES, COLORS: COLORS,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES, DEFAULT_FIELDS: DEFAULT_FIELDS, DEFAULT_LISTS: DEFAULT_LISTS,
    str: str, round6: round6, round2: round2, fold: fold, parseNumber: parseNumber, fmt: fmt, isInt: isInt, isRid: isRid,
    headerFor: headerFor, categoryFields: categoryFields, defaultsFor: defaultsFor, salesSummary: salesSummary, stockUnit: stockUnit, normalizeUnit: normalizeUnit, parseAlts: parseAlts, stringifyAlts: stringifyAlts, altsOf: altsOf, unitsOf: unitsOf, DEFAULT_ALTS: DEFAULT_ALTS, slugify: slugify,
    validateValues: validateValues, validateEan: validateEan, validateMin: validateMin,
    itemKey: itemKey, findDuplicate: findDuplicate, eanKey: eanKey, findByEan: findByEan,
    totals: totals, categoryTotals: categoryTotals,
    toStockQty: toStockQty, makeBatch: makeBatch, validateUnitPrice: validateUnitPrice, idNumber: idNumber, nextId: nextId, sumLeft: sumLeft,
    shortage: shortage, fifoConsume: fifoConsume, averageUnitPrice: averageUnitPrice,
    recipeQty: recipeQty, validateProduct: validateProduct, lineStockQty: lineStockQty, productCost: productCost,
    reserveFactor: reserveFactor, RESERVE_CATS: RESERVE_CATS, DEFAULT_RESERVE: DEFAULT_RESERVE, producible: producible, productNeeds: productNeeds, productKey: productKey, findProductDuplicate: findProductDuplicate,
    locStock: locStock, suggestAlloc: suggestAlloc, UNSORTED_NAME: UNSORTED_NAME,
    fmtBytes: fmtBytes, manualFileName: manualFileName, validateManualFile: validateManualFile, MAX_MANUAL_BYTES: MAX_MANUAL_BYTES, MAX_PRODUCT_MANUALS: MAX_PRODUCT_MANUALS,
    validatePieces: validatePieces, validateSalePrice: validateSalePrice,
    PRODUCT_NAME_MAX: PRODUCT_NAME_MAX, PRODUCT_NOTE_MAX: PRODUCT_NOTE_MAX,
    searchItems: searchItems, isLow: isLow, describe: describe, fieldDeleteProblem: fieldDeleteProblem, listValueDeleteProblem: listValueDeleteProblem,
    authStatus: authStatus, authRegisterFail: authRegisterFail, authRegisterSuccess: authRegisterSuccess,
    tokenValid: tokenValid, pruneTokens: pruneTokens
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
