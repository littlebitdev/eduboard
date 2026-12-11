/* google.js — Google 스프레드시트 연동 클라이언트
   버전: 4.4.1 (저장 / 마감 모델)
   Apps Script 서버 v4.2.0과 통신합니다.
   의존성: common.js (APP_VERSION)

   역할 분담
   - 이 파일은 "서버와 말하는 법"만 담당합니다.
   - 무엇을 언제 보낼지(임시 저장 / 마감 / 복원 / 초기화)는 teacher.js가 결정합니다.

   단순화 내역 (이전 버전 대비 제거됨)
   - payload_hash · 해시 대조 제거
   - verify(사후 조회) 제거 → 재시도는 같은 request_id 재전송으로 대체
   - 사본 불러오기(list/load) 제거 → 누적 기록 보기(matrix)로 대체
*/
(function(){
"use strict";

var CONFIG_KEY='eduboard_google_config';

/* ---------- 설정 (이전과 동일, 저장된 값 그대로 사용) ---------- */
function getConfig(){
  try{
    var raw=localStorage.getItem(CONFIG_KEY);
    if(!raw)return {webAppUrl:'',token:''};
    var o=JSON.parse(raw);
    return {webAppUrl:String(o.webAppUrl||'').trim(), token:String(o.token||'').trim()};
  }catch(e){return {webAppUrl:'',token:''};}
}
function saveConfig(cfg){
  try{
    localStorage.setItem(CONFIG_KEY,JSON.stringify({
      webAppUrl:String(cfg.webAppUrl||'').trim(),
      token:String(cfg.token||'').trim()
    }));
    return true;
  }catch(e){return false;}
}
/* 웹 앱 주소는 Google Apps Script 배포 주소(/exec)만 허용합니다.
   다른 주소로 토큰·기록이 전송되는 것을 막습니다.
   (개인 계정: /macros/s/…/exec, 학교·기관 계정: /a/macros/도메인/s/…/exec) */
function isValidWebAppUrl(u){
  return /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.\-]+|macros)\/s\/[A-Za-z0-9_\-]+\/exec$/
    .test(String(u||'').trim());
}
function isConfigValid(){
  var c=getConfig();
  return !!(c.webAppUrl&&c.token&&isValidWebAppUrl(c.webAppUrl));
}

/* ---------- UUID (common.js 우선, 없으면 자체 생성) ---------- */
function makeUUID(){
  if(typeof generateUUID==='function'){
    try{return generateUUID();}catch(e){}
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
    var r=Math.random()*16|0;
    return (c==='x'?r:(r&0x3|0x8)).toString(16);
  });
}

/* ---------- 응답 정리 ---------- */
function normalize(json){
  if(!json||typeof json!=='object')json={};
  var out=Object.assign({},json);
  out.success=(json.success===true);
  out.error=String(json.error||'');
  out.message=String(json.message||'');
  return out;
}

/* ---------- 공통 전송 ---------- */
async function sendAction(action,data,timeoutMs){
  var cfg=getConfig();
  if(!cfg.webAppUrl||!cfg.token){
    return {success:false,error:'GOOGLE_NOT_CONFIGURED',
      message:translateError('GOOGLE_NOT_CONFIGURED')};
  }
  if(!isValidWebAppUrl(cfg.webAppUrl)){
    return {success:false,error:'GOOGLE_BAD_URL',
      message:translateError('GOOGLE_BAD_URL')};
  }
  var body=JSON.stringify(Object.assign({},data||{},{
    action:action,
    token:cfg.token,
    client_version:(typeof APP_VERSION!=='undefined')?APP_VERSION:'',
    timestamp:Date.now()
  }));

  var controller=new AbortController();
  var timer=setTimeout(function(){controller.abort();},timeoutMs||25000);
  try{
    var res=await fetch(cfg.webAppUrl,{
      method:'POST',
      headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:body,
      signal:controller.signal,
      redirect:'follow'
    });
    clearTimeout(timer);
    var text=await res.text();
    if(!res.ok){
      return {success:false,error:'HTTP_'+res.status,
        message:translateError('HTTP_'+res.status)};
    }
    var json;
    try{json=JSON.parse(text);}catch(e){
      return {success:false,error:'BAD_JSON',message:translateError('BAD_JSON')};
    }
    return normalize(json);
  }catch(err){
    clearTimeout(timer);
    if(err&&err.name==='AbortError'){
      return {success:false,error:'TIMEOUT',message:translateError('TIMEOUT')};
    }
    return {success:false,error:'NETWORK_ERROR',message:translateError('NETWORK_ERROR')};
  }
}

/* 재시도 대상(네트워크·서버 쪽)인지 판별 — 검증·토큰 오류 등은 재시도 무의미 */
function isUncertainError(code){
  if(['LOCK_FAILED','SERVER_ERROR','TIMEOUT','NETWORK_ERROR','BAD_JSON'].indexOf(code)>=0)return true;
  return String(code).indexOf('HTTP_5')===0;
}

/* ---------- 공개 API ---------- */

/* 연결 테스트 (ping) */
function testConnection(){
  return sendAction('ping',{},10000);
}

/* 저장 또는 마감.
   payload = {
     series_key : 묶음 번호 (탭의 현재 workId)
     tab_id     : 탭 고유 ID (마감 후 초기화해도 유지)
     title      : 활동 제목
     date       : 작업 날짜
     records    : [{student_id, student_number, completed, completed_at}]
     request_id : (선택) 비우면 자동 생성 — 재시도 시 같은 값 유지
     final      : true=마감, false=임시 저장
   } */
function sendSave(payload){
  var p=Object.assign({},payload);
  if(!p.request_id)p.request_id=makeUUID();
  return sendAction('save',p,30000).then(function(r){
    if(!r.request_id)r.request_id=p.request_id;
    return r;
  });
}

/* 누적 기록 보기 (매트릭스 데이터) */
function loadMatrix(){
  return sendAction('matrix',{},30000);
}

/* 시트에서 복원 (진행 중 탭 + 학생 뼈대 + 완료 기록) */
function loadRestore(){
  return sendAction('restore',{},30000);
}

/* 스프레드시트 초기화 */
function sendReset(opts){
  return sendAction('reset',{
    confirm_text:(opts&&opts.confirm_text)||'',
    backup:!(opts&&opts.backup===false),
    scope:(opts&&opts.scope)||'sheets'
  },60000);
}

/* 매트릭스·누적요약 재생성 (잘 안 쓸 수도 있는 보조 기능) */
function sendRebuild(){
  return sendAction('rebuild',{},30000);
}

/* ---------- 오류 메시지 ---------- */
function translateError(code){
  var map={
    'GOOGLE_NOT_CONFIGURED':'Google 연동 설정이 아직 없습니다. 교사용 화면의 Google 카드에서 웹 앱 주소와 토큰을 입력하세요.',
    'GOOGLE_BAD_URL':'웹 앱 주소 형식이 올바르지 않습니다. https://script.google.com/macros/s/…/exec 로 끝나는 주소인지 확인하세요.',
    'TIMEOUT':'서버 응답이 오래 걸립니다. 인터넷 연결을 확인한 뒤 [다시 시도]를 눌러 주세요.',
    'NETWORK_ERROR':'서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 [다시 시도]를 눌러 주세요.',
    'BAD_JSON':'서버가 올바른 응답을 보내지 않았습니다. Apps Script가 최신 버전으로 배포되었는지 확인하세요.',
    'HTTP_401':'인증에 실패했습니다. 토큰을 확인하세요.',
    'HTTP_403':'접근 권한이 없습니다. 웹 앱 배포 설정의 권한을 확인하세요.',
    'HTTP_404':'웹 앱 주소를 찾을 수 없습니다. 주소가 /exec로 끝나는지 확인하세요.',
    'HTTP_500':'서버 내부 오류가 발생했습니다. 잠시 후 [다시 시도]를 눌러 주세요.',
    'LOCK_FAILED':'서버가 다른 요청을 처리 중입니다. 잠시 후 [다시 시도]를 눌러 주세요.',
    'SERVER_ERROR':'서버 오류가 발생했습니다. 잠시 후 [다시 시도]를 눌러 주세요.',
    'INVALID_TOKEN':'토큰이 일치하지 않습니다. Google 카드에서 토큰을 다시 확인하세요.',
    'VALIDATION':'요청 값이 올바르지 않습니다.',
    'NO_RECORDS':'저장할 학생 기록이 없습니다.',
    'CONFIRM_REQUIRED':'확인 문구가 일치하지 않습니다.',
    'NOT_FOUND':'해당 기록을 찾을 수 없습니다.'
  };
  if(map[code])return map[code];
  if(String(code).indexOf('HTTP_')===0)return '서버 오류가 발생했습니다 ('+code+').';
  return '알 수 없는 오류가 발생했습니다 ('+code+').';
}

window.GoogleSync={
  getConfig:getConfig,
  saveConfig:saveConfig,
  isConfigValid:isConfigValid,
  isValidWebAppUrl:isValidWebAppUrl,
  testConnection:testConnection,
  sendSave:sendSave,
  loadMatrix:loadMatrix,
  loadRestore:loadRestore,
  sendReset:sendReset,
  sendRebuild:sendRebuild,
  isUncertainError:isUncertainError,
  translateError:translateError
};
})();