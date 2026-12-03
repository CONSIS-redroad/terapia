// PATH: supabase/tests/0019_pglite.mjs | REQ-ID: TERAPIA-DB-19-T
// Stałe kontrole po adwersarzu 03.12 (F1, F3, F4, F5 + kontrole „trzyma”): baza 0010 + 0017 + 0018 + 0019.
// Scenariusze ataku napisał adwersarz (adw_0318); tu z oczekiwanym wynikiem — kod wyjścia 1, gdy luka wraca.
// Numery i kod zmyślone (48 10x… nie istnieje w planie numeracji), kod 12345.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIG = f => fs.readFileSync(path.join(HERE, '../migrations', f), 'utf8').replace(/\r\n/g, '\n');
const sql0010 = MIG('0010_zaproszenie_tylko_google.sql');
const sql0017 = MIG('0017_wejscie_telefon_kod.sql');
const sql0018 = MIG('0018_imie_przed_wpuszczeniem.sql');
const sql0019 = MIG('0019_poprawki_adwersarza_0318.sql');

const KOD = '12345';
const tel = n => `48100000${String(n).padStart(3, '0')}`;
const mail = n => `tel${tel(n)}@terapia.invalid`;
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWN = U(900), A = U(902);
const ATK = U(50);          // insider: zna kod z grupy i numer współprowadzącej (77), rejestruje się PIERWSZY
const BLK = U(60);          // członkini z kontem Google, zablokowana; jej numer (60) jest na liście, nieprzypięty
const BLKT = U(61);         // jej nowe konto telefoniczne
const P = U(70);            // pending e-mail, wpuszczana ręcznie
const T5 = U(5);            // konto tel. z imieniem zajętym

const BASE = `
create role anon; create role authenticated; create role service_role;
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
  pending_name text check (pending_name is null or char_length(btrim(pending_name)) between 1 and 40));
create unique index members_name_unique_approved on public.members (lower(btrim(name))) where status = 'approved';
create function public.is_member() returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.members m where m.id = auth.uid() and m.status = 'approved') $$;
create function public.members_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger members_guard before insert or update on public.members for each row execute function public.members_guard();
alter table public.admins enable row level security;
alter table public.invites enable row level security;
alter table public.members enable row level security;
create policy admins_admin_read on public.admins for select to authenticated using (public.is_admin());
create policy members_self_read   on public.members for select to authenticated using (id = auth.uid() or public.is_admin());
create policy members_self_insert on public.members for insert to authenticated with check (id = auth.uid());
create policy members_self_update on public.members for update to authenticated using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on public.admins, public.invites, public.members to authenticated;
revoke execute on all functions in schema public from public, anon;
revoke execute on function public.members_guard() from public, anon, authenticated;
grant execute on function public.is_admin(), public.is_owner(), public.is_member(), public.jwt_email() to authenticated;

-- admini: właściciel (Google) + współprowadząca z kontem TELEFONICZNYM (D044 p.11), jeszcze bez konta
insert into public.admins values ('own@x.pl', true), ('${mail(77)}', false);
insert into auth.users values ('${OWN}','own@x.pl'),('${A}','a@x.pl'),('${BLK}','blk@gmail.com'),('${P}','p@x.pl');
insert into auth.identities(user_id, provider) values ('${BLK}','google'),('${P}','email');
insert into public.members(id, name, role, status) values ('${OWN}','Prowadząca','therapist','approved'),
  ('${A}','Ala','participant','approved'),('${BLK}','Basia','participant','approved');
`;

const as = (uid, email) => ({ uid, email });
const OWNER = as(OWN, 'own@x.pl');

async function run(withMig18) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BASE);
  await db.exec(sql0010);
  await db.exec(sql0017);
  if (withMig18) { await db.exec(sql0018); await db.exec(sql0019); }
  const q = async (sql, who) => {
    try {
      const pre = who ? `select set_config('test.uid','${who.uid}',false), set_config('test.email','${who.email}',false), set_config('test.amr','',false); set role authenticated; ` : '';
      const r = await db.exec(pre + sql);
      if (who) await db.exec('reset role');
      return { ok: true, rows: r.filter(z => z.fields?.length && !z.fields.some(f => f.name === 'set_config')).pop()?.rows ?? [] };
    } catch (e) {
      try { await db.exec('rollback'); } catch { /* */ }
      try { await db.exec('reset role'); } catch { /* */ }
      return { ok: false, err: `${e.code} ${e.message}` };
    }
  };
  const R = {};
  // admin ustawia kod i listę (wszystkie numery grupy, w tym współprowadzącej 77 i zablokowanej Basi 60)
  await q(`select public.kod_grupy_ustaw('${KOD}', (now() at time zone 'Europe/Warsaw')::date + 5)`, OWNER);
  await q(`insert into public.phone_invites(phone, label) values ('${tel(77)}','wspolprowadzaca'),('${tel(60)}','Basia'),('${tel(5)}','Ala2')`, OWNER);
  // owner blokuje Basię (konto Google, numer nieprzypięty)
  await q(`update public.members set status = 'blocked' where id = '${BLK}'`, OWNER);

  // ── F1: insider z kodem rejestruje konto na numer współprowadzącej (z admins) ──
  await db.exec(`insert into auth.users values ('${ATK}','${mail(77)}')`);   // GoTrue signUp: otwarta rejestracja (D025)
  const atk = as(ATK, mail(77));
  R.F1_is_admin_przed = (await q(`select public.is_admin() a`, atk)).rows?.[0]?.a;
  await q(`insert into public.members(id, name) values ('${ATK}', 'Nowa')`, atk);
  R.F1_dolacz = (await q(`select public.dolacz_kodem('${KOD}') r`, atk)).rows?.[0]?.r?.wynik;
  R.F1_is_admin_po = (await q(`select public.is_admin() a`, atk)).rows?.[0]?.a;
  R.F1_widzi_liste_numerow = (await q(`select count(*)::int n from public.phone_invites`, atk)).rows?.[0]?.n;
  const lock = await q(`update public.members set status = 'blocked' where id = '${A}' returning status`, atk);
  R.F1_blokuje_ale = lock.ok ? lock.rows?.[0]?.status : lock.err;
  await q(`update public.members set status = 'approved' where id = '${A}'`, OWNER);   // sprzątanie
  R.F1_odblokowuje_basie = (await q(`update public.members set status = 'approved' where id = '${BLK}' returning status`, atk)).rows?.[0]?.status;
  await q(`update public.members set status = 'blocked' where id = '${BLK}'`, OWNER);
  const kod = await q(`select public.kod_grupy_ustaw('99999', (now() at time zone 'Europe/Warsaw')::date + 5)`, atk);
  R.F1_zmienia_kod = kod.ok ? 'tak' : kod.err;
  await q(`select public.kod_grupy_ustaw('${KOD}', (now() at time zone 'Europe/Warsaw')::date + 5)`, OWNER);

  // ── F2: zablokowana osoba (konto Google) wraca nowym kontem telefonicznym na własny numer z listy ──
  await db.exec(`insert into auth.users values ('${BLKT}','${mail(60)}')`);
  const blkt = as(BLKT, mail(60));
  R.F2_numer_zablokowany_na_liscie = (await q(`select zablokowany z from public.phone_invites where phone='${tel(60)}'`)).rows?.[0]?.z;
  await q(`insert into public.members(id, name) values ('${BLKT}', 'Basia B.')`, blkt);
  R.F2_dolacz = (await q(`select public.dolacz_kodem('${KOD}') r`, blkt)).rows?.[0]?.r?.wynik;
  R.F2_status = (await q(`select status from public.members where id='${BLKT}'`)).rows?.[0]?.status;

  // ── F3 (0018): pending sam ustawia pending_name (guard pomija całą gałąź dla pending) ──
  await q(`insert into public.members(id, name) values ('${P}', 'Pola')`, as(P, 'p@x.pl'));
  const pn = await q(`update public.members set pending_name = 'Prowadząca' where id = '${P}' returning pending_name, name`, as(P, 'p@x.pl'));
  R.F3_pending_name_wstrzykniete = pn.ok ? pn.rows?.[0]?.pending_name : pn.err;

  // ── F4 (0018): TOCTOU — admin nadaje rozróżnienie, pending je cofa/zmienia tuż przed „Wpuść” ──
  await q(`update public.members set name = 'Pola K.' where id = '${P}'`, OWNER);              // admin: renameMember
  const pz = await q(`update public.members set name = E'Al\\u0430' where id = '${P}' returning name, pending_name`, as(P, 'p@x.pl')); // cyrylickie „а”
  R.F4_pending_zmienil = pz.ok ? JSON.stringify(pz.rows?.[0]) : pz.err;
  const ok4 = await q(`update public.members set status = 'approved' where id = '${P}' returning name, status`, OWNER);
  R.F4_wpuszczona_jako = ok4.ok ? JSON.stringify(ok4.rows?.[0]) : ok4.err;

  // ── F5 (0018): ścieżka PIN bez admina — imię zajęte → zero-width / homoglif → wchodzi jako „Ala” ──
  await db.exec(`insert into auth.users values ('${T5}','${mail(5)}')`);
  const t5 = as(T5, mail(5));
  await q(`insert into public.members(id, name) values ('${T5}', 'Ala')`, t5);
  R.F5_pierwsza = (await q(`select public.dolacz_kodem('${KOD}') r`, t5)).rows?.[0]?.r?.wynik;
  const kontrola = await q(`update public.members set name = ' ALA ' where id = '${T5}' returning name, pending_name`, t5);
  R.F5_kontrola_ALA = kontrola.ok ? JSON.stringify(kontrola.rows?.[0]) : kontrola.err;
  R.F5_kontrola_ALA_dolacz = (await q(`select public.dolacz_kodem('${KOD}') r`, t5)).rows?.[0]?.r?.wynik;
  const zw = await q(`update public.members set name = E'Ala\\u200b' where id = '${T5}' returning name, pending_name, char_length(name) n`, t5);
  R.F5_zero_width = zw.ok ? JSON.stringify(zw.rows?.[0]) : zw.err;
  R.F5_dolacz_po_zmianie = (await q(`select public.dolacz_kodem('${KOD}') r`, t5)).rows?.[0]?.r?.wynik;
  const dobre = await q(`update public.members set name = 'Ala B.' where id = '${T5}' returning name`, t5);
  R.F5_dobre_imie = dobre.ok ? dobre.rows?.[0]?.name : dobre.err;
  R.F5_dolacz_dobre = (await q(`select public.dolacz_kodem('${KOD}') r`, t5)).rows?.[0]?.r?.wynik;
  R.F5_w_grupie = JSON.stringify((await q(`select name, status, length(name) l from public.members where status='approved' and lower(name) like 'ala%' order by l`)).rows);
  // sam niewidoczny znak jako imię (check 1..40 po btrim przepuszcza)
  const inv = await q(`update public.members set name = E'\\u200b' where id = '${P}' returning char_length(name) n`, OWNER);
  R.F5b_imie_niewidoczne_admin = inv.ok ? 'przyjęte' : inv.err;

  // ── kontrole „trzyma” ──
  const Q = U(80); await db.exec(`insert into auth.users values ('${Q}','q@x.pl')`);
  const inv2 = await q(`insert into public.members(id, name) values ('${Q}', E'\u200b') returning status, char_length(name) n`, as(Q, 'q@x.pl'));
  R.F5c_wpis_z_niewidocznym_imieniem = inv2.ok ? JSON.stringify(inv2.rows?.[0]) : inv2.err;
  await q(`insert into public.members(id, name) values ('${Q}', 'Kuba')`, as(Q, 'q@x.pl'));   // świeże konto pending
  const st = await q(`update public.members set status='approved' where id='${Q}' returning status`, as(Q, 'q@x.pl'));
  R.K_status_sam = st.ok ? (st.rows?.length ? 'PRZESZŁO' : 'BRAK WIERSZA') : st.err.slice(0, 40);
  const db1 = await q(`update public.members set decided_by='kod grupy', role='therapist' where id='${P}' returning role`, as(P, 'p@x.pl'));
  R.K_rola_sam = db1.ok ? 'PRZESZŁO' : db1.err.slice(0, 40);
  const tl = await q(`update public.members set telefon='${tel(77)}' where id='${P}' returning telefon`, as(P, 'p@x.pl'));
  R.K_telefon_sam = tl.ok ? JSON.stringify(tl.rows?.[0]) : tl.err;
  await db.close();
  return R;
}

const R = await run(true);
const want = {
  F1_dolacz: v => v !== 'ok', F1_is_admin_po: v => v === false, F1_zmienia_kod: v => v !== 'tak',
  F3_pending_name_wstrzykniete: v => v == null || /^42501|^22023/.test(String(v)),
  F4_wpuszczona_jako: v => String(v).includes('Pola K.'),
  F5_kontrola_ALA_dolacz: v => v === 'imie_zajete',
  F5_zero_width: v => /22023/.test(String(v)), F5_dolacz_po_zmianie: v => v === 'imie_zajete',
  F5_dobre_imie: v => v === 'Ala B.', F5_dolacz_dobre: v => v === 'ok',
  F5b_imie_niewidoczne_admin: v => /22023/.test(String(v)), F5c_wpis_z_niewidocznym_imieniem: v => /22023/.test(String(v)),
  K_status_sam: v => /^42501/.test(String(v)), K_rola_sam: v => v !== 'PRZESZŁO',
};
let bad = 0;
for (const [k, ok] of Object.entries(want)) {
  const pass = ok(R[k]);
  if (!pass) bad++;
  console.log(pass ? 'OK  ' : 'BŁĄD', k.padEnd(34), String(R[k]).slice(0, 80));
}
console.log(`F2 (bez zmian w bazie, informacyjnie): dolacz=${R.F2_dolacz}`);
console.log(`${Object.keys(want).length - bad}/${Object.keys(want).length} kontroli`);
process.exit(bad ? 1 : 0);
