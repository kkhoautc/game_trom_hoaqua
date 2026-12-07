import type { CropInventory, CropType } from '../types';
import type { GuardProfile, PlayerRole, ThiefProfile } from '../network/ApiClient';
import type { GuardShopItemKey } from '../network/SocketClient';
import {
  CROP_CONFIGS,
  UNLOCK_TOOLS_CATALOG,
  UPGRADE_CATALOG,
  type GameState,
  type UnlockToolKey,
  type UpgradeKey,
} from '../game/GameState';
import { getPlayerDogStats } from '../game/PlayerDogManager';
import type { AudioSynth } from '../game/AudioSynth';

export interface ShopModalCallbacks {
  onOpenChange?: (isOpen: boolean) => void;
  onNotice?: (message: string, kind?: 'crop' | 'danger' | 'info') => void;
  onBlockedByChase?: (message: string) => void;

  // Online Cloud Persistence Callbacks (Neon PostgreSQL via Socket.IO)
  onOnlineThiefSell?: (cropType: 'all' | CropType) => Promise<{
    ok: boolean;
    error?: string;
    earned?: number;
    totalSold?: number;
    profile?: ThiefProfile;
    inventory?: CropInventory;
  }>;
  onOnlineThiefBuyTool?: (tool: UnlockToolKey) => Promise<{
    ok: boolean;
    error?: string;
    profile?: ThiefProfile;
  }>;
  onOnlineThiefBuyUpgrade?: (key: UpgradeKey) => Promise<{
    ok: boolean;
    error?: string;
    newLevel?: number;
    profile?: ThiefProfile;
  }>;
  onOnlineGuardBuy?: (item: GuardShopItemKey) => Promise<{
    ok: boolean;
    error?: string;
    newLevel?: number;
    profile?: GuardProfile;
  }>;
}

const GUARD_FLASHLIGHT_COSTS = [80, 160, 280, 450, 700] as const;
const GUARD_BUY_DOG_COST = 150;
const GUARD_DOG_UPGRADE_COSTS = [100, 200, 350, 550] as const;
const GUARD_BOOTS_COSTS = [90, 180, 300, 480, 700] as const;
const GUARD_GUN_COSTS = [120, 240, 400, 600, 850] as const;

export class ShopModal {
  private readonly overlay: HTMLDivElement;
  private isOpenState = false;
  private isBusy = false;
  private feedbackMessage = '';
  private feedbackKind: 'success' | 'error' | 'none' = 'none';
  private confirmResetArmed = false;

  private role: PlayerRole = 'thief';
  private isOnlineMode = false;
  private guardProfile: GuardProfile | null = null;

  constructor(
    parent: HTMLElement,
    private readonly gameState: GameState,
    private readonly audio: AudioSynth,
    private readonly callbacks: ShopModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'shop-modal-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-2.5 sm:p-4 overflow-y-auto';

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.close();
      }
    });

    parent.appendChild(this.overlay);
    window.addEventListener('keydown', this.onKeyDown);
  }

  public setSessionContext(
    role: PlayerRole,
    isOnlineMode: boolean,
    guardProfile?: GuardProfile | null
  ): void {
    this.role = role;
    this.isOnlineMode = isOnlineMode;
    if (guardProfile !== undefined) {
      this.guardProfile = guardProfile;
    }
    if (this.isOpenState) {
      this.render();
    }
  }

  public updateGuardProfile(profile: GuardProfile): void {
    this.guardProfile = profile;
    if (this.isOpenState && this.role === 'guard') {
      this.render();
    }
  }

  public isOpen(): boolean {
    return this.isOpenState;
  }

  public open(): boolean {
    if (this.isOpenState) return true;

    if (this.role === 'thief' && this.gameState.isBeingChased) {
      this.audio.playError();
      this.callbacks.onBlockedByChase?.(
        'Hãy chạy cắt đuôi bảo vệ hoặc vào khu an toàn trước khi giao dịch!'
      );
      return false;
    }

    this.isOpenState = true;
    this.isBusy = false;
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
    this.isBusy = false;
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
    if (this.role === 'guard') {
      this.renderGuardShop();
    } else {
      this.renderThiefShop();
    }
  }

  // =========================================================================
  // GUARD SHOP UI (ĐÈN PIN, CHÓ BẢO VỆ, GIÀY TUẦN TRA, SÚNG — LƯU NEON DB)
  // =========================================================================

  private renderGuardShop(): void {
    const profile: GuardProfile = this.guardProfile ?? {
      role: 'guard',
      money: 0,
      upgrades: { flashlightLevel: 0, hasDog: false, dogLevel: 0, bootsLevel: 0, gunLevel: 0 },
      stats: { thievesCaught: 0, hitsLanded: 0, totalEarned: 0 },
    };
    const u = profile.upgrades;
    const money = profile.money;

    // 1. Flashlight Upgrade Card (Starts MAX 76m/32° right at Lv 0 -> 96m/42°!)
    const flLvl = u.flashlightLevel;
    const flMax = flLvl >= 5;
    const flCost = flMax ? null : GUARD_FLASHLIGHT_COSTS[flLvl];
    const flCanAfford = flCost !== null && money >= flCost && !this.isBusy;
    const flCurText = `${76 + flLvl * 4}m · ${32 + flLvl * 2}°`;
    const flNextText = flMax ? 'MAX' : `${76 + (flLvl + 1) * 4}m · ${32 + (flLvl + 1) * 2}°`;

    // 2. Guard Dog Buy / Upgrade Card ($150 unlock -> Lv 1..5)
    const hasDog = u.hasDog;
    const dogLvl = hasDog ? Math.max(1, u.dogLevel) : 0;
    const dogMax = hasDog && dogLvl >= 5;
    const dogItemKey: GuardShopItemKey = hasDog ? 'dogLevel' : 'buyDog';
    const dogCost = !hasDog
      ? GUARD_BUY_DOG_COST
      : dogMax
        ? null
        : GUARD_DOG_UPGRADE_COSTS[dogLvl - 1];
    const dogCanAfford = dogCost !== null && money >= dogCost && !this.isBusy;
    const curDogStats = hasDog ? getPlayerDogStats(dogLvl) : null;
    const nextDogStats = !hasDog
      ? getPlayerDogStats(1)
      : dogMax
        ? null
        : getPlayerDogStats(dogLvl + 1);

    // 3. Patrol Boots Card (Lv 0 -> 5)
    const bootsLvl = u.bootsLevel;
    const bootsMax = bootsLvl >= 5;
    const bootsCost = bootsMax ? null : GUARD_BOOTS_COSTS[bootsLvl];
    const bootsCanAfford = bootsCost !== null && money >= bootsCost && !this.isBusy;

    // 4. FPS Rapid-Fire Rifle Card (Lv 0 -> 5: 6.5->10 viên/s, Body 8->11 HP, Headshot 3x 24->33 HP!)
    const gunLvl = u.gunLevel;
    const gunMax = gunLvl >= 5;
    const gunCost = gunMax ? null : GUARD_GUN_COSTS[gunLvl];
    const gunCanAfford = gunCost !== null && money >= gunCost && !this.isBusy;
    const gunBodyCur = 8 + Math.floor((gunLvl + 1) / 2);
    const gunHeadCur = gunBodyCur * 3;
    const gunRpsCur = (1000 / (155 - gunLvl * 11)).toFixed(1);
    const gunBodyNext = gunMax ? gunBodyCur : 8 + Math.floor((gunLvl + 2) / 2);
    const gunHeadNext = gunBodyNext * 3;
    const gunRpsNext = gunMax ? 'MAX' : (1000 / (155 - (gunLvl + 1) * 11)).toFixed(1);

    const makePips = (lvl: number, max = 5) =>
      Array.from({ length: max }, (_, idx) => {
        const filled = idx < lvl;
        return `<span class="h-1.5 flex-1 rounded-full ${filled ? 'bg-sky-400' : 'bg-white/15'}"></span>`;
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
      <div class="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#0d1424] border border-sky-400/30 shadow-[0_24px_85px_rgba(0,0,0,0.85)] text-white p-5">
        <!-- Header -->
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <div class="flex items-center gap-2.5">
              <h2 class="text-lg font-extrabold tracking-wide text-sky-200">TRẠM TRANG BỊ PHE BẢO VỆ</h2>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-500/20 text-sky-300 border border-sky-400/40">⏱️ Dùng trong trận (10 phút)</span>
            </div>
            <p class="text-xs text-white/60 mt-0.5">Tiền & trang bị chỉ có hiệu lực trong trận hiện tại — Ván mới đặt lại từ $0!</p>
          </div>

          <div class="flex items-center gap-3">
            <div class="rounded-xl bg-sky-400/15 border border-sky-300/40 px-3.5 py-1.5 text-right">
              <div class="text-[10px] uppercase tracking-wider text-sky-200/75 leading-none">Ngân quỹ Bảo Vệ</div>
              <div id="shop-money-display" class="font-mono font-extrabold text-lg text-sky-300 leading-tight">$${money}</div>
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

          <!-- Guard Stats & Economy Reference -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
            <div class="rounded-xl bg-black/35 border border-white/10 px-3 py-2">
              <div class="text-[10px] uppercase text-white/50">Trộm đã bắt</div>
              <div class="font-mono font-extrabold text-base text-emerald-300">${profile.stats.thievesCaught}</div>
            </div>
            <div class="rounded-xl bg-black/35 border border-white/10 px-3 py-2">
              <div class="text-[10px] uppercase text-white/50">Phát bắn/cắn trúng</div>
              <div class="font-mono font-extrabold text-base text-sky-300">${profile.stats.hitsLanded}</div>
            </div>
            <div class="rounded-xl bg-black/35 border border-white/10 px-3 py-2">
              <div class="text-[10px] uppercase text-white/50">Tổng thu nhập</div>
              <div class="font-mono font-extrabold text-base text-amber-300">$${profile.stats.totalEarned}</div>
            </div>
            <div class="rounded-xl bg-sky-500/10 border border-sky-400/25 px-3 py-2 text-[10px] text-sky-100/85 leading-snug">
              <div>💰 Thân: <strong class="text-sky-200">+$5</strong> · 💀 Đầu: <strong class="text-amber-300">+$15</strong> · Hạ: <strong class="text-emerald-300">+$80</strong></div>
              <div class="mt-0.5">🚶 Tuần tra: <strong class="text-sky-300">+$10 / 25s</strong></div>
            </div>
          </div>

          <!-- 4 Guard Upgrade Cards -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <!-- CARD 1: FLASHLIGHT -->
            <div class="rounded-2xl bg-white/5 border border-sky-400/25 p-4 flex flex-col justify-between gap-3">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <span class="text-2xl leading-none">🔦</span>
                    <div>
                      <div class="text-sm font-extrabold text-sky-100">Nâng Cấp Đèn Pin Xanh</div>
                      <div class="text-[11px] text-white/55 font-mono">Cấp ${flLvl} / 5</div>
                    </div>
                  </div>
                  <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/35">${flCurText}</span>
                </div>
                <div class="flex items-center gap-1 mt-2">${makePips(flLvl)}</div>
                <p class="text-xs text-white/65 mt-2 leading-relaxed">
                  Đầu trận đã mở sẵn <strong class="text-emerald-300">đèn MAX 76m · 32°</strong> như Bot! Nâng thêm để siêu chiếu xa xuyên màn đêm (<strong class="text-sky-200">76m → 96m</strong>, góc <strong class="text-sky-200">32° → 42°</strong>).
                </p>
              </div>
              <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
                <div class="text-[11px] font-mono text-white/70">
                  ${flMax ? '<span class="text-emerald-300 font-bold">Đã tối đa</span>' : `Kế tiếp: <span class="text-sky-300 font-bold">${flNextText}</span>`}
                </div>
                <button
                  type="button"
                  data-guard-buy="flashlightLevel"
                  ${flMax || !flCanAfford ? 'disabled' : ''}
                  class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold font-mono transition ${
                    flMax
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 cursor-default'
                      : flCanAfford
                        ? 'bg-gradient-to-r from-sky-400 to-cyan-300 hover:brightness-110 text-[#0c1220] shadow-[0_0_16px_rgba(56,189,248,0.35)] cursor-pointer'
                        : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
                  }"
                >
                  ${flMax ? 'MAX' : this.isBusy ? '...' : `Nâng $${flCost}`}
                </button>
              </div>
            </div>

            <!-- CARD 2: GUARD DOG (BUY $150 -> UPGRADE LV 1..5) -->
            <div class="rounded-2xl p-4 flex flex-col justify-between gap-3 border ${
              hasDog
                ? 'bg-emerald-500/10 border-emerald-400/35'
                : 'bg-amber-500/10 border-amber-400/40'
            }">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <span class="text-2xl leading-none">${hasDog ? '🦴' : '🐕'}</span>
                    <div>
                      <div class="text-sm font-extrabold text-amber-100">
                        ${hasDog ? 'Nâng Cấp Chó Bảo Vệ' : 'Mua Chó Bảo Vệ'}
                      </div>
                      <div class="text-[11px] text-white/60 font-mono">
                        ${hasDog ? `Đang sở hữu • Cấp ${dogLvl} / 5` : 'Chưa mở khóa'}
                      </div>
                    </div>
                  </div>
                  <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-black/40 text-amber-200 border border-amber-300/35">
                    ${curDogStats ? `${curDogStats.speed.toFixed(1)}m/s · ${curDogStats.sniffRange}m` : 'Mở $150'}
                  </span>
                </div>
                <div class="flex items-center gap-1 mt-2">${makePips(dogLvl)}</div>
                <p class="text-xs text-white/75 mt-2 leading-relaxed">
                  ${
                    hasDog && curDogStats
                      ? `Chó 3D tự nhảy rào 1.2m & <strong class="text-emerald-300">đánh hơi xuyên bụi ẩn nấp</strong>! Hiện tại: tốc <strong>${curDogStats.speed.toFixed(2)} m/s</strong> · mũi <strong>${curDogStats.sniffRange}m</strong> · cắn <strong>${curDogStats.biteDamage} HP</strong> · choáng chỉ <strong>${curDogStats.stunDurationSec.toFixed(1)}s</strong>.`
                      : `Triệu hồi 1 chú <strong class="text-amber-200">Chó Bảo Vệ 3D</strong> chạy theo chủ, tự nhảy qua hàng rào gỗ 1.2m, <strong class="text-emerald-300">đánh hơi thấy Ăn Trộm trong bụi cây</strong>, sủa báo động và lao vào cắn!`
                  }
                </p>
              </div>
              <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
                <div class="text-[11px] font-mono text-white/70">
                  ${
                    dogMax
                      ? '<span class="text-emerald-300 font-bold">Chó Tinh Nhuệ MAX</span>'
                      : nextDogStats
                        ? `Kế: <span class="text-amber-300 font-bold">${nextDogStats.speed.toFixed(1)}m/s · ${nextDogStats.sniffRange}m · ${nextDogStats.biteDamage}HP</span>`
                        : ''
                  }
                </div>
                <button
                  type="button"
                  data-guard-buy="${dogItemKey}"
                  ${dogMax || !dogCanAfford ? 'disabled' : ''}
                  class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold font-mono transition shrink-0 ${
                    dogMax
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 cursor-default'
                      : dogCanAfford
                        ? 'bg-gradient-to-r from-amber-400 to-yellow-300 hover:brightness-110 text-[#12101c] shadow-[0_0_16px_rgba(251,191,36,0.4)] cursor-pointer'
                        : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
                  }"
                >
                  ${dogMax ? 'MAX' : this.isBusy ? '...' : hasDog ? `Nâng $${dogCost}` : `Mua $${dogCost}`}
                </button>
              </div>
            </div>

            <!-- CARD 3: PATROL BOOTS -->
            <div class="rounded-2xl bg-white/5 border border-white/15 p-4 flex flex-col justify-between gap-3">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <span class="text-2xl leading-none">👟</span>
                    <div>
                      <div class="text-sm font-extrabold text-sky-100">Giày Tuần Tra</div>
                      <div class="text-[11px] text-white/55 font-mono">Cấp ${bootsLvl} / 5</div>
                    </div>
                  </div>
                  <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-white/10 text-emerald-300">+${bootsLvl * 8}% · ${100 + bootsLvl * 20} TL</span>
                </div>
                <div class="flex items-center gap-1 mt-2">${makePips(bootsLvl)}</div>
                <p class="text-xs text-white/65 mt-2 leading-relaxed">
                  Tăng tốc độ chạy đuổi bắt (<strong class="text-sky-200">+8%/cấp</strong>) và thể lực tối đa (<strong class="text-sky-200">+20 TL/cấp</strong>).
                </p>
              </div>
              <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
                <div class="text-[11px] font-mono text-white/70">
                  ${bootsMax ? '<span class="text-emerald-300 font-bold">Đã tối đa</span>' : `Kế: <span class="text-sky-300 font-bold">+${(bootsLvl + 1) * 8}% · ${100 + (bootsLvl + 1) * 20} TL</span>`}
                </div>
                <button
                  type="button"
                  data-guard-buy="bootsLevel"
                  ${bootsMax || !bootsCanAfford ? 'disabled' : ''}
                  class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold font-mono transition ${
                    bootsMax
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 cursor-default'
                      : bootsCanAfford
                        ? 'bg-sky-400 hover:bg-sky-300 text-[#0c1220] shadow-[0_0_14px_rgba(56,189,248,0.3)] cursor-pointer'
                        : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
                  }"
                >
                  ${bootsMax ? 'MAX' : this.isBusy ? '...' : `Nâng $${bootsCost}`}
                </button>
              </div>
            </div>

            <!-- CARD 4: FPS RAPID-FIRE RIFLE -->
            <div class="rounded-2xl bg-white/5 border border-white/15 p-4 flex flex-col justify-between gap-3">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <span class="text-2xl leading-none">🔫</span>
                    <div>
                      <div class="text-sm font-extrabold text-sky-100">Súng Liên Thanh FPS</div>
                      <div class="text-[11px] text-white/55 font-mono">Cấp ${gunLvl} / 5</div>
                    </div>
                  </div>
                  <span class="text-[11px] font-mono px-2 py-0.5 rounded bg-white/10 text-cyan-200">${gunRpsCur}/s · Thân ${gunBodyCur} · 💀 ${gunHeadCur}</span>
                </div>
                <div class="flex items-center gap-1 mt-2">${makePips(gunLvl)}</div>
                <p class="text-xs text-white/65 mt-2 leading-relaxed">
                  Bắn liên thanh tốc độ cao (<strong class="text-cyan-200">6.5 → 10.0 viên/s</strong>, tốc đạn <strong class="text-cyan-200">56 → 76 m/s</strong>). Trúng thân <strong class="text-sky-200">${gunBodyCur} HP</strong>, bắn vào <strong class="text-amber-300">ĐẦU x3 (${gunHeadCur} HP)</strong>!
                </p>
              </div>
              <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
                <div class="text-[11px] font-mono text-white/70">
                  ${gunMax ? '<span class="text-emerald-300 font-bold">Đã tối đa</span>' : `Kế: <span class="text-cyan-300 font-bold">${gunRpsNext}/s · Thân ${gunBodyNext} · 💀 ${gunHeadNext}</span>`}
                </div>
                <button
                  type="button"
                  data-guard-buy="gunLevel"
                  ${gunMax || !gunCanAfford ? 'disabled' : ''}
                  class="px-3.5 py-1.5 rounded-xl text-xs font-extrabold font-mono transition ${
                    gunMax
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 cursor-default'
                      : gunCanAfford
                        ? 'bg-cyan-400 hover:bg-cyan-300 text-[#0c1220] shadow-[0_0_14px_rgba(34,211,238,0.3)] cursor-pointer'
                        : 'bg-white/10 text-white/40 border border-white/10 cursor-not-allowed'
                  }"
                >
                  ${gunMax ? 'MAX' : this.isBusy ? '...' : `Nâng $${gunCost}`}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-white/55">
          <span>Nhấn <kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-200 font-semibold">ESC</kbd> hoặc <kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-200 font-semibold">B</kbd> để đóng</span>
          <button
            type="button"
            id="shop-resume-btn"
            class="px-4 py-1.5 rounded-lg bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/45 text-sky-200 font-bold cursor-pointer transition"
          >
            Tiếp tục tuần tra
          </button>
        </div>
      </div>
    `;

    this.bindGuardActions();
  }

  private bindGuardActions(): void {
    document.getElementById('shop-close-btn')?.addEventListener('click', () => this.close());
    document.getElementById('shop-resume-btn')?.addEventListener('click', () => this.close());

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-guard-buy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (this.isBusy || !this.callbacks.onOnlineGuardBuy) return;
        const item = btn.dataset.guardBuy as GuardShopItemKey;
        this.isBusy = true;
        this.render();

        try {
          const res = await this.callbacks.onOnlineGuardBuy(item);
          if (res.ok && res.profile) {
            this.guardProfile = res.profile;
            this.audio.playUpgradeSuccess();
            if (item === 'buyDog') {
              this.setFeedback(
                '🐕 Đã triệu hồi Chó Bảo Vệ 3D! Chú chó sẽ chạy theo bạn và đánh hơi xuyên bụi ẩn nấp!',
                'success'
              );
              this.callbacks.onNotice?.('🐕 Đã mở khóa Chó Bảo Vệ!', 'crop');
            } else if (item === 'dogLevel') {
              this.setFeedback(
                `🦴 Đã nâng cấp Chó Bảo Vệ lên Cấp ${res.newLevel}! Tốc độ, tầm đánh hơi & sát thương đều tăng mạnh.`,
                'success'
              );
              this.callbacks.onNotice?.(`🦴 Chó Bảo Vệ Lv.${res.newLevel}!`, 'crop');
            } else if (item === 'flashlightLevel') {
              const range = 36 + (res.newLevel ?? 0) * 8;
              this.setFeedback(
                `🔦 Đèn Pin Bảo Vệ đã lên Cấp ${res.newLevel} (tầm chiếu ${range}m)!`,
                'success'
              );
              this.callbacks.onNotice?.(`🔦 Đèn Pin Lv.${res.newLevel} (${range}m)!`, 'crop');
            } else if (item === 'bootsLevel') {
              this.setFeedback(`👟 Giày Tuần Tra đã lên Cấp ${res.newLevel}!`, 'success');
              this.callbacks.onNotice?.(`👟 Giày Tuần Tra Lv.${res.newLevel}!`, 'crop');
            } else if (item === 'gunLevel') {
              this.setFeedback(`🔫 Súng Tuần Tra đã lên Cấp ${res.newLevel}!`, 'success');
              this.callbacks.onNotice?.(`🔫 Súng Tuần Tra Lv.${res.newLevel}!`, 'crop');
            }
          } else {
            this.audio.playError();
            this.setFeedback(res.error ?? 'Chưa đủ tiền để mua/nâng cấp.', 'error');
          }
        } finally {
          this.isBusy = false;
          if (this.isOpenState) this.render();
        }
      });
    });
  }

  // =========================================================================
  // THIEF SHOP UI (OFFLINE localStorage OR ONLINE Neon PostgreSQL)
  // =========================================================================

  private renderThiefShop(): void {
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
                ${qty <= 0 || this.isBusy ? 'disabled' : ''}
                class="px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                  qty > 0 && !this.isBusy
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

    const unlockToolsHtml = UNLOCK_TOOLS_CATALOG.map((tool) => {
      const owned = this.gameState.hasTool(tool.key);
      const canAfford = snap.money >= tool.cost && !this.isBusy;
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
              ${owned ? 'ĐÃ CÓ' : this.isBusy ? '...' : `Mua $${tool.cost}`}
            </button>
          </div>
        </div>
      `;
    }).join('');

    const upgradesHtml = UPGRADE_CATALOG.map((def) => {
      const lvl = snap.upgrades[def.key];
      const isMax = lvl >= def.maxLevel;
      const cost = this.gameState.getUpgradeCost(def.key);
      const canAfford = cost !== null && snap.money >= cost && !this.isBusy;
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
              ${isMax ? 'MAX' : this.isBusy ? '...' : `Mua $${cost}`}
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
      <div class="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#131120] border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.75)] text-white p-5">
        <!-- Header -->
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <div class="flex items-center gap-2.5">
              <h2 class="text-lg font-extrabold tracking-wide text-amber-200">NGƯỜI THU MUA NÔNG SẢN</h2>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                ⏱️ Dùng trong trận (10 phút)
              </span>
            </div>
            <p class="text-xs text-white/60 mt-0.5">Bán Ngô → Mua Dao ($60) → Mua Gậy ($180) • Tiền & đồ sẽ đặt lại về $0 khi sang ván mới!</p>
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
                  ${snap.backpackUsed <= 0 || this.isBusy ? 'disabled' : ''}
                  class="w-full py-3 rounded-xl text-sm font-extrabold tracking-wide transition ${
                    snap.backpackUsed > 0 && !this.isBusy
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
                  <span class="text-[11px] text-amber-200/80">⏱️ Chỉ giữ trong trận (reset ván mới)</span>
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
            ${
              this.isOnlineMode
                ? ''
                : `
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
                `
            }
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

    this.bindThiefActions();
  }

  private bindThiefActions(): void {
    document.getElementById('shop-close-btn')?.addEventListener('click', () => this.close());
    document.getElementById('shop-resume-btn')?.addEventListener('click', () => this.close());

    document.getElementById('shop-sell-all-btn')?.addEventListener('click', async () => {
      if (this.isOnlineMode && this.callbacks.onOnlineThiefSell) {
        if (this.isBusy) return;
        this.isBusy = true;
        this.render();
        try {
          const res = await this.callbacks.onOnlineThiefSell('all');
          if (res.ok && res.earned && res.totalSold) {
            this.audio.playCashRegister();
            this.setFeedback(
              `Đã bán ${res.totalSold} nông sản (+$${res.earned}) trong trận!`,
              'success'
            );
            this.callbacks.onNotice?.(`Bán nông sản: +$${res.earned}`, 'crop');
          } else {
            this.audio.playError();
            this.setFeedback(res.error ?? 'Balo đang trống!', 'error');
          }
        } finally {
          this.isBusy = false;
          if (this.isOpenState) this.render();
        }
        return;
      }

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
      btn.addEventListener('click', async () => {
        const type = btn.dataset.sellCrop as CropType;
        const cfg = CROP_CONFIGS[type];

        if (this.isOnlineMode && this.callbacks.onOnlineThiefSell) {
          if (this.isBusy) return;
          this.isBusy = true;
          this.render();
          try {
            const res = await this.callbacks.onOnlineThiefSell(type);
            if (res.ok && res.earned && res.totalSold) {
              this.audio.playCashRegister();
              this.setFeedback(
                `Đã bán ${res.totalSold} ${cfg.label} (+$${res.earned})!`,
                'success'
              );
              this.callbacks.onNotice?.(`+$${res.earned} (${cfg.label})`, 'crop');
            } else {
              this.audio.playError();
              this.setFeedback(res.error ?? 'Không có nông sản này trong balo.', 'error');
            }
          } finally {
            this.isBusy = false;
            if (this.isOpenState) this.render();
          }
          return;
        }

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
      btn.addEventListener('click', async () => {
        const key = btn.dataset.buyTool as UnlockToolKey;
        const def = UNLOCK_TOOLS_CATALOG.find((t) => t.key === key);

        if (this.isOnlineMode && this.callbacks.onOnlineThiefBuyTool) {
          if (this.isBusy) return;
          this.isBusy = true;
          this.render();
          try {
            const res = await this.callbacks.onOnlineThiefBuyTool(key);
            if (res.ok && def) {
              this.audio.playUpgradeSuccess();
              this.setFeedback(
                `Đã mua ${def.title}! Phím [${key === 'knife' ? '1' : '2'}] sẵn sàng trộm & đánh choáng (hết trận sẽ đặt lại)!`,
                'success'
              );
              this.callbacks.onNotice?.(`Mở khóa ${def.title}!`, 'crop');
            } else {
              this.audio.playError();
              this.setFeedback(res.error ?? 'Chưa đủ tiền mua dụng cụ.', 'error');
            }
          } finally {
            this.isBusy = false;
            if (this.isOpenState) this.render();
          }
          return;
        }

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
      btn.addEventListener('click', async () => {
        const key = btn.dataset.buyUpgrade as UpgradeKey;
        const def = UPGRADE_CATALOG.find((u) => u.key === key);

        if (this.isOnlineMode && this.callbacks.onOnlineThiefBuyUpgrade) {
          if (this.isBusy) return;
          this.isBusy = true;
          this.render();
          try {
            const res = await this.callbacks.onOnlineThiefBuyUpgrade(key);
            if (res.ok && def && res.newLevel !== undefined) {
              this.audio.playUpgradeSuccess();
              this.setFeedback(
                `Đã nâng ${def.title} lên Cấp ${res.newLevel} (${def.formatStat(res.newLevel)}) cho trận này!`,
                'success'
              );
              this.callbacks.onNotice?.(`Đã nâng ${def.title} Lv.${res.newLevel}!`, 'crop');
            } else {
              this.audio.playError();
              this.setFeedback(res.error ?? 'Không thể nâng cấp.', 'error');
            }
          } finally {
            this.isBusy = false;
            if (this.isOpenState) this.render();
          }
          return;
        }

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
