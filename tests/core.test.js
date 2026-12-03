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
