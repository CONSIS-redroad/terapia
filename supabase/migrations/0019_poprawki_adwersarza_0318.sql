-- PATH: supabase/migrations/0019_poprawki_adwersarza_0318.sql | REQ-ID: TERAPIA-DB-19
-- Poprawki po adwersarzu 03.12.2026 (0017 + 0018, test supabase/tests/0019_pglite.mjs):
--   F1  dolacz_kodem nie wpuszcza numeru, którego adres tel…@terapia.invalid jest w admins (inaczej uczestnik znający PIN
--       i numer współprowadzącej zakładał konto pierwszy i dostawał uprawnienia admina). Admin z kontem telefonicznym:
--       najpierw osoba wchodzi (bez wpisu w admins), potem właściciel przypina — kolejność w CURRENT-TASK.
--   F3  osoba pending nie ustawia sobie pending_name; F4 wyjątek 0018 (imię od razu) tylko dla konta, które zużyło numer
--       z listy (ścieżka „Dla orłów” po imie_zajete) — konta e-mail czekające znów tylko proponują zmianę imienia.
--   F5  imię i pending_name: tylko litery (łacińskie, polskie, typowe europejskie), spacja, kropka, apostrof, myślnik —
--       bez znaków niewidocznych (U+200B, U+FEFF…) i cyrylicy udającej łacinkę (druga „Ala” obok istniejącej).
-- F2 (zablokowana osoba z kontem sprzed 0017 wraca numerem z listy) — bez zmian w bazie: przy blokadzie takiej osoby
-- zablokuj też jej numer na liście (panel); stan 03.12: nikt zablokowany nie ma numeru na liście.
begin;
CREATE OR REPLACE FUNCTION public.members_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- 0018/0019: zmiana imienia od razu TYLKO dla osoby niewpuszczonej, której konto zużyło numer z listy (ścieżka „Dla orłów”
    -- po imie_zajete) — adwersarz 03.12 F3/F4: inni pending (e-mail) dalej tylko proponują, a pending_name nie do ustawienia
    if not public.is_admin() and old.status = 'pending'
       and exists (select 1 from public.phone_invites i where i.used_by = old.id) then
      new.pending_name := null;
    elsif not public.is_admin() then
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
  -- 0019 (adwersarz 03.12 F5): bez znaków niewidocznych (U+200B…, U+FEFF) i liter innych alfabetów udających łacińskie
  if (tg_op = 'INSERT' or new.name is distinct from old.name)
     and new.name !~ '^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźżÀ-ÖØ-öø-ÿ .''-]{1,40}$' then
    raise exception 'Imię: tylko litery, spacja, kropka, apostrof lub myślnik' using errcode = '22023';
  end if;
  if new.pending_name is not null and (tg_op = 'INSERT' or new.pending_name is distinct from old.pending_name)
     and btrim(new.pending_name) !~ '^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźżÀ-ÖØ-öø-ÿ .''-]{1,40}$' then
    raise exception 'Imię: tylko litery, spacja, kropka, apostrof lub myślnik' using errcode = '22023';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.dolacz_kodem(p_kod text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                          where i.phone = v_tel and not i.zablokowany and (i.used_by is null or i.used_by = v_uid))
    -- 0019 (adwersarz 03.12 F1): numer admina nie wchodzi kodem grupy — kod zna cała grupa; konto admina przypina właściciel
    and not exists (select 1 from public.admins a where a.email = 'tel' || v_tel || '@terapia.invalid');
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
end $function$;

revoke execute on function public.members_guard() from public, anon, authenticated;
revoke execute on function public.dolacz_kodem(text) from public, anon;
grant execute on function public.dolacz_kodem(text) to authenticated;
commit;
