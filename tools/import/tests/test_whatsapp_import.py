# PATH: tools/import/tests/test_whatsapp_import.py | REQ-ID: TERAPIA-IMPORT-06-T
"""Testy importu WhatsApp na SYNTETYCZNYM eksporcie (zmyślone treści, numery 48 10x… — kierunkowego 10 nie ma w Polsce).
Uruchom: python -m unittest discover -s tools/import/tests -v   (albo pytest, jeśli jest)."""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import whatsapp_import as wi  # noqa: E402

import os  # noqa: E402
os.environ['TERAPIA_SUPABASE_TOKEN'] = 'atrapa'   # testy nigdy nie sięgają do sejfu ani do żywej bazy

PROW = '+48 100 000 001'      # „prowadząca” (najwięcej PDF-ów)
OSOBA = '+48 100 000 002'
OSOBA2 = '+48 100 000 003'


def jpeg(kolor=(200, 30, 30), gps=True, orientacja: int | None = None, rozmiar=(64, 48)) -> bytes:
    import random
    from PIL import Image
    im = Image.new('RGB', rozmiar, kolor)
    los = random.Random(sum(kolor))          # wzór zależny od koloru — różne obrazy mają różny „odcisk” (dHash)
    for x in range(rozmiar[0]):
        for y in range(rozmiar[1]):
            if los.random() < 0.5:
                im.putpixel((x, y), tuple(255 - c for c in kolor))
    ex = Image.Exif()
    if gps:
        ex[0x8825] = {1: 'N', 2: (54.0, 21.0, 0.0), 3: 'E', 4: (18.0, 39.0, 0.0)}
    ex[0x010F] = 'AparatTestowy'
    if orientacja:
        ex[0x0112] = orientacja
    b = io.BytesIO()
    im.save(b, 'JPEG', exif=ex.tobytes(), quality=90)
    return b.getvalue()


def pdf(tekst: str) -> bytes:
    import fitz
    d = fitz.open()
    p = d.new_page()
    p.insert_text((50, 72), tekst, fontsize=10)
    out = d.tobytes()
    d.close()
    return out


TEKST_A = 'Zmyślony materiał testowy o asertywności i granicach w rozmowie z drugim człowiekiem numer jeden ' * 3
TEKST_C = 'Trzeci zmyślony dokument z listą pytań do zastanowienia się przed kolejnym spotkaniem grupy ' * 3
TEKST_B = 'Inny zmyślony tekst pracy domowej opisujący ćwiczenie oddechowe na cały tydzień spokojnie ' * 3


def eksport(linie: list[str], pliki: dict[str, bytes]) -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w') as z:
        z.writestr('Czat WhatsApp z Grupa Testowa.txt', '\n'.join(linie) + '\n')
        for n, d in pliki.items():
            z.writestr(n, d)
    return b.getvalue()


# wtorki: 03.11, 10.11, 17.11, 24.11, 01.12.2026
LINIE_1 = [
    '4.05.2026, 21:37 - Wiadomości i połączenia są w pełni zaszyfrowane.',
    f'4.05.2026, 21:40 - {PROW}: stara wiadomość poza zakresem',
    f'3.11.2026, 18:05 - {PROW}: IMG-20261103-WA0001.jpg (załączony plik)',
    f'3.11.2026, 18:05 - {OSOBA}: IMG-20261103-WA0002.jpg (załączony plik)',   # ten sam obraz drugi raz
    f'3.11.2026, 19:30 - {PROW}: praca na wtorek.pdf (załączony plik)',
    'opis w drugiej linii',
    f'4.11.2026, 08:00 - {OSOBA}: Polecam https://youtu.be/abcDEF12345?si=xyz i jeszcze www',
    f'4.11.2026, 08:01 - {OSOBA2}: to samo: https://www.youtube.com/watch?v=abcDEF12345&feature=share',
    f'5.11.2026, 10:00 - {OSOBA}: Ta wiadomość została usunięta',
    f'6.11.2026, 10:00 - {OSOBA}: IMG-20261106-WA0003.jpg (załączony plik)',
    'zdjęcie z wycieczki',
    f'6.11.2026, 10:01 - {OSOBA}: IMG-20261106-WA0004.jpg (załączony plik)',     # piątek → do decyzji
    f'10.11.2026, 17:00 - {OSOBA2}: VID-20261110-WA0005.mp4 (załączony plik)',
    f'10.11.2026, 17:10 - {OSOBA2}: <Pominięto multimedia>',
    f'10.11.2026, 17:20 - {OSOBA}: zwykła rozmowa <Ta wiadomość była edytowana>',
    f'10.11.2026, 17:21 - {OSOBA}: zwykła rozmowa',
    f'10.11.2026, 17:21 - {OSOBA}: zwykła rozmowa',                         # drugie wystąpienie w tej samej minucie
    f'10.11.2026, 18:00 - {OSOBA}: kopia lektury.pdf (załączony plik)',
    f'11.11.2026, 09:00 - {PROW}: https://chat.whatsapp.com/ZAPROSZENIE123 dołączcie',
    f'11.11.2026, 09:05 - {OSOBA2}: STK-20261111-WA0006.webp (załączony plik)',
    f'24.11.2026, 19:00 - {PROW}: druga praca.pdf (załączony plik)',
]


class Wspolne(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.pryw = Path(self.tmp.name) / 'prywatne'
        (self.pryw / 'whatsapp' / 'zip').mkdir(parents=True)
        # „to, co już jest w aplikacji”: oryginał PDF-a sprzed OCR9 + zdjęcie tablicy z innego importu
        orig = self.pryw / 'zrodla_ocr9' / 'oryginaly'
        orig.mkdir(parents=True)
        self.znany_pdf = pdf(TEKST_A)
        (orig / '11111111-2222-4333-8444-555555555555.pdf').write_bytes(self.znany_pdf)
        self.zdj_wyc = jpeg((10, 120, 10))
        self.zdj_tab = jpeg((200, 30, 30))
        self.pliki = {
            'IMG-20261103-WA0001.jpg': self.zdj_tab,
            'IMG-20261103-WA0002.jpg': self.zdj_tab,
            'praca na wtorek.pdf': pdf(TEKST_B),
            'IMG-20261106-WA0003.jpg': self.zdj_wyc,
            'IMG-20261106-WA0004.jpg': jpeg((10, 10, 200)),
            'VID-20261110-WA0005.mp4': b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64,
            'kopia lektury.pdf': self.znany_pdf,
            'druga praca.pdf': pdf(TEKST_C),
            'STK-20261111-WA0006.webp': b'RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00' + b'\x00' * 14,
        }

    def tearDown(self):
        self.tmp.cleanup()

    def bieg(self, linie, pliki=None, od='2026-10-02', nazwa='e1.zip'):
        zp = self.pryw / 'whatsapp' / 'zip' / nazwa
        zp.write_bytes(eksport(linie, self.pliki if pliki is None else pliki))
        return wi.zbuduj(zp, self.pryw, dt.date.fromisoformat(od), ocr9=self.ocr9)

    def ocr9(self, wej: Path) -> Path:
        """Atrapa OCR9: kopia tego samego PDF-a z dopiskiem (inne bajty) — prawdziwy OCR9 w testach nie startuje."""
        self.ocr9_wywolan = getattr(self, 'ocr9_wywolan', 0) + 1
        out = wej.with_name(wej.stem + '_ocr9_tomek.pdf')
        out.write_bytes(wej.read_bytes() + b'\n%ocr9\n')
        return out


class TestParser(unittest.TestCase):
    def test_formaty_i_znaczniki(self):
        t = '\n'.join([
            '﻿04.05.2026, 21:37 - +48 100 000 002: pierwsza',
            'ciąg dalszy',
            '[05.05.2026, 09:01:02] ~ Ktoś: <załączono: PHOTO-2026-05-05.jpg>',
            '5/13/26, 9:05 PM - +48 100 000 003: am/pm i miesiąc pierwszy',
            '4.05.2026, 21:40 - ‎+48 100 000 002 dodał(a) użytkownika ~ X.',
            '4.05.2026, 21:41 - +48 100 000 002: Ta wiadomość została usunięta',
            '4.05.2026, 21:42 - +48 100 000 002: <Pominięto multimedia>',
        ])
        w = wi.parsuj(t)
        self.assertEqual(len(w), 6)
        self.assertEqual(w[0].tresc, 'pierwsza\nciąg dalszy')
        self.assertEqual(w[1].plik, 'PHOTO-2026-05-05.jpg')
        self.assertEqual(w[1].czas, dt.datetime(2026, 5, 5, 9, 1, 2))
        self.assertEqual(w[2].czas, dt.datetime(2026, 5, 13, 21, 5))   # 13 > 12 → miesiąc/dzień
        self.assertTrue(w[3].systemowa)
        self.assertTrue(w[4].usunieta)
        self.assertTrue(w[5].brak_mediow)

    def test_numer_jak_w_0017(self):
        k1, n1 = wi.klucz_nadawcy('‪+48 100 000 002‬')
        k2, n2 = wi.klucz_nadawcy('100 000 002')
        self.assertEqual((n1, n2), ('48100000002', '48100000002'))
        self.assertEqual(k1, k2)
        self.assertNotIn('100000002', k1)   # klucz = skrót, nie numer

    def test_id_stabilne_i_media_bez_mediow(self):
        a = wi.parsuj('3.11.2026, 18:05 - +48 100 000 001: IMG-1.jpg (załączony plik)')[0].id
        b = wi.parsuj('3.11.2026, 18:05 - +48 100 000 001: <Pominięto multimedia>')[0].id
        self.assertEqual(a, b)

    def test_url(self):
        self.assertEqual(wi.normalizuj_url('http://youtu.be/abc?si=1'), 'https://youtube.com/watch?v=abc')
        self.assertEqual(wi.normalizuj_url('https://www.Example.com/a/?utm_source=x&b=2#f'), 'https://example.com/a?b=2')
        self.assertTrue(wi.prywatny_link('https://chat.whatsapp.com/X'))
        self.assertEqual(wi.rodzaj_linku('https://open.spotify.com/episode/1')[:2], ('audio', 'podcast'))

    def test_opis_bez_danych(self):
        o = wi.opis_bez_danych('Zadzwoń 100 000 002 albo a.b@x.pl @Ktoś https://x.pl/y fajny wykład')
        self.assertNotIn('100', o)
        self.assertNotIn('@', o)
        self.assertNotIn('http', o)
        self.assertIn('fajny wykład', o)


class TestObrazy(unittest.TestCase):
    def test_exif_gps_usuniety_bez_kompresji(self):
        z = jpeg()
        self.assertTrue(wi.ma_gps(z))
        c, bylo = wi.czysty_obraz(z, '.jpg')
        self.assertTrue(bylo)
        self.assertFalse(wi.ma_gps(c))
        self.assertNotIn(b'Exif\x00\x00', c)
        self.assertNotIn(b'AparatTestowy', c)
        from PIL import Image
        self.assertEqual(Image.open(io.BytesIO(c)).size, (64, 48))
        self.assertEqual(c[c.index(b'\xff\xda'):], z[z.index(b'\xff\xda'):])   # dane obrazu bez zmian (bezstratnie)

    def test_obrot_z_exif_zachowany(self):
        z = jpeg(orientacja=6, rozmiar=(64, 48))
        c, _ = wi.czysty_obraz(z, '.jpg')
        from PIL import Image
        self.assertEqual(Image.open(io.BytesIO(c)).size, (48, 64))
        self.assertNotIn(b'Exif\x00\x00', c)

    def test_webp_bez_exif(self):
        from PIL import Image
        im = Image.new('RGB', (8, 8), (1, 2, 3))
        ex = Image.Exif()
        ex[0x010F] = 'AparatTestowy'
        b = io.BytesIO()
        im.save(b, 'WEBP', exif=ex.tobytes())
        c, bylo = wi.czysty_obraz(b.getvalue(), '.webp')
        self.assertTrue(bylo)
        self.assertNotIn(b'AparatTestowy', c)
        self.assertEqual(Image.open(io.BytesIO(c)).size, (8, 8))


class TestImport(Wspolne):
    def test_suchy_bieg_liczby(self):
        r = self.bieg(LINIE_1)
        W, Z, P, L = r['wiadomosci'], r['zdjecia'], r['pdf'], r['linki']
        self.assertEqual(W['poza_zakresem'], 2)
        self.assertEqual(W['usuniete_pominiete'], 1)
        self.assertEqual(Z['do_zajec'], 3)                 # 03.11 + piątek 06.11 → najbliższe poprzednie (03.11)
        self.assertEqual(Z['duplikat_w_eksporcie'], 1)     # ten sam obraz od drugiej osoby
        self.assertEqual(Z.get('do_decyzji', 0), 0)
        self.assertEqual(r['zdjecia_per_zajecia'], {'2026-11-03': 3})
        self.assertEqual(Z['gps_usuniety'], 4)
        self.assertEqual(P.get('istniejacy_juz_ocr9', 0), 0)
        self.assertEqual(P['istniejacy_do_podmiany_ocr9'], 1)   # oryginał bez `_ocr9.pdf` obok → plan podmiany
        self.assertEqual(P['praca_domowa'], 2)
        self.assertEqual(P['duplikat_md5'], 1)             # kopia oryginału sprzed OCR9
        self.assertEqual(r['filmy']['pominiete_swiadomie'], 1)
        self.assertEqual(r['inne_pliki']['naklejki_pominiete'], 1)
        self.assertEqual(L['nowe'], 1)                     # youtu.be i youtube.com = ten sam film
        self.assertEqual(L['duplikat'], 1)
        self.assertEqual(L['pominiete_prywatne'], 1)
        man = json.loads((self.pryw / 'whatsapp' / 'paczka' / 'manifest.json').read_text(encoding='utf-8'))
        hw = sorted(man['prace_domowe'], key=lambda x: x['given'])[0]
        self.assertEqual((hw['given'], hw['due']), ('2026-11-03', '2026-11-10'))
        self.assertEqual(man['zdjecia_zajec'][0]['path'][:28], 'admin/zajecia/2026-11-03/wa-')
        self.assertEqual(man['linki'][0]['url'], 'https://youtube.com/watch?v=abcDEF12345')
        self.assertEqual(man['linki'][0]['data_zajec'], '2026-11-03')
        for it in man['zdjecia_zajec'] + man['zdjecia_do_decyzji']:
            self.assertFalse(wi.ma_gps((self.pryw / 'whatsapp' / 'paczka' / it['plik']).read_bytes()))

    def test_idempotencja_ten_sam_zip(self):
        self.bieg(LINIE_1)
        r = self.bieg(LINIE_1)
        self.assertEqual(r['wiadomosci'].get('nowe', 0), 0)
        self.assertEqual(r['linki'].get('nowe', 0), 0)
        self.assertEqual(r['filmy'].get('pominiete_swiadomie', 0), 0)   # film pamiętany jako świadomie pominięty

    def test_nowszy_zip_tylko_nowe(self):
        self.bieg(LINIE_1)
        dopisane = LINIE_1 + [
            f'17.11.2026, 18:30 - {PROW}: IMG-20261117-WA0007.jpg (załączony plik)',
            f'17.11.2026, 18:31 - {OSOBA}: zwykła rozmowa',
        ]
        pliki = dict(self.pliki, **{'IMG-20261117-WA0007.jpg': jpeg((240, 240, 0))})
        r = self.bieg(dopisane, pliki, nazwa='e2.zip')
        self.assertEqual(r['wiadomosci']['nowe'], 2)
        self.assertEqual(r['zdjecia']['do_zajec'], 1)
        self.assertEqual(r['pdf'].get('razem', 0), 0)
        self.assertEqual(r['linki'].get('nowe', 0), 0)

    def test_poszerzenie_zakresu(self):
        self.bieg(LINIE_1)
        r = self.bieg(LINIE_1, od='2026-05-04')
        self.assertEqual(r['wiadomosci']['nowe'], 2)       # dopiero teraz dwie stare (systemowa + zwykła)
        self.assertEqual(r['wiadomosci'].get('poza_zakresem', 0), 0)

    def test_duplikat_po_tresci_po_ocr(self):
        # w Storage jest wersja po OCR9 (inne bajty), lokalnie tylko ona — WhatsApp ma „oryginał” z tym samym tekstem
        (self.pryw / 'zrodla_ocr9' / 'oryginaly' / '11111111-2222-4333-8444-555555555555.pdf').unlink()
        (self.pryw / 'zrodla_ocr9' / 'oryginaly' / '11111111-2222-4333-8444-555555555555_ocr9.pdf').write_bytes(pdf(TEKST_A + ' '))
        r = self.bieg(LINIE_1)
        self.assertEqual(r['pdf'].get('duplikat_tresc', 0), 1)
        self.assertEqual(r['pdf'].get('duplikat_md5', 0), 0)

    def test_podobne_zdjecie_juz_wgrane(self):
        (self.pryw / 'stare.jpg').write_bytes(jpeg((200, 30, 30), gps=False))   # inne bajty, ten sam obraz
        r = self.bieg(LINIE_1)
        self.assertEqual(r['zdjecia'].get('duplikat_istniejacy_podobny', 0) + r['zdjecia'].get('duplikat_istniejacy_md5', 0), 1)
        self.assertEqual(r['zdjecia'].get('do_zajec', 0), 2)

    def test_nic_z_tresci_w_raporcie(self):
        r = self.bieg(LINIE_1)
        s = json.dumps(r, ensure_ascii=False)
        for zakazane in ('100 000', '48100', 'rozmowa', 'wycieczki', 'Polecam', 'praca na wtorek', 'youtube'):
            self.assertNotIn(zakazane, s)
        rej = (self.pryw / 'whatsapp' / 'rejestr.json').read_text(encoding='utf-8')
        for zakazane in ('100 000', '48100000', 'rozmowa', 'wycieczki', 'Polecam'):
            self.assertNotIn(zakazane, rej)

    def test_konfig_prowadzaca_skrot(self):
        self.bieg(LINIE_1)
        k = json.loads((self.pryw / 'whatsapp' / 'konfig.json').read_text(encoding='utf-8'))
        self.assertEqual(k['prowadzaca'], wi.klucz_nadawcy(PROW)[0])
        self.assertNotIn('100', json.dumps(k))


class TestHarmonogram(unittest.TestCase):
    def test_zdjecie(self):
        h = wi.Harmonogram()
        self.assertEqual(h.zajecia_dla_zdjecia(dt.datetime(2026, 11, 3, 18, 0)), dt.date(2026, 11, 3))
        self.assertIsNone(h.zajecia_dla_zdjecia(dt.datetime(2026, 11, 3, 10, 0)))   # przed zajęciami
        self.assertEqual(h.zajecia_dla_zdjecia(dt.datetime(2026, 11, 5, 10, 0)), dt.date(2026, 11, 3))
        self.assertIsNone(h.zajecia_dla_zdjecia(dt.datetime(2026, 11, 6, 10, 0)))
        h2 = wi.Harmonogram(daty=[dt.date(2026, 11, 4)])                              # zajęcia przeniesione na środę
        self.assertEqual(h2.zajecia_dla_zdjecia(dt.datetime(2026, 11, 5, 10, 0)), dt.date(2026, 11, 4))

    def test_domyslne_od(self):
        self.assertEqual(wi._domyslne_od(dt.date(2026, 12, 2)), dt.date(2026, 10, 2))
        self.assertEqual(wi._domyslne_od(dt.date(2026, 4, 30)), dt.date(2026, 2, 28))
        self.assertEqual(wi._domyslne_od(dt.date(2026, 1, 15)), dt.date(2025, 11, 15))


if __name__ == '__main__':
    unittest.main()


class TestNazwyNfdIWgrywanie(Wspolne):
    def test_nazwa_pliku_nfd_w_zip(self):
        import unicodedata
        nfc = 'praca na wtorek.pdf'.replace('wtorek', 'środę')
        linie = [f'3.11.2026, 19:30 - {PROW}: {nfc} (załączony plik)']
        r = self.bieg(linie, {unicodedata.normalize('NFD', nfc): pdf(TEKST_B)})
        self.assertEqual(r['pdf']['razem'], 1)
        self.assertNotIn('inne_pliki', {k for k, v in r.items() if v})

    def test_wgrywanie_bez_zgody_odmawia(self):
        self.assertEqual(wi.main(['--prywatne', str(self.pryw), '--wgraj']), 2)

    def test_wgrywanie_idempotentne_na_atrapie(self):
        """Tryb wgrywania na ATRAPIE API (bez sieci): drugi bieg nic nie dodaje; brak zajęć = propozycja, nie tworzenie."""
        self.bieg(LINIE_1)
        import wgraj_archiwum as w
        baza = {'meetings': [{'id': 'm1', 'starts_at': '2026-11-03T15:30:00+00:00'},
                             {'id': 'm2', 'starts_at': '2026-11-10T15:30:00+00:00'}],
                'materials': [], 'meeting_photos': [], 'homework': [], 'archive_items': []}
        storage: set = set()

        def http(method, url, headers, data=None, timeout=180):
            if '/storage/v1/object/' in url:
                key = url.split('/storage/v1/object/')[1]
                if key in storage:
                    return 409, 'Duplicate'
                storage.add(key)
                return 200, {}
            tab = url.split('/rest/v1/')[1].split('?')[0]
            if method == 'GET':
                return 200, list(baza[tab])
            row = json.loads(data)
            row['id'] = f'{tab}-{len(baza[tab]) + 1}'
            baza[tab].append(row)
            return 201, [row]

        stare = (w._http, w.secret_key)
        w._http, w.secret_key = http, (lambda ref: 'atrapa')
        try:
            r1 = wi.wgraj(self.pryw, 'atrapa', podmien=lambda sc, pr: True)
            n1 = {k: len(v) for k, v in baza.items()}
            r2 = wi.wgraj(self.pryw, 'atrapa', podmien=lambda sc, pr: True)
        finally:
            w._http, w.secret_key = stare
        self.assertEqual(n1['meeting_photos'], 3)
        self.assertEqual(n1['homework'], 1)                     # 03.11 → 10.11; druga praca (24.11) czeka na zajęcia
        self.assertEqual(n1['materials'], 2 + 1)                # 2 PDF prac + 1 link
        self.assertEqual({k: len(v) for k, v in baza.items()}, n1)   # drugi bieg: nic nowego
        self.assertEqual(r1['praca_domowa_czeka_na_nastepne_zajecia'], 1)   # 24.11 → 10.11 (z bazy), brak następnych
        self.assertEqual(sum(v for k, v in r2.items() if k not in ('brak_zajec_w_bazie', 'praca_domowa_czeka_na_nastepne_zajecia')), 0)
        hw = baza['homework'][0]
        self.assertEqual((hw['given_meeting'], hw['due_meeting']), ('m1', 'm2'))
        self.assertTrue(hw['material_id'].startswith('materials-'))
        self.assertTrue(hw['archive_item_id'].startswith('archive_items-'))   # wersja w czytniku
        self.assertEqual(n1['archive_items'], 2)


class TestOcr9(Wspolne):
    def test_gotowy_ocr9_po_md5_i_bez_ponownego_ocr(self):
        oryg = pdf(TEKST_B)
        d = self.pryw / 'whatsapp' / 'ocr9'
        d.mkdir(parents=True)
        (d / 'recznie.pdf').write_bytes(oryg)
        (d / 'recznie_ocr9.pdf').write_bytes(pdf(TEKST_B + ' po ocr lokalnym'))
        (d / 'recznie_ocr9_tomek.pdf').write_bytes(pdf(TEKST_B + ' po ocr'))
        r = self.bieg([f'3.11.2026, 19:30 - {PROW}: a.pdf (załączony plik)', f'3.11.2026, 19:31 - {PROW}: b.pdf (załączony plik)'],
                      {'a.pdf': oryg, 'b.pdf': pdf(TEKST_C)})
        self.assertEqual(r['pdf']['ocr9_gotowy'], 1)
        self.assertEqual(r['pdf']['ocr9_wykonany'], 1)
        self.assertEqual(self.ocr9_wywolan, 1)
        man = json.loads((self.pryw / 'whatsapp' / 'paczka' / 'manifest.json').read_text(encoding='utf-8'))
        a = [m for m in man['materialy'] if m['md5'] == hashlib.md5(oryg).hexdigest()][0]
        spak = (self.pryw / 'whatsapp' / 'paczka' / a['plik']).read_bytes()
        self.assertEqual(spak, (d / 'recznie_ocr9_tomek.pdf').read_bytes())   # w paczce wersja zdalna (Tomek)
        por = r['ocr9_porownanie'][0]
        self.assertEqual(set(por), {'znaki_zdalny', 'znaki_lokalny'})
        self.assertTrue(por['znaki_lokalny'] > 0 and por['znaki_zdalny'] > 0)

    def test_ocr_bokiem_do_sprawdzenia(self):
        self.assertLess(wi.jakosc_tekstu(pdf('xq7 zzk3 b9rt pqw7 ##$ 0x1f ' * 20))[1], 0.6)
        self.assertGreater(wi.jakosc_tekstu(pdf(TEKST_A))[1], 0.6)


class TestOcr9Kanon(Wspolne):
    def test_tylko_lokalna_wersja_a_kanon_zdalny_uruchamia_zdalny(self):
        oryg = pdf(TEKST_B)
        d = self.pryw / 'whatsapp' / 'ocr9'
        d.mkdir(parents=True)
        (d / 'x.pdf').write_bytes(oryg)
        (d / 'x_ocr9.pdf').write_bytes(pdf(TEKST_B + ' lokalnie'))
        r = self.bieg([f'3.11.2026, 19:30 - {PROW}: a.pdf (załączony plik)', f'3.11.2026, 19:31 - {PROW}: b.pdf (załączony plik)'],
                      {'a.pdf': oryg, 'b.pdf': pdf(TEKST_C)})
        self.assertEqual(self.ocr9_wywolan, 2)
        self.assertTrue((d / 'x_ocr9_tomek.pdf').is_file())
        self.assertEqual(len(r['ocr9_porownanie']), 1)


class TestJuzWAplikacji(Wspolne):
    def test_pdf_i_praca_z_konfiguracji_pomijane(self):
        oryg = pdf(TEKST_B)
        (self.pryw / 'whatsapp' / 'konfig.json').write_text(json.dumps({'juz_w_aplikacji': [
            {'md5': hashlib.md5(oryg).hexdigest(), 'storage': 'admin/archiwum/lektury/x/oryginal-ocr9.pdf', 'praca_domowa': True}]}),
            encoding='utf-8')
        r = self.bieg([f'3.11.2026, 19:30 - {PROW}: a.pdf (załączony plik)', f'3.11.2026, 19:31 - {PROW}: b.pdf (załączony plik)'],
                      {'a.pdf': oryg, 'b.pdf': pdf(TEKST_C)})
        self.assertEqual(r['pdf']['juz_w_aplikacji'], 1)
        self.assertEqual(r['pdf']['praca_domowa_juz_w_aplikacji'], 1)
        self.assertEqual(r['pdf']['praca_domowa'], 1)            # tylko b.pdf
        self.assertEqual(self.ocr9_wywolan, 1)                    # a.pdf nie idzie do OCR9

    def test_wgrywanie_nie_dubluje_pracy_tych_zajec(self):
        self.bieg([f'3.11.2026, 19:30 - {PROW}: lektura.pdf (załączony plik)', f'3.11.2026, 19:31 - {PROW}: inna.pdf (załączony plik)'],
                  {'lektura.pdf': pdf(TEKST_B), 'inna.pdf': pdf(TEKST_C)})
        import wgraj_archiwum as w
        baza = {'meetings': [{'id': 'm1', 'starts_at': '2026-11-03T15:30:00+00:00'},
                             {'id': 'm2', 'starts_at': '2026-11-10T15:30:00+00:00'}],
                'materials': [], 'meeting_photos': [], 'archive_items': [],
                'homework': [{'given_meeting': 'm1', 'title': 'Praca domowa: Lektura', 'material_id': None,
                              'archive_item_id': 'a1'}]}

        def http(method, url, headers, data=None, timeout=180):
            if '/storage/v1/object/' in url:
                return 200, {}
            tab = url.split('/rest/v1/')[1].split('?')[0]
            if method == 'GET':
                return 200, list(baza[tab])
            row = json.loads(data)
            row['id'] = f'{tab}-{len(baza[tab]) + 1}'
            baza[tab].append(row)
            return 201, [row]

        stare = (w._http, w.secret_key)
        w._http, w.secret_key = http, (lambda ref: 'atrapa')
        try:
            r = wi.wgraj(self.pryw, 'atrapa', podmien=lambda sc, pr: True)
        finally:
            w._http, w.secret_key = stare
        self.assertEqual(len(baza['homework']), 2)                # „lektura” była (po tytule) — dodana tylko „inna”
        self.assertEqual(r['praca_domowa_juz_w_aplikacji'], 1)



def pdf_z_ukladem(strony: list[list[tuple[str, float, bool]]]) -> bytes:
    """PDF z liniami (tekst, rozmiar, pogrubiona) — do testu wersji czytnika."""
    import fitz
    d = fitz.open()
    for linie in strony:
        p = d.new_page()
        y = 60
        for tekst, roz, bold in linie:
            p.insert_text((50, y), tekst, fontsize=roz, fontname='hebo' if bold else 'helv')
            y += roz + 8
    out = d.tobytes()
    d.close()
    return out


class TestCzytnik(unittest.TestCase):
    def test_lektura_z_pdf(self):
        stopka = ('Poradnik grupy testowej www.przyklad.pl', 8, False)
        data = pdf_z_ukladem([
            [('PIERWSZY ROZDZIAL', 18, True), ('Zwykly akapit tekstu o oddychaniu i spokoju w trudnych', 11, False),
             ('chwilach dnia codziennego.', 11, False), ('1', 9, False), stopka],
            [('Drugi rozdzial', 18, True), ('- pierwszy punkt listy', 11, False), ('- drugi punkt listy', 11, False),
             ('Strona 2 z 2', 9, False), stopka],
        ])
        sek, znaki = wi.lektura_z_pdf(data, 'Tytul')
        self.assertEqual([x['title'] for x in sek], ['Pierwszy rozdzial', 'Drugi rozdzial'])
        tekst = json.dumps(sek, ensure_ascii=False)
        for zakazane in ('www.', 'Poradnik grupy', 'Strona 2', '"1"', 'ROZDZIAL'):
            self.assertNotIn(zakazane, tekst)
        self.assertEqual(sek[1]['blocks'][0], {'t': 'ul', 'items': ['pierwszy punkt listy', 'drugi punkt listy']})
        self.assertGreater(znaki, 50)

    def test_wersaliki_w_srodku_zdania(self):
        self.assertEqual(wi._zdanie('To jest BARDZO ważne. UWAGA na DDA'), 'To jest bardzo ważne. Uwaga na DDA')

    def test_slug(self):
        self.assertRegex(wi.slug_lektury('Ćwiczenie: ŁAGODNOŚĆ (1)', 'abcdef123'), r'^[a-z0-9-]{1,80}$')


class TestCzytnikIPodmiana(Wspolne):
    def test_nowy_pdf_dostaje_lekture_a_praca_wskazuje_obie(self):
        r = self.bieg(LINIE_1)
        self.assertEqual(r['lektury']['nowe'], 2)
        self.assertEqual(len(r['lektury_mp3']), 2)
        man = json.loads((self.pryw / 'whatsapp' / 'paczka' / 'manifest.json').read_text(encoding='utf-8'))
        sl = {x['slug'] for x in man['lektury']}
        for hw in man['prace_domowe']:
            if not hw['material'].get('istniejacy'):
                self.assertIn(hw['material']['lektura_slug'], sl)
        self.assertEqual(len(man['podmiany_ocr9']), 1)
        self.assertIn('--podmien --zdalnie', man['podmiany_ocr9'][0]['polecenie'])

    def test_istniejacy_po_ocr9_bez_podmiany(self):
        orig = self.pryw / 'zrodla_ocr9' / 'oryginaly'
        (orig / '11111111-2222-4333-8444-555555555555_ocr9.pdf').write_bytes(pdf(TEKST_A + ' x'))
        r = self.bieg(LINIE_1)
        self.assertEqual(r['pdf']['istniejacy_juz_ocr9'], 1)
        self.assertEqual(r['pdf'].get('istniejacy_do_podmiany_ocr9', 0), 0)

    def test_odwolane_zajecia_i_wgranie_lektury(self):
        (self.pryw / 'whatsapp' / 'konfig.json').write_text(json.dumps({'zajecia': {'odwolane': ['2026-11-03']}}), encoding='utf-8')
        r = self.bieg(LINIE_1)
        self.assertNotIn('2026-11-03', r['zdjecia_per_zajecia'])   # odwołane → najbliższe wcześniejsze (27.10)
        self.assertEqual(r['zdjecia_per_zajecia'].get('2026-10-27'), 3)
