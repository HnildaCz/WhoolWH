# Sklad vlny – Krok 2: Produkty a kalkulačka (návrh ke schválení)

Navazuje na krok 1 (sklad). Nic z kroku 1 se nemění, jen se rozšiřuje dialog „Vydat" u vlny o metry.

## 1. Co je produkt
Produkt je výrobek složený z položek skladu. Může obsahovat cokoli ze skladu: vlnu, oči, háčky, výplň, krabičky, obálky.
Součástí produktu je i věc, která odchází se zákazníkem (např. balíček „udělej si sám": materiál, návod, háček, obal).
Háček v produktu se při vyskladnění proto odepisuje ze skladu jako každý jiný materiál.

Pole produktu:
- název (povinný)
- fotky, max. 5 (každá zmenšená na max. 1000 px JPEG, ukládá se do Drive jako u položek)
- poznámka (nepovinné volné pole)
- složení: seznam řádků „položka skladu + množství"
- práce: počet hodin a hodinová sazba
- ID ve tvaru `PR-0001` (ID se nikdy nepoužije znovu)

## 2. Množství ve složení
- Vlna: zadává se v klubkách (i desetinných), gramech nebo metrech. Převod: g = ks × hmotnost klubka, m = ks × návin.
- Ostatní kategorie: v jejich jednotce (ks, u výplně g).
- Množství se ukládá tak, jak bylo zadáno (hodnota + jednotka) a přepočítává se při každém výpočtu podle aktuální hmotnosti a návinu dané vlny.
- Stejné měrné jednotky (ks / g / m) přibudou do dialogu „Vydat" u vlny ve skladu.

## 3. Kalkulačka ceny
- Cena materiálu = množství × průměrná cena dávek, které jsou aktuálně skladem (stejný výpočet jako „Průměrná nákupní cena" v detailu položky).
- Když je stav položky 0, použije se cena poslední dávky. Když položka nikdy neměla cenu, řádek se označí „bez ceny" a do součtu se nezapočítá (celkový součet se označí jako neúplný).
- Cena práce = hodiny × hodinová sazba. Výchozí sazba je v Nastavení, u produktu ji lze přepsat.
- Náklady produktu = materiál + práce. Zobrazí se rozpis po řádcích a celkem. Vše v Kč s DPH.
- Kalkulačka je jen výpočet. Samotné vytvoření nebo úprava produktu nic ze skladu neodečítá.

## 4. Vyskladnění produktu
- Tlačítko „Vyskladnit" v detailu produktu: zadáš počet kusů (1 i víc najednou) a nepovinnou prodejní cenu za 1 kus (Kč, s DPH).
- Spotřeba = složení × počet kusů, odepsáno z dávek metodou FIFO (stejně jako běžný výdej).
- Když by některé položky nestačilo, výdej se zablokuje a ukáže se seznam chybějících položek s kolik chybí. Nic se neodepíše částečně.
- Výdej je jedna operace: buď projde celý, nebo vůbec.
- Do historie se zapíše záznam s názvem produktu, počtem kusů, náklady v době výdeje, prodejní cenou (pokud byla zadána) a odepsané položky jako běžné pohyby skladu.
- Vyskladnění produktu jde vrátit zpět stejně jako ostatní operace.

## 5. Přehled produktů
- Seznam produktů s fotkou, názvem, aktuálními náklady (materiál, práce, celkem), počtem vyrobitelných kusů ze současného skladu a hledáním.
- Detail produktu: fotky, složení s cenou po řádcích, náklady, tlačítka Vyskladnit, Upravit, Klonovat, Historie.
- Žádné souhrnné statistiky prodeje v tomto kroku (nezavádí se).

## 6. Kolik kusů lze vyrobit
Pro produkt se spočítá, kolik kusů se dá vyskladnit z aktuálního skladu (minimum přes všechny řádky). Zobrazuje se v detailu i v seznamu.

## 7. Klon
- „Klonovat" vytvoří nový produkt se stejným složením, kde lze před uložením změnit položky (např. jinou barvu vlny), množství i hodiny.
- Do klonu lze vybrat i položky s nulovým stavem.
- Klon je normální nový produkt (nová ID, žádná historie originálu).

## 8. Duplicity
Dva produkty se stejným složením (stejné položky a stejná množství) nejsou povolené. Při pokusu se zobrazí chyba s odkazem na existující produkt.
Stejný název u dvou produktů povolený je (pokud se liší složením).

## 9. Historie verzí a log
- Při každé úpravě produktu (název, složení, hodiny, sazba) se uloží předchozí verze. V detailu je „Historie verzí" s časem a změnou.
- Log vyskladnění produktu: kdy, kolik kusů, náklady, prodejní cena. Zobrazí se v detailu produktu.

## 10. Smazání produktu
Smazání produktu je potvrzovaný krok. Produkt se odstraní ze seznamu, historie vyskladnění ve Sheetu zůstane. Položky skladu se tím nemění.

## 11. Data ve Sheetu
Nové listy: `Produkty`, `Složení`, `Verze produktů`, `Výdeje produktů`. Jedna věc na řádek, sloupce čitelné i bez apky.
Foto produktu se ukládá do složky v Drive jako u položek.

## 12. Testy
Rozšíření unit a integračních testů (výpočet ceny, převod g/m/ks, FIFO při vyskladnění, blokace při nedostatku, duplicity, klon, verze, zpětné vrácení) a test v prohlížeči pro hlavní postupy.

## 13. Potvrzená rozhodnutí
1. Produkt má nepovinné pole „poznámka".
2. Hodinová sazba je jedna v Nastavení, u produktu ji lze přepsat.
3. Složení produktu se nemění, když se později změní hmotnost nebo návin vlny. Uložené množství (např. 30 m) zůstává přesně takové, jaké bylo zadáno.
   Mění se jen přepočet na klubka při výdeji a ceně (30 m z klubka s návinem 100 m = 0,3 ks, dříve při 60 m = 0,5 ks).
   Množství zadané v klubkách (např. 0,5 ks) zůstává 0,5 ks.

## 14. Dodatek: rezerva materiálu (vlna, výplň)
Na každý kus produktu se u vlny a výplně počítá o procento navíc (výchozí 10 %, nastavuje se v Nastavení). Platí jen pro tyto kategorie; oči, háčky, krabičky a obálky zůstávají přesně.
- **Náklady:** množství vlny a výplně se při výpočtu ceny zvětší o rezervu.
- **Počet vyrobitelných kusů:** potřeba vlny a výplně na kus se zvětší o rezervu, výsledek se vždy zaokrouhlí dolů na celé kusy.
- **Odpis ze skladu při vyskladnění:** zůstává přesný podle složení (bez rezervy).
- Náklady zapsané při vyskladnění do listu `Výdeje produktů` už rezervu obsahují.
- Rezerva se ukládá v listu `Nastavení` (řádek „Rezerva materiálu (%)"). Když řádek chybí, platí 10 %.

## 15. Dodatek: skutečná spotřeba a prodeje (iterace B)

Platí místo části oddílu 14: rezerva materiálu ovlivňuje pouze odhady („lze vyrobit"), nikoli snapshot výdeje ani odečet. Výdej produktu odečte složení × kusy, případně uživatelem upravenou skutečnou spotřebu (`actual`). Materiál se oceňuje reálnými FIFO dávkami; snapshot (`Výdeje produktů`) obsahuje Materiál/ks, Náklady celkem (= materiál + práce × kusy) a detail `{complete, edited, materialTotal, lines}`. Akce `sales` vrací výdeje; `Core.salesSummary` počítá tržby, náklady materiálu a zisk (bez práce), vrácené mimo součty, výdeje bez ceny zvlášť.
