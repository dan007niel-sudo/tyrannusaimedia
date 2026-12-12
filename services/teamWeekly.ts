import type { AppData, Metaphor, GeneratedImages } from '../types';
import { apiUrl } from './apiBase';
import { teamAuthHeaders } from './teamAccess';
import { dataUriToBlob } from '../utils/weeklyImageBytes';

const BASE = '/api/team/weekly';
const KEYS = ['feed','story','banner','custom'] as const;
type ImageKey = typeof KEYS[number];
export type SavedImageKeys = Partial<Record<ImageKey, string>>;
export type WeeklyRef = { id: string; revision: number; week_start: string; image_assets: SavedImageKeys };
export type WeeklyRow = WeeklyRef & { verse: string; theme: string; vision: string; style: AppData['styleMode']; motif: Metaphor | null; flyer: Record<string, unknown> | null; };
export type WeeklyCard = Pick<WeeklyRow,'id'|'week_start'|'verse'|'theme'|'revision'> & { title: string; hasImage: boolean; eventDate?: string };
export type WeeklyList = { thisWeek: string; lastWeek: string; projects: WeeklyCard[] };
export class WeeklyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(apiUrl(BASE + path), {
    ...init,
    cache: 'no-store',
    headers: { ...teamAuthHeaders(), ...init?.headers },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new WeeklyError(response.status, typeof data?.detail === 'string' ? data.detail : 'Wochenverlauf gerade nicht erreichbar.');
  }
  return response;
}
export async function getTeamWeeks(): Promise<WeeklyList> {
  return (await req('')).json();
}
const imageKeys = new Map<string,string>();
function cacheImage(source: string, key: string) {
  imageKeys.set(source, key);
  // Cap strong references to large data URI strings kept for deduplication.
  while (imageKeys.size > 12) imageKeys.delete(imageKeys.keys().next().value!);
}
function getDataUri(blob: Blob): Promise<string> {
  return new Promise((ok, no) => {
    const file = new FileReader();
    file.onload = () => ok(String(file.result));
    file.onerror = () => no(Error('Bild konnte nicht geöffnet werden.'));
    file.readAsDataURL(blob);
  });
}
export async function openWeekly(id: string): Promise<{ project: WeeklyRow; images: GeneratedImages }> {
  const route = '/' + encodeURIComponent(id);
  const project: WeeklyRow = await (await req(route)).json();
  const images: GeneratedImages = {};
  // Limit peak memory on phones; the existing editor accepts data URLs.
  for (const fmt of KEYS) {
    const key = project.image_assets[fmt];
    if (!key) continue;
    const source = await getDataUri(await (await req(route + '/image/' + fmt)).blob());
    images[fmt] = source;
    cacheImage(source,key);
  }
  return {project,images};
}
export async function saveWeekly(id: string, expectedRevision: number, data: AppData,
  flyer: Record<string, unknown> | null): Promise<WeeklyRef> {
  const images: SavedImageKeys = {};
  for (const fmt of KEYS) {
    const source = data.generatedImages[fmt];
    if (!source) continue;
    let key = imageKeys.get(source);
    if (!key) {
      if (!source.startsWith('data:image/')) {
        throw new WeeklyError(422, 'Unveränderte Altbilder aus der Admin-Historie werden nicht automatisch geteilt.');
      }
      const blob = dataUriToBlob(source);
      const prior = (data as AppData & {teamWeekly?:WeeklyRef}).teamWeekly?.image_assets[fmt];
      if (prior && globalThis.crypto?.subtle) {
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
        const digest = Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
        if (prior.split('.')[0] === digest) key=prior;
      }
      if (!key) {
        const response = await req('/assets', { method:'POST', headers:{ 'Content-Type':blob.type }, body:blob });
        key = (await response.json()).key as string;
      }
      cacheImage(source,key);
    }
    images[fmt] = key;
  }
  const motif = data.metaphors.find(m => m.id === data.selectedMetaphorId) ?? null;
  return (await req('/' + encodeURIComponent(id), {
    method:'PUT', headers:{ 'Content-Type':'application/json' },
    body:JSON.stringify({ expectedRevision, verse:data.verse, theme:data.theme, vision:data.userVision,
      style:data.styleMode, motif, flyer, images }),
  })).json();
}
