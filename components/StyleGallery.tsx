import React,{useEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronDown,ChevronLeft,ChevronRight,X} from 'lucide-react';
import {GALLERY,GALLERY_STYLES,galleryFull,galleryThumb,gallerySmallThumb,type GalleryEntry,type GalleryStyle} from '../utils/gallery';
const shortLabels:Record<GalleryStyle|'Alle',string>={
 Alle:'Alle',Filmisch:'Filmisch','Modernes Foto':'Modernes Foto',Illustrativ:'Illustrativ','Konzeptuell & künstlerisch':'Konzeptuell','Typografisch & plakativ':'Plakativ'
};
export default function StyleGallery({active,onSelect,onClose}:{active?:string;onSelect:(e:GalleryEntry)=>void;onClose:()=>void}){
 const dlg=useRef<HTMLDialogElement>(null);
 const scroller=useRef<HTMLDivElement>(null);
 const lastScroll=useRef(0);
 const [category,setCategory]=useState<GalleryStyle|'Alle'>('Alle');
 const [expanded,setExpanded]=useState<GalleryEntry|null>(null);
 useEffect(()=>{
  const d=dlg.current;if(!d)return;
  const heading=d.querySelector<HTMLElement>('#gallery-title');
  const viewport=window.visualViewport;
  const syncViewport=()=>{d.style.setProperty('--gallery-vv-top',`${Math.max(0,viewport?.offsetTop??0)}px`);d.style.setProperty('--gallery-vv-height',`${viewport?.height??window.innerHeight}px`)};
  heading?.setAttribute('autofocus','');d.showModal();heading?.focus({preventScroll:true});syncViewport();
  const frame=requestAnimationFrame(syncViewport);viewport?.addEventListener('resize',syncViewport);viewport?.addEventListener('scroll',syncViewport);window.addEventListener('resize',syncViewport);
  return()=>{cancelAnimationFrame(frame);viewport?.removeEventListener('resize',syncViewport);viewport?.removeEventListener('scroll',syncViewport);window.removeEventListener('resize',syncViewport);d.close()};
 },[]);
 const filtered=category==='Alle'?GALLERY:GALLERY.filter(e=>e.style===category);
 const groups=category==='Alle'?GALLERY_STYLES:[category];
 function chooseCategory(value:GalleryStyle|'Alle'){setCategory(value);scroller.current?.scrollTo(0,0)}
 function move(delta:number){if(!expanded)return;const i=filtered.findIndex(e=>e.id===expanded.id);setExpanded(filtered[(i+delta+filtered.length)%filtered.length]);}
 function open(entry:GalleryEntry){lastScroll.current=scroller.current?.scrollTop??0;setExpanded(entry);requestAnimationFrame(()=>scroller.current?.scrollTo(0,0));}
 function back(){setExpanded(null);requestAnimationFrame(()=>scroller.current?.scrollTo(0,lastScroll.current));}
 return <dialog ref={dlg} className={'style-gallery exhibit-gallery'+(expanded?' exhibit-expanded':'')} onCancel={e=>{e.preventDefault();expanded?back():onClose()}} aria-labelledby="gallery-title">
  <header className="gallery-head"><div className="gallery-head-copy"><p className="t-rail">Tyrannus Media / Inspiration</p><h2 id="gallery-title" tabIndex={-1}>Die Stilgalerie.</h2>{!expanded&&<p>Finde deine Bildsprache. Tippe auf ein Motiv, um es groß anzusehen.</p>}</div>{!expanded&&<label className="gallery-mobile-filter"><select aria-label="Stilrichtung filtern" value={category} onChange={e=>chooseCategory(e.target.value as GalleryStyle|'Alle')}>{(['Alle',...GALLERY_STYLES] as const).map(s=><option key={s} value={s}>{shortLabels[s]}</option>)}</select><ChevronDown size={16} aria-hidden="true"/></label>}<button className="gallery-close" type="button" aria-label="Galerie schließen" onClick={onClose}><X size={25}/></button></header>
  {!expanded&&<div className="exhibit-navigation"><div className="gallery-filters" role="group" aria-label="Kategorie filtern">{(['Alle',...GALLERY_STYLES] as const).map(s=><button type="button" key={s} aria-label={s} aria-pressed={category===s} onClick={()=>chooseCategory(s)}><span className="gallery-filter-long">{s}</span><span className="gallery-filter-short">{shortLabels[s]}</span></button>)}</div><span className="exhibit-count">{filtered.length} Beispiele</span></div>}
  <div className="gallery-scroll" ref={scroller}>
   {expanded?<div className="gallery-full"><div className="gallery-full-top"><button type="button" className="gallery-back" onClick={back}><ChevronLeft size={18}/> Galerie</button><span>{expanded.style} <span aria-hidden="true">/</span> {filtered.findIndex(e=>e.id===expanded.id)+1} von {filtered.length}</span></div>
    <div className="gallery-full-grid"><div className="gallery-picture"><img src={galleryFull(expanded.id)} alt={expanded.title+' – '+expanded.verse} /><div className="gallery-arrows"><button type="button" aria-label="Vorheriges Beispiel" onClick={()=>move(-1)}><ChevronLeft/></button><button type="button" aria-label="Nächstes Beispiel" onClick={()=>move(1)}><ChevronRight/></button></div></div></div>
   </div>:<><p className="gallery-intro-mobile">Tippe auf ein Motiv, um es groß anzusehen.</p>{groups.map(group=><section className="exhibit-group" key={group} aria-label={group}>
    {category==='Alle'&&<div className="exhibit-group-heading"><h3>{group}</h3></div>}
    <div className="gallery-grid">{filtered.filter(e=>e.style===group).map(e=><article key={e.id} className={'gallery-card'+(active===e.id?' gallery-active':'')}><button className="gallery-card-image" type="button" aria-label={e.title+' groß ansehen'} onClick={()=>open(e)}><img src={galleryThumb(e.id)} srcSet={gallerySmallThumb(e.id)+" 480w, "+galleryThumb(e.id)+" 900w"} sizes="(max-width: 600px) calc(100vw - 28px), (max-width: 900px) calc((100vw - 80px) / 2), 440px" alt={e.title+' – '+e.verse} loading="lazy" decoding="async"/></button><div className="gallery-card-info"><button type="button" aria-label={'Stil übernehmen: '+e.title} onClick={()=>onSelect(e)}>{active===e.id?'Ausgewählt':'Stil übernehmen'} <ArrowRight size={17}/></button></div></article>)}</div>
    </section>)}</>}
  </div>
  {expanded&&<footer className="gallery-foot"><span className="gallery-foot-note">Dein Thema bleibt unverändert. Die Auswahl ist kostenlos.</span><button className="gallery-use" onClick={()=>onSelect(expanded)}>Mit diesem Stil gestalten <ArrowRight size={19}/></button></footer>}
 </dialog>
}
