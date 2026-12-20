const { test } = require("node:test");
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../website/public/lab/capture.js"), "utf8");

// Fake event clock and timers keep these tests deterministic and independent of a phone.
function setup(requestPermission) {
  const timers = new Set();
  let clock = 0;
  const page = Object.assign(new EventTarget(), { hidden: false });
  const window = Object.assign(new EventTarget(), {
    document: page,
    performance: { now: () => clock },
    isSecureContext: true,
    DeviceMotionEvent: { requestPermission },
    setTimeout(fn) { timers.add(fn); return fn; },
    setInterval(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    clearInterval(fn) { timers.delete(fn); }
  });
  const api = vm.runInNewContext(source + "\nMotionCapture", { window });
  const errors = [], completed = [], progress = [];
  const { start, cancel } = api.create({
    onError: message => errors.push(message),
    onComplete: rows => completed.push(rows),
    onProgress: state => progress.push(state)
  });
  function motion(ms, rotationRate = { beta: 90, gamma: -180, alpha: 45 }, a = { x: 1, y: 0, z: 9.8 }) {
    clock = ms;
    const e = new Event("devicemotion");
    Object.defineProperty(e, "timeStamp", { value: 142.25 + ms });
    window.dispatchEvent(Object.assign(e, { accelerationIncludingGravity: a, rotationRate }));
  }
  function tick(ms) {
    clock = ms;
    for (const timer of [...timers]) timer();
  }
  function checkStopped() {
    assert.equal(timers.size, 0);
    assert.equal(getEventListeners(window, "devicemotion").length, 0);
    assert.equal(getEventListeners(window, "pagehide").length, 0);
    assert.equal(getEventListeners(page, "visibilitychange").length, 0);
  }
  return { start, cancel, errors, completed, progress, motion, tick, checkStopped, window, page, timers };
}

test("capture uses real relative timestamps, gravity and XYZ rotation in rad/s", async () => {
  let requests = 0;
  const c = setup(async () => { requests++; return "granted"; });
  c.checkStopped();
  assert.equal(requests, 0);
  const pending = c.start(5);
  assert.equal(requests, 1);
  await c.start(5);
  await pending;
  assert.equal(requests, 1);
  c.motion(0, null, null);
  c.motion(2, null, { x: 1, y: null, z: 0 });
  for (let i = 0; i <= 250; i++) {
    const t = 100 + i * 20 + (i % 2 ? 0.25 : 0);
    c.motion(t);
    if (i === 10) c.tick(t);
  }
  assert.deepEqual(c.errors, []);
  assert.equal(c.completed.length, 1);
  const [rows] = c.completed;
  assert.equal(rows.length, 250);
  assert.deepEqual({ ...rows[0] }, {
    timestamp_ms: 0, ax: 1, ay: 0, az: 9.8, gx: Math.PI / 2, gy: -Math.PI, gz: Math.PI / 4
  });
  assert.equal(rows[1].timestamp_ms, 20.25);
  assert.deepEqual({ ...c.progress.at(-1) }, { seconds: 0.2, count: 11 });
  c.checkStopped();
});

test("one missing rotation component omits the gyro triplet for the entire trial", async () => {
  const c = setup();
  await c.start(5);
  for (let i = 0; i <= 250; i++) c.motion(i * 20, i === 100 ? { beta: 1, gamma: null, alpha: 0 } : undefined);
  assert.equal(c.completed[0].length, 250);
  assert.ok(c.completed[0].every(row => Object.keys(row).length === 4));
  c.checkStopped();
});

test("captured data round-trips through CSV and the lab without a unit or timing shift", async () => {
  const files = require("../website/public/lab/files.js");
  const signal = require("../website/public/lab/signal.js");
  const c = setup();
  await c.start(30);
  for (let i = 0; i <= 1500; i++) {
    c.motion(i * 20, null, { x: Math.sin(2 * Math.PI * 2 * i / 50), y: 0, z: 9.8 });
  }
  const reloaded = files.parse(files.csv(c.completed[0]));
  const stats = signal.analyze(reloaded, { unit: "m/s²", filter: "raw" });
  assert.equal(stats.count, 1500);
  assert.equal(stats.hz, 50);
  assert.equal(stats.peakHz, 2);
  assert.ok(Math.abs(stats.rms - Math.SQRT1_2) < 1e-8);
  assert.equal(stats.gyroRms, null);
  c.checkStopped();
});

test("a stale permission grant cannot revive an old run or cancel a new one", async () => {
  let grant;
  const c = setup(() => new Promise(resolve => { grant = resolve; }));
  const oldRun = c.start(5);
  c.cancel();
  await oldRun; // Cancellation settles even if the original prompt is still open.
  c.checkStopped();
  c.window.DeviceMotionEvent = {};
  await c.start(5);
  grant("granted");
  await Promise.resolve();
  c.motion(200);
  assert.equal(c.progress.length, 1);
  c.cancel();
  c.motion(300);
  c.tick(20000);
  assert.deepEqual(c.errors, []);
  assert.deepEqual(c.completed, []);
  c.checkStopped();
});

test("permission timeout and backgrounding during permission disregard late answers", async () => {
  for (const interrupt of [
    c => c.tick(60000),
    c => { c.page.hidden = true; c.page.dispatchEvent(new Event("visibilitychange")); }
  ]) {
    let grant;
    const c = setup(() => new Promise(resolve => { grant = resolve; }));
    const pending = c.start(10);
    interrupt(c);
    await pending;
    grant("granted");
    assert.equal(c.errors.length, 1);
    c.checkStopped();
  }
});

test("the page can become hidden before its visibility event reaches the recorder", async () => {
  let grant;
  const c = setup(() => new Promise(resolve => { grant = resolve; }));
  const pending = c.start(10);
  c.page.hidden = true;
  grant("granted");
  await pending;
  assert.equal(c.errors.length, 1);
  c.checkStopped();
});

test("queued callbacks from a cancelled trial cannot update the next recording", async () => {
  const c = setup();
  await c.start(5);
  c.motion(0);
  const [lateMotion] = getEventListeners(c.window, "devicemotion");
  const [lateTick] = c.timers;
  c.cancel();
  await c.start(5);
  lateMotion({ timeStamp: 200, accelerationIncludingGravity: { x: 1, y: 1, z: 2 } });
  lateTick();
  assert.equal(c.progress.length, 1);
  for (let i = 0; i <= 250; i++) c.motion(100 + 20 * i);
  assert.equal(c.completed.length, 1);
  assert.equal(c.completed[0].length, 250);
  assert.deepEqual(c.errors, []);
  c.checkStopped();
});

test("browser registration errors release lifecycle listeners and permit retry", async () => {
  const c = setup();
  c.window.addEventListener = function (type, cb) {
    if (type === "devicemotion") throw new Error("blocked");
    EventTarget.prototype.addEventListener.call(this, type, cb);
  };
  await c.start(5);
  assert.equal(c.errors.length, 1);
  c.checkStopped();
  delete c.window.addEventListener;
  await c.start(5);
  c.motion(100);
  assert.equal(c.progress.length, 1);
  c.cancel();
  c.checkStopped();
});

test("partial acceleration and stalls after valid samples never yield a shortened trial", async () => {
  for (const interrupt of [
    c => c.motion(20, null, null),
    c => c.motion(20, null, { x: 1, y: null, z: 9 }),
    c => c.motion(20, null, { x: 1, y: 2, z: NaN }),
    c => c.motion(4000), // Watchdog timer has not run yet.
    c => { for (let i = 1; i < 250; i++) c.motion(i * 20); c.motion(5300); }
  ]) {
    const c = setup();
    await c.start(5);
    c.motion(0);
    interrupt(c);
    assert.equal(c.errors.length, 1);
    assert.deepEqual(c.completed, []);
    c.checkStopped();
  }
});

test("permission failures and unsupported environments do not attach sensors", async () => {
  for (const permission of [() => "denied", () => { throw new Error("blocked"); }]) {
    const c = setup(permission);
    await c.start(5);
    assert.equal(c.errors.length, 1);
    c.checkStopped();
  }
  const c = setup();
  await c.start(NaN);
  c.window.isSecureContext = false;
  await c.start(5);
  c.window.isSecureContext = true;
  delete c.window.DeviceMotionEvent;
  await c.start(5);
  assert.equal(c.errors.length, 3);
  c.checkStopped();
});

test("missing sensors, stale readings, repeated timestamps and interruptions discard incomplete trials", async () => {
  for (const interrupt of [
    c => c.tick(4000),
    c => { c.motion(0); c.tick(4000); },
    c => { c.motion(20); c.motion(20); },
    c => { c.motion(0); c.motion(5000); },
    c => { c.page.hidden = true; c.page.dispatchEvent(new Event("visibilitychange")); },
    c => c.window.dispatchEvent(new Event("pagehide"))
  ]) {
    const c = setup();
    await c.start(5);
    interrupt(c);
    assert.equal(c.errors.length, 1);
    assert.deepEqual(c.completed, []);
    c.checkStopped();
  }
});

test("a positioning delay begins after permission and excludes all handling samples", async () => {
  let grant;
  const c = setup(() => new Promise(resolve => { grant=resolve; }));
  const pending = c.start(5, 5);
  c.motion(2000);
  grant("granted");
  await pending;
  assert.equal(c.progress.at(-1).remaining, 5);
  c.tick(6000);
  assert.equal(c.progress.at(-1).remaining, 1);
  c.motion(6900, null, {x:999,y:0,z:0});
  c.tick(7000);
  for (let i=0;i<=250;i++) c.motion(7010+i*20);
  assert.equal(c.completed[0].length, 250);
  assert.equal(c.completed[0][0].ax, 1);
  assert.equal(c.completed[0][0].timestamp_ms, 0);
  c.checkStopped();
});

test("cancel and backgrounding during positioning prevent late recording",async()=>{
  for(const stop of [c=>c.cancel(), c=>{c.page.hidden=true;c.page.dispatchEvent(new Event("visibilitychange"));}]) {
    const c=setup();
    await c.start(5,10);
    const [queued]=c.timers;
    stop(c);
    queued();
    c.motion(10100);
    assert.equal(c.completed.length,0);
    c.checkStopped();
  }
});
