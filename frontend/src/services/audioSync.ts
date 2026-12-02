// PATH: src/services/audioSync.ts | REQ-ID: TERAPIA-READER-AUDIO-SYNC-01
// Śledzenie NAGRANIA lektora w czytniku (0.15.1, D046, Bartek 02.12: „mając czas MP3 i ilość znaków podstawić w czytniku”).
// Czyste funkcje (bez DOM) — czas startu każdego czytanego bloku w nagraniu i blok dla danej sekundy.
//
// Wariant 1 (proporcjonalnie): start bloku = (waga bloków przed nim / waga wszystkich) × długość nagrania,
// waga = liczba znaków textContent (spacje zwinięte) + „znaki pauzy”. Pauzy dobrane na prawdziwym nagraniu ElevenLabs
// (310 s, 19 bloków; przerwy ciszy zmierzone z dźwięku, ~13,7 znaku/s):
//   • NAGLOWEK +14 znaków (~1 s) — tytuł rozdziału czytany wolniej, z pauzą po nim,
//   • PRZED_NAGLOWKIEM +28 znaków (~2 s) — koniec rozdziału: zwolnienie + cisza ~0,9 s przed nowym tytułem,
//   • AKAPIT +0 — granica akapitów w nagraniu nie jest dłuższa niż kropka w środku akapitu.
// Średni błąd startu rozdziałów 0,56 s (maks. 1,7 s) wobec 1,65 s (maks. 3,1 s) bez pauz.
//
// Wariant 2 (później, Whisper na komputerze Tomka): `body.audio_sync = [{ i, t }]` — i = indeks bloku w kolejności
// lektora (wszystkie [data-say] czytnika, od okładki), t = sekunda startu. Znaczniki mają pierwszeństwo; bloki między
// znacznikami dzielą odcinek proporcjonalnie (więc wystarczy też kilka znaczników, np. tylko rozdziały).

/** Rodzaj bloku: tytuł rozdziału, zwykły tekst (akapit, lista, cytat, wyróżnienie, lead) albo pomijany (okładka: tytuł, autor, motto — nagranie ich nie czyta). */
export type SyncKind = 'head' | 'text' | 'skip';
export interface SyncBlock { kind: SyncKind; chars: number }
export interface SyncPoint { i: number; t: number }

export const PAUZA = { NAGLOWEK: 14, PRZED_NAGLOWKIEM: 28, AKAPIT: 0 } as const;

/** Liczba znaków jak w lektorze przeglądarki: textContent ze zwiniętymi odstępami. */
export const syncChars = (text: string | null | undefined): number => (text ?? '').replace(/\s+/g, ' ').trim().length;

/** Waga każdego bloku (znaki + pauzy); pomijane = 0. */
export function blockWeights(blocks: SyncBlock[]): number[] {
  return blocks.map((b, i) => {
    if (b.kind === 'skip') return 0;
    let next: SyncBlock | undefined;
    for (let j = i + 1; j < blocks.length && !next; j++) if (blocks[j].kind !== 'skip') next = blocks[j];
    return Math.max(0, b.chars) + (b.kind === 'head' ? PAUZA.NAGLOWEK : PAUZA.AKAPIT) + (next?.kind === 'head' ? PAUZA.PRZED_NAGLOWKIEM : 0);
  });
}

/**
 * Sekunda startu każdego bloku. `sync` (wariant 2) ma pierwszeństwo; poza znacznikami — proporcjonalnie do wag
 * między sąsiednimi znacznikami (początek = 0 s, koniec = długość nagrania). Pusta lista = nie da się policzyć.
 */
export function blockStarts(blocks: SyncBlock[], duration: number, sync?: SyncPoint[]): number[] {
  const n = blocks.length;
  if (!n) return [];
  const okDur = Number.isFinite(duration) && duration > 0;
  const pts = (sync ?? []).filter(p => p.i >= 0 && p.i < n && (!okDur || p.t <= duration));
  if (!okDur && !pts.length) return [];
  const w = blockWeights(blocks);
  const cum = [0];
  for (const x of w) cum.push(cum[cum.length - 1] + x);
  // punkty podparcia: (indeks, sekunda); indeks n = koniec nagrania
  const anchors: SyncPoint[] = [];
  if (!pts.some(p => p.i === 0)) anchors.push({ i: 0, t: 0 });
  anchors.push(...pts);
  if (okDur) anchors.push({ i: n, t: duration });
  const out = new Array<number>(n);
  for (let k = 0; k < anchors.length; k++) {
    const a = anchors[k], b = anchors[k + 1];
    if (!b) { for (let i = a.i; i < n; i++) out[i] = a.t; break; }   // brak długości: za ostatnim znacznikiem stoimy
    const span = cum[b.i] - cum[a.i];
    for (let i = a.i; i < b.i; i++) out[i] = span > 0 ? a.t + ((cum[i] - cum[a.i]) / span) * (b.t - a.t) : a.t;
  }
  return out;
}

/** Indeks bloku czytanego w sekundzie `t` (ostatni o starcie ≤ t; przy równych — ostatni z nich). Szukanie binarne. */
export function blockAt(starts: number[], t: number): number {
  if (!starts.length) return -1;
  let lo = 0, hi = starts.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** `body.audio_sync` z bazy → poprawne znaczniki (rosnące i, niemalejące t); śmieci i cofnięcia czasu pomijane. */
export function parseAudioSync(v: unknown): SyncPoint[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const raw = v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
    .map(x => ({ i: Number(x.i), t: Number(x.t) }))
    .filter(p => Number.isInteger(p.i) && p.i >= 0 && Number.isFinite(p.t) && p.t >= 0)
    .sort((a, b) => a.i - b.i);
  const out: SyncPoint[] = [];
  for (const p of raw) {
    const last = out[out.length - 1];
    if (last && (p.i === last.i || p.t < last.t)) continue;
    out.push(p);
  }
  return out.length ? out : undefined;
}
