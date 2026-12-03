# Bezpieczeństwo
- autoryzacja po stronie serwera
- izolacja danych między grupami
- prywatność dzienniczka
- walidacja plików
- ochrona XSS/CSRF/SSRF
- audyt działań
- backup i test odtworzenia
HTML Reader wymaga backendowego fetchera z ochroną SSRF i sanitizacją.
Sekrety wyłącznie przez środowisko/secret manager.

## Przeglądy adwersarza (dziennik)

Zasada (RULES 23): każda zmiana logowania, RLS, funkcji SECURITY DEFINER albo pól wpisywanych przez uczestników → adwersarz
OFFLINE (pglite w `supabase/tests/`, zero wywołań żywego projektu) → poprawki → stały test `NNNN_pglite.mjs`.

### 03.12.2026 — wejście numerem + PIN (0017), imię przed wpuszczeniem (0018) → poprawki 0019, 0.17.3

| # | Waga | Luka | Stan |
|---|---|---|---|
| F1 | krytyczna (warunkowo) | Uczestnik znający PIN i numer współprowadzącej zakłada konto na jej numer PIERWSZY → `dolacz_kodem` zużywa numer → adres `tel…@terapia.invalid` z `admins` daje mu `is_admin()`. Na żywo 03.12 nie do użycia (żaden admin nie ma adresu telefonicznego), otworzyłoby się przy przenoszeniu admina współprowadzącej. | **Poprawione 0019**: numer, którego adres syntetyczny jest w `admins`, nie wchodzi PIN-em. Admin telefoniczny: osoba wchodzi jako zwykła, prowadzący POTWIERDZA, że to ona, dopiero potem wpis w `admins`. |
| F2 | wysoka (warunkowo) | Osoba zablokowana z kontem Google/e-mail sprzed 0017, której numer jest na liście, ale nieprzypięty, wraca nowym kontem numer + PIN. Na żywo 03.12: jedyna usunięta osoba nie ma numeru na liście. | **Proces + panel 0.17.3**: blokując osobę bez przypiętego numeru, zablokuj też jej numer (nowy przycisk „Zablokuj” przy numerze). Bez zmian w bazie. |
| F3 | niska | Osoba pending (0018) ustawiała sobie `pending_name` (np. „Prowadząca”) — admin zatwierdzał jednym kliknięciem. | **Poprawione 0019** |
| F4 | średnia | 0018: osoba pending zmieniała imię tuż przed ręcznym „Wpuść” (admin widział inne). | **Poprawione 0019**: zmiana od razu tylko dla konta, które zużyło numer z listy (ścieżka „Dla orłów” po `imie_zajete`); konta e-mail znów tylko proponują. |
| F5 | średnia | Druga „Ala” przez znak niewidoczny (U+200B) albo cyrylickie „а” — unikalność imion tego nie widzi; imię z samego niewidocznego znaku. | **Poprawione 0019** (baza) + front: imię tylko litery łacińskie/polskie/europejskie, spacja, kropka, apostrof, myślnik. |
| 6 | proces | 0018 bez testu. | `supabase/tests/0019_pglite.mjs` — 14 kontroli; bez 0019 pada 11 (sprawdzone mutacją). |
| 7 | niska, niezmierzona | PIN wpisywany w polu hasła głównego formularza mógł trafić do menedżera haseł. | **Poprawione 0.17.3**: główny formularz nie przyjmuje PIN-u (czyści pole, kieruje do „Dla orłów”, pole `one-time-code`). |
| 8 | kosmetyka | Komunikat „zmiana imienia czeka na zatwierdzenie” u osoby niewpuszczonej. | **Poprawione 0.17.3** |

Sprawdzone i trzyma: status/rola/`decided_by`/telefon nie do zmiany przez uczestnika; numer spoza listy i zły PIN = ta sama
odpowiedź (brak wyroczni listy); anon nie woła RPC; skrót PIN-u i próby nieczytelne przez API; funkcje SECURITY DEFINER
z `search_path=''`; podszycie Google pod numer blokuje wyzwalacz na `auth.users`; pending czyta tylko swój wiersz; imiona
idą do Reacta jako tekst (brak `innerHTML`); PIN tylko w pamięci strony, czyszczony przy wylogowaniu.
Ryzyka zaakceptowane przez prowadzącego 02.12 (D044 p. 10): ADW-1, ADW-2, ADW-4 — w tym zajęcie numeru innej osoby
z grupy przez kogoś, kto zna jej numer i PIN (wykrywalne: właścicielka numeru dostaje „To konto już jest” → „Zwolnij”).
