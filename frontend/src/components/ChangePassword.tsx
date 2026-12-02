// PATH: src/components/ChangePassword.tsx | REQ-ID: TERAPIA-AUTH-PASS-01
// Zmiana hasła w Ustawieniach → Profil (Bartek 08.11: konto zakłada admin z hasłem tymczasowym, osoba zmienia je sama).
// Tylko dla kont z hasłem (e-mail albo telefon — D044; konto telefoniczne to też tożsamość 'email') — przy samym Google
// nie ma czego zmieniać. Jeden <form> z ukrytym loginem: menedżer haseł telefonu podmieni zapamiętane hasło pod właściwym loginem.
// Konto telefoniczne ma tu też e-mail kontaktowy (nieobowiązkowy, widzi tylko prowadząca — do pomocy z hasłem).
import React, { useEffect, useState } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import { supabase } from '../services/supabaseClient';
import { phoneFromEmail } from '../services/phone';
import { useAuth } from './AuthGate';
import { validateContactEmail } from './Onboarding';

const input = 'w-full h-11 rounded-xl border border-line bg-surf px-3 text-base text-fg';
const saveBtn = 'tap h-11 px-4 rounded-xl bg-sky-500/20 text-acc border border-sky-400/30 font-semibold cursor-pointer disabled:opacity-50';

export const ChangePassword: React.FC = () => {
  const [hasPassword, setHasPassword] = useState(false);
  const [login, setLogin] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void supabase?.auth.getUser().then(({ data }) => {
      setHasPassword(!!data.user?.identities?.some(i => i.provider === 'email'));
      const e = data.user?.email ?? '';
      setLogin(phoneFromEmail(e)?.slice(2) ?? e);   // telefon: 9 cyfr, jak wpisuje się przy logowaniu
    });
  }, []);
  if (!supabase || !hasPassword) return null;
  const isPhone = /^\d{9}$/.test(login);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (pass.length < 8) return setMsg({ ok: false, text: 'Hasło musi mieć co najmniej 8 znaków.' });
    if (pass !== pass2) return setMsg({ ok: false, text: 'Hasła się różnią — wpisz dwa razy to samo.' });
    setBusy(true);
    const { error } = await supabase!.auth.updateUser({ password: pass });
    setBusy(false);
    if (error) {
      const m = error.message;
      const text = /different from the old/i.test(m) ? 'Nowe hasło musi być inne niż obecne.'
        : /weak|at least|characters/i.test(m) ? 'Hasło jest za słabe — dodaj cyfrę albo wydłuż je.'
        : /reauthenticat|recent/i.test(m) ? 'Ze względów bezpieczeństwa wyloguj się, zaloguj ponownie i od razu zmień hasło.'
        : /network|fetch/i.test(m) ? 'Brak połączenia — spróbuj za chwilę.' : 'Nie udało się zmienić hasła. Spróbuj ponownie.';
      return setMsg({ ok: false, text });
    }
    setPass(''); setPass2('');
    setMsg({ ok: true, text: 'Hasło zmienione. Przy następnym logowaniu użyj nowego (telefon może zaproponować zapamiętanie).' });
  };

  return (
    <>
      <form onSubmit={e => void save(e)} className="mx-4 mt-4 p-3 rounded-xl border border-line bg-surf space-y-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-fg2"><KeyRound className="w-4 h-4" />Zmień hasło</span>
        <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
        <input type="password" name="new-password" autoComplete="new-password" placeholder="Nowe hasło (co najmniej 8 znaków)" aria-label="Nowe hasło"
          value={pass} onChange={e => setPass(e.target.value)} className={input} />
        <input type="password" name="new-password-2" autoComplete="new-password" placeholder="Powtórz nowe hasło" aria-label="Powtórz nowe hasło"
          value={pass2} onChange={e => setPass2(e.target.value)} className={input} />
        <button type="submit" disabled={busy || !pass} className={saveBtn}>{busy ? 'Chwila…' : 'Zapisz nowe hasło'}</button>
        {msg && <p className={`text-sm ${msg.ok ? 'text-ok' : 'text-bad'}`} role="status">{msg.text}</p>}
      </form>
      {isPhone && <ContactEmail />}
    </>
  );
};

/** E-mail kontaktowy konta telefonicznego (kolumna members.kontakt_email, migracja 0017). */
const ContactEmail: React.FC = () => {
  const auth = useAuth();
  const [v, setV] = useState(auth.member?.kontakt_email ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const err = validateContactEmail(v);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (err) return setMsg({ ok: false, text: err });
    setBusy(true); setMsg(null);
    try {
      await auth.saveMember({ kontakt_email: v.trim() ? v.trim().toLowerCase() : null });
      setMsg({ ok: true, text: v.trim() ? 'Zapisane. Prowadząca może pomóc, gdy zapomnisz hasła.' : 'Usunięte. Bez e-maila nie pomożemy, jeśli zapomnisz hasło.' });
    } catch {
      setMsg({ ok: false, text: 'Nie udało się zapisać. Spróbuj ponownie.' });
    }
    setBusy(false);
  };
  return (
    <form onSubmit={e => void save(e)} className="mx-4 mt-3 p-3 rounded-xl border border-line bg-surf space-y-2">
      <label htmlFor="contact-email" className="flex items-center gap-1.5 text-sm font-semibold text-fg2"><Mail className="w-4 h-4" />E-mail do pomocy z hasłem (nieobowiązkowy)</label>
      <input id="contact-email" type="email" inputMode="email" autoComplete="email" maxLength={254} value={v} onChange={e => setV(e.target.value)} className={input} />
      <p className="text-sm text-mut">Widzi go tylko prowadząca. Bez e-maila nie pomożemy, jeśli zapomnisz hasło.</p>
      <button type="submit" disabled={busy || (v.trim() === (auth.member?.kontakt_email ?? ''))} className={saveBtn}>{busy ? 'Chwila…' : 'Zapisz e-mail'}</button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-ok' : 'text-bad'}`} role="status">{msg.text}</p>}
    </form>
  );
};
