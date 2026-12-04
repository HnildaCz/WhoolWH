# Sklad vlny – Krok 3: Čtečka čárových kódů (návrh ke schválení)

Navazuje na kroky 1 a 2. Nepovinná funkce: vše, co jde skenem, jde pořád i ručně (pole EAN, vyhledávání).
Generování a tisk štítků je mimo rozsah.

## 1. Kde se skenuje
1. **Hledání ve skladu:** tlačítko 📷 u vyhledávacího pole na obrazovce Sklad. Po skenu se otevře detail položky s tímto EAN.
2. **Formulář položky:** tlačítko 📷 u pole EAN při zakládání i úpravě. Naskenovaný kód se vyplní do pole. Pokud už EAN patří jiné položce, platí stávající kontrola duplicit (chyba a odkaz na existující položku).
3. **Rychlé naskladnění a výdej:** na obrazovce Sklad dvě tlačítka „📷 Naskladnit" a „📷 Vydat". Sken otevře rovnou dialog Naskladnit / Vydat pro nalezenou položku (pak se zadá množství).
4. **Složení produktu:** ve výběru položky (editor produktu) tlačítko 📷. Sken vybere položku s daným EAN jako řádek složení.

## 2. Neznámý EAN
- Při hledání a při rychlém naskladnění: nabídne se založení nové položky s předvyplněným EAN (dialog „EAN není ve skladu: Založit novou položku / Zrušit").
- Při rychlém výdeji a ve složení produktu se jen oznámí „Položka s tímto EAN není ve skladu" (nová položka se zde zakládat nenabízí, protože nedává smysl vydávat nebo skládat něco, co ve skladu není).

## 3. Chování skeneru
- Otevře se přes celou obrazovku s živým obrazem kamery, rámečkem a tlačítkem Zrušit.
- Čte jeden kód, zavře se a vrátí se do apky na místo, odkud byl spuštěn (žádné nepřetržité skenování).
- Při úspěšném skenu krátká vibrace (pokud ji zařízení umí).
- Používá zadní kameru. Vyžaduje povolení kamery a HTTPS (GitHub Pages ho má).
- Když je kamera zamítnutá nebo nedostupná, ukáže se srozumitelná zpráva a EAN lze zadat ručně.
- Čte jen běžné čárové kódy EAN-13, EAN-8, UPC-A a UPC-E. QR a další typy ne.

## 4. Technické řešení
- Pokud prohlížeč podporuje `BarcodeDetector` (Chrome na Androidu), použije se ten.
- Jinak záložní knihovna ZXing, která se uloží přímo do repozitáře (`web/`), aby apka nezávisela na cizím serveru a fungovala i bez dalšího stahování. Service worker ji zahrne do cache.
- Skener se načítá až při prvním použití, aby se běžné otevření apky nezpomalilo.
- Backend se nemění. EAN je už uložen u položky a dosavadní kontrola duplicit platí.

## 5. Porovnání EAN
UPC-A (12 číslic) čtečka často hlásí jako EAN-13 s nulou na začátku. Při hledání proto platí: EAN se porovnává bez úvodních nul (`0123456789012` = `123456789012`). Uložená hodnota se nemění, uloží se tak, jak ji zadá nebo naskenuje uživatel. Totéž platí pro kontrolu duplicit EAN (nová položka s EAN lišícím se jen úvodními nulami se bere jako duplicita).

## 6. Testy
- Unit testy: normalizace a porovnání EAN, nalezení položky podle EAN, duplicita s úvodními nulami.
- Test v prohlížeči s falešnou kamerou (Chrome přehrává zdrojové video s čárovým kódem): hledání, vyplnění EAN, rychlé naskladnění/výdej, složení produktu, neznámý EAN, zamítnutá kamera.
- Skutečnou kameru telefonu mohu ověřit jen přes falešný obraz. Funkce na tvém Androidu (rychlost čtení, světlo, ostření) je první reálný test u tebe.

## 7. Potvrzená rozhodnutí
1. Technické řešení je stejné jako ve Scanner App (`BarcodeDetector` a záložní ZXing uložený v repozitáři). Čtení je z ní převzaté: čte se jen oblast v rámečku, plynulé ostření, baterka.
2. Při výdeji a ve složení produktu se u neznámého EAN jen oznámí chyba (bod 2).
3. EAN se porovnává bez úvodních nul (bod 5).
