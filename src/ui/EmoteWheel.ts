import type { EmotePresetId } from '../types';

export interface EmoteWheelItem {
  id: EmotePresetId;
  emoji: string;
  shortLabel: string;
  fullText: string;
  accent: string;
  hoverFill: string;
}

export const EMOTE_WHEEL_ITEMS: readonly EmoteWheelItem[] = [
  {
    id: 'mercy',
    emoji: '😱',
    shortLabel: 'Tha em!',
    fullText: 'Tha em anh ơi!!',
    accent: '#fbbf24',
    hoverFill: 'rgba(251, 191, 36, 0.34)',
  },
  {
    id: 'taunt',
    emoji: '😜',
    shortLabel: 'Lêu lêu!',
    fullText: 'Lêu lêu bắt được không!',
    accent: '#f472b6',
    hoverFill: 'rgba(244, 114, 182, 0.34)',
  },
  {
    id: 'durian',
    emoji: '🍈',
    shortLabel: 'Sầu riêng!',
    fullText: 'Sầu riêng của tao!',
    accent: '#4ade80',
    hoverFill: 'rgba(74, 222, 128, 0.34)',
  },
  {
    id: 'dance',
    emoji: '💃',
    shortLabel: 'Nhảy trêu!',
    fullText: 'Nhảy múa trêu ngươi!',
    accent: '#c084fc',
    hoverFill: 'rgba(192, 132, 252, 0.34)',
  },
  {
    id: 'bark',
    emoji: '🐺',
    shortLabel: 'Gâu gâu!',
    fullText: 'Gâu gâu! Chạy đi!',
    accent: '#fb923c',
    hoverFill: 'rgba(251, 146, 60, 0.34)',
  },
  {
    id: 'halt',
    emoji: '🚨',
    shortLabel: 'Đứng lại!',
    fullText: 'Đứng lại tên trộm kia!',
    accent: '#38bdf8',
    hoverFill: 'rgba(56, 189, 248, 0.34)',
  },
];

export interface EmoteWheelCallbacks {
  onSelectEmote: (emoteId: EmotePresetId) => void;
  onOpenChange?: (isOpen: boolean) => void;
}

const SLICE_COUNT = EMOTE_WHEEL_ITEMS.length;
const SLICE_DEG = 360 / SLICE_COUNT; // 60°
const INNER_R = 58;
const OUTER_R = 148;
const LABEL_R = 104;
const DEADZONE_R = 36;
const GAP_DEG = 1.6;

function polarToCartesian(r: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: Math.cos(rad) * r, y: Math.sin(rad) * r };
}

function createWedgePath(startDeg: number, endDeg: number, rIn: number, rOut: number): string {
  const p1 = polarToCartesian(rOut, startDeg);
  const p2 = polarToCartesian(rOut, endDeg);
  const p3 = polarToCartesian(rIn, endDeg);
  const p4 = polarToCartesian(rIn, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOut} ${rOut} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rIn} ${rIn} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

/**
 * Circular Radial Emoji Wheel triggered by [T].
 * Supports BOTH:
 *  - Hold [T] -> move mouse into any slice -> release [T] to fire emoji!
 *  - Tap [T] (or click HUD button) -> move mouse into slice -> Click (or tap [T] / keys 1-6) to fire!
 * Works seamlessly whether mouse is pinned via [Ctrl] (Pointer Lock) or unlocked!
 */
export class EmoteWheel {
  private readonly root: HTMLDivElement;
  private readonly wheelBox: HTMLDivElement;
  private readonly slicePaths: SVGPathElement[] = [];
  private readonly sliceLabels: HTMLDivElement[] = [];
  private readonly centerEmojiEl: HTMLElement;
  private readonly centerTitleEl: HTMLElement;
  private readonly centerHintEl: HTMLElement;
  private readonly virtualDotEl: HTMLDivElement;
  private readonly pointerArrowEl: HTMLDivElement;

  private openState = false;
  private keyHeld = false;
  private openedAt = 0;
  private hoveredIdx: number | null = null;
  private virtualX = 0;
  private virtualY = 0;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: EmoteWheelCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.id = 'hud-emote-wheel-overlay';
    this.root.className =
      'hidden pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/25 select-none';

    this.wheelBox = document.createElement('div');
    this.wheelBox.id = 'hud-emote-wheel';
    this.wheelBox.className =
      'relative w-[290px] h-[290px] sm:w-[330px] sm:h-[330px] flex items-center justify-center';
    this.root.appendChild(this.wheelBox);

    // Outer ambient ring glow + SVG 6-wedge circular wheel
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '-160 -160 320 320');
    svg.setAttribute('class', 'w-full h-full drop-shadow-[0_12px_40px_rgba(0,0,0,0.85)]');

    // Outer subtle circular rim
    const bgRing = document.createElementNS(svgNs, 'circle');
    bgRing.setAttribute('cx', '0');
    bgRing.setAttribute('cy', '0');
    bgRing.setAttribute('r', String(OUTER_R + 4));
    bgRing.setAttribute('fill', 'rgba(10, 13, 25, 0.72)');
    bgRing.setAttribute('stroke', 'rgba(255, 255, 255, 0.14)');
    bgRing.setAttribute('stroke-width', '2');
    svg.appendChild(bgRing);

    for (let i = 0; i < SLICE_COUNT; i++) {
      const item = EMOTE_WHEEL_ITEMS[i];
      const startDeg = -120 + i * SLICE_DEG + GAP_DEG;
      const endDeg = -60 + i * SLICE_DEG - GAP_DEG;
      const path = document.createElementNS(svgNs, 'path');
      path.setAttribute('d', createWedgePath(startDeg, endDeg, INNER_R, OUTER_R));
      path.setAttribute('fill', 'rgba(20, 24, 42, 0.88)');
      path.setAttribute('stroke', 'rgba(255, 255, 255, 0.16)');
      path.setAttribute('stroke-width', '1.8');
      path.style.transition = 'fill 90ms ease, stroke 90ms ease, transform 110ms ease';
      path.style.transformOrigin = '0px 0px';
      path.style.cursor = 'pointer';
      path.dataset.sliceIndex = String(i);
      svg.appendChild(path);
      this.slicePaths.push(path);

      // HTML emoji + short label positioned accurately over each wedge center
      const midDeg = -90 + i * SLICE_DEG;
      const pos = polarToCartesian(LABEL_R, midDeg);
      const pctX = ((pos.x + 160) / 320) * 100;
      const pctY = ((pos.y + 160) / 320) * 100;

      const labelEl = document.createElement('div');
      labelEl.className =
        'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center text-center transition-transform duration-100';
      labelEl.style.left = `${pctX.toFixed(2)}%`;
      labelEl.style.top = `${pctY.toFixed(2)}%`;
      labelEl.innerHTML = `
        <span class="text-2xl sm:text-[28px] leading-none drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)]">${item.emoji}</span>
        <span class="mt-0.5 text-[10px] sm:text-[11px] font-extrabold text-white/90 whitespace-nowrap drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">${item.shortLabel}</span>
      `;
      this.wheelBox.appendChild(labelEl);
      this.sliceLabels.push(labelEl);
    }

    this.wheelBox.insertBefore(svg, this.wheelBox.firstChild);

    // Directional aim triangle around center hub
    this.pointerArrowEl = document.createElement('div');
    this.pointerArrowEl.className =
      'hidden pointer-events-none absolute inset-0 flex items-center justify-center';
    this.pointerArrowEl.innerHTML = `
      <div class="w-3 h-3 rotate-45 bg-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.95)] rounded-[2px] -translate-y-[58px]"></div>
    `;
    this.wheelBox.appendChild(this.pointerArrowEl);

    // Center hub displaying huge hovered Emoji + Vietnamese caption
    const centerHub = document.createElement('div');
    centerHub.className =
      'pointer-events-none absolute w-[108px] h-[108px] sm:w-[118px] sm:h-[118px] rounded-full bg-[#0d1120]/96 border-2 border-white/20 shadow-[0_0_28px_rgba(0,0,0,0.9)] flex flex-col items-center justify-center text-center px-2 transition-colors duration-100';
    centerHub.innerHTML = `
      <div id="emote-wheel-center-emoji" class="text-3xl sm:text-4xl leading-none">💬</div>
      <div id="emote-wheel-center-title" class="mt-1 text-[10px] sm:text-[11px] font-black text-amber-200 leading-tight line-clamp-2">Di chuột chọn</div>
      <div id="emote-wheel-center-hint" class="mt-0.5 text-[9px] text-white/50 font-semibold">Click / Thả [T]</div>
    `;
    this.wheelBox.appendChild(centerHub);

    this.centerEmojiEl = centerHub.querySelector('#emote-wheel-center-emoji')!;
    this.centerTitleEl = centerHub.querySelector('#emote-wheel-center-title')!;
    this.centerHintEl = centerHub.querySelector('#emote-wheel-center-hint')!;

    // Glowing virtual cursor dot (shown when Pointer Lock is active via [Ctrl]!)
    this.virtualDotEl = document.createElement('div');
    this.virtualDotEl.className =
      'hidden pointer-events-none absolute left-1/2 top-1/2 w-4 h-4 -ml-2 -mt-2 rounded-full bg-amber-300 border-2 border-white shadow-[0_0_16px_rgba(251,191,36,0.95)]';
    this.wheelBox.appendChild(this.virtualDotEl);

    parent.appendChild(this.root);

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown, true);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    this.root.addEventListener('touchstart', this.onTouchSelect, { passive: false });
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(fromKeyHold = false): void {
    if (this.openState) return;
    this.openState = true;
    this.keyHeld = fromKeyHold;
    this.openedAt = performance.now();
    this.virtualX = 0;
    this.virtualY = 0;
    this.setHoveredIndex(null);

    const locked = Boolean(document.pointerLockElement);
    this.virtualDotEl.classList.toggle('hidden', !locked);
    this.virtualDotEl.style.transform = 'translate(0px, 0px)';

    this.root.classList.remove('hidden');
    this.callbacks.onOpenChange?.(true);
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.keyHeld = false;
    this.setHoveredIndex(null);
    this.virtualDotEl.classList.add('hidden');
    this.root.classList.add('hidden');
    this.callbacks.onOpenChange?.(false);
  }

  public toggle(): boolean {
    if (this.openState) {
      if (this.hoveredIdx !== null) {
        this.confirmSelection(this.hoveredIdx);
        return false;
      }
      this.close();
      return false;
    }
    this.open(false);
    return true;
  }

  /** Called on KeyT keydown from main.ts */
  public handleKeyTDown(): void {
    if (!this.openState) {
      this.open(true);
    } else if (this.hoveredIdx !== null) {
      this.confirmSelection(this.hoveredIdx);
    } else {
      this.close();
    }
  }

  private confirmSelection(idx: number): void {
    const item = EMOTE_WHEEL_ITEMS[idx];
    this.close();
    if (item) {
      this.callbacks.onSelectEmote(item.id);
    }
  }

  private computeSliceFromOffset(dx: number, dy: number): number | null {
    const dist = Math.hypot(dx, dy);
    if (dist < DEADZONE_R) return null;
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const shifted = (((deg + 120) % 360) + 360) % 360;
    return Math.floor(shifted / SLICE_DEG) % SLICE_COUNT;
  }

  private setHoveredIndex(idx: number | null): void {
    this.hoveredIdx = idx;

    for (let i = 0; i < SLICE_COUNT; i++) {
      const item = EMOTE_WHEEL_ITEMS[i];
      const active = i === idx;
      const path = this.slicePaths[i];
      const label = this.sliceLabels[i];

      path.setAttribute('fill', active ? item.hoverFill : 'rgba(20, 24, 42, 0.88)');
      path.setAttribute('stroke', active ? item.accent : 'rgba(255, 255, 255, 0.16)');
      path.setAttribute('stroke-width', active ? '2.8' : '1.8');
      path.style.transform = active ? 'scale(1.045)' : 'scale(1)';

      label.style.transform = active
        ? 'translate(-50%, -50%) scale(1.16)'
        : 'translate(-50%, -50%) scale(1)';
    }

    if (idx !== null) {
      const item = EMOTE_WHEEL_ITEMS[idx];
      const midDeg = -90 + idx * SLICE_DEG;
      this.pointerArrowEl.classList.remove('hidden');
      this.pointerArrowEl.style.transform = `rotate(${midDeg + 90}deg)`;

      this.centerEmojiEl.textContent = item.emoji;
      this.centerTitleEl.textContent = item.shortLabel;
      this.centerTitleEl.style.color = item.accent;
      this.centerHintEl.textContent = this.keyHeld ? 'Thả [T] hoặc Click' : 'Click để hiện';
    } else {
      this.pointerArrowEl.classList.add('hidden');
      this.centerEmojiEl.textContent = '💬';
      this.centerTitleEl.textContent = 'Di chuột chọn';
      this.centerTitleEl.style.color = '#fde68a';
      this.centerHintEl.textContent = this.keyHeld ? 'Thả [T] để gửi' : 'Click ô / [ESC] hủy';
    }
  }

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.openState) return;

    const locked = Boolean(document.pointerLockElement);
    this.virtualDotEl.classList.toggle('hidden', !locked);

    if (locked) {
      this.virtualX += e.movementX * 0.95;
      this.virtualY += e.movementY * 0.95;
      const len = Math.hypot(this.virtualX, this.virtualY);
      const maxR = 132;
      if (len > maxR) {
        this.virtualX = (this.virtualX / len) * maxR;
        this.virtualY = (this.virtualY / len) * maxR;
      }
      this.virtualDotEl.style.transform = `translate(${this.virtualX.toFixed(1)}px, ${this.virtualY.toFixed(1)}px)`;
      this.setHoveredIndex(this.computeSliceFromOffset(this.virtualX, this.virtualY));
    } else {
      const rect = this.wheelBox.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      this.setHoveredIndex(this.computeSliceFromOffset(dx, dy));
    }
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.openState) return;
    if ((e.target as HTMLElement | null)?.closest('#hud-emote-toggle-btn')) return;

    // Right click always cancels the wheel cleanly
    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }

    if (e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      if (this.hoveredIdx !== null) {
        this.confirmSelection(this.hoveredIdx);
      } else {
        this.close();
      }
    }
  };

  private readonly onTouchSelect = (e: TouchEvent): void => {
    if (!this.openState || e.touches.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const touch = e.touches[0];
    const rect = this.wheelBox.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const idx = this.computeSliceFromOffset(touch.clientX - cx, touch.clientY - cy);
    if (idx !== null) {
      this.confirmSelection(idx);
    } else {
      this.close();
    }
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.openState) return;

    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }

    // Quick number keys 1..6 while wheel is open
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= SLICE_COUNT) {
        e.preventDefault();
        e.stopPropagation();
        this.confirmSelection(n - 1);
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (!this.openState || e.code !== 'KeyT') return;
    const heldMs = performance.now() - this.openedAt;
    this.keyHeld = false;

    if (this.hoveredIdx !== null) {
      // Hold-T + move to wedge + release T -> immediately fire emoji!
      this.confirmSelection(this.hoveredIdx);
    } else if (heldMs >= 260) {
      // Held T long enough in center -> cancel cleanly on release
      this.close();
    } else {
      // Quick tap of T -> stay open in toggle mode until player hovers & clicks / taps T
      this.setHoveredIndex(this.hoveredIdx);
    }
  };

  public dispose(): void {
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    this.root.remove();
  }
}
