// PATH: src/components/AuthGate.tsx | REQ-ID: TERAPIA-AUTH-01
// FAZA 2: wejście do grupy. Kolejność: logowanie → imię + zgoda na zasady (wersjonowana) → „czekasz na akceptację”
// (admin wpuszcza; konto telefoniczne z numerem z listy + dobry kod grupy wchodzi samo — D044, migracja 0017) → aplikacja.
// Ekran logowania (prowadzący 03.12 22:22): 1) Google, 2) e-mail (albo telefon) + hasło, 3) „Załóż konto” → wybór:
// rejestracja e-mailem (czeka na wpuszczenie) albo „Dla orłów” — numer telefonu + PIN podany na grupie (D044).
// Link logowania na e-mail usunięty z ekranu (prowadzący: „co to jest”).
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
  classifyLogin, joinMessage, normalizeGroupCode, normalizePhonePL, phoneEmail, phoneFromEmail, type JoinResult,
} from '../services/phone';
import { IMIE_RE, Onboarding } from './Onboarding';
import { APP_VERSION } from '../services/appUpdate';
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

const HINT_STARE_KONTO = 'Jeśli logowałeś(-aś) się wcześniej przez Google albo e-mail — użyj tego samego sposobu (Google / e-mail).';
const PASSWORD_HINT = 'Telefon zaproponuje zapamiętanie hasła — potem logujesz się odciskiem palca.';

// Ekrany wejścia (logowanie, czekanie) na tej samej tapecie co aplikacja — motyw wybrany w Ustawieniach.
const Screen: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const wall = useWallpaper();
  const dark = useIsDark();
  return (
    <div className="min-h-[100dvh] bg-bg relative overflow-x-clip text-fg">
      <Wallpaper settings={wall.settings} dark={dark} />
      <div className="relative z-10 min-h-[100dvh] flex items-center justify-center px-4 py-8">{children}</div>
      <p className="absolute bottom-2 inset-x-0 z-10 text-center text-[11px] text-fg2">wersja {APP_VERSION}</p>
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
  /invalid login credentials/i.test(m) ? 'Nie ma takiego konta albo złe hasło.' + (phone ? ' Nie masz jeszcze konta? „Załóż konto” → „Dla orłów”.' : '')
    : /already registered|already exists/i.test(m) ? (phone ? 'To konto już jest — zaloguj się swoim hasłem. Jeśli logowałeś(-aś) się wcześniej przez Google albo e-mail — użyj tego samego sposobu (Google / e-mail).' : 'To konto już istnieje — zaloguj się hasłem.')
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

type View = 'login' | 'signup' | 'first' | 'email-signup';

function LoginScreen({ api, banner }: { api: EntryApi; banner?: React.ReactNode }) {
  const [view, setView] = useState<View>('login');
  const [loginId, setLoginId] = useState('');
  const [first, setFirst] = useState<{ tel: string; kod: string } | null>(null);   // z głównego formularza: numer + kod
  const go = (v: View) => setView(v);
  return (
    <Screen>
      <div className={card}>
        <h1 className="text-2xl font-extrabold">Wejście do grupy</h1>
        {banner}
        {/* ADW-6: formularz logowania NIE znika po „numer + kod” (tylko się chowa, pole hasła wyczyszczone) — menedżer haseł
            proponuje zapis, gdy wysłany formularz znika; zapisze dopiero prawdziwe hasło z kroku „Ustal swoje hasło” (new-password) */}
        {view === 'login' && api.googleEnabled && <div className="mt-5"><GoogleButton api={api} /></div>}
        <div hidden={view !== 'login'}>
          <LoginForm api={api} loginId={loginId} setLoginId={setLoginId} onFirst={f => { setFirst(f ?? null); go('first'); }} onSignup={() => go('signup')} />
        </div>
        {view === 'first' && <FirstLogin key={first ? 'z-formularza' : 'osobno'} api={api} initial={first}
          onBack={() => { const z = first; setFirst(null); go(z ? 'login' : 'signup'); }} onExists={id => { setLoginId(id); setFirst(null); go('login'); }} />}
        {view === 'email-signup' && <EmailSignup api={api} onBack={() => go('signup')} />}
        {view === 'signup' && (
          <section aria-labelledby="zaloz" className="mt-5 flex flex-col gap-3">
            <h2 id="zaloz" className="text-xl font-bold">Załóż konto</h2>
            <button type="button" className={btnGhost} onClick={() => go('email-signup')}>
              <Mail className="w-5 h-5 shrink-0" /><span className="text-left">Rejestracja e-mailem<br /><small className="font-normal text-mut">prowadząca musi Cię wpuścić</small></span>
            </button>
            <button type="button" className={btnGhost} onClick={() => { setFirst(null); go('first'); }}>
              <KeyRound className="w-5 h-5 shrink-0" /><span className="text-left">Dla orłów<br /><small className="font-normal text-mut">numer telefonu + PIN podany na grupie</small></span>
            </button>
            <button type="button" className={linkBtn} onClick={() => go('login')}><ArrowLeft className="inline w-4 h-4 mr-1" />Wróć do logowania</button>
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

function LoginForm({ api, loginId, setLoginId, onFirst, onSignup }: {
  api: EntryApi; loginId: string; setLoginId: (v: string) => void; onFirst: (f?: { tel: string; kod: string }) => void; onSignup: () => void;
}) {
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const intent = classifyLogin(loginId, pass);
    if (intent.kind === 'error') { setErr(intent.error); return; }
    // numer + 5 cyfr = pierwsze logowanie: dalej ustawienie WŁASNEGO hasła; kod idzie tylko do dolacz_kodem
    if (intent.kind === 'first') {
      // adwersarz 03.12 (pkt 7): PIN NIE w polu hasła — menedżer haseł mógłby zapisać „numer + PIN”; PIN tylko w „Dla orłów”
      const pole = (e.currentTarget as HTMLFormElement).elements.namedItem('password');
      if (pole instanceof HTMLInputElement) pole.value = '';
      setPass(''); setErr('To wygląda na PIN z grupy — wpisz go w „Załóż konto” → „Dla orłów”. Tutaj podaj swoje hasło.'); return; }
    setBusy(true);
    const r = await api.signIn(intent.email, pass);
    setBusy(false);
    if (r) setErr(r);
  };
  return (
    <>
      <form onSubmit={submit} className="mt-5 flex flex-col gap-3" aria-labelledby="zaloguj">
        <h2 id="zaloguj" className="text-xl font-bold">Zaloguj się</h2>
        <label className={label} htmlFor="login-id">E-mail (albo telefon)</label>
        <input id="login-id" name="username" type="text" required autoComplete="username" autoCapitalize="none" spellCheck={false}
          value={loginId} onChange={e => setLoginId(e.target.value)} className={input} placeholder="e-mail albo telefon (9 cyfr)" />
        <label className={label} htmlFor="login-pass">Hasło</label>
        <input id="login-pass" name="password" type="password" required autoComplete="current-password"
          value={pass} onChange={e => setPass(e.target.value)} className={input} />
        <button type="submit" className={btnPrimary} disabled={busy || !loginId.trim() || !pass}>
          <LogIn className="w-5 h-5" />{busy ? 'Chwila…' : 'Zaloguj'}
        </button>
        <p className="text-sm text-mut">{PASSWORD_HINT}</p>
        {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      </form>
      <button type="button" className={`${btnGhost} mt-4`} onClick={() => onSignup()}>
        <KeyRound className="w-5 h-5 shrink-0" />Załóż konto
      </button>
    </>
  );
}

/** Pierwsze logowanie: (1) numer + kod grupy → (2) własne hasło → konto; potem imię, opcjonalny e-mail i zasady (Onboarding). */
function FirstLogin({ api, initial, onBack, onExists }: {
  api: EntryApi; initial: { tel: string; kod: string } | null; onBack: () => void; onExists: (loginId: string) => void;
}) {
  const [step, setStep] = useState<1 | 2>(initial ? 2 : 1);
  const [tel, setTel] = useState(initial?.tel ?? '');
  const [kod, setKod] = useState(initial?.kod ?? '');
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
    if (!code) { setErr('PIN to 5 cyfr — podany na grupie.'); return; }
    setStep(2);
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setExists(false);
    if (pass.length < 8) { setErr('Hasło musi mieć co najmniej 8 znaków.'); return; }
    if (pass !== pass2) { setErr('Hasła się różnią — wpisz dwa razy to samo.'); return; }
    setBusy(true);
    kodDoWyslania = code;                    // sprawdzi baza po wpisaniu imienia (RPC dolacz_kodem)
    const r = await api.signUp(phoneEmail(norm!), pass, true);   // hasło = WŁASNE z tego kroku, nigdy kod
    setBusy(false);
    if (r) {
      kodDoWyslania = null;
      setErr(r);
      if (/już jest/.test(r)) setExists(true);
    }
  };

  if (step === 1) return (
    <form onSubmit={next} className="mt-5 flex flex-col gap-3" aria-labelledby="pierwsze">
      <h2 id="pierwsze" className="text-xl font-bold">Dla orłów — numer i PIN</h2>
      <p className="text-base text-fg2">Wpisz swój numer telefonu i PIN podany na grupie. PIN działa tylko przez kilka dni.</p>
      <label className={label} htmlFor="first-tel">Numer telefonu</label>
      <input id="first-tel" name="username" type="tel" inputMode="tel" required autoComplete="username"
        value={tel} onChange={e => setTel(e.target.value)} className={input} placeholder="numer telefonu (9 cyfr)" />
      <label className={label} htmlFor="first-code">PIN z grupy (5 cyfr)</label>
      <input id="first-code" name="kod-grupy" type="text" inputMode="numeric" required autoComplete="one-time-code" maxLength={7} pattern="[0-9 ]*"
        value={kod} onChange={e => setKod(e.target.value)} className={`${input} tracking-[0.3em]`} />
      <button type="submit" className={btnPrimary}>Dalej</button>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wstecz</button>
    </form>
  );

  return (
    <form onSubmit={create} className="mt-5 flex flex-col gap-3" aria-labelledby="haslo">
      <h2 id="haslo" className="text-xl font-bold">Ustal swoje hasło</h2>
      {/* menedżer haseł zapisze hasło pod numerem telefonu */}
      <input type="text" name="username" autoComplete="username" value={norm!.slice(2)} readOnly hidden />
      <p className="text-base text-fg2">Numer: <strong>{norm!.slice(2).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')}</strong>. Tym numerem i hasłem będziesz się logować. PIN z grupy sprawdzimy za chwilę — to nie jest Twoje hasło.</p>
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
      <h2 id="konto-email" className="text-xl font-bold">Rejestracja e-mailem</h2>
      <label className={label} htmlFor="signup-email">Adres e-mail</label>
      <input id="signup-email" name="username" type="email" required autoComplete="username" inputMode="email" value={email} onChange={e => setEmail(e.target.value)}
        className={input} placeholder="imie@przyklad.pl" />
      <label className={label} htmlFor="signup-pass">Hasło (co najmniej 8 znaków)</label>
      <input id="signup-pass" name="new-password" type="password" required minLength={8} autoComplete="new-password" value={pass} onChange={e => setPass(e.target.value)} className={input} />
      <button type="submit" className={btnPrimary} disabled={busy || !email.includes('@') || pass.length < 8}><Mail className="w-5 h-5" />{busy ? 'Chwila…' : 'Załóż konto'}</button>
      <p className="text-sm text-mut">Po założeniu konta prowadząca musi Cię wpuścić. Przypomnienie hasła mailem nie działa — zapamiętaj je.</p>
      {err && <p role="alert" className="text-sm text-warn">{err}</p>}
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wstecz</button>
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
      <button type="button" className={linkBtn} onClick={onBack}><ArrowLeft className="inline w-4 h-4 mr-1" />Wstecz</button>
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
        <input id="wait-code" name="kod-grupy" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={kod} onChange={e => setKod(e.target.value)}
          className={`${input} min-w-0 flex-1 tracking-[0.3em]`} />
        <button type="submit" className="tap shrink-0 rounded-xl px-4 text-base font-semibold border bg-sky-500/20 border-sky-400/30 text-acc cursor-pointer disabled:opacity-40" disabled={busy || !code}>
          {busy ? '…' : 'Wejdź'}
        </button>
      </div>
    </form>
  );
}

/** „To imię już jest w grupie” (prowadzący 03.12 22:33: „powinno napisać, że jest już… i niech może zmienić”). */
function NameTakenScreen({ taken, onSubmit, onSignOut }: { taken: string; onSubmit: (name: string) => Promise<void>; onSignOut: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const same = name.trim().toLocaleLowerCase('pl') === taken.trim().toLocaleLowerCase('pl');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || same) { setErr('Wpisz inne imię niż to, które już jest w grupie.'); return; }
    if (!IMIE_RE.test(name.trim())) { setErr('Imię: tylko litery, spacja, kropka, apostrof lub myślnik.'); return; }
    setErr(''); setBusy(true);
    try { await onSubmit(name); } catch (x) { setErr(String((x as Error).message ?? x)); }
    setBusy(false);
  };
  return (
    <Screen>
      <form onSubmit={submit} className={card} aria-labelledby="imie-zajete">
        <h1 id="imie-zajete" className="text-2xl font-extrabold">To imię już jest w grupie</h1>
        <p className="mt-2 text-base text-fg2">W grupie jest już ktoś o imieniu <strong>„{taken}”</strong>. Wpisz inne — na przykład z pierwszą literą nazwiska („{taken} K.”) albo zdrobnienie. Numer i PIN są dobre, po zmianie wejdziesz od razu.</p>
        <label className={`${label} mt-4 block`} htmlFor="nowe-imie">Imię widoczne dla grupy</label>
        <input id="nowe-imie" type="text" required maxLength={40} autoComplete="given-name" value={name} onChange={e => setName(e.target.value)} className={`${input} mt-1`} />
        <button type="submit" className={`${btnPrimary} mt-4 w-full`} disabled={busy || !name.trim()}>{busy ? 'Chwila…' : 'Zmień imię i wejdź'}</button>
        {err && <p role="alert" className="mt-3 text-sm text-warn">{err}</p>}
        <button type="button" className={`${btnGhost} mt-5`} onClick={onSignOut}><LogOut className="w-5 h-5" />Wyloguj</button>
      </form>
    </Screen>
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
  const [numerZajety, setNumerZajety] = useState(false);
  // imię zajęte przy wejściu numerem + PIN (dolacz_kodem → imie_zajete): PIN czeka w pamięci strony, osoba wpisuje inne imię
  const [imieZajete, setImieZajete] = useState<{ kod: string } | null>(null);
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
    if (!r.error && (r.data as JoinResult)?.wynik === 'imie_zajete') { setImieZajete({ kod: code }); setCodeMsg(undefined); await loadMe(); return; }
    setImieZajete(null);
    setCodeMsg(r.error ? 'Nie udało się połączyć — spróbuj za chwilę.' : joinMessage(r.data as JoinResult) ?? undefined);
    await loadMe();
  }, [sb, loadMe]);

  const accept = useCallback(async (firstName: string, contactEmail?: string) => {
    const name = firstName.trim();
    if (!member) {
      const row: { id: string; name: string; kontakt_email?: string } = { id: uid, name };
      if (contactEmail?.trim()) row.kontakt_email = contactEmail.trim().toLowerCase();
      const up = await sb.from('members').insert(row);
      // numer przypięty przez admina do istniejącej osoby (konto sprzed 0017: Google / e-mail) — nie zakładamy drugiego członkostwa
      if (up.error && /members_telefon_unique/.test(up.error.message)) { setNumerZajety(true); return; }
      if (up.error) throw new Error(up.error.message);
    } else if (name !== member.name) {
      // zmiana imienia = prośba do admina (baza zapisuje ją w pending_name; grupa widzi stare imię do zatwierdzenia);
      // osoba niewpuszczona ze ścieżki „Dla orłów” zmienia od razu (0018/0019) — wtedy bez komunikatu o zatwierdzeniu
      const up = await sb.from('members').update({ name }).eq('id', uid);
      if (up.error) throw new Error(up.error.message);
      if (member.status === 'approved') alert(`Zmiana imienia na „${name}” czeka na zatwierdzenie prowadzącej. Do tego czasu grupa widzi „${member.name}”.`);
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

  /** Inne imię po „imię zajęte”: osoba niewpuszczona zmienia imię od razu (migracja 0018), potem ten sam PIN jeszcze raz. */
  const retryName = useCallback(async (newName: string) => {
    if (!imieZajete) return;
    const up = await sb.from('members').update({ name: newName.trim() }).eq('id', uid);
    if (up.error) throw new Error(up.error.message);
    await submitCode(imieZajete.kod);
  }, [sb, uid, imieZajete, submitCode]);

  const signOut = useCallback(async () => {
    kodDoWyslania = null; setImieZajete(null);
    await sb.auth.signOut();
    setMember(undefined); setAcceptedAt(undefined); setIsAdmin(false); setCodeMsg(undefined);
  }, [sb]);

  if (session === undefined) return <Screen><p className="text-base text-mut">Wczytywanie…</p></Screen>;
  if (!session) return <LoginScreen api={api} />;
  if (numerZajety) return (
    <Screen>
      <div className={card}>
        <h1 className="text-2xl font-extrabold">To konto już jest</h1>
        <p className="mt-2 text-base text-fg2">Ten numer jest już przypisany do Twojego konta w grupie. {HINT_STARE_KONTO}</p>
        <button className={`${btnGhost} mt-5`} onClick={() => { setNumerZajety(false); void signOut(); }}><LogOut className="w-5 h-5" />Wyloguj i wróć do logowania</button>
      </div>
    </Screen>
  );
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
  if (imieZajete && member.status === 'pending' && !isAdmin) {
    return <NameTakenScreen taken={member.name} onSubmit={retryName} onSignOut={signOut} />;
  }
  if (member.status !== 'approved' && !isAdmin) {
    return <WaitingScreen name={member.name} status={member.status} onSignOut={signOut} codeMsg={codeMsg} onCode={isPhone ? submitCode : undefined} />;
  }

  const value: AuthState = { mode: 'supabase', uid, email: session.user.email ?? '', isAdmin, member, acceptedAt, saveMember, accept, signOut };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

/* ---------- PODGLĄD (demo, `?podglad=wejscie`): ten sam ekran wejścia bez bazy, symuluje prawdziwe konta ---------- */
// Kod 12345 i dowolny numer są ZMYŚLONE i pokazane na ekranie — prawdziwego kodu nie ma w kodzie strony (podgląd jest publiczny).
// Konta istnieją tylko w pamięci tej karty (przeładowanie = czysto): logowanie hasłem działa wyłącznie dla konta założonego
// tu wcześniej; numer + 12345 → pełna ścieżka (hasło → imię → zasady → wejście); zły kod → komunikat jak z bazy.
const DEMO_KOD = '12345';
type DemoStage = 'onboarding' | 'waiting' | 'in';
interface DemoKonto { pass: string; stage: DemoStage; name: string; left: number }
const demoKonta = new Map<string, DemoKonto>();
// Jedyny ślad w sessionStorage: „wszedł” na 10 s — przeżywa przeładowanie, które robi Service Worker przy PIERWSZYM wejściu
// do aplikacji (UpdateGuard). Odczyt od razu go kasuje; ponowne otwarcie linku zawsze zaczyna od logowania.
const DEMO_IN_KEY = 'terapia_podglad_wejscie';
function demoWszedlPrzedChwila(): boolean {
  try {
    const t = Number(sessionStorage.getItem(DEMO_IN_KEY) ?? 0);
    sessionStorage.removeItem(DEMO_IN_KEY);
    return Date.now() - t < 10_000;
  } catch { return false; }
}

const DemoEntry: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [inApp, setInApp] = useState(demoWszedlPrzedChwila);
  const [who, setWho] = useState<string | null>(null);      // adres zalogowanego konta podglądu
  const [, rerender] = useState(0);
  const [codeMsg, setCodeMsg] = useState<string | undefined>();
  const konto = who ? demoKonta.get(who) : undefined;
  const update = (patch: Partial<DemoKonto>) => { if (who && konto) { demoKonta.set(who, { ...konto, ...patch }); rerender(n => n + 1); } };
  const wejdz = () => {
    try { sessionStorage.setItem(DEMO_IN_KEY, String(Date.now())); } catch { /* ignoruj */ }
    setInApp(true);
  };
  const tryCode = async (code: string) => {          // jak RPC dolacz_kodem: 5 nieudanych prób, potem koniec
    if (!who || !konto) return;
    if (konto.left <= 0) { update({ stage: 'waiting' }); setCodeMsg(joinMessage({ wynik: 'zablokowane' }) ?? undefined); return; }
    if (code === DEMO_KOD) { update({ stage: 'in' }); setCodeMsg(undefined); wejdz(); return; }
    update({ stage: 'waiting', left: konto.left - 1 });
    setCodeMsg(joinMessage({ wynik: 'nie_pasuje', pozostalo: konto.left - 1 }) ?? undefined);
  };
  const api: EntryApi = {
    googleEnabled: true,
    signIn: async (email, pass) => {
      const k = demoKonta.get(email);
      if (!k || k.pass !== pass) return human('Invalid login credentials', !!phoneFromEmail(email));
      setWho(email); setCodeMsg(undefined);
      if (k.stage === 'in') wejdz();
      return null;
    },
    signUp: async (email, pass, phone) => {
      if (!phone) return 'Podgląd: konto e-mailem działa tylko w wersji grupy — wpisz numer i kod.';
      if (demoKonta.has(email)) return human('User already registered', true);
      demoKonta.set(email, { pass, stage: 'onboarding', name: '', left: 5 });
      setWho(email);
      return null;
    },
    sendLink: async () => 'Podgląd: linki nie są wysyłane.',
    google: async () => 'Podgląd: logowanie Google działa tylko w wersji grupy.',
  };
  const signOut = () => { setWho(null); setCodeMsg(undefined); kodDoWyslania = null; };
  if (inApp) return <Ctx.Provider value={DEMO_AUTH}>{children}</Ctx.Provider>;
  if (konto?.stage === 'onboarding') return (
    <Screen>
      <Onboarding initialName="" askContactEmail onDone={n => {
        update({ name: n });
        const k = kodDoWyslania; kodDoWyslania = null;
        if (k) void tryCode(k); else update({ stage: 'waiting' });
      }} />
    </Screen>
  );
  if (konto?.stage === 'waiting') return <WaitingScreen name={konto.name} status="pending" codeMsg={codeMsg} onCode={tryCode} onSignOut={signOut} />;
  return (
    <LoginScreen api={api} banner={
      <div className="mt-3 rounded-2xl border border-sky-400/30 bg-sky-500/10 p-3 text-sm text-fg2" data-testid="podglad">
        <p><strong>Podgląd:</strong> „Załóż konto” → „Dla orłów”: dowolny numer (9 cyfr) i PIN {DEMO_KOD}. Konta żyją tylko w tej karcie,
          nic nie jest zapisywane.</p>
        <button type="button" className="tap mt-1 underline cursor-pointer" onClick={() => { demoKonta.clear(); signOut(); try { sessionStorage.removeItem(DEMO_IN_KEY); } catch { /* */ } rerender(n => n + 1); }}>
          Zacznij od nowa
        </button>
      </div>
    } />
  );
};
