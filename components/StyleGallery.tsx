import React,{useEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronLeft,ChevronRight,Images,X,ZoomIn} from 'lucide-react';
import {GALLERY,GALLERY_STYLES,galleryFull,galleryThumb,type GalleryEntry,type GalleryStyle} from '../utils/gallery';
export default function StyleGallery({active,onSelect,onClose}:{active?:string;onSelect:(e:GalleryEntry)=>void;onClose:()=>void}){
 const dlg=useRef<HTMLDialogElement>(null);
 const [category,setCategory]=useState<GalleryStyle|'Alle'>('Alle');
 const [expanded,setExpanded]=useState<GalleryEntry|null>(null);
 useEffect(()=>{const d=dlg.current;d?.showModal();return()=>d?.close()},[]);
 const filtered=category==='Alle'?GALLERY:GALLERY.filter(e=>e.style===category);
 function move(delta:number){if(!expanded)return;const i=filtered.findIndex(e=>e.id===expanded.id);setExpanded(filtered[(i+delta+filtered.length)%filtered.length]);}
 return <dialog ref={dlg} className="style-gallery" onCancel={e=>{e.preventDefault();expanded?setExpanded(null):onClose()}} aria-labelledby="gallery-title">
  <div className="gallery-head"><div className="gallery-head-copy"><p className="t-rail">Tyrannus Media / Inspiration</p><h2 id="gallery-title">Die Stilgalerie.</h2><p>Entdecke unterschiedliche Bildsprachen und Typografien. Wähle eine Richtung für dein eigenes Thema.</p></div><button className="gallery-close" type="button" aria-label="Galerie schließen" onClick={onClose}><X size={25}/></button></div>
  <div className="gallery-scroll">
   {expanded?<div className="gallery-full"><button type="button" className="gallery-back" onClick={()=>setExpanded(null)}><ChevronLeft size={18}/> Zur Galerie</button><div className="gallery-full-grid"><div className="gallery-picture"><img src={galleryFull(expanded.id)} alt={expanded.title+' – '+expanded.verse} /><div className="gallery-arrows"><button type="button" aria-label="Vorheriges Beispiel" onClick={()=>move(-1)}><ChevronLeft/></button><button type="button" aria-label="Nächstes Beispiel" onClick={()=>move(1)}><ChevronRight/></button></div></div><div className="gallery-detail"><p className="t-rail">{expanded.style}</p><h3>{expanded.title}</h3><p>{expanded.verse} · {expanded.season}</p><p>Dieser Flyer ist ein Stilbeispiel, keine Veranstaltungsvorlage. Thema und Bibelstelle bleiben deine eigenen. Das fertige KI-Flyerbild wird im Bildarbeitsraum weiterbearbeitet.</p></div></div></div>:<>
    <div className="gallery-filters" role="group" aria-label="Kategorie filtern">{(['Alle',...GALLERY_STYLES] as const).map(s=><button type="button" key={s} aria-label={s} aria-pressed={category===s} onClick={()=>setCategory(s)}><span className="gallery-filter-long">{s}</span><span className="gallery-filter-short">{s==='Konzeptuell & künstlerisch'?'Konzeptuell':s==='Typografisch & plakativ'?'Plakativ':s}</span></button>)}</div>
    <p className="gallery-count">{filtered.length} Beispiele · Nano Banana 3 · 2K · Gestaltungsstudien</p>
    <div className="gallery-grid">{filtered.map(e=><article key={e.id} className={'gallery-card'+(active===e.id?' gallery-active':'')}><button className="gallery-card-image" type="button" aria-label={e.title+' groß ansehen'} onClick={()=>setExpanded(e)}><img src={galleryThumb(e.id)} alt={e.title+' – '+e.verse} loading="lazy"/><span><ZoomIn size={17}/></span></button><div className="gallery-card-info"><p>{e.style}</p><h3>{e.title}</h3><span>{e.verse} · {e.season}</span><button type="button" onClick={()=>onSelect(e)}>{active===e.id?'Ausgewählt':'Stil übernehmen'} <ArrowRight size={15}/></button></div></article>)}</div>
   </>}
  </div>
  <footer className="gallery-foot">{expanded?<><span className="gallery-foot-note">Nur Stil übernehmen – dein eigener Inhalt bleibt unverändert.</span><button className="gallery-use" onClick={()=>onSelect(expanded)}>Mit diesem Stil gestalten <ArrowRight size={19}/></button></>:<><Images size={17}/> Nur Inspiration. Die Auswahl ist kostenlos; erst dein Generierungsauftrag verbraucht Guthaben.</>}</footer>
 </dialog>
}
