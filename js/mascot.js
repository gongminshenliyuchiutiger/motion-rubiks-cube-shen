/**
 * MotionRubiksCubeShen - 左下角可自由移動霓虹抖動吉祥物控制器
 * 支援滑鼠與觸控全螢幕自由拖曳、視窗防溢出邊界保護、點擊互動小語氣泡、雙擊回歸原位
 */

(function (global) {
  'use strict';

  const CHEER_MESSAGES = [
    '拿著魔方對準綠色鏡頭框，我會即時幫你辨識並引導怎麼轉！',
    '小秘訣：掃描六面時讓魔方稍微停穩半秒，系統就會自動「叮」一聲鎖定喔！',
    '不用擔心燈光色偏！依序掃完六面後，智慧引擎會自動白平衡並套用物理守恆幫你修正誤差喔！',
    '你可以把我拖到畫面任何喜歡的位置！雙擊我就會乖乖飛回左下角喔！',
    '沒拿實體魔方在手邊嗎？按下「虛擬鏡頭體驗」，一樣能測試完整 AR 指引！',
    '右手公式「上勾下回」（R U R\' U\'）是魔方新手最實用的萬用起手式！',
    '如果偶爾有單格誤判，看 2D 展開圖上方的格數計數器點一下就能更正，也能按「一鍵清除」重來喔！'
  ];

  class MascotController {
    constructor(widgetId) {
      this.el = document.getElementById(widgetId);
      if (!this.el) return;

      this.bubble = this.el.querySelector('.mascot-bubble');
      this.bubbleText = this.el.querySelector('.mascot-bubble-text');
      this.img = this.el.querySelector('.mascot-img');

      this.isDragging = false;
      this.hasMoved = false;
      this.pointerId = null;
      this.startX = 0;
      this.startY = 0;
      this.origLeft = 0;
      this.origTop = 0;
      this.msgIndex = 0;
      this.bubbleTimer = null;
      this.customPos = false;

      this.bindEvents();
    }

    bindEvents() {
      // 阻止圖片預設拖曳鬼影
      if (this.img) {
        this.img.addEventListener('dragstart', (e) => e.preventDefault());
      }

      this.el.addEventListener('pointerdown', (e) => {
        // 若點擊的是氣泡關閉鈕則不觸發拖曳
        if (e.target.closest('.mascot-bubble-close')) return;

        this.isDragging = true;
        this.hasMoved = false;
        this.pointerId = e.pointerId;
        this.el.setPointerCapture(e.pointerId);

        const rect = this.el.getBoundingClientRect();
        this.startX = e.clientX;
        this.startY = e.clientY;
        this.origLeft = rect.left;
        this.origTop = rect.top;

        // 切換為 left/top 定位以自由移動至任何角落
        this.el.style.left = rect.left + 'px';
        this.el.style.top = rect.top + 'px';
        this.el.style.bottom = 'auto';
        this.el.style.right = 'auto';
        this.el.classList.add('is-dragging');
      });

      this.el.addEventListener('pointermove', (e) => {
        if (!this.isDragging || e.pointerId !== this.pointerId) return;
        const dx = e.clientX - this.startX;
        const dy = e.clientY - this.startY;

        if (!this.hasMoved && Math.hypot(dx, dy) > 5) {
          this.hasMoved = true;
          this.customPos = true;
        }

        if (this.hasMoved) {
          this.setPosition(this.origLeft + dx, this.origTop + dy);
        }
      });

      const finishDrag = (e) => {
        if (!this.isDragging || e.pointerId !== this.pointerId) return;
        this.isDragging = false;
        this.el.classList.remove('is-dragging');
        try {
          this.el.releasePointerCapture(e.pointerId);
        } catch (err) {}

        if (!this.hasMoved) {
          // 單純點擊：顯示互動教學小語氣泡
          this.sayNext();
        }
      };

      this.el.addEventListener('pointerup', finishDrag);
      this.el.addEventListener('pointercancel', finishDrag);

      // 雙擊回歸左下角預設位置
      this.el.addEventListener('dblclick', (e) => {
        if (e.target.closest('.mascot-bubble')) return;
        this.resetToCorner();
        this.say('已咻一聲回到左下角定位！');
      });

      // 關閉氣泡鈕
      const closeBtn = this.el.querySelector('.mascot-bubble-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.hideBubble();
        });
      }

      // 視窗縮放時確保吉祥物不超出可視範圍
      global.addEventListener('resize', () => {
        if (this.customPos) {
          const rect = this.el.getBoundingClientRect();
          this.setPosition(rect.left, rect.top);
        }
      });
    }

    setPosition(left, top) {
      const margin = 8;
      const w = this.el.offsetWidth || 100;
      const h = this.el.offsetHeight || 130;
      const maxLeft = Math.max(margin, global.innerWidth - w - margin);
      const maxTop = Math.max(margin, global.innerHeight - h - margin);

      const clampedLeft = Math.min(Math.max(margin, left), maxLeft);
      const clampedTop = Math.min(Math.max(margin, top), maxTop);

      this.el.style.left = clampedLeft + 'px';
      this.el.style.top = clampedTop + 'px';
      this.el.style.bottom = 'auto';
      this.el.style.right = 'auto';

      // 若吉祥物移到右側，自動把氣泡轉向左邊展開避免被切掉
      if (clampedLeft > global.innerWidth * 0.55) {
        this.el.classList.add('bubble-left');
      } else {
        this.el.classList.remove('bubble-left');
      }
      if (clampedTop < 140) {
        this.el.classList.add('bubble-bottom');
      } else {
        this.el.classList.remove('bubble-bottom');
      }
    }

    resetToCorner() {
      this.customPos = false;
      this.el.style.left = '';
      this.el.style.top = '';
      this.el.style.bottom = '';
      this.el.style.right = '';
      this.el.classList.remove('bubble-left', 'bubble-bottom');
    }

    say(text, duration) {
      if (!this.bubble || !this.bubbleText) return;
      this.bubbleText.textContent = text;
      this.bubble.classList.add('is-visible');
      clearTimeout(this.bubbleTimer);
      this.bubbleTimer = setTimeout(() => {
        this.hideBubble();
      }, duration || 5200);
    }

    sayNext() {
      const msg = CHEER_MESSAGES[this.msgIndex % CHEER_MESSAGES.length];
      this.msgIndex++;
      this.say(msg);
    }

    hideBubble() {
      if (this.bubble) {
        this.bubble.classList.remove('is-visible');
      }
    }
  }

  global.MascotController = MascotController;
})(typeof window !== 'undefined' ? window : globalThis);
