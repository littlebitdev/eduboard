/* student.js — 학생용 창 (표시 전용)
 * 교사용 창이 보내는 상태 스냅샷을 화면에 그리고,
 * 학생의 터치/탭 전환을 postMessage로 교사용 창에 전달만 합니다.
 * 이 창은 IndexedDB에 저장하지 않습니다.
 */
(function(){
"use strict";
if(!IS_STUDENT) return;   /* 학생 창이 아니면 아무것도 하지 않음 */

document.body.classList.add('student');

var boot = rid();
var connected = false, rejected = false, lastPong = 0, view = null, lastTab = null;

function openerOk(){ return window.opener && !window.opener.closed; }

function send(m){
  try{ if(openerOk()) window.opener.postMessage(m, ORIGIN); }catch(e){}
}

function chip(){
  var c = $('stuChip');
  c.textContent = rejected ? '연결 거부됨' : connected ? '연결됨 ✓' : '끊김 — 재시도 중';
  c.className = 'stuChip ' + (connected ? 'ok' : 'bad');
}

function overlay(show, t, m){
  $('sOverlay').classList.toggle('show', show);
  if(t) $('sOTitle').textContent = t;
  if(m) $('sOMsg').textContent = m;
  $('sReconn').style.display = rejected ? 'none' : '';
}

function renderStudentTabs(){
  var el = $('stuTabs');
  if(!view || !view.tabs) return;
  /* 보여줄 탭이 1개뿐이면 탭 줄 자체를 숨겨 학생이 헷갈리지 않게 함 */
  el.style.display = view.tabs.length > 1 ? '' : 'none';
  var sig = view.tabs.map(function(t){ return t.id+':'+t.title; }).join('|');
  if(el.dataset.sig !== sig){
    el.dataset.sig = sig;
    el.innerHTML = view.tabs.map(function(t){
      return '<button type="button" class="stuTab" data-tab-id="'+t.id+'"><span class="tt">'+esc(t.title)+'</span><span class="tc"></span></button>';
    }).join('');
  }
  el.querySelectorAll('.stuTab').forEach(function(b){
    var t = view.tabs.find(function(x){ return x.id===b.dataset.tabId; });
    if(!t) return;
    b.classList.toggle('on', t.id===view.tabId);
    var c = b.querySelector('.tc');
    var txt = (t.total>0 && t.done===t.total ? '✓ ' : '') + t.done + '/' + t.total;
    if(c.textContent !== txt) c.textContent = txt;
  });
  if(lastTab !== view.tabId){
    lastTab = view.tabId;
    var on = el.querySelector('.stuTab.on');
    if(on && on.scrollIntoView){ try{ on.scrollIntoView({block:'nearest',inline:'center',behavior:'smooth'}); }catch(e){} }
  }
}

function applyView(){
  if(!view || view.empty) return;
  $('stuTitle').textContent = view.title;
  $('stuDate').textContent = view.date;
  $('stuDone').textContent = view.done;
  $('stuTotal').textContent = ' / ' + view.total;
  $('stuWrap').style.height = view.pct + '%';
  renderStudentTabs();
  renderGrid($('stuGrid'), view, true);
}

window.addEventListener('message', function(e){
  if(!GOOD || e.origin!==ORIGIN || e.source!==window.opener) return;
  var d = e.data || {};
  if(d.type==='welcome' || d.type==='state'){
    connected = true; lastPong = now(); view = d.view;
    applyView(); chip();
    if(view && view.empty){
      overlay(true,'지금 보여줄 활동이 없습니다','선생님이 활동을 열어 주면 이 화면에 나타납니다.');
      $('sReconn').style.display = 'none';
    } else {
      overlay(false);
    }
  } else if(d.type==='pong'){
    lastPong = now();
    if(!connected){ connected = true; chip(); overlay(false); }
  } else if(d.type==='reject'){
    rejected = true; connected = false; chip();
    overlay(true,'다른 학생용 창이 이미 연결되어 있습니다','이 창은 닫아 주세요. 교사용 화면에서 [학생용 화면 열기]를 누르면 기존 창이 재사용됩니다.');
  } else if(d.type==='bye'){
    connected = false; chip();
    overlay(true,'교사용 화면이 닫혔습니다','교사용 화면을 다시 열고 [학생용 화면 열기]를 눌러 주세요. 임시 작업은 사라지지 않습니다.');
  }
});

$('stuTabs').addEventListener('pointerdown', function(e){
  var btn = e.target.closest('.stuTab');
  if(!btn || !view) return;
  e.preventDefault();
  var tabId = btn.dataset.tabId;
  if(tabId===view.tabId || !connected) return;
  send({type:'switchTab', tabId:tabId});
});

$('stuGrid').addEventListener('pointerdown', function(e){
  var b = e.target.closest('.sBtn');
  if(!b) return;
  e.preventDefault();
  if(!connected || rejected || !view) return;
  if(view.palm && (e.width>70 || e.height>70)) return;
  b.classList.add('press');
  setTimeout(function(){ b.classList.remove('press'); }, 150);
  send({type:'touch', studentId:b.dataset.id, tabId:view.tabId, ts:now()});
});

$('sReconn').addEventListener('click', function(){
  if(!openerOk()){
    overlay(true,'교사용 창을 찾을 수 없습니다','교사용 화면을 다시 열고 [학생용 화면 열기]를 눌러 주세요.');
    return;
  }
  overlay(true,'다시 연결을 시도하고 있습니다','잠시만 기다려 주세요.');
  send({type:'hello', boot:boot});
});

$('fsBtn').addEventListener('click', function(){
  if(document.fullscreenElement){ document.exitFullscreen(); }
  else{ document.documentElement.requestFullscreen().catch(function(){}); }
});

document.addEventListener('fullscreenchange', function(){
  $('fsBtn').textContent = document.fullscreenElement ? '⛶ 화면 축소' : '⛶ 전체 화면';
  requestAnimationFrame(applyView);
});

var raf = 0;
window.addEventListener('resize', function(){
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(applyView);
});

document.addEventListener('visibilitychange', function(){
  if(!document.hidden && openerOk()) send({type:'hello', boot:boot});
});

setInterval(function(){
  if(rejected) return;
  if(connected && now()-lastPong>5000){
    connected = false; chip();
    overlay(true,'교사용 화면과 연결이 끊어졌습니다','자동으로 다시 연결을 시도하고 있습니다. 교사용 창이 새로고침 중이라면 수 초 내 복구됩니다.');
  }
  if(openerOk()) send(connected ? {type:'ping', boot:boot} : {type:'hello', boot:boot});
  else if(!connected) overlay(true,'교사용 창을 찾을 수 없습니다','교사용 화면에서 [학생용 화면 열기]를 눌러 주세요.');
}, 2000);

window.addEventListener('pagehide', function(){ send({type:'bye'}); });

if(openerOk()) send({type:'hello', boot:boot});
else overlay(true,'교사용 창에서 열어 주세요','이 화면은 교사용 화면의 [학생용 화면 열기] 버튼으로 열어야 합니다.');

chip();
})();