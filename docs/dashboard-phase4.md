# Završna provjera napredne nadzorne ploče

## PASS — četiri faze

1. Podatkovni sloj provjerava školu, sezonu i kategoriju te ponovno koristi izračune Analitike.
2. Kalendar i operativne obveze daju straničene, autorizirane odgovore prema stvarnim zapisima.
3. Sučelje osoblja prikazuje pokazatelje prema ulozi i prenosi kontekst u postojeće module.
4. Učitavanje modula na zahtjev, uža obrada operativnih podataka i završne regresijske provjere.

## PASS — klijentski paket i mreža

Vite produkcijski build prije faze 4 koristi commit `dbfa7bcb9c97faf2da667f420a410fd5af1c37be`. Minificirane veličine su stvarne veličine datoteka. Gzip je izračunat zasebno za svaku datoteku istim Node zlib postavkama. Zbroj gzip veličina odgovara zasebnoj kompresiji paketa.

| Mjera | Prije | Poslije |
| --- | ---: | ---: |
| Početni JS, minificiran | 751.205 B | 337.526 B |
| Početni JS, gzip | 192.520 B | 105.996 B |
| Sav JS, minificiran | 751.205 B | 764.830 B |
| Sav JS, gzip | 192.520 B | 220.815 B |
| Broj generiranih JS datoteka | 1 | 31 |
| Vrijeme produkcijskog builda po Viteu | 678 ms | 639 ms |

Lokalni Chromium bez mrežne predmemorije zabilježio je jedan JS zahtjev do početnog Dashboarda u obje verzije. Nakon optimizacije prvi ulazak u Analitiku dodao je četiri JS zahtjeva za Analitiku i njene zajedničke ovisnosti. Prijava, navigacija i Dashboard osoblja ostaju u početnom paketu. Odredišni moduli koriste `React.lazy`, `Suspense` i lokalnu granicu za pogreške. Povratak s pogreške učitavanja na Dashboard zadržava njegov odabir, a potpuno osvježavanje ima uobičajenu semantiku nove sesije.

## PASS — sintetičko opterećenje

Oba mjerenja koriste lokalni Node 24, iste sintetičke početne zapise, fiksni operativni trenutak i 20 izvršavanja po retku u svježem procesu. Broj treninga označava dodatne treninge. U više kategorija raspoređeni su u dvije kategorije iste škole. Mjerenje uključuje obradu in-memory API handlera i JSON serijalizaciju, bez HTTP mrežne latencije. P95 je 19. uređena vrijednost od 20 mjerenja. Vršni RSS je maksimum procesa. Bajtovi odgovora jednaki su prije i poslije u svim parovima.

| Treninzi | Opseg | Ruta | B | Medijan prije → poslije (ms) | P95 prije → poslije (ms) | Vršni RSS prije → poslije (MiB) |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 100 | Jedna | Sažetak | 4333 | 2,9 → 1,7 | 4,4 → 3,5 | 69,2 → 67,3 |
| 100 | Jedna | Kalendar | 1580 | 1,2 → 0,4 | 2,9 → 1,5 | 66,7 → 64,2 |
| 100 | Jedna | Obveze | 5619 | 1,2 → 0,9 | 1,7 → 1,5 | 66,2 → 64,8 |
| 100 | Više | Sažetak | 4497 | 2,7 → 3,2 | 5,0 → 5,5 | 69,9 → 66,8 |
| 100 | Više | Kalendar | 1580 | 1,2 → 0,4 | 2,3 → 0,8 | 66,4 → 64,1 |
| 100 | Više | Obveze | 5609 | 1,1 → 0,8 | 3,5 → 1,2 | 66,4 → 64,7 |
| 1000 | Jedna | Sažetak | 5880 | 10,5 → 4,9 | 21,7 → 8,5 | 86,6 → 74,5 |
| 1000 | Jedna | Kalendar | 6175 | 5,8 → 0,6 | 15,1 → 1,0 | 75,1 → 64,3 |
| 1000 | Jedna | Obveze | 5656 | 5,3 → 2,7 | 11,4 → 6,2 | 82,8 → 72,8 |
| 1000 | Više | Sažetak | 6047 | 10,8 → 6,4 | 14,6 → 25,0 | 86,8 → 74,1 |
| 1000 | Više | Kalendar | 6175 | 6,1 → 0,7 | 8,6 → 1,3 | 75,5 → 64,4 |
| 1000 | Više | Obveze | 5645 | 4,7 → 2,6 | 7,5 → 3,3 | 82,9 → 72,9 |
| 5000 | Jedna | Sažetak | 5905 | 48,1 → 16,5 | 80,2 → 24,1 | 208,9 → 104,3 |
| 5000 | Jedna | Kalendar | 6214 | 27,9 → 1,6 | 41,1 → 4,6 | 154,6 → 70,1 |
| 5000 | Jedna | Obveze | 5693 | 22,2 → 9,3 | 38,4 → 28,9 | 165,6 → 83,6 |
| 5000 | Više | Sažetak | 6077 | 48,4 → 16,1 | 78,7 → 34,1 | 241,9 → 105,0 |
| 5000 | Više | Kalendar | 6214 | 30,1 → 1,5 | 56,7 → 2,2 | 156,1 → 70,1 |
| 5000 | Više | Obveze | 5682 | 20,3 → 9,0 | 42,4 → 15,5 | 159,7 → 83,8 |
| 10000 | Jedna | Sažetak | 5909 | 82,8 → 31,3 | 174,1 → 44,9 | 264,5 → 114,1 |
| 10000 | Jedna | Kalendar | 6214 | 56,0 → 2,0 | 76,8 → 4,7 | 186,6 → 76,0 |
| 10000 | Jedna | Obveze | 5693 | 38,9 → 27,0 | 97,2 → 44,4 | 249,8 → 107,1 |
| 10000 | Više | Sažetak | 6079 | 86,9 → 37,4 | 125,6 → 52,4 | 273,5 → 113,2 |
| 10000 | Više | Kalendar | 6214 | 65,6 → 4,1 | 89,4 → 8,7 | 234,1 → 75,8 |
| 10000 | Više | Obveze | 5682 | 53,4 → 18,2 | 109,9 → 27,3 | 244,2 → 104,8 |

Simulirani PostgreSQL driver prije i poslije bilježi 20 SQL poziva za sažetak i po 3 za kalendar i obveze školskog administratora. Broj je jednak pri jednoj i više kategorija. Kalendarski SQL vraća treninge i utakmice iz prozora te izostavlja činjenice potrebne isključivo obvezama. Sažetak grupira obveze tijekom prolaza, a kalendar prije izrade događaja provjerava presjek datuma. Dodatni test provjerava jednakost sažetka i straničenih ukupnih brojeva, uključujući periodičnu evaluaciju po održanom treningu danas.

### Memorija pri 10.000 treninga i više kategorija

`heapUsed` i `heapTotal` ispod mjereni su nakon izričitog GC-a na početku, nakon 10. i nakon 20. zahtjeva. Vršni `heapUsed` uzorkovan je neposredno nakon obrade svakog zahtjeva. Početno zauzeće uključuje učitani kod i sintetičke zapise.

| Ruta | Početni heapUsed (MiB) | Vršni heapUsed (MiB) | heapUsed nakon 10 zahtjeva (MiB) | heapUsed nakon 20 zahtjeva (MiB) | Završni heapTotal (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sažetak | 10,6 → 10,6 | 114,7 → 31,6 | 11,6 → 11,3 | 11,6 → 11,3 | 156,5 → 46,0 |
| Kalendar | 10,6 → 10,6 | 93,2 → 14,5 | 11,0 → 10,8 | 11,1 → 10,9 | 147,2 → 20,2 |
| Obveze | 10,6 → 10,6 | 89,9 → 26,8 | 11,0 → 10,8 | 11,1 → 10,9 | 149,0 → 44,2 |

Dodatno uzorkovanje V8 alokacija sa zadržanim uzorcima prikupljenim prije i nakon GC-a pokazalo je da su značajni privremeni troškovi bili nizovi, mape i skupovi u obradi obveza, stvaranje događaja izvan prozora i ponovni izračun granica kalendarskih dana. Nakon optimizacije, izračun trajanja i zajednički analitički agregati čine veći dio preostalog uzorka. Stabilan `heapUsed` nakon GC-a između 10. i 20. zahtjeva ne upućuje na kontinuirano zadržavanje u ovom uzorku. RSS obuhvaća i prostor koji V8 zadržava za kasniju uporabu.

## PASS — sigurnost i funkcionalne provjere

- Sve četiri Dashboard rute imaju `Cache-Control: no-store`, uključujući negativne odgovore. Napredne rute odbijaju nepodržane identifikatore, pogrešne datume, duplikate opsega i nevaljano straničenje. Regresijski testovi pokrivaju izolaciju škola i kategorija, roditeljske i globalne granice, opoziv kategorije, povijesnu pripadnost, agregate i jednakost s Analitikom.
- Povijesni razvojni plan za trenera vidljiv je prema kategoriji samog plana. Uređivanje dodatno poštuje postojeću ovlast nad trenutačnom kategorijom igrača. Pomoćni trener nema akcije za stvaranje ili uređivanje zaštićenih zapisa. Lokalni test pokriva i povratak iz nedostupnog povezanog zapisa.
- Chromium sa sintetičkim podacima pokriva 360, 390, 768, 1024, 1440 i 1920 px, hrvatski i engleski, svijetlu i tamnu temu, sve četiri uloge osoblja, postojeći roditeljski portal, duge nazive, vodoravno pomicanje i mobilne dodirne površine. Vrlo duga kategorija otkrila je vodoravno širenje postojećeg prikaza za roditelje. Prelamanje teksta dodano je bez promjene funkcionalnosti portala. Provjereni su spor paket, brza promjena odredišta, odjava tijekom učitavanja, prijava s drugom ulogom i nastavak nakon pogreške paketa.
- Scenariji A–H spremili su prisutnost, sportsko vrednovanje, početnu, periodičnu i završnu evaluaciju, rezultat utakmice, turnirsku evaluaciju i razvojni cilj. Odgovarajuće obveze uklonjene su pri povratku na Dashboard. Scenariji I–J prenijeli su kategoriju, sezonu i raspon u Analitiku i Izvješća. Izvješće je generirano u pregledniku i provjereni su CSV, Excel i ispis. Chromium je izradio valjani PDF, a integritet preuzetog XLSX-a potvrđen je provjerom ZIP-a.
- Prošli su TypeScript provjera, produkcijski build i provjera diffa. Kompletan skup testova prije faze 4 ima 99 prolaznih i 1 preskočeni. Nakon faze 4 ima 100 prolaznih i 1 preskočeni. Bun provjera 217 produkcijskih paketa nije prijavila poznate ranjivosti. U generiranom klijentskom paketu nisu pronađeni poslužiteljski moduli ni pretraživani obrasci tajni. Pregled diffa prema stabilnoj verziji potvrđuje da ovisnosti, migracije i infrastruktura nisu dio promjena.

## WARNING — preostala ograničenja

- Veličina svih JS datoteka raste zbog zasebnih modula i zajedničkih paketa. Početni paket je ispod 500 kB. Vrijeme jedne lokalne izgradnje podložno je šumu.
- Sintetički uzorak naglašava veći broj treninga uz razmjerno malo zapisa prisutnosti. Mjerenja ne predstavljaju produkcijsku latenciju ni potvrdu ponašanja za sve distribucije podataka.

## UNKNOWN — stvarni PostgreSQL i produkcija

RLS test na stvarnom PostgreSQL-u preskočen je. Prikazani SQL pozivi dolaze iz simuliranog drivera. Stvarni planovi upita, PostgreSQL latencija i Vercel performanse ostaju za provjeru u odobrenom okruženju. Faza ne zahtijeva migracije ili nove biblioteke.

**SPREMNO ZA PULL REQUEST: DA**
