// A series contains one summary per independent recording in the order added.
// Only fixed metadata and measurements cross the export / restore boundary.
const MotionSessions = (() => {
  'use strict';
  const schema='kinetrace-sessions/1';
  const size=3, limit=100;
  const keys=['rms','jerk','peakHz','bandPct'];
  const settings={
    activity:['wlk','std','sit','ups','dws','jog'],
    filter:['raw','median','lowpass'],
    placement:['pocket','hand','wrist','waist','chest','other'],
    gravity:['included','removed'],
    clock:['measured','nominal']
  };
  const fields=['hz','duration','count',...keys];
  const check=(rule,message)=>{if(!rule) throw Error(message);};
  function allowed(obj,names) {
    check(obj && typeof obj==='object' && !Array.isArray(obj) &&
      Object.keys(obj).length===names.length && names.every(k=>Object.hasOwn(obj,k)),
      'Unexpected session fields. Open an unchanged KineTrace session file.');
  }

  function validate(series) {
    allowed(series,['schema','setup','sessions']);
    check(series.schema===schema,'Choose a KineTrace sessions file.');
    const {setup,sessions}=series;
    allowed(setup,Object.keys(settings));
    for(const [key,valid] of Object.entries(settings)) {
      check(valid.includes(setup[key]),'Select a valid '+key+' for these sessions.');
    }
    check(Array.isArray(sessions) && sessions.length>=1 && sessions.length<=limit,
      'Use a series of 1–100 sessions.');
    const first=sessions[0], seen=new Set();
    for(const entry of sessions) {
      allowed(entry,fields);
      const {hz,duration,count,rms,jerk,peakHz,bandPct}=entry;
      check(fields.every(k=>Number.isFinite(entry[k])) && hz>=20 && hz<=500 &&
        Number.isInteger(count) && count>=Math.round(4*hz) && count<=250000 &&
        Math.abs(hz*duration-(count-1))<1e-5 && rms>0 && rms<1e8 && jerk>0 && jerk<1e11 &&
        peakHz>=0.5 && peakHz<=8 && Number.isInteger(4*peakHz) && bandPct>=0 && bandPct<=100,
        'Invalid session measurements. Use a recording with measurable motion.');
      check(setup.clock!=='nominal' || (setup.gravity==='removed' && Math.abs(hz-50)<1e-8),
        'MotionSense sessions use 50 Hz and gravity-removed acceleration.');
      check(Math.abs(hz-first.hz)<=0.02*first.hz,'Match the first session’s rate within 2%.');
      check(Math.abs(duration-first.duration)<=0.05*first.duration,'Match the first session’s duration within 5%.');
      const key=JSON.stringify(fields.map(k=>entry[k]));
      check(!seen.has(key),'These measurements are already in this series. Use a different recording.');
      seen.add(key);
    }
    return series;
  }

  function append(series,trial,filter,placement,gravity) {
    check(trial.source!=='synthetic','Synthetic trials stay out of session files.');
    const r=trial.result, q=r.quality;
    check(trial.activity!=='other','Choose an activity when importing or recording a session.');
    check(q.longestRepeatMs<500 && q.repeatPct<10 && !q.flatAxes.some(k=>k.startsWith('a')),
      'Review signal quality. Constant acceleration axes or repeated readings prevent adding this trial.');
    check(r.jitterPct==null || r.jitterPct<=10,'Interval jitter above 10% prevents adding this session.');
    if(trial.source==='phone') gravity='included';
    if(trial.source==='motionsense') gravity='removed';
    const setup={activity:trial.activity,filter,placement,gravity,clock:q.nominal?'nominal':'measured'};
    if(series) {
      for(const k of Object.keys(settings)) {
        check(setup[k]===series.setup[k],'The '+k+' differs from the first session. Match the setup or start a new series.');
      }
    }
    const entry=Object.fromEntries(fields.map(k=>[k,r[k]]));
    return validate({schema,setup,sessions:[...(series?.sessions || []),entry]});
  }

  function compare(sessions) {
    if(sessions.length<size) return null;
    return Object.fromEntries(keys.map(k=>{
      const [low,median,high]=sessions.slice(0,size).map(row=>row[k]).sort((a,b)=>a-b);
      const delta=sessions.length>size ? sessions.at(-1)[k]-median : null;
      return [k,{low,median,high,delta}];
    }));
  }

  function restore(input) {
    check(typeof input==='string' && input.length<=65536,'Session files must be at most 64 KiB.');
    let obj;
    try {obj=JSON.parse(input);} catch {throw Error('This session file is not valid JSON.');}
    return validate(obj);
  }

  return {append,compare,restore,serialize:series=>JSON.stringify(validate(series),null,2),size,limit};
})();
if(typeof module!=='undefined') module.exports=MotionSessions;
