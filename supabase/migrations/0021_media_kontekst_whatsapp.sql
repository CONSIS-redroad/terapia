-- PATH: supabase/migrations/0021_media_kontekst_whatsapp.sql | REQ-ID: TERAPIA-DB-21
-- Kontekst z grupy WhatsApp przy materiale w Mediach (prowadzący 03.12 23:24: „kto, data i godzina wrzucił i co napisał,
-- plus jak ktoś komentował — podpiąć pod to”). Jeden obiekt JSON w wierszu materiału:
--   { "autor": "<imię jak w aplikacji>", "at": "RRRR-MM-DDTHH:MM" (czas polski z eksportu), "tekst": "…",
--     "komentarze": [ { "autor", "at", "tekst" } ] }
-- Imię = imię z aplikacji (po numerze) albo z listy numerów; numerów telefonów i e-maili w treści NIE zapisujemy (wycina je
-- importer). „Komentarze” = wiadomości do 3 h po wpisie, do następnego wpisu z plikiem/linkiem (eksport WhatsAppa nie
-- zapisuje, kto komu odpowiadał). Widzą to tylko wpuszczeni (RLS materials bez zmian); zapis: admin.
begin;
alter table public.materials add column if not exists wa jsonb;
alter table public.materials drop constraint if exists materials_wa_obiekt;
alter table public.materials add constraint materials_wa_obiekt
  check (wa is null or (jsonb_typeof(wa) = 'object' and length(wa::text) <= 40000));
commit;
