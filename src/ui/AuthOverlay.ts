import type {
  ApiClient,
  AuthUser,
  PlayerRole,
  RoomSummary,
  UserProfiles,
} from '../network/ApiClient';
import type {
  MatchmakingStatusPayload,
  RoomJoinOptions,
} from '../network/SocketClient';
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
  roomOptions?: RoomJoinOptions;
}

export interface GuestUpgradeSuccess {
  token: string;
  user: AuthUser;
  profiles: UserProfiles;
  inActiveMatch: boolean;
}

export interface AuthOverlayCallbacks {
  onSelectOnlineRole: (session: OnlineSessionSelection) => void;
  onPlayOffline: (characterModel: string) => void;
  onAuthenticated?: (user: AuthUser) => void;
  onGuestUpgraded?: (data: GuestUpgradeSuccess) => void;
  onCloseUpgradeInMatch?: () => void;
  onOpenLeaderboard?: () => void;
  onOpenDonate?: () => void;
  onOpenGuide?: () => void;
  onCancelMatchmaking?: () => void;
}

type OverlayView =
  | 'auth'
  | 'role_select'
  | 'offline_character'
  | 'upgrade_guest'
  | 'matchmaking';
type AuthTab = 'login' | 'register';
type RoomSelectMode = 'public' | 'private_create' | 'join_code';

export class AuthOverlay {
  private readonly overlay: HTMLDivElement;
  private isVisible = true;
  private view: OverlayView = 'auth';
  private tab: AuthTab = 'login';

  private loading = false;
  private guestLoading = false;
  private restoringSession = false;
  private upgradeInActiveMatch = false;
  private errorMessage = '';
  private infoMessage = '';
  private serverOnline: boolean | null = null;
  private dbReady = false;

  private user: AuthUser | null = null;
  private profiles: UserProfiles | null = null;
  private guestNickname = '';

  // Multi-Room & ?room=ABCD invite link state
  private roomMode: RoomSelectMode = 'public';
  private selectedPublicRoomCode = ''; // '' = auto-match best public room
  private roomCodeInput = '';
  private invitedRoomCode = '';
  private invitedRoomInfo: RoomSummary | null = null;
  private publicRooms: RoomSummary[] = [];
  private totalOnlinePlayers = 0;
  private loadingRooms = false;

  // 10-second Matchmaking Queue UI state
  private matchmakingRole: PlayerRole = 'thief';
  private matchmakingStatus: MatchmakingStatusPayload | null = null;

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
      'pointer-events-auto touch-scroll-y fixed inset-0 z-50 flex items-center justify-center bg-[#040712] p-2.5 sm:p-4 overflow-y-auto';
    parent.appendChild(this.overlay);

    // Detect ?room=ABCD invite query param immediately!
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) {
      const cleaned = urlRoom
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12);
      if (cleaned) {
        this.invitedRoomCode = cleaned;
        this.roomCodeInput = cleaned;
        this.roomMode = 'join_code';
      }
    }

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
    if (this.view === 'role_select') {
      void this.refreshPublicRooms();
    }
  }

  public showMatchmaking(role: PlayerRole, initialStatus?: MatchmakingStatusPayload | null): void {
    this.isVisible = true;
    this.view = 'matchmaking';
    this.matchmakingRole = role;
    this.matchmakingStatus = initialStatus ?? {
      remainingSec: 10,
      totalSec: 10,
      queuedCount: 1,
      guardCount: role === 'guard' ? 1 : 0,
      thiefCount: role === 'thief' ? 1 : 0,
      players: this.user ? [{ username: this.user.username, role }] : [],
    };
    this.errorMessage = '';
    this.overlay.classList.remove('hidden');
    this.render();
  }

  public updateMatchmakingStatus(status: MatchmakingStatusPayload): void {
    this.matchmakingStatus = status;
    if (!this.isVisible || this.view !== 'matchmaking') {
      this.isVisible = true;
      this.view = 'matchmaking';
      this.overlay.classList.remove('hidden');
      this.render();
      return;
    }

    // Fast DOM update without flickering the card!
    const secEl = document.getElementById('mm-countdown-sec');
    const barEl = document.getElementById('mm-progress-bar');
    const countEl = document.getElementById('mm-player-count');
    const listEl = document.getElementById('mm-players-list');

    if (secEl && barEl && countEl && listEl) {
      secEl.textContent = `${status.remainingSec}s`;
      const pct = Math.min(
        100,
        Math.max(0, ((status.totalSec - status.remainingSec) / Math.max(1, status.totalSec)) * 100)
      );
      barEl.style.width = `${pct.toFixed(1)}%`;
      countEl.textContent = `👥 ${status.queuedCount} người chơi cùng ghép trận (${status.guardCount} 🔦 Bảo Vệ · ${status.thiefCount} 🌽 Trộm)`;
      listEl.innerHTML = this.renderMatchmakingPlayersHtml(status.players);
    } else {
      this.render();
    }
  }

  public showUpgradeGuest(inActiveMatch = false): void {
    this.upgradeInActiveMatch = inActiveMatch;
    this.isVisible = true;
    this.view = 'upgrade_guest';
    this.errorMessage = '';
    this.infoMessage = '';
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
        this.callbacks.onAuthenticated?.(me.user);
      } catch {
        this.view = this.user && this.profiles ? 'role_select' : 'auth';
      }
    } else {
      this.view = 'auth';
    }
    this.render();
    if (this.view === 'role_select') {
      void this.refreshPublicRooms();
    }
  }

  private async refreshPublicRooms(): Promise<void> {
    this.loadingRooms = true;
    const list = await this.api.listRooms();
    this.loadingRooms = false;
    if (list.ok) {
      this.publicRooms = list.rooms;
      this.totalOnlinePlayers = list.totalOnlinePlayers;
    }
    if (this.isVisible && this.view === 'role_select') {
      this.updateRoomListSectionOnly();
    }
  }

  private async bootstrapSession(): Promise<void> {
    const health = await this.api.checkHealth();
    this.serverOnline = health.ok;
    this.dbReady = health.dbReady;

    if (health.ok) {
      const roomsPromise = this.api.listRooms().then((list) => {
        if (list.ok) {
          this.publicRooms = list.rooms;
          this.totalOnlinePlayers = list.totalOnlinePlayers;
        }
      });

      const invitePromise = this.invitedRoomCode
        ? this.api.getRoomInfo(this.invitedRoomCode).then((res) => {
            if (res.ok && res.room) {
              this.invitedRoomInfo = res.room;
            } else {
              this.infoMessage = `Phòng được mời "${this.invitedRoomCode}" chưa tồn tại hoặc đã đóng — bạn có thể chọn phòng khác.`;
              this.invitedRoomCode = '';
              this.roomCodeInput = '';
              this.roomMode = 'public';
            }
          })
        : Promise.resolve();

      await Promise.all([roomsPromise, invitePromise]);
    }

    const existingToken = this.api.getToken();
    if (existingToken && health.ok) {
      this.restoringSession = true;
      this.render();
      try {
        const me = await this.api.getMe();
        this.user = me.user;
        this.profiles = me.profiles;
        this.view = 'role_select';
        this.callbacks.onAuthenticated?.(me.user);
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
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-semibold text-emerald-300"><span class="w-2 h-2 rounded-full bg-emerald-400"></span>Online sẵn sàng • ${this.totalOnlinePlayers} đang chơi</span>`;
    }
    if (this.serverOnline && !this.dbReady) {
      return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-[11px] font-semibold text-amber-200"><span class="w-2 h-2 rounded-full bg-amber-400"></span>Online (Chế độ Khách sẵn sàng)</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/40 text-[11px] font-semibold text-rose-200"><span class="w-2 h-2 rounded-full bg-rose-400"></span>Máy chủ Online đang tắt (Có thể chơi Offline)</span>`;
  }

  private renderInviteBanner(): string {
    if (!this.invitedRoomCode) return '';
    const countLabel = this.invitedRoomInfo
      ? `(${this.invitedRoomInfo.playerCount}/${this.invitedRoomInfo.maxPlayers} người chơi)`
      : '';
    return `
      <div class="mt-3 rounded-2xl bg-gradient-to-r from-emerald-500/20 via-teal-500/15 to-sky-500/20 border border-emerald-400/55 px-3.5 py-2.5 text-xs font-bold text-emerald-100 flex items-center justify-between gap-2">
        <span>🎉 Bạn được mời vào Phòng <strong class="font-mono text-amber-200">${this.escapeHtml(this.invitedRoomCode)}</strong> ${countLabel}</span>
      </div>
    `;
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
                  class="min-h-[44px] w-full min-w-0 flex flex-col justify-center text-left px-2.5 py-1.5 rounded-xl border transition cursor-pointer overflow-hidden ${
                    selected
                      ? 'bg-amber-400/20 border-amber-300 text-amber-100 font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.3)]'
                      : 'bg-white/5 hover:bg-white/12 border-white/10 text-white/80 font-semibold'
                  }"
                  title="${this.escapeHtml(entry.displayName)} (${this.escapeHtml(entry.fileName)})"
                >
                  <div class="text-[11px] leading-tight truncate w-full">${this.escapeHtml(entry.displayName)}</div>
                  <div class="text-[9px] leading-tight text-white/45 font-mono truncate w-full mt-0.5">${this.escapeHtml(entry.fileName)}</div>
                </button>
              `;
            })
            .join('')
        : `<div class="col-span-full py-6 text-center text-xs text-white/45">Không tìm thấy nhân vật phù hợp.</div>`;

    return `
      <div class="rounded-2xl bg-black/40 border border-white/12 p-3 sm:p-4">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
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
            class="w-40 sm:w-52 rounded-xl bg-black/55 border border-white/15 focus:border-amber-400 focus:outline-none px-3 py-1.5 text-xs text-white placeholder-white/35"
          />
        </div>

        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
          <!-- Left: Live 3D Rotating Preview Canvas -->
          <div class="md:col-span-4 rounded-2xl bg-gradient-to-b from-[#17223a] to-[#0a0f1c] border border-amber-400/25 p-2 flex flex-col justify-between">
            <div class="relative w-full ${compact ? 'h-[175px] sm:h-[205px]' : 'h-[220px] sm:h-[245px]'} rounded-xl overflow-hidden bg-black/30">
              <div id="char-preview-host" class="w-full h-full"></div>
              <div
                id="char-preview-loading"
                class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-bold text-amber-200"
              >
                ⏳ Đang tải 3D...
              </div>
              <span class="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[9px] text-white/55 bg-black/50 px-2 py-0.5 rounded-full whitespace-nowrap">
                Kéo để xoay 360°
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

          <!-- Right: Filter Pills + Scrollable Grid of GLTF Models -->
          <div class="md:col-span-8 flex flex-col min-w-0">
            <div class="flex flex-wrap gap-1.5 mb-2 shrink-0">
              ${catButtonsHtml}
            </div>
            <div
              class="touch-scroll-y overflow-y-auto pr-1 ${compact ? 'max-h-[185px] sm:max-h-[212px]' : 'max-h-[225px] sm:max-h-[250px]'}"
            >
              <div
                id="char-grid-list"
                class="grid grid-cols-2 sm:grid-cols-3 gap-1.5 auto-rows-max content-start"
              >
                ${cardsHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderRoomPickerHtml(): string {
    const publicRoomsHtml =
      this.publicRooms.length > 0
        ? this.publicRooms
            .map((r) => {
              const selected = this.selectedPublicRoomCode === r.roomCode;
              const isFull = r.playerCount >= r.maxPlayers;
              return `
                <button
                  type="button"
                  data-pick-public-room="${this.escapeHtml(r.roomCode)}"
                  ${isFull ? 'disabled' : ''}
                  class="px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5 ${
                    selected
                      ? 'bg-emerald-400/25 border-emerald-300 text-emerald-100'
                      : isFull
                        ? 'bg-white/5 border-white/10 text-white/35 cursor-not-allowed'
                        : 'bg-white/6 hover:bg-white/14 border-white/12 text-white/80'
                  }"
                >
                  <span class="font-mono">${this.escapeHtml(r.roomCode)}</span>
                  <span class="px-1.5 py-0.2 rounded-md bg-black/45 text-[10px] ${
                    isFull ? 'text-rose-300' : 'text-amber-200'
                  }">${r.playerCount}/${r.maxPlayers}</span>
                </button>
              `;
            })
            .join('')
        : `<span class="text-[11px] text-white/45">${this.loadingRooms ? 'Đang tải phòng...' : 'Phòng PUB-1 sẵn sàng'}</span>`;

    return `
      <div class="rounded-2xl bg-black/40 border border-white/12 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-sky-200">
            🏠 CHỌN PHÒNG CHƠI (TỐI ĐA 15 NGƯỜI/PHÒNG • TỰ ĐỘNG BÙ BOT 10V5)
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              data-room-mode="public"
              class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition ${
                this.roomMode === 'public'
                  ? 'bg-emerald-400 text-[#0c0e18]'
                  : 'bg-white/8 hover:bg-white/15 text-white/75'
              }"
            >🌐 Công Khai</button>
            <button
              type="button"
              data-room-mode="private_create"
              class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition ${
                this.roomMode === 'private_create'
                  ? 'bg-sky-400 text-[#0c0e18]'
                  : 'bg-white/8 hover:bg-white/15 text-white/75'
              }"
            >🔒 Tạo Phòng Riêng</button>
            <button
              type="button"
              data-room-mode="join_code"
              class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition ${
                this.roomMode === 'join_code'
                  ? 'bg-amber-400 text-[#0c0e18]'
                  : 'bg-white/8 hover:bg-white/15 text-white/75'
              }"
            >🔑 Nhập Mã Phòng</button>
          </div>
        </div>

        <div id="room-mode-body">
          ${
            this.roomMode === 'public'
              ? `
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-pick-public-room=""
                    class="px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold transition cursor-pointer ${
                      this.selectedPublicRoomCode === ''
                        ? 'bg-emerald-400/25 border-emerald-300 text-emerald-100'
                        : 'bg-white/6 hover:bg-white/14 border-white/12 text-white/75'
                    }"
                  >⚡ Ghép trận (10s)</button>
                  <div id="public-rooms-chips" class="flex flex-wrap items-center gap-1.5">
                    ${publicRoomsHtml}
                  </div>
                  <button
                    type="button"
                    id="btn-refresh-rooms"
                    class="ml-auto px-2 py-1 rounded-lg bg-white/8 hover:bg-white/16 border border-white/12 text-[10px] font-bold text-white/75 cursor-pointer transition"
                    title="Làm mới danh sách phòng"
                  >↻ Làm mới</button>
                </div>
              `
              : this.roomMode === 'private_create'
                ? `
                  <div class="rounded-xl bg-sky-500/12 border border-sky-400/35 px-3 py-2 text-[11px] text-sky-100 flex items-center justify-between gap-2">
                    <span>🔒 Khi bấm <strong>Vào Game</strong> bên dưới, hệ thống sẽ tạo <strong>Phòng Riêng mới (mã 5 ký tự)</strong> và hiện nút <strong>📋 Mời bạn (Copy Link)</strong> ngay trên màn hình chơi!</span>
                  </div>
                `
                : `
                  <div class="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      id="room-code-input"
                      value="${this.escapeHtml(this.roomCodeInput)}"
                      maxlength="12"
                      placeholder="Nhập mã phòng (vd: XK7PM hoặc PUB-1)"
                      class="flex-1 min-w-[200px] uppercase font-mono rounded-xl bg-black/55 border border-amber-400/45 focus:border-amber-300 focus:outline-none px-3 py-1.5 text-xs text-amber-100 placeholder-white/35 tracking-wider"
                    />
                    <span class="text-[11px] text-white/55">Nhập mã từ bạn bè rồi bấm chọn Phe bên dưới.</span>
                  </div>
                `
          }
        </div>
      </div>
    `;
  }

  private renderAuthView(): string {
    const isReg = this.tab === 'register';
    const disabledAttr = this.loading || this.guestLoading || this.restoringSession ? 'disabled' : '';
    const curChar = resolveCatalogEntry(this.selectedCharacterFile) ?? CHARACTER_CATALOG[0];

    const quickPlayLabel = this.invitedRoomCode
      ? `⚡ VÀO NGAY PHÒNG ${this.escapeHtml(this.invitedRoomCode)} (KHÁCH • 3 GIÂY)`
      : '⚡ CHƠI ONLINE NGAY (KHÁCH • 3 GIÂY)';

    return `
      <div class="w-full max-w-md max-h-[95vh] overflow-y-auto touch-scroll-y rounded-3xl bg-[#0e1220] border border-amber-400/25 shadow-[0_24px_90px_rgba(0,0,0,0.9)] p-5 sm:p-6 text-white">
        <div class="text-center">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/35 text-amber-200 text-[11px] font-bold tracking-wider uppercase mb-2">
            🌙 Trộm Đêm 3D • 10 Bảo Vệ vs 5 Trộm
          </div>
          <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
            ĐẠO CHÍCH NÔNG SẢN
          </h1>
          <div class="mt-2">${this.renderServerBadge()}</div>
        </div>

        ${this.renderInviteBanner()}

        ${
          this.restoringSession
            ? `<div class="mt-4 rounded-2xl bg-sky-500/10 border border-sky-400/30 px-4 py-2.5 text-center text-xs text-sky-200 font-semibold">
                 Đang khôi phục phiên chơi của bạn...
               </div>`
            : ''
        }

        ${
          this.errorMessage
            ? `<div class="mt-3 rounded-xl bg-rose-950/90 border border-rose-400/55 px-3.5 py-2 text-xs font-semibold text-rose-200">
                 ⚠️ ${this.escapeHtml(this.errorMessage)}
               </div>`
            : ''
        }
        ${
          this.infoMessage
            ? `<div class="mt-3 rounded-xl bg-emerald-950/85 border border-emerald-400/45 px-3.5 py-2 text-xs font-semibold text-emerald-200">
                 ✓ ${this.escapeHtml(this.infoMessage)}
               </div>`
            : ''
        }

        <!-- HERO QUICK-PLAY GUEST CARD (Zero-friction entry in 3 seconds!) -->
        <div class="mt-4 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-amber-500/10 to-sky-500/12 border-2 border-emerald-400/45 p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-black uppercase tracking-wider text-emerald-200">🚀 Vào chơi ngay — Không cần đăng ký</span>
            <span class="text-[10px] text-white/55">Lưu TK sau được</span>
          </div>
          <input
            id="guest-nickname-input"
            type="text"
            maxlength="18"
            value="${this.escapeHtml(this.guestNickname)}"
            placeholder="Tên hiển thị tùy chọn (để trống tự tạo)"
            ${disabledAttr}
            class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3 py-2 text-xs text-white placeholder-white/35"
          />
          <button
            type="button"
            id="btn-guest-instant"
            ${disabledAttr}
            class="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-400 via-teal-300 to-amber-300 hover:brightness-110 text-[#0a0f18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_24px_rgba(52,211,153,0.35)] cursor-pointer transition ${this.guestLoading ? 'opacity-65 cursor-wait' : ''}"
          >
            ${this.guestLoading ? '⏳ ĐANG VÀO PHÒNG...' : quickPlayLabel}
          </button>
          <button
            type="button"
            id="btn-guest-lobby"
            ${disabledAttr}
            class="w-full py-2 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-[11px] font-bold text-amber-100 cursor-pointer transition"
          >
            🎭 Chơi Khách — Chọn Phe, Tạo Phòng Riêng & 52 Skin 3D
          </button>
        </div>

        <!-- Divider -->
        <div class="mt-4 flex items-center gap-2.5 text-[10px] font-bold uppercase tracking-widest text-white/35">
          <span class="flex-1 h-px bg-white/10"></span>
          <span>Hoặc dùng tài khoản lưu lâu dài</span>
          <span class="flex-1 h-px bg-white/10"></span>
        </div>

        <!-- Login / Register Tabs -->
        <div class="mt-3 grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/45 border border-white/10">
          <button
            type="button"
            id="auth-tab-login"
            class="py-1.5 rounded-xl text-xs font-extrabold tracking-wide transition cursor-pointer ${
              !isReg
                ? 'bg-amber-400 text-[#0c0e18] shadow-[0_0_14px_rgba(251,191,36,0.3)]'
                : 'text-white/70 hover:text-white'
            }"
          >
            ĐĂNG NHẬP
          </button>
          <button
            type="button"
            id="auth-tab-register"
            class="py-1.5 rounded-xl text-xs font-extrabold tracking-wide transition cursor-pointer ${
              isReg
                ? 'bg-emerald-400 text-[#0c0e18] shadow-[0_0_14px_rgba(52,211,153,0.3)]'
                : 'text-white/70 hover:text-white'
            }"
          >
            ĐĂNG KÝ MỚI
          </button>
        </div>

        <form id="auth-form" class="mt-3 space-y-2.5">
          <input
            id="auth-username"
            name="username"
            type="text"
            autocomplete="username"
            required
            minlength="3"
            maxlength="24"
            placeholder="Tên đăng nhập (vd: daochich_99)"
            ${disabledAttr}
            class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-amber-400 focus:outline-none px-3.5 py-2 text-xs sm:text-sm text-white placeholder-white/30"
          />

          <input
            id="auth-password"
            name="password"
            type="password"
            autocomplete="${isReg ? 'new-password' : 'current-password'}"
            required
            minlength="4"
            maxlength="72"
            placeholder="Mật khẩu (tối thiểu 4 ký tự)"
            ${disabledAttr}
            class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-amber-400 focus:outline-none px-3.5 py-2 text-xs sm:text-sm text-white placeholder-white/30"
          />

          ${
            isReg
              ? `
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
                  class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3.5 py-2 text-xs sm:text-sm text-white placeholder-white/30"
                />
              `
              : ''
          }

          <button
            type="submit"
            id="auth-submit-btn"
            ${disabledAttr}
            class="w-full py-2.5 rounded-xl font-black text-xs tracking-wider uppercase transition cursor-pointer ${
              isReg
                ? 'bg-emerald-400/25 hover:bg-emerald-400/35 border border-emerald-300/60 text-emerald-100'
                : 'bg-amber-400/22 hover:bg-amber-400/32 border border-amber-300/60 text-amber-100'
            } ${this.loading ? 'opacity-65 cursor-wait' : ''}"
          >
            ${
              this.loading
                ? 'ĐANG XỬ LÝ...'
                : isReg
                  ? 'TẠO TÀI KHOẢN & CHỌN PHÒNG'
                  : 'ĐĂNG NHẬP & CHỌN PHÒNG'
            }
          </button>
        </form>

        <div class="mt-4 pt-3 border-t border-white/10 grid grid-cols-3 gap-1.5">
          <button
            type="button"
            id="auth-offline-btn"
            class="py-2 px-1.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-[11px] font-bold text-white/80 tracking-wide transition cursor-pointer flex items-center justify-center gap-1 truncate"
            title="Chơi Offline (${this.escapeHtml(curChar.displayName)})"
          >
            <span>🎮</span>
            <span class="truncate">Offline</span>
          </button>
          <button
            type="button"
            id="auth-leaderboard-btn"
            class="py-2 px-1.5 rounded-xl bg-amber-400/16 hover:bg-amber-400/28 border border-amber-300/45 text-[11px] font-extrabold text-amber-200 tracking-wide transition cursor-pointer flex items-center justify-center gap-1"
          >
            <span>🏆</span>
            <span>BXH</span>
          </button>
          <button
            type="button"
            id="auth-donate-btn"
            class="py-2 px-1.5 rounded-xl bg-pink-500/22 hover:bg-pink-500/36 border border-pink-400/55 text-[11px] font-extrabold text-pink-100 tracking-wide transition cursor-pointer flex items-center justify-center gap-1 shadow-[0_0_16px_rgba(236,72,153,0.22)]"
            title="Ủng hộ tác giả qua VietQR MB Bank"
          >
            <span>💝</span>
            <span>Donate</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderMatchmakingPlayersHtml(
    players: Array<{ username: string; role: PlayerRole }>
  ): string {
    if (!players || players.length === 0) {
      return `<span class="text-xs text-white/50">Đang kết nối hàng chờ ghép trận...</span>`;
    }
    return players
      .map((p) => {
        const isGuard = p.role === 'guard';
        return `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-bold ${
            isGuard
              ? 'bg-sky-500/18 border-sky-400/45 text-sky-100'
              : 'bg-amber-500/18 border-amber-400/45 text-amber-100'
          }">
            <span>${isGuard ? '🔦' : '🌽'}</span>
            <span>${this.escapeHtml(p.username)}</span>
          </span>
        `;
      })
      .join('');
  }

  private renderMatchmakingView(): string {
    const st = this.matchmakingStatus ?? {
      remainingSec: 10,
      totalSec: 10,
      queuedCount: 1,
      guardCount: this.matchmakingRole === 'guard' ? 1 : 0,
      thiefCount: this.matchmakingRole === 'thief' ? 1 : 0,
      players: this.user ? [{ username: this.user.username, role: this.matchmakingRole }] : [],
    };
    const pct = Math.min(
      100,
      Math.max(0, ((st.totalSec - st.remainingSec) / Math.max(1, st.totalSec)) * 100)
    );
    const isGuard = this.matchmakingRole === 'guard';

    return `
      <div class="w-full max-w-md rounded-3xl bg-[#0e1324] border-2 ${
        isGuard ? 'border-sky-400/50' : 'border-amber-400/50'
      } shadow-[0_24px_100px_rgba(0,0,0,0.95)] p-6 text-white text-center">
        <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full ${
          isGuard
            ? 'bg-sky-500/20 border border-sky-400/45 text-sky-200'
            : 'bg-amber-500/20 border border-amber-400/45 text-amber-200'
        } text-[11px] font-extrabold uppercase tracking-wider">
          ${isGuard ? '🔦 Phe Bảo Vệ' : '🌽 Phe Ăn Trộm'} • Ghép Trận 10 Giây
        </span>

        <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white mt-3">
          ĐANG TÌM GHÉP TRẬN...
        </h2>

        <!-- Spinning Radar + Countdown Circle -->
        <div class="relative mx-auto mt-5 w-32 h-32 flex items-center justify-center">
          <div class="absolute inset-0 rounded-full border-4 border-white/10"></div>
          <div class="absolute inset-0 rounded-full border-4 border-t-emerald-400 border-r-amber-300 border-b-transparent border-l-transparent animate-spin"></div>
          <div class="relative flex flex-col items-center justify-center">
            <span id="mm-countdown-sec" class="font-mono text-4xl font-black text-emerald-300 leading-none">${st.remainingSec}s</span>
            <span class="text-[10px] uppercase tracking-wider text-white/55 mt-1 font-bold">vào trận mới</span>
          </div>
        </div>

        <!-- Smooth 10s Progress Bar -->
        <div class="mt-5 w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
          <div
            id="mm-progress-bar"
            class="h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-300 to-amber-300 transition-[width] duration-300"
            style="width: ${pct.toFixed(1)}%"
          ></div>
        </div>

        <!-- Live Matched Humans Pool -->
        <div class="mt-4 rounded-2xl bg-black/45 border border-white/12 p-3.5 text-left">
          <div id="mm-player-count" class="text-xs font-extrabold text-emerald-300">
            👥 ${st.queuedCount} người chơi cùng ghép trận (${st.guardCount} 🔦 Bảo Vệ · ${st.thiefCount} 🌽 Trộm)
          </div>
          <div id="mm-players-list" class="mt-2.5 flex flex-wrap gap-1.5">
            ${this.renderMatchmakingPlayersHtml(st.players)}
          </div>
          <p class="mt-2.5 text-[11px] text-white/55 leading-relaxed">
            Người chơi ghép trận trong 10 giây này sẽ <strong class="text-white/85">vào chung 1 phòng mới (07:00)</strong>. Các vị trí còn trống sẽ tự động bù Bot chuẩn <strong class="text-amber-200">10 Bảo vệ / 5 Trộm</strong>.
          </p>
        </div>

        <button
          type="button"
          id="btn-cancel-matchmaking"
          class="mt-5 w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-xs font-extrabold text-rose-100 uppercase tracking-wider cursor-pointer transition"
        >
          ✕ Hủy tìm trận
        </button>
      </div>
    `;
  }

  private renderUpgradeGuestView(): string {
    const disabledAttr = this.loading ? 'disabled' : '';
    const thiefMoney = this.profiles?.thief.money ?? 0;
    const guardMoney = this.profiles?.guard.money ?? 0;

    return `
      <div class="w-full max-w-md rounded-3xl bg-[#0e1220] border border-emerald-400/40 shadow-[0_24px_90px_rgba(0,0,0,0.92)] p-6 text-white">
        <div class="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div>
            <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-[10px] font-extrabold uppercase text-emerald-300">
              💾 Lưu Tiến Trình Vĩnh Viễn
            </span>
            <h2 class="text-lg sm:text-xl font-black text-white mt-1">
              LIÊN KẾT TÀI KHOẢN CHÍNH THỨC
            </h2>
          </div>
          <button
            type="button"
            id="btn-upgrade-cancel"
            class="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 text-xs font-bold text-white/80 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <p class="mt-3 text-xs text-white/70 leading-relaxed">
          Toàn bộ tiền & nâng cấp của phiên Khách hiện tại (Trộm <strong class="text-amber-300">$${thiefMoney}</strong> · Bảo Vệ <strong class="text-sky-300">$${guardMoney}</strong>) sẽ được lưu thẳng vào <strong>Neon PostgreSQL</strong> để chơi lại trên mọi thiết bị!
        </p>

        ${
          this.errorMessage
            ? `<div class="mt-3 rounded-xl bg-rose-950/90 border border-rose-400/55 px-3.5 py-2 text-xs font-semibold text-rose-200">
                 ⚠️ ${this.escapeHtml(this.errorMessage)}
               </div>`
            : ''
        }

        <form id="upgrade-guest-form" class="mt-4 space-y-3">
          <div>
            <label for="upgrade-username" class="block text-[11px] font-bold uppercase text-white/65 mb-1">
              Tên tài khoản mới
            </label>
            <input
              id="upgrade-username"
              type="text"
              required
              minlength="3"
              maxlength="24"
              placeholder="vd: daochich_pro"
              ${disabledAttr}
              class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
            />
          </div>
          <div>
            <label for="upgrade-password" class="block text-[11px] font-bold uppercase text-white/65 mb-1">
              Mật khẩu
            </label>
            <input
              id="upgrade-password"
              type="password"
              required
              minlength="4"
              maxlength="72"
              placeholder="Tối thiểu 4 ký tự"
              ${disabledAttr}
              class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
            />
          </div>
          <div>
            <label for="upgrade-password-confirm" class="block text-[11px] font-bold uppercase text-white/65 mb-1">
              Nhập lại mật khẩu
            </label>
            <input
              id="upgrade-password-confirm"
              type="password"
              required
              minlength="4"
              maxlength="72"
              placeholder="Nhập lại mật khẩu"
              ${disabledAttr}
              class="w-full rounded-xl bg-black/50 border border-white/15 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-white/30"
            />
          </div>

          <button
            type="submit"
            ${disabledAttr}
            class="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 hover:brightness-110 text-[#0c0e18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_22px_rgba(52,211,153,0.3)] cursor-pointer transition"
          >
            ${this.loading ? '⏳ ĐANG LƯU...' : '💾 LƯU TÀI KHOẢN & TIẾP TỤC CHƠI'}
          </button>
        </form>
      </div>
    `;
  }

  private renderOfflineCharacterView(): string {
    return `
      <div class="w-full max-w-4xl max-h-[94vh] overflow-y-auto touch-scroll-y rounded-3xl bg-[#0e1220] border border-amber-400/30 shadow-[0_24px_95px_rgba(0,0,0,0.92)] p-4 sm:p-6 text-white">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
          <div>
            <span class="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/35 text-[10px] font-extrabold uppercase text-amber-200">
              🎮 Chế độ Offline • 10 Bảo vệ / 5 Trộm
            </span>
            <h2 class="text-lg sm:text-2xl font-black tracking-tight text-white mt-1">
              CHỌN NHÂN VẬT TRƯỚC KHI VÀO RUỘNG
            </h2>
          </div>
          <button
            type="button"
            id="offline-back-auth-btn"
            class="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-white/80 cursor-pointer transition"
          >
            ← Quay lại
          </button>
        </div>

        <div class="mt-3.5">
          ${this.renderCharacterPickerSection(false)}
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10">
          <div class="text-xs text-white/65">
            🐄 10 Bảo Vệ Bò (Cow.gltf) + 🐺 4 Sói Bảo Vệ (Wolf.gltf) + 🥷 4 Bot Trộm!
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
    const isGuest = Boolean(user.isGuest);

    return `
      <div class="w-full max-w-5xl max-h-[95vh] overflow-y-auto touch-scroll-y rounded-3xl bg-[#0e1220] border border-white/15 shadow-[0_24px_95px_rgba(0,0,0,0.92)] p-4 sm:p-5 text-white">
        <!-- Top Account Header -->
        <div class="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-white/10">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full ${
                isGuest
                  ? 'bg-amber-500/20 border border-amber-400/45 text-amber-200'
                  : 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
              } text-[10px] font-extrabold uppercase">
                ${isGuest ? '⚡ Chơi Khách' : '✓ Đã đăng nhập'}
              </span>
              <span class="text-sm font-black text-amber-200">👤 ${this.escapeHtml(user.username)}</span>
            </div>
            <h2 class="text-lg sm:text-xl font-black tracking-tight text-white mt-0.5">
              CHỌN NHÂN VẬT 3D, PHÒNG & PHE THAM CHIẾN
            </h2>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            ${
              isGuest
                ? `
                  <button
                    type="button"
                    id="role-upgrade-guest-btn"
                    class="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/32 border border-emerald-400/50 text-xs font-extrabold text-emerald-200 cursor-pointer transition"
                  >
                    💾 Lưu Tài Khoản
                  </button>
                `
                : ''
            }
            <button
              type="button"
              id="role-guide-btn"
              class="px-3 py-1.5 rounded-xl bg-emerald-500/18 hover:bg-emerald-500/32 border border-emerald-400/45 text-xs font-extrabold text-emerald-200 cursor-pointer transition"
              title="Xem hướng dẫn cách chơi & phím tắt"
            >
              📖 Hướng dẫn
            </button>
            <button
              type="button"
              id="role-donate-btn"
              class="px-3 py-1.5 rounded-xl bg-pink-500/22 hover:bg-pink-500/36 border border-pink-400/55 text-xs font-extrabold text-pink-100 cursor-pointer transition"
              title="Ủng hộ tác giả qua VietQR MB Bank"
            >
              💝 Donate
            </button>
            <button
              type="button"
              id="role-leaderboard-btn"
              class="px-3 py-1.5 rounded-xl bg-amber-400/18 hover:bg-amber-400/30 border border-amber-300/45 text-xs font-extrabold text-amber-200 cursor-pointer transition"
            >
              🏆 Top
            </button>
            <button
              type="button"
              id="role-offline-btn"
              class="px-3 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-white/85 cursor-pointer transition"
            >
              🎮 Offline
            </button>
            <button
              type="button"
              id="role-logout-btn"
              class="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-bold text-rose-200 cursor-pointer transition"
            >
              ${isGuest ? 'Đổi TK' : 'Đăng xuất'}
            </button>
          </div>
        </div>

        ${this.renderInviteBanner()}

        ${
          this.errorMessage
            ? `<div class="mt-2.5 rounded-xl bg-rose-950/90 border border-rose-400/55 px-3.5 py-2 text-xs font-semibold text-rose-200">
                 ⚠️ ${this.escapeHtml(this.errorMessage)}
               </div>`
            : ''
        }
        ${
          this.infoMessage
            ? `<div class="mt-2.5 rounded-xl bg-amber-950/80 border border-amber-400/45 px-3.5 py-2 text-xs font-semibold text-amber-200">
                 ℹ️ ${this.escapeHtml(this.infoMessage)}
               </div>`
            : ''
        }

        <!-- Multi-Room Selector Bar -->
        <div class="mt-3">
          ${this.renderRoomPickerHtml()}
        </div>

        <!-- Interactive 52-Character Selector + Live 3D Turntable Preview -->
        <div class="mt-3">
          ${this.renderCharacterPickerSection(true)}
        </div>

        <!-- Two Visual Role Cards -->
        <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
          <!-- CARD 1: PHE ĂN TRỘM -->
          <div class="rounded-2xl bg-gradient-to-b from-amber-500/12 to-black/45 border-2 border-amber-400/40 hover:border-amber-300 p-3.5 flex flex-col justify-between transition">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-[10px] font-extrabold uppercase text-amber-200">
                  🌽 Lén Lút & Hái Trộm
                </span>
                <span class="font-mono font-bold text-[11px] text-amber-200">⏱️ Trận 7p • Khởi đầu $0</span>
              </div>
              <h3 class="text-base sm:text-lg font-black text-amber-100 mt-1.5">PHE ĂN TRỘM</h3>
              <div class="mt-2 rounded-xl bg-black/45 border border-white/10 p-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="text-emerald-300 font-bold">Tổng kiếm: $${thief.stats.totalEarned}</span>
                <span class="font-mono text-amber-200">🌾 Đã trộm: ${thief.stats.cropsStolen} nông sản</span>
              </div>
            </div>
            <button
              type="button"
              id="btn-choose-thief"
              class="mt-3 w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 hover:brightness-110 text-[#0c0e18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_20px_rgba(251,191,36,0.28)] cursor-pointer transition"
            >
              VÀO GAME — PHE ĂN TRỘM
            </button>
          </div>

          <!-- CARD 2: PHE BẢO VỆ -->
          <div class="rounded-2xl bg-gradient-to-b from-sky-500/14 to-black/45 border-2 border-sky-400/40 hover:border-sky-300 p-3.5 flex flex-col justify-between transition">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-400/20 border border-sky-300/40 text-[10px] font-extrabold uppercase text-sky-200">
                  🔦 Tuần Tra & Truy Bắt
                </span>
                <span class="font-mono font-bold text-[11px] text-sky-200">⏱️ Trận 7p • Khởi đầu $0</span>
              </div>
              <h3 class="text-base sm:text-lg font-black text-sky-100 mt-1.5">PHE BẢO VỆ</h3>
              <div class="mt-2 rounded-xl bg-black/45 border border-white/10 p-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="font-mono text-sky-300">🎯 Đã bắt: ${guard.stats.thievesCaught} trộm</span>
                <span class="font-mono text-cyan-200">💥 Bắn trúng: ${guard.stats.hitsLanded}</span>
                <span class="font-mono text-amber-200">Tổng kiếm: $${guard.stats.totalEarned}</span>
              </div>
            </div>
            <button
              type="button"
              id="btn-choose-guard"
              class="mt-3 w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-400 via-cyan-300 to-blue-400 hover:brightness-110 text-[#0c0e18] font-black text-xs sm:text-sm tracking-wider uppercase shadow-[0_0_20px_rgba(56,189,248,0.3)] cursor-pointer transition"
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

    if (this.view === 'matchmaking') {
      this.overlay.innerHTML = this.renderMatchmakingView();
    } else if (this.view === 'upgrade_guest') {
      this.overlay.innerHTML = this.renderUpgradeGuestView();
    } else if (this.view === 'role_select' && this.user && this.profiles) {
      this.overlay.innerHTML = this.renderRoleSelectView();
    } else if (this.view === 'offline_character') {
      this.overlay.innerHTML = this.renderOfflineCharacterView();
    } else {
      this.overlay.innerHTML = this.renderAuthView();
    }

    this.bindEvents();
    this.mountPreviewIfPresent();
  }

  private updateRoomListSectionOnly(): void {
    const chips = document.getElementById('public-rooms-chips');
    if (!chips) return;
    chips.innerHTML =
      this.publicRooms.length > 0
        ? this.publicRooms
            .map((r) => {
              const selected = this.selectedPublicRoomCode === r.roomCode;
              const isFull = r.playerCount >= r.maxPlayers;
              return `
                <button
                  type="button"
                  data-pick-public-room="${this.escapeHtml(r.roomCode)}"
                  ${isFull ? 'disabled' : ''}
                  class="px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5 ${
                    selected
                      ? 'bg-emerald-400/25 border-emerald-300 text-emerald-100'
                      : isFull
                        ? 'bg-white/5 border-white/10 text-white/35 cursor-not-allowed'
                        : 'bg-white/6 hover:bg-white/14 border-white/12 text-white/80'
                  }"
                >
                  <span class="font-mono">${this.escapeHtml(r.roomCode)}</span>
                  <span class="px-1.5 py-0.2 rounded-md bg-black/45 text-[10px] ${
                    isFull ? 'text-rose-300' : 'text-amber-200'
                  }">${r.playerCount}/${r.maxPlayers}</span>
                </button>
              `;
            })
            .join('')
        : `<span class="text-[11px] text-white/45">Phòng PUB-1 sẵn sàng</span>`;
    this.bindPublicRoomChips();
  }

  private bindPublicRoomChips(): void {
    this.overlay.querySelectorAll<HTMLButtonElement>('[data-pick-public-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedPublicRoomCode = btn.dataset.pickPublicRoom ?? '';
        this.overlay.querySelectorAll<HTMLButtonElement>('[data-pick-public-room]').forEach((b) => {
          const active = (b.dataset.pickPublicRoom ?? '') === this.selectedPublicRoomCode;
          if (b.disabled) return;
          b.className = `px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5 ${
            active
              ? 'bg-emerald-400/25 border-emerald-300 text-emerald-100'
              : 'bg-white/6 hover:bg-white/14 border-white/12 text-white/80'
          }`;
        });
      });
    });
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
                  class="min-h-[44px] w-full min-w-0 flex flex-col justify-center text-left px-2.5 py-1.5 rounded-xl border transition cursor-pointer overflow-hidden ${
                    selected
                      ? 'bg-amber-400/20 border-amber-300 text-amber-100 font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.3)]'
                      : 'bg-white/5 hover:bg-white/12 border-white/10 text-white/80 font-semibold'
                  }"
                  title="${this.escapeHtml(entry.displayName)} (${this.escapeHtml(entry.fileName)})"
                >
                  <div class="text-[11px] leading-tight truncate w-full">${this.escapeHtml(entry.displayName)}</div>
                  <div class="text-[9px] leading-tight text-white/45 font-mono truncate w-full mt-0.5">${this.escapeHtml(entry.fileName)}</div>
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

        this.overlay.querySelectorAll<HTMLButtonElement>('[data-select-char]').forEach((b) => {
          const active = b.dataset.selectChar === this.selectedCharacterFile;
          b.className = `min-h-[44px] w-full min-w-0 flex flex-col justify-center text-left px-2.5 py-1.5 rounded-xl border transition cursor-pointer overflow-hidden ${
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
      const nickInput = document.getElementById('guest-nickname-input') as HTMLInputElement | null;
      nickInput?.addEventListener('input', () => {
        this.guestNickname = nickInput.value;
      });

      document.getElementById('btn-guest-instant')?.addEventListener('click', () => {
        void this.handleGuestQuickPlay(true);
      });
      document.getElementById('btn-guest-lobby')?.addEventListener('click', () => {
        void this.handleGuestQuickPlay(false);
      });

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

      document.getElementById('auth-leaderboard-btn')?.addEventListener('click', () => {
        this.callbacks.onOpenLeaderboard?.();
      });

      document.getElementById('auth-donate-btn')?.addEventListener('click', () => {
        this.callbacks.onOpenDonate?.();
      });

      const form = document.getElementById('auth-form') as HTMLFormElement | null;
      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        void this.handleSubmit();
      });
    } else if (this.view === 'matchmaking') {
      document.getElementById('btn-cancel-matchmaking')?.addEventListener('click', () => {
        this.callbacks.onCancelMatchmaking?.();
        this.showRoleSelect('Đã hủy tìm ghép trận.');
      });
    } else if (this.view === 'upgrade_guest') {
      document.getElementById('btn-upgrade-cancel')?.addEventListener('click', () => {
        if (this.upgradeInActiveMatch) {
          this.hide();
          this.callbacks.onCloseUpgradeInMatch?.();
        } else {
          this.view = this.user && this.profiles ? 'role_select' : 'auth';
          this.render();
        }
      });

      const form = document.getElementById('upgrade-guest-form') as HTMLFormElement | null;
      form?.addEventListener('submit', (e) => {
        e.preventDefault();
        void this.handleUpgradeGuestSubmit();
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
      // role_select view
      this.overlay.querySelectorAll<HTMLButtonElement>('[data-room-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.roomMode = btn.dataset.roomMode as RoomSelectMode;
          this.errorMessage = '';
          this.render();
          if (this.roomMode === 'public') {
            void this.refreshPublicRooms();
          }
        });
      });

      this.bindPublicRoomChips();

      document.getElementById('btn-refresh-rooms')?.addEventListener('click', () => {
        void this.refreshPublicRooms();
      });

      const codeInput = document.getElementById('room-code-input') as HTMLInputElement | null;
      codeInput?.addEventListener('input', () => {
        this.roomCodeInput = codeInput.value.toUpperCase();
      });

      document.getElementById('role-upgrade-guest-btn')?.addEventListener('click', () => {
        this.showUpgradeGuest(false);
      });

      document.getElementById('role-guide-btn')?.addEventListener('click', () => {
        this.callbacks.onOpenGuide?.();
      });

      document.getElementById('role-donate-btn')?.addEventListener('click', () => {
        this.callbacks.onOpenDonate?.();
      });

      document.getElementById('role-leaderboard-btn')?.addEventListener('click', () => {
        this.callbacks.onOpenLeaderboard?.();
      });

      document.getElementById('role-offline-btn')?.addEventListener('click', () => {
        this.hide();
        this.callbacks.onPlayOffline(this.selectedCharacterFile);
      });

      document.getElementById('role-logout-btn')?.addEventListener('click', () => {
        this.api.clearToken();
        this.user = null;
        this.profiles = null;
        this.view = 'auth';
        this.infoMessage = 'Đã đăng xuất.';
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

  private buildRoomJoinOptions(): { ok: true; opts: RoomJoinOptions } | { ok: false; error: string } {
    if (this.roomMode === 'private_create') {
      return { ok: true, opts: { createPrivate: true } };
    }
    if (this.roomMode === 'join_code') {
      const code = this.roomCodeInput
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');
      if (!code || code.length < 3) {
        return { ok: false, error: 'Vui lòng nhập mã phòng hợp lệ (vd: XK7PM hoặc PUB-1).' };
      }
      return { ok: true, opts: { roomCode: code } };
    }
    // Public mode: either explicit room code OR 10-second shared Matchmaking Queue!
    return {
      ok: true,
      opts: this.selectedPublicRoomCode
        ? { roomCode: this.selectedPublicRoomCode, useMatchmaking: false }
        : { useMatchmaking: true },
    };
  }

  private selectRole(role: PlayerRole): void {
    const token = this.api.getToken();
    if (!token || !this.user || !this.profiles) {
      this.view = 'auth';
      this.errorMessage = 'Phiên chơi không còn hợp lệ, vui lòng đăng nhập lại.';
      this.render();
      return;
    }

    const roomCheck = this.buildRoomJoinOptions();
    if (!roomCheck.ok) {
      this.errorMessage = roomCheck.error;
      this.render();
      return;
    }

    if (roomCheck.opts.useMatchmaking) {
      this.showMatchmaking(role);
    } else {
      this.hide();
    }
    this.callbacks.onSelectOnlineRole({
      token,
      user: this.user,
      role,
      profiles: this.profiles,
      characterModel: this.selectedCharacterFile,
      roomOptions: roomCheck.opts,
    });
  }

  private async handleGuestQuickPlay(instantJoin: boolean): Promise<void> {
    if (this.guestLoading || this.loading) return;
    this.guestLoading = true;
    this.errorMessage = '';
    this.infoMessage = '';
    this.render();

    try {
      const res = await this.api.guestQuickPlay(this.guestNickname.trim() || undefined);
      this.user = res.user;
      this.profiles = res.profiles;
      this.serverOnline = true;

      if (instantJoin) {
        const roomOptions: RoomJoinOptions = this.invitedRoomCode
          ? { roomCode: this.invitedRoomCode, useMatchmaking: false }
          : { useMatchmaking: true };
        if (roomOptions.useMatchmaking) {
          this.showMatchmaking('thief');
        } else {
          this.hide();
        }
        this.callbacks.onSelectOnlineRole({
          token: res.token,
          user: res.user,
          role: 'thief',
          profiles: res.profiles,
          characterModel: this.selectedCharacterFile,
          roomOptions,
        });
        return;
      }

      this.view = 'role_select';
      void this.refreshPublicRooms();
      this.callbacks.onAuthenticated?.(res.user);
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Không kết nối được server để chơi khách.';
    } finally {
      this.guestLoading = false;
      if (this.isVisible) this.render();
    }
  }

  private async handleUpgradeGuestSubmit(): Promise<void> {
    if (this.loading) return;

    const uInput = document.getElementById('upgrade-username') as HTMLInputElement | null;
    const pInput = document.getElementById('upgrade-password') as HTMLInputElement | null;
    const cInput = document.getElementById('upgrade-password-confirm') as HTMLInputElement | null;

    const username = uInput?.value.trim() ?? '';
    const password = pInput?.value ?? '';
    if (username.length < 3) {
      this.errorMessage = 'Tên tài khoản cần ít nhất 3 ký tự.';
      this.render();
      return;
    }
    if (password.length < 4) {
      this.errorMessage = 'Mật khẩu cần ít nhất 4 ký tự.';
      this.render();
      return;
    }
    if (cInput && cInput.value !== password) {
      this.errorMessage = 'Mật khẩu nhập lại không khớp.';
      this.render();
      return;
    }

    this.loading = true;
    this.errorMessage = '';
    this.render();

    try {
      const res = await this.api.upgradeGuestAccount(username, password);
      this.user = res.user;
      this.profiles = res.profiles;

      const wasInMatch = this.upgradeInActiveMatch;
      if (wasInMatch) {
        this.hide();
      } else {
        this.view = 'role_select';
        this.infoMessage = `Đã lưu tài khoản vĩnh viễn "${res.user.username}" lên Neon DB!`;
      }

      this.callbacks.onGuestUpgraded?.({
        token: res.token,
        user: res.user,
        profiles: res.profiles,
        inActiveMatch: wasInMatch,
      });
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Lưu tài khoản thất bại.';
    } finally {
      this.loading = false;
      if (this.isVisible) this.render();
    }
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
      void this.refreshPublicRooms();
      this.callbacks.onAuthenticated?.(res.user);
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
