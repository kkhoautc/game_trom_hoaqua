export interface GuideModalCallbacks {
  onOpenChange?: (isOpen: boolean) => void;
}

const GUIDE_STORAGE_PREFIX = 'dao_chich_guide_seen_v1_';

/**
 * First-Time Login Onboarding & How-To-Play Modal:
 *  - Auto-opens once per account/guest on first login so new players immediately know
 *    WASD, Shift, Space, F (Flashlight), Ctrl (Pointer Lock), R (Reload), Z/X/C (Skills), etc.
 *  - Can also be re-opened anytime from the Lobby header or [ESC] Pause Menu.
 */
export class GuideModal {
  private readonly overlay: HTMLDivElement;
  private visible = false;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: GuideModalCallbacks = {}
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'guide-modal-overlay';
    this.overlay.className =
      'hidden pointer-events-auto touch-scroll-y fixed inset-0 z-[75] flex items-center justify-center bg-black/82 p-3 sm:p-4 overflow-y-auto';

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

  public openIfFirstTime(userKey: string): boolean {
    const key = `${GUIDE_STORAGE_PREFIX}${userKey}`;
    try {
      if (window.localStorage.getItem(key) === '1') {
        return false;
      }
      window.localStorage.setItem(key, '1');
    } catch {
      // Ignore private-browsing storage restrictions
    }
    this.open(true);
    return true;
  }

  public open(isFirstTimeWelcome = false): void {
    if (this.visible) return;
    this.visible = true;
    this.overlay.classList.remove('hidden');
    this.render(isFirstTimeWelcome);
    this.callbacks.onOpenChange?.(true);
  }

  public close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.overlay.classList.add('hidden');
    this.callbacks.onOpenChange?.(false);
  }

  private render(isFirstTimeWelcome: boolean): void {
    const kbd = (text: string, color = 'text-amber-200') =>
      `<kbd class="inline-block px-1.5 py-0.5 rounded-md bg-white/15 border border-white/15 font-mono text-[11px] font-bold ${color}">${text}</kbd>`;

    this.overlay.innerHTML = `
      <div class="w-full max-w-3xl max-h-[92vh] overflow-y-auto touch-scroll-y rounded-3xl bg-[#0e1324] border-2 border-amber-400/45 shadow-[0_24px_100px_rgba(0,0,0,0.95)] p-5 sm:p-6 text-white">
        <!-- Header -->
        <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-white/10">
          <div>
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/45 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
              ${isFirstTimeWelcome ? '🎉 Chào mừng tân thủ!' : '📖 Cẩm nang nhanh'} • Ván đấu 7 phút
            </span>
            <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white mt-1.5">
              HƯỚNG DẪN CHƠI — ĐẠO CHÍCH NÔNG SẢN 3D
            </h2>
          </div>
          <button
            type="button"
            id="guide-close-x-btn"
            class="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white/85 cursor-pointer transition shrink-0"
          >
            ✕
          </button>
        </div>

        <!-- 1. Basic Controls -->
        <div class="mt-4 rounded-2xl bg-black/45 border border-white/12 p-3.5 sm:p-4">
          <div class="text-xs font-extrabold uppercase tracking-wider text-emerald-300 mb-2.5">
            🎮 1. Điều Khiển Cơ Bản (Cả 2 Phe)
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-white/85">
            <div class="flex items-center gap-2">${kbd('W A S D')} <span>Di chuyển 4 hướng</span></div>
            <div class="flex items-center gap-2">${kbd('Shift')} <span>Giữ để chạy nhanh (tốn thể lực)</span></div>
            <div class="flex items-center gap-2">${kbd('Space', 'text-sky-300')} <span>Nhảy qua hàng rào gỗ 1.2m</span></div>
            <div class="flex items-center gap-2">${kbd('F', 'text-yellow-200')} <span>Bật / tắt đèn pin tầm xa <strong>76m</strong></span></div>
            <div class="flex items-center gap-2">${kbd('Ctrl', 'text-emerald-200')} <span><strong>Ghim / thoát chuột</strong> xoay góc nhìn FPS</span></div>
            <div class="flex items-center gap-2">${kbd('T', 'text-amber-300')} <span>Mở <strong>vòng tròn Emoji</strong> chọc đối thủ</span></div>
            <div class="flex items-center gap-2">${kbd('B', 'text-purple-200')} <span>Mở <strong>Cửa hàng</strong> nâng cấp trong trận</span></div>
            <div class="flex items-center gap-2">${kbd('ESC', 'text-rose-200')} <span>Mở Menu (chỉnh âm lượng / thoát trận)</span></div>
          </div>
        </div>

        <!-- 2. Two Roles Comparison -->
        <div class="mt-3.5 grid grid-cols-1 md:grid-cols-2 gap-3">
          <!-- Thief -->
          <div class="rounded-2xl bg-amber-500/10 border border-amber-400/40 p-3.5 space-y-2">
            <div class="text-xs font-black uppercase tracking-wider text-amber-200">
              🌽 2. Phe Ăn Trộm (Lén lút & Hái trộm)
            </div>
            <ul class="space-y-1.5 text-xs text-white/85 leading-relaxed">
              <li>• Bấm/giữ ${kbd('E', 'text-emerald-300')} để hái <strong>Ngô ($15)</strong> → mang về <strong class="text-fuchsia-300">★Shop bí mật</strong> bán và mua <strong>Dao [1]</strong> (chặt Mía $30), <strong>Gậy [2]</strong> (khều Sầu Riêng $80).</li>
              <li>• Bấm ${kbd('Q', 'text-rose-300')} hoặc Click để <strong>đánh choáng Sói & Bảo Vệ</strong>.</li>
              <li>• Chui vào <strong>bụi cây to</strong> rìa ruộng để ẩn nấp khỏi Bảo Vệ (cẩn thận: Sói vẫn đánh hơi thấy!).</li>
              <li>• Kỹ năng: ${kbd('Z', 'text-orange-200')} Mồi dụ Sói · ${kbd('X', 'text-slate-200')} Bom khói · ${kbd('C', 'text-fuchsia-200')} Phân thân.</li>
            </ul>
          </div>

          <!-- Guard -->
          <div class="rounded-2xl bg-sky-500/10 border border-sky-400/40 p-3.5 space-y-2">
            <div class="text-xs font-black uppercase tracking-wider text-sky-200">
              🔦 3. Phe Bảo Vệ (Bắn súng FPS & Truy bắt)
            </div>
            <ul class="space-y-1.5 text-xs text-white/85 leading-relaxed">
              <li>• Bấm ${kbd('Ctrl', 'text-emerald-200')} ghim chuột → <strong>Giữ Chuột trái / ${kbd('Q', 'text-rose-300')}</strong> sấy Hitscan tức thì, <strong>Giữ Chuột phải</strong> ngắm zoom, <strong>Cuộn chuột</strong> đổi góc nhìn 1/3.</li>
              <li>• Bắn <strong>ĐẦU sát thương x3</strong>! Băng đạn <strong>30 viên / ∞</strong>, hết tự nạp hoặc bấm ${kbd('R', 'text-amber-200')} nạp đạn (<strong>3s</strong>).</li>
              <li>• Kỹ năng: ${kbd('Z', 'text-rose-200')} Đặt Bẫy kẹp chân ẩn (hồi <strong>6s</strong>) · ${kbd('X', 'text-sky-200')} Thổi Còi hú đánh dấu Trộm.</li>
              <li>• Bấm ${kbd('B', 'text-purple-200')} mua <strong>Chó Sói</strong> đánh hơi xuyên bụi & nâng súng/giày!</li>
            </ul>
          </div>
        </div>

        <!-- 3. Minimap & Match Rule -->
        <div class="mt-3.5 rounded-2xl bg-white/5 border border-white/10 p-3 text-xs text-white/80 leading-relaxed flex flex-col gap-1.5">
          <div>
            🗺️ <strong class="text-white">Bản đồ nhỏ:</strong> Chỉ hiện <strong class="text-lime-300">▲ Bạn</strong> và mục tiêu bạn soi được (mất dấu vẫn lưu vị trí <strong>2 giây</strong>):
            <span class="text-rose-400 font-bold ml-1">● Đỏ = Trộm</span> ·
            <span class="text-sky-400 font-bold">● Xanh = Bảo vệ</span> ·
            <span class="text-orange-400 font-bold">◆ Cam = Sói</span> ·
            <span class="text-fuchsia-300 font-bold">★ Tím = Shop</span> (chỉ Trộm thấy).
          </div>
          <div>
            ⏱️ <strong class="text-amber-200">Luật trận 7 phút:</strong> Tiền & trang bị chỉ dùng trong trận — sang ván mới đặt lại từ <strong>$0</strong> cho công bằng!
          </div>
        </div>

        <!-- CTA -->
        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            id="guide-confirm-btn"
            class="w-full sm:w-auto px-7 py-3 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 hover:brightness-110 text-[#0c0e18] font-black text-sm tracking-wider uppercase shadow-[0_0_24px_rgba(251,191,36,0.35)] cursor-pointer transition"
          >
            ✅ ĐÃ HIỂU — BẮT ĐẦU CHƠI!
          </button>
        </div>
      </div>
    `;

    this.overlay.querySelector('#guide-close-x-btn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#guide-confirm-btn')?.addEventListener('click', () => this.close());
  }

  public dispose(): void {
    this.overlay.remove();
  }
}
