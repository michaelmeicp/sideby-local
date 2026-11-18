import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sampleEvents,validateEvent} from '../server.mjs';
const now=Date.parse('2026-12-31T18:00:00Z');
const draft={title:' 公園年初讀書會 ',place:'公園廣場',description:'帶一本書。\r\n一起讀。',area:'大安區',category:'藝文',capacity:5,start:'2027-01-01T12:00:00+08:00'};
test('Taipei offset normalization, trimming, multibyte and multiline text',()=>{
 const actual=validateEvent(draft,now);assert.equal(actual.start,'2027-01-01T04:00:00.000Z');assert.equal(actual.title,'公園年初讀書會');assert.equal(actual.description,'帶一本書。\n一起讀。');
 assert.equal(validateEvent({...draft,capacity:20,title:'步'.repeat(50)},now).capacity,20);
});
test('Rejects out-of-range, past, ambiguous and malformed data',()=>{
 for(const invalid of [{area:'不存在'},{category:'不限'},{capacity:21},{capacity:1},{capacity:3.5},{capacity:'2'},{start:'2027-02-30T10:00:00+08:00'},{start:'2026-12-31T18:00:00Z'},{start:'2027-01-01T12:00:00'},{title:'  '},{place:'公園\u0000廣場'},{description:'字'.repeat(501)}]) assert.throws(()=>validateEvent({...draft,...invalid},now),undefined,JSON.stringify(invalid));
});
test('Samples span areas, categories, and valid future dates across year boundary',()=>{
 const events=sampleEvents(now);assert.ok(events.length>=4);assert.ok(new Set(events.map(e=>e.category)).size>=4);assert.ok(new Set(events.map(e=>e.area)).size>=3);
 for(const e of events)assert.ok(Date.parse(validateEvent(e,now).start)>now);
});
