# Changelog

## 2026-10-07 — Szkielet
- utworzono szkielet platformy, roadmapę, dokumentację AI, bezpieczeństwa, model danych i moduły.

## 2026-10-07 — Window Manager
- dodano niezależny moduł `modules/window-manager`
- design oparto na komponentach paneli i modali z `CONSIS-redroad/Luna2`
- dodano drag, resize, z-index, minimize, maximize, close
- dodano persystencję układu w localStorage
- dodano fallback mobile full-screen
- nie powiązano modułu z żadnym modułem domenowym TERAPIA

## 2026-10-08 — Plan i decyzje
- `docs/PLAN-SKLADANIA.md` (fazy 1–4), decyzje D005–D007 (Supabase + Atomic CRM, akceptacja admina, pliki/wideo).
- 2026-10-08: D005 poprawione — baza kodu Luna2 zamiast Atomic CRM.

## 2026-10-08 — Faza 0: demo
- `frontend/` = Luna2 przerobiona na panel grupy: Mój profil (pseudonim, awatar ikonka/zdjęcie, przełączniki „pokaż grupie”), Spotkania, Ogłoszenia, Rozmowa grupy, Materiały, Uczestnicy i akceptacja (podgląd prowadzącej).
- Dane fikcyjne za warstwą `services/groupData.ts`; usunięte Firebase/three/pogoda/księżyc.
- GitHub Pages przez Actions. Testy: tsc 0, build 0, headless (desktop + 390 px) bez błędów konsoli; poprawiony błąd dat przy zmianie czasu.
- 2026-10-08: tryb jasny i ciemny (zmienne motywu w `index.css`, przełącznik: jak w urządzeniu → jasny → ciemny).
- 2026-10-08: tryb admina (tylko admin widzi panel: wpuść / odrzuć / dodaj osobę / usuń / przywróć), w demo przełącznik „Uczestnik / Admin”.
- 2026-10-08: kalendarz zajęć — cykl (demo: 24 wtorki), kropki w dniach zajęć, klik = temat, miejsce, link i materiały TYCH zajęć; każdy materiał przypięty do zajęć (`meetingId`).
- 2026-10-08: telefon / tablet / komputer — układ 2 kolumny od 1024 px, przycisk „Zainstaluj” (PWA) z instrukcją dla iOS, Androida i komputera.
- 2026-10-08: tapety z folderu `src/themes/` (wiśnia na śniegu z opadającymi płatkami, deszcz, świt) z ruchem jak w Luna (paralaksa + obracanie przeciąganiem); ustawienia użytkownika w oknie z zakładkami jak w Luna (Profil, Wygląd, Panele, Dane), otwierane awatarem w nagłówku.
- 2026-10-08: Media — biblioteka: szukanie (tytuł/autor/temat zajęć), kategorie (do zajęć, książki, poradniki, podcasty, filmy, inne), data dodania (7/30 dni, od daty), powiązanie z zajęciami albo luźne, sortowanie; klik w zajęcia przenosi do kalendarza.
- 2026-10-08: telefon jak aplikacja — strona zawsze w szerokości ekranu (kalendarz rozpychał do 427 px), bez przybliżania przy wpisywaniu (16 px w polach), bez przybliżania podwójnym stuknięciem, miejsce na notch i pasek gestów; zmierzone 320/360/390/430 px: szerokość strony = szerokość ekranu.
- 2026-10-08: start jak w Luna (pierwszy ekran = sama tapeta z nazwą grupy, panele po przewinięciu), kalendarz = sedno, Media zwijane (klik w tytuł), telefon/tablet: karuzela ekranów przesuwanych palcem (Kalendarz, Media, Ogłoszenia, Rozmowa, Admin) z zakładkami, przycisk „Mój dzienniczek” (consis-redroad.github.io/dzienniczek) w nagłówku i na starcie.
- 2026-10-08: telefon — projekt informacji: skala +12,5 % (tekst 18 px, etykiety ≥ 13,5 px, zero stałych px), cele dotyku ≥ 44 px, dolny pasek ekranów (pojawia się przy treści), w Kalendarzu najpierw karta zajęć, w Mediach kategorie w jednym rzędzie + „Filtry”, duże tytuły ekranów, większe ikony nagłówka.
- 2026-10-08: wersja 0.9.0 — wymuszona aktualizacja (version.json + UpdateGuard: przy otwarciu/powrocie strona sama przeładowuje się na nową budowę, bez przycisków; test: stara budowa 13:23 → sama na 13:36).
- 2026-10-08: karta zajęć bez „Dołącz online”: Praca domowa → Streszczenie dla nieobecnych + „Więcej” (rozwinięcie, zdjęcia tablicy; admin: Edytuj, Dodaj zdjęcie z aparatu) → Materiały. Nowy ekran „Prace” (wg terminu, „za tydzień / za 3 tygodnie”, odhaczanie prywatne). Pasek: Kalendarz · Prace · Media · Tablica · Czat.
- 2026-10-08: czat jak WhatsApp (odpowiedzi z cytatem, reakcje, emotki, załączniki 20 MB/plik i 40 MB/osobę, autor/admin usuwa plik, admin usuwa wiadomość niezgodną z zasadami — zostaje ślad), ogłoszenia jako przypięte w czacie; zakładka Zasady (zasady grupy, regulamin, numery kryzysowe); ekran powitalny: imię obowiązkowe + zgoda (wersjonowana); admin widzi limity plików osób i grupy.
- 2026-10-08: dokumenty: README (opis repo), docs/PLAN-SKLADANIA.md (plan rozwoju faz 0–4), docs/ARCHITECTURE.md, docs/KONFIGURACJA.md + config/group.example.yml, decyzje D018–D021.
- 2026-10-08: konfiguracja wyglądu w `frontend/src/config/ui.config.ts` (emotki w 5 kategoriach, reakcje, kolory i emotki awatarów, ikony/nazwy ekranów, kategorie mediów); Ustawienia → Powiadomienia (zgoda, 5 rodzajów, wibracja, dźwięk, wyciszenie 1 h/8 h/do jutra, godziny ciszy, powiadomienie testowe); dokumenty: STRUKTURA, WYGLAD, CONTRIBUTING, INSTRUKCJA-ADMINA; test telefonu `frontend/tests/mobile_check.py`; opis i tematy repo na GitHubie.

## 2026-10-08 — Faza 2: Supabase grupy (prawdziwe dane)
- `supabase/migrations/0001_init.sql`: 15 tabel z RLS (członkostwo + status, zaproszenia, admini z e-maili, zajęcia + zdjęcia z sali, prace domowe + „zrobione” prywatne, materiały, ogłoszenia, wiadomości + reakcje + załączniki, zgody z wersją zasad), funkcje `group_members`, `delete_message`, `delete_attachment`, `storage_usage`; bucket `group-files` 20 MB/plik + limit 40 MB/osobę w bazie; Realtime czatu. Wgrane do projektu grupy, kontrola doradcy bezpieczeństwa Supabase.
- `services/supabaseSource.ts` — druga implementacja `GroupDataSource` (ekrany bez zmian), `components/AuthGate.tsx` — logowanie linkiem e-mail (Google po włączeniu), imię + zgoda, ekran „czekasz na akceptację” (sam się otwiera po wpuszczeniu).
- Wydanie: demo bez zmian pod `/terapia/`, wersja z bazą pod `/terapia/grupa/` (decyzje D022–D024).

- 2026-10-08 23:1x: logowanie bez maili (D025): „Zaloguj przez Google” + e-mail i hasło (Zaloguj / Załóż konto), link e-mail tylko jako zapas prowadzącej. Admin grupy = waczynski@gmail.com.
- 2026-10-08 23:5x: znaczek ADMIN, „Usuń całą grupę” z potwierdzeniem nazwą (zamiast „usuń konto”), tapeta na ekranach wejścia (D026); harmonogram admina — seria, odwołanie, przeniesienie, dołożenie (D027); imię zatwierdza admin + unikalne imiona (D028); zakładka Archiwum z lekturami, MP3 i plikami starej TERAPII (D029); CSP: wysyłanie plików (`blob:`), miniatury YouTube.
- 2026-10-09 00:2x: przycisk „Wyloguj” w nagłówku (wersja grupy); admin dodaje, edytuje i usuwa prace domowe (zadane na zajęciach X, termin: następne / za 2 / za 3 tygodnie albo dowolne zajęcia); nagłówek na telefonie u admina: sama tarcza ADMIN zamiast napisu, mieści się 320–430 px.
- 2026-10-12: wersja 0.10.0 — „Moje notatki” w karcie zajęć (mój tytuł obok oficjalnego tematu + notatka, zapis automatyczny, „widzisz tylko Ty”), rozwijany „Program cyklu” pod kalendarzem (21 tematów, admin edytuje/zmienia kolejność/dodaje), admin wybiera temat zajęć z programu (D032); migracja `0009_notatki_program.sql` z 10 kolumnami zapasowymi (`docs/ZAPAS_KOLUMN.md`).
- 2026-10-12: wersja 0.10.1 — poprawki po adwersarzu: autozapis notatki w kolejce (dopisane w trakcie zapisu nie ginie; zapis przy zmianie zajęć, `pagehide`, ukryciu karty), autozapis nigdy nie kasuje (przycisk „Usuń moją notatkę” z potwierdzeniem), błąd odczytu notatek blokuje edycję, RODO: usunięcie uczestnika kasuje jego notatki (wyzwalacz w 0009), seed programu tylko przy utworzeniu, przyciski „zajęcia dd.mm” ≥ 44 px, odmiana „1 temat / 2 tematy / 5 tematów”, błąd zapisu programu zostawia edycję otwartą (D032).
- 2026-10-12: wersja 0.10.2–0.10.3 — edycja prac domowych w karcie zajęć (Edytuj/Usuń, „Dodaj pracę zadaną na tych zajęciach”, na ostatnich zajęciach cyklu komunikat zamiast martwego edytora; błąd zapisu zostawia tekst w edytorze), większe przyciski w „Pracach”; czat: miniatury zdjęć (JPEG 640 px obok oryginału `<ścieżka>.min.jpg`, lista ładuje miniaturę, pełne zdjęcie po stuknięciu; usuwanie kasuje oba pliki). PR #8.
- 2026-10-12 (dane, nie kod): porządek terminów (dopisane brakujące, usunięte duplikaty), import notatek i materiałów prowadzącego, czat wyczyszczony przed prezentacją dla grupy (13.10). Szczegóły tylko w `prywatne/`.
- 2026-10-13: migracja `0010_zaproszenie_tylko_google.sql` (D033, karta b474d22d) — zaproszenie wpuszcza bez kolejki tylko przy logowaniu Google; konto z hasłem na zaproszony e-mail czeka na admina. Test: hasło+zaproszenie = pending, Google+zaproszenie = approved (przed poprawką hasło+zaproszenie = approved).
- 2026-10-13: wersja 0.10.4 — „jak w WhatsApp” (D035): pasek „Grupa · N osób” nad czatem, lista członków i karta osoby po stuknięciu w ikonkę/imię (tylko to, co osoba pokazała); zdjęcie profilowe naprawdę działa (miniatura 160 px w bazie, migracja `0011_profilowe_miniatura.sql`: tylko prawdziwa miniatura JPEG ≤ 256 px, kasowanie zdjęcia przy usunięciu osoby); przełącznik „Zdjęcie” tylko gdy jest zdjęcie, napis „tylko Ty i prowadząca”, większe cele dotyku w profilu i czacie; zapis profilu kolejką tylko zmienionych pól z limitem 15 s; lista członków nie jest pobierana przy każdej wiadomości. Adwersarz: 3 rundy, próby migracji w transakcji (miniatura przechodzi; SVG, link, śmieci, bomba 12000 px odrzucone).
- 2026-11-07: wersja 0.11.0 — czytnik lektur w Archiwum (gazeta/czytanie, postęp, szukaj, rozdziały, lektor Web Speech) (D036), PR #11; lektura „Oblicza przemocy” wgrana do grupy (dane tylko w Supabase).
- 2026-11-08: 0.11.1–0.11.2 — Archiwum od najnowszej daty, okładka jako podgląd, panel lektora nie zasłania tekstu.
- 2026-11-08: 0.12.0 — zmiana hasła w Profilu, przycisk „Usuń całą grupę” tylko u właściciela; migracja 0012 (dwa stopnie admina) (D037).
- 2026-11-08: 0.13.0 — załączniki pracy domowej: „Czytaj z lektorem” + „Oryginał (PDF)”, mniejsze marginesy kart prac; migracja 0013 (D038).
- 2026-11-08: 0.13.1 — granice admina 2. stopnia (migracja 0014, testy w transakcji 15/15), dolny pasek od ekranu startowego (D039), poprawki adwersarza (szukaj w czytniku nie zamyka się przy przewijaniu, błędy hasła po polsku, 0012 bezpieczna przy ponownym uruchomieniu). PR #16.
- 2026-11-08: 0.13.2 — napisy przy przyciskach czytnika tylko na komputerze z myszą (telefon w trybie szerokim się nie mieścił). PR #17.
- 2026-11-19: 0.14.2 — zdjęcia z sali (tablice) jako miniatury na wierzchu „Materiałów do tych zajęć” zamiast pod „Więcej” — przypominają, co było danego dnia (Bartek 19.11).
- 2026-11-19: 0.14.3 — Kalendarz zajęć: na telefonie najpierw siatka kalendarza, karta zajęć (praca domowa, materiały) pod nią; stuknięcie w dzień przewija do karty (Bartek 19.11).
- 2026-11-19: 0.14.4 — cofnięte samoczynne przewijanie do karty po stuknięciu w dzień (Bartek: „zepsułeś przewijanie”); kalendarz zostaje nad kartą, strona nie rusza się sama.
- 2026-11-18: 0.14.1 — lektor czyta tytuły rozdziałów (zapowiedź „Rozdział: …”, wolniej, pauza ok. 0,7 s przed i 1,1 s po) i wyróżnienia; tekst z textContent zamiast innerText — CSS uppercase dawał głosom WERSALIKI, które czytały je jak skróty albo pomijały (Bartek 18.11).
- 2026-11-08: 0.14.0 — miejsce czytania zapisuje się na koncie (telefon ⟷ komputer), migracja 0015 (D040); testy uprawnień w transakcji: cudzego miejsca nie widać ani nie zmienia, kaskada działa.
- 2026-11-19: 0.15.0 — czytnik: przycisk „Źródło” — skan oryginału (PDF/zdjęcie tablicy) na stronie PLIKU, gdzie jest czytany fragment (nie numer z druku: „s. 6” ≠ 6. strona PDF-a), ‹ › po stronach, stuknięcie = powiększenie, „Cały PDF” (#page=N). Dane: `body.zrodla` + `section.zrodlo {z, s}`, narzędzie `tools/import/zrodla_lektury.py` (render stron, obrót skanów bokiem, tryb auto po transkrypcji). Wgrane dla: Oblicza przemocy, Porozumiewanie się, Asertywność (Bartek 19.11).
- 2026-12-02: narzędzie `tools/import/whatsapp_import.py` (D045) — eksport WhatsApp grupy → paczka w `prywatne/whatsapp/paczka/` (zdjęcia do zajęć, linki do Mediów, PDF-y jako praca domowa/materiał z OCR9, filmy pominięte, rozmowy tylko liczone), rejestr idempotencji, tryb suchy domyślny, wgrywanie tylko z `--zgoda-prowadzacego`. Testy `tools/import/tests/test_whatsapp_import.py` (syntetyczny eksport, 24 testy). Bez zmian w bazie i froncie. Opis: `supabase/import/README.md § WhatsApp`.
- 2026-12-02: import WhatsApp — `juz_w_aplikacji` w konfiguracji (PDF wgrany innym torem nie wchodzi drugi raz, także jako praca domowa) i reguła: przed utworzeniem pracy domowej sprawdź prace tych zajęć po tytule / `material_id` / `archive_item_id`. Testy: 26.
- 2026-12-02: import WhatsApp — zdjęcia po dacie (dzień albo najbliższe poprzednie zajęcia), wersja w czytniku dla nowych PDF-ów, plan podmiany materiałów bez OCR9 (`ocr9_zrodla.py --zdalnie`, `TERAPIA_PRYWATNE`). Testy: 32.
