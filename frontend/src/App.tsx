// PATH: src/App.tsx | REQ-ID: TERAPIA-APP-02 (powłoka z Luna2)
// Układ jak w Luna2: pierwszy ekran = sama tapeta z nazwą grupy; panele dopiero po przewinięciu.
// Komputer: siatka paneli (kalendarz = sedno, media zwijane). Telefon/tablet: karuzela ekranów przesuwanych palcem.
import React, { useEffect, useRef, useState } from 'react';
import { BookHeart, CalendarDays, ChevronDown, Eye, LogOut, Settings, ShieldCheck, User, Users } from 'lucide-react';
import { HomeworkPanel } from './components/HomeworkPanel';
import { Wallpaper } from './components/Wallpaper';
import { SettingsModal } from './components/SettingsModal';
import { Avatar } from './components/ProfilePanel';
import { Carousel, CarouselHandle, Slide } from './components/Carousel';
import { useIsDark, useWallpaper } from './hooks/useWallpaper';
import { PWAInstallButton } from './components/PWAInstallButton';
import { useTheme } from './hooks/useTheme';
import { useUiSync } from './hooks/useUiSync';
import { useLayout } from './hooks/useLayout';
import { usePanelLayout } from './hooks/usePanelLayout';
import { useGroup } from './hooks/useGroup';
import { PanelContainer } from './components/PanelContainer';
import { APP_BUILD, APP_VERSION, UpdateGuard } from './services/appUpdate';
import { MeetingsPanel, MembersPanel } from './components/panels';
import { ChatPanel } from './components/ChatPanel';
import { RulesPanel } from './components/RulesPanel';
import { Onboarding, validateFirstName } from './components/Onboarding';
import { RULES_VERSION } from './demo/rules';
import { MediaLibrary } from './components/MediaLibrary';
import { ScheduleEditor } from './components/ScheduleEditor';
import { ArchivePanel } from './components/ArchivePanel';
import type { PanelId } from './types/panelLayout';
import { NAV_SCREENS } from './config/ui.config';
import type { Member } from './types/group';
import { clearProfile, DEFAULT_PROFILE, loadProfile, Profile, publicView, saveProfile } from './services/profile';
import { useAuth, type MemberRow } from './components/AuthGate';
import { supabaseSource } from './services/groupData';
import { NoteNotice } from './components/NoteNotice';

/** Faza 2: profil z bazy (wiersz members) w kształcie profilu aplikacji. */
function profileFromMember(m: MemberRow): Profile {
  return { ...DEFAULT_PROFILE, pseudonym: m.name, emoji: m.emoji, color: m.color, realName: m.real_name, about: m.about,
    photoDataUrl: m.photo_url ?? undefined, avatarKind: m.photo_url ? 'photo' : 'emoji',
    show: { photo: m.show_photo, realName: m.show_real_name, about: m.show_about } };
}

/** Pola wiersza members, które uczestnik zmienia z ekranu profilu. */
function memberRow(p: Profile): Record<string, unknown> {
  const photo = p.photoDataUrl ?? null;
  return { name: p.pseudonym.trim(), emoji: p.emoji, color: p.color, real_name: p.realName, about: p.about, photo_url: photo,
    show_photo: !!photo && p.show.photo, show_real_name: p.show.realName, show_about: p.show.about };
}

/** Prywatny dzienniczek samoobserwacji — osobna aplikacja (GitHub Pages). */
export const DZIENNICZEK_URL = 'https://consis-redroad.github.io/dzienniczek/';

/** Nazwy i ikonki ekranów — edytuj w src/config/ui.config.ts (NAV_SCREENS). */
const SHORT = NAV_SCREENS;


export default function App() {
  const g = useGroup();
  const auth = useAuth();
  const live = auth.mode === 'supabase';
  const theme = useTheme();
  const wall = useWallpaper();
  const dark = useIsDark();
  const layout = useLayout();   // telefon/komputer — nasze ustawienie, nie tryb przeglądarki (Bartek 11.10)
  const mobile = layout.mobile;
  const carousel = useRef<CarouselHandle>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [meetingId, setMeetingId] = useState<string | undefined>();
  // FAZA 0: przełącznik widoku tylko w demo. FAZA 1: rola z bazy (członkostwo + RLS), bez przełącznika.
  const [demoAdmin, setIsAdmin] = useState<boolean>(() => { try { return localStorage.getItem('terapia_demo_view') === 'admin'; } catch { return false; } });
  const setView = (admin: boolean) => { setIsAdmin(admin); try { localStorage.setItem('terapia_demo_view', admin ? 'admin' : 'user'); } catch { /* ignoruj */ } };
  const isAdmin = live ? auth.isAdmin : demoAdmin;
  const { panels, toggleCollapse, toggleVisibility, reorderPanels, movePanelStep, resetLayout } = usePanelLayout();
  const [draggedId, setDraggedId] = useState<PanelId | null>(null);
  const [localProfile, setProfileState] = useState<Profile>(loadProfile);
  // Faza 2: profil (też miniatura zdjęcia, 0011) z bazy — ten sam na każdym urządzeniu.
  // `draft` = zmiany w locie, zanim baza je potwierdzi (inaczej przełącznik „wracał” do odpowiedzi serwera).
  const [draft, setDraft] = useState<Profile | null>(null);
  const pending = useRef<Record<string, unknown>>({});   // zmienione pola czekające na zapis (późniejsze wygrywają)
  const saving = useRef(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const authRef = useRef(auth); authRef.current = auth;
  const fromDb = live && auth.member ? { ...localProfile, ...profileFromMember(auth.member) } : localProfile;
  const profile = live && draft ? draft : fromDb;
  // Zgoda na zasady + regulamin — wersjonowana: zmiana zasad (RULES_VERSION) = ponowna akceptacja.
  const [consent, setConsent] = useState<{ version: string; at: string } | null>(() => { try { return JSON.parse(localStorage.getItem('terapia_consent_v1') ?? 'null'); } catch { return null; } });
  const [consentAgain, setConsentAgain] = useState(false);
  // Faza 2: imię i zgodę pilnuje bramka logowania (AuthGate); tu tylko ponowne pokazanie z zakładki Zasady.
  const needOnboarding = consentAgain || (!live && (!consent || consent.version !== RULES_VERSION || !!validateFirstName(profile.pseudonym)));
  const finishOnboarding = (firstName: string) => {
    const c = { version: RULES_VERSION, at: new Date().toISOString() };
    try { localStorage.setItem('terapia_consent_v1', JSON.stringify(c)); } catch { /* ignoruj */ }
    setConsent(c); setConsentAgain(false);
    const p = { ...profile, pseudonym: firstName.trim() }; setProfileState(p); saveProfile(p);
    if (live) void auth.accept(firstName);
  };
  const setProfile = (p: Profile) => {
    // w grupie zdjęcie żyje w bazie — lokalnie nie trzymamy kopii (inny telefon / wylogowanie)
    const local = live ? { ...p, photoDataUrl: undefined } : p;
    setProfileState(local); saveProfile(local);
    if (!live) return;
    // Faza 2: profil idzie do bazy (adwersarz 13.10, 3 rundy):
    // - wysyłamy TYLKO pola, które użytkownik właśnie zmienił (różnica względem ekranu przed kliknięciem) — drugie
    //   urządzenie nie cofnie np. ukrycia zdjęcia, bo nie wyśle przełącznika, którego nie ruszało;
    // - zapisy ŚCIŚLE po kolei: następny idzie dopiero po odpowiedzi na poprzedni (celowo bez limitu czasu — po nim
    //   nowszy zapis mógłby wyprzedzić spóźniony starszy); w trakcie ekran profilu pokazuje „Zapisuję…”;
    // - zmiany w trakcie zapisu scalają się w jeden następny zapis; imię zapisuje się dopiero po wyjściu z pola.
    const before = memberRow(profile), after = memberRow(p);
    const patch = Object.fromEntries(Object.entries(after).filter(([k, v]) => before[k] !== v && !(k === 'name' && v === '')));
    if (!Object.keys(patch).length) return;
    setDraft(p);
    pending.current = { ...pending.current, ...patch };
    void pumpProfile();
  };
  const pumpProfile = async () => {
    if (saving.current) return;
    saving.current = true; setProfileSaving(true);
    try {
      while (Object.keys(pending.current).length) {
        const patch = pending.current; pending.current = {};
        try { await authRef.current.saveMember(patch as Partial<MemberRow>); }
        catch (e) {
          pending.current = {};   // ekran wraca do stanu bazy — użytkownik widzi, co faktycznie jest zapisane
          if (authRef.current.uid) alert(`Nie zapisano profilu: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      saving.current = false; setProfileSaving(false);
      setDraft(null);
    }
  };
  // Wygląd przy profilu w bazie: ten sam na każdym urządzeniu, przeżywa aktualizacje (Bartek 11.10)
  const uiSync = useUiSync({ live, uid: auth.uid, ready: !!auth.member, ui: auth.member?.ui, localMode: theme.mode, localWallpaper: wall.choice, setMode: theme.setMode, applyWallpaper: wall.applyChoice });
  const pub = publicView(profile);
  // „Ty” jako członek grupy — wyłącznie z danych, które uczestnik pokazał (publicView).
  const me: Member = { id: g.currentUserId, name: pub.name, role: 'participant', status: 'approved', emoji: profile.emoji, color: profile.color, photo: pub.usePhoto ? profile.photoDataUrl : undefined, about: pub.about || undefined };
  // „Ty” w grupie zawsze tak, jak widzą Cię inni (baza oddaje właścicielowi jego zdjęcie i opis także ukryte)
  const members = live ? g.members.map(m => m.id === g.currentUserId ? { ...m, photo: me.photo, about: me.about } : m) : [...g.members, me];
  const allowed = (id: PanelId) => (id !== 'members' && id !== 'schedule') || isAdmin;
  // odwołane spotkania widzi tylko Harmonogram admina; reszta ekranów — tylko aktualny cykl
  const meetings = g.meetings.filter(m => !m.cancelled);
  const visible = panels.filter(p => p.isVisible && allowed(p.id));
  const hiddenCount = panels.filter(p => !p.isVisible && allowed(p.id)).length;
  const pendingCount = members.filter(m => m.status === 'pending').length;
  // zajętość plików na osobę (do limitu 40 MB) — widok admina
  const usage: Record<string, number> = g.usage ? { ...g.usage } : {};
  if (!g.usage) for (const m of g.messages) if (m.attachment && !m.attachmentDeleted && !m.deleted) usage[m.authorId] = (usage[m.authorId] ?? 0) + m.attachment.size;
  const hwTodo = g.homework.filter(h => !g.hwDone[h.id] && meetings.some(m => m.id === h.dueAt && new Date(m.date).getTime() + m.durationMin * 60000 > Date.now())).length;

  const openMeeting = (id: string) => {
    setMeetingId(id);
    if (mobile) { carousel.current?.goTo('meetings'); return; }
    const cal = panels.find(x => x.id === 'meetings');
    if (cal && !cal.isVisible) toggleVisibility('meetings');
    if (cal?.isCollapsed) toggleCollapse('meetings');
    setTimeout(() => document.getElementById('panel-meetings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const toContent = () => document.getElementById('tresc')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const content = (id: PanelId) => {
    if (g.loading) return <div className="p-4 text-sm text-mut2">Wczytywanie…</div>;
    switch (id) {
      case 'meetings': return <MeetingsPanel meetings={meetings} materials={g.materials} homework={g.homework} hwDone={g.hwDone} onToggleDone={g.toggleHomeworkDone} isAdmin={isAdmin} onUpdateMeeting={g.updateMeeting} selectedId={meetingId} onSelect={setMeetingId}
        myNotes={g.myNotes} onSaveNote={g.saveMyNote} onDeleteNote={g.deleteMyNote} notesStatus={g.notesStatus}
        program={g.program} programName={g.group?.programName} programError={g.programError} onSaveProgram={g.saveProgram}
        onAddHomework={g.addHomework} onUpdateHomework={g.updateHomework} onDeleteHomework={g.deleteHomework} />;
      case 'homework': return <HomeworkPanel homework={g.homework} meetings={meetings} materials={g.materials} done={g.hwDone} onToggleDone={g.toggleHomeworkDone} onOpenMeeting={openMeeting}
        isAdmin={isAdmin} onAdd={g.addHomework} onUpdate={g.updateHomework} onDelete={g.deleteHomework} />;
      case 'chat': return <ChatPanel fill={mobile} messages={g.messages} members={members} announcements={g.announcements} currentUserId={g.currentUserId} isAdmin={isAdmin} isDemo={g.isDemo}
        onSend={g.sendMessage} onReact={g.react} onDeleteAttachment={g.deleteAttachment} onDeleteMessage={g.deleteMessage} />;
      case 'materials': return <MediaLibrary items={g.materials} meetings={meetings} onOpenMeeting={openMeeting} />;
      case 'members': return <MembersPanel members={members} onSetStatus={g.setMemberStatus} onAdd={g.addMember} selfId={g.currentUserId} usage={usage}
        onRename={live ? g.renameMember : undefined} onNameDecision={live ? g.decideName : undefined} />;
      case 'schedule': return <ScheduleEditor meetings={g.meetings} onAdd={g.addMeetings} onUpdate={g.updateMeeting} onDelete={g.deleteMeeting} />;
      case 'archive': return <ArchivePanel isAdmin={isAdmin} />;
      case 'rules': return <RulesPanel acceptedAt={live ? auth.acceptedAt : consent?.at} onShowConsent={() => setConsentAgain(true)} />;
    }
  };

  const slides: Slide[] = visible.map(p => ({
    id: p.id, label: SHORT[p.id].label, icon: SHORT[p.id].icon,
    full: p.id === 'chat', badge: p.id === 'members' ? pendingCount : p.id === 'homework' ? hwTodo : undefined, content: content(p.id),
  }));

  return (
    <div className="min-h-[100dvh] text-fg relative overflow-x-clip">
      <Wallpaper settings={wall.settings} dark={dark} />

      <main className="relative z-10 max-w-[1240px] mx-auto px-3 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <header data-rr-header className="sticky top-[max(0.75rem,env(safe-area-inset-top))] z-40 max-w-[820px] mx-auto px-3 sm:px-4 py-2 rounded-full bg-head backdrop-blur-3xl border border-line shadow-2xl flex items-center justify-between">
          <div className="flex items-center gap-2 pl-1 sm:pl-2 select-none min-w-0">
            <span className="w-2 h-2 rounded-full bg-sky-300 shadow-[0_0_10px_rgba(125,211,252,0.7)] shrink-0" />
            <span className={`font-extrabold text-sm tracking-[0.2em] sm:tracking-[0.25em] ${isAdmin ? 'hidden sm:inline' : ''}`}>TERAPIA</span>
            {isAdmin && <span className="inline-flex items-center gap-1 text-xs font-bold tracking-wider px-2 py-0.5 rounded-full bg-sky-500/15 text-acc border border-sky-400/30" title="Jesteś zalogowany jako admin grupy"><ShieldCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5" />ADMIN</span>}
            {g.isDemo && <span className="hidden sm:inline text-xs font-mono tracking-wider px-2 py-0.5 rounded-full bg-amber-400/15 text-warn border border-amber-300/25">DEMO</span>}
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5">
            <a href={DZIENNICZEK_URL} className="flex items-center justify-center gap-1 text-xs font-semibold min-w-10 h-10 lg:h-auto lg:min-w-0 px-2.5 lg:py-1 rounded-full bg-emerald-500/15 text-ok border border-emerald-400/30 hover:bg-emerald-500/25" title="Mój prywatny dzienniczek (osobna aplikacja, ta sama karta — wrócisz strzałką wstecz)" aria-label="Mój dzienniczek">
              <BookHeart className="w-5 h-5 lg:w-3.5 lg:h-3.5" /><span className="hidden sm:inline">Dzienniczek</span>
            </a>
            <PWAInstallButton />
            {isAdmin && pendingCount > 0 && !mobile && (
              <span className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-amber-400/10 text-warn border border-amber-300/20" title="Osoby czekające na akceptację">
                <Users className="w-3 h-3" />{pendingCount}
              </span>
            )}
            {hiddenCount > 0 && !mobile && (
              <button onClick={resetLayout} className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-surf border border-line text-fg2 hover:bg-surf2 cursor-pointer" title="Pokaż ukryte panele">
                <Eye className="w-3 h-3" />{hiddenCount}
              </button>
            )}
            {live && (
              <button onClick={() => { if (confirm('Wylogować się z grupy na tym urządzeniu?')) void auth.signOut(); }}
                className="flex items-center justify-center gap-1 text-xs font-semibold min-w-10 h-10 lg:h-auto lg:min-w-0 px-2.5 lg:py-1 rounded-full bg-surf border border-line text-fg2 hover:bg-surf2 cursor-pointer" title="Wyloguj" aria-label="Wyloguj">
                <LogOut className="w-5 h-5 lg:w-3.5 lg:h-3.5" /><span className="hidden sm:inline">Wyloguj</span>
              </button>
            )}
            <button onClick={() => setSettingsOpen(true)} className="flex items-center gap-1.5 pl-0.5 pr-1.5 sm:pr-2 py-0.5 rounded-full hover:bg-surf2 cursor-pointer" title="Mój profil i ustawienia" aria-label="Mój profil i ustawienia">
              <Avatar emoji={profile.emoji} color={profile.color} photo={profile.avatarKind === 'photo' ? profile.photoDataUrl : undefined} size={mobile ? 36 : 26} />
              <span className="hidden sm:inline text-xs font-semibold text-fg2 max-w-[8rem] truncate">{profile.pseudonym}</span>
              <Settings className="w-5 h-5 lg:w-3.5 lg:h-3.5 text-mut" />
            </button>
          </div>
        </header>

        {/* EKRAN STARTOWY — sama tapeta i nazwa (jak w Luna2) */}
        <section className="min-h-[calc(100dvh-5.5rem-var(--rr-nav))] lg:min-h-[calc(100dvh-5.5rem)] flex flex-col items-center justify-between text-center py-6 select-none" aria-label="Start">
          <div className="h-6" />
          <div className="flex flex-col items-center">
            <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight text-fg drop-shadow-[0_2px_18px_var(--t-bg)]">{g.group?.name ?? '…'}</h1>
            <p className="mt-3 text-sm sm:text-base text-fg2 max-w-xl drop-shadow-[0_1px_10px_var(--t-bg)]">{g.group?.schedule}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button onClick={toContent} className="tap flex items-center gap-2 text-base font-semibold px-5 py-2.5 rounded-full bg-head backdrop-blur-xl border border-line shadow-sm hover:bg-surf2 cursor-pointer">
                <CalendarDays className="w-4 h-4 text-acc" />Kalendarz grupy
              </button>
              <a href={DZIENNICZEK_URL} className="tap flex items-center gap-2 text-base font-semibold px-5 py-2.5 rounded-full bg-head backdrop-blur-xl border border-line shadow-sm hover:bg-surf2">
                <BookHeart className="w-4 h-4 text-ok" />Mój dzienniczek
              </a>
            </div>
            <p className="mt-2 text-xs text-mut drop-shadow-[0_1px_8px_var(--t-bg)]">Dzienniczek jest prywatny i osobny — grupa go nie widzi.</p>
            {g.isDemo && (
              <div className="mt-6 flex flex-col items-center gap-2">
                <div className="inline-flex p-0.5 rounded-full bg-head backdrop-blur-xl border border-line text-xs" role="group" aria-label="Widok demo">
                  <button onClick={() => setView(false)} aria-pressed={!isAdmin} className={`flex items-center gap-1 px-3 py-1 rounded-full cursor-pointer ${!isAdmin ? 'bg-surf2 text-fg font-semibold' : 'text-mut'}`}><User className="w-3 h-3" />Uczestnik</button>
                  <button onClick={() => setView(true)} aria-pressed={isAdmin} className={`flex items-center gap-1 px-3 py-1 rounded-full cursor-pointer ${isAdmin ? 'bg-surf2 text-fg font-semibold' : 'text-mut'}`}><ShieldCheck className="w-3 h-3" />Admin</button>
                </div>
                <span className="text-xs px-3 py-1 rounded-full bg-amber-400/10 text-warn border border-amber-300/20 backdrop-blur">Demo — wszystkie osoby i rozmowy są zmyślone.</span>
              </div>
            )}
          </div>
          <button onClick={toContent} className="group flex flex-col items-center gap-1.5 text-xs uppercase tracking-widest font-semibold text-mut hover:text-fg cursor-pointer" aria-label="Przewiń do treści">
            Przewiń
            <span className="w-8 h-8 rounded-full bg-head backdrop-blur-md border border-line flex items-center justify-center animate-bounce"><ChevronDown className="w-4 h-4" /></span>
          </button>
        </section>

        <div id="tresc" className="scroll-mt-20 pt-2">
          <div className="mb-4 hidden lg:flex justify-center">
            <div className="inline-block px-4 py-2 rounded-2xl bg-head backdrop-blur-xl border border-line text-center">
              <div className="text-sm font-bold">{g.group?.name}</div>
              <div className="text-xs text-mut">{g.group?.description}</div>
            </div>
          </div>

          {mobile ? (
            <div className="pb-[max(4rem,env(safe-area-inset-bottom))]">
              <Carousel ref={carousel} slides={slides} />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 items-start pb-16">
              {visible.map((p, idx) => (
                <div key={p.id} id={`panel-${p.id}`} className={`min-w-0 scroll-mt-24 ${p.id === 'members' || p.id === 'schedule' || p.id === 'archive' || p.id === 'meetings' || p.id === 'materials' || p.id === 'rules' ? 'lg:col-span-2' : ''}`}>
                  <PanelContainer
                    config={p} canMoveUp={idx > 0} canMoveDown={idx < visible.length - 1}
                    onToggleCollapse={() => toggleCollapse(p.id)} onHide={() => toggleVisibility(p.id)}
                    onMoveUp={() => movePanelStep(p.id, 'up')} onMoveDown={() => movePanelStep(p.id, 'down')}
                    onDragStart={() => setDraggedId(p.id)} onDragOver={e => e.preventDefault()}
                    onDrop={() => { if (draggedId) { reorderPanels(draggedId, p.id); setDraggedId(null); } }}
                  >
                    {content(p.id)}
                  </PanelContainer>
                </div>
              ))}
            </div>
          )}
        </div>

        <footer className="pb-8 text-center text-xs text-mut2">
          TERAPIA · wersja {APP_VERSION} ({APP_BUILD.slice(6, 8)}.{APP_BUILD.slice(4, 6)} {APP_BUILD.slice(9, 11)}:{APP_BUILD.slice(11, 13)} UTC) · {live ? <>grupa · <button onClick={() => void auth.signOut()} className="underline cursor-pointer">wyloguj ({auth.email})</button></> : 'faza 0 (demo)'} · <a href={DZIENNICZEK_URL} className="underline">Dzienniczek</a>
        </footer>
      </main>
      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          profile={profile} profileSaving={profileSaving} onProfile={setProfile} onClearProfile={() => { clearProfile(); setProfileState(DEFAULT_PROFILE); }}
          layout={layout.mode} onLayout={layout.setMode}
          mode={theme.mode} onMode={m => { theme.setMode(m); uiSync.mode(m); }}
          wallpaper={wall.settings} onWallpaper={s => uiSync.wallpaper(wall.setSettings(s))} onResetWallpaper={() => { wall.reset(); uiSync.resetWallpaper(); }}
          panels={panels.filter(x => allowed(x.id))} onTogglePanel={toggleVisibility} onResetPanels={resetLayout}
          isDemo={g.isDemo} onResetDemo={g.resetDemo}
          isAdmin={isAdmin} groupName={g.group?.name ?? ''}
          onWipeGroup={live && supabaseSource ? async (name: string) => { await supabaseSource!.wipeGroup(name); window.location.reload(); } : undefined}
        />
      )}
      <UpdateGuard />
      <NoteNotice />
      {needOnboarding && !g.loading && <Onboarding initialName={profile.pseudonym} onDone={finishOnboarding} />}
    </div>
  );
}
