import type { AppData, GenerationState } from '../types';

export type WorkStep = GenerationState['step'];
export type WorkflowMarks = { briefing: string | null; image: string | null };
export const CORE_STEPS: WorkStep[] = ['input','brainstorm','result','flyer'];
export const STEP_LABEL: Record<WorkStep, string> = {
  input:'Thema', brainstorm:'Motivwahl', result:'Rohmotiv', flyer:'Flyer', motion:'Bewegung',
};

export function briefingKey(data: Pick<AppData,'verse'|'theme'|'userVision'|'styleMode'|'referenceImage'|'galleryStyleId'|'galleryOutput'>): string {
  const values = [data.verse.trim(),data.theme.trim(),data.userVision.trim(),data.styleMode,data.referenceImage ?? ''];
  if(data.galleryStyleId) values.push(data.galleryStyleId,data.galleryOutput??'poster');
  // Identity check only, never security. Avoid writing multi-MB data URLs twice into the draft.
  return values.map(value => {
    let h = 2166136261;
    for(let i=0;i<value.length;i++) h=Math.imul(h^value.charCodeAt(i),16777619);
    return value.length + ':' + (h >>> 0);
  }).join('|');
}
export function imageKey(briefing: string, id: string | null,
  data: Pick<AppData,'imageSize'|'selectedFormats'|'customRatio'>): string {
  const {feed,story,banner,custom}=data.selectedFormats;
  return JSON.stringify([briefing,id,data.imageSize,feed,story,banner,custom,custom ? data.customRatio : null]);
}
export function restoredMarks(data: AppData): WorkflowMarks {
  const key=briefingKey(data);
  return {
    briefing: data.metaphors.length ? key : null,
    image: Object.values(data.generatedImages).some(Boolean) ? imageKey(key,data.selectedMetaphorId,data): null,
  };
}
