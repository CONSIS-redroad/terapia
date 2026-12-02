# PATH: tools/import/whatsapp_import.py | REQ-ID: TERAPIA-IMPORT-06
"""Eksport czatu WhatsApp grupy → paczka do aplikacji TERAPIA (D045). Wielokrotnego użytku: dogrywa TYLKO nowe.

Prowadzący 02.12.2026: aplikacja ma zastąpić grupę WhatsApp, więc to, co ważne z grupy, ma być w aplikacji — ale NIE jako
kopia czatu 1:1. Priorytety (19:13–19:14):
  1. ZDJĘCIA (głównie tablice z zajęć) → `meeting_photos` zajęć, po których je wysłano (ten sam dzień po rozpoczęciu
     albo do 2 dni później). Bez pasujących zajęć → `do_decyzji/` (nie do czatu). Duplikaty (sha256 / podobny obraz) odpadają.
  2. LINKI (YouTube, podcasty, artykuły) → `materials` jako link (`kind` video/audio/link → ekran Media), data i zajęcia z dnia.
     Duplikat = ten sam ZNORMALIZOWANY adres. Linki prywatne (zaproszenia WhatsApp, Dysk, spotkania online) pomijane.
  3. PDF-y → od PROWADZĄCEJ = praca domowa (`homework` + `material_id`, 0013), od innych = materiał (`materials`).
     „Już mamy” najpierw po md5 (+ rozmiar), potem rozmiar + liczba stron, potem treść (słowa), na końcu nazwa — wobec
     lokalnych kopii tego, co jest w Storage: ORYGINAŁY sprzed OCR9 (`prywatne/zrodla_ocr9/oryginaly/`), paczki importu,
     `prywatne/zrodla/*.json`, opcjonalna lista obiektów Storage `prywatne/whatsapp/znane_storage.json`.
  4. Rozmowy tekstowe — tylko liczone (propozycja w raporcie); do czatu grupy nie idą.
  Filmy mp4 — świadomie POMIJANE (prowadzący 19:12), zapamiętane w rejestrze, żeby nie wracały jako „nowe”.
Zakres: domyślnie ostatnie 2 miesiące (`--od RRRR-MM-DD`). Starsze są tylko liczone i NIE trafiają do rejestru —
po podaniu wcześniejszego `--od` wejdą jako nowe.

Prywatność (repo publiczne): treść grupy czyta się tylko z dysku MSI i zapisuje tylko do `prywatne/` (gitignored).
Skrypt NIE wypisuje treści, nazwisk ani numerów — na ekran idą same liczby. Zdjęcia: metadane EXIF/XMP/GPS usuwane
(bez ponownej kompresji, jeśli nie trzeba obracać). Nic nie wychodzi z komputera w trybie suchym (domyślnym).

Rejestr (`prywatne/whatsapp/rejestr.json`) = pamięć importu: identyfikator wiadomości = skrót (minuta + nadawca + treść
z ujednoliconym znacznikiem pliku + numer wystąpienia), identyfikator pliku = sha256 (oczyszczonego) pliku,
identyfikator linku = znormalizowany adres. Drugi bieg na tym samym ZIP-ie = 0 nowych; nowszy ZIP = tylko dopisane.
Rejestr nie trzyma treści wiadomości (tylko skróty, daty, adresy linków i ścieżki plików paczki).

Użycie:
  python tools/import/whatsapp_import.py [--zip <eksport.zip>] [--od 2026-10-02] [--prywatne <folder prywatne>]
  python tools/import/whatsapp_import.py --wgraj --zgoda-prowadzacego      # dopiero na słowo prowadzącego
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import re
import shutil
import struct
import sys
import unicodedata
import urllib.parse
import zipfile
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LIMIT_PLIKU = 20 * 1024 * 1024
WERSJA_REJESTRU = 1

# ───────────────────────── parser eksportu ─────────────────────────

_NIEWIDOCZNE = dict.fromkeys(map(ord, '‎‏‪‫‬‭‮⁦⁧⁨⁩﻿'), None)

# nagłówki wiadomości: Android PL/EN („4.05.2026, 21:37 - ”, „04/05/2026, 21:37 - ”, „5/4/26, 9:37 PM - ”) i iOS („[04.05.2026, 21:37:05] ”)
_NAGLOWEK = [
    re.compile(r'^\[(?P<d>\d{1,2})[./-](?P<m>\d{1,2})[./-](?P<y>\d{2,4}),? (?P<H>\d{1,2}):(?P<M>\d{2})(?::(?P<S>\d{2}))?'
               r'(?:\s?(?P<ap>[AaPp]\.?\s?[Mm]\.?))?\] (?P<reszta>.*)$'),
    re.compile(r'^(?P<d>\d{1,2})[./-](?P<m>\d{1,2})[./-](?P<y>\d{2,4}),? (?P<H>\d{1,2}):(?P<M>\d{2})(?::(?P<S>\d{2}))?'
               r'(?:\s?(?P<ap>[AaPp]\.?\s?[Mm]\.?))?\s?[-–] (?P<reszta>.*)$'),
]
_ZALACZNIK = [
    re.compile(r'^(?P<plik>[^<>/\\]+?\.[A-Za-z0-9]{2,5}) \((?:załączony plik|plik załączony|file attached)\)\s*(?P<podpis>.*)$', re.S),
    re.compile(r'^<(?:załączono|załącznik|attached): (?P<plik>[^<>]+?)>\s*(?P<podpis>.*)$', re.S),
]
_BRAK_MEDIOW = re.compile(r'^(?:<Pominięto multimedia>|<Media omitted>|Brak multimediów|Pominięto multimedia|'
                          r'(?:obraz|wideo|film|dokument|naklejka|GIF|audio) pominięt[ya]|'
                          r'(?:image|video|document|sticker|GIF|audio) omitted)\s*$', re.I)
_USUNIETA = re.compile(r'^(?:Ta wiadomość została usunięta|Usunięto tę wiadomość|Usunąłeś tę wiadomość|Usunęłaś tę wiadomość|'
                       r'This message was deleted|You deleted this message)\.?\s*$', re.I)
_EDYTOWANA = re.compile(r'\s*<(?:Ta wiadomość była edytowana|This message was edited)>\s*$', re.I)


@dataclass
class Wiadomosc:
    czas: dt.datetime                      # czas lokalny eksportu (Polska), dokładność do minuty (lub sekundy)
    nadawca: str | None                    # None = wiadomość systemowa
    tresc: str = ''
    plik: str | None = None                # nazwa pliku z eksportu
    brak_mediow: bool = False
    usunieta: bool = False
    edytowana: bool = False
    id: str = ''

    @property
    def systemowa(self) -> bool:
        return self.nadawca is None


def _czysc(s: str) -> str:
    return unicodedata.normalize('NFC', s.translate(_NIEWIDOCZNE))


def _kolejnosc_dat(linie: list[str]) -> str:
    """'dm' albo 'md' — dla dat z ukośnikiem w formacie amerykańskim. Rozstrzyga pierwsze pole > 12."""
    dm = md = 0
    for l in linie:
        for rx in _NAGLOWEK:
            m = rx.match(l)
            if m:
                a, b = int(m['d']), int(m['m'])
                dm += a > 12
                md += b > 12
                break
    return 'md' if md > dm else 'dm'


def _naglowek(linia: str, kolej: str):
    for rx in _NAGLOWEK:
        m = rx.match(linia)
        if not m:
            continue
        d, mies = int(m['d']), int(m['m'])
        if kolej == 'md':
            d, mies = mies, d
        y = int(m['y'])
        y += 2000 if y < 100 else 0
        H, M, S = int(m['H']), int(m['M']), int(m['S'] or 0)
        ap = (m['ap'] or '').lower().replace('.', '').replace(' ', '')
        if ap == 'pm' and H < 12:
            H += 12
        elif ap == 'am' and H == 12:
            H = 0
        try:
            return dt.datetime(y, mies, d, H, M, S), m['reszta']
        except ValueError:
            return None
    return None


def _rozdziel_nadawce(reszta: str) -> tuple[str | None, str]:
    """„Nadawca: treść” albo linia systemowa (bez dwukropka po krótkiej etykiecie nadawcy)."""
    i = reszta.find(': ')
    if i <= 0 or i > 80:
        return None, reszta
    kto = reszta[:i]
    if '„' in kto or '"' in kto or kto.endswith('.'):
        return None, reszta
    return kto, reszta[i + 2:]


def parsuj(tekst: str) -> list[Wiadomosc]:
    linie = _czysc(tekst).splitlines()
    kolej = _kolejnosc_dat(linie[:400])
    out: list[Wiadomosc] = []
    for l in linie:
        n = _naglowek(l, kolej)
        if n:
            czas, reszta = n
            kto, tresc = _rozdziel_nadawce(reszta)
            out.append(Wiadomosc(czas=czas, nadawca=kto, tresc=tresc))
        elif out:
            out[-1].tresc += '\n' + l
        # tekst przed pierwszym nagłówkiem (np. pusta linia BOM) pomijamy
    for w in out:
        if w.systemowa:
            continue
        t = w.tresc
        if _EDYTOWANA.search(t):
            w.edytowana = True
            t = _EDYTOWANA.sub('', t)
        t = t.strip()
        if _USUNIETA.match(t):
            w.usunieta, t = True, ''
        elif _BRAK_MEDIOW.match(t):
            w.brak_mediow, t = True, ''
        else:
            for rx in _ZALACZNIK:
                m = rx.match(t)
                if m:
                    w.plik = m['plik'].strip()
                    t = (m['podpis'] or '').strip()
                    break
        w.tresc = t
    nadaj_id(out)
    return out


# ───────────────────────── nadawcy i identyfikatory ─────────────────────────

def klucz_nadawcy(surowy: str) -> tuple[str, str | None]:
    """(klucz, numer|None). Numer znormalizowany jak w 0017: 48 + 9 cyfr. Klucz = skrót (numeru albo nazwy)."""
    s = _czysc(surowy).replace('~', '').replace(' ', ' ').replace('\xa0', ' ').strip()
    numer = None
    if re.fullmatch(r'\+?[\d\s\-()]{7,}', s):
        cyfry = re.sub(r'\D', '', s)
        if len(cyfry) == 9:
            cyfry = '48' + cyfry
        numer = cyfry
        baza = 'tel:' + cyfry
    else:
        baza = 'nazwa:' + unicodedata.normalize('NFC', s).casefold()
    return hashlib.sha256(baza.encode('utf-8')).hexdigest()[:16], numer


def _tresc_do_id(w: Wiadomosc) -> str:
    # plik i „brak multimediów” mają TEN SAM znacznik — eksport bez mediów i z mediami daje te same identyfikatory
    znacznik = '[media]' if (w.plik or w.brak_mediow) else ''
    return znacznik + re.sub(r'\s+', ' ', w.tresc).strip()


def nadaj_id(wiad: list[Wiadomosc]) -> None:
    licznik: Counter = Counter()
    for w in wiad:
        kto = klucz_nadawcy(w.nadawca)[0] if w.nadawca else 'system'
        baza = f'{w.czas:%Y-%m-%d %H:%M}|{kto}|{"usunieta" if w.usunieta else _tresc_do_id(w)}'
        licznik[baza] += 1
        w.id = hashlib.sha256(f'{baza}|{licznik[baza]}'.encode('utf-8')).hexdigest()[:24]


# ───────────────────────── linki ─────────────────────────

_URL = re.compile(r'https?://[^\s<>"„”]+', re.I)
_SMIECI_PARAM = re.compile(r'^(utm_\w+|fbclid|gclid|igshid|igsh|si|feature|ref|ref_src|mc_cid|mc_eid|_hsenc|_hsmi|s|t)$', re.I)
_PRYWATNE_HOSTY = ('chat.whatsapp.com', 'wa.me', 'drive.google.com', 'docs.google.com', 'meet.google.com', 'zoom.us',
                   'teams.microsoft.com', 'teams.live.com', 'maps.app.goo.gl', 'goo.gl', 'photos.app.goo.gl',
                   'photos.google.com', 'forms.gle', 'calendar.google.com', 'wetransfer.com', 'we.tl')


def linki(tekst: str) -> list[str]:
    return [u.rstrip('.,;:!?)]}…\'"') for u in _URL.findall(tekst)]


def normalizuj_url(u: str) -> str:
    p = urllib.parse.urlsplit(u.strip())
    host = (p.hostname or '').lower()
    for pre in ('www.', 'm.', 'mobile.'):
        if host.startswith(pre):
            host = host[len(pre):]
    path = p.path or '/'
    q = [(k, v) for k, v in urllib.parse.parse_qsl(p.query, keep_blank_values=True)]
    if host == 'youtu.be':
        vid = path.strip('/').split('/')[0]
        host, path, q = 'youtube.com', '/watch', [('v', vid)]
    elif host == 'youtube.com' and path.startswith('/shorts/'):
        q, path = [('v', path.split('/')[2])], '/watch'
    elif host == 'youtube.com' and path == '/watch':
        q = [(k, v) for k, v in q if k == 'v']
    else:
        q = [(k, v) for k, v in q if not _SMIECI_PARAM.match(k)]
    if path != '/' and path.endswith('/'):
        path = path[:-1]
    port = f':{p.port}' if p.port and p.port not in (80, 443) else ''
    query = urllib.parse.urlencode(sorted(q)) if q else ''
    return urllib.parse.urlunsplit(('https', host + port, path, query, ''))


def rodzaj_linku(u: str) -> tuple[str, str, str]:
    """(kind, category, tytuł) dla materials. Tytuł z adresu (publiczny), nie z treści wiadomości."""
    host = urllib.parse.urlsplit(u).hostname or ''
    if host in ('youtube.com', 'vimeo.com') or host.endswith('.youtube.com'):
        return 'video', 'film', 'Film (YouTube)' if 'youtube' in host else 'Film (Vimeo)'
    if any(h in host for h in ('spotify.com', 'podcasts.apple.com', 'anchor.fm', 'podbean', 'soundcloud.com', 'castbox',
                               'podcasts.google.com', 'buzzsprout', 'spreaker')):
        return 'audio', 'podcast', 'Podcast (' + host.split('.')[-2].capitalize() + ')'
    ostatni = [s for s in urllib.parse.urlsplit(u).path.split('/') if s]
    tyt = ''
    if ostatni:
        slug = urllib.parse.unquote(ostatni[-1])
        slug = re.sub(r'\.(html?|php|aspx?)$', '', slug)
        slug = re.sub(r'[-_+]+', ' ', slug).strip()
        if re.search(r'[A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]{3,}', slug) and len(slug) > 8:
            tyt = slug[:1].upper() + slug[1:]
    return 'link', 'inne', (tyt[:150] + f' ({host})') if tyt else f'Artykuł ({host})'


def prywatny_link(u: str) -> bool:
    host = urllib.parse.urlsplit(u).hostname or ''
    return any(host == h or host.endswith('.' + h) for h in _PRYWATNE_HOSTY)


_EMAIL = re.compile(r'[\w.+-]+@[\w-]+\.[\w.-]+')
_TEL = re.compile(r'(?:\+?48[\s-]?)?(?:\d[\s-]?){9}\b')
_WZMIANKA = re.compile(r'@\S+')


def opis_bez_danych(tekst: str, limit: int = 300) -> str:
    """Opis linku z wiadomości: bez adresów, numerów, e-maili i wzmianek @. Imion nie da się wyciąć automatycznie —
    dlatego opisy są w paczce oznaczone do przejrzenia (`--bez-opisow` = sam podpis z datą)."""
    t = _URL.sub('', tekst)
    t = _EMAIL.sub('', t)
    t = _TEL.sub('', t)
    t = _WZMIANKA.sub('', t)
    t = re.sub(r'\s+', ' ', t).strip(' -–:,;')
    return t[:limit]


# ───────────────────────── obrazy: usuwanie metadanych ─────────────────────────

_JPEG_USUN = {0xE1, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xE8, 0xE9, 0xEA, 0xEB, 0xEC, 0xED, 0xEF, 0xFE}  # APP1 EXIF/XMP, APP13 IPTC, COM…


def _jpeg_orientacja(data: bytes) -> int:
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        mark = data[i + 1]
        if mark in (0xDA, 0xD9):
            break
        ln = struct.unpack('>H', data[i + 2:i + 4])[0]
        seg = data[i + 4:i + 2 + ln]
        if mark == 0xE1 and seg[:6] == b'Exif\x00\x00':
            t = seg[6:]
            e = '<' if t[:2] == b'II' else '>'
            try:
                off = struct.unpack(e + 'I', t[4:8])[0]
                n = struct.unpack(e + 'H', t[off:off + 2])[0]
                for k in range(n):
                    p = off + 2 + 12 * k
                    tag, typ = struct.unpack(e + 'HH', t[p:p + 4])
                    if tag == 0x0112:
                        return struct.unpack(e + 'H', t[p + 8:p + 10])[0]
            except struct.error:
                return 1
        i += 2 + ln
    return 1


def usun_metadane_jpeg(data: bytes) -> tuple[bytes, bool]:
    """Bezstratnie wycina segmenty z metadanymi (EXIF z GPS, XMP, IPTC, komentarze). Zwraca (dane, czy_coś_było)."""
    if data[:2] != b'\xff\xd8':
        raise ValueError('to nie JPEG')
    out = bytearray(b'\xff\xd8')
    i, bylo = 2, False
    while i < len(data):
        if data[i] != 0xFF:
            raise ValueError('uszkodzony JPEG')
        mark = data[i + 1]
        if mark == 0xFF:
            i += 1
            continue
        if mark == 0xDA:  # początek obrazu — reszta bez zmian
            out += data[i:]
            break
        if 0xD0 <= mark <= 0xD7 or mark == 0x01:
            out += data[i:i + 2]
            i += 2
            continue
        ln = struct.unpack('>H', data[i + 2:i + 4])[0]
        if mark in _JPEG_USUN:
            bylo = True
        else:
            out += data[i:i + 2 + ln]
        i += 2 + ln
    return bytes(out), bylo


def usun_metadane_webp(data: bytes) -> tuple[bytes, bool]:
    if data[:4] != b'RIFF' or data[8:12] != b'WEBP':
        raise ValueError('to nie WebP')
    chunks, i, bylo = [], 12, False
    while i + 8 <= len(data):
        fourcc, ln = data[i:i + 4], struct.unpack('<I', data[i + 4:i + 8])[0]
        body = data[i + 8:i + 8 + ln]
        pad = ln & 1
        if fourcc in (b'EXIF', b'XMP '):
            bylo = True
        else:
            if fourcc == b'VP8X':  # wyczyść flagi EXIF (0x08) i XMP (0x04)
                body = bytes([body[0] & ~0x0C]) + body[1:]
            chunks.append(fourcc + struct.pack('<I', ln) + body + (b'\x00' if pad else b''))
        i += 8 + ln + pad
    payload = b'WEBP' + b''.join(chunks)
    return b'RIFF' + struct.pack('<I', len(payload)) + payload, bylo


def czysty_obraz(data: bytes, rozsz: str) -> tuple[bytes, bool]:
    """Obraz bez metadanych. JPEG z obrotem w EXIF → piksele obrócone (Pillow), żeby po wycięciu EXIF nie leżał bokiem."""
    rozsz = rozsz.lower()
    if rozsz in ('.jpg', '.jpeg'):
        if _jpeg_orientacja(data) not in (0, 1):
            from PIL import Image, ImageOps
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
            buf = io.BytesIO()
            im.convert('RGB').save(buf, 'JPEG', quality=92)
            return usun_metadane_jpeg(buf.getvalue())[0], True
        return usun_metadane_jpeg(data)
    if rozsz == '.webp':
        return usun_metadane_webp(data)
    if rozsz == '.png':
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        buf = io.BytesIO()
        im.save(buf, 'PNG')
        return buf.getvalue(), bool(im.info)
    raise ValueError(f'nieobsługiwany obraz {rozsz}')


def ma_gps(data: bytes) -> bool:
    """Czy JPEG ma blok GPS w EXIF (do testów i raportu)."""
    try:
        from PIL import Image
        return bool(Image.open(io.BytesIO(data)).getexif().get_ifd(0x8825))
    except Exception:
        return False


def dhash(data: bytes, n: int = 16) -> tuple[int, float] | None:
    """(256-bitowy odcisk różnicowy, proporcja boków). Ten sam obraz po ponownej kompresji WhatsAppa: różnica ≤ ~6 bitów;
    różne zdjęcia tablic (zmierzone 02.12 na eksporcie): dziesiątki bitów. 64 bity były za mało — białe tablice dawały 0–2."""
    try:
        from PIL import Image
        im0 = Image.open(io.BytesIO(data))
        prop = im0.size[0] / im0.size[1]
        im = im0.convert('L').resize((n + 1, n))
    except Exception:
        return None
    px = list(im.getdata())
    v = 0
    for r in range(n):
        for c in range(n):
            v = (v << 1) | (px[r * (n + 1) + c] > px[r * (n + 1) + c + 1])
    return v, prop


PROG_PODOBNY = 12   # bitów z 256


def _odl(a: int, b: int) -> int:
    return bin(a ^ b).count('1')


# ───────────────────────── PDF ─────────────────────────

def info_pdf(data: bytes) -> dict:
    """{'strony', 'tekst_znakow', 'slowa' (zbiór 5-gramów)} — lokalnie (PyMuPDF), nic nie wychodzi z komputera."""
    try:
        import fitz
        with fitz.open(stream=data, filetype='pdf') as d:
            tekst = ' '.join(p.get_text() for p in d)
            strony = d.page_count
    except Exception:
        return {'strony': 0, 'tekst_znakow': 0, 'slowa': set()}
    sl = re.findall(r'\w{3,}', unicodedata.normalize('NFC', tekst).casefold())
    return {'strony': strony, 'tekst_znakow': len(tekst.strip()),
            'slowa': {' '.join(sl[i:i + 5]) for i in range(max(0, len(sl) - 4))}}


def podobienstwo(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def nazwa_norm(n: str) -> str:
    s = Path(n).stem.casefold()
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c)).replace('ł', 'l')
    s = re.sub(r'\s*\(\d+\)$|-\d+$|_ocr9$', '', s)
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


# ───────────────────────── to, co już jest w aplikacji (lokalne kopie) ─────────────────────────

@dataclass
class Znany:
    gdzie: str               # ścieżka lokalna (względna) — do raportu w prywatne/
    storage: str | None      # ścieżka w Storage, jeśli wiadomo (admin/…)
    md5: str = ''
    rozmiar: int = 0
    strony: int = 0
    slowa: set = field(default_factory=set)
    nazwy: set = field(default_factory=set)
    dhash: tuple | None = None


def _storage_dla(rel: Path) -> str | None:
    s = rel.as_posix()
    m = re.search(r'zrodla_ocr9/(?:oryginaly|obrocone)/([0-9a-f-]{36})(?:_ocr9)?[^/]*\.pdf$', s)
    if m:
        return f'admin/materials/{m.group(1)}.pdf'
    m = re.search(r'(?:supabase-import|import-[^/]+)/files/(admin/.+)$', s)
    if m:
        return 'admin/archiwum/' + m.group(1)[len('admin/'):] if 'supabase-import' in s else m.group(1)
    m = re.search(r'whatsapp/paczka/files/(admin/.+)$', s)
    return m.group(1) if m else None


def indeks_znanych(prywatne: Path) -> tuple[list[Znany], list[Znany]]:
    """(pdf, obrazy) — lokalne kopie plików, które są już w Storage grupy."""
    pdfy, obrazy = [], []
    nazwy_pdf: dict[str, set] = {}
    # nazwy z konfiguracji źródeł: ścieżka Storage → nazwa materiału
    for j in sorted((prywatne / 'zrodla').glob('*.json')):
        try:
            for z in json.loads(j.read_text(encoding='utf-8')).get('zrodla', []):
                if z.get('pdf'):
                    nazwy_pdf.setdefault(z['pdf'], set()).add(nazwa_norm(z.get('name') or ''))
        except Exception:
            continue
    man = prywatne / 'supabase-import' / 'manifest.json'
    md5_z_manifestu: dict[str, tuple[str, int, str]] = {}
    if man.is_file():
        m = json.loads(man.read_text(encoding='utf-8'))
        for l in m.get('lektury', []) + m.get('materialy_zajec', []):
            for f in (l.get('pliki') or []) + ([l['plik']] if l.get('plik') else []):
                if f.get('path', '').lower().endswith('.pdf'):
                    nazwy_pdf.setdefault('admin/archiwum/' + f['path'][len('admin/'):], set()).add(nazwa_norm(f.get('zrodlo') or f['path']))
    for p in sorted(prywatne.rglob('*')):
        if not p.is_file():
            continue
        rel = p.relative_to(prywatne)
        if rel.parts[0] == 'whatsapp' and not (len(rel.parts) > 2 and rel.parts[1] == 'paczka' and rel.parts[2] == 'files'):
            continue
        rozsz = p.suffix.lower()
        if rozsz == '.pdf':
            data = p.read_bytes()
            inf = info_pdf(data)
            st = _storage_dla(rel)
            nz = {nazwa_norm(p.name)} | nazwy_pdf.get(st or '', set())
            pdfy.append(Znany(rel.as_posix(), st, hashlib.md5(data).hexdigest(), len(data), inf['strony'], inf['slowa'], nz))
        elif rozsz in ('.jpg', '.jpeg', '.png', '.webp'):
            data = p.read_bytes()
            obrazy.append(Znany(rel.as_posix(), _storage_dla(rel), hashlib.md5(data).hexdigest(), len(data),
                                nazwy={nazwa_norm(p.name)}, dhash=dhash(data)))
    # lista obiektów Storage (nazwa, rozmiar, md5 = etag), jeśli ktoś ją pobrał w trybie wgrywania
    zs = prywatne / 'whatsapp' / 'znane_storage.json'
    if zs.is_file():
        for o in json.loads(zs.read_text(encoding='utf-8')):
            z = Znany('storage:' + o['name'], o['name'], (o.get('md5') or '').strip('"'), int(o.get('size') or 0),
                      nazwy={nazwa_norm(o['name'])})
            (pdfy if o['name'].lower().endswith('.pdf') else obrazy).append(z)
    return pdfy, obrazy


def duplikat_pdf(data: bytes, nazwa: str, inf: dict, znane: list[Znany]) -> tuple[str, Znany] | None:
    """('md5'|'rozmiar'|'tresc'|'nazwa', znany) — kolejność wg prowadzącego: md5, rozmiar, treść, nazwa."""
    md5, ln = hashlib.md5(data).hexdigest(), len(data)
    for z in znane:
        if z.md5 == md5 and (not z.rozmiar or z.rozmiar == ln):
            return 'md5', z
    for z in znane:
        if z.rozmiar == ln and z.strony and z.strony == inf['strony']:
            return 'rozmiar', z
    for z in znane:
        if podobienstwo(inf['slowa'], z.slowa) >= 0.5:
            return 'tresc', z
    nn = nazwa_norm(nazwa)
    if len(nn) >= 6:
        for z in znane:
            if nn in z.nazwy:
                return 'nazwa', z
    return None


def duplikat_obrazu(data_czyste: bytes, data_oryg: bytes, h: tuple | None, znane: list[Znany]) -> tuple[str, Znany] | None:
    md5s = {hashlib.md5(data_czyste).hexdigest(), hashlib.md5(data_oryg).hexdigest()}
    for z in znane:
        if z.md5 in md5s:
            return 'md5', z
    if h is not None:
        for z in znane:
            if z.dhash is not None and abs(h[1] - z.dhash[1]) < 0.03 and _odl(h[0], z.dhash[0]) <= PROG_PODOBNY:
                return 'podobny', z
    return None


# ───────────────────────── zajęcia (harmonogram) ─────────────────────────

@dataclass
class Harmonogram:
    """Daty zajęć. W trybie suchym z konfiguracji (`zajecia.daty`) albo z reguły „dzień tygodnia” (wtorki);
    przy wgrywaniu z bazy (`meetings`). Godzina rozpoczęcia odróżnia zdjęcie Z zajęć od zdjęcia sprzed zajęć."""
    daty: list[dt.date] = field(default_factory=list)
    dzien_tygodnia: int = 1          # 0 = poniedziałek; grupa: wtorki
    odwolane: list[dt.date] = field(default_factory=list)
    start: dt.time = dt.time(16, 30)
    z_bazy: bool = False

    def jest(self, d: dt.date) -> bool:
        if d in self.odwolane:
            return False
        return d in self.daty if self.daty else d.weekday() == self.dzien_tygodnia

    def zajecia_dla_zdjecia(self, czas: dt.datetime, dni: int = 2) -> dt.date | None:
        for k in range(dni + 1):
            d = (czas - dt.timedelta(days=k)).date()
            if self.jest(d) and (k > 0 or czas.time() >= self.start):
                return d
        return None

    def zajecia_na_lub_przed(self, czas: dt.datetime, dni: int = 14) -> dt.date | None:
        for k in range(dni + 1):
            d = (czas - dt.timedelta(days=k)).date()
            if self.jest(d):
                return d
        return None

    def nastepne(self, d: dt.date, dni: int = 35) -> dt.date | None:
        for k in range(1, dni + 1):
            x = d + dt.timedelta(days=k)
            if self.jest(x):
                return x
        return None


# ───────────────────────── OCR9 ─────────────────────────
# Kanon prowadzącego (02.12, 19:26): OCR9 na komputerze Tomka (GPU, Surya) — `--remote`. Dispatch widzi tylko ścieżki Tomka,
# więc kopia pod NEUTRALNĄ nazwą (wa-<sha>.pdf) do Z:/OCR9/_tmp_terapia/, wynik wraca do prywatne/whatsapp/ocr9/,
# a folder na Z: idzie od razu do kosza rr-trash (kosz LOKALNY w prywatne/ — treść nie zostaje na dysku biura).
# Silnik lokalny MSI (`--local`, bez CUDA = zapasowy, bez autoobrotu) zostaje jako opcja `--ocr9 lokalnie`.

OCR9_DIR = Path('C:/BartsGda4/OCR9')
OCR9_TMP_ZDALNY = Path('Z:/OCR9/_tmp_terapia')
RR_TRASH = Path('C:/BartsGda4/rr-trash.py')


def _cli_mill(plik: Path, tryb: str) -> None:
    import subprocess
    subprocess.run([sys.executable, 'cli_mill.py', '--file', str(plik), '--' + tryb, '--force', '--force-ocr', '--no-chroma'],
                   cwd=OCR9_DIR, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=3600)


def ocr9_lokalnie(wejscie: Path) -> Path | None:
    """OCR9 na MSI → `<stem>_ocr9.pdf` obok wejścia."""
    wynik = wejscie.with_name(wejscie.stem + '_ocr9.pdf')
    if not wynik.exists():
        try:
            _cli_mill(wejscie, 'local')
        except Exception:
            return None
    return wynik if wynik.exists() else None


ocr9_lokalnie.przyrostek = '_ocr9.pdf'  # type: ignore[attr-defined]


def ocr9_zdalnie(wejscie: Path) -> Path | None:
    """OCR9 na komputerze Tomka → `<stem>_ocr9_tomek.pdf` obok wejścia (w prywatne/). Z: sprzątany po każdym pliku."""
    import os
    import subprocess
    wynik = wejscie.with_name(wejscie.stem + '_ocr9_tomek.pdf')
    if wynik.exists():
        return wynik
    tmp = OCR9_TMP_ZDALNY / wejscie.name           # nazwa neutralna: wa-<sha16>.pdf
    try:
        tmp.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(wejscie, tmp)
        _cli_mill(tmp, 'remote')
        z_ocr = tmp.with_name(tmp.stem + '_ocr9.pdf')
        if z_ocr.exists():
            shutil.copyfile(z_ocr, wynik)
    except Exception:
        pass
    finally:
        if OCR9_TMP_ZDALNY.exists():
            env = dict(os.environ, RR_TRASH_DIR=str(wejscie.parents[2] / '_kosz_lokalny'))
            subprocess.run([sys.executable, str(RR_TRASH), 'move', str(OCR9_TMP_ZDALNY)], env=env,
                           capture_output=True, text=True, encoding='utf-8', errors='replace')
    return wynik if wynik.exists() else None


ocr9_zdalnie.przyrostek = '_ocr9_tomek.pdf'  # type: ignore[attr-defined]


def jakosc_tekstu(data: bytes) -> tuple[int, float, int]:
    """(strony, udział „słów” z samogłoską wśród tokenów ≥ 3 znaków, znaki tekstu). Strona bokiem po OCR = sieczka (< 0,6)."""
    try:
        import fitz
        with fitz.open(stream=data, filetype='pdf') as d:
            tekst, strony = ' '.join(p.get_text() for p in d), d.page_count
    except Exception:
        return 0, 0.0, 0
    tok = re.findall(r'\S{3,}', tekst)
    if not tok:
        return strony, 0.0, 0
    ok = sum(1 for t in tok if sum(c.isalpha() for c in t) >= 0.7 * len(t) and re.search(r'[aeiouyąęó]', t, re.I))
    return strony, ok / len(tok), len(re.sub(r'\s+', '', tekst))


def wersja_ocr9(surowe: bytes, ocr_dir: Path, ocr9) -> tuple[bytes | None, str, dict]:
    """Wersja po OCR9 PDF-a z czatu. Najpierw gotowa: oryginał w `ocr_dir` o tym samym md5 + `<stem>_ocr9_tomek.pdf`
    (zdalny, preferowany) albo `<stem>_ocr9.pdf` (lokalny); potem przebieg `ocr9(plik)`.
    Zwraca (bajty|None, stan, porównanie {znaki_zdalny, znaki_lokalny} — gdy są obie wersje; same liczby)."""
    md5 = hashlib.md5(surowe).hexdigest()
    kandydaci: list[Path] = []
    oryginal: Path | None = None
    if ocr_dir.is_dir():
        for p in sorted(ocr_dir.glob('*.pdf')):
            if '_ocr9' in p.stem:
                continue
            if hashlib.md5(p.read_bytes()).hexdigest() == md5:
                oryginal = oryginal or p
                kandydaci += [p.with_name(p.stem + s) for s in ('_ocr9_tomek.pdf', '_ocr9.pdf')]
    gotowe = [k for k in kandydaci if k.is_file()]
    stan = 'gotowy'
    przyrostek = getattr(ocr9, 'przyrostek', '_ocr9_tomek.pdf')
    if ocr9 is not None and not any(g.name.endswith(przyrostek) for g in gotowe):
        # brak wersji z wybranego silnika (np. jest tylko lokalna, a kanon = zdalny) → uruchom
        if oryginal is None:
            ocr_dir.mkdir(parents=True, exist_ok=True)
            oryginal = ocr_dir / f'wa-{hashlib.sha256(surowe).hexdigest()[:16]}.pdf'
            if not oryginal.exists():
                oryginal.write_bytes(surowe)
        w = ocr9(oryginal)
        if w:
            gotowe, stan = [Path(w)] + gotowe, 'wykonany'
        elif not gotowe:
            return None, 'blad', {}
    if not gotowe:
        return None, 'brak', {}
    por = {}
    zd = [g for g in gotowe if g.stem.endswith('_ocr9_tomek')]
    lo = [g for g in gotowe if g.stem.endswith('_ocr9')]
    if zd and lo:
        por = {'znaki_zdalny': jakosc_tekstu(zd[0].read_bytes())[2], 'znaki_lokalny': jakosc_tekstu(lo[0].read_bytes())[2]}
    po, st = _sprawdz_ocr(surowe, gotowe[0].read_bytes(), stan)
    return po, st, por


def _sprawdz_ocr(surowe: bytes, po: bytes, stan: str) -> tuple[bytes | None, str]:
    s1 = info_pdf(surowe)['strony']
    s2, jak, _ = jakosc_tekstu(po)
    if s2 != s1:
        return None, 'blad'               # liczba stron się zmieniła — zostaje oryginał
    return po, (stan if jak >= 0.6 else stan + '_do_sprawdzenia')


# ───────────────────────── wersja do czytnika (lektura z lektorem) ─────────────────────────

_STRONA = re.compile(r'^(?:\d{1,3}|-\s*\d{1,3}\s*-|str(?:ona)?\.?\s*\d{1,3}(?:\s*(?:z|/)\s*\d{1,3})?|\d{1,3}\s*/\s*\d{1,3})$', re.I)
_PUNKT = re.compile(r'^\s*(?:[•●▪◦·\-–—*]|\d{1,2}[.)])\s+')


def _zdanie(t: str) -> str:
    """WERSALIKI → zwykła pisownia (lektor czyta wersaliki jak skróty)."""
    litery = [c for c in t if c.isalpha()]
    if len(litery) >= 4 and sum(c.isupper() for c in litery) / len(litery) > 0.8:
        t = t.lower()
        return t[:1].upper() + t[1:]

    # pojedyncze słowa WERSALIKAMI (≥ 4 litery; skróty typu DDA/AA zostają) → zwykła pisownia
    def slowo(m: re.Match) -> str:
        w, poczatek = m.group(0), m.start() == 0 or re.search(r'[.!?…:]\s*$', t[:m.start()])
        return w.capitalize() if poczatek else w.lower()
    return re.sub(r'\b[A-ZĄĆĘŁŃÓŚŹŻ]{4,}\b', slowo, t)


def _czysc_linie(t: str) -> str:
    t = _URL.sub('', t)
    t = re.sub(r'\bwww\.\S+', '', t)
    t = _EMAIL.sub('', t)
    return re.sub(r'\s+', ' ', t).strip()


def lektura_z_pdf(data: bytes, tytul: str) -> tuple[list[dict], int]:
    """Sekcje czytnika (`archive_items.body.sections[{title, blocks}]`) z PDF-a z warstwą tekstu: nagłówki = większa czcionka
    (≥ 1,2 × mediana) albo krótka linia pogrubiona; bez numerów stron, powtarzających się stopek/nagłówków, adresów i WERSALIKÓW;
    przeniesienia „-” sklejone, punkty → listy. Zwraca (sekcje, liczba znaków tekstu — do oceny nagrania MP3)."""
    import fitz
    linie: list[tuple[int, float, bool, str]] = []          # (strona, rozmiar, pogrubiona, tekst)
    with fitz.open(stream=data, filetype='pdf') as d:
        strony = d.page_count
        for nr, pg in enumerate(d):
            for b in pg.get_text('dict').get('blocks', []):
                for l in b.get('lines', []):
                    sp = [x for x in l.get('spans', []) if x.get('text', '').strip()]
                    if not sp:
                        continue
                    txt = ''.join(x['text'] for x in sp).strip()
                    roz = max(x.get('size', 0) for x in sp)
                    bold = all((x.get('flags', 0) & 16) or 'bold' in x.get('font', '').lower() for x in sp)
                    linie.append((nr, roz, bold, txt))
                linie.append((nr, 0, False, ''))           # koniec bloku = koniec akapitu
    if not linie:
        return [], 0
    # stopki / nagłówki stron: ta sama linia na ≥ połowie stron
    ile = Counter()
    for nr, _, _, t in {(a, 0, False, re.sub(r'\d+', '#', t)) for a, _, _, t in linie if t}:
        ile[t] += 1
    powt = {t for t, n in ile.items() if strony >= 2 and n >= max(2, strony / 2)}
    # rozmiar tekstu głównego = rozmiar z największą liczbą ZNAKÓW (warstwa OCR ma setki linii-okruchów o rozmiarze ~1)
    wagi: Counter = Counter()
    for _, r, _, t in linie:
        if t and r >= 3:
            wagi[round(r)] += len(t)
    med = wagi.most_common(1)[0][0] if wagi else 0
    sekcje: list[dict] = [{'title': tytul, 'blocks': []}]
    akapit: list[str] = []
    lista: list[str] = []

    def zamknij_akapit():
        if akapit:
            tekst = ' '.join(akapit)
            tekst = re.sub(r'(\w)- (\w)', r'\1\2', tekst)
            if tekst.strip():
                sekcje[-1]['blocks'].append({'t': 'p', 'text': _zdanie(tekst.strip())})
            akapit.clear()

    def zamknij_liste():
        if lista:
            sekcje[-1]['blocks'].append({'t': 'ul', 'items': [_zdanie(x) for x in lista]})
            lista.clear()

    for _, roz, bold, t in linie:
        if not t:
            zamknij_akapit()
            continue
        if _STRONA.match(t) or re.sub(r'\d+', '#', t) in powt:
            continue
        t = _czysc_linie(t)
        if not t:
            continue
        naglowek = len(t) <= 60 and len(t.split()) <= 8 and not t.endswith(('.', ',', ';', ':')) and             sum(c.isalpha() for c in t) >= 3 and ((med and roz >= 1.25 * med) or (bold and len(t) <= 50))
        if naglowek:
            zamknij_akapit()
            zamknij_liste()
            if not sekcje[-1]['blocks'] and sekcje[-1]['title'] != tytul and len(sekcje[-1]['title']) + len(t) <= 100:
                sekcje[-1]['title'] = sekcje[-1]['title'] + ' ' + _zdanie(t)   # nagłówek w dwóch liniach
            elif sekcje[-1]['blocks'] or sekcje[-1]['title'] != tytul:
                sekcje.append({'title': _zdanie(t), 'blocks': []})
            else:
                sekcje[-1]['title'] = _zdanie(t)
            continue
        if _PUNKT.match(t):
            zamknij_akapit()
            lista.append(_PUNKT.sub('', t))
            continue
        if lista and not akapit:
            if t[:1].islower():                             # ciąg dalszy punktu
                lista[-1] += ' ' + t
                continue
            zamknij_liste()
        akapit.append(t)
    zamknij_akapit()
    zamknij_liste()
    sekcje = [x for x in sekcje if x['blocks']]
    znaki = sum(len(b.get('text', '')) + sum(len(i) for i in b.get('items', [])) for x in sekcje for b in x['blocks'])
    znaki += sum(len(x['title']) for x in sekcje)
    return sekcje, znaki


def slug_lektury(tytul: str, sha: str) -> str:
    s = unicodedata.normalize('NFKD', tytul.casefold())
    s = ''.join(c for c in s if not unicodedata.combining(c)).replace('ł', 'l')
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:60] or 'lektura'
    return f'wa-{s}-{sha[:6]}'


def lektury_zrodel(prywatne: Path) -> dict[str, str]:
    """Ścieżka PDF-a w Storage → slug lektury czytnika (z `prywatne/zrodla/*.json`)."""
    out: dict[str, str] = {}
    for j in sorted((prywatne / 'zrodla').glob('*.json')):
        try:
            d = json.loads(j.read_text(encoding='utf-8'))
        except Exception:
            continue
        for z in d.get('zrodla', []):
            if z.get('pdf') and d.get('slug'):
                out[z['pdf']] = d['slug']
    return out


def stan_ocr_istniejacego(z: 'Znany', prywatne: Path) -> str:
    """Czy plik, który JUŻ jest w aplikacji, przeszedł OCR9: lokalny ślad `ocr9_zrodla.py` (oryginał + `_ocr9.pdf` obok)."""
    g = z.gdzie
    if g.endswith('_ocr9.pdf') or g.endswith('_ocr9_tomek.pdf'):
        return 'juz_ocr9'
    if 'zrodla_ocr9/' in g and (prywatne / g).with_name(Path(g).stem + '_ocr9.pdf').exists():
        return 'juz_ocr9'
    return 'do_podmiany_ocr9' if z.storage else 'do_podmiany_ocr9_sciezka_nieznana'


# ───────────────────────── rejestr ─────────────────────────

def wczytaj_rejestr(p: Path) -> dict:
    if p.is_file():
        r = json.loads(p.read_text(encoding='utf-8'))
        if r.get('wersja') == WERSJA_REJESTRU:
            return r
    return {'wersja': WERSJA_REJESTRU, 'wiadomosci': {}, 'pliki': {}, 'linki': {}, 'stany': {}}


def wczytaj_pozycje(paczka: Path) -> dict:
    """Pozycje paczki (z tytułami/opisami — treść, dlatego w paczce, nie w rejestrze)."""
    p = paczka / 'pozycje.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.is_file() else {}


def zapisz_atomowo(p: Path, dane: dict) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + '.tmp')
    tmp.write_text(json.dumps(dane, ensure_ascii=False, indent=1, default=sorted), encoding='utf-8')
    tmp.replace(p)


# ───────────────────────── budowa paczki ─────────────────────────

def _konfig(prywatne: Path) -> dict:
    p = prywatne / 'whatsapp' / 'konfig.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.is_file() else {}


def _harmonogram(k: dict) -> Harmonogram:
    z = k.get('zajecia') or {}
    h, m = (z.get('start') or '16:30').split(':')
    return Harmonogram(daty=[dt.date.fromisoformat(d) for d in z.get('daty') or []],
                       dzien_tygodnia=int(z.get('dzien_tygodnia', 1)), start=dt.time(int(h), int(m)),
                       odwolane=[dt.date.fromisoformat(d) for d in z.get('odwolane') or []])


def wykryj_prowadzaca(wiad: list[Wiadomosc], k: dict) -> str | None:
    """Klucz (skrót) nadawcy-prowadzącej: z konfiguracji albo ten, kto wysłał najwięcej PDF-ów (przewaga ≥ 2×)."""
    if k.get('prowadzaca'):
        return k['prowadzaca']
    c = Counter(klucz_nadawcy(w.nadawca)[0] for w in wiad if w.nadawca and w.plik and w.plik.lower().endswith('.pdf'))
    if not c:
        return None
    (pierwszy, n1), *reszta = c.most_common()
    return pierwszy if not reszta or n1 >= 2 * reszta[0][1] else None


def _rel_plik(sha: str, rozsz: str) -> str:
    return f'wa-{sha[:16]}{rozsz}'


def zbuduj(zip_path: Path, prywatne: Path, od: dt.date, bez_opisow: bool = False, znane=None, ocr9=ocr9_zdalnie) -> dict:
    wa = prywatne / 'whatsapp'
    paczka = wa / 'paczka'
    rej_p = wa / 'rejestr.json'
    rej = wczytaj_rejestr(rej_p)
    poz = wczytaj_pozycje(paczka)
    k = _konfig(prywatne)
    harm = _harmonogram(k)
    zf = zipfile.ZipFile(zip_path)
    txt = [n for n in zf.namelist() if n.lower().endswith('.txt')]
    if len(txt) != 1:
        raise SystemExit(f'ZIP powinien mieć dokładnie 1 plik .txt (ma {len(txt)}).')
    pliki_zip = {_czysc(Path(n).name): n for n in zf.namelist()}   # nazwy w ZIP bywają w NFD (macOS/iOS)
    wiad = parsuj(zf.read(txt[0]).decode('utf-8-sig', 'replace'))
    prowadzaca = wykryj_prowadzaca(wiad, k)
    if prowadzaca and not k.get('prowadzaca'):
        k['prowadzaca'] = prowadzaca
        k['prowadzaca_zrodlo'] = 'auto: najwięcej PDF-ów w eksporcie'
        zapisz_atomowo(wa / 'konfig.json', k)
    znane_pdf, znane_obr = znane if znane is not None else indeks_znanych(prywatne)

    R: dict = {'wiadomosci': Counter(), 'zdjecia': Counter(), 'pdf': Counter(), 'filmy': Counter(), 'inne_pliki': Counter(),
               'linki': Counter(), 'zdjecia_per_zajecia': Counter(), 'lektury': Counter()}
    lek_zrodel = lektury_zrodel(prywatne)
    zajecia_zdjec: set = set()
    propozycje: set = set()

    def pozycja(item: dict) -> None:
        poz[item['id']] = item
        rej['stany'][item['id']] = item['status']

    def zapisz_plik(rel: str, dane: bytes) -> None:
        dst = paczka / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(dane)

    for w in wiad:
        W = R['wiadomosci']
        W['razem'] += 1
        if w.czas.date() < od:
            W['poza_zakresem'] += 1
            continue
        W['w_zakresie'] += 1
        if w.id in rej['wiadomosci']:
            W['juz_w_rejestrze'] += 1
            continue
        W['nowe'] += 1
        wpis = {'czas': w.czas.isoformat(timespec='minutes'), 'typ': 'tekst'}
        rej['wiadomosci'][w.id] = wpis
        if w.systemowa:
            wpis['typ'] = 'systemowa'
            W['systemowe_pominiete'] += 1
            continue
        if w.usunieta:
            wpis['typ'] = 'usunieta'
            W['usuniete_pominiete'] += 1
            continue
        W['edytowane'] += w.edytowana
        kto = klucz_nadawcy(w.nadawca)[0]
        # ── linki (także w podpisach plików)
        for u in linki(w.tresc):
            L = R['linki']
            L['razem'] += 1
            wpis.setdefault('linki', 0)
            wpis['linki'] += 1
            n = normalizuj_url(u)
            if u.lower().startswith('http://'):
                L['http_na_https'] += 1
            if prywatny_link(n):
                L['pominiete_prywatne'] += 1
                continue
            if n in rej['linki']:
                L['duplikat'] += 1
                continue
            kind, cat, tytul = rodzaj_linku(n)
            dz = harm.zajecia_na_lub_przed(w.czas, dni=6)
            item = {'id': 'link-' + hashlib.sha256(n.encode()).hexdigest()[:16], 'rodzaj': 'link', 'status': 'w_paczce',
                    'url': n, 'kind': kind, 'category': cat, 'title': tytul,
                    'note': (f'Polecone w grupie WhatsApp {w.czas:%d.%m.%Y}.' +
                             ('' if bez_opisow or not opis_bez_danych(w.tresc) else ' ' + opis_bez_danych(w.tresc))),
                    'opis_do_przejrzenia': not bez_opisow and bool(opis_bez_danych(w.tresc)),
                    'data_zajec': dz.isoformat() if dz else None, 'wyslano': w.czas.isoformat(timespec='minutes')}
            rej['linki'][n] = item['id']
            pozycja(item)
            L['nowe'] += 1
            L['z_opisem_do_przejrzenia'] += item['opis_do_przejrzenia']
            L['przypiete_do_zajec'] += bool(dz)
        if w.brak_mediow:
            wpis['typ'] = 'brak_mediow'
            W['bez_multimediow_w_eksporcie'] += 1
            continue
        if not w.plik:
            W['tekstowe_nie_do_czatu'] += 1
            continue
        nazwa = w.plik
        rozsz = Path(nazwa).suffix.lower()
        src = pliki_zip.get(nazwa)
        if rozsz == '.mp4' or rozsz in ('.mov', '.3gp', '.mkv'):
            wpis['typ'] = 'film_pominiety'
            R['filmy']['pominiete_swiadomie'] += 1
            continue
        if src is None:
            wpis['typ'] = 'plik_brak_w_zip'
            R['inne_pliki']['brak_w_zip'] += 1
            continue
        surowe = zf.read(src)
        if rozsz in ('.jpg', '.jpeg', '.png'):
            Z = R['zdjecia']
            Z['razem'] += 1
            wpis['typ'] = 'zdjecie'
            bylo_gps = ma_gps(surowe)
            czyste, bylo_meta = czysty_obraz(surowe, rozsz)
            Z['metadane_usuniete'] += bylo_meta
            Z['gps_usuniety'] += bylo_gps
            sha = hashlib.sha256(czyste).hexdigest()
            wpis['plik'] = sha
            if sha in rej['pliki']:
                Z['duplikat_w_eksporcie'] += 1
                continue
            h = dhash(czyste)
            dup = duplikat_obrazu(czyste, surowe, h, znane_obr)
            if dup:
                Z['duplikat_istniejacy_' + dup[0]] += 1
                rej['pliki'][sha] = {'status': 'duplikat', 'jak': dup[0], 'z': dup[1].gdzie}
                continue
            dz = harm.zajecia_na_lub_przed(w.czas, dni=35)   # ten dzień albo najbliższe poprzednie zajęcia
            rozsz_out = '.jpg' if rozsz == '.jpeg' else rozsz
            if dz:
                rel = f'files/admin/zajecia/{dz.isoformat()}/{_rel_plik(sha, rozsz_out)}'
                zapisz_plik(rel, czyste)
                item = {'id': 'zdj-' + sha[:16], 'rodzaj': 'zdjecie_zajec', 'status': 'w_paczce', 'plik': rel,
                        'path': rel[len('files/'):], 'data_zajec': dz.isoformat(), 'sha256': sha, 'bajty': len(czyste),
                        'caption': f'Zdjęcie z zajęć {dz:%d.%m.%Y} (z grupy WhatsApp)',
                        'wyslano': w.czas.isoformat(timespec='minutes')}
                Z['do_zajec'] += 1
                zajecia_zdjec.add(dz)
                R['zdjecia_per_zajecia'][dz.isoformat()] += 1
            else:
                rel = f'do_decyzji/{w.czas:%Y-%m-%d_%H%M}_{_rel_plik(sha, rozsz_out)}'
                zapisz_plik(rel, czyste)
                item = {'id': 'zdj-' + sha[:16], 'rodzaj': 'zdjecie_do_decyzji', 'status': 'do_decyzji', 'plik': rel,
                        'sha256': sha, 'bajty': len(czyste), 'wyslano': w.czas.isoformat(timespec='minutes'),
                        'powod': 'brak zajęć w tym dniu ani wcześniej (35 dni)'}
                Z['do_decyzji'] += 1
            if h is not None:
                znane_obr.append(Znany(item['plik'], item.get('path'), hashlib.md5(czyste).hexdigest(), len(czyste), dhash=h))
            rej['pliki'][sha] = {'status': item['status'], 'id': item['id']}
            pozycja(item)
        elif rozsz == '.pdf':
            P = R['pdf']
            P['razem'] += 1
            wpis['typ'] = 'pdf'
            sha = hashlib.sha256(surowe).hexdigest()
            wpis['plik'] = sha
            praca = kto == prowadzaca
            dz = harm.zajecia_na_lub_przed(w.czas)
            if sha in rej['pliki']:
                P['duplikat_w_eksporcie'] += 1
                continue
            md5_pdf = hashlib.md5(surowe).hexdigest()
            jest = next((j for j in k.get('juz_w_aplikacji') or [] if j.get('md5') == md5_pdf), None)
            if jest:
                # wpis ręczny (np. lektura z lektorem + praca domowa wgrane innym torem) — ani materiał, ani praca drugi raz
                P['juz_w_aplikacji'] += 1
                P['praca_domowa_juz_w_aplikacji'] += bool(praca and jest.get('praca_domowa'))
                rej['pliki'][sha] = {'status': 'juz_w_aplikacji', 'z': jest.get('storage') or ''}
                if praca and not jest.get('praca_domowa'):
                    nast = harm.nastepne(dz) if dz else None
                    hw = {'id': 'hw-' + sha[:16], 'rodzaj': 'praca_domowa', 'status': 'w_paczce' if dz and nast else 'do_decyzji',
                          'title': ('Praca domowa: ' + (jest.get('tytul') or Path(nazwa).stem))[:200],
                          'material': {'istniejacy': True, 'path': jest.get('storage')},
                          'given': dz.isoformat() if dz else None, 'due': nast.isoformat() if nast else None,
                          'wyslano': w.czas.isoformat(timespec='minutes')}
                    pozycja(hw)
                    P['praca_domowa'] += 1
                continue
            inf = info_pdf(surowe)
            dup = duplikat_pdf(surowe, nazwa, inf, znane_pdf)
            tytul = re.sub(r'\s+', ' ', Path(nazwa).stem.replace('_', ' ')).strip()[:180] or 'Materiał z grupy'
            mat: dict
            if dup:
                P['duplikat_' + dup[0]] += 1
                mat = {'istniejacy': True, 'path': dup[1].storage, 'znany_jako': dup[1].gdzie,
                       'lektura_slug': lek_zrodel.get(dup[1].storage or '')}
                rej['pliki'][sha] = {'status': 'duplikat', 'jak': dup[0], 'z': dup[1].gdzie}
                st_ist = stan_ocr_istniejacego(dup[1], prywatne)
                P['istniejacy_' + st_ist] += 1
                if st_ist != 'juz_ocr9':
                    # w aplikacji ma być ZAWSZE wersja po OCR9 — podmiana tym samym torem co lektury (na słowo prowadzącego)
                    pid = 'pod-' + hashlib.sha256((dup[1].storage or dup[1].gdzie).encode()).hexdigest()[:16]
                    pozycja({'id': pid, 'rodzaj': 'podmiana_ocr9', 'status': 'w_paczce', 'storage': dup[1].storage,
                             'lokalnie': dup[1].gdzie,
                             'polecenie': (f'python tools/import/ocr9_zrodla.py {dup[1].storage} --podmien --zdalnie'
                                           if dup[1].storage else 'ustal ścieżkę w Storage (materials.path) i podmień jak wyżej')})
            else:
                if len(surowe) > LIMIT_PLIKU:
                    P['pominiete_za_duze'] += 1
                    rej['pliki'][sha] = {'status': 'za_duzy'}
                    continue
                rel = f'files/admin/materials/{_rel_plik(sha, ".pdf")}'
                # zasada prowadzącego: każdy PDF materiału / pracy domowej przez OCR9 przed wgraniem (warstwa tekstu)
                po_ocr, stan_ocr, por = wersja_ocr9(surowe, wa / 'ocr9', ocr9)
                P['ocr9_' + stan_ocr] += 1
                if por:
                    R.setdefault('ocr9_porownanie', []).append(por)
                zapisz_plik(rel, po_ocr or surowe)
                ocr = po_ocr is None and inf['tekst_znakow'] < 50 * max(1, inf['strony'])
                P['bez_tekstu_po_imporcie'] += ocr
                mat = {'istniejacy': False, 'path': rel[len('files/'):]}
                item = {'id': 'pdf-' + sha[:16], 'rodzaj': 'material_pdf', 'status': 'w_paczce', 'plik': rel,
                        'path': mat['path'], 'title': tytul, 'kind': 'pdf', 'category': 'zajecia',
                        'data_zajec': dz.isoformat() if dz else None, 'sha256': sha, 'md5': hashlib.md5(surowe).hexdigest(),
                        'bajty': len(po_ocr or surowe), 'strony': inf['strony'], 'ocr9': stan_ocr, 'bez_tekstu': ocr,
                        'note': f'Z grupy WhatsApp, {w.czas:%d.%m.%Y}.', 'wyslano': w.czas.isoformat(timespec='minutes')}
                pozycja(item)
                rej['pliki'][sha] = {'status': 'w_paczce', 'id': item['id']}
                sekcje, znaki = lektura_z_pdf(po_ocr or surowe, tytul) if (po_ocr or not ocr) else ([], 0)
                if sekcje:
                    slug = slug_lektury(tytul, sha)
                    pozycja({'id': 'lek-' + sha[:16], 'rodzaj': 'lektura', 'status': 'w_paczce', 'slug': slug, 'title': tytul,
                             'body': {'source': f'Z grupy WhatsApp, {w.czas:%d.%m.%Y}', 'sections': sekcje},
                             'znaki': znaki, 'material_path': mat['path'], 'bajty_pdf': len(po_ocr or surowe),
                             'data_zajec': dz.isoformat() if dz else None, 'wyslano': w.czas.isoformat(timespec='minutes')})
                    mat['lektura_slug'] = slug
                    R['lektury']['nowe'] += 1
                    R.setdefault('lektury_mp3', []).append({'znaki': znaki, 'miesci_sie_w_10k_darmowych': znaki <= 10000})
                else:
                    R['lektury']['bez_tekstu_nie_do_czytnika'] += 1
                znane_pdf.append(Znany(rel, mat['path'], item['md5'], len(surowe), inf['strony'], inf['slowa'], {nazwa_norm(nazwa)}))
                P['material'] += not praca
            if praca:
                P['praca_domowa'] += 1
                nast = harm.nastepne(dz) if dz else None
                hw = {'id': 'hw-' + sha[:16], 'rodzaj': 'praca_domowa', 'status': 'w_paczce' if dz and nast else 'do_decyzji',
                      'title': ('Praca domowa: ' + tytul)[:200], 'material': mat,
                      'given': dz.isoformat() if dz else None, 'due': nast.isoformat() if nast else None,
                      'wyslano': w.czas.isoformat(timespec='minutes')}
                pozycja(hw)
                P['praca_domowa_do_decyzji'] += hw['status'] == 'do_decyzji'
        elif rozsz == '.webp':
            wpis['typ'] = 'naklejka'
            R['inne_pliki']['naklejki_pominiete'] += 1
        else:
            wpis['typ'] = 'inny_plik'
            R['inne_pliki']['inne_pominiete'] += 1

    # manifest = wszystko, co czeka (narasta między biegami, aż do wgrania)
    czeka = [p for p in poz.values() if p['status'] in ('w_paczce', 'do_decyzji')]
    if not harm.daty:   # daty zajęć z reguły (bez bazy) → każda użyta data to propozycja do sprawdzenia w bazie
        propozycje = {dt.date.fromisoformat(d) for p in czeka for d in (p.get('data_zajec'), p.get('given'), p.get('due')) if d}
    man = {'wersja': 1, 'zrodlo': zip_path.name, 'od': od.isoformat(), 'zbudowano': dt.datetime.now().isoformat(timespec='seconds'),
           'harmonogram': 'konfiguracja' if harm.daty else f'reguła: dzień tygodnia {harm.dzien_tygodnia}, start {harm.start:%H:%M}',
           'zdjecia_zajec': [p for p in czeka if p['rodzaj'] == 'zdjecie_zajec'],
           'zdjecia_do_decyzji': [p for p in czeka if p['rodzaj'] == 'zdjecie_do_decyzji'],
           'materialy': [p for p in czeka if p['rodzaj'] == 'material_pdf'],
           'prace_domowe': [p for p in czeka if p['rodzaj'] == 'praca_domowa'],
           'linki': [p for p in czeka if p['rodzaj'] == 'link'],
           'lektury': [p for p in czeka if p['rodzaj'] == 'lektura'],
           'podmiany_ocr9': [p for p in czeka if p['rodzaj'] == 'podmiana_ocr9'],
           'propozycje_zajec': sorted(d.isoformat() for d in propozycje)}
    paczka.mkdir(parents=True, exist_ok=True)
    zapisz_atomowo(paczka / 'manifest.json', man)
    zapisz_atomowo(paczka / 'pozycje.json', poz)
    zapisz_atomowo(rej_p, rej)

    pliki_p = [p for p in paczka.rglob('*') if p.is_file() and p.name not in ('manifest.json', 'raport.json', 'pozycje.json')]
    R['zdjecia']['zajec_z_dopasowaniem'] = len(zajecia_zdjec)
    R['paczka'] = {'plikow': len(pliki_p), 'mb': round(sum(p.stat().st_size for p in pliki_p) / 1048576, 1),
                   'czeka_pozycji': len(czeka), 'propozycje_zajec': len(propozycje)}
    R['prowadzaca_rozpoznana'] = bool(prowadzaca)
    raport = {k2: (dict(v) if isinstance(v, Counter) else v) for k2, v in R.items()}
    raport['od'] = od.isoformat()
    zapisz_atomowo(paczka / 'raport.json', raport)
    return raport


# ───────────────────────── wgrywanie (tylko na słowo prowadzącego) ─────────────────────────

def _pl_data(ts: str) -> str:
    from zoneinfo import ZoneInfo
    return dt.datetime.fromisoformat(ts.replace('Z', '+00:00')).astimezone(ZoneInfo('Europe/Warsaw')).date().isoformat()


def wgraj(prywatne: Path, ref: str, podmien=None) -> dict:
    """Wgrywa paczkę do Supabase GRUPY tym samym mechanizmem co `wgraj_archiwum.py` (klucz serwisowy pobierany z
    Management API tylko do pamięci). Idempotentnie: plik bez nadpisywania (x-upsert: false), wiersz tylko gdy nie ma
    wiersza z tą ścieżką / adresem / parą (zajęcia, materiał). Zajęć NIE tworzy — brak zajęć = propozycja w paczce."""
    import mimetypes
    import os
    import subprocess
    if not os.environ.get('TERAPIA_SUPABASE_TOKEN'):   # jak skrypty okna: token z sejfu, tylko w pamięci procesu
        os.environ['TERAPIA_SUPABASE_TOKEN'] = subprocess.run(['rrv', 'get', 'TERAPIA_SUPABASE_TOKEN'], capture_output=True,
                                                              text=True).stdout.strip()
    sys.path.insert(0, str(Path(__file__).parent))
    import wgraj_archiwum as w

    wa = prywatne / 'whatsapp'
    paczka = wa / 'paczka'
    man = json.loads((paczka / 'manifest.json').read_text(encoding='utf-8'))
    rej = wczytaj_rejestr(wa / 'rejestr.json')
    poz = wczytaj_pozycje(paczka)
    pr = w.Projekt(ref, w.secret_key(ref))
    h = pr._h({'Content-Type': 'application/json', 'Prefer': 'return=representation'})

    def get(q: str) -> list:
        st, r = w._http('GET', f'{pr.url}/rest/v1/{q}', pr._h())
        if st != 200 or not isinstance(r, list):
            raise SystemExit(f'Błąd odczytu (HTTP {st}).')
        return r

    def insert(tab: str, row: dict) -> str | None:
        st, r = w._http('POST', f'{pr.url}/rest/v1/{tab}', h, json.dumps(row, ensure_ascii=False).encode('utf-8'))
        return r[0]['id'] if st in (200, 201) and isinstance(r, list) and r and 'id' in r[0] else None

    def upload(item: dict) -> bool:
        src = paczka / item['plik']
        mime = mimetypes.guess_type(src.name)[0] or 'application/octet-stream'
        st, _ = w._http('POST', f'{pr.url}/storage/v1/object/{w.BUCKET}/{urllib.parse.quote(item["path"])}',
                        pr._h({'Content-Type': mime, 'x-upsert': 'false'}), src.read_bytes())
        # 409 (albo 400 „Duplicate”) = już jest — poprzedni bieg przerwany po wgraniu pliku
        return st in (200, 201, 409) or (st == 400 and 'uplicate' in str(_))

    zaj: dict[str, str] = {}
    for m in get('meetings?select=id,starts_at'):
        zaj.setdefault(_pl_data(m['starts_at']), m['id'])
    # daty zajęć z BAZY (przeniesione/odwołane się zgadzają) — przelicz przypisanie od chwili wysłania
    hz = Harmonogram(daty=sorted(dt.date.fromisoformat(d) for d in zaj))
    for klucz, dni in (('zdjecia_zajec', 35), ('materialy', 35), ('lektury', 35), ('linki', 6), ('prace_domowe', 35)):
        for it in man.get(klucz, []):
            if not it.get('wyslano'):
                continue
            d = hz.zajecia_na_lub_przed(dt.datetime.fromisoformat(it['wyslano']), dni=dni)
            if klucz == 'prace_domowe':
                n = hz.nastepne(d) if d else None
                it['given'], it['due'] = (d.isoformat() if d else None), (n.isoformat() if n else None)
                it['status'] = 'w_paczce' if d and n else it['status']
            else:
                it['data_zajec'] = d.isoformat() if d else None
    mat_path = {r['path']: r['id'] for r in get('materials?select=id,path,url') if r.get('path')}
    mat_url = {r['url'] for r in get('materials?select=url') if r.get('url')}
    zdj = {r['path'] for r in get('meeting_photos?select=path')}
    prace = get('homework?select=given_meeting,title,material_id,archive_item_id')
    lektury = {r['slug']: r['id'] for r in get('archive_items?select=id,slug') if r.get('slug')}

    def praca_jest(g: str, tytul: str, mid: str | None, aid: str | None, material_juz_byl: bool = False) -> bool:
        """Przed utworzeniem pracy: czy te zajęcia (given_meeting) już mają pracę o tym tytule / materiale / lekturze.
        PDF, który JUŻ był w aplikacji (duplikat), wgrał ktoś innym torem — wtedy każda praca tych zajęć = już jest."""
        t = nazwa_norm(tytul.split(':', 1)[-1])
        for r in prace:
            if r['given_meeting'] != g:
                continue
            if material_juz_byl:
                return True
            if (mid and r.get('material_id') == mid) or (aid and r.get('archive_item_id') == aid) \
                    or (t and nazwa_norm((r.get('title') or '').split(':', 1)[-1]) == t):
                return True
        return False

    W: Counter = Counter()
    brak_zajec: set = set()
    for klucz in ('zdjecia_zajec', 'materialy', 'lektury', 'prace_domowe', 'linki', 'podmiany_ocr9'):   # już wgrane w poprzednim biegu — pomiń
        man[klucz] = [it for it in man.get(klucz, []) if poz.get(it['id'], it)['status'] != 'wgrane']

    def koniec(item: dict, status: str = 'wgrane') -> None:
        poz[item['id']]['status'] = status
        rej['stany'][item['id']] = status
        W[item['rodzaj'] + '_' + status] += 1

    for it in man['zdjecia_zajec']:
        mid = zaj.get(it['data_zajec'])
        if not mid:
            brak_zajec.add(it['data_zajec'])
            continue
        if it['path'] in zdj or (upload(it) and insert('meeting_photos', {'meeting_id': mid, 'path': it['path'], 'caption': it['caption']})):
            koniec(it)
    for it in man['materialy']:
        if it['path'] in mat_path:
            koniec(it)
            continue
        if upload(it):
            mid = insert('materials', {'title': it['title'], 'kind': 'pdf', 'category': it['category'], 'path': it['path'],
                                       'meeting_id': zaj.get(it['data_zajec'] or ''), 'note': it['note']})
            if mid:
                mat_path[it['path']] = mid
                koniec(it)
    for it in man.get('lektury', []):
        if it['slug'] in lektury:
            koniec(it, 'juz_w_aplikacji')
            continue
        mpath = it['material_path']
        row = {'slug': it['slug'], 'kind': 'lektura', 'category': 'zajecia', 'title': it['title'][:200],
               'note': 'Wersja do czytania z lektorem; oryginał (PDF) w Materiałach.', 'body': it['body'],
               'files': [{'path': mpath, 'name': Path(mpath).name, 'size': it.get('bajty_pdf') or 0}],
               'source_date': (it.get('wyslano') or '')[:10] or None, 'meeting_id': zaj.get(it.get('data_zajec') or '')}
        aid = insert('archive_items', row)
        if aid:
            lektury[it['slug']] = aid
            koniec(it)
    for it in man['prace_domowe']:
        if it['status'] != 'w_paczce':
            continue
        g, d = zaj.get(it['given'] or ''), zaj.get(it['due'] or '')
        mpath = it['material'].get('path') or ''
        mid = mat_path.get(mpath)
        m_lek = re.match(r'^admin/archiwum/lektury/([^/]+)/', mpath)
        aid = lektury.get(m_lek.group(1)) if m_lek else lektury.get(it['material'].get('lektura_slug') or '')
        if not (g and d):
            brak_zajec.update(x for x in (it['given'], it['due']) if x and x not in zaj)
            W['praca_domowa_czeka_na_nastepne_zajecia'] += bool(g and not d)
            continue
        if praca_jest(g, it['title'], mid, aid, bool(it['material'].get('istniejacy'))):
            koniec(it, 'juz_w_aplikacji')
            continue
        row = {'given_meeting': g, 'due_meeting': d, 'title': it['title'], 'description': 'Z grupy WhatsApp.',
               'material_id': mid, 'archive_item_id': aid}
        if insert('homework', row):
            prace.append(row)
            koniec(it)
    for it in man['linki']:
        if it['url'] in mat_url or insert('materials', {'title': it['title'], 'kind': it['kind'], 'category': it['category'],
                                                        'url': it['url'], 'meeting_id': zaj.get(it['data_zajec'] or ''),
                                                        'note': it['note'][:2000]}):
            koniec(it)
    # podmiana materiałów, które są w aplikacji BEZ OCR9 — tym samym torem co lektury (`ocr9_zrodla.py --podmien --zdalnie`;
    # kopia oryginału zostaje w prywatne/zrodla_ocr9/oryginaly/). Ścieżka nieznana → szukana po md5 wśród PDF-ów materiałów.
    pdfy_mat = None
    for it in man.get('podmiany_ocr9', []):
        sciezka = it.get('storage')
        if not sciezka:
            lok = prywatne / it['lokalnie']
            md5 = hashlib.md5(lok.read_bytes()).hexdigest() if lok.is_file() else ''
            if pdfy_mat is None:
                pdfy_mat = [x for x in mat_path if x.lower().endswith('.pdf') and '/wa-' not in x]
            for kand in pdfy_mat:
                st, dane = w._http('GET', f'{pr.url}/storage/v1/object/{w.BUCKET}/{urllib.parse.quote(kand)}', pr._h())
                if st == 200 and isinstance(dane, bytes) and hashlib.md5(dane).hexdigest() == md5:
                    sciezka = kand
                    break
        if not sciezka:
            W['podmiana_ocr9_nie_znaleziono'] += 1
            continue
        if (podmien or _podmien_ocr9)(sciezka, prywatne):
            koniec(it)
        else:
            W['podmiana_ocr9_blad'] += 1
    zapisz_atomowo(paczka / 'pozycje.json', poz)
    zapisz_atomowo(wa / 'rejestr.json', rej)
    zapisz_atomowo(paczka / 'brak_zajec.json', sorted(brak_zajec))
    return {**dict(W), 'brak_zajec_w_bazie': len(brak_zajec)}


def _podmien_ocr9(sciezka: str, prywatne: Path) -> bool:
    import os
    import subprocess
    r = subprocess.run([sys.executable, str(Path(__file__).parent / 'ocr9_zrodla.py'), sciezka, '--podmien', '--zdalnie'],
                       env=dict(os.environ, TERAPIA_PRYWATNE=str(prywatne)), capture_output=True, text=True,
                       encoding='utf-8', errors='replace', timeout=7200)
    return r.returncode == 0 and 'podmieniono' in r.stdout


# ───────────────────────── CLI ─────────────────────────

def _domyslne_od(dzis: dt.date) -> dt.date:
    m = dzis.month - 2
    y = dzis.year + (m <= 0) * -1
    m = m + 12 if m <= 0 else m
    for d in range(dzis.day, 0, -1):
        try:
            return dt.date(y, m, d)
        except ValueError:
            continue
    return dzis


def main(argv: list[str] | None = None) -> int:
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # type: ignore[attr-defined]
    except Exception:
        pass
    ap = argparse.ArgumentParser(description='Import eksportu WhatsApp do TERAPII (domyślnie suchy bieg: tylko paczka)')
    ap.add_argument('--prywatne', default=str(REPO / 'prywatne'), help='folder prywatne/ (gitignored)')
    ap.add_argument('--zip', help='eksport .zip (domyślnie najnowszy w prywatne/whatsapp/zip/)')
    ap.add_argument('--od', help='pierwszy dzień zakresu RRRR-MM-DD (domyślnie: konfiguracja albo dziś minus 2 miesiące)')
    ap.add_argument('--bez-opisow', action='store_true', help='linki bez opisu z wiadomości (sam podpis z datą)')
    ap.add_argument('--ocr9', choices=('zdalnie', 'lokalnie', 'brak'), default='zdalnie',
                    help='OCR9 nowych PDF-ów: zdalnie = komputer Tomka (domyślnie, kanon), lokalnie = MSI, brak = tylko gotowe wersje')
    ap.add_argument('--bez-ocr9', action='store_true', help='= --ocr9 brak')
    ap.add_argument('--wgraj', action='store_true', help='wgraj gotową paczkę do Supabase grupy')
    ap.add_argument('--zgoda-prowadzacego', action='store_true', help='wymagane z --wgraj (wgranie tylko na słowo prowadzącego)')
    ap.add_argument('--ref', default='saxrwnubdylaicnliwyc')
    a = ap.parse_args(argv)
    prywatne = Path(a.prywatne)
    if a.wgraj:
        if not a.zgoda_prowadzacego:
            print('Wgranie tylko na słowo prowadzącego: dodaj --zgoda-prowadzacego.')
            return 2
        print(json.dumps(wgraj(prywatne, a.ref), ensure_ascii=False, indent=1))
        return 0
    k = _konfig(prywatne)
    od = dt.date.fromisoformat(a.od or k.get('od') or _domyslne_od(dt.date.today()).isoformat())
    if a.zip:
        zp = Path(a.zip)
    else:
        zipy = sorted((prywatne / 'whatsapp' / 'zip').glob('*.zip'))
        if not zipy:
            print('Brak eksportu w prywatne/whatsapp/zip/.')
            return 2
        zp = zipy[-1]
    raport = zbuduj(zp, prywatne, od, bez_opisow=a.bez_opisow, ocr9=None if a.bez_ocr9 or a.ocr9 == 'brak' else (ocr9_lokalnie if a.ocr9 == 'lokalnie' else ocr9_zdalnie))
    print(json.dumps(raport, ensure_ascii=False, indent=1))  # same liczby
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
