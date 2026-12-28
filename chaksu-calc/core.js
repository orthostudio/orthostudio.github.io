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
  // 착수계 양식(샘플 서식) 날짜 표기 — 제출일·계약년월일·착수년월일은 연·월만 적고 일은 공란으로 둔다.
  function fmtKoreanYMForm(dt) { return dt ? dt.y + ' 년    ' + pad2(dt.m) + '  월        일' : ''; }
  function fmtKoreanYMDate(dt) { return dt ? dt.y + '년    ' + pad2(dt.m) + ' 월       일' : ''; }
  function fmtKoreanYMBody(dt) { return dt ? dt.y + '년 ' + pad2(dt.m) + '월   일' : ''; }
  function fmtKoreanDateFull(dt) { return dt ? dt.y + ' 년    ' + pad2(dt.m) + '  월     ' + pad2(dt.d) + ' 일' : ''; }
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
  function spacedName3(name) {
    return str(name).replace(/\s+/g, '').split('').join('   ');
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
  // 헤더가 없을 때의 표준 열 순서
  // - 4열 표: 성명 | 직위 | 주민등록번호 | 참여기간
  var DETAIL_STANDARD_ORDER = ['name', 'position', 'rrn', 'period'];
  // - 7열 표(샘플 xlsx 형식): 성명 | 직위 | 주민등록번호 | 참여기간 | 건설기술인 등급 | 자격증 | 등록번호
  var DETAIL_STANDARD_ORDER_7 = ['name', 'position', 'rrn', 'period', 'grade', 'license', 'licenseNo'];
  // 예전부터 쓰던 넓은 표(4·7열 외, 헤더 없음)는 기존 순서를 그대로 유지한다.
  var DETAIL_STANDARD_ORDER_WIDE = ['name', 'position', 'grade', 'rrn', 'address', 'license', 'licenseNo', 'period', 'note', 'birth', 'licenseDate', 'education', 'career'];

  function detailHeaderKey(raw) {
    var s = trim(raw).replace(/\s+/g, '').replace(/[()[\]{}·.\/:：\-_]/g, '');
    if (!s) return '';
    if (/^(성명|이름|참여자명|참여기술자|기술자명|참여자성명|기술인성명|성명이름|이름성명)$/.test(s)) return 'name';
    if (/^(직위|직급|현직위|현직급|직책|직위직급)$/.test(s)) return 'position';
    if (/^(기술등급|등급|기술인등급|참여기술등급|건설기술인등급|건설기술자등급|기술자등급|참여기술인등급)$/.test(s)) return 'grade';
    if (/^(주민등록번호|주민번호|주민등록번호전체|주민번호전체)$/.test(s)) return 'rrn';
    if (/^(현주소|주소|자택주소|거주지|거소|자택)$/.test(s)) return 'address';
    if (/^(자격증및등록번호|자격증및면허번호|자격증등록번호|자격증및자격번호|기술면허종별및번호|기술면허종별등록번호|면허종별및번호)$/.test(s)) return 'licenseCombined';
    if (/^(등록번호|자격번호|면허번호|기술면허번호|자격등록번호|자격증번호|기술면허등록번호)$/.test(s)) return 'licenseNo';
    if (/^(자격증|자격증명|자격증종류|기술면허|면허종별|기술면허종별|자격종목|자격증종목|종목|자격명|기술자격|자격증및종목|면허종류)$/.test(s)) return 'license';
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
      rrn: trim(getVal('rrn')), address: trim(getVal('address')), license: trim(getVal('license') || getVal('licenseName')),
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
      var width = 0;
      grid.forEach(function (row) { if (row && row.length > width) width = row.length; });
      var order = width <= 4 ? DETAIL_STANDARD_ORDER : (width === 7 ? DETAIL_STANDARD_ORDER_7 : DETAIL_STANDARD_ORDER_WIDE);
      order.forEach(function (k, idx) { colMap[k] = idx; });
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
  // 경력증명서 PDF에서 반영한 값을 기억해 두는 필드 — 값이 있으면 상세정보 표보다 경력증명서를 우선한다.
  var CERT_SOURCE_KEY = { license: 'certLicense', licenseNo: 'certLicenseNo' };

  // 상세정보 레코드를 2단계 명단(성명 기준, 공백 무시)과 매칭해 state.people에 채운다.
  // 자격증 종목·등록번호는 경력증명서 기준 값(certLicense/certLicenseNo)이 있으면 그 값을 유지하고,
  // 상세정보 표에 다른 값이 들어 있으면 무시한 채 건수만 돌려준다(certIgnored).
  function applyDetailRecords(state, records) {
    var byNorm = {};
    (state.rows || []).forEach(function (row) {
      var k = normPersonName(row.name);
      if (k && !byNorm[k]) byNorm[k] = row;
    });
    var matchedMap = {}, matched = [], unmatchedRecs = [], unmatchedMap = {}, updatedFields = 0;
    var certIgnored = 0, certIgnoredItems = [];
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
        var certKey = CERT_SOURCE_KEY[f];
        if (certKey) {
          var certVal = trim(d[certKey]);
          if (certVal) {
            // 경력증명서 기준 값이 있으면 그 값을 유지한다. 상세정보에 다른 값이 있으면 무시하고 센다.
            if (trim(d[f]) !== certVal) d[f] = certVal;
            if (v && v !== certVal) {
              certIgnored++;
              certIgnoredItems.push({ name: key, field: f, detail: v, cert: certVal });
            } else if (v) {
              cnt++;
            }
            return;
          }
        }
        if (v) { d[f] = v; cnt++; }
      });
      updatedFields += cnt;
      if (!matchedMap[key]) { matchedMap[key] = true; matched.push({ name: key, fields: cnt }); }
      else { matched.forEach(function (mm) { if (mm.name === key) mm.fields += cnt; }); }
    });
    return { matched: matched, matchedMap: matchedMap, unmatched: unmatchedRecs, updatedFields: updatedFields,
      certIgnored: certIgnored, certIgnoredItems: certIgnoredItems };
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
        gradeDetail: trim(d.gradeDetail),
        projects: Array.isArray(d.projects) ? d.projects : [],
        projectsTotal: Number(d.projectsTotal) || (Array.isArray(d.projects) ? d.projects.length : 0),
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
    // 이력서·경력증명서는 사책 1명 + 모든 분야책임기술인(분책) 전원분을 만든다.
    var resumeCount = (lead ? 1 : 0) + fieldLeadCount;
    var careerCopies = Math.max(1, resumeCount);

    var counts = {
      totalPeople: totalPeople,
      fieldCount: fieldCount,
      fieldLeadCount: fieldLeadCount,
      resumeCount: resumeCount,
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
    fieldGroups.forEach(function (g) { g.leads.forEach(function (pv) { checkRequired(pv); }); });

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

  /* ---------- 페이지 넘침 자동 방지 (HWPX·브라우저 인쇄 공통) ---------- */
  // 본문 높이: 84188 - 위 8503 - 아래 4251 - (꼬리말 영역 1700) = 69734 HWPUNIT (rhwp 배치 기준)
  var PAGE_BODY_H = 68000;
  var PAGE_BOTTOM_PAD = 500;
  // [글자 pt, 줄간격 %, 왼쪽 여백 HWPUNIT, 앞뒤 여백 HWPUNIT]
  var STYLE_M = {
    coverProject: [20, 200, 0, 0], coverTitle: [30, 200, 0, 0], coverDate: [22, 200, 0, 0],
    tocTitle: [20, 160, 0, 0], tocMain: [15, 250, 12000, 0], tocSub: [15, 220, 12000, 0], tocField: [15, 200, 16000, 0],
    docTitle: [24, 160, 0, 0], docTitleDotum: [24, 220, 0, 0], securityTitle: [20, 200, 0, 0],
    divider: [28, 160, 0, 26416], resumeTitle: [22, 155, 0, 0], resumeH1: [22, 155, 0, 0], h2: [22, 180, 0, 0],
    formB: [12, 280, 0, 0], seonimLine: [12, 180, 0, 0], seonimIndent: [12, 180, 7500, 0],
    body280: [12, 280, 0, 0], body: [12, 200, 0, 0], body250: [12, 250, 0, 0], body130: [12, 130, 0, 0],
    rosterLine: [12, 200, 0, 0], rosterLine130: [12, 130, 0, 0], submitStmt: [15, 250, 0, 0],
    dateBold: [12, 200, 0, 0], dateRight: [12, 200, 0, 0], certLine: [30, 200, 0, 0], client: [16, 200, 0, 0],
    resNote: [10, 130, 0, 0]
  };
  function estParaH(bl, k) {
    var pt, ls, left = 0, extra = 0;
    if (bl.s === 'blank') { pt = Number(bl.size) || 12; ls = 100; }
    else {
      var mm = STYLE_M[bl.s] || STYLE_M.body;
      pt = mm[0]; ls = mm[1]; left = mm[2]; extra = mm[3];
    }
    var lsEff = Math.max(45, Math.round(ls * k));
    var text = bl.runs && bl.runs.length ? bl.runs.map(function (r) { return str(r.x); }).join('') : str(bl.text);
    var lines = 0;
    if (bl.s === 'blank') lines = 1;
    else if (text === '') lines = 1;
    else {
      var avail = 46488 - left;
      text.replace(/\r/g, '').split('\n').forEach(function (line) { lines += Math.max(1, Math.ceil(textUnits(line) / Math.max(3, (avail / (pt * 100)) * 0.95))); });
    }
    // advance(HWPUNIT) = pt * ls% (1pt=100 HWPUNIT)
    return lines * pt * lsEff + extra;
  }
  function estTableH(tbl, k) {
    var cols = tbl.cols && tbl.cols.length ? tbl.cols : [1];
    var nCols = cols.length;
    var rows = tbl.rows || [];
    var sum = 0; cols.forEach(function (c) { sum += Math.max(0, Number(c) || 0); }); if (sum <= 0) sum = nCols;
    var totalW = tbl.w || 46490;
    var colW = cols.map(function (c) { return Math.floor(Math.max(0, Number(c) || 0) / sum * totalW); });
    var inM = tbl.inM || [360, 360, 141, 141];
    var outM = tbl.outM || [140, 140, 140, 140];
    var occ = [], placed = [];
    for (var ri = 0; ri < rows.length; ri++) { occ[ri] = []; for (var cc = 0; cc < nCols; cc++) occ[ri][cc] = false; }
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells || []; var c = 0;
      for (var kk = 0; kk < cells.length; kk++) {
        while (c < nCols && occ[r][c]) c++;
        if (c >= nCols) break;
        var cell = cells[kk] || {};
        var cs = Math.max(1, Math.min(cell.cs || 1, nCols - c));
        var rs = Math.max(1, Math.min(cell.rs || 1, rows.length - r));
        placed.push({ cell: cell, row: r, col: c, cs: cs, rs: rs });
        for (var dr = 0; dr < rs; dr++) for (var dc = 0; dc < cs; dc++) if (occ[r + dr]) occ[r + dr][c + dc] = true;
        c += cs;
      }
    }
    var cellPt = function (cell) {
      if (cell && cell.fs) return Number(cell.fs);
      var ch = (cell && cell.ch) || (cell && cell.hd ? 'th11' : 'td10');
      var map = { td10: 10, rosterTd: 10, th11: 11, orgTh: 11, orgTdB: 10, orgTd: 10, orgTdRoot: 10, schTh: 11, schTd: 10, resTd: 12, resOrg: 10, boxTitle: 11, certCopyTitle: 16, td12: 12, signLabel: 11, signName: 11, signCo: 11, logoPh: 10, rosterCo: 12, tocTitle: 20 };
      return map[ch] != null ? map[ch] : 10;
    };
    var cellLs = function (cell) {
      var p = (cell && cell.p) || (cell && cell.a === 'l' ? 'tl160' : (cell && cell.a === 'r' ? 'tr160' : 'tc160'));
      var mm = p.match(/(\d{3})$/);
      return mm ? Number(mm[1]) : 160;
    };
    var cellNeed = function (p, ln) {
      var pt = cellPt(p.cell);
      var lsEff = Math.max(45, Math.round(cellLs(p.cell) * k));
      return (ln - 1) * pt * lsEff + pt * 100 + Math.round((inM[2] + inM[3]) * k);
    };
    var cellLines = function (p) {
      if (!p.cell || p.cell.x == null || String(p.cell.x) === '') return 0;
      var w = 0; for (var d0 = 0; d0 < p.cs; d0++) w += colW[p.col + d0];
      var spF = 1 + ((Number(p.cell.sp) || 0) / 100);
      return wrapCount(p.cell.x, cellPt(p.cell), Math.max(200, w - (inM[0] + inM[1])) / Math.max(0.4, spF));
    };
    var rowH = rows.map(function (row, i) {
      var base = row.h ? Math.round(row.h * k) : Math.round((tbl.h || 700) * k);
      var needMax = 0;
      placed.forEach(function (p) {
        if (p.row === i && p.rs === 1) {
          var ln = cellLines(p);
          if (ln > 0) needMax = Math.max(needMax, cellNeed(p, ln));
        }
      });
      return Math.max(base, needMax, 1);
    });
    placed.forEach(function (p) {
      if (p.rs > 1) {
        var ln2 = cellLines(p);
        if (!ln2) return;
        var need = cellNeed(p, ln2);
        var have = 0;
        for (var d2 = 0; d2 < p.rs && p.row + d2 < rowH.length; d2++) have += rowH[p.row + d2];
        if (have < need) rowH[p.row + p.rs - 1] += (need - have);
      }
    });
    var th = rowH.reduce(function (a, b) { return a + b; }, 0);
    var oh = Math.round((outM[2] + outM[3]) * k);
    return th + oh + 720;
  }
  function estPageH(pg, k) {
    var blks = pg.blocks || [];
    var h = 0;
    blks.forEach(function (bl, i) {
      if (bl.t === 'table') {
        h += estTableH(bl, k) - 720;
        if (i < blks.length - 1) h += 720;
      } else h += estParaH(bl, k);
    });
    return h;
  }
  function fitKFor(pg, margin) {
    margin = margin == null ? 1000 : margin;
    var e1 = estPageH(pg, 1);
    if (e1 <= PAGE_BODY_H - (margin - 300)) return 1;
    var k = Math.max(0.45, Math.min(0.99, (PAGE_BODY_H - margin - 100) / e1));
    for (var it = 0; it < 16; it++) {
      var e2 = estPageH(pg, k);
      if (e2 <= PAGE_BODY_H - margin) break;
      k = Math.max(0.38, k * (PAGE_BODY_H - margin - 50) / e2 * 0.997);
    }
    return k;
  }
  function applyAutoFit(pages) {
    pages.forEach(function (pg) {
      var k = fitKFor(pg, 1000);
      // 줄간격만으로 0.86 미만까지 쥐어짜야 하면(행 높이·글자 높이 바닥에 걸려 실제로는 더 안 줄어듦)
      // 빈 줄의 높이를 먼저 줄여 여유를 만든 뒤, 표·문단 최소 높이 여유를 더 두고 다시 계산한다.
      if (k < 0.86) {
        var changed = false;
        (pg.blocks || []).forEach(function (bl) {
          if (bl.t === 'p' && bl.s === 'blank' && (bl.size || 12) >= 8) {
            bl.size = Math.max(4, Math.round((bl.size || 12) * 0.38));
            changed = true;
          }
        });
        if (changed) k = fitKFor(pg, 3600);
      }
      k = Math.round(Math.max(0.38, Math.min(1, k)) * 1000) / 1000;
      pg.fitK = k;
      (pg.blocks || []).forEach(function (bl) { bl.k = k; });
    });
  }

  /* ---------- 문서 블록 모델 ---------- */
  // 블록 모양 이름은 hwpx.js의 STYLE 표·style.css의 .s-* 클래스와 같다.
  // 표: { t:'table', cols:[열너비 HWPUNIT], w:표 전체 너비 HWPUNIT, rows:[{h:행높이 HWPUNIT, cells:[셀]}],
  //       bf:'none'|'box'|undefined, thBf:'F1'|'EA', inM:[l,r,t,b], outM:[l,r,t,b], pa:문단모양 }
  // 셀: { x:글자, ch:글자모양, p:문단모양, cs:열병합, rs:행병합, a:'l'|'r'|'c', hd:머리셀, bf:테두리이름 }

  /* ---------- 주민등록번호 마스킹: XXXXXX-Y****** (모든 문서 출력 공통) ---------- */
  // 입력·저장(step 3, localStorage, 표 붙여넣기)에는 전체 번호를 그대로 둘 수 있지만,
  // HWPX·미리보기·인쇄 PDF의 모든 페이지(선임계·이력서·보안각서·과업참여기술자 명단)에는
  // 뒷자리 첫 숫자까지만 남기고 나머지 6자리는 *로 가린다. (예: 700101-1******)
  // 이미 700101-1****** 이면 그대로, 700101-******* 처럼 첫 숫자가 없으면 그대로 둔다.
  function maskRrn(v) {
    var s = trim(v);
    if (!s) return '';
    var m = s.match(/^(\d{6})\s*[-–]\s*(\d)/);
    if (m) return m[1] + '-' + m[2] + '******';
    var m2 = s.match(/^(\d{6})(\d)/);
    if (m2) return m2[1] + '-' + m2[2] + '******';
    return s;
  }

  /* ---------- 회사 주소: 우편번호 제거 · 선임계 주소 괄호 제거 · 상호 (주) 표기 ---------- */
  // 회사정보 블록(우측 하단) 주소에서 앞/뒤의 5~6자리 우편번호를 뗀다.
  // 괄호 안 동 이름 (○○동) 은 우편번호가 아니므로 그대로 둔다.
  function stripPostalCode(v) {
    var s = trim(v).replace(/\s+/g, ' ');
    if (!s) return '';
    // (06779) [06779] (우: 06779) (우편번호 06779) — 위치와 무관하게 제거
    s = s.replace(/[(\[]\s*(?:우\s*:?\s*|우편번호\s*:?\s*)?\d{5,6}\s*[)\]]\s*/g, ' ');
    // 괄호 없는 우편번호 표기: 우 06779 / 우: 06779 / 우편번호 06779
    s = s.replace(/(?:^|\s)우\s*:?\s*\d{5,6}(?=\s|$)/g, ' ');
    s = s.replace(/(?:^|\s)우편번호\s*:?\s*\d{5,6}(?=\s|$)/g, ' ');
    var toks = s.replace(/\s+/g, ' ').trim().split(' ').filter(function (t) { return t !== ''; });
    var isPostal = function (t) { return /^\d{5,6}$/.test(t) || /^\d{3}-\d{3}$/.test(t); };
    while (toks.length && isPostal(toks[0])) toks.shift();
    while (toks.length && isPostal(toks[toks.length - 1])) toks.pop();
    return toks.join(' ').replace(/\s*,\s*$/, '').replace(/\s+/g, ' ').trim();
  }

  // 선임계 주소의 괄호 (...) 안 글자(예: (○○동, ○○아파트))를 지우고 중복 공백·끝 쉼표를 정리한다.
  function stripParentheses(v) {
    var s = trim(v).replace(/\s+/g, ' ');
    if (!s) return '';
    var prev, guard = 0;
    do {
      prev = s;
      s = s.replace(/[\(（][^\(\)（）]*[\)）]/g, ' ');
    } while (s !== prev && guard++ < 8);
    return s.replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/,+/g, ',')
      .replace(/\s+/g, ' ').replace(/[,\s]+$/, '').trim();
  }

  // 보안각서·과업참여기술자 명단 표 위 상호: 주식회사 OOO / ㈜OOO → (주)OOO
  function toParenCorpName(v) {
    var s = trim(v).replace(/\s+/g, ' ');
    if (!s) return '';
    if (/^(?:\(주\)|[（(]주[)）]|㈜|주식회사)\s*/.test(s)) {
      return s.replace(/^(?:\(주\)|[（(]주[)）]|㈜|주식회사)\s*/, '(주)').replace(/^(\(주\))\s+/, '$1');
    }
    if (/\s*(?:\(주\)|[（(]주[)）]|㈜)\s*$/.test(s)) {
      return '(주)' + s.replace(/\s*(?:\(주\)|[（(]주[)）]|㈜)\s*$/, '').trim();
    }
    if (/\s*주식회사\s*$/.test(s)) {
      return '(주)' + s.replace(/\s*주식회사\s*$/, '').trim();
    }
    return s;
  }

  /* ---------- 한 줄 폭 맞춤: 글자 폭 계산과 자간(charSpacing) 단계적 축소 ---------- */
  // rhwp/한글 기준 글자 폭(em): 한글·전각 1.0, 공백 0.5, 숫자·영문 0.52, 문장부호 0.35
  // ○(U+25CB) 같은 기호도 전각(1.0em)으로 센다 (0x2E80 미만이라 따로 처리).
  function widthEm(s) {
    var u = 0, t = str(s);
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i), c = t.charCodeAt(i);
      if (c > 0x2E80) u += 1.0;
      else if (c >= 0x2000 && c <= 0x2BFF && ch !== ' ') u += 1.0;
      else if (ch === ' ') u += 0.5;
      else if (ch === '(' || ch === ')' || ch === '[' || ch === ']') u += 0.4;
      else if (ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === '·' || ch === '-' || ch === '~' || ch === '–') u += 0.35;
      else u += 0.52;
    }
    return u;
  }
  // 글자 폭(em) × 글자 크기(pt) × 100 = HWPUNIT. avail(HWPUNIT) 안에 한 줄로 들어오도록
  // 자간을 0% → -1% → -2% … 순서로 단계적으로 줄인다 (읽을 수 있는 선인 -15%까지).
  // 그래도 넘치면 자간 -15%를 유지한 채 글자 크기를 1pt씩 줄여 반드시 한 줄에 들어오게 한다.
  // 돌려주는 값: { sp: 자간(%), pt: 적용 글자 크기(pt) }
  function fitCharSpacing(text, pt, avail) {
    var s = str(text);
    var pt0 = Number(pt) || 12;
    if (!s) return 0;
    var em = widthEm(s), target = avail * 0.985, unit = pt0 * 100;
    for (var sp = 0; sp >= -15; sp -= 1) {
      if (em * (1 + sp / 100) * unit <= target) return sp;
    }
    return -15;
  }
  function fitOneLine(text, pt, avail) {
    var s = str(text);
    var pt0 = Number(pt) || 12;
    if (!s) return { sp: 0, pt: pt0 };
    var em = widthEm(s), target = avail * 0.985;
    var sp = fitCharSpacing(s, pt0, avail);
    if (em * (1 + sp / 100) * pt0 * 100 <= target) return { sp: sp, pt: pt0 };
    for (var p2 = pt0 - 1; p2 >= 8; p2--) {
      if (em * 0.85 * p2 * 100 <= target) return { sp: -15, pt: p2 };
    }
    return { sp: -15, pt: 8 };
  }
  // 회사정보 블록 주소 1줄: 길면 자간을 줄여 맞추고, 여유가 있으면 단어 사이 공백을 늘려
  // 블록 좌우 폭을 채운다 (이미지 2처럼 왼쪽 시작선·오른쪽 끝선 정렬).
  function fitAddressLine(text, pt, avail) {
    var s = trim(text).replace(/\s+/g, ' ');
    var pt0 = Number(pt) || 12;
    if (!s) return { text: '', sp: 0, pt: pt0 };
    var fit = fitOneLine(s, pt0, avail);
    if (fit.sp < 0 || fit.pt !== pt0) return { text: s, sp: fit.sp, pt: fit.pt };
    var parts = s.split(' ');
    if (parts.length < 2) return { text: s, sp: 0, pt: pt0 };
    var unit = pt0 * 100, spaceW = 0.5 * unit;
    var target = avail * 0.97, natural = widthEm(s) * unit;
    var slack = target - natural;
    if (slack < spaceW) return { text: s, sp: 0, pt: pt0 };
    var totalExtra = Math.round(slack / spaceW), gaps = parts.length - 1;
    var base = Math.floor(totalExtra / gaps), rem = totalExtra % gaps;
    var out = parts[0];
    for (var i = 0; i < gaps; i++) {
      var n1 = base + (i < rem ? 1 : 0);
      var sep = ''; for (var k = 0; k < 1 + n1; k++) sep += ' ';
      out += sep + parts[i + 1];
    }
    return { text: out, sp: 0, pt: pt0 };
  }

  /* ---------- 표 외곽 테두리: 바깥 4면 0.4mm 굵은 실선, 내부 0.12mm ----------
   * 셀마다 bd[lrtb] 코드를 부여한다: k=0.4mm, t=0.12mm, d=헤더 아래 이중선 0.5mm
   * 헤더 셀은 배경 채움 접미사(|F1, |EA)를 붙인다. */
  function applyOuterBorder(tbl) {
    var cols = tbl.cols || [1];
    var nCols = cols.length;
    var rows = tbl.rows || [];
    var occ = [];
    for (var ri = 0; ri < rows.length; ri++) { occ[ri] = []; for (var ci = 0; ci < nCols; ci++) occ[ri][ci] = false; }
    var placed = [];
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells || [];
      var c = 0;
      for (var k = 0; k < cells.length; k++) {
        while (c < nCols && occ[r][c]) c++;
        if (c >= nCols) break;
        var cell = cells[k] || (cells[k] = {});
        var cs = Math.max(1, Math.min(cell.cs || 1, nCols - c));
        var rs = Math.max(1, Math.min(cell.rs || 1, rows.length - r));
        placed.push({ cell: cell, row: r, col: c, cs: cs, rs: rs });
        for (var dr = 0; dr < rs; dr++) {
          for (var dc = 0; dc < cs; dc++) {
            if (occ[r + dr]) occ[r + dr][c + dc] = true;
          }
        }
        c += cs;
      }
    }
    var fillKey = (tbl.thBf === 'EA') ? 'EA' : 'F1';
    placed.forEach(function (p) {
      var cell = p.cell;
      var left = p.col === 0 ? 'k' : 't';
      var right = p.col + p.cs >= nCols ? 'k' : 't';
      var top = (p.row === 0 || cell.hd) ? 'k' : 't';
      var bottom = (p.row + p.rs >= rows.length) ? 'k' : (cell.hd ? 'd' : 't');
      cell.bf = 'bd[' + left + right + top + bottom + ']' + (cell.hd ? '|' + fillKey : '');
    });
    return tbl;
  }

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
      if (mm) return ['㈜', mm[1]];
      return ['', s];
    }

    // 서명부 오른쪽 회사정보 블록 (이미지 2 형식) — 테두리 없는 3행 2열 표, 블록 폭 32515 HWPUNIT
    //  1줄: 회사 주소 (우편번호 제거, 괄호 동명 유지, 길면 자간 축소 / 여유가 있으면 단어 사이 공백으로 좌우 폭 채움)
    //  2줄: ㈜ + 상호 (블록 좌우 폭에 균등 배분)
    //  3줄: 왼쪽 대표이사 · 오른쪽 대표자명 (오른쪽 칸 안에서 균등 배분, 블록 오른쪽 끝 정렬)
    // 원본 양식: HY그래픽M 11pt 굵게, 표는 문단 오른쪽 정렬
    var CO_W = 32515, CO_LEFT = 22760, CO_RIGHT = 9755, CO_PT = 11;
    function companyBlock() {
      if (!companyAddress && !companyName && !ceoName) return [];
      var addr = stripPostalCode(companyAddress);
      var addrFit = fitAddressLine(addr, CO_PT, CO_W);
      var corp = splitCorp(companyName);
      var coName = (corp[0] || '') + (corp[1] || '');
      var ceo = trim(ceoName).replace(/\s+/g, '');
      var rows = [
        { h: 3220, cells: [C(addrFit.text, { cs: 2, ch: 'signCo', p: 'tl160', sp: addrFit.sp || undefined, fs: addrFit.pt !== CO_PT ? addrFit.pt : undefined })] },
        { h: 2700, cells: [C(coName, { cs: 2, ch: 'signCo', p: 'tdist160', dist: true })] },
        { h: 2700, cells: [C('대 표 이 사', { ch: 'signCo', p: 'tl160' }), C(ceo, { ch: 'signCo', p: 'tdist160', dist: true })] }
      ];
      return [T([CO_LEFT, CO_RIGHT], rows, { w: CO_W, bf: 'none', pa: 'right160', inM: [0, 0, 0, 0], outM: [0, 0, 0, 0] })];
    }
    function clientLine() {
      return P('client', client ? client + ' 귀하' : '귀하');
    }

    // 선임계 책임기술인 정보 블록 (이미지 1 형식) — 테두리 없는 5행 4열 표, 본문 폭 46490 HWPUNIT
    //  [역할] | [라벨: 성명·주소·주민등록번호·기술면허종별·기술면허번호 — 6자 폭에 균등 배분] | [:] | [값 좌측 정렬]
    //  · 1행 왼쪽에만 사업책임기술인 : / 분야책임기술인 :
    //  · 콜른(:) 위치가 5행 모두 수직 정렬, 값은 : 바로 오른쪽에 좌측 정렬
    //  · 주소는 괄호 (...) 안 글자 제거, 길면 자간을 단계적으로 줄여 한 줄 유지
    var SN_COLS = [10350, 7200, 1200, 27740];
    var SN_PT = 12;
    function seonimInfoBlock(roleLabel, pv) {
      var lw = SN_COLS[1], vw = SN_COLS[3];
      var addr = stripParentheses(pv.address);
      var addrFit = fitOneLine(addr, SN_PT, vw);
      function row(roleText, lab, value, sp, fs) {
        return { h: 2160, cells: [
          C(roleText, { ch: 'td12', p: 'tl160' }),
          C(lab, { ch: 'td12', p: 'tdist160', dist: true }),
          C(':', { ch: 'td12', p: 'tc160' }),
          C(value, { ch: 'td12', p: 'tl160', sp: sp || undefined, fs: fs || undefined })
        ] };
      }
      var rows = [
        row(roleLabel + ' :', '성명', spacedName3(pv.name)),
        row('', '주소', addr, addrFit.sp, addrFit.pt !== SN_PT ? addrFit.pt : 0),
        row('', '주민등록번호', maskRrn(pv.rrn)),
        row('', '기술면허종별', pv.license),
        row('', '기술면허번호', pv.licenseNo)
      ];
      return T(SN_COLS, rows, { w: 46490, bf: 'none', pa: 'left160', inM: [0, 0, 0, 0], outM: [0, 0, 0, 0] });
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
      B(52), B(52), B(52), B(40), B(30),
      P('coverDate', m.coverMonth ? m.coverMonth : '(제출 연월)'),
      B(44), B(44), B(44), B(16), B(12), B(27), B(27),
      // 표지 하단 로고 자리 — 원본 서식의 로고 박스(29332×3057 HWPUNIT)와 같은 위치·크기의 1칸 표.
      // 표 테두리는 선없음 (안내 문구 자리·정렬은 그대로 둔다)
      T([29332], [
        { h: 3057, cells: [C('회사 로고', { ch: 'logoPh', p: 'tc160', bf: 'none' })] }
      ], { w: 29332, bf: 'none', pa: 'center160', inM: [510, 510, 141, 141], outM: [283, 283, 283, 283] })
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

    /* 3. 과업수행조직표 — 원본 18행×20열 표(굵은 상자 0.4mm + 가는 연결선 0.12mm)를 분야 수·참여 인원에 따라 동적 생성 */
    var orgBlocks = [P('docTitle', '〈과업수행조직표〉'), B(50)];
    var ng = m.groups.length;
    function bd(l, r, t, b) { return 'bd[' + l + r + t + b + ']'; }
    if (ng) {
      var orgCols = [];
      var orgNCols = 3 * ng - 1;
      var gapW = 567;
      var fieldW = Math.floor((46059 - (ng - 1) * gapW) / ng);
      for (var fi = 0; fi < ng; fi++) {
        var h1 = Math.floor(fieldW / 2), h2 = fieldW - h1;
        orgCols.push(h1, h2);
        if (fi < ng - 1) orgCols.push(gapW);
      }
      var sumW = orgCols.reduce(function (a, b) { return a + b; }, 0);
      orgCols[orgCols.length - 1] += (46059 - sumW);
      var prefixW = [0];
      for (var ci = 0; ci < orgCols.length; ci++) prefixW.push(prefixW[ci] + orgCols[ci]);
      // 사업책임기술인 상자: 표 가운데에 가까운 열 경계를 중심으로 좌우 대칭 확장 (원본은 가운데 3개 분야 폭 ≈ 19406)
      var totalW = prefixW[orgNCols];
      var mid = 1;
      for (var bi = 1; bi < orgNCols; bi++) {
        if (Math.abs(prefixW[bi] - totalW / 2) < Math.abs(prefixW[mid] - totalW / 2)) mid = bi;
      }
      var cStart = mid, cEnd = mid - 1;
      while (cStart > 0 && cEnd < orgNCols - 1) {
        var curW = prefixW[cEnd + 1] - prefixW[cStart];
        var nextW = prefixW[cEnd + 2] - prefixW[cStart - 1];
        if (cEnd >= cStart && Math.abs(nextW - 19406) > Math.abs(curW - 19406)) break;
        cStart--; cEnd++;
      }
      var rootSpan = cEnd - cStart + 1;
      var orgRows = [];
      var noneCell = function (cs) { return C('', { cs: cs, ch: 'orgTd', bf: bd('x', 'x', 'x', 'x'), p: 'tc160' }); };
      // R0: 사업책임기술인 헤더 (가운데 상자 안 병합)
      var r0 = [];
      if (cStart > 0) r0.push(noneCell(cStart));
      r0.push(C('사업책임기술인', { cs: rootSpan, ch: 'orgTh', hd: true, bf: bd('k', 'k', 'k', 'k'), p: 'tc160' }));
      if (cEnd < orgNCols - 1) r0.push(noneCell(orgNCols - 1 - cEnd));
      orgRows.push({ h: 2268, cells: r0 });
      // R1: 등급 | 성명 (두 칸)
      var r1 = [];
      if (cStart > 0) r1.push(noneCell(cStart));
      if (m.lead) {
        r1.push(C(m.lead.gradeLabel || '', { cs: mid - cStart, ch: 'orgTdRoot', bf: bd('k', 'k', 'k', 'k'), p: 'tc160' }));
        r1.push(C(m.lead.name, { cs: cEnd - mid + 1, ch: 'orgTdRoot', bf: bd('k', 'k', 'k', 'k'), p: 'tc160' }));
      } else {
        r1.push(C('사업책임기술인 미지정', { cs: rootSpan, ch: 'orgTdRoot', bf: bd('k', 'k', 'k', 'k'), p: 'tc160' }));
      }
      if (cEnd < orgNCols - 1) r1.push(noneCell(orgNCols - 1 - cEnd));
      orgRows.push({ h: 2268, cells: r1 });
      // R2: 가로 연결선(버스) + 사업책임 상자 중앙에서 내려오는 세로 연결선
      var busStart = 1, busEnd = 3 * ng - 3;
      var r2 = [];
      for (var c2 = 0; c2 < orgNCols; c2++) {
        var L2 = (c2 === mid) ? 'k' : 'x';
        var R2 = (c2 === mid - 1) ? 'k' : 'x';
        var B2 = (busStart <= c2 && c2 <= busEnd) ? 'k' : 'x';
        r2.push(C('', { ch: 'orgTd', bf: bd(L2, R2, 'x', B2), p: 'tc160' }));
      }
      orgRows.push({ h: 1134, cells: r2 });
      // R3: 각 분야 책임기술인 상자 위로 내려오는 세로 연결선
      var r3 = [];
      for (var c3 = 0; c3 < orgNCols; c3++) {
        var mod = c3 % 3;
        if (mod === 0) r3.push(C('', { ch: 'orgTd', bf: bd('x', 'k', 'x', 'k'), p: 'tc160' }));
        else if (mod === 1) r3.push(C('', { ch: 'orgTd', bf: bd('k', 'x', 'x', 'k'), p: 'tc160' }));
        else r3.push(noneCell(1));
      }
      orgRows.push({ h: 1417, cells: r3 });
      // R4: 분야별 책임기술인 헤더 (○○분야 / 책임기술인)
      var r4 = [];
      m.groups.forEach(function (g, gi) {
        r4.push(C(g.name + '분야\n책임기술인', { cs: 2, ch: 'orgTdB', hd: true, bf: bd('k', 'k', 'k', 'k'), p: 'tc160' }));
        if (gi < ng - 1) r4.push(noneCell(1));
      });
      orgRows.push({ h: 3402, cells: r4 });
      // R5: 분야 책임기술인 등급 | 성명
      var r5 = [];
      m.groups.forEach(function (g, gi) {
        var pv = g.lead;
        r5.push(C(pv ? spacedGrade(pv.grade) : '', { ch: 'orgTd', bf: bd('k', 't', 't', 'k'), p: 'tc160' }));
        r5.push(C(pv ? pv.name : '', { ch: 'orgTd', bf: bd('t', 'k', 't', 'k'), p: 'tc160' }));
        if (gi < ng - 1) r5.push(noneCell(1));
      });
      orgRows.push({ h: 3402, cells: r5 });
      // R6: 책임기술인 상자 → 참여기술인 상자 세로 연결선 (가는 선)
      var r6 = [];
      for (var c6 = 0; c6 < orgNCols; c6++) {
        if (c6 % 3 === 0) r6.push(C('', { ch: 'orgTd', bf: bd('x', 't', 'x', 'x'), p: 'tc160' }));
        else r6.push(noneCell(1));
      }
      orgRows.push({ h: 1417, cells: r6 });
      // R7: 참여기술인 헤더 (분야별)
      var r7 = [];
      m.groups.forEach(function (g, gi) {
        var hasM = g.members.length > 0;
        r7.push(C('참여기술인', { cs: 2, ch: 'orgTdB', hd: true, bf: bd('k', 'k', 'k', hasM ? 't' : 'k'), p: 'tc160' }));
        if (gi < ng - 1) r7.push(noneCell(1));
      });
      orgRows.push({ h: 2268, cells: r7 });
      // R8~: 참여기술인 명단 (분야별 인원 수만큼 행 반복, 적은 분야는 빈 칸으로 테두리 없음)
      var maxM = 0;
      m.groups.forEach(function (g) { maxM = Math.max(maxM, g.members.length); });
      for (var mi = 0; mi < maxM; mi++) {
        var mcells = [];
        m.groups.forEach(function (g, gi) {
          var pv = g.members[mi];
          var last = (mi === g.members.length - 1);
          if (pv) {
            mcells.push(C(spacedGrade(pv.grade), { ch: 'orgTd', bf: bd('k', 't', 't', last ? 'k' : 't'), p: 'tc160' }));
            mcells.push(C(pv.name, { ch: 'orgTd', bf: bd('t', 'k', 't', last ? 'k' : 't'), p: 'tc160' }));
          } else {
            mcells.push(noneCell(1));
            mcells.push(noneCell(1));
          }
          if (gi < ng - 1) mcells.push(noneCell(1));
        });
        orgRows.push({ h: 2835, cells: mcells });
      }
      orgBlocks.push(T(orgCols, orgRows, { w: 46059, bf: 'none', inM: [142, 142, 0, 0], outM: [0, 0, 0, 0], pa: 'left160' }));
    } else {
      orgBlocks.push(P('body', '참여자 명단을 입력하면 분야별 조직표가 자동으로 만들어집니다.'));
    }
    addPage('org', '조직표', 'org', orgBlocks);

    /* 4. 착수계 — 착수계 제목 맨 위, 감독관 경유 상자 그 아래 오른쪽, 회사정보·귀하까지 한 쪽에 수납 */
    addPage('chaksu-div', '1. 착수계', 'chaksu', [P('divider', '1. 착  수  계')]);
    var ckBlocks = [
      P('docTitle', '착     수     계'),
      B(10),
      T([8776], [
        { h: 2278, cells: [C('감독관 경유', { bf: 'box40', ch: 'boxTitle', p: 'tc160' })] },
        { h: 3185, cells: [C('', { bf: 'box40', ch: 'td10', p: 'tc160' })] }
      ], { w: 8776, bf: 'box40', pa: 'right160', inM: [140, 140, 140, 140], outM: [140, 140, 140, 140] }),
      B(24),
      P('formB', '용  역  명 : ' + projectName),
      P('formB', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'),
      P('formB', '계약년월일 : ' + (m.contractDate ? fmtKoreanYMForm(m.contractDate) : '')),
      P('formB', '착수년월일 : ' + (m.startDate ? fmtKoreanYMForm(m.startDate) : '')),
      P('formB', '준공(예정)년월일 : ' + (m.endDate ? fmtKoreanDateFull(m.endDate) : '')),
      B(28), B(28),
      P('submitStmt', '위와 같이 착수계를 제출합니다.'),
      B(20),
      P('dateBold', m.submitDate ? fmtKoreanYMDate(m.submitDate) : ''),
      B(24), B(20)
    ].concat(companyBlock()).concat([
      B(24), B(24), B(24),
      clientLine()
    ]);
    addPage('chaksu', '착수계', 'chaksu', ckBlocks);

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
        P('docTitle', title),
        B(36), B(15),
        P('formB', '용  역  명 : ' + projectName),
        P('formB', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'),
        B(22),
        seonimInfoBlock(label, pv),
        B(36),
        P('body250', stmt),
        B(24),
        P('dateBold', m.submitDate ? fmtKoreanYMDate(m.submitDate) : ''),
        B(24), B(20), B(20)
      ].concat(companyBlock()).concat([
        B(24), B(24), B(24),
        clientLine()
      ]);
      addPage('seonim-' + i, title, 'seonim', bl, { seonimTitle: title, seonimKind: en.kind });
    });

    /* 6. 증명서 간지 */
    var careerSuffix = (m.lead && m.counts.fieldLeadCount > 0) ? ' - 사책·분책' : (m.counts.fieldLeadCount > 0 ? ' - 분책' : ' - 사책');
    addPage('cert-cover', '증명서 간지', 'cert', [
      B(60), B(60), B(60),
      P('certLine', '재직증명서 ' + m.counts.certCopies + '부'),
      P('certLine', '경력증명서 ' + m.counts.careerCopies + '부' + careerSuffix),
      P('certLine', '자격증 사본 ' + m.counts.certCopies + '부')
    ]);

    /* 7. 이력서 — 사업책임기술인(사책) + 모든 분야책임기술인(분책, 한 분야에 여럿이어도 전원) */
    var resumeEntries = [];
    if (m.lead) resumeEntries.push({ kind: 'lead', pv: m.lead, field: '' });
    m.groups.forEach(function (g) {
      g.leads.forEach(function (pv) { resumeEntries.push({ kind: 'fieldlead', pv: pv, field: g.name }); });
    });
    function resumeBlocks(lp) {
      var rsBlocks = [P('resumeTitle', '이     력     서')];
      rsBlocks.push(T([10556, 1468, 35596], [
        { h: 3000, cells: [C('성           명 ', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.name, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('현    주    소 ', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.address, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('생  년  월  일 ', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(lp.birth, { ch: 'resTd', a: 'l', p: 'tl160' })] },
        { h: 3000, cells: [C('주 민 등 록 번 호 ', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(maskRrn(lp.rrn), { ch: 'resTd', a: 'l', p: 'tl160' })] }
      ], { w: 47620, bf: 'none', inM: [140, 140, 140, 140], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('resumeH1', '학  력  사  항'));
      var eduLines = splitDetailLines(lp.education);
      var eduRows = eduLines.length ? eduLines.map(function (line) {
        var parts = splitPipe(line);
        return { h: 1482, cells: [C(parts[0], { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(parts[1], { ch: 'resTd', a: 'l', p: 'tl160' })] };
      }) : [{ h: 1482, cells: [C('', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resTd', a: 'l', p: 'tl160' })] }];
      rsBlocks.push(T([8000, 1400, 24600], eduRows, { w: 34000, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('h2', '경  력  사  항'));
      var careerLines = splitDetailLines(lp.career);
      var careerRows = careerLines.length ? careerLines.map(function (line) {
        var parts = splitCareerLine(line);
        return { h: 1482, cells: [
          C(parts[0], { ch: 'resTd', p: 'tc160' }), C('–', { ch: 'resTd', p: 'tc160' }), C(parts[1], { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }),
          C(parts[2], { ch: 'resOrg', a: 'l', p: 'tl160' })
        ] };
      }) : [{ h: 1482, cells: [C('', { ch: 'resTd', p: 'tc160' }), C('–', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C('', { ch: 'resOrg', a: 'l', p: 'tl160' })] }];
      rsBlocks.push(T([8912, 2152, 8912, 2152, 24477], careerRows, { w: 46605, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      rsBlocks.push(B(22), B(22));
      rsBlocks.push(P('h2', '자 격 및 면 허'));
      var licText = [lp.license, lp.licenseNo ? '(' + lp.licenseNo + ')' : ''].filter(function (x) { return x; }).join(' ');
      rsBlocks.push(T([7779, 1303, 28721], [
        { h: 1482, cells: [C(lp.licenseDate, { ch: 'resTd', p: 'tc160' }), C(':', { ch: 'resTd', p: 'tc160' }), C(licText, { ch: 'resTd', a: 'l', p: 'tl160' })] }
      ], { w: 37803, bf: 'none', inM: [510, 510, 141, 141], outM: [138, 138, 138, 138] }));
      return rsBlocks;
    }
    resumeEntries.forEach(function (en, i) {
      var title = en.kind === 'lead' ? '사업책임 이력서' : (en.field + '분야 책임기술인 이력서');
      addPage('resume-' + i, title, 'resume', resumeBlocks(en.pv), { resumeTitle: title, resumeKind: en.kind });
    });
    if (!resumeEntries.length) {
      addPage('resume-empty', '사업책임 이력서', 'resume', [
        P('resumeTitle', '이     력     서'), B(20),
        P('body', '사업책임기술인 또는 분야책임기술인(분책)을 지정하면 이력서가 자동으로 만들어지고, 생년월일·학력·경력을 입력할 수 있습니다.')
      ]);
    }

    /* 8. 자격증 사본 페이지 — 원본: 3행 큰 테두리(제목 밑 가름선만), 맨 아래 오른쪽에 [원본대조필][(인)] 2칸 상자 */
    var certCopyN = Math.min(Math.max(m.counts.certCopies, 1), 40);
    for (var ci = 0; ci < certCopyN; ci++) {
      addPage('certcopy-' + ci, '자격증 사본 ' + (ci + 1), 'certcopy', [
        T([33282, 7789, 3828], [
          { h: 5924, cells: [C('자 격 증  사 본', { cs: 3, ch: 'certCopyTitle', p: 'tc160', bf: 'bd[tttt]' })] },
          { h: 52442, cells: [C('', { cs: 3, ch: 'td10', p: 'tc160', bf: 'bd[tttx]' })] },
          { h: 700, cells: [C('', { ch: 'td10', p: 'tc160', bf: 'bd[txxx]' }), C('', { ch: 'td10', p: 'tc160', bf: 'bd[xxxx]' }), C('', { ch: 'td10', p: 'tc160', bf: 'bd[xtxx]' })] },
          { h: 2980, cells: [C('', { ch: 'td10', p: 'tc160', bf: 'bd[txxx]' }), C('원본대조필', { ch: 'td12', p: 'tc160', bf: 'bd[tttt]' }), C('(인)', { ch: 'td12', p: 'tc160', bf: 'bd[tttt]' })] },
          { h: 5719, cells: [C('', { ch: 'td10', p: 'tc160', bf: 'bd[txxt]' }), C('', { ch: 'td10', p: 'tc160', bf: 'bd[xxxt]' }), C('', { ch: 'td10', p: 'tc160', bf: 'bd[xtxt]' })] }
        ], { w: 44899, bf: 'none', inM: [510, 510, 141, 141], outM: [140, 140, 140, 140] })
      ]);
    }

    /* 9. 보안각서 */
    addPage('security-div', '3. 보안각서', 'security', [P('divider', '3. 보  안  각  서')]);
    addPage('security-rep', '대표자용 보안각서', 'security', [
      P('securityTitle', '보    안    각    서'),
      B(24),
      P('body', '본인은 ' + (m.submitDate ? fmtKoreanYMBody(m.submitDate) : '') + ' ' + withJosa(client, '과', '와') + ' 계약 체결한 「' + projectName + '」을 시행함에 있어 다음 사항을 준수할 것을 각서로 제출합니다.'),
      B(24),
      P('body', '1. 본인은 본 용역을 시행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것임은 물론 용역과업 수행 전에 용역 참여자 전원에 대하여 보안교육을 실시하고 보안각서를 징구하여 용역 시행부서에 제출할 것임.'),
      B(24),
      P('body', '2. 본인은 물론 당회사 직원이 보안 사항을 외부에 누설시켜 중대한 문제점을 야기시켰을 경우에는 누설자가 보안관계 제법규에 의거 처벌받음은 물론 회사에 대한 어떠한 제재조치를 취하여도 이의를 제기하지 않을 것임.'),
      B(24), B(24), B(24),
      P('dateBold', m.submitDate ? fmtKoreanYMDate(m.submitDate) : ''),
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
          C(maskRrn(pv.rrn), { ch: 'td10', p: 'tc160' }),
          C('', { ch: 'td10', p: 'tc160' }),
          C(pv.note, { ch: 'td10', a: 'l', p: 'tl160' })
        ] });
      });
    });
    if (!m.groups.length) {
      secRows.push({ h: 2311, cells: [C('참여자 명단을 입력하면 연명 보안각서 표가 자동으로 만들어집니다.', { cs: 7, ch: 'td10', p: 'tc160' })] });
    }
    var secTbl = applyOuterBorder(T([6634, 8030, 5517, 7929, 8572, 5383, 4192], secRows, { w: 46257, thBf: 'F1', inM: [140, 140, 140, 140], outM: [0, 0, 0, 0] }));
    addPage('security-member', '참여자 연명 보안각서', 'security', [
      P('docTitleDotum', '〈보  안  각  서〉'),
      P('body', '본인은 ' + (m.submitDate ? fmtKoreanYMBody(m.submitDate) : '') + ' ' + withJosa(client, '과', '와') + ' 계약·체결한 『' + projectName + '』을 수행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것이며, 보안사항을 누설시켜 중대한 문제점이 발생하였을 시는 어떠한 책임이라도 질 것임을 서약합니다.'),
      B(12),
      P('dateRight', m.submitDate ? fmtKoreanYMBody(m.submitDate) : ''),
      B(12),
      P('body130', toParenCorpName(companyName)),
      secTbl,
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
          C(ei === 0 ? g.name : '', { ch: 'rosterTd', p: 'tc150' }),
          C(pv.roleLabel, { ch: 'rosterTd', p: 'tc150' }),
          C(per.replace(/\s*~\s*/, '\n〜'), { ch: 'rosterTd', p: 'tc150' }),
          C(pv.name, { ch: 'rosterTd', p: 'tc150' }),
          C(maskRrn(pv.rrn), { ch: 'rosterTd', p: 'tc150' }),
          C(lic || '-', { ch: 'rosterTd', p: 'tc150' }),
          C(pv.note, { ch: 'rosterTd', a: 'l', p: 'tl150' })
        ] });
      });
    });
    if (!m.groups.length) {
      rosterRows.push({ h: 2864, cells: [C('참여자 명단을 입력하면 과업참여기술자 명단 표가 자동으로 만들어집니다.', { cs: 7, ch: 'td10', p: 'tc160' })] });
    }
    var rosterPeriod = (m.startDate || m.endDate) ? (fmtDash(m.startDate).replace(/-/g, '.') + '. ∼ ' + fmtDash(m.endDate).replace(/-/g, '.') + '.') : '';
    var rosterTbl = applyOuterBorder(T([6033, 8091, 7386, 4184, 7629, 9693, 3296], rosterRows, { w: 46312, thBf: 'EA', inM: [140, 140, 140, 140], outM: [140, 140, 140, 140] }));
    addPage('roster', '과업참여기술자 명단', 'roster', [
      B(24),
      P('docTitle', '〈과업참여기술자 명단〉'),
      P('rosterLine', '용  역  명 : ' + projectName),
      P('rosterLine130', '', { runs: [
        { x: '용  역  기  간 : ' + rosterPeriod + '        ', ch: 'body' },
        { x: toParenCorpName(companyName), ch: 'rosterCo' }
      ] }),
      rosterTbl,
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
    var schTbl = applyOuterBorder(T(schCols, schRows, { w: 45805, thBf: 'EA', inM: [0, 0, 0, 0], outM: [141, 141, 141, 141] }));
    addPage('schedule', '예정공정표', 'schedule', [
      P('docTitle', '예  정  공  정  표'),
      B(14),
      schTbl
    ]);

    /* 12. 설계내역서 */
    addPage('design-div', '6. 설계내역서', 'design', [P('divider', '6. 설계내역서')]);

    applyAutoFit(pages);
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
    if (end === '현재') end = '현    재';
    return [start, end, parts[1]];
  }
  var RESUME_PROJECT_MAX = 3;
  function ymDot(s) {
    var m = str(s).match(/^\s*(\d{4})\s*[.\-\/]\s*(\d{1,2})/);
    return m ? m[1] + '. ' + pad2(+m[2]) : trim(s);
  }
  function projPeriodText(pr) {
    pr = pr || {};
    var a = str(pr.start).match(/^\s*(\d{4})\s*[.\-\/]\s*(\d{1,2})/);
    var e0 = trim(pr.end);
    var b = (!e0 || e0 === '현재' || /근\s*무\s*중/.test(e0)) ? '현재' : (function () {
      var m = e0.match(/^\s*(\d{4})\s*[.\-\/]\s*(\d{1,2})/);
      return m ? m[1] + '.' + pad2(+m[2]) : e0;
    })();
    return (a ? a[1] + '.' + pad2(+a[2]) : trim(pr.start)) + '~' + b;
  }
  function spacedGrade(grade) {
    var g = trim(grade);
    if (!g) return '';
    if (g.length === 2) return g.charAt(0) + '  ' + g.charAt(1);
    return g;
  }
  // 줄바꿈 예상 줄 수 — HWP/브라우저 인쇄 공통 (한글 1.0em, 영문·공백 0.5em, 보수적으로 0.93배)
  function textUnits(s) {
    var u = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var c = s.charCodeAt(i);
      if (c > 0x2E80) u += 1.0;                       // 한글·한자·전각 기호
      else if (ch === ' ') u += 0.35;                  // 공백
      else if (ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === '·' || ch === '-' || ch === '~') u += 0.3;
      else u += 0.5;                                   // 영문·숫자 등
    }
    return u;
  }
  function wrapCount(text, pt, availHwput) {
    var t = str(text).replace(/\r/g, '');
    if (!t) return 0;
    var em = Math.max(1, (Number(availHwput) || 46488) / (Math.max(1, Number(pt) || 12) * 100));
    var cap = Math.max(3, em * 0.95);
    var total = 0;
    t.split('\n').forEach(function (line) {
      total += Math.max(1, Math.ceil(textUnits(line) / cap));
    });
    return total;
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

  /* ---------- 건설기술인 경력증명서(별지 제18호) 텍스트 파싱 ---------- */
  // pdf.js textContent.items → 위치 기반 줄·구획 복원 (모두 브라우저 로컬에서만 처리)
  function pdfItemsToLines(items, pageH) {
    pageH = Number(pageH) || 842;
    var toks = [];
    (items || []).forEach(function (it) {
      if (!it || typeof it.str !== 'string') return;
      var s = it.str.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      if (!s) return;
      var tr = it.transform || [1, 0, 0, 1, 0, 0];
      var x = Number(tr[4]) || 0;
      var y = pageH - (Number(tr[5]) || 0);
      var w = Number(it.width) || 0;
      toks.push({ s: s, x: x, y: y, w: w });
    });
    toks.sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });
    var raw = [];
    toks.forEach(function (t) {
      var ln = null;
      for (var i = raw.length - 1; i >= 0; i--) {
        if (Math.abs(raw[i].y - t.y) <= 2.0) { ln = raw[i]; break; }
      }
      if (!ln) { ln = { y: t.y, items: [] }; raw.push(ln); }
      ln.items.push(t);
    });
    var out = [];
    raw.forEach(function (ln) {
      ln.items.sort(function (a, b) { return a.x - b.x; });
      var segs = [];
      var cur = null;
      ln.items.forEach(function (it) {
        if (!cur) { cur = { x: it.x, x1: it.x + it.w, t: it.s }; return; }
        var gap = it.x - cur.x1;
        if (gap > 5.0) {
          segs.push(cur);
          cur = { x: it.x, x1: it.x + it.w, t: it.s };
        } else {
          if (gap > 0.7) cur.t += ' ';
          cur.t += it.s;
          if (it.x + it.w > cur.x1) cur.x1 = it.x + it.w;
        }
      });
      if (cur) segs.push(cur);
      var sum = 0;
      ln.items.forEach(function (i2) { sum += i2.y; });
      out.push({ y: Math.round(sum / ln.items.length * 10) / 10, segs: segs });
    });
    out.sort(function (a, b) { return a.y - b.y; });
    return out;
  }

  function pickBand(lines, xlo, xhi, ylo, yhi) {
    var parts = [];
    lines.forEach(function (l) {
      if (l.y < ylo || l.y > yhi) return;
      l.segs.forEach(function (s) {
        if (s.x >= xlo && s.x < xhi) parts.push({ y: l.y, x: s.x, t: s.t });
      });
    });
    parts.sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });
    return parts.map(function (p) { return p.t; }).join(' ').replace(/\s+/g, ' ').trim();
  }
  function cleanDashDate(s) { return str(s).replace(/[^0-9.]/g, ''); }
  function fmtCertDateDot(s) {
    var m = cleanDashDate(s).match(/^(\d{4})\.(\d{2})\.(\d{2})/);
    return m ? m[1] + '. ' + m[2] + '. ' + m[3] : trim(s);
  }
  function fmtCertYearMonth(s) {
    var m = cleanDashDate(s).match(/^(\d{4})\.(\d{2})/);
    return m ? m[1] + '. ' + m[2] : trim(s);
  }
  function certBirthText(raw) {
    var m = str(raw).match(/^(\d{2})\.(\d{2})\.(\d{2})/);
    if (!m) return trim(raw);
    var yy = +m[1];
    var y = yy <= 26 ? 2000 + yy : 1900 + yy;
    return y + '년  ' + m[2] + '월  ' + m[3] + '일';
  }
  function certRrnPrefix(raw) {
    var m = str(raw).match(/^(\d{2})\.(\d{2})\.(\d{2})/);
    return m ? m[1] + m[2] + m[3] + '-' : '';
  }
  function parseCertSummary(items, pageH) {
    var lines = pdfItemsToLines(items, pageH);
    var has = false;
    lines.forEach(function (l) { l.segs.forEach(function (s) { if (/성명\(한글\)|인적사항|생년월일/.test(s.t)) has = true; }); });
    if (!has) return null;
    var out = { name: '', nameHanja: '', birthRaw: '', address: '', gradeMajor: '', gradeSpec: '', licenses: [], educations: [], employments: [] };
    lines.forEach(function (l) {
      var ss = l.segs;
      for (var i = 0; i < ss.length; i++) {
        var s = ss[i];
        if (/성명\(한글\)/.test(s.t)) {
          var rest = trim(s.t.replace(/^.*성명\(한글\)\s*/, ''));
          if (rest) out.name = rest;
          else if (ss[i + 1] && ss[i + 1].x >= s.x + 20) out.name = trim(ss[i + 1].t);
        }
        if (/^\(한자\)/.test(s.t)) {
          var hj = trim(s.t.replace(/^\(한자\)\s*/, ''));
          if (hj) out.nameHanja = hj;
          else if (ss[i + 1] && ss[i + 1].x >= s.x + 15) out.nameHanja = trim(ss[i + 1].t);
        }
        if (s.t === '생년월일') {
          for (var j = i + 1; j < ss.length; j++) { if (ss[j].x > s.x + 40) { out.birthRaw = trim(ss[j].t); break; } }
        }
        if (s.t === '주소') {
          for (var k = i + 1; k < ss.length; k++) { if (ss[k].x > s.x + 20) { out.address = trim(ss[k].t); break; } }
        }
      }
    });
    // 등급: 설계·시공 등 그룹의 직무분야/전문분야 (첫 직무분야 헤더 아래 줄)
    for (var li = 0; li < lines.length; li++) {
      var seg = lines[li].segs;
      if (seg.some(function (s) { return s.t === '직무분야' && s.x < 150; })) {
        var y0 = lines[li].y;
        var vals = [];
        for (var lj = 0; lj < lines.length; lj++) {
          if (lines[lj].y >= y0 + 8 && lines[lj].y <= y0 + 22) {
            lines[lj].segs.forEach(function (s) {
              if (s.x >= 100 && s.x < 320 && !/\*/.test(s.t)) vals.push(s);
            });
          }
        }
        vals.sort(function (a, b) { return a.x - b.x; });
        out.gradeMajor = vals.filter(function (s) { return s.x < 200; }).map(function (s) { return s.t; }).join('');
        out.gradeSpec = vals.filter(function (s) { return s.x >= 200 && s.x < 320; }).map(function (s) { return s.t; }).join('');
        break;
      }
    }
    // 국가기술자격: 합격일(날짜)+등록번호 줄
    lines.forEach(function (l) {
      var ss = l.segs;
      var dt = null, rg = null, nm = null;
      ss.forEach(function (s) {
        if (/^\d{4}\.\d{2}\.\d{2}$/.test(s.t) && s.x >= 150 && s.x < 240) dt = s.t;
        if (s.x >= 240 && /^[0-9][0-9A-Za-z\-]+$/.test(s.t)) rg = s.t;
      });
      if (dt && rg) {
        ss.forEach(function (s) { if (s.x < 180 && !nm && !/^종목/.test(s.t)) nm = trim(s.t); });
        out.licenses.push({ name: nm || '', passDate: dt, regNo: rg });
      }
    });
    // 학력
    var eduStart = false;
    for (var ei = 0; ei < lines.length; ei++) {
      var es = lines[ei].segs;
      if (es.some(function (s) { return s.t === '졸업일'; })) { eduStart = true; continue; }
      if (!eduStart) continue;
      if (es.some(function (s) { return s.t === '학력'; })) break;
      if (es.length && /^\d{4}\.\d{2}\.\d{2}$/.test(es[0].t)) {
        var edu = { date: es[0].t, school: '', dept: '', degree: '' };
        es.forEach(function (s) {
          if (s.x > 100 && s.x < 300) edu.school = trim(edu.school + ' ' + s.t);
          else if (s.x >= 300 && s.x < 470) edu.dept = trim(edu.dept + ' ' + s.t);
          else if (s.x >= 470) edu.degree = trim(edu.degree + ' ' + s.t);
        });
        out.educations.push(edu);
      }
    }
    // 근무처 (좌/우 두 칸씩)
    var empStart = false;
    for (var mi = 0; mi < lines.length; mi++) {
      var ms = lines[mi].segs;
      if (ms.some(function (s) { return s.t === '근무기간'; })) { empStart = true; continue; }
      if (!empStart || lines[mi].y > 780) continue;
      var sides = [
        { start: ms.filter(function (s) { return s.x < 100 && /^\d{4}\.\d{2}\.\d{2}\s*~$/.test(s.t); })[0], clo: 110, chi: 300, elo: 0, ehi: 100 },
        { start: ms.filter(function (s) { return s.x >= 300 && s.x < 380 && /^\d{4}\.\d{2}\.\d{2}\s*~$/.test(s.t); })[0], clo: 370, chi: 600, elo: 300, ehi: 380 }
      ];
      sides.forEach(function (sd) {
        if (!sd.start) return;
        var st = trim(sd.start.t.replace('~', ''));
        var comp = ms.filter(function (s) { return s.x >= sd.clo && s.x < sd.chi && s !== sd.start; }).map(function (s) { return s.t; }).join(' ').trim();
        var end = '', extra = '';
        for (var ni = mi + 1; ni < lines.length; ni++) {
          if (lines[ni].y < lines[mi].y + 6) continue;
          if (lines[ni].y > lines[mi].y + 13) break;
          lines[ni].segs.forEach(function (s) {
            if (s.x >= sd.elo && s.x < sd.ehi) {
              if (/^\d{4}\.\d{2}\.\d{2}$/.test(s.t)) end = s.t;
              else if (/근/.test(s.t) && /중/.test(s.t)) end = '현재';
            }
            if (s.x >= sd.clo && s.x < sd.chi && /^現/.test(s.t)) extra = ' ' + s.t;
          });
        }
        out.employments.push({ start: st, end: end, company: comp + extra });
      });
    }
    return out;
  }

  function parseCertProjects(items, pageH) {
    var lines = pdfItemsToLines(items, pageH);
    var isTech = false;
    lines.forEach(function (l) { l.segs.forEach(function (s) { if (/기술경력/.test(s.t)) isTech = true; }); });
    if (!isTech) return [];
    var anchors = [];
    lines.forEach(function (l) {
      if (l.y <= 150 || l.y >= 700) return;
      if (l.segs.some(function (s) { return s.t.replace(/\s+/g, '') === '~' && s.x >= 40 && s.x <= 62; })) anchors.push(l.y);
    });
    var out = [];
    anchors.forEach(function (ay) {
      function col(xlo, xhi, ylo, yhi) { return pickBand(lines, xlo, xhi, ay + ylo, ay + yhi); }
      var startFull = col(20, 45, -14, -4);
      var startM = startFull.match(/^\d{4}\.\d{2}\.\d{2}/);
      if (!startM) return;
      var start = startM[0];
      var endFull = col(20, 45, 4, 14);
      var endM = endFull.match(/^\d{4}\.\d{2}\.\d{2}/);
      var end = endM ? endM[0] : (/근\s*무\s*중/.test(endFull) ? '현재' : '');
      var daysFull = col(20, 80, 17, 34);
      var dm = daysFull.match(/\(\s*\d+\s*일\s*\)/);
      var name = col(60, 375, -32, -15);
      if (!name) return;
      out.push({
        start: start, end: end, days: dm ? dm[0] : '',
        name: name, client: col(60, 225, -13, 2), workType: col(225, 378, -13, 2),
        dutyField: col(378, 446, -32, -15), specialty: col(378, 446, -13, 2),
        task: col(446, 543, -32, -15), position: col(446, 543, -13, 2)
      });
    });
    return out;
  }

  // 파싱 결과 → 이력서 필드 매핑 (증명서에 없는 주민등록번호 뒷자리 등은 수동 입력 안내)
  function mapCertToPerson(parsed, existing) {
    var s = parsed.summary || {};
    var projects = (parsed.projects || []).slice();
    projects.sort(function (a, b) { return str(b.start).localeCompare(str(a.start)); });
    var total = projects.length;
    var stored = projects.slice(0, 60);
    var grade = '';
    var gm = (s.gradeMajor || '').match(/(특급|고급|중급|초급)$/);
    var gs = (s.gradeSpec || '').match(/(특급|고급|중급|초급)$/);
    if (gs) grade = gs[1]; else if (gm) grade = gm[1];
    var lic = (s.licenses && s.licenses[0]) || null;
    var eduLines = (s.educations || []).map(function (e) {
      var deg = str(e.degree).replace(/\[.*?\]/g, '').trim();
      var txt = trim(e.school) + (trim(e.dept) ? ' ' + trim(e.dept) : '');
      if (deg) txt += ' (' + deg + ')';
      return fmtCertDateDot(e.date) + ' | ' + txt;
    });
    var careerLines = (s.employments || []).map(function (e) {
      return fmtCertYearMonth(e.start) + ' ~ ' + (e.end === '현재' ? '현재' : fmtCertYearMonth(e.end)) + ' | ' + trim(e.company);
    });
    var rrnPrefix = certRrnPrefix(s.birthRaw);
    var ex = existing || {};
    var rrn = '';
    if (rrnPrefix) {
      rrn = rrnPrefix;
      if (ex.rrn && str(ex.rrn).replace(/\s+/g, '').indexOf(rrnPrefix) === 0) rrn = ex.rrn;
      else rrn = rrnPrefix + '*******';
    }
    var fields = {
      grade: grade,
      gradeDetail: [s.gradeMajor, s.gradeSpec].filter(function (x) { return x; }).join(' / '),
      rrn: rrn || ex.rrn || '',
      address: trim(s.address) || ex.address || '',
      birth: s.birthRaw ? certBirthText(s.birthRaw) : (ex.birth || ''),
      // 증명서에 일부 값만 있는 경우(종목만 있고 등록번호가 비는 등) 없는 필드는 기존 값을 지우지 않는다.
      license: lic && trim(lic.name) ? trim(lic.name) : (ex.license || ''),
      licenseDate: lic && trim(lic.passDate) ? fmtCertDateDot(lic.passDate) : (ex.licenseDate || ''),
      licenseNo: lic && trim(lic.regNo) ? trim(lic.regNo) : (ex.licenseNo || ''),
      education: eduLines.length ? eduLines.join('\n') : (ex.education || ''),
      career: careerLines.length ? careerLines.join('\n') : (ex.career || ''),
      projects: stored,
      projectsTotal: total
    };
    var notes = [];
    if (rrnPrefix) {
      var tail = str(ex.rrn || '').replace(/\s+/g, '').split('-')[1] || '';
      if (!/^[1-9]/.test(tail) || /\*/.test(tail)) notes.push('주민등록번호 뒷자리 7자리는 증명서에 없어 직접 입력해야 합니다 (앞자리 ' + rrnPrefix.replace('-', '') + ' 반영).');
    }
    if (!lic) notes.push('국가기술자격 정보를 찾지 못했습니다.');
    if (!eduLines.length) notes.push('학력 정보를 찾지 못했습니다.');
    if (!careerLines.length) notes.push('근무처(경력) 정보를 찾지 못했습니다.');
    return { fields: fields, notes: notes, projectsTotal: total, licenses: s.licenses || [], summary: s };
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
          birth: str(d.birth), education: str(d.education), career: str(d.career), licenseDate: str(d.licenseDate),
          certLicense: str(d.certLicense), certLicenseNo: str(d.certLicenseNo),
          gradeDetail: str(d.gradeDetail),
          projects: Array.isArray(d.projects) ? d.projects.filter(function (x) { return x && typeof x === 'object'; }).map(function (x) {
            return {
              start: str(x.start), end: str(x.end), days: str(x.days), name: str(x.name), client: str(x.client),
              workType: str(x.workType), dutyField: str(x.dutyField), specialty: str(x.specialty), task: str(x.task), position: str(x.position)
            };
          }) : [],
          projectsTotal: Number(d.projectsTotal) || (Array.isArray(d.projects) ? d.projects.length : 0)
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
    fmtKoreanYMForm: fmtKoreanYMForm,
    fmtKoreanYMDate: fmtKoreanYMDate,
    fmtKoreanYMBody: fmtKoreanYMBody,
    fmtKoreanDateFull: fmtKoreanDateFull,
    fmtDash: fmtDash,
    fmtIsoMonth: fmtIsoMonth,
    RESUME_PROJECT_MAX: RESUME_PROJECT_MAX,
    projPeriodText: projPeriodText,
    pdfItemsToLines: pdfItemsToLines,
    parseCertSummary: parseCertSummary,
    parseCertProjects: parseCertProjects,
    mapCertToPerson: mapCertToPerson,
    textUnits: textUnits,
    wrapCount: wrapCount,
    estPageH: estPageH,
    estParaH: estParaH,
    estTableH: estTableH,
    PAGE_BODY_H: PAGE_BODY_H,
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
    DETAIL_STANDARD_ORDER_7: DETAIL_STANDARD_ORDER_7,
    DETAIL_STANDARD_ORDER_WIDE: DETAIL_STANDARD_ORDER_WIDE,
    maskSecurityRrn: maskRrn,
    maskRrn: maskRrn,
    stripPostalCode: stripPostalCode,
    stripParentheses: stripParentheses,
    toParenCorpName: toParenCorpName,
    widthEm: widthEm,
    fitCharSpacing: fitCharSpacing,
    fitAddressLine: fitAddressLine,
    reconstructPdfLines: reconstructPdfLines,
    parseContractLines: parseContractLines,
    suggestClient: suggestClient,
    prettyAddress: prettyAddress,
    prettifyProjectName: prettifyProjectName,
    gradeTitle: gradeTitle,
    roleLabel: roleLabel,
    fitOneLine: fitOneLine,
    buildModel: buildModel,
    buildDoc: buildDoc,
    emptyState: emptyState,
    sampleState: sampleState,
    normalizeState: normalizeState
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ChaksuCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
