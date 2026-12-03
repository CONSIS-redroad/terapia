-- PATH: supabase/migrations/0018_imie_przed_wpuszczeniem.sql | REQ-ID: TERAPIA-DB-18
-- Osoba czekająca na wpuszczenie (status pending) zmienia własne imię od razu, bez propozycji dla admina (pending_name).
-- Powód (prowadzący 03.12 22:33): wejście numerem + PIN z imieniem zajętym w grupie (dolacz_kodem → imie_zajete) ma powiedzieć
-- „to imię już jest” i pozwolić wpisać inne — a zmiana imienia przez uczestnika szła dotąd do zatwierdzenia prowadzącej.
-- Reszta members_guard bez zmian (kopia z 0017). Wpuszczeni dalej tylko proponują zmianę imienia.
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
    -- 0018: osoba jeszcze NIEWPUSZCZONA (pending) zmienia imię od razu — grupa jej nie widzi, a „imię zajęte” przy
    -- wejściu kodem (dolacz_kodem → imie_zajete) musi dać się poprawić bez prowadzącej (Bartek 03.12 22:33)
    if not public.is_admin() and old.status <> 'pending' then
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
end $function$;
revoke execute on function public.members_guard() from public, anon, authenticated;
commit;
