import type { GameStateSnapshot, PlayerTelemetry } from '../types';

export interface TouchControlsCallbacks {
  onMove: (right: number, forward: number) => void;
  onSprintChange: (sprinting: boolean) => void;
  onCameraOrbit: (dx: number, dy: number) => void;
  onJump: () => void;
  onFlashlightToggle: () => void;
  onInteractPress: () => void;
  onInteractRelease: () => void;
  onPrimaryAction: () => void;
  onOpenShop: () => void;
  onCycleWeapon: () => void;
}

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

/**
 * Multi-touch Mobile Controller Overlay:
 *  - Left bottom Virtual Joystick (independent touch ID, proportional 360° + auto-sprint rim)
 *  - Right screen drag pad for smooth 360° camera orbit (independent touch ID)
 *  - Ergonomic role-aware action buttons (Jump, Sprint, Flashlight, Harvest/Shop, Shoot/Melee, Swap Weapon)
 */
export class TouchControls {
  private readonly container: HTMLDivElement;
  private readonly lookSurface: HTMLDivElement;
  private readonly joyBase: HTMLDivElement;
  private readonly joyKnob: HTMLDivElement;

  private readonly primaryBtn: HTMLButtonElement;
  private readonly primaryIconEl: HTMLElement;
  private readonly primaryLabelEl: HTMLElement;
  private readonly secondaryBtn: HTMLButtonElement;
  private readonly secondaryIconEl: HTMLElement;
  private readonly secondaryLabelEl: HTMLElement;
  private readonly swapWeaponBtn: HTMLButtonElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly sprintBtn: HTMLButtonElement;
  private readonly flashBtn: HTMLButtonElement;

  private enabled: boolean;
  private visibleNow = false;

  // Independent multi-touch tracking
  private joyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyMaxRadius = 46;
  private joyAutoSprint = false;
  private sprintLock = false;

  private lookTouchId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: TouchControlsCallbacks
  ) {
    this.enabled = detectTouchDevice();

    this.container = document.createElement('div');
    this.container.id = 'mobile-touch-controls';
    this.container.className = 'hidden pointer-events-none fixed inset-0 z-20 select-none';
    this.container.innerHTML = `
      <!-- Right-Side Invisible Camera Drag Surface -->
      <div
        id="touch-look-surface"
        class="pointer-events-auto fixed top-16 bottom-0 right-0 left-[42%] z-0"
        style="touch-action: none;"
      ></div>

      <!-- Left Virtual Joystick -->
      <div
        id="touch-joy-base"
        class="pointer-events-auto fixed bottom-6 left-5 z-10 w-[132px] h-[132px] rounded-full bg-[#0f1322]/55 border-2 border-white/20 backdrop-blur-[2px] flex items-center justify-center shadow-[0_8px_28px_rgba(0,0,0,0.55)]"
        style="touch-action: none;"
      >
        <div class="pointer-events-none w-[78px] h-[78px] rounded-full border border-dashed border-white/15"></div>
        <div
          id="touch-joy-knob"
          class="pointer-events-none absolute w-[52px] h-[52px] rounded-full bg-gradient-to-br from-amber-300/90 to-amber-500/85 border-2 border-white/75 shadow-[0_0_18px_rgba(251,191,36,0.45)] transition-transform duration-75"
          style="transform: translate(0px, 0px);"
        ></div>
      </div>

      <!-- Right Action Buttons Cluster -->
      <div class="fixed bottom-5 right-4 z-10 flex flex-col items-end gap-2.5 pointer-events-none">
        <!-- Upper utility row: Swap Weapon + Flashlight + Sprint -->
        <div class="flex items-center gap-2 pointer-events-none">
          <button
            type="button"
            id="touch-btn-swap"
            class="hidden pointer-events-auto w-11 h-11 rounded-full bg-[#15192b]/82 border border-amber-300/50 text-amber-200 flex flex-col items-center justify-center text-[10px] font-extrabold shadow-lg active:scale-90 transition"
            style="touch-action: none;"
          >
            <span class="text-sm leading-none">🔄</span>
            <span class="text-[8px] mt-0.5">ĐỔI</span>
          </button>

          <button
            type="button"
            id="touch-btn-flash"
            class="pointer-events-auto w-12 h-12 rounded-full bg-amber-400/25 border-2 border-amber-300/65 text-amber-100 flex flex-col items-center justify-center shadow-lg active:scale-90 transition"
            style="touch-action: none;"
          >
            <span class="text-base leading-none">🔦</span>
            <span class="text-[8px] font-extrabold mt-0.5">ĐÈN</span>
          </button>

          <button
            type="button"
            id="touch-btn-sprint"
            class="pointer-events-auto w-12 h-12 rounded-full bg-[#15192b]/78 border-2 border-white/25 text-white/85 flex flex-col items-center justify-center shadow-lg active:scale-90 transition"
            style="touch-action: none;"
          >
            <span class="text-base leading-none">⚡</span>
            <span class="text-[8px] font-extrabold mt-0.5">CHẠY</span>
          </button>
        </div>

        <!-- Lower combat & jump arc -->
        <div class="flex items-end gap-2.5 pointer-events-none">
          <button
            type="button"
            id="touch-btn-secondary"
            class="pointer-events-auto w-14 h-14 rounded-full bg-rose-500/30 border-2 border-rose-300/70 text-rose-100 flex flex-col items-center justify-center shadow-xl active:scale-90 transition"
            style="touch-action: none;"
          >
            <span id="touch-secondary-icon" class="text-lg leading-none">⚔️</span>
            <span id="touch-secondary-label" class="text-[9px] font-black mt-0.5">ĐÁNH</span>
          </button>

          <button
            type="button"
            id="touch-btn-jump"
            class="pointer-events-auto w-14 h-14 rounded-full bg-sky-500/28 border-2 border-sky-300/65 text-sky-100 flex flex-col items-center justify-center shadow-xl active:scale-90 transition"
            style="touch-action: none;"
          >
            <span class="text-lg leading-none">🦘</span>
            <span class="text-[9px] font-black mt-0.5">NHẢY</span>
          </button>

          <button
            type="button"
            id="touch-btn-primary"
            class="pointer-events-auto w-[70px] h-[70px] rounded-full bg-gradient-to-br from-emerald-400/85 to-teal-500/85 border-2 border-white/80 text-[#081018] flex flex-col items-center justify-center shadow-[0_0_24px_rgba(52,211,153,0.45)] active:scale-90 transition"
            style="touch-action: none;"
          >
            <span id="touch-primary-icon" class="text-2xl leading-none">🌾</span>
            <span id="touch-primary-label" class="text-[10px] font-black mt-0.5">HÁI</span>
          </button>
        </div>
      </div>
    `;

    parent.appendChild(this.container);

    this.lookSurface = document.getElementById('touch-look-surface') as HTMLDivElement;
    this.joyBase = document.getElementById('touch-joy-base') as HTMLDivElement;
    this.joyKnob = document.getElementById('touch-joy-knob') as HTMLDivElement;

    this.primaryBtn = document.getElementById('touch-btn-primary') as HTMLButtonElement;
    this.primaryIconEl = document.getElementById('touch-primary-icon')!;
    this.primaryLabelEl = document.getElementById('touch-primary-label')!;
    this.secondaryBtn = document.getElementById('touch-btn-secondary') as HTMLButtonElement;
    this.secondaryIconEl = document.getElementById('touch-secondary-icon')!;
    this.secondaryLabelEl = document.getElementById('touch-secondary-label')!;
    this.swapWeaponBtn = document.getElementById('touch-btn-swap') as HTMLButtonElement;
    this.jumpBtn = document.getElementById('touch-btn-jump') as HTMLButtonElement;
    this.sprintBtn = document.getElementById('touch-btn-sprint') as HTMLButtonElement;
    this.flashBtn = document.getElementById('touch-btn-flash') as HTMLButtonElement;

    this.bindTouchEvents();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.releaseAllTouches();
      this.container.classList.add('hidden');
      this.visibleNow = false;
    }
  }

  public toggleEnabled(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  private emitEffectiveSprint(): void {
    this.callbacks.onSprintChange(this.sprintLock || this.joyAutoSprint);
  }

  private releaseAllTouches(): void {
    this.joyTouchId = null;
    this.lookTouchId = null;
    this.joyAutoSprint = false;
    this.sprintLock = false;
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.joyBase.classList.remove('border-amber-300/80');
    this.joyBase.classList.add('border-white/20');
    this.callbacks.onMove(0, 0);
    this.callbacks.onSprintChange(false);
    this.callbacks.onInteractRelease();
  }

  private bindTouchEvents(): void {
    // 1. Virtual Joystick (left thumb)
    this.joyBase.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.joyTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.joyTouchId = t.identifier;
        const rect = this.joyBase.getBoundingClientRect();
        this.joyOriginX = rect.left + rect.width * 0.5;
        this.joyOriginY = rect.top + rect.height * 0.5;
        this.updateJoystickFromPoint(t.clientX, t.clientY);
      },
      { passive: false }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (!this.visibleNow) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.joyTouchId) {
            e.preventDefault();
            this.updateJoystickFromPoint(t.clientX, t.clientY);
          } else if (t.identifier === this.lookTouchId) {
            e.preventDefault();
            const dx = t.clientX - this.lastLookX;
            const dy = t.clientY - this.lastLookY;
            this.lastLookX = t.clientX;
            this.lastLookY = t.clientY;
            this.callbacks.onCameraOrbit(dx, dy);
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.joyTouchId) {
          this.joyTouchId = null;
          this.joyAutoSprint = false;
          this.joyKnob.style.transform = 'translate(0px, 0px)';
          this.joyBase.classList.remove('border-amber-300/80');
          this.joyBase.classList.add('border-white/20');
          this.callbacks.onMove(0, 0);
          this.emitEffectiveSprint();
        }
        if (t.identifier === this.lookTouchId) {
          this.lookTouchId = null;
        }
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });

    // 2. Right Camera Orbit Drag Surface
    this.lookSurface.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (this.lookTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.lookTouchId = t.identifier;
        this.lastLookX = t.clientX;
        this.lastLookY = t.clientY;
      },
      { passive: false }
    );

    // 3. Action Buttons (supports both Touch & Click for hybrid testing!)
    const bindTap = (btn: HTMLButtonElement, onPress: () => void) => {
      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          onPress();
        },
        { passive: false }
      );
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!detectTouchDevice()) onPress();
      });
    };

    bindTap(this.jumpBtn, () => this.callbacks.onJump());
    bindTap(this.flashBtn, () => this.callbacks.onFlashlightToggle());
    bindTap(this.swapWeaponBtn, () => this.callbacks.onCycleWeapon());
    bindTap(this.sprintBtn, () => {
      this.sprintLock = !this.sprintLock;
      this.emitEffectiveSprint();
    });

    // Primary button (Thief = Hold/Tap Harvest or Shop | Guard = Shoot)
    this.primaryBtn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.primaryBtn.dataset.role === 'guard') {
          this.callbacks.onPrimaryAction();
        } else {
          this.callbacks.onInteractPress();
        }
      },
      { passive: false }
    );
    const releasePrimary = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onInteractRelease();
    };
    this.primaryBtn.addEventListener('touchend', releasePrimary, { passive: false });
    this.primaryBtn.addEventListener('touchcancel', releasePrimary, { passive: false });
    this.primaryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!detectTouchDevice()) {
        if (this.primaryBtn.dataset.role === 'guard') {
          this.callbacks.onPrimaryAction();
        } else {
          this.callbacks.onInteractPress();
          window.setTimeout(() => this.callbacks.onInteractRelease(), 120);
        }
      }
    });

    // Secondary button (Thief = Melee Attack | Guard = Open Shop)
    bindTap(this.secondaryBtn, () => {
      if (this.secondaryBtn.dataset.role === 'guard') {
        this.callbacks.onOpenShop();
      } else {
        this.callbacks.onPrimaryAction();
      }
    });
  }

  private updateJoystickFromPoint(clientX: number, clientY: number): void {
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const rawDist = Math.hypot(dx, dy);
    const clampedDist = Math.min(rawDist, this.joyMaxRadius);
    const angle = Math.atan2(dy, dx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.joyKnob.style.transform = `translate(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px)`;

    const norm = clampedDist / this.joyMaxRadius;
    if (norm < 0.12) {
      this.joyAutoSprint = false;
      this.callbacks.onMove(0, 0);
      this.emitEffectiveSprint();
      return;
    }

    const right = knobX / this.joyMaxRadius;
    const forward = -knobY / this.joyMaxRadius; // Up on screen = +forward
    this.joyAutoSprint = norm >= 0.88;
    this.joyBase.classList.toggle('border-amber-300/80', this.joyAutoSprint);
    this.joyBase.classList.toggle('border-white/20', !this.joyAutoSprint);
    this.callbacks.onMove(right, forward);
    this.emitEffectiveSprint();
  }

  public update(
    telemetry: PlayerTelemetry,
    state: GameStateSnapshot,
    shouldShow: boolean
  ): void {
    const show = this.enabled && shouldShow;
    if (show !== this.visibleNow) {
      this.visibleNow = show;
      this.container.classList.toggle('hidden', !show);
      if (!show) {
        this.releaseAllTouches();
        return;
      }
    }
    if (!show) return;

    const isGuard = telemetry.role === 'guard';
    this.primaryBtn.dataset.role = telemetry.role;
    this.secondaryBtn.dataset.role = telemetry.role;

    // Primary button styling & label
    if (isGuard) {
      const stunned = telemetry.stunRemaining > 0.05;
      const reloading = telemetry.gunCooldownRatio > 0.01;
      this.primaryIconEl.textContent = stunned ? '💫' : '🔫';
      this.primaryLabelEl.textContent = stunned
        ? `${telemetry.stunRemaining.toFixed(1)}s`
        : reloading
          ? 'NẠP...'
          : 'BẮN';
      this.primaryBtn.className = stunned
        ? 'pointer-events-auto w-[70px] h-[70px] rounded-full bg-amber-500/35 border-2 border-amber-300 text-amber-100 flex flex-col items-center justify-center shadow-lg transition'
        : reloading
          ? 'pointer-events-auto w-[70px] h-[70px] rounded-full bg-white/15 border-2 border-white/30 text-white/70 flex flex-col items-center justify-center shadow-lg transition'
          : 'pointer-events-auto w-[70px] h-[70px] rounded-full bg-gradient-to-br from-sky-400/90 to-cyan-500/90 border-2 border-white/85 text-[#081018] flex flex-col items-center justify-center shadow-[0_0_24px_rgba(56,189,248,0.5)] active:scale-90 transition';

      // Guard Secondary = Open Shop
      this.secondaryBtn.classList.remove('hidden');
      this.secondaryIconEl.textContent = '🛒';
      this.secondaryLabelEl.textContent = 'SHOP';
      this.secondaryBtn.className =
        'pointer-events-auto w-14 h-14 rounded-full bg-amber-400/28 border-2 border-amber-300/70 text-amber-100 flex flex-col items-center justify-center shadow-xl active:scale-90 transition';
      this.swapWeaponBtn.classList.add('hidden');
    } else {
      const inShop = telemetry.zone.isSafe;
      this.primaryIconEl.textContent = inShop ? '🛒' : '🌾';
      this.primaryLabelEl.textContent = inShop ? 'SHOP' : 'HÁI';
      this.primaryBtn.className = inShop
        ? 'pointer-events-auto w-[70px] h-[70px] rounded-full bg-gradient-to-br from-amber-300/95 to-emerald-400/95 border-2 border-white/85 text-[#081018] flex flex-col items-center justify-center shadow-[0_0_26px_rgba(251,191,36,0.55)] active:scale-90 transition'
        : 'pointer-events-auto w-[70px] h-[70px] rounded-full bg-gradient-to-br from-emerald-400/85 to-teal-500/85 border-2 border-white/80 text-[#081018] flex flex-col items-center justify-center shadow-[0_0_24px_rgba(52,211,153,0.45)] active:scale-90 transition';

      const hasWeapon = state.tools.hasKnife || state.tools.hasStick;
      this.secondaryBtn.classList.toggle('hidden', !hasWeapon);
      if (hasWeapon) {
        this.secondaryIconEl.textContent = state.equippedWeapon === 'stick' ? '🪵' : '🔪';
        this.secondaryLabelEl.textContent = 'ĐÁNH';
        this.secondaryBtn.className =
          'pointer-events-auto w-14 h-14 rounded-full bg-rose-500/32 border-2 border-rose-300/75 text-rose-100 flex flex-col items-center justify-center shadow-xl active:scale-90 transition';
      }
      this.swapWeaponBtn.classList.toggle(
        'hidden',
        !(state.tools.hasKnife && state.tools.hasStick)
      );
    }

    // Sprint button highlight
    const sprintActive = this.sprintLock || telemetry.isSprinting;
    this.sprintBtn.className = sprintActive
      ? 'pointer-events-auto w-12 h-12 rounded-full bg-amber-400/85 border-2 border-white text-[#081018] flex flex-col items-center justify-center shadow-[0_0_16px_rgba(251,191,36,0.5)] active:scale-90 transition'
      : 'pointer-events-auto w-12 h-12 rounded-full bg-[#15192b]/78 border-2 border-white/25 text-white/85 flex flex-col items-center justify-center shadow-lg active:scale-90 transition';

    // Flashlight button highlight
    this.flashBtn.className = telemetry.isFlashlightOn
      ? isGuard
        ? 'pointer-events-auto w-12 h-12 rounded-full bg-sky-400/35 border-2 border-sky-300/80 text-sky-100 flex flex-col items-center justify-center shadow-lg active:scale-90 transition'
        : 'pointer-events-auto w-12 h-12 rounded-full bg-amber-400/30 border-2 border-amber-300/75 text-amber-100 flex flex-col items-center justify-center shadow-lg active:scale-90 transition'
      : 'pointer-events-auto w-12 h-12 rounded-full bg-[#15192b]/75 border-2 border-white/20 text-white/55 flex flex-col items-center justify-center shadow-lg active:scale-90 transition';
  }

  public dispose(): void {
    this.releaseAllTouches();
    this.container.remove();
  }
}
