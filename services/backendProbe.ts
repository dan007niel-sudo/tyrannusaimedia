export type BackendStatus = 'waking' | 'ready' | 'offline' | 'unavailable';

export interface BackendInfo {
  status: BackendStatus;
  /** Keep access state unknown unless the server returned an explicit flag. */
  teamAccessRequired: boolean | null;
  weeklyProjects?: boolean;
  referenceImagesAllowed?: boolean;
}

type ProbeOutcome = { kind: 'retry' } | { kind: 'terminal'; info: BackendInfo };

const transient = new Set([408, 429, 500, 502, 503, 504]);

export async function inspectHealth(response: Response): Promise<ProbeOutcome> {
  if (!response.ok) {
    return transient.has(response.status)
      ? { kind: 'retry' }
      : { kind: 'terminal', info: { status: 'unavailable', teamAccessRequired: null } };
  }
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    return { kind: 'terminal', info: { status: 'unavailable', teamAccessRequired: null } };
  }
  let body: Record<string, unknown> | null;
  try { body = await response.json(); } catch { body = null; }
  if (body?.status !== 'ok' || typeof body.api_configured !== 'boolean' || typeof body.team_access_required !== 'boolean') {
    return { kind: 'terminal', info: { status: 'unavailable', teamAccessRequired: null } };
  }
  return {
    kind: 'terminal',
    info: {
      status: body.api_configured ? 'ready' : 'unavailable',
      teamAccessRequired: body.team_access_required,
      weeklyProjects: body.weekly_projects === true,
      referenceImagesAllowed: body.reference_image_allowed !== false,
    },
  };
}

function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(false); return; }
    const finish = (completed: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(completed);
    };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(true), ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Only an idempotent health GET may be retried, never a paid generation. */
export async function probeBackend(
  url: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  delays = [4_000, 10_000, 18_000, 23_000],
): Promise<BackendInfo> {
  for (let attempt = 0; attempt <= delays.length && !signal.aborted; attempt++) {
    try {
      const result = await inspectHealth(await fetcher(url, { method: 'GET', signal, cache: 'no-store' }));
      if (result.kind === 'terminal') return result.info;
    } catch {
      if (signal.aborted) break;
    }
    if (attempt === delays.length || !await wait(delays[attempt], signal)) break;
  }
  return { status: 'offline', teamAccessRequired: null };
}
