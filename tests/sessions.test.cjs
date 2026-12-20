'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../website/public/lab/sessions.js');
const F = require('../website/public/lab/files.js');
const M = require('../website/public/lab/signal.js');

function session(scale=1,burst=false) {
  const rows=F.demo(burst);
  rows.forEach(r=>r.ax*=scale);
  const result=M.analyze(rows);
  return {source:'file', activity:'wlk', name:'private-trial', rows, result};
}
const add=(book,t)=>S.append(book,t,'raw','pocket','included');

test('the reference median stays fixed through follow-ups, save and restore',()=>{
  let book=null;
  const original=[session(1.03),session(0.95),session(1)];
  for(const t of original) book=add(book,t);
  const base=S.compare(book.sessions);
  assert.equal(base.rms.median,original[2].result.rms);
  assert.equal(base.rms.delta,null);
  assert.equal(S.compare(book.sessions.slice(1)),null);
  const file=S.serialize(book);
  assert.doesNotMatch(file,/private|timestamp_ms|windows|spectrum|trace"|rows|ax"|trial|date|filename/);
  assert.deepEqual(S.restore(file),book);
  const follow=session(1,true);
  const more=add(S.restore(file),follow);
  assert.equal(book.sessions.length,3);
  const stats=S.compare(more.sessions);
  assert.equal(stats.rms.median,base.rms.median);
  assert.equal(stats.bandPct.delta,follow.result.bandPct-base.bandPct.median);
  assert.ok(stats.bandPct.delta>20);
  assert.equal(stats.peakHz.delta,0);
});

test('session comparison blocks incompatible setups, low quality and duplicates',()=>{
  const a=session(), b=session(1.1);
  const book=add(null,a);
  assert.throws(()=>add(book,a),/already/);
  assert.throws(()=>add(book,{...b,activity:'other'}),/activity/);
  assert.throws(()=>add(book,{...b,activity:'std'}),/activity/);
  assert.throws(()=>add(book,{...b,source:'synthetic'}),/Synthetic/);
  assert.throws(()=>S.append(book,b,'lowpass','pocket','included'),/filter/);
  assert.throws(()=>S.append(book,b,'raw','wrist','included'),/placement/);
  assert.throws(()=>S.append(book,b,'raw','pocket','removed'),/gravity/);
  const change=fields=>add(book,{...b,result:{...b.result,...fields}});
  assert.throws(()=>change({jitterPct:11}),/jitter/);
  assert.throws(()=>change({quality:{...b.result.quality,repeatPct:10}}),/repeated/);
  assert.throws(()=>change({quality:{...b.result.quality,flatAxes:['ax']}}),/Constant/);
  assert.throws(()=>change({hz:55,duration:999/55}),/rate/);
  assert.throws(()=>change({duration:21.98,count:1100}),/duration/);
  assert.equal(book.sessions.length,1);
});

test('restore revalidates every session and never retains unrecognized fields',()=>{
  const data=add(null,session());
  for(const mutation of [
    o=>o.setup.activity='<script>', o=>o.filename='private', o=>o.sessions[0].bandPct=101,
    o=>o.sessions[0].rms=null, o=>o.sessions[0].peakHz=3.1, o=>o.sessions[0].raw=[],
    o=>o.sessions[0].count=1, o=>o.sessions.push(o.sessions[0]), o=>o.sessions=[],
    o=>o.sessions=Array(101).fill(o.sessions[0]), o=>o.setup.clock='nominal', o=>o.schema='v2'
  ]) {
    const bad=structuredClone(data);
    mutation(bad);
    assert.throws(()=>S.restore(JSON.stringify(bad)));
  }
  assert.throws(()=>S.restore(' '.repeat(65537)));
  assert.throws(()=>S.restore('{'));
});

test('recording source controls nominal timing and gravity assumptions',()=>{
  const p=session();
  const a=S.append(null,{...p,source:'phone'},'raw','wrist','removed');
  assert.equal(a.setup.gravity,'included');
  const b=S.append(null,{...p,source:'motionsense',result:M.analyze(p.rows,{nominal:true})},
    'raw','pocket','included');
  assert.equal(b.setup.clock,'nominal');
  assert.equal(b.setup.gravity,'removed');
  assert.throws(()=>S.append(b,p,'raw','pocket','removed'),/clock/);
});
