// The series is independent of the open pair. Loading a new active trial never
// adds a row on its own. A reset drops all real summaries as well as both traces.
const SessionHistory = (() => {
  'use strict';
  function create({$,text,visible,fmt,pairs,pane,save,getTrial,getFilter}) {
    let series=null, ticket=0;
    const S=MotionSessions;
    const filterNames={raw:'Unfiltered',median:'Median',lowpass:'8 Hz low-pass'};
    const isDemo=()=>getTrial().source==='synthetic';
    const message=m=>{text('error',m);visible('error',true);};
    const demoCache=new Map();

    function demoSessions(filter) {
      if (!demoCache.has(filter)) {
        // Generate three independent example summaries plus a burst example.
        // No imported data is read, even when opening a marked simulation.
        const summaries=[-1,0,1,2].map(step=>{
          const rows=MotionFiles.demo(step===2);
          if(step!==2) rows.forEach((r,i)=>{
            r.ax*=1+step*0.04;
            r.az+=step*0.003*Math.sin(i*0.16*Math.PI);
          });
          const {hz,duration,rms,jerk,peakHz,bandPct}=MotionSignal.analyze(rows,{unit:'g',filter});
          return {hz,duration,rms,jerk,peakHz,bandPct};
        });
        demoCache.set(filter,summaries);
      }
      return demoCache.get(filter);
    }
    function render() {
      const demo=isDemo(), filter=getFilter();
      const entries=demo?demoSessions(filter):(series?.sessions||[]);
      const n=entries.length, setup=series?.setup;
      const baseline=S.compare(entries);
      visible('seriesTools',!demo);
      visible('loadSeries',!n);
      visible('saveSeries',!!n);
      visible('clearSeries',!!n);
      $('addSession').disabled=n>=S.limit;
      text('seriesHeading',demo?'Synthetic example · 3 baseline trials and 1 follow-up':n?
        'Session series · '+n+' of '+S.limit:'Start a session series');
      text('seriesSetup',demo?'Three variations of the 2 Hz rhythm, followed by the 5 Hz burst. '+filterNames[filter]+'.':
        setup?[MotionFiles.activities[setup.activity],setup.placement,'gravity '+setup.gravity,filterNames[setup.filter],
          setup.clock==='nominal'?'nominal 50 Hz':'recorded timestamps'].join(' · '):
        'Add one labeled recording at a time or reopen a saved series.');
      text('seriesInfo',demo?'The 3–8 Hz share increases even though peak frequency stays at 2 Hz. Import a real trial with an activity label to start your own series.':
        !n?'Use the same person, device, placement, orientation and activity. Add three distinct trials first. Each later recording is compared with their median.':
        n<3?n+' of 3 baseline trials added. Import or record the next trial, then add it here.':
        (n===3?'Baseline complete. Add a separate follow-up to measure change.':
        'Change compares session '+n+' to the median of sessions 1–3.')+
        ' The active trial is included only after you add it.');
      text('seriesFoot',(demo?'The example stays separate from real sessions. ':'Save this series before reloading. The file contains summaries in entry order, without filenames, dates or raw traces. ')+
        'The first three trials give an observed range. A change alone has no established clinical meaning.');
      visible('baselineGrid',!!baseline);
      visible('sessionHistory',!!n);
      $('baselineRows').innerHTML=baseline?pairs.map(([label,k,unit])=>{
        const stats=baseline[k], delta=stats.delta;
        const diff=delta==null?'—':(delta>0.005?'+':'')+fmt(delta)+(k==='bandPct'?' pp':'');
        return '<tr><td>'+label+' ('+unit+')</td><td>'+fmt(stats.median)+'</td><td>'+fmt(stats.low)+' – '+
          fmt(stats.high)+'</td><td>'+(delta==null?'—':fmt(entries.at(-1)[k]))+'</td><td>'+diff+'</td></tr>';
      }).join(''):'';
      const key=$('historyMetric').value||'bandPct';
      const max=Math.max(0,...entries.map(s=>s[key]));
      $('historyRows').innerHTML=entries.map((s,i)=>{
        const value=s[key];
        return '<tr><td>'+(i+1)+(i<3?' · Baseline':' · Follow-up')+'</td><td>'+fmt(value)+
          '</td><td><span><i style="width:'+(max?100*value/max:0)+'%"></i></span></td><td>'+
          fmt(s.hz)+'</td><td>'+fmt(s.duration)+'</td></tr>';
      }).join('');
    }
    $('historyMetric').onchange=render;
    $('addSession').onclick=()=>{
      if(isDemo()) return;
      const active=getTrial();
      pane('add','Add active trial');
      const known=active.source==='phone'?'included':active.source==='motionsense'?'removed':'';
      $('placement').value=series?.setup.placement||'';
      $('gravity').value=known||series?.setup.gravity||'';
      $('gravity').disabled=!!known;
      $('sameSetup').checked=false;
      text('pendingSession',MotionFiles.activities[active.activity]+' · '+filterNames[getFilter()]+' · '+
        fmt(active.result.duration)+' s · '+fmt(active.result.hz)+' Hz. '+
        (active.activity==='other'?'Reopen the trial with its activity label to add it.':'Review signal quality before adding.'));
    };
    $('confirmAdd').onclick=()=>{
      try {
        if(!$('sameSetup').checked) throw Error('Confirm that this is a separate, comparable session.');
        series=S.append(series,getTrial(),getFilter(),$('placement').value,$('gravity').value);
        render();
        $('modal').close();
      } catch(e) { message(e.message); }
    };
    $('saveSeries').onclick=()=>{if(series) save('sessions.json',S.serialize(series));};
    $('loadSeries').onclick=()=>{
      if(series || isDemo()) return;
      $('seriesFile').value='';
      $('confirmResume').disabled=false;
      pane('resume','Open session series');
    };
    $('confirmResume').onclick=async()=>{
      const id=++ticket;
      $('confirmResume').disabled=true;
      try {
        const file=$('seriesFile').files[0];
        if(!file || file.size>65536) throw Error('Choose a sessions JSON file of up to 64 KiB.');
        const input=await file.text();
        if(ticket!==id || !$('modal').open || series || isDemo()) return;
        series=S.restore(input);
        render();
        $('modal').close();
      } catch(e) {
        if(ticket===id){$('confirmResume').disabled=false;message(e.message);}
      }
    };
    $('clearSeries').onclick=()=>pane('discard','Clear this series?');
    $('confirmDiscard').onclick=()=>{series=null;render();$('modal').close();};
    return {render,reset(){ticket++;series=null;},cancel(){ticket++;$('seriesFile').value='';}};
  }
  return {create};
})();
