import type { CropType } from '../types';
import {
  CROP_CONFIGS,
  UNLOCK_TOOLS_CATALOG,
  UPGRADE_CATALOG,
  type GameState,
  type UnlockToolKey,
  type UpgradeKey,
} from '../game/GameState';
import type { AudioSynth } from '../game/AudioSynth';

export interface ShopModalCallbacks {
  onOpenChange?: (isOpen: boolean) => void;
  onNotice?: (message: string, kind?: 'crop' | 'danger' | 'info') => void;
  onBlockedByChase?: (message: string) => void;
}

export class ShopModal {
  private readonly overlay: HTMLDivElement;
  private isOpenState = false;
  private feedbackMessage = '';
  private feedbackKind: 'success' | 'error' | 'none' = 'none';
  private confirmResetArmed = false;

  constructor(
    parent: HTMLElement,
    private readonly gameState: GameState,
    private readonly audio: AudioSynth,
    private readonly callbacks: ShopModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'shop-modal-overlay';
    this.overlay.className =
      'hidden pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4';

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.close();
      }
    });

    parent.appendChild(this.overlay);
    window.addEventListener('keydown', this.onKeyDown);
  }

  public isOpen(): boolean {
    return this.isOpenState;
  }

  public open(): boolean {
    if (this.isOpenState) return true;

    if (this.gameState.isBeingChased) {
      this.audio.playError();
      this.callbacks.onBlockedByChase?.(
        'Hãy chạy cắt đuôi bảo vệ hoặc vào khu an toàn trước khi giao dịch!'
      );
      return false;
    }

    this.isOpenState = true;
    this.confirmResetArmed = false;
    this.feedbackMessage = '';
    this.feedbackKind = 'none';

    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore if pointer lock was not active
    }

    this.overlay.classList.remove('hidden');
    this.render();
    this.callbacks.onOpenChange?.(true);
    return true;
  }

  public close(): void {
    if (!this.isOpenState) return;
    this.isOpenState = false;
    this.confirmResetArmed = false;
    this.overlay.classList.add('hidden');
    this.callbacks.onOpenChange?.(false);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.isOpenState) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    }
  };

  private setFeedback(msg: string, kind: 'success' | 'error'): void {
    this.feedbackMessage = msg;
    this.feedbackKind = kind;
  }

  private render(): void {
    const snap = this.gameState.getSnapshot();
    const cropList: CropType[] = ['corn', 'sugarcane', 'durian'];

    const cropRowsHtml = cropList
      .map((type) => {
        const cfg = CROP_CONFIGS[type];
        const qty = snap.inventory[type];
        const subtotal = qty * cfg.sellPrice;
        const unlocked = this.gameState.canHarvestCrop(type).allowed;
        return `
          <div class="flex items-center justify-between gap-3 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-3 h-3 rounded-full shrink-0" style="background:${cfg.accentColor}; box-shadow:0 0 8px ${cfg.accentColor}"></span>
              <div class="min-w-0">
                <div class="text-sm font-semibold text-white truncate flex items-center gap-1.5">
                  <span>${cfg.label}</span>
                  ${unlocked ? '' : '<span class="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-400/30">Chưa mở</span>'}
                </div>
                <div class="text-[11px] text-white/60 font-mono">$${cfg.sellPrice} / ${cfg.unitLabel}</div>
              </div>
            </div>
            <div class="flex items-center gap-2.5 shrink-0">
              <div class="text-right font-mono">
                <div class="text-xs text-white/90 font-bold">x${qty}</div>
                <div class="text-[11px] text-amber-300">$${subtotal}</div>
              </div>
              <button
                type="button"
                data-sell-crop="${type}"
                ${qty <= 0 ? 'disabled' : ''}
                class="px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                  qty > 0
                    ? 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/40 cursor-pointer'
                    : 'bg-white/5 text-white/30 border border-white/10 cursor-not-allowed'
                }"
              >
                Bán
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    // Highlighted Progression Tools (Knife -> Sugarcane, Stick -> Durian)
    const unlockToolsHtml = UNLOCK_TOOLS_CATALOG.map((tool) => {
      const owned = this.gameState.hasTool(tool.key);
      const canAfford = snap.money >= tool.cost;
      return `
        <div class="rounded-xl p-3.5 flex flex-col justify-between gap-2.5 border ${
          owned
            ? 'bg-emerald-500/10 border-emerald-400/40'
            : 'bg-amber-500/10 border-amber-400/35'
        }">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xl leading-none">${tool.icon}</span>
              <div>
                <div class="text-sm font-extrabold text-amber-100 leading-tight">${tool.title}</div>
                <div class="text-[11px] text-white/65 mt-0.5">${tool.description}</div>
              </div>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
            <span class="text-[11px] font-semibold ${owned ? 'text-emerald-300' : 'text-amber-200'}">
              ${owned ? '✓ Đã mở khóa' : `Giá mở khóa: $${tool.cost}`}
            </span>
            <button
              type="button"
              data-buy-tool="${tool.key}"
              ${owned || !canAfford ? 'disabled' : ''}
              class="px-3 py-1.5 rounded-lg text-xs font-extrabold font-mono transition shrink-0 ${
                owned
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35 cursor-default'
                  : canAfford
                    ? 'bg-gradient-to-r from-amber-400 to-yellow-300 hover:brightness-110 text-[#181224] shadow-[0_0_16px_rgba(251,191,36,0.4)] cursor-pointer'
                    : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
              }"
            >
              ${owned ? 'ĐÃ CÓ' : `Mua $${tool.cost}`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const upgradesHtml = UPGRADE_CATALOG.map((def) => {
      const lvl = snap.upgrades[def.key];
      const isMax = lvl >= def.maxLevel;
      const cost = this.gameState.getUpgradeCost(def.key);
      const canAfford = cost !== null && snap.money >= cost;
      const curStat = def.formatStat(lvl);
      const nextStat = isMax ? 'MAX' : def.formatStat(lvl + 1);

      const pips = Array.from({ length: def.maxLevel }, (_, idx) => {
        const filled = idx < lvl;
        return `<span class="h-1.5 flex-1 rounded-full ${filled ? 'bg-emerald-400' : 'bg-white/15'}"></span>`;
      }).join('');

      return `
        <div class="rounded-xl bg-white/5 border border-white/10 p-3 flex flex-col justify-between gap-2">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="text-base leading-none">${def.icon}</span>
                <div>
                  <div class="text-xs font-bold text-amber-100 leading-tight">${def.title}</div>
                  <div class="text-[10px] text-white/55 font-mono">Cấp ${lvl} / ${def.maxLevel}</div>
                </div>
              </div>
              <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-emerald-300 whitespace-nowrap">${curStat}</span>
            </div>
            <div class="flex items-center gap-1 mt-1.5">${pips}</div>
            <p class="text-[11px] text-white/65 mt-1.5 leading-snug">${def.description}</p>
          </div>

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
            <div class="text-[10px] text-white/70 font-mono">
              ${isMax ? '<span class="text-emerald-300 font-bold">Tối đa</span>' : `Kế: <span class="text-amber-300 font-semibold">${nextStat}</span>`}
            </div>
            <button
              type="button"
              data-buy-upgrade="${def.key}"
              ${isMax || !canAfford ? 'disabled' : ''}
              class="px-2.5 py-1 rounded-lg text-xs font-extrabold font-mono transition shrink-0 ${
                isMax
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 cursor-default'
                  : canAfford
                    ? 'bg-amber-400 hover:bg-amber-300 text-[#181224] shadow-[0_0_12px_rgba(251,191,36,0.3)] cursor-pointer'
                    : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
              }"
            >
              ${isMax ? 'MAX' : `Mua $${cost}`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const feedbackBanner = this.feedbackMessage
      ? `
        <div class="mb-3 rounded-xl px-3.5 py-2 text-xs font-semibold border ${
          this.feedbackKind === 'success'
            ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
            : 'bg-rose-500/20 border-rose-400/45 text-rose-200'
        }">
          ${this.feedbackMessage}
        </div>
      `
      : '';

    this.overlay.innerHTML = `
      <div class="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#131120]/96 border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.75)] text-white p-5">
        <!-- Header -->
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <div class="flex items-center gap-2.5">
              <h2 class="text-lg font-extrabold tracking-wide text-amber-200">NGƯỜI THU MUA NÔNG SẢN</h2>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">Khu An Toàn</span>
            </div>
            <p class="text-xs text-white/60 mt-0.5">Bán Ngô → Mua Dao chặt Mía ($60) → Mua Gậy khều Sầu Riêng ($180)</p>
          </div>

          <div class="flex items-center gap-3">
            <div class="rounded-xl bg-amber-400/15 border border-amber-300/35 px-3.5 py-1.5 text-right">
              <div class="text-[10px] uppercase tracking-wider text-amber-200/75 leading-none">Tiền hiện có</div>
              <div id="shop-money-display" class="font-mono font-extrabold text-lg text-amber-300 leading-tight">$${snap.money}</div>
            </div>
            <button
              type="button"
              id="shop-close-btn"
              class="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white/90 border border-white/15 cursor-pointer transition"
            >
              ✕ Đóng
            </button>
          </div>
        </div>

        <div class="mt-3.5">
          ${feedbackBanner}
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <!-- Left: Quick Sell Produce -->
            <div class="lg:col-span-5 flex flex-col justify-between rounded-2xl bg-black/30 border border-white/10 p-4">
              <div>
                <div class="flex items-center justify-between mb-3">
                  <h3 class="text-xs font-bold uppercase tracking-wider text-emerald-300">Bán Nông Sản Nhanh</h3>
                  <span class="text-xs font-mono text-white/70">Balo: <strong class="text-white">${snap.backpackUsed}/${snap.backpackCapacity}</strong></span>
                </div>
                <div class="flex flex-col gap-2.5">
                  ${cropRowsHtml}
                </div>
              </div>

              <div class="mt-4 pt-4 border-t border-white/10">
                <div class="flex items-center justify-between text-xs mb-2.5">
                  <span class="text-white/65">Tổng giá trị balo</span>
                  <span class="font-mono font-bold text-base text-amber-300">$${snap.backpackValue}</span>
                </div>
                <button
                  type="button"
                  id="shop-sell-all-btn"
                  ${snap.backpackUsed <= 0 ? 'disabled' : ''}
                  class="w-full py-3 rounded-xl text-sm font-extrabold tracking-wide transition ${
                    snap.backpackUsed > 0
                      ? 'bg-gradient-to-r from-emerald-400 to-amber-300 hover:brightness-110 text-[#14111f] shadow-[0_0_24px_rgba(52,211,153,0.35)] cursor-pointer'
                      : 'bg-white/10 text-white/35 border border-white/10 cursor-not-allowed'
                  }"
                >
                  ${snap.backpackUsed > 0 ? `BÁN TẤT CẢ (+$${snap.backpackValue})` : 'BALO ĐANG TRỐNG'}
                </button>
              </div>
            </div>

            <!-- Right: Tool Unlocks (Knife & Stick) + Stat Upgrades -->
            <div class="lg:col-span-7 flex flex-col gap-4">
              <div>
                <div class="flex items-center justify-between mb-2">
                  <h3 class="text-xs font-bold uppercase tracking-wider text-amber-300">1. Dụng Cụ Mở Khóa Nông Sản</h3>
                  <span class="text-[11px] text-white/55">Ngô: Hái tay miễn phí</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  ${unlockToolsHtml}
                </div>
              </div>

              <div>
                <div class="flex items-center justify-between mb-2">
                  <h3 class="text-xs font-bold uppercase tracking-wider text-sky-300">2. Nâng Cấp Chỉ Số</h3>
                  <span class="text-[11px] text-white/55">Tự động lưu localStorage</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  ${upgradesHtml}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-white/55">
          <span>Nhấn <kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">ESC</kbd> hoặc <kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">B</kbd> để đóng</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              id="shop-reset-btn"
              class="px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer ${
                this.confirmResetArmed
                  ? 'bg-rose-600/80 border-rose-300 text-white'
                  : 'bg-white/5 hover:bg-rose-500/20 border-white/10 text-white/60 hover:text-rose-200'
              }"
            >
              ${this.confirmResetArmed ? 'Bấm lần nữa để xóa save!' : 'Đặt lại tiến trình'}
            </button>
            <button
              type="button"
              id="shop-resume-btn"
              class="px-4 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/45 text-emerald-200 font-bold cursor-pointer transition"
            >
              Tiếp tục chơi
            </button>
          </div>
        </div>
      </div>
    `;

    this.bindRenderedActions();
  }

  private bindRenderedActions(): void {
    document.getElementById('shop-close-btn')?.addEventListener('click', () => this.close());
    document.getElementById('shop-resume-btn')?.addEventListener('click', () => this.close());

    document.getElementById('shop-sell-all-btn')?.addEventListener('click', () => {
      const res = this.gameState.sellAllCrops();
      if (res.totalSold > 0) {
        this.audio.playCashRegister();
        this.setFeedback(
          `Đã bán nhanh ${res.totalSold} nông sản, thu về +$${res.earned}!`,
          'success'
        );
        this.callbacks.onNotice?.(`Bán nông sản: +$${res.earned}`, 'crop');
      } else {
        this.audio.playError();
        this.setFeedback('Balo đang trống — hãy ra rừng ngô hái trộm!', 'error');
      }
      this.render();
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-sell-crop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.sellCrop as CropType;
        const cfg = CROP_CONFIGS[type];
        const res = this.gameState.sellCropType(type);
        if (res.totalSold > 0) {
          this.audio.playCashRegister();
          this.setFeedback(
            `Đã bán ${res.totalSold} ${cfg.label}, thu về +$${res.earned}!`,
            'success'
          );
          this.callbacks.onNotice?.(`+$${res.earned} (${cfg.label})`, 'crop');
        } else {
          this.audio.playError();
        }
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-buy-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.buyTool as UnlockToolKey;
        const def = UNLOCK_TOOLS_CATALOG.find((t) => t.key === key);
        const res = this.gameState.buyTool(key);
        if (res.ok && def) {
          this.audio.playUpgradeSuccess();
          this.setFeedback(
            `Đã mua ${def.title}! Đã tự động trang bị phím [${key === 'knife' ? '1' : '2'}] để trộm ${CROP_CONFIGS[def.unlocksCrop].label} & đánh choáng Chó/Bảo vệ!`,
            'success'
          );
          this.callbacks.onNotice?.(`Mở khóa ${def.title}!`, 'crop');
        } else {
          this.audio.playError();
          this.setFeedback(res.reason ?? 'Chưa đủ tiền mua dụng cụ.', 'error');
        }
        this.render();
      });
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-buy-upgrade]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.buyUpgrade as UpgradeKey;
        const def = UPGRADE_CATALOG.find((u) => u.key === key);
        const res = this.gameState.buyUpgrade(key);
        if (res.ok && def && res.newLevel !== undefined) {
          this.audio.playUpgradeSuccess();
          this.setFeedback(
            `Nâng cấp ${def.title} lên Cấp ${res.newLevel} (${def.formatStat(res.newLevel)})!`,
            'success'
          );
          this.callbacks.onNotice?.(`Đã nâng ${def.title} Lv.${res.newLevel}!`, 'crop');
        } else {
          this.audio.playError();
          this.setFeedback(res.reason ?? 'Không thể nâng cấp.', 'error');
        }
        this.render();
      });
    });

    document.getElementById('shop-reset-btn')?.addEventListener('click', () => {
      if (!this.confirmResetArmed) {
        this.confirmResetArmed = true;
        this.render();
        return;
      }
      this.gameState.resetSave();
      this.confirmResetArmed = false;
      this.setFeedback('Đã đặt lại toàn bộ tiền, balo, dụng cụ và nâng cấp.', 'success');
      this.callbacks.onNotice?.('Đã đặt lại tiến trình lưu!', 'info');
      this.render();
    });
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.overlay.remove();
  }
}
