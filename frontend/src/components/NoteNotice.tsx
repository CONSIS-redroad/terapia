// PATH: src/components/NoteNotice.tsx | REQ-ID: TERAPIA-CRYPTO-03
// Szyfrowanie notatek bez PIN-u (D043): uczestnik nic nie wpisuje. Tu tylko dwa drobne ekrany:
//   • NoteKeyStatus — w sekcji „Moje notatki”, dopóki klucz się wczytuje / nie dał się pobrać / stare notatki się szyfrują;
//   • NoteNotice   — trwały komunikat globalny (O4/R2-3): zmiana notatki nie została zapisana, a edytora już nie ma
//                    (zmiana zajęć, wylogowanie). Niezapisany tekst — tylko z pamięci tej karty, do skopiowania.
import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useNoteVault } from '../hooks/useGroup';
import { vaultDismissNotice, vaultRetry } from '../services/noteVault';

/** Po ilu ms „Wczytuję notatki…” pokazuje „Spróbuj ponownie” (O3). Demo: test może skrócić (localStorage). */
const LOADING_RETRY_MS = (() => { try { return Number(localStorage.getItem('terapia_test_retry_ms')) || 10_000; } catch { return 10_000; } })();
const btnGhost = 'tap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-line text-fg2 text-sm hover:bg-surf2 cursor-pointer disabled:opacity-50';

/** Zamiast edytora, gdy klucza notatek jeszcze nie ma w pamięci (albo trwa szyfrowanie starych notatek). */
export const NoteKeyStatus: React.FC = () => {
  const v = useNoteVault();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  // O3: wczytywanie trwa podejrzanie długo (zawieszone żądanie / zmiana osoby) — pokaż „Spróbuj ponownie” także tutaj
  useEffect(() => {
    setSlow(false);
    if (v.status !== 'loading') return;
    const t = setTimeout(() => setSlow(true), LOADING_RETRY_MS);
    return () => clearTimeout(t);
  }, [v.status, v.gen]);
  const retry = <button className={btnGhost} disabled={busy} onClick={() => { setBusy(true); void vaultRetry().finally(() => setBusy(false)); }}>
    {busy ? 'Próbuję…' : 'Spróbuj ponownie'}
  </button>;
  if (v.status === 'error') return (
    <div className="mt-2 space-y-2">
      <p role="alert" className="flex items-start gap-1.5 text-sm text-bad"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        Nie udało się pobrać klucza do notatek (brak połączenia?). Notatki są bezpieczne — spróbuj za chwilę.</p>
      {retry}
    </div>
  );
  return (
    <div className="mt-2 space-y-2">
      <p className="text-sm text-mut" role="status">{v.status === 'ready' ? 'Szyfruję i otwieram notatki…' : 'Wczytuję notatki…'}</p>
      {slow && v.status === 'loading' && retry}
    </div>
  );
};

/** Trwały komunikat globalny (O4/R2-3). „Zamknij” zapomina niezapisany tekst. */
export const NoteNotice: React.FC = () => {
  const v = useNoteVault();
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState('');
  if (!v.notice) return null;
  const list = v.unsaved ?? [];
  const asText = (u: { title: string; note: string }) => (u.title ? `${u.title}\n\n${u.note}` : u.note);
  const copy = async (t: string, id: string) => {
    try { await navigator.clipboard.writeText(t); setCopied(id); } catch { setCopied(''); }
  };
  return (
    <div role="alert" className="fixed inset-x-0 top-20 z-[60] flex justify-center px-4 pointer-events-none">
      <div className="pointer-events-auto max-w-md w-full max-h-[70vh] overflow-y-auto rounded-xl border border-rose-400/40 bg-panel shadow-lg p-3 space-y-2">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-bad" />
          <p className="text-sm text-fg flex-1">{v.notice}</p>
          <button onClick={() => { setShow(false); vaultDismissNotice(); }} className="tap shrink-0 inline-flex items-center justify-center min-w-11 rounded-full border border-line text-fg2 cursor-pointer" aria-label="Zamknij komunikat"><X className="w-4 h-4" /></button>
        </div>
        {list.length > 0 && !show && (
          <button onClick={() => setShow(true)} className={btnGhost}>Pokaż niezapisany tekst</button>
        )}
        {show && list.map(u => (
          <div key={u.meetingId} className="space-y-1">
            <textarea readOnly value={asText(u)} rows={5} aria-label="Niezapisany tekst notatki"
              className="w-full bg-surf border border-line rounded-lg px-3 py-2 text-base text-fg leading-relaxed" />
            <button onClick={() => void copy(asText(u), u.meetingId)} className={btnGhost}>{copied === u.meetingId ? 'Skopiowano' : 'Kopiuj'}</button>
          </div>
        ))}
      </div>
    </div>
  );
};
