const test = require('node:test');
const assert = require('node:assert/strict');
const { makeBackend } = require('./mocks.js');

const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes').toString('base64');
const VLNA = { znacka: 'Drops', barva: 'bílá', navin: '120,5', hmotnost: '50' };

function fresh() {
  const b = makeBackend();
  b.setup();
  // seznam značek je ve výchozím stavu prázdný – značka se přidá jako v apce
  b.call('listAdd', { list: 'znacka_vlna', value: 'Drops' });
  b.call('listAdd', { list: 'znacka_vlna', value: 'Alize' });
  return b;
}

function mkVlna(b, extra) {
  const r = b.call('itemCreate', Object.assign({ cat: 'vlna', vals: VLNA }, extra || {}));
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
}

const items = (b) => b.call('state').state.items;
const logRows = (b) => b.sheet('Pohyby').table();

// ===================== setup a základ =====================

test('setup odmítne výchozí heslo', () => {
  const b = makeBackend({ pin: null });
  assert.throws(() => b.setup(), /PIN/);
});

test('setup vytvoří listy, kategorie, pole a seznamy', () => {
  const b = makeBackend();
  b.setup();
  ['Položky', 'Kategorie', 'Pole', 'Číselníky', 'Dávky', 'Pohyby', 'Nastavení'].forEach((n) => assert.ok(b.sheet(n), n));
  assert.equal(b.sheet('List 1'), null, 'prázdný výchozí list se smaže');
  assert.equal(b.sheet('Kategorie').table().length, 6);
  assert.equal(b.sheet('Pole').table().length, 16);
  const hdr = b.sheet('Položky').headers();
  ['ID', 'Stav', 'Celkem g', 'Celkem m', 'Značka', 'Barva', 'Návin (m)', 'Hmotnost klubka (g)', 'Velikost (mm)', 'Šířka (cm)', 'Výška (cm)', 'Typ závěru'].forEach((h) => assert.ok(hdr.includes(h), h));
  assert.equal(hdr.filter((h) => h === 'Barva').length, 1, 'barva vlny a očí sdílí jeden sloupec');
  assert.equal(hdr.filter((h) => h === 'Velikost (mm)').length, 1);
  assert.equal(b.doGet(), 'Sklad vlny API běží.');
});

test('setup lze spustit opakovaně bez ztráty dat', () => {
  const b = fresh();
  mkVlna(b);
  b.setup();
  assert.equal(b.sheet('Pole').table().length, 16);
  assert.equal(items(b).length, 1);
  assert.equal(b.sheet('Číselníky').table().filter((x) => x['Seznam'] === 'znacka_vlna').length, 2);
});

// ===================== přihlášení =====================

test('bez tokenu nejde nic kromě přihlášení a stavu blokace', () => {
  const b = makeBackend();
  b.setup();
  const r = b.raw({ action: 'state' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTH');
  assert.equal(b.raw({ action: 'state', token: 'x'.repeat(64) }).code, 'AUTH');
  assert.equal(b.raw({ action: 'authStatus' }).attemptsLeft, 5);
});

test('přihlášení správným heslem vydá token; token se ukládá jen jako otisk', () => {
  const b = makeBackend();
  b.setup();
  const l = b.login();
  assert.equal(l.ok, true);
  assert.ok(l.token.length >= 64);
  assert.equal(l.expires, b.clock.now + 7 * 24 * 3600 * 1000);
  assert.equal(b.call('state').ok, true);
  assert.ok(!b.store.TOKENS.includes(l.token), 'raw token nesmí být v úložišti');
  assert.ok(!b.store.TOKENS.includes(b.pin));
});

test('špatné heslo: počítadlo klesá, po 5. pokusu blokace na 15 minut', () => {
  const b = makeBackend();
  b.setup();
  let r;
  for (let i = 1; i <= 4; i++) {
    r = b.login('spatne-heslo');
    assert.equal(r.ok, false);
    assert.equal(r.code, 'BADPIN');
    assert.equal(r.attemptsLeft, 5 - i);
  }
  r = b.login('spatne-heslo');
  assert.equal(r.code, 'LOCKED');
  assert.equal(r.locked, true);
  assert.equal(r.until, b.clock.now + 15 * 60 * 1000);
  const st = b.raw({ action: 'authStatus' });
  assert.equal(st.locked, true);
  assert.equal(st.until, r.until);
  assert.equal(st.attemptsLeft, 0);
});

test('během blokace se nepřijme ani správné heslo; po 15 minutách ano a počítadlo se obnoví', () => {
  const b = makeBackend();
  b.setup();
  for (let i = 0; i < 5; i++) b.login('spatne-heslo');
  b.clock.now += 14 * 60 * 1000;
  assert.equal(b.login().code, 'LOCKED');
  b.clock.now += 61 * 1000;
  const ok = b.login();
  assert.equal(ok.ok, true);
  assert.equal(b.raw({ action: 'authStatus' }).attemptsLeft, 5);
});

test('úspěšné přihlášení vynuluje počítadlo špatných pokusů', () => {
  const b = makeBackend();
  b.setup();
  b.login('x'); b.login('y'); b.login('z');
  assert.equal(b.raw({ action: 'authStatus' }).attemptsLeft, 2);
  assert.equal(b.login().ok, true);
  assert.equal(b.raw({ action: 'authStatus' }).attemptsLeft, 5);
});

test('už přihlášený telefon běží dál, i když je přihlášení zablokované (varianta B)', () => {
  const b = makeBackend();
  b.setup();
  const token = b.login().token;
  const attacker = makeBackend({ ss: b.ss, props: b.store, cache: b.cacheStore, clock: b.clock });
  for (let i = 0; i < 5; i++) attacker.login('spatne-heslo');
  assert.equal(attacker.raw({ action: 'authStatus' }).locked, true);
  const r = b.raw({ action: 'state', token });
  assert.equal(r.ok, true, 'token musí dál fungovat');
});

test('token vyprší po 7 dnech', () => {
  const b = makeBackend();
  b.setup();
  const token = b.login().token;
  b.clock.now += 7 * 24 * 3600 * 1000 - 1000;
  assert.equal(b.raw({ action: 'state', token }).ok, true);
  b.clock.now += 2000;
  const r = b.raw({ action: 'state', token });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTH');
});

test('změna hesla v Code.gs zneplatní všechny tokeny', () => {
  const b = makeBackend();
  b.setup();
  const token = b.login().token;
  const changed = makeBackend({ pin: 'nove-heslo-456', ss: b.ss, props: b.store, cache: b.cacheStore, clock: b.clock });
  assert.equal(changed.raw({ action: 'state', token }).code, 'AUTH');
  assert.equal(changed.login('nove-heslo-456').ok, true);
});

test('zopakovaný požadavek se stejným rid se neprovede dvakrát', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  b.call('receive', { id, qty: 10, price: 40 });
  const req = { action: 'issue', token: b.token, rid: 'stejneRid123', id, qty: 2 };
  const a = b.raw(req);
  const c = b.raw(req);
  assert.equal(a.ok, true);
  assert.deepEqual(c, a);
  assert.equal(items(b)[0].stav, 8, 'výdej proběhl jen jednou');
});

test('neznámá akce je chyba', () => {
  const b = fresh();
  assert.equal(b.call('neexistuje').ok, false);
});

// ===================== položky =====================

test('vytvoření vlny: hodnoty ve správných sloupcích Sheetu, ID, historie', () => {
  const b = fresh();
  const r = mkVlna(b, { ean: '8591234', min: '2' });
  assert.equal(r.item.id, 'P-0001');
  assert.equal(r.item.stav, 0);
  assert.deepEqual(r.item.vals, { znacka: 'Drops', barva: 'bílá', navin: 120.5, hmotnost: 50 });
  const row = b.sheet('Položky').table()[0];
  assert.equal(row['Značka'], 'Drops');
  assert.equal(row['Návin (m)'], 120.5);
  assert.equal(row['Hmotnost klubka (g)'], 50);
  assert.equal(row['EAN'], '8591234');
  assert.equal(row['Minimum'], 2);
  assert.equal(logRows(b)[0]['Akce'], 'založení');
});

test('vytvoření: povinná pole, hodnota mimo seznam, špatné číslo', () => {
  const b = fresh();
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: { znacka: 'Drops' } }).error, /Vyplň pole/);
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'duhová' }) }).error, /není v seznamu/);
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { navin: '-5' }) }).error, /větší než 0/);
  assert.match(b.call('itemCreate', { cat: 'neexistuje', vals: {} }).error, /Kategorie/);
  assert.equal(items(b).length, 0);
});

test('oči a háčky, krabičky, obálky, výplň se zakládají s poli podle specifikace', () => {
  const b = fresh();
  assert.equal(b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: '10', tvar: 'kulaté' } }).ok, true);
  assert.equal(b.call('itemCreate', { cat: 'haceky', vals: { velikost: '2,5', typ: 'ergonomický' } }).ok, true);
  assert.equal(b.call('itemCreate', { cat: 'krabicky', vals: { sirka: 10, delka: 15, vyska: '5,5', zavek: 'zip' } }).ok, true);
  assert.equal(b.call('itemCreate', { cat: 'obalky', vals: { sirka: 12, delka: 20, zavek: 'samolepicí' } }).ok, true);
  assert.equal(b.call('itemCreate', { cat: 'vyplen', vals: {} }).ok, true);
  assert.equal(items(b).length, 5);
  assert.match(b.call('itemCreate', { cat: 'krabicky', vals: { sirka: 10, delka: 15, zavek: 'zip' } }).error, /Výška/);
});

test('výplň je jen jedna (druhá stejná je duplicita)', () => {
  const b = fresh();
  b.call('itemCreate', { cat: 'vyplen', vals: {} });
  const r = b.call('itemCreate', { cat: 'vyplen', vals: {} });
  assert.equal(r.code, 'DUP');
});

test('duplicita: stejná kombinace polí vrátí chybu s odkazem na existující položku', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  const r = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { znacka: 'drops', barva: 'BÍLÁ' }) });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'DUP');
  assert.deepEqual(r.dup, { type: 'pole', id });
  assert.equal(items(b).length, 1);
});

test('duplicita EAN napříč kategoriemi', () => {
  const b = fresh();
  const id = mkVlna(b, { ean: '111' }).item.id;
  const r = b.call('itemCreate', { cat: 'haceky', vals: { velikost: 3, typ: 'basic' }, ean: '111' });
  assert.equal(r.code, 'DUP');
  assert.deepEqual(r.dup, { type: 'ean', id });
});

test('vytvoření s počátečním naskladněním: stav, dávka a historie', () => {
  const b = fresh();
  const r = mkVlna(b, { initial: { qty: 5, price: '45,5', supplier: 'Dodavatel A', date: '2026-11-30' } });
  assert.equal(r.item.stav, 5);
  assert.equal(r.batches.length, 1);
  assert.equal(r.batches[0].unitPrice, 45.5);
  assert.equal(r.batches[0].total, 227.5);
  assert.equal(r.batches[0].date, '2026-11-30');
  assert.deepEqual(logRows(b).map((x) => x['Akce']), ['založení', 'naskladnění']);
});

test('špatné počáteční naskladnění nezanechá napůl vytvořenou položku', () => {
  const b = fresh();
  const r = b.call('itemCreate', { cat: 'vlna', vals: VLNA, initial: { qty: 5 } });
  assert.equal(r.ok, false);
  assert.equal(items(b).length, 0);
  assert.equal(b.sheet('Pohyby').getLastRow(), 1);
});

test('Celkem g a Celkem m jsou živé vzorce ve Sheetu', () => {
  const b = fresh();
  const v = mkVlna(b, { initial: { qty: 3, price: 40 } }).item;
  b.call('itemCreate', { cat: 'vyplen', vals: {}, initial: { qty: '500', priceTotal: '120' } });
  b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: 8, tvar: 'kulaté' }, initial: { qty: 10, price: 2 } });
  const t = b.sheet('Položky').table();
  assert.equal(t[0]['Celkem g'], 150);
  assert.equal(t[0]['Celkem m'], 361.5);
  assert.equal(t[1]['Celkem g'], 500);
  assert.equal(t[1]['Celkem m'], '');
  assert.equal(t[2]['Celkem g'], '');
  // ruční změna ve Sheetu se hned propíše
  const hdr = b.sheet('Položky').headers();
  b.sheet('Položky').getRange(2, hdr.indexOf('Stav') + 1).setValue(4);
  assert.equal(b.sheet('Položky').table()[0]['Celkem g'], 200);
  assert.equal(v.id, 'P-0001');
});

test('vzorce zůstanou správné po smazání jiného řádku', () => {
  const b = fresh();
  mkVlna(b, { initial: { qty: 1, price: 10 } });
  const second = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'černá' }), initial: { qty: 2, price: 10 } }).item;
  b.call('itemDelete', { id: 'P-0001', mode: 'delete' });
  const t = b.sheet('Položky').table();
  assert.equal(t.length, 1);
  assert.equal(t[0]['ID'], second.id);
  assert.equal(t[0]['Celkem g'], 100);
});

test('fotka: uloží se na Drive, výměna a odebrání smaže starý soubor', () => {
  const b = fresh();
  const r = mkVlna(b, { photo: PHOTO });
  const f1 = r.item.foto;
  assert.ok(f1);
  assert.equal(b.drive.files[f1].sharing[0], 'ANYONE_WITH_LINK');
  assert.equal(b.drive.files[f1].type, 'image/jpeg');
  const u = b.call('itemUpdate', { id: r.item.id, vals: VLNA, photo: PHOTO });
  assert.notEqual(u.item.foto, f1);
  assert.equal(b.drive.files[f1].trashed, true);
  const u2 = b.call('itemUpdate', { id: r.item.id, vals: VLNA, removePhoto: true });
  assert.equal(u2.item.foto, '');
  assert.equal(b.drive.files[u.item.foto].trashed, true);
});

test('fotka: špatný formát a příliš velká fotka se odmítnou', () => {
  const b = fresh();
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: VLNA, photo: 'data:text/plain;base64,AAAA' }).error, /formát/);
  const big = 'data:image/jpeg;base64,' + Buffer.alloc(3 * 1024 * 1024 + 10).toString('base64');
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: VLNA, photo: big }).error, /velká/);
  assert.equal(items(b).length, 0);
});

test('úprava: jakákoliv hodnota, EAN, minimum; kategorie se změnit nedá', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  const u = b.call('itemUpdate', { id, cat: 'oci', vals: Object.assign({}, VLNA, { barva: 'černá', navin: '99,9' }), ean: '777', min: '4' });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.equal(u.item.cat, 'vlna');
  assert.equal(u.item.vals.barva, 'černá');
  assert.equal(u.item.vals.navin, 99.9);
  assert.equal(u.item.ean, '777');
  assert.equal(u.item.min, 4);
  assert.equal(logRows(b).pop()['Akce'], 'úprava');
});

test('úprava nesmí vytvořit duplicitu, ale vlastní hodnoty smí zůstat', () => {
  const b = fresh();
  const a = mkVlna(b).item;
  const c = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'černá' }) }).item;
  const dup = b.call('itemUpdate', { id: c.id, vals: VLNA });
  assert.equal(dup.code, 'DUP');
  assert.equal(dup.dup.id, a.id);
  assert.equal(b.call('itemUpdate', { id: a.id, vals: VLNA }).ok, true);
});

test('úprava nezmění stav ani dávky', () => {
  const b = fresh();
  const id = mkVlna(b, { initial: { qty: 7, price: 30 } }).item.id;
  const u = b.call('itemUpdate', { id, vals: Object.assign({}, VLNA, { navin: 200 }) });
  assert.equal(u.item.stav, 7);
  assert.equal(u.batches[0].left, 7);
});

test('ručně přidaný sloupec ve Sheetu zůstane při úpravě zachován', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  const sh = b.sheet('Položky');
  const col = sh.headers().length + 1;
  sh.getRange(1, col).setValue('Moje poznámka');
  sh.getRange(2, col).setValue('nechat!');
  b.call('itemUpdate', { id, vals: VLNA, min: 1 });
  b.call('receive', { id, qty: 2, price: 10 });
  assert.equal(sh.table()[0]['Moje poznámka'], 'nechat!');
});

test('smazání: se stavem 0 jen smaže, mazání bez režimu se odmítne', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  assert.match(b.call('itemDelete', { id }).error, /Neplatný/);
  assert.equal(items(b).length, 1);
  assert.equal(b.call('itemDelete', { id, mode: 'delete' }).ok, true);
  assert.equal(items(b).length, 0);
});

test('smazání se zásobou: „jen vyskladnit“ nechá položku se stavem 0 a zapíše výdej', () => {
  const b = fresh();
  const id = mkVlna(b, { initial: { qty: 5, price: 40 } }).item.id;
  const r = b.call('itemDelete', { id, mode: 'issueAll' });
  assert.equal(r.ok, true);
  assert.equal(r.item.stav, 0);
  assert.equal(items(b).length, 1);
  const last = logRows(b).pop();
  assert.equal(last['Akce'], 'výdej');
  assert.equal(last['Změna'], -5);
  assert.match(last['Poznámka'], /celé zásoby/);
});

test('smazání se zásobou: „smazat úplně“ zapíše smazání s původním stavem a smaže fotku', () => {
  const b = fresh();
  const r = mkVlna(b, { photo: PHOTO, initial: { qty: 5, price: 40 } });
  const foto = r.item.foto;
  const d = b.call('itemDelete', { id: r.item.id, mode: 'delete' });
  assert.equal(d.ok, true);
  assert.equal(items(b).length, 0);
  const last = logRows(b).pop();
  assert.equal(last['Akce'], 'smazání');
  assert.equal(last['Změna'], -5);
  assert.equal(b.drive.files[foto].trashed, true);
  assert.equal(b.sheet('Dávky').table().length, 1, 'dávky zůstávají v historii');
});

test('ID smazané položky se znovu nepoužije', () => {
  const b = fresh();
  mkVlna(b);
  const second = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'černá' }) }).item;
  assert.equal(second.id, 'P-0002');
  b.call('itemDelete', { id: 'P-0002', mode: 'delete' });
  const third = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'šedá' }) }).item;
  assert.equal(third.id, 'P-0003');
});

// ===================== naskladnění =====================

test('naskladnění po kusech: cena za kus s DPH, dávka, stav, historie', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  const r = b.call('receive', { id, qty: 10, price: '49,90', supplier: 'Eshop', note: 'akce', date: '2026-12-01' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 10);
  assert.deepEqual(r.batches.map((x) => [x.qty, x.left, x.unitPrice, x.total, x.date, x.supplier]), [[10, 10, 49.9, 499, '2026-12-01', 'Eshop']]);
  const l = logRows(b).pop();
  assert.equal(l['Akce'], 'naskladnění');
  assert.equal(l['Změna'], 10);
  assert.equal(l['Cena/jedn.'], 49.9);
  assert.equal(l['Cena celkem'], 499);
  assert.equal(l['Nový stav'], 10);
});

test('naskladnění: validace množství, ceny, data a textů', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  assert.match(b.call('receive', { id, qty: 1.5, price: 10 }).error, /celé číslo/);
  assert.match(b.call('receive', { id, qty: 0, price: 10 }).error, /větší než 0/);
  assert.match(b.call('receive', { id, qty: 1 }).error, /cenu/);
  assert.match(b.call('receive', { id, qty: 1, price: -1 }).error, /cenu/);
  assert.match(b.call('receive', { id, qty: 1, price: 1, date: '2026-13-45' }).error, /datum/i);
  assert.match(b.call('receive', { id, qty: 1, price: 1, date: 'včera' }).error, /RRRR/);
  assert.match(b.call('receive', { id, qty: 1, price: 1, supplier: 'x'.repeat(101) }).error, /dlouhé/);
  assert.match(b.call('receive', { id: 'P-9999', qty: 1, price: 1 }).error, /neexistuje/);
  assert.equal(items(b)[0].stav, 0);
});

test('naskladnění výplně: gramy a cena za celou dávku (cena za gram se dopočítá)', () => {
  const b = fresh();
  const id = b.call('itemCreate', { cat: 'vyplen', vals: {} }).item.id;
  const r = b.call('receive', { id, qty: '500,5', priceTotal: '120' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 500.5);
  assert.equal(r.batches[0].total, 120);
  assert.equal(r.batches[0].unitPrice, Math.round((120 / 500.5) * 1e6) / 1e6);
  const r2 = b.call('receive', { id, qty: 250, priceTotal: '80' });
  assert.equal(r2.item.stav, 750.5);
  assert.deepEqual(r2.item && b.call('state').state.items[0].g, 750.5);
  assert.match(b.call('receive', { id, qty: 100, price: 5 }).error, /cenu celé dávky/);
});

// ===================== výdej =====================

function stocked() {
  const b = fresh();
  const id = mkVlna(b).item.id;
  b.call('receive', { id, qty: 4, price: 40, date: '2026-01-01' });
  b.call('receive', { id, qty: 6, price: 50, date: '2026-02-01' });
  return { b, id };
}

test('výdej: FIFO přes hranici dávky, cena výdeje ze spotřebovaných dávek', () => {
  const { b, id } = stocked();
  const r = b.call('issue', { id, qty: 6 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 4);
  assert.deepEqual(r.batches.map((x) => [x.date, x.left]), [['2026-02-01', 4]]);
  const l = logRows(b).pop();
  assert.equal(l['Akce'], 'výdej');
  assert.equal(l['Změna'], -6);
  assert.equal(l['Cena celkem'], 4 * 40 + 2 * 50);
  assert.equal(l['Cena/jedn.'], Math.round((260 / 6) * 1e6) / 1e6);
});

test('výdej: nedostatek zásob se odmítne a nic se nezmění', () => {
  const { b, id } = stocked();
  const r = b.call('issue', { id, qty: 11 });
  assert.equal(r.ok, false);
  assert.match(r.error, /Skladem je jen 10/);
  assert.equal(items(b)[0].stav, 10);
  assert.equal(b.call('state').state.batches.reduce((a, x) => a + x.left, 0), 10);
});

test('výdej: neplatné množství a jednotky', () => {
  const { b, id } = stocked();
  assert.match(b.call('issue', { id, qty: 0 }).error, /větší než 0/);
  assert.match(b.call('issue', { id, qty: 1.5 }).error, /celé číslo/);
  assert.match(b.call('issue', { id, qty: 1, unit: 'kg' }).error, /nemá jednotku kg/);
  assert.equal(items(b)[0].stav, 10);
});

test('výdej vlny v gramech přepočítá na desetinná klubka (80 g z klubek po 50 g = 1,6 ks)', () => {
  const { b, id } = stocked();
  const r = b.call('issue', { id, qty: '80', unit: 'g' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 8.4);
  assert.equal(r.item.g, 420);
  const l = logRows(b).pop();
  assert.equal(l['Změna'], -1.6);
  assert.match(l['Poznámka'], /zadáno v g: 80/);
  // FIFO i s desetinnou částí
  assert.deepEqual(r.batches.map((x) => x.left), [2.4, 6]);
});

test('výdej v gramech jen u kategorie, která má jednotku g; oči v gramech nejdou', () => {
  const b = fresh();
  const id = b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: 8, tvar: 'kulaté' }, initial: { qty: 10, price: 2 } }).item.id;
  assert.match(b.call('issue', { id, qty: 5, unit: 'g' }).error, /nemá jednotku g/);
  assert.equal(b.call('issue', { id, qty: 5 }).item.stav, 5);
});

test('výdej výplně v gramech', () => {
  const b = fresh();
  const id = b.call('itemCreate', { cat: 'vyplen', vals: {}, initial: { qty: 1000, priceTotal: 200 } }).item.id;
  const r = b.call('issue', { id, qty: '250,5' });
  assert.equal(r.item.stav, 749.5);
  assert.equal(logRows(b).pop()['Cena celkem'], Math.round(250.5 * 0.2 * 100) / 100);
  assert.match(b.call('issue', { id, qty: 5, unit: 'ks' }).error, /gramech/);
});

test('výdej celého zbytku vynuluje stav bez zbytků po desetinných číslech', () => {
  const b = fresh();
  const id = mkVlna(b, { initial: { qty: 1, price: 10 } }).item.id;
  b.call('issue', { id, qty: '16,7', unit: 'g' });
  b.call('issue', { id, qty: '16,7', unit: 'g' });
  const r = b.call('issue', { id, qty: '16,6', unit: 'g' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 0);
  assert.equal(r.batches.length, 0);
});

// ===================== oprava stavu =====================

test('oprava stavu nahoru vytvoří dávku bez ceny, dolů spotřebuje FIFO', () => {
  const { b, id } = stocked();
  const up = b.call('setStock', { id, count: 12 });
  assert.equal(up.item.stav, 12);
  const noPrice = up.batches.find((x) => x.unitPrice === '');
  assert.ok(noPrice);
  assert.equal(noPrice.left, 2);
  const down = b.call('setStock', { id, count: 3 });
  assert.equal(down.item.stav, 3);
  assert.equal(down.batches.reduce((a, x) => a + x.left, 0), 3);
  const l = logRows(b).pop();
  assert.equal(l['Akce'], 'oprava stavu');
  assert.equal(l['Změna'], -9);
});

test('oprava stavu: stejný stav nic nezapíše; neplatné hodnoty se odmítnou', () => {
  const { b, id } = stocked();
  const before = b.sheet('Pohyby').getLastRow();
  assert.equal(b.call('setStock', { id, count: 10 }).ok, true);
  assert.equal(b.sheet('Pohyby').getLastRow(), before);
  assert.match(b.call('setStock', { id, count: -1 }).error, /od 0/);
  assert.match(b.call('setStock', { id, count: 'abc' }).error, /od 0/);
  const oci = b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: 8, tvar: 'kulaté' } }).item.id;
  assert.match(b.call('setStock', { id: oci, count: 2.5 }).error, /celé číslo/);
});

// ===================== vrácení =====================

test('vrácení výdeje obnoví dávky a stav; původní řádek je označen', () => {
  const { b, id } = stocked();
  b.call('issue', { id, qty: 6 });
  const r = b.call('undo', { id });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 10);
  assert.deepEqual(r.batches.map((x) => x.left), [4, 6]);
  const log = logRows(b);
  assert.equal(log[log.length - 2]['Akce'], 'výdej (vráceno)');
  assert.equal(log[log.length - 1]['Akce'], 'vrácení');
  assert.equal(log[log.length - 1]['Změna'], 6);
});

test('vrácení naskladnění odstraní dávku; opakované vrácení jde o krok zpět', () => {
  const { b, id } = stocked();
  const r1 = b.call('undo', { id });
  assert.equal(r1.item.stav, 4);
  assert.equal(r1.batches.length, 1);
  const r2 = b.call('undo', { id });
  assert.equal(r2.item.stav, 0);
  assert.equal(r2.batches.length, 0);
  assert.match(b.call('undo', { id }).error, /Není co vracet/);
});

test('vrácení opravy stavu (nahoru i dolů)', () => {
  const { b, id } = stocked();
  b.call('setStock', { id, count: 15 });
  assert.equal(b.call('undo', { id }).item.stav, 10);
  b.call('setStock', { id, count: 2 });
  const r = b.call('undo', { id });
  assert.equal(r.item.stav, 10);
  assert.deepEqual(r.batches.map((x) => x.left), [4, 6]);
});

test('vrácení naskladnění se odmítne, když už byla dávka ručně změněna', () => {
  const { b, id } = stocked();
  const sh = b.sheet('Dávky');
  sh.getRange(3, 5).setValue(3);
  const r = b.call('undo', { id });
  assert.equal(r.ok, false);
  assert.match(r.error, /částečně spotřebována/);
  assert.equal(items(b)[0].stav, 10);
});

test('vrácení: založení ani úprava se vracet nedají', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  b.call('itemUpdate', { id, vals: VLNA });
  assert.match(b.call('undo', { id }).error, /Není co vracet/);
});

// ===================== stav a historie =====================

test('stav obsahuje položky s celkovými hodnotami a jen neprázdné dávky', () => {
  const { b, id } = stocked();
  b.call('issue', { id, qty: 4 });
  const s = b.call('state').state;
  assert.equal(s.items[0].g, 300);
  assert.equal(s.items[0].m, 6 * 120.5);
  assert.equal(s.batches.length, 1);
  assert.equal(s.categories.length, 6);
  assert.equal(s.fields.length, 16);
  assert.ok(s.lists.barva_vlna.includes('bílá'));
});

test('historie: nejnovější první, filtr podle položky, limit', () => {
  const { b, id } = stocked();
  const other = b.call('itemCreate', { cat: 'haceky', vals: { velikost: 3, typ: 'basic' } }).item.id;
  b.call('issue', { id, qty: 1 });
  const all = b.call('history', {}).rows;
  assert.equal(all[0]['action'], 'výdej');
  assert.equal(all[all.length - 1]['action'], 'založení');
  const mine = b.call('history', { id }).rows;
  assert.ok(mine.every((x) => x.item === id));
  assert.equal(b.call('history', { id: other }).rows.length, 1);
  assert.equal(b.call('history', { limit: 2 }).rows.length, 2);
});

test('popis položky v historii je čitelný', () => {
  const { b } = stocked();
  assert.equal(logRows(b)[0]['Popis položky'], 'Vlna · Drops · bílá · 120,5 m · 50 g');
});

// ===================== struktura a seznamy =====================

test('nová hodnota v seznamu se přidá (bez duplicit) a půjde použít', () => {
  const b = fresh();
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { znacka: 'Nová' }) }).error, /není v seznamu/);
  const r = b.call('listAdd', { list: 'znacka_vlna', value: 'Nová' });
  assert.equal(r.value, 'Nová');
  assert.equal(b.call('listAdd', { list: 'znacka_vlna', value: ' nová ' }).value, 'Nová');
  assert.equal(b.call('state').state.lists.znacka_vlna.filter((x) => x === 'Nová').length, 1);
  assert.equal(b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { znacka: 'Nová' }) }).ok, true);
  assert.match(b.call('listAdd', { list: 'neexistuje', value: 'x' }).error, /Seznam neexistuje/);
  assert.match(b.call('listAdd', { list: 'znacka_vlna', value: '' }).error, /hodnotu/);
  assert.match(b.call('listAdd', { list: 'zlý název!', value: 'x' }).error, /Neplatný/);
});

test('odebrání hodnoty ze seznamu', () => {
  const b = fresh();
  assert.equal(b.call('listRemove', { list: 'tvar_oci', value: 'oválné' }).ok, true);
  assert.ok(!b.call('state').state.lists.tvar_oci.includes('oválné'));
  assert.match(b.call('listRemove', { list: 'tvar_oci', value: 'oválné' }).error, /není/);
});

test('nová kategorie s vlastními poli včetně sloupců ve Sheetu', () => {
  const b = fresh();
  const c = b.call('categoryNew', { name: 'Šňůry', unit: 'ks' });
  assert.equal(c.ok, true);
  assert.equal(c.key, 'snury');
  assert.match(b.call('categoryNew', { name: 'Šňůry' }).error, /už existuje/);
  assert.match(b.call('categoryNew', { name: '' }).error, /název/i);
  const f1 = b.call('fieldNew', { cat: 'snury', name: 'Tloušťka', type: 'cislo', unit: 'mm' });
  assert.equal(f1.ok, true, JSON.stringify(f1));
  const f2 = b.call('fieldNew', { cat: 'snury', name: 'Materiál', type: 'vyber' });
  assert.equal(f2.ok, true);
  assert.ok(b.sheet('Položky').headers().includes('Tloušťka (mm)'));
  assert.ok(b.sheet('Položky').headers().includes('Materiál'));
  b.call('listAdd', { list: 'snury_material', value: 'bavlna' });
  const it = b.call('itemCreate', { cat: 'snury', vals: { tloustka: '4,5', material: 'Bavlna' }, initial: { qty: 3, price: 20 } });
  assert.equal(it.ok, true, JSON.stringify(it));
  assert.equal(it.item.vals.material, 'bavlna');
  assert.equal(b.sheet('Položky').table().pop()['Tloušťka (mm)'], 4.5);
});

test('nové pole: duplicitní název, vyhrazený název, neplatný typ, nová kategorie je nutná', () => {
  const b = fresh();
  assert.match(b.call('fieldNew', { cat: 'vlna', name: 'Barva', type: 'text' }).error, /už v kategorii/);
  assert.match(b.call('fieldNew', { cat: 'vlna', name: 'Stav', type: 'text' }).error, /vyhrazený/);
  assert.match(b.call('fieldNew', { cat: 'vlna', name: 'X', type: 'cokoliv' }).error, /typ/);
  assert.match(b.call('fieldNew', { cat: 'neexistuje', name: 'X', type: 'text' }).error, /Kategorie/);
});

test('nové pole ve stávající kategorii: existující položky ho mají prázdné, přidání je vynutí při úpravě', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  b.call('fieldNew', { cat: 'vlna', name: 'Složení', type: 'text', required: true });
  assert.equal(b.call('state').state.items[0].vals.slozeni, '');
  assert.match(b.call('itemUpdate', { id, vals: VLNA }).error, /Složení/);
  assert.equal(b.call('itemUpdate', { id, vals: Object.assign({}, VLNA, { slozeni: '100 % akryl' }) }).ok, true);
  assert.equal(b.sheet('Položky').table()[0]['Složení'], '100 % akryl');
});

test('stejný klíč ve více kategoriích sdílí jeden sloupec', () => {
  const b = fresh();
  b.call('categoryNew', { name: 'Korálky', unit: 'ks' });
  const before = b.sheet('Položky').headers().length;
  b.call('fieldNew', { cat: 'korálky', name: 'Barva', type: 'vyber', list: 'barva_oci' });
  assert.equal(b.sheet('Položky').headers().length, before);
});

test('přejmenování pole přejmenuje sloupec a data zůstanou', () => {
  const b = fresh();
  mkVlna(b);
  const r = b.call('fieldEdit', { cat: 'vlna', key: 'navin', name: 'Délka nitě' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const hdr = b.sheet('Položky').headers();
  assert.ok(hdr.includes('Délka nitě (m)'));
  assert.ok(!hdr.includes('Návin (m)'));
  assert.equal(b.sheet('Položky').table()[0]['Délka nitě (m)'], 120.5);
  assert.equal(b.call('state').state.items[0].vals.navin, 120.5);
  assert.equal(b.sheet('Položky').table()[0]['Celkem m'], 0, 'bez zásoby je celkem 0');
});

test('přejmenování pole na kolidující nebo vyhrazený název se odmítne', () => {
  const b = fresh();
  assert.match(b.call('fieldEdit', { cat: 'vlna', key: 'navin', name: 'Stav', unit: '' }).error, /vyhrazený/);
  assert.match(b.call('fieldEdit', { cat: 'vlna', key: 'navin', name: 'Značka', unit: '' }).error, /už existuje/);
  assert.match(b.call('fieldEdit', { cat: 'vlna', key: 'nic', name: 'X' }).error, /neexistuje/);
});

test('skrytí pole: už se nevyžaduje, data ve Sheetu zůstanou', () => {
  const b = fresh();
  const id = mkVlna(b).item.id;
  assert.equal(b.call('fieldEdit', { cat: 'vlna', key: 'znacka', visible: false }).ok, true);
  const u = b.call('itemUpdate', { id, vals: { barva: 'bílá', navin: 120.5, hmotnost: 50 } });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.equal(u.item.vals.znacka, 'Drops');
  assert.equal(b.sheet('Položky').table()[0]['Značka'], 'Drops');
  assert.ok(b.sheet('Položky').headers().includes('Značka'));
});

test('nepovinné pole: úprava povinnosti a výchozí hodnoty', () => {
  const b = fresh();
  b.call('fieldEdit', { cat: 'oci', key: 'tvar', required: false });
  assert.equal(b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: 7 } }).ok, true);
  const r = b.call('fieldEdit', { cat: 'oci', key: 'barva', def: 'bílá' });
  assert.equal(r.fields.find((x) => x.cat === 'oci' && x.key === 'barva').def, 'bílá');
});

test('ruční úprava Sheetu: seznam, pořadí sloupců a kategorie se čtou podle názvů', () => {
  const b = fresh();
  // ručně přidaná hodnota do číselníku
  b.sheet('Číselníky').appendRow(['tvar_oci', 'srdíčko', 9]);
  assert.ok(b.call('state').state.lists.tvar_oci.includes('srdíčko'));
  // ručně vypnutá kategorie zmizí z nabídky
  b.sheet('Kategorie').getRange(7, 5).setValue('ne'); // obálky (6. řádek dat, 7. řádek listu)
  assert.ok(!b.call('state').state.categories.some((c) => c.key === 'obalky'));
});

test('ruční prohození sloupců v Položkách nic nerozbije', () => {
  const b = fresh();
  const id = mkVlna(b, { initial: { qty: 2, price: 10 } }).item.id;
  const sh = b.sheet('Položky');
  const hdr = sh.headers();
  const i = hdr.indexOf('Značka') + 1, j = hdr.indexOf('Barva') + 1;
  const a = [sh.raw(1, i), sh.raw(2, i)], c = [sh.raw(1, j), sh.raw(2, j)];
  sh.getRange(1, i).setValue(c[0]); sh.getRange(2, i).setValue(c[1]);
  sh.getRange(1, j).setValue(a[0]); sh.getRange(2, j).setValue(a[1]);
  const r = b.call('issue', { id, qty: 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.vals.znacka, 'Drops');
  assert.equal(r.item.vals.barva, 'bílá');
});

test('chybějící pevný sloupec dá srozumitelnou chybu', () => {
  const b = fresh();
  b.sheet('Položky').getRange(1, 4).setValue('Něco jiného');
  const r = b.call('state');
  assert.equal(r.ok, false);
  assert.match(r.error, /Stav/);
});

// ===================== krok 2: produkty =====================

function setupProducts() {
  const b = fresh();
  const wool = mkVlna(b).item;                                   // 50 g, 120,5 m
  b.call('receive', { id: wool.id, qty: '10', price: '40', date: '2026-01-01' });
  b.call('receive', { id: wool.id, qty: '10', price: '60', date: '2026-02-01' });  // průměr 50 Kč/ks
  const eyes = b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: '10', tvar: 'kulaté' }, initial: { qty: '20', price: '3', date: '2026-01-01' } }).item;
  const fill = b.call('itemCreate', { cat: 'vyplen', vals: {}, initial: { qty: '500', priceTotal: '50', date: '2026-01-01' } }).item;
  const hook = b.call('itemCreate', { cat: 'haceky', vals: { velikost: '2,5', typ: 'basic' }, initial: { qty: '3', price: '20', date: '2026-01-01' } }).item;
  return { b, wool, eyes, fill, hook };
}

function mkProduct(ctx, extra) {
  const r = ctx.b.call('productCreate', Object.assign({
    name: 'Medvídek', note: 'sada', hours: '2', rate: '',
    lines: [{ item: ctx.wool.id, qty: '120,5', unit: 'm' }, { item: ctx.eyes.id, qty: '2', unit: 'ks' }, { item: ctx.fill.id, qty: '100', unit: 'g' }, { item: ctx.hook.id, qty: '1', unit: 'ks' }]
  }, extra || {}));
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.product;
}

test('setup vytvoří listy produktů a nastavení sazby', () => {
  const b = fresh();
  ['Produkty', 'Složení', 'Verze produktů', 'Výdeje produktů'].forEach((n) => assert.ok(b.sheet(n), n));
  assert.ok(b.sheet('Nastavení').table().some((r) => r['Klíč'] === 'Hodinová sazba'));
  b.setup();
  assert.equal(b.sheet('Nastavení').table().filter((r) => r['Klíč'] === 'Hodinová sazba').length, 1);
});

test('vlna se vydává i v metrech', () => {
  const { b, wool } = setupProducts();
  const r = b.call('issue', { id: wool.id, qty: '60,25', unit: 'm' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 19.5);
  assert.ok(logRows(b).some((x) => /zadáno v m/.test(x['Poznámka'])));
});

test('vytvoření produktu: řádky, verze, ID PR-0001, žádný odpis ze skladu', () => {
  const ctx = setupProducts();
  const before = items(ctx.b).map((i) => i.stav);
  const p = mkProduct(ctx);
  assert.equal(p.id, 'PR-0001');
  assert.equal(p.lines.length, 4);
  assert.equal(p.hours, 2);
  assert.deepEqual(items(ctx.b).map((i) => i.stav), before);
  assert.equal(ctx.b.sheet('Produkty').table().length, 1);
  assert.equal(ctx.b.sheet('Složení').table().length, 4);
  assert.equal(ctx.b.sheet('Verze produktů').table()[0]['Změna'], 'vytvořeno');
  const st = ctx.b.call('state').state;
  assert.equal(st.products.length, 1);
  assert.equal(st.settings.rate, 0);
  assert.equal(ctx.b.call('productCreate', { name: 'Druhý', lines: [{ item: ctx.eyes.id, qty: '1' }] }).product.id, 'PR-0002');
});

test('state nese lastPrice položek i vyčerpaných', () => {
  const { b, wool } = setupProducts();
  b.call('issue', { id: wool.id, qty: '20' });
  const w = b.call('state').state.items.find((i) => i.id === wool.id);
  assert.equal(w.stav, 0);
  assert.equal(w.lastPrice, 60);
});

test('produkt: kontroly vstupu a duplicity', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const noName = ctx.b.call('productCreate', { name: '', lines: [{ item: ctx.eyes.id, qty: '1' }] });
  assert.equal(noName.ok, false);
  const noLines = ctx.b.call('productCreate', { name: 'x', lines: [] });
  assert.equal(noLines.ok, true, 'materiál je nepovinný');
  const ghost = ctx.b.call('productCreate', { name: 'x', lines: [{ item: 'P-9999', qty: '1' }] });
  assert.equal(ghost.ok, false);
  const dupLine = ctx.b.call('productCreate', { name: 'x', lines: [{ item: ctx.eyes.id, qty: '1' }, { item: ctx.eyes.id, qty: '2' }] });
  assert.equal(dupLine.ok, false);
  // stejné složení (jinak zadané množství i pořadí) = duplicita
  const dup = ctx.b.call('productCreate', {
    name: 'Jiný název',
    lines: [{ item: ctx.hook.id, qty: '1' }, { item: ctx.fill.id, qty: '100', unit: 'g' }, { item: ctx.eyes.id, qty: '2' }, { item: ctx.wool.id, qty: '1', unit: 'ks' }]
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'DUP');
  assert.deepEqual(dup.dup, { type: 'product', id: p.id });
  // jiné množství je v pořádku, i se stejným názvem
  const ok = ctx.b.call('productCreate', { name: 'Medvídek', lines: [{ item: ctx.eyes.id, qty: '3' }] });
  assert.equal(ok.ok, true);
  assert.equal(ctx.b.sheet('Produkty').table().length, 3, 'původní, produkt bez materiálu a Medvídek s jiným množstvím');
});

test('úprava produktu: verze se zapisují, složení se nahradí, duplicita jiného produktu se odmítne', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const other = ctx.b.call('productCreate', { name: 'Oči', lines: [{ item: ctx.eyes.id, qty: '4' }] }).product;
  const r = ctx.b.call('productUpdate', { id: p.id, name: 'Medvídek velký', note: '', hours: '3', rate: '200', lines: [{ item: ctx.eyes.id, qty: '2' }, { item: ctx.hook.id, qty: '1' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.product.lines.length, 2);
  assert.equal(r.product.rate, 200);
  assert.equal(ctx.b.sheet('Složení').table().filter((x) => x['ID produktu'] === p.id).length, 2);
  assert.equal(ctx.b.sheet('Složení').table().filter((x) => x['ID produktu'] === other.id).length, 1, 'cizí složení se nedotkne');
  const hist = ctx.b.call('productHistory', { id: p.id });
  assert.equal(hist.versions.length, 2);
  assert.match(hist.versions[0].change, /název.*poznámka.*hodiny.*sazba.*složení/);
  assert.equal(hist.versions[0].data.lines.length, 2);
  // uložení beze změny nezapisuje verzi
  ctx.b.call('productUpdate', { id: p.id, name: 'Medvídek velký', hours: '3', rate: '200', lines: [{ item: ctx.eyes.id, qty: '2' }, { item: ctx.hook.id, qty: '1' }] });
  assert.equal(ctx.b.call('productHistory', { id: p.id }).versions.length, 2);
  // převedení na složení jiného produktu = duplicita
  const clash = ctx.b.call('productUpdate', { id: p.id, name: 'x', lines: [{ item: ctx.eyes.id, qty: '4' }] });
  assert.equal(clash.code, 'DUP');
  assert.equal(clash.dup.id, other.id);
});

test('vyskladnění produktu: odečte všechny položky FIFO, zapíše výdej a pohyby', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ctx.b.call('settingsSet', { rate: '150' });
  const r = ctx.b.call('productIssue', { id: p.id, pieces: '2', price: '399,5' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const by = {};
  r.items.forEach((i) => { by[i.id] = i; });
  assert.equal(by[ctx.wool.id].stav, 20 - 2 * 120.5 / 120.5, 'vlna: 2 × 120,5 m = 2 klubka');
  assert.equal(by[ctx.eyes.id].stav, 16);
  assert.equal(by[ctx.fill.id].stav, 300);
  assert.equal(by[ctx.hook.id].stav, 1);
  const rows = ctx.b.sheet('Výdeje produktů').table();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['Kusů'], 2);
  assert.equal(rows[0]['Prodejní cena/ks'], 399.5);
  assert.equal(rows[0]['Prodejní cena celkem'], 799);
  assert.equal(rows[0]['Práce/ks'], 300);
  // skutečný materiál z odepsaných dávek (FIFO, bez rezervy): vlna 2 ks × 40 + oči 4 × 3 + výplň 200 g × 0,1 + háčky 2 × 20 = 152, tj. 76 na kus
  assert.equal(rows[0]['Materiál/ks'], 76);
  assert.equal(rows[0]['Náklady/ks'], 376);
  assert.equal(rows[0]['Náklady celkem'], 752);
  const pohyby = logRows(ctx.b).filter((x) => x['Akce'] === 'výdej produktu');
  assert.equal(pohyby.length, 4);
  assert.ok(pohyby.every((x) => /VP-0001 PR-0001 Medvídek ×2/.test(x['Poznámka'])));
  // FIFO: nejstarší dávka vlny (40 Kč) se spotřebuje první
  const woolBatches = ctx.b.sheet('Dávky').table().filter((x) => x['ID položky'] === ctx.wool.id);
  assert.equal(woolBatches[0]['Množství zbývá'], 8);
  assert.equal(woolBatches[1]['Množství zbývá'], 10);
});

test('vyskladnění bez prodejní ceny: cena zůstane prázdná', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: '1' }).ok, true);
  const row = ctx.b.sheet('Výdeje produktů').table()[0];
  assert.equal(row['Prodejní cena/ks'], '');
  assert.equal(row['Prodejní cena celkem'], '');
});

test('vyskladnění se zablokuje při nedostatku, nic se neodepíše a vrátí seznam chybějících', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const before = JSON.stringify(items(ctx.b));
  const r = ctx.b.call('productIssue', { id: p.id, pieces: '5' });   // háčky: 3 ks, potřeba 5
  assert.equal(r.ok, false);
  assert.equal(r.code, 'MISSING');
  assert.deepEqual(r.missing.map((m) => [m.item, m.missing]), [[ctx.hook.id, 2]]);
  assert.match(r.error, /chybí 2 ks/);
  assert.equal(JSON.stringify(items(ctx.b)), before);
  assert.equal(ctx.b.sheet('Výdeje produktů').table().length, 0);
  assert.equal(logRows(ctx.b).filter((x) => x['Akce'] === 'výdej produktu').length, 0);
});

test('vyskladnění: neplatný počet kusů a cena', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ['0', '1,5', '', 'abc', '-1'].forEach((n) => assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: n }).ok, false, n));
  assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: '1', price: '-5' }).ok, false);
  assert.equal(ctx.b.call('productIssue', { id: 'PR-9999', pieces: '1' }).ok, false);
});

test('vrácení vyskladnění produktu vrátí zásoby a označí záznamy', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const before = JSON.stringify(items(ctx.b).map((i) => [i.id, i.stav]));
  ctx.b.call('productIssue', { id: p.id, pieces: '2', price: '100' });
  const r = ctx.b.call('productUndo', { id: p.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(JSON.stringify(items(ctx.b).map((i) => [i.id, i.stav])), before);
  assert.equal(ctx.b.sheet('Výdeje produktů').table()[0]['Stav'], 'vráceno');
  assert.ok(logRows(ctx.b).filter((x) => /výdej produktu/.test(x['Akce'])).every((x) => /vráceno/.test(x['Akce'])));
  assert.equal(logRows(ctx.b).filter((x) => x['Akce'] === 'vrácení').length, 4);
  // druhé vrácení už nemá co vracet
  assert.equal(ctx.b.call('productUndo', { id: p.id }).ok, false);
  // vyskladnit lze znovu
  assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: '1' }).ok, true);
});

test('vrácení se vztahuje na poslední nevrácený výdej produktu', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  ctx.b.call('productIssue', { id: p.id, pieces: '2' });
  ctx.b.call('productUndo', { id: p.id });
  const rows = ctx.b.sheet('Výdeje produktů').table();
  assert.deepEqual(rows.map((x) => x['Stav']), ['', 'vráceno']);
  assert.equal(items(ctx.b).find((i) => i.id === ctx.eyes.id).stav, 18);
});

test('běžné vrácení položky odmítne, když poslední operací je výdej produktu', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  const r = ctx.b.call('undo', { id: ctx.eyes.id });
  assert.equal(r.ok, false);
  assert.match(r.error, /výdej produktu/);
});

test('položku použitou v produktu nelze smazat, vyskladnit ji ale lze', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const r = ctx.b.call('itemDelete', { id: ctx.eyes.id, mode: 'delete' });
  assert.equal(r.ok, false);
  assert.match(r.error, /PR-0001 Medvídek/);
  assert.equal(ctx.b.call('itemDelete', { id: ctx.eyes.id, mode: 'issueAll' }).ok, true);
  // po odebrání ze složení smazat jde
  ctx.b.call('productUpdate', { id: p.id, name: 'Medvídek', lines: [{ item: ctx.hook.id, qty: '1' }] });
  assert.equal(ctx.b.call('itemDelete', { id: ctx.eyes.id, mode: 'delete' }).ok, true);
});

test('změna návinu vlny nezmění zadané množství v produktu, jen odpis', () => {
  const ctx = setupProducts();
  const p = ctx.b.call('productCreate', { name: 'Vlna', lines: [{ item: ctx.wool.id, qty: '60', unit: 'm' }] }).product;
  assert.equal(p.lines[0].qty, 60);
  const upd = ctx.b.call('itemUpdate', { id: ctx.wool.id, vals: Object.assign({}, VLNA, { navin: '240' }) });
  assert.equal(upd.ok, true, JSON.stringify(upd));
  const st = ctx.b.call('state').state;
  assert.equal(st.products[0].lines[0].qty, 60);
  assert.equal(st.products[0].lines[0].unit, 'm');
  const r = ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  assert.equal(r.items[0].stav, 19.75, '60 m / 240 m = 0,25 klubka');
});

test('smazání produktu: řádky i složení pryč, historie výdejů zůstane, položky netknuté', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const other = ctx.b.call('productCreate', { name: 'Oči', lines: [{ item: ctx.eyes.id, qty: '4' }] }).product;
  ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  const r = ctx.b.call('productDelete', { id: p.id });
  assert.equal(r.ok, true);
  assert.equal(r.deletedProduct, p.id);
  assert.equal(ctx.b.sheet('Produkty').table().length, 1);
  assert.equal(ctx.b.sheet('Složení').table().length, 1);
  assert.equal(ctx.b.sheet('Složení').table()[0]['ID produktu'], other.id);
  assert.equal(ctx.b.sheet('Výdeje produktů').table().length, 1);
  assert.equal(ctx.b.call('productDelete', { id: p.id }).ok, false);
  assert.equal(items(ctx.b).find((i) => i.id === ctx.eyes.id).stav, 18);
});

test('fotky produktu: max. 5, přidání a odebrání', () => {
  const ctx = setupProducts();
  const lines = [{ item: ctx.eyes.id, qty: '1' }];
  const six = ctx.b.call('productCreate', { name: 'x', lines, photosAdd: [PHOTO, PHOTO, PHOTO, PHOTO, PHOTO, PHOTO] });
  assert.equal(six.ok, false);
  assert.equal(ctx.b.sheet('Produkty').table().length, 0);
  const p = ctx.b.call('productCreate', { name: 'x', lines, photosAdd: [PHOTO, PHOTO] }).product;
  assert.equal(p.fotky.length, 2);
  const more = ctx.b.call('productUpdate', { id: p.id, name: 'x', lines, photosAdd: [PHOTO, PHOTO, PHOTO, PHOTO] });
  assert.equal(more.ok, false, 'celkem 6');
  const swapped = ctx.b.call('productUpdate', { id: p.id, name: 'x', lines, photosAdd: [PHOTO], photosRemove: [p.fotky[0]] });
  assert.equal(swapped.ok, true, JSON.stringify(swapped));
  assert.equal(swapped.product.fotky.length, 2);
  assert.ok(!swapped.product.fotky.includes(p.fotky[0]));
  assert.equal(ctx.b.call('productDelete', { id: p.id }).ok, true);
});

test('hodinová sazba v nastavení: ověření a uložení', () => {
  const { b } = setupProducts();
  assert.equal(b.call('settingsSet', { rate: '180,5' }).settings.rate, 180.5);
  assert.equal(b.call('state').state.settings.rate, 180.5);
  assert.equal(b.call('settingsSet', { rate: '-1' }).ok, false);
  assert.equal(b.call('settingsSet', { rate: 'abc' }).ok, false);
});

test('opakované odeslání vyskladnění (stejné rid) neodečte zásoby dvakrát', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const req = { action: 'productIssue', id: p.id, pieces: '1', rid: 'rid-test-0001' };
  assert.equal(ctx.b.call(req.action, req).ok, true);
  assert.equal(ctx.b.call(req.action, req).ok, true);
  assert.equal(items(ctx.b).find((i) => i.id === ctx.eyes.id).stav, 18);
  assert.equal(ctx.b.sheet('Výdeje produktů').table().length, 1);
});

test('produkty vyžadují přihlášení', () => {
  const ctx = setupProducts();
  const r = ctx.b.raw({ action: 'productCreate', token: 'neplatny', name: 'x', lines: [] });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTH');
});

// ===================== krok 3: EAN =====================

test('EAN lišící se jen úvodními nulami je duplicita i na straně serveru', () => {
  const b = fresh();
  assert.equal(b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: '10', tvar: 'kulaté' }, ean: '036000291452' }).ok, true);
  const r = b.call('itemCreate', { cat: 'oci', vals: { barva: 'černá', velikost: '12', tvar: 'kulaté' }, ean: '0036000291452' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'DUP');
  assert.equal(r.dup.type, 'ean');
});

test('rezerva materiálu: výchozí 10 %, nastavení; do výdeje (odpis i náklady) nezasahuje', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  assert.equal(ctx.b.call('state').state.settings.reserve, 10);
  assert.equal(ctx.b.sheet('Nastavení').table().filter((r) => r['Klíč'] === 'Rezerva materiálu (%)').length, 1);
  assert.equal(ctx.b.call('settingsSet', { reserve: '0' }).settings.reserve, 0);
  assert.equal(ctx.b.call('state').state.settings.rate, 0, 'sazba se nezměnila');
  ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  assert.equal(ctx.b.sheet('Výdeje produktů').table()[0]['Materiál/ks'], 76);
  assert.equal(ctx.b.call('settingsSet', { reserve: '25', rate: '100' }).settings.reserve, 25);
  const r = ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  assert.equal(r.ok, true);
  // odpis přesně podle složení: 2× po 1 klubku vlny a 2× po 100 g výplně
  assert.equal(r.items.find((i) => i.id === ctx.wool.id).stav, 18);
  assert.equal(r.items.find((i) => i.id === ctx.fill.id).stav, 300);
  assert.equal(ctx.b.sheet('Výdeje produktů').table()[1]['Materiál/ks'], 76, 'rezerva se do skutečných nákladů nepočítá');
  ['-1', '101', 'abc'].forEach((v) => assert.equal(ctx.b.call('settingsSet', { reserve: v }).ok, false, v));
  assert.equal(ctx.b.call('settingsSet', {}).ok, false);
});

test('chybějící řádek rezervy v Nastavení znamená výchozích 10 %', () => {
  const ctx = setupProducts();
  const sh = ctx.b.sheet('Nastavení');
  const row = sh.table().findIndex((r) => r['Klíč'] === 'Rezerva materiálu (%)') + 2;
  sh.getRange(row, 2).setValue('');
  assert.equal(ctx.b.call('state').state.settings.reserve, 10);
});

test('smazání kategorie: jen prázdná, pole zmizí s ní, vlna a výplň chráněné', () => {
  const b = fresh();
  b.call('categoryNew', { name: 'Šňůry', unit: 'ks' });
  b.call('fieldNew', { cat: 'snury', name: 'Tloušťka', type: 'cislo', unit: 'mm' });
  b.call('fieldNew', { cat: 'snury', name: 'Délka', type: 'cislo', unit: 'm' });
  const fieldsBefore = b.call('state').state.fields.length;
  b.call('itemCreate', { cat: 'snury', vals: { tloustka: '2', delka: '10' } });
  assert.match(b.call('categoryDelete', { cat: 'snury' }).error, /není prázdná/);
  const id = b.call('state').state.items.find((i) => i.cat === 'snury').id;
  b.call('itemDelete', { id, mode: 'delete' });
  const r = b.call('categoryDelete', { cat: 'snury' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!r.categories.some((c) => c.key === 'snury'));
  assert.equal(r.fields.length, fieldsBefore - 2);
  assert.ok(!b.sheet('Kategorie').table().some((x) => x['Klíč'] === 'snury' || Object.values(x).includes('snury')));
  assert.match(b.call('categoryDelete', { cat: 'snury' }).error, /Kategorie/);
  assert.match(b.call('categoryDelete', { cat: 'vlna' }).error, /nelze smazat/);
  assert.match(b.call('categoryDelete', { cat: 'vyplen' }).error, /nelze smazat/);
  assert.equal(b.call('categoryDelete', { cat: 'obalky' }).ok, true);
  assert.ok(!b.call('state').state.categories.some((c) => c.key === 'obalky'));
  assert.equal(b.call('categoryNew', { name: 'Šňůry', unit: 'ks' }).ok, true, 'jde znovu založit');
});

test('kategorie s vlastní jednotkou (m): desetinná množství, výdej, složení produktu, náklady a vyrobitelné kusy', () => {
  const b = fresh();
  const c = b.call('categoryNew', { name: 'Šňůra', unit: 'm' });
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.equal(c.categories.find((x) => x.key === 'snura').unit, 'm');
  assert.equal(b.sheet('Kategorie').table().find((x) => Object.values(x).includes('snura'))['Jednotka'] !== undefined, true);
  const it = b.call('itemCreate', { cat: 'snura', vals: {}, initial: { qty: '10,5', priceTotal: '105', date: '2026-01-01' } });
  assert.equal(it.ok, true, JSON.stringify(it));
  assert.equal(it.item.stav, 10.5);
  assert.equal(it.batches[0].unitPrice, 10);
  assert.match(b.call('receive', { id: it.item.id, qty: '2', price: '5', date: '2026-01-02' }).error, /celé dávky/i);
  assert.equal(b.call('receive', { id: it.item.id, qty: '1,5', priceTotal: '30', date: '2026-01-02' }).ok, true);
  assert.equal(b.call('issue', { id: it.item.id, qty: '2,5' }).item.stav, 9.5);
  assert.match(b.call('issue', { id: it.item.id, qty: '1', unit: 'ks' }).error, /jednotce m/);
  const p = b.call('productCreate', { name: 'Taška', hours: '0', lines: [{ item: it.item.id, qty: '0,5', unit: 'm' }] });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.match(b.call('productCreate', { name: 'X', lines: [{ item: it.item.id, qty: '1', unit: 'ks' }] }).error || JSON.stringify(b.call('productCreate', { name: 'X', lines: [{ item: it.item.id, qty: '1', unit: 'ks' }] })), /jednotce m/);
  const r = b.call('productIssue', { id: p.product.id, pieces: '2' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.items.find((i) => i.id === it.item.id).stav, 8.5);
  // starý list bez jednotky nebo s neplatnou jednotkou se bere jako ks
  const sh = b.sheet('Kategorie');
  const row = sh.table().findIndex((x) => Object.values(x).includes('snura')) + 2;
  sh.getRange(row, 3).setValue('=EVIL');
  assert.equal(b.call('state').state.categories.find((x) => x.key === 'snura').unit, 'ks');
});

test('nová kategorie: neplatná jednotka se odmítne, bez jednotky je ks, ks/g se sjednotí', () => {
  const b = fresh();
  ['=SUM(1)', '5m', 'dlouhá jednotka', '+x'].forEach((u) => assert.match(b.call('categoryNew', { name: 'T' + u.length, unit: u }).error, /Neplatná jednotka/, u));
  assert.equal(b.call('categoryNew', { name: 'Bez' }).categories.find((x) => x.key === 'bez').unit, 'ks');
  assert.equal(b.call('categoryNew', { name: 'Gramy2', unit: 'G' }).categories.find((x) => x.key === 'gramy2').unit, 'g');
  assert.equal(b.call('categoryNew', { name: 'Role', unit: 'role' }).categories.find((x) => x.key === 'role').unit, 'role');
});

// ---------- naskladnění v jiné jednotce ----------

test('naskladnění vlny v gramech: přepočet na klubka, cena celé dodávky, poznámka v dávce', () => {
  const { b, id } = stocked();                       // 10 ks, klubko 50 g, návin 120,5 m
  const r = b.call('receive', { id, qty: '90', unit: 'g', priceTotal: '72', date: '2026-03-01' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 11.8);
  const batch = b.sheet('Dávky').table().pop();
  assert.equal(batch['Množství původně'], 1.8);
  assert.equal(batch['Cena za jednotku s DPH'], 40);
  assert.equal(batch['Cena celkem s DPH'], 72);
  assert.match(batch['Poznámka'], /zadáno v g: 90/);
  assert.equal(logRows(b).pop()['Množství'] || logRows(b).pop()['Změna'], 1.8);
  // v metrech: 241 m = 2 klubka
  const r2 = b.call('receive', { id, qty: '241', unit: 'm', priceTotal: '100', date: '2026-03-02' });
  assert.equal(r2.item.stav, 13.8);
  // v jiné jednotce se zadává cena za celé klubko (1 ks) a dávka se dopočítá poměrem; bez ceny to nejde
  assert.match(b.call('receive', { id, qty: '50', unit: 'g', date: '2026-03-03' }).error, /cenu za celý 1 ks/);
  assert.match(b.call('receive', { id, qty: '50', unit: 'kg', priceTotal: '10', date: '2026-03-03' }).error, /nemá jednotku kg/);
  assert.equal(items(b)[0].stav, 13.8, 'po chybách se nic nezměnilo');
  // původní příjem v ks funguje dál (celé číslo, cena za kus)
  assert.equal(b.call('receive', { id, qty: '2', price: '45', date: '2026-03-04' }).item.stav, 15.8);
  assert.match(b.call('receive', { id, qty: '1,5', price: '45', date: '2026-03-04' }).error, /celé číslo/);
});

test('naskladnění v jiné jednotce jde vrátit zpět', () => {
  const { b, id } = stocked();
  b.call('receive', { id, qty: '90', unit: 'g', priceTotal: '72', date: '2026-03-01' });
  const r = b.call('undo', { id });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 10);
});

test('založení položky s počátečním množstvím v gramech', () => {
  const b = fresh();
  const r = b.call('itemCreate', { cat: 'vlna', vals: VLNA, initial: { qty: '125', unit: 'g', priceTotal: '100', date: '2026-01-01' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 2.5);
  assert.equal(b.sheet('Dávky').table()[0]['Cena za jednotku s DPH'], 40);
  assert.match(b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { znacka: 'Alize' }), initial: { qty: '125', unit: 'g' } }).error, /cenu za celý 1 ks/);
  // nově: cena za celé klubko (1 ks), cena dávky se dopočítá poměrem
  const r2 = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { znacka: 'Alize' }), initial: { qty: '125', unit: 'g', price: '40', date: '2026-01-01' } });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const bt = b.sheet('Dávky').table().pop();
  assert.equal(bt['Množství původně'], 2.5);
  assert.equal(bt['Cena za jednotku s DPH'], 40);
  assert.equal(bt['Cena celkem s DPH'], 100);
});

test('naskladnění části klubka: zadá se cena celého klubka, dávka se spočítá poměrem', () => {
  const { b, id } = stocked();                       // klubko 50 g, návin 120,5 m
  const r = b.call('receive', { id, qty: '25', unit: 'g', price: '90', date: '2026-04-01' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 10.5);
  const batch = b.sheet('Dávky').table().pop();
  assert.equal(batch['Množství původně'], 0.5);
  assert.equal(batch['Cena za jednotku s DPH'], 90);
  assert.equal(batch['Cena celkem s DPH'], 45);
  assert.match(batch['Poznámka'], /zadáno v g: 25/);
  // totéž v metrech: 60,25 m = půl klubka
  const r2 = b.call('receive', { id, qty: '60,25', unit: 'm', price: '80', date: '2026-04-02' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(b.sheet('Dávky').table().pop()['Cena celkem s DPH'], 40);
  // záporná nebo nečíselná cena se odmítne
  assert.match(b.call('receive', { id, qty: '25', unit: 'g', price: '-1' }).error, /cenu za celý 1 ks/);
  assert.match(b.call('receive', { id, qty: '25', unit: 'g', price: 'abc' }).error, /cenu za celý 1 ks/);
  // stará fronta z dřívější verze aplikace (priceTotal) se pořád zpracuje
  assert.equal(b.call('receive', { id, qty: '50', unit: 'g', priceTotal: '40', date: '2026-04-03' }).ok, true);
  assert.equal(b.sheet('Dávky').table().pop()['Cena za jednotku s DPH'], 40);
  // v ks zůstává cena za kus
  assert.equal(b.call('receive', { id, qty: '2', price: '45', date: '2026-04-04' }).ok, true);
});

// ---------- úprava ceny dávky ----------

test('úprava ceny dávky: mění zbylou zásobu, zapíše se do historie a jde vrátit', () => {
  const { b, id } = stocked();                       // 4 ks za 40 a 6 ks za 50
  const bid = b.sheet('Dávky').table()[0]['ID dávky'];
  const r = b.call('batchPrice', { id, batch: bid, price: '55,5' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const row = b.sheet('Dávky').table()[0];
  assert.equal(row['Cena za jednotku s DPH'], 55.5);
  assert.equal(row['Cena celkem s DPH'], 222);
  const lg = logRows(b).pop();
  assert.equal(lg['Akce'], 'úprava ceny');
  assert.match(lg['Poznámka'], /40.*→.*55/);
  assert.equal(items(b)[0].stav, 10, 'stav se nemění');
  // vrácení zpět vrátí původní cenu
  const u = b.call('undo', { id });
  assert.equal(u.ok, true, JSON.stringify(u));
  const back = b.sheet('Dávky').table()[0];
  assert.equal(back['Cena za jednotku s DPH'], 40);
  assert.equal(back['Cena celkem s DPH'], 160);
  assert.equal(logRows(b).find((x) => x['Akce'] === 'úprava ceny (vráceno)') !== undefined, true);
});

test('úprava ceny dávky: kontroly, dávka bez ceny, spotřebovaná dávka a dávky jiné položky', () => {
  const { b, id } = stocked();
  const bid = b.sheet('Dávky').table()[0]['ID dávky'];
  assert.match(b.call('batchPrice', { id, batch: bid, price: '-1' }).error, /cenu od 0/);
  assert.match(b.call('batchPrice', { id, batch: bid, price: 'abc' }).error, /cenu od 0/);
  assert.match(b.call('batchPrice', { id, batch: 'D-999', price: '5' }).error, /neexistuje/);
  assert.match(b.call('batchPrice', { id: 'P-999', batch: bid, price: '5' }).error, /Položka neexistuje/);
  // cena 0 je v pořádku
  assert.equal(b.call('batchPrice', { id, batch: bid, price: '0' }).ok, true);
  // dávka bez ceny (po opravě stavu nahoru) jde doplnit
  assert.equal(b.call('setStock', { id, count: 12 }).ok, true);
  const noPrice = b.sheet('Dávky').table().find((x) => x['Cena za jednotku s DPH'] === '');
  assert.ok(noPrice, 'po opravě nahoru je dávka bez ceny');
  assert.equal(b.call('batchPrice', { id, batch: noPrice['ID dávky'], price: '30' }).ok, true);
  const filled = b.sheet('Dávky').table().find((x) => x['ID dávky'] === noPrice['ID dávky']);
  assert.equal(filled['Cena za jednotku s DPH'], 30);
  assert.equal(filled['Cena celkem s DPH'], 60);
  // spotřebovaná dávka se už nemění (vydá se všechno, z dávky nezbude nic)
  assert.equal(b.call('issue', { id, qty: 12 }).ok, true);
  assert.match(b.call('batchPrice', { id, batch: bid, price: '9' }).error, /spotřebovaná/);
});

test('úprava ceny dávky se promítne do ceny produktu, ale ne do už provedeného výdeje produktu', () => {
  const { b, id } = stocked();
  const bid = b.sheet('Dávky').table()[0]['ID dávky'];
  const pr = b.call('productCreate', { name: 'Medvěd', lines: [{ item: id, qty: 2 }] });
  assert.equal(pr.ok, true, JSON.stringify(pr));
  const pid = pr.product.id;
  const iss = b.call('productIssue', { id: pid, pieces: 1, price: '300' });
  assert.equal(iss.ok, true, JSON.stringify(iss));
  const mats = () => b.call('sales', {}).issues.map((x) => x.materialTotal).sort((x, y) => x - y);
  assert.deepEqual(mats(), [80]);                    // 2 ks z dávky za 40
  assert.equal(b.call('batchPrice', { id, batch: bid, price: '50' }).ok, true);
  assert.deepEqual(mats(), [80], 'dřívější výdej zůstává');
  const iss2 = b.call('productIssue', { id: pid, pieces: 1, price: '300' });
  assert.equal(iss2.ok, true, JSON.stringify(iss2));
  assert.deepEqual(mats(), [80, 100], 'další výdej bere novou cenu');
});

test('další jednotky vlastní kategorie: nastavení, příjem, výdej a složení produktu', () => {
  const b = fresh();
  b.call('categoryNew', { name: 'Šňůra', unit: 'm' });
  b.call('fieldNew', { cat: 'snura', name: 'Cm na metr', type: 'cislo' });
  b.call('fieldNew', { cat: 'snura', name: 'Typ', type: 'text' });
  const bad = (alts, re) => assert.match(b.call('categoryAltsSet', { cat: 'snura', alts }).error, re, JSON.stringify(alts));
  bad([{ unit: 'm', field: 'cm_na_metr' }], /hlavní jednotka/);
  bad([{ unit: 'cm', field: 'neexistuje' }], /číselné pole/);
  bad([{ unit: 'cm', field: 'typ' }], /číselné pole/);
  bad([{ unit: '=SUM(1)', field: 'cm_na_metr' }], /Neplatná jednotka/);
  bad([{ unit: 'cm', field: 'cm_na_metr' }, { unit: 'cm', field: 'cm_na_metr' }], /dvakrát/);
  assert.match(b.call('categoryAltsSet', { cat: 'nic', alts: [] }).error, /Kategorie/);
  const ok = b.call('categoryAltsSet', { cat: 'snura', alts: [{ unit: 'cm', field: 'cm_na_metr' }] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.categories.find((c) => c.key === 'snura').alts, [{ unit: 'cm', field: 'cm_na_metr' }]);
  assert.equal(b.sheet('Kategorie').table().find((x) => Object.values(x).includes('snura'))['Další jednotky'], 'cm=cm_na_metr');
  const it = b.call('itemCreate', { cat: 'snura', vals: { cm_na_metr: '100', typ: 'bavlna' }, initial: { qty: '250', unit: 'cm', priceTotal: '50', date: '2026-01-01' } });
  assert.equal(it.ok, true, JSON.stringify(it));
  assert.equal(it.item.stav, 2.5);
  assert.deepEqual(it.item.alts, [{ unit: 'cm', field: 'cm_na_metr' }]);
  assert.equal(b.call('receive', { id: it.item.id, qty: '50', unit: 'cm', priceTotal: '5', date: '2026-01-02' }).item.stav, 3);
  assert.equal(b.call('issue', { id: it.item.id, qty: '100', unit: 'cm' }).item.stav, 2);
  const p = b.call('productCreate', { name: 'Taška', hours: '0', lines: [{ item: it.item.id, qty: '50', unit: 'cm' }] });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(b.call('productIssue', { id: p.product.id, pieces: '2' }).items.find((i) => i.id === it.item.id).stav, 1);
  // odebrání jednotky: dál nejde zadávat
  assert.equal(b.call('categoryAltsSet', { cat: 'snura', alts: [] }).ok, true);
  assert.match(b.call('issue', { id: it.item.id, qty: '10', unit: 'cm' }).error, /jednotce m/);
});

test('starý list Kategorie bez sloupce „Další jednotky“: vlna má g a m, setup sloupec doplní', () => {
  const b = fresh();
  const sh = b.sheet('Kategorie');
  const headers = sh.headers();
  assert.equal(headers[5], 'Další jednotky');
  sh.getRange(1, 6).setValue('');
  sh.getRange(2, 6).setValue('');
  const vlna = () => b.call('state').state.categories.find((c) => c.key === 'vlna').alts;
  assert.deepEqual(vlna(), [{ unit: 'g', field: 'hmotnost' }, { unit: 'm', field: 'navin' }]);
  assert.equal(b.call('issue', { id: mkVlna(b, { initial: { qty: 3, price: 10 } }).item.id, qty: 50, unit: 'g' }).ok, true);
  b.setup();
  assert.equal(b.sheet('Kategorie').headers()[5], 'Další jednotky');
  assert.equal(b.sheet('Kategorie').table()[0]['Další jednotky'], 'g=hmotnost;m=navin');
  assert.deepEqual(vlna(), [{ unit: 'g', field: 'hmotnost' }, { unit: 'm', field: 'navin' }]);
});

test('vlna bez dalších jednotek (uživatel je odebral): g a m se nepřijímají ani nevydávají', () => {
  const { b, id } = stocked();
  assert.equal(b.call('categoryAltsSet', { cat: 'vlna', alts: [] }).ok, true);
  assert.match(b.call('issue', { id, qty: '50', unit: 'g' }).error, /nemá jednotku g/);
  assert.match(b.call('receive', { id, qty: '50', unit: 'g', priceTotal: '10' }).error, /nemá jednotku g/);
  assert.equal(b.call('setStock', { id, count: '3,5' }).ok === false, true, 'bez dalších jednotek zase jen celé kusy');
});

// ---------- skutečná spotřeba při výdeji produktu a přehled prodejů ----------

test('výdej produktu se skutečnou spotřebou: odepíše se zadané množství, náklady ze skutečných dávek', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  const r = ctx.b.call('productIssue', { id: p.id, pieces: '1', price: '300', actual: { [ctx.wool.id]: '60,25', [ctx.eyes.id]: '0', [ctx.fill.id]: '80' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const by = {};
  r.items.forEach((i) => { by[i.id] = i; });
  assert.equal(by[ctx.wool.id].stav, 19.5, '60,25 m = 0,5 klubka');
  assert.equal(by[ctx.fill.id].stav, 420);
  assert.equal(by[ctx.hook.id].stav, 2, 'neupravená položka podle složení');
  assert.equal(by[ctx.eyes.id].stav, 20, 'oči se nespotřebovaly');
  const row = ctx.b.sheet('Výdeje produktů').table()[0];
  assert.equal(row['Materiál/ks'], 48);                      // 0,5 × 40 + 80 × 0,1 + 20
  assert.equal(logRows(ctx.b).filter((x) => x['Akce'] === 'výdej produktu').length, 3);
  const detail = JSON.parse(row['Detail']);
  assert.equal(detail.edited, true);
  assert.equal(detail.materialTotal, 48);
  assert.equal(detail.lines.find((l) => l.item === ctx.wool.id).planned, 120.5);
  assert.equal(detail.lines.find((l) => l.item === ctx.wool.id).used, 60.25);
  // vrácení vrátí přesně to, co se odepsalo
  const u = ctx.b.call('productUndo', { id: p.id });
  assert.equal(u.ok, true, JSON.stringify(u));
  const st = ctx.b.call('state').state.items;
  assert.equal(st.find((i) => i.id === ctx.wool.id).stav, 20);
  assert.equal(st.find((i) => i.id === ctx.fill.id).stav, 500);
  assert.equal(st.find((i) => i.id === ctx.eyes.id).stav, 20);
});

test('výdej produktu: neplatná nebo příliš velká skutečná spotřeba se odmítne, nic se nezapíše', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ['-1', 'abc', '1e9'].forEach((v) => assert.match(ctx.b.call('productIssue', { id: p.id, pieces: '1', actual: { [ctx.fill.id]: v } }).error, /Neplatná skutečná spotřeba/, v));
  assert.match(ctx.b.call('productIssue', { id: p.id, pieces: '1', actual: { [ctx.eyes.id]: '2,5' } }).error, /Neplatná skutečná spotřeba/, 'oči jen po kusech');
  const big = ctx.b.call('productIssue', { id: p.id, pieces: '1', actual: { [ctx.fill.id]: '600' } });
  assert.equal(big.ok, false);
  assert.match(big.error, /Na skladě nestačí/);
  assert.equal(ctx.b.sheet('Výdeje produktů').table().length, 0);
  assert.equal(ctx.b.call('state').state.items.find((i) => i.id === ctx.fill.id).stav, 500);
  // neznámá položka ve skutečné spotřebě se ignoruje
  assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: '1', actual: { 'P-9999': '5' } }).ok, true);
});

test('akce sales vrací všechny výdeje s celkovým materiálem a příznakem úplnosti', () => {
  const ctx = setupProducts();
  const p = mkProduct(ctx);
  ctx.b.call('productIssue', { id: p.id, pieces: '2', price: '400' });
  ctx.b.call('productIssue', { id: p.id, pieces: '1' });
  ctx.b.call('productUndo', { id: p.id });
  const r = ctx.b.call('sales', {});
  assert.equal(r.ok, true);
  assert.equal(r.issues.length, 2);
  const [newest, oldest] = r.issues;
  assert.equal(newest.status, 'vráceno');
  assert.equal(oldest.pieces, 2);
  assert.equal(oldest.priceTotal, 800);
  assert.equal(oldest.materialTotal, 152);
  assert.equal(oldest.complete, true);
  assert.ok(!('detail' in oldest));
});

test('výdej produktu s materiálem bez ceny: náklady jsou neúplné a sales to označí', () => {
  const ctx = setupProducts();
  const noPrice = ctx.b.call('itemCreate', { cat: 'oci', vals: { barva: 'modrá', velikost: '12', tvar: 'kulaté' }, initial: { qty: '10', price: '0', date: '2026-01-01' } }).item;
  const sh = ctx.b.sheet('Dávky');
  const row = sh.table().findIndex((x) => x['ID položky'] === noPrice.id) + 2;
  sh.getRange(row, 6).setValue('');
  const p = ctx.b.call('productCreate', { name: 'Test', hours: '0', lines: [{ item: noPrice.id, qty: '2', unit: 'ks' }, { item: ctx.hook.id, qty: '1', unit: 'ks' }] }).product;
  assert.equal(ctx.b.call('productIssue', { id: p.id, pieces: '1', price: '100' }).ok, true);
  const s = ctx.b.call('sales', {}).issues[0];
  assert.equal(s.complete, false);
  assert.equal(s.materialTotal, 20, 'jen oceněná část');
});

// ===================== PDF návody =====================

const pdfData = (bytes) => 'data:application/pdf;base64,' + Buffer.from(bytes).toString('base64');
const PDF_OK = pdfData(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1000, 1)]));

function productWithManuals() {
  const ctx = setupProducts();
  const p = ctx.b.call('productCreate', { name: 'Medvídek', lines: [{ item: ctx.eyes.id, qty: '1' }] }).product;
  return Object.assign(ctx, { p });
}

test('návody: nahrání PDF, sdílení odkazem, list Návody a výpis u produktu', () => {
  const { b, p } = productWithManuals();
  assert.deepEqual(p.manuals, []);
  const r = b.call('manualAdd', { id: p.id, name: 'C:\\Dokumenty\\Návod tělo.pdf', data: PDF_OK });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.product.manuals.length, 1);
  const m = r.product.manuals[0];
  assert.equal(m.name, 'Návod tělo.pdf', 'cesta se z názvu odstraní');
  assert.equal(m.size, 1009);
  const f = b.drive.files[m.file];
  assert.equal(f.type, 'application/pdf');
  assert.deepEqual(f.sharing, ['ANYONE_WITH_LINK', 'VIEW']);
  assert.equal(f.bytes.length, 1009, 'soubor se ukládá beze změny');
  const rows = b.sheet('Návody').table();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['ID produktu'], p.id);
  assert.equal(rows[0]['ID souboru na Disku'], m.file);
  assert.equal(b.call('state').state.products[0].manuals[0].id, m.id);
  const second = b.call('manualAdd', { id: p.id, name: 'Druhý.PDF', data: PDF_OK });
  assert.equal(second.product.manuals.length, 2, 'víc PDF k jednomu produktu');
  assert.notEqual(second.product.manuals[1].id, m.id);
});

test('návody: limit 15 MB s hláškou, jen PDF, prázdný soubor, neplatné PDF', () => {
  const { b, p } = productWithManuals();
  const big = pdfData(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(15 * 1024 * 1024)]));
  const tooBig = b.call('manualAdd', { id: p.id, name: 'velke.pdf', data: big });
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /velikost souboru povoluje stanovený limit 15 MB/);
  const exact = pdfData(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(15 * 1024 * 1024 - 5)]));
  assert.equal(b.call('manualAdd', { id: p.id, name: 'presne.pdf', data: exact }).ok, true, 'přesně 15 MB projde');
  assert.equal(b.call('manualAdd', { id: p.id, name: 'x.pdf', data: 'data:image/png;base64,AAAA' }).ok, false);
  assert.equal(b.call('manualAdd', { id: p.id, name: 'x.pdf', data: 'nesmysl' }).ok, false);
  assert.match(b.call('manualAdd', { id: p.id, name: 'x.pdf', data: pdfData(Buffer.from('není to pdf')) }).error, /není platné PDF/);
  assert.equal(b.call('manualAdd', { id: p.id, name: 'x.pdf', data: pdfData(Buffer.alloc(0)) }).ok, false);
  assert.equal(b.call('manualAdd', { id: 'PR-9999', name: 'x.pdf', data: PDF_OK }).ok, false, 'neexistující produkt');
  assert.equal(b.sheet('Návody').table().length, 1, 'chybné pokusy nic nezapsaly');
  assert.equal(Object.keys(b.drive.files).length, 1);
});

test('návody: max. 10 na produkt, smazání návodu i produktu uklidí Disk a list', () => {
  const { b, p } = productWithManuals();
  let last;
  for (let i = 0; i < 10; i++) last = b.call('manualAdd', { id: p.id, name: 'n' + i + '.pdf', data: PDF_OK });
  assert.equal(last.ok, true);
  assert.match(b.call('manualAdd', { id: p.id, name: 'moc.pdf', data: PDF_OK }).error, /nejvýš 10/);
  const first = last.product.manuals[0];
  const del = b.call('manualDelete', { id: p.id, manual: first.id });
  assert.equal(del.ok, true);
  assert.equal(del.product.manuals.length, 9);
  assert.equal(b.drive.files[first.file].trashed, true);
  assert.equal(b.call('manualDelete', { id: p.id, manual: first.id }).ok, false, 'už neexistuje');
  const other = b.call('productCreate', { name: 'Zajíc', lines: [{ item: b.call('state').state.items[0].id, qty: '1' }] }).product;
  const alien = b.call('manualAdd', { id: other.id, name: 'cizi.pdf', data: PDF_OK }).product.manuals[0];
  assert.equal(b.call('manualDelete', { id: p.id, manual: alien.id }).ok, false, 'návod jiného produktu nejde smazat přes tento produkt');
  const files = b.call('state').state.products.find((x) => x.id === p.id).manuals.map((m) => m.file);
  assert.equal(b.call('productDelete', { id: p.id }).ok, true);
  files.forEach((f) => assert.equal(b.drive.files[f].trashed, true));
  assert.equal(b.sheet('Návody').table().filter((r) => r['ID produktu'] === p.id).length, 0);
  assert.equal(b.sheet('Návody').table().length, 1, 'návod druhého produktu zůstal');
});

test('návody: starší tabulka bez listu Návody se vytvoří sama, bez nutnosti setup', () => {
  const { b, p } = productWithManuals();
  b.ss.sheets = b.ss.sheets.filter((s) => s.name !== 'Návody');
  b.run('resetCaches_()');
  const st = b.call('state');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.deepEqual(st.state.products[0].manuals, []);
  assert.equal(b.call('manualAdd', { id: p.id, name: 'a.pdf', data: PDF_OK }).ok, true);
});

// ===================== umístění (iterace D) =====================

const byLoc = (b, id) => {
  const m = {};
  b.call('state').state.batches.filter((x) => x.item === id).forEach((x) => { m[x.loc] = (m[x.loc] || 0) + x.left; });
  return m;
};
const LOC1 = 'U-0001', LOC2 = 'U-0002';

test('umístění: výchozí seznam, příjem bez rozpisu jde do hlavního místa', () => {
  const b = fresh();
  const st = b.call('state').state;
  assert.deepEqual(st.locations, [{ id: LOC1, name: 'Skříň obývák' }, { id: LOC2, name: 'Skříň ložnice' }]);
  assert.deepEqual(b.sheet('Umístění').table().map((r) => r['Název']), ['Skříň obývák', 'Skříň ložnice']);
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, qty: '5', price: '40' });
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 5 });
  assert.equal(b.sheet('Dávky').headers()[9], 'Umístění');
  assert.match(logRows(b).pop()['Poznámka'], /umístění: Skříň obývák/);
});

test('umístění: příjem rozdělený do více míst, cena se rozpočítá, jeden záznam, vrácení smaže obě dávky', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  const r = b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '3' }, { loc: LOC2, qty: '7' }], price: '10' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 10);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 3, [LOC2]: 7 });
  const rows = b.sheet('Dávky').table();
  assert.deepEqual(rows.map((x) => x['Cena celkem s DPH']), [30, 70]);
  assert.deepEqual(rows.map((x) => x['Cena za jednotku s DPH']), [10, 10]);
  assert.match(logRows(b).filter((x) => x['Akce'] === 'naskladnění')[0]['Poznámka'], /Skříň obývák 3, Skříň ložnice 7/);
  assert.equal(logRows(b).filter((x) => x['Akce'] === 'naskladnění').length, 1, 'jedno naskladnění = jeden záznam');
  const u = b.call('undo', { id: w.id });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.equal(u.item.stav, 0);
  assert.equal(b.sheet('Dávky').table().length, 0);
});

test('umístění: příjem odmítne neplatné, zdvojené a nulové umístění, nic se nezapíše', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  assert.equal(b.call('receive', { id: w.id, qty: '1', loc: 'U-9999' }).ok, false);
  assert.match(b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '1' }, { loc: LOC1, qty: '2' }] }).error, /dvakrát/);
  assert.equal(b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '0' }] }).ok, false);
  assert.equal(b.call('receive', { id: w.id, parts: [{ loc: '', qty: '1' }] }).ok, false, 'do Nezatříděno se přidávat nedá');
  assert.equal(b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '1,5' }] }).ok, false, 'klubka jen celá');
  assert.equal(b.sheet('Dávky').table().length, 0);
  assert.equal(items(b)[0].stav, 0);
});

test('umístění: nová položka s počátečním množstvím rozdělená do míst', () => {
  const b = fresh();
  const r = b.call('itemCreate', { cat: 'vlna', vals: VLNA, initial: { parts: [{ loc: LOC2, qty: '4' }, { loc: LOC1, qty: '6' }], price: '30' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(byLoc(b, r.item.id), { [LOC1]: 6, [LOC2]: 4 });
  const bad = b.call('itemCreate', { cat: 'vlna', vals: Object.assign({}, VLNA, { barva: 'modrá' }), initial: { parts: [{ loc: 'X', qty: '4' }] } });
  assert.equal(bad.ok, false);
  assert.equal(items(b).length, 1, 'nic se nezaložilo');
});

test('umístění: výdej z míst, FIFO uvnitř místa, hlídání zásoby místa', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '2' }], price: '10', date: '2026-01-01' });
  b.call('receive', { id: w.id, parts: [{ loc: LOC2, qty: '5' }], price: '20', date: '2026-01-02' });
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '4' }], price: '30', date: '2026-01-03' });
  const tooMuch = b.call('issue', { id: w.id, parts: [{ loc: LOC2, qty: '6' }] });
  assert.equal(tooMuch.ok, false);
  assert.match(tooMuch.error, /V umístění „Skříň ložnice“ je jen 5/);
  const r = b.call('issue', { id: w.id, parts: [{ loc: LOC1, qty: '3' }, { loc: LOC2, qty: '1' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 3, [LOC2]: 4 });
  const row = logRows(b).pop();
  assert.equal(row['Změna'], -4);
  assert.equal(row['Cena celkem'], 2 * 10 + 1 * 30 + 1 * 20, 'FIFO v místě 1: 2×10 + 1×30, v místě 2: 1×20');
  assert.match(row['Poznámka'], /z: Skříň obývák 3, Skříň ložnice 1/);
  assert.equal(b.call('undo', { id: w.id }).ok, true);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 6, [LOC2]: 5 });
  const dup = b.call('issue', { id: w.id, parts: [{ loc: LOC1, qty: '1' }, { loc: LOC1, qty: '1' }] });
  assert.equal(dup.ok, false);
  assert.equal(b.call('issue', { id: w.id, qty: '1' }).ok, true, 'bez rozpisu (stará fronta) se vezme FIFO přes všechna místa');
});

test('umístění: oprava stavu platí pro jedno místo', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '5' }, { loc: LOC2, qty: '5' }], price: '10' });
  let r = b.call('setStock', { id: w.id, loc: LOC2, count: '8' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.stav, 13);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 5, [LOC2]: 8 });
  r = b.call('setStock', { id: w.id, loc: LOC1, count: '2' });
  assert.equal(r.item.stav, 10);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 2, [LOC2]: 8 });
  assert.equal(b.call('setStock', { id: w.id, loc: 'U-9999', count: '1' }).ok, false);
  assert.equal(b.call('setStock', { id: w.id, loc: '', count: '3' }).ok, false, 'do nezatříděno přidávat nejde');
});

test('umístění: starší zásoba bez umístění je „Nezatříděno“ a jde přesunout', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, qty: '6', price: '10' });
  b.run("sheet_(SH.BATCHES).getRange(2, 10).setValue('')");
  assert.deepEqual(byLoc(b, w.id), { '': 6 });
  assert.equal(b.call('issue', { id: w.id, parts: [{ loc: '', qty: '1' }] }).ok, true, 'z nezatříděno se vydávat smí');
  const m = b.call('move', { id: w.id, from: '', to: LOC2, qty: '2' });
  assert.equal(m.ok, true, JSON.stringify(m));
  assert.deepEqual(byLoc(b, w.id), { '': 3, [LOC2]: 2 });
  assert.equal(m.item.stav, 5, 'přesun nemění celkový stav');
  assert.equal(b.call('move', { id: w.id, from: '', to: '', qty: '1' }).ok, false);
  assert.equal(b.call('move', { id: w.id, from: '', to: LOC2, qty: '9' }).ok, false);
});

test('umístění: přesun zachová cenu a datum dávky, celé dávky jen změní místo', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '4' }], price: '10', date: '2026-01-01' });
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '3' }], price: '20', date: '2026-01-02' });
  const m = b.call('move', { id: w.id, from: LOC1, to: LOC2, qty: '5' });
  assert.equal(m.ok, true, JSON.stringify(m));
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 2, [LOC2]: 5 });
  const rows = b.sheet('Dávky').table();
  assert.equal(rows.length, 3, 'první dávka se přesunula celá, druhá se rozdělila');
  const moved = rows.filter((x) => x['Umístění'] === LOC2).sort((a, c) => a['Datum'].localeCompare(c['Datum']));
  assert.deepEqual(moved.map((x) => [x['Datum'], x['Cena za jednotku s DPH'], x['Množství zbývá']]), [['2026-01-01', 10, 4], ['2026-01-02', 20, 1]]);
  assert.equal(moved[1]['Cena celkem s DPH'], 20);
  const hist = b.call('history', { id: w.id }).rows[0];
  assert.equal(hist.action, 'přesun');
  assert.match(hist.note, /Skříň obývák → Skříň ložnice: 5/);
  assert.equal(items(b)[0].stav, 7);
});

test('umístění: správa seznamu – přidání, přejmenování, pořadí (hlavní = první), mazání jen prázdných', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  assert.equal(b.call('locationAdd', { name: 'skříň OBÝVÁK' }).ok, false, 'duplicita bez ohledu na velikost písmen');
  assert.equal(b.call('locationAdd', { name: '  ' }).ok, false);
  assert.equal(b.call('locationAdd', { name: 'Nezatříděno' }).ok, false);
  assert.equal(b.call('locationAdd', { name: 'x'.repeat(41) }).ok, false);
  const a = b.call('locationAdd', { name: 'Komora' });
  assert.equal(a.ok, true);
  assert.equal(a.locations[2].name, 'Komora');
  assert.equal(b.call('locationRename', { id: LOC2, name: 'Skříň v ložnici' }).locations[1].name, 'Skříň v ložnici');
  assert.equal(b.call('locationRename', { id: LOC2, name: 'Komora' }).ok, false);
  assert.equal(b.call('locationRename', { id: LOC1, name: 'Skříň obývák' }).ok, true, 'vlastní název se může zopakovat');
  const mv = b.call('locationMove', { id: LOC2, dir: 'up' });
  assert.deepEqual(mv.locations.map((x) => x.id), [LOC2, LOC1, 'U-0003']);
  b.call('receive', { id: w.id, qty: '1', price: '10' });
  assert.deepEqual(byLoc(b, w.id), { [LOC2]: 1 }, 'hlavní místo je teď první v seznamu');
  const del = b.call('locationDelete', { id: LOC2 });
  assert.equal(del.ok, false);
  assert.match(del.error, /je zásoba/);
  assert.equal(b.call('move', { id: w.id, from: LOC2, to: LOC1, qty: '1' }).ok, true);
  assert.equal(b.call('locationDelete', { id: LOC2 }).ok, true);
  assert.equal(b.call('locationDelete', { id: 'U-9999' }).ok, false);
  assert.equal(b.call('locationDelete', { id: 'U-0003' }).ok, true);
  assert.match(b.call('locationDelete', { id: LOC1 }).error, /je zásoba|aspoň jedno/);
});

test('umístění: poslední umístění nejde smazat', () => {
  const b = fresh();
  assert.equal(b.call('locationDelete', { id: LOC2 }).ok, true);
  const r = b.call('locationDelete', { id: LOC1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /aspoň jedno/);
});

test('umístění: ručně smazaný řádek umístění ve Sheetu převede zásobu do Nezatříděno', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '2' }, { loc: LOC2, qty: '3' }], price: '10' });
  b.run("sheet_(SH.LOCATIONS).deleteRow(3)");
  const st = b.call('state').state;
  assert.deepEqual(st.locations.map((x) => x.id), [LOC1]);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 2, '': 3 });
  assert.equal(b.call('issue', { id: w.id, parts: [{ loc: '', qty: '3' }] }).ok, true);
});

test('umístění: výdej produktu podle rozpisu materiálu po místech, vše nebo nic', () => {
  const ctx = setupProducts();
  const { b } = ctx;
  b.call('move', { id: ctx.eyes.id, from: LOC1, to: LOC2, qty: '8' });
  const p = mkProduct(ctx);
  const q = (item, parts) => parts.map(([loc, qq]) => ({ loc, q: qq }));
  const full = (over) => Object.assign({
    [ctx.wool.id]: q(0, [[LOC1, 1]]), [ctx.eyes.id]: q(0, [[LOC1, 2]]), [ctx.fill.id]: q(0, [[LOC1, 100]]), [ctx.hook.id]: q(0, [[LOC1, 1]])
  }, over || {});
  const stav = () => items(b).reduce((m, i) => Object.assign(m, { [i.id]: i.stav }), {});
  const before = stav();
  // oči: v místě 1 je 12, v místě 2 je 8; požadováno 2 → mizí z místa 2
  const missing = b.call('productIssue', { id: p.id, pieces: '1', alloc: { [ctx.wool.id]: q(0, [[LOC1, 1]]) } });
  assert.equal(missing.ok, false, 'chybí rozpis ostatních materiálů');
  const bad = b.call('productIssue', { id: p.id, pieces: '1', alloc: full({ [ctx.eyes.id]: q(0, [[LOC2, 5]]) }) });
  assert.equal(bad.ok, false, 'součet rozpisu nesedí s potřebou');
  const none = b.call('productIssue', { id: p.id, pieces: '1', alloc: full({ [ctx.hook.id]: q(0, [[LOC2, 1]]) }) });
  assert.equal(none.ok, false);
  assert.match(none.error, /V umístění „Skříň ložnice“ je jen 0/);
  assert.deepEqual(stav(), before, 'po chybě se nic neodečetlo');
  assert.equal(b.sheet('Výdeje produktů').table().length, 0);
  const ok = b.call('productIssue', { id: p.id, pieces: '1', alloc: full({ [ctx.eyes.id]: q(0, [[LOC2, 2]]) }) });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(byLoc(b, ctx.eyes.id), { [LOC1]: 12, [LOC2]: 6 });
  assert.equal(stav()[ctx.eyes.id], 18);
  const withSplit = b.call('productIssue', { id: p.id, pieces: '1', alloc: full({ [ctx.eyes.id]: q(0, [[LOC2, 1], [LOC1, 1]]) }) });
  assert.equal(withSplit.ok, true, JSON.stringify(withSplit));
  assert.deepEqual(byLoc(b, ctx.eyes.id), { [LOC1]: 11, [LOC2]: 5 });
  assert.equal(b.call('productUndo', { id: p.id }).ok, true);
  assert.deepEqual(byLoc(b, ctx.eyes.id), { [LOC1]: 12, [LOC2]: 5 + 1 });
});

test('přesun: vrácení zpět – rozdělená i celá dávka, cena a datum zůstanou', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '4' }], price: '10', date: '2026-01-01' });
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '3' }], price: '20', date: '2026-01-02' });
  const before = JSON.stringify(b.sheet('Dávky').table());
  assert.equal(b.call('move', { id: w.id, from: LOC1, to: LOC2, qty: '5' }).ok, true);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 2, [LOC2]: 5 });
  const u = b.call('undo', { id: w.id });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 7 });
  assert.equal(JSON.stringify(b.sheet('Dávky').table()), before, 'dávky jsou přesně jako před přesunem');
  assert.equal(items(b)[0].stav, 7);
  const hist = b.call('history', { id: w.id }).rows;
  assert.ok(hist.some((x) => x.action === 'přesun (vráceno)'));
  assert.equal(b.call('undo', { id: w.id }).ok, true, 'další vrácení vrací naskladnění před přesunem');
});

test('přesun: vrácení nejde, když se přesunutá zásoba mezitím použila', () => {
  const b = fresh();
  const w = mkVlna(b).item;
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '4' }], price: '10' });
  b.call('move', { id: w.id, from: LOC1, to: LOC2, qty: '2' });
  b.run("sheet_(SH.BATCHES).getRange(3, 5).setValue(1)"); // simulace použití přesunuté dávky
  const u = b.call('undo', { id: w.id });
  assert.equal(u.ok, false);
  assert.match(u.error, /použita|neexistuje/);
});

test('přesun: množství jde zadat v gramech', () => {
  const b = fresh();
  const w = mkVlna(b).item; // 50 g / klubko
  b.call('receive', { id: w.id, parts: [{ loc: LOC1, qty: '3' }], price: '10' });
  const m = b.call('move', { id: w.id, from: LOC1, to: LOC2, qty: '20', unit: 'g' });
  assert.equal(m.ok, true, JSON.stringify(m));
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 2.6, [LOC2]: 0.4 });
  assert.equal(items(b)[0].stav, 3);
  assert.equal(b.call('undo', { id: w.id }).ok, true);
  assert.deepEqual(byLoc(b, w.id), { [LOC1]: 3 });
});

test('produkt bez materiálu: jde založit víc a přidat návod, ale nevyskladňuje se', () => {
  const ctx = setupProducts();
  const a = ctx.b.call('productCreate', { name: 'Jen návod A', lines: [] });
  const b2 = ctx.b.call('productCreate', { name: 'Jen návod B' });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(b2.ok, true, JSON.stringify(b2), 'druhý produkt bez materiálu nesmí být duplicita');
  assert.deepEqual(a.product.lines, []);
  const m = ctx.b.call('manualAdd', { id: a.product.id, name: 'navod.pdf', data: PDF_OK });
  assert.equal(m.ok, true, JSON.stringify(m));
  const r = ctx.b.call('productIssue', { id: a.product.id, pieces: '2', price: '300' });
  assert.equal(r.ok, false);
  assert.match(r.error, /nevyskladňuje/);
  const upd = ctx.b.call('productUpdate', { id: a.product.id, name: 'Jen návod A', lines: [{ item: ctx.eyes.id, qty: '1' }] });
  assert.equal(upd.ok, true, JSON.stringify(upd));
  assert.equal(ctx.b.call('productIssue', { id: a.product.id, pieces: '1' }).ok, true, 'po přidání materiálu už jde vyskladnit');
});

test('smazání pole: použité a poslední se odmítne, nepoužité zmizí z Pole', () => {
  const b = fresh();
  mkVlna(b);
  b.call('fieldNew', { cat: 'vlna', name: 'Složení', type: 'text' });
  assert.match(b.call('fieldDelete', { cat: 'vlna', key: 'neni' }).error, /neexistuje/);
  assert.match(b.call('fieldDelete', { cat: 'vlna', key: 'barva' }).error, /se používá u položek \(1\)/);
  const before = b.call('state').state.fields.length;
  const r = b.call('fieldDelete', { cat: 'vlna', key: 'slozeni' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.fields.length, before - 1);
  assert.ok(!r.fields.some((f) => f.cat === 'vlna' && f.key === 'slozeni'));
});

test('odebrání použité hodnoty ze seznamu se odmítne a vypíše, kde se používá', () => {
  const b = fresh();
  b.call('listAdd', { list: 'barva_vlna', value: 'bílá' });
  mkVlna(b);
  const r = b.call('listRemove', { list: 'barva_vlna', value: 'bílá' });
  assert.match(r.error || '', /se používá u položek \(1\)/);
  assert.ok(b.call('state').state.lists.barva_vlna.includes('bílá'));
});
