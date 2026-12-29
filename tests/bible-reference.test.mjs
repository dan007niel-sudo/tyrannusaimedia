import test from 'node:test';
import assert from 'node:assert/strict';
import {BIBLE_BOOKS} from '../utils/bibleBooks.ts';
import {formatReference,readReference,lookupBook} from '../utils/bibleReference.ts';
test('Luther 1912 reference structure is complete',()=>{
 assert.equal(BIBLE_BOOKS.length,66);
 assert.equal(BIBLE_BOOKS.filter(b=>b.testament==='AT').length,39);
 assert.equal(BIBLE_BOOKS.filter(b=>b.testament==='NT').length,27);
 assert.equal(BIBLE_BOOKS.reduce((a,b)=>a+b.counts.length,0),1189);
 assert.equal(BIBLE_BOOKS.reduce((a,b)=>a+b.counts.reduce((x,y)=>x+y,0),0),31102);
 assert.equal(lookupBook('PSA').counts[118],176);
 assert.equal(lookupBook('ACT').counts[0],26);
 assert.equal(lookupBook('JUD').counts.length,1);
});
test('all references including first/last verses are valid and roundtrip',()=>{
 let compared=0;
 for(const b of BIBLE_BOOKS)for(let c=1;c<=b.counts.length;c++){
   for(const v of [1,b.counts[c-1]]){
    const sel={book:b.id,chapter:c,verse:v,endVerse:0};
    assert.deepEqual(readReference(formatReference(sel)),sel);compared++;
   }
 }
 assert.equal(compared,2378);
});
test('existing valid typed reference, ranges, and chapter are parsed',()=>{
 for (const [input,output] of [['Apg 1,8','Apostelgeschichte 1:8'],['Psalmen 119:105–106','Psalm 119:105-106'],['1 Mose 1','1. Mose 1'],['Johannes 3:16','Johannes 3:16'],['1. Johannes 3:16','1. Johannes 3:16']])assert.equal(formatReference(readReference(input)),output);
});
test('noncanonical typed or invalid ranges are never reconstructed',()=>{
 for (const input of ['Psalm 119:177','Johannes 22:1','1. Johannes 3:17-16','Apostelgeschichte 1:8; Römer 8:28','Johannes 0:1']) assert.equal(formatReference(readReference(input)),'');
});
