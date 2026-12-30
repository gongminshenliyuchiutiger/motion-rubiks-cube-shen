/**
 * MotionRubiksCubeShen - Web Audio 合成音效與繁體中文語音教練引擎
 * 零外部音檔相依，提供清脆操作回饋音與語音指引播報
 */

(function (global) {
  'use strict';

  class SoundCoach {
    constructor() {
      this.sfxEnabled = true;
      this.voiceEnabled = true;
      this.ctx = null;
      this.lastSpoken = '';
      this.lastSpeakTime = 0;
    }

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playTone(freq, duration, type, gainVal, delay) {
      if (!this.sfxEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal || 0.14, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    /** 掃描鎖定單面成功音效 */
    playScanLock() {
      this.playTone(587.33, 0.12, 'triangle', 0.14, 0);
      this.playTone(880.0, 0.18, 'sine', 0.16, 0.08);
    }

    /** 體感完成一步驟提示音 */
    playStepDone() {
      this.playTone(659.25, 0.1, 'sine', 0.14, 0);
      this.playTone(987.77, 0.15, 'sine', 0.15, 0.07);
    }

    /** 單純點擊或步驟切換微音 */
    playClick() {
      this.playTone(520, 0.06, 'sine', 0.08, 0);
    }

    /** 錯誤或驗證異常提示音 */
    playError() {
      this.playTone(240, 0.15, 'sawtooth', 0.09, 0);
      this.playTone(185, 0.2, 'sawtooth', 0.09, 0.12);
    }

    /** 全部還原慶祝琶音和弦 */
    playSolvedFanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      notes.forEach((n, idx) => {
        this.playTone(n, 0.28, 'triangle', 0.14, idx * 0.09);
      });
    }

    /** 繁體中文語音播報（具備防重複冷卻） */
    speak(text, force) {
      if (!this.voiceEnabled || !text) return;
      if (typeof global.speechSynthesis === 'undefined') return;

      const now = Date.now();
      if (!force && text === this.lastSpoken && now - this.lastSpeakTime < 1400) {
        return;
      }
      this.lastSpoken = text;
      this.lastSpeakTime = now;

      try {
        global.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'zh-TW';
        utter.rate = 1.08;
        utter.pitch = 1.02;
        utter.volume = 0.92;

        // 優先挑選繁體中文語音
        const voices = global.speechSynthesis.getVoices();
        const zhTW = voices.find((v) => /zh[-_]?tw/i.test(v.lang)) ||
                     voices.find((v) => /zh/i.test(v.lang));
        if (zhTW) utter.voice = zhTW;

        global.speechSynthesis.speak(utter);
      } catch (e) {
        // 忽略不支援環境
      }
    }

    stopSpeak() {
      if (typeof global.speechSynthesis !== 'undefined') {
        try {
          global.speechSynthesis.cancel();
        } catch (e) {}
      }
    }
  }

  global.SoundCoach = SoundCoach;
})(typeof window !== 'undefined' ? window : globalThis);
