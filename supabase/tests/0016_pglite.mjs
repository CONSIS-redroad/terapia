// PATH: supabase/tests/0016_pglite.mjs | REQ-ID: TERAPIA-DB-16-T
// Test migracji 0016 (D043 — szyfrowanie notatek kluczem „programowym”, bez PIN-u) na PGlite (Postgres w procesie Node).
// Uruchom: cd supabase/tests && npm install && npm test   (kod wyjścia 0 = wszystko jak oczekiwano)
// Szkielet schematu z 0001/0009 (role, auth.uid(), is_member, meeting_notes z limitami 0009, purge RODO) + ATRAPA Supabase
// Vault (schemat vault: secrets + decrypted_secrets + create_secret; w Supabase sekret leży zaszyfrowany kluczem spoza bazy —
// tego atrapa nie odtwarza, to sprawdza się na żywym projekcie) + prawdziwe pgcrypto w schemacie `extensions` jak w Supabase.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sql0016 = fs.readFileSync(path.join(HERE, '../migrations/0016_szyfrowanie_notatek.sql'), 'utf8');
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b', ADM = '00000000-0000-0000-0000-0000000000ad';
const D = '00000000-0000-0000-0000-00000000000d', P = '00000000-0000-0000-0000-0000000000ff';   // D — bez klucza; P — czeka na akceptację
const M1 = '11111111-1111-1111-1111-111111111111', M2 = '22222222-2222-2222-2222-222222222222';
const OBCY = 'aaaaaaaa-0000-4000-8000-000000000002';

const BASE = `
create role anon; create role authenticated; create role service_role;
-- Jak w Supabase (adwersarz O2): nowe tabele i funkcje w public dostają DOMYŚLNIE wszystkie prawa dla anon/authenticated —
-- migracja musi je jawnie odebrać (bez tego test praw przechodził „za darmo”).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema extensions; create extension pgcrypto schema extensions;
create schema vault;
create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text not null, created_at timestamptz default now());
create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret, created_at from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid
  language sql as $$ insert into vault.secrets(name, description, secret) values (new_name, new_description, new_secret) returning id $$;
revoke all on schema vault from public;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email', current_setting('test.email', true)) $$;
grant usage on schema auth, public, extensions to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
create table public.admins(email text primary key);
create function public.jwt_email() returns text language sql stable set search_path='' as $$ select lower(coalesce(auth.jwt()->>'email','')) $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.admins a where a.email=public.jwt_email() and public.jwt_email()<>'') $$;
create table public.members(id uuid primary key references auth.users(id) on delete cascade, status text not null default 'approved');
create function public.is_member() returns boolean language sql stable security definer set search_path='' as $$ select public.is_admin() or exists(select 1 from public.members m where m.id=auth.uid() and m.status='approved') $$;
create table public.meetings(id uuid primary key);
create function public.touch_updated_at() returns trigger language plpgsql set search_path='' as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
create table public.meeting_notes (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  member_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  note text not null default '' check (char_length(note) <= 20000),
  updated_at timestamptz not null default now(), primary key (meeting_id, member_id));
create trigger meeting_notes_touch before insert or update on public.meeting_notes for each row execute function public.touch_updated_at();
alter table public.meeting_notes enable row level security;
create policy notes_own on public.meeting_notes for all to authenticated using (member_id = auth.uid() and public.is_member()) with check (member_id = auth.uid() and public.is_member());
create function public.member_notes_purge() returns trigger language plpgsql security definer set search_path='' as $$
begin if tg_op='DELETE' then delete from public.meeting_notes where member_id=old.id; return old; end if;
 if new.status in ('removed','blocked') and new.status is distinct from old.status then delete from public.meeting_notes where member_id=new.id; end if; return new; end $$;
create trigger members_notes_purge_upd after update of status on public.members for each row execute function public.member_notes_purge();
create trigger members_notes_purge_del after delete on public.members for each row execute function public.member_notes_purge();
grant select, insert, update, delete on public.meeting_notes to authenticated;
grant select on public.members, public.meetings to authenticated;
insert into auth.users values ('${A}'),('${B}'),('${ADM}'),('${D}'),('${P}');
insert into public.members(id) values ('${A}'),('${B}'),('${D}'); insert into public.members(id, status) values ('${P}', 'pending');
insert into public.admins values ('adm@x.pl');
insert into public.meetings values ('${M1}'),('${M2}');
`;

let fails = 0, n = 0;
async function mk(extra) { const db = new PGlite({ extensions: { pgcrypto } }); await db.exec(BASE + extra); return db; }
/** expect: 'ok' | kod błędu ('42501') | fragment komunikatu; check(rows) — dodatkowy warunek na wynik. Zwraca wiersze. */
function runner(db) {
  return async (label, q, expect, { role, uid = '', email = '', check } = {}) => {
    n++;
    let got, rows;
    try {
      const pre = role ? `select set_config('test.uid','${uid}',false), set_config('test.email','${email}',false); set role ${role}; ` : '';
      const r = await db.exec(pre + q);
      if (role) await db.exec('reset role');
      rows = r.filter(z => z.fields?.length && !z.fields.some(f => f.name === 'set_config')).pop()?.rows ?? [];
      got = 'ok';
    } catch (e) {
      try { await db.exec('rollback'); } catch { /* brak transakcji */ }
      try { await db.exec('reset role'); } catch { /* */ }
      got = `${e.code} ${e.message}`;
    }
    const pass = expect === 'ok' ? got === 'ok' && (!check || check(rows)) : got !== 'ok' && got.includes(expect);
    if (!pass) fails++;
    console.log(pass ? 'PASS' : 'FAIL', label, '→', got === 'ok' ? `ok ${JSON.stringify(rows).slice(0, 120)}` : got.slice(0, 140));
    return rows;
  };
}

const CT = 'rr1:' + 'A'.repeat(300);              // poprawny format (300 % 4 = 0)
const CTT = 'rr1:' + 'B'.repeat(60);
const KEY = `select dek, dek_id::text from public.moj_klucz_notatek()`;
const b64len = s => Buffer.from(s, 'base64').length;

const db = await mk(`insert into public.meeting_notes(meeting_id,member_id,title,note) values
  ('${M1}','${A}','plain A', repeat('ż',20000)),('${M1}','${B}','plain B','tekst B'),('${M2}','${ADM}','notatka admina','x'),
  ('${M2}','${D}','rr1: pierwsze zajęcia','jawna zaczynająca się od rr1:');`);
const x = runner(db);
await x('0016 #1 na danych (20 000 znaków jawnie + jawny tytuł „rr1: …”)', sql0016, 'ok');
await x('0016 #2 idempotencja', sql0016, 'ok');
await x('Vault: dokładnie 1 klucz główny (drugi przebieg nie tworzy nowego), 64 znaki hex', `select count(*)::int c, min(char_length(secret)) l from vault.secrets where name='terapia_notatki_klucz_glowny_v1'`, 'ok',
  { check: r => r[0].c === 1 && r[0].l === 64 });
await x('constrainty po', `select conname from pg_constraint where conrelid='public.meeting_notes'::regclass and contype='c' order by 1`, 'ok',
  { check: r => r.map(z => z.conname).join() === 'meeting_notes_note_len,meeting_notes_title_len' });
await x('funkcja: SECURITY DEFINER + search_path=\'\'', `select prosecdef, proconfig from pg_proc where proname='moj_klucz_notatek'`, 'ok',
  { check: r => r[0].prosecdef === true && (r[0].proconfig ?? []).includes('search_path=""') });
await x('prawa: anon NIE, authenticated TAK wykonuje; nikt z API nie czyta note_keys', `select has_function_privilege('anon','public.moj_klucz_notatek()','execute') a,
  has_function_privilege('authenticated','public.moj_klucz_notatek()','execute') u,
  has_table_privilege('authenticated','public.note_keys','select') ks, has_table_privilege('anon','public.note_keys','select') ka`, 'ok',
  { check: r => r[0].a === false && r[0].u === true && r[0].ks === false && r[0].ka === false });

// ── klucz: tylko własny ──
await x('anon: moj_klucz_notatek() → brak prawa', KEY, '42501', { role: 'anon' });
await x('authenticated bez sesji (uid pusty) → NO_SESSION', KEY, 'NO_SESSION', { role: 'authenticated', uid: '' });
await x('P (czeka na akceptację) → NOT_MEMBER', KEY, 'NOT_MEMBER', { role: 'authenticated', uid: P });
const kA = await x('A: pierwszy raz → tworzy klucz (32 B)', KEY, 'ok', { role: 'authenticated', uid: A, check: r => r.length === 1 && b64len(r[0].dek) === 32 });
await x('A: drugi raz → TEN SAM klucz i wersja', KEY, 'ok', { role: 'authenticated', uid: A, check: r => r[0].dek === kA[0]?.dek && r[0].dek_id === kA[0]?.dek_id });
const kB = await x('B: inny klucz i inna wersja niż A', KEY, 'ok', { role: 'authenticated', uid: B, check: r => r[0].dek !== kA[0]?.dek && r[0].dek_id !== kA[0]?.dek_id });
await x('ADMIN bez wiersza members: ma własny klucz (FK do auth.users)', KEY, 'ok', { role: 'authenticated', uid: ADM, email: 'adm@x.pl', check: r => r.length === 1 && r[0].dek !== kA[0]?.dek });
await x('B: SELECT note_keys → brak prawa (nie zobaczy niczyjego bloku)', `select count(*) from public.note_keys`, '42501', { role: 'authenticated', uid: B });
await x('A: UPDATE note_keys (podmiana na cudzy) → brak prawa', `update public.note_keys set wrapped_dek = wrapped_dek`, '42501', { role: 'authenticated', uid: A });
await x('anon: SELECT note_keys → brak prawa', `select count(*) from public.note_keys`, '42501', { role: 'anon' });
await x('B: Vault (klucz główny) → brak prawa', `select count(*) from vault.decrypted_secrets`, '42501', { role: 'authenticated', uid: B });
await x('B: funkcja nie przyjmuje cudzego id (brak przeciążenia z parametrem)', `select * from public.moj_klucz_notatek('${A}')`, '42883', { role: 'authenticated', uid: B });

// ── w tabeli nie ma jawnego klucza ──
const dekAhex = kA[0] ? Buffer.from(kA[0].dek, 'base64').toString('hex') : 'brak';
await x('note_keys (jak w zrzucie bazy): blok A nie zawiera jawnego klucza A', `select position(decode('${dekAhex}','hex') in wrapped_dek) p, octet_length(wrapped_dek) l from public.note_keys where member_id='${A}'`, 'ok',
  { check: r => r[0].p === 0 && r[0].l >= 48 });
await x('blok A innym kluczem głównym → błąd odszyfrowania (sam zrzut tabeli nic nie daje)', `select extensions.pgp_sym_decrypt_bytea(wrapped_dek, repeat('0', 64)) from public.note_keys where member_id='${A}'`, 'Wrong key');
await x('kontrola: blok A prawdziwym kluczem głównym = id A ‖ klucz A', `select encode(substring(extensions.pgp_sym_decrypt_bytea(k.wrapped_dek, s.secret) from 17), 'hex') h
  from public.note_keys k, vault.secrets s where k.member_id='${A}' and s.name='terapia_notatki_klucz_glowny_v1'`, 'ok', { check: r => r[0].h === dekAhex });
await x('podmiana wiersza (postgres przepisuje blok B do A, A zapisany w zapasie)', `create table public.zapas as select wrapped_dek from public.note_keys where member_id='${A}';
  update public.note_keys set wrapped_dek=(select wrapped_dek from public.note_keys where member_id='${B}') where member_id='${A}'`, 'ok');
await x('A po podmianie → KEY_CORRUPT (nie dostaje klucza B)', KEY, 'KEY_CORRUPT', { role: 'authenticated', uid: A });
await x('naprawa: blok A z zapasu', `update public.note_keys set wrapped_dek=(select wrapped_dek from public.zapas) where member_id='${A}'; drop table public.zapas`, 'ok');
await x('kontrola: A znów dostaje SWÓJ klucz', KEY, 'ok', { role: 'authenticated', uid: A, check: r => r[0].dek === kA[0]?.dek && r[0].dek !== kB[0]?.dek });

// ── wyzwalacz: format rr1 + aktualna wersja klucza ──
const dbt = await mk(`insert into public.meeting_notes(meeting_id,member_id,title,note) values ('${M1}','${A}','plain A','jawna A'),('${M1}','${D}','rr1: moje','tekst D');`);
const t = runner(dbt);
await t('0016 (druga baza, wyzwalacz)', sql0016, 'ok');
const tA = await t('A: klucz', KEY, 'ok', { role: 'authenticated', uid: A, check: r => r.length === 1 });
const KA = tA[0]?.dek_id;
await t('A(0.15): jawny UPDATE po kluczu → odmowa', `update public.meeting_notes set note='nowy jawny' where member_id='${A}' returning 1`, 'szyfrowane', { role: 'authenticated', uid: A });
await t('A: szyfrogram bez dek_id → KEY_STALE', `update public.meeting_notes set title='${CTT}', note='${CT}' where member_id='${A}' returning 1`, 'KEY_STALE', { role: 'authenticated', uid: A });
await t('A: szyfrogram z obcą wersją → KEY_STALE', `update public.meeting_notes set title='${CTT}', note='${CT}', dek_id='${OBCY}' where member_id='${A}' returning 1`, 'KEY_STALE', { role: 'authenticated', uid: A });
const before = await t('A: migawka updated_at przed migracją', `select updated_at::text u from public.meeting_notes where member_id='${A}'`, 'ok', { role: 'authenticated', uid: A });
const U0 = before[0]?.u;
await t('migracja warunkowa (updated_at z migawki) → 1 wiersz', `update public.meeting_notes set title='${CTT}', note='${CT}', dek_id='${KA}' where member_id='${A}' and meeting_id='${M1}' and updated_at='${U0}' returning 1`,
  'ok', { role: 'authenticated', uid: A, check: r => r.length === 1 });
await t('migracja warunkowa drugi raz tą samą migawką → 0 wierszy (nic nie nadpisane)', `update public.meeting_notes set title='${CTT}', note='${CT}', dek_id='${KA}' where member_id='${A}' and meeting_id='${M1}' and updated_at='${U0}' returning 1`,
  'ok', { role: 'authenticated', uid: A, check: r => r.length === 0 });
await t('A(0.15): szyfrogram + doklejone "ok" → odmowa', `update public.meeting_notes set note='${CT}ok' where member_id='${A}' returning 1`, 'szyfrowane', { role: 'authenticated', uid: A });
await t('A(0.15): tytuł-szyfrogram ucięty do 202 zn. → odmowa', `update public.meeting_notes set title='${('rr1:' + 'B'.repeat(500)).slice(0, 202)}' where member_id='${A}' returning 1`, 'szyfrowane', { role: 'authenticated', uid: A });
await t('A: czyści pola do pustych (dozwolone)', `update public.meeting_notes set title='', note='' where member_id='${A}' returning 1`, 'ok', { role: 'authenticated', uid: A });
await t('D(bez klucza): jawny tytuł „rr1: inne” = jawny', `update public.meeting_notes set title='rr1: inne' where member_id='${D}' returning 1`, 'ok', { role: 'authenticated', uid: D });
await t('D(bez klucza): szyfrogram → KEY_STALE', `update public.meeting_notes set note='${CT}' where member_id='${D}' returning 1`, 'KEY_STALE', { role: 'authenticated', uid: D });
const tD = await t('D: pobiera klucz', KEY, 'ok', { role: 'authenticated', uid: D });
await t('D: szyfrogram aktualną wersją → OK', `update public.meeting_notes set title='${CTT}', note='${CT}', dek_id='${tD[0]?.dek_id}' where member_id='${D}' returning 1`, 'ok', { role: 'authenticated', uid: D, check: r => r.length === 1 });
await t('nowy klucz (np. ręczna wymiana przez admina: delete note_keys D) — postgres', `delete from public.note_keys where member_id='${D}'`, 'ok');
await t('D: nowy klucz ma NOWĄ wersję', KEY, 'ok', { role: 'authenticated', uid: D, check: r => r[0].dek_id !== tD[0]?.dek_id && r[0].dek !== tD[0]?.dek });
await t('D (stara karta): zapis starą wersją → KEY_STALE', `update public.meeting_notes set note='${CT}', dek_id='${tD[0]?.dek_id}' where member_id='${D}' returning 1`, 'KEY_STALE', { role: 'authenticated', uid: D });
await t('RODO: A removed → klucz i notatki znikają', `update public.members set status='removed' where id='${A}'; select (select count(*)::int from public.note_keys where member_id='${A}') k, (select count(*)::int from public.meeting_notes where member_id='${A}') n`,
  'ok', { check: r => r[0].k === 0 && r[0].n === 0 });
await t('A po usunięciu: klucza już nie dostanie (NOT_MEMBER)', KEY, 'NOT_MEMBER', { role: 'authenticated', uid: A });
await t('brak klucza głównego w Vault → NO_MASTER_KEY (nowy klucz się nie tworzy)', `update vault.secrets set name='odlozony' where name='terapia_notatki_klucz_glowny_v1'`, 'ok');
await t('B bez klucza przy braku klucza głównego → NO_MASTER_KEY', KEY, 'NO_MASTER_KEY', { role: 'authenticated', uid: B });
await t('B: nic nie powstało w note_keys (postgres)', `select count(*)::int c from public.note_keys where member_id='${B}'`, 'ok', { check: r => r[0].c === 0 });

console.log('--- osobna baza: wyścig dwóch kart, DELETE z members, upsert bez dek_id (adwersarz O4) ---');
const dbr = await mk(`insert into public.meeting_notes(meeting_id,member_id,title,note) values ('${M1}','${A}','plain','x');`);
const w = runner(dbr);
await w('0016 (trzecia baza)', sql0016, 'ok');
// S3: druga karta wstawia wiersz MIĘDZY „nie ma klucza” a INSERT tej karty (PGlite ma jedno połączenie — wyścig odtwarza
// wyzwalacz testowy, który przy pierwszym INSERT dla D wstawia najpierw „klucz drugiej karty” o znanej treści).
const RIVAL = Buffer.alloc(32, 7).toString('hex');
await w('S3: przygotowanie wyścigu (wyzwalacz testowy)', `create table public.s3_flag(on_ boolean); insert into public.s3_flag values (true);
  create function public.s3_rival() returns trigger language plpgsql as $$
  begin
    if new.member_id = '${D}' and (select on_ from public.s3_flag) then
      update public.s3_flag set on_ = false;
      insert into public.note_keys(member_id, wrapped_dek, master_ver)
        select '${D}', extensions.pgp_sym_encrypt_bytea(uuid_send('${D}'::uuid) || decode('${RIVAL}','hex'), s.secret, 'cipher-algo=aes256, compress-algo=0'), 1
        from vault.secrets s where s.name = 'terapia_notatki_klucz_glowny_v1';
    end if;
    return new;
  end $$;
  create trigger s3_rival before insert on public.note_keys for each row execute function public.s3_rival();`, 'ok');
const s3a = await w('S3: karta 1 przegrywa wyścig → dostaje klucz z bazy (karty 2), nie własny wylosowany', KEY, 'ok',
  { role: 'authenticated', uid: D, check: r => r.length === 1 && Buffer.from(r[0].dek, 'base64').toString('hex') === RIVAL });
await w('S3: karta 2 (kolejne wołanie) — TEN SAM klucz i wersja; w bazie 1 wiersz', `${KEY}`, 'ok',
  { role: 'authenticated', uid: D, check: r => r[0].dek === s3a[0]?.dek && r[0].dek_id === s3a[0]?.dek_id });
await w('S3: kontrola — dokładnie jeden wiersz klucza D', `select count(*)::int c from public.note_keys where member_id='${D}'`, 'ok', { check: r => r[0].c === 1 });
// kontrola negatywna (adw_wipe_note): karta w trybie jawnym wysyła upsert z szyfrogramem w tytule, pustą treścią i BEZ dek_id
const wA = await w('A: klucz', KEY, 'ok', { role: 'authenticated', uid: A });
const CTt = 'rr1:' + 'Q'.repeat(40), CTn = 'rr1:' + 'Z'.repeat(400);
await w('A: zaszyfrowana notatka aktualną wersją', `update public.meeting_notes set title='${CTt}', note='${CTn}', dek_id='${wA[0]?.dek_id}' where member_id='${A}' returning 1`, 'ok',
  { role: 'authenticated', uid: A, check: r => r.length === 1 });
await w('upsert bez dek_id (szyfrogram w tytule, pusta treść) → KEY_STALE, treść nie wymazana', `insert into public.meeting_notes(meeting_id,member_id,title,note) values ('${M1}','${A}','${CTt}','')
  on conflict (meeting_id,member_id) do update set title=excluded.title, note=excluded.note returning 1`, 'KEY_STALE', { role: 'authenticated', uid: A });
await w('kontrola: treść A dalej w bazie', `select char_length(note) l from public.meeting_notes where member_id='${A}'`, 'ok', { check: r => r[0].l === CTn.length });
await w('S6: DELETE z members (nie zmiana statusu) → klucz i notatki A znikają', `delete from public.members where id='${A}'; select (select count(*)::int from public.note_keys where member_id='${A}') k, (select count(*)::int from public.meeting_notes where member_id='${A}') n`,
  'ok', { check: r => r[0].k === 0 && r[0].n === 0 });
await w('S6 kontrola: klucz D (nieusuniętego) zostaje', `select count(*)::int c from public.note_keys where member_id='${D}'`, 'ok', { check: r => r[0].c === 1 });

console.log('--- osobna baza: jawny tytuł > 200 (nie powinno być) → czytelny komunikat, nic nie zostaje ---');
const db3 = await mk(`alter table public.meeting_notes drop constraint meeting_notes_title_check; insert into public.meeting_notes(meeting_id,member_id,title,note) values ('${M1}','${B}', repeat('x', 250),'x');`);
const y = runner(db3);
await y('0016 na takich danych → bezpiecznik', sql0016, 'nie mieści się');
await y('note_keys nie powstało, klucz główny też nie (wycofane czysto)', `select to_regclass('public.note_keys')::text t, (select count(*)::int from vault.secrets) s`, 'ok', { check: r => r[0].t === null && r[0].s === 0 });

console.log('--- osobna baza: wcześniejszy wariant z PIN-em (note_keys z kolumną salt) → odmowa ---');
const db4 = await mk(`create table public.note_keys(member_id uuid primary key, wrapped_dek text, salt text, iter int);`);
const z = runner(db4);
await z('0016 na bazie z wariantem PIN → czytelna odmowa', sql0016, 'wariantu PIN');

console.log(`\n${n - fails}/${n} PASS`);
process.exit(fails ? 1 : 0);
