# Nasazení – Sklad vlny

1. Vytvoř nový Google Sheet (např. „Sklad vlny“).
2. Rozšíření → Apps Script. Smaž výchozí kód. Vytvoř dva soubory a vlož obsah `backend/Core.gs` a `backend/Code.gs`.
3. V `Code.gs` změň `PIN` na vlastní heslo (neukládej ho do GitHubu).
4. Spusť funkci `setup` (povol oprávnění). Vytvoří listy a složku pro fotky.
5. Nasadit → Nová implementace → Webová aplikace: Spustit jako **Já**, Přístup **Kdokoli**. Zkopíruj adresu končící `/exec`.
6. GitHub: repozitář → Settings → Pages → větev `main`, složka `/web` (nebo workflow dle potřeby).
7. Otevři adresu stránky na mobilu, zadej adresu API a heslo. Přihlášení platí 7 dní.
   Volitelně lze apku otevřít s `#u=<adresa API>`, heslo se v URL nikdy neposílá.
8. Android: v Chrome Menu → Přidat na plochu.

Po změně kódu backendu: Nasadit → Spravovat nasazení → Upravit → Nová verze.
Změna `PIN` odhlásí všechna zařízení.
Po úpravě `shared/core.js` spusť `npm run sync` a znovu vlož `Core.gs`.

## Aktualizace na krok 2 (produkty)

1. V Apps Scriptu nahraď obsah `Core.gs` a `Code.gs` novými soubory (heslo v `PIN` nastav znovu stejné jako dřív).
2. Spusť funkci `setup`. Data zůstanou, jen se přidají listy `Produkty`, `Složení`, `Verze produktů`, `Výdeje produktů` a řádek „Hodinová sazba“ v listu `Nastavení`.
3. Nasadit → Spravovat nasazení → Upravit → Nová verze.
4. Na mobilu otevři apku a obnov ji (případně ji jednou zavři a znovu otevři, aby se načetla nová verze).
5. V Nastavení → Práce zadej hodinovou sazbu.
