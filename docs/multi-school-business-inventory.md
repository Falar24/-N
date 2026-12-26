# Inventar poslovne autorizacije 0B.4

Putanje su relativne prema prefiksu `/api`. Novi model zahtijeva zaseban runtime pool. Sve poslovne rute izvan prilagođenog skupa odbija novi router. Brojevi isključuju šest zasebnih ruta radne sesije. Provjera zdravlja nije poslovna ruta.

Podfaza 0B.4.8 uspoređuje svih 79 dokumentiranih metoda i putanja sa stvarnim registracijama routera. Dvije disciplinske rute imaju zasebne obrađivače za trening i natjecanja te se svaka računa jednom. Četiri blokirane rute nemaju registraciju u novom routeru.

## Potpuno prilagođene poslovne rute (99)

- `GET /schools/current`
- `GET /schools/:id`
- `PATCH /schools/:id`
- `GET /seasons`
- `GET /categories`
- `GET /categories/:id`

- `GET /schools`
- `PATCH /schools/:id/status`
- `POST /schools/:id/logo`
- `POST /seasons`
- `PATCH /seasons/:id`
- `GET /seasons/:id/semesters`
- `PATCH /seasons/:id/semesters/:kind`
- `POST /categories`
- `PATCH /categories/:id`
- `GET /players`
- `GET /players/:id`
- `POST /players`
- `PATCH /players/:id`
- `POST /players/:id/change-category`

- `GET /trainings`
- `GET /trainings/:id`
- `POST /trainings`
- `PATCH /trainings/:id`
- `POST /trainings/:id/deletion-preview`
- `DELETE /trainings/:id`
- `GET /trainings/:id/roster`
- `POST /trainings/:id/roster`
- `GET /trainings/:id/attendance`
- `POST /trainings/:id/attendance`
- `GET /players/:id/attendance`
- `GET /scoring/rules`
- `POST /scoring/rules`

- `GET /players/:id/development-plans`
- `GET /development-plans`
- `POST /development-plans`
- `PATCH /development-plans/:id`
- `GET /trainings/:id/evaluation-editor`
- `PATCH /trainings/:id/evaluation-editor/:playerId/baseline`
- `GET /players/:id/semester-progress`
- `GET /categories/:id/evaluation-frequency`
- `PATCH /categories/:id/evaluation-frequency`
- `GET /categories/:id/periodic-evaluations`
- `POST /categories/:id/periodic-evaluations`

- `GET /scoring/events/:type/:id`
- `POST /scoring/events/:type/:id`
- `GET /players/:id/evaluations`
- `GET /evaluations`
- `POST /evaluations`
- `PATCH /evaluations/:id`
- `GET /players/:id/matches`
- `GET /tournaments`
- `POST /tournaments`
- `PATCH /tournaments/:id`
- `GET /matches`
- `GET /matches/:id`
- `POST /matches`
- `PATCH /matches/:id`
- `GET /matches/:id/appearances`
- `POST /matches/:id/appearances`
- `GET /players/:id/scoring`

- `GET /dashboard`
- `GET /dashboard/advanced`
- `GET /dashboard/advanced/calendar`
- `GET /dashboard/advanced/obligations`
- `GET /analytics`
- `GET /reports/metadata`
- `POST /reports/generate`
- `POST /reports/generated-csv`
- `POST /reports/generated-xlsx`
- `POST /reports/validate-print`
- `GET /reports/preview`
- `GET /reports/csv`

- `POST /parent/reports/generate`
- `POST /parent/reports/generated-csv`
- `POST /parent/reports/generated-xlsx`
- `POST /parent/reports/validate-print`
- `GET /parent/reports/options`
- `GET /parent/children`
- `GET /parent/children/:playerId`

- `GET /users`
- `PATCH /users/:id`

- `GET /invitations`
- `POST /invitations`
- `POST /invitations/:id/resend`
- `POST /invitations/:id/revoke`
- `POST /invitations/lookup`
- `POST /invitations/accept`
- `POST /invitations/decline`

### Pozivnice 0B.5.2

Administrator izdaje poziv za aktivnu školu s poljima `email`, `roles`, opcionalnim `coaching_assignments` i `parent_links`. Poziv za ulogu školskog administratora traži isti jednokratni dokaz ponovne autentikacije kao promjene članstava. Izdavanje i ponovno izdavanje vraćaju jednokratni aplikacijski kod. Pregled ga ne vraća, a baza pohranjuje samo njegov sažetak. Ponovno izdavanje poništava prethodni važeći kod i pokreće novi rok od sedam dana.

Primatelj se prijavljuje postojećim Supabase računom. Novi primatelj kroz Supabase poziv potvrđuje adresu, postavlja vlastitu lozinku kroz Supabase Auth i prijavljuje se lozinkom. Zatim poziva `accept` ili `decline` s potvrđenim Bearer tokenom, zaglavljem `X-Work-Session-Protocol: 1` i poljem `token`. Pri prvom prihvaćanju šalje i `first_name` te `last_name`. Valjano prihvaćanje atomski aktivira školsko članstvo i predložene ovlasti.

Opcionalna Supabase Auth dostava za aktivaciju računa zahtijeva odobrenu HTTPS putanju `SUPABASE_INVITATION_REDIRECT_URL` i postojeću serversku Auth konfiguraciju. Za ručni unos kod se dostavlja zasebnim sigurnim kanalom. Stvarna dostava, povratna Auth putanja i postavljanje lozinke preduvjeti su produkcijske aktivacije.

### Ugovor upravljanja članstvima 0B.5.1

`GET /users` vraća `users` za aktivnu školu, sa statusom članstva, popisom školskih uloga, zaduženjima i roditeljskim poveznicama. Dopušten je samo aktivni kontekst `SCHOOL_ADMIN`. Vraćeni status `active` opisuje aktivno članstvo i aktivan identitet. Polje `roles` predstavlja više mogućih uloga.

`PATCH /users/:id` prima jedan objekt s poljem `action` i vraća `user` s aktualnim školskim stanjem.

| `action` | Dodatna polja |
| --- | --- |
| `grant_role`, `revoke_role` | `role` (`SCHOOL_ADMIN`, `HEAD_COACH`, `ASSISTANT_COACH` ili `PARENT`) |
| `deactivate_membership` | Bez dodatnih polja |
| `set_coach_assignment` | Trenerski `role`, `category_id`, logičko `assigned` |
| `set_parent_link` | `player_id`, logičko `linked`, pri povezivanju `relationship` (`parent` ili `guardian`) |

Za stvarnu dodjelu ili opoziv `SCHOOL_ADMIN` te deaktivaciju članstva s tom ulogom potrebno je zasebno se prijaviti lozinkom kroz postojeći `POST /auth/login`. Izvorni Bearer token i zaglavlja radnog konteksta ostaju na zahtjevu, a pristupni token nove prijave iste osobe šalje se kroz `X-Work-Session-Reauth`. Dokaz vrijedi pet minuta od prijave i troši se jednom pri potvrđenoj mutaciji. Osvježavanje tokena ili slanje istog Bearer tokena ne zadovoljava taj uvjet.

Opoziv ostavlja neaktivni red uloge zbog povijesti i referenci sesija. Uklonjena zaduženja i roditeljske poveznice bilježe se u auditu i ne vraćaju se automatski pri novoj dodjeli. Operacije nad globalnim identitetom, lozinkom ili drugim školama odbijaju se.

## Djelomično prilagođene poslovne rute (0)

## Sistemska administracija 0B.5.3

- `GET /system/users`
- `GET /system/enrollment-categories`
- `POST /schools`
- `POST /users`
- `POST /system/users/:id/deactivate`
- `POST /system/users/:id/reset-password`
- `POST /system/users/:id/grant-global`
- `POST /system/users/:id/revoke-global`
- `POST /system/users/:id/grant-school-admin`
- `POST /system/users/:id/revoke-school-admin`

Rute zahtijevaju sistemski kontekst i novi jednokratni dokaz zasebne prijave. `POST /users` prima `email`, `first_name`, `last_name`, `password` i `enrollments` sa školom, ulogama i opcionalnim trenerskim zaduženjima i roditeljskim poveznicama. Postojeći identitet koristi pozivnicu za novu školu. Dodjela ili opoziv školskog administratora traži `school_id` i postojeće aktivno članstvo. Reset prima `password`.

Za `POST /schools` pošalji `name`, `short_name` i `administrator` s podacima novog računa. Škola postaje dostupna nakon uspješne promjene početne lozinke prvog administratora. Korisnik stvarno potvrđuje e-mail i šalje `currentPassword` i `newPassword` na `POST /auth/change-initial-password`, zatim se ponovno prijavljuje. Provjera pristupa koristi radnu sesiju i stanje vjerodajnica u bazi.

Auth račun nastaje blokiran. Nakon potvrđenog transakcijskog upisa pokušavaju se ukloniti blokada i zatražiti e-mail potvrde. Kod potvrđenog rollbacka briše se novokreirani Auth račun. Kod prekida ili nejasnog ishoda provjeri vezu potvrđenog aplikacijskog identiteta s Auth računom prije ručnog uklanjanja blokade ili čišćenja nepotvrđenog računa. Za potvrđeni račun oznaku `pending_auth_activation` uklanja ovlašteni operater tek nakon potvrđenog uklanjanja Auth blokade i ponovne provjere da je isti identitet aktivan u aplikaciji. `AUTH_PROVISIONING_ACTIVATION_REQUIRED` označava uspješan PostgreSQL upis uz nedovršeno aktiviranje na Authu. `PASSWORD_RESET_INCOMPLETE` zadržava blokadu školskih podataka i dopušta novi pokušaj reseta uz novu ponovnu autentikaciju. `AUTH_DEACTIVATION_INCOMPLETE` znači da je pristup aplikaciji već opozvan i da se blokada na Authu može ponovno zatražiti. Dostavu potvrde i postupke oporavka treba potvrditi na odobrenom Supabase okruženju prije aktivacije.

U 0B.5.4 prihvat pozivnice zaključava postojeći identitet prije dodjele članstva. Samoopoziv globalne ili školske administratorske uloge prolazi uz jednokratni dokaz nove prijave i drugog efektivnog administratora. Opozvani kontekst prestaje vrijediti pri sljedećem zahtjevu. Ako je Auth već promijenio lozinku, ali PostgreSQL nije dovršio operaciju, korisnik ponavlja obveznu promjenu s posljednjom prihvaćenom lozinkom kao trenutnom.

## Radna sesija (6)

- `POST /auth/login`
- `POST /auth/logout`
- `POST /auth/change-initial-password`
- `GET /auth/me`
- `GET /me/contexts`
- `PUT /me/context`

## Blokirane poslovne rute iz inventara (0)

Trajno brisanje škole predviđeno je u fazi 0C.


## Inventar ugovora repozitorija (95)

Naslijeđeni `AcademyRepository` zadržava ove metode u starom načinu rada. Novi model koristi ograničene upite i odabrane metode repozitorija na istom transakcijskom klijentu. Ponovna uporaba ovih metoda u novom modelu traži izričitu provjeru svakog upita, pomoćnih poziva i izvoza.

- `ping`
- `isTokenRevoked`
- `revokeToken`
- `findUserById`
- `findUserByEmail`
- `findUserByAuthUserId`
- `linkAuthUserId`
- `toPublicUser`
- `getAssignedCategoryIdsForCoach`
- `getLinkedPlayerIdsForParent`
- `getDashboardCategories`
- `getDashboardGlobal`
- `countDashboardCoaches`
- `getAnalyticsData`
- `getDashboardOperations`
- `getDashboardSummary`
- `hasSchool`
- `getSchoolById`
- `listSchoolsWithCounts`
- `createSchoolWithDefaults`
- `updateSchoolStatus`
- `updateSchoolProfile`
- `updateSchoolLogo`
- `listUsers`
- `createUser`
- `updateUser`
- `getEvaluationFrequency`
- `saveEvaluationFrequency`
- `listPeriodicAssessments`
- `createPeriodicAssessment`
- `listSemesters`
- `saveSemester`
- `listSemesterBaselines`
- `correctSemesterBaseline`
- `listSeasons`
- `getSeasonById`
- `findSeasonByName`
- `createSeason`
- `updateSeason`
- `listCategories`
- `getCategoryById`
- `getCategoryDetailsById`
- `createCategory`
- `updateCategory`
- `listPlayers`
- `getPlayerForParentReport` (namjenska SQL projekcija)
- `getPlayerCategoryIdsForReport`
- `getPlayerById`
- `getPlayerDetailsById`
- `createPlayer`
- `updatePlayer`
- `changePlayerCategory`
- `getPlayerAttendanceHistory`
- `listTrainings`
- `listTrainingCoachOptions`
- `getTrainingById`
- `getTrainingDetailsById`
- `createTraining`
- `updateTraining`
- `deleteTraining`
- `listTrainingRosterRevisions`
- `saveTrainingRoster`
- `trainingRosterEvidence`
- `getTrainingAttendanceMembership`
- `getTrainingAttendance`
- `upsertTrainingAttendance`
- `listScoringRules`
- `createScoringRules`
- `listEventDiscipline`
- `saveEventDiscipline`
- `listPlayerEvaluations`
- `listEvaluations`
- `getEvaluationById`
- `createEvaluation`
- `updateEvaluation`
- `listPlayerDevelopmentPlans`
- `listDevelopmentPlans`
- `getDevelopmentPlanById`
- `createDevelopmentPlan`
- `updateDevelopmentPlan`
- `getCompetitionPlayer` (namjenska SQL projekcija)
- `getPlayerMatchHistory`
- `listTournaments`
- `getTournament`
- `saveTournament`
- `listMatches`
- `getMatchById`
- `getMatchDetailsById`
- `createMatch`
- `updateMatch`
- `getMatchAppearances`
- `upsertMatchAppearances`
- `getAnalyticsOverview`
- `getParentChildrenProfiles`
- `getParentChildProfileByPlayerId`

### Lokalno sučelje 0B.6.1

Za lokalni rad zajedno uključiti `ENABLE_LOCAL_WORK_SESSIONS` i `VITE_ENABLE_LOCAL_WORK_SESSIONS` te koristiti lokalne PostgreSQL i Supabase usluge. Preglednik obnavlja radnu sesiju nakon serverske provjere kratkotrajne HttpOnly i SameSite=Strict sesijske oznake. HTTPS koristi Secure oznaku, a HTTP je dopušten samo na lokalnoj adresi. Lozinke i osvježavajući tokeni ne pohranjuju se. Nakon isteka potrebna je nova prijava. Postojeći način prijave koristi se dok je nova zastavica sučelja isključena.

Korisnik može unijeti kod pozivnice ili otvoriti adresu s parametrom `invitation`. Kod se uklanja iz adresne trake i čuva u memoriji obrasca. Novi korisnik najprije otvara Supabase pozivnicu za potvrdu e-maila, zatim u otvorenom obrascu postavlja lozinku i potvrđuje odabranu pozivnicu. Nakon migracije 0035 poslužitelj prema potvrđenoj adresi pozvanog računa vraća samo ID pozivnice i naziv škole. Za više pozivnica odabir je obvezan. Za prihvat i odbijanje uvijek se zahtijeva nova prijava lozinkom. Izravno kreirani račun potvrđuje e-mail i prijavljuje se početnom lozinkom prije obvezne promjene. Dostavu e-pošte, povratne adrese, potvrdu identiteta i oporavak sa stvarnim Supabase Authom treba potvrditi prije produkcijske aktivacije.

Podfaza 0B.6.2 sinkronizira kartice istog preglednika signalima bez vjerodajnica. Svaki je uređaj zasebna radna sesija. Pri promjeni konteksta sučelje uklanja prethodne module, filtre i izvješća te prekida stare zahtjeve. Migracija `0027_work_scope_revision.sql` omogućuje provjeru promjene trenerskih zaduženja i roditeljskih poveznica pri sljedećem poslovnom zahtjevu.

Podfaza 0B.6.3 povezuje školska članstva, pozivnice i sistemsku administraciju s postojećim operacijama. Migracija `0028_system_administration_directory.sql` dodaje sistemske projekcije računa, članstava i naziva kategorija za dodjelu zaduženja. Projekcije ne sadrže sportske podatke pojedinaca ni Auth vjerodajnice. Aktivacijski status prikazuje stanje aplikacijskog računa. Auth potvrda e-pošte ostaje zaseban produkcijski preduvjet.

Podfaza 0B.6.4 usklađuje uređivanje kategorije s upravljanjem zaduženjima kroz školska članstva, razlikuje odbijenu radnju od opoziva radnog konteksta i odbacuje odgovore koji zastare tijekom dekodiranja. Prije produkcijske aktivacije potrebno je potvrditi stvarni Supabase Auth, dostavu potvrda i pozivnica, oporavak djelomičnih Auth operacija te ponašanje sesijskog kolačića i ograničavanja zahtjeva iza produkcijskog proxyja.
