// PATH: src/services/links.ts | REQ-ID: TERAPIA-LINKS-1
// Linki w tekście wiadomości (czat) i rozpoznanie filmu YouTube. Czysta logika — bez Reacta i bez bazy,
// żeby dało się ją sprawdzić testem jednostkowym. Tekst nigdy nie staje się HTML-em: dzielimy go na kawałki,
// a komponent rysuje je jako zwykły tekst albo <a href> (React sam zabezpiecza treść).

export type TextPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; url: string };

/** Identyfikator filmu YouTube: dokładnie 11 znaków [A-Za-z0-9_-]. */
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Kandydat na adres: http(s)://… albo www.… aż do białego znaku. */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

/** Znaki, które na końcu zwykle należą do zdania, nie do adresu. */
const TRAIL = /[.,;:!?'"»”)\]]+$/;

/** Adres tylko http/https — inaczej null (żadnych javascript:, data:…). */
export function safeHttpUrl(raw: string): string | null {
  const s = /^www\./i.test(raw) ? `https://${raw}` : raw;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

/** Dzieli tekst na kawałki: zwykły tekst i linki. Sklejenie wszystkich `text` = tekst wejściowy. */
export function splitLinks(body: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of body.matchAll(URL_RE)) {
    let raw = m[0];
    const start = m.index ?? 0;
    // obetnij interpunkcję z końca; nawias zamykający zostaje, jeśli adres ma otwierający (np. Wikipedia)
    const tail = TRAIL.exec(raw)?.[0] ?? '';
    if (tail) {
      let cut = tail;
      if (cut.startsWith(')') && raw.includes('(')) cut = cut.slice(1);
      raw = raw.slice(0, raw.length - cut.length);
    }
    const url = safeHttpUrl(raw);
    if (!url) continue;
    if (start > last) out.push({ kind: 'text', text: body.slice(last, start) });
    out.push({ kind: 'link', text: raw, url });
    last = start + raw.length;
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) });
  return out;
}

/** Identyfikator filmu YouTube z adresu (youtu.be/, watch?v=, shorts/, embed/, live/), z parametrami ?si= ?is= &t= — albo null. */
export function youtubeId(url: string): string | null {
  let id: string | null = null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.|music\.)/, '');
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = u.searchParams.get('v') ?? /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? null;
    }
  } catch { return null; }
  return id && YT_ID.test(id) ? id : null;
}

/** Miniatura filmu (CSP: img-src https://i.ytimg.com). Id musi przejść `youtubeId`. */
export const youtubeThumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/** Filmy YouTube z tekstu — bez powtórzeń, najwyżej `max`. */
export function youtubeLinks(body: string, max = 3): { id: string; url: string }[] {
  const seen = new Set<string>();
  const out: { id: string; url: string }[] = [];
  for (const p of splitLinks(body)) {
    if (p.kind !== 'link') continue;
    const id = youtubeId(p.url);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url: p.url });
    if (out.length >= max) break;
  }
  return out;
}
