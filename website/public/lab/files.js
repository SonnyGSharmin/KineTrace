/* Transport between a recording and the numeric engine. No persistent storage. */
const MotionFiles = (() => {
  'use strict';
  const acc = ['ax', 'ay', 'az'];
  const gyro = ['gx', 'gy', 'gz'];
  const maxRows = 250000;
  const maxFields = 128;
  const maxRecord = 16384;
  const rowError = 'Choose a recording with 1 to 250,000 rows.';
  const fieldError = 'Use at most 128 columns per record.';
  const sizeError = 'Each data record must fit in 16,384 characters.';
  const invalidJSON = 'Invalid JSON. Supply an array of frame objects.';
  const fields = ['timestamp_ms', ...acc];
  const activities = {sit:'Sitting', std:'Standing', wlk:'Walking', jog:'Jogging',
    ups:'Stair ascent', dws:'Stair descent', other:'Unlabeled'};
  const number = (raw, key, index) => {
    if (typeof raw === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) {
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
        if (out.length >= maxFields - 1) throw Error(fieldError);
        out.push(field.trim());
        field = '';
      } else field += c;
    }
    if (quoted) throw Error('Use one complete CSV record per line.');
    out.push(field.trim());
    return out;
  }

  // Bound the record count and length before allocating any sensor frames.
  // A simple split on a newline-heavy file can allocate millions of strings.
  function csvLines(input) {
    const lines = [];
    for (const match of input.matchAll(/[^\r\n]+/g)) {
      if (match[0].length > maxRecord) throw Error(sizeError);
      if (!match[0].trim()) continue;
      if (lines.length > maxRows) throw Error(rowError);
      lines.push(match[0]);
    }
    if (lines.length < 2) throw Error(rowError);
    return lines;
  }

  // Locate top-level frame boundaries without expanding the whole JSON tree.
  // JSON.parse handles syntax and escapes per frame. A count of top-level
  // member separators detects keys it would otherwise silently overwrite.
  function jsonFrames(input) {
    const spans = [];
    if (input[0] !== '[' || !input.endsWith(']')) throw Error(invalidJSON);
    let pos = 1;
    const skip = () => { while (/[ \r\n\t]/.test(input[pos])) pos++; };
    skip();
    while (pos < input.length - 1) {
      if (spans.length >= 3 * maxRows) throw Error(rowError);
      if (input[pos] !== '{') throw Error(invalidJSON);
      const start = pos;
      let depth = 0, quoted = false, keys = 0;
      do {
        if (pos >= input.length - 1) throw Error(invalidJSON);
        const ch = input[pos++];
        if (quoted && ch === '\\') pos++;
        else if (ch === '"') quoted = !quoted;
        else if (!quoted) {
          if (ch === '{' || ch === '[') depth++;
          if (ch === '}' || ch === ']') depth--;
          if (ch === ':' && depth === 1 && ++keys > maxFields) throw Error(fieldError);
        }
        if (pos - start > maxRecord) throw Error(sizeError);
      } while (depth > 0);
      spans.push(start, pos, keys);
      skip();
      if (pos === input.length - 1) break;
      if (input[pos++] !== ',') throw Error(invalidJSON);
      skip();
      if (pos >= input.length - 1) throw Error(invalidJSON);
    }
    if (!spans.length) throw Error(rowError);
    return {
      count: spans.length / 3,
      at(i) {
        const offset = 3 * i;
        let frame;
        try { frame = JSON.parse(input.slice(spans[offset], spans[offset+1])); }
        catch { throw Error(invalidJSON); }
        if (Object.keys(frame).length !== spans[offset+2]) {
          throw Error('Duplicate JSON key in data row ' + (i+1) + '.');
        }
        return frame;
      }
    };
  }

  // Check identity and trial labels only within an import. Never propagate
  // participant data to rows, errors or exports. A bare "id" can be a sample ID.
  const metadata = new Set([
    'subject', 'subjectid', 'participant', 'participantid', 'personid', 'user', 'userid',
    'activity', 'activitylabel', 'activitycode', 'activityid', 'task', 'taskid',
    'session', 'sessionid', 'trial', 'trialid', 'recording', 'recordingid', 'kinetracesource'
  ]);
  function contextColumns(keys) {
    const fields = new Map();
    keys.forEach((name, index) => {
      const key = name.toLowerCase().replace(/[\s_.-]+/g, '');
      if (!metadata.has(key)) return;
      if (fields.has(key)) throw Error('Duplicate trial metadata column.');
      fields.set(key, index);
    });
    return fields;
  }

  function checkTrial(first, context, values, i) {
    const mixed = 'Use one participant, activity and recording per file. Check data row ' + (i+1) + '.';
    if (i && context.size !== first.size) throw Error(mixed);
    for (const [key, index] of context) {
      const raw = values[index];
      if (typeof raw !== 'string' && !Number.isFinite(raw)) throw Error(mixed);
      const value = String(raw).trim();
      if (i && first.get(key) !== value) throw Error(mixed);
      if (!i) first.set(key, value);
    }
  }

  function columns(keys) {
    const names = keys.map(k => k.trim().toLowerCase());
    if (new Set(names).size !== names.length) throw Error('Duplicate column names. Use one column per channel.');
    const missing = fields.filter(k => !names.includes(k));
    if (missing.length) throw Error('Missing ' + missing.join(', ') + '. Use timestamp_ms,ax,ay,az and optional gx,gy,gz.');
    const include = gyro.some(k => names.includes(k));
    if (include && !gyro.every(k => names.includes(k))) throw Error('Provide all three gyroscope axes or remove them.');
    const channels = (include ? fields.concat(gyro) : fields).map(k => [k, names.indexOf(k)]);
    return {channels, width: names.length, context: contextColumns(names)};
  }

  function parse(text) {
    const input = text.trim();
    const json = input.startsWith('[') || input.startsWith('{');
    const records = json ? jsonFrames(input) : csvLines(input);
    const count = json ? records.count : records.length - 1;
    const first = new Map();
    const rows = [];
    let schema = json ? null : columns(splitLine(records[0]));
    for (let i = 0; i < count; i++) {
      let values;
      if (json) {
        const frame = records.at(i);
        const next = columns(Object.keys(frame));
        if (schema && schema.channels.length !== next.channels.length) {
          throw Error('Gyroscope channels must be consistent across the file.');
        }
        schema = next;
        values = Object.values(frame);
      } else {
        values = splitLine(records[i+1]);
        if (values.length !== schema.width) throw Error('Wrong field count in data row ' + (i+1) + '.');
      }
      checkTrial(first, schema.context, values, i);
      const row = {};
      for (const [key, idx] of schema.channels) row[key] = number(values[idx],key,i);
      rows.push(row);
    }
    const source = first.get('kinetracesource');
    if (source === 'synthetic' || source === 'motionsense') {
      if (rows.some((r,i) => r.timestamp_ms !== i*20 || r.gx == null)) {
        throw Error('Expected a complete six-axis KineTrace export with a 50 Hz sample clock.');
      }
      Object.defineProperty(rows, 'source', {value:source});
    } else if (source !== undefined && source !== 'file' && source !== 'phone') {
      throw Error('Unrecognized kinetrace_source marker.');
    }
    return rows;
  }

  // MotionSense's leading index is a sample counter, not a time column.
  // Only use it under the explicit 50 Hz import option and retain provenance.
  function parseMotionSense(text) {
    const lines = csvLines(text.trim());
    const header = splitLine(lines.shift());
    const names = ['userAcceleration.x','userAcceleration.y','userAcceleration.z',
                   'rotationRate.x','rotationRate.y','rotationRate.z'];
    const indices = names.map(key=>header.indexOf(key));
    if (indices.some(i=>i<1) || new Set(header).size!==header.length ||
        !['','Unnamed: 0','index'].includes(header[0])) {
      throw Error('Choose a MotionSense A_DeviceMotion_data CSV with index, userAcceleration and rotationRate channels.');
    }
    const first = new Map(), context = contextColumns(header);
    if (context.has('kinetracesource')) throw Error('Load a KineTrace export using the standard file format.');
    return lines.map((line,i)=>{
      const row=splitLine(line);
      if (row.length!==header.length || number(row[0],'index',i)!==i) {
        throw Error('Expected consecutive MotionSense sample indices starting at 0. Check row '+(i+1)+'.');
      }
      checkTrial(first, context, row, i);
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
        gx:0.13*Math.sin(u), gy:0.09*Math.cos(2*u), gz:0.01*Math.sin(2*u) + 0.09*high*Math.sin(5*u)};
    });
  }
  function csv(rows, source = rows.source) {
    const keys = rows[0].gx == null ? fields : fields.concat(gyro);
    const mark = source === 'synthetic' || source === 'motionsense';
    const header = keys.join(',') + (mark ? ',kinetrace_source' : '');
    const suffix = mark ? ',' + source : '';
    return [header, ...rows.map(row => keys.map(k=>row[k]).join(',') + suffix)].join('\r\n');
  }
  function report(trial) {
    const {source, activity, unit, gyroUnit, result} = trial;
    // Keep exports bounded to derived metrics. New result fields (including
    // trace and windowSpectra) stay local unless explicitly selected here.
    const stats = {};
    for (const key of ['count','duration','hz','jitterPct','maxGapMs','warnings','quality',
                       'rms','jerk','gyroRms','peakHz','bandPct','spectrum','windows']) {
      stats[key] = result[key];
    }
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
