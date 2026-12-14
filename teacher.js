/* teacher.js — 교사용 창 (유일한 데이터 주인)
   버전: 4.6.0
   저장소 모드(로컬 기본 / 시트 선택) · 로컬 아카이브(마감 확정) · 이름 스냅샷
   미전송 업로드 · 외부 백업 폴더(FSA) live+월 사본 · 백업 경과일 · persist()
   기록 보기 출처 표시 · 집계 검증(자체/교차) */
(function(){
"use strict";
if(IS_STUDENT) return;

document.body.classList.add('teacher');
$('browserPill').textContent=(navigator.userAgent.includes('Edg/')?'Edge'
  :navigator.userAgent.includes('Whale/')?'웨일'
  :navigator.userAgent.includes('Chrome/')?'Chrome':'브라우저')+' 사용 중';
$('verPill').textContent='v'+APP_VERSION;

var HAS_GOOGLE=(typeof window.GoogleSync!=='undefined')&&!!window.GoogleSync;

const NAMES=['김하늘','이도윤','박서아','최시우','정하윤','강지호','조은서','윤도현','임채아','한주원','오시온','서유준','신아린','황건우','안소율','송민재','류다온','백이준','남지우','문가온','양서진','고은우','손태오','배나율','진해솔','엄도겸','채리안','표지안','탁서준','하은찬','노아람','도연우'];
const SUR=['김','이','박','최','정','강','조','윤','임','한','오','서','신','황','안','송','류','백','남','문','양','고','손','배','진','엄','채','표','탁','하','노','도'];
const GA=['하','도','서','시','지','은','채','주','유','아','건','소','민','다','이','가','태','나','해','리','연','준','예','슬','봄','별','솔','온','율','담','라','우'];
const GB=['늘','윤','아','우','호','서','현','원','온','준','린','율','재','이','진','오','겸','안','찬','람','희','빈','영','혁','연','수','정','민','경','환','섭','욱'];
function virtualName(i){
  if(i<NAMES.length)return NAMES[i];
  const k=i-NAMES.length;
  return SUR[(k*7)%SUR.length]+GA[(k*11+3)%GA.length]+GB[(k*13+5)%GB.length];
}

const S={students:[],tabs:[],works:{},marks:{},
  settings:{pct:50,cooldown:400,palm:true,activeTab:null,rosterKind:'virtual',
    storageMode:'local',lastBackupAt:null,lastSnapshotMonth:null,storagePersisted:null},
  storageOk:true,studentCurrentTab:null};
let db=null,queue=Promise.resolve(),view='status',freshId=null,rSig=null,tSig=null,freshTab=null;
const session=rid(); let studentWin=null,connected=false,lastSeen=0;
const lastTouch={};
function enqueue(fn){queue=queue.then(fn).catch(e=>console.error(e));return queue;}

/* 로컬 아카이브(마감 확정 기록) 인메모리 캐시 */
let seriesMap={};      /* seriesKey -> series */
let archiveMap={};     /* seriesKey -> { studentId -> row } */
let dirHandle=null;    /* 외부 백업 폴더 핸들 */

/* ---------- 기간 유틸 (서버와 동일 로직) ---------- */
function periodOf(v){
  var s=dateOnly(v);
  var m=String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m)return {month:'',quarter:'',semester:'',monthLabel:'날짜 없음',quarterLabel:'날짜 없음',semesterLabel:'날짜 없음'};
  var y=Number(m[1]),mo=Number(m[2]);
  var q=Math.floor((mo-1)/3)+1, sy=(mo>=3)?y:y-1, term=(mo>=3&&mo<=8)?1:2;
  return {month:y+'-'+pad2(mo),quarter:y+'-Q'+q,semester:sy+'-T'+term,
    monthLabel:y+'-'+pad2(mo),quarterLabel:y+' '+q+'분기',semesterLabel:sy+' '+term+'학기'};
}
function dateOnly(v){
  if(!v)return '';
  if(v instanceof Date)return v.getFullYear()+'-'+pad2(v.getMonth()+1)+'-'+pad2(v.getDate());
  var m=String(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m?m[1]+'-'+pad2(Number(m[2]))+'-'+pad2(Number(m[3])):'';
}
function md(s){var d=dateOnly(s);return d?d.slice(5,7)+'/'+d.slice(8,10):'';}
function monthKey(ts){var d=new Date(ts);return d.getFullYear()+'-'+pad2(d.getMonth()+1);}

/* ---------- IndexedDB (v2: series·archive·handles 추가) ---------- */
function openDB(){return new Promise((res,rej)=>{
  const r=indexedDB.open('eduboard-app',2);
  r.onupgradeneeded=()=>{const d=r.result;
    if(!d.objectStoreNames.contains('students'))d.createObjectStore('students',{keyPath:'id'});
    if(!d.objectStoreNames.contains('tabs'))d.createObjectStore('tabs',{keyPath:'id'});
    if(!d.objectStoreNames.contains('works'))d.createObjectStore('works',{keyPath:'id'});
    if(!d.objectStoreNames.contains('marks'))d.createObjectStore('marks',{keyPath:['workId','studentId']});
    if(!d.objectStoreNames.contains('settings'))d.createObjectStore('settings',{keyPath:'key'});
    if(!d.objectStoreNames.contains('series'))d.createObjectStore('series',{keyPath:'seriesKey'});
    if(!d.objectStoreNames.contains('archive'))d.createObjectStore('archive',{keyPath:['seriesKey','studentId']});
    if(!d.objectStoreNames.contains('handles'))d.createObjectStore('handles',{keyPath:'key'});};
  /* 업그레이드가 다른 창 때문에 막히면 조용히 멈추지 않고 안내합니다 */
  r.onblocked=()=>{toast('이전 버전의 교사용 창이 열려 있어 저장소 업그레이드가 대기 중입니다. 다른 교사용 창(탭)을 모두 닫아 주세요.',null,null,15000);};
  r.onsuccess=()=>{
    const d=r.result;
    d.onversionchange=()=>{d.close();if(db===d)db=null;
      toast('다른 창에서 저장소가 업그레이드되었습니다. 이 창을 새로고침(Ctrl+Shift+R)해 주세요.',null,null,15000);};
    res(d);};
  r.onerror=()=>rej(r.error);});}

function putMany(pairs){return new Promise((res,rej)=>{
  if(!db){rej(new Error('DB 미준비'));return;}
  if(!pairs.length){res();return;}
  const stores=[...new Set(pairs.map(p=>p[0]))];
  const tx=db.transaction(stores,'readwrite');
  pairs.forEach(([s,o])=>tx.objectStore(s).put(o));
  tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  tx.onabort=()=>rej(tx.error||new Error('트랜잭션 중단'));});}

function getAll(store){return new Promise((res,rej)=>{
  const rq=db.transaction(store,'readonly').objectStore(store).getAll();
  rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error);});}

function persistAll(){return new Promise((res,rej)=>{
  if(!db){rej(new Error('DB 미준비'));return;}
  const tx=db.transaction(['students','tabs','works','marks','settings'],'readwrite');
  const ss=tx.objectStore('students'); ss.clear(); S.students.forEach(s=>ss.put(s));
  const ts=tx.objectStore('tabs'); ts.clear(); S.tabs.forEach(t=>ts.put(t));
  const ws=tx.objectStore('works'); ws.clear(); Object.values(S.works).forEach(w=>ws.put(w));
  const ms=tx.objectStore('marks'); ms.clear();
  Object.values(S.marks).forEach(m=>Object.values(m).forEach(r=>ms.put(r)));
  tx.objectStore('settings').put({key:'app',value:S.settings});
  tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  tx.onabort=()=>rej(tx.error||new Error('트랜잭션 중단'));});}

/* 마감 기록(series·archive)을 메모리 내용 그대로 통째로 교체 저장 — 백업 복원·되돌리기에서만 사용 */
function persistArchiveAll(){return new Promise((res,rej)=>{
  if(!db){rej(new Error('DB 미준비'));return;}
  const tx=db.transaction(['series','archive'],'readwrite');
  const ss=tx.objectStore('series'); ss.clear();
  Object.keys(seriesMap).forEach(k=>ss.put(seriesMap[k]));
  const as=tx.objectStore('archive'); as.clear();
  Object.keys(archiveMap).forEach(k=>Object.keys(archiveMap[k]).forEach(i=>as.put(archiveMap[k][i])));
  tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  tx.onabort=()=>rej(tx.error||new Error('트랜잭션 중단'));});}

function saveAll(){enqueue(async()=>{try{await persistAll();storageOkAgain();}catch(e){storageFail(e);}});}
async function saveSettings(){if(!db)return; /* 시작 직후 저장소 준비 전에는 건너뜀 (부팅이 설정을 저장함) */
  await putMany([['settings',{key:'app',value:S.settings}]]);}
function storageFail(e){S.storageOk=false;$('storeWarn').style.display='block';console.error(e);}
function storageOkAgain(){if(!S.storageOk){S.storageOk=true;$('storeWarn').style.display='none';}}

$('storeRetry').addEventListener('click',async()=>{
  try{
    if(!db)db=await openDB();
    await persistAll(); storageOkAgain();
    toast('임시 저장이 정상으로 돌아왔습니다.'); renderTeacher();
  }catch(e){storageFail(e);toast('여전히 저장할 수 없습니다. 시크릿 창/브라우저 데이터 설정을 확인하세요.');}
});

/* ---------- 상태 조립 ---------- */
const activeStudents=()=>S.students.filter(s=>s.active).sort((a,b)=>a.number-b.number);
const sortedStudents=()=>S.students.slice().sort((a,b)=>a.number-b.number);
const sortedTabs=()=>S.tabs.slice().sort((a,b)=>a.order-b.order);
const nextNumber=()=>S.students.reduce((a,s)=>Math.max(a,s.number),0)+1;
const curTab=()=>S.tabs.find(t=>t.id===S.settings.activeTab)||sortedTabs()[0]||null;
const curWork=()=>{const t=curTab();return t?S.works[t.workId]:null;};
const dirtyCount=()=>S.tabs.filter(t=>S.works[t.workId]&&S.works[t.workId].revision>S.works[t.workId].savedRevision).length;
const isSheetMode=()=>S.settings.storageMode==='sheet'&&HAS_GOOGLE&&GoogleSync.isConfigValid();

/* 학생 화면에 보이는 탭만 (tab.studentHidden 이 true 면 숨김. 교사용 화면에서는 항상 보임) */
const studentVisibleTabs=()=>sortedTabs().filter(x=>!x.studentHidden);

function buildView(forStudent){
  let t;
  if(forStudent){
    const vis=studentVisibleTabs();
    if(!vis.length)return {empty:true,tabs:[],students:[],done:0,total:0,pct:S.settings.pct,palm:S.settings.palm};
    const pick=id=>vis.find(x=>x.id===id);
    t=pick(S.studentCurrentTab)||pick(S.settings.activeTab)||vis[0];
  }else{
    t=S.tabs.find(x=>x.id===S.settings.activeTab)||sortedTabs()[0];
  }
  if(!t)return null;
  const w=S.works[t.workId]; if(!w)return null;
  const act=activeStudents(), m=S.marks[w.id]||{}; let done=0;
  const list=act.map(s=>{const c=!!(m[s.id]&&m[s.id].completed);if(c)done++;
    return {id:s.id,number:s.number,name:s.name,completed:c};});
  const v={tabId:t.id,title:t.title,date:t.date,students:list,done,total:list.length,
    pct:S.settings.pct,palm:S.settings.palm,rev:w.revision};
  if(forStudent){
    v.tabs=studentVisibleTabs().map(x=>{
      const xm=S.marks[x.workId]||{};
      return {id:x.id,title:x.title,done:act.filter(s=>xm[s.id]&&xm[s.id].completed).length,total:act.length};
    });
  }
  return v;
}

function sendSnapshot(){try{if(studentWin&&!studentWin.closed)studentWin.postMessage({type:'state',session,view:buildView(true)},ORIGIN);}catch(e){}}
function touchAllWorks(){const n=now();Object.values(S.works).forEach(w=>{w.revision++;w.lastChangeAt=n;});}
function bumpWork(w){if(w){w.revision++;w.lastChangeAt=now();}}

function requestToggle(sid,tabId){
  const t=S.tabs.find(x=>x.id===tabId); if(!t){sendSnapshot();return;}
  const w=S.works[t.workId]; if(!w){sendSnapshot();return;}
  const key=w.id+':'+sid,n=now();
  if(n-(lastTouch[key]||0)<S.settings.cooldown)return;
  lastTouch[key]=n;
  enqueue(async()=>{
    const m=S.marks[w.id]||(S.marks[w.id]={});
    const next=!(m[sid]&&m[sid].completed);
    const rec={workId:w.id,studentId:sid,completed:next,changedAt:n};
    m[sid]=rec; bumpWork(w);
    try{await putMany([['marks',rec],['works',w]]);storageOkAgain();}catch(e){storageFail(e);}
    renderTeacher(); sendSnapshot();
  });
}

/* ---------- 학생 화면 표시 / 숨김 ---------- */
const EYE_ON='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';

function saveTabsOnly(){
  enqueue(async()=>{try{await putMany(S.tabs.map(t=>['tabs',t]));storageOkAgain();}catch(e){storageFail(e);}});
}
function visibilityNote(){
  return studentVisibleTabs().length?'':' (보여줄 탭이 없어 학생 화면에는 안내 문구가 나옵니다)';
}
function setTabVisibility(id,show){
  const t=S.tabs.find(x=>x.id===id); if(!t)return;
  if(!!t.studentHidden===!show)return;
  t.studentHidden=!show; tSig=null;
  saveTabsOnly(); renderTeacher(); sendSnapshot();
  toast(show?'「'+t.title+'」을 학생 화면에 표시합니다.'
            :'「'+t.title+'」을 학생 화면에서 숨겼습니다. 교사용 화면에서는 그대로 쓸 수 있습니다.'+visibilityNote());
}
function setTabsVisibility(pred,msg){
  S.tabs.forEach(t=>{t.studentHidden=!pred(t);});
  tSig=null; saveTabsOnly(); renderTeacher(); sendSnapshot();
  toast(msg+visibilityNote());
}

/* ---------- 렌더 ---------- */
function renderTabs(){
  const el=$('tabs'); el.innerHTML='';
  try{document.body.dataset.sheetMode=isSheetMode()?'1':'0';}catch(e){}
  const act=activeStudents().length, ct=curTab();
  sortedTabs().forEach(t=>{
    const w=S.works[t.workId],m=S.marks[t.workId]||{};
    const done=activeStudents().filter(s=>m[s.id]&&m[s.id].completed).length;
    const hid=!!t.studentHidden;
    const b=document.createElement('button');
    b.className='tab'+(ct&&t.id===ct.id?' on':'')+((w&&w.revision>w.savedRevision)?' dirty':'')+(hid?' hid':'');
    b.innerHTML='<span class="dot" title="확정 저장 안 됨"></span>'+esc(t.title)+' <span class="cnt">'+done+'/'+act+'</span>'+
      '<span class="eye'+(hid?' off':'')+'" role="button" aria-label="'+esc(t.title)+(hid?' — 학생 화면에서 숨김. 눌러서 표시':' — 학생 화면에 표시 중. 눌러서 숨기기')+'" title="'+(hid?'학생 화면에서 숨김 — 눌러서 표시':'학생 화면에 표시 중 — 눌러서 숨기기')+'">'+(hid?EYE_OFF:EYE_ON)+'</span>';
    b.title=t.title+' ('+t.date+') — 더블클릭하면 탭 관리';
    b.addEventListener('click',()=>{if(S.settings.activeTab===t.id)return;
      S.settings.activeTab=t.id;enqueue(saveSettings);renderTeacher();});
    b.addEventListener('dblclick',openTabMgr);
    const eye=b.querySelector('.eye');
    eye.addEventListener('click',ev=>{ev.stopPropagation();setTabVisibility(t.id,!!t.studentHidden);});
    eye.addEventListener('dblclick',ev=>ev.stopPropagation());
    el.appendChild(b);
  });
  const add=document.createElement('button');
  add.className='tabAdd';add.textContent='+ 탭';
  add.addEventListener('click',openModal); el.appendChild(add);
  const mgr=document.createElement('button');
  mgr.className='tabMgr';mgr.textContent='탭 관리';
  mgr.addEventListener('click',openTabMgr); el.appendChild(mgr);
}

function renderStatus(){
  const v=buildView(false); if(!v)return;
  $('curTitle').textContent=v.title+' — 현황';
  $('cDone').textContent=v.done; $('cUndone').textContent=v.total-v.done; $('cTotal').textContent=v.total;
  const w=curWork(), dirty=!!(w&&w.revision>w.savedRevision);
  const dp=$('dirtyPill');
  dp.textContent=dirty?'● 미저장 (확정 저장 전)':'변경 없음';
  dp.className='pill '+(dirty?'warn':'ok');
  const mk=(s,done)=>'<button class="sChip'+(done?' done':'')+'" data-id="'+s.id+'">'+(done?'✓ ':'')+s.number+' '+esc(s.name)+'</button>';
  $('doneList').innerHTML=v.students.filter(s=>s.completed).map(s=>mk(s,true)).join('')||'<span style="font-size:12.5px;color:var(--muted)">아직 없습니다</span>';
  $('undoneList').innerHTML=v.students.filter(s=>!s.completed).map(s=>mk(s,false)).join('')||'<span style="font-size:12.5px;color:var(--muted)">'+(v.total?'전원 완료! 🎉':'명단에 활성 학생이 없습니다')+'</span>';
  renderMeta();
}

function renderMeta(){
  const w=curWork(),t=curTab(); if(!w||!t)return;
  const inactive=S.students.length-activeStudents().length;
  const sealed=Object.keys(seriesMap).length;
  $('metaLine').innerHTML=
    '마지막 변경: <b>'+fmtT(w.lastChangeAt)+'</b> · 작업 날짜: <b>'+esc(t.date)+'</b><br>'+
    '확정(마감) 기록: <b>'+sealed+'회차</b> · 미저장 탭 <b>'+dirtyCount()+'개</b><br>'+
    '임시 저장: <b>'+(S.storageOk?'이 PC에 저장됨 ✓':'실패 ⚠ 위 경고 확인')+'</b>'+(inactive>0?' · 비활성 '+inactive+'명(기록 보존)':'');
}

function renderRoster(){
  const all=sortedStudents(), act=all.filter(s=>s.active).length;
  const kind=!all.length?'<span class="pill mute">명단 없음</span>'
    :(S.settings.rosterKind==='restored'?'<span class="pill warn">복원됨 — 이름 확인</span>'
    :(S.settings.rosterKind==='real'?'<span class="pill ok">내 명단</span>':'<span class="pill warn">가상 명단</span>'));
  $('rStats').innerHTML='전체 <b>'+all.length+'</b>명 · 활성 <b>'+act+'</b>명 · 비활성 <b>'+(all.length-act)+'</b>명 '+kind;
  $('nVal').textContent=act+'명';
  $('rReset').disabled=!all.length;
  if(document.activeElement!==$('qNum'))$('qNum').value=nextNumber();
  const body=$('rBody'), ae=document.activeElement;
  const editing=ae&&body.contains(ae)&&(ae.classList.contains('rName')||ae.classList.contains('rNum'));
  const sig=all.length?all.map(s=>s.id+':'+s.number+':'+s.name).join('|'):'(none)';
  if(sig!==rSig&&!editing){
    rSig=sig;
    body.innerHTML=all.length?all.map(s=>
      '<tr data-id="'+s.id+'">'+
      '<td><label class="sw"><input type="checkbox" class="rActive"'+(s.active?' checked':'')+
      ' aria-label="'+esc(s.name)+' 활성"><i></i></label></td>'+
      '<td><input class="rIn rNum" type="number" min="1" max="999" step="1" value="'+s.number+'" aria-label="번호"></td>'+
      '<td><input class="rIn rName" type="text" maxlength="20" value="'+esc(s.name)+'" aria-label="이름"></td>'+
      '<td><button type="button" class="rDel" title="삭제" aria-label="'+esc(s.name)+' 삭제">'+
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></td></tr>').join('')
      :'<tr><td colspan="4" class="rEmpty">명단이 비어 있습니다.<br>아래 입력창에 이름을 치고 <b>Enter</b>를 눌러 한 명씩 추가하세요.</td></tr>';
    if(freshId){
      const row=body.querySelector('tr[data-id="'+freshId+'"]');
      if(row){row.classList.add('fresh');try{row.scrollIntoView({block:'nearest'});}catch(e){}}
    }
  }
  const rows={}; body.querySelectorAll('tr[data-id]').forEach(tr=>rows[tr.dataset.id]=tr);
  all.forEach(s=>{
    const tr=rows[s.id]; if(!tr)return;
    tr.classList.toggle('off',!s.active);
    const cb=tr.querySelector('.rActive'); if(cb&&cb.checked!==s.active)cb.checked=s.active;
  });
  freshId=null;
  $('rMeta').innerHTML='명단 변경은 즉시 이 PC에 저장되고 학생용 화면에 반영됩니다. '+
    '확정 기록은 <b>[마감]</b>을 눌러야 남습니다. 삭제·초기화는 실행 직후 <b>되돌리기</b>로 복구할 수 있습니다.';
  if(!($('qMsg').className||'').includes('ok'))qIdle();
}

function renderPreview(){
  const v=buildView(false); if(!v)return;
  $('pvTop').style.height=(100-v.pct)+'%';
  $('pvGrid').style.height=v.pct+'%';
  $('pvTop').style.fontSize=Math.max(8,$('pv').clientWidth*0.028)+'px';
  $('pvTop').textContent=v.title+'  ·  '+v.done+'/'+v.total+' 완료';
  const g=renderGrid($('pvGrid'),v,true);
  $('pvNote').textContent=g
    ? '미리보기 — '+g.cols+'열 × '+g.rows+'행 · 버튼 영역 '+v.pct+'% · 버튼을 누르면 완료/취소됩니다'
    : '미리보기 — 활성 학생이 없어 표시할 버튼이 없습니다.';
}
$('pvGrid').addEventListener('pointerdown',e=>{
  const b=e.target.closest('.sBtn'); if(!b)return;
  b.classList.add('press'); setTimeout(()=>b.classList.remove('press'),150);
});
$('pvGrid').addEventListener('click',e=>{
  const b=e.target.closest('.sBtn'); if(!b)return;
  const t=curTab(); if(t)requestToggle(b.dataset.id,t.id);
});

function renderConn(){
  const c=$('connChip');
  c.textContent='학생 창: '+(!studentWin?'미열림':connected?'연결됨 ✓':'끊김');
  c.className='connChip'+(connected?' ok':studentWin?' bad':'');
  $('reconnBtn').style.display=(studentWin&&!connected)?'':'none';
  $('closeStuBtn').style.display=studentWin?'':'none';
  $('openStuBtn').textContent=studentWin?'학생용 화면 열기/재사용':'학생용 화면 열기';
}

function backupBadgeText(){
  if(!S.settings.lastBackupAt)return '백업 없음';
  const d=Math.floor((now()-S.settings.lastBackupAt)/86400000);
  return '백업 D+'+d;
}
function pendingCount(){
  if(S.settings.storageMode!=='sheet')return 0;
  return Object.keys(seriesMap).filter(k=>!seriesMap[k].uploadedAt).length;
}
function ensureModeBadge(){
  if($('modeBadge'))return;
  const sp=document.createElement('span');
  sp.className='connChip'; sp.id='modeBadge';
  const acts=document.querySelector('.tActs');
  if(acts)acts.insertBefore(sp,acts.firstChild);
}
function renderModeBadge(){
  ensureModeBadge();
  const b=$('modeBadge'); if(!b)return;
  const pend=pendingCount();
  b.textContent=(S.settings.storageMode==='sheet'?'시트 연동':'로컬 전용')+' · '+backupBadgeText()+(pend?' · 미전송 '+pend:'');
  b.className='connChip'+(pend?' bad':' ok');
  b.title='저장소 모드 · 마지막 백업 경과 · 시트 미전송 회차 수';
}

function renderTeacher(){
  renderTabs();renderStatus();renderRoster();renderPreview();renderConn();renderStorage();renderModeBadge();
  $('statusView').style.display=view==='status'?'':'none';
  $('rosterView').style.display=view==='roster'?'':'none';
  $('vStatus').classList.toggle('on',view==='status');
  $('vRoster').classList.toggle('on',view==='roster');
  if($('tModal').classList.contains('show'))renderTabMgr();
}

function setView(v){view=v;renderTeacher();if(v==='roster')$('qName').focus();}
$('vStatus').addEventListener('click',()=>setView('status'));
$('vRoster').addEventListener('click',()=>setView('roster'));
$('goRoster').addEventListener('click',()=>setView('roster'));

/* ---------- 되돌리기 ---------- */
/* withArchive=true 이면 마감 기록(series·archive)도 함께 담습니다 (백업 복원 되돌리기용) */
function snapshotAll(withArchive){
  const snap={
  students:S.students.map(s=>({...s})),tabs:S.tabs.map(t=>({...t})),
  works:JSON.parse(JSON.stringify(S.works)),marks:JSON.parse(JSON.stringify(S.marks)),
  activeTab:S.settings.activeTab,rosterKind:S.settings.rosterKind,studentCurrentTab:S.studentCurrentTab};
  if(withArchive){
    snap.series=JSON.parse(JSON.stringify(seriesMap));
    snap.archive=JSON.parse(JSON.stringify(archiveMap));
  }
  return snap;
}
function restoreAll(snap){
  S.students=snap.students;S.tabs=snap.tabs;S.works=snap.works;S.marks=snap.marks;
  S.settings.activeTab=snap.activeTab;S.settings.rosterKind=snap.rosterKind;S.studentCurrentTab=snap.studentCurrentTab;
  if(snap.series){
    seriesMap=snap.series;archiveMap=snap.archive||{};recData=null;
    enqueue(async()=>{try{await persistArchiveAll();}catch(e){storageFail(e);}});
  }
  rSig=null;tSig=null;saveAll();renderTeacher();sendSnapshot();
}
function commitChange(msg,snap,quiet){
  saveAll();renderTeacher();sendSnapshot();
  if(snap)toast(msg,'되돌리기',()=>{restoreAll(snap);toast('되돌렸습니다.');},9000);
  else if(!quiet&&msg)toast(msg);
}

/* ---------- 빠른 추가 ---------- */
function qIdle(){
  const el=$('qMsg'), n=Math.round(Number($('qNum').value));
  if(!isFinite(n)||n<1||n>999){el.textContent='번호는 1~999 사이로 입력하세요.';el.className='qMsg warn';return;}
  if(S.students.some(s=>s.number===n)){
    el.textContent=n+'번은 이미 있습니다 → 추가하면 기존 '+n+'번부터 뒤로 한 칸씩 밀리고 그 자리에 들어갑니다.';
    el.className='qMsg warn';
  }else{
    el.textContent=n+'번으로 추가됩니다. 이름을 입력하고 Enter를 누르세요. (번호 칸을 눌러 바꾸면 번호 지정 추가)';
    el.className='qMsg';
  }
}
function qFlash(t){
  const el=$('qMsg');el.textContent=t;el.className='qMsg ok';
  clearTimeout(el._h);el._h=setTimeout(()=>{el.className='qMsg';qIdle();},2800);
}
function quickAdd(){
  const nameEl=$('qName'), numEl=$('qNum');
  const nm=nameEl.value.replace(/\s+/g,' ').trim().slice(0,20);
  const n=Math.round(Number(numEl.value));
  if(!isFinite(n)||n<1||n>999){qFlash('번호는 1~999 사이로 입력하세요.');numEl.focus();numEl.select();return;}
  if(!nm){qFlash('이름을 입력하세요.');nameEl.focus();return;}
  /* 같은 번호가 이미 있을 때만, 그 번호부터 끊김 없이 이어진 구간만 한 칸씩 뒤로 민다 (빈 번호 뒤는 그대로) */
  const taken=new Set(S.students.map(s=>s.number));
  let runEnd=n; while(taken.has(runEnd))runEnd++;
  const pushed=S.students.filter(s=>s.number>=n&&s.number<runEnd);
  pushed.forEach(s=>{s.number+=1;});
  const st={id:'s'+rid(),number:n,name:nm,active:true};
  S.students.push(st);S.settings.rosterKind='real';freshId=st.id;
  nameEl.value='';numEl.value=nextNumber();
  touchAllWorks();commitChange('',null,true);
  qFlash('✓ '+n+'번 '+nm+' 추가됨'+(pushed.length?' (기존 '+pushed.length+'명 번호가 뒤로 밀림)':'')+' — 총 '+S.students.length+'명');
  nameEl.focus();
}
$('qName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();quickAdd();}});
$('qNum').addEventListener('keydown',e=>{
  if(e.key!=='Enter')return;
  e.preventDefault();
  if(!$('qName').value.trim()){
    qFlash($('qNum').value+'번으로 추가할 준비가 됐습니다. 이름을 입력하고 Enter를 누르세요.');
    $('qName').focus();
  }else quickAdd();
});
$('qNum').addEventListener('input',()=>{clearTimeout($('qMsg')._h);$('qMsg').className='qMsg';qIdle();});
$('qNum').addEventListener('blur',()=>{
  const n=Math.round(Number($('qNum').value));
  $('qNum').value=(!isFinite(n)||n<1||n>999)?nextNumber():n;
  qIdle();
});
$('qAddBtn').addEventListener('click',quickAdd);
$('qName').addEventListener('paste',e=>{
  const txt=((e.clipboardData||window.clipboardData).getData('text')||'').trim();
  if(/\r|\n/.test(txt)){
    e.preventDefault();
    $('bText').value=txt;
    document.querySelector('input[name="bMode"][value="add"]').checked=true;
    updateBPrev();$('bModal').classList.add('show');
    qFlash('여러 줄 명단은 [일괄 입력]에서 확인 후 적용합니다.');
  }
});

/* ---------- 표 내 편집 ---------- */
$('rBody').addEventListener('change',e=>{
  const tr=e.target.closest('tr'); if(!tr||!tr.dataset.id)return;
  const s=S.students.find(x=>x.id===tr.dataset.id); if(!s)return;
  if(e.target.classList.contains('rName')){
    const nm=e.target.value.replace(/\s+/g,' ').trim().slice(0,20);
    if(!nm){toast('이름은 비울 수 없습니다.');e.target.value=s.name;return;}
    if(nm===s.name)return;
    s.name=nm;S.settings.rosterKind='real';touchAllWorks();
    commitChange('이름을 바꿨습니다. 완료 기록은 그대로 연결됩니다.',null);
  }else if(e.target.classList.contains('rNum')){
    const n=Math.round(Number(e.target.value));
    if(!isFinite(n)||n<1||n>999){toast('번호는 1~999 사이로 입력하세요.');e.target.value=s.number;return;}
    if(n===s.number)return;
    if(S.students.some(x=>x.id!==s.id&&x.number===n)){
      toast(n+'번은 이미 있습니다. 다른 번호를 입력하세요.');e.target.value=s.number;return;}
    s.number=n;touchAllWorks();
    commitChange('번호를 바꿨습니다. 완료 기록은 그대로 연결됩니다.',null);
  }else if(e.target.classList.contains('rActive')){
    s.active=e.target.checked;touchAllWorks();
    commitChange(s.name+(s.active?' 학생을 화면에 다시 표시합니다.':' 학생을 화면에서 제외했습니다. 기록은 남습니다.'),null);
  }
});
$('rBody').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.classList.contains('rIn')){e.preventDefault();e.target.blur();$('qName').focus();}
});
$('rBody').addEventListener('click',e=>{
  const tr=e.target.closest('tr'); if(!tr||!tr.dataset.id)return;
  if(!e.target.closest('.rDel'))return;
  const s=S.students.find(x=>x.id===tr.dataset.id); if(!s)return;
  askConfirm('학생 삭제','<b>'+esc(s.number+'번 '+s.name)+'</b> 학생을 명단에서 삭제합니다.<br>'+
    '현재 임시 작업의 완료 기록도 함께 지워집니다. 마감된 확정 기록은 영향이 없습니다.<br>'+
    '삭제 직후 아래 알림의 <b>되돌리기</b>로 복구할 수 있습니다.<br><br>기록만 남기고 화면에서 빼려면 삭제 대신 <b>비활성</b>을 쓰세요.',
    '삭제',()=>{
      const snap=snapshotAll();
      S.students=S.students.filter(x=>x.id!==s.id);
      Object.values(S.marks).forEach(m=>{delete m[s.id];});
      S.settings.rosterKind='real';touchAllWorks();
      commitChange(s.number+'번 '+s.name+' 학생을 삭제했습니다.',snap);
      if(view==='roster')$('qName').focus();
    },true);
});

$('rReset').addEventListener('click',()=>{
  if(!S.students.length)return;
  askConfirm('명단 전체 초기화',
    '명단의 <b>모든 학생 '+S.students.length+'명</b>을 삭제합니다.<br>'+
    '현재 임시 작업의 <b>완료 기록도 함께</b> 지워집니다.<br>'+
    '활동 탭은 그대로 남고, 마감된 확정 기록은 영향이 없습니다.<br><br>'+
    '실행 직후 아래 알림의 <b>되돌리기</b>로 복구할 수 있습니다. 계속할까요?',
    '전체 삭제',()=>{
      const snap=snapshotAll();
      S.students=[];S.marks={};S.settings.rosterKind='real';
      rSig=null;freshId=null;touchAllWorks();
      commitChange('명단을 초기화했습니다. 이름을 입력하고 Enter를 눌러 새 명단을 만드세요.',snap);
      $('qNum').value=1;
      if(view==='roster')$('qName').focus();
      qFlash('명단이 비었습니다. 첫 학생 이름부터 입력하세요.');
    },true);
});

/* ---------- 일괄 입력 ---------- */
function parseRoster(text){
  const out=[];
  String(text).split(/\r?\n/).forEach(line=>{
    const t=line.trim(); if(!t)return;
    const m=t.match(/^(\d{1,3})(?:\s*[.,)\t]\s*|\s+)(.+)$/);
    let name=m?m[2].trim():t;
    name=name.split(/[,\t]/)[0].replace(/\s+/g,' ').trim();
    if(name)out.push(name.slice(0,20));
  });
  return out;
}
function bMode(){const r=document.querySelector('input[name="bMode"]:checked');return r?r.value:'add';}
function updateBPrev(){
  const names=parseRoster($('bText').value), el=$('bPrev'), mode=bMode();
  if(!names.length){el.textContent='인식된 이름이 없습니다.';el.className='bPrev';return;}
  if(mode==='replace'){
    el.innerHTML='<b>'+names.length+'명 인식</b> — 전체 교체 시 기존 명단 '+S.students.length+'명과 임시 완료 기록이 사라집니다. (되돌리기 가능)'+
      (Object.keys(seriesMap).length?'<br>⚠ 마감 기록이 있으면 같은 학생이 옛 줄·새 줄로 나뉩니다. 이름 오타 수정은 교체 대신 명단 표에서 직접 고치세요.':'');
    el.className='bPrev warn';
  }else{
    el.innerHTML='<b>'+names.length+'명 인식</b> — '+nextNumber()+'번부터 뒤에 추가됩니다. 기존 명단과 완료 기록은 그대로 유지됩니다.';
    el.className='bPrev';
  }
}
$('rBulk').addEventListener('click',()=>{
  $('bText').value='';document.querySelector('input[name="bMode"][value="add"]').checked=true;
  updateBPrev();$('bModal').classList.add('show');setTimeout(()=>$('bText').focus(),50);
});
$('bText').addEventListener('input',updateBPrev);
document.querySelectorAll('input[name="bMode"]').forEach(r=>r.addEventListener('change',updateBPrev));
$('bFill').addEventListener('click',()=>{
  let n=Math.round(Number($('bVN').value));
  if(!isFinite(n)||n<1)n=1; n=Math.min(60,n); $('bVN').value=n;
  const lines=[];for(let i=0;i<n;i++)lines.push((i+1)+' '+virtualName(i));
  $('bText').value=lines.join('\n');
  document.querySelector('input[name="bMode"][value="replace"]').checked=true;
  updateBPrev();
});
$('bCancel').addEventListener('click',()=>{$('bModal').classList.remove('show');if(view==='roster')$('qName').focus();});
$('bOk').addEventListener('click',()=>{
  const names=parseRoster($('bText').value);
  if(!names.length){toast('인식된 이름이 없습니다. 한 줄에 한 명씩 입력하세요.');return;}
  const mode=bMode();
  if(mode==='replace'&&S.students.length&&Object.keys(seriesMap).length){
    askConfirm('명단 전체 교체',
      '전체 교체는 모든 학생에게 <b>새 ID</b>를 만듭니다.<br>이미 마감한 기록이 새 명단과 이어지지 않아, 누적 기록에 같은 학생이 <b>옛 줄(당시 이름)과 새 줄</b>로 나뉘어 보입니다.<br><br>'+
      '새 학년을 시작하는 것이라면 그대로 진행하세요.<br>이름 오타를 고치려는 것이라면 <b>취소</b>하고 명단 표에서 이름을 직접 고치세요.<br>(실행 후 되돌리기 가능)',
      '전체 교체',()=>applyBulk(names,mode));
    return;
  }
  applyBulk(names,mode);
});
function applyBulk(names,mode){
  const snap=snapshotAll();
  const isVirtual=mode==='replace'&&names.every((nm,i)=>nm===virtualName(i));
  if(mode==='replace'){
    S.students=names.map((nm,i)=>({id:'s'+rid(),number:i+1,name:nm,active:true}));
    S.marks={};
  }else{
    let max=nextNumber()-1;
    names.forEach(nm=>{S.students.push({id:'s'+rid(),number:++max,name:nm,active:true});});
  }
  S.settings.rosterKind=isVirtual?'virtual':'real';rSig=null;touchAllWorks();
  $('bModal').classList.remove('show');
  commitChange(mode==='replace'?'명단을 '+names.length+'명으로 교체했습니다.':names.length+'명을 추가했습니다.',snap);
  if(view==='roster')$('qName').focus();
}

/* ---------- 탭 관리 ---------- */
function openTabMgr(){tSig=null;renderTabMgr();$('tModal').classList.add('show');}
$('goTabs').addEventListener('click',openTabMgr);
$('tClose').addEventListener('click',()=>$('tModal').classList.remove('show'));

function renderTabMgr(){
  const list=sortedTabs(), act=activeStudents().length, body=$('tBody');
  const ae=document.activeElement;
  const editing=ae&&body.contains(ae)&&(ae.classList.contains('tTitle')||ae.classList.contains('tDate'));
  const sig=list.map(t=>t.id+':'+t.title+':'+t.date+':'+t.order+':'+(t.studentHidden?1:0)).join('|')+'#'+S.settings.activeTab;
  if(sig!==tSig&&!editing){
    tSig=sig;
    body.innerHTML=list.map((t,i)=>{
      const on=t.id===S.settings.activeTab;
      return '<tr data-id="'+t.id+'" class="'+(on?'on':'')+(t.id===freshTab?' fresh':'')+'">'+
        '<td><span class="dragH" draggable="true" title="끌어서 순서 변경">⠿</span></td>'+
        '<td><div class="ordBtns">'+
        '<button type="button" class="ord up"'+(i===0?' disabled':'')+' aria-label="위로">▲</button>'+
        '<button type="button" class="ord down"'+(i===list.length-1?' disabled':'')+' aria-label="아래로">▼</button>'+
        '</div></td>'+
        '<td><input class="rIn tTitle" type="text" maxlength="30" value="'+esc(t.title)+'" aria-label="활동 제목">'+
        (on?' <span class="tNow">교사용 화면</span>':'')+'</td>'+
        '<td><input class="rIn tDate" type="date" value="'+esc(t.date)+'" aria-label="작업 날짜"></td>'+
        '<td class="cEye"><button type="button" class="tEye'+(t.studentHidden?' off':'')+'" aria-pressed="'+(t.studentHidden?'false':'true')+'" '+
        'title="'+(t.studentHidden?'학생 화면에서 숨김 — 눌러서 표시':'학생 화면에 표시 중 — 눌러서 숨기기')+'" '+
        'aria-label="'+esc(t.title)+(t.studentHidden?' 학생 화면에서 숨김':' 학생 화면에 표시 중')+'">'+(t.studentHidden?EYE_OFF:EYE_ON)+'</button></td>'+
        '<td><span class="tCnt"></span></td>'+
        '<td><button type="button" class="rDel tDel" title="탭 삭제" aria-label="'+esc(t.title)+' 삭제">'+
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></td></tr>';
    }).join('');
    if(freshTab){
      const row=body.querySelector('tr[data-id="'+freshTab+'"]');
      if(row){try{row.scrollIntoView({block:'nearest'});}catch(e){}
        const inp=row.querySelector('.tTitle'); if(inp){inp.focus();inp.select();}}
      freshTab=null;
    }
  }
  const rows={}; body.querySelectorAll('tr[data-id]').forEach(tr=>rows[tr.dataset.id]=tr);
  list.forEach(t=>{
    const tr=rows[t.id]; if(!tr)return;
    const m=S.marks[t.workId]||{};
    const done=activeStudents().filter(s=>m[s.id]&&m[s.id].completed).length;
    const c=tr.querySelector('.tCnt'), txt=done+'/'+act;
    if(c&&c.textContent!==txt)c.textContent=txt;
  });
  const vi=$('tVisInfo');
  if(vi){const n=studentVisibleTabs().length;vi.textContent='학생 화면에 '+n+'/'+list.length+'개 탭 표시 중';}
}
$('tShowAll').addEventListener('click',()=>setTabsVisibility(()=>true,'모든 탭을 학생 화면에 표시합니다.'));
$('tShowOnly').addEventListener('click',()=>{
  const ct=curTab(); if(!ct)return;
  setTabsVisibility(t=>t.id===ct.id,'「'+ct.title+'」 탭만 학생 화면에 표시합니다.');
});

$('tBody').addEventListener('change',e=>{
  const tr=e.target.closest('tr'); if(!tr)return;
  const t=S.tabs.find(x=>x.id===tr.dataset.id); if(!t)return;
  if(e.target.classList.contains('tTitle')){
    const v=e.target.value.replace(/\s+/g,' ').trim().slice(0,30);
    if(!v){toast('활동 제목은 비울 수 없습니다.');e.target.value=t.title;return;}
    if(v===t.title)return;
    t.title=v;bumpWork(S.works[t.workId]);tSig=null;
    commitChange('탭 이름을 「'+v+'」로 바꿨습니다. 완료 기록은 그대로입니다.',null);
  }else if(e.target.classList.contains('tDate')){
    const v=e.target.value||today();
    if(v===t.date)return;
    t.date=v;bumpWork(S.works[t.workId]);tSig=null;
    commitChange('작업 날짜를 '+v+'로 바꿨습니다.',null);
  }
});
$('tBody').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.classList.contains('rIn')){e.preventDefault();e.target.blur();}
});
$('tBody').addEventListener('click',e=>{
  const tr=e.target.closest('tr'); if(!tr)return;
  const id=tr.dataset.id, list=sortedTabs(), i=list.findIndex(t=>t.id===id);
  if(e.target.closest('.up')&&i>0){swapOrder(list,i,i-1);return;}
  if(e.target.closest('.down')&&i<list.length-1){swapOrder(list,i,i+1);return;}
  if(e.target.closest('.tEye')){const t=S.tabs.find(x=>x.id===id);if(t)setTabVisibility(id,!!t.studentHidden);return;}
  if(e.target.closest('.tDel'))deleteTab(id);
});
function swapOrder(list,a,b){
  const tmp=list[a].order;list[a].order=list[b].order;list[b].order=tmp;
  tSig=null;enqueue(async()=>{try{await putMany(S.tabs.map(t=>['tabs',t]));storageOkAgain();}catch(err){storageFail(err);}});
  renderTeacher();sendSnapshot();
}
let dragTabId=null;
function cleanupDrag(){
  dragTabId=null;
  $('tBody').querySelectorAll('tr').forEach(x=>x.classList.remove('dragging','dropBefore','dropAfter'));
}
$('tBody').addEventListener('dragstart',e=>{
  const h=e.target.closest('.dragH'); if(!h){e.preventDefault();return;}
  const tr=h.closest('tr'); dragTabId=tr.dataset.id;
  try{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragTabId);}catch(_){}
  tr.classList.add('dragging');
});
$('tBody').addEventListener('dragover',e=>{
  if(!dragTabId)return;
  e.preventDefault();
  try{e.dataTransfer.dropEffect='move';}catch(_){}
  const tr=e.target.closest('tr[data-id]'); if(!tr||tr.dataset.id===dragTabId)return;
  const r=tr.getBoundingClientRect(), before=(e.clientY-r.top)<r.height/2;
  $('tBody').querySelectorAll('tr').forEach(x=>x.classList.remove('dropBefore','dropAfter'));
  tr.classList.add(before?'dropBefore':'dropAfter');
});
$('tBody').addEventListener('drop',e=>{
  if(!dragTabId)return;
  e.preventDefault();
  const tr=e.target.closest('tr[data-id]');
  if(tr&&tr.dataset.id!==dragTabId){
    const r=tr.getBoundingClientRect(), before=(e.clientY-r.top)<r.height/2;
    const list=sortedTabs().filter(t=>t.id!==dragTabId);
    const src=S.tabs.find(t=>t.id===dragTabId);
    let idx=list.findIndex(t=>t.id===tr.dataset.id);
    if(!before)idx+=1;
    list.splice(idx,0,src);
    list.forEach((t,i)=>{t.order=i+1;});
    tSig=null;
    enqueue(async()=>{try{await putMany(S.tabs.map(t=>['tabs',t]));storageOkAgain();}catch(err){storageFail(err);}});
    renderTeacher();sendSnapshot();toast('탭 순서를 바꿨습니다.');
  }
  cleanupDrag();
});
$('tBody').addEventListener('dragend',cleanupDrag);

function deleteTab(id){
  if(S.tabs.length<=1){toast('탭은 최소 1개가 필요합니다. 마지막 탭은 삭제할 수 없습니다.');return;}
  const t=S.tabs.find(x=>x.id===id); if(!t)return;
  const w=S.works[t.workId], m=w?(S.marks[w.id]||{}):{};
  const done=activeStudents().filter(s=>m[s.id]&&m[s.id].completed).length;
  askConfirm('활동 탭 삭제',
    '<b>「'+esc(t.title)+'」</b> 탭을 삭제합니다.<br>'+
    '이 탭의 임시 완료 기록'+(done?'(<b>'+done+'명 완료</b>)':'')+'도 함께 지워집니다.<br>'+
    '마감된 확정 기록과 다른 탭·명단은 그대로입니다.<br><br>'+
    '실행 직후 아래 알림의 <b>되돌리기</b>로 복구할 수 있습니다.',
    '탭 삭제',()=>{
      const snap=snapshotAll();
      const list=sortedTabs(), idx=list.findIndex(x=>x.id===id);
      S.tabs=S.tabs.filter(x=>x.id!==id);
      if(w){delete S.works[w.id];delete S.marks[w.id];}
      const rest=sortedTabs(), nb=rest[Math.min(idx,rest.length-1)];
      if(S.settings.activeTab===id)S.settings.activeTab=nb.id;
      if(S.studentCurrentTab===id)S.studentCurrentTab=nb.id;
      rest.forEach((x,i)=>{x.order=i+1;});
      if(gSave.workId&&w&&gSave.workId===w.id){resetSaveState();clearPending();hideUncertain();}
      tSig=null;
      commitChange('「'+t.title+'」 탭을 삭제했습니다.',snap);
    },true);
}

$('tNew').addEventListener('click',()=>{
  const tid='a'+rid(),wid='w'+rid();
  let n=1; while(S.tabs.some(t=>t.title==='새 활동 '+n))n++;
  const tab={id:tid,title:'새 활동 '+n,date:today(),order:Math.max(0,...S.tabs.map(t=>t.order))+1,workId:wid,createdAt:now()};
  S.tabs.push(tab);
  S.works[wid]={id:wid,tabId:tid,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
  S.settings.activeTab=tid;freshTab=tid;tSig=null;
  saveAll();renderTeacher();sendSnapshot();
});

/* ---------- 확인 모달 ---------- */
let cFn=null;
function askConfirm(title,msg,okLabel,fn,danger){
  $('cTitle').textContent=title;$('cMsg').innerHTML=msg;
  $('cOk').textContent=okLabel;$('cOk').className='btn '+(danger?'danger':'green');
  cFn=fn;$('cModal').classList.add('show');
}
$('cCancel').addEventListener('click',()=>{$('cModal').classList.remove('show');cFn=null;if(view==='roster')$('qName').focus();});
$('cOk').addEventListener('click',()=>{const f=cFn;$('cModal').classList.remove('show');cFn=null;if(f)f();});

/* ---------- 설정 ---------- */
let pctTimer=0;
$('pctRange').addEventListener('input',()=>{
  S.settings.pct=+$('pctRange').value;
  $('pctVal').textContent=S.settings.pct+'%';
  renderPreview();sendSnapshot();
  clearTimeout(pctTimer);pctTimer=setTimeout(()=>enqueue(saveSettings),400);
});
$('pctRange').addEventListener('change',()=>enqueue(saveSettings));
$('coolSel').addEventListener('change',()=>{S.settings.cooldown=+$('coolSel').value;enqueue(saveSettings);toast('재터치 무시 시간: '+(S.settings.cooldown/1000)+'초');});
$('palmChk').addEventListener('change',()=>{S.settings.palm=$('palmChk').checked;enqueue(saveSettings);sendSnapshot();});
function renderSettings(){
  $('pctRange').value=S.settings.pct;$('pctVal').textContent=S.settings.pct+'%';
  $('coolSel').value=String(S.settings.cooldown);$('palmChk').checked=S.settings.palm;
}

/* ---------- 탭 추가 모달 ---------- */
function openModal(){$('mTitle').value='';$('mDate').value=today();$('modal').classList.add('show');setTimeout(()=>$('mTitle').focus(),50);}
$('mCancel').addEventListener('click',()=>$('modal').classList.remove('show'));
document.addEventListener('click',e=>{
  const m=e.target.closest('.modal');
  if(m&&e.target===m){m.classList.remove('show');cFn=null;}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){document.querySelectorAll('.modal.show').forEach(m=>m.classList.remove('show'));cFn=null;}
  if(e.key==='Enter'&&$('modal').classList.contains('show'))$('mCreate').click();
});
$('mCreate').addEventListener('click',()=>{
  const title=$('mTitle').value.replace(/\s+/g,' ').trim();
  if(!title){toast('활동 제목을 입력하세요');$('mTitle').focus();return;}
  const date=$('mDate').value||today();
  const tid='a'+rid(),wid='w'+rid();
  const tab={id:tid,title,date,order:Math.max(0,...S.tabs.map(t=>t.order))+1,workId:wid,createdAt:now()};
  const work={id:wid,tabId:tid,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
  S.tabs.push(tab);S.works[wid]=work;S.settings.activeTab=tid;tSig=null;
  enqueue(async()=>{try{await putMany([['tabs',tab],['works',work],['settings',{key:'app',value:S.settings}]]);storageOkAgain();}catch(e){storageFail(e);}});
  $('modal').classList.remove('show');
  renderTeacher();sendSnapshot();toast('활동 탭 "'+title+'" 추가됨');
});

['doneList','undoneList'].forEach(id=>$(id).addEventListener('click',e=>{
  const b=e.target.closest('.sChip'); if(!b)return;
  const t=curTab(); if(t)requestToggle(b.dataset.id,t.id);
}));

/* ---------- 학생 창 ---------- */
function openStudent(){
  if(!GOOD){toast('GitHub Pages에 배포된 https:// 주소를 사용하세요.');return;}
  const su=new URL(location.href);su.hash='';su.search='?role=student';
  if(su.pathname.endsWith('/'))su.pathname+='index.html';
  const w=window.open(su.href,'eduBoardStudent','popup,width=1280,height=720');
  if(!w){toast('팝업이 차단되었습니다. 주소창 우측에서 팝업 허용 후 다시 눌러주세요.');return;}
  studentWin=w;renderConn();
}
$('openStuBtn').addEventListener('click',openStudent);
$('reconnBtn').addEventListener('click',openStudent);
$('closeStuBtn').addEventListener('click',()=>{
  try{if(studentWin)studentWin.close();}catch(e){}
  studentWin=null;connected=false;renderConn();toast('학생 창을 닫았습니다. 임시 작업은 유지됩니다.');
});

window.addEventListener('message',e=>{
  if(!GOOD||e.origin!==ORIGIN)return;
  const d=e.data||{};
  if(d.type==='hello'||(d.type==='ping'&&(!studentWin||studentWin.closed||!connected))){
    if(studentWin&&studentWin!==e.source&&connected){
      try{e.source.postMessage({type:'reject'},ORIGIN);}catch(_){}
      return;}
    studentWin=e.source;connected=true;lastSeen=now();
    try{studentWin.postMessage({type:'welcome',session,view:buildView(true)},ORIGIN);}catch(_){}
    renderConn();return;
  }
  if(e.source!==studentWin)return;
  if(d.type==='ping'){lastSeen=now();try{studentWin.postMessage({type:'pong',session},ORIGIN);}catch(_){}}
  else if(d.type==='touch'){lastSeen=now();
    const tt=S.tabs.find(x=>x.id===d.tabId);
    if(!tt||tt.studentHidden){sendSnapshot();return;}   /* 숨긴 탭은 학생 터치를 받지 않음 */
    requestToggle(d.studentId,d.tabId);}
  else if(d.type==='switchTab'){lastSeen=now();
    const tt=S.tabs.find(x=>x.id===d.tabId);
    if(tt&&!tt.studentHidden)S.studentCurrentTab=d.tabId;   /* 숨긴 탭으로는 전환 불가 */
    sendSnapshot();}
  else if(d.type==='bye'){connected=false;renderConn();}
});
setInterval(()=>{if(studentWin&&connected&&now()-lastSeen>5000){connected=false;renderConn();}},1000);
window.addEventListener('pagehide',()=>{try{if(studentWin&&!studentWin.closed)studentWin.postMessage({type:'bye'},ORIGIN);}catch(e){}});
let raf2=0;
window.addEventListener('resize',()=>{cancelAnimationFrame(raf2);raf2=requestAnimationFrame(renderPreview);});

/* ================= 저장소 카드 (모드 선택) ================= */

function ensureTopButtons(){
  const sb=$('saveBtn'), lb=$('loadBtn');
  if(sb){ sb.innerHTML='저장'; sb.title='시트 모드: 진행 중 기록을 시트에 병합 백업 (로컬 모드에서는 숨김)'; }
  if(lb){ lb.innerHTML='기록 보기'; lb.title='누적 기록을 조회합니다'; lb.onclick=openRecords; }
  if(!$('sealBtn')&&sb){
    const b=document.createElement('button');
    b.className='btn amber'; b.id='sealBtn'; b.type='button'; b.textContent='마감';
    b.title='현재 기록을 확정 마감합니다 (로컬에 항상 저장, 시트 모드면 시트에도 전송)';
    sb.insertAdjacentElement('afterend',b);
    b.addEventListener('click',openSeal);
  }
  if(sb){ sb.onclick=doSave; }
  applyModeToButtons();
}
function applyModeToButtons(){
  const sb=$('saveBtn'), seal=$('sealBtn');
  const sheet=S.settings.storageMode==='sheet';
  if(sb) sb.style.display = sheet ? '' : 'none';
  if(seal) seal.disabled = !sheet && false ? true : false; /* 마감은両모드 가능 */
}

function ensureStorageUI(){
  let card=$('googleCard');
  if(card)card.remove();
  card=document.createElement('section');
  card.className='card'; card.id='googleCard';
  card.innerHTML=
    '<h2>저장소 <span class="pill mute" id="gConnPill">로컬 전용</span></h2>'+
    '<div class="setRow"><label>저장소 모드</label>'+
      '<div class="radioRow" id="stModeRow">'+
        '<label><input type="radio" name="stMode" value="local"> 로컬 전용 (기본)</label>'+
        '<label><input type="radio" name="stMode" value="sheet"> 구글 시트 연동</label>'+
      '</div>'+
      '<div class="nNote">로컬 전용: 이 PC에만 저장, 백업은 JSON/외부 파일. 시트 연동: 마감 시 시트에도 전송.</div></div>'+
    '<div id="stSheetSec" style="display:none">'+
      '<div class="setRow"><label for="gUrl">웹 앱 주소</label>'+
      '<input id="gUrl" type="url" autocomplete="off" spellcheck="false" placeholder="https://script.google.com/macros/s/..."></div>'+
      '<div class="setRow"><label for="gToken">접근 토큰</label>'+
      '<input id="gToken" type="password" autocomplete="off" spellcheck="false" placeholder="토큰 시트에 입력한 값"></div>'+
      '<div class="setRow" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">'+
        '<button class="btn ghost small" id="gTestBtn" type="button">연결 테스트</button>'+
        '<button class="btn green small" id="gSaveCfgBtn" type="button">설정 저장</button>'+
        '<button class="btn ghost small" id="gUploadBtn" type="button">미전송 올리기</button>'+
        '<button class="btn ghost small" id="gRestoreBtn" type="button">시트에서 복원</button>'+
        '<button class="btn dangerGhost small" id="gResetBtn" type="button">스프레드시트 초기화</button>'+
        '<span class="pill mute">코드에 주소·토큰 없음</span></div>'+
      '<div class="qMsg" id="gMsg" aria-live="polite"></div>'+
    '</div>'+
    '<div class="setRow"><label>백업 · 복원</label>'+
      '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">'+
      '<button class="btn green small" id="gRecordsBtn" type="button">누적 기록 보기</button>'+
      '<button class="btn ghost small" id="bConnectBtn" type="button">백업 폴더 연결</button>'+
      '<button class="btn ghost small" id="bWriteBtn" type="button">지금 백업</button>'+
      '<button class="btn ghost small" id="bRestoreBtn" type="button">백업 파일에서 복원</button>'+
      '<button class="btn ghost small" id="gExportBtn" type="button">다운로드</button>'+
      '<button class="btn ghost small" id="gImportBtn" type="button">가져오기</button>'+
      '<button class="btn ghost small" id="gVerifyBtn" type="button">집계 검증</button>'+
      '</div>'+
      '<div class="nNote" id="bStatus"></div></div>'+
    '<div class="setRow"><label>마지막 확정(마감)</label><div class="meta" id="gLastSaved">마감 기록 없음</div></div>'+
    '<div class="hint"><b>[마감]</b>은 기록을 이 PC 아카이브에 확정 저장합니다(이름 스냅샷 포함). 시트 연동 모드면 시트에도 보내며, 시트에는 이름이 없습니다. '+
    '백업 폴더를 연결하면 마감 때마다 <b>eduboard-live.json</b> 한 파일에 덮어쓰고, 달이 바뀌면 이전 달 사본을 자동 생성합니다.</div>'+
    '<input type="file" id="gImportFile" accept="application/json,.json" style="display:none">';
  const main=document.querySelector('.tMain')||$('teacherApp');
  main.appendChild(card);

  document.querySelectorAll('input[name="stMode"]').forEach(r=>r.addEventListener('change',()=>setStorageMode(r.value)));
  $('gTestBtn').addEventListener('click',testConnection);
  $('gSaveCfgBtn').addEventListener('click',saveGoogleConfig);
  $('gUploadBtn').addEventListener('click',uploadPending);
  $('gRestoreBtn').addEventListener('click',restoreFromSheet);
  $('gRecordsBtn').addEventListener('click',openRecords);
  $('bConnectBtn').addEventListener('click',connectBackupDir);
  $('bWriteBtn').addEventListener('click',()=>writeLiveBackup(false));
  $('bRestoreBtn').addEventListener('click',restoreFromBackupFile);
  $('gExportBtn').addEventListener('click',exportBackup);
  $('gImportBtn').addEventListener('click',()=>$('gImportFile').click());
  $('gImportFile').addEventListener('change',importBackup);
  $('gResetBtn').addEventListener('click',openReset);
  $('gVerifyBtn').addEventListener('click',openVerify);
}

function gMsg(text,kind){const el=$('gMsg'); if(!el)return; el.textContent=text||''; el.className='qMsg'+(kind?' '+kind:'');}

function renderStorage(){
  if(!$('googleCard'))return;
  const mode=S.settings.storageMode;
  const radio=document.querySelector('input[name="stMode"][value="'+mode+'"]');
  if(radio)radio.checked=true;
  $('stSheetSec').style.display = mode==='sheet' ? '' : 'none';
  const valid=HAS_GOOGLE&&GoogleSync.isConfigValid();
  $('gConnPill').textContent = mode==='sheet' ? (valid?'시트 연동 ✓':'시트 모드 · 설정 필요') : '로컬 전용';
  $('gConnPill').className = 'pill '+(mode==='sheet'?(valid?'ok':'warn'):'mute');

  const cfg=HAS_GOOGLE?GoogleSync.getConfig():{webAppUrl:'',token:''};
  [['gUrl',cfg.webAppUrl],['gToken',cfg.token]].forEach(p=>{
    const el=$(p[0]); if(!el)return;
    if(document.activeElement===el)return;
    const val=p[1]||''; if(el.value!==val)el.value=val;
  });

  const sb=$('saveBtn'), seal=$('sealBtn'), lb=$('loadBtn');
  const busy=gSave.status==='SAVING';
  if(sb){ sb.style.display = mode==='sheet' ? '' : 'none'; sb.disabled = !(mode==='sheet'&&valid) || busy; sb.textContent=busy?'저장 중…':'저장'; }
  if(seal){ seal.disabled = busy; }
  if(lb){ lb.disabled=false; }
  ['gUploadBtn','gRestoreBtn','gResetBtn'].forEach(id=>{const el=$(id);if(el)el.disabled=!(mode==='sheet'&&valid);});

  const pend=pendingCount();
  const ub=$('gUploadBtn'); if(ub)ub.textContent='미전송 올리기'+(pend?' ('+pend+')':'');

  const sealed=Object.keys(seriesMap).length;
  $('gLastSaved').innerHTML = sealed
    ? '마감 <b>'+sealed+'회차</b> · 학생 기록 <b>'+Object.keys(archiveMap).reduce((a,k)=>a+Object.keys(archiveMap[k]).length,0)+'행</b>'+(mode==='sheet'?' · 미전송 <b>'+pend+'건</b>':'')
    : '마감 기록 없음 — [마감]을 눌러야 누적 기록에 남습니다';

  const bs=$('bStatus');
  if(bs){
    const persist = S.settings.storagePersisted==='granted'?'저장소 보호: 허용됨':(S.settings.storagePersisted==='denied'?'저장소 보호: 거부됨(기본 동작)':'저장소 보호: 미확인');
    bs.innerHTML = (dirHandle?'백업 폴더 연결됨 · ':'백업 폴더 미연결 · ')+backupBadgeText()+' · '+persist+
      (S.settings.lastSnapshotMonth?' · 월 사본: '+S.settings.lastSnapshotMonth:'');
  }
  applyModeToButtons();
}

function setStorageMode(m){
  if(m===S.settings.storageMode)return;
  S.settings.storageMode=m;
  enqueue(saveSettings);
  if(m==='sheet'){
    const n=pendingSeries().length;
    if(n>0)askConfirm('시트 연동으로 전환','시트에 아직 올라가지 않은 마감 기록 <b>'+n+'건</b>이 있습니다. 지금 올리시겠습니까?','지금 올리기',()=>uploadPending(),false);
    else if(!(HAS_GOOGLE&&GoogleSync.isConfigValid()))toast('시트 모드입니다. 웹 앱 주소와 토큰을 입력하고 [설정 저장]·[연결 테스트]를 해 주세요.',null,null,7000);
  }else{
    if(Object.keys(seriesMap).length===0&&HAS_GOOGLE&&GoogleSync.isConfigValid()){
      askConfirm('로컬 전용으로 전환','시트에 있는 마감 기록을 이 PC 아카이브로 가져오시겠습니까? 가져오지 않으면 기록 보기가 비어 보입니다.','가져오기',()=>pullSheetArchive(),false);
    }
  }
  ensureTopButtons();renderStorage();renderModeBadge();renderTeacher();
}

async function testConnection(){
  if(!HAS_GOOGLE){gMsg('google.js가 없어 테스트할 수 없습니다.','warn');return;}
  const cfg={webAppUrl:$('gUrl').value.trim(),token:$('gToken').value.trim()};
  if(!cfg.webAppUrl||!cfg.token){gMsg('웹 앱 주소와 토큰을 모두 입력하세요.','warn');return;}
  if(!GoogleSync.isValidWebAppUrl(cfg.webAppUrl)){gMsg('웹 앱 주소 형식이 올바르지 않습니다. https://script.google.com/macros/s/…/exec 로 끝나는 주소여야 합니다.','warn');return;}
  GoogleSync.saveConfig(cfg);
  $('gTestBtn').disabled=true; gMsg('서버에 연결 중입니다…');
  const r=await GoogleSync.testConnection();
  $('gTestBtn').disabled=false;
  gMsg((r.success?'✓ ':'✗ ')+(r.message||''), r.success?'ok':'warn');
  renderStorage();
}
function saveGoogleConfig(){
  if(!HAS_GOOGLE){gMsg('google.js가 없어 저장할 수 없습니다.','warn');return;}
  const cfg={webAppUrl:$('gUrl').value.trim(),token:$('gToken').value.trim()};
  if(!cfg.webAppUrl||!cfg.token){gMsg('웹 앱 주소와 토큰을 모두 입력하세요.','warn');return;}
  if(!GoogleSync.isValidWebAppUrl(cfg.webAppUrl)){gMsg('웹 앱 주소 형식이 올바르지 않습니다. https://script.google.com/macros/s/…/exec 로 끝나는 주소여야 합니다.','warn');return;}
  const ok=GoogleSync.saveConfig(cfg);
  gMsg(ok?'✓ 이 PC 브라우저에 저장했습니다. [연결 테스트]로 확인하세요.':'✗ 브라우저 저장에 실패했습니다.', ok?'ok':'warn');
  renderStorage();
}

/* ================= 저장 payload ================= */
function buildPayload(){
  const t=curTab(), w=curWork(); if(!t||!w)return null;
  const m=S.marks[w.id]||{};
  const recs=activeStudents().map(s=>{
    const r=m[s.id];
    return {student_id:s.id,student_number:s.number,completed:!!(r&&r.completed),completed_at:r&&r.completed?r.changedAt:null};
  });
  S.students.forEach(s=>{
    if(!s.active&&m[s.id]){
      const r=m[s.id];
      recs.push({student_id:s.id,student_number:s.number,completed:!!r.completed,completed_at:r.completed?r.changedAt:null});
    }
  });
  return {series_key:w.id,tab_id:t.id,title:t.title,date:t.date,records:recs,
    request_id:(typeof generateUUID==='function'?generateUUID():rid()),final:false};
}
function payloadFromSeries(s){
  const am=archiveMap[s.seriesKey]||{};
  const recs=Object.keys(am).map(k=>{
    const r=am[k];
    return {student_id:r.studentId,student_number:r.studentNumber,completed:!!r.completed,completed_at:r.completedAt||null};
  });
  return {series_key:s.seriesKey,tab_id:s.tabId,title:s.title,date:s.dateStart,records:recs,
    request_id:s.requestId,final:true};
}

/* ================= 임시 저장 (시트 모드) ================= */
function markSaved(workId,rev,result,count){
  const w=S.works[workId]; if(!w)return;
  w.savedRevision=Math.max(w.savedRevision||0,rev||0);
  w.savedAt=now();
  if(count!=null)w.savedCount=count;
}
function persistPending(){
  S.settings.pendingSave={workId:gSave.workId,tabId:gSave.tabId,rev:gSave.rev,payload:gSave.payload,at:now()};
  enqueue(saveSettings);
}
function clearPending(){if(S.settings.pendingSave){delete S.settings.pendingSave;enqueue(saveSettings);}}
function showUncertain(msg){const b=$('saveUncertainBanner');if(!b)return;b.style.display='block';$('saveUncertainMsg').textContent=msg||'';}
function hideUncertain(){const b=$('saveUncertainBanner');if(!b)return;b.style.display='none';$('saveUncertainMsg').textContent='';}
function resetSaveState(){gSave={status:'IDLE',workId:null,tabId:null,rev:0,payload:null,action:null};}
let gSave={status:'IDLE',workId:null,tabId:null,rev:0,payload:null,action:null};

async function doSave(){
  if(!isSheetMode()){toast('시트 연동 모드에서만 사용할 수 있습니다. 로컬 전용에서는 [마감]을 쓰세요.');return;}
  if(gSave.status==='SAVING'){toast('이미 저장 중입니다.');return;}
  const t=curTab(),w=curWork();
  if(!t||!w){toast('현재 작업이 없습니다.');return;}
  const payload=buildPayload();
  if(!payload||!payload.records.length){toast('저장할 학생 기록이 없습니다.');return;}
  payload.final=false;
  gSave={status:'SAVING',workId:w.id,tabId:t.id,rev:w.revision,payload:payload,action:null};
  renderStorage();
  const r=await GoogleSync.sendSave(payload);
  handleSaveResult(r);
}
function handleSaveResult(r){
  const payload=gSave.payload, wid=gSave.workId, rev=gSave.rev;
  if(r.success){
    markSaved(wid,rev,r,payload?payload.records.length:0);
    resetSaveState();clearPending();hideUncertain();recData=null;
    saveAll();renderTeacher();sendSnapshot();
    const done=payload?payload.records.filter(x=>x.completed).length:0;
    toast(r.alreadyWritten?'✓ 이미 저장된 요청입니다 — 중복 기록 없음'
      :'✓ 시트 저장 완료 — 학생 '+(payload?payload.records.length:0)+'명 (완료 '+done+'명)',
      '누적 보기', openRecords, 9000);
  }else if(HAS_GOOGLE&&GoogleSync.isUncertainError(r.error)){
    gSave.status='UNCERTAIN';
    persistPending();
    showUncertain((r.message||'저장 결과를 확인할 수 없습니다.')+' [다시 시도]를 누르면 같은 요청으로 재전송합니다.');
    renderStorage();
    toast('저장 결과를 확정하지 못했습니다. 위 배너에서 [다시 시도]를 눌러 주세요.',null,null,7000);
  }else{
    resetSaveState();renderStorage();
    toast('✗ 저장 실패: '+(r.message||'알 수 없는 오류'),null,null,7000);
  }
}
async function retrySave(){
  if(gSave.status!=='UNCERTAIN'||!gSave.payload)return;
  const btn=$('saveRetryBtn'); if(btn){btn.disabled=true;btn.textContent='재시도 중…';}
  const r=await GoogleSync.sendSave(gSave.payload);
  if(btn){btn.disabled=false;btn.textContent='다시 시도';}
  handleSaveResult(r);
}

/* ================= 마감 (로컬 확정 + 선택적 시트 전송) ================= */
function ensureSealUI(){
  if($('gSealModal'))return;
  const m=document.createElement('div');
  m.className='modal';m.id='gSealModal';
  m.innerHTML='<div class="mCard">'+
    '<h3>마감</h3>'+
    '<div class="mSub" id="sealInfo"></div>'+
    '<div class="mSub" id="sealWarn" style="display:none;color:#b3261e;font-weight:700"></div>'+
    '<div class="mSub" id="sealExplain"></div>'+
    '<div style="display:flex;flex-direction:column;gap:9px;margin-top:6px">'+
      '<button class="btn green" id="sealReset" type="button">마감하고 새 기록 시작</button>'+
      '<button class="btn dangerGhost" id="sealDelete" type="button">마감하고 탭 삭제</button>'+
      '<button class="btn ghost" id="sealCancel" type="button">취소</button>'+
    '</div>'+
    '<div class="qMsg" id="sealMsg" aria-live="polite"></div>'+
    '</div>';
  document.body.appendChild(m);
  $('sealCancel').addEventListener('click',()=>m.classList.remove('show'));
  $('sealReset').addEventListener('click',()=>sealAndThen('reset'));
  $('sealDelete').addEventListener('click',()=>sealAndThen('delete'));
}
function openSeal(){
  const t=curTab(),w=curWork();
  if(!t||!w){toast('현재 작업이 없습니다.');return;}
  ensureSealUI();
  const v=buildView(false);
  $('sealInfo').innerHTML='대상: <b>'+esc(t.title)+'</b> · '+esc(t.date)+' · 완료 '+(v?v.done:0)+'/'+(v?v.total:0)+'명';
  $('sealExplain').innerHTML='마감하면 기록이 <b>이 PC 아카이브에 확정</b>됩니다'+(isSheetMode()?' + 시트에도 전송됩니다':'')+'. 마감 후 이 탭을 어떻게 할지 선택하세요.';
  const sw=$('sealWarn');
  if(S.settings.rosterKind==='virtual'){
    sw.style.display='block';
    sw.textContent='⚠ 지금 명단은 연습용 가상 명단입니다. 이대로 마감하면 가상 학생의 기록이 확정됩니다. 실제 명단을 먼저 넣었는지 확인하세요.';
  }else{sw.style.display='none';sw.textContent='';}
  $('sealMsg').textContent='';$('sealMsg').className='qMsg';
  $('sealReset').disabled=false;$('sealDelete').disabled=false;
  $('gSealModal').classList.add('show');
}
function writeSealArchive(t,w,records,requestId){
  const stamp=now();
  const nameById={}; S.students.forEach(s=>{nameById[s.id]=s.name;});
  const am={};
  const puts=[];
  records.forEach(r=>{
    const row={seriesKey:w.id,studentId:r.student_id,studentNumber:r.student_number,
      studentName:nameById[r.student_id]||'',completed:!!r.completed,completedAt:r.completed_at||null};
    am[row.studentId]=row; puts.push(['archive',row]);
  });
  const series={seriesKey:w.id,tabId:t.id,title:t.title,dateStart:t.date,dateEnd:t.date,
    sealedAt:stamp,requestId:requestId,uploadedAt:null,
    doneCount:records.filter(r=>r.completed).length,totalCount:records.length};
  puts.push(['series',series]);
  seriesMap[w.id]=series; archiveMap[w.id]=am;
  return puts;
}
async function sealAndThen(action){
  const t=curTab(),w=curWork(); if(!t||!w)return;
  const payload=buildPayload();
  if(!payload||!payload.records.length){toast('마감할 학생 기록이 없습니다.');return;}
  payload.final=true;
  $('sealReset').disabled=true;$('sealDelete').disabled=true;
  $('sealMsg').textContent='마감 처리 중입니다…';$('sealMsg').className='qMsg';

  /* 1) 로컬 아카이브 확정 (모드 무관) */
  const puts=writeSealArchive(t,w,payload.records,payload.request_id);
  /* 2) 탭 정리 */
  applySealAction(action,w.id);
  /* 마감된 묶음에 대한 미확정 [저장] 재시도 정보는 버립니다 (옛 내용이 시트를 덮어쓰는 것 방지) */
  if(gSave.workId&&gSave.workId===w.id){resetSaveState();clearPending();hideUncertain();}
  /* 3) 로컬 영구 저장 */
  try{ await putMany(puts); }catch(e){ storageFail(e); }
  saveAll();renderTeacher();sendSnapshot();
  $('gSealModal').classList.remove('show');
  $('sealReset').disabled=false;$('sealDelete').disabled=false;

  const done=payload.records.filter(x=>x.completed).length;
  /* 4) 시트 모드면 전송 (실패해도 로컬은 확정됨 → 미전송으로 표시) */
  if(isSheetMode()){
    const r=await GoogleSync.sendSave(payload);
    if(r.success){
      const s=seriesMap[w.id]; if(s){s.uploadedAt=now();enqueue(()=>putMany([['series',s]]));}
      toast('✓ 마감 완료 — 학생 '+payload.records.length+'명 (완료 '+done+'명) · 시트 전송됨','백업하기',()=>writeLiveBackup(false),9000);
    }else{
      toast('✓ 마감 완료(로컬 확정) — 시트 전송 실패: 미전송으로 표시, [미전송 올리기]로 재시도','백업하기',()=>writeLiveBackup(false),10000);
    }
  }else{
    toast('✓ 마감 완료 — 학생 '+payload.records.length+'명 (완료 '+done+'명) 이 PC에 확정','백업하기',()=>writeLiveBackup(false),9000);
  }
  /* 5) 외부 백업 자동 (폴더 연결된 경우에만, 다운로드 폴백 안 함) */
  writeLiveBackup(true);
  renderStorage();renderModeBadge();
}
function applySealAction(action,workId){
  const t=S.tabs.find(x=>x.workId===workId);
  if(action==='reset'){
    if(!t)return;
    delete S.works[workId];delete S.marks[workId];
    const newWid='w'+rid();
    t.workId=newWid;t.date=today();
    S.works[newWid]={id:newWid,tabId:t.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
    S.marks[newWid]={};
    tSig=null;
  }else if(action==='delete'){
    if(!t)return;
    S.tabs=S.tabs.filter(x=>x.id!==t.id);
    delete S.works[workId];delete S.marks[workId];
    if(!S.tabs.length){
      const tid='a'+rid(),wid='w'+rid();
      S.tabs=[{id:tid,title:'수업 활동',date:today(),order:1,workId:wid,createdAt:now()}];
      S.works[wid]={id:wid,tabId:tid,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
      S.settings.activeTab=tid;
    }else{
      const rest=sortedTabs();
      if(S.settings.activeTab===t.id)S.settings.activeTab=rest[0].id;
      if(S.studentCurrentTab===t.id)S.studentCurrentTab=rest[0].id;
      rest.forEach((x,i)=>{x.order=i+1;});
    }
    tSig=null;
  }
}

/* ================= 미전송 업로드 ================= */
function pendingSeries(){
  return Object.keys(seriesMap).map(k=>seriesMap[k]).filter(s=>!s.uploadedAt);
}
async function uploadPending(){
  if(!isSheetMode()){toast('시트 연동 모드에서만 올릴 수 있습니다.');return;}
  const list=pendingSeries();
  if(!list.length){toast('올릴 미전송 기록이 없습니다.');return;}
  let done=0;
  for(let i=0;i<list.length;i++){
    const s=list[i];
    toast('올리는 중 '+(i+1)+'/'+list.length+' — '+s.title);
    const r=await GoogleSync.sendSave(payloadFromSeries(s));
    if(r.success){ s.uploadedAt=now(); try{await putMany([['series',s]]);}catch(e){} done++; }
    else if(HAS_GOOGLE&&GoogleSync.isUncertainError(r.error)){
      toast(done+'건 올린 뒤 중단 — 네트워크/서버 문제. [미전송 올리기]로 다시 시도하세요.',null,null,8000);
      renderStorage();renderModeBadge();return;
    }else{
      toast('✗ '+s.title+' 실패: '+(r.message||r.error),null,null,6000);
    }
  }
  renderStorage();renderModeBadge();
  toast('✓ 미전송 '+done+'건 업로드 완료.');
}

/* ================= 시트 → 로컬 아카이브 가져오기 ================= */
async function pullSheetArchive(){
  if(!isSheetMode()&&!(HAS_GOOGLE&&GoogleSync.isConfigValid())){toast('시트 설정이 필요합니다.');return;}
  const r=await GoogleSync.loadMatrix();
  if(!r.success){toast('✗ 시트를 읽지 못했습니다: '+(r.message||r.error));return;}
  const cols=(r.columns||[]).filter(c=>c.sealed);
  const rows=r.rows||[];
  const puts=[]; let added=0;
  cols.forEach(c=>{
    if(seriesMap[c.key])return;
    const idx=(r.columns||[]).findIndex(q=>q.key===c.key);
    const series={seriesKey:c.key,tabId:c.tab_id||c.activity_id||c.key,title:c.title,
      dateStart:c.date_start||c.date||'',dateEnd:c.date_end||c.date_start||'',
      sealedAt:c.sealed_at||now(),requestId:(typeof generateUUID==='function'?generateUUID():rid()),
      uploadedAt:now(),doneCount:c.done,totalCount:c.target};
    seriesMap[c.key]=series; puts.push(['series',series]);
    const am={};
    rows.forEach(x=>{
      const v=x.cells?x.cells[idx]:undefined;
      if(v===undefined||v<0)return;
      const row={seriesKey:c.key,studentId:x.student_id,studentNumber:x.student_number,
        studentName:'',completed:v===1,completedAt:null};
      am[row.studentId]=row; puts.push(['archive',row]);
    });
    archiveMap[c.key]=am; added++;
  });
  if(puts.length){try{await putMany(puts);}catch(e){storageFail(e);}}
  renderStorage();renderModeBadge();
  toast('시트에서 마감 기록 '+added+'회차를 이 PC로 가져왔습니다.');
}

/* ================= 로컬 집계 모델 (서버 buildModel과 동일 로직) ================= */
function computeModel(seriesList,archiveBySeries,resolve){
  const cols=seriesList.map(s=>{
    const p=periodOf(s.dateStart);
    return {key:s.seriesKey,tab_id:s.tabId,title:s.title,date:s.dateStart,
      date_start:s.dateStart,date_end:s.dateEnd,sealed:!!s.sealedAt,sealed_at:s.sealedAt,uploadedAt:s.uploadedAt,
      month:p.month,quarter:p.quarter,semester:p.semester,
      monthLabel:p.monthLabel,quarterLabel:p.quarterLabel,semesterLabel:p.semesterLabel,
      done:0,target:0,activity_id:s.tabId};
  });
  const stu={};
  cols.forEach(c=>{
    (archiveBySeries[c.key]||[]).forEach(r=>{
      const id=r.studentId||('num:'+r.studentNumber);
      if(!stu[id])stu[id]={student_id:r.studentId,student_number:r.studentNumber,snap:r.studentName||'',cellObj:{}};
      stu[id].cellObj[c.key]=r.completed?1:0;
    });
  });
  cols.forEach(c=>{
    const range=(c.date_start&&c.date_end&&c.date_start!==c.date_end)?md(c.date_start)+'~'+md(c.date_end):(c.date_start?md(c.date_start):'');
    c.base=c.title+(range?' ('+range+')':'');
    c.cycle=1;c.cycleTotal=1;c.label=c.base;
  });
  const groups={};
  cols.forEach(c=>{(groups[c.base]=groups[c.base]||[]).push(c);});
  Object.keys(groups).forEach(k=>{
    const g=groups[k]; if(g.length<2)return;
    g.sort((a,b)=>(a.sealed_at||0)-(b.sealed_at||0)||String(a.key).localeCompare(String(b.key)));
    g.forEach((c,i)=>{c.cycle=i+1;c.cycleTotal=g.length;c.label=c.base+' '+(i+1)+'회차';});
  });
  cols.sort((a,b)=>{
    if(a.date_start!==b.date_start)return a.date_start<b.date_start?-1:1;
    if(a.base!==b.base)return a.base<b.base?-1:1;
    return (a.cycle||1)-(b.cycle||1);
  });
  /* ★ 수정 핵심: cells를 cols 최종 순서와 같은 '배열'로 변환 (서버 matrix와 동일 계약) */
  const list=Object.keys(stu).map(id=>{
    const s=stu[id];
    const res=resolve?resolve(s.student_id,s.student_number,s.snap):{name:s.snap||'(이름 없음)',matched:false,note:''};
    const cells=cols.map(c=> s.cellObj[c.key]===undefined?-1:s.cellObj[c.key]);
    let done=0,target=0;
    cells.forEach(v=>{if(v===undefined||v<0)return;target++;if(v===1)done++;});
    return {student_id:s.student_id,student_number:s.student_number,name:res.name,matched:res.matched,note:res.note,
      cells:cells,done:done,target:target,rate:target?done/target:0};
  }).sort((a,b)=>(a.student_number-b.student_number)||String(a.student_id).localeCompare(String(b.student_id)));
  cols.forEach((c,ci)=>{
    c.done=0;c.target=0;
    list.forEach(s=>{const v=s.cells[ci];if(v===undefined||v<0)return;c.target++;if(v===1)c.done++;});
  });
  const periods={months:[],quarters:[],semesters:[]};const seen={m:{},q:{},s:{}};
  cols.forEach(c=>{
    if(!seen.m[c.month]){seen.m[c.month]=1;periods.months.push({id:c.month,label:c.monthLabel});}
    if(!seen.q[c.quarter]){seen.q[c.quarter]=1;periods.quarters.push({id:c.quarter,label:c.quarterLabel});}
    if(!seen.s[c.semester]){seen.s[c.semester]=1;periods.semesters.push({id:c.semester,label:c.semesterLabel});}
  });
  ['months','quarters','semesters'].forEach(k=>periods[k].sort((a,b)=>a.id<b.id?-1:1));
  return {columns:cols,rows:list,periods:periods,
    record_count:cols.reduce((a,c)=>a+c.target,0)};
}
/* 이름 연결: 고유 ID로만 현재 명단과 연결 → 없으면 마감 당시 이름 스냅샷 → 없으면 '(이름 없음)'.
   번호가 같다고 다른 학생으로 연결하지 않습니다 (번호는 재사용될 수 있음). */
function snapNameMap(){
  const m={};
  Object.keys(archiveMap).forEach(k=>{Object.keys(archiveMap[k]).forEach(i=>{
    const r=archiveMap[k][i]; if(r.studentName)m[r.studentId]=r.studentName;});});
  return m;
}
function makeResolver(){
  const byId={}; S.students.forEach(s=>{byId[s.id]=s;});
  const snaps=snapNameMap();
  return function(sid,num,snap){
    const local=byId[sid];
    if(local)return {name:local.name,matched:true,note:local.active?'':'비활성'};
    const sn=snap||snaps[sid];
    if(sn)return {name:sn,matched:false,note:'당시 이름'};
    return {name:'(이름 없음)',matched:false,note:'명단 없음'};
  };
}
function buildLocalModel(){
  const seriesList=Object.keys(seriesMap).map(k=>seriesMap[k]);
  const archiveBySeries={};
  Object.keys(archiveMap).forEach(k=>{archiveBySeries[k]=Object.keys(archiveMap[k]).map(i=>archiveMap[k][i]);});
  return computeModel(seriesList,archiveBySeries,makeResolver());
}

/* ================= 누적 기록 (작업대) ================= */
let recData=null,recOpen=null,recSrc='local';
function rateColor(r){return r>=0.9?'var(--bright)':r>=0.6?'var(--amberD)':'var(--bad)';}
function rateBg(r){return r>=0.9?'#e3f4e9':r>=0.6?'#fdf3dc':'#fbe7e7';}

function recFullOn(){try{return localStorage.getItem('eduboard_rec_full')==='1';}catch(e){return false;}}
function applyRecFull(){
  const m=$('gRecModal'); if(!m)return;
  const on=recFullOn();
  m.classList.toggle('rec-full',on);
  const b=$('recFullBtn');
  if(b){b.textContent=on?'⛶ 창 모드':'⛶ 전체 화면';b.setAttribute('aria-pressed',on?'true':'false');}
}
function toggleRecFull(){
  try{localStorage.setItem('eduboard_rec_full',recFullOn()?'0':'1');}catch(e){}
  applyRecFull();
}

function ensureRecordsUI(){
  if($('gRecModal'))return;
  const m=document.createElement('div');
  m.className='modal';m.id='gRecModal';
  m.innerHTML='<div class="mCard wide">'+
    '<div class="rec-head">'+
      '<h3>누적 기록</h3>'+
      '<span style="display:flex;gap:6px;align-items:center">'+
        '<span class="pill mute" id="recSource">이 PC 기준</span>'+
        '<span class="pill warn" id="recPending" style="display:none"></span>'+
        '<button type="button" class="btn ghost small" id="recSrcBtn" title="조회 기준 전환">기준 전환</button>'+
        '<button type="button" class="btn ghost small" id="recFullBtn" aria-pressed="false" title="전체 화면 ↔ 창 모드">⛶ 전체 화면</button>'+
      '</span>'+
    '</div>'+
    '<div class="mSub">마감(확정)된 기록 기준 · 이름은 이 PC 명단과 연결 · 시트에는 번호만 저장</div>'+
    '<div class="setRow rec-tools">'+
      '<div class="viewSwitch" style="margin:0;padding:4px">'+
        '<button type="button" id="recModeM">매트릭스</button>'+
        '<button type="button" id="recModeS">요약</button>'+
        '<button type="button" id="recModeT">학생별</button>'+
      '</div>'+
      '<label style="margin:0;gap:6px">기간 <select id="recKind" style="width:auto;min-width:96px">'+
        '<option value="all">전체</option><option value="month">월</option>'+
        '<option value="quarter">분기</option><option value="semester">학기</option></select></label>'+
      '<label style="margin:0;gap:6px"><select id="recPeriod" style="width:auto;min-width:120px"></select></label>'+
      '<label style="margin:0;gap:6px">활동 <select id="recAct" style="width:auto;min-width:130px"><option value="">전체</option></select></label>'+
      '<label style="margin:0;gap:6px">정렬 <select id="recSort" style="width:auto;min-width:120px">'+
        '<option value="number">번호순</option><option value="rate">완료율 낮은순</option>'+
        '<option value="rateDesc">완료율 높은순</option><option value="name">이름순</option></select></label>'+
      '<button class="btn ghost small" id="recReload" type="button">새로고침</button>'+
      '<button class="btn ghost small" id="recCsv" type="button">CSV</button>'+
    '</div>'+
    '<div id="recStudentPick" style="display:none;margin-bottom:8px">'+
      '<input id="recStudentSearch" type="text" placeholder="이름 또는 번호로 찾기" style="width:100%;padding:8px 12px;border:2px solid var(--line);border-radius:10px;font:inherit">'+
    '</div>'+
    '<div class="chips" id="recSummary" style="margin-bottom:8px"></div>'+
    '<div class="tListWrap" id="recWrap">'+
      '<table class="tTable" id="recTable"><thead id="recHead"></thead><tbody id="recBody"></tbody></table>'+
    '</div>'+
    '<div class="qMsg" id="recMsg" aria-live="polite"></div>'+
    '<div class="mRow" style="margin-top:10px"><span class="pill mute" id="recState">조회 전</span><span class="sp"></span>'+
    '<button class="btn green" id="recClose" type="button">닫기</button></div>'+
    '</div>';
  document.body.appendChild(m);
  $('recClose').addEventListener('click',()=>m.classList.remove('show'));
  $('recFullBtn').addEventListener('click',toggleRecFull);
  $('recSrcBtn').addEventListener('click',()=>{
    recSrc = recSrc==='sheet' ? 'local' : 'sheet';
    loadRecords();
  });
  $('recReload').addEventListener('click',loadRecords);
  $('recCsv').addEventListener('click',recordsCsv);
  $('recModeM').addEventListener('click',()=>{recF.mode='matrix';recOpen=null;renderRecords();});
  $('recModeS').addEventListener('click',()=>{recF.mode='summary';recOpen=null;renderRecords();});
  $('recModeT').addEventListener('click',()=>{recF.mode='student';recOpen=null;renderRecords();});
  $('recKind').addEventListener('change',()=>{recF.kind=$('recKind').value;recF.period='';fillPeriodOptions();renderRecords();});
  $('recPeriod').addEventListener('change',()=>{recF.period=$('recPeriod').value;renderRecords();});
  $('recAct').addEventListener('change',()=>{recF.activity=$('recAct').value;renderRecords();});
  $('recSort').addEventListener('change',()=>{recF.sort=$('recSort').value;renderRecords();});
  $('recStudentSearch').addEventListener('input',()=>{recF.student=$('recStudentSearch').value.trim();renderRecords();});
  $('recBody').addEventListener('click',e=>{
    if(recF.mode!=='summary')return;
    const tr=e.target.closest('tr[data-key]'); if(!tr)return;
    recOpen=recOpen===tr.dataset.key?null:tr.dataset.key;
    renderRecords();
  });
  applyRecFull();
}
const recF={kind:'all',period:'',activity:'',sort:'number',mode:'matrix',student:''};

function fillPeriodOptions(){
  const sel=$('recPeriod'); if(!sel)return;
  if(recF.kind==='all'){sel.innerHTML='<option value="">전체 기간</option>';sel.disabled=true;recF.period='';return;}
  sel.disabled=false;
  const list=(recData&&recData.periods)?(recF.kind==='month'?recData.periods.months
    :recF.kind==='quarter'?recData.periods.quarters:recData.periods.semesters):[];
  const opts=(list||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.label)+'</option>');
  sel.innerHTML=opts.join('')||'<option value="">해당 기간 없음</option>';
  if(!recF.period||!(list||[]).some(p=>p.id===recF.period)){
    recF.period=(list&&list.length)?list[list.length-1].id:'';
  }
  sel.value=recF.period;
}
function fillRecordActivities(){
  const sel=$('recAct'); if(!sel)return;
  const seen={},opts=['<option value="">전체 활동</option>'];
  ((recData&&recData.columns)||[]).forEach(c=>{
    if(c.activity_id&&!seen[c.activity_id]){seen[c.activity_id]=1;
      opts.push('<option value="'+esc(c.activity_id)+'">'+esc(c.title||c.label)+'</option>');}
  });
  sel.innerHTML=opts.join('');
  sel.value=recF.activity&&seen[recF.activity]?recF.activity:'';
  recF.activity=sel.value;
}
function openRecords(){
  ensureRecordsUI();
  $('recKind').value=recF.kind;$('recSort').value=recF.sort;
  applyRecFull();
  recSrc = isSheetMode() ? 'sheet' : 'local';
  $('gRecModal').classList.add('show');
  loadRecords();
}
async function loadRecords(){
  ensureRecordsUI();
  const b=$('recReload');b.disabled=true;b.textContent='조회 중…';
  $('recState').textContent='조회 중';$('recState').className='pill mute';
  let data=null, src=recSrc, note='';
  if(src==='sheet'&&isSheetMode()){
    const r=await GoogleSync.loadMatrix();
    if(r.success){
      /* 시트에는 이름이 없으므로, 이 PC 명단(고유 ID)과 연결해서 이름을 붙입니다 */
      const rs=makeResolver();
      (r.rows||[]).forEach(x=>{
        const res=rs(x.student_id,x.student_number,'');
        x.name=res.name; x.matched=res.matched;
        x.note=[res.note,x.note].filter(Boolean).join(' · ');
      });
      data=r;
    }
    else { src='local'; data=buildLocalModel(); note='시트 조회 실패 → 이 PC 기준으로 전환: '+(r.message||r.error); }
  }else{
    src='local'; data=buildLocalModel();
  }
  recSrc=src; recData=data;
  b.disabled=false;b.textContent='새로고침';
  $('recSource').textContent = src==='sheet'?'시트 기준':'이 PC 기준';
  $('recSource').className = 'pill '+(src==='sheet'?'ok':'mute');
  const pend=pendingCount();
  const pb=$('recPending');
  if(pb){ pb.style.display=(S.settings.storageMode==='sheet'&&pend)?'':'none'; pb.textContent='미전송 '+pend+'건'; }
  const sb2=$('recSrcBtn'); if(sb2)sb2.style.display=isSheetMode()?'':'none';
  fillPeriodOptions();fillRecordActivities();
  $('recState').textContent='학생 '+(data.rows||[]).length+'명 · 활동 '+(data.columns||[]).length+'개';
  $('recState').className='pill ok';
  $('recMsg').textContent=note||('✓ '+(src==='sheet'?'시트':'이 PC 아카이브')+'의 마감 기록 '+(data.record_count||0)+'행을 합산했습니다.');
  $('recMsg').className='qMsg'+(note?' warn':' ok');
  renderRecords();
}
function recCols(){
  if(!recData||!recData.columns)return [];
  return recData.columns.filter(c=>{
    if(recF.activity&&c.activity_id!==recF.activity)return false;
    if(recF.kind!=='all'&&recF.period&&c[recF.kind]!==recF.period)return false;
    return true;
  });
}
function recRows(cols){
  if(!recData||!recData.rows)return [];
  const idx={};cols.forEach(c=>{idx[c.key]=(recData.columns||[]).findIndex(x=>x.key===c.key);});
  let rows=recData.rows.map(r=>{
    let done=0,target=0,last='',acts={};
    cols.forEach(c=>{
      const v=r.cells?r.cells[idx[c.key]]:undefined;
      if(v===undefined||v<0)return;
      target++;if(v===1)done++;
      if(c.date&&c.date>last)last=c.date;
      const aid=c.activity_id||c.title;
      if(!acts[aid])acts[aid]={title:c.title||c.label,total:0,done:0};
      acts[aid].total++;if(v===1)acts[aid].done++;
    });
    return {key:r.student_id||('num:'+r.student_number),
      number:Number(r.student_number)||0,
      name:r.name||('(번호 '+r.student_number+')'),note:r.note||'',
      cells:r.cells,done:done,target:target,rate:target?done/target:0,
      last:last,acts:Object.keys(acts).map(k=>acts[k]).sort((a,b)=>a.title.localeCompare(b.title,'ko'))};
  });
  const cmp={
    number:(a,b)=>a.number-b.number,
    rate:(a,b)=>a.rate-b.rate||a.number-b.number,
    rateDesc:(a,b)=>b.rate-a.rate||a.number-b.number,
    name:(a,b)=>String(a.name).localeCompare(String(b.name),'ko')||a.number-b.number
  };
  return rows.sort(cmp[recF.sort]||cmp.number);
}
function renderRecords(){
  if(!recData)return;
  $('recModeM').classList.toggle('on',recF.mode==='matrix');
  $('recModeS').classList.toggle('on',recF.mode==='summary');
  $('recModeT').classList.toggle('on',recF.mode==='student');
  $('recStudentPick').style.display=recF.mode==='student'?'':'none';
  $('recTable').classList.toggle('dense',recF.mode==='matrix');
  const cols=recCols();let rows=recRows(cols);
  const head=$('recHead'),body=$('recBody'),sum=$('recSummary');
  if(!cols.length||!rows.length){
    head.innerHTML='';
    body.innerHTML='<tr><td class="rEmpty">마감된 기록이 없습니다.<br>[마감]을 눌러 확정 기록을 쌓으세요. 기간을 <b>전체</b>로 바꿔도 볼 수 있습니다.</td></tr>';
    sum.innerHTML='';return;
  }
  if(recF.mode==='student'){
    const q=(recF.student||'').toLowerCase();
    const filtered=q?rows.filter(r=>String(r.number).includes(q)||String(r.name).toLowerCase().includes(q)):rows;
    head.innerHTML='<tr><th style="position:sticky;left:0;z-index:3;background:#f2ede0;width:52px">번호</th><th style="position:sticky;left:52px;z-index:3;background:#f2ede0;width:96px">이름</th><th>활동별 완료 내역</th></tr>';
    if(!filtered.length){body.innerHTML='<tr><td colspan="3" class="rEmpty">일치하는 학생이 없습니다.</td></tr>';sum.innerHTML='';return;}
    sum.innerHTML='<span class="pill mute">학생 '+filtered.length+'명</span>';
    body.innerHTML=filtered.map(r=>{
      const chips=r.acts.length?r.acts.map(a=>{
        const all=a.total>0&&a.done===a.total;
        return '<span class="sChip'+(all?' done':'')+'">'+(all?'✓ ':'')+esc(a.title)+' <b>'+a.done+'/'+a.total+'</b></span>';
      }).join(''):'<span style="font-size:12.5px;color:var(--muted)">기록 없음</span>';
      return '<tr><td style="position:sticky;left:0;z-index:1;background:var(--card);font-weight:800;text-align:center">'+r.number+'</td>'+
        '<td style="position:sticky;left:52px;z-index:1;background:var(--card);font-weight:700;white-space:nowrap">'+esc(r.name)+(r.note?' <span class="pill warn">'+esc(r.note)+'</span>':'')+'</td>'+
        '<td><div class="chips">'+chips+'</div></td></tr>';
    }).join('');
    return;
  }
  const totDone=rows.reduce((a,r)=>a+r.done,0),totAll=rows.reduce((a,r)=>a+r.target,0);
  const full=rows.filter(r=>r.target>0&&r.done===r.target).length;
  const zero=rows.filter(r=>r.target>0&&r.done===0).length;
  const pct=totAll?Math.round(totDone/totAll*100):0;
  sum.innerHTML='<span class="pill ok">전체 완료율 '+pct+'%</span>'+
    '<span class="pill mute">'+totDone+' / '+totAll+'건</span>'+
    '<span class="pill mute">활동 '+cols.length+'개 · 학생 '+rows.length+'명</span>'+
    '<span class="pill ok">모두 완료 '+full+'명</span>'+
    '<span class="pill warn">미완료만 '+zero+'명</span>';

  const stickyNum='position:sticky;left:0;z-index:3;background:#f2ede0;width:52px;min-width:52px';
  const stickyName='position:sticky;left:52px;z-index:3;background:#f2ede0;width:96px;min-width:96px';
  const cellNum='position:sticky;left:0;z-index:1;background:var(--card);font-weight:800;text-align:center';
  const cellName='position:sticky;left:52px;z-index:1;background:var(--card);font-weight:700;white-space:nowrap';

  if(recF.mode==='matrix'){
    head.innerHTML='<tr><th style="'+stickyNum+'">번호</th><th style="'+stickyName+'">이름</th>'+
      cols.map(c=>'<th title="'+esc(c.date||'')+'" style="min-width:64px;text-align:center">'+esc(c.label)+'</th>').join('')+
      '<th style="min-width:72px;text-align:center">완료/대상</th><th style="min-width:58px;text-align:center">완료율</th></tr>';
    body.innerHTML=rows.map(r=>{
      const tds=cols.map(c=>{
        const i=(recData.columns||[]).findIndex(x=>x.key===c.key);
        const v=r.cells?r.cells[i]:undefined;
        if(v===undefined||v<0)return '<td style="background:#faf7ef;color:#bdb4a2;text-align:center">－</td>';
        if(v===1)return '<td style="background:#e3f4e9;color:#188a4e;font-weight:800;text-align:center">○</td>';
        return '<td style="background:#fbe7e7;color:#c23a3a;font-weight:800;text-align:center">✕</td>';
      }).join('');
      const p=Math.round(r.rate*100);
      return '<tr><td style="'+cellNum+'">'+r.number+'</td>'+
        '<td style="'+cellName+'">'+esc(r.name)+(r.note?' <span class="pill warn">'+esc(r.note)+'</span>':'')+'</td>'+
        tds+'<td style="text-align:center;color:var(--muted);font-weight:700">'+r.done+'/'+r.target+'</td>'+
        '<td style="text-align:center;font-weight:800;background:'+rateBg(r.rate)+';color:'+rateColor(r.rate)+'">'+p+'%</td></tr>';
    }).join('')+
    (function(){
      const t=cols.map(c=>{
        const i=(recData.columns||[]).findIndex(x=>x.key===c.key);
        let d=0,n=0;rows.forEach(r=>{const v=r.cells?r.cells[i]:undefined;if(v===undefined||v<0)return;n++;if(v===1)d++;});
        return '<td style="text-align:center;background:#f2ede0;font-weight:800;color:var(--muted)">'+d+'/'+n+'</td>';
      }).join('');
      return '<tr><td style="'+cellNum+';background:#f2ede0"></td><td style="'+cellName+';background:#f2ede0">합계</td>'+t+
        '<td style="text-align:center;background:#f2ede0;font-weight:800">'+totDone+'/'+totAll+'</td>'+
        '<td style="text-align:center;background:#f2ede0;font-weight:800;color:'+rateColor(totAll?totDone/totAll:0)+'">'+pct+'%</td></tr>';
    })();
  }else{
    head.innerHTML='<tr><th style="'+stickyNum+'">번호</th><th style="'+stickyName+'">이름</th>'+
      '<th style="min-width:180px">누적 완료</th><th style="min-width:66px;text-align:center">완료율</th>'+
      '<th style="min-width:66px;text-align:center">참여</th><th style="min-width:100px">최근 날짜</th></tr>';
    body.innerHTML=rows.map(r=>{
      const p=Math.round(r.rate*100),open=recOpen===r.key;
      let html='<tr data-key="'+esc(r.key)+'" class="'+(open?'on':'')+'" style="cursor:pointer">'+
        '<td style="'+cellNum+'">'+r.number+'</td>'+
        '<td style="'+cellName+'">'+esc(r.name)+(r.note?' <span class="pill warn">'+esc(r.note)+'</span>':'')+'</td>'+
        '<td><div style="height:9px;background:#eee7d6;border-radius:999px;overflow:hidden">'+
          '<i style="display:block;height:100%;width:'+p+'%;background:'+rateColor(r.rate)+'"></i></div>'+
          '<span style="font-size:11.5px;color:var(--muted);font-weight:700">'+r.done+' / '+r.target+'건</span></td>'+
        '<td style="text-align:center;font-weight:800;color:'+rateColor(r.rate)+'">'+p+'%</td>'+
        '<td style="text-align:center"><span class="tCnt">'+r.target+'회</span></td>'+
        '<td class="tDate">'+esc(r.last||'—')+'</td></tr>';
      if(open){
        html+='<tr><td colspan="6" style="background:#f7f2e4;padding:10px 12px"><div class="chips">'+
          (r.acts.length?r.acts.map(a=>{
            const ap=a.total?Math.round(a.done/a.total*100):0;
            const all=a.total>0&&a.done===a.total;
            return '<span class="sChip'+(all?' done':'')+'">'+(all?'✓ ':'')+esc(a.title)+' <b>'+a.done+'/'+a.total+'</b> ('+ap+'%)</span>';
          }).join(''):'<span style="font-size:12.5px;color:var(--muted)">활동 내역이 없습니다.</span>')+'</div></td></tr>';
      }
      return html;
    }).join('');
  }
}
function csvCell(v){const s=String(v==null?'':v);return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
function recordsCsv(){
  const cols=recCols(),rows=recRows(cols);
  if(!rows.length){toast('내려받을 누적 기록이 없습니다.');return;}
  let lines;
  if(recF.mode==='matrix'){
    const head=['번호','이름'].concat(cols.map(c=>c.label)).concat(['완료','대상','완료율(%)']);
    lines=[head.map(csvCell).join(',')].concat(rows.map(r=>{
      const cells=cols.map(c=>{
        const i=(recData.columns||[]).findIndex(x=>x.key===c.key);
        const v=r.cells?r.cells[i]:undefined;
        return (v===undefined||v<0)?'-':(v===1?'O':'X');
      });
      return [r.number,r.name].concat(cells).concat([r.done,r.target,Math.round(r.rate*100)]).map(csvCell).join(',');
    }));
  }else{
    lines=[['번호','이름','완료','대상','완료율(%)','참여횟수','최근날짜'].map(csvCell).join(',')].concat(
      rows.map(r=>[r.number,r.name,r.done,r.target,Math.round(r.rate*100),r.target,r.last].map(csvCell).join(',')));
  }
  downloadText('\ufeff'+lines.join('\r\n'),'누적기록_'+recF.mode+'_'+today()+'.csv','text/csv;charset=utf-8');
  toast('누적 기록 CSV를 내려받았습니다.');
}

/* ================= 외부 백업 (FSA live + 월 사본) ================= */
function fsaSupported(){return typeof window.showDirectoryPicker==='function';}
async function loadDirHandle(){
  try{
    const r=await getAll('handles');
    const h=r.find(x=>x.key==='dir');
    dirHandle=h?h.handle:null;
  }catch(e){dirHandle=null;}
}
async function ensurePerm(h){
  if(!h)return false;
  try{
    const q=await h.queryPermission({mode:'readwrite'});
    if(q==='granted')return true;
    const r=await h.requestPermission({mode:'readwrite'});
    return r==='granted';
  }catch(e){return false;}
}
async function connectBackupDir(){
  if(!fsaSupported()){toast('이 브라우저는 폴더 연결을 지원하지 않습니다. [다운로드]/[가져오기]를 사용해 주세요.');return;}
  try{
    const d=await window.showDirectoryPicker({mode:'readwrite'});
    dirHandle=d;
    await putMany([['handles',{key:'dir',handle:d}]]);
    const ok=await writeLiveBackup(false);
    toast(ok?'백업 폴더를 연결하고 첫 저장을 완료했습니다.':'폴더는 연결됐으나 첫 저장에 실패했습니다.');
  }catch(e){
    if(e&&e.name!=='AbortError')toast('폴더 연결 실패: '+(e.message||e));
  }
}
function backupJSON(){
  const archive=[];
  Object.keys(archiveMap).forEach(k=>{Object.keys(archiveMap[k]).forEach(i=>archive.push(archiveMap[k][i]));});
  return JSON.stringify({app:'eduboard',version:APP_VERSION,exportedAt:new Date().toISOString(),
    students:S.students,tabs:S.tabs,works:S.works,marks:S.marks,settings:S.settings,
    series:Object.keys(seriesMap).map(k=>seriesMap[k]),archive:archive},null,2);
}
function downloadText(text,name,type){
  const blob=new Blob([text],{type:type||'application/json;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},500);
}
async function writeLiveBackup(auto){
  const text=backupJSON();
  if(dirHandle&&await ensurePerm(dirHandle)){
    try{
      const curMonth=monthKey(now());
      if(S.settings.lastSnapshotMonth&&S.settings.lastSnapshotMonth!==curMonth){
        try{
          const oldF=await dirHandle.getFileHandle('eduboard-live.json');
          const oldText=await (await oldF.getFile()).text();
          const sf=await dirHandle.getFileHandle('eduboard-'+S.settings.lastSnapshotMonth+'.json',{create:true});
          const sw=await sf.createWritable(); await sw.write(oldText); await sw.close();
        }catch(e){/* 이전 live 없음 = 첫 백업 */}
      }
      const f=await dirHandle.getFileHandle('eduboard-live.json',{create:true});
      const w=await f.createWritable(); await w.write(text); await w.close();
      S.settings.lastSnapshotMonth=curMonth;
      S.settings.lastBackupAt=now();
      enqueue(saveSettings); renderStorage(); renderModeBadge();
      if(!auto)toast('백업 파일(eduboard-live.json)에 저장했습니다.');
      return true;
    }catch(e){
      if(!auto)toast('백업 파일 저장 실패: '+(e.message||e));
      return false;
    }
  }
  if(auto)return false; /* 자동은 다운로드 폴백 안 함(스팸 방지) */
  downloadText(text,'전자칠판백업_'+today()+'.json');
  S.settings.lastBackupAt=now();
  enqueue(saveSettings); renderStorage(); renderModeBadge();
  toast('백업 파일을 내려받았습니다. (폴더 미연결 — 매번 새 파일이 생깁니다)');
  return true;
}
async function restoreFromBackupFile(){
  let text=null;
  if(dirHandle&&await ensurePerm(dirHandle)){
    try{
      const f=await dirHandle.getFileHandle('eduboard-live.json');
      text=await (await f.getFile()).text();
    }catch(e){text=null;}
  }
  if(text){ applyBackupText(text,'백업 폴더의 live 파일'); return; }
  $('gImportFile').click();
}
/* 복원 직전 현재 상태를 백업 폴더에 별도 파일로 남깁니다 (폴더가 연결된 경우에만) */
async function writePreRestoreCopy(){
  if(!(dirHandle&&await ensurePerm(dirHandle)))return false;
  try{
    const d=new Date();
    const stamp=d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate())+'_'+pad2(d.getHours())+pad2(d.getMinutes());
    const f=await dirHandle.getFileHandle('eduboard-before-restore-'+stamp+'.json',{create:true});
    const w=await f.createWritable(); await w.write(backupJSON()); await w.close();
    return true;
  }catch(e){return false;}
}
function applyBackupText(text,label){
  let data;
  try{data=JSON.parse(text);}catch(e){toast('✗ JSON을 읽을 수 없습니다.');return;}
  if(!data||!Array.isArray(data.students)||!Array.isArray(data.tabs)){toast('✗ 올바른 백업 파일이 아닙니다.');return;}
  const snap=snapshotAll(true);
  askConfirm('백업 복원 ('+label+')',
    '백업의 명단·탭·임시 기록·마감 아카이브를 이 PC로 불러옵니다.<br>현재 데이터는 <b>마감 기록까지 모두</b> 교체됩니다.<br>'+
    '백업 폴더가 연결되어 있으면 복원 직전 상태를 <b>eduboard-before-restore-날짜.json</b>으로 먼저 남깁니다. 폴더가 없으면 [다운로드]로 지금 상태를 먼저 받아 두세요.<br><br>계속할까요?',
    '복원',async()=>{
      const kept=await writePreRestoreCopy();
      S.students=data.students;S.tabs=data.tabs;S.works=data.works||{};S.marks=data.marks||{};
      if(data.settings){
        const imp=Object.assign({},data.settings);
        ['pendingSave','lastBackupAt','lastSnapshotMonth','storagePersisted'].forEach(k=>{delete imp[k];});
        Object.assign(S.settings,imp);
      }
      clearPending();resetSaveState();hideUncertain();
      seriesMap={};archiveMap={};
      (data.series||[]).forEach(s=>{seriesMap[s.seriesKey]=s;});
      (data.archive||[]).forEach(r=>{
        if(!archiveMap[r.seriesKey])archiveMap[r.seriesKey]={};
        archiveMap[r.seriesKey][r.studentId]=r;
      });
      S.tabs.forEach(t=>{if(!S.works[t.workId])S.works[t.workId]={id:t.workId,tabId:t.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};});
      if(!S.tabs.length){const tid='a'+rid(),wid='w'+rid();
        S.tabs=[{id:tid,title:'수업 활동',date:today(),order:1,workId:wid,createdAt:now()}];
        S.works[wid]={id:wid,tabId:tid,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};}
      if(!S.tabs.find(t=>t.id===S.settings.activeTab))S.settings.activeTab=sortedTabs()[0].id;
      rSig=null;tSig=null;recData=null;
      enqueue(async()=>{
        try{
          await persistArchiveAll();   /* 옛 마감 기록을 비우고 백업 내용으로 통째로 교체 */
          await persistAll();storageOkAgain();
        }catch(e){storageFail(e);}
      });
      renderTeacher();sendSnapshot();setView('roster');
      toast('✓ 백업을 복원했습니다.'+(kept?' (복원 직전 상태는 백업 폴더에 남겼습니다)':''),'되돌리기',()=>{restoreAll(snap);toast('되돌렸습니다.');},12000);
    },false);
}
function exportBackup(){
  downloadText(backupJSON(),'전자칠판백업_'+today()+'.json');
  S.settings.lastBackupAt=now();
  enqueue(saveSettings);renderStorage();renderModeBadge();
  toast('JSON 백업 파일을 내려받았습니다.');
}
function importBackup(e){
  const file=e.target.files&&e.target.files[0];
  e.target.value='';
  if(!file)return;
  const reader=new FileReader();
  reader.onload=()=>applyBackupText(String(reader.result),'다운로드 파일');
  reader.readAsText(file);
}

/* ================= 시트에서 복원 (진행 중 탭) ================= */
async function restoreFromSheet(){
  if(!isSheetMode()&&!(HAS_GOOGLE&&GoogleSync.isConfigValid())){toast('시트 설정이 필요합니다.');return;}
  const snap=snapshotAll();
  toast('시트에서 진행 중 기록을 불러오는 중…');
  const r=await GoogleSync.loadRestore();
  if(!r.success){toast('✗ 복원 실패: '+(r.message||r.error||'오류'),null,null,7000);return;}
  if(!r.tabs||!r.tabs.length){toast('복원할 진행 중 탭이 없습니다. 마감된 기록은 [누적 기록 보기] 또는 [가져오기]를 쓰세요.',null,null,7000);return;}
  askConfirm('시트에서 복원',
    '시트의 <b>진행 중 탭 '+r.tabs.length+'개</b>와 학생 '+(r.students||[]).length+'명의 완료 기록을 이 PC로 불러옵니다.<br>'+
    '현재 이 PC의 명단·탭·기록은 교체됩니다. <b>이름은 비어 있으니</b> 복원 후 명단에서 채워 넣으세요.<br>'+
    '마감된 기록은 복원되지 않고 [누적 기록 보기]에 남습니다.<br><br>계속할까요?',
    '복원',()=>{
      S.students=(r.students||[]).map(s=>({id:s.id,number:s.number,name:(s.number+'번'),active:true}));
      S.tabs=(r.tabs||[]).map(t=>({id:t.id,title:t.title,date:t.date||today(),order:t.order,workId:t.workId,createdAt:now()}));
      S.works={};S.marks={};
      S.tabs.forEach(t=>{
        S.works[t.workId]={id:t.workId,tabId:t.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
        S.marks[t.workId]={};
      });
      (r.marks||[]).forEach(mk=>{
        if(!S.marks[mk.workId])S.marks[mk.workId]={};
        S.marks[mk.workId][mk.studentId]={workId:mk.workId,studentId:mk.studentId,completed:!!mk.completed,changedAt:mk.completedAt||now()};
      });
      S.settings.activeTab=S.tabs[0].id;S.settings.rosterKind='restored';S.studentCurrentTab=S.tabs[0].id;
      rSig=null;tSig=null;recData=null;
      saveAll();renderTeacher();sendSnapshot();setView('roster');
      toast('✓ 복원 완료 — 명단에서 이름을 채워 넣으세요.','되돌리기',()=>{restoreAll(snap);toast('되돌렸습니다.');},12000);
    },false);
}

/* ================= 집계 검증 ================= */
function ensureVerifyUI(){
  if($('gVerifyModal'))return;
  const m=document.createElement('div');
  m.className='modal';m.id='gVerifyModal';
  m.innerHTML='<div class="mCard wide">'+
    '<h3>집계 검증</h3>'+
    '<div class="mSub"><b>자체 검증</b>: 가상 데이터로 로컬 집계 알고리즘(회차·기간·정렬·합계)을 기대값과 대조합니다(오프라인 가능). '+
    '<b>교차 검증</b>: 시트 모드·미전송 0건일 때 로컬 집계와 서버 집계를 마감 회차만 비교합니다(시트 읽기만, 쓰기 없음).</div>'+
    '<div class="tListWrap" style="max-height:min(56vh,460px)">'+
      '<table class="tTable"><thead><tr><th>검증 항목</th><th>기대</th><th>실제</th><th style="width:70px">결과</th></tr></thead>'+
      '<tbody id="verifyBody"></tbody></table>'+
    '</div>'+
    '<div class="mRow"><button class="btn ghost" id="verifySelf" type="button">자체 검증</button>'+
    '<button class="btn ghost" id="verifyCross" type="button">교차 검증</button><span class="sp"></span>'+
    '<button class="btn green" id="verifyClose" type="button">닫기</button></div>'+
    '</div>';
  document.body.appendChild(m);
  $('verifyClose').addEventListener('click',()=>m.classList.remove('show'));
  $('verifySelf').addEventListener('click',runSelfCheck);
  $('verifyCross').addEventListener('click',runCrossCheck);
}
function openVerify(){ensureVerifyUI();$('verifyBody').innerHTML='';$('gVerifyModal').classList.add('show');}
function vRow(name,exp,act,pass){
  return '<tr><td>'+esc(name)+'</td><td>'+esc(String(exp))+'</td><td>'+esc(String(act))+'</td>'+
    '<td style="text-align:center;font-weight:800;color:'+(pass?'#188a4e':'#c23a3a')+'">'+(pass?'✓':'✕')+'</td></tr>';
}
function runSelfCheck(){
  const out=[];
  /* 가상 데이터: 학생 3명(1,2,3 / 3번은 이후 삭제想定 스냅샷만), 회차 3개(같은 제목 같은 날 2회차 + 다른 달 1) */
  const S1={seriesKey:'wA',tabId:'aA',title:'독서록',dateStart:'2026-12-08',dateEnd:'2026-12-08',sealedAt:1000,uploadedAt:1};
  const S2={seriesKey:'wB',tabId:'aA',title:'독서록',dateStart:'2026-12-08',dateEnd:'2026-12-08',sealedAt:2000,uploadedAt:1};
  const S3={seriesKey:'wC',tabId:'aC',title:'준비물',dateStart:'2026-11-05',dateEnd:'2026-11-05',sealedAt:3000,uploadedAt:1};
  const A={
    wA:[{seriesKey:'wA',studentId:'s1',studentNumber:1,studentName:'가',completed:true,completedAt:1},
        {seriesKey:'wA',studentId:'s2',studentNumber:2,studentName:'나',completed:false,completedAt:null},
        {seriesKey:'wA',studentId:'s3',studentNumber:3,studentName:'다',completed:true,completedAt:1}],
    wB:[{seriesKey:'wB',studentId:'s1',studentNumber:1,studentName:'가',completed:true,completedAt:2},
        {seriesKey:'wB',studentId:'s2',studentNumber:2,studentName:'나',completed:true,completedAt:2},
        {seriesKey:'wB',studentId:'s3',studentNumber:3,studentName:'다',completed:false,completedAt:null}],
    wC:[{seriesKey:'wC',studentId:'s1',studentNumber:1,studentName:'가',completed:false,completedAt:null},
        {seriesKey:'wC',studentId:'s2',studentNumber:2,studentName:'나',completed:true,completedAt:3}]
  };
  const resolver=(sid,num,snap)=>({name:(sid==='s3'?snap:snap),matched:sid!=='s3',note:sid==='s3'?'당시 이름':''});
  const m=computeModel([S1,S2,S3],A,resolver);
  out.push(vRow('열 개수','3',m.columns.length,m.columns.length===3));
  out.push(vRow('회차 라벨(같은 제목·날짜 2건)','독서록 (12/08) 1회차·2회차',
    m.columns.filter(c=>c.title==='독서록').map(c=>c.label).join('·'),
    m.columns.filter(c=>c.title==='독서록').map(c=>c.label).join('·')==='독서록 (12/08) 1회차·독서록 (12/08) 2회차'));
  out.push(vRow('열 정렬(날짜순)','준비물(11/05) → 독서록 2건',m.columns.map(c=>c.title).join('→'),
    m.columns.map(c=>c.title).join('→')==='준비물→독서록→독서록'));
  out.push(vRow('기간(월) 개수','2 (2026-11, 2026-12)',m.periods.months.length,m.periods.months.length===2));
  out.push(vRow('학기 구분','2026-11→2학기, 2026-12→2학기',m.columns.map(c=>c.semester).join(','),
    m.columns.every(c=>c.semester==='2026-T2')));
  const stu1=m.rows.find(r=>r.student_number===1);
  const stu3=m.rows.find(r=>r.student_number===3);
  out.push(vRow('1번 완료/대상','2/3',stu1.done+'/'+stu1.target,stu1.done===2&&stu1.target===3));
  out.push(vRow('3번(명단 없음) 이름 스냅샷','다 (당시 이름)',stu3.name+(stu3.note?' ('+stu3.note+')':''),stu3.name==='다'&&stu3.note==='당시 이름'));
  const colW=m.columns.find(c=>c.key==='wC');
  out.push(vRow('준비물 열 합계','1/2',colW.done+'/'+colW.target,colW.done===1&&colW.target===2));
  let pass=out.every(r=>r.indexOf('✓')>=0);
  $('verifyBody').innerHTML=out.join('');
  toast(pass?'✓ 자체 검증 전부 통과':'✕ 자체 검증 실패 항목 있음',null,null,6000);
}
async function runCrossCheck(){
  if(!isSheetMode()){toast('교차 검증은 시트 연동 모드에서만 가능합니다.');return;}
  const pend=pendingCount();
  if(pend>0){toast('미전송 '+pend+'건이 있습니다. 먼저 [미전송 올리기]를 실행하세요.');return;}
  const local=buildLocalModel();
  const srv=await GoogleSync.loadMatrix();
  if(!srv.success){toast('✗ 시트 조회 실패: '+(srv.message||srv.error));return;}
  const out=[];
  const lcols=local.columns.filter(c=>c.sealed);
  const scols=(srv.columns||[]).filter(c=>c.sealed);
  out.push(vRow('마감 회차 수 일치',lcols.length,scols.length,lcols.length===scols.length));
  const lkeys=lcols.map(c=>c.key).sort().join(',');
  const skeys=scols.map(c=>c.key).sort().join(',');
  out.push(vRow('마감 회차 키 집합','일치','일치',lkeys===skeys));
  let cellDiff=0,sumDiff=0;
  scols.forEach(sc=>{
    const lc=lcols.find(c=>c.key===sc.key);
    if(!lc)return;
    if(lc.done!==sc.done||lc.target!==sc.target)sumDiff++;
    (srv.rows||[]).forEach(sr=>{
      const lr=local.rows.find(x=>x.student_id===sr.student_id);
      const li=(local.columns.findIndex(c=>c.key===sc.key));
      const si=(srv.columns.findIndex(c=>c.key===sc.key));
      const lv=lr&&lr.cells?lr.cells[li]:undefined;
      const sv=sr.cells?sr.cells[si]:undefined;
      if((lv===undefined?-1:lv)!==(sv===undefined?-1:sv))cellDiff++;
    });
  });
  out.push(vRow('회차별 완료/대상 불일치','0',sumDiff,sumDiff===0));
  out.push(vRow('학생 셀 불일치','0',cellDiff,cellDiff===0));
  $('verifyBody').innerHTML=out.join('');
  const pass=out.every(r=>r.indexOf('✓')>=0);
  toast(pass?'✓ 교차 검증 일치 (로컬 집계 = 서버 집계)':'✕ 교차 검증 불일치 있음',null,null,7000);
}

/* ================= 스프레드시트 초기화 ================= */
function ensureResetUI(){
  if($('gResetModal'))return;
  const m=document.createElement('div');
  m.className='modal';m.id='gResetModal';
  m.innerHTML='<div class="mCard">'+
    '<h3>스프레드시트 초기화</h3>'+
    '<div class="mSub">시트의 <b>기록 · 저장로그</b>를 비웁니다. <b>이 PC 아카이브는 지워지지 않습니다.</b> 시스템로그·백업·토큰은 남습니다.</div>'+
    '<label class="check" style="margin-top:6px"><input type="checkbox" id="rsBackup" checked> 초기화 전 백업 시트 남기기 (최근 3개 유지)</label>'+
    '<label for="rsConfirm">마지막 확인 — 아래에 <b>초기화</b> 세 글자를 입력하세요</label>'+
    '<input id="rsConfirm" type="text" autocomplete="off" spellcheck="false" placeholder="초기화">'+
    '<div class="qMsg" id="rsMsg" aria-live="polite"></div>'+
    '<div class="mRow"><button class="btn ghost" id="rsCancel" type="button">취소</button>'+
    '<button class="btn danger" id="rsRun" type="button" disabled>초기화 실행</button></div>'+
    '</div>';
  document.body.appendChild(m);
  $('rsCancel').addEventListener('click',()=>m.classList.remove('show'));
  $('rsConfirm').addEventListener('input',()=>{$('rsRun').disabled=$('rsConfirm').value.trim()!=='초기화';});
  $('rsConfirm').addEventListener('keydown',e=>{if(e.key==='Enter'&&!$('rsRun').disabled){e.preventDefault();runReset();}});
  $('rsRun').addEventListener('click',runReset);
}
function openReset(){
  if(!isSheetMode()&&!(HAS_GOOGLE&&GoogleSync.isConfigValid())){toast('시트 설정이 필요합니다.');return;}
  ensureResetUI();
  $('rsConfirm').value='';$('rsRun').disabled=true;
  $('rsMsg').textContent='';$('rsMsg').className='qMsg';
  $('rsBackup').checked=true;
  $('gResetModal').classList.add('show');
}
async function runReset(){
  const txt=$('rsConfirm').value.trim();
  if(txt!=='초기화'){$('rsMsg').textContent='확인 문구가 일치하지 않습니다.';$('rsMsg').className='qMsg warn';return;}
  const backup=$('rsBackup').checked;
  const btn=$('rsRun');btn.disabled=true;btn.textContent='초기화 중…';
  $('rsMsg').textContent='서버에서 시트를 비우는 중입니다…';$('rsMsg').className='qMsg';
  const r=await GoogleSync.sendReset({confirm_text:txt,backup:backup,scope:'sheets'});
  btn.textContent='초기화 실행';
  if(!r.success){
    btn.disabled=false;
    $('rsMsg').textContent='✗ '+(r.message||r.error||'오류')+' — 아무것도 지워지지 않았습니다.';
    $('rsMsg').className='qMsg warn';return;
  }
  /* 시트만 초기화. 로컬 아카이브는 유지하되 uploadedAt 초기화(다시 올려야 함) */
  Object.keys(seriesMap).forEach(k=>{seriesMap[k].uploadedAt=null;});
  enqueue(async()=>{
    try{await putMany(Object.keys(seriesMap).map(k=>['series',seriesMap[k]]));}catch(e){}
  });
  recData=null;resetSaveState();clearPending();hideUncertain();
  renderTeacher();sendSnapshot();
  $('gResetModal').classList.remove('show');
  toast('✓ 시트 초기화 완료 — 삭제 '+ (r.deleted_rows||0) +'행. 이 PC 기록은 유지되며 [미전송 올리기]로 다시 올릴 수 있습니다.',null,null,9000);
}

/* ---------- 저장소 보호 요청 ---------- */
function requestPersist(){
  try{
    if(navigator.storage&&navigator.storage.persisted){
      navigator.storage.persisted().then(ok=>{
        if(ok){S.settings.storagePersisted='granted';renderStorage();}
        else if(navigator.storage.persist){
          navigator.storage.persist().then(g=>{
            S.settings.storagePersisted=g?'granted':'denied';
            enqueue(saveSettings);renderStorage();
          });
        }else{S.settings.storagePersisted='denied';renderStorage();}
      });
    }
  }catch(e){}
}

/* ---------- 교사용 창 중복 방지 ---------- */
/* 같은 프로그램을 두 창에서 열면 나중에 저장한 쪽이 앞의 변경을 덮어쓰므로, 한 번에 한 창만 허용합니다.
   (Web Locks 미지원 환경에서는 검사를 건너뜁니다) */
async function acquireTeacherLock(){
  if(!(navigator.locks&&navigator.locks.request))return true;
  for(let i=0;i<5;i++){
    const got=await new Promise(resolve=>{
      try{
        navigator.locks.request('eduboard-teacher-window',{ifAvailable:true},lock=>{
          if(!lock){resolve(false);return;}
          resolve(true);
          return new Promise(()=>{});   /* 이 창이 닫힐 때까지 잠금 유지 */
        }).catch(()=>resolve(true));
      }catch(e){resolve(true);}
    });
    if(got)return true;
    await new Promise(r=>setTimeout(r,600));   /* 새로고침 직후 이전 잠금이 풀리길 잠시 기다림 */
  }
  return false;
}
function showDuplicateBlock(){
  const d=document.createElement('div');
  d.setAttribute('role','alertdialog');
  d.style.cssText='position:fixed;inset:0;z-index:99999;background:#123f2e;color:#f3efe4;display:flex;flex-direction:column;'+
    'align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center';
  d.innerHTML='<div style="font-size:22px;font-weight:800">이미 다른 교사용 창이 열려 있습니다</div>'+
    '<div style="font-size:15px;line-height:1.75;max-width:560px">같은 프로그램을 두 창에서 열면 나중에 저장한 쪽이 앞의 변경을 덮어쓸 수 있어 이 창은 멈춰 두었습니다.<br>'+
    '다른 교사용 창(탭)을 닫은 뒤 아래 버튼을 눌러 주세요.</div>'+
    '<button type="button" id="dupRetry" style="padding:11px 22px;font-size:15px;font-weight:800;border:none;border-radius:999px;background:#f3efe4;color:#123f2e;cursor:pointer">다시 확인</button>';
  document.body.appendChild(d);
  $('dupRetry').addEventListener('click',()=>location.reload());
}

/* ---------- 부팅 ---------- */
(async()=>{
  if(!await acquireTeacherLock()){showDuplicateBlock();return;}
  renderConn();
  ensureTopButtons();ensureStorageUI();ensureUncertainBanner();ensureSealUI();ensureRecordsUI();ensureResetUI();ensureModeBadge();
  requestPersist();
  if(!GOOD){$('openStuBtn').disabled=true;}
  try{
    db=await openDB();
    const [sts,tabs,works,marks,setts,series,archive]=await Promise.all([
      getAll('students'),getAll('tabs'),getAll('works'),getAll('marks'),getAll('settings'),
      getAll('series'),getAll('archive')]);
    (series||[]).forEach(s=>{seriesMap[s.seriesKey]=s;});
    (archive||[]).forEach(r=>{
      if(!archiveMap[r.seriesKey])archiveMap[r.seriesKey]={};
      archiveMap[r.seriesKey][r.studentId]=r;
    });
    if(sts.length===0&&tabs.length===0){
      for(let i=0;i<22;i++)S.students.push({id:'s'+String(i+1).padStart(2,'0'),number:i+1,name:virtualName(i),active:true});
      const t1={id:'a1',title:'수업 활동',date:today(),order:1,workId:'w1',createdAt:now()};
      const t2={id:'a2',title:'과제 제출',date:today(),order:2,workId:'w2',createdAt:now()};
      S.tabs=[t1,t2];
      S.works={w1:{id:'w1',tabId:'a1',revision:0,savedRevision:0,lastChangeAt:null,savedAt:null},
               w2:{id:'w2',tabId:'a2',revision:0,savedRevision:0,lastChangeAt:null,savedAt:null}};
      S.settings.activeTab='a1';S.settings.rosterKind='virtual';
      await putMany(S.students.map(s=>['students',s]).concat([['tabs',t1],['tabs',t2],
        ['works',S.works.w1],['works',S.works.w2],['settings',{key:'app',value:S.settings}]]));
      toast('가상 명단 22명으로 시작합니다 — [학생 명단]에서 초기화 후 실제 명단을 입력하세요. 저장은 기본 [로컬 전용]입니다.',null,null,7000);
    }else{
      S.students=sts;S.tabs=tabs;
      works.forEach(w=>S.works[w.id]=w);
      marks.forEach(r=>{(S.marks[r.workId]||(S.marks[r.workId]={}))[r.studentId]=r;});
      if(setts[0])Object.assign(S.settings,setts[0].value);
      delete S.settings.virtualN;
      if(!S.settings.rosterKind)S.settings.rosterKind='virtual';
      if(!S.settings.storageMode)S.settings.storageMode='local';
      if(!S.tabs.length){
        const t1={id:'a'+rid(),title:'수업 활동',date:today(),order:1,workId:'w'+rid(),createdAt:now()};
        S.tabs=[t1];
        S.works[t1.workId]={id:t1.workId,tabId:t1.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
        await putMany([['tabs',t1],['works',S.works[t1.workId]]]);
      }
      S.tabs.forEach(t=>{if(!S.works[t.workId])S.works[t.workId]={id:t.workId,tabId:t.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};});
      sortedTabs().forEach((t,i)=>{t.order=i+1;});
      if(!S.tabs.find(t=>t.id===S.settings.activeTab))S.settings.activeTab=sortedTabs()[0].id;
      const d=dirtyCount();
      if(d>0)toast('이전 임시 작업을 복구했습니다 — 미저장 탭 '+d+'개',null,null,6000);
    }
    await loadDirHandle();
    const p=S.settings.pendingSave;
    if(p&&p.payload&&S.works[p.workId]){
      gSave={status:'UNCERTAIN',workId:p.workId,tabId:p.tabId,rev:p.rev||0,payload:p.payload,action:null};
      showUncertain('이전 저장 요청의 결과를 확인하지 못했습니다. [다시 시도]를 누르면 같은 요청으로 재전송합니다.');
    }else if(p){clearPending();}
    renderSettings();renderTeacher();qIdle();
  }catch(e){
    storageFail(e);
    toast('로컬 저장소를 열 수 없습니다. 시크릿 창이면 일반 창으로 열어주세요.',null,null,8000);
  }
})();

function ensureUncertainBanner(){
  if($('saveUncertainBanner'))return;
  const b=document.createElement('div');
  b.className='banner'; b.id='saveUncertainBanner'; b.style.display='none';
  b.innerHTML='⚠ 저장 결과를 확인하지 못했습니다. 임시 데이터는 유지됩니다. '+
    '<button id="saveRetryBtn" type="button">다시 시도</button>'+
    '<button id="saveLaterBtn" type="button">나중에</button>'+
    '<span id="saveUncertainMsg"></span>';
  document.body.insertBefore(b,document.body.firstChild);
  $('saveRetryBtn').addEventListener('click',retrySave);
  $('saveLaterBtn').addEventListener('click',()=>{hideUncertain();toast('배너만 숨겼습니다. 저장 요청은 확정되지 않았으며 새로고침 후 다시 표시됩니다.',null,null,6000);});
}

})();
