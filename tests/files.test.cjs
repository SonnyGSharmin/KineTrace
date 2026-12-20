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
