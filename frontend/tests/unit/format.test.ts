// PATH: tests/unit/format.test.ts | REQ-ID: TERAPIA-FORMAT-T1
// Separatory dni w czacie (11.12): Dzisiaj / Wczoraj / dzień tygodnia / data — w strefie Warszawy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, fmtDayLabel, fmtTime } from '../../src/services/format.ts';

const NOW = new Date('2026-12-11T14:00:00Z'); // piątek 15:00 w Warszawie

test('dayKey liczy dzień w strefie Warszawy, nie UTC', () => {
  assert.equal(dayKey('2026-12-10T23:30:00Z'), '2026-12-11'); // 00:30 czasu PL
  assert.equal(dayKey('2026-12-10T22:30:00Z'), '2026-12-10'); // 23:30 czasu PL
});

test('fmtDayLabel: Dzisiaj, Wczoraj, dzień tygodnia, data, inny rok', () => {
  assert.equal(fmtDayLabel('2026-12-11T06:00:00Z', NOW), 'Dzisiaj');
  assert.equal(fmtDayLabel('2026-12-10T23:30:00Z', NOW), 'Dzisiaj');
  assert.equal(fmtDayLabel('2026-12-10T10:00:00Z', NOW), 'Wczoraj');
  assert.equal(fmtDayLabel('2026-12-08T10:00:00Z', NOW), 'Wtorek');
  assert.equal(fmtDayLabel('2026-12-04T10:00:00Z', NOW), '4 grudnia');
  assert.equal(fmtDayLabel('2025-12-20T10:00:00Z', NOW), '20 grudnia 2025');
});

test('fmtTime = HH:MM czasu polskiego', () => {
  assert.equal(fmtTime('2026-12-11T06:05:00Z'), '07:05');
});
