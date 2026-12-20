'use strict';

// Lightweight DOM contract for state and data isolation. No browser or device required.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const folder = path.join(__dirname,'../website/public/lab');
const load = name=>readFileSync(path.join(folder,name),'utf8');
const html=process.env.KINETRACE_BUNDLE ? readFileSync(process.env.KINETRACE_BUNDLE,'utf8') : load('index.html');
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
  const downloads=[];
  const ctx=vm.createContext({
    Blob,URL:{createObjectURL(blob){downloads.push(blob);return 'blob:test';}},setTimeout(){},
    document:{createElement(tag){assert.equal(tag,'a');return {click(){}};},getElementById:id=>{
      assert.ok(elements[id],'Missing #'+id);
      return elements[id];
    }},
    window:{devicePixelRatio:2}, Path2D:class {moveTo(){} lineTo(){}},
    ResizeObserver:class {observe(){}}, Option:class {}
  });
  for(const [,name,body] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
    vm.runInContext(name?load(name):body,ctx,{filename:name||'bundle.js'});
  }
  assert.ok(draws);
  async function open(name,data,ref=false,activity='other',unit='g') {
    (ref?elements.reference:elements.import).onclick();
    elements.file.files=[{name, size:data.length, async text(){return data;}}];
    elements.unit.value=unit;
    elements.activity.value=activity;
    await elements.submit.onclick();
  }
  return {el:elements,open,downloads};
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

test('spectrogram navigation synchronizes spectra, captions and the window table',()=>{
  const {el}=createLab();
  const metrics=el.metrics.innerHTML;
  el.findPeak.onclick();
  assert.match(el.mapCaption.textContent,/Window 6 of 9.*5\.00 Hz/);
  assert.match(el.spectrumCaption.textContent,/10\.00–13\.98/);
  assert.match(el.rows.innerHTML,/class="selected".*data-index="5"/);
  el.spectrogram.onkeydown({key:'ArrowLeft',preventDefault(){}});
  assert.match(el.mapCaption.textContent,/Window 5/);
  el.forwardWin.onclick();
  assert.match(el.mapCaption.textContent,/Window 6/);
  el.spectrogram.onkeydown({key:'Escape'});
  assert.match(el.spectrumCaption.textContent,/Full recording/);
  assert.equal(el.metrics.innerHTML,metrics);
});

test('a marked simulation cannot become a real trial, and nominal clocks stay nominal',async()=>{
  const {el,open,downloads}=createLab();
  el.raw.onclick();
  const sample=await downloads[0].text();
  assert.equal(io.parse(sample).source,'synthetic');
  await open('simulation.csv',sample);
  assert.equal(el.source.textContent,'Synthetic demo');
  await open('study.csv',io.csv(io.demo(),'motionsense'));
  assert.equal(el.source.textContent,'MotionSense');
  el.filter.onchange({target:{value:'median'}});
  assert.match(el.checks.innerHTML,/Unknown/);
  await open('simulation.csv',sample,true);
  assert.equal(el.error.hidden,false);
  assert.equal(el.paired.hidden,true);
  assert.equal(el.name.textContent,'study.csv');
  assert.match(el.error.textContent,/synthetic/);
});

test('session history persists only by explicit export and restore and resets with the demo',async()=>{
  const {el,open,downloads}=createLab();
  assert.match(el.seriesHeading.textContent,/Synthetic/);
  el.tabs.onclick({target:{closest:()=>({dataset:{tab:'sessions'}})}});
  for(let i=0;i<4;i++) {
    const rows=io.demo(i===3);
    rows.forEach(r=>{r.ax*=1+i/100;});
    await open('private.csv',io.csv(rows),false,'wlk');
    assert.equal(el.sessions.hidden,false);
    el.addSession.onclick();
    el.sameSetup.checked=true;
    el.placement.value='pocket';
    el.gravity.value='included';
    el.confirmAdd.onclick();
    assert.equal(el.modal.open,false);
  }
  assert.match(el.historyRows.innerHTML,/4 · Follow-up/);
  assert.match(el.baselineRows.innerHTML,/ pp/);
  const before=el.baselineRows.innerHTML;
  el.saveSeries.onclick();
  const saved=await downloads.at(-1).text();
  assert.doesNotMatch(saved,/private|timestamp_ms|trace"|windows/);
  el.clearSeries.onclick();
  el.confirmDiscard.onclick();
  assert.equal(el.historyRows.innerHTML,'');
  el.loadSeries.onclick();
  el.seriesFile.files=[{size:saved.length,text:async()=>saved}];
  await el.confirmResume.onclick();
  assert.equal(el.baselineRows.innerHTML,before);
  el.reset.onclick();
  el.confirmReset.onclick();
  await open('new.csv',io.csv(io.demo(false)));
  assert.equal(el.historyRows.innerHTML,'');
  assert.equal(el.baselineRows.innerHTML,'');
});

test('a canceled session file cannot overwrite an active series',async()=>{
  const {el,open}=createLab();
  await open('trial.csv',io.csv(io.demo()),false,'jog');
  let resolve;
  el.loadSeries.onclick();
  el.seriesFile.files=[{size:5,text:()=>new Promise(r=>{resolve=r;})}];
  const opened=el.confirmResume.onclick();
  el.close.onclick();
  el.addSession.onclick();
  resolve('error');
  await opened;
  assert.equal(el.error.hidden,true);
  assert.equal(el.historyRows.innerHTML,'');
});
