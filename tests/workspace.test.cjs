'use strict';

// Lightweight DOM contract for state and data isolation. No browser or device required.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const folder = path.join(__dirname,'../website/public/lab');
const load = name=>readFileSync(path.join(folder,name),'utf8');
const html=load('index.html');
const io=require('../website/public/lab/files.js');

function createLab() {
  const elements={};
  let draws=0;
  const context = {
    scale(){}, measureText(s){return {width:s.length*7};}, beginPath(){},
    moveTo(){}, lineTo(){}, fillText(){}, stroke(){}, fill(){},
    fillRect(x,y,w,h){assert.ok([x,y,w,h].every(Number.isFinite));draws++;}
  };
  for(const [,id] of html.matchAll(/\bid="([^"]+)"/g)) {
    assert.ok(!elements[id],'Unique ID '+id);
    elements[id]={id, value:'',style:{}, hidden:false,
      add(){}, setAttribute(){}, replaceChildren(){this.innerHTML='';}, scrollIntoView(){},
      closest(){return this;}, showModal(){this.open=true;}, close(){this.open=false;this.onclose();},
      querySelectorAll(selector){
        if(selector==='section')return Object.values(elements).filter(el=>el.id.endsWith('Pane'));
        return [];
      },getContext(){return context;},clientWidth:360,clientHeight:180,nextElementSibling:{style:{}}
    };
  }
  const ctx=vm.createContext({
    document:{getElementById:id=>{
      assert.ok(elements[id],'Missing #'+id);
      return elements[id];
    }},
    window:{devicePixelRatio:2}, Path2D:class {moveTo(){} lineTo(){}},
    ResizeObserver:class {observe(){}}, Option:class {}
  });
  for(const [,name] of html.matchAll(/<script src="([^"]+)"/g)) vm.runInContext(load(name),ctx,{filename:name});
  assert.ok(draws);
  async function open(name,data,ref=false) {
    (ref?elements.reference:elements.import).onclick();
    elements.file.files=[{name, size:data.length, async text(){return data;}}];
    elements.unit.value='g';
    await elements.submit.onclick();
  }
  return {el:elements,open};
}

test('demo isolates a burst, switches trials and recomputes on filter change',()=>{
  const {el}=createLab();
  assert.equal(el.nwin.textContent,9);
  assert.match(el.metrics.innerHTML,/2\.00/);
  el.rows.onclick({target:{dataset:{index:'5'}}});
  assert.match(el.waveCaption.textContent,/5\.00 Hz/);
  el.swap.onclick();
  assert.match(el.name.textContent,/without/);
  const old=el.metrics.innerHTML;
  el.filter.onchange({target:{value:'median'}});
  assert.notEqual(el.metrics.innerHTML,old);
  assert.equal(el.compare.hidden,false);
});

test('imports replace simulations, errors preserve the trial and reset removes references',async()=>{
  const {el,open}=createLab();
  const first=io.csv(io.demo().slice(0,350));
  await open('<b>my trial</b>.csv',first);
  assert.equal(el.name.textContent,'<b>my trial</b>.csv');
  assert.equal(el.paired.hidden,true);
  assert.match(el.info.textContent,/350 samples/);
  await open('corrupt.csv','timestamp_ms,ax,ay,az\n0,,1,3');
  assert.equal(el.error.hidden,false);
  assert.match(el.info.textContent,/350 samples/);
  el.close.onclick();
  await open('ref.csv',io.csv(io.demo(false)),true);
  assert.equal(el.paired.hidden,false);
  assert.match(el.info.textContent,/350 samples/);
  assert.match(el.comparisonText.textContent,/ref\.csv/);
  el.swap.onclick();
  assert.equal(el.name.textContent,'ref.csv');
  el.remove.onclick();
  assert.equal(el.paired.hidden,true);
  el.reset.onclick();
  el.confirmReset.onclick();
  assert.equal(el.source.textContent,'Synthetic demo');
  assert.doesNotMatch(el.comparisonText.textContent,/ref\.csv/);
});

test('cancelled asynchronous import cannot replace a newer trial',async()=>{
  const {el,open}=createLab();
  let finish;
  el.import.onclick();
  el.unit.value='g';
  el.file.files=[{name:'first.csv',size:1200,text:()=>new Promise(resolve=>{finish=resolve;})}];
  const inFlight=el.submit.onclick();
  el.close.onclick();
  await open('new.csv',io.csv(io.demo()));
  finish(io.csv(io.demo(false)));
  await inFlight;
  assert.equal(el.name.textContent,'new.csv');
});
