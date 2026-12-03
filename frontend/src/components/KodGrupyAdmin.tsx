// PATH: src/components/KodGrupyAdmin.tsx | REQ-ID: TERAPIA-ADMIN-KOD-01
// Panel admina (D044, migracja 0017): „Kod do grupy” (ustaw nowy / ważny do / wyłącz; stan i powód samowyłączenia)
// + „Numery telefonów na liście” (dodaj / usuń / zwolnij). Kod idzie do bazy RAZ (RPC kod_grupy_ustaw) — baza trzyma
// tylko skrót, więc strona nigdy go nie pokazuje ponownie. W demo wszystko w pamięci strony, nic nie leci do bazy.
import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Phone, Plus, Trash2, Undo2 } from 'lucide-react';
import { DATA_MODE, FILES_BUCKET, supabase } from '../services/supabaseClient';
import { formatPhone, nextTuesdayISO, normalizeGroupCode, normalizePhonePL } from '../services/phone';

interface Stan {
  ustawiony: boolean; aktywny: boolean; wazny_do: string | null; wazny_dzis: boolean; ustawiony_at: string | null;
  wylaczony_at: string | null; wylaczony_powod: string | null; bledne_godzina: number; bledne_od_ustawienia: number; weszlo_kodem: number;
}
interface Numer { phone: string; label: string; added_at: string; used_by: string | null; used_at: string | null; zablokowany: boolean }

const live = DATA_MODE === 'supabase' && !!supabase;
const fmtDate = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const fmtDateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const box = 'rounded-xl bg-surf border border-line p-3';
const inp = 'tap min-w-0 bg-panel border border-line rounded-xl px-3 text-base text-fg placeholder:text-mut2';
const smallBtn = 'tap inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold border cursor-pointer disabled:opacity-40';
const primary = `${smallBtn} bg-sky-500/20 text-acc border-sky-400/30 hover:bg-sky-500/30`;
const ghost = `${smallBtn} border-line text-fg2 hover:bg-surf2`;
const danger = `${smallBtn} border-rose-400/25 text-bad hover:bg-rose-500/10`;

const errText = (m: string) =>
  /5 cyfr/.test(m) ? 'Kod to dokładnie 5 cyfr.' : /przeszłości/.test(m) ? 'Data „ważny do” nie może być w przeszłości.'
    : /tylko właściciel/.test(m) ? 'Numer zwalnia tylko właściciel grupy (usuwa przy tym stare konto).'
      : /duplicate|already exists|23505/.test(m) ? 'Ten numer już jest na liście.' : /network|fetch/i.test(m) ? 'Brak połączenia — spróbuj za chwilę.' : m;

/** Kasuje pliki kont (folder = id osoby) przez Storage API, stronami po 100 (bez limitu 1000), i odhacza konto w kolejce
 *  `do_sprzatniecia` (migracja 0017, ADW-3) dopiero, gdy folder jest pusty. Zwraca liczbę kont, których nie udało się sprzątnąć. */
async function usunPlikiKont(ids: string[]): Promise<number> {
  let bledy = 0;
  const st = supabase!.storage.from(FILES_BUCKET);
  for (const id of ids) {
    let ok = true;
    for (let runda = 0; runda < 200; runda++) {          // ≤ 20 000 plików; limit 40 MB/osobę i tak nie pozwala na więcej
      const l = await st.list(id, { limit: 100, offset: 0 });   // po usunięciu strona przesuwa się sama — zawsze od 0
      if (l.error) { ok = false; break; }
      const sciezki = (l.data ?? []).filter(o => o.id).map(o => `${id}/${o.name}`);   // pliki czatu leżą płasko w <id>/
      if (!sciezki.length) break;
      const r = await st.remove(sciezki);
      if (r.error) { ok = false; break; }
    }
    if (ok) {
      const d = await supabase!.from('do_sprzatniecia').delete().eq('user_id', id);
      if (d.error) ok = false;
    }
    if (!ok) bledy++;
  }
  return bledy;
}

export const KodGrupyAdmin: React.FC = () => {
  const [stan, setStan] = useState<Stan | null>(null);
  const [numery, setNumery] = useState<Numer[]>([]);
  const [kod, setKod] = useState('');
  const [doDnia, setDoDnia] = useState(nextTuesdayISO());
  const [tel, setTel] = useState('');
  const [podpis, setPodpis] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [brak0017, setBrak0017] = useState(false);
  const [zalegle, setZalegle] = useState<string[]>([]);   // konta usunięte, których pliki czekają na skasowanie
  const [osoby, setOsoby] = useState<Array<{ id: string; name: string; telefon: string | null }>>([]);   // do „Przypisz”

  const load = useCallback(async () => {
    if (!live) return;
    const [s, n, z, o] = await Promise.all([
      supabase!.rpc('kod_grupy_stan'),
      supabase!.from('phone_invites').select('phone,label,added_at,used_by,used_at,zablokowany').order('added_at'),
      supabase!.from('do_sprzatniecia').select('user_id'),
      supabase!.from('members').select('id,name,telefon').order('name'),
    ]);
    if (s.error && /kod_grupy_stan|does not exist|404|schema cache/i.test(s.error.message)) { setBrak0017(true); return; }
    if (!s.error) setStan(((s.data as Stan[]) ?? [])[0] ?? null);
    if (!n.error) setNumery((n.data as Numer[]) ?? []);
    if (!z.error) setZalegle(((z.data as Array<{ user_id: string }>) ?? []).map(r => r.user_id));
    if (!o.error) setOsoby((o.data as Array<{ id: string; name: string; telefon: string | null }>) ?? []);
  }, []);
  const posprzataj = () => void run(async () => {
    const b = await usunPlikiKont(zalegle);
    return b ? `Nie udało się posprzątać plików ${b} kont — spróbuj ponownie.` : null;
  }, 'Pliki usuniętych kont skasowane.');
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<string | null>, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      const e = await fn();
      setMsg(e ? { ok: false, text: errText(e) } : { ok: true, text: ok });
    } catch (e) { setMsg({ ok: false, text: errText(e instanceof Error ? e.message : String(e)) }); }
    setBusy(false);
    await load();
  };

  const ustaw = (e: React.FormEvent) => {
    e.preventDefault();
    const k = normalizeGroupCode(kod);
    if (!k) return setMsg({ ok: false, text: 'Kod to dokładnie 5 cyfr.' });
    void run(async () => {
      if (!live) { setStan({ ustawiony: true, aktywny: true, wazny_do: doDnia, wazny_dzis: true, ustawiony_at: new Date().toISOString(), wylaczony_at: null, wylaczony_powod: null, bledne_godzina: 0, bledne_od_ustawienia: 0, weszlo_kodem: stan?.weszlo_kodem ?? 0 }); setKod(''); return null; }
      const r = await supabase!.rpc('kod_grupy_ustaw', { p_kod: k, p_wazny_do: doDnia });
      if (!r.error) setKod('');
      return r.error?.message ?? null;
    }, `Kod ustawiony, ważny do ${fmtDate(doDnia)} włącznie. Zapisz go sobie — strona nie pokaże go ponownie.`);
  };
  const wylacz = () => {
    if (!confirm('Wyłączyć kod grupy? Nikt nowy nie wejdzie kodem, dopóki nie ustawisz nowego.')) return;
    void run(async () => {
      if (!live) { setStan(s => s && { ...s, aktywny: false, wazny_dzis: false, wylaczony_at: new Date().toISOString(), wylaczony_powod: 'wyłączony przez admina' }); return null; }
      const r = await supabase!.rpc('kod_grupy_wylacz');
      return r.error?.message ?? null;
    }, 'Kod wyłączony.');
  };
  const dodaj = (e: React.FormEvent) => {
    e.preventDefault();
    const p = normalizePhonePL(tel);
    if (!p) return setMsg({ ok: false, text: 'Wpisz numer telefonu: 9 cyfr (może być z +48).' });
    void run(async () => {
      if (!live) {
        if (numery.some(n => n.phone === p)) return 'already exists';
        setNumery(l => [...l, { phone: p, label: podpis.trim(), added_at: new Date().toISOString(), used_by: null, used_at: null, zablokowany: false }]);
      } else {
        const r = await supabase!.from('phone_invites').insert({ phone: p, label: podpis.trim().slice(0, 40) });
        if (r.error) return r.error.message;
      }
      setTel(''); setPodpis('');
      return null;
    }, `Dodano ${formatPhone(p)}. Ta osoba wejdzie numerem i kodem grupy.`);
  };
  const usun = (n: Numer) => {
    if (!confirm(`Usunąć ${formatPhone(n.phone)} z listy?${n.used_by ? ' Konto tej osoby zostaje — usuwasz tylko wpis z listy.' : ''}`)) return;
    void run(async () => {
      if (!live) { setNumery(l => l.filter(x => x.phone !== n.phone)); return null; }
      const r = await supabase!.from('phone_invites').delete().eq('phone', n.phone);
      return r.error?.message ?? null;
    }, 'Usunięto z listy.');
  };
  const zwolnij = (n: Numer) => {
    if (!confirm(`Zwolnić numer ${formatPhone(n.phone)}?\n\nKonto TELEFONICZNE tego numeru zostanie USUNIĘTE (razem z prywatnymi notatkami i plikami z czatu) — tego nie da się cofnąć. Konto Google / e-mail (przypisane) zostanie tylko odpięte od numeru. `
      + 'Potem osoba założy konto od nowa: numer + kod grupy (albo wpuścisz ją ręcznie). Dla: „zapomniała hasła i nie podała e-maila”.')) return;
    void run(async () => {
      if (!live) { setNumery(l => l.map(x => (x.phone === n.phone ? { ...x, used_by: null, used_at: null, zablokowany: false } : x))); return null; }
      const r = await supabase!.rpc('zwolnij_numer', { p_phone: n.phone });
      if (r.error) return r.error.message;
      // RODO (adwersarz F5): pliki usuniętego konta z czatu (group-files/<id>/…) — baza nie może ich skasować, robi to Storage API
      const zostalo = await usunPlikiKont((r.data as string[] | null) ?? []);
      return zostalo ? 'Konto usunięte, ale plików nie udało się skasować — są w „Zaległe sprzątanie plików”, stuknij „Posprzątaj”.' : null;
    }, 'Numer zwolniony, stare konto i jego pliki usunięte.');
  };
  /** Konto sprzed 0017 (Google / e-mail): numer przypięty do tej osoby, „numer + kod” nie założy jej drugiego konta. */
  const przypisz = (n: Numer, id: string) => {
    const o = osoby.find(x => x.id === id);
    if (!o || !confirm(`Przypisać ${formatPhone(n.phone)} do „${o.name}”? Ta osoba loguje się dalej jak dotąd (Google / e-mail); `
      + 'na ten numer nikt nie założy drugiego konta.')) return;
    void run(async () => {
      if (!live) { setNumery(l => l.map(x => (x.phone === n.phone ? { ...x, used_by: id, used_at: new Date().toISOString() } : x))); setOsoby(l => l.map(x => (x.id === id ? { ...x, telefon: n.phone } : x))); return null; }
      const r = await supabase!.rpc('przypisz_numer', { p_member: id, p_phone: n.phone });
      return r.error?.message ?? null;
    }, `Numer ${formatPhone(n.phone)} przypisany do „${o.name}”.`);
  };
  const odblokuj = (n: Numer) => {
    void run(async () => {
      if (!live) { setNumery(l => l.map(x => (x.phone === n.phone ? { ...x, zablokowany: false } : x))); return null; }
      const r = await supabase!.from('phone_invites').update({ zablokowany: false }).eq('phone', n.phone);
      return r.error?.message ?? null;
    }, `Numer ${formatPhone(n.phone)} odblokowany — może wejść kodem.`);
  };

  // D049 / adwersarz 03.12 F2: osoba zablokowana z kontem Google / e-mail (numer nieprzypięty) — zablokuj też jej numer
  const zablokuj = (n: Numer) => {
    if (!confirm(`Zablokować numer ${formatPhone(n.phone)}? Nikt nie wejdzie nim PIN-em, dopóki go nie odblokujesz.`)) return;
    void run(async () => {
      if (!live) { setNumery(l => l.map(x => (x.phone === n.phone ? { ...x, zablokowany: true } : x))); return null; }
      const r = await supabase!.from('phone_invites').update({ zablokowany: true }).eq('phone', n.phone);
      return r.error?.message ?? null;
    }, `Numer ${formatPhone(n.phone)} zablokowany.`);
  };

  if (brak0017) return <p className={`${box} text-sm text-mut`}>Wejście numerem i kodem czeka na migrację bazy 0017.</p>;

  const st = !stan?.ustawiony ? 'Kod nie jest ustawiony.'
    : stan.wazny_dzis ? `Kod działa — ważny do ${fmtDate(stan.wazny_do)} włącznie.`
      : stan.aktywny ? `Kod po terminie (był ważny do ${fmtDate(stan.wazny_do)}).`
        : `Kod wyłączony${stan.wylaczony_at ? ` ${fmtDateTime(stan.wylaczony_at)}` : ''}${stan.wylaczony_powod ? ` — ${stan.wylaczony_powod}` : ''}.`;
  return (
    <div className="space-y-3">
      <form onSubmit={ustaw} className={`${box} space-y-2`} aria-labelledby="kod-h">
        <h3 id="kod-h" className="flex items-center gap-1.5 text-sm font-semibold text-fg"><KeyRound className="w-4 h-4" />Kod do grupy</h3>
        <p className={`text-sm ${stan?.wazny_dzis ? 'text-ok' : 'text-warn'}`} role="status">{st}</p>
        {stan?.ustawiony && (
          <p className="text-xs text-mut">Nieudane próby z numerów z listy: {stan.bledne_godzina} w ostatniej godzinie, {stan.bledne_od_ustawienia} od ustawienia
            (kod sam się wyłącza przy 100 od ustawienia; numer — po 5 błędach). Weszło kodem: {stan.weszlo_kodem}.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <input className={`${inp} w-32 ${kod ? 'tracking-[0.3em]' : ''}`} type="text" inputMode="numeric" autoComplete="off" maxLength={7} placeholder="5 cyfr"
            aria-label="Nowy kod grupy (5 cyfr)" value={kod} onChange={e => setKod(e.target.value)} />
          <label className="flex items-center gap-1.5 text-sm text-mut">ważny do
            <input className={`${inp} w-40`} type="date" value={doDnia}
              onChange={e => setDoDnia(e.target.value)} aria-label="Ważny do (włącznie)" />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primary} disabled={busy || !normalizeGroupCode(kod) || !doDnia}>Ustaw nowy kod</button>
          {stan?.aktywny && <button type="button" className={danger} onClick={wylacz} disabled={busy}>Wyłącz kod</button>}
        </div>
        <p className="text-xs text-mut">Wchodzi tylko numer z listy niżej + dobry kod. Baza trzyma skrót kodu — zapisz kod sobie, nie pokażemy go ponownie.</p>
      </form>

      <div className={`${box} space-y-2`}>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fg"><Phone className="w-4 h-4" />Numery telefonów na liście ({numery.length})</h3>
        {numery.length === 0 && <p className="text-sm text-mut2">Brak numerów — dodaj numery osób z grupy.</p>}
        <ul className="space-y-1.5">
          {numery.map(n => (
            <li key={n.phone} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex-1 min-w-[10rem] text-sm text-fg">{formatPhone(n.phone)}{n.label && <span className="text-fg2"> · {n.label}</span>}
                <span className={`block text-xs ${n.zablokowany ? 'text-bad' : n.used_by ? 'text-ok' : 'text-mut2'}`}>
                  {n.zablokowany ? 'zablokowany (osoba zablokowana albo usunięta)' : n.used_by ? `${osoby.find(o => o.id === n.used_by)?.name ?? 'konto'} · od ${fmtDateTime(n.used_at)}` : 'jeszcze nie weszła/wszedł'}</span>
              </span>
              {n.zablokowany && <button type="button" className={ghost} onClick={() => odblokuj(n)} disabled={busy}>Odblokuj</button>}
              {!n.used_by && !n.zablokowany && <button type="button" className={ghost} onClick={() => zablokuj(n)} disabled={busy}>Zablokuj</button>}
              {!n.used_by && !n.zablokowany && osoby.some(o => !o.telefon) && (
                <select className={`${inp} max-w-[11rem] text-sm`} value="" aria-label={`Przypisz ${formatPhone(n.phone)} do osoby z kontem`}
                  onChange={e => { if (e.target.value) przypisz(n, e.target.value); }} disabled={busy}>
                  <option value="">Przypisz do osoby…</option>
                  {osoby.filter(o => !o.telefon).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              )}
              {n.used_by && <button type="button" className={ghost} onClick={() => zwolnij(n)} disabled={busy} title="Usuwa stare konto tego numeru"><Undo2 className="w-4 h-4" />Zwolnij</button>}
              <button type="button" className={ghost} onClick={() => usun(n)} disabled={busy} aria-label={`Usuń ${formatPhone(n.phone)} z listy`}><Trash2 className="w-4 h-4" /></button>
            </li>
          ))}
        </ul>
        <form onSubmit={dodaj} className="flex flex-wrap gap-2 pt-1">
          <input className={`${inp} flex-1 min-w-[9rem]`} type="tel" inputMode="tel" autoComplete="off" placeholder="numer telefonu (9 cyfr)"
            aria-label="Numer telefonu do listy" value={tel} onChange={e => setTel(e.target.value)} />
          <input className={`${inp} flex-1 min-w-[8rem]`} type="text" maxLength={40} placeholder="podpis (np. imię)" aria-label="Podpis dla Ciebie"
            value={podpis} onChange={e => setPodpis(e.target.value)} />
          <button type="submit" className={primary} disabled={busy || !tel.trim()}><Plus className="w-4 h-4" />Dodaj</button>
        </form>
        <p className="text-xs text-mut">„Zwolnij” (tylko właściciel) usuwa stare konto numeru i jego pliki — np. gdy ktoś zapomniał hasła i nie podał e-maila. Zablokowanie osoby blokuje też jej numer.</p>
      </div>
      {zalegle.length > 0 && (
        <div className={`${box} flex flex-wrap items-center gap-2`}>
          <span className="flex-1 min-w-[10rem] text-sm text-warn">Zaległe sprzątanie plików: {zalegle.length} usuniętych kont ma jeszcze pliki z czatu.</span>
          <button type="button" className={primary} onClick={posprzataj} disabled={busy}>Posprzątaj</button>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? 'text-ok' : 'text-bad'}`} role="status">{msg.text}</p>}
    </div>
  );
};
