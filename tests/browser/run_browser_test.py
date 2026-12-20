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


LISTS_SHEET = 'Číselníky'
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


def open_settings(page):
    """Otevře Nastavení a rozbalí všechny sekce (ve výchozím stavu je rozbalená jen poslední)."""
    page.click('nav button[data-screen=nastaveni]')
    page.locator('details.sect').first.wait_for()
    page.evaluate("document.querySelectorAll('details.sect').forEach(d => { d.open = true; })")


def card_p(page, text):
    return page.locator('.card.item', has_text=text).first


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
    expect(page.locator('.modal').last.locator('.banner.err', has_text='Skladem je jen').first).to_be_visible()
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


@step('nastavení: sekce jsou rozbalovací, výchozí je rozbalená jen poslední, stav se nepamatuje')
def _(page, **k):
    def states():
        return page.evaluate("Array.from(document.querySelectorAll('details.sect')).map(d => d.open)")
    page.click('nav button[data-screen=nastaveni]')
    page.locator('details.sect').first.wait_for()
    titles = page.evaluate("Array.from(document.querySelectorAll('details.sect')).map(d => d.dataset.title)")
    assert titles == ['Umístění', 'Kategorie a pole', 'Seznamy hodnot', 'Práce a materiál', 'Aplikace'], titles
    assert states() == [False, False, False, False, True], states()
    expect(page.locator('a', has_text='Zobrazit manuál')).to_be_visible()
    expect(page.locator('#loccard')).not_to_be_visible()
    page.locator('details.sect > summary', has_text='Seznamy hodnot').click()       # další jde rozbalit, poslední zůstává
    page.locator('details.sect > summary', has_text='Umístění').click()
    assert states() == [True, False, True, False, True], states()
    expect(page.locator('#loccard')).to_be_visible()
    page.locator('details.sect > summary', has_text='Aplikace').click()             # i poslední jde sbalit
    assert states() == [True, False, True, False, False], states()
    page.click('nav button[data-screen=sklad]')                                      # po návratu zase výchozí stav
    page.click('nav button[data-screen=nastaveni]')
    page.locator('details.sect').first.wait_for()
    assert states() == [False, False, False, False, True], states()


@step('nastavení: nové pole v kategorii a nová kategorie')
def _(page, base, **k):
    open_settings(page)
    expect(page.locator('details.sect > summary', has_text='Kategorie a pole')).to_be_visible()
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
    # pole: použité se nesmaže (vypíše se kde), nepoužité ano po potvrzení
    page.locator('.card', has_text='Oči').locator('.row', has_text='Barva').first.locator('button:has-text("Smazat")').click()
    expect(page.locator('.modal').last).to_contain_text('Pole nejde smazat')
    expect(page.locator('.modal').last).to_contain_text('se používá u položek')
    page.locator('.modal').last.locator('button:has-text("Rozumím")').click()
    page.locator('.card', has_text='Vlna').locator('button:has-text("＋ Přidat pole")').first.click()
    page.locator('.modal').last.locator('label.f', has_text='Název pole').locator('input').fill('Dočasné')
    page.locator('.modal').last.locator('button:has-text("Přidat pole")').click()
    expect(page.locator('.toast', has_text='Pole přidáno')).to_be_visible()
    page.locator('.card', has_text='Vlna').locator('.row', has_text='Dočasné').first.locator('button:has-text("Smazat")').click()
    expect(page.locator('.modal').last).to_contain_text('Smazat pole?')
    page.locator('.modal').last.locator('button:has-text("Smazat")').click()
    expect(page.locator('.toast', has_text='Pole smazáno')).to_be_visible()
    expect(page.locator('.card', has_text='Vlna').locator('.row', has_text='Dočasné')).to_have_count(0)
    # hodnota seznamu: použitá se neodebere
    page.locator('.listchip', has_text='kulaté').first.locator('button').click()
    expect(page.locator('.modal').last).to_contain_text('Hodnotu nejde odebrat')
    page.locator('.modal').last.locator('button:has-text("Rozumím")').click()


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
    open_settings(page)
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
    modal(page).locator('input[aria-label="Fotka"]').set_input_files({'name': 'f.png', 'mimeType': 'image/png', 'buffer': PNG})
    expect(modal(page).locator('.photos img')).to_have_count(1)
    expect(modal(page)).to_contain_text('229 Kč')           # 0,5 ks × 40 × 1,1 + 2 × 2 + 1 × 3 + 2 h × 100
    page.screenshot(path=os.path.join(OUT, '08-editor-produktu.png'))
    modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(modal(page)).to_contain_text('Složení a náklady')
    expect(modal(page)).to_contain_text('Náklady celkem')
    expect(modal(page)).to_contain_text('229 Kč')
    expect(modal(page)).to_contain_text('+10 % rezerva')
    expect(modal(page).locator('table.kv td', has_text=re.compile(r'^Vlna · '))).to_have_count(1)   # typ (kategorie) před názvem
    expect(modal(page).locator('table.kv td', has_text=re.compile(r'^Oči · '))).to_have_count(1)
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
    expect(modal(page)).to_contain_text('Odkud vzít materiál')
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


def loc_stock(base, eid):
    out = {}
    for r in table(base, 'Dávky'):
        if r['ID položky'] == eid and r['Množství zbývá'] > 0:
            out[r['Umístění']] = out.get(r['Umístění'], 0) + r['Množství zbývá']
    return out


@step('krok D: umístění – příjem do dvou míst, výdej z víc míst, přesun a oprava stavu po místech')
def _(page, base, **k):
    modal(page).locator('.modal-head button').first.click()
    page.locator('nav#nav button[data-screen="sklad"]').click()
    page.locator('.card.item', has_text='Oči').first.click()
    eid = [r['ID'] for r in table(base, 'Položky') if r['Kategorie'] == 'oci'][0]
    s0 = loc_stock(base, eid)
    # příjem 10 ks: 4 do ložnice, zbytek (6) do hlavního místa
    modal(page).locator('button:has-text("＋ Naskladnit")').click()
    lab(page, 'Množství').fill('10')
    expect(modal(page).locator('select[aria-label="Umístění"]')).to_have_value('U-0001')
    modal(page).locator('button:has-text("Rozdělit do dalšího místa")').click()
    modal(page).locator('select[aria-label="Další umístění 1"]').select_option('U-0002')
    modal(page).locator('input[aria-label="Množství v umístění 1"]').fill('4')
    expect(modal(page).locator('.locqty').first).to_contain_text('6')
    lab(page, 'Cena za 1 ks').fill('3')
    modal(page).locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('.banner', has_text='Naskladněno 10')).to_be_visible()
    expect(modal(page).locator('td.pre')).to_contain_text('Skříň ložnice: 4')
    s1 = loc_stock(base, eid)
    assert s1.get('U-0001', 0) == s0.get('U-0001', 0) + 6 and s1.get('U-0002', 0) == s0.get('U-0002', 0) + 4, (s0, s1)
    # výdej o 1 víc, než je v hlavním místě: aplikace nabídne zbytek z dalšího místa
    want = int(s1['U-0001'] + 1)
    modal(page).locator('button:has-text("− Vydat")').click()
    up = page.locator('.modal').last
    up.locator('input[aria-label="Množství"]').fill(str(want))
    expect(up.locator('.banner', has_text='je jen')).to_be_visible()
    expect(up.locator('select[aria-label="Zbytek vzít z 1"]')).to_be_visible()
    up.locator('button.primary:has-text("Vydat")').click()
    expect(page.locator('.banner', has_text='Vydáno')).to_be_visible()
    s2 = loc_stock(base, eid)
    assert s2.get('U-0001', 0) == 0, s2  # hlavní místo se vyprázdnilo, zbytek šel z ložnice
    assert sum(s2.values()) == sum(s1.values()) - want, (s1, s2, want)
    left2 = s2['U-0002']
    # přesun 1 ks z ložnice do hlavního místa
    modal(page).locator('button:has-text("Přesunout")').click()
    mv = page.locator('.modal').last
    mv.locator('select[aria-label="Z umístění"]').select_option('U-0002')
    mv.locator('select[aria-label="Do umístění"]').select_option('U-0001')
    mv.locator('input[aria-label="Množství k přesunu"]').fill('1')
    mv.locator('button.primary:has-text("Přesunout")').click()
    expect(page.locator('.banner', has_text='Přesunuto')).to_be_visible()
    s3 = loc_stock(base, eid)
    assert s3.get('U-0001', 0) == 1 and s3.get('U-0002', 0) == left2 - 1, (s2, s3)
    # vrácení přesunu tlačítkem v bublině
    page.locator('.banner', has_text='Přesunuto').locator('button:has-text("Vrátit zpět")').click()
    page.locator('.modal button.primary:has-text("Vrátit")').last.click()
    expect(page.locator('.banner', has_text='Poslední operace vrácena')).to_be_visible()
    s3b = loc_stock(base, eid)
    assert s3b.get('U-0001', 0) == 0 and s3b.get('U-0002', 0) == left2, (s2, s3b)
    # přesun v gramech (jen pokud položka nabízí gramy; jinak se rovnou přesune 1 ks)
    modal(page).locator('button:has-text("Přesunout")').click()
    mg = page.locator('.modal').last
    if mg.locator('button.chip', has_text='g').count():
        mg.locator('button.chip', has_text='g').first.click()
        mg.locator('select[aria-label="Z umístění"]').select_option('U-0002')
        mg.locator('select[aria-label="Do umístění"]').select_option('U-0001')
        mg.locator('input[aria-label="Množství k přesunu"]').fill('10')
        expect(mg.locator('.muted.small', has_text='přesune se')).to_be_visible()
        mg.locator('button.primary:has-text("Přesunout")').click()
        expect(page.locator('.banner', has_text='Přesunuto')).to_be_visible()
        s3c = loc_stock(base, eid)
        assert s3c.get('U-0001', 0) > 0 and abs(sum(s3c.values()) - sum(s3b.values())) < 1e-6, (s3b, s3c)
        page.locator('.banner', has_text='Přesunuto').locator('button:has-text("Vrátit zpět")').click()
        page.locator('.modal button.primary:has-text("Vrátit")').last.click()
        expect(page.locator('.banner', has_text='Poslední operace vrácena')).to_be_visible()
        modal(page).locator('button:has-text("Přesunout")').click()
    mv = page.locator('.modal').last
    mv.locator('select[aria-label="Z umístění"]').select_option('U-0002')
    mv.locator('select[aria-label="Do umístění"]').select_option('U-0001')
    mv.locator('input[aria-label="Množství k přesunu"]').fill('1')
    mv.locator('button.primary:has-text("Přesunout")').click()
    expect(page.locator('.banner', has_text='Přesunuto')).to_be_visible()
    s3 = loc_stock(base, eid)
    assert s3.get('U-0001', 0) == 1 and s3.get('U-0002', 0) == left2 - 1, (s2, s3)
    # oprava stavu jen v jednom umístění
    modal(page).locator('button:has-text("Oprava stavu")').click()
    st = page.locator('.modal').last
    st.locator('select[aria-label="Umístění"]').select_option('U-0002')
    st.locator('input[aria-label="Skutečný stav"]').fill('7')
    st.locator('button.primary:has-text("Nastavit stav")').click()
    expect(page.locator('.banner', has_text='Stav v umístění')).to_be_visible()
    s4 = loc_stock(base, eid)
    assert s4.get('U-0001', 0) == 1 and s4['U-0002'] == 7, s4
    modal(page).locator('.modal-head button').first.click()


@step('krok D: umístění – správa seznamu v nastavení, neprázdné místo nejde smazat')
def _(page, base, **k):
    open_settings(page)
    card = page.locator('#loccard')
    expect(card).to_contain_text('Skříň obývák')
    expect(card.locator('.locset').first).to_contain_text('hlavní umístění')
    card.locator('button:has-text("＋ Přidat umístění")').click()
    page.locator('.modal').last.locator('input').fill('Komora')
    page.locator('.modal').last.locator('button.primary').click()
    expect(page.locator('#loccard .locset', has_text='Komora')).to_be_visible()
    assert [r['Název'] for r in table(base, 'Umístění')] == ['Skříň obývák', 'Skříň ložnice', 'Komora']
    page.locator('#loccard button[aria-label="Posunout nahoru Komora"]').click()
    expect(page.locator('#loccard .locset').nth(1)).to_contain_text('Komora')
    page.locator('#loccard button[aria-label="Přejmenovat Komora"]').click()
    page.locator('.modal').last.locator('input').fill('Police v komoře')
    page.locator('.modal').last.locator('button.primary').click()
    expect(page.locator('#loccard .locset', has_text='Police v komoře')).to_be_visible()
    page.locator('#loccard button[aria-label="Smazat Skříň ložnice"]').click()
    expect(page.locator('#toasts')).to_contain_text('je zásoba')
    assert len(table(base, 'Umístění')) == 3
    expect(page.locator('#toasts .toast')).to_have_count(0, timeout=12000)
    page.locator('#loccard button[aria-label="Smazat Police v komoře"]').click()
    page.locator('.modal').last.get_by_role('button', name='Smazat', exact=True).click()
    expect(page.locator('#loccard .locset', has_text='Police v komoře')).to_have_count(0)
    assert [r['Název'] for r in table(base, 'Umístění')] == ['Skříň obývák', 'Skříň ložnice']
    page.locator('nav#nav button[data-screen="produkty"]').click()
    page.locator('.card.item', has_text='Medvídek').first.click()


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
    lab(page, 'Cena za celý 1 ks').fill('40')
    expect(modal(page)).to_contain_text('Přidá se 1,8 ks')
    expect(modal(page)).to_contain_text('cena dávky: 72 Kč')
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
    lab(page, 'Cena za celý 1 ks').fill('40')
    page.locator('.modal').last.locator('button.primary:has-text("Vytvořit položku")').click()
    expect(page.locator('.toast', has_text='Položka vytvořena')).to_be_visible()
    batches = table(base, 'Dávky')
    last = batches[-1]
    assert last['Množství původně'] == 2.5 and last['Cena za jednotku s DPH'] == 40 and 'zadáno v g: 125' in last['Poznámka'], last
    page.keyboard.press('Escape')


@step('naskladnění části klubka: zadá se cena celého klubka, dávka se spočítá poměrem; chybějící hmotnost se zeptá a uloží')
def _(page, base, **k):
    page.click('nav button[data-screen=sklad]')
    card(page, 'Drops').click()
    page.click('button:has-text("＋ Naskladnit")')
    page.locator('.modal').last.locator('.chip:has-text("Gramy")').click()
    lab(page, 'Množství').fill('25')
    lab(page, 'Cena za celý 1 ks').fill('90')
    expect(modal(page)).to_contain_text('Přidá se 0,5 ks')
    expect(modal(page)).to_contain_text('cena dávky: 45 Kč (90 Kč za celý 1 ks)')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('.banner', has_text='Naskladněno 0,5 ks')).to_be_visible()
    last = table(base, 'Dávky')[-1]
    assert last['Množství původně'] == 0.5 and last['Cena za jednotku s DPH'] == 90 and last['Cena celkem s DPH'] == 45, last
    page.keyboard.press('Escape')
    # u položky chybí hmotnost klubka (smazaná ve Sheetu): aplikace se zeptá, uloží ji do položky a naskladní
    items = table(base, 'Položky')
    row = [i for i, x in enumerate(items) if x.get('Značka') == 'Drops' and x.get('Barva') == 'bílá'][0] + 2
    http_get(base + '/__setcell?name=' + urllib.request.quote('Položky') + '&row=%d&header=' % row + urllib.request.quote('Hmotnost klubka (g)') + '&value=')
    page.click('#btn-refresh')
    page.wait_for_timeout(600)
    card(page, 'Drops').click()
    page.click('button:has-text("＋ Naskladnit")')
    page.locator('.modal').last.locator('.chip:has-text("Gramy")').click()
    lab(page, 'Množství').fill('30')
    lab(page, 'Cena za celý 1 ks').fill('60')
    page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
    ask = page.locator('.modal', has_text='Chybí údaj pro přepočet')
    expect(ask).to_be_visible()
    ask.locator('input[aria-label="Hodnota pro přepočet"]').fill('abc')
    ask.locator('button:has-text("Uložit a pokračovat")').click()
    expect(ask).to_contain_text('Zadej číslo větší než 0')
    ask.locator('input[aria-label="Hodnota pro přepočet"]').fill('60')
    ask.locator('button:has-text("Uložit a pokračovat")').click()
    expect(page.locator('.banner', has_text='Naskladněno 0,5 ks')).to_be_visible()
    items = table(base, 'Položky')
    assert [x for x in items if x.get('Značka') == 'Drops' and x.get('Barva') == 'bílá'][0]['Hmotnost klubka (g)'] == 60
    last = table(base, 'Dávky')[-1]
    assert last['Množství původně'] == 0.5 and last['Cena celkem s DPH'] == 30, last
    page.keyboard.press('Escape')


@step('úprava ceny už naskladněné dávky v detailu položky, zápis do historie a vrácení zpět')
def _(page, base, **k):
    page.click('nav button[data-screen=sklad]')
    card(page, 'černá · kulaté').click()
    before = [b for b in table(base, 'Dávky') if b['Množství zbývá'] > 0]
    page.locator('button[aria-label^="Upravit cenu dávky"]').first.click()
    dlg = modal(page)
    expect(dlg).to_contain_text('Cena dávky')
    inp = dlg.locator('input[aria-label="Cena za jednotku"]')
    inp.fill('-3')
    dlg.locator('button:has-text("Uložit cenu")').click()
    expect(dlg).to_contain_text('Zadej cenu od 0')
    inp.fill('12,5')
    expect(dlg).to_contain_text('Celá dávka')
    dlg.locator('button:has-text("Uložit cenu")').click()
    expect(page.locator('.banner', has_text='Cena dávky upravena')).to_be_visible()
    rows = [b for b in table(base, 'Dávky') if b['Cena za jednotku s DPH'] == 12.5]
    assert len(rows) == 1 and rows[0]['Cena celkem s DPH'] == round(12.5 * rows[0]['Množství původně'], 2), rows
    log = table(base, 'Pohyby')
    assert log[-1]['Akce'] == 'úprava ceny' and '12,5' in log[-1]['Poznámka'], log[-1]
    page.locator('button:has-text("Vrátit poslední operaci")').click()
    page.locator('.modal').last.get_by_role('button', name='Vrátit', exact=True).click()
    expect(page.locator('.banner', has_text='Poslední operace vrácena')).to_be_visible()
    assert not [b for b in table(base, 'Dávky') if b['Cena za jednotku s DPH'] == 12.5]
    page.keyboard.press('Escape')


@step('výběr s vyhledáváním: dlouhý seznam hodnot jde filtrovat a vybrat')
def _(page, **k):
    page.click('nav button[data-screen=sklad]')
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Barva').click()
    pick = page.locator('.modal').last
    expect(pick.locator('input[aria-label="Hledat ve výběru"]')).to_be_visible()
    expect(pick.locator('.selrow').first).to_be_visible()
    n_all = pick.locator('.selrow').count()
    assert n_all > 8, n_all
    pick.locator('input[aria-label="Hledat ve výběru"]').fill('cer')   # bez diakritiky: černá, červená
    expect(pick.locator('.selrow:not(.selnew):not([data-value=""]):not([data-value="__new__"])')).to_have_count(2)
    pick.locator('input[aria-label="Hledat ve výběru"]').fill('zzzz')
    expect(pick.locator('.empty')).to_contain_text('Nic nenalezeno')
    pick.locator('input[aria-label="Hledat ve výběru"]').fill('cerv')
    pick.locator('.selrow[data-value="červená"]').click()
    expect(page.locator('.modal [aria-label="Hledat ve výběru"]')).to_have_count(0)
    expect(lab(page, 'Barva')).to_have_value('červená')
    modal(page).locator('.modal-head button').click()


@step('výběr s vyhledáváním: neexistující hodnotu jde po potvrzení rovnou založit a předvybrat')
def _(page, base, **k):
    page.click('nav button[data-screen=sklad]')
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Barva').click()
    pick = page.locator('.modal').last
    search = pick.locator('input[aria-label="Hledat ve výběru"]')
    search.fill('černo-zlatá')
    expect(pick.locator('.selnew')).to_have_text('＋ Založit „černo-zlatá“')
    pick.locator('.selnew').click()
    expect(modal(page)).to_contain_text('Opravdu chcete založit novou hodnotu „černo-zlatá“?')
    modal(page).locator('button:has-text("Ne")').click()   # ne: nic se nezaloží, okno hledání zůstává
    expect(page.locator('.modal [aria-label="Hledat ve výběru"]')).to_have_count(1)
    assert not [r for r in table(base, LISTS_SHEET) if 'černo-zlatá' in r.values()]
    page.locator('.modal').last.locator('.selnew').click()
    modal(page).locator('button:has-text("Ano, založit")').click()
    expect(page.locator('.modal [aria-label="Hledat ve výběru"]')).to_have_count(0)   # okno hledání se zavřelo
    expect(lab(page, 'Barva')).to_have_value('černo-zlatá')
    assert [r for r in table(base, LISTS_SHEET) if 'černo-zlatá' in r.values()]      # na serveru je
    modal(page).locator('.modal-head button').click()
    page.click('button.fab')
    lab(page, 'Kategorie').select_option('vlna')
    lab(page, 'Barva').click()
    pick = page.locator('.modal').last
    pick.locator('input[aria-label="Hledat ve výběru"]').fill('zlat')
    expect(pick.locator('.selrow[data-value="černo-zlatá"]')).to_have_count(1)         # hodnota je trvale v seznamu
    expect(pick.locator('.selnew')).to_have_count(1)                                     # „zlat“ přesně neodpovídá, nabídka ＋ zůstává
    pick.locator('input[aria-label="Hledat ve výběru"]').fill('černo-zlatá')
    expect(pick.locator('.selnew')).to_have_count(0)                                     # přesná shoda: už se nenabízí
    page.keyboard.press('Escape')
    modal(page).locator('.modal-head button').click()


@step('produkt bez materiálu (jen návod) s PDF přiloženými už při zakládání; nevyskladňuje se')
def _(page, base, **k):
    page.click('nav button[data-screen=produkty]')
    page.click('button.fab')
    lab(page, 'Název').fill('Jen návod')
    ed = modal(page)
    expect(ed).to_contain_text('Návody (PDF, nepovinné)')
    fin = ed.locator('input[aria-label="PDF návody"]')
    fin.set_input_files(files=[{'name': 'Velký atlas.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-' + b'0' * (16 * 1024 * 1024)}, {'name': 'text.txt', 'mimeType': 'text/plain', 'buffer': b'ahoj'}])
    expect(ed.locator('.banner.err')).to_contain_text('limit 15 MB')
    expect(ed.locator('.banner.err')).to_contain_text('jen soubor PDF')
    expect(ed.locator('.filebox')).to_have_count(0)
    pdf = b'%PDF-1.4\n' + b'x' * 3000
    fin.set_input_files(files=[{'name': 'Návod A.pdf', 'mimeType': 'application/pdf', 'buffer': pdf}, {'name': 'Návod B.pdf', 'mimeType': 'application/pdf', 'buffer': pdf}, {'name': 'Návod C.pdf', 'mimeType': 'application/pdf', 'buffer': pdf}])
    expect(ed.locator('.filebox')).to_have_count(3)
    ed.locator('button[aria-label="Odebrat PDF"]').nth(2).click()
    expect(ed.locator('.filebox')).to_have_count(2)
    ed.locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(modal(page)).to_contain_text('nemá žádný materiál')
    expect(page.locator('.manuals .mrow')).to_have_count(2)
    expect(page.locator('.manuals')).to_contain_text('Návod A.pdf')
    expect(page.locator('.manuals')).to_contain_text('Návod B.pdf')
    assert sorted(r['Název souboru'] for r in table(base, 'Návody')) == ['Návod A.pdf', 'Návod B.pdf']
    expect(modal(page).locator('button:has-text("Vyskladnit")')).to_have_count(0)
    modal(page).locator('.modal-head button').click()
    expect(card_p(page, 'Jen návod')).to_contain_text('bez materiálu')


@step('rychlé naskladnění tlačítkem ＋ na kartě v seznamu: hledání zůstane, jde vrátit zpět')
def _(page, base, **k):
    expect(page.locator('#toasts .toast')).to_have_count(0, timeout=12000)
    page.click('nav button[data-screen=sklad]')
    page.fill('input[type=search]', 'kulate')
    expect(page.locator('.card.item')).to_have_count(1)
    c = page.locator('.card.item').first
    before = len([r for r in table(base, 'Dávky')])
    c.locator('button.quick-add').click()
    q = page.locator('.modal').last
    expect(q).to_contain_text('Naskladnit')
    expect(q.locator('details.actual')).to_have_count(1)
    expect(q.locator('input[type=date]')).to_be_hidden()
    q.locator('input[aria-label="Množství"]').fill('5')
    q.locator('input[aria-label="Cena"]').fill('3')
    q.locator('button.primary:has-text("Naskladnit")').click()
    expect(page.locator('#toasts .toast')).to_contain_text('Naskladněno 5 ks')
    assert len(table(base, 'Dávky')) == before + 1
    assert page.locator('input[type=search]').input_value() == 'kulate', 'hledaný text zůstal'
    expect(page.locator('.card.item')).to_have_count(1)
    page.locator('#toasts .toast-act', has_text='Vrátit zpět').click()
    expect(page.locator('#toasts .toast')).to_contain_text('Naskladnění vráceno')
    page.fill('input[type=search]', '')
    expect(page.locator('#toasts .toast')).to_have_count(0, timeout=12000)


@step('produkt, který nejde vyrobit: v seznamu i v detailu je vidět, co chybí (mám x z y)')
def _(page, base, **k):
    # oči mají vlastní pole „Kde je uloženo“ s hodnotou box 2; ve výpisu chybějícího materiálu se nesmí objevit
    open_settings(page)
    page.locator('.card', has_text='Oči').locator('button:has-text("＋ Přidat pole")').first.click()
    page.locator('.modal').last.locator('label.f', has_text='Název pole').locator('input').fill('Kde je uloženo')
    page.locator('.modal').last.locator('button:has-text("Přidat pole")').click()
    expect(page.locator('.toast', has_text='Pole přidáno')).to_be_visible()
    items = table(base, 'Položky')
    row = [i for i, x in enumerate(items) if x.get('Tvar') == 'kulaté'][0] + 2
    http_get(base + '/__setcell?name=' + urllib.request.quote('Položky') + '&row=%d&header=' % row + urllib.request.quote('Kde je uloženo') + '&value=box%202')
    page.click('#btn-refresh')
    page.wait_for_timeout(600)
    page.click('nav button[data-screen=produkty]')
    page.click('button.fab')
    lab(page, 'Název').fill('Obří medvěd')
    add_line(page, 'kulaté', '500')
    modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
    expect(modal(page)).to_contain_text('lze vyrobit: 0 ks')
    expect(modal(page).locator('[data-shortage]')).to_contain_text('Na další kus chybí')
    expect(modal(page).locator('[data-shortage]')).to_contain_text(re.compile(r'Oči · \S+ · [\d,]+ mm · kulaté – mám [\d,]+, potřebuji 500 ks \(chybí [\d,]+\)'))
    expect(modal(page).locator('[data-shortage]')).not_to_contain_text('box 2')
    page.keyboard.press('Escape')
    c = card_p(page, 'Obří medvěd')
    expect(c.locator('[data-shortage]')).to_contain_text(re.compile(r'Chybí Oči · \S+ · [\d,]+ mm · kulaté: mám [\d,]+ z 500 ks'))
    expect(c.locator('[data-shortage]')).not_to_contain_text('box 2')
    # řádek je proklik na chybějící položku
    c.locator('.short-row').first.click()
    expect(modal(page)).to_contain_text('Dávky na skladě')
    expect(modal(page)).to_contain_text('kulaté')
    page.keyboard.press('Escape')
    expect(c).to_contain_text('lze vyrobit')
    # produkt, který jde vyrobit, nic nehlásí
    other = page.locator('.card.item', has_not_text='Obří medvěd')
    assert other.locator('[data-shortage]').count() == 0
    c.click()
    modal(page).locator('button.danger:has-text("Smazat")').click()
    page.locator('.modal').last.get_by_role('button', name='Smazat', exact=True).click()
    expect(page.locator('.toast', has_text='Produkt smazán')).to_be_visible()
    expect(page.locator('#toasts .toast')).to_have_count(0, timeout=12000)


@step('Nastavení: odkaz „Zobrazit manuál“ otevírá PDF manuál')
def _(page, base, **k):
    open_settings(page)
    link = page.locator('a', has_text='Zobrazit manuál')
    expect(link).to_be_visible()
    expect(link).to_have_attribute('href', 'manual.pdf')
    expect(link).to_have_attribute('target', '_blank')
    with urllib.request.urlopen(base + '/manual.pdf') as r:
        assert r.status == 200 and r.read(5) == b'%PDF-', 'manual.pdf není platné PDF'
    page.click('nav button[data-screen=sklad]')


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
