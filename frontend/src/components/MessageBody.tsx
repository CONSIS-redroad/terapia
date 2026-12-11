// PATH: src/components/MessageBody.tsx | REQ-ID: TERAPIA-CHAT-LINKS-1
// Treść wiadomości czatu: zwykły tekst + klikalne linki + miniatura filmu YouTube pod tekstem
// (prowadzący 11.12: „czat nie obsługuje linków — powinna się pojawić miniatura filmu”).
// Tekst NIGDY nie jest HTML-em — kawałki z services/links.ts, React escapuje treść.
import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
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
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" onClick={stop}
      className="mt-1.5 block w-64 max-w-full overflow-hidden rounded-xl border border-line bg-surf hover:bg-surf2"
      aria-label={`Film YouTube: ${title ?? 'otwórz'}`}>
      <span className="relative block w-full aspect-video bg-surf2">
        {imgOk && <img src={youtubeThumb(id)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setImgOk(false)} className="block w-full h-full object-cover" />}
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="w-12 h-12 rounded-full bg-panel border border-line shadow flex items-center justify-center"><Play className="w-6 h-6 text-acc ml-0.5" /></span>
        </span>
      </span>
      <span className="block px-2.5 py-1.5">
        <span className="block text-sm font-semibold text-fg break-words line-clamp-2">{title ?? 'Film YouTube'}</span>
        <span className="block text-xs text-mut">YouTube · otworzy się w nowej karcie</span>
      </span>
    </a>
  );
}

export function MessageBody({ body }: { body: string }) {
  const parts = splitLinks(body);
  const videos = youtubeLinks(body);
  return (
    <>
      <div className="text-base lg:text-sm text-fg whitespace-pre-line break-words">
        {parts.map((p, i) => p.kind === 'text'
          ? <React.Fragment key={i}>{p.text}</React.Fragment>
          : <a key={i} href={p.url} target="_blank" rel="noopener noreferrer nofollow" onClick={stop}
              className="text-acc underline underline-offset-2 break-all">{p.text}</a>)}
      </div>
      {videos.map(v => <YoutubeCard key={v.id} id={v.id} url={v.url} />)}
    </>
  );
}
