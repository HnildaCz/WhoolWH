const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Core = require('../shared/core.js');

const CATS = Core.DEFAULT_CATEGORIES;
const FIELDS = Core.DEFAULT_FIELDS.map((f, i) => Object.assign({}, f, { order: i }));
const fieldsByCat = {};
CATS.forEach((c) => { fieldsByCat[c.key] = Core.categoryFields(FIELDS, c.key); });
const LISTS = Core.DEFAULT_LISTS;

// ---------- kopie sdílené logiky ----------

test('kopie core.js v backendu a webu jsou shodné se zdrojem (spusť npm run sync)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'shared', 'core.js'), 'utf8');
  ['backend/Core.gs', 'web/core.js'].forEach((p) => {
    const f = path.join(__dirname, '..', p);
    assert.ok(fs.existsSync(f), p + ' neexistuje');
    assert.equal(fs.readFileSync(f, 'utf8'), src, p + ' není shodný se shared/core.js');
  });
});

// ---------- čísla ----------

test('parseNumber: čárka, tečka, mezery a nesmysly', () => {
  assert.equal(Core.parseNumber('1,5'), 1.5);
  assert.equal(Core.parseNumber('1.5'), 1.5);
  assert.equal(Core.parseNumber(' 1 000,25 '), 1000.25);
  assert.equal(Core.parseNumber(7), 7);
  assert.ok(isNaN(Core.parseNumber('')));
  assert.ok(isNaN(Core.parseNumber('abc')));
  assert.ok(isNaN(Core.parseNumber('1,2,3')));
  assert.ok(isNaN(Core.parseNumber('1.000,5')));
  assert.ok(isNaN(Core.parseNumber(NaN)));
  assert.ok(isNaN(Core.parseNumber(Infinity)));
});

test('fmt: české zobrazení čísel', () => {
  assert.equal(Core.fmt(1.5), '1,5');
  assert.equal(Core.fmt(2), '2');
  assert.equal(Core.fmt(1.23456, 2), '1,23');
  assert.equal(Core.fmt('', 2), '');
  assert.equal(Core.fmt(null), '');
});

test('fold: bez diakritiky, velikosti písmen a nadbytečných mezer', () => {
  assert.equal(Core.fold('  Černá   Šedá '), 'cerna seda');
  assert.equal(Core.fold(null), '');
});

// ---------- definice kategorií ----------

test('výchozí kategorie a pole odpovídají specifikaci', () => {
  assert.deepEqual(CATS.map((c) => c.key), ['vlna', 'oci', 'haceky', 'vyplen', 'krabicky', 'obalky']);
  assert.equal(Core.stockUnit(CATS, 'vyplen'), 'g');
  assert.equal(Core.stockUnit(CATS, 'vlna'), 'ks');
  assert.deepEqual(fieldsByCat.vlna.map((x) => x.key), ['znacka', 'barva', 'navin', 'hmotnost']);
  assert.deepEqual(fieldsByCat.oci.map((x) => x.key), ['barva', 'velikost', 'tvar']);
  assert.deepEqual(fieldsByCat.haceky.map((x) => x.key), ['velikost', 'typ']);
  assert.deepEqual(fieldsByCat.vyplen, []);
  assert.deepEqual(fieldsByCat.krabicky.map((x) => x.key), ['sirka', 'delka', 'vyska', 'zavek']);
  assert.deepEqual(fieldsByCat.obalky.map((x) => x.key), ['sirka', 'delka', 'zavek']);
  assert.deepEqual(Core.DEFAULT_LISTS.typ_hacku, ['basic', 'ergonomický', 'průměrný']);
});

test('oči mají výchozí barvu černá', () => {
  assert.deepEqual(Core.defaultsFor(fieldsByCat.oci), { barva: 'černá' });
  assert.ok(LISTS.barva_oci.indexOf('černá') >= 0);
});

test('všechna výchozí pole jsou povinná a mají platný typ a existující seznam', () => {
  FIELDS.forEach((f) => {
    assert.equal(f.required, true);
    assert.ok(Core.FIELD_TYPES.indexOf(f.type) >= 0);
    if (f.type === 'vyber') assert.ok(Object.prototype.hasOwnProperty.call(LISTS, f.list), f.list);
  });
});

test('headerFor přidává jednotku', () => {
  assert.equal(Core.headerFor({ name: 'Návin', unit: 'm' }), 'Návin (m)');
  assert.equal(Core.headerFor({ name: 'Barva', unit: '' }), 'Barva');
});

test('hlavičky polí se nekříží s pevnými sloupci', () => {
  FIELDS.forEach((f) => assert.equal(Core.FIXED_HEADERS.indexOf(Core.headerFor(f)), -1));
});

// ---------- validace polí ----------

const lists = Object.assign({}, LISTS, { znacka_vlna: ['Drops', 'Alize'] });

test('validateValues: platná vlna', () => {
  const r = Core.validateValues(fieldsByCat.vlna, lists, { znacka: 'drops', barva: 'BÍLÁ', navin: '120,5', hmotnost: '50' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.values, { znacka: 'Drops', barva: 'bílá', navin: 120.5, hmotnost: 50 });
});

test('validateValues: povinná pole a hodnoty mimo seznam', () => {
  const r = Core.validateValues(fieldsByCat.vlna, lists, { znacka: 'Neznámá', barva: '', navin: '0', hmotnost: 'x' });
  assert.equal(r.errors.length, 4);
});

test('validateValues: číslo musí být větší než 0 a rozumně velké', () => {
  assert.equal(Core.validateValues(fieldsByCat.haceky, lists, { velikost: '-2', typ: 'basic' }).errors.length, 1);
  assert.equal(Core.validateValues(fieldsByCat.haceky, lists, { velikost: '1e12', typ: 'basic' }).errors.length, 1);
  assert.equal(Core.validateValues(fieldsByCat.haceky, lists, { velikost: '2,5', typ: 'basic' }).errors.length, 0);
});

test('validateValues: skrytá pole se nevalidují ani nevracejí', () => {
  const fields = fieldsByCat.haceky.map((f) => (f.key === 'typ' ? Object.assign({}, f, { visible: false }) : f));
  const r = Core.validateValues(fields, lists, { velikost: 3 });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.values, { velikost: 3 });
});

test('validateValues: nepovinné pole může být prázdné; ano/ne a text', () => {
  const fields = [
    { key: 'pozn', name: 'Pozn', type: 'text', required: false, visible: true },
    { key: 'sklo', name: 'Sklo', type: 'ano_ne', required: true, visible: true }
  ];
  assert.deepEqual(Core.validateValues(fields, {}, { sklo: 'Ano' }).values, { pozn: '', sklo: 'ano' });
  assert.equal(Core.validateValues(fields, {}, { sklo: 'možná' }).errors.length, 1);
  assert.equal(Core.validateValues(fields, {}, { sklo: false }).values.sklo, 'ne');
  assert.equal(Core.validateValues(fields, {}, { pozn: 'x'.repeat(201), sklo: 'ano' }).errors.length, 1);
});

test('validateEan a validateMin', () => {
  assert.equal(Core.validateEan(' 859 123 ').ean, '859123');
  assert.ok(Core.validateEan('1'.repeat(41)).error);
  assert.equal(Core.validateEan('').ean, '');
  assert.equal(Core.validateMin('').min, '');
  assert.equal(Core.validateMin('2,5').min, 2.5);
  assert.ok(Core.validateMin('-1').error);
  assert.ok(Core.validateMin('abc').error);
});

// ---------- duplicity ----------

function item(id, cat, vals, ean, stav) { return { id: id, cat: cat, vals: vals, ean: ean || '', stav: stav || 0, min: '' }; }

test('findDuplicate: stejná kombinace polí bez ohledu na velikost písmen, mezery a čárku', () => {
  const items = [item('P-0001', 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 120.5, hmotnost: 50 })];
  const dup = Core.findDuplicate(items, fieldsByCat, 'vlna', { znacka: 'DROPS', barva: ' Bílá ', navin: 120.5, hmotnost: 50 }, '');
  assert.equal(dup.type, 'pole');
  assert.equal(dup.item.id, 'P-0001');
  const other = Core.findDuplicate(items, fieldsByCat, 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 100, hmotnost: 50 }, '');
  assert.equal(other, null);
});

test('findDuplicate: stejné hodnoty v jiné kategorii nejsou duplicita', () => {
  const items = [item('P-0001', 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' })];
  assert.equal(Core.findDuplicate(items, fieldsByCat, 'haceky', { velikost: 10, typ: 'basic' }, ''), null);
});

test('findDuplicate: EAN musí být unikátní, vlastní položka se vynechá', () => {
  const items = [item('P-0001', 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 1, hmotnost: 1 }, '8591')];
  const d = Core.findDuplicate(items, fieldsByCat, 'oci', { barva: 'černá', velikost: 5, tvar: 'kulaté' }, '8591');
  assert.equal(d.type, 'ean');
  assert.equal(Core.findDuplicate(items, fieldsByCat, 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 1, hmotnost: 1 }, '8591', 'P-0001'), null);
});

test('findDuplicate: prázdný EAN se mezi sebou nepovažuje za shodný', () => {
  const items = [item('P-0001', 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' }, '')];
  assert.equal(Core.findDuplicate(items, fieldsByCat, 'oci', { barva: 'černá', velikost: 12, tvar: 'kulaté' }, ''), null);
});

// ---------- celkové hodnoty ----------

test('totals: vlna ks × hmotnost a ks × návin, výplň přímo v gramech', () => {
  assert.deepEqual(Core.totals({ cat: 'vlna', stav: 3, vals: { hmotnost: 50, navin: 120.5 } }), { g: 150, m: 361.5 });
  assert.deepEqual(Core.totals({ cat: 'vlna', stav: 1.6, vals: { hmotnost: 50, navin: 100 } }), { g: 80, m: 160 });
  assert.deepEqual(Core.totals({ cat: 'vyplen', stav: 750.5, vals: {} }), { g: 750.5, m: null });
  assert.deepEqual(Core.totals({ cat: 'oci', stav: 5, vals: {} }), { g: null, m: null });
});

test('categoryTotals sečte položky', () => {
  const list = [
    { cat: 'vlna', stav: 2, vals: { hmotnost: 50, navin: 100 } },
    { cat: 'vlna', stav: 1, vals: { hmotnost: 100, navin: 200 } }
  ];
  assert.deepEqual(Core.categoryTotals(list), { items: 2, stav: 3, g: 200, m: 400 });
});

// ---------- množství ----------

test('toStockQty: ks, gramy u vlny, výplň v gramech', () => {
  const vlna = { cat: 'vlna', vals: { hmotnost: 50 } };
  assert.deepEqual(Core.toStockQty(vlna, 'ks', '2', 'ks'), { qty: 2 });
  assert.deepEqual(Core.toStockQty(vlna, 'ks', '80', 'g'), { qty: 1.6 });
  assert.ok(Core.toStockQty(vlna, 'ks', '1,5', 'ks').error);
  assert.ok(Core.toStockQty(vlna, 'ks', '0', 'ks').error);
  assert.ok(Core.toStockQty({ cat: 'oci', vals: {} }, 'ks', '5', 'g').error);
  assert.ok(Core.toStockQty({ cat: 'vlna', vals: {} }, 'ks', '5', 'g').error);
  assert.deepEqual(Core.toStockQty({ cat: 'vyplen', vals: {} }, 'g', '250,5', 'g'), { qty: 250.5 });
  assert.ok(Core.toStockQty({ cat: 'vyplen', vals: {} }, 'g', '2', 'ks').error);
  assert.ok(Core.toStockQty(vlna, 'ks', 'abc', 'ks').error);
  assert.ok(Core.toStockQty(vlna, 'ks', '1e9', 'ks').error);
});

test('toStockQty: gramy a zpět nezkreslují desetinná čísla (33 g z klubka 50 g)', () => {
  const r = Core.toStockQty({ cat: 'vlna', vals: { hmotnost: 50 } }, 'ks', '33', 'g');
  assert.equal(r.qty, 0.66);
});

// ---------- dávky ----------

test('makeBatch: cena za kus', () => {
  assert.deepEqual(Core.makeBatch('ks', 10, '45,90', ''), { qty: 10, unitPrice: 45.9, total: 459 });
  assert.ok(Core.makeBatch('ks', 1.5, 10, '').error);
  assert.ok(Core.makeBatch('ks', 1, '', '').error);
  assert.ok(Core.makeBatch('ks', 1, '-1', '').error);
  assert.deepEqual(Core.makeBatch('ks', 3, 0, ''), { qty: 3, unitPrice: 0, total: 0 });
});

test('makeBatch: výplň – cena za celou dávku, cena za gram se dopočítá', () => {
  const b = Core.makeBatch('g', 500, '', '120');
  assert.equal(b.qty, 500);
  assert.equal(b.total, 120);
  assert.equal(b.unitPrice, 0.24);
  assert.ok(Core.makeBatch('g', 500, 10, '').error);
});

test('nextId: pokračuje po nejvyšším a doplňuje nuly', () => {
  assert.equal(Core.nextId('P', []), 'P-0001');
  assert.equal(Core.nextId('P', ['P-0001', 'P-0009', 'D-0100']), 'P-0010');
  assert.equal(Core.nextId('D', ['D-9999']), 'D-10000');
});

test('fifoConsume: od nejstarší dávky, přes hranici dávky', () => {
  const batches = [
    { id: 'D-0002', date: '2026-02-01', left: 10 },
    { id: 'D-0001', date: '2026-01-01', left: 4 },
    { id: 'D-0003', date: '2026-02-01', left: 5 }
  ];
  const r = Core.fifoConsume(batches, 6);
  assert.equal(r.ok, true);
  assert.deepEqual(r.consumed, [{ id: 'D-0001', q: 4 }, { id: 'D-0002', q: 2 }]);
});

test('fifoConsume: stejné datum rozhoduje číslo dávky, prázdné dávky se přeskočí', () => {
  const batches = [
    { id: 'D-0010', date: '2026-02-01', left: 3 },
    { id: 'D-0002', date: '2026-02-01', left: 3 },
    { id: 'D-0001', date: '2026-02-01', left: 0 }
  ];
  assert.deepEqual(Core.fifoConsume(batches, 4).consumed, [{ id: 'D-0002', q: 3 }, { id: 'D-0010', q: 1 }]);
});

test('fifoConsume: nedostatek zásob se odmítne a vrátí dostupné množství', () => {
  const r = Core.fifoConsume([{ id: 'D-0001', date: '2026-01-01', left: 2 }], 3);
  assert.equal(r.ok, false);
  assert.equal(r.available, 2);
});

test('fifoConsume: desetinná množství bez zbytku (0,66 + 0,34 = 1)', () => {
  const batches = [{ id: 'D-0001', date: '2026-01-01', left: 1 }];
  const a = Core.fifoConsume(batches, 0.66);
  assert.deepEqual(a.consumed, [{ id: 'D-0001', q: 0.66 }]);
  const b = Core.fifoConsume([{ id: 'D-0001', date: '2026-01-01', left: 0.34 }], 0.34);
  assert.equal(b.ok, true);
});

test('averageUnitPrice: vážený průměr zbývajících dávek (10×40 + 10×50 = 45)', () => {
  const batches = [
    { id: 'D-0001', left: 10, unitPrice: 40 },
    { id: 'D-0002', left: 10, unitPrice: 50 },
    { id: 'D-0003', left: 0, unitPrice: 999 },
    { id: 'D-0004', left: 5, unitPrice: '' }
  ];
  assert.equal(Core.averageUnitPrice(batches), 45);
  assert.equal(Core.averageUnitPrice([]), null);
});

test('sumLeft', () => {
  assert.equal(Core.sumLeft([{ left: 0.1 }, { left: 0.2 }]), 0.3);
});

// ---------- hledání a filtry ----------

const items = [
  item('P-0001', 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 120, hmotnost: 50 }, '8591', 5),
  item('P-0002', 'vlna', { znacka: 'Alize', barva: 'červená', navin: 100, hmotnost: 100 }, '', 1),
  item('P-0003', 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' }, '', 40),
  item('P-0004', 'haceky', { velikost: 2.5, typ: 'basic' }, '', 3)
];
items[1].min = 2;
items[2].min = 50;

test('searchItems: bez diakritiky, více slov, EAN a ID', () => {
  const ids = (q, f) => Core.searchItems(items, CATS, q, f).map((i) => i.id);
  assert.deepEqual(ids('cervena'), ['P-0002']);
  assert.deepEqual(ids('CERNA oci'), ['P-0003']);
  assert.deepEqual(ids('vlna drops'), ['P-0001']);
  assert.deepEqual(ids('8591'), ['P-0001']);
  assert.deepEqual(ids('p-0004'), ['P-0004']);
  assert.deepEqual(ids('basic 2.5'), ['P-0004']);
  assert.deepEqual(ids('basic 2,5'), ['P-0004']);
  assert.deepEqual(ids('basic 3'), []);
  assert.deepEqual(ids(''), ['P-0001', 'P-0002', 'P-0003', 'P-0004']);
});

test('searchItems: filtr kategorie, hodnoty pole a nízký stav (pod minimem)', () => {
  const ids = (q, f) => Core.searchItems(items, CATS, q, f).map((i) => i.id);
  assert.deepEqual(ids('', { cat: 'vlna' }), ['P-0001', 'P-0002']);
  assert.deepEqual(ids('', { cat: 'vlna', vals: { znacka: 'drops' } }), ['P-0001']);
  assert.deepEqual(ids('', { low: true }), ['P-0002', 'P-0003']);
  assert.deepEqual(ids('', { cat: 'vlna', vals: { znacka: '' } }), ['P-0001', 'P-0002']);
});

test('isLow: přesně na minimu ještě není nízký stav, bez minima nikdy', () => {
  assert.equal(Core.isLow({ stav: 2, min: 2 }), false);
  assert.equal(Core.isLow({ stav: 1, min: 2 }), true);
  assert.equal(Core.isLow({ stav: 0, min: '' }), false);
});

test('describe: popis položky pro historii', () => {
  const d = Core.describe(items[0], CATS, FIELDS);
  assert.equal(d, 'Vlna · Drops · bílá · 120 m · 50 g');
});

// ---------- přihlášení ----------

test('authStatus a authRegisterFail: 5 špatných hesel zablokuje na 15 minut', () => {
  let st = null;
  const t0 = 1000000;
  assert.deepEqual(Core.authStatus(st, t0), { locked: false, until: 0, attemptsLeft: 5 });
  for (let i = 1; i <= 4; i++) {
    st = Core.authRegisterFail(st, t0 + i * 1000);
    assert.equal(Core.authStatus(st, t0 + i * 1000).attemptsLeft, 5 - i);
  }
  st = Core.authRegisterFail(st, t0 + 5000);
  const s = Core.authStatus(st, t0 + 5001);
  assert.equal(s.locked, true);
  assert.equal(s.until, t0 + 5000 + Core.LOCK_MS);
  assert.equal(s.attemptsLeft, 0);
  // po uplynutí blokace se počítadlo obnoví
  assert.deepEqual(Core.authStatus(st, t0 + 5000 + Core.LOCK_MS + 1), { locked: false, until: 0, attemptsLeft: 5 });
});

test('authRegisterFail během blokace nepředlužuje blokaci', () => {
  let st = null;
  for (let i = 0; i < 5; i++) st = Core.authRegisterFail(st, 1000 + i);
  const until = st.until;
  const again = Core.authRegisterFail(st, 5000);
  assert.equal(again.until, until);
});

test('starší špatné pokusy mimo okno se nepočítají; úspěch počítadlo vynuluje', () => {
  let st = null;
  st = Core.authRegisterFail(st, 0);
  st = Core.authRegisterFail(st, 1000);
  assert.equal(Core.authStatus(st, 1000).attemptsLeft, 3);
  assert.equal(Core.authStatus(st, Core.FAIL_WINDOW_MS + 5000).attemptsLeft, 5);
  assert.deepEqual(Core.authRegisterSuccess(), { fails: [], until: 0 });
});

test('tokeny: platnost 7 dní, vazba na heslo, ořez prošlých a přebytečných', () => {
  assert.equal(Core.TOKEN_TTL_MS, 7 * 24 * 3600 * 1000);
  const now = 1000;
  assert.equal(Core.tokenValid({ exp: 2000, ph: 'a' }, now, 'a'), true);
  assert.equal(Core.tokenValid({ exp: 2000, ph: 'a' }, now, 'b'), false);
  assert.equal(Core.tokenValid({ exp: 500, ph: 'a' }, now, 'a'), false);
  assert.equal(Core.tokenValid(undefined, now, 'a'), false);
  const map = { a: { exp: 500 }, b: { exp: 3000 }, c: { exp: 2000 }, d: { exp: 4000 } };
  assert.deepEqual(Object.keys(Core.pruneTokens(map, now, 2)).sort(), ['b', 'd']);
  assert.ok(!('a' in Core.pruneTokens(map, now, 10)));
});

test('isRid', () => {
  assert.equal(Core.isRid('abc123_-XYZ'), true);
  assert.equal(Core.isRid('ab'), false);
  assert.equal(Core.isRid('a b c d e f'), false);
  assert.equal(Core.isRid(123456), false);
});

test('slugify', () => {
  assert.equal(Core.slugify('Šňůry a lana'), 'snury_a_lana');
});

// ---------- krok 2: produkty ----------

const UNITS = { vlna: 'ks', oci: 'ks', haceky: 'ks', vyplen: 'g', krabicky: 'ks', obalky: 'ks' };
function mkItem(id, cat, vals, stav, extra) { return Object.assign({ id, cat, vals, stav, ean: '', min: '', foto: '', lastPrice: '' }, extra || {}); }
function mkItems(list) { const m = {}; list.forEach((i) => { m[i.id] = i; }); return m; }
const WOOL = mkItem('P-0001', 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 60, hmotnost: 50 }, 10);
const EYES = mkItem('P-0002', 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' }, 20);
const FILL = mkItem('P-0003', 'vyplen', {}, 500);
const HOOK = mkItem('P-0004', 'haceky', { velikost: 2.5, typ: 'basic' }, 3);
const ITEMS = mkItems([WOOL, EYES, FILL, HOOK]);

test('toStockQty: metry vlny se přepočítají přes návin', () => {
  assert.deepEqual(Core.toStockQty(WOOL, 'ks', '30', 'm'), { qty: 0.5 });
  assert.deepEqual(Core.toStockQty(WOOL, 'ks', '15,5', 'm'), { qty: Core.round6(15.5 / 60) });
  assert.ok(Core.toStockQty(EYES, 'ks', '3', 'm').error);
  assert.ok(Core.toStockQty(mkItem('x', 'vlna', { hmotnost: 50 }, 1), 'ks', '3', 'm').error, 'bez návinu');
  assert.ok(Core.toStockQty(WOOL, 'ks', '0', 'm').error);
});

test('recipeQty: vlna smí být desetinně v ks, ostatní ks jen celé', () => {
  assert.deepEqual(Core.recipeQty(WOOL, 'ks', '0,5', 'ks'), { qty: 0.5 });
  assert.deepEqual(Core.recipeQty(WOOL, 'ks', '25', 'g'), { qty: 0.5 });
  assert.deepEqual(Core.recipeQty(WOOL, 'ks', '30', 'm'), { qty: 0.5 });
  assert.ok(Core.recipeQty(EYES, 'ks', '1,5', 'ks').error);
  assert.deepEqual(Core.recipeQty(EYES, 'ks', '2', 'ks'), { qty: 2 });
  assert.deepEqual(Core.recipeQty(FILL, 'g', '30', 'g'), { qty: 30 });
  assert.ok(Core.recipeQty(WOOL, 'ks', '-1', 'ks').error);
});

test('validateProduct: povinné údaje a normalizace', () => {
  const ok = Core.validateProduct({ name: ' Medvídek ', note: 'x', hours: '2,5', rate: '', lines: [{ item: 'P-0001', qty: '30', unit: 'm' }, { item: 'P-0002', qty: '2', unit: 'ks' }] }, ITEMS, UNITS);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.product.name, 'Medvídek');
  assert.equal(ok.product.hours, 2.5);
  assert.equal(ok.product.rate, null);
  assert.deepEqual(ok.product.lines[0], { item: 'P-0001', qty: 30, unit: 'm' });

  const bad = Core.validateProduct({ name: '', hours: 'abc', rate: '-1', lines: [] }, ITEMS, UNITS);
  assert.ok(bad.errors.length >= 3);
  assert.ok(!bad.errors.some((e) => /složení/.test(e)), 'složení (materiál) je nepovinné');

  const dup = Core.validateProduct({ name: 'a', lines: [{ item: 'P-0002', qty: 1 }, { item: 'P-0002', qty: 2 }] }, ITEMS, UNITS);
  assert.ok(dup.errors.some((e) => /dvakrát/.test(e)));

  const missing = Core.validateProduct({ name: 'a', lines: [{ item: 'P-9999', qty: 1 }] }, ITEMS, UNITS);
  assert.ok(missing.errors.some((e) => /neexistuje/.test(e)));

  const long = Core.validateProduct({ name: 'x'.repeat(101), note: 'y'.repeat(501), lines: [{ item: 'P-0002', qty: 1 }] }, ITEMS, UNITS);
  assert.equal(long.errors.length, 2);
});

test('productCost: průměr dávek skladem, poslední cena při stavu 0, práce a neúplnost', () => {
  const product = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0002', qty: 2, unit: 'ks' }, { item: 'P-0003', qty: 100, unit: 'g' }], hours: 2, rate: null };
  const batches = {
    'P-0001': [{ left: 2, unitPrice: 40 }, { left: 2, unitPrice: 60 }],  // průměr 50
    'P-0002': [{ left: 20, unitPrice: 3 }],
    'P-0003': [{ left: 500, unitPrice: 0.1 }]
  };
  const c = Core.productCost(product, ITEMS, batches, UNITS, 150);
  assert.equal(c.lines[0].stockQty, 0.5);
  assert.equal(c.lines[0].cost, 25);        // 0,5 ks × 50
  assert.equal(c.lines[1].cost, 6);
  assert.equal(c.lines[2].cost, 10);
  assert.equal(c.material, 41);
  assert.equal(c.labor, 300);
  assert.equal(c.total, 341);
  assert.equal(c.complete, true);

  // přepsaná sazba
  assert.equal(Core.productCost(Object.assign({}, product, { rate: 100 }), ITEMS, batches, UNITS, 150).labor, 200);
  // sazba 0 je platné přepsání
  assert.equal(Core.productCost(Object.assign({}, product, { rate: 0 }), ITEMS, batches, UNITS, 150).labor, 0);

  // stav 0: použije se cena poslední dávky
  const empty = mkItems([Object.assign({}, WOOL, { stav: 0, lastPrice: 70 }), EYES, FILL, HOOK]);
  const c2 = Core.productCost(product, empty, Object.assign({}, batches, { 'P-0001': [] }), UNITS, 150);
  assert.equal(c2.lines[0].unitPrice, 70);
  assert.equal(c2.lines[0].cost, 35);
  assert.equal(c2.complete, true);

  // nikdy cena: řádek bez ceny, součet neúplný
  const c3 = Core.productCost(product, ITEMS, Object.assign({}, batches, { 'P-0002': [] }), UNITS, 150);
  assert.equal(c3.lines[1].cost, null);
  assert.equal(c3.complete, false);
  assert.equal(c3.material, 35);
});

test('změna návinu vlny nemění zadané množství, jen přepočet', () => {
  const product = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }] };
  assert.equal(Core.lineStockQty(product.lines[0], ITEMS, UNITS), 0.5);
  const longer = mkItems([Object.assign({}, WOOL, { vals: Object.assign({}, WOOL.vals, { navin: 100 }) })]);
  assert.equal(Core.lineStockQty(product.lines[0], longer, UNITS), 0.3);
  assert.equal(product.lines[0].qty, 30);
  // v klubkách zůstává
  assert.equal(Core.lineStockQty({ item: 'P-0001', qty: 0.5, unit: 'ks' }, longer, UNITS), 0.5);
});

test('producible a productNeeds', () => {
  const product = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0002', qty: 2, unit: 'ks' }, { item: 'P-0004', qty: 1, unit: 'ks' }] };
  // vlna: 10 ks / 0,5 = 20; oči 20/2 = 10; háček 3/1 = 3
  assert.equal(Core.producible(product, ITEMS, UNITS), 3);
  assert.equal(Core.producible({ lines: [] }, ITEMS, UNITS), 0);
  assert.equal(Core.producible({ lines: [{ item: 'P-9999', qty: 1, unit: 'ks' }] }, ITEMS, UNITS), 0);

  const n = Core.productNeeds(product, ITEMS, UNITS, 5);
  assert.equal(n.missing.length, 1);
  assert.deepEqual(n.missing[0], { item: 'P-0004', need: 5, have: 3, missing: 2 });
  assert.deepEqual(n.needs.map((x) => x.need), [2.5, 10, 5]);
  assert.equal(Core.productNeeds(product, ITEMS, UNITS, 3).missing.length, 0);

  const bad = Core.productNeeds({ lines: [{ item: 'P-9999', qty: 1, unit: 'ks' }] }, ITEMS, UNITS, 1);
  assert.deepEqual(bad.unresolved, ['P-9999']);
});

test('duplicity produktů: stejné položky a stejná množství', () => {
  const a = { id: 'PR-0001', lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0002', qty: 2, unit: 'ks' }] };
  // stejné množství jinak zadané (30 m = 25 g = 0,5 ks) i v jiném pořadí
  const same = { lines: [{ item: 'P-0002', qty: 2, unit: 'ks' }, { item: 'P-0001', qty: 25, unit: 'g' }] };
  assert.equal(Core.findProductDuplicate([a], ITEMS, UNITS, same, null).id, 'PR-0001');
  // jiné množství
  const other = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0002', qty: 3, unit: 'ks' }] };
  assert.equal(Core.findProductDuplicate([a], ITEMS, UNITS, other, null), null);
  // jiná položka
  const other2 = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0004', qty: 2, unit: 'ks' }] };
  assert.equal(Core.findProductDuplicate([a], ITEMS, UNITS, other2, null), null);
  // úprava sama sebe není duplicita
  assert.equal(Core.findProductDuplicate([a], ITEMS, UNITS, a, 'PR-0001'), null);
});

test('validatePieces a validateSalePrice', () => {
  assert.deepEqual(Core.validatePieces('3'), { pieces: 3 });
  assert.ok(Core.validatePieces('0').error);
  assert.ok(Core.validatePieces('1,5').error);
  assert.ok(Core.validatePieces('').error);
  assert.deepEqual(Core.validateSalePrice(''), { price: '' });
  assert.deepEqual(Core.validateSalePrice('199,5'), { price: 199.5 });
  assert.deepEqual(Core.validateSalePrice('0'), { price: 0 });
  assert.ok(Core.validateSalePrice('-5').error);
  assert.ok(Core.validateSalePrice('abc').error);
});

// ---------- krok 3: EAN ----------

test('eanKey: bez mezer a úvodních nul, nečíselné hodnoty beze změny', () => {
  assert.equal(Core.eanKey('0123456789012'), '123456789012');
  assert.equal(Core.eanKey('123456789012'), '123456789012');
  assert.equal(Core.eanKey(' 8590 1234 5678 '), '859012345678');
  assert.equal(Core.eanKey('000'), '0');
  assert.equal(Core.eanKey(''), '');
  assert.equal(Core.eanKey('AB-12'), 'AB-12');
});

test('findByEan: UPC-A a EAN-13 s nulou jsou tentýž kód, prázdný kód nic nenajde', () => {
  const list = [mkItem('P-0001', 'oci', {}, 1, { ean: '123456789012' }), mkItem('P-0002', 'oci', {}, 1, { ean: '' }), mkItem('P-0003', 'oci', {}, 1, { ean: '8594000000017' })];
  assert.equal(Core.findByEan(list, '0123456789012').id, 'P-0001');
  assert.equal(Core.findByEan(list, '123456789012').id, 'P-0001');
  assert.equal(Core.findByEan(list, '8594000000017').id, 'P-0003');
  assert.equal(Core.findByEan(list, '8594000000018'), null);
  assert.equal(Core.findByEan(list, ''), null);
  assert.equal(Core.findByEan(list, '  '), null);
});

test('findDuplicate: EAN lišící se jen úvodními nulami je duplicita', () => {
  const other = mkItem('P-0009', 'oci', { barva: 'modrá', velikost: 8, tvar: 'kulaté' }, 1, { ean: '123456789012' });
  const d = Core.findDuplicate([other], fieldsByCat, 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' }, '0123456789012', null);
  assert.equal(d.type, 'ean');
  assert.equal(d.item.id, 'P-0009');
  assert.equal(Core.findDuplicate([other], fieldsByCat, 'oci', { barva: 'černá', velikost: 10, tvar: 'kulaté' }, '', null), null);
});

// ---------- rezerva materiálu (vlna, výplň) ----------

test('reserveFactor: jen vlna a výplň, 0 % a neplatné hodnoty = 1', () => {
  assert.equal(Core.reserveFactor('vlna', 10), 1.1);
  assert.equal(Core.reserveFactor('vyplen', 10), 1.1);
  assert.equal(Core.reserveFactor('oci', 10), 1);
  assert.equal(Core.reserveFactor('haceky', 10), 1);
  assert.equal(Core.reserveFactor('krabicky', 10), 1);
  assert.equal(Core.reserveFactor('obalky', 10), 1);
  assert.equal(Core.reserveFactor('vlna', 0), 1);
  assert.equal(Core.reserveFactor('vlna', undefined), 1);
  assert.equal(Core.reserveFactor('vlna', -5), 1);
  assert.equal(Core.reserveFactor('vlna', 25), 1.25);
});

test('producible s rezervou: vlna a výplň se zvětší, výsledek se zaokrouhlí dolů na celé', () => {
  const wool = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }] };    // 0,5 ks, skladem 10 ks
  assert.equal(Core.producible(wool, ITEMS, UNITS, 0), 20);
  assert.equal(Core.producible(wool, ITEMS, UNITS, 10), 18);           // 10 / 0,55 = 18,18
  assert.equal(Core.producible(wool, ITEMS, UNITS), 20, 'bez rezervy jako dřív');
  const fill = { lines: [{ item: 'P-0003', qty: 100, unit: 'g' }] };   // skladem 500 g
  assert.equal(Core.producible(fill, ITEMS, UNITS, 0), 5);
  assert.equal(Core.producible(fill, ITEMS, UNITS, 10), 4);            // 500 / 110 = 4,54
  const eyes = { lines: [{ item: 'P-0002', qty: 2, unit: 'ks' }] };    // oči: bez rezervy
  assert.equal(Core.producible(eyes, ITEMS, UNITS, 10), 10);
  const hook = { lines: [{ item: 'P-0004', qty: 1, unit: 'ks' }] };
  assert.equal(Core.producible(hook, ITEMS, UNITS, 10), 3);
  // přesná hranice: 11 g × 1,1 = 12,1 g ze 121 g = přesně 10 kusů
  const exact = mkItems([mkItem('P-0003', 'vyplen', {}, 121)]);
  assert.equal(Core.producible({ lines: [{ item: 'P-0003', qty: 11, unit: 'g' }] }, exact, UNITS, 10), 10);
});

test('productCost s rezervou: jen vlna a výplň, ostatní beze změny', () => {
  const product = { lines: [{ item: 'P-0001', qty: 30, unit: 'm' }, { item: 'P-0002', qty: 2, unit: 'ks' }, { item: 'P-0003', qty: 100, unit: 'g' }, { item: 'P-0004', qty: 1, unit: 'ks' }], hours: 0, rate: null };
  const batches = { 'P-0001': [{ left: 4, unitPrice: 50 }], 'P-0002': [{ left: 20, unitPrice: 3 }], 'P-0003': [{ left: 500, unitPrice: 0.1 }], 'P-0004': [{ left: 3, unitPrice: 20 }] };
  const none = Core.productCost(product, ITEMS, batches, UNITS, 0, 0);
  assert.deepEqual(none.lines.map((l) => l.cost), [25, 6, 10, 20]);
  const ten = Core.productCost(product, ITEMS, batches, UNITS, 0, 10);
  assert.deepEqual(ten.lines.map((l) => l.cost), [27.5, 6, 11, 20]);
  assert.deepEqual(ten.lines.map((l) => l.factor), [1.1, 1, 1.1, 1]);
  assert.equal(ten.material, 64.5);
  assert.equal(Core.productCost(product, ITEMS, batches, UNITS, 0).material, none.material, 'bez parametru = bez rezervy');
});

// ---------- vlastní jednotky kategorií ----------

test('normalizeUnit: povolené jednotky, ks/g sjednocené, nebezpečné a neplatné se odmítnou', () => {
  ['m', 'l', 'ml', 'kg', 'cm', 'role', 'balení', 'bal. 5', 'Metr'].forEach((u) => assert.equal(Core.normalizeUnit(u), u, u));
  assert.equal(Core.normalizeUnit(' KS '), 'ks');
  assert.equal(Core.normalizeUnit('G'), 'g');
  assert.equal(Core.normalizeUnit('m  2'), 'm 2');
  ['', '   ', '=SUM(A1)', '+m', '-m', '@m', '5m', 'dvanáctiznak', 'a'.repeat(11), 'm/s', "m'"].forEach((u) => assert.equal(Core.normalizeUnit(u), '', JSON.stringify(u)));
  assert.equal(Core.normalizeUnit(undefined), '');
});

test('jiná jednotka než ks: desetinná čísla, jen vlastní jednotka, cena za celou dávku', () => {
  const it = { cat: 'snura', vals: {} };
  assert.deepEqual(Core.toStockQty(it, 'm', '2,5', 'm'), { qty: 2.5 });
  assert.deepEqual(Core.toStockQty(it, 'm', '2,5'), { qty: 2.5 });
  assert.match(Core.toStockQty(it, 'm', '2', 'ks').error, /jednotce m/);
  assert.match(Core.toStockQty(it, 'm', '0', 'm').error, /větší než 0/);
  const b = Core.makeBatch('m', '5', '', '100');
  assert.equal(b.qty, 5); assert.equal(b.unitPrice, 20); assert.equal(b.total, 100);
  assert.match(Core.makeBatch('m', '5', '', '').error, /cenu celé dávky/);
  assert.equal(Core.makeBatch('ks', '2.5', '10', '').error, 'Počet kusů musí být celé číslo.');
});

// ---------- další jednotky kategorie ----------

test('parseAlts / stringifyAlts: zápis do Sheetu a zpět, neplatné části se přeskočí', () => {
  assert.deepEqual(Core.parseAlts('g=hmotnost;m=navin'), [{ unit: 'g', field: 'hmotnost' }, { unit: 'm', field: 'navin' }]);
  assert.equal(Core.stringifyAlts(Core.parseAlts(' g = hmotnost ; m=navin ')), 'g=hmotnost;m=navin');
  assert.deepEqual(Core.parseAlts('=EVIL;x;g=;g=hmotnost;g=jine'), [{ unit: 'g', field: 'hmotnost' }]);
  assert.deepEqual(Core.parseAlts(''), []);
  assert.deepEqual(Core.altsOf({ cat: 'vlna' }), Core.DEFAULT_ALTS.vlna, 'výchozí pro vlnu');
  assert.deepEqual(Core.altsOf({ cat: 'vlna', alts: [] }), [], 'prázdný seznam z kategorie má přednost');
  assert.deepEqual(Core.unitsOf({ cat: 'oci' }, 'ks'), ['ks']);
  assert.deepEqual(Core.unitsOf({ cat: 'vlna' }, 'ks'), ['ks', 'g', 'm']);
});

test('toStockQty: další jednotka libovolné kategorie se přepočítá přes pole položky', () => {
  const it = { cat: 'krabicky', vals: { v_baleni: 10 }, alts: [{ unit: 'bal', field: 'v_baleni' }] };
  assert.deepEqual(Core.toStockQty(it, 'ks', '5', 'ks'), { qty: 5 });
  assert.deepEqual(Core.toStockQty(it, 'ks', '2', 'bal'), { qty: 0.2 }, '1 ks = 10 bal v poli, tj. 2 bal = 0,2 ks');
  assert.match(Core.toStockQty({ cat: 'krabicky', vals: {}, alts: it.alts }, 'ks', '2', 'bal').error, /přepočet na bal/);
  assert.match(Core.toStockQty(it, 'ks', '2', 'kg').error, /nemá jednotku kg/);
  const sn = { cat: 'snura', vals: { cm_na_m: 100 }, alts: [{ unit: 'cm', field: 'cm_na_m' }] };
  assert.deepEqual(Core.toStockQty(sn, 'm', '250', 'cm'), { qty: 2.5 });
  assert.deepEqual(Core.toStockQty(sn, 'm', '2,5', 'm'), { qty: 2.5 });
});

test('makeBatch s forceTotal: ks-kategorie v jiné jednotce má cenu za celý 1 ks a desetinné množství', () => {
  const b = Core.makeBatch('ks', '0.5556', '90', '', true);
  assert.equal(b.qty, 0.5556); assert.equal(b.unitPrice, 90); assert.equal(b.total, 50);
  const c = Core.makeBatch('ks', '1.8', '40', '', true);
  assert.equal(c.qty, 1.8); assert.equal(c.unitPrice, 40); assert.equal(c.total, 72);
  assert.match(Core.makeBatch('ks', '1.8', '', '', true).error, /cenu za celý 1 ks/);
  assert.match(Core.makeBatch('ks', '1.8', '-5', '', true).error, /cenu za celý 1 ks/);
  assert.match(Core.makeBatch('ks', '1.8', 'abc', '', true).error, /cenu za celý 1 ks/);
  // zpětná kompatibilita: starý požadavek z fronty s cenou celé dodávky
  const old = Core.makeBatch('ks', '1.8', '', '72', true);
  assert.equal(old.qty, 1.8); assert.equal(old.unitPrice, 40); assert.equal(old.total, 72);
  assert.equal(Core.makeBatch('ks', '1.8', '40', '').error, 'Počet kusů musí být celé číslo.');
});

test('toStockQty: chybějící hmotnost/návin vrací, které pole chybí', () => {
  const item = { cat: 'vlna', vals: { hmotnost: '', navin: 120.5 } };
  const r = Core.toStockQty(item, 'ks', '50', 'g');
  assert.match(r.error, /nemá vyplněnou hodnotu/);
  assert.deepEqual(r.missing, { field: 'hmotnost', unit: 'g' });
  assert.equal(Core.toStockQty(item, 'ks', '60,25', 'm').qty, 0.5);
  assert.equal(Core.toStockQty(item, 'ks', '0', 'g').missing, undefined);
});

test('validateUnitPrice: cena od 0, čárka, meze', () => {
  assert.deepEqual(Core.validateUnitPrice('12,5'), { price: 12.5 });
  assert.deepEqual(Core.validateUnitPrice('0'), { price: 0 });
  assert.ok(Core.validateUnitPrice('-1').error);
  assert.ok(Core.validateUnitPrice('').error);
  assert.ok(Core.validateUnitPrice('x').error);
  assert.ok(Core.validateUnitPrice('1e10').error);
});

test('productNeeds se skutečnou spotřebou: přepis, nula, neplatné hodnoty', () => {
  const product = { lines: [{ item: 'P-0002', qty: 1, unit: 'ks' }, { item: 'P-0004', qty: 2, unit: 'ks' }] };
  const base = Core.productNeeds(product, ITEMS, UNITS, 3);
  assert.equal(base.needs[0].used, 3);
  assert.equal(base.needs[1].used, 6);
  const ov = Core.productNeeds(product, ITEMS, UNITS, 3, { 'P-0004': '0', 'P-0002': '4' });
  assert.equal(ov.needs[0].used, 4);
  assert.equal(Core.productNeeds(product, ITEMS, UNITS, 3, { 'P-0002': '2,5' }).invalid[0], 'P-0002'); // celé kusy
  assert.equal(ov.needs[1].need, 0);
  assert.deepEqual(ov.invalid, []);
  const bad = Core.productNeeds(product, ITEMS, UNITS, 1, { 'P-0002': 'abc', 'P-0004': '-1' });
  assert.deepEqual(bad.invalid.sort(), ['P-0002', 'P-0004']);
});

test('salesSummary: zisk = cena - materiál, bez ceny zvlášť, vrácené mimo, filtry', () => {
  const issues = [
    { id: 'VP-3', time: '2026-12-10 10:00:00', product: 'PR-1', name: 'Medvídek', pieces: 2, materialTotal: 50, price: 100, priceTotal: 200, status: '', complete: true },
    { id: 'VP-2', time: '2026-11-05 10:00:00', product: 'PR-2', name: 'Zajíc', pieces: 1, materialTotal: 30, price: '', priceTotal: '', status: '', complete: true },
    { id: 'VP-1', time: '2026-12-01 10:00:00', product: 'PR-1', name: 'Medvídek', pieces: 1, materialTotal: 20, price: 90, priceTotal: 90, status: 'vráceno', complete: false }
  ];
  const s = Core.salesSummary(issues, {});
  assert.equal(s.rows.length, 2);
  assert.equal(s.totals.revenue, 200);
  assert.equal(s.totals.cost, 50);
  assert.equal(s.totals.profit, 150);
  assert.equal(s.totals.unpricedCount, 1);
  assert.equal(s.totals.returned, 1);
  assert.equal(s.products.length, 2);
  assert.equal(Core.salesSummary(issues, { showReturned: true }).rows.length, 3);
  assert.equal(Core.salesSummary(issues, { showReturned: true }).totals.revenue, 200);
  assert.equal(Core.salesSummary(issues, { product: 'PR-2' }).rows.length, 1);
  assert.equal(Core.salesSummary(issues, { from: '2026-12-01' }).rows.length, 1);
  assert.equal(Core.salesSummary(issues, { to: '2026-11-30' }).rows[0].product, 'PR-2');
});

test('PDF návody: validace souboru, limit 15 MB, název a velikost česky', () => {
  const MB = 1024 * 1024;
  assert.equal(Core.MAX_MANUAL_BYTES, 15 * MB);
  assert.equal(Core.validateManualFile('a.pdf', 15 * MB, 'application/pdf').name, 'a.pdf');
  const big = Core.validateManualFile('atlas.pdf', 18.4 * MB, 'application/pdf');
  assert.equal(big.error, 'Soubor má 18,4 MB – velikost souboru povoluje stanovený limit 15 MB.');
  assert.ok(Core.validateManualFile('a.pdf', 15 * MB + 1).error);
  assert.ok(Core.validateManualFile('a.docx', 1000, 'application/msword').error);
  assert.ok(Core.validateManualFile('a.pdf', 0).error);
  assert.ok(Core.validateManualFile('', 100, 'application/pdf').error);
  assert.equal(Core.validateManualFile('BEZ-PRIPONY', 100, 'application/pdf').name, 'BEZ-PRIPONY.pdf');
  assert.equal(Core.manualFileName('C:\\Dokumenty\\Návod.PDF'), 'Návod.PDF');
  assert.equal(Core.manualFileName('/home/x/ahoj.pdf'), 'ahoj.pdf');
  assert.ok(Core.manualFileName('x'.repeat(300) + '.pdf').length <= 120);
  assert.equal(Core.fmtBytes(1258291), '1,2 MB');
  assert.equal(Core.fmtBytes(350000), '342 kB');
  assert.equal(Core.fmtBytes(500), '500 B');
});

test('umístění: locStock sčítá dávky po místech, neznámé místo = nezatříděno', () => {
  const locs = [{ id: 'U-1', name: 'A' }, { id: 'U-2', name: 'B' }, { id: 'U-3', name: 'C' }];
  const batches = [
    { item: 'P-1', loc: 'U-2', left: 3 }, { item: 'P-1', loc: 'U-1', left: 1.5 }, { item: 'P-1', loc: 'U-2', left: 2 },
    { item: 'P-1', loc: '', left: 4 }, { item: 'P-1', loc: 'U-X', left: 1 }, { item: 'P-2', loc: 'U-1', left: 9 }, { item: 'P-1', loc: 'U-3', left: 0 }
  ];
  assert.deepEqual(Core.locStock(batches, 'P-1', locs), [{ id: 'U-1', name: 'A', qty: 1.5 }, { id: 'U-2', name: 'B', qty: 5 }, { id: '', name: 'Nezatříděno', qty: 5 }]);
  const all = Core.locStock(batches, 'P-1', locs, true);
  assert.equal(all.length, 4);
  assert.deepEqual(Core.locStock([], 'P-1', locs, true).map((x) => x.id), ['U-1', 'U-2', 'U-3'], 'prázdné nezatříděno se nezobrazí');
});

test('umístění: suggestAlloc bere první místo, kde to stačí, jinak od největší zásoby', () => {
  const list = [{ id: 'U-1', name: 'A', qty: 2 }, { id: 'U-2', name: 'B', qty: 10 }, { id: 'U-3', name: 'C', qty: 4 }];
  assert.deepEqual(Core.suggestAlloc(2, list), { parts: [{ loc: 'U-1', q: 2 }], short: 0 }, 'v pořadí první, kde to stačí');
  assert.deepEqual(Core.suggestAlloc(3, list), { parts: [{ loc: 'U-2', q: 3 }], short: 0 }, 'A nestačí, B ano');
  assert.deepEqual(Core.suggestAlloc(12, list), { parts: [{ loc: 'U-2', q: 10 }, { loc: 'U-3', q: 2 }], short: 0 });
  assert.deepEqual(Core.suggestAlloc(20, list), { parts: [{ loc: 'U-2', q: 10 }, { loc: 'U-3', q: 4 }, { loc: 'U-1', q: 2 }], short: 4 });
  assert.deepEqual(Core.suggestAlloc(0, list), { parts: [], short: 0 });
  assert.deepEqual(Core.suggestAlloc(1, []), { parts: [], short: 1 });
});

test('produkt bez materiálu (jen návod): platný, a dva takové nejsou duplicity', () => {
  const v = Core.validateProduct({ name: 'Jen návod', lines: [] }, ITEMS, UNITS);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.product.lines, []);
  assert.equal(Core.findProductDuplicate([{ id: 'PR-0001', name: 'A', lines: [] }], ITEMS, UNITS, { name: 'B', lines: [] }, null), null);
});

test('shortage: co chybí na další kus, jen když nejde vyrobit žádný', () => {
  // vlna 10 ks, oči 20, výplň 500 g, háček 3
  const ok = { lines: [{ item: 'P-0001', qty: 2, unit: 'ks' }, { item: 'P-0002', qty: 2, unit: 'ks' }] };
  assert.deepEqual(Core.shortage(ok, ITEMS, UNITS), [], 'jde vyrobit, nic nechybí');
  assert.deepEqual(Core.shortage({ lines: [] }, ITEMS, UNITS), []);
  // chybí víc řádků najednou: háčků 3 z 5 a výplně 500 z 800 g
  const two = { lines: [{ item: 'P-0004', qty: 5, unit: 'ks' }, { item: 'P-0003', qty: 800, unit: 'g' }, { item: 'P-0002', qty: 2, unit: 'ks' }] };
  assert.deepEqual(Core.shortage(two, ITEMS, UNITS), [
    { item: 'P-0004', unit: 'ks', have: 3, need: 5, missing: 2 },
    { item: 'P-0003', unit: 'g', have: 500, need: 800, missing: 300 }
  ]);
  // vlna v gramech řádku: 25 g = půl klubka; zásoba 0,3 klubka = 15 g
  const w = mkItems([mkItem('P-0001', 'vlna', { znacka: 'Drops', barva: 'bílá', navin: 60, hmotnost: 50 }, 0.3)]);
  const sh = Core.shortage({ lines: [{ item: 'P-0001', qty: 25, unit: 'g' }] }, w, UNITS);
  assert.deepEqual(sh, [{ item: 'P-0001', unit: 'g', have: 15, need: 25, missing: 10 }]);
  // rezerva 10 % u vlny a výplně: potřeba 2 ks → 2,2 ks; zásoba 2 ks už nestačí
  const w2 = mkItems([mkItem('P-0001', 'vlna', { navin: 60, hmotnost: 50 }, 2)]);
  const r = Core.shortage({ lines: [{ item: 'P-0001', qty: 2, unit: 'ks' }] }, w2, UNITS, 10);
  assert.equal(r.length, 1); assert.equal(r[0].need, 2.2); assert.equal(r[0].have, 2); assert.equal(r[0].missing, 0.2);
  assert.deepEqual(Core.shortage({ lines: [{ item: 'P-0001', qty: 2, unit: 'ks' }] }, w2, UNITS), [], 'bez rezervy 2 ks stačí');
  // řádek bez položky se přeskočí
  assert.deepEqual(Core.shortage({ lines: [{ item: 'P-9999', qty: 1, unit: 'ks' }] }, ITEMS, UNITS), []);
});

test('fieldDeleteProblem: poslední pole, alts, použité pole a volné pole', () => {
  const cats = [{ key: 'a', name: 'A', alts: [{ unit: 'g', field: 'hm' }] }];
  const fields = [
    { cat: 'a', key: 'x', name: 'X', type: 'text', visible: true, order: 1 },
    { cat: 'a', key: 'hm', name: 'Hm', type: 'cislo', visible: true, order: 2 },
    { cat: 'a', key: 'y', name: 'Y', type: 'text', visible: true, order: 3 }
  ];
  const items = [{ id: 'P1', cat: 'a', vals: { x: 'ahoj', hm: '', y: '' } }];
  assert.match(Core.fieldDeleteProblem(fields[0], items, cats, fields), /se používá u položek \(1\)/);
  assert.match(Core.fieldDeleteProblem(fields[1], items, cats, fields), /přepočtu jednotek/);
  assert.equal(Core.fieldDeleteProblem(fields[2], items, cats, fields), '');
  assert.match(Core.fieldDeleteProblem(fields[0], items, cats, [fields[0]]), /poslední pole/);
});

test('listValueDeleteProblem: použitá nebo výchozí hodnota se nesmí odebrat', () => {
  const cats = [{ key: 'a', name: 'A' }];
  const fields = [{ cat: 'a', key: 'x', name: 'X', type: 'vyber', list: 'l', def: 'dva', visible: true }];
  const items = [{ id: 'P1', cat: 'a', vals: { x: 'Jedna' } }, { id: 'P2', cat: 'a', vals: { x: 'jedna' } }];
  assert.match(Core.listValueDeleteProblem('l', 'jedna', items, fields, cats), /se používá u položek \(2\)/);
  assert.match(Core.listValueDeleteProblem('l', 'dva', items, fields, cats), /výchozí/);
  assert.equal(Core.listValueDeleteProblem('l', 'tři', items, fields, cats), '');
});
