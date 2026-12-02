// PATH: tests/unit/phone.test.ts | REQ-ID: TERAPIA-AUTH-TEL-T1
// Numer → adres syntetyczny (D044). Numery zmyślone: 48 10x… (kierunkowego 10 nie ma w polskim planie numeracji).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyLogin, displayLogin, formatPhone, joinMessage, loginIdToEmail, nextTuesdayISO, normalizeGroupCode, normalizePhonePL, phoneEmail, phoneFromEmail,
} from '../../src/services/phone.ts';

test('normalizacja PL: 9 cyfr, +48, 0048, spacje i myślniki', () => {
  for (const raw of ['100 000 001', '100-000-001', '+48 100 000 001', '0048100000001', '48100000001', ' (+48) 100000001 '])
    assert.equal(normalizePhonePL(raw), '48100000001', raw);
});

test('normalizacja PL: odrzuca za krótkie, za długie, z literami, zaczynające się od 0, e-mail', () => {
  for (const raw of ['', '10000000', '1000000011', '+49 100 000 001', '010000000', 'abc100000001', 'ola@x.pl', '48 012 345 678'])
    assert.equal(normalizePhonePL(raw), null, raw);
});

test('adres syntetyczny w obie strony i zgodny z wzorem bazy (0017 jwt_telefon)', () => {
  const e = phoneEmail('48100000001');
  assert.equal(e, 'tel48100000001@terapia.invalid');
  assert.match(e, /^tel(48[1-9][0-9]{8})@terapia\.invalid$/);
  assert.equal(phoneFromEmail(e), '48100000001');
  assert.equal(phoneFromEmail('TEL48100000001@TERAPIA.INVALID'), '48100000001');
  assert.equal(phoneFromEmail('ola@gmail.com'), null);
  assert.equal(phoneFromEmail('tel48100000001@terapia.invalid.pl'), null);
  assert.equal(phoneFromEmail(undefined), null);
});

test('wyświetlanie: numer zamiast adresu syntetycznego', () => {
  assert.equal(formatPhone('48100000001'), '+48 100 000 001');
  assert.equal(displayLogin('tel48100000001@terapia.invalid'), '+48 100 000 001');
  assert.equal(displayLogin('ola@gmail.com'), 'ola@gmail.com');
});

test('pole „Telefon lub e-mail”', () => {
  assert.deepEqual(loginIdToEmail('100 000 001'), { email: 'tel48100000001@terapia.invalid' });
  assert.deepEqual(loginIdToEmail(' Ola@Przyklad.PL '), { email: 'ola@przyklad.pl' });
  assert.ok('error' in loginIdToEmail('12345'));
  assert.ok('error' in loginIdToEmail('ola@'));
});

test('jeden formularz: numer + 5 cyfr = pierwsze logowanie; hasło ≥ 8 = logowanie; kod nie jest hasłem', () => {
  assert.deepEqual(classifyLogin('100 000 001', '12345'), { kind: 'first', phone: '48100000001', code: '12345' });
  assert.deepEqual(classifyLogin('+48100000001', ' 12345 '), { kind: 'first', phone: '48100000001', code: '12345' });
  assert.deepEqual(classifyLogin('100 000 001', 'moje-haslo'), { kind: 'signin', email: 'tel48100000001@terapia.invalid' });
  assert.deepEqual(classifyLogin('100 000 001', '12345678'), { kind: 'signin', email: 'tel48100000001@terapia.invalid' });
  assert.deepEqual(classifyLogin('ola@przyklad.pl', 'moje-haslo'), { kind: 'signin', email: 'ola@przyklad.pl' });
  assert.equal(classifyLogin('ola@przyklad.pl', '12345').kind, 'error');   // kod tylko z numerem
  assert.equal(classifyLogin('123', '12345').kind, 'error');
});

test('kod grupy: dokładnie 5 cyfr', () => {
  assert.equal(normalizeGroupCode('12345'), '12345');
  assert.equal(normalizeGroupCode('12 345'), '12345');
  for (const raw of ['1234', '123456', '12a45', '']) assert.equal(normalizeGroupCode(raw), null, raw);
});

test('komunikaty: numer spoza listy i zły kod — to samo zdanie; ok = wchodzi', () => {
  assert.equal(joinMessage({ wynik: 'ok' }), null);
  const m = joinMessage({ wynik: 'nie_pasuje', pozostalo: 3 })!;
  assert.match(m, /Numer albo kod się nie zgadza/);
  assert.match(m, /Zostało prób: 3/);
  assert.match(joinMessage({ wynik: 'nie_pasuje', pozostalo: 0 })!, /ostatnia próba/);
  for (const w of ['zablokowane', 'nieaktywny', 'imie_zajete', 'nie_dotyczy', 'cos_nowego']) assert.ok(joinMessage({ wynik: w }), w);
});

test('najbliższy wtorek (dziś, jeśli wtorek)', () => {
  assert.equal(nextTuesdayISO(new Date(2026, 11, 2)), '2026-12-08');   // środa 02.12 → wtorek 08.12
  assert.equal(nextTuesdayISO(new Date(2026, 11, 8)), '2026-12-08');   // wtorek
  assert.equal(nextTuesdayISO(new Date(2026, 11, 7)), '2026-12-08');   // poniedziałek
});
