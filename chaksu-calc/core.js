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
    var lines = str(text).replace(/\r\n?/g, '\n').split('\n');
    var grid = [];
    lines.forEach(function (line) {
      if (!trim(line)) return;
      var parts;
      if (line.indexOf('\t') >= 0) parts = line.split('\t');
      else if (line.indexOf(',') >= 0) parts = line.split(',');
      else parts = line.split(/\s{2,}/);
      grid.push(parts.map(function (p) { return trim(p); }));
    });
    if (!grid.length) return null;
    var maxCols = 0;
    grid.forEach(function (r) { maxCols = Math.max(maxCols, r.length); });
    grid.forEach(function (r) { while (r.length < maxCols) r.push(''); });
    return grid;
  }

  /* ---------- 격자 → 참여자 행 ---------- */
  function mapGridToRows(grid) {
    if (!grid || !grid.length) return [];
    var headerIdx = -1;
    for (var i = 0; i < Math.min(grid.length, 3); i++) {
      var joined = grid[i].join(' ');
      if (/책임분야|분야|성명|이름|비고|참여업무/.test(joined) && !/^[\s]*$/.test(joined)) { headerIdx = i; break; }
    }
    var fIdx = 0, nIdx = 1, noteIdx = 2;
    if (headerIdx >= 0) {
      var hdr = grid[headerIdx];
      for (var c = 0; c < hdr.length; c++) {
        var h = trim(hdr[c]);
        if (/분야/.test(h)) fIdx = c;
        if (/성명|이름/.test(h)) nIdx = c;
        if (/비고|역할/.test(h)) noteIdx = c;
      }
    }
    var rows = [];
    var lastField = '';
    var start = headerIdx >= 0 ? headerIdx + 1 : 0;
    for (var r = start; r < grid.length; r++) {
      var line = grid[r];
      var field = trim(line[fIdx]);
      var name = trim(line[nIdx]).replace(/\s+/g, ' ');
      var note = trim(line[noteIdx]);
      if (!name && !field) continue;
      if (!name) continue;
      var role = 'member';
      var hay = field + ' ' + note;
      if (/사업책임/.test(hay)) role = 'lead';
      else if (/분책|직무분야/.test(hay)) role = 'fieldlead';
      else if (/분참/.test(hay)) role = 'member';
      if (role === 'lead') {
        field = '';
        lastField = '';
      } else {
        if (!field) field = lastField;
        else lastField = field;
      }
      rows.push({ field: field, name: name, role: role });
    }
    return rows;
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
  var BLANK_SIZE_CHAR = { 4: 'blk4', 8: 'blk8', 14: 'blk14', 20: 'blk20', 28: 'blk28', 40: 'blk40' };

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
    function B(size) { return { t: 'p', s: 'blank', size: size || 8 }; }
    function C(x, o) { return Object.assign({ x: str(x) }, o || {}); }
    function T(cols, rows, o) { return Object.assign({ t: 'table', cols: cols, rows: rows }, o || {}); }
    function tableBlocks(rowsArr) { return rowsArr.map(function (r) { return { t: 'table', cols: r.cols, rows: r.rows, bf: r.bf, mx: r.mx }; }); }

    var projectName = p.projectName || '';
    var client = p.client || '';
    var companyName = p.companyName || '';
    var ceoName = p.ceoName || '';
    var companyAddress = p.companyAddress || '';

    function signLine() {
      return '대 표 이 사   ' + spacedName(ceoName) + '  (인)';
    }
    function companyFooter() {
      return [
        B(20),
        P('bodyCenter', companyAddress),
        P('company', companyName),
        P('company', signLine()),
        B(20),
        P('client', client ? client + ' 귀하' : '귀하')
      ];
    }

    /* 1. 표지 */
    addPage('cover', '표지', 'cover', [
      B(40), B(28), B(40),
      P('coverProject', projectName || '(용역명을 입력하세요)'),
      B(40), B(20),
      P('coverTitle', '착  수  계'),
      B(40), B(20),
      P('coverDate', m.coverMonth || '(제출 연월)')
    ]);

    /* 2. 목차 */
    var toc = [
      P('tocTitle', '목     차'),
      B(14),
      P('tocItem', '■ 참여기술자 조직표'),
      P('tocItem', '1. 착수계'),
      P('tocItem', '2. 선임계'),
      P('tocItem', '    - 사업 책임기술인 선임계'),
      P('tocItem', '    - 분야별 책임기술인 선임계')
    ];
    m.groups.forEach(function (g) { toc.push(P('tocItem', '        * ' + g.name)); });
    toc.push(P('tocItem', '3. 보안각서'));
    toc.push(P('tocItem', '4. 과업참여자 명단'));
    toc.push(P('tocItem', '5. 예정공정표'));
    toc.push(P('tocItem', '6. 설계내역서'));
    addPage('toc', '목차', 'toc', toc);

    /* 3. 과업수행조직표 */
    var orgBlocks = [P('docTitle', '〈과업수행조직표〉'), B(14)];
    var orgF = Math.max(m.groups.length, 1);
    var orgCols = []; for (var oc = 0; oc < orgF; oc++) orgCols.push(1);
    var orgRows = [];
    orgRows.push({ h: 1300, cells: [C('사업책임기술인', { cs: orgF, hd: true, a: 'c' })] });
    orgRows.push({
      h: 1500,
      cells: [C(leadSummary(m.lead), { cs: orgF, a: 'c', sz: 'bodyB' })]
    });
    if (m.groups.length) {
      orgRows.push({ h: 1500, cells: m.groups.map(function (g) { return C(g.name + '분야\n책임기술인', { hd: true, a: 'c' }); }) });
      orgRows.push({ h: 1500, cells: m.groups.map(function (g) { return C(memberCell(g.lead), { a: 'c', sz: 'sm' }); }) });
      orgRows.push({ h: 1200, cells: m.groups.map(function () { return C('참여기술인', { hd: true, a: 'c' }); }) });
      var maxM = 0;
      m.groups.forEach(function (g) { maxM = Math.max(maxM, g.members.length); });
      for (var mi = 0; mi < maxM; mi++) {
        orgRows.push({
          h: 1500,
          cells: m.groups.map(function (g) { return C(memberCell(g.members[mi]), { a: 'c', sz: 'sm' }); })
        });
      }
    } else {
      orgRows.push({ cells: [C('참여자 명단을 입력하면 분야별 조직표가 자동으로 만들어집니다.', { cs: orgF, a: 'c' })] });
    }
    orgBlocks.push(T(orgCols, orgRows));
    addPage('org', '조직표', 'org', orgBlocks);

    /* 4. 착수계 */
    addPage('chaksu-div', '1. 착수계', 'chaksu', [B(40), B(40), B(40), B(40), P('divider', '1. 착  수  계')]);
    var ckBlocks = [P('docTitle', '착     수     계'), B(8)];
    ckBlocks.push(T([1, 1], [{ h: 1700, cells: [C('감독관 경유', { a: 'l' }), C('')] }]));
    ckBlocks.push(B(14));
    ckBlocks.push(P('form', '용  역  명 : ' + projectName));
    ckBlocks.push(P('form', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'));
    ckBlocks.push(P('form', '계약년월일 : ' + fmtKoreanDate(m.contractDate)));
    ckBlocks.push(P('form', '착수년월일 : ' + fmtKoreanDate(m.startDate)));
    ckBlocks.push(P('form', '준공(예정)년월일 : ' + fmtKoreanDate(m.endDate)));
    ckBlocks.push(B(20));
    ckBlocks.push(P('bodyCenter', '위와 같이 착수계를 제출합니다.'));
    ckBlocks.push(B(14));
    ckBlocks.push(P('bodyCenter', fmtKoreanDate(m.submitDate)));
    ckBlocks = ckBlocks.concat(companyFooter());
    addPage('chaksu', '착수계', 'chaksu', ckBlocks);

    /* 5. 선임계 */
    addPage('seonim-div', '2. 선임계', 'seonim', [B(40), B(40), B(40), B(40), P('divider', '2. 선  임  계')]);
    var seonimEntries = [];
    if (m.lead) seonimEntries.push({ kind: 'lead', pv: m.lead, field: '' });
    m.groups.forEach(function (g) {
      g.leads.forEach(function (pv) { seonimEntries.push({ kind: 'fieldlead', pv: pv, field: g.name }); });
    });
    if (!seonimEntries.length) {
      addPage('seonim-empty', '선임계', 'seonim', [
        P('docTitle', '선  임  계'), B(20),
        P('bodyCenter', '사업책임(사책) 또는 분야책임(분책)을 지정하면 선임계가 자동으로 생성됩니다.')
      ]);
    }
    seonimEntries.forEach(function (en, i) {
      var pv = en.pv;
      var title = en.kind === 'lead' ? '사업책임기술인 선임계' : (en.field + '분야 책임기술인 선임계');
      var label = en.kind === 'lead' ? '사업책임기술인' : '분야책임기술인';
      var bl = [P('docTitle', title), B(14)];
      bl.push(P('form', '용  역  명 : ' + projectName));
      bl.push(P('form', '계 약 금  액 : ' + m.amountKor + '  (￦' + m.amountComma + ')'));
      bl.push(B(14));
      bl.push(P('form', label + ' :  성      명 : ' + spacedName(pv.name)));
      bl.push(P('form', '   주      소 : ' + pv.address));
      bl.push(P('form', '   주민등록번호 : ' + pv.rrn));
      bl.push(P('form', '   기술면허종별 : ' + pv.license));
      bl.push(P('form', '   기술면허번호 : ' + pv.licenseNo));
      bl.push(B(14));
      var stmt;
      if (en.kind === 'lead') {
        stmt = '상기 사업책임기술인 ' + withJosa(spacedName(pv.name), '을', '를') + ' 선임하였기에 재직증명서 및 경력증명서, 이력서, 국가기술자격증 사본을 첨부하여 제출합니다.';
      } else {
        stmt = '상기 분야책임기술인 ' + withJosa(spacedName(pv.name), '을', '를') + ' 선임하였기에 재직증명서 및 경력증명서, 국가기술자격증 사본을 첨부하여 제출합니다.';
      }
      bl.push(P('body', stmt));
      bl.push(B(14));
      bl.push(P('bodyCenter', fmtKoreanDate(m.submitDate)));
      bl = bl.concat(companyFooter());
      var sec = 'seonim';
      addPage('seonim-' + i, title, sec, bl, { seonimTitle: title, seonimKind: en.kind });
    });

    /* 6. 증명서 간지 */
    addPage('cert-cover', '증명서 간지', 'cert', [
      B(40), B(40), B(40), B(40),
      P('certLine', '재직증명서 ' + m.counts.certCopies + '부'),
      P('certLine', '경력증명서 ' + m.counts.careerCopies + '부 - 사책'),
      P('certLine', '자격증 사본 ' + m.counts.certCopies + '부')
    ]);

    /* 7. 사업책임 이력서 */
    if (m.lead) {
      var lp = m.lead;
      var rsBlocks = [
        P('docTitle', '이     력     서'), B(8),
        P('form', '성           명 : ' + lp.name),
        P('form', '현    주    소 : ' + lp.address),
        P('form', '생  년  월  일 : ' + lp.birth),
        P('form', '주 민 등 록 번 호 : ' + lp.rrn),
        B(10),
        P('h2', '학  력  사 항')
      ];
      var eduLines = splitDetailLines(lp.education);
      var eduRows = eduLines.length ? eduLines.map(function (line) {
        var parts = splitPipe(line);
        return { cells: [C(parts[0], { a: 'c', sz: 'sm' }), C(parts[1], { a: 'l', sz: 'sm' })] };
      }) : [{ cells: [C('', { a: 'c' }), C('', { a: 'l' })] }];
      rsBlocks.push(T([28, 72], eduRows, { bf: 'line', h: 1100 }));
      rsBlocks.push(B(10));
      rsBlocks.push(P('h2', '경  력  사  항'));
      var careerLines = splitDetailLines(lp.career);
      var careerRows = careerLines.length ? careerLines.map(function (line) {
        var parts = splitPipe(line);
        return { cells: [C(parts[0], { a: 'c', sz: 'sm' }), C(parts[1], { a: 'l', sz: 'sm' })] };
      }) : [{ cells: [C('', { a: 'c' }), C('', { a: 'l' })] }];
      rsBlocks.push(T([28, 72], careerRows, { bf: 'line', h: 1100 }));
      rsBlocks.push(B(10));
      rsBlocks.push(P('h2', '자 격 및 면 허'));
      var licRows = [];
      if (lp.license || lp.licenseNo || lp.licenseDate) {
        licRows.push({ cells: [C(lp.licenseDate, { a: 'c', sz: 'sm' }), C(lp.license, { a: 'l', sz: 'sm' }), C(lp.licenseNo, { a: 'l', sz: 'sm' })] });
      } else {
        licRows.push({ cells: [C('', { a: 'c' }), C('', { a: 'l' }), C('', { a: 'l' })] });
      }
      rsBlocks.push(T([24, 42, 34], licRows, { bf: 'line', h: 1100 }));
      addPage('resume', '사업책임 이력서', 'resume', rsBlocks);
    } else {
      addPage('resume', '사업책임 이력서', 'resume', [
        P('docTitle', '이     력     서'), B(20),
        P('bodyCenter', '사업책임기술인을 지정하면 이력서가 자동으로 만들어지고, 생년월일·학력·경력을 입력할 수 있습니다.')
      ]);
    }

    /* 8. 자격증 사본 페이지 */
    var certCopyN = Math.min(Math.max(m.counts.certCopies, 1), 40);
    for (var ci = 0; ci < certCopyN; ci++) {
      addPage('certcopy-' + ci, '자격증 사본 ' + (ci + 1), 'certcopy', [
        P('docTitle', '자 격 증  사 본'),
        B(40), B(40), B(20),
        B(40), B(20),
        P('right', '원본대조필'),
        P('right', '(인)')
      ]);
    }

    /* 9. 보안각서 */
    addPage('security-div', '3. 보안각서', 'security', [B(40), B(40), B(40), B(40), P('divider', '3. 보  안  각  서')]);
    addPage('security-rep', '대표자용 보안각서', 'security', [
      P('docTitle', '보    안    각    서'), B(14),
      P('body', '본인은 ' + fmtKoreanDate(m.submitDate) + ' ' + withJosa(client, '과', '와') + ' 계약 체결한 「' + projectName + '」을 시행함에 있어 다음 사항을 준수할 것을 각서로 제출합니다.'),
      B(8),
      P('body', '1. 본인은 본 용역을 시행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것임은 물론 용역과업 수행 전에 용역 참여자 전원에 대하여 보안교육을 실시하고 보안각서를 징구하여 용역 시행부서에 제출할 것임.'),
      B(6),
      P('body', '2. 본인은 물론 당회사 직원이 보안 사항을 외부에 누설시켜 중대한 문제점을 야기시켰을 경우에는 누설자가 보안관계 제법규에 의거 처벌받음은 물론 회사에 대한 어떠한 제재조치를 취하여도 이의를 제기하지 않을 것임.'),
      B(20),
      P('bodyCenter', fmtKoreanDate(m.submitDate))
    ].concat(companyFooter()));

    var secRows = [{ cells: [
      C('분 야', { hd: true, a: 'c' }), C('참 여 업 무', { hd: true, a: 'c' }), C('직 위', { hd: true, a: 'c' }),
      C('성 명', { hd: true, a: 'c' }), C('주민등록번호', { hd: true, a: 'c' }), C('날 인', { hd: true, a: 'c' }), C('비고', { hd: true, a: 'c' })
    ] }];
    m.groups.forEach(function (g, gi) {
      var entries = [];
      if (gi === 0 && m.lead) entries.push(m.lead);
      entries = entries.concat(g.views);
      entries.forEach(function (pv, ei) {
        var cells = [];
        if (ei === 0) cells.push(C(g.name, { rs: entries.length, a: 'c', sz: 'xs' }));
        cells.push(C(pv.roleLabel, { a: 'c', sz: 'xs' }));
        cells.push(C(pv.position, { a: 'c', sz: 'xs' }));
        cells.push(C(pv.name, { a: 'c', sz: 'xs' }));
        cells.push(C(pv.rrn, { a: 'c', sz: 'xs' }));
        cells.push(C('', { a: 'c', sz: 'xs' }));
        cells.push(C(pv.note, { a: 'l', sz: 'xs' }));
        secRows.push({ cells: cells, h: 1200 });
      });
    });
    if (!m.groups.length) {
      secRows.push({ cells: [C('참여자 명단을 입력하면 연명 보안각서 표가 자동으로 만들어집니다.', { cs: 7, a: 'c', sz: 'xs' })] });
    }
    addPage('security-member', '참여자 연명 보안각서', 'security', [
      P('docTitle', '〈보  안  각  서〉'), B(8),
      P('body', '본인은 ' + fmtKoreanDate(m.submitDate) + ' ' + withJosa(client, '과', '와') + ' 계약·체결한 『' + projectName + '』을 수행함에 있어 계약서 및 과업지시서상의 제반 보안사항을 철저히 이행할 것이며, 보안사항을 누설시켜 중대한 문제점이 발생하였을 시는 어떠한 책임이라도 질 것임을 서약합니다.'),
      B(6),
      P('bodyCenter', fmtKoreanDate(m.submitDate)),
      P('company', companyName),
      B(6),
      T([13, 15, 10, 12, 16, 8, 26], secRows, { mx: 240 }),
      B(12),
      P('client', client ? client + ' 귀하' : '귀하')
    ]);

    /* 10. 과업참여기술자 명단 */
    addPage('roster-div', '4. 과업참여자 명단', 'roster', [B(40), B(40), B(40), B(40), P('divider', '4. 과업참여자 명단')]);
    var rosterRows = [{ cells: [
      C('분 야', { hd: true, a: 'c' }), C('참 여 업 무', { hd: true, a: 'c' }), C('참 여 기 간', { hd: true, a: 'c' }),
      C('성 명', { hd: true, a: 'c' }), C('주민등록번호', { hd: true, a: 'c' }),
      C('자격증 및\n등록번호', { hd: true, a: 'c' }), C('비고', { hd: true, a: 'c' })
    ] }];
    m.groups.forEach(function (g, gi) {
      var entries = [];
      if (gi === 0 && m.lead) entries.push(m.lead);
      entries = entries.concat(g.views);
      entries.forEach(function (pv, ei) {
        var cells = [];
        if (ei === 0) cells.push(C(g.name, { rs: entries.length, a: 'c', sz: 'xs' }));
        cells.push(C(pv.roleLabel, { a: 'c', sz: 'xs' }));
        var per = m.periodOf(pv);
        cells.push(C(per.replace(/\s*~\s*/, '\n~ '), { a: 'c', sz: 'xs' }));
        cells.push(C(pv.name, { a: 'c', sz: 'xs' }));
        cells.push(C(pv.rrn, { a: 'c', sz: 'xs' }));
        var lic = [pv.license, pv.licenseNo].filter(function (x) { return x; }).join('\n');
        cells.push(C(lic || '-', { a: 'c', sz: 'xs' }));
        cells.push(C(pv.note, { a: 'l', sz: 'xs' }));
        rosterRows.push({ cells: cells, h: 1300 });
      });
    });
    if (!m.groups.length) {
      rosterRows.push({ cells: [C('참여자 명단을 입력하면 과업참여기술자 명단 표가 자동으로 만들어집니다.', { cs: 7, a: 'c', sz: 'xs' })] });
    }
    addPage('roster', '과업참여기술자 명단', 'roster', [
      P('docTitle', '〈과업참여기술자 명단〉'), B(8),
      P('form', '용  역  명 : ' + projectName),
      P('form', '용  역  기  간 : ' + fmtDot(m.startDate) + ' ∼ ' + fmtDot(m.endDate) + '        ' + companyName),
      B(4),
      T([12, 14, 16, 10, 16, 19, 13], rosterRows, { mx: 240 })
    ]);

    /* 11. 예정공정표 */
    addPage('schedule-div', '5. 예정공정표', 'schedule', [B(40), B(40), B(40), B(40), P('divider', '5. 예정공정표')]);
    var monthN = m.months.length;
    var schCols = [36]; for (var mc = 0; mc < monthN; mc++) schCols.push(64 / monthN);
    var schRows = [];
    schRows.push({ h: 1200, cells: [C('공   종', { rs: 2, hd: true, a: 'c' }), C('과  업  수  행  기  간', { cs: monthN, hd: true, a: 'c' })] });
    schRows.push({ h: 1400, cells: m.months.map(function (mo) { return C(mo.label + (mo.ym ? '\n' + mo.ym : ''), { hd: true, a: 'c', sz: 'xs' }); }) });
    m.ganttLines.forEach(function (line) {
      var cells = [C(line, { a: 'l', sz: 'xs' })];
      for (var k = 0; k < monthN; k++) cells.push(C('', { a: 'c', sz: 'xs' }));
      schRows.push({ h: 1200, cells: cells });
    });
    addPage('schedule', '예정공정표', 'schedule', [
      P('docTitle', '예  정  공  정  표'), B(10),
      T(schCols, schRows)
    ]);

    /* 12. 설계내역서 */
    addPage('design-div', '6. 설계내역서', 'design', [B(40), B(40), B(40), B(40), P('divider', '6. 설계내역서')]);

    return { model: m, pages: pages };
  }

  function splitPipe(line) {
    var i = line.indexOf('|');
    if (i < 0) return ['', line];
    return [trim(line.slice(0, i)), trim(line.slice(i + 1)).replace(/\s*\|\s*/g, ' / ')];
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
