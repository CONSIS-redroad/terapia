// PATH: src/components/AuthGate.tsx | REQ-ID: TERAPIA-AUTH-01
// FAZA 2: wejście do grupy. Kolejność: logowanie → imię + zgoda na zasady (wersjonowana) → „czekasz na akceptację”
// (admin wpuszcza; konto telefoniczne z numerem z listy + dobry kod grupy wchodzi samo — D044, migracja 0017) → aplikacja.
// Ekran logowania (prowadzący 02.12 18:40): GÓRA „Zaloguj się” (telefon albo e-mail + hasło), pod spodem „Pierwsze logowanie —
// mam kod od prowadzącej”, NIŻEJ „Logowanie dla orłów” (Google, konto e-mailem, link dla prowadzącej).
// Formularze pod menedżer haseł telefonu (odcisk palca zamiast wpisywania): login `autocomplete="username"`, hasło
// `current-password` / `new-password`, jeden <form> z prawdziwym submitem.
// W demo bramka nic nie robi; PODGLĄD ekranu wejścia: `?podglad=wejscie` (zmyślony kod 12345, nic nie jest zapisywane).
// Uprawnienia trzyma baza (RLS): niewpuszczony i tak nie dostanie żadnych danych grupy — ten ekran jest tylko dla ludzi.
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ArrowLeft, Clock, KeyRound, LogIn, LogOut, Mail, Phone, ShieldX } from 'lucide-react';
import { DATA_MODE, GOOGLE_LOGIN, redirectUrl, supabase } from '../services/supabaseClient';
import { supabaseSource } from '../services/groupData';
import { RULES_VERSION } from '../demo/rules';
import {
  joinMessage, loginIdToEmail, normalizeGroupCode, normalizePhonePL, phoneEmail, phoneFromEmail, type JoinResult,
} from '../services/phone';
import { Onboarding } from './Onboarding';
import { CrisisBox } from './RulesPanel';
import { Wallpaper } from './Wallpaper';
import type { UiPrefs } from '../hooks/useUiSync';
import { useIsDark, useWallpaper } from '../hooks/useWallpaper';

export interface MemberRow {
  id: string; name: string; role: 'therapist' | 'participant'; status: 'pending' | 'approved' | 'blocked' | 'removed';
  emoji: string; color: string; photo_url: string | null; real_name: string; about: string;
  show_photo: boolean; show_real_name: boolean; show_about: boolean;
  ui?: UiPrefs | null;   // wygląd przy profilu (migracja *_ui_profil.sql)
  kontakt_email?: string | null;   // 0017: e-mail do pomocy z hasłem (konta telefoniczne; widzi sam + admin)
}

export interface AuthState {
  mode: 'demo' | 'supabase';
  uid: string;
  email: string;
  isAdmin: boolean;
  member: MemberRow | null;
  acceptedAt?: string;
  /** Zapis profilu (imię, ikonka, przełączniki „pokaż grupie”). */
  saveMember(patch: Partial<MemberRow>): Promise<void>;
  /** Ponowna akceptacja zasad (zakładka Zasady → „pokaż zgodę”). */
  accept(firstName: string, contactEmail?: string): Promise<void>;
  signOut(): Promise<void>;
}

const DEMO_AUTH: AuthState = {
  mode: 'demo', uid: '', email: '', isAdmin: false, member: null,
  saveMember: async () => {}, accept: async () => {}, signOut: async () => {},
};

const Ctx = createContext<AuthState>(DEMO_AUTH);
export const useAuth = () => useContext(Ctx);

const card = 'bg-panel border border-line rounded-3xl shadow-2xl w-full max-w-md p-6 text-fg';
const btn = 'tap w-full inline-flex items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const btnPrimary = `${btn} bg-sky-500/20 border-sky-400/30 text-acc hover:bg-sky-500/30`;
const btnGhost = `${btn} border-line text-fg2 hover:bg-surf2`;
const input = 'tap w-full rounded-xl border border-line bg-surf px-4 text-base text-fg';
const label = 'text-sm text-mut';
const linkBtn = 'tap text-base text-fg2 underline cursor-pointer text-left';

/** Kod wpisany przy pierwszym logowaniu — czeka w pamięci strony, aż powstanie wpis w grupie (imię + zasady).
 *  Nie trafia do localStorage ani logów; po przeładowaniu strony osoba wpisze go jeszcze raz na ekranie czekania. */
let kodDoWyslania: string | null = null;

const PASSWORD_HINT = 'Telefon zaproponuje zapamiętanie hasła — potem logujesz się odciskiem palca.';

// Ekrany wejścia (logowanie, czekanie) na tej samej tapecie co aplikacja — motyw wybrany w Ustawieniach.
const Screen: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const wall = useWallpaper();
  const dark = useIsDark();
  return (
    <div className="min-h-[100dvh] bg-bg relative overflow-x-clip text-fg">
      <Wallpaper settings={wall.settings} dark={dark} />
      <div className="relative z-10 min-h-[100dvh] flex items-center justify-center px-4 py-8">{children}</div>
    </div>
  );
};

/** Operacje ekranu wejścia — Supabase albo podgląd demo. Zwracają komunikat błędu albo null. */
interface EntryApi {
  googleEnabled: boolean;
  signIn(email: string, pass: string): Promise<string | null>;
  signUp(email: string, pass: string, phone: boolean): Promise<string | null>;
  sendLink(email: string): Promise<string | null>;
  google(): Promise<string | null>;
}

const human = (m: string, phone = false) =>
  /invalid login credentials/i.test(m) ? (phone ? 'Zły numer albo hasło.' : 'Zły e-mail/numer albo hasło.') + ' Pierwszy raz? Wybierz „Pierwsze logowanie”.'
    : /already registered|already exists/i.test(m) ? (phone ? 'Konto z tym numerem już istnieje — zaloguj się numerem i hasłem (u góry).' : 'To konto już istnieje — zaloguj się hasłem.')
      : /at least|password should|weak/i.test(m) ? 'Hasło musi mieć co najmniej 8 znaków.'
        : /rate|limit|seconds/i.test(m) ? 'Za dużo prób w krótkim czasie — spróbuj za kilka minut.'
          : /signup.*disabled|signups not allowed/i.test(m) ? 'Zakładanie kont jest wyłączone — napisz do prowadzącej.'
            : /not authorized/i.test(m) ? 'Na ten adres nie da się wysłać linku — zaloguj się hasłem albo przez Google.'
              : /network|fetch/i.test(m) ? 'Brak połączenia — spróbuj za chwilę.' : m;

function supabaseEntryApi(): EntryApi {
  const sb = supabase!;
  return {
    googleEnabled: GOOGLE_LOGIN,
    async signIn(email, pass) {
      const { error } = await sb.auth.signInWithPassword({ email, password: pass });
      return error ? human(error.message, !!phoneFromEmail(email)) : null;
    },
    async signUp(email, pass, phone) {
      const { data, error } = await sb.auth.signUp({ email, password: pass });
      if (error) return human(error.message, phone);
      // bez sesji = projekt wymaga potwierdzenia maila (mailer_autoconfirm wyłączony) — konto telefoniczne nie ruszy
      if (!data.session) return phone ? 'Konto założone, ale nie da się zalogować bez potwierdzenia — napisz do prowadzącej.' : 'Konto założone — zaloguj się hasłem.';
      return null;
    },
    async sendLink(email) {
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectUrl(), shouldCreateUser: false } });
      return error ? human(error.message) : null;
    },
    async google() {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectUrl() } });
      return error ? human(error.message) : null;
    },
  };
}

type View = 'login' | 'first' | 'email-signup' | 'link';

function LoginScreen({ api, banner }: { api: EntryApi; banner?: React.ReactNode }) {
  const [view, setView] = useState<View>('login');
  const [loginId, setLoginId] = useState('');
  const go = (v: View) => setView(v);
  return (
    <Screen>
      <div className={card}>
        <h1 className="text-2xl font-extrabold">Wejście do grupy</h1>
        {banner}
        {view === 'login' && <LoginForm api={api} loginId={loginId} setLoginId={setLoginId} onFirst={() => go('first')} />}
        {view === 'first' && <FirstLogin api={api} onBack={() => go('login')} onExists={id => { setLoginId(id); go('login'); }} />}
        {view === 'email-signup' && <EmailSignup api={api} onBack={() => go('login')} />}
        {view === 'link' && <LinkForm api={api} onBack={() => go('login')} />}
        {view === 'login' && (
          <section aria-labelledby="orly" className="mt-6 border-t border-line pt-4">
            <h2 id="orly" className="text-sm font-semibold uppercase tracking-widest text-mut">Logowanie dla orłów</h2>
            <div className="mt-3 flex flex-col gap-2">
              {api.googleEnabled && <GoogleButton api={api} />}
              <button type="button" className={linkBtn} onClick={() => go('email-signup')}>Załóż konto e-mailem</button>
              <button type="button" className={linkBtn} onClick={() => go('link')}>Link na e-mail (dla prowadzącej)</button>
            </div>
          </section>
        )}
        <p className="mt-5 text-sm text-mut">Grupa zobaczy tylko Twoje imię. Numer telefonu i e-mail widzi wyłącznie prowadząca.</p>
      </div>
    </Screen>
  );
}

function GoogleButton({ api }: { api: EntryApi }) {
  const [err, setErr] = useState('');
  return (
    <>
      <button type="button" className={btnGhost} onClick={async () => { setErr(''); const e = await api.google(); if (e) setErr(e); }}>
        <span className="font-extrabold">G</span>Zaloguj przez Google
      </button>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
    </>
  );
}

function LoginForm({ api, loginId, setLoginId, onFirst }: { api: EntryApi; loginId: string; setLoginId: (v: string) => void; onFirst: () => void }) {
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const id = loginIdToEmail(loginId);
    if ('error' in id) { setErr(id.error); return; }
    setBusy(true);
    const r = await api.signIn(id.email, pass);
    setBusy(false);
    if (r) setErr(r);
  };
  return (
    <>
      <form onSubmit={submit} className="mt-5 flex flex-col gap-3" aria-labelledby="zaloguj">
        <h2 id="zaloguj" className="text-xl font-bold">Zaloguj się</h2>
        <label className={label} htmlFor="login-id">Telefon lub e-mail</label>
        <input id="login-id" name="username" type="text" required autoComplete="username" autoCapitalize="none" spellCheck={false}
          value={loginId} onChange={e => setLoginId(e.target.value)} className={input} placeholder="telefon (9 cyfr) albo e-mail" />
        <label className={label} htmlFor="login-pass">Hasło</label>
        <input id="login-pass" name="password" type="password" required autoComplete="current-password"
          value={pass} onChange={e => setPass(e.target.value)} className={input} />
        <button type="submit" className={btnPrimary} disabled={busy || !loginId.trim() || !pass}>
          <LogIn className="w-5 h-5" />{busy ? 'Chwila…' : 'Zaloguj'}
        </button>
        <p className="text-sm text-mut">{PASSWORD_HINT}</p>
        {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      </form>
      <button type="button" className={`${btnGhost} mt-4`} onClick={onFirst}>
        <KeyRound className="w-5 h-5 shrink-0" />Pierwsze logowanie — mam kod od prowadzącej
      </button>
    </>
  );
}

/** Pierwsze logowanie: (1) numer + kod grupy → (2) własne hasło → konto; potem imię, opcjonalny e-mail i zasady (Onboarding). */
function FirstLogin({ api, onBack, onExists }: { api: EntryApi; onBack: () => void; onExists: (loginId: string) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [tel, setTel] = useState('');
  const [kod, setKod] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [exists, setExists] = useState(false);
  const norm = normalizePhonePL(tel);
  const code = normalizeGroupCode(kod);

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!norm) { setErr('Wpisz swój numer telefonu — 9 cyfr.'); return; }
    if (!code) { setErr('Kod grupy to 5 cyfr — dostajesz go od prowadzącej.'); return; }
    setStep(2);
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setExists(false);
    if (pass.length < 8) { setErr('Hasło musi mieć co najmniej 8 znaków.'); return; }
    if (pass !== pass2) { setErr('Hasła się różnią — wpisz dwa razy to samo.'); return; }
    setBusy(true);
    kodDoWyslania = code;                    // sprawdzi baza po wpisaniu imienia (RPC dolacz_kodem)
    const r = await api.signUp(phoneEmail(norm!), pass, true);
    setBusy(false);
    if (r) {
      kodDoWyslania = null;
      setErr(r);
      if (/już istnieje/.test(r)) setExists(true);
    }
  };

  if (step === 1) return (
    <form onSubmit={next} className="mt-5 flex flex-col gap-3" aria-labelledby="pierwsze">
      <h2 id="pierwsze" className="text-xl font-bold">Pierwsze logowanie</h2>
      <p className="text-base text-fg2">Wpisz swój numer telefonu i kod grupy od prowadzącej. Kod działa tylko przez kilka dni.</p>
      <label className={label} htmlFor="first-tel">Numer telefonu</label>
      <input id="first-tel" name="username" type="tel" inputMode="tel" required autoComplete="username"
        value={tel} onChange={e => setTel(e.target.value)} className={input} placeholder="numer telefonu (9 cyfr)" />
      <label className={label} htmlFor="first-code">Kod grupy (5 cyfr)</label>
      <input id="first-code" name="kod-grupy" type="text" inputMode="numeric" required autoComplete="off" maxLength={7} pattern="[0-9 ]*"
        value={kod} onChange={e => setKod(e.target.value)} className={`${input} tracking-[0.3em]`} />
      <button type="submit" className={btnPrimary}>Dalej</button>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wróć do logowania</button>
    </form>
  );

  return (
    <form onSubmit={create} className="mt-5 flex flex-col gap-3" aria-labelledby="haslo">
      <h2 id="haslo" className="text-xl font-bold">Ustal swoje hasło</h2>
      {/* menedżer haseł zapisze hasło pod numerem telefonu */}
      <input type="text" name="username" autoComplete="username" value={norm!.slice(2)} readOnly hidden />
      <p className="text-base text-fg2">Numer: <strong>{norm!.slice(2).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}</strong>. Tym numerem i hasłem będziesz się logować.</p>
      <label className={label} htmlFor="first-pass">Hasło (co najmniej 8 znaków)</label>
      <input id="first-pass" name="new-password" type="password" required minLength={8} autoComplete="new-password"
        value={pass} onChange={e => setPass(e.target.value)} className={input} />
      <label className={label} htmlFor="first-pass2">Powtórz hasło</label>
      <input id="first-pass2" name="new-password-2" type="password" required minLength={8} autoComplete="new-password"
        value={pass2} onChange={e => setPass2(e.target.value)} className={input} />
      <button type="submit" className={btnPrimary} disabled={busy || pass.length < 8 || !pass2}>
        <Phone className="w-5 h-5" />{busy ? 'Chwila…' : 'Załóż konto'}
      </button>
      <p className="text-sm text-mut">{PASSWORD_HINT}</p>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      {exists && <button type="button" className={btnGhost} onClick={() => onExists(norm!.slice(2))}><LogIn className="w-5 h-5" />Zaloguj się tym numerem</button>}
      <button type="button" className={linkBtn} onClick={() => { setStep(1); setErr(''); }}><ArrowLeft className="inline w-4 h-4 mr-1" />Wstecz</button>
    </form>
  );
}

function EmailSignup({ api, onBack }: { api: EntryApi; onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    const r = await api.signUp(email.trim(), pass, false);
    setBusy(false);
    if (r) setErr(r);
  };
  return (
    <form onSubmit={submit} className="mt-5 flex flex-col gap-3" aria-labelledby="konto-email">
      <h2 id="konto-email" className="text-xl font-bold">Załóż konto e-mailem</h2>
      <label className={label} htmlFor="signup-email">Adres e-mail</label>
      <input id="signup-email" name="username" type="email" required autoComplete="username" inputMode="email" value={email} onChange={e => setEmail(e.target.value)}
        className={input} placeholder="imie@przyklad.pl" />
      <label className={label} htmlFor="signup-pass">Hasło (co najmniej 8 znaków)</label>
      <input id="signup-pass" name="new-password" type="password" required minLength={8} autoComplete="new-password" value={pass} onChange={e => setPass(e.target.value)} className={input} />
      <button type="submit" className={btnPrimary} disabled={busy || !email.includes('@') || pass.length < 8}><Mail className="w-5 h-5" />{busy ? 'Chwila…' : 'Załóż konto'}</button>
      <p className="text-sm text-mut">Po założeniu konta prowadząca musi Cię wpuścić. Przypomnienie hasła mailem nie działa — zapamiętaj je.</p>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wróć do logowania</button>
    </form>
  );
}

function LinkForm({ api, onBack }: { api: EntryApi; onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const r = await api.sendLink(email.trim());
    if (r) setErr(r); else setSent(true);
  };
  if (sent) return (
    <div className="mt-5 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4">
      <p className="text-base font-semibold text-ok">Wysłaliśmy link na {email.trim()}</p>
      <p className="mt-1 text-sm text-fg2">Otwórz pocztę na tym urządzeniu i stuknij link.</p>
      <button className={`${btnGhost} mt-3`} onClick={onBack}>Wróć</button>
    </div>
  );
  return (
    <form onSubmit={submit} className="mt-5 flex flex-col gap-3" aria-labelledby="link-h">
      <h2 id="link-h" className="text-xl font-bold">Link na e-mail</h2>
      <label className={label} htmlFor="link-email">Adres e-mail</label>
      <input id="link-email" type="email" required autoComplete="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} className={input} />
      <button type="submit" className={btnPrimary} disabled={!email.includes('@')}><Mail className="w-5 h-5" />Wyślij link</button>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wróć do logowania</button>
    </form>
  );
}

/** Na ekranie czekania: konto telefoniczne może wpisać kod grupy (np. po przeładowaniu strony albo pomyłce). */
function CodeForm({ onSubmit }: { onSubmit: (code: string) => Promise<void> }) {
  const [kod, setKod] = useState('');
  const [busy, setBusy] = useState(false);
  const code = normalizeGroupCode(kod);
  return (
    <form className="mt-4 flex flex-col gap-2" onSubmit={async e => { e.preventDefault(); if (!code) return; setBusy(true); await onSubmit(code); setBusy(false); setKod(''); }}>
      <label className={label} htmlFor="wait-code">Masz kod grupy od prowadzącej? Wpisz go (5 cyfr)</label>
      <div className="flex gap-2">
        <input id="wait-code" name="kod-grupy" type="text" inputMode="numeric" autoComplete="off" maxLength={7} value={kod} onChange={e => setKod(e.target.value)}
          className={`${input} min-w-0 flex-1 tracking-[0.3em]`} />
        <button type="submit" className="tap shrink-0 rounded-xl px-4 text-base font-semibold border bg-sky-500/20 border-sky-400/30 text-acc cursor-pointer disabled:opacity-40" disabled={busy || !code}>
          {busy ? '…' : 'Wejdź'}
        </button>
      </div>
    </form>
  );
}

function WaitingScreen({ name, status, onSignOut, codeMsg, onCode }: {
  name: string; status: MemberRow['status']; onSignOut: () => void; codeMsg?: string; onCode?: (code: string) => Promise<void>;
}) {
  const refused = status === 'blocked' || status === 'removed';
  return (
    <Screen>
      <div className={card}>
        {refused ? <ShieldX className="w-10 h-10 text-warn" /> : <Clock className="w-10 h-10 text-acc" />}
        <h1 className="mt-3 text-2xl font-extrabold">{refused ? 'Brak dostępu do grupy' : `Dzień dobry, ${name}`}</h1>
        {codeMsg && !refused && <p role="alert" className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-base text-fg2">{codeMsg}</p>}
        <p className="mt-2 text-base text-fg2">
          {refused
            ? 'Prowadząca nie wpuściła tego konta do grupy albo je wyłączyła. Jeśli to pomyłka, skontaktuj się z prowadzącą.'
            : 'Czekasz na akceptację prowadzącej. Gdy Cię wpuści, ta strona sama się otworzy — nie musisz nic klikać.'}
        </p>
        {!refused && onCode && <CodeForm onSubmit={onCode} />}
        <div className="mt-4"><CrisisBox /></div>
        <button className={`${btnGhost} mt-5`} onClick={onSignOut}><LogOut className="w-5 h-5" />Wyloguj</button>
      </div>
    </Screen>
  );
}

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (DATA_MODE === 'demo') {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('podglad') === 'wejscie') return <DemoEntry>{children}</DemoEntry>;
    return <Ctx.Provider value={DEMO_AUTH}>{children}</Ctx.Provider>;
  }
  return <SupabaseGate>{children}</SupabaseGate>;
};

const SupabaseGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sb = supabase!;
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [member, setMember] = useState<MemberRow | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [acceptedAt, setAcceptedAt] = useState<string | undefined>();
  const [err, setErr] = useState('');
  const [codeMsg, setCodeMsg] = useState<string | undefined>();
  const [api] = useState(supabaseEntryApi);

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [sb]);

  const uid = session?.user.id ?? '';
  const isPhone = !!phoneFromEmail(session?.user.email);
  const loadMe = useCallback(async () => {
    if (!uid) return;
    supabaseSource?.setUser(uid);
    let m, c, a;
    try {
      [m, c, a] = await Promise.all([
        sb.from('members').select('*').eq('id', uid).maybeSingle(),
        sb.from('consents').select('accepted_at').eq('member_id', uid).eq('rules_version', RULES_VERSION).maybeSingle(),
        sb.rpc('is_admin'),
      ]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e)); // brak sieci / blokada — komunikat zamiast wiecznego „Wczytywanie…”
      return;
    }
    if (m.error) { setErr(m.error.message); return; }
    setMember((m.data as MemberRow) ?? null);
    setAcceptedAt((c.data as { accepted_at: string } | null)?.accepted_at);
    setIsAdmin(a.data === true);
  }, [sb, uid]);

  useEffect(() => { void loadMe(); }, [loadMe]);

  // „Czekasz na akceptację”: strona sama sprawdza co 15 s i przy powrocie do aplikacji
  const waiting = !!member && member.status === 'pending' && !isAdmin;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(loadMe, 15_000);
    const vis = () => { if (document.visibilityState === 'visible') void loadMe(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [waiting, loadMe]);

  /** Kod grupy sprawdza WYŁĄCZNIE baza (RPC dolacz_kodem, migracja 0017). */
  const submitCode = useCallback(async (code: string) => {
    const r = await sb.rpc('dolacz_kodem', { p_kod: code });
    setCodeMsg(r.error ? 'Nie udało się połączyć — spróbuj za chwilę.' : joinMessage(r.data as JoinResult) ?? undefined);
    await loadMe();
  }, [sb, loadMe]);

  const accept = useCallback(async (firstName: string, contactEmail?: string) => {
    const name = firstName.trim();
    if (!member) {
      const row: { id: string; name: string; kontakt_email?: string } = { id: uid, name };
      if (contactEmail?.trim()) row.kontakt_email = contactEmail.trim().toLowerCase();
      const up = await sb.from('members').insert(row);
      if (up.error) throw new Error(up.error.message);
    } else if (name !== member.name) {
      // zmiana imienia = prośba do admina (baza zapisuje ją w pending_name; grupa widzi stare imię do zatwierdzenia)
      const up = await sb.from('members').update({ name }).eq('id', uid);
      if (up.error) throw new Error(up.error.message);
      alert(`Zmiana imienia na „${name}” czeka na zatwierdzenie prowadzącej. Do tego czasu grupa widzi „${member.name}”.`);
    }
    const c = await sb.from('consents').upsert({ member_id: uid, rules_version: RULES_VERSION }, { onConflict: 'member_id,rules_version', ignoreDuplicates: true });
    if (c.error) throw new Error(c.error.message);
    const kod = kodDoWyslania;
    kodDoWyslania = null;
    if (kod && isPhone && (!member || member.status === 'pending')) await submitCode(kod);
    else await loadMe();
  }, [sb, uid, member, loadMe, isPhone, submitCode]);

  const saveMember = useCallback(async (patch: Partial<MemberRow>) => {
    const { id: _i, status: _s, role: _r, ...safe } = patch;
    const r = await sb.from('members').update(safe).eq('id', uid);
    if (r.error) throw new Error(r.error.message);
    await loadMe();
  }, [sb, uid, loadMe]);

  const signOut = useCallback(async () => {
    kodDoWyslania = null;
    await sb.auth.signOut();
    setMember(undefined); setAcceptedAt(undefined); setIsAdmin(false); setCodeMsg(undefined);
  }, [sb]);

  if (session === undefined) return <Screen><p className="text-base text-mut">Wczytywanie…</p></Screen>;
  if (!session) return <LoginScreen api={api} />;
  if (err) return <Screen><div className={card}><p className="text-base text-warn">Błąd połączenia z grupą: {err}</p><button className={`${btnGhost} mt-4`} onClick={() => { setErr(''); void loadMe(); }}>Spróbuj ponownie</button></div></Screen>;
  if (member === undefined) return <Screen><p className="text-base text-mut">Wczytywanie…</p></Screen>;

  const googleName = String(session.user.user_metadata?.given_name ?? session.user.user_metadata?.full_name ?? '').split(' ')[0];
  if (!member || !acceptedAt) {
    return (
      <Screen>
        <Onboarding initialName={member?.name ?? googleName} askContactEmail={isPhone && !member}
          onDone={(n, ce) => { accept(n, ce).catch(e => setErr(String(e.message ?? e))); }} />
      </Screen>
    );
  }
  if (member.status !== 'approved' && !isAdmin) {
    return <WaitingScreen name={member.name} status={member.status} onSignOut={signOut} codeMsg={codeMsg} onCode={isPhone ? submitCode : undefined} />;
  }

  const value: AuthState = { mode: 'supabase', uid, email: session.user.email ?? '', isAdmin, member, acceptedAt, saveMember, accept, signOut };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

/* ---------- PODGLĄD (demo, `?podglad=wejscie`): ten sam ekran wejścia bez bazy ---------- */
// Kod 12345 i dowolny numer są ZMYŚLONE i pokazane na ekranie — prawdziwego kodu nie ma w kodzie strony (podgląd jest publiczny).
const DEMO_KOD = '12345';

const DemoEntry: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // „w aplikacji” pamiętane w karcie: pierwsze wejście do aplikacji instaluje Service Worker, a ten przeładowuje stronę
  // (UpdateGuard) — bez tego podgląd wracałby do logowania. Kod NIE jest zapisywany.
  const [stage, setStageRaw] = useState<'login' | 'onboarding' | 'waiting' | 'in'>(() => {
    try { return sessionStorage.getItem('terapia_podglad_wejscie') === 'in' ? 'in' : 'login'; } catch { return 'login'; }
  });
  const setStage = (s: 'login' | 'onboarding' | 'waiting' | 'in') => {
    try { if (s === 'in') sessionStorage.setItem('terapia_podglad_wejscie', 'in'); else sessionStorage.removeItem('terapia_podglad_wejscie'); } catch { /* ignoruj */ }
    setStageRaw(s);
  };
  const [name, setName] = useState('');
  const [left, setLeft] = useState(5);
  const [codeMsg, setCodeMsg] = useState<string | undefined>();
  const tryCode = async (code: string) => {
    if (code === DEMO_KOD) { setStage('in'); return; }
    setStage('waiting');
    if (left <= 0) { setCodeMsg(joinMessage({ wynik: 'zablokowane' }) ?? undefined); return; }   // jak baza: 5 błędów, potem koniec
    setLeft(left - 1);
    setCodeMsg(joinMessage({ wynik: 'nie_pasuje', pozostalo: left - 1 }) ?? undefined);
  };
  const api: EntryApi = {
    googleEnabled: true,
    signIn: async () => { setStage('in'); return null; },
    signUp: async (_e, _p, phone) => { if (!phone) return 'Podgląd: konto e-mailem nie działa — wybierz „Pierwsze logowanie”.'; setStage('onboarding'); return null; },
    sendLink: async () => 'Podgląd: linki nie są wysyłane.',
    google: async () => 'Podgląd: logowanie Google działa tylko w wersji grupy.',
  };
  if (stage === 'in') return <Ctx.Provider value={DEMO_AUTH}>{children}</Ctx.Provider>;
  if (stage === 'onboarding') return (
    <Screen>
      <Onboarding initialName="" askContactEmail onDone={n => { setName(n); const k = kodDoWyslania; kodDoWyslania = null; void tryCode(k ?? ''); }} />
    </Screen>
  );
  if (stage === 'waiting') return <WaitingScreen name={name} status="pending" codeMsg={codeMsg} onCode={tryCode} onSignOut={() => { setStage('login'); setCodeMsg(undefined); }} />;
  return (
    <LoginScreen api={api} banner={
      <p className="mt-3 rounded-2xl border border-sky-400/30 bg-sky-500/10 p-3 text-sm text-fg2" data-testid="podglad">
        <strong>Podgląd:</strong> kod {DEMO_KOD}, dowolny numer (9 cyfr), hasło min. 8 znaków. Nic nie jest zapisywane.
      </p>
    } />
  );
};
