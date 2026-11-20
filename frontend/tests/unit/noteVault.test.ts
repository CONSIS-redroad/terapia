// PATH: tests/unit/noteVault.test.ts | REQ-ID: TERAPIA-CRYPTO-T3
// Sejf klucza notatek (D043, bez PIN-u) z atrapą źródła danych — bez przeglądarki i bez bazy.
//   • klucz tylko w pamięci, nie w localStorage/sessionStorage; zmiana osoby / wylogowanie czyści go (R3-2);
//   • spóźniony klucz poprzedniej osoby nie wraca do pamięci; spóźniony niezapisany tekst innej osoby porzucony (R4-1);
//   • KEY_STALE: vaultRefresh zgłasza zmianę klucza; błąd pobrania → stan „error”, nic nie da się zaszyfrować;
//   • wylogowanie dokańcza rozpoczęte zapisy z kluczem (O4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  vaultDismissNotice, vaultForgetUser, vaultInit, vaultOpen, vaultOwner, vaultRefresh, vaultSeal, vaultSetSource, vaultSignOut, vaultState,
  vaultTrack, vaultUnsaved,
} from '../../src/services/noteVault.ts';
import { toB64 } from '../../src/services/noteCrypto.ts';

let me = 'osoba-a';
const keys = new Map<string, { dek: string; dekId: string }>();
let failNext = '';
let delayMs = 0;
let calls = 0;
const newKey = () => ({ dek: toB64(globalThis.crypto.getRandomValues(new Uint8Array(32))), dekId: globalThis.crypto.randomUUID() });
vaultSetSource({
  isDemo: false,
  currentUserId: () => me,
  myNoteKey: async () => {
    calls++;
    const who = me;                                   // jak RPC: klucz osoby z sesji w chwili wołania
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    if (failNext) { const m = failNext; failNext = ''; throw new Error(m); }
    if (!keys.has(who)) keys.set(who, newKey());
    return keys.get(who)!;
  },
});
const A_TEXT = { owner: 'osoba-a', meetingId: 'sp-1', title: 'Tytuł A', note: 'Prywatny tekst osoby A' };

test('pierwsze wczytanie: stan ready bez żadnego wpisywania; szyfrogram niesie wersję klucza; nic w storage', async () => {
  me = 'osoba-a'; vaultForgetUser();
  await vaultInit();
  assert.equal(vaultState().status, 'ready');
  const s = await vaultSeal('sp-1', 'Tytuł', 'Treść notatki');
  assert.match(s.note, /^rr1:/);
  assert.equal(s.dekId, keys.get('osoba-a')!.dekId);
  assert.equal(typeof (globalThis as { localStorage?: unknown }).localStorage, 'undefined', 'w Node nie ma storage — sejf go nie potrzebuje');
  const open = await vaultOpen({ 'sp-1': { meetingId: 'sp-1', title: s.title, note: s.note } });
  assert.equal(open['sp-1'].note, 'Treść notatki');
});

test('drugie vaultInit tej samej osoby nie pobiera klucza ponownie', async () => {
  me = 'osoba-a'; await vaultInit();
  const before = calls;
  await vaultInit(); await vaultInit();
  assert.equal(calls, before);
});

test('zmiana osoby: klucz A znika — B nie odczyta notatki A, a A nie pisze kluczem B', async () => {
  me = 'osoba-a'; vaultForgetUser(); await vaultInit();
  const sa = await vaultSeal('sp-1', '', 'tekst A');
  me = 'osoba-b'; await vaultInit();
  assert.equal(vaultOwner(), 'osoba-b');
  const view = await vaultOpen({ 'sp-1': { meetingId: 'sp-1', title: '', note: sa.note } });
  assert.equal(view['sp-1'].unreadable, true, 'klucz B (i AAD osoby B) nie czyta szyfrogramu A');
  assert.notEqual((await vaultSeal('sp-1', '', 'x')).dekId, sa.dekId);
});

test('wylogowanie: klucz znika, szyfrowanie niemożliwe, odczyt pusty', async () => {
  me = 'osoba-a'; vaultForgetUser(); await vaultInit();
  const sa = await vaultSeal('sp-1', '', 'tekst A');
  vaultForgetUser();
  assert.equal(vaultState().status, 'loading');
  await assert.rejects(vaultSeal('sp-1', 't', 'n'), /nie wczytał/);
  assert.deepEqual(await vaultOpen({ 'sp-1': { meetingId: 'sp-1', title: '', note: sa.note } }), {});
});

test('R3-2: spóźniona odpowiedź z kluczem A po wylogowaniu i zalogowaniu B — porzucona (B dostaje SWÓJ klucz)', async () => {
  me = 'osoba-a'; vaultForgetUser();
  delayMs = 50;
  const slowA = vaultInit();                         // A: pobieranie w locie
  vaultForgetUser();                                 // A się wylogowuje
  me = 'osoba-b';
  delayMs = 0;
  await vaultInit();                                 // B: szybko
  await slowA;                                       // odpowiedź A przychodzi później
  const s = await vaultSeal('sp-1', '', 'x');
  assert.equal(s.dekId, keys.get('osoba-b')!.dekId, 'w pamięci klucz B, nie A');
  assert.equal(vaultOwner(), 'osoba-b');
});

test('niezapisany tekst → zmiana osoby → unsaved i notice znikają (R3-2)', async () => {
  me = 'osoba-a'; vaultForgetUser(); await vaultInit();
  vaultUnsaved(A_TEXT, 'test');
  assert.equal(vaultState().unsaved?.length, 1);
  me = 'osoba-b'; await vaultInit();
  assert.equal(vaultState().unsaved, undefined, 'tekst A nie może przejść do B');
  assert.equal(vaultState().notice, undefined);
  assert.ok(!JSON.stringify(vaultState()).includes('Prywatny tekst osoby A'));
});

test('R4-1: spóźniony vaultUnsaved osoby A (pętla odmontowanego edytora) po zalogowaniu B — porzucony', async () => {
  me = 'osoba-r4a'; vaultForgetUser(); await vaultInit();
  const ownerA = vaultOwner();
  vaultForgetUser();
  me = 'osoba-r4b'; await vaultInit();
  vaultUnsaved({ owner: ownerA, meetingId: 'm1', title: 'Tytuł A', note: 'JAWNA TREŚĆ OSOBY A' }, 'Failed to fetch');
  assert.equal(vaultState().unsaved, undefined);
  assert.equal(vaultState().notice, undefined);
});

test('R4-1 para kontrolna: niezapisany tekst TEJ SAMEJ osoby zostaje do skopiowania; „Zamknij” go zapomina', async () => {
  me = 'osoba-r4c'; vaultForgetUser(); await vaultInit();
  vaultUnsaved({ owner: vaultOwner(), meetingId: 'm1', title: 'Tytuł C', note: 'tekst C' }, 'Failed to fetch');
  assert.equal(vaultState().unsaved?.[0]?.note, 'tekst C');
  vaultDismissNotice();
  assert.equal(vaultState().unsaved, undefined);
});

test('KEY_STALE: klucz wymieniony w bazie → vaultRefresh = true, nowa wersja; bez wymiany → false', async () => {
  me = 'osoba-k'; vaultForgetUser(); await vaultInit();
  const gen0 = vaultState().gen;
  assert.equal(await vaultRefresh(), false, 'ten sam klucz — brak zmiany');
  assert.equal(vaultState().gen, gen0, 'gen nie rośnie bez zmiany klucza');
  keys.set('osoba-k', newKey());                     // admin wymienił klucz
  assert.equal(await vaultRefresh(), true);
  assert.ok(vaultState().gen > gen0);
  assert.equal((await vaultSeal('sp-1', '', 'x')).dekId, keys.get('osoba-k')!.dekId);
});

test('błąd pobrania klucza → stan error, nic nie da się zaszyfrować; ponowna próba → ready', async () => {
  me = 'osoba-e'; vaultForgetUser();
  failNext = 'Failed to fetch';
  await vaultInit();
  assert.equal(vaultState().status, 'error');
  await assert.rejects(vaultSeal('sp-1', 't', 'n'), /nie wczytał/);
  await vaultInit();                                  // „Spróbuj ponownie”
  assert.equal(vaultState().status, 'ready');
});

test('baza bez 0016 → unavailable: notatki jawne jak przed 0.16 (para kontrolna wyzwalacza)', async () => {
  vaultSetSource({ isDemo: false, currentUserId: () => 'osoba-u', myNoteKey: async () => 'unavailable' });
  me = 'osoba-u'; vaultForgetUser(); await vaultInit();
  assert.equal(vaultState().status, 'unavailable');
  assert.deepEqual(await vaultSeal('sp-1', 't', 'n'), { title: 't', note: 'n' });
});

test('O4: wylogowanie czeka na rozpoczęty zapis (z kluczem), dopiero potem czyści klucz', async () => {
  vaultSetSource({ isDemo: false, currentUserId: () => me, myNoteKey: async () => { if (!keys.has(me)) keys.set(me, newKey()); return keys.get(me)!; } });
  me = 'osoba-o4'; vaultForgetUser(); await vaultInit();
  let sealedDuringSave = '';
  const save = (async () => { await new Promise(r => setTimeout(r, 30)); sealedDuringSave = (await vaultSeal('sp-1', '', 'dopisek')).note; return true; })();
  vaultTrack(save, () => null);
  const ok = await vaultSignOut();
  assert.equal(ok, true);
  assert.match(sealedDuringSave, /^rr1:/, 'zapis rozpoczęty przed wylogowaniem zaszyfrował się kluczem');
  assert.equal(vaultState().status, 'loading', 'po wylogowaniu klucza nie ma');
  await assert.rejects(vaultSeal('sp-1', '', 'x'));
});
