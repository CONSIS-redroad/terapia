// PATH: src/components/MediaLibrary.tsx | REQ-ID: TERAPIA-MEDIA-01
// Biblioteka mediów: szukanie, kategorie, data dodania, powiązanie z zajęciami (albo luźne).
import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, ExternalLink, Link2, MessageCircle, Search, SlidersHorizontal, X } from 'lucide-react';
import { MEDIA_CATEGORIES } from '../config/ui.config';
import type { Material, MediaCategory, Meeting, WaKontekst } from '../types/group';
import { fmtShort } from '../services/format';

/** „28.11.2026, 19:42” z czasu eksportu WhatsAppa (czas polski, bez strefy — nie przeliczamy). */
function waCzas(at: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(at);
  return m ? `${+m[3]}.${m[2]}.${m[1]}, ${m[4]}:${m[5]}` : at;
}

/** Skąd materiał (prowadzący 03.12): kto wrzucił w grupie, kiedy, co napisał + rozwijane komentarze (migracja 0021). */
const WaBlok: React.FC<{ wa: WaKontekst; pad: string }> = ({ wa, pad }) => {
  const [open, setOpen] = useState(false);
  const n = wa.komentarze.length;
  return (
    <div className={`px-3 pb-1.5 ${pad}`}>
      <p className="text-xs text-fg2"><MessageCircle className="inline w-3 h-3 mr-1 text-acc" aria-hidden="true" />
        <span className="font-semibold">{wa.autor}</span> w grupie · {waCzas(wa.at)}</p>
      {wa.tekst && <p className="mt-0.5 text-sm text-fg whitespace-pre-line border-l-2 border-sky-400/40 pl-2">{wa.tekst}</p>}
      {n > 0 && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
          className="mt-1 inline-flex items-center gap-1 min-h-[32px] text-xs text-acc hover:underline cursor-pointer">
          <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />{open ? 'Zwiń komentarze' : `Komentarze w grupie (${n})`}
        </button>
      )}
      {open && (
        <ul className="mt-1 space-y-1.5">
          {wa.komentarze.map((k, i) => (
            <li key={i} className="text-sm"><span className="text-xs text-mut2">{k.autor} · {waCzas(k.at).split(', ')[1]}</span>
              <span className="block whitespace-pre-line text-fg">{k.tekst}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Zgodność wsteczna — definicja kategorii żyje w src/config/ui.config.ts (MEDIA_CATEGORIES). */
export const CATEGORIES = MEDIA_CATEGORIES;
const catOf = (id: MediaCategory) => CATEGORIES.find(c => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

const FORMAT: Record<Material['kind'], string> = { pdf: 'PDF', image: 'obraz', video: 'film · link', audio: 'nagranie · link', link: 'link' };

type When = 'all' | '7' | '30' | 'from';
type Link = 'all' | 'loose' | string; // string = id zajęć

const sel = 'max-w-full min-w-0 truncate bg-surf border border-line rounded-full px-3 py-1.5 text-sm md:text-xs text-fg focus:outline-none focus:border-sky-400/40';

export const MediaLibrary: React.FC<{ items: Material[]; meetings: Meeting[]; onOpenMeeting: (id: string) => void }> = ({ items, meetings, onOpenMeeting }) => {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<MediaCategory | 'all'>('all');
  const [when, setWhen] = useState<When>('all');
  const [from, setFrom] = useState('');
  const [link, setLink] = useState<Link>('all');
  const [sort, setSort] = useState<'new' | 'old' | 'az'>('new');
  const [showFilters, setShowFilters] = useState(false);

  const meetingNo = (id?: string) => meetings.findIndex(m => m.id === id);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const now = Date.now();
    const minDate = when === '7' ? now - 7 * 864e5 : when === '30' ? now - 30 * 864e5 : when === 'from' && from ? new Date(from).getTime() : 0;
    const res = items.filter(m => {
      if (cat !== 'all' && m.category !== cat) return false;
      if (link === 'loose' && m.meetingId) return false;
      if (link !== 'all' && link !== 'loose' && m.meetingId !== link) return false;
      if (minDate && new Date(m.addedAt).getTime() < minDate) return false;
      if (needle) {
        const meet = meetings.find(s => s.id === m.meetingId);
        const hay = `${m.title} ${m.note ?? ''} ${m.author ?? ''} ${meet?.topic ?? ''} ${catOf(m.category).label}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    return res.sort((a, b) => sort === 'az' ? a.title.localeCompare(b.title, 'pl') : sort === 'old' ? a.addedAt.localeCompare(b.addedAt) : b.addedAt.localeCompare(a.addedAt));
  }, [items, meetings, q, cat, when, from, link, sort]);

  const count = (c: MediaCategory) => items.filter(m => m.category === c).length;
  const active = q || cat !== 'all' || when !== 'all' || link !== 'all';
  const clear = () => { setQ(''); setCat('all'); setWhen('all'); setFrom(''); setLink('all'); };

  return (
    <div className="p-4 space-y-3">
      {/* szukaj */}
      <label className="flex items-center gap-2 bg-surf border border-line rounded-full px-3 py-2 focus-within:border-sky-400/40">
        <Search className="w-4 h-4 text-mut shrink-0" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Szukaj: tytuł, autor, temat zajęć…" aria-label="Szukaj w mediach"
          className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder:text-mut2 focus:outline-none" />
        {q && <button onClick={() => setQ('')} className="text-mut hover:text-fg cursor-pointer" aria-label="Wyczyść szukanie"><X className="w-4 h-4" /></button>}
      </label>

      {/* kategorie */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 md:mx-0 md:px-0 md:flex-wrap md:overflow-visible" role="group" aria-label="Kategorie">
        <button onClick={() => setCat('all')} aria-pressed={cat === 'all'}
          className={`tap shrink-0 text-sm px-3.5 py-1.5 rounded-full border cursor-pointer ${cat === 'all' ? 'bg-sky-500/20 text-acc border-sky-400/30' : 'bg-surf text-fg2 border-line hover:bg-surf2'}`}>Wszystkie · {items.length}</button>
        {CATEGORIES.map(c => (
          <button key={c.id} onClick={() => setCat(c.id)} aria-pressed={cat === c.id}
            className={`tap shrink-0 flex items-center gap-1.5 text-sm px-3.5 py-1.5 rounded-full border cursor-pointer ${cat === c.id ? 'bg-sky-500/20 text-acc border-sky-400/30' : 'bg-surf text-fg2 border-line hover:bg-surf2'}`}>
            <c.icon className="w-4 h-4" />{c.label} · {count(c.id)}
          </button>
        ))}
      </div>

      {/* filtry — na telefonie schowane za jednym przyciskiem */}
      <div className="flex items-center gap-2 md:hidden">
        <button onClick={() => setShowFilters(v => !v)} aria-expanded={showFilters}
          className={`tap flex items-center gap-1.5 text-sm px-3.5 py-1.5 rounded-full border cursor-pointer ${showFilters || link !== 'all' || when !== 'all' || sort !== 'new' ? 'bg-sky-500/20 text-acc border-sky-400/30' : 'bg-surf text-fg2 border-line'}`}>
          <SlidersHorizontal className="w-4 h-4" />Filtry{link !== 'all' || when !== 'all' ? ' •' : ''}
        </button>
        {active && <button onClick={clear} className="tap text-sm text-mut underline cursor-pointer">wyczyść</button>}
        <span className="ml-auto text-sm text-mut2">{filtered.length} z {items.length}</span>
      </div>
      <div className={`${showFilters ? 'flex' : 'hidden'} md:flex flex-wrap items-center gap-2`}>
        <select className={`${sel} w-full sm:w-auto`} value={link} onChange={e => setLink(e.target.value)} aria-label="Powiązanie z zajęciami">
          <option value="all">Wszystkie zajęcia i luźne</option>
          <option value="loose">Tylko luźne (bez zajęć)</option>
          {meetings.map((m, i) => <option key={m.id} value={m.id}>Zajęcia {i + 1}: {m.topic}</option>)}
        </select>
        <select className={sel} value={when} onChange={e => setWhen(e.target.value as When)} aria-label="Data dodania">
          <option value="all">Dodane kiedykolwiek</option>
          <option value="7">Ostatnie 7 dni</option>
          <option value="30">Ostatnie 30 dni</option>
          <option value="from">Od wybranej daty…</option>
        </select>
        {when === 'from' && <input type="date" className={sel} value={from} onChange={e => setFrom(e.target.value)} aria-label="Dodane od" />}
        <select className={sel} value={sort} onChange={e => setSort(e.target.value as 'new' | 'old' | 'az')} aria-label="Sortowanie">
          <option value="new">Najnowsze</option>
          <option value="old">Najstarsze</option>
          <option value="az">A–Z</option>
        </select>
        <span className="hidden md:inline">{active && <button onClick={clear} className="text-xs text-mut hover:text-fg underline cursor-pointer">wyczyść filtry</button>}</span>
        <span className="ml-auto hidden md:inline text-xs text-mut2">{filtered.length} z {items.length}</span>
      </div>

      {/* wyniki */}
      {filtered.length === 0
        ? <p className="py-6 text-center text-sm text-mut2">Nic nie pasuje. Zmień filtry albo wyszukiwanie.</p>
        : (
          <ul className="grid gap-2 md:grid-cols-2">
            {filtered.map(m => {
              const c = catOf(m.category);
              const no = meetingNo(m.meetingId);
              const external = m.kind !== 'pdf' && m.kind !== 'image';
              return (
                <li key={m.id} className="rounded-xl bg-surf border border-line hover:bg-surf2 transition-colors">
                  <a href={m.url} target={external ? '_blank' : undefined} rel="noopener noreferrer"
                    onClick={e => { if (m.url.startsWith('#demo')) { e.preventDefault(); alert('Demo — w wersji docelowej tu otworzy się plik.'); } }}
                    className="flex items-start gap-3 px-3 pt-2.5 pb-1.5">
                    {/* podgląd (prowadzący 03.12): miniatura z bazy albo samo zdjęcie; inaczej ikona kategorii */}
                    {m.thumb || (m.kind === 'image' && !m.url.startsWith('#'))
                      ? <img src={m.thumb ?? m.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                          className="w-20 h-20 rounded-lg object-cover bg-surf2 shrink-0" />
                      : <span className="w-9 h-9 rounded-lg bg-surf2 flex items-center justify-center shrink-0 text-acc"><c.icon className="w-4 h-4" /></span>}
                    <span className="flex-1 min-w-0">
                      <span className="block text-base md:text-sm font-semibold text-fg leading-snug">{m.title}</span>
                      {m.author && <span className="block text-xs text-fg2">{m.author}</span>}
                      <span className="block text-xs text-mut2">{c.label} · {FORMAT[m.kind]} · dodano {fmtShort(m.addedAt)}</span>
                      {m.note && <span className="block text-xs text-mut mt-0.5">{m.note}</span>}
                    </span>
                    {external ? <ExternalLink className="w-3.5 h-3.5 text-mut2 shrink-0 mt-1" /> : <Link2 className="w-3.5 h-3.5 text-mut2 shrink-0 mt-1" />}
                  </a>
                  {m.wa && <WaBlok wa={m.wa} pad={m.thumb || m.kind === 'image' ? 'pl-[6.5rem]' : 'pl-[3.75rem]'} />}
                  <div className={`px-3 pb-2.5 ${m.thumb || m.kind === 'image' ? 'pl-[6.5rem]' : 'pl-[3.75rem]'}`}>
                    {no >= 0
                      ? <button onClick={() => onOpenMeeting(meetings[no].id)} className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-sky-500/10 text-acc border border-sky-400/25 hover:bg-sky-500/20 cursor-pointer" title="Pokaż w kalendarzu">
                          <CalendarDays className="w-3 h-3" />Zajęcia {no + 1} · {fmtShort(meetings[no].date)}{meetings[no].topic ? ` · ${meetings[no].topic}` : ''}
                        </button>
                      : <span className="inline-flex text-xs px-2 py-0.5 rounded-full bg-surf2 text-mut border border-line">luźne — bez zajęć</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      <p className="text-xs text-mut2">PDF i obrazy trzymamy u siebie; filmy, nagrania, podcasty i książki zawsze jako link do zewnętrznego źródła.</p>
    </div>
  );
};
