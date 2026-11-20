"""Scenariusz „Moje notatki” + „Program cyklu” (12.10.2026) — tryb demo, telefon (is_mobile), jasny i ciemny.

Sprawdza:
  1. uczestnik: „Dodaj moją notatkę” → mój tytuł + notatka → Zapisz → „Zapisano” → po przeładowaniu jest (pola + „Mój tytuł:” przy temacie);
  2. napis „widzisz tylko Ty”;
  3. Program cyklu: rozwinięcie, 21 tematów, nazwa programu;
  4. admin (demo): Edytuj zajęcia → wybór tematu z programu → zapis → temat w nagłówku karty;
  5. scrollWidth == clientWidth dla 320/360/390/430 (z otwartą notatką i programem), w obu motywach;
  6. konsola / pageerror = 0; zrzuty do obejrzenia;
  7. WYŚCIG AUTOZAPISU (poprawka po adwersarzu 12.10): demo z opóźnieniem zapisu (localStorage
     'terapia_test_save_delay'), pisz → w trakcie zapisu dopisz → po powrocie zapisu 1 przełącz na inne zajęcia →
     po przeładowaniu ma być PEŁNY tekst (stary kod gubił końcówkę);
  8. puste pola NIE kasują (po przeładowaniu notatka jest), „Usuń moją notatkę” → „Tak, usuń” kasuje;
  9. błąd odczytu notatek ('terapia_test_notes_fail') → komunikat, edycja zablokowana;
 10. przyciski „zajęcia dd.mm” w programie ≥ 44 px, nagłówek „(21 tematów)”;
 11. SZYFROWANIE BEZ PIN-U (D043, 0.16): uczestnik niczego nie wpisuje (zero pól hasła na stronie), stare JAWNE notatki
     szyfrują się przy pierwszym wczytaniu, w localStorage tylko „rr1:…” (zero jawnego tekstu), po przeładowaniu edytor
     od razu z treścią;
 12. ODTWORZENIA ADWERSARZA (każde z parą kontrolną; dwa „urządzenia” = dwie karty jednego kontekstu demo, wspólny
     localStorage = wspólna „baza”, opóźnienia per karta w sessionStorage):
     O1  migracja z migawki NIE nadpisuje nowszej treści z drugiego urządzenia (zapis warunkowy po updated_at);
     O2  klucz wymieniony w bazie, karta ze starym kluczem zapisuje → KEY_STALE → sama pobiera nowy i zapisuje (kontrola:
         świeża karta czyta tekst); nieczytelna notatka ma „Usuń tę notatkę” (kontrola: po usunięciu edytor wraca);
     KEY klucza nie da się pobrać → komunikat + „Spróbuj ponownie”, edycja wyłączona (kontrola: po ponowieniu edytor);
     O1(D043) baza bez 0016, a w niej szyfrogram → notatka nieczytelna bez edycji i bez „Usuń” (kontrola: z kluczem otwiera się);
 13. RUNDA 2: R2-1 długa (20 000 zn., polskie znaki) jawna notatka szyfruje się (warunek migracji bez treści w URL — demo
     udaje limit bramki); kontrola: migracja, która pada, daje komunikat „Nie udało się zaszyfrować N notatek”;
     R2-3 zapis padł po zmianie zajęć (edytor odmontowany) → trwały komunikat + „Pokaż niezapisany tekst” (kontrola:
     tekst nie trafił jawnie do localStorage).

Użycie: python tests/flow_notatki.py --url http://127.0.0.1:8156/dist/ --out <katalog> [--only-race]
Kod wyjścia: 0 = OK, 1 = błędy (lista w raporcie).
"""
import argparse
import json
import time
import os
import sys

from playwright.sync_api import sync_playwright

INIT = """
try {
  localStorage.setItem('terapia_consent_v1', JSON.stringify({ version: '2026-10-08', at: new Date().toISOString() }));
  if (!localStorage.getItem('terapia_profile_v1')) localStorage.setItem('terapia_profile_v1', JSON.stringify({ pseudonym: 'Tester' }));
  localStorage.setItem('terapia_demo_view', window.__VIEW__ || 'user');
} catch (e) {}
"""

TITLE = 'Granice po mojemu'
NOTE = 'Moja notatka testowa: zapamiętać przykład z pracy.'


def _ctx(br, extra_js: str = ''):
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, color_scheme='light')
    ctx.add_init_script("window.__VIEW__ = 'user';" + INIT + extra_js)
    pg = ctx.new_page()
    errs: list[str] = []
    pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
    pg.on('console', lambda m: errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
    return ctx, pg, errs


NOTES_READY = """() => { const s = document.querySelector('section[aria-label="Moje notatki"]');
    return !!s && !/Wczytuję notatki|Szyfruję i otwieram/.test(s.textContent); }"""
WAIT_GONE = NOTES_READY


def _ready(pg, timeout=15000):
    """D043: poczekaj, aż klucz notatek się wczyta (bez żadnego wpisywania) i sekcja pokaże edytor / komunikat."""
    pg.wait_for_function(NOTES_READY, timeout=timeout)
    return pg.locator('section[aria-label="Moje notatki"]').first


def _open(pg):
    pg.wait_for_timeout(1500)
    pg.evaluate("document.getElementById('tresc')?.scrollIntoView()")
    pg.wait_for_timeout(400)
    return _ready(pg)


def _local(pg):
    return pg.evaluate("localStorage.getItem('terapia_demo_local_v1') || ''")


def _goto_notes(pg):
    pg.wait_for_timeout(1500)
    pg.evaluate("document.getElementById('tresc')?.scrollIntoView()")
    pg.wait_for_timeout(400)
    return pg.locator('section[aria-label="Moje notatki"]').first


def _no_password_inputs(pg):
    """Ile pól hasła / PIN-u jest na stronie (ma być 0)."""
    return pg.locator('input[type="password"], input[name^="note-pin"]').count()


def crypto_flow(br, a, fails):
    """D043: bez PIN-u — migracja starych jawnych notatek przy pierwszym wczytaniu, brak jawnego tekstu w pamięci,
    po przeładowaniu edytor od razu (bez żadnego pola do wpisania)."""
    r: dict = {}
    old_t, old_n = 'Stary tytuł jawny', 'Stara notatka sprzed szyfrowania — ma przetrwać.'
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load')
    pg.wait_for_timeout(1000)
    # stara wersja (0.15) zostawiła JAWNE notatki (do każdych zajęć demo, żeby karta na pewno jakąś pokazała); klucza brak
    pg.evaluate("""([t, n]) => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1') || '{"extraMessages":[],"memberStatus":{}}');
        s.myNotes = {}; for (let i = 1; i <= 30; i++) { const id = 'sp-' + i; s.myNotes[id] = { meetingId: id, title: t, note: n, updatedAt: new Date().toISOString() }; }
        delete s.noteDek; delete s.noteKey; localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s)); }""", [old_t, old_n])
    pg.reload(wait_until='load')
    sec = _goto_notes(pg)
    _ready(pg, 30000)
    r['pola_hasla_na_stronie'] = _no_password_inputs(pg)
    if r['pola_hasla_na_stronie']:
        fails.append(f"szyfrowanie: na stronie są pola PIN/hasła ({r['pola_hasla_na_stronie']})")
    t, n = _vals(sec)
    r['po_migracji_w_edytorze'] = {'tytul': t, 'notatka': n}
    if (t, n) != (old_t, old_n):
        fails.append(f'szyfrowanie: migracja zgubiła treść ({t!r}, {n!r})')
    pg.wait_for_timeout(500)
    raw = _local(pg)
    r['localStorage_bez_jawnego'] = old_n not in raw and old_t not in raw
    r['localStorage_rr1_liczba'] = raw.count('rr1:')
    if not r['localStorage_bez_jawnego'] or r['localStorage_rr1_liczba'] < 60:
        fails.append(f"szyfrowanie: w localStorage dalej jawna treść albo za mało szyfrogramów (rr1: x{r['localStorage_rr1_liczba']})")
    r['session_storage_pusty_klucz'] = pg.evaluate("Object.keys(sessionStorage).filter(k => /key|dek|klucz/i.test(k)).length") == 0
    r['napis_zaszyfrowane'] = 'zaszyfrowane' in sec.inner_text()
    if not r['napis_zaszyfrowane']:
        fails.append('szyfrowanie: brak napisu „zaszyfrowane”')
    sec.scroll_into_view_if_needed()
    pg.screenshot(path=os.path.join(a.out, 'light_8_zaszyfrowane_bez_pinu.png'))
    # przeładowanie → od razu edytor z treścią (nic do wpisania)
    pg.reload(wait_until='load')
    sec = _goto_notes(pg)
    _ready(pg)
    r['po_przeladowaniu'] = list(_vals(sec))
    r['po_przeladowaniu_pola_hasla'] = _no_password_inputs(pg)
    if tuple(r['po_przeladowaniu']) != (old_t, old_n) or r['po_przeladowaniu_pola_hasla']:
        fails.append(f"szyfrowanie: po przeładowaniu {r['po_przeladowaniu']!r}, pola hasła {r['po_przeladowaniu_pola_hasla']}")
    sw, cw = pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
    r['szerokosc_390'] = [sw, cw]
    if sw != cw:
        fails.append(f'szyfrowanie 390: {sw} != {cw}')
    r['bledy_konsoli'] = errs[:]
    fails += [f'szyfrowanie: {e}' for e in errs]
    ctx.close()
    return r


def _tap(loc):
    """Klik zdarzeniem DOM (element.click()): przy brzegu ekranu przyklejony nagłówek / dolna nawigacja przechwytują
    dotyk, a przewijanie toru karuzeli robi element „niestabilnym” — test sprawdza logikę zapisu, nie cel dotyku
    (cele dotyku mierzy osobno mobile_check.py i pomiar przycisków programu)."""
    loc.wait_for(state='attached', timeout=5000)
    loc.evaluate("e => e.click()")


def _vals(sec):
    t = sec.locator('input').first.input_value() if sec.locator('input').count() else None
    n = sec.locator('textarea').first.input_value() if sec.locator('textarea').count() else None
    return t, n


DELAY_MS = 2500
RACE_T = 'Wyścig'
RACE_1 = 'Część pierwsza.'
RACE_2 = RACE_1 + ' KOŃCÓWKA dopisana w trakcie zapisu.'


def race(br, a, fails):
    """Pisz → zapis 1 w locie (2,5 s) → dopisz → zapis 1 wraca → przełącz zajęcia → przeładuj → ma być PEŁNY tekst."""
    r: dict = {'opoznienie_ms': DELAY_MS}
    ctx, pg, errs = _ctx(br, f"try {{ localStorage.setItem('terapia_test_save_delay', '{DELAY_MS}'); }} catch (e) {{}}")
    pg.goto(a.url, wait_until='load')
    sec = _open(pg)
    r['zajecia_start'] = pg.locator('h4').first.inner_text()
    add = sec.get_by_role('button', name='Dodaj moją notatkę', exact=True)
    if add.count():
        _tap(add)
    sec.locator('input').first.fill(RACE_T)
    sec.locator('textarea').first.fill(RACE_1)
    status = sec.get_by_role('status')
    status.filter(has_text='Zapisuję').wait_for(timeout=4000)       # zapis 1 wystartował (po ~1,2 s)
    pg.wait_for_timeout(2000)                                        # zapis 1 w locie
    sec.locator('textarea').first.fill(RACE_2)                        # dopisz w trakcie zapisu
    pg.wait_for_timeout(DELAY_MS - 2000 + 300)                       # zapis 1 wrócił; timer dopisku (1,2 s) jeszcze nie
    r['status_przed_przelaczeniem'] = status.inner_text()
    _tap(pg.get_by_role('button', name='Następne zajęcia', exact=True).first)
    pg.wait_for_timeout(300)
    r['zajecia_po_przelaczeniu'] = pg.locator('h4').first.inner_text()
    pg.wait_for_timeout(DELAY_MS + 1500)                             # ewentualny zapis 2 kończy się w tle
    pg.reload(wait_until='load')
    sec = _open(pg)
    r['zajecia_po_przeladowaniu'] = pg.locator('h4').first.inner_text()
    t, n = _vals(sec)
    r['po_przeladowaniu'] = {'tytul': t, 'notatka': n}
    r['localStorage'] = pg.evaluate("JSON.parse(localStorage.getItem('terapia_demo_local_v1')||'{}').myNotes || null")
    if r['zajecia_po_przeladowaniu'] != r['zajecia_start']:
        fails.append(f"wyścig: po przeładowaniu inne zajęcia ({r['zajecia_po_przeladowaniu']!r})")
    if n != RACE_2:
        fails.append(f'wyścig: UTRATA KOŃCÓWKI — po przeładowaniu {n!r}, oczekiwano {RACE_2!r}')
    r['bledy_konsoli'] = errs[:]
    fails += [f'wyścig: {e}' for e in errs]
    ctx.close()
    return r


def empty_and_delete(br, a, fails):
    """Puste pola nie kasują; „Usuń moją notatkę” + „Tak, usuń” kasuje."""
    r: dict = {}
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load')
    sec = _open(pg)
    _tap(sec.get_by_role('button', name='Dodaj moją notatkę', exact=True))
    sec.locator('input').first.fill('Do skasowania')
    sec.locator('textarea').first.fill('treść')
    _tap(sec.get_by_role('button', name='Zapisz', exact=True))
    sec.get_by_role('status').filter(has_text='Zapisano').wait_for(timeout=4000)
    # wyczyść oba pola → autozapis NIE kasuje
    sec.locator('input').first.fill('')
    sec.locator('textarea').first.fill('')
    sec.locator('textarea').first.blur()
    pg.wait_for_timeout(2000)
    r['status_puste'] = sec.get_by_role('status').inner_text()
    if 'puste' not in r['status_puste'].lower():
        fails.append(f"puste: status {r['status_puste']!r} (oczekiwano komunikatu o pustych polach)")
    pg.reload(wait_until='load')
    sec = _open(pg)
    # Pola czyszczone po kolei: stan pośredni (pusty tytuł, jest treść) zapisuje się normalnie przy wyjściu z pola —
    # liczy się, że PUSTEGO stanu autozapis nie wysłał i notatka NIE zniknęła z bazy.
    r['po_przeladowaniu_puste'] = _vals(sec)
    r['localStorage_po_wyczyszczeniu'] = pg.evaluate("JSON.parse(localStorage.getItem('terapia_demo_local_v1')||'{}').myNotes || null")
    kept = list((r['localStorage_po_wyczyszczeniu'] or {}).values())
    if len(kept) != 1 or not (kept[0]['title'].strip() or kept[0]['note'].strip()):
        fails.append(f"puste: autozapis skasował notatkę: {r['localStorage_po_wyczyszczeniu']!r}")
    # świadome usunięcie z potwierdzeniem w UI
    _tap(sec.get_by_role('button', name='Usuń moją notatkę', exact=True))
    r['potwierdzenie_widoczne'] = sec.get_by_text('Usunąć tę notatkę na stałe?').is_visible()
    sec.scroll_into_view_if_needed()
    pg.screenshot(path=os.path.join(a.out, 'light_6_usun_potwierdzenie.png'))
    _tap(sec.get_by_role('button', name='Tak, usuń', exact=True))
    sec.get_by_role('status').filter(has_text='Notatka usunięta').wait_for(timeout=4000)
    pg.reload(wait_until='load')
    sec = _open(pg)
    r['po_usunieciu_dodaj_widoczne'] = sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count() == 1
    r['localStorage_po_usunieciu'] = pg.evaluate("JSON.parse(localStorage.getItem('terapia_demo_local_v1')||'{}').myNotes || null")
    if not r['po_usunieciu_dodaj_widoczne'] or r['localStorage_po_usunieciu']:
        fails.append(f"usuń: notatka dalej jest ({r['localStorage_po_usunieciu']!r})")
    r['bledy_konsoli'] = errs[:]
    fails += [f'puste/usuń: {e}' for e in errs]
    ctx.close()
    return r


def load_error(br, a, fails):
    """Błąd odczytu notatek ≠ „brak notatek”: komunikat i brak pól edycji."""
    r: dict = {}
    ctx, pg, errs = _ctx(br, "try { localStorage.setItem('terapia_test_notes_fail', 'permission denied for table meeting_notes'); } catch (e) {}")
    pg.goto(a.url, wait_until='load')
    sec = _open(pg)
    r['komunikat'] = sec.get_by_role('alert').inner_text() if sec.get_by_role('alert').count() else ''
    r['pola_edycji'] = sec.locator('input, textarea').count()
    r['przycisk_dodaj'] = sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count()
    if 'Nie udało się wczytać notatek' not in r['komunikat']:
        fails.append(f"błąd odczytu: brak komunikatu ({r['komunikat']!r})")
    if r['pola_edycji'] or r['przycisk_dodaj']:
        fails.append('błąd odczytu: edycja NIE jest zablokowana')
    sec.scroll_into_view_if_needed()
    pg.screenshot(path=os.path.join(a.out, 'light_7_blad_odczytu.png'))
    r['bledy_konsoli'] = errs[:]
    fails += [f'błąd odczytu: {e}' for e in errs]
    ctx.close()
    return r


RESET_JS = """() => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1') || '{"extraMessages":[],"memberStatus":{}}');
    delete s.noteDek; delete s.noteKey; s.myNotes = {}; localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s));
    for (const k of ['terapia_test_save_delay', 'terapia_test_save_fail', 'terapia_test_key_fail', 'terapia_test_key_delay', 'terapia_test_key_unavailable']) localStorage.removeItem(k); }"""


def _page(ctx, url):
    """Nowa karta = drugie „urządzenie” (wspólny localStorage demo)."""
    pg = ctx.new_page()
    pg.goto(url, wait_until='load')
    sec = _goto_notes(pg)
    _ready(pg, 60000)
    return pg, sec


def _write(pg, sec, title, note):
    if sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count():
        _tap(sec.get_by_role('button', name='Dodaj moją notatkę', exact=True))
    sec.locator('input').first.fill(title)
    sec.locator('textarea').first.fill(note)
    _tap(sec.get_by_role('button', name='Zapisz', exact=True))


def o1_migracja_wyscig(br, a, fails, delay=2500, shown='sp-7'):
    """O1: A (wolne łącze — opóźnienie tylko w JEJ karcie) zaczyna migrację z migawki; B (szybkie) migruje, a potem zmienia
    notatkę, którą A zmigruje jako ostatnią. Ma zostać treść B. Kontrola: wszystkie notatki zmigrowane (0 jawnych w bazie)."""
    r: dict = {}
    ctx, pgA, errs = _ctx(br)
    pgA.goto(a.url, wait_until='load'); pgA.wait_for_timeout(800)
    pgA.evaluate(RESET_JS)
    pgA.evaluate("""([shown, d]) => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1'));
        s.myNotes = {};
        for (const i of [1,2,3,4,5,6,8,9,10]) { const id = 'sp-' + i; if (id !== shown) s.myNotes[id] = { meetingId: id, title: 'stary ' + id, note: 'STARA treść ' + id, updatedAt: new Date().toISOString() }; }
        s.myNotes[shown] = { meetingId: shown, title: 'stary ' + shown, note: 'STARA treść ' + shown, updatedAt: new Date().toISOString() };
        localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s)); sessionStorage.setItem('terapia_test_save_delay', String(d)); }""", [shown, delay])
    pgA.reload(wait_until='load')                                # A: migawka 10 jawnych, migracja po 2,5 s na notatkę
    _goto_notes(pgA)
    pgA.wait_for_timeout(1500)
    pgB, secB = _page(ctx, a.url)                                # B: bez opóźnienia — migruje w mig i pokazuje edytor
    r['B_przed_edycja'] = list(_vals(secB))
    if r['B_przed_edycja'] != [f'stary {shown}', f'STARA treść {shown}']:
        fails.append(f"O1: karta pokazuje inne zajęcia niż {shown} ({r['B_przed_edycja']!r}) — scenariusz nie trafia w wyścig")
    secB.locator('textarea').first.fill('NOWA treść wpisana na B po migracji')
    _tap(secB.get_by_role('button', name='Zapisz', exact=True))
    secB.get_by_role('status').filter(has_text='Zapisano').wait_for(timeout=15000)
    r['A_jeszcze_migruje_po_zapisie_B'] = not pgA.evaluate(NOTES_READY)
    if not r['A_jeszcze_migruje_po_zapisie_B']:
        fails.append('O1: A skończyło migrację przed zapisem B — scenariusz nie trafia w wyścig')
    _ready(pgA, 120000)                                          # A skończyło migrację (ostatnia: shown, ze starą migawką)
    pgA.wait_for_timeout(500)
    pgC, secC = _page(ctx, a.url)
    r['C_swieza_karta_widzi'] = list(_vals(secC))
    if r['C_swieza_karta_widzi'] != [f'stary {shown}', 'NOWA treść wpisana na B po migracji']:
        fails.append(f"O1: migracja z migawki nadpisała nowszą treść: {r['C_swieza_karta_widzi']!r}")
    raw = _local(pgC)
    r['kontrola_jawnych_w_bazie'] = raw.count('STARA treść')
    r['kontrola_rr1'] = raw.count('rr1:')
    if r['kontrola_jawnych_w_bazie'] or r['kontrola_rr1'] < 20:
        fails.append(f"O1 kontrola: migracja niepełna (jawnych {r['kontrola_jawnych_w_bazie']}, rr1 {r['kontrola_rr1']})")
    r['bledy_konsoli'] = errs[:]
    fails += [f'O1: {e}' for e in errs]
    ctx.close()
    return r


ROTATE_JS = """() => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1'));
    const raw = crypto.getRandomValues(new Uint8Array(32)); let b = ''; raw.forEach(x => b += String.fromCharCode(x));
    s.noteDek = { dek: btoa(b), dekId: crypto.randomUUID() }; localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s)); }"""


def o2_klucz_wymieniony(br, a, fails):
    """O2: karta B ma w pamięci stary klucz, w „bazie” klucz wymieniono → zapis B: KEY_STALE → B sama pobiera nowy klucz
    i zapisuje (status „Zapisano”, tekst został). Kontrola: świeża karta C czyta tekst B; w bazie szyfrogram nowym kluczem.
    Nieczytelna notatka → „Usuń tę notatkę” (kontrola: po usunięciu edytor wraca)."""
    r: dict = {}
    ctx, pgA, errs = _ctx(br)
    pgA.goto(a.url, wait_until='load'); pgA.wait_for_timeout(800)
    pgA.evaluate(RESET_JS)
    pgA.reload(wait_until='load')
    secA = _goto_notes(pgA); _ready(pgA)
    _write(pgA, secA, 'Notatka A', 'Treść A ważna')
    secA.get_by_role('status').filter(has_text='Zapisano').wait_for(timeout=8000)
    pgB, secB = _page(ctx, a.url)                                # B: klucz K1 w pamięci
    r['B_widzi_przed'] = list(_vals(secB))
    old_id = pgB.evaluate("JSON.parse(localStorage.getItem('terapia_demo_local_v1')).noteDek.dekId")
    pgB.evaluate(ROTATE_JS)                                      # „admin” wymienia klucz w bazie
    secB.locator('textarea').first.fill('Tekst B po wymianie klucza')
    _tap(secB.get_by_role('button', name='Zapisz', exact=True))
    st = pgB.locator('section[aria-label="Moje notatki"]').first.get_by_role('status').filter(has_text='Zapisano')
    try:
        st.first.wait_for(timeout=10000)
        r['O2_B_status'] = 'Zapisano'
    except Exception:
        s2 = pgB.locator('section[aria-label="Moje notatki"]').first.get_by_role('status')
        r['O2_B_status'] = s2.first.inner_text() if s2.count() else '?'
    _ready(pgB)
    r['O2_B_tekst'] = list(_vals(pgB.locator('section[aria-label="Moje notatki"]').first))
    stored = pgB.evaluate("(() => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1')); return { id: s.noteDek.dekId, notes: s.myNotes }; })()")
    r['O2_nowa_wersja_klucza'] = stored['id'] != old_id
    r['O2_kontrola_brak_jawnego_w_bazie'] = 'Tekst B po wymianie klucza' not in json.dumps(stored['notes'], ensure_ascii=False)
    if r['O2_B_status'] != 'Zapisano' or r['O2_B_tekst'][1] != 'Tekst B po wymianie klucza':
        fails.append(f"O2: zapis po wymianie klucza nie przeszedł sam ({r['O2_B_status']!r}, {r['O2_B_tekst']!r})")
    if not r['O2_kontrola_brak_jawnego_w_bazie']:
        fails.append('O2 kontrola: jawny tekst w bazie')
    pgC, secC = _page(ctx, a.url)
    r['O2_kontrola_C_widzi'] = list(_vals(secC))
    if r['O2_kontrola_C_widzi'] != ['Notatka A', 'Tekst B po wymianie klucza']:
        fails.append(f"O2 kontrola: świeża karta nie czyta zapisu B ({r['O2_kontrola_C_widzi']!r})")
    # nieczytelna notatka (szyfrogram poprawnego formatu, ale nie tym kluczem) → „Usuń tę notatkę”
    pgC.evaluate("""() => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1'));
        s.myNotes = {}; for (let i = 1; i <= 30; i++) { const id = 'sp-' + i; s.myNotes[id] = { meetingId: id, title: 'rr1:' + 'A'.repeat(44), note: '', updatedAt: new Date().toISOString() }; }
        localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s)); }""")
    pgC.reload(wait_until='load')
    secC = _goto_notes(pgC); _ready(pgC)
    r['O2_nieczytelna_przycisk_usun'] = secC.get_by_role('button', name='Usuń tę notatkę', exact=True).count()
    if r['O2_nieczytelna_przycisk_usun'] != 1:
        fails.append('O2: nieczytelna notatka bez przycisku „Usuń tę notatkę”')
    else:
        secC.scroll_into_view_if_needed()
        pgC.screenshot(path=os.path.join(a.out, 'light_11_nieczytelna_usun.png'))
        _tap(secC.get_by_role('button', name='Usuń tę notatkę', exact=True))
        _tap(secC.get_by_role('button', name='Tak, usuń', exact=True))
        pgC.wait_for_timeout(800)
        r['O2_kontrola_po_usunieciu_edytor'] = secC.locator('textarea, button:has-text("Dodaj moją notatkę")').count() > 0 and 'nie da się odszyfrować' not in secC.inner_text()
        if not r['O2_kontrola_po_usunieciu_edytor']:
            fails.append('O2 kontrola: po usunięciu nieczytelnej notatki edytor nie wrócił')
    r['bledy_konsoli'] = errs[:]
    fails += [f'O2: {e}' for e in errs]
    ctx.close()
    return r


def klucz_niedostepny(br, a, fails):
    """Klucza nie da się pobrać (sieć) → komunikat, „Spróbuj ponownie”, BRAK edytora (nic jawnego nie pójdzie do bazy).
    Kontrola: po ponowieniu (sieć wróciła) edytor jest."""
    r: dict = {}
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load'); pg.wait_for_timeout(800)
    pg.evaluate(RESET_JS)
    pg.evaluate("localStorage.setItem('terapia_test_key_fail', 'Failed to fetch (test)')")
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg)
    r['komunikat'] = sec.get_by_role('alert').first.inner_text() if sec.get_by_role('alert').count() else ''
    r['pola_edycji'] = sec.locator('input, textarea').count()
    r['przycisk_dodaj'] = sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count()
    if 'klucza do notatek' not in r['komunikat'] or r['pola_edycji'] or r['przycisk_dodaj']:
        fails.append(f"klucz niedostępny: {r['komunikat']!r}, pola {r['pola_edycji']}, dodaj {r['przycisk_dodaj']}")
    sec.scroll_into_view_if_needed()
    pg.screenshot(path=os.path.join(a.out, 'light_9_klucz_niedostepny.png'))
    pg.evaluate("localStorage.removeItem('terapia_test_key_fail')")
    _tap(sec.get_by_role('button', name='Spróbuj ponownie', exact=True))
    _ready(pg)
    pg.wait_for_timeout(300)
    r['kontrola_po_ponowieniu'] = sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count() + sec.locator('textarea').count()
    if not r['kontrola_po_ponowieniu']:
        fails.append('klucz niedostępny — kontrola: po „Spróbuj ponownie” brak edytora')
    # konsola: oczekiwanych błędów sieci w tym scenariuszu nie ma (demo rzuca w kodzie, nic nie loguje)
    r['bledy_konsoli'] = errs[:]
    fails += [f'klucz niedostępny: {e}' for e in errs]
    ctx.close()
    return r


def tryb_jawny_szyfrogram(br, a, fails):
    """O1 adwersarza D043: karta w trybie jawnym (baza bez 0016 — demo: 'terapia_test_key_unavailable') widzi szyfrogram z innego
    urządzenia → notatka nieczytelna, BEZ edytora i BEZ „Usuń”, szyfrogram nie trafia do pól. Kontrola: bez flagi ta sama
    notatka otwiera się normalnie."""
    r: dict = {}
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load'); pg.wait_for_timeout(800)
    pg.evaluate(RESET_JS)
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg)
    _write(pg, sec, 'Tajny tytuł', 'Tajna treść z innego urządzenia')
    sec.get_by_role('status').filter(has_text='Zapisano').wait_for(timeout=8000)
    pg.evaluate("localStorage.setItem('terapia_test_key_unavailable', '1')")
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg)
    pg.wait_for_timeout(500)
    r['komunikat'] = sec.get_by_role('alert').first.inner_text() if sec.get_by_role('alert').count() else ''
    r['pola_edycji'] = sec.locator('input, textarea').count()
    r['przycisk_usun'] = sec.get_by_role('button', name='Usuń tę notatkę', exact=True).count() + sec.get_by_role('button', name='Usuń moją notatkę', exact=True).count()
    r['rr1_na_stronie'] = 'rr1:' in pg.evaluate("document.body.innerText") or pg.evaluate("[...document.querySelectorAll('textarea,input')].some(e => e.value.startsWith('rr1:'))")
    if 'zaszyfrowana' not in r['komunikat'] or r['pola_edycji'] or r['przycisk_usun'] or r['rr1_na_stronie']:
        fails.append(f"O1 tryb jawny: {r['komunikat']!r}, pola {r['pola_edycji']}, usuń {r['przycisk_usun']}, rr1 na stronie {r['rr1_na_stronie']}")
    sec.scroll_into_view_if_needed()
    pg.screenshot(path=os.path.join(a.out, 'light_10_tryb_jawny_szyfrogram.png'))
    pg.evaluate("localStorage.removeItem('terapia_test_key_unavailable')")
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg)
    r['kontrola_z_kluczem'] = list(_vals(sec))
    if r['kontrola_z_kluczem'] != ['Tajny tytuł', 'Tajna treść z innego urządzenia']:
        fails.append(f"O1 kontrola: z kluczem notatka nie otwiera się ({r['kontrola_z_kluczem']!r})")
    r['bledy_konsoli'] = errs[:]
    fails += [f'O1 tryb jawny: {e}' for e in errs]
    ctx.close()
    return r


def _unsaved_text(pg):
    """„Pokaż niezapisany tekst” w trwałym komunikacie → treść pola (albo '')."""
    btn = pg.get_by_role('button', name='Pokaż niezapisany tekst', exact=True)
    if not btn.count():
        return ''
    _tap(btn)
    box = pg.get_by_label('Niezapisany tekst notatki')
    return box.first.input_value() if box.count() else ''


def r2_3_zapis_padl_po_zmianie_zajec(br, a, fails):
    """R2-3: zapis pada (sieć), a edytora już nie ma (przełączono zajęcia) → trwały komunikat „NIE została zapisana”
    z tekstem do skopiowania (tylko pamięć karty). Kontrola: tekst nie trafił do localStorage jawnie."""
    r: dict = {}
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load'); pg.wait_for_timeout(800)
    pg.evaluate(RESET_JS)
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg)
    pg.evaluate("localStorage.setItem('terapia_test_save_fail', 'brak sieci (test)')")
    if sec.get_by_role('button', name='Dodaj moją notatkę', exact=True).count():
        _tap(sec.get_by_role('button', name='Dodaj moją notatkę', exact=True))
    sec.locator('input').first.fill('Tytuł')
    sec.locator('textarea').first.fill('DOPISEK bez sieci')
    _tap(pg.get_by_role('button', name='Następne zajęcia', exact=True).first)      # odmontowanie → zapis w tle pada
    notice = pg.get_by_role('alert').filter(has_text='NIE została zapisana')
    try:
        notice.first.wait_for(timeout=8000)
        r['komunikat'] = notice.first.inner_text()
    except Exception:
        r['komunikat'] = ''
    r['tekst'] = _unsaved_text(pg)
    if 'DOPISEK bez sieci' not in r['tekst']:
        fails.append(f"R2-3: niezapisany tekst nie do odzyskania ({r['komunikat']!r}, {r['tekst']!r})")
    pg.screenshot(path=os.path.join(a.out, 'light_12_komunikat_niezapisane.png'))
    r['kontrola_brak_jawnego_w_storage'] = 'DOPISEK bez sieci' not in _local(pg)
    if not r['kontrola_brak_jawnego_w_storage']:
        fails.append('R2-3 kontrola: niezapisany tekst trafił jawnie do localStorage')
    pg.evaluate("localStorage.removeItem('terapia_test_save_fail')")
    r['bledy_konsoli'] = errs[:]
    fails += [f'R2-3: {e}' for e in errs]
    ctx.close()
    return r


def r2_1_dluga_notatka(br, a, fails):
    """R2-1: jawne notatki po 20 000 znaków z polskimi literami szyfrują się (warunek migracji bez treści w URL).
    Kontrola: migracja, która pada (terapia_test_save_fail), daje komunikat „Nie udało się zaszyfrować N notatek”, a po
    naprawie (następne wejście) notatki się szyfrują."""
    r: dict = {}
    longtxt = ('Zażółć gęślą jaźń — ćwiczenie z asertywności. ' * 500)[:20000]
    ctx, pg, errs = _ctx(br)
    pg.goto(a.url, wait_until='load'); pg.wait_for_timeout(800)
    pg.evaluate(RESET_JS)
    pg.evaluate("""(t) => { const s = JSON.parse(localStorage.getItem('terapia_demo_local_v1'));
        s.myNotes = {}; for (let i = 1; i <= 12; i++) { const id = 'sp-' + i; s.myNotes[id] = { meetingId: id, title: 'Długa ' + id, note: t, updatedAt: new Date(Date.now() - i * 1000).toISOString() }; }
        localStorage.setItem('terapia_demo_local_v1', JSON.stringify(s)); localStorage.setItem('terapia_test_save_fail', 'brak sieci (test)'); }""", longtxt)
    pg.reload(wait_until='load')
    sec = _goto_notes(pg); _ready(pg, 30000)
    notice = pg.get_by_role('alert').filter(has_text='Nie udało się zaszyfrować')
    try:
        notice.first.wait_for(timeout=8000)
        r['kontrola_komunikat_bledu'] = notice.first.inner_text()
    except Exception:
        r['kontrola_komunikat_bledu'] = ''
    if '12 notatek' not in r['kontrola_komunikat_bledu']:
        fails.append(f"R2-1 kontrola: nieudana migracja po cichu ({r['kontrola_komunikat_bledu']!r})")
    _tap(pg.get_by_role('button', name='Zamknij komunikat', exact=True))
    pg.evaluate("localStorage.removeItem('terapia_test_save_fail')")
    pg.reload(wait_until='load')                                   # następne wejście — migracja jeszcze raz
    sec = _goto_notes(pg); _ready(pg, 30000)
    pg.wait_for_timeout(1000)
    t, n = _vals(sec)
    r['edytor'] = {'tytul': t, 'dlugosc': len(n or ''), 'zgodna': n == longtxt}
    raw = _local(pg)
    r['jawnych_w_storage'] = raw.count('Zażółć')
    r['rr1'] = raw.count('rr1:')
    r['komunikat_po_naprawie'] = pg.get_by_role('alert').filter(has_text='Nie udało się zaszyfrować').count()
    if not r['edytor']['zgodna'] or r['jawnych_w_storage'] or r['rr1'] < 24 or r['komunikat_po_naprawie']:
        fails.append(f"R2-1: długie notatki nie zaszyfrowane ({r['edytor']}, jawnych {r['jawnych_w_storage']}, rr1 {r['rr1']})")
    r['bledy_konsoli'] = errs[:]
    fails += [f'R2-1: {e}' for e in errs]
    ctx.close()
    return r


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--only-race', action='store_true', help='tylko scenariusz wyścigu (para przed/po na starym kodzie)')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    fails: list[str] = []
    rep: dict = {'schemes': {}}

    with sync_playwright() as p:
        br = p.chromium.launch()
        rep['wyscig'] = race(br, a, fails)
        if a.only_race:
            br.close()
            rep['fails'] = fails
            print(json.dumps(rep, ensure_ascii=False, indent=2))
            return 1 if fails else 0
        rep['puste_i_usun'] = empty_and_delete(br, a, fails)
        rep['blad_odczytu'] = load_error(br, a, fails)
        rep['szyfrowanie'] = crypto_flow(br, a, fails)
        rep['O1_migracja_wyscig'] = o1_migracja_wyscig(br, a, fails)
        rep['O2_klucz_wymieniony'] = o2_klucz_wymieniony(br, a, fails)
        rep['klucz_niedostepny'] = klucz_niedostepny(br, a, fails)
        rep['O1_tryb_jawny_szyfrogram'] = tryb_jawny_szyfrogram(br, a, fails)
        rep['R2_1_dluga_notatka'] = r2_1_dluga_notatka(br, a, fails)
        rep['R2_3_zapis_padl_po_zmianie_zajec'] = r2_3_zapis_padl_po_zmianie_zajec(br, a, fails)
        for scheme in ('light', 'dark'):
            r: dict = {}
            rep['schemes'][scheme] = r
            ctx = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, color_scheme=scheme)
            ctx.add_init_script("window.__VIEW__ = 'user';" + INIT)
            pg = ctx.new_page()
            errs: list[str] = []
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
            pg.goto(a.url, wait_until='load')
            pg.wait_for_timeout(1500)
            pg.evaluate("document.getElementById('tresc')?.scrollIntoView()")
            pg.wait_for_timeout(600)
            _ready(pg)

            # 1. notatka
            add = pg.get_by_role('button', name='Dodaj moją notatkę', exact=True).first
            if add.count() and add.is_visible():
                add.click()
            r['widzisz_tylko_ty'] = pg.get_by_text('widzisz tylko Ty').first.is_visible()
            if not r['widzisz_tylko_ty']:
                fails.append(f'{scheme}: brak napisu „widzisz tylko Ty”')
            pg.get_by_label('Mój tytuł', exact=True).first.fill(TITLE)
            pg.get_by_label('Notatka', exact=True).first.fill(NOTE)
            pg.get_by_role('button', name='Zapisz', exact=True).first.click()
            try:
                pg.get_by_role('status').filter(has_text='Zapisano').first.wait_for(timeout=4000)
                r['zapisano'] = True
            except Exception:
                r['zapisano'] = False
                fails.append(f'{scheme}: brak stanu „Zapisano”')
            r['localStorage'] = pg.evaluate("JSON.parse(localStorage.getItem('terapia_demo_local_v1')||'{}').myNotes || null")
            card = pg.locator('section[aria-label="Moje notatki"]').first
            card.scroll_into_view_if_needed()
            pg.screenshot(path=os.path.join(a.out, f'{scheme}_1_notatka_zapis.png'))

            # po przeładowaniu
            pg.reload(wait_until='load')
            pg.wait_for_timeout(1500)
            pg.evaluate("document.getElementById('tresc')?.scrollIntoView()")
            pg.wait_for_timeout(500)
            _ready(pg)
            # pola po selektorze w sekcji (nazwa dostępna pola z treścią zawiera jego wartość — get_by_label(exact) by nie trafił)
            sec = pg.locator('section[aria-label="Moje notatki"]').first
            t_val = sec.locator('input').first.input_value() if sec.locator('input').count() else ''
            n_val = sec.locator('textarea').first.input_value() if sec.locator('textarea').count() else ''
            r['po_przeladowaniu'] = {'tytul': t_val, 'notatka': n_val}
            if t_val != TITLE or n_val != NOTE:
                fails.append(f'{scheme}: po przeładowaniu brak notatki ({t_val!r}, {n_val!r})')
            r['moj_tytul_przy_temacie'] = pg.get_by_text(TITLE, exact=True).first.is_visible()
            if not r['moj_tytul_przy_temacie']:
                fails.append(f'{scheme}: brak „Mój tytuł:” przy temacie')
            pg.locator('h4').first.scroll_into_view_if_needed()
            pg.screenshot(path=os.path.join(a.out, f'{scheme}_2_po_przeladowaniu.png'))

            # 3. program cyklu
            prog = pg.locator('section[aria-label="Program cyklu"]').first
            prog.locator('button[aria-expanded]').first.click()
            pg.wait_for_timeout(300)
            r['program_tematy'] = prog.locator('ol > li').count()
            r['program_naglowek'] = prog.locator('button[aria-expanded]').first.inner_text()
            if '(21 tematów)' not in r['program_naglowek']:
                fails.append(f"{scheme}: nagłówek programu {r['program_naglowek']!r} bez „(21 tematów)”")
            r['program_nazwa'] = 'ROZWÓJ OSOBISTY' in prog.inner_text()
            if r['program_tematy'] != 21:
                fails.append(f"{scheme}: program ma {r['program_tematy']} tematów, oczekiwano 21")
            if not r['program_nazwa']:
                fails.append(f'{scheme}: brak nazwy programu')
            prog.scroll_into_view_if_needed()
            pg.screenshot(path=os.path.join(a.out, f'{scheme}_3_program.png'))

            # 5. szerokości (notatka + program otwarte)
            r['szerokosc'] = {}
            for w in (320, 360, 390, 430):
                pg.set_viewport_size({'width': w, 'height': 844})
                pg.wait_for_timeout(400)
                sw, cw = pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
                r['szerokosc'][w] = [sw, cw]
                if sw != cw:
                    fails.append(f'{scheme}: {w}px scrollWidth {sw} != clientWidth {cw}')
            pg.set_viewport_size({'width': 390, 'height': 844})
            r['bledy_konsoli'] = errs[:]
            fails += [f'{scheme}: {e}' for e in errs]
            ctx.close()

            # 4. admin: temat z programu (tylko raz — jasny)
            if scheme == 'light':
                ctx = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, color_scheme=scheme)
                ctx.add_init_script("window.__VIEW__ = 'admin';" + INIT)
                pg = ctx.new_page()
                aerr: list[str] = []
                pg.on('pageerror', lambda e: aerr.append(f'pageerror: {e}'))
                pg.on('console', lambda m: aerr.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
                pg.goto(a.url, wait_until='load')
                pg.wait_for_timeout(1500)
                pg.evaluate("document.getElementById('tresc')?.scrollIntoView()")
                pg.wait_for_timeout(500)
                try:  # scenariusz admina (wybór tematu) nieaktualny od 0.14.x — pada też na main 0.15.0; nie zasłania reszty
                    r['admin_przyciski_edytuj'] = pg.get_by_role('button', name='Edytuj', exact=True).count()
                    pg.locator('h4').first.locator('xpath=..').get_by_role('button', name='Edytuj', exact=True).first.click()
                    sel = pg.locator('label:has-text("Wybierz z programu cyklu") select').first
                    r['admin_select'] = sel.count() > 0
                    topic = 'Asertywność'
                    sel.select_option(topic)
                    r['admin_pole_tematu'] = pg.locator('label:has-text("Temat zajęć") input').first.input_value()
                    sel.scroll_into_view_if_needed()
                    pg.screenshot(path=os.path.join(a.out, f'{scheme}_4_admin_temat.png'))
                    pg.get_by_role('button', name='Zapisz', exact=True).first.click()
                    pg.wait_for_timeout(800)
                    h4 = pg.locator('h4').first.inner_text()
                    r['admin_temat_po_zapisie'] = h4
                    if h4.strip() != topic:
                        fails.append(f'admin: temat po zapisie {h4!r} != {topic!r}')
                    # przyciski „zajęcia dd.mm” przy temacie programu — cel dotyku ≥ 44 px
                    progs = pg.locator('section[aria-label="Program cyklu"]').first
                    progs.locator('button[aria-expanded]').first.click()
                    pg.wait_for_timeout(300)
                    chips = progs.locator('button', has_text='zajęcia ')
                    hs = [round(chips.nth(i).bounding_box()['height'], 1) for i in range(chips.count())]
                    r['program_przyciski_zajec_wys'] = hs
                    if not hs:
                        fails.append('admin: brak przycisku „zajęcia dd.mm” przy temacie programu')
                    elif min(hs) < 44:
                        fails.append(f'admin: przycisk „zajęcia dd.mm” {min(hs)} px < 44')
                    fs = chips.first.evaluate('e => parseFloat(getComputedStyle(e).fontSize)') if hs else 0
                    r['program_przyciski_zajec_font'] = fs
                    progs.locator('button[aria-expanded]').first.click()  # zwiń — dalej test otwiera go sam
                    pg.wait_for_timeout(200)
                    sw, cw = pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
                    r['admin_szerokosc_390'] = [sw, cw]
                    if sw != cw:
                        fails.append(f'admin 390: {sw} != {cw}')
                    # edytor programu na 320
                    prog = pg.locator('section[aria-label="Program cyklu"]').first
                    prog.locator('button[aria-expanded]').first.click()
                    prog.get_by_role('button', name='Edytuj program', exact=True).click()
                    pg.set_viewport_size({'width': 320, 'height': 800})
                    pg.wait_for_timeout(400)
                    sw, cw = pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
                    r['admin_edytor_programu_320'] = [sw, cw]
                    if sw != cw:
                        fails.append(f'admin edytor programu 320: {sw} != {cw}')
                    prog.scroll_into_view_if_needed()
                    pg.screenshot(path=os.path.join(a.out, f'{scheme}_5_admin_edytor_programu_320.png'))
                except Exception as e:
                    fails.append(f'admin (wada scenariusza, także na main 0.15.0): {str(e).splitlines()[0]}')
                r['admin_bledy_konsoli'] = aerr
                fails += [f'admin: {e}' for e in aerr]
                ctx.close()
        br.close()

    rep['fails'] = fails
    with open(os.path.join(a.out, 'raport_notatki.json'), 'w', encoding='utf-8') as f:
        json.dump(rep, f, ensure_ascii=False, indent=2)
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
