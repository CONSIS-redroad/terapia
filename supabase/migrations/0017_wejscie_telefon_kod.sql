-- PATH: supabase/migrations/0017_wejscie_telefon_kod.sql | REQ-ID: TERAPIA-DB-17
-- Wejście numerem telefonu z BIAŁEJ LISTY + 5-cyfrowy kod grupy (D044). Prowadzący 02.12.2026: „grupa nie chce udostępniać
-- maili — PIN 5-cyfrowy ważny do wtorku, nr tel + PIN, potem imię i hasło; mail opcjonalny, bez niego nie pomożemy z hasłem”;
-- 18:41: „numery to biała lista w Supabase, jak invites dla maili — wchodzi tylko numer z listy ORAZ dobry, ważny kod”;
-- 18:42: „numer z listy = jedno założenie konta; admin może zwolnić numer, usuwając stare konto w tej samej operacji”.
-- Poprawki po adwersarzu 02.12 (F1–F5): numer PRZYPIĘTY do członkostwa, próby liczone PO NUMERZE, próg globalny niezależny
-- od listy, blokada konta = blokada numeru, zwolnienie numeru zwraca konta do skasowania plików.
--
-- Jak to działa:
--   * konto telefoniczne = zwykłe konto Supabase e-mail + hasło z adresem SYNTETYCZNYM `tel48XXXXXXXXX@terapia.invalid`
--     (domena .invalid zarezerwowana w RFC 2606/6761 — nikt jej nie posiada, nie ma Google ani poczty; adres nigdy nie dostaje
--     maili). Bez SMS (brak dostawcy).
--   * numer przypina baza przy pierwszym wpisie do grupy: `members.telefon` = numer z tokenu, potem nie do zmiany, unikalny
--     (jeden numer = jedno członkostwo). Zmianę adresu konta Z i NA `@terapia.invalid` blokuje wyzwalacz na auth.users
--     (F1/F4: inaczej `updateUser({email})` przy autoconfirm zwalniał numer i dawał nowe próby / Google podszywał się pod numer).
--   * wpuszcza SAMA RPC `dolacz_kodem` (wołana przez zalogowanego, konto pending): numer przypięty do członkostwa jest na liście
--     `phone_invites`, nie zablokowany i nieużyty ORAZ kod grupy dobry i ważny → approved, decided_by = 'kod grupy'.
--     Numer spoza listy i zły kod = TA SAMA odpowiedź (`nie_pasuje`) i TE SAME liczniki — z odpowiedzi ani ze stanu kodu
--     nie da się wyczytać, czy numer jest na liście grupy terapeutycznej (F2). Zużycie numeru = warunkowy UPDATE + unikalne used_by.
--   * próby: 5 nieudanych NA NUMER na dany kod (bez względu na liczbę kont i na listę) → `zablokowane`, czeka na admina;
--     kod sam się wyłącza po 100 nieudanych próbach od ustawienia (wszystkie numery liczone tak samo). Atakujący musi znać
--     numer z listy bez konta: ≤ 5 prób na numer i ≤ 100 łącznie → szansa ≤ 0,1 % na kod. Obcy, żeby wyłączyć grupie kod,
--     musi założyć ≥ 20 kont (limit rejestracji Supabase na IP) — admin widzi to w panelu i ustawia nowy kod.
--   * blokada / usunięcie osoby przez admina oznacza jej numer na liście jako zablokowany (F3) — nowe konto na ten numer
--     nie wejdzie kodem; odblokowuje „Przywróć” albo „Zwolnij numer”.
--   * Google bez zaproszenia i konta e-mail + hasło NIE wchodzą kodem (D044): wpuszcza zaproszenie (Google) albo admin.
--   * baza trzyma tylko SKRÓT kodu (pgcrypto bcrypt), datę „ważny do” (włącznie, czas polski) i przełącznik. Tabele kodu
--     bez polityk i bez praw dla anon/authenticated; `phone_invites` czyta i zmienia tylko admin (RLS).
--   * „Zwolnij numer” (tylko właściciel — kasowanie osób, D037): w JEDNEJ transakcji usuwa konto logowania tego numeru
--     (auth.users → kaskadą członkostwo i notatki), czyści used_by i blokadę; zwraca id usuniętych kont — panel kasuje
--     ich pliki z bucketu (`group-files/<id>/…`) przez Storage API (F5; bezpośredni DELETE ze storage.objects Supabase blokuje).
--   * e-mail kontaktowy (opcjonalny) = kolumna members.kontakt_email (widzi sam użytkownik i admin; NIE jest adresem konta —
--     przy mailer_autoconfirm adres konta = Google dołączyłby się do konta z hasłem, pułapka z 0010).
-- Niezależna od 0016 (szyfrowanie notatek) — inne obiekty; kolejność wgrania dowolna. Idempotentna.

begin;

create extension if not exists pgcrypto with schema extensions;

-- ───────── numer z tokenu: tylko adres syntetyczny daje numer ─────────
create or replace function public.jwt_telefon() returns text
language sql stable set search_path = '' as $$
  select substring(public.jwt_email() from '^tel(48[1-9][0-9]{8})@terapia\.invalid$')
$$;

-- ───────── członkostwo: e-mail kontaktowy + przypięty numer ─────────
alter table public.members add column if not exists kontakt_email text
  check (kontakt_email is null or (char_length(kontakt_email) <= 254 and kontakt_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));
alter table public.members add column if not exists telefon text check (telefon is null or telefon ~ '^48[1-9][0-9]{8}$');
create unique index if not exists members_telefon_unique on public.members (telefon) where telefon is not null;

-- ───────── kod grupy (jeden wiersz) + próby ─────────
create table if not exists public.kod_grupy (
  id smallint primary key default 1 check (id = 1),
  hash text,                                   -- extensions.crypt(kod, gen_salt('bf', 8)); sam kod nigdzie nie leży
  wazny_do date,                               -- włącznie, dzień w czasie polskim
  aktywny boolean not null default false,
  ustawiony_at timestamptz,
  ustawil text,
  wylaczony_at timestamptz,
  wylaczony_powod text
);
insert into public.kod_grupy (id) values (1) on conflict do nothing;

create table if not exists public.kod_grupy_proby (
  id bigint generated always as identity primary key,
  phone text not null,                          -- liczymy PO NUMERZE (konto można mieć nowe, numer nie)
  member_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now(),
  trafiony boolean not null
);
create index if not exists kod_grupy_proby_phone on public.kod_grupy_proby (phone, at);
create index if not exists kod_grupy_proby_at on public.kod_grupy_proby (at);

alter table public.kod_grupy enable row level security;         -- bez polityk: przez API ani wiersza
alter table public.kod_grupy_proby enable row level security;
revoke all on public.kod_grupy, public.kod_grupy_proby from public, anon, authenticated;
revoke all on sequence public.kod_grupy_proby_id_seq from public, anon, authenticated;

-- ───────── biała lista numerów (jak `invites` dla maili) ─────────
create table if not exists public.phone_invites (
  phone text primary key check (phone ~ '^48[1-9][0-9]{8}$'),     -- znormalizowany: 48 + 9 cyfr
  label text not null default '' check (char_length(label) <= 40), -- podpis roboczy dla admina (np. imię)
  added_by text,
  added_at timestamptz not null default now(),
  used_by uuid unique references auth.users (id) on delete set null,
  used_at timestamptz,
  zablokowany boolean not null default false                      -- osoba z tym numerem zablokowana/usunięta przez admina
);
alter table public.phone_invites enable row level security;
revoke all on public.phone_invites from public, anon, authenticated;
grant select, insert, update, delete on public.phone_invites to authenticated;
drop policy if exists phone_invites_admin_all on public.phone_invites;
create policy phone_invites_admin_all on public.phone_invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ───────── admin z kontem TELEFONICZNYM (prowadzący 02.12 20:07: współprowadząca wchodzi numerem + kodem) ─────────
-- Rejestracja jest otwarta (D025), więc sam adres `tel…@terapia.invalid` w tokenie niczego nie dowodzi — ktoś znający numer
-- mógłby założyć konto na ten adres i z wpisem w `admins` od razu zostać adminem. Adres syntetyczny daje admina TYLKO,
-- gdy numer jest zużyty przez TO konto (used_by: wejście przez listę + kod albo przypięcie przez admina).
-- Adresy zwykłe (Google / e-mail) — bez zmian względem 0001/0012.
create or replace function public.jwt_email_zaufany() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.jwt_email() !~ '@terapia\.invalid$'
      or exists (select 1 from public.phone_invites i
                  where i.used_by = auth.uid() and 'tel' || i.phone || '@terapia.invalid' = public.jwt_email())
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '')
     and public.jwt_email_zaufany()
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.email = public.jwt_email() and public.jwt_email() <> '' and a.can_wipe)
     and public.jwt_email_zaufany()
$$;
revoke execute on function public.jwt_email_zaufany() from public, anon;
grant execute on function public.jwt_email_zaufany(), public.is_admin(), public.is_owner() to authenticated;

-- kto dodał i kto użył ustawia baza; admin z formularza zmienia podpis i blokadę
create or replace function public.phone_invites_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.added_by := coalesce(nullif(public.jwt_email(), ''), 'SQL'); new.added_at := now();
    if current_setting('terapia.telefon_sys', true) is distinct from 'on' then
      new.used_by := null; new.used_at := null;
    end if;
  elsif current_setting('terapia.telefon_sys', true) = 'on'
     -- ON DELETE SET NULL po usunięciu konta (np. w panelu Supabase) — numer wraca do puli
     or (new.used_by is null and old.used_by is not null and not exists (select 1 from auth.users u where u.id = old.used_by)) then
    new.phone := old.phone; new.added_by := old.added_by; new.added_at := old.added_at;
    if new.used_by is null then new.used_at := null; end if;
  else
    new.phone := old.phone; new.added_by := old.added_by; new.added_at := old.added_at;
    new.used_by := old.used_by; new.used_at := old.used_at;
  end if;
  new.label := btrim(new.label);
  return new;
end $$;
revoke execute on function public.phone_invites_guard() from public, anon, authenticated;
drop trigger if exists phone_invites_guard on public.phone_invites;
create trigger phone_invites_guard before insert or update on public.phone_invites
  for each row execute function public.phone_invites_guard();

-- ───────── F1/F4: adres konta z numerem jest stały ─────────
-- `updateUser({email})` przy autoconfirm zmienia auth.users.email od razu. Zmiana Z adresu syntetycznego zwalniała numer
-- (nowe konto = nowe próby), NA adres syntetyczny pozwalała Google podszyć się pod numer. Wyzwalacz odrzuca obie;
-- GoTrue odpowie błędem bazy („Database error updating user”). Usunięcie konta (zwolnij_numer, panel) działa normalnie.
create or replace function public.auth_users_telefon_staly() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email
     and (coalesce(old.email, '') ~* '@terapia\.invalid$' or coalesce(new.email, '') ~* '@terapia\.invalid$') then
    raise exception 'Adresu konta z numerem telefonu nie można zmienić' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.auth_users_telefon_staly() from public, anon, authenticated;
do $$ begin
  drop trigger if exists terapia_telefon_staly on auth.users;
  create trigger terapia_telefon_staly before update of email on auth.users
    for each row execute function public.auth_users_telefon_staly();
exception when insufficient_privilege then
  -- bez wyzwalacza zostaje ochrona w public: numer przypięty do członkostwa (unikalny) + próby liczone po numerze
  raise notice '0017: brak prawa do wyzwalacza na auth.users — działa ochrona przez members.telefon';
end $$;

-- ───────── members_guard: jak 0010 + numer przypięty + przejście z RPC kodu + decided_* nie do podmiany ─────────
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if public.is_admin() and new.id = auth.uid() then
      new.status := 'approved'; new.role := 'therapist'; new.decided_at := now(); new.decided_by := public.jwt_email();
    -- adwersarz 13.10: Supabase przy autoconfirm DOŁĄCZA logowanie Google do konta założonego wcześniej hasłem na ten adres,
    -- a hasło zostaje — więc samo amr=oauth nie wystarcza: konto nie może mieć tożsamości 'email' (hasła).
    elsif public.jwt_oauth()
      and not exists (select 1 from auth.identities ai where ai.user_id = auth.uid() and ai.provider = 'email')
      and exists (select 1 from public.invites i where i.email = public.jwt_email()) and new.id = auth.uid() then
      new.status := 'approved'; new.role := 'participant'; new.decided_at := now(); new.decided_by := 'zaproszenie';
    elsif not public.is_admin() then
      new.status := 'pending'; new.role := 'participant'; new.decided_at := null; new.decided_by := null;
    end if;
    new.joined_at := now();
    new.pending_name := null;
    -- 0017: numer przypina baza (z tokenu własnego wpisu), nie formularz
    new.telefon := case when new.id = auth.uid() then public.jwt_telefon() end;
  else
    if (new.status, new.role) is distinct from (old.status, old.role) then
      -- 0017: jedyne przejście bez admina — RPC dolacz_kodem (znacznik tylko na czas swojego UPDATE i tylko dla siebie)
      if current_setting('terapia.kod_grupy', true) = old.id::text and old.id = auth.uid()
         and old.status = 'pending' and new.status = 'approved' and new.role = old.role then
        new.decided_at := now(); new.decided_by := 'kod grupy';
      elsif not public.is_admin() then
        raise exception 'Status i rolę zmienia tylko admin' using errcode = '42501';
      else
        new.decided_at := now(); new.decided_by := public.jwt_email();
      end if;
    else
      -- 0017: kto i kiedy wpuścił — tylko razem ze zmianą statusu (inaczej uczestnik dopisałby sobie „kod grupy”)
      new.decided_at := old.decided_at; new.decided_by := old.decided_by;
    end if;
    -- zmiana imienia przez uczestnika = tylko propozycja dla admina
    if not public.is_admin() then
      if btrim(new.name) is distinct from btrim(old.name) then
        new.pending_name := btrim(new.name);
        new.name := old.name;
      else
        new.pending_name := coalesce(new.pending_name, old.pending_name);
        if new.pending_name is distinct from old.pending_name and new.pending_name is not null then
          new.pending_name := old.pending_name; -- pending_name ustawia się tylko przez zmianę imienia
        end if;
      end if;
    end if;
    new.id := old.id; new.joined_at := old.joined_at;
    -- 0017: numer nie do zmiany (także przez admina z formularza); przypina/odpina tylko przypisz_numer / zwolnij_numer
    if current_setting('terapia.telefon_sys', true) is distinct from 'on' then new.telefon := old.telefon; end if;
  end if;
  new.name := btrim(new.name);
  return new;
end $$;
revoke execute on function public.members_guard() from public, anon, authenticated;

-- ───────── F3: blokada / usunięcie osoby = blokada jej numeru na liście ─────────
create or replace function public.members_telefon_blokada() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_tel text := coalesce(new.telefon, old.telefon);
begin
  if v_tel is null then return null; end if;
  perform set_config('terapia.telefon_sys', 'on', true);
  if tg_op = 'DELETE' then
    update public.phone_invites set zablokowany = true where phone = v_tel;
  elsif new.status is distinct from old.status then
    update public.phone_invites set zablokowany = (new.status in ('blocked', 'removed')) where phone = v_tel;
  end if;
  perform set_config('terapia.telefon_sys', '', true);
  return null;
end $$;
revoke execute on function public.members_telefon_blokada() from public, anon, authenticated;
drop trigger if exists members_telefon_blokada on public.members;
create trigger members_telefon_blokada after update of status or delete on public.members
  for each row execute function public.members_telefon_blokada();

-- ───────── dołączenie kodem (woła zalogowany z kontem pending) ─────────
-- Nieudana próba NIE rzuca wyjątku (rollback skasowałby licznik) — zwraca {wynik, pozostalo}.
-- wynik: ok | nie_pasuje (numer spoza listy / użyty / zablokowany ALBO zły kod — celowo jedno) | zablokowane | nieaktywny
--        | nie_dotyczy | imie_zajete | brak_profilu | juz_w_grupie | brak_dostepu
drop function if exists public.dolacz_kodem(text);
create function public.dolacz_kodem(p_kod text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tel text;
  v_status public.membership_status;
  v_k public.kod_grupy;
  v_bledy_numer int;
  v_bledy_all int;
  v_na_liscie boolean;
  v_kod_ok boolean;
  v_n int;
begin
  if v_uid is null then
    raise exception 'Brak zalogowanego użytkownika' using errcode = '42501';
  end if;
  select m.status, m.telefon into v_status, v_tel from public.members m where m.id = v_uid;
  if not found then return jsonb_build_object('wynik', 'brak_profilu'); end if;
  if v_status = 'approved' then return jsonb_build_object('wynik', 'juz_w_grupie'); end if;
  if v_status <> 'pending' then return jsonb_build_object('wynik', 'brak_dostepu'); end if;
  -- numer PRZYPIĘTY przy wpisie do grupy, nie z bieżącego tokenu (F1/F4)
  if v_tel is null or v_tel is distinct from public.jwt_telefon() then return jsonb_build_object('wynik', 'nie_dotyczy'); end if;

  select * into v_k from public.kod_grupy where id = 1 for update;   -- kolejka: równoległe próby liczą się po kolei
  if not found or not v_k.aktywny or v_k.hash is null or v_k.wazny_do is null or v_k.ustawiony_at is null
     or (now() at time zone 'Europe/Warsaw')::date > v_k.wazny_do then
    return jsonb_build_object('wynik', 'nieaktywny');
  end if;

  select count(*) into v_bledy_numer from public.kod_grupy_proby p
   where p.phone = v_tel and not p.trafiony and p.at >= v_k.ustawiony_at;
  if v_bledy_numer >= 5 then
    return jsonb_build_object('wynik', 'zablokowane', 'pozostalo', 0);
  end if;

  v_na_liscie := exists (select 1 from public.phone_invites i
                          where i.phone = v_tel and not i.zablokowany and (i.used_by is null or i.used_by = v_uid));
  -- skrót liczony ZAWSZE (ten sam czas odpowiedzi dla numeru spoza listy i złego kodu)
  v_kod_ok := p_kod is not null and p_kod ~ '^[0-9]{5}$' and extensions.crypt(p_kod, v_k.hash) = v_k.hash;

  if v_na_liscie and v_kod_ok then
    -- zużycie numeru atomowo: warunkowy UPDATE (drugi chętny dostaje 0 wierszy) + unikalne used_by
    perform set_config('terapia.telefon_sys', 'on', true);
    update public.phone_invites set used_by = v_uid, used_at = coalesce(used_at, now())
     where phone = v_tel and not zablokowany and (used_by is null or used_by = v_uid);
    get diagnostics v_n = row_count;
    perform set_config('terapia.telefon_sys', '', true);
    if v_n <> 1 then v_na_liscie := false; end if;
  end if;

  insert into public.kod_grupy_proby (phone, member_id, trafiony) values (v_tel, v_uid, v_na_liscie and v_kod_ok);

  if not (v_na_liscie and v_kod_ok) then
    -- F2: próg globalny liczy WSZYSTKIE numery tak samo — stan kodu nie zdradza listy
    select count(*) into v_bledy_all from public.kod_grupy_proby p where not p.trafiony and p.at >= v_k.ustawiony_at;
    if v_bledy_all >= 100 then
      update public.kod_grupy
         set aktywny = false, wylaczony_at = now(),
             wylaczony_powod = 'za dużo błędnych prób od ustawienia kodu (' || v_bledy_all || ')'
       where id = 1;
    end if;
    return jsonb_build_object('wynik', 'nie_pasuje', 'pozostalo', greatest(0, 4 - v_bledy_numer));
  end if;

  begin
    perform set_config('terapia.kod_grupy', v_uid::text, true);
    update public.members set status = 'approved' where id = v_uid;
    perform set_config('terapia.kod_grupy', '', true);
  exception when unique_violation then      -- imię zajęte wśród wpuszczonych (0005) — numer zostaje przy koncie, admin wpuści
    perform set_config('terapia.kod_grupy', '', true);
    return jsonb_build_object('wynik', 'imie_zajete');
  end;
  return jsonb_build_object('wynik', 'ok');
end $$;

-- ───────── kolejka sprzątania plików po zwolnieniu numeru (adwersarz runda 2, ADW-3) ─────────
-- Konto znika w transakcji RPC, a jego pliki (group-files/<id>/…) kasuje dopiero panel przez Storage API. Gdyby panel padł
-- w połowie, id zostaje tutaj — panel pokazuje zaległe i sprząta je ponownie (z paginacją), potem odhacza.
create table if not exists public.do_sprzatniecia (
  user_id uuid primary key,
  phone text,
  at timestamptz not null default now()
);
alter table public.do_sprzatniecia enable row level security;
revoke all on public.do_sprzatniecia from public, anon, authenticated;
grant select, delete on public.do_sprzatniecia to authenticated;
drop policy if exists do_sprzatniecia_admin on public.do_sprzatniecia;
create policy do_sprzatniecia_admin on public.do_sprzatniecia for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ───────── właściciel: zwolnij numer = usuń konto(a) tego numeru + numer znów wolny (jedna transakcja) ─────────
-- Dla „zapomniała hasła i nie podała maila” albo gdy ktoś obcy zajął numer kontem. Zwraca id usuniętych kont i zapisuje je
-- w `do_sprzatniecia` — panel kasuje ich pliki z bucketu group-files (F5, ADW-3). Osoba zakłada konto od nowa.
drop function if exists public.zwolnij_numer(text);
create function public.zwolnij_numer(p_phone text) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_odepnij uuid[];
begin
  if not public.is_owner() then
    raise exception 'Numer zwalnia tylko właściciel grupy (usuwa przy tym stare konto)' using errcode = '42501';
  end if;
  if p_phone is null or p_phone !~ '^48[1-9][0-9]{8}$' then
    raise exception 'Numer w postaci 48 + 9 cyfr' using errcode = '22023';
  end if;
  if not exists (select 1 from public.phone_invites where phone = p_phone) then
    raise exception 'Tego numeru nie ma na liście' using errcode = '22023';
  end if;
  -- ADW-5: członek grupy dopasowany WYŁĄCZNIE po przypiętym numerze (members.telefon) i used_by; po samym adresie tylko
  -- konto BEZ wpisu w grupie (zajęte rejestracją, nigdy nie weszło) — nikt z grupy nie zniknie przez podmieniony adres
  -- Konta TELEFONICZNE (adres syntetyczny) są usuwane; konta e-mail / Google z przypiętym numerem (osoby sprzed 0017,
  -- przypisz_numer) tylko ODPINANE: mają własny sposób logowania, a „Zwolnij” to akcja o numerze, nie o osobie —
  -- usunięcie członka grupy zostaje osobną, świadomą akcją właściciela („Usuń z grupy”).
  select coalesce(array_agg(u.id) filter (where lower(coalesce(u.email, '')) like '%@terapia.invalid'), '{}'),
         coalesce(array_agg(u.id) filter (where lower(coalesce(u.email, '')) not like '%@terapia.invalid'), '{}')
    into v_ids, v_odepnij from auth.users u
   where u.id in (select m.id from public.members m where m.telefon = p_phone)
      or u.id = (select i.used_by from public.phone_invites i where i.phone = p_phone)
      or (lower(u.email) = 'tel' || p_phone || '@terapia.invalid'
          and not exists (select 1 from public.members m where m.id = u.id));
  if exists (select 1 from auth.users u join public.admins a on a.email = lower(u.email) where u.id = any (v_ids)) then
    raise exception 'To konto admina — nie zwalniam' using errcode = '42501';
  end if;
  insert into public.do_sprzatniecia (user_id, phone) select unnest(v_ids), p_phone on conflict do nothing;
  delete from auth.users u where u.id = any (v_ids);   -- kaskada: members (→ blokada numeru), notatki, zgody
  delete from public.kod_grupy_proby where phone = p_phone;   -- nowa osoba na tym numerze zaczyna z pełną pulą prób
  perform set_config('terapia.telefon_sys', 'on', true);
  update public.members set telefon = null where id = any (v_odepnij);
  update public.phone_invites set used_by = null, used_at = null, zablokowany = false where phone = p_phone;
  perform set_config('terapia.telefon_sys', '', true);
  return v_ids;
end $$;

-- ───────── admin: przypisz numer z listy do ISTNIEJĄCEJ osoby (konta sprzed 0017: e-mail / Google) ─────────
-- Prowadzący 02.12 20:05: trzy osoby mają już konta, ich numery będą na liście. Przypięcie = members.telefon + numer zużyty
-- przez tę osobę — „numer + kod” na ten numer nie założy drugiego członkostwa (unikalny members.telefon), a dolacz_kodem
-- nie znajdzie wolnego numeru. Osoba loguje się jak dotąd.
create or replace function public.przypisz_numer(p_member uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.is_admin() then
    raise exception 'Numer przypisuje tylko admin' using errcode = '42501';
  end if;
  if p_phone is null or p_phone !~ '^48[1-9][0-9]{8}$' then
    raise exception 'Numer w postaci 48 + 9 cyfr' using errcode = '22023';
  end if;
  if not exists (select 1 from public.members m where m.id = p_member) then
    raise exception 'Nie ma takiej osoby w grupie' using errcode = '22023';
  end if;
  if exists (select 1 from public.members m where m.id = p_member and m.telefon is not null) then
    raise exception 'Ta osoba ma już przypisany numer' using errcode = '22023';
  end if;
  perform set_config('terapia.telefon_sys', 'on', true);
  update public.phone_invites set used_by = p_member, used_at = now(), zablokowany = false
   where phone = p_phone and used_by is null;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    perform set_config('terapia.telefon_sys', '', true);
    raise exception 'Numeru nie ma na liście albo jest już użyty' using errcode = '22023';
  end if;
  update public.members set telefon = p_phone where id = p_member;   -- unikalność: drugi raz ten sam numer → błąd
  perform set_config('terapia.telefon_sys', '', true);
end $$;

-- ───────── admin: ustaw / wyłącz / stan (bez skrótu) ─────────
create or replace function public.kod_grupy_ustaw(p_kod text, p_wazny_do date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Kod grupy ustawia tylko admin' using errcode = '42501';
  end if;
  if p_kod is null or p_kod !~ '^[0-9]{5}$' then
    raise exception 'Kod grupy to dokładnie 5 cyfr' using errcode = '22023';
  end if;
  if p_wazny_do is null or p_wazny_do < (now() at time zone 'Europe/Warsaw')::date then
    raise exception 'Data „ważny do” nie może być w przeszłości' using errcode = '22023';
  end if;
  update public.kod_grupy
     set hash = extensions.crypt(p_kod, extensions.gen_salt('bf', 8)), wazny_do = p_wazny_do, aktywny = true,
         ustawiony_at = now(), ustawil = public.jwt_email(), wylaczony_at = null, wylaczony_powod = null
   where id = 1;
end $$;

create or replace function public.kod_grupy_wylacz() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Kod grupy wyłącza tylko admin' using errcode = '42501';
  end if;
  update public.kod_grupy
     set aktywny = false, wylaczony_at = now(), wylaczony_powod = 'wyłączony przez admina (' || public.jwt_email() || ')'
   where id = 1 and aktywny;
end $$;

drop function if exists public.kod_grupy_stan();
create function public.kod_grupy_stan()
returns table (ustawiony boolean, aktywny boolean, wazny_do date, wazny_dzis boolean, ustawiony_at timestamptz, ustawil text,
               wylaczony_at timestamptz, wylaczony_powod text, bledne_godzina int, bledne_od_ustawienia int, weszlo_kodem int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Stan kodu grupy widzi tylko admin' using errcode = '42501';
  end if;
  return query
  select k.hash is not null, k.aktywny, k.wazny_do,
         k.aktywny and k.hash is not null and k.wazny_do >= (now() at time zone 'Europe/Warsaw')::date,
         k.ustawiony_at, k.ustawil, k.wylaczony_at, k.wylaczony_powod,
         (select count(*)::int from public.kod_grupy_proby p where not p.trafiony
             and p.at > now() - interval '1 hour' and p.at >= coalesce(k.ustawiony_at, '-infinity')),
         (select count(*)::int from public.kod_grupy_proby p where not p.trafiony and p.at >= coalesce(k.ustawiony_at, '-infinity')),
         (select count(*)::int from public.members m where m.decided_by = 'kod grupy')
    from public.kod_grupy k where k.id = 1;
end $$;

revoke execute on function public.jwt_telefon(), public.dolacz_kodem(text), public.zwolnij_numer(text), public.przypisz_numer(uuid, text),
  public.kod_grupy_ustaw(text, date), public.kod_grupy_wylacz(), public.kod_grupy_stan() from public, anon;
grant execute on function public.jwt_telefon(), public.dolacz_kodem(text), public.zwolnij_numer(text), public.przypisz_numer(uuid, text),
  public.kod_grupy_ustaw(text, date), public.kod_grupy_wylacz(), public.kod_grupy_stan() to authenticated;

commit;
