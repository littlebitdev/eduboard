/* teacher.js — 교사용 창 (유일한 데이터 주인)
 * IndexedDB를 소유하고, 명단·활동 탭·배치를 관리하며,
 * 학생 창에서 오는 터치/탭전환 메시지를 순서대로 처리합니다.
 */
(function(){
"use strict";
if(IS_STUDENT) return;   /* 학생 창에서는 아무것도 하지 않음 */

document.body.classList.add('teacher');
$('browserPill').textContent=(navigator.userAgent.includes('Edg/')?'Edge':navigator.userAgent.includes('Whale/')?'웨일':navigator.userAgent.includes('Chrome/')?'Chrome':'브라우저')+' 사용 중';
$('verPill').textContent='v'+APP_VERSION;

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
  settings:{pct:50,cooldown:400,palm:true,activeTab:null,rosterKind:'virtual'},storageOk:true,studentCurrentTab:null};
let db=null,queue=Promise.resolve(),view='status',freshId=null,rSig=null,tSig=null,freshTab=null;
const session=rid(); let studentWin=null,connected=false,lastSeen=0;
const lastTouch={};
function enqueue(fn){queue=queue.then(fn).catch(e=>console.error(e));return queue;}

/* ---------- IndexedDB ---------- */
function openDB(){return new Promise((res,rej)=>{
  const r=indexedDB.open('eduboard-app',1);
  r.onupgradeneeded=()=>{const d=r.result;
    d.createObjectStore('students',{keyPath:'id'});
    d.createObjectStore('tabs',{keyPath:'id'});
    d.createObjectStore('works',{keyPath:'id'});
    d.createObjectStore('marks',{keyPath:['workId','studentId']});
    d.createObjectStore('settings',{keyPath:'key'});};
  r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);});}
function putMany(pairs){return new Promise((res,rej)=>{
  if(!pairs.length){res();return;}
  const stores=[...new Set(pairs.map(p=>p[0]))];
  const tx=db.transaction(stores,'readwrite');
  pairs.forEach(([s,o])=>tx.objectStore(s).put(o));
  tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); tx.onabort=()=>rej(tx.error||new Error('트랜잭션 중단'));});}
function getAll(store){return new Promise((res,rej)=>{
  const rq=db.transaction(store,'readonly').objectStore(store).getAll();
  rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error);});}
function persistAll(){return new Promise((res,rej)=>{
  const tx=db.transaction(['students','tabs','works','marks','settings'],'readwrite');
  const ss=tx.objectStore('students'); ss.clear(); S.students.forEach(s=>ss.put(s));
  const ts=tx.objectStore('tabs'); ts.clear(); S.tabs.forEach(t=>ts.put(t));
  const ws=tx.objectStore('works'); ws.clear(); Object.values(S.works).forEach(w=>ws.put(w));
  const ms=tx.objectStore('marks'); ms.clear();
  Object.values(S.marks).forEach(m=>Object.values(m).forEach(r=>ms.put(r)));
  tx.objectStore('settings').put({key:'app',value:S.settings});
  tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); tx.onabort=()=>rej(tx.error||new Error('트랜잭션 중단'));});}
function saveAll(){enqueue(async()=>{try{await persistAll();storageOkAgain();}catch(e){storageFail(e);}});}
async function saveSettings(){await putMany([['settings',{key:'app',value:S.settings}]]);}
function storageFail(e){S.storageOk=false;$('storeWarn').style.display='block';console.error(e);}
function storageOkAgain(){if(!S.storageOk){S.storageOk=true;$('storeWarn').style.display='none';}}
$('storeRetry').addEventListener('click',async()=>{
  try{
    if(!db)db=await openDB();
    await persistAll();
    storageOkAgain();toast('임시 저장이 정상으로 돌아왔습니다.');renderTeacher();
  }catch(e){storageFail(e);toast('여전히 저장할 수 없습니다. 시크릿 창/브라우저 데이터 설정을 확인하세요.');}
});

/* ---------- 상태 조립 ---------- */
const activeStudents=()=>S.students.filter(s=>s.active).sort((a,b)=>a.number-b.number);
const sortedStudents=()=>S.students.slice().sort((a,b)=>a.number-b.number);
const sortedTabs=()=>S.tabs.slice().sort((a,b)=>a.order-b.order);
const nextNumber=()=>S.students.reduce((a,s)=>Math.max(a,s.number),0)+1;
const curTab=()=>S.tabs.find(t=>t.id===S.settings.activeTab)||S.tabs[0];
const curWork=()=>{const t=curTab();return t?S.works[t.workId]:null;};
function buildView(forStudent){
  const tabId=(forStudent&&S.studentCurrentTab)?S.studentCurrentTab:S.settings.activeTab;
  const t=S.tabs.find(x=>x.id===tabId)||S.tabs[0];
  if(!t)return null;
  const w=S.works[t.workId]; if(!w)return null;
  const act=activeStudents(), m=S.marks[w.id]||{}; let done=0;
  const list=act.map(s=>{const c=!!(m[s.id]&&m[s.id].completed);if(c)done++;
    return {id:s.id,number:s.number,name:s.name,completed:c};});
  const v={tabId:t.id,title:t.title,date:t.date,students:list,done,total:list.length,
    pct:S.settings.pct,palm:S.settings.palm,rev:w.revision};
  if(forStudent){
    v.tabs=sortedTabs().map(x=>{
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
  const w=S.works[t.workId],key=w.id+':'+sid,n=now();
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

/* ---------- 렌더 ---------- */
function renderTabs(){
  const el=$('tabs'); el.innerHTML='';
  const act=activeStudents().length;
  sortedTabs().forEach(t=>{
    const w=S.works[t.workId],m=S.marks[t.workId]||{};
    const done=activeStudents().filter(s=>m[s.id]&&m[s.id].completed).length;
    const b=document.createElement('button');
    b.className='tab'+(t.id===curTab().id?' on':'')+((w&&w.revision>w.savedRevision)?' dirty':'');
    b.innerHTML='<span class="dot" title="확정 저장 안 됨"></span>'+esc(t.title)+' <span class="cnt">'+done+'/'+act+'</span>';
    b.title=t.title+' ('+t.date+') — 더블클릭하면 탭 관리';
    b.addEventListener('click',()=>{if(S.settings.activeTab===t.id)return;
      S.settings.activeTab=t.id;enqueue(saveSettings);renderTeacher();});
    b.addEventListener('dblclick',openTabMgr);
    el.appendChild(b);
  });
  const add=document.createElement('button');
  add.className='tabAdd';add.textContent='+ 탭';
  add.addEventListener('click',openModal);
  el.appendChild(add);
  const mgr=document.createElement('button');
  mgr.className='tabMgr';mgr.textContent='탭 관리';
  mgr.addEventListener('click',openTabMgr);
  el.appendChild(mgr);
}
function renderStatus(){
  const v=buildView(false); if(!v)return;
  $('curTitle').textContent=v.title+' — 현황';
  $('cDone').textContent=v.done; $('cUndone').textContent=v.total-v.done; $('cTotal').textContent=v.total;
  const w=curWork(),dirty=w.revision>w.savedRevision;
  const dp=$('dirtyPill');
  dp.textContent=dirty?'● 미저장 (확정 저장 전)':'변경 없음';
  dp.className='pill '+(dirty?'warn':'ok');
  const mk=(s,done)=>'<button class="sChip'+(done?' done':'')+'" data-id="'+s.id+'">'+(done?'✓ ':'')+s.number+' '+esc(s.name)+'</button>';
  $('doneList').innerHTML=v.students.filter(s=>s.completed).map(s=>mk(s,true)).join('')||'<span style="font-size:12.5px;color:var(--muted)">아직 없습니다</span>';
  $('undoneList').innerHTML=v.students.filter(s=>!s.completed).map(s=>mk(s,false)).join('')||'<span style="font-size:12.5px;color:var(--muted)">'+(v.total?'전원 완료! 🎉':'명단에 활성 학생이 없습니다')+'</span>';
  renderMeta();
}
function renderMeta(){
  const w=curWork(); if(!w)return;
  const dirtyTabs=S.tabs.filter(t=>S.works[t.workId]&&S.works[t.workId].revision>S.works[t.workId].savedRevision).length;
  const inactive=S.students.length-activeStudents().length;
  $('metaLine').innerHTML=
    '마지막 변경: <b>'+fmtT(w.lastChangeAt)+'</b> · 작업 날짜: <b>'+esc(curTab().date)+'</b><br>'+
    'Google 확정 저장: <b>아직 연결 전 (5단계에서 제공)</b> · 미저장 탭 <b>'+dirtyTabs+'개</b><br>'+
    '임시 저장: <b>'+(S.storageOk?'이 PC에 저장됨 ✓':'실패 ⚠ 위 경고 확인')+'</b>'+(inactive>0?' · 비활성 '+inactive+'명(기록 보존)':'');
}
function renderRoster(){
  const all=sortedStudents(), act=all.filter(s=>s.active).length;
  const kind=!all.length?'<span class="pill mute">명단 없음</span>'
    :(S.settings.rosterKind==='real'?'<span class="pill ok">내 명단</span>':'<span class="pill warn">가상 명단</span>');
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
  $('rMeta').innerHTML='명단 변경 사항은 즉시 이 PC에 저장되고 학생용 화면에 반영됩니다. '+
    'Google 스프레드시트 확정 저장은 <b>5단계</b>에서 제공됩니다. 삭제·초기화는 실행 직후 <b>되돌리기</b>로 복구할 수 있습니다.';
  if(!($('qMsg').className||'').includes('ok'))qIdle();
}
function renderPreview(){
  const v=buildView(false); if(!v)return;
  $('pvTop').style.height=(100-v.pct)+'%';
  $('pvGrid').style.height=v.pct+'%';
  $('pvTop').style.fontSize=Math.max(8,$('pv').clientWidth*0.028)+'px';
  $('pvTop').textContent=v.title+'  ·  '+v.done+'/'+v.total+' 완료';
  const g=renderGrid($('pvGrid'),v,false);
  $('pvNote').textContent=g
    ? '미리보기 — '+g.cols+'열 × '+g.rows+'행 · 버튼 영역 '+v.pct+'% · 이름 글자 자동 맞춤'+(g.shrunk?'(축소 적용됨)':'')
    : '미리보기 — 활성 학생이 없어 표시할 버튼이 없습니다.';
}
function renderConn(){
  const c=$('connChip');
  c.textContent='학생 창: '+(!studentWin?'미열림':connected?'연결됨 ✓':'끊김');
  c.className='connChip'+(connected?' ok':studentWin?' bad':'');
  $('reconnBtn').style.display=(studentWin&&!connected)?'':'none';
  $('closeStuBtn').style.display=studentWin?'':'none';
  $('openStuBtn').textContent=studentWin?'학생용 화면 열기/재사용':'학생용 화면 열기';
}
function renderTeacher(){
  renderTabs();renderStatus();renderRoster();renderPreview();renderConn();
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

/* --- 변경 공통 + 되돌리기 --- */
function snapshotAll(){return{
  students:S.students.map(s=>({...s})),tabs:S.tabs.map(t=>({...t})),
  works:JSON.parse(JSON.stringify(S.works)),marks:JSON.parse(JSON.stringify(S.marks)),
  activeTab:S.settings.activeTab,rosterKind:S.settings.rosterKind,studentCurrentTab:S.studentCurrentTab};}
function restoreAll(snap){
  S.students=snap.students;S.tabs=snap.tabs;S.works=snap.works;S.marks=snap.marks;
  S.settings.activeTab=snap.activeTab;S.settings.rosterKind=snap.rosterKind;S.studentCurrentTab=snap.studentCurrentTab;
  rSig=null;tSig=null;saveAll();renderTeacher();sendSnapshot();
}
function commitChange(msg,snap,quiet){
  saveAll();renderTeacher();sendSnapshot();
  if(snap)toast(msg,'되돌리기',()=>{restoreAll(snap);toast('되돌렸습니다.');},9000);
  else if(!quiet&&msg)toast(msg);
}

/* --- 빠른 추가: 번호 칸 수정 + 이름 Enter --- */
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
  const pushed=S.students.filter(s=>s.number>=n);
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
  if(!isFinite(n)||n<1||n>999){$('qNum').value=nextNumber();}
  else $('qNum').value=n;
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

/* --- 표 내 편집 --- */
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
    '현재 임시 작업의 완료 기록도 함께 지워집니다. Google 스프레드시트에 이미 저장된 과거 기록은 영향이 없습니다.<br>'+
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

/* --- 명단 전체 초기화 --- */
$('rReset').addEventListener('click',()=>{
  if(!S.students.length)return;
  askConfirm('명단 전체 초기화',
    '명단의 <b>모든 학생 '+S.students.length+'명</b>을 삭제합니다.<br>'+
    '현재 임시 작업의 <b>완료 기록도 함께</b> 지워집니다.<br>'+
    '활동 탭은 그대로 남고, Google 스프레드시트에 저장된 과거 기록은 영향이 없습니다.<br><br>'+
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

/* --- 일괄 입력 --- */
function parseRoster(text){
  const out=[];
  String(text).split(/\r?\n/).forEach(line=>{
    const t=line.trim(); if(!t)return;
    const m=t.match(/^(\d{1,3})\s*[.,)\t ]\s*(.+)$/);
    let name=m?m[2].trim():t;
    name=name.split(/[,\t]/)[0].replace(/\s+/g,' ').trim();
    if(name)out.push(name.slice(0,20));
  });
  return out;
}
function bMode(){const r=document.querySelector('input[name="bMode"]:checked');return r?r.value:'add';}
function updateBPrev(){
  const names=parseRoster($('bText').value);
  const el=$('bPrev'), mode=bMode();
  if(!names.length){el.textContent='인식된 이름이 없습니다.';el.className='bPrev';return;}
  if(mode==='replace'){
    el.innerHTML='<b>'+names.length+'명 인식</b> — 전체 교체 시 기존 명단 '+S.students.length+'명과 임시 완료 기록이 사라집니다. (되돌리기 가능)';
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
  const mode=bMode(), snap=snapshotAll();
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
});

/* --- 활동 탭 관리 --- */
function openTabMgr(){tSig=null;renderTabMgr();$('tModal').classList.add('show');}
$('goTabs').addEventListener('click',openTabMgr);
$('tClose').addEventListener('click',()=>{$('tModal').classList.remove('show');});
function renderTabMgr(){
  const list=sortedTabs(), act=activeStudents().length, body=$('tBody');
  const ae=document.activeElement;
  const editing=ae&&body.contains(ae)&&(ae.classList.contains('tTitle')||ae.classList.contains('tDate'));
  const sig=list.map(t=>t.id+':'+t.title+':'+t.date+':'+t.order).join('|')+'#'+S.settings.activeTab;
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
    const c=tr.querySelector('.tCnt'); const txt=done+'/'+act;
    if(c&&c.textContent!==txt)c.textContent=txt;
  });
}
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
  const h=e.target.closest('.dragH');
  if(!h){e.preventDefault();return;}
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
    '다른 탭과 학생 명단은 그대로입니다. Google 스프레드시트에 저장된 과거 기록은 삭제되지 않습니다.<br><br>'+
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

/* --- 확인 모달 --- */
let cFn=null;
function askConfirm(title,msg,okLabel,fn,danger){
  $('cTitle').textContent=title;$('cMsg').innerHTML=msg;
  $('cOk').textContent=okLabel;$('cOk').className='btn '+(danger?'danger':'green');
  cFn=fn;$('cModal').classList.add('show');
}
$('cCancel').addEventListener('click',()=>{$('cModal').classList.remove('show');cFn=null;if(view==='roster')$('qName').focus();});
$('cOk').addEventListener('click',()=>{const f=cFn;$('cModal').classList.remove('show');cFn=null;if(f)f();});

/* --- 설정 --- */
let pctTimer=0;
$('pctRange').addEventListener('input',()=>{
  S.settings.pct=+$('pctRange').value;
  $('pctVal').textContent=S.settings.pct+'%';
  renderPreview(); sendSnapshot();
  clearTimeout(pctTimer);pctTimer=setTimeout(()=>enqueue(saveSettings),400);
});
$('pctRange').addEventListener('change',()=>enqueue(saveSettings));
$('coolSel').addEventListener('change',()=>{S.settings.cooldown=+$('coolSel').value;enqueue(saveSettings);toast('재터치 무시 시간: '+(S.settings.cooldown/1000)+'초');});
$('palmChk').addEventListener('change',()=>{S.settings.palm=$('palmChk').checked;enqueue(saveSettings);sendSnapshot();});
function renderSettings(){
  $('pctRange').value=S.settings.pct;$('pctVal').textContent=S.settings.pct+'%';
  $('coolSel').value=String(S.settings.cooldown);$('palmChk').checked=S.settings.palm;
}

/* --- 활동 탭 추가 모달 --- */
function openModal(){$('mTitle').value='';$('mDate').value=today();$('modal').classList.add('show');setTimeout(()=>$('mTitle').focus(),50);}
$('mCancel').addEventListener('click',()=>$('modal').classList.remove('show'));
document.querySelectorAll('.modal').forEach(m=>m.addEventListener('click',e=>{if(e.target===m){m.classList.remove('show');cFn=null;}}));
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
  requestToggle(b.dataset.id,curTab().id);
}));

/* --- 학생 창 관리 --- */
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
  else if(d.type==='touch'){lastSeen=now();requestToggle(d.studentId,d.tabId);}
  else if(d.type==='switchTab'){lastSeen=now();S.studentCurrentTab=d.tabId;sendSnapshot();}
  else if(d.type==='bye'){connected=false;renderConn();}
});
setInterval(()=>{if(studentWin&&connected&&now()-lastSeen>5000){connected=false;renderConn();}},1000);
window.addEventListener('pagehide',()=>{try{if(studentWin&&!studentWin.closed)studentWin.postMessage({type:'bye'},ORIGIN);}catch(e){}});
let raf2=0;
window.addEventListener('resize',()=>{cancelAnimationFrame(raf2);raf2=requestAnimationFrame(renderPreview);});

/* --- 부팅: 복구 또는 가상 데이터 시드 --- */
(async()=>{
  renderConn();
  if(!GOOD){$('openStuBtn').disabled=true;return;}
  try{
    db=await openDB();
    const [sts,tabs,works,marks,setts]=await Promise.all([getAll('students'),getAll('tabs'),getAll('works'),getAll('marks'),getAll('settings')]);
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
      toast('가상 명단 22명으로 시작합니다 — [학생 명단]에서 초기화 후 실제 명단을 입력하세요.');
    }else{
      S.students=sts;S.tabs=tabs;
      works.forEach(w=>S.works[w.id]=w);
      marks.forEach(r=>{(S.marks[r.workId]||(S.marks[r.workId]={}))[r.studentId]=r;});
      if(setts[0])Object.assign(S.settings,setts[0].value);
      delete S.settings.virtualN;
      if(!S.settings.rosterKind)S.settings.rosterKind='virtual';
      if(!S.tabs.length){
        const t1={id:'a'+rid(),title:'수업 활동',date:today(),order:1,workId:'w'+rid(),createdAt:now()};
        S.tabs=[t1];S.works[t1.workId]={id:t1.workId,tabId:t1.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};
        await putMany([['tabs',t1],['works',S.works[t1.workId]]]);
      }
      S.tabs.forEach(t=>{if(!S.works[t.workId])S.works[t.workId]={id:t.workId,tabId:t.id,revision:0,savedRevision:0,lastChangeAt:null,savedAt:null};});
      sortedTabs().forEach((t,i)=>{t.order=i+1;});
      if(!S.tabs.find(t=>t.id===S.settings.activeTab))S.settings.activeTab=sortedTabs()[0].id;
      const dirty=S.tabs.filter(t=>S.works[t.workId]&&S.works[t.workId].revision>S.works[t.workId].savedRevision).length;
      if(dirty>0)toast('이전 임시 작업을 복구했습니다 — 미저장 탭 '+dirty+'개');
    }
    renderSettings();renderTeacher();qIdle();
  }catch(e){
    storageFail(e);
    toast('로컬 저장소를 열 수 없습니다. 시크릿 창이면 일반 창으로 열어주세요.');
  }
})();
})();