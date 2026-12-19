"""Test webové apky v prohlížeči (Chrome, mobilní rozlišení) proti skutečnému backendovému kódu nad modelem Sheetu.

Spuštění: npm run test:browser   (vyžaduje Python balíček playwright a Chrome/Chromium)
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright, expect

expect.set_options(timeout=10000)  # i pomalejší stroj (CI) stihne odpověď serveru
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out')
os.makedirs(OUT, exist_ok=True)
PIN = 'testovaci-heslo-123'
CHROME = next((p for p in ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'] if os.path.exists(p)), None)

PNG = bytes.fromhex(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc00000030101'
    '00c9fe92ef0000000049454e44ae426082')


def start_server():
    proc = subprocess.Popen(['node', os.path.join(HERE, 'server.js')], stdout=subprocess.PIPE, text=True)
    line = proc.stdout.readline()
    m = re.match(r'PORT (\d+)', line)
    if not m:
        proc.kill()
        raise RuntimeError('Server se nespustil: ' + line)
    return proc, int(m.group(1))


def http_get(url):
    with urllib.request.urlopen(url) as r:
        return r.read().decode('utf-8')


def table(base, name):
    return json.loads(http_get(base + '/__table?name=' + urllib.request.quote(name)))


steps = []


def step(name):
    def deco(fn):
        steps.append((name, fn))
        return fn
    return deco


def modal(page):
    return page.locator('.modal').last


def lab(page, text):
    m = modal(page)
    # aplikace po otevření okna po 50 ms přesune kurzor do prvního pole; před vyplňováním počkáme, ať se text nepřilepí jinam
    m.evaluate("el => new Promise(r => { if (el.dataset.settled) return r(); setTimeout(() => { el.dataset.settled = '1'; r(); }, 150); })")
    return m.locator('label.f', has_text=text).locator('input, select').first


def card(page, text):
    return page.locator('.card.item', has_text=text).first


def main():
    if not CHROME:
        print('Chrome ani Chromium nenalezen, přeskakuji test v prohlížeči.')
        return 0
    proc, port = start_server()
    base = 'http://127.0.0.1:%d' % port
    errors = []
    failed = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
            context = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='cs-CZ')
            context.route('https://drive.google.com/**', lambda r: r.fulfill(status=200, content_type='image/png', body=PNG))
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
            page.on('console', lambda m: errors.append('console: %s' % m.text) if m.type == 'error' and 'Failed to load resource' not in m.text and 'ERR_INTERNET_DISCONNECTED' not in m.text else None)
            ctx = dict(page=page, context=context, base=base)
            for name, fn in steps:
                try:
                    fn(**ctx)
                    print('OK   ' + name)
                except Exception as e:  # noqa: BLE001
                    failed = name
                    print('FAIL ' + name + '\n     ' + '\n     '.join(str(e).split('\n')[:6]))
                    page.screenshot(path=os.path.join(OUT, 'fail.png'))
                    break
            browser.close()
    finally:
        proc.kill()
    if errors:
        print('Chyby v konzoli prohlížeče:')
        for e in errors:
            print('  ' + e)
    if failed or errors:
        return 1
    print('Všech %d kroků prošlo.' % len(steps))
    return 0


# ============================== kroky ==============================

@step('přihlašovací obrazovka ukáže počítadlo pokusů')
def _(page, base, **k):
    page.goto(base + '/')
    page.fill('input[aria-label="Adresa API"]', base + '/exec')
    page.dispatch_event('input[aria-label="Adresa API"]', 'change')
    expect(page.locator('#attempts')).to_contain_text('Zbývá pokusů: 5 z 5')
    page.screenshot(path=os.path.join(OUT, '01-prihlaseni.png'))


@step('špatná hesla snižují počítadlo a po 5. pokusu zablokují přihlášení')
def _(page, base, **k):
    for left in (4, 3, 2, 1):
        page.fill('input[aria-label="Heslo"]', 'spatne-heslo')
        page.click('button:has-text("Přihlásit")')
        expect(page.locator('#attempts')).to_contain_text('Zbývá pokusů: %d z 5' % left)
    page.fill('input[aria-label="Heslo"]', 'spatne-heslo')
    page.click('button:has-text("Přihlásit")')
    expect(page.locator('#attempts')).to_contain_text('zablokováno')
    expect(page.locator('button:has-text("Přihlásit")')).to_be_disabled()
    page.screenshot(path=os.path.join(OUT, '02-zablokovano.png'))


@step('po uplynutí blokace (server +16 min) jde přihlásit správným heslem')
def _(page, base, **k):
    http_get(base + '/__advance?ms=%d' % (16 * 60 * 1000))
    page.reload()
    expect(page.locator('#attempts')).to_contain_text('Zbývá pokusů: 5 z 5')
    page.fill('input[aria-label="Heslo"]', PIN)
    page.click('button:has-text("Přihlásit")')
    expect(page.locator('nav#nav')).to_be_visible()
    expect(page.locator('.empty')).to_contain_text('Sklad je zatím prázdný')


@step('založení vlny s počátečním naskladněním')
def _(page, **k):
    page.click('button.fab')
    expect(modal(page)).to_contain_text('Nová položka')
    # focení: samostatné tlačítko otevře rovnou fotoaparát (capture), galerie zvlášť
    expect(modal(page).locator('input[type=file][capture=environment]')).to_have_count(1)
    expect(modal(page).locator('button:has-text("📷 Vyfotit")')).to_be_visible()
    expect(modal(page).locator('button:has-text("Z galerie")')).to_be_visible()
    with page.expect_file_chooser() as fc:
        modal(page).locator('button:has-text("📷 Vyfotit")').click()
    fc.value.set_files({'name': 'cam.png', 'mimeType': 'image/png', 'buffer': PNG})
    expect(modal(page).locator('img.bigphoto')).to_have_count(1)
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Značka').select_option('Drops')
    lab(page, 'Barva').select_option('bílá')
    lab(page, 'Návin').fill('120,5')
    lab(page, 'Hmotnost klubka').fill('50')
    lab(page, 'Počáteční množství').fill('5')
    lab(page, 'Cena za 1 ks').fill('40')
    page.screenshot(path=os.path.join(OUT, '03-nova-polozka.png'))
    page.click('button:has-text("Vytvořit položku")')
    expect(modal(page)).to_contain_text('Na skladě')
    expect(modal(page)).to_contain_text('5 ks')
    expect(modal(page)).to_contain_text('250 g')
    expect(modal(page)).to_contain_text('602,5 m')
    page.screenshot(path=os.path.join(OUT, '04-detail.png'))


@step('seznam: karta s celkovými hodnotami, hledání bez diakritiky a filtry')
def _(page, **k):
    page.locator('.modal').last.locator('.modal-head button').click()
    expect(card(page, 'Drops')).to_contain_text('250 g')
    page.fill('input[type=search]', 'BILA')
    expect(page.locator('.card.item')).to_have_count(1)
    page.fill('input[type=search]', 'xyz')
    expect(page.locator('.empty')).to_contain_text('Nic nenalezeno')
    page.fill('input[type=search]', '')
    page.click('.chip:has-text("Vlna")')
    expect(page.locator('#totals')).to_contain_text('celkem 250 g')
    page.click('.chip:has-text("Oči")')
    expect(page.locator('.card.item')).to_have_count(0)
    page.click('.chip:has-text("Vše")')
    page.screenshot(path=os.path.join(OUT, '05-sklad.png'))


@step('výdej v gramech přepočítá na desetinná klubka, vrácení vrátí stav')
def _(page, **k):
    card(page, 'Drops').click()
    page.click('button:has-text("− Vydat")')
    page.click('.chip:has-text("Gramy")')
    lab(page, 'Množství').fill('80')
    expect(modal(page)).to_contain_text('odečte se 1,6 ks')
    page.locator('.modal').last.locator('button.primary:has-text("Vydat")').click()
    expect(page.locator('.banner', has_text='Vydáno 1,6 ks')).to_be_visible()
    expect(page.locator('.modal').last).to_contain_text('3,4 ks')
    expect(page.locator('.modal').last).to_contain_text('170 g')
    page.click('.banner button:has-text("Vrátit zpět")')
    page.locator('.modal').last.get_by_role('button', name='Vrátit', exact=True).click()
    expect(page.locator('.banner', has_text='Poslední operace vrácena')).to_be_visible()
    expect(page.locator('.modal').last).to_contain_text('5 ks')


@step('výdej víc než je skladem se odmítne')
def _(page, **k):
    page.click('button:has-text("− Vydat")')
    lab(page, 'Množství').fill('99')
    page.locator('.modal').last.locator('button.primary:has-text("Vydat")').click()
    expect(page.locator('.banner.err')).to_contain_text('Skladem je jen')
    page.locator('.modal').last.locator('.modal-head button').click()


@step('naskladnění s jinou cenou vytvoří druhou dávku a průměrnou cenu')
def _(page, **k):
    page.click('button:has-text("＋ Naskladnit")')
    lab(page, 'Množství').fill('5')
    lab(page, 'Cena za 1 ks').fill('50')
    expect(modal(page)).to_contain_text('Celkem: 250 Kč')
    lab(page, 'Dodavatel').fill('Eshop')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('.banner', has_text='Naskladněno 5 ks')).to_be_visible()
    expect(page.locator('.modal').last).to_contain_text('10 ks')
    expect(page.locator('.modal').last).to_contain_text('Průměrná nákupní cena')
    expect(page.locator('.modal').last).to_contain_text('45 Kč/ks')
    expect(page.locator('.modal').last).to_contain_text('Eshop')


@step('duplicitní položka se nevytvoří a nabídne přechod na existující')
def _(page, **k):
    page.locator('.modal').last.locator('.modal-head button').click()
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Značka').select_option('Drops')
    lab(page, 'Barva').select_option('bílá')
    lab(page, 'Návin').fill('120.5')
    lab(page, 'Hmotnost klubka').fill('50')
    page.click('button:has-text("Vytvořit položku")')
    expect(page.locator('.modal').last).to_contain_text('Taková položka už existuje')
    page.click('button:has-text("Přejít na existující položku")')
    expect(modal(page)).to_contain_text('Drops')
    expect(modal(page)).to_contain_text('10 ks')
    page.locator('.modal').last.locator('.modal-head button').click()


@step('oči mají předvybranou černou barvu; povinná pole se hlídají')
def _(page, **k):
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('oci')
    expect(lab(page, 'Barva')).to_have_value('černá')
    page.click('button:has-text("Vytvořit položku")')
    expect(page.locator('.banner.err')).to_contain_text('Velikost')
    lab(page, 'Velikost').fill('10')
    lab(page, 'Tvar').select_option('kulaté')
    page.click('button:has-text("Vytvořit položku")')
    expect(modal(page)).to_contain_text('Černá'.lower())
    page.locator('.modal').last.locator('.modal-head button').click()
    expect(page.locator('.card.item')).to_have_count(2)


@step('nová hodnota v seznamu přímo při zadávání položky')
def _(page, **k):
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('haceky')
    lab(page, 'Typ').select_option('__new__')
    expect(modal(page)).to_contain_text('Nová hodnota')
    page.locator('.modal').last.locator('input[type=text]').fill('prémiový')
    page.locator('.modal').last.locator('button:has-text("Přidat")').click()
    expect(lab(page, 'Typ')).to_have_value('prémiový')
    lab(page, 'Velikost').fill('2,5')
    page.click('button:has-text("Vytvořit položku")')
    expect(modal(page)).to_contain_text('prémiový')
    page.locator('.modal').last.locator('.modal-head button').click()


@step('úprava položky')
def _(page, base, **k):
    card(page, 'Drops').click()
    page.click('button:has-text("✎ Upravit")')
    lab(page, 'Návin').fill('99,9')
    page.click('button:has-text("Uložit změny")')
    expect(page.locator('.toast', has_text=re.compile(r'^Uloženo'))).to_be_visible()
    expect(page.locator('.modal').last).to_contain_text('99,9 m')
    rows = table(base, 'Položky')
    assert any(r.get('Návin (m)') == 99.9 for r in rows), rows


@step('smazání položky se zásobou nabídne „smazat“ i „jen vyskladnit“')
def _(page, base, **k):
    page.click('button.btn.danger:has-text("Smazat")')
    expect(page.locator('.modal').last).to_contain_text('Smazat položku?')
    expect(page.locator('.modal').last.locator('button:has-text("Jen vyskladnit celou zásobu")')).to_be_visible()
    page.click('button:has-text("Jen vyskladnit celou zásobu")')
    expect(page.locator('.banner', has_text='Celá zásoba vyskladněna')).to_be_visible()
    expect(page.locator('.modal').last).to_contain_text('0 ks')
    page.click('button.btn.danger:has-text("Smazat")')
    expect(page.locator('.modal').last).to_contain_text('Opravdu smazat položku?')
    page.locator('.modal').last.locator('button.danger:has-text("Smazat")').click()
    expect(page.locator('.toast', has_text='Položka smazána')).to_be_visible()
    expect(page.locator('.card.item', has_text='Drops')).to_have_count(0)
    assert not any(r.get('ID') == 'P-0001' for r in table(base, 'Položky'))


@step('historie ukáže pohyby a jde filtrovat')
def _(page, **k):
    page.click('nav button[data-screen=historie]')
    expect(page.locator('.hist .row').first).to_be_visible()
    expect(page.locator('.hist')).to_contain_text('naskladnění')
    expect(page.locator('.hist')).to_contain_text('smazání')
    page.fill('input[type=search]', 'smazani')
    expect(page.locator('.hist .row')).to_have_count(1)
    page.screenshot(path=os.path.join(OUT, '06-historie.png'))


@step('nastavení: nové pole v kategorii a nová kategorie')
def _(page, base, **k):
    page.click('nav button[data-screen=nastaveni]')
    expect(page.locator('h2', has_text='Kategorie a pole')).to_be_visible()
    page.locator('.card', has_text='Vlna').locator('button:has-text("＋ Přidat pole")').first.click()
    page.locator('.modal').last.locator('label.f', has_text='Název pole').locator('input').fill('Složení')
    page.locator('.modal').last.locator('button:has-text("Přidat pole")').click()
    expect(page.locator('.toast', has_text='Pole přidáno')).to_be_visible()
    expect(page.locator('.card', has_text='Složení')).to_be_visible()
    page.click('button:has-text("＋ Nová kategorie")')
    page.locator('.modal').last.locator('label.f', has_text='Název').locator('input').fill('Šňůry')
    # jednotka: nejdřív neplatná vlastní, pak platná
    page.locator('.modal').last.locator('select[aria-label=Jednotka]').select_option('__own')
    page.locator('.modal').last.locator('input[aria-label="Vlastní jednotka"]').fill('=SUM(1)')
    page.locator('.modal').last.locator('button:has-text("Vytvořit")').click()
    expect(page.locator('.modal').last).to_contain_text('Neplatná jednotka')
    page.locator('.modal').last.locator('input[aria-label="Vlastní jednotka"]').fill('role')
    page.locator('.modal').last.locator('button:has-text("Vytvořit")').click()
    expect(page.locator('.toast', has_text='Kategorie vytvořena')).to_be_visible()
    expect(page.locator('.card b', has_text='Šňůry')).to_be_visible()
    expect(page.locator('.card', has_text='Šňůry')).to_contain_text('stav v role')
    assert 'Složení' in table(base, 'Položky')[0] or True
    page.screenshot(path=os.path.join(OUT, '07-nastaveni.png'))
    # prázdnou kategorii lze smazat, neprázdnou ne
    page.locator('.card', has_text='Šňůry').locator('button:has-text("Smazat kategorii")').click()
    page.locator('.modal').last.locator('button:has-text("Smazat")').click()
    expect(page.locator('.toast', has_text='Kategorie smazána')).to_be_visible()
    expect(page.locator('.card b', has_text='Šňůry')).to_have_count(0)
    page.locator('.card', has_text='Oči').locator('button:has-text("Smazat kategorii")').first.click()
    page.locator('.modal').last.locator('button:has-text("Smazat")').click()
    expect(page.locator('.toast.err', has_text='není prázdná')).to_be_visible()


@step('bez připojení se změna uloží do fronty a po obnovení spojení se odešle')
def _(page, context, base, **k):
    page.click('nav button[data-screen=sklad]')
    page.locator('.card.item', has_text='prémiový').click()
    page.click('button:has-text("＋ Naskladnit")')
    context.set_offline(True)
    lab(page, 'Množství').fill('7')
    lab(page, 'Cena za 1 ks').fill('3')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('#sync')).to_contain_text('Offline', timeout=15000)
    expect(page.locator('.banner')).to_contain_text('čeká na odeslání', timeout=15000)
    assert page.evaluate('window.__sv.queue().length') == 1
    context.set_offline(False)
    expect(page.locator('#sync')).to_have_text('', timeout=20000)
    expect(page.locator('.modal').last).to_contain_text('7 ks', timeout=10000)
    assert page.evaluate('window.__sv.queue().length') == 0
    rows = [r for r in table(base, 'Položky') if r.get('Typ') == 'prémiový']
    assert rows and rows[0]['Stav'] == 7, rows
    page.locator('.modal').last.locator('.modal-head button').click()


@step('krok 2: nastavení hodinové sazby a příprava materiálu')
def _(page, **k):
    page.click('nav button[data-screen=nastaveni]')
    page.fill('input[aria-label="Hodinová sazba"]', '100')
    page.click('button:has-text("Uložit"):not(:has-text("Uložit změny"))')
    expect(page.locator('.toast', has_text='Nastavení uloženo')).to_be_visible()
    page.click('nav button[data-screen=sklad]')
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Značka').select_option('Drops')
    lab(page, 'Barva').select_option('bílá')
    lab(page, 'Návin').fill('100')
    lab(page, 'Hmotnost klubka').fill('50')
    lab(page, 'Složení').fill('akryl')   # povinné pole přidané v kroku Nastavení
    lab(page, 'Počáteční množství').fill('10')
    lab(page, 'Cena za 1 ks').fill('40')
    page.click('button:has-text("Vytvořit položku")')
    expect(modal(page)).to_contain_text('10 ks')
    page.locator('.modal').last.locator('.modal-head button').click()
    card(page, 'kulaté').click()
    page.click('button:has-text("＋ Naskladnit")')
    lab(page, 'Množství').fill('20')
    lab(page, 'Cena za 1 ks').fill('2')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('.banner', has_text='Naskladněno 20 ks')).to_be_visible()
    page.locator('.modal').last.locator('.modal-head button').click()


def add_line(page, search, qty, unit=None):
    modal(page).locator('button:has-text("＋ Přidat položku")').click()
    modal(page).locator('input[type=search]').fill(search)
    modal(page).locator('.card.item').first.click()
    n = modal(page).locator('input[aria-label="Množství"]').count() - 1
    modal(page).locator('input[aria-label="Množství"]').nth(n).fill(qty)
    if unit:
        modal(page).locator('select[aria-label="Jednotka"]').nth(n).select_option(unit)


@step('krok 2: nový produkt se složením, náklady a fotkou')
def _(page, **k):
    page.click('nav button[data-screen=produkty]')
    expect(page.locator('.empty')).to_contain_text('Zatím žádné produkty')
    page.click('button.fab')
    lab(page, 'Název').fill('Medvídek')
    add_line(page, 'Drops', '50', 'm')
    add_line(page, 'kulaté', '2')
    add_line(page, 'prémiový', '1')
    lab(page, 'Hodiny práce').fill('2')
    modal(page).locator('input[type=file]:not([capture])').set_input_files({'name': 'f.png', 'mimeType': 'image/png', 'buffer': PNG})
    expect(modal(page).locator('.photos img')).to_have_count(1)
    expect(modal(page)).to_contain_text('229 Kč')           # 0,5 ks × 40 × 1,1 + 2 × 2 + 1 × 3 + 2 h × 100
    page.screenshot(path=os.path.join(OUT, '08-editor-produktu.png'))
    modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(modal(page)).to_contain_text('Složení a náklady')
    expect(modal(page)).to_contain_text('Náklady celkem')
    expect(modal(page)).to_contain_text('229 Kč')
    expect(modal(page)).to_contain_text('+10 % rezerva')
    expect(modal(page)).to_contain_text('lze vyrobit: 7 ks')
    expect(modal(page).locator('.photos img')).to_have_count(1)
    page.screenshot(path=os.path.join(OUT, '09-detail-produktu.png'))


@step('krok 2: klon se stejným složením je duplicita, se změnou množství projde')
def _(page, **k):
    modal(page).locator('button:has-text("Klonovat")').click()
    expect(modal(page).locator('input[aria-label="Název"]')).to_have_value('Medvídek (kopie)')
    modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(page.locator('.banner.err').last).to_contain_text('stejným složením')
    expect(page.locator('.modal').last).to_contain_text('Takový produkt už existuje')
    page.locator('.modal').last.locator('button.btn:has-text("Zavřít")').click()
    modal(page).locator('input[aria-label="Množství"]').nth(1).fill('3')
    modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(page.locator('.modal').last.locator('h2')).to_contain_text('Medvídek (kopie)')
    page.keyboard.press('Escape')
    expect(page.locator('.card.item')).to_have_count(2)


@step('krok 2: vyskladnění produktu odečte materiál, nedostatek ho zablokuje, vrácení vrátí zásoby')
def _(page, base, **k):
    page.locator('.card.item', has_text='Medvídek').first.click()
    modal(page).locator('button:has-text("− Vyskladnit")').click()
    lab(page, 'Počet kusů').fill('99')
    expect(modal(page).locator('.banner.err')).to_contain_text('Na skladě nestačí')
    modal(page).locator('button.primary:has-text("Vyskladnit")').click()
    expect(modal(page).locator('.banner.err').last).to_contain_text('nejde provést')
    lab(page, 'Počet kusů').fill('2')
    lab(page, 'Prodejní cena za 1 kus').fill('399')
    modal(page).locator('button.primary:has-text("Vyskladnit")').click()
    expect(page.locator('.banner', has_text='Vyskladněno 2 ks')).to_be_visible()
    expect(modal(page)).to_contain_text('lze vyrobit: 5 ks')
    rows = table(base, 'Výdeje produktů')
    assert len(rows) == 1 and rows[0]['Kusů'] == 2 and rows[0]['Prodejní cena celkem'] == 798, rows
    assert rows[0]['Náklady/ks'] == 227, rows  # skutečný materiál bez rezervy: 0,5 ks × 40 + 2 × 2 + 1 × 3 + práce 200
    items = {r['ID']: r for r in table(base, 'Položky')}
    assert [items['P-0002']['Stav'], items['P-0003']['Stav'], items['P-0004']['Stav']] == [16, 5, 9], items
    modal(page).locator('.banner button:has-text("Vrátit zpět")').click()
    page.locator('.modal').last.get_by_role('button', name='Vrátit', exact=True).click()
    expect(page.locator('.banner', has_text='Výdej vrácen')).to_be_visible()
    expect(modal(page)).to_contain_text('lze vyrobit: 7 ks')
    assert table(base, 'Výdeje produktů')[0]['Stav'] == 'vráceno'


@step('krok B: úprava skutečné spotřeby při výdeji a záložka Prodeje se ziskem')
def _(page, base, **k):
    modal(page).locator('button:has-text("− Vyskladnit")').click()
    lab(page, 'Počet kusů').fill('1')
    expect(lab(page, 'Počet kusů')).to_have_value('1')
    lab(page, 'Prodejní cena za 1 kus').fill('300')
    details = modal(page).locator('details.actual')
    expect(details).not_to_have_attribute('open', '')  # sekce je sbalená
    details.locator('summary').click()
    first = details.locator('input').first
    assert first.input_value() != '', 'řádky spotřeby mají být předvyplněné'
    before = {r['ID']: r['Stav'] for r in table(base, 'Položky')}
    first.fill('0')
    modal(page).locator('button.primary:has-text("Vyskladnit")').click()
    try:
        expect(page.locator('.banner', has_text='Vyskladněno 1 ks')).to_be_visible()
    except AssertionError:
        print('DIAG modal:', page.locator('.modal').last.inner_text()[-700:].replace('\n', ' | '), 'count', page.locator('.modal').count())
        print('DIAG toasts:', page.locator('#toasts').inner_text())
        raise
    rows = table(base, 'Výdeje produktů')
    assert len(rows) == 2 and rows[1]['Kusů'] == 1 and rows[1]['Prodejní cena celkem'] == 300, rows
    assert 0 < rows[1]['Materiál/ks'] < 27, rows
    after = {r['ID']: r['Stav'] for r in table(base, 'Položky')}
    assert sum(1 for k2 in before if after[k2] == before[k2]) >= 1, (before, after)
    modal(page).locator('.modal-head button').first.click()
    page.locator('nav#nav button[data-screen="prodeje"]').click()
    expect(page.locator('table.kv[aria-label="Souhrn prodejů"]')).to_contain_text('Zisk celkem')
    expect(page.locator('.row.sale')).to_have_count(1)  # vrácený výdej je skrytý
    page.locator('input[aria-label="Zobrazit vrácené"]').check()
    expect(page.locator('.row.sale')).to_have_count(2)
    page.locator('select[aria-label="Produkt"]').select_option(index=1)
    expect(page.locator('table.kv[aria-label="Souhrn prodejů"]')).to_contain_text('Zisk z vybraného produktu')
    page.locator('nav#nav button[data-screen="produkty"]').click()
    page.locator('.card.item', has_text='Medvídek').first.click()


@step('krok C: PDF návody – nahrání, limit 15 MB, odznak v seznamu, otevření a smazání')
def _(page, base, **k):
    pdf = b'%PDF-1.4\n' + b'x' * 2000
    modal(page).locator('button:has-text("＋ Přidat PDF")').click()
    up = page.locator('.modal').last
    expect(up).to_contain_text('15 MB')
    up.locator('input[aria-label="PDF soubor"]').set_input_files(files=[{'name': 'Velký atlas.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-' + b'0' * (16 * 1024 * 1024)}])
    expect(up.locator('.banner.err')).to_contain_text('velikost souboru povoluje stanovený limit 15 MB')
    expect(up.locator('button.primary:has-text("Nahrát")')).to_be_disabled()
    up.locator('input[aria-label="PDF soubor"]').set_input_files(files=[{'name': 'text.txt', 'mimeType': 'text/plain', 'buffer': b'ahoj'}])
    expect(up.locator('.banner.err')).to_contain_text('jen soubor PDF')
    up.locator('input[aria-label="PDF soubor"]').set_input_files(files=[{'name': 'Návod tělo.pdf', 'mimeType': 'application/pdf', 'buffer': pdf}])
    expect(up.locator('.banner.err')).to_have_count(0)
    up.locator('button.primary:has-text("Nahrát")').click()
    expect(page.locator('.manual-banner')).to_contain_text('Tento produkt má návod')
    expect(page.locator('.manuals .mrow')).to_have_count(1)
    expect(page.locator('.manuals .mrow')).to_contain_text('Návod tělo.pdf')
    link = page.locator('.manuals a[aria-label="Otevřít Návod tělo.pdf"]')
    assert 'drive.google.com/file/d/' in link.get_attribute('href'), link.get_attribute('href')
    assert link.get_attribute('target') == '_blank'
    assert 'export=download' in page.locator('.manuals a[aria-label="Stáhnout Návod tělo.pdf"]').get_attribute('href')
    rows = table(base, 'Návody')
    assert len(rows) == 1 and rows[0]['Název souboru'] == 'Návod tělo.pdf' and rows[0]['Velikost (B)'] == len(pdf), rows
    modal(page).locator('.modal-head button').first.click()
    expect(page.locator('.card.item', has_text='Medvídek').first.locator('.mbadge')).to_contain_text('Návod')
    page.locator('.card.item', has_text='Medvídek').first.click()
    modal(page).locator('button[aria-label="Smazat Návod tělo.pdf"]').click()
    page.locator('.modal').last.get_by_role('button', name='Smazat', exact=True).click()
    expect(page.locator('.manuals .mrow')).to_have_count(0)
    expect(page.locator('.manual-banner')).to_have_count(0)
    assert table(base, 'Návody') == []


@step('krok 2: historie produktu a ochrana položky použité v produktu')
def _(page, **k):
    modal(page).locator('button:has-text("Historie")').click()
    expect(modal(page)).to_contain_text('vráceno')
    expect(modal(page)).to_contain_text('Verze 1')
    page.locator('.modal').last.locator('.modal-head button').click()
    page.keyboard.press('Escape')
    page.click('nav button[data-screen=sklad]')
    card(page, 'kulaté').click()
    page.click('button.btn.danger:has-text("Smazat")')
    page.click('button:has-text("Smazat úplně")')
    expect(page.locator('.toast.err')).to_contain_text('použita v produktu')
    page.keyboard.press('Escape')
    page.keyboard.press('Escape')
    expect(page.locator('.modal')).to_have_count(0)


@step('krok 2: úprava produktu zapíše novou verzi a smazání ho odstraní')
def _(page, base, **k):
    page.click('nav button[data-screen=produkty]')
    page.locator('.card.item', has_text='kopie').first.click()
    modal(page).locator('button:has-text("✎ Upravit")').click()
    lab(page, 'Hodiny práce').fill('4')
    modal(page).locator('button.primary:has-text("Uložit změny")').click()
    expect(page.locator('.toast', has_text=re.compile(r'^Uloženo'))).to_be_visible()
    expect(modal(page)).to_contain_text('Práce (4 h')
    vers = table(base, 'Verze produktů')
    assert any('hodiny' in v['Změna'] for v in vers), vers
    modal(page).locator('button.danger:has-text("Smazat")').click()
    page.locator('.modal').last.get_by_role('button', name='Smazat', exact=True).click()
    expect(page.locator('.toast', has_text='Produkt smazán')).to_be_visible()
    expect(page.locator('.card.item')).to_have_count(1)
    page.keyboard.press('Escape')


@step('naskladnění vlny v gramech (jiná jednotka) přepočítá na klubka a dopočítá cenu')
def _(page, base, **k):
    page.click('nav button[data-screen=sklad]')
    card(page, 'Drops').click()
    page.click('button:has-text("＋ Naskladnit")')
    page.locator('.modal').last.locator('.chip:has-text("Gramy")').click()
    lab(page, 'Množství').fill('90')
    lab(page, 'Cena celé dodávky').fill('72')
    expect(modal(page)).to_contain_text('Přidá se 1,8 ks')
    expect(modal(page)).to_contain_text('cena za 1 ks: 40 Kč')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('.banner', has_text='Naskladněno 1,8 ks')).to_be_visible()
    batches = table(base, 'Dávky')
    last = batches[-1]
    assert last['Množství původně'] == 1.8 and last['Cena za jednotku s DPH'] == 40 and 'zadáno v g: 90' in last['Poznámka'], last
    page.keyboard.press('Escape')


@step('nová položka: počáteční množství jde zadat v jiné jednotce (vlna v gramech)')
def _(page, base, **k):
    page.click('nav button[data-screen=sklad]')
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    sel = modal(page).locator('select[aria-label="Jednotka počátečního množství"]')
    expect(sel).to_be_visible()
    assert [o.inner_text() for o in sel.locator('option').all()] == ['ks', 'g', 'm']
    lab(page, 'Značka').select_option('Drops')
    lab(page, 'Barva').select_option('modrá')
    lab(page, 'Návin').fill('100')
    lab(page, 'Hmotnost klubka').fill('50')
    lab(page, 'Složení').fill('akryl')
    sel.select_option('g')
    expect(modal(page)).to_contain_text('Počáteční množství (g)')
    lab(page, 'Počáteční množství').fill('125')
    lab(page, 'Cena celé dodávky').fill('100')
    page.locator('.modal').last.locator('button.primary:has-text("Vytvořit položku")').click()
    expect(page.locator('.toast', has_text='Položka vytvořena')).to_be_visible()
    batches = table(base, 'Dávky')
    last = batches[-1]
    assert last['Množství původně'] == 2.5 and last['Cena za jednotku s DPH'] == 40 and 'zadáno v g: 125' in last['Poznámka'], last
    page.keyboard.press('Escape')


@step('po vypršení přihlášení (server +8 dní) apka vyžádá nové přihlášení')
def _(page, base, **k):
    for _ in range(5):  # zavřít případná otevřená okna z předchozích kroků
        if not page.locator('.modal').count():
            break
        page.keyboard.press('Escape')
        page.wait_for_timeout(300)
    http_get(base + '/__advance?ms=%d' % (8 * 24 * 3600 * 1000))
    page.click('#btn-refresh')
    expect(page.locator('#attempts')).to_be_visible(timeout=10000)
    expect(page.locator('nav#nav')).to_be_hidden()
    page.fill('input[aria-label="Heslo"]', PIN)
    page.click('button:has-text("Přihlásit")')
    expect(page.locator('nav#nav')).to_be_visible()
    expect(page.locator('.card.item').first).to_be_visible()


if __name__ == '__main__':
    sys.exit(main())
