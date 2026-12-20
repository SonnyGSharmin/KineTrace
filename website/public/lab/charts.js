// Canvas dimensions follow CSS pixels. Reduce dense traces for display only.
const MotionCharts = (() => {
  'use strict';
  const ink = '#0a796a', violet = '#6865c7', muted = '#526970';
  const tick = n => n === 0 ? '0' : Math.abs(n) >= 10000 || Math.abs(n) < 0.001
    ? n.toExponential(1) : String(+n.toPrecision(3));

  function surface(id) {
    const canvas = document.getElementById(id);
    const tip = canvas.nextElementSibling;
    tip.hidden = true;
    const g = canvas.getContext('2d');
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return null;
    const scale = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    g.scale(scale,scale);
    g.font = '11px ui-monospace, Consolas, monospace';
    function tooltip(event, text) {
      if (!text) { tip.hidden = true; return; }
      tip.textContent = text;
      tip.hidden = false;
      tip.style.left = Math.max(0,Math.min(w-tip.offsetWidth,event.offsetX+8))+'px';
    }
    canvas.onpointerleave = () => { tip.hidden = true; };
    return {canvas, g, w, h, tooltip};
  }

  function chart(id, data, xKey, yKey, spectrum) {
    const target = surface(id);
    if (!target) return;
    const {canvas, g, w, h, tooltip} = target;
    const t0 = data[0][xKey], t1 = data[data.length-1][xKey];
    let min = spectrum ? 0 : Infinity, max = -Infinity;
    for (const item of data) {
      min = Math.min(min,item[yKey]);
      max = Math.max(max,item[yKey]);
    }
    const space = (max - min) * 0.09 || 1;
    max += space;
    if (!spectrum) min -= space;
    const labels = Array.from({length:5},(_,i)=>tick(min+(max-min)*i/4));
    const left = Math.ceil(Math.max(...labels.map(v=>g.measureText(v).width))) + 10;
    const right = w-16, top = 11, bottom = h-25;
    const x = t => left+(t-t0)/(t1-t0)*(right-left);
    const y = v => bottom-(v-min)/(max-min)*(bottom-top);
    if (spectrum) {
      g.fillStyle = '#f3f2fd';
      g.fillRect(x(3)-2,top,x(8)-x(3)+4,bottom-top);
    }
    function line(x1,y1,x2,y2) {
      g.beginPath();
      g.moveTo(x1,y1);
      g.lineTo(x2,y2);
      g.stroke();
    }
    g.fillStyle = muted;
    g.strokeStyle = '#e1e9e9';
    g.textAlign = 'right';
    labels.forEach((label,i)=>{
      const row = bottom-i/4*(bottom-top);
      line(left,row,right,row);
      g.fillText(label,left-8,row+3);
    });
    // Preserve distinct times when zooming into a short window late in a trial.
    const stamp = t => spectrum ? String(t) : String(+t.toFixed(t1-t0 < 10 ? 2 : 1));
    const longest = g.measureText(stamp(t1)+(spectrum?' Hz':' s')).width;
    const n = spectrum ? 5 : Math.max(1,Math.min(w>550?8:4,Math.floor((right-left)/(longest+8))));
    g.textAlign='center';
    for (let i=0; i<=n; i++) {
      const t = t0+(t1-t0)*i/n;
      if (!spectrum) line(x(t),top,x(t),bottom);
      const label = stamp(t)+(i===n ? (spectrum?' Hz':' s'):'');
      const half = g.measureText(label).width/2;
      g.fillText(label,Math.max(half,Math.min(w-half,x(t))),h-5);
    }
    if (spectrum) {
      const width = Math.max(1, (right-left)/data.length*0.75);
      for (const point of data) {
        g.fillStyle = point.hz>=3 && point.hz<=8 ? violet : ink;
        g.fillRect(x(point.hz)-width/2,y(point.power),width,bottom-y(point.power));
      }
    } else {
      // Keep both extremes in every pixel bucket so isolated peaks remain visible.
      const path = new Path2D();
      const stride = Math.max(1,Math.floor(data.length/Math.max(1,right-left)));
      const plot = point => path.lineTo(x(point.t),y(point[yKey]));
      path.moveTo(left,y(data[0][yKey]));
      for (let i=0; i<data.length; i+=stride) {
        let lo=i, hi=i;
        for (let j=i+1; j<Math.min(i+stride,data.length); j++) {
          if (data[j][yKey]<data[lo][yKey]) lo=j;
          if (data[j][yKey]>data[hi][yKey]) hi=j;
        }
        plot(data[Math.min(lo,hi)]);
        if (lo!==hi) plot(data[Math.max(lo,hi)]);
      }
      plot(data[data.length-1]);
      g.strokeStyle=ink;
      g.lineJoin='round';
      g.lineWidth=1.65;
      g.stroke(path);
      path.lineTo(right,y(Math.max(min,Math.min(max,0))));
      path.lineTo(left,y(Math.max(min,Math.min(max,0))));
      g.fillStyle='rgba(10,140,113,0.09)';
      g.fill(path);
    }
    canvas.onpointermove = canvas.onpointerdown = e => {
      const f = Math.max(0, Math.min(1,(e.offsetX-left)/(right-left)));
      const point = data[Math.round(f*(data.length-1))];
      tooltip(e, spectrum ? point.hz.toFixed(2)+' Hz · '+tick(point.power)+' PSD'
        : point.t.toFixed(2)+' s · '+tick(point[yKey])+' m/s²');
    };
  }

  // One color per dB, from −40 dB and below to the recording's strongest bin.
  const palette = Array.from({length:41}, (_, level) => {
    const stops = [[241,246,246],[186,229,221],[97,189,176],[35,127,136],[56,58,130]];
    const i = Math.min(3, Math.floor(level/10));
    const rgb = stops[i].map((v,j) => Math.round(v+(stops[i+1][j]-v)*(level/10-i)));
    return 'rgb('+rgb.join(',')+')';
  });

  function spectrogram(result, selected, focusWindow) {
    const target = surface('spectrogram');
    if (!target) return;
    const {canvas, g, w, h, tooltip} = target;
    const {windows, windowSpectra} = result;
    const left = 38, right = w-10, top = 6, bottom = h-24;
    const centers = windows.map(win => (win.start + win.end)/2);
    const x = i => left + centers[i]/result.duration*(right-left);
    const frequencies = windowSpectra[0].filter(b => b.hz>=0.5 && b.hz<=8).map(b => b.hz);
    const first = windowSpectra[0].findIndex(b => b.hz===frequencies[0]);
    const rows = frequencies.length;
    const y = j => Math.round(bottom - j/rows*(bottom-top));

    // Boundaries follow midpoints of actual window centers, including a short
    // final hop. If multiple centers share a pixel, keep the strongest sample
    // for each frequency, and point clicks and tooltips at that same window.
    let maxPower = 0;
    const columns = [];
    for (let i=0; i<windows.length; i++) {
      const pixel = Math.floor(x(i));
      let col = columns[columns.length-1];
      if (!col || col.pixel!==pixel) {
        const start = col ? Math.max(col.pixel+1,Math.min(pixel,Math.round((x(i-1)+x(i))/2))) : left;
        if (col) col.end = start;
        col = {pixel, start, end:right, indices:new Int32Array(rows).fill(i), power:new Float64Array(rows)};
        columns.push(col);
      }
      if (windows[i].peakHz===null) continue;
      for (let j=0; j<rows; j++) {
        const power = windowSpectra[i][first+j].power;
        if (power > col.power[j]) {
          col.power[j] = power;
          col.indices[j] = i;
          maxPower = Math.max(maxPower, power);
        }
      }
    }
    const db = power => power>0 ? 10*Math.log10(power/maxPower) : -Infinity;
    for (const col of columns) {
      for (let j=0; j<rows; j++) {
        g.fillStyle = palette[Math.max(0, Math.round(40+db(col.power[j])))];
        g.fillRect(col.start, y(j+1), col.end-col.start, y(j)-y(j+1));
      }
    }
    if (windows[selected]) {
      const col = columns.find(c => c.pixel===Math.floor(x(selected)));
      const width = Math.max(4,col.end-col.start);
      const start = Math.max(left,Math.min(right-width,col.start));
      g.fillStyle = '#152e33';
      for (const offset of [0,1]) {
        const a=start+offset, b=top+offset, dx=width-2*offset, dy=bottom-top-2*offset;
        g.fillRect(a,b,dx,1);
        g.fillRect(a,b+dy-1,dx,1);
        g.fillRect(a,b,1,dy);
        g.fillRect(a+dx-1,b,1,dy);
        g.fillStyle = '#fff';
      }
    }
    g.fillStyle = muted;
    g.textAlign = 'right';
    for (const hz of [0.5,2,4,6,8]) g.fillText(hz+(hz===8?' Hz':''),left-6,y(frequencies.indexOf(hz)+0.5)+3);
    g.textAlign = 'center';
    if (!maxPower) g.fillText('No measurable power',(left+right)/2,(top+bottom)/2+4);
    let nextLabel = left;
    for (let i=0; i<centers.length; i++) {
      if (x(i)<nextLabel) continue;
      const label = centers[i].toFixed(2)+' s';
      const half = g.measureText(label).width/2;
      if (x(i)-half < nextLabel || x(i)+half > w) continue;
      g.fillText(label,x(i),h-5);
      nextLabel = x(i)+half+12;
    }
    function locate(e) {
      if (e.offsetY<top || e.offsetY>=bottom) return null;
      const col = columns.find(c => e.offsetX>=c.start && e.offsetX<c.end);
      if (!col) return null;
      let j=0;
      while (j<rows-1 && e.offsetY<y(j+1)) j++;
      return {index:col.indices[j], hz:frequencies[j], level:db(col.power[j])};
    }
    canvas.onpointermove = canvas.onpointerdown = e => {
      const bin = locate(e);
      if (!bin) return tooltip(e,null);
      const level = Number.isFinite(bin.level) ? bin.level.toFixed(1)+' dB' : 'No power';
      tooltip(e,centers[bin.index].toFixed(2)+' s · '+bin.hz.toFixed(2)+' Hz · '+level);
    };
    canvas.onclick = e => {
      const bin = locate(e);
      if (bin && focusWindow) focusWindow(bin.index);
    };
  }

  function draw(result,axis,selected,focusWindow) {
    const win = result.windows[selected];
    const trace = win ? result.trace.slice(Math.round(win.start*result.hz),Math.round(win.end*result.hz)+1) : result.trace;
    chart('waveform',trace,'t',axis,false);
    chart('spectrum',win ? result.windowSpectra[selected] : result.spectrum,'hz','power',true);
    spectrogram(result, selected, focusWindow);
  }
  return {draw};
})();
