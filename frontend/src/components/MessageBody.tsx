// PATH: src/components/MessageBody.tsx | REQ-ID: TERAPIA-CHAT-LINKS-1
// Treść wiadomości czatu: zwykły tekst + klikalne linki + miniatura filmu YouTube pod tekstem
// (prowadzący 11.12: „czat nie obsługuje linków — powinna się pojawić miniatura filmu”).
// Tekst NIGDY nie jest HTML-em — kawałki z services/links.ts, React escapuje treść.
import React, { useEffect, useState } from 'react';
import { Link2, Play } from 'lucide-react';
import { splitLinks, youtubeLinks, youtubeThumb } from '../services/links';

/** Tytuły filmów z oEmbed YouTube (bez ciasteczek, bez referera); pamięć na czas sesji. */
const titles = new Map<string, Promise<string | null>>();
function ytTitle(id: string): Promise<string | null> {
  let p = titles.get(id);
  if (!p) {
    const watch = `https://www.youtube.com/watch?v=${id}`;
    p = fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(r => (r.ok ? r.json() : null))
      .then((j: unknown) => {
        const t = j && typeof j === 'object' ? (j as { title?: unknown }).title : null;
        return typeof t === 'string' && t.trim() ? t.trim().slice(0, 200) : null;
      })
      .catch(() => null);
    titles.set(id, p);
  }
  return p;
}

const stop = (e: React.MouseEvent) => e.stopPropagation();

function YoutubeCard({ id, url }: { id: string; url: string }) {
  const [title, setTitle] = useState<string | null>(null);
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => {
    let live = true;
    ytTitle(id).then(t => { if (live) setTitle(t); });
    return () => { live = false; };
  }, [id]);
  // poziomo jak WhatsApp (prowadzący 11.12): miniatura z lewej, tytuł w 2 liniach, domena — karta nie zjada ekranu
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" onClick={stop}
      className="mt-1 flex items-stretch w-72 max-w-full min-h-[4.5rem] overflow-hidden rounded-xl border border-line bg-surf2 hover:bg-surf"
      aria-label={`Film YouTube: ${title ?? 'otwórz'}`}>
      <span className="relative w-20 shrink-0 bg-surf">
        {imgOk && <img src={youtubeThumb(id)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setImgOk(false)} className="absolute inset-0 w-full h-full object-cover" />}
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="w-9 h-9 rounded-full bg-panel border border-line shadow flex items-center justify-center"><Play className="w-4 h-4 text-acc ml-0.5" /></span>
        </span>
      </span>
      <span className="flex-1 min-w-0 px-2.5 py-1.5 flex flex-col justify-center">
        <span className="text-sm font-semibold leading-snug text-fg line-clamp-2 [overflow-wrap:anywhere] hyphens-auto" lang="pl">{title ?? 'Film YouTube'}</span>
        <span className="mt-0.5 flex items-center gap-1 text-xs text-mut"><Link2 className="w-3.5 h-3.5 shrink-0" />{host(url)}</span>
      </span>
    </a>
  );
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'youtube.com'; } };

export function MessageBody({ body }: { body: string }) {
  const parts = splitLinks(body);
  const videos = youtubeLinks(body);
  // sam link do filmu (bez innego tekstu) = tylko karta, bez powtarzania adresu — jak WhatsApp
  const onlyVideos = videos.length > 0 && parts.every(p => p.kind === 'link' ? videos.some(v => v.url === p.url) : !p.text.trim());
  return (
    <>
      {!onlyVideos && <div className="text-base lg:text-sm text-fg whitespace-pre-line break-words">
        {parts.map((p, i) => p.kind === 'text'
          ? <React.Fragment key={i}>{p.text}</React.Fragment>
          : <a key={i} href={p.url} target="_blank" rel="noopener noreferrer nofollow" onClick={stop}
              className="text-acc underline underline-offset-2 break-all">{p.text}</a>)}
      </div>}
      {videos.map(v => <YoutubeCard key={v.id} id={v.id} url={v.url} />)}
    </>
  );
}
