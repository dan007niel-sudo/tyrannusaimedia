import { useEffect, useState } from 'react';
import { apiUrl } from './apiBase';

export type BackendStatus = 'waking' | 'ready' | 'offline';

/**
 * Ehrlicher Serverzustand statt eines fest verdrahteten „Bereit".
 *
 * Auf Render Free schlaeft der Dienst nach 15 Minuten ohne Anfrage ein und
 * braucht danach bis zu einer Minute (gemessen: 53 s am 10.09.2026). Das alte
 * Abzeichen zeigte waehrenddessen dauerhaft „System Ready" — es log genau in
 * dem Moment, in dem es haette helfen koennen.
 *
 * Nebenwirkung mit Absicht: Die Abfrage beim Laden WECKT den Dienst. Der
 * Kaltstart laeuft damit parallel zum Eintippen von Vers und Thema statt erst
 * nach dem Klick auf „Motive entwickeln" — bis dahin ist er oft schon vorbei.
 *
 * Kostenlos: /api/health ruft kein Modell auf.
 *
 * `ready` verlangt zusaetzlich `api_configured`: Ein Server, der antwortet,
 * aber keinen Schluessel hat, kann nichts erzeugen — das ist nicht „bereit".
 */
export interface BackendInfo {
  status: BackendStatus;
  /** Verlangt der Server ein Zugangswort? `null`, solange er noch nicht geantwortet hat. */
  teamAccessRequired: boolean | null;
  weeklyProjects: boolean;
  referenceImagesAllowed: boolean;
  retry: () => void;
}

export function useBackendStatus(enabled: boolean): BackendInfo {
  const [status, setStatus] = useState<BackendStatus>(enabled ? 'waking' : 'ready');
  const [teamAccessRequired, setTeamAccessRequired] = useState<boolean | null>(enabled ? null : false);

  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setTeamAccessRequired(null);
    setStatus('waking');
    setAttempt(n => n + 1);
  };

  const [weeklyProjects,setWeeklyProjects] = useState(false);
  const [referenceImagesAllowed,setReferenceImagesAllowed] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const controller = new AbortController();
    // Deutlich laenger als der gemessene Kaltstart, damit ein langsames
    // Aufwachen nicht als „offline" missverstanden wird.
    const timer = window.setTimeout(() => controller.abort(), 90_000);

    fetch(apiUrl('/api/health'), { signal: controller.signal, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((body: { api_configured?: boolean; team_access_required?: boolean; weekly_projects?: boolean; reference_image_allowed?: boolean }) => {
        if (!alive) return;
        if (typeof body.team_access_required !== 'boolean') throw new Error('Zugangsstatus fehlt');
        setStatus(body.api_configured ? 'ready' : 'offline');
        setTeamAccessRequired(body.team_access_required);
        setWeeklyProjects(Boolean(body.weekly_projects));
        setReferenceImagesAllowed(body.reference_image_allowed !== false);
      })
      .catch(() => {
        if (alive) setStatus('offline');
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      alive = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, attempt]);

  return { status, teamAccessRequired, weeklyProjects, referenceImagesAllowed, retry };
}
