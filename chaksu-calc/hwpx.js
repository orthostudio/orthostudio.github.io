/* River Studio · 착수계 자동화 — HWPX(한글 OWPML) 생성기 (외부 라이브러리 없음)
 * - ChaksuCore.buildDoc(state)의 문서 블록 모델을 OWPML XML로 변환하고
 * - 자체 ZIP 작성기(무압축 store)로 .hwpx 패키지를 만든다.
 * - 글꼴·크기·자간·장평·줄간격·문단 여백·표 너비/열너비/행높이/셀여백/테두리는
 *   업무에서 쓰는 착수계 서식(HWP5)에서 뽑은 수치를 그대로 반영한다.
 *   (실제 인명·회사명·주소 등 개인정보는 들어가지 않는다 — 서식 수치만 사용)
 * 브라우저: ChaksuHwpx.build(state) → Uint8Array
 * 테스트:  ChaksuHwpx.buildFromDoc(doc) / _internals
 */
(function (global) {
  'use strict';

  var Core = global.ChaksuCore;
  if (!Core) throw new Error('ChaksuCore가 먼저 로드되어야 합니다.');

  var NS = (
    'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" ' +
    'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" ' +
    'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ' +
    'xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" ' +
    'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" ' +
    'xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:opf="http://www.idpf.org/2007/opf/" ' +
    'xmlns:epub="http://www.idpf.org/2007/ops" ' +
    'xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"'
  );

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ---------- 글꼴 정의 (원본 서식에서 쓰인 글꼴만 추림) ---------- */
  // id 순서는 header의 fontfaces/fontRef id와 같다.
  var FONTS = [
    { name: '휴먼명조', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="5" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"' },
    { name: '한양신명조', type: 'HFT', ti: 'familyType="FCAT_MYUNGJO" weight="0" proportion="0" contrast="0" strokeVariation="0" armStyle="0" letterform="0" midline="0" xHeight="0"' },
    { name: 'HY울릉도M', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"' },
    { name: '맑은 고딕', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="5" proportion="3" contrast="2" strokeVariation="0" armStyle="0" letterform="2" midline="0" xHeight="4"' },
    { name: '한양중고딕', type: 'HFT', ti: 'familyType="FCAT_GOTHIC" weight="0" proportion="0" contrast="0" strokeVariation="0" armStyle="0" letterform="0" midline="0" xHeight="0"' },
    { name: 'HY그래픽M', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"' },
    { name: '돋움', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"' },
    { name: '굴림', type: 'TTF', ti: 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"' }
  ];
  var FONT_ID = {
    '휴먼명조': 0, '한양신명조': 1, 'HY울릉도M': 2, '맑은 고딕': 3,
    '한양중고딕': 4, 'HY그래픽M': 5, '돋움': 6, '굴림': 7
  };

  /* ---------- 글자 모양 ---------- */
  // o: {sp(자간 %), ratio(장평 %), rel(상대크기 %), c(색), ul(밑줄)}
  var CH_DEFS = [
    { n: 'base', pt: 12, f: 0 },
    { n: 'coverProject', pt: 20, f: 2 },
    { n: 'coverTitle', pt: 30, f: 2, sp: -13 },
    { n: 'coverDate', pt: 22, f: 4, b: 1 },
    { n: 'tocTitle', pt: 20, f: 2 },
    { n: 'tocItem', pt: 15, f: 2 },
    { n: 'docTitle', pt: 24, f: 0, b: 1 },
    { n: 'docTitleDotum', pt: 24, f: 6, b: 1 },
    { n: 'securityTitle', pt: 20, f: 0, b: 1 },
    { n: 'divider', pt: 28, f: 2, b: 1 },
    { n: 'resumeTitle', pt: 22, f: 1, b: 1 },
    { n: 'formB', pt: 12, f: 0, b: 1 },
    { n: 'body', pt: 12, f: 0 },
    { n: 'submitStmt', pt: 15, f: 0, b: 1 },
    { n: 'dateBold', pt: 12, f: 0, b: 1 },
    { n: 'certLine', pt: 30, f: 0, b: 1, sp: -10 },
    { n: 'client', pt: 16, f: 0, b: 1, sp: -10 },
    { n: 'signLabel', pt: 11, f: 5, b: 1 },
    { n: 'signName', pt: 11, f: 5, b: 1, sp: 10 },
    { n: 'signCo', pt: 11, f: 5, b: 1 },
    { n: 'td10', pt: 10, f: 0 },
    { n: 'th11', pt: 11, f: 0, b: 1 },
    { n: 'orgTh', pt: 11, f: 3, b: 1 },
    { n: 'orgTdB', pt: 10, f: 3, b: 1, sp: -22 },
    { n: 'orgTd', pt: 10, f: 3, sp: -15 },
    { n: 'orgTdRoot', pt: 10, f: 3 },
    { n: 'schTh', pt: 11, f: 3, b: 1 },
    { n: 'schTd', pt: 10, f: 3 },
    { n: 'resTd', pt: 12, f: 1 },
    { n: 'resOrg', pt: 10, f: 7 },
    { n: 'boxTitle', pt: 11, f: 5, b: 1 },
    { n: 'certCopyTitle', pt: 16, f: 1, b: 1 },
    { n: 'td12', pt: 12, f: 0 },
    { n: 'rosterCo', pt: 12, f: 0, sp: -25 },
    { n: 'rosterTd', pt: 10, f: 0, sp: -8 },
    { n: 'logoPh', pt: 10, f: 6, c: '#888888' }
  ];
  // 빈 줄(간격)용 글자 크기 — B(pt) 그대로 한 줄 높이가 되도록 100% 줄간격 문단과 쓴다.
  var BLANK_SIZES = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 128, 136, 144, 152, 160, 168, 176, 184, 192, 200, 210, 220, 230, 240];
  var CH_BY_NAME = {};
  var CH_ID = {};
  CH_DEFS.forEach(function (d) { d.b = d.b ? 1 : 0; });
  BLANK_SIZES.forEach(function (s) { CH_DEFS.push({ n: 'blk' + s, pt: s, f: 0, b: 0, blankPt: s }); });
  CH_DEFS.forEach(function (d, i) {
    CH_BY_NAME[d.n] = d;
    CH_ID[d.n] = i;
  });

  /* ---------- 문단 모양 ---------- */
  // a: 가로 정렬, v: 세로 정렬, ls: 줄간격(%), m: [intent,left,right,prev,next] (HWPUNIT)
  var PARA_DEFS = [
    { n: 'left160', a: 'LEFT', ls: 160 },
    { n: 'center160', a: 'CENTER', ls: 160 },
    { n: 'center150', a: 'CENTER', ls: 150 },
    { n: 'center200', a: 'CENTER', ls: 200 },
    { n: 'center220', a: 'CENTER', ls: 220 },
    { n: 'center250', a: 'CENTER', ls: 250 },
    { n: 'center300', a: 'CENTER', ls: 300 },
    { n: 'center155', a: 'CENTER', ls: 155 },
    { n: 'center180', a: 'CENTER', ls: 180 },
    { n: 'distribute200', a: 'DISTRIBUTE', ls: 200 },
    { n: 'justify280', a: 'JUSTIFY', ls: 280 },
    { n: 'justify250', a: 'JUSTIFY', ls: 250 },
    { n: 'justify200', a: 'JUSTIFY', ls: 200 },
    { n: 'justify130', a: 'JUSTIFY', ls: 130 },
    { n: 'right200', a: 'RIGHT', ls: 200 },
    { n: 'right160', a: 'RIGHT', ls: 160 },
    { n: 'tocMain', a: 'LEFT', ls: 250, m: [0, 12000, 0, 0, 0] },
    { n: 'tocSub', a: 'LEFT', ls: 220, m: [0, 12000, 0, 0, 0] },
    { n: 'tocField', a: 'LEFT', ls: 200, m: [0, 16000, 0, 0, 0] },
    { n: 'divider', a: 'CENTER', ls: 160, m: [0, 0, 0, 25000, 1416] },
    { n: 'seonimLine', a: 'JUSTIFY', ls: 180 },
    { n: 'seonimIndent', a: 'JUSTIFY', ls: 180, m: [0, 7500, 0, 0, 0] },
    { n: 'tc160', a: 'CENTER', v: 'CENTER', ls: 160 },
    { n: 'tl160', a: 'LEFT', v: 'CENTER', ls: 160 },
    { n: 'tr160', a: 'RIGHT', v: 'CENTER', ls: 160 },
    { n: 'tc100', a: 'CENTER', v: 'CENTER', ls: 100, snap: '1' },
    { n: 'tl100', a: 'LEFT', v: 'CENTER', ls: 100, snap: '1' },
    { n: 'tc200', a: 'CENTER', v: 'CENTER', ls: 200 },
    { n: 'tr200', a: 'RIGHT', v: 'CENTER', ls: 200 },
    { n: 'left100', a: 'LEFT', ls: 100 },
    { n: 'center100', a: 'CENTER', ls: 100 },
    { n: 'tc150', a: 'CENTER', v: 'CENTER', ls: 150 },
    { n: 'tl150', a: 'LEFT', v: 'CENTER', ls: 150 },
    { n: 'tdist160', a: 'DISTRIBUTE', v: 'CENTER', ls: 160 }
  ];
  var PARA_ID = {};
  PARA_DEFS.forEach(function (d, i) { PARA_ID[d.n] = i; });

  // 문서 블록 스타일 이름 → { c: 글자모양, p: 문단모양 }
  var STYLE = {
    coverProject: { c: 'coverProject', p: 'distribute200' },
    coverTitle: { c: 'coverTitle', p: 'distribute200' },
    coverDate: { c: 'coverDate', p: 'center200' },
    tocTitle: { c: 'tocTitle', p: 'center160' },
    tocMain: { c: 'tocItem', p: 'tocMain' },
    tocSub: { c: 'tocItem', p: 'tocSub' },
    tocField: { c: 'tocItem', p: 'tocField' },
    docTitle: { c: 'docTitle', p: 'center160' },
    docTitleDotum: { c: 'docTitleDotum', p: 'center220' },
    securityTitle: { c: 'securityTitle', p: 'center200' },
    divider: { c: 'divider', p: 'divider' },
    resumeTitle: { c: 'resumeTitle', p: 'center155' },
    resumeH1: { c: 'resumeTitle', p: 'center155' },
    h2: { c: 'resumeTitle', p: 'center180' },
    formB: { c: 'formB', p: 'justify280' },
    seonimLine: { c: 'body', p: 'seonimLine' },
    seonimIndent: { c: 'body', p: 'seonimIndent' },
    body280: { c: 'body', p: 'justify280' },
    body: { c: 'body', p: 'justify200' },
    body250: { c: 'body', p: 'justify250' },
    body130: { c: 'body', p: 'justify130' },
    rosterLine: { c: 'body', p: 'justify200' },
    rosterLine130: { c: 'body', p: 'justify130' },
    submitStmt: { c: 'submitStmt', p: 'center250' },
    dateBold: { c: 'dateBold', p: 'center200' },
    dateRight: { c: 'body', p: 'right200' },
    certLine: { c: 'certLine', p: 'center200' },
    client: { c: 'client', p: 'justify200' },
    resNote: { c: 'resOrg', p: 'justify130' }
  };

  function fontFacesXml() {
    var langs = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER'];
    var out = ['<hh:fontfaces itemCnt="7">'];
    langs.forEach(function (lang) {
      out.push('<hh:fontface lang="' + lang + '" fontCnt="' + FONTS.length + '">');
      FONTS.forEach(function (f, i) {
        out.push('<hh:font id="' + i + '" face="' + esc(f.name) + '" type="' + f.type + '" isEmbedded="0"><hh:typeInfo ' + f.ti + '/></hh:font>');
      });
      out.push('</hh:fontface>');
    });
    out.push('</hh:fontfaces>');
    return out.join('');
  }

  /* ---------- 테두리/배경 ---------- */
  var BF = {
    none: 1, noneBase: 2, grid12: 3,
    thF1: 4, thF1L: 5, thF1R: 6,
    thEA: 7, thEA_L: 8, thEA_R: 9,
    barCC: 10, barCC_B: 11, box40: 12
  };
  var BORDER_FILLS = [
    [1, ['NONE', 'NONE', 'NONE', 'NONE'], null],
    [2, ['NONE', 'NONE', 'NONE', 'NONE'], null],
    [3, ['SOLID', 'SOLID', 'SOLID', 'SOLID'], null],
    [4, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#F1F1F1'],
    [5, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#F1F1F1'],
    [6, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#F1F1F1'],
    [7, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#EAEAEA'],
    [8, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#EAEAEA'],
    [9, ['SOLID', 'SOLID', 'SOLID|0.4|DOUBLE', 'DOUBLE_SLIM'], '#EAEAEA'],
    [10, ['NONE', 'NONE', 'NONE', 'NONE'], '#CCCCCC'],
    [11, ['NONE', 'NONE', 'NONE', 'SOLID|0.4'], '#CCCCCC'],
    [12, ['SOLID|0.4', 'SOLID|0.4', 'SOLID|0.4', 'SOLID|0.4'], null]
  ];
  // 테두리 형식 표기: 기본 'SOLID/0.12', 'SOLID|0.4' 는 두께만 바꾼 SOLID,
  // 'SOLID|0.4|DOUBLE' 는 위쪽 0.4mm SOLID.
  function sideXml(tag, spec) {
    var parts = String(spec).split('|');
    var type = parts[0];
    var width = '0.12 mm';
    if (parts[1]) width = parts[1] + ' mm';
    if (type === 'NONE') width = '0.1 mm';
    return '<hh:' + tag + ' type="' + type + '" width="' + width + '" color="#000000"/>';
  }
  function borderFillXml(id, sides, fill) {
    // sides: [l, r, t, b]
    var l = sides[0], r = sides[1], t = sides[2], b = sides[3];
    if (l.indexOf('SOLID|') === 0 && l.indexOf('|', 6) < 0) l = 'SOLID|0.4';
    if (r.indexOf('SOLID|') === 0) r = 'SOLID|0.4';
    if (t.indexOf('SOLID|') === 0) t = 'SOLID|0.4';
    if (b.indexOf('SOLID|') === 0) b = 'SOLID|0.4';
    // 머리행: 왼쪽/오른쪽 0.4mm, 위 0.4mm, 아래 이중 실선 0.5mm
    var out = ['<hh:borderFill id="' + id + '" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">',
      '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>',
      sideXml('leftBorder', l), sideXml('rightBorder', r),
      sideXml('topBorder', t), sideXml('bottomBorder', b),
      '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'];
    if (fill) out.push('<hc:fillBrush><hc:winBrush faceColor="' + fill + '" hatchColor="#FF000000" alpha="0"/></hc:fillBrush>');
    out.push('</hh:borderFill>');
    return out.join('');
  }
  function borderFillsXml(extraDefs) {
    // 헤더 셀 변형(첫 열/가운데/끝 열)은 외곽선 두께를 0.4mm로 맞춘다.
    var defs = [
      { id: 1, l: 'NONE', r: 'NONE', t: 'NONE', b: 'NONE', fill: null },
      { id: 2, l: 'NONE', r: 'NONE', t: 'NONE', b: 'NONE', fill: null },
      { id: 3, l: 'SOLID', r: 'SOLID', t: 'SOLID', b: 'SOLID', fill: null },
      { id: 4, l: 'SOLID', r: 'SOLID', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#F1F1F1' },
      { id: 5, l: 'SOLID|0.4', r: 'SOLID', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#F1F1F1' },
      { id: 6, l: 'SOLID', r: 'SOLID|0.4', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#F1F1F1' },
      { id: 7, l: 'SOLID', r: 'SOLID', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#EAEAEA' },
      { id: 8, l: 'SOLID|0.4', r: 'SOLID', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#EAEAEA' },
      { id: 9, l: 'SOLID', r: 'SOLID|0.4', t: 'SOLID|0.4', b: 'DOUBLE_SLIM|0.5', fill: '#EAEAEA' },
      { id: 10, l: 'NONE', r: 'NONE', t: 'NONE', b: 'NONE', fill: '#CCCCCC' },
      { id: 11, l: 'NONE', r: 'NONE', t: 'NONE', b: 'SOLID|0.4', fill: '#CCCCCC' },
      { id: 12, l: 'SOLID|0.4', r: 'SOLID|0.4', t: 'SOLID|0.4', b: 'SOLID|0.4', fill: null }
    ];
    var all = defs.concat(extraDefs || []);
    var out = ['<hh:borderFills itemCnt="' + all.length + '">'];
    all.forEach(function (d) {
      var out2 = ['<hh:borderFill id="' + d.id + '" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">',
        '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>'];
      // 위/아래 테두리의 두께·선종류를 지정 (0.5mm DOUBLE_SLIM 등)
      function s(tag, spec) {
        var parts = String(spec).split('|');
        var type = parts[0];
        var width = parts[1] ? parts[1] + ' mm' : (type === 'NONE' ? '0.1 mm' : '0.12 mm');
        return '<hh:' + tag + ' type="' + type + '" width="' + width + '" color="#000000"/>';
      }
      out2.push(s('leftBorder', d.l), s('rightBorder', d.r), s('topBorder', d.t), s('bottomBorder', d.b));
      out2.push('<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>');
      if (d.fill) out2.push('<hc:fillBrush><hc:winBrush faceColor="' + d.fill + '" hatchColor="#FF000000" alpha="0"/></hc:fillBrush>');
      out2.push('</hh:borderFill>');
      out.push(out2.join(''));
    });
    out.push('</hh:borderFills>');
    return out.join('');
  }

  function charPrXml(id, def) {
    var height = Math.round((def.blankPt != null ? def.blankPt : def.pt) * 100);
    var font = def.f || 0;
    var bold = def.b;
    var color = def.c || '#000000';
    var sp = def.sp != null ? def.sp : 0;
    var ratio = def.ratio != null ? def.ratio : 100;
    var rel = def.rel != null ? def.rel : 100;
    var fonts = ' hangul="' + font + '" latin="' + font + '" hanja="' + font + '" japanese="' + font + '" other="' + font + '" symbol="' + font + '" user="' + font + '"';
    var zRatio = ' hangul="' + ratio + '" latin="' + ratio + '" hanja="' + ratio + '" japanese="' + ratio + '" other="' + ratio + '" symbol="' + ratio + '" user="' + ratio + '"';
    var zSp = ' hangul="' + sp + '" latin="' + sp + '" hanja="' + sp + '" japanese="' + sp + '" other="' + sp + '" symbol="' + sp + '" user="' + sp + '"';
    var zRel = ' hangul="' + rel + '" latin="' + rel + '" hanja="' + rel + '" japanese="' + rel + '" other="' + rel + '" symbol="' + rel + '" user="' + rel + '"';
    var z0 = ' hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"';
    var ul = def.ul ? '<hh:underline type="SOLID" shape="SOLID" color="#000000"/>' : '<hh:underline type="NONE" shape="SOLID" color="#000000"/>';
    return '<hh:charPr id="' + id + '" height="' + height + '" textColor="' + color + '" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="2">' +
      '<hh:fontRef' + fonts + '/>' +
      '<hh:ratio' + zRatio + '/>' +
      '<hh:spacing' + zSp + '/>' +
      '<hh:relSz' + zRel + '/>' +
      '<hh:offset' + z0 + '/>' +
      (bold ? '<hh:bold/>' : '') +
      ul +
      '<hh:strikeout shape="NONE" color="#000000"/>' +
      '<hh:outline type="NONE"/>' +
      '<hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/>' +
      '</hh:charPr>';
  }
  function charPropsXml(extraDefs) {
    var all = CH_DEFS.concat(extraDefs || []);
    var out = ['<hh:charProperties itemCnt="' + all.length + '">'];
    all.forEach(function (d, i) { out.push(charPrXml(i, d)); });
    out.push('</hh:charProperties>');
    return out.join('');
  }

  function paraPrXml(id, def) {
    var align = def.a || 'LEFT';
    var valign = def.v || 'BASELINE';
    var line = def.ls != null ? def.ls : 160;
    var m = def.m || [0, 0, 0, 0, 0];
    var margin = '<hh:margin><hc:intent value="' + m[0] + '" unit="HWPUNIT"/><hc:left value="' + m[1] + '" unit="HWPUNIT"/><hc:right value="' + m[2] + '" unit="HWPUNIT"/><hc:prev value="' + m[3] + '" unit="HWPUNIT"/><hc:next value="' + m[4] + '" unit="HWPUNIT"/></hh:margin>';
    var sw = '<hp:switch>' +
      '<hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">' + margin +
      '<hh:lineSpacing type="PERCENT" value="' + line + '" unit="HWPUNIT"/></hp:case>' +
      '<hp:default>' + margin +
      '<hh:lineSpacing type="PERCENT" value="' + line + '" unit="HWPUNIT"/></hp:default></hp:switch>';
    var snap = def.snap != null ? def.snap : '0';
    return '<hh:paraPr id="' + id + '" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="' + snap + '" suppressLineNumbers="0" checked="0">' +
      '<hh:align horizontal="' + align + '" vertical="' + valign + '"/><hh:heading type="NONE" idRef="0" level="0"/>' +
      '<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>' +
      '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>' + sw +
      '<hh:border borderFillIDRef="2" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>';
  }
  function paraPropsXml(extraDefs) {
    var all = PARA_DEFS.concat(extraDefs || []);
    var out = ['<hh:paraProperties itemCnt="' + all.length + '">'];
    all.forEach(function (d, i) { out.push(paraPrXml(i, d)); });
    out.push('</hh:paraProperties>');
    return out.join('');
  }

  function headerXml(extraBd, extraPara, extraCh) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<hh:head ' + NS + ' version="1.2" secCnt="1">' +
      '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>' +
      '<hh:refList>' + fontFacesXml() + borderFillsXml(extraBd) + charPropsXml(extraCh) +
      '<hh:tabProperties itemCnt="2"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/><hh:tabPr id="1" autoTabLeft="1" autoTabRight="0"/></hh:tabProperties>' +
      '<hh:numberings itemCnt="0"></hh:numberings>' +
      paraPropsXml(extraPara) +
      '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="' + CH_ID.base + '" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>' +
      '</hh:refList>' +
      '<hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>' +
      '<hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption>' +
      '<hh:trackchageConfig flags="56"/></hh:head>';
  }

  /* ---------- 용지/여백 (원본 서식 HWP5 PageDef) ---------- */
  var SECPR = '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="1" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">' +
    '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>' +
    '<hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
    '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
    '<hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>' +
    '<hp:pagePr landscape="WIDELY" width="59528" height="84188" gutterType="LEFT_ONLY">' +
    '<hp:margin header="1700" footer="1700" gutter="0" left="6519" right="6519" top="8503" bottom="4251"/></hp:pagePr>' +
    '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>' +
    '<hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="12280" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="224"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>' +
    '<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="0" right="0" top="0" bottom="0"/></hp:pageBorderFill>' +
    '<hp:pageBorderFill type="EVEN" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
    '<hp:pageBorderFill type="ODD" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
    '</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>';

  var TABLE_TOTAL_W = 46490; // 본문 폭 (59528 - 6519*2)

  var FIXED_BF_COUNT = 12;

  function SectionBuilder() {
    this.parts = [];
    this.pid = 0;
    this.tblSeq = 1000000;
    this.started = false;
    this.extraBd = {};
    this.extraBdList = [];
    this.extraPara = {};
    this.extraParaList = [];
    this.extraCh = {};
    this.extraChList = [];
  }
  SectionBuilder.prototype.nextPid = function () { this.pid += 1; return this.pid - 1; };

  // 'bd[kttk]' / 'bd[kttk]|F1' 셀 테두리 코드: L,R,T,B 각각 k=0.4mm, t=0.12mm, d=0.5mm 이중선, x=없음
  // 뒤의 |F1·|EA 는 헤더 셀 배경 채움(연한 회색).
  SectionBuilder.prototype.bdId = function (code) {
    if (!code || code.indexOf('bd[') !== 0 || code.length < 7) return null;
    if (this.extraBd[code] != null) return this.extraBd[code];
    var m = /^bd\[(.{4})\](?:\|([A-Za-z0-9]+))?$/.exec(code);
    var c = m ? m[1] : code.slice(3, 7);
    var fillKey = m && m[2] ? m[2].toUpperCase() : '';
    var fill = fillKey === 'F1' ? '#F1F1F1' : (fillKey === 'EA' ? '#EAEAEA' : null);
    var conv = function (ch) {
      if (ch === 'k') return 'SOLID|0.4';
      if (ch === 't') return 'SOLID|0.12';
      if (ch === 'd') return 'DOUBLE_SLIM|0.5';
      return 'NONE';
    };
    var def = { id: FIXED_BF_COUNT + this.extraBdList.length + 1, l: conv(c.charAt(0)), r: conv(c.charAt(1)), t: conv(c.charAt(2)), b: conv(c.charAt(3)), fill: fill };
    this.extraBdList.push(def);
    this.extraBd[code] = def.id;
    return def.id;
  };
  SectionBuilder.prototype.paraId = function (baseKey, k) {
    var baseId = PARA_ID[baseKey] != null ? PARA_ID[baseKey] : PARA_ID.left160;
    if (!k || k >= 0.995) return baseId;
    var bd0 = PARA_DEFS[baseId];
    var ls = Math.max(45, Math.round((bd0.ls != null ? bd0.ls : 160) * k));
    var key = baseKey + '@' + ls;
    if (this.extraPara[key] != null) return this.extraPara[key];
    var def = { n: key, a: bd0.a, v: bd0.v, ls: ls, m: bd0.m, snap: bd0.snap };
    var id = PARA_DEFS.length + this.extraParaList.length;
    this.extraParaList.push(def);
    this.extraPara[key] = id;
    return id;
  };

  // 자간(sp %)·글자 크기(fs pt)를 바꿔야 하는 셀(긴 주소 한 줄 맞춤 등)은 글자 모양을 복제해 별도 charPr로 만든다.
  SectionBuilder.prototype.charIdFor = function (name, sp, fs) {
    var baseName = CH_ID[name] != null ? name : 'base';
    var spN = (sp == null || sp === 0 || isNaN(Number(sp))) ? null : Math.round(Number(sp));
    var fsN = (fs == null || fs === 0 || isNaN(Number(fs))) ? null : Math.round(Number(fs));
    if (spN == null && fsN == null) return CH_ID[baseName];
    var key = baseName + '@' + (fsN != null ? fsN : '') + '/' + (spN != null ? spN : '');
    if (this.extraCh[key] != null) return this.extraCh[key];
    var base = CH_BY_NAME[baseName] || CH_BY_NAME.base;
    var def = { n: key, pt: fsN != null ? fsN : base.pt, f: base.f, b: base.b, c: base.c, sp: spN != null ? spN : (base.sp || 0), ratio: base.ratio, rel: base.rel };
    var id = CH_DEFS.length + this.extraChList.length;
    this.extraChList.push(def);
    this.extraCh[key] = id;
    return id;
  };

  SectionBuilder.prototype.para = function (block, pageBreak) {
    var style = STYLE[block.s] || STYLE.body;
    var k = (block.k != null && block.k < 0.995) ? Math.max(0.4, block.k) : 1;
    var charName = style.c;
    var paraKey = style.p;
    if (block.s === 'blank') {
      var sz = Math.round(block.size || 12);
      charName = 'blk' + sz;
      if (CH_ID[charName] == null) charName = 'blk' + nearestBlankSize(sz);
      paraKey = 'left100';
    }
    var charId = CH_ID[charName] != null ? CH_ID[charName] : CH_ID.base;
    var paraId = this.paraId(paraKey, k);
    if (block.runs && block.runs.length) {
      // 한 문단 안에서 글자 모양을 섞어 쓰는 경우 (줄바꿈 없는 한 줄)
      var pidR = this.nextPid();
      var bodyR = '';
      if (!this.started) {
        bodyR += '<hp:run charPrIDRef="' + CH_ID.base + '">' + SECPR + '</hp:run>';
        this.started = true;
      }
      block.runs.forEach(function (r) {
        var rid = CH_ID[r.ch] != null ? CH_ID[r.ch] : charId;
        var rt = String(r.x == null ? '' : r.x);
        if (rt !== '') bodyR += '<hp:run charPrIDRef="' + rid + '"><hp:t>' + esc(rt) + '</hp:t></hp:run>';
      });
      var pbR = pageBreak ? '1' : '0';
      this.parts.push('<hp:p id="' + pidR + '" paraPrIDRef="' + paraId + '" styleIDRef="0" pageBreak="' + pbR + '" columnBreak="0" merged="0">' + bodyR + '</hp:p>');
      return;
    }
    var lines = String(block.text == null ? '' : block.text).replace(/\r\n?/g, '\n').split('\n');
    for (var li = 0; li < lines.length; li++) {
      var pid = this.nextPid();
      var body = '';
      if (!this.started) {
        body += '<hp:run charPrIDRef="' + CH_ID.base + '">' + SECPR + '</hp:run>';
        this.started = true;
      }
      if (lines[li] !== '') {
        body += '<hp:run charPrIDRef="' + charId + '"><hp:t>' + esc(lines[li]) + '</hp:t></hp:run>';
      } else {
        // 빈 문단도 글자 모양(높이)이 살아 있도록 빈 run을 둔다.
        body += '<hp:run charPrIDRef="' + charId + '"></hp:run>';
      }
      var pb = (pageBreak && li === 0) ? '1' : '0';
      this.parts.push('<hp:p id="' + pid + '" paraPrIDRef="' + paraId + '" styleIDRef="0" pageBreak="' + pb + '" columnBreak="0" merged="0">' + body + '</hp:p>');
    }
  };
  function nearestBlankSize(sz) {
    var best = BLANK_SIZES[0], d = 1e9;
    BLANK_SIZES.forEach(function (s) { var dd = Math.abs(s - sz); if (dd < d) { d = dd; best = s; } });
    return best;
  }

  function cellCharName(cell) {
    if (cell.ch && CH_ID[cell.ch] != null) return cell.ch;
    if (cell.ch === 'signLabel') return 'signLabel';
    return cell.hd ? 'th11' : 'td10';
  }
  function cellPt(cell) {
    if (cell && cell.fs) return Number(cell.fs);
    var d = CH_BY_NAME[cellCharName(cell)];
    return d ? d.pt : 10;
  }
  function cellParaKey(cell) {
    if (cell.p && PARA_ID[cell.p] != null) return cell.p;
    if (cell.a === 'l') return 'tl160';
    if (cell.a === 'r') return 'tr160';
    return 'tc160';
  }
  function cellBfId(sb, cell, tbl, p, nCols) {
    if (cell.bf) {
      if (cell.bf.indexOf('bd[') === 0) return sb.bdId(cell.bf);
      if (BF[cell.bf] != null) return BF[cell.bf];
    }
    if (cell.hd) {
      var set = (tbl.thBf === 'EA') ? [7, 8, 9] : [4, 5, 6];
      if (p.col === 0) return set[1];
      if (p.col + p.cs >= nCols) return set[2];
      return set[0];
    }
    if (tbl.bf === 'none') return BF.none;
    if (tbl.bf === 'box') return BF.box40;
    return BF.grid12;
  }

  SectionBuilder.prototype.table = function (tbl, pageBreak) {
    var k = (tbl.k != null && tbl.k < 0.995) ? Math.max(0.4, tbl.k) : 1;
    var cols = tbl.cols && tbl.cols.length ? tbl.cols : [1];
    var nCols = cols.length;
    var rows = tbl.rows || [];
    var sum = 0;
    cols.forEach(function (c) { sum += Math.max(0, Number(c) || 0); });
    if (sum <= 0) sum = nCols;
    var totalW = tbl.w || TABLE_TOTAL_W;
    var colW = cols.map(function (c) { return Math.floor(Math.max(0, Number(c) || 0) / sum * totalW); });
    var diff = totalW - colW.reduce(function (a, b) { return a + b; }, 0);
    colW[colW.length - 1] += diff;

    var inM = tbl.inM || [360, 360, 141, 141];
    var outM = tbl.outM || [140, 140, 140, 140];
    var inMTB = [inM[2], Math.round(inM[3] * k), Math.round(inM[2] * k)];
    var inTop = Math.round(inM[2] * k), inBot = Math.round(inM[3] * k);
    var outTop = Math.round(outM[2] * k), outBot = Math.round(outM[3] * k);

    // 셀 배치 (colSpan/rowSpan)
    var occupied = [];
    for (var ri = 0; ri < rows.length; ri++) { occupied[ri] = []; for (var cc = 0; cc < nCols; cc++) occupied[ri][cc] = false; }
    var placed = [];
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells || [];
      var c = 0;
      for (var kk = 0; kk < cells.length; kk++) {
        while (c < nCols && occupied[r][c]) c++;
        if (c >= nCols) break;
        var cell = cells[kk] || {};
        var cs = Math.max(1, Math.min(cell.cs || 1, nCols - c));
        var rs = Math.max(1, Math.min(cell.rs || 1, rows.length - r));
        placed.push({ cell: cell, row: r, col: c, cs: cs, rs: rs });
        for (var dr = 0; dr < rs; dr++) {
          for (var dc = 0; dc < cs; dc++) {
            if (occupied[r + dr]) occupied[r + dr][c + dc] = true;
          }
        }
        c += cs;
      }
    }
    function cellLines(p) {
      if (!p.cell || p.cell.x == null || String(p.cell.x) === '') return 0;
      var w = 0;
      for (var d0 = 0; d0 < p.cs; d0++) w += colW[p.col + d0];
      var avail = Math.max(200, w - inM[0] - inM[1]);
      var spF = 1 + ((Number(p.cell.sp) || 0) / 100);
      return Core.wrapCount(p.cell.x, cellPt(p.cell), avail / Math.max(0.4, spF));
    }
    function cellNeed(p, ln) {
      var pt = cellPt(p.cell);
      var pk = cellParaKey(p.cell);
      var baseLs = PARA_DEFS[PARA_ID[pk] != null ? PARA_ID[pk] : PARA_ID.left160].ls || 160;
      var lsEff = Math.max(45, Math.round(baseLs * k));
      return (ln - 1) * pt * lsEff + pt * 100 + Math.round((inM[2] + inM[3]) * k);
    }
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
        for (var dr2 = 0; dr2 < p.rs && p.row + dr2 < rowH.length; dr2++) have += rowH[p.row + dr2];
        if (have < need) rowH[p.row + p.rs - 1] += (need - have);
      }
    });
    var totalH = rowH.reduce(function (a, b) { return a + b; }, 0);

    this.tblSeq += 1;
    var tblId = this.tblSeq;
    var out = [];
    var tblBfId = BF.grid12;
    if (tbl.bf === 'none') tblBfId = BF.none;
    else if (tbl.bf === 'box') tblBfId = BF.box40;
    else if (tbl.bf && tbl.bf.indexOf('bd[') === 0) tblBfId = this.bdId(tbl.bf);
    out.push('<hp:tbl id="' + tblId + '" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="' + rows.length + '" colCnt="' + nCols + '" cellSpacing="0" borderFillIDRef="' + tblBfId + '" noAdjust="0">');
    out.push('<hp:sz width="' + totalW + '" widthRelTo="ABSOLUTE" height="' + totalH + '" heightRelTo="ABSOLUTE" protect="0"/>');
    if (tbl.pos && tbl.pos.paper) {
      out.push('<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" horzAlign="LEFT" vertOffset="' + (tbl.pos.top || 0) + '" horzOffset="' + (tbl.pos.left || 0) + '"/>');
    } else {
      out.push('<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>');
    }
    out.push('<hp:outMargin left="' + outM[0] + '" right="' + outM[1] + '" top="' + outTop + '" bottom="' + outBot + '"/><hp:inMargin left="' + inM[0] + '" right="' + inM[1] + '" top="' + inTop + '" bottom="' + inBot + '"/>');

    var byRow = [];
    placed.forEach(function (p) { if (!byRow[p.row]) byRow[p.row] = []; byRow[p.row].push(p); });
    byRow.forEach(function (list) { list.sort(function (a, b) { return a.col - b.col; }); });

    for (var rr = 0; rr < rows.length; rr++) {
      out.push('<hp:tr>');
      (byRow[rr] || []).forEach(function (p) {
        var cell = p.cell;
        var w = 0;
        for (var dc2 = 0; dc2 < p.cs; dc2++) w += colW[p.col + dc2];
        var h = 0;
        for (var dr2 = 0; dr2 < p.rs; dr2++) h += rowH[p.row + dr2];
        var bf = cellBfId(this, cell, tbl, p, nCols);
        var charName = cellCharName(cell);
        var charId = this.charIdFor(charName, cell.sp, cell.fs);
        var paraId = this.paraId(cellParaKey(cell), k);
        var lineTexts = String(cell.x == null ? '' : cell.x).replace(/\r\n?/g, '\n').split('\n');
        var sub = '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">';
        lineTexts.forEach(function (lt) {
          var pid = this.nextPid();
          var run = lt !== '' ? '<hp:run charPrIDRef="' + charId + '"><hp:t>' + esc(lt) + '</hp:t></hp:run>' : '<hp:run charPrIDRef="' + charId + '"></hp:run>';
          sub += '<hp:p id="' + pid + '" paraPrIDRef="' + paraId + '" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">' + run + '</hp:p>';
        }, this);
        sub += '</hp:subList>';
        out.push('<hp:tc name="" header="' + (cell.hd ? '1' : '0') + '" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="' + bf + '">' +
          sub +
          '<hp:cellAddr colAddr="' + p.col + '" rowAddr="' + p.row + '"/>' +
          '<hp:cellSpan colSpan="' + p.cs + '" rowSpan="' + p.rs + '"/>' +
          '<hp:cellSz width="' + w + '" height="' + h + '"/>' +
          '<hp:cellMargin left="' + inM[0] + '" right="' + inM[1] + '" top="' + inTop + '" bottom="' + inBot + '"/></hp:tc>');
      }, this);
      out.push('</hp:tr>');
    }
    out.push('</hp:tbl>');
    var pid = this.nextPid();
    var body = '';
    if (!this.started) {
      body += '<hp:run charPrIDRef="' + CH_ID.base + '">' + SECPR + '</hp:run>';
      this.started = true;
    }
    body += '<hp:run charPrIDRef="' + CH_ID.base + '">' + out.join('') + '</hp:run>';
    var pb = pageBreak ? '1' : '0';
    var paId = (tbl.pa && PARA_ID[tbl.pa] != null) ? PARA_ID[tbl.pa] : PARA_ID.left160;
    this.parts.push('<hp:p id="' + pid + '" paraPrIDRef="' + paId + '" styleIDRef="0" pageBreak="' + pb + '" columnBreak="0" merged="0">' + body + '</hp:p>');
  };

  SectionBuilder.prototype.xml = function () {
    if (!this.started) {
      this.para({ t: 'p', s: 'blank', size: 12 }, false);
    }
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<hs:sec ' + NS + '>' + this.parts.join('') + '</hs:sec>';
  };

  function buildSection(doc) {
    var sb = new SectionBuilder();
    doc.pages.forEach(function (pg, pi) {
      pg.blocks.forEach(function (bl, bi) {
        var pb = pi > 0 && bi === 0;
        if (bl.t === 'table') sb.table(bl, pb);
        else sb.para(bl, pb);
      });
    });
    return sb;
  }
  function buildSectionXml(doc) { return buildSection(doc).xml(); }

  var VERSION_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.5" application="Hancom Office Hangul" appVersion="11, 0, 0, 3524 WIN32LEWindows_8"/>';
  var SETTINGS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>';
  var CONTAINER_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>';
  var MANIFEST_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>';

  function contentHpfXml(title) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<opf:package xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" version="" unique-identifier="" id="">' +
      '<opf:metadata><opf:title>' + esc(title) + '</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">River Studio 착수계 자동화</opf:meta><opf:meta name="CreatedDate" content="text"/><opf:meta name="ModifiedDate" content="text"/></opf:metadata>' +
      '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/><opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>' +
      '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>';
  }

  /* ---------- UTF-8 / CRC32 / ZIP(store) ---------- */
  function utf8Bytes(str) {
    str = String(str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
          i++;
        }
      }
      if (code < 0x80) out.push(code);
      else if (code < 0x800) out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
      else if (code < 0x10000) out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      else out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    }
    return new Uint8Array(out);
  }

  var CRC_TABLE = (function () {
    var table = new Int32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c;
    }
    return table;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function writeU16(arr, off, v) { arr[off] = v & 0xFF; arr[off + 1] = (v >>> 8) & 0xFF; }
  function writeU32(arr, off, v) {
    arr[off] = v & 0xFF; arr[off + 1] = (v >>> 8) & 0xFF;
    arr[off + 2] = (v >>> 16) & 0xFF; arr[off + 3] = (v >>> 24) & 0xFF;
  }
  function makeZip(files) {
    var now = new Date();
    var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (Math.floor(now.getSeconds() / 2))) & 0xFFFF;
    var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    var chunks = [];
    var central = [];
    var offset = 0;
    files.forEach(function (f) {
      var name = utf8Bytes(f.name);
      var data = typeof f.data === 'string' ? utf8Bytes(f.data) : f.data;
      var crc = crc32(data);
      var lh = new Uint8Array(30 + name.length);
      writeU32(lh, 0, 0x04034b50);
      writeU16(lh, 4, 20);
      writeU16(lh, 6, 0x0800); // UTF-8 names
      writeU16(lh, 8, 0);      // store
      writeU16(lh, 10, dosTime);
      writeU16(lh, 12, dosDate);
      writeU32(lh, 14, crc);
      writeU32(lh, 18, data.length);
      writeU32(lh, 22, data.length);
      writeU16(lh, 26, name.length);
      writeU16(lh, 28, 0);
      lh.set(name, 30);
      chunks.push(lh);
      chunks.push(data);
      central.push({ name: name, crc: crc, size: data.length, offset: offset });
      offset += lh.length + data.length;
    });
    var cdChunks = [];
    var cdSize = 0;
    central.forEach(function (e) {
      var ch = new Uint8Array(46 + e.name.length);
      writeU32(ch, 0, 0x02014b50);
      writeU16(ch, 4, 20);
      writeU16(ch, 6, 20);
      writeU16(ch, 8, 0x0800);
      writeU16(ch, 10, 0);
      writeU16(ch, 12, dosTime);
      writeU16(ch, 14, dosDate);
      writeU32(ch, 16, e.crc);
      writeU32(ch, 20, e.size);
      writeU32(ch, 24, e.size);
      writeU16(ch, 28, e.name.length);
      writeU16(ch, 30, 0);
      writeU16(ch, 32, 0);
      writeU16(ch, 34, 0);
      writeU16(ch, 36, 0);
      writeU32(ch, 38, 0);
      writeU32(ch, 42, e.offset);
      ch.set(e.name, 46);
      cdChunks.push(ch);
      cdSize += ch.length;
    });
    var eocd = new Uint8Array(22);
    writeU32(eocd, 0, 0x06054b50);
    writeU16(eocd, 4, 0);
    writeU16(eocd, 6, 0);
    writeU16(eocd, 8, central.length);
    writeU16(eocd, 10, central.length);
    writeU32(eocd, 12, cdSize);
    writeU32(eocd, 16, offset);
    writeU16(eocd, 20, 0);

    var total = offset + cdSize + eocd.length;
    var out = new Uint8Array(total);
    var pos = 0;
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    cdChunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    out.set(eocd, pos);
    return out;
  }

  function buildFromDoc(doc) {
    var title = '착수계';
    if (doc && doc.model && doc.model.project && doc.model.project.projectName) {
      title = '착수계 - ' + doc.model.project.projectName;
    }
    var sb = buildSection(doc);
    var sectionXml = sb.xml();
    var previewText = '';
    try { previewText = (doc.model && doc.model.project && doc.model.project.projectName) || ''; } catch (e) { previewText = ''; }
    var files = [
      { name: 'mimetype', data: 'application/hwp+zip' },
      { name: 'version.xml', data: VERSION_XML },
      { name: 'META-INF/container.xml', data: CONTAINER_XML },
      { name: 'META-INF/manifest.xml', data: MANIFEST_XML },
      { name: 'Contents/content.hpf', data: contentHpfXml(title) },
      { name: 'Contents/header.xml', data: headerXml(sb.extraBdList, sb.extraParaList, sb.extraChList) },
      { name: 'Contents/section0.xml', data: sectionXml },
      { name: 'settings.xml', data: SETTINGS_XML },
      { name: 'Preview/PrvText.txt', data: previewText }
    ];
    return makeZip(files);
  }

  function build(state) {
    return buildFromDoc(Core.buildDoc(state));
  }

  function bytesToBase64(bytes) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var out = [];
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = (i + 1 < bytes.length) ? bytes[i + 1] : 0, b2 = (i + 2 < bytes.length) ? bytes[i + 2] : 0;
      var n = (b0 << 16) | (b1 << 8) | b2;
      out.push(chars[(n >> 18) & 63]);
      out.push(chars[(n >> 12) & 63]);
      out.push(i + 1 < bytes.length ? chars[(n >> 6) & 63] : '=');
      out.push(i + 2 < bytes.length ? chars[n & 63] : '=');
    }
    return out.join('');
  }

  global.ChaksuHwpx = {
    build: build,
    buildFromDoc: buildFromDoc,
    _internals: {
      headerXml: headerXml,
      buildSectionXml: buildSectionXml,
      makeZip: makeZip,
      crc32: crc32,
      utf8Bytes: utf8Bytes,
      bytesToBase64: bytesToBase64,
      CH_ID: CH_ID,
      PARA_ID: PARA_ID,
      FONTS: FONTS,
      CH_DEFS: CH_DEFS,
      PARA_DEFS: PARA_DEFS
    }
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
