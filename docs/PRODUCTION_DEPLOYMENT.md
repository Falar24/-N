# Produkcijska objava — Football Academy Manager (ŠN)

Ovaj vodič opisuje korake za postavljanje aplikacije na **Supabase (PostgreSQL + Auth + RLS)** i **Vercel**.

---

## 1. Priprema Supabase projekta

1. Otvorite svoj projekt na [Supabase](https://supabase.com/).
2. Pokrenite migracije baze podataka jednim od sljedećih načina:
   - **Opcija A (CLI / skripta):** postavite `DATABASE_URL` u lokalni `.env` i pokrenite:
     ```bash
     npm run db:migrate
     ```
   - **Opcija B (Supabase SQL Editor):** izvršite datoteke ovim redoslijedom:
     1. `supabase/migrations/0001_initial_schema.sql`
     2. `supabase/migrations/0002_rls_policies.sql`
     3. `supabase/migrations/0003_rls_hardening.sql`

> **Napomena:** U produkciji ostavite `SEED_DEMO_DATA=false` kako se u produkcijsku bazu ne bi upisivali demonstracijski podaci i testni računi. Demo podatke možete po želji učitati samo u testno/staging okruženje (`SEED_DEMO_DATA=true npm run db:seed`).

---

## 2. Kreiranje prvog `SUPERADMIN` računa

1. U Supabase Dashboardu otvorite **Authentication → Users → Add user** i kreirajte korisnika sa svojom e-mail adresom i snažnom lozinkom (označite *Auto Confirm User*).
2. Zapišite generirani `User UID` iz Supabase Auth tablice.
3. U **SQL Editoru** kreirajte početnu platformsku školu (ili prvu školu) i povežite svoj `auth_user_id` s ulogom `SUPERADMIN`:

```sql
WITH inserted_school AS (
  INSERT INTO public.schools (name, short_name, country, active, is_demo)
  VALUES ('Platform Administration', 'PLATFORM', 'HR', TRUE, FALSE)
  RETURNING id
)
INSERT INTO public.users (auth_user_id, school_id, first_name, last_name, email, role, active, is_demo)
SELECT
  '<VAS_SUPABASE_AUTH_UID>'::uuid,
  id,
  'Ime',
  'Prezime',
  '<vas.email@domena.hr>',
  'SUPERADMIN',
  TRUE,
  FALSE
FROM inserted_school;
```

Nakon prve prijave kao `SUPERADMIN`, sve daljnje nogometne škole, administratore škola, trenere i roditelje možete kreirati izravno kroz sučelje aplikacije (računi se automatski sinkroniziraju sa Supabase Auth sustavom).

---

## 3. Varijable okruženja na Vercelu

U **Vercel → Project Settings → Environment Variables** dodajte sljedeće varijable za *Production*:

### Serverske varijable (nikada nemaju prefiks `VITE_`)
| Varijabla | Opis |
| :--- | :--- |
| `DATABASE_URL` | Supabase PostgreSQL connection string (preporučeno Transaction Pooler, port `6543`) |
| `SUPABASE_URL` | URL vašeg Supabase projekta (`https://xxxx.supabase.co`) |
| `SUPABASE_ANON_KEY` | Javni `anon` ključ Supabase projekta |
| `SUPABASE_SERVICE_ROLE_KEY` | Tajni `service_role` ključ (isključivo na serveru za kreiranje/ažuriranje korisnika) |
| `APP_URL` | Kanonski URL produkcijske aplikacije (npr. `https://vasa-skola.vercel.app`) |
| `GEMINI_API_KEY` | Tajni Gemini API ključ (koristi se isključivo na serveru) |
| `SEED_DEMO_DATA` | `false` |

### Klijentske javne varijable (`VITE_*`)
| Varijabla | Vrijednost |
| :--- | :--- |
| `VITE_SUPABASE_URL` | Isti URL kao `SUPABASE_URL` |
| `VITE_SUPABASE_ANON_KEY` | Isti ključ kao `SUPABASE_ANON_KEY` |
| `VITE_ENABLE_DEMO_LOGIN` | `false` (skriva brze demo gumbe na ekranu za prijavu) |

---

## 4. Objava na Vercel putem GitHuba

1. Pošaljite najnoviji kod na svoj GitHub repozitorij (`https://github.com/Falar24/-N`).
2. Na Vercelu odaberite **Add New → Project** i povežite GitHub repozitorij.
3. Vercel automatski prepoznaje `vercel.json`:
   - Build command: `npm run build`
   - Output directory: `dist`
   - API serverless funkcija: `api/index.ts` (`/api/*`)
4. Pokrenite **Deploy**.

---

## 5. Provjera nakon objave

1. Posjetite `https://<vasa-domena>/api/health` — odgovor mora biti:
   ```json
   { "status": "ok", "storage": "database" }
   ```
2. Otvorite početnu stranicu aplikacije i provjerite da se gumbi za brzu demo prijavu **ne** prikazuju.
3. Prijavite se svojim `SUPERADMIN` računom, kreirajte prvu nogometnu školu i početnog administratora te provjerite odvojenost podataka između škola.
