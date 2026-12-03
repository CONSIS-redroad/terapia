# Instrukcja dla admina grupy — krok po kroku, bez znajomości programowania

> **Stan 13.10.2026:** wersja grupy z bazą działa (0.10.3, `/terapia/grupa/`); poniższa instrukcja zakładania własnej kopii jest dla INNYCH grup. Zaproszenie po e-mailu wpuszcza od razu tylko przy logowaniu Google (D033).
>
> Pierwotnie (wersja 0.9) aplikacja działała jako **demo** — nic nie trzeba zakładać, wystarczy otworzyć
> https://consis-redroad.github.io/terapia/ . Kroki 2–6 (Supabase, logowanie) zaczną działać po **fazie 2**
> (prawdziwe dane). Instrukcja jest napisana już teraz, żeby było wiadomo, co Cię czeka.
> Nazwy przycisków na stronach GitHuba, Supabase i Google czasem się zmieniają — szukaj podobnie brzmiących.

**Ile to trwa:** ok. 45 minut, jednorazowo. **Czego potrzebujesz:** komputer, adres e-mail (najlepiej Gmail),
menedżer haseł albo zeszyt na hasła. **Koszt:** 0 zł (darmowe plany).

---

## Słowniczek (5 słów, które się przewiną)

| Słowo | Po ludzku |
|---|---|
| **GitHub** | strona, na której leży aplikacja (jej „pliki”) i która ją publikuje w internecie za darmo |
| **Supabase** | darmowy „sejf” grupy: konta uczestników, wiadomości, pliki. Każda grupa ma **swój** sejf |
| **Klucz publiczny (anon / publishable)** | adres do sejfu, który **może** być w aplikacji. Bezpieczny |
| **Klucz tajny (service_role / secret)** | klucz-wytrych do sejfu. **NIGDY nikomu, nigdzie nie wklejaj** |
| **group.yml** | jeden plik z ustawieniami grupy: nazwa, Twój e-mail admina, dni i godziny zajęć, zasady |

---

## KROK 1 — Własna kopia aplikacji na GitHubie

1. Wejdź na **github.com** → **Sign up** → załóż konto (e-mail, hasło, nazwa). Włącz logowanie dwuetapowe
   (Settings → Password and authentication → Two-factor) — to Twoje dane uczestników, warto.
2. Otwórz **github.com/CONSIS-redroad/terapia** → przycisk **Fork** (u góry po prawej) → **Create fork**.
   Masz teraz własną kopię: `github.com/<Twoja-nazwa>/terapia`.
3. W swojej kopii: **Settings** → **Pages** → w polu *Source* wybierz **GitHub Actions**.
4. Zakładka **Actions** → jeśli GitHub pyta, kliknij **I understand… enable workflows**.
5. Po 2–5 minutach strona grupy działa pod adresem: `https://<Twoja-nazwa>.github.io/terapia/`
   **Zapisz ten adres** — to link, który dostaną uczestnicy.

## KROK 2 — Sejf grupy w Supabase *(po fazie 2)*

1. Wejdź na **supabase.com** → **Start your project** → **Continue with GitHub** (zalogujesz się kontem z kroku 1).
2. **New project**:
   - *Name*: np. `terapia-krok-po-kroku`
   - *Database password*: kliknij **Generate**, **skopiuj i zapisz** w menedżerze haseł (nikomu nie podawaj)
   - *Region*: **Central EU (Frankfurt)** — dane zostają w Unii
   - *Plan*: **Free**
3. **Create new project** → poczekaj ok. 2 minuty, aż projekt się przygotuje.

## KROK 3 — Wgranie „szuflad” do sejfu *(po fazie 2)*

1. W Supabase po lewej: **SQL Editor** → **New query**.
2. W swojej kopii na GitHubie otwórz plik `supabase/migrations/0001_init.sql` → przycisk **Copy raw file**.
3. Wklej do okna SQL Editor → **Run**. Ma się pojawić „Success”. To robi się **raz**.
4. Wpisz siebie jako admina (zamień adres na swój, małymi literami) → **Run**:
   `insert into public.admins (email) values ('twoj.adres@gmail.com');`

## KROK 4 — Logowanie uczestników *(po fazie 2)*

**A. Adres strony i logowanie e-mailem z hasłem (bez wysyłania maili):**
1. Supabase → **Authentication** → **URL Configuration**.
2. *Site URL*: wklej adres strony grupy (np. `https://twoja-nazwa.github.io/terapia/grupa/`).
3. *Redirect URLs* → **Add URL** → ten sam adres z `**` na końcu. **Save**.
4. **Authentication** → **Sign In / Providers** → **Email** → wyłącz **Confirm email**. Uczestnik zakłada konto
   e-mailem i hasłem od razu — i tak nic nie zobaczy, dopóki go nie wpuścisz.
5. Ważne: darmowa poczta Supabase wysyła linki **tylko do członków Twojego zespołu w Supabase** (czyli do Ciebie),
   więc „link na e-mail” działa tylko dla admina. Uczestnicy logują się przez Google albo e-mailem i hasłem.
   Przypomnienie hasła mailem nie działa — gdy ktoś zapomni, usuń go w panelu Admin, niech założy konto od nowa.

**B. Przycisk „Zaloguj przez Google” (opcjonalnie, wygodniejsze):**
1. Wejdź na **console.cloud.google.com** → utwórz projekt (np. „Terapia”).
2. **APIs & Services** → **OAuth consent screen** → *External* → nazwa aplikacji, Twój e-mail → zapisz.
3. **Credentials** → **Create credentials** → **OAuth client ID** → *Web application*.
4. *Authorized redirect URIs* → **Add URI** → `https://<kod-projektu>.supabase.co/auth/v1/callback`
   (kod projektu widać w adresie Supabase i w Project Settings).
5. **Create** → skopiuj **Client ID** i **Client secret**.
6. Supabase → **Authentication** → **Providers** → **Google** → włącz, wklej oba → **Save**.

## KROK 5 — Połączenie aplikacji z sejfem *(po fazie 2)*

1. Supabase → **Project Settings** → **API** (albo *Data API*): skopiuj
   - **Project URL** (np. `https://abcd1234.supabase.co`)
   - **anon / publishable key** (długi ciąg znaków) — **NIE** `service_role` / `secret`!
2. GitHub → Twoja kopia → **Settings** → **Secrets and variables** → **Actions** → zakładka **Variables** →
   **New repository variable**:
   - `VITE_SUPABASE_URL` = Project URL
   - `VITE_SUPABASE_ANON_KEY` = klucz publiczny
3. Zakładka **Actions** → ostatnie zadanie → **Re-run all jobs**. Po kilku minutach strona łączy się z sejfem.

## KROK 6 — Ustawienia grupy (`group.yml`)

1. GitHub → Twoja kopia → folder `config` → plik `group.yml` (na start: skopiuj `group.example.yml`
   jako `group.yml` — przycisk **Add file → Create new file**, wklej treść).
2. Kliknij **ołówek** (Edit) i zmień:
   - `nazwa`, `opis`
   - `admini:` → **Twój e-mail** (ten, którym będziesz się logować). Może być kilka osób.
   - `zajecia:` dzień, godziny, data startu, liczba zajęć, miejsce, przerwy (np. święta)
   - `zasady:` — Twoje zasady grupy. **Jeśli zmieniasz zasady, zmień też `wersja`** — wtedy wszyscy zaakceptują je ponownie.
3. **Commit changes** → po 2–5 minutach strona ma nowe ustawienia (uczestnicy dostaną je sami przy otwarciu).

Możesz też poprosić AI (np. Claude) z otwartym plikiem: „przenieś zajęcia na środy 17:00, dodaj przerwę 24.12”
— AI poprawi plik, Ty sprawdzasz i zatwierdzasz (Commit).

## KROK 7 — Pierwsze wejście jako admin

1. Otwórz stronę grupy → **Zaloguj** → podaj **e-mail z `admini`** (albo „Zaloguj przez Google” tym kontem).
2. Wpisz imię, zaakceptuj zasady → widzisz dodatkową zakładkę **Admin**.
3. Na telefonie: przycisk **Zainstaluj** (iPhone: Udostępnij → „Do ekranu początkowego”) — wtedy działają powiadomienia.

## KROK 8 — Zaproszenie uczestników

1. Wyślij uczestnikom **link do strony** (SMS, mail, WhatsApp).
2. Każdy loguje się i trafia do **Admin → Czekają na wpuszczenie**.
3. Klikasz **Wpuść** (albo **Odrzuć**). Dopiero po wpuszczeniu osoba widzi grupę.
4. Poproś uczestników o zainstalowanie aplikacji i włączenie powiadomień (Ustawienia → Powiadomienia).

**Bez maili — numer telefonu i kod grupy (od 0.17.0):** Admin → „Wejście numerem telefonu i kodem”:
1. „Numery telefonów na liście” → dopisz numery osób (podpis = imię dla Ciebie). Tylko numer z listy może wejść kodem.
2. „Kod do grupy” → wpisz 5 cyfr i datę „ważny do” (np. najbliższy wtorek) → „Ustaw nowy kod”. Zapisz kod sobie — strona go
   potem nie pokaże. Podaj grupie kod na zajęciach (nie w czacie).
3. Osoba stuka **Załóż konto → Dla orłów**, wpisuje swój numer i PIN od Ciebie → ustala własne hasło → imię (e-mail
   nieobowiązkowy) → zasady → wchodzi. Gdy imię jest już w grupie, aplikacja prosi o inne (np. „Ania K.”) i wpuszcza od razu.
   Potem loguje się numerem i hasłem (telefon może zapamiętać hasło i wpisywać je po odcisku palca).
4. Kod sam się wyłącza po 100 błędnych próbach — zobaczysz powód; ustaw nowy. Numer po 5 błędach czeka na Ciebie (wpuść ręcznie).
   Zablokowanie osoby blokuje też jej numer („Odblokuj” przy numerze) — ale tylko gdy numer jest przypięty do jej konta.
   Osoba z kontem Google / e-mail sprzed wejścia numerem: zablokuj ją ORAZ jej numer na liście (przycisk „Zablokuj” przy numerze), inaczej wróci numerem + PIN-em. Ktoś zapomniał hasła i nie podał e-maila →
   „Zwolnij” przy jego numerze (tylko właściciel; usuwa stare konto i jego pliki) — osoba zakłada konto od nowa.
5. Gdyby po „Zwolnij” zostały pliki (np. zerwane połączenie), panel pokaże „Zaległe sprzątanie plików” — stuknij „Posprzątaj”.
6. Od środy 09.12 kod sam nie działa — nikt nowy nie wejdzie numerem; wpuszczeni logują się numerem i hasłem jak dotąd.
7. Osoba, która ma już konto (Google albo e-mail): przy jej numerze „Przypisz do osoby…” → wybierz imię. Loguje się dalej
   jak dotąd; „Zwolnij” takiego numeru tylko go odpina (konta nie usuwa).

---

## Codzienna obsługa (5 minut po zajęciach)

| Co | Gdzie |
|---|---|
| Terminy spotkań (seria, odwołanie, przeniesienie, dodatkowe) | **Terminy** → Nowa seria / Odwołaj / Przenieś / Dołóż na koniec / Dodaj spotkanie dodatkowe |
| Nowa osoba czeka | **Admin** → Czekają na wpuszczenie → **Wpuść** (gdy imię już jest w grupie — najpierw **Imię** i dodaj rozróżnienie, np. „Ania K.”) |
| Ktoś zmienił imię | **Admin** → Prośby o zmianę imienia → **Zatwierdź** / **Odrzuć** |
| Prace domowe | **Prace** → **Dodaj pracę domową** (zadane na zajęciach, termin: następne / za 2 / za 3 tygodnie); **Edytuj** / **Usuń** przy pracy |
| Streszczenie zajęć dla nieobecnych | Kalendarz → dzień zajęć → **Edytuj** przy streszczeniu |
| Zdjęcie tablicy z sali | Kalendarz → zajęcia → **Więcej** → **Dodaj zdjęcie z sali** (otworzy aparat) |
| Ogłoszenie dla wszystkich | Czat → przypięte ogłoszenia |
| Obraźliwa wiadomość / niewłaściwy plik | Czat → stuknij wiadomość → **Usuń wiadomość (zasady)** / **Usuń plik** |
| Ktoś odchodzi z grupy | Admin → **Usuń** przy osobie (można przywrócić) |
| Miejsce na pliki | Admin → pasek „Pliki całej grupy” i limity osób (40 MB na osobę) |
| Zmiana hasła (konto z hasłem) | Avatar → Ustawienia → **Profil** → Zmień hasło |
| Lektura do czytania z lektorem | Archiwum → pozycja → **Czytaj** (wgrywa okno AI z paczki w `prywatne/`) |
| Lektor w czytniku (telefon) | **Lektor** → **Nagranie** / **Głos telefonu**; dwa stuknięcia w akapit = czytaj od tego miejsca, jedno stuknięcie = pauza / wznów |
| Praca domowa z PDF / lekturą | Prace → przy pracy **Czytaj z lektorem** / **Oryginał (PDF)** (przypina okno AI) |

**Dwa stopnie admina.** Właściciel grupy może wszystko, łącznie z „Usuń całą grupę”. Admin 2. stopnia prowadzi
grupę (prace, materiały, terminy, program, wpuszczanie i blokowanie, czat), ale nie kasuje osób, zajęć
(tylko odwołuje) ani archiwum, nie zmienia nazwy, opisu i harmonogramu grupy i nie rusza konta właściciela.

## Gdy coś nie działa

| Problem | Co zrobić |
|---|---|
| Nie przychodzi mail z linkiem | Sprawdź SPAM; odczekaj (limit maili na godzinę); użyj logowania Google |
| „Projekt wstrzymany / paused” w Supabase | Darmowy sejf usypia po tygodniu bez ruchu → Supabase → projekt → **Restore** (dane zostają) |
| Strona się nie zmieniła po edycji `group.yml` | GitHub → **Actions** → czy ostatnie zadanie ma zielony znaczek; czerwony = błąd w pliku (literówka, wcięcia) |
| Ktoś nie widzi grupy | Admin → czy jest wpuszczony; czy loguje się tym samym e-mailem |
| Zgubione hasło do bazy | Supabase → Project Settings → Database → **Reset database password** |

## Bezpieczeństwo — 5 zasad

1. **Klucza tajnego (`service_role` / `secret`) i hasła bazy nie wklejasz nigdzie** — ani w GitHubie, ani w czacie, ani AI.
2. Repozytorium jest publiczne: **żadnych danych uczestników w plikach** (`group.yml` ma tylko nazwę, harmonogram, zasady, e-maile adminów).
3. Logowanie dwuetapowe na GitHubie, Supabase i Google.
4. Admin to tylko osoby prowadzące — nie dopisuj uczestników do `admini`.
5. Przed prawdziwym startem: regulamin i polityka prywatności do przejrzenia przez prawnika (dane zdrowotne).

W razie kłopotu: zrzut ekranu + opis „co klikałem” → do osoby, która pomaga z aplikacją.
