# Pravila rada za AI agente — Football Academy Manager (ŠN)

Vrijedi za Codex, Gemini AI Studio i druge agente. Vlasnik projekta odobrava promjene. Komunikacija na hrvatskom, tehnički identifikatori ostaju na engleskom.

## 1. Izvor koda i predaja rada
- GitHub `Falar24/-N` jedini je mjerodavni izvor. Prije rada utvrdi granu, početni commit i stanje radnog direktorija (`git status --short`, `git branch --show-current`, `git rev-parse --short HEAD`). Dohvati aktualni remote ako je dostupan. Ne prepisuj lokalne izmjene; kod neslaganja stani i prijavi problem.
- `main` je produkcijska grana. Radi na zasebnoj grani `feat/<naziv>` ili `fix/<naziv>` iz aktualne odobrene baze. Ako postoji odobrena razvojna grana, koristi je kao bazu prema uputi vlasnika. Ne pretpostavljaj da `develop` već postoji.
- Jedan agent i jedan zadatak po grani. Ne radi force push, reset --hard, automatski merge u main, deploy ili izmjene tagova. Commit/push razvojne grane samo u okviru odobrenog zadatka; merge u main isključivo nakon odobrenja vlasnika.
- Pri prelasku između agenata predaj naziv grane, SHA, status zadatka, izmijenjene datoteke, rezultate testova i preostali posao. Nedovršeni rad čuvaj odvojeno od produkcije. Ako alat ne može pouzdano dohvatiti aktualni kod, ne sinkroniziraj zastarjelu kopiju; zatraži aktualni ZIP ili pripremi patch za točan commit.

## 2. Opseg i ekonomičnost
- Pročitaj ovaj dokument prije rada; PROJECT.md, ROADMAP.md i CHANGELOG.md prema potrebi. Provjeri stvarni kod, ne pretpostavljaj da dokumentacija uvijek odgovara HEAD-u.
- Rješavaj samo zadani problem, najmanjim održivim diffom. Bez usputnog refaktoriranja, novih ovisnosti, promjene arhitekture ili dodatnih agenata bez odobrenja.
- Ne pretražuj `backups/` kao aktivni izvor. Ne vraćaj stare sigurnosne izmjene iz povijesti bez zasebnog zadatka.
- Ne ponavljaj iste provjere bez razloga. Za izmjene koda pokreni ciljane testove te `npm run lint` i `npm run build` kada je izvedivo; za promjene zajedničke logike ili sigurnosti i `npm test`. Za dokumentaciju dovoljan je pregled diffa. Ako ovisnosti ili okruženje nedostaju, prijavi što nije provjereno; ne izmišljaj rezultate.
- Ne pokreći skupe ili dugotrajne dodatne radnje bez potrebe. Stabilnost je važnija od brzine i uštede koja bi ugrozila sigurnost.

## 3. Sigurnost i podaci
- Očuvaj server-side autorizaciju, RBAC, izolaciju škola i kategorija, Supabase Auth i RLS. Klijentski filtri nisu sigurnosna kontrola. Ne uvodi produkcijski in-memory fallback ni zaobilaženje TLS provjere.
- Ne mijenjaj auth, session, DB pool, RLS, migracije, Vercel konfiguraciju ni environment varijable bez izričitog odobrenja. Ne pokreći migracije/seed nad produkcijom.
- Koristi samo sintetičke/demo podatke u razvoju i testovima. Ne traži, ispisuj, commitaj ili šalji tajne, tokene, stvarne podatke djece ni produkcijske pristupne podatke. Preview okruženje ne smije automatski pisati u produkcijsku bazu.
- Sigurnosna faza 2 nije završena; prije stvarnih podataka djece potrebna je zasebna sigurnosna provjera i odobrenje.

## 4. Završno izvješće
Navedi: što je napravljeno; granu i commit (ako postoje); točne datoteke; izvršene provjere i rezultate; neizvršene provjere, rizike i potrebnu ručnu provjeru; sljedeći korak. Ne tvrdi da je deploy ili funkcionalnost potvrđena bez dokaza. Za dovršenu nadogradnju ažuriraj relevantni ROADMAP/CHANGELOG ako je dio odobrenog opsega.
