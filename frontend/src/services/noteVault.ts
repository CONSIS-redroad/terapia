// PATH: src/services/noteVault.ts | REQ-ID: TERAPIA-CRYPTO-02
// Sejf klucza notatek (D043 — klucz „programowy”, bez PIN-u). DEK przychodzi z bazy (`moj_klucz_notatek()`, tylko dla
// zalogowanej osoby), od razu jest importowany jako NIEEKSPORTOWALNY CryptoKey i żyje WYŁĄCZNIE w pamięci tej karty —
// nie w localStorage/sessionStorage. Czyścimy go przy wylogowaniu i zmianie osoby.
// Stany: loading → (ready | unavailable | error).
//   ready       = klucz w pamięci, notatki szyfrowane/odszyfrowywane;
//   unavailable = baza bez migracji 0016 (brak funkcji) → notatki działają jawnie jak przed 0.16, nic nie psujemy;
//   error       = klucza nie udało się pobrać (sieć) → notatek nie pokazujemy i nie zapisujemy; „Spróbuj ponownie”.
// Co zostało z rund adwersarza D042 (wariant z PIN-em):
//   O2    — każdy zapis niesie `dekId`, baza odrzuca nieaktualny klucz (KEY_STALE). Teraz: aplikacja SAMA pobiera klucz
//           od nowa (vaultRefresh) i ponawia zapis; nieczytelne notatki → najpierw sprawdzenie, czy klucz jest aktualny.
//   O4    — wylogowanie najpierw dokańcza kolejkę zapisów edytorów (z kluczem), dopiero potem czyści klucz (vaultSignOut);
//           nieudany zapis = trwały komunikat (`notice`, NoteNotice w App), nie w edytorze, który i tak znika.
//   R2-3  — niezapisany tekst (błąd zapisu, edytor już odmontowany) tylko w pamięci karty (`unsaved`), do skopiowania.
//   R3-2/R4-1 — nic po poprzedniej osobie: zmiana osoby/wylogowanie czyści klucz, tekst i komunikat; spóźniony tekst
//           innej osoby (pętla odmontowanego edytora) jest porzucany.
// Adwersarz D043 (20.11):
//   O1 — „unavailable” nie jest już trwały: karta pyta ponownie o funkcję klucza (focus / powrót do karty / przed zapisem,
//        najwyżej co RECHECK_MS); gdy 0016 już jest — przechodzi w tryb szyfrowany bez przeładowania. W trybie jawnym każde
//        pole wyglądające na szyfrogram = notatka `unreadable` (edycja i nadpisanie zablokowane), a po zobaczeniu
//        jakiegokolwiek szyfrogramu w tej sesji zapis jawny jest odrzucany (baza jest już szyfrowana gdzie indziej).
//   O3 — zmiana osoby bez przeładowania: AuthGate woła vaultInit po ustawieniu nowego uid; vaultRetry() = ponowne pobranie
//        także z „wczytuję” (zawieszone żądanie), przycisk pokazuje NoteKeyStatus po czasie.
// Odpadło razem z PIN-em: ustawianie/zmiana/reset PIN-u, blokada po bezczynności i „Zablokuj” (bez PIN-u odblokowanie
// byłoby automatyczne — blokada niczego by nie chroniła), R3-1 (ukrywanie niezapisanego tekstu przy blokadzie).
// Bez wartościowego importu groupData (źródło wstrzykuje groupData.ts przez vaultSetSource) — test jednostkowy w samym Node
// ładuje ten plik. Rozszerzenia „.ts” w importach: Node bez kompilacji ich wymaga, Vite/tsc przyjmują.
import { decryptField, encryptField, importDEK, isEncrypted } from './noteCrypto.ts';
import type { GroupDataSource } from './groupData.ts';
import type { MeetingNote } from '../types/group.ts';

/** To, czego sejf potrzebuje od źródła danych (demo albo Supabase). */
export type VaultSource = Pick<GroupDataSource, 'isDemo' | 'currentUserId' | 'myNoteKey'>;
let src: VaultSource | null = null;
/** Podpina źródło danych (groupData.ts przy starcie; testy — atrapę). */
export function vaultSetSource(s: VaultSource) { src = s; }
const source = (): VaultSource => {
  if (!src) throw new Error('Sejf notatek bez źródła danych');
  return src;
};

export type VaultStatus = 'loading' | 'ready' | 'unavailable' | 'error';
/** Niezapisany tekst + WŁAŚCICIEL (uid osoby, która go pisała) — R4-1: spóźnione wywołanie po zmianie osoby jest porzucane. */
export interface UnsavedNote { owner: string; meetingId: string; title: string; note: string }
export interface VaultState {
  status: VaultStatus;
  /** Numer klucza w tej karcie — rośnie przy każdym nowym kluczu (useGroup przelicza wtedy notatki i migruje jawne). */
  gen: number;
  /** Niezapisany tekst do skopiowania — tylko w pamięci tej karty (R2-3). */
  unsaved?: UnsavedNote[];
  /** Powód stanu „error” (dla ekranu). */
  error?: string;
  /** Trwały komunikat globalny: zmiana notatki NIE została zapisana (wylogowanie / zapis z odmontowanego edytora). */
  notice?: string;
}

/** Jak często (najwyżej) karta w trybie jawnym pyta, czy funkcja klucza już jest (O1 adwersarza). */
export const RECHECK_MS = 30_000;
/** Ile najdłużej wylogowanie czeka na dokończenie zapisów (wolne łącze). Potem i tak wylogowuje, z komunikatem. */
const DRAIN_MAX_MS = 30_000;

let state: VaultState = { status: 'loading', gen: 0 };
let dek: CryptoKey | null = null;
let dekId: string | null = null;
let uid = '';
let gen = 0;
/** Numer bieżącego pobierania klucza — odpowiedź starszego (po zmianie osoby / ponowieniu) jest porzucana. */
let loadSeq = 0;
let loading: Promise<void> | null = null;
/** Tryb jawny (bez 0016): kiedy ostatnio pytaliśmy o funkcję klucza i czy w tej sesji widzieliśmy szyfrogram (O1). */
let lastCheck = 0;
let seenCipher = false;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach(f => f());
const emit = (s: Partial<VaultState> & { status: VaultStatus }) => {
  state = { status: s.status, gen, error: s.error, notice: state.notice, unsaved: state.unsaved };
  notify();
};
export const vaultState = () => state;
export const vaultSubscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** Id klucza w pamięci (do zapisu) — null, gdy klucza nie ma. */
export const vaultDekId = () => (dek ? dekId : null);
/** Czy wolno teraz zapisać notatkę (klucz jest albo baza bez szyfrowania). */
export const vaultCanSeal = () => state.status === 'ready' || state.status === 'unavailable';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const STALE_MSG = 'Klucz notatek zmienił się w międzyczasie — odśwież stronę. Skopiuj najpierw wpisany tekst.';

// ── trwały komunikat ─────────────────────────────────────────────────────────
export function vaultNotice(text: string) { state = { ...state, notice: text }; notify(); }
/** Zamknięcie komunikatu kasuje też niezapisany tekst z pamięci (użytkownik zdecydował). */
export function vaultDismissNotice() { state = { ...state, notice: undefined, unsaved: undefined }; notify(); }
/** Zapamiętaj (w pamięci karty) niezapisany tekst notatki + komunikat (R2-3). Jedna pozycja na zajęcia — najnowsza. */
export function vaultUnsaved(u: UnsavedNote, why: string) {
  // R4-1: tekst tylko dla właściciela — po wylogowaniu / zmianie osoby porzucamy go po cichu (bez logu treści)
  if (!u.owner || u.owner !== uid) return;
  const list = (state.unsaved ?? []).filter(x => x.meetingId !== u.meetingId);
  state = { ...state, unsaved: [...list, u], notice: `Ostatnia zmiana w notatce NIE została zapisana (${why}). Niezapisany tekst jest tylko w tej karcie — skopiuj go.` };
  notify();
}
/** Zapis jednak doszedł — usuń tę pozycję z niezapisanych. */
export function vaultSavedOk(meetingId: string) {
  if (!state.unsaved?.some(x => x.meetingId === meetingId)) return;
  const unsaved = state.unsaved.filter(x => x.meetingId !== meetingId);
  state = { ...state, unsaved: unsaved.length ? unsaved : undefined, notice: unsaved.length ? state.notice : undefined };
  notify();
}
/** Kto jest teraz zalogowany w sejfie (edytor zapamiętuje to przy montowaniu jako właściciela tekstu). */
export const vaultOwner = () => uid;

// ── kolejka zapisów edytorów (O4 — dokończenie przed wylogowaniem) ──────────────
const pending = new Map<Promise<boolean>, () => UnsavedNote | null>();
const flushers = new Set<() => void>();
/** Edytor zgłasza swoją pętlę zapisów (true = zapisane, false = błąd) i jak odczytać to, czego jeszcze nie zapisano. */
export function vaultTrack(p: Promise<boolean>, unsavedOf: () => UnsavedNote | null): Promise<boolean> {
  pending.set(p, unsavedOf);
  void p.finally(() => pending.delete(p));
  return p;
}
/** Edytor rejestruje „zapisz teraz” (zmiany czekające na autozapis) — woła je wylogowanie przed czyszczeniem klucza. */
export function vaultRegisterFlusher(f: () => void): () => void { flushers.add(f); return () => { flushers.delete(f); }; }

/** Zapis trwa dłużej niż czeka wylogowanie — przenieś niezapisany tekst do komunikatu, zanim klucz zniknie (R2-3). */
function keepUnsaved(why: string) {
  for (const get of pending.values()) {
    const u = get();
    if (u) vaultUnsaved(u, why);
  }
}

/** Demo: test może skrócić czas czekania (localStorage 'terapia_test_drain_ms'); wersja z bazą — zawsze 30 s. */
function drainMax(): number {
  if (!src?.isDemo) return DRAIN_MAX_MS;
  try { return Number(localStorage.getItem('terapia_test_drain_ms')) || DRAIN_MAX_MS; } catch { return DRAIN_MAX_MS; }
}

/** Dokończ rozpoczęte i czekające zapisy edytorów. false = coś nie doszło (tekst trafia do `unsaved`). */
export async function vaultDrain(): Promise<boolean> {
  const until = Date.now() + drainMax();
  let ok = true;
  for (let round = 0; round < 20; round++) {
    flushers.forEach(f => { try { f(); } catch { /* edytor sam pokaże błąd */ } });
    await Promise.resolve();
    if (!pending.size) break;
    const left = until - Date.now();
    if (left <= 0) { keepUnsaved('zapis trwał za długo'); return false; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const res = await Promise.race([
      Promise.all([...pending.keys()]),
      new Promise<'timeout'>(r => { timer = setTimeout(() => r('timeout'), left); }),
    ]).finally(() => clearTimeout(timer));
    if (res === 'timeout') { keepUnsaved('zapis trwał za długo'); return false; }
    if (res.some(x => !x)) ok = false;
  }
  return ok;
}

// ── klucz ────────────────────────────────────────────────────────────────────
/** Pobierz klucz z bazy dla osoby `me` i podmień w pamięci. Starsza odpowiedź (inna osoba, nowsze pobieranie) — porzucona. */
async function load(me: string): Promise<void> {
  const seq = ++loadSeq;
  try {
    const r = await source().myNoteKey();
    if (seq !== loadSeq || me !== uid) return;
    lastCheck = Date.now();
    if (r === 'unavailable') {
      const was = state.status === 'unavailable';
      dek = null; dekId = null;
      if (!was) { gen++; emit({ status: 'unavailable' }); }
      return;
    }
    const key = await importDEK(r.dek);
    if (seq !== loadSeq || me !== uid) return;
    const changed = r.dekId !== dekId || !dek;
    dek = key; dekId = r.dekId;
    if (changed) gen++;
    emit({ status: 'ready' });
  } catch (e) {
    if (seq !== loadSeq || me !== uid) return;
    // klucza w pamięci nie zostawiamy w stanie błędu — nie wiemy, czy jest aktualny
    dek = null; dekId = null;
    emit({ status: 'error', error: msg(e) });
  }
}

/** Wczytaj klucz zalogowanej osoby (raz; zmiana osoby czyści wszystko po poprzedniej — R3-2). */
export function vaultInit(): Promise<void> {
  const me = source().currentUserId();
  if (me !== uid) { vaultForgetUser(); uid = me; }
  if (!me) return Promise.resolve();                 // nikt jeszcze niezalogowany — AuthGate zawoła po ustawieniu uid (O3)
  if (state.status === 'ready' || state.status === 'unavailable') return Promise.resolve();
  if (!loading) {
    if (state.status !== 'loading') emit({ status: 'loading' });
    loading = load(me).finally(() => { loading = null; });
  }
  return loading;
}

/** „Spróbuj ponownie” — także gdy poprzednie pobieranie zawisło (O3): nowe żądanie, starsze odpowiedzi porzucane. */
export function vaultRetry(): Promise<void> {
  const me = source().currentUserId();
  if (me !== uid) { vaultForgetUser(); uid = me; }
  if (!me) return Promise.resolve();
  if (state.status !== 'loading') emit({ status: 'loading' });
  loading = load(me).finally(() => { loading = null; });
  return loading;
}

/** Tryb jawny (baza bez 0016): czy funkcja klucza już jest? Najwyżej co RECHECK_MS (force — bez limitu). Gdy jest —
 *  stan „ready” (nowy gen → useGroup szyfruje stare jawne notatki) bez przeładowania strony (O1). */
export async function vaultRecheck(force = false): Promise<void> {
  if (state.status !== 'unavailable' || !uid) return;
  if (!force && Date.now() - lastCheck < RECHECK_MS) return;
  lastCheck = Date.now();
  if (loading) { await loading; return; }
  loading = load(uid).finally(() => { loading = null; });
  await loading;
}

/** Podpina ponowne sprawdzanie trybu jawnego pod powrót do karty / okna. Zwraca odpięcie (useGroup). */
export function vaultWatchAvailability(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onFocus = () => { void vaultRecheck(); };
  const onVis = () => { if (document.visibilityState === 'visible') void vaultRecheck(); };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVis);
  return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVis); };
}

/** Pobierz klucz ponownie (KEY_STALE, nieczytelne notatki). true = klucz się ZMIENIŁ (nowa wersja). Sieć padła → false. */
export async function vaultRefresh(): Promise<boolean> {
  const before = dekId;
  const me = uid;
  if (loading) await loading;
  loading = load(me).finally(() => { loading = null; });
  await loading;
  return state.status === 'ready' && dekId !== before;
}

/** Wylogowanie: dokończ zapisy (z kluczem), potem zapomnij osobę. Zwraca, czy wszystko się zapisało. */
export async function vaultSignOut(): Promise<boolean> {
  const ok = await vaultDrain();
  vaultForgetUser();
  return ok;
}

/** Natychmiast, bez zapisów (sesja już nie istnieje: wylogowanie w innej karcie, zmiana osoby). Klucz, niezapisany tekst
 *  i komunikat — wszystko z pamięci; następna osoba w tej karcie nie zobaczy niczego po poprzedniej (R3-2). */
export function vaultForgetUser() {
  loadSeq++;                       // spóźniona odpowiedź z kluczem poprzedniej osoby nie wróci do pamięci
  dek = null; dekId = null; uid = ''; loading = null; gen++;
  lastCheck = 0; seenCipher = false;
  state = { status: 'loading', gen };
  notify();
}

// ── szyfrowanie notatek (dla useGroup) ───────────────────────────────────────
/** Zaszyfruj notatkę do zapisu. Bez 0016 (unavailable) — jawnie, jak przed 0.16 (dekId undefined = bez kolumny).
 *  Brak klucza → błąd (nic nie idzie jawnie do zaszyfrowanej bazy). */
export async function vaultSeal(meetingId: string, title: string, note: string): Promise<{ title: string; note: string; dekId?: string }> {
  if (state.status === 'unavailable') {
    // O1(c): w tej sesji widzieliśmy szyfrogram → baza jest już szyfrowana (inne urządzenie / nowa wersja) — jawnie NIE zapisujemy
    if (seenCipher) {
      void vaultRecheck(true);
      throw new Error('Notatki są już szyfrowane na innym urządzeniu — odśwież stronę. Skopiuj najpierw wpisany tekst.');
    }
    return { title, note };
  }
  const key = dek, id = dekId, me = uid;
  if (!key || !id || !me) throw new Error('Klucz notatek jeszcze się nie wczytał — spróbuj za chwilę.');
  const t = await encryptField(title, key, me, meetingId, 'title');
  const n = await encryptField(note, key, me, meetingId, 'note');
  // kontrola: to, co wysyłamy, na pewno się odszyfruje (nie zapiszemy czegoś, czego potem nie da się przeczytać)
  if (await decryptField(t, key, me, meetingId, 'title') !== title || await decryptField(n, key, me, meetingId, 'note') !== note)
    throw new Error('Kontrola szyfrowania nie przeszła — nic nie zapisano.');
  return { title: t, note: n, dekId: id };
}

/** Odszyfruj notatki z bazy. Niedająca się odczytać → `unreadable` (edycja tej jednej zablokowana, można ją usunąć). */
export async function vaultOpen(raw: Record<string, MeetingNote>): Promise<Record<string, MeetingNote>> {
  if (state.status === 'unavailable') {
    // O1(a): bez klucza szyfrogram NIE jest treścią — notatka nieczytelna (edycja i nadpisanie zablokowane)
    const out: Record<string, MeetingNote> = {};
    for (const [id, n] of Object.entries(raw)) {
      if (isEncrypted(n.title) || isEncrypted(n.note)) {
        seenCipher = true;
        out[id] = { ...n, title: '', note: '', unreadable: true };
      } else out[id] = n;
    }
    if (seenCipher) void vaultRecheck(true);
    return out;
  }
  const key = dek, me = uid;
  if (!key) return {};
  const out: Record<string, MeetingNote> = {};
  for (const [id, n] of Object.entries(raw)) {
    try {
      out[id] = { ...n, title: await decryptField(n.title, key, me, id, 'title'), note: await decryptField(n.note, key, me, id, 'note') };
    } catch {
      out[id] = { ...n, title: '', note: '', unreadable: true };
    }
  }
  return out;
}

/** Czy notatka w bazie ma jeszcze jawną treść (sprzed szyfrowania) — do migracji przy pierwszym wczytaniu klucza. */
export const isPlainNote = (n: MeetingNote) => (!!n.title && !isEncrypted(n.title)) || (!!n.note && !isEncrypted(n.note));
