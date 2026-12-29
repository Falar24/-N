# Povijest razvoja

Sažetak prema dosadašnjem radu, ne potpuni Git log. SHA/tagove provjeriti na GitHubu prije povratka na staru verziju.

## v12.5 — Pozivnice i obnova pristupa

- Za novi račun šalje se pozivnica, a za postojeći poveznica za prijavu ili potvrdu adrese. Administrator vidi zaseban ishod zahtjeva za e-poštu. Ponovno izdavanje poništava prethodni kod.
- U opciji „Nastavi aktivaciju” prijava lozinkom pronalazi aktivne pozivnice potvrđene adrese. Korisnik odabire školu i izričito prihvaća ili odbija pozivnicu. Za nepostavljenu ili zaboravljenu lozinku može zatražiti poveznicu za obnovu.
- Nema nove migracije. Potrebna je postojeća migracija 0035. U Supabase Auth provjeriti dopuštene povratne URL-ove za pozivnicu i korijen aplikacije te predloške Invite, Magic Link, Confirm signup i Reset Password s poveznicom `{{ .ConfirmationURL }}`.

## v12 — Povijesni treninzi i instalacija aplikacije

- Održani treninzi mogu imati nepoznatu vrstu i satnicu. U broj održanih treninga ulaze svi, a u zbroj i prosjek trajanja samo oni s poznatim trajanjem. Nedostajući podaci mogu se naknadno dopuniti.
- Migracija `0031_historical_training_metadata.sql` prethodi objavi aplikacije. Uvoz povijesnih podataka zaseban je korak. Za nepoznatu satnicu oba vremena ostaju `NULL`, a za nepoznatu vrstu koristi se `unknown`.
- Instalacija aplikacije dostupna je svim ulogama u Postavkama. Dijalog se pokreće samo na zahtjev korisnika.

## v11 — Pojednostavljenje turnira

- Turnir može trajati jedan ili više dana. Svaka momčad ima svoj sastav i neobvezan plasman. Premještanje igrača čuva poziv, nastup i ocjenu.
- Poziv i nastup vode se odvojeno. Jedna neobvezna ocjena od 1 do 10 ulazi u performanse, analitiku i izvješća bez popunjavanja pojedinačnih sposobnosti.
- Prije objave aplikacije primijeniti `0030_tournament_rosters.sql` kroz transakcijski migracijski alat. Zapisi iz v10.1 nemaju pouzdan podatak o nazivu momčadi pa ostaju povijesni zapisi s izvornim plasmanom, pozivima, utakmicama i evaluacijama.

## 2026-12-13 — Konsolidacija korisničkog sučelja 0B.6.4

- Ispravljeno je uređivanje kategorija u novom kontekstu. Trenerska zaduženja i dalje se mijenjaju kroz članstva.
- Odbijene radnje prikazuju pogrešku unutar važećeg konteksta. Zastarjeli se odgovori odbacuju i tijekom dekodiranja, a pogreške obnove sesije imaju lokalizirane poruke.

## 2026-12-13 — Konsolidacija administracije 0B.5.4

- Migracija `0026_administration_consolidation.sql` sinkronizira prihvat pozivnice s deaktivacijom i promjenama vjerodajnica. Samoopoziv administratorske uloge traži ponovnu autentikaciju i drugog efektivnog administratora.
- Integracijske provjere pokrivaju paralelni opoziv, ponovljene zahtjeve, gubitak Auth odgovora i inventar od 95 poslovnih ruta. Stvarni Auth ostaje zaseban preduvjet aktivacije.

## 2026-12-13 — Lokalna sistemska administracija 0B.5.3

- Migracija `0025_system_administration.sql` dodaje kreiranje škola i novih identiteta, zaštitu administratora, upravljanje ovlastima, deaktivaciju i reset lozinke uz ponovnu autentikaciju i audit.
- Početna lozinka mora se promijeniti prije pristupa školskim podacima. Stvarna Supabase potvrda e-maila i postupci oporavka ostaju preduvjeti aktivacije.

## 2026-12-13 — Lokalne pozivnice 0B.5.2

- Migracija `0024_school_invitation_lifecycle.sql` dodaje sedmodnevne pozivnice, zamjenu, opoziv, prihvat prema potvrđenom Auth identitetu, odbijanje i audit. Stvarna Auth dostava ostaje produkcijski preduvjet.

## 2026-12-12 — Lokalno upravljanje članstvima 0B.5.1

- `GET /users` i ograničeni `PATCH /users/:id` koriste aktivni školski administrativni kontekst. Migracija `0023_school_membership_administration.sql` dodaje atomske operacije uloga, zaduženja i roditeljskih poveznica te audit promjena.
- Za promjenu administratorske uloge traži se zasebna prijava lozinkom s jednokratnim dokazom. Zaključavanje škole štiti posljednjeg aktivnog administratora. Kreiranje računa i škola ostaje blokirano.

## 2026-12-12 — Konsolidacija poslovne autorizacije 0B.4.8

- Migracija `0022_business_authorization_consolidation.sql` štiti razloge opravdanja, povijest discipline i roditeljske projekcije. Runtime provjerava RLS izvornih tablica autorizacije, privatne privilegije i sigurnosne barijere roditeljskih prikaza.
- Integracijska provjera uspoređuje stvarne registracije s inventarom svih 79 ruta. Upravljanje školama i korisnicima ostaje blokirano do 0B.5.

## 2026-12-12 — Lokalni roditeljski portal 0B.4.7

- Migracija `0021_parent_business_scope.sql` uvodi roditeljske projekcije vezane uz aktivni kontekst i novu poveznicu te ispravlja zbirno brojanje korisnika, trenera i školskih uloga.
- Portal, povezane zajedničke rute i roditeljski izvozi koriste dopuštena polja i ponovno provjeravaju ovlasti. Interna izvješća ostaju zaseban ugovor.

## 2026-12-12 — Lokalni Dashboard, analitika i izvješća 0B.4.6

- Postojeći izračuni, pregledi i izvozi koriste autorizirane retke poslovnog konteksta. Migracija `0020_reporting_business_scope.sql` dodaje uske povijesne projekcije i zbirne brojače bez novih izravnih ovlasti na tablicama.

## 2026-12-12 — Lokalne utakmice i turniri 0B.4.5

- Dodani su ograničeni poslovni pristup utakmicama, turnirima i povezanim evidencijama te migracija `0019_competition_business_scope.sql`. Zadržani su postojeći izračuni i zadano isključena aktivacija.

## 2026-12-12 — Lokalne evaluacije i individualni razvoj 0B.4.4

- Dodana je autorizacija prema školi, aktivnoj ulozi i povijesnoj kategoriji za samostalne i trening evaluacije, pregled napretka, početne reference, periodične i završne evaluacije te individualne razvojne planove.
- Migracija `0018_evaluation_business_scope.sql` uvodi restriktivni RLS i stupčane privilegije. Korekcija reference koristi namjensku funkciju koja zadržava prethodne ocjene, autora, vrijeme i razlog. Zajedničke rute i dalje blokiraju evaluacije utakmica i turnira.
- Zadržani su postojeći sportski izračuni i podaci. Novi model ostaje zadano isključen.

## 2026-12-12 — Lokalni treninzi, prisutnost i disciplina 0B.4.3

- Uveden je događajni PostgreSQL opseg kroz 0017. Potvrđeni popisi i skupni upisi zaštićeni su zajedničkim transakcijskim zaključavanjem.
- Disciplinske rute dopuštaju samo treninge. Datumski zadani premještaj igrača koristi Europe/Zagreb, a pogrešne eksplicitne vrijednosti vraćaju pogrešku.

## 2026-12-12 — Lokalna administracija i matični podaci 0B.4.2

- Prošireni su lokalni poslovni kontekst, RLS i audit za administraciju škola te sezone, polugodišta, kategorije i igrače.
- Inventar uključuje obje rute potvrđenog popisa treninga. Zadržane su blokade za buduće podfaze i ovisnosti 0B.5.

## 2026-12-12 — Lokalni autorizacijski pilot 0B.4

- Dodani su 0014 i 0015 za zasebni PostgreSQL poslovni runtime, ograničeni RLS i odgođenu provjeru posljednjeg administratora.
- Lokalni pilot obuhvaća profil škole, sezone i kategorije. Preostale poslovne rute ostaju blokirane u novom načinu rada.

## 2026-12-12 — Lokalna autentifikacija i radni kontekst

- Dodani su 0013 i lokalni, zadano isključeni model radnih sesija s provjerenim Auth identitetom, verzioniranim kontekstom, opozivom i auditom.
- Dodane su PostgreSQL 17 integracijske provjere uz simulirani Supabase Auth. Poslovne rute ostaju nedostupne u 0B.3 modelu.

## 2026-12-12 — Lokalna struktura višestrukih škola i uloga

- Dodane su migracije 0011 i 0012 s pripremnim tablicama, restriktivnim ovlastima i transakcijskim prijenosom. Naslijeđeni model ostaje aktivan.
- Dodane su izolirane PostgreSQL 17 provjere obaju migracijskih nizova, očuvanja postojećih redaka, rollbacka i konkurentnosti. Dokumentiran je postupak kompatibilnosti NK Demo.

## 2026-12-12 — Priprema višestrukih škola i uloga

- Zaključen je migracijski presjek 0B.1. Izvorna 0005 arhivirana je uz provjeru Git bloba. Razdvojeni su povijesno izvršenje, stanje produkcijske sheme, uvjeti migracije i uvjeti aktivacije.
- Evidentirani su dostavljeni produkcijski nalazi, povijesni izvor migracije 0005 i preostali preduvjeti. Dodan je zaseban audit kataloga za NK MARSA samo za čitanje.
- Faza 0B.1 donosi tehnički inventar, prijelazni nacrt i skriptu za budući ručni audit samo za čitanje. Migracije i funkcionalnosti aplikacije ostaju u postojećem stanju.

## 2026-12-11 — Završna dorada Analitike i PDF-a

- Podijeljene tablice ponavljaju identifikacijske stupce prema strukturi odjeljka. Napredak ponavlja kategoriju, sezonu, polusezonu i izvor evaluacije. U ispisu se zaglavlja i opisi drže uz početak sadržaja, uz prijelome unutar duljih tablica.
- Pregled igrača u izvješću kategorije sortira se po prezimenu i imenu. Zaglavlja tablica prilagođena su širini stupaca. Boje razvojne matrice ostaju vidljive u namjenskom PDF-u, uz predznake, nulu i oznaku nedostupnosti.
- Dashboard i osnovni pregled Analitike prikazuju isti lokalizirani oblik predznaka i decimala uz opis izvora i agregacije. Matematičke formule i poslovna pravila ostaju prema prethodnoj verziji.
- Lokalni Chromium s memorijskim podacima provjeren je za oba jezika prikaza napretka, dvije orijentacije izvješća i namjenski PDF Analitike. Ispis u drugim preglednicima ostaje izvan provjere.

## 2026-12-11 — Analitička točnost i kvaliteta izvješća

- Prikaz 1.017 od 1.020 očekivanih ishoda daje 99,71 %. Zbirni izračuni zadržavaju preciznost, a tri neevidentirana ishoda ostaju nepoznata uz potvrđene sastave.
- Dashboard označava posljednju usporedivu evaluaciju iz svih izvora. Napredna analitika i izvješća zadržavaju odvojene vrste evaluacija. Periodični napredak istog skupa u oba prikaza iznosi 1,4375 prije prikaza.
- Histogrami koriste neutralne boje i jasne granice. Matrice vizualno odvajaju nulu od nedostupne vrijednosti. Izvješća odvajaju grafikone redovnih i turnirskih rezultata i navode nazivnik poznatih rezultata.
- Analitika i generator dijele zaglavlje PDF-a. Portretni ispis široke tablice dijeli stupce uz ponovljeni identitet. Pejzažni ispis zadržava jednu tablicu. CSV i Excel zadržavaju sve stupce, a Excel sprema postotke kao brojeve.
- Provjere koriste determinističku memorijsku školu. Lokalni Chromium pokrio je mobilne i desktop dimenzije, hrvatsko i englesko sučelje, obje postavke teme te portretni i pejzažni ispis. Produkcijska baza nije korištena.

## 2026-12-11 — Demonstracijska škola NK Demo

- Škola i pet računa otvaraju se kroz postojeće sučelje. SQL manifest potvrđuje njihove stvarne UUID-ove, početnu sezonu i operativni datum.
- Izvanmrežni generator izvozi deterministički skup U11 i dva transakcijska SQL paketa za popunjavanje i uklanjanje sportskih podataka. Uklanjanje čuva identitete i vraća početnu oznaku škole i tekuću sezonu. [Upute](docs/demo-school.md)

## 2026-12-11 — Potvrđeni sastavi treninga

- Treninzi i Prisutnost prikazuju prijedlog očekivanog sastava, nepodudarnosti s poviješću kategorije, pokrivenost i povijest potvrda. Izrada treninga otvara prijedlog. Dashboardova obveza za nepoznat sastav vodi izravno u pregled sastava.
- Potvrđuju školski administratori i dodijeljeni glavni treneri. Pomoćni treneri mogu pregledati sastav i nastaviti evidentirati prisutnost. Roditelji nemaju pristup ruti sastava. Dodavanje igrača iz druge kategorije zahtijeva pristup toj kategoriji ili intervenciju školskog administratora.
- Migracija `0010_training_roster_confirmation.sql` dodaje nepromjenjive verzije i članove sastava povezane sa školom, kategorijom i sezonom treninga. Poslužitelj sprema novu verziju transakcijski, provjerava prethodnu verziju i ovlasti te zahtijeva razlog naknadne izmjene. Staro i novo stanje ostaju spremljeni, a razlike članova izvode se iz uzastopnih verzija. Izravan pristup tablicama klijentskim ulogama je zatvoren. Potvrđeni treninzi i referencirani igrači zadržavaju revizijski trag, pa je njihovo fizičko brisanje ograničeno.
- Pokrivenost koristi potvrđeni sastav ili pouzdano izvedenu povijesnu pripadnost. Sastavi s nepouzdanim nazivnikom ne ulaze u zbirni nazivnik. Stopa prisutnosti i ocjene i dalje koriste postojeće ishode i pravila. Potvrda ne mijenja sportske ili disciplinske zapise, povijest kategorija ni datume pridruživanja. Isključenje igrača s postojećim zapisom traži prethodno razrješenje nesklada.
- Primjena u okruženju zahtijeva migraciju prije pokretanja novog koda. Migracija ne popunjava sastave unatrag. PostgreSQL i RLS treba provjeriti u odobrenom neprodukcijskom okruženju prije primjene u produkciji.

## 2026-12-10 — Napredna nadzorna ploča, faza 4

- Veći odredišni moduli koriste `React.lazy` i `Suspense`. Navigacija ostaje dostupna tijekom učitavanja. Za pogrešku ili dugotrajno čekanje sučelje nudi kontrolirano osvježavanje, a granica pogreške omogućuje povratak na Dashboard.
- Početni minificirani JS smanjen je sa 751.205 B na 337.526 B. Ukupni minificirani JS porastao je sa 751.205 B na 764.830 B. Chromium je do početnog Dashboarda zabilježio jedan JS zahtjev u obje verzije.
- Kalendar prije izrade događaja provjerava traženi prozor. SQL kalendara sužava treninge i utakmice na prozor, a sažetak zbraja obveze tijekom računanja. Simulirani broj SQL poziva ostao je 20 za sažetak i po 3 za detaljne prikaze. U paru s 10.000 dodatnih treninga na više kategorija medijan in-memory obrade sažetka smanjen je s 86,9 na 37,4 ms, a vršni RSS s 273,5 na 113,2 MiB.
- Uklonjeno je odobravanje povijesnih planova prema samoj trenutačnoj kategoriji igrača. Odredišni modul provjerava kategoriju plana, a uređivanje zahtijeva postojeću ovlast i nad trenutačnom kategorijom igrača. Dashboard prije obrade odbija nevaljane filtre, a odgovori na odbijene zahtjeve također nose `Cache-Control: no-store`.
- Na postojećem roditeljskom portalu omogućen je prijelom vrlo dugog naziva kategorije radi sprječavanja vodoravnog pomicanja na uskim zaslonima.
- Prošli su TypeScript provjera, produkcijski build, provjera diffa, 100 automatiziranih testova i lokalni Chromium scenariji. Preskočen je test RLS-a na stvarnom PostgreSQL-u. Cijela matrica, postupci i ograničenja nalaze se u [izvješću faze 4](docs/dashboard-phase4.md).

## 2026-12-10 — Napredna nadzorna ploča, faza 3

- Globalni prikaz superadministratora prikazuje agregate platforme i poveznice za upravljanje školama i korisnicima. Školski administrator dobiva trenutačno stanje škole, a treneri prioritetno vide današnje aktivnosti, operativne obveze i brze akcije. Kartice prikazuju nedostupne vrijednosti, jedinice, broj zapisa i dostupnu pokrivenost. Realizacija treninga po kategoriji prikazuje se tablicom.
- Vremenski filtri prikazuju uključive granice u zoni Europe/Zagreb. Kalendar i operativne obveze koriste današnji operativni datum. Dodatne stranice kalendara i filtrirani detalji obveza učitavaju se na zahtjev. Tri statusa obveza imaju zasebne oznake i prikaze. Višednevni turnir i njegove utakmice koriste povezani kontekst.
- Brze akcije primjenjuju postojeće ovlasti. Prisutnost, sportske ocjene, početne, periodične i završne evaluacije, utakmice, turniri i razvojni planovi otvaraju se u postojećim modulima. Analitika i Izvješća preuzimaju kategoriju, sezonu i uključivi datumski raspon. Odredišta provjeravaju zapis kroz postojeće autorizirane API-je i nude redovni prikaz kad povezani zapis više nije dostupan.
- Filtri ostaju u React memoriji tijekom sesije. Povratak na Dashboard i ručno osvježavanje ponovno dohvaćaju podatke. Odgovori prethodnog opsega ili sesije odbacuju se. Roditeljski portal i poslužiteljski ugovori faza 1 i 2 ostaju kompatibilni.
- Prošli su TypeScript provjera, produkcijski build i provjera diffa. Od 100 automatiziranih testova prošlo je 99 uz jedan preskočeni test RLS-a na stvarnom PostgreSQL-u. Lokalni Chromium sa sintetičkim zapisima provjeren je na 360, 390, 768, 1024, 1440 i 1920 px na hrvatskom i engleskom uz svijetlu i tamnu temu. Tijekom provjere trener je otvorio obvezu prisutnosti, spremio evidenciju i po povratku potvrdio automatsko uklanjanje te obveze uz sačuvane filtre.
- Minificirani klijentski JS paket porastao je sa 741,56 kB na 751,20 kB (gzip sa 187,39 kB na 193,87 kB). Podjela klijentskog paketa i profiliranje memorijske potrošnje iz faze 2 evidentirani su za fazu 4. Faza 3 koristi postojeću shemu i ovisnosti.

## 2026-12-10 — Napredna nadzorna ploča, faze 1 i 2

- Školski administrator vidi svoju školu, a oba trenera dodijeljene kategorije. Dodjele se provjeravaju pri svakom zahtjevu. Izričito nedostupne škole, kategorije i sezone odbijaju se prije čitanja činjenica i agregacije. Razvojni planovi i povijesni zapisi provjeravaju se prema kategoriji i sezoni zapisa. U starom sažetku kartice kategorija šalju naziv, uzrast, sezonu i broj igrača bez kontakata i detalja dodijeljenih trenera.
- SUPERADMIN dobiva agregate škola, korisnika i njihovih uloga, registracija, aktivnih igrača i trenera, kategorija te održanih treninga i utakmica. Roditelj i dalje koristi postojeći portal. Globalni pregled izostavlja operativne podatke, a nove rute osoblja odbijaju roditeljski pristup.
- Trenutačni brojevi koriste aktualnu pripadnost, status igrača i jedinstvene aktivne trenere. Povijesni pregled ponovno koristi rezultate Analitike. Trajanje je u minutama, prisutnost koristi poznate ishode održanih treninga, a pokrivenost izričito očekivane zapise. Sportska i konačna ocjena koriste ljestvicu 1–10, disciplinarna 0–100. Sažetak odvojeno broji redovne i turnirske utakmice, turnire, aktivne ciljeve i napredak uz usporedive igrače. Nedostupne srednje vrijednosti i stope ostaju `null`.
- Kalendar koristi uključive prozore od 1, 7 ili 30 dana u zoni Europe/Zagreb. Turnir je jedan događaj s rasponom, a njegove utakmice imaju referencu na turnir. Otkazani događaji imaju zaseban status. Nepoznato vrijeme ili lokacija ostaju `null`.
- `INCOMPLETE` obuhvaća nepotpunu ili nepotvrđenu prisutnost, neažuriran status planiranog treninga nakon završetka, nedostajuću ocjenu potvrđenog sudjelovanja, početnu evaluaciju bez roka, proteklu završnu evaluaciju bez utvrđene obveze, nedostajući rezultat završene utakmice ili turnirsku evaluaciju. Ako očekivani sastav nije pouzdano poznat, njegov broj ostaje `null`. Odsutni igrači ne ulaze u sportsko ocjenjivanje. Za turnirsko sudjelovanje koristi se potvrđeni nastup, uz mogućnost nepotpune evidencije nepoznatog obuhvata.
- `UPCOMING` obuhvaća primjenjive aktualne i predstojeće evaluacije te aktivne ciljeve s rokom od danas do danas + 7 dana. Evaluacijska obveza dodatno nosi `evaluationPhase`. `OVERDUE` obuhvaća otvorene aktivne ciljeve s valjanim rokom prije današnjeg dana. Povijest učestalosti evaluacija nije dostupna, pa se protekli periodični prozori ne pretvaraju u nove obveze. Za učestalost po treningu koristi se jedan prozor po datumu održanog i završenog treninga. Kod promjene kategorije usred prozora izostavlja se potencijalno dvostruka obveza. Spremljeni potvrđeni unos ili dovršenje cilja uklanja odgovarajuću obvezu pri sljedećem zahtjevu.
- Povijesne datumske granice ne pomiču operativni datum. Operativno se koriste relevantne nezavršene sezone. Izričit odabir završene sezone daje prazan operativni pregled. Odabir povijesnog raspona samostalno ostavlja operativne podatke aktualnima.

### API za sljedeću fazu

Tipovi zahtjeva i odgovora definirani su u `src/shared/dashboard.ts`. Zaštićeni odgovori koriste `Cache-Control: no-store`. Identifikatori u `DashboardContext` opisuju zapis koji odredišni modul ponovno autorizira prema svojim ovlastima.

| Ruta | Parametri | Odgovor |
| --- | --- | --- |
| `GET /api/dashboard/advanced` | `schoolId`, `categoryId`, `seasonId`, `period=day\|week\|month\|semester\|season\|custom`, `semester=autumn\|spring`, `dateFrom`, `dateTo` | `AdvancedDashboard` s opsegom, metodologijom, aktualnim i povijesnim pokazateljima te operativnim sažetkom. Početno razdoblje je mjesec. Prilagođene granice su uključive ISO datumske vrijednosti. Danas se vraća ukupan broj i najviše 10 stavki. |
| `GET /api/dashboard/advanced/calendar` | `schoolId`, `categoryId`, `seasonId`, `window=today\|7\|30`, `page`, `limit` | `DashboardPage<DashboardEvent>` s kronološkim stavkama i ukupnim brojem. Početni prozor je danas. |
| `GET /api/dashboard/advanced/obligations` | `schoolId`, `categoryId`, `seasonId`, `type`, `status`, `page`, `limit` | `DashboardPage<DashboardObligation>`. Zasebno vraća broj obveza i, gdje su poznati, očekivane, izvršene i obuhvaćene igrače. |
| `GET /api/dashboard` | `schoolId`, opcionalni opseg škole osoblja `categoryId`, `seasonId` | Kompatibilni `DashboardSummary` s minimalnom projekcijom kartica kategorija. |

Straničenje počinje od 1 i koristi zadanu veličinu 20 uz najveću stranicu od 100 stavki. Skup dopuštenih vrsta obveza i statusa definiran je konstantama `obligationTypes` i `obligationStatuses`. Globalni SUPERADMIN koristi opseg platforme bez pojedinačnog filtra škole, kategorije ili sezone. Zajednički kalendarski i prilagođeni rasponi vrijede i za globalne agregate.

### Provjere i mjerenja

- Prošli su TypeScript provjera, produkcijski build i `git diff --check`. Od 97 automatiziranih testova prošlo je 96. Test RLS-a na stvarnom PostgreSQL-u preskočen je. Izvršene su regresijske provjere starog Dashboarda, Analitike, Izvješća i roditeljskog portala.
- Simulirani PostgreSQL driver za jednu ili više kategorija školskog administratora zabilježio je 20 poziva za sažetak i 3 za svaku detaljnu rutu. To su dva poziva manje po odgovoru od prethodno zabilježene faze 2. Test uspoređuje rezultate s in-memory repozitorijem. Nije izmjerena latencija stvarnog PostgreSQL-a.
- Lokalna in-memory mjerenja s 5.000 dodatnih sintetičkih treninga koriste medijan pet zahtjeva i porast vršnog RSS-a tijekom svih pet zahtjeva. Sažetak je 5,9–6,1 kB i oko 87 ms uz porast od 61,5–62,9 MiB. Straničeni kalendar je 6,2 kB i 47–55 ms uz 53,5–54,5 MiB. Straničene obveze su oko 5,7 kB i 29–44 ms uz 55,1–56,3 MiB. Prethodna faza zabilježila je brži in-memory sažetak od 55–61 ms. Različiti uzorci i način mjerenja ograničavaju izravnu usporedbu.
- Produkcijski build prijavljuje upozorenje o postojećem klijentskom paketu većem od 500 kB. Faze koriste postojeću shemu i ovisnosti.

## 2026-12-05 — Izvješća, faza 5
- Dodan je poslužiteljski izvoz u izvorni Excel .xlsx za svih 13 predložaka. Za cijelo izvješće i pojedinačnu vidljivu tablicu koristi se isti potvrđeni dokument kao za pretpregled, CSV, PDF i ispis.
- Radna knjiga sadrži sažetak, odabrane tablične listove u zadanom redoslijedu, metodologiju i, pri izvozu cijelog izvješća, ručno unesene zaključke i preporuke ako postoje. Tablice imaju filtre i zamrznuta zaglavlja. Datumi, postoci i brojevi koriste Excelove tipove. Prazna vrijednost razlikuje se od nule. Grafikoni ostaju u pretpregledu i PDF-u.
- Excel koristi `write-excel-file` 4.1.1 (MIT) i `fflate` 0.8.3 (MIT). Biblioteka se učitava na zahtjev na poslužitelju. Lokalna procjena minificiranog poslužiteljskog modula iznosi 82,7 kB (24,0 kB gzip). Biblioteka ne ulazi u klijentski paket.
- Prije izvoza poslužitelj ponovno provjerava ovlasti, opseg i reviziju. Roditeljski Excel koristi istu ograničenu projekciju kao PDF i CSV. Tekst se zapisuje kao tekstualna ćelija. Radne knjige ne sadrže formule, makronaredbe ni vanjske veze. Odgovori koriste `no-store`, a datoteke se ne pohranjuju na poslužitelju.
- U lokalnom testu sa šest radnih listova i glavnom tablicom od 1 do 5.000 redaka generiranje je trajalo 61–289 ms. Najveći uzorak imao je 118 kB i povećanje vršnog RSS-a oko 53 MiB. Jedan izvoz ograničen je na 100.000 tabličnih ćelija ili 4 MB rezultata radi zaštite memorije i veličine serverless odgovora. Prekoračenje vraća uputu za sužavanje izvješća. Produkcijski hladni start i RLS na stvarnom PostgreSQL-u ostaju za zasebnu provjeru.

## 2026-12-05 — Izvješća, faza 4
- Dodano izvješće o razvoju djeteta u roditeljski portal i generator za ovlašteno osoblje. Oba koriste istu poslužiteljsku projekciju jednog igrača. Prije izrade i izvoza ponovno se provjeravaju ovlasti, uključujući aktivnu vezu roditelja s djetetom.
- Izvješće prikazuje prisutnost, sportske i disciplinske pokazatelje, sposobnosti, potvrđeni napredak te dostupne podatke o utakmicama i turnirima. Projekcija izostavlja grupne i interne podatke. Razvojni ciljevi izostavljeni su jer model nema oznaku vidljivosti roditeljima.
- Roditeljski izvještaj podržava vremenske filtre, portretni i pejzažni A4, preglednički PDF i ispis te strukturirani CSV. Dokument se generira na zahtjev. PDF prolazi kroz preglednički dijalog, a numeriranje stranica ovisi o podršci preglednika. Opoziv veze zaustavlja nove izvoze, dok već preuzete datoteke ostaju kod primatelja.

## 2026-12-05 — Izvješća, faza 3
- Svih 12 predložaka koristi isti svijetli dokument s grbom kada postoji, metapodacima, tablicama i grafikonima. A4 ispis podržava portretnu i pejzažnu orijentaciju, ponavljanje zaglavlja tablica i brojeve stranica u podržanom Chromiumu.
- „Spremi kao PDF” i „Ispiši izvješće” otvaraju preglednički dijalog. Za PDF treba odabrati „Spremi kao PDF”. Naziv predložen za datoteku koristi tip izvješća i razdoblje bez imena igrača. Brojevi stranica ovise o podršci preglednika za CSS rubne okvire.
- Strukturirani CSV koristi UTF-8 BOM, točku-zarez, decimalni zarez za hrvatski i zaštitu od formula. Cijeli dokument sadrži metapodatke i redom odjeljke s oznakom, metodologijom, uzorkom, tablicom ili podacima grafikona. Zaseban CSV sadrži samo odabrani vidljivi tablični odjeljak i metapodatke. Stare CSV rute zadržavaju ravni format.
- Poslužitelj ponovno provjerava autorizaciju i reviziju prije CSV izvoza i neposredno prije pregledničkog PDF-a ili ispisa. Dokumenti se generiraju na zahtjev.

## 2026-12-05 — Izvješća, faza 2
- Dodan četverokoračni generator za osoblje s 12 predložaka, povratkom kroz korake, uređivanjem sadržaja i pretpregledom.
- Dodana su kalendarska i sportska razdoblja, uključujući neovisne raspone A/B, te odabir ovlaštene škole, kategorije, igrača i primjenjivih izvora i turnira.
- Pretpregled ponovno koristi grafikone Analitike. CSV provjerava reviziju dokumenta i aktualne ovlasti. Dokumenti se generiraju na zahtjev.

## 2026-12-05 — Izvješća, faza 1
- Postojeća izvješća koriste ovlaštenu analitičku projekciju u oba repozitorija. Povijesni zapisi provjeravaju se prema kategoriji događaja. Superadmin mora izričito odabrati školu.
- Dodana je zajednička kalendarska validacija i dokument s odjeljcima, nazivnicima i pokrivenošću. Izvori evaluacija, redovne utakmice i turniri prikazuju se odvojeno.
- Pretpregled odbacuje zastarjele odgovore, a CSV provjerava reviziju dokumenta kad je izvoz pokrenut iz sučelja. Odgovori s izvješćima koriste no-store. Iz popisa igrača uklonjeni su datum rođenja i datum dolaska.

## 2026-12-05 — čitljivost grafikona Analitike
- Vremenske osi prilagođavaju broj lokaliziranih oznaka širini grafikona i zadržavaju sve podatkovne točke na stvarnim vremenskim razmacima.
- Detalji točke dostupni su mišem, tipkovnicom i dodirom. Prilagođeni su radar, raspršeni grafikoni, stupčaste oznake i matrice za uske zaslone i ispis.

## 2026-12-05 — Analitika, faza 4
- Dodana Napredna analitika po sezoni, polusezoni i potvrđenom izvoru vrednovanja. Spearmanova korelacija koristi prosječne rangove kod izjednačenja, potpune parove i pragove 5, 10 i 30 igrača. Od 30 do 2.000 parova koristi se ponovljivi percentilni bootstrap uz provjeru valjanosti.
- Dodani raspršeni grafikoni, korelacijska i razvojna matrica, deskriptivna statistika, raspodjele i deterministička zapažanja. Prisutnost, disciplina i minutaža računaju se između potvrđene početne i odabrane naknadne evaluacije.
- CSV uključuje naprednu analitiku. Ispis podržava trenutačnu stranicu i sve retke aktivnog filtriranog i sortiranog rezultata.

## 2026-12-05 — Analitika, faza 3
- Dodani individualni analitički profili s poviješću kategorija, četiri sposobnosti iz potvrđenih evaluacija, radarski prikaz, trendovi i napredak na usporedivom skupu igrača.
- Dodane usporedbe igrača, kategorija i dvaju neovisnih razdoblja te pregled trenutačno spremljenih razvojnih ciljeva i rokova.
- Dodani CSV za hrvatski Excel i ispis u PDF putem preglednika. Izvoz koristi autorizirani analitički odgovor i izostavlja interne razloge i napomene.

## 2026-12-05 — Analitika, faza 2
- Dodane kartice s pregledom KPI-jeva, treninzima, prisutnošću, disciplinom te redovnim utakmicama, turnirskim utakmicama i turnirima. Sposobnosti, razvoj i usporedni pregled kategorija imaju osnovne prikaze.
- Dodani globalni filtri sezone, kategorije, igrača i razdoblja. Analitički API primjenjuje filtre unutar postojećih ovlasti prije izračuna.
- Dodani vremenski, stupčasti i segmentirani grafikoni te pretraživanje, sortiranje i paginacija tablica igrača. Nepoznate vrijednosti i pokrivenost statistike prikazuju se zasebno.

## 2026-12-04 — Analitika, faza 1
- Oba repozitorija koriste isti analitički izračun. Posljednja ocjena ograničena je školom, ovlaštenom kategorijom, odabranom sezonom i datumskim rasponom.
- Treninzi se vrednuju nakon održavanja. Detaljna ocjena ima prednost nad brzom, a sport, disciplina i konačna ocjena vode se odvojeno prema pravilima događaja.
- Dopunjeni su podaci o pokrivenosti prisutnosti, izvorima potvrđenih evaluacija, napretku prema početnoj referenci, utakmicama, turnirima i spremljenim ciljevima. Nepoznati učinak prikazuje se kao nedostajući podatak.
- Dodani su parametri `dateFrom` i `dateTo`. Ova faza koristi postojeću shemu baze.

## 2026-12-04 — privremeni prijedlozi ocjena
- Periodične, završne i izvanredne evaluacije za igrače bez početne reference predlažu 6/6/6/6 i omogućuju vraćanje prijedloga. Potvrđena procjena ostaje zasebna od početne evaluacije polusezone.

## 2026-12-04 — periodično vrednovanje i dnevna sportska ocjena
- Dodani početni prijedlog 6/6/6/6 i dnevni prijedlog prema prethodnoj periodičnoj ili početnoj procjeni iz iste polusezone. Spremanje zahtijeva potvrdu.
- Dodane periodične, završne i izvanredne procjene, raspored po kategoriji te pregled potvrđenih i preostalih igrača.
- Povijest procjena sposobnosti prikazuje se odvojeno od dnevnih treninga i discipline.
- Pripremljena aditivna migracija `0009_periodic_player_evaluation.sql`. Potrebno ju je provjeriti na neprodukcijskom PostgreSQL-u prije primjene.

## 2026-12-04 — početna evaluacija polusezone
- Dodane jesenska i proljetna polusezona te fiksna početna evaluacija pri prvom potvrđenom detaljnom vrednovanju prisutnog igrača.
- Dodani prijedlozi i vraćanje početnih ocjena, skupna potvrda prisutnih te auditirani ispravci početnih ocjena. Potvrđene ocjene treninga čuvaju se zasebno.
- Dodane usporedbe polusezone u Individualnom razvoju. Disciplinska pravila i skala ostaju prema migraciji 0007.
- Pripremljena aditivna migracija `0008_semester_baseline_evaluation.sql` bez popunjavanja povijesnih referenci. Primjena i provjera uživo čekaju odobrenje.

## 2026-12-04 — sportsko i disciplinsko vrednovanje
- Uvedena sportska ljestvica 1–10 i normalizirani prikaz povijesnih ocjena. Razvojni ciljevi ostaju postotci.
- Dodane detaljne evaluacije povezane s treninzima, s prednošću nad brzom ocjenom u periodičnom izračunu.
- Dodani disciplinska prisutnost, povijest promjena, odvojeni pokazatelji, verzionirana pravila škole i periodični CSV.
- Pripremljena migracija `0007_scoring_and_discipline.sql`. Migracija još nije izvršena. Primijeniti je prije aplikacije koja koristi nova polja. Nakon prvih upisa na novoj ljestvici stari klijent više ne prikazuje ocjene ispravno.

## 2026-12-04 — utakmice i turniri
- Dodani turnirski događaji s pozivima, proizvoljnim rasporedom utakmica, fazama, raspucavanjima i plasmanom. Redovne utakmice imaju strukturiranu vrstu natjecanja i trajanje.
- Dodane pojedinačne i skupne evaluacije redovnih utakmica i cijelih turnira uz jedinstveni zapis po igraču i događaju. Performanse i Individualni razvoj dobili su filtar izvora.
- Dodani filtri rezultata i nastupa te odvojena statistika. Neuneseni podaci o učinku označavaju se kao nepoznati.
- Aditivna migracija `0006_matches_tournaments.sql` čeka provjeru na PostgreSQL-u i odobrenje primjene. Broj 0005 rezerviran je zbog ranije dokumentirane uporabe na udaljenoj bazi.

## 2026-12-04 — individualni razvoj igrača
- Dodani radar četiriju sposobnosti, usporedba prvog i posljednjeg dana s razlikama te vremenski grafikon s dnevnim prosjecima.
- Odabir igrača, sezone, kategorije i razdoblja primjenjuje se na sve prikaze evaluacija. Postojeći ciljevi odabranog igrača prikazuju status, rok i spremljeni napredak.
- Izmjene su u sučelju Individualnog razvoja i prijevodima. Pregled vlasnika i objava su na čekanju.

## 2026-12-03 — grafikon napretka igrača
- Dodan grafikon ukupne ocjene kroz vrijeme za odabranog igrača, uz postojeće filtre sezone i kategorije. Više ocjena istog dana prikazuje se kao prosjek; potrebna su najmanje dva različita datuma.
- Patch mijenja `src/client/components/PerformanceView.tsx` i `src/client/i18n/translations.ts`; bez backend ili DB izmjena.
- Vlasnik potvrdio objavu i funkcionalnost višestrukih evaluacija/grafikona. Puni automatizirani testovi ove nadogradnje nisu neovisno potvrđeni.
- Predložen tag `stable-2026-12-03-v2`; njegovo stvaranje/push nije potvrđeno.

## 2026-12-03 — stabilna izvješća prisutnosti
- Tag `stable-2026-12-03` prema dosadašnjem radu; dostupna je lokalna arhiva tog taga.
- Nakon regresije prijave primijenjen patch `sn-restore-reports.patch`, zadržavajući nadogradnju izvješća i uklanjajući problematične izmjene sigurnosne faze 2 iz aktivnog koda.
- Vlasnik potvrdio prijavu, vremenske filtre i mjesečno izvješće. U izvješćima su planirani/implementirani dodatni vremenski rasponi, pregled, CSV i ispis; nisu svi pojedinačno ručno potvrđeni.

## 2026-12-02/03 — povratak stabilnosti
- Ranija stabilna referenca `2dc4dc6`; povratak kroz novi commit `d1d7be7` prema dosadašnjem radu, uz očuvanje Git povijesti.
- Sigurnosna faza 2 izazvala je Internal Server Error. Zabilježeni problemi: TLS/self-signed certificate chain te `repo.getSchoolForAuth is not a function` na `/api/auth/me` i `/api/auth/logout` nakon ponovne sinkronizacije/nadogradnje.
- Prema dosadašnjem radu udaljena migracija 0005 i dodatne Vercel varijable ostale su nakon povratka koda. Ne uklanjati ih niti ponovno primjenjivati bez analize.
- Pouka: ne sinkronizirati zastarjeli AI Studio workspace s main; raditi iz aktualnog commita i odvojiti sigurnosne izmjene od funkcionalnih nadogradnji.

## Ranija konsolidacija
- React/Express/PostgreSQL/Supabase Auth/RLS/Vercel arhitektura. Ranije izvješće navodi lint/build uspješne i 39/40 testova prošlo, jedan preskočen. To nije rezultat nove provjere niti dokaz trenutnog stanja.

## Pravilo evidencije
Za svaku buduću odobrenu nadogradnju upisati datum, commit/tag ako je potvrđen, sažetak promjena, rezultate provjera i otvorene rizike. Ne označavati verziju stabilnom prije potvrde vlasnika.
