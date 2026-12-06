export interface DonateModalCallbacks {
  onCopied?: (msg: string) => void;
}

const BANK_NAME = 'MB Bank (Ngân hàng Quân Đội)';
const ACCOUNT_HOLDER = 'KHUAT DANG KHOA';
const ACCOUNT_NUMBER = '114432828';

/**
 * Clean outer-lobby VietQR Donate modal featuring the creator's MB Bank QR code
 * (/donate-qr.png) + 1-click Copy Account Number button.
 */
export class DonateModal {
  private readonly overlay: HTMLDivElement;
  private visible = false;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: DonateModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'donate-modal-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-[70] flex items-center justify-center bg-black/82 p-3 sm:p-4 overflow-y-auto';

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.close();
      }
    });

    this.overlay.innerHTML = `
      <div class="w-full max-w-sm rounded-3xl bg-[#0e1322] border-2 border-pink-400/45 shadow-[0_24px_95px_rgba(0,0,0,0.95)] p-5 text-white">
        <div class="flex items-start justify-between gap-2 pb-3 border-b border-white/10">
          <div>
            <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-pink-500/20 border border-pink-400/45 text-[10px] font-extrabold uppercase text-pink-200">
              💝 Ủng hộ tác giả
            </span>
            <h2 class="text-lg font-black tracking-tight text-white mt-1">
              DONATE MỜI CÀ PHÊ ☕
            </h2>
          </div>
          <button
            type="button"
            id="donate-close-btn"
            class="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white/85 cursor-pointer transition"
          >
            ✕
          </button>
        </div>

        <p class="mt-3 text-xs text-white/75 leading-relaxed text-center">
          Mọi đóng góp nhỏ đều giúp duy trì máy chủ Online mượt mà và ra thêm nhiều chế độ mới cho <strong class="text-amber-200">Đạo Chích Nông Sản 3D</strong>!
        </p>

        <!-- Crisp White VietQR Card -->
        <div class="mt-3.5 rounded-2xl bg-white p-3 shadow-xl flex flex-col items-center">
          <img
            src="/donate-qr.png"
            alt="VietQR MB Bank - KHUAT DANG KHOA - 114432828"
            class="w-full max-w-[260px] h-auto rounded-xl object-contain"
          />
        </div>

        <!-- Copyable Bank Account Details -->
        <div class="mt-3.5 rounded-2xl bg-black/45 border border-white/12 p-3 space-y-1.5 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="text-white/55">Ngân hàng</span>
            <span class="font-bold text-sky-200">${BANK_NAME}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-white/55">Chủ tài khoản</span>
            <span class="font-extrabold text-amber-200">${ACCOUNT_HOLDER}</span>
          </div>
          <div class="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
            <span class="text-white/55">Số tài khoản</span>
            <div class="flex items-center gap-2">
              <strong class="font-mono text-sm font-black text-emerald-300 tracking-wider">${ACCOUNT_NUMBER}</strong>
              <button
                type="button"
                id="donate-copy-stk-btn"
                class="px-2.5 py-1 rounded-lg bg-emerald-400/22 hover:bg-emerald-400/38 border border-emerald-300/55 text-[11px] font-extrabold text-emerald-100 cursor-pointer transition"
              >
                📋 Copy STK
              </button>
            </div>
          </div>
        </div>

        <div id="donate-copy-feedback" class="hidden mt-2 text-center text-[11px] font-bold text-emerald-300">
          ✓ Đã copy số tài khoản ${ACCOUNT_NUMBER}!
        </div>

        <button
          type="button"
          id="donate-done-btn"
          class="mt-4 w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-500 via-rose-400 to-amber-300 hover:brightness-110 text-[#0c0e18] font-black text-xs tracking-wider uppercase cursor-pointer transition"
        >
          💖 Cảm ơn bạn rất nhiều!
        </button>
      </div>
    `;

    parent.appendChild(this.overlay);

    this.overlay.querySelector('#donate-close-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#donate-done-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#donate-copy-stk-btn')?.addEventListener('click', () => {
      void this.copyAccountNumber();
    });

    window.addEventListener('keydown', this.onKeyDown);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public open(): void {
    this.visible = true;
    this.overlay.classList.remove('hidden');
    const fb = this.overlay.querySelector('#donate-copy-feedback');
    fb?.classList.add('hidden');
  }

  public close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.overlay.classList.add('hidden');
  }

  private async copyAccountNumber(): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ACCOUNT_NUMBER);
      } else {
        const tmp = document.createElement('textarea');
        tmp.value = ACCOUNT_NUMBER;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        tmp.remove();
      }
      const fb = this.overlay.querySelector('#donate-copy-feedback');
      fb?.classList.remove('hidden');
      this.callbacks.onCopied?.(`📋 Đã copy STK MB Bank: ${ACCOUNT_NUMBER} (${ACCOUNT_HOLDER})`);
    } catch {
      this.callbacks.onCopied?.(`STK MB Bank: ${ACCOUNT_NUMBER} — ${ACCOUNT_HOLDER}`);
    }
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.overlay.remove();
  }
}
