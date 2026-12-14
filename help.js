/* help.js — 교사용 화면 도움말 (처음 사용 안내서)
   버전: 4.6.0
   - 교사용 창에서만 동작합니다 (학생 창에서는 아무것도 하지 않습니다).
   - 위쪽 [? 도움말] 단추 + 처음 열 때 한 번 뜨는 작은 안내.
   - 저장 데이터·마감·시트 전송 코드는 전혀 건드리지 않는 읽기 전용 화면입니다.
   - 외부 주소·이미지·글꼴을 쓰지 않습니다. */
(function(){
'use strict';
if(typeof IS_STUDENT!=='undefined'&&IS_STUDENT)return;

var SEEN_KEY='eduboard_help_seen';
function lsGet(k){try{return localStorage.getItem(k);}catch(e){return null;}}
function lsSet(k,v){try{localStorage.setItem(k,v);return true;}catch(e){return false;}}
function el(id){return document.getElementById(id);}

/* ---------- 도움말 내용 (버튼 이름은 화면의 실제 이름과 같게 [ ] 로 표시) ---------- */
var PAGES=[
{id:'start',title:'5분 시작하기',html:
'<p class="hLead">처음 쓰시는 분은 위에서부터 차례로 따라 하세요. 설치 없이, 이 PC에만 저장되는 기본 방식(로컬 전용)으로 바로 쓸 수 있습니다.</p>'+
'<ol class="hSteps">'+
'<li><b>학생 명단 넣기</b><br>화면 가운데 위쪽의 <kbd>학생 명단</kbd>을 누릅니다. 처음에는 연습용 <b>가상 명단 22명</b>이 들어 있어서 실제 명단으로 바꿔야 합니다.'+
 '<ul><li>한 명씩: 아래 입력창에 <b>이름만 치고 Enter</b>. 번호는 자동으로 붙습니다.</li>'+
 '<li>한꺼번에: <kbd>일괄 입력</kbd>에 엑셀·한글의 명단을 붙여 넣고, 적용 방식을 <b>전체 교체</b>로 고른 뒤 <kbd>적용</kbd>. (<code>1 김하늘</code>, <code>김하늘</code>, <code>1,김하늘</code> 모두 인식됩니다)</li></ul></li>'+
'<li><b>활동 탭 만들기</b><br>위쪽 <kbd>+ 탭</kbd>을 눌러 활동 제목(예: 가정통신문 제출)과 작업 날짜를 넣고 <kbd>만들기</kbd>. 탭마다 완료 상태가 따로 관리됩니다.</li>'+
'<li><b>학생용 화면 띄우기</b><br><kbd>학생용 화면 열기</kbd>를 누르면 새 창이 열립니다. 이 창을 <b>전자칠판 모니터로 끌어 옮긴 뒤</b> 학생 창의 <kbd>⛶ 전체 화면</kbd>을 누릅니다. 위쪽 표시가 <b>학생 창: 연결됨</b>으로 바뀌면 성공입니다.</li>'+
'<li><b>학생이 직접 체크</b><br>학생이 칠판에서 <b>자기 번호와 이름</b>을 누르면 ✓ 완료, 다시 누르면 취소됩니다. 교사 화면의 <b>완료 현황</b>에서 이름을 눌러 대신 바꿔 줄 수도 있습니다.</li>'+
'<li><b>수업이 끝나면 마감</b><br>위쪽 <kbd>마감</kbd>을 누르고 아래 중 하나를 고릅니다. 그 활동의 기록이 <b>이 PC에 확정</b>됩니다.'+
 '<ul><li><kbd>마감하고 새 기록 시작</kbd> — 같은 탭을 비우고 다음 번에 다시 사용 (반복 활동)</li>'+
 '<li><kbd>마감하고 탭 삭제</kbd> — 한 번만 하는 활동</li></ul></li>'+
'<li><b>기록 확인</b><br><kbd>기록 보기</kbd>(또는 아래쪽 <kbd>누적 기록 보기</kbd>)에서 마감한 기록을 학생별·날짜별로 볼 수 있습니다.</li>'+
'<li><b>백업 폴더 연결 (꼭 권장)</b><br>아래쪽 <b>저장소</b> 카드의 <kbd>백업 폴더 연결</kbd>으로 폴더를 하나 정해 두면, 마감할 때마다 자동으로 백업됩니다. 브라우저 데이터는 캐시 삭제나 PC 교체로 사라질 수 있기 때문에 이 단계가 가장 중요합니다.</li>'+
'</ol>'+
'<div class="hBox ok">여기까지가 전부입니다. 구글 스프레드시트 연결은 <b>필요할 때만 하는 선택 기능</b>입니다. (“구글 시트 연결” 탭 참고)</div>'},

{id:'class',title:'수업 중 쓰는 법',html:
'<h4>학생에게 보여줄 탭 고르기</h4>'+
'<p>위쪽 탭 오른쪽의 <b>눈 모양</b>을 누르면 그 탭을 학생 화면에 보이거나 숨깁니다. 숨긴 탭은 교사 화면에서 흐리게 보이고 학생은 누를 수 없습니다. <kbd>탭 관리</kbd> 창에서는 <kbd>모두 보이기</kbd>, <kbd>교사용 화면 탭만 보이기</kbd>로 한꺼번에 바꿀 수 있습니다. 보일 탭이 하나도 없으면 학생 화면에 “지금 보여줄 활동이 없습니다”가 나옵니다.</p>'+
'<h4>탭 이름·날짜·순서·삭제</h4>'+
'<p>탭을 <b>더블클릭</b>하거나 <kbd>탭 관리</kbd>를 누릅니다. 제목·날짜를 바꿔도 완료 기록은 그대로입니다. 순서는 왼쪽 손잡이를 끌거나 ▲▼로 바꿉니다. 삭제는 <b>되돌리기</b>로 복구할 수 있고, 탭은 최소 1개가 남습니다.</p>'+
'<h4>학생 명단 고치기 (전학·번호 변경)</h4>'+
'<ul><li>이름·번호는 표에서 눌러 바로 고칩니다. 고유 ID로 연결되어 있어서 <b>이름을 바꿔도 완료 기록은 유지</b>됩니다.</li>'+
'<li>전학·결석 등은 삭제하지 말고 <b>비활성</b>으로 바꾸세요. 학생 화면에서는 빠지고 기록은 남습니다.</li>'+
'<li>이미 있는 번호를 넣으면 그 번호부터 이어진 번호만 한 칸씩 뒤로 밀리고, 비어 있는 번호는 그대로 들어갑니다.</li>'+
'<li><kbd>명단 초기화</kbd>와 <b>전체 교체</b>는 마감 기록이 있으면 같은 학생이 옛 줄과 새 줄로 나뉠 수 있습니다. 오타라면 취소하고 표에서 직접 고치세요. 실수했다면 안내창의 <b>되돌리기</b>를 바로 누르세요.</li></ul>'+
'<h4>학생용 화면 설정 (오른쪽 카드)</h4>'+
'<ul><li><b>학생 버튼 영역 높이</b>: 칠판에 학생 이름 버튼이 차지하는 크기입니다. 아래 미리보기로 확인하세요.</li>'+
'<li><b>같은 버튼 재터치 무시 시간</b>: 한 번 누른 뒤 일정 시간 같은 버튼의 연속 터치를 무시합니다. 기본 0.4초.</li>'+
'<li><b>손바닥 등 큰 접촉면 터치 무시</b>: 손바닥이 닿아 잘못 체크되는 것을 막습니다. 손가락 터치가 잘 안 먹히는 칠판이면 꺼 보세요.</li></ul>'+
'<h4>화면을 새로고침해도 되나요?</h4>'+
'<p>네. 데이터는 이 PC 브라우저에 자동으로 보관되므로 새로고침·창 닫기로 사라지지 않습니다. 단, <b>교사용 창을 닫으면 학생 창이 멈춥니다</b> (교사용 창이 데이터를 갖고 있기 때문). 수업 중에는 교사용 창을 열어 두세요.</p>'},

{id:'save',title:'저장·마감·백업',html:
'<h4>저장과 마감의 차이</h4>'+
'<table class="hTable"><tr><th></th><th>하는 일</th></tr>'+
'<tr><td><kbd>마감</kbd></td><td>그 활동의 기록을 <b>이 PC에 확정 저장</b>합니다 (당시 학생 이름도 함께 남음). 구글 시트 연동 중이면 시트에도 보냅니다. <b>로컬 전용에서는 이것만 쓰면 됩니다.</b></td></tr>'+
'<tr><td><kbd>저장</kbd></td><td><b>구글 시트 연동 모드에서만</b> 쓰는 중간 저장입니다. 마감 전에 시트에 임시로 올립니다. 로컬 전용에서는 눌러도 안내만 나옵니다.</td></tr></table>'+
'<h4>데이터는 어디에 있나요? (4겹 보관)</h4>'+
'<ol><li>진행 중 체크: 이 PC 브라우저(자동 보관)</li><li>마감한 기록: 이 PC 아카이브</li><li>백업 폴더의 <code>eduboard-live.json</code> (마감할 때마다 덮어쓰기, 달이 바뀌면 이전 달 사본 자동 생성)</li><li>(선택) 구글 스프레드시트</li></ol>'+
'<h4>백업·복원 버튼 (아래쪽 저장소 카드)</h4>'+
'<ul><li><kbd>백업 폴더 연결</kbd> — 백업을 저장할 폴더를 한 번 정합니다. 크롬·엣지에서 사용할 수 있습니다.</li>'+
'<li><kbd>지금 백업</kbd> — 바로 백업 파일에 씁니다.</li>'+
'<li><kbd>다운로드</kbd> / <kbd>가져오기</kbd> — 백업 파일을 직접 받고, 다른 PC에서 불러옵니다. (PC를 바꿀 때)</li>'+
'<li><kbd>백업 파일에서 복원</kbd> — 연결한 폴더의 백업으로 되돌립니다. 복원 전에 지금 상태를 별도 파일로 남깁니다. 마감 기록도 백업 내용으로 바뀌므로 확인창을 잘 읽으세요.</li></ul>'+
'<div class="hBox warn">백업 파일에는 <b>실제 학생 이름</b>이 들어 있습니다. 학급 공유 폴더, 메일, 메신저로 보내지 마세요. 자동으로 클라우드에 올라가는 폴더(원드라이브 등)에 두는 것도 조심하세요.</div>'+
'<h4>기록 보기</h4>'+
'<p><kbd>기록 보기</kbd> 또는 <kbd>누적 기록 보기</kbd>에서 <b>매트릭스</b>(학생×활동 표), <b>요약</b>, <b>학생별</b> 보기를 오갈 수 있고 <kbd>CSV</kbd>로 내려받을 수 있습니다. 시트 연동 중에는 <kbd>기준 전환</kbd>으로 이 PC 기록과 시트 기록을 번갈아 볼 수 있습니다.</p>'},

{id:'sheet',title:'구글 시트 연결(선택)',html:
'<p class="hLead">꼭 필요한 기능은 아닙니다. 브라우저 데이터가 사라질 때를 대비한 <b>추가 보관</b>이 필요할 때 쓰세요. 시트에는 <b>학생 이름이 가지 않고</b> 번호와 ID, 활동 제목, 완료 여부만 올라갑니다.</p>'+
'<ol class="hSteps">'+
'<li><b>스프레드시트 새로 만들기</b><br>구글 드라이브에서 빈 스프레드시트를 하나 만듭니다.</li>'+
'<li><b>접근 토큰 정하기</b><br>맨 아래 <b>＋</b>로 시트를 하나 추가하고 이름을 <code>토큰</code>으로 바꿉니다. <b>A1</b>에 <code>토큰</code>, <b>B1</b>에 나만 아는 비밀번호를 적습니다. 비밀번호는 <b>8자 이상</b>이어야 하고, <code>토큰</code>·<code>1234</code>처럼 쉬운 값은 거부됩니다. (예: 영문·숫자를 섞은 긴 문자열)</li>'+
'<li><b>스크립트 붙여 넣기</b><br>메뉴 <b>확장 프로그램 → Apps Script</b>를 엽니다. 기본으로 들어 있는 코드를 모두 지우고 <code>Code.gs</code> 파일의 내용 전체를 붙여 넣은 뒤 저장(디스크 아이콘)합니다.</li>'+
'<li><b>웹 앱으로 배포</b><br>오른쪽 위 <b>배포 → 새 배포</b> → 톱니바퀴에서 <b>웹 앱</b> 선택. <b>실행 계정: 나</b>, <b>액세스 권한: 모든 사용자</b>로 두고 <b>배포</b>를 누릅니다. 처음에는 권한 승인 화면이 나옵니다. (“확인되지 않은 앱” 경고가 뜨면 고급 → 이동을 눌러 계속) 끝나면 <code>…/exec</code>로 끝나는 <b>웹 앱 주소</b>가 나오니 복사해 둡니다.</li>'+
'<li><b>시간대 확인</b><br>Apps Script의 <b>프로젝트 설정(톱니바퀴)</b>에서 시간대가 <code>Asia/Seoul</code>인지 확인합니다. 다르면 날짜가 하루 어긋날 수 있습니다.</li>'+
'<li><b>교사용 화면에 연결</b><br>아래쪽 <b>저장소</b> 카드에서 <b>구글 시트 연동</b>을 고르고, <b>웹 앱 주소</b>와 <b>접근 토큰</b>(2번에서 정한 값)을 넣습니다. <kbd>설정 저장</kbd> → <kbd>연결 테스트</kbd>에서 성공 표시가 나오면 끝입니다.</li>'+
'</ol>'+
'<h4>연결한 뒤</h4>'+
'<ul><li><kbd>저장</kbd>: 진행 중인 기록을 시트에 올립니다. <b>“저장 완료”는 서버가 성공이라고 답했을 때만</b> 표시됩니다.</li>'+
'<li><kbd>마감</kbd>: 이 PC에 확정 + 시트에도 전송합니다. 시트 전송이 실패하면 “미전송”으로 표시되고, <kbd>미전송 올리기</kbd>로 다시 보낼 수 있습니다.</li>'+
'<li>시트 위쪽 메뉴 <b>전자칠판</b>: 매트릭스 다시 만들기, 완료 표시 방식(✓ / ○ / 글자) 변경, 새 학년 시작용 <b>초기화</b>가 있습니다.</li>'+
'<li><b>Code.gs를 고쳤거나 새 버전을 받았다면</b> 붙여 넣은 뒤 <b>배포 → 배포 관리 → 연필 → 새 버전 → 배포</b>를 해야 반영됩니다. 새 배포를 또 만들면 주소가 바뀌니 주의하세요.</li></ul>'+
'<div class="hBox warn">웹 앱 주소와 토큰을 아는 사람은 누구나 기록을 올릴 수 있습니다. 두 값은 <b>코드나 GitHub에 쓰지 말고</b> 남에게 알려 주지 마세요. 이 프로그램은 두 값을 이 브라우저에만 보관합니다. 활동 제목은 시트에 올라가므로 <b>제목에 학생 이름을 쓰지 마세요.</b></div>'},

{id:'trouble',title:'문제가 생겼을 때',html:
'<table class="hTable">'+
'<tr><th>증상</th><th>확인할 것</th></tr>'+
'<tr><td>학생 창이 안 열려요</td><td>브라우저의 <b>팝업 차단</b>을 이 사이트에서 허용하세요. 주소창의 팝업 차단 아이콘을 누르면 됩니다.</td></tr>'+
'<tr><td>학생 창 연결이 끊겼어요</td><td>교사용 창이 열려 있는지 확인하고 <kbd>학생용 화면 다시 연결</kbd>을 누르세요. 학생 창의 <kbd>다시 연결</kbd>도 같은 역할입니다.</td></tr>'+
'<tr><td>“파일을 직접 열었습니다” 경고</td><td>폴더의 <code>index.html</code>을 더블클릭해서 연 경우입니다. GitHub Pages의 <b>https://</b> 주소로 접속하세요. 직접 열면 두 창이 데이터를 나눌 수 없습니다.</td></tr>'+
'<tr><td>“이미 다른 교사용 창이 열려 있습니다”</td><td>교사용 창이 이미 다른 탭·창에 열려 있다는 뜻입니다. 두 창이 서로 덮어쓰는 것을 막기 위한 안내이니, 다른 창을 닫고 <kbd>다시 확인</kbd>을 누르세요.</td></tr>'+
'<tr><td>“이 PC에 임시 저장이 실패했습니다”</td><td>시크릿(사생활 보호) 창이거나 저장 공간이 부족할 수 있습니다. 화면에는 보이지만 새로고침하면 사라질 수 있으니 바로 <kbd>다운로드</kbd>로 백업하고, 일반 창에서 다시 여세요.</td></tr>'+
'<tr><td>“저장 결과를 확인할 수 없습니다” 배너</td><td>인터넷이 끊겼거나 응답을 못 받은 경우입니다. <kbd>다시 시도</kbd>를 누르세요. <b>같은 요청을 다시 보내는 것이라 기록이 중복되지 않습니다.</b></td></tr>'+
'<tr><td>연결 테스트가 실패해요</td><td>웹 앱 주소가 <code>https://script.google.com/macros/s/…/exec</code> 형태인지, 토큰이 시트 <code>토큰</code>의 B1과 똑같은지(앞뒤 공백 주의), 8자 이상인지 확인하세요. 코드를 고친 뒤라면 <b>새 버전으로 배포</b>했는지도 보세요.</td></tr>'+
'<tr><td>“이미 마감된 기록입니다”</td><td>정상 동작입니다. 마감된 기록은 시트에서 바뀌지 않도록 늦게 온 일반 저장을 거절한 것입니다.</td></tr>'+
'<tr><td>이름을 잘못 지웠어요 / 실수로 바꿨어요</td><td>안내창이 떠 있는 동안 <b>되돌리기</b>를 누르세요 (약 9초). 시간이 지났다면 <kbd>백업 파일에서 복원</kbd>으로 되돌릴 수 있습니다.</td></tr>'+
'<tr><td>PC를 바꿔요</td><td>이전 PC에서 <kbd>다운로드</kbd>로 백업 파일을 받고, 새 PC의 교사용 화면에서 <kbd>가져오기</kbd>를 하세요. 구글 시트 주소·토큰은 새 PC에서 다시 입력해야 합니다.</td></tr>'+
'</table>'},

{id:'privacy',title:'개인정보와 안전',html:
'<ul class="hBig">'+
'<li><b>학생 이름은 이 PC와 백업 파일에만 있습니다.</b> 구글 시트와 서버로는 학생 번호와 고유 ID만 갑니다.</li>'+
'<li><b>백업 파일에는 실제 이름이 들어 있습니다.</b> 메신저·메일 전송, 공유 드라이브 보관은 피하세요.</li>'+
'<li>활동 제목은 시트에 올라갑니다. <b>제목에 학생 이름·개인 정보를 쓰지 마세요.</b></li>'+
'<li>웹 앱 주소와 접근 토큰은 코드에 들어 있지 않고 <b>이 브라우저에만</b> 저장됩니다. 남과 공유하지 마세요.</li>'+
'<li>실제 명단을 GitHub 코드 저장소나 AI 대화창에 붙여 넣지 마세요. 연습·시험에는 가상 명단을 쓰세요.</li>'+
'<li>외부 서버(광고·분석·CDN·웹 글꼴)를 쓰지 않습니다. 구글 시트를 연결하지 않으면 이 프로그램은 어디에도 데이터를 보내지 않습니다.</li>'+
'<li>공용 PC에서는 다른 사람이 같은 브라우저로 열 수 있으니, 사용 후 학생 명단·기록이 남아 있음을 기억하세요.</li>'+
'</ul>'}
];

/* ---------- 모달 ---------- */
var cur='start';
function build(){
  if(el('helpModal'))return;
  var m=document.createElement('div');
  m.className='modal';m.id='helpModal';
  m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.setAttribute('aria-labelledby','helpTitle');
  var tabs=PAGES.map(function(p){return '<button type="button" class="hTab" data-hp="'+p.id+'">'+p.title+'</button>';}).join('');
  m.innerHTML='<div class="mCard helpCard">'+
    '<div class="hHead"><h3 id="helpTitle">도움말 — 처음 사용 안내</h3>'+
    '<button type="button" class="btn green small" id="helpClose">닫기</button></div>'+
    '<div class="hTabs" role="tablist">'+tabs+'</div>'+
    '<div class="hBody" id="helpBody" tabindex="0"></div>'+
    '<div class="hFoot">버전 '+(typeof APP_VERSION!=='undefined'?APP_VERSION:'')+' · 화면의 [ ] 표시는 실제 단추 이름입니다.</div>'+
    '</div>';
  document.body.appendChild(m);
  m.addEventListener('click',function(e){
    if(e.target===m){close();return;}
    var t=e.target.closest&&e.target.closest('.hTab');
    if(t)show(t.getAttribute('data-hp'));
  });
  el('helpClose').addEventListener('click',close);
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&m.classList.contains('show'))close();
  });
}
function show(id){
  var page=PAGES.filter(function(p){return p.id===id;})[0]||PAGES[0];
  cur=page.id;
  document.querySelectorAll('#helpModal .hTab').forEach(function(b){
    b.classList.toggle('on',b.getAttribute('data-hp')===cur);
    b.setAttribute('aria-selected',b.getAttribute('data-hp')===cur?'true':'false');
  });
  var body=el('helpBody');
  body.innerHTML=page.html;
  body.scrollTop=0;
}
function open(id){
  build();
  show(id||cur);
  el('helpModal').classList.add('show');
  lsSet(SEEN_KEY,'1');
  removeHint();
}
function close(){
  var m=el('helpModal');if(m)m.classList.remove('show');
}

/* ---------- 처음 한 번 뜨는 작은 안내 ---------- */
function removeHint(){var h=el('helpHint');if(h)h.remove();}
function showHint(){
  /* 저장소를 못 쓰는 환경이면 매번 뜨지 않도록 아예 보이지 않음 */
  if(lsGet(SEEN_KEY)!==null)return;
  if(!lsSet('eduboard_help_probe','1'))return;
  var h=document.createElement('div');
  h.id='helpHint';
  h.innerHTML='<b>처음 사용하시나요?</b><br>5분이면 따라 할 수 있는 안내서가 있습니다.'+
    '<div class="hHintBtns"><button type="button" class="btn green small" id="helpHintGo">5분 시작하기 보기</button>'+
    '<button type="button" class="btn ghost small" id="helpHintLater">나중에</button></div>';
  document.body.appendChild(h);
  el('helpHintGo').addEventListener('click',function(){open('start');});
  el('helpHintLater').addEventListener('click',function(){lsSet(SEEN_KEY,'1');removeHint();});
}

/* ---------- 단추 ---------- */
function addButton(){
  var box=document.querySelector('.tActs');
  if(!box||el('helpBtn'))return;
  var b=document.createElement('button');
  b.className='btn ghostL small';b.id='helpBtn';b.type='button';
  b.textContent='? 도움말';b.title='처음 사용 안내서';
  b.addEventListener('click',function(){open();});
  box.insertBefore(b,box.firstChild);
}
addButton();
setTimeout(showHint,1200);
window.eduboardHelp={open:open,close:close};
})();
