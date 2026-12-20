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

## Aktualizace na krok 3 (čtečka kódů)

Backend se nemění, stačí nahrát nové soubory z `web/` na GitHub (přibyly `scanner.js` a `zxing.min.js`).
Po nasazení apku na telefonu zavři a znovu otevři, aby se načetla nová verze.

- Tlačítko 📷 u hledání otevře detail položky podle EAN. Neznámý kód nabídne založení nové položky.
- „📷 Naskladnit" a „📷 Vydat" otevřou rovnou dialog pro nalezenou položku.
- U pole EAN ve formuláři a ve výběru položky do produktu je také 📷.
- Kamera se používá jen po klepnutí na 📷 a vypne se po každém kódu. Drž telefon 15–25 cm od štítku, kód nech uvnitř rámečku, při slabém světle zapni baterku.

## Aktualizace: rezerva materiálu

Nahraď `Core.gs` a `Code.gs` v Apps Scriptu, spusť `setup` (přidá řádek „Rezerva materiálu (%)" do listu `Nastavení`) a udělej novou verzi nasazení. Na GitHub nahraj nové soubory z `web/`.
Procento se mění v Nastavení → Práce a materiál (výchozí 10 %).

## Aktualizace: mazání kategorií a focení

- Nastavení → u každé kategorie je „Smazat kategorii". Jde to jen u prázdné kategorie (bez položek); její pole se smažou s ní. Vlna a Výplň se mazat nedají.
- U fotky jsou dvě tlačítka: „📷 Vyfotit" (rovnou fotoaparát) a „🖼 Z galerie".
- Nahraď `Code.gs` v Apps Scriptu a udělej novou verzi nasazení. `setup` spouštět nemusíš. Na GitHub nahraj nové soubory z `web/`. Po nahrání může PWA na telefonu načíst novou verzi až po zavření a znovuotevření aplikace.

## Aktualizace: vlastní jednotka u nové kategorie

Při zakládání kategorie se jednotka vybere z nabídky (ks, g, kg, m, cm, ml, l, balení) nebo se napíše vlastní (1–10 znaků, začíná písmenem). „ks" zůstává na celých číslech, každá jiná jednotka umožňuje desetinná čísla a cena se zadává za celou dávku. Kategorii lze použít i ve složení produktu v její jednotce. Nahraď `Core.gs` a `Code.gs` v Apps Scriptu a udělej novou verzi nasazení (`setup` není potřeba).

## Aktualizace: naskladnění v jiné jednotce (iterace A)

- Při naskladnění i při založení položky jde vybrat jednotku množství (u vlny Kusy / Gramy / Metry). Přepočet na hlavní jednotku (klubka) se řídí hmotností a návinem položky. Cena se při jiné jednotce zadává za celou dodávku, aplikace dopočítá cenu za klubko.
- Stejné jednotky platí při výdeji a ve složení produktu.
- Další jednotky libovolné kategorie se nastavují v Nastavení → u kategorie „Další jednotky" → „＋ Přidat jednotku". Jednotka se přepočítá z číselného pole položky (kolik této jednotky je v 1 hlavní jednotce).
- Ve Sheetu je v listu `Kategorie` nový sloupec `Další jednotky` (zápis např. `g=hmotnost;m=navin`).
- Nahraď `Core.gs` a `Code.gs`, **spusť funkci `setup`** (přidá sloupec a vlně nastaví g a m) a udělej novou verzi nasazení. Na GitHub nahraj `web/`. Aplikaci na telefonu zavři a znovu otevři.

## Aktualizace: Prodeje a skutečná spotřeba (iterace B)

- Nová záložka **Prodeje** (💰): tržby, náklady (materiál) a zisk. Zisk = prodejní cena − skutečně spotřebovaný materiál, **bez práce a bez rezervy**. Filtr podle produktu (zobrazí i „Zisk z vybraného produktu"), od/do (rychlé volby Vše / Tento měsíc / Letos) a přepínač „Zobrazit i vrácené výdeje" (vrácené se do součtů nikdy nepočítají). Výdeje bez ceny jsou vidět jako „bez ceny" a do tržeb a zisku se nepočítají.
- Při **vyskladnění produktu** je sbalená sekce „Upravit skutečnou spotřebu": předvyplněno složení × počet kusů (bez rezervy), můžeš přepsat skutečně spotřebované množství v jednotce řádku (0 = nespotřebuje se). Z skladu se odečte zadané množství a náklady se spočítají z reálných dávek (FIFO).
- Rezerva materiálu už neovlivňuje odečet ani náklady výdeje, jen odhady „lze vyrobit".
- Nahraď `Core.gs` a `Code.gs` v Apps Scriptu a udělej novou verzi nasazení (`setup` není potřeba). Na GitHub nahraj `web/`, aplikaci na telefonu zavři a znovu otevři.

## Aktualizace: PDF návody k produktům (iterace C)

- V detailu produktu je nová sekce **Návody (PDF)** a tlačítko „＋ Přidat PDF". Jeden produkt může mít až 10 PDF. Název souboru se převezme z počítače.
- Největší povolený soubor je **15 MB**. Větší soubor aplikace odmítne hláškou „Soubor má … MB – velikost souboru povoluje stanovený limit 15 MB." a nic se nenahraje. Nahrát jde jen PDF.
- Soubor se na Disk ukládá beze změny (nekomprimuje se), do složky „Sklad vlny - návody", a sdílí se odkazem stejně jako fotky (kdo má odkaz, vidí ho). Ke každému PDF je „Otevřít" (nová záložka) a „Stáhnout".
- Produkt s návodem má v seznamu odznak „📄 Návod" a v detailu výrazný fialový pruh „Tento produkt má návod".
- Smazání návodu odstraní soubor z Disku i ze Sheetu; smazání produktu smaže i jeho návody.
- Nahrávání vyžaduje připojení (soubor se neukládá do fronty v telefonu). Ve Sheetu vznikne list `Návody` sám, `setup` není potřeba.
- Nahraď `Core.gs` a `Code.gs` v Apps Scriptu. Udělej novou verzi nasazení. Na GitHub nahraj `web/`, aplikaci na telefonu zavři a znovu otevři.

## Aktualizace: umístění materiálu (iterace D)

- **Seznam umístění** je v Nastavení (nahoře) a ve Sheetu v listu `Umístění` (ID + název). **První umístění je hlavní.** V aplikaci jde místo přidat, přejmenovat, posunout nahoru/dolů a smazat. Smazat jde jen prázdné umístění a vždy musí zůstat aspoň jedno. Výchozí jsou „Skříň obývák" a „Skříň ložnice".
- **Stávající zásoba** (a zásoba v umístění, které někdo ručně smaže ve Sheetu) je v umístění **Nezatříděno**. Přesuň ji v detailu položky tlačítkem **Přesunout**. Do „Nezatříděno" se nic nového přidat nedá, jde z něj jen vydávat a přesouvat.
- **Naskladnění** (i nová položka s počátečním množstvím, i přes skener): umístění je předvyplněné hlavním místem. „＋ Rozdělit do dalšího místa" rozdělí příjem do víc míst (první místo dostane zbytek množství). Cena se rozpočítá úměrně.
- **Vydání:** aplikace předvyplní první umístění v seznamu, kde množství stačí. Když v jednom místě nestačí, objeví se výzva „zbytek vezmi z:" a vybereš další místo. Uvnitř umístění se bere nejstarší dávka první (FIFO).
- **Vyskladnění produktu:** u každého materiálu je „Odkud vzít materiál" se stejným předvyplněním a možností změnit.
- **Oprava stavu** se dělá pro jedno vybrané umístění. **Přesunout** přesune množství mezi místy včetně ceny a data dávek. Detail položky ukazuje celkem i rozpis po umístěních, historie nese poznámku, odkud a kam. Množství jde zadat v libovolné jednotce položky (u vlny i v gramech). Přesun jde vrátit tlačítkem „Vrátit zpět" nebo „Vrátit poslední operaci", pokud se přesunutá zásoba mezitím nepoužila.
- Starší nedoručené požadavky z fronty v telefonu (bez umístění) se zpracují automaticky: příjem do hlavního místa, výdej podle FIFO přes všechna místa.
- Nahraď `Core.gs` a `Code.gs` v Apps Scriptu a udělej novou verzi nasazení. List `Umístění` a sloupec `Umístění` v listu `Dávky` se vytvoří sám při prvním použití (nebo spuštěním `setup`). Na GitHub nahraj `web/`, aplikaci na telefonu zavři a znovu otevři.

## Aktualizace: produkt jen s návodem a hledání ve výběrech

- **Produkt bez materiálu:** složení je nepovinné, takže jde uložit i produkt jen s návodem (PDF). Takový produkt má v seznamu „bez materiálu", tlačítko Vyskladnit se u něj nezobrazuje a server vyskladnění odmítne. Takových produktů může být víc. Po přidání materiálu se vyskladňovat dá.
- **Hledání ve výběrech:** každý výběr s víc než 8 hodnotami (například Barva, Značka) se otevře v okně s políčkem Hledat nahoře. Hledá se bez ohledu na diakritiku a velikost písmen. Možnost „＋ Nová hodnota…" zůstává vždy v seznamu.
- Nahraď `Core.gs` a `Code.gs` v Apps Scriptu a udělej novou verzi nasazení (`setup` není potřeba). Na GitHub nahraj `web/`, aplikaci na telefonu zavři a znovu otevři (cache v11).

## Aktualizace: PDF návody už při zakládání produktu

- V editoru nového produktu je sekce „Návody (PDF, nepovinné)": tlačítkem „＋ Přidat PDF" vybereš jeden nebo víc souborů (až 10, každý do 15 MB). Chybný soubor se hned odmítne s důvodem, vybraný jde odebrat křížkem.
- PDF se nahrají hned po vytvoření produktu (průběh „Nahrávám návod 1 z N…"). Když se některé nenahraje, produkt zůstane vytvořený a aplikace napíše které soubory přidat v detailu.
- Offline se produkt uloží do fronty a PDF je potřeba přidat v jeho detailu po odeslání (PDF vyžadují připojení).
- Jen frontend: v Apps Scriptu se nic nemění. Nahraj `web/`, aplikaci v telefonu zavři a znovu otevři (cache v12).

## Aktualizace: rychlé naskladnění ze seznamu

- Každá karta v záložce Sklad má vpravo tlačítko ＋ (vlastní sloupec oddělený čárou). Otevře dialog Naskladnit rovnou ze seznamu, bez otevírání detailu. Klepnutí na zbytek karty dál otevře detail.
- Dialog je stejný jako v detailu, jen datum, dodavatel a poznámka jsou sbalené pod „Další možnosti". Cena je vždy prázdná a zadává ji uživatel. Umístění je předvyplněné hlavním místem.
- Po uložení se ukáže potvrzení „Naskladněno … " s tlačítkem „Vrátit zpět" (platí asi 8 s, pak je Vrátit poslední operaci v detailu). Hledaný text a filtry v seznamu zůstanou.
- Jen frontend. Nahraj `web/`, aplikaci zavři a znovu otevři (cache v14).
- Kulaté tlačítko ＋ (nová položka) je ve Skladu vlevo dole, aby nepřekrývalo ＋ na kartách. Pod seznamem je rezerva, takže poslední karta jde vždy odrolovat nad spodní lištu.

## Aktualizace: manuál v aplikaci

- V Nastavení dole je tlačítko „📖 Zobrazit manuál“, které otevře `web/manual.pdf` v novém okně. Po prvním otevření ho uloží cache aplikace (funguje i offline, cache v15).
- Aktuální PDF je vždy ve dvou kopiích: `web/manual.pdf` (pro aplikaci) a `docs/Sklad vlny - uživatelský manuál.pdf` (pro ruční použití). Při změně aplikace se přepisují obě.

## Aktualizace: cena za celé klubko a úprava ceny dávky

- **Naskladnění části klubka:** u kategorií v kusech (vlna) se vždy zadává cena za celý 1 ks (klubko). I při zadání v gramech nebo metrech (například 50 g z 90 g) aplikace dopočítá cenu dávky poměrem. Cena za dodané množství se už zadat nedá. Staré požadavky z offline fronty (s `priceTotal`) server dál zpracuje.
- **Chybí hmotnost nebo návin:** při naskladnění v jiné jednotce se aplikace zeptá a hodnotu uloží do položky (pole Hmotnost klubka nebo Návin), pak naskladnění dokončí.
- **Úprava ceny dávky:** v detailu položky u každé dávky na skladě tlačítko „✎ Cena“ (nová akce `batchPrice`). Mění cenu zbylé zásoby a dalších výdejů. Dřívější výdeje a prodeje se nemění. Zapisuje se do Historie jako „úprava ceny“ a jde vrátit tlačítkem Vrátit poslední operaci. Funguje i pro dávky bez ceny (po Opravě stavu).
- **Nasazení:** v Apps Scriptu nahraď `Core.gs` a `Code.gs` a vytvoř novou verzi nasazení. Pak nahraj `web/` a aplikaci zavři a znovu otevři (cache v16).

## Aktualizace: co chybí na další kus

- Když z aktuální zásoby nejde vyrobit ani jeden kus produktu (lze vyrobit 0), ukáže se v seznamu produktů i v detailu červený pruh „Chybí …: mám X z Y“ (v detailu „Na další kus chybí“ se všemi položkami). Potřeba počítá s rezervou u vlny a výplně. Když jde vyrobit aspoň jeden kus, pruh se nezobrazuje.
- Jen frontend a sdílená logika (`Core.shortage`), Apps Script stačí zaktualizovat o `Core.gs`. Nahraj `web/` a aplikaci zavři a znovu otevři (cache v17).

## Aktualizace: název položky v pruhu o chybějícím materiálu

- V pruhu „Chybí …“ (seznam produktů i detail) je název ve tvaru typ + textová pole, například „Oči · zelená · oválné“. Pole „Kde je uloženo“ se tu nezobrazuje. Řádek je proklik na chybějící položku.
- Jen frontend. Nahraj `web/` a aplikaci zavři a znovu otevři (cache v19). Apps Script se nemění.
- Doplnění (v19): do názvu se přidávají i rozměry (Velikost, Šířka, Délka…), například „Oči · černá · 10 mm · kulaté“. Hmotnost klubka a návin se nepřidávají.

## Aktualizace: typ ve složení produktu a založení hodnoty z hledání

- **Složení produktu:** materiály se ve složení a nákladech, při vyskladnění produktu (Odkud vzít materiál, Skutečná spotřeba) i v historii verzí uvádějí s typem (kategorií) před názvem, například „Oči · černá · kulaté“.
- **Nová hodnota z hledání:** když se ve výběru s hledáním (například Barva) nenajde zadaný text, nabídne se nahoře tlačítko „＋ Založit „…““. Po potvrzení „Opravdu chcete založit novou hodnotu „…“?“ (Ano, založit / Ne) se hodnota uloží do seznamu (akce `listAdd`), předvybere se u položky a okno hledání se zavře. Při přesné shodě s existující hodnotou se tlačítko nenabízí.
- Jen frontend, Apps Script se nemění. Nahraj `web/` a aplikaci zavři a znovu otevři (cache v20).

## Aktualizace: rozbalovací sekce v Nastavení

- Nastavení je rozdělené do sekcí Umístění, Kategorie a pole, Seznamy hodnot, Práce a materiál a Aplikace. Každá se rozbalí a sbalí klepnutím na nadpis, rozbaleno jich může být víc najednou.
- Po otevření Nastavení je rozbalená vždy jen poslední sekce (Aplikace). Rozbalení se nepamatuje mezi návštěvami (po přepnutí na jiný panel a zpět je zase výchozí stav). Při změně uvnitř Nastavení (přidání hodnoty apod.) zůstanou sekce tak, jak jsou.
- Jen frontend, Apps Script se nemění. Nahraj `web/` a aplikaci zavři a znovu otevři (cache v21).

## Aktualizace: mazání polí a hodnot s kontrolou použití

- **Smazat pole:** v Nastavení, Kategorie a pole, je u každého pole vedle „Upravit“ tlačítko „Smazat“ s potvrzením „Smazat pole?“ (nová akce `fieldDelete`). Smaže se jen řádek pole, sloupec v listu Položky zůstane.
- **Odebrat hodnotu:** ✕ u hodnoty v Seznamech hodnot teď nejdřív zkontroluje použití.
- **Použité se nesmaže:** pole nejde smazat, když má hodnotu aspoň jedna položka, když je poslední v kategorii nebo když se používá pro přepočet jednotek. Hodnota nejde odebrat, když ji má některá položka nebo je výchozí u pole. Aplikace ukáže okno „Rozumím“ s výpisem až tří položek a počtem dalších.
- Mění se i Apps Script: v Apps Scriptu nahraď `Core.gs` a `Code.gs` a vytvoř novou verzi nasazení. Pak nahraj `web/` a aplikaci zavři a znovu otevři (cache v22).
