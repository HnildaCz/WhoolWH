# Sklad vlny – specifikace, krok 1 (sklad)

Stav: **ke schválení** (kód se nepíše, dokud ji neodsouhlasíš). Verze 1, 3. 12. 2026.

Rozsah kroku 1 je pouze **skladová evidence**. Výrobky, kalkulačka a skener čárových kódů jsou kroky 2 a 3.
Počítá se, že EAN je už v kroku 1 nepovinné pole u každé kategorie (ručně zadatelné). Skener se přidá v kroku 3.

---

## 1. Rozhodnutí z dosavadní domluvy

| Téma | Rozhodnutí |
|---|---|
| Stack | Google Apps Script (backend) + Google Sheet (nový, oddělený od Scanner App) + Google Drive (fotky) + GitHub Pages (web/PWA). Android + web. |
| Zabezpečení | Sdílené heslo (PIN) uložené jen v `Code.gs` v Apps Scriptu. Repozitář je veřejný a heslo ani adresu API neobsahuje; zadávají se v apce. Dva uživatelé. |
| Jazyk | Čeština. |
| Ceny | V Kč, **vždy s DPH**. Nákupní cena se váže na každé naskladnění. |
| Kategorie | Vlna, oči, háčky, výplň, krabičky, obálky. Struktura se vede ve Sheetu a upravuje se v apce. |
| Výdej | Jen jeden druh výdeje, bez důvodu. |
| Fotky | Povinná funkce. Jedna fotka na položku, zmenšená na max. 1000 px (JPEG). |
| Testy | Unit testy (Node, `node:test`) pro veškerou logiku, plus integrační testy backendu nad modelem Sheetu v paměti. |
| Soubory | Vše do složky `WhoolWH`. Push na GitHub děláš ty. |

## 2. Kategorie a pole

Povinná jsou všechna pole kromě EAN a minima. Desetinná čísla se zadávají s čárkou nebo tečkou. Seznamy (výběry) jsou ve Sheetu.

| Kategorie | Pole | Stav se vede v |
|---|---|---|
| **Vlna** | značka (výběr), barva (výběr), návin v m (desetinné), hmotnost klubka v g (desetinné), EAN | ks |
| **Oči** | barva (výběr, výchozí **černá**), velikost v mm (desetinné), tvar (výběr), EAN | ks |
| **Háčky** | velikost v mm (desetinné), typ (výběr: basic, ergonomický, průměrný), EAN | ks |
| **Výplň** | jediná položka, EAN | **g** (celková hmotnost) |
| **Krabičky** | šířka, délka, výška v cm (3 čísla), typ závěru (výběr), EAN | ks |
| **Obálky** | šířka, délka v cm (2 čísla), typ závěru (výběr), EAN | ks |

U každé položky navíc: **minimum zásob** (nepovinné; pod ním se karta zvýrazní), **fotka** a **ID** (`P-0001`, …).

Dopočítávané údaje (uživatel je nezadává, v apce i ve Sheetu jen pro čtení):
- **Celková hmotnost** = ks × hmotnost klubka (vlna). Výplň vede hmotnost přímo.
- **Celkový návin** = ks × návin (vlna).
- Součty za kategorii v přehledu.

## 3. Struktura Google Sheetu (nový soubor)

| List | Obsah |
|---|---|
| **Položky** | Pevné sloupce: ID, Kategorie, EAN, Stav, Minimum, Foto ID, Celkem g, Celkem m, Vytvořeno, Upraveno. Za nimi **jeden sloupec na každé pole** podle klíče (např. Značka, Barva, Návin, Hmotnost, Velikost, Tvar, Typ, Šířka, Délka, Výška, Závěr). Pole se stejným klíčem sdílejí sloupec mezi kategoriemi. Nové pole = nový sloupec přidaný automaticky. |
| **Kategorie** | Klíč, Název, Jednotka stavu (ks/g), Pořadí, Aktivní |
| **Pole** | Kategorie, Klíč, Název, Typ (text / číslo / výběr / ano-ne), Seznam, Jednotka, Povinné, Výchozí hodnota, Pořadí, Viditelné |
| **Číselníky** | Seznam, Hodnota, Pořadí (dlouhý formát; každý seznam je jedna hodnota seznamu) |
| **Dávky** | ID dávky, ID položky, Datum, Množství původně, Množství zbývá, Cena za jednotku s DPH, Cena celkem s DPH, Dodavatel, Poznámka |
| **Pohyby** | Čas, ID položky, Kategorie, Popis položky, Akce, Změna, Nový stav, Jednotka, Cena/jedn., Cena celkem, Spotřebované dávky, Poznámka |
| **Nastavení** | Klíč, Hodnota (měna, a v kroku 2 hodinová sazba) |

Sheet se využívá jako skutečná tabulka: jeden sloupec na pole, ruční úpravy a filtry ve Sheetu fungují.

Pravidla pro ruční úpravu ve Sheetu: záhlaví a názvy listů se nepřejmenovávají, sloupce se nemažou, pořadí sloupců se měnit smí.

**Úvodní seznamy (návrh, upravíš si):**
- Barvy vlny a barvy očí jsou **dva samostatné seznamy**. Základ: bílá, černá, šedá, béžová, krémová, hnědá, červená, růžová, oranžová, žlutá, zelená, modrá, fialová.
- Značky vlny: prázdný seznam, doplňuje se při zadávání.
- Tvary očí: kulaté, oválné, s pojistkou.
- Typy háčků: basic, ergonomický, průměrný.
- Typy závěru: samolepicí, bez závěru, zip, tlačítko.

## 4. Pravidla a výpočty

1. **Položka je unikátní kombinace polí** své kategorie (porovnává se bez ohledu na velikost písmen a mezery). Při pokusu o duplicitu se nic neuloží, apka to oznámí a nabídne přejít na existující položku. Jedna položka má nejvýš jeden EAN. EAN musí být unikátní.
2. **Naskladnění:** zadá se množství, **cena za 1 ks s DPH** (u výplně **cena za celou dávku** a množství v gramech), datum (výchozí dnes) a nepovinně dodavatel. Vznikne **dávka** v listu Dávky a zvýší se stav. Cena za jednotku = cena celkem / množství.
3. **Výdej** (jen ubírání): odečte množství z dávek podle **FIFO** (od nejstarší). Je blokován, když není dost zásob (apka napíše, kolik je skladem). Vlna má přepínač **ks / g**; výdej v gramech se převádí na ks podle hmotnosti klubka.
4. **Vrácení poslední operace** (naskladnění nebo výdej) obnoví stav i dávky. Platí jen pro poslední operaci dané položky.
5. **Oprava stavu** (inventura): nastaví přesný stav; rozdíl se zapíše do Pohybů jako akce „oprava stavu".
6. **Smazání položky** jde vždy. Apka se před smazáním **vždy zeptá**:
   - **Stav 0:** „Opravdu smazat položku?" (Smazat / Zrušit).
   - **Stav > 0:** nabídne tři možnosti: **Smazat úplně** (položka zmizí, v Pohybech zůstane záznam o smazání s původním stavem), **Jen vyskladnit celou zásobu** (stav se vydá na 0, položka zůstane) nebo **Zrušit**.
   Pohyby a dávky zůstávají ve Sheetu.
7. **Úprava položky:** upravit jde **jakákoliv hodnota** (pole, EAN, minimum, fotka). Úprava polí nemění stav ani dávky; stav se mění jen příjmem, výdejem a opravou stavu. Platí kontrola duplicit.
8. **Struktura v apce:** přidat kategorii, přidat pole, přejmenovat pole, změnit povinnost, **skrýt** pole. Smazání pole natrvalo jen ručně ve Sheetu. Nová hodnota do výběru se dá přidat přímo při zadávání.
9. **Čísla:** desetinné čárky i tečky se přijímají; ukládá se číslo. Záporná čísla a nuly (kde nedávají smysl) se odmítnou.
10. **Souběh a výpadky:** každý požadavek nese jednorázové ID (stejné jako ve Scanner App), takže opakované odeslání po výpadku sítě nic neprovede dvakrát. Zápisy jsou pod zámkem.

## 5. Obrazovky (mobil i web)

1. **Přihlášení / připojení:** adresa API + heslo (uloží se v zařízení). Volitelně odkaz `#u=…&p=…` jako ve Scanner App.
2. **Sklad:** záložky kategorií + „Vše", jedno **hledací pole** napříč všemi poli, EAN a ID (bez ohledu na diakritiku a velikost písmen), filtry podle výběrových polí kategorie a „nízký stav". Karty s fotkou, popisem, stavem, celkovou hmotností a návinem. Součty za kategorii.
3. **Detail položky:** fotka, pole, stav, dávky (datum, zbývá, cena), tlačítka Naskladnit, Vydat, Upravit, Oprava stavu, Smazat, Vrátit poslední.
4. **Naskladnit / Vydat:** viz pravidla 2 a 3. Okno po akci zůstává otevřené kvůli rychlé opravě nebo vrácení.
5. **Nová položka:** výběr kategorie → pole (barva z výběru, u očí předvyplněná černá) → fotka → potvrzení. Při zadávání se nabídnou **podobné existující položky** (stejná kategorie a značka/typ) k předvyplnění nebo k navýšení zásoby.
6. **Historie:** seznam pohybů s filtrem na položku.
7. **Nastavení:** kategorie a pole, seznamy (číselníky), odhlášení.

Ukládání je na pozadí s indikátorem „⏳ Ukládám… (N)", varováním při zavření a samočinným opakováním, jako ve Scanner App.

## 6. Bezpečnost

- Heslo se porovnává v konstantním čase, žádné údaje ani heslo v repozitáři.
- Service worker ukládá jen statické soubory apky, ne data.
- Fotky jsou na Drive sdílené „kdokoli s odkazem" s nehádatelným ID (jako ve Scanner App).
- **Po 5 špatných pokusech o heslo** backend na **15 minut** odmítne další pokusy. Na přihlašovací obrazovce je vidět **počítadlo** (zbývající pokusy, po zablokování odpočet zbývajícího času). Počítadlo je na serveru, takže nejde obejít vymazáním dat v prohlížeči.
- Omezení: protože aplikace nemá jména uživatelů, je blokace **společná pro oba telefony**. Kdo by záměrně zadával špatná hesla, může apku na 15 minut zablokovat i vám.

## 7. Struktura repozitáře `WhoolWH`

```
backend/Core.gs      čistá logika (validace, FIFO, hledání, převody), testovatelná
backend/Code.gs      práce se Sheetem a Drivem, API, heslo
web/                 index.html, app.js, style.css, sw.js, manifest.webmanifest, ikony
tests/               unit a integrační testy (node:test, model Sheetu v paměti)
.github/workflows/   spuštění testů při každém pushi
docs/                tato specifikace
NAVOD.md             postup nasazení (jako ve Scanner App)
package.json         jen skripty, bez závislostí
```

## 8. Plán testů

- **Pole a validace:** povinná pole, typy, desetinná čárka/tečka, výběr jen z existující hodnoty, výchozí černá u očí.
- **Duplicity:** shodná kombinace (rozdíl ve velikosti písmen a mezerách), unikátnost EAN.
- **Dávky a FIFO:** více nákupů s různou cenou, výdej přes hranici dávky, blokování při nedostatku, přesnost cen.
- **Převody:** gramy ↔ klubka, celková hmotnost a návin, výplň v gramech.
- **Vrácení a oprava stavu:** obnovení dávek, zápisy do Pohybů.
- **Hledání a filtry:** diakritika, více polí, kombinace s filtrem, nízký stav.
- **Struktura:** přidání/skrytí pole, nový sloupec ve Sheetu, nová kategorie.
- **API:** špatné heslo, blokování po opakovaných pokusech, zopakovaný požadavek (stejné ID) nic nezdvojí, souběh pod zámkem.
- **Web:** logika formulářů a filtrů, vykreslení v prohlížeči na mobilním rozlišení.

Co **nelze** odsud ověřit: běh proti skutečnému Google Sheetu a Drivu. První nasazení u tebe tak bude první test proti skutečné službě (oprávnění, kvóty).

## 9. Mimo rozsah kroku 1

Výrobky, kalkulačka, cena a hodiny práce, klonování, výpočet „kolik výrobků lze vyrobit", vyskladnění z výrobku, historie výrobků, pravidlo pro načatá klubka, skener čárových kódů, generování štítků.

## 10. Potvrzená rozhodnutí z kontroly specifikace

1. Sloupec na každé pole, využití Sheetu jako tabulky: **potvrzeno**.
2. Vlna: stav se při výdeji v gramech přepočítá na desetinné ks: **potvrzeno**.
3. Položka jde upravit i smazat, se zeptáním (viz pravidlo 6): **potvrzeno**.
4. Oprava stavu jako samostatná akce: **potvrzeno**.
5. Blokace po 5 pokusech na 15 minut s počítadlem na přihlašovací stránce: **potvrzeno**.
6. Název v apce „Sklad vlny": **potvrzeno**.

## 11. Další rozhodnutí

1. **Celkem g a Celkem m** jsou ve Sheetu **živé vzorce** (přepočítají se i při ruční změně Sheetu). Potvrzeno.
2. **Změna kategorie** u existující položky **nepůjde**. Potvrzeno.

## 12. Přihlášení (rozhodnuto: varianta B, platnost 7 dní)

- Heslo se zadává **jen při přihlášení**. Server vydá přístupový token, který platí **7 dní**, a telefon ho posílá s dalšími požadavky. Heslo se v zařízení neukládá.
- **Blokace** (5 špatných pokusů → 15 minut, počítadlo na přihlašovací obrazovce) se týká jen přihlášení heslem. Už přihlášené telefony běží dál, dokud token platí.
- Změna hesla v `Code.gs` zneplatní všechny vydané tokeny (odhlášení všech zařízení).
- Po vypršení tokenu apka požádá o nové přihlášení. Neuložené změny zůstanou ve frontě a uloží se po přihlášení.

## 13. Otevřené body

1. **Schválení specifikace kroku 1** a pokyn k zahájení kódu.
