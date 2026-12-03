// PATH: src/components/ReaderView.tsx | REQ-ID: TERAPIA-READER-01
// Czytnik materiałów z archiwum (0.11, Bartek 07.11.2026): pełny ekran, papier w kolorze piasku, dwa układy —
// Gazeta (arkusze wg stron oryginału, szpalty od tabletu) i Czytanie (jedna kolumna), pasek postępu, zapamiętanie miejsca,
// wielkość tekstu, szukanie w tekście, rozdziały, obrazy w tekście (PNG/JPG z magazynu grupy).
// Ustawienia i miejsce czytania leżą na urządzeniu (localStorage, try/catch) — opis kluczy: docs/DANE.md.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ExternalLink, FileText, Headphones, List, Newspaper, Pause, Play, Search, Square, Type, X } from 'lucide-react';
import type { ArchiveBlock, ArchiveItem } from '../services/archive';
import { sectionBlocks } from '../services/archive';
import { pullReading, pushReading } from '../services/readingSync';
import { blockAt, blockStarts, syncChars, type SyncBlock } from '../services/audioSync';
import { AudioPlayer, type AudioControl, type AudioState } from './AudioPlayer';
import './reader.css';

type Layout = 'gazeta' | 'czytanie';
const K_POS = 'rr_czytnik_v1', K_LAYOUT = 'rr_czytnik_uklad_v1', K_SIZE = 'rr_czytnik_rozmiar_v1', K_VOICE = 'rr_czytnik_lektor_v1', K_SRC = 'rr_czytnik_zrodlo_v1';
const RATES = [0.8, 1, 1.2, 1.4];
const DOUBLE_TAP_MS = 320;   // dwa stuknięcia w tym czasie = „czytaj od tego akapitu”; pojedyncze czeka tyle na rozstrzygnięcie
const SIZES = [0.94, 1, 1.06, 1.18, 1.32];   // mnożnik rem — 5 stopni, środek = domyślny
const POS_MAX = 100;

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* tryb prywatny */ } };

type Pos = { p: number; at: number };
function loadPos(): Record<string, Pos> {
  try {
    const o = JSON.parse(read(K_POS) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
export function readingProgress(id: string): number {
  const p = Number(loadPos()[id]?.p);
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;
}
function savePos(id: string, p: number) {
  const all = loadPos();
  all[id] = { p: Math.round(p * 1000) / 1000, at: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > POS_MAX) keys.sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0)).slice(0, keys.length - POS_MAX).forEach(k => delete all[k]);
  write(K_POS, JSON.stringify(all));
  pushReading(id, p);   // to samo miejsce na koncie — telefon i komputer (0015)
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Sheet = { page?: string; secs: number[] };

// ───────── lektor: synteza mowy wbudowana w przeglądarkę (Web Speech API) — bez zewnętrznych skryptów i serwera ─────────
// Android: głos Google polski, iPhone/iPad: Zosia, Windows: Paulina (Edge: Marek/Zofia online). Czytamy AKAPIT po akapicie —
// długie wypowiedzi Chrome potrafi uciąć po ~15 s, a po akapitach da się podświetlać i przewijać tekst.
const tts = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
// tytuły (h1/h2) i wyróżnienia: wolniej i z pauzą — granica rozdziału ma być słyszalna (Bartek 18.11)
const HEAD_PAUSE_BEFORE = 700, HEAD_PAUSE_AFTER = 1100;
// śledzenie NAGRANIA (D046): po ręcznym przewinięciu czytnik nie goni nagrania przez 5 s
const FOLLOW_PAUSE_MS = 5000;
const isHead = (el?: Element | null) => !!el && (el.tagName === 'H1' || el.tagName === 'H2' || el.classList.contains('rd-callout'));
function plVoices(): SpeechSynthesisVoice[] {
  if (!tts) return [];
  const v = tts.getVoices().filter(x => /^pl(-|_|$)/i.test(x.lang));
  // naturalne/online i Google wyżej
  return v.sort((a, b) => Number(/natural|online|google|premium|enhanced/i.test(b.name)) - Number(/natural|online|google|premium|enhanced/i.test(a.name)));
}
type VoicePref = { voice?: string; rate?: number };
function loadVoicePref(): VoicePref {
  try {
    const o = JSON.parse(read(K_VOICE) || '{}');
    if (!o || typeof o !== 'object') return {};
    return { voice: typeof o.voice === 'string' ? o.voice : undefined, rate: RATES.includes(o.rate) ? o.rate : undefined };
  } catch { return {}; }
}

export const ReaderView: React.FC<{ item: ArchiveItem; onClose: () => void }> = ({ item, onClose }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>(() => {
    const v = read(K_LAYOUT);
    return v === 'gazeta' || v === 'czytanie' ? v : (window.innerWidth >= 900 ? 'gazeta' : 'czytanie');
  });
  const [size, setSize] = useState<number>(() => { const v = read(K_SIZE), n = v === null || v === '' ? NaN : Number(v); return Number.isInteger(n) && n >= 0 && n < SIZES.length ? n : 2; });
  const [panel, setPanel] = useState<'' | 'szukaj' | 'rozdzialy' | 'aa' | 'lektor'>('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => plVoices());
  const [pref, setPref] = useState<VoicePref>(() => loadVoicePref());
  const [speaking, setSpeaking] = useState<'' | 'play' | 'pause'>('');
  // dwa lektory, gdy lektura ma nagranie: NAGRANIE (MP3, np. ElevenLabs — domyślnie) albo GŁOS TELEFONU (synteza) — Bartek 03.12
  const [zrodlo, setZrodlo] = useState<'nagranie' | 'glos'>(() => (read(K_SRC) === 'glos' ? 'glos' : 'nagranie'));
  const nagranie = !!item.audio && (zrodlo === 'nagranie' || !tts);
  const sayIdx = useRef(-1);
  const prefRef = useRef(pref); prefRef.current = pref;
  const voicesRef = useRef(voices); voicesRef.current = voices;
  const sayGen = useRef(0);   // numer „sesji” czytania — stare zdarzenia onend po zatrzymaniu nie ruszają dalej
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(0);
  const [hits, setHits] = useState(0);
  const [progress, setProgress] = useState(0);
  const [chapter, setChapter] = useState(-1);
  const [resume, setResume] = useState<number>(() => { const p = readingProgress(item.id); return p > 0.02 && p < 0.97 ? p : 0; });
  const [zoom, setZoom] = useState<{ url: string; caption?: string } | null>(null);
  // podgląd ŹRÓDŁA (skan/PDF) — strona pliku, na której jest czytany fragment (Bartek 19.11: „s. 6” w druku ≠ 6. strona PDF-a)
  const [src, setSrc] = useState<{ z: string; s: number } | null>(null);
  const [srcBig, setSrcBig] = useState(false);   // stuknięcie w skan = powiększ (rozkładówki na telefonie)
  const keepP = useRef<number | null>(null);
  const lastP = useRef(0);   // ostatnia pozycja — przy zamykaniu ref do przewijania jest już odpięty
  const moved = useRef(false); // zapisujemy miejsce dopiero, gdy czytelnik naprawdę przewinął (samo otwarcie/zamknięcie nie kasuje)
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // nagranie: uchwyt odtwarzacza, czytany blok, starty bloków (liczone raz na długość nagrania), ręczne przewijanie
  const audioCtl = useRef<AudioControl | null>(null);
  const audioIdx = useRef(-1);
  const audioOn = useRef(false);     // nagranie ruszyło w tym otwarciu czytnika — dopiero wtedy podświetlamy
  const audioDur = useRef(0);
  const startsCache = useRef<{ dur: number; n: number; starts: number[] } | null>(null);
  const userScrollAt = useRef(0);
  // stuknięcie zapamiętane przy pointerdown: dotknięcie zamyka panel i tekst podjeżdża, więc „click” trafiłby gdzie indziej
  const tapDown = useRef<{ el: HTMLElement; x: number; y: number; at: number; playing: boolean; panel: string } | null>(null);
  // miejsce z konta: nowsze niż na tym urządzeniu → „Czytaj dalej” od niego (dopóki czytelnik sam nie przewinął)
  useEffect(() => {
    let live = true;
    void pullReading(item.id).then(r => {
      if (!live || !r || moved.current || r.at <= (Number(loadPos()[item.id]?.at) || 0)) return;
      const all = loadPos(); all[item.id] = { p: r.p, at: r.at }; write(K_POS, JSON.stringify(all));
      setResume(r.p > 0.02 && r.p < 0.97 ? r.p : 0);
    });
    return () => { live = false; };
  }, [item.id]);
  const opener = useRef<HTMLElement | null>(typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);

  // arkusze: nowy arkusz, gdy sekcja zaczyna nową stronę oryginału; bez numerów stron — w Gazecie arkusz na rozdział
  const sheets = useMemo<Sheet[]>(() => {
    const out: Sheet[] = [];
    const anyPage = item.sections.some(s => s.page);
    item.sections.forEach((s, i) => {
      const last = out[out.length - 1];
      const newSheet = !last || (anyPage ? !!s.page && s.page !== last.page : layout === 'gazeta' && !!s.title);
      if (newSheet) out.push({ page: s.page ?? last?.page, secs: [i] }); else last.secs.push(i);
    });
    return out;
  }, [item.sections, layout]);

  const chapters = useMemo(() => item.sections.map((s, i) => ({ i, title: s.title, page: s.page })).filter(c => c.title), [item.sections]);
  const words = useMemo(() => {
    const all = [item.lead ?? '', ...item.sections.flatMap(s => sectionBlocks(s).map(b => ('text' in b ? b.text : 'items' in b ? b.items.join(' ') : '')))].join(' ');
    return all.split(/\s+/).filter(Boolean).length;
  }, [item]);
  const minutes = Math.max(1, Math.round(words / 200));

  // podświetlanie wyników — licznik trafień idzie przez cały render
  const q = query.trim();
  const re = useMemo(() => (q.length >= 2 ? new RegExp(`(${esc(q)})`, 'gi') : null), [q]);
  let n = 0;
  const hl = (text: string): React.ReactNode => {
    if (!re) return text;
    const parts = text.split(re);
    if (parts.length === 1) return text;
    return parts.map((p, i) => (i % 2 === 1 ? <mark key={i} data-hit={n++}>{p}</mark> : p));
  };

  // pozycja = część przewinięta (0…1)
  const measure = useCallback(() => {
    const el = scrollRef.current; if (!el) return 0;
    const max = el.scrollHeight - el.clientHeight;
    return max > 0 ? el.scrollTop / max : 0;
  }, []);
  const goTo = useCallback((p: number) => {
    const el = scrollRef.current; if (!el) return;
    el.scrollTop = p * (el.scrollHeight - el.clientHeight);
  }, []);

  // ───── lektor ─────
  useEffect(() => {
    if (!tts) return;
    const upd = () => setVoices(plVoices());
    upd(); tts.addEventListener?.('voiceschanged', upd);
    return () => { tts.removeEventListener?.('voiceschanged', upd); sayGen.current++; tts.cancel(); };
  }, []);
  const segs = () => [...(scrollRef.current?.querySelectorAll<HTMLElement>('[data-say]') ?? [])];
  // podświetlenie czytanego bloku (lektor przeglądarki i nagranie); aria-current bez regionu live — czytnik ekranu nie jest zalewany
  const mark = (i: number) => segs().forEach((e, j) => {
    e.classList.toggle('rd-say', j === i);
    if (j === i) e.setAttribute('aria-current', 'true'); else e.removeAttribute('aria-current');
  });
  const speakFrom = (i: number, gen: number) => {
    const list = segs(), el = list[i];
    if (!tts || !el || gen !== sayGen.current) { if (gen === sayGen.current) { setSpeaking(''); mark(-1); } return; }
    sayIdx.current = i; mark(i);
    const sc = scrollRef.current;
    if (sc) {
      const r = el.getBoundingClientRect(), c = sc.getBoundingClientRect();
      if (r.top < c.top + 40 || r.bottom > c.bottom - 40) sc.scrollTop += r.top - c.top - sc.clientHeight / 3;
    }
    // textContent, NIE innerText: innerText oddaje tekst po CSS (h2/callout mają text-transform: uppercase),
    // a WIELKIE LITERY głosy TTS czytają jak skróty albo pomijają — tak ginęły tytuły rozdziałów (Bartek 18.11).
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const isH = isHead(el), nextHead = isHead(list[i + 1]);
    const u = new SpeechSynthesisUtterance(isH && el.tagName === 'H2' ? `Rozdział: ${text.replace(/[.:]$/, '')}.` : text);
    u.lang = 'pl-PL';
    const vs = voicesRef.current, pr = prefRef.current;   // refy: wywołania z onend/setTimeout widzą bieżące ustawienia
    const v = vs.find(x => x.name === pr.voice) ?? vs[0];
    if (v) u.voice = v;
    u.rate = (pr.rate ?? 1) * (isH ? 0.85 : 1);   // tytuł wolniej, żeby było słychać, że zaczyna się rozdział
    // pauza po tytule i przed nim — słuchacz ma usłyszeć granicę rozdziału
    const gap = isH ? HEAD_PAUSE_AFTER : nextHead ? HEAD_PAUSE_BEFORE : 0;
    u.onend = () => {
      if (gen !== sayGen.current) return;
      if (gap) window.setTimeout(() => { if (gen === sayGen.current) speakFrom(i + 1, gen); }, gap);
      else speakFrom(i + 1, gen);
    };
    u.onerror = e => { if (gen === sayGen.current && e.error !== 'interrupted' && e.error !== 'canceled') { setSpeaking(''); mark(-1); } };
    try { tts.speak(u); } catch { if (gen === sayGen.current) { setSpeaking(''); mark(-1); } }
  };
  const firstVisible = () => {
    const sc = scrollRef.current; if (!sc) return 0;
    const top = sc.getBoundingClientRect().top + 8;
    const i = segs().findIndex(e => e.getBoundingClientRect().bottom > top);
    return i < 0 ? 0 : i;
  };
  const play = () => {
    if (!tts) return;
    tts.cancel(); const gen = ++sayGen.current;
    document.querySelectorAll('audio').forEach(a => a.pause());   // nie mówić na nagranie lektury
    const from = speaking === 'pause' && sayIdx.current >= 0 ? sayIdx.current : firstVisible();
    setSpeaking('play'); setPanel(''); speakFrom(from, gen);
  };
  // pauza = zatrzymaj i zapamiętaj akapit (pause() na Androidzie bywa zawodne)
  const pause = () => { sayGen.current++; tts?.cancel(); setSpeaking('pause'); };
  const stop = () => { sayGen.current++; tts?.cancel(); setSpeaking(''); sayIdx.current = -1; mark(-1); };
  // ───── nagranie: który blok czyta lektor w sekundzie t (D046) ─────
  const audioStarts = (dur: number): number[] => {
    const list = segs();
    const c = startsCache.current;
    if (c && c.dur === dur && c.n === list.length) return c.starts;
    const blocks: SyncBlock[] = list.map(e => ({
      // okładka (motto, tytuł, autor) nie jest w nagraniu; lead jest (nagranie zaczyna się od niego)
      kind: e.tagName === 'H2' ? 'head' : e.closest('.rd-cover') && !e.classList.contains('rd-lead') ? 'skip' : 'text',
      chars: syncChars(e.textContent),
    }));
    const starts = blockStarts(blocks, dur, item.audioSync);
    startsCache.current = { dur, n: list.length, starts };
    return starts;
  };
  const follow = (i: number) => {
    const sc = scrollRef.current, el = segs()[i];
    if (!sc || !el || Date.now() - userScrollAt.current < FOLLOW_PAUSE_MS) return;
    const r = el.getBoundingClientRect(), c = sc.getBoundingClientRect();
    if (r.top >= c.top + 40 && r.bottom <= c.bottom - 40) return;   // widoczny — nie ruszamy strony
    if (r.top >= c.top + 40 && r.top < c.bottom - c.height / 3) return;   // długi akapit, początek już na ekranie
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    sc.scrollTo({ top: sc.scrollTop + r.top - c.top - sc.clientHeight / 3, behavior: smooth ? 'smooth' : 'auto' });
  };
  const onAudio = (a: AudioState) => {
    if (Number.isFinite(a.dur) && a.dur > 0) audioDur.current = a.dur;
    if (a.playing) audioOn.current = true;
    if (!audioOn.current) return;
    if (a.ended) { audioOn.current = false; audioIdx.current = -1; mark(-1); return; }
    const i = blockAt(audioStarts(audioDur.current), a.t);
    if (i !== audioIdx.current) { audioIdx.current = i; mark(i); if (a.playing) follow(i); }
  };
  // Stuknięcia w tekst, gdy lektor jest w użyciu (gra, pauza albo otwarty panel) — Bartek 03.12:
  //   JEDNO stuknięcie = pauza / wznów, DWA szybkie stuknięcia w akapit = lektor od tego akapitu
  //   — dwa stuknięcia działają też w zwykłym czytaniu, bez włączonego lektora (Bartek 03.12 18:47).
  // Działa dla nagrania i dla głosu telefonu. Gdy lektor nie jest w użyciu, pojedyncze stuknięcie nic nie robi.
  const speakingRef = useRef(speaking); speakingRef.current = speaking;
  const lastTap = useRef<{ at: number; timer: number } | null>(null);
  const lektorActive = (): boolean => {
    if (nagranie) return !!audioCtl.current && (audioCtl.current.playing() || audioOn.current || panel === 'lektor');
    return !!tts && (!!speakingRef.current || panel === 'lektor');
  };
  const togglePause = () => {
    if (nagranie) {
      const ctl = audioCtl.current; if (!ctl) return;
      if (ctl.playing()) ctl.pause(); else { audioOn.current = true; ctl.play(); }
    } else if (speakingRef.current === 'play') pause(); else play();
  };
  const startAt = (el: HTMLElement) => {
    const i = segs().indexOf(el);
    if (i < 0) return;
    if (nagranie) {
      const ctl = audioCtl.current;
      const st = audioStarts(audioDur.current);
      if (!ctl) return;
      if (!st.length) { audioOn.current = true; ctl.play(); return; }   // długość nagrania jeszcze nieznana — graj od bieżącego miejsca
      const next = st.slice(i + 1).find(x => x > st[i]);
      audioOn.current = true; audioIdx.current = blockAt(st, st[i]); mark(audioIdx.current);
      ctl.seek(st[i] + Math.min(0.05, next !== undefined ? (next - st[i]) / 2 : 0.05));   // odrobina w głąb bloku — dekoder zaokrągla czas
      if (!ctl.playing()) ctl.play();
    } else if (tts) {
      tts.cancel(); const gen = ++sayGen.current;
      document.querySelectorAll('audio').forEach(a => a.pause());
      setSpeaking('play'); speakFrom(i, gen);
    }
  };
  const onTapDown = (e: React.PointerEvent) => {
    tapDown.current = null;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest('button, a, input, select, figure, .rd-resume')) return;   // obraz = powiększenie jak dotąd
    const el = t.closest<HTMLElement>('[data-say]');
    if (el) tapDown.current = { el, x: e.clientX, y: e.clientY, at: Date.now(), playing: lektorActive(), panel };   // playing = lektor w użyciu w chwili stuknięcia
  };
  const onTapUp = (e: React.PointerEvent) => {
    const d = tapDown.current;
    tapDown.current = null;
    if (!d) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || Date.now() - d.at > 600) return;   // przewijanie / długie przytrzymanie
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;   // zaznaczanie tekstu nie rusza lektora
    const now = Date.now(), prev = lastTap.current;
    if (prev && now - prev.at < DOUBLE_TAP_MS) {   // drugie stuknięcie — lektor od tego akapitu
      window.clearTimeout(prev.timer); lastTap.current = null;
      startAt(d.el);
      return;
    }
    const timer = window.setTimeout(() => { lastTap.current = null; if (d.playing) togglePause(); }, DOUBLE_TAP_MS);   // bez lektora pojedyncze stuknięcie nic nie robi
    lastTap.current = { at: now, timer };
  };
  const wybierz = (z: 'nagranie' | 'glos') => {
    if (z === zrodlo) return;
    if (z === 'nagranie') stop(); else document.querySelectorAll('audio').forEach(a => a.pause());
    audioOn.current = false; audioIdx.current = -1; mark(-1);
    setZrodlo(z); write(K_SRC, z);
  };
  const savePref = (p: VoicePref) => { prefRef.current = p; setPref(p); write(K_VOICE, JSON.stringify(p)); if (speaking === 'play') { tts?.cancel(); const gen = ++sayGen.current; setTimeout(() => speakFrom(sayIdx.current, gen), 50); } };

  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    let t = 0;
    const onScroll = () => {
      const p = measure(); setProgress(p);
      if (Math.abs(p - lastP.current) > 0.002 && el.scrollTop > 0) moved.current = true;
      lastP.current = p;
      const heads = el.querySelectorAll<HTMLElement>('h2[data-sec]');
      let cur = -1;
      const top0 = el.getBoundingClientRect().top;   // pozycja z ekranu — offsetTop w szpaltach gazety jest liczony od szpalty
      heads.forEach(h => { if (h.getBoundingClientRect().top - top0 <= 90) cur = Number(h.dataset.sec); });
      setChapter(cur);
      if (moved.current) { clearTimeout(t); t = window.setTimeout(() => savePos(item.id, p), 400); }
      if (p > 0.03) setResume(0);
    };
    // przewijanie przez CZŁOWIEKA (kółko, palec, klawisze, pasek przewijania) wstrzymuje śledzenie nagrania na 5 s
    const byHand = () => { userScrollAt.current = Date.now(); };
    const byKey = (e: KeyboardEvent) => { if (/^(Page(Up|Down)|Arrow(Up|Down)|Home|End| )$/.test(e.key)) byHand(); };
    const byBar = (e: PointerEvent) => { if (e.target === el) byHand(); };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', byHand, { passive: true });
    el.addEventListener('touchmove', byHand, { passive: true });
    el.addEventListener('pointerdown', byBar);
    window.addEventListener('keydown', byKey);
    onScroll();
    return () => {
      el.removeEventListener('scroll', onScroll); el.removeEventListener('wheel', byHand); el.removeEventListener('touchmove', byHand);
      el.removeEventListener('pointerdown', byBar); window.removeEventListener('keydown', byKey);
      clearTimeout(t); if (moved.current) savePos(item.id, lastP.current);
    };
  }, [item.id, measure]);

  // zmiana układu / wielkości: zostań w tym samym miejscu tekstu
  const keep = () => { keepP.current = measure(); };
  useLayoutEffect(() => { if (keepP.current !== null) { goTo(keepP.current); keepP.current = null; } }, [layout, size, goTo]);
  const setL = (l: Layout) => { keep(); setLayout(l); write(K_LAYOUT, l); };
  const setS = (s: number) => { keep(); setSize(s); write(K_SIZE, String(s)); };

  // wyniki szukania: licznik + przewinięcie do bieżącego
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const marks = el.querySelectorAll<HTMLElement>('mark[data-hit]');
    setHits(marks.length);
    marks.forEach(m => m.classList.toggle('is-cur', Number(m.dataset.hit) === hit));
    const cur = marks[hit];
    if (cur) {
      const top = cur.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - el.clientHeight / 3;
      el.scrollTop = Math.max(0, top);
    }
  }, [re, hit, layout, size]);
  useEffect(() => { setHit(0); }, [q]);
  const step = (d: number) => { if (hits) setHit(h => (h + d + hits) % hits); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (zoom) setZoom(null); else if (src) setSrc(null); else if (panel) setPanel(''); else onClose(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setPanel('szukaj'); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [panel, zoom, src, onClose]);

  // fokus: przy otwarciu na pasek, Tab krąży w czytniku, po zamknięciu wraca tam, skąd otwarto (aria-modal)
  useEffect(() => {
    const root = rootRef.current;
    root?.querySelector<HTMLElement>('.rd-bar button')?.focus({ preventScroll: true });
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !root) return;
      const f = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trap);
    const back = opener.current;
    return () => { document.removeEventListener('keydown', trap); if (back && document.contains(back)) back.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => { if (panel === 'szukaj') inputRef.current?.focus({ preventScroll: true }); }, [panel]);
  // React nadpisuje className akapitu przy zmianie układu — przywróć podświetlenie czytanego akapitu
  useEffect(() => { if (speaking) mark(sayIdx.current); else if (audioOn.current) mark(audioIdx.current); });

  // przewijanie strony pod czytnikiem zablokowane, póki czytnik otwarty
  useEffect(() => { const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = o; }; }, []);

  const jump = (i: number) => {
    const el = scrollRef.current, h = el?.querySelector<HTMLElement>(`h2[data-sec="${i}"]`);
    if (el && h) el.scrollTop += h.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
    setPanel('');
  };

  const block = (b: ArchiveBlock, key: string, first: boolean) => {
    switch (b.t) {
      case 'p': return <p key={key} data-say className={first ? 'rd-first rd-dropcap' : undefined}>{hl(b.text)}</p>;
      case 'quote': return <blockquote key={key} data-say className="rd-quote">{hl(b.text)}</blockquote>;
      case 'callout': return <aside key={key} data-say className="rd-callout">{hl(b.text)}</aside>;
      case 'ul': return <ul key={key}>{b.items.map((x, j) => <li key={j} data-say>{hl(x)}</li>)}</ul>;
      case 'img': return (
        <figure key={key} className="rd-fig">
          <button type="button" onClick={() => setZoom(b)} aria-label={`Powiększ obraz${b.caption ? `: ${b.caption}` : ''}`}>
            <img src={b.url} alt={b.caption ?? ''} loading="lazy" />
          </button>
          {b.caption && <figcaption>{hl(b.caption)}</figcaption>}
        </figure>
      );
    }
  };

  // „Źródło”: sekcja przy górnej krawędzi ekranu → najbliższa wcześniejsza sekcja ze wskazaną stroną pliku
  const srcOf = (z: string) => item.zrodla?.find(x => x.id === z);
  const openSource = () => {
    setPanel('');
    const el = scrollRef.current;
    let cur = 0;
    if (el) {
      const top0 = el.getBoundingClientRect().top;
      // na samym dole tekstu nie da się podjechać tytułem pod pasek — wtedy liczy się górna połowa ekranu
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      const lim = atEnd ? Math.max(120, el.clientHeight / 2) : 120;
      // pozycja PIERWSZEGO widocznego elementu sekcji (tytuł/akapit), nie znacznika — w szpaltach Gazety znacznik potrafi
      // zostać na dole poprzedniej szpalty, a tytuł przejść na górę następnej
      el.querySelectorAll<HTMLElement>('[data-secm]').forEach(m => {
        const box = (m.nextElementSibling as HTMLElement | null) ?? m;
        if (box.getBoundingClientRect().top - top0 <= lim) cur = Math.max(cur, Number(m.dataset.secm));
      });
    }
    let at: { z: string; s: number } | undefined;
    for (let i = cur; i >= 0 && !at; i--) at = item.sections[i]?.zrodlo;
    if (!at) at = item.sections.find(x => x.zrodlo)?.zrodlo;
    const first = item.zrodla?.[0];
    if (at && srcOf(at.z)) setSrc({ z: at.z, s: Math.min(at.s, srcOf(at.z)!.strony.length) });
    else if (first) setSrc({ z: first.id, s: 1 });
  };
  const curSrc = src ? srcOf(src.z) : undefined;
  const hasSrc = !!item.zrodla?.length;

  const meta = item.read;
  const head = (page?: string) => (
    <div className="rd-sheet-head" aria-hidden="true">
      <span>{meta?.source ?? item.author ?? ''}</span>
      <span>{page ? `s. ${page}` : ''}</span>
    </div>
  );
  let firstPara = true;

  // portal do <body>: panele karuzeli mają transform, a w nim position:fixed nie zakrywa ekranu
  return createPortal(
    <div ref={rootRef} lang="pl" className={`rd rd--${layout}`} role="dialog" aria-modal="true" aria-label={`Czytnik: ${item.title}`} style={{ ['--rd-size' as string]: `${SIZES[size]}rem` }}>
      <div className="rd-bar">
        <div className="rd-bar-in">
          <button type="button" className="rd-btn" onClick={() => { stop(); onClose(); }} aria-label="Zamknij czytnik"><ArrowLeft /></button>
          <div className="rd-title"><span className="rd-title-name">{item.title}</span><small>{Math.round(progress * 100)}%<span className="rd-min"> · ok. {minutes} min czytania</span></small></div>
          <button type="button" className="rd-btn" aria-expanded={panel === 'szukaj'} onClick={() => setPanel(p => (p === 'szukaj' ? '' : 'szukaj'))} aria-label="Szukaj w tekście"><Search /><span className="rd-btn-label">Szukaj</span></button>
          {chapters.length > 0 && <button type="button" className="rd-btn" aria-expanded={panel === 'rozdzialy'} onClick={() => setPanel(p => (p === 'rozdzialy' ? '' : 'rozdzialy'))} aria-label="Rozdziały"><List /><span className="rd-btn-label">Rozdziały</span></button>}
          {(item.audio || tts) && <button type="button" className="rd-btn" aria-expanded={panel === 'lektor'} aria-pressed={speaking === 'play'} onClick={() => setPanel(p => (p === 'lektor' ? '' : 'lektor'))} aria-label={nagranie ? 'Lektor — nagranie' : 'Lektor — czytaj na głos'}><Headphones /><span className="rd-btn-label">Lektor</span></button>}
          {hasSrc && <button type="button" className="rd-btn" onClick={openSource} aria-label="Źródło — skan oryginału w miejscu, które czytasz"><FileText /><span className="rd-btn-label">Źródło</span></button>}
          <button type="button" className="rd-btn" aria-expanded={panel === 'aa'} onClick={() => setPanel(p => (p === 'aa' ? '' : 'aa'))} aria-label="Wielkość tekstu"><Type /><span className="rd-btn-label">Tekst</span></button>
          <button type="button" className="rd-btn" onClick={() => setL(layout === 'gazeta' ? 'czytanie' : 'gazeta')}
            aria-label={layout === 'gazeta' ? 'Przełącz na układ do czytania' : 'Przełącz na układ gazetowy'}>
            {layout === 'gazeta' ? <BookOpen /> : <Newspaper />}<span className="rd-btn-label">{layout === 'gazeta' ? 'Do czytania' : 'Gazeta'}</span>
          </button>
        </div>
        <div className="rd-progress" role="progressbar" aria-label="Postęp czytania" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <div style={{ width: `${progress * 100}%` }} />
        </div>

        <div className="rd-pop" hidden={panel !== 'szukaj'}>
          <div className="rd-search">
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Szukaj w tekście…" aria-label="Szukana fraza"
              ref={inputRef}
              onKeyDown={e => { if (e.key === 'Enter') step(e.shiftKey ? -1 : 1); }} />
            <span className="rd-count" aria-live="polite">{q.length >= 2 ? (hits ? `${hit + 1} z ${hits}` : 'brak') : ''}</span>
            <button type="button" className="rd-btn" onClick={() => step(-1)} disabled={!hits} aria-label="Poprzedni wynik"><ChevronUp /></button>
            <button type="button" className="rd-btn" onClick={() => step(1)} disabled={!hits} aria-label="Następny wynik"><ChevronDown /></button>
            <button type="button" className="rd-btn" onClick={() => { setQuery(''); setPanel(''); }} aria-label="Zamknij szukanie"><X /></button>
          </div>
        </div>
        <div className="rd-pop" hidden={panel !== 'rozdzialy'}>
          <ol className="rd-toc">
            {chapters.map(c => (
              <li key={c.i}><button type="button" aria-current={chapter === c.i} onClick={() => jump(c.i)}>{c.title}{c.page && <small>s. {c.page}</small>}</button></li>
            ))}
          </ol>
        </div>
        {/* Lektor: gdy lektura ma nagranie (np. ElevenLabs) — dwa lektory do wyboru: nagranie (domyślnie) albo głos telefonu (Bartek 03.12: „opcja 2 lektorów”).
            Jeden zwarty panel — telefon ma pokazywać tekst, nie przyciski. */}
        {(item.audio || tts) && (
          <div className="rd-pop rd-pop-tight" hidden={panel !== 'lektor'}>
            {item.audio && tts && (
              <div className="rd-lektor-wybor" role="group" aria-label="Wybór lektora">
                <button type="button" className="rd-btn" aria-pressed={zrodlo === 'nagranie'} onClick={() => wybierz('nagranie')}>Nagranie</button>
                <button type="button" className="rd-btn" aria-pressed={zrodlo === 'glos'} onClick={() => wybierz('glos')}>Głos telefonu</button>
              </div>
            )}
            {item.audio && (
              <div hidden={!nagranie}>
                <AudioPlayer compact src={item.audio} storageKey={item.id} title={item.title} artist={item.author} artwork={item.cover} onTime={onAudio} control={audioCtl} />
              </div>
            )}
            <div hidden={nagranie}>
          <div className="rd-say-row">
            {speaking === 'play'
              ? <button type="button" className="rd-btn rd-btn-main" onClick={pause}><Pause />Pauza</button>
              : <button type="button" className="rd-btn rd-btn-main" onClick={play}><Play />{speaking === 'pause' ? 'Wznów' : 'Czytaj na głos'}</button>}
            <button type="button" className="rd-btn" onClick={stop} disabled={!speaking} aria-label="Zatrzymaj lektora"><Square /></button>
            {(() => {   // tempo jednym przyciskiem po kolei (jak w nagraniu) — mniej miejsca na telefonie
              const r = pref.rate ?? 1, i = RATES.indexOf(r), n = RATES[(i + 1) % RATES.length] ?? 1, pl = (x: number) => String(x).replace('.', ',');
              return <span className="rd-say-rates"><button type="button" className="rd-btn" onClick={() => savePref({ ...pref, rate: n })} aria-label={`Tempo ${pl(r)}×, zmień na ${pl(n)}×`}>{pl(r)}×</button></span>;
            })()}
          </div>
          {voices.length > 1 && (
            <label className="rd-say-voice">Głos
              <select value={pref.voice ?? voices[0]?.name ?? ''} onChange={e => savePref({ ...pref, voice: e.target.value })}>
                {voices.map(v => <option key={v.name} value={v.name}>{v.name.replace(/^Microsoft |^Google /, '').replace(/\s*\(.*\)\s*$/, '')}{v.localService === false ? ' (online)' : ''}</option>)}
              </select>
            </label>
          )}
          {!voices.length && <p className="rd-say-note">Na tym urządzeniu nie widać polskiego głosu. Android: Ustawienia → Zamiana tekstu na mowę → język polski. iPhone: Ustawienia → Dostępność → Treść mówiona → Głosy → Polski.</p>}
            </div>
          </div>
        )}
        <div className="rd-pop" hidden={panel !== 'aa'}>
          <div className="rd-sizes" role="group" aria-label="Wielkość tekstu w czytniku">
            {SIZES.map((s, i) => (
              <button key={i} type="button" className="rd-btn" aria-pressed={size === i} onClick={() => setS(i)} aria-label={`Wielkość ${i + 1} z ${SIZES.length}`}>
                <span className="rd-aa" style={{ fontSize: `${0.8 + i * 0.16}rem` }}>A</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rd-scroll" ref={scrollRef} onPointerUp={onTapUp} onPointerCancel={() => { tapDown.current = null; }}
        onPointerDown={e => { onTapDown(e); setPanel(p => (p === 'szukaj' ? p : '')); }}>
        {resume > 0 && (
          <div className="rd-resume" role="status">
            <span>Ostatnio przeczytane: {Math.round(resume * 100)}%.</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="rd-btn" onClick={() => { goTo(resume); setResume(0); }}>Czytaj dalej</button>
              <button type="button" className="rd-btn" onClick={() => setResume(0)}>Od początku</button>
            </span>
          </div>
        )}
        <div className="rd-doc">
          <section className="rd-sheet rd-cover">
            {head(sheets[0]?.page)}
            {meta?.epigraph && <p className="rd-epigraph" data-say>{hl(meta.epigraph)}</p>}
            <h1 data-say>{hl(item.title)}</h1>
            {item.author && <p className="rd-author" data-say>{hl(item.author)}</p>}
            {!!meta?.agenda?.length && <ul className="rd-agenda">{meta.agenda.map((a, i) => <li key={i}>{hl(a)}</li>)}</ul>}
            {item.lead && <p className="rd-lead" data-say style={{ textAlign: 'left', marginTop: '1em' }}>{hl(item.lead)}</p>}
          </section>

          {sheets.map((sh, si) => (
            <section key={si} className="rd-sheet">
              {sh.page && head(sh.page)}
              <div className="rd-cols">
                {sh.secs.map(i => {
                  const s = item.sections[i];
                  return (
                    <React.Fragment key={i}>
                      <span data-secm={i} className="rd-secm" aria-hidden="true" />
                      {s.title && <h2 data-sec={i} data-say>{hl(s.title)}</h2>}
                      {sectionBlocks(s).map((b, j) => {
                        const first = firstPara && b.t === 'p';
                        if (first) firstPara = false;
                        return block(b, `${i}-${j}`, first && layout === 'gazeta');
                      })}
                    </React.Fragment>
                  );
                })}
                {si === sheets.length - 1 && !!meta?.endnote?.length && (
                  <div className="rd-end">{meta.endnote.map((e, i) => <p key={i}>{hl(e)}</p>)}</div>
                )}
              </div>
            </section>
          ))}
          <p className="rd-fin">— koniec —</p>
        </div>
      </div>

      {src && curSrc && (
        <div className="rd-src" role="dialog" aria-modal="true" aria-label={`Źródło: ${curSrc.name}`}>
          <div className="rd-src-bar">
            <button type="button" className="rd-btn" onClick={() => setSrc(null)} aria-label="Wróć do tekstu"><ArrowLeft /><span className="rd-btn-label">Tekst</span></button>
            <div className="rd-src-title"><span>{curSrc.name}</span><small>strona pliku {src.s} z {curSrc.strony.length}</small></div>
            <button type="button" className="rd-btn" disabled={src.s <= 1} onClick={() => setSrc({ ...src, s: src.s - 1 })} aria-label="Poprzednia strona źródła"><ChevronLeft /></button>
            <button type="button" className="rd-btn" disabled={src.s >= curSrc.strony.length} onClick={() => setSrc({ ...src, s: src.s + 1 })} aria-label="Następna strona źródła"><ChevronRight /></button>
            {curSrc.pdf && <a className="rd-btn" href={`${curSrc.pdf}#page=${src.s}`} target="_blank" rel="noopener noreferrer" aria-label="Otwórz cały PDF w nowej karcie"><ExternalLink /><span className="rd-btn-label">Cały PDF</span></a>}
          </div>
          <div className={`rd-src-page${srcBig ? ' rd-src-big' : ''}`}>
            <img key={`${src.z}-${src.s}`} src={curSrc.strony[src.s - 1]} alt={`${curSrc.name} — strona ${src.s}`}
              onClick={() => setSrcBig(b => !b)} title={srcBig ? 'Stuknij, aby zmniejszyć' : 'Stuknij, aby powiększyć'} />
          </div>
        </div>
      )}

      {zoom && (
        <div role="dialog" aria-modal="true" aria-label="Powiększony obraz" onClick={() => setZoom(null)}
          className="fixed inset-0 z-[70] bg-bg/95 flex items-center justify-center p-4">
          <button type="button" onClick={() => setZoom(null)} aria-label="Zamknij"
            className="tap absolute top-3 right-3 min-w-11 h-11 inline-flex items-center justify-center rounded-full bg-panel border border-line text-fg cursor-pointer">
            <X className="w-6 h-6" />
          </button>
          <img src={zoom.url} alt={zoom.caption ?? ''} className="max-w-full max-h-full object-contain rounded-lg" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </div>,
    document.body,
  );
};
