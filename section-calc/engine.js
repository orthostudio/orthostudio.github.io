/*!
 * River Studio · 횡단면 수리계산기 계산 엔진 v1.0.0
 * 순수 JavaScript (브라우저 / Node / QuickJS 공용) · 외부 의존성 없음
 *
 * 적용 기준·방법
 *  - Manning 등류 공식, 복단면 소구간 분할법(Lotter / HEC-RAS 방식)
 *      K_i = (1 / n_i) · A_i · R_i^(2/3),  Q = Σ K_i · S^(1/2)
 *  - Einstein-Horton 합성조도
 *      n_e = ( Σ P_i · n_i^1.5 / Σ P_i )^(2/3)
 *  - KDS 51 50 05:2018 하천제방 4.1.2·4.1.3 표 4.1-1 (계획홍수량에 따른 여유고)
 *      (2025.12.30. 개정 하천설계기준에도 같은 여유고 표가 수록됨)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SectionCalcEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const GRAVITY = 9.80665;   // m/s²
  const GAMMA_W = 9810;      // N/m³ (9.81 kN/m³)

  const FREEBOARD_TABLE = [
    { min: 0, max: 200, value: 0.6, band: '200 미만' },
    { min: 200, max: 500, value: 0.8, band: '200 이상 ~ 500 미만' },
    { min: 500, max: 2000, value: 1.0, band: '500 이상 ~ 2,000 미만' },
    { min: 2000, max: 5000, value: 1.2, band: '2,000 이상 ~ 5,000 미만' },
    { min: 5000, max: 10000, value: 1.5, band: '5,000 이상 ~ 10,000 미만' },
    { min: 10000, max: Infinity, value: 2.0, band: '10,000 이상' }
  ];

  const METHOD_LABELS = {
    lotter: '소구간 분할법 (Lotter / HEC-RAS)',
    eh: 'Einstein-Horton 합성조도'
  };

  const ZONE_LABELS = {
    L: '좌안 고수부지',
    C: '저수로',
    R: '우안 고수부지'
  };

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

  /* ------------------------------------------------------- slope parsing */

  function parseSlope(text) {
    if (text === null || text === undefined) {
      return { ok: false, error: '하상경사를 입력하세요 (예: 1/1000 또는 0.001).' };
    }
    let s = String(text).trim().replace(/\s+/g, '').replace(/,/g, '');
    if (!s) return { ok: false, error: '하상경사를 입력하세요 (예: 1/1000 또는 0.001).' };
    let val;
    if (s.indexOf('/') >= 0) {
      const parts = s.split('/');
      if (parts.length !== 2) {
        return { ok: false, error: '하상경사 형식을 확인하세요 (예: 1/1000 또는 0.001).' };
      }
      const num = Number(parts[0]);
      const den = Number(parts[1]);
      if (!isFinite(num) || !isFinite(den) || den === 0) {
        return { ok: false, error: '하상경사 형식을 확인하세요 (예: 1/1000 또는 0.001).' };
      }
      val = num / den;
    } else if (s.indexOf(':') >= 0) {
      const parts = s.split(':');
      if (parts.length !== 2) {
        return { ok: false, error: '하상경사 형식을 확인하세요 (예: 1/1000 또는 0.001).' };
      }
      const num = Number(parts[0]);
      const den = Number(parts[1]);
      if (!isFinite(num) || !isFinite(den) || den === 0) {
        return { ok: false, error: '하상경사 형식을 확인하세요 (예: 1/1000 또는 0.001).' };
      }
      val = num / den;
    } else if (s.charAt(s.length - 1) === '%') {
      val = Number(s.slice(0, -1)) / 100;
    } else {
      val = Number(s);
    }
    if (!isFinite(val) || val <= 0) {
      return { ok: false, error: '하상경사는 0보다 큰 값이어야 합니다.' };
    }
    return { ok: true, value: val };
  }

  /* ------------------------------------------------------ coordinate input */

  /**
   * 측량 좌표 텍스트 파싱
   *  - 한 줄에 "X EL" (탭·쉼표·세미콜론·공백 구분, 괄호 허용)
   *  - 헤더·주석 줄은 건너뜀
   *  - X 기준 오름차순 정렬 (같은 X의 수직벽 세그먼트는 입력 순서 유지)
   */
  function parseCoords(text) {
    const out = {
      ok: false, points: [], errors: [], warnings: [],
      sorted: false, skipped: 0, xMin: NaN, xMax: NaN, zMin: NaN, zMax: NaN
    };
    if (text === null || text === undefined || !String(text).trim()) {
      out.errors.push('측량 횡단 좌표를 입력하세요.');
      return out;
    }
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    const raw = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === '#' || line.substring(0, 2) === '//') continue;
      const tokens = line.replace(/[(),;\[\]]/g, ' ').trim().split(/\s+/);
      if (tokens.length < 2) {
        out.warnings.push('해석하지 못한 줄 ' + (i + 1) + ': "' + line.slice(0, 40) + '"');
        out.skipped++;
        continue;
      }
      const x = Number(tokens[0]);
      const z = Number(tokens[1]);
      if (!isFinite(x) || !isFinite(z)) {
        out.warnings.push('숫자가 아닌 줄 무시 (' + (i + 1) + '행): ' + line.slice(0, 40));
        out.skipped++;
        continue;
      }
      raw.push({ x: x, z: z, i: i });
    }
    if (raw.length < 2) {
      out.errors.push('좌표는 최소 2개 이상의 점이 필요합니다. (한 줄에 "거리 X  표고 EL")');
      return out;
    }
    let needsSort = false;
    for (let k = 1; k < raw.length; k++) {
      if (raw[k].x < raw[k - 1].x - 1e-12) { needsSort = true; break; }
    }
    const sorted = raw.slice().sort(function (a, b) {
      if (Math.abs(a.x - b.x) < 1e-12) return a.i - b.i;
      return a.x - b.x;
    });
    const pts = [];
    for (let j = 0; j < sorted.length; j++) {
      const p = sorted[j];
      const last = pts.length ? pts[pts.length - 1] : null;
      if (last && Math.abs(last[0] - p.x) < 1e-12 && Math.abs(last[1] - p.z) < 1e-12) continue;
      pts.push([p.x, p.z]);
    }
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    for (let m = 0; m < pts.length; m++) {
      if (pts[m][0] < xMin) xMin = pts[m][0];
      if (pts[m][0] > xMax) xMax = pts[m][0];
      if (pts[m][1] < zMin) zMin = pts[m][1];
      if (pts[m][1] > zMax) zMax = pts[m][1];
    }
    if (!(xMax - xMin > 1e-9)) {
      out.errors.push('서로 다른 X 좌표가 2개 이상 필요합니다.');
      return out;
    }
    out.ok = true;
    out.points = pts;
    out.sorted = needsSort;
    out.xMin = xMin; out.xMax = xMax; out.zMin = zMin; out.zMax = zMax;
    return out;
  }

  /* --------------------------------------------------------- zone clipping */

  function buildZones(points, xl, xr) {
    return {
      L: clipZone(points, -Infinity, xl, 'L'),
      C: clipZone(points, xl, xr, 'C'),
      R: clipZone(points, xr, Infinity, 'R')
    };
  }

  /**
   * 지반 폴리라인을 구간 [lo, hi] 로 잘라 세그먼트 목록을 만든다.
   *  - 세로벽(X가 같은 세그먼트)은 경계 X_L·X_R 위에 있을 때 저수로(C)에 귀속.
   *  - 반환 세그먼트는 항상 x1 <= x2 로 정렬.
   */
  function clipZone(points, lo, hi, side) {
    const segs = [];
    for (let i = 0; i < points.length - 1; i++) {
      const x1 = points[i][0], z1 = points[i][1];
      const x2 = points[i + 1][0], z2 = points[i + 1][1];
      if (Math.abs(x2 - x1) < 1e-12) {
        const x = x1;
        let inside = (x > lo + 1e-9) && (x < hi - 1e-9);
        if (!inside && side === 'C' && (Math.abs(x - lo) <= 1e-9 || Math.abs(x - hi) <= 1e-9)) {
          inside = true;
        }
        if (inside) segs.push([x1, z1, x2, z2]);
      } else {
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2);
        const ca = Math.max(xa, lo), cb = Math.min(xb, hi);
        if (cb - ca > 1e-12) {
          const zca = z1 + (z2 - z1) * (ca - x1) / (x2 - x1);
          const zcb = z1 + (z2 - z1) * (cb - x1) / (x2 - x1);
          segs.push([ca, zca, cb, zcb]);
        }
      }
    }
    return segs;
  }

  /* ------------------------------------------------- section hydraulics */

  /**
   * 세그먼트 집합에 대해 수위 H에서의 유수단면적 A, 윤변 P, 수면폭 B 계산.
   * (세로벽 세그먼트 dx=0 도 윤변·면적에 정확히 반영)
   */
  function zoneProps(segs, H) {
    let A = 0, P = 0, B = 0;
    for (let i = 0; i < segs.length; i++) {
      const x1 = segs[i][0], z1 = segs[i][1], x2 = segs[i][2], z2 = segs[i][3];
      const dx = x2 - x1;
      const len = Math.sqrt(dx * dx + (z2 - z1) * (z2 - z1));
      const d1 = H - z1, d2 = H - z2;
      if (d1 >= 0 && d2 >= 0 && (d1 > 0 || d2 > 0)) {
        A += dx * (d1 + d2) / 2;
        P += len;
        B += dx;
      } else if (d1 > 0 && d2 < 0) {
        const t = d1 / (d1 - d2);
        const w = dx * t;
        A += 0.5 * w * d1;
        P += len * t;
        B += w;
      } else if (d2 > 0 && d1 < 0) {
        const t = d2 / (d2 - d1);
        const w = dx * t;
        A += 0.5 * w * d2;
        P += len * t;
        B += w;
      }
    }
    return { A: A, P: P, B: B, R: (P > 0 ? A / P : 0) };
  }

  function froude(Q, A, B) {
    if (!(A > 0) || !(B > 0) || !isFinite(Q)) return null;
    return Q * Math.sqrt(B / (GRAVITY * A * A * A));
  }

  /**
   * 수위 H에서의 복단면 수리특성.
   *  - zones: 좌안·저수로·우안의 A, P, R, K_i, Q_i, V_i (소구간 분할법)
   *  - Q_lotter, n_e, Q_eh (Einstein-Horton)
   */
  function stageHydraulics(geom, ns, H, S) {
    const defs = [
      { key: 'L', label: ZONE_LABELS.L, n: ns.nL, segs: geom.zones.L },
      { key: 'C', label: ZONE_LABELS.C, n: ns.nC, segs: geom.zones.C },
      { key: 'R', label: ZONE_LABELS.R, n: ns.nR, segs: geom.zones.R }
    ];
    const zones = [];
    let sumK = 0, sumP = 0, sumPn = 0, At = 0, Bt = 0;
    const sqrtS = Math.sqrt(S);
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const pr = zoneProps(d.segs, H);
      const R = pr.R;
      const K = (pr.A > 1e-12 && pr.P > 1e-12) ? (1 / d.n) * pr.A * Math.pow(R, 2 / 3) : 0;
      const Q = K * sqrtS;
      const z = {
        key: d.key, label: d.label, n: d.n,
        A: pr.A, P: pr.P, B: pr.B, R: R, K: K, Q: Q,
        V: (pr.A > 1e-12 ? Q / pr.A : 0)
      };
      zones.push(z);
      sumK += K;
      At += pr.A;
      Bt += pr.B;
      if (pr.P > 1e-12) {
        sumP += pr.P;
        sumPn += pr.P * Math.pow(d.n, 1.5);
      }
    }
    const Q_lotter = sumK * sqrtS;
    const n_e = (sumP > 0 ? Math.pow(sumPn / sumP, 2 / 3) : null);
    const R_total = (sumP > 0 ? At / sumP : 0);
    const Q_eh = (n_e && R_total > 0) ? (1 / n_e) * At * Math.pow(R_total, 2 / 3) * sqrtS : 0;
    return {
      H: H,
      zones: zones,
      A: At, P: sumP, B: Bt, R: R_total,
      sumK: sumK,
      Q_lotter: Q_lotter,
      n_e: n_e,
      Q_eh: Q_eh,
      V_lotter: (At > 1e-12 ? Q_lotter / At : 0),
      V_eh: (At > 1e-12 ? Q_eh / At : 0),
      Fr_lotter: froude(Q_lotter, At, Bt),
      Fr_eh: froude(Q_eh, At, Bt)
    };
  }

  function dischargeAt(geom, ns, S, H, method) {
    const st = stageHydraulics(geom, ns, H, S);
    return method === 'eh' ? st.Q_eh : st.Q_lotter;
  }

  /* ----------------------------------------------------- normal/critical */

  function solveNormal(geom, ns, S, Q, method) {
    const zMin = geom.zMin, zMax = geom.zMax;
    const Qmax = dischargeAt(geom, ns, S, zMax, method);
    if (!(Qmax >= Q)) {
      return { ok: false, reason: 'capacity', Qmax: Qmax, H: null };
    }
    const span = zMax - zMin;
    const hStart = zMin + span * 1e-7;
    // Einstein-Horton 합성조도는 고수부지가 잠기며 n_e가 커져 Q(H)가 일시적으로
    // 감소할 수 있으므로, 아래에서 위로 스캔해 가장 높은 Q(H)=Q 교차점을 채택한다.
    const N = 1200;
    let prevH = hStart;
    let prevQ = dischargeAt(geom, ns, S, prevH, method);
    let bracket = null;
    if (prevQ >= Q) bracket = [zMin, prevH];
    for (let k = 1; k <= N; k++) {
      const h = hStart + (zMax - hStart) * k / N;
      const q = dischargeAt(geom, ns, S, h, method);
      if (prevQ < Q && q >= Q) bracket = [prevH, h];
      prevH = h; prevQ = q;
    }
    let lo, hi;
    if (bracket) {
      lo = bracket[0]; hi = bracket[1];
    } else {
      lo = zMin; hi = zMax;
    }
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      const qm = dischargeAt(geom, ns, S, mid, method);
      if (qm < Q) lo = mid; else hi = mid;
    }
    return { ok: true, H: (lo + hi) / 2, Qmax: Qmax };
  }

  function solveCritical(geom, ns, S, Q) {
    const zMin = geom.zMin, zMax = geom.zMax;
    const span = zMax - zMin;
    if (!(span > 0)) return { ok: false, reason: 'range', H: null };
    function frMinus1(h) {
      const st = stageHydraulics(geom, ns, h, S);
      const fr = froude(Q, st.A, st.B);
      if (fr === null) return Infinity;
      return fr - 1;
    }
    const h0 = zMin + span * 1e-6;
    let prevH = h0;
    let prevF = frMinus1(prevH);
    if (prevF <= 0) {
      // 매우 낮은 수위에서 이미 상류 → 한계수위 없음
      return { ok: false, reason: 'subcritical_all', H: null };
    }
    const steps = 800;
    for (let k = 1; k <= steps; k++) {
      const h = h0 + (zMax - h0) * k / steps;
      const f = frMinus1(h);
      if (prevF > 0 && f <= 0) {
        let a = prevH, b = h;
        for (let it = 0; it < 80; it++) {
          const m = (a + b) / 2;
          if (frMinus1(m) > 0) a = m; else b = m;
        }
        return { ok: true, H: (a + b) / 2 };
      }
      prevH = h; prevF = f;
    }
    return { ok: false, reason: (prevF > 0 ? 'supercritical_all' : 'no_root'), H: null };
  }

  /** 좌안(X<=XL)·우안(X>=XR) 영역의 최고점(제방 마루) */
  function findCrests(points, xl, xr) {
    let left = null, right = null;
    for (let i = 0; i < points.length; i++) {
      const x = points[i][0], z = points[i][1];
      if (x <= xl + 1e-9) {
        if (!left || z > left.z + 1e-12) left = { x: x, z: z };
      }
      if (x >= xr - 1e-9) {
        if (!right || z > right.z + 1e-12) right = { x: x, z: z };
      }
    }
    return { left: left, right: right };
  }

  /**
   * 수위 H에서 지반선 아래(물에 잠긴) 폴리라인 구간(runs)을 반환.
   * 각 run은 수면 교차점(EL=H)에서 시작·종료하는 [x, z] 점 배열.
   */
  function wetRuns(points, H) {
    const runs = [];
    let cur = null;
    function samePt(a, b) {
      return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
    }
    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i], p2 = points[i + 1];
      const z1 = p1[1], z2 = p2[1];
      let seg = null;
      if (z1 < H - 1e-12 && z2 < H - 1e-12) {
        seg = [p1, p2];
      } else if (z1 < H - 1e-12 && z2 > H + 1e-12) {
        const t = (H - z1) / (z2 - z1);
        seg = [p1, [p1[0] + (p2[0] - p1[0]) * t, H]];
      } else if (z1 > H + 1e-12 && z2 < H - 1e-12) {
        const t = (H - z1) / (z2 - z1);
        seg = [[p1[0] + (p2[0] - p1[0]) * t, H], p2];
      } else if (Math.abs(z1 - H) <= 1e-12 && z2 < H - 1e-12) {
        seg = [p1, p2];
      } else if (z1 < H - 1e-12 && Math.abs(z2 - H) <= 1e-12) {
        seg = [p1, p2];
      }
      if (seg) {
        if (cur && samePt(cur[cur.length - 1], seg[0])) cur.push(seg[1]);
        else {
          if (cur && cur.length > 1) runs.push(cur);
          cur = [seg[0], seg[1]];
        }
      } else if (cur) {
        if (cur.length > 1) runs.push(cur);
        cur = null;
      }
    }
    if (cur && cur.length > 1) runs.push(cur);
    return runs.filter(function (r) {
      for (let k = 0; k < r.length; k++) if (r[k][1] < H - 1e-12) return true;
      return false;
    });
  }

  /* ----------------------------------------------------------- analyse */

  function buildStageTable(geom, ns, S, Q, method, step, H0, Hc) {
    const stepVal = (isFinite(step) && step > 0) ? step : 0.5;
    const rows = [];
    function addRow(el, tag) {
      const st = stageHydraulics(geom, ns, el, S);
      const q = method === 'eh' ? st.Q_eh : st.Q_lotter;
      const v = (st.A > 1e-12 ? q / st.A : 0);
      const fr = froude(q, st.A, st.B);
      rows.push({
        el: el, A: st.A, P: st.P, R: st.R, B: st.B, V: v, Q: q, Fr: fr, tag: tag || null
      });
    }
    const start = Math.ceil((geom.zMin + 1e-9) / stepVal) * stepVal;
    let el = start;
    let guard = 0;
    while (el <= geom.zMax + 1e-9 && guard < 3000) {
      const nearH0 = (H0 !== null && isFinite(H0) && Math.abs(el - H0) < stepVal * 0.3);
      const nearHc = (Hc !== null && isFinite(Hc) && Math.abs(el - Hc) < stepVal * 0.3);
      if (el > geom.zMin + 1e-9 && !nearH0 && !nearHc) addRow(el, null);
      el = el + stepVal;
      guard++;
    }
    if (H0 !== null && isFinite(H0)) addRow(H0, 'H0');
    if (Hc !== null && isFinite(Hc)) {
      if (H0 !== null && Math.abs(Hc - H0) < 1e-5) {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].tag === 'H0') { rows[i].tag = 'both'; break; }
        }
      } else {
        addRow(Hc, 'Hc');
      }
    }
    rows.sort(function (a, b) { return a.el - b.el; });
    return rows;
  }

  /**
   * 전체 계산.
   * input: { coordText, xl, xr, nL, nC, nR, slopeText, q, method, step }
   */
  function analyse(input) {
    input = input || {};
    const out = { ok: false, errors: [], warnings: [], version: VERSION };

    const p = parseCoords(input.coordText);
    out.warnings = out.warnings.concat(p.warnings || []);
    if (!p.ok) { out.errors = out.errors.concat(p.errors); return out; }
    const pts = p.points;
    const xMin = p.xMin, xMax = p.xMax, zMin = p.zMin, zMax = p.zMax;

    const xl = toNumber(input.xl), xr = toNumber(input.xr);
    const nL = toNumber(input.nL), nC = toNumber(input.nC), nR = toNumber(input.nR);
    const Q = toNumber(input.q);
    const slope = parseSlope(input.slopeText);
    const method = (input.method === 'eh') ? 'eh' : 'lotter';
    let step = toNumber(input.step);
    if (!isFinite(step) || step <= 0) step = 0.5;

    function fx(v) { return (Math.round(v * 100) / 100).toString(); }

    if (!slope.ok) out.errors.push(slope.error);
    if (!isFinite(xl)) out.errors.push('좌안 경계 X_L을 숫자로 입력하세요.');
    if (!isFinite(xr)) out.errors.push('우안 경계 X_R을 숫자로 입력하세요.');
    if (isFinite(xl) && (xl < xMin - 1e-9 || xl > xMax + 1e-9)) {
      out.errors.push('좌안 경계 X_L(' + fx(xl) + ' m)은 단면 X 범위(' + fx(xMin) + ' ~ ' + fx(xMax) + ' m) 안에 있어야 합니다.');
    }
    if (isFinite(xr) && (xr < xMin - 1e-9 || xr > xMax + 1e-9)) {
      out.errors.push('우안 경계 X_R(' + fx(xr) + ' m)은 단면 X 범위(' + fx(xMin) + ' ~ ' + fx(xMax) + ' m) 안에 있어야 합니다.');
    }
    if (isFinite(xl) && isFinite(xr) && xl >= xr - 1e-9) {
      out.errors.push('좌안 경계 X_L은 우안 경계 X_R보다 작아야 합니다.');
    }
    const nPairs = [['n_L', nL], ['n_C', nC], ['n_R', nR]];
    for (let i = 0; i < nPairs.length; i++) {
      const nm = nPairs[i][0], v = nPairs[i][1];
      if (!isFinite(v) || v <= 0 || v > 1) {
        out.errors.push(nm + ' 조도계수는 0보다 크고 1 이하인 값이어야 합니다.');
      } else if (v < 0.008 || v > 0.2) {
        out.warnings.push(nm + ' = ' + v + ' 은(는) 일반적인 하천 조도계수 범위(0.008~0.2)를 벗어납니다.');
      }
    }
    if (!isFinite(Q) || Q <= 0) out.errors.push('계획홍수량 Q는 0보다 큰 값이어야 합니다.');
    if (out.errors.length) return out;

    const S = slope.value;
    const ns = { nL: nL, nC: nC, nR: nR };
    const zones = buildZones(pts, xl, xr);
    const crests = findCrests(pts, xl, xr);
    const geom = {
      points: pts, zones: zones, xMin: xMin, xMax: xMax, zMin: zMin, zMax: zMax,
      xl: xl, xr: xr, crests: crests, nPoints: pts.length
    };
    if (p.sorted) out.warnings.push('입력 좌표를 X 기준 오름차순으로 정렬했습니다.');

    const fb = freeboardForQ(Q);

    const normalL = solveNormal(geom, ns, S, Q, 'lotter');
    const normalE = solveNormal(geom, ns, S, Q, 'eh');
    const normalSel = (method === 'eh') ? normalE : normalL;
    const H0 = normalSel.ok ? normalSel.H : null;

    let hyd0 = null;
    if (H0 !== null) hyd0 = stageHydraulics(geom, ns, H0, S);

    const critical = solveCritical(geom, ns, S, Q);
    // 한계수위는 하도 단면의 총 A·B 기준이므로 방법과 무관 (ns·S는 형상 계산용)
    const Hc = critical.ok ? critical.H : null;

    const requiredEl = (H0 !== null && fb) ? H0 + fb.value : null;

    function judgeCrest(c) {
      if (!c) return { exists: false, crestX: null, crestEl: null, margin: null, ok: null };
      if (requiredEl === null) {
        return { exists: true, crestX: c.x, crestEl: c.z, margin: null, ok: null };
      }
      const margin = c.z - requiredEl;
      return { exists: true, crestX: c.x, crestEl: c.z, margin: margin, ok: margin >= -1e-9 };
    }
    const levee = {
      requiredEl: requiredEl,
      freeboard: fb,
      left: judgeCrest(crests.left),
      right: judgeCrest(crests.right)
    };
    levee.anyDeficit = (levee.left.ok === false) || (levee.right.ok === false);

    if (!normalSel.ok) {
      out.warnings.push(
        '설계홍수량 Q = ' + fx(Q) + ' m³/s 가 입력 단면의 최고 지반고(EL ' + fx(zMax) +
        ' m)에서의 통수능력(' + METHOD_LABELS[method] + ' Qmax = ' + fx(normalSel.Qmax || 0) +
        ' m³/s)을 초과합니다. 등류수위를 단면 범위 안에서 구할 수 없어 제방 적부를 판정할 수 없습니다.'
      );
    }
    if (Hc === null) {
      let why = '입력 단면 범위 안에서 Fr = 1 인 수위를 찾지 못했습니다.';
      if (critical.reason === 'supercritical_all') why = '최고 지반고까지 Fr > 1(사류)로 계산되어 한계수위가 단면 범위 안에 없습니다.';
      if (critical.reason === 'subcritical_all') why = '최저 하상고 부근부터 Fr < 1(상류)로 계산되어 한계수위가 없습니다.';
      out.warnings.push('한계수위: ' + why);
    }

    let Fr0 = null;
    let flowState = null;
    if (hyd0) {
      const qSel = (method === 'eh') ? hyd0.Q_eh : hyd0.Q_lotter;
      Fr0 = froude(qSel, hyd0.A, hyd0.B);
      if (Fr0 === null) {
        flowState = { label: '—', en: '', cls: 'na' };
      } else if (Math.abs(Fr0 - 1) < 0.005) {
        flowState = { label: '한계류', en: 'critical', cls: 'crit' };
      } else if (Fr0 < 1) {
        flowState = { label: '상류 (常流)', en: 'subcritical', cls: 'sub' };
      } else {
        flowState = { label: '사류 (射流)', en: 'supercritical', cls: 'super' };
      }
      if (Fr0 !== null && Fr0 > 1) {
        out.warnings.push('등류수위에서 Fr = ' + (Math.round(Fr0 * 1000) / 1000) + ' (> 1, 사류)로 계산됩니다. 급경사·단면 급변 구간인지 확인하세요.');
      }
    }

    let comparison = {
      H0_lotter: normalL.ok ? normalL.H : null,
      H0_eh: normalE.ok ? normalE.H : null,
      Q_lotter_at_H0: (hyd0 ? hyd0.Q_lotter : null),
      Q_eh_at_H0: (hyd0 ? hyd0.Q_eh : null),
      n_e: (hyd0 ? hyd0.n_e : null),
      diffPct: null
    };
    if (hyd0 && hyd0.Q_lotter > 1e-12) {
      comparison.diffPct = (hyd0.Q_eh - hyd0.Q_lotter) / hyd0.Q_lotter * 100;
    }

    const table = buildStageTable(geom, ns, S, Q, method, step, H0, Hc);

    out.ok = true;
    out.inputs = {
      xl: xl, xr: xr, nL: nL, nC: nC, nR: nR, S: S, Q: Q,
      method: method, methodLabel: METHOD_LABELS[method], step: step,
      slopeText: String(input.slopeText)
    };
    out.geom = geom;
    out.ns = ns;
    out.freeboard = fb;
    out.normal = { lotter: normalL, eh: normalE, selected: method, H0: H0, ok: normalSel.ok };
    out.hyd0 = hyd0;
    out.critical = critical;
    out.Hc = Hc;
    out.Fr0 = Fr0;
    out.flowState = flowState;
    out.levee = levee;
    out.comparison = comparison;
    out.table = table;
    return out;
  }

  /* ------------------------------------------------------------- CSV */

  function escCsv(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function fnum(v, d) {
    if (v === null || v === undefined || !isFinite(v)) return '';
    return v.toFixed(d);
  }

  function judgementText(side) {
    if (!side || !side.exists) return '영역 없음';
    if (side.ok === null) return '판정 불가(등류수위 없음)';
    const m = side.margin;
    if (side.ok) return '적합 (여유 +' + fnum(m, 3) + ' m)';
    return '부족 (' + fnum(-m, 3) + ' m 부족)';
  }

  function buildCSV(result, meta) {
    const rows = [];
    function row() { rows.push(Array.prototype.slice.call(arguments).map(escCsv).join(',')); }
    function blank() { rows.push(''); }

    meta = meta || {};
    row('River Studio 횡단면 수리계산기 — 계산 결과');
    if (meta.at) row('생성 시각', meta.at);
    row('적용 기준', 'KDS 51 50 05:2018 하천제방 4.1.2·4.1.3 표 4.1-1 (계획홍수량에 따른 여유고)');
    row('적용 방법', result.inputs.methodLabel);
    blank();

    row('[ 입력 조건 ]');
    row('측량 점 수', result.geom.nPoints);
    row('X 범위 (m)', fnum(result.geom.xMin, 2) + ' ~ ' + fnum(result.geom.xMax, 2));
    row('표고 EL 범위 (m)', fnum(result.geom.zMin, 2) + ' ~ ' + fnum(result.geom.zMax, 2));
    row('좌안 경계 X_L (m)', fnum(result.inputs.xl, 2));
    row('우안 경계 X_R (m)', fnum(result.inputs.xr, 2));
    row('조도계수 n_L (좌안 고수부지)', fnum(result.inputs.nL, 4));
    row('조도계수 n_C (저수로)', fnum(result.inputs.nC, 4));
    row('조도계수 n_R (우안 고수부지)', fnum(result.inputs.nR, 4));
    row('하상경사 S', fnum(result.inputs.S, 6));
    row('계획홍수량 Q (m³/s)', fnum(result.inputs.Q, 2));
    row('수위표 간격 (m)', fnum(result.inputs.step, 2));
    blank();

    row('[ 검토 요약 ]');
    if (result.freeboard) {
      row('계획홍수량 구간', result.freeboard.band + ' m³/s');
      row('적용 여유고 (m)', fnum(result.freeboard.value, 2));
    }
    if (result.normal.H0 !== null) {
      row('등류수위 H0 (EL m)', fnum(result.normal.H0, 3));
      row('등류수위에서 유수단면적 A (m²)', fnum(result.hyd0.A, 2));
      row('등류수위에서 윤변 P (m)', fnum(result.hyd0.P, 2));
      row('등류수위에서 수력반경 R (m)', fnum(result.hyd0.R, 3));
      row('등류수위에서 수면폭 B (m)', fnum(result.hyd0.B, 2));
      const qSel = (result.inputs.method === 'eh') ? result.hyd0.Q_eh : result.hyd0.Q_lotter;
      row('등류수위에서 평균유속 V (m/s)', fnum(result.hyd0.A > 0 ? qSel / result.hyd0.A : 0, 3));
      row('Froude 수 Fr', fnum(result.Fr0, 3));
      if (result.flowState) row('흐름 상태', result.flowState.label + ' / ' + result.flowState.en);
      row('평균소류력 τ (N/m²)', fnum(GAMMA_W * result.hyd0.R * result.inputs.S, 1));
      row('등가 조도계수 n_e (Einstein-Horton)', fnum(result.hyd0.n_e, 4));
    } else {
      row('등류수위 H0', '산정 불가 (입력 단면의 통수능력 초과)');
    }
    if (result.Hc !== null) row('한계수위 Hc (EL m)', fnum(result.Hc, 3));
    else row('한계수위 Hc (EL m)', '산정 불가');
    row('필요 제방 마루표고 (EL m)', result.levee.requiredEl !== null ? fnum(result.levee.requiredEl, 3) : '산정 불가');
    row('좌안 제방 마루표고 (EL m)', result.levee.left.exists ? fnum(result.levee.left.crestEl, 3) + ' (X=' + fnum(result.levee.left.crestX, 2) + ')' : '영역 없음');
    row('좌안 판정', judgementText(result.levee.left));
    row('우안 제방 마루표고 (EL m)', result.levee.right.exists ? fnum(result.levee.right.crestEl, 3) + ' (X=' + fnum(result.levee.right.crestX, 2) + ')' : '영역 없음');
    row('우안 판정', judgementText(result.levee.right));
    blank();

    row('[ 합성조도 방법 비교 ]');
    row('방법', '등가조도계수 n_eq', '방법별 등류수위 H0 (EL m)', '선택 H0에서의 유량 (m³/s)');
    const selH = result.normal.H0;
    row('소구간 분할법 (Lotter / HEC-RAS)', '구간별 n 적용',
      result.comparison.H0_lotter !== null ? fnum(result.comparison.H0_lotter, 3) : '산정 불가',
      result.comparison.Q_lotter_at_H0 !== null ? fnum(result.comparison.Q_lotter_at_H0, 2) : '');
    row('Einstein-Horton 합성조도', fnum(result.comparison.n_e, 4),
      result.comparison.H0_eh !== null ? fnum(result.comparison.H0_eh, 3) : '산정 불가',
      result.comparison.Q_eh_at_H0 !== null ? fnum(result.comparison.Q_eh_at_H0, 2) : '');
    if (selH !== null) {
      row('비고', '선택 H0 (EL m) = ' + fnum(selH, 3) + ' 에서 두 방법의 유량 차이: ' +
        (result.comparison.diffPct !== null ? (result.comparison.diffPct >= 0 ? '+' : '') + fnum(result.comparison.diffPct, 2) + '%' : '—'));
    }
    blank();

    row('[ 구간별 수리특성 (등류수위 H0 기준) ]');
    if (result.hyd0) {
      row('구간', '조도계수 n', 'A (m²)', 'P (m)', 'R (m)', 'K (m³/s)', 'Q (m³/s)', 'V (m/s)');
      const zl = result.hyd0.zones;
      for (let i = 0; i < zl.length; i++) {
        row(zl[i].label, fnum(zl[i].n, 4), fnum(zl[i].A, 2), fnum(zl[i].P, 2), fnum(zl[i].R, 3),
          fnum(zl[i].K, 2), fnum(zl[i].Q, 2), fnum(zl[i].V, 3));
      }
      row('합계', '', fnum(result.hyd0.A, 2), fnum(result.hyd0.P, 2), fnum(result.hyd0.R, 3),
        fnum(result.hyd0.sumK, 2), fnum(result.hyd0.Q_lotter, 2), fnum(result.hyd0.V_lotter, 3));
    } else {
      row('등류수위 없음', '');
    }
    blank();

    row('[ 수위별 수리특성표 ] (' + result.inputs.methodLabel + ')');
    row('EL (m)', 'A (m²)', 'P (m)', 'R (m)', 'B (m)', 'V (m/s)', 'Q (m³/s)', 'Fr', '비고');
    for (let i = 0; i < result.table.length; i++) {
      const r = result.table[i];
      let note = '';
      if (r.tag === 'H0') note = '등류수위 H0';
      else if (r.tag === 'Hc') note = '한계수위 Hc';
      else if (r.tag === 'both') note = '등류수위 H0 = 한계수위 Hc';
      row(fnum(r.el, 3), fnum(r.A, 2), fnum(r.P, 2), fnum(r.R, 3), fnum(r.B, 2),
        fnum(r.V, 3), fnum(r.Q, 2), fnum(r.Fr, 3), note);
    }
    blank();
    if (result.warnings && result.warnings.length) {
      row('[ 참고사항 ]');
      for (let i = 0; i < result.warnings.length; i++) row('- ' + result.warnings[i]);
      blank();
    }
    row('본 계산 결과는 입력 단면과 Manning 등류 가정에 따른 검토용 값이며, 설계 성과의 검증을 대신하지 않습니다.');
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }

  /* ------------------------------------------------------------- DXF */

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

  /**
   * AutoCAD R12 호환 ASCII DXF (1단위 = 1 m, X = 거리, Y = 표고 EL)
   * 레이어: SECTION_GROUND, WATER_LEVEL, CRITICAL_LEVEL, LEVEE_REQ, TEXT
   */
  function buildDXF(result) {
    const g = result.geom;
    const lines = [];
    function emit(code, val) { lines.push(String(code)); lines.push(String(val)); }
    function line(layer, x1, y1, x2, y2) {
      emit(0, 'LINE'); emit(8, layer);
      emit(10, dxfNum(x1)); emit(20, dxfNum(y1)); emit(30, '0.0');
      emit(11, dxfNum(x2)); emit(21, dxfNum(y2)); emit(31, '0.0');
    }
    function text(x, y, h, str) {
      emit(0, 'TEXT'); emit(8, 'TEXT');
      emit(10, dxfNum(x)); emit(20, dxfNum(y)); emit(30, '0.0');
      emit(40, dxfNum(h)); emit(1, dxfAscii(str)); emit(7, 'STANDARD'); emit(50, '0.0');
    }

    const H0 = result.normal.H0;
    const Hc = result.Hc;
    const req = result.levee.requiredEl;
    const spanX = g.xMax - g.xMin;
    const spanY = Math.max(g.zMax - g.zMin, 1e-6);
    let top = g.zMax;
    if (H0 !== null && H0 > top) top = H0;
    if (Hc !== null && Hc > top) top = Hc;
    if (req !== null && req > top) top = req;
    const extMaxY = top + Math.max(spanY * 0.22, 0.4);
    const extMinY = g.zMin - Math.max(spanY * 0.08, 0.15);
    const th = Math.max(0.15, (extMaxY - extMinY) * 0.032);
    const xPad = spanX * 0.005;

    // HEADER
    emit(0, 'SECTION'); emit(2, 'HEADER');
    emit(9, '$ACADVER'); emit(1, 'AC1009');
    emit(9, '$EXTMIN'); emit(10, dxfNum(g.xMin)); emit(20, dxfNum(extMinY)); emit(30, '0.0');
    emit(9, '$EXTMAX'); emit(10, dxfNum(g.xMax)); emit(20, dxfNum(extMaxY)); emit(30, '0.0');
    emit(0, 'ENDSEC');

    // TABLES
    emit(0, 'SECTION'); emit(2, 'TABLES');
    emit(0, 'TABLE'); emit(2, 'LTYPE'); emit(70, 2);
    emit(0, 'LTYPE'); emit(2, 'CONTINUOUS'); emit(70, 0); emit(3, 'Solid line');
    emit(72, 65); emit(73, 0); emit(40, '0.0');
    emit(0, 'LTYPE'); emit(2, 'DASHED'); emit(70, 0); emit(3, 'Dashed __ __ __');
    emit(72, 65); emit(73, 2); emit(40, dxfNum(Math.max(th * 1.6, 0.3)));
    emit(49, dxfNum(Math.max(th * 1.1, 0.2))); emit(49, '-' + dxfNum(Math.max(th * 0.5, 0.1)));
    emit(0, 'ENDTAB');
    emit(0, 'TABLE'); emit(2, 'LAYER'); emit(70, 6);
    const layerDefs = [
      ['0', 7, 'CONTINUOUS'],
      ['SECTION_GROUND', 7, 'CONTINUOUS'],
      ['WATER_LEVEL', 5, 'CONTINUOUS'],
      ['CRITICAL_LEVEL', 1, 'DASHED'],
      ['LEVEE_REQ', 3, 'DASHED'],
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

    // 지반선
    for (let i = 0; i < g.points.length - 1; i++) {
      const a = g.points[i], b = g.points[i + 1];
      line('SECTION_GROUND', a[0], a[1], b[0], b[1]);
    }

    // 등류수위선
    if (H0 !== null) {
      const runs = wetRuns(g.points, H0);
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i];
        const xa = r[0][0], xb = r[r.length - 1][0];
        if (Math.abs(xb - xa) > 1e-6) line('WATER_LEVEL', xa, H0, xb, H0);
      }
      text(g.xMin + xPad + th * 0.2, H0 + th * 0.25, th, 'H0 NORMAL WATER LEVEL EL=' + dxfNum(H0) + ' m');
    }

    // 한계수위선
    if (Hc !== null) {
      const runsC = wetRuns(g.points, Hc);
      for (let i = 0; i < runsC.length; i++) {
        const r = runsC[i];
        const xa = r[0][0], xb = r[r.length - 1][0];
        if (Math.abs(xb - xa) > 1e-6) line('CRITICAL_LEVEL', xa, Hc, xb, Hc);
      }
      text(g.xMin + xPad + th * 0.2, Hc - th * 1.35, th, 'Hc CRITICAL LEVEL EL=' + dxfNum(Hc) + ' m');
    }

    // 필요 제방 마루선
    if (req !== null) {
      line('LEVEE_REQ', g.xMin, req, g.xMax, req);
      text(g.xMin + spanX * 0.50, req + th * 0.25, th,
        'REQUIRED LEVEE CREST EL=' + dxfNum(req) + ' m (FREEBOARD ' + dxfNum(result.freeboard.value) + ' m)');
      // 좌·우안 마루에서 필요 마루표고까지의 부족/여유 표시(수직선)
      const sides = [['LEFT', result.levee.left], ['RIGHT', result.levee.right]];
      for (let i = 0; i < sides.length; i++) {
        const sd = sides[i][1];
        if (!sd || !sd.exists) continue;
        if (sd.crestEl < req) {
          line('LEVEE_REQ', sd.crestX, sd.crestEl, sd.crestX, req);
        }
      }
    }

    // 라벨
    text(g.xMin + xPad, extMaxY - th * 1.5, th * 1.15,
      'RIVER STUDIO SECTION CALC  Q=' + dxfNum(result.inputs.Q) + ' m3/s  S=' + dxfNum(result.inputs.S) +
      '  METHOD=' + (result.inputs.method === 'eh' ? 'EINSTEIN-HORTON' : 'LOTTER/HEC-RAS'));
    if (result.hyd0) {
      const qSel = (result.inputs.method === 'eh') ? result.hyd0.Q_eh : result.hyd0.Q_lotter;
      text(g.xMin + xPad, extMaxY - th * 3.0, th,
        'H0=' + dxfNum(H0) + ' m  Hc=' + (Hc !== null ? dxfNum(Hc) : 'N/A') + ' m  A=' + dxfNum(result.hyd0.A) +
        ' m2  V=' + dxfNum(result.hyd0.A > 0 ? qSel / result.hyd0.A : 0) + ' m/s  Fr=' + dxfNum(result.Fr0) +
        '  tau=' + dxfNum(GAMMA_W * result.hyd0.R * result.inputs.S) + ' N/m2');
    } else {
      text(g.xMin + xPad, extMaxY - th * 3.0, th, 'WARNING: DESIGN Q EXCEEDS SECTION CAPACITY - H0 NOT FOUND IN SECTION');
    }
    const sideInfo = [
      ['LEFT LEVEE CREST', result.levee.left],
      ['RIGHT LEVEE CREST', result.levee.right]
    ];
    for (let i = 0; i < sideInfo.length; i++) {
      const name = sideInfo[i][0], sd = sideInfo[i][1];
      if (!sd || !sd.exists) continue;
      let verdict;
      if (sd.ok === null) verdict = 'N/A';
      else if (sd.ok) verdict = 'OK +' + dxfNum(sd.margin) + ' m';
      else verdict = 'SHORT ' + dxfNum(-sd.margin) + ' m';
      const label = name + ' EL=' + dxfNum(sd.crestEl) + ' m  ' + verdict;
      const estW = label.length * th * 0.62;
      let lx = (i === 0) ? (sd.crestX - estW * 0.1) : (sd.crestX - estW);
      lx = clamp(lx, g.xMin + xPad, g.xMax - estW - xPad);
      text(lx, sd.crestEl + th * 0.35, th, label);
    }
    text(g.xl - th * 2.3, extMinY + th * 1.5, th, 'XL=' + dxfNum(g.xl) + ' m');
    text(g.xr + th * 0.4, extMinY + th * 1.5, th, 'XR=' + dxfNum(g.xr) + ' m');

    emit(0, 'ENDSEC');
    emit(0, 'EOF');
    return lines.join('\n') + '\n';
  }

  /* ------------------------------------------------------------- exports */

  return {
    VERSION: VERSION,
    GRAVITY: GRAVITY,
    GAMMA_W: GAMMA_W,
    FREEBOARD_TABLE: FREEBOARD_TABLE,
    METHOD_LABELS: METHOD_LABELS,
    ZONE_LABELS: ZONE_LABELS,
    toNumber: toNumber,
    clamp: clamp,
    freeboardForQ: freeboardForQ,
    parseSlope: parseSlope,
    parseCoords: parseCoords,
    buildZones: buildZones,
    zoneProps: zoneProps,
    stageHydraulics: stageHydraulics,
    froude: froude,
    solveNormal: solveNormal,
    solveCritical: solveCritical,
    findCrests: findCrests,
    wetRuns: wetRuns,
    analyse: analyse,
    buildCSV: buildCSV,
    buildDXF: buildDXF
  };
});
