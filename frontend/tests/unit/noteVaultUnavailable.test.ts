// PATH: tests/unit/noteVaultUnavailable.test.ts | REQ-ID: TERAPIA-CRYPTO-T4
// Adwersarz D043 / O1 (repro: terapia-adw-bezpin/frontend/tests/adw/adw_unavailable.test.ts, wpięte jako stały test):
// karta otwarta, gdy baza nie miała jeszcze 0016 („unavailable”), NIE może zostać w trybie jawnym na zawsze, a szyfrogram
// z innego urządzenia nie może trafić do edytora jako „treść” (ani zostać nadpisany jawnym zapisem).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECHECK_MS, vaultForgetUser, vaultInit, vaultOpen, vaultRecheck, vaultSeal, vaultSetSource, vaultState } from '../../src/services/noteVault.ts';
import { encryptField, importDEK, toB64 } from '../../src/services/noteCrypto.ts';

let fnPresent = false;          // false = PostgREST zwraca PGRST202 (funkcji brak / schema cache)
let calls = 0;
const dekB64 = toB64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
vaultSetSource({
  isDemo: false,
  currentUserId: () => 'osoba-a',
  myNoteKey: async () => { calls++; return fnPresent ? { dek: dekB64, dekId: 'k1' } : 'unavailable'; },
});
const settle = () => new Promise(r => setTimeout(r, 20));

test('O1(a): w trybie jawnym szyfrogram = unreadable (pusta treść), jawna notatka bez zmian', async () => {
  fnPresent = false; vaultForgetUser(); await vaultInit();
  assert.equal(vaultState().status, 'unavailable');
  const key = await importDEK(dekB64);
  const ct = await encryptField('Moja prywatna notatka', key, 'osoba-a', 'sp-1', 'note');
  const view = await vaultOpen({
    'sp-1': { meetingId: 'sp-1', title: '', note: ct },
    'sp-2': { meetingId: 'sp-2', title: 'jawny', note: 'jawna treść' },
  });
  assert.equal(view['sp-1'].unreadable, true);
  assert.equal(view['sp-1'].note, '', 'szyfrogram nie trafia do edytora jako treść');
  assert.equal(view['sp-2'].note, 'jawna treść');
  assert.equal(view['sp-2'].unreadable, undefined);
});

test('O1(c): po zobaczeniu szyfrogramu zapis jawny jest odrzucany (nie nadpisze szyfrowanej bazy)', async () => {
  // poprzedni test zostawił seenCipher (ta sama sesja osoby); funkcji dalej brak
  assert.equal(vaultState().status, 'unavailable');
  await assert.rejects(vaultSeal('sp-2', 'nowy tytuł', 'nowa jawna treść'), /szyfrowane na innym urządzeniu/);
});

test('O1(c) para kontrolna: świeża sesja bez szyfrogramów w trybie jawnym zapisuje jawnie (jak przed 0.16)', async () => {
  fnPresent = false; vaultForgetUser(); await vaultInit();
  await vaultOpen({ 'sp-2': { meetingId: 'sp-2', title: 'jawny', note: 'jawna treść' } });
  assert.deepEqual(await vaultSeal('sp-2', 't', 'n'), { title: 't', note: 'n' });
});

test('O1(b): po wgraniu 0016 karta przechodzi w tryb szyfrowany bez przeładowania; limit częstotliwości działa', async () => {
  fnPresent = false; vaultForgetUser(); await vaultInit();
  assert.equal(vaultState().status, 'unavailable');
  fnPresent = true;                         // migracja 0016 wgrana — karta żyje dalej (PWA)
  const before = calls;
  await vaultInit(); await vaultRecheck();  // zaraz po sprawdzeniu — w limicie RECHECK_MS: bez nowego RPC
  assert.equal(calls - before, 0, `w limicie ${RECHECK_MS} ms nie pytamy ponownie`);
  assert.equal(vaultState().status, 'unavailable');
  const gen0 = vaultState().gen;
  await vaultRecheck(true);                 // np. focus po czasie / przed zapisem po limicie
  assert.equal(vaultState().status, 'ready');
  assert.ok(vaultState().gen > gen0, 'nowy gen → useGroup zaszyfruje stare jawne notatki');
  const s = await vaultSeal('sp-1', '', 'teraz szyfrowane');
  assert.match(s.note, /^rr1:/);
  assert.equal(s.dekId, 'k1');
});

test('O1(b): szyfrogram zobaczony w trybie jawnym sam wymusza sprawdzenie (bez czekania na limit)', async () => {
  fnPresent = false; vaultForgetUser(); await vaultInit();
  const key = await importDEK(dekB64);
  const ct = await encryptField('x', key, 'osoba-a', 'sp-1', 'note');
  fnPresent = true;
  await vaultOpen({ 'sp-1': { meetingId: 'sp-1', title: '', note: ct } });
  await settle();
  assert.equal(vaultState().status, 'ready');
});
