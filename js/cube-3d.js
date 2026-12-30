/**
 * MotionRubiksCubeShen - 高質感純 Canvas 3D 互動魔方引擎
 * 支援 360° 拖曳視角、平滑層級旋轉動畫、3D 空間 AR 箭頭導引與 100% 座標同步
 */

(function (global) {
  'use strict';

  const Engine = global.CubeEngine;

  // 高飽和電競磁力魔方貼紙色彩
  const STICKER_COLORS = {
    U: { fill: '#f8fafc', hi: '#ffffff', shade: '#cbd5e1' }, // 白
    R: { fill: '#ef4444', hi: '#f87171', shade: '#b91c1c' }, // 紅
    F: { fill: '#22c55e', hi: '#4ade80', shade: '#15803d' }, // 綠
    D: { fill: '#facc15', hi: '#fde047', shade: '#ca8a04' }, // 黃
    L: { fill: '#f97316', hi: '#fb923c', shade: '#c2410c' }, // 橘
    B: { fill: '#3b82f6', hi: '#60a5fa', shade: '#1d4ed8' }, // 藍
    X: { fill: '#1e293b', hi: '#334155', shade: '#0f172a' }  // 未掃描/底色
  };

  // 3D 向量旋轉輔助函式
  function rotX(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  }
  function rotY(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  }
  function rotZ(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  // 解析某一個轉動指令對應的軸、層座標條件與目標旋轉角度（嚴格符合右手座標系）
  function parseMoveAnim(move) {
    const f = move[0];
    const mod = move.slice(1);
    const mult = mod === '2' ? 2 : mod === "'" ? -1 : 1;
    const halfPi = Math.PI / 2;

    // 驗證方向（與 cube-engine.js 一致）：
    // U 順時針 = 繞 +Y 轉 -90° (F->L)
    // D 順時針 = 繞 +Y 轉 +90° (F->R)
    // R 順時針 = 繞 +X 轉 -90° (F->U)
    // L 順時針 = 繞 +X 轉 +90° (U->F)
    // F 順時針 = 繞 +Z 轉 -90° (U->R)
    // B 順時針 = 繞 +Z 轉 +90° (U->L)
    switch (f) {
      case 'U': return { axis: 'y', layer: 1,  angle: -halfPi * mult, face: f };
      case 'D': return { axis: 'y', layer: -1, angle:  halfPi * mult, face: f };
      case 'R': return { axis: 'x', layer: 1,  angle: -halfPi * mult, face: f };
      case 'L': return { axis: 'x', layer: -1, angle:  halfPi * mult, face: f };
      case 'F': return { axis: 'z', layer: 1,  angle: -halfPi * mult, face: f };
      case 'B': return { axis: 'z', layer: -1, angle:  halfPi * mult, face: f };
      default:  return null;
    }
  }

  // 依據小方塊座標 (x,y,z) 與面方向，對應到 54 格貼紙索引
  function getStickerIndex(x, y, z, face) {
    if (face === 'U' && y === 1)  return 0  + (z + 1) * 3 + (x + 1);
    if (face === 'R' && x === 1)  return 9  + (1 - y) * 3 + (1 - z);
    if (face === 'F' && z === 1)  return 18 + (1 - y) * 3 + (x + 1);
    if (face === 'D' && y === -1) return 27 + (1 - z) * 3 + (x + 1);
    if (face === 'L' && x === -1) return 36 + (1 - y) * 3 + (z + 1);
    if (face === 'B' && z === -1) return 45 + (1 - y) * 3 + (1 - x);
    return -1;
  }

  // 六個面的單位四頂點（以局部小方塊中心為原點，大小 s）
  function buildFaceQuad(cx, cy, cz, face, halfSize, inset) {
    const h = halfSize;
    const d = halfSize - (inset || 0);
    switch (face) {
      case 'U': return [[cx - d, cy + h, cz - d], [cx + d, cy + h, cz - d], [cx + d, cy + h, cz + d], [cx - d, cy + h, cz + d]];
      case 'D': return [[cx - d, cy - h, cz + d], [cx + d, cy - h, cz + d], [cx + d, cy - h, cz - d], [cx - d, cy - h, cz - d]];
      case 'F': return [[cx - d, cy + d, cz + h], [cx + d, cy + d, cz + h], [cx + d, cy - d, cz + h], [cx - d, cy - d, cz + h]];
      case 'B': return [[cx + d, cy + d, cz - h], [cx - d, cy + d, cz - h], [cx - d, cy - d, cz - h], [cx + d, cy - d, cz - h]];
      case 'R': return [[cx + h, cy + d, cz + d], [cx + h, cy + d, cz - d], [cx + h, cy - d, cz - d], [cx + h, cy - d, cz + d]];
      case 'L': return [[cx - h, cy + d, cz - d], [cx - h, cy + d, cz + d], [cx - h, cy - d, cz + d], [cx - h, cy - d, cz - d]];
    }
    return [];
  }

  const FACE_NORMALS = {
    U: [0, 1, 0], D: [0, -1, 0],
    F: [0, 0, 1], B: [0, 0, -1],
    R: [1, 0, 0], L: [-1, 0, 0]
  };

  class Cube3DView {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ interactive: true, defaultYaw: -0.52, defaultPitch: 0.44 }, options || {});

      this.state = Engine.createSolvedState();
      this.yaw = this.opts.defaultYaw;
      this.pitch = this.opts.defaultPitch;
      this.targetYaw = this.yaw;
      this.targetPitch = this.pitch;

      // 當前指引高亮與動畫狀態
      this.guideMove = null;
      this.anim = null;       // { axis, layer, startAngle, endAngle, startTime, duration, onComplete }
      this.animQueue = [];
      this.pulsePhase = 0;

      this.isDragging = false;
      this.lastX = 0;
      this.lastY = 0;
      this.rafId = null;
      this.destroyed = false;

      if (this.opts.interactive) {
        this.bindPointer();
      }
      this.startLoop();
    }

    bindPointer() {
      const c = this.canvas;
      c.style.touchAction = 'none';

      c.addEventListener('pointerdown', (e) => {
        this.isDragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        c.setPointerCapture(e.pointerId);
      });

      c.addEventListener('pointermove', (e) => {
        if (!this.isDragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;

        this.targetYaw += dx * 0.011;
        this.targetPitch = Math.max(-1.25, Math.min(1.25, this.targetPitch + dy * 0.011));
      });

      const stop = (e) => {
        if (!this.isDragging) return;
        this.isDragging = false;
        try { c.releasePointerCapture(e.pointerId); } catch (err) {}
      };
      c.addEventListener('pointerup', stop);
      c.addEventListener('pointercancel', stop);
    }

    resetCamera(preset) {
      if (preset === 'front') {
        this.targetYaw = 0;
        this.targetPitch = 0;
      } else if (preset === 'back') {
        this.targetYaw = Math.PI - 0.52;
        this.targetPitch = 0.44;
      } else if (preset === 'bottom') {
        this.targetYaw = -0.52;
        this.targetPitch = -0.68;
      } else {
        this.targetYaw = this.opts.defaultYaw;
        this.targetPitch = this.opts.defaultPitch;
      }
    }

    /** 根據指引步驟智慧調整 3D 最佳觀察視角 */
    focusMoveCamera(move) {
      if (!move) return;
      const f = move[0];
      if (f === 'B') {
        this.targetYaw = -0.85;
        this.targetPitch = 0.48;
      } else if (f === 'L') {
        this.targetYaw = 0.58;
        this.targetPitch = 0.42;
      } else if (f === 'D') {
        this.targetYaw = -0.5;
        this.targetPitch = -0.32;
      } else {
        this.targetYaw = -0.54;
        this.targetPitch = 0.44;
      }
    }

    setState(state54) {
      this.state = state54.slice();
    }

    setGuideMove(move) {
      this.guideMove = move || null;
      if (move) this.focusMoveCamera(move);
    }

    /** 播放一次 3D 層級旋轉動畫（可選是否於結束時實際套用狀態） */
    animateMove(move, duration, applyAtEnd, onDone) {
      const info = parseMoveAnim(move);
      if (!info) {
        if (onDone) onDone();
        return;
      }
      this.anim = {
        move,
        axis: info.axis,
        layer: info.layer,
        targetAngle: info.angle,
        startTime: performance.now(),
        duration: duration || (move.endsWith('2') ? 680 : 520),
        applyAtEnd: applyAtEnd !== false,
        onDone
      };
    }

    /** 連續演示一串公式動畫（供七步教學圖鑑使用） */
    playSequence(moves, stepDuration, onEach, onFinish) {
      this.animQueue = moves.slice();
      const next = () => {
        if (this.animQueue.length === 0) {
          if (onFinish) onFinish();
          return;
        }
        const m = this.animQueue.shift();
        this.setGuideMove(m);
        if (onEach) onEach(m);
        this.animateMove(m, stepDuration || 460, true, () => {
          setTimeout(next, 110);
        });
      };
      next();
    }

    stopSequence() {
      this.animQueue = [];
      this.anim = null;
    }

    startLoop() {
      const tick = (now) => {
        if (this.destroyed) return;
        this.pulsePhase = (now * 0.004) % (Math.PI * 2);

        // 平滑追蹤視角
        this.yaw += (this.targetYaw - this.yaw) * 0.16;
        this.pitch += (this.targetPitch - this.pitch) * 0.16;

        // 處理層級動畫進度
        let activeAnimAngle = 0;
        let finishedAnim = null;
        if (this.anim) {
          const t = Math.min(1, (now - this.anim.startTime) / this.anim.duration);
          activeAnimAngle = this.anim.targetAngle * easeInOutCubic(t);
          if (t >= 1) {
            finishedAnim = this.anim;
            this.anim = null;
          }
        }

        this.render(finishedAnim ? 0 : activeAnimAngle, finishedAnim ? null : this.anim);

        if (finishedAnim) {
          if (finishedAnim.applyAtEnd) {
            this.state = Engine.applyMove(this.state, finishedAnim.move);
          }
          if (finishedAnim.onDone) finishedAnim.onDone();
        }

        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    destroy() {
      this.destroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
    }

    // 將世界座標轉換至相機空間與 2D 投影
    transformPoint(pt) {
      let p = rotY(pt, this.yaw);
      p = rotX(p, this.pitch);
      return p;
    }

    project(pt3, w, h, fov, dist) {
      const scale = fov / (dist - pt3[2]);
      return {
        x: w * 0.5 + pt3[0] * scale,
        y: h * 0.5 - pt3[1] * scale,
        z: pt3[2],
        scale
      };
    }

    render(animAngle, animObj) {
      const canvas = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(180, Math.round(rect.width || canvas.width || 320));
      const cssH = Math.max(180, Math.round(rect.height || canvas.height || 300));

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = this.ctx;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // 背景微弱科技光暈
      const rad = Math.min(cssW, cssH) * 0.45;
      const bgGrad = ctx.createRadialGradient(cssW * 0.5, cssH * 0.5, 10, cssW * 0.5, cssH * 0.5, rad);
      bgGrad.addColorStop(0, 'rgba(0, 240, 255, 0.11)');
      bgGrad.addColorStop(0.6, 'rgba(168, 85, 247, 0.04)');
      bgGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      const fov = Math.min(cssW, cssH) * 1.48;
      const camDist = 8.4;
      const guideInfo = this.guideMove ? parseMoveAnim(this.guideMove) : null;
      const quads = [];

      const facesList = ['U', 'D', 'F', 'B', 'R', 'L'];
      const cubieHalf = 0.485;

      for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
          for (let z = -1; z <= 1; z++) {
            if (x === 0 && y === 0 && z === 0) continue;

            // 檢查此小方塊是否屬於當前動畫層
            const inAnimLayer =
              animObj &&
              ((animObj.axis === 'x' && x === animObj.layer) ||
               (animObj.axis === 'y' && y === animObj.layer) ||
               (animObj.axis === 'z' && z === animObj.layer));

            // 檢查此小方塊是否屬於當前指引高亮層
            const inGuideLayer =
              !animObj &&
              guideInfo &&
              ((guideInfo.axis === 'x' && x === guideInfo.layer) ||
               (guideInfo.axis === 'y' && y === guideInfo.layer) ||
               (guideInfo.axis === 'z' && z === guideInfo.layer));

            const applyLayerRot = (pt) => {
              if (!inAnimLayer) return pt;
              if (animObj.axis === 'x') return rotX(pt, animAngle);
              if (animObj.axis === 'y') return rotY(pt, animAngle);
              return rotZ(pt, animAngle);
            };

            for (let fi = 0; fi < 6; fi++) {
              const f = facesList[fi];
              const sIdx = getStickerIndex(x, y, z, f);
              // 內部不可見面僅在動畫中才需要繪製暗色機身面
              if (sIdx === -1 && !animObj) continue;

              const n0 = applyLayerRot(FACE_NORMALS[f]);
              const nCam = this.transformPoint(n0);
              // 背面剔除（視線指向 -Z，面向相機者 nCam[2] > -0.15）
              if (nCam[2] < -0.18) continue;

              // 1. 黑色消光小方塊底面
              const basePts = buildFaceQuad(x, y, z, f, cubieHalf, 0).map((p) =>
                this.transformPoint(applyLayerRot(p))
              );
              const avgZ = (basePts[0][2] + basePts[1][2] + basePts[2][2] + basePts[3][2]) * 0.25;

              quads.push({
                z: avgZ - 0.002,
                pts: basePts.map((p) => this.project(p, cssW, cssH, fov, camDist)),
                isSticker: false,
                highlight: inGuideLayer,
                light: Math.max(0.25, nCam[2])
              });

              // 2. 彩色圓角貼紙面
              if (sIdx !== -1) {
                const colorCode = this.state[sIdx] || 'X';
                const stPts = buildFaceQuad(x, y, z, f, cubieHalf + 0.004, 0.068).map((p) =>
                  this.transformPoint(applyLayerRot(p))
                );
                const stAvgZ = (stPts[0][2] + stPts[1][2] + stPts[2][2] + stPts[3][2]) * 0.25;
                quads.push({
                  z: stAvgZ + 0.004,
                  pts: stPts.map((p) => this.project(p, cssW, cssH, fov, camDist)),
                  isSticker: true,
                  colorCode,
                  highlight: inGuideLayer,
                  light: Math.max(0.35, 0.55 + nCam[2] * 0.45)
                });
              }
            }
          }
        }
      }

      // 由遠到近深度排序（Painter's Algorithm）
      quads.sort((a, b) => a.z - b.z);

      const glowAlpha = 0.35 + 0.35 * Math.sin(this.pulsePhase * 2);

      for (let i = 0; i < quads.length; i++) {
        const q = quads[i];
        const p = q.pts;

        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        ctx.lineTo(p[1].x, p[1].y);
        ctx.lineTo(p[2].x, p[2].y);
        ctx.lineTo(p[3].x, p[3].y);
        ctx.closePath();

        if (!q.isSticker) {
          ctx.fillStyle = q.highlight ? '#16243d' : '#0b101b';
          ctx.fill();
          ctx.strokeStyle = q.highlight
            ? `rgba(0, 240, 255, ${0.45 + glowAlpha * 0.4})`
            : 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = q.highlight ? 1.4 : 0.8;
          ctx.stroke();
        } else {
          const pal = STICKER_COLORS[q.colorCode] || STICKER_COLORS.X;
          const grad = ctx.createLinearGradient(p[0].x, p[0].y, p[2].x, p[2].y);
          grad.addColorStop(0, pal.hi);
          grad.addColorStop(0.55, pal.fill);
          grad.addColorStop(1, pal.shade);
          ctx.fillStyle = grad;
          ctx.fill();

          if (q.highlight) {
            ctx.strokeStyle = `rgba(0, 240, 255, ${0.5 + glowAlpha * 0.5})`;
            ctx.lineWidth = 1.6;
            ctx.stroke();
          } else {
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        }
      }

      // 若有指引步驟且目前非旋轉動畫中，於 3D 魔方表面繪製空間動態流光箭頭
      if (this.guideMove && !animObj) {
        this.draw3DGuideArrow(ctx, this.guideMove, cssW, cssH, fov, camDist);
      }

      ctx.restore();
    }

    /** 在 3D 空間投影出貼合魔方表面的動態導引箭頭 */
    draw3DGuideArrow(ctx, move, w, h, fov, dist) {
      const f = move[0];
      const mod = move.slice(1);
      const isCCW = mod === "'";
      const isDouble = mod === '2';

      // 依據不同轉動層，定義 3D 空間的弧形箭頭起終點路徑（距離表面稍突出 1.68）
      const pts3D = [];
      const steps = 16;
      const r = 1.72;

      for (let i = 0; i <= steps; i++) {
        const u = i / steps; // 0 -> 1
        // 讓箭頭依旋轉方向前進
        const dir = isCCW ? -1 : 1;
        let pt = [0, 0, 0];

        if (f === 'R') {
          // 貼著右層前緣到頂緣向上（順時針：F -> U）
          const ang = -0.55 * dir + u * 1.15 * dir;
          pt = [1.05, Math.sin(ang) * r, Math.cos(ang) * r];
        } else if (f === 'L') {
          // 左層順時針：U -> F（向下）
          const ang = 0.55 * dir - u * 1.15 * dir;
          pt = [-1.05, Math.sin(ang) * r, Math.cos(ang) * r];
        } else if (f === 'U') {
          // 頂層順時針：F -> L（往左）
          const ang = 0.6 * dir - u * 1.2 * dir;
          pt = [Math.sin(ang) * r, 1.05, Math.cos(ang) * r];
        } else if (f === 'D') {
          // 底層順時針：F -> R（往右）
          const ang = -0.6 * dir + u * 1.2 * dir;
          pt = [Math.sin(ang) * r, -1.05, Math.cos(ang) * r];
        } else if (f === 'F') {
          // 前面順時針：U -> R
          const ang = (Math.PI * 0.65) - u * (Math.PI * 0.85) * dir;
          pt = [Math.cos(ang) * 1.25, Math.sin(ang) * 1.25, 1.65];
        } else if (f === 'B') {
          // 背面順時針：U -> L
          const ang = (Math.PI * 0.35) + u * (Math.PI * 0.85) * dir;
          pt = [Math.cos(ang) * 1.25, Math.sin(ang) * 1.25, -1.65];
        }

        const pCam = this.transformPoint(pt);
        pts3D.push(this.project(pCam, w, h, fov, dist));
      }

      if (pts3D.length < 2) return;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // 外圈霓虹發光
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 14;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.moveTo(pts3D[0].x, pts3D[0].y);
      for (let i = 1; i < pts3D.length; i++) {
        ctx.lineTo(pts3D[i].x, pts3D[i].y);
      }
      ctx.stroke();

      // 內層高亮白芯
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // 箭頭尖端
      const tip = pts3D[pts3D.length - 1];
      const prev = pts3D[pts3D.length - 3];
      const ang2D = Math.atan2(tip.y - prev.y, tip.x - prev.x);
      const headLen = 14;

      ctx.fillStyle = '#00f0ff';
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(tip.x - headLen * Math.cos(ang2D - 0.5), tip.y - headLen * Math.sin(ang2D - 0.5));
      ctx.lineTo(tip.x - headLen * Math.cos(ang2D + 0.5), tip.y - headLen * Math.sin(ang2D + 0.5));
      ctx.closePath();
      ctx.fill();

      // 如果是 180° 轉兩下，於中段加上「x2」發光徽章
      if (isDouble) {
        const mid = pts3D[Math.floor(pts3D.length / 2)];
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mid.x, mid.y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#facc15';
        ctx.font = 'bold 12px Orbitron, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('x2', mid.x, mid.y + 1);
      }

      ctx.restore();
    }
  }

  global.Cube3DView = Cube3DView;
})(typeof window !== 'undefined' ? window : globalThis);
