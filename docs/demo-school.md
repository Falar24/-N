# NK Demo – demonstracijska škola

Identitet škole je `c5ca9eb5-82f8-55cb-a15e-711d84094bd6`. Skup `20261211` koristi kategoriju U11, sezonu od 1. kolovoza 2026. do 31. srpnja 2027. i jesensku polusezonu do 30. studenoga 2026. Skripte se pokreću ručno iz repozitorija. Za podatke se koriste postojeće migracije do 0010 i postojeći Supabase Auth.

## Popis zapisa

| Tablica | Broj |
| --- | ---: |
| `schools` | 1 |
| `users` | 5 |
| `auth.users` | 5 |
| `seasons` | 1 |
| `categories` | 1 |
| `season_semesters` | 1 |
| `category_evaluation_frequency` | 1 |
| `coach_category_assignments` | 2 |
| `players` | 20 |
| `player_category_history` | 20 |
| `parent_player_links` | 2 |
| `development_plans` | 20 |
| `training_sessions` | 54 |
| `training_roster_revisions` | 51 |
| `training_roster_members` | 1.020 |
| `attendance_records` | 1.017 |
| `event_discipline` | 1.283 |
| `player_evaluations` | 210 |
| `semester_baselines` | 20 |
| `periodic_player_evaluations` | 100 |
| `matches` | 25 |
| `match_appearances` | 336 |
| `tournaments` | 2 |
| `tournament_players` | 28 |

Tri evidencije prisutnosti namjerno nedostaju od 1.020 očekivanih prema potvrđenim sastavima. Tri potvrđena sudionika drugog treninga nemaju sportsku ocjenu. Dva predstojeća treninga, jedan prošli trening sa statusom `scheduled` i jedna predstojeća utakmica dopunjuju povijesni skup. Utakmice uključuju 17 odigranih redovnih susreta i sedam turnirskih susreta. Aplikacija koristi `event_discipline.expected` za poziv na redovnu utakmicu, `tournament_players` za poziv na turnir i `match_appearances.played` za potvrđeni nastup. Početne procjene nastaju iz 20 detaljnih ocjena prvog treninga putem postojećeg okidača. Tablica periodičnih procjena sadrži 80 periodičnih i 20 završnih procjena.

## Pokretanje iz GitHub Codespacesa

Koristite postojeću instalaciju ovisnosti prema pravilima repozitorija. Tajne konfigurirajte u odobrenom Codespaceu izvan repozitorija. Za autorizirano izvršavanje trebaju sljedeće varijable.

| Varijabla | Namjena |
| --- | --- |
| `DEMO_SUPABASE_PROJECT_REF` | Očekivani identifikator projekta, provjeren u Supabase Dashboardu. |
| `SUPABASE_URL` | Podržani Auth endpoint istog projekta. |
| `SUPABASE_SERVICE_ROLE_KEY` | Postojeći poslužiteljski ključ za Supabase Auth Admin. |
| `DEMO_ADMIN_DATABASE_URL` | Postojeća vlasnička PostgreSQL veza za isti projekt. Koristi se direct endpoint ili Supabase session pooler na portu 5432. |
| `DEMO_PASSWORD_1` do `DEMO_PASSWORD_5` | Zasebne lozinke s najmanje 16 znakova za račune koje tek treba stvoriti, redom iz tablice ispod. |

Skripte koriste istu PostgreSQL sesiju za zaključavanje, čitanje kataloga, provjeru manifesta i poslovnu transakciju. Zaključavanje sesije ostaje aktivno tijekom poziva Auth Admin API-ja. Ručno kopiranje SQL-a u SQL Editor ne prenosi to zaključavanje na Auth korak. Vlasnička veza koristi postojeću vjerodajnicu i provjerava TLS certifikat. Ako Codespace ne može koristiti direct endpoint, koristite postojeći session pooler. Transakcijski pooler nije prikladan za zaključavanje sesije.

## Plan, provjera i popunjavanje

Skripta zadano radi dry-run. Izvanmrežni pregled daje planirane količine. Mrežni pregled dodatno provjerava projekt, vlasničku ulogu, katalog, Auth identitete, kolizije, strane ključeve i postojeće retke. Mrežni pregled koristi sesijske privremene tablice i poništava transakciju.

```bash
./node_modules/.bin/tsx scripts/seed-demo-school.ts --dry-run --offline
./node_modules/.bin/tsx scripts/seed-demo-school.ts --dry-run --offline --manifest > /tmp/nk-demo-manifest.json
./node_modules/.bin/tsx scripts/seed-demo-school.ts --dry-run --date=2026-12-11
```

U primjerima zamijenite datum stvarnim datumom u zoni Europe/Zagreb i zabilježite ga kao datum manifesta. Bez parametra `--date` koristi se današnji datum u Zagrebu. Valjan je raspon od 1. prosinca 2026. do 27. srpnja 2027., koji omogućuje dovršeni povijesni skup i buduće aktivnosti unutar iste sezone. Ponovno pokretanje i uklanjanje trebaju isti datum manifesta i istu verziju koda. Izvanmrežni JSON sadrži determinističke identifikatore poslovnih redaka i definicije pet računa. Supabase dodjeljuje Auth identifikatore, koje mrežna provjera utvrđuje prema adresi, ulozi, rezerviranom UUID-u u administratorskim metapodacima i podudarnosti između PostgreSQL-a i Auth Admin API-ja.

Nakon odobrenja stvarnog izvršavanja i uspješnog dry-runa:

```bash
./node_modules/.bin/tsx scripts/seed-demo-school.ts --apply \
  --date=2026-12-11 --confirm="${DEMO_SUPABASE_PROJECT_REF}/c5ca9eb5-82f8-55cb-a15e-711d84094bd6"
```

## Prijava

| Varijabla lozinke | Korisnik | Uloga |
| --- | --- | --- |
| `DEMO_PASSWORD_1` | `nk-demo-2026-admin@example.com` | Školski administrator |
| `DEMO_PASSWORD_2` | `nk-demo-2026-trener@example.com` | Glavni trener |
| `DEMO_PASSWORD_3` | `nk-demo-2026-pomocnik@example.com` | Pomoćni trener |
| `DEMO_PASSWORD_4` | `nk-demo-2026-roditelj1@example.com` | Roditelj Tina |
| `DEMO_PASSWORD_5` | `nk-demo-2026-roditelj2@example.com` | Roditelj Eme |

Za prijavu u redovni obrazac aplikacije koristite odgovarajuću adresu i lozinku pohranjenu u odobrenom spremištu tajni. Adrese `example.com` služe kao fiktivni identifikatori za prijavu.

## Ponovno pokretanje, uklanjanje i oporavak

```bash
./node_modules/.bin/tsx scripts/remove-demo-school.ts --dry-run --date=2026-12-11
./node_modules/.bin/tsx scripts/remove-demo-school.ts --apply \
  --date=2026-12-11 --confirm="${DEMO_SUPABASE_PROJECT_REF}/c5ca9eb5-82f8-55cb-a15e-711d84094bd6"
```

- Nepromijenjeni postojeći skup prolazi seed bez ponovnog upisa. Promjene i dodatni zapisi nastali tijekom demonstracije zaustavljaju automatsko uklanjanje. Izlaz navodi tablicu i broj pronađenih redaka. Zasebno pregledajte i odobrite postupanje s tim zapisima prije ponovnog pokušaja.
- Uklanjanje briše poslovne retke po provjerenom primarnom ključu i punoj podudarnosti s manifestom u jednoj transakciji. Članovi sastava brišu se prije revizija. SQL provjerava ulazne strane ključeve u katalogu, uključujući veze iz drugih shema, prije mogućeg kaskadnog brisanja.
- Nakon neuspjelog popunjavanja pokrenite dry-run s izvornim datumom. Prepoznati Auth računi mogu ostati nakon pogreške SQL-a. Seed nastavlja s nedostajućim računima. Remove provjerava da poslovnih zapisa više nema, ponovno provjerava pripadnost računa i čisti preostale putem Auth Admin API-ja.
- Nakon neuspjelog Auth uklanjanja ponovite dry-run i remove s istim datumom. Izostanak već uklonjenog računa nakon poslovnog brisanja očekivan je pri oporavku. Kod pogreške identiteta, veze s drugom školom ili nesklada sheme postupak staje radi zasebne provjere.
- Mrežni pregled i izvršavanje uzimaju kratkotrajna zaključavanja koja mogu odgoditi aplikacijske upise. Pristup zaključavanju prekida se nakon dvije sekunde čekanja. Izvodite odobreno izvršavanje izvan prometnog termina.

Automatizirana provjera koristi memorijski repozitorij i simulirani PostgreSQL klijent. Stvarna PostgreSQL transakcija, Auth pozivi i produkcijska prijava ostaju za zasebno odobrenu provjeru.
