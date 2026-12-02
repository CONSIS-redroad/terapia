-- PATH: supabase/migrations/0017_wejscie_telefon_kod.sql | REQ-ID: TERAPIA-DB-17
-- Wejście numerem telefonu z BIAŁEJ LISTY + 5-cyfrowy kod grupy (D044). Prowadzący 02.12.2026: „grupa nie chce udostępniać
-- maili — PIN 5-cyfrowy ważny do wtorku, nr tel + PIN, potem imię i hasło; mail opcjonalny, bez niego nie pomożemy z hasłem”;
-- 18:41: „numery to biała lista w Supabase, jak invites dla maili — wchodzi tylko numer z listy ORAZ dobry, ważny kod”;
-- 18:42: „numer z listy = jedno założenie konta; admin może zwolnić numer, usuwając stare konto w tej samej operacji”.
--
-- Jak to działa:
--   * konto telefoniczne = zwykłe konto Supabase e-mail + hasło z adresem SYNTETYCZNYM `tel48XXXXXXXXX@terapia.invalid`
--     (domena .invalid zarezerwowana w RFC 2606/6761 — nikt jej nie posiada, nie ma Google ani poczty; adres nigdy nie dostaje
--     maili). Jeden numer = jeden adres = jedno konto (unikalność adresu w auth.users). Bez SMS (brak dostawcy).
--   * nowe konto jak dotąd czeka (pending). Wpuszcza je SAMO (decided_by = 'kod grupy') RPC `dolacz_kodem` wołana przez
--     zalogowanego, gdy numer z tokenu jest na liście `phone_invites` i nieużyty ORAZ kod grupy jest dobry i ważny.
--     Numer spoza listy i zły kod dają TĘ SAMĄ odpowiedź (`nie_pasuje`) — inaczej dałoby się sprawdzić, czy czyjś numer jest
--     na liście grupy terapeutycznej (informacja wrażliwa). Zużycie numeru = warunkowy UPDATE (atomowo) + unikalne used_by.
--   * Google bez zaproszenia NIE wchodzi kodem (D044): kod nie jest listą osób — Google ma swoją listę (`invites`, 0010).
--   * baza trzyma tylko SKRÓT kodu (pgcrypto bcrypt), datę „ważny do” (włącznie, czas polski) i przełącznik. Tabele kodu
--     bez polityk i bez praw dla anon/authenticated; `phone_invites` czyta i zmienia tylko admin (RLS).
--   * zgadywanie: na konto 5 nieudanych prób na dany kod → koniec prób (czeka na admina); kod sam się wyłącza po
--     20 nieudanych próbach z NUMERÓW Z LISTY w godzinę albo 50 od ustawienia (próby z numerów spoza listy nie mają szans
--     trafienia, więc nie wyłączają kodu — obca osoba nie zablokuje grupie wejścia we wtorek). Atakujący musi znać numer
--     z listy, który nie ma jeszcze konta: ≤ 5 prób na taki numer, łącznie ≤ 50 → szansa ≤ 0,05 %.
--   * „Zwolnij numer” (tylko właściciel — kasowanie osób, D037): w JEDNEJ transakcji usuwa konto logowania tego numeru
--     (auth.users → kaskadą członkostwo i notatki) i czyści used_by — nie da się mieć dwóch kont na jeden numer.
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

-- ───────── e-mail kontaktowy (do ręcznej pomocy z hasłem) ─────────
alter table public.members add column if not exists kontakt_email text
  check (kontakt_email is null or (char_length(kontakt_email) <= 254 and kontakt_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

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
  member_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  trafiony boolean not null,
  z_listy boolean not null default false        -- numer był na liście (tylko takie próby wyłączają kod)
);
create index if not exists kod_grupy_proby_at on public.kod_grupy_proby (at);
create index if not exists kod_grupy_proby_member on public.kod_grupy_proby (member_id, at);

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
  used_at timestamptz
);
alter table public.phone_invites enable row level security;
revoke all on public.phone_invites from public, anon, authenticated;
grant select, insert, update, delete on public.phone_invites to authenticated;
drop policy if exists phone_invites_admin_all on public.phone_invites;
create policy phone_invites_admin_all on public.phone_invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- kto dodał i kto użył ustawia baza; admin z formularza zmienia tylko podpis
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

-- ───────── members_guard: jak 0010 + przejście pending → approved z RPC kodu + decided_* nie do podmiany ─────────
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
  end if;
  new.name := btrim(new.name);
  return new;
end $$;
revoke execute on function public.members_guard() from public, anon, authenticated;

-- ───────── dołączenie kodem (woła zalogowany z kontem pending) ─────────
-- Nieudana próba NIE rzuca wyjątku (rollback skasowałby licznik) — zwraca {wynik, pozostalo}.
-- wynik: ok | nie_pasuje (numer spoza listy / użyty ALBO zły kod — celowo jedno) | zablokowane | nieaktywny | nie_dotyczy
--        | imie_zajete | brak_profilu | juz_w_grupie | brak_dostepu
create or replace function public.dolacz_kodem(p_kod text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tel text := public.jwt_telefon();
  v_status public.membership_status;
  v_k public.kod_grupy;
  v_bledy_konto int;
  v_bledy_h int;
  v_bledy_all int;
  v_na_liscie boolean;
  v_kod_ok boolean;
  v_n int;
begin
  if v_uid is null then
    raise exception 'Brak zalogowanego użytkownika' using errcode = '42501';
  end if;
  select m.status into v_status from public.members m where m.id = v_uid;
  if not found then return jsonb_build_object('wynik', 'brak_profilu'); end if;
  if v_status = 'approved' then return jsonb_build_object('wynik', 'juz_w_grupie'); end if;
  if v_status <> 'pending' then return jsonb_build_object('wynik', 'brak_dostepu'); end if;
  if v_tel is null then return jsonb_build_object('wynik', 'nie_dotyczy'); end if;   -- tylko konta telefoniczne

  select * into v_k from public.kod_grupy where id = 1 for update;   -- kolejka: równoległe próby liczą się po kolei
  if not found or not v_k.aktywny or v_k.hash is null or v_k.wazny_do is null or v_k.ustawiony_at is null
     or (now() at time zone 'Europe/Warsaw')::date > v_k.wazny_do then
    return jsonb_build_object('wynik', 'nieaktywny');
  end if;

  select count(*) into v_bledy_konto from public.kod_grupy_proby p
   where p.member_id = v_uid and not p.trafiony and p.at >= v_k.ustawiony_at;
  if v_bledy_konto >= 5 then
    return jsonb_build_object('wynik', 'zablokowane', 'pozostalo', 0);
  end if;

  v_na_liscie := exists (select 1 from public.phone_invites i
                          where i.phone = v_tel and (i.used_by is null or i.used_by = v_uid));
  -- skrót liczony ZAWSZE (ten sam czas odpowiedzi dla numeru spoza listy i złego kodu)
  v_kod_ok := p_kod is not null and p_kod ~ '^[0-9]{5}$' and extensions.crypt(p_kod, v_k.hash) = v_k.hash;

  if v_na_liscie and v_kod_ok then
    -- zużycie numeru atomowo: warunkowy UPDATE (drugi chętny dostaje 0 wierszy) + unikalne used_by
    perform set_config('terapia.telefon_sys', 'on', true);
    update public.phone_invites set used_by = v_uid, used_at = coalesce(used_at, now())
     where phone = v_tel and (used_by is null or used_by = v_uid);
    get diagnostics v_n = row_count;
    perform set_config('terapia.telefon_sys', '', true);
    if v_n <> 1 then v_na_liscie := false; end if;
  end if;

  insert into public.kod_grupy_proby (member_id, trafiony, z_listy) values (v_uid, v_na_liscie and v_kod_ok, v_na_liscie);

  if not (v_na_liscie and v_kod_ok) then
    if v_na_liscie then
      select count(*) filter (where p.at > now() - interval '1 hour'), count(*)
        into v_bledy_h, v_bledy_all
        from public.kod_grupy_proby p where not p.trafiony and p.z_listy and p.at >= v_k.ustawiony_at;
      if v_bledy_h >= 20 or v_bledy_all >= 50 then
        update public.kod_grupy
           set aktywny = false, wylaczony_at = now(),
               wylaczony_powod = case when v_bledy_h >= 20 then 'za dużo błędnych prób w ciągu godziny (' || v_bledy_h || ')'
                                      else 'za dużo błędnych prób od ustawienia kodu (' || v_bledy_all || ')' end
         where id = 1;
      end if;
    end if;
    return jsonb_build_object('wynik', 'nie_pasuje', 'pozostalo', greatest(0, 4 - v_bledy_konto));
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

-- ───────── właściciel: zwolnij numer = usuń konto tego numeru + numer znów wolny (jedna transakcja) ─────────
-- Dla „zapomniała hasła i nie podała maila” albo gdy ktoś obcy zajął numer kontem. Osoba zakłada konto od nowa
-- (numer + kod, a po terminie kodu — admin wpuszcza ręcznie). Zwraca liczbę usuniętych kont (0 albo 1).
create or replace function public.zwolnij_numer(p_phone text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_n int;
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
  select array_agg(u.id) into v_ids from auth.users u
   where lower(u.email) = 'tel' || p_phone || '@terapia.invalid'
      or u.id = (select i.used_by from public.phone_invites i where i.phone = p_phone);
  if exists (select 1 from auth.users u join public.admins a on a.email = lower(u.email) where u.id = any (coalesce(v_ids, '{}'))) then
    raise exception 'To konto admina — nie zwalniam' using errcode = '42501';
  end if;
  perform set_config('terapia.telefon_sys', 'on', true);
  update public.phone_invites set used_by = null, used_at = null where phone = p_phone;
  perform set_config('terapia.telefon_sys', '', true);
  delete from auth.users u where u.id = any (coalesce(v_ids, '{}'));   -- kaskada: members, notatki, próby, zgody
  get diagnostics v_n = row_count;
  return v_n;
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

create or replace function public.kod_grupy_stan()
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
         (select count(*)::int from public.kod_grupy_proby p where not p.trafiony and p.z_listy
             and p.at > now() - interval '1 hour' and p.at >= coalesce(k.ustawiony_at, '-infinity')),
         (select count(*)::int from public.kod_grupy_proby p where not p.trafiony and p.z_listy
             and p.at >= coalesce(k.ustawiony_at, '-infinity')),
         (select count(*)::int from public.members m where m.decided_by = 'kod grupy')
    from public.kod_grupy k where k.id = 1;
end $$;

revoke execute on function public.jwt_telefon(), public.dolacz_kodem(text), public.zwolnij_numer(text),
  public.kod_grupy_ustaw(text, date), public.kod_grupy_wylacz(), public.kod_grupy_stan() from public, anon;
grant execute on function public.jwt_telefon(), public.dolacz_kodem(text), public.zwolnij_numer(text),
  public.kod_grupy_ustaw(text, date), public.kod_grupy_wylacz(), public.kod_grupy_stan() to authenticated;

commit;
