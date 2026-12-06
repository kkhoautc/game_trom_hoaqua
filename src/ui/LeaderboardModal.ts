import type { ApiClient, PlayerRole } from '../network/ApiClient';
import type { LeaderboardEntry } from '../types';

export interface LeaderboardModalCallbacks {
  onOpenChange?: (isOpen: boolean) => void;
}

export class LeaderboardModal {
  private readonly overlay: HTMLDivElement;
  private openState = false;
  private period: 'week' | 'month' = 'week';
  private role: PlayerRole = 'thief';
  private loading = false;
  private entries: LeaderboardEntry[] = [];
  private dbReady = true;

  constructor(
    parent: HTMLElement,
    private readonly api: ApiClient,
    private readonly callbacks: LeaderboardModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'leaderboard-modal-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 overflow-y-auto';
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
    parent.appendChild(this.overlay);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.openState && e.code === 'Escape') {
      e.preventDefault();
      this.close();
    }
  };

  public isOpen(): boolean {
    return this.openState;
  }

  public open(initialRole?: PlayerRole): void {
    if (initialRole) this.role = initialRole;
    this.openState = true;
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.overlay.classList.remove('hidden');
    this.callbacks.onOpenChange?.(true);
    void this.fetchAndRender();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.overlay.classList.add('hidden');
    this.callbacks.onOpenChange?.(false);
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private async fetchAndRender(): Promise<void> {
    this.loading = true;
    this.render();
    const res = await this.api.getLeaderboard(this.period, this.role);
    this.loading = false;
    this.dbReady = res.dbReady;
    this.entries = res.entries;
    if (this.openState) this.render();
  }

  private render(): void {
    const isThief = this.role === 'thief';
    const rowsHtml = this.loading
      ? `<div class="py-10 text-center text-xs text-amber-200 font-semibold">⏳ Đang tải Bảng Xếp Hạng từ Neon PostgreSQL...</div>`
      : this.entries.length === 0
        ? `<div class="py-10 text-center text-xs text-white/55">
             Chưa có dữ liệu xếp hạng ${this.period === 'week' ? 'tuần' : 'tháng'} này.<br/>
             Hãy hoàn thành ván đấu 6 phút bằng tài khoản chính thức để ghi danh lên bảng vàng!
           </div>`
        : this.entries
            .map((e) => {
              const medal =
                e.rank === 1
                  ? '🥇'
                  : e.rank === 2
                    ? '🥈'
                    : e.rank === 3
                      ? '🥉'
                      : `#${e.rank}`;
              const rowBg =
                e.rank === 1
                  ? 'bg-gradient-to-r from-amber-500/22 to-yellow-500/8 border-amber-400/55'
                  : e.rank === 2
                    ? 'bg-slate-400/12 border-slate-300/35'
                    : e.rank === 3
                      ? 'bg-orange-500/12 border-orange-400/35'
                      : 'bg-white/5 border-white/10';
              const statDetail = isThief
                ? `<span class="font-mono font-black text-amber-300">$${e.moneyEarned}</span>
                   <span class="text-[10px] text-emerald-300 ml-2">🍈 ${e.duriansStolen} Sầu</span>`
                : `<span class="font-mono font-black text-sky-300">🎯 ${e.thievesCaught} Bắt</span>
                   <span class="text-[10px] text-amber-300 ml-2">$${e.moneyEarned}</span>`;
              const mvpBadge =
                e.mvpWins > 0
                  ? `<span class="px-1.5 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/40 text-[9px] font-black text-amber-200">👑 MVP ×${e.mvpWins}</span>`
                  : '';
              return `
                <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border ${rowBg}">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-7 text-center font-black text-sm shrink-0">${medal}</span>
                    <span class="font-bold text-xs sm:text-sm text-white truncate">${this.escapeHtml(e.username)}</span>
                    ${mvpBadge}
                  </div>
                  <div class="text-right shrink-0 text-xs">${statDetail}</div>
                </div>
              `;
            })
            .join('');

    this.overlay.innerHTML = `
      <div class="w-full max-w-xl rounded-3xl bg-[#0e1220] border border-amber-400/35 shadow-[0_24px_95px_rgba(0,0,0,0.92)] p-5 sm:p-6 text-white">
        <div class="flex items-center justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <span class="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/40 text-[10px] font-extrabold uppercase text-amber-200">
              🏆 Bảng Vàng Neon PostgreSQL
            </span>
            <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white mt-1">
              BẢNG XẾP HẠNG ĐẠO CHÍCH
            </h2>
          </div>
          <button
            type="button"
            id="lb-close-btn"
            class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white/85 cursor-pointer"
          >✕ Đóng</button>
        </div>

        <!-- Period + Role Filter Bars -->
        <div class="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 p-1 rounded-xl bg-black/45 border border-white/10">
            <button
              type="button"
              data-lb-period="week"
              class="px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                this.period === 'week'
                  ? 'bg-emerald-400 text-[#0c0e18]'
                  : 'text-white/70 hover:text-white'
              }"
            >📅 Tuần này</button>
            <button
              type="button"
              data-lb-period="month"
              class="px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                this.period === 'month'
                  ? 'bg-emerald-400 text-[#0c0e18]'
                  : 'text-white/70 hover:text-white'
              }"
            >🗓️ Tháng này</button>
          </div>

          <div class="flex items-center gap-1.5 p-1 rounded-xl bg-black/45 border border-white/10">
            <button
              type="button"
              data-lb-role="thief"
              class="px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                isThief
                  ? 'bg-amber-400 text-[#0c0e18]'
                  : 'text-white/70 hover:text-white'
              }"
            >👑 Vua Đạo Chích</button>
            <button
              type="button"
              data-lb-role="guard"
              class="px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                !isThief
                  ? 'bg-sky-400 text-[#0c0e18]'
                  : 'text-white/70 hover:text-white'
              }"
            >🛡️ Khắc Tinh Trộm</button>
          </div>
        </div>

        <div class="mt-3.5 space-y-1.5 max-h-[52vh] overflow-y-auto touch-scroll-y pr-1">
          ${rowsHtml}
        </div>

        <div class="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-[11px] text-white/50">
          <span>${this.dbReady ? '✓ Đồng bộ thời gian thực từ Neon DB' : '⚠️ Máy chủ Online đang tắt'}</span>
          <button
            type="button"
            id="lb-refresh-btn"
            class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 font-bold cursor-pointer"
          >↻ Làm mới</button>
        </div>
      </div>
    `;

    document.getElementById('lb-close-btn')?.addEventListener('click', () => this.close());
    document.getElementById('lb-refresh-btn')?.addEventListener('click', () => {
      void this.fetchAndRender();
    });
    this.overlay.querySelectorAll<HTMLButtonElement>('[data-lb-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.period = btn.dataset.lbPeriod === 'month' ? 'month' : 'week';
        void this.fetchAndRender();
      });
    });
    this.overlay.querySelectorAll<HTMLButtonElement>('[data-lb-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.role = btn.dataset.lbRole === 'guard' ? 'guard' : 'thief';
        void this.fetchAndRender();
      });
    });
  }
}
