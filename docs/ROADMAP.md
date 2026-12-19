# Plán dalších úprav (dohodnuto 19. 12. 2026)

Pořadí: **A** naskladnění v jiné jednotce (hotovo) → **B** záložka Prodeje (hotovo) → **C** PDF návody (hotovo) → **D** umístění materiálu (hotovo).
Po každé iteraci nasazení a vyzkoušení.

## A – naskladnění v jiné jednotce (hotovo)
- Platí pro všechny kategorie, které mají víc jednotek. Přepočet jako u klubka: číselné pole položky říká, kolik další jednotky je v 1 hlavní jednotce.
- Cena u jiné jednotky = cena celé dodávky.

## B – záložka Prodeje
- Zisk = prodejní cena − skutečně spotřebovaný materiál (bez práce a bez rezervy).
- Při výdeji produktu jde upravit skutečně spotřebované množství každého materiálu; výchozí je množství ze složení × počet kusů. Odepíše se a do nákladů započítá skutečné množství.
- Součty: tržby, náklady (materiál), zisk. Výdeje bez ceny jsou v seznamu s označením „bez ceny" a do zisku se nepočítají.
- Seznam všech prodaných kusů, filtr podle produktu (zisk z vybraného produktu) a nepovinný filtr podle období.

## C – PDF návody
- K produktu, může jich být víc. Limit 15 MB na soubor, hláška při překročení. Ukládá se na Disk beze změny (bez komprese).
- Odkaz „kdokoli s odkazem" jako u fotek. V aplikaci výrazný štítek „má návod". Před realizací grafický návrh.

## D – umístění
- Seznam umístění v listu Sheetu (ID + název, první = hlavní, jde upravovat a přeskládat). Výchozí: Skříň obývák, Skříň ložnice. Neprázdné místo nejde smazat, prázdné ano.
- Stávající zásoba je v „Nezatříděno"; přesun mezi místy tlačítkem.
- Příjem: umístění povinné, jde rozdělit do více míst. Výdej: povinné aspoň jedno místo, jde víc; při nedostatku v místě aplikace upozorní a zeptá se, odkud vzít zbytek.
- Výdej produktu: seznam materiálů, u každého předvyplněné místo. Oprava stavu platí pro jedno vybrané místo.
- Přehled položky: celkem + rozpis po místech.

## Interní TODO / nápady
- Limit velikosti PDF návodu (teď pevně 15 MB v `Core.MAX_MANUAL_BYTES`): případně udělat nastavitelný v configu (Nastavení / list `Nastavení`) se pevným stropem. Podmínka: ověřit v praxi, co Apps Script při nahrání ~20 MB (base64) vůbec unese.
- Poznámka „Má návod" s odkazem přímo v okně Vyskladnit produkt (zatím vynecháno).
- Přejmenování PDF návodu / vlastní název při nahrání (zatím název podle souboru).
