/* common.js — 두 창 공유 유틸 + 학생 버튼 격자 엔진 (전역)
   버전: 4.0.2 (2026-12-09)
   교사용·학생용 창이 함께 로드합니다. 이 파일에는 주소·토큰·명단을 넣지 않습니다. */

var APP_VERSION = "4.0.2";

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
  var t = Date.now().toString(36);
  var r = Math.random().toString(36).slice(2, 8);
  if (r.length < 6) r += Math.random().toString(36).slice(2, 8 - r.length);
  return t + r;
}

function pad2(n){ return (n < 10 ? '0' : '') + n; }

function today(){
  var d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function fmtT(ts){
  if (!ts) return '—';
  var d = new Date(ts), n = new Date();
  var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  var sameDay = d.getFullYear() === n.getFullYear() &&
                d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return '오늘 ' + hm + ':' + pad2(d.getSeconds());
  var y = d.getFullYear() === n.getFullYear() ? '' : d.getFullYear() + '-';
  return y + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + hm;
}

/* ---------- 저장 요청 식별자 (google.js 사용) ---------- */
function generateUUID(){
  try{
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    if (window.crypto && crypto.getRandomValues){
      var b = new Uint8Array(16);
      crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = [];
      for (var i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1));
      return h.slice(0,4).join('') + '-' + h.slice(4,6).join('') + '-' +
             h.slice(6,8).join('') + '-' + h.slice(8,10).join('') + '-' + h.slice(10,16).join('');
    }
  }catch(e){}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c){
    var r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* 중복·변경 감지용 결정적 해시 (암호화 용도 아님) */
function simpleHash(str){
  var s = String(str == null ? '' : str);
  function fnv(seed){
    var h = seed >>> 0;
    for (var i = 0; i < s.length; i++){
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  return fnv(0x811c9dc5) + fnv(0x01000193);
}

/* ---------- 토스트 ---------- */
var _toastTimer = 0;
function toast(msg, actLabel, actFn, ms){
  var el = $('toast');
  if (!el) return;
  clearTimeout(_toastTimer);
  el.innerHTML = '';
  var span = document.createElement('span');
  span.textContent = msg;
  el.appendChild(span);
  if (actLabel && typeof actFn === 'function'){
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'tAct';
    b.textContent = actLabel;
    b.addEventListener('click', function(){
      clearTimeout(_toastTimer);
      el.classList.remove('show');
      actFn();
    });
    el.appendChild(b);
  }
  el.classList.add('show');
  _toastTimer = setTimeout(function(){ el.classList.remove('show'); }, ms || 2800);
}

/* ---------- 학생 버튼 격자 엔진 ----------
   el   : .sGrid 요소 (#stuGrid 또는 #pvGrid)
   v    : { students:[{id,number,name,completed}], ... }
   interactive : 학생 창 true, 교사 미리보기 false
   반환 : { cols, rows, shrunk } 또는 null
   style.css 가 사용하는 --nf --nb --bf --sf --py --px 와 lay-h / lay-v 를 설정합니다. */
function renderGrid(el, v, interactive){
  if (!el || !v) return null;
  var list = v.students || [];

  if (!list.length){
    el.innerHTML = '';
    el.className = 'sGrid';
    el.style.gridTemplateColumns = '';
    el.style.gridTemplateRows = '';
    el._sig = null;
    el._prev = null;
    return null;
  }

  var W = el.clientWidth, H = el.clientHeight;
  if (W < 24 || H < 24){
    if (!el._gridRetry){
      el._gridRetry = true;
      requestAnimationFrame(function(){
        el._gridRetry = false;
        renderGrid(el, v, interactive);
      });
    }
    return null;
  }

  var n = list.length, maxLen = 1, i;
  for (i = 0; i < n; i++){
    var L = String(list[i].name || '').length;
    if (L > maxLen) maxLen = L;
  }

  var gap = Math.max(3, Math.round(Math.min(W, H) * 0.014));
  var best = null;

  for (var cols = 1; cols <= n; cols++){
    var rows = Math.ceil(n / cols);
    var cw = (W - gap * (cols - 1)) / cols;
    var ch = (H - gap * (rows - 1)) / rows;
    if (cw < 22 || ch < 22) continue;

    var pad = Math.max(2, Math.min(14, Math.min(cw, ch) * 0.06));
    var horiz = (cw / ch) >= 1.85;
    var nf, nb, sf;

    if (horiz){
      nb = Math.min(cw * 0.30, (ch - pad * 2) * 0.52);
      nf = Math.min((cw - pad * 2 - nb) / (maxLen + 0.3), (ch - pad * 2) * 0.40);
      sf = Math.min((ch - pad * 2) * 0.19, nf * 0.5);
    } else {
      nb = Math.min(cw * 0.50, ch * 0.32);
      nf = Math.min((cw - pad * 2) / maxLen, ch * 0.24);
      sf = Math.min(ch * 0.13, nf * 0.52);
    }
    if (nb < 12 || nf < 6 || sf < 5) continue;

    var empty = cols * rows - n;
    var score = nf - empty * 0.35;
    if (!best || score > best.score + 0.001){
      best = { cols:cols, rows:rows, horiz:horiz, nf:nf, nb:nb, sf:sf, pad:pad, score:score };
    }
  }
  if (!best) return null;

  var shrunk = best.nf < 9;
  var NF = Math.min(64, Math.max(9, best.nf));
  var NB = Math.min(96, Math.max(14, best.nb));
  var SF = Math.min(28, Math.max(8, best.sf));
  var BF = Math.max(8, NB * 0.46);
  var PY = Math.max(2, best.pad);
  var PX = Math.max(3, best.pad);

  var sig = [best.cols, best.rows, best.horiz ? 'h' : 'v',
             NF.toFixed(2), NB.toFixed(2), SF.toFixed(2), BF.toFixed(2),
             PY.toFixed(2), PX.toFixed(2), gap,
             list.map(function(s){ return s.id + ':' + s.number + ':' + s.name; }).join('|')
            ].join('#');

  var byId = {};
  for (i = 0; i < n; i++) byId[list[i].id] = list[i];

  if (sig !== el._sig){
    el._sig = sig;
    el.className = 'sGrid ' + (best.horiz ? 'lay-h' : 'lay-v');
    el.style.gridTemplateColumns = 'repeat(' + best.cols + ',minmax(0,1fr))';
    el.style.gridTemplateRows = 'repeat(' + best.rows + ',minmax(0,1fr))';
    el.style.gap = gap + 'px';
    el.style.setProperty('--nf', NF.toFixed(2) + 'px');
    el.style.setProperty('--nb', NB.toFixed(2) + 'px');
    el.style.setProperty('--bf', BF.toFixed(2) + 'px');
    el.style.setProperty('--sf', SF.toFixed(2) + 'px');
    el.style.setProperty('--py', PY.toFixed(2) + 'px');
    el.style.setProperty('--px', PX.toFixed(2) + 'px');
    el.style.pointerEvents = interactive ? '' : 'none';

    var rem = n % best.cols;
    var lastStart = rem ? n - rem : -1;
    var offset = rem ? Math.floor((best.cols - rem) / 2) : 0;

    var html = [];
    for (i = 0; i < n; i++){
      var s = list[i];
      var pos = (i === lastStart && offset > 0) ? ' style="grid-column-start:' + (offset + 1) + '"' : '';
      html.push(
        '<button type="button" class="sBtn' + (s.completed ? ' done' : '') + '"' +
        ' data-id="' + esc(s.id) + '"' + pos +
        ' aria-pressed="' + (s.completed ? 'true' : 'false') + '"' +
        ' aria-label="' + esc(s.number + '번 ' + s.name + (s.completed ? ' 완료' : ' 미완료')) + '"' +
        (interactive ? '' : ' tabindex="-1"') + '>' +
        '<span class="num">' + esc(s.number) + '</span>' +
        '<span class="nm">' + esc(s.name) + '</span>' +
        '<span class="st">' + (s.completed ? '✓ 완료' : '') + '</span>' +
        '</button>'
      );
    }
    el.innerHTML = html.join('');

    var prev = {};
    for (i = 0; i < n; i++) prev[list[i].id] = !!list[i].completed;
    el._prev = prev;
    return { cols:best.cols, rows:best.rows, shrunk:shrunk };
  }

  /* 배치 유지 — 완료 상태만 갱신 (press 피드백 보존) */
  var prevMap = el._prev || {}, nextMap = {};
  var btns = el.querySelectorAll('.sBtn');
  for (i = 0; i < btns.length; i++){
    (function(b){
      var s = byId[b.dataset.id];
      if (!s) return;
      var done = !!s.completed, was = !!prevMap[b.dataset.id];
      if (b.classList.contains('done') !== done) b.classList.toggle('done', done);
      b.setAttribute('aria-pressed', done ? 'true' : 'false');
      b.setAttribute('aria-label', s.number + '번 ' + s.name + (done ? ' 완료' : ' 미완료'));
      var st = b.querySelector('.st'), txt = done ? '✓ 완료' : '';
      if (st && st.textContent !== txt) st.textContent = txt;
      if (done && !was){
        b.classList.remove('pop');
        void b.offsetWidth;
        b.classList.add('pop');
        b.addEventListener('animationend', function(){ b.classList.remove('pop'); }, { once:true });
      }
      nextMap[b.dataset.id] = done;
    })(btns[i]);
  }
  el._prev = nextMap;

  return { cols:best.cols, rows:best.rows, shrunk:shrunk };
}

/* ---------- 출처 경고 ---------- */
(function(){
  var w = $('fileWarn');
  if (w) w.style.display = GOOD ? 'none' : 'block';
})();