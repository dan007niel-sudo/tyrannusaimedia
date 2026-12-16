import { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl } from './apiBase';
import { BackendInfo, probeBackend } from './backendProbe';

export type { BackendStatus } from './backendProbe';

const WAKING: BackendInfo = { status: 'waking', teamAccessRequired: null };
const DISABLED: BackendInfo = { status: 'ready', teamAccessRequired: false };
const IDLE_MS = 15 * 60_000;

export function useBackendStatus(enabled: boolean): BackendInfo & { retry: () => void; weeklyProjects: boolean; referenceImagesAllowed: boolean } {
  const [info, setInfo] = useState<BackendInfo>(enabled ? WAKING : DISABLED);
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  const lastChecked = useRef(0);

  const retry = useCallback(() => {
    if (!enabled || busy.current) return;
    busy.current = true;
    setInfo(old => ({ ...old, status: 'waking' }));
    setAttempt(value => value + 1);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    busy.current = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    probeBackend(apiUrl('/api/health'), controller.signal)
      .then(result => {
        if (!active) return;
        lastChecked.current = Date.now();
        setInfo(old => ({
          ...old,
          ...result,
          teamAccessRequired: result.teamAccessRequired ?? old.teamAccessRequired,
        }));
      })
      .finally(() => {
        clearTimeout(timer);
        if (active) busy.current = false;
      });
    return () => {
      active = false;
      busy.current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, attempt]);

  useEffect(() => {
    if (!enabled) return;
    const recheckOnReturn = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastChecked.current >= IDLE_MS) retry();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', recheckOnReturn);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', recheckOnReturn);
    };
  }, [enabled, retry]);

  const current = enabled ? info : DISABLED;
  return { ...current, weeklyProjects: current.weeklyProjects === true,
    referenceImagesAllowed: current.referenceImagesAllowed !== false, retry };
}
