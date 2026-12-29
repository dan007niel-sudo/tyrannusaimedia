import type { AspectRatio, AppData } from '../types';
export const SUPPORTED_RATIOS: AspectRatio[] = ['4:5','9:16','16:9','1:1','3:4','4:3'];
export function ratioValue(ratio: AspectRatio): number {
  const [w,h] = ratio.split(':').map(Number); return w/h;
}
export function identifyRatio(width: number, height: number) {
  if (!width || !height) throw new Error('Das Bild konnte nicht geöffnet werden.');
  const actual = width / height;
  const ratio = [...SUPPORTED_RATIOS].sort((a,b) => Math.abs(Math.log(actual/ratioValue(a))) - Math.abs(Math.log(actual/ratioValue(b))))[0];
  return { ratio, exact: Math.abs(actual/ratioValue(ratio)-1)<0.02, width, height };
}
export async function inspectImage(src: string) {
  const img = new Image();
  return await new Promise<ReturnType<typeof identifyRatio>>((resolve,reject) => {
    img.onload = () => resolve(identifyRatio(img.naturalWidth,img.naturalHeight));
    img.onerror = () => reject(new Error('Das Bild konnte nicht geöffnet werden.'));
    img.src=src;
  });
}
export function singleFormat(ratio: AspectRatio): AppData['selectedFormats'] {
  return {feed:ratio==='4:5',story:ratio==='9:16',banner:ratio==='16:9',custom:!['4:5','9:16','16:9'].includes(ratio)};
}
export function formatKey(ratio: AspectRatio) {
  return ratio==='4:5'?'feed':ratio==='9:16'?'story':ratio==='16:9'?'banner':'custom';
}
export function directBrief(data: Pick<AppData,'verse'|'theme'|'userVision'>) {
  return ['Create the exact visual idea described by the user; do not propose alternate metaphors or reinterpret concrete requests.',
    data.verse.trim() && 'Bible passage: ' + data.verse.trim(),
    data.theme.trim() && 'Theme: '+data.theme.trim(),
    data.userVision.trim() && 'Requested image: '+data.userVision.trim()].filter(Boolean).join('\n');
}
