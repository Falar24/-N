# Višestruke škole i uloge — faza 0B.1

Referentna verzija je `stable-2026-12-11-v8`, commit `d4d6d241ac39ccbee95d124d417ec22fc5cd1c88`. Ova faza isporučuje inventar, audit za ručno izvršavanje i plan. Sve opisane promjene modela, Autha i dozvola pripadaju kasnijim odobrenim fazama.

## Inventar repozitorija

| Migracija | Objekti i kontrola bitni za prijelaz |
| --- | --- |
| `0001_initial_schema.sql` | `schools`, `users`, `seasons`, `categories`, `coach_category_assignments`, `players`, `player_category_history`, `training_sessions`, `attendance_records`, `player_evaluations`, `development_plans`, `matches`, `match_appearances`, `parent_player_links`, `revoked_tokens`. `users.school_id` je obvezan FK a `role` je pojedinačna vrijednost. `auth_user_id` je jedinstven, bez FK-a prema Authu u ovoj migraciji. Jedinstveni indeks `lower(email)` i `set_updated_at` ostaju relevantni. |
| `0002_rls_policies.sql` | Politike razdvajaju globalnu, školsku, trenersku i roditeljsku vidljivost. Škola i uloga dolaze iz jednog retka `users`. Provjere kategorije traže zaduženje, ali ne uspoređuju `assignment_role` s aktivnom ulogom. `revoked_tokens` ima politiku uskraćivanja pristupa. |
| `0003_rls_hardening.sql` | Mijenja politike za korisnike, povijest igrača, kategorije, treninge i utakmice. Dodaje indekse za sezonu, trenere i autore sportskih zapisa. Efektivne politike čitati redom primjene. |
| `0004_multiple_head_coaches.sql` | Uklanja jedinstveni parcijalni indeks koji je ograničavao kategoriju na jednog glavnog trenera. `UNIQUE(category_id, user_id)` ostaje. |
| Udaljena `0005` | `PROJECT.md` i `CHANGELOG.md` bilježe povijesnu primjenu. Datoteka nedostaje u verzioniranom nizu. Pribaviti vjerodostojni izvor i usporediti katalog, zapis migracija i efektivne ovlasti. Sama verzija u evidenciji ne dokazuje sadržaj. |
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
- **Pozivi i računi.** Pri redovnom pristupu tražiti valjan poziv i dokaz vlasništva nad adresom. Novi korisnik postavlja vlastitu lozinku, postojeći zadržava vjerodajnice. Vlasnik potvrđene adrese prihvaća ili odbija u aplikaciji. Pri prihvaćanju transakcijski provjeriti poziv, rok, važeća prava i pripadnost predloženih veza školi. Povezati potvrđeni Auth identitet te zajedno upisati članstvo i zatvoriti poziv. Opoziv i ponovno izdavanje zaustavljaju stare pokušaje. Odgovor, status i vrijeme postupka ne smiju otkrivati postoji li globalni račun. Izravna dodjela dodatnih ovlasti odnosi se na aktivnog člana iste škole. Korisnik bez članstva ima samo vlastiti profil i pozive. `SUPERADMIN` može izravno dodijeliti članstvo i kreirati novi račun. Privremena lozinka se prikazuje samo pri izdavanju i zahtijeva promjenu prije školskog pristupa. Potvrda adrese mora biti stvarna, a postojeći račun zadržava lozinku.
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
