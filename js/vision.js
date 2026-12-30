/**
 * MotionRubiksCubeShen - 全自動智慧色彩辨識、AR 疊加指引與體感追蹤引擎
 * 核心智慧技術（全自動適應各種室內燈光與所有六色，無需手動微調單色門檻）：
 * 1. 抗高光中位數取樣：濾除反光白點與縫隙陰影
 * 2. 自動白平衡（Von Kries 色度適應）+ 逐面曝光正規化，消除黃光／冷光與亮暗差
 * 3. CIEDE2000 (kL=2) 人眼感知色差 + 無痛智慧中心色自動學習
 * 4. 精確最小費用最大流（Min-Cost Max-Flow）全域 54 格最佳 6 色指派
 * 5. 魔方物理守恆智慧自動糾錯（1 對調 / 3 輪換 / 2 組對調，毫秒內自動修復模稜兩可色塊）
 */

(function (global) {
  'use strict';

  const Engine =
    typeof module !== 'undefined' && module.exports
      ? require('./cube-engine.js')
      : global.CubeEngine;

  const CALIB_STORAGE_KEY = 'motion_rubiks_cube_shen_smart_calib_v3';

  // =========================================================================
  // 色彩空間轉換與國際標準 CIEDE2000 (kL=2 抗亮度變化版)
  // =========================================================================
  function clamp255(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  function rgbToHsv(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }

  function rgbToLab(r, g, b) {
    let rn = r / 255, gn = g / 255, bn = b / 255;
    rn = rn > 0.04045 ? Math.pow((rn + 0.055) / 1.055, 2.4) : rn / 12.92;
    gn = gn > 0.04045 ? Math.pow((gn + 0.055) / 1.055, 2.4) : gn / 12.92;
    bn = bn > 0.04045 ? Math.pow((bn + 0.055) / 1.055, 2.4) : bn / 12.92;

    const x = (rn * 0.4124 + gn * 0.3576 + bn * 0.1805) / 0.95047;
    const y = (rn * 0.2126 + gn * 0.7152 + bn * 0.0722) / 1.00000;
    const z = (rn * 0.0193 + gn * 0.1192 + bn * 0.9505) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  /**
   * 國際標準 CIEDE2000 色差公式
   * kL=2.0 對光影明暗寬容度加倍，同時對色相與色度極度精準（最適合鏡頭實拍魔方）
   */
  function ciede2000(lab1, lab2, kL) {
    const KL = kL || 2.0;
    const L1 = lab1[0], a1 = lab1[1], b1 = lab1[2];
    const L2 = lab2[0], a2 = lab2[1], b2 = lab2[2];

    const rad = Math.PI / 180;
    const deg = 180 / Math.PI;

    const C1 = Math.sqrt(a1 * a1 + b1 * b1);
    const C2 = Math.sqrt(a2 * a2 + b2 * b2);
    const avgC = (C1 + C2) * 0.5;
    const avgC7 = Math.pow(avgC, 7);
    const G = 0.5 * (1 - Math.sqrt(avgC7 / (avgC7 + 6103515625))); // 25^7

    const a1p = (1 + G) * a1;
    const a2p = (1 + G) * a2;
    const C1p = Math.sqrt(a1p * a1p + b1 * b1);
    const C2p = Math.sqrt(a2p * a2p + b2 * b2);

    const h1p = C1p === 0 ? 0 : (Math.atan2(b1, a1p) * deg + 360) % 360;
    const h2p = C2p === 0 ? 0 : (Math.atan2(b2, a2p) * deg + 360) % 360;

    const dLp = L2 - L1;
    const dCp = C2p - C1p;

    let dhp = 0;
    if (C1p * C2p !== 0) {
      if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
      else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
      else dhp = h2p - h1p + 360;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * 0.5) * rad);

    const avgLp = (L1 + L2) * 0.5;
    const avgCp = (C1p + C2p) * 0.5;

    let avghp = h1p + h2p;
    if (C1p * C2p !== 0) {
      if (Math.abs(h1p - h2p) <= 180) avghp = (h1p + h2p) * 0.5;
      else if (h1p + h2p < 360) avghp = (h1p + h2p + 360) * 0.5;
      else avghp = (h1p + h2p - 360) * 0.5;
    }

    const T =
      1 -
      0.17 * Math.cos((avghp - 30) * rad) +
      0.24 * Math.cos((2 * avghp) * rad) +
      0.32 * Math.cos((3 * avghp + 6) * rad) -
      0.20 * Math.cos((4 * avghp - 63) * rad);

    const dTheta = 30 * Math.exp(-Math.pow((avghp - 275) / 25, 2));
    const avgCp7 = Math.pow(avgCp, 7);
    const RC = 2 * Math.sqrt(avgCp7 / (avgCp7 + 6103515625));
    const avgLp50Sq = Math.pow(avgLp - 50, 2);
    const SL = 1 + (0.015 * avgLp50Sq) / Math.sqrt(20 + avgLp50Sq);
    const SC = 1 + 0.045 * avgCp;
    const SH = 1 + 0.015 * avgCp * T;
    const RT = -Math.sin(2 * dTheta * rad) * RC;

    const termL = dLp / (KL * SL);
    const termC = dCp / SC;
    const termH = dHp / SH;

    return Math.sqrt(termL * termL + termC * termC + termH * termH + RT * termC * termH);
  }

  /**
   * 環形色相差（0~180°）
   */
  function hueDiffDeg(h1, h2) {
    const d = Math.abs(h1 - h2) % 360;
    return d > 180 ? 360 - d : d;
  }

  /**
   * 套用自動白平衡增益（將偏黃/偏藍室內光源拉回標準 D65 中性光）
   */
  function applyWhiteBalance(rgb, gains) {
    if (!gains) return rgb;
    return [
      clamp255(Math.round(rgb[0] * gains[0])),
      clamp255(Math.round(rgb[1] * gains[1])),
      clamp255(Math.round(rgb[2] * gains[2]))
    ];
  }

  /**
   * 根據白色參考樣本計算柔和穩定的白平衡增益（防止過曝或極端失真）
   */
  function computeWhiteBalanceGains(whiteRgb) {
    if (!whiteRgb || whiteRgb.length !== 3) return [1, 1, 1];
    const r = Math.max(40, whiteRgb[0]);
    const g = Math.max(40, whiteRgb[1]);
    const b = Math.max(40, whiteRgb[2]);
    // 目標為中性高明度 232，並限制各通道增益在 [0.68, 1.55] 以內避免雜訊放大
    const target = Math.max(195, Math.min(238, (r + g + b) / 3 * 1.05));
    const clampG = (x) => Math.max(0.68, Math.min(1.55, x));
    return [clampG(target / r), clampG(target / g), clampG(target / b)];
  }

  function extractFeatures(rgb, wbGains) {
    const balRgb = applyWhiteBalance(rgb, wbGains);
    const lab = rgbToLab(balRgb[0], balRgb[1], balRgb[2]);
    const hsv = rgbToHsv(balRgb[0], balRgb[1], balRgb[2]);
    const chroma = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]);
    return { rawRgb: rgb.slice(), rgb: balRgb, lab, hsv, chroma };
  }

  // 預設標準實拍參考色（僅在尚未學習到中心塊前做初始參考）
  const DEFAULT_REF_RGB = {
    U: [232, 234, 236], // 白
    D: [236, 206, 38],  // 黃
    R: [194, 30, 38],   // 紅
    L: [238, 118, 28],  // 橘
    F: [34, 168, 84],   // 綠
    B: [32, 92, 205]    // 藍
  };

  function buildDefaultRefs() {
    const map = {};
    Engine.FACES.forEach((f) => {
      map[f] = extractFeatures(DEFAULT_REF_RGB[f], null);
    });
    return map;
  }

  const VIRTUAL_HEX = {
    U: '#eef2f6', R: '#df3636', F: '#24b85b',
    D: '#f2c828', L: '#f27824', B: '#2a6ce0'
  };

  // =========================================================================
  // 精確最小費用最大流（Min-Cost Max-Flow / SPFA）
  // 解決 48 個非中心格分配至 6 色（每色上限恰好 8 格）之數學全域最佳解！
  // =========================================================================
  function solveMinCostAssignment(costMatrix48x6) {
    const N = 48;
    const C = 6;
    const SRC = 0;
    const STICKER_OFF = 1;      // 1..48
    const COLOR_OFF = 1 + N;    // 49..54
    const SINK = 1 + N + C;     // 55
    const V = SINK + 1;

    const adj = Array.from({ length: V }, () => []);
    const addEdge = (u, v, cap, cost) => {
      const a = { to: v, rev: adj[v].length, cap, cost };
      const b = { to: u, rev: adj[u].length, cap: 0, cost: -cost };
      adj[u].push(a);
      adj[v].push(b);
    };

    for (let i = 0; i < N; i++) {
      addEdge(SRC, STICKER_OFF + i, 1, 0);
      for (let c = 0; c < C; c++) {
        // 放大 100 倍轉整數避免浮點誤差
        addEdge(STICKER_OFF + i, COLOR_OFF + c, 1, Math.round(costMatrix48x6[i][c] * 100));
      }
    }
    for (let c = 0; c < C; c++) {
      addEdge(COLOR_OFF + c, SINK, 8, 0);
    }

    const dist = new Float64Array(V);
    const prevNode = new Int32Array(V);
    const prevEdge = new Int32Array(V);
    const inQueue = new Uint8Array(V);

    let flow = 0;
    while (flow < N) {
      dist.fill(Infinity);
      inQueue.fill(0);
      dist[SRC] = 0;
      const queue = [SRC];
      inQueue[SRC] = 1;
      let head = 0;

      while (head < queue.length) {
        const u = queue[head++];
        inQueue[u] = 0;
        const edges = adj[u];
        for (let ei = 0; ei < edges.length; ei++) {
          const e = edges[ei];
          if (e.cap > 0 && dist[u] + e.cost < dist[e.to] - 1e-9) {
            dist[e.to] = dist[u] + e.cost;
            prevNode[e.to] = u;
            prevEdge[e.to] = ei;
            if (!inQueue[e.to]) {
              queue.push(e.to);
              inQueue[e.to] = 1;
            }
          }
        }
      }

      if (!isFinite(dist[SINK])) break;

      let cur = SINK;
      while (cur !== SRC) {
        const p = prevNode[cur];
        const e = adj[p][prevEdge[cur]];
        e.cap -= 1;
        adj[cur][e.rev].cap += 1;
        cur = p;
      }
      flow++;
    }

    // 還原每個貼紙指派到的顏色索引 (0..5)
    const result = new Array(N).fill(0);
    for (let i = 0; i < N; i++) {
      const edges = adj[STICKER_OFF + i];
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        if (e.to >= COLOR_OFF && e.to < SINK && e.cap === 0) {
          result[i] = e.to - COLOR_OFF;
          break;
        }
      }
    }
    return result;
  }

  // =========================================================================
  // 魔方物理守恆智慧自動糾錯（Physics-Aware Auto-Repair）
  // 當極端光影導致仍有 2~4 格相近色誤判，透過角塊/邊塊/扭轉/翻轉/奇偶守恆自動修復！
  // =========================================================================
  function buildStateFromAssign(assign48, flatIndices48) {
    const faces = Engine.FACES;
    const state = new Array(54);
    for (let f = 0; f < 6; f++) state[f * 9 + 4] = faces[f];
    for (let i = 0; i < 48; i++) state[flatIndices48[i]] = faces[assign48[i]];
    return state;
  }

  function smartPhysicsRepair(baseAssign48, costMatrix48x6, flatIndices48) {
    const baseState = buildStateFromAssign(baseAssign48, flatIndices48);
    if (Engine.validateState(baseState).valid) {
      return { state: baseState, repairedCount: 0, valid: true };
    }

    // 計算每個貼紙的「不確定程度（次佳色距離 - 指派色距離）」，越小越容易是光影誤判格
    const margins = [];
    for (let i = 0; i < 48; i++) {
      const curC = baseAssign48[i];
      const curCost = costMatrix48x6[i][curC];
      let bestAltCost = Infinity;
      for (let c = 0; c < 6; c++) {
        if (c !== curC && costMatrix48x6[i][c] < bestAltCost) {
          bestAltCost = costMatrix48x6[i][c];
        }
      }
      margins.push({ idx: i, margin: bestAltCost - curCost });
    }
    margins.sort((a, b) => a.margin - b.margin);

    // 階段 A：收集最有可能的單次兩格互換（1 swap = 修正 2 格），依總色差增量排序
    const topK = margins.slice(0, 22).map((m) => m.idx);
    const singleSwaps = [];
    for (let a = 0; a < topK.length; a++) {
      const i = topK[a];
      const ci = baseAssign48[i];
      for (let b = a + 1; b < topK.length; b++) {
        const j = topK[b];
        const cj = baseAssign48[j];
        if (ci === cj) continue;
        const delta =
          (costMatrix48x6[i][cj] - costMatrix48x6[i][ci]) +
          (costMatrix48x6[j][ci] - costMatrix48x6[j][cj]);
        if (delta < 45) {
          singleSwaps.push({ i, j, delta });
        }
      }
    }
    singleSwaps.sort((a, b) => a.delta - b.delta);

    for (let s = 0; s < Math.min(singleSwaps.length, 180); s++) {
      const sw = singleSwaps[s];
      const cand = baseAssign48.slice();
      const tmp = cand[sw.i];
      cand[sw.i] = cand[sw.j];
      cand[sw.j] = tmp;
      const st = buildStateFromAssign(cand, flatIndices48);
      if (Engine.validateState(st).valid) {
        return { state: st, repairedCount: 2, valid: true };
      }
    }

    // 階段 B：3 格三色輪換（3-cycle = 修正 3 格，例如紅->橘->黃->紅）
    const top3 = margins.slice(0, 12).map((m) => m.idx);
    const cycles3 = [];
    for (let a = 0; a < top3.length; a++) {
      for (let b = a + 1; b < top3.length; b++) {
        for (let c = b + 1; c < top3.length; c++) {
          const i = top3[a], j = top3[b], k = top3[c];
          const ci = baseAssign48[i], cj = baseAssign48[j], ck = baseAssign48[k];
          if (ci === cj || cj === ck || ci === ck) continue;
          // 方向 1：i<-j, j<-k, k<-i
          const d1 =
            (costMatrix48x6[i][cj] - costMatrix48x6[i][ci]) +
            (costMatrix48x6[j][ck] - costMatrix48x6[j][cj]) +
            (costMatrix48x6[k][ci] - costMatrix48x6[k][ck]);
          if (d1 < 55) cycles3.push({ i, j, k, dir: 1, delta: d1 });
          // 方向 2：i<-k, j<-i, k<-j
          const d2 =
            (costMatrix48x6[i][ck] - costMatrix48x6[i][ci]) +
            (costMatrix48x6[j][ci] - costMatrix48x6[j][cj]) +
            (costMatrix48x6[k][cj] - costMatrix48x6[k][ck]);
          if (d2 < 55) cycles3.push({ i, j, k, dir: 2, delta: d2 });
        }
      }
    }
    cycles3.sort((a, b) => a.delta - b.delta);

    for (let t = 0; t < Math.min(cycles3.length, 150); t++) {
      const cy = cycles3[t];
      const cand = baseAssign48.slice();
      const ci = cand[cy.i], cj = cand[cy.j], ck = cand[cy.k];
      if (cy.dir === 1) {
        cand[cy.i] = cj; cand[cy.j] = ck; cand[cy.k] = ci;
      } else {
        cand[cy.i] = ck; cand[cy.j] = ci; cand[cy.k] = cj;
      }
      const st = buildStateFromAssign(cand, flatIndices48);
      if (Engine.validateState(st).valid) {
        return { state: st, repairedCount: 3, valid: true };
      }
    }

    // 階段 C：2 組獨立兩格互換（同時修好 4 格，例如一對紅橘 + 一對白黃同時搞混！）
    const topSwaps = singleSwaps.slice(0, 32);
    const pairCombos = [];
    for (let a = 0; a < topSwaps.length; a++) {
      const s1 = topSwaps[a];
      for (let b = a + 1; b < topSwaps.length; b++) {
        const s2 = topSwaps[b];
        if (s1.i === s2.i || s1.i === s2.j || s1.j === s2.i || s1.j === s2.j) continue;
        pairCombos.push({ s1, s2, delta: s1.delta + s2.delta });
      }
    }
    pairCombos.sort((a, b) => a.delta - b.delta);

    for (let p = 0; p < Math.min(pairCombos.length, 320); p++) {
      const { s1, s2 } = pairCombos[p];
      const cand = baseAssign48.slice();
      let tmp = cand[s1.i]; cand[s1.i] = cand[s1.j]; cand[s1.j] = tmp;
      tmp = cand[s2.i]; cand[s2.i] = cand[s2.j]; cand[s2.j] = tmp;
      const st = buildStateFromAssign(cand, flatIndices48);
      if (Engine.validateState(st).valid) {
        return { state: st, repairedCount: 4, valid: true };
      }
    }

    // 若超過 4 格嚴重偏差仍無法自動修復，回傳最佳全域分配並交由使用者查看閃爍標記
    return { state: baseState, repairedCount: 0, valid: false };
  }

  // =========================================================================
  // VisionEngine 主類別
  // =========================================================================
  class VisionEngine {
    constructor(videoEl, overlayCanvas, callbacks) {
      this.video = videoEl;
      this.canvas = overlayCanvas;
      this.ctx = overlayCanvas.getContext('2d');
      this.cb = callbacks || {};

      this.sampleCanvas = document.createElement('canvas');
      this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
      this.sampleW = 360;
      this.sampleH = 270;
      this.sampleCanvas.width = this.sampleW;
      this.sampleCanvas.height = this.sampleH;

      this.stream = null;
      this.running = false;
      this.virtualMode = false;
      this.facingMode = 'environment';
      this.mirror = true;
      this.boxScale = 0.56;
      this.autoLock = true;
      this.motionAutoAdvance = true;

      this.mode = 'scan';
      this.scanTargetFace = 'F';
      this.calibrateTargetFace = null;

      // 體感指引狀態
      this.guideMove = null;
      this.expectedFront9 = null;
      this.beforeFront9 = null;
      this.guideMatchFrames = 0;
      this.guideCooldownUntil = 0;
      this.successFlashAlpha = 0;

      // 全自動智慧色彩模型（自動白平衡 + 各面中心光學原型）
      this.wbGains = [1, 1, 1];
      this.rawRefRgb = {};
      this.refFeatures = buildDefaultRefs();
      this.calibratedFaces = new Set();
      this.scannedCenterLabs = {}; // 記錄本次掃描已鎖定各面的中心 Lab，防重複鎖定同一面

      this.loadSavedCalibration();

      // 穩定鎖定追蹤器
      this.lastDetected9 = null;
      this.lastLabs9 = null;
      this.lastRgbs9 = null;
      this.lastFeatures9 = null;
      this.stableRgbAnchor = null;
      this.stableCount = 0;
      this.stableRequired = 15;
      this.scanCooldownUntil = 0;

      this.prevFrameLuma = null;
      this.motionLevel = 0;
      this.virtualFaceStickers = ['F', 'F', 'F', 'F', 'F', 'F', 'F', 'F', 'F'];

      this.rafId = null;
      this.frameCounter = 0;
      this.fps = 0;
      this.fpsTime = performance.now();
    }

    // -----------------------------------------------------------------------
    // 智慧色彩模型記憶與重建
    // -----------------------------------------------------------------------
    rebuildRefFeatures() {
      // 若已取得真實白色中心塊，自動計算目前房間燈光的白平衡增益！
      if (this.calibratedFaces.has('U') && this.rawRefRgb.U) {
        this.wbGains = computeWhiteBalanceGains(this.rawRefRgb.U);
      } else {
        this.wbGains = [1, 1, 1];
      }

      Engine.FACES.forEach((f) => {
        const src = this.calibratedFaces.has(f) && this.rawRefRgb[f]
          ? this.rawRefRgb[f]
          : DEFAULT_REF_RGB[f];
        // 已學習的顏色要經過同一套 wbGains 轉換；預設色本來就是中性白光故不套用
        const gains = this.calibratedFaces.has(f) ? this.wbGains : null;
        this.refFeatures[f] = extractFeatures(src, gains);
      });
    }

    saveCalibration() {
      try {
        const payload = {
          calibratedFaces: Array.from(this.calibratedFaces),
          rawRefRgb: this.rawRefRgb
        };
        global.localStorage.setItem(CALIB_STORAGE_KEY, JSON.stringify(payload));
      } catch (e) {}
    }

    loadSavedCalibration() {
      try {
        const raw = global.localStorage.getItem(CALIB_STORAGE_KEY);
        if (!raw) return;
        const data = JSON.parse(raw);
        if (Array.isArray(data.calibratedFaces) && data.rawRefRgb) {
          data.calibratedFaces.forEach((f) => {
            const rgb = data.rawRefRgb[f];
            if (Array.isArray(rgb) && rgb.length === 3) {
              this.rawRefRgb[f] = rgb.slice();
              this.calibratedFaces.add(f);
            }
          });
          this.rebuildRefFeatures();
        }
      } catch (e) {}
    }

    /** 智慧學習單一面的真實中心色（不需手動調參數，全六色通用！） */
    learnFaceColor(faceCode, rawRgb, persist) {
      if (!rawRgb || rawRgb.length !== 3 || !Engine.FACE_INFO[faceCode]) return false;
      this.rawRefRgb[faceCode] = rawRgb.slice();
      this.calibratedFaces.add(faceCode);
      this.rebuildRefFeatures();
      if (persist !== false) {
        this.saveCalibration();
      }
      return true;
    }

    /** 記錄本次掃描已完成的面中心光學色，用於智慧判斷使用者是否真的翻到了新的一面 */
    setScannedCenterRecords(faceRgbsMap) {
      this.scannedCenterLabs = {};
      if (!faceRgbsMap) return;
      Object.keys(faceRgbsMap).forEach((f) => {
        if (faceRgbsMap[f] && faceRgbsMap[f][4]) {
          this.scannedCenterLabs[f] = extractFeatures(faceRgbsMap[f][4], this.wbGains).lab;
        }
      });
    }

    calibrateColorNow(faceCode) {
      if (!this.lastRgbs9 || !this.lastRgbs9[4]) return false;
      return this.learnFaceColor(faceCode, this.lastRgbs9[4], true);
    }

    resetCalibration() {
      this.wbGains = [1, 1, 1];
      this.rawRefRgb = {};
      this.calibratedFaces.clear();
      this.refFeatures = buildDefaultRefs();
      try {
        global.localStorage.removeItem(CALIB_STORAGE_KEY);
      } catch (e) {}
    }

    getSmartCalibStatus() {
      return {
        learnedCount: this.calibratedFaces.size,
        learnedFaces: Array.from(this.calibratedFaces),
        hasWhiteBalance: this.calibratedFaces.has('U')
      };
    }

    // -----------------------------------------------------------------------
    // 攝影機啟停與虛擬體驗控制
    // -----------------------------------------------------------------------
    async startCamera(facing) {
      this.stop();
      this.virtualMode = false;
      if (facing) this.facingMode = facing;
      this.mirror = this.facingMode === 'user';

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('目前瀏覽器或環境不支援攝影機存取，請改用「虛擬鏡頭體驗」模式。');
      }

      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: this.facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
      } catch (err) {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        this.mirror = true;
      }

      this.video.srcObject = this.stream;
      await this.video.play();

      const track = this.stream.getVideoTracks()[0];
      if (track && track.getSettings) {
        const settings = track.getSettings();
        if (settings.facingMode === 'environment') this.mirror = false;
        else if (settings.facingMode === 'user') this.mirror = true;
      }

      this.running = true;
      this.resetStability();
      this.loop();
      return { mirror: this.mirror, virtual: false };
    }

    startVirtualMode(initialFace9) {
      this.stop();
      this.virtualMode = true;
      this.mirror = false;
      if (initialFace9 && initialFace9.length === 9) {
        this.virtualFaceStickers = initialFace9.slice();
      }
      this.running = true;
      this.resetStability();
      this.loop();
      return { mirror: false, virtual: true };
    }

    setVirtualFaceStickers(stickers9) {
      if (stickers9 && stickers9.length === 9) {
        this.virtualFaceStickers = stickers9.slice();
        this.resetStability();
      }
    }

    stop() {
      this.running = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      if (this.video) {
        this.video.srcObject = null;
      }
    }

    async toggleFacing() {
      if (this.virtualMode) return;
      this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
      return this.startCamera(this.facingMode);
    }

    setMirror(flag) {
      this.mirror = !!flag;
    }

    setBoxScale(scale) {
      this.boxScale = Math.max(0.36, Math.min(0.8, scale));
    }

    setMode(mode, opts) {
      this.mode = mode;
      const o = opts || {};
      if (o.scanTargetFace) this.scanTargetFace = o.scanTargetFace;
      if (o.calibrateTargetFace !== undefined) this.calibrateTargetFace = o.calibrateTargetFace;
      if (o.guideMove !== undefined) this.guideMove = o.guideMove;
      if (o.expectedFront9 !== undefined) this.expectedFront9 = o.expectedFront9;
      if (o.beforeFront9 !== undefined) this.beforeFront9 = o.beforeFront9;
      this.resetStability();
    }

    resetStability() {
      this.stableRgbAnchor = null;
      this.stableCount = 0;
      this.guideMatchFrames = 0;
    }

    captureNow() {
      if (!this.lastDetected9 || !this.lastLabs9 || !this.lastRgbs9) return null;
      this.successFlashAlpha = 0.85;
      this.scanCooldownUntil = performance.now() + 900;
      this.resetStability();
      return {
        colors9: this.lastDetected9.slice(),
        labs9: this.lastLabs9.map((l) => l.slice()),
        rgbs9: this.lastRgbs9.map((c) => c.slice())
      };
    }

    /** 用最新的自適應色彩模型，回溯重分類已掃描面的 9 格原始 RGB */
    reclassifyGrid(rgbs9) {
      if (!Array.isArray(rgbs9) || rgbs9.length !== 9) return null;
      return rgbs9.map((rgb) => this.classifyPixel(rgb[0], rgb[1], rgb[2]).face);
    }

    // -----------------------------------------------------------------------
    // 單幀即時智慧分類器（CIEDE2000 kL=2 + 自動白平衡 + 飽和度與色相感知）
    // -----------------------------------------------------------------------
    classifyPixel(r, g, b) {
      const gains = this.virtualMode ? null : this.wbGains;
      const feat = extractFeatures([r, g, b], gains);
      const { lab, hsv, chroma } = feat;

      const whiteRef = this.refFeatures.U;
      const whiteChromaLimit = this.calibratedFaces.has('U')
        ? Math.max(16, Math.min(28, whiteRef.chroma + 11))
        : 19;

      let bestFace = 'U';
      let bestCost = Infinity;
      let secondCost = Infinity;
      const faces = Engine.FACES;

      for (let i = 0; i < 6; i++) {
        const f = faces[i];
        const ref = this.refFeatures[f];
        // 白色重視明度與低彩度；五個彩色大幅降權明度(kL=2.4)專注真實色相與色度！
        const kL = f === 'U' ? 1.15 : 2.4;
        let cost = ciede2000(lab, ref.lab, kL);

        if (f === 'U') {
          if (chroma <= whiteChromaLimit && hsv.v > 0.36) cost *= 0.62;
          else if (chroma > whiteChromaLimit + 10) cost += 28;
        } else {
          // 若非常低彩度且明亮，懲罰彩色候選，防止白貼紙被判成淡黃/淡藍
          if (chroma < whiteChromaLimit * 0.78 && hsv.v > 0.44) cost += 26;

          // 加入人眼色相角細分懲罰，精準區分 紅/橘/黃/綠/藍 所有相鄰色相
          const hDiff = hueDiffDeg(hsv.h, ref.hsv.h);
          if (this.calibratedFaces.has(f)) {
            cost += hDiff * 0.24;
          } else {
            cost += hDiff * 0.20;
          }
        }

        if (cost < bestCost) {
          secondCost = bestCost;
          bestCost = cost;
          bestFace = f;
        } else if (cost < secondCost) {
          secondCost = cost;
        }
      }

      const confidence = Math.max(0, Math.min(1, (secondCost - bestCost) / 18 + 0.35));
      return { face: bestFace, lab, feat, confidence };
    }

    /**
     * 抗高光中位數 RGB 取樣（7x7 網格剔除暗縫與高光反光）
     */
    sampleGrid9(imgData, w, h) {
      const boxSize = Math.min(w, h) * this.boxScale;
      const boxX = (w - boxSize) * 0.5;
      const boxY = (h - boxSize) * 0.5;
      const cell = boxSize / 3;

      const colors9 = new Array(9);
      const labs9 = new Array(9);
      const rgbs9 = new Array(9);
      const features9 = new Array(9);
      const confs9 = new Array(9);
      const curLuma = new Float32Array(9);

      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          const idx = row * 3 + col;
          const cx = boxX + (col + 0.5) * cell;
          const cy = boxY + (row + 0.5) * cell;
          const half = cell * 0.19;

          const samples = [];
          for (let sy = -3; sy <= 3; sy++) {
            const py = Math.max(0, Math.min(h - 1, Math.round(cy + (sy / 3) * half)));
            for (let sx = -3; sx <= 3; sx++) {
              const px = Math.max(0, Math.min(w - 1, Math.round(cx + (sx / 3) * half)));
              const off = (py * w + px) * 4;
              const r = imgData[off], g = imgData[off + 1], b = imgData[off + 2];
              const luma = 0.299 * r + 0.587 * g + 0.114 * b;
              samples.push({ r, g, b, luma });
            }
          }

          samples.sort((a, b) => a.luma - b.luma);
          const trimLow = Math.floor(samples.length * 0.15);
          const trimHigh = Math.ceil(samples.length * 0.78);
          const valid = samples.slice(trimLow, Math.max(trimLow + 1, trimHigh));

          const rs = valid.map((p) => p.r).sort((a, b) => a - b);
          const gs = valid.map((p) => p.g).sort((a, b) => a - b);
          const bs = valid.map((p) => p.b).sort((a, b) => a - b);
          const mid = Math.floor(valid.length / 2);

          const rMed = rs[mid], gMed = gs[mid], bMed = bs[mid];
          curLuma[idx] = 0.299 * rMed + 0.587 * gMed + 0.114 * bMed;

          const res = this.classifyPixel(rMed, gMed, bMed);
          colors9[idx] = res.face;
          labs9[idx] = res.lab;
          rgbs9[idx] = [rMed, gMed, bMed];
          features9[idx] = res.feat;
          confs9[idx] = res.confidence;
        }
      }

      if (this.prevFrameLuma) {
        let diffSum = 0;
        for (let i = 0; i < 9; i++) diffSum += Math.abs(curLuma[i] - this.prevFrameLuma[i]);
        this.motionLevel = this.motionLevel * 0.65 + (diffSum / 9) * 0.35;
      }
      this.prevFrameLuma = curLuma;

      return { colors9, labs9, rgbs9, features9, confs9 };
    }

    // -----------------------------------------------------------------------
    // 終極全自動智慧 6 面 54 格全域解碼器：
    // 1. 自動白平衡（以 U 白中心塊校正室內黃/冷燈光）
    // 2. 逐面曝光亮度對齊（消除仰拍背光面與俯拍亮面的亮度落差）
    // 3. CIEDE2000 (kL=2.2) + 色相角 + 彩度綜合距離矩陣
    // 4. 精確最小費用最大流（Min-Cost Max-Flow）全域最佳指派（每色必 9 格）
    // 5. 魔方物理守恆智慧自動糾錯（自動修復最後 2~4 格光影極近色誤判！）
    // -----------------------------------------------------------------------
    static smartResolveFullCube(faceRgbsMap, faceLabsMap, fallbackState) {
      const faces = Engine.FACES;
      const hasAllRgb = faceRgbsMap && faces.every((f) => faceRgbsMap[f] && faceRgbsMap[f].length === 9);
      const hasAllLab = faceLabsMap && faces.every((f) => faceLabsMap[f] && faceLabsMap[f].length === 9);

      if (!hasAllRgb && !hasAllLab) {
        return {
          state: fallbackState.slice(),
          repairedCount: 0,
          valid: Engine.validateState(fallbackState).valid,
          method: 'fallback'
        };
      }

      // 步驟 1：利用白色面中心塊 (U[4]) 計算自動白平衡增益
      const wbGains = hasAllRgb ? computeWhiteBalanceGains(faceRgbsMap.U[4]) : null;

      // 步驟 2：計算每一面的整體亮度係數（平滑抑制因魔方仰角不同造成的單面過暗/過亮）
      const faceBrightnessScale = {};
      if (hasAllRgb) {
        const faceMeans = {};
        let globalMean = 0;
        faces.forEach((f) => {
          let sum = 0;
          for (let i = 0; i < 9; i++) {
            const b = applyWhiteBalance(faceRgbsMap[f][i], wbGains);
            sum += 0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2];
          }
          faceMeans[f] = sum / 9;
          globalMean += faceMeans[f];
        });
        globalMean /= 6;
        faces.forEach((f) => {
          // 溫和微調 25% 曝光差，避免把白面拉暗或藍面拉爆，只修正整體陰影偏置
          const rawRatio = globalMean / Math.max(45, faceMeans[f]);
          faceBrightnessScale[f] = 1 + Math.max(-0.18, Math.min(0.18, (rawRatio - 1) * 0.28));
        });
      }

      const normRgb = (f, rgb) => {
        const wb = applyWhiteBalance(rgb, wbGains);
        const sc = faceBrightnessScale[f] || 1;
        return [
          clamp255(Math.round(wb[0] * sc)),
          clamp255(Math.round(wb[1] * sc)),
          clamp255(Math.round(wb[2] * sc))
        ];
      };

      // 步驟 3：萃取 6 個中心塊的真實光學錨點特徵
      const centerFeats = {};
      faces.forEach((f) => {
        if (hasAllRgb) {
          centerFeats[f] = extractFeatures(normRgb(f, faceRgbsMap[f][4]), null);
        } else {
          centerFeats[f] = { lab: faceLabsMap[f][4], hsv: { h: 0, s: 0.5, v: 0.5 }, chroma: 30 };
        }
      });

      const whiteChromaRef = centerFeats.U.chroma;

      // 步驟 4：建構 48 個非中心格到 6 個中心錨點的 CIEDE2000 精準代價矩陣
      const costMatrix = [];
      const flatIndices = [];

      for (let f = 0; f < 6; f++) {
        const fc = faces[f];
        for (let i = 0; i < 9; i++) {
          if (i === 4) continue;
          flatIndices.push(f * 9 + i);

          const feat = hasAllRgb
            ? extractFeatures(normRgb(fc, faceRgbsMap[fc][i]), null)
            : { lab: faceLabsMap[fc][i], hsv: { h: 0, s: 0.5, v: 0.5 }, chroma: 30 };

          const rowCosts = new Array(6);
          for (let c = 0; c < 6; c++) {
            const target = faces[c];
            const ref = centerFeats[target];
            const kL = target === 'U' ? 1.15 : 2.3;
            let d = ciede2000(feat.lab, ref.lab, kL);

            if (hasAllRgb) {
              // 彩度與白色低飽和特徵區隔（徹底分開白與黃、白與淺藍）
              if (target === 'U') {
                const excessChroma = Math.max(0, feat.chroma - Math.max(15, whiteChromaRef + 10));
                d += excessChroma * 1.15;
              } else {
                // 彩色貼紙若與白色一樣低彩度，顯著加罰
                if (feat.chroma < Math.max(14, whiteChromaRef + 5) && ref.chroma > 26) {
                  d += 30;
                }
                // 針對五種彩色加強真實色相角分辨力（全自動拉開紅/橘、黃/綠、綠/藍！）
                const hDiff = hueDiffDeg(feat.hsv.h, ref.hsv.h);
                d += hDiff * 0.28;
              }
            }

            rowCosts[c] = d;
          }
          costMatrix.push(rowCosts);
        }
      }

      // 步驟 5：以精確最小費用最大流求出每色必為 9 格的全域最佳解
      const assign48 = solveMinCostAssignment(costMatrix);

      // 步驟 6：啟動魔方物理守恆智慧自動糾錯（角塊/邊塊/扭轉/翻轉/奇偶守恆驗證與修復）
      const repaired = smartPhysicsRepair(assign48, costMatrix, flatIndices);
      return {
        state: repaired.state,
        repairedCount: repaired.repairedCount,
        valid: repaired.valid,
        method: repaired.repairedCount > 0 ? 'physics_repaired' : 'global_optimal'
      };
    }

    /** 相容舊呼叫介面 */
    static optimizeFullCubeColors(faceLabsMap, fallbackState, faceRgbsMap) {
      return VisionEngine.smartResolveFullCube(faceRgbsMap, faceLabsMap, fallbackState).state;
    }

    // -----------------------------------------------------------------------
    // 繪製虛擬鏡頭模擬畫面
    // -----------------------------------------------------------------------
    drawVirtualFeed(ctx, w, h, now) {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#0f172a');
      bg.addColorStop(0.5, '#1e293b');
      bg.addColorStop(1, '#0b1120');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const swayX = Math.sin(now * 0.0018) * 3;
      const swayY = Math.cos(now * 0.0023) * 2.5;
      const boxSize = Math.min(w, h) * this.boxScale * 1.04;
      const x0 = (w - boxSize) * 0.5 + swayX;
      const y0 = (h - boxSize) * 0.5 + swayY;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#0a0d14';
      this.roundRect(ctx, x0 - 6, y0 - 6, boxSize + 12, boxSize + 12, 16);
      ctx.fill();
      ctx.restore();

      const cell = boxSize / 3;
      const gap = cell * 0.09;

      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const code = this.virtualFaceStickers[r * 3 + c] || 'F';
          const cx = x0 + c * cell + gap;
          const cy = y0 + r * cell + gap;
          const cw = cell - gap * 2;

          ctx.fillStyle = VIRTUAL_HEX[code] || '#334155';
          this.roundRect(ctx, cx, cy, cw, cw, Math.max(4, cw * 0.14));
          ctx.fill();

          const sheen = ctx.createLinearGradient(cx, cy, cx + cw, cy + cw);
          sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
          sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
          sheen.addColorStop(1, 'rgba(0,0,0,0.16)');
          ctx.fillStyle = sheen;
          ctx.fill();
        }
      }
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    // -----------------------------------------------------------------------
    // 主循環與智慧鎖定邏輯
    // -----------------------------------------------------------------------
    loop() {
      if (!this.running) return;
      const now = performance.now();

      this.frameCounter++;
      if (now - this.fpsTime >= 600) {
        this.fps = Math.round((this.frameCounter * 1000) / (now - this.fpsTime));
        this.frameCounter = 0;
        this.fpsTime = now;
      }

      const sCtx = this.sampleCtx;
      const sw = this.sampleW;
      const sh = this.sampleH;

      let hasFrame = false;
      if (this.virtualMode) {
        this.drawVirtualFeed(sCtx, sw, sh, now);
        hasFrame = true;
      } else if (this.video && this.video.readyState >= 2 && this.video.videoWidth > 0) {
        sCtx.save();
        if (this.mirror) {
          sCtx.translate(sw, 0);
          sCtx.scale(-1, 1);
        }
        const vw = this.video.videoWidth;
        const vh = this.video.videoHeight;
        const scale = Math.max(sw / vw, sh / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        sCtx.drawImage(this.video, (sw - dw) * 0.5, (sh - dh) * 0.5, dw, dh);
        sCtx.restore();
        hasFrame = true;
      }

      let sampleRes = null;
      if (hasFrame) {
        const imgData = sCtx.getImageData(0, 0, sw, sh).data;
        sampleRes = this.sampleGrid9(imgData, sw, sh);
        this.lastDetected9 = sampleRes.colors9;
        this.lastLabs9 = sampleRes.labs9;
        this.lastRgbs9 = sampleRes.rgbs9;
        this.lastFeatures9 = sampleRes.features9;

        this.processLogic(sampleRes, now);

        if (this.cb.onFrame) {
          this.cb.onFrame({
            colors9: sampleRes.colors9,
            confs9: sampleRes.confs9,
            centerFeat: sampleRes.features9[4],
            motion: this.motionLevel,
            fps: this.fps,
            stableRatio: Math.min(1, this.stableCount / this.stableRequired)
          });
        }
      }

      this.renderOverlay(sampleRes, now);
      this.rafId = requestAnimationFrame(() => this.loop());
    }

    /** 判斷目前畫面中心塊是否與「已掃過的其他面中心」過於相似（避免未翻面重複鎖定） */
    isDuplicateOfScannedCenter(centerLab) {
      const keys = Object.keys(this.scannedCenterLabs);
      for (let i = 0; i < keys.length; i++) {
        const f = keys[i];
        if (f === this.scanTargetFace) continue;
        if (ciede2000(centerLab, this.scannedCenterLabs[f], 1.6) < 9.5) {
          return f;
        }
      }
      return null;
    }

    /** 判斷前後兩幀 9 格的原始 RGB 是否已穩定停住（比對原色，不受分類跳動干擾！） */
    isGridRgbStable(rgbs9) {
      if (!this.stableRgbAnchor) return false;
      let maxDiff = 0;
      for (let i = 0; i < 9; i++) {
        const dr = Math.abs(rgbs9[i][0] - this.stableRgbAnchor[i][0]);
        const dg = Math.abs(rgbs9[i][1] - this.stableRgbAnchor[i][1]);
        const db = Math.abs(rgbs9[i][2] - this.stableRgbAnchor[i][2]);
        const d = (dr + dg + db) / 3;
        if (d > maxDiff) maxDiff = d;
      }
      return maxDiff < 14;
    }

    processLogic(sampleRes, now) {
      const colors9 = sampleRes.colors9;
      const rgbs9 = sampleRes.rgbs9;
      const centerLab = sampleRes.labs9[4];

      // 模式一：智慧六面掃描模式（以原始光學穩定度 + 防重複翻面檢查來自動鎖定！）
      // 即使尚未看過這顆魔方全貌、單幀標籤暫時判偏，只要您確實翻到新的一面停穩半秒就能順暢鎖定，
      // 並在掃完 6 面後由「自動白平衡 + CIEDE2000 全域最佳流 + 物理自動糾錯」一次全對！
      if (this.mode === 'scan' && this.autoLock && now > this.scanCooldownUntil) {
        const isStill = this.motionLevel < 11;
        const dupFace = this.isDuplicateOfScannedCenter(centerLab);

        // 虛擬模式維持嚴格匹配目標中心；實景模式只要沒重複掃到同一面（或與目標中心吻合）即可穩定鎖定
        const canAcceptCenter = this.virtualMode
          ? colors9[4] === this.scanTargetFace
          : !dupFace;

        if (canAcceptCenter && isStill && this.isGridRgbStable(rgbs9)) {
          this.stableCount++;
          if (this.stableCount >= this.stableRequired) {
            this.stableCount = 0;
            this.stableRgbAnchor = null;
            this.scanCooldownUntil = now + 1250;
            this.successFlashAlpha = 0.9;
            if (this.cb.onFaceAutoLocked) {
              this.cb.onFaceAutoLocked({
                face: this.scanTargetFace,
                colors9: colors9.slice(),
                labs9: sampleRes.labs9.map((l) => l.slice()),
                rgbs9: rgbs9.map((c) => c.slice())
              });
            }
          }
        } else if (canAcceptCenter && isStill) {
          this.stableRgbAnchor = rgbs9.map((c) => c.slice());
          this.stableCount = 1;
        } else {
          this.stableRgbAnchor = null;
          this.stableCount = 0;
        }
      }

      // 模式二：體感轉動追蹤指引模式
      if (
        this.mode === 'guide' &&
        this.motionAutoAdvance &&
        this.expectedFront9 &&
        now > this.guideCooldownUntil
      ) {
        let matchExpected = 0;
        let matchBefore = 0;
        for (let i = 0; i < 9; i++) {
          if (colors9[i] === this.expectedFront9[i]) matchExpected++;
          if (this.beforeFront9 && colors9[i] === this.beforeFront9[i]) matchBefore++;
        }

        let frontChanges = false;
        if (this.beforeFront9) {
          for (let i = 0; i < 9; i++) {
            if (this.beforeFront9[i] !== this.expectedFront9[i]) {
              frontChanges = true;
              break;
            }
          }
        }

        if (frontChanges && matchExpected >= 8 && matchExpected > matchBefore && this.motionLevel < 14) {
          this.guideMatchFrames++;
          if (this.guideMatchFrames >= 10) {
            this.guideMatchFrames = 0;
            this.guideCooldownUntil = now + 1000;
            this.successFlashAlpha = 0.95;
            if (this.cb.onStepDetected) {
              this.cb.onStepDetected();
            }
          }
        } else {
          this.guideMatchFrames = Math.max(0, this.guideMatchFrames - 1);
        }
      }
    }

    // -----------------------------------------------------------------------
    // AR 覆蓋層視覺化繪製
    // -----------------------------------------------------------------------
    renderOverlay(sampleRes, now) {
      const canvas = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width || 640));
      const h = Math.max(180, Math.round(rect.height || 480));

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = this.ctx;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      if (this.virtualMode) {
        this.drawVirtualFeed(ctx, w, h, now);
      }

      const boxSize = Math.min(w, h) * this.boxScale;
      const bx = (w - boxSize) * 0.5;
      const by = (h - boxSize) * 0.5;
      const cell = boxSize / 3;

      ctx.fillStyle = 'rgba(5, 10, 20, 0.42)';
      ctx.fillRect(0, 0, w, by);
      ctx.fillRect(0, by + boxSize, w, h - (by + boxSize));
      ctx.fillRect(0, by, bx, boxSize);
      ctx.fillRect(bx + boxSize, by, w - (bx + boxSize), boxSize);

      const colors9 = sampleRes ? sampleRes.colors9 : null;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const idx = r * 3 + c;
          const x = bx + c * cell;
          const y = by + r * cell;
          const pad = cell * 0.09;

          const code = colors9 ? colors9[idx] : null;
          const info = code ? Engine.FACE_INFO[code] : null;

          ctx.strokeStyle = idx === 4 ? 'rgba(0, 240, 255, 0.9)' : 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = idx === 4 ? 2.4 : 1.3;
          this.roundRect(ctx, x + pad, y + pad, cell - pad * 2, cell - pad * 2, 8);
          ctx.stroke();

          if (info) {
            const cx = x + cell * 0.5;
            const cy = y + cell * 0.5;
            const rad = Math.max(9, cell * 0.17);

            ctx.beginPath();
            ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            ctx.fillStyle = info.hex;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#0f172a';
            ctx.stroke();

            ctx.fillStyle = info.text;
            ctx.font = `700 ${Math.max(10, Math.round(rad * 0.95))}px "Noto Sans TC", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(info.short, cx, cy + 0.5);
          }
        }
      }

      const cornerLen = Math.max(18, boxSize * 0.09);
      const isGuide = this.mode === 'guide';
      ctx.strokeStyle = isGuide ? '#22c55e' : '#00f0ff';
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      const drawCorner = (x, y, dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx * cornerLen, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * cornerLen);
        ctx.stroke();
      };
      drawCorner(bx - 5, by - 5, 1, 1);
      drawCorner(bx + boxSize + 5, by - 5, -1, 1);
      drawCorner(bx - 5, by + boxSize + 5, 1, -1);
      drawCorner(bx + boxSize + 5, by + boxSize + 5, -1, -1);

      if (this.mode === 'scan') {
        const tInfo = Engine.FACE_INFO[this.scanTargetFace];
        const ratio = Math.min(1, this.stableCount / this.stableRequired);
        if (ratio > 0.08) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 4.5;
          ctx.beginPath();
          ctx.arc(bx + boxSize * 0.5, by + boxSize * 0.5, cell * 0.42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
          ctx.stroke();
        }

        const label = `請將【${tInfo.colorName}中心（${tInfo.name}）】對準框內停穩`;
        this.drawHudPill(ctx, w * 0.5, Math.max(24, by - 22), label, tInfo.hex);

        // 若偵測到尚未翻面（跟已掃過的面中心相同），友善提醒翻轉魔方
        const dup = sampleRes ? this.isDuplicateOfScannedCenter(sampleRes.labs9[4]) : null;
        if (dup && !this.virtualMode) {
          const dInfo = Engine.FACE_INFO[dup];
          this.drawHudPill(
            ctx,
            w * 0.5,
            Math.min(h - 20, by + boxSize + 24),
            `偵測仍在${dInfo.colorName}面，請轉向【${tInfo.colorName}中心】`,
            '#facc15'
          );
        } else if (!this.virtualMode && this.calibratedFaces.size < 6) {
          this.drawHudPill(
            ctx,
            w * 0.5,
            Math.min(h - 20, by + boxSize + 24),
            '掃齊 6 面後系統會自動依真實光線精準分色並糾錯',
            '#00f0ff'
          );
        }
      }

      if (this.mode === 'calibrate' && this.calibrateTargetFace) {
        const cInfo = Engine.FACE_INFO[this.calibrateTargetFace];
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3.5;
        this.roundRect(ctx, bx + cell + 4, by + cell + 4, cell - 8, cell - 8, 10);
        ctx.stroke();
        this.drawHudPill(ctx, w * 0.5, Math.max(24, by - 22), `將【${cInfo.colorName}】對準正中央格並點取樣`, cInfo.hex);
      }

      if (this.mode === 'guide' && this.guideMove) {
        this.drawARMoveOverlay(ctx, this.guideMove, bx, by, boxSize, cell, now);
        if (this.guideMatchFrames > 1) {
          const r2 = Math.min(1, this.guideMatchFrames / 10);
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(bx + boxSize * 0.5, by + boxSize * 0.5, boxSize * 0.53, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * r2);
          ctx.stroke();
        }
      }

      if (this.successFlashAlpha > 0.01) {
        ctx.strokeStyle = `rgba(34, 197, 94, ${this.successFlashAlpha})`;
        ctx.lineWidth = 10;
        this.roundRect(ctx, bx - 4, by - 4, boxSize + 8, boxSize + 8, 14);
        ctx.stroke();
        this.successFlashAlpha *= 0.88;
      }

      ctx.restore();
    }

    drawHudPill(ctx, cx, cy, text, dotColor) {
      ctx.save();
      ctx.font = '600 12.5px "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(text).width;
      const pw = Math.min(ctx.canvas.clientWidth - 16 || 600, tw + 34);
      const ph = 29;

      ctx.fillStyle = 'rgba(7, 13, 25, 0.86)';
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
      ctx.lineWidth = 1.2;
      this.roundRect(ctx, cx - pw * 0.5, cy - ph * 0.5, pw, ph, 15);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = dotColor || '#00f0ff';
      ctx.beginPath();
      ctx.arc(cx - pw * 0.5 + 14, cy, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx - pw * 0.5 + 24, cy + 0.5);
      ctx.restore();
    }

    drawARMoveOverlay(ctx, move, bx, by, size, cell, now) {
      const f = move[0];
      const mod = move.slice(1);
      const isCCW = mod === "'";
      const isDouble = mod === '2';
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);
      const flow = ((now * 0.0018) % 1) * 18 - 9;

      ctx.save();
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 16;

      ctx.fillStyle = `rgba(0, 240, 255, ${0.14 + pulse * 0.14})`;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 3;

      const drawStraightArrow = (x1, y1, x2, y2) => {
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        const ang = Math.atan2(y2 - y1, x2 - x1);
        const hl = 18;
        ctx.fillStyle = '#00f0ff';
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - hl * Math.cos(ang - 0.52), y2 - hl * Math.sin(ang - 0.52));
        ctx.lineTo(x2 - hl * Math.cos(ang + 0.52), y2 - hl * Math.sin(ang + 0.52));
        ctx.closePath();
        ctx.fill();
      };

      const drawCurvedArrow = (cx, cy, rad, startAng, endAng, ccw) => {
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, rad, startAng, endAng, ccw);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        const tx = cx + Math.cos(endAng) * rad;
        const ty = cy + Math.sin(endAng) * rad;
        const tangent = endAng + (ccw ? -Math.PI / 2 : Math.PI / 2);
        const hl = 18;
        ctx.fillStyle = '#00f0ff';
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - hl * Math.cos(tangent - 0.52), ty - hl * Math.sin(tangent - 0.52));
        ctx.lineTo(tx - hl * Math.cos(tangent + 0.52), ty - hl * Math.sin(tangent + 0.52));
        ctx.closePath();
        ctx.fill();
      };

      if (f === 'R') {
        const rx = bx + cell * 2;
        this.roundRect(ctx, rx + 3, by + 3, cell - 6, size - 6, 10);
        ctx.fill();
        ctx.stroke();
        const ax = rx + cell * 0.5;
        if (!isCCW) drawStraightArrow(ax, by + size - 18 + flow * 0.4, ax, by + 18 + flow * 0.4);
        else drawStraightArrow(ax, by + 18 - flow * 0.4, ax, by + size - 18 - flow * 0.4);
      } else if (f === 'L') {
        this.roundRect(ctx, bx + 3, by + 3, cell - 6, size - 6, 10);
        ctx.fill();
        ctx.stroke();
        const ax = bx + cell * 0.5;
        if (!isCCW) drawStraightArrow(ax, by + 18 - flow * 0.4, ax, by + size - 18 - flow * 0.4);
        else drawStraightArrow(ax, by + size - 18 + flow * 0.4, ax, by + 18 + flow * 0.4);
      } else if (f === 'U') {
        this.roundRect(ctx, bx + 3, by + 3, size - 6, cell - 6, 10);
        ctx.fill();
        ctx.stroke();
        const ay = by + cell * 0.5;
        if (!isCCW) drawStraightArrow(bx + size - 18 + flow * 0.4, ay, bx + 18 + flow * 0.4, ay);
        else drawStraightArrow(bx + 18 - flow * 0.4, ay, bx + size - 18 - flow * 0.4, ay);
      } else if (f === 'D') {
        const dy = by + cell * 2;
        this.roundRect(ctx, bx + 3, dy + 3, size - 6, cell - 6, 10);
        ctx.fill();
        ctx.stroke();
        const ay = dy + cell * 0.5;
        if (!isCCW) drawStraightArrow(bx + 18 - flow * 0.4, ay, bx + size - 18 - flow * 0.4, ay);
        else drawStraightArrow(bx + size - 18 + flow * 0.4, ay, bx + 18 + flow * 0.4, ay);
      } else if (f === 'F') {
        this.roundRect(ctx, bx + 3, by + 3, size - 6, size - 6, 12);
        ctx.stroke();
        const cx = bx + size * 0.5, cy = by + size * 0.5;
        if (!isCCW) drawCurvedArrow(cx, cy, size * 0.36, -Math.PI * 0.75, Math.PI * 0.15, false);
        else drawCurvedArrow(cx, cy, size * 0.36, -Math.PI * 0.25, -Math.PI * 1.15, true);
      } else if (f === 'B') {
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = '#a855f7';
        this.roundRect(ctx, bx - 12, by - 12, size + 24, size + 24, 16);
        ctx.stroke();
        ctx.setLineDash([]);
        const cx = bx + size * 0.5, cy = by + size * 0.5;
        if (!isCCW) drawCurvedArrow(cx, cy, size * 0.56, -Math.PI * 0.3, -Math.PI * 0.85, true);
        else drawCurvedArrow(cx, cy, size * 0.56, -Math.PI * 0.7, -Math.PI * 0.15, false);
      }

      if (isDouble) {
        const badgeX = bx + size - 18;
        const badgeY = by + 18;
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#facc15';
        ctx.font = 'bold 13px Orbitron, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('180°', badgeX, badgeY + 0.5);
      }

      const guide = Engine.MOVE_GUIDES[move];
      if (guide) {
        const msg = `${move} ：${guide.title}`;
        this.drawHudPill(ctx, bx + size * 0.5, Math.max(24, by - 22), msg, '#00f0ff');
      }

      ctx.restore();
    }
  }

  VisionEngine._internals = {
    ciede2000,
    solveMinCostAssignment,
    computeWhiteBalanceGains,
    extractFeatures
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VisionEngine;
  } else {
    global.VisionEngine = VisionEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
