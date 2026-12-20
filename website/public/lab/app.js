(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const text = (id,value) => { $(id).textContent = value; };
  const visible = (id,show) => { $(id).hidden = !show; };
  const fmt = (n,digits=2) => Number.isFinite(n) ? n.toFixed(digits) : '—';
  const ui = {axis:'x', tab:'windows', selected:-1, page:0, filter:'raw'};
  const perPage = 12;
  let active, reference, phoneMode, importId=0;
  const demo = () => active.source === 'synthetic';
  const pairs = [
    ['Peak frequency','peakHz','Hz','Strongest bin in 0.5–8 Hz'],
    ['3–8 Hz share','bandPct','%','Of total 0.5–8 Hz power'],
    ['Dynamic acceleration','rms','m/s²','RMS across three axes'],
    ['Jerk RMS','jerk','m/s³','Rate of acceleration change']
  ];
  function trial(rows,unit,gyroUnit,source,name,activity) {
    const result = MotionSignal.analyze(rows,{unit,filter:ui.filter,nominal:source==='motionsense'});
    return {rows, unit, gyroUnit, source, name, activity, result};
  }
  function simulation(burst) {
    return {...trial(MotionFiles.demo(burst),'g','rad/s','synthetic',
      burst ? '2 Hz rhythm with a 5 Hz burst' : '2 Hz rhythm without the burst','other'),builtIn:true};
  }
  function loadDemo() {
    ui.filter = $('filter').value = 'raw';
    sessions.reset();
    active=simulation(true);
    reference=simulation(false);
    fresh('windows');
  }
  function fresh(tab) {
    ui.page=0;
    ui.selected=-1;
    ui.axis='x';
    selectTab(tab);
    render();
  }
  function add(next,target) {
    // Synthetic data never shares a workspace with real trials.
    if (target==='reference' && !demo()) {
      reference=next;
      fresh('compare');
    } else {
      if (demo() && next.source!=='synthetic') reference=null;
      active=next;
      fresh(ui.tab==='sessions'?'sessions':reference?'compare':'windows');
    }
    $('modal').close();
  }
  function pressed(group,key,which) {
    for(const el of $(group).querySelectorAll('button')) {
      el.setAttribute('aria-pressed',String(el.dataset[key]===which));
    }
  }
  function selectTab(tab) {
    ui.tab=tab;
    pressed('tabs','tab',tab);
    for(const id of ['windows','quality','compare','sessions']) visible(id,id===tab);
  }
  function render() {
    const r = active.result;
    text('source',({synthetic:'Synthetic demo', phone:'Phone', file:'File', motionsense:'MotionSense'})[active.source]);
    text('name',active.name);
    const activity = active.activity==='other'?'':MotionFiles.activities[active.activity]+' · ';
    text('info',activity+r.count.toLocaleString('en-US')+' samples · '+fmt(r.duration)+' s · '+fmt(r.hz,1)+' Hz · '+active.unit);
    visible('reset',!demo() || !active.builtIn || !reference?.builtIn);
    const warnings=[...r.warnings];
    if (active.source==='motionsense') warnings.unshift('MotionSense uses a nominal 50 Hz clock. Timestamps are derived from the sample index. Actual jitter is unknown.');
    text('warning',warnings.join(' '));
    visible('warning',warnings.length>0);
    // Only fixed labels and validated numeric values are interpolated in markup.
    $('metrics').innerHTML = pairs.map(([name,key,unit,note]) =>
      '<div class="metric"><div class="key">'+name+'</div><strong>'+fmt(r[key],key==='bandPct'?1:2)+'</strong><small>'+unit+'</small><p>'+note+'</p></div>'
    ).join('');
    const diagnostics = [
      ['Sampling rate',fmt(r.hz,2)+' Hz'],['Interval jitter',active.source==='motionsense'?'Unknown':fmt(r.jitterPct)+'%'],
      ['Longest interval',active.source==='motionsense'?'Unknown':fmt(r.maxGapMs)+' ms'],['Input samples',r.count.toLocaleString('en-US')],
      ['Duration',fmt(r.duration)+' s'],['Acceleration input',active.unit],
      ['Gyroscope RMS',r.gyroRms==null?'Unavailable':fmt(r.gyroRms,3)+' '+active.gyroUnit],
      ['Window count',r.windows.length],
      ['Constant channels',r.quality.flatAxes.join(', ')||'None'],
      ['Repeated XYZ intervals',r.quality.repeatedIntervals+' ('+fmt(r.quality.repeatPct)+'%)'],
      ['Longest repeat',fmt(r.quality.longestRepeatMs,1)+' ms'+(r.quality.nominal?' (nominal)':'')],
      ['Time source',r.quality.nominal?'Sample index':'Timestamps']
    ];
    $('checks').innerHTML = diagnostics.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+v+'</dd></div>').join('');
    sessions.render();
    renderCompare();
    renderWindows();
    draw();
  }
  function renderCompare() {
    const pair=Boolean(reference);
    visible('paired',pair);
    visible('swap',pair);
    visible('remove',pair && !demo());
    visible('reference',!demo());
    text('reference',pair?'Replace reference':'Add reference');
    if (!pair) {
      text('comparisonText','Add a reference file or record another trial with the same setup.');
      $('deltas').replaceChildren();
      text('pairNote','');
      return;
    }
    text('comparisonText','Active · '+active.name+'   /   Reference · '+reference.name);
    const a=active.result, b=reference.result;
    const notes = [];
    if (demo() && active.builtIn && reference.builtIn) notes.push('Both simulations use the same motion except for a 5 Hz burst in one trial.');
    if (active.activity!==reference.activity) notes.push('The activity labels differ.');
    if (Math.abs(a.hz-b.hz)>0.01*Math.min(a.hz,b.hz)) notes.push('Sampling rates differ. Jerk is sensitive to the sampling rate.');
    if (reference.source==='motionsense') notes.push('MotionSense reference timing assumes 50 Hz.');
    if (b.warnings.length) notes.push('Reference — '+b.warnings.join(' '));
    notes.push('Differences use the same filter. Compare like activities and sensor placements.');
    text('pairNote',notes.join(' '));
    $('deltas').innerHTML = [...pairs,['Duration','duration','s'],['Sampling rate','hz','Hz']].map(([label,key,unit])=>{
      const delta = a[key]==null || b[key]==null ? null : a[key]-b[key];
      return '<tr><td>'+label+' ('+unit+')</td><td>'+fmt(a[key])+'</td><td>'+fmt(b[key])+'</td><td>'+
        (delta>0.005?'+':'')+fmt(delta)+(key==='bandPct'&&delta!=null?' pp':'')+'</td></tr>';
    }).join('');
  }
  function renderWindows() {
    const rows=active.result.windows;
    const pages = Math.ceil(rows.length/perPage);
    const first=ui.page*perPage;
    text('nwin',rows.length);
    $('rows').innerHTML=rows.slice(first,first+perPage).map((w,i)=>{
      const idx = i+first;
      const fill=w.bandPct==null?'':'<span class="meter"><i style="width:'+w.bandPct+'%"></i></span>';
      return '<tr class="'+(ui.selected===idx?'selected':'')+'"><td><button class="text" data-index="'+idx+
        '" aria-pressed="'+(ui.selected===idx)+'">'+fmt(w.start)+' – '+fmt(w.end)+'</button></td><td>'+
        fmt(w.peakHz)+'</td><td>'+fmt(w.rms)+'</td><td>'+fmt(w.jerk)+'</td><td>'+fill+fmt(w.bandPct,1)+(w.bandPct==null?'':'%')+'</td></tr>';
    }).join('');
    visible('pages',pages>1);
    text('page',(ui.page+1)+' / '+pages);
    $('prev').disabled=ui.page===0;
    $('next').disabled=ui.page+1>=pages;
  }
  function draw() {
    const r=active.result;
    const win=r.windows[ui.selected];
    const label=ui.axis==='mag'?'Magnitude':ui.axis.toUpperCase()+' axis';
    pressed('axes','axis',ui.axis);
    text('axisLabel',label+' · m/s²');
    visible('unzoom',!!win);
    text('waveCaption',win ? fmt(win.start)+'–'+fmt(win.end)+' s  ·  Window peak '+(win.peakHz==null?'unavailable':fmt(win.peakHz)+' Hz  ·  3–8 Hz share '+fmt(win.bandPct,1)+'%')
      : active.builtIn && active.name.includes('with a') ? 'The added 5 Hz oscillation appears between 8 and 16 seconds.' :
      'Full recording · '+fmt(r.duration)+' seconds. Select a window below for detail.');
    text('spectrumCaption',win ? fmt(win.start)+'–'+fmt(win.end)+' s · Window spectrum · 0.25 Hz spacing' :
      r.windows.length+' window'+(r.windows.length===1?'':'s')+' · 0.25 Hz spacing · Full recording');
    text('mapCaption',win?'Window '+(ui.selected+1)+' of '+r.windows.length+' · '+fmt(win.start)+'–'+fmt(win.end)+' s · Peak '+
      (win.peakHz==null?'unavailable':fmt(win.peakHz)+' Hz'):'Select a band to zoom both charts. Times mark window centers.');
    $('backWin').disabled=ui.selected<=0;
    $('forwardWin').disabled=ui.selected===r.windows.length-1;
    $('findPeak').disabled=!r.windows.some(w=>w.bandPct!=null);
    MotionCharts.draw(r,ui.axis,ui.selected,focusWindow);
  }
  $('tabs').onclick=e=>{if(e.target.closest('button')) selectTab(e.target.closest('button').dataset.tab);};
  $('axes').onclick=e=>{if(e.target.dataset.axis){ui.axis=e.target.dataset.axis;draw();}};
  function focusWindow(index) {
    if(!Number.isInteger(index) || index<0 || index>=active.result.windows.length) return;
    ui.selected=index;
    ui.page=Math.floor(index/perPage);
    renderWindows();
    draw();
  }
  $('backWin').onclick=()=>focusWindow(ui.selected-1);
  $('forwardWin').onclick=()=>focusWindow(ui.selected+1);
  $('spectrogram').onkeydown=e=>{
    if(e.key==='ArrowRight' || e.key==='ArrowLeft') {
      e.preventDefault();
      focusWindow(ui.selected+(e.key==='ArrowRight'?1:-1));
    }
    if(e.key==='Escape') $('unzoom').onclick();
  };
  $('findPeak').onclick=()=>{
    let best=-1, max=-1;
    active.result.windows.forEach((w,i)=>{
      if(w.bandPct!=null && w.bandPct>max){max=w.bandPct;best=i;}
    });
    focusWindow(best);
  };
  $('rows').onclick=e=>{
    if (e.target.dataset.index==null) return;
    const next=Number(e.target.dataset.index);
    if(ui.selected===next) $('unzoom').onclick();
    else focusWindow(next);
    $('waveform').closest('article').scrollIntoView({block:'nearest'});
  };
  $('unzoom').onclick=()=>{ui.selected=-1;renderWindows();draw();};
  $('prev').onclick=()=>{ui.page--;renderWindows();};
  $('next').onclick=()=>{ui.page++;renderWindows();};
  $('swap').onclick=()=>{[active,reference]=[reference,active];fresh('compare');};
  $('remove').onclick=()=>{reference=null;renderCompare();};
  $('filter').onchange=e=>{
    const next=e.target.value;
    const trials=reference?[active,reference]:[active];
    try {
      const results=trials.map(t=>MotionSignal.analyze(t.rows,{unit:t.unit,filter:next,nominal:t.source==='motionsense'}));
      trials.forEach((t,i)=>{t.result=results[i];});
      ui.filter=next;
      render();
    } catch(error) {
      $('filter').value=ui.filter;
      text('warning',error.message);
      visible('warning',true);
    }
  };

  function pane(id,title) {
    text('title',title);
    visible('error',false);
    for(const el of $('modal').querySelectorAll('section')) el.hidden=el.id!==id+'Pane';
    if (!$('modal').open) $('modal').showModal();
  }
  function policy() {
    const dest=$('destination').value;
    text('policy',demo()?'Loading a recording clears both simulations. Your data stays in this tab.':
      (dest==='reference' ? 'The active trial stays in place. Any previous reference will be replaced.' :
      'This replaces the active trial. Export it first if you need a copy.'));
  }
  function showInput(phone,asRef=false) {
    phoneMode=phone;
    pane('load',phone?'Record motion':'Import recording');
    visible('phoneInput',phone);
    visible('fileInput',!phone);
    visible('example',!phone);
    visible('destinationLabel',!demo());
    $('file').value='';
    $('unit').value='';
    $('gyroUnit').value='Unspecified';
    $('gyroUnit').disabled=false;
    $('activity').value=(asRef || (ui.tab==='sessions' && !demo()))?active.activity:'other';
    $('destination').value=asRef?'reference':'active';
    $('submit').disabled=false;
    text('submit',phone?'Start recording':'Analyze file');
    policy();
  }
  function fail(message) {
    pane('load',phoneMode?'Record motion':'Import recording');
    $('submit').disabled=false;
    visible('error',true);
    text('error',message);
    $('error').scrollIntoView({block:'nearest'});
  }
  const recorder=MotionCapture.create({
    onProgress:({seconds,count,remaining})=>{
      if(remaining!=null) {
        text('elapsed',remaining?'Position the phone. Recording starts in '+remaining+' s.':'Waiting for motion data…');
        return;
      }
      text('elapsed',fmt(seconds,1)+' seconds · '+count+' samples');
      $('progress').value=seconds;
    },
    onComplete:rows=>{
      try {
        const label=$('activity').value;
        add(trial(rows,'m/s²','rad/s','phone','Capture '+new Date().toLocaleTimeString(),label),$('destination').value);
      } catch(err) {fail(err.message);}
    },
    onError:fail
  });
  for(const [code,name] of Object.entries(MotionFiles.activities)) $('activity').add(new Option(name,code));
  $('submit').onclick=async()=>{
    $('submit').disabled=true;
    const id=++importId;
    if (phoneMode) {
      pane('record','Recording motion');
      const seconds=Number($('seconds').value);
      $('progress').value=0;
      $('progress').max=seconds;
      text('elapsed','Waiting for motion data…');
      await recorder.start(seconds,Number($('delay').value));
      return;
    }
    try {
      const file=$('file').files[0];
      const unit=$('unit').value, gyro=$('gyroUnit').value, dest=$('destination').value, activity=$('activity').value;
      if (!file) throw Error('Choose a file to analyze.');
      if (!unit) throw Error('Choose the acceleration units used by this file.');
      if (file.size>=32*1024*1024) throw Error('Select a file smaller than 32 MiB.');
      const input=await file.text();
      if (id!==importId || !$('modal').open) return;
      if (unit==='motionsense') {
        const rows=MotionFiles.parseMotionSense(input);
        add(trial(rows,'g','rad/s','motionsense',file.name,activity),dest);
        return;
      }
      const rows=MotionFiles.parse(input);
      if(rows.source==='synthetic' && !demo()) throw Error('Return to the demo before loading a synthetic recording.');
      if(rows.source && unit!=='g') throw Error('This marked export uses g. Select g for acceleration.');
      if(rows.source && gyro==='°/s') throw Error('This marked export uses rad/s. Select rad/s for rotation.');
      add(trial(rows,unit,rows.source?'rad/s':gyro,rows.source||'file',file.name,activity),dest);
    } catch(err) { if (id===importId) fail(err.message); }
  };
  function cancelPending() {
    importId++;
    sessions.cancel();
    recorder.cancel();
    $('file').value='';
  }
  $('modal').oncancel=cancelPending;
  $('modal').onclose=()=>{if(!$('modal').open) cancelPending();};
  $('stop').onclick=$('close').onclick=()=>{cancelPending();$('modal').close();};
  $('unit').onchange=()=>{
    const preset=$('unit').value==='motionsense';
    $('gyroUnit').disabled=preset;
    $('gyroUnit').value=preset?'rad/s':'Unspecified';
  };
  $('destination').onchange=policy;
  $('reference').onclick=()=>showInput(false,true);
  $('record').onclick=()=>showInput(true);
  $('import').onclick=()=>showInput(false);
  $('methods').onclick=()=>pane('method','How Signal Lab works');
  $('about').onclick=()=>pane('about','About this research fork');
  $('reset').onclick=()=>pane('clear','Clear recordings?');
  $('confirmReset').onclick=()=>{loadDemo();$('modal').close();};
  $('export').onclick=()=>{
    const g=active.result.gyroRms==null?'':' · '+active.gyroUnit;
    text('rawLabel','CSV · '+active.unit+g);
    pane('export','Export results');
  };
  function save(filename,data) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([data],{type:filename.endsWith('.json')?'application/json':'text/csv'}));
    link.download='kinetrace-'+filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  $('report').onclick=()=>save('report.json',MotionFiles.exportJSON(active,reference,ui.filter));
  $('byWindow').onclick=$('windowExport').onclick=()=>save('windows.csv',MotionFiles.exportWindows(active,ui.filter));
  $('raw').onclick=()=>save(active.source+'-'+active.activity+'-'+(active.unit==='g'?'g':'ms2')+'.csv',MotionFiles.csv(active.rows,active.source));
  $('example').onclick=()=>save('synthetic-g.csv',MotionFiles.csv(MotionFiles.demo(),'synthetic'));
  const sessions=SessionHistory.create({$,text,visible,fmt,pairs,pane,save,getTrial:()=>active,getFilter:()=>ui.filter});
  loadDemo();
  new ResizeObserver(draw).observe($('waveform').parentElement);
})();
