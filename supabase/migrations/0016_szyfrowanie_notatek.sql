-- PATH: supabase/migrations/0016_szyfrowanie_notatek.sql | REQ-ID: TERAPIA-DB-16
-- Bartek 20.11.2026: „Terapia — dane osobowe, notatki szyfruj” + doprecyzowanie „dane kodowane nie przez PIN, tylko
-- programowo” (D043, zastępuje wariant z PIN-em z D042 — tamten nigdy nie był wgrany).
-- Prywatne notatki do zajęć (meeting_notes, 0009) szyfruje PRZEGLĄDARKA — baza dostaje wyłącznie szyfrogram
-- „rr1:<Base64(IV12 || AES-256-GCM + znacznik)>” (AAD = osoba + zajęcia + pole). Uczestnik niczego nie wpisuje ani nie pamięta.
--   (0) KLUCZ GŁÓWNY w Supabase Vault (`vault.secrets`, nazwa `terapia_notatki_klucz_glowny_v1`): 32 losowe bajty wygenerowane
--       TU, w bazie — nigdy w repo, w pliku ani w czacie. Vault trzyma go zaszyfrowanego kluczem spoza bazy, więc zrzut/backup
--       bazy zawiera tylko jego szyfrogram.
--   (a) note_keys — klucz notatek osoby (DEK, 32 losowe bajty) ZAWINIĘTY kluczem głównym (pgcrypto, OpenPGP AES-256 z MDC);
--       w zawiniętym bloku jest też id osoby (16 B) — podmiana wiersza na cudzy daje błąd, nie cudzy klucz. Tabela BEZ
--       uprawnień dla anon/authenticated (i bez polityk RLS): czyta ją wyłącznie funkcja (c). dek_id = wersja klucza.
--   (b) meeting_notes: kolumna dek_id; limity rozróżniają jawny tekst (jak w 0009: tytuł ≤ 200, treść ≤ 20 000 znaków) od
--       szyfrogramu (tytuł ≤ 1 200, treść ≤ 110 000). Szyfrogram = PEŁNY format: „rr1:” + Base64 (długość podzielna przez 4,
--       ≥ 40 znaków po prefiksie) — ta sama reguła co isEncrypted() w aplikacji. Jawny tekst „rr1: …” jest JAWNY.
--   (c) moj_klucz_notatek() — SECURITY DEFINER: zwraca DEK WYŁĄCZNIE zalogowanej osoby (auth.uid(), członek grupy albo admin),
--       tworzy go przy pierwszym wołaniu. Brak parametru = brak drogi do cudzego klucza. anon/public bez prawa wykonania.
--   (d) wyzwalacz meeting_notes_require_enc: szyfrogram musi nieść dek_id AKTUALNEGO klucza (inaczej KEY_STALE — aplikacja
--       pobiera klucz od nowa i ponawia zapis); gdy osoba MA klucz, baza odrzuca treść, która nie jest pełnym szyfrogramem
--       (stara PWA 0.15 zapisująca jawnie / doklejająca tekst). Kasowanie (DELETE) bez zmian.
--   (e) RODO: member_notes_purge (0009) kasuje także klucz osoby (removed / blocked / DELETE z members).
-- Czego to NIE chroni (D043, uczciwie): kto ma pełny dostęp administratora do projektu Supabase (SQL jako postgres, panel),
-- może odczytać klucz główny z Vault albo wywołać funkcję jako dowolna osoba; przejęta sesja uczestnika = jego notatki.
-- Stare JAWNE notatki NIE są tu ruszane (pgcrypto nie robi AES-GCM z naszym AAD) — aplikacja szyfruje je sama przy pierwszym
-- wczytaniu przez właściciela (zapis WARUNKOWY po updated_at). Nic nie jest kasowane.
-- Wymaga: rozszerzeń `pgcrypto` (schemat `extensions`) i `supabase_vault` — w Supabase włączone domyślnie (sprawdź przed wgraniem).
-- Idempotentne. Próba: begin; <ta treść bez begin/commit>; raise exception … (rollback). Test: supabase/tests/0016_pglite.mjs.

begin;

-- Bezpiecznik: wcześniejszy wariant 0016 z PIN-em (note_keys z kolumną salt) nigdzie nie powinien być wgrany.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'note_keys' and column_name = 'salt') then
    raise exception '0016 przerwana: w bazie jest note_keys z wariantu PIN (D042). Usuń ją świadomie przed wgraniem D043.';
  end if;
end $$;

-- ───────────────────────── (0) klucz główny w Vault (tworzony raz, wartość nie opuszcza bazy) ─────────────────────────
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'terapia_notatki_klucz_glowny_v1') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'terapia_notatki_klucz_glowny_v1',
      'D043: klucz główny notatek TERAPII — zawija klucze notatek osób (public.note_keys). Nie kasować: bez niego notatki przepadają.');
  end if;
end $$;

-- ───────────────────────── (a) zawinięte klucze notatek ─────────────────────────
create table if not exists public.note_keys (
  member_id uuid primary key references auth.users (id) on delete cascade,
  wrapped_dek bytea not null check (octet_length(wrapped_dek) between 48 and 1024),
  master_ver smallint not null default 1 check (master_ver >= 1),
  dek_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
comment on table public.note_keys is
  'D043: klucz notatek osoby (AES-256) zawinięty kluczem głównym z Vault. Czyta tylko moj_klucz_notatek(); anon/authenticated bez dostępu.';
comment on column public.note_keys.dek_id is
  'D043: wersja klucza notatek — zapis szyfrogramu musi ją nieść (wyzwalacz); nowy klucz = nowe dek_id → KEY_STALE na starych kartach.';
comment on column public.note_keys.master_ver is
  'D043: którym kluczem głównym zawinięto (Vault: terapia_notatki_klucz_glowny_v<master_ver>) — pod przyszłą rotację.';

alter table public.note_keys enable row level security;   -- bez polityk: przez API nie widać ani jednego wiersza

-- ───────────────────────── (b) dek_id + limity: jawny tekst ≠ szyfrogram ─────────────────────────
alter table public.meeting_notes add column if not exists dek_id uuid;
comment on column public.meeting_notes.dek_id is 'D043: wersja klucza (note_keys.dek_id), którym zaszyfrowano notatkę; null = jawna sprzed szyfrowania.';

-- Zdejmij stare limity z 0009 (nazwy nadane automatycznie — szukamy po treści warunku) i własne przy ponownym przebiegu.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.meeting_notes'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) ilike '%char_length(title)%' or pg_get_constraintdef(oid) ilike '%char_length(note)%')
  loop
    execute format('alter table public.meeting_notes drop constraint %I', c.conname);
  end loop;
end $$;

-- Bezpiecznik: wiersz, który nie zmieści się w żadnym z limitów, zatrzymuje migrację CZYTELNYM komunikatem (nie surowym 23514).
do $$
declare n int;
begin
  select count(*) into n from public.meeting_notes m
  where not (case when m.title ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(m.title) >= 44 and (char_length(m.title) - 4) % 4 = 0
                  then char_length(m.title) <= 1200 else char_length(m.title) <= 200 end)
     or not (case when m.note ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(m.note) >= 44 and (char_length(m.note) - 4) % 4 = 0
                  then char_length(m.note) <= 110000 else char_length(m.note) <= 20000 end);
  if n > 0 then
    raise exception '0016 przerwana: % notatek nie mieści się w limitach (jawny tytuł > 200 / treść > 20 000 znaków). Sprawdź je przed ponowną próbą.', n;
  end if;
end $$;

alter table public.meeting_notes add constraint meeting_notes_title_len check (
  case when title ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(title) >= 44 and (char_length(title) - 4) % 4 = 0
       then char_length(title) <= 1200 else char_length(title) <= 200 end);
alter table public.meeting_notes add constraint meeting_notes_note_len check (
  case when note ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(note) >= 44 and (char_length(note) - 4) % 4 = 0
       then char_length(note) <= 110000 else char_length(note) <= 20000 end);

-- ───────────────────────── (c) MÓJ klucz notatek (tylko auth.uid(), tworzony przy pierwszym wołaniu) ─────────────────────────
create or replace function public.moj_klucz_notatek()
returns table (dek text, dek_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ver smallint := 1;                -- bieżąca wersja klucza głównego dla NOWYCH kluczy
  master text;
  w bytea;
  k uuid;
  v smallint;
  raw bytea;
begin
  if me is null then
    raise exception 'NO_SESSION: brak zalogowanej osoby' using errcode = '42501';
  end if;
  if not public.is_member() then
    raise exception 'NOT_MEMBER: notatki ma tylko członek grupy' using errcode = '42501';
  end if;

  select n.wrapped_dek, n.dek_id, n.master_ver into w, k, v from public.note_keys n where n.member_id = me;
  if not found then
    select s.decrypted_secret into master from vault.decrypted_secrets s where s.name = 'terapia_notatki_klucz_glowny_v' || ver;
    if master is null or char_length(master) < 64 then
      raise exception 'NO_MASTER_KEY: brak klucza głównego notatek w Vault' using errcode = 'P0001';
    end if;
    -- zawinięty blok = id osoby (16 B) ‖ DEK (32 B); compress-algo=0 — nic do kompresji, mniej kodu po drodze
    insert into public.note_keys (member_id, wrapped_dek, master_ver)
      values (me, extensions.pgp_sym_encrypt_bytea(uuid_send(me) || extensions.gen_random_bytes(32), master,
                                                   'cipher-algo=aes256, compress-algo=0'), ver)
      on conflict (member_id) do nothing;                   -- dwie karty naraz: wygrywa pierwsza, druga czyta jej klucz
    select n.wrapped_dek, n.dek_id, n.master_ver into w, k, v from public.note_keys n where n.member_id = me;
  end if;

  if master is null or v <> ver then
    select s.decrypted_secret into master from vault.decrypted_secrets s where s.name = 'terapia_notatki_klucz_glowny_v' || v;
    if master is null then
      raise exception 'NO_MASTER_KEY: brak klucza głównego notatek v% w Vault', v using errcode = 'P0001';
    end if;
  end if;

  raw := extensions.pgp_sym_decrypt_bytea(w, master);
  if octet_length(raw) <> 48 or substring(raw from 1 for 16) <> uuid_send(me) then
    raise exception 'KEY_CORRUPT: klucz notatek nie należy do tej osoby' using errcode = 'P0001';
  end if;
  dek := encode(substring(raw from 17 for 32), 'base64');
  dek_id := k;
  return next;
end $$;
comment on function public.moj_klucz_notatek() is
  'D043: klucz notatek WYŁĄCZNIE zalogowanej osoby (Base64 32 B + wersja). Tworzy przy pierwszym wołaniu. Bez parametrów — brak drogi do cudzego.';

-- ───────────────────────── (d) szyfrogram tylko aktualnym kluczem; po kluczu — tylko szyfrogram ─────────────────────────
-- SECURITY DEFINER: authenticated nie ma prawa do note_keys, a wyzwalacz musi znać WERSJĘ klucza osoby (tylko dek_id, nie klucz).
create or replace function public.meeting_notes_require_enc() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  k uuid;
  enc_t boolean;
  enc_n boolean;
begin
  enc_t := new.title ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(new.title) >= 44 and (char_length(new.title) - 4) % 4 = 0;
  enc_n := new.note ~ '^rr1:[A-Za-z0-9+/]+={0,2}$' and char_length(new.note) >= 44 and (char_length(new.note) - 4) % 4 = 0;
  select n.dek_id into k from public.note_keys n where n.member_id = new.member_id;
  if (enc_t or enc_n) and (k is null or new.dek_id is distinct from k) then
    raise exception 'KEY_STALE: Klucz notatek zmienił się — aplikacja pobierze go ponownie.'
      using errcode = '22023';
  end if;
  if k is not null and ((new.title <> '' and not enc_t) or (new.note <> '' and not enc_n)) then
    raise exception 'Notatki są szyfrowane — odśwież aplikację (stara wersja próbowała zapisać jawnie).'
      using errcode = '22023';
  end if;
  return new;
end $$;

drop trigger if exists meeting_notes_require_enc on public.meeting_notes;
create trigger meeting_notes_require_enc before insert or update on public.meeting_notes
  for each row execute function public.meeting_notes_require_enc();

-- ───────────────────────── (e) RODO: klucz znika razem z notatkami ─────────────────────────
create or replace function public.member_notes_purge() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.meeting_notes where member_id = old.id;
    delete from public.note_keys where member_id = old.id;
    return old;
  end if;
  if new.status in ('removed', 'blocked') and new.status is distinct from old.status then
    delete from public.meeting_notes where member_id = new.id;
    delete from public.note_keys where member_id = new.id;
  end if;
  return new;
end $$;

-- ───────────────────────── GRANT (jawnie; anon = nic, authenticated = tylko własny klucz przez funkcję) ─────────────────────────
revoke all on public.note_keys from public, anon, authenticated;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;   -- TRUNCATE omija RLS (0006)
revoke execute on function public.moj_klucz_notatek() from public, anon;
grant execute on function public.moj_klucz_notatek() to authenticated;
revoke execute on function public.meeting_notes_require_enc() from public, anon, authenticated;
revoke execute on function public.member_notes_purge() from public, anon, authenticated;

commit;

-- Kontrola po wgraniu (ręcznie, nie część migracji):
--   select name, created_at from vault.secrets where name like 'terapia_notatki_klucz_glowny_%';      -- 1 wiersz, BEZ wartości
--   select has_table_privilege('authenticated', 'public.note_keys', 'select');                        -- false
--   select has_function_privilege('anon', 'public.moj_klucz_notatek()', 'execute');                   -- false
--   select conname from pg_constraint where conrelid = 'public.meeting_notes'::regclass and contype = 'c';
--                                                                     -- meeting_notes_title_len, meeting_notes_note_len
--   select count(*) filter (where dek_id is not null) as zaszyfrowane,
--          count(*) filter (where dek_id is null and (title <> '' or note <> '')) as jawne
--     from public.meeting_notes;   -- „jawne” spada do 0, gdy każdy właściciel raz otworzy notatki w 0.16
--   Test w transakcji jako użytkownik (set local role authenticated + request.jwt.claims): moj_klucz_notatek() zwraca 1 wiersz,
--   drugi raz ten sam dek; jako inna osoba — inny dek; jawny INSERT po kluczu → 22023; szyfrogram z obcym dek_id → KEY_STALE.
--   Doradca bezpieczeństwa: GET /v1/projects/<ref>/advisors/security (spodziewany WARN „security definer” dla moj_klucz_notatek).
