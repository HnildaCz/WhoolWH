"""Test čtečky čárových kódů v prohlížeči. Chrome dostane místo kamery video s čárovým kódem (falešná kamera).

V Chrome na Linuxu není vestavěný BarcodeDetector, takže tento test ověřuje záložní čtečku ZXing (cestu, kterou apka používá,
když vestavěná čtečka chybí). Spuštění: npm run test:browser (vyžaduje Python balíček playwright a Chrome/Chromium).
"""
import os
import sys

from playwright.sync_api import sync_playwright, expect

import run_browser_test as base
from run_browser_test import CHROME, OUT, PIN, card, http_get, lab, modal, start_server, table

# platný UPC-A (EAN-13 s nulou na začátku): 0 36000 29145 2
CODE12 = '036000291452'

L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']


def ean13_modules(code):
    assert len(code) == 13 and code.isdigit()
    s = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(code[:12]))
    assert (10 - s % 10) % 10 == int(code[12]), 'špatná kontrolní číslice'
    bits = '101'
    pat = PARITY[int(code[0])]
    for i, d in enumerate(code[1:7]):
        bits += (L if pat[i] == 'L' else G)[int(d)]
    bits += '01010'
    for d in code[7:]:
        bits += R[int(d)]
    return bits + '101'


def make_y4m(path, code13, w=720, h=960, frames=6, module=3):
    from PIL import Image, ImageDraw
    img = Image.new('L', (w, h), 255)
    d = ImageDraw.Draw(img)
    bits = ean13_modules(code13)
    width = len(bits) * module
    x0, y0 = (w - width) // 2, h // 2 - 110
    for i, b in enumerate(bits):
        if b == '1':
            d.rectangle([x0 + i * module, y0, x0 + (i + 1) * module - 1, y0 + 220], fill=0)
    y = img.tobytes()
    uv = bytes([128]) * (w * h // 4)
    with open(path, 'wb') as f:
        f.write(('YUV4MPEG2 W%d H%d F10:1 Ip A1:1 C420jpeg\n' % (w, h)).encode())
        for _ in range(frames):
            f.write(b'FRAME\n' + y + uv + uv)


def login(page, base_url):
    page.goto(base_url + '/')
    page.fill('input[aria-label="Adresa API"]', base_url + '/exec')
    page.fill('input[aria-label="Heslo"]', PIN)
    page.click('button:has-text("Přihlásit")')
    expect(page.locator('nav#nav')).to_be_visible()


def scanner_open(page):
    expect(page.locator('.scanner')).to_be_visible()


def main():
    if not CHROME:
        print('Chrome ani Chromium nenalezen, přeskakuji test čtečky.')
        return 0
    video = os.path.join(OUT, 'fake-camera.y4m')
    make_y4m(video, '0' + CODE12)
    proc, port = start_server()
    url = 'http://127.0.0.1:%d' % port
    errors = []
    failed = None
    results = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=CHROME, args=[
                '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
                '--use-file-for-fake-video-capture=' + video])
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='cs-CZ')
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
            page.on('console', lambda m: errors.append('console: %s' % m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            login(page, url)

            def run(name, fn):
                nonlocal failed
                if failed:
                    return
                try:
                    fn()
                    print('OK   ' + name)
                    results.append(name)
                except Exception as e:  # noqa: BLE001
                    failed = name
                    print('FAIL ' + name + '\n     ' + '\n     '.join(str(e).split('\n')[:6]))
                    page.screenshot(path=os.path.join(OUT, 'fail-scanner.png'))

            def t_issue_unknown():
                page.click('button:has-text("📷 Vydat")')
                scanner_open(page)
                expect(page.locator('.toast.err', has_text='nelze vydat')).to_be_visible(timeout=15000)
                expect(page.locator('.scanner')).to_have_count(0)
            run('výdej: neznámý EAN jen ohlásí chybu', t_issue_unknown)

            def t_cancel():
                # falešná kamera ukazuje kód pořád, proto se Zrušit klikne ve stejném úkolu hned po otevření skeneru
                page.evaluate("""() => {
                    document.querySelector('button[aria-label="Skenovat kód"]').click();
                    document.querySelector('.scanner .scanner-cancel').click();
                }""")
                page.wait_for_timeout(1500)
                expect(page.locator('.scanner')).to_have_count(0)
                expect(page.locator('.modal')).to_have_count(0)
                # po zrušení jde skener otevřít znovu
                page.click('button[aria-label="Skenovat kód"]')
                page.screenshot(path=os.path.join(OUT, '10-skener.png'))
                expect(page.locator('.modal').last).to_contain_text('EAN není ve skladu', timeout=15000)
                page.locator('.modal').last.locator('button:has-text("Zrušit")').click()
                expect(page.locator('.modal')).to_have_count(0)
            run('zrušení skeneru nic neudělá', t_cancel)

            def t_find_unknown_create():
                page.click('button[aria-label="Skenovat kód"]')
                expect(page.locator('.modal').last).to_contain_text('EAN není ve skladu', timeout=15000)
                page.locator('.modal').last.locator('button:has-text("Založit novou položku")').click()
                expect(modal(page)).to_contain_text('Nová položka')
                ean = modal(page).locator('label.f', has_text='EAN').locator('input')
                assert ean.input_value() in (CODE12, '0' + CODE12), ean.input_value()
                lab(page, 'Kategorie').select_option('oci')
                lab(page, 'Velikost').fill('10')
                lab(page, 'Tvar').select_option('kulaté')
                page.locator('.modal').last.locator('button.primary:has-text("Vytvořit položku")').click()
                expect(modal(page)).to_contain_text('Na skladě')
                page.locator('.modal').last.locator('.modal-head button').click()
                expect(page.locator('.card.item')).to_have_count(1)
            run('hledání: neznámý EAN nabídne založení s předvyplněným EAN', t_find_unknown_create)

            def t_leading_zero():
                # uloží EAN v druhé podobě (s úvodní nulou / bez ní) a ověří, že sken položku pořád najde
                card(page, 'kulaté').click()
                page.click('button:has-text("✎ Upravit")')
                ean = modal(page).locator('label.f', has_text='EAN').locator('input').first
                cur = ean.input_value()
                ean.fill(cur[1:] if len(cur) == 13 else '0' + cur)
                page.locator('.modal').last.locator('button.primary:has-text("Uložit změny")').click()
                expect(page.locator('.toast', has_text='Uloženo')).to_be_visible()
                page.locator('.modal').last.locator('.modal-head button').click()
                page.click('button[aria-label="Skenovat kód"]')
                expect(page.locator('.modal').last).to_contain_text('Na skladě', timeout=15000)
                expect(page.locator('.modal').last).to_contain_text('kulaté')
                page.locator('.modal').last.locator('.modal-head button').click()
            run('hledání najde položku i při EAN s jinými úvodními nulami', t_leading_zero)

            def t_receive_issue():
                page.click('button:has-text("📷 Naskladnit")')
                expect(page.locator('.modal').last).to_contain_text('Naskladnit –', timeout=15000)
                lab(page, 'Množství').fill('10')
                lab(page, 'Cena za 1 ks').fill('2')
                page.locator('.modal').last.locator('button.primary:has-text("Naskladnit")').click()
                expect(page.locator('.modal')).to_have_count(0)
                expect(card(page, 'kulaté')).to_contain_text('10')
                page.click('button:has-text("📷 Vydat")')
                expect(page.locator('.modal').last).to_contain_text('Vydat –', timeout=15000)
                lab(page, 'Množství').fill('3')
                page.locator('.modal').last.locator('button.primary:has-text("Vydat")').click()
                expect(page.locator('.modal')).to_have_count(0)
                expect(card(page, 'kulaté')).to_contain_text('7')
                rows = table(url, 'Položky')
                assert [r['Stav'] for r in rows if r['Tvar'] == 'kulaté'] == [7], rows
            run('rychlé naskladnění a výdej přes sken', t_receive_issue)

            def t_form_scan():
                page.click('button.fab')
                lab(page, 'Kategorie').select_option('oci')
                modal(page).locator('button[aria-label="Skenovat EAN"]').click()
                expect(page.locator('.toast.err', has_text='už má položka')).to_be_visible(timeout=15000)
                ean = modal(page).locator('label.f', has_text='EAN').locator('input').first
                assert ean.input_value() in (CODE12, '0' + CODE12), ean.input_value()
                lab(page, 'Velikost').fill('12')
                lab(page, 'Tvar').select_option('kulaté')
                page.locator('.modal').last.locator('button.primary:has-text("Vytvořit položku")').click()
                expect(page.locator('.modal').last).to_contain_text('EAN už existuje')
                page.locator('.modal').last.locator('button.btn:has-text("Zavřít")').click()
                page.locator('.modal').last.locator('.modal-head button').click()
            run('formulář: sken vyplní EAN a duplicita se ohlásí', t_form_scan)

            def t_product_picker():
                page.click('nav button[data-screen=produkty]')
                page.click('button.fab')
                lab(page, 'Název').fill('Sada')
                modal(page).locator('button:has-text("＋ Přidat položku")').click()
                modal(page).locator('button[aria-label="Skenovat kód"]').click()
                expect(modal(page).locator('input[aria-label="Množství"]')).to_have_count(1, timeout=15000)
                modal(page).locator('input[aria-label="Množství"]').fill('2')
                modal(page).locator('button.primary:has-text("Vytvořit produkt")').click()
                expect(modal(page)).to_contain_text('Složení a náklady')
                expect(modal(page)).to_contain_text('kulaté')
                page.keyboard.press('Escape')
            run('složení produktu: sken vybere položku', t_product_picker)

            def t_denied():
                page.add_init_script('1')  # jen pro jistotu, že kontext žije
                page.evaluate("""() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); }""")
                page.click('nav button[data-screen=sklad]')
                page.click('button[aria-label="Skenovat kód"]')
                expect(page.locator('.toast.err', has_text='Přístup ke kameře')).to_be_visible(timeout=10000)
                expect(page.locator('.scanner')).to_have_count(0)
            run('zamítnutá kamera ukáže srozumitelnou hlášku', t_denied)

            browser.close()
    finally:
        proc.kill()
    if errors:
        print('Chyby v konzoli prohlížeče:')
        for e in errors:
            print('  ' + e)
    if failed or errors:
        return 1
    print('Všech %d kroků prošlo.' % len(results))
    return 0


if __name__ == '__main__':
    sys.exit(main())
