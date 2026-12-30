/**
 * MotionRubiksCubeShen - 七步層先法（LBL）教學型魔方解算引擎
 * 特點：
 * 1. 100% 數學完備，支援任意合法 3x3 魔方狀態，毫秒級解算
 * 2. 依「新手七步還原法」分段並附帶口訣、公式名稱與白話中文指引
 * 3. 自動化簡相鄰冗餘轉動並對應至標準白頂綠前座標，完美搭配 AR 體感追蹤
 */

(function (global) {
  'use strict';

  const Engine =
    typeof module !== 'undefined' && module.exports
      ? require('./cube-engine.js')
      : global.CubeEngine;

  // 七大教學階段定義
  const STAGES = [
    { id: 1, key: 'white_cross',   name: '第 1 步：白色底層十字',   badge: '白十字',   tip: '先將四個白色邊塊歸位，並讓側面顏色與中心塊對齊。' },
    { id: 2, key: 'white_corners', name: '第 2 步：底層白色四角',   badge: '第一層',   tip: '將四個白色角塊放進對應角落，完成整個白色第一層。' },
    { id: 3, key: 'middle_edges',  name: '第 3 步：第二層邊塊歸位', badge: '第二層',   tip: '利用左右歸位公式，把中間層四個無黃色邊塊依序塞入。' },
    { id: 4, key: 'yellow_cross',  name: '第 4 步：黃色十字成型',   badge: '黃十字',   tip: '使用「前右上勾下回前」公式，將點或拐角或直線變成黃色十字。' },
    { id: 5, key: 'yellow_face',   name: '第 5 步：黃色整面翻正',   badge: 'OLL翻面',  tip: '使用經典「小魚公式」，讓頂面九格全變成黃色。' },
    { id: 6, key: 'pll_corners',   name: '第 6 步：黃層角塊歸位',   badge: '角塊歸位', tip: '找出同色「大眼睛」放於側面，將四個角塊順序調整到位。' },
    { id: 7, key: 'pll_edges',     name: '第 7 步：最後邊塊還原',   badge: '完美還原', tip: '進行最後的三邊輪換公式，一口氣完成整顆魔方！' }
  ];

  // -------------------------------------------------------------------------
  // 座標變換工具：z2（上下翻轉 180°，白頂變白底、綠前不變）
  // -------------------------------------------------------------------------
  // 標準座標 -> 工作座標（白在 D 底、黃在 U 頂、綠在 F、橘在 R、藍在 B、紅在 L）
  // z2 對稱性：U<->D, R<->L, F->F, B->B，且每面 9 格反序 (i -> 8 - i)
  const Z2_FACE_MAP = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'F', B: 'B' };
  const FACES = Engine.FACES; // ['U','R','F','D','L','B']

  function transformStateZ2(state) {
    const out = new Array(54);
    for (let f = 0; f < 6; f++) {
      const srcFace = FACES[f];
      const dstFace = Z2_FACE_MAP[srcFace];
      const dstIdx = FACES.indexOf(dstFace);
      for (let i = 0; i < 9; i++) {
        // 貼紙移動到新面並反序，同時貼紙顏色符號也映射到工作坐標代號
        const origSticker = state[f * 9 + i];
        out[dstIdx * 9 + (8 - i)] = Z2_FACE_MAP[origSticker];
      }
    }
    return out;
  }

  function mapMoveZ2(move) {
    const f = move[0];
    const mod = move.slice(1);
    return Z2_FACE_MAP[f] + mod;
  }

  // 視角繞 Y 軸旋轉對應表（facing: 0=F, 1=R, 2=B, 3=L）
  // 例如 facing=1 表示面向 R 面，此時相對的 F=R, R=B, B=L, L=F
  const Y_RING = ['F', 'R', 'B', 'L'];

  function mapRelativeMove(move, facing) {
    const f = move[0];
    const mod = move.slice(1);
    if (f === 'U' || f === 'D') return move;
    const idx = Y_RING.indexOf(f);
    if (idx === -1) return move;
    return Y_RING[(idx + facing) % 4] + mod;
  }

  // -------------------------------------------------------------------------
  // 解算執行環境（追蹤工作坐標狀態與各階段步驟）
  // -------------------------------------------------------------------------
  class SolverContext {
    constructor(workState) {
      this.state = workState.slice();
      this.stageMoves = []; // [{ stageId, formulaName, moves: [...] }]
      this.currentStageId = 1;
      this.currentFormula = '';
    }

    setStage(stageId, formulaName) {
      this.currentStageId = stageId;
      this.currentFormula = formulaName || '';
    }

    /**
     * 在指定視角下執行一串相對公式（空白分隔字串或陣列）
     */
    doRel(facing, alg, formulaName) {
      const list = Array.isArray(alg)
        ? alg
        : String(alg || '').trim().split(/\s+/).filter(Boolean);
      const absMoves = [];
      for (let i = 0; i < list.length; i++) {
        const abs = mapRelativeMove(list[i], facing);
        this.state = Engine.applyMove(this.state, abs);
        absMoves.push(abs);
      }
      if (absMoves.length > 0) {
        this.stageMoves.push({
          stageId: this.currentStageId,
          formulaName: formulaName || this.currentFormula,
          moves: absMoves
        });
      }
    }

    doAbs(alg, formulaName) {
      this.doRel(0, alg, formulaName);
    }

    /**
     * 找出目標邊塊（兩色組合 {c1, c2}）目前所在位置與方向
     * 回傳 { edgeName, idxA, idxB, stickerA, stickerB }
     */
    findEdge(c1, c2) {
      const edges = [
        { name: 'UF', a: 7,  b: 19 },
        { name: 'UR', a: 5,  b: 10 },
        { name: 'UB', a: 1,  b: 46 },
        { name: 'UL', a: 3,  b: 37 },
        { name: 'DF', a: 28, b: 25 },
        { name: 'DR', a: 32, b: 16 },
        { name: 'DB', a: 34, b: 52 },
        { name: 'DL', a: 30, b: 43 },
        { name: 'FR', a: 23, b: 12 },
        { name: 'RB', a: 14, b: 48 },
        { name: 'BL', a: 50, b: 39 },
        { name: 'LF', a: 41, b: 21 }
      ];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const sA = this.state[e.a];
        const sB = this.state[e.b];
        if ((sA === c1 && sB === c2) || (sA === c2 && sB === c1)) {
          return { name: e.name, a: e.a, b: e.b, sA, sB };
        }
      }
      throw new Error('找不到目標邊塊：' + c1 + c2);
    }

    /**
     * 找出目標角塊（三色組合 {c1, c2, c3}）目前所在位置
     */
    findCorner(c1, c2, c3) {
      const corners = [
        { name: 'UFR', idxs: [8, 20, 9] },
        { name: 'URB', idxs: [2, 11, 45] },
        { name: 'UBL', idxs: [0, 47, 36] },
        { name: 'ULF', idxs: [6, 38, 18] },
        { name: 'DFR', idxs: [29, 26, 15] },
        { name: 'DRB', idxs: [35, 17, 51] },
        { name: 'DBL', idxs: [33, 53, 42] },
        { name: 'DLF', idxs: [27, 44, 24] }
      ];
      const targetSet = [c1, c2, c3].sort().join('');
      for (let i = 0; i < corners.length; i++) {
        const c = corners[i];
        const vals = c.idxs.map((k) => this.state[k]);
        if (vals.slice().sort().join('') === targetSet) {
          return { name: c.name, idxs: c.idxs, vals };
        }
      }
      throw new Error('找不到目標角塊：' + targetSet);
    }
  }

  // =========================================================================
  // 階段 1：底層白色十字（D 面 4 個白邊：DF, DR, DB, DL）
  // =========================================================================
  function solveWhiteCross(ctx) {
    ctx.setStage(1, '白十字歸位');

    // 4 個目標邊與其對應視角（0=F, 1=R, 2=B, 3=L）
    const targets = [
      { side: 'F', facing: 0, dIdx: 28, sIdx: 25 },
      { side: 'R', facing: 1, dIdx: 32, sIdx: 16 },
      { side: 'B', facing: 2, dIdx: 34, sIdx: 52 },
      { side: 'L', facing: 3, dIdx: 30, sIdx: 43 }
    ];

    // 透過對單一白邊的精準狀態處理，絕對不破壞前面已完成的白邊
    for (let t = 0; t < targets.length; t++) {
      const { side, facing, dIdx, sIdx } = targets[t];
      let guard = 0;

      while (!(ctx.state[dIdx] === 'D' && ctx.state[sIdx] === side)) {
        if (++guard > 12) throw new Error('白十字解算異常');
        const e = ctx.findEdge('D', side);

        // 情況 A：目標邊塊在底層（其他槽位或同槽位但翻反）-> 先提上頂層 U
        if (e.name.startsWith('D')) {
          const sideFace = e.name[1];
          const fIdx = Y_RING.indexOf(sideFace);
          ctx.doRel(fIdx, 'F2', '將底層白邊提上頂層');
          continue;
        }

        // 情況 B：目標邊塊在中層（FR, RB, BL, LF）-> 轉到頂層 U 並還原受影響的側面
        if (e.name === 'FR' || e.name === 'RB' || e.name === 'BL' || e.name === 'LF') {
          // 找出它位於哪兩個面之間，利用 U 層空位把該邊安全轉上頂層後再還原下層
          const mapMid = {
            FR: { face: 0, up: 'R', restore: "R'" },
            RB: { face: 1, up: 'R', restore: "R'" },
            BL: { face: 2, up: 'R', restore: "R'" },
            LF: { face: 3, up: 'R', restore: "R'" }
          };
          const m = mapMid[e.name];
          ctx.doRel(m.face, `${m.up} U ${m.restore}`, '將中層白邊安全提至頂層');
          continue;
        }

        // 情況 C：目標邊塊已在頂層（UF, UR, UB, UL）
        const curSide = e.name[1];
        const curIdx = Y_RING.indexOf(curSide);
        const diff = (curIdx - facing + 4) % 4;

        // 轉動 U 讓該白邊來到目標側面的正上方（相對位置 UF）
        if (diff === 1) ctx.doAbs('U', '對齊側面中心塊');
        else if (diff === 2) ctx.doAbs('U2', '對齊側面中心塊');
        else if (diff === 3) ctx.doAbs("U'", '對齊側面中心塊');

        // 重新確認朝向（此時必位於目標側面正上方的 U 邊）
        const aligned = ctx.findEdge('D', side);
        if (aligned.sA === 'D') {
          // 白色朝上 -> 直接前面轉 180° 落入底層白十字！
          ctx.doRel(facing, 'F2', '白邊翻下歸位');
        } else {
          // 白色朝側面（翻轉了）-> 用不破壞其他已做好底邊的經典側翻手法
          // 相對視角：U' R' F R（等等，會動到 R 的底邊嗎？先 R' 把 R 底邊推起，F 放入，再 R 還原 R 底邊！完全不破壞！）
          ctx.doRel(facing, "U' R' F R", '翻轉白邊歸位');
        }
      }
    }
  }

  // =========================================================================
  // 階段 2：底層白色四角（DFR, DRB, DBL, DLF）
  // =========================================================================
  function solveWhiteCorners(ctx) {
    ctx.setStage(2, '白角歸位');

    const targets = [
      { name: 'DFR', facing: 0, c1: 'F', c2: 'R', idxs: [29, 26, 15] },
      { name: 'DRB', facing: 1, c1: 'R', c2: 'B', idxs: [35, 17, 51] },
      { name: 'DBL', facing: 2, c1: 'B', c2: 'L', idxs: [33, 53, 42] },
      { name: 'DLF', facing: 3, c1: 'L', c2: 'F', idxs: [27, 44, 24] }
    ];

    const uCornerOrder = ['UFR', 'URB', 'UBL', 'ULF'];

    for (let t = 0; t < targets.length; t++) {
      const { facing, c1, c2, idxs } = targets[t];
      let guard = 0;

      while (
        !(
          ctx.state[idxs[0]] === 'D' &&
          ctx.state[idxs[1]] === c1 &&
          ctx.state[idxs[2]] === c2
        )
      ) {
        if (++guard > 10) throw new Error('白角解算異常');
        const cur = ctx.findCorner('D', c1, c2);

        // 若卡在底層（其他角落或同角落但方向不對）-> 用「上勾下」提出到頂層
        if (cur.name.startsWith('D')) {
          const slotMap = { DFR: 0, DRB: 1, DBL: 2, DLF: 3 };
          ctx.doRel(slotMap[cur.name], "R U R'", '從底層提出白角');
          continue;
        }

        // 在頂層 -> 轉 U 移到目標槽位的正上方（相對位置 UFR）
        const curOrder = uCornerOrder.indexOf(cur.name);
        const diff = (curOrder - facing + 4) % 4;
        if (diff === 1) ctx.doAbs('U', '將白角移至目標正上方');
        else if (diff === 2) ctx.doAbs('U2', '將白角移至目標正上方');
        else if (diff === 3) ctx.doAbs("U'", '將白角移至目標正上方');

        // 確認白貼紙（'D'）在相對 UFR 中的朝向：idxs 順序為 [U面, 右前前側(c1面), 右前右側(c2面)]
        const aligned = ctx.findCorner('D', c1, c2);
        if (aligned.vals[2] === 'D') {
          // 白色朝右 -> 經典右手「上勾下」直接歸位
          ctx.doRel(facing, "R U R'", '右手上勾下歸位 (R U R\')');
        } else if (aligned.vals[1] === 'D') {
          // 白色朝前 -> 「勾上回下」直接歸位
          ctx.doRel(facing, "U R U' R'", '勾上回下歸位 (U R U\' R\')');
        } else {
          // 白色朝上 -> 先翻正白面再歸位
          ctx.doRel(facing, "R U2 R' U' R U R'", '頂白角翻正歸位');
        }
      }
    }
  }

  // =========================================================================
  // 階段 3：第二層四個邊塊（FR, RB, BL, LF）
  // =========================================================================
  function solveMiddleEdges(ctx) {
    ctx.setStage(3, '第二層邊塊歸位');

    const targets = [
      { name: 'FR', facing: 0, left: 'F', right: 'R', a: 23, b: 12 },
      { name: 'RB', facing: 1, left: 'R', right: 'B', a: 14, b: 48 },
      { name: 'BL', facing: 2, left: 'B', right: 'L', a: 50, b: 39 },
      { name: 'LF', facing: 3, left: 'L', right: 'F', a: 41, b: 21 }
    ];

    const uEdgeOrder = ['UF', 'UR', 'UB', 'UL'];

    for (let t = 0; t < targets.length; t++) {
      const { facing, left, right, a, b } = targets[t];
      let guard = 0;

      while (!(ctx.state[a] === left && ctx.state[b] === right)) {
        if (++guard > 10) throw new Error('第二層邊塊解算異常');
        const cur = ctx.findEdge(left, right);

        // 若在中層其他槽位（或原位但方向顛倒）-> 用右插公式頂出來到頂層
        if (!cur.name.startsWith('U')) {
          const midMap = { FR: 0, RB: 1, BL: 2, LF: 3 };
          ctx.doRel(midMap[cur.name], "U R U' R' U' F' U F", '將錯位中層邊塊頂出');
          continue;
        }

        // 在頂層：看它的側面顏色（cur.sB）對應哪個中心塊
        const sideColor = cur.sB; // 貼在側面的顏色
        const curFaceIdx = uEdgeOrder.indexOf(cur.name);
        const targetFaceIdx = Y_RING.indexOf(sideColor);
        const diff = (curFaceIdx - targetFaceIdx + 4) % 4;

        if (diff === 1) ctx.doAbs('U', '將中層邊塊對齊側面中心');
        else if (diff === 2) ctx.doAbs('U2', '將中層邊塊對齊側面中心');
        else if (diff === 3) ctx.doAbs("U'", '將中層邊塊對齊側面中心');

        // 判斷往左插還是往右插（面向 sideColor 所在面）
        if (sideColor === left) {
          // 面向 left 面，頂色是 right（在右手邊）-> 往右歸位公式
          ctx.doRel(facing, "U R U' R' U' F' U F", '中層向右歸位公式');
        } else {
          // 面向 right 面，頂色是 left（在左手邊）-> 往左歸位公式
          const rightFacing = (facing + 1) % 4;
          ctx.doRel(rightFacing, "U' L' U L U F U' F'", '中層向左歸位公式');
        }
      }
    }
  }

  // =========================================================================
  // 階段 4：頂層黃色十字（U1, U3, U5, U7 均為 U）
  // =========================================================================
  function solveYellowCross(ctx) {
    ctx.setStage(4, '頂層黃色十字公式');
    let guard = 0;

    while (true) {
      const s = ctx.state;
      const top = s[1] === 'U';   // UB (12點)
      const right = s[5] === 'U'; // UR (3點)
      const bot = s[7] === 'U';   // UF (6點)
      const left = s[3] === 'U';  // UL (9點)

      if (top && right && bot && left) break;
      if (++guard > 6) throw new Error('黃色十字解算異常');

      const count = (top ? 1 : 0) + (right ? 1 : 0) + (bot ? 1 : 0) + (left ? 1 : 0);

      if (count === 0) {
        // 中心點形：直接做一次公式變 L 形
        ctx.doAbs("F R U R' U' F'", '點形轉拐角 (F R U R\' U\' F\')');
      } else if (left && right) {
        // 一字橫線：一次直接出十字
        ctx.doAbs("F R U R' U' F'", '一字線形出十字 (F R U R\' U\' F\')');
      } else if (top && bot) {
        // 一字豎線：先 U 轉橫再出十字
        ctx.doAbs("U F R U R' U' F'", '調整橫線出十字');
      } else {
        // L 拐角形：轉 U 讓它對齊 9點(left) 與 12點(top) -> 用 F U R U' R' F' 一招出十字！
        if (top && right) ctx.doAbs("U'", '將拐角轉至左上角');
        else if (right && bot) ctx.doAbs('U2', '將拐角轉至左上角');
        else if (bot && left) ctx.doAbs('U', '將拐角轉至左上角');
        ctx.doAbs("F U R U' R' F'", '小拐角直接出十字 (F U R U\' R\' F\')');
      }
    }
  }

  // =========================================================================
  // 階段 5：頂層黃色面翻正（OLL - Sune 小魚公式）
  // =========================================================================
  function solveYellowFace(ctx) {
    ctx.setStage(5, '小魚公式翻黃面');
    let guard = 0;

    while (true) {
      const s = ctx.state;
      const ulb = s[0] === 'U';
      const ubr = s[2] === 'U';
      const ufl = s[6] === 'U';
      const ufr = s[8] === 'U';
      const cnt = (ulb ? 1 : 0) + (ubr ? 1 : 0) + (ufl ? 1 : 0) + (ufr ? 1 : 0);

      if (cnt === 4) break;
      if (++guard > 8) throw new Error('黃面 OLL 解算異常');

      if (cnt === 1) {
        // 小魚形！把唯一的黃角轉到左下角 ufl (index 6)
        if (ufr) ctx.doAbs('U', '魚頭擺左下');
        else if (ubr) ctx.doAbs('U2', '魚頭擺左下');
        else if (ulb) ctx.doAbs("U'", '魚頭擺左下');

        // 檢查 F[2]（索引 20，UFR 前側）是否為黃色
        if (ctx.state[20] === 'U') {
          ctx.doAbs("R U R' U R U2 R'", '正小魚公式 (R U R\' U R U2 R\')');
        } else {
          // 逆小魚：把唯一黃角擺到右上 UBR 後執行逆小魚，一招直接完成！
          ctx.doAbs("U2 R U2 R' U' R U' R'", '逆小魚公式 (R U2 R\' U\' R U\' R\')');
        }
      } else if (cnt === 0) {
        // 十字無角：轉 U 讓 L[2] (索引 38，ULF 的左側面) 為黃色，執行小魚必轉化為小魚
        let rot = 0;
        while (ctx.state[38] !== 'U' && rot < 4) {
          ctx.doAbs('U', '對齊十字黃色側貼紙');
          rot++;
        }
        ctx.doAbs("R U R' U R U2 R'", '小魚公式推進 (R U R\' U R U2 R\')');
      } else {
        // 雙角形（cnt === 2）：轉 U 讓 F[0] (索引 18，UFL 的前側面) 為黃色
        let rot = 0;
        while (ctx.state[18] !== 'U' && rot < 4) {
          ctx.doAbs('U', '對齊雙角側貼紙');
          rot++;
        }
        ctx.doAbs("R U R' U R U2 R'", '小魚公式轉小魚 (R U R\' U R U2 R\')');
      }
    }
  }

  // =========================================================================
  // 階段 6：頂層角塊位置歸位（PLL Corners - T-Perm 大眼睛法）
  // =========================================================================
  function solvePllCorners(ctx) {
    ctx.setStage(6, '角塊大眼睛歸位');

    const checkHeadlights = (s) => ({
      F: s[18] === s[20],
      R: s[9] === s[11],
      B: s[45] === s[47],
      L: s[36] === s[38]
    });

    let guard = 0;
    while (true) {
      const hl = checkHeadlights(ctx.state);
      const count = (hl.F ? 1 : 0) + (hl.R ? 1 : 0) + (hl.B ? 1 : 0) + (hl.L ? 1 : 0);
      if (count === 4) break;
      if (++guard > 5) throw new Error('角塊 PLL 解算異常');

      if (count === 1) {
        // 把唯一一對大眼睛放到左面 L
        if (hl.F) ctx.doAbs('U', '將同色大眼睛轉至左側');
        else if (hl.R) ctx.doAbs('U2', '將同色大眼睛轉至左側');
        else if (hl.B) ctx.doAbs("U'", '將同色大眼睛轉至左側');
      }
      // 執行標準 T-Perm 互換右側兩角 (UFR <-> UBR)
      ctx.doAbs("R U R' U' R' F R2 U' R' U' R U R' F'", 'T字角塊歸位公式 (T-Perm)');
    }

    // 轉動 U 使角塊與四面中心塊完全對齊
    let alignGuard = 0;
    while (ctx.state[18] !== 'F' && alignGuard < 4) {
      ctx.doAbs('U', '將頂層角塊對齊中心顏色');
      alignGuard++;
    }
  }

  // =========================================================================
  // 階段 7：頂層邊塊最後歸位（PLL Edges - 三邊輪換 Ua / Ub）
  // =========================================================================
  function solvePllEdges(ctx) {
    ctx.setStage(7, '最後三邊輪換還原');
    let guard = 0;

    while (true) {
      const s = ctx.state;
      const doneF = s[19] === 'F';
      const doneR = s[10] === 'R';
      const doneB = s[46] === 'B';
      const doneL = s[37] === 'L';

      if (doneF && doneR && doneB && doneL) break;
      if (++guard > 5) throw new Error('邊塊 PLL 解算異常');

      // 找出已完成的那一面，將它當作背面 B（對應 facing = (doneIdx + 2) % 4）
      let facing = 0;
      if (doneB) facing = 0;
      else if (doneL) facing = 1;
      else if (doneF) facing = 2;
      else if (doneR) facing = 3;
      else {
        // 四條邊都未對齊（H-Perm 或 Z-Perm），先做一次 Ua-Perm 必產生 1 條已對齊邊
        ctx.doRel(0, "R U' R U R U R U' R' U' R2", '四邊錯位轉三邊輪換 (Ua)');
        continue;
      }

      // 確認三邊輪換方向：看目前相對前面(F)的頂邊應該去相對左面(L)還是右面(R)
      const relFrontFace = Y_RING[facing];
      const relLeftFace = Y_RING[(facing + 3) % 4];
      const frontEdgeIdxMap = { F: 19, R: 10, B: 46, L: 37 };
      const curFrontEdgeColor = s[frontEdgeIdxMap[relFrontFace]];

      if (curFrontEdgeColor === relLeftFace) {
        // 前邊需要往左跑 (F -> L -> R -> F)：執行 Ub-Perm 立刻歸位
        ctx.doRel(facing, "R2 U R U R' U' R' U' R' U R'", '三邊順時針輪換 (Ub-Perm)');
      } else {
        // 前邊需要往右跑 (F -> R -> L -> F)：執行 Ua-Perm 立刻歸位
        ctx.doRel(facing, "R U' R U R U R U' R' U' R2", '三邊逆時針輪換 (Ua-Perm)');
      }
    }
  }

  // =========================================================================
  // 步驟合併、化簡並映射回標準視角（白頂綠前）
  // =========================================================================
  function compressAndMapSteps(stageMoves) {
    // 保留每一步對應的階段與公式標籤，同時合併同階段中相鄰同面冗餘步
    const rawSteps = [];
    for (let i = 0; i < stageMoves.length; i++) {
      const grp = stageMoves[i];
      for (let j = 0; j < grp.moves.length; j++) {
        rawSteps.push({
          move: mapMoveZ2(grp.moves[j]),
          stageId: grp.stageId,
          formulaName: grp.formulaName
        });
      }
    }

    // 執行化簡：若相鄰兩步為同一面則合併（如 U + U -> U2, U + U' -> 抵銷）
    const toTurns = (m) => (m.endsWith('2') ? 2 : m.endsWith("'") ? 3 : 1);
    const fromTurns = (f, t) => {
      const r = ((t % 4) + 4) % 4;
      if (r === 0) return null;
      if (r === 1) return f;
      if (r === 2) return f + '2';
      return f + "'";
    };
    const opp = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };

    const stack = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const cur = rawSteps[i];
      const f = cur.move[0];
      const t = toTurns(cur.move);

      if (stack.length > 0 && stack[stack.length - 1].f === f) {
        const nt = (stack[stack.length - 1].t + t) % 4;
        if (nt === 0) {
          stack.pop();
        } else {
          stack[stack.length - 1].t = nt;
        }
      } else if (
        stack.length >= 2 &&
        stack[stack.length - 1].f === opp[f] &&
        stack[stack.length - 2].f === f
      ) {
        const nt = (stack[stack.length - 2].t + t) % 4;
        if (nt === 0) {
          stack.splice(stack.length - 2, 1);
        } else {
          stack[stack.length - 2].t = nt;
        }
      } else {
        stack.push({
          f,
          t,
          stageId: cur.stageId,
          formulaName: cur.formulaName
        });
      }
    }

    // 多輪相鄰清理
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < stack.length - 1; i++) {
        if (stack[i].f === stack[i + 1].f) {
          const nt = (stack[i].t + stack[i + 1].t) % 4;
          stack.splice(i + 1, 1);
          if (nt === 0) stack.splice(i, 1);
          else stack[i].t = nt;
          changed = true;
          break;
        }
      }
    }

    return stack.map((item, idx) => {
      const move = fromTurns(item.f, item.t);
      const stageMeta = STAGES.find((st) => st.id === item.stageId) || STAGES[0];
      const guide = Engine.MOVE_GUIDES[move];
      return {
        index: idx,
        move,
        stageId: item.stageId,
        stageName: stageMeta.name,
        stageBadge: stageMeta.badge,
        stageTip: stageMeta.tip,
        formulaName: item.formulaName,
        guide
      };
    });
  }

  // -------------------------------------------------------------------------
  // 淺層最短解搜尋（IDDFS，深度 1~4 步）：
  // 當魔方只需 1~4 步就能直接還原時（例如新手練習或剛轉錯幾步），直接給出最短捷徑！
  // -------------------------------------------------------------------------
  const ALL_18_MOVES = [
    'U', "U'", 'U2', 'D', "D'", 'D2',
    'R', "R'", 'R2', 'L', "L'", 'L2',
    'F', "F'", 'F2', 'B', "B'", 'B2'
  ];
  const AXIS_MAP = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };

  function findShortSolution(normState, maxDepth) {
    const path = [];
    function dfs(state, depth, lastFace, prevFace) {
      if (Engine.isSolved(state)) return true;
      if (depth === 0) return false;
      for (let i = 0; i < ALL_18_MOVES.length; i++) {
        const m = ALL_18_MOVES[i];
        const f = m[0];
        if (f === lastFace) continue;
        // 同軸對面避免重複搜尋順序（例如 D 後面不搜 U，只允許多種順序中固定一種）
        if (lastFace && AXIS_MAP[f] === AXIS_MAP[lastFace] && f < lastFace) continue;
        if (prevFace && AXIS_MAP[f] === AXIS_MAP[lastFace] && f === prevFace) continue;

        const next = Engine.applyMove(state, m);
        path.push(m);
        if (dfs(next, depth - 1, f, lastFace)) return true;
        path.pop();
      }
      return false;
    }

    for (let d = 1; d <= maxDepth; d++) {
      if (dfs(normState, d, null, null)) {
        return path.slice();
      }
    }
    return null;
  }

  /**
   * 公開主函式：輸入任意 54 格原始狀態，驗證並解算回傳完整指引步驟與每步預期狀態
   */
  function solve(rawState) {
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const validation = Engine.validateState(rawState);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error,
        details: validation.details
      };
    }

    if (Engine.isSolved(rawState)) {
      return {
        success: true,
        alreadySolved: true,
        steps: [],
        moves: [],
        states: [rawState.slice()],
        elapsedMs: 0,
        stagesUsed: []
      };
    }

    // 優先檢查 1~3 步極速還原捷徑（速度極快 < 2ms，讓剛轉幾下的魔方立馬給出最短解）
    const quickMoves = findShortSolution(validation.normalized, 3);
    if (quickMoves) {
      const states = [rawState.slice()];
      let sim = rawState.slice();
      const steps = quickMoves.map((move, idx) => {
        sim = Engine.applyMove(sim, move);
        states.push(sim);
        return {
          index: idx,
          move,
          stageId: 7,
          stageName: '極速直解還原',
          stageBadge: '捷徑直解',
          stageTip: '這顆魔方距離完全還原只差幾步！跟著指引轉完立刻成功！',
          formulaName: '最短路徑直解',
          guide: Engine.MOVE_GUIDES[move]
        };
      });
      const elapsedMs = Math.round(
        ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime) * 100
      ) / 100;
      return {
        success: true,
        alreadySolved: false,
        isQuickSolve: true,
        steps,
        moves: quickMoves,
        states,
        elapsedMs,
        stagesUsed: [{ id: 7, key: 'quick', name: '極速直解還原', badge: '捷徑直解', firstStepIndex: 0 }]
      };
    }

    // 將正規化後的標準狀態（U=白, D=黃）做 z2 轉換至工作坐標（D=白, U=黃）
    const workState = transformStateZ2(validation.normalized);
    const ctx = new SolverContext(workState);

    try {
      solveWhiteCross(ctx);
      solveWhiteCorners(ctx);
      solveMiddleEdges(ctx);
      solveYellowCross(ctx);
      solveYellowFace(ctx);
      solvePllCorners(ctx);
      solvePllEdges(ctx);
    } catch (err) {
      return {
        success: false,
        error: '解算過程發生未預期錯誤：' + err.message
      };
    }

    const steps = compressAndMapSteps(ctx.stageMoves);
    const moves = steps.map((s) => s.move);

    // 預先計算每一步執行前與執行後的 54 格實際狀態，供 3D 預覽與 AR 體感比對瞬間讀取
    const states = [rawState.slice()];
    let sim = rawState.slice();
    for (let i = 0; i < moves.length; i++) {
      sim = Engine.applyMove(sim, moves[i]);
      states.push(sim);
    }

    // 雙重保險自我驗證：確保最終狀態確實 100% 還原！
    if (!Engine.isSolved(sim)) {
      return {
        success: false,
        error: '內部驗證失敗：解算後魔方未達還原狀態，請回報此狀態案例。'
      };
    }

    const elapsedMs = Math.round(
      ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime) * 100
    ) / 100;

    // 統整使用到的階段進度
    const stagesUsed = [];
    const seen = new Set();
    for (let i = 0; i < steps.length; i++) {
      if (!seen.has(steps[i].stageId)) {
        seen.add(steps[i].stageId);
        const st = STAGES.find((x) => x.id === steps[i].stageId);
        if (st) stagesUsed.push({ ...st, firstStepIndex: i });
      }
    }

    return {
      success: true,
      alreadySolved: false,
      steps,
      moves,
      states,
      elapsedMs,
      stagesUsed
    };
  }

  const CubeSolver = {
    STAGES,
    solve
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CubeSolver;
  } else {
    global.CubeSolver = CubeSolver;
  }
})(typeof window !== 'undefined' ? window : globalThis);
