/* River Studio · 착수계 자동화 — HWPX(한글 OWPML) 생성기 (외부 라이브러리 없음)
 * - ChaksuCore.buildDoc(state)의 문서 블록 모델을 OWPML XML로 변환하고
 * - 자체 ZIP 작성기(무압축 store)로 .hwpx 패키지를 만든다.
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
  function escAttr(s) {
    return esc(s).replace(/"/g, '&quot;');
  }

  /* ---------- 글자/문단 스타일 정의 ---------- */
  // [name, height(0.01pt), font(0=함초롬돋움,1=함초롬바탕), bold, color]
  var CH_DEFS = [
    ['base', 1000, 1, 0],
    ['baseB', 1000, 1, 1],
    ['body', 1100, 1, 0],
    ['bodyB', 1100, 1, 1],
    ['sm', 900, 1, 0],
    ['smB', 900, 1, 1],
    ['xs', 850, 1, 0],
    ['xsB', 850, 1, 1],
    ['h2', 1200, 0, 1],
    ['h3', 1000, 0, 1],
    ['b13', 1300, 1, 1],
    ['b14', 1400, 1, 0],
    ['b16', 1600, 1, 1],
    ['b18', 1800, 1, 1],
    ['b24', 2400, 1, 1],
    ['b30', 3000, 1, 1],
    ['note', 900, 1, 0, '#555555'],
    ['g10', 1000, 0, 0],
    ['g11B', 1100, 0, 1],
    ['b12B', 1200, 1, 1],
    ['blk4', 400, 1, 0],
    ['blk8', 800, 1, 0],
    ['blk14', 1400, 1, 0],
    ['blk20', 2000, 1, 0],
    ['blk28', 2800, 1, 0],
    ['blk40', 4000, 1, 0],
    ['th', 850, 0, 1],
    ['b14B', 1400, 1, 1],
    ['b12B2', 1200, 1, 1],
    ['b16N', 1600, 1, 0],
    ['b10B', 1000, 1, 1]
  ];
  var CH_ID = {};
  CH_DEFS.forEach(function (d, i) { CH_ID[d[0]] = i; });

  // [id, align, lineSpacing%]
  var PARA_DEFS = [
    ['LEFT', 160],     // 0
    ['CENTER', 160],   // 1
    ['RIGHT', 160],    // 2
    ['JUSTIFY', 170],  // 3
    ['CENTER', 130],   // 4 table center
    ['LEFT', 130],     // 5 table left
    ['RIGHT', 130],    // 6 table right
    ['LEFT', 145],     // 7 toc
    ['CENTER', 130],   // 8 title/divider
    ['LEFT', 180],     // 9 body/form
    ['CENTER', 180],   // 10 cover
    ['RIGHT', 150]     // 11
  ];
  var PARA_ID = {
    left: 0, center: 1, right: 2, justify: 3,
    tc: 4, tl: 5, tr: 6, toc: 7, title: 8, body: 9, cover: 10, rightTight: 11
  };

  var STYLE = {
    coverProject: { c: 'b16', p: 'cover' },
    coverTitle: { c: 'b30', p: 'title' },
    coverDate: { c: 'b14', p: 'cover' },
    docTitle: { c: 'b18', p: 'center' },
    tocTitle: { c: 'b18', p: 'center' },
    tocItem: { c: 'body', p: 'toc' },
    divider: { c: 'b24', p: 'title' },
    h2: { c: 'h2', p: 'left' },
    h3: { c: 'h3', p: 'left' },
    body: { c: 'body', p: 'body' },
    bodyB: { c: 'bodyB', p: 'body' },
    bodyCenter: { c: 'body', p: 'center' },
    center: { c: 'body', p: 'center' },
    centerB: { c: 'bodyB', p: 'center' },
    company: { c: 'b12B', p: 'center' },
    client: { c: 'b14B', p: 'center' },
    certLine: { c: 'b14B', p: 'center' },
    right: { c: 'base', p: 'rightTight' },
    small: { c: 'sm', p: 'left' },
    note: { c: 'note', p: 'left' },
    form: { c: 'body', p: 'body' },
    formB: { c: 'bodyB', p: 'body' },
    blank: { c: 'blk8', p: 'left' }
  };
  var BLANK_CHAR = { 4: 'blk4', 8: 'blk8', 14: 'blk14', 20: 'blk20', 28: 'blk28', 40: 'blk40' };

  function fontFacesXml() {
    var langs = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER'];
    var out = ['<hh:fontfaces itemCnt="7">'];
    langs.forEach(function (lang) {
      out.push('<hh:fontface lang="' + lang + '" fontCnt="2">');
      out.push('<hh:font id="0" face="함초롬돋움" type="TTF" isEmbedded="0"><hh:typeInfo familyType="FCAT_GOTHIC" weight="6" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"/></hh:font>');
      out.push('<hh:font id="1" face="함초롬바탕" type="TTF" isEmbedded="0"><hh:typeInfo familyType="FCAT_GOTHIC" weight="6" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"/></hh:font>');
      out.push('</hh:fontface>');
    });
    out.push('</hh:fontfaces>');
    return out.join('');
  }

  function borderFillXml(id, sides, fill) {
    function side(t, v) { return '<hh:' + t + ' type="' + v + '" width="0.12 mm" color="#000000"/>'; }
    var out = [
      '<hh:borderFill id="' + id + '" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">',
      '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>',
      side('leftBorder', sides[0]), side('rightBorder', sides[1]),
      side('topBorder', sides[2]), side('bottomBorder', sides[3]),
      '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'
    ];
    if (fill) out.push('<hc:fillBrush><hc:winBrush faceColor="' + fill + '" hatchColor="#FF000000" alpha="0"/></hc:fillBrush>');
    out.push('</hh:borderFill>');
    return out.join('');
  }
  function borderFillsXml() {
    var out = ['<hh:borderFills itemCnt="6">'];
    out.push(borderFillXml(1, ['NONE', 'NONE', 'NONE', 'NONE']));
    out.push(borderFillXml(2, ['NONE', 'NONE', 'NONE', 'NONE'], 'none'));
    out.push(borderFillXml(3, ['SOLID', 'SOLID', 'SOLID', 'SOLID']));
    out.push(borderFillXml(4, ['SOLID', 'SOLID', 'SOLID', 'SOLID'], '#F2F2F2'));
    out.push(borderFillXml(5, ['NONE', 'NONE', 'SOLID', 'SOLID']));
    out.push(borderFillXml(6, ['SOLID', 'SOLID', 'NONE', 'SOLID']));
    out.push('</hh:borderFills>');
    return out.join('');
  }

  function charPrXml(id, def) {
    var height = def[1], font = def[2], bold = def[3], color = def[4] || '#000000';
    var fonts = ' hangul="' + font + '" latin="' + font + '" hanja="' + font + '" japanese="' + font + '" other="' + font + '" symbol="' + font + '" user="' + font + '"';
    var z100 = ' hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"';
    var z0 = ' hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"';
    return '<hh:charPr id="' + id + '" height="' + height + '" textColor="' + color + '" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="2">' +
      '<hh:fontRef' + fonts + '/>' +
      '<hh:ratio' + z100 + '/>' +
      '<hh:spacing' + z0 + '/>' +
      '<hh:relSz' + z100 + '/>' +
      '<hh:offset' + z0 + '/>' +
      (bold ? '<hh:bold/>' : '') +
      '<hh:underline type="NONE" shape="SOLID" color="#000000"/>' +
      '<hh:strikeout shape="NONE" color="#000000"/>' +
      '<hh:outline type="NONE"/>' +
      '<hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/>' +
      '</hh:charPr>';
  }
  function charPropsXml() {
    var out = ['<hh:charProperties itemCnt="' + CH_DEFS.length + '">'];
    CH_DEFS.forEach(function (d, i) { out.push(charPrXml(i, d)); });
    out.push('</hh:charProperties>');
    return out.join('');
  }

  function paraPrXml(id, def) {
    var align = def[0], line = def[1];
    var sw = '<hp:switch>' +
      '<hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">' +
      '<hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin>' +
      '<hh:lineSpacing type="PERCENT" value="' + line + '" unit="HWPUNIT"/></hp:case>' +
      '<hp:default>' +
      '<hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin>' +
      '<hh:lineSpacing type="PERCENT" value="' + line + '" unit="HWPUNIT"/></hp:default></hp:switch>';
    return '<hh:paraPr id="' + id + '" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0">' +
      '<hh:align horizontal="' + align + '" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>' +
      '<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>' +
      '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>' + sw +
      '<hh:border borderFillIDRef="2" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>';
  }
  function paraPropsXml() {
    var out = ['<hh:paraProperties itemCnt="' + PARA_DEFS.length + '">'];
    PARA_DEFS.forEach(function (d, i) { out.push(paraPrXml(i, d)); });
    out.push('</hh:paraProperties>');
    return out.join('');
  }

  function headerXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<hh:head ' + NS + ' version="1.2" secCnt="1">' +
      '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>' +
      '<hh:refList>' + fontFacesXml() + borderFillsXml() + charPropsXml() +
      '<hh:tabProperties itemCnt="2"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/><hh:tabPr id="1" autoTabLeft="1" autoTabRight="0"/></hh:tabProperties>' +
      '<hh:numberings itemCnt="0"></hh:numberings>' +
      paraPropsXml() +
      '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>' +
      '</hh:refList>' +
      '<hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>' +
      '<hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption>' +
      '<hh:trackchageConfig flags="56"/></hh:head>';
  }

  var SECPR = '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="1" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">' +
    '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>' +
    '<hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
    '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
    '<hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>' +
    '<hp:pagePr landscape="WIDELY" width="59528" height="84188" gutterType="LEFT_ONLY">' +
    '<hp:margin header="4251" footer="4251" gutter="0" left="5669" right="5669" top="2834" bottom="4251"/></hp:pagePr>' +
    '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>' +
    '<hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="12280" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="224"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>' +
    '<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
    '<hp:pageBorderFill type="EVEN" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
    '<hp:pageBorderFill type="ODD" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
    '</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>';

  var TABLE_TOTAL_W = 47400;

  function SectionBuilder() {
    this.parts = [];
    this.pid = 0;
    this.tblSeq = 1000000;
    this.started = false;
  }
  SectionBuilder.prototype.nextPid = function () { this.pid += 1; return this.pid - 1; };

  SectionBuilder.prototype.para = function (block, pageBreak) {
    var style = STYLE[block.s] || STYLE.body;
    var charName = style.c;
    var paraKey = style.p;
    if (block.s === 'blank') {
      charName = BLANK_CHAR[block.size || 8] || 'blk8';
      paraKey = 'left';
    }
    var charId = CH_ID[charName] != null ? CH_ID[charName] : CH_ID.base;
    var paraId = PARA_ID[paraKey] != null ? PARA_ID[paraKey] : PARA_ID.left;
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
      }
      var pb = (pageBreak && li === 0) ? '1' : '0';
      this.parts.push('<hp:p id="' + pid + '" paraPrIDRef="' + paraId + '" styleIDRef="0" pageBreak="' + pb + '" columnBreak="0" merged="0">' + body + '</hp:p>');
    }
  };

  function cellCharName(cell) {
    if (cell.sz === 'xs') return 'xs';
    if (cell.sz === 'sm') return 'sm';
    if (cell.sz === 'smB') return 'smB';
    if (cell.sz === 'base') return 'base';
    if (cell.sz === 'bodyB') return 'bodyB';
    return cell.hd ? 'th' : 'sm';
  }
  function cellPt(cell) {
    if (cell.hd) return 8.5;
    if (cell.sz === 'xs') return 8.5;
    if (cell.sz === 'sm') return 9;
    if (cell.sz === 'smB') return 9;
    if (cell.sz === 'base') return 10;
    if (cell.sz === 'bodyB') return 11;
    return 9;
  }
  function cellParaId(cell) {
    if (cell.a === 'l') return PARA_ID.tl;
    if (cell.a === 'r') return PARA_ID.tr;
    return PARA_ID.tc;
  }

  SectionBuilder.prototype.table = function (tbl, pageBreak) {
    var cols = tbl.cols && tbl.cols.length ? tbl.cols : [1];
    var nCols = cols.length;
    var rows = tbl.rows || [];
    var sum = 0;
    cols.forEach(function (c) { sum += Math.max(0, Number(c) || 0); });
    if (sum <= 0) sum = nCols;
    var colW = cols.map(function (c) { return Math.floor(Math.max(0, Number(c) || 0) / sum * TABLE_TOTAL_W); });
    var diff = TABLE_TOTAL_W - colW.reduce(function (a, b) { return a + b; }, 0);
    colW[colW.length - 1] += diff;
    var marginLR = tbl.mx != null ? tbl.mx : 360;

    // 셀 배치 (colSpan/rowSpan)
    var occupied = [];
    for (var ri = 0; ri < rows.length; ri++) { occupied[ri] = []; for (var cc = 0; cc < nCols; cc++) occupied[ri][cc] = false; }
    var placed = [];
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells || [];
      var c = 0;
      for (var k = 0; k < cells.length; k++) {
        while (c < nCols && occupied[r][c]) c++;
        if (c >= nCols) break;
        var cell = cells[k] || {};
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
    function linesOf(x) { return Math.max(1, String(x == null ? '' : x).split('\n').length); }
    var rowH = rows.map(function (row, i) {
      var mxLines = 1;
      placed.forEach(function (p) {
        if (p.row === i && p.rs === 1) mxLines = Math.max(mxLines, linesOf(p.cell.x));
      });
      var maxPt = 9;
      placed.forEach(function (p) {
        if (p.row === i && p.rs === 1) maxPt = Math.max(maxPt, cellPt(p.cell));
      });
      var computed = Math.max(tbl.h || 1000, Math.round(mxLines * (maxPt * 132 + 300)));
      if (row.h) return Math.max(row.h, computed);
      return computed;
    });
    placed.forEach(function (p) {
      if (p.rs > 1) {
        var need = Math.round(linesOf(p.cell.x) * (cellPt(p.cell) * 132 + 300));
        var have = 0;
        for (var dr2 = 0; dr2 < p.rs && p.row + dr2 < rowH.length; dr2++) have += rowH[p.row + dr2];
        if (have < need) rowH[p.row + p.rs - 1] += (need - have);
      }
    });
    var totalH = rowH.reduce(function (a, b) { return a + b; }, 0);

    this.tblSeq += 1;
    var tblId = this.tblSeq;
    var out = [];
    out.push('<hp:tbl id="' + tblId + '" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="' + rows.length + '" colCnt="' + nCols + '" cellSpacing="0" borderFillIDRef="3" noAdjust="0">');
    out.push('<hp:sz width="' + TABLE_TOTAL_W + '" widthRelTo="ABSOLUTE" height="' + totalH + '" heightRelTo="ABSOLUTE" protect="0"/>');
    out.push('<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>');
    out.push('<hp:outMargin left="283" right="283" top="283" bottom="283"/><hp:inMargin left="0" right="0" top="0" bottom="0"/>');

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
        var bf = 3;
        if (cell.bf === 'head' || cell.hd) bf = 4;
        if (tbl.bf === 'line') bf = 5;
        else if (tbl.bf === 'fill' && !cell.hd) bf = 4;
        var charName = cellCharName(cell);
        var paraId = cellParaId(cell);
        var lineTexts = String(cell.x == null ? '' : cell.x).replace(/\r\n?/g, '\n').split('\n');
        var sub = '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">';
        lineTexts.forEach(function (lt) {
          var pid = this.nextPid();
          var run = lt !== '' ? '<hp:run charPrIDRef="' + CH_ID[charName] + '"><hp:t>' + esc(lt) + '</hp:t></hp:run>' : '';
          sub += '<hp:p id="' + pid + '" paraPrIDRef="' + paraId + '" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">' + run + '</hp:p>';
        }, this);
        sub += '</hp:subList>';
        out.push('<hp:tc name="" header="' + (cell.hd ? '1' : '0') + '" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="' + bf + '">' +
          sub +
          '<hp:cellAddr colAddr="' + p.col + '" rowAddr="' + p.row + '"/>' +
          '<hp:cellSpan colSpan="' + p.cs + '" rowSpan="' + p.rs + '"/>' +
          '<hp:cellSz width="' + w + '" height="' + h + '"/>' +
          '<hp:cellMargin left="' + marginLR + '" right="' + marginLR + '" top="141" bottom="141"/></hp:tc>');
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
    this.parts.push('<hp:p id="' + pid + '" paraPrIDRef="' + PARA_ID.left + '" styleIDRef="0" pageBreak="' + pb + '" columnBreak="0" merged="0">' + body + '</hp:p>');
  };

  SectionBuilder.prototype.xml = function () {
    if (!this.started) {
      // 최소 1문단 보장
      this.para({ t: 'p', s: 'blank', size: 8 }, false);
    }
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<hs:sec ' + NS + '>' + this.parts.join('') + '</hs:sec>';
  };

  function buildSectionXml(doc) {
    var sb = new SectionBuilder();
    doc.pages.forEach(function (pg, pi) {
      pg.blocks.forEach(function (bl, bi) {
        var pb = pi > 0 && bi === 0;
        if (bl.t === 'table') sb.table(bl, pb);
        else sb.para(bl, pb);
      });
    });
    return sb.xml();
  }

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
    var sectionXml = buildSectionXml(doc);
    var previewText = '';
    try { previewText = (doc.model && doc.model.project && doc.model.project.projectName) || ''; } catch (e) { previewText = ''; }
    var files = [
      { name: 'mimetype', data: 'application/hwp+zip' },
      { name: 'version.xml', data: VERSION_XML },
      { name: 'META-INF/container.xml', data: CONTAINER_XML },
      { name: 'META-INF/manifest.xml', data: MANIFEST_XML },
      { name: 'Contents/content.hpf', data: contentHpfXml(title) },
      { name: 'Contents/header.xml', data: headerXml() },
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
      PARA_ID: PARA_ID
    }
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
