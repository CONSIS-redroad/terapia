// PATH: src/services/phone.ts | REQ-ID: TERAPIA-AUTH-TEL-01
// Wejście numerem telefonu (D044, migracja 0017). Konto telefoniczne = konto Supabase e-mail + hasło z adresem
// SYNTETYCZNYM `tel48XXXXXXXXX@terapia.invalid` (domena .invalid zarezerwowana — adres nigdy nie dostaje maili, nie ma Google).
// Ten sam wzór sprawdza baza (`public.jwt_telefon()`), więc zmiana tutaj = zmiana migracji.
// Bez importów — testowane `node --test tests/unit/phone.test.ts`.

export const PHONE_EMAIL_DOMAIN = 'terapia.invalid';
const PHONE_EMAIL_RE = /^tel(48[1-9]\d{8})@terapia\.invalid$/i;

/** Polski numer → „48” + 9 cyfr albo null. Przyjmuje spacje, myślniki, nawiasy, +48, 0048. */
export function normalizePhonePL(raw: string): string | null {
  const t = raw.trim();
  if (!t || /[a-z@]/i.test(t)) return null;
  let d = t.replace(/\D/g, '');
  if (d.startsWith('0048')) d = d.slice(2);
  if (d.length === 9) d = '48' + d;
  return /^48[1-9]\d{8}$/.test(d) ? d : null;
}

/** Adres konta dla numeru (po normalizacji). */
export function phoneEmail(norm: string): string {
  return `tel${norm}@${PHONE_EMAIL_DOMAIN}`;
}

/** Numer z adresu konta albo null (zwykły e-mail). */
export function phoneFromEmail(email: string | null | undefined): string | null {
  const m = PHONE_EMAIL_RE.exec((email ?? '').trim());
  return m ? m[1] : null;
}

/** „48600111222” → „+48 600 111 222”. */
export function formatPhone(norm: string): string {
  const n = norm.startsWith('48') ? norm.slice(2) : norm;
  return `+48 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
}

/** Jak pokazać login osoby: numer telefonu albo e-mail. */
export function displayLogin(email: string | null | undefined): string {
  const p = phoneFromEmail(email);
  return p ? formatPhone(p) : (email ?? '');
}

/** Pole „Telefon lub e-mail” → adres do logowania hasłem albo komunikat błędu. */
export function loginIdToEmail(raw: string): { email: string } | { error: string } {
  const t = raw.trim();
  if (t.includes('@')) {
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t) ? { email: t.toLowerCase() } : { error: 'Sprawdź adres e-mail.' };
  }
  const p = normalizePhonePL(t);
  return p ? { email: phoneEmail(p) } : { error: 'Wpisz numer telefonu (9 cyfr) albo adres e-mail.' };
}

export type LoginIntent =
  | { kind: 'first'; phone: string; code: string }   // pierwsze logowanie: numer + kod → ustaw hasło → imię → zasady → dolacz_kodem
  | { kind: 'signin'; email: string }
  | { kind: 'error'; error: string };

/** Jeden formularz na górze (prowadzący 02.12 19:15): numer + DOKŁADNIE 5 cyfr w polu hasła = kod grupy (pierwsze logowanie);
 *  hasło ma min. 8 znaków, więc się nie myli. Kod NIGDY nie staje się hasłem — trafia wyłącznie do RPC `dolacz_kodem`. */
export function classifyLogin(loginId: string, secret: string): LoginIntent {
  const id = loginIdToEmail(loginId);
  if ('error' in id) return { kind: 'error', error: id.error };
  const code = /^\s*\d{5}\s*$/.test(secret) ? secret.trim() : null;
  const phone = phoneFromEmail(id.email);
  if (code && phone) return { kind: 'first', phone, code };
  if (code) return { kind: 'error', error: 'Kod od prowadzącej działa tylko z numerem telefonu.' };
  return { kind: 'signin', email: id.email };
}

/** Kod grupy: dokładnie 5 cyfr (spacje ignorowane). */
export function normalizeGroupCode(raw: string): string | null {
  const d = raw.replace(/\s/g, '');
  return /^\d{5}$/.test(d) ? d : null;
}

export type JoinResult = { wynik: string; pozostalo?: number };

/** Odpowiedź `dolacz_kodem` → zdanie dla osoby nietechnicznej. `ok` = null (wchodzi). */
export function joinMessage(r: JoinResult): string | null {
  switch (r.wynik) {
    case 'ok':
    case 'juz_w_grupie':
      return null;
    case 'nie_pasuje': {
      const n = r.pozostalo ?? 0;
      return 'Numer albo kod się nie zgadza. Sprawdź kod od prowadzącej. Jeśli kod jest dobry, poproś prowadzącą, '
        + `żeby dopisała Twój numer do listy grupy.${n > 0 ? ` Zostało prób: ${n}.` : ' To była ostatnia próba — prowadząca wpuści Cię ręcznie.'}`;
    }
    case 'zablokowane':
      return 'Za dużo nieudanych prób kodu. Poczekaj — prowadząca wpuści Cię ręcznie.';
    case 'nieaktywny':
      return 'Kod grupy już nie działa (minął termin albo prowadząca go wyłączyła). Poczekaj — prowadząca wpuści Cię ręcznie albo poda nowy kod.';
    case 'imie_zajete':
      return 'Numer i kod się zgadzają, ale w grupie jest już osoba o tym imieniu. Prowadząca nada Ci rozróżnienie (np. „Ania K.”) i wpuści.';
    case 'nie_dotyczy':
      return 'Kod grupy działa tylko dla kont założonych numerem telefonu. Poczekaj — prowadząca wpuści Cię ręcznie.';
    default:
      return 'Nie udało się sprawdzić kodu. Poczekaj — prowadząca wpuści Cię ręcznie.';
  }
}

/** Najbliższy wtorek od dziś (dziś, jeśli dziś wtorek) w formacie RRRR-MM-DD — domyślne „ważny do” w panelu admina. */
export function nextTuesdayISO(from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + ((2 - d.getDay() + 7) % 7));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
