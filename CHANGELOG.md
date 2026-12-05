# Povijest razvoja

Sažetak prema dosadašnjem radu, ne potpuni Git log. SHA/tagove provjeriti na GitHubu prije povratka na staru verziju.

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
