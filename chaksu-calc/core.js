/* River Studio · 착수계 자동화 — 공통 로직 (순수 함수, 브라우저/테스트 공용)
 * 입력: project(용역정보) + rows(참여자 표) + people(직원 상세) + gantt(공정표 공종)
 * 출력: model(집계·검수) 및 buildDoc() 문서 블록 모델(미리보기 HTML·HWPX 공용)
 */
(function (global) {
  'use strict';

  var ROLE_LABEL = { lead: '사업책임기술인', fieldlead: '분야책임기술인', member: '참여기술인' };
  var ROLE_NAME = { lead: '사업책임', fieldlead: '분책', member: '분참' };

  var DEFAULT_GANTT = [
    '▣ 과업 수행',
    '    가. 착수 및 자료수집',
    '    나. 조사·분석',
    '    다. 기본구상 수립',
    '    라. 보고서 작성 및 납품'
  ];

  var GRADE_OPTIONS = ['특급', '고급', '중급', '초급'];

  function str(v) { return v == null ? '' : String(v); }
  function trim(v) { return str(v).replace(/^\s+|\s+$/g, ''); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* ---------- 날짜 ---------- */
  function parseDate(s) {
    if (!s) return null;
    var m = str(s).replace(/^\s+|\s+$/g, '').match(/^(\d{4})\s*[-.\/]\s*(\d{1,2})(?:\s*[-.\/]\s*(\d{1,2}))?/);
    if (!m) {
      m = str(s).replace(/^\s+|\s+$/g, '').match(/^(\d{4})\s*년\s*(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?/);
    }
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = m[3] ? +m[3] : 1;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function dateToUTC(dt) { return Date.UTC(dt.y, dt.m - 1, dt.d); }
  function fmtDot(dt) { return dt ? dt.y + '. ' + pad2(dt.m) + '. ' + pad2(dt.d) + '.' : ''; }
  function fmtDotShort(dt) { return dt ? dt.y + '. ' + pad2(dt.m) + '.' : ''; }
  function fmtKoreanDate(dt) { return dt ? dt.y + ' 년 ' + pad2(dt.m) + ' 월 ' + pad2(dt.d) + ' 일' : ''; }
  function fmtDash(dt) { return dt ? dt.y + '-' + pad2(dt.m) + '-' + pad2(dt.d) : ''; }
  function fmtIsoMonth(dt) { return dt ? dt.y + '.' + pad2(dt.m) : ''; }

  /* ---------- 금액 한글 변환 (일금~원정) ---------- */
  var DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  var SMALL_UNITS = ['', '십', '백', '천'];
  var BIG_UNITS = ['', '만', '억', '조', '경'];

  function fourDigits(n) {
    var out = '';
    for (var pos = 3; pos >= 0; pos--) {
      var d = Math.floor(n / Math.pow(10, pos)) % 10;
      if (d > 0) out += DIGITS[d] + SMALL_UNITS[pos];
    }
    return out;
  }
  function amountToKorean(num) {
    num = Math.floor(Math.abs(Number(num) || 0));
    if (num === 0) return '일금영원정';
    if (num > 99999999999999999) return '일금' + formatComma(num) + '원정';
    var groups = [];
    while (num > 0) { groups.push(num % 10000); num = Math.floor(num / 10000); }
    var out = '';
    for (var i = groups.length - 1; i >= 0; i--) {
      if (groups[i] === 0) continue;
      if (groups[i] === 1 && i === groups.length - 1 && i > 0) {
        // 일억/일조의 '일'은 그대로 표기 (관행)
      }
      out += fourDigits(groups[i]) + BIG_UNITS[i];
    }
    return '일금' + out + '원정';
  }
  function formatComma(num) {
    var s = String(Math.floor(Math.abs(Number(num) || 0)));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function parseAmount(v) {
    var s = str(v).replace(/[^0-9]/g, '');
    if (!s) return 0;
    return Math.min(Number(s), 99999999999999999);
  }

  /* ---------- 한국어 조사 (을/를) ---------- */
  function hasBatchim(ch) {
    if (!ch) return false;
    var c = ch.charCodeAt(0);
    if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 !== 0;
    // 숫자·영문은 관행상 받침 없음 처리
    return false;
  }
  function withJosa(name, withBatchim, withoutBatchim) {
    var n = str(name).replace(/\s+/g, '');
    if (!n) return '';
    return name + (hasBatchim(n.charAt(n.length - 1)) ? withBatchim : withoutBatchim);
  }
  function spacedName(name) {
    return str(name).replace(/\s+/g, '').split('').join(' ');
  }

  /* ---------- 붙여넣기 표 파싱 ---------- */
  function decodeEntities(s) {
    return str(s)
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); })
      .replace(/&amp;/gi, '&');
  }
  function cellHtmlToText(html) {
    var s = str(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    return decodeEntities(s).replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').replace(/^\s+|\s+$/g, '');
  }
  function parseHtmlTable(html) {
    if (!html) return null;
    var tables = str(html).match(/<table[\s\S]*?<\/table>/gi);
    if (!tables || !tables.length) return null;
    // 가장 많은 셀을 가진 표 선택
    var best = null, bestCount = -1;
    tables.forEach(function (t) {
      var c = (t.match(/<t[dh][\s>]/gi) || []).length;
      if (c > bestCount) { bestCount = c; best = t; }
    });
    var trs = best.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    var grid = [];
    var occupied = {};
    trs.forEach(function (tr, ri) {
      if (!grid[ri]) grid[ri] = [];
      var cells = tr.match(/<(t[dh])([^>]*)>([\s\S]*?)<\/\1>/gi) || [];
      var ci = 0;
      cells.forEach(function (cellTag) {
        while (occupied[ri + ':' + ci]) ci++;
        var m = cellTag.match(/^<t[dh]([^>]*)>([\s\S]*)<\/t[dh]>$/i);
        if (!m) return;
        var attrs = m[1] || '';
        var inner = m[2] || '';
        var rsM = attrs.match(/rowspan\s*=\s*["']?(\d+)/i);
        var csM = attrs.match(/colspan\s*=\s*["']?(\d+)/i);
        var rs = rsM ? Math.max(1, Math.min(+rsM[1], 200)) : 1;
        var cs = csM ? Math.max(1, Math.min(+csM[1], 50)) : 1;
        var text = cellHtmlToText(inner).replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
        for (var dr = 0; dr < rs; dr++) {
          if (!grid[ri + dr]) grid[ri + dr] = [];
          for (var dc = 0; dc < cs; dc++) {
            occupied[(ri + dr) + ':' + (ci + dc)] = true;
            grid[ri + dr][ci + dc] = (dr === 0 && dc === 0) ? text : '';
          }
        }
        ci += cs;
      });
    });
    // 빈 행 정리
    grid = grid.filter(function (r) { return r && r.some(function (x) { return trim(x); }); });
    if (!grid.length) return null;
    // 최대 열 수 기준으로 행 패딩
    var maxCols = 0;
    grid.forEach(function (r) { maxCols = Math.max(maxCols, r.length); });
    grid.forEach(function (r) { while (r.length < maxCols) r.push(''); });
    return grid;
  }
  function parseTSV(text) {
    if (!text) return null;
    var raw = str(text).replace(/\r\n?/g, '\n');
    var firstLine = raw.split('\n')[0] || '';
    var delim = firstLine.indexOf('\t') >= 0 ? '\t' : (firstLine.indexOf(',') >= 0 ? ',' : '');
    var grid = [];
    if (delim) {
      // 따옴표로 감싼 칸(줄바꿈 포함)을 지원하는 구분자 파서
      var row = [], field = '', inQ = false;
      for (var i = 0; i < raw.length; i++) {
        var ch = raw.charAt(i);
        if (inQ) {
          if (ch === '"') {
            if (raw.charAt(i + 1) === '"') { field += '"'; i++; }
            else inQ = false;
          } else field += ch;
        } else if (ch === '"' && field === '') {
          inQ = true;
        } else if (ch === delim) {
          row.push(trim(field)); field = '';
        } else if (ch === '\n') {
          row.push(trim(field)); field = '';
          if (row.some(function (x) { return x !== ''; })) grid.push(row);
          row = [];
        } else field += ch;
      }
      row.push(trim(field));
      if (row.some(function (x) { return x !== ''; })) grid.push(row);
    } else {
      raw.split('\n').forEach(function (line) {
        if (!trim(line)) return;
        var parts = line.split(/\s{2,}/);
        grid.push(parts.map(function (p) { return trim(p); }));
      });
    }
    if (!grid.length) return null;
    var maxCols = 0;
    grid.forEach(function (r) { maxCols = Math.max(maxCols, r.length); });
    grid.forEach(function (r) { while (r.length < maxCols) r.push(''); });
    return grid;
  }

  /* ---------- 직원 상세정보 헤더 인식 (2단계·3단계 공용) ---------- */
  var DETAIL_KEY_ORDER = ['name', 'position', 'grade', 'rrn', 'address', 'license', 'licenseNo', 'period', 'note', 'birth', 'licenseDate', 'education', 'career'];
  // 헤더가 없을 때의 표준 열 순서 (위 DETAIL_KEY_ORDER 앞부분)
  var DETAIL_STANDARD_ORDER = ['name', 'position', 'grade', 'rrn', 'address', 'license', 'licenseNo', 'period', 'note', 'birth', 'licenseDate', 'education', 'career'];

  function detailHeaderKey(raw) {
    var s = trim(raw).replace(/\s+/g, '').replace(/[()[\]{}·.\/:：\-_]/g, '');
    if (!s) return '';
    if (/^(성명|이름|참여자명|참여기술자|기술자명|참여자성명|기술인성명|성명이름|이름성명)$/.test(s)) return 'name';
    if (/^(직위|직급|현직위|현직급|직책|직위직급)$/.test(s)) return 'position';
    if (/^(기술등급|등급|기술인등급|참여기술등급)$/.test(s)) return 'grade';
    if (/^(주민등록번호|주민번호|주민등록번호전체|주민번호전체)$/.test(s)) return 'rrn';
    if (/^(현주소|주소|자택주소|거주지|거소|자택)$/.test(s)) return 'address';
    if (/^(자격증및등록번호|자격증및면허번호|자격증등록번호|자격증및자격번호|기술면허종별및번호|기술면허종별등록번호|면허종별및번호)$/.test(s)) return 'licenseCombined';
    if (/^(등록번호|자격번호|면허번호|기술면허번호|자격등록번호|자격증번호|기술면허등록번호)$/.test(s)) return 'licenseNo';
    if (/^(자격증|기술면허|면허종별|기술면허종별|자격종목|자격증종목|종목|자격명|기술자격|자격증및종목|면허종류)$/.test(s)) return 'license';
    if (/^(참여기간|수행기간|참여기간착수준공|참여기간착수일준공일|과업기간)$/.test(s)) return 'period';
    if (/^(비고|기타|특이사항|비고란)$/.test(s)) return 'note';
    if (/^(생년월일|생일)$/.test(s)) return 'birth';
    if (/^(자격취득일|취득일|취득년월일|자격취득일자|면허취득일|자격득득일)$/.test(s)) return 'licenseDate';
    if (/^(학력|학력사항)$/.test(s)) return 'education';
    if (/^(경력|경력사항)$/.test(s)) return 'career';
    if (/^(책임분야|분야|참여분야|기술분야)$/.test(s)) return 'field';
    if (/^(참여업무|업무|참여직무)$/.test(s)) return 'role';
    if (/^(역할|참여구분|구분|참여역할|역할구분)$/.test(s)) return 'role';
    return '';
  }
  function normalizeGrade(v) {
    var g = trim(v);
    if (!g) return '';
    var c = g.replace(/\s+/g, '');
    if (/^(특급|고급|중급|초급)기술인$/.test(c)) return c.replace('기술인', '');
    return g;
  }
  // '토목기사 00000000000A' / '토목기사\n00000000000A' / '토목기사(00000000000A)' → ['토목기사', '00000000000A']
  function splitLicenseCombined(value) {
    var s = trim(value);
    if (!s || s === '-') return ['', ''];
    var lines = s.replace(/\r/g, '').split('\n').map(function (x) { return trim(x); }).filter(function (x) { return x.length > 0; });
    if (lines.length >= 2) {
      var last = lines[lines.length - 1];
      if (/^[A-Za-z0-9][A-Za-z0-9\-]{2,}$/.test(last) && /[0-9]/.test(last)) {
        return [lines.slice(0, -1).join(' '), last];
      }
      return [lines.join(' '), ''];
    }
    var single = lines[0] || s;
    var m2 = single.match(/^(.*?)\s*[\(\[]\s*([A-Za-z0-9][A-Za-z0-9\-]{2,})\s*[\)\]]\s*$/);
    if (m2 && /[0-9]/.test(m2[2]) && trim(m2[1])) return [trim(m2[1]), trim(m2[2])];
    var m = single.match(/^(.*?)[\s\/,，]+([A-Za-z0-9][A-Za-z0-9\-]{2,})\s*$/);
    if (m && /[0-9]/.test(m[2]) && trim(m[1])) return [trim(m[1]).replace(/[,，]$/, ''), trim(m[2])];
    return [single, ''];
  }
  function detailFromRowCells(getVal) {
    var rec = {
      name: trim(getVal('name')), position: trim(getVal('position')), grade: normalizeGrade(getVal('grade')),
      rrn: trim(getVal('rrn')), address: trim(getVal('address')), license: trim(getVal('license')),
      licenseNo: trim(getVal('licenseNo')), period: trim(getVal('period')), note: trim(getVal('note')),
      birth: trim(getVal('birth')), licenseDate: trim(getVal('licenseDate')),
      education: trim(getVal('education')), career: trim(getVal('career')),
      field: trim(getVal('field')), roleText: trim(getVal('role'))
    };
    var comb = trim(getVal('licenseCombined'));
    if (comb) {
      var sp = splitLicenseCombined(comb);
      if (!rec.license) rec.license = sp[0];
      if (!rec.licenseNo) rec.licenseNo = sp[1];
    }
    if (rec.license && !rec.licenseNo) {
      var sp2 = splitLicenseCombined(rec.license);
      if (sp2[1]) { rec.license = sp2[0]; rec.licenseNo = sp2[1]; }
    }
    return rec;
  }
  function hasAnyDetailValue(rec) {
    return !!(rec && (rec.position || rec.grade || rec.rrn || rec.address || rec.license || rec.licenseNo || rec.period || rec.note || rec.birth || rec.licenseDate || rec.education || rec.career));
  }

  /* ---------- 격자 → 참여자 행 (2단계 명단 붙여넣기) ---------- */
  function mapGridToRows(grid) {
    if (!grid || !grid.length) return [];
    var headerIdx = -1;
    for (var i = 0; i < Math.min(grid.length, 3); i++) {
      var joined = grid[i].join(' ');
      if (/책임분야|분야|성명|이름|비고|참여업무|직위|직급|기술등급|주민등록번호|주민번호|자격증|등록번호|참여기간|생년월일/.test(joined) && !/^[\s]*$/.test(joined)) { headerIdx = i; break; }
    }
    var fIdx = 0, nIdx = 1, noteIdx = 2, roleIdx = -1;
    var colMap = {};
    if (headerIdx >= 0) {
      var hdr = grid[headerIdx];
      fIdx = -1; nIdx = -1; noteIdx = -1;
      for (var c = 0; c < hdr.length; c++) {
        var h = trim(hdr[c]);
        if (!h) continue;
        if (/책임분야|분야/.test(h) && colMap.field == null) { colMap.field = c; fIdx = c; }
        if (/성명|이름/.test(h) && colMap.name == null) { colMap.name = c; nIdx = c; }
        if (/비고/.test(h) && colMap.note == null) { colMap.note = c; noteIdx = c; }
        var k = detailHeaderKey(h);
        if (k && colMap[k] == null) colMap[k] = c;
        if (k === 'role' && roleIdx < 0) roleIdx = c;
      }
      if (fIdx < 0) fIdx = 0;
      if (nIdx < 0) nIdx = 1;
      if (noteIdx < 0) noteIdx = -1;
      if (colMap.note != null && colMap.role == null) roleIdx = colMap.note;
    } else {
      colMap.field = 0; colMap.name = 1; colMap.note = 2;
    }
    var rows = [];
    var lastField = '';
    var start = headerIdx >= 0 ? headerIdx + 1 : 0;
    function cell(line, idx) { return (idx >= 0 && idx < line.length) ? trim(line[idx]) : ''; }
    for (var r = start; r < grid.length; r++) {
      var line = grid[r];
      var field = cell(line, fIdx);
      var name = cell(line, nIdx).replace(/\s+/g, ' ');
      var note = cell(line, noteIdx);
      var roleText = cell(line, roleIdx);
      if (!name && !field) continue;
      if (!name) continue;
      var role = 'member';
      var hay = field + ' ' + note + ' ' + roleText;
      if (/사업책임/.test(hay)) role = 'lead';
      else if (/분책|직무분야|분야책임|책임기술인/.test(hay)) role = 'fieldlead';
      else if (/분참|참여기술인/.test(hay)) role = 'member';
      if (role === 'lead') {
        // 사업책임 행의 분야 칸은 원본 서식처럼 비워 두되, 빈 칸 상속을 위해 기억해 둔다.
        if (field) lastField = field;
        field = '';
      } else {
        if (!field) field = lastField;
        else lastField = field;
      }
      var rowObj = { field: field, name: name, role: role };
      if (headerIdx >= 0) {
        var rec = detailFromRowCells(function (k) { var ci = colMap[k]; return cell(line, ci == null ? -1 : ci); });
        // 2단계 표의 '비고'는 역할 표시(분책·분참 등)일 때가 많아 그런 값은 메모로 옮기지 않는다.
        if (rec.note && /사업책임|분책|분참|책임기술인|참여기술인|직무분야/.test(rec.note)) rec.note = '';
        if (hasAnyDetailValue(rec)) rowObj.detail = rec;
      }
      rows.push(rowObj);
    }
    return rows;
  }

  /* ---------- 격자 → 직원 상세정보 (3단계 상세정보 표 붙여넣기) ---------- */
  function parseDetailGrid(grid) {
    if (!grid || !grid.length) return { records: [], hasHeader: false, headers: [] };
    var headerIdx = -1, colMap = {};
    for (var i = 0; i < Math.min(grid.length, 2); i++) {
      var m = {}; var cnt = 0;
      grid[i].forEach(function (cellText, ci) {
        var k = detailHeaderKey(cellText);
        if (k && m[k] == null) { m[k] = ci; cnt++; }
      });
      if (cnt >= 2 || (cnt >= 1 && m.name != null && (m.rrn != null || m.license != null || m.licenseNo != null || m.licenseCombined != null || m.address != null || m.grade != null || m.position != null))) {
        headerIdx = i; colMap = m; break;
      }
    }
    var hasHeader = headerIdx >= 0;
    if (!hasHeader) {
      colMap = {};
      DETAIL_STANDARD_ORDER.forEach(function (k, idx) { colMap[k] = idx; });
    }
    var start = hasHeader ? headerIdx + 1 : 0;
    var records = [];
    for (var r = start; r < grid.length; r++) {
      var line = grid[r] || [];
      var rec = detailFromRowCells(function (k) { var ci = colMap[k]; return (ci != null && ci < line.length) ? trim(line[ci]) : ''; });
      if (!rec.name) continue;
      rec.name = rec.name.replace(/\s+/g, ' ').trim();
      records.push(rec);
    }
    return { records: records, hasHeader: hasHeader, headers: hasHeader ? grid[headerIdx] : [] };
  }

  function normPersonName(s) { return trim(s).replace(/\s+/g, ''); }
  var DETAIL_APPLY_KEYS = ['position', 'grade', 'rrn', 'address', 'license', 'licenseNo', 'period', 'note', 'birth', 'licenseDate', 'education', 'career'];

  // 상세정보 레코드를 2단계 명단(성명 기준, 공백 무시)과 매칭해 state.people에 채운다.
  function applyDetailRecords(state, records) {
    var byNorm = {};
    (state.rows || []).forEach(function (row) {
      var k = normPersonName(row.name);
      if (k && !byNorm[k]) byNorm[k] = row;
    });
    var matchedMap = {}, matched = [], unmatchedRecs = [], unmatchedMap = {}, updatedFields = 0;
    (records || []).forEach(function (rec) {
      var k = normPersonName(rec.name);
      if (!k) return;
      var row = byNorm[k];
      if (!row) {
        if (!unmatchedMap[k]) { unmatchedMap[k] = rec; unmatchedRecs.push(rec); }
        else {
          // 같은 이름의 뒤쪽 행에서 빈 항목만 보충
          var prev = unmatchedMap[k];
          DETAIL_APPLY_KEYS.forEach(function (f) { if (!prev[f] && rec[f]) prev[f] = rec[f]; });
        }
        return;
      }
      var key = trim(row.name).replace(/\s+/g, ' ');
      var d = state.people[key];
      if (!d) d = state.people[key] = {};
      var cnt = 0;
      DETAIL_APPLY_KEYS.forEach(function (f) {
        var v = rec[f] != null ? trim(rec[f]) : '';
        if (v) { d[f] = v; cnt++; }
      });
      updatedFields += cnt;
      if (!matchedMap[key]) { matchedMap[key] = true; matched.push({ name: key, fields: cnt }); }
      else { matched.forEach(function (mm) { if (mm.name === key) mm.fields += cnt; }); }
    });
    return { matched: matched, matchedMap: matchedMap, unmatched: unmatchedRecs, updatedFields: updatedFields };
  }

  // 명단에 없는 직원을 참여자(기본: 분참)로 추가하고 상세정보를 채운다.
  function addUnmatchedRecords(state, records) {
    var added = [];
    (records || []).forEach(function (rec) {
      var nm = trim(rec.name).replace(/\s+/g, ' ');
      if (!nm) return;
      var role = 'member';
      var hay = (rec.field || '') + ' ' + (rec.roleText || '') + ' ' + (rec.note || '');
      if (/사업책임/.test(hay)) role = 'lead';
      else if (/분책|직무분야|분야책임|책임기술인/.test(hay)) role = 'fieldlead';
      var field = trim(rec.field);
      if (role === 'lead') field = '';
      state.rows.push({ field: field, name: nm, role: role });
      var d = state.people[nm];
      if (!d) d = state.people[nm] = {};
      DETAIL_APPLY_KEYS.forEach(function (f) { if (rec[f] != null && trim(rec[f])) d[f] = trim(rec[f]); });
      added.push(nm);
    });
    return added;
  }

  /* ---------- 모델 ---------- */
  function gradeTitle(grade) {
    var g = trim(grade);
    if (!g) return '';
    if (/기술인$/.test(g)) return g;
    return g + '기술인';
  }
  function roleLabel(role) { return ROLE_LABEL[role] || ROLE_LABEL.member; }

  function splitDetailLines(text) {
    return str(text).replace(/\r\n?/g, '\n').split('\n')
      .map(function (l) { return trim(l); })
      .filter(function (l) { return l.length > 0; });
  }

  function buildModel(state) {
    state = state || {};
    var project = Object.assign({
      projectName: '', client: '', companyName: '', ceoName: '', companyAddress: '',
      contractAmount: '', contractDate: '', startDate: '', endDate: '', submitDate: ''
    }, state.project || {});
    var peopleMap = state.people || {};
    var rawRows = (state.rows || []).filter(function (r) { return r && trim(r.name); });

    // 행 정규화 + 분야 그룹핑
    var groups = [];
    var groupByName = {};
    var rows = [];
    var leadRow = null;
    var lastGroup = null;
    rawRows.forEach(function (raw, idx) {
      var r = { field: trim(raw.field), name: trim(raw.name).replace(/\s+/g, ' '), role: raw.role || 'member', idx: idx };
      if (r.role !== 'lead' && r.role !== 'fieldlead' && r.role !== 'member') r.role = 'member';
      if (r.role === 'lead') {
        if (!leadRow) { leadRow = r; r.effField = ''; } else { r.role = 'fieldlead'; }
      }
      if (r.role !== 'lead') {
        if (!r.field) r.field = lastGroup ? lastGroup.name : '미지정 분야';
        r.effField = r.field;
        var g = groupByName[r.field];
        if (!g) {
          g = { name: r.field, rows: [], leads: [], members: [] };
          groupByName[r.field] = g;
          groups.push(g);
        }
        g.rows.push(r);
        if (r.role === 'fieldlead') g.leads.push(r); else g.members.push(r);
        lastGroup = g;
      }
      rows.push(r);
    });

    function personView(row) {
      var d = peopleMap[row.name] || {};
      var g = gradeTitle(d.grade);
      return {
        name: row.name,
        role: row.role,
        roleName: ROLE_NAME[row.role] || ROLE_NAME.member,
        roleLabel: roleLabel(row.role),
        field: row.effField || '',
        position: trim(d.position),
        grade: trim(d.grade),
        gradeLabel: g,
        rrn: trim(d.rrn),
        address: trim(d.address),
        license: trim(d.license),
        licenseNo: trim(d.licenseNo),
        period: trim(d.period),
        note: trim(d.note),
        birth: trim(d.birth),
        education: trim(d.education),
        career: trim(d.career),
        licenseDate: trim(d.licenseDate),
        raw: d
      };
    }

    var lead = leadRow ? personView(leadRow) : null;
    var fieldGroups = groups.map(function (g) {
      return {
        name: g.name,
        rows: g.rows,
        leads: g.leads.map(personView),
        lead: g.leads.length ? personView(g.leads[0]) : null,
        members: g.members.map(personView),
        views: g.rows.map(personView)
      };
    });

    // 날짜
    var contractDate = parseDate(project.contractDate);
    var startDate = parseDate(project.startDate);
    var endDate = parseDate(project.endDate);
    var submitDate = parseDate(project.submitDate);
    var defaultPeriod = (startDate && endDate) ? (fmtDot(startDate) + ' ~ ' + fmtDot(endDate)) : '';
    var coverMonth = fmtDotShort(submitDate || startDate || contractDate);

    // 금액
    var amount = parseAmount(project.contractAmount);
    var amountKor = amountToKorean(amount);
    var amountComma = formatComma(amount);

    // 개월 열 (착수월~준공월 포함)
    var months = [];
    if (startDate && endDate && dateToUTC(startDate) <= dateToUTC(endDate)) {
      var y = startDate.y, mo = startDate.m, guard = 0;
      while (guard < 60) {
        months.push({ label: (months.length + 1) + '개월', ym: y + '.' + pad2(mo) });
        if (y === endDate.y && mo === endDate.m) break;
        mo++; if (mo > 12) { mo = 1; y++; }
        guard++;
      }
    }
    if (!months.length) months = [{ label: '1개월', ym: '' }];

    // 집계
    var fieldLeadCount = rows.filter(function (r) { return r.role === 'fieldlead'; }).length;
    var totalPeople = rows.length;
    var fieldCount = fieldGroups.length;
    var seonimCopies = 1 + fieldLeadCount;
    var certCopies = 1 + fieldLeadCount;
    var careerCopies = 1; // 경력증명서 1부(사책)

    var counts = {
      totalPeople: totalPeople,
      fieldCount: fieldCount,
      fieldLeadCount: fieldLeadCount,
      seonimCopies: seonimCopies,
      certCopies: certCopies,
      careerCopies: careerCopies,
      resignCopies: certCopies
    };

    // 검수 경고
    var warnings = [];
    function addWarn(level, code, text) { warnings.push({ level: level, code: code, text: text }); }

    if (startDate && endDate && dateToUTC(startDate) > dateToUTC(endDate)) {
      addWarn('error', 'date-order', '착수일이 준공(예정)일보다 늦습니다. 날짜를 확인하세요.');
    }
    if (!project.projectName) addWarn('warn', 'project-name', '용역명이 입력되지 않았습니다.');
    if (!project.client) addWarn('warn', 'client', '발주처(○○시장 등)가 입력되지 않았습니다.');
    if (!project.companyName) addWarn('warn', 'company', '회사명이 입력되지 않았습니다.');
    if (!project.ceoName) addWarn('warn', 'ceo', '대표이사 성명이 입력되지 않았습니다.');
    if (!startDate) addWarn('warn', 'start-date', '착수년월일이 입력되지 않았습니다.');
    if (!endDate) addWarn('warn', 'end-date', '준공(예정)년월일이 입력되지 않았습니다.');
    if (!amount) addWarn('warn', 'amount', '계약금액이 입력되지 않았습니다.');
    if (!lead) addWarn('warn', 'no-lead', "사업책임기술인이 지정되지 않았습니다. 참여자 표의 역할을 '사업책임'으로 지정하세요.");
    fieldGroups.forEach(function (g) {
      if (!g.lead) addWarn('warn', 'no-fieldlead', "'" + g.name + "' 분야의 책임기술인(분책)이 없습니다.");
    });
    var reqFields = [
      ['address', '현 주소'],
      ['license', '자격증 종목'],
      ['licenseNo', '자격증 등록번호'],
      ['rrn', '주민등록번호']
    ];
    function checkRequired(pv) {
      if (!pv || (pv.role !== 'lead' && pv.role !== 'fieldlead')) return;
      reqFields.forEach(function (f) {
        if (!pv[f[0]]) addWarn('warn', 'missing-' + f[0], pv.roleLabel + ' ' + pv.name + ': ' + f[1] + ' 미입력');
      });
    }
    if (lead) checkRequired(lead);
    fieldGroups.forEach(function (g) { if (g.lead) checkRequired(g.lead); });

    var memberMissingRrn = 0;
    var allViews = (lead ? [lead] : []).concat([].concat.apply([], fieldGroups.map(function (g) { return g.views; })));
    allViews.forEach(function (pv) {
      if (pv.role === 'member' && !pv.rrn) memberMissingRrn++;
    });
    if (memberMissingRrn > 0) {
      addWarn('info', 'member-rrn', '참여기술인 ' + memberMissingRrn + '명의 주민등록번호가 비어 있습니다.');
    }
    var errors = warnings.filter(function (w) { return w.level === 'error'; });
    var warns = warnings.filter(function (w) { return w.level === 'warn'; });
    var infos = warnings.filter(function (w) { return w.level === 'info'; });

    // 공정표 공종
    var ganttLines = splitDetailLines(state.gantt);
    if (!ganttLines.length) ganttLines = DEFAULT_GANTT.slice();

    var model = {
      project: project,
      rows: rows,
      lead: lead,
      groups: fieldGroups,
      counts: counts,
      warnings: warnings,
      errors: errors,
      warns: warns,
      infos: infos,
      ok: errors.length === 0 && warns.length === 0,
      contractDate: contractDate,
      startDate: startDate,
      endDate: endDate,
      submitDate: submitDate,
      defaultPeriod: defaultPeriod,
      coverMonth: coverMonth,
      amount: amount,
      amountKor: amountKor,
      amountComma: amountComma,
      months: months,
      ganttLines: ganttLines,
      periodOf: function (pv) { return pv.period || defaultPeriod; }
    };
    return model;
  }

  /* ---------- 문서 블록 모델 ---------- */
  // 블록 모양 이름은 hwpx.js의 STYLE 표·style.css의 .s-* 클래스와 같다.
  // 표: { t:'table', cols:[열너비 HWPUNIT], w:표 전체 너비 HWPUNIT, rows:[{h:행높이 HWPUNIT, cells:[셀]}],
  //       bf:'none'|'box'|undefined, thBf:'F1'|'EA', inM:[l,r,t,b], outM:[l,r,t,b], pa:문단모양 }
  // 셀: { x:글자, ch:글자모양, p:문단모양, cs:열병합, rs:행병합, a:'l'|'r'|'c', hd:머리셀, bf:테두리이름 }

  function buildDoc(state) {
    var m = buildModel(state);
    var p = m.project;
    var pages = [];

    function addPage(id, label, sec, blocks, extra) {
      var pg = { id: id, label: label, sec: sec, blocks: blocks };
      if (extra) Object.assign(pg, extra);
      pages.push(pg);
      return pg;
    }
    function P(s, text, extra) { return Object.assign({ t: 'p', s: s, text: str(text) }, extra || {}); }
    function B(size) { return { t: 'p', s: 'blank', size: size || 12 }; }
    function C(x, o) { return Object.assign({ x: str(x) }, o || {}); }
    function T(cols, rows, o) { return Object.assign({ t: 'table', cols: cols, rows: rows }, o || {}); }

    var projectName = p.projectName || '';
    var client = p.client || '';
    var companyName = p.companyName || '';
    var ceoName = p.ceoName || '';
    var companyAddress = p.companyAddress || '';

    function splitCorp(name) {
      var s = trim(name);
      var mm = s.match(/^\(주\)\s*(.*)$/);
      if (mm) return ['㈜', mm[1]];
      mm = s.match(/^㈜\s*(.*)$/);
      if (mm) return ['㈜', mm[1]];
      mm = s.match(/^주식회사\s*(.*)$/);
      if (mm) return ['주식회사', mm[1]];
      return ['', s];
    }

    // 서명부 오른쪽 회사 블록 — 테두리 없는 3행 표 (주소 / ㈜+회사명 / 대표이사+성명)
    function companyBlock() {
      if (!companyAddress && !companyName && !ceoName) return [];
      var corp = splitCorp(companyName);
      var rows = [
        { h: 3080, cells: [C(companyAddress || '', { cs: 3, ch: 'signLabel', p: 'tc200' })] },
        { h: 2231, cells: [C(corp[0], { ch: 'signLabel', p: 'tc200' }), C(corp[1], { cs: 2, ch: 'signLabel', p: 'tc200' })] },
        { h: 2231, cells: [C('대 표 이 사', { cs: 2, ch: 'signLabel', p: 'tc200' }), C(spacedName(ceoName), { ch: 'signLabel', p: 'tc200' })] }
      ];
      return [T([14010, 5094, 13411], rows, { w: 32515, bf: 'none', pa: 'right160', inM: [141, 141, 141, 141], outM: [140, 140, 140, 140] })];
    }
    function clientLine() {
      return P('client', client ? client + ' 귀하' : '귀하');
    }

    /* 1. 표지 */
    function coverNameLines(name) {
      var s = trim(name);
      if (!s) return '(용역명을 입력하세요)';
      if (s.length <= 16) return s;
      // 원본 표지처럼 두 줄로 나눈다: 쉼표 뒤 또는 가운데 가까운 공백에서 줄바꿈
      var mid = Math.floor(s.length / 2);
      var cut = -1, comma = s.indexOf(', ');
      if (comma > 3 && comma < s.length - 4) cut = comma + 2;
      else {
        var best = 1e9;
        for (var i = 0; i < s.length; i++) {
          if (s.charAt(i) !== ' ') continue;
          var d = Math.abs(i - mid);
          if (i > 2 && i < s.length - 3 && d < best) { best = d; cut = i + 1; }
        }
      }
      if (cut < 0) return s;
      return s.slice(0, cut).replace(/\s+$/, '') + '\n' + s.slice(cut).replace(/^\s+/, '');
    }
    addPage('cover', '표지', 'cover', [
      B(12),
      P('coverProject', coverNameLines(projectName)),
      P('coverTitle', '착  수  계'),
      B(52), B(52), B(52), B(40),
      P('coverDate', m.coverMonth ? m.coverMonth : '(제출 연월)'),
      B(60), B(60)
    ]);

    /* 2. 목차 */
    var tocBlocks = [
      B(45),
      T([1], [
        { h: 414, cells: [C('', { bf: 'barCC', ch: 'blk2', p: 'tc100' })] },
        { h: 3152, cells: [C('목     차', { ch: 'tocTitle', p: 'tc160' })] },
        { h: 414, cells: [C('', { bf: 'barCC_B', ch: 'blk2', p: 'tc100' })] }
      ], { w: 14493, bf: 'none', pa: 'center160', inM: [140, 140, 140, 140], outM: [140, 140, 140, 140] }),
      B(28),
      P('tocMain', '■ 참여기술자 조직표'),
      P('tocMain', '1. 착수계'),
      P('tocMain', '2. 선임계'),
      P('tocSub', '- 사업 책임기술인 선임계'),
      P('tocSub', '- 분야별 책임기술인 선임계')
    ];
    m.groups.forEach(function (g) { tocBlocks.push(P('tocField', '* ' + g.name)); });
    tocBlocks.push(P('tocMain', '3. 보안각서'));
    tocBlocks.push(P('tocMain', '4. 과업참여자 명단'));
    tocBlocks.push(P('tocMain', '5. 예정공정표'));
    tocBlocks.push(P('tocMain', '6. 설계내역서'));
    addPage('toc', '목차', 'toc', tocBlocks);

    /* 3. 과업수행조직표 */
    var orgBlocks = [P('docTitle', '〈과업수행조직표〉'), B(50)];
    var ng = m.groups.length;
    if (ng) {
      var orgCols = [];
      for (var gi0 = 0; gi0 < ng; gi0++) {
        if (gi0 < ng - 1) orgCols.push(3059, 3059, 500);
        else orgCols.push(3059, 46059 - (ng - 1) * 6618 - 3059);
      }
      var orgNCols = orgCols.length;
      var orgRows = [];
      // 사업책임기술인 머리 상자
      orgRows.push({ h: 2268, cells: [C('사업책임기술인', { cs: orgNCols, ch: 'orgTh', hd: true, bf: 'box40', p: 'tc160' })] });
      var cw = Math.max(1, Math.floor(orgNCols / 4));
      var startCol = Math.max(0, Math.floor((orgNCols - 2 * cw) / 2));
      var endCol = orgNCols - startCol - 2 * cw;
      if (m.lead) {
        var leadCells = [];
        if (startCol > 0) leadCells.push(C('', { cs: startCol, ch: 'orgTd', bf: 'none', p: 'tc160' }));
        leadCells.push(C(m.lead.gradeLabel || '', { cs: cw, ch: 'orgTd', bf: 'box40', p: 'tc160' }));
        leadCells.push(C(m.lead.name, { cs: cw, ch: 'orgTd', bf: 'box40', p: 'tc160' }));
        if (endCol > 0) leadCells.push(C('', { cs: endCol, ch: 'orgTd', bf: 'none', p: 'tc160' }));
        orgRows.push({ h: 2268, cells: leadCells });
      } else {
        orgRows.push({ h: 2268, cells: [C('사업책임기술인 미지정', { cs: orgNCols, ch: 'orgTd', bf: 'box40', p: 'tc160' })] });
      }
      // 분야별 책임기술인 상자
      var fhCells = [];
      m.groups.forEach(function (g, gi) {
        var label = C(g.name + '분야\n책임기술인', { cs: 2, ch: 'orgTdB', hd: true, bf: 'box40', p: 'tc160' });
        fhCells.push(label);
        if (gi < ng - 1) fhCells.push(C('', { cs: 1, ch: 'orgTd', bf: 'none', p: 'tc160' }));
      });
      orgRows.push({ h: 3402, cells: fhCells });
      // 분야 책임기술자 (등급 | 성명)
      var flCells = [];
      m.groups.forEach(function (g, gi) {
        var pv = g.lead;
        flCells.push(C(pv ? spacedGrade(pv.grade) : '', { ch: 'orgTd', bf: 'grid12', p: 'tc160' }));
        flCells.push(C(pv ? pv.name : '', { ch: 'orgTd', bf: 'grid12', p: 'tc160' }));
        if (gi < ng - 1) flCells.push(C('', { cs: 1, ch: 'orgTd', bf: 'none', p: 'tc160' }));
      });
      orgRows.push({ h: 3402, cells: flCells });
      // 참여기술인 머리
      var mhCells = [];
      m.groups.forEach(function (g, gi) {
        mhCells.push(C('참여기술인', { cs: 2, ch: 'orgTdB', hd: true, bf: 'box40', p: 'tc160' }));
        if (gi < ng - 1) mhCells.push(C('', { cs: 1, ch: 'orgTd', bf: 'none', p: 'tc160' }));
      });
      orgRows.push({ h: 2268, cells: mhCells });
      // 참여기술인 행
      var maxM = 0;
      m.groups.forEach(function (g) { maxM = Math.max(maxM, g.members.length); });
      for (var mi = 0; mi < maxM; mi++) {
        var mcells = [];
        m.groups.forEach(function (g, gi) {
          var pv = g.members[mi];
          mcells.push(C(pv ? spacedGrade(pv.grade) : '', { ch: 'orgTd', bf: 'grid12', p: 'tc160' }));
          mcells.push(C(pv ? pv.name : '', { ch: 'orgTd', bf: 'grid12', p: 'tc160' }));
          if (gi < ng - 1) mcells.push(C('', { cs: 1, ch: 'orgTd', bf: 'none', p: 'tc160' }));
        });
        orgRows.push({ h: 2835, cells: mcells });
      }
      orgBlocks.push(T(orgCols, orgRows, { w: 46059, inM: [120, 120, 141, 141], outM: [0, 0, 0, 0] }));
    } else {
      orgBlocks.push(P('body', '참여자 명단을 입력하면 분야별 조직표가 자동으로 만들어집니다.'));
    }
    addPage('org', '조직표', 'org', orgBlocks);

    /* 4. 착수계 */
    addPage('chaksu-div', '1. 착수계', 'chaksu', [P('divider', '1. 착  수  계')]);
    var ckBlocks = [
      B(48),
      T([35561, 8776, 2153], [
        { h: 2278, cells: [C('', { bf: 'none', ch: 'td10', p: 'tc160' }), C('감독관 경유', { bf: 'box40', ch: 'boxTitle', p: 'tc160' }), C('', { bf: 'none', ch: 'td10', p: 'tc160' })] },
        { h: 3185, cells: [C('', { bf: 'none', ch: 'td10', p: 'tc160' }), C('', { bf: 'box40', ch: 'td10', p: 'tc160' }), C('', { bf: 'none', ch: 'td10', p: 'tc160' })] }
      ], { w: 46490, bf: 'none', inM: [140, 140, 141, 141], outM: [140, 140, 140, 140] }),
      P('docTitle', '착     수     계'),
      B(60),
      P('formB', '용  역  명 : ' + projectName),
      P('formB', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'),
      P('formB', '계약년월일 : ' + fmtKoreanDate(m.contractDate)),
      P('formB', '착수년월일 : ' + fmtKoreanDate(m.startDate)),
      P('formB', '준공(예정)년월일 : ' + fmtKoreanDate(m.endDate)),
      B(70),
      P('submitStmt', '위와 같이 착수계를 제출합니다.'),
      B(16),
      P('dateBold', fmtKoreanDate(m.submitDate)),
      B(24), B(24), B(24), B(24)
    ];
    addPage('chaksu', '착수계', 'chaksu', ckBlocks);
    // 회사 블록(주소·회사명·대표이사)과 수신처는 원본처럼 다음 장에 이어진다.
    addPage('chaksu-sign', '착수계 (서명·수신처)', 'chaksu', companyBlock().concat([B(24), B(24), B(24), clientLine()]));

    /* 5. 선임계 */
    addPage('seonim-div', '2. 선임계', 'seonim', [P('divider', '2. 선  임  계')]);
    var seonimEntries = [];
    if (m.lead) seonimEntries.push({ kind: 'lead', pv: m.lead, field: '' });
    m.groups.forEach(function (g) {
      g.leads.forEach(function (pv) { seonimEntries.push({ kind: 'fieldlead', pv: pv, field: g.name }); });
    });
    if (!seonimEntries.length) {
      addPage('seonim-empty', '선임계', 'seonim', [
        P('docTitle', '선  임  계'), B(20),
        P('body', '사업책임(사책) 또는 분야책임(분책)을 지정하면 선임계가 자동으로 생성됩니다.')
      ]);
    }
    seonimEntries.forEach(function (en, i) {
      var pv = en.pv;
      var title = en.kind === 'lead' ? '사업책임기술인 선임계' : (en.field + '분야 책임기술인 선임계');
      var label = en.kind === 'lead' ? '사업책임기술인' : '분야책임기술인';
      var stmt;
      if (en.kind === 'lead') {
        stmt = '상기 사업책임기술인 ' + withJosa(spacedName(pv.name), '을', '를') + ' 선임하였기에 재직증명서 및 경력증명서, 이력서, 국가기술자격증 사본을 첨부하여 제출합니다.';
      } else {
        stmt = '상기 분야책임기술인 ' + withJosa(spacedName(pv.name), '을', '를') + ' 선임하였기에 재직증명서 및 경력증명서, 국가기술자격증 사본을 첨부하여 제출합니다.';
      }
      var bl = [
        P('docTitle', title), B(22), B(22),
        P('formB', '용  역  명 : ' + projectName),
        P('formB', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'),
        B(22),
        P('seonimLine', label + ' :  성      명 : ' + spacedName(pv.name)),
        P('seonimIndent', '주      소 : ' + pv.address),
        P('seonimIndent', '주민등록번호 : ' + pv.rrn),
        P('seonimIndent', '기술면허종별 : ' + pv.license),
        P('seonimIndent', '기술면허번호 : ' + pv.licenseNo),
        B(22),
        P('body250', stmt),
        B(22),
        P('dateBold', fmtKoreanDate(m.submitDate)),
        B(24), B(24)
      ];
      bl = bl.concat(companyBlock());
      bl.push(B(24));
      bl.push(clientLine());
      addPage('seonim-' + i, title, 'seonim', bl, { seonimTitle: title, seonimKind: en.kind });
    });

    /* 6. 증명서 간지 */
    addPage('cert-cover', '증명서 간지', 'cert', [
      B(60), B(60), B(60),
      P('certLine', '재직증명서 ' + m.counts.certCopies + '부'),
      P('certLine', '경력증명서 ' + m.counts.careerCopies + '부 - 사책'),
      P('certLine', '자격증 사본 ' + m.counts.certCopies + '부')
    ]);

    /* 7. 사업책임 이력서 */
    if (m.lead) {
      var lp = m.lead;
      var rsBlocks = [P('resumeTitle', '이     력     서')];
      rsBlocks.push(T([10556, 1468, 35596], [
        { h: 3000, cells: [C('성           명', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.name, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('현    주    소', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.address, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('생  년  월  일', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.birth, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('주 민 등 록 번 호', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.rrn, { ch: 'resTd', a: 'l', p: 'tl160' })] }
      ], { w: 47620, bf: 'none', inM: [140, 140, 140, 140], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('resumeH1', '학  력  사  항'));
      var eduLines = splitDetailLines(lp.education);
      var eduRows = eduLines.length ? eduLines.map(function (line) {
        var parts = splitPipe(line);
        return { h: 1700, cells: [C(parts[0], { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(parts[1], { ch: 'resTd', a: 'l', p: 'tl160' })] };
      }) : [{ h: 1700, cells: [C('', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resTd', a: 'l', p: 'tl160' })] }];
      rsBlocks.push(T([8000, 1400, 24600], eduRows, { w: 34000, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('h2', '경  력  사  항'));
      var careerLines = splitDetailLines(lp.career);
      var careerRows = careerLines.length ? careerLines.map(function (line) {
        var parts = splitCareerLine(line);
        return { h: 1500, cells: [
          C(parts[0], { ch: 'resTd', p: 'tc160' }), C('–', { ch: 'resTd', p: 'tc160' }), C(parts[1], { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }),
          C(parts[2], { ch: 'resOrg', a: 'l', p: 'tl160' })
        ] };
      }) : [{ h: 1500, cells: [C('', { ch: 'resTd', p: 'tc160' }), C('–', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resOrg', a: 'l', p: 'tl160' })] }];
      rsBlocks.push(T([8912, 2152, 8912, 2152, 24477], careerRows, { w: 46605, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('h2', '자 격 및 면 허'));
      var licText = [lp.license, lp.licenseNo ? '(' + lp.licenseNo + ')' : ''].filter(function (x) { return x; }).join(' ');
      rsBlocks.push(T([7779, 1303, 28721], [
        { h: 1500, cells: [C(lp.licenseDate, { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(licText, { ch: 'resTd', a: 'l', p: 'tl160' })] }
      ], { w: 37803, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      addPage('resume', '사업책임 이력서', 'resume', rsBlocks);
    } else {
      addPage('resume', '사업책임 이력서', 'resume', [
        P('resumeTitle', '이     력     서'), B(20),
        P('body', '사업책임기술인을 지정하면 이력서가 자동으로 만들어지고, 생년월일·학력·경력을 입력할 수 있습니다.')
      ]);
    }

    /* 8. 자격증 사본 페이지 */
    var certCopyN = Math.min(Math.max(m.counts.certCopies, 1), 40);
    for (var ci = 0; ci < certCopyN; ci++) {
      addPage('certcopy-' + ci, '자격증 사본 ' + (ci + 1), 'certcopy', [
        T([44899], [
          { h: 5924, cells: [C('자 격 증  사 본', { ch: 'certCopyTitle', p: 'tc160' })] },
          { h: 52442, cells: [C('', { ch: 'td10', p: 'tc160' })] },
          { h: 9399, cells: [C('원본대조필  (인)', { ch: 'td12', p: 'tr160' })] }
        ], { w: 44899, inM: [510, 510, 141, 141], outM: [140, 140, 140, 140] })
      ]);
    }

    /* 9. 보안각서 */
    addPage('security-div', '3. 보안각서', 'security', [P('divider', '3. 보  안  각  서')]);
    addPage('security-rep', '대표자용 보안각서', 'security', [
      P('securityTitle', '보    안    각    서'),
      B(24),
      P('body', '본인은 ' + fmtKoreanDate(m.submitDate) + ' ' + withJosa(client, '과', '와') + ' 계약 체결한 「' + projectName + '」을 시행함에 있어 다음 사항을 준수할 것을 각서로 제출합니다.'),
      B(24),
      P('body', '1. 본인은 본 용역을 시행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것임은 물론 용역과업 수행 전에 용역 참여자 전원에 대하여 보안교육을 실시하고 보안각서를 징구하여 용역 시행부서에 제출할 것임.'),
      B(24),
      P('body', '2. 본인은 물론 당회사 직원이 보안 사항을 외부에 누설시켜 중대한 문제점을 야기시켰을 경우에는 누설자가 보안관계 제법규에 의거 처벌받음은 물론 회사에 대한 어떠한 제재조치를 취하여도 이의를 제기하지 않을 것임.'),
      B(24), B(24), B(24),
      P('dateBold', fmtKoreanDate(m.submitDate)),
      B(24), B(24), B(24)
    ].concat(companyBlock()).concat([
      B(24), B(24),
      clientLine()
    ]));

    var secRows = [{ h: 2613, cells: [
      C('분       야', { hd: true, ch: 'th11', p: 'tc160' }), C('참 여 업 무', { hd: true, ch: 'th11', p: 'tc160' }), C('직   위', { hd: true, ch: 'th11', p: 'tc160' }),
      C('성  명', { hd: true, ch: 'th11', p: 'tc160' }), C('주민등록번호', { hd: true, ch: 'th11', p: 'tc160' }), C('날 인', { hd: true, ch: 'th11', p: 'tc160' }), C('비고', { hd: true, ch: 'th11', p: 'tc160' })
    ] }];
    m.groups.forEach(function (g, gi) {
      var entries = [];
      if (gi === 0 && m.lead) entries.push(m.lead);
      entries = entries.concat(g.views);
      entries.forEach(function (pv, ei) {
        secRows.push({ h: 2311, cells: [
          C(ei === 0 ? g.name : '', { ch: 'td10', p: 'tc160' }),
          C(pv.roleLabel, { ch: 'td10', p: 'tc160' }),
          C(pv.position, { ch: 'td10', p: 'tc160' }),
          C(pv.name, { ch: 'td10', p: 'tc160' }),
          C(pv.rrn, { ch: 'td10', p: 'tc160' }),
          C('', { ch: 'td10', p: 'tc160' }),
          C(pv.note, { ch: 'td10', a: 'l', p: 'tl160' })
        ] });
      });
    });
    if (!m.groups.length) {
      secRows.push({ h: 2311, cells: [C('참여자 명단을 입력하면 연명 보안각서 표가 자동으로 만들어집니다.', { cs: 7, ch: 'td10', p: 'tc160' })] });
    }
    addPage('security-member', '참여자 연명 보안각서', 'security', [
      P('docTitleDotum', '〈보  안  각  서〉'),
      B(12),
      P('body', '본인은 ' + fmtKoreanDate(m.submitDate) + ' ' + withJosa(client, '과', '와') + ' 계약·체결한 『' + projectName + '』을 수행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것이며, 보안사항을 누설시켜 중대한 문제점이 발생하였을 시는 어떠한 책임이라도 질 것임을 서약합니다.'),
      P('dateRight', fmtKoreanDate(m.submitDate)),
      P('body130', companyName),
      T([6634, 8030, 5517, 7929, 8572, 5383, 4192], secRows, { w: 46257, thBf: 'F1', inM: [140, 140, 140, 140], outM: [0, 0, 0, 0] }),
      B(24),
      clientLine()
    ]);

    /* 10. 과업참여기술자 명단 */
    addPage('roster-div', '4. 과업참여자 명단', 'roster', [P('divider', '4. 과업참여자 명단')]);
    var rosterRows = [{ h: 3802, cells: [
      C('분   야', { hd: true, ch: 'th11', p: 'tc160' }), C('참 여 업 무', { hd: true, ch: 'th11', p: 'tc160' }), C('참 여 기 간', { hd: true, ch: 'th11', p: 'tc160' }),
      C('성  명', { hd: true, ch: 'th11', p: 'tc160' }), C('주민등록번호', { hd: true, ch: 'th11', p: 'tc160' }),
      C('자격증 및\n등록번호', { hd: true, ch: 'th11', p: 'tc160' }), C('비고', { hd: true, ch: 'th11', p: 'tc160' })
    ] }];
    m.groups.forEach(function (g, gi) {
      var entries = [];
      if (gi === 0 && m.lead) entries.push(m.lead);
      entries = entries.concat(g.views);
      entries.forEach(function (pv, ei) {
        var per = m.periodOf(pv);
        var lic = [pv.license, pv.licenseNo].filter(function (x) { return x; }).join('\n');
        rosterRows.push({ h: 2864, cells: [
          C(ei === 0 ? g.name : '', { ch: 'td10', p: 'tc160' }),
          C(pv.roleLabel, { ch: 'td10', p: 'tc160' }),
          C(per.replace(/\s*~\s*/, '\n~'), { ch: 'td10', p: 'tc160' }),
          C(pv.name, { ch: 'td10', p: 'tc160' }),
          C(pv.rrn, { ch: 'td10', p: 'tc160' }),
          C(lic || '-', { ch: 'td10', p: 'tc160' }),
          C(pv.note, { ch: 'td10', a: 'l', p: 'tl160' })
        ] });
      });
    });
    if (!m.groups.length) {
      rosterRows.push({ h: 2864, cells: [C('참여자 명단을 입력하면 과업참여기술자 명단 표가 자동으로 만들어집니다.', { cs: 7, ch: 'td10', p: 'tc160' })] });
    }
    addPage('roster', '과업참여기술자 명단', 'roster', [
      B(24),
      P('docTitle', '〈과업참여기술자 명단〉'),
      P('rosterLine', '용  역  명 : ' + projectName),
      P('rosterLine130', '용  역  기  간 : ' + fmtDash(m.startDate).replace(/-/g, '.') + '. ∼ ' + fmtDash(m.endDate).replace(/-/g, '.') + '.        ' + companyName),
      T([6033, 8091, 7386, 4184, 7629, 9693, 3296], rosterRows, { w: 46312, thBf: 'EA', inM: [140, 140, 140, 140], outM: [140, 140, 140, 140] }),
      clientLine()
    ]);

    /* 11. 예정공정표 */
    addPage('schedule-div', '5. 예정공정표', 'schedule', [P('divider', '5. 예  정  공  정  표')]);
    var monthN = m.months.length;
    var schCols = [15532];
    var each = 30273 / (2 * monthN);
    var prevAcc = 0;
    for (var mc = 0; mc < 2 * monthN; mc++) {
      var nextAcc = Math.round((mc + 1) * each);
      schCols.push(nextAcc - prevAcc);
      prevAcc = nextAcc;
    }
    var schRows = [];
    schRows.push({ h: 2189, cells: [C('공   종', { rs: 2, hd: true, ch: 'schTh', p: 'tc100' }), C('과  업  수  행  기  간', { cs: 2 * monthN, hd: true, ch: 'schTh', p: 'tc100' })] });
    schRows.push({ h: 2189, cells: m.months.map(function (mo) { return C(mo.label, { cs: 2, hd: true, ch: 'schTh', p: 'tc100' }); }) });
    m.ganttLines.forEach(function (line) {
      var cells = [C(line, { ch: 'schTd', a: 'l', p: 'tl100' })];
      for (var k = 0; k < 2 * monthN; k++) cells.push(C('', { ch: 'schTd', p: 'tc100' }));
      schRows.push({ h: 2501, cells: cells });
    });
    addPage('schedule', '예정공정표', 'schedule', [
      P('docTitle', '예  정  공  정  표'),
      B(14),
      T(schCols, schRows, { w: 45805, thBf: 'EA', inM: [0, 0, 0, 0], outM: [141, 141, 141, 141] })
    ]);

    /* 12. 설계내역서 */
    addPage('design-div', '6. 설계내역서', 'design', [P('divider', '6. 설계내역서')]);

    return { model: m, pages: pages };
  }

  function splitPipe(line) {
    var i = line.indexOf('|');
    if (i < 0) return ['', line];
    return [trim(line.slice(0, i)), trim(line.slice(i + 1)).replace(/\s*\|\s*/g, ' / ')];
  }
  function splitCareerLine(line) {
    var parts = splitPipe(line);
    var dp = parts[0];
    var seg = dp.split(/\s*[~∼～]\s*/);
    var start = trim(seg[0] || ''), end = trim(seg[1] || '');
    return [start, end, parts[1]];
  }
  function spacedGrade(grade) {
    var g = trim(grade);
    if (!g) return '';
    if (g.length === 2) return g.charAt(0) + '  ' + g.charAt(1);
    return g;
  }
  function leadSummary(lead) {
    if (!lead) return '사업책임기술인 미지정';
    var parts = [];
    if (lead.gradeLabel) parts.push(lead.gradeLabel);
    parts.push(lead.name);
    return parts.join('\n');
  }
  function memberCell(pv) {
    if (!pv) return '';
    var parts = [];
    if (pv.gradeLabel) parts.push(pv.gradeLabel);
    parts.push(pv.name);
    return parts.join('\n');
  }

  /* ---------- 나라장터 용역계약서 PDF 텍스트 파싱 ---------- */
  // pdf.js textContent.items → [{str, x(transform[4]), y(transform[5]), w(width), h(height)}]
  function reconstructPdfLines(items) {
    var list = [];
    (items || []).forEach(function (it) {
      if (!it || typeof it.str !== 'string') return;
      var s = it.str.replace(/\u00a0/g, ' ');
      if (!trim(s)) return;
      list.push({
        str: s,
        x: Number(it.x) || 0,
        y: Number(it.y) || 0,
        w: Number(it.w) || 0,
        h: Number(it.h) || 10
      });
    });
    list.sort(function (a, b) { return (b.y - a.y) || (a.x - b.x); });
    var rawLines = [];
    list.forEach(function (it) {
      var tol = Math.max(2, (it.h || 10) * 0.45);
      var last = rawLines.length ? rawLines[rawLines.length - 1] : null;
      if (last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
      else rawLines.push({ y: it.y, items: [it] });
    });
    var lines = [];
    rawLines.forEach(function (ln) {
      ln.items.sort(function (a, b) { return a.x - b.x; });
      var segs = [];
      var cur = '';
      var lastEnd = null;
      ln.items.forEach(function (it) {
        var fs = it.h || 9;
        if (lastEnd != null) {
          var gap = it.x - lastEnd;
          if (gap > 70) { segs.push(cur); cur = ''; }
          else if (gap > Math.max(1.5, fs * 0.22)) cur += ' ';
        }
        cur += it.str;
        lastEnd = it.x + (it.w || (it.str.length * fs * 0.9));
      });
      if (cur) segs.push(cur);
      var cleanSegs = segs.map(function (s) { return s.replace(/\s+/g, ' ').trim(); }).filter(function (s) { return s; });
      var text = cleanSegs.join(' ').replace(/\s+/g, ' ').trim();
      if (text) lines.push({ y: ln.y, text: text, segments: cleanSegs });
    });
    return lines;
  }

  function regexSpaced(label) {
    var out = [];
    for (var i = 0; i < label.length; i++) {
      var ch = label.charAt(i);
      out.push(ch === ' ' ? '\\s+' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (ch !== ' ' && i < label.length - 1 && label.charAt(i + 1) !== ' ') out.push('\\s*');
    }
    return out.join('');
  }

  function suggestClient(org) {
    var o = trim(org).replace(/\s+/g, '');
    if (!o) return '';
    var m = o.match(/^(?:[가-힣]+?(?:특별시|광역시|특별자치시|특별자치도|도))(.+)$/);
    if (m && /(?:시|군|구)$/.test(m[1])) o = m[1];
    if (/시$/.test(o)) return o + '장';
    if (/군$/.test(o)) return o + '수';
    if (/구$/.test(o)) return o + '청장';
    return o;
  }

  function prettyAddress(addr) {
    var s = str(addr).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/\(\s*우\s*:\s*(\d{5})\s*\)\s*/g, '(우: $1) ');
    var tokens = s.split(' ').map(function (tok) {
      if (!/[가-힣]/.test(tok)) return tok;
      var t = tok
        .replace(/(특별시|광역시|특별자치시|특별자치도|도)(?=[가-힣])/g, '$1 ')
        .replace(/([가-힣]{2,}?(?:시|군|구))(?=[가-힣]{2,}(?:대로|로|길|동|읍|면|가))/g, '$1 ')
        .replace(/(대로|로|길)(?=\d)/g, '$1 ')
        .replace(/\s+/g, ' ').trim();
      return t;
    });
    s = tokens.join(' ');
    s = s.replace(/([0-9가-힣])(\()/g, function (m, a, b, off, all) {
      if (all.slice(Math.max(0, off - 2), off + 1).indexOf('우:') >= 0) return m;
      return a + ' ' + b;
    });
    return s.replace(/\s+/g, ' ').trim();
  }

  function prettifyProjectName(s) {
    return str(s).replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  }

  function parseContractLines(inputLines) {
    var lines = (inputLines || []).map(function (l) {
      return typeof l === 'string' ? l : ((l && l.text) || '');
    });
    var section = '';
    var orgRaw = '', orgFrom = '';
    var companyName = '', companyAddress = '', ceoName = '', projectName = '';
    var contractDate = '', startDate = '', endDate = '';
    var amountDigits = '';
    var contractNo = '', businessNo = '', periodDays = '';

    function cutAt(value, stops) {
      var v = value;
      (stops || []).forEach(function (lb) {
        var re = new RegExp('\\s+' + regexSpaced(lb) + '\\s*[:：]?');
        var m = v.match(re);
        if (m && m.index != null) v = v.slice(0, m.index);
      });
      return trim(v);
    }
    function valueAfter(text, label, stops) {
      var re = new RegExp('^' + regexSpaced(label) + '\\s*[:：]?\\s*(.+)$');
      var m = text.match(re);
      if (!m) return '';
      return cutAt(trim(m[1]), stops);
    }
    function dateAfter(text, label) {
      var re = new RegExp(regexSpaced(label) + '\\s*[:：]?\\s*(\\d{4})\\s*[\\/.\\-]\\s*(\\d{1,2})\\s*[\\/.\\-]\\s*(\\d{1,2})');
      var m = text.match(re);
      if (!m) return '';
      return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    }

    var contactStops = ['계약관직책', '계약관', '담당부서', '담당', '소속', '직위', '전화번호', 'FAX'];
    var addrStops = ['전화번호', 'FAX'];
    var nameStops = ['사업자등록번호', '전화번호', 'FAX'];
    var ceoStops = ['FAX', '전화번호'];
    var projStops = ['계약금액', '총용역부기금액', '현장', '착수일자', '금차완수일자', '총완수일자', '완수기한', '공동도급방식'];

    lines.forEach(function (line, idx) {
      var compact = line.replace(/\s+/g, '');
      if (/^<발주처>/.test(compact)) { section = '발주처'; return; }
      if (/^<계약상대자>/.test(compact)) { section = '계약상대자'; return; }
      if (/^<수요기관>/.test(compact)) { section = '수요기관'; return; }
      if (/^<계약자>/.test(compact)) { section = '계약자'; return; }

      if (!orgRaw && (section === '발주처' || section === '수요기관')) {
        var vOrg = valueAfter(line, '기관명', contactStops);
        if (vOrg && !/^[:：]?$/.test(vOrg)) { orgRaw = vOrg; orgFrom = section; }
      }
      if (!companyName && section === '계약상대자') {
        var vName = valueAfter(line, '상 호', nameStops);
        if (vName) companyName = vName;
      }
      if (!companyAddress && section === '계약상대자') {
        var vAddr = valueAfter(line, '주 소', addrStops);
        if (vAddr) companyAddress = vAddr;
      }
      if (!ceoName && section === '계약상대자') {
        var vCeo = valueAfter(line, '대 표 자', ceoStops);
        if (vCeo) ceoName = vCeo;
      }
      if (!projectName) {
        var vProj = valueAfter(line, '계약건명', projStops);
        if (vProj) projectName = vProj;
      }
      if (!contractDate) contractDate = dateAfter(line, '계약일자');
      if (!startDate) startDate = dateAfter(line, '착수일자');
      if (!endDate) endDate = dateAfter(line, '금차완수일자') || dateAfter(line, '총완수일자');

      if (!amountDigits && /(?:^|\s)계\s*약\s*금\s*액\s*[:：]/.test(line)) {
        var probe = line;
        if (!/[0-9]/.test(probe.replace(/^[\s\S]*?계\s*약\s*금\s*액\s*[:：][^0-9]*/, '')) && idx + 1 < lines.length) {
          probe = line + ' ' + lines[idx + 1];
        }
        var am = probe.match(/\(\s*[\\₩W]?\s*([0-9][0-9,]{2,})/);
        if (!am) am = probe.match(/([0-9]{1,3}(?:,[0-9]{3})+)/);
        if (!am) am = probe.match(/계\s*약\s*금\s*액\s*[:：][^0-9]*([0-9]{4,})/);
        if (am) amountDigits = am[1].replace(/[^0-9]/g, '');
      }
      if (!contractNo) {
        var cn = line.match(new RegExp(regexSpaced('계약번호') + '\\s*[:：]?\\s*([A-Za-z0-9][A-Za-z0-9\\-_]+)'));
        if (cn) contractNo = cn[1];
      }
      if (!businessNo) {
        var bn = line.match(new RegExp(regexSpaced('사업자등록번호') + '\\s*[:：]?\\s*(\\d{3})\\s*[-–]\\s*(\\d{2})\\s*[-–]\\s*(\\d{5})'));
        if (bn) businessNo = bn[1] + '-' + bn[2] + '-' + bn[3];
      }
      if (!periodDays && /(?:용\s*역\s*기\s*간|총\s*차|금\s*차)/.test(line)) {
        var p1 = line.match(/총\s*차\s*(\d+)\s*일/);
        var p2 = line.match(/(\d+)\s*일/);
        if (p1) periodDays = p1[1];
        else if (p2) periodDays = p2[1];
      }
    });

    // 섹션 판별이 어긋난 PDF를 위한 보조 스캔 (첫 등장 값 사용)
    if (!orgRaw) {
      for (var i = 0; i < lines.length && !orgRaw; i++) {
        var vo = valueAfter(lines[i], '기관명', contactStops);
        if (vo) { orgRaw = vo; orgFrom = '보조'; }
      }
    }
    if (!companyName || !companyAddress || !ceoName) {
      for (var j = 0; j < lines.length; j++) {
        if (!companyName) { var vn = valueAfter(lines[j], '상 호', nameStops); if (vn) companyName = vn; }
        if (!companyAddress) { var va = valueAfter(lines[j], '주 소', addrStops); if (va) companyAddress = va; }
        if (!ceoName) { var vc = valueAfter(lines[j], '대 표 자', ceoStops); if (vc) ceoName = vc; }
      }
    }

    return {
      fields: {
        client: suggestClient(orgRaw),
        orgName: orgRaw,
        companyName: companyName,
        companyAddress: prettyAddress(companyAddress),
        ceoName: ceoName,
        projectName: prettifyProjectName(projectName),
        contractAmount: amountDigits,
        contractDate: contractDate,
        startDate: startDate,
        endDate: endDate
      },
      meta: {
        orgFrom: orgFrom,
        contractNo: contractNo,
        businessNo: businessNo,
        periodDays: periodDays
      }
    };
  }

  /* ---------- 상태 유틸 ---------- */
  function emptyState() {
    return {
      version: 1,
      project: {
        projectName: '', client: '', companyName: '', ceoName: '', companyAddress: '',
        contractAmount: '', contractDate: '', startDate: '', endDate: '', submitDate: ''
      },
      rows: [],
      people: {},
      gantt: DEFAULT_GANTT.join('\n')
    };
  }

  function sampleState() {
    var rows = [
      { field: '', name: '홍길동', role: 'lead' },
      { field: '수자원개발', name: '김영희', role: 'fieldlead' },
      { field: '수자원개발', name: '이철수', role: 'member' },
      { field: '수자원개발', name: '박민수', role: 'member' },
      { field: '구조', name: '최지훈', role: 'fieldlead' },
      { field: '구조', name: '정수빈', role: 'member' },
      { field: '토질지질', name: '강하늘', role: 'fieldlead' },
      { field: '도시계획', name: '윤서연', role: 'fieldlead' },
      { field: '도시계획', name: '장도윤', role: 'member' },
      { field: '조경', name: '한예린', role: 'fieldlead' },
      { field: '수질관리', name: '임하준', role: 'fieldlead' },
      { field: '건축', name: '서지우', role: 'fieldlead' }
    ];
    function person(position, grade, rrn, license, licenseNo, no) {
      return {
        position: position, grade: grade, rrn: rrn,
        address: '○○특별시 ○○구 ○○로 ' + (10 * no) + ', ○○아파트 ' + (100 + no) + '동 ' + (100 + no) + '호',
        license: license, licenseNo: licenseNo, period: '', note: '',
        birth: '', education: '', career: '', licenseDate: ''
      };
    }
    var people = {
      '홍길동': Object.assign(person('부사장', '특급', '700101-1******', '토목기사', '00000000000A', 1), {
        birth: '1970년 01월 01일',
        education: '1995. 02. 20 | ○○대학교(공학사)\n1997. 02. 20 | ○○대학교 대학원(공학석사)',
        career: '1995. 03 ~ 2000. 02 | ○○엔지니어링(주)\n2000. 03 ~ 2010. 12 | △△종합기술공사\n2011. 01 ~ 현재 | (주)예시엔지니어링',
        licenseDate: '1994. 11. 15'
      }),
      '김영희': Object.assign(person('전무', '특급', '750303-2******', '토목기사', '10000000001B', 2), {}),
      '이철수': Object.assign(person('이사', '중급', '850505-1******', '토목기사', '11000000002C', 3), {}),
      '박민수': Object.assign(person('과장', '초급', '920707-1******', '토목기사', '12000000003D', 4), {}),
      '최지훈': Object.assign(person('부장', '특급', '720202-1******', '토목구조기술사', '13000000004E', 5), {}),
      '정수빈': Object.assign(person('대리', '초급', '950909-2******', '토목기사', '14000000005F', 6), {}),
      '강하늘': Object.assign(person('부사장', '특급', '710404-1******', '토질및기초기술사', '15000000006G', 7), {}),
      '윤서연': Object.assign(person('상무', '특급', '760606-2******', '도시계획기술사', '16000000007H', 8), {}),
      '장도윤': Object.assign(person('차장', '고급', '830808-1******', '도시계획기사', '17000000008I', 9), {}),
      '한예린': Object.assign(person('부장', '특급', '780910-2******', '조경기술사', '18000000009J', 10), {}),
      '임하준': Object.assign(person('전무', '특급', '730111-1******', '수질관리기술사', '19000000010K', 11), {}),
      '서지우': Object.assign(person('상무', '특급', '770212-2******', '건축사', '20000000011L', 12), {})
    };
    return {
      version: 1,
      project: {
        projectName: '○○하천 기본계획 및 타당성 조사 용역',
        client: '○○시장',
        companyName: '(주)예시엔지니어링',
        ceoName: '홍길동',
        companyAddress: '○○특별시 ○○구 ○○로 00, ○○빌딩 0층',
        contractAmount: '123456789',
        contractDate: '2026-10-01',
        startDate: '2026-10-07',
        endDate: '2027-01-04',
        submitDate: '2026-10-06'
      },
      rows: rows,
      people: people,
      gantt: DEFAULT_GANTT.join('\n')
    };
  }

  function normalizeState(obj) {
    var st = emptyState();
    if (!obj || typeof obj !== 'object') return st;
    if (obj.project && typeof obj.project === 'object') {
      Object.keys(st.project).forEach(function (k) {
        if (obj.project[k] != null) st.project[k] = str(obj.project[k]);
      });
    }
    if (Array.isArray(obj.rows)) {
      st.rows = obj.rows.filter(function (r) { return r && typeof r === 'object'; }).map(function (r) {
        var role = r.role === 'lead' || r.role === 'fieldlead' || r.role === 'member' ? r.role : 'member';
        return { field: str(r.field), name: str(r.name), role: role };
      });
    }
    if (obj.people && typeof obj.people === 'object') {
      st.people = {};
      Object.keys(obj.people).forEach(function (name) {
        var d = obj.people[name];
        if (!d || typeof d !== 'object') return;
        st.people[name] = {
          position: str(d.position), grade: str(d.grade), rrn: str(d.rrn), address: str(d.address),
          license: str(d.license), licenseNo: str(d.licenseNo), period: str(d.period), note: str(d.note),
          birth: str(d.birth), education: str(d.education), career: str(d.career), licenseDate: str(d.licenseDate)
        };
      });
    }
    if (typeof obj.gantt === 'string') st.gantt = obj.gantt;
    return st;
  }

  var api = {
    ROLE_LABEL: ROLE_LABEL,
    ROLE_NAME: ROLE_NAME,
    GRADE_OPTIONS: GRADE_OPTIONS,
    DEFAULT_GANTT: DEFAULT_GANTT,
    parseDate: parseDate,
    fmtDot: fmtDot,
    fmtDotShort: fmtDotShort,
    fmtKoreanDate: fmtKoreanDate,
    fmtDash: fmtDash,
    fmtIsoMonth: fmtIsoMonth,
    amountToKorean: amountToKorean,
    formatComma: formatComma,
    parseAmount: parseAmount,
    withJosa: withJosa,
    spacedName: spacedName,
    parseHtmlTable: parseHtmlTable,
    parseTSV: parseTSV,
    mapGridToRows: mapGridToRows,
    detailHeaderKey: detailHeaderKey,
    normalizeGrade: normalizeGrade,
    splitLicenseCombined: splitLicenseCombined,
    parseDetailGrid: parseDetailGrid,
    applyDetailRecords: applyDetailRecords,
    addUnmatchedRecords: addUnmatchedRecords,
    DETAIL_STANDARD_ORDER: DETAIL_STANDARD_ORDER,
    reconstructPdfLines: reconstructPdfLines,
    parseContractLines: parseContractLines,
    suggestClient: suggestClient,
    prettyAddress: prettyAddress,
    prettifyProjectName: prettifyProjectName,
    gradeTitle: gradeTitle,
    roleLabel: roleLabel,
    buildModel: buildModel,
    buildDoc: buildDoc,
    emptyState: emptyState,
    sampleState: sampleState,
    normalizeState: normalizeState
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ChaksuCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
