/*!
 * River Studio · 3D 하천·홍수위 시뮬레이션 뷰어 계산 엔진 v1.0.0
 * 순수 JavaScript (브라우저 / QuickJS 공용) · 외부 의존성 없음
 *
 * 적용 방법
 *  - 다측점 횡단 입력 파싱
 *      블록 형식 : "# STA 0+000 | WL=6.40" 헤더 + "X EL" 좌표 줄
 *      CSV 형식  : STA, X, EL, WL (탭·쉼표·공백 자동 구분, 헤더 행 선택)
 *  - 측선 간 리샘플링 보간으로 3D 하도 메쉬(하상·고수부지·제방) 생성
 *  - 선형 변환 : 직선 하도 / 자연 사행 곡선(sinuous arc-length) / 중심선 E,N
 *  - KDS 51 50 05:2018 하천제방 4.1.2·4.1.3 표 4.1-1 (계획홍수량에 따른 여유고) 기준
 *      좌·우안 제방 마루고 vs (시뮬레이션 수위 + 여유고) → 적합 / 여유고 부족 / 월류
 *  - AutoCAD R12 ASCII DXF(3DFACE) · Wavefront OBJ 내보내기
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.River3DEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const EPS = 1e-9;

  const FREEBOARD_TABLE = [
    { min: 0, max: 200, value: 0.6, band: '200 미만' },
    { min: 200, max: 500, value: 0.8, band: '200 이상 ~ 500 미만' },
    { min: 500, max: 2000, value: 1.0, band: '500 이상 ~ 2,000 미만' },
    { min: 2000, max: 5000, value: 1.2, band: '2,000 이상 ~ 5,000 미만' },
    { min: 5000, max: 10000, value: 1.5, band: '5,000 이상 ~ 10,000 미만' },
    { min: 10000, max: Infinity, value: 2.0, band: '10,000 이상' }
  ];

  const STATUS = { OK: 'ok', WARN: 'warn', OVER: 'over' };
  const STATUS_LABEL = { ok: '적합', warn: '여유고 부족', over: '월류' };
  const STATUS_LABEL_EN = { ok: 'OK', warn: 'SHORT', over: 'OVER' };
  // 3D 리본·마커 색 (RGB 0..1)
  const STATUS_COLOR = {
    ok: [0.16, 0.74, 0.46],
    warn: [0.95, 0.63, 0.10],
    over: [0.92, 0.25, 0.20]
  };
  // ACI 색상 번호 (DXF 3DFACE 그룹코드 62)
  const STATUS_ACI = { ok: 3, warn: 30, over: 1 };

  // 표고 컬러맵 (0 = 최저 하상, 1 = 최고 마루)
  // 하상 자갈·모래톤 → 수변 호안 → 고수부지 잔디 → 제방 사면 → 제방 마루
  const ELEV_RAMP = [
    [0.00, [0.30, 0.29, 0.27]],
    [0.08, [0.50, 0.47, 0.38]],
    [0.20, [0.60, 0.57, 0.40]],
    [0.32, [0.48, 0.60, 0.34]],
    [0.62, [0.36, 0.52, 0.27]],
    [0.84, [0.44, 0.56, 0.29]],
    [0.93, [0.68, 0.63, 0.40]],
    [1.00, [0.78, 0.71, 0.52]]
  ];
  const EARTH_TINT = [0.58, 0.44, 0.32];
  const WATER_TINT = [0.10, 0.36, 0.62];

  /* ---------------------------------------------------------------- utils */

  function toNumber(v) {
    if (typeof v === 'number') return v;
    if (v === null || v === undefined) return NaN;
    const s = String(v).trim().replace(/,/g, '');
    if (!s) return NaN;
    return Number(s);
  }

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  function round(v, digits) {
    if (v === null || v === undefined || !isFinite(v)) return v;
    const k = Math.pow(10, digits);
    return Math.round(v * k) / k;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function isNumericToken(tok) {
    return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok);
  }

  function splitTokens(line) {
    return String(line).trim().split(/\s*[,;\t]\s*|\s+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
  }

  function formatChainage(v) {
    if (!isFinite(v)) return '';
    const sign = v < 0 ? '-' : '';
    const a = Math.abs(v);
    const km = Math.floor(a / 1000);
    const m = a - km * 1000;
    let ms = (Math.round(m * 10) / 10).toFixed(1);
    let whole = m.toFixed(0).padStart(3, '0');
    if (Math.abs(m - Math.round(m)) < 1e-9) return sign + km + '+' + whole;
    ms = m.toFixed(1);
    const parts = ms.split('.');
    return sign + km + '+' + parts[0].padStart(3, '0') + '.' + parts[1];
  }

  /* ------------------------------------------------------- KDS freeboard */

  function freeboardForQ(Q) {
    const q = toNumber(Q);
    if (!isFinite(q) || q <= 0) return null;
    for (let i = 0; i < FREEBOARD_TABLE.length; i++) {
      const row = FREEBOARD_TABLE[i];
      if (q >= row.min && q < row.max) {
        return { value: row.value, band: row.band, index: i, min: row.min, max: row.max };
      }
    }
    return null;
  }

  /**
   * 여유고 결정: 계획홍수량 Q가 있으면 KDS 51 50 05 표 4.1-1 자동 적용, 없으면 직접 입력값.
   */
  function resolveFreeboard(opt) {
    const o = opt || {};
    let q = null;
    if (o.q !== undefined && o.q !== null && String(o.q).trim() !== '') {
      const qn = toNumber(o.q);
      if (isFinite(qn) && qn > 0) q = qn;
    }
    if (q !== null) {
      const fb = freeboardForQ(q);
      if (!fb) return { ok: false, source: 'none', value: null, error: '계획홍수량 Q를 해석할 수 없습니다.' };
      return {
        ok: true, source: 'kds', value: fb.value, band: fb.band, q: q,
        label: 'KDS 51 50 05 표 4.1-1 · Q=' + q + ' m³/s (' + fb.band + ') → 여유고 ' + fb.value.toFixed(1) + ' m 이상'
      };
    }
    if (o.freeboard !== undefined && o.freeboard !== null && String(o.freeboard).trim() !== '') {
      const fv = toNumber(o.freeboard);
      if (isFinite(fv) && fv >= 0) {
        return { ok: true, source: 'manual', value: fv, q: null, band: null, label: '직접 입력 여유고 ' + fv + ' m' };
      }
      return { ok: false, source: 'none', value: null, error: '여유고는 0 이상의 숫자여야 합니다.' };
    }
    return { ok: false, source: 'none', value: null, error: '여유고(m) 또는 계획홍수량 Q(m³/s)를 입력하세요.' };
  }

  /* --------------------------------------------------------- STA parsing */

  function parseSta(label) {
    const raw = String(label === undefined || label === null ? '' : label).trim();
    if (!raw) return { ok: false, label: raw };
    let m = raw.match(/^[Kk]?\s*(\d+)\s*\+\s*(\d+(?:\.\d+)?)$/);
    if (m) return { ok: true, value: Number(m[1]) * 1000 + Number(m[2]), label: raw };
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) return { ok: true, value: Number(raw), label: raw };
    return { ok: false, label: raw };
  }

  /**
   * 측점 헤더 한 줄 파싱: "STA 0+000 | WL=6.40", "0+000, WL=6.40", "STA 0+100 WL 6.45"
   * 측점 헤더가 아니면 null.
   */
  function parseStationHeader(body) {
    let s = String(body === undefined || body === null ? '' : body).trim();
    if (!s) return null;
    const looksLikeHeader = /^[Ss][Tt][Aa]/.test(s) || /\|/.test(s) || /(?:WL|수위)\s*[=:]?/i.test(s) ||
      /^[Kk]?\d+\s*\+\s*\d+/.test(s);
    if (!looksLikeHeader) return null;
    let wl = null;
    const wlRe = /(?:WL|수위)\s*[=:]?\s*(-?\d+(?:\.\d+)?)/i;
    const wm = s.match(wlRe);
    if (wm) { wl = Number(wm[1]); s = s.replace(wlRe, ' '); }
    s = s.replace(/^\s*[Ss][Tt][Aa]\s*/, ' ');
    const tokens = s.split(/[\s|,;:()]+/).filter(function (t) { return t.length > 0; });
    for (let i = 0; i < tokens.length; i++) {
      const ps = parseSta(tokens[i]);
      if (ps.ok) return { label: ps.label, chainage: ps.value, wl: wl };
    }
    return null;
  }

  function detectHeaderColumns(tokens) {
    const keys = {
      sta: ['sta', 'station', '측점', '측점번호', 'no', '번호', 'chainage'],
      x: ['x', '거리', '횡거리', 'offset', 'dist', '횡방향'],
      el: ['el', 'elev', 'elevation', '표고', 'z'],
      wl: ['wl', '수위', 'water', 'waterlevel', 'stage']
    };
    const lower = tokens.map(function (t) {
      return String(t).toLowerCase().replace(/\(.*?\)|\[.*?\]|[{}]/g, '').replace(/[_\s]/g, '');
    });
    const map = {};
    for (const key in keys) {
      for (let i = 0; i < lower.length; i++) {
        if (keys[key].indexOf(lower[i]) >= 0) { map[key] = i; break; }
      }
    }
    if (map.sta !== undefined && map.x !== undefined && map.el !== undefined) {
      if (map.wl === undefined) map.wl = null;
      return map;
    }
    return null;
  }

  /* ------------------------------------------------------- crest detection */

  function findCrests(points) {
    let thalIdx = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].el < points[thalIdx].el) thalIdx = i;
    }
    function crestIn(lo, hi) {
      let maxEl = -Infinity;
      for (let i = lo; i <= hi; i++) if (points[i].el > maxEl) maxEl = points[i].el;
      let sx = 0, n = 0;
      for (let i = lo; i <= hi; i++) {
        if (points[i].el >= maxEl - EPS) { sx += points[i].x; n++; }
      }
      return { x: n ? sx / n : points[lo].x, el: maxEl };
    }
    const left = crestIn(0, thalIdx);
    const right = crestIn(thalIdx, points.length - 1);
    return {
      thalwegX: points[thalIdx].x, thalwegEl: points[thalIdx].el,
      left: left, right: right
    };
  }

  function classifyLevee(crestEl, simWL, freeboard) {
    const fb = isFinite(Number(freeboard)) ? Number(freeboard) : 0;
    const margin = crestEl - (simWL + fb);
    const freeboardActual = crestEl - simWL;
    let status;
    if (simWL > crestEl + EPS) status = STATUS.OVER;
    else if (margin < -EPS) status = STATUS.WARN;
    else status = STATUS.OK;
    return {
      status: status,
      margin: round(margin, 3),
      freeboardActual: round(freeboardActual, 3),
      deficit: round(Math.max(0, -margin), 3),
      overDepth: round(Math.max(0, simWL - crestEl), 3)
    };
  }

  function analyseStations(stations, freeboard, offset) {
    const fb = isFinite(Number(freeboard)) ? Number(freeboard) : 0;
    const off = isFinite(Number(offset)) ? Number(offset) : 0;
    const list = [];
    const summary = {
      ok: 0, warn: 0, over: 0, total: 0,
      stationsOver: 0, stationsWarn: 0,
      maxOverDepth: 0, minMargin: Infinity
    };
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const simWL = st.wl + off;
      const L = classifyLevee(st.left.el, simWL, fb);
      const R = classifyLevee(st.right.el, simWL, fb);
      list.push({
        index: i, label: st.label, chainage: st.chainage,
        wl: round(st.wl, 3), simWL: round(simWL, 3),
        left: {
          crestX: round(st.left.x, 2), crestEl: round(st.left.el, 3),
          status: L.status, margin: L.margin, freeboardActual: L.freeboardActual,
          deficit: L.deficit, overDepth: L.overDepth
        },
        right: {
          crestX: round(st.right.x, 2), crestEl: round(st.right.el, 3),
          status: R.status, margin: R.margin, freeboardActual: R.freeboardActual,
          deficit: R.deficit, overDepth: R.overDepth
        }
      });
      let anyOver = false, anyWarn = false;
      const pair = [L, R];
      for (let k = 0; k < 2; k++) {
        const s = pair[k].status;
        summary[s]++;
        summary.total++;
        if (s === STATUS.OVER) {
          anyOver = true;
          if (pair[k].overDepth > summary.maxOverDepth) summary.maxOverDepth = pair[k].overDepth;
        } else if (s === STATUS.WARN) {
          anyWarn = true;
        }
        if (pair[k].margin < summary.minMargin) summary.minMargin = pair[k].margin;
      }
      if (anyOver) summary.stationsOver++;
      if (anyWarn) summary.stationsWarn++;
    }
    if (!isFinite(summary.minMargin)) summary.minMargin = null;
    else summary.minMargin = round(summary.minMargin, 3);
    summary.maxOverDepth = round(summary.maxOverDepth, 3);
    return { freeboard: fb, offset: off, stations: list, summary: summary };
  }

  /* ----------------------------------------------------------- input parse */

  function parseInput(text) {
    const errors = [];
    const warnings = [];
    const stations = [];
    const byLabel = {};
    let current = null;
    let csvCols = null;
    let csvMode = false;

    function getStationByLabel(label, chainage) {
      if (byLabel[label]) return byLabel[label];
      const st = { label: label, chainage: chainage, wl: null, points: [] };
      byLabel[label] = st;
      stations.push(st);
      return st;
    }

    const src = String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n');
    const lines = src.split('\n');

    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li].trim();
      if (!raw) continue;
      const lineNo = li + 1;

      if (raw.charAt(0) === '#' || raw.slice(0, 2) === '//') {
        const body = raw.replace(/^\/\//, '').replace(/^#+/, '').trim();
        if (!body) continue;
        const hd = parseStationHeader(body);
        if (hd) {
          current = { label: hd.label, chainage: hd.chainage, wl: hd.wl, points: [] };
          stations.push(current);
          byLabel[hd.label] = current;
          if (hd.wl === null) warnings.push(lineNo + '행: 측점 ' + hd.label + ' 헤더에 WL(수위)이 없습니다.');
        }
        continue;
      }

      const tokens = splitTokens(raw);
      if (!tokens.length) continue;
      const allNum = tokens.every(isNumericToken);

      if (!allNum) {
        // '#' 없는 측점 헤더 ("STA 0+100 | WL=6.45")
        if (/^(?:STA|수위)/i.test(raw)) {
          const hd = parseStationHeader(raw);
          if (hd) {
            current = { label: hd.label, chainage: hd.chainage, wl: hd.wl, points: [] };
            stations.push(current);
            byLabel[hd.label] = current;
            csvMode = false;
            continue;
          }
        }
        const map = detectHeaderColumns(tokens);
        if (map) { csvCols = map; csvMode = true; continue; }
      }

      // 블록 모드 좌표 줄: "X EL" 두 숫자 값
      if (allNum && tokens.length === 2 && current && !csvMode) {
        const xv = Number(tokens[0]);
        const elv = Number(tokens[1]);
        current.points.push({ x: xv, el: elv });
        continue;
      }

      // CSV 줄: STA, X, EL[, WL]  (STA는 "0+000" 같은 문자열일 수 있음)
      if (tokens.length >= 3) {
        const cols = csvCols || { sta: 0, x: 1, el: 2, wl: 3 };
        const staTok = tokens[cols.sta];
        const ps = parseSta(staTok);
        if (!ps.ok) {
          errors.push(lineNo + '행: 측점 거리(STA) "' + staTok + '"를 해석할 수 없습니다 (예: 0+000).');
          continue;
        }
        const xv = toNumber(tokens[cols.x]);
        const elv = toNumber(tokens[cols.el]);
        if (!isFinite(xv) || !isFinite(elv)) {
          errors.push(lineNo + '행: X·EL 값이 숫자가 아닙니다.');
          continue;
        }
        const st = getStationByLabel(ps.label, ps.value);
        if (cols.wl !== null && cols.wl !== undefined && cols.wl >= 0 && cols.wl < tokens.length && isNumericToken(tokens[cols.wl])) {
          st.wl = Number(tokens[cols.wl]);
        }
        st.points.push({ x: xv, el: elv });
        csvMode = true;
        continue;
      }

      if (!allNum) {
        errors.push(lineNo + '행: 해석할 수 없는 줄입니다 — "' + (raw.length > 42 ? raw.slice(0, 42) + '…' : raw) + '"');
        continue;
      }
      errors.push(lineNo + '행: 좌표 줄은 측점 헤더 아래 "X EL" 두 값이거나 CSV "STA, X, EL, WL"이어야 합니다 — "' +
        (raw.length > 42 ? raw.slice(0, 42) + '…' : raw) + '"');
    }

    if (!stations.length) {
      errors.push('측점 데이터가 없습니다. "# STA 0+000 | WL=6.40" 헤더와 X EL 좌표, 또는 CSV(STA, X, EL, WL)를 사용하세요.');
      return { ok: false, stations: [], errors: errors, warnings: warnings, meta: null };
    }

    const valid = [];
    let xMin = Infinity, xMax = -Infinity, elMin = Infinity, elMax = -Infinity;
    let wlMin = Infinity, wlMax = -Infinity, ptMin = Infinity, ptMax = 0;

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      if (!st.points.length) {
        errors.push('측점 ' + st.label + ': 횡단 좌표가 없습니다.');
        continue;
      }
      st.points.sort(function (a, b) { return a.x - b.x || a.el - b.el; });
      const pts = [];
      let dupe = false;
      for (let k = 0; k < st.points.length; k++) {
        const p = st.points[k];
        if (pts.length && Math.abs(p.x - pts[pts.length - 1].x) < 1e-9) { dupe = true; continue; }
        pts.push(p);
      }
      if (dupe) warnings.push('측점 ' + st.label + ': 같은 X의 중복 점은 하나만 사용합니다.');
      st.points = pts;
      if (pts.length < 3) {
        errors.push('측점 ' + st.label + ': 좌표 점이 ' + pts.length + '개입니다. 최소 3개 필요합니다.');
        continue;
      }
      if (st.wl === null || !isFinite(st.wl)) {
        errors.push('측점 ' + st.label + ': 기준 수위(WL)가 없습니다. 헤더에 "| WL=6.40"을 추가하거나 CSV WL 열을 채우세요.');
        continue;
      }
      const cr = findCrests(pts);
      st.thalwegX = cr.thalwegX;
      st.thalwegEl = cr.thalwegEl;
      st.left = cr.left;
      st.right = cr.right;
      st.xMin = pts[0].x;
      st.xMax = pts[pts.length - 1].x;
      let sElMin = Infinity, sElMax = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        if (pts[k].el < sElMin) sElMin = pts[k].el;
        if (pts[k].el > sElMax) sElMax = pts[k].el;
      }
      st.elMin = sElMin;
      st.elMax = sElMax;
      if (st.wl < st.elMin - EPS) {
        warnings.push('측점 ' + st.label + ': 기준 수위 ' + st.wl + ' m가 횡단 최저표고 ' + round(st.elMin, 2) + ' m보다 낮습니다.');
      }
      if (st.xMin < xMin) xMin = st.xMin;
      if (st.xMax > xMax) xMax = st.xMax;
      if (sElMin < elMin) elMin = sElMin;
      if (sElMax > elMax) elMax = sElMax;
      if (st.wl < wlMin) wlMin = st.wl;
      if (st.wl > wlMax) wlMax = st.wl;
      if (pts.length < ptMin) ptMin = pts.length;
      if (pts.length > ptMax) ptMax = pts.length;
      valid.push(st);
    }

    valid.sort(function (a, b) { return a.chainage - b.chainage; });
    for (let i = 1; i < valid.length; i++) {
      if (Math.abs(valid[i].chainage - valid[i - 1].chainage) < 1e-9) {
        errors.push('측점 거리(' + valid[i].label + ')가 중복되었습니다.');
      }
    }
    if (valid.length < 2) {
      errors.push('3D 하도를 만들려면 측점이 최소 2개 필요합니다.');
    } else if (valid[valid.length - 1].chainage - valid[0].chainage <= 0) {
      errors.push('측점 거리 범위가 0입니다.');
    }

    let meta = null;
    if (valid.length) {
      meta = {
        count: valid.length,
        sMin: valid[0].chainage,
        sMax: valid[valid.length - 1].chainage,
        length: valid[valid.length - 1].chainage - valid[0].chainage,
        xMin: xMin, xMax: xMax,
        elMin: elMin, elMax: elMax,
        wlMin: wlMin, wlMax: wlMax,
        pointsMin: ptMin, pointsMax: ptMax
      };
    }
    return { ok: errors.length === 0, stations: valid, errors: errors, warnings: warnings, meta: meta };
  }

  /* ------------------------------------------------------------- alignment */

  function parseCenterlineEN(text) {
    const errors = [];
    const pts = [];
    let anyS = false, anyNoS = false;
    const lines = String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw || raw.charAt(0) === '#') continue;
      let tokens = splitTokens(raw);
      if (tokens.length && /^STA$/i.test(tokens[0])) tokens = tokens.slice(1);
      if (tokens.length && /^STA/i.test(tokens[0])) tokens[0] = tokens[0].replace(/^STA/i, '');
      if (tokens.length < 2) {
        errors.push((i + 1) + '행: 중심선 좌표는 "E N" 또는 "STA E N"이어야 합니다.');
        continue;
      }
      if (tokens.length >= 3) {
        const ps = parseSta(tokens[0]);
        const e = toNumber(tokens[1]);
        const n = toNumber(tokens[2]);
        if (ps.ok && isFinite(e) && isFinite(n)) {
          pts.push({ s: ps.value, e: e, n: n });
          anyS = true;
          continue;
        }
      }
      const e2 = toNumber(tokens[0]);
      const n2 = toNumber(tokens[1]);
      if (!isFinite(e2) || !isFinite(n2)) {
        errors.push((i + 1) + '행: 중심선 좌표를 해석할 수 없습니다 — "' + raw + '"');
        continue;
      }
      pts.push({ e: e2, n: n2 });
      anyNoS = true;
    }
    if (anyS && anyNoS) errors.push('중심선 E,N 입력에 STA 열이 있는 줄과 없는 줄이 섞여 있습니다.');
    if (pts.length < 2) errors.push('중심선 E,N 좌표는 최소 2점이 필요합니다.');
    if (pts.length >= 2) {
      let total = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].e - pts[i - 1].e, pts[i].n - pts[i - 1].n);
      if (total <= 1e-9) errors.push('중심선 점들이 모두 같은 위치입니다.');
    }
    return { ok: errors.length === 0, points: pts, hasChainage: anyS && !anyNoS, errors: errors };
  }

  /**
   * 선형 생성: 직선 하도 / 자연 사행 곡선 / 중심선 E,N
   * eval(s) → { cx, cz, nx, nz } : 월드 XZ 평면 중심선 좌표와 +X(우안) 방향 단위 법선.
   * 하류 방향 = -Z. 횡단면 좌표 x는 우안(+X) 쪽으로 양수로 놓인다.
   */
  function buildAlignment(stations, opts) {
    const o = opts || {};
    const sMin = stations[0].chainage;
    const sMax = stations[stations.length - 1].chainage;
    const span = sMax - sMin;
    const mode = o.mode === 'meander' || o.mode === 'en' ? o.mode : 'straight';

    if (mode === 'straight') {
      return {
        ok: true, mode: 'straight', origin: { x: 0, y: 0 }, info: { mode: 'straight' },
        eval: function (s) { return { cx: 0, cz: -s, nx: 1, nz: 0 }; }
      };
    }

    if (mode === 'meander') {
      let amp = toNumber(o.amplitude);
      if (o.amplitude === undefined || o.amplitude === null || String(o.amplitude).trim() === '' || !isFinite(amp)) amp = span * 0.07;
      amp = Math.abs(amp);
      let lam = toNumber(o.wavelength);
      if (o.wavelength === undefined || o.wavelength === null || String(o.wavelength).trim() === '' || !isFinite(lam) || lam <= 0) lam = span / 1.25;
      if (lam < span * 0.1) lam = span * 0.1;
      const maxSlope = 1.6;
      if (amp * 2 * Math.PI / lam > maxSlope) amp = maxSlope * lam / (2 * Math.PI);

      // 호장 매개변수: 측점 거리 s(중심선을 따라 잰 거리) = 곡선의 호장(arc length)이 되도록
      // 사인 곡선을 촘촘히 샘플링해 누적 호장표를 만들고, s ↦ 호장 s 인 점을 찾는다.
      const step = Math.max(span / 4096, 1e-3);
      const xs = [0], zs = [0], ls = [0], taus = [0];
      let acc = 0, px = 0, pz = 0, tau = 0;
      for (let i = 1; i < 200000; i++) {
        tau = i * step;
        const x = amp * Math.sin(2 * Math.PI * tau / lam);
        const z = -tau;
        acc += Math.hypot(x - px, z - pz);
        xs.push(x); zs.push(z); ls.push(acc); taus.push(tau);
        px = x; pz = z;
        if (acc >= span) break;
      }
      const totalLen = Math.min(acc, span);
      const N = ls.length - 1;

      function evalMeander(s) {
        const target = clamp(s - sMin, 0, totalLen);
        let lo = 0, hi = N;
        while (lo < hi - 1) {
          const mid = (lo + hi) >> 1;
          if (ls[mid] <= target) lo = mid; else hi = mid;
        }
        const d = ls[hi] - ls[lo];
        const t = d > 1e-12 ? clamp((target - ls[lo]) / d, 0, 1) : 0;
        const cx = xs[lo] + (xs[hi] - xs[lo]) * t;
        const cz = zs[lo] + (zs[hi] - zs[lo]) * t;
        const tauC = taus[lo] + (taus[hi] - taus[lo]) * t;
        const dx = amp * (2 * Math.PI / lam) * Math.cos(2 * Math.PI * tauC / lam);
        const dz = -1;
        const m = Math.hypot(dx, dz) || 1;
        const tx = dx / m, tz = dz / m;
        return { cx: cx, cz: cz, nx: -tz, nz: tx };
      }
      return {
        ok: true, mode: 'meander', origin: { x: 0, y: 0 },
        info: { mode: 'meander', amplitude: round(amp, 3), wavelength: round(lam, 3), totalArcLength: round(totalLen, 3) },
        eval: evalMeander
      };
    }

    // 중심선 E,N
    const pc = parseCenterlineEN(o.enText);
    if (!pc.ok) return { ok: false, mode: 'en', errors: pc.errors, eval: null, origin: { x: 0, y: 0 }, info: {} };
    const pts = pc.points.slice();
    if (pc.hasChainage) {
      pts.sort(function (a, b) { return a.s - b.s; });
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].s - pts[i - 1].s <= 1e-9) {
          return { ok: false, mode: 'en', errors: ['중심선 STA 거리가 중복되었습니다.'], eval: null, origin: { x: 0, y: 0 }, info: {} };
        }
      }
    }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum[i] = cum[i - 1] + Math.hypot(pts[i].e - pts[i - 1].e, pts[i].n - pts[i - 1].n);
    }
    const totalLen = cum[cum.length - 1];
    const origin = { x: pts[0].e, y: pts[0].n };
    // 절점 접선(월드 x,z)
    const nodeT = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dE = b.e - a.e, dN = b.n - a.n;
      const L = Math.hypot(dE, dN) || 1;
      nodeT.push([dE / L, -dN / L]);
    }
    const hasS = pc.hasChainage;

    function evalEN(s) {
      let seg = 0, t = 0;
      if (hasS) {
        if (s <= pts[0].s) { seg = 0; t = 0; }
        else if (s >= pts[pts.length - 1].s) { seg = pts.length - 2; t = 1; }
        else {
          for (let i = 0; i < pts.length - 1; i++) {
            if (s >= pts[i].s && s <= pts[i + 1].s) {
              seg = i;
              t = (s - pts[i].s) / (pts[i + 1].s - pts[i].s);
              break;
            }
          }
        }
      } else {
        const frac = clamp((s - sMin) / span, 0, 1);
        const target = frac * totalLen;
        if (target <= 0) { seg = 0; t = 0; }
        else if (target >= totalLen) { seg = pts.length - 2; t = 1; }
        else {
          for (let i = 0; i < pts.length - 1; i++) {
            if (target >= cum[i] && target <= cum[i + 1]) {
              seg = i;
              const d = cum[i + 1] - cum[i];
              t = d > 1e-12 ? (target - cum[i]) / d : 0;
              break;
            }
          }
        }
      }
      const a = pts[seg], b = pts[seg + 1];
      const E = a.e + (b.e - a.e) * t;
      const N = a.n + (b.n - a.n) * t;
      let tx = nodeT[seg][0] + (nodeT[seg + 1][0] - nodeT[seg][0]) * t;
      let tz = nodeT[seg][1] + (nodeT[seg + 1][1] - nodeT[seg][1]) * t;
      const m = Math.hypot(tx, tz) || 1;
      tx /= m; tz /= m;
      return { cx: E - origin.x, cz: -(N - origin.y), nx: -tz, nz: tx };
    }
    return {
      ok: true, mode: 'en', origin: origin,
      info: { mode: 'en', hasChainage: hasS, totalArcLength: round(totalLen, 3), points: pts.length },
      eval: evalEN
    };
  }

  /* ------------------------------------------------------ elevation resample */

  function interpolateProfile(points, x) {
    const n = points.length;
    if (x <= points[0].x) return points[0].el;
    if (x >= points[n - 1].x) return points[n - 1].el;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid].x <= x) lo = mid; else hi = mid;
    }
    const a = points[lo], b = points[hi];
    const dx = b.x - a.x;
    if (dx <= 1e-12) return Math.max(a.el, b.el);
    return a.el + (b.el - a.el) * (x - a.x) / dx;
  }

  /* ------------------------------------------------------------- colormaps */

  function elevationRamp(t) {
    const tt = clamp(t, 0, 1);
    for (let i = 0; i < ELEV_RAMP.length - 1; i++) {
      const a = ELEV_RAMP[i], b = ELEV_RAMP[i + 1];
      if (tt >= a[0] && tt <= b[0]) {
        const k = (tt - a[0]) / Math.max(b[0] - a[0], 1e-9);
        return [lerp(a[1][0], b[1][0], k), lerp(a[1][1], b[1][1], k), lerp(a[1][2], b[1][2], k)];
      }
    }
    const last = ELEV_RAMP[ELEV_RAMP.length - 1][1];
    return [last[0], last[1], last[2]];
  }

  function terrainColor(el, minEl, maxEl, wl, slope) {
    const span = Math.max(maxEl - minEl, 1e-9);
    let c = elevationRamp((el - minEl) / span);
    // 경사 기반: 급한 사면(호안·제방 사면)은 흙·자갈 톤으로
    if (slope !== undefined && slope !== null && isFinite(slope)) {
      const ks = clamp((slope - 0.10) / 0.42, 0, 1) * 0.72;
      if (ks > 0) {
        c = [
          c[0] + (EARTH_TINT[0] - c[0]) * ks,
          c[1] + (EARTH_TINT[1] - c[1]) * ks,
          c[2] + (EARTH_TINT[2] - c[2]) * ks
        ];
      }
    }
    // 수심 기반: 수위 아래는 깊을수록 푸르게, 수면 직하는 은은한 습윤 경계
    // (wl이 null이면 제방 밖 제내지처럼 물이 들지 않는 구역 → 수심 색 미적용)
    const depth = (wl === null || wl === undefined || !isFinite(wl)) ? -1 : (wl - el);
    if (depth > 0) {
      const k = Math.min(1, depth / 1.2) * 0.52 + Math.min(1, depth / 0.12) * 0.10;
      const kk = Math.min(0.66, k);
      c = [
        c[0] + (WATER_TINT[0] - c[0]) * kk,
        c[1] + (WATER_TINT[1] - c[1]) * kk,
        c[2] + (WATER_TINT[2] - c[2]) * kk
      ];
    }
    return c;
  }

  /* ------------------------------------------------------------ model build */

  function buildModel(project, opts) {
    const o = opts || {};
    if (!project || !project.ok || !project.stations || project.stations.length < 2) {
      return {
        ok: false,
        errors: (project && project.errors && project.errors.length) ? project.errors.slice() : ['유효한 측점 데이터가 없습니다.']
      };
    }
    let fb = toNumber(o.freeboard);
    if (o.freeboard === undefined || o.freeboard === null || String(o.freeboard).trim() === '' || !isFinite(fb)) {
      const rf = resolveFreeboard(o);
      if (!rf.ok) return { ok: false, errors: [rf.error || '여유고를 결정할 수 없습니다.'] };
      fb = rf.value;
    }
    if (!isFinite(fb) || fb < 0) fb = 0;

    const stations = project.stations;
    const meta = project.meta;
    const alignment = buildAlignment(stations, o);
    if (!alignment.ok) return { ok: false, errors: alignment.errors || ['선형을 생성할 수 없습니다.'] };

    let veIn = toNumber(o.ve);
    if (!isFinite(veIn) || veIn <= 0) veIn = 1;
    const ve = clamp(veIn, 0.05, 50);
    let offset = toNumber(o.offset);
    if (!isFinite(offset)) offset = 0;
    const nCols = Math.max(21, Math.min(401, Math.round(toNumber(o.colCount) || 121)));
    const stepTarget = Math.max(1, toNumber(o.stepTarget) || 12.5);
    const maxSubdiv = 12;

    const xs = new Float64Array(nCols);
    for (let c = 0; c < nCols; c++) xs[c] = meta.xMin + (meta.xMax - meta.xMin) * c / (nCols - 1);

    const stationEls = [];
    for (let i = 0; i < stations.length; i++) {
      const g = new Float64Array(nCols);
      const pts = stations[i].points;
      for (let c = 0; c < nCols; c++) g[c] = interpolateProfile(pts, xs[c]);
      stationEls.push(g);
    }

    const rows = [];
    const stationRowIndex = [];
    function addRow(s, i0, i1, t) {
      const a = stationEls[i0], b = stationEls[i1];
      const els = new Float64Array(nCols);
      for (let c = 0; c < nCols; c++) els[c] = a[c] + (b[c] - a[c]) * t;
      const wl = stations[i0].wl + (stations[i1].wl - stations[i0].wl) * t;
      const p = alignment.eval(s);
      rows.push({
        s: s, wl: wl,
        cx: p.cx, cz: p.cz, nx: p.nx, nz: p.nz,
        els: els,
        crestLeft: {
          x: lerp(stations[i0].left.x, stations[i1].left.x, t),
          el: lerp(stations[i0].left.el, stations[i1].left.el, t)
        },
        crestRight: {
          x: lerp(stations[i0].right.x, stations[i1].right.x, t),
          el: lerp(stations[i0].right.el, stations[i1].right.el, t)
        }
      });
    }
    for (let i = 0; i < stations.length - 1; i++) {
      const s0 = stations[i].chainage, s1 = stations[i + 1].chainage;
      const ds = s1 - s0;
      const k = clamp(Math.ceil(ds / stepTarget), 1, maxSubdiv);
      stationRowIndex.push(rows.length);
      for (let m = 0; m < k; m++) addRow(s0 + ds * (m / k), i, i + 1, m / k);
    }
    stationRowIndex.push(rows.length);
    addRow(stations[stations.length - 1].chainage, stations.length - 2, stations.length - 1, 1);

    const nRows = rows.length;
    const vCount = nRows * nCols;

    const tPos = new Float32Array(vCount * 3);
    let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity, pMinZ = Infinity, pMaxZ = -Infinity;
    for (let r = 0; r < nRows; r++) {
      const row = rows[r];
      for (let c = 0; c < nCols; c++) {
        const x = xs[c];
        const X = row.cx + x * row.nx;
        const Y = row.els[c] * ve;
        const Z = row.cz + x * row.nz;
        const p = 3 * (r * nCols + c);
        tPos[p] = X; tPos[p + 1] = Y; tPos[p + 2] = Z;
        if (X < pMinX) pMinX = X;
        if (X > pMaxX) pMaxX = X;
        if (Y < pMinY) pMinY = Y;
        if (Y > pMaxY) pMaxY = Y;
        if (Z < pMinZ) pMinZ = Z;
        if (Z > pMaxZ) pMaxZ = Z;
      }
    }

    const idxCount = (nRows - 1) * (nCols - 1) * 6;
    const indices = new Uint32Array(idxCount);
    let ii = 0;
    for (let r = 0; r < nRows - 1; r++) {
      for (let c = 0; c < nCols - 1; c++) {
        const a = r * nCols + c;
        const b = a + 1;
        const d = a + nCols;
        const e = d + 1;
        indices[ii++] = a; indices[ii++] = b; indices[ii++] = d;
        indices[ii++] = b; indices[ii++] = e; indices[ii++] = d;
      }
    }

    const wPos = new Float32Array(vCount * 3);
    for (let r = 0; r < nRows; r++) {
      const row = rows[r];
      const y = (row.wl + offset) * ve;
      for (let c = 0; c < nCols; c++) {
        const x = xs[c];
        const p = 3 * (r * nCols + c);
        wPos[p] = row.cx + x * row.nx;
        wPos[p + 1] = y;
        wPos[p + 2] = row.cz + x * row.nz;
      }
    }

    const terrain = { positions: tPos, indices: indices, colors: new Float32Array(vCount * 3) };
    // zone: 수면 허용 구역(제방 마루 사이 또는 월류한 제내지) · wet: 현재 수위 아래
    const water = { positions: wPos, indices: indices, zone: new Uint8Array(vCount), wet: new Uint8Array(vCount) };

    // 제방 마루 리본 (단면 방향 폭 2*halfW, 표고 방향 lift)
    const lift = 0.15 * ve + 0.15;
    const halfW = Math.max(0.7, (meta.xMax - meta.xMin) * 0.007);
    function buildRibbon(side) {
      const nSeg = nRows - 1;
      const positions = new Float32Array(nSeg * 6 * 3);
      const colors = new Float32Array(nSeg * 6 * 3);
      const segs = [];
      const corners = [];
      for (let r = 0; r < nRows; r++) {
        const row = rows[r];
        const cr = side === 'left' ? row.crestLeft : row.crestRight;
        corners.push({
          ax: row.cx + (cr.x - halfW) * row.nx, az: row.cz + (cr.x - halfW) * row.nz,
          bx: row.cx + (cr.x + halfW) * row.nx, bz: row.cz + (cr.x + halfW) * row.nz,
          y: cr.el * ve + lift, el: cr.el
        });
      }
      for (let sg = 0; sg < nSeg; sg++) {
        const c0 = corners[sg], c1 = corners[sg + 1];
        const verts = [
          [c0.ax, c0.y, c0.az], [c0.bx, c0.y, c0.bz], [c1.bx, c1.y, c1.bz],
          [c0.ax, c0.y, c0.az], [c1.bx, c1.y, c1.bz], [c1.ax, c1.y, c1.az]
        ];
        for (let v = 0; v < 6; v++) {
          const p = 3 * (sg * 6 + v);
          positions[p] = verts[v][0]; positions[p + 1] = verts[v][1]; positions[p + 2] = verts[v][2];
        }
        segs.push({ crestEl: 0.5 * (c0.el + c1.el), wl: 0.5 * (rows[sg].wl + rows[sg + 1].wl) });
      }
      return { positions: positions, colors: colors, segs: segs, vertexCount: nSeg * 6 };
    }
    const levee = { left: buildRibbon('left'), right: buildRibbon('right') };

    const markers = [];
    for (let i = 0; i < stations.length; i++) {
      const r = rows[stationRowIndex[i]];
      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? 'left' : 'right';
        const cr = side === 'left' ? r.crestLeft : r.crestRight;
        markers.push({
          stationIndex: i, side: side,
          x: r.cx + cr.x * r.nx, y: cr.el * ve + lift, z: r.cz + cr.x * r.nz
        });
      }
    }

    const center = { x: (pMinX + pMaxX) / 2, y: (pMinY + pMaxY) / 2, z: (pMinZ + pMaxZ) / 2 };
    const dx = pMaxX - pMinX, dy = pMaxY - pMinY, dz = pMaxZ - pMinZ;
    const radius = Math.max(1, 0.5 * Math.sqrt(dx * dx + dy * dy + dz * dz));

    const model = {
      ok: true, errors: [],
      mode: alignment.mode,
      origin: alignment.origin,
      alignmentInfo: alignment.info,
      ve: ve, offset: offset, freeboard: fb,
      xs: xs, nCols: nCols, nRows: nRows, xSpan: meta.xMax - meta.xMin,
      rows: rows, stations: stations, stationRowIndex: stationRowIndex,
      minEl: meta.elMin, maxEl: meta.elMax, wlMin: meta.wlMin, wlMax: meta.wlMax,
      terrain: terrain, water: water, levee: levee, markers: markers,
      bounds: {
        minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY, minZ: pMinZ, maxZ: pMaxZ,
        center: center, radius: radius, size: { x: dx, y: dy, z: dz }
      },
      judgements: [], summary: null
    };

    applyOffset(model, offset, fb);
    return model;
  }

  /**
   * 수위 오프셋(또는 기준 여유고) 변경 시 수면·지형 색·리본 색·판정을 즉시 갱신한다.
   */
  function applyOffset(model, offset, freeboard) {
    if (!model || !model.ok) return model;
    const off = isFinite(Number(offset)) ? Number(offset) : 0;
    model.offset = off;
    if (freeboard !== undefined && freeboard !== null && isFinite(Number(freeboard))) {
      model.freeboard = Number(freeboard);
    }
    const rows = model.rows, nRows = model.nRows, nCols = model.nCols, ve = model.ve, xs = model.xs;
    const wPos = model.water.positions;
    const wZone = model.water.zone, wWet = model.water.wet;
    for (let r = 0; r < nRows; r++) {
      const row = rows[r];
      const simWL = row.wl + off;
      const yWet = simWL * ve;
      const overL = simWL > row.crestLeft.el + EPS;
      const overR = simWL > row.crestRight.el + EPS;
      const xL = row.crestLeft.x, xR = row.crestRight.x;
      const base = r * nCols;
      for (let c = 0; c < nCols; c++) {
        const x = xs[c];
        // 제방 마루 사이(하도)는 수면 허용, 제방 바깥(제내지)은 월류 시에만 허용
        const inside = (x >= xL - 1e-9 && x <= xR + 1e-9);
        let zone;
        if (inside) zone = 1;
        else if (x < xL) zone = overL ? 1 : 0;
        else zone = overR ? 1 : 0;
        const idx = base + c;
        const el = row.els[c];
        const wet = (zone === 1 && el < simWL - 1e-9) ? 1 : 0;
        wZone[idx] = zone;
        wWet[idx] = wet;
        // 마른(또는 제내지) 정점은 지형 아래로 내려 숨긴다
        wPos[3 * idx + 1] = wet ? yWet : (el * ve - 1.2);
      }
    }
    const tColors = model.terrain.colors;
    const minEl = model.minEl, maxEl = model.maxEl;
    const dx = (model.xs[nCols - 1] - model.xs[0]) / Math.max(nCols - 1, 1);
    const topIdx = nRows - 1;
    for (let r = 0; r < nRows; r++) {
      const wl = rows[r].wl + off;
      const els = rows[r].els;
      const base = r * nCols;
      const prev = rows[r > 0 ? r - 1 : r];
      const next = rows[r < topIdx ? r + 1 : r];
      const ds = Math.max(Math.abs(next.s - prev.s), 1e-6);
      for (let c = 0; c < nCols; c++) {
        const el = els[c];
        const sx = (els[c < nCols - 1 ? c + 1 : c] - els[c > 0 ? c - 1 : c]) / Math.max(dx * ((c > 0 && c < nCols - 1) ? 2 : 1), 1e-6);
        const sz = (next.els[c] - prev.els[c]) / Math.max(ds, 1e-6);
        const slope = Math.sqrt(sx * sx + sz * sz);
        // 제방 밖 제내지(zone=0)는 제방에 막혀 물이 들지 않으므로 수심 색을 칠하지 않는다
        const wlColor = wZone[base + c] ? wl : null;
        const col = terrainColor(el, minEl, maxEl, wlColor, slope);
        // 미세한 표면 명도 변화로 단조로운 평면 느낌 완화 (결정적 사인 노이즈)
        const tone = 1 + 0.028 * Math.sin(xs[c] * 0.41 + rows[r].s * 0.06) + 0.018 * Math.sin(xs[c] * 1.13 - rows[r].s * 0.17 + 1.3);
        const p = 3 * (base + c);
        tColors[p] = Math.min(1, col[0] * tone); tColors[p + 1] = Math.min(1, col[1] * tone); tColors[p + 2] = Math.min(1, col[2] * tone);
      }
    }
    const sides = ['left', 'right'];
    for (let s = 0; s < 2; s++) {
      const lv = model.levee[sides[s]];
      if (!lv) continue;
      for (let sg = 0; sg < lv.segs.length; sg++) {
        const info = classifyLevee(lv.segs[sg].crestEl, lv.segs[sg].wl + off, model.freeboard);
        const col = STATUS_COLOR[info.status];
        for (let v = 0; v < 6; v++) {
          const p = 3 * (sg * 6 + v);
          lv.colors[p] = col[0]; lv.colors[p + 1] = col[1]; lv.colors[p + 2] = col[2];
        }
      }
    }
    const j = analyseStations(model.stations, model.freeboard, off);
    model.judgements = j.stations;
    model.summary = j.summary;
    return model;
  }

  /**
   * 현재 시뮬레이션 수위와 지형의 교차선(수면 접촉 경계선)을 마칭 스퀘어로 계산한다.
   * 셀당 최대 2개 선분(4정점) → 최대 정점 수 = (nRows-1)*(nCols-1)*4.
   * out(Float32Array)을 주면 그 버퍼에 직접 기록한다.
   * 반환: { positions, count } — count는 기록한 정점 수(positions[0..count*3-1] 사용).
   */
  function buildShoreline(model, out) {
    if (!model || !model.ok) return { positions: new Float32Array(0), count: 0 };
    const rows = model.rows, xs = model.xs, nRows = model.nRows, nCols = model.nCols, ve = model.ve;
    const off = model.offset;
    const maxFloats = (nRows - 1) * (nCols - 1) * 12;
    const positions = (out && out.length >= maxFloats) ? out : new Float32Array(maxFloats);
    const pos = model.terrain.positions;
    let w = 0, count = 0;
    const wlAt = new Float64Array(nRows);
    for (let r = 0; r < nRows; r++) wlAt[r] = (rows[r].wl + off) * ve;
    const lift = 0.02;
    function pushVert(r0, r1, c0, c1, t) {
      const p0 = 3 * (r0 * nCols + c0), p1 = 3 * (r1 * nCols + c1);
      positions[w++] = pos[p0] + (pos[p1] - pos[p0]) * t;
      positions[w++] = (wlAt[r0] + (wlAt[r1] - wlAt[r0]) * t) + lift;
      positions[w++] = pos[p0 + 2] + (pos[p1 + 2] - pos[p0 + 2]) * t;
    }
    const wZone = model.water.zone;
    for (let r = 0; r < nRows - 1; r++) {
      const y0 = wlAt[r], y1 = wlAt[r + 1];
      const a0 = rows[r].els, a1 = rows[r + 1].els;
      for (let c = 0; c < nCols - 1; c++) {
        if (!wZone[r * nCols + c] || !wZone[r * nCols + c + 1] || !wZone[(r + 1) * nCols + c] || !wZone[(r + 1) * nCols + c + 1]) continue;
        const ha = a0[c] * ve - y0, hb = a0[c + 1] * ve - y0, hd = a1[c] * ve - y1, he = a1[c + 1] * ve - y1;
        const sa = ha > 0, sb = hb > 0, sd = hd > 0, se = he > 0;
        if (sa === sb && sa === sd && sa === se) continue;
        const pts = [];
        if (sa !== sb) pts.push([r, r, c, c + 1, ha / (ha - hb)]);
        if (sd !== se) pts.push([r + 1, r + 1, c, c + 1, hd / (hd - he)]);
        if (sa !== sd) pts.push([r, r + 1, c, c, ha / (ha - hd)]);
        if (sb !== se) pts.push([r, r + 1, c + 1, c + 1, hb / (hb - he)]);
        if (pts.length === 2) {
          pushVert(pts[0][0], pts[0][1], pts[0][2], pts[0][3], pts[0][4]);
          pushVert(pts[1][0], pts[1][1], pts[1][2], pts[1][3], pts[1][4]);
          count += 2;
        } else if (pts.length === 4) {
          pushVert(pts[0][0], pts[0][1], pts[0][2], pts[0][3], pts[0][4]);
          pushVert(pts[1][0], pts[1][1], pts[1][2], pts[1][3], pts[1][4]);
          pushVert(pts[2][0], pts[2][1], pts[2][2], pts[2][3], pts[2][4]);
          pushVert(pts[3][0], pts[3][1], pts[3][2], pts[3][3], pts[3][4]);
          count += 4;
        }
      }
    }
    return { positions: positions, count: count };
  }

  /* ---------------------------------------------------------------- exports */

  function dxfNum(v) {
    if (!isFinite(v)) return '0.0';
    let s = (Math.round(v * 10000) / 10000).toFixed(4);
    s = s.replace(/0+$/, '');
    if (s.charAt(s.length - 1) === '.') s += '0';
    return s;
  }

  function dxfAscii(str) {
    return String(str).replace(/[^\x20-\x7E]/g, '?');
  }

  function objNum(v) {
    if (!isFinite(v)) return '0';
    let s = (Math.round(v * 1000) / 1000).toFixed(3);
    s = s.replace(/0+$/, '');
    if (s.charAt(s.length - 1) === '.') s += '0';
    if (s === '-0') s = '0';
    return s;
  }

  function indexStride(n, stride) {
    const list = [];
    if (stride <= 1) {
      for (let i = 0; i < n; i++) list.push(i);
      return list;
    }
    for (let i = 0; i < n; i += stride) list.push(i);
    if (list[list.length - 1] !== n - 1) list.push(n - 1);
    return list;
  }

  function fmtSigned(v) {
    if (v === null || v === undefined || !isFinite(v)) return 'N/A';
    const s = Math.abs(v).toFixed(2);
    return (v >= 0 ? '+' : '-') + s;
  }

  /**
   * AutoCAD R12 호환 ASCII DXF (1단위 = 1 m)
   *  - 평면 X,Y / 표고 Z (직선·사행: X = 횡거리, Y = 측점 거리(하류 증가) / E,N 모드: X = E, Y = N)
   *  - 레이어: TERRAIN_3D, WATER_3D, LEVEE_L_3D, LEVEE_R_3D, TEXT
   *  - 표고는 모델의 ve와 무관하게 실제 EL(m)로 기록 (수직 과장 1×)
   */
  function buildDXF(model, options) {
    if (!model || !model.ok) return '';
    const o = options || {};
    const lines = [];
    function emit(code, val) { lines.push(String(code)); lines.push(String(val)); }
    function face(layer, v, color) {
      emit(0, '3DFACE'); emit(8, layer);
      if (color !== undefined && color !== null) emit(62, String(color));
      emit(10, dxfNum(v[0][0])); emit(20, dxfNum(v[0][1])); emit(30, dxfNum(v[0][2]));
      emit(11, dxfNum(v[1][0])); emit(21, dxfNum(v[1][1])); emit(31, dxfNum(v[1][2]));
      emit(12, dxfNum(v[2][0])); emit(22, dxfNum(v[2][1])); emit(32, dxfNum(v[2][2]));
      emit(13, dxfNum(v[3][0])); emit(23, dxfNum(v[3][1])); emit(33, dxfNum(v[3][2]));
    }
    function text(x, y, z, h, str) {
      emit(0, 'TEXT'); emit(8, 'TEXT');
      emit(10, dxfNum(x)); emit(20, dxfNum(y)); emit(30, dxfNum(z));
      emit(40, dxfNum(h)); emit(1, dxfAscii(str)); emit(7, 'STANDARD'); emit(50, '0.0');
    }

    const rows = model.rows, xs = model.xs, nRows = model.nRows, nCols = model.nCols;
    const ox = model.origin ? model.origin.x : 0;
    const oy = model.origin ? model.origin.y : 0;
    const off = model.offset;

    function plan(r, c) {
      const row = rows[r];
      const x = xs[c];
      return [row.cx + x * row.nx + ox, -(row.cz + x * row.nz) + oy];
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nCols; c++) {
        const p = plan(r, c);
        const el = rows[r].els[c];
        const wl = rows[r].wl + off;
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
        const lo = Math.min(el, wl), hi = Math.max(el, wl);
        if (lo < minZ) minZ = lo; if (hi > maxZ) maxZ = hi;
      }
    }
    const planSpan = Math.max(maxY - minY, 1e-6);
    const th = clamp(planSpan * 0.004, 0.4, 3.0);

    // HEADER
    emit(0, 'SECTION'); emit(2, 'HEADER');
    emit(9, '$ACADVER'); emit(1, 'AC1009');
    emit(9, '$EXTMIN'); emit(10, dxfNum(minX)); emit(20, dxfNum(minY)); emit(30, dxfNum(minZ));
    emit(9, '$EXTMAX'); emit(10, dxfNum(maxX)); emit(20, dxfNum(maxY)); emit(30, dxfNum(maxZ));
    emit(0, 'ENDSEC');

    // TABLES
    emit(0, 'SECTION'); emit(2, 'TABLES');
    emit(0, 'TABLE'); emit(2, 'LTYPE'); emit(70, 1);
    emit(0, 'LTYPE'); emit(2, 'CONTINUOUS'); emit(70, 0); emit(3, 'Solid line');
    emit(72, 65); emit(73, 0); emit(40, '0.0');
    emit(0, 'ENDTAB');
    emit(0, 'TABLE'); emit(2, 'LAYER'); emit(70, 6);
    const layerDefs = [
      ['0', 7, 'CONTINUOUS'],
      ['TERRAIN_3D', 94, 'CONTINUOUS'],
      ['WATER_3D', 5, 'CONTINUOUS'],
      ['LEVEE_L_3D', 3, 'CONTINUOUS'],
      ['LEVEE_R_3D', 3, 'CONTINUOUS'],
      ['TEXT', 7, 'CONTINUOUS']
    ];
    for (let i = 0; i < layerDefs.length; i++) {
      emit(0, 'LAYER'); emit(2, layerDefs[i][0]); emit(70, 0);
      emit(62, layerDefs[i][1]); emit(6, layerDefs[i][2]);
    }
    emit(0, 'ENDTAB');
    emit(0, 'TABLE'); emit(2, 'STYLE'); emit(70, 1);
    emit(0, 'STYLE'); emit(2, 'STANDARD'); emit(70, 0); emit(40, '0.0'); emit(41, '1.0');
    emit(50, '0.0'); emit(71, 0); emit(42, '2.5'); emit(3, 'txt'); emit(4, '');
    emit(0, 'ENDTAB');
    emit(0, 'ENDSEC');

    // ENTITIES
    emit(0, 'SECTION'); emit(2, 'ENTITIES');

    // 하천 지형 (3DFACE)
    for (let r = 0; r < nRows - 1; r++) {
      for (let c = 0; c < nCols - 1; c++) {
        const pa = plan(r, c), pb = plan(r, c + 1), pd = plan(r + 1, c), pe = plan(r + 1, c + 1);
        face('TERRAIN_3D', [
          [pa[0], pa[1], rows[r].els[c]],
          [pb[0], pb[1], rows[r].els[c + 1]],
          [pe[0], pe[1], rows[r + 1].els[c + 1]],
          [pd[0], pd[1], rows[r + 1].els[c]]
        ]);
      }
    }

    // 수면 (3DFACE, 2칸 간격으로 단순화)
    const wStride = Math.max(1, Math.round(o.waterStride || (nCols >= 81 ? 2 : 1)));
    const rIdx = indexStride(nRows, wStride);
    const cIdx = indexStride(nCols, wStride);
    const wWet = model.water.wet;
    for (let ri = 0; ri < rIdx.length - 1; ri++) {
      for (let ci = 0; ci < cIdx.length - 1; ci++) {
        const r0 = rIdx[ri], r1 = rIdx[ri + 1], c0 = cIdx[ci], c1 = cIdx[ci + 1];
        if (!wWet[r0 * nCols + c0] || !wWet[r0 * nCols + c1] || !wWet[r1 * nCols + c0] || !wWet[r1 * nCols + c1]) continue;
        const pa = plan(r0, c0), pb = plan(r0, c1), pd = plan(r1, c0), pe = plan(r1, c1);
        const za = rows[r0].wl + off, zb = rows[r1].wl + off;
        face('WATER_3D', [
          [pa[0], pa[1], za], [pb[0], pb[1], za], [pe[0], pe[1], zb], [pd[0], pd[1], zb]
        ]);
      }
    }

    // 제방 마루 리본 (상태별 ACI 색상)
    const lift = 0.2;
    const halfW = Math.max(0.7, (model.xSpan || 100) * 0.007);
    function leveeFaces(side, layer) {
      const lv = model.levee[side];
      for (let sg = 0; sg < rows.length - 1; sg++) {
        const r0 = rows[sg], r1 = rows[sg + 1];
        function corners(row) {
          const cr = side === 'left' ? row.crestLeft : row.crestRight;
          const pA = [row.cx + (cr.x - halfW) * row.nx + ox, -(row.cz + (cr.x - halfW) * row.nz) + oy, cr.el + lift];
          const pB = [row.cx + (cr.x + halfW) * row.nx + ox, -(row.cz + (cr.x + halfW) * row.nz) + oy, cr.el + lift];
          return { a: pA, b: pB };
        }
        const c0 = corners(r0), c1 = corners(r1);
        const st = classifyLevee(lv.segs[sg].crestEl, lv.segs[sg].wl + off, model.freeboard);
        face(layer, [c0.a, c0.b, c1.b, c1.a], STATUS_ACI[st.status]);
      }
    }
    leveeFaces('left', 'LEVEE_L_3D');
    leveeFaces('right', 'LEVEE_R_3D');

    // 라벨
    const title = 'RIVER STUDIO RIVER-3D  FREEBOARD=' + dxfNum(model.freeboard) + 'm  OFFSET=' + dxfNum(off) +
      'm  MODE=' + String(model.mode || '').toUpperCase() + '  Z=True EL (ve=1)';
    text(minX, maxY + th * 1.6, maxZ + th * 1.5, th * 1.4, title);
    const sm = model.summary || { ok: 0, warn: 0, over: 0, total: 0 };
    text(minX, maxY + th * 0.4, maxZ + th * 1.5, th,
      'LEVEE CHECK (STATION x SIDE): OK ' + sm.ok + ' / SHORT ' + sm.warn + ' / OVER ' + sm.over + ' OF ' + sm.total);
    for (let i = 0; i < model.judgements.length; i++) {
      const j = model.judgements[i];
      const row = rows[model.stationRowIndex[i]];
      const label = 'STA ' + j.label + ' WL=' + dxfNum(j.wl) + ' SIM=' + dxfNum(j.simWL) +
        ' L=' + dxfNum(j.left.crestEl) + ' ' + STATUS_LABEL_EN[j.left.status] + '(' + fmtSigned(j.left.margin) + ')' +
        ' R=' + dxfNum(j.right.crestEl) + ' ' + STATUS_LABEL_EN[j.right.status] + '(' + fmtSigned(j.right.margin) + ')';
      const zTop = Math.max(row.crestLeft.el, row.crestRight.el, j.simWL) + th * 1.2;
      text(row.cx + ox - th * 6, -row.cz + oy, zTop, th, label);
    }

    emit(0, 'ENDSEC');
    emit(0, 'EOF');
    return lines.join('\n') + '\n';
  }

  /**
   * Wavefront OBJ (1단위 = 1 m, Y = 표고 EL 업, X = 횡거리, Z = 측점 방향(하류 = -Z))
   * 그룹: terrain, water_level, levee_left, levee_right
   * 표고는 모델의 ve와 무관하게 실제 EL(m)로 기록 (수직 과장 1×)
   */
  function buildOBJ(model, options) {
    if (!model || !model.ok) return '';
    const o = options || {};
    const out = [];
    const rows = model.rows, xs = model.xs, nRows = model.nRows, nCols = model.nCols;
    const off = model.offset;
    let vIndex = 0;

    function addVert(x, y, z) {
      out.push('v ' + objNum(x) + ' ' + objNum(y) + ' ' + objNum(z));
      vIndex++;
    }
    function worldXZ(row, x) {
      return [row.cx + x * row.nx, row.cz + x * row.nz];
    }

    out.push('# River Studio - 3D river & flood level simulation viewer');
    out.push('# Units: meters. Y = elevation EL (true scale, vertical exaggeration 1x).');
    out.push('# X = transverse (right bank +), Z = along channel (downstream = -Z).');
    out.push('# Freeboard=' + objNum(model.freeboard) + ' m, water offset=' + objNum(off) + ' m, mode=' + (model.mode || ''));
    out.push('# Water level at each station = WL + offset.');

    // ---- terrain
    out.push('o terrain');
    out.push('g terrain');
    const baseTerrain = vIndex + 1;
    for (let r = 0; r < nRows; r++) {
      const row = rows[r];
      for (let c = 0; c < nCols; c++) {
        const xz = worldXZ(row, xs[c]);
        addVert(xz[0], row.els[c], xz[1]);
      }
    }
    for (let r = 0; r < nRows - 1; r++) {
      for (let c = 0; c < nCols - 1; c++) {
        const a = baseTerrain + r * nCols + c;
        const b = a + 1;
        const d = a + nCols;
        const e = d + 1;
        out.push('f ' + a + ' ' + b + ' ' + e + ' ' + d);
      }
    }

    // ---- water surface (2칸 간격)
    const wStride = Math.max(1, Math.round(o.waterStride || (nCols >= 81 ? 2 : 1)));
    const rIdx = indexStride(nRows, wStride);
    const cIdx = indexStride(nCols, wStride);
    out.push('o water_level');
    out.push('g water_level');
    const baseWater = vIndex + 1;
    const wMap = {};
    for (let ri = 0; ri < rIdx.length; ri++) {
      const r = rIdx[ri];
      const row = rows[r];
      for (let ci = 0; ci < cIdx.length; ci++) {
        const c = cIdx[ci];
        const xz = worldXZ(row, xs[c]);
        addVert(xz[0], row.wl + off, xz[1]);
      }
    }
    for (let ri = 0; ri < rIdx.length; ri++) {
      for (let ci = 0; ci < cIdx.length; ci++) {
        wMap[rIdx[ri] + '_' + cIdx[ci]] = baseWater + ri * cIdx.length + ci;
      }
    }
    const wWet = model.water.wet;
    for (let ri = 0; ri < rIdx.length - 1; ri++) {
      for (let ci = 0; ci < cIdx.length - 1; ci++) {
        const r0 = rIdx[ri], r1 = rIdx[ri + 1], c0 = cIdx[ci], c1 = cIdx[ci + 1];
        if (!wWet[r0 * nCols + c0] || !wWet[r0 * nCols + c1] || !wWet[r1 * nCols + c0] || !wWet[r1 * nCols + c1]) continue;
        const a = wMap[r0 + '_' + c0];
        const b = wMap[r0 + '_' + c1];
        const d = wMap[r1 + '_' + c0];
        const e = wMap[r1 + '_' + c1];
        out.push('f ' + a + ' ' + b + ' ' + e + ' ' + d);
      }
    }

    // ---- levee ribbons
    const lift = 0.2;
    const halfW = Math.max(0.7, (model.xSpan || 100) * 0.007);
    function leveeGroup(side, name) {
      out.push('o ' + name);
      out.push('g ' + name);
      for (let sg = 0; sg < nRows - 1; sg++) {
        const r0 = rows[sg], r1 = rows[sg + 1];
        function corners(row) {
          const cr = side === 'left' ? row.crestLeft : row.crestRight;
          const a = worldXZ(row, cr.x - halfW);
          const b = worldXZ(row, cr.x + halfW);
          return { a: [a[0], cr.el + lift, a[1]], b: [b[0], cr.el + lift, b[1]] };
        }
        const c0 = corners(r0), c1 = corners(r1);
        const base = vIndex + 1;
        addVert(c0.a[0], c0.a[1], c0.a[2]);
        addVert(c0.b[0], c0.b[1], c0.b[2]);
        addVert(c1.b[0], c1.b[1], c1.b[2]);
        addVert(c1.a[0], c1.a[1], c1.a[2]);
        out.push('f ' + base + ' ' + (base + 1) + ' ' + (base + 2));
        out.push('f ' + base + ' ' + (base + 2) + ' ' + (base + 3));
      }
    }
    leveeGroup('left', 'levee_left');
    leveeGroup('right', 'levee_right');

    return out.join('\n') + '\n';
  }

  /* ---------------------------------------------------------------- samples */

  const SAMPLE_MEANDER_INPUT = [
    '# STA 0+000 | WL=4.00',
    '-74.0 2.60', '-70.0 3.60', '-66.2 5.44', '-62.8 5.48', '-58.0 4.50', '-48.0 4.55',
    '-36.0 4.45', '-24.0 4.55', '-14.0 4.42', '-10.5 2.30', '-7.5 1.15', '-4.0 0.95',
    '2.0 0.85', '6.0 1.05', '9.0 2.00', '12.5 4.36', '16.0 4.50', '26.0 4.58',
    '38.0 4.48', '48.0 4.56', '56.0 4.50', '59.0 4.55', '62.6 5.68', '66.0 5.72',
    '70.0 3.65', '74.0 2.65', '',
    '# STA 0+100 | WL=4.05',
    '-74.0 2.62', '-70.0 3.62', '-66.0 5.18', '-62.6 5.22', '-58.2 4.52', '-48.5 4.58',
    '-37.0 4.48', '-25.0 4.58', '-12.8 4.44', '-9.2 2.32', '-6.2 1.16', '-2.7 0.96',
    '3.3 0.88', '7.3 1.08', '10.3 2.04', '13.8 4.38', '17.3 4.50', '27.0 4.60',
    '39.0 4.50', '49.0 4.58', '56.5 4.52', '59.4 4.56', '63.0 5.52', '66.4 5.56',
    '70.2 3.68', '74.0 2.68', '',
    '# STA 0+200 | WL=4.10',
    '-74.0 2.58', '-69.8 3.58', '-65.6 5.02', '-62.2 5.06', '-57.8 4.50', '-48.0 4.54',
    '-36.2 4.44', '-24.2 4.52', '-11.8 4.42', '-8.2 2.28', '-5.2 1.14', '-1.8 0.92',
    '4.2 0.82', '8.2 1.02', '11.2 1.96', '14.6 4.34', '18.0 4.48', '27.5 4.56',
    '39.5 4.46', '49.5 4.54', '57.0 4.50', '60.0 4.54', '63.4 4.98', '66.8 5.02',
    '70.4 3.62', '74.0 2.62', '',
    '# STA 0+300 | WL=4.15',
    '-74.0 2.60', '-70.0 3.60', '-65.2 4.91', '-61.8 4.95', '-57.6 4.50', '-47.5 4.56',
    '-35.8 4.46', '-23.8 4.56', '-13.2 4.42', '-9.6 2.30', '-6.6 1.16', '-3.2 0.94',
    '2.8 0.84', '6.8 1.04', '9.8 2.00', '13.2 4.36', '16.8 4.50', '26.5 4.58',
    '38.5 4.48', '48.5 4.58', '56.2 4.52', '59.2 4.55', '62.8 4.96', '66.2 5.00',
    '70.2 3.66', '74.0 2.66', '',
    '# STA 0+400 | WL=4.10',
    '-73.0 2.62', '-69.0 3.62', '-65.0 5.02', '-61.6 5.06', '-57.4 4.50', '-47.8 4.55',
    '-36.0 4.45', '-24.0 4.54', '-14.8 4.42', '-11.2 2.30', '-8.2 1.16', '-4.8 0.94',
    '1.2 0.84', '5.2 1.04', '8.2 2.00', '11.6 4.36', '15.2 4.50', '25.5 4.58',
    '37.5 4.48', '47.5 4.56', '55.6 4.50', '58.6 4.54', '62.0 5.44', '65.4 5.48',
    '69.4 3.68', '73.0 2.68', '',
    '# STA 0+500 | WL=4.05',
    '-74.0 2.60', '-70.0 3.60', '-65.6 4.98', '-62.2 5.02', '-58.0 4.50', '-48.0 4.54',
    '-36.5 4.46', '-24.5 4.54', '-15.8 4.42', '-12.2 2.32', '-9.2 1.18', '-5.8 0.96',
    '0.2 0.86', '4.2 1.06', '7.2 2.02', '10.6 4.38', '14.2 4.50', '24.5 4.58',
    '36.5 4.50', '46.5 4.58', '55.0 4.52', '58.2 4.55', '61.8 5.16', '65.2 5.20',
    '69.4 3.64', '74.0 2.64'
  ].join('\n');

  const SAMPLE_STRAIGHT_INPUT = [
    '# STA 0+000 | WL=4.00',
    '-42.0 3.00', '-36.0 5.18', '-31.0 5.22', '-18.0 0.90', '-12.0 0.00',
    '12.0 0.00', '18.0 0.90', '31.0 5.20', '36.0 5.20', '42.0 3.00', '',
    '# STA 0+100 | WL=4.10',
    '-46.0 4.00', '-40.0 5.22', '-36.0 5.28', '-33.6 4.55', '-28.0 4.22',
    '-18.0 4.26', '-14.0 4.18', '-11.5 2.70', '-8.0 1.00', '-4.0 0.35',
    '0.0 0.25', '4.0 0.40', '7.0 0.95', '9.5 2.65', '12.0 4.12',
    '16.0 4.22', '26.0 4.26', '32.5 4.55', '35.5 5.10', '39.5 5.14', '46.0 4.00', '',
    '# STA 0+200 | WL=4.20',
    '-46.0 3.95', '-40.0 4.82', '-36.0 4.88', '-33.2 4.55', '-27.5 4.20',
    '-17.5 4.24', '-13.5 4.16', '-11.0 2.68', '-7.5 1.02', '-3.5 0.38',
    '0.5 0.25', '4.5 0.42', '7.5 0.98', '10.0 2.62', '12.5 4.12',
    '16.5 4.22', '26.5 4.26', '33.0 4.58', '36.0 5.18', '40.0 5.25', '46.0 4.00', '',
    '# STA 0+300 | WL=4.10',
    '-38.0 3.00', '-32.5 5.26', '-27.5 5.30', '-16.0 0.85', '-10.5 0.00',
    '10.5 0.00', '16.0 0.85', '27.5 5.24', '32.5 5.24', '38.0 3.00', '',
    '# STA 0+400 | WL=4.00',
    '-46.0 4.00', '-40.0 5.30', '-36.0 5.34', '-33.4 4.56', '-27.8 4.22',
    '-17.8 4.26', '-13.8 4.18', '-11.2 2.70', '-7.8 1.02', '-3.8 0.40',
    '0.2 0.28', '4.2 0.44', '7.2 1.00', '9.8 2.66', '12.2 4.14',
    '16.2 4.22', '26.2 4.28', '32.6 4.58', '35.4 4.72', '39.4 4.78', '46.0 4.00'
  ].join('\n');

  const SAMPLES = {
    meander: {
      id: 'meander',
      name: '만곡 복단면 자연하천',
      chip: '만곡 자연하천 (6측점)',
      description: 'STA 0+000 ~ 0+500 · 복단면 자연하천 · 사행 선형 · 일부 좌안 제방 여유고 부족',
      input: SAMPLE_MEANDER_INPUT,
      q: '1200',
      freeboard: '1.0',
      mode: 'meander',
      amplitude: '',
      wavelength: '',
      enText: '',
      offset: 0
    },
    straight: {
      id: 'straight',
      name: '직선 정비하천',
      chip: '직선 정비하천 (5측점)',
      description: 'STA 0+000 ~ 0+400 · 사다리꼴·복단면 혼합 정비하천 · 직선 선형',
      input: SAMPLE_STRAIGHT_INPUT,
      q: '300',
      freeboard: '0.8',
      mode: 'straight',
      amplitude: '',
      wavelength: '',
      enText: '',
      offset: 0
    }
  };

  /* ---------------------------------------------------------------- exports */

  return {
    VERSION: VERSION,
    EPS: EPS,
    FREEBOARD_TABLE: FREEBOARD_TABLE,
    STATUS: STATUS,
    STATUS_LABEL: STATUS_LABEL,
    STATUS_COLOR: STATUS_COLOR,
    STATUS_ACI: STATUS_ACI,
    ELEV_RAMP: ELEV_RAMP,
    toNumber: toNumber,
    clamp: clamp,
    round: round,
    formatChainage: formatChainage,
    freeboardForQ: freeboardForQ,
    resolveFreeboard: resolveFreeboard,
    parseSta: parseSta,
    parseStationHeader: parseStationHeader,
    parseInput: parseInput,
    parseCenterlineEN: parseCenterlineEN,
    findCrests: findCrests,
    classifyLevee: classifyLevee,
    analyseStations: analyseStations,
    buildAlignment: buildAlignment,
    interpolateProfile: interpolateProfile,
    elevationRamp: elevationRamp,
    terrainColor: terrainColor,
    buildModel: buildModel,
    applyOffset: applyOffset,
    buildShoreline: buildShoreline,
    buildDXF: buildDXF,
    buildOBJ: buildOBJ,
    SAMPLES: SAMPLES
  };
});
