import test from 'node:test';
import assert from 'node:assert/strict';
import {identifyRatio,singleFormat,formatKey,directBrief} from '../utils/imageWorkflow.ts';
test('exact source ratios are detected, not forced to feed',()=>{
 assert.deepEqual(identifyRatio(1536,864),{ratio:'16:9',exact:true,width:1536,height:864});
 assert.equal(identifyRatio(895,1120).ratio,'4:5');
 assert.equal(identifyRatio(1080,1920).ratio,'9:16');
 assert.equal(identifyRatio(700,500).exact,false);
});
test('direct entry produces one format and preserves explicit brief',()=>{
 for(const r of ['16:9','4:5','9:16','1:1','3:4','4:3']){
  const formats=singleFormat(r);assert.equal(Object.values(formats).filter(Boolean).length,1);assert(formats[formatKey(r)]);
 }
 const prompt=directBrief({verse:'Acts 1:8',theme:'Witnesses',userVision:'People holding flags with original roof logo'});
 assert(prompt.includes('People holding flags with original roof logo'));
 assert(prompt.includes('do not propose alternate metaphors'));
});
