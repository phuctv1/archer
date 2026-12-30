(() => {
  "use strict";

  /* =========================================================================
   * 1. CONSTANTS & CONFIGURATION
   * ========================================================================= */
  const CONFIG = {
    WORLD_W: 1280,
    WORLD_H: 720,
    GRAVITY: 720,
    MIN_PULL: 18,
    MAX_PULL: 150,
    MIN_SPEED: 380,
    MAX_SPEED: 1120,
    BASE_ARROW_DAMAGE: 56,
    HEADSHOT_MULT: 2.0,
    PLAYER_MAX_HP: 180,
    STARTING_SHIELD: 45,
    STARTING_GOLD: 60,
    BASE_CRIT_CHANCE: 0.15,
    BASE_CRIT_MULT: 2.0,
    MAX_ACTIVE_BUFFS: Infinity,
    SHIELD_DURATION: 24,
    ATTACK_SURGE_DURATION: 12,
    BASE_DRAW_CHARGE_TIME: 0.52,
    SHOT_COOLDOWN: 0.21,
    MAX_ENEMIES_PER_SPAWN: 30,
    TERRAIN_SEGMENT_WIDTH: 180,
    STORAGE_KEY: "stickman_archer_parabolic_stats_v1",
  };

  const GAME_STATE = {
    MENU: "MENU",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    WAVE_CLEAR: "WAVE_CLEAR",
    BUFF_SELECT: "BUFF_SELECT",
    GAME_OVER: "GAME_OVER",
    STATS: "STATS",
  };

  const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
  const randRange = (min, max) => min + Math.random() * (max - min);
  const randInt = (min, max) => Math.floor(randRange(min, max + 1));
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist2 = (x1, y1, x2, y2) => (x2 - x1) ** 2 + (y2 - y1) ** 2;

  /* =========================================================================
   * 2. LOCAL STORAGE MANAGER
   * ========================================================================= */
  class StorageManager {
    constructor(key) {
      this.key = key;
      this.data = this.load();
    }

    defaultData() {
      return {
        highScore: 0,
        highestWave: 0,
        totalKills: 0,
        totalArrowsFired: 0,
        totalHits: 0,
        totalHeadshots: 0,
        buffUsage: {},
        muted: false,
      };
    }

    load() {
      try {
        const raw = localStorage.getItem(this.key);
        if (!raw) return this.defaultData();
        const parsed = JSON.parse(raw);
        return {
          ...this.defaultData(),
          ...parsed,
          buffUsage: { ...(parsed.buffUsage || {}) },
        };
      } catch {
        return this.defaultData();
      }
    }

    save() {
      try {
        localStorage.setItem(this.key, JSON.stringify(this.data));
      } catch {
        // Ignore storage quota or private-mode restrictions
      }
    }

    recordArrow(count = 1) {
      this.data.totalArrowsFired += count;
      this.save();
    }

    recordHit(isHeadshot) {
      this.data.totalHits += 1;
      if (isHeadshot) this.data.totalHeadshots += 1;
      this.save();
    }

    recordKill() {
      this.data.totalKills += 1;
      this.save();
    }

    recordBuff(buffId) {
      this.data.buffUsage[buffId] = (this.data.buffUsage[buffId] || 0) + 1;
      this.save();
    }

    updateHighs(score, wave) {
      let isNewHigh = false;
      if (score > this.data.highScore) {
        this.data.highScore = score;
        isNewHigh = true;
      }
      if (wave > this.data.highestWave) {
        this.data.highestWave = wave;
      }
      this.save();
      return isNewHigh;
    }

    setMuted(muted) {
      this.data.muted = Boolean(muted);
      this.save();
    }

    reset() {
      const keepMute = this.data.muted;
      this.data = this.defaultData();
      this.data.muted = keepMute;
      this.save();
    }
  }

  /* =========================================================================
   * 3. WEB AUDIO SYNTHESIZER
   * ========================================================================= */
  class AudioManager {
    constructor(storage) {
      this.storage = storage;
      this.ctx = null;
      this.muted = storage.data.muted;
      this.lastDrawTick = 0;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => { });
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      this.storage.setMuted(this.muted);
      return this.muted;
    }

    canPlay() {
      return !this.muted && this.ctx && this.ctx.state === "running";
    }

    playTone({ freq = 440, endFreq = null, type = "sine", duration = 0.15, gain = 0.15, delay = 0 }) {
      if (!this.canPlay()) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(gain, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playNoise({ duration = 0.18, gain = 0.14, filterFreq = 900, filterType = "bandpass" }) {
      if (!this.canPlay()) return;
      const sampleRate = this.ctx.sampleRate;
      const length = Math.max(1, Math.floor(sampleRate * duration));
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = filterFreq;

      const g = this.ctx.createGain();
      const now = this.ctx.currentTime;
      g.gain.setValueAtTime(gain, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.ctx.destination);
      src.start(now);
    }

    playBowDrawTick(ratio) {
      const nowMs = performance.now();
      if (nowMs - this.lastDrawTick < 110) return;
      this.lastDrawTick = nowMs;
      this.playTone({
        freq: 140 + ratio * 120,
        endFreq: 120 + ratio * 110,
        type: "triangle",
        duration: 0.045,
        gain: 0.035,
      });
    }

    playBowRelease(powerRatio) {
      this.playTone({
        freq: 220 + powerRatio * 140,
        endFreq: 95,
        type: "triangle",
        duration: 0.14,
        gain: 0.18,
      });
      this.playNoise({
        duration: 0.12,
        gain: 0.08 + powerRatio * 0.06,
        filterFreq: 1800 + powerRatio * 1000,
        filterType: "bandpass",
      });
    }

    playHit(isHeadshot) {
      if (isHeadshot) {
        this.playTone({ freq: 880, endFreq: 1320, type: "sine", duration: 0.18, gain: 0.22 });
        this.playTone({ freq: 1320, endFreq: 1760, type: "triangle", duration: 0.14, gain: 0.15, delay: 0.03 });
        this.playNoise({ duration: 0.09, gain: 0.12, filterFreq: 2400, filterType: "highpass" });
      } else {
        this.playTone({ freq: 170, endFreq: 75, type: "sine", duration: 0.11, gain: 0.18 });
        this.playNoise({ duration: 0.07, gain: 0.09, filterFreq: 800, filterType: "lowpass" });
      }
    }

    playArmorClang() {
      this.playTone({ freq: 620, endFreq: 420, type: "square", duration: 0.1, gain: 0.09 });
      this.playTone({ freq: 940, endFreq: 710, type: "triangle", duration: 0.12, gain: 0.1 });
    }

    playExplosion() {
      this.playTone({ freq: 130, endFreq: 34, type: "sawtooth", duration: 0.34, gain: 0.24 });
      this.playNoise({ duration: 0.36, gain: 0.22, filterFreq: 450, filterType: "lowpass" });
    }

    playElemental(type) {
      if (type === "fire") {
        this.playNoise({ duration: 0.15, gain: 0.1, filterFreq: 1400, filterType: "bandpass" });
      } else if (type === "ice") {
        this.playTone({ freq: 1250, endFreq: 1950, type: "sine", duration: 0.14, gain: 0.1 });
      } else if (type === "poison") {
        this.playNoise({ duration: 0.12, gain: 0.08, filterFreq: 2600, filterType: "highpass" });
      }
    }

    playEnemyDeath() {
      this.playTone({ freq: 310, endFreq: 95, type: "sawtooth", duration: 0.22, gain: 0.14 });
    }

    playPlayerHurt() {
      this.playTone({ freq: 150, endFreq: 55, type: "sawtooth", duration: 0.24, gain: 0.2 });
    }

    playBuffSelect() {
      this.playTone({ freq: 523.25, type: "triangle", duration: 0.12, gain: 0.14, delay: 0 });
      this.playTone({ freq: 659.25, type: "triangle", duration: 0.12, gain: 0.14, delay: 0.07 });
      this.playTone({ freq: 783.99, type: "triangle", duration: 0.18, gain: 0.16, delay: 0.14 });
    }

    playWaveClear() {
      const notes = [440, 554.37, 659.25, 880];
      notes.forEach((f, idx) => {
        this.playTone({ freq: f, type: "triangle", duration: 0.22, gain: 0.15, delay: idx * 0.08 });
      });
    }

    playGameOver() {
      const notes = [330, 293.66, 246.94, 196];
      notes.forEach((f, idx) => {
        this.playTone({ freq: f, type: "sawtooth", duration: 0.25, gain: 0.12, delay: idx * 0.12 });
      });
    }

    playShieldUp() {
      this.playTone({ freq: 440, endFreq: 720, type: "sine", duration: 0.2, gain: 0.15 });
      this.playTone({ freq: 660, endFreq: 990, type: "triangle", duration: 0.18, gain: 0.12, delay: 0.06 });
    }

    playHeal() {
      this.playTone({ freq: 523.25, endFreq: 659.25, type: "sine", duration: 0.18, gain: 0.14 });
      this.playTone({ freq: 783.99, endFreq: 1046.5, type: "sine", duration: 0.22, gain: 0.12, delay: 0.08 });
    }

    playUpgrade() {
      this.playTone({ freq: 392, type: "triangle", duration: 0.1, gain: 0.14, delay: 0 });
      this.playTone({ freq: 523.25, type: "triangle", duration: 0.12, gain: 0.14, delay: 0.06 });
      this.playTone({ freq: 783.99, type: "triangle", duration: 0.18, gain: 0.16, delay: 0.12 });
    }
  }

  /* =========================================================================
   * 4. BUFF SYSTEM (18 BUFFS, UNLIMITED STACKING, %ATK & %HP SCALING)
   * ========================================================================= */
  const BUFF_CATALOG = [
    {
      id: "fire",
      name: "Fire Arrow",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "🔥",
      color: "#fb923c",
      maxLevel: Infinity,
      describe: (lv) =>
        `Nổ lửa +${30 + lv * 20}% ATK và thiêu đốt ${25 + lv * 15}% ATK + ${(1.2 + lv * 0.6).toFixed(1)}% Max HP địch/s (3.5s).`,
    },
    {
      id: "ice",
      name: "Ice Arrow",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "❄️",
      color: "#38bdf8",
      maxLevel: Infinity,
      describe: (lv) => {
        const slowPct = Math.min(85, 35 + lv * 10);
        const freezePct = Math.min(75, 22 + lv * 10);
        return `Băng giá +${24 + lv * 14}% ATK, chậm ${slowPct}%, ${freezePct}% đóng băng & khiến địch nhận +${15 + lv * 10}% sát thương.`;
      },
    },
    {
      id: "poison",
      name: "Poison Arrow",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "☠️",
      color: "#4ade80",
      maxLevel: Infinity,
      describe: (lv) =>
        `Độc cộng dồn (tối đa 8 tầng) gây ${20 + lv * 12}% ATK + ${(0.8 + lv * 0.45).toFixed(1)}% Max HP/s (4.5s), xuyên giáp & khiên.`,
    },
    {
      id: "homing",
      name: "Homing Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "🎯",
      color: "#c084fc",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tự uốn quỹ đạo truy đuổi mạnh (cấp ${lv}) và tăng +${lv * 15}% sát thương chuẩn xác.`,
    },
    {
      id: "piercing",
      name: "Piercing Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "⚡",
      color: "#22d3ee",
      maxLevel: Infinity,
      describe: (lv) =>
        `Xuyên qua tối đa ${lv * 2} địch, xuyên giáp và tăng +12% sát thương sau mỗi mục tiêu xuyên qua.`,
    },
    {
      id: "double",
      name: "Double Arrow",
      category: "Số lượng",
      catKey: "quantity",
      icon: "🏹",
      color: "#fbbf24",
      maxLevel: 1,
      describe: () => `Bắn ra thêm +1 mũi tên song song theo góc lệch nhỏ.`,
    },
    {
      id: "triple",
      name: "Triple Arrow",
      category: "Số lượng",
      catKey: "quantity",
      icon: "🔱",
      color: "#f59e0b",
      maxLevel: 1,
      describe: () => `Bắn thêm +2 mũi tên tỏa hình quạt, kết hợp hoàn hảo với buff nguyên tố.`,
    },
    {
      id: "multishot",
      name: "Multi Shot",
      category: "Số lượng",
      catKey: "quantity",
      icon: "✨",
      color: "#fde047",
      maxLevel: Infinity,
      describe: (lv) => `Tăng thêm +${lv * 2} mũi tên mỗi phát bắn (cộng dồn vô hạn với Double/Triple).`,
    },
    {
      id: "power",
      name: "Power Shot",
      category: "Sức mạnh",
      catKey: "power",
      icon: "💥",
      color: "#f87171",
      maxLevel: Infinity,
      describe: (lv) =>
        `Nhân sát thương cơ bản ×${Math.pow(1.38, lv).toFixed(2)} (+38% cộng dồn mỗi cấp).`,
    },
    {
      id: "crit",
      name: "Critical Shot",
      category: "Sức mạnh",
      catKey: "power",
      icon: "🗡️",
      color: "#fb7185",
      maxLevel: Infinity,
      describe: (lv) =>
        `+${lv * 20}% tỷ lệ chí mạng (vượt 100% thành Siêu Chí Mạng), hệ số Crit ×${(1.85 + lv * 0.45).toFixed(2)}.`,
    },
    {
      id: "explosive",
      name: "Explosive Arrow",
      category: "Sức mạnh",
      catKey: "power",
      icon: "💣",
      color: "#f97316",
      maxLevel: Infinity,
      describe: (lv) =>
        `Vụ nổ rộng (${Math.min(260, 75 + lv * 22)}px) gây ${70 + lv * 25}% sát thương mũi tên (nổ lan cả chí mạng).`,
    },
    {
      id: "quickdraw",
      name: "Quick Draw",
      category: "Sức mạnh",
      catKey: "power",
      icon: "⏱️",
      color: "#60a5fa",
      maxLevel: Infinity,
      describe: (lv) =>
        `Giảm ${Math.round((1 - 1 / (1 + lv * 0.35)) * 100)}% thời gian kéo cung và tăng tốc độ ra tên.`,
    },
    {
      id: "rapidfire",
      name: "Rapid Fire",
      category: "Sức mạnh",
      catKey: "power",
      icon: "⚡",
      color: "#facc15",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng tốc độ bắn +${Math.round((Math.min(5.0, 1 + lv * 0.4) - 1) * 100)}% và +${lv * 10}% Attack.`,
    },
    {
      id: "longrange",
      name: "Long Range",
      category: "Sức mạnh",
      catKey: "power",
      icon: "🚀",
      color: "#34d399",
      maxLevel: Infinity,
      describe: (lv) =>
        `+${lv * 18}% vận tốc tên và thưởng tới +${18 + lv * 12}% sát thương bắn xa (Sniper).`,
    },
    {
      id: "aegis",
      name: "Aegis Shield",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🛡️",
      color: "#38bdf8",
      maxLevel: Infinity,
      describe: (lv) =>
        `Nhận +${lv * 55} Shield tạm thời (22s); khi còn khiên tăng +${15 + lv * 10}% Attack.`,
    },
    {
      id: "lifesteal",
      name: "Bloodlust",
      category: "Sinh tồn",
      catKey: "defense",
      icon: "🩸",
      color: "#10b981",
      maxLevel: Infinity,
      describe: (lv) =>
        `Hạ địch hồi ${Math.min(50, 3 + lv * 3)}% HP tối đa & tăng +${20 + lv * 12}% sát thương kết liễu địch dưới 45% HP.`,
    },
    {
      id: "ironwill",
      name: "Iron Will",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🪨",
      color: "#94a3b8",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng +${lv * 20}% HP tối đa và giảm ${Math.min(75, lv * 12)}% sát thương nhận vào.`,
    },
    {
      id: "combofury",
      name: "Combo Fury",
      category: "Tấn công",
      catKey: "power",
      icon: "⚔️",
      color: "#fb7185",
      maxLevel: Infinity,
      describe: (lv) =>
        `Mỗi phát trúng tăng +${12 + lv * 6}% Attack (tối đa 8 tầng; bắn hụt chỉ mất 2 tầng).`,
    },
    {
      id: "chainlightning",
      name: "Chain Lightning",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "🌩️",
      color: "#60a5fa",
      maxLevel: Infinity,
      describe: (lv) =>
        `Phóng tia sét lan tới ${1 + lv} kẻ địch lân cận, gây ${35 + lv * 15}% sát thương xuyên giáp.`,
    },
    {
      id: "ricochet",
      name: "Ricochet Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "🔄",
      color: "#2dd4bf",
      maxLevel: Infinity,
      describe: (lv) =>
        `Mũi tên nảy lại khi chạm đất/vật cản tối đa ${lv} lần và giữ nguyên quỹ đạo truy sát.`,
    },
    {
      id: "berserker",
      name: "Berserker",
      category: "Tấn công",
      catKey: "power",
      icon: "💢",
      color: "#f43f5e",
      maxLevel: Infinity,
      describe: (lv) =>
        `Máu càng thấp sát thương càng cao (tối đa +${40 + lv * 25}% Attack) & hút ${4 + lv * 2}% HP khi đánh dưới 40% máu.`,
    },
    {
      id: "guardian",
      name: "Guardian Aura",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "💠",
      color: "#38bdf8",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tự hồi +${3 + lv * 3} Shield mỗi 3s (tối đa ${45 + lv * 30}) & giảm hồi chiêu bắn +${lv * 8}%.`,
    },
    {
      id: "headhunter",
      name: "Headhunter",
      category: "Tấn công",
      catKey: "power",
      icon: "💀",
      color: "#fbbf24",
      maxLevel: Infinity,
      describe: (lv) =>
        `Headshot mạnh thêm +${lv * 35}% sát thương; kết liễu bằng Headshot hồi +${lv * 15} Shield.`,
    },
    {
      id: "phantomarrows",
      name: "Phantom Barrage",
      category: "Số lượng",
      catKey: "quantity",
      icon: "👻",
      color: "#c084fc",
      maxLevel: Infinity,
      describe: (lv) =>
        `${Math.min(85, 20 + lv * 12)}% tỷ lệ triệu hồi thêm ${1 + Math.floor(lv / 3)} mũi tên Bóng Ma phóng cầu vồng.`,
    },
    {
      id: "windwalker",
      name: "Wind Walker",
      category: "Sinh tồn",
      catKey: "defense",
      icon: "🦅",
      color: "#2dd4bf",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng +${lv * 18}% tốc chạy, thêm +${1 + Math.floor((lv - 1) / 2)} lần nhảy không trung & ${Math.min(40, 8 + lv * 5)}% né đòn.`,
    },
    {
      id: "meteorstorm",
      name: "Starfall",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "☄️",
      color: "#f97316",
      maxLevel: Infinity,
      describe: (lv) =>
        `${Math.min(85, 30 + lv * 10)}% gọi Sao Băng giáng xuống đầu mục tiêu, nổ ${65 + lv * 25}% Attack diện rộng.`,
    },
    {
      id: "armorbreak",
      name: "Sunder Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "🔨",
      color: "#f59e0b",
      maxLevel: Infinity,
      describe: (lv) =>
        `Phá -15% Giáp mỗi phát & gây +${45 + lv * 25}% sát thương lên địch mang Giáp hoặc Khiên.`,
    },
    {
      id: "execute",
      name: "Reaper's Mark",
      category: "Tấn công",
      catKey: "power",
      icon: "🗡️",
      color: "#ef4444",
      maxLevel: Infinity,
      describe: (lv) =>
        `Gây thêm tới +${20 + lv * 12}% sát thương theo máu mất & kết liễu quái thường dưới ${Math.min(28, 12 + lv * 3)}% HP.`,
    },
    {
      id: "thorns",
      name: "Giáp Gai",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🌵",
      color: "#a3e635",
      maxLevel: Infinity,
      describe: (lv) =>
        `[Độc quyền Người Chơi] Giảm ${Math.min(45, lv * 8)}% sát thương nhận vào & phản ${80 + lv * 40}% ATK sát thương chuẩn về kẻ tấn công.`,
    },
    {
      id: "shockwave",
      name: "Sóng Xung Kích",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "💥",
      color: "#fb923c",
      maxLevel: Infinity,
      describe: (lv) =>
        `Đòn bắn tạo xung kích bán kính 145px gây ${45 + lv * 20}% ATK xuyên giáp, đẩy lùi & ngắt gồng đòn địch.`,
    },
    {
      id: "venomnova",
      name: "Bộc Phát Độc Lửa",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "☣️",
      color: "#4ade80",
      maxLevel: Infinity,
      describe: (lv) =>
        `Hạ địch đang dính Cháy/Băng/Độc kích nổ lan trạng thái trong 260px kèm ${120 + lv * 45}% ATK.`,
    },
    {
      id: "overclock",
      name: "Quá Tải Cung Nỏ",
      category: "Tấn công",
      catKey: "power",
      icon: "⚡",
      color: "#facc15",
      maxLevel: Infinity,
      describe: (lv) =>
        `Mỗi phát thứ 5 thành Siêu Phát Bắn: +${80 + lv * 35}% sát thương, chắc chắn Chí Mạng & thêm +2 mũi tên.`,
    },
    {
      id: "titanheart",
      name: "Trái Tim Khổng Lồ",
      category: "Sinh tồn",
      catKey: "defense",
      icon: "❤️‍🔥",
      color: "#f43f5e",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng thẳng +${lv * 50} Max HP gốc, +${lv * 15}% Attack cơ bản & tự hồi ${2 + lv}% Max HP mỗi 5 giây.`,
    },
    {
      id: "sniperstance",
      name: "Xạ Thủ Kiên Định",
      category: "Tấn công",
      catKey: "power",
      icon: "🎯",
      color: "#38bdf8",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng tới +${35 + lv * 18}% sát thương theo cự ly bắn & cộng thêm +${lv * 10}% Tỷ lệ Chí Mạng.`,
    },
    {
      id: "holyward",
      name: "Thánh Khiên Hộ Mệnh",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🕊️",
      color: "#fde047",
      maxLevel: Infinity,
      describe: (lv) =>
        `Chặn 1 đòn chí tử (giữ 30% HP + tạo ${lv * 100} Shield, hồi 35s) & tăng +${lv * 12}% lượng mọi Shield nhận được.`,
    },
    {
      id: "goldrush",
      name: "Thợ Săn Kho Báu",
      category: "Sinh tồn",
      catKey: "defense",
      icon: "🪙",
      color: "#fbbf24",
      maxLevel: Infinity,
      describe: (lv) =>
        `Tăng +${lv * 35}% Vàng & EXP khi hạ địch; mỗi 200 Vàng đang giữ cộng thêm +${lv * 4}% Attack.`,
    },
    {
      id: "frostnova",
      name: "Vụ Nổ Băng Vĩnh Cửu",
      category: "Nguyên tố",
      catKey: "elemental",
      icon: "🧊",
      color: "#7dd3fc",
      maxLevel: Infinity,
      describe: (lv) =>
        `Mỗi 4 phát trúng (hoặc khi vỡ Shield) nổ vòng băng 280px gây ${75 + lv * 30}% ATK & đóng băng quái thường.`,
    },
    {
      id: "multicrit",
      name: "Liên Hoàn Chí Mạng",
      category: "Tấn công",
      catKey: "power",
      icon: "💠",
      color: "#c084fc",
      maxLevel: Infinity,
      describe: (lv) =>
        `Đòn Chí Mạng phóng thêm 1 mũi tên cộng hưởng (${60 + lv * 20}% ATK) nhắm mục tiêu gần & +${lv * 12}% Crit DMG.`,
    },
  ];

  const BUFF_BY_ID = Object.fromEntries(BUFF_CATALOG.map((b) => [b.id, b]));

  class BuffSystem {
    constructor() {
      this.levels = {};
    }

    reset() {
      this.levels = {};
    }

    getLevel(id) {
      return this.levels[id] || 0;
    }

    getOwnedList() {
      return Object.entries(this.levels)
        .filter(([, lv]) => lv > 0)
        .map(([id, lv]) => ({ def: BUFF_BY_ID[id], level: lv }));
    }

    getOwnedCount() {
      return this.getOwnedList().length;
    }

    add(id) {
      const def = BUFF_BY_ID[id];
      if (!def) return false;
      const cur = this.getLevel(id);
      if (cur >= def.maxLevel) return false;
      this.levels[id] = cur + 1;
      return true;
    }

    remove(id) {
      if (this.levels[id]) {
        delete this.levels[id];
        return true;
      }
      return false;
    }

    getEligibleOptions(count = 3, excludeIds = []) {
      const excluded = new Set(excludeIds);
      const pool = BUFF_CATALOG.filter(
        (b) => !excluded.has(b.id) && this.getLevel(b.id) < b.maxLevel
      );
      // Shuffle Fisher-Yates
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      return pool.slice(0, count);
    }

    getModifiers() {
      const lv = (id) => this.getLevel(id);
      const arrowCount = clamp(
        1 + (lv("double") > 0 ? 1 : 0) + (lv("triple") > 0 ? 2 : 0) + lv("multishot") * 2,
        1,
        15
      );
      const categoriesUsed = new Set(
        this.getOwnedList().map((item) => item.def.catKey)
      ).size;

      const rawCritChance = CONFIG.BASE_CRIT_CHANCE + lv("crit") * 0.2 + lv("sniperstance") * 0.1;
      const overCritBonus = Math.max(0, rawCritChance - 1.0) * 1.8;

      return {
        arrowCount,
        damageMult: Math.pow(1.38, lv("power")) * (1 + lv("rapidfire") * 0.1),
        critChance: clamp(rawCritChance, CONFIG.BASE_CRIT_CHANCE, 1.0),
        critMult: CONFIG.BASE_CRIT_MULT + lv("crit") * 0.45 + lv("multicrit") * 0.12 + overCritBonus,
        overCrit: rawCritChance > 1.0,
        speedMult: 1 + lv("longrange") * 0.18,
        longRangeLevel: lv("longrange"),
        drawRateMult: 1 + lv("quickdraw") * 0.35,
        fireRateMult: Math.min(5.0, 1 + lv("rapidfire") * 0.4),
        homingTurnRate: lv("homing") > 0 ? Math.min(6.5, 1.75 + lv("homing") * 0.85) : 0,
        homingLevel: lv("homing"),
        pierceCount: lv("piercing") * 2,
        explosiveLevel: lv("explosive"),
        fireLevel: lv("fire"),
        iceLevel: lv("ice"),
        poisonLevel: lv("poison"),
        aegisLevel: lv("aegis"),
        lifestealLevel: lv("lifesteal"),
        ironWillLevel: lv("ironwill"),
        comboFuryLevel: lv("combofury"),
        chainLightningLevel: lv("chainlightning"),
        ricochetLevel: lv("ricochet"),
        berserkerLevel: lv("berserker"),
        guardianLevel: lv("guardian"),
        headhunterLevel: lv("headhunter"),
        phantomLevel: lv("phantomarrows"),
        windWalkerLevel: lv("windwalker"),
        starfallLevel: lv("meteorstorm"),
        sunderLevel: lv("armorbreak"),
        reaperLevel: lv("execute"),
        thornsLevel: lv("thorns"),
        shockwaveLevel: lv("shockwave"),
        venomNovaLevel: lv("venomnova"),
        overclockLevel: lv("overclock"),
        titanHeartLevel: lv("titanheart"),
        sniperStanceLevel: lv("sniperstance"),
        holyWardLevel: lv("holyward"),
        goldRushLevel: lv("goldrush"),
        frostNovaLevel: lv("frostnova"),
        multiCritLevel: lv("multicrit"),
        synergyCategories: categoriesUsed,
      };
    }
  }

  /* =========================================================================
   * 5. COLLISION SYSTEM (SWEPT SEGMENT VS CIRCLE / RECT)
   * ========================================================================= */
  class CollisionSystem {
    static segmentIntersectsCircle(x1, y1, x2, y2, cx, cy, r) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const fx = x1 - cx;
      const fy = y1 - cy;
      const a = dx * dx + dy * dy;
      if (a < 1e-8) {
        return fx * fx + fy * fy <= r * r ? 0 : null;
      }
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - r * r;
      let disc = b * b - 4 * a * c;
      if (disc < 0) return null;
      disc = Math.sqrt(disc);
      const t1 = (-b - disc) / (2 * a);
      const t2 = (-b + disc) / (2 * a);
      if (t1 >= 0 && t1 <= 1) return t1;
      if (t2 >= 0 && t2 <= 1) return t2;
      if (t1 < 0 && t2 > 1) return 0;
      return null;
    }

    static segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      let t0 = 0;
      let t1 = 1;

      const checks = [
        [-dx, x1 - rx],
        [dx, rx + rw - x1],
        [-dy, y1 - ry],
        [dy, ry + rh - y1],
      ];

      for (let i = 0; i < 4; i++) {
        const p = checks[i][0];
        const q = checks[i][1];
        if (Math.abs(p) < 1e-8) {
          if (q < 0) return null;
        } else {
          const r = q / p;
          if (p < 0) {
            if (r > t1) return null;
            if (r > t0) t0 = r;
          } else {
            if (r < t0) return null;
            if (r < t1) t1 = r;
          }
        }
      }
      return t0 <= t1 ? t0 : null;
    }
  }

  /* =========================================================================
   * 6. SCORING SYSTEM
   * ========================================================================= */
  class ScoreSystem {
    constructor() {
      this.totalScore = 0;
      this.runKills = 0;
      this.runArrows = 0;
      this.runHits = 0;
      this.runHeadshots = 0;
      this.resetWave();
    }

    resetRun() {
      this.totalScore = 0;
      this.runKills = 0;
      this.runArrows = 0;
      this.runHits = 0;
      this.runHeadshots = 0;
      this.resetWave();
    }

    resetWave() {
      this.waveBaseScore = 0;
      this.waveComboBonus = 0;
      this.waveBuffBonus = 0;
      this.waveArrowsUsed = 0;
      this.waveHits = 0;
      this.waveHeadshots = 0;
      this.waveKills = 0;
      this.waveHitDistances = [];
      this.consecutiveHeadshots = 0;
      this.volleyKills = {};
    }

    registerShot(arrowsCount = 1) {
      // Count volley as 1 arrow shot for efficiency fairness even with Double/Triple
      this.waveArrowsUsed += 1;
      this.runArrows += arrowsCount;
    }

    registerHit({ isHeadshot, distance, pierceIndex, volleyId, hasBuffs }) {
      this.waveHits += 1;
      this.runHits += 1;
      this.waveHitDistances.push(distance);

      const popups = [];
      const hitPts = 25;
      this.waveBaseScore += hitPts;

      if (isHeadshot) {
        this.waveHeadshots += 1;
        this.runHeadshots += 1;
        this.consecutiveHeadshots += 1;
        const hsBonus = 150;
        this.waveBaseScore += hsBonus;
        popups.push({ text: `HEADSHOT +${hsBonus}`, color: "#fbbf24" });

        if (this.consecutiveHeadshots >= 2) {
          const streakBonus = 100 * (this.consecutiveHeadshots - 1);
          this.waveComboBonus += streakBonus;
          popups.push({
            text: `HS STREAK x${this.consecutiveHeadshots} +${streakBonus}`,
            color: "#f472b6",
          });
        }
      } else {
        this.consecutiveHeadshots = 0;
      }

      if (distance >= 660) {
        this.waveComboBonus += 100;
        popups.push({ text: "LONG DISTANCE +100", color: "#38bdf8" });
      }

      if (pierceIndex > 0) {
        const piercePts = 100 * pierceIndex;
        this.waveComboBonus += piercePts;
        popups.push({ text: `PIERCE x${pierceIndex + 1} +${piercePts}`, color: "#22d3ee" });
      }

      if (hasBuffs) {
        this.waveBuffBonus += 25;
      }

      if (volleyId !== undefined) {
        this.volleyKills[volleyId] = this.volleyKills[volleyId] || 0;
      }

      return popups;
    }

    registerKill({ enemy, volleyId, synergyCategories, statusCount }) {
      this.waveKills += 1;
      this.runKills += 1;

      const killPts = enemy.scoreValue;
      this.waveBaseScore += killPts;

      const popups = [{ text: `${enemy.label} +${killPts}`, color: "#34d399" }];

      if (volleyId !== undefined && volleyId !== null) {
        this.volleyKills[volleyId] = (this.volleyKills[volleyId] || 0) + 1;
        if (this.volleyKills[volleyId] >= 2) {
          const multiPts = 250;
          this.waveComboBonus += multiPts;
          popups.push({ text: `MULTI KILL +${multiPts}`, color: "#f97316" });
        }
      }

      if (statusCount > 0 || synergyCategories >= 2) {
        const buffPts = 40 * Math.max(1, statusCount) + synergyCategories * 30;
        this.waveBuffBonus += buffPts;
      }

      return popups;
    }

    finalizeWave(waveTimeSec) {
      const arrows = Math.max(1, this.waveArrowsUsed);
      let effMult = 1.0;
      if (arrows === 1) effMult = 1.6;
      else if (arrows <= 3) effMult = 1.32;
      else if (arrows <= 5) effMult = 1.15;
      else if (arrows <= 7) effMult = 1.06;
      effMult = clamp(effMult, 1.0, 1.6);

      let speedMult = 1.0;
      if (waveTimeSec <= 7) speedMult = 1.5;
      else if (waveTimeSec <= 12) speedMult = 1.32;
      else if (waveTimeSec <= 18) speedMult = 1.18;
      else if (waveTimeSec <= 28) speedMult = 1.08;
      speedMult = clamp(speedMult, 1.0, 1.5);

      const avgDist =
        this.waveHitDistances.length > 0
          ? this.waveHitDistances.reduce((a, b) => a + b, 0) / this.waveHitDistances.length
          : 0;
      let distMult = 1.0;
      if (avgDist >= 780) distMult = 1.35;
      else if (avgDist >= 600) distMult = 1.22;
      else if (avgDist >= 420) distMult = 1.1;
      distMult = clamp(distMult, 1.0, 1.35);

      const highlights = [];
      let flatExtra = 0;
      if (arrows === 1) {
        flatExtra += 500;
        highlights.push("ONE ARROW CLEAR +500");
      }
      if (waveTimeSec <= 10) {
        flatExtra += 200;
        highlights.push("SPEED BONUS +200");
      }
      if (this.waveHeadshots >= 2) {
        highlights.push(`SHARPSHOOTER (${this.waveHeadshots} HS)`);
      }

      const comboAndBuff = this.waveComboBonus + this.waveBuffBonus + flatExtra;
      const waveTotal = Math.round(
        this.waveBaseScore * effMult * speedMult * distMult + comboAndBuff
      );
      this.totalScore += waveTotal;

      return {
        baseScore: this.waveBaseScore,
        effMult,
        speedMult,
        distMult,
        comboAndBuff,
        waveTotal,
        arrowsUsed: arrows,
        waveTimeSec,
        highlights,
      };
    }
  }

  /* =========================================================================
   * 7. ENTITIES & ENEMY ARCHETYPES
   * ========================================================================= */
  const ENEMY_TYPES = {
    normal: {
      key: "normal",
      label: "Scout",
      hp: 58,
      speed: 45,
      scale: 1.0,
      color: "#f43f5e",
      accent: "#fda4af",
      armor: 0,
      attackCd: 3.4,
      damage: 11,
      scoreValue: 100,
      canDodge: false,
    },
    fast: {
      key: "fast",
      label: "Runner",
      hp: 42,
      speed: 115,
      scale: 0.92,
      color: "#06b6d4",
      accent: "#a5f3fc",
      armor: 0,
      attackCd: 2.5,
      damage: 9,
      scoreValue: 135,
      canDodge: true,
    },
    armored: {
      key: "armored",
      label: "Sentinel",
      hp: 86,
      speed: 36,
      scale: 1.08,
      color: "#94a3b8",
      accent: "#e2e8f0",
      armor: 0.45,
      attackCd: 3.2,
      damage: 13,
      scoreValue: 165,
      canDodge: false,
    },
    tank: {
      key: "tank",
      label: "Brute",
      hp: 155,
      speed: 26,
      scale: 1.32,
      color: "#ea580c",
      accent: "#fdba74",
      armor: 0.18,
      attackCd: 4.1,
      damage: 18,
      scoreValue: 220,
      canDodge: false,
    },
    elite: {
      key: "elite",
      label: "Warlord",
      hp: 135,
      speed: 78,
      scale: 1.15,
      color: "#a855f7",
      accent: "#fde047",
      armor: 0.22,
      attackCd: 2.7,
      damage: 15,
      scoreValue: 340,
      canDodge: true,
    },
    miniboss: {
      key: "miniboss",
      label: "Phantom Mini Boss",
      hp: 950,
      speed: 62,
      scale: 1.55,
      color: "#ec4899",
      accent: "#fbcfe8",
      armor: 0.3,
      attackCd: 2.1,
      damage: 22,
      scoreValue: 850,
      canDodge: true,
      isMelee: false,
      bossRole: "miniboss",
    },
    melee_miniboss: {
      key: "melee_miniboss",
      label: "Juggernaut Mini Boss",
      hp: 1180,
      speed: 96,
      scale: 1.65,
      color: "#f97316",
      accent: "#fed7aa",
      armor: 0.35,
      attackCd: 1.85,
      damage: 25,
      scoreValue: 920,
      canDodge: false,
      isMelee: true,
      bossRole: "miniboss",
    },
    boss: {
      key: "boss",
      label: "Celestial Grand Boss",
      hp: 2400,
      speed: 48,
      scale: 1.95,
      color: "#ef4444",
      accent: "#fde047",
      armor: 0.36,
      attackCd: 1.9,
      damage: 28,
      scoreValue: 1800,
      canDodge: true,
      isMelee: false,
      bossRole: "boss",
    },
    melee_boss: {
      key: "melee_boss",
      label: "Titan Slayer Boss",
      hp: 2900,
      speed: 78,
      scale: 2.08,
      color: "#dc2626",
      accent: "#fde047",
      armor: 0.4,
      attackCd: 1.75,
      damage: 32,
      scoreValue: 2100,
      canDodge: true,
      isMelee: true,
      bossRole: "boss",
    },
    slayer: {
      key: "slayer",
      label: "Blade Stalker",
      hp: 95,
      speed: 128,
      scale: 1.04,
      color: "#f97316",
      accent: "#fed7aa",
      armor: 0.1,
      attackCd: 1.8,
      damage: 14,
      scoreValue: 155,
      canDodge: true,
      isMelee: true,
      bossRole: null,
    },
  };

  const ENEMY_BUFF_DEFS = {
    berserk: { id: "berserk", icon: "🔥", name: "Cuồng Bạo", color: "#fb7185" },
    frost_aura: { id: "frost_aura", icon: "❄️", name: "Băng Giá", color: "#38bdf8" },
    shadow_cloak: { id: "shadow_cloak", icon: "🌑", name: "Ảo Ảnh", color: "#a78bfa" },
    overcharge: { id: "overcharge", icon: "⚡", name: "Quá Tải", color: "#facc15" },
    regen: { id: "regen", icon: "💚", name: "Tái Sinh", color: "#34d399" },
    haste: { id: "haste", icon: "💨", name: "Thần Tốc", color: "#38bdf8" },
    fortified: { id: "fortified", icon: "🛡️", name: "Thiết Giáp", color: "#cbd5e1" },
    vampiric: { id: "vampiric", icon: "🩸", name: "Hút Máu", color: "#f43f5e" },
    swift_strike: { id: "swift_strike", icon: "⚔️", name: "Liên Kích", color: "#fb923c" },
    barrier_pulse: { id: "barrier_pulse", icon: "🔮", name: "Kết Giới", color: "#fde047" },
    heavy_impact: { id: "heavy_impact", icon: "🔨", name: "Chấn Động", color: "#f59e0b" },
    iron_body: { id: "iron_body", icon: "🪨", name: "Mình Đồng", color: "#94a3b8" },
    flame_weapon: { id: "flame_weapon", icon: "☄️", name: "Vũ Khí Lửa", color: "#f97316" },
    wind_step: { id: "wind_step", icon: "🌪️", name: "Lướt Gió", color: "#2dd4bf" },
    giant_growth: { id: "giant_growth", icon: "🗿", name: "Khổng Lồ", color: "#f87171" },
    arcane_ward: { id: "arcane_ward", icon: "✨", name: "Kháng Phép", color: "#e879f9" },
    blood_frenzy: { id: "blood_frenzy", icon: "💀", name: "Khát Máu", color: "#ef4444" },
    gravity_shot: { id: "gravity_shot", icon: "🌌", name: "Trọng Lực", color: "#818cf8" },
  };

  const BOSS_SKILL_META = {
    blink: { icon: "⚡", label: "Shadow Blink", color: "#f472b6" },
    leap_slam: { icon: "💥", label: "Nhảy Bổ Địa Chấn", color: "#fb923c" },
    whirlwind_slash: { icon: "🌪️", label: "Xoáy Kiếm 3 Tia", color: "#fb7185" },
    meteor: { icon: "☄️", label: "Mưa Thiên Thạch", color: "#f97316" },
    shockwave_barrage: { icon: "🔥", label: "Bão Đạn Hủy Diệt", color: "#ef4444" },
    crescent_storm: { icon: "⚔️", label: "Bão Kiếm Khí", color: "#facc15" },
    gravity_vortex: { icon: "🌀", label: "Xoáy Trọng Lực", color: "#c084fc" },
    void_barrier: { icon: "🛡️", label: "Giáp Hư Không", color: "#fde047" },
    doom_summon: { icon: "💀", label: "Triệu Hồi & Phân Tách", color: "#fb7185" },
  };

  class Player {
    constructor(x, y) {
      this.x = x;
      this.y = y; // Feet position on platform top
      this.hp = CONFIG.PLAYER_MAX_HP;
      this.maxHp = CONFIG.PLAYER_MAX_HP;
      this.shield = 0;
      this.shieldMax = 0;
      this.shieldTimer = 0;
      this.attackUpgradeLevel = 0;
      this.attackSurgeTimer = 0;
      this.comboFuryStacks = 0;

      this.aimAngle = -0.35;
      this.drawRatio = 0;
      this.isDrawing = false;
      this.recoilTimer = 0;
      this.hurtTimer = 0;
      this.victoryTimer = 0;
      this.cooldownTimer = 0;
      this.animTime = 0;
      this.velocityX = 0;
      this.velocityY = 0;
      this.grounded = true;
      this.jumpCount = 0;
      this.facing = 1;
      this.vortexTimer = 0;
      this.vortexDir = 1;
      this.chillTimer = 0;
      this.burnTimer = 0;
      this.burnTickAcc = 0;
      this.holyWardCd = 0;
      this.titanRegenAcc = 0;
    }

    getBowPos() {
      const shoulderY = this.y - 46;
      const shoulderX = this.x;
      return {
        x: shoulderX + Math.cos(this.aimAngle) * 16,
        y: shoulderY + Math.sin(this.aimAngle) * 16,
      };
    }

    getHitboxes() {
      return {
        head: { cx: this.x, cy: this.y - 60, r: 12 },
        body: { x: this.x - 14, y: this.y - 50, w: 28, h: 50 },
      };
    }

    grantShield(amount, duration = CONFIG.SHIELD_DURATION, holyWardLevel = 0) {
      const scaled = holyWardLevel > 0 ? Math.round(amount * (1 + holyWardLevel * 0.12)) : amount;
      this.shield += scaled;
      this.shieldMax = Math.max(this.shieldMax, this.shield);
      this.shieldTimer = Math.max(this.shieldTimer, duration);
      return scaled;
    }

    healPercent(pct) {
      const healAmount = Math.max(1, Math.round(this.maxHp * pct));
      const before = this.hp;
      this.hp = Math.min(this.maxHp, this.hp + healAmount);
      return this.hp - before;
    }

    syncMaxHp(ironWillLevel, titanHeartLevel = 0) {
      const basePool = CONFIG.PLAYER_MAX_HP + titanHeartLevel * 50;
      const targetMax = Math.round(basePool * (1 + ironWillLevel * 0.2));
      if (targetMax > this.maxHp) {
        const diff = targetMax - this.maxHp;
        this.maxHp = targetMax;
        this.hp = Math.min(this.maxHp, this.hp + diff);
      }
    }

    update(dt) {
      this.animTime += dt;
      if (this.recoilTimer > 0) this.recoilTimer = Math.max(0, this.recoilTimer - dt);
      if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
      if (this.victoryTimer > 0) this.victoryTimer = Math.max(0, this.victoryTimer - dt);
      if (this.cooldownTimer > 0) this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
      if (this.attackSurgeTimer > 0) this.attackSurgeTimer = Math.max(0, this.attackSurgeTimer - dt);
      if (this.vortexTimer > 0) this.vortexTimer = Math.max(0, this.vortexTimer - dt);
      if (this.chillTimer > 0) this.chillTimer = Math.max(0, this.chillTimer - dt);
      if (this.holyWardCd > 0) this.holyWardCd = Math.max(0, this.holyWardCd - dt);

      if (this.shield > 0 && this.shieldTimer > 0) {
        this.shieldTimer = Math.max(0, this.shieldTimer - dt);
        if (this.shieldTimer === 0) {
          this.shield = 0;
          this.shieldMax = 0;
        }
      }
    }

    takeDamage(amount, ironWillLevel = 0, thornsLevel = 0) {
      const dr = Math.min(0.8, ironWillLevel * 0.12 + Math.min(0.45, thornsLevel * 0.08));
      let remaining = Math.max(1, Math.round(amount * (1 - dr)));
      let shieldAbsorbed = 0;
      let shieldBroke = false;

      if (this.shield > 0) {
        shieldAbsorbed = Math.min(this.shield, remaining);
        this.shield -= shieldAbsorbed;
        remaining -= shieldAbsorbed;
        if (this.shield <= 0) {
          this.shield = 0;
          this.shieldMax = 0;
          this.shieldTimer = 0;
          shieldBroke = true;
        }
      }

      if (remaining > 0) {
        this.hp = Math.max(0, this.hp - remaining);
        this.hurtTimer = 0.35;
      }

      return {
        died: this.hp <= 0,
        shieldAbsorbed,
        shieldBroke,
        hpDamage: remaining,
      };
    }
  }

  class SupplyOrb {
    constructor(kind, centerX = 640) {
      this.kind = kind; // "shield" | "heal" | "attack"
      this.centerX = centerX;
      this.x = centerX + randRange(-220, 220);
      this.baseY = randRange(130, 275);
      this.y = this.baseY;
      this.vx = randRange(-26, 26);
      this.radius = 20;
      this.life = 14;
      this.phase = randRange(0, Math.PI * 2);
      this.remove = false;
    }

    getMeta() {
      if (this.kind === "shield") {
        return { icon: "🛡️", color: "#38bdf8", label: "SHIELD" };
      }
      if (this.kind === "heal") {
        return { icon: "💚", color: "#34d399", label: "+15% HP" };
      }
      return { icon: "⚔️", color: "#fb923c", label: "ATK SURGE" };
    }

    update(dt) {
      this.phase += dt * 3;
      this.life -= dt;
      this.x += this.vx * dt;
      if (this.x < this.centerX - 240 || this.x > this.centerX + 240) this.vx *= -1;
      this.y = this.baseY + Math.sin(this.phase) * 14;
      if (this.life <= 0) this.remove = true;
    }
  }

  function getBossHpMultiplier(typeDefOrKey, waveNumber) {
    const key = typeof typeDefOrKey === "string" ? typeDefOrKey : typeDefOrKey.key;
    const role = typeof typeDefOrKey === "string" ? null : typeDefOrKey.bossRole;
    if (role !== "miniboss" && role !== "boss" && key !== "miniboss" && key !== "boss" && key !== "melee_miniboss" && key !== "melee_boss") {
      return 1;
    }
    const tier = Math.max(1, Math.floor(waveNumber / 5));
    // Wave 5: x4, Wave 10: x12, Wave 15: x36, Wave 20: x108, Wave 25: x324...
    return Math.min(1000000, Math.round(4 * Math.pow(3, tier - 1)));
  }

  function rollEnemyBuffs(bossRole, isApexBoss, waveNumber) {
    const pool = Object.keys(ENEMY_BUFF_DEFS);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let count = 0;
    if (isApexBoss) count = 3;
    else if (bossRole === "boss") count = 2;
    else if (bossRole === "miniboss") count = waveNumber >= 15 ? 2 : 1;
    else if (waveNumber >= 4 && Math.random() < Math.min(0.45, 0.14 + (waveNumber - 4) * 0.03)) count = 1;
    return pool.slice(0, count);
  }

  class Enemy {
    constructor(id, typeDef, platform, waveScale, waveNumber) {
      this.id = id;
      this.type = typeDef.key;
      this.bossRole = typeDef.bossRole || null;
      this.isMelee = Boolean(typeDef.isMelee);
      this.isApexBoss = this.bossRole === "boss" && waveNumber > 0 && waveNumber % 20 === 0;
      this.label = this.isApexBoss
        ? this.isMelee
          ? "Apex Titan Boss"
          : "Apex Grand Boss"
        : typeDef.label;
      this.platform = platform;
      this.enemyBuffs = rollEnemyBuffs(this.bossRole, this.isApexBoss, waveNumber);
      this.buffSet = new Set(this.enemyBuffs);
      this.scale =
        (this.isApexBoss ? (this.isMelee ? 2.3 : 2.2) : typeDef.scale) *
        (this.buffSet.has("giant_growth") ? 1.18 : 1);
      this.color = typeDef.color;
      this.accent = typeDef.accent;

      const baseArmor = this.isApexBoss ? 0.38 : typeDef.armor;
      this.armor = Math.min(0.65, baseArmor + (this.buffSet.has("fortified") ? 0.18 : 0));
      this.bossHpMult = getBossHpMultiplier(typeDef, waveNumber);
      this.scoreValue = Math.round(
        typeDef.scoreValue *
        (1 + (waveNumber - 1) * 0.08) *
        (this.isApexBoss ? 3 : 1) *
        (1 + this.enemyBuffs.length * 0.15)
      );

      this.maxHp = Math.round(
        typeDef.hp * waveScale * this.bossHpMult * (this.buffSet.has("giant_growth") ? 1.28 : 1)
      );
      this.hp = this.maxHp;
      const hasteMult = (this.buffSet.has("haste") ? 1.38 : 1) * (this.buffSet.has("wind_step") ? 1.35 : 1);
      const berserkMult =
        (this.buffSet.has("berserk") ? 1.32 : 1) *
        (this.buffSet.has("giant_growth") ? 1.12 : 1) *
        (this.buffSet.has("heavy_impact") ? 1.2 : 1);
      this.baseSpeed =
        typeDef.speed *
        (1 + Math.min(0.45, (waveNumber - 1) * 0.03)) *
        (this.isApexBoss ? 1.15 : 1) *
        hasteMult;
      this.damage = Math.round(
        typeDef.damage *
        (1 + Math.min(0.6, (waveNumber - 1) * 0.05)) *
        (this.isApexBoss ? 1.25 : 1) *
        berserkMult
      );

      this.x = platform.x + platform.w * 0.5;
      this.y = platform.y; // Feet locked to platform surface
      this.patrolDir = Math.random() < 0.5 ? -1 : 1;
      this.patrolWait = randRange(0.2, 1.0);

      this.attackCooldown = randRange(1.2, typeDef.attackCd);
      this.maxAttackCd = Math.max(
        0.9,
        (typeDef.attackCd - Math.min(0.7, waveNumber * 0.04)) /
        ((this.buffSet.has("berserk") ? 1.22 : 1) * (this.buffSet.has("swift_strike") ? 1.32 : 1))
      );
      this.aimCharge = 0; // 0..1 telegraph before shooting / striking
      this.isCharging = false;

      this.canDodge =
        typeDef.canDodge &&
        (typeDef.key === "elite" || this.bossRole !== null || waveNumber >= 3);
      this.dodgeCd = 0;
      this.dodgeFlash = 0;

      // Elite & Boss special skill: arcane barrier + unique boss skill pools
      this.eliteShield = this.isApexBoss
        ? 5
        : this.bossRole === "boss"
          ? 3
          : this.bossRole === "miniboss"
            ? 2
            : typeDef.key === "elite"
              ? 1
              : 0;
      this.attackCount = 0;
      this.enraged = false;
      if (this.isApexBoss) {
        this.bossSkillPool = this.isMelee
          ? ["leap_slam", "crescent_storm", "gravity_vortex", "void_barrier", "doom_summon"]
          : ["meteor", "shockwave_barrage", "gravity_vortex", "void_barrier", "doom_summon"];
      } else if (this.bossRole === "boss") {
        this.bossSkillPool = this.isMelee
          ? ["leap_slam", "crescent_storm"]
          : ["meteor", "shockwave_barrage"];
      } else if (this.bossRole === "miniboss") {
        this.bossSkillPool = this.isMelee ? ["leap_slam", "whirlwind_slash"] : ["blink"];
      } else {
        this.bossSkillPool = [];
      }

      this.skillCursor = 0;
      this.healSkillUses = 0;
      this.specialCooldown = this.isApexBoss ? 2.0 : this.bossRole ? 2.4 : 999;
      this.shieldRegenCooldown = this.bossRole === "boss" ? 9.0 : 999;
      this.skillTelegraph = 0;
      this.pendingSkill = null;
      this.meteorTargetX = 0;
      this.meleeSwingTimer = 0;
      this.regenTimer = 0;
      this.barrierPulseTimer = 8.0;
      this.overcharged = false;

      // Status effects
      this.burn = null; // { dps, timer, tickAcc }
      this.chill = null; // { slow, fragileBonus, timer }
      this.frozenTimer = 0;
      this.freezeImmunityTimer = 0;
      this.poison = null; // { dps, stacks, timer, tickAcc }

      this.hurtTimer = 0;
      this.dead = false;
      this.deathTimer = 0;
      this.animTime = randRange(0, 10);
      this.headshotDeath = false;
      this.facing = -1;
    }

    isBossEntity() {
      return this.bossRole === "miniboss" || this.bossRole === "boss";
    }

    getHitboxes() {
      const s = this.scale;
      return {
        head: { cx: this.x, cy: this.y - 60 * s, r: 12.5 * s },
        body: { x: this.x - 14 * s, y: this.y - 50 * s, w: 28 * s, h: 50 * s },
      };
    }

    getSlowMultiplier() {
      if (this.frozenTimer > 0) return 0;
      if (this.chill && this.chill.timer > 0) return 1 - this.chill.slow;
      return 1;
    }

    update(dt, player, arrows, callbacks, terrain = null) {
      this.animTime += dt;
      if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
      if (this.dodgeCd > 0) this.dodgeCd = Math.max(0, this.dodgeCd - dt);
      if (this.dodgeFlash > 0) this.dodgeFlash = Math.max(0, this.dodgeFlash - dt);
      if (this.freezeImmunityTimer > 0) this.freezeImmunityTimer = Math.max(0, this.freezeImmunityTimer - dt);
      if (this.meleeSwingTimer > 0) this.meleeSwingTimer = Math.max(0, this.meleeSwingTimer - dt);

      if (this.dead) {
        this.deathTimer += dt;
        return;
      }

      if (player) {
        this.facing = player.x < this.x ? -1 : 1;
      }

      // Regen enemy buff (heals % Max HP periodically, capped reasonably on bosses)
      if (this.buffSet.has("regen") && this.hp < this.maxHp) {
        this.regenTimer += dt;
        if (this.regenTimer >= 1.0) {
          this.regenTimer -= 1.0;
          const regenAmt = this.isBossEntity()
            ? Math.min(Math.round(this.maxHp * 0.008), 320)
            : Math.max(2, Math.round(this.maxHp * 0.03));
          this.hp = Math.min(this.maxHp, this.hp + regenAmt);
        }
      }

      // Status effects DoTs
      this.updateStatuses(dt, callbacks);
      if (this.dead) return;

      const moveMult = this.getSlowMultiplier();

      // Frozen skips movement & attack charge
      if (this.frozenTimer > 0) {
        this.frozenTimer = Math.max(0, this.frozenTimer - dt);
        this.isCharging = false;
        this.aimCharge = 0;
        this.pendingSkill = null;
        this.skillTelegraph = 0;
        return;
      }

      // Phase 2 Enrage at <= 50% HP for Mini Boss & Grand Boss
      if (this.isBossEntity() && !this.enraged && this.hp <= this.maxHp * 0.5) {
        this.enraged = true;
        this.baseSpeed *= 1.28;
        this.maxAttackCd = Math.max(1.05, this.maxAttackCd * 0.78);
        if (callbacks.onBossEnrage) callbacks.onBossEnrage(this);
      }

      // Overcharge enemy buff triggers once below 45% HP
      if (this.buffSet.has("overcharge") && !this.overcharged && this.hp <= this.maxHp * 0.45) {
        this.overcharged = true;
        this.baseSpeed *= 1.25;
        this.damage = Math.round(this.damage * 1.18);
        this.maxAttackCd = Math.max(0.88, this.maxAttackCd * 0.78);
        if (this.isBossEntity()) this.eliteShield += 1;
        if (callbacks.onOvercharge) callbacks.onOvercharge(this);
      }

      // Grand Boss periodic Shield Regeneration & Barrier Pulse enemy buff
      if (this.bossRole === "boss" && this.eliteShield === 0) {
        this.shieldRegenCooldown -= dt * moveMult;
        if (this.shieldRegenCooldown <= 0) {
          this.shieldRegenCooldown = 9.5;
          this.eliteShield = 2;
          if (callbacks.onBossShieldRegen) callbacks.onBossShieldRegen(this);
        }
      }
      if (this.buffSet.has("barrier_pulse")) {
        this.barrierPulseTimer -= dt * moveMult;
        if (this.barrierPulseTimer <= 0) {
          this.barrierPulseTimer = 8.0;
          const cap = this.isBossEntity() ? 5 : 2;
          if (this.eliteShield < cap) {
            this.eliteShield += 1;
            if (callbacks.onBossShieldRegen) callbacks.onBossShieldRegen(this);
          }
        }
      }

      // Mini Boss, Grand Boss & Apex Grand Boss signature skills
      if (this.bossSkillPool.length > 0 && player) {
        if (!this.pendingSkill) {
          this.specialCooldown -= dt * moveMult;
          if (this.specialCooldown <= 0) {
            const picked = this.bossSkillPool[this.skillCursor % this.bossSkillPool.length];
            this.skillCursor += 1;
            this.pendingSkill = picked;
            this.skillTelegraph = 0;
            this.meteorTargetX = player.x;
          }
        } else {
          const chargeDuration = this.isApexBoss ? 0.55 : this.pendingSkill === "meteor" ? 0.75 : 0.5;
          this.skillTelegraph += (dt * moveMult) / chargeDuration;
          if (this.skillTelegraph >= 1) {
            const skill = this.pendingSkill;
            this.pendingSkill = null;
            this.skillTelegraph = 0;
            if (this.isApexBoss) {
              this.specialCooldown = this.enraged ? 3.2 : 4.2;
            } else {
              this.specialCooldown =
                skill === "meteor" ? (this.enraged ? 4.5 : 5.8) : this.enraged ? 3.8 : 5.0;
            }
            if (skill === "blink" || skill === "doom_summon") {
              const step = (Math.random() < 0.5 ? -1 : 1) * randRange(120, 175);
              if (terrain) {
                this.x = Math.max(player.x + 140, this.x + step);
                this.y = terrain.surfaceAt(this.x);
              } else {
                const margin = 22 * this.scale;
                this.x = clamp(this.x + step, this.platform.x + margin, this.platform.x + this.platform.w - margin);
              }
              this.dodgeFlash = 0.4;
            }
            if (callbacks.onBossSkill) callbacks.onBossSkill(this, skill, player);
          }
        }
      }

      // Dodge reaction to incoming close arrow from either direction (or shadow_cloak phase evade)
      if ((this.canDodge || this.buffSet.has("shadow_cloak")) && this.dodgeCd <= 0) {
        for (let i = 0; i < arrows.length; i++) {
          const a = arrows[i];
          if (a.stuck || a.hitIds.has(this.id)) continue;
          const approaching = (this.x - a.x) * a.vx > 0;
          if (approaching && Math.abs(this.x - a.x) < 185 && Math.abs(a.y - (this.y - 36 * this.scale)) < 80) {
            const hasShadow = this.buffSet.has("shadow_cloak");
            const step = (hasShadow ? 70 : 52) * (Math.random() < 0.5 ? -1 : 1);
            if (terrain) {
              this.x += step;
              this.y = terrain.surfaceAt(this.x);
            } else {
              const margin = 22 * this.scale;
              const minX = this.platform.x + margin;
              const maxX = this.platform.x + this.platform.w - margin;
              let targetX = clamp(this.x + step, minX, maxX);
              if (Math.abs(targetX - this.x) < 18) {
                targetX = clamp(this.x - step, minX, maxX);
              }
              this.x = targetX;
            }
            this.dodgeCd = this.buffSet.has("haste")
              ? 2.8
              : hasShadow
                ? 3.4
                : this.type === "elite"
                  ? 4.2
                  : 5.5;
            this.dodgeFlash = 0.28;
            callbacks.onDodge(this);
            break;
          }
        }
      }

      // Movement: melee enemies aggressively close distance; ranged enemies hold tactical spacing
      if (terrain && player) {
        const dx = player.x - this.x;
        const dist = Math.abs(dx);
        const dirToPlayer = dx >= 0 ? 1 : -1;
        if (this.isMelee) {
          const stopRange = 54 * this.scale;
          if (dist > stopRange) {
            const windDash = this.buffSet.has("wind_step") && Math.random() < 0.03 ? 2.4 : 1;
            this.x += dirToPlayer * this.baseSpeed * moveMult * windDash * dt;
            this.patrolWait = 0;
          } else {
            this.patrolWait = 0.15;
          }
        } else if (dist > 480) {
          this.x += dirToPlayer * this.baseSpeed * moveMult * dt;
          this.patrolWait = 0;
        } else if (dist < 190) {
          this.x -= dirToPlayer * this.baseSpeed * 0.65 * moveMult * dt;
          this.patrolWait = 0;
        } else {
          this.patrolWait = 0.2;
        }
        this.y = terrain.surfaceAt(this.x);
      } else {
        const margin = 20 * this.scale;
        const minX = this.platform.x + margin;
        const maxX = this.platform.x + this.platform.w - margin;
        if (maxX > minX + 6) {
          if (this.patrolWait > 0) {
            this.patrolWait -= dt * moveMult;
          } else {
            this.x += this.patrolDir * this.baseSpeed * moveMult * dt;
            if (this.x <= minX) {
              this.x = minX;
              this.patrolDir = 1;
              this.patrolWait = randRange(0.25, 0.9);
            } else if (this.x >= maxX) {
              this.x = maxX;
              this.patrolDir = -1;
              this.patrolWait = randRange(0.25, 0.9);
            }
          }
        }
      }

      // Attack cycle with clear telegraph (accelerated by Blood Frenzy buff)
      const frenzyMult =
        this.buffSet.has("blood_frenzy") &&
          (this.hp <= this.maxHp * 0.5 || (player && player.hp <= player.maxHp * 0.5))
          ? 1.3
          : 1;
      if (!this.isCharging) {
        this.attackCooldown -= dt * moveMult * frenzyMult;
        if (this.attackCooldown <= 0) {
          this.isCharging = true;
          this.aimCharge = 0;
        }
      } else {
        const chargeSpeed = this.isMelee ? 0.72 : 1.05;
        this.aimCharge += (dt * moveMult * frenzyMult) / chargeSpeed;
        if (this.aimCharge >= 1) {
          this.isCharging = false;
          this.aimCharge = 0;
          this.attackCooldown = this.maxAttackCd * randRange(0.85, 1.15);
          if (this.isMelee && callbacks.onMeleeAttack) {
            callbacks.onMeleeAttack(this, player);
          } else {
            callbacks.onEnemyFire(this, player);
          }
        }
      }
    }

    updateStatuses(dt, callbacks) {
      if (this.burn) {
        this.burn.timer -= dt;
        this.burn.tickAcc += dt;
        if (this.burn.tickAcc >= 0.45) {
          this.burn.tickAcc -= 0.45;
          const dmg = Math.max(1, Math.round(this.burn.dps * 0.45));
          callbacks.onStatusDamage(this, dmg, "#fb923c", "fire");
        }
        if (this.burn && this.burn.timer <= 0) this.burn = null;
      }

      if (this.chill) {
        this.chill.timer -= dt;
        if (this.chill.timer <= 0) this.chill = null;
      }

      if (this.poison && !this.dead) {
        this.poison.timer -= dt;
        this.poison.tickAcc += dt;
        if (this.poison.tickAcc >= 0.5) {
          this.poison.tickAcc -= 0.5;
          const dmg = Math.max(1, Math.round(this.poison.dps * 0.5));
          callbacks.onStatusDamage(this, dmg, "#4ade80", "poison");
        }
        if (this.poison && this.poison.timer <= 0) this.poison = null;
      }
    }
  }

  class Arrow {
    constructor({ x, y, vx, vy, damage, mods, volleyId, endlessMode = false, forceCrit = false, isBonusCritArrow = false }) {
      this.x = x;
      this.y = y;
      this.prevX = x;
      this.prevY = y;
      this.startX = x;
      this.startY = y;
      this.vx = vx;
      this.vy = vy;
      this.angle = Math.atan2(vy, vx);
      this.damage = damage;
      this.mods = mods;
      this.volleyId = volleyId;
      this.endlessMode = endlessMode;
      this.forceCrit = forceCrit;
      this.isBonusCritArrow = isBonusCritArrow;

      this.remainingPierces = mods.pierceCount;
      this.remainingRicochets = mods.ricochetLevel || 0;
      this.pierceIndex = 0;
      this.hitIds = new Set();

      this.trail = [{ x, y }];
      this.stuck = false;
      this.stuckTimer = 0;
      this.remove = false;
      this.age = 0;
    }

    getColor() {
      if (this.mods.fireLevel > 0) return "#fb923c";
      if (this.mods.iceLevel > 0) return "#38bdf8";
      if (this.mods.poisonLevel > 0) return "#4ade80";
      if (this.mods.explosiveLevel > 0) return "#f97316";
      if (this.mods.homingTurnRate > 0) return "#c084fc";
      return "#fde68a";
    }

    update(dt, enemies) {
      if (this.stuck) {
        this.stuckTimer += dt;
        if (this.stuckTimer > 1.2) this.remove = true;
        return;
      }

      this.age += dt;
      this.prevX = this.x;
      this.prevY = this.y;

      // Homing steering with capped angular rate (never guaranteed auto-hit)
      if (this.mods.homingTurnRate > 0 && this.age > 0.08 && enemies.length > 0) {
        let bestTarget = null;
        let bestDist = Infinity;
        const speed = Math.hypot(this.vx, this.vy);
        if (speed > 20) {
          const dirX = this.vx / speed;
          const dirY = this.vy / speed;
          for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];
            if (e.dead || this.hitIds.has(e.id)) continue;
            const tx = e.x;
            const ty = e.y - 36 * e.scale;
            const dx = tx - this.x;
            const dy = ty - this.y;
            const d = Math.hypot(dx, dy);
            if (d < 760 && d > 12) {
              const dot = (dx * dirX + dy * dirY) / d;
              if (dot > -0.1 && d < bestDist) {
                bestDist = d;
                bestTarget = { dx, dy };
              }
            }
          }
          if (bestTarget) {
            const desiredAngle = Math.atan2(bestTarget.dy, bestTarget.dx);
            let diff = desiredAngle - this.angle;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxStep = this.mods.homingTurnRate * dt;
            const step = clamp(diff, -maxStep, maxStep);
            const newAngle = this.angle + step;
            this.vx = Math.cos(newAngle) * speed;
            this.vy = Math.sin(newAngle) * speed;
          }
        }
      }

      // Parabolic gravity acceleration
      this.vy += CONFIG.GRAVITY * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.angle = Math.atan2(this.vy, this.vx);

      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > 14) this.trail.shift();

      if (
        (!this.endlessMode && (this.x < -120 || this.x > CONFIG.WORLD_W + 120)) ||
        (this.endlessMode && (this.age > 5.5 || Math.abs(this.x - this.startX) > 2000)) ||
        this.y > CONFIG.WORLD_H + 120 ||
        this.y < -900
      ) {
        this.remove = true;
      }
    }
  }

  class EnemyProjectile {
    constructor({ x, y, vx, vy, damage, color, radius = 6, kind = "arrow", endlessMode = false, splitTime = 0 }) {
      this.x = x;
      this.y = y;
      this.prevX = x;
      this.prevY = y;
      this.startX = x;
      this.vx = vx;
      this.vy = vy;
      this.damage = damage;
      this.color = color;
      this.radius = radius;
      this.kind = kind;
      this.endlessMode = endlessMode;
      this.splitTime = splitTime;
      this.hasSplit = false;
      this.age = 0;
      this.angle = Math.atan2(vy, vx);
      this.trail = [{ x, y }];
      this.remove = false;
    }

    update(dt) {
      this.age += dt;
      this.prevX = this.x;
      this.prevY = this.y;
      this.vy += CONFIG.GRAVITY * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.angle = Math.atan2(this.vy, this.vx);
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > 10) this.trail.shift();

      if (
        (!this.endlessMode && (this.x < -120 || this.x > CONFIG.WORLD_W + 120)) ||
        (this.endlessMode && (this.age > 5.5 || Math.abs(this.x - this.startX) > 2000)) ||
        this.y > CONFIG.WORLD_H + 120
      ) {
        this.remove = true;
      }
    }
  }

  /* =========================================================================
   * 8. WAVE & ARENA LAYOUT GENERATOR
   * ========================================================================= */
  class WaveManager {
    constructor() {
      this.nextEnemyId = 1;
    }

    generateArena(wave) {
      const platforms = [];
      const obstacles = [];

      // 1. Player Platform on Left Half (safe margins)
      const pw = randInt(145, 185);
      const px = randInt(80, 390 - pw);
      const py = randInt(320, 585);
      const playerPlatform = { x: px, y: py, w: pw, h: 20, kind: "player" };
      platforms.push(playerPlatform);

      // 2. Enemy count: 1-3 per wave (always capped <= MAX_ENEMIES_PER_SPAWN = 30)
      const isBigBossWave = wave % 10 === 0;
      const isMiniBossWave = !isBigBossWave && wave % 5 === 0;
      let enemyCount = 1;
      if (isBigBossWave || isMiniBossWave) enemyCount = 3;
      else if (wave === 1) enemyCount = Math.random() < 0.55 ? 1 : 2;
      else if (wave <= 3) enemyCount = randInt(2, 3);
      else enemyCount = Math.random() < 0.25 ? 2 : 3;
      enemyCount = Math.min(CONFIG.MAX_ENEMIES_PER_SPAWN, enemyCount);

      // 3. Non-overlapping Enemy Platforms on Right Half
      const enemyPlatforms = [];
      let attempts = 0;
      while (enemyPlatforms.length < enemyCount && attempts < 140) {
        attempts++;
        const ew = randInt(125, 175);
        const ex = randInt(635, CONFIG.WORLD_W - 70 - ew);
        const ey = randInt(225, 595);

        const overlaps = enemyPlatforms.some((other) => {
          const horizOverlap = ex < other.x + other.w + 42 && ex + ew + 42 > other.x;
          const vertOverlap = Math.abs(ey - other.y) < 120;
          return horizOverlap && vertOverlap;
        });

        if (!overlaps) {
          const p = { x: ex, y: ey, w: ew, h: 20, kind: "enemy" };
          enemyPlatforms.push(p);
          platforms.push(p);
        }
      }

      // Fallback guaranteed non-overlapping slots if random packing got tight
      while (enemyPlatforms.length < enemyCount) {
        const idx = enemyPlatforms.length;
        const p = {
          x: 680 + idx * 175,
          y: 260 + idx * 145,
          w: 145,
          h: 20,
          kind: "enemy",
        };
        enemyPlatforms.push(p);
        platforms.push(p);
      }

      // 4. Mid-arena obstacles from Wave 3+ (always leaving high parabolic arc open!)
      if (wave >= 3) {
        const obsCount = wave >= 7 && Math.random() < 0.5 ? 2 : 1;
        for (let i = 0; i < obsCount; i++) {
          const ow = randInt(26, 36);
          const oh = randInt(75, 120);
          const ox = randInt(445 + i * 65, 515 + i * 60);
          const oy = randInt(320, 560 - oh);
          obstacles.push({ x: ox, y: oy, w: ow, h: oh });
        }
      }

      // 5. Spawn enemies on their platforms with progressive HP scaling (+ Ranged/Melee Mini Boss & Grand Boss)
      const waveScale = (1 + (wave - 1) * 0.15) * Math.pow(1.065, Math.max(0, wave - 1));
      const enemies = enemyPlatforms.map((plat, idx) => {
        let typeKey = this.pickEnemyType(wave, idx);
        if (idx === 0 && isBigBossWave) typeKey = this.pickBossType(wave, true);
        else if (idx === 0 && isMiniBossWave) typeKey = this.pickBossType(wave, false);
        return new Enemy(this.nextEnemyId++, ENEMY_TYPES[typeKey], plat, waveScale, wave);
      });

      const bossKind = isBigBossWave ? "boss" : isMiniBossWave ? "miniboss" : null;
      return { playerPlatform, platforms, obstacles, enemies, waveScale, bossKind };
    }

    pickBossType(wave, isBigBoss) {
      if (isBigBoss) {
        if (wave % 20 === 0) {
          // Apex Bosses (20, 40, 60...) alternate: Wave 20 Melee Apex, Wave 40 Ranged Apex
          return (wave / 20) % 2 === 1 ? "melee_boss" : "boss";
        }
        // Regular Grand Bosses (10, 30, 50...) alternate: Wave 10 Ranged, Wave 30 Melee
        return ((wave - 10) / 20) % 2 === 1 ? "melee_boss" : "boss";
      }
      // Wave 5: Phantom Mini Boss, Wave 15: Juggernaut Melee Mini Boss (alternating every 5x odd tier)
      return Math.floor(wave / 5) % 4 === 3 ? "melee_miniboss" : "miniboss";
    }

    pickEnemyType(wave, slotIndex) {
      if (wave === 1) return "normal";
      if (wave === 2) return slotIndex === 0 ? "normal" : "fast";

      const roll = Math.random();
      if (wave === 3) {
        if (roll < 0.35) return "normal";
        if (roll < 0.62) return "fast";
        if (roll < 0.84) return "slayer";
        return "armored";
      }
      if (wave <= 5) {
        if (roll < 0.18) return "normal";
        if (roll < 0.38) return "fast";
        if (roll < 0.58) return "slayer";
        if (roll < 0.78) return "armored";
        if (roll < 0.92) return "tank";
        return "elite";
      }
      // Wave 6+ progressive elite/melee/tank odds
      const eliteChance = Math.min(0.28, 0.1 + (wave - 5) * 0.02);
      if (roll < eliteChance) return "elite";
      if (roll < eliteChance + 0.22) return "slayer";
      if (roll < eliteChance + 0.42) return "tank";
      if (roll < eliteChance + 0.64) return "armored";
      if (roll < eliteChance + 0.84) return "fast";
      return "normal";
    }
  }

  class TerrainManager {
    constructor() {
      this.segments = [];
      this.nextX = -360;
      this.lastY = 535;
      this.nextId = 1;
    }

    ensureThrough(x) {
      while (this.nextX < x) {
        this.lastY = clamp(this.lastY + randInt(-42, 42), 420, 610);
        const platform = {
          x: this.nextX,
          y: this.lastY,
          w: CONFIG.TERRAIN_SEGMENT_WIDTH,
          h: CONFIG.WORLD_H + 240 - this.lastY,
          kind: "terrain",
        };
        this.segments.push({ id: this.nextId++, platform });
        this.nextX += CONFIG.TERRAIN_SEGMENT_WIDTH;
      }
    }

    surfaceAt(x) {
      const segment = this.segments.find(({ platform }) => x >= platform.x && x < platform.x + platform.w);
      return segment ? segment.platform.y : this.lastY;
    }

    segmentAhead(x, offset = 0) {
      return this.segments.find(({ platform }) => x >= platform.x && x < platform.x + platform.w) ||
        this.segments.find(({ platform }) => platform.x >= x + offset);
    }

    discardBehind(x) {
      this.segments = this.segments.filter(({ platform }) => platform.x + platform.w > x - 1500);
    }
  }

  /* =========================================================================
   * 9. RENDERER (SEPARATE FROM GAME LOGIC)
   * ========================================================================= */
  class Renderer {
    constructor(canvas, container) {
      this.canvas = canvas;
      this.container = container;
      this.ctx = canvas.getContext("2d");
      this.viewScale = 1;
      this.offsetX = 0;
      this.offsetY = 0;
      this.dpr = 1;
      this.stars = Array.from({ length: 70 }, () => ({
        x: Math.random() * CONFIG.WORLD_W,
        y: Math.random() * CONFIG.WORLD_H * 0.65,
        r: randRange(0.7, 2.0),
        phase: randRange(0, Math.PI * 2),
      }));
      this.resize();
    }

    resize() {
      const rect = this.container.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));

      this.canvas.width = Math.floor(w * this.dpr);
      this.canvas.height = Math.floor(h * this.dpr);

      const scaleX = w / CONFIG.WORLD_W;
      const scaleY = h / CONFIG.WORLD_H;
      this.viewScale = Math.min(scaleX, scaleY);
      this.offsetX = (w - CONFIG.WORLD_W * this.viewScale) * 0.5;
      this.offsetY = (h - CONFIG.WORLD_H * this.viewScale) * 0.5;
      this.cameraX = 0;
    }

    screenToWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - this.offsetX) / this.viewScale + this.cameraX,
        y: (sy - this.offsetY) / this.viewScale,
      };
    }

    render(world, time) {
      const ctx = this.ctx;
      const cw = this.canvas.width / this.dpr;
      const ch = this.canvas.height / this.dpr;

      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // Full-bleed atmospheric sky background
      this.drawBackground(ctx, cw, ch, time);

      // World transform + screen shake
      const shakeX = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 2 : 0;
      const shakeY = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 2 : 0;

      ctx.translate(
        this.offsetX + shakeX * this.viewScale - (world.cameraX || 0) * this.viewScale,
        this.offsetY + shakeY * this.viewScale
      );
      ctx.scale(this.viewScale, this.viewScale);

      // Distant parallax mountains inside world space
      if (world.endlessMode) this.drawEndlessBackdrop(ctx, world.cameraX || 0);
      else this.drawMountains(ctx);

      if (!world.endlessMode) {
        // Subtle center divider aura
        ctx.save();
        ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
        ctx.setLineDash([6, 10]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(CONFIG.WORLD_W * 0.48, 70);
        ctx.lineTo(CONFIG.WORLD_W * 0.48, CONFIG.WORLD_H - 30);
        ctx.stroke();
        ctx.restore();
      }

      // Obstacles
      world.obstacles.forEach((obs) => this.drawObstacle(ctx, obs));

      // Platforms
      world.platforms.forEach((plat) => this.drawPlatform(ctx, plat));

      // Supply Orbs in sky
      if (world.supplyOrbs) {
        world.supplyOrbs.forEach((orb) => this.drawSupplyOrb(ctx, orb, time));
      }

      // Trajectory preview while aiming
      if (world.aimPreview && world.aimPreview.valid) {
        this.drawAimPreview(ctx, world.aimPreview, world.player, world.dragInfo);
      }

      // Enemies
      world.enemies.forEach((enemy) => this.drawEnemy(ctx, enemy, time));

      // Player
      if (world.player) {
        this.drawPlayer(ctx, world.player, world.mods, time);
      }

      // Projectiles
      world.enemyProjectiles.forEach((p) => this.drawEnemyProjectile(ctx, p));
      world.arrows.forEach((a) => this.drawArrow(ctx, a));

      // Shockwaves & Particles & Floating Texts
      world.shockwaves.forEach((sw) => this.drawShockwave(ctx, sw));
      world.particles.forEach((pt) => this.drawParticle(ctx, pt));
      world.floatingTexts.forEach((ft) => this.drawFloatingText(ctx, ft));

      ctx.restore();

      // Screen-pinned Boss Battle HP Bar when a Mini Boss or Grand Boss is active
      const activeBoss = world.enemies
        .filter((e) => !e.dead && e.isBossEntity())
        .sort((a, b) => b.maxHp - a.maxHp)[0];
      if (activeBoss) {
        this.drawBossBannerBar(ctx, cw, activeBoss);
      }
    }

    layoutBossChips(ctx, items, maxW, pillH = 19, gap = 6) {
      if (!items || items.length === 0) return { rows: [], height: 0 };
      ctx.font = "700 10.5px 'Segoe UI', sans-serif";
      const rows = [];
      let row = [];
      let rowW = 0;
      for (const item of items) {
        const w = Math.ceil(ctx.measureText(item.text).width) + 14;
        if (row.length > 0 && rowW + gap + w > maxW) {
          rows.push({ items: row, width: rowW });
          row = [];
          rowW = 0;
        }
        row.push({ ...item, w });
        rowW += (row.length > 1 ? gap : 0) + w;
      }
      if (row.length > 0) rows.push({ items: row, width: rowW });
      return {
        rows,
        height: rows.length * pillH + Math.max(0, rows.length - 1) * 4,
      };
    }

    drawBossBannerBar(ctx, cw, boss) {
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      const barW = Math.min(620, cw - 36);
      const barH = 13;
      const x = (cw - barW) * 0.5;
      const y = 30;
      const ratio = clamp(boss.hp / Math.max(1, boss.maxHp), 0, 1);
      const isGrand = boss.bossRole === "boss";

      const skillChips = (boss.bossSkillPool || []).map((skId) => {
        const meta = BOSS_SKILL_META[skId] || { icon: "✦", label: skId, color: "#f472b6" };
        return {
          text: `${meta.icon} ${meta.label}`,
          color: meta.color,
          active: boss.pendingSkill === skId,
        };
      });
      const buffChips = (boss.enemyBuffs || []).map((bId) => {
        const bDef = ENEMY_BUFF_DEFS[bId] || { icon: "✨", name: bId, color: "#e2e8f0" };
        return {
          text: `${bDef.icon} ${bDef.name}`,
          color: bDef.color,
          active: false,
        };
      });

      const skillLayout = this.layoutBossChips(ctx, skillChips, barW, 18, 5);
      const buffLayout = this.layoutBossChips(ctx, buffChips, barW, 17, 5);

      const headerH = 22 + barH;
      const skillsGap = skillLayout.height > 0 ? 7 : 0;
      const buffsGap = buffLayout.height > 0 ? 5 : 0;
      const totalH = headerH + skillsGap + skillLayout.height + buffsGap + buffLayout.height + 10;

      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      this.roundRect(ctx, x - 10, y - 22, barW + 20, totalH, 10);
      ctx.fill();
      ctx.strokeStyle = boss.isApexBoss
        ? "rgba(250, 204, 21, 0.72)"
        : isGrand
          ? "rgba(239, 68, 68, 0.55)"
          : "rgba(244, 63, 94, 0.45)";
      ctx.lineWidth = boss.isApexBoss ? 2 : 1.5;
      ctx.stroke();

      ctx.font = "800 12px 'Segoe UI', sans-serif";
      ctx.fillStyle = boss.isApexBoss ? "#fde047" : isGrand ? "#fca5a5" : "#fbcfe8";
      ctx.textAlign = "left";
      const roleTag = boss.isMelee ? " • ⚔️ CẬN CHIẾN" : "";
      const phaseTxt = boss.enraged ? " • CUỒNG NỘ" : "";
      const shieldTxt = boss.eliteShield > 0 ? ` • 🛡️${boss.eliteShield}` : "";
      ctx.fillText(
        `${boss.label.toUpperCase()} (HP ×${boss.bossHpMult})${roleTag}${phaseTxt}${shieldTxt}`,
        x,
        y - 6
      );

      ctx.textAlign = "right";
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(`${boss.hp.toLocaleString()} / ${boss.maxHp.toLocaleString()}`, x + barW, y - 6);

      ctx.fillStyle = "rgba(30, 41, 59, 0.95)";
      this.roundRect(ctx, x, y, barW, barH, 6);
      ctx.fill();

      const grad = ctx.createLinearGradient(x, y, x + barW, y);
      if (boss.isApexBoss) {
        grad.addColorStop(0, "#dc2626");
        grad.addColorStop(0.5, "#f97316");
        grad.addColorStop(1, "#facc15");
      } else if (isGrand) {
        grad.addColorStop(0, "#be123c");
        grad.addColorStop(1, "#fb7185");
      } else {
        grad.addColorStop(0, "#9d174d");
        grad.addColorStop(1, "#f472b6");
      }
      if (ratio > 0) {
        ctx.fillStyle = grad;
        this.roundRect(ctx, x, y, Math.max(8, barW * ratio), barH, 6);
        ctx.fill();
      }

      // Draw Special Boss Skills row(s)
      let cursorY = y + barH + skillsGap;
      const drawChipRows = (layout, pillH, gap, isSkillRow) => {
        ctx.font = "700 10.5px 'Segoe UI', sans-serif";
        ctx.textBaseline = "middle";
        for (const r of layout.rows) {
          let cx = x + (barW - r.width) * 0.5;
          for (const chip of r.items) {
            ctx.fillStyle = chip.active ? "rgba(250, 204, 21, 0.25)" : isSkillRow ? "rgba(30, 41, 59, 0.92)" : "rgba(15, 23, 42, 0.92)";
            this.roundRect(ctx, cx, cursorY, chip.w, pillH, 5);
            ctx.fill();
            ctx.strokeStyle = chip.active ? "#fde047" : chip.color;
            ctx.lineWidth = chip.active ? 1.8 : 1;
            ctx.stroke();

            ctx.fillStyle = chip.active ? "#fef08a" : chip.color;
            ctx.textAlign = "center";
            ctx.fillText(chip.text, cx + chip.w * 0.5, cursorY + pillH * 0.5 + 0.5);
            cx += chip.w + gap;
          }
          cursorY += pillH + 4;
        }
      };

      if (skillLayout.rows.length > 0) {
        drawChipRows(skillLayout, 18, 5, true);
        cursorY += buffsGap - 4;
      } else {
        cursorY += buffsGap;
      }
      if (buffLayout.rows.length > 0) {
        drawChipRows(buffLayout, 17, 5, false);
      }

      ctx.restore();
    }

    drawEndlessBackdrop(ctx, cameraX) {
      ctx.fillStyle = "rgba(15, 23, 42, 0.5)";
      ctx.beginPath();
      ctx.moveTo(cameraX - 100, CONFIG.WORLD_H);
      for (let x = cameraX - 100; x <= cameraX + CONFIG.WORLD_W + 100; x += 80) {
        const y = 410 + Math.sin(x * 0.0017) * 55 + Math.sin(x * 0.0043) * 24;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(cameraX + CONFIG.WORLD_W + 100, CONFIG.WORLD_H);
      ctx.closePath();
      ctx.fill();
    }

    drawBackground(ctx, cw, ch, time) {
      const grad = ctx.createLinearGradient(0, 0, 0, ch);
      grad.addColorStop(0, "#0b1124");
      grad.addColorStop(0.55, "#131c38");
      grad.addColorStop(1, "#1a2442");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);

      // Moon glow
      const moonX = cw * 0.78;
      const moonY = ch * 0.18;
      const moonGrad = ctx.createRadialGradient(moonX, moonY, 10, moonX, moonY, 140);
      moonGrad.addColorStop(0, "rgba(226, 232, 240, 0.22)");
      moonGrad.addColorStop(0.4, "rgba(56, 189, 248, 0.08)");
      moonGrad.addColorStop(1, "rgba(15, 23, 42, 0)");
      ctx.fillStyle = moonGrad;
      ctx.beginPath();
      ctx.arc(moonX, moonY, 140, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(241, 245, 249, 0.78)";
      ctx.beginPath();
      ctx.arc(moonX, moonY, 22, 0, Math.PI * 2);
      ctx.fill();

      // Twinkling stars
      this.stars.forEach((s) => {
        const sx = (s.x / CONFIG.WORLD_W) * cw;
        const sy = (s.y / CONFIG.WORLD_H) * ch;
        const alpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(time * 1.8 + s.phase));
        ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawMountains(ctx) {
      // Far layer
      ctx.fillStyle = "rgba(15, 23, 42, 0.6)";
      ctx.beginPath();
      ctx.moveTo(-200, CONFIG.WORLD_H + 100);
      ctx.lineTo(0, 500);
      ctx.lineTo(220, 390);
      ctx.lineTo(430, 510);
      ctx.lineTo(680, 350);
      ctx.lineTo(940, 480);
      ctx.lineTo(1160, 370);
      ctx.lineTo(1480, 520);
      ctx.lineTo(1480, CONFIG.WORLD_H + 100);
      ctx.closePath();
      ctx.fill();

      // Near ground fog
      const fog = ctx.createLinearGradient(0, CONFIG.WORLD_H - 130, 0, CONFIG.WORLD_H);
      fog.addColorStop(0, "rgba(15, 23, 42, 0)");
      fog.addColorStop(1, "rgba(7, 11, 22, 0.8)");
      ctx.fillStyle = fog;
      ctx.fillRect(-100, CONFIG.WORLD_H - 130, CONFIG.WORLD_W + 200, 180);
    }

    drawPlatform(ctx, plat) {
      ctx.save();
      if (plat.kind === "terrain") {
        // Solid continuous earth all the way to bottom of viewport
        const earthHeight = Math.max(40, CONFIG.WORLD_H + 60 - plat.y);
        const earthGrad = ctx.createLinearGradient(0, plat.y, 0, CONFIG.WORLD_H);
        earthGrad.addColorStop(0, "#334155");
        earthGrad.addColorStop(0.18, "#1e293b");
        earthGrad.addColorStop(1, "#0b1120");
        ctx.fillStyle = earthGrad;
        ctx.fillRect(plat.x, plat.y, plat.w + 1, earthHeight);

        // Top turf rim
        ctx.fillStyle = "#34d399";
        ctx.fillRect(plat.x, plat.y, plat.w + 1, 5);
        ctx.fillStyle = "rgba(16, 185, 129, 0.28)";
        ctx.fillRect(plat.x, plat.y + 5, plat.w + 1, 5);
        ctx.restore();
        return;
      }

      // Drop shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(plat.x + 6, plat.y + 8, plat.w, plat.h);

      // Pillar body beneath platform
      const colGrad = ctx.createLinearGradient(plat.x, plat.y, plat.x, CONFIG.WORLD_H);
      colGrad.addColorStop(0, "rgba(30, 41, 59, 0.65)");
      colGrad.addColorStop(1, "rgba(15, 23, 42, 0.08)");
      ctx.fillStyle = colGrad;
      ctx.fillRect(plat.x + 14, plat.y + plat.h - 2, plat.w - 28, CONFIG.WORLD_H - plat.y);

      // Stone platform block
      const blockGrad = ctx.createLinearGradient(0, plat.y, 0, plat.y + plat.h);
      blockGrad.addColorStop(0, "#334155");
      blockGrad.addColorStop(1, "#1e293b");
      ctx.fillStyle = blockGrad;
      this.roundRect(ctx, plat.x, plat.y, plat.w, plat.h, 6);
      ctx.fill();

      // Top glowing rim
      ctx.fillStyle = plat.kind === "player" ? "#38bdf8" : "#64748b";
      this.roundRect(ctx, plat.x, plat.y, plat.w, 4, 3);
      ctx.fill();
      ctx.restore();
    }

    drawObstacle(ctx, obs) {
      ctx.save();
      const grad = ctx.createLinearGradient(obs.x, obs.y, obs.x + obs.w, obs.y + obs.h);
      grad.addColorStop(0, "#475569");
      grad.addColorStop(1, "#1e293b");
      ctx.fillStyle = grad;
      this.roundRect(ctx, obs.x, obs.y, obs.w, obs.h, 5);
      ctx.fill();

      ctx.strokeStyle = "rgba(148, 163, 184, 0.4)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(obs.x + 3, obs.y + 3, obs.w - 6, obs.h - 6);

      // Rune accent
      ctx.fillStyle = "rgba(245, 158, 11, 0.35)";
      ctx.fillRect(obs.x + obs.w * 0.5 - 2, obs.y + 12, 4, obs.h - 24);
      ctx.restore();
    }

    drawPlayer(ctx, player, mods, time) {
      ctx.save();
      const breathe = Math.sin(player.animTime * 2.8) * 1.4;
      const victoryBob = player.victoryTimer > 0 ? Math.abs(Math.sin(player.animTime * 9)) * 7 : 0;
      const recoil = player.recoilTimer > 0 ? -player.recoilTimer * 18 : 0;

      const x = player.x + recoil;
      const y = player.y - victoryBob;

      const mainColor =
        player.hurtTimer > 0 ? "#fb7185" : player.chillTimer > 0 ? "#7dd3fc" : "#f8fafc";
      const limbWidth = 4.2;

      // Ground glow under player
      ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 2, 20, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = mainColor;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = limbWidth;

      const hipX = x;
      const hipY = y - 24;
      const shoulderX = x + (player.isDrawing ? -player.drawRatio * 4 : 0);
      const shoulderY = y - 47 + breathe * 0.5;
      const headX = shoulderX + 1;
      const headY = shoulderY - 13;

      // Legs
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(x - 10, y);
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(x + 11, y);
      ctx.stroke();

      // Torso
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shoulderX, shoulderY);
      ctx.stroke();

      // Head
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(headX, headY, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Archer headband
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(headX - 8, headY - 3);
      ctx.lineTo(headX + 8, headY - 3);
      ctx.lineTo(headX - 15, headY - 6 + Math.sin(time * 5) * 2);
      ctx.stroke();

      // Bow & Arms
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 3.5;

      const angle = player.victoryTimer > 0 ? -1.2 : player.aimAngle;
      const bowDist = 17;
      const bowX = shoulderX + Math.cos(angle) * bowDist;
      const bowY = shoulderY + Math.sin(angle) * bowDist;

      // Front bow arm
      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(bowX, bowY);
      ctx.stroke();

      // Draw arm pulling string
      const pullPx = player.isDrawing ? 6 + player.drawRatio * 15 : 4;
      const stringMidX = bowX - Math.cos(angle) * pullPx;
      const stringMidY = bowY - Math.sin(angle) * pullPx;

      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(stringMidX, stringMidY);
      ctx.stroke();

      // Draw curved bow rotated around bow hand
      ctx.save();
      ctx.translate(bowX, bowY);
      ctx.rotate(angle);

      const flex = player.isDrawing ? player.drawRatio * 4.5 : 0;
      const tipX = -4 - flex;
      const tipY = 20 - flex * 0.3;

      // Bowstring
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(tipX, -tipY);
      ctx.lineTo(-pullPx, 0);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Bow limbs
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(tipX, -tipY);
      ctx.quadraticCurveTo(9, 0, tipX, tipY);
      ctx.stroke();

      // Nocked arrow(s) while drawing or idle
      if (player.cooldownTimer <= 0 && player.victoryTimer <= 0) {
        const arrowColor =
          mods.fireLevel > 0
            ? "#fb923c"
            : mods.iceLevel > 0
              ? "#38bdf8"
              : mods.poisonLevel > 0
                ? "#4ade80"
                : "#fde68a";
        ctx.strokeStyle = arrowColor;
        ctx.lineWidth = 2.2;
        const nCount = Math.min(3, mods.arrowCount);
        for (let i = 0; i < nCount; i++) {
          const spread = (i - (nCount - 1) * 0.5) * 0.09;
          ctx.save();
          ctx.rotate(spread);
          ctx.beginPath();
          ctx.moveTo(-pullPx, 0);
          ctx.lineTo(24 - pullPx * 0.35, 0);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();

      // Mini HP bar above player
      this.drawEntityHpBar(ctx, player.x, player.y - 82, 46, player.hp / player.maxHp, "#10b981");

      // Temporary Shield bar & glowing energy dome
      if (player.shield > 0) {
        const sRatio = clamp(player.shield / Math.max(1, player.shieldMax), 0, 1);
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        ctx.fillRect(player.x - 23, player.y - 90, 46, 5);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(player.x - 23, player.y - 90, 46 * sRatio, 4);

        const domePulse = 0.35 + 0.15 * Math.sin(time * 5);
        ctx.strokeStyle = `rgba(56, 189, 248, ${domePulse + 0.35})`;
        ctx.fillStyle = `rgba(56, 189, 248, ${(domePulse * 0.25).toFixed(2)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(player.x, player.y - 36, 39, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Attack Surge / Combo Fury aura
      if (player.attackSurgeTimer > 0 || player.comboFuryStacks > 0) {
        ctx.strokeStyle = player.attackSurgeTimer > 0 ? "rgba(251, 146, 60, 0.65)" : "rgba(251, 113, 133, 0.45)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(player.x, player.y - 36, 44 + Math.sin(time * 8) * 2, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Gravity Vortex pull indicator around player
      if (player.vortexTimer > 0) {
        ctx.strokeStyle = "rgba(192, 132, 252, 0.8)";
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(player.x, player.y - 36, 50 + Math.sin(time * 14) * 4, time * 4, time * 4 + Math.PI * 1.6);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    drawSupplyOrb(ctx, orb, time) {
      const meta = orb.getMeta();
      ctx.save();
      const pulse = 1 + Math.sin(time * 5 + orb.phase) * 0.08;
      const alpha = orb.life < 2.5 ? clamp(orb.life / 2.5, 0.2, 1) : 1;
      ctx.globalAlpha = alpha;

      // Outer glow
      const grad = ctx.createRadialGradient(orb.x, orb.y, 4, orb.x, orb.y, orb.radius * 1.8 * pulse);
      grad.addColorStop(0, `${meta.color}88`);
      grad.addColorStop(1, `${meta.color}00`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.radius * 1.8 * pulse, 0, Math.PI * 2);
      ctx.fill();

      // Core orb
      ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = "16px 'Segoe UI Emoji', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(meta.icon, orb.x, orb.y + 1);

      ctx.font = "800 10px 'Segoe UI', sans-serif";
      ctx.fillStyle = meta.color;
      ctx.fillText(meta.label, orb.x, orb.y + orb.radius + 11);
      ctx.restore();
    }

    drawEnemy(ctx, enemy, time) {
      ctx.save();
      const s = enemy.scale;
      let alpha = 1;
      let fallRot = 0;
      let fallY = 0;
      if (enemy.dead) {
        const t = clamp(enemy.deathTimer / 0.45, 0, 1);
        alpha = 1 - t;
        fallRot = (enemy.headshotDeath ? -1.45 : 1.35) * t;
        fallY = t * 14;
      }
      ctx.globalAlpha = alpha;

      const x = enemy.x;
      const y = enemy.y + fallY;

      ctx.translate(x, y);
      ctx.rotate(fallRot);
      ctx.scale(s, s);

      // Dodge flash aura
      if (enemy.dodgeFlash > 0) {
        ctx.fillStyle = "rgba(34, 211, 238, 0.35)";
        ctx.beginPath();
        ctx.arc(0, -34, 28, 0, Math.PI * 2);
        ctx.fill();
      }

      // Elite / Mini Boss / Grand Boss aura & arcane shield
      if ((enemy.type === "elite" || enemy.isBossEntity()) && !enemy.dead) {
        const pulse = (enemy.bossRole === "boss" ? 30 : 25) + Math.sin(time * 5) * 3;
        const baseAura =
          enemy.bossRole === "boss"
            ? "rgba(239, 68, 68, 0.55)"
            : enemy.bossRole === "miniboss"
              ? enemy.isMelee
                ? "rgba(249, 115, 22, 0.55)"
                : "rgba(236, 72, 153, 0.52)"
              : "rgba(168, 85, 247, 0.45)";
        ctx.strokeStyle = enemy.eliteShield > 0 ? "rgba(250, 204, 21, 0.78)" : baseAura;
        ctx.lineWidth = enemy.eliteShield > 0 ? 3.2 : 2.2;
        ctx.beginPath();
        ctx.arc(0, -36, pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      const strokeCol =
        enemy.hurtTimer > 0
          ? "#ffffff"
          : enemy.frozenTimer > 0
            ? "#bae6fd"
            : enemy.chill
              ? "#7dd3fc"
              : enemy.color;

      const walkSwing =
        !enemy.dead && enemy.patrolWait <= 0 && enemy.frozenTimer <= 0
          ? Math.sin(enemy.animTime * (enemy.baseSpeed * 0.14)) * 9
          : 0;

      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = enemy.bossRole === "boss" || enemy.type === "tank" ? 5.2 : 4.1;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const hipY = -24;
      const shoulderY = -47;
      const headY = -60;

      // Legs
      ctx.beginPath();
      ctx.moveTo(0, hipY);
      ctx.lineTo(-9 + walkSwing, 0);
      ctx.moveTo(0, hipY);
      ctx.lineTo(9 - walkSwing, 0);
      ctx.stroke();

      // Torso
      ctx.beginPath();
      ctx.moveTo(0, hipY);
      ctx.lineTo(0, shoulderY);
      ctx.stroke();

      // Head
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(0, headY, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const dir = enemy.facing || -1;

      // Archetype visual identity
      if (enemy.type === "fast") {
        // Flowing cyan scarf trailing behind
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-dir * 2, shoulderY + 2);
        ctx.lineTo(-dir * 15, shoulderY - 3 + Math.sin(time * 9) * 3);
        ctx.stroke();
      } else if (enemy.type === "armored") {
        // Shield facing player + helmet visor
        ctx.fillStyle = "#64748b";
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 2;
        const shieldX = dir < 0 ? -15 : 8;
        ctx.fillRect(shieldX, -49, 7, 26);
        ctx.strokeRect(shieldX, -49, 7, 26);
        ctx.beginPath();
        ctx.arc(0, headY - 2, 10.5, Math.PI, 0);
        ctx.stroke();
      } else if (enemy.type === "tank") {
        // Heavy shoulder plates
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-12, shoulderY - 1);
        ctx.lineTo(12, shoulderY - 1);
        ctx.stroke();
      } else if (enemy.type === "elite") {
        // Golden crown
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-7, headY - 9);
        ctx.lineTo(-4, headY - 16);
        ctx.lineTo(0, headY - 11);
        ctx.lineTo(4, headY - 16);
        ctx.lineTo(7, headY - 9);
        ctx.stroke();
      } else if (enemy.bossRole === "miniboss") {
        // Twin horns + shoulder spikes (orange/fiery for Juggernaut melee, magenta for Phantom)
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(-8, headY - 7);
        ctx.lineTo(-13, headY - 17);
        ctx.moveTo(8, headY - 7);
        ctx.lineTo(13, headY - 17);
        ctx.moveTo(-13, shoulderY);
        ctx.lineTo(13, shoulderY);
        ctx.stroke();
      } else if (enemy.bossRole === "boss") {
        // Grand golden-crimson horned crown + heavy shoulder pauldrons
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-11, headY - 8);
        ctx.lineTo(-16, headY - 21);
        ctx.lineTo(-6, headY - 14);
        ctx.lineTo(0, headY - 24);
        ctx.lineTo(6, headY - 14);
        ctx.lineTo(16, headY - 21);
        ctx.lineTo(11, headY - 8);
        ctx.stroke();
        ctx.strokeStyle = enemy.color;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-16, shoulderY - 1);
        ctx.lineTo(16, shoulderY - 1);
        ctx.stroke();
      } else if (enemy.type === "slayer") {
        // Blade Stalker headband & trailing ribbon
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-10, headY - 4);
        ctx.lineTo(10, headY - 4);
        ctx.moveTo(-dir * 9, headY - 4);
        ctx.lineTo(-dir * 20, headY - 1 + Math.sin(time * 12) * 3);
        ctx.stroke();
      }

      // Enemy weapon arm aiming toward player
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, shoulderY + 2);
      ctx.lineTo(dir * 14, shoulderY + 5);
      ctx.moveTo(0, shoulderY + 2);
      ctx.lineTo(-dir * 8, shoulderY + 12);
      ctx.stroke();

      // Melee blade / greatsword visual & cleave arc
      if (enemy.isMelee && !enemy.dead) {
        const handX = dir * 14;
        const handY = shoulderY + 5;
        const bladeLen = enemy.bossRole === "boss" ? 30 : enemy.bossRole === "miniboss" ? 24 : 18;
        const swingOffset = enemy.meleeSwingTimer > 0 ? 1.55 : enemy.isCharging ? -0.95 : -0.35;
        const bladeAngle = (dir > 0 ? 0 : Math.PI) + dir * swingOffset;

        ctx.save();
        ctx.translate(handX, handY);
        ctx.rotate(bladeAngle);
        ctx.strokeStyle = enemy.bossRole === "boss" ? "#fde047" : "#f8fafc";
        ctx.lineWidth = enemy.bossRole === "boss" ? 3.8 : 2.8;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(bladeLen, 0);
        ctx.stroke();
        // Crossguard
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(4, -5);
        ctx.lineTo(4, 5);
        ctx.stroke();
        ctx.restore();
      }

      // Boss skill telegraph & Enraged aura
      if (enemy.enraged && !enemy.dead) {
        const ep = 28 + Math.sin(time * 10) * 3;
        ctx.strokeStyle = enemy.bossRole === "boss" ? "rgba(239, 68, 68, 0.72)" : "rgba(236, 72, 153, 0.68)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, -34, ep, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (enemy.pendingSkill && !enemy.dead) {
        const r = 10 + (1 - enemy.skillTelegraph) * 26;
        const meta = BOSS_SKILL_META[enemy.pendingSkill];
        ctx.strokeStyle = meta ? meta.color : "rgba(244, 114, 182, 0.92)";
        ctx.lineWidth = enemy.isApexBoss ? 4 : 3;
        ctx.beginPath();
        ctx.arc(0, -36, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Enemy attack telegraph ring when charging
      if (enemy.isCharging && !enemy.dead) {
        ctx.strokeStyle = `rgba(251, 113, 133, ${0.4 + enemy.aimCharge * 0.6})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(dir * 16, shoulderY + 4, 5 + (1 - enemy.aimCharge) * 11, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Burn / Poison / Freeze particles on body
      if (enemy.burn && !enemy.dead) {
        ctx.fillStyle = "rgba(251, 146, 60, 0.7)";
        ctx.beginPath();
        ctx.arc(Math.sin(time * 18) * 5, -35 + Math.cos(time * 14) * 6, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (enemy.poison && !enemy.dead) {
        ctx.fillStyle = "rgba(74, 222, 128, 0.75)";
        ctx.beginPath();
        ctx.arc(Math.cos(time * 12) * 6, -42 + Math.sin(time * 11) * 5, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
      if (enemy.frozenTimer > 0 && !enemy.dead) {
        ctx.strokeStyle = "rgba(125, 211, 252, 0.85)";
        ctx.lineWidth = 2;
        ctx.strokeRect(-16, -70, 32, 70);
      }

      ctx.restore();

      // HP bar & label (unscaled text readability)
      if (!enemy.dead) {
        const isBoss = enemy.isBossEntity();
        const barY = enemy.y - 78 * s - (isBoss ? 14 : enemy.type === "elite" ? 8 : 0);
        const barW = isBoss ? (enemy.bossRole === "boss" ? 78 : 62) : 44 * Math.min(1.2, s);
        this.drawEntityHpBar(ctx, enemy.x, barY, barW, enemy.hp / enemy.maxHp, enemy.color);
        ctx.save();
        ctx.font = isBoss ? "900 11px 'Segoe UI', sans-serif" : "700 10px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = enemy.bossRole === "boss" ? "#fde047" : enemy.bossRole === "miniboss" ? "#fbcfe8" : "rgba(226, 232, 240, 0.85)";
        const shieldTxt = enemy.eliteShield > 0 ? ` • 🛡️${enemy.eliteShield}` : "";
        const buffIcons =
          !isBoss && enemy.enemyBuffs && enemy.enemyBuffs.length > 0
            ? `${enemy.enemyBuffs.map((id) => ENEMY_BUFF_DEFS[id]?.icon || "").join("")} `
            : "";
        ctx.fillText(`${buffIcons}${enemy.label.toUpperCase()} • ${enemy.hp}${shieldTxt}`, enemy.x, barY - 5);
        ctx.restore();
      }
    }

    drawEntityHpBar(ctx, cx, y, width, ratio, fillColor) {
      const r = clamp(ratio, 0, 1);
      const x = cx - width * 0.5;
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.fillRect(x - 1, y - 1, width + 2, 7);
      ctx.fillStyle = fillColor;
      ctx.fillRect(x, y, width * r, 5);
    }

    drawAimPreview(ctx, preview, player, dragInfo) {
      ctx.save();
      // Pull indicator ring & power percentage only during touch drag slingshot
      if (dragInfo) {
        ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(dragInfo.startX, dragInfo.startY, 20, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "rgba(248, 250, 252, 0.45)";
        ctx.beginPath();
        ctx.moveTo(dragInfo.startX, dragInfo.startY);
        ctx.lineTo(dragInfo.currX, dragInfo.currY);
        ctx.stroke();

        const pct = Math.round(player.drawRatio * 100);
        ctx.font = "800 13px 'Segoe UI', sans-serif";
        ctx.fillStyle = pct > 85 ? "#fbbf24" : "#38bdf8";
        ctx.textAlign = "center";
        ctx.fillText(`${pct}%`, player.x, player.y - 95);
      }

      // Parabolic dotted trajectory matching exact physics
      const pts = preview.points;
      const baseAlpha = preview.isHover ? 0.5 : 0.85;
      for (let i = 0; i < pts.length; i++) {
        const t = i / pts.length;
        const alpha = (1 - t) * baseAlpha;
        const radius = (preview.isHover ? 2.8 : 3.6) * (1 - t * 0.45);
        ctx.fillStyle = `rgba(248, 250, 252, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawArrow(ctx, arrow) {
      ctx.save();
      const color = arrow.getColor();

      // Trail
      if (!arrow.stuck && arrow.trail.length > 1) {
        for (let i = 1; i < arrow.trail.length; i++) {
          const a = i / arrow.trail.length;
          ctx.strokeStyle = color;
          ctx.globalAlpha = a * 0.5;
          ctx.lineWidth = 2.4 * a;
          ctx.beginPath();
          ctx.moveTo(arrow.trail[i - 1].x, arrow.trail[i - 1].y);
          ctx.lineTo(arrow.trail[i].x, arrow.trail[i].y);
          ctx.stroke();
        }
      }

      ctx.globalAlpha = arrow.stuck ? Math.max(0, 1 - arrow.stuckTimer / 1.2) : 1;
      ctx.translate(arrow.x, arrow.y);
      ctx.rotate(arrow.angle);

      // Shaft
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-22, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();

      // Arrowhead
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(4, -4);
      ctx.lineTo(4, 4);
      ctx.closePath();
      ctx.fill();

      // Fletching
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-20, 0);
      ctx.lineTo(-24, -4);
      ctx.moveTo(-20, 0);
      ctx.lineTo(-24, 4);
      ctx.stroke();

      ctx.restore();
    }

    drawEnemyProjectile(ctx, proj) {
      ctx.save();
      for (let i = 1; i < proj.trail.length; i++) {
        const a = i / proj.trail.length;
        ctx.strokeStyle = proj.color;
        ctx.globalAlpha = a * 0.45;
        ctx.lineWidth = 2 * a;
        ctx.beginPath();
        ctx.moveTo(proj.trail[i - 1].x, proj.trail[i - 1].y);
        ctx.lineTo(proj.trail[i].x, proj.trail[i].y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.translate(proj.x, proj.y);
      ctx.rotate(proj.angle);
      if (proj.kind === "meteor") {
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.arc(0, 0, proj.radius + 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(3, proj.radius - 2), 0, Math.PI * 2);
        ctx.fill();
      } else if (proj.kind === "fire_wave") {
        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.ellipse(0, 0, proj.radius + 5, proj.radius, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(2, 0, Math.max(3, proj.radius - 2), 0, Math.PI * 2);
        ctx.fill();
      } else if (proj.kind === "vortex_bolt") {
        ctx.fillStyle = "#9333ea";
        ctx.beginPath();
        ctx.arc(0, 0, proj.radius + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#e9d5ff";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (proj.kind === "split_orb") {
        ctx.fillStyle = "#ec4899";
        ctx.beginPath();
        ctx.arc(0, 0, proj.radius + 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fbcfe8";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (proj.kind === "blade_wave") {
        ctx.strokeStyle = proj.color || "#fb923c";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(-4, 0, proj.radius + 6, -1.05, 1.05);
        ctx.stroke();
        ctx.strokeStyle = "#fef08a";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-2, 0, proj.radius + 3, -0.85, 0.85);
        ctx.stroke();
      } else if (proj.kind === "boulder") {
        ctx.fillStyle = proj.color;
        ctx.beginPath();
        ctx.arc(0, 0, proj.radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = proj.color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(7, 0);
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(7, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawShockwave(ctx, sw) {
      ctx.save();
      const t = sw.age / sw.maxAge;
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 4 * (1 - t);
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius * t, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    drawParticle(ctx, pt) {
      ctx.save();
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      if (pt.streak) {
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = pt.size;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(pt.x - pt.vx * 0.035, pt.y - pt.vy * 0.035);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawFloatingText(ctx, ft) {
      ctx.save();
      const alpha = clamp(ft.life / ft.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${ft.size}px 'Segoe UI', sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  /* =========================================================================
   * 10. MAIN GAME CONTROLLER
   * ========================================================================= */
  class Game {
    constructor() {
      this.storage = new StorageManager(CONFIG.STORAGE_KEY);
      this.audio = new AudioManager(this.storage);
      this.buffs = new BuffSystem();
      this.score = new ScoreSystem();
      this.waveManager = new WaveManager();
      this.terrainManager = new TerrainManager();

      this.canvas = document.getElementById("game-canvas");
      this.arenaContainer = document.getElementById("arena-container");
      this.renderer = new Renderer(this.canvas, this.arenaContainer);

      this.state = GAME_STATE.MENU;
      this.previousStateBeforeStats = GAME_STATE.MENU;
      this.wave = 1;
      this.waveTimer = 0;
      this.waveTransitionLock = false;
      this.nextVolleyId = 1;
      this.gold = 0;
      this.orbSpawnTimer = 7;
      this.volleyOutcomes = new Map();
      this.endlessMode = false;
      this.endlessLevel = 1;
      this.endlessXp = 0;
      this.endlessSpawnTimer = 1.4;
      this.lastBossLevelSpawned = 0;
      this.activeBossId = null;
      this.guardianRegenAcc = 0;
      this.starfallCd = 0;
      this.keysDown = new Set();
      this.pendingBuffOptions = null;

      this.player = null;
      this.platforms = [];
      this.obstacles = [];
      this.enemies = [];
      this.arrows = [];
      this.enemyProjectiles = [];
      this.supplyOrbs = [];
      this.particles = [];
      this.floatingTexts = [];
      this.shockwaves = [];
      this.shake = 0;

      // Aiming / pointer state
      this.pointer = {
        active: false,
        isMouse: false,
        id: null,
        startX: 0,
        startY: 0,
        currX: 0,
        currY: 0,
        holdTime: 0,
      };
      this.mouseClient = null;
      this.mouseWorld = null;
      this.aimPreview = null;

      this.bannerTimeout = null;
      this.lastFrameTime = performance.now();
      this.elapsedTime = 0;

      this.cacheDOM();
      this.bindEvents();
      this.syncMenuStats();
      this.updateSoundButton();
      this.showScreen(GAME_STATE.MENU);

      // Start render loop
      requestAnimationFrame((ts) => this.loop(ts));
    }

    cacheDOM() {
      this.dom = {
        hudWave: document.getElementById("hud-wave"),
        hudScore: document.getElementById("hud-score"),
        hudBest: document.getElementById("hud-best"),
        hudHpText: document.getElementById("hud-hp-text"),
        hudHpFill: document.getElementById("hud-hp-fill"),
        hudShieldBadge: document.getElementById("hud-shield-badge"),
        hudShieldFill: document.getElementById("hud-shield-fill"),
        hudAtk: document.getElementById("hud-atk"),
        hudGold: document.getElementById("hud-gold"),
        hudEnemies: document.getElementById("hud-enemies"),
        hudBuffCount: document.getElementById("hud-buff-count"),
        hudBuffs: document.getElementById("hud-buffs"),
        hudArrows: document.getElementById("hud-arrows"),
        hudTimer: document.getElementById("hud-timer"),
        soundIcon: document.getElementById("sound-icon"),
        endlessXp: document.getElementById("endless-xp"),
        endlessLevel: document.getElementById("endless-level"),
        endlessXpText: document.getElementById("endless-xp-text"),
        endlessXpFill: document.getElementById("endless-xp-fill"),

        waveBanner: document.getElementById("wave-banner"),
        waveBannerTitle: document.getElementById("wave-banner-title"),
        waveBannerSub: document.getElementById("wave-banner-sub"),

        screens: {
          [GAME_STATE.MENU]: document.getElementById("screen-menu"),
          [GAME_STATE.PAUSED]: document.getElementById("screen-pause"),
          [GAME_STATE.BUFF_SELECT]: document.getElementById("screen-buff"),
          [GAME_STATE.WAVE_CLEAR]: document.getElementById("screen-wave-clear"),
          [GAME_STATE.GAME_OVER]: document.getElementById("screen-gameover"),
          [GAME_STATE.STATS]: document.getElementById("screen-stats"),
        },

        menuHighScore: document.getElementById("menu-high-score"),
        menuHighWave: document.getElementById("menu-high-wave"),
        menuHeadshots: document.getElementById("menu-headshots"),

        buffCardsContainer: document.getElementById("buff-cards-container"),
        buffSubtitle: document.getElementById("buff-subtitle"),

        wcTitle: document.getElementById("wc-title"),
        wcBase: document.getElementById("wc-base"),
        wcArrowsCount: document.getElementById("wc-arrows-count"),
        wcEff: document.getElementById("wc-eff"),
        wcTime: document.getElementById("wc-time"),
        wcSpeed: document.getElementById("wc-speed"),
        wcDist: document.getElementById("wc-dist"),
        wcComboBuff: document.getElementById("wc-combo-buff"),
        wcHighlights: document.getElementById("wc-highlights"),
        wcTotal: document.getElementById("wc-total"),
        wcHealNote: document.getElementById("wc-heal-note"),
        wcGold: document.getElementById("wc-gold"),
        btnUpAtk: document.getElementById("btn-up-atk"),
        shopAtkSub: document.getElementById("shop-atk-sub"),
        shopAtkCost: document.getElementById("shop-atk-cost"),
        btnUpShield: document.getElementById("btn-up-shield"),
        shopShieldSub: document.getElementById("shop-shield-sub"),
        shopShieldCost: document.getElementById("shop-shield-cost"),
        btnUpHeal: document.getElementById("btn-up-heal"),
        shopHealSub: document.getElementById("shop-heal-sub"),
        shopHealCost: document.getElementById("shop-heal-cost"),

        goRecordBadge: document.getElementById("go-record-badge"),
        goWave: document.getElementById("go-wave"),
        goScore: document.getElementById("go-score"),
        goKills: document.getElementById("go-kills"),
        goAccuracy: document.getElementById("go-accuracy"),
        goHeadshots: document.getElementById("go-headshots"),

        statHighScore: document.getElementById("stat-high-score"),
        statHighWave: document.getElementById("stat-high-wave"),
        statKills: document.getElementById("stat-kills"),
        statArrows: document.getElementById("stat-arrows"),
        statHeadshots: document.getElementById("stat-headshots"),
        statAccuracy: document.getElementById("stat-accuracy"),
        statBuffList: document.getElementById("stat-buff-list"),
        resetConfirmBox: document.getElementById("reset-confirm-box"),
        btnResetStats: document.getElementById("btn-reset-stats"),
      };
    }

    bindEvents() {
      window.addEventListener("resize", () => this.renderer.resize());

      // Keyboard shortcuts
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" || e.key.toLowerCase() === "p") {
          if (this.state === GAME_STATE.PLAYING) {
            this.pauseGame();
          } else if (this.state === GAME_STATE.PAUSED) {
            this.resumeGame();
          }
        }
        const buffKeyMap = {
          "1": 0,
          "2": 1,
          "3": 2,
          Digit1: 0,
          Digit2: 1,
          Digit3: 2,
          Numpad1: 0,
          Numpad2: 1,
          Numpad3: 2,
        };
        const buffSlot = buffKeyMap[e.key] ?? buffKeyMap[e.code];
        if (this.state === GAME_STATE.BUFF_SELECT && buffSlot !== undefined && !e.repeat) {
          e.preventDefault();
          this.chooseBuff(buffSlot);
          return;
        }
        if (["a", "d", "w", "ArrowUp", "ArrowLeft", "ArrowRight", "j", "J", "k", "K", "1", "2", "3"].includes(e.key)) {
          e.preventDefault();
        }
        if (this.endlessMode && this.player && ["a", "ArrowLeft"].includes(e.key)) this.player.facing = -1;
        if (this.endlessMode && this.player && ["d", "ArrowRight"].includes(e.key)) this.player.facing = 1;
        this.keysDown.add(e.key.toLowerCase());
        if (this.endlessMode && (e.key.toLowerCase() === "j") && this.state === GAME_STATE.PLAYING) {
          this.fireAtNearestEnemy();
        }
        if (
          this.endlessMode &&
          (e.key.toLowerCase() === "w" || e.key === "ArrowUp") &&
          this.state === GAME_STATE.PLAYING &&
          this.player
        ) {
          const mods = this.buffs.getModifiers();
          const maxJumps =
            2 + (mods.windWalkerLevel > 0 ? 1 + Math.floor((mods.windWalkerLevel - 1) / 2) : 0);
          if (this.player.jumpCount < maxJumps && !e.repeat) {
            this.player.velocityY = this.player.jumpCount === 0 ? -440 : -410;
            this.player.jumpCount += 1;
            this.player.grounded = false;
            if (this.player.jumpCount > 2) {
              this.spawnParticles(this.player.x, this.player.y, "#2dd4bf", 8, 120);
            }
          }
        }
      });
      window.addEventListener("keyup", (e) => this.keysDown.delete(e.key.toLowerCase()));
      window.addEventListener("blur", () => this.keysDown.clear());

      // Pointer Events for unified Mouse + Touch aiming
      this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
      window.addEventListener("pointermove", (e) => this.onPointerMove(e));
      window.addEventListener("pointerup", (e) => this.onPointerUp(e));
      window.addEventListener("pointercancel", (e) => this.cancelAim(e));

      // Menu & HUD buttons
      document.getElementById("btn-play").addEventListener("click", () => {
        this.audio.unlock();
        this.startNewGame();
      });
      document.getElementById("btn-endless").addEventListener("click", () => {
        this.audio.unlock();
        this.startNewGame(true);
      });
      document.getElementById("btn-menu-stats").addEventListener("click", () => this.openStats(GAME_STATE.MENU));
      document.getElementById("btn-pause").addEventListener("click", () => {
        if (this.state === GAME_STATE.PLAYING) this.pauseGame();
        else if (this.state === GAME_STATE.PAUSED) this.resumeGame();
      });
      document.getElementById("btn-sound").addEventListener("click", () => {
        this.audio.unlock();
        this.audio.toggleMute();
        this.updateSoundButton();
      });

      // Pause buttons
      document.getElementById("btn-resume").addEventListener("click", () => this.resumeGame());
      document.getElementById("btn-restart-pause").addEventListener("click", () => this.startNewGame(this.endlessMode));
      document.getElementById("btn-pause-stats").addEventListener("click", () => this.openStats(GAME_STATE.PAUSED));
      document.getElementById("btn-pause-menu").addEventListener("click", () => this.returnToMenu());

      // Wave Clear continue & Armory upgrades
      document.getElementById("btn-next-wave").addEventListener("click", () => this.proceedAfterWaveClear());
      this.dom.btnUpAtk.addEventListener("click", () => this.buyAttackUpgrade());
      this.dom.btnUpShield.addEventListener("click", () => this.buyTempShield());
      this.dom.btnUpHeal.addEventListener("click", () => this.buyPercentHeal());

      // Game Over buttons
      document.getElementById("btn-retry").addEventListener("click", () => this.startNewGame(this.endlessMode));
      document.getElementById("btn-go-stats").addEventListener("click", () => this.openStats(GAME_STATE.GAME_OVER));
      document.getElementById("btn-go-menu").addEventListener("click", () => this.returnToMenu());

      // Statistics buttons
      document.getElementById("btn-stats-back").addEventListener("click", () => {
        this.dom.resetConfirmBox.classList.add("hidden");
        this.dom.btnResetStats.classList.remove("hidden");
        this.showScreen(this.previousStateBeforeStats);
      });
      this.dom.btnResetStats.addEventListener("click", () => {
        this.dom.btnResetStats.classList.add("hidden");
        this.dom.resetConfirmBox.classList.remove("hidden");
      });
      document.getElementById("btn-reset-no").addEventListener("click", () => {
        this.dom.resetConfirmBox.classList.add("hidden");
        this.dom.btnResetStats.classList.remove("hidden");
      });
      document.getElementById("btn-reset-yes").addEventListener("click", () => {
        this.storage.reset();
        this.dom.resetConfirmBox.classList.add("hidden");
        this.dom.btnResetStats.classList.remove("hidden");
        this.populateStatsScreen();
        this.syncMenuStats();
        this.updateHUD();
      });
    }

    /* ================= STATE & SCREENS ================= */
    showScreen(targetState) {
      this.state = targetState;
      Object.entries(this.dom.screens).forEach(([key, el]) => {
        if (!el) return;
        el.classList.toggle("active", key === targetState);
      });
      if (targetState !== GAME_STATE.PLAYING) {
        this.cancelAim();
      }
    }

    updateSoundButton() {
      this.dom.soundIcon.textContent = this.audio.muted ? "🔇" : "🔊";
    }

    syncMenuStats() {
      this.dom.menuHighScore.textContent = this.storage.data.highScore.toLocaleString();
      this.dom.menuHighWave.textContent = this.storage.data.highestWave;
      this.dom.menuHeadshots.textContent = this.storage.data.totalHeadshots.toLocaleString();
      this.dom.hudBest.textContent = this.storage.data.highScore.toLocaleString();
    }

    openStats(returnState) {
      this.previousStateBeforeStats = returnState;
      this.populateStatsScreen();
      this.showScreen(GAME_STATE.STATS);
    }

    populateStatsScreen() {
      const d = this.storage.data;
      this.dom.statHighScore.textContent = d.highScore.toLocaleString();
      this.dom.statHighWave.textContent = d.highestWave;
      this.dom.statKills.textContent = d.totalKills.toLocaleString();
      this.dom.statArrows.textContent = d.totalArrowsFired.toLocaleString();
      this.dom.statHeadshots.textContent = d.totalHeadshots.toLocaleString();
      const acc = d.totalArrowsFired > 0 ? Math.round((d.totalHits / d.totalArrowsFired) * 100) : 0;
      this.dom.statAccuracy.textContent = `${acc}%`;

      this.dom.statBuffList.innerHTML = "";
      const entries = Object.entries(d.buffUsage).sort((a, b) => b[1] - a[1]);
      if (entries.length === 0) {
        this.dom.statBuffList.innerHTML = `<span class="buff-empty">Chưa có dữ liệu buff nào được sử dụng.</span>`;
      } else {
        entries.forEach(([id, count]) => {
          const def = BUFF_BY_ID[id];
          if (!def) return;
          const badge = document.createElement("div");
          badge.className = "stat-buff-badge";
          badge.innerHTML = `<span>${def.icon}</span><span>${def.name}</span><strong>×${count}</strong>`;
          this.dom.statBuffList.appendChild(badge);
        });
      }
    }

    returnToMenu() {
      this.syncMenuStats();
      this.dom.endlessXp.classList.add("hidden");
      this.showScreen(GAME_STATE.MENU);
    }

    pauseGame() {
      if (this.state !== GAME_STATE.PLAYING) return;
      this.showScreen(GAME_STATE.PAUSED);
    }

    resumeGame() {
      if (this.state !== GAME_STATE.PAUSED) return;
      this.lastFrameTime = performance.now();
      this.showScreen(GAME_STATE.PLAYING);
    }

    /* ================= GAME FLOW ================= */
    startNewGame(endlessMode = false) {
      this.endlessMode = endlessMode;
      this.wave = 1;
      this.gold = CONFIG.STARTING_GOLD;
      this.buffs.reset();
      this.score.resetRun();
      this.player = new Player(200, 480);
      this.player.grantShield(CONFIG.STARTING_SHIELD, CONFIG.SHIELD_DURATION);
      this.arrows = [];
      this.enemyProjectiles = [];
      this.supplyOrbs = [];
      this.volleyOutcomes.clear();
      this.particles = [];
      this.floatingTexts = [];
      this.shockwaves = [];
      this.shake = 0;
      this.endlessLevel = 1;
      this.endlessXp = 0;
      this.endlessSpawnTimer = 1.4;
      this.lastBossLevelSpawned = 0;
      this.activeBossId = null;
      this.guardianRegenAcc = 0;
      this.starfallCd = 0;
      this.shotCounter = 0;
      this.frostNovaHitCount = 0;
      this.keysDown.clear();
      this.pendingBuffOptions = null;
      this.dom.endlessXp.classList.toggle("hidden", !endlessMode);

      if (endlessMode) {
        this.terrainManager = new TerrainManager();
        this.terrainManager.ensureThrough(2600);
        this.platforms = this.terrainManager.segments.map(({ platform }) => platform);
        this.obstacles = [];
        this.enemies = [];
        this.player.x = 200;
        this.player.y = this.terrainManager.surfaceAt(this.player.x);
        this.player.grounded = true;
        this.waveTimer = 0;
        this.waveTransitionLock = false;
        this.score.resetWave();
        this.showWaveBanner(
          "SINH TỒN VÔ TẬN",
          `Khởi đầu: ${CONFIG.PLAYER_MAX_HP} HP • ${CONFIG.BASE_ARROW_DAMAGE} ATK • ${CONFIG.STARTING_SHIELD}🛡️ • ${CONFIG.STARTING_GOLD}🪙 • A/D chạy, W nhảy, Chuột trái bắn`
        );
        this.updateEndlessXpHud();
      } else {
        this.setupWave(1);
      }
      this.showScreen(GAME_STATE.PLAYING);
      this.renderBuffStrip();
      this.updateHUD();
    }

    setupWave(waveNum) {
      this.wave = waveNum;
      this.waveTimer = 0;
      this.waveTransitionLock = false;
      this.orbSpawnTimer = waveNum >= 2 ? randRange(5.5, 9.0) : 999;
      this.score.resetWave();
      this.arrows = [];
      this.enemyProjectiles = [];
      this.supplyOrbs = [];
      this.volleyOutcomes.clear();
      this.cancelAim();

      const arena = this.waveManager.generateArena(waveNum);
      this.platforms = arena.platforms;
      this.obstacles = arena.obstacles;
      this.enemies = arena.enemies;

      // Place player centered on randomized left platform
      const pp = arena.playerPlatform;
      this.player.x = pp.x + pp.w * 0.5;
      this.player.y = pp.y;
      this.player.aimAngle = -0.35;
      this.player.cooldownTimer = 0;

      // Apply Aegis Shield & Titan Heart buffs at wave start
      const mods = this.buffs.getModifiers();
      this.player.syncMaxHp(mods.ironWillLevel, mods.titanHeartLevel);
      if (mods.aegisLevel > 0) {
        const shieldAmt = this.player.grantShield(55 * mods.aegisLevel, CONFIG.SHIELD_DURATION, mods.holyWardLevel);
        this.spawnFloatingText(this.player.x, this.player.y - 94, `🛡️ +${shieldAmt} SHIELD`, "#38bdf8", 13);
      }

      const bossEntity = this.enemies.find((e) => e.isBossEntity());
      const enemyNames = [...new Set(this.enemies.map((e) => e.label))].join(" • ");
      const hpTag = arena.waveScale > 1.05 ? ` (HP ×${arena.waveScale.toFixed(1)})` : "";
      if (bossEntity && bossEntity.isApexBoss) {
        this.showWaveBanner(
          `🔥 WAVE ${waveNum} — APEX GRAND BOSS (5 SKILL)`,
          `Máu Boss ×${bossEntity.bossHpMult} • ${bossEntity.maxHp.toLocaleString()} HP!`
        );
      } else if (arena.bossKind === "boss") {
        this.showWaveBanner(
          `⚠️ WAVE ${waveNum} — BOSS LỚN (HP ×${bossEntity ? bossEntity.bossHpMult : 4})`,
          `${enemyNames}${hpTag}`
        );
      } else if (arena.bossKind === "miniboss") {
        this.showWaveBanner(
          `⚔️ WAVE ${waveNum} — BOSS BÉ (HP ×${bossEntity ? bossEntity.bossHpMult : 2})`,
          `${enemyNames}${hpTag}`
        );
      } else {
        this.showWaveBanner(`WAVE ${waveNum}`, `${this.enemies.length} Kẻ địch: ${enemyNames}${hpTag}`);
      }
      this.updateHUD();
    }

    updateEndlessPlayer(dt) {
      const moveLeft = this.keysDown.has("a") || this.keysDown.has("arrowleft");
      const moveRight = this.keysDown.has("d") || this.keysDown.has("arrowright");
      const mods = this.buffs.getModifiers();
      const speedMult = (1 + mods.windWalkerLevel * 0.18) * (this.player.chillTimer > 0 ? 0.75 : 1);
      this.player.velocityX = (Number(moveRight) - Number(moveLeft)) * 235 * speedMult;
      if (moveLeft !== moveRight) this.player.facing = moveLeft ? -1 : 1;
      this.player.x = Math.max(20, this.player.x + this.player.velocityX * dt);

      const oldY = this.player.y;
      this.player.velocityY += CONFIG.GRAVITY * dt;
      this.player.y += this.player.velocityY * dt;
      const groundY = this.terrainManager.surfaceAt(this.player.x);
      if (this.player.y >= groundY && this.player.velocityY >= 0) {
        this.player.y = groundY;
        this.player.velocityY = 0;
        this.player.grounded = true;
        this.player.jumpCount = 0;
      } else if (this.player.grounded && groundY < oldY) {
        this.player.y = groundY;
        this.player.velocityY = 0;
      } else {
        this.player.grounded = false;
      }

      if (!this.pointer.active && !this.mouseWorld && this.player.recoilTimer <= 0) {
        this.player.aimAngle = this.player.facing < 0 ? Math.PI : 0;
      }
      this.terrainManager.ensureThrough(this.player.x + 2600);
      this.terrainManager.discardBehind(this.player.x);
      this.platforms = this.terrainManager.segments.map(({ platform }) => platform);

      this.wave = this.endlessLevel;
      if (this.endlessLevel % 5 === 0 && this.lastBossLevelSpawned < this.endlessLevel) {
        this.spawnEndlessBoss(this.endlessLevel);
      }
      if (this.activeBossId !== null) {
        const bossAlive = this.enemies.some((e) => e.id === this.activeBossId && !e.dead);
        if (!bossAlive) this.activeBossId = null;
      }

      this.endlessSpawnTimer -= dt;
      const aliveCount = this.enemies.filter((enemy) => !enemy.dead).length;
      const aliveLimit = Math.min(CONFIG.MAX_ENEMIES_PER_SPAWN, 8 + this.wave * 3);
      if (this.endlessSpawnTimer <= 0 && aliveCount < aliveLimit) {
        this.spawnEndlessEnemies();
        this.endlessSpawnTimer = Math.max(0.7, 3.8 - this.wave * 0.1) + randRange(0, 0.8);
      }
      this.enemies = this.enemies.filter(
        (enemy) => enemy.isBossEntity() || enemy.x > this.player.x - 1450
      );
    }

    spawnEndlessEnemies() {
      const aliveCount = this.enemies.filter((enemy) => !enemy.dead).length;
      const remainingSlots = Math.max(0, CONFIG.MAX_ENEMIES_PER_SPAWN - aliveCount);
      if (remainingSlots <= 0) return;

      const maxBatch = Math.min(CONFIG.MAX_ENEMIES_PER_SPAWN, 4 + Math.floor((this.wave - 1) / 2));
      const batchSize = Math.min(remainingSlots, randInt(1, maxBatch));
      this.terrainManager.ensureThrough(this.player.x + 800 + batchSize * CONFIG.TERRAIN_SEGMENT_WIDTH);
      this.platforms = this.terrainManager.segments.map(({ platform }) => platform);
      for (let i = 0; i < batchSize; i++) {
        const spawnX = this.player.x + 540 + i * CONFIG.TERRAIN_SEGMENT_WIDTH;
        const segment = this.terrainManager.segmentAhead(spawnX);
        if (!segment) continue;

        const typeKey = this.waveManager.pickEnemyType(this.wave, i);
        const waveScale = (1 + (this.wave - 1) * 0.15) * Math.pow(1.065, Math.max(0, this.wave - 1));
        const enemy = new Enemy(
          this.waveManager.nextEnemyId++,
          ENEMY_TYPES[typeKey],
          segment.platform,
          waveScale,
          this.wave
        );
        enemy.x = clamp(
          spawnX + randRange(-36, 36),
          segment.platform.x + 28,
          segment.platform.x + segment.platform.w - 28
        );
        enemy.patrolDir = -1;
        this.enemies.push(enemy);
      }
    }

    spawnEndlessBoss(level) {
      this.lastBossLevelSpawned = level;
      const isBigBoss = level % 10 === 0;
      const typeKey = this.waveManager.pickBossType(level, isBigBoss);

      // Maintain strict <= 30 alive enemies cap even when spawning boss
      let alive = this.enemies.filter((enemy) => !enemy.dead);
      if (alive.length >= CONFIG.MAX_ENEMIES_PER_SPAWN) {
        const expendable = alive.find((e) => !e.isBossEntity());
        if (expendable) {
          this.enemies = this.enemies.filter((e) => e.id !== expendable.id);
        } else {
          return;
        }
      }

      const spawnX = this.player.x + 640;
      this.terrainManager.ensureThrough(spawnX + 300);
      this.platforms = this.terrainManager.segments.map(({ platform }) => platform);
      const segment = this.terrainManager.segmentAhead(spawnX);
      if (!segment) return;

      const waveScale = (1 + (level - 1) * 0.15) * Math.pow(1.065, Math.max(0, level - 1));
      const boss = new Enemy(
        this.waveManager.nextEnemyId++,
        ENEMY_TYPES[typeKey],
        segment.platform,
        waveScale,
        level
      );
      boss.x = spawnX;
      boss.y = this.terrainManager.surfaceAt(boss.x);
      boss.patrolDir = -1;
      this.enemies.push(boss);
      this.activeBossId = boss.id;
      this.updateEndlessXpHud();

      this.shake = Math.max(this.shake, boss.isApexBoss ? 14 : isBigBoss ? 10 : 6);
      this.showWaveBanner(
        boss.isApexBoss
          ? `🔥 LEVEL ${level} — APEX GRAND BOSS (5 SKILL)`
          : isBigBoss
            ? `⚠️ LEVEL ${level} — BOSS LỚN (HP ×${boss.bossHpMult})`
            : `⚔️ LEVEL ${level} — BOSS BÉ (HP ×${boss.bossHpMult})`,
        `${boss.label} (HP ×${boss.bossHpMult} = ${boss.maxHp.toLocaleString()})`
      );
    }

    getXpToNextLevel() {
      return 100 + (this.endlessLevel - 1) * 35;
    }

    addEndlessExperience(enemy) {
      const xpByType = {
        normal: 12,
        fast: 16,
        slayer: 18,
        armored: 22,
        tank: 30,
        elite: 45,
        miniboss: 95,
        melee_miniboss: 105,
        boss: 210,
        melee_boss: 230,
      };
      const goldRushLv = this.buffs.getLevel("goldrush");
      const expMult = 1 + goldRushLv * 0.35;
      const earned = Math.round((xpByType[enemy.type] || 12) * (1 + (this.endlessLevel - 1) * 0.2) * expMult);
      this.endlessXp += earned;
      this.spawnFloatingText(enemy.x, enemy.y - 36, `+${earned} XP`, "#c084fc", 13);
      this.updateEndlessXpHud();
    }

    updateEndlessXpHud() {
      if (!this.endlessMode) return;
      const required = this.getXpToNextLevel();
      this.dom.endlessLevel.textContent = `LV ${this.endlessLevel}`;
      this.dom.endlessXpText.textContent = `${this.endlessXp} / ${required} XP`;
      this.dom.endlessXpFill.style.width = `${clamp((this.endlessXp / required) * 100, 0, 100)}%`;
      this.dom.hudWave.textContent = `LV ${this.endlessLevel}`;
    }

    enforceEndlessHomingRule() {
      if (!this.endlessMode || this.endlessLevel < 5) return false;
      if (this.buffs.getLevel("homing") > 0) {
        this.buffs.remove("homing");
        this.renderBuffStrip();
        if (this.player) {
          this.spawnParticles(this.player.x, this.player.y - 42, "#f43f5e", 18, 170);
          this.spawnFloatingText(
            this.player.x,
            this.player.y - 98,
            "🚫 HOMING ARROW ĐÃ BỊ XÓA TỪ LV.5!",
            "#fda4af",
            15
          );
        }
        return true;
      }
      return false;
    }

    offerEndlessLevelUp() {
      if (!this.endlessMode || this.state !== GAME_STATE.PLAYING) return;
      this.enforceEndlessHomingRule();

      // Spawn milestone Mini Boss (Lv 5, 15...) or Grand Boss (Lv 10, 20...) without blocking level-up
      if (this.endlessLevel % 5 === 0 && this.lastBossLevelSpawned < this.endlessLevel) {
        this.spawnEndlessBoss(this.endlessLevel);
      }

      const required = this.getXpToNextLevel();
      if (this.endlessXp < required) return;

      this.endlessXp -= required;
      this.endlessLevel += 1;
      this.audio.playBuffSelect();
      const homingRemoved = this.enforceEndlessHomingRule();
      this.updateEndlessXpHud();

      if (this.endlessLevel === 2 && this.buffs.getLevel("homing") === 0) {
        this.buffs.add("homing");
        this.storage.recordBuff("homing");
        this.renderBuffStrip();
        this.spawnParticles(this.player.x, this.player.y - 42, "#c084fc", 24, 210);
        this.spawnFloatingText(this.player.x, this.player.y - 96, "HOMING ARROW Lv.1", "#c084fc", 16);
      }

      const excludeIds = this.endlessLevel >= 5 ? ["homing"] : [];
      const options = this.buffs.getEligibleOptions(3, excludeIds);
      if (options.length > 0) {
        this.renderBuffSelection(options);
        if (this.endlessLevel === 2) {
          this.dom.buffSubtitle.textContent =
            "Homing Arrow Lv.1 đã được cấp miễn phí! Ấn phím 1, 2 hoặc 3 để chọn thêm 1 buff.";
        } else if (homingRemoved || this.endlessLevel >= 5) {
          this.dom.buffSubtitle.textContent =
            `Lên cấp ${this.endlessLevel}! (Từ Lv.5+ Homing Arrow bị xóa bỏ) — Ấn phím 1, 2 hoặc 3 để chọn buff.`;
        } else {
          this.dom.buffSubtitle.textContent =
            `Lên cấp ${this.endlessLevel}! Chỉ có thể chọn buff bằng cách ấn phím 1, 2 hoặc 3.`;
        }
        this.showScreen(GAME_STATE.BUFF_SELECT);
      }
    }

    grantLevelAegisShield() {
      const mods = this.buffs.getModifiers();
      if (mods.aegisLevel === 0) return;
      const amount = this.player.grantShield(mods.aegisLevel * 55, CONFIG.SHIELD_DURATION, mods.holyWardLevel);
      this.audio.playShieldUp();
      this.spawnParticles(this.player.x, this.player.y - 36, "#38bdf8", 20, 180);
      this.spawnFloatingText(this.player.x, this.player.y - 92, `🛡️ +${amount} SHIELD`, "#7dd3fc", 16);
      this.updateHUD();
    }

    fireAtNearestEnemy(clickX = null, clickY = null) {
      if (!this.player || this.player.cooldownTimer > 0 || this.state !== GAME_STATE.PLAYING) return;
      const alive = this.enemies.filter((enemy) => !enemy.dead);
      let target = null;
      if (clickX !== null && clickY !== null) {
        target = alive.sort(
          (a, b) =>
            dist2(a.x, a.y - 36 * a.scale, clickX, clickY) -
            dist2(b.x, b.y - 36 * b.scale, clickX, clickY)
        )[0];
      } else {
        const direction = this.player.facing;
        const directional = alive.filter((enemy) => (enemy.x - this.player.x) * direction > 0);
        const pool = directional.length > 0 ? directional : alive;
        target = pool.sort((a, b) => Math.abs(a.x - this.player.x) - Math.abs(b.x - this.player.x))[0];
      }

      if (!target && clickX !== null && clickY !== null) {
        this.fireAtPoint(clickX, clickY);
        return;
      }

      const shoulder = { x: this.player.x + 4, y: this.player.y - 46 };
      if (this.endlessMode && target && Math.abs(target.x - this.player.x) > 4) {
        this.player.facing = target.x < this.player.x ? -1 : 1;
      }

      const mods = this.buffs.getModifiers();
      const speed = CONFIG.MAX_SPEED * mods.speedMult;
      const targetX = target ? target.x : this.player.x + this.player.facing * 600;
      const rawTargetY = target ? target.y - 42 * target.scale : shoulder.y - 70;
      const estTime = Math.hypot(targetX - shoulder.x, rawTargetY - shoulder.y) / speed;
      const leadTargetY = target ? rawTargetY - 0.35 * CONFIG.GRAVITY * estTime * estTime : rawTargetY;

      const angle = clamp(
        Math.atan2(leadTargetY - shoulder.y, targetX - shoulder.x),
        -Math.PI + 0.12,
        Math.PI - 0.12
      );
      this.player.aimAngle = angle;
      this.fireVolley({
        valid: true,
        angle,
        speed,
        powerRatio: 1,
        bowPos: this.player.getBowPos(),
        points: [],
      });
    }

    getEffectiveAttack() {
      if (!this.player) return CONFIG.BASE_ARROW_DAMAGE;
      const mods = this.buffs.getModifiers();
      const upgradeMult = Math.pow(1.25, this.player.attackUpgradeLevel);
      const endlessMastery = this.endlessMode ? 1 + (this.endlessLevel - 1) * 0.16 : 1;
      const titanBonus = 1 + mods.titanHeartLevel * 0.15;
      const goldStacks = Math.floor(this.gold / 200);
      const goldRushBonus = mods.goldRushLevel > 0 ? 1 + Math.min(2.0, goldStacks * 0.04 * mods.goldRushLevel) : 1;
      const furyPerStack = mods.comboFuryLevel > 0 ? 0.12 + mods.comboFuryLevel * 0.06 : 0;
      const furyMult = 1 + this.player.comboFuryStacks * furyPerStack;
      const aegisBonus =
        this.player.shield > 0 && mods.aegisLevel > 0 ? 1 + 0.15 + mods.aegisLevel * 0.1 : 1;
      const missingRatio = clamp(1 - this.player.hp / Math.max(1, this.player.maxHp), 0, 1);
      const berserkBonus =
        mods.berserkerLevel > 0 ? 1 + missingRatio * (0.45 + mods.berserkerLevel * 0.25) : 1;
      const surgeMult = this.player.attackSurgeTimer > 0 ? 1.45 : 1;
      return (
        CONFIG.BASE_ARROW_DAMAGE *
        upgradeMult *
        endlessMastery *
        titanBonus *
        goldRushBonus *
        mods.damageMult *
        furyMult *
        aegisBonus *
        berserkBonus *
        surgeMult
      );
    }

    getAtkUpgradeCost() {
      return 35 + (this.player ? this.player.attackUpgradeLevel : 0) * 25;
    }

    buyAttackUpgrade() {
      if (!this.player) return;
      const cost = this.getAtkUpgradeCost();
      if (this.gold < cost) return;
      this.gold -= cost;
      this.player.attackUpgradeLevel += 1;
      this.audio.playUpgrade();
      this.refreshArmoryShop();
      this.updateHUD();
    }

    buyTempShield() {
      if (!this.player) return;
      const cost = 30;
      if (this.gold < cost) return;
      this.gold -= cost;
      this.player.grantShield(45, CONFIG.SHIELD_DURATION, this.buffs.getLevel("holyward"));
      this.audio.playShieldUp();
      this.refreshArmoryShop();
      this.updateHUD();
    }

    buyPercentHeal() {
      if (!this.player || this.player.hp >= this.player.maxHp) return;
      const cost = 25;
      if (this.gold < cost) return;
      this.gold -= cost;
      const healed = this.player.healPercent(0.3);
      this.audio.playHeal();
      this.dom.wcHealNote.textContent = `Đã hồi +${healed} HP (30% Max HP)!`;
      this.refreshArmoryShop();
      this.updateHUD();
    }

    refreshArmoryShop() {
      if (!this.player) return;
      const atkCost = this.getAtkUpgradeCost();
      const shieldCost = 30;
      const healCost = 25;
      const healAmt = Math.max(1, Math.round(this.player.maxHp * 0.3));

      this.dom.wcGold.textContent = this.gold;
      this.dom.shopAtkSub.textContent = `+25% ATK nhân dồn (Lv.${this.player.attackUpgradeLevel})`;
      this.dom.shopAtkCost.textContent = `🪙 ${atkCost}`;
      this.dom.btnUpAtk.disabled = this.gold < atkCost;

      this.dom.shopShieldSub.textContent = `+45 Shield (${CONFIG.SHIELD_DURATION}s)`;
      this.dom.shopShieldCost.textContent = `🪙 ${shieldCost}`;
      this.dom.btnUpShield.disabled = this.gold < shieldCost;

      this.dom.shopHealSub.textContent =
        this.player.hp >= this.player.maxHp ? "HP đã đầy" : `+${healAmt} HP (30%)`;
      this.dom.shopHealCost.textContent = `🪙 ${healCost}`;
      this.dom.btnUpHeal.disabled = this.gold < healCost || this.player.hp >= this.player.maxHp;
    }

    showWaveBanner(title, sub) {
      clearTimeout(this.bannerTimeout);
      this.dom.waveBannerTitle.textContent = title;
      this.dom.waveBannerSub.textContent = sub;
      this.dom.waveBanner.classList.remove("hidden");
      this.bannerTimeout = setTimeout(() => {
        this.dom.waveBanner.classList.add("hidden");
      }, 2200);
    }

    /* ================= AIMING & PARABOLIC SHOOTING ================= */
    onPointerDown(e) {
      if (this.state !== GAME_STATE.PLAYING || !this.player || this.waveTransitionLock) return;
      if (e.button !== undefined && e.button !== 0) return;

      this.audio.unlock();
      const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);

      // Mouse: Press-and-shoot (bấm là bắn, không kéo thả)
      if (e.pointerType !== "touch") {
        this.mouseClient = { x: e.clientX, y: e.clientY };
        this.mouseWorld = worldPt;
        this.pointer.active = true;
        this.pointer.isMouse = true;
        this.pointer.id = e.pointerId;
        this.pointer.currX = worldPt.x;
        this.pointer.currY = worldPt.y;
        this.pointer.holdTime = 0;
        this.player.isDrawing = false;
        this.player.drawRatio = 0;

        if (this.player.cooldownTimer <= 0) {
          this.fireByClick(worldPt.x, worldPt.y);
        }
        this.updateMouseAimPreview();

        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if unsupported
        }
        return;
      }

      // Touch: Slingshot drag-to-aim or quick tap to shoot
      if (this.player.cooldownTimer > 0) return;

      this.pointer.active = true;
      this.pointer.isMouse = false;
      this.pointer.id = e.pointerId;
      this.pointer.startX = worldPt.x;
      this.pointer.startY = worldPt.y;
      this.pointer.currX = worldPt.x;
      this.pointer.currY = worldPt.y;
      this.pointer.holdTime = 0;
      this.aimPreview = null;
      this.player.isDrawing = true;
      this.player.drawRatio = 0;

      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if unsupported
      }
    }

    onPointerMove(e) {
      if (this.state !== GAME_STATE.PLAYING) {
        if (this.pointer.active) this.cancelAim();
        return;
      }

      if (e.pointerType !== "touch") {
        this.mouseClient = { x: e.clientX, y: e.clientY };
        const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
        this.mouseWorld = worldPt;
        if (this.pointer.active && this.pointer.isMouse && e.pointerId === this.pointer.id) {
          this.pointer.currX = worldPt.x;
          this.pointer.currY = worldPt.y;
        }
        this.updateMouseAimPreview();
        return;
      }

      if (!this.pointer.active || this.pointer.isMouse || e.pointerId !== this.pointer.id) return;
      const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
      this.pointer.currX = worldPt.x;
      this.pointer.currY = worldPt.y;
      this.recomputeAim();
    }

    onPointerUp(e) {
      if (!this.pointer.active || e.pointerId !== this.pointer.id) return;

      if (this.pointer.isMouse) {
        // Mouse already fired on press; releasing just stops hold-to-fire
        this.cancelAim(false);
        return;
      }

      this.recomputeAim();
      if (this.state === GAME_STATE.PLAYING && this.aimPreview && this.aimPreview.valid && this.player.cooldownTimer <= 0) {
        this.fireVolley(this.aimPreview);
      } else if (this.state === GAME_STATE.PLAYING && this.player.cooldownTimer <= 0) {
        const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
        this.fireByClick(worldPt.x, worldPt.y);
      }
      this.cancelAim();
    }

    getClickAimSolution(targetX, targetY) {
      const shoulder = { x: this.player.x, y: this.player.y - 46 };
      const mods = this.buffs.getModifiers();
      const speed = CONFIG.MAX_SPEED * mods.speedMult;
      const hasHoming = this.buffs.getLevel("homing") > 0;
      const alive = this.enemies.filter((enemy) => !enemy.dead);

      let angle;
      let targetEnemy = null;
      if (hasHoming && alive.length > 0) {
        targetEnemy = alive.sort(
          (a, b) =>
            dist2(a.x, a.y - 36 * a.scale, targetX, targetY) -
            dist2(b.x, b.y - 36 * b.scale, targetX, targetY)
        )[0];
        const rawTargetY = targetEnemy.y - 42 * targetEnemy.scale;
        const estTime = Math.hypot(targetEnemy.x - shoulder.x, rawTargetY - shoulder.y) / speed;
        const leadTargetY = rawTargetY - 0.35 * CONFIG.GRAVITY * estTime * estTime;
        angle = clamp(
          Math.atan2(leadTargetY - shoulder.y, targetEnemy.x - shoulder.x),
          -Math.PI + 0.12,
          Math.PI - 0.12
        );
      } else {
        angle = Math.atan2(targetY - shoulder.y, targetX - shoulder.x);
      }

      return { angle, speed, mods, targetEnemy };
    }

    updateMouseAimPreview() {
      if (!this.player || !this.mouseWorld || this.state !== GAME_STATE.PLAYING) return;
      if (this.pointer.active && !this.pointer.isMouse) return;

      const { angle, speed, targetEnemy } = this.getClickAimSolution(
        this.mouseWorld.x,
        this.mouseWorld.y
      );
      if (this.endlessMode && this.player.recoilTimer <= 0) {
        const refX = targetEnemy ? targetEnemy.x : this.mouseWorld.x;
        if (Math.abs(refX - this.player.x) > 4) {
          this.player.facing = refX < this.player.x ? -1 : 1;
        }
      }
      if (this.player.recoilTimer <= 0) {
        this.player.aimAngle = angle;
      }

      const bowPos = this.player.getBowPos();
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed;
      const points = [];
      let sx = bowPos.x;
      let sy = bowPos.y;
      let svx = vx;
      let svy = vy;
      const simDt = 1 / 60;
      for (let step = 1; step <= 42; step++) {
        svy += CONFIG.GRAVITY * simDt;
        sx += svx * simDt;
        sy += svy * simDt;
        if (step % 3 === 0) points.push({ x: sx, y: sy });
        const worldRightEdge = this.endlessMode ? this.player.x + CONFIG.WORLD_W : CONFIG.WORLD_W;
        if (sy > CONFIG.WORLD_H || sx > worldRightEdge) break;
      }

      this.aimPreview = {
        valid: true,
        isHover: true,
        angle,
        speed,
        powerRatio: 1,
        bowPos,
        points,
      };
    }

    fireByClick(targetX, targetY) {
      const hasHoming = this.buffs.getLevel("homing") > 0;
      const hasAliveEnemy = this.enemies.some((enemy) => !enemy.dead);
      if (hasHoming && hasAliveEnemy) {
        this.fireAtNearestEnemy(targetX, targetY);
      } else {
        this.fireAtPoint(targetX, targetY);
      }
    }

    fireAtPoint(targetX, targetY) {
      const shoulder = { x: this.player.x, y: this.player.y - 46 };
      if (this.endlessMode && Math.abs(targetX - this.player.x) > 4) {
        this.player.facing = targetX < this.player.x ? -1 : 1;
      }
      const angle = Math.atan2(targetY - shoulder.y, targetX - shoulder.x);
      this.player.aimAngle = angle;
      const mods = this.buffs.getModifiers();
      this.fireVolley({
        valid: true,
        angle,
        speed: CONFIG.MAX_SPEED * mods.speedMult,
        powerRatio: 1,
        bowPos: this.player.getBowPos(),
        points: [],
      });
    }

    cancelAim(clearPreview = true) {
      this.pointer.active = false;
      this.pointer.isMouse = false;
      this.pointer.id = null;
      if (clearPreview) {
        this.aimPreview = null;
      }
      if (this.player) {
        this.player.isDrawing = false;
        this.player.drawRatio = 0;
      }
    }

    recomputeAim() {
      if (!this.pointer.active || !this.player) return;

      const dx = this.pointer.startX - this.pointer.currX;
      const dy = this.pointer.startY - this.pointer.currY;
      const dist = Math.hypot(dx, dy);

      if (dist < CONFIG.MIN_PULL) {
        this.player.drawRatio = 0;
        this.aimPreview = { valid: false, points: [] };
        return;
      }

      const mods = this.buffs.getModifiers();
      const distRatio = clamp((dist - CONFIG.MIN_PULL) / (CONFIG.MAX_PULL - CONFIG.MIN_PULL), 0.08, 1);
      // Quick Draw reduces time needed to reach full tension
      const timeCharge = clamp(
        this.pointer.holdTime / (CONFIG.BASE_DRAW_CHARGE_TIME / mods.drawRateMult),
        0.25,
        1
      );
      const powerRatio = clamp(Math.min(distRatio, Math.max(distRatio * 0.72, timeCharge)), 0.08, 1);

      let angle = Math.atan2(dy, dx);
      angle = this.endlessMode
        ? clamp(angle, -Math.PI + 0.12, Math.PI - 0.12)
        : clamp(angle, -1.48, 1.32);

      this.player.aimAngle = angle;
      this.player.drawRatio = powerRatio;
      this.audio.playBowDrawTick(powerRatio);

      const speed = lerp(CONFIG.MIN_SPEED, CONFIG.MAX_SPEED, powerRatio) * mods.speedMult;
      const bowPos = this.player.getBowPos();
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed;

      // Exact parabolic trajectory preview using identical Gravity & initial velocity
      const points = [];
      let sx = bowPos.x;
      let sy = bowPos.y;
      let svx = vx;
      let svy = vy;
      const simDt = 1 / 60;
      const maxSteps = 54;
      for (let step = 1; step <= maxSteps; step++) {
        svy += CONFIG.GRAVITY * simDt;
        sx += svx * simDt;
        sy += svy * simDt;
        if (step % 3 === 0) {
          points.push({ x: sx, y: sy });
        }
        const worldRightEdge = this.endlessMode ? this.player.x + CONFIG.WORLD_W : CONFIG.WORLD_W;
        if (sy > CONFIG.WORLD_H || sx > worldRightEdge) break;
      }

      this.aimPreview = {
        valid: true,
        angle,
        speed,
        powerRatio,
        bowPos,
        points,
      };
    }

    fireVolley(preview) {
      const mods = this.buffs.getModifiers();
      this.shotCounter = (this.shotCounter || 0) + 1;
      const isOverclockShot = mods.overclockLevel > 0 && this.shotCounter % 5 === 0;
      const count = clamp(mods.arrowCount + (isOverclockShot ? 2 : 0), 1, 17);
      const maxFan = Math.min(0.46, Math.max(0, count - 1) * 0.055);
      const spreadStep = count > 1 ? maxFan / (count - 1) : 0;
      const volleyId = this.nextVolleyId++;

      const overclockMult = isOverclockShot ? 1 + 0.8 + mods.overclockLevel * 0.35 : 1;
      const baseDamage = this.getEffectiveAttack() * (0.55 + 0.45 * preview.powerRatio) * overclockMult;
      this.volleyOutcomes.set(volleyId, { remaining: count, hit: false });

      if (isOverclockShot) {
        this.spawnParticles(preview.bowPos.x, preview.bowPos.y, "#facc15", 14, 150);
        this.spawnFloatingText(this.player.x, this.player.y - 84, "⚡ SIÊU PHÁT BẮN!", "#facc15", 15);
      }

      for (let i = 0; i < count; i++) {
        const offsetIdx = i - (count - 1) * 0.5;
        const shotAngle = preview.angle + offsetIdx * spreadStep;
        const vx = Math.cos(shotAngle) * preview.speed;
        const vy = Math.sin(shotAngle) * preview.speed;

        this.arrows.push(
          new Arrow({
            x: preview.bowPos.x,
            y: preview.bowPos.y,
            vx,
            vy,
            damage: baseDamage,
            mods,
            volleyId,
            endlessMode: this.endlessMode,
            forceCrit: isOverclockShot,
          })
        );
      }

      // Phantom Barrage buff: chance to summon bonus spectral high-arc arrows
      if (
        mods.phantomLevel > 0 &&
        Math.random() < Math.min(0.85, 0.2 + mods.phantomLevel * 0.12)
      ) {
        const phantomCount = 1 + Math.floor(mods.phantomLevel / 3);
        for (let p = 0; p < phantomCount; p++) {
          const arcSpread = (p - (phantomCount - 1) * 0.5) * 0.12 - 0.14;
          const pAngle = preview.angle + arcSpread;
          this.arrows.push(
            new Arrow({
              x: preview.bowPos.x,
              y: preview.bowPos.y - 12,
              vx: Math.cos(pAngle) * preview.speed * 1.04,
              vy: Math.sin(pAngle) * preview.speed * 1.04,
              damage: baseDamage * 0.78,
              mods,
              volleyId: undefined,
              endlessMode: this.endlessMode,
              forceCrit: isOverclockShot,
            })
          );
        }
        this.spawnParticles(preview.bowPos.x, preview.bowPos.y - 8, "#c084fc", 7, 110);
      }

      const chillFactor = this.player.chillTimer > 0 ? 0.85 : 1;
      this.player.recoilTimer = 0.14;
      this.player.cooldownTimer =
        CONFIG.SHOT_COOLDOWN /
        Math.max(0.7, (mods.drawRateMult * mods.fireRateMult + mods.guardianLevel * 0.12) * 0.85 * chillFactor);
      this.spawnParticles(preview.bowPos.x, preview.bowPos.y, "#fde68a", 5, 85);
      this.score.registerShot(count);
      this.storage.recordArrow(count);
      this.audio.playBowRelease(preview.powerRatio);
      this.updateHUD();
    }

    /* ================= MAIN LOOP ================= */
    loop(now) {
      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const dt = Math.min(rawDt, 0.045);

      if (this.state === GAME_STATE.PLAYING) {
        this.elapsedTime += dt;
        this.updatePlaying(dt);
      } else {
        // Keep ambient visuals gentle even on overlays
        this.elapsedTime += dt * 0.4;
      }

      const cameraX = this.endlessMode && this.player ? Math.max(0, this.player.x - 310) : 0;
      this.renderer.cameraX = cameraX;
      this.renderer.render(
        {
          player: this.player,
          platforms: this.platforms,
          obstacles: this.obstacles,
          enemies: this.enemies,
          arrows: this.arrows,
          enemyProjectiles: this.enemyProjectiles,
          supplyOrbs: this.supplyOrbs,
          particles: this.particles,
          floatingTexts: this.floatingTexts,
          shockwaves: this.shockwaves,
          shake: this.shake,
          cameraX,
          endlessMode: this.endlessMode,
          mods: this.buffs.getModifiers(),
          aimPreview: this.state === GAME_STATE.PLAYING ? this.aimPreview : null,
          dragInfo:
            this.state === GAME_STATE.PLAYING && this.pointer.active && !this.pointer.isMouse
              ? {
                startX: this.pointer.startX,
                startY: this.pointer.startY,
                currX: this.pointer.currX,
                currY: this.pointer.currY,
              }
              : null,
        },
        this.elapsedTime
      );
      requestAnimationFrame((ts) => this.loop(ts));
    }

    updatePlaying(dt) {
      if (!this.waveTransitionLock) {
        this.waveTimer += dt;
      }

      if (this.mouseClient) {
        this.mouseWorld = this.renderer.screenToWorld(this.mouseClient.x, this.mouseClient.y);
      }

      if (this.pointer.active && !this.pointer.isMouse) {
        this.pointer.holdTime += dt;
        this.recomputeAim();
      } else if (this.pointer.active && this.pointer.isMouse && this.mouseWorld) {
        this.pointer.currX = this.mouseWorld.x;
        this.pointer.currY = this.mouseWorld.y;
      }

      if (this.shake > 0) {
        this.shake = Math.max(0, this.shake - dt * 28);
      }

      this.player.update(dt);
      if (this.player.vortexTimer > 0) {
        const pull = this.player.vortexDir * 85 * dt;
        if (this.endlessMode) {
          this.player.x = Math.max(20, this.player.x + pull);
        } else {
          const playerPlat = this.platforms.find((p) => p.kind === "player");
          if (playerPlat) {
            this.player.x = clamp(this.player.x + pull, playerPlat.x + 18, playerPlat.x + playerPlat.w - 18);
          }
        }
      }
      if (this.endlessMode) this.updateEndlessPlayer(dt);

      if (
        this.pointer.active &&
        this.pointer.isMouse &&
        this.player.cooldownTimer <= 0 &&
        !this.waveTransitionLock
      ) {
        this.fireByClick(this.pointer.currX, this.pointer.currY);
      }

      if (this.mouseWorld && (!this.pointer.active || this.pointer.isMouse)) {
        this.updateMouseAimPreview();
      }

      if (this.starfallCd > 0) this.starfallCd = Math.max(0, this.starfallCd - dt);

      const activeMods = this.buffs.getModifiers();
      if (activeMods.guardianLevel > 0) {
        this.guardianRegenAcc += dt;
        if (this.guardianRegenAcc >= 3.0) {
          this.guardianRegenAcc = 0;
          const maxGuardShield = 45 + activeMods.guardianLevel * 35;
          if (this.player.shield < maxGuardShield) {
            const gain = Math.min(maxGuardShield - this.player.shield, 4 + activeMods.guardianLevel * 3);
            const actualGain = this.player.grantShield(gain, CONFIG.SHIELD_DURATION, activeMods.holyWardLevel);
            this.spawnParticles(this.player.x, this.player.y - 36, "#60a5fa", 7, 95);
            this.spawnFloatingText(this.player.x, this.player.y - 90, `🛡️ +${actualGain}`, "#60a5fa", 12);
          }
        }
      }

      if (activeMods.titanHeartLevel > 0 && this.player.hp < this.player.maxHp) {
        this.player.titanRegenAcc += dt;
        if (this.player.titanRegenAcc >= 5.0) {
          this.player.titanRegenAcc -= 5.0;
          const healed = this.player.healPercent(0.02 + activeMods.titanHeartLevel * 0.01);
          if (healed > 0) {
            this.spawnParticles(this.player.x, this.player.y - 36, "#f43f5e", 8, 110);
            this.spawnFloatingText(this.player.x, this.player.y - 82, `❤️‍🔥 +${healed}`, "#fb7185", 13);
          }
        }
      }

      // Flame Weapon DoT burning on player (non-lethal or full damage reduced by DR/shield)
      if (this.player.burnTimer > 0) {
        this.player.burnTimer = Math.max(0, this.player.burnTimer - dt);
        this.player.burnTickAcc += dt;
        if (this.player.burnTickAcc >= 0.8) {
          this.player.burnTickAcc -= 0.8;
          this.applyDamageToPlayer(4, "🔥 CHÁY");
        }
      }

      // Update enemies
      const enemyCallbacks = {
        onDodge: (enemy) => {
          const isShadow = enemy.buffSet && enemy.buffSet.has("shadow_cloak");
          this.spawnParticles(enemy.x, enemy.y - 34, isShadow ? "#a78bfa" : "#22d3ee", 10, 140);
          this.spawnFloatingText(
            enemy.x,
            enemy.y - 76,
            isShadow ? "🌑 ẢO ẢNH!" : "DODGE!",
            isShadow ? "#c4b5fd" : "#22d3ee",
            13
          );
        },
        onOvercharge: (enemy) => {
          this.shockwaves.push({
            x: enemy.x,
            y: enemy.y - 36 * enemy.scale,
            radius: 110 * enemy.scale,
            age: 0,
            maxAge: 0.35,
            color: "#facc15",
          });
          this.spawnParticles(enemy.x, enemy.y - 36 * enemy.scale, "#facc15", 18, 190);
          this.spawnFloatingText(enemy.x, enemy.y - 96 * enemy.scale, "⚡ QUÁ TẢI!", "#fde047", 15);
        },
        onEnemyFire: (enemy, player) => this.spawnEnemyProjectile(enemy, player),
        onMeleeAttack: (enemy, player) => this.handleEnemyMeleeAttack(enemy, player),
        onStatusDamage: (enemy, dmg, color, kind) => {
          if (enemy.dead) return;
          this.applyDamageToEnemy(enemy, dmg, {
            isHeadshot: false,
            isCrit: false,
            bypassArmor: kind === "poison",
            color,
            fromStatus: true,
          });
        },
        onBossEnrage: (boss) => this.handleBossEnrage(boss),
        onBossShieldRegen: (boss) => {
          this.audio.playArmorClang();
          this.spawnParticles(boss.x, boss.y - 42, "#fde047", 20, 190);
          this.spawnFloatingText(boss.x, boss.y - 110, "🛡️ HỒI KHIÊN!", "#fde047", 15);
        },
        onBossSkill: (boss, skill, player) => this.handleBossSkill(boss, skill, player),
      };

      const terrainRef = this.endlessMode ? this.terrainManager : null;
      for (let i = 0; i < this.enemies.length; i++) {
        this.enemies[i].update(dt, this.player, this.arrows, enemyCallbacks, terrainRef);
      }

      // Spawn & update Supply Orbs in sky (Wave 2+)
      if (!this.waveTransitionLock && this.wave >= 2) {
        this.orbSpawnTimer -= dt;
        if (this.orbSpawnTimer <= 0 && this.supplyOrbs.length < 1) {
          const kinds = ["shield", "heal", "attack"];
          const pick = kinds[Math.floor(Math.random() * kinds.length)];
          this.supplyOrbs.push(new SupplyOrb(pick, this.endlessMode ? this.player.x : 640));
          this.orbSpawnTimer = randRange(9.5, 13.5);
        }
      }
      for (let i = 0; i < this.supplyOrbs.length; i++) {
        this.supplyOrbs[i].update(dt);
      }
      this.supplyOrbs = this.supplyOrbs.filter((o) => !o.remove);

      // Update player arrows & check collisions
      for (let i = 0; i < this.arrows.length; i++) {
        const arrow = this.arrows[i];
        const wasDone = arrow.stuck || arrow.remove;
        arrow.update(dt, this.enemies);
        if (!arrow.stuck && !arrow.remove) {
          this.handleArrowCollisions(arrow);
        }
        const isDoneNow = arrow.stuck || arrow.remove;
        if (!wasDone && isDoneNow && arrow.volleyId !== undefined) {
          this.finalizeArrowOutcome(arrow.volleyId);
        }
      }

      // Update enemy projectiles (including mid-air split orbs) & check collisions with player/world
      for (let i = 0; i < this.enemyProjectiles.length; i++) {
        const proj = this.enemyProjectiles[i];
        proj.update(dt);
        if (!proj.remove && proj.kind === "split_orb" && !proj.hasSplit && proj.age >= proj.splitTime) {
          proj.hasSplit = true;
          proj.remove = true;
          this.spawnParticles(proj.x, proj.y, "#ec4899", 12, 160);
          [-1, 1].forEach((s) => {
            const child = new EnemyProjectile({
              x: proj.x,
              y: proj.y,
              vx: proj.vx + s * 65,
              vy: proj.vy - 90 + s * 45,
              damage: Math.max(8, Math.round(proj.damage * 0.72)),
              color: "#fbcfe8",
              radius: 5,
              kind: "arrow",
              endlessMode: proj.endlessMode,
            });
            child.ownerId = proj.ownerId;
            child.chillOnHit = proj.chillOnHit;
            child.flameOnHit = proj.flameOnHit;
            child.heavyImpact = proj.heavyImpact;
            child.gravityShot = proj.gravityShot;
            this.enemyProjectiles.push(child);
          });
          continue;
        }
        if (!proj.remove) {
          this.handleEnemyProjectileCollisions(proj);
        }
      }

      // Update particles, shockwaves, floating texts
      this.updateEffects(dt);

      // Cleanup expired arrows, projectiles, dead enemies after death anim
      this.arrows = this.arrows.filter((a) => !a.remove);
      this.enemyProjectiles = this.enemyProjectiles.filter((p) => !p.remove);
      this.enemies = this.enemies.filter((e) => !(e.dead && e.deathTimer >= 0.45));

      this.updateHUD();

      if (this.endlessMode) {
        this.offerEndlessLevelUp();
        return;
      }

      // Check Wave Clear (only when ALL enemies are dead)
      const aliveCount = this.enemies.filter((e) => !e.dead).length;
      if (aliveCount === 0 && !this.waveTransitionLock) {
        this.triggerWaveClear();
      }
    }

    finalizeArrowOutcome(volleyId) {
      const outcome = this.volleyOutcomes.get(volleyId);
      if (!outcome) return;
      outcome.remaining -= 1;
      if (outcome.remaining <= 0) {
        this.volleyOutcomes.delete(volleyId);
        if (this.buffs.getLevel("combofury") > 0) {
          if (outcome.hit) {
            this.player.comboFuryStacks = Math.min(8, this.player.comboFuryStacks + 1);
          } else {
            this.player.comboFuryStacks = Math.max(0, this.player.comboFuryStacks - 2);
          }
        }
      }
    }

    /* ================= COLLISION & COMBAT RESOLUTION ================= */
    handleArrowCollisions(arrow) {
      const x1 = arrow.prevX;
      const y1 = arrow.prevY;
      const x2 = arrow.x;
      const y2 = arrow.y;

      // Check Supply Orbs first (arrows pierce through orbs without stopping)
      for (let i = 0; i < this.supplyOrbs.length; i++) {
        const orb = this.supplyOrbs[i];
        if (orb.remove) continue;
        const tOrb = CollisionSystem.segmentIntersectsCircle(x1, y1, x2, y2, orb.x, orb.y, orb.radius + 4);
        if (tOrb !== null) {
          orb.remove = true;
          const outcome = this.volleyOutcomes.get(arrow.volleyId);
          if (outcome) outcome.hit = true;
          this.collectSupplyOrb(orb);
        }
      }

      // Gather earliest hit along trajectory segment
      let earliestEnv = null;

      for (let i = 0; i < this.obstacles.length; i++) {
        const obs = this.obstacles[i];
        const t = CollisionSystem.segmentIntersectsRect(x1, y1, x2, y2, obs.x, obs.y, obs.w, obs.h);
        if (t !== null && (!earliestEnv || t < earliestEnv.t)) {
          earliestEnv = { t, kind: "obstacle", rect: obs };
        }
      }

      for (let i = 0; i < this.platforms.length; i++) {
        const plat = this.platforms[i];
        const t = CollisionSystem.segmentIntersectsRect(x1, y1, x2, y2, plat.x, plat.y, plat.w, plat.h);
        if (t !== null && (!earliestEnv || t < earliestEnv.t)) {
          earliestEnv = { t, kind: "platform", rect: plat };
        }
      }

      // Find earliest living un-hit enemy hit
      let bestEnemyHit = null;
      for (let i = 0; i < this.enemies.length; i++) {
        const enemy = this.enemies[i];
        if (enemy.dead || arrow.hitIds.has(enemy.id)) continue;

        const hb = enemy.getHitboxes();
        const tHead = CollisionSystem.segmentIntersectsCircle(
          x1,
          y1,
          x2,
          y2,
          hb.head.cx,
          hb.head.cy,
          hb.head.r
        );
        const tBody = CollisionSystem.segmentIntersectsRect(
          x1,
          y1,
          x2,
          y2,
          hb.body.x,
          hb.body.y,
          hb.body.w,
          hb.body.h
        );

        let tHit = null;
        let isHeadshot = false;
        if (tHead !== null && (tBody === null || tHead <= tBody + 0.08)) {
          tHit = tHead;
          isHeadshot = true;
        } else if (tBody !== null) {
          tHit = tBody;
        }

        if (tHit !== null && (!earliestEnv || tHit < earliestEnv.t)) {
          if (!bestEnemyHit || tHit < bestEnemyHit.t) {
            bestEnemyHit = { enemy, t: tHit, isHeadshot };
          }
        }
      }

      if (bestEnemyHit) {
        const { enemy, t, isHeadshot } = bestEnemyHit;
        const hitX = lerp(x1, x2, t);
        const hitY = lerp(y1, y2, t);
        arrow.hitIds.add(enemy.id);
        const outcome = this.volleyOutcomes.get(arrow.volleyId);
        if (outcome) outcome.hit = true;

        this.resolveEnemyHit(arrow, enemy, hitX, hitY, isHeadshot);

        if (arrow.remainingPierces > 0) {
          arrow.remainingPierces -= 1;
          arrow.pierceIndex += 1;
          arrow.damage *= 1.12;
          if (!earliestEnv) return;
        } else {
          arrow.remove = true;
          return;
        }
      }

      if (earliestEnv) {
        const hitX = lerp(x1, x2, earliestEnv.t);
        const hitY = lerp(y1, y2, earliestEnv.t);
        if (arrow.remainingRicochets > 0) {
          arrow.remainingRicochets -= 1;
          arrow.hitIds.clear();
          arrow.damage *= 1.15;
          const r = earliestEnv.rect;
          const fromSide =
            r &&
            (Math.abs(hitX - r.x) < 9 || Math.abs(hitX - (r.x + r.w)) < 9) &&
            hitY > r.y + 4 &&
            hitY < r.y + r.h - 4;
          if (fromSide) {
            arrow.vx = -arrow.vx * 0.88;
            arrow.x = hitX + (arrow.vx > 0 ? 5 : -5);
            arrow.y = hitY;
          } else {
            arrow.vy = -Math.max(200, Math.abs(arrow.vy) * 0.84);
            arrow.x = hitX;
            arrow.y = hitY - 4;
          }
          arrow.prevX = arrow.x;
          arrow.prevY = arrow.y;
          arrow.angle = Math.atan2(arrow.vy, arrow.vx);
          this.spawnImpactEffect(hitX, hitY, "#38bdf8");
          return;
        }
        arrow.x = hitX;
        arrow.y = hitY;
        arrow.stuck = true;
        this.spawnImpactEffect(hitX, hitY, "#cbd5e1");
        if (arrow.mods.explosiveLevel > 0) {
          this.triggerExplosion(hitX, hitY, arrow.mods.explosiveLevel, arrow.volleyId);
          arrow.remove = true;
        }
        return;
      }

      // Safety guard: never allow arrows to travel below endless terrain surface
      if (this.endlessMode) {
        const surfY = this.terrainManager.surfaceAt(arrow.x);
        if (arrow.y >= surfY) {
          if (arrow.remainingRicochets > 0) {
            arrow.remainingRicochets -= 1;
            arrow.hitIds.clear();
            arrow.damage *= 1.15;
            arrow.vy = -Math.max(220, Math.abs(arrow.vy) * 0.84);
            arrow.y = surfY - 4;
            arrow.prevX = arrow.x;
            arrow.prevY = arrow.y;
            arrow.angle = Math.atan2(arrow.vy, arrow.vx);
            this.spawnImpactEffect(arrow.x, surfY, "#38bdf8");
            return;
          }
          arrow.y = surfY;
          arrow.stuck = true;
          this.spawnImpactEffect(arrow.x, surfY, "#cbd5e1");
          if (arrow.mods.explosiveLevel > 0) {
            this.triggerExplosion(arrow.x, surfY, arrow.mods.explosiveLevel, arrow.volleyId);
            arrow.remove = true;
          }
        }
      }
    }

    resolveEnemyHit(arrow, enemy, hitX, hitY, isHeadshot) {
      const mods = arrow.mods;
      const isCrit = Boolean(arrow.forceCrit) || Math.random() < mods.critChance;
      const distance = Math.hypot(hitX - arrow.startX, hitY - arrow.startY);
      const effectiveAtk = this.getEffectiveAttack();

      let dmg = arrow.damage;
      if (mods.homingLevel > 0) {
        dmg *= 1 + mods.homingLevel * 0.15;
      }
      if (mods.longRangeLevel > 0) {
        const rangeRatio = clamp(distance / 800, 0, 1);
        dmg *= 1 + rangeRatio * (0.18 + mods.longRangeLevel * 0.12);
      }
      if (mods.sniperStanceLevel > 0) {
        const sniperRatio = clamp(distance / 850, 0, 1);
        dmg *= 1 + sniperRatio * (0.35 + mods.sniperStanceLevel * 0.18);
      }

      // Elemental upfront burst scales directly with % Effective ATK
      if (mods.fireLevel > 0) dmg += effectiveAtk * (0.3 + mods.fireLevel * 0.2);
      if (mods.iceLevel > 0) dmg += effectiveAtk * (0.24 + mods.iceLevel * 0.14);

      if (isHeadshot) {
        dmg *= CONFIG.HEADSHOT_MULT;
        if (mods.headhunterLevel > 0) {
          dmg *= 1 + mods.headhunterLevel * 0.35;
        }
      }
      if (isCrit) dmg *= mods.critMult;

      // Sunder Arrow: shreds permanent armor and boosts damage against armored or shielded foes
      if (mods.sunderLevel > 0) {
        if (enemy.armor > 0 || enemy.eliteShield > 0) {
          dmg *= 1 + 0.45 + mods.sunderLevel * 0.25;
        }
        if (enemy.armor > 0) {
          enemy.armor = Math.max(0, enemy.armor - 0.15);
        }
      }

      // Reaper's Mark: scales with target's missing HP
      if (mods.reaperLevel > 0) {
        const missing = clamp(1 - enemy.hp / Math.max(1, enemy.maxHp), 0, 1);
        const capBonus = enemy.isBossEntity()
          ? 0.15 + mods.reaperLevel * 0.08
          : 0.2 + mods.reaperLevel * 0.12;
        dmg *= 1 + missing * capBonus;
        if (enemy.isBossEntity() && enemy.hp <= enemy.maxHp * 0.2) {
          dmg *= 1.5;
        }
      }

      // Ice Shatter / Fragile amplification on chilled/frozen targets
      if (enemy.chill && enemy.chill.fragileBonus > 0) {
        dmg *= 1 + enemy.chill.fragileBonus;
      }

      // Bloodlust Execution bonus against wounded targets (< 45% HP)
      if (mods.lifestealLevel > 0 && enemy.hp <= enemy.maxHp * 0.45) {
        dmg *= 1 + 0.2 + mods.lifestealLevel * 0.12;
      }

      const hasBuffs =
        mods.fireLevel + mods.iceLevel + mods.poisonLevel + mods.explosiveLevel + mods.pierceCount > 0;

      // Record hit & accuracy stats
      this.storage.recordHit(isHeadshot);
      const hitPopups = this.score.registerHit({
        isHeadshot,
        distance,
        pierceIndex: arrow.pierceIndex,
        volleyId: arrow.volleyId,
        hasBuffs,
      });

      this.audio.playHit(isHeadshot);
      if (enemy.armor > 0 && !isHeadshot && !isCrit) {
        this.audio.playArmorClang();
      }

      // Apply elemental statuses BEFORE checking death/explosive (scales with % ATK & % Enemy Max HP, with Boss resilience)
      const isBossTarget = enemy.isBossEntity();
      if (mods.fireLevel > 0) {
        const fireAtkDps = effectiveAtk * (0.25 + mods.fireLevel * 0.15);
        const rawFireHpDps = enemy.maxHp * (0.012 + mods.fireLevel * 0.006);
        const fireHpDps = isBossTarget
          ? Math.min(rawFireHpDps, enemy.maxHp * 0.008, effectiveAtk * 3.5)
          : rawFireHpDps;
        enemy.burn = { dps: fireAtkDps + fireHpDps, timer: 3.5, tickAcc: 0 };
        this.audio.playElemental("fire");
        this.spawnParticles(hitX, hitY, "#fb923c", 10, 150);
      }
      if (mods.iceLevel > 0) {
        const rawSlow = clamp(0.35 + mods.iceLevel * 0.1, 0.35, 0.85);
        const slow = isBossTarget ? Math.min(0.45, rawSlow) : rawSlow;
        const fragileBonus = 0.15 + mods.iceLevel * 0.1;
        const ironBodyMult = enemy.buffSet && enemy.buffSet.has("iron_body") ? 0.4 : 1;
        enemy.chill = { slow, fragileBonus, timer: 3.8 * ironBodyMult };
        if (
          enemy.freezeImmunityTimer <= 0 &&
          Math.random() < Math.min(0.75, 0.22 + mods.iceLevel * 0.1)
        ) {
          enemy.frozenTimer = (isBossTarget ? 0.55 : 1.8) * ironBodyMult;
          if (isBossTarget) enemy.freezeImmunityTimer = 4.2;
          this.spawnFloatingText(enemy.x, enemy.y - 84, "FROZEN!", "#7dd3fc", 13);
        }
        this.audio.playElemental("ice");
        this.spawnParticles(hitX, hitY, "#7dd3fc", 10, 140);
      }
      if (mods.poisonLevel > 0) {
        const poisonAtkDps = effectiveAtk * (0.2 + mods.poisonLevel * 0.12);
        const rawPoisonHpDps = enemy.maxHp * (0.008 + mods.poisonLevel * 0.0045);
        const poisonHpDps = isBossTarget
          ? Math.min(rawPoisonHpDps, enemy.maxHp * 0.006, effectiveAtk * 2.5)
          : rawPoisonHpDps;
        const addDps = poisonAtkDps + poisonHpDps;
        const maxStacks = isBossTarget ? 5 : 8;
        if (enemy.poison) {
          enemy.poison.stacks = Math.min(maxStacks, (enemy.poison.stacks || 1) + 1);
          enemy.poison.dps = Math.min(addDps * maxStacks, enemy.poison.dps + addDps * 0.85);
          enemy.poison.timer = 4.5;
        } else {
          enemy.poison = { dps: addDps, stacks: 1, timer: 4.5, tickAcc: 0 };
        }
        enemy.armor = Math.max(0, enemy.armor - (isBossTarget ? 0.02 : 0.08));
        this.audio.playElemental("poison");
        this.spawnParticles(hitX, hitY, "#4ade80", 9, 130);
      }

      // Impact particles + Screen shake on Headshot/Crit
      this.spawnParticles(
        hitX,
        hitY,
        isHeadshot ? "#fbbf24" : enemy.color,
        isHeadshot ? 18 : 10,
        isHeadshot ? 210 : 140
      );
      this.spawnImpactEffect(
        hitX,
        hitY,
        isHeadshot ? "#fbbf24" : isCrit ? "#fb7185" : "#f8fafc",
        isHeadshot || isCrit
      );
      if (isHeadshot || isCrit) {
        this.shake = Math.max(this.shake, isHeadshot ? 6.5 : 4.5);
      }

      const finalHitDamage = Math.round(dmg);
      this.applyDamageToEnemy(enemy, finalHitDamage, {
        isHeadshot,
        isCrit,
        isOverCrit: isCrit && mods.overCrit,
        bypassArmor: isCrit || mods.pierceCount > 0,
        volleyId: arrow.volleyId,
        color: isHeadshot ? "#fbbf24" : isCrit ? "#fb7185" : "#f8fafc",
      });

      // Display score popups stacked above enemy
      hitPopups.forEach((p, idx) => {
        this.spawnFloatingText(hitX, hitY - 24 - idx * 20, p.text, p.color, 13);
      });

      // Berserker Battle Fury low-HP lifesteal on arrow hit
      if (mods.berserkerLevel > 0 && this.player.hp <= this.player.maxHp * 0.45) {
        const healed = this.player.healPercent(0.015 + mods.berserkerLevel * 0.01);
        if (healed > 0) {
          this.spawnParticles(this.player.x, this.player.y - 36, "#fb7185", 6, 100);
          this.spawnFloatingText(this.player.x, this.player.y - 78, `+${healed} HP`, "#fb7185", 12);
        }
      }

      // Chain Lightning arcs across nearby enemies
      if (mods.chainLightningLevel > 0) {
        const chainTargets = this.enemies
          .filter((e) => !e.dead && e.id !== enemy.id && Math.hypot(e.x - hitX, e.y - 36 * e.scale - hitY) <= 380)
          .sort(
            (a, b) =>
              Math.hypot(a.x - hitX, a.y - 36 * a.scale - hitY) -
              Math.hypot(b.x - hitX, b.y - 36 * b.scale - hitY)
          )
          .slice(0, 1 + mods.chainLightningLevel);
        const arcDmg = Math.max(1, Math.round(finalHitDamage * (0.35 + mods.chainLightningLevel * 0.14)));
        chainTargets.forEach((target) => {
          const tx = target.x;
          const ty = target.y - 36 * target.scale;
          for (let s = 1; s <= 4; s++) {
            this.spawnParticles(lerp(hitX, tx, s / 5), lerp(hitY, ty, s / 5), "#60a5fa", 2, 65);
          }
          this.applyDamageToEnemy(target, arcDmg, {
            isHeadshot: false,
            isCrit: false,
            isAoe: true,
            bypassArmor: true,
            volleyId: arrow.volleyId,
            color: "#60a5fa",
          });
        });
      }

      // Shockwave buff: seismic impact stun & AoE knockback
      if (mods.shockwaveLevel > 0) {
        const swDmg = Math.max(1, Math.round(effectiveAtk * (0.45 + mods.shockwaveLevel * 0.2)));
        this.shockwaves.push({ x: hitX, y: hitY, radius: 145, age: 0, maxAge: 0.3, color: "#fb923c" });
        if (!enemy.dead) {
          enemy.isCharging = false;
          enemy.aimCharge = 0;
          enemy.attackCooldown += 0.4;
          if (this.endlessMode) enemy.x += (enemy.x >= this.player.x ? 1 : -1) * 18;
        }
        this.enemies.forEach((e) => {
          if (!e.dead && Math.hypot(e.x - hitX, e.y - 36 * e.scale - hitY) <= 145) {
            this.applyDamageToEnemy(e, swDmg, {
              isHeadshot: false,
              isCrit: false,
              isAoe: true,
              bypassArmor: true,
              volleyId: arrow.volleyId,
              color: "#fb923c",
            });
          }
        });
      }

      // Frost Nova buff: triggers every 4 hits
      if (mods.frostNovaLevel > 0) {
        this.frostNovaHitCount = (this.frostNovaHitCount || 0) + 1;
        if (this.frostNovaHitCount >= 4) {
          this.frostNovaHitCount = 0;
          this.triggerFrostNova(hitX, hitY, mods.frostNovaLevel, arrow.volleyId);
        }
      }

      // MultiCrit Resonance Arrow: spawn bonus homing bolt on crit hits
      if (isCrit && mods.multiCritLevel > 0 && !arrow.isBonusCritArrow) {
        const nextTarget = this.enemies
          .filter((e) => !e.dead && e.id !== enemy.id)
          .sort((a, b) => Math.hypot(a.x - hitX, a.y - hitY) - Math.hypot(b.x - hitX, b.y - hitY))[0];
        if (nextTarget) {
          const dxN = nextTarget.x - hitX;
          const dyN = nextTarget.y - 36 * nextTarget.scale - hitY;
          const tN = clamp(Math.hypot(dxN, dyN) / 920, 0.2, 0.85);
          this.arrows.push(
            new Arrow({
              x: hitX,
              y: hitY,
              vx: dxN / tN,
              vy: (dyN - 0.5 * CONFIG.GRAVITY * tN * tN) / tN,
              damage: Math.round(effectiveAtk * (0.6 + mods.multiCritLevel * 0.2)),
              mods,
              volleyId: arrow.volleyId,
              endlessMode: this.endlessMode,
              isBonusCritArrow: true,
            })
          );
          this.spawnParticles(hitX, hitY, "#c084fc", 9, 150);
        }
      }

      // Explosive AoE scales directly with arrow hit damage (including Power Shot & Crits!)
      if (mods.explosiveLevel > 0) {
        this.triggerExplosion(hitX, hitY, mods.explosiveLevel, arrow.volleyId, enemy.id, finalHitDamage);
      }

      // Starfall buff: calls a falling meteor onto the target area
      if (
        mods.starfallLevel > 0 &&
        this.starfallCd <= 0 &&
        Math.random() < Math.min(0.85, 0.3 + mods.starfallLevel * 0.1)
      ) {
        this.starfallCd = 0.65;
        const sfX = enemy.x;
        const sfY = enemy.y - 36 * enemy.scale;
        const sfDmg = Math.max(1, Math.round(effectiveAtk * (0.65 + mods.starfallLevel * 0.25)));
        this.shockwaves.push({ x: sfX, y: sfY, radius: 115, age: 0, maxAge: 0.35, color: "#f97316" });
        this.spawnParticles(sfX, sfY - 35, "#fb923c", 20, 220);
        this.spawnFloatingText(sfX, sfY - 62, "☄️ STARFALL!", "#fdba74", 14);
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (!e.dead && Math.hypot(e.x - sfX, e.y - 35 * e.scale - sfY) <= 115) {
            this.applyDamageToEnemy(e, sfDmg, {
              isHeadshot: false,
              isCrit: false,
              isAoe: true,
              bypassArmor: true,
              volleyId: arrow.volleyId,
              color: "#f97316",
            });
          }
        }
      }

      // Reaper's Mark instant execute against wounded non-Boss mobs
      if (
        !enemy.dead &&
        mods.reaperLevel > 0 &&
        !enemy.isBossEntity() &&
        enemy.hp > 0 &&
        enemy.hp / Math.max(1, enemy.maxHp) <= Math.min(0.28, 0.12 + mods.reaperLevel * 0.03)
      ) {
        this.spawnFloatingText(enemy.x, enemy.y - 84 * enemy.scale, "🗡️ EXECUTE!", "#ef4444", 15);
        this.applyDamageToEnemy(enemy, enemy.hp + 999, {
          isHeadshot,
          isCrit: true,
          bypassArmor: true,
          volleyId: arrow.volleyId,
          color: "#ef4444",
        });
      }
    }

    triggerFrostNova(cx, cy, level, volleyId = undefined) {
      const novaDmg = Math.max(1, Math.round(this.getEffectiveAttack() * (0.75 + level * 0.3)));
      this.shockwaves.push({ x: cx, y: cy, radius: 280, age: 0, maxAge: 0.4, color: "#7dd3fc" });
      this.spawnParticles(cx, cy, "#7dd3fc", 26, 220);
      this.spawnFloatingText(cx, cy - 54, "🧊 FROST NOVA!", "#7dd3fc", 15);
      this.audio.playElemental("ice");
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!e.dead && Math.hypot(e.x - cx, e.y - 36 * e.scale - cy) <= 280) {
          if (!e.isBossEntity()) e.frozenTimer = Math.max(e.frozenTimer, 1.6);
          this.applyDamageToEnemy(e, novaDmg, {
            isHeadshot: false,
            isCrit: false,
            isAoe: true,
            bypassArmor: true,
            volleyId,
            color: "#7dd3fc",
          });
        }
      }
    }

    triggerExplosion(cx, cy, level, volleyId, directEnemyId = null, baseHitDamage = null) {
      const radius = Math.min(260, 75 + level * 22);
      const refDamage = baseHitDamage !== null ? baseHitDamage : this.getEffectiveAttack();
      const splashMult = 0.7 + level * 0.25;
      const splashDmg = Math.round(refDamage * splashMult);

      this.shockwaves.push({ x: cx, y: cy, radius, age: 0, maxAge: 0.34, color: "#f97316" });
      this.spawnParticles(cx, cy, "#fb923c", 24, 250);
      this.spawnParticles(cx, cy, "#fde047", 12, 180);
      this.shake = Math.max(this.shake, 9);
      this.audio.playExplosion();

      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.dead) continue;
        const d = Math.hypot(e.x - cx, e.y - 35 * e.scale - cy);
        if (e.id === directEnemyId) {
          // Direct target also takes secondary blast shockwave
          const directBlast = Math.round(refDamage * (0.25 + level * 0.1));
          this.applyDamageToEnemy(e, directBlast, {
            isHeadshot: false,
            isCrit: false,
            isAoe: true,
            bypassArmor: true,
            volleyId,
            color: "#fb923c",
          });
        } else if (d <= radius) {
          const falloff = 1 - (d / radius) * 0.35;
          this.applyDamageToEnemy(e, Math.round(splashDmg * falloff), {
            isHeadshot: false,
            isCrit: false,
            isAoe: true,
            bypassArmor: true,
            volleyId,
            color: "#fb923c",
          });
        }
      }
    }

    applyDamageToEnemy(enemy, rawDmg, opts) {
      if (enemy.dead) return; // Anti-double-count guard

      let dmg = rawDmg;
      if (opts.fromStatus && enemy.buffSet && enemy.buffSet.has("iron_body")) {
        dmg = Math.max(1, Math.round(dmg * 0.5));
      }
      if (opts.isAoe && enemy.buffSet && enemy.buffSet.has("arcane_ward")) {
        dmg = Math.max(1, Math.round(dmg * 0.65));
      }
      if (enemy.eliteShield > 0 && !opts.fromStatus) {
        enemy.eliteShield -= 1;
        dmg = Math.max(1, Math.round(dmg * 0.45));
        this.spawnParticles(enemy.x, enemy.y - 36, "#fde047", 14, 175);
        this.spawnFloatingText(enemy.x, enemy.y - 84 * enemy.scale, "SHIELD BREAK!", "#fde047", 13);
        this.audio.playArmorClang();
      } else if (enemy.armor > 0 && !opts.bypassArmor) {
        dmg = Math.max(1, Math.round(dmg * (1 - enemy.armor)));
      }

      enemy.hp = Math.max(0, enemy.hp - dmg);
      enemy.hurtTimer = 0.16;

      const label = opts.isCrit && !opts.fromStatus ? `${dmg}${opts.isOverCrit ? "!!" : "!"}` : `${dmg}`;
      this.spawnFloatingText(
        enemy.x + randRange(-10, 10),
        enemy.y - 52 * enemy.scale,
        label,
        opts.color || "#f8fafc",
        opts.isHeadshot || opts.isCrit ? 18 : 14
      );

      if (enemy.hp <= 0 && !enemy.dead) {
        enemy.dead = true;
        enemy.deathTimer = 0;
        enemy.headshotDeath = Boolean(opts.isHeadshot);
        this.audio.playEnemyDeath();
        this.storage.recordKill();
        this.spawnImpactEffect(enemy.x, enemy.y - 35, enemy.color, true);
        this.spawnParticles(enemy.x, enemy.y - 35, enemy.color, 18, 190);
        if (this.endlessMode) {
          if (enemy.id === this.activeBossId) {
            this.activeBossId = null;
            this.spawnFloatingText(enemy.x, enemy.y - 106, "🏆 ĐÃ HẠ BOSS!", "#fde047", 18);
            this.updateEndlessXpHud();
          }
          this.addEndlessExperience(enemy);
        }

        const mods = this.buffs.getModifiers();
        // Award Gold for Armory upgrades (boosted by Gold Rush buff)
        const goldGain = Math.round((12 + enemy.scoreValue * 0.08) * (1 + mods.goldRushLevel * 0.35));
        this.gold += goldGain;

        // Headhunter: Headshot kills grant bonus Shield
        if (opts.isHeadshot && mods.headhunterLevel > 0) {
          const hhShield = this.player.grantShield(15 * mods.headhunterLevel, CONFIG.SHIELD_DURATION, mods.holyWardLevel);
          this.spawnFloatingText(this.player.x, this.player.y - 96, `💀 +${hhShield} SHIELD`, "#fbbf24", 13);
        }
        // Bloodlust: heal % Max HP on enemy kill
        if (mods.lifestealLevel > 0) {
          const healPct = Math.min(0.5, 0.03 + mods.lifestealLevel * 0.03);
          const healed = this.player.healPercent(healPct);
          if (healed > 0) {
            this.audio.playHeal();
            this.spawnParticles(this.player.x, this.player.y - 36, "#34d399", 10, 130);
            this.spawnFloatingText(this.player.x, this.player.y - 78, `+${healed} HP`, "#34d399", 14);
          }
        }

        // Venom Nova buff: spread statuses & detonate on status-afflicted enemy kill
        if (mods.venomNovaLevel > 0 && (enemy.burn || enemy.chill || enemy.poison)) {
          const novaDmg = Math.max(1, Math.round(this.getEffectiveAttack() * (1.2 + mods.venomNovaLevel * 0.45)));
          this.shockwaves.push({ x: enemy.x, y: enemy.y - 34, radius: 260, age: 0, maxAge: 0.36, color: "#4ade80" });
          this.spawnFloatingText(enemy.x, enemy.y - 92, "☣️ BỘC PHÁT!", "#4ade80", 15);
          this.enemies.forEach((other) => {
            if (!other.dead && Math.hypot(other.x - enemy.x, other.y - enemy.y) <= 260) {
              if (enemy.burn) other.burn = { ...enemy.burn, timer: 3.0 };
              if (enemy.chill) other.chill = { ...enemy.chill, timer: 3.0 };
              if (enemy.poison) other.poison = { ...enemy.poison, timer: 3.5 };
              this.applyDamageToEnemy(other, novaDmg, {
                isHeadshot: false,
                isCrit: false,
                isAoe: true,
                bypassArmor: true,
                volleyId: opts.volleyId,
                color: "#4ade80",
              });
            }
          });
        }

        const statusCount = (enemy.burn ? 1 : 0) + (enemy.chill ? 1 : 0) + (enemy.poison ? 1 : 0);
        const killPopups = this.score.registerKill({
          enemy,
          volleyId: opts.volleyId,
          synergyCategories: mods.synergyCategories,
          statusCount,
        });
        killPopups.forEach((p, idx) => {
          this.spawnFloatingText(enemy.x, enemy.y - 72 - idx * 20, p.text, p.color, 14);
        });
        this.spawnFloatingText(enemy.x, enemy.y - 18, `+${goldGain}🪙`, "#fde047", 12);
      }
    }

    createEnemyProjectile(attacker, opts) {
      const hasGravityShot = attacker && attacker.buffSet && attacker.buffSet.has("gravity_shot");
      const proj = new EnemyProjectile({
        ...opts,
        radius: hasGravityShot ? Math.round((opts.radius || 6) * 1.25) : opts.radius,
        endlessMode: this.endlessMode,
      });
      if (attacker) {
        proj.ownerId = attacker.id;
        if (attacker.buffSet) {
          proj.chillOnHit = attacker.buffSet.has("frost_aura");
          proj.flameOnHit = attacker.buffSet.has("flame_weapon");
          proj.heavyImpact = attacker.buffSet.has("heavy_impact");
          proj.gravityShot = hasGravityShot;
        }
      }
      this.enemyProjectiles.push(proj);
      return proj;
    }

    spawnEnemyProjectile(enemy, player) {
      if (this.endlessMode && Math.abs(enemy.x - player.x) > 980) return;

      enemy.attackCount += 1;
      const dir = player.x < enemy.x ? -1 : 1;
      enemy.facing = dir;
      const startX = enemy.x + 14 * enemy.scale * dir;
      const startY = enemy.y - 43 * enemy.scale;

      // Solve ballistic trajectory to aim near player (with slight inaccuracy so it feels fair)
      const targetX = player.x + randRange(-26, 26);
      const targetY = player.y - 34 + randRange(-18, 14);
      const dx = targetX - startX;
      const dy = targetY - startY;

      const flightTime = clamp(Math.abs(dx) / 520 + randRange(0.15, 0.35), 0.7, 1.55);
      const baseVx = dx / flightTime;
      const baseVy = (dy - 0.5 * CONFIG.GRAVITY * flightTime * flightTime) / flightTime;

      const baseBolts =
        enemy.bossRole === "boss"
          ? 3
          : enemy.bossRole === "miniboss"
            ? 2
            : enemy.type === "elite" && enemy.attackCount % 2 === 0
              ? 2
              : 1;
      const swiftBonus = enemy.buffSet && enemy.buffSet.has("swift_strike") && enemy.attackCount % 2 === 1 ? 1 : 0;
      const bolts = baseBolts + swiftBonus;
      for (let b = 0; b < bolts; b++) {
        const vyOffset = bolts > 1 ? (b - (bolts - 1) * 0.5) * 58 : 0;
        const isSplitOrb = enemy.bossRole === "miniboss" && enemy.attackCount % 2 === 0 && b === 0;
        this.createEnemyProjectile(enemy, {
          x: startX,
          y: startY,
          vx: baseVx,
          vy: baseVy + vyOffset,
          damage: enemy.damage,
          color: enemy.accent,
          radius: enemy.bossRole === "boss" ? 9 : enemy.type === "tank" ? 8 : isSplitOrb ? 7 : 5,
          kind: isSplitOrb
            ? "split_orb"
            : enemy.bossRole === "boss" || enemy.type === "tank"
              ? "boulder"
              : "arrow",
          splitTime: isSplitOrb ? Math.max(0.28, flightTime * 0.45) : 0,
        });
      }
    }

    handleEnemyMeleeAttack(enemy, player) {
      if (enemy.dead) return;
      enemy.meleeSwingTimer = 0.28;
      const dir = player.x < enemy.x ? -1 : 1;
      enemy.facing = dir;
      const dist = Math.hypot(player.x - enemy.x, player.y - enemy.y);

      if (dist <= 96 * enemy.scale && Math.abs(player.y - enemy.y) <= 85) {
        this.shockwaves.push({
          x: enemy.x + dir * 24,
          y: enemy.y - 34 * enemy.scale,
          radius: 75 * enemy.scale,
          age: 0,
          maxAge: 0.25,
          color: enemy.accent,
        });
        this.spawnParticles(player.x, player.y - 34, enemy.accent, 14, 175);
        this.applyDamageToPlayer(enemy.damage, "⚔️ CHÉM CẬN CHIẾN!", {
          attackerId: enemy.id,
          chillOnHit: Boolean(enemy.buffSet && enemy.buffSet.has("frost_aura")),
          flameOnHit: Boolean(enemy.buffSet && enemy.buffSet.has("flame_weapon")),
          heavyImpact: Boolean(enemy.buffSet && enemy.buffSet.has("heavy_impact")),
          gravityShot: Boolean(enemy.buffSet && enemy.buffSet.has("gravity_shot")),
          hitDir: dir,
        });
        this.applyVampiricEnemyHeal(enemy);
        return;
      }

      // Out of close range or across elevated platform gap: unleash fast blade_wave slashes
      const startX = enemy.x + 18 * enemy.scale * dir;
      const startY = enemy.y - 38 * enemy.scale;
      const dx = player.x - startX;
      const dy = player.y - 32 - startY;
      const t = clamp(Math.abs(dx) / 680, 0.48, 1.25);
      const count =
        (enemy.bossRole === "boss" ? 3 : enemy.bossRole === "miniboss" ? 2 : 1) +
        (enemy.buffSet && enemy.buffSet.has("swift_strike") ? 1 : 0);

      for (let i = 0; i < count; i++) {
        const vyOff = count > 1 ? (i - (count - 1) * 0.5) * 58 : 0;
        this.createEnemyProjectile(enemy, {
          x: startX,
          y: startY,
          vx: dx / t,
          vy: (dy - 0.5 * CONFIG.GRAVITY * t * t) / t + vyOff,
          damage: Math.round(enemy.damage * 0.85),
          color: enemy.color,
          radius: enemy.bossRole ? 9 : 7,
          kind: "blade_wave",
        });
      }
    }

    applyVampiricEnemyHeal(enemy) {
      if (!enemy || enemy.dead || !enemy.buffSet || !enemy.buffSet.has("vampiric")) return;
      const healAmt = Math.min(1800, Math.max(8, Math.round(enemy.maxHp * 0.04)));
      enemy.hp = Math.min(enemy.maxHp, enemy.hp + healAmt);
      this.spawnFloatingText(enemy.x, enemy.y - 68 * enemy.scale, `🩸 +${healAmt}`, "#f43f5e", 13);
    }

    handleBossEnrage(boss) {
      const isBig = boss.bossRole === "boss";
      this.shake = Math.max(this.shake, isBig ? 10 : 7);
      this.shockwaves.push({
        x: boss.x,
        y: boss.y - 40,
        radius: isBig ? 150 : 110,
        age: 0,
        maxAge: 0.4,
        color: boss.color,
      });
      this.spawnParticles(boss.x, boss.y - 40, boss.color, 26, 230);
      this.spawnFloatingText(
        boss.x,
        boss.y - 115,
        isBig ? "🔥 GRAND BOSS PHASE 2!" : "⚡ MINI BOSS CUỒNG NỘ!",
        isBig ? "#fde047" : "#fbcfe8",
        16
      );

      // Summon 1 (Mini Boss) or 2 (Grand Boss) minions respecting MAX_ENEMIES_PER_SPAWN = 30
      const summonCount = isBig ? 2 : 1;
      const aliveCount = this.enemies.filter((e) => !e.dead).length;
      const slots = Math.min(summonCount, Math.max(0, CONFIG.MAX_ENEMIES_PER_SPAWN - aliveCount));
      for (let i = 0; i < slots; i++) {
        const summonType = isBig ? (i === 0 ? "armored" : "fast") : "fast";
        const waveScale = (1 + (this.wave - 1) * 0.15) * Math.pow(1.065, Math.max(0, this.wave - 1));
        let plat = boss.platform;
        let sx = boss.x + (i === 0 ? -55 : 55);
        if (this.endlessMode) {
          this.terrainManager.ensureThrough(sx + 200);
          plat = this.terrainManager.segmentAhead(sx)?.platform || plat;
        } else {
          sx = clamp(sx, plat.x + 24, plat.x + plat.w - 24);
        }
        const minion = new Enemy(
          this.waveManager.nextEnemyId++,
          ENEMY_TYPES[summonType],
          plat,
          waveScale,
          this.wave
        );
        minion.x = sx;
        minion.y = this.endlessMode ? this.terrainManager.surfaceAt(sx) : plat.y;
        this.enemies.push(minion);
      }
    }

    handleBossSkill(boss, skill, player) {
      const startX = boss.x + 14 * boss.scale * (player.x < boss.x ? -1 : 1);
      const startY = boss.y - 44 * boss.scale;

      if (skill === "blink") {
        this.spawnParticles(boss.x, boss.y - 40, "#ec4899", 22, 220);
        this.spawnFloatingText(boss.x, boss.y - 98, "⚡ SHADOW BLINK!", "#fbcfe8", 14);
        boss.attackCooldown = 0.25;
        this.spawnEnemyProjectile(boss, player);
      } else if (skill === "meteor") {
        const center = boss.meteorTargetX || player.x;
        const count = boss.isApexBoss ? 6 : boss.enraged ? 4 : 3;
        this.shake = Math.max(this.shake, boss.isApexBoss ? 11 : 8);
        this.spawnFloatingText(boss.x, boss.y - 110, "☄️ MƯA THIÊN THẠCH!", "#f97316", 16);
        for (let i = 0; i < count; i++) {
          const offset = (i - (count - 1) * 0.5) * 90 + randRange(-25, 25);
          this.createEnemyProjectile(boss, {
            x: center + offset,
            y: -40 - i * 42,
            vx: randRange(-38, 38),
            vy: boss.isApexBoss ? 240 : 190,
            damage: Math.round(boss.damage * (boss.isApexBoss ? 1.05 : 0.9)),
            color: "#f97316",
            radius: boss.isApexBoss ? 11 : 10,
            kind: "meteor",
          });
        }
      } else if (skill === "shockwave_barrage") {
        const count = boss.isApexBoss ? 5 : 3;
        this.shake = Math.max(this.shake, 8);
        this.spawnParticles(startX, startY, "#ef4444", 22, 240);
        this.spawnFloatingText(boss.x, boss.y - 110, "🔥 BÃO ĐẠN HỦY DIỆT!", "#ef4444", 16);
        const dx = player.x - startX;
        const dy = player.y - 32 - startY;
        for (let i = 0; i < count; i++) {
          const t = clamp(Math.abs(dx) / 680 + (i - (count - 1) * 0.5) * 0.08, 0.55, 1.35);
          const vx = dx / t;
          const vy = (dy - 0.5 * CONFIG.GRAVITY * t * t) / t + (i - (count - 1) * 0.5) * 42;
          this.createEnemyProjectile(boss, {
            x: startX,
            y: startY,
            vx,
            vy,
            damage: Math.round(boss.damage * 0.85),
            color: "#ef4444",
            radius: 8,
            kind: "fire_wave",
          });
        }
      } else if (skill === "gravity_vortex") {
        player.vortexTimer = 2.4;
        player.vortexDir = boss.x > player.x ? 1 : -1;
        this.shockwaves.push({ x: player.x, y: player.y - 36, radius: 130, age: 0, maxAge: 0.45, color: "#c084fc" });
        this.spawnParticles(player.x, player.y - 36, "#c084fc", 24, 210);
        this.spawnFloatingText(boss.x, boss.y - 110, "🌀 XOÁY TRỌNG LỰC!", "#c084fc", 16);
        const dx = player.x - startX;
        const dy = player.y - 36 - startY;
        const t = clamp(Math.abs(dx) / 560, 0.7, 1.4);
        this.createEnemyProjectile(boss, {
          x: startX,
          y: startY,
          vx: dx / t,
          vy: (dy - 0.5 * CONFIG.GRAVITY * t * t) / t,
          damage: Math.round(boss.damage * 1.1),
          color: "#c084fc",
          radius: 9,
          kind: "vortex_bolt",
        });
      } else if (skill === "void_barrier") {
        boss.eliteShield += 3;
        if (boss.healSkillUses < 2) {
          boss.healSkillUses += 1;
          const healAmt = Math.round(boss.maxHp * 0.04);
          boss.hp = Math.min(boss.maxHp, boss.hp + healAmt);
          this.spawnFloatingText(boss.x, boss.y - 135, `+${healAmt.toLocaleString()} HP`, "#4ade80", 14);
        }
        this.audio.playArmorClang();
        this.shockwaves.push({ x: boss.x, y: boss.y - 40, radius: 145, age: 0, maxAge: 0.4, color: "#fde047" });
        this.spawnParticles(boss.x, boss.y - 40, "#fde047", 26, 220);
        this.spawnFloatingText(boss.x, boss.y - 112, "🛡️ GIÁP HƯ KHÔNG (+3 KHIÊN)!", "#fde047", 15);
      } else if (skill === "doom_summon") {
        this.shake = Math.max(this.shake, 10);
        this.spawnParticles(boss.x, boss.y - 40, "#ec4899", 26, 230);
        this.spawnFloatingText(boss.x, boss.y - 115, "💀 TRIỆU HỒI & PHÂN TÁCH!", "#fb7185", 16);
        const summonPool = ["elite", "armored", "fast"];
        const aliveCount = this.enemies.filter((e) => !e.dead).length;
        const slots = Math.min(3, Math.max(0, CONFIG.MAX_ENEMIES_PER_SPAWN - aliveCount));
        const waveScale = (1 + (this.wave - 1) * 0.15) * Math.pow(1.065, Math.max(0, this.wave - 1));
        for (let i = 0; i < slots; i++) {
          let plat = boss.platform;
          let sx = boss.x + (i - 1) * 58;
          if (this.endlessMode) {
            this.terrainManager.ensureThrough(sx + 200);
            plat = this.terrainManager.segmentAhead(sx)?.platform || plat;
          } else {
            sx = clamp(sx, plat.x + 24, plat.x + plat.w - 24);
          }
          const minion = new Enemy(
            this.waveManager.nextEnemyId++,
            ENEMY_TYPES[summonPool[i]],
            plat,
            waveScale,
            this.wave
          );
          minion.x = sx;
          minion.y = this.endlessMode ? this.terrainManager.surfaceAt(sx) : plat.y;
          this.enemies.push(minion);
        }
        const dx = player.x - startX;
        const dy = player.y - 34 - startY;
        const baseT = clamp(Math.abs(dx) / 540, 0.7, 1.45);
        for (let b = 0; b < 3; b++) {
          this.createEnemyProjectile(boss, {
            x: startX,
            y: startY,
            vx: dx / baseT,
            vy: (dy - 0.5 * CONFIG.GRAVITY * baseT * baseT) / baseT + (b - 1) * 65,
            damage: Math.round(boss.damage * 0.85),
            color: "#fbcfe8",
            radius: 7,
            kind: "split_orb",
            splitTime: Math.max(0.28, baseT * 0.45),
          });
        }
      } else if (skill === "leap_slam") {
        boss.meleeSwingTimer = 0.38;
        this.shake = Math.max(this.shake, boss.isApexBoss ? 12 : 8);
        if (this.endlessMode) {
          const dir = player.x < boss.x ? -1 : 1;
          boss.x = clamp(player.x - dir * 90, boss.x - 320, boss.x + 320);
          boss.y = this.terrainManager.surfaceAt(boss.x);
        }
        this.shockwaves.push({
          x: boss.x,
          y: boss.y - 20,
          radius: 175,
          age: 0,
          maxAge: 0.42,
          color: "#fb923c",
        });
        this.spawnParticles(boss.x, boss.y - 16, "#fb923c", 28, 250);
        this.spawnFloatingText(boss.x, boss.y - 115, "💥 NHẢY BỔ ĐỊA CHẤN!", "#fb923c", 16);
        if (Math.hypot(player.x - boss.x, player.y - boss.y) <= 145) {
          this.applyDamageToPlayer(Math.round(boss.damage * 1.15), "💥 ĐỊA CHẤN!", {
            attackerId: boss.id,
            chillOnHit: Boolean(boss.buffSet && boss.buffSet.has("frost_aura")),
            flameOnHit: Boolean(boss.buffSet && boss.buffSet.has("flame_weapon")),
            heavyImpact: Boolean(boss.buffSet && boss.buffSet.has("heavy_impact")),
          });
          this.applyVampiricEnemyHeal(boss);
        } else {
          const dx = player.x - startX;
          const dy = player.y - 32 - startY;
          const t = clamp(Math.abs(dx) / 640, 0.5, 1.2);
          for (let i = -1; i <= 1; i++) {
            this.createEnemyProjectile(boss, {
              x: startX,
              y: startY,
              vx: dx / t,
              vy: (dy - 0.5 * CONFIG.GRAVITY * t * t) / t + i * 50,
              damage: Math.round(boss.damage * 0.85),
              color: "#fb923c",
              radius: 9,
              kind: "blade_wave",
            });
          }
        }
      } else if (skill === "whirlwind_slash") {
        boss.meleeSwingTimer = 0.4;
        this.shake = Math.max(this.shake, 7.5);
        this.shockwaves.push({
          x: boss.x,
          y: boss.y - 42,
          radius: 135,
          age: 0,
          maxAge: 0.35,
          color: "#fb7185",
        });
        this.spawnFloatingText(boss.x, boss.y - 110, "🌪️ XOÁY KIẾM 3 TIA!", "#fb7185", 15);
        const dx = player.x - startX;
        const dy = player.y - 32 - startY;
        const t = clamp(Math.abs(dx) / 680, 0.5, 1.2);
        for (let i = -1; i <= 1; i++) {
          this.createEnemyProjectile(boss, {
            x: startX,
            y: startY,
            vx: dx / t,
            vy: (dy - 0.5 * CONFIG.GRAVITY * t * t) / t + i * 68,
            damage: Math.round(boss.damage * 0.8),
            color: "#fb7185",
            radius: 8,
            kind: "blade_wave",
          });
        }
      } else if (skill === "crescent_storm") {
        boss.meleeSwingTimer = 0.45;
        const count = boss.isApexBoss ? 7 : 5;
        this.shake = Math.max(this.shake, boss.isApexBoss ? 11 : 8.5);
        this.spawnParticles(startX, startY, "#facc15", 26, 260);
        this.spawnFloatingText(boss.x, boss.y - 115, "⚔️ BÃO KIẾM KHÍ!", "#facc15", 16);
        const dx = player.x - startX;
        const dy = player.y - 32 - startY;
        for (let i = 0; i < count; i++) {
          const t = clamp(Math.abs(dx) / 700 + (i - (count - 1) * 0.5) * 0.06, 0.48, 1.25);
          this.createEnemyProjectile(boss, {
            x: startX,
            y: startY,
            vx: dx / t,
            vy: (dy - 0.5 * CONFIG.GRAVITY * t * t) / t + (i - (count - 1) * 0.5) * 44,
            damage: Math.round(boss.damage * 0.88),
            color: "#facc15",
            radius: 9,
            kind: "blade_wave",
          });
        }
      }
    }

    applyDamageToPlayer(rawDmg, customText = null, fx = {}) {
      if (!this.player || this.state !== GAME_STATE.PLAYING) return null;
      const mods = this.buffs.getModifiers();
      if (mods.windWalkerLevel > 0) {
        const evadeChance = Math.min(0.4, 0.08 + mods.windWalkerLevel * 0.05);
        if (Math.random() < evadeChance) {
          this.spawnParticles(this.player.x, this.player.y - 36, "#2dd4bf", 12, 160);
          this.spawnFloatingText(this.player.x, this.player.y - 84, "🦅 DODGE!", "#2dd4bf", 15);
          return { dodged: true, died: false, shieldAbsorbed: 0, hpDamage: 0 };
        }
      }

      if (fx.chillOnHit) {
        this.player.chillTimer = Math.max(this.player.chillTimer, 2.0);
        this.spawnFloatingText(this.player.x, this.player.y - 102, "❄️ BỊ LÀM CHẬM!", "#38bdf8", 13);
      }
      if (fx.flameOnHit) {
        this.player.burnTimer = Math.max(this.player.burnTimer, 2.5);
      }
      if (this.endlessMode) {
        if (fx.heavyImpact) this.player.x = Math.max(20, this.player.x + (fx.hitDir || -1) * 28);
        if (fx.gravityShot) this.player.x = Math.max(20, this.player.x - (fx.hitDir || -1) * 20);
      }

      const hitResult = this.player.takeDamage(rawDmg, mods.ironWillLevel, mods.thornsLevel);
      this.shake = Math.max(this.shake, hitResult.hpDamage > 0 ? 7 : 3.5);

      if (hitResult.shieldAbsorbed > 0) {
        this.audio.playArmorClang();
        this.spawnParticles(this.player.x, this.player.y - 36, "#38bdf8", 14, 170);
        this.spawnFloatingText(
          this.player.x,
          this.player.y - 88,
          hitResult.shieldBroke ? "SHIELD BROKEN!" : `🛡️ -${hitResult.shieldAbsorbed}`,
          "#7dd3fc",
          14
        );
        if (hitResult.shieldBroke && mods.frostNovaLevel > 0) {
          this.triggerFrostNova(this.player.x, this.player.y - 36, mods.frostNovaLevel);
        }
      }

      if (hitResult.hpDamage > 0) {
        this.audio.playPlayerHurt();
        this.spawnImpactEffect(this.player.x, this.player.y - 36, "#fb7185", true);
        this.spawnParticles(this.player.x, this.player.y - 36, "#fb7185", 14, 160);
        const msg = customText ? `${customText} -${hitResult.hpDamage}` : `-${hitResult.hpDamage}`;
        this.spawnFloatingText(this.player.x, this.player.y - 72, msg, "#fb7185", 16);
      } else if (customText) {
        this.spawnFloatingText(this.player.x, this.player.y - 108, customText, "#fde047", 13);
      }

      // Player-only Giáp Gai (Thorns): reflect true damage back at the attacking enemy!
      if (mods.thornsLevel > 0 && fx.attackerId) {
        const attacker = this.enemies.find((e) => e.id === fx.attackerId && !e.dead);
        if (attacker) {
          const thornsDmg = Math.max(
            8,
            Math.round(this.getEffectiveAttack() * (0.8 + mods.thornsLevel * 0.4))
          );
          this.spawnParticles(attacker.x, attacker.y - 36 * attacker.scale, "#a3e635", 12, 160);
          this.spawnFloatingText(attacker.x, attacker.y - 82 * attacker.scale, "🌵 GIÁP GAI!", "#a3e635", 13);
          this.applyDamageToEnemy(attacker, thornsDmg, {
            isHeadshot: false,
            isCrit: false,
            bypassArmor: true,
            color: "#a3e635",
          });
        }
      }

      // Holy Ward emergency death-save
      if (hitResult.died && mods.holyWardLevel > 0 && this.player.holyWardCd <= 0) {
        this.player.holyWardCd = 35;
        this.player.hp = Math.max(1, Math.round(this.player.maxHp * 0.3));
        const reviveShield = this.player.grantShield(
          100 * mods.holyWardLevel,
          CONFIG.SHIELD_DURATION,
          mods.holyWardLevel
        );
        hitResult.died = false;
        hitResult.revivedByHolyWard = true;
        this.shockwaves.push({
          x: this.player.x,
          y: this.player.y - 36,
          radius: 170,
          age: 0,
          maxAge: 0.42,
          color: "#fde047",
        });
        this.spawnParticles(this.player.x, this.player.y - 36, "#fde047", 28, 240);
        this.spawnFloatingText(
          this.player.x,
          this.player.y - 98,
          `🕊️ THÁNH KHIÊN HỒI SINH (+${reviveShield}🛡️)!`,
          "#fde047",
          16
        );
      }

      this.updateHUD();

      if (hitResult.died) {
        this.triggerGameOver();
      }
      return hitResult;
    }

    handleEnemyProjectileCollisions(proj) {
      const x1 = proj.prevX;
      const y1 = proj.prevY;
      const x2 = proj.x;
      const y2 = proj.y;

      // Blocked by obstacles or platforms
      for (let i = 0; i < this.obstacles.length; i++) {
        const obs = this.obstacles[i];
        if (CollisionSystem.segmentIntersectsRect(x1, y1, x2, y2, obs.x, obs.y, obs.w, obs.h) !== null) {
          proj.remove = true;
          this.spawnParticles(proj.x, proj.y, proj.color, 6, 90);
          return;
        }
      }
      for (let i = 0; i < this.platforms.length; i++) {
        const p = this.platforms[i];
        if (CollisionSystem.segmentIntersectsRect(x1, y1, x2, y2, p.x, p.y, p.w, p.h) !== null) {
          proj.remove = true;
          this.spawnParticles(proj.x, proj.y, "#64748b", 5, 80);
          return;
        }
      }

      if (this.endlessMode) {
        const surfY = this.terrainManager.surfaceAt(proj.x);
        if (proj.y >= surfY) {
          proj.remove = true;
          this.spawnParticles(proj.x, surfY, "#64748b", 5, 80);
          return;
        }
      }

      // Hit Player
      const hb = this.player.getHitboxes();
      const tHead = CollisionSystem.segmentIntersectsCircle(
        x1,
        y1,
        x2,
        y2,
        hb.head.cx,
        hb.head.cy,
        hb.head.r
      );
      const tBody = CollisionSystem.segmentIntersectsRect(
        x1,
        y1,
        x2,
        y2,
        hb.body.x,
        hb.body.y,
        hb.body.w,
        hb.body.h
      );

      if (tHead !== null || tBody !== null) {
        proj.remove = true;
        const dmg = tHead !== null ? Math.round(proj.damage * 1.35) : proj.damage;
        const hitRes = this.applyDamageToPlayer(dmg, null, {
          attackerId: proj.ownerId || null,
          chillOnHit: Boolean(proj.chillOnHit),
          flameOnHit: Boolean(proj.flameOnHit),
          heavyImpact: Boolean(proj.heavyImpact),
          gravityShot: Boolean(proj.gravityShot),
          hitDir: proj.vx >= 0 ? 1 : -1,
        });
        if (hitRes && !hitRes.dodged && proj.ownerId) {
          const owner = this.enemies.find((e) => e.id === proj.ownerId && !e.dead);
          if (owner) this.applyVampiricEnemyHeal(owner);
        }
      }
    }

    collectSupplyOrb(orb) {
      const meta = orb.getMeta();
      this.spawnParticles(orb.x, orb.y, meta.color, 18, 190);
      if (orb.kind === "shield") {
        this.player.grantShield(25, CONFIG.SHIELD_DURATION);
        this.audio.playShieldUp();
        this.spawnFloatingText(orb.x, orb.y - 12, "🛡️ +25 SHIELD!", meta.color, 16);
      } else if (orb.kind === "heal") {
        const healed = this.player.healPercent(0.15);
        this.audio.playHeal();
        this.spawnFloatingText(
          orb.x,
          orb.y - 12,
          healed > 0 ? `💚 +${healed} HP (15%)` : "💚 FULL HP!",
          meta.color,
          16
        );
      } else {
        this.player.attackSurgeTimer = CONFIG.ATTACK_SURGE_DURATION;
        this.audio.playUpgrade();
        this.spawnFloatingText(orb.x, orb.y - 12, "⚔️ ATK +35% (11s)!", meta.color, 16);
      }
      this.updateHUD();
    }
    /* ================= WAVE CLEAR / BUFF SELECT / GAME OVER ================= */
    triggerWaveClear() {
      this.waveTransitionLock = true;
      this.cancelAim();
      this.player.victoryTimer = 1.6;
      this.audio.playWaveClear();

      const summary = this.score.finalizeWave(this.waveTimer);
      this.storage.updateHighs(this.score.totalScore, this.wave);

      // Wave Gold reward + Percentage HP Heal
      const mods = this.buffs.getModifiers();
      const waveGold = Math.round((30 + this.wave * 8) * (1 + mods.goldRushLevel * 0.35));
      this.gold += waveGold;
      const healPct = 0.12 + mods.lifestealLevel * 0.06;
      const healed = this.player.healPercent(healPct);

      this.dom.wcTitle.textContent = `WAVE ${this.wave} CLEARED!`;
      this.dom.wcBase.textContent = `+${summary.baseScore.toLocaleString()}`;
      this.dom.wcArrowsCount.textContent = summary.arrowsUsed;
      this.dom.wcEff.textContent = `×${summary.effMult.toFixed(2)}`;
      this.dom.wcTime.textContent = `${summary.waveTimeSec.toFixed(1)}s`;
      this.dom.wcSpeed.textContent = `×${summary.speedMult.toFixed(2)}`;
      this.dom.wcDist.textContent = `×${summary.distMult.toFixed(2)}`;
      this.dom.wcComboBuff.textContent = `+${summary.comboAndBuff.toLocaleString()}`;
      this.dom.wcTotal.textContent = `+${summary.waveTotal.toLocaleString()}`;
      this.dom.wcHealNote.textContent =
        healed > 0
          ? `+${healed} HP (${Math.round(healPct * 100)}% Max HP) & +${waveGold}🪙 chuẩn bị cho Wave tiếp theo`
          : `HP đang đầy! +${waveGold}🪙 chuẩn bị cho Wave tiếp theo`;

      this.dom.wcHighlights.innerHTML = "";
      summary.highlights.forEach((h) => {
        const tag = document.createElement("span");
        tag.className = "highlight-tag";
        tag.textContent = h;
        this.dom.wcHighlights.appendChild(tag);
      });

      this.refreshArmoryShop();
      this.updateHUD();
      this.showScreen(GAME_STATE.WAVE_CLEAR);
    }

    proceedAfterWaveClear() {
      // Offer unlimited buff selection after every wave to keep pace with scaling monster HP
      const options = this.buffs.getEligibleOptions(3);

      if (options.length > 0) {
        this.renderBuffSelection(options);
        this.showScreen(GAME_STATE.BUFF_SELECT);
      } else {
        this.setupWave(this.wave + 1);
        this.showScreen(GAME_STATE.PLAYING);
      }
    }

    renderBuffSelection(options) {
      this.pendingBuffOptions = options;
      const keyboardOnly = this.endlessMode;
      this.dom.buffCardsContainer.innerHTML = "";
      this.dom.buffCardsContainer.classList.toggle("keyboard-only", keyboardOnly);
      this.dom.buffSubtitle.textContent = keyboardOnly
        ? "Chế độ địa hình vô tận: Chỉ có thể chọn buff bằng cách nhấn phím 1, 2 hoặc 3."
        : "Nhấp/chạm vào thẻ hoặc nhấn phím 1, 2, 3 để chọn buff.";

      options.forEach((def, index) => {
        const curLv = this.buffs.getLevel(def.id);
        const nextLv = curLv + 1;
        const card = document.createElement(keyboardOnly ? "div" : "button");
        if (!keyboardOnly) card.type = "button";
        card.className = "buff-card";
        card.style.setProperty("--card-accent", def.color);
        card.innerHTML = `
          <span class="buff-card-key">${index + 1}</span>
          <span class="buff-cat-pill">${def.category}</span>
          <div class="buff-icon-circle">${def.icon}</div>
          <div class="buff-card-name">${def.name}</div>
          <div class="buff-card-level">${curLv === 0 ? "Mới • Cấp 1" : `Nâng cấp: Lv.${curLv} → Lv.${nextLv}`}</div>
          <div class="buff-card-desc">${def.describe(nextLv)}</div>
          <div class="buff-card-cta">${keyboardOnly ? `Nhấn phím ${index + 1}` : "Chọn nâng cấp →"}</div>
        `;
        if (!keyboardOnly) {
          card.addEventListener("pointerup", (event) => {
            if (event.pointerType === "touch") this.chooseBuff(index);
          });
          card.addEventListener("click", () => this.chooseBuff(index));
        }
        this.dom.buffCardsContainer.appendChild(card);
      });
    }

    chooseBuff(index) {
      if (this.state !== GAME_STATE.BUFF_SELECT || !this.pendingBuffOptions) return;
      const def = this.pendingBuffOptions[index];
      if (!def || !this.buffs.add(def.id)) return;
      this.pendingBuffOptions = null;
      this.storage.recordBuff(def.id);
      this.audio.playBuffSelect();
      this.renderBuffStrip();
      if (this.endlessMode) {
        const mods = this.buffs.getModifiers();
        this.player.syncMaxHp(mods.ironWillLevel, mods.titanHeartLevel);
        this.grantLevelAegisShield();
        this.showScreen(GAME_STATE.PLAYING);
        this.updateHUD();
        this.offerEndlessLevelUp();
      } else {
        this.setupWave(this.wave + 1);
        this.showScreen(GAME_STATE.PLAYING);
      }
    }

    triggerGameOver() {
      this.waveTransitionLock = true;
      this.cancelAim();
      this.audio.playGameOver();

      const isNewHigh = this.storage.updateHighs(this.score.totalScore, this.wave);
      this.dom.goRecordBadge.classList.toggle("hidden", !isNewHigh || this.score.totalScore === 0);
      this.dom.goWave.textContent = `Wave ${this.wave}`;
      this.dom.goScore.textContent = this.score.totalScore.toLocaleString();
      this.dom.goKills.textContent = this.score.runKills;
      const acc =
        this.score.runArrows > 0 ? Math.round((this.score.runHits / this.score.runArrows) * 100) : 0;
      this.dom.goAccuracy.textContent = `${acc}%`;
      this.dom.goHeadshots.textContent = this.score.runHeadshots;

      this.syncMenuStats();
      this.showScreen(GAME_STATE.GAME_OVER);
    }

    /* ================= HUD & EFFECTS ================= */
    renderBuffStrip() {
      const owned = this.buffs.getOwnedList();
      this.dom.hudBuffCount.textContent = `(${owned.length} • ∞)`;
      this.dom.hudBuffs.innerHTML = "";
      if (owned.length === 0) {
        this.dom.hudBuffs.innerHTML = `<span class="buff-empty">Chưa có buff — hoàn thành wave để mở khóa</span>`;
        return;
      }
      owned.forEach(({ def, level }) => {
        const chip = document.createElement("div");
        chip.className = "buff-chip";
        const lvLabel = def.maxLevel === Infinity ? `Lv.${level}` : `Lv.${level}/${def.maxLevel}`;
        chip.title = `${def.name} (${lvLabel}): ${def.describe(level)}`;
        chip.style.borderColor = `${def.color}66`;
        chip.innerHTML = `<span>${def.icon}</span><span>${def.name}</span><span class="buff-lv">Lv.${level}</span>`;
        this.dom.hudBuffs.appendChild(chip);
      });
    }

    updateHUD() {
      this.dom.hudWave.textContent = this.endlessMode ? `LV ${this.endlessLevel}` : this.wave;
      this.dom.hudScore.textContent = this.score.totalScore.toLocaleString();
      this.dom.hudBest.textContent = Math.max(
        this.storage.data.highScore,
        this.score.totalScore
      ).toLocaleString();

      if (this.player) {
        const pct = clamp((this.player.hp / this.player.maxHp) * 100, 0, 100);
        this.dom.hudHpText.textContent = `${this.player.hp} / ${this.player.maxHp}`;
        this.dom.hudHpFill.style.width = `${pct}%`;
        this.dom.hudHpFill.classList.toggle("mid", pct <= 60 && pct > 30);
        this.dom.hudHpFill.classList.toggle("low", pct <= 30);

        if (this.player.shield > 0) {
          const sPct = clamp((this.player.shield / this.player.maxHp) * 100, 0, 100);
          this.dom.hudShieldBadge.classList.remove("hidden");
          this.dom.hudShieldBadge.textContent = `🛡️ ${this.player.shield} (${Math.ceil(this.player.shieldTimer)}s)`;
          this.dom.hudShieldFill.style.width = `${sPct}%`;
        } else {
          this.dom.hudShieldBadge.classList.add("hidden");
          this.dom.hudShieldFill.style.width = "0%";
        }

        const atkVal = Math.round(this.getEffectiveAttack());
        this.dom.hudAtk.textContent = atkVal;
        const atkPill = this.dom.hudAtk.parentElement;
        if (atkPill) {
          atkPill.classList.toggle(
            "boosted",
            this.player.attackSurgeTimer > 0 || this.player.comboFuryStacks > 0
          );
        }
        this.dom.hudGold.textContent = this.gold;
      }

      const alive = this.enemies.filter((e) => !e.dead).length;
      this.dom.hudEnemies.textContent = alive;
      this.dom.hudArrows.textContent = this.score.waveArrowsUsed;
      this.dom.hudTimer.textContent = `${this.waveTimer.toFixed(1)}s`;
    }

    spawnParticles(x, y, color, count, speed) {
      for (let i = 0; i < count; i++) {
        const ang = randRange(0, Math.PI * 2);
        const spd = randRange(speed * 0.3, speed);
        const life = randRange(0.25, 0.55);
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 40,
          size: randRange(2, 4.5),
          color,
          life,
          maxLife: life,
        });
      }
    }

    spawnImpactEffect(x, y, color, heavy = false) {
      const maxAge = heavy ? 0.3 : 0.2;
      this.shockwaves.push({ x, y, radius: heavy ? 64 : 34, age: 0, maxAge, color });
      this.spawnParticles(x, y, color, heavy ? 14 : 7, heavy ? 240 : 165);
      for (let i = 0; i < (heavy ? 12 : 6); i++) {
        const angle = (Math.PI * 2 * i) / (heavy ? 12 : 6) + randRange(-0.2, 0.2);
        const speed = randRange(150, heavy ? 380 : 260);
        const life = randRange(0.16, 0.3);
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: randRange(1.6, 3.2),
          color,
          life,
          maxLife: life,
          streak: true,
        });
      }
    }

    spawnFloatingText(x, y, text, color, size = 14) {
      this.floatingTexts.push({
        x,
        y,
        vy: -42,
        text,
        color,
        size,
        life: 0.95,
        maxLife: 0.95,
      });
    }

    updateEffects(dt) {
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.life -= dt;
        p.vy += 380 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      this.particles = this.particles.filter((p) => p.life > 0);

      for (let i = 0; i < this.shockwaves.length; i++) {
        this.shockwaves[i].age += dt;
      }
      this.shockwaves = this.shockwaves.filter((s) => s.age < s.maxAge);

      for (let i = 0; i < this.floatingTexts.length; i++) {
        const ft = this.floatingTexts[i];
        ft.life -= dt;
        ft.y += ft.vy * dt;
        ft.vy *= 0.96;
      }
      this.floatingTexts = this.floatingTexts.filter((ft) => ft.life > 0);
    }
  }

  /* =========================================================================
   * BOOTSTRAP
   * ========================================================================= */
  window.addEventListener("DOMContentLoaded", () => {
    window.__stickmanArcherGame = new Game();
  });
})();
