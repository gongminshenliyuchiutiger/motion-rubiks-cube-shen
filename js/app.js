/**
 * MotionRubiksCubeShen - 主應用程式控制器
 * 串接鏡頭體感辨識引擎、3D 互動魔方、七步教學解算引擎、2D 展開圖修正、音效語音與吉祥物
 */

(function () {
  'use strict';

  const Engine = window.CubeEngine;
  const Solver = window.CubeSolver;
  const FACES = Engine.FACES;
  const FACE_INFO = Engine.FACE_INFO;

  // 引導掃描順序：從最自然面向鏡頭的綠面開始，繞一圈再掃頂底
  const SCAN_ORDER = ['F', 'R', 'B', 'L', 'U', 'D'];
  const SCAN_TIPS = {
    F: '綠色中心朝鏡頭（白色朝上）',
    R: '整顆向左轉 90°，紅色中心朝鏡頭',
    B: '再向左轉 90°，藍色中心朝鏡頭',
    L: '再向左轉 90°，橘色中心朝鏡頭',
    U: '轉回綠面後往下翻，白色中心朝鏡頭',
    D: '將頂面翻到最下方，黃色中心朝鏡頭'
  };

  // 主應用狀態
  const appState = {
    cubeState: Engine.createSolvedState(),
    scannedFaces: new Set(),
    faceLabs: {},          // 記錄各面 9 格原始 Lab
    faceRgbs: {},          // 記錄各面 9 格原始中位數 RGB（供學會紅橘後回溯重分類與全域校色）
    targetScanFace: 'F',
    selectedPaintColor: 'F',
    selectedCalibColor: 'F',

    navMode: 'scan',       // 'scan' | 'instant' | 'learn'
    cameraActive: false,
    virtualMode: false,
    virtualCubeState: Engine.createSolvedState(), // 虛擬鏡頭用的幕後真實打亂魔方

    solution: null,
    currentStepIdx: 0,
    isAutoPlaying: false,
    autoPlayTimer: null,
    isAnimatingStep: false,
    lastInstantPattern: ''
  };

  // 核心模組實例
  let sound = null;
  let cube3d = null;
  let vision = null;
  let mascot = null;

  // DOM 參照快取
  const dom = {};

  function cacheDom() {
    const ids = [
      'nav-mode-scan', 'nav-mode-instant', 'nav-mode-learn',
      'btn-voice-toggle', 'btn-sfx-toggle', 'btn-help-open',
      'wf-step-1', 'wf-step-2', 'wf-step-3', 'wf-step-4',
      'cam-status-badge', 'cam-status-text', 'hud-fps-val', 'hud-motion-val',
      'camera-video', 'camera-overlay', 'camera-placeholder',
      'btn-start-camera', 'btn-start-virtual',
      'stage-floating-top', 'stage-mode-label', 'virtual-badge',
      'btn-toggle-cam', 'btn-capture-face', 'btn-virtual-toggle', 'btn-clear-all',
      'btn-virtual-action', 'btn-virtual-action-text',
      'btn-switch-cam', 'btn-mirror-toggle', 'btn-autolock-toggle',
      'btn-motion-advance-toggle', 'btn-calibrate-toggle', 'range-box-scale',
      'calibration-drawer', 'calib-color-grid', 'btn-calib-reset',
      'btn-calib-sample', 'btn-calib-done', 'smart-calib-status',
      'instant-mini-grid', 'instant-face-tag', 'instant-pattern-name', 'instant-tip-text',
      'instant-smart-pill', 'instant-smart-val',
      'cube-3d-canvas', 'btn-3d-front', 'btn-3d-back', 'btn-scramble-demo', 'btn-reset-cube',
      'cube-match-text',
      'step-counter-text', 'coach-empty', 'coach-empty-msg', 'btn-solve-now', 'btn-quick-demo-solve',
      'coach-active', 'coach-stage-name', 'coach-formula-name',
      'coach-move-symbol', 'coach-move-icon', 'coach-move-title', 'coach-move-detail',
      'solution-progress-fill', 'solution-stage-tip', 'solution-percent',
      'btn-step-prev', 'btn-step-replay', 'btn-step-autoplay', 'btn-step-next',
      'steps-timeline',
      'scan-count-text', 'face-scan-tabs', 'palette-swatches', 'cube-net-container',
      'net-validation-msg', 'btn-clear-current-face', 'btn-net-clear', 'btn-optimize-colors', 'btn-net-solve',
      'tutorial-section', 'help-modal', 'btn-help-close', 'btn-help-ok', 'toast-container'
    ];
    ids.forEach((id) => {
      dom[id] = document.getElementById(id);
    });
  }

  // =========================================================================
  // Toast 輕量提示（全 Font Awesome 圖示）
  // =========================================================================
  function showToast(message, type) {
    const t = type || 'info';
    const iconMap = {
      info: 'fa-circle-info',
      success: 'fa-circle-check',
      warning: 'fa-triangle-exclamation',
      error: 'fa-circle-xmark'
    };
    const el = document.createElement('div');
    el.className = `toast toast-${t}`;
    el.innerHTML = `<i class="fa-solid ${iconMap[t] || 'fa-circle-info'}"></i><span></span>`;
    el.querySelector('span').textContent = message;
    dom['toast-container'].appendChild(el);

    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(20px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  // =========================================================================
  // 建構靜態與動態 UI 元件
  // =========================================================================
  function initInstantMiniGrid() {
    dom['instant-mini-grid'].innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const cell = document.createElement('div');
      cell.className = 'mini-cell';
      dom['instant-mini-grid'].appendChild(cell);
    }
  }

  function initFaceScanTabs() {
    const wrap = dom['face-scan-tabs'];
    wrap.innerHTML = '';
    SCAN_ORDER.forEach((f) => {
      const info = FACE_INFO[f];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'face-tab-btn';
      btn.dataset.face = f;
      btn.title = `點擊切換掃描${info.name}（${info.colorName}中心）`;
      btn.innerHTML = `
        <i class="fa-solid fa-circle-check face-check"></i>
        <span class="face-dot" style="background:${info.hex}"></span>
        <span>${info.name}(${info.short})</span>
      `;
      btn.addEventListener('click', () => {
        sound.playClick();
        selectScanTargetFace(f, true);
      });
      wrap.appendChild(btn);
    });
  }

  function initPaletteSwatches() {
    const wrap = dom['palette-swatches'];
    wrap.innerHTML = '';
    FACES.forEach((f) => {
      const info = FACE_INFO[f];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn' + (f === appState.selectedPaintColor ? ' is-active' : '');
      btn.dataset.color = f;
      btn.style.background = info.hex;
      btn.style.color = info.text;
      btn.title = `選擇${info.colorName}畫筆（點擊下方展開圖格子即可更正為${info.colorName}）`;
      btn.innerHTML = `<span>${info.short}</span><span class="swatch-count" data-count-for="${f}">9</span>`;
      btn.addEventListener('click', () => {
        appState.selectedPaintColor = f;
        wrap.querySelectorAll('.swatch-btn').forEach((b) =>
          b.classList.toggle('is-active', b.dataset.color === f)
        );
        sound.playClick();
      });
      wrap.appendChild(btn);
    });
  }

  /** 即時更新六色調色盤上的格數計數（每色 9 格綠字、過多紅底、不足橘底） */
  function updatePaletteCounts() {
    const counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (let i = 0; i < 54; i++) {
      const c = appState.cubeState[i];
      if (counts[c] !== undefined) counts[c]++;
    }
    FACES.forEach((f) => {
      const el = dom['palette-swatches'].querySelector(`[data-count-for="${f}"]`);
      if (!el) return;
      el.textContent = String(counts[f]);
      el.classList.toggle('is-over', counts[f] > 9);
      el.classList.toggle('is-under', counts[f] < 9);
    });
  }

  function initCalibrationGrid() {
    const wrap = dom['calib-color-grid'];
    wrap.innerHTML = '';
    FACES.forEach((f) => {
      const info = FACE_INFO[f];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calib-swatch-btn' + (f === appState.selectedCalibColor ? ' is-selected' : '');
      btn.dataset.face = f;
      btn.innerHTML = `
        <span class="dot" style="background:${info.hex}"></span>
        <span>${info.colorName}</span>
      `;
      btn.addEventListener('click', () => {
        appState.selectedCalibColor = f;
        wrap.querySelectorAll('.calib-swatch-btn').forEach((b) =>
          b.classList.toggle('is-selected', b.dataset.face === f)
        );
        if (vision && vision.mode === 'calibrate') {
          vision.setMode('calibrate', { calibrateTargetFace: f });
        }
        sound.playClick();
      });
      wrap.appendChild(btn);
    });
  }

  function renderCubeNet() {
    const wrap = dom['cube-net-container'];
    wrap.innerHTML = '';

    // 先做一次合法性檢查，若有特定異常角塊/邊塊索引，直接閃爍標出方便秒改！
    const validation = Engine.validateState(appState.cubeState);
    const invalidIndices = new Set(
      !validation.valid && validation.details && Array.isArray(validation.details.indices)
        ? validation.details.indices
        : []
    );

    FACES.forEach((f, fIdx) => {
      const faceDiv = document.createElement('div');
      faceDiv.className = 'net-face' + (f === appState.targetScanFace ? ' is-active-scan' : '');
      faceDiv.dataset.face = f;

      for (let i = 0; i < 9; i++) {
        const flatIdx = fIdx * 9 + i;
        const colorCode = appState.cubeState[flatIdx];
        const info = FACE_INFO[colorCode] || FACE_INFO.F;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'net-sticker' +
          (i === 4 ? ' is-center' : '') +
          (invalidIndices.has(flatIdx) ? ' is-invalid-piece' : '');
        btn.style.background = info.hex;
        btn.style.color = info.text;
        btn.textContent = i === 4 ? f : '';
        btn.title = i === 4
          ? `${FACE_INFO[f].name}中心塊（固定為${FACE_INFO[f].colorName}）`
          : `點擊改為${FACE_INFO[appState.selectedPaintColor].colorName}（若同色則自動切換下一色）`;

        if (i !== 4) {
          btn.addEventListener('click', () => {
            // 若點擊的格子已經是所選畫筆色，則自動循環切換下一個顏色，點幾下就能快速修正！
            let nextColor = appState.selectedPaintColor;
            if (appState.cubeState[flatIdx] === nextColor) {
              const curPos = FACES.indexOf(nextColor);
              nextColor = FACES[(curPos + 1) % FACES.length];
            }
            appState.cubeState[flatIdx] = nextColor;
            appState.scannedFaces.add(f);
            clearSolutionState(false);
            cube3d.setState(appState.cubeState);
            renderCubeNet();
            updateCubeSummary();
            sound.playClick();
          });
        }
        faceDiv.appendChild(btn);
      }
      wrap.appendChild(faceDiv);
    });

    updatePaletteCounts();
    updateFaceTabsUI();
    updateValidationHint(validation);
  }

  function updateFaceTabsUI() {
    dom['face-scan-tabs'].querySelectorAll('.face-tab-btn').forEach((btn) => {
      const f = btn.dataset.face;
      btn.classList.toggle('is-scanned', appState.scannedFaces.has(f));
      btn.classList.toggle('is-target', f === appState.targetScanFace && !appState.solution);
    });
    dom['scan-count-text'].textContent = `已掃描 ${appState.scannedFaces.size}/6 面`;
  }

  function updateCubeSummary() {
    const curState = getDisplayCubeState();
    const matched = Engine.countMatchedStickers(curState);
    dom['cube-match-text'].textContent =
      matched === 54 ? '已完美還原 54/54' : `對齊度 ${matched}/54`;
  }

  function getDisplayCubeState() {
    if (appState.solution && appState.solution.states) {
      return appState.solution.states[appState.currentStepIdx] || appState.cubeState;
    }
    return appState.cubeState;
  }

  function updateValidationHint(precomputed) {
    const el = dom['net-validation-msg'];
    const res = precomputed || Engine.validateState(appState.cubeState);
    if (res.valid) {
      if (Engine.isSolved(appState.cubeState)) {
        el.className = 'validation-status is-ok';
        el.innerHTML = '<i class="fa-solid fa-circle-check"></i><span>目前為已還原狀態！請掃描打亂的魔方或點擊「隨機打亂範例」。</span>';
      } else {
        el.className = 'validation-status is-ok';
        el.innerHTML = '<i class="fa-solid fa-circle-check"></i><span>魔方 54 格狀態合法！點擊「立即解算指引」即可產生步驟教學。</span>';
      }
    } else {
      el.className = 'validation-status is-error';
      el.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span>${res.error}</span>`;
    }
  }

  function updateWorkflowSteps() {
    const s1 = dom['wf-step-1'];
    const s2 = dom['wf-step-2'];
    const s3 = dom['wf-step-3'];
    const s4 = dom['wf-step-4'];
    [s1, s2, s3, s4].forEach((el) => el.classList.remove('is-active', 'is-done'));

    if (appState.solution && appState.solution.steps.length > 0) {
      s1.classList.add('is-done');
      s2.classList.add('is-done');
      s3.classList.add('is-done');
      s4.classList.add('is-active');
    } else if (appState.scannedFaces.size === 6) {
      s1.classList.add('is-done');
      s2.classList.add('is-done');
      s3.classList.add('is-active');
    } else if (appState.cameraActive) {
      s1.classList.add('is-done');
      s2.classList.add('is-active');
    } else {
      s1.classList.add('is-active');
    }
  }

  // =========================================================================
  // 鏡頭啟停、虛擬鏡頭體驗與即時辨識處理
  // =========================================================================
  async function startRealCamera() {
    try {
      const info = await vision.startCamera();
      appState.cameraActive = true;
      appState.virtualMode = false;
      syncCameraUI(info);
      sound.playScanLock();
      showToast('體感鏡頭已啟動！將魔方對準 3×3 掃描框即可即時辨識', 'success');
      if (mascot) mascot.say('鏡頭開啟啦！先把綠色中心面朝前對準框框，停穩半秒就會自動鎖定喔！');
    } catch (err) {
      sound.playError();
      showToast(err.message || '無法開啟攝影機，建議改點「虛擬鏡頭體驗」！', 'error');
    }
  }

  function startVirtualDemo() {
    // 若虛擬魔方目前是還原的，先幫它打亂 10 步讓使用者體驗真實掃描與還原！
    if (Engine.isSolved(appState.virtualCubeState)) {
      const scr = Engine.generateScramble(10);
      appState.virtualCubeState = Engine.applyMoves(Engine.createSolvedState(), scr);
    }

    const faceToShow = appState.solution
      ? Engine.getFaceStickers(getDisplayCubeState(), 'F')
      : Engine.getFaceStickers(appState.virtualCubeState, appState.targetScanFace);

    const info = vision.startVirtualMode(faceToShow);
    appState.cameraActive = true;
    appState.virtualMode = true;
    syncCameraUI(info);
    sound.playScanLock();
    showToast('已進入虛擬鏡頭體驗模式！系統正在即時像素辨識虛擬魔方', 'info');
    if (mascot) mascot.say('虛擬模擬鏡頭啟動囉！等待中央進度環跑完就會自動辨識完 6 個面並開始 AR 指引！');
  }

  function stopCamera() {
    vision.stop();
    appState.cameraActive = false;
    appState.virtualMode = false;
    syncCameraUI({ mirror: true, virtual: false });
    showToast('已關閉鏡頭', 'info');
  }

  function syncCameraUI(info) {
    const active = appState.cameraActive;
    const isVirt = appState.virtualMode;

    dom['camera-placeholder'].hidden = active;
    dom['stage-floating-top'].hidden = !active;
    dom['virtual-badge'].hidden = !isVirt;

    dom['camera-video'].classList.toggle('no-mirror', !vision.mirror);
    dom['btn-mirror-toggle'].classList.toggle('is-active', vision.mirror);

    dom['btn-capture-face'].disabled = !active;
    dom['btn-switch-cam'].disabled = !active || isVirt;
    dom['btn-virtual-action'].hidden = !(active && isVirt && appState.solution);

    if (active) {
      dom['btn-toggle-cam'].innerHTML = '<i class="fa-solid fa-video-slash"></i><span>關閉鏡頭</span>';
      dom['btn-toggle-cam'].className = 'btn btn-danger';
      dom['cam-status-badge'].className = 'status-badge ' + (isVirt ? 'is-virtual' : 'is-live');
      dom['cam-status-text'].textContent = isVirt ? '虛擬模擬中' : '即時辨識中';
    } else {
      dom['btn-toggle-cam'].innerHTML = '<i class="fa-solid fa-video"></i><span>開啟鏡頭</span>';
      dom['btn-toggle-cam'].className = 'btn btn-primary';
      dom['cam-status-badge'].className = 'status-badge is-idle';
      dom['cam-status-text'].textContent = '待啟動';
      dom['hud-fps-val'].textContent = '-- FPS';
      dom['hud-motion-val'].textContent = '待機';
    }

    syncVisionMode();
    updateWorkflowSteps();
  }

  function syncVisionMode() {
    if (!vision) return;
    if (!dom['calibration-drawer'].hidden) {
      vision.setMode('calibrate', { calibrateTargetFace: appState.selectedCalibColor });
      dom['stage-mode-label'].textContent = '室內光線校準模式';
      return;
    }

    if (appState.solution && appState.currentStepIdx < appState.solution.steps.length) {
      const step = appState.solution.steps[appState.currentStepIdx];
      const beforeFront9 = Engine.getFaceStickers(appState.solution.states[appState.currentStepIdx], 'F');
      const expectedFront9 = Engine.getFaceStickers(appState.solution.states[appState.currentStepIdx + 1], 'F');
      vision.setMode('guide', {
        guideMove: step.move,
        beforeFront9,
        expectedFront9
      });
      dom['stage-mode-label'].textContent = `體感指引第 ${appState.currentStepIdx + 1}/${appState.solution.steps.length} 步`;
      dom['btn-virtual-action'].hidden = !(appState.cameraActive && appState.virtualMode);
      dom['btn-virtual-action-text'].textContent = `模擬轉動 ${step.move}（觸發體感偵測）`;
      return;
    }

    dom['btn-virtual-action'].hidden = true;

    if (appState.navMode === 'instant') {
      vision.setMode('instant');
      dom['stage-mode-label'].textContent = '即時單面圖案辨識';
    } else {
      vision.setMode('scan', { scanTargetFace: appState.targetScanFace });
      const tInfo = FACE_INFO[appState.targetScanFace];
      dom['stage-mode-label'].textContent = `掃描 ${tInfo.name}（${tInfo.colorName}中心）`;
    }
  }

  function selectScanTargetFace(face, announce) {
    appState.targetScanFace = face;
    clearSolutionState(false);
    syncVisionMode();
    renderCubeNet();

    // 若處於虛擬體驗模式，自動把虛擬魔方翻到目標面供辨識
    if (appState.virtualMode && vision) {
      vision.setVirtualFaceStickers(Engine.getFaceStickers(appState.virtualCubeState, face));
    }

    if (announce) {
      const info = FACE_INFO[face];
      showToast(`請將【${info.colorName}中心（${info.name}）】對準鏡頭：${SCAN_TIPS[face]}`, 'info');
      sound.speak(`請掃描${info.colorName}中心面`);
    }
  }

  /** 以最新學會的六色模型與自動白平衡，回溯重新分類前面已掃描的面 */
  function reclassifyScannedFaces() {
    if (!vision) return;
    let updatedFaces = 0;
    appState.scannedFaces.forEach((f) => {
      const rgbs9 = appState.faceRgbs[f];
      if (!rgbs9 || rgbs9.length !== 9) return;
      const reclass = vision.reclassifyGrid(rgbs9);
      if (reclass) {
        reclass[4] = f;
        appState.cubeState = Engine.setFaceStickers(appState.cubeState, f, reclass);
        updatedFaces++;
      }
    });
    if (updatedFaces > 0) {
      cube3d.setState(appState.cubeState);
      renderCubeNet();
      updateCubeSummary();
    }
  }

  /** 更新全自動智慧色彩引擎學習狀態 UI */
  function syncSmartCalibUI() {
    if (!vision) return;
    const st = vision.getSmartCalibStatus();
    const wbTag = st.hasWhiteBalance ? '（自動白平衡已啟用）' : '';

    if (dom['smart-calib-status']) {
      if (st.learnedCount >= 6) {
        dom['smart-calib-status'].className = 'smart-vision-banner is-ready';
        dom['smart-calib-status'].innerHTML =
          '<i class="fa-solid fa-circle-check"></i><span>已完成全 6 色光學自學習與自動白平衡！任何燈光下皆可精準識別。</span>';
      } else {
        dom['smart-calib-status'].className = 'smart-vision-banner';
        dom['smart-calib-status'].innerHTML =
          `<i class="fa-solid fa-microchip"></i><span>全自動智慧學習中：已記住 ${st.learnedCount}/6 面真實光學色${wbTag}，掃齊 6 面後自動全域分色並糾錯！</span>`;
      }
    }

    if (dom['instant-smart-pill'] && dom['instant-smart-val']) {
      dom['instant-smart-pill'].classList.toggle('is-ready', st.learnedCount >= 6);
      dom['instant-smart-val'].textContent =
        st.learnedCount >= 6
          ? '智慧 6 色已鎖定'
          : st.learnedCount > 0
            ? `智慧學習 ${st.learnedCount}/6 色`
            : '智慧全色引擎待命';
    }
  }

  /** 當某一面被自動鎖定或手動鎖定時執行 */
  function handleFaceCaptured(face, colors9, labs9, rgbs9) {
    const fixed9 = colors9.slice();
    fixed9[4] = face; // 確保中心塊對應正確面

    appState.cubeState = Engine.setFaceStickers(appState.cubeState, face, fixed9);
    appState.faceLabs[face] = labs9;
    appState.scannedFaces.add(face);

    if (rgbs9 && rgbs9.length === 9) {
      appState.faceRgbs[face] = rgbs9;
      if (!appState.virtualMode && vision) {
        // 自動學習此面真實中心色（若為白面會自動觸發全域自動白平衡！）
        vision.learnFaceColor(face, rgbs9[4], true);
        vision.setScannedCenterRecords(appState.faceRgbs);
        syncSmartCalibUI();
        // 每學會一個新面，立刻回溯重算前面掃描過的面，讓色塊越掃越準！
        if (appState.scannedFaces.size >= 2) {
          reclassifyScannedFaces();
        }
      }
    }

    cube3d.setState(appState.cubeState);
    sound.playScanLock();

    const info = FACE_INFO[face];
    showToast(`已成功鎖定 ${info.name}（${info.colorName}）！`, 'success');

    // 檢查是否還有尚未掃描的面
    const nextFace = SCAN_ORDER.find((f) => !appState.scannedFaces.has(f));
    if (nextFace) {
      appState.targetScanFace = nextFace;
      renderCubeNet();
      syncVisionMode();
      if (appState.virtualMode && vision) {
        vision.setVirtualFaceStickers(Engine.getFaceStickers(appState.virtualCubeState, nextFace));
      }
      const nextInfo = FACE_INFO[nextFace];
      sound.speak(`已鎖定${info.colorName}面，下一面請掃描${nextInfo.colorName}中心`);
    } else {
      // 六面皆已掃描完成 -> 啟動「自動白平衡 + CIEDE2000 全域最佳流 + 魔方物理守恆自動糾錯」!
      let repairMsg = '';
      if (Object.keys(appState.faceRgbs).length === 6 || Object.keys(appState.faceLabs).length === 6) {
        const smartRes = window.VisionEngine.smartResolveFullCube(
          appState.faceRgbs,
          appState.faceLabs,
          appState.cubeState
        );
        appState.cubeState = smartRes.state;
        if (smartRes.repairedCount > 0) {
          repairMsg = `（並透過物理守恆自動糾正了 ${smartRes.repairedCount} 格光影誤差）`;
        }
      }
      cube3d.setState(appState.cubeState);
      renderCubeNet();
      updateCubeSummary();
      updateWorkflowSteps();
      showToast(`六面掃描完成！已完成全域智慧分色${repairMsg}`, 'success');
      runSolveAndStartGuide();
    }
  }

  /** 每幀更新即時辨識小方格、FPS、動態能量與圖案教學分析 */
  function handleVisionFrame(frame) {
    dom['hud-fps-val'].textContent = `${frame.fps} FPS`;
    dom['hud-motion-val'].textContent = frame.motion > 12 ? '轉動中' : frame.motion > 5 ? '微動' : '穩定';

    const cells = dom['instant-mini-grid'].children;
    for (let i = 0; i < 9; i++) {
      const info = FACE_INFO[frame.colors9[i]];
      if (cells[i] && info) {
        cells[i].style.backgroundColor = info.hex;
      }
    }

    const analysis = Engine.analyzeSingleFace(frame.colors9);
    if (analysis) {
      dom['instant-face-tag'].innerHTML =
        `<i class="fa-solid fa-eye"></i> 偵測中：${analysis.centerName}面（${analysis.faceName}）`;
      dom['instant-pattern-name'].textContent = analysis.patternName;
      dom['instant-tip-text'].textContent = analysis.tip;
    }
  }

  // =========================================================================
  // 魔方解算與逐步 AR / 3D 指引控制
  // =========================================================================
  function clearSolutionState(resetGuideView) {
    stopAutoPlay();
    appState.solution = null;
    appState.currentStepIdx = 0;
    if (cube3d) cube3d.setGuideMove(null);
    if (resetGuideView !== false) {
      dom['coach-active'].hidden = true;
      dom['coach-empty'].hidden = false;
      dom['step-counter-text'].textContent = '尚未解算';
    }
    syncVisionMode();
    updateWorkflowSteps();
  }

  function runSolveAndStartGuide() {
    stopAutoPlay();
    const res = Solver.solve(appState.cubeState);

    if (!res.success) {
      sound.playError();
      showToast(res.error, 'error');
      dom['coach-empty'].hidden = false;
      dom['coach-active'].hidden = true;
      dom['coach-empty-msg'].textContent = res.error;
      if (mascot) mascot.say('偵測到色塊組合有微小偏差！可以點一下「智慧自動糾錯」，或點擊展開圖閃爍的格子直接修正喔！');
      return;
    }

    if (res.alreadySolved) {
      sound.playSolvedFanfare();
      showToast('這顆魔方已經是完美還原狀態囉！', 'success');
      clearSolutionState(true);
      dom['step-counter-text'].textContent = '已完美還原';
      if (mascot) mascot.say('太厲害了！這顆魔方已經完全還原囉！要不要按「隨機打亂範例」來挑戰一下？');
      return;
    }

    appState.solution = res;
    appState.currentStepIdx = 0;

    dom['coach-empty'].hidden = true;
    dom['coach-active'].hidden = false;
    renderStepsTimeline();
    goToStep(0, true);

    if (appState.virtualMode && vision) {
      vision.setVirtualFaceStickers(Engine.getFaceStickers(res.states[0], 'F'));
    }

    showToast(`解算完成！共 ${res.steps.length} 步（耗時 ${res.elapsedMs}ms），請跟隨 AR 箭頭開始轉動`, 'success');
    if (mascot) {
      mascot.say(`解算完成！總共 ${res.steps.length} 步，跟著鏡頭上的霓虹大箭頭轉動，系統會自動偵測並跳下一步喔！`);
    }
  }

  function renderStepsTimeline() {
    const wrap = dom['steps-timeline'];
    wrap.innerHTML = '';
    if (!appState.solution) return;

    appState.solution.steps.forEach((st, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'step-pill';
      btn.dataset.idx = idx;
      btn.textContent = st.move;
      btn.title = `第 ${idx + 1} 步：${st.guide.title}（${st.stageBadge}）`;
      btn.addEventListener('click', () => {
        stopAutoPlay();
        sound.playClick();
        goToStep(idx, true);
      });
      wrap.appendChild(btn);
    });
  }

  function goToStep(idx, speakIt) {
    if (!appState.solution) return;
    const total = appState.solution.steps.length;

    if (idx >= total) {
      // 全部完成！
      appState.currentStepIdx = total;
      stopAutoPlay();
      cube3d.setState(appState.solution.states[total]);
      cube3d.setGuideMove(null);
      updateCubeSummary();
      dom['step-counter-text'].textContent = `全部完成 (${total}/${total})`;
      dom['solution-progress-fill'].style.width = '100%';
      dom['solution-percent'].textContent = '100%';
      dom['coach-stage-name'].textContent = '大功告成！';
      dom['coach-formula-name'].textContent = '魔方完全還原';
      dom['coach-move-symbol'].textContent = 'OK';
      dom['coach-move-icon'].innerHTML = '<i class="fa-solid fa-trophy"></i>';
      dom['coach-move-title'].textContent = '恭喜你完成整顆魔方還原！';
      dom['coach-move-detail'].textContent = '所有六面色塊已 100% 歸位，可以重新掃描新魔方或繼續練習七步公式！';
      dom['solution-stage-tip'].innerHTML = '<i class="fa-solid fa-trophy"></i> 挑戰成功！歡迎分享給朋友一起玩！';

      dom['steps-timeline'].querySelectorAll('.step-pill').forEach((p) => {
        p.classList.remove('is-current');
        p.classList.add('is-done');
      });

      sound.playSolvedFanfare();
      sound.speak('恭喜你！魔方已經全部還原成功！', true);
      showToast('恭喜完成整顆魔方還原！', 'success');
      if (mascot) mascot.say('太神啦！你成功把整顆魔方完美還原了！給你一個大大的讚！');
      syncVisionMode();
      return;
    }

    appState.currentStepIdx = Math.max(0, idx);
    const step = appState.solution.steps[appState.currentStepIdx];
    const stateBefore = appState.solution.states[appState.currentStepIdx];

    cube3d.setState(stateBefore);
    cube3d.setGuideMove(step.move);
    updateCubeSummary();

    dom['step-counter-text'].textContent = `第 ${appState.currentStepIdx + 1} / ${total} 步`;
    dom['coach-stage-name'].textContent = step.stageName;
    dom['coach-formula-name'].textContent = step.formulaName || step.stageBadge;
    dom['coach-move-symbol'].textContent = step.move;
    dom['coach-move-icon'].innerHTML = `<i class="fa-solid ${step.guide.faIcon}"></i>`;
    dom['coach-move-title'].textContent = step.guide.title;
    dom['coach-move-detail'].textContent = step.guide.detail;
    dom['solution-stage-tip'].innerHTML = `<i class="fa-solid fa-lightbulb"></i> ${step.stageTip}`;

    const pct = Math.round((appState.currentStepIdx / total) * 100);
    dom['solution-progress-fill'].style.width = pct + '%';
    dom['solution-percent'].textContent = pct + '%';

    // 更新步驟時間軸高亮並自動捲動至視野內
    const pills = dom['steps-timeline'].querySelectorAll('.step-pill');
    pills.forEach((p, i) => {
      p.classList.toggle('is-done', i < appState.currentStepIdx);
      p.classList.toggle('is-current', i === appState.currentStepIdx);
      if (i === appState.currentStepIdx) {
        p.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
      }
    });

    if (appState.virtualMode && vision) {
      vision.setVirtualFaceStickers(Engine.getFaceStickers(stateBefore, 'F'));
    }

    syncVisionMode();
    updateWorkflowSteps();

    if (speakIt) {
      sound.speak(`第${appState.currentStepIdx + 1}步，${step.guide.title}`);
    }
  }

  /** 播放目前步驟的 3D 層級轉動動畫並前進下一步 */
  function advanceOneStep(fromMotion) {
    if (!appState.solution || appState.isAnimatingStep) return;
    const total = appState.solution.steps.length;
    if (appState.currentStepIdx >= total) return;

    const step = appState.solution.steps[appState.currentStepIdx];
    appState.isAnimatingStep = true;
    sound.playStepDone();

    if (fromMotion) {
      showToast(`體感偵測成功！已完成 ${step.move}（${step.guide.short}）`, 'success');
    }

    cube3d.animateMove(step.move, 420, true, () => {
      appState.isAnimatingStep = false;
      goToStep(appState.currentStepIdx + 1, true);
    });
  }

  function replayCurrentStep() {
    if (!appState.solution || appState.isAnimatingStep) return;
    const idx = appState.currentStepIdx;
    if (idx >= appState.solution.steps.length) return;
    const step = appState.solution.steps[idx];

    appState.isAnimatingStep = true;
    sound.playClick();
    sound.speak(step.guide.title, true);

    cube3d.setState(appState.solution.states[idx]);
    cube3d.animateMove(step.move, 560, false, () => {
      cube3d.setState(appState.solution.states[idx]);
      cube3d.setGuideMove(step.move);
      appState.isAnimatingStep = false;
    });
  }

  function toggleAutoPlay() {
    if (!appState.solution) return;
    if (appState.isAutoPlaying) {
      stopAutoPlay();
      return;
    }
    if (appState.currentStepIdx >= appState.solution.steps.length) {
      goToStep(0, false);
    }
    appState.isAutoPlaying = true;
    dom['btn-step-autoplay'].innerHTML = '<i class="fa-solid fa-pause"></i><span>暫停</span>';

    const runNext = () => {
      if (!appState.isAutoPlaying || !appState.solution) return;
      if (appState.currentStepIdx >= appState.solution.steps.length) {
        stopAutoPlay();
        return;
      }
      advanceOneStep(false);
      appState.autoPlayTimer = setTimeout(runNext, 1350);
    };
    runNext();
  }

  function stopAutoPlay() {
    appState.isAutoPlaying = false;
    clearTimeout(appState.autoPlayTimer);
    if (dom['btn-step-autoplay']) {
      dom['btn-step-autoplay'].innerHTML = '<i class="fa-solid fa-play"></i><span>自動播放</span>';
    }
  }

  /** 一鍵清除全部六面掃描、色塊與解法步驟，回到初始掃描狀態 */
  function clearAllScanAndReset() {
    sound.playClick();
    stopAutoPlay();
    cube3d.stopSequence();
    appState.cubeState = Engine.createSolvedState();
    appState.scannedFaces.clear();
    appState.faceLabs = {};
    appState.faceRgbs = {};
    appState.targetScanFace = 'F';
    clearSolutionState(true);
    cube3d.setState(appState.cubeState);
    if (appState.virtualMode && vision) {
      vision.setVirtualFaceStickers(Engine.getFaceStickers(appState.virtualCubeState, 'F'));
    }
    if (vision) {
      vision.setScannedCenterRecords({});
      vision.resetStability();
    }
    renderCubeNet();
    updateCubeSummary();
    showToast('已一鍵清除全部掃描紀錄與步驟，請從前面（綠中心）重新掃描！', 'info');
    if (mascot) mascot.say('已經幫你全部清空歸零囉！現在可以重新把綠色中心面拿到鏡頭前掃描！');
  }

  /** 清除目前選中的單一面並立刻重掃 */
  function clearCurrentTargetFace() {
    const f = appState.targetScanFace;
    const info = FACE_INFO[f];
    sound.playClick();
    appState.scannedFaces.delete(f);
    delete appState.faceLabs[f];
    delete appState.faceRgbs[f];
    // 將該面先重設為純中心色，方便辨識出尚未重掃
    const resetFace9 = new Array(9).fill(f);
    appState.cubeState = Engine.setFaceStickers(appState.cubeState, f, resetFace9);
    clearSolutionState(true);
    cube3d.setState(appState.cubeState);
    if (vision) {
      vision.setScannedCenterRecords(appState.faceRgbs);
      vision.resetStability();
    }
    renderCubeNet();
    updateCubeSummary();
    showToast(`已清除【${info.name}（${info.colorName}）】資料，請重新對準該面掃描！`, 'info');
    sound.speak(`請重新掃描${info.colorName}中心面`);
  }

  /** 一鍵產生隨機打亂魔方範例並立即解算指引 */
  function loadScrambledDemo() {
    const scramble = Engine.generateScramble(14);
    const scrambled = Engine.applyMoves(Engine.createSolvedState(), scramble);
    appState.cubeState = scrambled;
    appState.virtualCubeState = scrambled.slice();
    appState.scannedFaces = new Set(FACES);
    appState.faceLabs = {};
    cube3d.setState(scrambled);
    renderCubeNet();
    updateCubeSummary();
    runSolveAndStartGuide();
  }

  // =========================================================================
  // 模式導覽與事件綁定
  // =========================================================================
  function setNavMode(mode) {
    appState.navMode = mode;
    document.querySelectorAll('.mode-btn').forEach((btn) =>
      btn.classList.toggle('is-active', btn.dataset.mode === mode)
    );
    if (mode === 'learn') {
      dom['tutorial-section'].scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (mode === 'instant') {
      clearSolutionState(true);
      syncVisionMode();
      showToast('已切換為「即時單面辨識」模式，將魔方任意面置於鏡頭前即可即時分析圖案！', 'info');
    } else {
      syncVisionMode();
    }
  }

  function bindAllEvents() {
    // 頁首模式切換
    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.playClick();
        setNavMode(btn.dataset.mode);
      });
    });

    // 語音與音效開關
    dom['btn-voice-toggle'].addEventListener('click', () => {
      sound.voiceEnabled = !sound.voiceEnabled;
      const btn = dom['btn-voice-toggle'];
      btn.classList.toggle('is-on', sound.voiceEnabled);
      btn.querySelector('i').className = sound.voiceEnabled
        ? 'fa-solid fa-volume-high'
        : 'fa-solid fa-volume-xmark';
      if (!sound.voiceEnabled) sound.stopSpeak();
      else sound.speak('語音指引已開啟', true);
    });

    dom['btn-sfx-toggle'].addEventListener('click', () => {
      sound.sfxEnabled = !sound.sfxEnabled;
      dom['btn-sfx-toggle'].classList.toggle('is-on', sound.sfxEnabled);
      if (sound.sfxEnabled) sound.playClick();
    });

    // 說明彈窗
    const closeHelp = () => { dom['help-modal'].hidden = true; };
    dom['btn-help-open'].addEventListener('click', () => {
      sound.playClick();
      dom['help-modal'].hidden = false;
    });
    dom['btn-help-close'].addEventListener('click', closeHelp);
    dom['btn-help-ok'].addEventListener('click', closeHelp);
    dom['help-modal'].addEventListener('click', (e) => {
      if (e.target === dom['help-modal']) closeHelp();
    });

    // 鏡頭控制鈕
    dom['btn-start-camera'].addEventListener('click', startRealCamera);
    dom['btn-start-virtual'].addEventListener('click', startVirtualDemo);
    dom['btn-toggle-cam'].addEventListener('click', () => {
      if (appState.cameraActive) stopCamera();
      else startRealCamera();
    });
    dom['btn-virtual-toggle'].addEventListener('click', () => {
      if (appState.cameraActive && appState.virtualMode) stopCamera();
      else startVirtualDemo();
    });

    // 手動立即鎖定此面
    dom['btn-capture-face'].addEventListener('click', () => {
      const cap = vision.captureNow();
      if (!cap) {
        showToast('尚未偵測到穩定畫面，請確認鏡頭已開啟', 'warning');
        return;
      }
      if (vision.mode === 'calibrate') {
        vision.calibrateColorNow(appState.selectedCalibColor);
        syncSmartCalibUI();
        reclassifyScannedFaces();
        sound.playScanLock();
        showToast(`已輔助記錄【${FACE_INFO[appState.selectedCalibColor].colorName}】於目前光源下的特徵！`, 'success');
      } else {
        handleFaceCaptured(appState.targetScanFace, cap.colors9, cap.labs9, cap.rgbs9);
      }
    });

    // 虛擬鏡頭體驗：模擬執行目前這一步（讓虛擬鏡頭畫面變成完成後的正面，觸發體感偵測！）
    dom['btn-virtual-action'].addEventListener('click', () => {
      if (!appState.solution || !appState.virtualMode) return;
      const idx = appState.currentStepIdx;
      if (idx >= appState.solution.steps.length) return;
      const nextFront9 = Engine.getFaceStickers(appState.solution.states[idx + 1], 'F');
      const curFront9 = Engine.getFaceStickers(appState.solution.states[idx], 'F');
      vision.setVirtualFaceStickers(nextFront9);

      // 若該步為背面層 B（正面不變），直接推進下一步
      if (nextFront9.join('') === curFront9.join('')) {
        advanceOneStep(true);
      } else {
        showToast('已模擬轉動魔方！請看鏡頭體感辨識自動偵測過關...', 'info');
      }
    });

    // 切換前後鏡頭
    dom['btn-switch-cam'].addEventListener('click', async () => {
      try {
        const info = await vision.toggleFacing();
        syncCameraUI(info);
        showToast('已切換攝影機鏡頭', 'info');
      } catch (e) {
        showToast('此裝置僅偵測到單一攝影機', 'warning');
      }
    });

    // 鏡像翻轉
    dom['btn-mirror-toggle'].addEventListener('click', () => {
      vision.setMirror(!vision.mirror);
      dom['camera-video'].classList.toggle('no-mirror', !vision.mirror);
      dom['btn-mirror-toggle'].classList.toggle('is-active', vision.mirror);
      sound.playClick();
    });

    // 自動鎖定開關
    dom['btn-autolock-toggle'].addEventListener('click', () => {
      vision.autoLock = !vision.autoLock;
      dom['btn-autolock-toggle'].classList.toggle('is-active', vision.autoLock);
      showToast(vision.autoLock ? '已開啟自動穩定鎖定' : '已切換為手動按下鎖定', 'info');
    });

    // 體感自動下一步開關
    dom['btn-motion-advance-toggle'].addEventListener('click', () => {
      vision.motionAutoAdvance = !vision.motionAutoAdvance;
      dom['btn-motion-advance-toggle'].classList.toggle('is-active', vision.motionAutoAdvance);
      showToast(vision.motionAutoAdvance ? '已開啟體感偵測自動跳下一步' : '已暫停體感自動跳步', 'info');
    });

    // 掃描框大小滑桿
    dom['range-box-scale'].addEventListener('input', (e) => {
      vision.setBoxScale(Number(e.target.value) / 100);
    });

    // 光線校準抽屜
    dom['btn-calibrate-toggle'].addEventListener('click', () => {
      const opening = dom['calibration-drawer'].hidden;
      dom['calibration-drawer'].hidden = !opening;
      dom['btn-calibrate-toggle'].classList.toggle('is-active', opening);
      syncVisionMode();
      sound.playClick();
    });

    dom['btn-calib-sample'].addEventListener('click', () => {
      if (!appState.cameraActive) {
        showToast('請先啟動鏡頭再進行取樣', 'warning');
        return;
      }
      if (vision.calibrateColorNow(appState.selectedCalibColor)) {
        syncSmartCalibUI();
        reclassifyScannedFaces();
        sound.playScanLock();
        showToast(`已更新【${FACE_INFO[appState.selectedCalibColor].colorName}】的本機光學記憶！`, 'success');
      }
    });

    dom['btn-calib-reset'].addEventListener('click', () => {
      vision.resetCalibration();
      syncSmartCalibUI();
      reclassifyScannedFaces();
      sound.playClick();
      showToast('已清除本機色彩學習記憶，恢復預設基準', 'info');
    });

    dom['btn-calib-done'].addEventListener('click', () => {
      dom['calibration-drawer'].hidden = true;
      dom['btn-calibrate-toggle'].classList.remove('is-active');
      syncVisionMode();
      sound.playClick();
    });

    // 3D 預覽工具按鈕
    dom['btn-3d-front'].addEventListener('click', () => {
      cube3d.resetCamera('default');
      sound.playClick();
    });
    dom['btn-3d-back'].addEventListener('click', () => {
      cube3d.resetCamera('back');
      sound.playClick();
    });
    dom['btn-scramble-demo'].addEventListener('click', () => {
      sound.playClick();
      loadScrambledDemo();
    });
    dom['btn-reset-cube'].addEventListener('click', clearAllScanAndReset);
    dom['btn-clear-all'].addEventListener('click', clearAllScanAndReset);
    dom['btn-net-clear'].addEventListener('click', clearAllScanAndReset);
    dom['btn-clear-current-face'].addEventListener('click', clearCurrentTargetFace);

    // 解算與步驟控制
    dom['btn-solve-now'].addEventListener('click', runSolveAndStartGuide);
    dom['btn-net-solve'].addEventListener('click', runSolveAndStartGuide);
    dom['btn-quick-demo-solve'].addEventListener('click', () => {
      sound.playClick();
      loadScrambledDemo();
    });

    dom['btn-step-prev'].addEventListener('click', () => {
      stopAutoPlay();
      if (!appState.solution || appState.currentStepIdx <= 0) return;
      sound.playClick();
      goToStep(appState.currentStepIdx - 1, true);
    });
    dom['btn-step-replay'].addEventListener('click', replayCurrentStep);
    dom['btn-step-autoplay'].addEventListener('click', toggleAutoPlay);
    dom['btn-step-next'].addEventListener('click', () => {
      stopAutoPlay();
      advanceOneStep(false);
    });

    // 智慧自動全域分色與物理守恆糾錯
    dom['btn-optimize-colors'].addEventListener('click', () => {
      if (Object.keys(appState.faceRgbs).length < 6 && Object.keys(appState.faceLabs).length < 6) {
        showToast('需先透過鏡頭掃描完整 6 個面，系統才能執行全域智慧分色與物理糾錯！', 'warning');
        return;
      }
      const smartRes = window.VisionEngine.smartResolveFullCube(
        appState.faceRgbs,
        appState.faceLabs,
        appState.cubeState
      );
      appState.cubeState = smartRes.state;
      cube3d.setState(smartRes.state);
      renderCubeNet();
      updateCubeSummary();
      sound.playScanLock();
      if (smartRes.repairedCount > 0) {
        showToast(`智慧引擎已完成全域分色，並透過物理守恆自動修復 ${smartRes.repairedCount} 格誤判！`, 'success');
      } else if (smartRes.valid) {
        showToast('智慧引擎已完成自動白平衡與 CIEDE2000 全域分色，54 格 100% 合法！', 'success');
      } else {
        showToast('已完成全域平衡分色，若仍有少數閃爍格可點擊展開圖快速微調！', 'warning');
      }
    });

    // 符號速查卡：點擊於 3D 魔方演示該單步
    document.querySelectorAll('.notation-card').forEach((card) => {
      card.addEventListener('click', () => {
        const move = card.dataset.demoMove;
        if (!move) return;
        stopAutoPlay();
        sound.playClick();
        const guide = Engine.MOVE_GUIDES[move];
        cube3d.setGuideMove(move);
        cube3d.animateMove(move, 520, true, () => {
          appState.cubeState = cube3d.state.slice();
          renderCubeNet();
          updateCubeSummary();
        });
        showToast(`3D 演示【${move}】：${guide.title}`, 'info');
        sound.speak(guide.title, true);
      });
    });

    // 七步教學公式卡：點擊於 3D 魔方連續演示完整公式
    document.querySelectorAll('[data-demo-alg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const algStr = btn.dataset.demoAlg;
        const moves = algStr.trim().split(/\s+/).filter(Boolean);
        stopAutoPlay();
        clearSolutionState(true);
        cube3d.stopSequence();
        cube3d.setState(Engine.createSolvedState());
        cube3d.resetCamera('default');

        // 滾動讓使用者方便看見 3D 魔方（尤其是手機版）
        document.querySelector('.cube3d-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        showToast(`開始 3D 演示公式：${algStr}`, 'info');

        cube3d.playSequence(
          moves,
          440,
          (m) => {
            sound.playClick();
            dom['step-counter-text'].textContent = `演示中：${m}`;
          },
          () => {
            appState.cubeState = cube3d.state.slice();
            renderCubeNet();
            updateCubeSummary();
            cube3d.setGuideMove(null);
            dom['step-counter-text'].textContent = '演示完成';
            showToast('公式演示完成！點擊「立即解算指引」可直接練習還原', 'success');
          }
        );
      });
    });

    // 鍵盤快捷鍵（方便雙手拿魔方時用空白鍵/方向鍵操作）
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape' && !dom['help-modal'].hidden) {
        dom['help-modal'].hidden = true;
      } else if (e.key === 'ArrowRight' && appState.solution) {
        e.preventDefault();
        stopAutoPlay();
        advanceOneStep(false);
      } else if (e.key === 'ArrowLeft' && appState.solution) {
        e.preventDefault();
        stopAutoPlay();
        if (appState.currentStepIdx > 0) goToStep(appState.currentStepIdx - 1, true);
      } else if (e.key === ' ' && appState.cameraActive && !appState.solution) {
        e.preventDefault();
        dom['btn-capture-face'].click();
      }
    });
  }

  // =========================================================================
  // 系統初始化入口
  // =========================================================================
  function init() {
    cacheDom();

    sound = new window.SoundCoach();
    cube3d = new window.Cube3DView(dom['cube-3d-canvas'], { interactive: true });
    mascot = new window.MascotController('mascot-widget');

    vision = new window.VisionEngine(dom['camera-video'], dom['camera-overlay'], {
      onFrame: handleVisionFrame,
      onFaceAutoLocked: (payload) => {
        handleFaceCaptured(payload.face, payload.colors9, payload.labs9, payload.rgbs9);
      },
      onStepDetected: () => {
        advanceOneStep(true);
      }
    });

    initInstantMiniGrid();
    initFaceScanTabs();
    initPaletteSwatches();
    initCalibrationGrid();
    syncSmartCalibUI();
    renderCubeNet();
    updateCubeSummary();
    updateWorkflowSteps();
    bindAllEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
