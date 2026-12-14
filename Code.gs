/**
 * 전자칠판 활동 관리 — Apps Script 서버
 * 버전: 4.3.5
 *
 * 4.3.5 수정: 저장 속도(여러 줄 한 번에 쓰기), 메뉴 작업(매트릭스 재생성·표시 방식)에 잠금 추가
 * 4.3.4 수정: 입력 검사 강화(날짜 비면 오늘로 보정, 제목 100자 제한·수식 문자 무력화, 학생 수 상한)
 * 4.3.3 수정
 *  - 이미 마감된 묶음에 대한 일반 [저장] 요청은 거부(SERIES_SEALED). 마감 재전송은 허용.
 *
 * [저장] 진행 중 기록 병합 / [마감] 묶음 확정
 * 기록 시트가 유일한 원본, 매트릭스·누적요약은 자동 보기.
 * 학생 이름은 어떤 시트에도 저장하지 않습니다.
 *
 * 4.3.2 수정
 *  - 토큰 검사 강화: 8자 미만·'토큰' 같은 제목 글자는 거부, 검사 중 오류도 JSON으로 응답
 *  - 월별 열 접기 복구: 존재하지 않는 함수(groupColumns/getColumnGroups) 대신
 *    Range.shiftColumnGroupDepth / Sheet.getColumnGroup 사용, 다시 만들 때 기존 그룹 먼저 해제
 *
 * 4.3.1 수정
 *  - 범례 밴드 병합이 고정 열 경계를 가로질러 예외가 나던 문제 해결
 *    (고정 영역 A:B / 비고정 영역 C:끝 으로 분리 병합)
 *  - 보기 시트 초기화 순서 정리: 고정 해제 → 병합 해제 → 그룹 제거 → 지우기
 *  - 고정/병합/그룹 실패는 표 생성을 중단시키지 않도록 방어 처리
 */

var SH = {
  REC:'기록', MTX:'매트릭스', AGG:'누적요약',
  LOG:'저장로그', SYS:'시스템로그',
  HIS:'이력', SUM:'요약', TOKEN:'토큰'
};

var HEAD = {
  REC:['record_id','series_key','tab_id','title','date_start','date_end','sealed_at',
       'student_id','student_number','completed','completed_at','last_saved_at','request_id'],
  LOG:['request_id','work_id','payload_hash','revision','result','saved_at','client_version','message'],
  SYS:['at','action','scope','detail','backup_sheet','deleted_rows','client_version']
};

var C = {
  head:'#123f2e', headInk:'#f3efe4', live:'#b97e12', liveInk:'#fff6e2',
  band:'#0d3325', bandInk:'#cfe6d8',
  okBg:'#d7f0e0', okInk:'#0f6b3a',
  noBg:'#fbdcdc', noInk:'#b3261e',
  naBg:'#f7f3ea', naInk:'#b3aa98',
  numBg:'#f2ede0', ink:'#26332c', mute:'#7a8578',
  midBg:'#fdeec2', midInk:'#8a5a08', line:'#d9d0b8'
};

var MARKS = {
  check : {done:'✓',   miss:'✕',     na:'－', size:17, label:'체크 ✓'},
  circle: {done:'●',   miss:'✕',     na:'－', size:16, label:'동그라미 ●'},
  text  : {done:'완료', miss:'미완료', na:'－', size:11, label:'글자 완료/미완료'}
};

/* ================= 기본 유틸 ================= */

function json(o){
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}
function book(){ return SpreadsheetApp.getActiveSpreadsheet(); }
function sheetOf(name){
  var b=book(), sh=b.getSheetByName(name);
  if(!sh) sh=b.insertSheet(name);
  return sh;
}
function arr(n,val){ var a=[]; for(var i=0;i<n;i++)a.push(val); return a; }
function pad2(n){ return (n<10?'0':'')+n; }
function ensureSize(sh,rows,cols){
  var mr=sh.getMaxRows(), mc=sh.getMaxColumns();
  if(rows>mr) sh.insertRowsAfter(mr, rows-mr);
  if(cols>mc) sh.insertColumnsAfter(mc, cols-mc);
}
function fmtStamp(ms){
  var n=Number(ms); if(!n)return '';
  var d=new Date(n);
  return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())+' '+pad2(d.getHours())+':'+pad2(d.getMinutes());
}

function dateStr(v){
  if(v==null||v==='')return '';
  if(v instanceof Date){
    if(isNaN(v.getTime()))return '';
    return v.getFullYear()+'-'+pad2(v.getMonth()+1)+'-'+pad2(v.getDate());
  }
  if(typeof v==='number'&&isFinite(v)){
    if(v>1e11){ var d=new Date(v);
      return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate()); }
    var d2=new Date(Math.round((v-25569)*86400000));
    if(isNaN(d2.getTime()))return '';
    return d2.getUTCFullYear()+'-'+pad2(d2.getUTCMonth()+1)+'-'+pad2(d2.getUTCDate());
  }
  var s=String(v).trim();
  var m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if(m)return m[1]+'-'+pad2(Number(m[2]))+'-'+pad2(Number(m[3]));
  var p=Date.parse(s);
  if(isFinite(p)){ var d3=new Date(p);
    return d3.getFullYear()+'-'+pad2(d3.getMonth()+1)+'-'+pad2(d3.getDate()); }
  return '';
}
function md(s){
  var d=dateStr(s);
  return d?d.slice(5,7)+'/'+d.slice(8,10):'';
}

function headerMap(sh,head){
  var width=Math.max(sh.getLastColumn(), head.length, 1);
  ensureSize(sh,1,width);
  var row=sh.getRange(1,1,1,width).getValues()[0].map(function(v){return String(v==null?'':v).trim();});
  var changed=false;
  head.forEach(function(h){ if(row.indexOf(h)<0){ row.push(h); changed=true; } });
  if(changed || sh.getLastRow()===0){
    ensureSize(sh,1,row.length);
    sh.getRange(1,1,1,row.length).setValues([row]);
  }
  var map={};
  row.forEach(function(h,i){ if(h && map[h]===undefined) map[h]=i; });
  return map;
}

function readRows(sh,map){
  var n=sh.getLastRow();
  if(n<2)return [];
  var width=Math.max(sh.getLastColumn(),1);
  var vals=sh.getRange(2,1,n-1,width).getValues();
  return vals.map(function(r,i){
    var o={_row:i+2};
    Object.keys(map).forEach(function(k){ o[k]=r[map[k]]; });
    return o;
  });
}
function appendRows(sh,map,objs){
  if(!objs.length)return;
  var width=Math.max(sh.getLastColumn(),1);
  var rows=objs.map(function(obj){
    var row=arr(width,'');
    Object.keys(obj).forEach(function(k){ if(map[k]!==undefined) row[map[k]]=obj[k]; });
    return row;
  });
  ensureSize(sh, sh.getLastRow()+rows.length, width);
  sh.getRange(sh.getLastRow()+1,1,rows.length,width).setValues(rows);
}
function appendRow(sh,map,obj){ appendRows(sh,map,[obj]); }
function writeRow(sh,map,obj){
  var width=Math.max(sh.getLastColumn(),1);
  var row=arr(width,'');
  Object.keys(obj).forEach(function(k){ if(map[k]!==undefined && k!=='_row') row[map[k]]=obj[k]; });
  sh.getRange(obj._row,1,1,width).setValues([row]);
}
/* 여러 줄을 한꺼번에 기록 (이어진 줄은 한 번에 씀) — 저장 속도 개선 */
function writeRows(sh,map,objs){
  if(!objs.length)return;
  var width=Math.max(sh.getLastColumn(),1);
  var list=objs.slice().sort(function(a,b){return a._row-b._row;});
  var i=0;
  while(i<list.length){
    var j=i;
    while(j+1<list.length&&list[j+1]._row===list[j]._row+1)j++;
    var block=[];
    for(var k=i;k<=j;k++){
      var row=arr(width,'');
      var o=list[k];
      Object.keys(o).forEach(function(key){ if(map[key]!==undefined&&key!=='_row')row[map[key]]=o[key]; });
      block.push(row);
    }
    sh.getRange(list[i]._row,1,block.length,width).setValues(block);
    i=j+1;
  }
}
function clearData(sh){
  var n=sh.getLastRow();
  if(n>1) sh.deleteRows(2,n-1);
}

function lockDateColumns(sh,map){
  var rows=Math.max(sh.getLastRow(),1);
  ['date_start','date_end','date'].forEach(function(k){
    var ci=map[k]; if(ci===undefined)return;
    try{ sh.getRange(1,ci+1,rows,1).setNumberFormat('@'); }catch(e){}
  });
}
function migrateDates(){
  var sh=sheetOf(SH.REC), map=headerMap(sh,HEAD.REC);
  var n=sh.getLastRow();
  if(n<2){ lockDateColumns(sh,map); return false; }
  var width=Math.max(sh.getLastColumn(),1);
  var vals=sh.getRange(2,1,n-1,width).getValues();
  lockDateColumns(sh,map);
  var changed=false;
  ['date_start','date_end','date'].forEach(function(k){
    var ci=map[k]; if(ci===undefined)return;
    var dirty=false;
    var col=vals.map(function(r){
      var raw=r[ci];
      var want=dateStr(raw);
      if(want && (typeof raw!=='string' || String(raw).trim()!==want)){ dirty=true; return [want]; }
      return [raw==null?'':raw];
    });
    if(dirty){ sh.getRange(2,ci+1,n-1,1).setValues(col); changed=true; }
  });
  return changed;
}

function truthy(v){
  if(v===true)return true;
  if(v===false||v==null||v==='')return false;
  if(typeof v==='number')return v!==0;
  var s=String(v).trim().toLowerCase();
  return s==='true'||s==='y'||s==='yes'||s==='1'||s==='o'||s==='완료';
}
function cellStr(v){
  if(v==null)return '';
  if(typeof v==='number'&&isFinite(v))return (v===Math.floor(v))?v.toFixed(0):String(v);
  if(v instanceof Date)return '';
  return String(v).trim();
}
function stampName(d){
  return d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate())+'_'+pad2(d.getHours())+pad2(d.getMinutes());
}

function dataSheetNames(){
  return [SH.REC,SH.MTX,SH.AGG,SH.LOG,SH.SYS,SH.HIS,SH.SUM,'records','matrix'];
}

var TOKEN_MIN_LEN=8;
var TOKEN_LABEL_WORDS=['token','토큰','접근토큰','접근 토큰','access_token','apikey','api_key'];

function tokenOk(t){
  var want=cellStr(t);
  if(!want||want.length<TOKEN_MIN_LEN)return false;                 /* 너무 짧은 값 거부 */
  if(TOKEN_LABEL_WORDS.indexOf(want.toLowerCase())>=0)return false; /* '토큰' 같은 제목 글자 거부 */
  var b=book(), skip=dataSheetNames();
  var labels=['token','토큰','접근토큰','접근 토큰','access_token','apikey','api_key'];
  var sheets=b.getSheets();
  for(var i=0;i<sheets.length;i++){
    var sh=sheets[i], name=sh.getName();
    if(skip.indexOf(name)>=0||skip.indexOf(name.toLowerCase())>=0)continue;
    var rows=Math.min(sh.getLastRow(),60), cols=Math.min(sh.getLastColumn(),12);
    if(rows<1||cols<1)continue;
    var vals=sh.getRange(1,1,rows,cols).getValues();
    for(var r=0;r<rows;r++){
      for(var c=0;c<cols;c++){
        var key=cellStr(vals[r][c]).toLowerCase();
        if(labels.indexOf(key)>=0){
          if(c+1<cols&&cellStr(vals[r][c+1])===want)return true;
          if(c+2<cols&&cellStr(vals[r][c+2])===want)return true;
          if(r+1<rows&&cellStr(vals[r+1][c])===want)return true;
        }
        if(name===SH.TOKEN||name.toLowerCase()==='token'){
          if(cellStr(vals[r][c])===want)return true;
        }
      }
    }
  }
  return false;
}

function settingCell(labels){
  var b=book(), skip=dataSheetNames(), sheets=b.getSheets();
  for(var i=0;i<sheets.length;i++){
    var sh=sheets[i];
    if(skip.indexOf(sh.getName())>=0)continue;
    var rows=Math.min(sh.getLastRow(),60), cols=Math.min(sh.getLastColumn(),12);
    if(rows<1||cols<1)continue;
    var vals=sh.getRange(1,1,rows,cols).getValues();
    for(var r=0;r<rows;r++){
      for(var c=0;c<cols;c++){
        var key=cellStr(vals[r][c]).toLowerCase().replace(/\s/g,'');
        if(labels.indexOf(key)<0)continue;
        if(c+1<cols){ var v=cellStr(vals[r][c+1]); if(v)return v; }
        if(r+1<rows){ var v2=cellStr(vals[r+1][c]); if(v2)return v2; }
      }
    }
  }
  return '';
}

function getMarkStyle(){
  var key='';
  try{ key=String(PropertiesService.getScriptProperties().getProperty('markStyle')||''); }catch(e){}
  if(!key) key=settingCell(['표시방식','표시','markstyle','mark_style']);
  key=String(key||'').trim().toLowerCase().replace(/\s/g,'');
  if(key==='동그라미'||key==='circle'||key==='o'||key==='●')return 'circle';
  if(key==='문자'||key==='글자'||key==='text'||key==='완료')return 'text';
  return 'check';
}
function setMarkStyle(k){
  try{ PropertiesService.getScriptProperties().setProperty('markStyle',k); }catch(e){}
}

function normRecords(req){
  var raw=req.records!=null?req.records
    :req.rows!=null?req.rows
    :req.items!=null?req.items
    :req.students!=null?req.students
    :req.marks!=null?req.marks:null;
  if(raw==null){
    var s=req.records_json||req.rows_json||req.payload_json;
    if(typeof s==='string'){ try{raw=JSON.parse(s);}catch(e){raw=null;} }
  }
  if(typeof raw==='string'){ try{raw=JSON.parse(raw);}catch(e){raw=null;} }
  if(!Array.isArray(raw))return [];
  return raw.map(function(r){
    if(!r||typeof r!=='object')return null;
    var sid=r.student_id!=null?r.student_id:(r.studentId!=null?r.studentId:r.id);
    var num=r.student_number!=null?r.student_number
      :(r.studentNumber!=null?r.studentNumber:(r.number!=null?r.number:r.no));
    return {
      student_id:String(sid==null?'':sid),
      student_number:Number(num)||0,
      completed:truthy(r.completed!=null?r.completed:r.done),
      completed_at:r.completed_at||r.completedAt||r.changed_at||''
    };
  }).filter(function(r){ return r&&(r.student_id||r.student_number); });
}

/* ================= 기간 계산 ================= */

function periodOf(v){
  var s=dateStr(v);
  var m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m)return {month:'',quarter:'',semester:'',
    monthLabel:'날짜 없음',quarterLabel:'날짜 없음',semesterLabel:'날짜 없음'};
  var y=Number(m[1]), mo=Number(m[2]);
  var q=Math.floor((mo-1)/3)+1;
  var sy=(mo>=3)?y:y-1;
  var term=(mo>=3&&mo<=8)?1:2;
  return {
    month:y+'-'+pad2(mo), quarter:y+'-Q'+q, semester:sy+'-T'+term,
    monthLabel:y+'-'+pad2(mo), quarterLabel:y+' '+q+'분기', semesterLabel:sy+' '+term+'학기'
  };
}

/* ================= 라우터 ================= */

function doPost(e){
  var body={};
  try{ body=JSON.parse(e.postData.contents); }
  catch(err){ return json({success:false,error:'BAD_JSON',message:'요청 본문을 해석할 수 없습니다.'}); }

  var inner=(body.data&&typeof body.data==='object')?body.data:{};
  var req={};
  Object.keys(inner).forEach(function(k){req[k]=inner[k];});
  Object.keys(body).forEach(function(k){req[k]=body[k];});

  var action=String(req.action||'').toLowerCase();

  var tokenPass=false;
  try{ tokenPass=tokenOk(req.token); }
  catch(err){
    return json({success:false,error:'SERVER_ERROR',
      message:'토큰을 확인하는 중 오류가 났습니다: '+(err&&err.message?err.message:err)});
  }
  if(!tokenPass){
    return json({success:false,error:'INVALID_TOKEN',
      message:'토큰이 일치하지 않습니다. [토큰] 시트의 값을 확인하세요. (토큰은 8자 이상이어야 합니다)'});
  }

  try{
    if(action==='ping')    return actPing();
    if(action==='save')    return actSave(req);
    if(action==='matrix')  return actMatrix(req);
    if(action==='rebuild'){ rebuildViews(); return json({success:true,message:'매트릭스·누적요약을 다시 만들었습니다.'}); }
    if(action==='reset')   return actReset(req);
    if(action==='restore') return actRestore(req);
    if(action==='verify')  return actVerify(req);
    if(action==='list')    return actList(req);
    if(action==='load')    return actLoad(req);
    if(action==='stats')   return actStats(req);
    return json({success:false,error:'UNKNOWN_ACTION',message:'지원하지 않는 action: '+action});
  }catch(err){
    return json({success:false,error:'SERVER_ERROR',message:'서버 오류: '+(err&&err.message?err.message:err)});
  }
}

function actPing(){
  headerMap(sheetOf(SH.REC),HEAD.REC);
  headerMap(sheetOf(SH.LOG),HEAD.LOG);
  headerMap(sheetOf(SH.SYS),HEAD.SYS);
  return json({success:true,serverTime:Date.now(),message:'서버 연결 성공'});
}

/* ================= 저장 / 마감 (병합) ================= */

function actSave(req){
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)){
    return json({success:false,error:'LOCK_FAILED',message:'서버가 다른 요청을 처리 중입니다. 잠시 후 다시 시도하세요.'});
  }
  try{
    var requestId=String(req.request_id||'').trim();
    var seriesKey=String(req.series_key||req.work_id||req.activity_id||'').trim();
    if(!requestId||!seriesKey){
      return json({success:false,error:'VALIDATION',message:'request_id와 series_key(work_id)가 필요합니다.'});
    }
    var tabId=String(req.tab_id||req.activity_id||seriesKey).trim();
    if(requestId.length>100||seriesKey.length>100){
      return json({success:false,error:'VALIDATION',message:'request_id 또는 series_key가 너무 깁니다.'});
    }
    var title=String(req.activity_title||req.title||'(제목 없음)').replace(/[\r\n\t]+/g,' ').trim();
    if(title.length>100)title=title.slice(0,100);
    if(!title)title='(제목 없음)';
    /* 시트 수식으로 해석되지 않도록 = + - @ 로 시작하면 앞에 ' 를 붙임 */
    if(/^[=+\-@]/.test(title))title="'"+title;
    var date=dateStr(req.date);
    if(!date){ /* 옛 기록에 날짜가 없을 수 있어 거부하지 않고 오늘 날짜(스크립트 시간대)로 채움 */
      date=Utilities.formatDate(new Date(),Session.getScriptTimeZone(),'yyyy-MM-dd');
    }
    var isFinal=truthy(req.final||req.seal||req.is_final||false);

    var logSh=sheetOf(SH.LOG),logMap=headerMap(logSh,HEAD.LOG);
    var logs=readRows(logSh,logMap);
    for(var i=0;i<logs.length;i++){
      if(String(logs[i].request_id)===requestId){
        return json({success:true,alreadyWritten:true,message:'같은 요청이 이미 저장되어 있습니다.'});
      }
    }

    var records=normRecords(req);
    if(records.length>500){
      return json({success:false,error:'VALIDATION',message:'학생 기록이 너무 많습니다. (최대 500명)'});
    }
    if(!records.length){
      return json({success:false,error:'NO_RECORDS',message:'저장할 학생 기록이 없습니다.'});
    }

    var stamp=Date.now();
    var recSh=sheetOf(SH.REC),recMap=headerMap(recSh,HEAD.REC);
    lockDateColumns(recSh,recMap);
    var rows=readRows(recSh,recMap);

    var byKey={},seriesStart='',seriesSealed=false;
    for(var j=0;j<rows.length;j++){
      var rr=rows[j];
      var sk=String(rr.series_key||rr.work_id||rr.activity_id||'');
      if(sk===seriesKey){
        if(rr.sealed_at)seriesSealed=true;
        byKey[String(rr.student_id||('num:'+rr.student_number))]=rr;
        var ds=dateStr(rr.date_start)||dateStr(rr.date);
        if(ds&&(!seriesStart||ds<seriesStart))seriesStart=ds;
      }
    }
    if(!seriesStart)seriesStart=date;

    /* 이미 마감된 묶음에는 일반 [저장]을 받지 않습니다 (늦게 도착한 옛 요청이 마감 내용을 덮어쓰는 것 방지).
       마감(final) 재전송은 허용 — [미전송 올리기]가 이 경로를 씁니다. */
    if(seriesSealed&&!isFinal){
      return json({success:false,error:'SERIES_SEALED',
        message:'이미 마감된 기록입니다. 이 저장 요청은 무시했습니다. (마감 기록은 바뀌지 않았습니다)'});
    }

    var done=0,toAppend=[],toUpdate=[],payloadKeys={};
    records.forEach(function(rec,k){
      if(rec.completed)done++;
      var key=String(rec.student_id||('num:'+rec.student_number));
      payloadKeys[key]=1;
      var existing=byKey[key];
      if(existing){
        existing.completed=rec.completed?'TRUE':'FALSE';
        existing.completed_at=rec.completed_at||'';
        existing.date_start=seriesStart;
        existing.date_end=date;
        existing.last_saved_at=stamp;
        existing.request_id=requestId;
        existing.title=title;
        existing.tab_id=tabId;
        existing.series_key=seriesKey;
        existing.sealed_at=isFinal?stamp:(existing.sealed_at||'');
        existing.activity_title=title;
        existing.activity_id=tabId;
        existing.work_id=seriesKey;
        if(recMap['date']!==undefined)existing.date=date;
        toUpdate.push(existing);
      }else{
        toAppend.push({
          record_id:'r'+stamp+'_'+k,
          series_key:seriesKey, tab_id:tabId, title:title,
          date_start:seriesStart, date_end:date,
          sealed_at:isFinal?stamp:'',
          student_id:rec.student_id, student_number:rec.student_number,
          completed:rec.completed?'TRUE':'FALSE',
          completed_at:rec.completed_at||'',
          last_saved_at:stamp, request_id:requestId,
          work_id:seriesKey, activity_id:tabId, activity_title:title, date:date
        });
      }
    });
    if(toUpdate.length)writeRows(recSh,recMap,toUpdate);
    if(toAppend.length)appendRows(recSh,recMap,toAppend);

    if(isFinal){
      var sealRows=[];
      Object.keys(byKey).forEach(function(k){
        if(payloadKeys[k])return;
        var row=byKey[k];
        if(!row.sealed_at){ row.sealed_at=stamp; sealRows.push(row); }
      });
      writeRows(recSh,recMap,sealRows);
    }

    appendRow(logSh,logMap,{
      request_id:requestId, work_id:seriesKey, payload_hash:'', revision:'',
      result:isFinal?'SEAL':'SAVE', saved_at:stamp, client_version:String(req.client_version||''),
      message:(isFinal?'마감':'저장')+' · 학생 '+records.length+'명 · 완료 '+done+'명'
    });

    var viewErr=null;
    try{ rebuildViews(); }catch(ve){ viewErr=String(ve&&ve.message?ve.message:ve); }

    return json({success:true,series_key:seriesKey,tab_id:tabId,sealed:isFinal,
      done_count:done,total_count:records.length,saved_at:stamp,view_error:viewErr,
      message:(isFinal?'마감 완료':'저장 완료')+' — 학생 '+records.length+'명 (완료 '+done+'명)'});

  } finally { lock.releaseLock(); }
}

/* ================= 모델 구축 ================= */

function buildModel(){
  var recSh=sheetOf(SH.REC),recMap=headerMap(recSh,HEAD.REC);
  var rows=readRows(recSh,recMap);

  var seriesMap={},stuMap={},latestSaved=-1,latestSeries='';

  rows.forEach(function(r){
    var sk=String(r.series_key||r.work_id||r.activity_id||'');
    if(!sk)return;
    var tabId=String(r.tab_id||r.activity_id||sk);
    var title=String(r.title||r.activity_title||'(제목 없음)');
    var ds=dateStr(r.date_start)||dateStr(r.date);
    var de=dateStr(r.date_end)||dateStr(r.date)||ds;
    var sealedAt=Number(r.sealed_at)||0;
    var saved=Number(r.last_saved_at||r.saved_at)||0;

    if(!seriesMap[sk]){
      seriesMap[sk]={key:sk,tab_id:tabId,title:title,date_start:ds,date_end:de,
        sealedAt:sealedAt,firstSaved:saved,lastSaved:saved,
        month:'',quarter:'',semester:'',monthLabel:'',quarterLabel:'',semesterLabel:'',
        done:0,target:0};
    }
    var c=seriesMap[sk];
    c.title=title;
    c.tab_id=tabId;
    if(sealedAt>c.sealedAt)c.sealedAt=sealedAt;
    if(saved&&(!c.firstSaved||saved<c.firstSaved))c.firstSaved=saved;
    if(saved>c.lastSaved)c.lastSaved=saved;
    if(ds&&(!c.date_start||ds<c.date_start))c.date_start=ds;
    if(de&&(!c.date_end||de>c.date_end))c.date_end=de;

    var sid=String(r.student_id||''),num=Number(r.student_number)||0;
    var stkey=sid||('num:'+num);
    if(!stuMap[stkey])stuMap[stkey]={key:stkey,student_id:sid,number:num,cells:{},note:''};
    var s=stuMap[stkey];
    if(num&&!s.number)s.number=num;
    s.cells[sk]=truthy(r.completed)?1:0;
    if(saved>latestSaved){latestSaved=saved;latestSeries=sk;}
  });

  var colList=Object.keys(seriesMap).map(function(k){return seriesMap[k];});

  colList.forEach(function(c){
    var p=periodOf(c.date_start);
    c.month=p.month;c.quarter=p.quarter;c.semester=p.semester;
    c.monthLabel=p.monthLabel;c.quarterLabel=p.quarterLabel;c.semesterLabel=p.semesterLabel;
    var range='';
    if(c.date_start&&c.date_end&&c.date_start!==c.date_end)range=md(c.date_start)+'~'+md(c.date_end);
    else if(c.date_start)range=md(c.date_start);
    c.base=c.title+(range?' ('+range+')':'');
    c.sealed=!!c.sealedAt;
    c.activity_id=c.tab_id;
    c.date=c.date_start;
    c.cycle=1;c.cycleTotal=1;
    c.label=c.base;
  });

  var groups={};
  colList.forEach(function(c){ (groups[c.base]=groups[c.base]||[]).push(c); });
  Object.keys(groups).forEach(function(k){
    var g=groups[k];
    if(g.length<2)return;
    g.sort(function(a,b){
      var sa=a.sealedAt||Number.MAX_SAFE_INTEGER, sb=b.sealedAt||Number.MAX_SAFE_INTEGER;
      if(sa!==sb)return sa-sb;
      return a.key<b.key?-1:1;
    });
    g.forEach(function(c,i){
      c.cycle=i+1;c.cycleTotal=g.length;
      c.label=c.base+' '+c.cycle+'회차';
    });
  });

  colList.sort(function(a,b){
    if(a.date_start!==b.date_start)return a.date_start<b.date_start?-1:1;
    if(a.base!==b.base)return a.base<b.base?-1:1;
    return (a.cycle||1)-(b.cycle||1);
  });

  var stuList=Object.keys(stuMap).map(function(k){return stuMap[k];})
    .sort(function(a,b){return (a.number-b.number)||a.student_id.localeCompare(b.student_id);});

  stuList.forEach(function(s){
    s.done=0;s.target=0;
    colList.forEach(function(c){var v=s.cells[c.key];if(v===undefined)return;s.target++;if(v===1)s.done++;});
    s.rate=s.target?s.done/s.target:0;
    if(latestSeries&&s.cells[latestSeries]===undefined)s.note='최근 미참여';
  });

  colList.forEach(function(c){
    c.done=0;c.target=0;
    stuList.forEach(function(s){var v=s.cells[c.key];if(v===undefined)return;c.target++;if(v===1)c.done++;});
  });

  var periods={months:[],quarters:[],semesters:[]};
  var seen={m:{},q:{},s:{}};
  colList.forEach(function(c){
    if(!seen.m[c.month]){seen.m[c.month]=1;periods.months.push({id:c.month,label:c.monthLabel});}
    if(!seen.q[c.quarter]){seen.q[c.quarter]=1;periods.quarters.push({id:c.quarter,label:c.quarterLabel});}
    if(!seen.s[c.semester]){seen.s[c.semester]=1;periods.semesters.push({id:c.semester,label:c.semesterLabel});}
  });
  periods.months.sort(function(a,b){return a.id<b.id?-1:1;});
  periods.quarters.sort(function(a,b){return a.id<b.id?-1:1;});
  periods.semesters.sort(function(a,b){return a.id<b.id?-1:1;});

  return {cols:colList,students:stuList,periods:periods,
    recordCount:rows.length,latestKey:latestSeries,lastSaved:latestSaved>0?latestSaved:0};
}

function actMatrix(req){
  var m=buildModel();
  return json({
    success:true,
    columns:m.cols.map(function(c){
      return {key:c.key,label:c.label,base:c.base,title:c.title,date:c.date_start,
        activity_id:c.tab_id,tab_id:c.tab_id,sealed:c.sealed,sealed_at:c.sealedAt,
        cycle:c.cycle,cycle_total:c.cycleTotal,
        date_start:c.date_start,date_end:c.date_end,
        month:c.month,quarter:c.quarter,semester:c.semester,
        monthLabel:c.monthLabel,quarterLabel:c.quarterLabel,semesterLabel:c.semesterLabel,
        done:c.done,target:c.target};
    }),
    rows:m.students.map(function(s){
      return {student_id:s.student_id,student_number:s.number,note:s.note,
        done:s.done,target:s.target,rate:s.rate,
        cells:m.cols.map(function(c){return s.cells[c.key]===undefined?-1:s.cells[c.key];})};
    }),
    periods:m.periods, record_count:m.recordCount, mark_style:getMarkStyle()
  });
}

/* ================= 호환용 조회 ================= */

function actVerify(req){
  var requestId=String(req.request_id||'');
  var logSh=sheetOf(SH.LOG),logMap=headerMap(logSh,HEAD.LOG);
  var logs=readRows(logSh,logMap);
  for(var i=logs.length-1;i>=0;i--){
    if(String(logs[i].request_id)===requestId){
      return json({success:true,found:true,request_id_match:true,hash_match:true,
        work_id:String(logs[i].work_id),saved_at:logs[i].saved_at});
    }
  }
  return json({success:true,found:false,request_id_match:false,hash_match:false});
}
function actList(req){
  var m=buildModel();
  var out=m.cols.map(function(c){
    return {work_id:c.key,date:c.date_start,activity_id:c.tab_id,activity_title:c.label,
      done_count:c.done,total_count:c.target,revision:0,saved_at:c.lastSaved||null,sealed:c.sealed};
  });
  return json({success:true,records:out,total:out.length});
}
function actLoad(req){
  var workId=String(req.work_id||'');
  var recSh=sheetOf(SH.REC),recMap=headerMap(recSh,HEAD.REC);
  var rows=readRows(recSh,recMap).filter(function(r){
    var sk=String(r.series_key||r.work_id||r.activity_id||'');return sk===workId;});
  if(!rows.length)return json({success:false,error:'NOT_FOUND',message:'해당 기록이 없습니다.'});
  var f=rows[0];
  return json({success:true,work:{
    work_id:workId,date:dateStr(f.date_start)||dateStr(f.date),
    activity_id:String(f.tab_id||f.activity_id||''),activity_title:String(f.title||f.activity_title||''),
    records:rows.map(function(r){
      return {student_id:String(r.student_id||''),student_number:Number(r.student_number)||0,
        completed:truthy(r.completed),completed_at:r.completed_at||null};})}});
}
function actStats(req){
  var recSh=sheetOf(SH.REC),recMap=headerMap(recSh,HEAD.REC);
  var rows=readRows(recSh,recMap);
  var from=dateStr(req.from),to=dateStr(req.to);
  var actId=req.activity_id?String(req.activity_id):'';
  var byStu={},byAct={},workSet={};
  rows.forEach(function(r){
    var d=dateStr(r.date_start)||dateStr(r.date);
    if(from&&d&&d<from)return;
    if(to&&d&&d>to)return;
    var aid=String(r.tab_id||r.activity_id||'');
    if(actId&&aid!==actId)return;
    var sid=String(r.student_id||''),num=Number(r.student_number)||0;
    var key=sid||('num:'+num);
    var ok=truthy(r.completed);
    var at=String(r.title||r.activity_title||'(제목 없음)');
    var wid=String(r.series_key||r.work_id||r.activity_id||'');
    workSet[wid]=1;
    if(!byStu[key])byStu[key]={student_id:sid,student_number:num,total:0,done:0,works:{},last_date:'',acts:{}};
    var s=byStu[key];
    s.total++;if(ok)s.done++;
    s.works[wid]=1;
    if(d>s.last_date)s.last_date=d;
    if(num&&!s.student_number)s.student_number=num;
    if(!s.acts[aid])s.acts[aid]={activity_id:aid,activity_title:at,total:0,done:0,last_date:''};
    s.acts[aid].total++;if(ok)s.acts[aid].done++;
    if(d>s.acts[aid].last_date)s.acts[aid].last_date=d;
    if(!byAct[aid])byAct[aid]={activity_id:aid,activity_title:at,total:0,done:0,works:{}};
    byAct[aid].total++;if(ok)byAct[aid].done++;
    byAct[aid].works[wid]=1;
  });
  return json({
    success:true,
    students:Object.keys(byStu).map(function(k){
      var s=byStu[k];
      return {student_id:s.student_id,student_number:s.student_number,total:s.total,done:s.done,
        work_count:Object.keys(s.works).length,last_date:s.last_date,
        activities:Object.keys(s.acts).map(function(a){return s.acts[a];})
          .sort(function(x,y){return x.activity_title.localeCompare(y.activity_title);})};
    }).sort(function(a,b){return a.student_number-b.student_number;}),
    activities:Object.keys(byAct).map(function(k){
      var a=byAct[k];
      return {activity_id:a.activity_id,activity_title:a.activity_title,
        total:a.total,done:a.done,work_count:Object.keys(a.works).length};
    }).sort(function(x,y){return y.done-x.done;}),
    work_count:Object.keys(workSet).length,record_count:rows.length
  });
}

/* ================= 복원 ================= */

function actRestore(req){
  var recSh=sheetOf(SH.REC),recMap=headerMap(recSh,HEAD.REC);
  var rows=readRows(recSh,recMap);
  var openByTab={},seriesOrder={},orderIdx=0,stuSet={},marks=[];
  rows.forEach(function(r){
    if(r.sealed_at)return;
    var sk=String(r.series_key||r.work_id||r.activity_id||'');
    if(!sk)return;
    var tabId=String(r.tab_id||r.activity_id||sk);
    if(!openByTab[tabId]){
      openByTab[tabId]={tab_id:tabId,series_key:sk,
        title:String(r.title||r.activity_title||'(제목 없음)'),
        date:dateStr(r.date_start)||dateStr(r.date)};
      seriesOrder[tabId]=++orderIdx;
    }
    var sid=String(r.student_id||''),num=Number(r.student_number)||0;
    var id=sid||('num:'+num);
    stuSet[id]={id:id,number:num};
    marks.push({workId:sk,studentId:id,completed:truthy(r.completed),completedAt:r.completed_at||null});
  });
  var tabs=Object.keys(openByTab)
    .sort(function(a,b){return seriesOrder[a]-seriesOrder[b];})
    .map(function(tabId,i){
      var o=openByTab[tabId];
      return {id:o.tab_id,title:o.title,date:o.date,workId:o.series_key,order:i+1};
    });
  var students=Object.keys(stuSet).map(function(id){
    var s=stuSet[id];return {id:s.id,number:s.number,name:'',active:true};
  }).sort(function(a,b){return a.number-b.number;});
  return json({success:true,tabs:tabs,students:students,marks:marks,
    note:'이름은 비어 있습니다. 명단에서 채워 넣으세요. 마감된 기록은 복원되지 않고 누적 기록 보기에만 남습니다.',
    message:'탭 '+tabs.length+'개 · 학생 '+students.length+'명 복원 준비 완료'});
}

/* ================= 보기 시트 ================= */

function ratioBg(v){
  if(v>=0.9)return [C.okBg,C.okInk];
  if(v>=0.6)return [C.midBg,C.midInk];
  return [C.noBg,C.noInk];
}
function blankRow(n){
  return {v:arr(n,''),b:arr(n,'#ffffff'),i:arr(n,C.ink),
          w:arr(n,'normal'),a:arr(n,'center'),s:arr(n,11)};
}

/* ★ 보기 시트 안전 초기화 — 고정 해제 → 병합 해제 → 그룹 제거 → 지우기 */
function resetViewSheet(sh){
  try{ sh.setFrozenRows(0); }catch(e){}
  try{ sh.setFrozenColumns(0); }catch(e){}
  try{
    sh.getRange(1,1,Math.max(sh.getMaxRows(),1),Math.max(sh.getMaxColumns(),1)).breakApart();
  }catch(e){}
  /* 접힌 열 펼치기 → 기존 열 그룹 모두 해제 (그룹 깊이를 한 단계씩 낮춤, 0 아래로는 변화 없음) */
  try{ sh.expandAllColumnGroups(); }catch(e){}
  try{
    var mc=sh.getMaxColumns();
    if(mc>1){
      var allCols=sh.getRange(1,2,1,mc-1);
      for(var gi=0;gi<8;gi++){ allCols.shiftColumnGroupDepth(-1); }
    }
  }catch(e){}
  try{ sh.showColumns(1,Math.max(sh.getMaxColumns(),1)); }catch(e){}
  try{ sh.clearContents(); }catch(e){}
  try{ sh.clearFormats(); }catch(e){}
}

/* ★ 범례 밴드 병합 — 고정 영역과 비고정 영역을 절대 가로지르지 않는다 */
function mergeBand(sh,nCol,frozenCols){
  try{
    if(frozenCols>1) sh.getRange(1,1,1,frozenCols).merge();
  }catch(e){}
  try{
    var w=nCol-frozenCols;
    if(w>1) sh.getRange(1,frozenCols+1,1,w).merge();
  }catch(e){}
}
function freezeView(sh,rows,cols){
  try{ sh.setFrozenRows(rows); }catch(e){}
  try{ sh.setFrozenColumns(cols); }catch(e){}
}

function emptyView(sh,msg){
  resetViewSheet(sh);
  ensureSize(sh,1,6);
  sh.getRange(1,1).setValue(msg)
    .setFontWeight('bold').setFontSize(12).setFontColor(C.mute).setWrap(true);
  try{ sh.getRange(1,1,1,6).merge(); }catch(e){}
  sh.setRowHeight(1,60);
  sh.setColumnWidth(1,120);
}

function rebuildViews(){
  try{ migrateDates(); }catch(e){}
  var m=buildModel();
  writeMatrix(m);
  writeSummary(m);
}

function writeMatrix(m){
  var sh=sheetOf(SH.MTX);
  resetViewSheet(sh);

  if(!m.cols.length||!m.students.length){
    emptyView(sh,'아직 확정 저장된 기록이 없습니다. 교사용 화면에서 [저장]을 누르면 이 시트가 자동으로 채워집니다.');
    return;
  }

  var mk=MARKS[getMarkStyle()]||MARKS.check;
  var nAct=m.cols.length;
  var nCol=2+nAct+2;
  var liveCount=m.cols.filter(function(c){return !c.sealed;}).length;

  var V=[],B=[],I=[],W=[],A=[],S=[];
  function add(r){V.push(r.v);B.push(r.b);I.push(r.i);W.push(r.w);A.push(r.a);S.push(r.s);}

  /* 1행 범례 — A:B(고정) / C:끝(비고정) 으로 나눠 담는다 */
  var band=blankRow(nCol);
  band.v[0]='누적 매트릭스';
  band.v[2]=mk.done+' 완료    '+mk.miss+' 미완료    '+mk.na+' 대상 아님'+
    '    ·    활동 '+nAct+'개 · 학생 '+m.students.length+'명 · 진행 중 '+liveCount+'개'+
    (m.lastSaved?'    ·    마지막 저장 '+fmtStamp(m.lastSaved):'');
  for(var b0=0;b0<nCol;b0++){
    band.b[b0]=C.band;band.i[b0]=C.bandInk;band.w[b0]='bold';band.a[b0]='left';band.s[b0]=11.5;
  }
  add(band);

  /* 2행 헤더 */
  var hr=blankRow(nCol);
  hr.v[0]='번호';hr.v[1]='비고';
  m.cols.forEach(function(c,k){hr.v[2+k]=c.label;});
  hr.v[nCol-2]='완료/대상';hr.v[nCol-1]='완료율';
  for(var c0=0;c0<nCol;c0++){
    hr.b[c0]=C.head;hr.i[c0]=C.headInk;hr.w[c0]='bold';hr.s[c0]=11;
  }
  m.cols.forEach(function(c,k){
    if(!c.sealed){ hr.b[2+k]=C.live; hr.i[2+k]=C.liveInk; }
  });
  add(hr);

  /* 학생 행 */
  m.students.forEach(function(s){
    var r=blankRow(nCol);
    r.v[0]=s.number;r.b[0]=C.numBg;r.w[0]='bold';r.s[0]=12;
    r.v[1]=s.note;r.i[1]=C.mute;r.a[1]='left';r.s[1]=10.5;
    m.cols.forEach(function(cc,k){
      var v=s.cells[cc.key],col=2+k;
      if(v===undefined){
        r.v[col]=mk.na;r.b[col]=C.naBg;r.i[col]=C.naInk;r.s[col]=12;
      }else if(v===1){
        r.v[col]=mk.done;r.b[col]=C.okBg;r.i[col]=C.okInk;r.w[col]='bold';r.s[col]=mk.size;
      }else{
        r.v[col]=mk.miss;r.b[col]=C.noBg;r.i[col]=C.noInk;r.w[col]='bold';r.s[col]=mk.size;
      }
    });
    r.v[nCol-2]=s.done+'/'+s.target;r.i[nCol-2]=C.mute;r.w[nCol-2]='bold';r.s[nCol-2]=11.5;
    var rr=ratioBg(s.target?s.rate:0);
    r.v[nCol-1]=s.target?s.rate:'';
    r.b[nCol-1]=s.target?rr[0]:C.naBg;
    r.i[nCol-1]=s.target?rr[1]:C.naInk;
    r.w[nCol-1]='bold';r.s[nCol-1]=12;
    add(r);
  });

  /* 합계 행 */
  var totDone=0,totTarget=0;
  var tr=blankRow(nCol);
  tr.v[1]='합계';
  m.cols.forEach(function(cc,k){
    tr.v[2+k]=cc.done+'/'+cc.target;
    totDone+=cc.done;totTarget+=cc.target;
  });
  tr.v[nCol-2]=totDone+'/'+totTarget;
  tr.v[nCol-1]=totTarget?totDone/totTarget:'';
  for(var q=0;q<nCol;q++){tr.b[q]=C.numBg;tr.w[q]='bold';tr.i[q]=C.mute;tr.s[q]=11.5;}
  if(totTarget){var rr2=ratioBg(totDone/totTarget);tr.b[nCol-1]=rr2[0];tr.i[nCol-1]=rr2[1];}
  else{tr.b[nCol-1]=C.naBg;tr.i[nCol-1]=C.naInk;}
  tr.s[nCol-1]=12;
  add(tr);

  var nRow=V.length;
  ensureSize(sh,nRow,nCol);

  /* 값 자동 변환 방지: 쓰기 전에 서식 지정 */
  sh.getRange(1,1,1,nCol).setNumberFormat('@');
  sh.getRange(2,1,nRow-1,1).setNumberFormat('0');
  sh.getRange(2,2,nRow-1,nCol-2).setNumberFormat('@');
  sh.getRange(2,nCol,nRow-1,1).setNumberFormat('0%');

  var rg=sh.getRange(1,1,nRow,nCol);
  rg.setValues(V);
  rg.setBackgrounds(B).setFontColors(I).setFontWeights(W)
    .setHorizontalAlignments(A).setFontSizes(S);
  rg.setVerticalAlignment('middle');

  sh.setRowHeight(1,34);
  sh.getRange(1,1,1,nCol).setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.getRange(2,1,1,nCol).setWrap(true);
  sh.setRowHeight(2,56);
  for(var r2=3;r2<=nRow;r2++)sh.setRowHeight(r2,30);

  sh.setColumnWidth(1,56);
  sh.setColumnWidth(2,96);
  sh.setColumnWidths(3,nAct,124);
  sh.setColumnWidth(nCol-1,88);
  sh.setColumnWidth(nCol,78);

  /* 고정을 먼저, 병합은 그 다음 (영역을 나누어) */
  freezeView(sh,2,2);
  mergeBand(sh,nCol,2);

  try{ sh.getRange(2,1,nRow-1,nCol).setBorder(null,null,null,null,true,true,C.line); }catch(e){}

  var notes=[];
  notes.push('학생 번호입니다. 시트에는 이름을 저장하지 않습니다.\n이름은 교사용 화면 [누적 기록 보기]에서 이 PC 명단과 연결해 표시합니다.');
  notes.push('최근 저장에 포함되지 않은 학생은 "최근 미참여"로 표시됩니다.\n명단에서 삭제·비활성화된 학생의 과거 기록은 지워지지 않고 남습니다.');
  m.cols.forEach(function(c){
    var t=c.title+'\n';
    if(c.cycleTotal>1)t+=(c.cycle+'회차 / 총 '+c.cycleTotal+'회차\n');
    t+='기간: '+(c.date_start||'날짜 없음');
    if(c.date_end&&c.date_end!==c.date_start)t+=' ~ '+c.date_end;
    t+='\n상태: '+(c.sealed?('마감 ('+fmtStamp(c.sealedAt)+')'):'진행 중 — [저장]으로 계속 누적');
    t+='\n완료 '+c.done+' / 대상 '+c.target;
    t+='\n마지막 저장: '+(c.lastSaved?fmtStamp(c.lastSaved):'-');
    notes.push(t);
  });
  notes.push('이 학생이 참여한 활동 중 완료한 수 / 참여한 활동 수입니다.\n대상 아님(－)은 분모에서 제외됩니다.');
  notes.push('완료 ÷ 참여 비율입니다.\n90% 이상 초록, 60% 이상 노랑, 미만 빨강.');
  try{ sh.getRange(2,1,1,nCol).setNotes([notes]); }catch(e){}

  /* 월별 열 접기 — 최근 달만 펼침 */
  var groups={},order=[];
  m.cols.forEach(function(cc,idx){
    var id=cc.month||'none';
    if(!groups[id]){groups[id]={start:idx+3,end:idx+3};order.push(id);}
    else groups[id].end=idx+3;
  });
  var lastMonth=order.length?order[order.length-1]:null;
  order.forEach(function(id){
    var g=groups[id];
    if(g.end<=g.start)return;
    try{
      sh.getRange(1,g.start,1,g.end-g.start+1).shiftColumnGroupDepth(1);
      /* 마지막 달은 항상 펼침. 이웃 달 그룹과 하나로 합쳐졌다면(범위가 넘치면) 접지 않음 */
      if(id!==lastMonth){
        var grp=sh.getColumnGroup(g.start,1);
        if(grp&&grp.getRange().getLastColumn()<=g.end)grp.collapse();
      }
    }catch(e){}
  });
}

function writeSummary(m){
  var sh=sheetOf(SH.AGG);
  resetViewSheet(sh);

  if(!m.cols.length||!m.students.length){
    emptyView(sh,'아직 확정 저장된 기록이 없습니다. [저장]을 누르면 월·분기·학기·연간 누적이 여기에 자동으로 채워집니다.');
    return;
  }

  var blocks=[];
  m.periods.months.forEach(function(p){blocks.push({kind:'month',id:p.id,label:p.label});});
  m.periods.quarters.forEach(function(p){blocks.push({kind:'quarter',id:p.id,label:p.label});});
  m.periods.semesters.forEach(function(p){blocks.push({kind:'semester',id:p.id,label:p.label});});
  blocks.push({kind:'year',id:'all',label:'연간'});

  var nCol=2+blocks.length;
  var V=[],B=[],I=[],W=[],A=[],S=[];
  function add(r){V.push(r.v);B.push(r.b);I.push(r.i);W.push(r.w);A.push(r.a);S.push(r.s);}

  var band=blankRow(nCol);
  band.v[0]='누적요약';
  band.v[2]='칸의 값 = 완료 / 참여    ·    학기 기준 3~8월 1학기, 9~2월 2학기'+
    '    ·    학생 '+m.students.length+'명'+(m.lastSaved?'    ·    마지막 저장 '+fmtStamp(m.lastSaved):'');
  for(var b0=0;b0<nCol;b0++){
    band.b[b0]=C.band;band.i[b0]=C.bandInk;band.w[b0]='bold';band.a[b0]='left';band.s[b0]=11.5;
  }
  add(band);

  var hr=blankRow(nCol);
  hr.v[0]='번호';hr.v[1]='비고';
  for(var c0=0;c0<nCol;c0++){hr.b[c0]=C.head;hr.i[c0]=C.headInk;hr.w[c0]='bold';hr.s[c0]=11;}
  blocks.forEach(function(b,k){
    hr.v[2+k]=b.label;
    hr.b[2+k]=b.kind==='month'?'#1e6b4f':b.kind==='year'?'#b97e12':'#157a41';
  });
  add(hr);

  function tally(s,b){
    var d=0,t=0;
    m.cols.forEach(function(cc){
      var hit=b.kind==='year'?true:cc[b.kind]===b.id;
      if(!hit)return;
      var v=s.cells[cc.key];
      if(v===undefined)return;
      t++;if(v===1)d++;
    });
    return {d:d,t:t};
  }

  m.students.forEach(function(s){
    var r=blankRow(nCol);
    r.v[0]=s.number;r.b[0]=C.numBg;r.w[0]='bold';r.s[0]=12;
    r.v[1]=s.note;r.i[1]=C.mute;r.a[1]='left';r.s[1]=10.5;
    blocks.forEach(function(b,k){
      var x=tally(s,b),col=2+k;
      if(!x.t){r.v[col]='－';r.b[col]=C.naBg;r.i[col]=C.naInk;r.s[col]=12;return;}
      r.v[col]=x.d+'/'+x.t;
      var rr=ratioBg(x.d/x.t);
      r.b[col]=rr[0];r.i[col]=rr[1];r.w[col]='bold';r.s[col]=12;
    });
    add(r);
  });

  var tr=blankRow(nCol);
  tr.v[1]='합계';
  for(var q=0;q<nCol;q++){tr.b[q]=C.numBg;tr.w[q]='bold';tr.i[q]=C.mute;tr.s[q]=11.5;}
  blocks.forEach(function(b,k){
    var d=0,t=0;
    m.students.forEach(function(s){var x=tally(s,b);d+=x.d;t+=x.t;});
    var col=2+k;
    if(!t){tr.v[col]='－';return;}
    tr.v[col]=d+'/'+t;
    var rr=ratioBg(d/t);tr.b[col]=rr[0];tr.i[col]=rr[1];
  });
  add(tr);

  var nRow=V.length;
  ensureSize(sh,nRow,nCol);
  sh.getRange(1,1,1,nCol).setNumberFormat('@');
  sh.getRange(2,1,nRow-1,1).setNumberFormat('0');
  sh.getRange(2,2,nRow-1,nCol-1).setNumberFormat('@');

  var rg=sh.getRange(1,1,nRow,nCol);
  rg.setValues(V);
  rg.setBackgrounds(B).setFontColors(I).setFontWeights(W)
    .setHorizontalAlignments(A).setFontSizes(S);
  rg.setVerticalAlignment('middle');

  sh.setRowHeight(1,34);
  sh.getRange(1,1,1,nCol).setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.getRange(2,1,1,nCol).setWrap(true);
  sh.setRowHeight(2,42);
  for(var r3=3;r3<=nRow;r3++)sh.setRowHeight(r3,28);
  sh.setColumnWidth(1,56);
  sh.setColumnWidth(2,96);
  sh.setColumnWidths(3,blocks.length,86);

  freezeView(sh,2,2);
  mergeBand(sh,nCol,2);

  try{ sh.getRange(2,1,nRow-1,nCol).setBorder(null,null,null,null,true,true,C.line); }catch(e){}
}

/* ================= 초기화 ================= */

function actReset(req){
  if(String(req.confirm_text||'').trim()!=='초기화'){
    return json({success:false,error:'CONFIRM_REQUIRED',
      message:'확인 문구가 일치하지 않습니다. 초기화 세 글자를 입력해야 합니다.'});
  }
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)){
    return json({success:false,error:'LOCK_FAILED',message:'서버가 다른 요청을 처리 중입니다.'});
  }
  try{
    return json(doReset({
      backup:req.backup!==false,
      scope:String(req.scope||'sheets'),
      client_version:String(req.client_version||'')
    }));
  } finally { lock.releaseLock(); }
}

function doReset(opt){
  var b=book(),stamp=Date.now();
  var targets=[SH.REC,SH.LOG];
  var counts={},total=0;
  targets.forEach(function(n){
    var sh=b.getSheetByName(n);
    counts[n]=sh?Math.max(0,sh.getLastRow()-1):0;
    total+=counts[n];
  });

  var backupName='';
  if(opt.backup){
    backupName='백업_'+stampName(new Date());
    var old=b.getSheetByName(backupName);
    if(old)b.deleteSheet(old);
    var bk=b.insertSheet(backupName);
    var out=[['전자칠판 활동 관리 초기화 백업'],['생성 시각',new Date().toString()],[]];
    targets.forEach(function(n){
      var sh=b.getSheetByName(n);
      out.push(['['+n+']']);
      if(sh&&sh.getLastRow()>=1&&sh.getLastColumn()>=1){
        sh.getDataRange().getValues().forEach(function(r){out.push(r);});
      }else out.push(['(비어 있음)']);
      out.push([]);
    });
    var width=out.reduce(function(a,r){return Math.max(a,r.length);},1);
    out=out.map(function(r){var x=r.slice();while(x.length<width)x.push('');return x;});
    ensureSize(bk,out.length,width);
    bk.getRange(1,1,out.length,width).setValues(out);
    bk.getRange(1,1,1,width).setFontWeight('bold').setBackground(C.head).setFontColor(C.headInk);
    bk.setFrozenRows(1);
    var olds=b.getSheets().filter(function(s){return s.getName().indexOf('백업_')===0;})
      .sort(function(x,y){return x.getName()<y.getName()?1:-1;});
    for(var i=3;i<olds.length;i++)b.deleteSheet(olds[i]);
  }

  targets.forEach(function(n){
    var k=n===SH.REC?'REC':'LOG';
    var sh=sheetOf(n);
    headerMap(sh,HEAD[k]);
    clearData(sh);
  });

  rebuildViews();

  var sysSh=sheetOf(SH.SYS),sysMap=headerMap(sysSh,HEAD.SYS);
  appendRow(sysSh,sysMap,{
    at:stamp,action:'RESET',scope:opt.scope,
    detail:'기록·저장로그 데이터 행 삭제, 매트릭스·누적요약 재생성',
    backup_sheet:backupName||'(백업 없음)',
    deleted_rows:total,client_version:opt.client_version
  });

  return {success:true,deleted_rows:total,counts:counts,backup_sheet:backupName,
    message:'초기화 완료 — 삭제된 행 '+total+'개'+(backupName?', 백업: '+backupName:'')};
}

/* ================= 스프레드시트 메뉴 ================= */

function onOpen(){
  var cur=getMarkStyle();
  function mark(k){ return (cur===k?'● ':'○ ')+MARKS[k].label; }
  SpreadsheetApp.getUi().createMenu('전자칠판')
    .addItem('날짜 복구 + 매트릭스 다시 만들기','매트릭스_재생성')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('완료 표시 방식 (현재: '+MARKS[cur].label+')')
      .addItem(mark('check'),'표시방식_체크')
      .addItem(mark('circle'),'표시방식_동그라미')
      .addItem(mark('text'),'표시방식_글자'))
    .addSeparator()
    .addItem('스프레드시트 초기화… (새 학년 시작)','초기화_실행')
    .addToUi();
}

function 매트릭스_재생성(){
  var ui=SpreadsheetApp.getUi();
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)){ui.alert('다른 작업이 진행 중입니다. 잠시 후 다시 시도하세요.');return;}
  try{
    var fixed=migrateDates();
    var m=buildModel();
    writeMatrix(m);
    writeSummary(m);
    var live=m.cols.filter(function(c){return !c.sealed;}).length;
    ui.alert((fixed?'깨진 날짜를 복구했습니다.\n':'날짜는 정상입니다.\n')+
      '매트릭스·누적요약을 다시 만들었습니다.\n\n'+
      '활동 '+m.cols.length+'개 (진행 중 '+live+'개) · 학생 '+m.students.length+'명\n'+
      '월 '+m.periods.months.length+'개 · 분기 '+m.periods.quarters.length+'개 · 학기 '+m.periods.semesters.length+'개\n'+
      '표시 방식: '+MARKS[getMarkStyle()].label);
  }catch(e){
    ui.alert('오류: '+(e&&e.message?e.message:e));
  }finally{lock.releaseLock();}
}

function applyMarkStyle(k){
  var ui=SpreadsheetApp.getUi();
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)){ui.alert('다른 작업이 진행 중입니다. 잠시 후 다시 시도하세요.');return;}
  try{
    setMarkStyle(k);
    rebuildViews();
    ui.alert('완료 표시 방식을 "'+MARKS[k].label+'"로 바꿨습니다.\n매트릭스 시트를 확인하세요.');
  }catch(e){
    ui.alert('오류: '+(e&&e.message?e.message:e));
  }finally{lock.releaseLock();}
}
function 표시방식_체크(){ applyMarkStyle('check'); }
function 표시방식_동그라미(){ applyMarkStyle('circle'); }
function 표시방식_글자(){ applyMarkStyle('text'); }

function 초기화_실행(){
  var ui=SpreadsheetApp.getUi();
  var warn=ui.alert('스프레드시트 초기화',
    '기록 · 저장로그의 모든 데이터가 삭제됩니다.\n'+
    '매트릭스와 누적요약은 빈 상태로 다시 만들어집니다.\n'+
    '시스템로그와 백업 시트, 이력·요약 시트는 남습니다.\n\n'+
    '교사용 화면의 학생 명단과 활동 탭은 이 작업으로 지워지지 않습니다.\n'+
    '계속하시겠습니까?',ui.ButtonSet.YES_NO);
  if(warn!==ui.Button.YES)return;

  var bk=ui.alert('백업 시트를 남길까요?',
    '예: 백업 시트를 만들고 최근 3개만 유지합니다.\n'+
    '아니오: 백업 없이 바로 삭제합니다.\n'+
    '취소: 초기화를 중단합니다.',ui.ButtonSet.YES_NO_CANCEL);
  if(bk===ui.Button.CANCEL)return;

  var p=ui.prompt('마지막 확인',
    '계속하려면 아래에 초기화 세 글자를 입력하세요.',ui.ButtonSet.OK_CANCEL);
  if(p.getSelectedButton()!==ui.Button.OK)return;
  if(String(p.getResponseText()).trim()!=='초기화'){
    ui.alert('문구가 일치하지 않아 취소했습니다.');
    return;
  }

  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)){ui.alert('다른 작업이 진행 중입니다. 잠시 후 다시 시도하세요.');return;}
  try{
    var r=doReset({backup:bk===ui.Button.YES,scope:'sheets',client_version:'spreadsheet-menu'});
    ui.alert('초기화 완료',r.message,ui.ButtonSet.OK);
  }catch(e){
    ui.alert('오류: '+(e&&e.message?e.message:e));
  }finally{lock.releaseLock();}
}