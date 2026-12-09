// google.js - Google 스프레드시트 연동 모듈
// 버전: 4.0.2 (2026-12-09)
// 역할: Apps Script 서버와의 통신 담당
// 의존성: common.js (APP_VERSION, generateUUID, simpleHash)

const GoogleSync = (function() {
  'use strict';

  const CONFIG_KEY = 'eduboard_google_config';

  function getConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) return { webAppUrl: '', token: '' };
      const cfg = JSON.parse(raw);
      return {
        webAppUrl: String(cfg.webAppUrl || '').trim(),
        token: String(cfg.token || '').trim()
      };
    } catch (e) {
      console.error('[GoogleSync] 설정 로드 실패:', e);
      return { webAppUrl: '', token: '' };
    }
  }

  function saveConfig(config) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({
        webAppUrl: String(config.webAppUrl || '').trim(),
        token: String(config.token || '').trim()
      }));
      return true;
    } catch (e) {
      console.error('[GoogleSync] 설정 저장 실패:', e);
      return false;
    }
  }

  function isConfigValid() {
    const config = getConfig();
    return !!(config.webAppUrl && config.token);
  }

  /**
   * 서버 응답 정규화
   * 기본 계약: { success: true, ... }
   * 호환 허용: { ok: true }, { status: "success" }, { result: "success" }
   * 단, success가 명시적으로 false이면 ok:true로 덮지 않습니다.
   */
  function normalizeResult(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        success: false,
        error: 'BAD_RESPONSE',
        message: '서버 응답이 JSON 객체가 아닙니다.'
      };
    }

    const out = Object.assign({}, raw);

    const explicitSuccess =
      typeof out.success === 'boolean' ? out.success : null;

    const altSuccess =
      out.ok === true ||
      out.status === 'success' ||
      out.status === 'ok' ||
      out.result === 'success';

    out.success = explicitSuccess !== null ? explicitSuccess : altSuccess;

    const statusError =
      out.status && out.status !== 'success' && out.status !== 'ok'
        ? out.status
        : '';

    out.error = out.error || out.err || out.code || statusError || '';
    out.message = out.message || out.msg || out.error || '';

    return out;
  }

  /**
   * 실제 fetch 요청 전송 (공통)
   * 결정 #7: Content-Type을 text/plain으로 고정하여 CORS 프리플라이트 우회
   * 결정 #8: no-cors 금지, 응답 본문을 직접 읽음
   */
  async function sendAction(action, data, timeoutMs = 15000) {
    const config = getConfig();
    if (!config.webAppUrl || !config.token) {
      throw new Error('GOOGLE_NOT_CONFIGURED');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const body = JSON.stringify({
        action: action,
        token: config.token,
        client_version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '4.0.2',
        data: data || {},
        timestamp: Date.now()
      });

      const response = await fetch(config.webAppUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: body,
        signal: controller.signal,
        redirect: 'follow'
      });

      clearTimeout(timeoutId);

      const text = await response.text();

      if (!response.ok) {
        throw new Error('HTTP_' + response.status);
      }

      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        console.error('[GoogleSync] JSON이 아닌 응답:', text.slice(0, 200));
        throw new Error('BAD_JSON');
      }

      return normalizeResult(json);

    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') throw new Error('TIMEOUT');
      if (err.message && err.message.startsWith('HTTP_')) throw err;
      if (err.message === 'BAD_JSON') throw err;
      throw new Error('NETWORK_ERROR');
    }
  }

  function detailOf(result) {
    if (!result) return '';
    const parts = [];
    if (result.error) parts.push(String(result.error));
    if (result.message && result.message !== result.error) parts.push(String(result.message));
    return parts.join(' · ');
  }

  async function testConnection() {
    try {
      const result = await sendAction('ping', {}, 8000);

      if (result && result.success) {
        return {
          success: true,
          message: '서버 연결 성공',
          serverTime: result.serverTime || result.server_time || null
        };
      }

      const detail = detailOf(result);
      const lower = detail.toLowerCase();

      if (lower.includes('unknown_action') || lower.includes('unknown action') || lower.includes('지원하지 않는 action')) {
        return {
          success: false,
          message: '서버에 ping 기능이 없습니다. Apps Script의 doPost에 ping 분기를 추가하거나, 클라이언트를 서버 action 이름에 맞춰야 합니다.' + (detail ? ' (' + detail + ')' : '')
        };
      }

      return {
        success: false,
        message: '서버가 성공 응답을 주지 않았습니다.' + (detail ? ' 서버 메시지: ' + detail : ' 응답 형식이 { success: true }인지 확인하세요.')
      };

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
   * 결정 #11: payload_hash 포함
   */
  async function sendSaveRequest(payload) {
    const requestId = generateUUID();

    const sortedRecords = [...(payload.records || [])].sort((a, b) =>
      String(a.student_id).localeCompare(String(b.student_id))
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
        const already =
          result.alreadyWritten === true ||
          result.already_written === true;

        return {
          success: true,
          request_id: requestId,
          payload_hash: payloadHash,
          status: already ? 'ALREADY_WRITTEN' : 'SAVED',
          server_work_id: result.work_id || payload.work_id
        };
      }

      const code = String((result && result.error) || 'UNKNOWN');
      const message = (result && result.message) || translateError(code);

      // 결정 #12: lock/서버 오류는 불확실 상태, 인증/검증 실패는 확정 실패
      const uncertain = /LOCK|BUSY|SERVER_ERROR|TIMEOUT/i.test(code);

      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: uncertain ? 'SERVER_ERROR' : 'FAILED',
        error: code,
        message: message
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
   * 저장 확인 (verify)
   * 결정 #10, #11: request_id + payload_hash 모두 일치 시만 matched
   */
  async function verifySave(requestId, payloadHash) {
    try {
      const result = await sendAction('verify', {
        request_id: requestId,
        payload_hash: payloadHash
      });

      if (result && result.success) {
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
        details: {
          error: (result && result.error) || 'UNKNOWN',
          message: (result && result.message) || ''
        }
      };

    } catch (err) {
      return {
        success: false,
        matched: false,
        details: { error: err.message, message: translateError(err.message) }
      };
    }
  }

  /**
   * 같은 요청 재시도
   * 결정 #12, #13: 동일 request_id + payload_hash 유지
   */
  async function retrySave(originalPayload, requestId, payloadHash) {
    const data = {
      request_id: requestId,
      payload_hash: payloadHash,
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
      is_retry: true
    };

    try {
      const result = await sendAction('save', data);

      if (result && result.success) {
        const already =
          result.alreadyWritten === true ||
          result.already_written === true;

        return {
          success: true,
          request_id: requestId,
          payload_hash: payloadHash,
          status: already ? 'ALREADY_WRITTEN' : 'RETRY_SAVED'
        };
      }

      const code = String((result && result.error) || 'UNKNOWN');
      const uncertain = /LOCK|BUSY|SERVER_ERROR|TIMEOUT/i.test(code);

      return {
        success: false,
        request_id: requestId,
        payload_hash: payloadHash,
        status: uncertain ? 'SERVER_ERROR' : 'FAILED',
        error: code,
        message: (result && result.message) || '재시도 중 서버 오류가 발생했습니다.'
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

  async function loadPastRecords(options = {}) {
    try {
      const result = await sendAction('list', {
        date: options.date || null,
        activity_id: options.activity_id || null,
        limit: options.limit || 50
      });

      if (result && result.success) {
        const records =
          Array.isArray(result.records) ? result.records :
          Array.isArray(result.list) ? result.list :
          Array.isArray(result.items) ? result.items : [];

        return { success: true, records: records };
      }

      return {
        success: false,
        records: [],
        error: (result && result.error) || 'UNKNOWN',
        message: (result && result.message) || ''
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
        error: (result && result.error) || 'NOT_FOUND',
        message: (result && result.message) || ''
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

  function translateError(errCode) {
    const map = {
      'GOOGLE_NOT_CONFIGURED': 'Google 연동 설정이 완료되지 않았습니다. 교사용 화면의 설정에서 웹 앱 주소와 토큰을 입력하세요.',
      'TIMEOUT': '서버 응답이 너무 오래 걸립니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.',
      'NETWORK_ERROR': '서버와 통신할 수 없습니다. 인터넷 연결 또는 웹 앱 배포 설정을 확인하세요.',
      'BAD_JSON': '서버가 JSON이 아닌 응답을 보냈습니다. 웹 앱 주소가 /exec로 끝나는지, Apps Script가 JSON을 반환하는지 확인하세요.',
      'BAD_RESPONSE': '서버 응답 형식이 올바르지 않습니다.',
      'HTTP_401': '인증에 실패했습니다. 토큰을 다시 확인하세요.',
      'HTTP_403': '접근 권한이 없습니다. 웹 앱 배포 권한과 토큰을 확인하세요.',
      'HTTP_404': '서버 주소를 찾을 수 없습니다. 웹 앱 주소가 /exec로 끝나는지 확인하세요.',
      'HTTP_500': '서버 내부 오류가 발생했습니다. Apps Script 실행 로그를 확인하세요.',
      'LOCK_FAILED': '서버가 다른 요청을 처리 중입니다. 잠시 후 다시 시도하세요.'
    };
    return map[errCode] || ('알 수 없는 오류 (' + errCode + ')');
  }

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

if (typeof window !== 'undefined') {
  window.GoogleSync = GoogleSync;
}