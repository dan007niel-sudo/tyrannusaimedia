import catalog from './galleryCatalog.json';
import type { AppData,FlyerSpec } from '../types';
export type GalleryStyle = 'Filmisch'|'Modernes Foto'|'Illustrativ'|'Konzeptuell & künstlerisch'|'Typografisch & plakativ';
export type GalleryEntry = {id:string;style:GalleryStyle;mode:AppData['styleMode'];title:string;verse:string;season:string;recipe:string;typography:Pick<FlyerSpec,'style'|'titleCase'|'titleAlign'|'titlePosition'|'titleColor'|'titleTracking'>};
export const GALLERY = catalog as GalleryEntry[];
export const GALLERY_STYLES: GalleryStyle[]=['Filmisch','Modernes Foto','Illustrativ','Konzeptuell & künstlerisch','Typografisch & plakativ'];
export const galleryEntry=(id?:string)=>GALLERY.find(item=>item.id===id);
export const galleryThumb=(id:string)=>'/brand/studio/gallery/'+id+'.webp';
export const gallerySmallThumb=(id:string)=>'/brand/studio/gallery/'+id+'-small.webp';
export const galleryFull=(id:string)=>'/brand/studio/gallery/'+id+'.jpg';
export function applyGalleryStyle(data: AppData,entry:GalleryEntry):AppData {
  // Enabling a style is not an API action and never copies sample content.
  return {...data,entryMode:'direct',styleMode:entry.mode,galleryStyleId:entry.id,galleryOutput:data.galleryOutput??'poster'};
}
