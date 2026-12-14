# Football Academy Manager (ŠN)

## Namjena
Web aplikacija za više nogometnih škola, njihove trenere i roditelje: evidencija igrača, treninga, prisutnosti, evaluacija, individualnog razvoja, utakmica i izvješća. Podaci škola moraju biti međusobno izolirani. Sučelje treba biti responzivno za mobitel, tablet i računalo.

## Okruženje
- GitHub: https://github.com/Falar24/-N
- Vercel: https://sn-app-three.vercel.app
- Supabase: projekt `football-academy-manager-test` (naziv prema dosadašnjem radu; provjeriti stvarno okruženje prije povezivanja).
- React 19, TypeScript, Vite, Tailwind CSS, Express, PostgreSQL, Supabase Auth i RLS. U repozitoriju postoji i Gemini integracija; promjena razvojnog AI alata ne zahtijeva promjenu aplikacijskog AI modula.

## Struktura
- `src/client/components/`: prikazi Dashboard, School, Users, Categories, Players, Trainings, Attendance, Performance, Development, Matches, Analytics, Reports, ParentPortal, Settings i Login.
- `src/client/i18n/translations.ts`: prijevodi sučelja.
- `src/server/routes/api.ts`: API; `src/server/security/`: autentikacija; `src/server/middleware/`: sigurnosni middleware.
- `src/server/db/`: repository sučelje, PostgreSQL i in-memory implementacije, konfiguracija, migracije i seed. Postojanje in-memory implementacije nije dopuštenje za produkcijski fallback.
- `supabase/migrations/`: SQL migracije; u pregledanoj stabilnoj arhivi 0001–0004. Prema povijesti rada 0005 je primijenjena na udaljenoj bazi tijekom sigurnosne faze 2; stvarno stanje treba uskladiti i provjeriti prije daljnjih migracija.
- `tests/`: automatizirani testovi. `backups/`: povijesne kopije, ne aktivni kod.

## Uloge i model podataka
SUPERADMIN, SCHOOL_ADMIN, HEAD_COACH, ASSISTANT_COACH, PARENT. Ovlasti se provjeravaju na serveru prema školi, kategoriji i vezi s igračem, ovisno o ulozi i operaciji. Točna pravila provjeriti u aktualnom kodu. Model obuhvaća škole, korisnike, kategorije, igrače, sezone, treninge, prisutnost, evaluacije, razvojne planove i utakmice. Povijest igrača i sezona ne smije se izgubiti pri promjeni kategorije.

## Naredbe
`npm ci` ako postoji usklađen lockfile; `npm run dev`, `npm run lint` (TypeScript), `npm run build`, `npm test`. `npm run db:migrate` i `npm run db:seed` samo uz izričito odobrenje i provjereno neprodukcijsko okruženje.

## Trenutna referenca
Arhiva taga `stable-2026-12-03` pregledana je pri izradi dokumentacije, kao i patch grafikona napretka. Vlasnik je potvrdio rad grafikona nakon objave. Aktualni udaljeni HEAD i stanje baze nisu neovisno provjereni. Pravila rada: AGENTS.md; plan: ROADMAP.md; povijest: CHANGELOG.md.

## Demonstracijska škola

Škola i računi za NK Demo kreiraju se kroz postojeće sučelje. Izvanmrežni generator veže sportske podatke uz taj identitet i priprema transakcijske pakete za SQL Editor. [Upute](docs/demo-school.md)

## Analitika i izlazni dokumenti

- Stopa prisutnosti koristi poznate ishode. Pokrivenost koristi očekivane ishode iz potvrđenog ili pouzdano rekonstruiranog sastava. Odsutnost zapisa prikazuje se kao nepoznat ishod.
- Dashboard uspoređuje početnu evaluaciju s posljednjom usporedivom evaluacijom po igraču među svim izvorima. Napredna analitika i izvješća navode izvor i skup igrača.
- Analitika i generator izvješća dijele zaglavlje i pravila A4 ispisa. Pejzažni ispis široku tablicu prikazuje u cijelosti, a portretni dijeli stupce u cjeline s ponovljenim identitetom. Numeriranje ovisi o podršci preglednika za CSS rubne okvire. Ako preglednik ipak dodaje URL, datum ili vlastito zaglavlje, u njegovu dijalogu ispisa isključuje se opcija zaglavlja i podnožja.
- CSV zadržava lokalizaciju i postojeći razdjelnik pojedinog izvoza. Excel zadržava numeričke tipove, uz zaseban prikaz postotaka.

- Portretni ispis napretka ponavlja kategoriju, sezonu, polusezonu i izvor evaluacije u svakoj skupini stupaca. Ako se identifikacijske vrijednosti ponavljaju, ispis dodaje redni broj retka u svakoj skupini. Zaglavlja sekcija ostaju s opisom i početkom sadržaja, a dugačke tablice nastavljaju se preko stranica.
- Dashboard i osnovni pregled Analitike prikazuju predznak i najviše dvije decimale napretka. Oznaka opisuje prosjek promjena od početne do posljednje usporedive evaluacije po igraču među svim izvorima.

## Višestruke škole i korisničke uloge

Faza 0B.1 priprema inventar, ručni audit i plan prijelaza na jedan globalni račun s više članstava i uloga. Aplikacija još koristi postojeći model jedne škole i uloge po računu. Planirane ovlasti, pozivi, sesije, dvije etape objave i preduvjeti dokumentirani su u [tehničkom nacrtu](docs/multi-school-multi-role-design.md).

Završni nalazi 0B.1 bilježe PostgreSQL 17.12, uredne veze identiteta, ručno primijenjene migracije bez evidencije te pronađeni izvornik 0005 izvan aktivnog niza. [Tehnički nacrt](docs/multi-school-multi-role-design.md#završni-produkcijski-nalazi-faze-0b1) razdvaja potvrđene postavke od provjera koje još blokiraju zatvaranje faze.

Završni migracijski presjek potvrđuje povijesno izvršenje 0005 prema potvrdi vlasnika, uz zaseban status današnje sheme. Izvorna 0005 arhivirana je izvan aktivnih migracija. Lokalna 0B.2 tehnički je spremna za početak nakon odobrenja. Uspostava produkcijske evidencije i aktivacija imaju odvojene uvjete. [Migracijski presjek](docs/multi-school-multi-role-design.md#završni-migracijski-presjek-0b1)

Faza 0B.2 lokalno dodaje pripremne tablice i transakcijski prijenos u migracijama 0011 i 0012. Naslijeđena aplikacija i dalje određuje ovlasti. Aktivacija, konačno usklađivanje izvora, produkcijska migracijska evidencija i kompatibilnost paketa za uklanjanje NK Demo zahtijevaju zasebne provjere. [Implementacija 0B.2](docs/multi-school-multi-role-design.md#implementirana-lokalna-faza-0b2)

Faza 0B.3 lokalno uvodi Supabase autentifikaciju povezanu preko Auth UUID-a i jedan verzionirani kontekst po radnoj sesiji. Ovaj način rada zahtijeva serversku lokalnu aktivaciju. Poslovni moduli ostaju na postojećem načinu rada do njihove zasebne prilagodbe. [Implementacija 0B.3](docs/multi-school-multi-role-design.md#implementirana-lokalna-faza-0b3)

Faza 0B.4 djelomično je izvedena kao lokalni pilot za profil škole, sezone i kategorije, uz transakcijski kontekst i zasebnu PostgreSQL ulogu. Ostali poslovni putovi ostaju blokirani u novom načinu rada. [Inventar ruta i repozitorija](docs/multi-school-business-inventory.md)

Lokalna podfaza 0B.4.2 proširuje novo sučelje API-ja na administraciju škola, sezone, polugodišta, kategorije i matične podatke igrača. Kreiranje škole i dodjele trenera čekaju 0B.5. Ostale sportske rute ostaju blokirane prema podfazama u [tehničkom nacrtu](docs/multi-school-multi-role-design.md#0b4--redoslijed-lokalnih-podfaza).

Lokalna podfaza 0B.4.3 prilagođava treninge, potvrđene popise, prisutnost i verzije pravila. Disciplinske rute dopuštaju samo treninge. [Aktualni inventar](docs/multi-school-business-inventory.md)

Lokalna podfaza 0B.4.4 obuhvaća performanse, početne i periodične evaluacije te individualne razvojne planove. Pregled napretka filtrira zapise prema njihovoj školi, sezoni i povijesnoj kategoriji. Rute za evaluaciju utakmica i turnira te zbirni pregled ocjena čekaju 0B.4.5. [Aktualni inventar](docs/multi-school-business-inventory.md)

Lokalna podfaza 0B.4.5 uključuje utakmice, turnire, evaluacije događaja i zbirnu evidenciju ocjena. [Aktualni inventar](docs/multi-school-business-inventory.md)

Podfaza 0B.4.6 lokalno primjenjuje poslovni kontekst na Dashboard, analitiku i izvješća. Svaki izvoz ponovno provjerava ovlasti. SUPERADMIN vidi zbirni Dashboard. [Inventar ruta](docs/multi-school-business-inventory.md)

Lokalna podfaza 0B.4.7 veže roditeljski portal i izvoze uz aktivnu roditeljsku ulogu i poveznice u odabranoj školi. Zbirni brojači koriste globalne uloge i školska članstva. [Inventar ruta](docs/multi-school-business-inventory.md)

Podfaza 0B.4.8 lokalno učvršćuje runtime provjere, povijest discipline i roditeljske projekcije. Četiri rute upravljanja školama i korisnicima čekaju 0B.5. [Tehnički pregled](docs/multi-school-multi-role-design.md#0b48--konsolidacija-i-spremnost-za-0b5)
