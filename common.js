/* common.js — 두 창(교사용·학생용)이 공유하는 유틸과 격자 엔진
 * 가장 먼저 로드됩니다. 이 파일의 선언은 최상위에 두어
 * student.js와 teacher.js에서 그대로 사용합니다.
 */
"use strict";

var APP_VERSION = "4.0.1";

var $ = function(id){ return document.getElementById(id); };
var ORIGIN = location.origin;
var GOOD = (location.protocol==='http:' || location.protocol==='https:');
var IS_STUDENT = (new URLSearchParams(location.search).get('role')==='student');

var rid = function(){ return Math.random().toString(36).slice(2,10); };
var now = function(){ return Date.now(); };
var esc = function(s){
  return String(s).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
};
var fmtT = function(t){
  return t ? new Date(t).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}) : '-';
};
var today = function(){
  var d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
};

function hideToast(){ $('toast').classList.remove('show'); }
function toast(msg, actLabel, actFn, ms){
  var t = $('toast');
  t.innerHTML = '<span>'+esc(msg)+'</span>' + (actLabel ? '<button class="tAct" id="tAct">'+esc(actLabel)+'</button>' : '');
  if(actLabel && actFn){ $('tAct').addEventListener('click', function(){ hideToast(); actFn(); }); }
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(hideToast, ms || 2600);
}

/* 파일:// 경고, 학생 창 오조작 방지 리스너 (분리 전과 동일하게 양쪽 창에서 실행) */
if(!GOOD){ $('fileWarn').style.display = 'block'; }
document.addEventListener('contextmenu', function(e){ if(IS_STUDENT){ e.preventDefault(); } });
/* 드래그 차단: 탭 관리의 순서 변경 손잡이(.dragH)만 예외 허용 */
document.addEventListener('dragstart', function(e){
  var t = e.target;
  if(t && t.closest && t.closest('.dragH')){ return; }
  e.preventDefault();
});
document.addEventListener('selectstart', function(e){ if(IS_STUDENT){ e.preventDefault(); } });

/* ---------- 이름 폭 측정 + 자동 축소 배치 ---------- */
var FONT_STACK = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
var MEAS = document.createElement('canvas').getContext('2d');
var wCache = new Map();
function nameW100(name){
  if(wCache.has(name)) return wCache.get(name);
  MEAS.font = '800 100px '+FONT_STACK;
  var w = MEAS.measureText(name).width*0.985;
  wCache.set(name,w); return w;
}
function fitCell(cw,ch,wRatio){
  var px=Math.max(2,cw*0.055), py=Math.max(2,ch*0.06);
  var iw=cw-px*2, ih=ch-py*2;
  if(iw<=5||ih<=5) return null;
  var fh=Math.min(iw/(1.45+wRatio), ih/1.85);
  var fv=Math.min(iw/Math.max(1.15,wRatio), ih/3.04);
  var mode = fh>=fv ? 'h':'v';
  return {font:Math.min(Math.max(fh,fv),cw*0.34,72), mode:mode, px:px, py:py};
}
function computeGrid(names,W,H){
  var n=names.length; if(!n||W<24||H<24) return null;
  var gap=Math.max(3,Math.min(W,H)*0.012);
  var wRatio=1; names.forEach(function(nm){ wRatio=Math.max(wRatio,nameW100(nm)/100); });
  var best=null;
  for(var cols=1; cols<=Math.min(n,16); cols++){
    var rows=Math.ceil(n/cols);
    var cw=(W-gap*(cols+1))/cols, ch=(H-gap*(rows+1))/rows;
    if(cw<18||ch<14) continue;
    var fit=fitCell(cw,ch,wRatio); if(!fit) continue;
    var wasted=cols*rows-n;
    var aspPen=1-0.10*Math.min(1.2,Math.abs(Math.log((cw/ch)/1.7)));
    var score=fit.font*(1-0.012*wasted)*aspPen;
    if(!best||score>best.score) best={cols:cols,rows:rows,gap:gap,font:fit.font,mode:fit.mode,px:fit.px,py:fit.py,score:score};
  }
  return best;
}
function fitNames(el){
  el.querySelectorAll('.nm').forEach(function(nm){
    nm.style.fontSize='';
    var f=parseFloat(getComputedStyle(nm).fontSize), guard=0;
    while(nm.scrollWidth>nm.clientWidth+1 && f>5 && guard++<60){ f=Math.max(5,f*0.93); nm.style.fontSize=f.toFixed(2)+'px'; }
  });
}
function paintGrid(el,view,animate){
  var map={}; view.students.forEach(function(s){ map[s.id]=s.completed; });
  el.querySelectorAll('.sBtn').forEach(function(b){
    var done=!!map[b.dataset.id], was=b.classList.contains('done');
    if(was!==done){
      b.classList.toggle('done',done);
      if(animate){ b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    }
    var st=b.querySelector('.st'), txt=done?'✓ 완료':'';
    if(st.textContent!==txt) st.textContent=txt;
  });
}
function renderGrid(el,view,interactive){
  var W=el.clientWidth,H=el.clientHeight;
  var names=view.students.map(function(s){ return s.name; });
  var g=computeGrid(names,W,H);
  if(!g){ el.innerHTML=''; el.dataset.sig='(none)'; return null; }
  var sig=[W,H,names.join(','),g.cols,g.rows,g.font.toFixed(2),g.mode].join('|');
  if(el.dataset.sig!==sig){
    el.dataset.sig=sig;
    el.style.gridTemplateColumns='repeat('+g.cols+',1fr)';
    el.style.gridAutoRows='1fr';
    el.style.gap=g.gap+'px'; el.style.padding=g.gap+'px';
    el.style.setProperty('--nf',g.font.toFixed(2)+'px');
    el.style.setProperty('--sf',(g.font*0.44).toFixed(2)+'px');
    el.style.setProperty('--bf',(g.font*0.6).toFixed(2)+'px');
    el.style.setProperty('--nb',(g.font*1.15).toFixed(2)+'px');
    el.style.setProperty('--px',g.px.toFixed(1)+'px');
    el.style.setProperty('--py',g.py.toFixed(1)+'px');
    el.classList.toggle('lay-v',g.mode==='v');
    el.classList.toggle('lay-h',g.mode==='h');
    var tag=interactive?'button':'div';
    el.innerHTML=view.students.map(function(s){
      return '<'+tag+' class="sBtn" data-id="'+s.id+'"'+(interactive?' type="button"':'')+'>'+
        '<span class="num">'+s.number+'</span><span class="nm">'+esc(s.name)+'</span><span class="st"></span></'+tag+'>';
    }).join('');
    fitNames(el);
  }
  paintGrid(el,view,interactive);
  g.shrunk=[].some.call(el.querySelectorAll('.nm'),function(e){ return !!e.style.fontSize; });
  return g;
}