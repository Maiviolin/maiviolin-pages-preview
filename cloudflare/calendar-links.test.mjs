import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {withRegionalCalendar} from './calendar-links.mjs';
const regional='https://maiviolin-region-test.pages.dev';
const base=()=>new Response('<html><head></head><body></body></html>',{headers:{'Content-Type':'text/html','ETag':'original'}});
test('only regional HTML shell adds the script; RSC, official pages and refresh wire stay identical',async()=>{
 const get=(url,init={},res=base)=>withRegionalCalendar(new Request(url,init),res);
 for(const path of ['/concerts','/de/concerts','/story','/'])assert.match(await(await get(regional+path)).text(),/defer src="\/regional-calendar-links.js"/);
 assert.equal((await get(regional+'/concerts')).headers.has('ETag'),false);
 const head=await get(regional+'/concerts',{method:'HEAD'});assert.equal(await head.text(),'');assert.equal(head.headers.has('Content-Length'),false);
 for(const [url,opts] of [['https://maiviolin.com/concerts',{}],[regional+'/fan-club/join',{}],[regional+'/concerts',{headers:{'X-Mai-Refresh':'1'}}]])assert.doesNotMatch(await(await get(url,opts)).text(),/regional-calendar-links/);
 const rsc=await get(regional+'/concerts',{},()=>new Response('Flight',{headers:{'Content-Type':'text/x-component'}}));assert.equal(await rsc.text(),'Flight');
});
function anchor(path,closed=false,detail=false){
 let attrs=new Map([['href',path]]),hidden=false;
 return {dataset:{}, style:{setProperty(){},removeProperty(){}},
  get hidden(){return hidden;},set hidden(v){hidden=v;}, getAttribute:key=>attrs.get(key)||null,
  hasAttribute:key=>attrs.has(key),removeAttribute:key=>attrs.delete(key),setAttribute:(key,v)=>attrs.set(key,v),
  closest:()=>closed,matches:()=>detail};
}
test('calendar day label remains, action disappears, public links survive; new selection updates after navigation',async()=>{
 const url=regional+'/regional-calendar-links.js';
 const script=await (await withRegionalCalendar(new Request(url),base)).text();
 const closed='/concerts/fixture-closed',open='/concerts/fixture-public';
 const grid=anchor(closed,true),title=anchor(closed),action=anchor(closed,false,true),nativeLink=anchor(open);
 const nodes=[grid,title,action,nativeLink];
 let callback, resolveSitemap;
 const fetchPromise=new Promise(resolve=>{resolveSitemap=resolve;});
 const context={URL, location:new URL(regional+'/concerts'),fetch:()=>fetchPromise,
  DOMParser:class {parseFromString(){return {documentElement:{localName:'urlset'},getElementsByTagName:()=>['/concerts',open].map(p=>({textContent:'https://maiviolin.com'+p}))};}},
  MutationObserver:class {constructor(cb){callback=cb;}observe(){}},
  document:{body:{},addEventListener(){},querySelector(){return {querySelectorAll:()=>nodes};}}};
 vm.runInNewContext(script,context);
 assert.equal(grid.getAttribute('href'),null);assert.equal(grid.hidden,false);
 assert.equal(title.getAttribute('href'),null);assert.equal(title.hidden,false);
 assert.equal(action.getAttribute('href'),null);assert.equal(action.hidden,true);
 assert.equal(nativeLink.getAttribute('href'),open);
 resolveSitemap(new Response('<urlset/>',{headers:{'Content-Type':'application/xml'}}));
 await new Promise(done=>setImmediate(done));
 const missing=anchor('/concerts/withdrawn');nodes.push(missing);callback();
 assert.equal(missing.getAttribute('href'),null);
 grid.setAttribute('href',open);callback();assert.equal(grid.getAttribute('href'),open);
});
