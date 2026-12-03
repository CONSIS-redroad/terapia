// PATH: supabase/tests/0017_pglite.mjs | REQ-ID: TERAPIA-DB-17-T
// Test migracji 0017 (D044 — wejście numerem z białej listy + kod grupy) na PGlite (Postgres w procesie Node).
// Uruchom: cd supabase/tests && npm install && node 0017_pglite.mjs   (kod wyjścia 0 = wszystko jak oczekiwano)
// Szkielet schematu z 0001/0005/0012/0014 (role, auth.uid()/jwt(), members + RLS, group_members, ochrona właściciela),
// potem PRAWDZIWE pliki 0010 i 0017. Na końcu MUTACJE kontrolne: zepsuta migracja musi dać FAIL konkretnego testu.
// Numery i kod są zmyślone: numery 48 10x xxx xxx (kierunkowego 10 nie ma w polskim planie numeracji), kod 12345.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// CRLF → LF: przy core.autocrlf=true wzorce mutacji (z \n) inaczej by nie pasowały (adwersarz F6)
const MIG = f => fs.readFileSync(path.join(HERE, '../migrations', f), 'utf8').replace(/\r\n/g, '\n');
const sql0010 = MIG('0010_zaproszenie_tylko_google.sql');
const sql0017 = MIG('0017_wejscie_telefon_kod.sql');

const KOD = '12345', ZLY = '54321';
const tel = n => `48100000${String(n).padStart(3, '0')}`;
const mail = n => `tel${tel(n)}@terapia.invalid`;
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWN = U(900), ADM2 = U(901), A = U(902), G = U(903), E = U(904);
// konta telefoniczne: T1 (lista), T1B (drugie konto na ten sam numer), T2 (lista, limit numeru), T3 (spoza listy),
// T5 (lista, imię zajęte, potem blokada), L1..L4 (lista, bez prób), T1N (nowe konto po zwolnieniu numeru),
// N0..N19 (spoza listy, próg globalny). Scenariusze adwersarza S1–S4 (02.12) — oznaczone S1…S4; zmiana e-maila konta
// (GoTrue updateUser przy autoconfirm) modelowana jako UPDATE auth.users.
const T1 = U(1), T1B = U(11), T2 = U(2), T3 = U(3), T5 = U(5), T1N = U(12);
const L = [U(21), U(22), U(23), U(24)];

const BASE = `
create role anon; create role authenticated; create role service_role;
-- Jak w Supabase: nowe obiekty w public dostają DOMYŚLNIE wszystkie prawa dla anon/authenticated —
-- migracja musi je jawnie odebrać (bez tego test praw przechodziłby „za darmo”).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create schema extensions; create extension pgcrypto schema extensions;
create schema auth;
create table auth.users(id uuid primary key, email text unique);
create table auth.identities(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, provider text not null);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('email', current_setting('test.email', true),
                            'amr', coalesce(nullif(current_setting('test.amr', true), '')::jsonb, '[]'::jsonb)) $$;
grant usage on schema auth, public, extensions to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;

create type public.membership_status as enum ('pending', 'approved', 'blocked', 'removed');
create type public.member_role as enum ('therapist', 'participant');
create table public.admins (email text primary key, can_wipe boolean not null default false);
create table public.invites (email text primary key, name text not null default '');
create function public.jwt_email() returns text language sql stable set search_path = '' as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '') $$;
create function public.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '' and a.can_wipe) $$;
create table public.members (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  role public.member_role not null default 'participant',
  status public.membership_status not null default 'pending',
  real_name text not null default '', show_real_name boolean not null default false,
  joined_at timestamptz not null default now(), decided_at timestamptz, decided_by text,
  pending_name text);
create unique index members_name_unique_approved on public.members (lower(btrim(name))) where status = 'approved';
create function public.is_member() returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.members m where m.id = auth.uid() and m.status = 'approved') $$;
create function public.members_guard() returns trigger language plpgsql as $$ begin return new; end $$;   -- podmieni 0010
create trigger members_guard before insert or update on public.members for each row execute function public.members_guard();
create function public.members_protect_owner() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(old.id, new.id);
begin
  if auth.uid() is null or public.is_owner() or v_id = auth.uid() then return coalesce(new, old); end if;
  if exists (select 1 from auth.users u join public.admins a on a.email = lower(u.email) where u.id = v_id and a.can_wipe) then
    raise exception 'Konto właściciela grupy zmienia tylko właściciel' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger members_protect_owner before update or delete on public.members for each row execute function public.members_protect_owner();
create function public.group_members()
returns table (id uuid, name text, status public.membership_status, email text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name, m.status, case when public.is_admin() then u.email::text end
  from public.members m join auth.users u on u.id = m.id
  where public.is_admin() or (public.is_member() and m.status = 'approved') or m.id = auth.uid() $$;
alter table public.admins enable row level security;
alter table public.invites enable row level security;
alter table public.members enable row level security;
create policy members_self_read   on public.members for select to authenticated using (id = auth.uid() or public.is_admin());
create policy members_self_insert on public.members for insert to authenticated with check (id = auth.uid());
create policy members_self_update on public.members for update to authenticated using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
create policy members_admin_delete on public.members for delete to authenticated using (public.is_owner());
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on public.admins, public.invites, public.members to authenticated;
revoke execute on all functions in schema public from public, anon;
revoke execute on function public.members_guard(), public.members_protect_owner() from public, anon, authenticated;
grant execute on function public.is_admin(), public.is_owner(), public.is_member(), public.jwt_email(), public.group_members() to authenticated;

insert into public.admins values ('own@x.pl', true), ('adm2@x.pl', false);
insert into auth.users values
  ('${OWN}','own@x.pl'),('${ADM2}','adm2@x.pl'),('${A}','a@x.pl'),('${G}','g@gmail.com'),('${E}','e@x.pl'),
  ('${T1}','${mail(1)}'),('${T1B}',null),('${T2}','${mail(2)}'),('${T3}','${mail(3)}'),('${T5}','${mail(5)}'),
  ('${L[0]}','${mail(21)}'),('${L[1]}','${mail(22)}'),('${L[2]}','${mail(23)}'),('${L[3]}','${mail(24)}');
insert into auth.identities(user_id, provider) values ('${G}','google'),('${E}','email'),('${T1}','email'),('${T2}','email'),('${T3}','email');
insert into public.members(id, name, role, status) values ('${OWN}','Prowadząca','therapist','approved'),('${ADM2}','Pomocnik','therapist','approved'),
  ('${A}','Ala','participant','approved');
`;

/** expect: 'ok' | kod/fragment błędu; check(rows) — dodatkowy warunek. */
function runner(db, results, quiet) {
  return async (label, q, expect, { role, uid = '', email = '', amr = '', check } = {}) => {
    let got, rows;
    try {
      const pre = role ? `select set_config('test.uid','${uid}',false), set_config('test.email','${email}',false), set_config('test.amr','${amr}',false); set role ${role}; ` : '';
      const r = await db.exec(pre + q);
      if (role) await db.exec('reset role');
      rows = r.filter(z => z.fields?.length && !z.fields.some(f => f.name === 'set_config')).pop()?.rows ?? [];
      got = 'ok';
    } catch (e) {
      try { await db.exec('rollback'); } catch { /* brak transakcji */ }
      try { await db.exec('reset role'); } catch { /* */ }
      got = `${e.code} ${e.message}`;
    }
    let pass;
    try { pass = expect === 'ok' ? got === 'ok' && (!check || !!check(rows)) : got !== 'ok' && got.includes(expect); } catch { pass = false; }
    results.set(label, pass);
    if (!quiet) console.log(pass ? 'PASS' : 'FAIL', label, '→', got === 'ok' ? `ok ${JSON.stringify(rows).slice(0, 130)}` : got.slice(0, 140));
    return rows;
  };
}

const J = r => r[0]?.r ?? r[0]?.dolacz_kodem;
const DOL = k => `select public.dolacz_kodem(${k === null ? 'null' : `'${k}'`}) r`;
const as = (uid, email, amr = '') => ({ role: 'authenticated', uid, email, amr });
const OWNER = as(OWN, 'own@x.pl'), ADMIN2 = as(ADM2, 'adm2@x.pl'), ALA = as(A, 'a@x.pl');
const DZIS_PL = `(now() at time zone 'Europe/Warsaw')::date`;

async function suite(sql17, quiet = false) {
  const results = new Map();
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BASE);
  const x = runner(db, results, quiet);
  await x('0010 wgrana', sql0010, 'ok');
  await x('0017 #1', sql17, 'ok');
  await x('0017 #2 idempotencja', sql17, 'ok');

  // ── prawa ──
  await x('funkcje 0017: SECURITY DEFINER + search_path=\'\'', `select proname, prosecdef, proconfig from pg_proc where proname in
      ('dolacz_kodem','zwolnij_numer','kod_grupy_ustaw','kod_grupy_wylacz','kod_grupy_stan','phone_invites_guard','members_guard',
       'members_telefon_blokada','auth_users_telefon_staly')`, 'ok',
    { check: r => r.length === 9 && r.every(z => z.prosecdef && (z.proconfig ?? []).includes('search_path=""')) });
  await x('prawa: anon NIE wykonuje RPC 0017, authenticated TAK', `select
      bool_or(has_function_privilege('anon', f, 'execute')) anon_any, bool_and(has_function_privilege('authenticated', f, 'execute')) auth_all
    from unnest(array['public.dolacz_kodem(text)','public.zwolnij_numer(text)','public.kod_grupy_ustaw(text,date)',
                      'public.kod_grupy_wylacz()','public.kod_grupy_stan()']) f`, 'ok',
    { check: r => r[0].anon_any === false && r[0].auth_all === true });
  // „permission denied”, nie samo 42501 — funkcja bez sesji też rzuca 42501 i maskowałaby brak revoke (mutacja to złapała)
  await x('anon: dolacz_kodem → brak prawa', DOL(KOD), 'permission denied for function', { role: 'anon' });
  await x('anon: kod_grupy_ustaw → brak prawa', `select public.kod_grupy_ustaw('${KOD}', current_date + 6)`, 'permission denied for function', { role: 'anon' });
  await x('prawa tabel: skrót kodu i próby nieczytelne dla authenticated/anon; lista numerów nie dla anon', `select
      has_table_privilege('authenticated','public.kod_grupy','select') ka, has_table_privilege('anon','public.kod_grupy','select') kn,
      has_table_privilege('authenticated','public.kod_grupy_proby','select') pa, has_table_privilege('anon','public.phone_invites','select') ia`, 'ok',
    { check: r => !r[0].ka && !r[0].kn && !r[0].pa && !r[0].ia });
  await x('wywołania z guardów niedostępne z API', `select has_function_privilege('authenticated','public.phone_invites_guard()','execute') g,
      has_function_privilege('authenticated','public.members_telefon_blokada()','execute') b,
      has_function_privilege('authenticated','public.auth_users_telefon_staly()','execute') a`, 'ok',
    { check: r => r[0].g === false && r[0].b === false && r[0].a === false });

  // ── admin: kod i lista ──
  await x('uczestnik nie ustawia kodu', `select public.kod_grupy_ustaw('${KOD}', ${DZIS_PL} + 6)`, '42501', ALA);
  await x('uczestnik nie widzi stanu kodu', `select * from public.kod_grupy_stan()`, '42501', ALA);
  await x('kod: nie 5 cyfr → odrzucony', `select public.kod_grupy_ustaw('1234', ${DZIS_PL} + 6)`, '22023', OWNER);
  await x('kod: data w przeszłości → odrzucony', `select public.kod_grupy_ustaw('${KOD}', ${DZIS_PL} - 1)`, '22023', OWNER);
  await x('admin 2. stopnia ustawia kod', `select public.kod_grupy_ustaw('${KOD}', ${DZIS_PL} + 6)`, 'ok', ADMIN2);
  await x('w bazie skrót bcrypt, nie kod', `select hash from public.kod_grupy`, 'ok',
    { check: r => r[0].hash.startsWith('$2a$') && !r[0].hash.includes(KOD) });
  await x('authenticated: SELECT skrótu kodu → brak prawa', `select hash from public.kod_grupy`, '42501', ALA);
  await x('authenticated: SELECT prób → brak prawa', `select * from public.kod_grupy_proby`, '42501', ALA);
  await x('admin dodaje numery na listę (used_by z formularza ignorowane)', `insert into public.phone_invites(phone, label, used_by) values
      ('${tel(1)}','Ola','${A}'),('${tel(2)}','Ewa',null),('${tel(5)}','Ala bis',null),
      ('${tel(21)}','',null),('${tel(22)}','',null),('${tel(23)}','',null),('${tel(24)}','',null)
      returning phone, used_by, added_by`, 'ok', { ...OWNER, check: r => r.length === 7 && r.every(z => z.used_by === null && z.added_by === 'own@x.pl') });
  await x('zły format numeru na liście → odrzucony', `insert into public.phone_invites(phone) values ('600')`, '23514', OWNER);
  await x('uczestnik: lista numerów pusta (RLS)', `select * from public.phone_invites`, 'ok', { ...ALA, check: r => r.length === 0 });
  await x('uczestnik nie dopisze numeru', `insert into public.phone_invites(phone) values ('${tel(3)}')`, '42501', ALA);

  // ── konto telefoniczne: zawsze pending, statusu nie zmieni sam ──
  const T = n => as(n === 'T1B' ? T1B : U(n), mail(n === 'T1B' ? 1 : n));
  for (const [id, n, nm] of [[T1, 1, 'Ola'], [T2, 2, 'Ewa'], [T3, 3, 'Obcy'], [T5, 5, 'ala'], [L[0], 21, 'L1'], [L[1], 22, 'L2'], [L[2], 23, 'L3'], [L[3], 24, 'L4']])
    await x(`konto ${nm}: wpis próbuje approved → pending`, `insert into public.members(id, name, status, kontakt_email) values ('${id}', '${nm}', 'approved', ${n === 1 ? `'ola@przyklad.pl'` : 'null'}) returning status`, 'ok',
      { ...T(n), check: r => r[0].status === 'pending' });
  await x('numer przypięty z tokenu przy wpisie (members.telefon)', `select telefon from public.members where id = '${T1}'`, 'ok',
    { check: r => r[0].telefon === tel(1) });
  await x('drugie konto na ten sam numer nie założy drugiego członkostwa (unikalny numer)', `insert into public.members(id, name) values ('${T1B}', 'Ola2')`, '23505', T('T1B'));
  await x('drugie konto bez członkostwa + dobry kod → brak_profilu', DOL(KOD), 'ok', { ...T('T1B'), check: r => J(r).wynik === 'brak_profilu' });
  await x('uczestnik nie zmieni sobie numeru', `update public.members set telefon = '${tel(9)}' where id = '${T1}' returning telefon`, 'ok',
    { ...T(1), check: r => r[0].telefon === tel(1) });
  await x('admin też nie zmieni numeru osoby', `update public.members set telefon = '${tel(9)}' where id = '${T1}' returning telefon`, 'ok',
    { ...OWNER, check: r => r[0].telefon === tel(1) });
  await x('adres z przedrostkiem przed „tel…” nie jest numerem', `select public.jwt_telefon() t`, 'ok',
    { ...as(A, 'x' + mail(31)), check: r => r[0].t === null });
  await x('zły e-mail kontaktowy → odrzucony', `update public.members set kontakt_email = 'bez-malpy' where id = '${T2}'`, '23514', T(2));
  await x('sam nie zmieni sobie statusu', `update public.members set status = 'approved' where id = '${T1}'`, '42501', T(1));
  await x('sam nie dopisze sobie decided_by', `update public.members set decided_by = 'kod grupy' where id = '${T1}' returning decided_by`, 'ok',
    { ...T(1), check: r => r[0].decided_by === null });
  await x('znacznik kodu bez zgodnej sesji nie wpuszcza (guard: old.id = auth.uid())', `begin; select set_config('terapia.kod_grupy', '${T3}', true);
      update public.members set status = 'approved' where id = '${T3}'; commit;`, '42501');

  // ── dołączanie ──
  const seqT3 = [], seqT2 = [];
  await x('T3 spoza listy + DOBRY kod → nie_pasuje', DOL(KOD), 'ok', { ...T(3), check: r => { seqT3.push(J(r)); return J(r).wynik === 'nie_pasuje'; } });
  await x('T3 nadal pending', `select status from public.members where id = '${T3}'`, 'ok', { check: r => r[0].status === 'pending' });
  await x('T1 z listy + ZŁY kod → nie_pasuje, zostały 4', DOL(ZLY), 'ok', { ...T(1), check: r => J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 4 });
  await x('licznik po NUMERZE: T3 i T1 po 1 nieudanej', `select phone, trafiony from public.kod_grupy_proby order by id`, 'ok',
    { check: r => r.length === 2 && r[0].phone === tel(3) && r[1].phone === tel(1) && !r[1].trafiony });
  await x('kod po terminie: przestaw na wczoraj', `update public.kod_grupy set wazny_do = ${DZIS_PL} - 1`, 'ok');
  await x('T1 + dobry kod PO TERMINIE → nieaktywny', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'nieaktywny' });
  await x('T1 po terminie nadal pending', `select status from public.members where id = '${T1}'`, 'ok', { check: r => r[0].status === 'pending' });
  await x('kod ważny dziś włącznie', `update public.kod_grupy set wazny_do = ${DZIS_PL}`, 'ok');
  await x('T1 z listy + dobry kod → ok', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'ok' });
  await x('T1 approved, decided_by = kod grupy', `select status, decided_by from public.members where id = '${T1}'`, 'ok',
    { check: r => r[0].status === 'approved' && r[0].decided_by === 'kod grupy' });
  await x('numer T1 oznaczony jako użyty', `select used_by, used_at is not null u from public.phone_invites where phone = '${tel(1)}'`, 'ok',
    { check: r => r[0].used_by === T1 && r[0].u });
  await x('wyścig na poziomie bazy: drugie used_by na to samo konto → unikalność', `begin; select set_config('terapia.telefon_sys','on',true);
      update public.phone_invites set used_by = '${T1}' where phone = '${tel(2)}'; commit;`, '23505');
  await x('admin z formularza nie zmieni used_by', `update public.phone_invites set used_by = null, label = 'Ola K.' where phone = '${tel(1)}' returning used_by, label`, 'ok',
    { ...OWNER, check: r => r[0].used_by === T1 && r[0].label === 'Ola K.' });
  await x('T1 woła ponownie → juz_w_grupie', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'juz_w_grupie' });
  await x('imię zajęte: T5 „ala” vs „Ala” → imie_zajete, pending', DOL(KOD), 'ok', { ...T(5), check: r => J(r).wynik === 'imie_zajete' });
  await x('T5 pending, numer przy T5', `select (select status from public.members where id = '${T5}') s, (select used_by from public.phone_invites where phone = '${tel(5)}') u`, 'ok',
    { check: r => r[0].s === 'pending' && r[0].u === T5 });

  // ── limit na NUMER; numer z listy i spoza listy zachowują się identycznie (F2) ──
  for (let i = 1; i <= 5; i++)
    await x(`T2 (z listy) zły kod #${i}`, DOL(ZLY), 'ok', { ...T(2), check: r => { seqT2.push(J(r)); return J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 5 - i; } });
  await x('T2 po 5 błędach + DOBRY kod → zablokowane', DOL(KOD), 'ok', { ...T(2), check: r => { seqT2.push(J(r)); return J(r).wynik === 'zablokowane'; } });
  await x('T2 pending', `select status from public.members where id = '${T2}'`, 'ok', { check: r => r[0].status === 'pending' });
  for (let i = 2; i <= 5; i++) await x(`T3 (spoza listy) zły #${i}`, DOL(ZLY), 'ok', { ...T(3), check: r => { seqT3.push(J(r)); return J(r).wynik === 'nie_pasuje'; } });
  await x('T3 po 5 + dobry kod → zablokowane', DOL(KOD), 'ok', { ...T(3), check: r => { seqT3.push(J(r)); return J(r).wynik === 'zablokowane'; } });
  await x('S2: odpowiedzi dla numeru z listy i spoza listy identyczne (bez wyroczni listy)', 'select 1', 'ok',
    { check: () => seqT2.length === 6 && JSON.stringify(seqT2) === JSON.stringify(seqT3) });
  await x('S2: stan kodu liczy próby spoza listy tak samo', `select bledne_od_ustawienia b from public.kod_grupy_stan()`, 'ok',
    { ...ADMIN2, check: r => r[0].b === 11 });

  // ── próg globalny: 100 nieudanych od ustawienia (wszystkie numery liczone tak samo) ──
  let doWylaczenia = 0;
  for (let k = 0; k < 20; k++) {
    const id = U(300 + k), em = mail(400 + k);
    await db.exec(`insert into auth.users values ('${id}', '${em}')`);
    await x(`N${k} wpis`, `insert into public.members(id, name) values ('${id}', 'N${k}')`, 'ok', as(id, em));
    for (let i = 0; i < 5; i++) {
      const akt = (await db.query(`select aktywny from public.kod_grupy`)).rows[0].aktywny;
      if (!akt) break;
      doWylaczenia++;
      await x(`N${k} zły #${i + 1}`, DOL(ZLY), 'ok', { ...as(id, em), check: r => J(r).wynik === 'nie_pasuje' });
    }
  }
  await x('kod wyłączony dokładnie przy 100. nieudanej próbie + powód', `select aktywny, wylaczony_powod, (select count(*)::int from public.kod_grupy_proby where not trafiony) n
      from public.kod_grupy`, 'ok', { check: r => r[0].aktywny === false && r[0].n === 100 && doWylaczenia === 89 && /\(100\)/.test(r[0].wylaczony_powod) });
  await x('po wyłączeniu dobry kod → nieaktywny', DOL(KOD), 'ok', { ...T(5), check: r => J(r).wynik === 'nieaktywny' });
  await x('admin widzi stan (bez skrótu)', `select * from public.kod_grupy_stan()`, 'ok',
    { ...ADMIN2, check: r => r[0].aktywny === false && r[0].bledne_od_ustawienia === 100 && r[0].weszlo_kodem === 1 && !('hash' in r[0]) });

  // ── Google / e-mail: kod nie dotyczy ──
  await x('Google bez zaproszenia: wpis → pending, bez numeru', `insert into public.members(id, name) values ('${G}', 'Gosia') returning status, telefon`, 'ok',
    { ...as(G, 'g@gmail.com', '[{"method":"oauth"}]'), check: r => r[0].status === 'pending' && r[0].telefon === null });
  await x('admin włącza nowy kod', `select public.kod_grupy_ustaw('${KOD}', ${DZIS_PL} + 6)`, 'ok', OWNER);
  await x('Google + dobry kod → nie_dotyczy (wpuszcza zaproszenie albo admin)', DOL(KOD), 'ok',
    { ...as(G, 'g@gmail.com', '[{"method":"oauth"}]'), check: r => J(r).wynik === 'nie_dotyczy' });
  await x('e-mail+hasło: wpis → pending', `insert into public.members(id, name) values ('${E}', 'Edek')`, 'ok', as(E, 'e@x.pl'));
  await x('e-mail+hasło + dobry kod → nie_dotyczy', DOL(KOD), 'ok', { ...as(E, 'e@x.pl'), check: r => J(r).wynik === 'nie_dotyczy' });
  await x('nowy kod: licznik numeru od nowa (T2 może znów próbować)', DOL(ZLY), 'ok', { ...T(2), check: r => J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 4 });

  // ── S1/S3: adres konta z numerem stały (model GoTrue updateUser({email}) przy autoconfirm = UPDATE auth.users) ──
  await x('S1: zmiana adresu Z numeru na inny → odrzucona', `update auth.users set email = 'smiec@x.pl' where id = '${T2}'`, 'Adresu konta z numerem');
  await x('S3: Google zmienia adres NA numer z listy → odrzucona', `update auth.users set email = '${mail(6)}' where id = '${G}'`, 'Adresu konta z numerem');
  await x('zwykła zmiana adresu e-mail (bez numeru) działa', `update auth.users set email = 'e2@x.pl' where id = '${E}'`, 'ok');

  // ── S4/F3: blokada konta = blokada numeru ──
  await x('S4: T5 (numer z listy) zablokowany przez admina', `update public.members set status = 'blocked' where id = '${T5}'`, 'ok', ADMIN2);
  await x('S4: numer T5 oznaczony na liście jako zablokowany', `select zablokowany from public.phone_invites where phone = '${tel(5)}'`, 'ok',
    { check: r => r[0].zablokowany === true });
  await x('S4: zablokowany + dobry kod → brak_dostepu', DOL(KOD), 'ok', { ...T(5), check: r => J(r).wynik === 'brak_dostepu' });
  await x('S4: „Przywróć” odblokowuje numer', `update public.members set name = 'Ala B.', status = 'approved' where id = '${T5}'; select zablokowany from public.phone_invites where phone = '${tel(5)}'`, 'ok',
    { ...OWNER, check: r => r[0].zablokowany === false });

  // ── widoczność telefonu i e-maila kontaktowego ──
  await x('członek Ala: group_members nie pokazuje adresu (numeru) T1', `select email from public.group_members() where id = '${T1}'`, 'ok',
    { ...ALA, check: r => r.length === 1 && r[0].email === null });
  await x('członek Ala: wiersz T1 w members niewidoczny (numer, e-mail kontaktowy)', `select telefon, kontakt_email from public.members where id = '${T1}'`, 'ok',
    { ...ALA, check: r => r.length === 0 });
  await x('T1 widzi swój e-mail kontaktowy', `select kontakt_email from public.members where id = '${T1}'`, 'ok',
    { ...T(1), check: r => r[0]?.kontakt_email === 'ola@przyklad.pl' });
  await x('admin widzi adres T1 (numer) i e-mail kontaktowy', `select (select email from public.group_members() where id = '${T1}') e,
      (select kontakt_email from public.members where id = '${T1}') k`, 'ok', { ...ADMIN2, check: r => r[0].e === mail(1) && r[0].k === 'ola@przyklad.pl' });
  await x('admin wpuszcza ręcznie jak dotąd', `update public.members set status = 'approved' where id = '${E}' returning decided_by`, 'ok',
    { ...ADMIN2, check: r => r[0].decided_by === 'adm2@x.pl' });

  // ── przypisanie numeru istniejącej osobie (konta sprzed 0017: e-mail / Google; prowadzący 20:05) ──
  await db.exec(`insert into public.phone_invites(phone) values ('${tel(11)}'), ('${tel(12)}')`);
  await x('przypisz: uczestnik nie może', `select public.przypisz_numer('${A}', '${tel(11)}')`, '42501', ALA);
  await x('przypisz: numeru spoza listy nie', `select public.przypisz_numer('${A}', '${tel(13)}')`, 'nie ma na liście', ADMIN2);
  await x('przypisz: admin 2. stopnia przypina numer Ali (konto e-mail)', `select public.przypisz_numer('${A}', '${tel(11)}');
      select (select telefon from public.members where id = '${A}') t, (select used_by from public.phone_invites where phone = '${tel(11)}') u`, 'ok',
    { ...ADMIN2, check: r => r[0].t === tel(11) && r[0].u === A });
  await x('przypisz: drugi numer tej samej osobie → odmowa', `select public.przypisz_numer('${A}', '${tel(12)}')`, 'ma już przypisany', ADMIN2);
  await x('przypisz: zużyty numer innej osobie → odmowa', `select public.przypisz_numer('${E}', '${tel(11)}')`, 'już użyty', ADMIN2);
  await x('Ala nie przepnie sobie numeru sama', `update public.members set telefon = null where id = '${A}' returning telefon`, 'ok', { ...ALA, check: r => r[0].telefon === tel(11) });
  await db.exec(`insert into auth.users values ('${U(111)}', '${mail(11)}')`);   // ktoś robi „numer + kod” na numer Ali
  await x('numer przypisany istniejącej osobie: nowe konto telefoniczne nie dostanie członkostwa', `insert into public.members(id, name) values ('${U(111)}', 'Ala tel')`, '23505', as(U(111), mail(11)));
  await x('numer przypisany: dolacz_kodem z nowego konta → brak_profilu (nic nie tworzy)', DOL(KOD), 'ok', { ...as(U(111), mail(11)), check: r => J(r).wynik === 'brak_profilu' });
  await x('zwolnij numer Ali: konto e-mail NIE usunięte, tylko odpięte; puste konto telefoniczne usunięte', `select public.zwolnij_numer('${tel(11)}') n`, 'ok',
    { ...OWNER, check: r => r[0].n.length === 1 && r[0].n[0] === U(111) });
  await x('po zwolnieniu: Ala jest w grupie, bez numeru; numer wolny', `select (select count(*)::int from auth.users where id = '${A}') u, (select status from public.members where id = '${A}') s,
      (select telefon from public.members where id = '${A}') t, (select used_by from public.phone_invites where phone = '${tel(11)}') ub`, 'ok',
    { check: r => r[0].u === 1 && r[0].s === 'approved' && r[0].t === null && r[0].ub === null });
  await x('· sprzątanie po teście przypisania', `delete from public.do_sprzatniecia`, 'ok');

  // ── admin 2. stopnia z kontem TELEFONICZNYM (prowadzący 20:07) ──
  await db.exec(`insert into public.admins values ('${mail(20)}', false); insert into public.phone_invites(phone) values ('${tel(20)}');
    insert into auth.users values ('${U(120)}', '${mail(20)}')`);
  await x('konto na adres numeru admina BEZ kodu nie jest adminem (rejestracja otwarta)', `select public.is_admin() a, public.is_owner() o`, 'ok',
    { ...as(U(120), mail(20)), check: r => r[0].a === false && r[0].o === false });
  await x('konto na adres numeru admina BEZ kodu: wpis → pending, uczestnik', `insert into public.members(id, name) values ('${U(120)}', 'Współprowadząca') returning status, role`, 'ok',
    { ...as(U(120), mail(20)), check: r => r[0].status === 'pending' && r[0].role === 'participant' });
  await x('…i nie widzi listy numerów', `select * from public.phone_invites`, 'ok', { ...as(U(120), mail(20)), check: r => r.length === 0 });
  await x('współprowadząca: numer z listy + dobry kod → ok', DOL(KOD), 'ok', { ...as(U(120), mail(20)), check: r => J(r).wynik === 'ok' });
  await x('współprowadząca po wejściu kodem jest adminem 2. stopnia (nie właścicielem)', `select public.is_admin() a, public.is_owner() o`, 'ok',
    { ...as(U(120), mail(20)), check: r => r[0].a === true && r[0].o === false });
  await x('admin e-mail działa jak dotąd', `select public.is_admin() a`, 'ok', { ...ADMIN2, check: r => r[0].a === true });

  // ── zwolnienie numeru ──
  await x('admin 2. stopnia nie zwalnia numeru', `select public.zwolnij_numer('${tel(1)}')`, '42501', ADMIN2);
  await x('uczestnik nie zwalnia numeru', `select public.zwolnij_numer('${tel(1)}')`, '42501', ALA);
  await db.exec(`insert into auth.users values ('${U(940)}', '${mail(40)}'); insert into public.admins values ('${mail(40)}', false);
      insert into public.phone_invites(phone) values ('${tel(40)}')`);
  await x('konto admina z adresem numeru nie do zwolnienia', `select public.zwolnij_numer('${tel(40)}')`, 'To konto admina', OWNER);
  await x('właściciel zwalnia numer T1 → zwraca id usuniętego konta (do skasowania plików)', `select public.zwolnij_numer('${tel(1)}') n`, 'ok',
    { ...OWNER, check: r => Array.isArray(r[0].n) && r[0].n.length === 1 && r[0].n[0] === T1 });
  await x('po zwolnieniu: konta T1 nie ma, numer wolny i odblokowany, próby numeru wyczyszczone', `select (select count(*)::int from auth.users where id = '${T1}') u,
      (select count(*)::int from public.members where id = '${T1}') m, (select used_by from public.phone_invites where phone = '${tel(1)}') ub,
      (select zablokowany from public.phone_invites where phone = '${tel(1)}') z, (select count(*)::int from public.kod_grupy_proby where phone = '${tel(1)}') p`, 'ok',
    { check: r => r[0].u === 0 && r[0].m === 0 && r[0].ub === null && r[0].z === false && r[0].p === 0 });
  await x('ADW-3: id usuniętego konta w kolejce sprzątania plików (ta sama transakcja)', `select user_id, phone from public.do_sprzatniecia`, 'ok',
    { ...OWNER, check: r => r.length === 1 && r[0].user_id === T1 && r[0].phone === tel(1) });
  await x('ADW-3: uczestnik nie widzi kolejki sprzątania', `select * from public.do_sprzatniecia`, 'ok', { ...ALA, check: r => r.length === 0 });
  await x('ADW-3: anon nie czyta kolejki', `select * from public.do_sprzatniecia`, '42501', { role: 'anon' });
  await x('ADW-3: panel odhacza sprzątnięte', `delete from public.do_sprzatniecia where user_id = '${T1}' returning user_id`, 'ok', { ...OWNER, check: r => r.length === 1 });
  await x('nowe konto na zwolniony numer: auth.users przyjmuje adres', `insert into auth.users values ('${T1N}', '${mail(1)}')`, 'ok');
  await x('nowe konto: wpis', `insert into public.members(id, name) values ('${T1N}', 'Ola')`, 'ok', as(T1N, mail(1)));
  await x('nowe konto + dobry kod → ok', DOL(KOD), 'ok', { ...as(T1N, mail(1)), check: r => J(r).wynik === 'ok' });
  await x('usunięcie konta w panelu Supabase: numer wolny, ale zablokowany do decyzji admina', `delete from auth.users where id = '${T5}';
      select used_by, zablokowany from public.phone_invites where phone = '${tel(5)}'`, 'ok', { check: r => r[0].used_by === null && r[0].zablokowany === true });
  await x('admin odblokowuje numer w panelu', `update public.phone_invites set zablokowany = false where phone = '${tel(5)}' returning zablokowany`, 'ok',
    { ...OWNER, check: r => r[0].zablokowany === false });
  await x('anon nie widzi niczego z listy', `select * from public.phone_invites`, '42501', { role: 'anon' });

  // ── bez wyzwalacza na auth.users (gdyby Supabase nie pozwolił go założyć) — ochrona zostaje w public ──
  await x('[bez wyzwalacza] zdejmij wyzwalacz', `drop trigger terapia_telefon_staly on auth.users`, 'ok');
  await x('[bez wyzwalacza] S1: T2 zmienia adres i zakłada nowe konto na swój numer', `update auth.users set email = 'smiec@x.pl' where id = '${T2}';
      insert into auth.users values ('${U(950)}', '${mail(2)}')`, 'ok');
  await x('[bez wyzwalacza] S1: nowe konto nie dostanie członkostwa na ten numer', `insert into public.members(id, name) values ('${U(950)}', 'Ewa2')`, '23505', as(U(950), mail(2)));
  await x('[bez wyzwalacza] S1: stare konto ze zmienionym adresem → nie_dotyczy', DOL(KOD), 'ok', { ...as(T2, 'smiec@x.pl'), check: r => J(r).wynik === 'nie_dotyczy' });
  await x('[bez wyzwalacza] S3: Google ze zmienionym adresem na numer → nie_dotyczy (numer nie przypięty)', DOL(KOD), 'ok',
    { ...as(G, mail(6), '[{"method":"oauth"}]'), check: r => J(r).wynik === 'nie_dotyczy' });
  await db.exec(`insert into public.phone_invites(phone) values ('${tel(7)}')`);
  await db.exec(`insert into auth.users values ('${U(7)}', '${mail(7)}'), ('${U(77)}', null)`);
  await x('[bez wyzwalacza] S4: osoba D na liście, zablokowana przez admina', `insert into public.members(id, name) values ('${U(7)}', 'Dorota')`, 'ok', as(U(7), mail(7)));
  await x('[bez wyzwalacza] S4: blokada', `update public.members set status = 'blocked' where id = '${U(7)}'`, 'ok', ADMIN2);
  await x('[bez wyzwalacza] S4: właściciel kasuje jej wpis (konto zostaje)', `delete from public.members where id = '${U(7)}'`, 'ok', OWNER);
  await x('[bez wyzwalacza] S4: zmiana adresu i nowe konto na numer D', `update auth.users set email = 'd@x.pl' where id = '${U(7)}';
      update auth.users set email = '${mail(7)}' where id = '${U(77)}'`, 'ok');
  await x('[bez wyzwalacza] S4: nowe konto D: wpis', `insert into public.members(id, name) values ('${U(77)}', 'Dorota2')`, 'ok', as(U(77), mail(7)));
  await x('[bez wyzwalacza] S4: nowe konto D + dobry kod → nie_pasuje (numer zablokowany)', DOL(KOD), 'ok',
    { ...as(U(77), mail(7)), check: r => J(r).wynik === 'nie_pasuje' });
  // ADW-5: dopasowanie po przypiętym numerze — członek grupy z podmienionym adresem nie znika
  await db.exec(`insert into public.phone_invites(phone) values ('${tel(8)}'), ('${tel(9)}')`);
  await x('[bez wyzwalacza] ADW-5: Ala (w grupie) przyjmuje adres wolnego numeru z listy', `update auth.users set email = '${mail(8)}' where id = '${A}'`, 'ok');
  await x('[bez wyzwalacza] ADW-5: „Zwolnij” tego numeru nie usuwa Ali', `select public.zwolnij_numer('${tel(8)}') n`, 'ok', { ...OWNER, check: r => r[0].n.length === 0 });
  await x('[bez wyzwalacza] ADW-5: konto i wpis Ali są', `select (select count(*)::int from auth.users where id = '${A}') u, (select count(*)::int from public.members where id = '${A}') m`, 'ok',
    { check: r => r[0].u === 1 && r[0].m === 1 });
  await db.exec(`insert into auth.users values ('${U(90)}', '${mail(9)}')`);
  await x('konto zajmujące numer bez wpisu w grupie → „Zwolnij” je usuwa', `select public.zwolnij_numer('${tel(9)}') n`, 'ok',
    { ...OWNER, check: r => r[0].n.length === 1 && r[0].n[0] === U(90) });
  // po terminie kodu (od środy): nowe wejście kodem nie działa, wpuszczeni dalej są w grupie (logowanie hasłem bez zmian)
  await x('po terminie: kod na wczoraj', `update public.kod_grupy set wazny_do = ${DZIS_PL} - 1, aktywny = true`, 'ok');
  await db.exec(`insert into auth.users values ('${U(95)}', '${mail(10)}'); insert into public.phone_invites(phone) values ('${tel(10)}')`);
  await x('po terminie: wpis nowej osoby', `insert into public.members(id, name) values ('${U(95)}', 'Spóźniona')`, 'ok', as(U(95), mail(10)));
  await x('po terminie: numer z listy + dobry kod → nieaktywny (nie wejdzie)', DOL(KOD), 'ok', { ...as(U(95), mail(10)), check: r => J(r).wynik === 'nieaktywny' });
  await x('po terminie: wpuszczona wcześniej osoba dalej jest w grupie', `select public.is_member() m`, 'ok', { ...as(T1N, mail(1)), check: r => r[0].m === true });
  await db.close();
  return results;
}

// ── przebieg właściwy ──
const res = await suite(sql0017);
const fails = [...res.values()].filter(v => !v).length;
console.log(`\n0017: ${res.size - fails}/${res.size} PASS`);

// ── mutacje kontrolne: zepsuta migracja → wskazany test MUSI dać FAIL ──
// (pliki czytane z normalizacją CRLF → LF, więc wzorce działają też przy core.autocrlf=true)
const MUT = [
  ['bez revoke dla anon', s => s.replace(/(revoke execute on function public\.jwt_telefon\(\)[\s\S]*?) from public, anon;/, '$1 from public;'),
    'anon: dolacz_kodem → brak prawa'],
  ['bez sprawdzenia terminu', s => s.replace(`or (now() at time zone 'Europe/Warsaw')::date > v_k.wazny_do then\n    return jsonb_build_object('wynik', 'nieaktywny');`,
    `then\n    return jsonb_build_object('wynik', 'nieaktywny');`), 'T1 + dobry kod PO TERMINIE → nieaktywny'],
  // lista sprawdzana dwa razy (exists + warunkowy UPDATE zużycia) — mutacja zdejmuje oba
  ['bez białej listy', s => s.replace(/v_na_liscie := exists \([\s\S]*?\);/, 'v_na_liscie := true;').replace('if v_n <> 1 then v_na_liscie := false; end if;', ''),
    'T3 spoza listy + DOBRY kod → nie_pasuje'],
  ['skrót czytelny (bez revoke tabel)', s => s.replace('revoke all on public.kod_grupy, public.kod_grupy_proby from public, anon, authenticated;', ''),
    'authenticated: SELECT skrótu kodu → brak prawa'],
  ['bez limitu na numer', s => s.replace('if v_bledy_numer >= 5 then', 'if false then'), 'T2 po 5 błędach + DOBRY kod → zablokowane'],
  ['ADW-5: zwolnij dopasowuje po samym adresie', s => s.replace(/      or \(lower\(u\.email\) = 'tel' \|\| p_phone \|\| '@terapia\.invalid'\n          and not exists \(select 1 from public\.members m where m\.id = u\.id\)\);/,
    "      or lower(u.email) = 'tel' || p_phone || '@terapia.invalid';"), '[bez wyzwalacza] ADW-5: „Zwolnij” tego numeru nie usuwa Ali'],
  ['admin po samym adresie syntetycznym', s => s.replace("  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '')\n     and public.jwt_email_zaufany()",
    "  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '')"),
    'konto na adres numeru admina BEZ kodu nie jest adminem (rejestracja otwarta)'],
  ['zwolnij usuwa też konta e-mail/Google', s => s.replace("  update public.members set telefon = null where id = any (v_odepnij);\n", "  delete from auth.users u where u.id = any (v_odepnij);\n"),
    'po zwolnieniu: Ala jest w grupie, bez numeru; numer wolny'],
  ['przypisz bez sprawdzenia admina', s => s.replace("  if not public.is_admin() then\n    raise exception 'Numer przypisuje tylko admin'", "  if false then\n    raise exception 'Numer przypisuje tylko admin'"),
    'przypisz: uczestnik nie może'],
  ['ADW-3: zwolnij bez kolejki sprzątania', s => s.replace(/  insert into public\.do_sprzatniecia \(user_id, phone\) select unnest\(v_ids\), p_phone on conflict do nothing;\n/, ''),
    'ADW-3: id usuniętego konta w kolejce sprzątania plików (ta sama transakcja)'],
  ['used_by bez unique', s => s.replace('used_by uuid unique references', 'used_by uuid references'),
    'wyścig na poziomie bazy: drugie used_by na to samo konto → unikalność'],
  ['numer bez unikalności członkostwa', s => s.replace(/create unique index if not exists members_telefon_unique[^\n]*\n/, ''),
    'drugie konto na ten sam numer nie założy drugiego członkostwa (unikalny numer)'],
  ['próg globalny 100 → 1000', s => s.replace('if v_bledy_all >= 100 then', 'if v_bledy_all >= 1000 then'),
    'kod wyłączony dokładnie przy 100. nieudanej próbie + powód'],
  ['próg globalny tylko z listy (wyrocznia)', s => s.replace('select count(*) into v_bledy_all from public.kod_grupy_proby p where not p.trafiony and p.at >= v_k.ustawiony_at;',
    `select count(*) into v_bledy_all from public.kod_grupy_proby p where not p.trafiony and p.at >= v_k.ustawiony_at
       and exists (select 1 from public.phone_invites i where i.phone = p.phone);`), 'kod wyłączony dokładnie przy 100. nieudanej próbie + powód'],
  ['guard: bez old.id = auth.uid()', s => s.replace('= old.id::text and old.id = auth.uid()', '= old.id::text'),
    'znacznik kodu bez zgodnej sesji nie wpuszcza (guard: old.id = auth.uid())'],
  ['jwt_telefon bez kotwicy ^', s => s.replace("from '^tel(48", "from 'tel(48"), 'adres z przedrostkiem przed „tel…” nie jest numerem'],
  ['zwolnij: bez ochrony konta admina', s => s.replace(/  if exists \(select 1 from auth\.users u join public\.admins a[\s\S]*?end if;\n  insert into public\.do_sprzatniecia/, '  insert into public.do_sprzatniecia'),
    'konto admina z adresem numeru nie do zwolnienia'],
  ['bez wyzwalacza na auth.users', s => s.replace(/  create trigger terapia_telefon_staly[\s\S]*?execute function public\.auth_users_telefon_staly\(\);\n/, ''),
    'S1: zmiana adresu Z numeru na inny → odrzucona'],
  ['numer z tokenu zamiast przypiętego', s => s.replace('if v_tel is null or v_tel is distinct from public.jwt_telefon() then', 'v_tel := public.jwt_telefon();\n  if v_tel is null then'),
    '[bez wyzwalacza] S3: Google ze zmienionym adresem na numer → nie_dotyczy (numer nie przypięty)'],
  ['blokada konta nie blokuje numeru', s => s.replace("update public.phone_invites set zablokowany = (new.status in ('blocked', 'removed')) where phone = v_tel;", 'null;'),
    'S4: numer T5 oznaczony na liście jako zablokowany'],
];
let mutBad = 0;
for (const [name, f, label] of MUT) {
  const m = f(sql0017);
  if (m === sql0017) { console.log('MUTACJA NIE ZASTOSOWANA (wzorzec nie pasuje):', name); mutBad++; continue; }
  // etykieta musi przechodzić na czystej migracji — inaczej „wykrycie” byłoby fałszywe (lekcja z rundy 1)
  if (res.get(label) !== true) { console.log('MUTACJA BEZ WAŻNEGO TESTU:', name, label); mutBad++; continue; }
  const r = await suite(m, true);
  const caught = r.get(label) === false;
  if (!caught) mutBad++;
  console.log(caught ? 'MUTACJA WYKRYTA' : 'MUTACJA PRZESZŁA (źle!)', `— ${name} → „${label}”: ${r.get(label) === false ? 'FAIL' : 'PASS'}`);
}
console.log(`mutacje: ${MUT.length - mutBad}/${MUT.length} wykryte`);
process.exit(fails || mutBad ? 1 : 0);
