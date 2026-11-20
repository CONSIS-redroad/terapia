// PATH: src/hooks/useGroup.ts | REQ-ID: TERAPIA-HOOK-01
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { groupData } from '../services/groupData';
import { STALE_MSG, isPlainNote, vaultInit, vaultNotice, vaultOpen, vaultRecheck, vaultRefresh, vaultSeal, vaultState, vaultSubscribe, vaultWatchAvailability } from '../services/noteVault';
import { notatekGen } from '../services/noteMigration';
import { clipUnits } from '../services/noteCrypto';
import type { Announcement, Attachment, Group, Homework, Material, Meeting, MeetingNote, Member, MembershipStatus, Message, ProgramTopic } from '../types/group';

export interface GroupState {
  loading: boolean;
  group: Group | null;
  members: Member[];
  meetings: Meeting[];
  materials: Material[];
  announcements: Announcement[];
  messages: Message[];
  homework: Homework[];
  hwDone: Record<string, boolean>;
  /** Zajętość plików na osobę (Supabase; w demo liczona z wiadomości w App). */
  usage: Record<string, number> | null;
  /** Moje prywatne notatki do zajęć (klucz = id zajęć). */
  myNotes: Record<string, MeetingNote>;
  /** Odczyt notatek: ok · unavailable (baza bez 0009 — sekcja ukryta) · error (odczyt padł — edycja ZABLOKOWANA, żeby nie nadpisać starej)
   *  · pending (D043: klucz notatek się wczytuje / nie dał się pobrać / trwa szyfrowanie starych notatek — sekcja pokazuje stan). */
  notesStatus: 'ok' | 'unavailable' | 'error' | 'pending';
  /** Oficjalny program cyklu. */
  program: ProgramTopic[];
  /** Odczyt programu padł — admin nie może go edytować (zapis z pustej listy skasowałby tematy). */
  programError: boolean;
}

type NotesLoad = Pick<GroupState, 'myNotes' | 'notesStatus'>;
type ProgramLoad = Pick<GroupState, 'program' | 'programError'>;

const EMPTY: GroupState = {
  loading: true, group: null, members: [], meetings: [], materials: [], announcements: [], messages: [], homework: [], hwDone: {}, usage: null, myNotes: {}, notesStatus: 'ok', program: [], programError: false,
};

/** Hook stanu sejfu notatek (ekrany: MyNoteSection, NoteNotice). */
export function useNoteVault() {
  return useSyncExternalStore(vaultSubscribe, vaultState, vaultState);
}

/** Złącz dwa odczyty notatek: dla każdych zajęć bierz wersję z późniejszym `updatedAt` (żadna nie znika z `base`). */
function newerOf(base: Record<string, MeetingNote>, other: Record<string, MeetingNote> | null | 'error'): Record<string, MeetingNote> {
  if (!other || other === 'error') return base;
  const out = { ...base };
  for (const [id, n] of Object.entries(other)) {
    const cur = out[id];
    if (!cur || Date.parse(n.updatedAt ?? '') > Date.parse(cur.updatedAt ?? '')) out[id] = n;
  }
  return out;
}

export function useGroup() {
  const [state, setState] = useState<GroupState>(EMPTY);
  // D043: notatki z bazy w postaci ZAPISANEJ (szyfrogram albo stara jawna); do ekranu idą odszyfrowane, gdy klucz jest w pamięci
  const rawNotes = useRef<Record<string, MeetingNote> | null | 'error'>({});
  const migratedGen = useRef(-1);
  const staleCheckedGen = useRef(-1);
  const vault = useNoteVault();
  /** Surowe notatki → to, co widzi ekran (wg stanu sejfu). Odczyt padł → error; klucz niegotowy → pending (nic jawnego). */
  const viewNotes = useCallback(async (raw: Record<string, MeetingNote> | null | 'error'): Promise<NotesLoad> => {
    rawNotes.current = raw;
    if (raw === 'error') return { myNotes: {}, notesStatus: 'error' };
    if (raw === null) return { myNotes: {}, notesStatus: 'unavailable' };
    const v = vaultState();
    if (v.status === 'ready' || v.status === 'unavailable') {
      // klucz świeżo w pamięci, a stare jawne notatki jeszcze się szyfrują — nie pokazuj edytora (żeby nie pisać na wersji sprzed migracji)
      if (v.status === 'ready' && migratedGen.current !== v.gen) return { myNotes: {}, notesStatus: 'pending' };
      const open = await vaultOpen(raw);
      // nieczytelna notatka: najpierw sprawdź, czy NASZ klucz jest aktualny (O2 — klucz wymieniono w bazie). Zmienił się →
      // nowy gen, efekt niżej przeliczy widok nowym kluczem; „Usuń tę notatkę” tylko przy naprawdę nieczytelnych.
      // Raz na klucz (nie przy każdym zdarzeniu czatu, które przelicza widok).
      if (v.status === 'ready' && staleCheckedGen.current !== v.gen && Object.values(open).some(n => n.unreadable)) {
        staleCheckedGen.current = v.gen;
        if (await vaultRefresh()) return { myNotes: {}, notesStatus: 'pending' };
      }
      return { myNotes: open, notesStatus: 'ok' };
    }
    return { myNotes: {}, notesStatus: 'pending' };
  }, []);
  // Lista członków niesie miniatury zdjęć (do 40 KB/osobę, 0011) — przy zdarzeniach czatu (każda wiadomość, reakcja)
  // NIE pobieramy jej od nowa, tylko gdy minęła minuta; pełne wczytanie (start, zmiany admina) zawsze odświeża.
  const membersCache = useRef<{ list: Member[]; at: number } | null>(null);
  const loadMembers = useCallback(async (chatOnly: boolean) => {
    const c = membersCache.current;
    if (chatOnly && c && Date.now() - c.at < 60_000) return c.list;
    const list = await groupData.members();
    membersCache.current = { list, at: Date.now() };
    return list;
  }, []);

  const load = useCallback(async (chatOnly = false) => {
    const [group, members, meetings, materials, announcements, messages, homework, hwDone, usage, notes, prog] = await Promise.all([
      groupData.group(), loadMembers(chatOnly), groupData.meetings(),
      groupData.materials(), groupData.announcements(), groupData.messages(),
      groupData.homework(), groupData.homeworkDone(),
      groupData.storageUsage ? groupData.storageUsage() : Promise.resolve(null),
      // błąd odczytu notatek ≠ „brak notatek”: osobny stan, ekran blokuje edycję
      groupData.myNotes().then(r => r, () => 'error' as const),
      groupData.program().then(
        (r): ProgramLoad => ({ program: r, programError: false }),
        (): ProgramLoad => ({ program: [], programError: true })),
    ]);
    // widok notatek liczony PO wczytaniu reszty, wg bieżącego stanu sejfu; gdy sejf zmienił się w trakcie (np. klucz albo
    // „baza bez 0016” doszły, kiedy efekt niżej pomijał niegotowy stan) — przelicz jeszcze raz, żeby nie utknąć w „Wczytuję…”
    const snap = vaultState();
    const view = await viewNotes(notes);
    setState({ loading: false, group, members, meetings, materials, announcements, messages, homework, hwDone, usage, ...view, ...prog });
    if (vaultState() !== snap) {
      const again = await viewNotes(rawNotes.current);
      setState(s => ({ ...s, ...again }));
    }
  }, [loadMembers, viewNotes]);

  useEffect(() => { void load(); }, [load]);
  // sejf notatek: klucz zalogowanej osoby z bazy (w Supabase uid jest ustawiony, zanim ekrany się pokażą)
  useEffect(() => { void vaultInit(); }, []);
  // O1 adwersarza: baza bez 0016 → po wgraniu migracji karta przechodzi w tryb szyfrowany sama (powrót do karty / okna)
  useEffect(() => vaultWatchAvailability(), []);
  // Zmiana stanu sejfu → przelicz widok notatek. Przy NOWYM kluczu (pierwsze wczytanie, wymiana): stare jawne notatki
  // szyfrujemy i zapisujemy (kontrola odszyfrowania przed zapisem; błąd jednej nie zatrzymuje reszty i niczego nie kasuje).
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (vault.status === 'ready' && migratedGen.current !== vault.gen) {
        const gen = vault.gen;
        const still = () => vaultState().status === 'ready' && vaultState().gen === gen;
        let raw: Record<string, MeetingNote> | null = null;
        try { raw = await groupData.myNotes(); } catch { /* odczyt padł — niżej stan error */ }
        let stale = false;
        if (raw) {
          const failed: string[] = [];
          for (const n of Object.values(raw).filter(isPlainNote)) {
            try {
              if (!n.updatedAt) throw new Error('brak updated_at');
              const plain = (await vaultOpen({ [n.meetingId]: n }))[n.meetingId];
              if (!plain || plain.unreadable) continue;
              const sealed = await vaultSeal(n.meetingId, plain.title, plain.note);
              // O1: zapis WARUNKOWY — tylko gdy wiersz ma wciąż updated_at z naszej migawki (R2-1: warunek bez treści);
              // inaczej inne urządzenie już ją zmigrowało/zmieniło → nie nadpisujemy, bierzemy stan z bazy
              const done = await groupData.migrateMyNote(n.meetingId, n.updatedAt, sealed, sealed.dekId ?? '');
              if (done) raw[n.meetingId] = done;
              else { const fresh = await groupData.myNotes(); if (fresh) raw = fresh; }
            } catch (e) {
              const m = e instanceof Error ? e.message : String(e);
              // klucz zmienił się w trakcie (wylogowanie, wymiana) — to nie błąd notatki; dokończymy z nowym kluczem
              if (!still()) break;
              if (/KEY_STALE/.test(m)) { stale = true; break; }
              // zostaje jawna — spróbujemy przy następnym wejściu; NIE po cichu (R2-1). Log BEZ treści notatki.
              failed.push(n.meetingId);
              console.warn('[notatki] migracja do szyfrogramu nieudana', { zajecia: n.meetingId, blad: m.slice(0, 80) });
            }
          }
          if (failed.length && still()) vaultNotice(`Nie udało się zaszyfrować ${failed.length} ${notatekGen(failed.length)} — zostają jak były; spróbujemy przy następnym wejściu.`);
        }
        if (stale) { await vaultRefresh(); return; }          // nowy klucz → nowy gen → ten efekt ruszy jeszcze raz
        if (still()) migratedGen.current = gen;
        // zapis z edytora mógł dojść PO naszym odczycie (np. ponowiony po KEY_STALE) — nowsza wersja wygrywa
        if (raw) raw = newerOf(raw, rawNotes.current);
        const view = await viewNotes(raw ?? 'error');
        if (alive) setState(s => ({ ...s, ...view }));
        return;
      }
      const view = await viewNotes(rawNotes.current);
      if (alive) setState(s => (s.loading ? s : { ...s, ...view }));
    })();
    return () => { alive = false; };
  }, [vault.status, vault.gen, viewNotes]);
  // Supabase: czat na żywo (nowe wiadomości, reakcje, pliki innych osób)
  useEffect(() => groupData.subscribe?.(() => { void load(true); }), [load]);

  const sendMessage = async (body: string, opts: { replyTo?: string; attachment?: Attachment } = {}) => {
    if (!body.trim() && !opts.attachment) return;
    try { await groupData.sendMessage(body, opts); }
    catch (e) { alert(`Nie wysłano: ${e instanceof Error ? e.message : String(e)}`); } // np. limit 40 MB pilnowany przez bazę
    await load(true);
  };
  const react = async (id: string, emoji: string) => { await groupData.react(id, emoji); await load(true); };
  const deleteAttachment = async (id: string, by: 'admin' | 'author') => { await groupData.deleteAttachment(id, by); await load(true); };
  const deleteMessage = async (id: string, by: 'admin' | 'author', reason?: string) => { await groupData.deleteMessage(id, by, reason); await load(true); };

  const setMemberStatus = (id: string, status: MembershipStatus) => guard(() => groupData.setMemberStatus(id, status));

  const guard = async (f: () => Promise<void> | undefined) => {
    try { await f(); } catch (e) { alert(e instanceof Error ? e.message : String(e)); } // np. dwa takie same imiona
    await load();
  };
  const renameMember = (id: string, name: string) => guard(() => groupData.renameMember?.(id, name));
  const decideName = (id: string, accept: boolean) => guard(() => groupData.decideName?.(id, accept));

  const addMember = async (name: string, email: string) => {
    await groupData.addMember(name, email);
    await load();
  };

  const updateMeeting = async (id: string, patch: Partial<Meeting>) => { await groupData.updateMeeting(id, patch); await load(); };
  const addMeetings = async (list: Omit<Meeting, 'id'>[]) => { await groupData.addMeetings(list); await load(); };
  const deleteMeeting = async (id: string) => { await groupData.deleteMeeting(id); await load(); };
  // praca domowa: błąd NIE jest połykany — edytor pokazuje go i zostaje otwarty, wpisany tekst nie ginie (adwersarz 12.10)
  // błąd ODŚWIEŻENIA po udanym zapisie nie może udawać „Nie zapisano” (inaczej ponowne „Zapisz” robi dubel)
  const keep = async (f: () => Promise<void>) => {
    try { await f(); } catch (e) { void load().catch(() => { /* odświeżenie później */ }); throw e; }
    try { await load(); } catch { /* zapisane; dane odświeżą się przy następnym wczytaniu */ }
  };
  const addHomework = (h: Omit<Homework, 'id'>) => keep(() => groupData.addHomework(h));
  const updateHomework = (id: string, p: Partial<Homework>) => keep(() => groupData.updateHomework(id, p));
  const deleteHomework = (id: string) => guard(() => groupData.deleteHomework(id));
  const toggleHomeworkDone = async (id: string) => { await groupData.toggleHomeworkDone(id); await load(); };

  /** Moja notatka: zapis BEZ przeładowania całej grupy (pole tekstowe nie miga). Błąd leci do ekranu (stan zapisu). */
  const saveMyNote = async (meetingId: string, title: string, note: string) => {
    // limity i „pusta = błąd” liczone na JAWNYM tekście (szyfrogram jest dłuższy i nigdy pusty)
    const t = clipUnits(title.trim(), 200); const n = clipUnits(note, 20000); // po pełnych znakach (emoji)
    if (!t && !n.trim()) throw new Error('Pusta notatka — nic nie zapisano (usuwanie tylko przyciskiem).');
    await vaultRecheck();                                // O1: tryb jawny — może 0016 już jest (najwyżej co 30 s)
    const once = async () => {
      const sealed = await vaultSeal(meetingId, t, n);   // brak klucza → błąd; NIGDY nie wyślemy jawnie do zaszyfrowanej bazy
      return groupData.saveMyNote(meetingId, sealed.title, sealed.note, sealed.dekId);
    };
    const isStale = (e: unknown) => /KEY_STALE/.test(e instanceof Error ? e.message : String(e));
    let saved: MeetingNote;
    try {
      saved = await once();
    } catch (e) {
      // O2: baza odrzuciła nieaktualny klucz (wymieniono go) → pobierz aktualny i zapisz jeszcze raz tym samym tekstem
      if (!isStale(e)) throw e;
      if (!(await vaultRefresh())) throw new Error(STALE_MSG);
      try { saved = await once(); } catch (e2) { throw isStale(e2) ? new Error(STALE_MSG) : e2; }
    }
    if (rawNotes.current && rawNotes.current !== 'error') rawNotes.current = { ...rawNotes.current, [meetingId]: saved };
    const open = vaultState().status === 'ready' || vaultState().status === 'unavailable';
    if (open) setState(s => ({ ...s, myNotes: { ...s.myNotes, [meetingId]: { ...saved, title: t, note: n } } }));
  };
  /** Świadome usunięcie mojej notatki (przycisk z potwierdzeniem w karcie) — autozapis nigdy nie kasuje. */
  const deleteMyNote = async (meetingId: string) => {
    await groupData.deleteMyNote(meetingId);
    if (rawNotes.current && rawNotes.current !== 'error') { const raw = { ...rawNotes.current }; delete raw[meetingId]; rawNotes.current = raw; }
    setState(s => { const myNotes = { ...s.myNotes }; delete myNotes[meetingId]; return { ...s, myNotes }; });
  };
  const saveProgram = (name: string, list: { id?: string; title: string; note?: string }[]) => guard(() => groupData.saveProgram(name, list));

  const resetDemo = async () => {
    groupData.resetDemo?.();
    await load();
  };

  return {
    ...state,
    isDemo: groupData.isDemo,
    currentUserId: groupData.currentUserId(),
    sendMessage, react, deleteAttachment, deleteMessage, setMemberStatus, renameMember, decideName, addMember, updateMeeting, addMeetings, deleteMeeting, addHomework, updateHomework, deleteHomework, toggleHomeworkDone, saveMyNote, deleteMyNote, saveProgram, resetDemo,
  };
}
