"""Scenariusz „Wejście numerem telefonu + kod grupy” (02.12.2026, D044) — build DEMO, podgląd `?podglad=wejscie`.

Numer i kod zmyślone (podgląd jest publiczny): numer 100 000 001 (kierunkowego 10 nie ma w PL), kod 12345 (pokazany na ekranie).

Sprawdza (scenariusz prowadzącego 19:15 — numer i kod wpisane w GŁÓWNY formularz):
  1. ekran logowania: „Zaloguj się” (Telefon lub e-mail = username, „Hasło — przy pierwszym logowaniu wpisz kod…” =
     current-password, jeden <form>), podpowiedź o odcisku palca, niżej „Logowanie dla orłów” z Google; baner podglądu;
     konto, którego nie ma → „Nie ma takiego konta albo złe hasło” (podgląd nie wpuszcza na słowo);
  2. numer + 5 cyfr w głównym formularzu → „Ustal swoje hasło” (NIE aplikacja); ukryty username, new-password ×2;
  3. imię + nieobowiązkowy e-mail („Bez e-maila nie pomożemy…”), zasady obowiązkowe;
  4. zły kod → czekanie z „Numer albo kod się nie zgadza… Zostało prób: 4”;
  5. drugi raz ten numer → „To konto już jest — zaloguj się swoim hasłem”; złe hasło → odmowa; dobre → czekanie;
  6. dobry kod → aplikacja; ponowne otwarcie linku → ekran logowania, konta z podglądu znikają (pamięć karty);
  7. numer + dobry kod od razu → hasło → imię → zasady → aplikacja;
  8. panel admina (demo): „Kod do grupy” (ustaw, wyłącz) i „Numery telefonów na liście” (dodaj);
  9. 390 px jasny/ciemny + 1280 px bez przewijania w bok, pola ≥ 44 px na telefonie, konsola = 0, zrzuty.

Użycie: python tests/flow_wejscie.py --url http://127.0.0.1:8157/ --out <katalog>
Kod wyjścia: 0 = OK, 1 = błędy (lista w raporcie).
"""
import argparse
import os
import sys

from playwright.sync_api import sync_playwright

TEL = '100 000 001'
KOD = '12345'


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    bledy: list[str] = []

    def ok(cond, msg):
        if not cond:
            bledy.append(msg)
        print(('PASS ' if cond else 'FAIL ') + msg)

    def no_hscroll(pg, gdzie):
        sw, cw = pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
        ok(sw <= cw, f'{gdzie}: bez przewijania w bok ({sw} ≤ {cw})')

    def shot(pg, name):
        pg.screenshot(path=os.path.join(a.out, f'{name}.png'), full_page=True)

    url = a.url.rstrip('/') + '/?podglad=wejscie'
    with sync_playwright() as p:
        br = p.chromium.launch()
        for scheme, width, mobile in (('light', 390, True), ('dark', 390, True), ('light', 1280, False)):
            tag = f'{width}_{scheme}'
            ctx = br.new_context(viewport={'width': width, 'height': 844 if mobile else 900}, is_mobile=mobile, has_touch=mobile, color_scheme=scheme)
            ctx.add_init_script("try{localStorage.setItem('rr_ui_theme_v1', '" + scheme + "')}catch(e){}")
            pg = ctx.new_page()
            errs: list[str] = []
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
            pg.goto(url, wait_until='load')
            pg.wait_for_timeout(800)

            # 1. ekran logowania
            ok(pg.get_by_test_id('podglad').is_visible() and KOD in pg.get_by_test_id('podglad').inner_text(), f'{tag}: baner podglądu z kodem')
            lid, lpw = pg.locator('#login-id'), pg.locator('#login-pass')
            ok(lid.get_attribute('autocomplete') == 'username', f'{tag}: „Telefon lub e-mail” autocomplete=username')
            ok(lpw.get_attribute('autocomplete') == 'current-password', f'{tag}: hasło logowania current-password')
            ok('przy pierwszym logowaniu wpisz kod' in pg.locator('label[for=login-pass]').inner_text(), f'{tag}: etykieta hasła mówi o kodzie przy pierwszym logowaniu')
            ok(pg.evaluate("document.getElementById('login-id').form === document.getElementById('login-pass').form && !!document.getElementById('login-id').form.querySelector('[type=submit]')"),
               f'{tag}: login i hasło w jednym <form> z submitem')
            ok(pg.get_by_text('odciskiem palca').first.is_visible(), f'{tag}: podpowiedź o odcisku palca')
            ok(pg.get_by_role('heading', name='Logowanie dla orłów').is_visible(), f'{tag}: sekcja „Logowanie dla orłów”')
            ok(pg.get_by_role('button', name='Zaloguj przez Google').is_visible(), f'{tag}: Google w sekcji dla orłów')
            y_login = pg.get_by_role('heading', name='Zaloguj się').bounding_box()['y']
            y_orly = pg.get_by_role('heading', name='Logowanie dla orłów').bounding_box()['y']
            ok(y_login < y_orly, f'{tag}: „Zaloguj się” nad „Logowaniem dla orłów”')
            hs = pg.evaluate("[...document.querySelectorAll('input:not([hidden]), button')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height)")
            if mobile:   # 44 px to reguła telefonu (index.css: .tap / pola w @media max-width 1023px)
                ok(min(hs) >= 43.5, f'{tag}: pola i przyciski ≥ 44 px (min {min(hs):.1f})')
            zaloguj = pg.get_by_role('button', name='Zaloguj', exact=True)
            lid.fill('12345'); lpw.fill('cokolwiek1'); zaloguj.click()
            ok(pg.get_by_role('alert').filter(has_text='9 cyfr').is_visible(), f'{tag}: zły login → komunikat o 9 cyfrach')
            # konto, którego nie ma, hasłem → odmowa (podgląd nie wpuszcza „na słowo”)
            lid.fill(TEL); lpw.fill('jakies-haslo'); zaloguj.click()
            ok(pg.get_by_role('alert').filter(has_text='Nie ma takiego konta albo złe hasło').is_visible(), f'{tag}: nieistniejące konto → „Nie ma takiego konta albo złe hasło”')
            no_hscroll(pg, f'{tag} logowanie')
            shot(pg, f'1_logowanie_{tag}')

            # 2. SCENARIUSZ BARTKA (19:15): numer + ZŁY kod w głównym formularzu → ustaw hasło (nie aplikacja!)
            lid.fill(TEL); lpw.fill('11111'); zaloguj.click()
            ok(pg.get_by_role('heading', name='Ustal swoje hasło').is_visible(), f'{tag}: numer + 5 cyfr w głównym formularzu → „Ustal swoje hasło”')
            ok(pg.locator('header').count() == 0, f'{tag}: po numerze + kodzie NIE ma aplikacji')
            ok(pg.locator('#login-pass').input_value() == '' and pg.locator('#login-pass').count() == 1,
               f'{tag}: ADW-6 — formularz logowania został (ukryty), pole hasła wyczyszczone z kodu')
            ok(pg.locator('#first-code').count() == 0 or pg.locator('#first-code').get_attribute('autocomplete') == 'one-time-code', f'{tag}: pole kodu one-time-code')
            hidden_user = pg.locator('form input[name=username][hidden]')
            ok(hidden_user.get_attribute('value') == TEL.replace(' ', '') and hidden_user.get_attribute('autocomplete') == 'username',
               f'{tag}: ukryty username = numer (menedżer haseł)')
            ok(pg.locator('#first-pass').get_attribute('autocomplete') == 'new-password' and pg.locator('#first-pass2').get_attribute('autocomplete') == 'new-password',
               f'{tag}: nowe hasło new-password ×2')
            ok(pg.get_by_text('to nie jest Twoje hasło').is_visible(), f'{tag}: wyjaśnienie, że kod to nie hasło')
            pg.locator('#first-pass').fill('haslo-testowe'); pg.locator('#first-pass2').fill('inne-haslo-x')
            pg.get_by_role('button', name='Załóż konto').click()
            ok(pg.get_by_role('alert').filter(has_text='różnią').is_visible(), f'{tag}: różne hasła → komunikat')
            pg.locator('#first-pass2').fill('haslo-testowe')
            no_hscroll(pg, f'{tag} ustal hasło')
            shot(pg, f'2_ustal_haslo_{tag}')
            pg.get_by_role('button', name='Załóż konto').click()

            # 3. imię + e-mail opcjonalny + zasady
            pg.get_by_role('button', name='Zaczynamy').click()
            pg.locator('#onb-name').fill('Testowa')
            ok(pg.get_by_text('Bez e-maila nie pomożemy, jeśli zapomnisz hasło.').is_visible(), f'{tag}: ostrzeżenie „bez e-maila nie pomożemy”')
            pg.locator('#onb-email').fill('zly-adres')
            ok(pg.get_by_role('button', name='Dalej').is_disabled(), f'{tag}: zły e-mail blokuje „Dalej”')
            pg.locator('#onb-email').fill('')
            ok(pg.get_by_role('button', name='Dalej').is_enabled(), f'{tag}: pusty e-mail dozwolony')
            no_hscroll(pg, f'{tag} imię')
            shot(pg, f'3_imie_{tag}')
            pg.get_by_role('button', name='Dalej').click()
            ok(pg.get_by_role('button', name='Wchodzę').is_disabled(), f'{tag}: bez akceptacji zasad nie wejdzie')
            pg.locator('input[type=checkbox]').check()
            pg.get_by_role('button', name='Wchodzę').click()

            # 4. zły kod → czekanie z komunikatem
            msg = pg.get_by_role('alert').filter(has_text='Numer albo kod się nie zgadza')
            ok(msg.is_visible() and 'Zostało prób: 4' in msg.inner_text(), f'{tag}: zły kod → „Numer albo kod się nie zgadza… Zostało prób: 4”')
            no_hscroll(pg, f'{tag} czekanie')
            shot(pg, f'4_czekanie_zly_kod_{tag}')

            # 5. wyloguj → konto istnieje: numer + kod jeszcze raz → „To konto już jest”; hasłem → wraca do czekania
            pg.get_by_role('button', name='Wyloguj').click()
            lid, lpw = pg.locator('#login-id'), pg.locator('#login-pass')
            lid.fill(TEL); lpw.fill(KOD); pg.get_by_role('button', name='Zaloguj', exact=True).click()
            pg.locator('#first-pass').fill('haslo-drugie'); pg.locator('#first-pass2').fill('haslo-drugie')
            pg.get_by_role('button', name='Załóż konto').click()
            ok(pg.get_by_role('alert').filter(has_text='To konto już jest — zaloguj się swoim hasłem').is_visible(), f'{tag}: drugi raz ten numer → „To konto już jest”')
            ok(pg.get_by_role('alert').filter(has_text='użyj tego samego sposobu (Logowanie dla orłów / e-mail)').is_visible(),
               f'{tag}: „To konto już jest” z podpowiedzią dla kont Google / e-mail')
            shot(pg, f'5_konto_juz_jest_{tag}')
            pg.get_by_role('button', name='Zaloguj się tym numerem').click()
            pg.locator('#login-pass').fill('zle-haslo-1'); pg.get_by_role('button', name='Zaloguj', exact=True).click()
            ok(pg.get_by_role('alert').filter(has_text='Nie ma takiego konta albo złe hasło').is_visible(), f'{tag}: złe hasło do istniejącego konta → odmowa')
            pg.locator('#login-pass').fill('haslo-testowe'); pg.get_by_role('button', name='Zaloguj', exact=True).click()
            ok(pg.locator('#wait-code').count() == 1, f'{tag}: dobre hasło → wraca do czekania (konto z podglądu)')

            # 6. dobry kod → aplikacja; ponowne otwarcie linku → logowanie
            pg.locator('#wait-code').fill(KOD)
            pg.get_by_role('button', name='Wejdź').click()
            pg.wait_for_timeout(1500)
            ok(pg.locator('#wait-code').count() == 0 and pg.locator('header').count() > 0, f'{tag}: dobry kod → aplikacja')
            shot(pg, f'6_w_aplikacji_{tag}')
            pg.wait_for_timeout(10500)
            pg.goto(url, wait_until='load')
            pg.wait_for_timeout(800)
            ok(pg.locator('#login-id').count() == 1 and pg.locator('header').count() == 0, f'{tag}: ponowne otwarcie linku → ekran logowania, nie środek')
            pg.locator('#login-id').fill(TEL); pg.locator('#login-pass').fill('haslo-testowe')
            pg.get_by_role('button', name='Zaloguj', exact=True).click()
            ok(pg.get_by_role('alert').filter(has_text='Nie ma takiego konta').is_visible(), f'{tag}: po przeładowaniu kont z podglądu nie ma (pamięć karty)')

            # 7. pełna ścieżka od razu z DOBRYM kodem (nowa karta): numer + 12345 → hasło → imię → zasady → aplikacja
            pg.goto(url, wait_until='load'); pg.wait_for_timeout(600)
            pg.locator('#login-id').fill('100 000 002'); pg.locator('#login-pass').fill(KOD)
            pg.get_by_role('button', name='Zaloguj', exact=True).click()
            pg.locator('#first-pass').fill('haslo-testowe'); pg.locator('#first-pass2').fill('haslo-testowe')
            pg.get_by_role('button', name='Załóż konto').click()
            ok(pg.get_by_role('button', name='Zaczynamy').is_visible(), f'{tag}: dobry kod → najpierw okno imienia/zasad, nie aplikacja')
            pg.get_by_role('button', name='Zaczynamy').click()
            pg.locator('#onb-name').fill('Druga'); pg.get_by_role('button', name='Dalej').click()
            pg.locator('input[type=checkbox]').check(); pg.get_by_role('button', name='Wchodzę').click()
            pg.wait_for_timeout(1500)
            ok(pg.locator('header').count() > 0, f'{tag}: numer + dobry kod → po zasadach aplikacja')
            ok(not errs, f'{tag}: konsola/pageerror = 0 {errs[:3]}')
            ctx.close()

        # 8. panel admina (demo, widok admina)
        for scheme in ('light', 'dark'):
            ctx = br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, color_scheme=scheme)
            ctx.add_init_script("try{localStorage.setItem('terapia_demo_view','admin');localStorage.setItem('terapia_consent_v1', JSON.stringify({version:'2026-10-08',at:new Date().toISOString()}));"
                                "localStorage.setItem('terapia_profile_v1', JSON.stringify({pseudonym:'Tester'}));"
                                "localStorage.setItem('rr_ui_theme_v1', '" + scheme + "')}catch(e){}")
            pg = ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.on('console', lambda m: errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
            pg.goto(a.url, wait_until='load')
            pg.wait_for_timeout(1500)
            h = pg.get_by_role('heading', name='Kod do grupy')
            ok(h.count() == 1, f'admin_{scheme}: sekcja „Kod do grupy” w panelu admina')
            if h.count():
                pg.evaluate("document.getElementById('kod-h').closest('[id^=panel-]')?.scrollIntoView()")
                pg.wait_for_timeout(500)
                form = pg.locator('form[aria-labelledby=kod-h]')
                form.get_by_label('Nowy kod grupy (5 cyfr)').fill(KOD)
                form.get_by_role('button', name='Ustaw nowy kod').evaluate('b => b.click()')
                ok(pg.get_by_text('Kod ustawiony, ważny do').is_visible(), f'admin_{scheme}: ustawienie kodu → komunikat')
                ok(pg.get_by_text('Kod działa — ważny do').is_visible(), f'admin_{scheme}: stan „Kod działa”')
                ok(form.get_by_label('Nowy kod grupy (5 cyfr)').input_value() == '', f'admin_{scheme}: pole kodu wyczyszczone po zapisie')
                pg.get_by_label('Numer telefonu do listy').fill(TEL)
                pg.get_by_label('Podpis dla Ciebie').fill('Testowa')
                pg.get_by_role('button', name='Dodaj', exact=True).first.evaluate('b => b.click()')
                ok(pg.get_by_text('+48 100 000 001').first.is_visible(), f'admin_{scheme}: numer dodany do listy')
                no_hscroll(pg, f'admin_{scheme}')
                pg.locator('form[aria-labelledby=kod-h]').screenshot(path=os.path.join(a.out, f'7_admin_kod_{scheme}.png'))
                pg.get_by_text('Numery telefonów na liście').locator('xpath=ancestor::div[1]').screenshot(path=os.path.join(a.out, f'8_admin_numery_{scheme}.png'))
                pg.once('dialog', lambda d: d.accept())
                form.get_by_role('button', name='Wyłącz kod').evaluate('b => b.click()')
                pg.wait_for_timeout(300)
                ok(pg.get_by_text('Kod wyłączony').first.is_visible(), f'admin_{scheme}: wyłączenie kodu')
            ok(not errs, f'admin_{scheme}: konsola/pageerror = 0 {errs[:3]}')
            ctx.close()
        br.close()

    print(f"\n{'OK' if not bledy else 'BŁĘDY: ' + str(len(bledy))}")
    for b in bledy:
        print(' -', b)
    return 1 if bledy else 0


if __name__ == '__main__':
    sys.exit(main())
