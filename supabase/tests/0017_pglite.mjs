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
const MIG = f => fs.readFileSync(path.join(HERE, '../migrations', f), 'utf8');
const sql0010 = MIG('0010_zaproszenie_tylko_google.sql');
const sql0017 = MIG('0017_wejscie_telefon_kod.sql');

const KOD = '12345', ZLY = '54321';
const tel = n => `48100000${String(n).padStart(3, '0')}`;
const mail = n => `tel${tel(n)}@terapia.invalid`;
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWN = U(900), ADM2 = U(901), A = U(902), G = U(903), E = U(904);
// konta telefoniczne: T1 (lista), T1B (drugie konto na ten sam numer), T2 (lista, limit konta), T3 (spoza listy),
// T5 (lista, imię zajęte), L1..L4 (lista, próg globalny), T1N (nowe konto po zwolnieniu numeru)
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
      ('dolacz_kodem','zwolnij_numer','kod_grupy_ustaw','kod_grupy_wylacz','kod_grupy_stan','phone_invites_guard','members_guard')`, 'ok',
    { check: r => r.length === 7 && r.every(z => z.prosecdef && (z.proconfig ?? []).includes('search_path=""')) });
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
  await x('wywołania z guardów niedostępne z API', `select has_function_privilege('authenticated','public.phone_invites_guard()','execute') g`, 'ok',
    { check: r => r[0].g === false });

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
  await x('T1B (drugie konto na numer T1) zakłada wpis', `insert into public.members(id, name) values ('${T1B}', 'Ola2')`, 'ok', T('T1B'));
  await x('zły e-mail kontaktowy → odrzucony', `update public.members set kontakt_email = 'bez-malpy' where id = '${T2}'`, '23514', T(2));
  await x('sam nie zmieni sobie statusu', `update public.members set status = 'approved' where id = '${T1}'`, '42501', T(1));
  await x('sam nie dopisze sobie decided_by', `update public.members set decided_by = 'kod grupy' where id = '${T1}' returning decided_by`, 'ok',
    { ...T(1), check: r => r[0].decided_by === null });

  // ── dołączanie ──
  await x('T3 spoza listy + DOBRY kod → nie_pasuje', DOL(KOD), 'ok', { ...T(3), check: r => J(r).wynik === 'nie_pasuje' });
  await x('T3 nadal pending', `select status from public.members where id = '${T3}'`, 'ok', { check: r => r[0].status === 'pending' });
  await x('T1 z listy + ZŁY kod → nie_pasuje, zostały 4', DOL(ZLY), 'ok', { ...T(1), check: r => J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 4 });
  await x('licznik: T1 ma 1 nieudaną próbę z listy, T3 1 spoza', `select member_id, z_listy, trafiony from public.kod_grupy_proby order by id`, 'ok',
    { check: r => r.length === 2 && r[0].member_id === T3 && !r[0].z_listy && r[1].member_id === T1 && r[1].z_listy && !r[1].trafiony });
  await x('kod po terminie: przestaw na wczoraj', `update public.kod_grupy set wazny_do = ${DZIS_PL} - 1`, 'ok');
  await x('T1 + dobry kod PO TERMINIE → nieaktywny', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'nieaktywny' });
  await x('T1 po terminie nadal pending', `select status from public.members where id = '${T1}'`, 'ok', { check: r => r[0].status === 'pending' });
  await x('kod ważny dziś włącznie', `update public.kod_grupy set wazny_do = ${DZIS_PL}`, 'ok');
  await x('T1 z listy + dobry kod → ok', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'ok' });
  await x('T1 approved, decided_by = kod grupy', `select status, decided_by from public.members where id = '${T1}'`, 'ok',
    { check: r => r[0].status === 'approved' && r[0].decided_by === 'kod grupy' });
  await x('numer T1 oznaczony jako użyty', `select used_by, used_at is not null u from public.phone_invites where phone = '${tel(1)}'`, 'ok',
    { check: r => r[0].used_by === T1 && r[0].u });
  await x('drugie konto na ten sam numer + dobry kod → nie_pasuje', DOL(KOD), 'ok', { ...T('T1B'), check: r => J(r).wynik === 'nie_pasuje' });
  await x('drugie konto zostaje pending, numer dalej przy T1', `select (select status from public.members where id = '${T1B}') s,
      (select used_by from public.phone_invites where phone = '${tel(1)}') u`, 'ok', { check: r => r[0].s === 'pending' && r[0].u === T1 });
  await x('wyścig na poziomie bazy: drugie used_by na to samo konto → unikalność', `begin; select set_config('terapia.telefon_sys','on',true);
      update public.phone_invites set used_by = '${T1}' where phone = '${tel(2)}'; commit;`, '23505');
  await x('admin z formularza nie zmieni used_by', `update public.phone_invites set used_by = null, label = 'Ola K.' where phone = '${tel(1)}' returning used_by, label`, 'ok',
    { ...OWNER, check: r => r[0].used_by === T1 && r[0].label === 'Ola K.' });
  await x('T1 woła ponownie → juz_w_grupie', DOL(KOD), 'ok', { ...T(1), check: r => J(r).wynik === 'juz_w_grupie' });
  await x('imię zajęte: T5 „ala” vs „Ala” → imie_zajete, pending', DOL(KOD), 'ok', { ...T(5), check: r => J(r).wynik === 'imie_zajete' });
  await x('T5 pending, numer przy T5', `select (select status from public.members where id = '${T5}') s, (select used_by from public.phone_invites where phone = '${tel(5)}') u`, 'ok',
    { check: r => r[0].s === 'pending' && r[0].u === T5 });

  // ── limit na konto ──
  for (let i = 1; i <= 5; i++)
    await x(`T2 zły kod #${i}`, DOL(ZLY), 'ok', { ...T(2), check: r => J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 5 - i });
  await x('T2 po 5 błędach + DOBRY kod → zablokowane', DOL(KOD), 'ok', { ...T(2), check: r => J(r).wynik === 'zablokowane' });
  await x('T2 pending', `select status from public.members where id = '${T2}'`, 'ok', { check: r => r[0].status === 'pending' });
  for (let i = 2; i <= 5; i++) await x(`T3 spoza listy zły #${i}`, DOL(ZLY), 'ok', { ...T(3), check: r => J(r).wynik === 'nie_pasuje' });
  await x('próby spoza listy NIE wyłączają kodu', `select aktywny from public.kod_grupy`, 'ok', { check: r => r[0].aktywny === true });

  // ── próg globalny (20 w godzinę z numerów z listy) ──
  for (let k = 0; k < 4; k++) for (let i = 0; i < (k < 3 ? 4 : 2); i++) await x(`L${k + 1} zły #${i + 1} (próg globalny)`, DOL(ZLY), 'ok', { ...as(L[k], mail(21 + k)), check: r => J(r).wynik === 'nie_pasuje' });
  await x('po 20 błędach z listy kod wyłączony + powód', `select aktywny, wylaczony_powod from public.kod_grupy`, 'ok',
    { check: r => r[0].aktywny === false && /godziny/.test(r[0].wylaczony_powod) });
  await x('L4 dobry kod po wyłączeniu → nieaktywny', DOL(KOD), 'ok', { ...as(L[3], mail(24)), check: r => J(r).wynik === 'nieaktywny' });
  await x('admin widzi stan (bez skrótu)', `select * from public.kod_grupy_stan()`, 'ok',
    { ...ADMIN2, check: r => r[0].aktywny === false && r[0].bledne_godzina === 20 && r[0].weszlo_kodem === 1 && !('hash' in r[0]) });

  // ── Google / e-mail: kod nie dotyczy ──
  await x('Google bez zaproszenia: wpis → pending', `insert into public.members(id, name) values ('${G}', 'Gosia') returning status`, 'ok',
    { ...as(G, 'g@gmail.com', '[{"method":"oauth"}]'), check: r => r[0].status === 'pending' });
  await x('admin włącza nowy kod', `select public.kod_grupy_ustaw('${KOD}', ${DZIS_PL} + 6)`, 'ok', OWNER);
  await x('Google + dobry kod → nie_dotyczy (wpuszcza zaproszenie albo admin)', DOL(KOD), 'ok',
    { ...as(G, 'g@gmail.com', '[{"method":"oauth"}]'), check: r => J(r).wynik === 'nie_dotyczy' });
  await x('e-mail+hasło: wpis → pending', `insert into public.members(id, name) values ('${E}', 'Edek')`, 'ok', as(E, 'e@x.pl'));
  await x('e-mail+hasło + dobry kod → nie_dotyczy', DOL(KOD), 'ok', { ...as(E, 'e@x.pl'), check: r => J(r).wynik === 'nie_dotyczy' });
  await x('nowy kod: licznik konta od nowa (T2 może znów próbować)', DOL(ZLY), 'ok', { ...T(2), check: r => J(r).wynik === 'nie_pasuje' && J(r).pozostalo === 4 });

  // ── widoczność telefonu i e-maila kontaktowego ──
  await x('członek Ala: group_members nie pokazuje adresu (numeru) T1', `select email from public.group_members() where id = '${T1}'`, 'ok',
    { ...ALA, check: r => r.length === 1 && r[0].email === null });
  await x('członek Ala: wiersz T1 w members niewidoczny (numer, e-mail kontaktowy)', `select kontakt_email from public.members where id = '${T1}'`, 'ok',
    { ...ALA, check: r => r.length === 0 });
  await x('T1 widzi swój e-mail kontaktowy', `select kontakt_email from public.members where id = '${T1}'`, 'ok',
    { ...T(1), check: r => r[0]?.kontakt_email === 'ola@przyklad.pl' });
  await x('admin widzi adres T1 (numer) i e-mail kontaktowy', `select (select email from public.group_members() where id = '${T1}') e,
      (select kontakt_email from public.members where id = '${T1}') k`, 'ok', { ...ADMIN2, check: r => r[0].e === mail(1) && r[0].k === 'ola@przyklad.pl' });
  await x('admin wpuszcza ręcznie jak dotąd', `update public.members set status = 'approved' where id = '${E}' returning decided_by`, 'ok',
    { ...ADMIN2, check: r => r[0].decided_by === 'adm2@x.pl' });

  // ── zwolnienie numeru ──
  await x('admin 2. stopnia nie zwalnia numeru', `select public.zwolnij_numer('${tel(1)}')`, '42501', ADMIN2);
  await x('uczestnik nie zwalnia numeru', `select public.zwolnij_numer('${tel(1)}')`, '42501', ALA);
  await x('właściciel zwalnia numer T1 → 1 konto usunięte', `select public.zwolnij_numer('${tel(1)}') n`, 'ok', { ...OWNER, check: r => r[0].n === 1 });
  await x('po zwolnieniu: konta T1 nie ma, numer wolny', `select (select count(*)::int from auth.users where id = '${T1}') u,
      (select count(*)::int from public.members where id = '${T1}') m, (select used_by from public.phone_invites where phone = '${tel(1)}') ub`, 'ok',
    { check: r => r[0].u === 0 && r[0].m === 0 && r[0].ub === null });
  await x('nowe konto na zwolniony numer: auth.users przyjmuje adres', `insert into auth.users values ('${T1N}', '${mail(1)}')`, 'ok');
  await x('nowe konto: wpis', `insert into public.members(id, name) values ('${T1N}', 'Ola')`, 'ok', as(T1N, mail(1)));
  await x('nowe konto + dobry kod → ok (T1B już nie zajmie)', DOL(KOD), 'ok', { ...as(T1N, mail(1)), check: r => J(r).wynik === 'ok' });
  await x('usunięcie konta w panelu Supabase zwalnia numer (ON DELETE SET NULL przez guard)', `delete from auth.users where id = '${L[0]}';
      select 1 from public.phone_invites where phone = '${tel(21)}' and used_by is null`, 'ok', { check: r => r.length === 1 });
  await x('anon nie widzi niczego z listy', `select * from public.phone_invites`, '42501', { role: 'anon' });
  await db.close();
  return results;
}

// ── przebieg właściwy ──
const res = await suite(sql0017);
const fails = [...res.values()].filter(v => !v).length;
console.log(`\n0017: ${res.size - fails}/${res.size} PASS`);

// ── mutacje kontrolne: zepsuta migracja → wskazany test MUSI dać FAIL ──
const MUT = [
  ['bez revoke dla anon', s => s.replace(/(revoke execute on function public\.jwt_telefon\(\)[\s\S]*?) from public, anon;/, '$1 from public;'),
    'anon: dolacz_kodem → brak prawa'],
  ['bez sprawdzenia terminu', s => s.replace(`or (now() at time zone 'Europe/Warsaw')::date > v_k.wazny_do then\n    return jsonb_build_object('wynik', 'nieaktywny');`,
    `then\n    return jsonb_build_object('wynik', 'nieaktywny');`), 'T1 + dobry kod PO TERMINIE → nieaktywny'],
  // lista sprawdzana dwa razy (exists + warunkowy UPDATE zużycia) — mutacja zdejmuje oba
  ['bez białej listy', s => s.replace(/v_na_liscie := exists \([\s\S]*?\);/, 'v_na_liscie := true;').replace('if v_n <> 1 then v_na_liscie := false; end if;', ''),
    'T3 spoza listy + DOBRY kod → nie_pasuje'],
  ['bez warunkowego UPDATE (numer drugi raz)', s => s.replace('where phone = v_tel and (used_by is null or used_by = v_uid);', 'where phone = v_tel;')
    .replace(/v_na_liscie := exists \([\s\S]*?\);/, `v_na_liscie := exists (select 1 from public.phone_invites i where i.phone = v_tel);`),
    'drugie konto na ten sam numer + dobry kod → nie_pasuje'],
  ['skrót czytelny (bez revoke tabel)', s => s.replace('revoke all on public.kod_grupy, public.kod_grupy_proby from public, anon, authenticated;', ''),
    'authenticated: SELECT skrótu kodu → brak prawa'],
  ['bez limitu na konto', s => s.replace('if v_bledy_konto >= 5 then', 'if false then'), 'T2 po 5 błędach + DOBRY kod → zablokowane'],
  ['used_by bez unique', s => s.replace('used_by uuid unique references', 'used_by uuid references'),
    'wyścig na poziomie bazy: drugie used_by na to samo konto → unikalność'],
];
let mutBad = 0;
for (const [name, f, label] of MUT) {
  const m = f(sql0017);
  if (m === sql0017) { console.log('MUTACJA NIE ZASTOSOWANA (wzorzec nie pasuje):', name); mutBad++; continue; }
  const r = await suite(m, true);
  const caught = r.get(label) === false;
  if (!caught) mutBad++;
  console.log(caught ? 'MUTACJA WYKRYTA' : 'MUTACJA PRZESZŁA (źle!)', `— ${name} → „${label}”: ${r.get(label) === false ? 'FAIL' : 'PASS'}`);
}
console.log(`mutacje: ${MUT.length - mutBad}/${MUT.length} wykryte`);
process.exit(fails || mutBad ? 1 : 0);
