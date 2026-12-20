// Canvas dimensions follow CSS pixels. Reduce dense traces for display only.
const MotionCharts = (() => {
  'use strict';
  const ink = '#0a796a', violet = '#6865c7', muted = '#526970';
  const tick = n => n === 0 ? '0' : Math.abs(n) >= 10000 || Math.abs(n) < 0.001
    ? n.toExponential(1) : String(+n.toPrecision(3));

  function chart(id, data, xKey, yKey, spectrum) {
    const canvas = document.getElementById(id);
    const tip = canvas.nextElementSibling;
    tip.hidden = true;
    const g = canvas.getContext('2d');
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    g.scale(scale,scale);
    const t0 = data[0][xKey], t1 = data[data.length-1][xKey];
    let min = spectrum ? 0 : Infinity, max = -Infinity;
    for (const item of data) {
      min = Math.min(min,item[yKey]);
      max = Math.max(max,item[yKey]);
    }
    const space = (max - min) * 0.09 || 1;
    max += space;
    if (!spectrum) min -= space;
    g.font = '11px ui-monospace, Consolas, monospace';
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
    const n = spectrum ? 5 : w > 550 ? 8 : 4;
    g.textAlign='center';
    for (let i=0; i<=n; i++) {
      const t = t0+(t1-t0)*i/n;
      if (!spectrum) line(x(t),top,x(t),bottom);
      g.fillText(tick(t)+(i===n ? (spectrum?' Hz':' s'):''), x(t)-(i===n?5:0),h-5);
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
      tip.textContent = spectrum ? point.hz.toFixed(2)+' Hz · '+tick(point.power)+' PSD'
        : point.t.toFixed(2)+' s · '+tick(point[yKey])+' m/s²';
      tip.hidden=false;
      tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,e.offsetX+8))+'px';
    };
    canvas.onpointerleave=()=>{tip.hidden=true;};
  }
  function draw(result,axis,selected) {
    const win = result.windows[selected];
    const trace = win ? result.trace.slice(Math.round(win.start*result.hz),Math.round(win.end*result.hz)+1) : result.trace;
    chart('waveform',trace,'t',axis,false);
    chart('spectrum',result.spectrum,'hz','power',true);
  }
  return {draw};
})();
