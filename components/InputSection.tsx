import React, { useRef, useState } from 'react';
import { AppData } from '../types';
import { ImagePlus, X, Sparkles, Lightbulb, Image, Mic, Images, ArrowRight, ChevronRight } from 'lucide-react';
import { SUPPORTED_RATIOS } from '../utils/imageWorkflow';
import { PrimaryAction } from './PrimaryAction';
import StyleGallery from './StyleGallery';
import {applyGalleryStyle,galleryEntry} from '../utils/gallery';
import {TITLE_FONT} from '../utils/typography';
import BibleReferenceField from './BibleReferenceField';

interface InputSectionProps {
  data: AppData;
  setData: React.Dispatch<React.SetStateAction<AppData>>;
  onNext: () => void;
  onDirect: () => void;
  onUseOriginal: () => void;
  isLoading: boolean;
  isDemoMode?: boolean;
  referenceAllowed?: boolean;
}
const STYLES = [
  { key: 'classic', label: 'Filmisch', sub: 'Atmosphäre wie im Kino', asset:'photo' },
  { key: 'modern', label: 'Modernes Foto', sub: 'Klar wie im Magazin', asset:'editorial' },
  { key: 'illustrated', label: 'Illustrativ', sub: 'Zeichnung oder Malerei', asset:'illustrated' },
] as const;
const MODES = [
  {id:'direct', title:'Direkt aus meiner Idee erstellen', sub:'Ein Bild, ohne Umweg über Motivvorschläge.', icon:Sparkles},
  {id:'inspiration', title:'Inspiration finden', sub:'Drei Motivideen zur Auswahl entwickeln.', icon:Lightbulb},
  {id:'upload', title:'Vorhandenen Flyer bearbeiten', sub:'Ein Bild öffnen und gezielt verändern.', icon:Image},
] as const;

export default function InputSection({data,setData,onNext,onDirect,onUseOriginal,isLoading,isDemoMode=false,referenceAllowed=true}:InputSectionProps) {
  const mode=data.entryMode ?? 'direct';
  const [galleryOpen,setGalleryOpen]=useState(false);
  const selectedGallery=galleryEntry(data.galleryStyleId);
  const fileRef=useRef<HTMLInputElement>(null);
  const [uploadError,setUploadError]=useState('');
  const [uploading,setUploading]=useState(false);
  const [drag,setDrag]=useState(false);
  const busy=isLoading||uploading;
  const hasBrief=Boolean(data.verse.trim()&&data.theme.trim());
  const canSubmit=mode==='direct'&&selectedGallery?Boolean(data.theme.trim()):mode==='upload'?Boolean(data.referenceImage)&&referenceAllowed:mode==='inspiration'?hasBrief:Boolean(data.userVision.trim()||hasBrief);
  const setMode=(entryMode:AppData['entryMode'])=>{
    if(busy)return;
    if(data.referenceImage && mode!==entryMode && (mode==='upload'||entryMode==='upload')) {
      if(!window.confirm('Das hochgeladene Bild hat in diesem Einstieg eine andere Funktion. Referenz entfernen und wechseln?'))return;
      setData(prev=>({...prev,entryMode, ...(entryMode!=='direct'?{galleryStyleId:undefined}:{}),referenceImage:null,...(entryMode==="upload"?{imageEditMode:"flyer" as const}:{})}));
    } else setData(prev=>({...prev,entryMode,...(entryMode!=='direct'?{galleryStyleId:undefined}:{}),...(entryMode==="upload"?{imageEditMode:"flyer" as const}:{})}));
    setUploadError('');
  };
  async function loadFile(file?:File) {
    if(!file||!referenceAllowed||busy)return;
    setUploadError('');
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)){setUploadError('Bitte JPG, PNG oder WebP verwenden.');return;}
    const max=mode==='upload'?20:5;
    if(file.size>max*1024*1024){setUploadError('Das Bild darf maximal '+max+' MB groß sein.');return;}
    setUploading(true);
    try {
      const url=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
      // Decode locally before accepting the input; nothing is sent here.
      await new Promise<void>((resolve,reject)=>{const img=new window.Image();img.onload=()=>resolve();img.onerror=()=>reject(new Error());img.src=url;});
      setData(prev=>({...prev,referenceImage:url}));
    } catch {setUploadError('Das Bild konnte nicht geöffnet werden.');}
    finally {setUploading(false);if(fileRef.current)fileRef.current.value='';}
  }
  const field=(id:'verse'|'theme',label:string,placeholder:string)=><label className="block min-w-0" htmlFor={id}>
    <span className="t-rail text-black/65">{label}</span>
    <input id={id} value={data[id]} placeholder={placeholder} disabled={busy} onChange={e=>setData(p=>({...p,[id]:e.target.value}))}
      className="mt-2 min-w-0 w-full border-b border-svt-green/40 bg-transparent pb-3 text-base outline-none focus:border-svt-green disabled:opacity-60" />
  </label>;
  return <div className="w-full max-w-[1400px] pb-8">
    {galleryOpen&&<StyleGallery active={data.galleryStyleId} onClose={()=>setGalleryOpen(false)} onSelect={entry=>{setData(p=>applyGalleryStyle(p,entry));setGalleryOpen(false)}}/>}
    <header className="studio-work-heading svt-stagger"><p className="studio-kicker"><span/> 01 / Bildstudio</p><h2 className="t-titel">Womit möchtest du starten?</h2><p className="mt-3 max-w-xl text-sm text-black/70">Von deiner Idee zum fertigen Bild. Inspiration ist optional.</p></header>
    {isDemoMode&&<div className="mb-5 border-l-2 border-svt-sand bg-svt-cream p-4 text-sm">Vorschau: Beispielbilder, keine kostenpflichtigen KI-Anfragen.</div>}
    <div className="conversational-entry grid gap-8 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      <section className="min-w-0 space-y-6">
        <div className="entry-modes grid gap-2" role="group" aria-label="Einstieg wählen">
          {MODES.map(({id,title,sub,icon:Icon})=><button type="button" key={id} disabled={busy} aria-pressed={mode===id} onClick={()=>setMode(id)}
            className={`svt-press flex min-h-20 items-center gap-3 border p-4 text-left ${mode===id?'bg-svt-green text-svt-cream border-svt-green':'bg-svt-paper border-svt-green/20 text-svt-green hover:bg-white'}`}>
            <Icon className="shrink-0" size={23}/><span className="min-w-0 flex-1"><strong className="block text-base">{title}</strong><span className="block text-sm opacity-85">{sub}</span></span>{mode===id&&<span aria-hidden="true">✓</span>}
          </button>)}
        </div>
        <div className="entry-fields grid gap-5 sm:grid-cols-2"><BibleReferenceField value={data.verse} disabled={busy} onChange={verse=>setData(p=>({...p,verse}))}/>{field('theme','Thema','Seine Zeugen')}</div>
        {mode!=='upload'&&<div className="entry-idea">
          <label htmlFor="vision" className="t-rail text-black/65">Deine Bildidee {mode==='inspiration'?'· optional':''}</label>
          <textarea id="vision" rows={4} disabled={busy} value={data.userVision} onChange={e=>setData(p=>({...p,userVision:e.target.value}))}
            placeholder="Beschreibe dein Motiv genau so, wie du es dir vorstellst …" className="mt-2 w-full min-w-0 resize-y border border-svt-green/25 bg-white/70 p-4 text-base outline-none focus:border-svt-green"/>
          <p className="mt-2 flex items-center gap-2 text-xs text-black/65"><Mic size={14}/> Diktieren: Mikrofon deiner Gerätetastatur nutzen.</p>
        </div>}
        {mode==='upload'&&<fieldset className="space-y-2"><legend className="t-rail text-black/65">Was möchtest du bearbeiten?</legend>
          <div className="flex flex-wrap gap-2">{(['flyer','artwork'] as const).map(kind=><button type="button" key={kind} aria-pressed={(data.imageEditMode??'flyer')===kind} disabled={busy}
            onClick={()=>setData(p=>({...p,imageEditMode:kind}))} className={`min-h-11 border border-svt-green px-4 ${(data.imageEditMode??'flyer')===kind?'bg-svt-green text-white':'text-svt-green'}`}>{kind==='flyer'?'Fertiger Flyer':'Rohmotiv'}</button>)}</div>
        </fieldset>}
        {mode==='direct'&&<div className="entry-format grid gap-4 min-[350px]:grid-cols-2">
          <label className="min-w-0 text-sm font-semibold">Bildformat<select aria-label="Bildformat" value={data.directRatio??'16:9'} disabled={busy} onChange={e=>setData(p=>({...p,directRatio:e.target.value as AppData['directRatio']}))} className="mt-2 w-full min-h-11 border border-svt-green/30 bg-svt-paper px-3 text-base">{SUPPORTED_RATIOS.map(r=><option key={r}>{r}</option>)}</select></label>
          <label className="min-w-0 text-sm font-semibold">Auflösung<select aria-label="Auflösung" value={data.imageSize} disabled={busy} onChange={e=>setData(p=>({...p,imageSize:e.target.value as AppData['imageSize']}))} className="mt-2 w-full min-h-11 border border-svt-green/30 bg-svt-paper px-3 text-base">{['1K','2K','4K'].map(r=><option key={r}>{r}</option>)}</select></label>
        </div>}
        <div className="entry-reference space-y-2">
          <p className="t-rail text-black/65">{mode==='upload'?'Ausgangsbild':'Bildreferenz · optional'}</p>
          {!referenceAllowed?<p className="text-sm">Bildreferenzen sind vom Server derzeit nicht freigegeben.</p>:data.referenceImage?<div className="relative border border-svt-green/20 p-2"><img alt="Ausgewähltes Bild" src={data.referenceImage} className="max-h-44 max-w-full object-contain"/><button disabled={busy} type="button" aria-label="Bild entfernen" onClick={()=>setData(p=>({...p,referenceImage:null}))} className="absolute right-2 top-2 min-h-11 min-w-11 bg-white border border-svt-green/20"><X className="mx-auto" size={18}/></button></div>:<label htmlFor="reference-upload" onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);void loadFile(e.dataTransfer.files[0]);}} className={`flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 border border-dashed p-3 text-sm ${drag?'bg-svt-cream':'bg-white/50'}`}>
            <ImagePlus size={22}/>{uploading?'Bild wird geöffnet …':'Bild auswählen oder hierher ziehen'}<span className="text-xs text-black/55">JPG, PNG, WebP · bis {mode==='upload'?20:5} MB</span>
            <input id="reference-upload" ref={fileRef} disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={e=>void loadFile(e.target.files?.[0])}/>
          </label>}
          {mode==='direct'&&data.referenceImage&&<label className="block text-sm">Referenz verwenden als<select aria-label="Bildreferenz verwenden als" disabled={busy} value={data.directReferencePurpose??'visual'} onChange={e=>setData(p=>({...p,directReferencePurpose:e.target.value as AppData['directReferencePurpose']}))} className="mt-1 min-h-11 w-full border border-svt-green/30 px-2 bg-white"><option value="visual">Visuelle Referenz</option><option value="logo">Verbindliche Logo-Form für Objekte oder Flaggen</option></select></label>}
          {uploadError&&<p role="alert" className="text-sm text-red-800">{uploadError}</p>}
        </div>
        <div className="conversational-submit"><PrimaryAction label={mode==='direct'?(isDemoMode?'Beispielbild öffnen':selectedGallery&&data.galleryOutput!=='editable'?'Flyer erstellen':'Bild erstellen'):mode==='inspiration'?(isDemoMode?'Beispielmotive anzeigen':'Motive entwickeln'):'Bild im Arbeitsraum öffnen'}
          loadingLabel={mode==='inspiration'?'Motive werden entwickelt …':'Bild wird vorbereitet …'} state={busy?'loading':canSubmit?'ready':'blocked'}
          onClick={mode==='direct'?onDirect:mode==='inspiration'?onNext:onUseOriginal}/>
        <p className="mt-3 text-xs leading-relaxed text-black/65">{mode==='direct'?'Erstellt genau ein Bild. Höhere Auflösungen benötigen mehr Guthaben. Weitere Formate kannst du später im Flyer-Editor exportieren.':mode==='inspiration'?'Erst Ideen wählen, anschließend bewusst Bilder erzeugen.':'Öffnet das Bild lokal, ohne KI-Aufruf. Änderungen kosten erst Guthaben, wenn du sie beauftragst.'}</p></div>
      </section>
      {mode!=='upload'&&<aside className="entry-styles min-w-0 border border-svt-green/20 bg-svt-paper p-4 sm:p-5 self-start">
        <p className="t-rail text-svt-green">Bildstil · optional</p><p className="mt-2 text-sm text-black/65">Filmisch und Modernes Foto sind fotorealistisch. Ob antik oder heute, bestimmen deine Bildidee und das Thema.</p>
        <div className="conversational-styles mt-4 grid grid-cols-3 gap-2">
          {STYLES.map(style=><button key={style.key} aria-pressed={!selectedGallery&&data.styleMode===style.key} type="button" disabled={busy} onClick={()=>setData(p=>({...p,styleMode:style.key,galleryStyleId:undefined,galleryOutput:undefined}))} className={`min-w-0 border text-left ${!selectedGallery&&data.styleMode===style.key?'border-svt-green ring-1 ring-svt-green bg-svt-green text-svt-cream':'border-svt-green/20 text-svt-green'}`}>
            <img src={'/brand/studio/styles/'+style.asset+'.jpg'} alt={style.label+' Beispielmotiv'} className="aspect-video w-full object-cover" style={style.asset==='editorial'?{objectPosition:'center 72%'}:undefined}/>
            <span className="block px-2 py-2 text-xs sm:text-sm break-words font-semibold">{style.label}<span className="hidden sm:block text-xs font-normal opacity-80">{style.sub}</span></span>
          </button>)}
        </div>
        <button type="button" disabled={busy} className="gallery-launch" onClick={()=>setGalleryOpen(true)}><span className="gallery-launch-icon" aria-hidden="true"><Images size={20}/></span><span className="gallery-launch-label">Stilgalerie entdecken<span>Fertige Flyer ansehen und Stil wählen</span></span><ChevronRight size={19} aria-hidden="true"/></button>
        {selectedGallery&&<div className="mt-4 rounded-xl border border-svt-green/25 bg-white p-3 text-sm"><strong className="block">Gewählt: {selectedGallery.style}</strong><p className="mt-1 text-black/65">Nur Stil, kein Beispielinhalt. Für diese Beispiele: 4:5 und 2K; dein Format und deine Auflösung bleiben unverändert.</p>
          <div className="gallery-output-options mt-3 grid gap-2" role="group" aria-label="Gestaltungsmodus">
           <button type="button" disabled={busy} aria-pressed={(data.galleryOutput??'poster')==='poster'} onClick={()=>setData(p=>({...p,galleryOutput:'poster'}))}><strong>Kompletter Flyer</strong><span>KI gestaltet Bild und Schrift zusammen. Gezielte Korrekturen im Bildarbeitsraum.</span></button>
           <button type="button" disabled={busy} aria-pressed={data.galleryOutput==='editable'} onClick={()=>setData(p=>({...p,galleryOutput:'editable'}))}><strong>Schrift selbst bearbeiten</strong><span>Motiv ohne Schrift erstellen; passender echter Font: {TITLE_FONT[selectedGallery.typography.style].label}. Titel, Logo, Termin frei bearbeiten.</span></button>
          </div><button type="button" disabled={busy} className="mt-2 min-h-11 underline" onClick={()=>setData(p=>({...p,galleryStyleId:undefined,galleryOutput:undefined}))}>Stilauswahl entfernen</button></div>}
      </aside>}
    </div>
  </div>;
}
