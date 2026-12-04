# Current Task — stan na 04.12.2026

> Najpierw przeczytaj ten plik, potem `.ai/DECISIONS.md` (D001–D053; D042, D043, D045 leżą na gałęziach niewydanych) i koniec `.ai/CHANGELOG.md`.
> Treści grupy (imiona, notatki, zdjęcia tablicy, skany, PDF z zajęć) NIGDY w repo — leżą w Supabase grupy;
> pliki robocze od prowadzącego trzymaj w `prywatne/` (w `.gitignore`).

## W toku (gałęzie niewydane)

Wszystkie odcięte od starszego main (0.15.0) — przed scaleniem rebase na main (konflikty: wersja w `package.json`,
`.ai/DECISIONS.md`, `.ai/CHANGELOG.md`).

- `szyfrowanie-bez-pin` (0.16.0, D042–D043): szyfrowanie notatek bez PIN-u — czeka na decyzję prowadzącego.
- `import-whatsapp` (D045): import zdjęć z WhatsAppa do zajęć wg daty (skrypt już użyty na żywo; gałąź = kod i opis).
- `ocr9-przez-tomka`: OCR PDF-ów z Mediów przez OCR9 na komputerze Tomka.
- Importer WhatsApp (`import-whatsapp`) ma przy nowych linkach/plikach sam robić to, co 03.12 zrobiło okno AI: czytelny tytuł + miniatura (D050) i kontekst z grupy `materials.wa` (D051).
- Generator `body.audio_sync` (dokładne starty akapitów z Whisper u Tomka, D046 wariant 2) — czytnik już go czyta.

## Co działa na żywo

- **Wersja grupy:** https://consis-redroad.github.io/terapia/grupa/ — wersja **0.17.7** (04.12)
  (sprawdzenie: `…/terapia/grupa/version.json`; ta sama wersja widnieje na dole ekranu logowania). Demo bez bazy: `…/terapia/`.
- **Aktualność (D052, 0.17.6):** strażnik wersji w `main.tsx` (poza bramką logowania) — każdy ekran, też logowanie,
  porównuje build z `version.json` i sam się przeładowuje. Przeglądarki ze starym SW potrzebują jednego ręcznego odświeżenia.
- **Media (D050–D051, 0.17.4–0.17.5):** miniatury, czytelne tytuły, chip „Zajęcia N · data”, kontekst z WhatsAppa
  (kto, kiedy, co napisał + „Komentarze w grupie (N)”) — 22 z 25 materiałów.
- **Układ (D053, 0.17.7):** na PC Archiwum nad Mediami i rozwinięte; telefon bez zmian. Motyw domyślny „Wiśnia na śniegu”
  (u prowadzącego 04.12 wyczyszczony zapisany wybór „Deszcz”).
- **Supabase grupy:** projekt `saxrwnubdylaicnliwyc` (UE). Migracje `supabase/migrations/0001–0015`, `0017`–`0021` (0016 = gałąź `szyfrowanie-bez-pin`, niewgrana).
- **Ekran logowania (D048, od 0.17.1):** 1) Google, 2) e-mail (albo telefon) + hasło, 3) „Załóż konto” → „Rejestracja
  e-mailem” (czeka na wpuszczenie) albo „Dla orłów” (numer z listy `phone_invites` + PIN podany na grupie, D044 — PIN ważny
  do wt. 08.12, ustawia prowadzący w panelu Admin; wartość NIGDY w repo/czacie). Imię zajęte → ekran zmiany imienia (0018).
- **Logowanie (D025, D033):** Google albo e-mail + hasło bez potwierdzania maila. Admin = e-mail z tabeli `admins`
  (prowadzący). Zaproszenie (`invites`: e-mail + imię) wpuszcza od razu **tylko przy logowaniu Google**;
  konto z hasłem zawsze trafia do kolejki „czeka na akceptację”.
- **Admini (D037):** właściciel (`admins.can_wipe = true`) + admin 2. stopnia (`can_wipe = false`, prowadzi grupę,
  nie kasuje osób/zajęć/archiwum, nie rusza konta właściciela ani nazwy/opisu/harmonogramu grupy).
- **Praca domowa (D038):** może wskazywać materiał (PDF) i pozycję archiwum (czytnik z lektorem).
- **Czytnik z lektorem (D036, D041, D046, D047):** dwa układy (Gazeta / Czytanie), miejsce czytania na koncie,
  „Źródło” = skan oryginału na właściwej stronie. Lektor: nagranie MP3 (podświetla czytany akapit wg czasu
  nagrania) albo głos telefonu (Web Speech) — przełącznik w panelu, gdy lektura ma nagranie. Dwa stuknięcia
  w akapit = lektor od tego miejsca (zawsze), jedno stuknięcie = pauza / wznów (gdy lektor w użyciu).
- **Ekrany:** Kalendarz (na telefonie najpierw siatka miesiąca, POD nią karta wybranych zajęć — bez samoczynnego
  przewijania; karta: praca domowa z edycją/usuwaniem i „Dodaj pracę zadaną na tych zajęciach”, streszczenie,
  Moje notatki, „Materiały do tych zajęć” = miniatury zdjęć z sali NA WIERZCHU + pliki), Program cyklu, Prace,
  Czat (miniatury zdjęć, „Grupa · N osób” + karta osoby — D035), Media, Zasady, Archiwum, Admin, Terminy.

## Jak dodać treści z zajęć — przepis dla AI (stała robota, ustalone 08–19.11)

**Tryb pracy (prowadzący 18.11):** „rób jak uważasz, wrzucisz — spojrzę i najwyżej napiszę, że coś nie tak”.
O przypięciu, temacie i podpisie decyduj sam, wgrywaj od razu, w odpowiedzi wypisz co i gdzie zrobiłeś.
Pytaj tylko, gdy materiały sobie przeczą (np. temat 27.10 — zostawiony pusty).

**Co skąd przychodzi → gdzie trafia:**

| Od prowadzącego | Tabela / miejsce | Widać w aplikacji |
|---|---|---|
| PDF / skan rozdany na zajęciach | `materials` (`meeting_id` = zajęcia, na których ROZDANO); plik w bucket `group-files`, ścieżka `admin/…` | karta zajęć → „Materiały do tych zajęć”, ekran Media |
| „to praca na przyszły wtorek” | `homework` (`given_meeting` = zajęcia rozdania, `due_meeting` = następne; `material_id` → PDF, `archive_item_id` → lektura) | karta obu zajęć, ekran Prace |
| JSON z transkrypcją PDF / zdjęcia tekstu | lektura czytnika w `archive_items` (`body.sections[{title, page, blocks[p, quote, callout, ul, img]}]` + `source`, `agenda`, `endnote`) | Archiwum + czytnik z lektorem; podpiąć do pracy domowej |
| zdjęcie tablicy z sali | `meeting_photos` (`meeting_id`, `path` = `admin/…`, `caption` ≤ 300 zn., np. „Tablica z sali, zajęcia DD.MM — zdjęcie: <kto zrobił>”) | miniatury na wierzchu „Materiałów do tych zajęć” |
| temat zajęć | `meetings.topic` = DOKŁADNIE `program_topics.title` (jedyne powiązanie — `ProgramSection` porównuje napisy) | Program cyklu pokazuje, kiedy temat był |

**Kroki:**
1. Rozpoznanie treści: zdjęcia/skany bez transkrypcji → podagent Sonnet (wiernie: nagłówki, tabele, listy → JSON).
   Gotowy JSON od prowadzącego = transkrypcja; PDF-a nie trzeba otwierać.
2. Ustal zajęcia: `select id, starts_at, topic from meetings order by starts_at` (`prywatne/sql_admin.py`).
3. Lektura: skrypt składa `manifest.json` + `files/` w `prywatne/import-<slug>/` (wzór konwertera:
   `tools/import/html_do_lektury.py`; przykłady paczek: `prywatne/import-asertywnosc/`, `import-porozumiewanie-sie/`),
   wgrywa `tools/import/wgraj_archiwum.py` (upsert po `slug` — ponowne uruchomienie = aktualizacja).
   **Treść pod lektora:** tytuły i akapity zwykłą pisownią, NIE WERSALIKAMI (lektor czyta wersaliki jak skróty —
   zamieniaj w skrypcie); każdy rozdział = osobna sekcja z `title` (czytnik czyta „Rozdział: …” wolniej i z pauzą);
   wyróżnienia jako `callout`; tabelę rozkładaj na listy per kolumna; zdjęcie tablicy może być też blokiem `img` w lekturze.
4. Źródło do czytnika (przycisk „Źródło”): konfiguracja `prywatne/zrodla/<slug>.json` (wzory: trzy pliki tam) →
   **najpierw OCR9:** `python tools/import/ocr9_zrodla.py prywatne/zrodla/<slug>.json --podmien` (każdy skan PDF materiału —
   OCR9 sam obraca strony bokiem i daje warstwę tekstu; podmienia PDF w Storage, oryginał zostaje w `prywatne/zrodla_ocr9/`;
   Bartek 19.11) → `python tools/import/zrodla_lektury.py prywatne/zrodla/<slug>.json` (próba: wypisuje mapę rozdział →
   strona PLIKU; PDF bez tekstu odrzuci), obejrzeć obrazy w `prywatne/zrodla_tmp/`, potem `--wgraj`. Strona pliku ≠ numer z druku.
   Po ponownym wgraniu lektury przez `wgraj_archiwum.py` uruchomić jeszcze raz.
5. PDF + praca domowa: wzór `prywatne/przypnij_material.py` / `przypnij_porozumiewanie.py` (przed INSERT sprawdza,
   czy taki tytuł już jest — bez duplikatów). Zdjęcia z sali + tematy zajęć: wzór `prywatne/zajecia_tematy_zdjecia_1811.py`.
6. Sprawdzenie: SQL (wiersze są; rozmiar pliku w Storage = rozmiar źródła), `prywatne/sprawdz_lekture.py`;
   przy zmianie kodu — Playwright na demo (390 i 1280 px, 0 px przewijania w bok, brak błędów strony).

**Nie wolno:** treści grupy (imiona, zdjęcia, skany, PDF, transkrypcje) do repo — tylko `prywatne/` i Supabase;
klucza `service_role` w pliku ani czacie; zmian na żywo bez zgody prowadzącego (dla treści zgoda stała — tryb wyżej).

**Zmiana kodu → wydanie:** gałąź w `C:/CONSIS-redroad/terapia` (`git -C …`, nie w workspace RedRoad); wersja w
`frontend/package.json` + wpis w `.ai/CHANGELOG.md` + wersja w tym pliku; `npm run build`; PR i squash przez GitHub API
(brak `gh`); potem czekać na `…/terapia/version.json`. Aplikacja sama się przeładowuje po nowej wersji (PWA autoUpdate),
więc dwa wydania pod rząd potrafią „mignąć” użytkownikowi w trakcie klikania. Nie dodawać przewijania strony z kodu
(karuzela na telefonie; prowadzący 19.11: „zepsułeś przewijanie”).

**Baza zasypia:** darmowy Supabase pauzuje po ~7 dniach bez ruchu (objaw: „terapia nie wczytuje”). Codzienny ping:
`tools/alina_supabase_keepalive.py` w workspace RedRoad (schtask `RedRoad-Alina-Keepalive`, 09:17). Gdy mimo to
spauzowany — przywrócić projekt w panelu Supabase (konto organizacji grupy).

## Stan danych grupy

Treść (tematy, prace, członkowie) NIE w repo — opis w `prywatne/STAN_DANYCH.md` (lokalnie, w `.gitignore`)
albo zapytaniem SQL do bazy. Skrót: jedna seria zajęć, czat wyczyszczony 13.10 przed prezentacją dla grupy.

## Wejście numerem telefonu + kod grupy — 0.17.0 (WDROŻONE 03.12.2026 ~21:50, potem 0.17.1–0.17.2)

**Stan po wdrożeniu (03.12):** migracje 0017 i 0018 na żywo; 14 numerów na liście; 2 uczestniczki z kontami sprzed zmiany
przypięte do swoich numerów; numer testowy prowadzącego po teście wyczyszczony (konto usunięte jak „Zwolnij”, kopia wiersza
w `prywatne/_kosz_lokalny/`). **Zostaje:** prowadzący ustawia PIN w panelu; współprowadząca — po jej wejściu numerem
(jako zwykła osoba) prowadzący POTWIERDZA, że to ona, i dopiero wtedy przenieść `admins.email` na `tel48…@terapia.invalid`
i usunąć stare konto e-mail (kroki niżej, p. 4; od 0019 numer z adresem w `admins` nie wchodzi PIN-em — D049); limit logowań Auth
na IP przed wtorkiem — sprawdzić w panelu Supabase (nie sprawdzone). Lista kroków niżej = historia wdrożenia.

Opis: D044. Kod ma działać do **wtorku 08.12.2026 włącznie**. Wartość kodu ustawia prowadzący — NIGDY w repo, commitach, testach,
raportach ani logach (testy używają zmyślonego 12345 i numerów 48 10x… — kierunkowego 10 nie ma w PL).

**Kolejność wdrożenia** (gałąź od `main` 1b44e1a; niezależna od `szyfrowanie-bez-pin`, migracje 0016/0017 w dowolnej kolejności):
1. Adwersarz (logowanie + RLS = większa zmiana, RULES 19) — `supabase/migrations/0017_wejscie_telefon_kod.sql`, `AuthGate.tsx`,
   `KodGrupyAdmin.tsx`.
2. Sprawdzenie ustawień Auth na żywym projekcie (panel Supabase → Authentication; NIE z AI bez zgody):
   - Providers → Email: włączony; **„Allow new users to sign up” = ON**; **„Confirm email” = OFF** (mailer_autoconfirm, D025) —
     przy ON rejestracja numerem nie da sesji (front pokaże „napisz do prowadzącej”);
   - minimalna długość hasła ≤ 8 (front wymaga 8);
   - Rate limits → „sign-ups and sign-ins” per IP: we wtorek ~20 osób z jednej sieci w kilka minut — sprawdzić limit (domyślnie
     kilkadziesiąt / 5 min na IP) i w razie czego podnieść na ten dzień;
   - pgcrypto w schemacie `extensions` (`select extname, extnamespace::regnamespace from pg_extension where extname='pgcrypto'`).
   - wyzwalacz na `auth.users` (`terapia_telefon_staly`): czy migracja go założyła (`select tgname from pg_trigger where tgrelid =
     'auth.users'::regclass`) — jeśli NOTICE „brak prawa”, ochrona zostaje w public (D044 p. 2); po wdrożeniu sprawdzić, że
     zwykłe logowanie i zmiana hasła działają (wyzwalacz reaguje tylko na zmianę adresu e-mail).
3. Migracja 0017: najpierw próba w transakcji z `raise exception` (RULES 20), w niej też: `zwolnij_numer` na koncie testowym
   (DELETE z `auth.users` z funkcji — sprawdzić, że właściciel funkcji ma do tego prawo na żywym; pliki konta kasuje potem panel
   przez Storage API), potem na żywo.
4. Kod + numery: panel Admin → „Wejście numerem telefonu i kodem” (zalecane — kod idzie do bazy raz, jako skrót) albo SQL niżej.
   **Numery grupy** z `prywatne/whatsapp/lista_numerow_2026-12-02.json` (plik prywatny — tylko lokalnie, nigdy do repo/raportu):
   wpisać w panelu („Numery telefonów na liście”) albo SQL-em `insert into public.phone_invites (phone, label) values
   ('48XXXXXXXXX', '<imię robocze>'), … on conflict (phone) do nothing;` (48 + 9 cyfr).
   **Trzy osoby z kontami sprzed zmiany** (dopasowanie numer ↔ osoba po imieniu robi człowiek / okno z prowadzącym):
   - 2 uczestniczki (e-mail + hasło, Google) — panel: przy ich numerze „Przypisz do osoby…” → wybrać imię. Zostają przy swoim
     sposobie logowania; „numer + kod” na ich numer pokaże „To konto już jest — użyj tego samego sposobu”. SQL zapasowy
     (edytor SQL, jako postgres):
     ```sql
     begin;
     select set_config('terapia.telefon_sys', 'on', true);
     update public.phone_invites set used_by = '<UUID_OSOBY>', used_at = now() where phone = '48XXXXXXXXX' and used_by is null;
     update public.members set telefon = '48XXXXXXXXX' where id = '<UUID_OSOBY>' and telefon is null;
     commit;
     ```
     (`<UUID_OSOBY>`: `select m.id, m.name from public.members m order by m.name`.)
   - współprowadząca (admin 2. stopnia; stare konto e-mail nigdy nieużyte) — wchodzi jak wszyscy: numer + kod → własne hasło →
     imię → zasady. Uprawnienie admina przenieść na adres syntetyczny jej numeru (działa dopiero, gdy numer zużyje jej konto
     przez kod — D044 p. 11):
     ```sql
     update public.admins set email = 'tel48XXXXXXXXX@terapia.invalid' where email = '<stary e-mail>' and not can_wipe;
     ```
     Stare nieużywane konto e-mail usunąć w panelu Supabase (Authentication → Users → ten adres → Delete) — nie ma wpisu w grupie
     ani danych (sprawdzić: `select count(*) from public.members where id = '<UUID_STAREGO_KONTA>'` = 0). Jej rola zostaje
     „participant” (różni się tylko podpisem „prowadząca” w panelu); uprawnienia daje wpis w `admins`.
5. Merge (squash) → Pages → `…/terapia/grupa/version.json` = 0.17.0. Test na żywo numerem testowym prowadzącego (doda go w panelu),
   potem „Zwolnij” albo usunięcie z listy.

**SQL zapasowy** (edytor SQL Supabase; uwaga: historia edytora zapamiętuje treść zapytania — po użyciu usuń je z historii):
```sql
-- kod grupy ważny do wtorku 08.12.2026 włącznie; <KOD> = 5 cyfr, wpisz tylko tutaj
update public.kod_grupy
   set hash = extensions.crypt('<KOD>', extensions.gen_salt('bf', 8)), wazny_do = date '2026-12-08', aktywny = true,
       ustawiony_at = now(), ustawil = 'SQL', wylaczony_at = null, wylaczony_powod = null
 where id = 1;
-- numer na listę: 48 + 9 cyfr, podpis dla admina
insert into public.phone_invites (phone, label) values ('48XXXXXXXXX', '<imię robocze>') on conflict (phone) do nothing;
-- stan (bez skrótu)
select aktywny, wazny_do, wylaczony_powod from public.kod_grupy;
-- wyłączenie
update public.kod_grupy set aktywny = false, wylaczony_at = now(), wylaczony_powod = 'wyłączony SQL-em' where id = 1;
```

**Scalanie z `szyfrowanie-bez-pin` (0.16.0, D042/D043)** — spodziewane konflikty: `frontend/package.json` (wersja; skrypt `test`
identyczny), `supabase/tests/package.json` (dodany w obu — weź wersję z `run_all.mjs`, uruchamia wszystkie `NNNN_pglite.mjs`),
`AuthGate.tsx` (`signOut` i `onAuthStateChange` — zachować oba: `vaultSignOut()` + `kodDoWyslania = null` / `setCodeMsg`),
`.ai/*.md` (dopisać oba wpisy). Wersje: jeśli szyfrowanie wyjdzie PO tej gałęzi — podbić je na 0.18.0 (wersja nie może się cofać).

**Podgląd demo:** `…/terapia/?podglad=wejscie` (zmyślony kod 12345 wpisywany w pole hasła razem z dowolnym numerem; konta tylko
w pamięci karty, „Zacznij od nowa”; nic się nie zapisuje). Test:
`python frontend/tests/flow_wejscie.py --url http://127.0.0.1:<port>/ --out <katalog>` na `frontend/dist` (base `./`).
Testy bazy: `cd supabase/tests && npm install && npm test`.

**Adwersarz 02.12 (F1–F6) — poprawione w tej gałęzi**, scenariusze S1–S4 na stałe w `supabase/tests/0017_pglite.mjs`.

**Adwersarz runda 2:** ADW-3, ADW-5, ADW-6 poprawione; ADW-1, ADW-2, ADW-4 — ryzyka zaakceptowane przez prowadzącego 02.12 19:48
(D044 p. 10; 12 osób, kod do 08.12). Wersja z funkcją Edge (konto dopiero po sprawdzeniu numeru i kodu) — odłożona.

**Po wtorku (od 09.12):** kod sam przestaje działać (data „ważny do”) — nikt nowy nie wejdzie numerem, wpuszczeni logują się
numerem i hasłem jak dotąd. Gdy prowadzący zdecyduje „koniec”: panel → „Wyłącz kod” (albo nie ustawiać nowego). Zaległe pliki
po „Zwolnij” — panel pokazuje „Zaległe sprzątanie plików” → „Posprzątaj”.

**Otwarte po wdrożeniu:** (a) Google bez zaproszenia nie wchodzi kodem (D044 p. 4) — gdyby prowadzący chciał inaczej, to jedna gałąź
w `dolacz_kodem`; (b) rejestracja na zajęty numer mówi „konto istnieje” (D044, znane ryzyko); (c) po terminie kodu osoby z listy
wpuszcza admin ręcznie („Czekają na wpuszczenie”).

## Jak zaprosić osoby (najczęstsza prośba)

Prowadzący podaje listę „e-mail + imię” → wpis do `public.invites` (panel Admin → „Dodaj osobę” albo SQL przez
Management API). Osoba loguje się **Google** na ten adres → wchodzi od razu z tym imieniem. Bez Gmaila → numer telefonu na liście (panel Admin → „Numery telefonów na liście”) + kod grupy (D044) — wchodzi sam;
albo „Załóż konto e-mailem” (Logowanie dla orłów) → czeka, admin wpuszcza w panelu Admin.
Uwagi (adwersarz 13.10): adres w zaproszeniu musi być DOKŁADNIE taki jak w Google (kropki w Gmailu: `jan.kowalski` ≠ `jankowalski`
→ osoba trafi do kolejki, nie wejdzie sama). Osoby czekającej z hasłem na zaproszony adres nie wpuszczać bez potwierdzenia
poza aplikacją. Kontrola przed rozesłaniem: `b474_migracja.py stan` w oknie AI (admin bez konta = 0, wpuszczeni
zaproszeniem z hasłem = 0, konta z hasłem na zaproszony adres = 0).

## Narzędzia okna (poza repo)

- SQL na bazie: Management API `POST /v1/projects/saxrwnubdylaicnliwyc/database/query` z tokenem osobistym Supabase
  (`sbp_…`, tymczasowy od prowadzącego — od razu do sejfu `rrv`, nigdy w pliku/repo/argv; po robocie prowadzący go wyłącza).
- Próba bez skutków: `begin; … raise exception 'WYNIK: %'` (rollback, wynik w treści błędu).
- Pliki: bucket `group-files`, ścieżki admina `admin/…`; klucz serwisowy pobierany na chwilę z API (`api-keys?reveal=true`).
- Skrypty okna w `prywatne/` (gitignored, na whiteliście sejfu dla `TERAPIA_SUPABASE_TOKEN`; uruchamiać
  `env -u TERAPIA_SUPABASE_TOKEN python prywatne/<skrypt>.py`): `sql_admin.py "<sql>"`, `auth_admin.py`,
  `przypnij_material.py`, `wgraj_ostatnie_zajecia.py`. Testy uprawnień jako użytkownik: `set local role authenticated`
  + `request.jwt.claims`, rollback; id z `auth.users` liczyć wcześniej jako postgres (rola authenticated go nie czyta).
- `messages_guard` blokuje UPDATE wiadomości (DELETE dla właściciela/admina działa).
- Każda zmiana na żywo dopiero po adwersarzu (wyjątek: prowadzący mówi wprost „wrzucaj”).

## Otwarte

0. **Przed wt. 08.12:** prowadzący ustawia PIN w panelu Admin (Kod grupy) i wysyła wiadomość na WhatsApp (treść dało okno AI 04.12:
   link, „Załóż konto” → „Dla orłów”, numer + PIN, potem numer + hasło; lektor w Archiwum; kontekst w Mediach).
   Sprawdzić limity Supabase Auth (rejestracje naraz). Janka: po wejściu telefonem prowadzący potwierdza → `admins.email` na adres tel.
   `frontend/tests/flow_wejscie.py` nieaktualny względem układu D048. Miniatury PDF (1. strona) — do zrobienia.

1. Karta 00b345f1 — audyt bezpieczeństwa TERAPII i Dzienniczka (wspólny origin `consis-redroad.github.io`,
   SSO, RLS/Storage/RPC, CSP). Raport → `_audit_drift/plany` w workspace RedRoad.
2. `is_admin()` ufa e-mailowi z tokenu — bezpieczne, dopóki konto admina istnieje (rejestracja na zajęty e-mail
   jest odrzucana); docelowo admin tylko przy sesji Google (jak D033).
3. Małe przyciski „Usuń z grupy” w panelu Admin (< 44 px) — do poprawy.
4. Edytor prac domowych nie ustawia ani nie czyści załączników (PDF / czytnik) — dziś tylko SQL (D038).
5. Przycisk PDF zawsze „Oryginał (PDF)”; podpisany link wygasa po 1 h (odświeżenie strony go odnawia).
6. Kolumna `archive_items.sort` jest pomijana — Archiwum układa się datą (od najnowszej).
7. Do decyzji prowadzącego: krótka uwaga przy głosach „(online)” w lektorze (tekst idzie do Google/Microsoft).
8. Zapas: FAZA 1 `group.yml` / konfigurator dla innych grup (`docs/PLAN-SKLADANIA.md`) — odłożone.
