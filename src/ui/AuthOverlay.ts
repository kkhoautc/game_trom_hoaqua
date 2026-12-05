import type {
  ApiClient,
  AuthUser,
  PlayerRole,
  UserProfiles,
} from '../network/ApiClient';
import {
  CHARACTER_CATALOG,
  getSavedCharacterFileName,
  resolveCatalogEntry,
  saveCharacterFileName,
  type CharacterModelEntry,
} from '../game/CharacterCatalog';
import {
  CharacterPreviewCanvas,
  type PreviewAnimMode,
} from './CharacterPreviewCanvas';

export interface OnlineSessionSelection {
  token: string;
  user: AuthUser;
  role: PlayerRole;
  profiles: UserProfiles;
  characterModel: string;
}

export interface AuthOverlayCallbacks {
  onSelectOnlineRole: (session: OnlineSessionSelection) => void;
  onPlayOffline: (characterModel: string) => void;
}

type OverlayView = 'auth' | 'role_select' | 'offline_character';
type AuthTab = 'login' | 'register';

export class AuthOverlay {
  private readonly overlay: HTMLDivElement;
  private isVisible = true;
  private view: OverlayView = 'auth';
  private tab: AuthTab = 'login';

  private loading = false;
  private restoringSession = false;
  private errorMessage = '';
  private infoMessage = '';
  private serverOnline: boolean | null = null;
  private dbReady = false;

  private user: AuthUser | null = null;
  private profiles: UserProfiles | null = null;

  // Character selector + 3D preview turntable state
  private selectedCharacterFile: string = getSavedCharacterFileName();
  private searchQuery = '';
  private categoryFilter: 'all' | CharacterModelEntry['category'] = 'all';
  private previewAnimMode: PreviewAnimMode = 'idle';
  private previewCanvas: CharacterPreviewCanvas | null = null;

  constructor(
    parent: HTMLElement,
    private readonly api: ApiClient,
    private readonly callbacks: AuthOverlayCallbacks
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'auth-overlay';
    this.overlay.className =
      'pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#020408]/92 p-3 sm:p-4 overflow-y-auto';
    parent.appendChild(this.overlay);

    this.render();
    void this.bootstrapSession();
  }

  public isOpen(): boolean {
    return this.isVisible;
  }

  public getSelectedCharacterFile(): string {
    return this.selectedCharacterFile;
  }

  private destroyPreview(): void {
    if (this.previewCanvas) {
      this.previewCanvas.dispose();
      this.previewCanvas = null;
    }
  }

  public hide(): void {
    this.isVisible = false;
    this.destroyPreview();
    this.overlay.classList.add('hidden');
  }

  public showAuth(): void {
    this.isVisible = true;
    this.view = 'auth';
    this.errorMessage = '';
    this.overlay.classList.remove('hidden');
    this.render();
  }

  public showRoleSelect(infoNotice?: string): void {
    this.isVisible = true;
    this.view = this.user && this.profiles ? 'role_select' : 'auth';
    this.errorMessage = '';
    if (infoNotice) this.infoMessage = infoNotice;
    this.overlay.classList.remove('hidden');
    this.render();
  }

  public async refreshAndShowRoleSelect(notice?: string): Promise<void> {
    this.isVisible = true;
    this.errorMessage = '';
    this.infoMessage = notice ?? '';
    this.overlay.classList.remove('hidden');
    if (this.api.getToken()) {
      try {
        const me = await this.api.getMe();
        this.user = me.user;
        this.profiles = me.profiles;
        this.view = 'role_select';
      } catch {
        this.view = this.user && this.profiles ? 'role_select' : 'auth';
      }
    } else {
      this.view = 'auth';
    }
    this.render();
  }

  private async bootstrapSession(): Promise<void> {
    const health = await this.api.checkHealth();
    this.serverOnline = health.ok;
    this.dbReady = health.dbReady;

    const existingToken = this.api.getToken();
    if (existingToken && health.ok && health.dbReady) {
      this.restoringSession = true;
      this.render();
      try {
        const me = await this.api.getMe();
        this.user = me.user;
        this.profiles = me.profiles;
        this.view = 'role_select';
        this.infoMessage = '';
      } catch {
        this.api.clearToken();
        this.user = null;
        this.profiles = null;
        this.view = 'auth';
      } finally {
        this.restoringSession = false;
        this.render();
      }
      return;
    }

    this.render();
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private getFilteredModels(): CharacterModelEntry[] {
    const q = this.searchQuery.trim().toLowerCase();
    return CHARACTER_CATALOG.filter((m) => {
      if (this.categoryFilter !== 'all' && m.category !== this.categoryFilter) {
        return false;
      }
      if (q && !m.displayName.toLowerCase().includes(q) && !m.fileName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }

  private renderServerBadge(): string {
    if (this.serverOnline === null) {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] text-white/70">⏳ Đang kiểm tra máy chủ...</span>`;
    }
    if (this.serverOnline && this.dbReady) {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-semibold text-emerald-300"><span class="w-2 h-2 rounded-full bg-emerald-400"></span>Online Server & Neon DB sẵn sàng</span>`;
    }
    if (this.serverOnline && !this.dbReady) {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-[11px] font-semibold text-amber-200"><span class="w-2 h-2 rounded-full bg-amber-400"></span>Server bật • Chưa kết nối Neon DB</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/40 text-[11px] font-semibold text-rose-200"><span class="w-2 h-2 rounded-full bg-rose-400"></span>Máy chủ Online đang tắt (Có thể chơi Offline)</span>`;
  }

  private renderCharacterPickerSection(compact = false): string {
    const selectedEntry =
      resolveCatalogEntry(this.selectedCharacterFile) ?? CHARACTER_CATALOG[0];
    const filtered = this.getFilteredModels();

    const categories: Array<{ id: 'all' | CharacterModelEntry['category']; label: string }> = [
      { id: 'all', label: `Tất cả (${CHARACTER_CATALOG.length})` },
      { id: 'civilian', label: 'Dân thường' },
      { id: 'guard', label: 'Chiến binh' },
      { id: 'fantasy', label: 'Giả tưởng' },
      { id: 'special', label: 'Nghề nghiệp' },
      { id: 'animal', label: 'Thú vị' },
    ];

    const catButtonsHtml = categories
      .map((cat) => {
        const active = this.categoryFilter === cat.id;
        return `
          <button
            type="button"
            data-char-cat="${cat.id}"
            class="px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
              active
                ? 'bg-amber-400 text-[#0c0e18]'
                : 'bg-white/8 hover:bg-white/15 text-white/75 border border-white/10'
            }"
          >${cat.label}</button>
        `;
      })
      .join('');

    const cardsHtml =
      filtered.length > 0
        ? filtered
            .map((entry) => {
              const selected = entry.fileName === this.selectedCharacterFile;
              return `
                <button
                  type="button"
                  data-select-char="${this.escapeHtml(entry.fileName)}"
                  class="text-left px-2.5 py-2 rounded-xl border transition cursor-pointer truncate ${
                    selected
                      ? 'bg-amber-400/20 border-amber-300 text-amber-100 font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.3)]'
                      : 'bg-white/5 hover:bg-white/12 border-white/10 text-white/80 font-semibold'
                  }"
                  title="${this.escapeHtml(entry.fileName)}"
                >
                  <div class="text-[11px] truncate">${this.escapeHtml(entry.displayName)}</div>
                  <div class="text-[9px] text-white/45 font-mono truncate">${this.escapeHtml(entry.fileName)}</div>
                </button>
              `;
            })
            .join('')
        : `<div class="col-span-full py-6 text-center text-xs text-white/45">Không tìm thấy nhân vật phù hợp.</div>`;

    return `
      <div class="rounded-2xl bg-black/40 border border-white/12 p-3.5 sm:p-4">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <div class="text-xs font-extrabold uppercase tracking-wider text-amber-200">
              🎭 CHỌN NHÂN VẬT 3D (${CHARACTER_CATALOG.length} MODEL .GLTF)
            </div>
            <div class="text-[11px] text-white/55">
              Đang chọn: <strong id="char-selected-name" class="text-emerald-300">${this.escapeHtml(selectedEntry.displayName)}</strong>
              <span class="font-mono text-white/40 ml-1">(${this.escapeHtml(selectedEntry.fileName)})</span>
            </div>
          </div>
          <input
            type="text"
            id="char-search-input"
            value="${this.escapeHtml(this.searchQuery)}"
            placeholder="🔍 Tìm tên nhân vật..."
            class="w-44 sm:w-52 rounded-xl bg-black/55 border border-white/15 focus:border-amber-400 focus:outline-none px-3 py-1.5 text-xs text-white placeholder-white/35"
          />
        </div>

        <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
          <!-- Left: Live 3D Rotating Preview Canvas -->
          <div class="md:col-span-4 rounded-2xl bg-gradient-to-b from-[#17223a] to-[#0a0f1c] border border-amber-400/25 p-2.5 flex flex-col justify-between">
            <div class="relative w-full ${compact ? 'h-[210px]' : 'h-[250px]'} rounded-xl overflow-hidden bg-black/30">
              <div id="char-preview-host" class="w-full h-full"></div>
              <div
                id="char-preview-loading"
                class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-bold text-amber-200"
              >
                ⏳ Đang tải 3D...
              </div>
              <span class="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[9px] text-white/55 bg-black/50 px-2 py-0.5 rounded-full whitespace-nowrap">
                Kéo chuột để xoay 360°
              </span>
            </div>

            <!-- Animation Mode Switcher -->
            <div class="mt-2 grid grid-cols-3 gap-1">
              <button
                type="button"
                data-preview-anim="idle"
                class="py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                  this.previewAnimMode === 'idle'
                    ? 'bg-amber-400 text-[#0c0e18]'
                    : 'bg-white/8 hover:bg-white/15 text-white/75'
                }"
              >Đứng</button>
              <button
                type="button"
                data-preview-anim="run"
                class="py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                  this.previewAnimMode === 'run'
                    ? 'bg-emerald-400 text-[#0c0e18]'
                    : 'bg-white/8 hover:bg-white/15 text-white/75'
                }"
              >Chạy</button>
              <button
                type="button"
                data-preview-anim="attack"
                class="py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                  this.previewAnimMode === 'attack'
                    ? 'bg-rose-400 text-[#0c0e18]'
                    : 'bg-white/8 hover:bg-white/15 text-white/75'
                }"
              >Đánh</button>
            </div>
          </div>

          <!-- Right: Filter Pills + Scrollable Grid of all 52 GLTF Models -->
          <div class="md:col-span-8 flex flex-col">
            <div class="flex flex-wrap gap-1.5 mb-2">
              ${catButtonsHtml}
            </div>
            <div
              id="char-grid-list"
              class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 overflow-y-auto pr-1 ${compact ? 'max-h-[210px]' : 'max-h-[250px]'}"
            >
              ${cardsHtml}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderAuthView(): string {
    const isReg = this.tab === 'register';
    const disabledAttr = this.loading || this.restoringSession ? 'disabled' : '';
    const curChar = resolveCatalogEntry(this.selectedCharacterFile) ?? CHARACTER_CATALOG[0];

    return `
      <div class="w-full max-w-md rounded-3xl bg-[#0e1220] border border-amber-400/25 shadow-[0_24px_90px_rgba(0,0,0,0.9)] p-6 sm:p-7 text-white">
        <div class="text-center">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/35 text-amber-200 text-[11px] font-bold tracking-wider uppercase mb-2.5">
            🌙 Trộm Đêm 3D • 52 Nhân Vật GLTF
          </div>
          <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
            ĐẠO CHÍCH NÔNG SẢN
          </h1>
          <div class="mt-2.5">${this.renderServerBadge()}</div>
        </div>

        ${
          this.restoringSession
            ? `<div class="mt-5 rounded-2xl bg-sky-500/10 border border-sky-400/30 px-4 py-3 text-center text-xs text-sky-200 font-semibold">
                 Đang khôi phục phiên đăng nhập của bạn...
               </div>`
            : ''
        }

        <!-- Login / Register Tabs -->
        <div class="mt-5 grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/45 border border-white/10">
          <button
            type="button"
            id="auth-tab-login"
            class="py-2 rounded-xl text-xs font-extrabold tracking-wide transition cursor-pointer ${
              !isReg
                ? 'bg-amber-400 text-[#0c0e18] shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                : 'text-white/70 hover:text-white'
            }"
          >
            ĐĂNG NHẬP
          </button>
          <button
            type="button"
            id="auth-tab-register"
            class="py-2 rounded-xl text-xs font-extrabold tracking-wide transition cursor-pointer ${
              isReg
                ? 'bg-emerald-400 text-[#0c0e18] shadow-[0_0_18px_rgba(52,211,153,0.35)]'
                : 'text-white/70 hover:text-white'
            }"
          >
            ĐĂNG KÝ MỚI
          </button>
        </div>

        ${
          this.errorMessage
            ? `<div class="mt-3.5 rounded-xl bg-rose-950/90 border border-rose-400/55 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                 ⚠️ ${this.escapeHtml(this.errorMessage)}
               </div>`
            : ''
        }
        ${
          this.infoMessage
            ? `<div class="mt-3.5 rounded-xl bg-emerald-950/85 border border-emerald-400/45 px-3.5 py-2.5 text-xs font-semibold text-emerald-200">
                 ✓ ${this.escapeHtml(this.infoMessage)}
               </div>`
            : ''
        }

        <form id="auth-form" class="mt-4 space-y-3.5">
          <div>
            <label for="auth-username" class="block text-[11px] font-bold uppercase tracking-wider text-white/65 mb-1">
              Tên đăng nhập
            </label>
            <input
              id="auth-username"
              name="username"
              type="text"
              autocomplete="username"
              required
              minlength="3"
              maxlength="24"
              placeholder="vd: daochich_99"
              ${disabledAttr}
              class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-amber-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
            />
          </div>

          <div>
            <label for="auth-password" class="block text-[11px] font-bold uppercase tracking-wider text-white/65 mb-1">
              Mật khẩu
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              autocomplete="${isReg ? 'new-password' : 'current-password'}"
              required
              minlength="4"
              maxlength="72"
              placeholder="Tối thiểu 4 ký tự"
              ${disabledAttr}
              class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-amber-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
            />
          </div>

          ${
            isReg
              ? `
                <div>
                  <label for="auth-password-confirm" class="block text-[11px] font-bold uppercase tracking-wider text-white/65 mb-1">
                    Nhập lại mật khẩu
                  </label>
                  <input
                    id="auth-password-confirm"
                    name="confirmPassword"
                    type="password"
                    autocomplete="new-password"
                    required
                    minlength="4"
                    maxlength="72"
                    placeholder="Nhập lại mật khẩu"
                    ${disabledAttr}
                    class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
                  />
                </div>
              `
              : ''
          }

          <button
            type="submit"
            id="auth-submit-btn"
            ${disabledAttr}
            class="w-full py-3 rounded-2xl font-black text-sm tracking-wider uppercase transition cursor-pointer ${
              isReg
                ? 'bg-gradient-to-r from-emerald-400 to-teal-300 text-[#0c0e18] shadow-[0_0_24px_rgba(52,211,153,0.3)] hover:brightness-110'
                : 'bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 text-[#0c0e18] shadow-[0_0_24px_rgba(251,191,36,0.3)] hover:brightness-110'
            } ${this.loading ? 'opacity-65 cursor-wait' : ''}"
          >
            ${
              this.loading
                ? 'ĐANG XỬ LÝ...'
                : isReg
                  ? 'TẠO TÀI KHOẢN & CHỌN NHÂN VẬT'
                  : 'ĐĂNG NHẬP & CHỌN NHÂN VẬT'
            }
          </button>
        </form>

        <div class="mt-5 pt-4 border-t border-white/10 space-y-2">
          <button
            type="button"
            id="auth-offline-btn"
            class="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/18 border border-amber-400/30 text-xs font-extrabold text-amber-100 tracking-wide transition cursor-pointer flex items-center justify-center gap-2"
          >
            <span>🎭</span>
            <span>Chọn Nhân Vật & Chơi Offline (${this.escapeHtml(curChar.displayName)})</span>
          </button>
          <p class="text-[11px] text-white/45 text-center">
            Tài khoản Online tự động lưu tiền & nâng cấp lên PostgreSQL và đồng bộ nhân vật 3D với người chơi khác.
          </p>
        </div>
      </div>
    `;
  }

  private renderOfflineCharacterView(): string {
    return `
      <div class="w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-3xl bg-[#0e1220] border border-amber-400/30 shadow-[0_24px_95px_rgba(0,0,0,0.92)] p-5 sm:p-6 text-white">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <span class="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/35 text-[10px] font-extrabold uppercase text-amber-200">
              🎮 Chế độ Offline • 1 Người Chơi
            </span>
            <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white mt-1">
              CHỌN NHÂN VẬT TRƯỚC KHI VÀO RUỘNG
            </h2>
          </div>
          <button
            type="button"
            id="offline-back-auth-btn"
            class="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-white/80 cursor-pointer transition"
          >
            ← Quay lại Đăng nhập
          </button>
        </div>

        <div class="mt-4">
          ${this.renderCharacterPickerSection(false)}
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10">
          <div class="text-xs text-white/65">
            🐄 Toàn bộ 24 NPC máy (16 Chủ ruộng đèn vàng + 8 Tuần tra đèn xanh) dùng model <strong>Cow.gltf</strong>!
          </div>
          <button
            type="button"
            id="btn-start-offline-game"
            class="px-6 py-3 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 hover:brightness-110 text-[#0c0e18] font-black text-sm tracking-wider uppercase shadow-[0_0_24px_rgba(251,191,36,0.35)] cursor-pointer transition"
          >
            🚀 VÀO GAME OFFLINE
          </button>
        </div>
      </div>
    `;
  }

  private renderRoleSelectView(): string {
    const user = this.user!;
    const profiles = this.profiles!;
    const thief = profiles.thief;
    const guard = profiles.guard;

    const unlockedToolsCount =
      (thief.upgrades.hasKnife ? 1 : 0) + (thief.upgrades.hasStick ? 1 : 0);
    const thiefUpgradeSum =
      thief.upgrades.backpackLevel +
      thief.upgrades.toolLevel +
      thief.upgrades.bootsLevel +
      thief.upgrades.armorLevel;

    const guardFlashRange = 36 + guard.upgrades.flashlightLevel * 8;
    const guardFlashDeg = 22 + guard.upgrades.flashlightLevel * 2;

    return `
      <div class="w-full max-w-5xl max-h-[95vh] overflow-y-auto rounded-3xl bg-[#0e1220] border border-white/15 shadow-[0_24px_95px_rgba(0,0,0,0.92)] p-5 sm:p-6 text-white">
        <!-- Top Account Header -->
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <div class="flex items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-extrabold uppercase text-emerald-300">
                Đã đăng nhập
              </span>
              <span class="text-sm font-black text-amber-200">👤 ${this.escapeHtml(user.username)}</span>
            </div>
            <h2 class="text-xl font-black tracking-tight text-white mt-0.5">
              CHỌN NHÂN VẬT 3D & PHE THAM CHIẾN
            </h2>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              id="role-offline-btn"
              class="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-white/85 cursor-pointer transition"
            >
              🎮 Chơi Offline
            </button>
            <button
              type="button"
              id="role-logout-btn"
              class="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-bold text-rose-200 cursor-pointer transition"
            >
              Đăng xuất
            </button>
          </div>
        </div>

        ${
          this.infoMessage
            ? `<div class="mt-3 rounded-xl bg-amber-950/80 border border-amber-400/45 px-3.5 py-2 text-xs font-semibold text-amber-200">
                 ℹ️ ${this.escapeHtml(this.infoMessage)}
               </div>`
            : ''
        }

        <!-- Interactive 52-Character Selector + Live 3D Turntable Preview -->
        <div class="mt-4">
          ${this.renderCharacterPickerSection(true)}
        </div>

        <!-- Two Visual Role Cards -->
        <div class="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <!-- CARD 1: PHE ĂN TRỘM -->
          <div class="rounded-2xl bg-gradient-to-b from-amber-500/12 to-black/45 border-2 border-amber-400/40 hover:border-amber-300 p-4 flex flex-col justify-between transition">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-[10px] font-extrabold uppercase text-amber-200">
                  🌽 Lén Lút & Hái Trộm
                </span>
                <span class="font-mono font-extrabold text-base text-amber-300">$${thief.money}</span>
              </div>
              <h3 class="text-lg font-black text-amber-100 mt-2">PHE ĂN TRỘM</h3>
              <div class="mt-2.5 rounded-xl bg-black/45 border border-white/10 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="text-emerald-300 font-bold">Dụng cụ: ${unlockedToolsCount}/2 (${thief.upgrades.hasKnife ? 'Dao ✓' : 'Dao 🔒'} · ${thief.upgrades.hasStick ? 'Gậy ✓' : 'Gậy 🔒'})</span>
                <span class="font-mono text-amber-200">Lv.${thiefUpgradeSum} · Balo ${12 + thief.upgrades.backpackLevel * 8}</span>
              </div>
            </div>
            <button
              type="button"
              id="btn-choose-thief"
              class="mt-3.5 w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 hover:brightness-110 text-[#0c0e18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_20px_rgba(251,191,36,0.28)] cursor-pointer transition"
            >
              VÀO GAME — PHE ĂN TRỘM
            </button>
          </div>

          <!-- CARD 2: PHE BẢO VỆ -->
          <div class="rounded-2xl bg-gradient-to-b from-sky-500/14 to-black/45 border-2 border-sky-400/40 hover:border-sky-300 p-4 flex flex-col justify-between transition">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-400/20 border border-sky-300/40 text-[10px] font-extrabold uppercase text-sky-200">
                  🔦 Tuần Tra & Truy Bắt
                </span>
                <span class="font-mono font-extrabold text-base text-sky-300">$${guard.money}</span>
              </div>
              <h3 class="text-lg font-black text-sky-100 mt-2">PHE BẢO VỆ</h3>
              <div class="mt-2.5 rounded-xl bg-black/45 border border-white/10 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="font-mono text-sky-300">🔦 Lv.${guard.upgrades.flashlightLevel} (${guardFlashRange}m·${guardFlashDeg}°)</span>
                <span class="font-mono ${guard.upgrades.hasDog ? 'text-emerald-300 font-bold' : 'text-white/55'}">
                  🐕 ${guard.upgrades.hasDog ? `Lv.${guard.upgrades.dogLevel}/5` : 'Chưa mua ($150)'}
                </span>
                <span class="font-mono text-sky-200">Bắt: ${guard.stats.thievesCaught}</span>
              </div>
            </div>
            <button
              type="button"
              id="btn-choose-guard"
              class="mt-3.5 w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-400 via-cyan-300 to-blue-400 hover:brightness-110 text-[#0c0e18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_20px_rgba(56,189,248,0.3)] cursor-pointer transition"
            >
              VÀO GAME — PHE BẢO VỆ
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private render(): void {
    this.destroyPreview();

    if (this.view === 'role_select' && this.user && this.profiles) {
      this.overlay.innerHTML = this.renderRoleSelectView();
    } else if (this.view === 'offline_character') {
      this.overlay.innerHTML = this.renderOfflineCharacterView();
    } else {
      this.overlay.innerHTML = this.renderAuthView();
    }

    this.bindEvents();
    this.mountPreviewIfPresent();
  }

  private mountPreviewIfPresent(): void {
    const host = document.getElementById('char-preview-host');
    if (!host) return;
    this.previewCanvas = new CharacterPreviewCanvas(host);
    this.previewCanvas.setAnimMode(this.previewAnimMode);
    this.loadPreviewModel(this.selectedCharacterFile);
  }

  private loadPreviewModel(fileName: string): void {
    const loadingEl = document.getElementById('char-preview-loading');
    if (loadingEl) loadingEl.classList.remove('hidden');
    void this.previewCanvas?.loadModel(fileName, () => {
      const el = document.getElementById('char-preview-loading');
      if (el) el.classList.add('hidden');
    });
  }

  private bindCharacterPickerEvents(): void {
    const searchInput = document.getElementById('char-search-input') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      this.updateCharacterGridOnly();
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-char-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.categoryFilter = btn.dataset.charCat as 'all' | CharacterModelEntry['category'];
        this.overlay.querySelectorAll<HTMLButtonElement>('[data-char-cat]').forEach((b) => {
          const active = b.dataset.charCat === this.categoryFilter;
          b.className = `px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
            active
              ? 'bg-amber-400 text-[#0c0e18]'
              : 'bg-white/8 hover:bg-white/15 text-white/75 border border-white/10'
          }`;
        });
        this.updateCharacterGridOnly();
      });
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-preview-anim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.previewAnim as PreviewAnimMode;
        this.previewAnimMode = mode;
        this.previewCanvas?.setAnimMode(mode);
        this.overlay.querySelectorAll<HTMLButtonElement>('[data-preview-anim]').forEach((b) => {
          const m = b.dataset.previewAnim;
          const active = m === mode;
          const activeColor =
            m === 'run'
              ? 'bg-emerald-400 text-[#0c0e18]'
              : m === 'attack'
                ? 'bg-rose-400 text-[#0c0e18]'
                : 'bg-amber-400 text-[#0c0e18]';
          b.className = `py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
            active ? activeColor : 'bg-white/8 hover:bg-white/15 text-white/75'
          }`;
        });
      });
    });

    this.bindGridItemClicks();
  }

  private updateCharacterGridOnly(): void {
    const grid = document.getElementById('char-grid-list');
    if (!grid) return;
    const filtered = this.getFilteredModels();
    grid.innerHTML =
      filtered.length > 0
        ? filtered
            .map((entry) => {
              const selected = entry.fileName === this.selectedCharacterFile;
              return `
                <button
                  type="button"
                  data-select-char="${this.escapeHtml(entry.fileName)}"
                  class="text-left px-2.5 py-2 rounded-xl border transition cursor-pointer truncate ${
                    selected
                      ? 'bg-amber-400/20 border-amber-300 text-amber-100 font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.3)]'
                      : 'bg-white/5 hover:bg-white/12 border-white/10 text-white/80 font-semibold'
                  }"
                  title="${this.escapeHtml(entry.fileName)}"
                >
                  <div class="text-[11px] truncate">${this.escapeHtml(entry.displayName)}</div>
                  <div class="text-[9px] text-white/45 font-mono truncate">${this.escapeHtml(entry.fileName)}</div>
                </button>
              `;
            })
            .join('')
        : `<div class="col-span-full py-6 text-center text-xs text-white/45">Không tìm thấy nhân vật phù hợp.</div>`;
    this.bindGridItemClicks();
  }

  private bindGridItemClicks(): void {
    this.overlay.querySelectorAll<HTMLButtonElement>('[data-select-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const file = btn.dataset.selectChar;
        if (!file) return;
        this.selectedCharacterFile = saveCharacterFileName(file);
        const entry = resolveCatalogEntry(this.selectedCharacterFile) ?? CHARACTER_CATALOG[0];

        const nameEl = document.getElementById('char-selected-name');
        if (nameEl) nameEl.textContent = entry.displayName;
        if (nameEl?.nextElementSibling) {
          nameEl.nextElementSibling.textContent = `(${entry.fileName})`;
        }

        // Highlight active card without tearing down the 3D WebGL canvas!
        this.overlay.querySelectorAll<HTMLButtonElement>('[data-select-char]').forEach((b) => {
          const active = b.dataset.selectChar === this.selectedCharacterFile;
          b.className = `text-left px-2.5 py-2 rounded-xl border transition cursor-pointer truncate ${
            active
              ? 'bg-amber-400/20 border-amber-300 text-amber-100 font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.3)]'
              : 'bg-white/5 hover:bg-white/12 border-white/10 text-white/80 font-semibold'
          }`;
        });

        this.loadPreviewModel(this.selectedCharacterFile);
      });
    });
  }

  private bindEvents(): void {
    if (this.view === 'auth') {
      document.getElementById('auth-tab-login')?.addEventListener('click', () => {
        if (this.tab === 'login') return;
        this.tab = 'login';
        this.errorMessage = '';
        this.infoMessage = '';
        this.render();
      });

      document.getElementById('auth-tab-register')?.addEventListener('click', () => {
        if (this.tab === 'register') return;
        this.tab = 'register';
        this.errorMessage = '';
        this.infoMessage = '';
        this.render();
      });

      document.getElementById('auth-offline-btn')?.addEventListener('click', () => {
        this.view = 'offline_character';
        this.render();
      });

      const form = document.getElementById('auth-form') as HTMLFormElement | null;
      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        void this.handleSubmit();
      });
    } else if (this.view === 'offline_character') {
      document.getElementById('offline-back-auth-btn')?.addEventListener('click', () => {
        this.view = this.user && this.profiles ? 'role_select' : 'auth';
        this.render();
      });
      document.getElementById('btn-start-offline-game')?.addEventListener('click', () => {
        this.hide();
        this.callbacks.onPlayOffline(this.selectedCharacterFile);
      });
      this.bindCharacterPickerEvents();
    } else {
      document.getElementById('role-offline-btn')?.addEventListener('click', () => {
        this.hide();
        this.callbacks.onPlayOffline(this.selectedCharacterFile);
      });

      document.getElementById('role-logout-btn')?.addEventListener('click', () => {
        this.api.clearToken();
        this.user = null;
        this.profiles = null;
        this.view = 'auth';
        this.infoMessage = 'Đã đăng xuất tài khoản.';
        this.errorMessage = '';
        this.render();
      });

      document.getElementById('btn-choose-thief')?.addEventListener('click', () => {
        this.selectRole('thief');
      });

      document.getElementById('btn-choose-guard')?.addEventListener('click', () => {
        this.selectRole('guard');
      });

      this.bindCharacterPickerEvents();
    }
  }

  private selectRole(role: PlayerRole): void {
    const token = this.api.getToken();
    if (!token || !this.user || !this.profiles) {
      this.view = 'auth';
      this.errorMessage = 'Phiên đăng nhập không còn hợp lệ, vui lòng đăng nhập lại.';
      this.render();
      return;
    }
    this.hide();
    this.callbacks.onSelectOnlineRole({
      token,
      user: this.user,
      role,
      profiles: this.profiles,
      characterModel: this.selectedCharacterFile,
    });
  }

  private async handleSubmit(): Promise<void> {
    if (this.loading) return;

    const usernameInput = document.getElementById('auth-username') as HTMLInputElement | null;
    const passwordInput = document.getElementById('auth-password') as HTMLInputElement | null;
    const confirmInput = document.getElementById('auth-password-confirm') as HTMLInputElement | null;

    const username = usernameInput?.value.trim() ?? '';
    const password = passwordInput?.value ?? '';

    if (username.length < 3) {
      this.errorMessage = 'Tên đăng nhập cần ít nhất 3 ký tự.';
      this.render();
      return;
    }
    if (password.length < 4) {
      this.errorMessage = 'Mật khẩu cần ít nhất 4 ký tự.';
      this.render();
      return;
    }
    if (this.tab === 'register' && confirmInput && confirmInput.value !== password) {
      this.errorMessage = 'Mật khẩu nhập lại không khớp.';
      this.render();
      return;
    }

    this.loading = true;
    this.errorMessage = '';
    this.infoMessage = '';
    this.render();

    try {
      const res =
        this.tab === 'register'
          ? await this.api.register(username, password)
          : await this.api.login(username, password);

      this.user = res.user;
      this.profiles = res.profiles;
      this.serverOnline = true;
      this.dbReady = true;
      this.view = 'role_select';
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Đăng nhập thất bại.';
    } finally {
      this.loading = false;
      this.render();
    }
  }

  public dispose(): void {
    this.destroyPreview();
    this.overlay.remove();
  }
}
