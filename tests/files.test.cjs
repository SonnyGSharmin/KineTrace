const test = require('node:test');
const assert = require('node:assert/strict');
const io = require('../website/public/lab/files.js');

test('round trip preserves the time axis, optional gyro and zero', () => {
  const data = io.demo();
  assert.equal(data[0].timestamp_ms,0);
  assert.deepEqual(io.parse(io.csv(data)),data);
  assert.deepEqual(io.parse(JSON.stringify(data)),data);
  assert.notDeepEqual(data,io.demo(false));
});
test('select channels by header, drop private metadata and ignore supplied magnitude', () => {
  const text = '\uFEFF"timestamp_ms","AZ",note,ax,aY,magnitude\r\n0,1,"a,b",1e-2,-.5,9';
  assert.deepEqual(io.parse(text),[{timestamp_ms:0,ax:0.01,ay:-0.5,az:1}]);
});
test('refuse missing, duplicate, incomplete and nonfinite measurements', () => {
  const h = 'timestamp_ms,ax,ay,az\n';
  for (const bad of ['', '[]','[true]','{}','ax,ay,az\n1,2,3',h+'0,,1,2', h+'0,2e999,2,3',
    h+'0,3xyz,1,2','timestamp_ms,ax,ay,az,Ax\n1,2,3,4,5', 'timestamp_ms,ax,ay,az,gx\n1,2,3,4,5',
    '[{"timestamp_ms":0,"ax":true,"ay":1,"az":1}]']) assert.throws(()=>io.parse(bad));
});
test('report exports exclude raw traces, filenames and unknown private fields', () => {
  const t = {source:'file', activity:'sit', unit:'g',name:'private',rows:[{secret:1}],
    result:{trace:['secret'],windows:[{start:0,end:4,rms:0,jerk:0,peakHz:null,bandPct:null}]}};
  const json = io.exportJSON(t,null,'raw');
  assert.doesNotMatch(json,/private|secret/);
  assert.equal(JSON.parse(json).active.windows.length,1);
  assert.ok(io.exportWindows(t,'raw').endsWith('file,sit,raw,1,0,4,0,0,,'));
});

test('MotionSense preset requires source channels and consecutive sample indices', () => {
  const h=',userAcceleration.y,userAcceleration.x,userAcceleration.z,rotationRate.x,rotationRate.y,rotationRate.z\n';
  const csv=h+'0,2,1,3,4,5,6\n1,3,2,4,5,6,7';
  const rows=io.parseMotionSense(csv);
  assert.deepEqual(rows[0],{timestamp_ms:0,ax:1,ay:2,az:3,gx:4,gy:5,gz:6});
  assert.equal(rows[1].timestamp_ms,20);
  assert.throws(()=>io.parseMotionSense(csv.replace('\n1,','\n3,')));
  assert.throws(()=>io.parse(csv));
});

test('CSV, JSON and MotionSense imports reject mixed subjects, activities or trials without exposing IDs',()=>{
  const data = 'timestamp_ms,ax,ay,az';
  const frame = {timestamp_ms:0, ax:1, ay:2, az:3};
  for (const key of ['subject_id','Participant ID','activity','Activity_Label','trial-id','sessionId','recording_id']) {
    const csv = data+','+key+'\n0,1,2,3,privateA\n20,2,3,4,privateB';
    assert.throws(()=>io.parse(csv),error=>/one participant/.test(error.message) && !error.message.includes('private'));
    const row = {...frame,[key]:'privateA'};
    for (const next of [frame, {...frame,[key]:'privateB'}]) {
      assert.throws(()=>io.parse(JSON.stringify([row,next])),/one participant/);
    }
    assert.deepEqual(io.parse(JSON.stringify([row,row])), [frame,frame]);
  }
  const sensor=',userAcceleration.x,userAcceleration.y,userAcceleration.z,rotationRate.x,rotationRate.y,rotationRate.z,subject_id\n';
  assert.throws(()=>io.parseMotionSense(sensor+'0,1,2,3,4,5,6,A\n1,1,2,3,4,5,6,B'),/one participant/);
});

test('JSON preserves escaped punctuation and nested metadata, rejects repeated keys and invalid separators',()=>{
  const frame={timestamp_ms:0,ax:1,ay:2,az:3};
  const extras={note:'closing }], "quote" and \\:', nested:{ay:7,values:['[{]','a:b']}};
  const encoded=JSON.stringify([{...frame,...extras},{...extras,ay:2,ax:1,az:3,timestamp_ms:0}],null,2);
  assert.deepEqual(io.parse(encoded),[frame,frame]);
  const s=JSON.stringify(frame);
  for (const key of ['ax','a\\u0078',' AX ']) {
    assert.throws(()=>io.parse('['+s.slice(0,-1)+',"'+key+'":8}]'),/Duplicate/);
  }
  for (const bad of ['['+s+',]', '['+s+s+']','['+s.slice(0,-1)+']','['+s+' ] trailing ]','['+s+',null]']) {
    assert.throws(()=>io.parse(bad),/Invalid JSON/);
  }
  assert.throws(()=>io.parse(JSON.stringify([frame,{...frame,gx:0,gy:0,gz:0}])),/Gyroscope/);
});

test('check import bounds before decoding any sensor rows',()=>{
  const prefix='timestamp_ms,ax,ay,az\n';
  const long='x'.repeat(16385);
  for(const parse of [io.parse,io.parseMotionSense]) {
    assert.throws(()=>parse(prefix+'x\n'.repeat(250001)),/250,000/);
    assert.throws(()=>parse(prefix+long),/16,384/);
    assert.throws(()=>parse('a,'.repeat(128)+'b\n1'),/128 columns/);
  }
  assert.throws(()=>io.parse('['+'{},'.repeat(250000)+'{}]'),/250,000/);
  assert.throws(()=>io.parse('[{"note":"'+long+'"}]'),/16,384/);
  assert.throws(()=>io.parse('[{'+'"x":1,'.repeat(128)+'"z":0}]'),/128 columns/);
  for(const row of ['1,2,3','1,2,3,4,5']) assert.throws(()=>io.parse(prefix+row),/field count/);
});

test('marked CSV exports retain synthetic and nominal timing provenance without polluting sensor columns',()=>{
  const data=io.demo(false);
  assert.ok(data.some(r=>r.gz!==0));
  for (const source of ['synthetic','motionsense']) {
    const csv=io.csv(data,source);
    const rows=io.parse(csv);
    assert.equal(rows.source,source);
    assert.equal(io.csv(rows),csv);
    assert.deepEqual(rows,data);
    assert.equal(Object.keys(rows).includes('source'),false);
    assert.throws(()=>io.parse(csv.replace(','+source+'\r\n',',file\r\n')),/one participant/);
    assert.throws(()=>io.parse(csv.replace('\r\n20,','\r\n25,')),/50 Hz/);
  }
  const header='timestamp_ms,ax,ay,az,kinetrace_source\n0,1,2,3,';
  for(const source of ['file','phone']) {
    assert.equal(io.parse(header+source).source,undefined);
    assert.doesNotMatch(io.csv(data,source),/kinetrace_source/);
  }
  assert.throws(()=>io.parse(header+'unknown'),/Unrecognized/);
});

test('both JSON report trials keep summary spectra, exclude per-window spectra, raw traces and private fields',()=>{
  const row={source:'file',activity:'wlk',unit:'g',gyroUnit:'rad/s',name:'private.csv',result:{
    count:300,jitterPct:0,maxGapMs:20,trace:[{x:1}],windowSpectra:[[{hz:5,power:3}]],private:'private',
    spectrum:[{hz:1,power:2}],quality:{flatAxes:[]},windows:[{start:0,end:3.98}]}};
  const json=io.exportJSON(row,{...row,source:'motionsense'},'median');
  assert.doesNotMatch(json,/private|windowSpectra|"trace"/);
  const {active,reference}=JSON.parse(json);
  assert.deepEqual(active.spectrum,row.result.spectrum);
  assert.equal(active.maxGapMs,20);
  assert.equal(reference.maxGapMs,null);
  assert.equal(reference.jitterPct,null);
  assert.equal(reference.windows.length,1);
  assert.deepEqual(reference.quality,row.result.quality);
});
