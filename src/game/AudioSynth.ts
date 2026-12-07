const MUTE_STORAGE_KEY = 'dao_chich_nong_san_muted_v1';
const VOLUME_STORAGE_KEY = 'dao_chich_nong_san_volume_v1';

export class AudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private volumePercent = 80; // 0..100 (80% -> 0.72 effective gain)
  private lastBarkTime = 0;

  constructor() {
    try {
      this.muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
      const savedVol = Number(window.localStorage.getItem(VOLUME_STORAGE_KEY));
      if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100) {
        this.volumePercent = Math.round(savedVol);
      }
    } catch {
      this.muted = false;
      this.volumePercent = 80;
    }

    // Automatically unlock AudioContext on the first user gesture
    const unlockOnce = () => {
      this.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volumePercent;
  }

  private getEffectiveGain(): number {
    return (this.volumePercent / 100) * 0.9;
  }

  public setVolume(percent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    this.volumePercent = clamped;
    if (clamped === 0) {
      this.muted = true;
    } else if (this.muted) {
      this.muted = false;
    }
    this.unlock();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.getEffectiveGain(),
        this.ctx.currentTime,
        0.02
      );
    }
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
      window.localStorage.setItem(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted && this.volumePercent === 0) {
      this.volumePercent = 60;
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.getEffectiveGain(),
        this.ctx.currentTime,
        0.02
      );
    }
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(this.volumePercent));
    } catch {
      // Ignore storage errors
    }
  }

  public toggleMute(): boolean {
    this.unlock();
    this.setMuted(!this.muted);
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.getEffectiveGain();

      // Soft limiter so overlapping barks + gunshots never clip
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.005;
      comp.release.value = 0.12;

      master.connect(comp);
      comp.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createWhiteNoiseBuffer(ctx, 1.0);
      return ctx;
    } catch {
      return null;
    }
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private ready(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return { ctx, out: this.masterGain };
  }

  // =========================================================================
  // 1. TIẾNG CHÓ SỦA CẢNH BÁO — 3 tiếng dồn dập cách nhau 180ms
  //    Sawtooth 380Hz -> 110Hz + bandpass white noise cho âm gầm gừ rõ ràng
  // =========================================================================
  public playDogBarkAlert(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const nowMs = performance.now();
    if (nowMs - this.lastBarkTime < 750) return;
    this.lastBarkTime = nowMs;

    const { ctx, out } = r;
    const startBase = ctx.currentTime + 0.01;
    const barkOffsets = [0, 0.18, 0.36]; // 3 rapid barks spaced 180ms apart
    const pitchScale = [1.04, 1.0, 0.95];

    for (let i = 0; i < barkOffsets.length; i++) {
      const t = startBase + barkOffsets[i];
      const dur = 0.145;
      const ps = pitchScale[i];

      // Sawtooth vocal growl sweeping rapidly from 380Hz down to 110Hz
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(380 * ps, t);
      osc.frequency.exponentialRampToValueAtTime(220 * ps, t + 0.045);
      osc.frequency.exponentialRampToValueAtTime(110 * ps, t + dur);

      const vocalFilter = ctx.createBiquadFilter();
      vocalFilter.type = 'bandpass';
      vocalFilter.frequency.setValueAtTime(720 * ps, t);
      vocalFilter.frequency.exponentialRampToValueAtTime(320 * ps, t + dur);
      vocalFilter.Q.value = 2.4;

      const oscGain = ctx.createGain();
      oscGain.gain.setValueAtTime(0.0001, t);
      oscGain.gain.linearRampToValueAtTime(0.55, t + 0.014);
      oscGain.gain.exponentialRampToValueAtTime(0.001, t + dur);

      osc.connect(vocalFilter);
      vocalFilter.connect(oscGain);
      oscGain.connect(out);

      osc.start(t);
      osc.stop(t + dur + 0.015);

      // Bandpass white noise bark rasp mixed in for sharp startled bite
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(950 * ps, t);
      noiseFilter.frequency.exponentialRampToValueAtTime(420 * ps, t + dur);
      noiseFilter.Q.value = 1.9;

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.0001, t);
      noiseGain.gain.linearRampToValueAtTime(0.38, t + 0.012);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.92);

      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(out);

      noise.start(t);
      noise.stop(t + dur + 0.015);
    }
  }

  // =========================================================================
  // 2. TIẾNG SÚNG — White noise burst 150ms decay + sub-bass punch 120Hz -> 30Hz
  // =========================================================================
  public playGunshot(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    // White noise crack burst with 150ms decay
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'lowpass';
    crackFilter.frequency.setValueAtTime(3400, t);
    crackFilter.frequency.exponentialRampToValueAtTime(480, t + 0.15);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, t);
    noiseGain.gain.linearRampToValueAtTime(0.62, t + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

    noise.connect(crackFilter);
    crackFilter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(t);
    noise.stop(t + 0.165);

    // Sub-bass punch 120Hz -> 30Hz
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120, t);
    sub.frequency.exponentialRampToValueAtTime(30, t + 0.14);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, t);
    subGain.gain.linearRampToValueAtTime(0.68, t + 0.005);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

    sub.connect(subGain);
    subGain.connect(out);
    sub.start(t);
    sub.stop(t + 0.165);
  }

  // =========================================================================
  // 2b. SÚNG LIÊN THANH FPS (BẢO VỆ) — Nhanh, gọn, uy lực, đỡ chói khi sấy
  // =========================================================================
  public playFpsRifleShot(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;
    const jitter = 0.94 + Math.random() * 0.12;

    // Tight snappy crack burst (75ms decay for rapid-fire clarity)
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(2400 * jitter, t);
    crackFilter.frequency.exponentialRampToValueAtTime(620 * jitter, t + 0.075);
    crackFilter.Q.value = 1.05;

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, t);
    noiseGain.gain.linearRampToValueAtTime(0.42, t + 0.003);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.078);

    noise.connect(crackFilter);
    crackFilter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(t);
    noise.stop(t + 0.088);

    // Compact mechanical punch 175Hz -> 48Hz
    const punch = ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(175 * jitter, t);
    punch.frequency.exponentialRampToValueAtTime(48, t + 0.068);

    const punchGain = ctx.createGain();
    punchGain.gain.setValueAtTime(0.0001, t);
    punchGain.gain.linearRampToValueAtTime(0.36, t + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.072);

    punch.connect(punchGain);
    punchGain.connect(out);
    punch.start(t);
    punch.stop(t + 0.082);
  }

  // =========================================================================
  // 2c. HITMARKER FPS — Tích nhẹ khi trúng thân, "DING!" kim loại khi Headshot!
  // =========================================================================
  public playHitmarker(isHeadshot: boolean): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.002;

    if (isHeadshot) {
      // Crisp metallic headshot DING! (two high harmonic tones + sharp attack)
      const tones = [
        { freq: 1860, dur: 0.19, gain: 0.36, type: 'triangle' as OscillatorType },
        { freq: 2790, dur: 0.16, gain: 0.28, type: 'sine' as OscillatorType },
        { freq: 930, dur: 0.06, gain: 0.24, type: 'square' as OscillatorType },
      ];
      for (const tone of tones) {
        const osc = ctx.createOscillator();
        osc.type = tone.type;
        osc.frequency.setValueAtTime(tone.freq, t);
        osc.frequency.exponentialRampToValueAtTime(tone.freq * 0.94, t + tone.dur);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(tone.gain, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.001, t + tone.dur);

        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + tone.dur + 0.015);
      }
      return;
    }

    // Crisp body hitmarker tick
    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(1480, t);
    tick.frequency.exponentialRampToValueAtTime(760, t + 0.032);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);

    tick.connect(g);
    g.connect(out);
    tick.start(t);
    tick.stop(t + 0.042);
  }

  // =========================================================================
  // 2d. NẠP ĐẠN FPS (BẢO VỆ) — Tháo băng đạn & kéo khóa nòng khi nạp xong 3s!
  // =========================================================================
  public playReloadStart(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    // Crisp metallic mag-release double click
    const clicks = [
      { freq: 620, endFreq: 310, offset: 0, dur: 0.055, gain: 0.24 },
      { freq: 440, endFreq: 210, offset: 0.085, dur: 0.075, gain: 0.2 },
    ];
    for (const c of clicks) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(c.freq, t + c.offset);
      osc.frequency.exponentialRampToValueAtTime(c.endFreq, t + c.offset + c.dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + c.offset);
      g.gain.linearRampToValueAtTime(c.gain, t + c.offset + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, t + c.offset + c.dur);
      osc.connect(g);
      g.connect(out);
      osc.start(t + c.offset);
      osc.stop(t + c.offset + c.dur + 0.01);
    }
  }

  public playReloadComplete(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;

    // Tactical bolt-rack "CHK-CLACK!" signaling 30/∞ magazine ready!
    const steps = [
      { freq: 520, endFreq: 880, offset: 0, dur: 0.06, gain: 0.24 },
      { freq: 1120, endFreq: 690, offset: 0.08, dur: 0.09, gain: 0.3 },
    ];
    for (const s of steps) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(s.freq, t + s.offset);
      osc.frequency.exponentialRampToValueAtTime(s.endFreq, t + s.offset + s.dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, t + s.offset);
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + s.offset);
      g.gain.linearRampToValueAtTime(s.gain, t + s.offset + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + s.offset + s.dur);
      osc.connect(bp);
      bp.connect(g);
      g.connect(out);
      osc.start(t + s.offset);
      osc.stop(t + s.offset + s.dur + 0.012);
    }
  }

  // =========================================================================
  // 3. TIẾNG HÁI ĐỒ — Âm pop ngắn gọn + tiếng lá sột soạt nhẹ
  // =========================================================================
  public playHarvest(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    // Crisp rising pop blip
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(760, t + 0.075);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.36, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);

    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.11);

    // Soft leaf rustle snap
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2200, t);
    hp.Q.value = 1.4;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.12, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    noise.connect(hp);
    hp.connect(ng);
    ng.connect(out);
    noise.start(t);
    noise.stop(t + 0.065);
  }

  // =========================================================================
  // 4. TIẾNG BÁN ĐỒ / THU TIỀN — Chuỗi 2 nốt cao C6 -> E6 kiểu máy tính tiền
  // =========================================================================
  public playCashRegister(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t0 = ctx.currentTime + 0.005;
    // C6 (1046.5 Hz) -> E6 (1318.5 Hz)
    const notes = [
      { freq: 1046.5, start: 0, dur: 0.16, gain: 0.34 },
      { freq: 1318.5, start: 0.085, dur: 0.32, gain: 0.4 },
    ];

    for (const n of notes) {
      const t = t0 + n.start;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, t);

      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(n.freq * 2, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(n.gain, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + n.dur);

      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.linearRampToValueAtTime(n.gain * 0.32, t + 0.006);
      og.gain.exponentialRampToValueAtTime(0.001, t + n.dur * 0.65);

      osc.connect(g);
      g.connect(out);
      overtone.connect(og);
      og.connect(out);

      osc.start(t);
      osc.stop(t + n.dur + 0.02);
      overtone.start(t);
      overtone.stop(t + n.dur + 0.02);
    }
  }

  // =========================================================================
  // 5. TIẾNG NÂNG CẤP THÀNH CÔNG — Chime tươi sáng
  // =========================================================================
  public playUpgradeSuccess(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t0 = ctx.currentTime + 0.005;
    const freqs = [523.25, 659.25, 783.99, 1046.5]; // C5 -> E5 -> G5 -> C6

    freqs.forEach((f, idx) => {
      const t = t0 + idx * 0.065;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  // =========================================================================
  // 6. TIẾNG BƯỚC CHÂN — Âm thịch đất nhẹ theo nhịp đi / chạy
  // =========================================================================
  public playFootstep(isSprinting: boolean): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;
    const pitchJitter = 0.88 + Math.random() * 0.24;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime((isSprinting ? 480 : 340) * pitchJitter, t);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(isSprinting ? 0.14 : 0.085, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    noise.connect(lp);
    lp.connect(g);
    g.connect(out);
    noise.start(t);
    noise.stop(t + 0.065);
  }

  // =========================================================================
  // 7. TIẾNG TRÚNG ĐẠN & TIẾNG BÁO LỖI NHẸ
  // =========================================================================
  public playPlayerHit(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.18);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, t);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.45, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);

    osc.connect(lp);
    lp.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.21);
  }

  public playError(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.setValueAtTime(150, t + 0.07);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 600;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

    osc.connect(lp);
    lp.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  // =========================================================================
  // 8. TIẾNG BẬT/TẮT ĐÈN PIN [F] & TIẾNG NHẢY [SPACE]
  // =========================================================================
  public playFlashlightClick(isOn: boolean): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(isOn ? 1450 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(isOn ? 620 : 420, t + 0.028);

    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = isOn ? 1600 : 1050;
    hp.Q.value = 1.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.24, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);

    osc.connect(hp);
    hp.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.038);
  }

  public playJump(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, t);
    osc.frequency.exponentialRampToValueAtTime(320, t + 0.11);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  /** Looping soft leafy rustle played while actively harvesting crops in the night */
  public playHarvestRustle(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;
    const jitter = 0.86 + Math.random() * 0.28;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 * jitter, t);
    bp.frequency.exponentialRampToValueAtTime(2800 * jitter, t + 0.055);
    bp.frequency.exponentialRampToValueAtTime(1350 * jitter, t + 0.11);
    bp.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.115);

    noise.connect(bp);
    bp.connect(g);
    g.connect(out);
    noise.start(t);
    noise.stop(t + 0.13);
  }

  // =========================================================================
  // 9. TIẾNG ĐỔI VŨ KHÍ [1/2], TIẾNG VUNG DAO/GẬY & TIẾNG CHÓ BỊ CHOÁNG
  // =========================================================================
  public playWeaponEquip(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.045);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.2, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);

    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  public playWeaponSwing(weapon: 'knife' | 'stick'): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.003;
    const isStick = weapon === 'stick';
    const dur = isStick ? 0.19 : 0.13;

    // Bandpass air-whoosh noise
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isStick ? 420 : 1200, t);
    bp.frequency.exponentialRampToValueAtTime(isStick ? 920 : 2800, t + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(isStick ? 240 : 620, t + dur);
    bp.Q.value = isStick ? 1.5 : 2.2;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(isStick ? 0.42 : 0.34, t + dur * 0.28);
    ng.gain.exponentialRampToValueAtTime(0.001, t + dur);

    noise.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    noise.start(t);
    noise.stop(t + dur + 0.02);
  }

  public playDogStunned(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;

    // 1. Solid melee impact thud
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(165, t);
    thud.frequency.exponentialRampToValueAtTime(48, t + 0.11);

    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.linearRampToValueAtTime(0.55, t + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    thud.connect(tg);
    tg.connect(out);
    thud.start(t);
    thud.stop(t + 0.13);

    // 2. Short startled dog yelp (580Hz -> 240Hz)
    const yelp = ctx.createOscillator();
    yelp.type = 'sawtooth';
    yelp.frequency.setValueAtTime(580, t + 0.025);
    yelp.frequency.exponentialRampToValueAtTime(240, t + 0.24);

    const yFilter = ctx.createBiquadFilter();
    yFilter.type = 'bandpass';
    yFilter.frequency.setValueAtTime(920, t + 0.025);
    yFilter.Q.value = 2.6;

    const yg = ctx.createGain();
    yg.gain.setValueAtTime(0.0001, t + 0.025);
    yg.gain.linearRampToValueAtTime(0.32, t + 0.045);
    yg.gain.exponentialRampToValueAtTime(0.001, t + 0.25);

    yelp.connect(yFilter);
    yFilter.connect(yg);
    yg.connect(out);
    yelp.start(t + 0.025);
    yelp.stop(t + 0.26);

    // 3. Comic dizzy star sparkle chime
    const chimeFreqs = [880, 1174.66, 1396.91];
    chimeFreqs.forEach((f, idx) => {
      const ct = t + 0.09 + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, ct);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, ct);
      cg.gain.linearRampToValueAtTime(0.14, ct + 0.008);
      cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.14);
      osc.connect(cg);
      cg.connect(out);
      osc.start(ct);
      osc.stop(ct + 0.15);
    });
  }

  /** Heavy comic bonk + dizzy stars chime when stunning a human Guard NPC for 5s */
  public playGuardStunned(): void {
    const r = this.ready();
    if (!r) return;

    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;

    // 1. Hollow wood/bonk punch (240Hz -> 95Hz)
    const bonk = ctx.createOscillator();
    bonk.type = 'triangle';
    bonk.frequency.setValueAtTime(240, t);
    bonk.frequency.exponentialRampToValueAtTime(95, t + 0.13);

    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.linearRampToValueAtTime(0.62, t + 0.006);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

    bonk.connect(bg);
    bg.connect(out);
    bonk.start(t);
    bonk.stop(t + 0.16);

    // 2. Crisp descending dizzy star sparkle (G5 -> B5 -> D6 -> G6)
    const freqs = [783.99, 987.77, 1174.66, 1567.98];
    freqs.forEach((f, idx) => {
      const ct = t + 0.06 + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, ct);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, ct);
      cg.gain.linearRampToValueAtTime(0.16, ct + 0.008);
      cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.18);
      osc.connect(cg);
      cg.connect(out);
      osc.start(ct);
      osc.stop(ct + 0.2);
    });
  }

  // =========================================================================
  // PHASE B SFX: MAP EVENTS, TACTICAL GADGETS & FUNNY EMOTES
  // =========================================================================

  /** Magical golden chime when Golden Durian ($150) spawns or is claimed */
  public playGoldenDurianChime(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t0 = ctx.currentTime + 0.01;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, idx) => {
      const t = t0 + idx * 0.07;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  /** Eerie low crimson horn + wolf howl when Blood Moon activates */
  public playBloodMoonHowl(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.01;

    // Deep ominous bass drone
    const horn = ctx.createOscillator();
    horn.type = 'sawtooth';
    horn.frequency.setValueAtTime(92, t);
    horn.frequency.exponentialRampToValueAtTime(72, t + 0.9);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, t);
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.0001, t);
    hg.gain.linearRampToValueAtTime(0.36, t + 0.14);
    hg.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    horn.connect(lp);
    lp.connect(hg);
    hg.connect(out);
    horn.start(t);
    horn.stop(t + 1.0);

    // Rising wolf howl sweep
    const howl = ctx.createOscillator();
    howl.type = 'triangle';
    howl.frequency.setValueAtTime(280, t + 0.12);
    howl.frequency.exponentialRampToValueAtTime(560, t + 0.45);
    howl.frequency.exponentialRampToValueAtTime(390, t + 0.95);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.0001, t + 0.12);
    wg.gain.linearRampToValueAtTime(0.28, t + 0.28);
    wg.gain.exponentialRampToValueAtTime(0.001, t + 0.98);
    howl.connect(wg);
    wg.connect(out);
    howl.start(t + 0.12);
    howl.stop(t + 1.02);
  }

  /** Soft billowing poof for Smoke Bomb or Decoy Clone pop */
  public playSmokePoof(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.35);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.45, t + 0.02);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    noise.start(t);
    noise.stop(t + 0.4);
  }

  /** Sharp metallic jaw snap when a Bear Trap catches a Thief */
  public playTrapSnap(): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.004;

    const clang = ctx.createOscillator();
    clang.type = 'square';
    clang.frequency.setValueAtTime(720, t);
    clang.frequency.exponentialRampToValueAtTime(140, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.55, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    clang.connect(g);
    g.connect(out);
    clang.start(t);
    clang.stop(t + 0.18);

    const crunch = ctx.createBufferSource();
    crunch.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1800, t);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.42, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    crunch.connect(hp);
    hp.connect(cg);
    cg.connect(out);
    crunch.start(t);
    crunch.stop(t + 0.12);
  }

  /** Piercing trilling police/guard alarm whistle */
  public playAlarmWhistle(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2450, t);
    osc.frequency.setValueAtTime(2720, t + 0.16);
    osc.frequency.setValueAtTime(2500, t + 0.34);

    // Classic whistle pea trill via LFO
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 34;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.025);
    g.gain.setValueAtTime(0.3, t + 0.44);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.56);

    osc.connect(g);
    g.connect(out);
    lfo.start(t);
    osc.start(t);
    lfo.stop(t + 0.58);
    osc.stop(t + 0.58);
  }

  /** Playful comic sound effects for Quick-Chat Emotes */
  public playEmoteSound(emoteId: string): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime + 0.005;

    if (emoteId === 'bark') {
      this.playDogBarkAlert();
      return;
    }
    if (emoteId === 'halt') {
      this.playAlarmWhistle();
      return;
    }

    const melodies: Record<string, number[]> = {
      mercy: [640, 880, 560, 740],
      taunt: [587.33, 493.88, 659.25, 493.88, 587.33],
      durian: [523.25, 659.25, 783.99, 1046.5],
      dance: [440, 554.37, 659.25, 880, 659.25],
    };
    const seq = melodies[emoteId] ?? [520, 660];
    seq.forEach((freq, idx) => {
      const st = t + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = emoteId === 'taunt' ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(freq, st);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(emoteId === 'taunt' ? 0.14 : 0.24, st + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.095);
      osc.connect(g);
      g.connect(out);
      osc.start(st);
      osc.stop(st + 0.11);
    });
  }

  /** Triumphant chord fanfare for 6-minute Match MVP Summary */
  public playMatchFanfare(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const t0 = ctx.currentTime + 0.01;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((f, idx) => {
      const t = t0 + idx * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }
}
