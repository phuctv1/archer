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
    BASE_ARROW_DAMAGE: 42,
    HEADSHOT_MULT: 2.0,
    PLAYER_MAX_HP: 100,
    MAX_ACTIVE_BUFFS: Infinity,
    SHIELD_DURATION: 22,
    ATTACK_SURGE_DURATION: 11,
    BASE_DRAW_CHARGE_TIME: 0.55,
    SHOT_COOLDOWN: 0.24,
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
        this.ctx.resume().catch(() => {});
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
   * 4. BUFF SYSTEM (13 BUFFS, STACKING, SYNERGIES)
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
      describe: (lv) => `Gây +${10 + lv * 6} sát thương lửa và thiêu đốt ${8 + lv * 5} DPS trong 3.2s.`,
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
        const slowPct = Math.min(84, 30 + lv * 9);
        const freezePct = Math.min(65, 20 + lv * 8);
        return (
          `Gây +${8 + lv * 4} sát thương băng, làm chậm ${slowPct}%` +
          (lv >= 3 ? ` & ${freezePct}% đóng băng.` : ".")
        );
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
      describe: (lv) => `Nhiễm độc cộng dồn gây ${7 + lv * 5} DPS trong 4s, xuyên qua giáp địch.`,
    },
    {
      id: "homing",
      name: "Homing Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "🎯",
      color: "#c084fc",
      maxLevel: Infinity,
      describe: (lv) => `Mũi tên tự uốn quỹ đạo nhẹ về mục tiêu gần nhất (tốc độ xoay cấp ${lv}).`,
    },
    {
      id: "piercing",
      name: "Piercing Arrow",
      category: "Điều hướng",
      catKey: "navigation",
      icon: "⚡",
      color: "#22d3ee",
      maxLevel: Infinity,
      describe: (lv) => `Xuyên qua tối đa ${lv} kẻ địch thêm (giữ 75% sát thương mỗi lần xuyên).`,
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
      describe: (lv) => `Tăng thêm +${lv} mũi tên mỗi phát bắn (cộng dồn vô hạn với Double/Triple).`,
    },
    {
      id: "power",
      name: "Power Shot",
      category: "Sức mạnh",
      catKey: "power",
      icon: "💥",
      color: "#f87171",
      maxLevel: Infinity,
      describe: (lv) => `Tăng +${lv * 20}% sát thương cơ bản của mọi mũi tên.`,
    },
    {
      id: "crit",
      name: "Critical Shot",
      category: "Sức mạnh",
      catKey: "power",
      icon: "🗡️",
      color: "#fb7185",
      maxLevel: Infinity,
      describe: (lv) => `Tăng +${Math.min(90, lv * 15)}% tỷ lệ chí mạng và tăng hệ số sát thương chí mạng.`,
    },
    {
      id: "explosive",
      name: "Explosive Arrow",
      category: "Sức mạnh",
      catKey: "power",
      icon: "💣",
      color: "#f97316",
      maxLevel: Infinity,
      describe: (lv) => `Tạo vụ nổ diện rộng (${Math.min(220, 65 + lv * 16)}px) gây ${24 + lv * 12} sát thương lan.`,
    },
    {
      id: "quickdraw",
      name: "Quick Draw",
      category: "Sức mạnh",
      catKey: "power",
      icon: "⏱️",
      color: "#60a5fa",
      maxLevel: Infinity,
      describe: (lv) => `Giảm ${Math.round((1 - 1 / (1 + lv * 0.25)) * 100)}% thời gian kéo cung đạt lực tối đa.`,
    },
    {
      id: "rapidfire",
      name: "Rapid Fire",
      category: "Sức mạnh",
      catKey: "power",
      icon: "⚡",
      color: "#facc15",
      maxLevel: Infinity,
      describe: (lv) => `Tăng tốc độ bắn ${Math.round((Math.min(3.5, 1 + lv * 0.3) - 1) * 100)}%; giảm thời gian hồi giữa các loạt tên.`,
    },
    {
      id: "longrange",
      name: "Long Range",
      category: "Sức mạnh",
      catKey: "power",
      icon: "🚀",
      color: "#34d399",
      maxLevel: Infinity,
      describe: (lv) => `Tăng +${lv * 14}% vận tốc ban đầu, giúp đường bay căng và xa hơn.`,
    },
    {
      id: "aegis",
      name: "Aegis Shield",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🛡️",
      color: "#38bdf8",
      maxLevel: Infinity,
      describe: (lv) => `Mỗi level nhận +${lv * 55} Shield tạm thời; lá chắn cộng dồn không giới hạn (22s).`,
    },
    {
      id: "lifesteal",
      name: "Bloodlust",
      category: "Sinh tồn",
      catKey: "defense",
      icon: "🩸",
      color: "#10b981",
      maxLevel: Infinity,
      describe: (lv) => `Hạ gục địch hồi ${Math.min(45, 1 + lv * 3)}% HP tối đa và tăng +${lv * 5}% hồi máu qua wave.`,
    },
    {
      id: "ironwill",
      name: "Iron Will",
      category: "Phòng thủ",
      catKey: "defense",
      icon: "🪨",
      color: "#94a3b8",
      maxLevel: Infinity,
      describe: (lv) => `Tăng +${lv * 15}% HP tối đa và giảm ${Math.min(65, lv * 10)}% sát thương nhận vào.`,
    },
    {
      id: "combofury",
      name: "Combo Fury",
      category: "Tấn công",
      catKey: "power",
      icon: "⚔️",
      color: "#fb7185",
      maxLevel: Infinity,
      describe: (lv) => `Mỗi phát bắn trúng liên tiếp tăng +${7 + lv * 3}% Attack (tối đa 5 tầng).`,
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

    getEligibleOptions(count = 3) {
      const pool = BUFF_CATALOG.filter((b) => this.getLevel(b.id) < b.maxLevel);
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
        1 + (lv("double") > 0 ? 1 : 0) + (lv("triple") > 0 ? 2 : 0) + lv("multishot"),
        1,
        11
      );
      const categoriesUsed = new Set(
        this.getOwnedList().map((item) => item.def.catKey)
      ).size;

      return {
        arrowCount,
        damageMult: 1 + lv("power") * 0.2,
        critChance: clamp(0.05 + lv("crit") * 0.15, 0.05, 0.95),
        critMult: 1.65 + lv("crit") * 0.25,
        speedMult: 1 + lv("longrange") * 0.14,
        drawRateMult: 1 + lv("quickdraw") * 0.25,
        fireRateMult: Math.min(3.5, 1 + lv("rapidfire") * 0.3),
        homingTurnRate: lv("homing") > 0 ? Math.min(4.8, 1.15 + lv("homing") * 0.55) : 0,
        pierceCount: lv("piercing"),
        explosiveLevel: lv("explosive"),
        fireLevel: lv("fire"),
        iceLevel: lv("ice"),
        poisonLevel: lv("poison"),
        aegisLevel: lv("aegis"),
        lifestealLevel: lv("lifesteal"),
        ironWillLevel: lv("ironwill"),
        comboFuryLevel: lv("combofury"),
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
    }

    getBowPos() {
      const shoulderY = this.y - 46;
      const shoulderX = this.x + 4;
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

    grantShield(amount, duration = CONFIG.SHIELD_DURATION) {
      this.shield += amount;
      this.shieldMax = Math.max(this.shieldMax, this.shield);
      this.shieldTimer = Math.max(this.shieldTimer, duration);
    }

    healPercent(pct) {
      const healAmount = Math.max(1, Math.round(this.maxHp * pct));
      const before = this.hp;
      this.hp = Math.min(this.maxHp, this.hp + healAmount);
      return this.hp - before;
    }

    syncMaxHp(ironWillLevel) {
      const targetMax = Math.round(CONFIG.PLAYER_MAX_HP * (1 + ironWillLevel * 0.15));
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

      if (this.shield > 0 && this.shieldTimer > 0) {
        this.shieldTimer = Math.max(0, this.shieldTimer - dt);
        if (this.shieldTimer === 0) {
          this.shield = 0;
          this.shieldMax = 0;
        }
      }
    }

    takeDamage(amount, ironWillLevel = 0) {
      const dr = Math.min(0.65, ironWillLevel * 0.1);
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

  class Enemy {
    constructor(id, typeDef, platform, waveScale, waveNumber) {
      this.id = id;
      this.type = typeDef.key;
      this.label = typeDef.label;
      this.platform = platform;
      this.scale = typeDef.scale;
      this.color = typeDef.color;
      this.accent = typeDef.accent;
      this.armor = typeDef.armor;
      this.scoreValue = Math.round(typeDef.scoreValue * (1 + (waveNumber - 1) * 0.08));

      this.maxHp = Math.round(typeDef.hp * waveScale);
      this.hp = this.maxHp;
      this.baseSpeed = typeDef.speed * (1 + Math.min(0.45, (waveNumber - 1) * 0.03));
      this.damage = Math.round(typeDef.damage * (1 + Math.min(0.6, (waveNumber - 1) * 0.05)));

      this.x = platform.x + platform.w * 0.5;
      this.y = platform.y; // Feet locked to platform surface
      this.patrolDir = Math.random() < 0.5 ? -1 : 1;
      this.patrolWait = randRange(0.2, 1.0);

      this.attackCooldown = randRange(1.4, typeDef.attackCd);
      this.maxAttackCd = Math.max(1.6, typeDef.attackCd - Math.min(0.7, waveNumber * 0.04));
      this.aimCharge = 0; // 0..1 telegraph before shooting
      this.isCharging = false;

      this.canDodge = typeDef.canDodge && (typeDef.key === "elite" || waveNumber >= 3);
      this.dodgeCd = 0;
      this.dodgeFlash = 0;

      // Elite special skill: arcane barrier + periodic twin-bolt attack
      this.eliteShield = typeDef.key === "elite" ? 1 : 0;
      this.attackCount = 0;

      // Status effects
      this.burn = null; // { dps, timer, tickAcc }
      this.chill = null; // { slow, timer }
      this.frozenTimer = 0;
      this.poison = null; // { dps, stacks, timer, tickAcc }

      this.hurtTimer = 0;
      this.dead = false;
      this.deathTimer = 0;
      this.animTime = randRange(0, 10);
      this.headshotDeath = false;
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

    update(dt, player, arrows, callbacks) {
      this.animTime += dt;
      if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
      if (this.dodgeCd > 0) this.dodgeCd = Math.max(0, this.dodgeCd - dt);
      if (this.dodgeFlash > 0) this.dodgeFlash = Math.max(0, this.dodgeFlash - dt);

      if (this.dead) {
        this.deathTimer += dt;
        return;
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
        return;
      }

      // Dodge reaction to incoming close arrow
      if (this.canDodge && this.dodgeCd <= 0) {
        for (let i = 0; i < arrows.length; i++) {
          const a = arrows[i];
          if (a.stuck || a.hitIds.has(this.id)) continue;
          if (a.vx > 0 && a.x < this.x && this.x - a.x < 175 && Math.abs(a.y - (this.y - 36)) < 75) {
            const margin = 22 * this.scale;
            const minX = this.platform.x + margin;
            const maxX = this.platform.x + this.platform.w - margin;
            const step = 52 * (Math.random() < 0.5 ? -1 : 1);
            let targetX = clamp(this.x + step, minX, maxX);
            if (Math.abs(targetX - this.x) < 18) {
              targetX = clamp(this.x - step, minX, maxX);
            }
            this.x = targetX;
            this.dodgeCd = this.type === "elite" ? 4.2 : 5.5;
            this.dodgeFlash = 0.28;
            callbacks.onDodge(this);
            break;
          }
        }
      }

      // Platform-constrained patrol movement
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

      // Attack cycle with clear telegraph
      if (!this.isCharging) {
        this.attackCooldown -= dt * moveMult;
        if (this.attackCooldown <= 0) {
          this.isCharging = true;
          this.aimCharge = 0;
        }
      } else {
        this.aimCharge += (dt * moveMult) / 1.05;
        if (this.aimCharge >= 1) {
          this.isCharging = false;
          this.aimCharge = 0;
          this.attackCooldown = this.maxAttackCd * randRange(0.85, 1.15);
          callbacks.onEnemyFire(this, player);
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
    constructor({ x, y, vx, vy, damage, mods, volleyId, endlessMode = false }) {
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

      this.remainingPierces = mods.pierceCount;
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
            if (d < 520 && d > 12) {
              const dot = (dx * dirX + dy * dirY) / d;
              if (dot > 0.2 && d < bestDist) {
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
        this.y > CONFIG.WORLD_H + 120 ||
        this.y < -900
      ) {
        this.remove = true;
      }
    }
  }

  class EnemyProjectile {
    constructor({ x, y, vx, vy, damage, color, radius = 6, kind = "arrow", endlessMode = false }) {
      this.x = x;
      this.y = y;
      this.prevX = x;
      this.prevY = y;
      this.vx = vx;
      this.vy = vy;
      this.damage = damage;
      this.color = color;
      this.radius = radius;
      this.kind = kind;
      this.endlessMode = endlessMode;
      this.angle = Math.atan2(vy, vx);
      this.trail = [{ x, y }];
      this.remove = false;
    }

    update(dt) {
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

      // 2. Enemy count: 1-3 per wave, ramping cleanly
      let enemyCount = 1;
      if (wave === 1) enemyCount = Math.random() < 0.55 ? 1 : 2;
      else if (wave <= 3) enemyCount = randInt(2, 3);
      else enemyCount = Math.random() < 0.25 ? 2 : 3;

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

      // 5. Spawn enemies on their platforms with progressive HP scaling
      const waveScale = (1 + (wave - 1) * 0.18) * Math.pow(1.09, Math.max(0, wave - 1));
      const enemies = enemyPlatforms.map((plat, idx) => {
        const typeKey = this.pickEnemyType(wave, idx);
        return new Enemy(this.nextEnemyId++, ENEMY_TYPES[typeKey], plat, waveScale, wave);
      });

      return { playerPlatform, platforms, obstacles, enemies, waveScale };
    }

    pickEnemyType(wave, slotIndex) {
      if (wave === 1) return "normal";
      if (wave === 2) return slotIndex === 0 ? "normal" : "fast";

      const roll = Math.random();
      if (wave === 3) {
        if (roll < 0.4) return "normal";
        if (roll < 0.72) return "fast";
        return "armored";
      }
      if (wave <= 5) {
        if (roll < 0.25) return "normal";
        if (roll < 0.5) return "fast";
        if (roll < 0.75) return "armored";
        if (roll < 0.92) return "tank";
        return "elite";
      }
      // Wave 6+ progressive elite/tank odds without sudden spikes
      const eliteChance = Math.min(0.32, 0.12 + (wave - 5) * 0.025);
      if (roll < eliteChance) return "elite";
      if (roll < eliteChance + 0.24) return "tank";
      if (roll < eliteChance + 0.48) return "armored";
      if (roll < eliteChance + 0.76) return "fast";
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
          h: 22,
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
      ctx.fillStyle = plat.kind === "player" ? "#38bdf8" : plat.kind === "terrain" ? "#34d399" : "#64748b";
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

      const mainColor = player.hurtTimer > 0 ? "#fb7185" : "#f8fafc";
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

      // Elite aura & arcane shield
      if (enemy.type === "elite" && !enemy.dead) {
        const pulse = 24 + Math.sin(time * 5) * 3;
        ctx.strokeStyle = enemy.eliteShield > 0 ? "rgba(250, 204, 21, 0.72)" : "rgba(168, 85, 247, 0.45)";
        ctx.lineWidth = enemy.eliteShield > 0 ? 3 : 2;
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
      ctx.lineWidth = enemy.type === "tank" ? 5.2 : 4.1;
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

      // Archetype visual identity
      if (enemy.type === "fast") {
        // Flowing cyan scarf
        ctx.strokeStyle = enemy.accent;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(2, shoulderY + 2);
        ctx.lineTo(15, shoulderY - 3 + Math.sin(time * 9) * 3);
        ctx.stroke();
      } else if (enemy.type === "armored") {
        // Shield + helmet visor
        ctx.fillStyle = "#64748b";
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 2;
        ctx.fillRect(-15, -49, 7, 26);
        ctx.strokeRect(-15, -49, 7, 26);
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
      }

      // Enemy weapon arm (aiming left toward player)
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, shoulderY + 2);
      ctx.lineTo(-14, shoulderY + 5);
      ctx.moveTo(0, shoulderY + 2);
      ctx.lineTo(8, shoulderY + 12);
      ctx.stroke();

      // Enemy attack telegraph ring when charging
      if (enemy.isCharging && !enemy.dead) {
        ctx.strokeStyle = `rgba(251, 113, 133, ${0.4 + enemy.aimCharge * 0.6})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(-16, shoulderY + 4, 5 + (1 - enemy.aimCharge) * 11, 0, Math.PI * 2);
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
        const barY = enemy.y - 78 * s - (enemy.type === "elite" ? 8 : 0);
        this.drawEntityHpBar(ctx, enemy.x, barY, 44 * Math.min(1.2, s), enemy.hp / enemy.maxHp, enemy.color);
        ctx.save();
        ctx.font = "700 10px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
        ctx.fillText(`${enemy.label.toUpperCase()} • ${enemy.hp}`, enemy.x, barY - 5);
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
      // Pull indicator ring at drag origin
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
      }

      // Power percentage label near player
      const pct = Math.round(player.drawRatio * 100);
      ctx.font = "800 13px 'Segoe UI', sans-serif";
      ctx.fillStyle = pct > 85 ? "#fbbf24" : "#38bdf8";
      ctx.textAlign = "center";
      ctx.fillText(`${pct}%`, player.x, player.y - 95);

      // Parabolic dotted trajectory matching exact physics
      const pts = preview.points;
      for (let i = 0; i < pts.length; i++) {
        const t = i / pts.length;
        const alpha = (1 - t) * 0.85;
        const radius = 3.6 * (1 - t * 0.45);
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
      if (proj.kind === "boulder") {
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

      // Aiming drag state
      this.pointer = {
        active: false,
        id: null,
        startX: 0,
        startY: 0,
        currX: 0,
        currY: 0,
        holdTime: 0,
      };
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
        if (this.state === GAME_STATE.BUFF_SELECT && ["1", "2", "3"].includes(e.key)) {
          e.preventDefault();
          this.chooseBuff(Number(e.key) - 1);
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
          this.player &&
          this.player.jumpCount < 2 &&
          !e.repeat
        ) {
          this.player.velocityY = this.player.jumpCount === 0 ? -440 : -410;
          this.player.jumpCount += 1;
          this.player.grounded = false;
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
      this.gold = 0;
      this.buffs.reset();
      this.score.resetRun();
      this.player = new Player(200, 480);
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
        this.showWaveBanner("SINH TỒN VÔ TẬN", "A/D hoặc ←/→ di chuyển • W hoặc ↑ nhảy hai lần • Chuột trái để bắn");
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

      // Apply Aegis Shield buff at wave start
      const mods = this.buffs.getModifiers();
      this.player.syncMaxHp(mods.ironWillLevel);
      if (mods.aegisLevel > 0) {
        const shieldAmt = 55 * mods.aegisLevel;
        this.player.grantShield(shieldAmt, CONFIG.SHIELD_DURATION);
        this.spawnFloatingText(this.player.x, this.player.y - 94, `🛡️ +${shieldAmt} SHIELD`, "#38bdf8", 13);
      }

      const enemyNames = [...new Set(this.enemies.map((e) => e.label))].join(" • ");
      const hpTag = arena.waveScale > 1.05 ? ` (HP ×${arena.waveScale.toFixed(1)})` : "";
      this.showWaveBanner(`WAVE ${waveNum}`, `${this.enemies.length} Kẻ địch: ${enemyNames}${hpTag}`);
      this.updateHUD();
    }

    updateEndlessPlayer(dt) {
      const moveLeft = this.keysDown.has("a") || this.keysDown.has("arrowleft");
      const moveRight = this.keysDown.has("d") || this.keysDown.has("arrowright");
      this.player.velocityX = (Number(moveRight) - Number(moveLeft)) * 235;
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

      if (!this.pointer.active) this.player.aimAngle = this.player.facing < 0 ? Math.PI : 0;
      this.terrainManager.ensureThrough(this.player.x + 2600);
      this.terrainManager.discardBehind(this.player.x);
      this.platforms = this.terrainManager.segments.map(({ platform }) => platform);

      this.wave = this.endlessLevel;
      this.endlessSpawnTimer -= dt;
      const aliveCount = this.enemies.filter((enemy) => !enemy.dead).length;
      const aliveLimit = 8 + this.wave * 3;
      if (this.endlessSpawnTimer <= 0 && aliveCount < aliveLimit) {
        this.spawnEndlessEnemies();
        this.endlessSpawnTimer = Math.max(0.7, 3.8 - this.wave * 0.1) + randRange(0, 0.8);
      }
      this.enemies = this.enemies.filter((enemy) => enemy.x > this.player.x - 1450);
    }

    spawnEndlessEnemies() {
      const maxBatch = Math.min(20, 4 + Math.floor((this.wave - 1) / 2));
      const batchSize = randInt(1, maxBatch);
      this.terrainManager.ensureThrough(this.player.x + 800 + batchSize * CONFIG.TERRAIN_SEGMENT_WIDTH);
      this.platforms = this.terrainManager.segments.map(({ platform }) => platform);
      for (let i = 0; i < batchSize; i++) {
        const spawnX = this.player.x + 540 + i * CONFIG.TERRAIN_SEGMENT_WIDTH;
        const segment = this.terrainManager.segmentAhead(spawnX);
        if (!segment) continue;

        const typeKey = this.waveManager.pickEnemyType(this.wave, i);
        const waveScale = (1 + (this.wave - 1) * 0.18) * Math.pow(1.09, Math.max(0, this.wave - 1));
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

    getXpToNextLevel() {
      return 100 + (this.endlessLevel - 1) * 35;
    }

    addEndlessExperience(enemy) {
      const xpByType = { normal: 12, fast: 16, armored: 22, tank: 30, elite: 45 };
      const earned = Math.round((xpByType[enemy.type] || 12) * (1 + (this.endlessLevel - 1) * 0.2));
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

    offerEndlessLevelUp() {
      const required = this.getXpToNextLevel();
      if (!this.endlessMode || this.endlessXp < required || this.state !== GAME_STATE.PLAYING) return;
      this.endlessXp -= required;
      this.endlessLevel += 1;
      this.audio.playBuffSelect();
      this.updateEndlessXpHud();
      if (this.endlessLevel === 2 && this.buffs.getLevel("homing") === 0) {
        this.buffs.add("homing");
        this.storage.recordBuff("homing");
        this.renderBuffStrip();
        this.spawnParticles(this.player.x, this.player.y - 42, "#c084fc", 24, 210);
        this.spawnFloatingText(this.player.x, this.player.y - 96, "HOMING ARROW Lv.1", "#c084fc", 16);
      }
      const options = this.buffs.getEligibleOptions(3);
      if (options.length > 0) {
        this.renderBuffSelection(options);
        this.dom.buffSubtitle.textContent = this.endlessLevel === 2
          ? "Homing Arrow Lv.1 đã được cấp miễn phí! Chọn thêm 1 buff ngẫu nhiên."
          : `Lên cấp ${this.endlessLevel}! Chọn 1 buff ngẫu nhiên để tiếp tục sinh tồn.`;
        this.showScreen(GAME_STATE.BUFF_SELECT);
      }
    }

    grantLevelAegisShield() {
      const aegisLevel = this.buffs.getLevel("aegis");
      if (aegisLevel === 0) return;
      const amount = aegisLevel * 55;
      this.player.grantShield(amount, CONFIG.SHIELD_DURATION);
      this.audio.playShieldUp();
      this.spawnParticles(this.player.x, this.player.y - 36, "#38bdf8", 20, 180);
      this.spawnFloatingText(this.player.x, this.player.y - 92, `🛡️ +${amount} SHIELD`, "#7dd3fc", 16);
      this.updateHUD();
    }

    fireAtNearestEnemy() {
      if (!this.player || this.player.cooldownTimer > 0 || this.state !== GAME_STATE.PLAYING) return;
      const direction = this.player.facing;
      const targets = this.enemies.filter(
        (enemy) => !enemy.dead && (enemy.x - this.player.x) * direction > 0
      );
      const target = targets.sort((a, b) => Math.abs(a.x - this.player.x) - Math.abs(b.x - this.player.x))[0];
      const shoulder = { x: this.player.x + 4, y: this.player.y - 46 };
      const targetX = target ? target.x : this.player.x + this.player.facing * 600;
      const targetY = target ? target.y - 42 * target.scale : shoulder.y - 70;
      const angle = clamp(
        Math.atan2(targetY - shoulder.y, targetX - shoulder.x),
        -Math.PI + 0.12,
        Math.PI - 0.12
      );
      this.player.aimAngle = angle;
      const bowPos = this.player.getBowPos();
      const mods = this.buffs.getModifiers();
      this.fireVolley({
        valid: true,
        angle,
        speed: CONFIG.MAX_SPEED * mods.speedMult,
        powerRatio: 1,
        bowPos,
        points: [],
      });
    }

    getEffectiveAttack() {
      if (!this.player) return CONFIG.BASE_ARROW_DAMAGE;
      const mods = this.buffs.getModifiers();
      const upgradeMult = 1 + this.player.attackUpgradeLevel * 0.12;
      const furyPerStack = mods.comboFuryLevel > 0 ? 0.07 + mods.comboFuryLevel * 0.03 : 0;
      const furyMult = 1 + this.player.comboFuryStacks * furyPerStack;
      const surgeMult = this.player.attackSurgeTimer > 0 ? 1.35 : 1;
      return CONFIG.BASE_ARROW_DAMAGE * upgradeMult * mods.damageMult * furyMult * surgeMult;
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
      this.player.grantShield(35, CONFIG.SHIELD_DURATION);
      this.audio.playShieldUp();
      this.refreshArmoryShop();
      this.updateHUD();
    }

    buyPercentHeal() {
      if (!this.player || this.player.hp >= this.player.maxHp) return;
      const cost = 25;
      if (this.gold < cost) return;
      this.gold -= cost;
      const healed = this.player.healPercent(0.25);
      this.audio.playHeal();
      this.dom.wcHealNote.textContent = `Đã hồi +${healed} HP (25% Max HP)!`;
      this.refreshArmoryShop();
      this.updateHUD();
    }

    refreshArmoryShop() {
      if (!this.player) return;
      const atkCost = this.getAtkUpgradeCost();
      const shieldCost = 30;
      const healCost = 25;
      const healAmt = Math.max(1, Math.round(this.player.maxHp * 0.25));

      this.dom.wcGold.textContent = this.gold;
      this.dom.shopAtkSub.textContent = `+12% ATK (Lv.${this.player.attackUpgradeLevel})`;
      this.dom.shopAtkCost.textContent = `🪙 ${atkCost}`;
      this.dom.btnUpAtk.disabled = this.gold < atkCost;

      this.dom.shopShieldSub.textContent = `+35 Shield (${CONFIG.SHIELD_DURATION}s)`;
      this.dom.shopShieldCost.textContent = `🪙 ${shieldCost}`;
      this.dom.btnUpShield.disabled = this.gold < shieldCost;

      this.dom.shopHealSub.textContent =
        this.player.hp >= this.player.maxHp ? "HP đã đầy" : `+${healAmt} HP`;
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
      if (this.player.cooldownTimer > 0) return;

      const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);

      // Start aiming either near player OR anywhere inside arena for smooth slingshot control
      this.pointer.active = true;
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
      if (!this.pointer.active || e.pointerId !== this.pointer.id) return;
      if (this.state !== GAME_STATE.PLAYING) {
        this.cancelAim();
        return;
      }
      const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
      this.pointer.currX = worldPt.x;
      this.pointer.currY = worldPt.y;
      this.recomputeAim();
    }

    onPointerUp(e) {
      if (!this.pointer.active || e.pointerId !== this.pointer.id) return;
      this.recomputeAim();

      if (this.state === GAME_STATE.PLAYING && this.aimPreview && this.aimPreview.valid && this.player.cooldownTimer <= 0) {
        this.fireVolley(this.aimPreview);
      } else if (this.state === GAME_STATE.PLAYING && this.player.cooldownTimer <= 0) {
        const worldPt = this.renderer.screenToWorld(e.clientX, e.clientY);
        this.fireAtPoint(worldPt.x, worldPt.y);
      }
      this.cancelAim();
    }

    fireAtPoint(targetX, targetY) {
      const shoulder = { x: this.player.x + 4, y: this.player.y - 46 };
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

    cancelAim() {
      this.pointer.active = false;
      this.pointer.id = null;
      this.aimPreview = null;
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
      const count = mods.arrowCount;
      const spreadStep = count === 2 ? 0.055 : 0.068;
      const volleyId = this.nextVolleyId++;

      const baseDamage = this.getEffectiveAttack() * (0.55 + 0.45 * preview.powerRatio);
      this.volleyOutcomes.set(volleyId, { remaining: count, hit: false });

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
          })
        );
      }

      this.player.recoilTimer = 0.14;
      this.player.cooldownTimer =
        CONFIG.SHOT_COOLDOWN / Math.max(1, mods.drawRateMult * mods.fireRateMult * 0.85);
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
            this.state === GAME_STATE.PLAYING && this.pointer.active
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

      if (this.pointer.active) {
        this.pointer.holdTime += dt;
        this.recomputeAim();
      }

      if (this.shake > 0) {
        this.shake = Math.max(0, this.shake - dt * 28);
      }

      this.player.update(dt);
      if (this.endlessMode) this.updateEndlessPlayer(dt);

      // Update enemies
      const enemyCallbacks = {
        onDodge: (enemy) => {
          this.spawnParticles(enemy.x, enemy.y - 34, "#22d3ee", 10, 140);
          this.spawnFloatingText(enemy.x, enemy.y - 76, "DODGE!", "#22d3ee", 13);
        },
        onEnemyFire: (enemy, player) => this.spawnEnemyProjectile(enemy, player),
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
      };

      for (let i = 0; i < this.enemies.length; i++) {
        this.enemies[i].update(dt, this.player, this.arrows, enemyCallbacks);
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

      // Update enemy projectiles & check collisions with player/world
      for (let i = 0; i < this.enemyProjectiles.length; i++) {
        const proj = this.enemyProjectiles[i];
        proj.update(dt);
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
            this.player.comboFuryStacks = Math.min(5, this.player.comboFuryStacks + 1);
          } else {
            this.player.comboFuryStacks = 0;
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
          earliestEnv = { t, kind: "obstacle" };
        }
      }

      for (let i = 0; i < this.platforms.length; i++) {
        const plat = this.platforms[i];
        const t = CollisionSystem.segmentIntersectsRect(x1, y1, x2, y2, plat.x, plat.y, plat.w, plat.h);
        if (t !== null && (!earliestEnv || t < earliestEnv.t)) {
          earliestEnv = { t, kind: "platform" };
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
          arrow.damage *= 0.75;
        } else {
          arrow.remove = true;
        }
        return;
      }

      if (earliestEnv) {
        const hitX = lerp(x1, x2, earliestEnv.t);
        const hitY = lerp(y1, y2, earliestEnv.t);
        arrow.x = hitX;
        arrow.y = hitY;
        arrow.stuck = true;
        this.spawnImpactEffect(hitX, hitY, "#cbd5e1");
        if (arrow.mods.explosiveLevel > 0) {
          this.triggerExplosion(hitX, hitY, arrow.mods.explosiveLevel, arrow.volleyId);
          arrow.remove = true;
        }
      }
    }

    resolveEnemyHit(arrow, enemy, hitX, hitY, isHeadshot) {
      const mods = arrow.mods;
      const isCrit = Math.random() < mods.critChance;
      let dmg = arrow.damage;
      if (isHeadshot) dmg *= CONFIG.HEADSHOT_MULT;
      if (isCrit) dmg *= mods.critMult;

      // Elemental upfront bonus
      if (mods.fireLevel > 0) dmg += 10 + mods.fireLevel * 6;
      if (mods.iceLevel > 0) dmg += 8 + mods.iceLevel * 4;

      const distance = Math.hypot(hitX - arrow.startX, hitY - arrow.startY);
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

      // Apply elemental statuses BEFORE checking death/explosive
      if (mods.fireLevel > 0) {
        enemy.burn = { dps: 8 + mods.fireLevel * 5, timer: 3.2, tickAcc: 0 };
        this.audio.playElemental("fire");
        this.spawnParticles(hitX, hitY, "#fb923c", 10, 150);
      }
      if (mods.iceLevel > 0) {
        const slow = clamp(0.3 + mods.iceLevel * 0.09, 0.3, 0.84);
        enemy.chill = { slow, timer: 3.4 };
        if (mods.iceLevel >= 3 && Math.random() < Math.min(0.65, 0.2 + mods.iceLevel * 0.08)) {
          enemy.frozenTimer = 1.6;
          this.spawnFloatingText(enemy.x, enemy.y - 84, "FROZEN!", "#7dd3fc", 13);
        }
        this.audio.playElemental("ice");
        this.spawnParticles(hitX, hitY, "#7dd3fc", 10, 140);
      }
      if (mods.poisonLevel > 0) {
        const addDps = 7 + mods.poisonLevel * 5;
        if (enemy.poison) {
          enemy.poison.dps = Math.min(addDps * 2.5, enemy.poison.dps + addDps * 0.65);
          enemy.poison.timer = 4.0;
        } else {
          enemy.poison = { dps: addDps, timer: 4.0, tickAcc: 0 };
        }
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
      this.spawnImpactEffect(hitX, hitY, isHeadshot ? "#fbbf24" : isCrit ? "#fb7185" : "#f8fafc", isHeadshot || isCrit);
      if (isHeadshot || isCrit) {
        this.shake = Math.max(this.shake, isHeadshot ? 6.5 : 4.5);
      }

      this.applyDamageToEnemy(enemy, Math.round(dmg), {
        isHeadshot,
        isCrit,
        bypassArmor: isCrit || mods.pierceCount > 0,
        volleyId: arrow.volleyId,
        color: isHeadshot ? "#fbbf24" : isCrit ? "#fb7185" : "#f8fafc",
      });

      // Display score popups stacked above enemy
      hitPopups.forEach((p, idx) => {
        this.spawnFloatingText(hitX, hitY - 24 - idx * 20, p.text, p.color, 13);
      });

      // Explosive AoE
      if (mods.explosiveLevel > 0) {
        this.triggerExplosion(hitX, hitY, mods.explosiveLevel, arrow.volleyId, enemy.id);
      }
    }

    triggerExplosion(cx, cy, level, volleyId, directEnemyId = null) {
      const radius = Math.min(220, 65 + level * 16);
      const splashDmg = Math.round((24 + level * 12) * this.buffs.getModifiers().damageMult);

      this.shockwaves.push({ x: cx, y: cy, radius, age: 0, maxAge: 0.34, color: "#f97316" });
      this.spawnParticles(cx, cy, "#fb923c", 22, 240);
      this.spawnParticles(cx, cy, "#fde047", 10, 170);
      this.shake = Math.max(this.shake, 9);
      this.audio.playExplosion();

      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.dead || e.id === directEnemyId) continue;
        const d = Math.hypot(e.x - cx, e.y - 35 * e.scale - cy);
        if (d <= radius) {
          const falloff = 1 - (d / radius) * 0.4;
          this.applyDamageToEnemy(e, Math.round(splashDmg * falloff), {
            isHeadshot: false,
            isCrit: false,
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

      const label = opts.isCrit && !opts.fromStatus ? `${dmg}!` : `${dmg}`;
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
        if (this.endlessMode) this.addEndlessExperience(enemy);

        // Award Gold for Armory upgrades
        const goldGain = Math.round(12 + enemy.scoreValue * 0.08);
        this.gold += goldGain;

        const mods = this.buffs.getModifiers();
        // Bloodlust: heal % Max HP on enemy kill
        if (mods.lifestealLevel > 0) {
          const healPct = Math.min(0.45, 0.01 + mods.lifestealLevel * 0.03);
          const healed = this.player.healPercent(healPct);
          if (healed > 0) {
            this.audio.playHeal();
            this.spawnParticles(this.player.x, this.player.y - 36, "#34d399", 10, 130);
            this.spawnFloatingText(this.player.x, this.player.y - 78, `+${healed} HP`, "#34d399", 14);
          }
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

    spawnEnemyProjectile(enemy, player) {
      enemy.attackCount += 1;
      const startX = enemy.x - 14 * enemy.scale;
      const startY = enemy.y - 43 * enemy.scale;

      // Solve ballistic trajectory to aim near player (with slight inaccuracy so it feels fair)
      const targetX = player.x + randRange(-26, 26);
      const targetY = player.y - 34 + randRange(-18, 14);
      const dx = targetX - startX; // negative (moving left)
      const dy = targetY - startY;

      const flightTime = clamp(Math.abs(dx) / 520 + randRange(0.15, 0.35), 0.7, 1.55);
      const baseVx = dx / flightTime;
      const baseVy = (dy - 0.5 * CONFIG.GRAVITY * flightTime * flightTime) / flightTime;

      const bolts = enemy.type === "elite" && enemy.attackCount % 2 === 0 ? 2 : 1;
      for (let b = 0; b < bolts; b++) {
        const vyOffset = bolts === 2 ? (b === 0 ? -55 : 55) : 0;
        this.enemyProjectiles.push(
          new EnemyProjectile({
            x: startX,
            y: startY,
            vx: baseVx,
            vy: baseVy + vyOffset,
            damage: enemy.damage,
            color: enemy.accent,
            radius: enemy.type === "tank" ? 8 : 5,
            kind: enemy.type === "tank" ? "boulder" : "arrow",
            endlessMode: this.endlessMode,
          })
        );
      }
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
        const mods = this.buffs.getModifiers();
        const hitResult = this.player.takeDamage(dmg, mods.ironWillLevel);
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
        }

        if (hitResult.hpDamage > 0) {
          this.audio.playPlayerHurt();
          this.spawnImpactEffect(this.player.x, this.player.y - 36, "#fb7185", true);
          this.spawnParticles(this.player.x, this.player.y - 36, "#fb7185", 14, 160);
          this.spawnFloatingText(this.player.x, this.player.y - 72, `-${hitResult.hpDamage}`, "#fb7185", 17);
        }
        this.updateHUD();

        if (hitResult.died) {
          this.triggerGameOver();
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
      const waveGold = 25 + this.wave * 5;
      this.gold += waveGold;
      const mods = this.buffs.getModifiers();
      const healPct = 0.1 + mods.lifestealLevel * 0.05;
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
      this.dom.buffCardsContainer.innerHTML = "";
      this.dom.buffSubtitle.textContent =
        "Nhấp/chạm vào thẻ hoặc nhấn phím 1, 2, 3 để chọn buff.";

      options.forEach((def, index) => {
        const curLv = this.buffs.getLevel(def.id);
        const nextLv = curLv + 1;
        const card = document.createElement("button");
        card.type = "button";
        card.className = "buff-card";
        card.style.setProperty("--card-accent", def.color);
        card.innerHTML = `
          <span class="buff-card-key">${index + 1}</span>
          <span class="buff-cat-pill">${def.category}</span>
          <div class="buff-icon-circle">${def.icon}</div>
          <div class="buff-card-name">${def.name}</div>
          <div class="buff-card-level">${curLv === 0 ? "Mới • Cấp 1" : `Nâng cấp: Lv.${curLv} → Lv.${nextLv}`}</div>
          <div class="buff-card-desc">${def.describe(nextLv)}</div>
          <div class="buff-card-cta">Chọn nâng cấp →</div>
        `;
        card.addEventListener("pointerup", (event) => {
          if (event.pointerType === "touch") this.chooseBuff(index);
        });
        card.addEventListener("click", () => this.chooseBuff(index));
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
