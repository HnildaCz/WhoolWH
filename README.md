# Sklad vlny

Sklad háčkovacích potřeb (vlna, oči, háčky, výplň, krabičky, obálky). Webová apka (PWA) pro mobil i počítač,
data v Google Sheetu, backend v Google Apps Script. Vše zdarma.

- `web/` – frontend (GitHub Pages)
- `backend/` – Apps Script (`Core.gs` + `Code.gs`)
- `shared/core.js` – sdílená logika; po změně spusť `npm run sync`
- `tests/` – unit a integrační testy (`npm test`), test v prohlížeči (`npm run test:browser`)
- `docs/SPEC-KROK-1.md` – specifikace
- `NAVOD.md` – postup nasazení

Repozitář neobsahuje heslo ani adresu API. Heslo se nastavuje v `Code.gs` (konstanta `PIN`) přímo v Apps Scriptu
a adresa API se zadává v apce při přihlášení.
