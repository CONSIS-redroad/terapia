// PATH: tests/unit/formatSpojnosc.test.ts | REQ-ID: TERAPIA-CRYPTO-T5
// Adwersarz D043 / F4: `isEncrypted()` w aplikacji i reguła formatu w bazie (0016: limity + wyzwalacz) muszą mówić
// TO SAMO — inaczej aplikacja wyśle coś, co baza uzna za jawne (odmowa), albo jawny tekst „rr1: …” zostanie wzięty za szyfrogram.
// Test czyta regułę WPROST z pliku migracji (zmiana w SQL bez zmiany w aplikacji = czerwony test) i porównuje na próbkach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENC_PREFIX, isEncrypted, toB64 } from '../../src/services/noteCrypto.ts';

const SQL = fs.readFileSync(new URL('../../../supabase/migrations/0016_szyfrowanie_notatek.sql', import.meta.url), 'utf8');

/** Reguła z wyzwalacza: `x ~ '<wzorzec>' and char_length(x) >= N and (char_length(x) - 4) % 4 = 0`. */
const m = SQL.match(/enc_t := new\.title ~ '([^']+)' and char_length\(new\.title\) >= (\d+) and \(char_length\(new\.title\) - (\d+)\) % 4 = 0;/);
test('reguła formatu jest w wyzwalaczu i w obu limitach w tej samej postaci', () => {
  assert.ok(m, 'nie znaleziono reguły formatu w meeting_notes_require_enc');
  const [, re, min] = m!;
  assert.equal(SQL.split(`~ '${re}' and char_length(`).length - 1, 6, 'wyzwalacz ×2 + bezpiecznik ×2 + limity ×2 — ta sama reguła wszędzie');
  assert.equal(Number(min), ENC_PREFIX.length + 40);
});

test('isEncrypted() ≡ reguła bazy na próbkach brzegowych i losowych', () => {
  const [, re, min, pre] = m!;
  const rx = new RegExp(re);
  const db = (s: string) => rx.test(s) && s.length >= Number(min) && (s.length - Number(pre)) % 4 === 0;
  const samples = [
    '', 'rr1:', 'rr1: tak zaczęłam notatkę', 'rr1:' + 'A'.repeat(39), 'rr1:' + 'A'.repeat(40), 'rr1:' + 'A'.repeat(41),
    'rr1:' + 'A'.repeat(42) + '==', 'rr1:' + 'A'.repeat(43) + '=', 'rr1:' + 'A'.repeat(44) + '===', 'rr1:' + 'A'.repeat(44) + 'ok',
    'RR1:' + 'A'.repeat(44), 'xrr1:' + 'A'.repeat(44), 'rr1:' + 'A'.repeat(44) + '\n', 'rr1:' + 'A/+'.repeat(20),
    'Abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH',
  ];
  for (let i = 0; i < 300; i++) {
    const n = 20 + Math.floor(Math.random() * 60);
    const body = toB64(globalThis.crypto.getRandomValues(new Uint8Array(n)));
    samples.push('rr1:' + body, 'rr1:' + body.slice(0, -1), 'rr1:' + body + 'x');
  }
  for (const s of samples) assert.equal(isEncrypted(s), db(s), JSON.stringify(s.slice(0, 60)));
});
