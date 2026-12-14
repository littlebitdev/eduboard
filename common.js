/* common.js — 두 창 공유 유틸 + 격자 엔진 + 안전장치 (전역)
   버전: 4.6.0
   교사용·학생용 창이 함께 로드합니다. 주소·토큰·명단은 넣지 않습니다. */

var APP_VERSION = "4.6.0";

var IS_STUDENT = (function(){
  try{ return new URLSearchParams(location.search).get('role') === 'student'; }
  catch(e){ return /(?:^|[?&])role=student(?:&|$)/.test(location.search); }
})();

var GOOD = location.protocol === 'https:';
var ORIGIN = location.origin;

/* ---------- 기본 유틸 ---------- */
function $(id){ return document.getElementById(id); }

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
  });
}

function now(){ return Date.now(); }

function rid(){
  var r = Math.random().toString(36).slice(2, 8);
  while(r.length < 6) r += Math.random().toString(36).slice(2, 4);
  return Date.now().toString(36) + r;
}

function pad2(n){ return (n < 10 ? '0' : '') + n; }

function today(){
  var d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate());
}

function fmtT(ts){
  if(!ts) return '—';
  var d = new Date(ts), n = new Date();
  if(isNaN(d.getTime())) return '—';
  var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  if(d.getFullYear()===n.getFullYear() && d.getMonth()===n.getMonth() && d.getDate()===n.getDate())
    return '오늘 ' + hm + ':' + pad2(d.getSeconds());
  var y = d.getFullYear()===n.getFullYear() ? '' : d.getFullYear() + '-';
  return y + pad2(d.getMonth()+1) + '-' + pad2(d.getDate()) + ' ' + hm;
}

function generateUUID(){
  try{
    if(window.crypto && crypto.randomUUID) return crypto.randomUUID();
    if(window.crypto && crypto.getRandomValues){
      var b = new Uint8Array(16); crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      var h = []; for(var i=0;i<16;i++) h.push((b[i]+0x100).toString(16).slice(1));
      return h.slice(0,4).join('')+'-'+h.slice(4,6).join('')+'-'+h.slice(6,8).join('')+'-'+h.slice(8,10).join('')+'-'+h.slice(10,16).join('');
    }
  }catch(e){}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c){
    var r = Math.random()*16|0; return (c==='x'?r:(r&0x3|0x8)).toString(16);
  });
}

/* ---------- 토스트 ---------- */
var _toastTimer = 0;
function toast(msg, actLabel, actFn, ms){
  var el = $('toast'); if(!el) return;
  clearTimeout(_toastTimer);
  el.innerHTML = '';
  var span = document.createElement('span');
  span.textContent = msg; el.appendChild(span);
  if(actLabel && typeof actFn === 'function'){
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'tAct'; b.textContent = actLabel;
    b.addEventListener('click', function(){
      clearTimeout(_toastTimer); el.classList.remove('show'); actFn();
    });
    el.appendChild(b);
  }
  el.classList.add('show');
  _toastTimer = setTimeout(function(){ el.classList.remove('show'); }, ms || 2800);
}

/* ---------- 학생 버튼 격자 엔진 ----------
   작은 미리보기부터 1920px 전자칠판까지 어떤 크기에서도 반드시 그립니다.
   style.css가 사용하는 --nf --nb --bf --sf --py --px 와 lay-h / lay-v를 설정합니다. */
function renderGrid(el, v, interactive){
  if(!el || !v) return null;
  var list = v.students || [];

  if(!list.length){
    el.innerHTML = '';
    el.className = 'sGrid';
    el.style.gridTemplateColumns = '';
    el.style.gridTemplateRows = '';
    el._sig = null; el._prev = null;
    return null;
  }

  var W = el.clientWidth, H = el.clientHeight;
  if(W < 12 || H < 12){
    if(!el._gridRetry){
      el._gridRetry = true;
      requestAnimationFrame(function(){ el._gridRetry = false; renderGrid(el, v, interactive); });
    }
    return null;
  }

  var n = list.length, maxLen = 1, i;
  for(i=0;i<n;i++){ var L = String(list[i].name||'').length; if(L>maxLen) maxLen = L; }

  var gap = Math.max(2, Math.round(Math.min(W,H) * 0.014));
  var best = null;

  for(var cols=1; cols<=n; cols++){
    var rows = Math.ceil(n/cols);
    var cw = (W - gap*(cols-1)) / cols;
    var ch = (H - gap*(rows-1)) / rows;
    if(cw < 12 || ch < 10) continue;

    var pad = Math.max(1, Math.min(14, Math.min(cw,ch) * 0.06));
    var compact = ch < 46;
    var horiz = (cw/ch) >= 1.85;
    var nf, nb, sf;

    if(horiz){
      nb = Math.min(cw*0.30, (ch-pad*2) * (compact ? 0.66 : 0.52));
      nf = Math.min((cw-pad*2-nb)/(maxLen+0.3), (ch-pad*2) * (compact ? 0.58 : 0.40));
      sf = compact ? Math.max(3.2, (ch-pad*2)*0.12) : Math.min((ch-pad*2)*0.19, nf*0.5);
    }else{
      nb = Math.min(cw*0.50, ch * (compact ? 0.27 : 0.32));
      nf = Math.min((cw-pad*2)/maxLen, ch * (compact ? 0.29 : 0.24));
      sf = compact ? Math.max(3.2, ch*0.10) : Math.min(ch*0.13, nf*0.52);
    }
    if(nb < 3 || nf < 3) continue;

    var empty = cols*rows - n;
    var score = nf - empty*0.35;
    if(!best || score > best.score + 0.001)
      best = { cols:cols, rows:rows, horiz:horiz, nf:nf, nb:nb, sf:sf, pad:pad, score:score };
  }

  if(!best){
    var c = Math.max(1, Math.ceil(Math.sqrt(n * (W/Math.max(H,1)))));
    var r = Math.ceil(n/c);
    var cw2 = (W - gap*(c-1))/c, ch2 = (H - gap*(r-1))/r;
    best = { cols:c, rows:r, horiz:(cw2/ch2)>=1.85,
             nf:Math.max(3, Math.min(cw2/maxLen, ch2*0.3)),
             nb:Math.max(3, Math.min(cw2*0.4, ch2*0.3)),
             sf:Math.max(3, ch2*0.12), pad:1, score:0 };
  }

  var shrunk = best.nf < 9;
  var NF = Math.min(64, Math.max(4.5, best.nf));
  var NB = Math.min(96, Math.max(5, best.nb));
  var SF = Math.min(28, Math.max(3.2, best.sf));
  var BF = Math.max(4.5, NB*0.46);
  var PY = Math.max(1, best.pad), PX = Math.max(1.5, best.pad);

  var sig = [best.cols, best.rows, best.horiz?'h':'v', NF.toFixed(2), NB.toFixed(2),
             SF.toFixed(2), BF.toFixed(2), PY.toFixed(2), PX.toFixed(2), gap,
             list.map(function(s){ return s.id+':'+s.number+':'+s.name; }).join('|')].join('#');

  var byId = {};
  for(i=0;i<n;i++) byId[list[i].id] = list[i];

  if(sig !== el._sig){
    el._sig = sig;
    el.className = 'sGrid ' + (best.horiz ? 'lay-h' : 'lay-v');
    el.style.gridTemplateColumns = 'repeat(' + best.cols + ',minmax(0,1fr))';
    el.style.gridTemplateRows = 'repeat(' + best.rows + ',minmax(0,1fr))';
    el.style.gap = gap + 'px';
    el.style.setProperty('--nf', NF.toFixed(2)+'px');
    el.style.setProperty('--nb', NB.toFixed(2)+'px');
    el.style.setProperty('--bf', BF.toFixed(2)+'px');
    el.style.setProperty('--sf', SF.toFixed(2)+'px');
    el.style.setProperty('--py', PY.toFixed(2)+'px');
    el.style.setProperty('--px', PX.toFixed(2)+'px');
    el.style.pointerEvents = interactive ? '' : 'none';

    var rem = n % best.cols;
    var lastStart = rem ? n - rem : -1;
    var offset = rem ? Math.floor((best.cols - rem)/2) : 0;

    var html = [];
    for(i=0;i<n;i++){
      var s = list[i];
      var pos = (i===lastStart && offset>0) ? ' style="grid-column-start:'+(offset+1)+'"' : '';
      html.push(
        '<button type="button" class="sBtn'+(s.completed?' done':'')+'"'+
        ' data-id="'+esc(s.id)+'"'+pos+
        ' aria-pressed="'+(s.completed?'true':'false')+'"'+
        ' aria-label="'+esc(s.number+'번 '+s.name+(s.completed?' 완료':' 미완료'))+'"'+
        (interactive?'':' tabindex="-1"')+'>'+
        '<span class="num">'+esc(s.number)+'</span>'+
        '<span class="nm">'+esc(s.name)+'</span>'+
        '<span class="st">'+(s.completed?'✓ 완료':'')+'</span>'+
        '</button>'
      );
    }
    el.innerHTML = html.join('');
    var pv = {};
    for(i=0;i<n;i++) pv[list[i].id] = !!list[i].completed;
    el._prev = pv;
    return { cols:best.cols, rows:best.rows, shrunk:shrunk };
  }

  /* 배치 유지 — 완료 상태만 갱신 (터치 press 피드백 보존) */
  var prevMap = el._prev || {}, nextMap = {};
  var btns = el.querySelectorAll('.sBtn');
  for(i=0;i<btns.length;i++){
    (function(b){
      var s = byId[b.dataset.id]; if(!s) return;
      var done = !!s.completed, was = !!prevMap[b.dataset.id];
      if(b.classList.contains('done') !== done) b.classList.toggle('done', done);
      b.setAttribute('aria-pressed', done?'true':'false');
      b.setAttribute('aria-label', s.number+'번 '+s.name+(done?' 완료':' 미완료'));
      var st = b.querySelector('.st'), txt = done ? '✓ 완료' : '';
      if(st && st.textContent !== txt) st.textContent = txt;
      if(done && !was){
        b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
        b.addEventListener('animationend', function(){ b.classList.remove('pop'); }, { once:true });
      }
      nextMap[b.dataset.id] = done;
    })(btns[i]);
  }
  el._prev = nextMap;
  return { cols:best.cols, rows:best.rows, shrunk:shrunk };
}

/* ================= 안전장치 1 — 교사용 창 닫기 경고 =================
   미저장 탭 / 저장 중 / 결과 불확실 상태면 닫기·새로고침 시 확인 창.
   판별은 teacher.js가 화면에 그려둔 상태를 읽습니다.
   ⚠ teacher.js 수정 시 아래 세 가지를 유지해야 합니다.
     - #tabs .tab.dirty   (미저장 탭)
     - #saveBtn 텍스트의 "저장 중"
     - #saveUncertainBanner 의 display
   브라우저 정책상 문구는 임의로 바꿀 수 없고 기본 안내가 표시됩니다. */
function eduboardUnsavedState(){
  /* 이 PC 저장 모드에서는 데이터가 자동 보관되므로 '시트 [저장] 안 함'은 경고 대상이 아님.
     시트 모드에서만 미저장 탭을 센다. (저장 중·불확실 상태는 항상 경고) */
  var sheetMode = document.body && document.body.dataset.sheetMode === '1';
  var dirtyTabs = sheetMode ? document.querySelectorAll('#tabs .tab.dirty').length : 0;
  var sb = $('saveBtn');
  var saving = !!(sb && /저장 중/.test(sb.textContent || ''));
  var banner = $('saveUncertainBanner');
  var uncertain = !!(banner && banner.style.display && banner.style.display !== 'none');
  return { dirtyTabs:dirtyTabs, saving:saving, uncertain:uncertain,
           any:(dirtyTabs > 0 || saving || uncertain) };
}

/* ================= 안전장치 2 — 학생 창 오조작 차단 =================
   우클릭 메뉴, 길게 누르기 콜아웃, 텍스트 선택, 드래그,
   더블탭·핀치 확대, Ctrl+휠 확대를 막습니다.
   완료 터치(pointerdown)는 영향받지 않습니다. */
function eduboardGuardStudent(){
  var root = document.documentElement;
  try{
    root.style.webkitTouchCallout = 'none';
    root.style.webkitUserSelect = 'none';
    root.style.userSelect = 'none';
    root.style.webkitTapHighlightColor = 'transparent';
    root.style.touchAction = 'manipulation';
  }catch(e){}

  function block(type){
    document.addEventListener(type, function(e){ e.preventDefault(); },
      { capture:true, passive:false });
  }
  block('contextmenu');
  block('selectstart');
  block('dragstart');
  block('gesturestart');
  block('gesturechange');
  block('gestureend');

  /* 더블탭 확대 보조 차단 — 클릭 합성만 막으므로 완료 터치에는 영향 없음 */
  var lastEnd = 0;
  document.addEventListener('touchend', function(e){
    var t = Date.now();
    if(t - lastEnd < 350) e.preventDefault();
    lastEnd = t;
  }, { capture:true, passive:false });

  /* 두 손가락 이동(핀치 확대·스크롤)만 차단, 단일 손가락 터치는 통과 */
  document.addEventListener('touchmove', function(e){
    if(e.touches && e.touches.length > 1) e.preventDefault();
  }, { capture:true, passive:false });

  /* Ctrl + 휠 확대 차단 (레이아웃 틀어짐 방지) */
  document.addEventListener('wheel', function(e){
    if(e.ctrlKey) e.preventDefault();
  }, { capture:true, passive:false });
}

/* ---------- 초기화 ---------- */
(function(){
  var w = $('fileWarn');
  if(w) w.style.display = GOOD ? 'none' : 'block';

  if(IS_STUDENT){
    eduboardGuardStudent();
  }else{
    window.addEventListener('beforeunload', function(e){
      var st = eduboardUnsavedState();
      if(!st.any) return;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });
  }
})();