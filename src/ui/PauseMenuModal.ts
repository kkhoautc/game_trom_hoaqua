import type { AudioSynth } from '../game/AudioSynth';
import type { GraphicsQualityMode } from '../game/Engine';

export interface PauseMenuCallbacks {
  onOpenChange?: (isOpen: boolean) => void;
  onExitMatch?: () => void;
  onAudioChanged?: (muted: boolean, volume: number) => void;
  onOpenGuide?: () => void;
  onOpenLeaderboard?: () => void;
  onToggleTouchControls?: () => boolean;
  getGraphicsQuality?: () => GraphicsQualityMode;
  onToggleGraphicsQuality?: () => GraphicsQualityMode;
}

/**
 * In-game [ESC] Pause / Settings Menu:
 *  - Toggle Mute & adjust Master Volume slider (0%..100%)
 *  - Resume Match ([ESC] or button)
 *  - Exit Match cleanly back to the Lobby / Role Select screen
 */
export class PauseMenuModal {
  private readonly overlay: HTMLDivElement;
  private visible = false;
  private sessionLabel = 'Chế độ Offline';

  constructor(
    parent: HTMLElement,
    private readonly audio: AudioSynth,
    private readonly callbacks: PauseMenuCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'pause-menu-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-[55] flex items-center justify-center bg-black/78 p-3 sm:p-4 overflow-y-auto';

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.close();
      }
    });

    parent.appendChild(this.overlay);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public setSessionLabel(label: string): void {
    this.sessionLabel = label;
    if (this.visible) {
      this.render();
    }
  }

  public open(): void {
    if (this.visible) return;
    this.visible = true;
    this.overlay.classList.remove('hidden');
    this.render();
    this.callbacks.onOpenChange?.(true);
  }

  public close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.overlay.classList.add('hidden');
    this.callbacks.onOpenChange?.(false);
  }

  public toggle(): boolean {
    if (this.visible) {
      this.close();
      return false;
    }
    this.open();
    return true;
  }

  private render(): void {
    const muted = this.audio.isMuted();
    const vol = muted ? 0 : this.audio.getVolume();
    const quality: GraphicsQualityMode = this.callbacks.getGraphicsQuality?.() ?? 'ultra';
    const isUltra = quality === 'ultra';

    this.overlay.innerHTML = `
      <div class="w-full max-w-md rounded-3xl bg-[#0e1324] border-2 border-white/18 shadow-[0_24px_100px_rgba(0,0,0,0.95)] p-5 sm:p-6 text-white">
        <div class="flex items-start justify-between gap-2 pb-3.5 border-b border-white/10">
          <div>
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/18 border border-amber-300/40 text-[10px] font-extrabold uppercase text-amber-200">
              ⚙️ ${this.sessionLabel}
            </span>
            <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white mt-1.5">
              MENU TRONG TRẬN
            </h2>
          </div>
          <button
            type="button"
            id="pause-close-x-btn"
            class="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white/85 cursor-pointer transition"
          >
            ✕
          </button>
        </div>

        <!-- Audio Controls Card -->
        <div class="mt-4 rounded-2xl bg-black/45 border border-white/12 p-4 space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="text-xs font-extrabold uppercase tracking-wider text-sky-200">
                🔊 Cài Đặt Âm Thanh
              </div>
              <div class="text-[11px] text-white/55 mt-0.5">
                Điều chỉnh âm lượng tổng hoặc tắt tiếng nhanh
              </div>
            </div>
            <button
              type="button"
              id="pause-mute-toggle-btn"
              class="px-3 py-1.5 rounded-xl border text-xs font-extrabold cursor-pointer transition shrink-0 ${
                muted
                  ? 'bg-rose-500/22 hover:bg-rose-500/35 border-rose-400/50 text-rose-200'
                  : 'bg-emerald-500/22 hover:bg-emerald-500/35 border-emerald-400/50 text-emerald-200'
              }"
            >
              ${muted ? '🔇 Đang tắt' : '🔊 Đang bật'}
            </button>
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-white/75">Âm lượng tổng</span>
              <span id="pause-volume-label" class="font-mono font-extrabold text-amber-300">${vol}%</span>
            </div>
            <input
              type="range"
              id="pause-volume-slider"
              min="0"
              max="100"
              step="5"
              value="${vol}"
              class="w-full accent-amber-400 cursor-pointer h-2 rounded-lg bg-white/15"
            />
          </div>
        </div>

        <!-- Graphics Quality Card -->
        <div class="mt-3 rounded-2xl bg-black/45 border border-white/12 p-3.5 flex items-center justify-between gap-2">
          <div>
            <div class="text-xs font-extrabold uppercase tracking-wider text-amber-200">
              ✨ Chất Lượng Đồ Họa 3D
            </div>
            <div class="text-[11px] text-white/55 mt-0.5">
              ${isUltra ? 'HDR Bloom, Retina 2x, Bóng mềm 2048px, Ánh trăng & Đom đóm' : 'Chế độ nhẹ (Tắt Bloom & giảm bóng cho máy yếu)'}
            </div>
          </div>
          <button
            type="button"
            id="pause-graphics-toggle-btn"
            class="px-3 py-1.5 rounded-xl border text-xs font-extrabold cursor-pointer transition shrink-0 ${
              isUltra
                ? 'bg-amber-400/22 hover:bg-amber-400/35 border-amber-300/55 text-amber-200'
                : 'bg-sky-500/20 hover:bg-sky-500/35 border-sky-400/50 text-sky-200'
            }"
          >
            ${isUltra ? '✨ Cực Nét (ULTRA)' : '⚡ Tiêu Chuẩn'}
          </button>
        </div>

        <!-- Utility Shortcuts Row (moved cleanly into ESC Menu so HUD stays uncluttered!) -->
        <div class="mt-3.5 grid grid-cols-3 gap-2">
          <button
            type="button"
            id="pause-guide-btn"
            class="py-2 px-2 rounded-xl bg-emerald-500/16 hover:bg-emerald-500/28 border border-emerald-400/40 text-emerald-200 text-[11px] font-extrabold cursor-pointer transition"
          >
            📖 Hướng dẫn
          </button>
          <button
            type="button"
            id="pause-leaderboard-btn"
            class="py-2 px-2 rounded-xl bg-amber-400/16 hover:bg-amber-400/28 border border-amber-300/45 text-amber-200 text-[11px] font-extrabold cursor-pointer transition"
          >
            🏆 BXH [L]
          </button>
          <button
            type="button"
            id="pause-touch-btn"
            class="py-2 px-2 rounded-xl bg-white/8 hover:bg-white/16 border border-white/15 text-white/85 text-[11px] font-bold cursor-pointer transition"
          >
            📱 Cảm ứng
          </button>
        </div>

        <!-- Primary Action Buttons -->
        <div class="mt-4 space-y-2.5">
          <button
            type="button"
            id="pause-resume-btn"
            class="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-400 via-teal-300 to-amber-300 hover:brightness-110 text-[#0c0e18] font-black text-sm tracking-wider uppercase shadow-[0_0_24px_rgba(52,211,153,0.3)] cursor-pointer transition"
          >
            ▶ TIẾP TỤC CHƠI (ESC)
          </button>

          <button
            type="button"
            id="pause-exit-match-btn"
            class="w-full py-3 rounded-xl bg-rose-500/22 hover:bg-rose-500/38 border border-rose-400/55 text-rose-100 font-black text-xs sm:text-sm tracking-wider uppercase cursor-pointer transition"
          >
            🚪 THOÁT TRẬN (VỀ SẢNH CHỜ)
          </button>
        </div>

        <!-- Compact Controls Reminder -->
        <div class="mt-4 pt-3 border-t border-white/10 text-[11px] text-white/55 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span><kbd class="px-1 rounded bg-white/12 text-amber-200 font-semibold">Ctrl</kbd> Ghim/Thoát chuột</span>
          <span><kbd class="px-1 rounded bg-white/12 text-amber-200 font-semibold">T</kbd> Vòng Emoji</span>
          <span><kbd class="px-1 rounded bg-white/12 text-sky-200 font-semibold">B</kbd> Cửa hàng</span>
          <span><kbd class="px-1 rounded bg-white/12 text-emerald-200 font-semibold">Z/X/C</kbd> Kỹ năng</span>
        </div>
      </div>
    `;

    this.overlay.querySelector('#pause-close-x-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#pause-resume-btn')?.addEventListener('click', () => this.close());

    this.overlay.querySelector('#pause-mute-toggle-btn')?.addEventListener('click', () => {
      const nowMuted = this.audio.toggleMute();
      this.callbacks.onAudioChanged?.(nowMuted, this.audio.getVolume());
      if (!nowMuted) this.audio.playFlashlightClick(true);
      this.render();
    });

    const slider = this.overlay.querySelector<HTMLInputElement>('#pause-volume-slider');
    const volLabel = this.overlay.querySelector<HTMLElement>('#pause-volume-label');
    slider?.addEventListener('input', () => {
      const v = Number(slider.value);
      this.audio.setVolume(v);
      if (volLabel) volLabel.textContent = `${v}%`;
      this.callbacks.onAudioChanged?.(this.audio.isMuted(), v);
      // Update mute button label inline without losing slider drag focus
      const muteBtn = this.overlay.querySelector<HTMLButtonElement>('#pause-mute-toggle-btn');
      if (muteBtn) {
        const isMuted = this.audio.isMuted();
        muteBtn.textContent = isMuted ? '🔇 Đang tắt' : '🔊 Đang bật';
        muteBtn.className = `px-3 py-1.5 rounded-xl border text-xs font-extrabold cursor-pointer transition shrink-0 ${
          isMuted
            ? 'bg-rose-500/22 hover:bg-rose-500/35 border-rose-400/50 text-rose-200'
            : 'bg-emerald-500/22 hover:bg-emerald-500/35 border-emerald-400/50 text-emerald-200'
        }`;
      }
    });
    slider?.addEventListener('change', () => {
      if (!this.audio.isMuted()) {
        this.audio.playFlashlightClick(true);
      }
    });

    this.overlay.querySelector('#pause-graphics-toggle-btn')?.addEventListener('click', () => {
      this.callbacks.onToggleGraphicsQuality?.();
      this.render();
    });

    this.overlay.querySelector('#pause-guide-btn')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onOpenGuide?.();
    });
    this.overlay.querySelector('#pause-leaderboard-btn')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onOpenLeaderboard?.();
    });
    this.overlay.querySelector('#pause-touch-btn')?.addEventListener('click', () => {
      this.callbacks.onToggleTouchControls?.();
    });

    this.overlay.querySelector('#pause-exit-match-btn')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onExitMatch?.();
    });
  }

  public dispose(): void {
    this.overlay.remove();
  }
}
