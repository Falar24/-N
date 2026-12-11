# NK Demo – demonstracijska škola

Škola koristi UUID koji dodijeli postojeće sučelje. Skup `20261211` koristi kategoriju U11, sezonu od 1. kolovoza 2026. do 31. srpnja 2027. i jesensku polusezonu do 30. studenoga 2026. Za rad su potrebni postojeća aplikacija, pristup SQL Editoru odabranog projekta i lokalni Node.js s postojećim ovisnostima repozitorija. SQL paketi ne traže zasebnu PostgreSQL vezu, lozinku baze ni Auth ključ.

## Popis zapisa

Škola, pet aplikacijskih korisnika i pet Auth računa postoje prije izvoza. Tablica uključuje te identitete kao preduvjete te sportsku sezonu koja se dodaje uz početnu sezonu.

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

## 1. Otvorite školu i račune

1. Kao `SUPERADMIN` u modulu Škola izradite školu s nazivom **NK Demo – demonstracijska škola** i kratkim nazivom **NK Demo**. U istom obrascu dodajte početnog školskog administratora.
2. U novoj školi, kroz modul Korisnici, otvorite još četiri računa. Ostavite dodjele kategorije i veze s igračima praznima. Paket ih popunjava nakon kreiranja U11 i igrača.
3. Provjerite jesu li škola i računi aktivni. Zabilježite aplikacijski UUID škole iz rezultata kreiranja ili ga očitajte SELECT upitom u odobrenom SQL Editoru. Nemojte ručno mijenjati zadanu sezonu `2026/27`, `is_demo` ili veze računa.

| Prijava | Uloga |
| --- | --- |
| `nk-demo-2026-admin@example.com` | Školski administrator |
| `nk-demo-2026-trener@example.com` | Glavni trener |
| `nk-demo-2026-pomocnik@example.com` | Pomoćni trener |
| `nk-demo-2026-roditelj1@example.com` | Roditelj Tina |
| `nk-demo-2026-roditelj2@example.com` | Roditelj Eme |

Lozinke unesite kroz postojeći obrazac i sačuvajte u odobrenom spremištu tajni. Ako sučelje javi pogrešku tijekom kreiranja, prvo provjerite jesu li korisnik i pripadajući Auth identitet uspješno povezani. Početni administrator mora imati ispravan UUID škole i u Auth metapodacima.

## 2. Prikupite i izvezite manifest

1. U Supabase Dashboardu provjerite referencu projekta. Otvorite SQL Editor tog projekta pod postojećom administrativnom ulogom `postgres`.
2. U kopiji [collect-demo-school.sql](../scripts/collect-demo-school.sql) zamijenite `REPLACE_PROJECT_REF` i `REPLACE_SCHOOL_UUID` potvrđenim vrijednostima. Ako UUID nije prikazan u aplikaciji, pročitajte ga u SQL Editoru preko točne adrese početnog administratora i potvrdite naziv i kratki naziv povezane škole. Sam naziv škole nije dovoljno sidro.
3. Pokrenite cijelu kopiju upita. Ona otvara read-only transakciju, očitava identitete i zabilježi datum prema `Europe/Zagreb`. Ako rezultat nema jedan redak s popisom točno pet računa, zaustavite se i provjerite identitete.
4. Izvezite vrijednost iz stupca `manifest` kao jedan JSON objekt, primjerice u lokalnu datoteku `/tmp/nk-demo-identity.json`. Datoteka sadrži identifikatore računa bez vjerodajnica. Koristite je izvan repozitorija.
5. U checkoutu grane s generatorom pokrenite sljedeću naredbu. Odredišna mapa mora biti nova.

```bash
./node_modules/.bin/tsx scripts/generate-demo-school-sql.ts   /tmp/nk-demo-identity.json /tmp/nk-demo-sql
```

Izvoz daje `manifest.json`, `seed.sql`, `remove.sql`, `seed-transaction-test.sql` i `remove-transaction-test.sql`. Sačuvajte datoteke iz iste generacije. Operativni datum ostaje isti za ponovljena izvršavanja i uklanjanje. Prozor od 1. prosinca 2026. do 27. srpnja 2027. ostavlja dovoljno vremena unutar sezone za predstojeće aktivnosti i rokove. Ako je datum izvan tog prozora, generator prekida izvoz.

## 3. Pregled i popunjavanje

1. U zaglavlju generiranog `seed.sql` usporedite referencu projekta i UUID s odabranim projektom i potvrđenom školom. SQL provjerava identitete i sadržaj manifesta u odabranoj bazi. U kopiji baze s istim identitetima odabir projekta u Dashboardu i dalje je nužan.
2. Zalijepite cijeli `seed.sql` u SQL Editor. S početnim `confirmation = 'DRY_RUN'` paket provjerava sve preduvjete, zaključava tablice i koristi privremene tablice. Izlaz prikazuje planirane i zatečene količine. Poslovni retci ostaju nepromijenjeni.
3. Kad imate odobrenje za popunjavanje, u deklaraciji `confirmation CONSTANT text` unesite točno `REFERENCA_PROJEKTA/UUID_ŠKOLE/SEED`, koristeći vrijednosti iz zaglavlja datoteke. Pokrenite cijeli paket. Provjere se ponavljaju pod zaključavanjem prije izmjena.
4. Provjerite U11, dodjele trenera i roditelja, Dashboard, Analitiku i Izvješća kroz aplikaciju.

Paket postavlja postojeći atribut `schools.is_demo` na `true` i staru sezonu zadržava uz isključenu oznaku tekuće sezone. Generirana sezona postaje tekuća u istoj transakciji. Postojeći atribut `is_demo` ne određuje autentikaciju ni uloge. Ponovljeni SEED prihvaća već upisani skup samo ako u cijelosti odgovara istom manifestu.

## 4. Uklanjanje i deaktivacija

1. Upotrijebite `remove.sql` iz istog izvoza. Potvrdite projekt i UUID u zaglavlju te pokrenite cijelu datoteku u načinu `DRY_RUN`.
2. Ako pregled odgovara očekivanju i uklanjanje je odobreno, u deklaraciju `confirmation CONSTANT text` unesite `REFERENCA_PROJEKTA/UUID_ŠKOLE/REMOVE` i pokrenite cijelu datoteku.
3. Paket briše samo potpune podudarnosti s manifestom, u obrnutom redoslijedu ovisnosti. Članovi potvrđenih sastava idu prije revizija. Paket zatim vraća oznaku tekuće sezone na početnu sezonu i `schools.is_demo` na `false`. Aplikacijski okidači bilježe vrijeme promjene u `updated_at`. Pokrenite dry-run istog REMOVE paketa još jednom prije deaktivacije kako biste potvrdili prazan sportski skup.
4. Kao `SUPERADMIN` deaktivirajte školu i svih pet računa kroz sučelje. Provjerite status svakog računa. Ako sučelje prijavi pogrešku Auth sinkronizacije, provjerite stvarni status u postojećoj administraciji. Škola, aplikacijski i Auth računi ostaju evidentirani.

Ako netko nakon seedanja promijeni ocjenu, doda trening, izradi drugu sezonu ili poveže zapis izvan manifesta, paket prekida postupak radi zasebnog pregleda tih podataka. Ponovite dry-run s izvornim manifestom ako je ishod prethodnog poziva nejasan. Potvrđena transakcija ostavlja cijeli skup u novom stanju. Prekinuta transakcija ostavlja ga u prethodnom stanju. Pri zauzetoj tablici, paket prekida čekanje nakon dvije sekunde. Pregled i izvršavanje mogu kratkotrajno odgoditi upise aplikacije, pa ih obavite izvan prometnog termina.

## Transakcijski test

`seed-transaction-test.sql` koristite na praznom sportskom skupu, a `remove-transaction-test.sql` na prethodno popunjenom skupu koji odgovara manifestu. Datoteka se pokreće cijela, nakon provjere projekta i UUID-a u zaglavlju, bez izmjene potvrde. Izvršava isti INSERT, UPDATE ili DELETE kao odgovarajući redovni paket, postojeće okidače, odgođena ograničenja i završnu usporedbu s manifestom. Izvješće prikazuje količine iz stanja provjerenog prije poništenja. Poslovne promjene poništavaju se unutar bloka, a cijela transakcija završava naredbom `ROLLBACK`. Nakon testa obični `DRY_RUN` može potvrditi izvorno stanje.

Transakcijski test zahtijeva `session_replication_role = origin`. Od aktivnih globalnih okidača koji mogu reagirati na DDL paketa dopušta samo provjerene definicije `pgrst_ddl_watch` i `pgrst_drop_watch`, uz podudaranje događaja, postavki i SHA-256 sažetka tijela funkcije. Te funkcije čitaju katalog događaja i mogu poslati transakcijski `NOTIFY`, koji se poništenjem transakcije ne isporučuje. Test prijavljuje naziv neprihvaćenog globalnog okidača ili funkcije aplikacijskog okidača prije stvaranja privremenih tablica. PostgreSQL dijagnostika i zapis izvršavanja mogu ostati vidljivi nakon poništenja.

## Zaključavanja i utjecaj na druge škole

Paketi koriste savjetodavno zaključavanje po UUID-u škole za međusobno isključenje paketa. Tablična zaključavanja trebaju i zato što aplikacijski upisi ne sudjeluju u tom savjetodavnom zaključavanju. Ona sprječavaju promjene i nove retke između provjere manifesta i izvršavanja, uključujući stvaranje veza koje bi naknadno utjecale na kaskadno brisanje. Zaključavaju se tablice manifesta, identiteti, tablice sa školskim opsegom i otkrivene tablice s ulaznim stranim ključevima.

Obično čitanje može nastaviti. Upisi u zaključane zajedničke tablice mogu čekati bez obzira na školu, uključujući promjenu zapisa prisutnosti ili administrativni Auth upis. To vrijedi i za dry-run i transakcijski test. `lock_timeout = '2s'` ograničava čekanje paketa na **pojedino** zaključavanje. `statement_timeout = '60s'` ograničava cijeli glavni SQL blok zajedno sa stjecanjem i držanjem zaključavanja. Na PostgreSQL-u 17 i novijem `transaction_timeout = '65s'` daje granicu cijele transakcije. Na starijoj verziji vrijedi ograničenje po naredbi i `idle_in_transaction_session_timeout = '5s'` za svaki neaktivni razmak. Ondje nema jedinstvenog roka za višedijelnu transakciju. Izvršite cijelu datoteku u jednom pozivu, u terminu s manje upisa.

Zaključavanje samo postojećih redaka ne štiti od novih redaka u opsegu provjere. Sigurno sužavanje tražilo bi dokaz za svaki izostavljeni odnos da postojeći FK i zaključavanje roditeljskog ključa onemogućuju i novi i preusmjereni zapis. Alternativa bi bila zajedničko zaključavanje po školi u svim aplikacijskim i izravnim upisima. Trenutačni paketi zadržavaju tablična zaključavanja jer aplikacija nema taj zajednički protokol.

Stare TypeScript ulazne točke zadržavaju samo izvanmrežni pregled referentnog skupa. Za SQL Editor koristite pakete opisane iznad.

Automatizirani testovi provjeravaju generiranje, manifest i odbijanje nevaljanih ulaza, postojeće memorijske projekcije te strukturu sigurnosnih provjera i redoslijed SQL-a prema migracijama iz repozitorija. Živo izvršavanje SQL paketa i stvarna konfiguracija Supabase projekta ostaju za zasebno odobrenu provjeru.
