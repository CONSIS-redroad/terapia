// PATH: tests/unit/audioSync.test.ts | REQ-ID: TERAPIA-READER-AUDIO-SYNC-T1
// Mapa czasu nagrania (D046): proporcja do znaków + pauzy, szukanie binarne bloku, audio_sync ma pierwszeństwo. Teksty zmyślone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockAt, blockStarts, blockWeights, parseAudioSync, PAUZA, syncChars, type SyncBlock } from '../../src/services/audioSync.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('znaki jak lektor: textContent ze zwiniętymi odstępami', () => {
  assert.equal(syncChars('  Ala\n  ma   kota. '), 12);
  assert.equal(syncChars(null), 0);
});

test('bez pauz i bez okładki: start = znaki przed blokiem / wszystkie × długość', () => {
  const b: SyncBlock[] = [{ kind: 'text', chars: 100 }, { kind: 'text', chars: 300 }, { kind: 'text', chars: 600 }];
  const st = blockStarts(b, 100);
  assert.deepEqual(st.map(x => Math.round(x * 1000) / 1000), [0, 10, 40]);
});

test('pauzy: tytuł +NAGLOWEK, blok przed tytułem +PRZED_NAGLOWKIEM, okładka waży 0', () => {
  const b: SyncBlock[] = [
    { kind: 'skip', chars: 40 },   // tytuł na okładce
    { kind: 'text', chars: 60 },   // lead
    { kind: 'head', chars: 10 },
    { kind: 'text', chars: 200 },
  ];
  assert.deepEqual(blockWeights(b), [0, 60 + PAUZA.AKAPIT + PAUZA.PRZED_NAGLOWKIEM, 10 + PAUZA.NAGLOWEK, 200 + PAUZA.AKAPIT]);
  const st = blockStarts(b, 50);
  near(st[0], 0); near(st[1], 0);
  const total = blockWeights(b).reduce((a, x) => a + x, 0);
  near(st[2], (60 + PAUZA.AKAPIT + PAUZA.PRZED_NAGLOWKIEM) / total * 50);
  // przy równych startach (okładka i lead w 0 s) podświetla się lead, nie tytuł
  assert.equal(blockAt(st, 0), 1);
});

test('blockAt: binarnie, granice i przed pierwszym blokiem', () => {
  const st = [0, 5, 5, 12, 30];
  assert.equal(blockAt(st, -1), 0);
  assert.equal(blockAt(st, 0), 0);
  assert.equal(blockAt(st, 4.99), 0);
  assert.equal(blockAt(st, 5), 2);
  assert.equal(blockAt(st, 11.9), 2);
  assert.equal(blockAt(st, 12), 3);
  assert.equal(blockAt(st, 999), 4);
  assert.equal(blockAt([], 3), -1);
  // zgodność z przeszukaniem liniowym na losowych danych
  const big = Array.from({ length: 500 }, (_, i) => i * 1.7 + (i % 7 === 0 ? 0 : 0.3));
  for (let k = 0; k < 2000; k++) {
    const t = Math.random() * 900;
    let lin = 0; big.forEach((x, i) => { if (x <= t) lin = i; });
    assert.equal(blockAt(big, t), lin);
  }
});

test('audio_sync ma pierwszeństwo; między znacznikami proporcjonalnie', () => {
  const b: SyncBlock[] = [{ kind: 'text', chars: 100 }, { kind: 'text', chars: 100 }, { kind: 'text', chars: 100 }, { kind: 'text', chars: 100 }];
  const st = blockStarts(b, 100, [{ i: 1, t: 7 }, { i: 3, t: 80 }]);
  near(st[0], 0); near(st[1], 7); near(st[2], 7 + (80 - 7) / 2); near(st[3], 80);
  // pełny komplet znaczników = dokładnie one
  const full = blockStarts(b, 100, [{ i: 0, t: 1 }, { i: 1, t: 2 }, { i: 2, t: 50 }, { i: 3, t: 51 }]);
  assert.deepEqual(full, [1, 2, 50, 51]);
  // znacznik poza nagraniem / poza listą bloków pomijany
  assert.deepEqual(blockStarts(b, 100, [{ i: 9, t: 3 }, { i: 2, t: 500 }]).map(Math.round), [0, 25, 50, 75]);
});

test('bez długości nagrania: same znaczniki albo nic', () => {
  const b: SyncBlock[] = [{ kind: 'text', chars: 10 }, { kind: 'text', chars: 10 }];
  assert.deepEqual(blockStarts(b, NaN), []);
  assert.deepEqual(blockStarts(b, Infinity, [{ i: 1, t: 4 }]), [0, 4]);
  assert.deepEqual(blockStarts([], 10), []);
});

test('parseAudioSync: odsiewa śmieci, sortuje, odrzuca cofnięcie czasu i duplikaty', () => {
  assert.equal(parseAudioSync(undefined), undefined);
  assert.equal(parseAudioSync('x'), undefined);
  assert.equal(parseAudioSync([null, 1, 'a', { i: -1, t: 2 }, { i: 1.5, t: 2 }, { i: 2, t: -3 }]), undefined);
  assert.deepEqual(parseAudioSync([{ i: 3, t: 9 }, { i: '1', t: '2.5' }, { i: 2, t: 1 }, { i: 1, t: 4 }, { i: 5, t: 20 }]),
    [{ i: 1, t: 2.5 }, { i: 3, t: 9 }, { i: 5, t: 20 }]);
});
