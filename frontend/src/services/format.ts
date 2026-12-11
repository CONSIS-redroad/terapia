// PATH: src/services/format.ts | REQ-ID: TERAPIA-FORMAT-01
const TZ = 'Europe/Warsaw';

export function fmtDayLong(iso: string): string {
  return new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(new Date(iso));
}

export function fmtTime(iso: string): string {
  return new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
}

export function fmtShort(iso: string): string {
  return new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', timeZone: TZ }).format(new Date(iso));
}

export function fmtRelative(iso: string): string {
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'przed chwilą';
  if (diffMin < 60) return `${diffMin} min temu`;
  const h = Math.round(diffMin / 60);
  if (h < 24) return `${h} godz. temu`;
  return `${fmtShort(iso)}, ${fmtTime(iso)}`;
}

export function isPast(iso: string, durationMin = 0): boolean {
  return new Date(iso).getTime() + durationMin * 60000 < Date.now();
}

/** Klucz dnia w strefie Warszawy (YYYY-MM-DD) — do separatorów dni w czacie. */
export function dayKey(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ }).format(new Date(iso));
}

/** Etykieta separatora dnia jak w WhatsAppie: Dzisiaj · Wczoraj · dzień tygodnia (do 6 dni) · „3 grudnia” · „3 grudnia 2025” (inny rok). */
export function fmtDayLabel(iso: string, now: Date = new Date()): string {
  const k = dayKey(iso), today = dayKey(now.toISOString());
  if (k === today) return 'Dzisiaj';
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${k}T12:00:00Z`)) / 86400000);
  if (days === 1) return 'Wczoraj';
  const d = new Date(iso);
  if (days > 1 && days < 7) {
    const w = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', timeZone: TZ }).format(d);
    return w.charAt(0).toUpperCase() + w.slice(1);
  }
  const sameYear = k.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }), timeZone: TZ }).format(d);
}
