// PATH: src/services/noteCrypto.ts | REQ-ID: TERAPIA-CRYPTO-01
// Szyfrowanie prywatnych notatek PO STRONIE PRZEGLĄDARKI (D043; Bartek 20.11: „Terapia — dane osobowe, notatki szyfruj”,
// „kodowane nie przez PIN, tylko programowo”).
//   • DEK = losowy klucz AES-256-GCM, jeden na osobę. Wydaje go baza funkcją `moj_klucz_notatek()` (0016) WYŁĄCZNIE
//     zalogowanej osobie; w bazie leży zawinięty kluczem głównym z Supabase Vault. Uczestnik niczego nie wpisuje.
//   • W przeglądarce DEK importujemy jako NIEEKSPORTOWALNY CryptoKey i trzymamy tylko w pamięci karty (noteVault).
//   • pole = "rr1:" + Base64( IV[12] || szyfrogram+znacznik GCM ).
// Świadome decyzje (z D042, zostają):
//   1. Jawny prefiks „rr1:” zamiast heurystyki looksEncrypted() (CRM Aliny) — notatka uczestnika może sama wyglądać jak
//      Base64; prefiks = zero pomyłek i wersja formatu. `isEncrypted()` rozpoznaje stare JAWNE notatki (migracja).
//   2. AAD (dane uwierzytelnione) = osoba + zajęcia + pole: szyfrogramu nie da się przełożyć do innych zajęć / innej osoby
//      ani zamienić tytułu z treścią — odszyfrowanie takiej podmiany kończy się błędem, nie cudzą treścią.
//   3. Base64 kawałkami (bez `String.fromCharCode(...wielka_tablica)` — przy 60 KB notatce to przepełnia stos).
// Plik bez importów — testy jednostkowe uruchamia sam Node (`npm test`, globalny WebCrypto).

export const ENC_PREFIX = 'rr1:';
const FIELD_AAD = 'terapia/meeting_notes/v1/';

const subtle = () => globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();
const randomIV = () => globalThis.crypto.getRandomValues(new Uint8Array(12));

// ── Base64 ────────────────────────────────────────────────────────────────────
export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const join = (a: Uint8Array, b: ArrayBuffer): string => {
  const r = new Uint8Array(a.byteLength + b.byteLength);
  r.set(a, 0); r.set(new Uint8Array(b), a.byteLength);
  return toB64(r);
};

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** Czy pole jest naszym szyfrogramem (prefiks + poprawny Base64 o długości ≥ IV + znacznik). Stara jawna notatka → false.
 *  TA SAMA reguła co w bazie (0016: meeting_notes_*_len i wyzwalacz) — jawny tekst zaczynający się od „rr1:” jest jawny. */
export function isEncrypted(s: string | null | undefined): boolean {
  if (!s || !s.startsWith(ENC_PREFIX)) return false;
  const body = s.slice(ENC_PREFIX.length);
  return body.length >= 40 && body.length % 4 === 0 && B64_RE.test(body);
}

// ── Klucz ────────────────────────────────────────────────────────────────────
/** Klucz z bazy (Base64, 32 B) → nieeksportowalny CryptoKey AES-GCM. Zły rozmiar / nie-Base64 → Error('BAD_KEY').
 *  Bajty klucza zerujemy zaraz po imporcie (napisu Base64 JS wyzerować nie pozwala — znika z odśmiecaniem). */
export async function importDEK(b64: string): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = fromB64(b64); } catch { throw new Error('BAD_KEY'); }
  try {
    if (raw.length !== 32) throw new Error('BAD_KEY');
    return await subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

// ── Pola notatki ──────────────────────────────────────────────────────────────
export type NoteField = 'title' | 'note';
const fieldAad = (memberId: string, meetingId: string, field: NoteField) => te.encode(`${FIELD_AAD}${memberId}/${meetingId}/${field}`);

/** Zaszyfruj pole. Puste zostaje puste (pusta notatka ≠ treść; „usuwanie tylko przyciskiem” działa jak dotąd). */
export async function encryptField(plain: string, dek: CryptoKey, memberId: string, meetingId: string, field: NoteField): Promise<string> {
  if (plain === '') return '';
  const iv = randomIV();
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: fieldAad(memberId, meetingId, field) }, dek, te.encode(plain));
  return ENC_PREFIX + join(iv, ct);
}

/** Odszyfruj pole. Jawne (stara notatka sprzed szyfrowania) wraca bez zmian. Podmiana / uszkodzenie → wyjątek. */
export async function decryptField(stored: string, dek: CryptoKey, memberId: string, meetingId: string, field: NoteField): Promise<string> {
  if (!isEncrypted(stored)) return stored;
  const raw = fromB64(stored.slice(ENC_PREFIX.length));
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: fieldAad(memberId, meetingId, field) }, dek, raw.slice(12));
  return td.decode(pt);
}

/** Przytnij do `n` jednostek UTF-16, ale nie w połowie znaku (emoji = para surogatów; samotna połówka psuje zapis). */
export function clipUnits(s: string, n: number): string {
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n);
}
