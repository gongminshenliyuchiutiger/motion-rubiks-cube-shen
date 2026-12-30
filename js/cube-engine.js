/**
 * MotionRubiksCubeShen - 魔方核心資料結構、轉動數學與合法性驗證引擎
 * 採用 WCA / Kociemba 標準 URFDLB 54 格貼紙排列：
 * U (頂面/白): 0..8
 * R (右面/紅): 9..17
 * F (前面/綠): 18..26
 * D (底面/黃): 27..35
 * L (左面/橘): 36..44
 * B (背面/藍): 45..53
 */

(function (global) {
  'use strict';

  // 六面順序與標準配色定義
  const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];

  const FACE_INFO = {
    U: { name: '頂面', colorName: '白色', short: '白', hex: '#f8fafc', border: '#cbd5e1', text: '#0f172a', index: 0 },
    R: { name: '右面', colorName: '紅色', short: '紅', hex: '#ef4444', border: '#b91c1c', text: '#ffffff', index: 1 },
    F: { name: '前面', colorName: '綠色', short: '綠', hex: '#22c55e', border: '#15803d', text: '#ffffff', index: 2 },
    D: { name: '底面', colorName: '黃色', short: '黃', hex: '#facc15', border: '#ca8a04', text: '#0f172a', index: 3 },
    L: { name: '左面', colorName: '橘色', short: '橘', hex: '#f97316', border: '#c2410c', text: '#ffffff', index: 4 },
    B: { name: '背面', colorName: '藍色', short: '藍', hex: '#3b82f6', border: '#1d4ed8', text: '#ffffff', index: 5 }
  };

  // 每一個基本轉動的中文白話教學描述與 Font Awesome 圖示對應
  const MOVE_GUIDES = {
    "R":  { title: '右層向上推轉 90°', short: '右層順轉', detail: '右手握住右側一層，由前方向上推轉 90 度（面向右面為順時針）', faIcon: 'fa-arrow-up', layer: '右層', dir: '順時針 90°' },
    "R'": { title: '右層向下拉轉 90°', short: '右層逆轉', detail: '右手握住右側一層，由頂部向下拉轉 90 度（面向右面為逆時針）', faIcon: 'fa-arrow-down', layer: '右層', dir: '逆時針 90°' },
    "R2": { title: '右層旋轉 180°', short: '右層兩下', detail: '右手握住右側一層，一口氣旋轉 180 度（轉兩格）', faIcon: 'fa-arrows-up-down', layer: '右層', dir: '旋轉 180°' },

    "L":  { title: '左層向下拉轉 90°', short: '左層順轉', detail: '左手握住左側一層，由頂部向下拉轉 90 度（面向左面為順時針）', faIcon: 'fa-arrow-down', layer: '左層', dir: '順時針 90°' },
    "L'": { title: '左層向上推轉 90°', short: '左層逆轉', detail: '左手握住左側一層，由前方向上推轉 90 度（面向左面為逆時針）', faIcon: 'fa-arrow-up', layer: '左層', dir: '逆時針 90°' },
    "L2": { title: '左層旋轉 180°', short: '左層兩下', detail: '左手握住左側一層，一口氣旋轉 180 度（轉兩格）', faIcon: 'fa-arrows-up-down', layer: '左層', dir: '旋轉 180°' },

    "U":  { title: '頂層向左撥轉 90°', short: '頂層順轉', detail: '右手食指撥動最上方一層，往左邊推動 90 度（從上往下看為順時針）', faIcon: 'fa-arrow-left', layer: '頂層', dir: '順時針 90°' },
    "U'": { title: '頂層向右撥轉 90°', short: '頂層逆轉', detail: '左手食指撥動最上方一層，往右邊推動 90 度（從上往下看為逆時針）', faIcon: 'fa-arrow-right', layer: '頂層', dir: '逆時針 90°' },
    "U2": { title: '頂層旋轉 180°', short: '頂層兩下', detail: '將最上方一層往左或右連轉 180 度（轉兩格）', faIcon: 'fa-arrows-left-right', layer: '頂層', dir: '旋轉 180°' },

    "D":  { title: '底層向右撥轉 90°', short: '底層順轉', detail: '無名指撥動最下方一層，往右邊推動 90 度（從下往上看為順時針）', faIcon: 'fa-arrow-right', layer: '底層', dir: '順時針 90°' },
    "D'": { title: '底層向左撥轉 90°', short: '底層逆轉', detail: '無名指撥動最下方一層，往左邊推動 90 度（從下往上看為逆時針）', faIcon: 'fa-arrow-left', layer: '底層', dir: '逆時針 90°' },
    "D2": { title: '底層旋轉 180°', short: '底層兩下', detail: '將最下方一層旋轉 180 度（轉兩格）', faIcon: 'fa-arrows-left-right', layer: '底層', dir: '旋轉 180°' },

    "F":  { title: '前面順時針轉 90°', short: '前層順轉', detail: '面向你的這一整面，順時針方向（往右下方）旋轉 90 度', faIcon: 'fa-rotate-right', layer: '前層', dir: '順時針 90°' },
    "F'": { title: '前面逆時針轉 90°', short: '前層逆轉', detail: '面向你的這一整面，逆時針方向（往左下方）旋轉 90 度', faIcon: 'fa-rotate-left', layer: '前層', dir: '逆時針 90°' },
    "F2": { title: '前面旋轉 180°', short: '前層兩下', detail: '面向你的這一整面，旋轉 180 度（上下顛倒）', faIcon: 'fa-arrows-rotate', layer: '前層', dir: '旋轉 180°' },

    "B":  { title: '背面層順時針轉 90°', short: '背層順轉', detail: '最遠離你的背面層，從你前方看為「往左旋轉 90 度」（面對背面為順時針）', faIcon: 'fa-rotate-left', layer: '背層', dir: '順時針 90°' },
    "B'": { title: '背面層逆時針轉 90°', short: '背層逆轉', detail: '最遠離你的背面層，從你前方看為「往右旋轉 90 度」（面對背面為逆時針）', faIcon: 'fa-rotate-right', layer: '背層', dir: '逆時針 90°' },
    "B2": { title: '背面層旋轉 180°', short: '背層兩下', detail: '最遠離你的背面層，旋轉 180 度（轉兩格）', faIcon: 'fa-arrows-rotate', layer: '背層', dir: '旋轉 180°' }
  };

  /**
   * 產生已還原狀態（長度 54 的字元陣列）
   */
  function createSolvedState() {
    const state = new Array(54);
    for (let f = 0; f < 6; f++) {
      const ch = FACES[f];
      for (let i = 0; i < 9; i++) {
        state[f * 9 + i] = ch;
      }
    }
    return state;
  }

  /**
   * 將 4-cycle 循環套用到陣列上：newState[b] = oldState[a], ...
   */
  function applyCycles(state, cycles) {
    const next = state.slice();
    for (let c = 0; c < cycles.length; c++) {
      const cyc = cycles[c];
      const len = cyc.length;
      for (let i = 0; i < len; i++) {
        next[cyc[(i + 1) % len]] = state[cyc[i]];
      }
    }
    return next;
  }

  /**
   * 單一面順時針旋轉 90 度之內部循環
   */
  function faceCW(offset) {
    return [
      [offset + 0, offset + 2, offset + 8, offset + 6],
      [offset + 1, offset + 5, offset + 7, offset + 3]
    ];
  }

  // 六個基本面順時針 90° 的精確置換循環（已依右手座標系嚴格推導）
  // 驗證幾何：
  // U(0..8): 0=UBL,1=UB,2=UBR,3=UL,4=U,5=UR,6=UFL,7=UF,8=UFR
  // R(9..17): 9=URF,10=UR,11=URB,12=RF,13=R,14=RB,15=DRF,16=DR,17=DRB
  // F(18..26): 18=UFL,19=UF,20=UFR,21=FL,22=F,23=FR,24=DFL,25=DF,26=DFR
  // D(27..35): 27=DFL,28=DF,29=DFR,30=DL,31=D,32=DR,33=DBL,34=DB,35=DBR
  // L(36..44): 36=ULB,37=UL,38=ULF,39=LB,40=L,41=LF,42=DLB,43=DL,44=DLF
  // B(45..53): 45=UBR,46=UB,47=UBL,48=BR,49=B,50=BL,51=DBR,52=DB,53=DBL
  const BASE_MOVE_CYCLES = {
    // U 順時針（俯視）：F 上排 -> L 上排 -> B 上排 -> R 上排 -> F 上排
    U: [
      ...faceCW(0),
      [18, 36, 45, 9],
      [19, 37, 46, 10],
      [20, 38, 47, 11]
    ],
    // R 順時針（看右面）：F 右行(20,23,26) -> U 右行(2,5,8) -> B 左行(51,48,45) -> D 右行(29,32,35)
    // 細算對應：F20(UFR)->U2(UBR)->B51(DBR)->D29(DFR)
    //           F23(FR)->U5(UR)->B48(BR)->D32(DR)
    //           F26(DFR)->U8(UFR)->B45(UBR)->D35(DBR)
    R: [
      ...faceCW(9),
      [20, 2, 51, 29],
      [23, 5, 48, 32],
      [26, 8, 45, 35]
    ],
    // F 順時針（看前面）：U 下排(6,7,8) -> R 左行(9,12,15) -> D 上排(29,28,27) -> L 右行(44,41,38)
    // 細算對應：U6(UFL)->R9(URF)->D29(DFR)->L44(DLF)
    //           U7(UF)->R12(RF)->D28(DF)->L41(LF)
    //           U8(UFR)->R15(DRF)->D27(DFL)->L38(ULF)
    F: [
      ...faceCW(18),
      [6, 9, 29, 44],
      [7, 12, 28, 41],
      [8, 15, 27, 38]
    ],
    // D 順時針（仰視底面）：F 下排(24,25,26) -> R 下排(15,16,17) -> B 下排(51,52,53) -> L 下排(42,43,44)
    D: [
      ...faceCW(27),
      [24, 15, 51, 42],
      [25, 16, 52, 43],
      [26, 17, 53, 44]
    ],
    // L 順時針（看左面）：U 左行(0,3,6) -> F 左行(18,21,24) -> D 左行(27,30,33) -> B 右行(53,50,47)
    // 細算對應：U0(UBL)->F18(UFL)->D27(DFL)->B53(DBL)
    //           U3(UL)->F21(FL)->D30(DL)->B50(BL)
    //           U6(UFL)->F24(DFL)->D33(DBL)->B47(UBL)
    L: [
      ...faceCW(36),
      [0, 18, 27, 53],
      [3, 21, 30, 50],
      [6, 24, 33, 47]
    ],
    // B 順時針（看背面）：U 上排(2,1,0) -> L 左行(36,39,42) -> D 下排(33,34,35) -> R 右行(17,14,11)
    // 細算對應：U2(UBR)->L36(ULB)->D33(DBL)->R17(DRB)
    //           U1(UB)->L39(LB)->D34(DB)->R14(RB)
    //           U0(UBL)->L42(DLB)->D35(DBR)->R11(URB)
    B: [
      ...faceCW(45),
      [2, 36, 33, 17],
      [1, 39, 34, 14],
      [0, 42, 35, 11]
    ]
  };

  /**
   * 對魔方狀態執行單一轉動（支援 R, R', R2 等 18 種轉動）
   */
  function applyMove(state, move) {
    if (!move) return state.slice();
    const face = move[0];
    const mod = move.slice(1);
    const cycles = BASE_MOVE_CYCLES[face];
    if (!cycles) throw new Error('未知的魔方轉動指令：' + move);

    let turns = 1;
    if (mod === '2') turns = 2;
    else if (mod === "'") turns = 3;

    let cur = state.slice();
    for (let i = 0; i < turns; i++) {
      cur = applyCycles(cur, cycles);
    }
    return cur;
  }

  /**
   * 執行一連串轉動（陣列或空白分隔字串）
   */
  function applyMoves(state, moves) {
    const list = Array.isArray(moves)
      ? moves
      : String(moves || '').trim().split(/\s+/).filter(Boolean);
    let cur = state.slice();
    for (let i = 0; i < list.length; i++) {
      cur = applyMove(cur, list[i]);
    }
    return cur;
  }

  /**
   * 判斷是否已經完全還原（每一面 9 格顏色都與其中心塊一致）
   */
  function isSolved(state) {
    for (let f = 0; f < 6; f++) {
      const center = state[f * 9 + 4];
      for (let i = 0; i < 9; i++) {
        if (state[f * 9 + i] !== center) return false;
      }
    }
    return true;
  }

  /**
   * 計算魔方已還原貼紙數（以各面中心塊顏色比對）
   */
  function countMatchedStickers(state) {
    let matched = 0;
    for (let f = 0; f < 6; f++) {
      const center = state[f * 9 + 4];
      for (let i = 0; i < 9; i++) {
        if (state[f * 9 + i] === center) matched++;
      }
    }
    return matched;
  }

  /**
   * 產生隨機合法打亂步驟（避免連續同面或同軸反覆）
   */
  function generateScramble(length) {
    const len = length || 18;
    const mods = ['', "'", '2'];
    const axis = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };
    const moves = [];
    let lastFace = null;
    let prevAxis = null;

    while (moves.length < len) {
      const f = FACES[Math.floor(Math.random() * 6)];
      if (f === lastFace) continue;
      if (moves.length >= 2 && axis[f] === prevAxis && axis[f] === axis[lastFace]) continue;
      const m = mods[Math.floor(Math.random() * 3)];
      moves.push(f + m);
      prevAxis = lastFace ? axis[lastFace] : null;
      lastFace = f;
    }
    return moves;
  }

  /**
   * 反轉一個轉動序列（例如 ["R", "U'"] -> ["U", "R'"]）
   */
  function invertMove(move) {
    const f = move[0];
    const mod = move.slice(1);
    if (mod === '2') return f + '2';
    if (mod === "'") return f;
    return f + "'";
  }

  function invertMoves(moves) {
    const out = [];
    for (let i = moves.length - 1; i >= 0; i--) {
      out.push(invertMove(moves[i]));
    }
    return out;
  }

  /**
   * 化簡公式序列：合併連續相同面（如 R + R -> R2, R + R' -> 消除），並可跨對面（如 R L R -> R2 L）
   */
  function simplifyMoves(moves) {
    const opp = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };
    const toTurns = (m) => (m.endsWith('2') ? 2 : m.endsWith("'") ? 3 : 1);
    const fromTurns = (f, t) => {
      const r = ((t % 4) + 4) % 4;
      if (r === 0) return null;
      if (r === 1) return f;
      if (r === 2) return f + '2';
      return f + "'";
    };

    const stack = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!m) continue;
      const f = m[0];
      const t = toTurns(m);

      // 嘗試合併到頂端或跨過對面合併
      if (stack.length > 0 && stack[stack.length - 1].f === f) {
        stack[stack.length - 1].t = (stack[stack.length - 1].t + t) % 4;
        if (stack[stack.length - 1].t === 0) stack.pop();
      } else if (
        stack.length >= 2 &&
        stack[stack.length - 1].f === opp[f] &&
        stack[stack.length - 2].f === f
      ) {
        stack[stack.length - 2].t = (stack[stack.length - 2].t + t) % 4;
        if (stack[stack.length - 2].t === 0) {
          stack.splice(stack.length - 2, 1);
        }
      } else {
        stack.push({ f, t });
      }
    }

    // 多輪檢查直到無法再縮減
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < stack.length - 1; i++) {
        if (stack[i].f === stack[i + 1].f) {
          stack[i].t = (stack[i].t + stack[i + 1].t) % 4;
          stack.splice(i + 1, 1);
          if (stack[i].t === 0) stack.splice(i, 1);
          changed = true;
          break;
        }
      }
    }

    return stack.map((item) => fromTurns(item.f, item.t)).filter(Boolean);
  }

  // =========================================================================
  // 魔方數學合法性驗證（角塊、邊塊、扭轉、翻轉、置換奇偶性）
  // =========================================================================

  // 8 個角塊貼紙索引：[U/D 基準面, 順時針第2面, 順時針第3面]
  const CORNER_INDICES = [
    [8, 9, 20],   // URF (0)
    [6, 18, 38],  // UFL (1)
    [0, 36, 47],  // ULB (2)
    [2, 45, 11],  // UBR (3)
    [29, 26, 15], // DFR (4)
    [27, 44, 24], // DLF (5)
    [33, 53, 42], // DBL (6)
    [35, 17, 51]  // DRB (7)
  ];

  // 12 個邊塊貼紙索引：[主基準面, 次面]
  const EDGE_INDICES = [
    [5, 10],  // UR (0)
    [7, 19],  // UF (1)
    [3, 37],  // UL (2)
    [1, 46],  // UB (3)
    [32, 16], // DR (4)
    [28, 25], // DF (5)
    [30, 43], // DL (6)
    [34, 52], // DB (7)
    [23, 12], // FR (8)
    [21, 41], // FL (9)
    [50, 39], // BL (10)
    [48, 14]  // BR (11)
  ];

  /**
   * 計算置換陣列的奇偶性（0=偶置換, 1=奇置換）
   */
  function permutationParity(perm) {
    let inversions = 0;
    for (let i = 0; i < perm.length; i++) {
      for (let j = i + 1; j < perm.length; j++) {
        if (perm[i] > perm[j]) inversions++;
      }
    }
    return inversions % 2;
  }

  /**
   * 將任意合法 6 色狀態依照中心塊顏色正規化為標準 URFDLB 符號
   * 回傳 { normalized, colorToFace, faceToColor, error }
   */
  function normalizeByCenters(state) {
    if (!Array.isArray(state) || state.length !== 54) {
      return { error: '魔方資料長度異常，應為 54 個貼紙格。' };
    }

    const centers = FACES.map((f, idx) => state[idx * 9 + 4]);
    const uniqueCenters = new Set(centers);
    if (uniqueCenters.size !== 6) {
      return {
        error: '六個面的中心塊顏色有重複，請確認每個面（頂/右/前/底/左/背）皆已正確掃描。'
      };
    }

    const colorToFace = {};
    const faceToColor = {};
    for (let i = 0; i < 6; i++) {
      colorToFace[centers[i]] = FACES[i];
      faceToColor[FACES[i]] = centers[i];
    }

    const normalized = new Array(54);
    for (let i = 0; i < 54; i++) {
      const mapped = colorToFace[state[i]];
      if (!mapped) {
        return { error: '存在無法辨識的色塊顏色，請重新掃描或手動修正。' };
      }
      normalized[i] = mapped;
    }

    return { normalized, colorToFace, faceToColor, error: null };
  }

  /**
   * 完整檢查 54 格魔方是否為物理上合法可解狀態
   * 回傳 { valid: boolean, error: string|null, details: object }
   */
  function validateState(rawState) {
    const normRes = normalizeByCenters(rawState);
    if (normRes.error) {
      return { valid: false, error: normRes.error, details: { stage: 'centers' } };
    }
    const state = normRes.normalized;

    // 1. 檢查每種顏色是否剛好 9 格
    const counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (let i = 0; i < 54; i++) counts[state[i]]++;
    const badColors = [];
    for (let i = 0; i < 6; i++) {
      const f = FACES[i];
      if (counts[f] !== 9) {
        const origColor = normRes.faceToColor[f];
        const cname = (FACE_INFO[origColor] && FACE_INFO[origColor].colorName) || origColor;
        badColors.push(`${cname}(${counts[f]}格)`);
      }
    }
    if (badColors.length > 0) {
      return {
        valid: false,
        error: `色塊數量不正確（每色必須剛好 9 格）：${badColors.join('、')}。請點擊展開圖修正多餘或缺少的格子。`,
        details: { stage: 'counts', counts }
      };
    }

    // 標準已還原狀態的角塊與邊塊定義
    const solved = createSolvedState();
    const solvedCorners = CORNER_INDICES.map((idxs) => idxs.map((k) => solved[k]));
    const solvedEdges = EDGE_INDICES.map((idxs) => idxs.map((k) => solved[k]));

    // 2. 驗證 8 個角塊與扭轉總和
    const cornerPerm = [];
    let cornerOriSum = 0;
    const seenCorners = new Set();

    for (let i = 0; i < 8; i++) {
      const stickers = CORNER_INDICES[i].map((k) => state[k]);
      let foundIdx = -1;
      let foundOri = -1;

      for (let target = 0; target < 8; target++) {
        const tc = solvedCorners[target];
        for (let ori = 0; ori < 3; ori++) {
          if (
            stickers[0] === tc[(3 - ori) % 3] &&
            stickers[1] === tc[(4 - ori) % 3] &&
            stickers[2] === tc[(5 - ori) % 3]
          ) {
            foundIdx = target;
            foundOri = ori;
            break;
          }
        }
        if (foundIdx !== -1) break;
      }

      if (foundIdx === -1) {
        return {
          valid: false,
          error: `第 ${i + 1} 個角塊配色組合不存在（可能某角塊掃描出相鄰反色或同色），請核對 2D 展開圖。`,
          details: { stage: 'corner_invalid', cornerIndex: i, indices: CORNER_INDICES[i] }
        };
      }
      if (seenCorners.has(foundIdx)) {
        return {
          valid: false,
          error: '偵測到重複的角塊配色組合，請檢查 2D 展開圖四個角落是否有色塊看錯。',
          details: { stage: 'corner_dup', cornerIndex: i, indices: CORNER_INDICES[i] }
        };
      }
      seenCorners.add(foundIdx);
      cornerPerm.push(foundIdx);
      cornerOriSum += foundOri;
    }

    // 3. 驗證 12 個邊塊與翻轉總和
    const edgePerm = [];
    let edgeOriSum = 0;
    const seenEdges = new Set();

    for (let i = 0; i < 12; i++) {
      const stickers = EDGE_INDICES[i].map((k) => state[k]);
      let foundIdx = -1;
      let foundOri = -1;

      for (let target = 0; target < 12; target++) {
        const te = solvedEdges[target];
        if (stickers[0] === te[0] && stickers[1] === te[1]) {
          foundIdx = target;
          foundOri = 0;
          break;
        }
        if (stickers[0] === te[1] && stickers[1] === te[0]) {
          foundIdx = target;
          foundOri = 1;
          break;
        }
      }

      if (foundIdx === -1) {
        return {
          valid: false,
          error: `第 ${i + 1} 個邊塊配色組合不存在（例如白黃或紅橘出現在同一邊塊），請核對 2D 展開圖。`,
          details: { stage: 'edge_invalid', edgeIndex: i, indices: EDGE_INDICES[i] }
        };
      }
      if (seenEdges.has(foundIdx)) {
        return {
          valid: false,
          error: '偵測到重複的邊塊配色組合，請檢查 2D 展開圖各邊中格是否有誤辨。',
          details: { stage: 'edge_dup', edgeIndex: i, indices: EDGE_INDICES[i] }
        };
      }
      seenEdges.add(foundIdx);
      edgePerm.push(foundIdx);
      edgeOriSum += foundOri;
    }

    // 4. 檢查物理守恆條件
    if (cornerOriSum % 3 !== 0) {
      return {
        valid: false,
        error: '角塊方向總和不符合魔方物理守恆（有單一角塊翻轉異常），請檢查是否有紅/橘或白/黃誤辨。',
        details: { stage: 'corner_twist' }
      };
    }

    if (edgeOriSum % 2 !== 0) {
      return {
        valid: false,
        error: '邊塊翻轉奇偶性異常（有單一邊塊翻轉），請核對邊塊顏色或確認魔方未被拆裝錯誤。',
        details: { stage: 'edge_flip' }
      };
    }

    if (permutationParity(cornerPerm) !== permutationParity(edgePerm)) {
      return {
        valid: false,
        error: '角塊與邊塊的互換奇偶性不一致（無法正常還原狀態），請檢查是否有兩格相近色辨識對調。',
        details: { stage: 'parity' }
      };
    }

    return {
      valid: true,
      error: null,
      normalized: state,
      faceToColor: normRes.faceToColor,
      colorToFace: normRes.colorToFace,
      details: { cornerPerm, edgePerm }
    };
  }

  /**
   * 取得某一面的 9 格顏色陣列
   */
  function getFaceStickers(state, face) {
    const idx = FACES.indexOf(face);
    if (idx < 0) return [];
    return state.slice(idx * 9, idx * 9 + 9);
  }

  /**
   * 設定某一面的 9 格顏色
   */
  function setFaceStickers(state, face, stickers9) {
    const idx = FACES.indexOf(face);
    if (idx < 0 || !Array.isArray(stickers9) || stickers9.length !== 9) return state.slice();
    const next = state.slice();
    for (let i = 0; i < 9; i++) {
      next[idx * 9 + i] = stickers9[i];
    }
    return next;
  }

  /**
   * 分析目前單一面（面向鏡頭的 3x3）的圖案特徵（即時辨識教學模式使用）
   */
  function analyzeSingleFace(stickers9) {
    if (!stickers9 || stickers9.length !== 9) return null;
    const center = stickers9[4];
    const sameCount = stickers9.filter((c) => c === center).length;
    const crossCount = [1, 3, 5, 7].filter((i) => stickers9[i] === center).length;
    const cornerCount = [0, 2, 6, 8].filter((i) => stickers9[i] === center).length;

    const cInfo = FACE_INFO[center] || { colorName: '未知', name: '未知面' };
    let patternName = '散亂狀態';
    let tip = '請依序掃描六個面，系統將立刻為你計算完整還原步驟！';

    if (sameCount === 9) {
      patternName = '單面完整還原！';
      tip = `太棒了！${cInfo.colorName}面 9 格全部同色，請確認側邊是否也對齊。`;
    } else if (crossCount === 4 && cornerCount === 1) {
      patternName = '經典小魚圖案 (Sune)';
      tip = '這是頂層 OLL 最常見的「小魚」形狀！使用小魚公式即可一口氣翻正頂面。';
    } else if (crossCount === 4 && cornerCount === 0) {
      patternName = '完整十字圖案 (Cross)';
      tip = `已完成${cInfo.colorName}十字！接下來可以進行角塊歸位或頂面翻色。`;
    } else if (crossCount === 4 && cornerCount === 2) {
      patternName = '十字加雙角 (OLL 雙角形)';
      tip = '頂面十字已完成且有兩個角已朝上，套用小魚公式即可轉化成小魚！';
    } else if (
      (stickers9[1] === center && stickers9[7] === center) ||
      (stickers9[3] === center && stickers9[5] === center)
    ) {
      patternName = '一字線形 (Line)';
      tip = '呈現直線！將直線橫放，執行「F R U R\' U\' F\'」即可變成完整十字！';
    } else if (
      (stickers9[1] === center && stickers9[3] === center) ||
      (stickers9[1] === center && stickers9[5] === center) ||
      (stickers9[7] === center && stickers9[3] === center) ||
      (stickers9[7] === center && stickers9[5] === center)
    ) {
      patternName = '小拐角 L 形 (9點鐘)';
      tip = '呈現直角拐角！將拐角擺在左上（9點鐘與12點鐘）位置，執行十字公式即可推進！';
    } else if (sameCount >= 6) {
      patternName = `高完成度（${sameCount}/9 格同色）`;
      tip = '這面已經快完成了，掃描完六面即可獲得精準指引！';
    }

    return {
      centerColor: center,
      centerName: cInfo.colorName,
      faceName: cInfo.name,
      sameCount,
      crossCount,
      cornerCount,
      patternName,
      tip
    };
  }

  const CubeEngine = {
    FACES,
    FACE_INFO,
    MOVE_GUIDES,
    CORNER_INDICES,
    EDGE_INDICES,
    createSolvedState,
    applyMove,
    applyMoves,
    isSolved,
    countMatchedStickers,
    generateScramble,
    invertMove,
    invertMoves,
    simplifyMoves,
    normalizeByCenters,
    validateState,
    getFaceStickers,
    setFaceStickers,
    analyzeSingleFace
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CubeEngine;
  } else {
    global.CubeEngine = CubeEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
