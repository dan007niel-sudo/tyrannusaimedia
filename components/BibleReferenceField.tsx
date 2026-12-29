import React,{useEffect,useRef,useState} from 'react';
import {BookOpen,ChevronDown,X} from 'lucide-react';
import {BIBLE_BOOKS} from '../utils/bibleBooks';
import {BibleSelection,formatReference,lookupBook,readReference} from '../utils/bibleReference';

interface Props { value:string; onChange:(value:string)=>void; disabled?:boolean }
const numbers=(max:number)=>Array.from({length:max},(_,i)=>i+1);
export default function BibleReferenceField({value,onChange,disabled}:Props) {
 const dialog=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const [selection,setSelection]=useState<BibleSelection>(()=>readReference(value));
 const book=lookupBook(selection.book);
 const verseMax=selection.chapter&&book?book.counts[selection.chapter-1]:0;
 const formatted=formatReference(selection);
 const [shown,setShown]=useState(false);
 const show=()=>{setSelection(readReference(value));setShown(true);};
 useEffect(()=>{const el=dialog.current;if(shown&&!el?.open)el?.showModal();},[shown]);
 const close=()=>{dialog.current?.close();setShown(false);trigger.current?.focus();};
 return <div className="bible-reference-field min-w-0">
   <label htmlFor="verse" className="t-rail text-black/65">Bibelstelle</label>
   <div className="bible-reference-control">
     <input id="verse" value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}
       placeholder="Apostelgeschichte 1:8" className="min-w-0 w-full border-b border-svt-green/40 bg-transparent text-base outline-none"/>
     <button ref={trigger} type="button" className="bible-reference-trigger" onClick={show} disabled={disabled} aria-haspopup="dialog" aria-label="Bibelstelle auswählen">
       <BookOpen size={17} aria-hidden="true"/><span>Auswählen</span><ChevronDown size={14} aria-hidden="true"/>
     </button>
   </div>
   <dialog ref={dialog} className="bible-reference-dialog" aria-labelledby="bible-picker-title" onCancel={e=>{e.preventDefault();close();}} onClose={()=>setShown(false)}>
     <div className="bible-reference-dialog-inner">
       <header className="bible-reference-dialog-header"><div><h2 id="bible-picker-title">Bibelstelle auswählen</h2><p>Buch, Kapitel und Vers wählen.</p></div><button type="button" aria-label="Auswahl schließen" onClick={close} className="bible-close"><X size={21}/></button></header>
       <label className="bible-reference-select">Buch
         <select aria-label="Buch" value={selection.book} onChange={e=>setSelection({book:e.target.value,chapter:lookupBook(e.target.value)?.counts.length===1?1:0,verse:0,endVerse:0})}>
           <option value="">Buch wählen</option>
           {(['AT','NT'] as const).map(t=><optgroup key={t} label={t==='AT'?'Altes Testament':'Neues Testament'}>{BIBLE_BOOKS.filter(b=>b.testament===t).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</optgroup>)}
         </select>
       </label>
       <div className="bible-reference-numbers">
         <label className="bible-reference-select">Kapitel
           <select aria-label="Kapitel" value={selection.chapter} disabled={!book} onChange={e=>setSelection(s=>({...s,chapter:+e.target.value,verse:0,endVerse:0}))}>
             <option value={0}>Wählen</option>{numbers(book?.counts.length||0).map(n=><option value={n} key={n}>{n}</option>)}
           </select>
         </label>
         <label className="bible-reference-select">Vers
           <select aria-label="Vers" value={selection.verse} disabled={!verseMax} onChange={e=>setSelection(s=>({...s,verse:+e.target.value,endVerse:0}))}>
             <option value={0}>Alle Verse</option>{numbers(verseMax).map(n=><option value={n} key={n}>{n}</option>)}
           </select>
         </label>
       </div>
       {selection.verse>0&&<label className="bible-reference-select">Bis Vers (optional)
         <select aria-label="Bis Vers" value={selection.endVerse} onChange={e=>setSelection(s=>({...s,endVerse:+e.target.value}))}>
           <option value={0}>Einzelner Vers</option>{numbers(verseMax).filter(n=>n>selection.verse).map(n=><option value={n} key={n}>{n}</option>)}
         </select>
       </label>}
       <div className="bible-reference-summary" aria-live="polite">{formatted||'Noch keine Bibelstelle gewählt'}</div>
       <button className="bible-reference-apply" type="button" disabled={!formatted} onClick={()=>{onChange(formatted);close();}}>Bibelstelle übernehmen</button>
       <button className="bible-reference-manual" type="button" onClick={()=>{close();document.getElementById('verse')?.focus();}}>Manuell eingeben</button>
       <p className="bible-reference-note">Versnummerierung nach <a href="https://ebible.org/details.php?id=deu1912" target="_blank" rel="noreferrer">Luther 1912</a>. Abweichende Stellen kannst du direkt eingeben.</p>
     </div>
   </dialog>
 </div>;
}
