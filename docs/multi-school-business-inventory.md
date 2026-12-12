# Inventar poslovne autorizacije 0B.4

Putanje su relativne prema prefiksu `/api`. Novi model zahtijeva zaseban runtime pool. Sve poslovne rute izvan prilagođenog skupa odbija novi router. Brojevi isključuju pet zasebnih ruta radne sesije. Provjera zdravlja nije poslovna ruta.

Podfaza 0B.4.8 uspoređuje svih 79 dokumentiranih metoda i putanja sa stvarnim registracijama routera. Dvije disciplinske rute imaju zasebne obrađivače za trening i natjecanja te se svaka računa jednom. Četiri blokirane rute nemaju registraciju u novom routeru.

## Potpuno prilagođene poslovne rute (79)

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

## Djelomično prilagođene poslovne rute (0)

## Radna sesija (5)

- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`
- `GET /me/contexts`
- `PUT /me/context`

## Blokirano (4)

- `POST /schools`
- `GET /users`
- `POST /users`
- `PATCH /users/:id`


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
