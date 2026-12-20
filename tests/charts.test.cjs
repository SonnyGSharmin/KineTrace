'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { analyze } = require('../website/public/lab/signal.js');
const { demo } = require('../website/public/lab/files.js');
const script = readFileSync(require.resolve('../website/public/lab/charts.js'), 'utf8');

function chartLab(width = 640) {
  const panels = {};
  for (const id of ['waveform', 'spectrum', 'spectrogram']) {
    const labels = [], rects = [];
    const ctx = {
      scale(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
      measureText(s) {return {width: s.length * 7};},
      fillText(text) { labels.push(text); },
      fillRect(x,y,w,h) {
        assert.ok([x,y,w,h].every(Number.isFinite));
        rects.push({x,y,w,h,color:this.fillStyle});
      }
    };
    panels[id] = {
      labels, rects, clientWidth:width, clientHeight:126, getContext:()=>ctx,
      nextElementSibling:{style:{},offsetWidth:190},
    };
  }
  const charts = vm.runInNewContext(script + '\nMotionCharts;', {
    document:{getElementById:id=>panels[id]},
    window:{devicePixelRatio:2}, Path2D:class {lineTo(){} moveTo(){}}
  });
  return { ...panels, ...charts };
}

test('the spectrogram focuses a window and its spectrum follows the 5 Hz burst', () => {
  const result=analyze(demo());
  const {draw,spectrogram:map,spectrum}=chartLab();
  let selected=-1;
  draw(result,'x',-1,i=>{selected=i;});
  const cell={offsetX:393,offsetY:43};
  map.onpointermove(cell);
  assert.match(map.nextElementSibling.textContent,/11\.99 s · 5\.00 Hz/);
  map.onpointerleave();
  assert.ok(map.nextElementSibling.hidden);
  map.onclick(cell);
  assert.equal(selected,5);
  // One bar for every bin after the shaded band.
  const peakIndex=()=>spectrum.rects.slice(-41).reduce((best,r,i,all)=>r.h>all[best].h?i:best,0);
  assert.equal(peakIndex(),8);
  draw(result,'x',selected);
  assert.equal(peakIndex(),20);
  assert.ok(map.rects.some(r=>r.color==='#152e33'));
});

test('a flat single-window capture stays selectable without invalid dB output', () => {
  const rows=Array.from({length:200},(_,i)=>({timestamp_ms:i*20,ax:0,ay:0,az:1}));
  const {draw,spectrogram:map}=chartLab(235);
  let selected=-1;
  draw(analyze(rows),'z',-1,i=>{selected=i;});
  assert.ok(map.labels.includes('No measurable power'));
  map.onclick({offsetX:2,offsetY:12});
  assert.equal(selected,-1);
  const cell={offsetX:125,offsetY:45};
  map.onpointerdown(cell);
  assert.match(map.nextElementSibling.textContent,/No power/);
  map.onclick(cell);
  assert.equal(selected,0);
});

test('an end-aligned window uses its actual center, even with a 20 ms last hop', () => {
  const result=analyze(demo().slice(0,301));
  const {draw,spectrogram:map}=chartLab();
  let selected=-1;
  draw(result,'y',-1,i=>{selected=i;});
  // Centers at 1.99, 3.99 and 4.01 seconds. The final boundary is 4 s of 6.
  map.onclick({offsetX:400,offsetY:55});
  assert.equal(selected,1);
  map.onclick({offsetX:460,offsetY:55});
  assert.equal(selected,2);
});

test('long captures keep a narrow transient visible and selectable on small screens', () => {
  const {draw,spectrogram:map}=chartLab(235);
  const result=analyze(demo());
  const n=1200;
  result.duration=n*2+2;
  result.windows=Array.from({length:n},(_,i)=>({start:i*2,end:i*2+3.98,peakHz:5}));
  result.windowSpectra=Array.from({length:n},(_,i)=>result.spectrum.map(({hz})=>({
    hz,power:hz===5 && i===700 ? 1 : 1e-6
  })));
  let selected=-1;
  draw(result,'x',-1,i=>{selected=i;});
  assert.ok(map.rects.length<=235*31);
  const peak=map.rects.find(r=>r.color==='rgb(56,58,130)');
  assert.ok(peak && peak.w>0);
  map.onclick({offsetX:peak.x,offsetY:peak.y});
  assert.equal(selected,700);
});
