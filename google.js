// google.js - Google 스프레드시트 연동 모듈
// 버전: 4.0.2 (2026-12-09)
// 역할: Apps Script 서버와의 통신 담당
// 의존성: common.js (APP_VERSION, generateUUID, simpleHash)

const GoogleSync = (function() {
  'use strict';

  // ===== 설정 관리 (localStorage) =====
  const CONFIG_KEY = 'eduboard_google_config';

  /**
   * 저장된 설정 불러오기
   * @returns {object} { webAppUrl, token }
   */
  function getConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) return { webAppUrl: '', token: '' };
      return JSON.parse(raw);
    } catch (e) {
      console.error('[GoogleSync] 설정 로드 실패:', e);
      return { webAppUrl: '', token: '' };
    }
  }

  /**
   * 설정 저장하기
   * @param {object} config - { webAppUrl, token }
   */
  function saveConfig(config) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({
        webAppUrl: (config.webAppUrl || '').trim(),
        token: (config.token || '').trim()
      }));
      return true;
    } catch (e) {
      console.error('[GoogleSync] 설정 저장 실패:', e);
      return false;
    }
  }

  /**
   * 설정 유효성 검사
   */
  function isConfigValid() {
    const config = getConfig();
    return !!(config.webAppUrl && config.token);
  }

  // ===== 내부 유틸 =====

  /**
   * 실제 fetch 요청 전송 (공통)
   * 결정 #7: Content-Type을 text/plain으로 고정하여 CORS 프리플라이트 우회
   */
  async function sendAction(action, data, timeoutMs = 15000) {
    const config = getConfig();
    if (!config.webAppUrl || !config.token) {
      throw new Error('GOOGLE_NOT_CONFIGURED');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // 요청 본문 구성 (token은 본문에 포함하여 URL에 노출되지 않게 함)
      const body = JSON.stringify({
        action: action,
        token: config.token,
        client_version: APP_VERSION,
        data: data,
        timestamp: Date.now()
      });

      const response = await fetch(config.webAppUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'  // CORS 프리플라이트 우회
        },
        body: body,
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`HTTP_${response.status}`);
      }

      const result = await response.json();
      return result;
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error('TIMEOUT');
      }
      if (err.message.startsWith('HTTP_')) {
        throw err;
      }
      // 네트워크 오류, CORS 차단 등
      throw new Error('NETWORK_ERROR');
    }
  }

  // ===== 공개 API =====

  /**
   * 연결 테스트 (ping)
   * @returns {Promise<object>} { success, message, serverTime? }
   */
  async function testConnection() {
    try {
      const result = await sendAction('ping', {}, 8000);
      if (result && result.success) {
        return {
          success: true,
          message: '서버 연결 성공',
          serverTime: result.serverTime || null
        };
      }
      return { success: false, message: '서버 응답 이상' };
    } catch (err) {
      return {
        success: false,
        message: translateError(err.message)
      };
    }
  }

  /**
   * 저장 요청 전송
   * 결정 #5: student_name은 제외하고 student_id, student_number만 전송
   * 결정 #11: payload_hash를 포함하여 중복/변경 감지
   * 
   * @param {object} payload - {
   *   work_id: string,
   *   date: string (YYYY-MM-DD),
   *   activity_id: string,
   *   activity_title: string,
   *   records: [{ student_id, student_number, completed, completed_at }]
   * }
   * @returns {Promise<object>} { success, request_id, status }
   */
  async function sendSaveRequest(payload) {
    const requestId = generateUUID();
    
    // payload_hash 생성 (records를 정렬하여 일관성 보장)
    const sortedRecords = [...(payload.records || [])].sort((a, b) => 
      a.student_id.localeCompare(b.student_id)
    );
    const hashSource = JSON.stringify({
      work_id: payload.work_id,
      date: payload.date,
      activity_id: payload.activity_id,
      records: sortedRecords
    });
    const payloadHash = simpleHash(hashSource);

    const data = {
      request_id: requestId,
      payload_hash: payloadHash,
      work_id: payload.work_id,
      date: payload.date,
      activity_id: payload.activity_id,
      activity_title: payload.activity_title,
      records: payload.records.map(r => ({
        student_id: r.student_id,
        student_number: r.student_number,
        completed: !!r.completed,
        completed_at: r.completed_at || null
      }))
    };

    try {
      const result = await sendAction('save', data);
      
      if (result && result.success) {
        return {
          success: true,
          request_id: requestId,
          payload_hash: payloadHash,
          status: result.alreadyWritten ? 'ALREADY_WRITTEN' : 'SAVED',
          server_work_id: result.work_id || payload.work_id
        };
      }

      // 서버가 명시적 실패 응답
      if (result && result.error === 'LOCK_FAILED') {
        return {
          success: false,
          request_id: requestId,
          payload_hash: payloadHash,
          status: 'SERVER_ERROR',
          error: 'LOCK_FAILED',
          message: '서버가 다른 요청을 처리 중입니다. 잠시 후 다시 시도하세요.'
        };
      }

      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: 'SERVER_ERROR',
        error: result?.error || 'UNKNOWN',
        message: '서버 응답이 올바르지 않습니다.'
      };
    } catch (err) {
      // 결정 #12: 네트워크 오류/timeout은 불확실 상태로 처리
      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: 'UNCERTAIN',
        error: err.message,
        message: translateError(err.message)
      };
    }
  }

  /**
   * 저장 확인 (verify)
   * 결정 #10: match는 저장로그에 request_id가 있을 때만 true
   * 결정 #11: request_id + payload_hash 모두 일치 시만 인정
   * 
   * @param {string} requestId - 확인할 요청 ID
   * @param {string} payloadHash - 확인할 페이로드 해시
   * @returns {Promise<object>} { success, matched, details }
   */
  async function verifySave(requestId, payloadHash) {
    try {
      const result = await sendAction('verify', {
        request_id: requestId,
        payload_hash: payloadHash
      });

      if (result && result.success) {
        // 결정 #10, #11: 두 값이 모두 일치할 때만 true
        const matched = !!(
          result.found &&
          result.request_id_match &&
          result.hash_match
        );
        return {
          success: true,
          matched: matched,
          details: {
            found: !!result.found,
            request_id_match: !!result.request_id_match,
            hash_match: !!result.hash_match,
            work_id: result.work_id || null,
            saved_at: result.saved_at || null
          }
        };
      }

      return {
        success: false,
        matched: false,
        details: { error: result?.error || 'UNKNOWN' }
      };
    } catch (err) {
      return {
        success: false,
        matched: false,
        details: { error: err.message }
      };
    }
  }

  /**
   * 같은 요청 재시도 (동일 request_id + payload_hash 유지)
   * 결정 #12, #13: 불확실 상태 해소용
   * 서버는 동일 request_id를 감지하여 이력 보관 처리
   */
  async function retrySave(originalPayload, requestId, payloadHash) {
    const data = {
      request_id: requestId,          // 원본 유지
      payload_hash: payloadHash,      // 원본 유지
      work_id: originalPayload.work_id,
      date: originalPayload.date,
      activity_id: originalPayload.activity_id,
      activity_title: originalPayload.activity_title,
      records: originalPayload.records.map(r => ({
        student_id: r.student_id,
        student_number: r.student_number,
        completed: !!r.completed,
        completed_at: r.completed_at || null
      })),
      is_retry: true                  // 서버에 재시도임을 알림
    };

    try {
      const result = await sendAction('save', data);

      if (result && result.success) {
        return {
          success: true,
          request_id: requestId,
          payload_hash: payloadHash,
          status: result.alreadyWritten ? 'ALREADY_WRITTEN' : 'RETRY_SAVED'
        };
      }

      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: 'SERVER_ERROR',
        error: result?.error || 'UNKNOWN',
        message: '재시도 중 서버 오류가 발생했습니다.'
      };
    } catch (err) {
      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: 'UNCERTAIN',
        error: err.message,
        message: translateError(err.message)
      };
    }
  }

  /**
   * 과거 기록 목록 불러오기
   * @param {object} options - { date?, activity_id?, limit? }
   * @returns {Promise<object>} { success, records: [...] }
   */
  async function loadPastRecords(options = {}) {
    try {
      const result = await sendAction('list', {
        date: options.date || null,
        activity_id: options.activity_id || null,
        limit: options.limit || 50
      });

      if (result && result.success) {
        return {
          success: true,
          records: Array.isArray(result.records) ? result.records : []
        };
      }

      return {
        success: false,
        records: [],
        error: result?.error || 'UNKNOWN'
      };
    } catch (err) {
      return {
        success: false,
        records: [],
        error: err.message,
        message: translateError(err.message)
      };
    }
  }

  /**
   * 특정 작업 상세 불러오기
   * @param {string} workId
   * @returns {Promise<object>}
   */
  async function loadWorkDetail(workId) {
    try {
      const result = await sendAction('load', { work_id: workId });

      if (result && result.success) {
        return {
          success: true,
          work: result.work || null
        };
      }

      return {
        success: false,
        work: null,
        error: result?.error || 'NOT_FOUND'
      };
    } catch (err) {
      return {
        success: false,
        work: null,
        error: err.message,
        message: translateError(err.message)
      };
    }
  }

  // ===== 오류 메시지 번역 =====
  function translateError(errCode) {
    const map = {
      'GOOGLE_NOT_CONFIGURED': 'Google 연동 설정이 완료되지 않았습니다. 교사용 화면의 설정에서 웹 앱 주소와 토큰을 입력하세요.',
      'TIMEOUT': '서버 응답이 너무 오래 걸립니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.',
      'NETWORK_ERROR': '서버와 통신할 수 없습니다. 인터넷 연결을 확인하세요.',
      'HTTP_401': '인증에 실패했습니다. 토큰을 다시 확인하세요.',
      'HTTP_403': '접근 권한이 없습니다.',
      'HTTP_404': '서버 주소를 찾을 수 없습니다. 웹 앱 주소를 확인하세요.',
      'HTTP_500': '서버 내부 오류가 발생했습니다.',
      'LOCK_FAILED': '서버가 다른 요청을 처리 중입니다. 잠시 후 다시 시도하세요.'
    };
    return map[errCode] || `알 수 없는 오류 (${errCode})`;
  }

  // ===== 공개 인터페이스 =====
  return {
    getConfig,
    saveConfig,
    isConfigValid,
    testConnection,
    sendSaveRequest,
    verifySave,
    retrySave,
    loadPastRecords,
    loadWorkDetail,
    translateError
  };
})();

// 전역 노출 (teacher.js에서 사용)
if (typeof window !== 'undefined') {
  window.GoogleSync = GoogleSync;
}