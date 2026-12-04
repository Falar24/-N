# Plan razvoja

Status na 2026-12-03. Ovo je plan, ne autorizacija za automatsku implementaciju.

## Potvrđeno u dosadašnjem radu
- [x] Prijava nakon povratka na stabilni kod.
- [x] Provjera da glavni trener U11 ne vidi igrače U9 (konkretan scenarij, ne potpuni audit ovlasti).
- [x] Izvješća prisutnosti s vremenskim filtrima; vlasnik potvrdio mjesečno izvješće.
- [x] Višestruke evaluacije istog igrača i grafikon ukupne ocjene kroz vrijeme; vlasnik potvrdio rad.

## Sljedeći predloženi zadatak: individualni razvoj
- [ ] Pregledati postojeći DevelopmentView i povezani API/model prije izmjena.
- [ ] Utvrditi što već postoji; predložiti minimalni opseg za prikaz tehničkih, taktičkih, fizičkih i mentalnih sposobnosti, radarski grafikon, usporedbu prve i zadnje evaluacije te razvojne ciljeve.
- [ ] Implementirati samo odobreni dio, po mogućnosti bez backend izmjena ako postojeći podaci dostaju. Testirati s demo podacima.

## Obvezno prije stvarnih podataka djece
- [ ] Uskladiti stanje migracija i konfiguracije s aktualnim kodom; istražiti prethodne auth/TLS regresije.
- [ ] Zasebno dovršiti sigurnosnu fazu 2: autentikacija, session, RBAC, izolacija škola/kategorija, RLS, TLS, tajne i sigurnost produkcijskog okruženja. Ne primjenjivati stari patch naslijepo.
- [ ] Provjeriti negativne scenarije pristupa i zaštitu osobnih podataka, zadržavanje/brisanje podataka i odvojena testna okruženja. Odobrenje vlasnika prije stvarnih podataka.

## Kasnije — prijedlozi, bez utvrđenog redoslijeda
- Unapređenje analitike i periodičnih izvješća, razvoj roditeljskog portala, optimizacija mobilnog sučelja i provjera svih korisničkih uloga.

## Organizacija rada
Codex primarni agent, Gemini alternativni agent prema kvoti, ChatGPT za koordinaciju. GitHub je izvor istine. Razvojne grane i pregled prije mergea; `develop` je opcionalan i još nije potvrđen. Pravila u AGENTS.md.
