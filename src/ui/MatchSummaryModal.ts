import type { MatchSummaryPayload } from '../types';

export interface MatchSummaryModalCallbacks {
  onOpenLeaderboard?: () => void;
}

export class MatchSummaryModal {
  private readonly overlay: HTMLDivElement;
  private visible = false;
  private countdownSec = 12;
  private summary: MatchSummaryPayload | null = null;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: MatchSummaryModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'match-summary-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-40 flex items-center justify-center bg-black/78 p-3 sm:p-4 overflow-y-auto';
    parent.appendChild(this.overlay);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public show(summary: MatchSummaryPayload): void {
    this.summary = summary;
    this.countdownSec = summary.nextMatchInSec;
    this.visible = true;
    this.overlay.classList.remove('hidden');
    this.render();
  }

  public updateCountdown(sec: number): void {
    if (!this.visible) return;
    this.countdownSec = Math.max(0, Math.ceil(sec));
    const el = document.getElementById('mvp-next-match-countdown');
    if (el) {
      el.textContent = `⏱️ Ván mới bắt đầu sau ${this.countdownSec}s...`;
    }
  }

  public hide(): void {
    this.visible = false;
    this.overlay.classList.add('hidden');
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private render(): void {
    const s = this.summary;
    if (!s) return;

    const thiefCard = s.thiefMvp
      ? `
        <div class="rounded-2xl bg-gradient-to-br from-amber-500/24 via-yellow-500/12 to-black/50 border-2 border-amber-400/75 p-4 shadow-[0_0_28px_rgba(251,191,36,0.28)]">
          <div class="text-[11px] font-black uppercase tracking-wider text-amber-300">👑 VUA ĐẠO CHÍCH (MVP TRỘM)</div>
          <div class="text-xl font-black text-white mt-1 truncate">${this.escapeHtml(s.thiefMvp.username)}</div>
          <div class="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold">
            <span class="px-2 py-0.5 rounded-lg bg-amber-400/20 text-amber-200 font-mono">$${s.thiefMvp.moneyEarned}</span>
            <span class="px-2 py-0.5 rounded-lg bg-emerald-400/20 text-emerald-200">🍈 ${s.thiefMvp.duriansStolen} Sầu Riêng</span>
            <span class="px-2 py-0.5 rounded-lg bg-white/10 text-white/80">🌾 ${s.thiefMvp.cropsStolen} nông sản</span>
          </div>
        </div>
      `
      : `
        <div class="rounded-2xl bg-white/5 border border-white/12 p-4 text-center text-xs text-white/45">
          👑 VUA ĐẠO CHÍCH<br/>Chưa có người chơi Trộm ghi điểm ván này
        </div>
      `;

    const guardCard = s.guardMvp
      ? `
        <div class="rounded-2xl bg-gradient-to-br from-sky-500/24 via-cyan-500/12 to-black/50 border-2 border-sky-400/75 p-4 shadow-[0_0_28px_rgba(56,189,248,0.28)]">
          <div class="text-[11px] font-black uppercase tracking-wider text-sky-300">🛡️ KHẮC TINH CỦA TRỘM (MVP BẢO VỆ)</div>
          <div class="text-xl font-black text-white mt-1 truncate">${this.escapeHtml(s.guardMvp.username)}</div>
          <div class="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold">
            <span class="px-2 py-0.5 rounded-lg bg-sky-400/20 text-sky-200">🎯 ${s.guardMvp.thievesCaught} Hạ gục</span>
            <span class="px-2 py-0.5 rounded-lg bg-cyan-400/20 text-cyan-200">💥 ${s.guardMvp.hitsLanded} Trúng</span>
            <span class="px-2 py-0.5 rounded-lg bg-amber-400/20 text-amber-200 font-mono">$${s.guardMvp.moneyEarned}</span>
          </div>
        </div>
      `
      : `
        <div class="rounded-2xl bg-white/5 border border-white/12 p-4 text-center text-xs text-white/45">
          🛡️ KHẮC TINH CỦA TRỘM<br/>Chưa có người chơi Bảo Vệ ghi điểm ván này
        </div>
      `;

    const boardRows = s.scoreboard
      .map(
        (row, idx) => `
          <div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-mono text-white/45 w-5">#${idx + 1}</span>
              <span>${row.role === 'guard' ? '🔦' : '🌽'}</span>
              <span class="font-bold text-white truncate">${this.escapeHtml(row.username)}</span>
              ${row.isMvp ? '<span class="px-1.5 py-0.2 rounded bg-amber-400/25 text-amber-200 text-[9px] font-black">MVP</span>' : ''}
            </div>
            <span class="text-[11px] text-white/75 font-mono shrink-0">${this.escapeHtml(row.highlightLabel)}</span>
          </div>
        `
      )
      .join('');

    this.overlay.innerHTML = `
      <div class="w-full max-w-2xl rounded-3xl bg-[#0e1220]/96 border-2 border-amber-400/45 shadow-[0_24px_100px_rgba(0,0,0,0.95)] p-5 sm:p-6 text-white">
        <div class="text-center">
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/18 border border-amber-300/45 text-[11px] font-extrabold uppercase text-amber-200">
            🏁 KẾT THÚC VÁN #${s.matchNumber} • PHÒNG ${this.escapeHtml(s.roomCode)}
          </span>
          <h2 class="text-2xl sm:text-3xl font-black tracking-tight text-white mt-2">
            BẢNG VINH DANH MVP
          </h2>
          <div id="mvp-next-match-countdown" class="mt-1.5 text-xs font-extrabold text-emerald-300">
            ⏱️ Ván mới bắt đầu sau ${this.countdownSec}s...
          </div>
          <div class="mt-1 text-[11px] font-semibold text-amber-200/85">
            🔄 Ván mới (10 phút): Toàn bộ tiền & trang bị sẽ được đặt lại về $0 cho công bằng!
          </div>
        </div>

        <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${thiefCard}
          ${guardCard}
        </div>

        ${
          boardRows
            ? `
              <div class="mt-4">
                <div class="text-[10px] font-extrabold uppercase tracking-wider text-white/50 mb-1.5">Thành tích trận đấu</div>
                <div class="space-y-1.5 max-h-[28vh] overflow-y-auto">${boardRows}</div>
              </div>
            `
            : ''
        }

        <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            id="mvp-open-lb-btn"
            class="px-4 py-2 rounded-xl bg-amber-400/22 hover:bg-amber-400/35 border border-amber-300/55 text-xs font-extrabold text-amber-100 cursor-pointer transition"
          >
            🏆 Xem Bảng Xếp Hạng Tuần / Tháng
          </button>
          <button
            type="button"
            id="mvp-dismiss-btn"
            class="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white/85 cursor-pointer transition"
          >
            Đóng (Chờ ván mới)
          </button>
        </div>
      </div>
    `;

    document.getElementById('mvp-open-lb-btn')?.addEventListener('click', () => {
      this.hide();
      this.callbacks.onOpenLeaderboard?.();
    });
    document.getElementById('mvp-dismiss-btn')?.addEventListener('click', () => {
      this.hide();
    });
  }
}
