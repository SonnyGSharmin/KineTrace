/* Transport between a recording and the numeric engine. No persistent storage. */
const MotionFiles = (() => {
  'use strict';
  const acc = ['ax', 'ay', 'az'];
  const gyro = ['gx', 'gy', 'gz'];
  const maxRows = 250000;
  const fields = ['timestamp_ms', ...acc];
  const activities = {sit:'Sitting', std:'Standing', wlk:'Walking', jog:'Jogging',
    ups:'Stair ascent', dws:'Stair descent', other:'Unlabeled'};
  const number = (raw, key, index) => {
    if (typeof raw === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) {
      raw = Number(raw);
    }
    if (!Number.isFinite(raw)) throw new Error('Check ' + key + ' in data row ' + (index + 1) + '. A number is required.');
    return raw;
  };

  // One physical line per row. Quoted headers, escaped quotes and commas are OK.
  function splitLine(line) {
    const out = [];
    let field = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') { field += '"'; i++; }
        else if (quoted) {
          if (line[i+1] !== ',' && i + 1 < line.length) throw Error('Unexpected text after closing quote.');
          quoted = false;
        } else if (!field.length) quoted = true;
        else throw Error('Unexpected quote in a CSV field.');
      } else if (!quoted && c === ',') {
        out.push(field.trim());
        field = '';
      } else field += c;
    }
    if (quoted) throw Error('Use one complete CSV record per line.');
    out.push(field.trim());
    return out;
  }

  function columns(keys) {
    const names = keys.map(k => k.trim().toLowerCase());
    if (new Set(names).size !== names.length) throw Error('Duplicate column names. Use one column per channel.');
    const missing = fields.filter(k => !names.includes(k));
    if (missing.length) throw Error('Missing ' + missing.join(', ') + '. Use timestamp_ms,ax,ay,az and optional gx,gy,gz.');
    const include = gyro.some(k => names.includes(k));
    if (include && !gyro.every(k => names.includes(k))) throw Error('Provide all three gyroscope axes or remove them.');
    return (include ? fields.concat(gyro) : fields).map(k => [k, names.indexOf(k)]);
  }

  function parse(text) {
    const input = text.replace(/^\uFEFF/, '').trim();
    const json = input.startsWith('[') || input.startsWith('{');
    let records, map, width;
    if (json) {
      try { records = JSON.parse(input); }
      catch { throw Error('Invalid JSON. Supply an array of frame objects.'); }
      if (!Array.isArray(records)) throw Error('Expected a JSON array of frames.');
    } else {
      records = input.split(/\r\n|\r|\n/).filter(line => line.trim());
      if (records.length) {
        const header = splitLine(records.shift());
        width = header.length;
        map = columns(header);
      }
    }
    if (!records.length || records.length > maxRows) throw Error('Choose a recording with 1 to 250,000 rows.');
    let channels;
    return records.map((record,i) => {
      let values;
      if (json) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw Error('Expected an object in data row ' + (i+1) + '.');
        map = columns(Object.keys(record));
        values = Object.values(record);
      } else {
        values = splitLine(record);
        if (values.length !== width) throw Error('Wrong field count in data row ' + (i+1) + '.');
      }
      if (i && map.length !== channels) throw Error('Gyroscope channels must be consistent across the file.');
      channels = map.length;
      const row = {};
      for (const [key, idx] of map) row[key] = number(values[idx],key,i);
      return row;
    });
  }

  // MotionSense's leading index is a sample counter, not a time column.
  // Only use it under the explicit 50 Hz import option and retain provenance.
  function parseMotionSense(text) {
    const lines=text.trim().split(/\r\n|\r|\n/);
    if (lines.length<2 || lines.length>maxRows+1) throw Error('Expected a MotionSense trial of up to 250,000 samples.');
    const header=splitLine(lines.shift());
    const names=['userAcceleration.x','userAcceleration.y','userAcceleration.z',
                 'rotationRate.x','rotationRate.y','rotationRate.z'];
    const indices=names.map(key=>header.indexOf(key));
    if (indices.some(i=>i<1) || new Set(header).size!==header.length ||
        !['','Unnamed: 0','index'].includes(header[0])) {
      throw Error('Choose a MotionSense A_DeviceMotion_data CSV with index, userAcceleration and rotationRate channels.');
    }
    return lines.map((line,i)=>{
      const row=splitLine(line);
      if (row.length!==header.length || number(row[0],'index',i)!==i) {
        throw Error('Expected consecutive MotionSense sample indices starting at 0. Check row '+(i+1)+'.');
      }
      const [ax,ay,az,gx,gy,gz]=indices.map((j,k)=>number(row[j],names[k],i));
      return {timestamp_ms:20*i,ax,ay,az,gx,gy,gz};
    });
  }

  // Two controlled, repeatable 50 Hz trials with identical low-frequency motion.
  function demo(burst = true) {
    return Array.from({length:1000}, (_,i) => {
      const t = i/50, u = t * 2 * Math.PI;
      const env = 0.85 + 0.14*Math.sin(0.2*u) + 0.09*Math.cos(0.47*u);
      const high = burst && t >= 8 && t < 16 ? Math.sin(Math.PI*(t-8)/8)**2 : 0;
      return {timestamp_ms:i*20,
        ax:env*(0.13*Math.sin(2*u) + 0.04*Math.cos(u)) + 0.19*high*Math.sin(5*u),
        ay:env*0.06*Math.cos(2*u+1) + 0.06*high*Math.cos(5*u),
        az:1 + 0.08*env*Math.sin(2*u-1) + 0.035*Math.sin(4*u+0.6) + 0.09*high*Math.sin(5*u),
        gx:0.13*Math.sin(u), gy:0.09*Math.cos(2*u), gz:high ? 0.09*high*Math.sin(5*u) : 0};
    });
  }
  function csv(rows) {
    const keys = rows[0].gx == null ? fields : fields.concat(gyro);
    return [keys.join(','), ...rows.map(row => keys.map(k=>row[k]).join(','))].join('\r\n');
  }
  function report(trial) {
    const {source, activity, unit, gyroUnit, result} = trial;
    const {trace, ...stats} = result;
    if (source==='motionsense') {
      stats.jitterPct=null;
      stats.maxGapMs=null;
    }
    return {source, activity, timing:source==='motionsense'?'Nominal 50 Hz, derived from sample index':'timestamp_ms',
      inputAccelerationUnit:unit, gyroscopeUnit:result.gyroRms == null ? null : gyroUnit, ...stats};
  }
  function exportJSON(a,b,filter) {
    return JSON.stringify({
      schema:'kinetrace-signal-lab/1', filter,
      units:{rms:'m/s²', jerk:'m/s³', power:'(m/s²)²/Hz', peakHz:'Hz', duration:'s',
        start:'s', end:'s', bandPct:'% of 0.5–8 Hz power in 3–8 Hz'},
      active:report(a), reference:b ? report(b) : null
    },null,2);
  }
  function exportWindows(trial,filter) {
    return ['source,activity,filter,window,start_s,end_s,rms_m_s2,jerk_rms_m_s3,peak_hz,band_share_pct',
      ...trial.result.windows.map((w,i)=>[trial.source,trial.activity,filter,i+1,w.start,w.end,w.rms,w.jerk,w.peakHz,w.bandPct].join(','))].join('\r\n');
  }
  return {parse, parseMotionSense, demo, csv, exportJSON, exportWindows, activities};
})();
if (typeof module !== 'undefined') module.exports = MotionFiles;
