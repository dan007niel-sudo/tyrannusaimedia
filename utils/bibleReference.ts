import { BIBLE_BOOKS } from './bibleBooks.ts';
export interface BibleSelection { book: string; chapter: number; verse: number; endVerse: number }
export const EMPTY_SELECTION: BibleSelection={book:'',chapter:0,verse:0,endVerse:0};
const aliases: Record<string,string[]>={GEN:['Genesis','Gen','1 Mose'],EXO:['Exodus','Ex','2 Mose'],LEV:['Levitikus','Lev','3 Mose'],NUM:['Numeri','Num','4 Mose'],DEU:['Deuteronomium','Dtn','5 Mose'],PSA:['Psalmen','Ps'],ACT:['Apg','Acts'],MAT:['Mt'],MRK:['Mk'],LUK:['Lk'],JHN:['Joh'],ROM:['Röm','Rom'],REV:['Offb','Offenbarung des Johannes'],PHP:['Phil','Philiper'],RUT:['Ruth'],EST:['Esther'],ECC:['Kohelet'],SNG:['Hoheslied'],COL:['Kol']};
function norm(v:string){return v.toLocaleLowerCase('de-DE').replace(/[.\s]/g,'');}
export function lookupBook(id:string){return BIBLE_BOOKS.find(b=>b.id===id);}
export function readReference(input:string):BibleSelection {
 const match=input.trim().match(/^(.+?)\s+(\d+)(?:\s*[:,]\s*(\d+)(?:\s*[-–]\s*(\d+))?)?$/);
 if(!match)return {...EMPTY_SELECTION};
 const book=BIBLE_BOOKS.find(b=>[b.name,b.id,...(aliases[b.id]||[])].some(n=>norm(n)===norm(match[1])));
 if(!book)return {...EMPTY_SELECTION};
 const chapter=Number(match[2]),verse=Number(match[3]||0),endVerse=Number(match[4]||0);
 const max=book.counts[chapter-1];
 if(!max||verse>max||endVerse>max||(endVerse&&(!verse||endVerse<verse)))return {...EMPTY_SELECTION};
 return {book:book.id,chapter,verse,endVerse};
}
export function formatReference(s:BibleSelection):string {
 const book=lookupBook(s.book);if(!book||!book.counts[s.chapter-1])return '';
 const max=book.counts[s.chapter-1];if(s.verse<0||s.verse>max||s.endVerse>max||(s.endVerse&&(!s.verse||s.endVerse<s.verse)))return '';
 return book.name+' '+s.chapter+(s.verse?':'+s.verse:'')+(s.endVerse>s.verse?'-'+s.endVerse:'');
}
