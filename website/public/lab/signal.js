// Dependency-free analysis for browser use and reproducible Node runs.
const MotionSignal = (() => {
  'use strict';

  const G = 9.80665;
  const WINDOW_SECONDS = 4;
  const MAX_ROWS = 250000;
  const ACC = ['ax', 'ay', 'az'];
  const GYRO = ['gx', 'gy', 'gz'];
  const REPEAT_WARN_MS = 500;
  const REPEAT_WARN_PCT = 10;

  function validate(rows) {
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_ROWS) {
      throw new Error('Supply a single recording of at least 4 seconds and at most 250,000 rows.');
    }
    const count = rows.length;
    const hasGyro = GYRO.some(key => rows[0]?.[key] !== undefined);
    const keys = hasGyro ? ACC.concat(GYRO) : ACC;
    const gaps = new Float64Array(count - 1);
    for (let i = 0; i < count; i++) {
      const row = rows[i];
      if (!Number.isFinite(row?.timestamp_ms)) throw new Error(`Missing or invalid timestamp_ms at sample ${i + 1}.`);
      if (!hasGyro && GYRO.some(key => row[key] !== undefined)) {
        throw new Error('Supply gx, gy and gz for every sample or omit all three columns.');
      }
      for (const key of keys) {
        // A generous numeric guard also prevents overflow on corrupt imports.
        if (!Number.isFinite(row[key]) || Math.abs(row[key]) > 1e6) {
          throw new Error(`Missing, invalid or out-of-range ${key} at sample ${i + 1}.`);
        }
      }
      if (i) {
        const gap = row.timestamp_ms - rows[i - 1].timestamp_ms;
        if (gap <= 0) throw new Error(`Timestamps must strictly increase. Check sample ${i + 1}.`);
        gaps[i - 1] = gap;
      }
    }

    const duration = (rows[count - 1].timestamp_ms - rows[0].timestamp_ms) / 1000;
    const hz = (count - 1) * 1000 / (rows[count - 1].timestamp_ms - rows[0].timestamp_ms);
    if (hz < 20 || hz > 500) throw new Error('Expected 20–500 Hz. Check that timestamps are in milliseconds.');
    if (count < Math.round(WINDOW_SECONDS * hz)) throw new Error('At least 4 seconds of samples are required.');

    gaps.sort();
    const middle = Math.floor(gaps.length / 2);
    const median = (gaps[middle] + gaps[gaps.length - 1 - middle]) / 2;
    const maxGapMs = gaps[gaps.length - 1];
    if (maxGapMs > 3 * median) throw new Error('Gap exceeds three typical intervals. Split the recording or record again.');

    const dt = 1000 / hz;
    const variation = 100 * Math.sqrt(gaps.reduce((sum, gap) => sum + (gap / dt - 1) ** 2, 0) / gaps.length);
    const jitterPct = variation < 1e-8 ? 0 : variation; // Remove floating-point residue.
    if (jitterPct > 25) throw new Error('Timing jitter exceeds 25%. Use a more evenly sampled recording.');
    const warnings = [];
    if (maxGapMs > 1.5 * median) warnings.push('Long sample intervals detected. Interpolation can smooth short events.');
    if (jitterPct > 1) warnings.push('Uneven sampling. Acceleration was interpolated onto a uniform time grid.');
    return { count, duration, hz, jitterPct, maxGapMs, warnings, hasGyro };
  }

  // Inspect original numeric values, before interpolation or filtering can hide or
  // create repeats. These are data review prompts. A pause, coarse rounding and a
  // frozen sensor can produce the same pattern, so no samples are discarded.
  function inspectInput(rows, hasGyro, nominal, warnings) {
    const keys = hasGyro ? ACC.concat(GYRO) : ACC;
    const flatAxes = keys.filter(key => rows.every(row => row[key] === rows[0][key]));
    let repeatedIntervals = 0, longestRepeatMs = 0, first = 0;
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i], prev = rows[i - 1];
      if (row.ax === prev.ax && row.ay === prev.ay && row.az === prev.az) {
        repeatedIntervals++;
        longestRepeatMs = Math.max(longestRepeatMs, row.timestamp_ms - rows[first].timestamp_ms);
      } else first = i;
    }
    const repeatPct = 100 * repeatedIntervals / (rows.length - 1);
    if (flatAxes.length) {
      warnings.push(`Constant for the entire recording: ${flatAxes.join(', ')}. Check the exported channels.`);
    }
    if (longestRepeatMs >= REPEAT_WARN_MS || repeatPct >= REPEAT_WARN_PCT) {
      const clock = nominal ? 'nominal ' : '';
      warnings.push(`Repeated acceleration XYZ values across ${repeatPct.toFixed(1)}% of intervals. Longest run: ${clock}${Math.round(longestRepeatMs)} ms. Check for pauses or sensor freezes.`);
    }
    return { flatAxes, repeatedIntervals, repeatPct, longestRepeatMs, nominal };
  }

  // Preserve both endpoints and sample count. Never time-compress a decimated recording.
  function uniformAxes(rows, duration, scale) {
    const last = rows.length - 1;
    const axes = ACC.map(() => new Float64Array(rows.length));
    const origin = rows[0].timestamp_ms;
    let right = 1;
    for (let i = 0; i <= last; i++) {
      const time = duration * 1000 * i / last;
      while (right < last && rows[right].timestamp_ms - origin < time) right++;
      const a = rows[right - 1], b = rows[right];
      const fraction = i === last ? 1 : (time - (a.timestamp_ms - origin)) / (b.timestamp_ms - a.timestamp_ms);
      for (let j = 0; j < 3; j++) {
        const key = ACC[j];
        axes[j][i] = scale * ((1 - fraction) * a[key] + fraction * b[key]);
      }
    }
    return axes;
  }

  function median3(x) {
    const out = x.slice();
    for (let i = 1; i < x.length - 1; i++) {
      const v = x[i - 1], w = x[i + 1];
      out[i] = Math.max(Math.min(v, w), Math.min(x[i], Math.max(v, w)));
    }
    return out;
  }

  // Second-order Butterworth with 8 Hz cutoff per pass. Forward and reverse
  // passes yield zero phase in the interior and a combined −6 dB at 8 Hz.
  function lowpass(x, hz) {
    const k = Math.tan(Math.PI * 8 / hz);
    const norm = 1 / (1 + Math.SQRT2 * k + k * k);
    const b0 = k * k * norm;
    const a1 = 2 * (k * k - 1) * norm;
    const a2 = (1 - Math.SQRT2 * k + k * k) * norm;

    // Odd reflection reduces startup transients at the ends of short captures.
    const pad = Math.ceil(hz / 4);
    const y = new Float64Array(x.length + 2 * pad);
    y.set(x, pad);
    for (let i = 1; i <= pad; i++) {
      y[pad - i] = 2 * x[0] - x[i];
      y[pad + x.length - 1 + i] = 2 * x[x.length - 1] - x[x.length - 1 - i];
    }
    for (const step of [1, -1]) {
      const start = step > 0 ? 0 : y.length - 1;
      let u1 = y[start], u2 = u1, v1 = u1, v2 = u1;
      for (let i = start; i >= 0 && i < y.length; i += step) {
        const u = y[i];
        y[i] = b0 * (u + 2 * u1 + u2) - a1 * v1 - a2 * v2;
        u2 = u1;
        u1 = u;
        v2 = v1;
        v1 = y[i];
      }
    }
    return y.slice(pad, y.length - pad);
  }

  // Dynamic RMS subtracts the per-axis mean. Jerk is RMS of the vector
  // first difference divided by elapsed time, including all interior intervals.
  function motion(axes, start, size, hz) {
    const end = start + size;
    let squares = 0, differences = 0;
    const means = axes.map(axis => {
      let total = 0;
      for (let i = start; i < end; i++) total += axis[i] - axis[start];
      const mean = axis[start] + total / size;
      for (let i = start; i < end; i++) {
        squares += (axis[i] - mean) ** 2;
        if (i > start) differences += (axis[i] - axis[i - 1]) ** 2;
      }
      return mean;
    });
    return { means, rms: Math.sqrt(squares / size), jerk: hz * Math.sqrt(differences / (size - 1)) };
  }

  // Evaluate the DFT directly on a common 0.25 Hz grid from 0 to 10 Hz.
  // Precompute Hann-weighted sines and cosines once per recording. Normalizing
  // by fs × sum(hann²) gives one-sided PSD in (m/s²)²/Hz.
  function kernels(size, hz) {
    const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    const scale = 1 / (hz * hann.reduce((sum, v) => sum + v * v, 0));
    return Array.from({ length: 41 }, (_, bin) => {
      const freq = bin / WINDOW_SECONDS;
      const omega = 2 * Math.PI * freq / hz;
      const cos = hann.map((v, i) => v * Math.cos(omega * i));
      const sin = hann.map((v, i) => v * Math.sin(omega * i));
      const factor = freq === 0 || freq === hz / 2 ? scale : 2 * scale;
      return { freq, cos, sin, factor };
    });
  }

  function periodogram(axes, offset, means, basis) {
    return basis.map(({ cos, sin, factor }) => {
      let power = 0;
      for (let j = 0; j < 3; j++) {
        let re = 0, im = 0;
        const axis = axes[j];
        for (let i = 0; i < cos.length; i++) {
          const v = axis[offset + i] - means[j];
          re += v * cos[i];
          im -= v * sin[i];
        }
        power += re * re + im * im;
      }
      return power * factor;
    });
  }

  function summarize(spectrum) {
    let total = 0, upper = 0, max = 0, peakHz = null;
    for (const { hz, power } of spectrum) {
      if (hz < 0.5 || hz > 8) continue;
      total += power;
      if (hz >= 3) upper += power;
      if (power > max) {
        peakHz = hz;
        max = power;
      }
    }
    // Never assign a peak or a percentage to numerical residue from a flat signal.
    if (total < 1e-20) return { peakHz: null, bandPct: null };
    return { peakHz, bandPct: 100 * (upper / total) };
  }

  function analyze(rows, { unit = 'g', filter = 'raw', nominal = false } = {}) {
    if (unit !== 'g' && unit !== 'm/s²') throw new Error('Acceleration unit must be g or m/s².');
    if (!['raw', 'median', 'lowpass'].includes(filter)) throw new Error('Unknown acceleration filter.');
    const { hasGyro, ...timing } = validate(rows);
    const { hz, count, duration } = timing;
    // A sample counter gives a nominal clock only. The assumed interval
    // cannot reveal how the original device actually scheduled samples.
    if (nominal) {
      timing.jitterPct = null;
      timing.maxGapMs = null;
    }
    const quality = inspectInput(rows, hasGyro, nominal, timing.warnings);
    const axes = uniformAxes(rows, duration, unit === 'g' ? G : 1).map(axis => {
      if (filter === 'lowpass') return lowpass(axis, hz);
      if (filter === 'median') return median3(axis);
      return axis;
    });
    const trace = Array.from({ length: count }, (_, i) => {
      const x = axes[0][i], y = axes[1][i], z = axes[2][i];
      return { t: i === count - 1 ? duration : i / hz, x, y, z, mag: Math.hypot(x, y, z) };
    });
    const { rms, jerk } = motion(axes, 0, count, hz);
    // Native gyroscope units. No assumption about radians vs degrees.
    const gyroRms = hasGyro
      ? Math.sqrt(rows.reduce((sum, r) => sum + r.gx ** 2 + r.gy ** 2 + r.gz ** 2, 0) / count)
      : null;

    const size = Math.round(WINDOW_SECONDS * hz);
    const hop = Math.round(size / 2);
    const basis = kernels(size, hz);
    const spectrum = basis.map(({ freq }) => ({ hz: freq, power: 0 }));
    const windows = [];
    const windowSpectra = [];
    // Welch average, nominal 50% overlap. End-align the final window so
    // even a partial last hop contributes. End times refer to the last sample.
    const last = count - size;
    let weightSum = 0, previous = 0;
    for (let i = 0; ; i = Math.min(last, i + hop)) {
      // A short last hop should not double-weight almost the same segment.
      const weight = i === 0 ? 1 : (i - previous) / hop;
      previous = i;
      weightSum += weight;
      const metrics = motion(axes, i, size, hz);
      const values = periodogram(axes, i, metrics.means, basis);
      const bins = values.map((power, k) => ({ hz: spectrum[k].hz, power }));
      windowSpectra.push(bins);
      bins.forEach(({ power }, k) => { spectrum[k].power += weight * power; });
      windows.push({
        start: i / hz, end: trace[i + size - 1].t,
        rms: metrics.rms, jerk: metrics.jerk, ...summarize(bins)
      });
      if (i === last) break;
    }
    for (const bin of spectrum) bin.power /= weightSum;
    const summary = summarize(spectrum);
    if (summary.peakHz === null) timing.warnings.push('No measurable 0.5–8 Hz power. Peak and band share are undefined.');
    return { ...timing, quality, rms, jerk, gyroRms, ...summary, spectrum, trace, windows, windowSpectra };
  }

  return { analyze };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MotionSignal;
