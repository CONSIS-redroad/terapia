# Import treści grupy do Supabase

Treści grupy (lektury, nagrania, PDF-y z zajęć) **nie trafiają do tego repozytorium** — repo jest publiczne,
a materiały są cudze (prawa autorskie) i prywatne. Paczka importu powstaje lokalnie w folderze
**`prywatne/`**, który jest wykluczony z gita (`.gitignore`).

## Jak złożyć paczkę

```
python tools/import/stary_projekt.py --zrodlo "<folder starego projektu>" --zajecia "domowa luty=2026-02-17"
```

Wynik: `prywatne/supabase-import/`

```
manifest.json                      co importować (wiersze materials + treść lektur + mapa plików)
files/admin/lektury/<slug>/…       pliki lektur → bucket group-files, klucz = ścieżka od files/
files/admin/zajecia/<data>/…       PDF-y z zajęć
```

## manifest.json

| Pole | Co to |
|---|---|
| `lektury[].material` | kolumny `public.materials` (`title, kind, category, author, note, added_at`) + `meeting_date` do dopasowania `meeting_id` |
| `lektury[].tresc` | treść do czytania w aplikacji: `lead`, `sections[{title, paragraphs, bullets, after, quotes}]` |
| `lektury[].linki` | `[{url, title, comment}]` — YouTube dostaje miniaturę |
| `lektury[].obraz_glowny`, `galeria`, `nagranie`, `pliki` | pliki: `{path, zrodlo, bajty, sha256, za_duzy}` |
| `materialy_zajec[]` | PDF-y zajęć: `material` + `plik` |
| `suma_bajtow`, `plikow`, `za_duze` | kontrola przed wgraniem (limit 20 MB/plik, 1 GB projekt) |

## Zmiany schematu potrzebne przed importem (ETAP I)

1. `materials.kind` += `'lektura'`; nowa kolumna `body jsonb` (treść `tresc` + `linki`), `cover_path`, `audio_path`, `gallery text[]`.
2. **Nagranie lektora w Storage** (wyjątek od D007 „audio tylko linkiem”): krótkie MP3 lektury (do 20 MB) wgrywa admin.
3. EPUB/DOCX: dziś schemat zna tylko `pdf` — dodać rodzaj `file` (pobieranie) albo trzymać jako `pdf`.

## Wgranie (po zmianach schematu)

Pliki: Storage API kontem admina (zalogowany) — ścieżki `admin/…` liczą się do puli grupy, nie do 40 MB uczestnika.
Wiersze: `insert into materials …` z manifestu. Skrypt wgrywający dopisze faza 2 / ETAP I.

## Czytnik (0.11) — format treści `archive_items.body`

Czytnik w Archiwum (`frontend/src/components/ReaderView.tsx`) czyta `body` w tym kształcie (wszystko poza `sections` opcjonalne):

```json
{ "source": "Remedium · grudzień 1993", "epigraph": "„motto”", "agenda": ["w artykule…"], "endnote": ["skąd tekst"],
  "sections": [ { "title": "Gorąca przemoc", "page": "5",
                  "blocks": [ {"t":"p","text":"…"}, {"t":"quote","text":"…"}, {"t":"callout","text":"zdanie wyróżnione"},
                              {"t":"ul","items":["…"]}, {"t":"img","path":"admin/lektury/<slug>/obraz.jpg","caption":"podpis, autor, licencja"} ] } ] }
```

- `blocks` = kolejność jak w oryginale. Sekcja **bez** `blocks` działa jak dotąd (`paragraphs` → `bullets` → `quotes` → `after`) — zmiana jest wstecznie zgodna.
- `page` = numer strony oryginału; w układzie „Gazeta” nowa strona = nowy arkusz. `img` przyjmuje **tylko** `path` z magazynu grupy
  (podpisywany jak galeria) — adresów zewnętrznych celowo nie ma (obcy serwer widziałby IP uczestników).
- Nowe pole = opcjonalne; zmiana znaczenia istniejącego pola = migracja danych w bazie i wpis tutaj w tym samym PR.

**Z HTML do paczki:** `python tools/import/html_do_lektury.py --html <plik> --slug <slug> --wyjscie prywatne/import-<slug> [--okladka obraz.jpg --okladka-podpis "…"]`
(wynik tylko w `prywatne/`), potem `python tools/import/wgraj_archiwum.py --paczka prywatne/import-<slug>` (wgrywa też obrazy z bloków `img`).

**Na urządzeniu (localStorage, try/catch):** `rr_czytnik_v1` — miejsce czytania `{ <id wpisu>: {p: 0…1, at} }` (max 100, zapis tylko po przewinięciu);
`rr_czytnik_uklad_v1` — `gazeta` | `czytanie`; `rr_czytnik_rozmiar_v1` — `0…4`; `rr_czytnik_lektor_v1` — `{voice, rate ∈ 0.8/1/1.2/1.4}`.
Lektor = Web Speech API przeglądarki (głosy systemu; głosy oznaczone „online” przetwarza ich dostawca).

## WhatsApp — eksport grupy → aplikacja (`tools/import/whatsapp_import.py`, D045)

Narzędzie wielokrotnego użytku: przy kolejnym eksporcie rozpoznaje, co już jest, i dokłada TYLKO nowe. Eksport (ZIP z „Eksportuj czat”
z multimediami) kładzie się do `prywatne/whatsapp/zip/`. Wszystko lokalnie na MSI (wyjątek: OCR9 PDF-ów na komputerze Tomka, niżej); na ekran idą wyłącznie liczby.

```
python tools/import/whatsapp_import.py                       # suchy bieg (domyślny): paczka + raport, bez sieci
python tools/import/whatsapp_import.py --od 2026-09-01       # szerszy zakres (domyślnie ostatnie 2 miesiące)
python tools/import/whatsapp_import.py --ocr9 brak           # bez uruchamiania OCR9 (tylko gotowe wersje z ocr9/)
python tools/import/whatsapp_import.py --wgraj --zgoda-prowadzacego   # wgranie — TYLKO na słowo prowadzącego
```

**Co gdzie trafia** (nie kopia czatu 1:1 — priorytety prowadzącego 02.12):

| Z czatu | Do aplikacji | Reguła |
|---|---|---|
| zdjęcie | `meeting_photos` zajęć, ścieżka `admin/zajecia/<data>/wa-<sha>.jpg` | zajęcia z dnia wysłania, a gdy tego dnia ich nie było — najbliższe POPRZEDNIE (prowadzący 19:48: „po datach wiadomo”); odwołane z `konfig.zajecia.odwolane`; przy wgrywaniu daty z bazy |
| link | `materials` z `url` (YouTube/Vimeo → `video`/`film`, podcasty → `audio`/`podcast`, reszta → `link`/`inne`) | duplikat = ten sam znormalizowany adres; zaproszenia WhatsApp, Dysk, spotkania online — pomijane |
| PDF od prowadzącej | `materials` (PDF) + `homework` (`material_id`, 0013): rozdanie = zajęcia z dnia / poprzednie, termin = następne | prowadząca = klucz (skrót) w `prywatne/whatsapp/konfig.json`, wykryta jako nadawca z największą liczbą PDF-ów |
| inny PDF | `materials` (PDF, `admin/materials/wa-<sha>.pdf`) | |
| nowy PDF z tekstem | + lektura czytnika `archive_items` (slug `wa-…`), praca domowa wskazuje `material_id` i `archive_item_id` | sekcje z nagłówków (rozmiar ≥ 1,25 × tekst główny), bez numerów stron, stopek, adresów, WERSALIKÓW; raport `lektury_mp3` = znaki (nagranie MP3 robi prowadzący w ElevenLabs) |
| PDF już w aplikacji bez OCR9 | plan podmiany `podmiany_ocr9` → `ocr9_zrodla.py <ścieżka> --podmien --zdalnie` | w aplikacji ZAWSZE wersja po OCR9; nieznana ścieżka szukana przy wgrywaniu po md5 |
| film mp4 | nic (świadomie pominięty, prowadzący 02.12) | zapamiętany w rejestrze |
| rozmowa tekstowa | nic (tylko liczona) | propozycja w D045 |

**„Już mamy”** (PDF): md5 (+ rozmiar) → rozmiar + liczba stron → treść (5-gramy słów, ≥ 50 %) → nazwa — wobec lokalnych kopii
tego, co jest w Storage: oryginały sprzed OCR9 (`prywatne/zrodla_ocr9/`), paczki importu, `prywatne/zrodla/*.json`, opcjonalnie
`prywatne/whatsapp/znane_storage.json` (`[{name, size, md5}]`). Zdjęcia: md5 albo 256-bitowy dHash (≤ 12 bitów różnicy, ta sama proporcja).
Duplikat PDF-u od prowadzącej nadal daje pracę domową — wskazuje ISTNIEJĄCY materiał (`material.path`).

**Już w aplikacji innym torem** (np. lektura z lektorem + praca domowa wgrane ręcznie): wpis w `prywatne/whatsapp/konfig.json` →
`juz_w_aplikacji: [{md5 (oryginału z czatu), storage, praca_domowa: true}]` — taki PDF nie idzie ani jako materiał, ani do OCR9,
a z `praca_domowa: true` także bez pracy (raport `juz_w_aplikacji`). Przy wgrywaniu, przed utworzeniem `homework`, importer sprawdza
prace TYCH zajęć (`given_meeting`) po tytule (bez przedrostka), `material_id` i `archive_item_id` (lektura z `admin/archiwum/lektury/<slug>/`).

**OCR9:** każdy nowy PDF przechodzi przez OCR9 — domyślnie na komputerze Tomka (`--ocr9 zdalnie`, kanon prowadzącego 02.12): kopia pod
neutralną nazwą `wa-<sha>.pdf` do `Z:/OCR9/_tmp_terapia/`, `cli_mill.py --remote`, wynik `prywatne/whatsapp/ocr9/<stem>_ocr9_tomek.pdf`,
folder na Z: od razu do kosza `rr-trash` (kosz lokalny `prywatne/_kosz_lokalny`). `--ocr9 lokalnie` = MSI (silnik zapasowy, bez
autoobrotu), `--ocr9 brak` = tylko gotowe wersje. Gotowa wersja jest rozpoznawana po md5 oryginału leżącego w `ocr9/` (najpierw
`_ocr9_tomek.pdf`, potem `_ocr9.pdf`; gdy są obie — raport podaje liczby znaków obu). W paczce leży wersja po OCR9 (gdy liczba stron
się zgadza); `*_do_sprawdzenia` = mało sensownych słów (np. strona bokiem).

**Zdjęcia bez metadanych:** segmenty EXIF/XMP/IPTC (w tym GPS) wycinane bezstratnie; zdjęcie z obrotem w EXIF obracane w pikselach.

**Idempotencja:** `prywatne/whatsapp/rejestr.json` (bez treści — skróty, daty, stany): wiadomość = skrót(minuta + nadawca + treść ze
wspólnym znacznikiem pliku + nr wystąpienia), plik = sha256, link = znormalizowany adres. Wiadomości sprzed `--od` nie trafiają do
rejestru (wejdą po poszerzeniu zakresu). Paczka `prywatne/whatsapp/paczka/` narasta (`manifest.json` = wszystko, co czeka;
`pozycje.json`; `raport.json`; `files/admin/…`; `do_decyzji/`). Wgranie: plik `x-upsert: false`, wiersz tylko gdy nie ma wiersza o tej
ścieżce / adresie / parze (zajęcia, materiał); **zajęć nie tworzy** — brakujące daty → `paczka/brak_zajec.json`. Klucz serwisowy
jak w `wgraj_archiwum.py` (z Management API, tylko w pamięci). Opisy linków z wiadomości (bez e-maili, numerów, @wzmianek) są
oznaczone `opis_do_przejrzenia` — imion automat nie wytnie; `--bez-opisow` = sam podpis z datą.
