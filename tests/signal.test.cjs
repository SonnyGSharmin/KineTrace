'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

// Load the classic browser script as-is, independent of package.json module type.
const script = readFileSync(require.resolve('../website/public/lab/signal.js'), 'utf8');
const { analyze } = vm.runInNewContext(script + '\nMotionSignal;');
const si = { unit: 'm/s²' };
const wave = (hz, t) => Math.sin(2 * Math.PI * hz * t);

function capture(n = 600, rate = 50, value = t => wave(2, t)) {
  return Array.from({ length: n }, (_, i) => ({
    timestamp_ms: i * 1000 / rate, ax: value(i / rate), ay: 0, az: 9.80665
  }));
}

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${expected} ± ${tolerance}, found ${actual}`);
}

test('two-axis mixed tones preserve frequency and integrated power across rates', () => {
  for (const rate of [20, 50, 60, 100, 500]) {
    const rows = capture(8 * rate, rate);
    rows.forEach((row, i) => { row.ay = 2 * wave(5, i / rate); });
    const result = analyze(rows, si);
    close(result.hz, rate);
    close(result.peakHz, 5);
    close(result.rms, Math.sqrt(2.5));
    close(result.bandPct, 80);
    close(result.spectrum.reduce((sum, p) => sum + p.power * 0.25, 0), 2.5);
    assert.equal(result.gyroRms, null);
    assert.deepEqual(Array.from(result.quality.flatAxes), ['az']);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /Constant.*az/);
  }
});

test('signed-axis spectra avoid doubling the frequency of a zero-centered tone', () => {
  const rows = capture(200);
  rows.forEach(row => { row.az = 0; });
  const result = analyze(rows, si);
  assert.equal(result.peakHz, 2);
  close(result.bandPct, 0);
  close(result.spectrum.find(bin => bin.hz === 2).power, 4 / 3);
  assert.equal(result.windows.length, 1);
});

test('unit conversion, raw gyro RMS and time-normalized vector jerk', () => {
  const rows = capture(500, 100, t => 3 * t);
  const data = rows.map(r => ({ ...r, ay: 4 * r.timestamp_ms / 1000, gx: 3, gy: 4, gz: 0 }));
  const metric = analyze(data, si);
  const gravity = analyze(data.map(r => ({ ...r, ax: r.ax / 9.80665, ay: r.ay / 9.80665, az: 1 })), { unit: 'g' });
  close(metric.jerk, 5);
  close(gravity.jerk, 5);
  close(metric.rms, gravity.rms);
  close(gravity.trace[0].mag, 9.80665);
  close(gravity.gyroRms, 5);
});

test('minute-long recordings include late movement and irregular tail lengths', () => {
  for (const n of [3000, 3041]) {
    const rows = capture(n, 50, t => t < 30 ? 0 : wave(5, t));
    const result = analyze(rows, si);
    assert.equal(result.trace.length, n);
    assert.equal(result.count, n);
    assert.equal(result.windows.length, n === 3000 ? 29 : 30);
    close(result.duration, (n - 1) / 50);
    close(result.windows.at(-1).end, result.duration);
    assert.equal(result.windows[0].peakHz, null);
    assert.equal(result.windows.at(-1).peakHz, 5);
    assert.equal(result.peakHz, 5);
    close(result.trace.at(-1).x, rows.at(-1).ax);
    if (n === 3000) close(result.rms, 0.5);
  }
});

test('constant signals have no defined spectral peak or proportion', () => {
  for (const filter of ['raw', 'median', 'lowpass']) {
    const result = analyze(capture(400, 50, () => 0.7), { ...si, filter });
    close(result.rms, 0);
    close(result.jerk, 0);
    assert.equal(result.peakHz, null);
    assert.equal(result.bandPct, null);
    assert.ok(result.warnings.length);
  }
});

test('real median filter removes an isolated impulse and low-pass attenuates high frequencies', () => {
  const rows = capture(300, 50, () => 0);
  rows[120].ax = 10;
  close(analyze(rows, si).trace[120].x, 10);
  close(analyze(rows, { ...si, filter: 'median' }).jerk, 0);
  const filtered = freq => analyze(capture(600, 50, t => wave(freq, t)), { ...si, filter: 'lowpass' });
  assert.ok(filtered(15).rms < 0.08);
  assert.ok(filtered(2).rms > 0.70);
  // Two passes, half amplitude at cutoff, excluding reflection transients.
  close(filtered(8).trace[213].x, wave(8, 213 / 50) / 2, 1e-7);
});

test('moderate timing jitter is reported and linearly interpolated in relative time', () => {
  const rows = capture(401).map((r, i) => {
    const ms = r.timestamp_ms + (i % 2);
    return { ...r, ax: ms / 1000, timestamp_ms: ms + 1700000000000 };
  });
  const result = analyze(rows, si);
  close(result.jitterPct, 5);
  close(result.hz, 50);
  close(result.maxGapMs, 21);
  close(result.trace[1].t, 0.02);
  close(result.trace[1].x, 0.02);
  close(result.jerk, 1);
  assert.ok(result.warnings.some(w => w.includes('interpolated')));
});

test('bad data is rejected before interpolation', () => {
  assert.throws(() => analyze(capture(100)), /4 seconds/);
  assert.throws(() => analyze(capture(200, 10)), /20–500/);
  assert.throws(() => analyze(capture(), { unit: 'guess' }), /unit/);
  assert.throws(() => analyze(capture(), { filter: 'guess' }), /filter/);
  for (const [entry, message] of [
    [{ ax: NaN }, /ax/], [{ ay: null }, /ay/], [{ az: Infinity }, /az/],
    [{ gx: 1 }, /gx, gy/], [{ timestamp_ms: 180 }, /increase/],
    [{ timestamp_ms: 40 }, /increase/], [{ timestamp_ms: undefined }, /timestamp/]
  ]) {
    const bad = capture();
    Object.assign(bad[10], entry);
    assert.throws(() => analyze(bad), message);
  }
  const missing = capture();
  missing.splice(100, 3);
  assert.throws(() => analyze(missing), /Gap/);
  const jitter = capture();
  jitter.forEach((r, i) => { r.timestamp_ms += (i % 2) * 7; });
  assert.throws(() => analyze(jitter), /jitter/);
});

test('a fixed sensor rotation preserves raw vector metrics at a non-integer rate', () => {
  const rows = capture(600, 59.94);
  rows.forEach((r, i) => { r.ay = 0.5 * wave(5, i / 59.94); });
  const original = analyze(rows, si);
  const rotated = analyze(rows.map(r => ({
    ...r,
    ax: (r.ax + r.az) / Math.SQRT2,
    az: (r.az - r.ax) / Math.SQRT2
  })), si);
  close(original.hz, 59.94);
  assert.equal(original.peakHz, 2);
  close(original.bandPct, 20, 0.01);
  close(rotated.rms, original.rms);
  close(rotated.jerk, original.jerk);
  close(rotated.bandPct, original.bandPct);
});

test('a partial final hop does not duplicate the previous full segment', () => {
  const samples = capture(301,50,t=>wave(t<4?2:5,t));
  const before = analyze(samples.slice(0,300),si);
  const after = analyze(samples,si);
  assert.equal(after.windows.length,3);
  assert.ok(Math.abs(after.bandPct-before.bandPct)<0.3);
  assert.equal(analyze(capture(2003,500),si).hz,500);
});

test('window spectra track a changing signal and recover the weighted recording PSD', () => {
  const result = analyze(capture(441, 50, t => t < 4 ? wave(2, t) : wave(5, t)), si);
  const { windowSpectra, spectrum, windows } = result;
  assert.equal(windowSpectra.length, windows.length);
  assert.equal(windows[0].peakHz, 2);
  assert.equal(windows.at(-1).peakHz, 5);
  windowSpectra.forEach((bins, i) => {
    assert.equal(bins.length, 41);
    const peak = bins.reduce((a, b) => a.power > b.power ? a : b);
    assert.equal(peak.hz, windows[i].peakHz);
  });
  // Three normal hops/segments and a 41-sample tail instead of a 100-sample hop.
  spectrum.forEach((bin, k) => {
    const [a, b, c, tail] = windowSpectra.map(bins => bins[k].power);
    close(bin.power, (a + b + c + 0.41 * tail) / 3.41);
  });
});

function variedRows() {
  return capture(601, 50, t => t).map((r, i) => ({ ...r, ay: i / 3, az: -i / 5 }));
}

function repeat(rows, first, intervals) {
  const { ax, ay, az } = rows[first];
  for (let i = first + 1; i <= first + intervals; i++) Object.assign(rows[i], { ax, ay, az });
}

test('a 500 ms unchanged run triggers review independently of filter or gyroscope movement', () => {
  const rows = variedRows().map((r, i) => ({ ...r, gx: i, gy: 0.2, gz: i / 5 }));
  repeat(rows, 575, 24);
  const shorter = analyze(rows, si);
  assert.equal(shorter.quality.longestRepeatMs, 480);
  assert.equal(shorter.warnings.some(w => w.includes('Repeated')), false);
  repeat(rows, 575, 25);
  for (const filter of ['raw', 'median', 'lowpass']) {
    const { quality, warnings } = analyze(rows, { ...si, filter });
    assert.deepEqual(Array.from(quality.flatAxes), ['gy']);
    assert.equal(quality.repeatedIntervals, 25);
    assert.equal(quality.longestRepeatMs, 500);
    close(quality.repeatPct, 100 * 25 / 600);
    assert.ok(warnings.some(w => w.includes('Repeated')));
  }
});

test('distributed repeats trigger at 10% of intervals, with no interpolation artifacts', () => {
  const rows = variedRows();
  for (let i = 0; i < 590; i += 10) repeat(rows, i, 1);
  assert.equal(analyze(rows, si).warnings.length, 0);
  repeat(rows, 590, 1);
  const { quality, warnings } = analyze(rows, si);
  assert.equal(quality.repeatedIntervals, 60);
  assert.equal(quality.longestRepeatMs, 20);
  assert.equal(quality.repeatPct, 10);
  assert.ok(warnings.some(w => w.includes('Repeated')));
});

test('index-derived timestamps preserve frequency without claiming measured jitter or gaps', () => {
  const rows = variedRows();
  const measured = analyze(rows, si);
  const nominal = analyze(rows, { ...si, nominal: true });
  assert.equal(measured.quality.nominal, false);
  assert.equal(measured.jitterPct, 0);
  assert.equal(measured.maxGapMs, 20);
  assert.equal(nominal.quality.nominal, true);
  assert.equal(nominal.jitterPct, null);
  assert.equal(nominal.maxGapMs, null);
  assert.equal(nominal.hz, 50);
  assert.equal(nominal.windows.length, measured.windows.length);
  close(nominal.jerk, measured.jerk);
});
