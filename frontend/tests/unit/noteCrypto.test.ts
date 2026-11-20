// PATH: tests/unit/noteCrypto.test.ts | REQ-ID: TERAPIA-CRYPTO-T1
// Testy szyfrowania notatek (D043 — klucz z bazy, bez PIN-u). Uruchom: `npm test` (Node ≥ 22.18 — TypeScript bez kompilacji,
// WebCrypto wbudowane).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENC_PREFIX, clipUnits, decryptField, encryptField, fromB64, importDEK, isEncrypted, toB64 } from '../../src/services/noteCrypto.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MEET = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEET2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** Klucz tak, jak wydaje go baza (`moj_klucz_notatek()`): Base64 z 32 losowych bajtów. */
const newKeyB64 = () => toB64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
const newKey = () => importDEK(newKeyB64());

test('klucz z bazy → nieeksportowalny CryptoKey AES-GCM', async () => {
  const k = await newKey();
  assert.equal(k.extractable, false, 'klucza w pamięci nie da się wyeksportować');
  assert.equal(k.algorithm.name, 'AES-GCM');
  assert.equal((k.algorithm as AesKeyAlgorithm).length, 256);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', k));
});

test('zły klucz z bazy (za krótki / za długi / nie-Base64) → BAD_KEY', async () => {
  await assert.rejects(importDEK(toB64(new Uint8Array(16))), /BAD_KEY/);
  await assert.rejects(importDEK(toB64(new Uint8Array(33))), /BAD_KEY/);
  await assert.rejects(importDEK('to nie jest base64 !!!'), /BAD_KEY/);
  await assert.rejects(importDEK(''), /BAD_KEY/);
});

test('szyfruj → odszyfruj: polskie znaki, emoji, długa notatka', async () => {
  const dek = await newKey();
  const texts = ['Granice — przykład z pracy: „nie” to zdanie. Zażółć gęślą jaźń 🙂', 'x'.repeat(20000), 'ą'.repeat(200)];
  for (const t of texts) {
    const enc = await encryptField(t, dek, ME, MEET, 'note');
    assert.ok(enc.startsWith(ENC_PREFIX));
    assert.ok(isEncrypted(enc));
    assert.ok(!enc.includes('Granice'));
    assert.equal(await decryptField(enc, dek, ME, MEET, 'note'), t);
  }
});

test('ten sam klucz zaimportowany drugi raz (nowa karta / przeładowanie) czyta stare szyfrogramy', async () => {
  const b64 = newKeyB64();
  const enc = await encryptField('notatka z wczoraj', await importDEK(b64), ME, MEET, 'note');
  assert.equal(await decryptField(enc, await importDEK(b64), ME, MEET, 'note'), 'notatka z wczoraj');
});

test('ten sam tekst → za każdym razem inny szyfrogram (losowe IV)', async () => {
  const dek = await newKey();
  assert.notEqual(await encryptField('to samo', dek, ME, MEET, 'title'), await encryptField('to samo', dek, ME, MEET, 'title'));
});

test('puste pole zostaje puste (pusta notatka to nie treść)', async () => {
  const dek = await newKey();
  assert.equal(await encryptField('', dek, ME, MEET, 'title'), '');
  assert.equal(await decryptField('', dek, ME, MEET, 'title'), '');
});

test('rozpoznanie starej JAWNEJ notatki (migracja przy pierwszym wczytaniu klucza)', async () => {
  for (const plain of ['', 'Moja notatka', 'Abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH', 'rr1: tak zaczęłam notatkę', 'rr1:krótko', ENC_PREFIX])
    assert.equal(isEncrypted(plain), false, plain);
  const dek = await newKey();
  const plain = 'Stara notatka sprzed szyfrowania';
  assert.equal(await decryptField(plain, dek, ME, MEET, 'note'), plain, 'jawna wraca bez zmian');
  assert.equal(isEncrypted(await encryptField(plain, dek, ME, MEET, 'note')), true);
});

test('szyfrogram przeniesiony do innych zajęć / innej osoby / zamieniony tytuł↔treść → błąd, nie cudza treść', async () => {
  const dek = await newKey();
  const enc = await encryptField('tajne', dek, ME, MEET, 'note');
  await assert.rejects(decryptField(enc, dek, ME, MEET2, 'note'));
  await assert.rejects(decryptField(enc, dek, OTHER, MEET, 'note'));
  await assert.rejects(decryptField(enc, dek, ME, MEET, 'title'));
});

test('uszkodzony szyfrogram → błąd (aplikacja oznacza notatkę jako nieczytelną i blokuje jej edycję)', async () => {
  const dek = await newKey();
  const enc = await encryptField('tajne', dek, ME, MEET, 'note');
  const raw = fromB64(enc.slice(ENC_PREFIX.length)); raw[20] ^= 1;
  await assert.rejects(decryptField(ENC_PREFIX + toB64(raw), dek, ME, MEET, 'note'));
});

test('inny klucz (np. cudzy albo wymieniony w bazie) nie czyta szyfrogramów', async () => {
  const enc = await encryptField('stara', await newKey(), ME, MEET, 'note');
  await assert.rejects(decryptField(enc, await newKey(), ME, MEET, 'note'));
});

test('limity bazy 0016: szyfrogram maks. tytułu i treści mieści się w limicie', async () => {
  const dek = await newKey();
  const t = await encryptField('ż'.repeat(200), dek, ME, MEET, 'title');
  const n = await encryptField('€'.repeat(20000), dek, ME, MEET, 'note'); // 3 bajty na znak — najgorszy przypadek BMP
  assert.ok(t.length <= 1200, `tytuł ${t.length}`);
  assert.ok(n.length <= 110000, `treść ${n.length}`);
  assert.match(t, /^rr1:[A-Za-z0-9+/]+={0,2}$/);
});

test('przycinanie po pełnych znakach — emoji na granicy limitu nie zostaje rozcięte', () => {
  const t = 'a'.repeat(199) + '🙂';          // 201 jednostek UTF-16
  const c = clipUnits(t, 200);
  assert.equal(c, 'a'.repeat(199));
  assert.equal(new TextDecoder().decode(new TextEncoder().encode(c)), c, 'bez samotnego surogatu (U+FFFD)');
  assert.equal(clipUnits('ąę', 200), 'ąę');
  assert.equal(clipUnits('ab🙂', 4), 'ab🙂');
});
