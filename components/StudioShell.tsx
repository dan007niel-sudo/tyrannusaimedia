import { Archive, ArrowDownRight, ArrowUpRight, Clapperboard, CreditCard, ChevronDown, FlaskConical, FolderClosed, Image, LayoutTemplate, PanelsTopLeft, Shapes } from 'lucide-react';
import type { BackendStatus } from '../services/backendStatus';

export function StudioLogo() {
  return <img src="/brand/studio/svt-wordmark-white.png" alt="Schule von Tyrannus" width="160" height="106" className="studio-mark" />;
}

export type StudioView = 'overview' | 'work' | 'library' | 'reserve' | 'admin-history';
const NAV = [
  { id: 'overview', label: 'Übersicht', Icon: PanelsTopLeft },
  { id: 'work', label: 'Bildstudio', Icon: Image },
  { id: 'library', label: 'Projekte', Icon: FolderClosed },
  { id: 'reserve', label: 'Reserve', Icon: CreditCard },
  { id: 'admin-history', label: 'Admin-Historie', Icon: Archive }
] as const;

export function StudioNavigation({active, select, demo, demoLibrary, locked, weekly = false}: {
  active: StudioView; select: (view: StudioView) => void; demo: boolean; demoLibrary: boolean; locked: boolean; weekly?: boolean;
}) {
  return <aside aria-label="Studio" className="studio-sidebar" inert={locked || undefined}>
    <div className="studio-brand"><StudioLogo /></div>
    <p className="studio-workspace">Medienstudio</p>
    <nav aria-label="Hauptnavigation" className="studio-nav">
      {NAV.filter(({id}) => id !== 'reserve' && id !== 'admin-history' && (!demo || id === 'overview' || id === 'work' || (demoLibrary && id === 'library'))).map(({id, label, Icon}) => (
        <button type="button" className="studio-nav-item" aria-current={active === id ? 'page' : undefined} onClick={() => select(id)} key={id}>
          <Icon aria-hidden="true" size={18} strokeWidth={1.6} /><span>{id === 'library' && weekly ? 'Wochenverlauf' : label}</span>
        </button>
      ))}
      {!demo && <details className="bildraum-admin">
        <summary>Verwaltung</summary>
        <div>
        {NAV.filter(({id}) => id === 'reserve' || (id === 'admin-history' && weekly)).map(({id,label,Icon}) =>
          <button type="button" key={id} className="studio-nav-item" onClick={e => {e.currentTarget.closest('details')?.removeAttribute('open');select(id);}}>
            <Icon aria-hidden="true" size={16} /><span>{label}</span>
          </button>)}
        </div>
      </details>}
    </nav>
    <div className="studio-sidebar-foot"><span>02 / MEDIEN</span><p>Arbeitsbereich der<br />Schule von Tyrannus</p></div>
  </aside>;
}

export function StudioStatus({ demo, status, onRetry }: { demo: boolean; status: BackendStatus; onRetry?: () => void }) {
  const title = status === 'waking' ? 'Der Serverstatus wird geprüft. Du kannst im Entwurf weiterarbeiten.' : undefined;
  return <span className="studio-status" title={title} role="status" aria-live="polite">
    {demo ? <FlaskConical size={14} aria-hidden="true" /> : <i data-status={status} aria-hidden="true" />}
    {demo ? 'Vorschau' : { waking: 'Prüft', ready: 'Bereit', offline: 'Nicht erreichbar', unavailable: 'Nicht bereit' }[status]}
    {!demo && (status === 'offline' || status === 'unavailable') && onRetry && (
      <button type="button" onClick={onRetry} aria-label="Serverstatus erneut prüfen"
        className="min-h-[40px] px-1 underline underline-offset-2">Prüfen</button>
    )}
  </span>;
}

export function StudioOverview({ onWork, onFlyer, onMotion }: { onWork: () => void; onFlyer?: () => void; onMotion: () => void }) {
  return <div className="studio-overview svt-rise">
    <section className="studio-hero" aria-labelledby="studio-overview-title">
      <div className="studio-hero-content">
        <p className="studio-kicker"><span /> Kreativbereich</p>
        <h1 id="studio-overview-title">Vom Vers<br />zum Bild.</h1>
        <p>Gestalte ein Motiv zu deiner Bibelstelle. Mach daraus einen Flyer oder bring das fertige Bild in Bewegung.</p>
        <button type="button" className="studio-primary" onClick={onWork}>Bildstudio öffnen <span className="studio-primary-icon" aria-hidden="true"><ArrowDownRight size={17} /></span></button>
      </div>
      <figure className="studio-hero-art">
        <img src="/brand/studio/lichtspur.svg" alt="" width="840" height="1080" />
        <figcaption className="studio-art-caption"><span>Motivstudie</span><span>01 / Lichtspur</span></figcaption>
      </figure>
    </section>
    <details className="studio-tools-phone">
      <summary>Weitere Werkzeuge <ChevronDown size={17} aria-hidden="true" /></summary>
      {onFlyer ? <button type="button" onClick={onFlyer}>Flyer gestalten <ArrowUpRight size={17} aria-hidden="true" /></button> : <p><strong>Flyer gestalten</strong> · Sobald ein Motiv vorliegt</p>}
      <button type="button" onClick={onMotion}>Fertigen Flyer animieren <ArrowUpRight size={17} aria-hidden="true" /></button>
    </details>
    <section className="studio-tools" aria-labelledby="studio-tools-title">
      <p className="studio-kicker"><span /> Drei Arbeitsschritte</p>
      <h2 id="studio-tools-title">Deine Werkzeuge</h2>
      <div className="studio-tool-grid">
        {([
          { no: '01', Icon: Shapes, name: 'Motiv entwickeln', text: 'Bibelstelle und Thema eingeben, Bildidee wählen und passende Formate erstellen.', action: onWork },
          { no: '02', Icon: LayoutTemplate, name: 'Flyer gestalten', text: 'Titel, Termin und Logo setzen. Für Feed, Story oder Banner exportieren.', action: onFlyer, note: 'Sobald ein Motiv vorliegt' },
          { no: '03', Icon: Clapperboard, name: 'Flyer animieren', text: 'Ein vorhandenes Bild hochladen und einen kurzen, ruhigen Loop erstellen.', action: onMotion }
        ]).map(({ no, Icon, name, text, action, note }) =>
          action ? <button className="studio-tool studio-tool-action" type="button" key={no} onClick={action}>
            <span className="studio-tool-top"><Icon size={21} strokeWidth={1.55} aria-hidden="true" /><span>{no}</span></span>
            <strong>{name}</strong><span>{text}</span><ArrowUpRight className="studio-tool-arrow" size={17} aria-hidden="true" />
          </button> : <div className="studio-tool" key={no}>
            <span className="studio-tool-top"><Icon size={21} strokeWidth={1.55} aria-hidden="true" /><span>{no}</span></span>
            <strong>{name}</strong><span>{text}</span><small>{note}</small>
          </div>
        )}
      </div>
    </section>
  </div>;
}
