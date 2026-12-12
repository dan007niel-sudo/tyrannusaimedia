import React, { useEffect, useRef, useState } from 'react';
import { FolderClosed, X, ChevronRight } from 'lucide-react';
import { getTeamWeeks, openWeekly, WeeklyList } from '../services/teamWeekly';

type Props = { onClose: () => void; onResume: (entry: Awaited<ReturnType<typeof openWeekly>>) => void; onAuthError: (error: unknown) => void; };
export default function TeamWeeklyProjects({onClose,onResume,onAuthError}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [list,setList] = useState<WeeklyList|null>(null);
  const [week,setWeek] = useState<'thisWeek'|'lastWeek'>('thisWeek');
  const [loading,setLoading] = useState<string|null>(null);
  const [error,setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    let alive = true;
    getTeamWeeks().then(value => alive && setList(value)).catch(err => {
      if (!alive) return;
      setError(err.message);
      onAuthError(err);
    });
    return () => { alive = false; if (element?.open) element.close(); };
  },[onAuthError]);
  const resume = async (id: string) => {
    setLoading(id); setError('');
    try {
      onResume(await openWeekly(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Projekt konnte nicht geöffnet werden.');
      onAuthError(e);
    } finally { setLoading(null); }
  };
  return <dialog ref={dialog} aria-labelledby="team-weeks-title" onCancel={e => { e.preventDefault(); onClose(); }}
    className="fixed inset-y-0 right-0 m-0 ml-auto h-full max-h-full w-full max-w-[500px] overflow-y-auto border-l border-svt-green/20 bg-svt-paper p-6 text-svt-green backdrop:bg-black/40 sm:p-8">
    <header className="flex items-start justify-between gap-4">
      <div>
        <p className="t-rail flex items-center gap-2"><FolderClosed size={14} aria-hidden="true" /> Das Medienteam</p>
        <h2 id="team-weeks-title" className="t-titel mt-3 text-3xl">Wochenverlauf</h2>
      </div>
      <button type="button" className="grid min-h-11 min-w-11 place-items-center border border-svt-green/20" aria-label="Wochenverlauf schließen" onClick={onClose}><X size={17} aria-hidden="true" /></button>
    </header>
    <p className="mt-4 text-sm">Gemeinsame Projekte, die ihr zur Weiterarbeit gespeichert habt.</p>
    <div role="group" aria-label="Woche wählen" className="my-7 flex flex-wrap gap-2">
      {(['thisWeek','lastWeek'] as const).map(key =>
        <button type="button" key={key} aria-pressed={week===key} disabled={loading!==null} onClick={() => setWeek(key)}
          className={'min-h-11 border border-svt-green px-4 text-sm ' + (week===key ? 'bg-svt-green text-svt-paper' : 'bg-white')}>
          {key==='thisWeek' ? 'Diese Woche' : 'Letzte Woche'}
        </button>)}
    </div>
    {error && <p role="alert" className="my-3 border-l-2 border-svt-green bg-svt-cream p-3">{error}</p>}
    {!list && !error && <p role="status">Wochenverlauf wird geladen …</p>}
    {list && (() => {
      const shown = list.projects.filter(item => item.week_start === list[week]);
      if (!shown.length) return <p className="border border-svt-green/20 p-5 text-sm">Für diese Woche ist noch kein Teamprojekt gespeichert.</p>;
      return <ul className="space-y-2">{shown.map(item =>
        <li key={item.id}>
          <button type="button" onClick={() => void resume(item.id)} disabled={loading!==null}
            className="flex min-h-[72px] w-full items-center justify-between gap-3 border border-svt-green/20 bg-white px-4 py-3 text-left hover:border-svt-green">
            <span className="min-w-0 break-words"><strong className="block text-base">{item.title || item.theme}</strong>
              <small>{item.verse} · {item.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(item.eventDate) && !Number.isNaN(Date.parse(item.eventDate)) ? new Intl.DateTimeFormat('de-DE',{timeZone:'UTC'}).format(new Date(item.eventDate + 'T12:00:00Z')) + ' · ' : ''}{item.hasImage ? 'Motiv vorhanden' : 'Briefing'}</small></span>
            {loading===item.id ? <small role="status">Wird geöffnet …</small> : <ChevronRight className="shrink-0" size={18} aria-hidden="true" />}
          </button>
        </li>)}
      </ul>;
    })()}
  </dialog>;
}
