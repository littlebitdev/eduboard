// google.js - Google 스프레드시트 연동 모듈
// 버전: 4.0.2 (2026-12-09)
// 의존성: common.js (APP_VERSION, generateUUID, simpleHash)
//
// 요청 본문: 평탄화 + data 보존 이중 구조 (서버가 어느 쪽에서 읽어도 동작)
// 리비전: work_id별 저장 원장을 유지하고, 서버가 버전 충돌을 알리면
//         알려준 rev보다 큰 값으로 같은 request_id를 즉시 재전송합니다.

const GoogleSync = (function() {
  'use strict';

  const CONFIG_KEY = 'eduboard_google_config';
  const REV_KEY = 'eduboard_rev_map';

  /* ---------- 설정 ---------- */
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
    const c = getConfig();
    return !!(c.webAppUrl && c.token);
  }

  /* ---------- 리비전 원장 ---------- */
  function revMap() {
    try {
      const m = JSON.parse(localStorage.getItem(REV_KEY) || '{}');
      return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
    } catch (e) { return {}; }
  }

  function getRev(workId) {
    const v = Number(revMap()[String(workId)]);
    return isFinite(v) && v > 0 ? v : 0;
  }

  function setRev(workId, rev) {
    try {
      const m = revMap(), k = String(workId);
      const cur = Number(m[k]) || 0;
      if (rev > cur) {
        m[k] = rev;
        localStorage.setItem(REV_KEY, JSON.stringify(m));
      }
    } catch (e) {}
  }

  function nextRevision(payload, hint) {
    const local = Number(payload && payload.revision) || 0;
    const saved = Number(payload && payload.saved_revision) || 0;
    const stored = getRev(payload && payload.work_id);
    const known = Number(hint) || 0;
    return Math.max(local, saved, stored, known) + 1;
  }

  /* ---------- 식별자 ---------- */
  function makeRequestId() {
    if (typeof generateUUID === 'function') {
      try { return generateUUID(); } catch (e) {}
    }
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function makeHash(str) {
    if (typeof simpleHash === 'function') {
      try { return simpleHash(str); } catch (e) {}
    }
    const s = String(str == null ? '' : str);
    function fnv(seed) {
      let h = seed >>> 0;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
      }
      return ('00000000' + h.toString(16)).slice(-8);
    }
    return fnv(0x811c9dc5) + fnv(0x01000193);
  }

  /* ---------- 값 정규화 ---------- */
  function toBool(v) {
    if (v === true) return true;
    if (v === false || v == null) return false;
    if (typeof v === 'number') return v !== 0;
    const s = String(v).trim().toLowerCase();
    return s === 'true' || s === 'y' || s === 'yes' || s === '1' ||
           s === 'o' || s === '완료' || s === 'checked';
  }

  function toTime(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v)) return v;
    const p = Date.parse(v);
    return isFinite(p) ? p : null;
  }

  function pick(obj, keys) {
    if (!obj) return null;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (obj[k] != null && obj[k] !== '') return obj[k];
    }
    return null;
  }

  function normalizeResult(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { success: false, error: 'BAD_RESPONSE', message: '서버 응답이 JSON 객체가 아닙니다.' };
    }
    const out = Object.assign({}, raw);
    const explicit = typeof out.success === 'boolean' ? out.success : null;
    const alt = out.ok === true || out.status === 'success' ||
                out.status === 'ok' || out.result === 'success';
    out.success = explicit !== null ? explicit : alt;
    const statusError = (out.status && out.status !== 'success' && out.status !== 'ok') ? out.status : '';
    out.error = out.error || out.err || out.code || statusError || '';
    out.message = out.message || out.msg || out.error || '';
    return out;
  }

  function normalizeRecord(r) {
    if (!r || typeof r !== 'object') return null;
    const sid = pick(r, ['student_id', 'studentId', 'id']);
    const num = pick(r, ['student_number', 'studentNumber', 'number', 'no']);
    if (sid == null && num == null) return null;
    return {
      student_id: String(sid != null ? sid : ''),
      student_number: Number(num) || 0,
      completed: toBool(pick(r, ['completed', 'done', 'is_completed'])),
      completed_at: toTime(pick(r, ['completed_at', 'completedAt', 'changed_at']))
    };
  }

  function normalizeWork(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const recs = Array.isArray(raw.records) ? raw.records
      : Array.isArray(raw.rows) ? raw.rows
      : Array.isArray(raw.items) ? raw.items : [];
    const list = recs.map(normalizeRecord).filter(Boolean);
    const rev = Number(pick(raw, ['revision', 'rev', 'version'])) || 0;
    if (rev > 0) setRev(pick(raw, ['work_id', 'workId', 'id']) || '', rev);
    return {
      work_id: String(pick(raw, ['work_id', 'workId', 'id']) || ''),
      date: pick(raw, ['date', 'work_date', 'workDate']) || '',
      activity_id: String(pick(raw, ['activity_id', 'activityId', 'tab_id']) || ''),
      activity_title: pick(raw, ['activity_title', 'activityTitle', 'title']) || '',
      saved_at: toTime(pick(raw, ['saved_at', 'savedAt', 'updated_at'])),
      revision: rev,
      records: list
    };
  }

  function normalizeSummary(r) {
    if (!r || typeof r !== 'object') return null;
    const wid = pick(r, ['work_id', 'workId', 'id']);
    if (wid == null) return null;
    let done = pick(r, ['done_count', 'doneCount', 'done', 'completed_count']);
    let total = pick(r, ['total_count', 'totalCount', 'total', 'student_count']);
    const recs = Array.isArray(r.records) ? r.records.map(normalizeRecord).filter(Boolean) : null;
    if (recs && recs.length) {
      if (done == null) done = recs.filter(function(x) { return x.completed; }).length;
      if (total == null) total = recs.length;
    }
    const rev = Number(pick(r, ['revision', 'rev', 'version'])) || 0;
    if (rev > 0) setRev(wid, rev);
    return {
      work_id: String(wid),
      date: pick(r, ['date', 'work_date', 'workDate']) || '',
      activity_id: String(pick(r, ['activity_id', 'activityId', 'tab_id']) || ''),
      activity_title: pick(r, ['activity_title', 'activityTitle', 'title']) || '(제목 없음)',
      done_count: done == null ? null : Number(done),
      total_count: total == null ? null : Number(total),
      saved_at: toTime(pick(r, ['saved_at', 'savedAt', 'updated_at'])),
      revision: rev,
      records: recs
    };
  }

  /* ---------- 버전 충돌 판별 ---------- */
  function parseConflict(result) {
    if (!result) return null;
    const msg = String(result.message || '') + ' ' + String(result.error || '');
    const code = String(result.error || '').toUpperCase();
    const codeHit = /CONFLICT|REVISION|VERSION|STALE|OUTDATED/.test(code);
    const msgHit = /최신\s*버전|더\s*최신|버전\s*충돌|revision|rev\s*[:=(]?\s*\d|충돌/i.test(msg);
    if (!codeHit && !msgHit) return null;

    let m = msg.match(/\(\s*rev\s*[:=]?\s*(\d+)\s*\)/i);
    if (!m) m = msg.match(/rev\s*[:=]?\s*(\d+)/i);
    if (!m) m = msg.match(/revision\s*[:=]?\s*(\d+)/i);
    if (!m) m = msg.match(/버전\s*[:=]?\s*(\d+)/);
    if (!m) m = msg.match(/(\d+)/);
    const n = m ? Number(m[1]) : NaN;
    return { serverRev: isFinite(n) ? n : null };
  }

  function isUncertainCode(code) {
    return /LOCK|BUSY|SERVER_ERROR|TIMEOUT|UNAVAILABLE/i.test(String(code || ''));
  }

  /* ---------- 요청 본문 ---------- */
  function buildBody(action, data) {
    const d = (data && typeof data === 'object') ? data : {};
    const body = {};
    Object.keys(d).forEach(function(k) { body[k] = d[k]; });
    body.data = d;
    body.action = action;
    body.token = getConfig().token;
    body.client_version = (typeof APP_VERSION !== 'undefined') ? APP_VERSION : '4.0.2';
    body.timestamp = Date.now();
    return JSON.stringify(body);
  }

  async function sendAction(action, data, timeoutMs) {
    const config = getConfig();
    if (!config.webAppUrl || !config.token) throw new Error('GOOGLE_NOT_CONFIGURED');

    const controller = new AbortController();
    const timeoutId = setTimeout(function() { controller.abort(); }, timeoutMs || 15000);

    try {
      const response = await fetch(config.webAppUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: buildBody(action, data),
        signal: controller.signal,
        redirect: 'follow'
      });
      clearTimeout(timeoutId);
      const text = await response.text();
      if (!response.ok) throw new Error('HTTP_' + response.status);
      let json;
      try { json = JSON.parse(text); }
      catch (e) {
        console.error('[GoogleSync] JSON이 아닌 응답:', text.slice(0, 200));
        throw new Error('BAD_JSON');
      }
      return normalizeResult(json);
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') throw new Error('TIMEOUT');
      if (err.message && err.message.indexOf('HTTP_') === 0) throw err;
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

  /* ---------- 연결 테스트 ---------- */
  async function testConnection() {
    try {
      const result = await sendAction('ping', {}, 8000);
      if (result && result.success) {
        return {
          success: true,
          message: '서버 연결 성공',
          serverTime: pick(result, ['serverTime', 'server_time', 'time'])
        };
      }
      const detail = detailOf(result);
      const lower = detail.toLowerCase();
      if (lower.indexOf('unknown_action') >= 0 || lower.indexOf('unknown action') >= 0 ||
          lower.indexOf('지원하지 않는 action') >= 0) {
        return {
          success: false,
          message: '서버에 ping 기능이 없습니다. Apps Script의 doPost에 ping 분기를 추가하세요.' +
                   (detail ? ' (' + detail + ')' : '')
        };
      }
      return {
        success: false,
        message: '서버가 성공 응답을 주지 않았습니다.' +
                 (detail ? ' 서버 메시지: ' + detail : ' 응답 형식을 확인하세요.')
      };
    } catch (err) {
      return { success: false, message: translateError(err.message) };
    }
  }

  /* ---------- 저장 데이터 ---------- */
  function hashOf(payload) {
    const sorted = (payload.records || []).slice().sort(function(a, b) {
      return String(a.student_id).localeCompare(String(b.student_id));
    }).map(function(r) {
      return {
        student_id: String(r.student_id),
        student_number: Number(r.student_number) || 0,
        completed: !!r.completed,
        completed_at: r.completed_at || null
      };
    });
    return makeHash(JSON.stringify({
      work_id: payload.work_id,
      date: payload.date,
      activity_id: payload.activity_id,
      records: sorted
    }));
  }

  function buildSaveData(payload, requestId, payloadHash, isRetry, revision) {
    const records = (payload.records || []).map(function(r) {
      return {
        student_id: String(r.student_id),
        student_number: Number(r.student_number) || 0,
        completed: !!r.completed,
        completed_at: r.completed_at || null
      };
    });
    const data = {
      request_id: requestId,
      payload_hash: payloadHash,
      work_id: payload.work_id,
      date: payload.date,
      activity_id: payload.activity_id,
      activity_title: payload.activity_title,
      records: records,
      done_count: records.filter(function(r) { return r.completed; }).length,
      total_count: records.length,
      revision: revision,
      rev: revision,
      version: revision,
      base_revision: getRev(payload.work_id),
      saved_revision: Number(payload.saved_revision) || 0
    };
    if (isRetry) data.is_retry = true;
    return data;
  }

  /* ---------- 저장 실행 (버전 충돌 자동 복구) ---------- */
  async function performSave(payload, requestId, payloadHash, isRetry) {
    let hint = 0;
    let last = null;
    let usedRev = 0;

    for (let attempt = 0; attempt < 3; attempt++) {
      usedRev = nextRevision(payload, hint);
      const data = buildSaveData(payload, requestId, payloadHash, isRetry, usedRev);

      let result;
      try {
        result = await sendAction('save', data, 20000);
      } catch (err) {
        return {
          success: false,
          request_id: requestId,
          payload_hash: payloadHash,
          status: 'UNCERTAIN',
          error: err.message,
          message: translateError(err.message),
          revision: usedRev
        };
      }

      if (result && result.success) {
        setRev(payload.work_id, usedRev);
        const already = result.alreadyWritten === true || result.already_written === true;
        return {
          success: true,
          request_id: requestId,
          payload_hash: payloadHash,
          status: already ? 'ALREADY_WRITTEN' : (isRetry ? 'RETRY_SAVED' : 'SAVED'),
          server_work_id: pick(result, ['work_id', 'workId']) || payload.work_id,
          revision: usedRev
        };
      }

      last = result;
      const conflict = parseConflict(result);
      if (conflict && attempt < 2) {
        hint = conflict.serverRev != null
          ? Math.max(hint, conflict.serverRev)
          : Math.max(hint, getRev(payload.work_id) + 1, Date.now());
        continue;
      }
      break;
    }

    const code = String((last && last.error) || 'UNKNOWN');
    return {
      success: false,
      request_id: requestId,
      payload_hash: payloadHash,
      status: isUncertainCode(code) ? 'SERVER_ERROR' : 'FAILED',
      error: code,
      message: (last && last.message) || translateError(code),
      revision: usedRev
    };
  }

  function sendSaveRequest(payload) {
    const requestId = makeRequestId();
    const payloadHash = hashOf(payload);
    return performSave(payload, requestId, payloadHash, false);
  }

  function retrySave(originalPayload, requestId, payloadHash) {
    return performSave(originalPayload, requestId, payloadHash, true);
  }

  /* ---------- 저장 확인 ---------- */
  async function verifySave(requestId, payloadHash) {
    try {
      const result = await sendAction('verify', {
        request_id: requestId,
        payload_hash: payloadHash
      }, 15000);

      if (result && result.success) {
        const found = result.found != null ? toBool(result.found)
          : result.exists != null ? toBool(result.exists)
          : result.log_found != null ? toBool(result.log_found) : null;
        const idMatch = pick(result, ['request_id_match', 'requestIdMatch', 'id_match']);
        const hashMatch = pick(result, ['hash_match', 'hashMatch', 'payload_hash_match']);

        let matched;
        if (idMatch != null && hashMatch != null) {
          matched = toBool(idMatch) && toBool(hashMatch) && (found === null || found);
        } else if (result.matched != null || result.match != null) {
          matched = toBool(result.matched != null ? result.matched : result.match);
        } else if (found === true && hashMatch != null) {
          matched = toBool(hashMatch);
        } else {
          matched = false;
        }

        const wid = pick(result, ['work_id', 'workId']);
        return {
          success: true,
          matched: !!matched,
          details: {
            found: found === null ? !!matched : found,
            request_id_match: idMatch != null ? toBool(idMatch) : !!matched,
            hash_match: hashMatch != null ? toBool(hashMatch) : !!matched,
            work_id: wid != null ? String(wid) : null,
            server_work_id: wid != null ? String(wid) : null,
            saved_at: toTime(pick(result, ['saved_at', 'savedAt']))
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

  /* ---------- 조회 ---------- */
  async function loadPastRecords(options) {
    const opt = options || {};
    try {
      const result = await sendAction('list', {
        date: opt.date || null,
        activity_id: opt.activity_id || null,
        limit: opt.limit || 100
      }, 20000);

      if (result && result.success) {
        const raw = Array.isArray(result.records) ? result.records
          : Array.isArray(result.list) ? result.list
          : Array.isArray(result.items) ? result.items
          : Array.isArray(result.works) ? result.works : [];
        return { success: true, records: raw.map(normalizeSummary).filter(Boolean) };
      }
      return {
        success: false,
        records: [],
        error: (result && result.error) || 'UNKNOWN',
        message: (result && result.message) || ''
      };
    } catch (err) {
      return { success: false, records: [], error: err.message, message: translateError(err.message) };
    }
  }

  async function loadWorkDetail(workId) {
    try {
      const result = await sendAction('load', { work_id: workId }, 20000);
      if (result && result.success) {
        const raw = result.work || result.record ||
          ((pick(result, ['work_id', 'workId']) != null || Array.isArray(result.records)) ? result : null);
        const work = normalizeWork(raw);
        if (work && !work.work_id) work.work_id = String(workId);
        return { success: !!work, work: work };
      }
      return {
        success: false,
        work: null,
        error: (result && result.error) || 'NOT_FOUND',
        message: (result && result.message) || ''
      };
    } catch (err) {
      return { success: false, work: null, error: err.message, message: translateError(err.message) };
    }
  }

  /* ---------- 오류 메시지 ---------- */
  function translateError(errCode) {
    const map = {
      'GOOGLE_NOT_CONFIGURED': 'Google 연동 설정이 완료되지 않았습니다. 웹 앱 주소와 토큰을 입력하세요.',
      'TIMEOUT': '서버 응답이 너무 오래 걸립니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.',
      'NETWORK_ERROR': '서버와 통신할 수 없습니다. 인터넷 연결 또는 웹 앱 배포 설정을 확인하세요.',
      'BAD_JSON': '서버가 JSON이 아닌 응답을 보냈습니다. 웹 앱 주소가 /exec로 끝나는지 확인하세요.',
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
    getConfig: getConfig,
    saveConfig: saveConfig,
    isConfigValid: isConfigValid,
    testConnection: testConnection,
    sendSaveRequest: sendSaveRequest,
    verifySave: verifySave,
    retrySave: retrySave,
    loadPastRecords: loadPastRecords,
    loadWorkDetail: loadWorkDetail,
    translateError: translateError
  };
})();

if (typeof window !== 'undefined') {
  window.GoogleSync = GoogleSync;
}