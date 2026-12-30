/**
 * MotionRubiksCubeShen - 鏡頭即時魔方色塊辨識、抗反光 CIELAB 分類、AR 疊加指引與體感追蹤引擎
 * 支援：
 * 1. 真實攝影機即時辨識（前後鏡切換 / 鏡像自適應）
 * 2. 虛擬鏡頭模擬體驗模式（免實體魔方也能體驗 AR 掃描與體感追蹤）
 * 3. 截尾平均抗反光取樣 + CIELAB/HSV 混合分類 + 光源色彩校準精靈
 * 4. 全域 54 格最小代價平衡最佳化（每色必為 9 格，大幅解決紅橘/白黃光偏）
 * 5. 體感動作光流 + 正面配色比對自動推進下一步
 */

(function (global) {
  'use strict';

  const Engine = global.CubeEngine;

  // =========================================================================
  // RGB -> CIELAB / HSV 色彩空間轉換數學
  // =========================================================================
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

  function deltaE(lab1, lab2) {
    const dl = lab1[0] - lab2[0];
    const da = lab1[1] - lab2[1];
    const db = lab1[2] - lab2[2];
    return Math.sqrt(dl * dl + da * da + db * db);
  }

  // 預設實拍魔方六色標準 Lab 原點（針對網路攝影機與手機鏡頭特性調校）
  const DEFAULT_REF_RGB = {
    U: [232, 234, 236], // 白
    D: [236, 206, 38],  // 黃
    R: [196, 36, 38],   // 紅
    L: [236, 114, 34],  // 橘
    F: [34, 168, 84],   // 綠
    B: [32, 92, 205]    // 藍
  };

  function buildDefaultRefLab() {
    const map = {};
    Engine.FACES.forEach((f) => {
      const rgb = DEFAULT_REF_RGB[f];
      map[f] = rgbToLab(rgb[0], rgb[1], rgb[2]);
    });
    return map;
  }

  // 虛擬模擬魔方配色（模擬自然微反光）
  const VIRTUAL_HEX = {
    U: '#eef2f6', R: '#df3636', F: '#24b85b',
    D: '#f2c828', L: '#f27824', B: '#2a6ce0'
  };

  class VisionEngine {
    constructor(videoEl, overlayCanvas, callbacks) {
      this.video = videoEl;
      this.canvas = overlayCanvas;
      this.ctx = overlayCanvas.getContext('2d');
      this.cb = callbacks || {};

      // 離屏取樣畫布（降採樣處理確保 60fps 零卡頓）
      this.sampleCanvas = document.createElement('canvas');
      this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
      this.sampleW = 360;
      this.sampleH = 270;
      this.sampleCanvas.width = this.sampleW;
      this.sampleCanvas.height = this.sampleH;

      this.stream = null;
      this.running = false;
      this.virtualMode = false;
      this.facingMode = 'environment'; // 手機優先後鏡頭，桌機自動回退前鏡頭
      this.mirror = true;
      this.boxScale = 0.56; // AR 掃描框佔畫面短邊比例 (0.38 ~ 0.78)
      this.autoLock = true;
      this.motionAutoAdvance = true;

      // 當前互動模式：'scan'（六面引導掃描）、'guide'（體感追蹤指引）、'instant'（即時辨識分析）、'calibrate'（光線校準）
      this.mode = 'scan';
      this.scanTargetFace = 'F';
      this.calibrateTargetFace = null;

      // 體感指引目標狀態
      this.guideMove = null;
      this.expectedFront9 = null;
      this.beforeFront9 = null;
      this.guideMatchFrames = 0;
      this.guideCooldownUntil = 0;
      this.successFlashAlpha = 0;

      // 色彩基準（可由使用者透過環境校準更新）
      this.refLab = buildDefaultRefLab();
      this.hasCustomCalib = false;

      // 穩定鎖定追蹤器
      this.lastDetected9 = null;
      this.lastLabs9 = null;
      this.lastRgbs9 = null;
      this.stableKey = '';
      this.stableCount = 0;
      this.stableRequired = 14; // 約 0.55 秒穩定自動鎖定
      this.scanCooldownUntil = 0;

      // 光流 / 幀差動態能量（用來確認魔方靜止或正在轉動）
      this.prevFrameLuma = null;
      this.motionLevel = 0;

      // 虛擬鏡頭魔方狀態（Demo 體驗用）
      this.virtualFaceStickers = ['F', 'F', 'F', 'F', 'F', 'F', 'F', 'F', 'F'];
      this.virtualAnimOffset = 0;

      this.rafId = null;
      this.frameCounter = 0;
      this.fps = 0;
      this.fpsTime = performance.now();
    }

    // -----------------------------------------------------------------------
    // 攝影機啟停與虛擬體驗控制
    // -----------------------------------------------------------------------
    async startCamera(facing) {
      this.stop();
      this.virtualMode = false;
      if (facing) this.facingMode = facing;
      // 前鏡頭預設鏡像、後鏡頭預設不鏡像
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
        // 退而求其次嘗試任意可用鏡頭
        this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        this.mirror = true;
      }

      this.video.srcObject = this.stream;
      await this.video.play();

      // 依實際鏡頭方向微調鏡像（筆電 webcam 通常為前鏡）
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
      this.stableKey = '';
      this.stableCount = 0;
      this.guideMatchFrames = 0;
    }

    /** 校準指定顏色（讀取目前畫面正中央格的平均 Lab） */
    calibrateColorNow(faceCode) {
      if (!this.lastLabs9 || !this.lastLabs9[4]) return false;
      this.refLab[faceCode] = this.lastLabs9[4].slice();
      this.hasCustomCalib = true;
      return true;
    }

    resetCalibration() {
      this.refLab = buildDefaultRefLab();
      this.hasCustomCalib = false;
    }

    /** 手動立即鎖定目前 3x3 辨識結果 */
    captureNow() {
      if (!this.lastDetected9 || !this.lastLabs9) return null;
      this.successFlashAlpha = 0.85;
      this.scanCooldownUntil = performance.now() + 900;
      this.resetStability();
      return {
        colors9: this.lastDetected9.slice(),
        labs9: this.lastLabs9.map((l) => l.slice())
      };
    }

    // -----------------------------------------------------------------------
    // 抗反光取樣與混合色彩分類核心
    // -----------------------------------------------------------------------
    classifyPixel(r, g, b) {
      const lab = rgbToLab(r, g, b);
      const hsv = rgbToHsv(r, g, b);

      let bestFace = 'U';
      let bestScore = Infinity;

      const faces = Engine.FACES;
      for (let i = 0; i < 6; i++) {
        const f = faces[i];
        let d = deltaE(lab, this.refLab[f]);

        // 若尚未手動校準，加入光照物理先驗修正大幅提升白/黃與紅/橘辨識率
        if (!this.hasCustomCalib) {
          if (f === 'U') {
            // 白色特徵：低飽和度、高亮度
            if (hsv.s < 0.24 && hsv.v > 0.42) d *= 0.65;
            else if (hsv.s > 0.42) d += 34;
          } else if (f === 'D') {
            // 黃色特徵：色相約 40~75° 且具明顯飽和度
            if (hsv.h >= 38 && hsv.h <= 76 && hsv.s > 0.34 && hsv.v > 0.45) d *= 0.72;
            if (hsv.s < 0.24) d += 28;
          } else if (f === 'L') {
            // 橘色特徵：色相約 12~38°、高明度
            if (hsv.h >= 12 && hsv.h < 38 && hsv.s > 0.42) d *= 0.76;
          } else if (f === 'R') {
            // 紅色特徵：色相 0~12° 或 330~360°
            if ((hsv.h < 12 || hsv.h > 330) && hsv.s > 0.42) d *= 0.76;
          } else if (f === 'F') {
            // 綠色特徵：色相 85~168°
            if (hsv.h >= 85 && hsv.h <= 168 && hsv.s > 0.28) d *= 0.75;
          } else if (f === 'B') {
            // 藍色特徵：色相 185~258°
            if (hsv.h >= 185 && hsv.h <= 258 && hsv.s > 0.28) d *= 0.75;
          }
        }

        if (d < bestScore) {
          bestScore = d;
          bestFace = f;
        }
      }

      const confidence = Math.max(0, Math.min(1, 1 - bestScore / 85));
      return { face: bestFace, lab, confidence };
    }

    /**
     * 從 sampleCanvas 的 3x3 區域進行抗反光截尾平均取樣
     */
    sampleGrid9(imgData, w, h) {
      const boxSize = Math.min(w, h) * this.boxScale;
      const boxX = (w - boxSize) * 0.5;
      const boxY = (h - boxSize) * 0.5;
      const cell = boxSize / 3;

      const colors9 = new Array(9);
      const labs9 = new Array(9);
      const rgbs9 = new Array(9);
      const confs9 = new Array(9);
      const curLuma = new Float32Array(9);

      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          const idx = row * 3 + col;
          const cx = boxX + (col + 0.5) * cell;
          const cy = boxY + (row + 0.5) * cell;
          const half = cell * 0.18;

          // 採集 7x7 = 49 個像素並依亮度排序，剔除鏡面反光與陰影黑邊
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
          const trimLow = Math.floor(samples.length * 0.16);
          const trimHigh = Math.ceil(samples.length * 0.82);

          let sr = 0, sg = 0, sb = 0, sl = 0, cnt = 0;
          for (let k = trimLow; k < trimHigh; k++) {
            sr += samples[k].r;
            sg += samples[k].g;
            sb += samples[k].b;
            sl += samples[k].luma;
            cnt++;
          }

          const rAvg = Math.round(sr / cnt);
          const gAvg = Math.round(sg / cnt);
          const bAvg = Math.round(sb / cnt);
          curLuma[idx] = sl / cnt;

          const res = this.classifyPixel(rAvg, gAvg, bAvg);
          colors9[idx] = res.face;
          labs9[idx] = res.lab;
          rgbs9[idx] = [rAvg, gAvg, bAvg];
          confs9[idx] = res.confidence;
        }
      }

      // 計算畫面動態能量（判斷手持穩定度或轉動動作）
      if (this.prevFrameLuma) {
        let diffSum = 0;
        for (let i = 0; i < 9; i++) {
          diffSum += Math.abs(curLuma[i] - this.prevFrameLuma[i]);
        }
        this.motionLevel = this.motionLevel * 0.65 + (diffSum / 9) * 0.35;
      }
      this.prevFrameLuma = curLuma;

      return { colors9, labs9, rgbs9, confs9 };
    }

    /**
     * 全域 54 格最小代價平衡最佳化：
     * 利用掃描到的 6 個面中心塊真實 Lab 作為基準，確保每色精準分配 9 格，克服偏光與紅橘相近
     */
    static optimizeFullCubeColors(faceLabsMap, fallbackState) {
      const faces = Engine.FACES;
      // 確認六面皆有完整 9 格 Lab 資料
      for (let f = 0; f < 6; f++) {
        if (!faceLabsMap[faces[f]] || faceLabsMap[faces[f]].length !== 9) {
          return fallbackState.slice();
        }
      }

      // 6 個中心塊的真實 Lab 原點
      const centroids = {};
      for (let f = 0; f < 6; f++) {
        centroids[faces[f]] = faceLabsMap[faces[f]][4];
      }

      // 建立 48 個非中心格對 6 個中心色的 Delta-E 距離表
      const items = [];
      for (let f = 0; f < 6; f++) {
        const faceCode = faces[f];
        const labs = faceLabsMap[faceCode];
        for (let i = 0; i < 9; i++) {
          if (i === 4) continue;
          const dists = {};
          for (let c = 0; c < 6; c++) {
            dists[faces[c]] = deltaE(labs[i], centroids[faces[c]]);
          }
          items.push({ flatIdx: f * 9 + i, dists });
        }
      }

      // 先以最近距離做初始分配
      const assign = new Array(items.length);
      const counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
      for (let i = 0; i < items.length; i++) {
        let bestC = 'U', bestD = Infinity;
        for (let c = 0; c < 6; c++) {
          const fc = faces[c];
          if (items[i].dists[fc] < bestD) {
            bestD = items[i].dists[fc];
            bestC = fc;
          }
        }
        assign[i] = bestC;
        counts[bestC]++;
      }

      // 貪婪最小代價平衡：把超過 8 格的顏色，挑出轉移到不足 8 格顏色代價增幅最小的格子
      let guard = 0;
      while (guard++ < 60) {
        const over = faces.filter((c) => counts[c] > 8);
        const under = faces.filter((c) => counts[c] < 8);
        if (over.length === 0 || under.length === 0) break;

        let bestMove = null;
        let bestCostDelta = Infinity;

        for (let i = 0; i < items.length; i++) {
          const fromC = assign[i];
          if (counts[fromC] <= 8) continue;
          for (let u = 0; u < under.length; u++) {
            const toC = under[u];
            const costDelta = items[i].dists[toC] - items[i].dists[fromC];
            if (costDelta < bestCostDelta) {
              bestCostDelta = costDelta;
              bestMove = { i, fromC, toC };
            }
          }
        }

        if (!bestMove) break;
        assign[bestMove.i] = bestMove.toC;
        counts[bestMove.fromC]--;
        counts[bestMove.toC]++;
      }

      // 組裝回 54 格狀態陣列
      const result = new Array(54);
      for (let f = 0; f < 6; f++) {
        result[f * 9 + 4] = faces[f];
      }
      for (let i = 0; i < items.length; i++) {
        result[items[i].flatIdx] = assign[i];
      }
      return result;
    }

    // -----------------------------------------------------------------------
    // 繪製虛擬鏡頭模擬畫面（免實體攝影機也能實際透過像素辨識運作！）
    // -----------------------------------------------------------------------
    drawVirtualFeed(ctx, w, h, now) {
      // 深藍攝影棚模擬背景
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#0f172a');
      bg.addColorStop(0.5, '#1e293b');
      bg.addColorStop(1, '#0b1120');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // 輕微手持呼吸律動
      const swayX = Math.sin(now * 0.0018) * 3;
      const swayY = Math.cos(now * 0.0023) * 2.5;
      const boxSize = Math.min(w, h) * this.boxScale * 1.04;
      const x0 = (w - boxSize) * 0.5 + swayX;
      const y0 = (h - boxSize) * 0.5 + swayY;

      // 黑色魔方機身底座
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

          // 模擬自然微光反光帶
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
    // 主循環：取樣 -> 色彩辨識 -> 穩定自動鎖定 / 體感進階追蹤 -> AR HUD 繪製
    // -----------------------------------------------------------------------
    loop() {
      if (!this.running) return;
      const now = performance.now();

      // 計算 FPS
      this.frameCounter++;
      if (now - this.fpsTime >= 600) {
        this.fps = Math.round((this.frameCounter * 1000) / (now - this.fpsTime));
        this.frameCounter = 0;
        this.fpsTime = now;
      }

      // 1. 將影像或虛擬畫面畫到離屏 sampleCanvas 並讀取像素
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
        // 等比例裁切填滿 sampleCanvas（與 CSS object-fit: cover 一致）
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

        this.processLogic(sampleRes, now);

        if (this.cb.onFrame) {
          this.cb.onFrame({
            colors9: sampleRes.colors9,
            confs9: sampleRes.confs9,
            motion: this.motionLevel,
            fps: this.fps,
            stableRatio: Math.min(1, this.stableCount / this.stableRequired)
          });
        }
      }

      // 2. 繪製高解析度 AR 覆蓋層到主畫布
      this.renderOverlay(sampleRes, now);

      this.rafId = requestAnimationFrame(() => this.loop());
    }

    processLogic(sampleRes, now) {
      const colors9 = sampleRes.colors9;
      const key = colors9.join('');

      // 模式一：六面引導掃描模式（自動穩定鎖定）
      if (this.mode === 'scan' && this.autoLock && now > this.scanCooldownUntil) {
        const centerMatches = colors9[4] === this.scanTargetFace;
        const isStill = this.motionLevel < 12;

        if (centerMatches && isStill && key === this.stableKey) {
          this.stableCount++;
          if (this.stableCount >= this.stableRequired) {
            this.stableCount = 0;
            this.scanCooldownUntil = now + 1150;
            this.successFlashAlpha = 0.9;
            if (this.cb.onFaceAutoLocked) {
              this.cb.onFaceAutoLocked({
                face: this.scanTargetFace,
                colors9: colors9.slice(),
                labs9: sampleRes.labs9.map((l) => l.slice())
              });
            }
          }
        } else {
          this.stableKey = centerMatches ? key : '';
          this.stableCount = centerMatches && isStill ? 1 : 0;
        }
      }

      // 模式二：體感轉動追蹤指引模式（比對正面 9 格是否達到目標狀態）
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

        // 只有該步確實改變正面（非背面 B 轉動）才用正面色彩自動觸發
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
    // AR 覆蓋層視覺化繪製（3x3 科技瞄準框、色塊即時標籤、動態轉動大箭頭）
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

      // 若是虛擬體驗模式，直接把虛擬畫面繪製在底層
      if (this.virtualMode) {
        this.drawVirtualFeed(ctx, w, h, now);
      }

      const boxSize = Math.min(w, h) * this.boxScale;
      const bx = (w - boxSize) * 0.5;
      const by = (h - boxSize) * 0.5;
      const cell = boxSize / 3;

      // 輕暗化外框周圍，聚焦中央 3x3 掃描區
      ctx.fillStyle = 'rgba(5, 10, 20, 0.42)';
      ctx.fillRect(0, 0, w, by);
      ctx.fillRect(0, by + boxSize, w, h - (by + boxSize));
      ctx.fillRect(0, by, bx, boxSize);
      ctx.fillRect(bx + boxSize, by, w - (bx + boxSize), boxSize);

      // 繪製 3x3 AR 掃描格網與每格即時辨識結果
      const colors9 = sampleRes ? sampleRes.colors9 : null;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const idx = r * 3 + c;
          const x = bx + c * cell;
          const y = by + r * cell;
          const pad = cell * 0.09;

          const code = colors9 ? colors9[idx] : null;
          const info = code ? Engine.FACE_INFO[code] : null;

          // 外框細格線
          ctx.strokeStyle = idx === 4 ? 'rgba(0, 240, 255, 0.9)' : 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = idx === 4 ? 2.4 : 1.3;
          this.roundRect(ctx, x + pad, y + pad, cell - pad * 2, cell - pad * 2, 8);
          ctx.stroke();

          // 每格中央辨識色點與色名標籤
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

      // 四個科技感 L 形瞄準角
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

      // 掃描模式：顯示目標中心提示與穩定自動鎖定進度條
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

        // 上方浮動指引標籤
        const label = `請將【${tInfo.colorName}中心（${tInfo.name}）】對準中央框`;
        this.drawHudPill(ctx, w * 0.5, Math.max(24, by - 22), label, tInfo.hex, tInfo.text);
      }

      // 校準模式：高亮中央格提示
      if (this.mode === 'calibrate' && this.calibrateTargetFace) {
        const cInfo = Engine.FACE_INFO[this.calibrateTargetFace];
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3.5;
        this.roundRect(ctx, bx + cell + 4, by + cell + 4, cell - 8, cell - 8, 10);
        ctx.stroke();
        this.drawHudPill(ctx, w * 0.5, Math.max(24, by - 22), `將【${cInfo.colorName}】對準正中央格並按取樣`, cInfo.hex, cInfo.text);
      }

      // 體感指引模式：在鏡頭畫面上直接疊加巨型霓虹 AR 動態轉動箭頭！
      if (this.mode === 'guide' && this.guideMove) {
        this.drawARMoveOverlay(ctx, this.guideMove, bx, by, boxSize, cell, now);
        // 顯示預期配對進度光弧
        if (this.guideMatchFrames > 1) {
          const r2 = Math.min(1, this.guideMatchFrames / 10);
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(bx + boxSize * 0.5, by + boxSize * 0.5, boxSize * 0.53, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * r2);
          ctx.stroke();
        }
      }

      // 成功鎖定/完成一步時的綠色閃光特效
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
      ctx.font = '600 13px "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(text).width;
      const pw = tw + 36;
      const ph = 30;

      ctx.fillStyle = 'rgba(7, 13, 25, 0.85)';
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
      ctx.lineWidth = 1.2;
      this.roundRect(ctx, cx - pw * 0.5, cy - ph * 0.5, pw, ph, 15);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = dotColor || '#00f0ff';
      ctx.beginPath();
      ctx.arc(cx - pw * 0.5 + 15, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx - pw * 0.5 + 26, cy + 0.5);
      ctx.restore();
    }

    /** 繪製 AR 鏡頭上的動態流光轉動箭頭 */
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

      // 高亮欲轉動之層區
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
        // B 順時針從前看是逆時針（往左）
        if (!isCCW) drawCurvedArrow(cx, cy, size * 0.56, -Math.PI * 0.3, -Math.PI * 0.85, true);
        else drawCurvedArrow(cx, cy, size * 0.56, -Math.PI * 0.7, -Math.PI * 0.15, false);
      }

      // 若是轉 180°（x2），顯示顯眼黃色 180° 徽章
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

  global.VisionEngine = VisionEngine;
})(typeof window !== 'undefined' ? window : globalThis);
