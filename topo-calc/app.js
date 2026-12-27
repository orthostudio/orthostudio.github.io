/* River Studio · 지형·경사·표고·단면 분석 (/topo-calc/)
 * 100% 브라우저 로컬 처리 — DXF 등고선 파싱 · 격자 경사·표고 분석 · 1:1 지형 단면 · PDF/CSV
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const TAU = Math.PI * 2;
  const DEG = 180 / Math.PI;

  const CLASSES = [
    { lo: 0, hi: 5, label: '0~5°', name: '평탄', color: '#22c55e' },
    { lo: 5, hi: 10, label: '5~10°', name: '완만', color: '#a3e635' },
    { lo: 10, hi: 15, label: '10~15°', name: '다소 완만', color: '#facc15' },
    { lo: 15, hi: 20, label: '15~20°', name: '보통', color: '#fb923c' },
    { lo: 20, hi: 25, label: '20~25°', name: '급', color: '#f87171' },
    { lo: 25, hi: Infinity, label: '25° 이상', name: '매우 급', color: '#dc2626' }
  ];

  const ELEV_STOPS = [
    [0.00, [30, 58, 138]],
    [0.16, [8, 105, 143]],
    [0.36, [6, 182, 212]],
    [0.56, [45, 212, 191]],
    [0.72, [163, 230, 53]],
    [0.85, [250, 204, 21]],
    [0.94, [249, 115, 22]],
    [1.00, [220, 38, 38]]
  ];

  const state = {
    fileName: '',
    parsed: null,
    layers: [],
    grid: 10,
    sheet: null,
    analysis: null,
    interp: null,
    view: null,
    baseElev: null,
    baseSlope: null,
    section: null,
    profile: null,
    pendingA: null,
    drag: null,
    sampleKey: null,
    analysisSeq: 0,
    lastPrinted: false
  };

  /* ============================================================ format helpers */
  function fmt(n, d) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '–';
    return Number(n).toLocaleString('ko-KR', { minimumFractionDigits: d === undefined ? 1 : d, maximumFractionDigits: d === undefined ? 1 : d });
  }
  function fmtInt(n) {
    if (!Number.isFinite(n)) return '–';
    return Math.round(n).toLocaleString('ko-KR');
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ============================================================ DXF parser */
  function parseDxf(text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    if (!src.trim()) return { ok: false, error: '파일 내용이 비어 있습니다.' };
    if (/^AutoCAD Binary DXF/i.test(src) || src.indexOf('AutoCAD Binary DXF') === 0) {
      return { ok: false, error: '바이너리 DXF는 지원하지 않습니다. AutoCAD에서 ASCII DXF(ZIP 아님)로 다시 내보내 주세요.' };
    }
    const raw = src.replace(/\r\n?/g, '\n').split('\n');
    let start = 0;
    while (start < raw.length && !/^-?\d+$/.test(raw[start].trim())) start++;
    const pairs = [];
    for (let k = start; k + 1 < raw.length; k += 2) {
      const c = parseInt(raw[k].trim(), 10);
      if (!Number.isFinite(c)) continue;
      pairs.push(c, raw[k + 1].trim());
    }
    if (!pairs.length) return { ok: false, error: 'DXF 그룹 코드를 읽지 못했습니다. ASCII DXF 파일인지 확인하세요.' };

    const features = [];
    const counts = { LINE: 0, LWPOLYLINE: 0, POLYLINE: 0, VERTEX: 0, POINT: 0 };
    const unsupported = {};
    let stats = { skipped: 0 };
    let poly = null; // { layer, z0, pts }

    function finalizeEntity(type, cp) {
      if (!type || !cp) return;
      if (!cp.length && (type === 'LINE' || type === 'LWPOLYLINE' || type === 'POINT')) return;
      let layer = '0';
      if (type === 'LINE') {
        const v = { x1: NaN, y1: NaN, z1: null, x2: NaN, y2: NaN, z2: null, elev: null, got10: false, got11: false };
        for (let n = 0; n < cp.length; n += 2) {
          const c = cp[n], val = cp[n + 1];
          if (c === 8) layer = val || '0';
          else if (c === 10 && !v.got10) { v.x1 = parseFloat(val); v.got10 = true; }
          else if (c === 20 && v.got10 && isNaN(v.y1)) v.y1 = parseFloat(val);
          else if (c === 30 && v.got10 && v.z1 === null) v.z1 = parseFloat(val);
          else if (c === 11 && !v.got11) { v.x2 = parseFloat(val); v.got11 = true; }
          else if (c === 21 && v.got11 && isNaN(v.y2)) v.y2 = parseFloat(val);
          else if (c === 31 && v.got11 && v.z2 === null) v.z2 = parseFloat(val);
          else if (c === 38 && v.elev === null) v.elev = parseFloat(val);
        }
        if (!Number.isFinite(v.x1) || !Number.isFinite(v.y1) || !Number.isFinite(v.x2) || !Number.isFinite(v.y2)) { stats.skipped++; return; }
        const e = Number.isFinite(v.elev) ? v.elev : 0;
        const z1 = Number.isFinite(v.z1) ? v.z1 : e;
        const z2 = Number.isFinite(v.z2) ? v.z2 : e;
        if (Math.abs(v.x2 - v.x1) < 1e-9 && Math.abs(v.y2 - v.y1) < 1e-9) { stats.skipped++; return; }
        features.push({ type: 'LINE', layer, pts: [[v.x1, v.y1, z1], [v.x2, v.y2, z2]], closed: false });
        counts.LINE++;
      } else if (type === 'LWPOLYLINE') {
        let flags = 0, elev = 0, elevSet = false;
        let curV = null;
        const verts = [];
        for (let n = 0; n < cp.length; n += 2) {
          const c = cp[n], val = cp[n + 1];
          if (c === 8) layer = val || '0';
          else if (c === 70) flags = parseInt(val, 10) || 0;
          else if (c === 38) { elev = parseFloat(val); elevSet = true; }
          else if (c === 10) {
            if (curV) { if (Number.isFinite(curV.x) && Number.isFinite(curV.y)) verts.push(curV); }
            curV = { x: parseFloat(val), y: NaN, z: null };
          } else if (c === 20 && curV) curV.y = parseFloat(val);
          else if (c === 30 && curV) curV.z = parseFloat(val);
        }
        if (curV && Number.isFinite(curV.x) && Number.isFinite(curV.y)) verts.push(curV);
        if (verts.length < 2) { stats.skipped++; return; }
        const zDef = elevSet && Number.isFinite(elev) ? elev : 0;
        const pts = verts.map((p) => [p.x, p.y, Number.isFinite(p.z) ? p.z : zDef]);
        features.push({ type: 'LWPOLYLINE', layer, pts, closed: !!(flags & 1) });
        counts.LWPOLYLINE++;
      } else if (type === 'POINT') {
        let x = NaN, y = NaN, z = null, elev = null;
        for (let n = 0; n < cp.length; n += 2) {
          const c = cp[n], val = cp[n + 1];
          if (c === 8) layer = val || '0';
          else if (c === 10 && isNaN(x)) x = parseFloat(val);
          else if (c === 20 && isNaN(y)) y = parseFloat(val);
          else if (c === 30 && z === null) z = parseFloat(val);
          else if (c === 38 && elev === null) elev = parseFloat(val);
        }
        if (!Number.isFinite(x) || !Number.isFinite(y)) { stats.skipped++; return; }
        const zz = Number.isFinite(z) ? z : (Number.isFinite(elev) ? elev : 0);
        features.push({ type: 'POINT', layer, pts: [[x, y, zz]], closed: false });
        counts.POINT++;
      } else if (type === 'POLYLINE') {
        let flags = 0, elev = null;
        for (let n = 0; n < cp.length; n += 2) {
          const c = cp[n], val = cp[n + 1];
          if (c === 8) layer = val || '0';
          else if (c === 70) flags = parseInt(val, 10) || 0;
          else if (c === 30) { const t = parseFloat(val); if (Number.isFinite(t)) elev = t; }
          else if (c === 38) { const t = parseFloat(val); if (Number.isFinite(t)) elev = t; }
        }
        poly = { layer, flags, elev: elev === null ? 0 : elev, pts: [] };
      } else if (type === 'VERTEX') {
        if (poly) {
          let x = NaN, y = NaN, z = null;
          for (let n = 0; n < cp.length; n += 2) {
            const c = cp[n], val = cp[n + 1];
            if (c === 10 && isNaN(x)) x = parseFloat(val);
            else if (c === 20 && isNaN(y)) y = parseFloat(val);
            else if (c === 30 && z === null) z = parseFloat(val);
          }
          if (Number.isFinite(x) && Number.isFinite(y)) {
            poly.pts.push([x, y, Number.isFinite(z) ? z : poly.elev]);
            counts.VERTEX++;
          }
        }
      } else if (type === 'SEQEND') {
        if (poly && poly.pts.length >= 2) {
          features.push({ type: 'POLYLINE', layer: poly.layer, pts: poly.pts, closed: !!(poly.flags & 1) });
          counts.POLYLINE++;
        } else if (poly) {
          stats.skipped++;
        }
        poly = null;
      } else {
        if (type !== 'SECTION' && type !== 'ENDSEC' && type !== 'EOF') unsupported[type] = (unsupported[type] || 0) + 1;
      }
    }

    let sec = null;
    let pendingSection = false;
    let curType = null;
    let curPairs = null;
    for (let n = 0; n < pairs.length; n += 2) {
      const code = pairs[n], val = pairs[n + 1];
      if (code === 0) {
        const t = String(val).toUpperCase();
        if (t === 'SECTION') {
          if (curType) { finalizeEntity(curType, curPairs); curType = null; curPairs = null; }
          pendingSection = true;
          sec = null;
          continue;
        }
        if (t === 'ENDSEC') {
          if (curType) { finalizeEntity(curType, curPairs); curType = null; curPairs = null; }
          if (poly) poly = null;
          sec = null;
          continue;
        }
        if (t === 'EOF') break;
        if (pendingSection) { sec = t; pendingSection = false; curType = null; curPairs = null; continue; }
        if (sec !== 'ENTITIES') { curType = null; curPairs = null; continue; }
        if (curType) finalizeEntity(curType, curPairs);
        curType = t;
        curPairs = [];
        continue;
      }
      if (pendingSection && code === 2) { sec = String(val).toUpperCase(); pendingSection = false; continue; }
      if (sec === 'ENTITIES' && curType) curPairs.push(code, val);
    }
    if (curType) finalizeEntity(curType, curPairs);

    if (!features.length) {
      const hint = Object.keys(unsupported).length
        ? ' (읽은 엔티티: ' + Object.keys(unsupported).slice(0, 6).join(', ') + ')'
        : '';
      return { ok: false, error: 'LINE · LWPOLYLINE · POLYLINE · POINT 엔티티를 찾지 못했습니다.' + hint + ' ENTITIES 섹션에 등고선이 있는 ASCII DXF인지 확인하세요.' };
    }
    return { ok: true, features, counts, unsupported, skipped: stats.skipped };
  }

  function deriveLayers(features) {
    const map = new Map();
    for (const f of features) {
      let L = map.get(f.layer);
      if (!L) { L = { name: f.layer, count: 0, points: 0, zMin: Infinity, zMax: -Infinity, types: {} }; map.set(f.layer, L); }
      L.count++;
      L.points += f.pts.length;
      L.types[f.type] = (L.types[f.type] || 0) + 1;
      for (const p of f.pts) {
        const z = p[2];
        if (z < L.zMin) L.zMin = z;
        if (z > L.zMax) L.zMax = z;
      }
    }
    const arr = Array.from(map.values());
    arr.forEach((L) => {
      L.zeroOnly = Math.abs(L.zMin) < 0.01 && Math.abs(L.zMax) < 0.01;
      L.varying = (L.zMax - L.zMin) > 0.25;
      L.enabled = !L.zeroOnly;
    });
    if (!arr.some((L) => L.enabled)) arr.forEach((L) => { L.enabled = true; });
    arr.sort((a, b) => (Number(b.enabled) - Number(a.enabled)) || (Number(b.varying) - Number(a.varying)) || (b.count - a.count) || a.name.localeCompare(b.name));
    return arr;
  }

  /* ============================================================ 도엽번호 → 원점/EPSG */
  const ZONE_TABLE = {
    '4': { origin: '서부원점', cm: '125°E', epsg: 'EPSG:5185', short: '서부' },
    '5': { origin: '서부원점', cm: '125°E', epsg: 'EPSG:5185', short: '서부' },
    '6': { origin: '중부원점', cm: '127°E', epsg: 'EPSG:5186', short: '중부' },
    '7': { origin: '중부원점', cm: '127°E', epsg: 'EPSG:5186', short: '중부' },
    '8': { origin: '동부원점', cm: '129°E', epsg: 'EPSG:5187', short: '동부' },
    '9': { origin: '동부원점', cm: '129°E', epsg: 'EPSG:5187', short: '동부' },
    '0': { origin: '동해원점', cm: '131°E', epsg: 'EPSG:5188', short: '동해' },
    '1': { origin: '동해원점', cm: '131°E', epsg: 'EPSG:5188', short: '동해' }
  };

  function detectSheet(nameOrText) {
    const s = String(nameOrText || '');
    const m = s.match(/(?:^|[^0-9])(\d{8,9})(?=[^0-9]|$)/);
    if (!m) return null;
    let code = m[1];
    if (code.length === 9) code = code.slice(0, 8);
    const digit = code.charAt(2);
    const z = ZONE_TABLE[digit];
    return {
      code,
      digit,
      known: !!z,
      origin: z ? z.origin : null,
      cm: z ? z.cm : null,
      epsg: z ? z.epsg : null,
      zone: z ? z.short : null,
      fromFile: true
    };
  }

  function sheetInfoForCode(codeRaw, fromFile) {
    const code = String(codeRaw || '').replace(/[^0-9]/g, '');
    if (code.length < 3) return null;
    const digits = code.length >= 8 ? code.slice(0, 8) : code;
    const digit = digits.charAt(2);
    const z = ZONE_TABLE[digit];
    return {
      code: digits, digit, known: !!z,
      origin: z ? z.origin : null, cm: z ? z.cm : null, epsg: z ? z.epsg : null, zone: z ? z.short : null,
      fromFile: !!fromFile
    };
  }

  function renderSheetResult(info, fileName) {
    const box = $('sheetResult');
    if (!box) return;
    if (!info) {
      box.innerHTML = '<span class="muted">파일명에서 8자리 도엽번호를 찾지 못했습니다. 아래에 도엽번호를 직접 입력해 원점을 확인하세요.</span>';
      state.sheetText = '도엽번호 없음 (직접 입력 필요)';
      return;
    }
    if (!info.known) {
      box.innerHTML = '도엽번호 <strong>' + esc(info.code) + '</strong> — 3번째 자리 <strong>' + esc(info.digit) + '</strong>은 대한민국 경도대(124~131°E) 밖이라 원점을 판별할 수 없습니다.';
      state.sheetText = '도엽번호 ' + info.code + ' → 판별 불가';
      return;
    }
    box.innerHTML =
      '<div><strong>도엽번호 ' + esc(info.code) + '</strong>' + (info.fromFile ? ' (파일명에서 감지)' : ' (직접 입력)') + '</div>' +
      '<div>3번째 숫자 <strong>' + esc(info.digit) + '</strong> → <strong>' + esc(info.origin) + '</strong> (' + esc(info.cm) + ') <span class="epsg">' + esc(info.epsg) + '</span> 권장</div>' +
      '<div class="muted" style="font-size:12px;margin-top:4px">DXF 자체에는 좌표계 정보가 없습니다. 국토정보플랫폼 1:5,000 도엽번호의 3번째 숫자가 좌측 경도의 끝자리입니다 — 4·5 서부(5185) · 6·7 중부(5186) · 8·9 동부(5187) · 0·1 동해(5188).</div>';
    state.sheetText = '도엽번호 ' + info.code + ' → ' + info.origin + ' (' + info.cm + ') · ' + info.epsg + ' 권장';
  }

  /* ============================================================ sample DXF (내장 예시 2종) */
  const SAMPLE_DEFS = {
    gentle: {
      key: 'gentle', label: '완만한 구릉 유역', filename: '34606097_완만한_구릉_등고선.dxf',
      W: 1100, H: 850, E0: 201000, N0: 455000, step: 5, interval: 5,
      zf: function (u, v) {
        return 85 + 68 * Math.exp(-0.5 * (((u - 330) / 210) ** 2 + ((v - 610) / 210) ** 2))
          + 44 * Math.exp(-0.5 * (((u - 790) / 180) ** 2 + ((v - 240) / 180) ** 2))
          + 0.028 * u + 0.032 * v + 3.0 * Math.sin(u / 140) * Math.cos(v / 130);
      }
    },
    steep: {
      key: 'steep', label: '급경사 계곡 유역', filename: '35808124_급경사_계곡_등고선.dxf',
      W: 900, H: 1100, E0: 185000, N0: 350000, step: 5, interval: 5,
      zf: function (u, v) {
        const d = Math.abs(u - (450 + 80 * Math.sin(v / 230)));
        return 110 + 0.30 * d + 0.11 * Math.max(d - 170, 0) + 0.04 * v + 4.0 * Math.sin(v / 95 + 0.6) * Math.sin(u / 60);
      }
    }
  };

  function chainSegments(segs, tol) {
    if (!segs.length) return [];
    const key = (p) => Math.round(p[0] / tol) + ',' + Math.round(p[1] / tol);
    const map = new Map();
    for (let i = 0; i < segs.length; i++) {
      for (const p of segs[i]) {
        const k = key(p);
        let list = map.get(k);
        if (!list) { list = []; map.set(k, list); }
        list.push(i);
      }
    }
    const used = new Uint8Array(segs.length);
    const chains = [];
    function extend(pts, fromEnd) {
      for (let guard = 0; guard < 100000; guard++) {
        const endPt = fromEnd ? pts[pts.length - 1] : pts[0];
        const k = key(endPt);
        const list = map.get(k);
        let found = -1;
        if (list) for (let n = 0; n < list.length; n++) { if (!used[list[n]]) { found = list[n]; break; } }
        if (found < 0) break;
        used[found] = 1;
        const s = segs[found];
        const next = key(s[0]) === k ? s[1] : s[0];
        if (fromEnd) pts.push(next); else pts.unshift(next);
      }
    }
    for (let s0 = 0; s0 < segs.length; s0++) {
      if (used[s0]) continue;
      used[s0] = 1;
      const pts = [segs[s0][0], segs[s0][1]];
      extend(pts, true);
      extend(pts, false);
      let closed = false;
      if (pts.length > 3 && key(pts[0]) === key(pts[pts.length - 1])) { pts.pop(); closed = true; }
      chains.push({ pts, closed });
    }
    return chains;
  }

  function genContours(cfg) {
    const W = cfg.W, H = cfg.H, step = cfg.step, interval = cfg.interval, zf = cfg.zf;
    const nx = Math.ceil(W / step), ny = Math.ceil(H / step);
    const stride = nx + 1;
    const Z = new Float32Array(stride * (ny + 1));
    let zmin = Infinity, zmax = -Infinity;
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const z = zf(i * step, j * step);
        Z[j * stride + i] = z;
        if (z < zmin) zmin = z;
        if (z > zmax) zmax = z;
      }
    }
    const levels = [];
    for (let L = Math.ceil((zmin + 1e-6) / interval) * interval; L < zmax; L += interval) levels.push(L);
    const out = [];
    for (let li = 0; li < levels.length; li++) {
      const L = levels[li];
      const segs = [];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const z00 = Z[j * stride + i], z10 = Z[j * stride + i + 1], z11 = Z[(j + 1) * stride + i + 1], z01 = Z[(j + 1) * stride + i];
          const idx = (z00 > L ? 1 : 0) | (z10 > L ? 2 : 0) | (z11 > L ? 4 : 0) | (z01 > L ? 8 : 0);
          if (idx === 0 || idx === 15) continue;
          const u0 = i * step, v0 = j * step;
          const P = {};
          if ((z00 > L) !== (z10 > L)) P.b = [u0 + step * (L - z00) / (z10 - z00), v0];
          if ((z10 > L) !== (z11 > L)) P.r = [u0 + step, v0 + step * (L - z10) / (z11 - z10)];
          if ((z01 > L) !== (z11 > L)) P.t = [u0 + step * (L - z01) / (z11 - z01), v0 + step];
          if ((z00 > L) !== (z01 > L)) P.l = [u0, v0 + step * (L - z00) / (z01 - z00)];
          const keys = Object.keys(P);
          if (keys.length === 2) segs.push([P[keys[0]], P[keys[1]]]);
          else if (keys.length === 4) {
            const zc = (z00 + z10 + z11 + z01) / 4;
            if ((zc > L) === (z00 > L)) segs.push([P.b, P.l], [P.r, P.t]);
            else segs.push([P.b, P.r], [P.t, P.l]);
          }
        }
      }
      const chains = chainSegments(segs, 0.03);
      for (const ch of chains) if (ch.pts.length >= 2) out.push({ z: L, pts: ch.pts, closed: ch.closed });
    }
    return out;
  }

  function makeSampleDxf(kind) {
    const cfg = SAMPLE_DEFS[kind];
    const contours = genContours(cfg);
    const lines = [];
    const P = (s) => lines.push(s);
    P('0'); P('SECTION'); P('2'); P('ENTITIES');
    for (const c of contours) {
      const isIndex = Math.abs(c.z / 25 - Math.round(c.z / 25)) < 1e-6;
      const layer = isIndex ? 'F0017122_계곡선' : 'F0017111_주곡선';
      P('0'); P('LWPOLYLINE'); P('8'); P(layer); P('90'); P(String(c.pts.length)); P('70'); P(c.closed ? '1' : '0');
      P('38'); P(c.z.toFixed(2));
      for (const p of c.pts) {
        P('10'); P((cfg.E0 + p[0]).toFixed(2));
        P('20'); P((cfg.N0 + p[1]).toFixed(2));
      }
    }
    // spot heights (POINT, code 30 = Z)
    for (let sy = 1; sy <= 4; sy++) {
      for (let sx = 1; sx <= 3; sx++) {
        const u = cfg.W * sx / 4, v = cfg.H * sy / 5;
        P('0'); P('POINT'); P('8'); P('F0010000_표고점');
        P('10'); P((cfg.E0 + u).toFixed(2));
        P('20'); P((cfg.N0 + v).toFixed(2));
        P('30'); P(cfg.zf(u, v).toFixed(2));
      }
    }
    P('0'); P('ENDSEC'); P('0'); P('EOF');
    return { filename: cfg.filename, text: lines.join('\n'), cfg };
  }

  /* ============================================================ IDW interpolator */
  function buildInterpolator(features, gridSize, bbox) {
    const h = Math.max(gridSize * 2, 12);
    const resample = Math.max(1, Math.min(gridSize / 2, 4));
    const buckets = new Map();
    const feats = [];
    let pointCount = 0;

    function put(px, py, pz, fid) {
      const kx = Math.floor((px - bbox.minX) / h), ky = Math.floor((py - bbox.minY) / h);
      const key = kx + ',' + ky;
      let b = buckets.get(key);
      if (!b) { b = []; buckets.set(key, b); }
      b.push([px, py, pz, fid]);
      pointCount++;
    }

    features.forEach((f, fid) => {
      const samples = [];
      const pts = f.pts;
      if (pts.length === 1) {
        samples.push([pts[0][0], pts[0][1], pts[0][2]]);
      } else {
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (i > 0) {
            const q = pts[i - 1];
            const dx = p[0] - q[0], dy = p[1] - q[1];
            const d = Math.hypot(dx, dy);
            const nSub = Math.max(1, Math.ceil(d / resample));
            for (let k = 1; k < nSub; k++) {
              const t = k / nSub;
              samples.push([q[0] + dx * t, q[1] + dy * t, q[2] + (p[2] - q[2]) * t]);
            }
          }
          samples.push([p[0], p[1], p[2]]);
        }
        if (f.closed && pts.length > 2) {
          const p = pts[pts.length - 1], q = pts[0];
          const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          const nSub = Math.max(1, Math.ceil(d / resample));
          for (let k = 1; k < nSub; k++) {
            const t = k / nSub;
            samples.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
          }
        }
      }
      feats.push(samples.length);
      for (let i = 0; i < samples.length; i++) put(samples[i][0], samples[i][1], samples[i][2], fid);
    });

    let featZMin = Infinity, featZMax = -Infinity;
    for (const f of features) for (const p of f.pts) { if (p[2] < featZMin) featZMin = p[2]; if (p[2] > featZMax) featZMax = p[2]; }

    const K = 12;
    function query(x, y) {
      const cx = Math.floor((x - bbox.minX) / h), cy = Math.floor((y - bbox.minY) / h);
      const found = new Map();
      function scan(ix, iy) {
        const b = buckets.get(ix + ',' + iy);
        if (!b) return;
        for (let k = 0; k < b.length; k++) {
          const p = b[k];
          const dx = p[0] - x, dy = p[1] - y;
          const d2 = dx * dx + dy * dy;
          const cur = found.get(p[3]);
          if (!cur || d2 < cur.d2) found.set(p[3], { d2: d2, z: p[2], px: p[0], py: p[1] });
        }
      }
      const maxRing = 40;
      for (let r = 0; r <= maxRing; r++) {
        if (r === 0) scan(cx, cy);
        else {
          for (let dx = -r; dx <= r; dx++) { scan(cx + dx, cy - r); scan(cx + dx, cy + r); }
          for (let dy = -r + 1; dy <= r - 1; dy++) { scan(cx - r, cy + dy); scan(cx + r, cy + dy); }
        }
        if (found.size >= K) {
          const vals = Array.from(found.values());
          vals.sort((a, b) => a.d2 - b.d2);
          const kth = vals[Math.min(K, vals.length) - 1].d2;
          const lower = (r * h) * (r * h);
          if (lower >= kth) break;
        }
      }
      if (!found.size) return null;
      const arr = Array.from(found.entries()).map((e) => ({ d2: e[1].d2, z: e[1].z, px: e[1].px, py: e[1].py }));
      arr.sort((a, b) => a.d2 - b.d2);
      const m = Math.min(K, arr.length);
      if (arr[0].d2 < 1e-4) return arr[0].z;
      if (m < 3) {
        let sw = 0, sz = 0;
        for (let i = 0; i < m; i++) { const w = 1 / (arr[i].d2 + 1e-9); sw += w; sz += w * arr[i].z; }
        return sz / sw;
      }
      // 거리역가중(IDW) 국소평면: z = a + b·dx + c·dy (가중 최소제곱)
      let S0 = 0, Sx = 0, Sy = 0, Sxx = 0, Syy = 0, Sxy = 0, Sz = 0, Sxz = 0, Syz = 0;
      for (let i = 0; i < m; i++) {
        const p = arr[i];
        const w = 1 / (p.d2 + 1e-6);
        const dx = p.px - x, dy = p.py - y;
        S0 += w; Sx += w * dx; Sy += w * dy;
        Sxx += w * dx * dx; Syy += w * dy * dy; Sxy += w * dx * dy;
        Sz += w * p.z; Sxz += w * dx * p.z; Syz += w * dy * p.z;
      }
      // 기울기 항 릿지 정규화: 한 등고선만 가까워 국소평면이 기울어지는 것을 방지
      const mu = S0 * gridSize * gridSize;
      Sxx += mu; Syy += mu;
      const det = S0 * (Sxx * Syy - Sxy * Sxy) - Sx * (Sx * Syy - Sxy * Sy) + Sy * (Sx * Sxy - Sxx * Sy);
      if (Math.abs(det) < 1e-18) {
        return Sz / S0;
      }
      // Cramer's rule for (a, b, c)
      const detA = Sz * (Sxx * Syy - Sxy * Sxy) - Sx * (Sxz * Syy - Sxy * Syz) + Sy * (Sxz * Sxy - Sxx * Syz);
      let a = detA / det;
      if (!Number.isFinite(a)) return Sz / S0;
      const padZ = (featZMax - featZMin) * 0.35 + 1;
      if (a < featZMin - padZ) a = featZMin - padZ;
      if (a > featZMax + padZ) a = featZMax + padZ;
      return a;
    }
    return { query, pointCount, featureCount: features.length };
  }

  /* ============================================================ grid analysis */
  function elevColor(t) {
    t = clamp(t, 0, 1);
    for (let i = 1; i < ELEV_STOPS.length; i++) {
      if (t <= ELEV_STOPS[i][0]) {
        const a = ELEV_STOPS[i - 1], b = ELEV_STOPS[i];
        const f = (t - a[0]) / (b[0] - a[0] || 1);
        return [Math.round(a[1][0] + (b[1][0] - a[1][0]) * f), Math.round(a[1][1] + (b[1][1] - a[1][1]) * f), Math.round(a[1][2] + (b[1][2] - a[1][2]) * f)];
      }
    }
    return ELEV_STOPS[ELEV_STOPS.length - 1][1];
  }
  function hexRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function classIndex(deg) {
    for (let i = 0; i < CLASSES.length; i++) if (deg < CLASSES[i].hi) return i;
    return CLASSES.length - 1;
  }
  // 3×3 중앙값 필터 — 국소 평면 피팅 전환점에서 생기는 단일 격자 튐 제거
  function medianGrid(z, nx, ny) {
    const out = new Float32Array(z.length);
    const buf = new Float32Array(9);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let n = 0;
        for (let dj = -1; dj <= 1; dj++) {
          const jj = Math.min(ny - 1, Math.max(0, j + dj));
          for (let di = -1; di <= 1; di++) {
            const ii = Math.min(nx - 1, Math.max(0, i + di));
            buf[n++] = z[jj * nx + ii];
          }
        }
        // 9개 삽입 정렬
        for (let a = 1; a < 9; a++) { const v = buf[a]; let b = a - 1; while (b >= 0 && buf[b] > v) { buf[b + 1] = buf[b]; b--; } buf[b + 1] = v; }
        out[j * nx + i] = buf[4];
      }
    }
    return out;
  }
  // 3×3 이항 평활(가장자리는 복제) — 등고선 최근접 조합 전환에 따른 미세한 링 무늬 완화
  function smoothGrid(z, nx, ny) {
    const out = new Float32Array(z.length);
    for (let j = 0; j < ny; j++) {
      const j0 = j > 0 ? j - 1 : j, j1 = j < ny - 1 ? j + 1 : j;
      for (let i = 0; i < nx; i++) {
        const i0 = i > 0 ? i - 1 : i, i1 = i < nx - 1 ? i + 1 : i;
        out[j * nx + i] = (
          z[j0 * nx + i0] + 2 * z[j0 * nx + i] + z[j0 * nx + i1] +
          2 * z[j * nx + i0] + 4 * z[j * nx + i] + 2 * z[j * nx + i1] +
          z[j1 * nx + i0] + 2 * z[j1 * nx + i] + z[j1 * nx + i1]
        ) / 16;
      }
    }
    return out;
  }

  function runAnalysis(opts) {
    opts = opts || {};
    const feats = state.parsed ? state.parsed.features.filter((f) => f.enabled) : [];
    if (!feats.length) { showAlert('분석할 레이어를 하나 이상 선택하세요.'); return false; }
    let fzMin = Infinity, fzMax = -Infinity;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const f of feats) {
      for (const p of f.pts) {
        if (p[2] < fzMin) fzMin = p[2];
        if (p[2] > fzMax) fzMax = p[2];
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
    if (!(maxX > minX) || !(maxY > minY)) { showAlert('좌표 범위가 0입니다. 등고선 DXF인지 확인하세요.'); return false; }
    if (!(fzMax - fzMin > 0.05)) {
      showAlert('선택한 레이어의 표고(Z) 값이 모두 같아 경사·단면을 계산할 수 없습니다. 3D 등고선(LWPOLYLINE elevation 또는 Z값)이 들어 있는 레이어를 선택하세요.');
      return false;
    }
    hideAlert();
    const bbox = { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
    const bw = maxX - minX, bh = maxY - minY;

    let g = state.grid;
    let nx = Math.ceil(bw / g), ny = Math.ceil(bh / g);
    let note = '';
    if (nx * ny > 100000) {
      const factor = Math.sqrt((nx * ny) / 100000);
      const candidates = [5, 10, 20, 25, 50, 100, 200];
      let gEff = candidates.find((c) => c >= g * factor) || Math.ceil((g * factor) / 50) * 50;
      note = '영역이 넓어 격자 간격을 ' + g + 'm → ' + gEff + 'm로 자동 조정했습니다(셀 수 상한 100,000).';
      g = gEff;
      nx = Math.ceil(bw / g); ny = Math.ceil(bh / g);
    }

    const interp = buildInterpolator(feats, g, bbox);
    const N = nx * ny;
    const z = new Float32Array(N);
    let validCount = 0, zsum = 0;
    for (let j = 0; j < ny; j++) {
      const y = minY + (j + 0.5) * g;
      for (let i = 0; i < nx; i++) {
        const x = minX + (i + 0.5) * g;
        const v = interp.query(x, y);
        if (v === null || !Number.isFinite(v)) { z[j * nx + i] = NaN; }
        else { z[j * nx + i] = v; validCount++; zsum += v; }
      }
    }
    if (!validCount) { showAlert('격자 표고를 보간하지 못했습니다. 등고선 좌표를 확인하세요.'); return false; }
    const zFill = zsum / validCount;
    for (let k = 0; k < N; k++) if (isNaN(z[k])) z[k] = zFill;
    const zSmooth = smoothGrid(medianGrid(smoothGrid(smoothGrid(z, nx, ny), nx, ny), nx, ny), nx, ny);
    z.set(zSmooth);

    const slopeDeg = new Float32Array(N);
    const slopePct = new Float32Array(N);
    const cls = new Uint8Array(N);
    const clsCount = new Array(CLASSES.length).fill(0);
    let zMin = Infinity, zMax = -Infinity, sumZ = 0, sumDeg = 0, maxDeg = 0, maxPct = 0;
    for (let j = 0; j < ny; j++) {
      const j0 = j > 0 ? j - 1 : j, j1 = j < ny - 1 ? j + 1 : j;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const zc = z[k];
        if (zc < zMin) zMin = zc;
        if (zc > zMax) zMax = zc;
        sumZ += zc;
        const i0 = i > 0 ? i - 1 : i, i1 = i < nx - 1 ? i + 1 : i;
        const dzdx = (z[j * nx + i1] - z[j * nx + i0]) / ((i1 - i0) * g);
        const dzdy = (z[j1 * nx + i] - z[j0 * nx + i]) / ((j1 - j0) * g);
        const tan = Math.hypot(dzdx, dzdy);
        const deg = Math.atan(tan) * DEG;
        const pct = tan * 100;
        slopeDeg[k] = deg; slopePct[k] = pct;
        const ci = classIndex(deg);
        cls[k] = ci; clsCount[ci]++;
        sumDeg += deg;
        if (deg > maxDeg) { maxDeg = deg; maxPct = pct; }
      }
    }
    const meanDeg = sumDeg / N;
    const meanPct = Math.tan(meanDeg / DEG) * 100;
    const cellArea = g * g;
    const totalArea = N * cellArea;

    // extent (cells cover ceil size)
    const extent = { minX: minX, minY: minY, maxX: minX + nx * g, maxY: minY + ny * g };
    const view = fitView(extent.maxX - extent.minX, extent.maxY - extent.minY, 1100, 740, 26);
    view.minX = extent.minX; view.minY = extent.minY; view.maxX = extent.maxX; view.maxY = extent.maxY;

    const a = {
      bbox, extent, gridSize: g, requestedGrid: state.grid, nx, ny, N,
      z, slopeDeg, slopePct, cls, clsCount,
      cellArea, totalArea,
      zMin, zMax, zMean: sumZ / N, contourZMin: fzMin, contourZMax: fzMax,
      meanDeg, meanPct, maxDeg, maxPct,
      stats: { meanDeg, meanPct, maxDeg, maxPct, zMin, zMax, zMean: sumZ / N, totalArea, cells: N },
      features: feats, gridNote: note,
      interpPointCount: interp.pointCount
    };

    state.analysis = a;
    state.interp = interp;
    state.view = view;
    state.baseElev = buildBaseMap('elev');
    state.baseSlope = buildBaseMap('slope');

    renderPlanTo($('elevCanvas'), 'elev');
    renderPlanTo($('slopeCanvas'), 'slope');
    renderStats();
    renderClassTable();
    renderLegends();
    renderMapMeta();
    if (note) showAlert(note, 'warn'); else hideAlert();

    if (state.section) {
      const s = state.section;
      state.profile = computeProfile(s.a, s.b);
      drawProfile($('profileCanvas'), state.profile);
      renderProfileUI();
    } else {
      drawProfilePlaceholder($('profileCanvas'), '표고도 위에서 시점 A와 종점 B를 클릭(또는 드래그)하면 1:1 단면도가 여기에 그려집니다.');
      renderProfileEmptyUI();
    }
    state.analysisSeq++;
    document.body.dataset.ready = '1';
    document.body.dataset.cells = String(N);
    return true;
  }

  function fitView(worldW, worldH, maxW, maxH, pad) {
    let W, H;
    const aspect = worldW / worldH;
    if (aspect >= maxW / maxH) { W = maxW; H = Math.round(maxW / aspect); if (H < 340) H = 340; }
    else { H = maxH; W = Math.round(maxH * aspect); if (W < 420) W = 420; }
    const s = Math.min((W - 2 * pad) / worldW, (H - 2 * pad) / worldH);
    const x0 = (W - worldW * s) / 2;
    const y0 = (H - worldH * s) / 2;
    return { W, H, s, x0, y0, worldW, worldH, pad };
  }
  function w2p(v, x, y) {
    return [v.x0 + (x - v.minX) * v.s, v.y0 + (v.maxY - y) * v.s];
  }
  function p2w(v, px, py) {
    return { x: v.minX + (px - v.x0) / v.s, y: v.maxY - (py - v.y0) / v.s };
  }

  /* ============================================================ map rendering */
  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function buildBaseMap(mode) {
    const a = state.analysis, v = state.view;
    const canvas = document.createElement('canvas');
    canvas.width = v.W; canvas.height = v.H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#081320';
    ctx.fillRect(0, 0, v.W, v.H);

    const small = document.createElement('canvas');
    small.width = a.nx; small.height = a.ny;
    const sctx = small.getContext('2d');
    const img = sctx.createImageData(a.nx, a.ny);
    const zr = (a.zMax - a.zMin) || 1;
    for (let j = 0; j < a.ny; j++) {
      for (let i = 0; i < a.nx; i++) {
        const k = j * a.nx + i;
        const rgb = mode === 'elev' ? elevColor((a.z[k] - a.zMin) / zr) : hexRgb(CLASSES[a.cls[k]].color);
        const p = ((a.ny - 1 - j) * a.nx + i) * 4;
        img.data[p] = rgb[0]; img.data[p + 1] = rgb[1]; img.data[p + 2] = rgb[2]; img.data[p + 3] = 255;
      }
    }
    sctx.putImageData(img, 0, 0);

    const px0 = v.x0, py0 = v.y0, pw = v.worldW * v.s, ph = v.worldH * v.s;
    ctx.imageSmoothingEnabled = mode === 'elev';
    ctx.drawImage(small, 0, 0, a.nx, a.ny, px0, py0, pw, ph);
    ctx.imageSmoothingEnabled = true;

    drawContours(ctx, mode);
    drawMapChrome(ctx, mode);
    return canvas;
  }

  function drawContours(ctx, mode) {
    const a = state.analysis, v = state.view;
    const minor = new Path2D(), index = new Path2D(), points = [];
    for (const f of a.features) {
      if (f.pts.length === 1) { points.push(f.pts[0]); continue; }
      const isIdx = Math.abs(f.z - Math.round(f.z)) < 1e-6 && Math.abs(Math.round(f.z) / 10 - Math.round(Math.round(f.z) / 10)) < 1e-6;
      const p = isIdx ? index : minor;
      const first = w2p(v, f.pts[0][0], f.pts[0][1]);
      p.moveTo(first[0], first[1]);
      for (let k = 1; k < f.pts.length; k++) {
        const q = w2p(v, f.pts[k][0], f.pts[k][1]);
        p.lineTo(q[0], q[1]);
      }
      if (f.closed) p.closePath();
    }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = mode === 'elev' ? 'rgba(226,240,255,.30)' : 'rgba(255,255,255,.22)';
    ctx.lineWidth = 0.9;
    ctx.stroke(minor);
    ctx.strokeStyle = mode === 'elev' ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.42)';
    ctx.lineWidth = 1.5;
    ctx.stroke(index);
    if (points.length) {
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.strokeStyle = 'rgba(6,16,28,.9)';
      ctx.lineWidth = 1;
      for (const pt of points) {
        const q = w2p(v, pt[0], pt[1]);
        ctx.beginPath(); ctx.arc(q[0], q[1], 2.4, 0, TAU); ctx.fill(); ctx.stroke();
      }
    }
  }

  function niceLength(raw) {
    if (!(raw > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const c = [1, 2, 5, 10].map((k) => k * p);
    let best = c[0];
    for (const k of c) if (Math.abs(k - raw) < Math.abs(best - raw)) best = k;
    return best;
  }

  function drawMapChrome(ctx, mode) {
    const v = state.view;
    // border
    ctx.strokeStyle = 'rgba(125,180,230,.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(v.x0 + 0.5, v.y0 + 0.5, v.worldW * v.s - 1, v.worldH * v.s - 1);

    // scale bar (bottom-left)
    const targetM = (v.W * 0.16) / v.s;
    const lenM = niceLength(targetM);
    const lenPx = lenM * v.s;
    const bx = v.x0 + v.worldW * v.s - lenPx - 14, by = v.y0 + v.worldH * v.s - 14;
    ctx.save();
    ctx.fillStyle = 'rgba(5,13,24,.74)';
    roundRectPath(ctx, bx - 8, by - 26, lenPx + 16, 32, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(226,240,255,.9)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(bx, by - 8); ctx.lineTo(bx, by - 3); ctx.lineTo(bx + lenPx, by - 3); ctx.lineTo(bx + lenPx, by - 8); ctx.stroke();
    ctx.fillStyle = '#e2f0ff';
    ctx.font = '600 11px Arial, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(lenM >= 1000 ? (lenM / 1000) + ' km' : lenM + ' m', bx, by - 11);
    ctx.restore();

    // north arrow (top-right)
    const nx = v.x0 + v.worldW * v.s - 26, ny = v.y0 + 26;
    ctx.save();
    ctx.fillStyle = 'rgba(5,13,24,.74)';
    ctx.beginPath(); ctx.arc(nx, ny, 17, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(125,180,230,.55)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#22d3ee';
    ctx.beginPath(); ctx.moveTo(nx, ny - 10); ctx.lineTo(nx + 4.5, ny + 2); ctx.lineTo(nx, ny - 0.5); ctx.lineTo(nx - 4.5, ny + 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e2f0ff'; ctx.font = '700 9px Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 8);
    ctx.restore();

    // title chip (top-left)
    ctx.save();
    const label = mode === 'elev' ? '표고도 (등고 컬러맵)' : '경사도 (6구간)';
    ctx.font = '700 12px Arial, sans-serif';
    const tw = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(5,13,24,.74)';
    roundRectPath(ctx, v.x0 + 10, v.y0 + 10, tw, 24, 6); ctx.fill();
    ctx.fillStyle = mode === 'elev' ? '#a5f3fc' : '#fde68a';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, v.x0 + 19, v.y0 + 22.5);
    ctx.restore();
  }

  function renderPlanTo(canvas, mode) {
    if (!canvas || !state.analysis) return;
    const base = mode === 'elev' ? state.baseElev : state.baseSlope;
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(base, 0, 0);
    drawSectionOverlay(ctx);
  }

  function drawMarker(ctx, p, label) {
    ctx.save();
    ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, TAU);
    ctx.fillStyle = 'rgba(6,16,28,.92)'; ctx.fill();
    ctx.lineWidth = 2.4; ctx.strokeStyle = '#22d3ee'; ctx.stroke();
    ctx.fillStyle = '#e6fbff'; ctx.font = '700 11px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, p[0], p[1] + 0.5);
    ctx.restore();
  }

  function drawSectionOverlay(ctx) {
    const v = state.view;
    if (!v) return;
    let a = null, b = null, preview = false, single = null;
    if (state.drag) { a = state.drag.A; b = state.drag.B; preview = true; }
    else if (state.section) { a = state.section.a; b = state.section.b; preview = false; }
    else if (state.pendingA) single = state.pendingA;
    if (single) { drawMarker(ctx, w2p(v, single.x, single.y), 'A'); return; }
    if (!a || !b) return;
    const pa = w2p(v, a.x, a.y), pb = w2p(v, b.x, b.y);
    ctx.save();
    if (preview) ctx.setLineDash([8, 6]);
    ctx.strokeStyle = 'rgba(4,12,22,.78)';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    drawMarker(ctx, pa, 'A');
    drawMarker(ctx, pb, 'B');
  }

  /* ============================================================ stats / legends / table */
  function renderStats() {
    const a = state.analysis;
    $('statSlopeDeg').innerHTML = fmt(a.meanDeg, 2) + '<small>°</small>';
    $('statSlopePct').textContent = fmt(a.meanPct, 1) + ' %';
    $('statElevRange').textContent = fmt(a.zMin, 1) + ' ~ ' + fmt(a.zMax, 1) + ' m';
    $('statElevMean').textContent = '평균 ' + fmt(a.zMean, 1) + ' m';
    $('statMaxSlope').innerHTML = fmt(a.maxDeg, 1) + '<small>°</small> <span class="s">(' + fmt(a.maxPct, 1) + '%)</span>';
    $('statArea').innerHTML = fmtInt(a.totalArea) + '<small>㎡</small>';
    $('statAreaSub').textContent = '(' + fmt(a.totalArea / 10000, 1) + ' ha · ' + fmt(a.totalArea / 1e6, 3) + ' ㎢)';
    $('statGrid').textContent = '격자 ' + a.gridSize + 'm';
    $('statGridSub').textContent = a.nx + ' × ' + a.ny + ' = ' + fmtInt(a.N) + '셀';
  }

  function renderLegends() {
    const a = state.analysis;
    const stops = ELEV_STOPS.map((s) => 'rgb(' + s[1][0] + ',' + s[1][1] + ',' + s[1][2] + ') ' + Math.round(s[0] * 100) + '%').join(', ');
    $('elevLegendBar').style.background = 'linear-gradient(90deg, ' + stops + ')';
    $('elevLegendMin').textContent = fmt(a.zMin, 1) + ' m';
    $('elevLegendMid').textContent = fmt((a.zMin + a.zMax) / 2, 1) + ' m';
    $('elevLegendMax').textContent = fmt(a.zMax, 1) + ' m';
    $('slopeLegend').innerHTML = CLASSES.map((c) =>
      '<span><i style="background:' + c.color + '"></i>' + c.label + '</span>'
    ).join('');
  }

  function renderClassTable() {
    const a = state.analysis;
    const rows = CLASSES.map((c, i) => {
      const cnt = a.clsCount[i];
      const area = cnt * a.cellArea;
      const pct = (cnt / a.N) * 100;
      return '<tr><td><span class="sw" style="background:' + c.color + '"></span>' + c.label + '</td><td>' + c.name + '</td>' +
        '<td class="num">' + fmtInt(area) + '</td><td class="num">' + fmt(pct, 1) + '%</td>' +
        '<td style="width:26%"><div class="tp-bar"><i style="width:' + pct.toFixed(1) + '%;background:' + c.color + '"></i></div></td></tr>';
    }).join('');
    $('slopeTableBody').innerHTML = rows;
    $('slopeTableFoot').innerHTML = '<tr><td>합계</td><td>전체</td><td class="num">' + fmtInt(a.totalArea) + '</td><td class="num">100.0%</td><td></td></tr>';
  }

  function renderMapMeta() {
    const a = state.analysis;
    $('mapMeta').textContent = '영역 E ' + fmtInt(a.bbox.minX) + '–' + fmtInt(a.bbox.maxX) + ' m · N ' + fmtInt(a.bbox.minY) + '–' + fmtInt(a.bbox.maxY) + ' m · 격자 ' +
      a.gridSize + 'm · ' + a.nx + '×' + a.ny + ' = ' + fmtInt(a.N) + '셀 · 보간: 등고선 거리역가중(IDW) 국소평면(최근접 12개) · 경사: 3×3 격자 차분(Horn) · 격자 3×3 평활·중앙값 필터 적용';
  }

  /* ============================================================ profile */
  // 분석 격자 표고의 쌍선형 보간 — 표고도·경사도·단면이 같은 격자 표면을 사용하도록 일치시킨다
  function gridSample(x, y) {
    const a = state.analysis;
    const g = a.gridSize;
    const fx = (x - a.bbox.minX) / g - 0.5;
    const fy = (y - a.bbox.minY) / g - 0.5;
    const i0 = clamp(Math.floor(fx), 0, a.nx - 1), j0 = clamp(Math.floor(fy), 0, a.ny - 1);
    const i1 = Math.min(a.nx - 1, i0 + 1), j1 = Math.min(a.ny - 1, j0 + 1);
    const tx = clamp(fx - i0, 0, 1), ty = clamp(fy - j0, 0, 1);
    const z00 = a.z[j0 * a.nx + i0], z10 = a.z[j0 * a.nx + i1];
    const z01 = a.z[j1 * a.nx + i0], z11 = a.z[j1 * a.nx + i1];
    return (z00 * (1 - tx) + z10 * tx) * (1 - ty) + (z01 * (1 - tx) + z11 * tx) * ty;
  }

  function computeProfile(A, B) {
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (!(L > 0)) return null;
    const N = clamp(Math.ceil(L / 1.0), 60, 600);
    const ds = L / N;
    const zs = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      zs[i] = gridSample(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t);
    }
    // 격자 셀 경계의 미세한 방향 전환을 줄이기 위한 3점 평활(끝점 유지)
    if (N >= 4) {
      const sm = new Float64Array(N + 1);
      sm[0] = zs[0]; sm[N] = zs[N];
      for (let i = 1; i < N; i++) sm[i] = 0.25 * zs[i - 1] + 0.5 * zs[i] + 0.25 * zs[i + 1];
      for (let i = 0; i <= N; i++) zs[i] = sm[i];
    }
    let zMin = Infinity, zMax = -Infinity, sumAbs = 0, maxAbs = 0, maxIdx = 0;
    for (let i = 0; i <= N; i++) { if (zs[i] < zMin) zMin = zs[i]; if (zs[i] > zMax) zMax = zs[i]; }
    const slopePctArr = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) {
      const s = ((zs[i + 1] - zs[i]) / ds) * 100;
      slopePctArr[i] = s;
      const abs = Math.abs(s);
      sumAbs += abs;
      if (abs > maxAbs) { maxAbs = abs; maxIdx = i; }
    }
    slopePctArr[N] = slopePctArr[N - 1] || 0;
    const zStart = zs[0], zEnd = zs[N];
    const drop = zStart - zEnd;
    const absDrop = Math.abs(zEnd - zStart);
    const rawSlope = absDrop / L;
    // 등가경사(Laurenson 1962): S_e = [ ΣL_i / Σ(L_i/√S_i) ]², 등간격 10구간
    const M = 10;
    const sub = [];
    let denom = 0;
    for (let k = 0; k < M; k++) {
      const i0 = Math.round((k / M) * N), i1 = Math.round(((k + 1) / M) * N);
      const Li = L / M;
      const dH = zs[i1] - zs[i0];
      const Si = Math.abs(dH) / Li;
      const SiEff = Math.max(Si, 1e-5);
      sub.push({ Li: Li, dH: dH, S: Si });
      denom += Li / Math.sqrt(SiEff);
    }
    const eqSlope = Math.pow(L / denom, 2);
    return {
      A: { x: A.x, y: A.y }, B: { x: B.x, y: B.y },
      L, N, ds, zs, slopePctArr,
      zStart, zEnd, zMin, zMax, relief: zMax - zMin, drop, absDrop,
      overallPctSigned: ((zEnd - zStart) / L) * 100,
      overallPct: absDrop / L * 100,
      avgLocalPct: sumAbs / N,
      maxLocalPct: maxAbs, maxLocalIdx: maxIdx,
      rawSlope, eqSlope, sub
    };
  }

  function drawProfilePlaceholder(canvas, text) {
    const W = 1100, H = 240;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#081320'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(125,180,230,.35)'; ctx.setLineDash([7, 6]); ctx.lineWidth = 1.2;
    ctx.strokeRect(12.5, 12.5, W - 25, H - 25);
    ctx.setLineDash([]);
    ctx.fillStyle = '#7fa3bd'; ctx.font = '600 14px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, W / 2, H / 2);
  }

  function niceStep(range, maxTicks) {
    const raw = range / maxTicks;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const steps = [1, 2, 2.5, 5, 10].map((k) => k * p);
    for (const s of steps) if (range / s <= maxTicks) return s;
    return steps[steps.length - 1];
  }

  function drawProfile(canvas, prof) {
    if (!prof) return;
    const L = prof.L, zMin = prof.zMin, zMax = prof.zMax;
    const range = Math.max(zMax - zMin, 1e-6);
    const W = 1100;
    const left = 84, right = 34, top = 44, bottom = 48;
    const availW = W - left - right;
    const maxCurveH = 360;
    const pxPerM = Math.min(availW / L, maxCurveH / range);
    const curveW = L * pxPerM, curveH = range * pxPerM;
    const H = Math.round(Math.max(250, Math.min(600, curveH + top + bottom + 34)));
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#081320'; ctx.fillRect(0, 0, W, H);
    const ox = left + (availW - curveW) / 2;
    const baseY = H - bottom;
    const xToPx = (d) => ox + d * pxPerM;
    const zToY = (z) => baseY - (z - zMin) * pxPerM;

    // plot frame
    ctx.strokeStyle = 'rgba(125,180,230,.32)'; ctx.lineWidth = 1;
    ctx.strokeRect(ox - 0.5, baseY - curveH - 18.5, curveW + 1, curveH + 19);

    // elevation ticks / grid lines
    const zStep = niceStep(range, 6);
    const zStartTick = Math.ceil(zMin / zStep) * zStep;
    ctx.font = '11px Arial, sans-serif';
    ctx.textBaseline = 'middle';
    for (let zt = zStartTick; zt <= zMax + 1e-9; zt += zStep) {
      const y = zToY(zt);
      ctx.strokeStyle = 'rgba(125,180,230,.16)';
      ctx.beginPath(); ctx.moveTo(ox, y); ctx.lineTo(ox + curveW, y); ctx.stroke();
      ctx.fillStyle = '#8fb3cd'; ctx.textAlign = 'right';
      ctx.fillText(fmt(zt, zStep < 1 ? 1 : 0) + ' m', ox - 8, y);
    }
    // distance ticks
    const dStep = niceStep(L, 8);
    ctx.textBaseline = 'top'; ctx.textAlign = 'center';
    for (let dt = 0; dt <= L + 1e-9; dt += dStep) {
      const x = xToPx(dt);
      ctx.strokeStyle = 'rgba(125,180,230,.14)';
      ctx.beginPath(); ctx.moveTo(x, baseY - curveH - 18); ctx.lineTo(x, baseY); ctx.stroke();
      ctx.fillStyle = '#8fb3cd';
      ctx.fillText(fmt(dt, dStep < 1 ? 1 : 0), x, baseY + 7);
    }
    ctx.fillStyle = '#8fb3cd'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
    ctx.fillText('거리 (m)', ox + curveW, baseY + 24);

    // area + line
    ctx.beginPath();
    ctx.moveTo(xToPx(0), baseY);
    for (let i = 0; i <= prof.N; i++) {
      const d = (i / prof.N) * L;
      ctx.lineTo(xToPx(d), zToY(prof.zs[i]));
    }
    ctx.lineTo(xToPx(L), baseY);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, baseY - curveH, 0, baseY);
    grad.addColorStop(0, 'rgba(34,211,238,.34)');
    grad.addColorStop(1, 'rgba(34,211,238,.03)');
    ctx.fillStyle = grad; ctx.fill();

    ctx.beginPath();
    for (let i = 0; i <= prof.N; i++) {
      const d = (i / prof.N) * L;
      const x = xToPx(d), y = zToY(prof.zs[i]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.stroke();

    // A / B endpoints
    drawMarker(ctx, [xToPx(0), zToY(prof.zStart)], 'A');
    drawMarker(ctx, [xToPx(L), zToY(prof.zEnd)], 'B');

    // max / min markers
    let iMax = 0, iMin = 0;
    for (let i = 1; i <= prof.N; i++) { if (prof.zs[i] > prof.zs[iMax]) iMax = i; if (prof.zs[i] < prof.zs[iMin]) iMin = i; }
    function notePoint(i, text, color) {
      const x = xToPx((i / prof.N) * L), y = zToY(prof.zs[i]);
      ctx.beginPath(); ctx.arc(x, y, 3.2, 0, TAU); ctx.fillStyle = color; ctx.fill();
      ctx.font = '600 11px Arial, sans-serif';
      const tw = ctx.measureText(text).width + 10;
      const frac = i / prof.N;
      let bx = clamp(x - tw / 2, ox, ox + curveW - tw);
      let by = y - 26;
      if (frac < 0.06) { bx = clamp(x + 14, ox, ox + curveW - tw); by = Math.max(8, y - 44); }
      else if (frac > 0.94) { bx = clamp(x - tw - 14, ox, ox + curveW - tw); by = Math.max(8, y - 44); }
      if (by < top - 26) by = y + 10;
      ctx.fillStyle = 'rgba(5,13,24,.86)';
      roundRectPath(ctx, bx, by, tw, 18, 5); ctx.fill();
      ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + 5, by + 9.5);
    }
    notePoint(iMax, '최고 ' + fmt(zMax, 1) + ' m', '#fde68a');
    notePoint(iMin, '최저 ' + fmt(zMin, 1) + ' m', '#93c5fd');

    // titles
    ctx.fillStyle = '#e2f0ff'; ctx.font = '700 13px Arial, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('지형 단면도 A → B · 1:1 실제비례', ox, 12);
    ctx.fillStyle = '#7fa3bd'; ctx.font = '11px Arial, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('수평·수직 동일 축척 (세로 과장 없음) · 1 px = ' + fmt(1 / pxPerM, 2) + ' m', ox + curveW, 14);
    ctx.textAlign = 'left';
    ctx.fillText('표고 (m)', 10, 14);
  }

  /* ============================================================ section UI */
  function clampToBbox(p) {
    const bb = state.analysis.bbox;
    return { x: clamp(p.x, bb.minX, bb.maxX), y: clamp(p.y, bb.minY, bb.maxY) };
  }
  function bearingDeg(a, b) {
    const ang = Math.atan2(b.x - a.x, b.y - a.y) * DEG;
    return (ang + 360) % 360;
  }
  function dirName(deg) {
    const names = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
    return names[Math.round(deg / 45) % 8];
  }

  function sectionReadout(a, b, extra) {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const brg = bearingDeg(a, b);
    return '<b>A</b> (E ' + fmt(a.x, 1) + ', N ' + fmt(a.y, 1) + ') → <b>B</b> (E ' + fmt(b.x, 1) + ', N ' + fmt(b.y, 1) + ') · 길이 <b>' +
      fmt(L, 1) + ' m</b> · 방위 ' + fmt(brg, 0) + '° (' + dirName(brg) + ')' + (extra ? ' · ' + extra : '');
  }

  function updateSectionInfo() {
    const el = $('sectionInfo');
    if (!el) return;
    if (state.section) {
      el.innerHTML = sectionReadout(state.section.a, state.section.b);
      $('clearSection').disabled = false;
      $('csvSection').disabled = false;
      $('csvCenterline').disabled = false;
    } else if (state.pendingA) {
      const p = state.pendingA;
      el.innerHTML = '<b>A</b> (E ' + fmt(p.x, 1) + ', N ' + fmt(p.y, 1) + ') 지정됨 — 종점 <b>B</b>를 클릭하세요. (Esc: 취소)';
      $('clearSection').disabled = false;
      $('csvSection').disabled = true;
      $('csvCenterline').disabled = true;
    } else {
      el.innerHTML = '표고도(또는 경사도) 위에서 <b>시점 A</b>와 <b>종점 B</b>를 클릭하거나, 누른 채 드래그해 단면선을 그리세요.';
      $('clearSection').disabled = true;
      $('csvSection').disabled = true;
      $('csvCenterline').disabled = true;
    }
  }

  function setSection(a, b) {
    if (!state.analysis) return false;
    a = clampToBbox(a); b = clampToBbox(b);
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) return false;
    state.section = { a: a, b: b };
    state.pendingA = null;
    state.drag = null;
    state.profile = computeProfile(a, b);
    renderPlanTo($('elevCanvas'), 'elev');
    renderPlanTo($('slopeCanvas'), 'slope');
    drawProfile($('profileCanvas'), state.profile);
    renderProfileUI();
    updateSectionInfo();
    document.body.dataset.section = '1';
    return true;
  }

  function clearSection() {
    state.section = null; state.profile = null; state.pendingA = null; state.drag = null;
    if (state.analysis) {
      renderPlanTo($('elevCanvas'), 'elev');
      renderPlanTo($('slopeCanvas'), 'slope');
    }
    drawProfilePlaceholder($('profileCanvas'), '표고도 위에서 시점 A와 종점 B를 클릭(또는 드래그)하면 1:1 단면도가 여기에 그려집니다.');
    renderProfileEmptyUI();
    updateSectionInfo();
    document.body.dataset.section = '0';
  }

  function pickAutoSection() {
    const a = state.analysis;
    if (!a) return;
    // 최저 표고 셀 → 최고 표고 셀 (동률이면 바깥쪽 셀 우선)
    let iMin = -1, iMax = -1, zMin = Infinity, zMax = -Infinity;
    for (let j = 0; j < a.ny; j++) {
      for (let i = 0; i < a.nx; i++) {
        const k = j * a.nx + i, z = a.z[k];
        const edge = (i === 0 || j === 0 || i === a.nx - 1 || j === a.ny - 1) ? 1 : 0;
        if (z < zMin - 1e-9 || (Math.abs(z - zMin) <= 1e-9 && edge && iMin >= 0 && !(Math.floor(iMin / a.nx) === 0 || Math.floor(iMin / a.nx) === a.ny - 1 || iMin % a.nx === 0 || iMin % a.nx === a.nx - 1))) {
          zMin = z; iMin = k;
        }
        if (z > zMax + 1e-9) { zMax = z; iMax = k; }
      }
    }
    const g = a.gridSize;
    const cellCenter = (k) => ({ x: a.bbox.minX + (k % a.nx + 0.5) * g, y: a.bbox.minY + (Math.floor(k / a.nx) + 0.5) * g });
    let A = cellCenter(iMin), B = cellCenter(iMax);
    const diag = Math.hypot(a.bbox.maxX - a.bbox.minX, a.bbox.maxY - a.bbox.minY);
    if (Math.hypot(B.x - A.x, B.y - A.y) < diag * 0.25) {
      A = { x: a.bbox.minX + (a.bbox.maxX - a.bbox.minX) * 0.08, y: a.bbox.minY + (a.bbox.maxY - a.bbox.minY) * 0.92 };
      B = { x: a.bbox.minX + (a.bbox.maxX - a.bbox.minX) * 0.92, y: a.bbox.minY + (a.bbox.maxY - a.bbox.minY) * 0.08 };
    }
    setSection(A, B);
  }

  function renderProfileEmptyUI() {
    const ids = ['pfLength', 'pfRange', 'pfRelief', 'pfDrop', 'pfAvg', 'pfMaxLocal'];
    ids.forEach((id) => { $(id).textContent = '–'; });
    $('pfAvgSub').textContent = '';
    $('pfMaxLocalSub').textContent = '';
    $('valRawSlope').textContent = '–';
    $('valRawSlopeSub').textContent = '';
    $('valEqSlope').textContent = '–';
    $('valEqSlopeSub').textContent = '';
    $('valLH').textContent = '–';
    ['copyRaw', 'copyEq', 'copyLH'].forEach((id) => { $(id).disabled = true; });
  }

  function renderProfileUI() {
    const p = state.profile;
    if (!p) { renderProfileEmptyUI(); return; }
    $('pfLength').textContent = fmt(p.L, 1) + ' m';
    $('pfRange').textContent = fmt(p.zMin, 1) + ' ~ ' + fmt(p.zMax, 1) + ' m';
    $('pfRelief').textContent = fmt(p.relief, 1) + ' m';
    const dropTxt = Math.abs(p.drop) < 0.05 ? '0.0 m (평탄)' : (p.drop > 0 ? '하강 ' : '상승 ') + fmt(Math.abs(p.drop), 1) + ' m';
    $('pfDrop').textContent = dropTxt;
    $('pfAvg').textContent = fmt(p.overallPct, 2) + ' %';
    $('pfAvgSub').textContent = fmt(Math.atan(p.overallPct / 100) * DEG, 2) + '° · 국부평균 ' + fmt(p.avgLocalPct, 2) + '%';
    $('pfMaxLocal').textContent = fmt(p.maxLocalPct, 1) + ' %';
    $('pfMaxLocalSub').textContent = fmt(Math.atan(p.maxLocalPct / 100) * DEG, 1) + '° · 거리 ' + fmt((p.maxLocalIdx / p.N) * p.L, 1) + ' m 지점';

    const rawTxt = p.rawSlope.toFixed(5);
    const eqTxt = p.eqSlope.toFixed(5);
    $('valRawSlope').textContent = rawTxt;
    $('valRawSlopeSub').textContent = '|ΔH| / L = ' + fmt(p.absDrop, 2) + ' / ' + fmt(p.L, 2) + ' m · 1 / ' + fmt(1 / p.rawSlope, 1) + (p.drop >= 0 ? ' (A→B 하강)' : ' (A→B 상승)');
    $('valEqSlope').textContent = eqTxt;
    $('valEqSlopeSub').textContent = 'Laurenson(1962) 등간격 10구간 · 1 / ' + (p.eqSlope > 0 ? fmt(1 / p.eqSlope, 1) : '∞');
    $('valLH').textContent = 'L ' + fmt(p.L / 1000, 3) + ' km · H ' + fmt(p.absDrop, 1) + ' m';
    ['copyRaw', 'copyEq', 'copyLH'].forEach((id) => { $(id).disabled = false; });
  }

  function copyText(text, btn) {
    function done() {
      if (!btn) return;
      const old = btn.dataset.label || btn.textContent;
      btn.dataset.label = old;
      btn.textContent = '복사됨 ✓';
      clearTimeout(btn._t);
      btn._t = setTimeout(() => { btn.textContent = old; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallback());
    } else fallback();
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      ta.remove(); done();
    }
  }

  /* ============================================================ CSV */
  function downloadText(filename, text, mime) {
    const blob = new Blob(['\uFEFF' + text], { type: (mime || 'text/csv') + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function buildSectionCsv() {
    const p = state.profile;
    const lines = [];
    lines.push('# River Studio 지형 단면 프로파일 (A -> B) · /topo-calc/');
    lines.push('# 파일: ' + (state.fileName || '내장 예시') + ' · 격자 ' + state.analysis.gridSize + 'm · 단면 길이 ' + p.L.toFixed(2) + ' m · 원시경사 ' + p.rawSlope.toFixed(5) + ' · 등가경사 ' + p.eqSlope.toFixed(5));
    lines.push('# 1~2열(거리 m, 표고 m)은 /section-calc/ 측량 횡단 좌표(거리 X, 표고 EL)에 그대로 붙여넣을 수 있습니다(아래 주석·헤더 줄은 무시됩니다).');
    lines.push('# distance_m,elevation_m,easting_m,northing_m,slope_pct,slope_deg');
    for (let i = 0; i <= p.N; i++) {
      const t = i / p.N;
      const d = t * p.L;
      const e = p.A.x + (p.B.x - p.A.x) * t;
      const n = p.A.y + (p.B.y - p.A.y) * t;
      const sp = p.slopePctArr[i];
      const sd = Math.atan(sp / 100) * DEG;
      lines.push([d.toFixed(2), p.zs[i].toFixed(2), e.toFixed(2), n.toFixed(2), sp.toFixed(2), sd.toFixed(2)].join(','));
    }
    return lines.join('\r\n');
  }

  function buildCenterlineCsv() {
    const p = state.profile;
    const lines = [];
    lines.push('# River Studio 지형 단면선 중심선 (E N, m) · /topo-calc/ → /river-3d/ 중심선(E,N) 입력용');
    lines.push('# 20등분한 단면선 좌표입니다. river-3d의 선형 모드 "중심선 E,N"에 그대로 붙여넣을 수 있습니다.');
    const M = 20;
    for (let i = 0; i <= M; i++) {
      const t = i / M;
      lines.push((p.A.x + (p.B.x - p.A.x) * t).toFixed(2) + ' ' + (p.A.y + (p.B.y - p.A.y) * t).toFixed(2));
    }
    return lines.join('\r\n');
  }

  /* ============================================================ print report */
  function copyCanvasTo(target, src, targetW) {
    const ratio = targetW / src.width;
    target.width = targetW;
    target.height = Math.round(src.height * ratio);
    const ctx = target.getContext('2d');
    ctx.fillStyle = '#081320';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, 0, 0, target.width, target.height);
  }

  function buildPrintStatsHtml() {
    const a = state.analysis, st = a.stats;
    const r = (k, v) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>';
    return '<table class="pr-kv"><tbody>' +
      '<tr><th>평균경사도</th><td>' + fmt(st.meanDeg, 2) + '° (' + fmt(st.meanPct, 1) + ' %)</td><th>최대경사</th><td>' + fmt(st.maxDeg, 2) + '° (' + fmt(st.maxPct, 1) + ' %)</td></tr>' +
      '<tr><th>표고 범위</th><td>' + fmt(st.zMin, 1) + ' ~ ' + fmt(st.zMax, 1) + ' m (기복 ' + fmt(st.zMax - st.zMin, 1) + ' m)</td><th>평균표고</th><td>' + fmt(st.zMean, 1) + ' m</td></tr>' +
      '<tr><th>분석면적</th><td>' + fmtInt(st.totalArea) + ' ㎡ (' + fmt(st.totalArea / 10000, 2) + ' ha)</td><th>격자</th><td>' + a.gridSize + ' m × ' + a.nx + '×' + a.ny + ' = ' + fmtInt(st.cells) + '셀</td></tr>' +
      r('등고선 표고 범위', fmt(a.contourZMin, 1) + ' ~ ' + fmt(a.contourZMax, 1) + ' m') +
      r('좌표 범위', 'E ' + fmtInt(a.bbox.minX) + '–' + fmtInt(a.bbox.maxX) + ' m · N ' + fmtInt(a.bbox.minY) + '–' + fmtInt(a.bbox.maxY) + ' m') +
      '</tbody></table>';
  }

  function buildPrintClassesHtml() {
    const a = state.analysis;
    let h = '<table class="pr-table"><thead><tr><th>경사 구간</th><th>구분</th><th style="text-align:right">면적 (㎡)</th><th style="text-align:right">비율 (%)</th></tr></thead><tbody>';
    CLASSES.forEach((c, i) => {
      const cnt = a.clsCount[i];
      h += '<tr><td>' + c.label + '</td><td>' + c.name + '</td><td style="text-align:right">' + fmtInt(cnt * a.cellArea) + '</td><td style="text-align:right">' + fmt((cnt / a.N) * 100, 1) + '</td></tr>';
    });
    h += '</tbody><tfoot><tr><td>합계</td><td>전체</td><td style="text-align:right">' + fmtInt(a.totalArea) + '</td><td style="text-align:right">100.0</td></tr></tfoot></table>';
    return h;
  }

  function buildPrintProfileTable() {
    const p = state.profile;
    if (!p) return '<p class="pr-empty">단면선이 지정되지 않았습니다.</p>';
    const step = Math.max(1, Math.floor(p.N / 20));
    let h = '<table class="pr-table"><thead><tr><th>거리 (m)</th><th style="text-align:right">표고 (m)</th><th style="text-align:right">국부경사 (%)</th><th>E (m)</th><th>N (m)</th></tr></thead><tbody>';
    for (let i = 0; i <= p.N; i += step) {
      const t = i / p.N;
      h += '<tr><td>' + fmt(t * p.L, 1) + '</td><td style="text-align:right">' + fmt(p.zs[i], 2) + '</td><td style="text-align:right">' + fmt(p.slopePctArr[i], 2) + '</td><td>' + fmt(p.A.x + (p.B.x - p.A.x) * t, 1) + '</td><td>' + fmt(p.A.y + (p.B.y - p.A.y) * t, 1) + '</td></tr>';
    }
    h += '</tbody></table>';
    return h;
  }

  function buildPrintProfileStats() {
    const p = state.profile;
    if (!p) return '';
    return '<table class="pr-kv"><tbody>' +
      '<tr><th>단면 길이</th><td>' + fmt(p.L, 1) + ' m</td><th>표고 범위</th><td>' + fmt(p.zMin, 1) + ' ~ ' + fmt(p.zMax, 1) + ' m</td></tr>' +
      '<tr><th>기복 (ΔH)</th><td>' + fmt(p.relief, 1) + ' m</td><th>시점→종점 낙차</th><td>' + (p.drop >= 0 ? '하강 ' : '상승 ') + fmt(Math.abs(p.drop), 1) + ' m (A ' + fmt(p.zStart, 1) + ' → B ' + fmt(p.zEnd, 1) + ' m)</td></tr>' +
      '<tr><th>평균 경사</th><td>' + fmt(p.overallPct, 2) + ' % (' + fmt(Math.atan(p.overallPct / 100) * DEG, 2) + '°)</td><th>최대 국부경사</th><td>' + fmt(p.maxLocalPct, 1) + ' % (' + fmt(Math.atan(p.maxLocalPct / 100) * DEG, 1) + '°)</td></tr>' +
      '<tr><th>원시경사 S = |ΔH|/L</th><td>' + p.rawSlope.toFixed(5) + ' (1 / ' + fmt(1 / p.rawSlope, 1) + ')</td><th>등가경사 S<sub>e</sub></th><td>' + p.eqSlope.toFixed(5) + ' (1 / ' + (p.eqSlope > 0 ? fmt(1 / p.eqSlope, 1) : '∞') + ')</td></tr>' +
      '</tbody></table>';
  }

  function preparePrint() {
    const a = state.analysis;
    if (!a) return false;
    const set = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
    set('printDate', new Date().toLocaleString('ko-KR'));
    set('printMeta', '<table class="pr-kv"><tbody>' +
      '<tr><th>입력 파일</th><td>' + esc(state.fileName || '내장 예시') + '</td><th>도엽번호 · 좌표계</th><td>' + esc(state.sheetText || '–') + '</td></tr>' +
      '<tr><th>분석 격자</th><td>' + a.gridSize + ' m (요청 ' + a.requestedGrid + ' m)</td><th>보간 방법</th><td>등고선 거리역가중(IDW) 국소평면(최근접 12개 등고선) · 경사 3×3 격자 차분(Horn)</td></tr>' +
      '<tr><th>레이어</th><td>' + state.layers.filter((L) => L.enabled).map((L) => esc(L.name)).join(', ') + '</td><th>단면선</th><td>' + (state.section ? 'A (E ' + fmt(state.section.a.x, 1) + ', N ' + fmt(state.section.a.y, 1) + ') → B (E ' + fmt(state.section.b.x, 1) + ', N ' + fmt(state.section.b.y, 1) + ')' : '미지정') + '</td></tr>' +
      '</tbody></table>');
    set('printStats', buildPrintStatsHtml());
    set('printClasses', buildPrintClassesHtml());
    set('printProfileStats', buildPrintProfileStats());
    set('printProfileTable', buildPrintProfileTable());
    set('printLegends', '<span class="pr-lg"><b>표고도</b> ' + fmt(a.zMin, 1) + ' m → ' + fmt(a.zMax, 1) + ' m</span>' +
      CLASSES.map((c) => '<span class="pr-lg"><i style="background:' + c.color + '"></i>' + c.label + '</span>').join(''));
    copyCanvasTo($('printElev'), $('elevCanvas'), 900);
    copyCanvasTo($('printSlope'), $('slopeCanvas'), 900);
    const hasProfile = !!state.profile;
    $('printProfileBox').hidden = !hasProfile;
    if (hasProfile) drawProfile($('printProfile'), state.profile);
    return true;
  }

  /* ============================================================ input UI */
  function showAlert(msg, kind) {
    const el = $('inputAlert');
    if (!el) return;
    el.hidden = false;
    el.className = 'tp-alert' + (kind === 'warn' ? ' warn' : '');
    el.textContent = msg;
  }
  function hideAlert() { const el = $('inputAlert'); if (el) { el.hidden = true; el.textContent = ''; } }

  function renderFileInfo() {
    const p = state.parsed;
    const el = $('fileInfo');
    if (!p) { el.textContent = ''; return; }
    const counts = p.counts;
    const parts = [];
    if (counts.LWPOLYLINE) parts.push('LWPOLYLINE ' + counts.LWPOLYLINE);
    if (counts.POLYLINE) parts.push('POLYLINE ' + counts.POLYLINE);
    if (counts.LINE) parts.push('LINE ' + counts.LINE);
    if (counts.POINT) parts.push('POINT ' + counts.POINT);
    let enabledPts = 0;
    for (const f of p.features) if (f.enabled) enabledPts += f.pts.length;
    el.innerHTML = '<b>' + esc(state.fileName || '내장 예시') + '</b> · ' + parts.join(' · ') + ' · 선택 레이어 ' + state.layers.filter((L) => L.enabled).length + '/' + state.layers.length + '개 (' + fmtInt(enabledPts) + '개 점)';
  }

  function renderLayerList() {
    const wrap = $('layerList');
    if (!state.layers.length) { wrap.innerHTML = ''; return; }
    const shown = state.layers.slice(0, 40);
    wrap.innerHTML = shown.map((L, idx) => {
      const range = (L.zMin === L.zMax) ? fmt(L.zMin, 1) + ' m' : fmt(L.zMin, 1) + '~' + fmt(L.zMax, 1) + ' m';
      return '<label class="tp-layer' + (L.enabled ? '' : ' off') + '" title="' + esc(L.name) + '">' +
        '<input type="checkbox" data-layer="' + esc(L.name) + '"' + (L.enabled ? ' checked' : '') + '>' +
        '<span>' + esc(L.name) + '</span><em>' + L.count + '개 · ' + range + '</em></label>';
    }).join('') + (state.layers.length > 40 ? '<span class="tp-hint">외 ' + (state.layers.length - 40) + '개 레이어</span>' : '');
    $('layerSummary').textContent = '레이어 ' + state.layers.length + '개 중 ' + state.layers.filter((L) => L.enabled).length + '개 선택' + (state.layers.some((L) => L.zeroOnly) ? ' · 표고 0인 레이어는 기본 해제' : '');
    wrap.querySelectorAll('input[type=checkbox]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const L = state.layers.find((x) => x.name === cb.dataset.layer);
        if (L) L.enabled = cb.checked;
        applyLayerEnabled();
        renderLayerList();
        renderFileInfo();
        runAnalysis();
      });
    });
  }

  function applyLayerEnabled() {
    if (!state.parsed) return;
    const enabled = new Set(state.layers.filter((L) => L.enabled).map((L) => L.name));
    for (const f of state.parsed.features) f.enabled = enabled.has(f.layer);
  }

  function loadDxfText(text, fileName, opts) {
    opts = opts || {};
    state.fileName = fileName || '';
    state.sampleKey = opts.sampleKey || null;
    const parsed = parseDxf(text);
    if (!parsed.ok) {
      state.parsed = null; state.layers = []; state.analysis = null;
      renderFileInfo();
      $('layerList').innerHTML = '';
      $('layerSummary').textContent = '';
      showAlert('DXF를 읽지 못했습니다: ' + parsed.error);
      return false;
    }
    state.parsed = parsed;
    state.layers = deriveLayers(parsed.features);
    applyLayerEnabled();
    state.section = null; state.profile = null; state.pendingA = null; state.drag = null;
    document.body.dataset.section = '0';
    renderLayerList();
    renderFileInfo();
    const info = detectSheet(fileName);
    state.sheet = info;
    renderSheetResult(info, fileName);
    updateSectionInfo();
    renderProfileEmptyUI();
    const ok = runAnalysis();
    if (ok && opts.autoSection) pickAutoSection();
    return ok;
  }

  function loadSample(kind) {
    const sample = makeSampleDxf(kind);
    const ok = loadDxfText(sample.text, sample.filename, { sampleKey: kind, autoSection: true });
    if (ok) {
      document.querySelectorAll('.tp-sample-btn').forEach((b) => b.classList.toggle('on', b.dataset.sample === kind));
    }
    return ok;
  }

  function handleFile(file) {
    if (!file) return;
    const name = file.name || 'upload.dxf';
    if (!/\.dxf$/i.test(name)) {
      showAlert('ASCII DXF(.dxf) 파일을 선택하세요. (현재 파일: ' + name + ')');
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      showAlert('파일이 80MB를 넘습니다. DXF의 필요한 영역만 남기거나 레이어를 정리해 다시 시도하세요.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      document.querySelectorAll('.tp-sample-btn').forEach((b) => b.classList.remove('on'));
      const ok = loadDxfText(String(reader.result || ''), name, {});
      if (ok && state.analysis && state.analysis.gridNote) showAlert(state.analysis.gridNote, 'warn');
    };
    reader.onerror = () => showAlert('파일을 읽지 못했습니다. 다시 시도하세요.');
    reader.readAsText(file, 'utf-8');
  }

  /* ============================================================ pointer interaction */
  function eventWorld(canvas, ev) {
    const r = canvas.getBoundingClientRect();
    const px = (ev.clientX - r.left) * (canvas.width / r.width);
    const py = (ev.clientY - r.top) * (canvas.height / r.height);
    return p2w(state.view, px, py);
  }

  function bindCanvas(canvas) {
    canvas.addEventListener('pointerdown', (ev) => {
      if (!state.analysis) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.preventDefault();
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      const p = clampToBbox(eventWorld(canvas, ev));
      if (state.pendingA) {
        state.drag = { A: state.pendingA, B: p, mode: 'click2', moved: false };
      } else {
        state.drag = { A: p, B: p, mode: 'drag', moved: false };
      }
      updateSectionInfo();
      renderPlanTo($('elevCanvas'), 'elev');
      renderPlanTo($('slopeCanvas'), 'slope');
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!state.drag) return;
      ev.preventDefault();
      const p = clampToBbox(eventWorld(canvas, ev));
      state.drag.B = p;
      const v = state.view;
      const dpx = Math.hypot((p.x - state.drag.A.x) * v.s, (p.y - state.drag.A.y) * v.s);
      if (dpx > 5) state.drag.moved = true;
      $('sectionInfo').innerHTML = sectionReadout(state.drag.A, state.drag.B, '놓으면 단면 생성');
      renderPlanTo($('elevCanvas'), 'elev');
      renderPlanTo($('slopeCanvas'), 'slope');
    });
    function finish(ev) {
      if (!state.drag) return;
      const p = clampToBbox(eventWorld(canvas, ev));
      const d = state.drag;
      d.B = p;
      const v = state.view;
      const dpx = Math.hypot((d.B.x - d.A.x) * v.s, (d.B.y - d.A.y) * v.s);
      const mode = d.mode;
      const A = d.A;
      state.drag = null;
      if (mode === 'click2' || dpx > 5 || d.moved) {
        if (Math.hypot(p.x - A.x, p.y - A.y) >= 1) {
          setSection(A, p);
        } else {
          state.pendingA = null;
          renderPlanTo($('elevCanvas'), 'elev');
          renderPlanTo($('slopeCanvas'), 'slope');
          updateSectionInfo();
        }
      } else {
        // 단순 클릭 → 시점 A 지정
        state.pendingA = A;
        state.section = null; state.profile = null;
        renderPlanTo($('elevCanvas'), 'elev');
        renderPlanTo($('slopeCanvas'), 'slope');
        drawProfilePlaceholder($('profileCanvas'), '종점 B를 클릭하면 A → B 1:1 단면도가 그려집니다.');
        renderProfileEmptyUI();
        updateSectionInfo();
        document.body.dataset.section = '0';
      }
    }
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', () => {
      if (state.drag) { state.drag = null; renderPlanTo($('elevCanvas'), 'elev'); renderPlanTo($('slopeCanvas'), 'slope'); updateSectionInfo(); }
    });
  }

  /* ============================================================ init & events */
  function init() {
    // file input / drop
    const dz = $('dxfDrop'), fi = $('dxfInput');
    dz.addEventListener('click', () => fi.click());
    dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
    fi.addEventListener('change', () => { if (fi.files && fi.files[0]) handleFile(fi.files[0]); fi.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    // samples
    document.querySelectorAll('.tp-sample-btn').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));

    // grid buttons
    document.querySelectorAll('.tp-grid-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.grid = parseInt(b.dataset.g, 10);
        document.querySelectorAll('.tp-grid-btn').forEach((x) => x.classList.toggle('on', x === b));
        if (state.parsed) runAnalysis();
      });
    });

    // sheet manual
    $('sheetBtn').addEventListener('click', () => {
      const v = $('sheetInput').value.trim();
      const info = sheetInfoForCode(v, false);
      if (!info) { showAlert('도엽번호를 3자리 이상 숫자로 입력하세요. (예: 34606097)'); return; }
      hideAlert();
      renderSheetResult(info, state.fileName);
    });
    $('sheetInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('sheetBtn').click(); });

    // canvases
    bindCanvas($('elevCanvas'));
    bindCanvas($('slopeCanvas'));
    $('clearSection').addEventListener('click', clearSection);
    $('exampleSection').addEventListener('click', () => { if (state.analysis) pickAutoSection(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (state.pendingA || state.drag)) {
        state.pendingA = null; state.drag = null;
        renderPlanTo($('elevCanvas'), 'elev'); renderPlanTo($('slopeCanvas'), 'slope');
        updateSectionInfo();
      }
    });

    // copy buttons
    $('copyRaw').addEventListener('click', () => {
      if (state.profile) copyText(state.profile.rawSlope.toFixed(5), $('copyRaw'));
    });
    $('copyEq').addEventListener('click', () => {
      if (state.profile) copyText(state.profile.eqSlope.toFixed(5), $('copyEq'));
    });
    $('copyLH').addEventListener('click', () => {
      if (state.profile) copyText('유로연장 L = ' + (state.profile.L / 1000).toFixed(3) + ' km, 고도차 H = ' + state.profile.absDrop.toFixed(1) + ' m', $('copyLH'));
    });

    // CSV
    $('csvSection').addEventListener('click', () => {
      if (!state.profile) return;
      const base = (state.fileName || 'topo').replace(/\.[^.]+$/, '').replace(/[^\w가-힣.-]+/g, '_');
      downloadText(base + '_단면좌표.csv', buildSectionCsv());
    });
    $('csvCenterline').addEventListener('click', () => {
      if (!state.profile) return;
      const base = (state.fileName || 'topo').replace(/\.[^.]+$/, '').replace(/[^\w가-힣.-]+/g, '_');
      downloadText(base + '_중심선EN.csv', buildCenterlineCsv());
    });

    // print
    $('printBtn').addEventListener('click', () => {
      if (!state.analysis) return;
      preparePrint();
      window.print();
    });
    window.addEventListener('beforeprint', preparePrint);

    updateSectionInfo();
    renderProfileEmptyUI();
    document.body.dataset.ready = '0';
    // 내장 예시 자동 로드 (파일 없이 즉시 체험)
    loadSample('gentle');
  }

  window.TOPO = {
    state: state, CLASSES: CLASSES,
    parseDxf: parseDxf, deriveLayers: deriveLayers,
    detectSheet: detectSheet, sheetInfoForCode: sheetInfoForCode,
    makeSampleDxf: makeSampleDxf, loadSample: loadSample, loadDxfText: loadDxfText,
    runAnalysis: runAnalysis, setSection: setSection, clearSection: clearSection,
    pickAutoSection: pickAutoSection, computeProfile: computeProfile,
    buildSectionCsv: buildSectionCsv, buildCenterlineCsv: buildCenterlineCsv,
    preparePrint: preparePrint, drawProfile: drawProfile
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
