/* River Studio · 착수계 자동화 — 화면/입력/미리보기/내보내기/PDF 불러오기 */
(function () {
  'use strict';

  var Core = window.ChaksuCore;
  var Hwpx = window.ChaksuHwpx;
  var STORAGE_KEY = 'riverstudio.chaksu.v1';

  var $ = function (id) { return document.getElementById(id); };
  function trim(v) { return v == null ? '' : String(v).trim(); }
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var TAB_GROUPS = [
    { id: 'all', label: '전체', secs: null },
    { id: 'front', label: '표지·목차', secs: ['cover', 'toc'] },
    { id: 'org', label: '조직표', secs: ['org'] },
    { id: 'chaksu', label: '착수계', secs: ['chaksu'] },
    { id: 'seonim', label: '선임계', secs: ['seonim'] },
    { id: 'cert', label: '증명서·이력서', secs: ['cert', 'resume', 'certcopy'] },
    { id: 'security', label: '보안각서', secs: ['security'] },
    { id: 'roster', label: '참여자 명단', secs: ['roster'] },
    { id: 'schedule', label: '예정공정표', secs: ['schedule'] },
    { id: 'design', label: '설계내역서', secs: ['design'] }
  ];

  var state = loadState();
  var currentTab = 'all';
  var pdfBusy = false;
  var previewTimer = null;
  var saveTimer = null;

  /* ---------------- 저장 ---------------- */
  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) return Core.normalizeState(JSON.parse(raw));
    } catch (e) { /* 저장소를 쓸 수 없는 환경 */ }
    return Core.emptyState();
  }
  function saveStateNow() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      var d = new Date();
      var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
      $('saveStatus').textContent = '브라우저에 자동 저장됨 (localStorage) · ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    } catch (e) {
      $('saveStatus').textContent = '이 브라우저에서는 localStorage에 저장할 수 없습니다. JSON 백업을 사용하세요.';
    }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveStateNow, 500);
  }

  /* ---------------- STEP 1: 프로젝트 입력 ---------------- */
  var projectInputs = document.querySelectorAll('[data-project]');
  function applyProjectInputs() {
    projectInputs.forEach(function (inp) {
      var k = inp.dataset.project;
      inp.value = state.project[k] || '';
    });
  }
  projectInputs.forEach(function (inp) {
    inp.addEventListener('input', function () {
      state.project[inp.dataset.project] = inp.value;
      refreshDerived();
    });
  });

  /* ---------------- STEP 2: 참여자 표 ---------------- */
  var rowsBody = $('rowsBody');
  var pasteArea = $('pasteArea');

  function renderRows() {
    var rows = state.rows || [];
    if (!rows.length) {
      rowsBody.innerHTML = '<tr class="ck-rows-empty"><td colspan="5">참여자 표를 붙여넣거나 <b>+ 행 추가</b>로 직접 입력하세요.</td></tr>';
      $('rowsEmptyHint').hidden = false;
      $('btnDelRow').disabled = true;
      return;
    }
    $('rowsEmptyHint').hidden = true;
    $('btnDelRow').disabled = false;
    var html = '';
    rows.forEach(function (r, i) {
      html += '<tr data-idx="' + i + '">' +
        '<td class="c-idx">' + (i + 1) + '</td>' +
        '<td class="col-field"><input type="text" data-idx="' + i + '" data-key="field" value="' + escHtml(r.field || '') + '" placeholder="분야" aria-label="' + (i + 1) + '행 책임분야" autocomplete="off"></td>' +
        '<td class="col-name"><input type="text" data-idx="' + i + '" data-key="name" data-prev="' + escHtml(r.name || '') + '" value="' + escHtml(r.name || '') + '" placeholder="성명" aria-label="' + (i + 1) + '행 성명" autocomplete="off"></td>' +
        '<td class="col-role"><select data-idx="' + i + '" data-key="role" aria-label="' + (i + 1) + '행 역할">' +
        roleOptions(r.role) +
        '</select></td>' +
        '<td class="c-del"><button type="button" class="ck-row-del" data-del="' + i + '" title="행 삭제" aria-label="' + (i + 1) + '행 삭제">✕</button></td>' +
        '</tr>';
    });
    rowsBody.innerHTML = html;
  }
  function roleOptions(role) {
    var map = [['lead', '사업책임'], ['fieldlead', '분책'], ['member', '분참']];
    return map.map(function (m) {
      return '<option value="' + m[0] + '"' + (role === m[0] ? ' selected' : '') + '>' + m[1] + '</option>';
    }).join('');
  }

  rowsBody.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.dataset || t.dataset.idx == null || !t.dataset.key) return;
    var idx = +t.dataset.idx;
    if (!state.rows[idx]) return;
    if (t.dataset.key === 'name' || t.dataset.key === 'field') {
      state.rows[idx][t.dataset.key] = t.value;
      refreshDerived();
    }
  });
  rowsBody.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.dataset || t.dataset.idx == null) return;
    var idx = +t.dataset.idx;
    var row = state.rows[idx];
    if (!row) return;
    if (t.dataset.key === 'role') {
      row.role = t.value;
      renderPeople();
      refreshDerived();
    } else if (t.dataset.key === 'name') {
      var prev = t.dataset.prev || '';
      var next = trim(t.value);
      row.name = next;
      if (prev && prev !== next) {
        if (state.people[prev] && !state.people[next]) {
          state.people[next] = state.people[prev];
          delete state.people[prev];
        } else if (state.people[prev] && state.people[next]) {
          delete state.people[prev];
        }
      }
      t.dataset.prev = next;
      renderPeople();
      refreshDerived();
    } else if (t.dataset.key === 'field') {
      row.field = t.value;
      renderPeople();
      refreshDerived();
    }
  });
  rowsBody.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-del]') : null;
    if (!btn) return;
    var idx = +btn.dataset.del;
    state.rows.splice(idx, 1);
    renderRows();
    renderPeople();
    refreshDerived();
  });

  function parseGridAndApply(grid) {
    var rows = Core.mapGridToRows(grid);
    if (!rows.length) {
      setParseStatus('표에서 참여자 행을 찾지 못했습니다. 책임분야·성명 열이 있는 표인지 확인해 주세요.', 'is-error');
      return false;
    }
    var detailRecs = [];
    rows.forEach(function (r) {
      if (r.detail) {
        var rec = {};
        Object.keys(r.detail).forEach(function (k) { rec[k] = r.detail[k]; });
        rec.name = r.name;
        detailRecs.push(rec);
      }
    });
    // 표에 함께 붙여넣은 상세 열(직위·등급·주민번호·자격증 등)을 직원 상세정보에 반영
    var detailMsg = '';
    if (detailRecs.length) {
      var dres = Core.applyDetailRecords(state, detailRecs);
      if (dres.matched.length) detailMsg = ' · 표의 상세 열 ' + dres.matched.length + '명 반영(' + dres.updatedFields + '개 항목)';
      if (dres.certIgnored) detailMsg += ' · 경력증명서 기준 유지(상세정보 값 무시: ' + dres.certIgnored + '건)';
    }
    state.rows = rows.map(function (r) { return { field: r.field, name: r.name, role: r.role }; });
    renderRows();
    renderPeople();
    refreshDerived();
    var leadN = rows.filter(function (r) { return r.role === 'lead'; }).length;
    var flN = rows.filter(function (r) { return r.role === 'fieldlead'; }).length;
    var mN = rows.filter(function (r) { return r.role === 'member'; }).length;
    setParseStatus(rows.length + '행 파싱 완료 — 사업책임 ' + leadN + ' · 분책 ' + flN + ' · 분참 ' + mN + ' (빈 분야는 직전 분야 자동 상속)' + detailMsg, 'is-ok');
    if (detailMsg) saveStateNow();
    return true;
  }
  function setParseStatus(text, cls) {
    var el = $('parseStatus');
    el.textContent = text || '';
    el.className = 'ck-parse-status' + (cls ? ' ' + cls : '');
  }

  pasteArea.addEventListener('paste', function (e) {
    var cd = e.clipboardData || window.clipboardData;
    if (!cd) return;
    var html = '';
    var text = '';
    try {
      html = cd.getData('text/html') || '';
      text = cd.getData('text/plain') || '';
    } catch (err) { return; }
    var grid = null;
    if (html) grid = Core.parseHtmlTable(html);
    if (!grid && text) grid = Core.parseTSV(text);
    if (grid) {
      e.preventDefault();
      parseGridAndApply(grid);
      pasteArea.value = '';
    }
  });
  $('btnParseText').addEventListener('click', function () {
    var text = pasteArea.value;
    if (!trim(text)) { setParseStatus('먼저 붙여넣은 텍스트가 없습니다.', 'is-error'); return; }
    var grid = Core.parseTSV(text);
    if (parseGridAndApply(grid)) pasteArea.value = '';
  });

  function hasAnyInput() {
    var p = state.project;
    var hasProj = Object.keys(p).some(function (k) { return trim(p[k]); });
    return hasProj || (state.rows && state.rows.length > 0);
  }

  function loadSample(force) {
    if (!force && hasAnyInput()) {
      if (!window.confirm('샘플 데이터(100% 가상 예시)로 현재 입력 내용을 바꿀까요?')) return;
    }
    state = Core.sampleState();
    applyProjectInputs();
    $('ganttInput').value = state.gantt;
    renderRows();
    renderPeople();
    refreshDerived();
    saveStateNow();
    setExportStatus('샘플(가상 예시) 데이터를 불러왔습니다. 자유롭게 고쳐 쓰세요.', 'is-ok');
  }
  function clearRows() {
    if (!window.confirm('참여자 명단과 직원 상세정보를 모두 비울까요? (되돌릴 수 없습니다)')) return;
    state.rows = [];
    state.people = {};
    renderRows();
    renderPeople();
    refreshDerived();
    saveStateNow();
    setParseStatus('참여자 명단을 비웠습니다.', '');
  }
  function addRow() {
    state.rows.push({ field: '', name: '', role: 'member' });
    renderRows();
    refreshDerived();
    var inputs = rowsBody.querySelectorAll('input[data-key="name"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }
  function deleteLastRow() {
    if (!state.rows.length) return;
    state.rows.pop();
    renderRows();
    renderPeople();
    refreshDerived();
  }

  $('btnSample').addEventListener('click', function () { loadSample(false); });
  $('btnSampleTop').addEventListener('click', function () { loadSample(false); });
  $('btnAddRow').addEventListener('click', addRow);
  $('btnDelRow').addEventListener('click', deleteLastRow);
  $('btnClearRows').addEventListener('click', clearRows);

  /* ---------------- 샘플 XLSX 다운로드 (100% 가상 예시, 브라우저 로컬 생성) ---------------- */
  var ROSTER_SAMPLE_ROWS = [
    ['책임분야', '성명', '비고'],
    ['', '홍길동', '사업책임기술인'],
    ['수자원개발', '김영희', '분책'],
    ['', '이철수', '분참'],
    ['', '박민수', '분참'],
    ['구조', '최지훈', '분책'],
    ['', '정수빈', '분참'],
    ['토질지질', '강하늘', '분책'],
    ['도시계획', '윤서연', '분책'],
    ['', '장도윤', '분참'],
    ['조경', '한예린', '분책'],
    ['수질관리', '임하준', '분책'],
    ['건축', '서지우', '분책']
  ];
  var DETAIL_SAMPLE_ROWS = [
    ['성명', '직위', '주민등록번호', '참여기간', '건설기술인 등급', '자격증', '등록번호'],
    ['홍길동', '부사장', '700101-1******', '2026.10.07 ~ 2027.01.04', '특급', '토목기사', '00000000000A'],
    ['김영희', '전무', '750303-2******', '2026.10.07 ~ 2027.01.04', '고급', '토질및기초기술사', '00000000001B'],
    ['이철수', '이사', '850505-1******', '2026.10.07 ~ 2027.01.04', '고급', '토목기사', '00000000002C'],
    ['박민수', '과장', '920707-1******', '2026.10.07 ~ 2027.01.04', '중급', '토목기사', '00000000003D']
  ];
  function downloadSampleXlsx(filename, sheetName, rows, widths) {
    if (!window.ChaksuXlsx) {
      setExportStatus('샘플 xlsx 생성 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'is-error');
      return false;
    }
    try {
      var bytes = window.ChaksuXlsx.build(sheetName, rows, { widths: widths });
      var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      triggerDownload(blob, filename);
      return true;
    } catch (e) {
      console.error(e);
      setExportStatus('샘플 xlsx를 만들지 못했습니다: ' + (e && e.message ? e.message : e), 'is-error');
      return false;
    }
  }
  $('btnRosterXlsx').addEventListener('click', function () {
    if (downloadSampleXlsx('착수계_참여자명단_샘플.xlsx', '참여자명단', ROSTER_SAMPLE_ROWS, [16, 12, 20])) {
      setParseStatus('참여자명단 샘플 xlsx를 내려받았습니다. 엑셀에서 열어 고쳐 쓰거나 표를 복사해 위 칸에 붙여넣으세요.', 'is-ok');
    }
  });

  /* ---------------- STEP 3: 직원 상세정보 ---------------- */
  var peopleList = $('peopleList');
  var PERSON_KEYS = ['position', 'grade', 'rrn', 'address', 'license', 'licenseNo', 'period', 'note', 'birth', 'education', 'career', 'licenseDate', 'certLicense', 'certLicenseNo'];

  function ensurePerson(name) {
    if (!state.people[name]) {
      state.people[name] = {};
      PERSON_KEYS.forEach(function (k) { state.people[name][k] = ''; });
    }
    PERSON_KEYS.forEach(function (k) { if (state.people[name][k] == null) state.people[name][k] = ''; });
    return state.people[name];
  }

  function uniquePeople() {
    var seen = {};
    var list = [];
    var prio = { member: 0, fieldlead: 1, lead: 2 };
    (state.rows || []).forEach(function (r) {
      var nm = trim(r.name).replace(/\s+/g, ' ');
      var role = r.role || 'member';
      if (!nm) return;
      if (seen[nm]) {
        // 같은 이름이 여러 행에 있으면 가장 높은 역할(사업책임 > 분책 > 분참)을 따른다.
        if ((prio[role] || 0) > (prio[seen[nm].role] || 0)) seen[nm].role = role;
        return;
      }
      seen[nm] = { name: nm, role: role, field: trim(r.field) };
      list.push(seen[nm]);
    });
    return list;
  }

  function personStatus(person, d) {
    if (person.role === 'member') {
      if (!trim(d.rrn)) return { cls: 'missing', text: '주민번호 미입력' };
      return { cls: 'ok', text: '입력 완료' };
    }
    var miss = [];
    if (!trim(d.address)) miss.push('주소');
    if (!trim(d.license)) miss.push('종목');
    if (!trim(d.licenseNo)) miss.push('번호');
    if (!trim(d.rrn)) miss.push('주민번호');
    if (miss.length) return { cls: 'warn', text: '필수 ' + miss.length + '개 누락 (' + miss.join('·') + ')' };
    return { cls: 'ok', text: '필수 입력 완료' };
  }

  function personFieldHtml(name, key, label, value, placeholder, opts) {
    opts = opts || {};
    var req = opts.req ? ' <span class="req">*</span>' : '';
    var badge = opts.badge ? ' <span class="ck-cert-flag" title="경력증명서 PDF에서 불러온 값이라 상세정보 표로는 바뀌지 않습니다">' + escHtml(opts.badge) + '</span>' : '';
    return '<div class="ck-field' + (opts.full ? ' ck-full' : '') + '">' +
      '<label>' + label + req + badge + '</label>' +
      '<input type="text" data-pdata="' + escHtml(name) + '" data-pkey="' + key + '" value="' + escHtml(value || '') + '" placeholder="' + escHtml(placeholder || '') + '" autocomplete="off">' +
      '</div>';
  }
  function personAreaHtml(name, key, label, value, placeholder) {
    return '<div class="ck-field ck-full">' +
      '<label>' + label + '</label>' +
      '<textarea data-pdata="' + escHtml(name) + '" data-pkey="' + key + '" placeholder="' + escHtml(placeholder || '') + '">' + escHtml(value || '') + '</textarea>' +
      '</div>';
  }
  function gradeSelectHtml(name, value) {
    var grades = Core.GRADE_OPTIONS || ['특급', '고급', '중급', '초급'];
    var opts = '<option value="">선택 안 함</option>';
    grades.forEach(function (g) {
      opts += '<option value="' + escHtml(g) + '"' + (trim(value) === g ? ' selected' : '') + '>' + escHtml(g) + '기술인</option>';
    });
    if (trim(value) && grades.indexOf(trim(value)) < 0) {
      opts += '<option value="' + escHtml(value) + '" selected>' + escHtml(value) + '</option>';
    }
    return '<div class="ck-field"><label>기술등급</label><select data-pdata="' + escHtml(name) + '" data-pkey="grade">' + opts + '</select></div>';
  }

  function renderPeople() {
    var openMap = {};
    peopleList.querySelectorAll('details.ck-person[open]').forEach(function (d) { openMap[d.dataset.name] = true; });
    var list = uniquePeople();
    $('peopleCount').textContent = list.length ? list.length + '명' : '0명';
    if (!list.length) {
      peopleList.innerHTML = '<div class="ck-people-empty">참여자 표에 이름을 입력하면 직원 상세정보 입력칸이 자동으로 만들어집니다.</div>';
      return;
    }
    var html = '';
    list.forEach(function (p) {
      var d = state.people[p.name] || {};
      var st = personStatus(p, d);
      var roleName = Core.ROLE_NAME[p.role] || '분참';
      var required = p.role === 'lead' || p.role === 'fieldlead';
      html += '<details class="ck-person" data-name="' + escHtml(p.name) + '"' + (openMap[p.name] ? ' open' : '') + '>' +
        '<summary>' +
        '<span class="ck-person-name">' + escHtml(p.name) + '</span>' +
        '<span class="ck-role-badge ' + p.role + '">' + escHtml(roleName) + '</span>' +
        (p.field ? '<span class="ck-person-field">' + escHtml(p.field) + '</span>' : '') +
        '<span class="ck-person-status ' + st.cls + '">' + escHtml(st.text) + '</span>' +
        '</summary>' +
        '<div class="ck-person-body"><div class="ck-person-grid">' +
        personFieldHtml(p.name, 'position', '직위', d.position, '예: 대리') +
        gradeSelectHtml(p.name, d.grade) +
        personFieldHtml(p.name, 'rrn', '주민등록번호', d.rrn, '예: 000101-1****** (전체 번호를 넣어도 문서에는 000101-1****** 형식으로 가림)', { req: required }) +
        personFieldHtml(p.name, 'address', '현 주소', d.address, '예: ○○시 ○○구 ○○로 00', { req: required, full: true }) +
        personFieldHtml(p.name, 'license', '자격증 종목 (기술면허종별)', d.license, '예: 토목기사', { req: required, badge: trim(d.certLicense) ? '경력증명서 기준' : '' }) +
        personFieldHtml(p.name, 'licenseNo', '자격증 등록번호 (기술면허번호)', d.licenseNo, '예: 00000000000A', { req: required, badge: trim(d.certLicenseNo) ? '경력증명서 기준' : '' }) +
        personFieldHtml(p.name, 'period', '참여기간', d.period, '비우면 착수일 ~ 준공일 자동 적용', { full: true }) +
        personFieldHtml(p.name, 'note', '비고', d.note, '명단·보안각서 비고 열', { full: true });
      if (p.role === 'lead' || p.role === 'fieldlead') {
        var resumeHead = p.role === 'lead' ? '사업책임기술인 이력서 정보' : '분야책임기술인 이력서 정보';
        html += '</div><div class="ck-person-sub"><h4>' + resumeHead + '</h4><div class="ck-person-grid">' +
          personFieldHtml(p.name, 'birth', '생년월일', d.birth, '예: 1970년 01월 01일') +
          personFieldHtml(p.name, 'licenseDate', '자격 취득일', d.licenseDate, '예: 1994. 11. 15') +
          personAreaHtml(p.name, 'education', '학력 (한 줄에 하나: 날짜 | 학교·학위)', d.education, '예: 1995. 02. 20 | ○○대학교(공학사)') +
          personAreaHtml(p.name, 'career', '경력 (한 줄에 하나: 기간 | 기관)', d.career, '예: 1995. 03 ~ 2000. 02 | ○○엔지니어링(주)') +
          '</div>' +
          (d.gradeDetail ? '<p class="ck-hint ck-cert-summary">경력증명서 등급: ' + escHtml(d.gradeDetail) + '</p>' : '') +
          '</div>';
      }
      html += '</div></details>';
    });
    peopleList.innerHTML = html;
  }

  // 자격증·등록번호를 카드에서 직접 고치면 그 값은 수동 보정으로 보고 '경력증명서 기준' 보호를 푼다.
  function releaseCertFlagOnManualEdit(t, d) {
    var k = t.dataset.pkey;
    var certKey = k === 'license' ? 'certLicense' : (k === 'licenseNo' ? 'certLicenseNo' : '');
    if (!certKey || !trim(d[certKey])) return;
    if (trim(t.value) === trim(d[certKey])) return;
    d[certKey] = '';
    var field = t.closest ? t.closest('.ck-field') : null;
    var flag = field && field.querySelector('.ck-cert-flag');
    if (flag) flag.remove();
  }

  peopleList.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.dataset || !t.dataset.pdata || !t.dataset.pkey) return;
    var d = ensurePerson(t.dataset.pdata);
    d[t.dataset.pkey] = t.value;
    releaseCertFlagOnManualEdit(t, d);
    refreshDerived();
  });
  peopleList.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.dataset || !t.dataset.pdata || !t.dataset.pkey) return;
    var d = ensurePerson(t.dataset.pdata);
    d[t.dataset.pkey] = t.value;
    releaseCertFlagOnManualEdit(t, d);
    refreshDerived();
  });

  function updatePersonChips() {
    var list = uniquePeople();
    var map = {};
    list.forEach(function (p) { map[p.name] = p; });
    peopleList.querySelectorAll('details.ck-person').forEach(function (d) {
      var nm = d.dataset.name;
      var p = map[nm];
      if (!p) return;
      var st = personStatus(p, state.people[nm] || {});
      var el = d.querySelector('.ck-person-status');
      if (el) { el.className = 'ck-person-status ' + st.cls; el.textContent = st.text; }
    });
  }

  /* ---------------- STEP 3: 직원 상세정보 표 붙여넣기 ---------------- */
  var DETAIL_TEMPLATE = [
    '성명\t직위\t주민등록번호\t참여기간\t건설기술인 등급\t자격증\t등록번호',
    '홍길동\t부사장\t700101-1******\t2026.10.07 ~ 2027.01.04\t특급\t토목기사\t00000000000A',
    '김영희\t전무\t750303-2******\t2026.10.07 ~ 2027.01.04\t고급\t토질및기초기술사\t00000000001B',
    '이철수\t이사\t850505-1******\t2026.10.07 ~ 2027.01.04\t고급\t토목기사\t00000000002C',
    '박민수\t과장\t920707-1******\t2026.10.07 ~ 2027.01.04\t중급\t토목기사\t00000000003D'
  ].join('\n');
  var detailPasteArea = $('detailPasteArea');
  var detailCache = null;
  var detailUnmatched = [];
  $('detailTemplateText').textContent = DETAIL_TEMPLATE;

  function setDetailStatus(text, cls) {
    var el = $('detailParseStatus');
    el.textContent = text || '';
    el.className = 'ck-parse-status' + (cls ? ' ' + cls : '');
  }
  function gridToTsv(grid) {
    return grid.map(function (r) { return r.join('\t'); }).join('\n');
  }
  detailPasteArea.addEventListener('paste', function (e) {
    var cd = e.clipboardData || window.clipboardData;
    if (!cd) return;
    var html = '', text = '';
    try { html = cd.getData('text/html') || ''; text = cd.getData('text/plain') || ''; } catch (err) { return; }
    var grid = null;
    if (html) grid = Core.parseHtmlTable(html);
    if (!grid && text) grid = Core.parseTSV(text);
    if (grid) {
      e.preventDefault();
      detailPasteArea.value = text || gridToTsv(grid);
      detailCache = { text: detailPasteArea.value, grid: grid };
      setDetailStatus('표를 읽었습니다. 「상세정보 일괄 반영」을 누르면 명단과 매칭해 채웁니다.', '');
    }
  });
  detailPasteArea.addEventListener('input', function () { detailCache = null; });

  function applyDetailGrid(grid) {
    var parsed = Core.parseDetailGrid(grid);
    if (!parsed.records.length) {
      setDetailStatus('표에서 직원 행을 찾지 못했습니다. 성명(이름) 열이 있는지, 헤더 없이 붙여넣었다면 표준 열 순서인지 확인해 주세요.', 'is-error');
      return;
    }
    var res = Core.applyDetailRecords(state, parsed.records);
    detailUnmatched = res.unmatched;
    renderPeople();
    // 반영된 직원 칸은 펼쳐서 바로 확인할 수 있게 한다.
    peopleList.querySelectorAll('details.ck-person').forEach(function (d) {
      if (res.matchedMap[d.dataset.name]) d.open = true;
    });
    refreshDerived();
    saveStateNow();
    var msg;
    if (res.matched.length) {
      msg = '✓ ' + res.matched.length + '명 매칭 · ' + res.updatedFields + '개 항목 반영 (' + (parsed.hasHeader ? '헤더 자동 인식' : '헤더 없음 → 표준 열 순서 적용') + ')';
    } else {
      msg = '2단계 명단과 일치하는 이름이 없습니다.';
    }
    if (res.unmatched.length) {
      msg += ' · 명단에 없는 이름 ' + res.unmatched.length + '명 (' + res.unmatched.map(function (x) { return x.name; }).join(', ') + ')';
    }
    if (res.certIgnored) {
      msg += ' · 경력증명서 기준 유지(상세정보 값 무시: ' + res.certIgnored + '건)';
    }
    setDetailStatus(msg, res.matched.length ? (res.unmatched.length ? 'is-warn' : 'is-ok') : 'is-error');
    var addBtn = $('btnAddUnmatched');
    if (res.unmatched.length) {
      addBtn.hidden = false;
      addBtn.textContent = '명단에 없는 ' + res.unmatched.length + '명 참여자로 추가';
    } else {
      addBtn.hidden = true;
    }
  }

  $('btnApplyDetails').addEventListener('click', function () {
    var text = detailPasteArea.value;
    if (!trim(text)) { setDetailStatus('먼저 붙여넣은 표가 없습니다. 한글·엑셀에서 표를 복사해 붙여넣어 주세요.', 'is-error'); return; }
    var grid = null;
    if (detailCache && detailCache.text === text) grid = detailCache.grid;
    if (!grid) grid = Core.parseTSV(text);
    applyDetailGrid(grid);
  });
  $('btnDetailTemplate').addEventListener('click', function () {
    var box = $('detailTemplateBox');
    box.hidden = !box.hidden;
    var copyPromise = null;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) copyPromise = navigator.clipboard.writeText(DETAIL_TEMPLATE);
    } catch (e) { copyPromise = null; }
    if (copyPromise && copyPromise.then) {
      copyPromise.then(function () {
        setDetailStatus('컬럼 예시를 열고 템플릿(헤더 포함 TSV)을 클립보드에 복사했습니다. 엑셀에 붙여넣어 쓰세요.', 'is-ok');
      }).catch(function () {
        setDetailStatus('컬럼 예시를 열었습니다. 아래 텍스트를 복사해 쓰세요.', '');
      });
    } else {
      setDetailStatus('컬럼 예시를 열었습니다. 아래 텍스트를 복사해 쓰세요.', '');
    }
  });
  $('btnDetailXlsx').addEventListener('click', function () {
    if (downloadSampleXlsx('착수계_직원상세정보_샘플.xlsx', '직원상세정보', DETAIL_SAMPLE_ROWS, [12, 12, 18, 26, 16, 18, 18])) {
      setDetailStatus('직원 상세정보 샘플 xlsx(7열: 성명·직위·주민등록번호·참여기간·건설기술인 등급·자격증·등록번호)를 내려받았습니다. 엑셀에서 열어 고쳐 쓰거나 표를 복사해 위 칸에 붙여넣으세요.', 'is-ok');
    }
  });
  $('btnAddUnmatched').addEventListener('click', function () {
    if (!detailUnmatched.length) return;
    var added = Core.addUnmatchedRecords(state, detailUnmatched);
    detailUnmatched = [];
    $('btnAddUnmatched').hidden = true;
    renderRows();
    renderPeople();
    refreshDerived();
    saveStateNow();
    setDetailStatus('명단에 없는 ' + added.length + '명을 참여자로 추가하고 상세정보를 채웠습니다: ' + added.join(', '), 'is-ok');
  });

  /* ---------------- STEP 3: 건설기술인 경력증명서 PDF 자동 채우기 (브라우저 로컬 pdf.js, 여러 건 동시 처리) ---------------- */
  var certBusy = false;
  function setCertStatus(html, cls) {
    var el = $('certStatus');
    if (!el) return;
    el.hidden = false;
    el.className = 'ck-pdf-status' + (cls ? ' ' + cls : '');
    el.innerHTML = html;
  }
  function certDelay(ms) { return new Promise(function (res) { setTimeout(res, ms || 0); }); }
  function isPdfFile(file) {
    return !!file && (/\.pdf$/i.test(file.name || '') || file.type === 'application/pdf');
  }

  // PDF 1건을 pdf.js로 읽어 인적사항 요약과 기술경력을 뽑는다. (state에는 아직 반영하지 않음)
  function parseCertFile(file) {
    return new Promise(function (resolve) {
      var fname = (file && file.name) || 'PDF';
      if (!window.pdfjsLib) {
        resolve({ ok: false, file: fname, reason: 'PDF 판독 모듈(pdf.js)을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.' });
        return;
      }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/chaksu-calc/vendor/pdf.worker.min.js';
      var reader = new FileReader();
      reader.onload = function () {
        var summary = null, projects = [], techPages = 0;
        var task = window.pdfjsLib.getDocument({ data: new Uint8Array(reader.result) });
        task.promise.then(function (pdf) {
          var total = pdf.numPages || 0;
          var chain = Promise.resolve();
          for (var p = 1; p <= total; p++) {
            (function (pn) {
              chain = chain.then(function () {
                return pdf.getPage(pn).then(function (page) {
                  var vp = page.getViewport({ scale: 1 });
                  return page.getTextContent().then(function (tc) {
                    if (!summary && pn <= 6) {
                      var s = Core.parseCertSummary(tc.items, vp.height);
                      if (s && (s.name || s.birthRaw)) summary = s;
                    }
                    if (pn >= 4) {
                      var arr = Core.parseCertProjects(tc.items, vp.height);
                      if (arr.length) { techPages++; projects = projects.concat(arr); }
                    }
                  });
                }).then(function () {
                  if (pn % 4 === 0) return certDelay(0);
                });
              });
            })(p);
          }
          return chain;
        }).then(function () {
          if (!summary) {
            resolve({ ok: false, file: fname, reason: '경력증명서 양식(별지 제18호)으로 인식하지 못함 — 텍스트가 있는 전자문서여야 합니다.' });
            return;
          }
          resolve({ ok: true, file: fname, summary: summary, projects: projects, techPages: techPages });
        }).catch(function (err) {
          console.error(err);
          resolve({ ok: false, file: fname, reason: 'PDF를 읽지 못함 — 암호가 걸렸거나 텍스트가 없는 스캔 PDF일 수 있습니다.' });
        });
      };
      reader.onerror = function () { resolve({ ok: false, file: fname, reason: 'PDF 파일을 읽지 못했습니다.' }); };
      reader.readAsArrayBuffer(file);
    });
  }

  // 증명서 요약 1건을 성명이 같은 참여자의 상세정보에 반영한다.
  function applyCertSummary(summary, projects, techPages) {
    var target = null;
    var want = trim(summary.name).replace(/\s+/g, '');
    (state.rows || []).forEach(function (r) {
      if (!target && want && trim(r.name).replace(/\s+/g, '') === want) target = trim(r.name).replace(/\s+/g, ' ');
    });
    if (!target) return { status: 'unmatched', certName: trim(summary.name) || '확인 불가' };
    var existing = state.people[target] || {};
    var mapped = Core.mapCertToPerson({ summary: summary, projects: projects }, existing);
    var nmKey = trim(target).replace(/\s+/g, ' ');
    if (!state.people[nmKey]) state.people[nmKey] = {};
    var d = state.people[nmKey];
    // 경력증명서에 값이 있는 자격증 종목·등록번호만 '경력증명서 기준'으로 기록한다(부분 값 허용).
    var lic = (summary.licenses && summary.licenses[0]) || null;
    var certLic = lic ? trim(lic.name) : '';
    var certLicNo = lic ? trim(lic.regNo) : '';
    var changes = [];
    if (certLic) {
      var beforeLic = trim(d.license);
      var wasCertLic = !!trim(d.certLicense);
      if (beforeLic && beforeLic !== certLic) changes.push({ label: '자격증 종목', before: beforeLic, after: certLic, fromCert: wasCertLic });
      d.certLicense = certLic;
      mapped.fields.license = certLic;
    }
    if (certLicNo) {
      var beforeNo = trim(d.licenseNo);
      var wasCertNo = !!trim(d.certLicenseNo);
      if (beforeNo && beforeNo !== certLicNo) changes.push({ label: '등록번호', before: beforeNo, after: certLicNo, fromCert: wasCertNo });
      d.certLicenseNo = certLicNo;
      mapped.fields.licenseNo = certLicNo;
    }
    Object.keys(mapped.fields).forEach(function (k) { state.people[nmKey][k] = mapped.fields[k]; });
    renderPeople();
    refreshDerived();
    saveStateNow();
    peopleList.querySelectorAll('details.ck-person').forEach(function (d) { if (d.dataset.name === nmKey) d.open = true; });
    return {
      status: 'applied', name: nmKey, fields: mapped.fields || {}, licenses: mapped.licenses || [],
      notes: mapped.notes || [], summary: summary, projects: projects.length, techPages: techPages,
      changes: changes
    };
  }

  function certAppliedBits(ap) {
    var f = ap.fields || {};
    var bits = [];
    if (f.birth) bits.push('생년월일');
    if (f.address) bits.push('주소');
    if (f.grade) bits.push('등급' + (f.gradeDetail ? '(' + f.gradeDetail + ')' : ''));
    var lic = (ap.licenses || [])[0];
    if (lic) {
      var ltxt = lic.name || '';
      if (lic.passDate) ltxt += ' ' + Core.fmtKoreanDate(Core.parseDate(String(lic.passDate).replace(/\./g, '-')));
      if (lic.regNo) ltxt += ' ' + lic.regNo;
      bits.push('국가기술자격 ' + trim(ltxt));
    } else if (f.license) bits.push('국가기술자격');
    if (f.education) bits.push('학력');
    if (f.career) bits.push('근무처 경력');
    if (f.rrn) bits.push('주민번호 앞자리');
    return bits;
  }

  function showCertBatchSummary(list, results, skipped) {
    var applied = [], unmatched = [], failed = [];
    results.forEach(function (r) {
      if (!r.ok) { failed.push(r); return; }
      if (r.apply && r.apply.status === 'applied') applied.push(r);
      else unmatched.push(r);
    });
    var totalN = list.length;
    var head = applied.length
      ? '<strong>✓ 경력증명서 ' + totalN + '건 중 ' + applied.length + '명 반영 완료</strong>'
      : '<strong>경력증명서 ' + totalN + '건을 처리했지만 반영된 참여자가 없습니다.</strong>';
    var html = head + '<ul>';
    applied.forEach(function (r) {
      var ap = r.apply;
      var line = '<li><b>' + escHtml(ap.name) + '</b> — ' + escHtml(r.file) + ' · 반영: ' + escHtml(certAppliedBits(ap).join(', ') || '항목 없음');
      if (ap.changes && ap.changes.length) {
        var allFromCert = ap.changes.every(function (c) { return c.fromCert; });
        var chTxt = ap.changes.map(function (c) { return c.label + ' ' + c.before + ' → ' + c.after; }).join(', ');
        line += '<br><span class="ck-pdf-change">' + (allFromCert ? '새 경력증명서 기준으로 갱신' : '상세정보와 달라 경력증명서 기준으로 변경') + ' — ' + escHtml(chTxt) + '</span>';
      }
      html += line + '</li>';
    });
    unmatched.forEach(function (r) {
      html += '<li><b>' + escHtml(r.file) + '</b> — 증명서 성명(' + escHtml(r.summary.name || '확인 불가') + ')과 일치하는 참여자가 명단에 없습니다.</li>';
    });
    failed.forEach(function (r) {
      html += '<li><b>' + escHtml(r.file) + '</b> — ' + escHtml(r.reason) + '</li>';
    });
    skipped.forEach(function (f) {
      html += '<li><b>' + escHtml(f.name || '파일') + '</b> — PDF 파일이 아니라 건너뜀</li>';
    });
    html += '</ul>';
    var notes = [];
    applied.forEach(function (r) {
      (r.apply.notes || []).forEach(function (n) { notes.push(r.apply.name + ': ' + n); });
    });
    if (notes.length) html += '<p class="ck-pdf-hint"><b>직접 입력이 필요한 항목</b> — ' + escHtml(notes.join(' ')) + '</p>';
    html += '<p class="ck-pdf-hint">입력값은 이 PC 브라우저에만 저장됩니다. 반영된 내용은 위 참여자 카드를 펼쳐 확인·수정하세요.</p>';
    var cls = applied.length ? ((unmatched.length || failed.length || skipped.length) ? 'is-warn' : 'is-ok') : 'is-error';
    setCertStatus(html, cls);
  }

  // 고른 PDF 파일들(여러 개 가능)을 한 건씩 차례로 읽어 각각의 성명에 맞는 참여자에게 반영한다.
  function handleCertFiles(fileList) {
    var list = [], skipped = [];
    for (var i = 0; i < (fileList ? fileList.length : 0); i++) {
      var f = fileList[i];
      if (!f) continue;
      if (isPdfFile(f)) list.push(f); else skipped.push(f);
    }
    if (!list.length) {
      setCertStatus('<strong>PDF 파일만 불러올 수 있습니다.</strong>', 'is-error');
      return;
    }
    if (certBusy) {
      setCertStatus('<strong>앞서 고른 경력증명서 PDF를 아직 읽는 중입니다.</strong> 분석이 끝난 뒤 다시 선택해 주세요.', 'is-error');
      return;
    }
    certBusy = true;
    var results = [];
    setCertStatus('경력증명서 PDF ' + list.length + '건을 브라우저 안에서 읽는 중…');
    var chain = Promise.resolve();
    list.forEach(function (file, idx) {
      chain = chain.then(function () {
        setCertStatus('경력증명서 분석 중… (' + (idx + 1) + ' / ' + list.length + ') — ' + escHtml(file.name || ''));
        return parseCertFile(file).then(function (res) {
          if (res.ok) res.apply = applyCertSummary(res.summary, res.projects, res.techPages);
          results.push(res);
          return certDelay(0);
        });
      });
    });
    chain.then(function () {
      showCertBatchSummary(list, results, skipped);
    }).catch(function (err) {
      console.error(err);
      setCertStatus('<strong>PDF를 읽지 못했습니다.</strong> 암호가 걸렸거나 텍스트가 없는 스캔 PDF일 수 있습니다.', 'is-error');
    }).then(function () { certBusy = false; });
  }

  (function bindCert() {
    var drop = $('certDrop');
    var fileInput = $('certPdfFile');
    if (!drop || !fileInput) return;
    $('certPickBtn').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(this.files || []);
      this.value = '';
      if (files.length) handleCertFiles(files);
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); drop.classList.remove('is-over'); });
    });
    drop.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : [];
      if (files.length) handleCertFiles(files);
    });
  })();

  /* ---------------- STEP 4: 예정공정표 ---------------- */
  $('ganttInput').addEventListener('input', function () {
    state.gantt = $('ganttInput').value;
    refreshDerived();
  });

  /* ---------------- 자동 검수 요약 ---------------- */
  function setExportStatus(text, cls) {
    var el = $('exportStatus');
    el.textContent = text || '';
    el.className = 'ck-status' + (cls ? ' ' + cls : '');
  }

  function updateSummary(model) {
    var c = model.counts;
    $('kpiPeople').innerHTML = c.totalPeople + '<small>명</small>';
    $('kpiFields').innerHTML = c.fieldCount + '<small>개</small>';
    $('kpiSeonim').innerHTML = c.seonimCopies + '<small>부</small>';
    $('kpiResign').innerHTML = c.resignCopies + '<small>부</small>';
    $('kpiCert').innerHTML = c.certCopies + '<small>부</small>';
    if ($('kpiCareer')) $('kpiCareer').innerHTML = c.careerCopies + '<small>부</small>';

    if (model.amount > 0) {
      $('amountKorPreview').textContent = model.amountKor + '  (￦' + model.amountComma + ')';
    } else {
      $('amountKorPreview').textContent = '금액을 입력하면 한글로 자동 변환됩니다.';
    }

    var badge = $('checkState');
    if (model.ok) {
      badge.textContent = '✓ 자동 검수 통과';
      badge.className = 'ck-badge ok';
    } else if (model.errors.length) {
      badge.textContent = '오류 ' + model.errors.length + ' · 경고 ' + model.warns.length;
      badge.className = 'ck-badge bad';
    } else {
      badge.textContent = '경고 ' + model.warns.length + (model.infos.length ? ' · 참고 ' + model.infos.length : '');
      badge.className = 'ck-badge warn';
    }

    var list = $('warningList');
    list.innerHTML = '';
    if (!model.warnings.length) {
      var okLi = document.createElement('li');
      okLi.className = 'ok';
      okLi.textContent = '✓ 자동 검수 통과 — 필수 항목이 모두 입력되었습니다.';
      list.appendChild(okLi);
    } else {
      model.warnings.forEach(function (w) {
        var li = document.createElement('li');
        li.className = w.level;
        li.textContent = (w.level === 'error' ? '⛔ ' : (w.level === 'warn' ? '⚠️ ' : 'ℹ️ ')) + w.text;
        list.appendChild(li);
      });
    }
  }

  function refreshDerived() {
    var model = Core.buildModel(state);
    updateSummary(model);
    updatePersonChips();
    schedulePreview();
    scheduleSave();
  }

  /* ---------------- 미리보기 렌더 ---------------- */
  function pageBelongsToTab(page, tabId) {
    var g = TAB_GROUPS.filter(function (x) { return x.id === tabId; })[0];
    if (!g || !g.secs) return true;
    return g.secs.indexOf(page.sec) >= 0;
  }

  var STYLE_LS = {
    coverProject: 200, coverTitle: 200, coverDate: 200, tocTitle: 160,
    tocMain: 250, tocSub: 220, tocField: 200, docTitle: 160, docTitleDotum: 220,
    securityTitle: 200, divider: 160, resumeTitle: 155, resumeH1: 155, h2: 180,
    formB: 280, seonimLine: 180, seonimIndent: 180, body280: 280, body: 200,
    body250: 250, body130: 130, rosterLine: 200, rosterLine130: 130, submitStmt: 250,
    dateBold: 200, dateRight: 200, certLine: 200, client: 200, resNote: 130
  };
  function bdInline(code) {
    // 'bd[kttk]' / 'bd[kttk]|F1' L R T B : k=0.4mm(2px) t=0.12mm(1px) d=헤더 아래 이중선 x=없음
    if (!code || code.indexOf('bd[') !== 0 || code.length < 7) return '';
    var m = /^bd\[(.{4})\](?:\|([A-Za-z0-9]+))?$/.exec(code);
    var c = m ? m[1] : code.slice(3, 7);
    var fillKey = m && m[2] ? m[2].toUpperCase() : '';
    var css = { k: '2px solid #000', t: '1px solid #000', d: '3px double #000', x: '0' };
    var out = '';
    ['left', 'right', 'top', 'bottom'].forEach(function (side, i) {
      var v = css[c.charAt(i)] || '0';
      out += 'border-' + side + ':' + v + ';';
    });
    if (fillKey === 'F1') out += 'background:#F1F1F1;';
    else if (fillKey === 'EA') out += 'background:#EAEAEA;';
    return out;
  }
  function cellClasses(cell) {
    var cls = [];
    if (cell.ch) cls.push('ch-' + cell.ch);
    if (cell.hd) cls.push('td-hd');
    if (cell.a === 'l') cls.push('a-l');
    if (cell.a === 'r') cls.push('a-r');
    if (cell.bf && cell.bf.indexOf('bd[') !== 0) cls.push('bf-' + cell.bf);
    return cls.join(' ');
  }
  function cellParaClass(cell) {
    var p = cell.p;
    if (!p) p = cell.a === 'l' ? 'tl160' : (cell.a === 'r' ? 'tr160' : 'tc160');
    return 'p-' + p;
  }
  function cellLsPct(cell) {
    var p = cell.p || (cell.a === 'l' ? 'tl160' : (cell.a === 'r' ? 'tr160' : 'tc160'));
    if (/100$/.test(p)) return 100;
    if (/150$/.test(p)) return 150;
    if (/200$/.test(p)) return 200;
    return 160;
  }
  function blankChPt(ch) {
    var m = /^blk(\d+)$/.exec(ch || '');
    return m ? Math.max(1, +m[1]) : 0;
  }
  // 배분 정렬(양쪽 균등 배치) — 한글은 브라우저 text-align: justify가 글자 사이를 늘리지 않으므로
  // 글자를 한 칸씩 플렉스 항목으로 두고 space-between으로 블록 좌우 끝에 맞춘다.
  function distHtml(text) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    if (!s) return '&nbsp;';
    var out = '<span class="ck-dist">';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      out += '<span>' + (ch === ' ' ? '&nbsp;' : escHtml(ch)) + '</span>';
    }
    return out + '</span>';
  }
  function tableHtml(tbl) {
    var k = (tbl.k != null && tbl.k < 0.995) ? tbl.k : 1;
    var cols = (tbl.cols && tbl.cols.length) ? tbl.cols : [1];
    var nCols = cols.length;
    var sum = 0;
    cols.forEach(function (c) { sum += Math.max(0, Number(c) || 0); });
    if (sum <= 0) sum = nCols;
    var totalW = tbl.w || 46490;
    var inM = tbl.inM || [360, 360, 141, 141];
    var outM = tbl.outM || [140, 140, 140, 140];
    var cls = 'ck-tbl';
    if (tbl.bf === 'none') cls += ' is-none';
    else if (tbl.bf === 'box') cls += ' is-box';
    if (tbl.pa === 'center160') cls += ' is-center';
    else if (tbl.pa === 'right160') cls += ' is-right';
    var style = 'width:' + (totalW / 46490 * 100).toFixed(3) + '%;' +
      '--ck-pl:' + (inM[0] / 1200).toFixed(3) + 'em;--ck-pr:' + (inM[1] / 1200).toFixed(3) + 'em;' +
      '--ck-pt:' + (inM[2] * k / 1200).toFixed(3) + 'em;--ck-pb:' + (inM[3] * k / 1200).toFixed(3) + 'em;' +
      'margin-top:' + (outM[2] * k / 1200).toFixed(3) + 'em;margin-bottom:' + (outM[3] * k / 1200).toFixed(3) + 'em;';
    var html = '<table class="' + cls + '" style="' + style + '"><colgroup>';
    cols.forEach(function (c) {
      html += '<col style="width:' + (Math.max(0, Number(c) || 0) / sum * 100).toFixed(3) + '%">';
    });
    html += '</colgroup><tbody>';
    var rows = tbl.rows || [];
    var occupied = [];
    for (var ri = 0; ri < rows.length; ri++) { occupied[ri] = []; for (var cc = 0; cc < nCols; cc++) occupied[ri][cc] = false; }
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells || [];
      var c = 0;
      var trH = rows[r].h ? rows[r].h * k / 1200 : 0;
      html += '<tr' + (trH ? ' style="height:' + trH.toFixed(2) + 'em"' : '') + '>';
      for (var kk = 0; kk < cells.length; kk++) {
        while (c < nCols && occupied[r][c]) c++;
        if (c >= nCols) break;
        var cell = cells[kk] || {};
        var cs = Math.max(1, Math.min(cell.cs || 1, nCols - c));
        var rs = Math.max(1, Math.min(cell.rs || 1, rows.length - r));
        for (var dr = 0; dr < rs; dr++) {
          for (var dc = 0; dc < cs; dc++) {
            if (occupied[r + dr]) occupied[r + dr][c + dc] = true;
          }
        }
        var text = String(cell.x == null ? '' : cell.x);
        var isDist = !!cell.dist || (cell.p && cell.p.indexOf('tdist') === 0);
        var inner = text !== ''
          ? (isDist ? distHtml(text) : escHtml(text).replace(/\n/g, '<br>'))
          : '&nbsp;';
        var ccls = cellClasses(cell) + ' ' + cellParaClass(cell);
        if (cell.hd && !cell.bf) {
          ccls += (tbl.thBf === 'EA' ? ' th-ea' : ' th-f1');
          if (c === 0) ccls += ' th-l';
          if (c + cs >= nCols) ccls += ' th-r';
        }
        var cstyle = '';
        var bpt = blankChPt(cell.ch);
        if (bpt) cstyle = 'font-size:' + (bpt / 12).toFixed(3) + 'em;line-height:1;';
        else cstyle = 'line-height:' + (cellLsPct(cell) / 100 * k).toFixed(3) + ';';
        if (cell.fs && !bpt) cstyle += 'font-size:' + (Number(cell.fs) / 12).toFixed(3) + 'em;';
        if (cell.bf && cell.bf.indexOf('bd[') === 0) cstyle += bdInline(cell.bf);
        if (cell.sp && !isDist) cstyle += 'letter-spacing:' + (Number(cell.sp) / 100).toFixed(3) + 'em;';
        html += '<td' + (cs > 1 ? ' colspan="' + cs + '"' : '') + (rs > 1 ? ' rowspan="' + rs + '"' : '') +
          ' class="' + ccls + '"' + (cstyle ? ' style="' + cstyle + '"' : '') + '>' + inner + '</td>';
        c += cs;
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    return html;
  }
  function blockHtml(bl) {
    var k = (bl.k != null && bl.k < 0.995) ? bl.k : 1;
    if (bl.t === 'p') {
      if (bl.s === 'blank') {
        // 높이는 시트 기본 글자 크기 기준 em — font-size를 바꾸면 em이 두 번 곱해지므로 쓰지 않는다.
        var em = (bl.size || 12) / 12 * k;
        return '<p class="ck-p s-blank" style="height:' + em.toFixed(3) + 'em"></p>';
      }
      var st = '';
      if (k < 0.995) st = ' style="line-height:' + ((STYLE_LS[bl.s] || 200) / 100 * k).toFixed(3) + '"';
      if (bl.runs && bl.runs.length) {
        var innerR = bl.runs.map(function (r) {
          return '<span class="ch-' + escHtml(r.ch || 'body') + '">' + escHtml(r.x || '') + '</span>';
        }).join('');
        return '<p class="ck-p s-' + bl.s + '"' + st + '>' + innerR + '</p>';
      }
      return '<p class="ck-p s-' + bl.s + '"' + st + '>' + escHtml(bl.text || '').replace(/\n/g, '<br>') + '</p>';
    }
    if (bl.t === 'table') return tableHtml(bl);
    return '';
  }
  function sheetHtml(page, idx) {
    var inner = '';
    page.blocks.forEach(function (bl) { inner += blockHtml(bl); });
    return '<div class="ck-sheet-wrap">' +
      '<div class="ck-sheet-label">' + (idx + 1) + ' / ' + escHtml(page.label) + '</div>' +
      '<div class="ck-sheet" data-sec="' + escHtml(page.sec) + '">' + inner + '</div>' +
      '</div>';
  }
  function renderPreview(forceAll) {
    var doc = Core.buildDoc(state);
    var list = [];
    doc.pages.forEach(function (p, i) {
      if (forceAll || pageBelongsToTab(p, currentTab)) list.push({ p: p, i: i });
    });
    var html = '';
    list.forEach(function (item) { html += sheetHtml(item.p, item.i); });
    $('previewPages').innerHTML = html;
    $('previewCount').textContent = '총 ' + doc.pages.length + '쪽' + (forceAll || currentTab === 'all' ? '' : ' · 표시 ' + list.length + '쪽');
    var tabs = $('previewTabs').querySelectorAll('button');
    tabs.forEach(function (b) {
      var active = !forceAll && b.dataset.tab === currentTab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(function () { renderPreview(false); }, 120);
  }
  function buildTabs() {
    var wrap = $('previewTabs');
    var html = '';
    TAB_GROUPS.forEach(function (g) {
      html += '<button type="button" role="tab" data-tab="' + g.id + '"' + (g.id === currentTab ? ' class="is-active" aria-selected="true"' : ' aria-selected="false"') + '>' + escHtml(g.label) + '</button>';
    });
    wrap.innerHTML = html;
    wrap.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button[data-tab]') : null;
      if (!b) return;
      currentTab = b.dataset.tab;
      renderPreview(false);
    });
  }

  /* ---------------- 내보내기 ---------------- */
  function safeFileName(name) {
    return String(name || '착수계').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 90) || '착수계';
  }
  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function downloadHwpx() {
    try {
      var bytes = Hwpx.build(state);
      var blob = new Blob([bytes], { type: 'application/hwp+zip' });
      var fname = safeFileName((state.project.projectName || '착수계') + '_착수계') + '.hwpx';
      triggerDownload(blob, fname);
      setExportStatus('HWPX 생성 완료 — ' + fname + ' (' + Math.round(bytes.length / 1024) + ' KB). 한글에서 열어 수정하세요.', 'is-ok');
    } catch (e) {
      console.error(e);
      setExportStatus('HWPX 생성 중 오류가 났습니다: ' + (e && e.message ? e.message : e), 'is-error');
    }
  }
  function printPdf() {
    renderPreview(true);
    window.print();
  }
  function exportJson() {
    var payload = {
      app: 'river-studio-chaksu',
      version: 1,
      exportedAt: new Date().toISOString(),
      project: state.project,
      rows: state.rows,
      people: state.people,
      gantt: state.gantt
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var d = new Date();
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var fname = '착수계_입력데이터_' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '.json';
    triggerDownload(blob, fname);
    setExportStatus('JSON 백업을 내보냈습니다 — ' + fname, 'is-ok');
  }
  function importJsonFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var obj = JSON.parse(String(reader.result || ''));
        state = Core.normalizeState(obj);
        applyProjectInputs();
        $('ganttInput').value = state.gantt || '';
        renderRows();
        renderPeople();
        refreshDerived();
        saveStateNow();
        setExportStatus('JSON 백업을 불러왔습니다.', 'is-ok');
        setParseStatus('JSON에서 참여자 ' + state.rows.length + '행을 불러왔습니다.', 'is-ok');
      } catch (e) {
        setExportStatus('JSON 파일을 읽지 못했습니다. 이 도구에서 내보낸 백업 파일인지 확인해 주세요.', 'is-error');
      }
    };
    reader.onerror = function () { setExportStatus('JSON 파일을 읽지 못했습니다.', 'is-error'); };
    reader.readAsText(file);
  }
  function resetAll() {
    if (!window.confirm('입력한 내용과 브라우저 저장소(localStorage)를 모두 지울까요? (되돌릴 수 없습니다)')) return;
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    state = Core.emptyState();
    applyProjectInputs();
    $('ganttInput').value = state.gantt;
    renderRows();
    renderPeople();
    $('pdfStatus').hidden = true;
    $('pdfStatus').innerHTML = '';
    setParseStatus('', '');
    setExportStatus('', '');
    $('saveStatus').textContent = '초기화되었습니다. 새 입력은 다시 자동 저장됩니다.';
    refreshDerived();
  }

  $('btnHwpx').addEventListener('click', downloadHwpx);
  $('btnPdf').addEventListener('click', printPdf);
  $('btnJsonOut').addEventListener('click', exportJson);
  $('btnJsonIn').addEventListener('click', function () { $('jsonFile').click(); });
  $('jsonFile').addEventListener('change', function () {
    var f = this.files && this.files[0];
    importJsonFile(f);
    this.value = '';
  });
  $('btnReset').addEventListener('click', resetAll);

  window.addEventListener('beforeprint', function () { renderPreview(true); });
  window.addEventListener('afterprint', function () { renderPreview(false); });
  window.addEventListener('beforeunload', function () { saveStateNow(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') saveStateNow();
  });

  /* ---------------- 나라장터 용역계약서 PDF 자동 불러오기 ---------------- */
  function setPdfStatus(html, cls) {
    var el = $('pdfStatus');
    el.hidden = false;
    el.className = 'ck-pdf-status' + (cls ? ' ' + cls : '');
    el.innerHTML = html;
  }

  function applyPdfResult(parsed) {
    var f = parsed.fields || {};
    var meta = parsed.meta || {};
    var map = [
      ['projectName', '용역명'], ['client', '발주처'], ['contractAmount', '계약금액'],
      ['contractDate', '계약년월일'], ['startDate', '착수년월일'], ['endDate', '준공(예정)년월일'],
      ['companyName', '회사명'], ['ceoName', '대표이사'], ['companyAddress', '회사 주소']
    ];
    var appliedKeys = [];
    var appliedLabels = [];
    map.forEach(function (m) {
      var k = m[0];
      if (f[k]) {
        state.project[k] = String(f[k]);
        appliedKeys.push(k);
        appliedLabels.push(m[1]);
      }
    });
    applyProjectInputs();
    refreshDerived();
    saveStateNow();

    if (!appliedKeys.length) {
      setPdfStatus('<strong>계약서에서 항목을 자동으로 찾지 못했습니다.</strong><br>나라장터 용역계약서 PDF인지 확인하거나 아래 입력칸에 직접 입력해 주세요.', 'is-error');
      return;
    }
    var html = '<strong>자동 추출 완료 — 띄어쓰기/내용을 한 번 확인해 주세요.</strong><ul>';
    if (f.projectName) html += '<li><b>용역명</b> — ' + escHtml(f.projectName) + '</li>';
    if (f.client) {
      html += '<li><b>발주처</b> — ' + escHtml(f.client) + (f.orgName && f.orgName !== f.client ? ' <span style="opacity:.75">(기관명 원문: ' + escHtml(f.orgName) + ')</span>' : '') + '</li>';
    }
    if (f.contractAmount) html += '<li><b>계약금액</b> — ' + escHtml(Core.formatComma(Number(f.contractAmount) || 0)) + '원 · ' + escHtml(Core.amountToKorean(Number(f.contractAmount) || 0)) + '</li>';
    if (f.contractDate) html += '<li><b>계약년월일</b> — ' + escHtml(f.contractDate) + '</li>';
    if (f.startDate) html += '<li><b>착수년월일</b> — ' + escHtml(f.startDate) + '</li>';
    if (f.endDate) html += '<li><b>준공(예정)년월일</b> — ' + escHtml(f.endDate) + '</li>';
    if (f.companyName) html += '<li><b>회사명</b> — ' + escHtml(f.companyName) + '</li>';
    if (f.ceoName) html += '<li><b>대표이사</b> — ' + escHtml(f.ceoName) + '</li>';
    if (f.companyAddress) html += '<li><b>회사 주소</b> — ' + escHtml(f.companyAddress) + '</li>';
    var refs = [];
    if (meta.contractNo) refs.push('계약번호 ' + meta.contractNo);
    if (meta.businessNo) refs.push('사업자등록번호 ' + meta.businessNo);
    if (meta.periodDays) refs.push('과업기간 ' + meta.periodDays + '일');
    if (refs.length) html += '<li><b>참고</b> — ' + escHtml(refs.join(' · ')) + '</li>';
    html += '</ul>';
    var missing = map.filter(function (m) { return !f[m[0]]; }).map(function (m) { return m[1]; });
    if (missing.length) html += '<p class="ck-pdf-hint">자동 추출하지 못한 항목: ' + escHtml(missing.join(', ')) + ' — 직접 입력해 주세요.</p>';
    html += '<p class="ck-pdf-hint">한글 자간이 좁아 붙어 추출된 항목(회사명·용역명·주소 등)은 위 입력칸에서 다듬어 주세요. 참고 항목(계약번호·사업자등록번호)은 저장되지 않습니다.</p>';
    setPdfStatus(html, 'is-ok');
  }

  function handlePdfFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name || '') && file.type !== 'application/pdf') {
      setPdfStatus('<strong>PDF 파일만 불러올 수 있습니다.</strong>', 'is-error');
      return;
    }
    if (!window.pdfjsLib) {
      setPdfStatus('<strong>PDF 판독 모듈(pdf.js)을 불러오지 못했습니다.</strong> 잠시 후 새로고침하거나 아래 입력칸에 직접 입력해 주세요.', 'is-error');
      return;
    }
    if (pdfBusy) return;
    pdfBusy = true;
    setPdfStatus('계약서 PDF를 브라우저 안에서 읽는 중…');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/chaksu-calc/vendor/pdf.worker.min.js';
    var reader = new FileReader();
    reader.onload = function () {
      var task = window.pdfjsLib.getDocument({ data: new Uint8Array(reader.result) });
      task.promise.then(function (pdf) {
        var allLines = [];
        var chain = Promise.resolve();
        for (var p = 1; p <= pdf.numPages; p++) {
          (function (pageNum) {
            chain = chain.then(function () {
              return pdf.getPage(pageNum).then(function (page) {
                return page.getTextContent().then(function (tc) {
                  var pageItems = [];
                  (tc.items || []).forEach(function (it) {
                    if (!it.str) return;
                    var tr = it.transform || [1, 0, 0, 1, 0, 0];
                    pageItems.push({
                      str: it.str,
                      x: tr[4], y: tr[5],
                      w: it.width || 0,
                      h: it.height || Math.hypot(tr[2], tr[3]) || 10
                    });
                  });
                  // 페이지별로 줄을 복원해야 다른 페이지의 같은 y 좌표와 섞이지 않는다.
                  allLines = allLines.concat(Core.reconstructPdfLines(pageItems));
                });
              });
            });
          })(p);
        }
        return chain.then(function () {
          var parsed = Core.parseContractLines(allLines);
          applyPdfResult(parsed);
        });
      }).catch(function (err) {
        console.error(err);
        setPdfStatus('<strong>PDF를 읽지 못했습니다.</strong> 암호가 걸렸거나 텍스트 레이어가 없는 스캔 PDF일 수 있습니다. 아래 입력칸에 직접 입력해 주세요.', 'is-error');
      }).then(function () { pdfBusy = false; });
    };
    reader.onerror = function () {
      pdfBusy = false;
      setPdfStatus('<strong>PDF 파일을 읽지 못했습니다.</strong>', 'is-error');
    };
    reader.readAsArrayBuffer(file);
  }

  (function bindPdf() {
    var drop = $('pdfDrop');
    var fileInput = $('pdfFile');
    $('pdfPickBtn').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = this.files && this.files[0];
      handlePdfFile(f);
      this.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) {
        e.preventDefault();
        e.stopPropagation();
        drop.classList.add('is-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) {
        e.preventDefault();
        e.stopPropagation();
        drop.classList.remove('is-over');
      });
    });
    drop.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handlePdfFile(f);
    });
  })();

  /* ---------------- 초기화 ---------------- */
  function init() {
    applyProjectInputs();
    $('ganttInput').value = state.gantt || '';
    buildTabs();
    renderRows();
    renderPeople();
    renderPreview(false);
    var model = Core.buildModel(state);
    updateSummary(model);
  }
  init();
})();
