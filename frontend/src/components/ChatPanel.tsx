// PATH: src/components/ChatPanel.tsx | REQ-ID: TERAPIA-CHAT-02
// Czat „trochę jak WhatsApp” (Bartek 08.10): odpowiedź na wiadomość, reakcje emotkami, panel emotek,
// załączniki (20 MB/plik, 40 MB/osobę), admin usuwa pliki, ogłoszenia prowadzącej przypięte na górze.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, CornerUpLeft, Download, File as FileIcon, FileText, Film, Image as ImageIcon, Music, Paperclip, Pin, Send, Smile, Trash2, Users, X } from 'lucide-react';
import type { Announcement, Attachment, Member, Message } from '../types/group';
import { dayKey, fmtDayLabel, fmtDayLong, fmtRelative, fmtTime } from '../services/format';
import { ACCEPT, checkFile, compressImage, fmtSize, MAX_USER_TOTAL, toAttachment } from '../services/files';
import { Avatar } from './ProfilePanel';
import { MessageBody } from './MessageBody';
import { CHAT_EMOJI_PICKER, CHAT_QUICK_REACTIONS } from '../config/ui.config';

// Reakcje i panel emotek — edytuj w src/config/ui.config.ts.
const QUICK = CHAT_QUICK_REACTIONS;

interface Props {
  messages: Message[]; members: Member[]; announcements: Announcement[];
  currentUserId: string; isAdmin: boolean; isDemo: boolean;
  /** Telefon: czat na całą wysokość ekranu, przewija się tylko lista wiadomości. */
  fill?: boolean;
  onSend: (body: string, opts: { replyTo?: string; attachment?: Attachment }) => void;
  onReact: (id: string, emoji: string) => void;
  onDeleteAttachment: (id: string, by: 'admin' | 'author') => void;
  onDeleteMessage: (id: string, by: 'admin' | 'author', reason?: string) => void;
}

const ZoomImg: React.FC<{ url: string; thumb?: string }> = ({ url, thumb }) => {
  const [ready, setReady] = useState(!thumb);
  return (
    <>
      {!ready && <img src={thumb} alt="" className="max-w-full max-h-full rounded-lg" />}
      <img src={url} alt="" onLoad={() => setReady(true)} className={ready ? 'max-w-full max-h-full rounded-lg' : 'hidden'} />
    </>
  );
};

const nameOf = (members: Member[], id: string) => members.find(m => m.id === id)?.name ?? 'Uczestnik';

const osob = (n: number) => n === 1 ? 'osoba' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'osoby' : 'osób';

/** Karta osoby i lista grupy (jak „informacje o grupie / kontakcie” w WhatsApp). Pokazuje tylko to, co osoba
 *  udostępniła — group_members() w bazie wycina ukryte zdjęcie i opis; e-mail nigdy tu nie trafia. */
const MemberSheet: React.FC<{ members: Member[]; selfId: string; personId: string; onPick: (id: string) => void; onClose: () => void }> = ({ members, selfId, personId, onPick, onClose }) => {
  const person = personId === 'list' ? undefined : members.find(m => m.id === personId);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose} role="dialog" aria-modal="true" aria-label={person ? `Profil: ${person.name}` : 'Członkowie grupy'}>
      <div className="w-full sm:max-w-md max-h-[85dvh] overflow-y-auto bg-panel border border-line rounded-t-3xl sm:rounded-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-fg" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-2">
          {person && <button onClick={() => onPick('list')} className="tap px-3 rounded-full text-base text-acc hover:bg-surf2 cursor-pointer">← Grupa</button>}
          <span className="flex-1" />
          <button onClick={onClose} className="tap w-11 h-11 flex items-center justify-center rounded-full text-mut hover:bg-surf2 cursor-pointer" aria-label="Zamknij"><X className="w-5 h-5" /></button>
        </div>
        {person ? (
          <div className="flex flex-col items-center text-center gap-2 pb-2">
            <Avatar emoji={person.emoji} color={person.color} photo={person.photo} size={112} />
            <div className="text-xl font-bold break-words max-w-full">{person.name}{person.id === selfId && <span className="text-mut font-normal"> (Ty)</span>}</div>
            <div className="text-sm text-mut">{person.role === 'therapist' ? 'Prowadząca' : 'Uczestnik'}</div>
            {person.about
              ? <p className="mt-2 w-full text-left text-base text-fg2 whitespace-pre-line break-words rounded-2xl bg-surf border border-line p-3">{person.about}</p>
              : person.id === selfId && <p className="mt-2 text-sm text-mut2">Zdjęcie i opis dla grupy ustawisz w Ustawieniach → Profil.</p>}
          </div>
        ) : (
          <>
            <div className="text-lg font-bold mb-2 px-1">Grupa · {members.length} {osob(members.length)}</div>
            <ul className="space-y-1">
              {members.map(m => (
                <li key={m.id}>
                  <button onClick={() => onPick(m.id)} className="tap w-full flex items-center gap-3 px-2 py-1.5 rounded-2xl text-left hover:bg-surf2 cursor-pointer">
                    <Avatar emoji={m.emoji} color={m.color} photo={m.photo} size={44} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-base font-semibold truncate">{m.name}{m.id === selfId && <span className="text-mut font-normal"> (Ty)</span>}</span>
                      <span className="block text-sm text-mut truncate">{m.role === 'therapist' ? 'Prowadząca' : m.about || 'Uczestnik'}</span>
                    </span>
                    <ChevronRight className="w-5 h-5 text-mut2 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
};

const FileChip: React.FC<{ a: Attachment; mine: boolean }> = ({ a, mine }) => {
  const Icon = a.kind === 'pdf' || a.kind === 'txt' ? FileText : a.kind === 'video' ? Film : a.kind === 'audio' ? Music : a.kind === 'image' ? ImageIcon : FileIcon;
  return (
    <a href={a.url} target="_blank" rel="noopener noreferrer" download={a.name}
      onClick={e => { if (a.url.startsWith('#demo')) { e.preventDefault(); alert(a.url === '#demo-wygasl' ? 'Demo — plik był tylko w tej karcie do odświeżenia strony.' : 'Demo — plik przykładowy, nie ma go naprawdę.'); } }}
      className={`mt-1 flex items-center gap-2.5 p-2 rounded-xl border ${mine ? 'border-sky-400/30 bg-sky-500/10' : 'border-line bg-surf2'}`}>
      <span className="w-10 h-10 rounded-lg bg-surf flex items-center justify-center shrink-0 text-acc"><Icon className="w-5 h-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-fg truncate">{a.name}</span>
        <span className="block text-xs text-mut">{a.kind.toUpperCase()} · {fmtSize(a.size)}</span>
      </span>
      <Download className="w-4 h-4 text-mut shrink-0" />
    </a>
  );
};

export const ChatPanel: React.FC<Props> = ({ messages, members, announcements, currentUserId, isAdmin, isDemo, fill, onSend, onReact, onDeleteAttachment, onDeleteMessage }) => {
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState<string | null>(null);   // 'list' = lista grupy, inaczej id osoby
  // lista „Grupa”: tylko przyjęci (admin dostaje z bazy też oczekujących i zaproszenia — te są w panelu Admin)
  const group = useMemo(() => members.filter(m => m.status === 'approved' && !m.id.startsWith('invite:'))
    .sort((a, b) => Number(b.role === 'therapist') - Number(a.role === 'therapist') || a.name.localeCompare(b.name, 'pl')), [members]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiCat, setEmojiCat] = useState(0);                 // aktywna zakładka panelu emotek
  const [active, setActive] = useState<string | null>(null);   // wiadomość z otwartymi akcjami
  const [flash, setFlash] = useState<string | null>(null);     // podświetlenie po skoku do cytatu
  const [zoom, setZoom] = useState<{ url: string; thumb?: string } | null>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const used = useMemo(() => messages.filter(m => m.authorId === currentUserId && m.attachment && !m.attachmentDeleted)
    .reduce((s, m) => s + (m.attachment?.size ?? 0), 0), [messages, currentUserId]);
  const pinned = useMemo(() => [...announcements].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.date.localeCompare(a.date)), [announcements]);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages.length]);
  // telefon: klawiatura zmienia wysokość — jeśli byliśmy przy końcu rozmowy, zostań przy końcu (jak WhatsApp)
  useEffect(() => {
    const vv = window.visualViewport, el = listRef.current;
    if (!fill || !vv || !el) return;
    let atEnd = true;
    const onScroll = () => { atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
    const onResize = () => { if (atEnd) requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight })); };
    el.addEventListener('scroll', onScroll, { passive: true });
    vv.addEventListener('resize', onResize);
    return () => { el.removeEventListener('scroll', onScroll); vv.removeEventListener('resize', onResize); };
  }, [fill]);
  // podgląd zdjęcia: Esc zamyka
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  const jumpTo = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el || !listRef.current) return;
    listRef.current.scrollTo({ top: el.offsetTop - 60, behavior: 'smooth' });
    setFlash(id); setTimeout(() => setFlash(null), 1600);
  };

  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.files?.[0]; e.target.value = '';
    if (!raw) return;
    const f = await compressImage(raw);   // zdjęcie → max 1920 px, JPEG 0,82
    const problem = checkFile(f, used);
    if (problem) { setErr(problem); setFile(null); return; }
    setErr(''); setFile(f);
  };

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!text.trim() && !file) return;
    if (file) { const problem = checkFile(file, used); if (problem) { setErr(problem); return; } }
    onSend(text, { replyTo: replyTo ?? undefined, attachment: file ? toAttachment(file) : undefined });
    setText(''); setFile(null); setReplyTo(null); setErr(''); setEmojiOpen(false);
  };

  // wysokość pola za treścią — także po wysłaniu i po wstawieniu emotki (wcześniej po wysłaniu zostawało wysokie, 11.12)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const addEmoji = (em: string) => {
    const el = inputRef.current;
    const pos = el?.selectionStart ?? text.length;
    setText(t => t.slice(0, pos) + em + t.slice(pos));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos + em.length, pos + em.length); });
  };

  const replyMsg = replyTo ? messages.find(m => m.id === replyTo) : undefined;

  return (
    <div className={`flex flex-col ${fill ? 'h-full min-h-0' : ''}`}>
      {/* „Grupa · N osób” — jak nagłówek grupy w WhatsApp: lista członków i ich profile */}
      {group.length > 0 && (
        <button onClick={() => setSheet('list')} className="tap mx-3 mt-1 mb-1 flex items-center gap-2 px-3 rounded-xl bg-surf border border-line text-left cursor-pointer hover:bg-surf2">
          <Users className="w-5 h-5 text-acc shrink-0" />
          <span className="flex -space-x-2 shrink-0" aria-hidden="true">
            {group.slice(0, 4).map(m => <Avatar key={m.id} emoji={m.emoji} color={m.color} photo={m.photo} size={26} />)}
          </span>
          <span className="flex-1 min-w-0 text-base text-fg truncate">Grupa · {group.length} {osob(group.length)}</span>
          <ChevronRight className="w-5 h-5 text-mut2 shrink-0" />
        </button>
      )}
      {/* przypięte ogłoszenia prowadzącej */}
      {pinned.length > 0 && (
        <div className="mx-3 mt-1 mb-1 rounded-xl border border-amber-300/30 bg-amber-400/10">
          <button onClick={() => setPinsOpen(v => !v)} aria-expanded={pinsOpen} className="tap w-full flex items-center gap-2 px-3 py-2 text-left cursor-pointer">
            <Pin className="w-4 h-4 text-warn shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-xs uppercase tracking-wider text-warn font-semibold">Przypięte ogłoszenia · {pinned.length}</span>
              {!pinsOpen && <span className="block text-sm text-fg truncate">{pinned[0].title}</span>}
            </span>
          </button>
          {pinsOpen && (
            <ul className="px-3 pb-3 space-y-2">
              {pinned.map(a => (
                <li key={a.id} className="rounded-lg bg-surf border border-line p-2.5">
                  <div className="text-xs text-mut">{nameOf(members, a.authorId)} · {fmtRelative(a.date)}</div>
                  <div className="text-sm font-bold text-fg">{a.title}</div>
                  <div className="text-sm text-fg2 whitespace-pre-line">{a.body}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* wiadomości */}
      <div ref={listRef} data-rr-lista className={`relative ${fill ? 'flex-1 min-h-0' : 'h-[min(60dvh,560px)]'} overflow-y-auto overflow-x-hidden overscroll-y-contain px-3 py-3 space-y-2.5`} onClick={() => setActive(null)}>
        {messages.map((m, i) => {
          // separator dnia jak w WhatsAppie (prowadzący 11.12): Dzisiaj / Wczoraj / dzień tygodnia / data
          const sep = i === 0 || dayKey(messages[i - 1].date) !== dayKey(m.date)
            ? <div className="flex justify-center py-1" role="separator"><span className="px-3 py-1 rounded-full bg-head border border-line text-xs font-medium text-fg2 shadow-sm">{fmtDayLabel(m.date)}</span></div>
            : null;
          const mine = m.authorId === currentUserId;
          const a = members.find(x => x.id === m.authorId);
          const inGroup = !!a && group.some(x => x.id === a.id);   // karta tylko dla osób z listy „Grupa”
          const quoted = m.replyTo ? messages.find(x => x.id === m.replyTo) : undefined;
          const reacts = Object.entries(m.reactions ?? {}).filter(([, ids]) => ids.length > 0);
          const canDeleteFile = !!m.attachment && !m.attachmentDeleted && !m.deleted && (isAdmin || mine);
          if (m.deleted) {
            return (
              <React.Fragment key={m.id}>{sep}
              <div id={`msg-${m.id}`} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className="max-w-[82%] rounded-2xl px-3.5 py-2 border border-dashed border-line text-sm italic text-mut">
                  🚫 Wiadomość usunięta{m.deleted.by === 'admin' ? ' przez prowadzącą — niezgodna z zasadami grupy' : ' przez autora'}{m.deleted.reason ? ` (${m.deleted.reason})` : ''}
                </div>
              </div>
              </React.Fragment>
            );
          }
          return (
            <React.Fragment key={m.id}>{sep}
            <div id={`msg-${m.id}`} className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
              {!mine && (a && inGroup
                ? <button onClick={e => { e.stopPropagation(); setSheet(a.id); }} className="shrink-0 rounded-full cursor-pointer p-[7px] -m-[7px]" aria-label={`Profil: ${a.name}`}><Avatar emoji={a.emoji} color={a.color} photo={a.photo} size={30} /></button>
                : <Avatar emoji={a?.emoji} color={a?.color} photo={a?.photo} size={30} />)}
              <div className={`max-w-[82%] min-w-0 ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
                <div
                  onClick={e => { e.stopPropagation(); setActive(active === m.id ? null : m.id); }}
                  className={`max-w-full min-w-0 overflow-hidden rounded-2xl px-3.5 py-2 cursor-pointer transition-shadow ${mine ? 'bg-sky-500/20 border border-sky-400/25 rounded-br-md' : 'bg-surf border border-line rounded-bl-md'} ${flash === m.id ? 'ring-2 ring-amber-400' : ''}`}>
                  {/* jak WhatsApp: imię tylko przy cudzych; czas na dole po prawej (prowadzący 11.12) */}
                  {!mine && <div className="text-xs mb-0.5">{a && inGroup
                    ? <button onClick={e => { e.stopPropagation(); setSheet(a.id); }} className="inline-block py-3 -my-3 pr-2 font-semibold text-fg2 hover:underline cursor-pointer">{a.name}</button>
                    : <span className="font-semibold text-fg2">{nameOf(members, m.authorId)}</span>}</div>}
                  {quoted && (
                    <button onClick={e => { e.stopPropagation(); jumpTo(quoted.id); }}
                      className="mb-1.5 block w-full min-w-0 max-w-full overflow-hidden text-left border-l-4 border-sky-400/70 bg-black/5 rounded-md px-2 py-1 cursor-pointer">
                      <span className="block text-xs font-semibold text-acc">{quoted.authorId === currentUserId ? 'Ty' : nameOf(members, quoted.authorId)}</span>
                      <span className="block text-sm text-fg2 truncate">{quoted.body || (quoted.attachment ? `📎 ${quoted.attachment.name}` : '…')}</span>
                    </button>
                  )}
                  {m.attachment && !m.attachmentDeleted && (
                    m.attachment.kind === 'image'
                      ? <button onClick={e => { e.stopPropagation(); setZoom({ url: m.attachment!.url, thumb: m.attachment!.thumbUrl }); }} className="block mt-1 cursor-zoom-in" aria-label={`Powiększ zdjęcie ${m.attachment.name}`}>
                          {/* w liście miniatura; pełne zdjęcie dopiero po stuknięciu (Bartek 12.10) */}
                          <img src={m.attachment.thumbUrl ?? m.attachment.url} alt={m.attachment.name} loading="lazy" decoding="async"
                            onError={e => { const img = e.currentTarget, full = m.attachment!.url; if (img.dataset.fb || full.startsWith('#')) return; img.dataset.fb = '1'; img.src = full; }}
                            className="block w-60 max-w-full h-auto max-h-72 object-cover rounded-xl border border-line" /></button>
                      : m.attachment.kind === 'video'
                        ? <video src={m.attachment.url} controls playsInline preload="metadata" className="mt-1 block w-64 max-w-full max-h-72 rounded-xl border border-line" onClick={e => e.stopPropagation()} />
                        : <FileChip a={m.attachment} mine={mine} />
                  )}
                  {m.attachmentDeleted && <div className="mt-1 text-sm italic text-mut">🗑 Plik usunięty{m.attachmentDeleted === 'admin' ? ' przez prowadzącą' : ''}</div>}
                  {/* tekst renderowany jako tekst — nigdy jako HTML; linki klikalne, YouTube z miniaturą */}
                  {m.body && <MessageBody body={m.body} />}
                  <div className="mt-0.5 -mb-0.5 text-right text-xs text-mut leading-4"><time dateTime={m.date} title={`${fmtDayLong(m.date)}, ${fmtTime(m.date)}`}>{fmtTime(m.date)}</time></div>
                </div>
                {reacts.length > 0 && (
                  <div className={`-mt-1.5 flex flex-wrap gap-1 ${mine ? 'justify-end pr-2' : 'pl-2'}`}>
                    {reacts.map(([em, ids]) => (
                      <button key={em} onClick={() => onReact(m.id, em)} title={ids.map(id => (id === currentUserId ? 'Ty' : nameOf(members, id))).join(', ')}
                        className={`relative before:content-[''] before:absolute before:-inset-2 px-1.5 h-7 rounded-full text-sm border shadow-sm cursor-pointer ${ids.includes(currentUserId) ? 'bg-sky-500/20 border-sky-400/40' : 'bg-head border-line'}`}>
                        {em}{ids.length > 1 ? <span className="ml-0.5 text-xs text-fg2">{ids.length}</span> : null}
                      </button>
                    ))}
                  </div>
                )}
                {active === m.id && (
                  <div className="mt-1 flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-head border border-line shadow-lg" onClick={e => e.stopPropagation()}>
                    {QUICK.map(em => (
                      <button key={em} onClick={() => { onReact(m.id, em); setActive(null); }} className="w-11 h-11 text-xl rounded-full hover:bg-surf2 cursor-pointer" aria-label={`Reakcja ${em}`}>{em}</button>
                    ))}
                    <button onClick={() => { setReplyTo(m.id); setActive(null); inputRef.current?.focus(); }} className="tap flex items-center gap-1 px-3 rounded-full text-sm text-fg hover:bg-surf2 cursor-pointer"><CornerUpLeft className="w-4 h-4" />Odpowiedz</button>
                    {canDeleteFile && (
                      <button onClick={() => { if (confirm(`Usunąć plik „${m.attachment!.name}”?`)) { onDeleteAttachment(m.id, isAdmin && !mine ? 'admin' : 'author'); setActive(null); } }}
                        className="tap flex items-center gap-1 px-3 rounded-full text-sm text-bad hover:bg-rose-500/10 cursor-pointer"><Trash2 className="w-4 h-4" />Usuń plik</button>
                    )}
                    {(isAdmin || mine) && (
                      <button onClick={() => {
                        if (isAdmin && !mine) {
                          const reason = prompt('Usunąć wiadomość niezgodną z zasadami grupy? Możesz podać krótki powód (widoczny dla grupy) albo zostawić puste.', 'obraźliwa treść');
                          if (reason !== null) { onDeleteMessage(m.id, 'admin', reason.trim() || undefined); setActive(null); }
                        } else if (confirm('Usunąć tę wiadomość?')) { onDeleteMessage(m.id, 'author'); setActive(null); }
                      }} className="tap flex items-center gap-1 px-3 rounded-full text-sm text-bad hover:bg-rose-500/10 cursor-pointer">
                        <Trash2 className="w-4 h-4" />{isAdmin && !mine ? 'Usuń wiadomość (zasady)' : 'Usuń wiadomość'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            </React.Fragment>
          );
        })}
      </div>

      {/* pisanie */}
      <div className="border-t border-line p-2.5 space-y-2">
        {replyMsg && (
          <div className="flex items-center gap-2 rounded-xl bg-surf border-l-4 border-sky-400/70 px-3 py-1.5">
            <CornerUpLeft className="w-4 h-4 text-acc shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-semibold text-acc">Odpowiedź do: {replyMsg.authorId === currentUserId ? 'Ty' : nameOf(members, replyMsg.authorId)}</span>
              <span className="block text-sm text-fg2 truncate">{replyMsg.body || replyMsg.attachment?.name}</span>
            </span>
            <button onClick={() => setReplyTo(null)} className="tap w-10 flex items-center justify-center text-mut cursor-pointer" aria-label="Anuluj odpowiedź"><X className="w-4 h-4" /></button>
          </div>
        )}
        {file && (
          <div className="flex items-center gap-2 rounded-xl bg-surf border border-line px-3 py-1.5">
            <Paperclip className="w-4 h-4 text-acc shrink-0" />
            <span className="flex-1 min-w-0 text-sm text-fg truncate">{file.name} · {fmtSize(file.size)}</span>
            <button onClick={() => setFile(null)} className="tap w-10 flex items-center justify-center text-mut cursor-pointer" aria-label="Usuń załącznik"><X className="w-4 h-4" /></button>
          </div>
        )}
        {err && <p className="text-sm text-bad px-1">{err}</p>}
        {emojiOpen && (
          <div className="rounded-xl bg-surf border border-line overflow-hidden">
            <div role="tablist" aria-label="Kategorie emotek" className="flex gap-1 p-1 border-b border-line overflow-x-auto">
              {CHAT_EMOJI_PICKER.map((c, i) => (
                <button key={c.label} type="button" role="tab" aria-selected={emojiCat === i} onClick={() => setEmojiCat(i)}
                  className={`tap shrink-0 flex items-center gap-1 px-3 rounded-full text-sm border cursor-pointer ${emojiCat === i ? 'bg-sky-500/20 border-sky-400/30 text-fg font-semibold' : 'border-transparent text-mut hover:bg-surf2'}`}>
                  <span className="text-base" aria-hidden="true">{c.emoji[0]}</span>{c.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-0.5 p-1.5 max-h-48 overflow-y-auto">
              {(CHAT_EMOJI_PICKER[emojiCat] ?? CHAT_EMOJI_PICKER[0])?.emoji.map(em => (
                <button key={em} type="button" onClick={() => addEmoji(em)} className="tap h-11 text-xl rounded-lg hover:bg-surf2 cursor-pointer" aria-label={em}>{em}</button>
              ))}
            </div>
          </div>
        )}
        {/* jak WhatsApp (prowadzący 11.12): emotki i spinacz W polu, pole jednoliniowe rośnie z treścią */}
        <form onSubmit={submit} className="flex items-end gap-1.5">
          <div className="flex-1 min-w-0 flex items-end bg-surf border border-line rounded-3xl focus-within:border-sky-400/40">
          <button type="button" onClick={() => setEmojiOpen(v => !v)} aria-pressed={emojiOpen} className={`tap w-11 h-11 shrink-0 flex items-center justify-center rounded-full cursor-pointer ${emojiOpen ? 'text-acc' : 'text-mut hover:text-fg'}`} aria-label="Emotki"><Smile className="w-5 h-5" /></button>
          <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={pickFile} />
          <textarea ref={inputRef} rows={1} value={text} maxLength={2000}
            onFocus={() => { if (fill) document.documentElement.classList.add('rr-typing'); }}
            onBlur={() => { if (fill) document.documentElement.classList.remove('rr-typing'); }}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 1024px)').matches) { e.preventDefault(); submit(); } }}
            placeholder="Wiadomość" aria-label="Wiadomość do grupy"
            className="flex-1 min-w-0 resize-none bg-transparent py-2.5 text-base leading-6 text-fg placeholder:text-mut2 focus:outline-none" />
          <button type="button" onClick={() => fileRef.current?.click()} className="tap w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-mut hover:text-fg cursor-pointer" aria-label="Dołącz plik"><Paperclip className="w-5 h-5" /></button>
          </div>
          <button type="submit" disabled={!text.trim() && !file} className="tap w-11 h-11 shrink-0 flex items-center justify-center rounded-full bg-sky-500/30 text-acc border border-sky-400/40 disabled:opacity-30 cursor-pointer" aria-label="Wyślij"><Send className="w-5 h-5" /></button>
        </form>
        {/* Telefon (fill): bez paska limitu i dopisku demo — każda linia to mniej rozmowy (Bartek 11.10); limit pilnuje
            checkFile/baza i pokazuje komunikat dopiero przy przekroczeniu. Na komputerze zostaje. */}
        {!fill && (
          <div className="flex items-center gap-2 px-1">
            <div className="flex-1 h-1.5 rounded-full bg-surf2 overflow-hidden" aria-hidden="true"><div className="h-full bg-sky-400" style={{ width: `${Math.min(100, (used / MAX_USER_TOTAL) * 100)}%` }} /></div>
            <span className="text-xs text-mut">Twoje pliki: {fmtSize(used)} / 40 MB · do 20 MB na plik</span>
          </div>
        )}
        {isDemo && !fill && <p className="px-1 text-xs text-mut2">Demo: wiadomości i pliki zostają tylko w tej przeglądarce (pliki — do odświeżenia strony).</p>}
      </div>

      {sheet && <MemberSheet members={group} selfId={currentUserId} personId={sheet} onPick={setSheet} onClose={() => setSheet(null)} />}

      {zoom && (
        <div className="fixed inset-0 z-[90] bg-black/85 flex items-center justify-center p-3" onClick={() => setZoom(null)} role="dialog" aria-label="Zdjęcie">
          {/* najpierw miniatura (jest już w pamięci), pełne zdjęcie podmienia ją po wczytaniu */}
          <ZoomImg key={zoom.url} url={zoom.url} thumb={zoom.thumb} />
          <button onClick={e => { e.stopPropagation(); setZoom(null); }} aria-label="Zamknij zdjęcie" title="Zamknij"
            className="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3 w-11 h-11 flex items-center justify-center rounded-full bg-black/60 text-white border border-white/30 text-2xl leading-none cursor-pointer">✕</button>
        </div>
      )}
    </div>
  );
};
