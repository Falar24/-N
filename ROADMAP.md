# Plan razvoja

Status na 2026-12-03. Ovo je plan, ne autorizacija za automatsku implementaciju.

## Potvrđeno u dosadašnjem radu
- [x] Prijava nakon povratka na stabilni kod.
- [x] Provjera da glavni trener U11 ne vidi igrače U9 (konkretan scenarij, ne potpuni audit ovlasti).
- [x] Izvješća prisutnosti s vremenskim filtrima; vlasnik potvrdio mjesečno izvješće.
- [x] Višestruke evaluacije istog igrača i grafikon ukupne ocjene kroz vrijeme; vlasnik potvrdio rad.

## Individualni razvoj
- [x] Dodan odabir igrača i razdoblja evaluacija uz filtre sezone i kategorije.
- [x] Dodani radar na ljestvici 1–5, usporedba početnog i posljednjeg dana te trend četiriju sposobnosti prema dnevnim prosjecima.
- [x] Prikaz postojećih razvojnih ciljeva filtrira se po odabranom igraču i koristi spremljeni postotak ostvarenja.
- [ ] Pregled i odobrenje vlasnika prije spajanja ili objave.

## Utakmice i turniri
- [x] Dodane vrste natjecanja, trajanje, turnirski pozivi, faze i raspucavanja.
- [x] Dodane evaluacije redovnih utakmica i cijelih turnira te filtri izvora u Performansama i Individualnom razvoju.
- [x] Dodani statistika po vrsti događaja i filtri razdoblja i igrača.
- [ ] Provjeriti migraciju 0006 i RLS na zasebnoj bazi sa sintetičkim podacima, zatim odobriti redoslijed migracije i objave.

## Sportsko i disciplinsko vrednovanje
- [x] Ljestvica 1–10 uz sačuvane povijesne ocjene i preračun za prikaz.
- [x] Odvojeni sportski, konačni i disciplinski pokazatelji za treninge, redovne utakmice i cijele turnire.
- [x] Evidencija klasifikacije, povijest promjena, verzije pravila škole i periodično izvješće s CSV-om.
- [ ] Nakon odobrenja provjeriti migraciju 0007 i RLS na PostgreSQL-u sa sintetičkim podacima.

## Početna evaluacija polusezone
- [x] Definicija polusezona u postavkama škole i jedinstvena, auditirana početna evaluacija.
- [x] Prijedlog početnih ocjena i skupna potvrda detaljnih evaluacija prisutnih igrača.
- [x] Usporedba s potvrđenim treninzima, prosjekom polusezone i posljednjom detaljnom evaluacijom.
- [ ] Nakon odobrenja provjeriti migraciju 0008 i RLS na neprodukcijskom PostgreSQL-u.

## Periodično vrednovanje igrača
- [x] Početni prijedlog 6/6/6/6 i jedna dnevna sportska ocjena s prijedlogom iz prethodne periodične ili početne procjene.
- [x] Periodične, završne i izvanredne procjene, pregled dovršenosti i raspored po kategoriji.
- [x] Prikaz povijesti sposobnosti odvojen od dnevnih treninga i discipline.
- [ ] Nakon odobrenja provjeriti migraciju 0009 i RLS na neprodukcijskom PostgreSQL-u.

## Obvezno prije stvarnih podataka djece
- [ ] Uskladiti stanje migracija i konfiguracije s aktualnim kodom; istražiti prethodne auth/TLS regresije.
- [ ] Zasebno dovršiti sigurnosnu fazu 2: autentikacija, session, RBAC, izolacija škola/kategorija, RLS, TLS, tajne i sigurnost produkcijskog okruženja. Ne primjenjivati stari patch naslijepo.
- [ ] Provjeriti negativne scenarije pristupa i zaštitu osobnih podataka, zadržavanje/brisanje podataka i odvojena testna okruženja. Odobrenje vlasnika prije stvarnih podataka.

## Kasnije — prijedlozi, bez utvrđenog redoslijeda
- Unapređenje analitike i periodičnih izvješća, razvoj roditeljskog portala, optimizacija mobilnog sučelja i provjera svih korisničkih uloga.

## Organizacija rada
Codex primarni agent, Gemini alternativni agent prema kvoti, ChatGPT za koordinaciju. GitHub je izvor istine. Razvojne grane i pregled prije mergea; `develop` je opcionalan i još nije potvrđen. Pravila u AGENTS.md.


## Analitika
- [x] Faza 1. Zajednički izračuni za PostgreSQL i in-memory, ograničenje ocjena autoriziranim događajima, razdoblja u Europe/Zagreb i pokazatelji kvalitete evidencije.
- [x] Odvojeni izvori vrednovanja, napredak prema potvrđenoj referenci polusezone, odvojena statistika utakmica i turnira te spremljeni statusi razvojnih ciljeva.
- [x] Faza 2. Kartice Pregled, Treninzi, Prisutnost, Disciplina te Utakmice i turniri, globalni filtri, interaktivni KPI-ji, grafikoni i tablice igrača.
- [x] Faza 3. Individualni analitički profili, radar i napredak na usporedivim skupovima, usporedbe igrača, kategorija i dvaju razdoblja te CSV i ispis/PDF.
- [x] Faza 4. Spearmanova korelacija, raspršeni grafikoni, korelacijska i razvojna matrica, opisna statistika i deterministička analitička zapažanja.
- [x] Ispis trenutačne stranice ili cijelog filtriranog i sortiranog rezultata. CSV obuhvaća i naprednu analitiku.

## Izvješća
- [x] Faza 1/5. Ovlasti po školi i kategoriji zapisa, zajednički analitički izračuni, validacija razdoblja i tipizirani dokument za pretpregled i CSV.
- [x] Faza 2/5. Četverokoračni generator, 12 predložaka za osoblje, vremenski filtri i A/B, prilagodba sekcija, pretpregled i CSV.
- [x] Faza 3/5. Profesionalni A4 u portretnoj i pejzažnoj orijentaciji, autorizirani preglednički PDF/ispis i strukturirani CSV cijelog dokumenta ili pojedine tablice.
- [x] Faza 4/5. Zasebno izvješće o razvoju djeteta za roditelje i ovlašteno osoblje, uz zajedničku sigurnosnu projekciju te A4 ispis, PDF i CSV.
- [x] Faza 5/5. Poslužiteljski Excel .xlsx za svih 13 predložaka i pojedinačne vidljive tablice, uz ponovnu provjeru ovlasti i revizije.

## Napredna nadzorna ploča

- [x] Faza 1/4. Poslužiteljski opseg škole, sezone i kategorije, povijesna autorizacija prema zapisu, agregati po ulozi te zajednički izračuni s Analitikom. Postojeći Dashboard zadržava polja potrebna sučelju.
- [x] Faza 2/4. Tipizirani početni odgovor, zajednički kalendar, straničene operativne obveze i minimalan navigacijski kontekst. Podatkovni sloj koristi postojeću shemu.
- [x] Faza 3/4. Responzivni prikazi za osoblje, vremenski filtri, straničeni kalendar i obveze, kontekstualne akcije i osvježavanje pri povratku na Dashboard.
- [x] Faza 4/4. Moduli se učitavaju na zahtjev, kalendar i sažetak obrađuju uži skup podataka, a završna provjera pokriva ovlasti, respondiranje na pogreške, funkcionalne scenarije i regresije.
- [ ] Vlasnički pregled i odobrenje za Pull Request. Stvarna PostgreSQL latencija i RLS ostaju za zasebnu provjeru u odobrenom okruženju. [Izvješće i mjerenja faze 4](docs/dashboard-phase4.md)

## Potvrđeni sastavi treninga

- [x] Pregled, potvrda i revizije sastava treninga te zajednička pokrivenost Prisutnosti, Dashboarda, Analitike i Izvješća.
- [ ] Provjeriti migraciju 0010 i RLS na odobrenom neprodukcijskom PostgreSQL-u prije produkcijske primjene.

## Demonstracijska škola

- [x] Deterministički skup U11, prikupljanje manifesta i transakcijski paketi za Supabase SQL Editor.
- [ ] Vlasnički pregled i odobrenje prije izvršavanja nad Supabase projektom. [Upute](docs/demo-school.md)

## Analitička točnost i kvaliteta izvješća

- [x] Odgođeno zaokruživanje, potvrđeni sastavi u Naprednoj analitici i provjera zasebnih izvora napretka na determinističkim podacima.
- [x] Ljestvice grafikona, intervali histograma, tvorba korelacijske matrice i odvojeni grafikoni rezultata utakmica.
- [x] Ujednačeno zaglavlje PDF-a, portretni i pejzažni ispis širokih tablica, abecedni popisi i provjera CSV i Excel izvoza.
- [ ] Vlasnički pregled i odobrenje Pull Requesta. Provjera RLS-a na stvarnoj bazi ostaje izvan ovog zadatka.

- [x] Završna dorada skupina stupaca, prijeloma A4, čitljivosti razvojne matrice, lokalizacije napretka i zadanog sortiranja pregleda igrača.

## Višestruke škole i korisničke uloge

- [x] Faza 0B.1. Inventar repozitorija, priprema audita samo za čitanje i plan prijelaza.
- [ ] Potvrditi stvarne migracije i ovlasti, Auth ponašanje, dostavu poruka i kompatibilnost manifesta NK Demo.
- [ ] Nakon odobrenja provesti Etapu A s proširenom shemom i novom autorizacijom uz postojeći opseg računa. Zasebno odobriti Etapu B za višestruke uloge, članstva, promjenu konteksta i pozive.
- [ ] Faza 0C. Zasebno definirati trajno brisanje prethodno deaktivirane škole uz očuvanje globalnih računa.

- [x] Zaključiti migracijsku analizu 0B.1 za dostupne dokaze, arhivirati 0005 i popisati zasebne produkcijske uvjete.
- [ ] Prije produkcijske migracije razriješiti preostale razlike sheme, uspostaviti pouzdanu početnu evidenciju i provjeriti očuvanje NK Demo.
- [ ] U 0B.4 potvrditi efektivnu aplikacijsku ulogu i autentificirani Data API te otkloniti preširoke zadane privilegije. Prije aktivacije potvrditi i održivu vanjsku Auth dostavu.
- [x] Lokalno izvesti odobrenu fazu 0B.2. Aditivna struktura, transakcijski prijenos i sintetičke PostgreSQL 17 provjere.
- [x] Lokalno izvesti 0B.3. Globalni Auth identitet, verzionirani kontekst, opoziv i audit. Zadržati isključenu produkcijsku aktivaciju.
- [x] Lokalni pilot 0B.4 za profil škole, sezone i kategorije te provjere PostgreSQL runtimea i zaštite administratora.
- [ ] Dovršiti 0B.4 za sve ostale poslovne module, povijesne podatke, skupne mutacije i izvoze. Razriješiti legacy RLS, Data API, završno usklađivanje i NK Demo prije aktivacije.

- [x] Lokalno izvesti 0B.4.2 za administraciju postojećih škola i matične podatke. Kreiranje škole i dodjele trenera čekaju 0B.5.
- [x] Lokalno izvesti 0B.4.3 za treninge, potvrđene popise, prisutnost, pravila i disciplinu treninga.
- [x] Lokalno izvesti 0B.4.4 za performanse, početne, periodične i završne evaluacije te individualni razvoj.
- [x] Lokalno izvesti 0B.4.5 za utakmice, turnire, nastupe, disciplinu i evaluacije.
- [x] Lokalno izvesti 0B.4.6 za Dashboard, analitiku i izvješća.
- [x] Lokalno izvesti 0B.4.7 za roditeljski portal i izvješća te ispraviti zbirne brojače.
- [x] Lokalno izvesti 0B.4.8 za završnu konsolidaciju poslovne autorizacije.
- [x] Lokalno konsolidirati 0B.5.4 i potvrditi inventar, izolaciju i konkurentne administrativne operacije.
- [x] Lokalno povezati prijavu, aktivaciju računa i odabir konteksta u podfazi 0B.6.1.
- [x] Lokalno povezati promjenu i obnovu radnog konteksta te sinkronizaciju kartica u 0B.6.2.
- [x] Lokalno povezati školsko i sistemsko administracijsko sučelje u 0B.6.3.
- [x] Lokalno konsolidirati fazu 0B.6, provjeriti izolaciju i administratorske tokove te izvršiti cjelovite provjere.
- Zasebna faza 0B.7 ukinuta je. Zadržani su rezultati provjera iz 0B.6.4.
- [x] Pripremiti [operativni plan 0B.8](docs/0B.8-production-cutover.md).
- [ ] Zasebno odobriti izvršavanje migracije, objavu i produkcijsku aktivaciju prema planu 0B.8.
- [ ] Potvrditi stvarni Supabase Auth, dostavu e-pošte i oporavak na odobrenom okruženju prije produkcijske aktivacije. [Tehnički pregled spremnosti](docs/multi-school-multi-role-design.md#0b48--konsolidacija-i-spremnost-za-0b5)
