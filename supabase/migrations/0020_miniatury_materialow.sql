-- PATH: supabase/migrations/0020_miniatury_materialow.sql | REQ-ID: TERAPIA-DB-20
-- Miniatura materiału w Mediach (prowadzący 03.12 23:04: „media to porażka — nie ma podglądu, nieczytelne, nie wiadomo do
-- czego to”). Mały JPEG (≤ ~60 KB) zapisany WPROST w wierszu jako data URL — bez obcych serwerów (obrazek z Facebooka/
-- Instagrama pobiera okno AI raz, bez metadanych; przeglądarki uczestników nie łączą się z cudzym CDN-em, por. D029 obrazy
-- tylko z magazynu grupy) i bez zmian w Storage. Zapis: admin (dotychczasowe polityki materials).
begin;
alter table public.materials add column if not exists thumb text;
alter table public.materials drop constraint if exists materials_thumb_jpeg;
alter table public.materials add constraint materials_thumb_jpeg
  check (thumb is null or (thumb like 'data:image/jpeg;base64,%' and length(thumb) <= 90000));
commit;
