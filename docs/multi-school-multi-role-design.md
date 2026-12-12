# Višestruke škole i uloge — faza 0B.1

Referentna verzija je `stable-2026-12-11-v8`, commit `d4d6d241ac39ccbee95d124d417ec22fc5cd1c88`. Ova faza isporučuje inventar, audit za ručno izvršavanje i plan. Sve opisane promjene modela, Autha i dozvola pripadaju kasnijim odobrenim fazama.

## Inventar repozitorija

| Migracija | Objekti i kontrola bitni za prijelaz |
| --- | --- |
| `0001_initial_schema.sql` | `schools`, `users`, `seasons`, `categories`, `coach_category_assignments`, `players`, `player_category_history`, `training_sessions`, `attendance_records`, `player_evaluations`, `development_plans`, `matches`, `match_appearances`, `parent_player_links`, `revoked_tokens`. `users.school_id` je obvezan FK a `role` je pojedinačna vrijednost. `auth_user_id` je jedinstven, bez FK-a prema Authu u ovoj migraciji. Jedinstveni indeks `lower(email)` i `set_updated_at` ostaju relevantni. |
| `0002_rls_policies.sql` | Politike razdvajaju globalnu, školsku, trenersku i roditeljsku vidljivost. Škola i uloga dolaze iz jednog retka `users`. Provjere kategorije traže zaduženje, ali ne uspoređuju `assignment_role` s aktivnom ulogom. `revoked_tokens` ima politiku uskraćivanja pristupa. |
| `0003_rls_hardening.sql` | Mijenja politike za korisnike, povijest igrača, kategorije, treninge i utakmice. Dodaje indekse za sezonu, trenere i autore sportskih zapisa. Efektivne politike čitati redom primjene. |
| `0004_multiple_head_coaches.sql` | Uklanja jedinstveni parcijalni indeks koji je ograničavao kategoriju na jednog glavnog trenera. `UNIQUE(category_id, user_id)` ostaje. |
| Udaljena `0005` | `PROJECT.md` i `CHANGELOG.md` bilježe povijesnu primjenu. Izvor je pronađen u Git povijesti. Datoteka ostaje izvan aktivnog niza. Završni nalazi i plan usklađivanja navedeni su niže. |
| `0006_matches_tournaments.sql` | `tournaments`, `tournament_players`, složeni FK-ovi škole i sezone te validacije događaja i nastupa. Dvije politike čitanja i dvije upisa za turnirske tablice. |
| `0007_scoring_and_discipline.sql` | `scoring_rule_versions`, `event_discipline`, školsko i osoblju ograničeno čitanje, restriktivne politike roditeljskog čitanja prisutnosti i evaluacija. Okidači vezuju ocjene i disciplinu uz događaj i štite ocjene koje izračunava server. |
| `0008_semester_baseline_evaluation.sql` | `season_semesters`, `semester_baselines`, školske politike čitanja, zaštita raspona i referenca na stvarni trening i igrača. |
| `0009_periodic_player_evaluation.sql` | `category_evaluation_frequency`, `periodic_player_evaluations`, provjere razdoblja i škole, politike čitanja osoblja odnosno administratora. |
| `0010_training_roster_confirmation.sql` | `training_roster_revisions`, `training_roster_members`, složeni FK-ovi, validacija prisutnosti. Oduzima sve privilegije `PUBLIC`, `anon`, `authenticated` i `service_role` na obje tablice pa servisnoj ulozi dodjeljuje samo `SELECT, INSERT`. Obje politike eksplicitno ciljaju servisnu ulogu. |

### Strani ključevi i identiteti

- Povijesne veze prema `users.id` obuhvaćaju `training_sessions.coach_id`, `attendance_records.recorded_by_user_id`, `player_evaluations.evaluator_user_id`, `development_plans.created_by_user_id`, `matches.coach_id`, `match_appearances.recorded_by_user_id`, `scoring_rule_versions.created_by`, `event_discipline.changed_by`, `periodic_player_evaluations.evaluator_user_id` i `training_roster_revisions.confirmed_by`. Očuvati ih pri deaktivaciji ili opozivu. `coach_category_assignments.user_id` i `parent_player_links.parent_user_id` kaskadno prate fizičko brisanje starog korisnika.
- Školske veze i ovisnosti pregledavati zajedno. Sezone, kategorije, igrači i njihova povijest određuju članstvo u kategoriji. Treninzi, prisutnost, evaluacije, razvoj, utakmice, nastupi, turniri, disciplina, polusezone i sastavi povezuju školske događaje i zapise. Prilikom prijenosa provjeriti izolaciju i stvarne FK-ove, uključujući oba smjera prema korisniku i školi, ne samo postojanje pojedinog ID-a.
- `src/server/db/schema.sql`, `migrate.ts`, `postgres-repository.ts`, `in-memory-repository.ts`, `repository.ts`, `store.ts` i `seed-postgres.ts` čine zasebne potrošače sheme. Posebno provjeriti inicijalni bootstrap, mapiranje `PublicUser`, popise po školi, spremanje zaduženja uz stari konfliktni ključ i prikaze s filtriranjem prema kategoriji.

### Autorizacija i pristup podacima

- Funkcije `SECURITY DEFINER` iz `0002` su `current_app_user_id`, `current_app_user_role`, `current_app_school_id`, `is_superadmin`, `is_school_admin`, `is_school_member`, `is_coach_assigned_to_category`, `is_head_coach_assigned_to_category` i `is_parent_linked_to_player`. Koriste `current_jwt_sub` posredno ili neposredno. Pregledati vlasništvo, fiksni `search_path`, efektivni `EXECUTE` i ovisnosti. Politike koje koriste stare funkcije moraju se zamijeniti ili ostati bez pristupa kada se aktivira novi model. Dodatne funkcije `SECURITY DEFINER` nalaze se u `0006`–`0010`. Njihov potpuni indeks s migracijama slijedi niže.
- `0006`–`0010` ciljano oduzimaju `EXECUTE` ulozi `PUBLIC` nad funkcijama validacije turnira, nastupa, discipline, polusezona, periodičnih evaluacija i potvrđenih sastava. Ti opozivi ne dokazuju sve stvarne produkcijske privilegije. Privilegije po stupcu, nasljeđivanje, vlasnik, `BYPASSRLS`, pogledi i RPC-ovi traže zasebnu provjeru.
- Produkcijski PostgreSQL pristup ide iz poslužiteljskih repozitorija. U pregledanom klijentskom kodu `src/client/lib/supabase.ts` i `src/client/context/AuthContext.tsx` koriste Supabase SDK za Auth. Nisu pronađeni izravni klijentski pozivi tablica ili RPC-a kroz SDK. Neovisni potrošači, javne Data API sheme i stvarne privilegije izvan repozitorija ostaju otvoreni. Provjeriti Dashboard postavke i odobrene integracije.
- `src/server/middleware/security.ts` sadrži `requireAuth`, `requireRole`, `resolveScopedSchoolId`, `assertResourceBelongsToTenant`, `assertCoachCategoryAccess` i `assertParentLinkedToPlayer`. Njihova autorizacija polazi od jednog trenutnog retka `users`. Uvesti zajednički verificirani kontekst, uz iste ugovore za oba repozitorija.

| Migracija | Politike deklarirane ili ponovno definirane u migraciji |
| --- | --- |
| `0002` | `schools_select_policy`, `schools_insert_policy`, `schools_update_policy`, `schools_delete_policy`, `users_select_policy`, `users_insert_policy`, `users_update_policy`, `users_delete_policy`, `seasons_select_policy`, `seasons_write_policy`, `categories_select_policy`, `categories_write_policy`, `coach_assignments_select_policy`, `coach_assignments_write_policy`, `players_select_policy`, `players_insert_policy`, `players_update_policy`, `players_delete_policy`, `player_history_select_policy`, `player_history_insert_policy`, `player_history_update_policy`, `trainings_select_policy`, `trainings_write_policy`, `attendance_select_policy`, `attendance_write_policy`, `evaluations_select_policy`, `evaluations_insert_policy`, `evaluations_update_policy`, `evaluations_delete_policy`, `dev_plans_select_policy`, `dev_plans_write_policy`, `matches_select_policy`, `matches_write_policy`, `match_appearances_select_policy`, `match_appearances_write_policy`, `parent_links_select_policy`, `parent_links_write_policy`, `revoked_tokens_deny_all` |
| `0003` | `users_update_policy`, `player_history_update_policy`, `categories_select_policy`, `trainings_select_policy`, `matches_select_policy` |
| `0006` | `tournaments_read`, `tournaments_write`, `tournament_players_read`, `tournament_players_write` |
| `0007` | `scoring_rule_read`, `discipline_staff_read`, `attendance_private_columns`, `evaluations_private_columns` |
| `0008` | `semester_school_read`, `baseline_school_read` |
| `0009` | `evaluation_frequency_staff_read`, `periodic_eval_admin_read` |
| `0010` | `training_roster_revisions_server_only`, `training_roster_members_server_only` |

Funkcije s povišenim ovlastima nakon `0002`

- `0006` `public.validate_match_event_player`
- `0006` `public.validate_tournament_match`
- `0006` `public.validate_tournament_dates`
- `0006` `public.validate_scoped_match_appearance`
- `0007` `public.validate_discipline_player`
- `0008` `public.validate_semester_dates`
- `0008` `public.protect_semester_season_dates`
- `0008` `public.capture_semester_baseline`
- `0008` `public.protect_baseline_training_date`
- `0009` `public.validate_periodic_assessment`
- `0009` `public.protect_assessed_semester_dates`
- `0010` `public.validate_discipline_player`
- `0010` `public.validate_confirmed_training_attendance`

### Auth, opoziv i postojeći trag aktivnosti

- `src/server/security/supabase-auth.ts` provjerava token s `auth.getUser(token)`, prijavljuje kroz `signInWithPassword`, zapisuje `user_metadata.first_name/last_name` i `app_metadata.school_id/role`, pri kreiranju postavlja `email_confirm: true`, a deaktivaciju sinkronizira kroz zabranu Auth računa. Taj način označavanja potvrđene adrese treba zamijeniti u budućem tijeku. `api.ts` i middleware mogu povezati prethodno nepovezan račun po adresi. Prijelaz treba imati zaseban, provjeren tijek mapiranja.
- `src/server/security/auth.ts` potpisuje aplikacijski token s `sub`, `school_id`, `role`, `jti`, vremenom izdavanja i istekom. `/api/auth/logout` bilježi opoziv u `revoked_tokens`. Za Supabase `extractJwtRevocationId` preferira `jti`, zatim `session_id` pa sažetak tokena. Stabilnost ključa kroz refresh stoga ovisi o tipu i sadržaju tokena. Provjeriti i koliko dugo repozitorij zadržava opoziv. Klijent poziva `signOut()` bez eksplicitnog opsega. Trenutačni kod ne potvrđuje zahtijevanu izolaciju odjave između uređaja.
- Supabase razlikuje ukidanje mogućnosti osvježavanja i već izdane pristupne JWT-ove, koji prema dokumentaciji mogu ostati kriptografski valjani do isteka. Ne računati na trenutni učinak `getUser`, obnove ili promjene lozinke bez ovlaštene provjere. Radna sesija i globalna verzija vjerodajnica služe kao neposredna aplikacijska kontrola. [Supabase sesije](https://supabase.com/docs/guides/auth/sessions) · [odjava](https://supabase.com/docs/reference/javascript/auth-signout)
- Postoje domenski autorstvo i povijest, primjerice `created_by`, `changed_by`, `recorded_by_user_id` i revizije sastava. Nema verzionirane opće tablice za aktivnu školu i efektivnu ulogu po svakoj radnji. Dostupnost i čuvanje stvarnih Supabase Auth zapisa treba provjeriti u Dashboardu. Zapisi o autorizaciji trebaju isključiti tokene, lozinke i podatke djece iz dijagnostičkih poruka.

### Mapa postojećih ruta

Središnja definicija je [`src/server/routes/api.ts`](../src/server/routes/api.ts), montirana pod `/api`. Dinamički skupovi, poput ruta naprednog Dashboarda, i rute registrirane kroz niz imaju isti zahtjev za provjeru konteksta. Slijedi indeks deklaracija za pregled.

| Metoda | Relativne putanje i retci u referentnom commitu |
| --- | --- |
| POST | `/auth/login` (194), `/auth/logout` (278), `/schools` (362), `/schools/:id/logo` (520), `/users` (576), `/seasons` (774), `/categories` (868), `/players` (1065) |
| POST | `/players/:id/change-category` (1177), `/trainings` (1433), `/trainings/:id/attendance` (1603), `/evaluations` (1855), `/development-plans` (2110), `/tournaments` (2283), `/matches` (2343), `/matches/:id/appearances` (2502) |
| POST | `/reports/generate` (2716), `/reports/generated-csv` (2716), `/reports/generated-xlsx` (2716), `/reports/validate-print` (2716), `/parent/reports/generate` (2718), `/parent/reports/generated-csv` (2718), `/parent/reports/generated-xlsx` (2718), `/parent/reports/validate-print` (2718) |
| POST | `/scoring/rules` (2837), `/scoring/events/:type/:id` (2885), `/categories/:id/periodic-evaluations` (3086) |
| GET | `/auth/me` (289), `/dashboard` (310), `/dashboard/advanced` (345), `/schools` (352), `/schools/current` (458), `/schools/:id` (474), `/users` (555), `/seasons` (761) |
| GET | `/categories` (826), `/categories/:id` (852), `/players` (1003), `/players/:id` (1044), `/players/:id/attendance` (1223), `/trainings` (1261), `/trainings/:id` (1417), `/trainings/:id/attendance` (1581) |
| GET | `/players/:id/evaluations` (1722), `/players/:id/development-plans` (1749), `/players/:id/matches` (1772), `/evaluations` (1814), `/development-plans` (2064), `/tournaments` (2233), `/matches` (2286), `/matches/:id` (2327) |
| GET | `/matches/:id/appearances` (2486), `/analytics` (2580), `/reports/metadata` (2646), `/parent/reports/options` (2719), `/reports/preview` (2733), `/reports/csv` (2733), `/parent/children` (2805), `/parent/children/:playerId` (2816) |
| GET | `/scoring/rules` (2834), `/scoring/events/:type/:id` (2855), `/players/:id/scoring` (2935), `/seasons/:id/semesters` (2965), `/trainings/:id/evaluation-editor` (2986), `/players/:id/semester-progress` (3025), `/categories/:id/evaluation-frequency` (3044), `/categories/:id/periodic-evaluations` (3069) |
| PATCH | `/schools/:id/status` (441), `/schools/:id` (487), `/users/:id` (674), `/seasons/:id` (802), `/categories/:id` (932), `/players/:id` (1137), `/trainings/:id` (1504), `/evaluations/:id` (1987) |
| PATCH | `/development-plans/:id` (2183), `/tournaments/:id` (2284), `/matches/:id` (2430), `/seasons/:id/semesters/:kind` (2972), `/trainings/:id/evaluation-editor/:playerId/baseline` (2995), `/categories/:id/evaluation-frequency` (3052) |
| DELETE | `/trainings/:id` (1533) |

Osnovni `/dashboard/advanced` i nastavci `/calendar` i `/obligations` registrirani su dinamički u istom bloku. Izvan rutera, `src/server/app.ts` registrira `GET /api/health` i ograničava učestalost prijave. `api/index.ts` je poslužiteljski ulaz za Vercel.

## Ručna produkcijska provjera

Administrator u Supabase SQL Editoru izvršava cijeli [audit](../scripts/audit-multi-school-preconditions.sql) kao jednu cjelinu nakon posebnog odobrenja. Rezultat je jedan JSON s katalogom i zbirnim provjerama. Skripta pretpostavlja standardne Auth stupce i tablice verzionirane do `0010`. Evidencija `supabase_migrations.schema_migrations` nije obvezna. Ako nedostaje, audit vraća upozorenje i `migrations: null`. Ručno primijenjene migracije treba utvrditi prema stvarnoj strukturi baze. Ako nedostaje obvezni objekt, upit završava pogreškom bez promjene podataka. Najprije evidentirati nedostajući objekt i usporediti stvarno stanje. Izrazi politika, zadane vrijednosti i izvori funkcija prikazuju se kao otisci kako bi se izbjeglo izlaganje literala. Otisci su pomoć pri usporedbi, bez dokazivanja istovjetnosti izvorne migracije. Stupci, relacije i funkcije povezani su kataloškim OID-ovima. Kandidati dostupni po SQL privilegijama ne dokazuju da ih PostgREST izlaže.

Aplikacijski runner vodi zasebnu evidenciju u `public.schema_migrations`. Audit provjerava postoji li ta tablica. Ako postoji, zasebno usporediti njezin popis naziva s evidencijom Supabasea i repozitorijem.

Broj škola bez administratora koristi aktivan račun i postojeći nezabranjen Auth zapis kao pokazatelj u Supabase načinu rada. Odvojeno se broje nepotvrđene adrese i neslaganja identiteta. Razlike u metapodacima i zaduženjima treba istražiti, jer naslijeđeni model dopušta pojedine kombinacije koje ne treba pretvoriti u automatsku dodjelu nove uloge. Brojevi za NK Demo prikazuju se kad točno jedna škola odgovara punom nazivu „NK Demo – demonstracijska škola“, kratkom nazivu „NK Demo“ i oznaci `is_demo`. Ako nema podudaranja ili ih je više, audit vraća upozorenje i `nk_demo: null`. Oni nisu potvrda manifesta ni prikladnosti paketa za uklanjanje.

### Kontrolna lista u Supabase Dashboardu

1. **Authentication → Providers / Sign In & Sign Up.** Zabilježiti omogućene načine prijave, potvrđivanje e-maila i dopušta li se javno kreiranje računa. Zabilježiti postavke, bez mijenjanja. Posebno usporediti sadašnje administratorsko kreiranje s budućim pozivnim tijekom.
2. **Authentication → Email / SMTP Settings i Templates.** Zabilježiti je li dostava ugrađena ili prilagođena, potvrđena ograničenja primatelja i slanja te postoje li predlošci za poziv, potvrdu adrese i oporavak. Status stvarne dostave provjeriti iz već dostupnog zapisa ili zasebno odobrene sintetičke probe. Ne kopirati vjerodajnice, poruke, tajne poveznice ni e-mail adrese.
3. **Authentication → URL Configuration.** Potvrditi Site URL i dopuštene redirect URL-ove za uvođenje i oporavak, uključujući točnu putanju i wildcard pravila ako postoje.
4. **Authentication → Sessions i JWT postavke.** Zabilježiti trajanje pristupnog tokena, pravila refresh tokena i ograničenja sesija. U aktualnoj Auth dokumentaciji i kasnijem odobrenom sintetičkom testu provjeriti opsege `local` i `global`, ponašanje starog JWT-a nakon odjave, promjene i oporavka lozinke te učinak na drugi uređaj. Koristiti dva uređaja ili izolirana profila. Bilježiti samo ishod zahtjeva i obnovu, bez vrijednosti tokena ili ključeva.
5. **Settings → Data API.** Zabilježiti je li API omogućen, izložene sheme, dodatni pretražni put i poznate integracije. Usporediti s efektivnim ovlastima iz audita. Nazivi izbornika ovise o verziji Dashboarda.

## Prijelazna arhitektura

| Entitet | Predložena struktura i pravilo |
| --- | --- |
| Globalni račun | Sačuvati `users.id`, `auth_user_id`, vjerodajnice i postojeće povijesne reference. Odvojiti globalnu aktivnost i sistemsku ulogu `SUPERADMIN` od članstava. E-mail služi povezivanju poziva uz dokaz vlasništva. |
| `school_memberships` | Jedinstven `(school_id, user_id)`, stanje, vrijeme promjene i indeks za popis korisnikovih aktivnih škola. Globalna deaktivacija i deaktivacija škole računaju se odvojeno. |
| `school_membership_roles` | Jedinstven `(school_id, user_id, role)` i složeni FK na članstvo. Dopuštene su četiri školske uloge. Opoziv odmah onemogućuje odgovarajući radni kontekst. |
| Trenerska zaduženja | Zadržati ID-eve. Ključ uključuje školu, kategoriju, korisnika i konkretnu trenersku ulogu. Složeni FK-ovi jamče istu školu i odgovarajuću dodijeljenu ulogu. Više glavnih trenera ostaje dopušteno. |
| Roditeljske veze | Očuvati identitete veza. Ograničiti vezu na člana i igrača iste škole. Efektivni pristup zahtijeva aktivnu ulogu `PARENT` i konkretnu vezu, bez zbrajanja uloga. |
| `school_invitations` | Škola, normalizirana adresa, rok sedam dana, stanje, izdavatelj, predložene uloge, zaduženja i veze. Jedan otvoren poziv po paru škole i adrese. Zaključati ključ i zatvoriti istekli ili ponovno izdani poziv prije upisa novog. |
| `work_sessions` | Neprozirni identifikator, globalni račun, potvrđeni stabilni identifikator Auth sesije, verzija vjerodajnica, škola, aktivna uloga, verzija konteksta, istek i opoziv. Sistemski kontekst pohranjuje razlog. Ova tablica nema korisnički modul za administriranje sesija. |
| Revizijski zapis | Pohraniti globalnog aktera, školu, efektivnu ulogu, cilj, vrijeme i ishod. Uključiti razlog sistemskog ulaska, promjene ovlasti, pozive i osjetljive radnje. Povijesnu ulogu ne izvoditi iz trenutnog stanja. |

- **Radna sesija.** Poslužitelj potvrđuje kontekst na svakom školskom zahtjevu. Kartice iste sesije sinkroniziraju odabir, a drugi uređaj ima neovisan kontekst. Promjena povećava verziju pod zaključavanjem. Klijent otkazuje stare zahtjeve i uklanja rezultate, filtre, preglede i ključeve predmemorije. Osjetljivi upisi provjeravaju verziju i aktualnu dozvolu unutar transakcije. Izvještaji ponavljaju provjeru prije izvoza. Opoziv članstva djeluje na sve sesije od sljedećeg zahtjeva. Lokalna odjava opoziva radnu sesiju i koristi eksplicitni lokalni Auth opseg. Globalna deaktivacija, promjena i oporavak lozinke opozivaju sve radne sesije. Nove radne sesije ne smiju se ponovno uspostaviti starim JWT-om. Planirati provjerenu granicu nove autentikacije i pouzdanu evidenciju opozvanih Auth sesija uz povećanje globalne verzije vjerodajnica. Vanjski i prekinuti Auth tijekovi trebaju zasebnu provjeru prije svake reaktivacije.
- **Pozivi i računi.** Pri redovnom pristupu tražiti valjan poziv i dokaz vlasništva nad adresom. Novi korisnik postavlja vlastitu lozinku, postojeći zadržava vjerodajnice. Vlasnik potvrđene adrese prihvaća ili odbija u aplikaciji. Pri prihvaćanju transakcijski provjeriti poziv, rok, važeća prava i pripadnost predloženih veza školi. Povezati potvrđeni Auth identitet te zajedno upisati članstvo i zatvoriti poziv. Opoziv i ponovno izdavanje zaustavljaju stare pokušaje. Odgovor, status i vrijeme postupka ne smiju otkrivati postoji li globalni račun. Izravna dodjela dodatnih ovlasti odnosi se na aktivnog člana iste škole. Za postojeći globalni račun koji još nije član te škole potreban je prihvaćen poziv i kod radnje SUPERADMIN-a. Korisnik bez članstva ima samo vlastiti profil i pozive. `SUPERADMIN` može kreirati novi račun bez poziva i pri kreiranju dodijeliti početna članstva. Privremena lozinka se prikazuje samo pri izdavanju i zahtijeva promjenu prije školskog pristupa. Potvrda adrese mora biti stvarna, a postojeći račun zadržava lozinku.
- **Administratori.** Škola može imati više ravnopravnih administratora. Dodjela i opoziv administratorske uloge zahtijevaju ponovnu potvrdu identiteta aktera. Sve promjene koje mogu ukloniti posljednjeg aktivnog administratora zaključavaju zahvaćene škole stabilnim redoslijedom i provjeravaju završno stanje prije upisa. To uključuje globalnu deaktivaciju i ponovnu aktivaciju škole. Sistemske radnje slično štite posljednjeg aktivnog `SUPERADMIN`-a. Školski administrator upravlja lokalnim pravima, bez promjene globalnog računa ili lozinke. Deaktiviranjem škole globalni računi ostaju aktivni.
- **Sistemski školski kontekst.** Dopustiti `SUPERADMIN`-u ulaz s razlogom i revizijskim zapisom za školske postavke, članstva, uloge, kategorije i zbirne statistike. Pojedinačni sportski podaci, upis i individualni izvještaji zahtijevaju redovno članstvo i odgovarajuću aktivnu školsku ulogu. Akter je stvarni korisnik pri svakoj radnji. Globalne kontrole računa, škola, sistemskih administratora, statistike i zapisa ostaju poseban opseg s ponovnom potvrdom za osjetljive radnje.
- **RLS i Data API.** Zamijeniti naslijeđene provjere ovlasti prema jednom retku korisnika. Prednost dati školskim podacima kroz aplikacijski API uz minimalne privilegije veze. Izravni Data API zadržati samo uz dokazanu potrebu i namjenski provjerljiv kontekst. Školski ID, uloga i metapodaci koje šalje klijent služe kao parametri. Svaka tablica, pogled, funkcija i alternativna ruta mora proći negativne testove prije uključivanja.

### Objava u dvije etape

1. **Etapa A.** Proširiti shemu i ponovljivo prenijeti postojeće članstvo, ulogu, sistemske ovlasti i veze. Očuvati UUID-ove, Auth identitete, lozinke i povijest. Evidentirati kolizije i nesklad bez automatskog spajanja. Uvesti novi middleware, RBAC i provjerenu Data API izolaciju uz jednu reprezentabilnu školsku ulogu po postojećem računu. Prijelazna projekcija ima jedan kontrolirani put upisa i provjeru jednakosti. Stare binarne verzije povući iz prometa prije Etape B. Regresijski potvrditi sve postojeće module, uz posebno odobrene promjene ovlasti školskih administratora i `SUPERADMIN`-a.
2. **Etapa B.** Serverski zaštićena postavka aktivira višestruka članstva, promjenu konteksta, pozive i upravljanje članstvima. Promjena ima sistemsku autorizaciju i revizijski trag. API i transakcijski upisi koriste isto stanje aktivacije. Klijentska zastavica služi samo prikazu. Prije aktivacije potvrditi jednakost podataka, ukloniti stare rute i politike, zatvoriti alternativne putove upisa te potvrditi plan oporavka.
3. **Povratak.** Prije prvog višestrukog upisa stara verzija je opcija samo uz dokazanu jednakost kompatibilne projekcije, ovlasti i Auth integracije. Nakon aktivacije tretirati sustav kao nepovratno prebačen na novi model dok zaseban postupak ne dokaže suprotno. U incidentu zaustaviti nove dodjele i koristiti prethodnu kompatibilnu verziju novog modela ili korektivnu migraciju. Očuvati članstva, revizijski trag i podatke. Stara autorizacija prema jednoj školi i ulozi nije podržan put oporavka.

### NK Demo, buduće brisanje i postavke

NK Demo ostaje aktivan s postojećim korisnicima i sportskim podacima. `scripts/collect-demo-school.sql` i `scripts/demo-school-editor.sql` očekuju postojeći identitet škole, izvornu sezonu, identitete računa, školske metapodatke i točan skup FK-ova. Nakon promjene sheme postojeći paket za uklanjanje ostaje izvan uporabe dok verzionirana prilagodba ne dokaže kompatibilnost. Potvrditi nove članove i uloge prema istim identitetima, očuvati otiske, zaključavanja, `DRY_RUN` i obvezni rollback. Dodatna članstva računa izvan NK Demo moraju ostati očuvana.

Faza 0C može predvidjeti trajno brisanje prethodno deaktivirane škole samo sistemskom radnjom. Školski FK-ovi i vlasništvo nad datotekama trebaju imati jasan opseg za uklanjanje, uz očuvanje globalnih računa i ostalih škola. Zasebno riješiti obveze čuvanja, datoteke, sigurnosne kopije i minimalan revizijski zapis. Napredne postavke zadržavaju ranije dogovorene razine globalnog računa, korisnika po školi i ulozi, osobnih školskih predložaka i školske politike. Napredni portal, interne obavijesti, promjena globalne adrese i obvezni 2FA ostaju izvan opsega.

## Lokalna i produkcijska provjera

PostgreSQL lokalno s privremenim, sintetičkim podacima može provjeriti migracije, SQL ograničenja, transakcijsko zaključavanje, RLS pomoću `SET LOCAL ROLE`, privilegije i simulirane JWT tvrdnje. Produkcijska glavna verzija tek se utvrđuje auditom. Simulirane uloge ne potvrđuju ponašanje stvarnog GoTruea, SMTP-a, Auth sesija, HTTP konfiguracije PostgREST-a ni udaljene migracije `0005`. Blokirajući preduvjeti prije sljedećih faza su usklađivanje stvarne migracijske povijesti, pregled efektivnog pristupa, dokaz lokalne i globalne odjave na stvarnoj Auth konfiguraciji te očuvanje NK Demo manifesta. Za kasniju fazu testirati školske i roditeljske granice, opoziv u paralelnim sesijama, transakcijske utrke za pozive i administratore te zastarjele mutacije i izvoze. Audit se priprema i provjerava lokalno sa sintetičkim podacima.

### Ishod provjere u fazi 0B.1

- Lokalni Docker pokrenuo je privremeni PostgreSQL 15.20 bez trajnog volumena. Svih devet verzioniranih migracija primijenjeno je kroz aplikacijski runner uz simulirane uloge `anon`, `authenticated` i `service_role`.
- Postojeći `tests/rls-live.test.ts` na pripremljenoj instanci došao je do čišćenja, gdje je pokušao obrisati škole prije računa i dobio `users_school_id_fkey` (`23503`). U privremenoj kopiji izostavljeno je samo to brisanje. Sve izvorne RLS tvrdnje tada su prošle, a cijela je instanca uklonjena. Datoteka testa u repozitoriju ostala je ista.
- Cijeli audit izvršen je lokalno na sintetičkim podacima uz punu, praznu i odsutnu migracijsku evidenciju te uz jedno, nijedno i višestruko podudaranje škole. Produkcijski katalog i ponašanje Autha ostaju za ručnu potvrdu.

## Završni produkcijski nalazi faze 0B.1

Sljedeće vrijednosti potvrđene su u korisnikovim produkcijskim nalazima. Ova provjera repozitorija nije pristupala produkcijskoj bazi, Dashboardu ni Vercel konfiguraciji.

| Područje | Potvrđeno stanje |
| --- | --- |
| PostgreSQL i identiteti | PostgreSQL 17.12. Po 11 aplikacijskih i Supabase Auth korisnika. Nema nepovezanih identiteta, duplikata ili neusklađenih e-mail adresa, nepotvrđenih adresa ni neusklađenih trenerskih i roditeljskih veza. Jedini nesklad Auth metapodataka je aktivni SUPERADMIN s oba polja `role` i `school_id` NULL. |
| Administratori | NK Marsonija, NK Demo i TEST 1 imaju po jednog efektivno aktivnog administratora. Platform Administration je sistemski zapis bez SCHOOL_ADMIN-a. Identificirati ga stabilnim UUID-om iz odobrenog inventara, zadržati zapis i postojeće veze te ga izdvojiti iz radnih škola i pravila posljednjeg školskog administratora. Povijesne reference i sistemsku ovlast očuvati. |
| Povijest migracija | Izostaju `supabase_migrations.schema_migrations` i `public.schema_migrations`. Ručna primjena utvrđuje se usporedbom kataloga, dostupnih operativnih zapisa i potvrde vlasnika. |
| `academy_runtime` | LOGIN uključen, INHERIT, SUPERUSER, BYPASSRLS, CREATEDB, CREATEROLE i REPLICATION isključeni. Članstvo u authenticated i USAGE nad public potvrđeni. Nema CREATE nad public ni izravnog SELECT-a nad players i revoked_tokens. |
| Statistika | Uloga postgres ima 158 različitih upita i 3208 izvršavanja nad ključnim sportskim tablicama te tri otvorene Supavisor veze. U dostavljenom uzorku nema odgovarajućih upita za academy_runtime, authenticated i service_role. Razdoblje, reset statistike, podrijetlo pojedinih poziva i efektivna uloga pojedinačne transakcije ostaju otvoreni. |
| Auth i prijava | FREE. Email provider, secure email change, potvrda adrese, javna registracija, magic links i Email OTP uključeni. Secure password change, require current password, provjera procurjelih lozinki, ručno povezivanje i anonimne prijave isključeni. Provjera procurjelih lozinki zahtijeva Pro. Minimum je šest znakova bez dodatnih kriterija. OTP ima osam znamenki i traje 3600 s. |
| E-pošta i URL | Custom SMTP isključen. Ugrađeni servis ima prag 2 e-maila na sat za projekt. Vanjska dostava nije potvrđena, a uređivanje predložaka zahtijeva Custom SMTP. Site URL je `http://localhost:3000`, bez redirect allowliste. Produkcija je `https://sn-app-three.vercel.app`. |
| Auth sesije i limiti | Single session isključen, time-box i inactivity timeout 0, access token 3600 s. Zaštita refresh tokena uključena uz interval ponovne uporabe 10 s. Refresh 150/5 min/IP, provjera tokena 30/5 min/IP, prijava i registracija 30/5 min/IP. IP forwarding isključen. Minimalni interval prema istom primatelju 60 s uz Custom SMTP. |
| Data API | Uključen, `public` i `graphql_public` izložene sheme, dodatni search path `public, extensions`, automatsko izlaganje novih tablica isključeno, max rows 1000, pool automatski. Dashboard prikazuje 0/26 tablica i 0/28 funkcija. Kataloški audit pokazuje tablične grantove za authenticated, pojedine TRUNCATE ovlasti za anon/authenticated i dostupne SECURITY DEFINER funkcije. |

### Izvorna 0005 i usklađivanje migracijske povijesti

[Izvorna migracija](https://github.com/Falar24/-N/blob/2ecde291113d63895f3cdba06e4338cfce55e6f9/supabase/migrations/0005_rls_runtime_role.sql) ima 299 redaka i blob `27e4d9527f8039bf75d0ebaf27c794053f14154b`. Commit `7a6ebde4975c50fb9c9b28797c5df6ce6ed1534e` sadrži identičan blob. Stabilni rollbacki `d1d7be7` i `64f65e3` uklonili su datoteku iz aktivnog Git niza. Prema dostavljenom nalazu izvršena je ručno 3. prosinca 2026.

Migracija nadograđuje jednokratnu definiciju identiteta i RLS iz 0001–0003 te model više glavnih trenera iz 0004. Kreira novu runtime ulogu kao NOLOGIN, dodjeljuje članstvo u authenticated, razdvaja izravne privilegije uloge od pristupa nakon preuzimanja uloge, izdvaja sigurnosne tablice te mijenja politike zaduženja i igrača. Četiri nova SECURITY DEFINER pomoćnika pokrivaju povijesnu vidljivost igrača, prikaz profila osoblja i dovršavanje treninga ili utakmice. Funkcije koriste `search_path = public` i imaju namjenske EXECUTE grantove. Poznati LOGIN u produkciji odstupa od načina kreiranja u izvoru. Preostala navedena svojstva djelomično podupiru primjenu. 0006–0010 donose nove tablice, pravila, sigurnosne funkcije i izdvojene grantove, pa jednakost nekoliko svojstava uloge nije dovoljan dokaz jednakosti politika i ovlasti cijele sheme. Posebno provjeriti nasljeđivanje i SET opciju članstva prema stvarnom PostgreSQL-u 17 te implicitne grantove nad novijim objektima.

Oporavak planirati kao zasebno odobren **baseline bez ponovnog izvođenja DDL-a**. Sačuvati neizmijenjeni blob i mapu svih verzija izvan aktivnog niza. U izoliranom PostgreSQL-u usporediti redoslijed iz Gita i varijantu s povijesnom 0005. Usporediti dobivene strukture i otiske politika/funkcija s već prikupljenim produkcijskim katalogom. Evidentirati potvrđene i nepotvrđene stavke te odvojiti odstupanja za posebnu korektivnu migraciju. Tek nakon pregleda odabrati jednu mjerodavnu evidenciju i odobriti upis potvrđenih oznaka bez izvršavanja odgovarajućih migracija. Do tada ne pokretati aplikacijski migracijski runner protiv produkcije jer praznu evidenciju tumači kao neizvršene datoteke.

### Efektivna uloga i minimalne PostgreSQL ovlasti

`src/server/db/index.ts` odabire PostgreSQL repozitorij, a `postgres.ts` koristi `DATABASE_URL`. `withPgTransaction` obavlja BEGIN/COMMIT/ROLLBACK bez SET LOCAL ROLE ili JWT tvrdnji. Izravni upiti repozitorija također nemaju takav kontekst. `requireAuth` provjerava Supabase identitet kroz `auth.getUser(token)`, učitava aplikacijskog korisnika po Auth UUID-u uz naslijeđeni email fallback i autorizira na temelju retka aplikacije. `request.jwt.claims` postoji u SQL pomoćnicima i testovima, bez postavljanja u aktualnom produkcijskom putu repozitorija. Postojeće operacije stoga koriste privilegije veze ili vlasništvo objekata. U produkciji je postgres snažno indiciran dostavljenom statistikom. Potvrda zahtijeva zasebno odobrenu, kratkotrajnu dijagnostiku `session_user` i `current_user` unutar reprezentativnog stvarnog aplikacijskog zahtjeva, prije i unutar transakcije. Izravni SQL Editor mjeri vlastitu sesiju. Ne bilježiti URL veze ili JWT. Aktualni pool po zadanom ne potvrđuje TLS certifikat u SSL načinu. Prije prebacivanja provjeriti pouzdani CA i Supavisor bez povratka na nesigurnu postavku.

- Odvojiti vlasnika/migratora bez runtime pristupa od runtime logina bez BYPASSRLS, vlasništva, CREATE, TRUNCATE i prava delegiranja. Inventar privilegiranih putova obuhvaća pronalazak i vezivanje identiteta prije školskog konteksta, globalno upravljanje računima i školama, opoziv tokena, pozive i sistemski audit, pa sportske upise koji danas koriste implicitne privilegije. Upravljanje Supabase Auth računima ide preko izolirane Auth Admin vjerodajnice, a migracije, seed i ručne provjere ostaju operaterski poslovi. Svakom aplikacijskom putu dodijeliti ciljane privilegije prema dokazanim upitima.
- Na istom konektiranom klijentu transakcije uspostaviti kontekst nakon provjere identiteta i aktualne sesije. Potvrditi čišćenje konteksta nakon COMMIT, ROLLBACK, prekida i ponovne uporabe konekcije. Uloge s izravnim HTTP pristupom ne smiju moći glumiti serverski kontekst. PostgreSQL postavka koju pozivatelj sam može upisati nije dokaz identiteta.
- Za izolirane operacije koje zahtijevaju dodatne privilegije koristiti male SECURITY DEFINER funkcije s nevlasničkom izvršnom ulogom odvojenom od vlasnika podataka gdje je primjenjivo, fiksnim sigurnim search_pathom, potpuno kvalificiranim imenima i minimalnim izvršnim grantovima. U istoj transakciji provjeriti stvarnog aktera, kontekst, članstvo i konkretni objekt. Oduzeti PUBLIC EXECUTE, testirati naslijeđene i zadane privilegije. Posebno revidirati četiri funkcije iz 0005 prema novim pravilima i ukloniti stare ulazne putove kad se dokaže da su suvišni.

### Data API, Auth, e-pošta i serverless zaštita

- U pregledanom `src`, `api` i aplikacijskim skriptama SDK služi za Supabase Auth, uključujući Admin Auth. Sportski REST je vlastiti Express pod `/api`, uz izravni PostgreSQL. Nema poziva Supabase REST tablica, GraphQL-a, Storage SDK-a ni RPC-a u aktivnom aplikacijskom kodu. Neovisne integracije treba popisati iz dokumentacije vlasnika i dostupnih agregiranih logova po putanji, bez tijela zahtjeva. Prije odluke usporediti stvarni HTTP rezultat za anon, aktivnog i opozvanog korisnika te stvarne ovlasti nad tablicama, stupcima, pogledima i RPC-ima. Provjeriti obje izložene sheme, uključujući GraphQL i povijesne funkcije iz 0005. Ako nema potrošača, predložiti isključivanje Data API-ja uz regresiju Autha i aplikacijskog Express API-ja. Ako postoji odobren potrošač, ograničiti shemu i objekt, opozvati višak ACL-ova uključujući TRUNCATE i PUBLIC EXECUTE te zadržati vlastitu autentikaciju i odgovarajući RLS.
- Poziv potreban prije redovnog otvaranja računa. Planirati isključivanje javne registracije i provjeriti kako Auth Admin invitation ili generirana jednokratna poveznica radi s tom postavkom. Potvrditi vlasništvo adrese kroz Auth i u aplikaciji zahtijevati prihvaćanje valjanog poziva. Oporavak traži generički odgovor i jednokratni Auth tok. SUPERADMIN iznimno kreira **novi** račun i izdaje početnu lozinku, bez lažne potvrde adrese. Aplikacijski globalni status blokira školski pristup do potvrde adrese i promjene lozinke. Postojeći globalni račun prihvaća poziv za novu školu. Ukloniti zaobilazne putove preko aktivnih magic linkova/OTP-a ili ih ograničiti istim pravilima. Ponovno potvrditi identitet za promjenu lozinke i osjetljive sistemske radnje.
- Supabase refresh opoziv dopuniti lokalnim radnim sesijama, stabilnim identitetom Auth sesije i verzijom vjerodajnica po računu. Odjava jedne sesije koristi lokalni opseg, a promjena ili oporavak lozinke opozivaju sve sesije i zahtijevaju novi dokaz prijave. Testirati stare JWT-ove i pokušaj ponovnog uspostavljanja radne sesije, uključujući dva uređaja. Prijedlog najmanje 12 znakova, secure password change i zahtjev trenutačne lozinke zahtijevaju odobrenje i provjeru kompatibilnosti. Izbjegavati ovisnost o Pro provjeri procurjelih lozinki.
- Predloženi Site URL je `https://sn-app-three.vercel.app`. Predložene točne aplikacijske putanje su `https://sn-app-three.vercel.app/auth/callback` i `https://sn-app-three.vercel.app/auth/recovery`. Nakon implementacije provjeriti koju predložak stvarno koristi, izmjenu koda ili tokena kroz odgovarajući Auth tijek i zabranu proizvoljnih `next` URL-ova. U produkcijsku allowlistu upisati samo odobrene HTTPS putanje, bez wildcarda, localhosta i Previewa.
- Besplatna mogućnost je postojeći organizacijski SMTP relay ako je dozvoljen za transakcijske poruke i nema dodatnih troškova. Prije aktivacije vlasnik treba potvrditi kvotu, vanjske primatelje, TLS, ovlaštenog pošiljatelja, SPF/DKIM/DMARC, postupanje s odbijenim porukama i stvarnu dostavu poziva i oporavka na kontrolirane adrese. Službena Supabase dokumentacija potvrđuje da ugrađeni servis šalje samo članovima projektnog tima, trenutačno uz dva e-maila na sat i bez jamstva dostave. Ograničenje vrijedi na svim planovima, pa ugrađeni servis nije dovoljan za pozivanje vanjskih korisnika. [Izvor dokumentacije](https://github.com/supabase/supabase/blob/master/apps/docs/content/guides/auth/auth-smtp.mdx) Ako postojeći relay ne zadovolji uvjete, aktivacija poziva i oporavka ostaje blokirana dok se ne potvrdi rješenje bez troška.
- `src/server/app.ts` trenutno ima `trust proxy = 1` i limiter 30/15 min na Express login s lokalnim spremištem. To ne ujedinjuje brojače Vercel instanci, a uobičajena prijava kroz SDK ide izravno u Supabase Auth. Prije povjerenja IP adresi provjeriti Vercelov [ugovor o zaglavljima](https://vercel.com/docs/headers/request-headers), prepisivanje klijentskih vrijednosti i stvarni put uz eventualni proxy. U testu poslati kontrolirani lažni forwarded header i usporediti normalizirani identitet na stvarnoj odobrenoj rubnoj putanji. Za aplikacijske osjetljive tokove planirati zajedničke atomske brojače s TTL-om u postojećem PostgreSQL-u, po potvrđenoj mrežnoj oznaci, sažetku normalizirane adrese i globalnom pragu. Dodati ravnomjeran odgovor 429, ograničiti veličinu ključeva i volumen te odrediti siguran ishod pri kvaru brojača. Za izravni Auth put potvrditi provedbu Supabase limita i mogućnost kontroliranog posredovanja. Ako aktivni javni Auth put zaobilazi dogovorene zaštite, poslovni tijek ostaje blokiran. Za ostale zahtjeve provjeravati aktivnu sesiju, identitet i kontekst prije čitanja, odbijati neočekivane origin/host vrijednosti gdje je primjenjivo i ograničiti osjetljive mutacije prema radnji.

### NK Demo i zaseban objekt NK MARSA

Očuvati školu, pet manifestom identificiranih računa, njihove globalne UUID-ove, izvornu sezonu i sve sportske podatke. Za Etapu A provjeriti izlaz postojećeg manifesta i novi identitetski preslik na sintetičkoj kopiji strukture. Dopuna manifesta treba biti verzionirana, vezana uz identičnu izvornu manifestaciju i sadržavati točan očekivani skup članstava, uloga i FK-ova. Provjeriti novu vezu prema školi izvan NK Demo i potvrditi da blokira neprihvatljivo uklanjanje. Zadržati provjere otisaka, zaključavanja, svih neočekivanih redaka, DRY_RUN i transakcijski rollback. U produkciji ne koristiti postojeći paket uklanjanja nakon proširenja sheme dok se kompatibilnost zasebno ne potvrdi.

Objekt NK MARSA nije definiran u pregledanim migracijama ni referenciran u aktivnom kodu pod tim nazivom. Svrha, vlasništvo i veze s aplikacijom ostaju nepoznati. Pripremljeni [uski kataloški upit](../scripts/audit-multi-school-nk-marsa.sql) daje kvalificirane nazive, procjenu broja redaka, stupce, FK-ove, ovisne poglede, okidače i politike bez čitanja poslovnih redaka. Vanjski potrošači i dinamički SQL mogu nedostajati u katalogu. Nadopuniti potvrdom vlasnika i agregiranim pregledom korištenja. Audit se u produkciji izvodi samo uz zasebno odobrenje. Ranije identitetske i migracijske zbirne provjere ne treba ponavljati. Efektivna uloga aplikacije i dostupnost HTTP putova mjere se na odgovarajućem putu, izvan ove SQL skripte.

### Redoslijed 0B.2 i uvjeti za produkciju

1. Zaključiti baseline, protumačiti NK MARSA, potvrditi efektivnu aplikacijsku ulogu i vanjske potrošače. Dogovoriti neprivilegiranu vezu, TLS, matricu dozvola i plan za Platform Administration.
2. U odobrenoj fazi 0B.2 proširiti shemu, dodati globalni identitet i članstva uz ponovljiv prijenos te E2E provjere PostgreSQL-a 17. Primijeniti minimalne grantove i provjerljiv transakcijski kontekst. Testirati izolaciju uloga, korisnika i škola, paralelni opoziv, posljednjeg administratora te sigurnosni profil sistemskog konteksta.
3. U Etapi A držati više članstava i pozive isključenima. Regresijski potvrditi module i NK Demo. Prije Etape B potvrditi pozive i oporavak, e-poštu, redirect, dijeljena ograničenja, opoziv sesija i stvarni Data API. Aktivaciju provoditi serverski. Prije prvog višestrukog upisa povratak traži dokaz jednakosti projekcije i dozvola. Poslije njega koristiti isključivo verziju koja razumije novu shemu i štiti već dodijeljena članstva.

**Status 0B.1.** Migracijska analiza završena je za dostupne dokaze. Odluke za lokalni razvoj i otvorene produkcijske provjere navedene su u završnom presjeku. Faza 0B.2 zahtijeva novo odobrenje.

### Završne lokalne provjere

- TypeScript i produkcijski build prošli su. Build je prijavio postojeće Vite upozorenje za `__dirname`. U redovnom skupu 126 testova je prošlo i jedan je preskočen jer traži zasebno konfiguriran PostgreSQL.
- Privremeni PostgreSQL 17.12 bez mreže i trajnog volumena uspješno je primijenio aktivni niz i zasebno povijesni niz s izvornom 0005 prije 0006. Povijesna uloga potvrđena je kao NOLOGIN, NOINHERIT i NOBYPASSRLS. Provjera potvrđuje lokalnu izvršivost, dok produkcijska jednakost i ponašanje Supabasea ostaju otvoreni.
- Kataloški audit NK MARSA lokalno je izvršen s objektom i bez njega. Potvrđeni su FK, ovisni pogled i izostanak sintetičke vrijednosti iz poslovnog retka. Produkcijski audit nije izvršen.
- Izravni dohvat Vercel dokumentacije o zaglavljima blokiran je HTTP odgovorom 403. Pouzdanost IP-a u stvarnom produkcijskom lancu ostaje za ovlaštenu provjeru.

## Završni migracijski presjek 0B.1

Ovaj presjek dopunjuje ranije produkcijske nalaze i ima prednost nad ranijim statusima otvorenih pitanja. Produkcijske podatke i postavke potvrdio je vlasnik projekta. U ovoj dopuni ponovno nisu provjeravani.

- **Katalog i evidencija.** PostgreSQL 17.12. `pgcrypto` 1.3 u shemi `extensions`. Nema Supabase ni aplikacijske migracijske evidencije. Produkcijski DRY_RUN za 21 tablicu potvrđuje kompatibilnost ispitanih zapisa, bez trajnog upisa. Lokalno su prethodno prošla oba niza s PostgreSQL-om 17.12.
- **Identiteti i škole.** Potvrđeno je svih 11 veza aplikacijskih i Auth računa te nema utvrđenih nesklada adresa, zaduženja ni roditeljskih veza. Nedostajući školski Auth metapodaci odnose se na aktivnog SUPERADMIN-a. NK Marsonija, NK Demo i TEST 1 imaju po jednog aktivnog školskog administratora. Platform Administration je zaseban sistemski slučaj. NK Demo treba očuvati s manifestom, računima i sportskim podacima. Ručno kreiranu neovisnu tablicu `public."NK MARSA"` ostaviti netaknutom. Na njoj je uključen RLS, a nisu utvrđeni FK-ovi, okidači, politike ili ovisni pogledi.
- **Runtime i Data API.** `DATABASE_URL` je postavljen samo za Production i standardni ga pool koristi. `DATABASE_RUNTIME_URL` postoji, a `DATABASE_SYSTEM_URL` izostaje. Backend ne provodi `SET LOCAL ROLE`, a SSL put koristi `rejectUnauthorized: false`. Statistika upita i veze pod `postgres` snažna su indikacija privilegirane veze. Efektivna uloga unutar zahtjeva ostaje **WARNING**. REST je dostupan, anonimni SELECT nad `players` odbijen je s HTTP 401 / 42501, a autentificirani zahtjev zaustavljen je provjerom JWT-a uz HTTP 401 / PGRST301. Autentificirane ovlasti ostaju **UNKNOWN**. GraphQL ekstenzija nije omogućena. Stvarni aplikacijski kontekst i autentificirani HTTP pristup obvezni su u 0B.4 bez zasebnog dijagnostičkog deploymenta.
- **Članstvo uloga.** `academy_runtime` je član uloge `authenticated` s grantorom `postgres`, `set_option=true`, `admin_option=false` i `inherit_option=false`. Članstvo dopušta odabir uloge, ali taj nalaz ne dokazuje da ga aplikacija koristi. Produkcijski LOGIN razlikuje se od NOLOGIN pri kreiranju u izvornoj 0005.
- **Sigurnosni nedostatak za 0B.4.** Za vlasnika `postgres` zadani ACL-ovi u `public` su `S: postgres=rwU/postgres`, `f: postgres=X/postgres`, `r: postgres=arwdDxtm/postgres, anon=Dxtm/postgres, authenticated=Dxtm/postgres, service_role=Dxtm/postgres`. Za vlasnika `supabase_admin` zadani ACL-ovi daju ulogama `postgres`, `anon`, `authenticated` i `service_role` po `rwU` za sekvence, `X` za funkcije i `arwdDxtm` za relacije. Posebno pregledati TRUNCATE i EXECUTE te zasebno inventarizirati ovlasti nad postojećim objektima. Zadani ACL-ovi se primjenjuju prema vlasniku pri kreiranju objekta. Ne dokazuju efektivne ovlasti nad svakim današnjim objektom.

### Povijesno izvršenje i današnja shema

Status se vodi na dvije neovisne osi. **CONFIRMED** u povijesti označava potvrdu izvršenja i navodi izvor dokaza. Za današnju shemu **CONFIRMED** traži potvrdu cjelokupnog očekivanog učinka, uz odobrena kasnija odstupanja. **PARTIAL** znači da su potvrđeni pojedinačni učinci, a **UNKNOWN** da nedostaje specifičan dokaz. Potvrda današnjeg stanja može opravdati zasebno dokumentiran početni unos, bez pripisivanja datuma povijesnog izvršenja.

| Migracija | Povijesno izvršenje | Današnja shema | Dokaz i preostala usporedba |
| --- | --- | --- | --- |
| 0001 | UNKNOWN | PARTIAL | Temeljni objekti, identitetski audit, DRY_RUN i `pgcrypto` 1.3 u `extensions`. Usporediti puni skup stupaca, ograničenja, indeksa i okidača. |
| 0002 | UNKNOWN | PARTIAL | Potvrđeni pojedini sigurnosni objekti. Usporediti obuhvat politika i potpise funkcija uz izmjene iz 0003 i 0005. |
| 0003 | UNKNOWN | UNKNOWN | Iz dostavljenih zbirnih odgovora ne slijedi potvrda specifičnih indeksa i ponovo definiranih politika. |
| 0004 | UNKNOWN | UNKNOWN | Iz spremljenog kataloga potvrditi uklanjanje `idx_one_head_coach_per_category` i valjani `idx_coach_assignments_category_role` na `(category_id, assignment_role)`. |
| 0005 | CONFIRMED prema potvrdi vlasnika za 3. prosinca 2026. | PARTIAL | Arhivski Git sadržaj i dio runtime postavki potvrđeni su. Potvrda vlasnika ne daje neovisnu provjeru svakog izvršenog SQL retka. Razjasniti LOGIN, usporediti obje politike, četiri funkcije i stvarne grantove. |
| 0006 | UNKNOWN | PARTIAL | DRY_RUN turnirskih zapisa. Usporediti složene ključeve, parcijalne indekse, okidače, politike i EXECUTE. |
| 0007 | UNKNOWN | PARTIAL | DRY_RUN discipline i sportskih zapisa. Usporediti pravila ocjenjivanja, zaštitu izračuna i restriktivne politike. |
| 0008 | UNKNOWN | PARTIAL | DRY_RUN polusezona i početnih evaluacija. Usporediti ključeve, zaštitu datuma, automatski nastanak evaluacije i politiku čitanja. |
| 0009 | UNKNOWN | PARTIAL | DRY_RUN učestalosti i periodičnih evaluacija. Usporediti jedinstvenost razdoblja, validacijske okidače i politike osoblja. |
| 0010 | UNKNOWN | PARTIAL | DRY_RUN revizija i članova sastava. Usporediti složene veze, okidač usklađenosti prisutnosti i efektivne privilegije. |

[Arhiva 0005](migration-archive/0005_rls_runtime_role.sql) sadrži 299 redaka iz commita `2ecde291113d63895f3cdba06e4338cfce55e6f9`. `git hash-object` potvrdio je blob `27e4d9527f8039bf75d0ebaf27c794053f14154b`. Aplikacijski runner čita iz `supabase/migrations`. Arhivska kopija je izvan te putanje i nije dio aktivnog niza.

### Početna evidencija i uvjeti nastavka

1. Iz spremljenog produkcijskog kataloga i ranije provjerenih lokalnih nizova sastaviti usporedbu po punim nazivima datoteka. Za svaki red vezati izvorni blob, dokaz izvršenja ili punog učinka te kasnija odstupanja. Utvrditi samo nedostajuće dokaze. Točna povijest izvršenja i današnja ekvivalentnost ostaju zasebni podaci.
2. Prije produkcijske migracije odobriti jedan mjerodavan registar, migracijskog izvršitelja i oporavak. Ako se zadržava postojeći runner, odgovara mu `public.schema_migrations` s punim nazivom datoteke. Probno uspostaviti evidenciju lokalno na sintetičkoj bazi. U produkciji posebnim odobrenjem upisati samo potvrđene stavke u kontroliranoj transakciji, bez izvršavanja njihova SQL-a. Bilježiti datum uspostave evidencije prema stvarnom datumu i u pratećem zapisu odvojiti povijesni datum ili njegov nedostatak. Povijesna 0005 ostaje dokumentirana arhivskim zapisom izvan aktivnog niza. Na temelju sadašnjeg skupa dokaza nije pripremljen popis za upis.
3. Runner ostaje zaustavljen dok ijedna stara aktivna migracija nema razriješen status. Prije produkcijske primjene odobriti razlike sheme, potvrditi migracijsku ulogu i sigurnu TLS vezu, izvesti lokalni probni prolaz i oporavak te dokazati da su NK Demo, manifest, globalni identiteti, školski podaci i NK MARSA očuvani. Evidentiranje se smije odnositi samo na evidenciju. Korektivne promjene traže zasebno odobrenje.

**Lokalna 0B.2.** Tehnički može početi nakon izričitog odobrenja, na sintetičkoj PostgreSQL 17 bazi i s isključenom produkcijskom aktivacijom. Nerazriješena produkcijska povijest ne blokira lokalni razvoj. Lokalno su potrebni ponovljiv prijenos podataka i testovi obaju zatečenih nizova, izolacije uloga, transakcijskog zaključavanja i rollbacka.

**Produkcijska aktivacija.** Nakon sigurne migracije ostaju 0B.4 provjere stvarne uloge backenda i autentificiranog Data API-ja, ograničavanje suvišnih postojećih i zadanih privilegija, provjera djelovanja RLS-a i opoziva sesija te potvrda TLS-a, pouzdanosti IP-a i zajedničkog rate limita. Potrebni su testovi pozivnica, oporavka i vanjske dostave e-pošte bez troška, odobrene HTTPS putanje, očuvanje NK Demo i potvrđen plan povratka prije uključivanja višestrukih članstava.

## Implementirana lokalna faza 0B.2

Faza 0B.2 dodaje pripremnu strukturu i kontrolirani prijenos. Poslovne rute, Auth, postojeće RLS politike i sučelje ostaju na naslijeđenom modelu. Nove tablice nemaju klijentske politike ni grantove. Aplikacija im u ovoj fazi ne pristupa.

| Migracija | Učinak |
| --- | --- |
| [0011](../supabase/migrations/0011_multi_school_structure.sql) | Dodaje složene ključeve škole i objekta na kategorijama i igračima. Kreira pripremne tablice te uključuje RLS i eksplicitno opoziva zadane grantove nad tablicama i auditnom sekvencom. |
| [0012](../supabase/migrations/0012_multi_school_backfill.sql) | Pod zaključavanjem izvora i ciljeva provjerava ulaz, prenosi postojeće zapise i uspoređuje projekciju u oba smjera. Pozivatelj mora pokrenuti cijelu datoteku u jednoj transakciji. |

### Tablice i prijenos

- `global_user_roles` veže sistemsku ulogu uz postojeći `users.id`. Globalna aktivnost i dalje dolazi iz `users.active`. `platform_administration_schools` označava postojeći sistemski redak. Prijenos odbija dvostruko podudaranje naziva ili kandidat sa školskim korisnicima, kategorijama, igračima ili oznakom NK Demo. Stabilni UUID produkcijskog kandidata treba potvrditi pri odobrenoj produkcijskoj pripremi.
- `school_memberships` veže korisnika i školu. `school_membership_roles` veže jednu ili više uloga uz točno članstvo. Naslijeđeni korisnik dobiva jedno članstvo, inicijalno stanje prema `users.active` i jednu dodijeljenu školsku ulogu. Neaktivni račun ostaje neaktivan globalno i lokalno. `SUPERADMIN` dobiva globalnu ulogu bez implicitnog školskog članstva.
- `school_coach_assignments` veže korisnika uz ulogu i kategoriju iste škole. Jedinstvenost uključuje trenersku ulogu, pa dopušta oba zaduženja za istog korisnika u kategoriji i više glavnih trenera. `school_parent_links` zahtijeva roditeljsku ulogu i igrača iste škole. Obje tablice preuzimaju izvorne UUID-ove, vremenske oznake i postojeće vrijednosti. Naslijeđene tablice i povijesni FK-ovi ostaju na mjestu.
- `school_invitations` ima po jedan otvoreni ključ po školi i normaliziranoj adresi, sedmodnevni rok i stanja razrješenja. `school_invitation_roles`, `school_invitation_coach_assignments` i `school_invitation_parent_links` složenim FK-ovima vežu prijedloge uz isti poziv, ulogu i školu. Atomska zamjena i prihvaćanje na temelju potvrđenog Auth identiteta pripadaju kasnijoj aplikacijskoj fazi.
- `work_sessions` veže stabilni ID Auth sesije uz račun, verzije vjerodajnica i konteksta te jednu školsku ulogu ili zaseban sistemski kontekst. Sistemska školska radnja zahtijeva razlog i vezu prema globalnoj ulozi. `membership_audit_events` bilježi aktera, školu, efektivnu ulogu, razlog sistemske radnje, cilj i ishod. Izdavanje sesije, aktualna aktivnost, opoziv i bilježenje događaja još nisu povezani s aplikacijom.

Ponovljeni prijenos istih izvora daje iste retke. Umetanje postojećeg ključa preskače se, a svaka preostala razlika u ciljnoj projekciji prekida transakciju. Migracija odbija nepodudarno zaduženje, neusklađenu roditeljsku vezu i nedostatak posljednjeg aktivnog administratora. Korisničke, Auth i sportske tablice služe kao izvor. Lozinke, Auth UUID-ovi, izvorni korisnički UUID-ovi i povijest ostaju očuvani jer prijenos te retke ne uređuje.

### Prijelaz, sigurnost i zaštita administratora

Do prebacivanja **naslijeđeni model jedini je mjerodavan za poslovne upise**. Sinkronizacija je odgođena i provodi se pod zaključavanjem pri prebacivanju. Prvi prijenos je početna snimka, a ponovni prijenos odbija izmijenjenu ili obrisanu projekciju. Stare operacije mogu nastaviti raditi tijekom prijelaza i njihove promjene zadržavaju se u izvornim tablicama.

Prije prebacivanja treba odobriti i lokalno provjeriti završni postupak. Zaustaviti naslijeđene mutacije, pričekati postojeće transakcije, zaključati iste izvore i ciljeve i izlazom usporedbe dokumentirati razlike. Potvrditi da su novi pozivi, sesije i audit prazni te da nije bilo višestrukih dodjela. U jednoj transakciji očistiti samo šest početnih projekcija redom od veza prema ulogama i članstvima, pa ponovno prenijeti aktualne izvore datotekom 0012. Usporediti oba smjera, potvrditi zadnje administratore i prebaciti autorizaciju tek nakon sigurnosnih provjera. Prije prebacivanja prekid vraća rad na naslijeđeni izvor. Nakon višestrukih dodjela primjenjuje se postojeći plan oporavka za novu shemu.

Provjera početnog stanja školskih administratora koristi aktivnost aplikacijskog računa. Konačna zaštita mora obuhvatiti i efektivnu mogućnost prijave. Prije aktivacije svaka operacija koja opoziva zadnjeg administratora, gasi račun ili školu, uklanja globalnu ulogu ili mijenja stanje u Authu mora proći kroz jedinstvenu kontrolu. U lokalnoj transakciji zaključati red škole za svaku zahvaćenu školu stabilnim redoslijedom i zaseban globalni zaštitni red za SUPERADMIN-a, revalidirati aktera te provjeriti završni efektivni skup. Za pozive vanjskom Authu predvidjeti trajni međustatus i postupak usklađivanja pri pogrešci. Naslijeđene operacije još nemaju tu trajnu zaštitu, pa je aktivacija blokirana. Pozivi, sesije, višestruke ovlasti, grantovi runtime ulozi te odobreni prijelaz pripadaju kasnijim fazama.

### NK Demo – postupak kompatibilnosti manifesta 0B.2

Stari manifest i paketi ostaju neizmijenjeni. Postojeći paket pretražuje dodatne školske tablice i ulazne FK-ove. Nakon početnog prijenosa pronašao bi redove u `school_memberships` i dodatne ulazne veze. To je očekivano odbijanje postojećih zaštita. Paket za uklanjanje ostaje izvan uporabe nakon 0011/0012, dok se posebno ne potvrdi kompatibilnost.

Za odobreni kompatibilni postupak koristiti **dodatak uz postojeći manifest s oznakom 0B.2**. Vezati ga uz otisak izvorne datoteke manifesta, UUID škole, izvornu sezonu i izvorne korisničke/Auth UUID-ove. Pod istim zaključavanjima dokazati točan skup `school_memberships`, `school_membership_roles`, `school_coach_assignments` i `school_parent_links` usporedbom punih ključeva i pripadajućih vrijednosti u oba smjera s odgovarajućim izvornim retcima. Provjeriti obje strane svih novih FK-ova. Dodatni članovi, uloge, promijenjeni redovi, pozivi, radne sesije, audit ili veze tih demo računa s drugom školom zaustavljaju postupak dok se njihov učinak zasebno ne odobri. Zadržati provjere izvornog manifesta, zaštitu globalnih računa i ostalih škola, `DRY_RUN` i obvezni transakcijski rollback. U 0B.2 pripremljena je specifikacija dodatka. Stvarni manifest nije ponovno generiran i postupak uklanjanja nije izvršen.

### Lokalna provjera

`bash tests/multi-school-phase-0b2.sh` pokreće izolirani PostgreSQL 17.12 bez mreže i trajnog volumena. Isti se test provodi nad aktivnim i povijesnim nizom s arhiviranom 0005. Sintetički NK Demo generira se samo za jednokratnu bazu testa. Provjere uspoređuju snimke svih postojećih javnih tablica prije i nakon prijenosa, uključujući korisničke identifikatore, sportske podatke i sintetički objekt NK MARSA. Dodatno se provjeravaju ponavljanje i konkurentni prijenos, rollback pri namjernom odstupanju i odbijanje veza preko škole, izravne privilegije, RLS i utrka za isti otvoreni poziv.

## Implementirana lokalna faza 0B.3

Novi model odabire se serverski kroz `ENABLE_LOCAL_WORK_SESSIONS=true`. Zadana vrijednost je isključeno. App startup odbija uključivanje u produkciji i na Vercelu te zahtijeva lokalni PostgreSQL i lokalni Supabase Auth, odnosno izolirane testne adaptere. Stari router ostaje jedini put kada je postavka isključena. Kada je uključena, montira se samo router radnih sesija. Naslijeđeni poslovni endpointi tada vraćaju `403 WORK_CONTEXT_MODULE_UNAVAILABLE`. Time se odgađaju sportske i administrativne poslovne operacije te sprječava dodjela legacy ovlasti.

### Identitet, protokol i radna sesija

`POST /api/auth/login` provodi prijavu kroz Supabase Auth i provjerava dobiveni token kroz `auth.getUser(token)`. Za radnu sesiju zahtijeva valjani `sub`, ulogu Auth tokena `authenticated`, stabilni UUID `session_id`, istek i dokaz autentifikacije lozinkom iz provjerenog `amr`. Aplikacijski račun traži se isključivo preko `auth_user_id` i mora biti globalno aktivan. Pristupni i refresh token vraćaju se autentificiranom klijentu samo kao dio prijave uz `Cache-Control: no-store`. Tokeni se ne spremaju u radnu ili auditnu tablicu. Klijentska pohrana i UX pripadaju kasnijoj fazi. Postojeći login izvan novog modela ostaje kompatibilan.

Server otvara radnu sesiju samo nakon prijave lozinkom na novom endpointu. Stari bearer i token obnovljen iz nepoznate Auth sesije dobivaju `LOGIN_REQUIRED`. Različite Auth sesije daju neovisne radne sesije, a obnovljeni token iste Auth sesije dijeli radni kontekst. Sesija ima lokalni tvrdi rok od 12 sati od otvaranja. Kod isteka ili opoziva prethodni `session_id` ostaje zapreka ponovnom otvaranju. Prije uvođenja čišćenja tih redaka treba dokazati da stari Auth tokeni i sesije više ne mogu biti prihvaćeni.

Stanje odgovora veže globalnog korisnika, radnu sesiju, verziju i tip autoriziranog konteksta. Verzije se prenose kao decimalni stringovi. Poslužitelj automatski odabire jedini dostupni kontekst pri otvaranju. Više opcija zahtijeva izbor, a korisnik bez konteksta ima samo identitetske rute. Pozivnice i oporavak još nisu dostupne operacije. Svaku školsku opciju određuju aktivna škola, članstvo i točno jedna uloga. Odvojene ovlasti ostaju odvojene čak i kad isti račun ima sistemsku ovlast. Ulazak u administrativni kontekst zahtijeva kontrolirani razlog `MEMBERSHIP_ADMINISTRATION`, `SCHOOL_SETTINGS` ili `ADMINISTRATIVE_REVIEW`. Administrativni kontekst ne otvara pojedinačne sportske podatke.

| Ruta | Ugovor u novom modelu |
| --- | --- |
| `POST /api/auth/login` | E-mail i lozinka kroz Supabase Auth. Otvara jednu radnu sesiju za potvrđeni Auth session ID. |
| `GET /api/auth/me` | Vlastiti profil, sesija, kontekst i verzija. Provjerava opoziv i ponovno procjenjuje odabranu ulogu. |
| `GET /api/me/contexts` | Vraća trenutno dostupne školske opcije, zasebnu sistemsku opciju i dopuštene škole za administrativni kontekst. Vraća i novu verziju ako je prije odabrani kontekst ukinut. |
| `PUT /api/me/context` | `expectedVersion` i `kind` te, prema vrsti, `schoolId`, `role` ili `reason`. Cilj se provjerava u zaključanoj transakciji. Zastarjela verzija dobiva 409. |
| `POST /api/auth/logout` | `expectedVersion`. Opoziva samo radnu sesiju koja pripada potvrđenom Auth session ID-u. |

Sve nove rute traže `X-Work-Session-Protocol: 1` i vraćaju `no-store`. Klijent koristi `GET /api/auth/me` za ponovnu sinkronizaciju nakon 409. Promjena konteksta zaključava korisnika, sesiju i relevantne retke škole, članstva i uloge, pa dvije konkurentne promjene iste verzije mogu imati samo jedan uspjeh. Ukidanje članstva, škole ili uloge najkasnije pri sljedećem čitanju uklanja postojeći kontekst i povećava verziju. Za odjavu je dovoljan aktualni identitet radne sesije i verzija. Nema globalne odjave kroz Supabase u ovoj ruti.

### Vjerodajnice, audit i uvjeti daljnjeg rada

[0013](../supabase/migrations/0013_work_session_security.sql) dodaje `user_auth_security`, `work_session_security_events` i ograničene mehanizme opoziva uz postojeće `work_sessions`. Privatna funkcija `advance_work_session_credentials` povećava `credential_version`, postavlja vremensku granicu svježe autentifikacije i opoziva radne sesije pod istim zaključavanjem korisnika. Pri globalnoj deaktivaciji, promjeni Auth veze ili promjeni legacy sažetka lozinke uski okidač provodi isti postupak. Novi korisnik pod obvezom promjene lozinke ima identitetski kontekst, bez izbora škole. Za budući vanjski reset treba prvo postaviti obvezu i opozvati aplikacijske sesije. Nakon potvrđene promjene kroz Auth treba dovršiti postupak i zahtijevati svježu prijavu. Budući tijek mora definirati siguran oporavak nakon prekida između baze i Autha.

Opoziv vrijedi za aplikaciju. Ponašanje stvarnog Supabase refresh/odjave, dostupnost stabilnog `session_id` i kontinuitet `amr` kod obnove još treba dokazati u odobrenom okruženju. Supabase token može ostati kriptografski valjan. Akcije uspjeha i promjene konteksta upisuju se unutar njihove transakcije. Relevantna odbijanja upisuju se izvan transakcije koja se povukla, uz stabilan kod i dostupne provjerene identifikatore. Razlozi ulaska u školsku administraciju biraju se iz fiksnog skupa radi zaštite od slučajnog zapisa tajni ili osobnih podataka.

Prije produkcijske primjene ostaju završna sinkronizacija članstava, migracijska evidencija i kompatibilnost manifesta NK Demo. Faza 0B.4 zasebno treba prebaciti autorizaciju poslovnih modula na provjerenu sesiju i kontekst, provjeriti verziju unutar mutacije i dovršiti zaštitu posljednjeg administratora. Produkcijski PostgreSQL runtime, TLS, grantovi, Data API, dostava e-pošte i stvarni Auth ostaju van lokalne potvrde.

Lokalni integracijski test `bash tests/work-sessions-phase-0b3.sh` koristi stvarni izolirani PostgreSQL 17.12 te HTTP simulaciju Supabase Autha koja provjerava potpis i istek sintetičkih tokena. Provjerava obje verzije routera, identitete i globalnu deaktivaciju, jedno ili više članstava i uloga, prazni kontekst, zasebne uređaje, dijeljenje iste sesije, konkurentni odabir, audit, obveznu promjenu lozinke i opoziv. Nema stvarnih Auth računa ili produkcijskih podataka.

## 0B.4 – lokalni autorizacijski pilot i blokade

Ovo je djelomična implementacija faze 0B.4. [Inventar](multi-school-business-inventory.md) navodi rute i metode repozitorija. Poslovni pilot ima šest ruta. Ostali poslovni moduli ostaju zaštićeni postojećom blokadom novog routera. Spremnost za 0B.5 je NE.

### Matrica lokalnog pilota

| Aktivni kontekst | Profil škole | Uređivanje profila | Sezone | Kategorije | Sportski, roditeljski i izvozni moduli |
| --- | --- | --- | --- | --- | --- |
| SUPERADMIN, globalni | Odbijeno | Odbijeno | Odbijeno | Odbijeno | Blokirano |
| SUPERADMIN, administracija škole | Aktivna škola | Aktivna škola | Aktivna škola | Aktivna škola, zbirni broj bez pojedinačnih igrača | Blokirano |
| SCHOOL_ADMIN | Aktivna škola | Aktivna škola | Aktivna škola | Aktivna škola | Blokirano |
| HEAD_COACH | Aktivna škola | Odbijeno | Aktivna škola | Kategorije s aktivnim HEAD_COACH zaduženjem | Blokirano |
| ASSISTANT_COACH | Aktivna škola | Odbijeno | Aktivna škola | Kategorije s aktivnim ASSISTANT_COACH zaduženjem | Blokirano |
| PARENT | Aktivna škola | Odbijeno | Odbijeno | Odbijeno | Blokirano, uključujući portal u novom modelu |
| Bez aktivnog školskog konteksta | Odbijeno | Odbijeno | Odbijeno | Odbijeno | Dostupne samo rute 0B.3 za identitet i kontekst |

Ova matrica opisuje implementirane putove. Poslovna prava preostalih modula ostaju prema prethodno odobrenoj matrici i naslijeđenom ponašanju. Za buduću prilagodbu roditelj mora koristiti konkretne veze s djecom, trener povijesnu kategoriju zapisa i aktualno zaduženje aktivne uloge, a sistemski kontekst administraciju bez individualnih sportskih podataka. Skup autoriziranih redaka mora biti određen prije svake analize i izvoza.

### Transakcija, runtime i RLS

- Lokalni `ENABLE_LOCAL_WORK_SESSIONS=true` i lokalni `DATABASE_RUNTIME_URL` otvaraju pilot. Radne sesije zadržavaju zasebnu servisnu vezu. Produkcijski/Vercel startup i dalje odbija novi model. Standardni `DATABASE_URL` ne služi kao fallback za poslovne upite pilota. Novi runtime provjerava TLS certifikat kada koristi TLS.
- Poslovni zahtjev šalje `X-Work-Session-Protocol`, `X-Work-Session-Id` i `X-Context-Version`. Server provjerava Supabase token, a unutar iste PostgreSQL transakcije provjerava stvarni `session_user`, `current_user`, vlasništvo, atribute uloge i članstva. SQL zatim zaključava identitet, stanje vjerodajnica, sesiju, školu, članstvo/ulogu i, po potrebi, zaduženja. Profil škole uzima zaključavanje za zapis prije promjene. Zastarjela verzija vraća 409, a rezultat se vraća nakon uspješnog završetka transakcije.
- [0014](../supabase/migrations/0014_business_context.sql) uvodi zasebnu ulogu `academy_business_runtime`, početno NOLOGIN. Lokalni operator omogućuje LOGIN i postavlja vjerodajnicu odvojeno od migracije. Uloga ima SELECT samo nad školama, sezonama i kategorijama te stupčani UPDATE dopuštenih kontakata i naziva škole. Izravni pristup djeci, sigurnosnim tablicama i auditnim sekvencama nije dodijeljen. Ni postojeći `academy_runtime` ni Data API uloge ne dobivaju EXECUTE nad novim funkcijama.
- Funkcije s povišenim ovlastima imaju fiksni prazan `search_path` i kvalificirana imena. Usko ograničen bind smije pozvati namjenski serverski login i potvrđuje podatke u vlastitoj transakciji. Opseg je privatni red označen identitetom backend procesa i transakcije. Iz iste transakcije nema vezanja drugog konteksta. Red iz prethodne transakcije ne daje pristup i može se prepisati pri idućem korištenju procesa. Prije produkcije definirati životni ciklus privatnih zapisa iza ugašenih procesa. Sažetak kategorije provjerava kategoriju prije agregiranja i vraća samo postojeću projekciju trenera i broja igrača.
- Restriktivne politike RLS-a pilota vežu svako čitanje ili pisanje uz potvrđeni opseg. Na tri tablice javne postojeće politike preusmjerene su samo na poznate legacy uloge, bez promjene uvjeta tih politika. Time runtime pilota ne koristi pomoćnike `is_coach_assigned_to_category` i `is_head_coach_assigned_to_category`. Njihove stare semantike i širi izravni Data API grantovi ostaju prepreka za dovršetak faze. Prije produkcije popisati stvarne legacy potrošače i sve metapodatke vlasništva, nasljeđivanja, zadanih ACL-ova, sekvenci i RPC-a.

### Administratori, audit i NK Demo

[0015](../supabase/migrations/0015_administrator_invariants.sql) priprema odgođene provjere posljednjeg aktivnog administratora. Serijski zaštitni red prisiljava konkurentne pokušaje da ponovno provjere završno stanje; pri višoj izolaciji konflikt može prekinuti transakciju. Zaštita obuhvaća stanje računa, vezani Auth UUID, obveznu promjenu lozinke, članstvo, dodijeljenu ulogu, status škole i globalnu ulogu. Platform Administration je izuzeta. Zaštita je zadano neaktivna radi postojeće projekcije. Prije uključivanja treba zaustaviti stare upise i uskladiti članstva. Vanjsko stanje Supabase Autha i postupak usklađivanja prekida vanjskog poziva ostaju zasebni preduvjeti.

Privremeni rok radne sesije ostaje 12 sati samo u lokalnom načinu. Tvrdi rok ograničava trajanje zlouporabe sesije, ali može prekinuti duži legitimni rad. Konačno trajanje, neaktivnost, način nastavka rada i usklađivanje s Authom trebaju korisničko odobrenje. Fiksni kodovi razloga dovoljni su za klasifikaciju ulaska u administrativni kontekst bez bilježenja slobodnog teksta. Za potpun audit većih poslovnih modula još treba vezati konkretni zahvat i cilj uz provjereni kontekst. Lokalni ograničivači pokušaja pokrivaju prijavu i radne rute putem postojeće memorijske implementacije. Distribuirani brojač, pouzdana IP atribucija i politika zadržavanja auditnih zapisa još su otvoreni.

NK Demo manifest i paket ostaju neizmijenjeni. Uz 0011–0013 dodatno pregledati 0014 politike i odgođeni 0015 okidač nad školom kao uvjet nove verzije kompatibilnosti. Izvorni paket ostaje izvan uporabe nakon novih migracija. Ne dopuštati novi okidač po imenu bez provjere dosega, definicije i rollbacka. NK Demo i NK MARSA ostaju očuvani; lokalni test pokreće sintetičke podatke.

### Blokada nastavka

Povijesne operacije, masovne mutacije, izračuni, agregati, izvješća i izvozi naslijeđenog repozitorija imaju neovisne upite i različita pravila po kategoriji zapisa. Uključivanje tih ruta samo zamjenom korisničke uloge u zahtjevu pustilo bi upite prije dokazivanja opsega, a preusmjeravanje na postojeći privilegirani pool zaobišlo bi novi RLS. Zato ostaju blokirani Dashboard, korisnici, igrači, polugodišta, treninzi i potvrđeni popisi, prisutnost, disciplina, evaluacije, razvoj, utakmice, turniri, analitika, izvješća, svi izvozi i roditeljski portal. Blokirane su i ostale školske, sezonske i kategorijske mutacije. Njihova lokalna prilagodba, izravni Data API i testovi poslovnih agregata, skupnih upisa i PDF/CSV/Excel izvoza ostaju uvjeti za zatvaranje 0B.4.

Produkcijska uloga backenda ostaje WARNING. Anonimni REST je ranije odbijen, autentificirani test ostaje UNKNOWN zbog PGRST301, a pg_graphql nije omogućen prema dostavljenom nalazu. Produkcijska evidencija i završna sinkronizacija članstava ostaju obvezne.

## 0B.4 – redoslijed lokalnih podfaza

| Podfaza | Opseg |
| --- | --- |
| 0B.4.1 | Postojeći sigurnosni temelj i pilot |
| 0B.4.2 | Administracija i matični podaci |
| 0B.4.3 | Treninzi, prisutnost i disciplina |
| 0B.4.4 | Performanse, evaluacije i individualni razvoj |
| 0B.4.5 | Utakmice i turniri |
| 0B.4.6 | Dashboard, analitika i izvješća |
| 0B.4.7 | Roditeljski portal |
| 0B.4.8 | Završna sigurnosna konsolidacija |

### 0B.4.2 – administracija i matični podaci

Ovo poglavlje nadopunjuje prethodnu matricu pilota. [Inventar poslovnih ruta](multi-school-business-inventory.md) sadrži 20 prilagođenih i 63 blokirane poslovne rute. Pet ruta radne sesije vodi se odvojeno. U inventar su dodani dinamički registrirani GET i POST za potvrđeni popis treninga, koji pripadaju podfazi 0B.4.3.

- **Globalni SUPERADMIN** može pregledati škole s administrativnim brojevima i promijeniti njihov status. Aktivacija traži uključenu transakcijsku zaštitu administratora i najmanje jednog efektivno aktivnog školskog administratora. Platform Administration izuzet je iz redovnog popisa i promjene statusa. Kreiranje škole ostaje blokirano. Trenutačni ugovor kreira aktivnu školu, a stvaranje pripadajućeg administratora ovisi o 0B.5. Nema trajnog brisanja.
- **SCHOOL_ADMIN i SUPERADMIN u administrativnom školskom kontekstu** upravljaju profilom, logotipom, sezonama i kategorijama isključivo aktivne škole. Logotip je postojeće polje `schools.logo` s data URL-om, bez poziva Supabase Storageu. Umetanje i uklanjanje logotipa dio je iste SQL transakcije. Izmjena polugodišta ostaje samo za SCHOOL_ADMIN, uz postojeće okidače za zaštitu evaluacija. Prilikom odabira aktualne sezone prethodna se razrješava u istoj transakciji. Dodjele trenera kroz zahtjeve za kategorije ostaju blokirane do 0B.5.
- **Matični podaci igrača** dostupni su školskom administratoru i trenerima s odgovarajućim aktivnim zaduženjem. Glavni trener može upisivati i uređivati igrače svojeg opsega, a pomoćni trener čita. Sistemski i administrativni SUPERADMIN te PARENT nemaju pristup tim rutama. Pri promjeni kategorije provjeravaju se izvorna i odredišna kategorija. Prijenos zaključava red igrača i provjerava jedinstven otvoren povijesni zapis te kronologiju. Stari zapis se zatvara i dodaje novi, uz očuvanje UUID-a igrača i referenci. Prikaz povijesti trenera filtrira se po kategoriji povijesnog retka. Sportske podređene rute ostaju blokirane.

[0016](../supabase/migrations/0016_administration_master_data.sql) proširuje namjenski runtime stupčanim privilegijama nad matičnim tablicama i ograničavajućim RLS pravilima za školu, kategoriju i ulogu. Stari RLS izrazi ostaju na poznatim naslijeđenim ulogama. Runtime ne koristi stare pomoćnike s JWT tvrdnjama i nema njihovu EXECUTE ovlast. U svakoj poslovnoj transakciji provjeravaju se stvarni login, efektivna uloga, članstva uloga, vlasništvo, RLS i efektivne nedopuštene tablične privilegije, uključujući one stečene kroz PUBLIC. PostgreSQL repozitorij pozvan iz ovog routera koristi isti transakcijski klijent bez otvaranja druge transakcije.

Privatni `request_scope` ovlašten je samo za točan backend PID i ID transakcije. Na uspješnom završetku uklanjaju se identitet, škola, uloga, razlog i kategorije iz retka, a oznaka transakcije zadržava zabranu drugog vezivanja. Pri rollbacku novi opseg se poništava. Operaterska funkcija `academy_business_private.prune_closed_backends()` uklanja do 1000 redaka bez živog backenda, preskače zaključane retke i nije dostupna runtimeu. Nije dodan produkcijski raspored održavanja. Aktivni backend pri ponovnoj uporabi zamjenjuje prošli red, a stari ID transakcije nikad ne otvara novi pristup.

Administrativne mutacije bilježe aktera, sesiju, školu kad je poznata, efektivnu ulogu, kod radnje, razlog školskog administrativnog konteksta i ishod. Zapis odbijene operacije zadržava se nakon povrata na savepoint. Rute odbijene prije uspostave vjerodostojnog poslovnog konteksta ne pripisuju se izmišljenom akteru ili školi.

NK Demo i NK MARSA ostaju očuvani. Nova dopuna manifesta mora obuhvatiti provjeru efektivnih 0016 politika i privilegija te dokazati da nova auditna tablica i održavanje opsega nemaju nuspojave u operaciji nad demonstracijom. Izvorni manifest i fail-closed paket za uklanjanje ostaju neizmijenjeni. Ova faza ne uklanja školu ili podatke.

Produkcijska aktivacija ostaje blokirana. Potrebni su završna sinkronizacija, migracijska evidencija, provjera stvarnog runtimea i autentificiranog Data API-ja, usklađivanje efektivnih grantova te neovisna potvrda Autha. Ove se provjere ne zamjenjuju lokalnim simulacijama.
