import type {
  CropType,
  DangerStatus,
  DeathDropSummary,
  DetectionReason,
  DogSnapshot,
  EmotePresetId,
  EngineStats,
  FieldPatch,
  GameStateSnapshot,
  GuardSensorAlert,
  HidingBush,
  MapEventState,
  MatchStateSnapshot,
  NPCSnapshot,
  PlayerTelemetry,
  RemotePlayerMinimapSnapshot,
  RoomRoster,
  TacticalGadgetKey,
  TacticalWorldSnapshot,
} from '../types';
import type { GuardProfile, PlayerRole } from '../network/ApiClient';
import { CROP_CONFIGS } from '../game/GameState';
import { NPCManager } from '../game/NPCManager';
import { EmoteWheel } from './EmoteWheel';

export function formatDetectionReason(reason: DetectionReason): string {
  switch (reason) {
    case 'beam_crossed':
      return 'TIA ĐÈN PIN CHẠM ĐÈN BẢO VỆ!';
    case 'flashlight_hit':
      return 'BẠN ĐÃ SOI ĐÈN VÀO BẢO VỆ!';
    case 'harvest_noise':
      return 'BẢO VỆ NGHE THẤY TIẾNG HÁI!';
    case 'dog_bush_alert':
      return 'CHÓ ĐÁNH HƠI THẤY BẠN TRONG BỤI CÂY!';
    case 'dog_alert':
      return 'CHÓ BẢO VỆ ĐÁNH HƠI THẤY BẠN!';
    case 'seen':
      return 'BỊ SOI THẤY!';
    default:
      return 'BỊ PHÁT HIỆN!';
  }
}

export interface HUDCallbacks {
  onToggleMute?: () => boolean;
  onOpenShop?: () => void;
  onStartGame?: () => void;
  onEquipWeapon?: (weapon: 'knife' | 'stick') => void;
  onTriggerAttack?: () => void;
  onGuardReload?: () => void;
  onSwitchRole?: () => void;
  onShareRoom?: () => void;
  onUpgradeGuest?: () => void;
  onToggleTouchControls?: () => boolean;
  onUseGadget?: (gadget: TacticalGadgetKey) => void;
  onSendEmote?: (emoteId: EmotePresetId) => void;
  onEmoteWheelOpenChange?: (isOpen: boolean) => void;
  onClaimGoldenDurian?: () => void;
  onOpenLeaderboard?: () => void;
  onOpenPauseMenu?: () => void;
}

export interface PhaseBHudContext {
  matchState?: MatchStateSnapshot | null;
  mapEvent?: MapEventState | null;
  gadgetCooldowns?: Record<TacticalGadgetKey, number>;
  nearGoldenDurian?: boolean;
  whistleMarks?: TacticalWorldSnapshot['whistleMarks'];
  smokes?: TacticalWorldSnapshot['smokes'];
  traps?: TacticalWorldSnapshot['traps'];
  hasLineOfSight?: (x1: number, z1: number, x2: number, z2: number) => boolean;
}

interface MinimapSpottedEntry {
  id: string;
  kind: 'thief' | 'guard' | 'wolf';
  x: number;
  z: number;
  yaw: number;
  lastSeenAt: number;
  isLive: boolean;
  isStunned?: boolean;
  isChasing?: boolean;
  isOwnDog?: boolean;
  isHarvestingNoise?: boolean;
}

export class HUD {
  private readonly root: HTMLElement;
  private readonly callbacks: HUDCallbacks;

  private readonly startOverlayEl: HTMLElement;
  private readonly gameplayLayerEl: HTMLElement;
  private readonly pauseMenuBtnEl: HTMLButtonElement;
  private readonly damageFlashEl: HTMLElement;
  private readonly bushVignetteEl: HTMLElement;
  private readonly bushBannerEl: HTMLElement;
  private readonly stunVignetteEl: HTMLElement;
  private readonly stunBannerEl: HTMLElement;
  private readonly stunTextEl: HTMLElement;
  private readonly zoneDotEl: HTMLElement;
  private readonly zoneNameEl: HTMLElement;
  private readonly zoneSubEl: HTMLElement;
  private readonly safePillEl: HTMLElement;
  private readonly onlineBadgeEl: HTMLElement;
  private readonly roomBarEl: HTMLElement;
  private readonly roomCodeBadgeEl: HTMLElement;
  private readonly shareRoomBtnEl: HTMLButtonElement;
  private readonly upgradeGuestBtnEl: HTMLButtonElement;
  private readonly touchToggleBtnEl: HTMLButtonElement;

  private readonly moneyTextEl: HTMLElement;
  private readonly bagHeaderLabelEl: HTMLElement;
  private readonly backpackCountEl: HTMLElement;
  private readonly backpackBarEl: HTMLElement;
  private readonly thiefInvSectionEl: HTMLElement;
  private readonly guardGearSectionEl: HTMLElement;
  private readonly guardFlashStatEl: HTMLElement;
  private readonly guardDogStatEl: HTMLElement;
  private readonly guardGunStatEl: HTMLElement;
  private readonly invCornEl: HTMLElement;
  private readonly invCaneEl: HTMLElement;
  private readonly invDurianEl: HTMLElement;
  private readonly toolKnifeBadgeEl: HTMLElement;
  private readonly toolStickBadgeEl: HTMLElement;

  private readonly dangerBannerEl: HTMLElement;
  private readonly dangerTextEl: HTMLElement;
  private readonly matchTimerEl: HTMLElement;
  private readonly rosterGuardTextEl: HTMLElement;
  private readonly rosterThiefTextEl: HTMLElement;
  private readonly bloodMoonVignetteEl: HTMLElement;
  private readonly eventBannerEl: HTMLElement;
  private readonly eventArrowEl: HTMLElement;
  private readonly eventTextEl: HTMLElement;
  private readonly rootBannerEl: HTMLElement;
  private readonly rootTextEl: HTMLElement;
  private readonly goldenClaimBoxEl: HTMLElement;
  private readonly goldenClaimBtnEl: HTMLButtonElement;
  private readonly gadgetBarEl: HTMLElement;
  private readonly emoteWheel: EmoteWheel;
  private readonly emoteToggleBtnEl: HTMLButtonElement;
  private readonly leaderboardBtnEl: HTMLButtonElement;
  private readonly barkBadgeEl: HTMLElement;
  private readonly barkReasonTextEl: HTMLElement;
  private readonly shopBlockedBannerEl: HTMLElement;
  private readonly shopBlockedTextEl: HTMLElement;

  private readonly guardSensorEl: HTMLElement;
  private readonly guardSensorArrowEl: HTMLElement;
  private readonly guardSensorLabelEl: HTMLElement;
  private readonly guardSensorDistEl: HTMLElement;

  private readonly safeCompassEl: HTMLElement;
  private readonly safeArrowEl: HTMLElement;
  private readonly safeDistEl: HTMLElement;
  private readonly safeCompassLabelEl: HTMLElement;

  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly minimapShopLegendEl: HTMLElement;
  private staticMinimapCanvas: HTMLCanvasElement | null = null;
  private readonly minimapMemory = new Map<string, MinimapSpottedEntry>();
  private readonly muteBtnEl: HTMLButtonElement;
  private readonly switchRoleBtnEl: HTMLButtonElement;
  private readonly flashlightBadgeEl: HTMLElement;

  private readonly statFpsEl: HTMLElement;
  private readonly statCallsEl: HTMLElement;
  private readonly statGuardsEl: HTMLElement;
  private readonly statPosEl: HTMLElement;

  private readonly harvestBoxEl: HTMLElement;
  private readonly harvestTitleEl: HTMLElement;
  private readonly harvestSubEl: HTMLElement;
  private readonly harvestBarWrapEl: HTMLElement;
  private readonly harvestBarEl: HTMLElement;

  private readonly shopPromptEl: HTMLElement;
  private readonly shopPromptTitleEl: HTMLElement;
  private readonly shopPromptSubEl: HTMLElement;
  private readonly shopOpenBtnEl: HTMLButtonElement;

  private readonly weaponBarEl: HTMLElement;
  private readonly slotKnifeBtnEl: HTMLButtonElement;
  private readonly slotStickBtnEl: HTMLButtonElement;
  private readonly attackBtnEl: HTMLButtonElement;
  private readonly guardShootBtnEl: HTMLButtonElement;
  private readonly guardShootLabelEl: HTMLElement;
  private readonly guardAmmoPillEl: HTMLElement;
  private readonly guardAmmoTextEl: HTMLElement;
  private readonly guardReloadBtnEl: HTMLButtonElement;
  private readonly guardShopBtnEl: HTMLButtonElement;
  private readonly reloadBoxEl: HTMLElement;
  private readonly reloadTextEl: HTMLElement;
  private readonly reloadBarEl: HTMLElement;

  private readonly hpBarEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly staminaBarEl: HTMLElement;
  private readonly staminaTextEl: HTMLElement;
  private readonly sprintBadgeEl: HTMLElement;
  private readonly exhaustedBadgeEl: HTMLElement;

  private readonly crosshairEl: HTMLElement;
  private readonly crosshairDotEl: HTMLElement;
  private readonly fpsCrosshairEl: HTMLElement;
  private readonly fpsTickTopEl: HTMLElement;
  private readonly fpsTickBottomEl: HTMLElement;
  private readonly fpsTickLeftEl: HTMLElement;
  private readonly fpsTickRightEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly hitmarkerLabelEl: HTMLElement;
  private readonly controlsBarEl: HTMLElement;
  private readonly toastStackEl: HTMLElement;
  private readonly deathBannerEl: HTMLElement;
  private readonly deathDetailEl: HTMLElement;

  private sessionMode: 'offline' | 'online' = 'offline';
  private guardProfile: GuardProfile | null = null;

  private lastZoneId = '';
  private lastPointerLocked: boolean | null = null;
  private damageFlashTimer = 0;
  private deathBannerTimer = 0;
  private barkFlashTimer = 0;
  private shopBlockedTimer = 0;
  private crosshairKick = 0;
  private hitmarkerTimer = 0;
  private hitmarkerIsHeadshot = false;
  private guardAdsActive = false;

  // Minimap coordinate mapping dynamically synced to 4x4 wilderness (-78..78m)
  private readonly mapSize = 176;
  private worldMinX = -78;
  private worldMaxX = 78;
  private worldMinZ = -78;
  private worldMaxZ = 78;

  constructor(root: HTMLElement, callbacks: HUDCallbacks = {}, initialMuted = false) {
    this.root = root;
    this.callbacks = callbacks;
    this.root.innerHTML = this.buildTemplate();

    this.startOverlayEl = document.getElementById('start-screen-overlay')!;
    this.gameplayLayerEl = document.getElementById('hud-gameplay-layer')!;
    this.pauseMenuBtnEl = document.getElementById('hud-pause-menu-btn') as HTMLButtonElement;
    this.pauseMenuBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenPauseMenu?.();
    });
    const startBtn = document.getElementById('btn-start-game') as HTMLButtonElement;
    startBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideStartScreen();
      this.callbacks.onStartGame?.();
    });

    this.damageFlashEl = document.getElementById('hud-damage-flash')!;
    this.bushVignetteEl = document.getElementById('hud-bush-vignette')!;
    this.bushBannerEl = document.getElementById('hud-bush-banner')!;
    this.stunVignetteEl = document.getElementById('hud-stun-vignette')!;
    this.stunBannerEl = document.getElementById('hud-stun-banner')!;
    this.stunTextEl = document.getElementById('hud-stun-text')!;
    this.zoneDotEl = document.getElementById('hud-zone-dot')!;
    this.zoneNameEl = document.getElementById('hud-zone-name')!;
    this.zoneSubEl = document.getElementById('hud-zone-sub')!;
    this.safePillEl = document.getElementById('hud-safe-pill')!;
    this.onlineBadgeEl = document.getElementById('hud-online-badge')!;
    this.roomBarEl = document.getElementById('hud-room-bar')!;
    this.roomCodeBadgeEl = document.getElementById('hud-room-code-badge')!;
    this.shareRoomBtnEl = document.getElementById('hud-share-room-btn') as HTMLButtonElement;
    this.upgradeGuestBtnEl = document.getElementById('hud-upgrade-guest-btn') as HTMLButtonElement;
    this.touchToggleBtnEl = document.getElementById('hud-touch-toggle-btn') as HTMLButtonElement;

    this.shareRoomBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onShareRoom?.();
    });
    this.upgradeGuestBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onUpgradeGuest?.();
    });
    this.touchToggleBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.callbacks.onToggleTouchControls) {
        const active = this.callbacks.onToggleTouchControls();
        this.setTouchToggleVisual(active);
      }
    });

    this.moneyTextEl = document.getElementById('hud-money')!;
    this.bagHeaderLabelEl = document.getElementById('hud-bag-header-label')!;
    this.backpackCountEl = document.getElementById('hud-backpack-count')!;
    this.backpackBarEl = document.getElementById('hud-backpack-bar')!;
    this.thiefInvSectionEl = document.getElementById('hud-thief-inv-section')!;
    this.guardGearSectionEl = document.getElementById('hud-guard-gear-section')!;
    this.guardFlashStatEl = document.getElementById('hud-guard-flash-stat')!;
    this.guardDogStatEl = document.getElementById('hud-guard-dog-stat')!;
    this.guardGunStatEl = document.getElementById('hud-guard-gun-stat')!;
    this.invCornEl = document.getElementById('hud-inv-corn')!;
    this.invCaneEl = document.getElementById('hud-inv-cane')!;
    this.invDurianEl = document.getElementById('hud-inv-durian')!;
    this.toolKnifeBadgeEl = document.getElementById('hud-tool-knife')!;
    this.toolStickBadgeEl = document.getElementById('hud-tool-stick')!;

    this.dangerBannerEl = document.getElementById('hud-danger-banner')!;
    this.dangerTextEl = document.getElementById('hud-danger-text')!;
    this.matchTimerEl = document.getElementById('hud-match-timer')!;
    this.rosterGuardTextEl = document.getElementById('hud-roster-guard')!;
    this.rosterThiefTextEl = document.getElementById('hud-roster-thief')!;
    this.bloodMoonVignetteEl = document.getElementById('hud-bloodmoon-vignette')!;
    this.eventBannerEl = document.getElementById('hud-event-banner')!;
    this.eventArrowEl = document.getElementById('hud-event-arrow')!;
    this.eventTextEl = document.getElementById('hud-event-text')!;
    this.rootBannerEl = document.getElementById('hud-root-banner')!;
    this.rootTextEl = document.getElementById('hud-root-text')!;
    this.goldenClaimBoxEl = document.getElementById('hud-golden-claim-box')!;
    this.goldenClaimBtnEl = document.getElementById('hud-golden-claim-btn') as HTMLButtonElement;
    this.gadgetBarEl = document.getElementById('hud-gadget-bar')!;
    this.emoteToggleBtnEl = document.getElementById('hud-emote-toggle-btn') as HTMLButtonElement;
    this.leaderboardBtnEl = document.getElementById('hud-leaderboard-btn') as HTMLButtonElement;
    this.barkBadgeEl = document.getElementById('hud-bark-badge')!;

    this.emoteWheel = new EmoteWheel(this.root, {
      onSelectEmote: (emoteId) => {
        this.callbacks.onSendEmote?.(emoteId);
      },
      onOpenChange: (isOpen) => {
        this.callbacks.onEmoteWheelOpenChange?.(isOpen);
      },
    });

    this.goldenClaimBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onClaimGoldenDurian?.();
    });
    this.leaderboardBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenLeaderboard?.();
    });
    this.emoteToggleBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleEmoteMenu();
    });
    this.gadgetBarEl.querySelectorAll<HTMLButtonElement>('[data-gadget]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = btn.dataset.gadget as TacticalGadgetKey;
        if (key) this.callbacks.onUseGadget?.(key);
      });
    });
    this.barkReasonTextEl = document.getElementById('hud-bark-reason-text')!;
    this.shopBlockedBannerEl = document.getElementById('hud-shop-blocked-banner')!;
    this.shopBlockedTextEl = document.getElementById('hud-shop-blocked-text')!;

    this.guardSensorEl = document.getElementById('hud-guard-sensor')!;
    this.guardSensorArrowEl = document.getElementById('hud-guard-sensor-arrow')!;
    this.guardSensorLabelEl = document.getElementById('hud-guard-sensor-label')!;
    this.guardSensorDistEl = document.getElementById('hud-guard-sensor-dist')!;

    this.safeCompassEl = document.getElementById('hud-safe-compass')!;
    this.safeArrowEl = document.getElementById('hud-safe-arrow')!;
    this.safeDistEl = document.getElementById('hud-safe-dist')!;
    this.safeCompassLabelEl = document.getElementById('hud-safe-compass-label')!;

    this.minimapCanvas = document.getElementById('hud-minimap-canvas') as HTMLCanvasElement;
    this.minimapShopLegendEl = document.getElementById('hud-minimap-shop-legend')!;
    // Render 2D minimap at native 1x resolution (4x fewer canvas pixels per redraw)
    this.minimapCanvas.width = this.mapSize;
    this.minimapCanvas.height = this.mapSize;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    this.muteBtnEl = document.getElementById('hud-mute-btn') as HTMLButtonElement;
    this.switchRoleBtnEl = document.getElementById('hud-switch-role-btn') as HTMLButtonElement;
    this.flashlightBadgeEl = document.getElementById('hud-flashlight-badge')!;
    this.setMutedVisual(initialMuted);
    this.muteBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.callbacks.onToggleMute) {
        const nowMuted = this.callbacks.onToggleMute();
        this.setMutedVisual(nowMuted);
      }
    });
    this.switchRoleBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onSwitchRole?.();
    });

    this.statFpsEl = document.getElementById('hud-stat-fps')!;
    this.statCallsEl = document.getElementById('hud-stat-calls')!;
    this.statGuardsEl = document.getElementById('hud-stat-guards')!;
    this.statPosEl = document.getElementById('hud-stat-pos')!;

    this.harvestBoxEl = document.getElementById('hud-harvest-box')!;
    this.harvestTitleEl = document.getElementById('hud-harvest-title')!;
    this.harvestSubEl = document.getElementById('hud-harvest-sub')!;
    this.harvestBarWrapEl = document.getElementById('hud-harvest-bar-wrap')!;
    this.harvestBarEl = document.getElementById('hud-harvest-bar')!;

    this.shopPromptEl = document.getElementById('hud-shop-prompt')!;
    this.shopPromptTitleEl = document.getElementById('hud-shop-prompt-title')!;
    this.shopPromptSubEl = document.getElementById('hud-shop-prompt-sub')!;
    this.shopOpenBtnEl = document.getElementById('hud-open-shop-btn') as HTMLButtonElement;
    this.shopOpenBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenShop?.();
    });

    this.weaponBarEl = document.getElementById('hud-weapon-bar')!;
    this.slotKnifeBtnEl = document.getElementById('hud-slot-knife') as HTMLButtonElement;
    this.slotStickBtnEl = document.getElementById('hud-slot-stick') as HTMLButtonElement;
    this.attackBtnEl = document.getElementById('hud-attack-btn') as HTMLButtonElement;
    this.guardShootBtnEl = document.getElementById('hud-guard-shoot-btn') as HTMLButtonElement;
    this.guardShootLabelEl = document.getElementById('hud-guard-shoot-label')!;
    this.guardAmmoPillEl = document.getElementById('hud-guard-ammo-pill')!;
    this.guardAmmoTextEl = document.getElementById('hud-guard-ammo-text')!;
    this.guardReloadBtnEl = document.getElementById('hud-guard-reload-btn') as HTMLButtonElement;
    this.guardShopBtnEl = document.getElementById('hud-guard-shop-btn') as HTMLButtonElement;
    this.reloadBoxEl = document.getElementById('hud-reload-box')!;
    this.reloadTextEl = document.getElementById('hud-reload-text')!;
    this.reloadBarEl = document.getElementById('hud-reload-bar')!;

    this.slotKnifeBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onEquipWeapon?.('knife');
    });
    this.slotStickBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onEquipWeapon?.('stick');
    });
    this.attackBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTriggerAttack?.();
    });
    this.guardShootBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTriggerAttack?.();
    });
    this.guardReloadBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onGuardReload?.();
    });
    this.guardShopBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenShop?.();
    });

    this.hpBarEl = document.getElementById('hud-hp-bar')!;
    this.hpTextEl = document.getElementById('hud-hp-text')!;
    this.staminaBarEl = document.getElementById('hud-stamina-bar')!;
    this.staminaTextEl = document.getElementById('hud-stamina-text')!;
    this.sprintBadgeEl = document.getElementById('hud-sprint-badge')!;
    this.exhaustedBadgeEl = document.getElementById('hud-exhausted-badge')!;

    this.crosshairEl = document.getElementById('hud-crosshair')!;
    this.crosshairDotEl = document.getElementById('hud-crosshair-dot')!;
    this.fpsCrosshairEl = document.getElementById('hud-fps-crosshair')!;
    this.fpsTickTopEl = document.getElementById('hud-fps-top')!;
    this.fpsTickBottomEl = document.getElementById('hud-fps-bottom')!;
    this.fpsTickLeftEl = document.getElementById('hud-fps-left')!;
    this.fpsTickRightEl = document.getElementById('hud-fps-right')!;
    this.hitmarkerEl = document.getElementById('hud-hitmarker')!;
    this.hitmarkerLabelEl = document.getElementById('hud-hitmarker-label')!;
    this.controlsBarEl = document.getElementById('hud-controls-bar')!;
    this.toastStackEl = document.getElementById('hud-toast-stack')!;
    this.deathBannerEl = document.getElementById('hud-death-banner')!;
    this.deathDetailEl = document.getElementById('hud-death-detail')!;
  }

  public hideStartScreen(): void {
    this.startOverlayEl.classList.add('hidden');
  }

  public setGameplayVisible(visible: boolean): void {
    this.gameplayLayerEl.classList.toggle('hidden', !visible);
    if (!visible) {
      this.emoteWheel.close();
    }
  }

  public resetMinimapCache(): void {
    this.staticMinimapCanvas = null;
    this.minimapMemory.clear();
  }

  public setEmoteMenuOpen(open: boolean): void {
    if (open) {
      this.emoteWheel.open(false);
    } else {
      this.emoteWheel.close();
    }
  }

  public isEmoteMenuOpen(): boolean {
    return this.emoteWheel.isOpen();
  }

  public handleKeyTDown(): void {
    this.emoteWheel.handleKeyTDown();
  }

  public toggleEmoteMenu(): boolean {
    return this.emoteWheel.toggle();
  }

  public setTouchToggleVisual(active: boolean): void {
    this.touchToggleBtnEl.textContent = active ? '📱 Cảm ứng: BẬT' : '📱 Cảm ứng: TẮT';
    this.touchToggleBtnEl.className = active
      ? 'pointer-events-auto w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-emerald-500/22 hover:bg-emerald-500/35 border border-emerald-400/45 text-[10px] sm:text-[11px] font-sans font-bold text-emerald-200 cursor-pointer transition'
      : 'pointer-events-auto w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-white/8 hover:bg-white/18 border border-white/15 text-[10px] sm:text-[11px] font-sans font-semibold text-white/75 cursor-pointer transition';
  }

  public setSessionMode(
    mode: 'offline' | 'online',
    role: PlayerRole,
    username?: string,
    guardProfile?: GuardProfile,
    sessionMeta?: {
      roomCode?: string;
      isPrivate?: boolean;
      isGuest?: boolean;
    }
  ): void {
    this.sessionMode = mode;
    if (guardProfile) {
      this.guardProfile = guardProfile;
    }

    const isGuard = role === 'guard';
    const isGuest = Boolean(sessionMeta?.isGuest);
    if (mode === 'online' && username) {
      this.onlineBadgeEl.classList.remove('hidden');
      const guestTag = isGuest ? ' (Khách)' : '';
      this.onlineBadgeEl.textContent = isGuard
        ? `🌐 ${username}${guestTag} • 🔦 Bảo Vệ`
        : `🌐 ${username}${guestTag} • 🌽 Ăn Trộm`;
      this.onlineBadgeEl.className = isGuard
        ? 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/45 text-[10px] font-extrabold text-sky-200 w-fit'
        : 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/45 text-[10px] font-extrabold text-amber-200 w-fit';
      this.switchRoleBtnEl.classList.remove('hidden');

      if (sessionMeta?.roomCode) {
        this.roomBarEl.classList.remove('hidden');
        this.roomCodeBadgeEl.textContent = sessionMeta.isPrivate
          ? `🔒 Phòng: ${sessionMeta.roomCode}`
          : `🏠 Phòng: ${sessionMeta.roomCode}`;
      } else {
        this.roomBarEl.classList.add('hidden');
      }
      this.upgradeGuestBtnEl.classList.toggle('hidden', !isGuest);
    } else {
      this.onlineBadgeEl.classList.add('hidden');
      this.roomBarEl.classList.add('hidden');
      this.upgradeGuestBtnEl.classList.add('hidden');
      this.switchRoleBtnEl.classList.add('hidden');
    }

    this.thiefInvSectionEl.classList.toggle('hidden', isGuard);
    this.guardGearSectionEl.classList.toggle('hidden', !isGuard);
    this.bagHeaderLabelEl.textContent = isGuard ? 'Lương Tuần Tra' : 'Balo';

    this.controlsBarEl.innerHTML = isGuard
      ? `
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-200 font-semibold">WASD</kbd> Tuần tra</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-200 font-semibold">Shift</kbd> Chạy</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-300 font-semibold">Space</kbd> Nhảy</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-cyan-200 font-semibold">F</kbd> Đèn 76m</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-300 font-semibold">Giữ Click/Q</kbd> Sấy FPS</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">R</kbd> Nạp đạn (3s)</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-cyan-300 font-semibold">Chuột phải</kbd> Ngắm</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-200 font-semibold">Cuộn</kbd> Góc nhìn 1/3</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">B</kbd> Shop</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">T</kbd> Emoji</span>
          <span id="hud-mouse-hint"><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Ctrl</kbd> Ghim chuột</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-200 font-semibold">ESC</kbd> Menu</span>
        `
      : `
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">WASD</kbd> Đi</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Shift</kbd> Chạy</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-300 font-semibold">Space</kbd> Nhảy</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-yellow-200 font-semibold">F</kbd> Đèn</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-emerald-300 font-semibold">E</kbd> Hái/Shop</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">1/2</kbd> Vũ khí</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-300 font-semibold">Q</kbd> Đánh</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-purple-200 font-semibold">B</kbd> Shop</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">T</kbd> Emoji</span>
          <span id="hud-mouse-hint"><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Ctrl</kbd> Ghim chuột</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-200 font-semibold">ESC</kbd> Menu</span>
        `;
    this.lastPointerLocked = null;

    if (guardProfile) {
      this.updateGuardProfile(guardProfile);
    }
  }

  public updateGuardProfile(profile: GuardProfile): void {
    this.guardProfile = profile;
    const gunLvl = profile.upgrades.gunLevel;
    const rps = (1000 / (155 - Math.max(0, Math.min(5, gunLvl)) * 11)).toFixed(1);
    this.guardFlashStatEl.textContent = 'MAX (76m · 32°)';
    this.guardDogStatEl.textContent = profile.upgrades.hasDog
      ? `✓ Lv.${profile.upgrades.dogLevel}`
      : 'Chưa có';
    this.guardGunStatEl.textContent = `Lv.${gunLvl} (${rps}/s)`;
  }

  public setGuardAdsState(isAds: boolean): void {
    this.guardAdsActive = isAds;
  }

  public triggerFpsCrosshairKick(): void {
    this.crosshairKick = Math.min(1, this.crosshairKick + 0.55);
  }

  public triggerHitmarker(isHeadshot: boolean, damage: number): void {
    this.hitmarkerIsHeadshot = isHeadshot;
    this.hitmarkerTimer = isHeadshot ? 0.42 : 0.24;
    this.hitmarkerEl.style.opacity = '1';
    this.hitmarkerEl.style.color = isHeadshot ? '#facc15' : '#ffffff';
    this.hitmarkerEl.style.filter = isHeadshot
      ? 'drop-shadow(0 0 8px rgba(239,68,68,0.95))'
      : 'drop-shadow(0 0 4px rgba(0,0,0,0.95))';
    this.hitmarkerEl.style.transform = isHeadshot
      ? 'translate(-50%, -50%) scale(1.28)'
      : 'translate(-50%, -50%) scale(1.0)';
    this.hitmarkerLabelEl.textContent = isHeadshot
      ? `💀 HEADSHOT -${damage}`
      : `-${damage} HP`;
    this.hitmarkerLabelEl.className = isHeadshot
      ? 'fixed top-[calc(50%+24px)] left-1/2 -translate-x-1/2 text-xs font-black tracking-wider text-amber-300 drop-shadow-[0_2px_6px_rgba(220,38,38,0.95)] whitespace-nowrap pointer-events-none'
      : 'fixed top-[calc(50%+22px)] left-1/2 -translate-x-1/2 text-[11px] font-extrabold font-mono text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap pointer-events-none';
    this.hitmarkerLabelEl.style.opacity = '1';
  }

  private buildTemplate(): string {
    return `
      <!-- Atmospheric Night Start Screen Overlay -->
      <div
        id="start-screen-overlay"
        class="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#020408]/92 p-4"
      >
        <div class="w-full max-w-lg rounded-3xl bg-[#111524]/95 border border-amber-400/25 shadow-[0_25px_90px_rgba(0,0,0,0.85)] p-7 text-center">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/35 text-amber-200 text-xs font-bold tracking-wider uppercase mb-3">
            🌙 Chế độ Trộm Đêm 3D
          </div>
          <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
            ĐẠO CHÍCH NÔNG SẢN
          </h1>
          <p class="text-xs sm:text-sm text-white/70 mt-2 leading-relaxed">
            Bản đồ <strong class="text-amber-200">4×4 (16 ruộng đan xen)</strong> rộng lớn giữa đêm tối. Bạn xuất hiện ngẫu nhiên trong rừng Ngô cùng <strong class="text-emerald-300">Người Thu Mua (Khu An Toàn)</strong>.
          </p>

          <div class="mt-4 text-left space-y-2 rounded-2xl bg-black/35 border border-white/10 p-4 text-xs text-white/80">
            <div class="flex items-start gap-2">
              <span>🌽</span>
              <span><strong>Lộ trình:</strong> Trộm <strong>Ngô</strong> → bán cho <strong class="text-emerald-300">Người Thu Mua</strong> → mua <strong class="text-amber-300">Dao ($60)</strong> trộm Mía → mua <strong class="text-amber-300">Gậy ($180)</strong> trộm Sầu Riêng.</span>
            </div>
            <div class="flex items-start gap-2">
              <span>🌿</span>
              <span><strong>10 Bảo vệ & 5 Trộm (tự động bù Bot):</strong> <strong class="text-yellow-300">6 Chủ ruộng (Áo Vàng)</strong> + <strong class="text-sky-300">4 Tuần tra (Áo Xanh)</strong> kèm <strong class="text-orange-300">4 Sói Bảo Vệ (Wolf.gltf)</strong>. Chui vào bụi to rìa ruộng để né người (nhưng <strong class="text-rose-300">không né được Sói</strong>)!</span>
            </div>
            <div class="flex items-start gap-2">
              <span>🐺</span>
              <span><strong>Sói tốc độ gấp 2× & Vũ khí [1/2]:</strong> Sói bảo vệ chạy rất nhanh! Dùng <kbd class="px-1 rounded bg-white/15 text-amber-200">1</kbd>/<kbd class="px-1 rounded bg-white/15 text-emerald-200">2</kbd> đổi Dao/Gậy và <kbd class="px-1 rounded bg-white/15 text-rose-200">Q</kbd> / Click để <strong>đánh choáng Sói (3.5–4.5s) hoặc Bảo vệ (5s)</strong>!</span>
            </div>
            <div class="flex items-start gap-2">
              <span>🦘</span>
              <span><strong>Điều khiển:</strong> <kbd class="px-1 rounded bg-white/15 text-amber-200">WASD</kbd> đi · <kbd class="px-1 rounded bg-white/15 text-amber-200">Shift</kbd> chạy · <kbd class="px-1 rounded bg-white/15 text-sky-300">Space</kbd> nhảy rào · <kbd class="px-1 rounded bg-white/15 text-yellow-200">F</kbd> đèn pin · <kbd class="px-1 rounded bg-white/15 text-emerald-300">E</kbd> hái/shop · <kbd class="px-1 rounded bg-white/15 text-amber-300">T</kbd> vòng Emoji · <kbd class="px-1 rounded bg-white/15 text-sky-200">Ctrl</kbd> ghim/thoát chuột.</span>
            </div>
          </div>

          <button
            type="button"
            id="btn-start-game"
            class="mt-6 w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 hover:brightness-110 text-[#0c0e18] font-black text-base tracking-wider uppercase shadow-[0_0_30px_rgba(251,191,36,0.35)] cursor-pointer transition"
          >
            BẮT ĐẦU CHƠI
          </button>
        </div>
      </div>

      <!-- In-Game Gameplay HUD Layer (hidden while in Lobby / Matchmaking Queue!) -->
      <div id="hud-gameplay-layer" class="hidden">

      <!-- Full-screen Red Damage Flash Overlay -->
      <div
        id="hud-damage-flash"
        class="pointer-events-none fixed inset-0 opacity-0 transition-opacity duration-200"
        style="background: radial-gradient(circle at center, rgba(220,38,38,0.06) 30%, rgba(220,38,38,0.68) 100%);"
      ></div>

      <!-- Subtle Emerald Leafy Vignette when concealed inside a Large Hiding Bush -->
      <div
        id="hud-bush-vignette"
        class="pointer-events-none fixed inset-0 opacity-0 transition-opacity duration-200"
        style="background: radial-gradient(circle at center, rgba(16,185,129,0.0) 52%, rgba(6,78,59,0.52) 100%);"
      ></div>

      <!-- Golden Dizzy Vignette when Guard Player is Stunned (3.5s) -->
      <div
        id="hud-stun-vignette"
        class="pointer-events-none fixed inset-0 opacity-0 transition-opacity duration-150"
        style="background: radial-gradient(circle at center, rgba(251,191,36,0.04) 40%, rgba(217,119,6,0.58) 100%);"
      ></div>

      <!-- Blood Moon Crimson Edge Vignette -->
      <div
        id="hud-bloodmoon-vignette"
        class="pointer-events-none fixed inset-0 opacity-0 transition-opacity duration-500"
        style="background: radial-gradient(circle at center, rgba(190,18,60,0.0) 56%, rgba(159,18,57,0.52) 100%);"
      ></div>

      <!-- Top-Left: Online Pill + Room Invite + Zone + Money, Backpack/Guard Gear -->
      <div class="fixed top-2.5 left-2.5 sm:top-4 sm:left-4 flex flex-col gap-1.5 sm:gap-2.5 max-w-[185px] sm:max-w-[295px]">
        <div class="flex flex-wrap items-center gap-1.5">
          <div id="hud-online-badge" class="hidden"></div>
          <button
            type="button"
            id="hud-upgrade-guest-btn"
            class="hidden pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/60 text-[10px] font-extrabold text-emerald-200 cursor-pointer transition"
            title="Lưu tiền & nâng cấp của bạn thành tài khoản chính thức"
          >
            💾 Lưu TK
          </button>
        </div>

        <!-- Room Code + 1-Click Share Invite Link Pill -->
        <div
          id="hud-room-bar"
          class="hidden flex items-center gap-1.5 w-fit bg-[#161224]/88 border border-sky-400/35 rounded-full px-2.5 py-0.5 shadow-lg"
        >
          <span id="hud-room-code-badge" class="font-mono text-[10px] font-extrabold text-sky-200">🏠 Phòng: PUB-1</span>
          <button
            type="button"
            id="hud-share-room-btn"
            class="pointer-events-auto px-2 py-0.5 rounded-full bg-amber-400/25 hover:bg-amber-400/40 border border-amber-300/50 text-[10px] font-extrabold text-amber-100 cursor-pointer transition whitespace-nowrap"
            title="Copy link mời bạn bè vào đúng phòng này"
          >
            📋 Mời bạn
          </button>
        </div>

        <!-- Zone Card -->
        <div class="bg-[#161224]/82 border border-white/15 rounded-2xl px-3 py-1.5 sm:px-4 sm:py-2.5 shadow-xl">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span id="hud-zone-dot" class="w-2.5 h-2.5 rounded-full bg-yellow-400 shrink-0 shadow-[0_0_10px_#f7c934]"></span>
              <span id="hud-zone-name" class="font-bold text-xs sm:text-sm tracking-wide text-amber-100 truncate">Rừng Ngô</span>
            </div>
            <span id="hud-safe-pill" class="hidden px-2 py-0.5 text-[10px] font-bold uppercase rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 shrink-0">Safe</span>
          </div>
          <p id="hud-zone-sub" class="hidden sm:block text-[11px] text-white/65 mt-0.5 pl-4 truncate">Hái tay trực tiếp • Bắp ngô vàng ($15)</p>
        </div>

        <!-- Money, Backpack & Tools / Guard Patrol Gear Card -->
        <div class="bg-[#161224]/82 border border-white/15 rounded-2xl px-3 py-2 sm:px-4 sm:py-3 shadow-xl">
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-1.5">
              <span class="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-amber-400/20 text-amber-300 font-bold text-xs border border-amber-300/30">$</span>
              <div>
                <div class="text-[10px] uppercase tracking-wider text-white/55 leading-none">Tiền</div>
                <div id="hud-money" class="font-mono font-bold text-base text-amber-300 leading-tight">$0</div>
              </div>
            </div>

            <div class="text-right">
              <div id="hud-bag-header-label" class="text-[10px] uppercase tracking-wider text-white/55 leading-none">Balo</div>
              <div id="hud-backpack-count" class="font-mono font-bold text-sm text-white leading-tight">0 / 12</div>
            </div>
          </div>

          <div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden mt-2">
            <div id="hud-backpack-bar" class="h-full rounded-full bg-gradient-to-r from-amber-400 to-lime-400 transition-[width] duration-150" style="width: 0%"></div>
          </div>

          <!-- Thief Inventory + Unlocked Tools -->
          <div id="hud-thief-inv-section">
            <div class="mt-2 pt-2 border-t border-white/10 flex items-center justify-between text-[11px] text-white/80">
              <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-yellow-400"></span>Ngô: <strong id="hud-inv-corn" class="font-mono text-white">0</strong></span>
              <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-lime-400"></span>Mía: <strong id="hud-inv-cane" class="font-mono text-white">0</strong></span>
              <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-emerald-400"></span>Sầu: <strong id="hud-inv-durian" class="font-mono text-white">0</strong></span>
            </div>

            <!-- Tool Unlock Status Row -->
            <div class="mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-[10px]">
              <span id="hud-tool-knife" class="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white/50 font-semibold">🔪 Dao (Mía): 🔒</span>
              <span id="hud-tool-stick" class="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white/50 font-semibold">🪵 Gậy (Sầu): 🔒</span>
            </div>
          </div>

          <!-- Guard Patrol Equipment Summary -->
          <div id="hud-guard-gear-section" class="hidden mt-2 pt-2 border-t border-white/10 space-y-1 text-[11px] text-sky-100/85">
            <div class="flex items-center justify-between">
              <span class="text-white/60">🔦 Đèn pin xanh</span>
              <strong id="hud-guard-flash-stat" class="font-mono text-emerald-300">MAX (76m · 32°)</strong>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-white/60">🐕 Chó tuần tra</span>
              <strong id="hud-guard-dog-stat" class="font-mono text-white/65">Chưa có</strong>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-white/60">🔫 Súng FPS</span>
              <strong id="hud-guard-gun-stat" class="font-mono text-cyan-200">Lv.0 (6.5/s)</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- Top-Center Stack: Match Clock + Roster + Map Event + Alerts + Compass -->
      <div class="fixed top-2.5 sm:top-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 sm:gap-2 pointer-events-none">
        <div
          id="hud-roster-pill"
          class="bg-[#12101f]/88 border border-white/15 rounded-full px-3 py-1 shadow-xl flex items-center gap-2 text-[10px] sm:text-[11px] font-bold tracking-wide whitespace-nowrap"
        >
          <span id="hud-match-timer" class="font-mono text-emerald-300 font-black">⏱️ 07:00</span>
          <span class="text-white/25">|</span>
          <span id="hud-roster-guard" class="text-sky-300">👮 Bảo vệ: 10 (0 Người / 10 Bot)</span>
          <span class="text-white/25 hidden sm:inline">|</span>
          <span id="hud-roster-thief" class="text-amber-300 hidden sm:inline">🥷 Trộm: 5 (1 Người / 4 Bot)</span>
        </div>

        <!-- Dynamic Map Event Banner (Golden Durian $150 or Blood Moon x2!) -->
        <div
          id="hud-event-banner"
          class="hidden bg-amber-950/92 border border-amber-400/80 rounded-full px-3.5 py-1 shadow-[0_0_24px_rgba(251,191,36,0.5)] flex items-center gap-2 animate-pulse"
        >
          <span
            id="hud-event-arrow"
            class="hidden inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-400/25 text-amber-200 font-bold text-xs transition-transform duration-75"
            style="transform: rotate(0deg)"
          >▲</span>
          <span id="hud-event-text" class="text-[11px] sm:text-xs font-black tracking-wide text-amber-100 whitespace-nowrap">🌟 SẦU RIÊNG HOÀNG KIM!</span>
        </div>

        <!-- Bear Trap Rooted Warning Banner -->
        <div
          id="hud-root-banner"
          class="hidden bg-rose-950/95 border-2 border-rose-500 rounded-full px-4 py-1.5 shadow-[0_0_25px_rgba(244,63,94,0.65)] flex items-center gap-2 animate-bounce"
        >
          <span class="text-sm leading-none">🪤</span>
          <span id="hud-root-text" class="text-xs font-black tracking-wider uppercase text-rose-100 whitespace-nowrap">DÍNH BẪY KẸP CHÂN! (2.5s)</span>
        </div>

        <div
          id="hud-bark-badge"
          class="hidden bg-orange-950/92 border border-amber-400/75 rounded-full px-4 py-1.5 shadow-[0_0_25px_rgba(251,146,60,0.55)] flex items-center gap-2 animate-bounce"
        >
          <span class="text-sm leading-none">🐕</span>
          <span id="hud-bark-reason-text" class="text-xs font-extrabold tracking-wider uppercase text-amber-200 whitespace-nowrap">GÂU! GÂU! GÂU!</span>
        </div>

        <div
          id="hud-danger-banner"
          class="hidden bg-rose-950/92 border border-rose-400/75 rounded-full px-4 py-1.5 shadow-[0_0_25px_rgba(244,63,94,0.55)] flex items-center gap-2 animate-pulse"
        >
          <span class="w-2.5 h-2.5 rounded-full bg-rose-400 shadow-[0_0_10px_#fb7185]"></span>
          <span id="hud-danger-text" class="text-xs font-extrabold tracking-wider uppercase text-rose-100 whitespace-nowrap">BỊ SOI THẤY!</span>
        </div>

        <div
          id="hud-shop-blocked-banner"
          class="hidden bg-red-950/95 border-2 border-red-500 rounded-2xl px-5 py-2.5 shadow-[0_0_28px_rgba(239,68,68,0.65)] flex items-center gap-2.5"
        >
          <span class="text-sm leading-none">🚫</span>
          <span id="hud-shop-blocked-text" class="text-xs font-extrabold tracking-wide text-red-200 whitespace-nowrap">Hãy chạy cắt đuôi bảo vệ!</span>
        </div>

        <div
          id="hud-bush-banner"
          class="hidden bg-emerald-950/90 border border-emerald-400/65 rounded-full px-4 py-1.5 shadow-[0_0_20px_rgba(16,185,129,0.45)] flex items-center gap-2"
        >
          <span class="text-sm leading-none">🌿</span>
          <span class="text-[11px] font-extrabold tracking-wide text-emerald-200 whitespace-nowrap">ĐANG ẨN NẤP BỤI TO • Né được Bảo vệ (Chó vẫn đánh hơi thấy!)</span>
        </div>

        <!-- Guard Stunned Warning Banner -->
        <div
          id="hud-stun-banner"
          class="hidden bg-amber-950/95 border-2 border-amber-400 rounded-full px-5 py-2 shadow-[0_0_30px_rgba(251,191,36,0.65)] flex items-center gap-2 animate-pulse"
        >
          <span class="text-base leading-none">💫</span>
          <span id="hud-stun-text" class="text-xs font-black tracking-wider uppercase text-amber-200 whitespace-nowrap">BỊ ĐÁNH CHOÁNG! (3.5s)</span>
        </div>

        <!-- Guard Directional Acoustic / Flashlight Sensor Alert -->
        <div
          id="hud-guard-sensor"
          class="hidden bg-sky-950/92 border border-sky-400/75 rounded-full px-4 py-1.5 shadow-[0_0_24px_rgba(56,189,248,0.5)] flex items-center gap-2.5 animate-pulse"
        >
          <span
            id="hud-guard-sensor-arrow"
            class="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-400/25 text-sky-200 font-bold text-xs transition-transform duration-75"
            style="transform: rotate(0deg)"
          >▲</span>
          <span id="hud-guard-sensor-label" class="text-xs font-extrabold tracking-wide text-sky-100 whitespace-nowrap">PHÁT HIỆN ĐỘNG TĨNH!</span>
          <span id="hud-guard-sensor-dist" class="font-mono text-[11px] font-bold text-amber-200">0m</span>
        </div>

        <!-- Directional Compass Arrow pointing toward Random Safe Buyer NPC -->
        <div
          id="hud-safe-compass"
          class="hidden bg-[#161224]/82 border border-emerald-400/40 rounded-full px-3.5 py-1.5 shadow-lg flex items-center gap-2"
        >
          <span
            id="hud-safe-arrow"
            class="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-400/20 text-emerald-300 font-bold text-xs transition-transform duration-75"
            style="transform: rotate(0deg)"
          >▲</span>
          <span id="hud-safe-compass-label" class="text-[11px] font-semibold text-emerald-200 whitespace-nowrap">Người Thu Mua (An toàn)</span>
          <span id="hud-safe-dist" class="font-mono text-[11px] font-bold text-white/90">0m</span>
        </div>
      </div>

      <!-- Top-Right: Dynamic 4x4 Interwoven 2D Minimap + Compact Stats & Controls -->
      <div class="fixed top-2.5 right-2.5 sm:top-4 sm:right-4 flex flex-col items-end gap-1.5 sm:gap-2">
        <div class="relative bg-[#161224]/85 border border-white/20 rounded-2xl p-1.5 sm:p-2 shadow-2xl">
          <div class="relative rounded-xl overflow-hidden border border-white/10">
            <canvas
              id="hud-minimap-canvas"
              class="block w-[116px] h-[116px] sm:w-[176px] sm:h-[176px]"
            ></canvas>
            <span class="absolute top-1 left-1/2 -translate-x-1/2 text-[8px] sm:text-[9px] font-extrabold text-amber-200/80 tracking-widest bg-black/45 px-1.5 rounded">BẮC</span>
          </div>
          <div class="mt-1 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[8.5px] sm:text-[9.5px] font-bold text-white/85 leading-none">
            <span class="text-lime-300">▲Bạn</span>
            <span class="text-rose-400">●Trộm</span>
            <span class="text-sky-400">●BV</span>
            <span class="text-orange-400">◆Sói</span>
            <span id="hud-minimap-shop-legend" class="text-fuchsia-300">★Shop</span>
          </div>
        </div>

        <div class="w-[132px] sm:w-[194px] bg-[#161224]/80 border border-white/15 rounded-xl px-2 py-1.5 sm:px-3 sm:py-2 shadow-xl text-[10px] sm:text-[11px] font-mono">
          <div class="flex items-center justify-between gap-2">
            <span class="text-white/60">FPS <strong id="hud-stat-fps" class="text-emerald-400">60</strong></span>
            <span class="text-white/55 hidden sm:inline">DC <strong id="hud-stat-calls" class="text-amber-300">0</strong></span>
          </div>
          <div class="flex items-center justify-between gap-2 mt-0.5 sm:mt-1">
            <span id="hud-stat-guards" class="text-sky-300 truncate">6 Vàng · 4 Xanh</span>
            <span id="hud-stat-pos" class="text-white/70 hidden sm:inline">0, 0</span>
          </div>
          <div class="mt-1.5 pt-1.5 border-t border-white/10 flex flex-col gap-1">
            <div
              id="hud-flashlight-badge"
              class="w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-1.5 sm:px-2 rounded-lg bg-amber-400/20 border border-amber-300/40 text-[10px] sm:text-[11px] font-sans font-bold text-amber-200 whitespace-nowrap"
            >
              🔦 Đèn [F]: BẬT 76m
            </div>
            <button
              type="button"
              id="hud-mute-btn"
              class="pointer-events-auto w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[10px] sm:text-[11px] font-sans font-semibold text-white/90 cursor-pointer transition"
              title="Bật / Tắt âm thanh (Phím M)"
            >
              🔊 Âm thanh [M]
            </button>
            <button
              type="button"
              id="hud-touch-toggle-btn"
              class="pointer-events-auto w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-2 rounded-lg bg-white/8 hover:bg-white/18 border border-white/15 text-[10px] sm:text-[11px] font-sans font-semibold text-white/75 cursor-pointer transition"
              title="Bật / Tắt phím cảm ứng (Joystick Mobile)"
            >
              📱 Cảm ứng: TẮT
            </button>
            <button
              type="button"
              id="hud-leaderboard-btn"
              class="pointer-events-auto w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-2 rounded-lg bg-amber-400/20 hover:bg-amber-400/35 border border-amber-300/45 text-[10px] sm:text-[11px] font-sans font-bold text-amber-200 cursor-pointer transition"
              title="Mở Bảng Xếp Hạng Tuần / Tháng (Phím L)"
            >
              🏆 Bảng Xếp Hạng [L]
            </button>
            <button
              type="button"
              id="hud-pause-menu-btn"
              class="pointer-events-auto w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-2 rounded-lg bg-rose-500/18 hover:bg-rose-500/32 border border-rose-400/40 text-[10px] sm:text-[11px] font-sans font-bold text-rose-100 cursor-pointer transition"
              title="Mở Menu trong trận (Phím ESC): Chỉnh âm thanh / Thoát trận"
            >
              ⚙️ Menu [ESC]
            </button>
            <button
              type="button"
              id="hud-switch-role-btn"
              class="hidden pointer-events-auto w-full flex items-center justify-center gap-1 py-0.5 sm:py-1 px-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-[10px] sm:text-[11px] font-sans font-bold text-sky-200 cursor-pointer transition"
              title="Quay lại màn hình chọn Phe & Phòng Online"
            >
              🔄 Đổi Phe / Phòng
            </button>
          </div>
        </div>
      </div>

      <!-- Floating Toasts -->
      <div id="hud-toast-stack" class="fixed top-[364px] right-4 flex flex-col items-end gap-1.5"></div>

      <!-- Death / Respawn Centered Banner -->
      <div
        id="hud-death-banner"
        class="hidden fixed top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-rose-950/92 border border-rose-400/50 rounded-2xl px-6 py-4 shadow-2xl text-center max-w-md"
      >
        <div class="text-base font-extrabold tracking-wide text-rose-200 uppercase">BẠN ĐÃ BỊ HẠ GỤC!</div>
        <div id="hud-death-detail" class="text-xs text-rose-100/90 mt-1.5 leading-relaxed">
          Rơi mất 50% nông sản trong balo — Hồi sinh bên Người Thu Mua (An toàn) với 100% HP.
        </div>
      </div>

      <!-- Center Crosshair (Thief subtle dot / Guard Pro FPS 4-line Reticle + Hitmarker X + Headshot Flash) -->
      <div id="hud-crosshair" class="pointer-events-none fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-100">
        <!-- Thief simple center dot -->
        <div id="hud-crosshair-dot" class="w-1.5 h-1.5 rounded-full bg-white/80 shadow-[0_0_6px_rgba(0,0,0,0.85)]"></div>
        <!-- Guard FPS 4-line precision reticle -->
        <div id="hud-fps-crosshair" class="hidden relative w-0 h-0">
          <div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[3px] h-[3px] rounded-full bg-cyan-300 shadow-[0_0_4px_#000,0_0_6px_rgba(34,211,238,0.9)]"></div>
          <div id="hud-fps-top" class="absolute left-1/2 -translate-x-1/2 w-[2px] h-[8px] rounded-full bg-white shadow-[0_0_3px_#000]" style="bottom: 6px;"></div>
          <div id="hud-fps-bottom" class="absolute left-1/2 -translate-x-1/2 w-[2px] h-[8px] rounded-full bg-white shadow-[0_0_3px_#000]" style="top: 6px;"></div>
          <div id="hud-fps-left" class="absolute top-1/2 -translate-y-1/2 h-[2px] w-[8px] rounded-full bg-white shadow-[0_0_3px_#000]" style="right: 6px;"></div>
          <div id="hud-fps-right" class="absolute top-1/2 -translate-y-1/2 h-[2px] w-[8px] rounded-full bg-white shadow-[0_0_3px_#000]" style="left: 6px;"></div>
        </div>
      </div>

      <!-- FPS Hitmarker X & Headshot Damage Indicator -->
      <div
        id="hud-hitmarker"
        class="pointer-events-none fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-75"
      >
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
          <line x1="4" y1="4" x2="10" y2="10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          <line x1="24" y1="4" x2="18" y2="10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          <line x1="4" y1="24" x2="10" y2="18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          <line x1="24" y1="24" x2="18" y2="18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
        </svg>
      </div>
      <div id="hud-hitmarker-label" class="pointer-events-none fixed top-[calc(50%+24px)] left-1/2 -translate-x-1/2 opacity-0"></div>

      <!-- Center Guard FPS 3.0s Reload Progress Bar (right beneath crosshair!) -->
      <div
        id="hud-reload-box"
        class="hidden pointer-events-none fixed top-[calc(50%+44px)] left-1/2 -translate-x-1/2 bg-[#0d1424]/92 border border-amber-400/65 rounded-xl px-3.5 py-1.5 shadow-[0_0_20px_rgba(0,0,0,0.75)] min-w-[168px] text-center"
      >
        <div id="hud-reload-text" class="text-[11px] font-extrabold tracking-wide text-amber-200 font-mono">🔄 NẠP ĐẠN... 3.0s</div>
        <div class="w-full h-1.5 rounded-full bg-white/15 overflow-hidden mt-1">
          <div id="hud-reload-bar" class="h-full rounded-full bg-gradient-to-r from-amber-400 to-cyan-300" style="width: 0%"></div>
        </div>
      </div>

      <!-- Bottom-Center: Buyer Prompt / Harvest Prompt + HP & Stamina + Controls -->
      <div class="fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 sm:gap-2 w-[calc(100%-290px)] min-w-[180px] sm:w-full max-w-2xl px-1 sm:px-4">
        <!-- Golden Durian $150 Interactive Claim Box -->
        <div
          id="hud-golden-claim-box"
          class="hidden bg-amber-950/95 border-2 border-amber-300 rounded-2xl px-4 py-2 shadow-[0_0_28px_rgba(251,191,36,0.6)] flex items-center justify-between gap-3 min-w-[260px]"
        >
          <div>
            <div class="text-xs font-black text-amber-200 tracking-wide">🌟 SẦU RIÊNG HOÀNG KIM ($150)!</div>
            <div class="text-[10px] text-amber-100/80">Bấm [E] hoặc nút bên phải để giật ngay!</div>
          </div>
          <button
            type="button"
            id="hud-golden-claim-btn"
            class="pointer-events-auto px-3 py-1.5 rounded-xl bg-amber-300 hover:bg-amber-200 text-[#0c0e18] text-xs font-black cursor-pointer transition shrink-0"
          >
            GIẬT NGAY [E]
          </button>
        </div>

        <!-- Phase B Tactical Gadgets + Circular Emoji Wheel Toggle ([Z] [X] [C] [T]) -->
        <div
          id="hud-gadget-bar"
          class="pointer-events-auto bg-[#161224]/86 border border-white/15 rounded-2xl px-2 py-1 shadow-xl flex items-center gap-1.5 flex-wrap justify-center"
        >
          <!-- Thief Gadgets -->
          <button type="button" data-gadget="bait" data-role-gadget="thief" class="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-orange-500/20 hover:bg-orange-500/35 border border-orange-400/45 text-[11px] font-extrabold text-orange-100 cursor-pointer transition" title="Ném Mồi Thịt đánh lạc hướng Sói 4s [Z]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-orange-200 font-mono text-[9px]">Z</kbd>
            <span>🥩 Mồi</span>
            <span data-cd-for="bait" class="hidden font-mono text-[10px] text-rose-300"></span>
          </button>
          <button type="button" data-gadget="smoke" data-role-gadget="thief" class="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-500/25 hover:bg-slate-500/40 border border-slate-300/40 text-[11px] font-extrabold text-slate-100 cursor-pointer transition" title="Bom Khói che đèn pin Bảo Vệ 6.5s [X]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-slate-200 font-mono text-[9px]">X</kbd>
            <span>💨 Khói</span>
            <span data-cd-for="smoke" class="hidden font-mono text-[10px] text-rose-300"></span>
          </button>
          <button type="button" data-gadget="clone" data-role-gadget="thief" class="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-fuchsia-500/22 hover:bg-fuchsia-500/38 border border-fuchsia-400/50 text-[11px] font-extrabold text-fuchsia-100 cursor-pointer transition" title="Tạo Phân Thân giống hệt mình chạy đánh lạc hướng 7s [C]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-fuchsia-200 font-mono text-[9px]">C</kbd>
            <span>🪞 Phân Thân</span>
            <span data-cd-for="clone" class="hidden font-mono text-[10px] text-rose-300"></span>
          </button>

          <!-- Guard Gadgets -->
          <button type="button" data-gadget="trap" data-role-gadget="guard" class="hidden flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-500/22 hover:bg-rose-500/38 border border-rose-400/50 text-[11px] font-extrabold text-rose-100 cursor-pointer transition" title="Đặt Bẫy Kẹp Chân ẩn giữ chân Trộm 2.5s (hồi 6s · tối đa 5 bẫy) [Z]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-rose-200 font-mono text-[9px]">Z</kbd>
            <span>🪤 Bẫy Kẹp</span>
            <span data-cd-for="trap" class="hidden font-mono text-[10px] text-amber-200"></span>
          </button>
          <button type="button" data-gadget="whistle" data-role-gadget="guard" class="hidden flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/50 text-[11px] font-extrabold text-sky-100 cursor-pointer transition" title="Còi Hú đánh dấu vị trí Trộm gần nhất cho toàn đội 5s [X]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-sky-200 font-mono text-[9px]">X</kbd>
            <span>📢 Còi Hú</span>
            <span data-cd-for="whistle" class="hidden font-mono text-[10px] text-amber-200"></span>
          </button>

          <!-- Quick-Chat Emote Toggle -->
          <button type="button" id="hud-emote-toggle-btn" class="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-400/18 hover:bg-amber-400/32 border border-amber-300/45 text-[11px] font-extrabold text-amber-100 cursor-pointer transition" title="Mở Chat Nhanh / Emote hài hước [T]">
            <kbd class="hidden sm:inline px-1 rounded bg-black/40 text-amber-200 font-mono text-[9px]">T</kbd>
            <span>💬</span>
          </button>
        </div>

        <div
          id="hud-shop-prompt"
          class="hidden bg-[#161224]/90 border border-emerald-400/55 rounded-2xl px-4 py-2 shadow-2xl flex items-center justify-between gap-4 min-w-[310px]"
        >
          <div>
            <div id="hud-shop-prompt-title" class="text-xs font-bold text-emerald-300 tracking-wide">[E] / [B] Người Thu Mua (An toàn)</div>
            <div id="hud-shop-prompt-sub" class="text-[11px] text-white/75">Bán nông sản & Mua Dao / Gậy</div>
          </div>
          <button
            type="button"
            id="hud-open-shop-btn"
            class="pointer-events-auto px-3 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#14111f] text-xs font-extrabold cursor-pointer transition shrink-0"
          >
            Mở Shop
          </button>
        </div>

        <div
          id="hud-harvest-box"
          class="hidden bg-[#161224]/88 border border-amber-300/40 rounded-2xl px-4 py-2.5 shadow-2xl min-w-[280px] max-w-sm w-full"
        >
          <div class="flex items-center justify-between gap-3">
            <span id="hud-harvest-title" class="text-xs font-bold text-amber-200 tracking-wide">[E] Hái Bắp Ngô</span>
            <span id="hud-harvest-sub" class="text-[11px] font-mono text-white/75">Bấm / Giữ E</span>
          </div>
          <div id="hud-harvest-bar-wrap" class="hidden w-full h-2 rounded-full bg-white/15 overflow-hidden mt-2">
            <div
              id="hud-harvest-bar"
              class="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400"
              style="width: 0%"
            ></div>
          </div>
        </div>

        <!-- Weapon Switch Hotbar (Appears when Knife or Stick is purchased: [1] Dao / [2] Gậy + Attack) -->
        <div
          id="hud-weapon-bar"
          class="hidden pointer-events-auto bg-[#161224]/88 border border-amber-400/35 rounded-2xl px-2.5 py-1.5 shadow-2xl flex items-center gap-2"
        >
          <button
            type="button"
            id="hud-slot-knife"
            class="hidden flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition"
            title="Trang bị Dao (Phím 1)"
          >
            <kbd class="px-1.5 py-0.5 rounded bg-black/40 text-amber-200 font-mono text-[10px]">1</kbd>
            <span>🔪 Dao</span>
          </button>
          <button
            type="button"
            id="hud-slot-stick"
            class="hidden flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition"
            title="Trang bị Gậy (Phím 2)"
          >
            <kbd class="px-1.5 py-0.5 rounded bg-black/40 text-emerald-200 font-mono text-[10px]">2</kbd>
            <span>🪵 Gậy</span>
          </button>
          <button
            type="button"
            id="hud-attack-btn"
            class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/50 text-rose-100 text-xs font-extrabold cursor-pointer transition"
            title="Vung vũ khí đánh choáng Chó (3.5–4.5s) hoặc Bảo vệ (5s) — Phím Q / Click"
          >
            <span>⚔️ Đánh</span>
            <kbd class="px-1 py-0.5 rounded bg-black/35 text-rose-200 font-mono text-[10px]">Q</kbd>
          </button>
          <button
            type="button"
            id="hud-guard-shoot-btn"
            class="hidden flex items-center gap-2 px-4 py-1.5 rounded-xl bg-sky-500/30 hover:bg-sky-500/45 border border-sky-300/60 text-sky-100 text-xs font-extrabold cursor-pointer transition shadow-[0_0_16px_rgba(56,189,248,0.3)]"
            title="Bắn súng bảo vệ (Click chuột trái / Phím Q)"
          >
            <span id="hud-guard-shoot-label">🔫 Bắn Súng</span>
            <kbd class="px-1.5 py-0.5 rounded bg-black/40 text-sky-200 font-mono text-[10px]">Q / Click</kbd>
          </button>
          <div
            id="hud-guard-ammo-pill"
            class="hidden flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/45 border border-cyan-400/45 font-mono text-xs font-black text-cyan-200"
            title="Băng đạn 30 viên / Đạn dự trữ vô hạn (∞)"
          >
            <span>🔫</span>
            <span id="hud-guard-ammo-text">30 / ∞</span>
          </div>
          <button
            type="button"
            id="hud-guard-reload-btn"
            class="hidden flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-400/18 hover:bg-amber-400/32 border border-amber-300/45 text-amber-100 text-xs font-extrabold cursor-pointer transition"
            title="Nạp đạn thủ công (3.0s) — Phím R"
          >
            <span>🔄 Nạp</span>
            <kbd class="px-1 py-0.5 rounded bg-black/40 text-amber-200 font-mono text-[10px]">R</kbd>
          </button>
          <button
            type="button"
            id="hud-guard-shop-btn"
            class="hidden flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400/20 hover:bg-amber-400/35 border border-amber-300/50 text-amber-100 text-xs font-extrabold cursor-pointer transition"
            title="Mở Cửa Hàng Bảo Vệ (Phím B)"
          >
            <span>🛒 Trang Bị</span>
            <kbd class="px-1 py-0.5 rounded bg-black/35 text-amber-200 font-mono text-[10px]">B</kbd>
          </button>
        </div>

        <div class="w-full max-w-xl bg-[#161224]/82 border border-white/15 rounded-2xl px-4 py-3 shadow-2xl grid grid-cols-2 gap-4">
          <div>
            <div class="flex items-center justify-between text-xs mb-1.5">
              <span class="font-semibold tracking-wider uppercase text-rose-200/95">Máu (HP)</span>
              <span id="hud-hp-text" class="font-mono text-white/90">100 / 100</span>
            </div>
            <div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
              <div
                id="hud-hp-bar"
                class="h-full rounded-full bg-gradient-to-r from-rose-600 via-rose-500 to-pink-400 transition-[width] duration-150"
                style="width: 100%"
              ></div>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between text-xs mb-1.5">
              <span class="font-semibold tracking-wider uppercase text-amber-200/95 flex items-center gap-1.5">
                <span>Thể Lực</span>
                <span id="hud-sprint-badge" class="hidden px-1.5 py-0.5 text-[9px] rounded bg-amber-400/20 text-amber-300 border border-amber-300/30">CHẠY</span>
                <span id="hud-exhausted-badge" class="hidden px-1.5 py-0.5 text-[9px] rounded bg-rose-500/25 text-rose-300 border border-rose-400/35">HẾT HƠI</span>
              </span>
              <span id="hud-stamina-text" class="font-mono text-white/90">100 / 100</span>
            </div>
            <div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
              <div
                id="hud-stamina-bar"
                class="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 transition-[width] duration-75"
                style="width: 100%"
              ></div>
            </div>
          </div>
        </div>

        <div id="hud-controls-bar" class="hidden md:flex bg-[#161224]/72 border border-white/10 rounded-full px-4 py-1.5 text-[11px] text-white/80 flex-wrap items-center justify-center gap-x-3 gap-y-1 shadow-lg whitespace-nowrap">
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">WASD</kbd> Đi</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Shift</kbd> Chạy</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-sky-300 font-semibold">Space</kbd> Nhảy rào</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-yellow-200 font-semibold">F</kbd> Đèn pin</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-emerald-300 font-semibold">E</kbd> Hái / Shop</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">1/2</kbd> Đổi đồ</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-300 font-semibold">Q</kbd> Đánh choáng</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-purple-200 font-semibold">B</kbd> Cửa hàng</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-300 font-semibold">T</kbd> Emoji</span>
          <span id="hud-mouse-hint"><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Ctrl</kbd> Ghim chuột</span>
          <span><kbd class="px-1.5 py-0.5 rounded bg-white/15 text-rose-200 font-semibold">ESC</kbd> Menu</span>
        </div>
      </div>

      </div>
    `;
  }

  public setMutedVisual(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? '🔇 Đã tắt [M]' : '🔊 Âm thanh [M]';
    this.muteBtnEl.className = muted
      ? 'pointer-events-auto w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-[11px] font-sans font-semibold text-rose-200 cursor-pointer transition'
      : 'pointer-events-auto w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-sans font-semibold text-white/90 cursor-pointer transition';
  }

  public triggerDogBarkAlert(reason: DetectionReason = 'seen'): void {
    this.barkFlashTimer = 2.6;
    this.barkReasonTextEl.textContent = `GÂU! GÂU! GÂU! — ${formatDetectionReason(reason)}`;
    this.barkBadgeEl.classList.remove('hidden');
  }

  public showShopBlockedWarning(message: string): void {
    this.shopBlockedTimer = 3.2;
    this.shopBlockedTextEl.textContent = message;
    this.shopBlockedBannerEl.classList.remove('hidden');
    this.pushToast(message, 'danger');
  }

  public triggerDamageFlash(damageAmount: number, sourceLabel = 'Trúng đạn!'): void {
    this.damageFlashTimer = 0.35;
    this.damageFlashEl.style.opacity = '1';
    this.pushToast(`-${damageAmount} HP (${sourceLabel})`, 'danger');
  }

  public notifyCropCollected(type: CropType, amount: number): void {
    const cfg = CROP_CONFIGS[type];
    this.pushToast(`+${amount} ${cfg.label} ($${cfg.sellPrice * amount})`, 'crop');
  }

  public notifyDeathRespawn(summary: DeathDropSummary): void {
    this.deathBannerTimer = 4.6;
    this.deathBannerEl.classList.remove('hidden');

    if (summary.totalDropped > 0) {
      const parts: string[] = [];
      if (summary.dropped.corn > 0) parts.push(`${summary.dropped.corn} Ngô`);
      if (summary.dropped.sugarcane > 0) parts.push(`${summary.dropped.sugarcane} Mía`);
      if (summary.dropped.durian > 0) parts.push(`${summary.dropped.durian} Sầu riêng`);
      this.deathDetailEl.textContent = `Rơi mất 50% nông sản (${parts.join(', ')}) — Toàn bộ bảo vệ đã đặt lại, hồi sinh bên Người Thu Mua (An toàn) với 100% HP.`;
    } else {
      this.deathDetailEl.textContent =
        'Balo đang trống — Toàn bộ bảo vệ đã đặt lại, hồi sinh bên Người Thu Mua (An toàn) với 100% HP.';
    }
  }

  public pushToast(message: string, kind: 'crop' | 'danger' | 'info' = 'info'): void {
    const el = document.createElement('div');
    const style =
      kind === 'danger'
        ? 'bg-rose-950/90 border-rose-400/50 text-rose-100'
        : kind === 'crop'
          ? 'bg-emerald-950/88 border-emerald-400/45 text-emerald-100'
          : 'bg-[#161224]/88 border-white/20 text-white';
    el.className = `border rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-lg transition-all duration-300 ${style}`;
    el.textContent = message;
    this.toastStackEl.appendChild(el);

    while (this.toastStackEl.children.length > 4) {
      this.toastStackEl.firstElementChild?.remove();
    }

    window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(12px)';
      window.setTimeout(() => el.remove(), 260);
    }, 2200);
  }

  public update(
    dt: number,
    telemetry: PlayerTelemetry,
    state: GameStateSnapshot,
    danger: DangerStatus,
    stats: EngineStats,
    guards: NPCSnapshot[],
    dogs: DogSnapshot[],
    fieldPatches: FieldPatch[],
    hidingBushes: HidingBush[],
    mapExtent: number,
    safeZoneCenter: { x: number; z: number },
    safeZoneRadius: number,
    shopOpen: boolean,
    remotePlayers: RemotePlayerMinimapSnapshot[] = [],
    guardSensor?: GuardSensorAlert,
    roster?: RoomRoster | null,
    phaseB?: PhaseBHudContext
  ): void {
    this.worldMinX = -mapExtent;
    this.worldMaxX = mapExtent;
    this.worldMinZ = -mapExtent;
    this.worldMaxZ = mapExtent;
    const isGuard = telemetry.role === 'guard';
    if (this.damageFlashTimer > 0) {
      this.damageFlashTimer = Math.max(0, this.damageFlashTimer - dt);
      this.damageFlashEl.style.opacity = String(
        Math.min(1, this.damageFlashTimer / 0.35)
      );
    }

    if (this.barkFlashTimer > 0) {
      this.barkFlashTimer = Math.max(0, this.barkFlashTimer - dt);
      if (this.barkFlashTimer <= 0) {
        this.barkBadgeEl.classList.add('hidden');
      }
    }

    if (this.deathBannerTimer > 0) {
      this.deathBannerTimer = Math.max(0, this.deathBannerTimer - dt);
      if (this.deathBannerTimer <= 0) {
        this.deathBannerEl.classList.add('hidden');
      }
    }

    if (this.shopBlockedTimer > 0) {
      this.shopBlockedTimer = Math.max(0, this.shopBlockedTimer - dt);
      if (this.shopBlockedTimer <= 0) {
        this.shopBlockedBannerEl.classList.add('hidden');
      }
    }

    // 1. Zone badge
    if (telemetry.zone.id !== this.lastZoneId) {
      this.lastZoneId = telemetry.zone.id;
      this.zoneNameEl.textContent = telemetry.zone.name;
      this.zoneSubEl.textContent = isGuard
        ? 'Chế độ Tuần Tra • Phát hiện trộm & Bắn súng'
        : telemetry.zone.subtitle;
      this.zoneDotEl.style.backgroundColor = telemetry.zone.accentColor;
      this.zoneDotEl.style.boxShadow = `0 0 10px ${telemetry.zone.accentColor}`;
      this.safePillEl.classList.toggle('hidden', isGuard || !telemetry.zone.isSafe);
    }

    // 2. Money, Backpack / Guard Patrol Stats
    if (isGuard) {
      this.moneyTextEl.textContent = `$${this.guardProfile?.money ?? 0}`;
      this.backpackCountEl.textContent = '+$10 / 25s';
      this.backpackBarEl.style.width = '100%';
      this.backpackBarEl.className =
        'h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-[width] duration-150';
    } else {
      this.moneyTextEl.textContent = `$${state.money}`;
      this.backpackCountEl.textContent = `${state.backpackUsed} / ${state.backpackCapacity}`;
      const bagPct = Math.min(
        100,
        (state.backpackUsed / Math.max(1, state.backpackCapacity)) * 100
      );
      this.backpackBarEl.style.width = `${bagPct.toFixed(1)}%`;
      this.backpackBarEl.className =
        bagPct >= 100
          ? 'h-full rounded-full bg-gradient-to-r from-rose-500 to-orange-400 transition-[width] duration-150'
          : 'h-full rounded-full bg-gradient-to-r from-amber-400 to-lime-400 transition-[width] duration-150';
      this.invCornEl.textContent = String(state.inventory.corn);
      this.invCaneEl.textContent = String(state.inventory.sugarcane);
      this.invDurianEl.textContent = String(state.inventory.durian);

      this.toolKnifeBadgeEl.textContent = state.tools.hasKnife
        ? '🔪 Dao (Mía): ✓'
        : '🔪 Dao (Mía): 🔒';
      this.toolKnifeBadgeEl.className = state.tools.hasKnife
        ? 'px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold'
        : 'px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white/50 font-semibold';

      this.toolStickBadgeEl.textContent = state.tools.hasStick
        ? '🪵 Gậy (Sầu): ✓'
        : '🪵 Gậy (Sầu): 🔒';
      this.toolStickBadgeEl.className = state.tools.hasStick
        ? 'px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold'
        : 'px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-white/50 font-semibold';
    }

    // 3. Flashing Detection Reason (Thief) OR Directional Sensor + Stun Banner (Guard)
    const isStunnedNow = telemetry.stunRemaining > 0.05;
    this.stunBannerEl.classList.toggle('hidden', !isStunnedNow);
    this.stunVignetteEl.style.opacity = isStunnedNow ? '1' : '0';
    if (isStunnedNow) {
      this.stunTextEl.textContent = `BỊ ĐÁNH CHOÁNG! Khóa di chuyển & bắn (${telemetry.stunRemaining.toFixed(1)}s)`;
    }

    if (isGuard) {
      this.dangerBannerEl.classList.add('hidden');
      this.bushBannerEl.classList.add('hidden');
      this.bushVignetteEl.style.opacity = '0';

      if (guardSensor?.active && !shopOpen) {
        const toX = guardSensor.targetX - telemetry.position.x;
        const toZ = guardSensor.targetZ - telemetry.position.z;
        const camFwdX = -Math.sin(telemetry.yaw);
        const camFwdZ = -Math.cos(telemetry.yaw);
        const camRightX = Math.cos(telemetry.yaw);
        const camRightZ = -Math.sin(telemetry.yaw);
        const angleDeg =
          (Math.atan2(toX * camRightX + toZ * camRightZ, toX * camFwdX + toZ * camFwdZ) * 180) /
          Math.PI;

        this.guardSensorEl.classList.remove('hidden');
        this.guardSensorArrowEl.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
        this.guardSensorLabelEl.textContent = guardSensor.label;
        this.guardSensorDistEl.textContent = `${guardSensor.distance}m`;

        if (guardSensor.kind === 'thief_seen') {
          this.guardSensorEl.className =
            'bg-rose-950/92 border border-rose-400/80 rounded-full px-4 py-1.5 shadow-[0_0_24px_rgba(244,63,94,0.55)] flex items-center gap-2.5 animate-pulse';
        } else if (guardSensor.kind === 'harvest_noise') {
          this.guardSensorEl.className =
            'bg-amber-950/92 border border-amber-400/80 rounded-full px-4 py-1.5 shadow-[0_0_24px_rgba(245,158,11,0.5)] flex items-center gap-2.5 animate-pulse';
        } else {
          this.guardSensorEl.className =
            'bg-sky-950/92 border border-sky-400/75 rounded-full px-4 py-1.5 shadow-[0_0_24px_rgba(56,189,248,0.5)] flex items-center gap-2.5 animate-pulse';
        }
      } else {
        this.guardSensorEl.classList.add('hidden');
      }
    } else {
      this.guardSensorEl.classList.add('hidden');
      const reasonText = formatDetectionReason(danger.detectionReason);
      if (danger.level === 'chase') {
        this.dangerBannerEl.classList.remove('hidden');
        this.dangerBannerEl.className =
          'bg-rose-950/92 border border-rose-400/75 rounded-full px-4 py-1.5 shadow-[0_0_25px_rgba(244,63,94,0.55)] flex items-center gap-2 animate-pulse';
        this.dangerTextEl.textContent = `${reasonText} • TRUY ĐUỔI (x${danger.chaseCount})`;
      } else if (danger.level === 'alert') {
        this.dangerBannerEl.classList.remove('hidden');
        this.dangerBannerEl.className =
          'bg-amber-950/92 border border-amber-400/75 rounded-full px-4 py-1.5 shadow-[0_0_22px_rgba(245,158,11,0.5)] flex items-center gap-2 animate-pulse';
        this.dangerTextEl.textContent = `${reasonText}`;
      } else {
        this.dangerBannerEl.classList.add('hidden');
      }

      // 3b. Large Hiding Bush stealth cover indicator (evades Guard NPCs, NOT Dogs!)
      const showBushStealth = telemetry.isHiddenInBush && !telemetry.zone.isSafe && !shopOpen;
      this.bushBannerEl.classList.toggle('hidden', !showBushStealth);
      this.bushVignetteEl.style.opacity = showBushStealth ? '1' : '0';
    }

    // 4. Directional Compass Arrow pointing toward Random Safe Buyer NPC (Thief only)
    if (isGuard || telemetry.zone.isSafe || shopOpen) {
      this.safeCompassEl.classList.add('hidden');
    } else {
      const toSafeX = safeZoneCenter.x - telemetry.position.x;
      const toSafeZ = safeZoneCenter.z - telemetry.position.z;
      const dist = Math.max(0, Math.round(Math.hypot(toSafeX, toSafeZ) - safeZoneRadius));

      const camFwdX = -Math.sin(telemetry.yaw);
      const camFwdZ = -Math.cos(telemetry.yaw);
      const camRightX = Math.cos(telemetry.yaw);
      const camRightZ = -Math.sin(telemetry.yaw);

      const dotFwd = toSafeX * camFwdX + toSafeZ * camFwdZ;
      const dotRight = toSafeX * camRightX + toSafeZ * camRightZ;
      const angleDeg = (Math.atan2(dotRight, dotFwd) * 180) / Math.PI;

      this.safeCompassEl.classList.remove('hidden');
      this.safeArrowEl.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
      this.safeDistEl.textContent = `${dist}m`;

      const fullBag = state.backpackUsed >= state.backpackCapacity;
      if (danger.level === 'chase' || danger.level === 'alert') {
        this.safeCompassEl.className =
          'bg-emerald-950/90 border border-emerald-400/75 rounded-full px-3.5 py-1.5 shadow-[0_0_16px_rgba(52,211,153,0.4)] flex items-center gap-2';
        this.safeCompassLabelEl.textContent = 'Chạy về Người Thu Mua (An toàn)';
      } else if (fullBag) {
        this.safeCompassEl.className =
          'bg-amber-950/88 border border-amber-400/65 rounded-full px-3.5 py-1.5 shadow-lg flex items-center gap-2';
        this.safeCompassLabelEl.textContent = 'Balo đầy! Về Người Thu Mua';
      } else {
        this.safeCompassEl.className =
          'bg-[#161224]/82 border border-emerald-400/40 rounded-full px-3.5 py-1.5 shadow-lg flex items-center gap-2';
        this.safeCompassLabelEl.textContent = 'Người Thu Mua (An toàn)';
      }
    }

    // 5. Buyer Safe Zone Shop Prompt (Thief only)
    if (!isGuard && telemetry.zone.isSafe && !shopOpen) {
      this.shopPromptEl.classList.remove('hidden');
      this.shopPromptTitleEl.textContent = '[E] / [B] Người Thu Mua (Khu An Toàn)';
      this.shopPromptSubEl.textContent =
        state.backpackUsed > 0
          ? `Có ${state.backpackUsed} nông sản sẵn sàng bán (+$${state.backpackValue})`
          : 'Mở để mua Dao chặt Mía / Gậy khều Sầu Riêng & nâng cấp';
    } else {
      this.shopPromptEl.classList.add('hidden');
    }

    // 6. Harvest Prompt & Tool Lock Banner (Thief only)
    const hp = telemetry.harvestPrompt;
    if (isGuard || hp.kind === 'none' || shopOpen) {
      this.harvestBoxEl.classList.add('hidden');
    } else {
      this.harvestBoxEl.classList.remove('hidden');
      if (hp.kind === 'harvesting') {
        const pct = Math.round(hp.progress * 100);
        this.harvestBoxEl.className =
          'bg-[#161224]/92 border border-emerald-400/60 rounded-2xl px-4 py-2.5 shadow-2xl min-w-[290px] max-w-sm w-full';
        this.harvestTitleEl.textContent = `Đang hái trộm ${hp.cropLabel ?? ''}...`;
        this.harvestSubEl.textContent = `${pct}%`;
        this.harvestBarWrapEl.classList.remove('hidden');
        this.harvestBarEl.style.width = `${pct}%`;
      } else if (hp.kind === 'tool_locked') {
        this.harvestBoxEl.className =
          'bg-rose-950/92 border border-rose-400/65 rounded-2xl px-4 py-2.5 shadow-2xl min-w-[300px] max-w-md w-full';
        this.harvestTitleEl.textContent = `🔒 ${hp.lockMessage ?? 'Chưa đủ dụng cụ!'}`;
        this.harvestSubEl.textContent = 'Mua tại Người Thu Mua';
        this.harvestBarWrapEl.classList.add('hidden');
      } else if (hp.kind === 'ready') {
        this.harvestBoxEl.className =
          'bg-[#161224]/88 border border-amber-300/45 rounded-2xl px-4 py-2.5 shadow-2xl min-w-[290px] max-w-sm w-full';
        this.harvestTitleEl.textContent = `[E] Hái ${hp.cropLabel ?? ''}`;
        this.harvestSubEl.textContent = 'Bấm hoặc Giữ E';
        this.harvestBarWrapEl.classList.add('hidden');
      } else if (hp.kind === 'backpack_full') {
        this.harvestBoxEl.className =
          'bg-rose-950/88 border border-rose-400/55 rounded-2xl px-4 py-2.5 shadow-2xl min-w-[290px] max-w-sm w-full';
        this.harvestTitleEl.textContent = 'Balo đã đầy!';
        this.harvestSubEl.textContent = 'Về Người Thu Mua bán hàng';
        this.harvestBarWrapEl.classList.add('hidden');
      } else if (hp.kind === 'regrowing') {
        this.harvestBoxEl.className =
          'bg-[#161224]/82 border border-white/20 rounded-2xl px-4 py-2 shadow-xl min-w-[260px] max-w-sm w-full';
        this.harvestTitleEl.textContent = `${hp.cropLabel ?? 'Cây'} đang mọc lại...`;
        this.harvestSubEl.textContent = `${hp.respawnRemaining ?? 0}s`;
        this.harvestBarWrapEl.classList.add('hidden');
      }
    }

    // 7. Weapon / Guard Gun Action Hotbar + 30/∞ Magazine & 3.0s Reload Bar
    if (isGuard) {
      this.weaponBarEl.classList.toggle('hidden', shopOpen);
      this.slotKnifeBtnEl.classList.add('hidden');
      this.slotStickBtnEl.classList.add('hidden');
      this.attackBtnEl.classList.add('hidden');
      this.guardShootBtnEl.classList.remove('hidden');
      this.guardAmmoPillEl.classList.remove('hidden');
      this.guardReloadBtnEl.classList.remove('hidden');
      this.guardShopBtnEl.classList.remove('hidden');

      const reloading = telemetry.isReloading;
      const stunned = telemetry.stunRemaining > 0.05;
      const ammo = telemetry.ammoInMag;
      const lowAmmo = ammo <= 7;

      this.guardAmmoTextEl.textContent = reloading ? 'NẠP... / ∞' : `${ammo} / ∞`;
      this.guardAmmoPillEl.className = reloading
        ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/60 font-mono text-xs font-black text-amber-200 animate-pulse'
        : lowAmmo
          ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/25 border border-rose-400/65 font-mono text-xs font-black text-rose-200'
          : 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/45 border border-cyan-400/45 font-mono text-xs font-black text-cyan-200';

      this.guardReloadBtnEl.disabled = reloading || ammo >= telemetry.magCapacity;
      this.guardReloadBtnEl.style.opacity =
        reloading || ammo >= telemetry.magCapacity ? '0.45' : '1';

      if (reloading && !shopOpen) {
        const pct = Math.min(
          100,
          Math.max(0, (1 - telemetry.reloadRemaining / Math.max(0.1, telemetry.reloadDuration)) * 100)
        );
        this.reloadBoxEl.classList.remove('hidden');
        this.reloadTextEl.textContent = `🔄 NẠP ĐẠN... ${telemetry.reloadRemaining.toFixed(1)}s`;
        this.reloadBarEl.style.width = `${pct.toFixed(1)}%`;
      } else {
        this.reloadBoxEl.classList.add('hidden');
      }

      this.guardShootLabelEl.textContent = stunned
        ? `💫 Choáng (${telemetry.stunRemaining.toFixed(1)}s)`
        : reloading
          ? `🔄 Nạp đạn (${telemetry.reloadRemaining.toFixed(1)}s)`
          : '🔫 Bắn Súng';
      this.guardShootBtnEl.className = stunned
        ? 'flex items-center gap-2 px-4 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold cursor-not-allowed transition'
        : reloading
          ? 'flex items-center gap-2 px-4 py-1.5 rounded-xl bg-white/10 border border-white/20 text-white/60 text-xs font-bold cursor-wait transition'
          : 'flex items-center gap-2 px-4 py-1.5 rounded-xl bg-sky-500/30 hover:bg-sky-500/45 border border-sky-300/65 text-sky-100 text-xs font-extrabold cursor-pointer transition shadow-[0_0_16px_rgba(56,189,248,0.32)]';
    } else {
      this.guardShootBtnEl.classList.add('hidden');
      this.guardAmmoPillEl.classList.add('hidden');
      this.guardReloadBtnEl.classList.add('hidden');
      this.guardShopBtnEl.classList.add('hidden');
      this.reloadBoxEl.classList.add('hidden');
      const hasAnyWeapon = state.tools.hasKnife || state.tools.hasStick;
      if (!hasAnyWeapon || shopOpen) {
        this.weaponBarEl.classList.add('hidden');
      } else {
        this.weaponBarEl.classList.remove('hidden');

        const knifeActive = state.equippedWeapon === 'knife';
        const stickActive = state.equippedWeapon === 'stick';

        this.slotKnifeBtnEl.classList.toggle('hidden', !state.tools.hasKnife);
        if (state.tools.hasKnife) {
          this.slotKnifeBtnEl.className = knifeActive
            ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400/25 border-2 border-amber-300 text-amber-100 text-xs font-extrabold shadow-[0_0_14px_rgba(251,191,36,0.45)] cursor-pointer transition'
            : 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-white/75 text-xs font-bold cursor-pointer transition';
        }

        this.slotStickBtnEl.classList.toggle('hidden', !state.tools.hasStick);
        if (state.tools.hasStick) {
          this.slotStickBtnEl.className = stickActive
            ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-400/25 border-2 border-emerald-300 text-emerald-100 text-xs font-extrabold shadow-[0_0_14px_rgba(52,211,153,0.45)] cursor-pointer transition'
            : 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-white/75 text-xs font-bold cursor-pointer transition';
        }

        this.attackBtnEl.classList.toggle('hidden', state.equippedWeapon === 'none');
      }
    }

    // 8. HP & Stamina
    const hpPct = Math.max(0, Math.min(100, (state.hp / state.maxHp) * 100));
    this.hpBarEl.style.width = `${hpPct.toFixed(1)}%`;
    this.hpTextEl.textContent = `${Math.ceil(state.hp)} / ${state.maxHp}`;

    const stamPct = Math.max(
      0,
      Math.min(100, (telemetry.stamina / telemetry.maxStamina) * 100)
    );
    this.staminaBarEl.style.width = `${stamPct.toFixed(1)}%`;
    this.staminaTextEl.textContent = `${Math.round(telemetry.stamina)} / ${telemetry.maxStamina}`;

    if (telemetry.isExhausted) {
      this.staminaBarEl.className =
        'h-full rounded-full bg-gradient-to-r from-rose-500 to-orange-400 transition-[width] duration-75';
    } else if (telemetry.isSprinting) {
      this.staminaBarEl.className =
        'h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-300 to-yellow-200 transition-[width] duration-75';
    } else {
      this.staminaBarEl.className =
        'h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 transition-[width] duration-75';
    }

    this.sprintBadgeEl.classList.toggle('hidden', !telemetry.isSprinting);
    this.exhaustedBadgeEl.classList.toggle('hidden', !telemetry.isExhausted);

    // 8b. Flashlight badge (dynamic range + Guard cyan theme) & Crosshair
    const rangeM = Math.round(telemetry.flashlightRange);
    if (isGuard) {
      this.flashlightBadgeEl.textContent = telemetry.isFlashlightOn
        ? `🔦 Đèn xanh [F]: BẬT ${rangeM}m`
        : '🌑 Đèn xanh [F]: TẮT';
      this.flashlightBadgeEl.className = telemetry.isFlashlightOn
        ? 'w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-sky-400/20 border border-sky-300/50 text-[11px] font-sans font-bold text-sky-200 whitespace-nowrap'
        : 'w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-white/5 border border-white/15 text-[11px] font-sans font-semibold text-white/55 whitespace-nowrap';
    } else {
      this.flashlightBadgeEl.textContent = telemetry.isFlashlightOn
        ? `🔦 Đèn [F]: BẬT ${rangeM}m`
        : '🌑 Đèn [F]: TẮT';
      this.flashlightBadgeEl.className = telemetry.isFlashlightOn
        ? 'w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-amber-400/20 border border-amber-300/45 text-[11px] font-sans font-bold text-amber-200 whitespace-nowrap'
        : 'w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg bg-white/5 border border-white/15 text-[11px] font-sans font-semibold text-white/55 whitespace-nowrap';
    }

    // Guard always sees FPS precision reticle during gameplay; Thief sees dot when pointer-locked
    const canShowReticle = !shopOpen && !this.emoteWheel.isOpen();
    this.crosshairDotEl.classList.toggle('hidden', isGuard);
    this.fpsCrosshairEl.classList.toggle('hidden', !isGuard);
    this.crosshairEl.style.opacity =
      canShowReticle && (isGuard || telemetry.pointerLocked) ? '1' : '0';

    if (this.crosshairKick > 0) {
      this.crosshairKick = Math.max(0, this.crosshairKick - dt * 5.2);
    }
    if (isGuard) {
      const baseGap = this.guardAdsActive ? 3.5 : 6.5;
      const gapPx = (baseGap + this.crosshairKick * 6.5).toFixed(1);
      this.fpsTickTopEl.style.bottom = `${gapPx}px`;
      this.fpsTickBottomEl.style.top = `${gapPx}px`;
      this.fpsTickLeftEl.style.right = `${gapPx}px`;
      this.fpsTickRightEl.style.left = `${gapPx}px`;
    }

    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - dt);
      const maxDur = this.hitmarkerIsHeadshot ? 0.42 : 0.24;
      const op = String(Math.min(1, this.hitmarkerTimer / (maxDur * 0.55)));
      this.hitmarkerEl.style.opacity = op;
      this.hitmarkerLabelEl.style.opacity = op;
    } else if (this.hitmarkerEl.style.opacity !== '0') {
      this.hitmarkerEl.style.opacity = '0';
      this.hitmarkerLabelEl.style.opacity = '0';
    }
    if (this.lastPointerLocked !== telemetry.pointerLocked) {
      this.lastPointerLocked = telemetry.pointerLocked;
      const mouseHint = document.getElementById('hud-mouse-hint');
      if (mouseHint) {
        mouseHint.innerHTML = telemetry.pointerLocked
          ? `<kbd class="px-1.5 py-0.5 rounded bg-emerald-400/25 border border-emerald-300/40 text-emerald-200 font-semibold">Ctrl</kbd> Thoát chuột`
          : `<kbd class="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 font-semibold">Ctrl</kbd> Ghim chuột`;
      }
    }

    // 9. Stats, 6-Min Match Clock, Map Events, Gadgets & Room Quota Roster Pill
    if (phaseB?.matchState) {
      const rem = Math.max(0, Math.ceil(phaseB.matchState.remainingSec));
      const mm = String(Math.floor(rem / 60)).padStart(2, '0');
      const ss = String(rem % 60).padStart(2, '0');
      this.matchTimerEl.textContent =
        phaseB.matchState.phase === 'summary'
          ? `🏆 MVP (${rem}s)`
          : `⏱️ #${phaseB.matchState.matchNumber} ${mm}:${ss}`;
      this.matchTimerEl.className =
        phaseB.matchState.phase === 'summary'
          ? 'font-mono text-amber-300 font-black animate-pulse'
          : rem <= 30
            ? 'font-mono text-rose-400 font-black animate-pulse'
            : 'font-mono text-emerald-300 font-black';
    }

    // Bear Trap Rooted indicator
    const rootRem = telemetry.rootRemaining ?? 0;
    const isRootedNow = rootRem > 0.05;
    this.rootBannerEl.classList.toggle('hidden', !isRootedNow);
    if (isRootedNow) {
      this.rootTextEl.textContent = `DÍNH BẪY KẸP CHÂN! Khóa di chuyển (${rootRem.toFixed(1)}s)`;
    }

    // Dynamic Map Events Banner & Blood Moon vignette
    const evt = phaseB?.mapEvent;
    const isBloodMoon = evt?.kind === 'blood_moon';
    this.bloodMoonVignetteEl.style.opacity = isBloodMoon ? '1' : '0';

    if (evt && evt.kind === 'golden_durian' && evt.goldenDurian && !shopOpen) {
      const toX = evt.goldenDurian.x - telemetry.position.x;
      const toZ = evt.goldenDurian.z - telemetry.position.z;
      const dist = Math.round(Math.hypot(toX, toZ));
      const camFwdX = -Math.sin(telemetry.yaw);
      const camFwdZ = -Math.cos(telemetry.yaw);
      const camRightX = Math.cos(telemetry.yaw);
      const camRightZ = -Math.sin(telemetry.yaw);
      const angleDeg =
        (Math.atan2(toX * camRightX + toZ * camRightZ, toX * camFwdX + toZ * camFwdZ) * 180) /
        Math.PI;

      this.eventBannerEl.classList.remove('hidden');
      this.eventBannerEl.className =
        'bg-amber-950/92 border border-amber-400/85 rounded-full px-3.5 py-1 shadow-[0_0_24px_rgba(251,191,36,0.55)] flex items-center gap-2 animate-pulse';
      this.eventArrowEl.classList.remove('hidden');
      this.eventArrowEl.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
      this.eventTextEl.textContent = `🌟 SẦU RIÊNG HOÀNG KIM ($${evt.goldenDurian.value}) • ${dist}m (${evt.remainingSec}s)`;
    } else if (isBloodMoon && evt && !shopOpen) {
      this.eventBannerEl.classList.remove('hidden');
      this.eventBannerEl.className =
        'bg-rose-950/95 border border-rose-400/85 rounded-full px-3.5 py-1 shadow-[0_0_26px_rgba(225,29,72,0.65)] flex items-center gap-2 animate-pulse';
      this.eventArrowEl.classList.add('hidden');
      this.eventTextEl.textContent = `🩸 ĐÊM TRĂNG MÁU • Sói +35% tốc · Thưởng x2 (${evt.remainingSec}s)`;
    } else {
      this.eventBannerEl.classList.add('hidden');
    }

    // Golden Durian interactive claim prompt (Thief within 3.6m!)
    this.goldenClaimBoxEl.classList.toggle(
      'hidden',
      isGuard || shopOpen || !phaseB?.nearGoldenDurian
    );

    // Tactical Gadget role visibility & live cooldown labels
    this.gadgetBarEl.classList.toggle('hidden', shopOpen);
    this.gadgetBarEl.querySelectorAll<HTMLButtonElement>('[data-role-gadget]').forEach((btn) => {
      const targetRole = btn.dataset.roleGadget;
      const visible = targetRole === telemetry.role;
      btn.classList.toggle('hidden', !visible);
      if (visible && phaseB?.gadgetCooldowns) {
        const gKey = btn.dataset.gadget as TacticalGadgetKey;
        const cd = phaseB.gadgetCooldowns[gKey] ?? 0;
        const cdEl = btn.querySelector<HTMLElement>(`[data-cd-for="${gKey}"]`);
        if (cdEl) {
          cdEl.classList.toggle('hidden', cd <= 0);
          if (cd > 0) cdEl.textContent = `${cd}s`;
        }
        btn.style.opacity = cd > 0 ? '0.52' : '1';
      }
    });

    if (roster) {
      this.rosterGuardTextEl.textContent = `👮 Bảo vệ: ${roster.totalGuards} (${roster.humanGuards} Người / ${roster.botGuards} Bot)`;
      this.rosterThiefTextEl.textContent = `🥷 Trộm: ${roster.totalThieves} (${roster.humanThieves} Người / ${roster.botThieves} Bot)`;
    }

    const totalGuards = guards.length;
    this.statFpsEl.textContent = String(stats.fps);
    const fpsCls =
      stats.fps >= 65
        ? 'text-emerald-400'
        : stats.fps >= 45
          ? 'text-amber-300'
          : 'text-rose-400';
    if (this.statFpsEl.className !== fpsCls) this.statFpsEl.className = fpsCls;
    this.statCallsEl.textContent = String(stats.drawCalls);

    if (this.sessionMode === 'online') {
      const totalHumans = roster
        ? roster.humanGuards + roster.humanThieves
        : remotePlayers.filter((r) => !r.isBot).length + 1;
      const totalBots = roster
        ? roster.botGuards + roster.botThieves
        : totalGuards + remotePlayers.filter((r) => r.isBot).length;
      if (!isGuard && danger.chaseCount > 0) {
        this.statGuardsEl.textContent = `${danger.chaseCount} AI ĐUỔI`;
        this.statGuardsEl.className = 'text-rose-400 font-bold truncate';
      } else {
        this.statGuardsEl.textContent = `🌐 ${totalHumans} Người · ${totalBots} Bot`;
        this.statGuardsEl.className = 'text-emerald-300 font-bold truncate';
      }
    } else {
      this.statGuardsEl.textContent =
        danger.chaseCount > 0
          ? `${danger.chaseCount}/${totalGuards} ĐUỔI`
          : danger.alertCount > 0
            ? `${danger.alertCount}/${totalGuards} CẢNH BÁO`
            : '6 Vàng · 4 Xanh';
      this.statGuardsEl.className =
        danger.chaseCount > 0
          ? 'text-rose-400 font-bold truncate'
          : danger.alertCount > 0
            ? 'text-amber-300 font-bold truncate'
            : 'text-sky-300 truncate';
    }
    this.statPosEl.textContent = `${Math.round(telemetry.position.x)}, ${Math.round(telemetry.position.z)}`;

    // 10. Dynamic 4x4 Interwoven 2D Minimap (including Remote Players, Field-Edge Hiding Bushes, Stunned Guards & Dogs!)
    this.renderMinimap(
      telemetry,
      guards,
      dogs,
      remotePlayers,
      fieldPatches,
      hidingBushes,
      safeZoneCenter,
      safeZoneRadius,
      phaseB
    );
  }

  private worldToMapX(wx: number): number {
    return ((wx - this.worldMinX) / (this.worldMaxX - this.worldMinX)) * this.mapSize;
  }

  private worldToMapY(wz: number): number {
    return ((wz - this.worldMinZ) / (this.worldMaxZ - this.worldMinZ)) * this.mapSize;
  }

  private buildStaticMinimapCache(
    fieldPatches: FieldPatch[],
    hidingBushes: HidingBush[]
  ): HTMLCanvasElement {
    const off = document.createElement('canvas');
    off.width = this.mapSize;
    off.height = this.mapSize;
    const ctx = off.getContext('2d')!;
    const S = this.mapSize;
    const scaleX = S / (this.worldMaxX - this.worldMinX);
    const scaleY = S / (this.worldMaxZ - this.worldMinZ);

    // Dense wild dark bush background
    ctx.fillStyle = '#121d14';
    ctx.fillRect(0, 0, S, S);

    // Draw all 16 interwoven farm patches dynamically once (slightly muted so bright player/shop/target dots pop!)
    const patchStyle: Record<CropType, { fill: string; stroke: string; text: string }> = {
      corn: { fill: 'rgba(116, 82, 34, 0.62)', stroke: 'rgba(247, 201, 52, 0.75)', text: 'rgba(253, 230, 138, 0.72)' },
      sugarcane: { fill: 'rgba(62, 82, 38, 0.65)', stroke: 'rgba(166, 212, 83, 0.72)', text: 'rgba(217, 249, 157, 0.72)' },
      durian: { fill: 'rgba(32, 68, 36, 0.68)', stroke: 'rgba(82, 196, 86, 0.72)', text: 'rgba(187, 247, 208, 0.72)' },
    };

    for (const p of fieldPatches) {
      const st = patchStyle[p.type];
      const mx = this.worldToMapX(p.minX);
      const my = this.worldToMapY(p.minZ);
      const mw = (p.maxX - p.minX) * scaleX;
      const mh = (p.maxZ - p.minZ) * scaleY;

      ctx.fillStyle = st.fill;
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = p.fenced ? 1.1 : 0.65;
      ctx.strokeRect(mx, my, mw, mh);

      ctx.fillStyle = st.text;
      ctx.font = 'bold 7.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, mx + mw / 2, my + mh / 2);
    }

    // Draw Field-Edge Large Hiding Bushes (cached once!)
    for (let i = 0; i < hidingBushes.length; i++) {
      const hb = hidingBushes[i];
      const hx = this.worldToMapX(hb.x);
      const hy = this.worldToMapY(hb.z);
      ctx.beginPath();
      ctx.arc(hx, hy, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.62)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(110, 231, 183, 0.75)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    return off;
  }

  private isPointSpottedByLocal(
    tx: number,
    tz: number,
    telemetry: PlayerTelemetry,
    isHiddenInBush: boolean,
    hasLineOfSight?: (x1: number, z1: number, x2: number, z2: number) => boolean
  ): boolean {
    if (telemetry.role === 'guard' && isHiddenInBush) return false;
    const dx = tx - telemetry.position.x;
    const dz = tz - telemetry.position.z;
    const dist = Math.hypot(dx, dz);
    // Immediate close proximity around yourself (~7.5m) is always visible
    if (dist <= 7.5) return true;
    if (!telemetry.isFlashlightOn || dist > telemetry.flashlightRange) return false;

    const fwdX = -Math.sin(telemetry.yaw);
    const fwdZ = -Math.cos(telemetry.yaw);
    const dot = (dx * fwdX + dz * fwdZ) / dist;
    if (dot < Math.cos(telemetry.flashlightHalfAngle + 0.08)) return false;

    if (hasLineOfSight && !hasLineOfSight(telemetry.position.x, telemetry.position.z, tx, tz)) {
      return false;
    }
    return true;
  }

  private renderMinimap(
    telemetry: PlayerTelemetry,
    guards: NPCSnapshot[],
    dogs: DogSnapshot[],
    remotePlayers: RemotePlayerMinimapSnapshot[],
    fieldPatches: FieldPatch[],
    hidingBushes: HidingBush[],
    safeZoneCenter: { x: number; z: number },
    safeZoneRadius: number,
    phaseB?: PhaseBHudContext
  ): void {
    const ctx = this.minimapCtx;
    const S = this.mapSize;
    const scaleX = S / (this.worldMaxX - this.worldMinX);
    const now = performance.now();
    const isGuard = telemetry.role === 'guard';
    const hasLOS = phaseB?.hasLineOfSight;

    // Show "★Shop" in legend ONLY for Thieves (hidden from Guards!)
    this.minimapShopLegendEl.classList.toggle('hidden', isGuard);

    if (!this.staticMinimapCanvas) {
      this.staticMinimapCanvas = this.buildStaticMinimapCache(fieldPatches, hidingBushes);
    }
    ctx.drawImage(this.staticMinimapCanvas, 0, 0);

    // 1. Secret Thief Shop / Buyer Safe Zone: ONLY visible to Thieves (BIG + Vivid Magenta-Gold!), HIDDEN from Guards!
    if (!isGuard) {
      const sx = this.worldToMapX(safeZoneCenter.x);
      const sy = this.worldToMapY(safeZoneCenter.z);
      const sr = Math.max(9.5, safeZoneRadius * scaleX);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0055);

      ctx.beginPath();
      ctx.arc(sx, sy, sr + 1.8 + pulse * 2.2, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(232, 121, 249, ${(0.45 + pulse * 0.45).toFixed(2)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(217, 70, 239, 0.34)';
      ctx.fill();
      ctx.strokeStyle = '#f5d0fe';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Big vivid Magenta-Gold House / Shop Icon so Thieves spot it instantly!
      ctx.save();
      ctx.translate(sx, sy);
      ctx.fillStyle = '#e879f9';
      ctx.strokeStyle = '#0f081a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -6.5);
      ctx.lineTo(6.2, -1.2);
      ctx.lineTo(4.6, -1.2);
      ctx.lineTo(4.6, 5.2);
      ctx.lineTo(-4.6, 5.2);
      ctx.lineTo(-4.6, -1.2);
      ctx.lineTo(-6.2, -1.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fde047';
      ctx.fillRect(-1.8, 0.2, 3.6, 4.4);
      ctx.restore();

      ctx.fillStyle = '#fdf4ff';
      ctx.strokeStyle = '#1e0b2e';
      ctx.lineWidth = 2.4;
      ctx.font = '900 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.strokeText('SHOP', sx, sy - sr - 2);
      ctx.fillText('SHOP', sx, sy - sr - 2);
    }

    // 2. Fog-of-War Spotted Intel Tracker (ONLY show yourself + what you actually spot; keep lost targets for 2.0s!)
    const MEMORY_DURATION_MS = 2000;
    for (const entry of this.minimapMemory.values()) {
      entry.isLive = false;
    }

    // 2a. Bot Guards
    for (let i = 0; i < guards.length; i++) {
      const g = guards[i];
      if (this.isPointSpottedByLocal(g.x, g.z, telemetry, false, hasLOS)) {
        this.minimapMemory.set(`guard_${g.id}`, {
          id: `guard_${g.id}`,
          kind: 'guard',
          x: g.x,
          z: g.z,
          yaw: g.yaw,
          lastSeenAt: now,
          isLive: true,
          isStunned: g.state === 'STUNNED',
          isChasing: g.state === 'CHASE_SHOOT' || g.state === 'ALERT',
        });
      }
    }

    // 2b. Dogs / Wolves (Your own Guard Dog is always shown; other wolves only when spotted!)
    for (let i = 0; i < dogs.length; i++) {
      const d = dogs[i];
      const isOwnDog = d.id === 'local_player_dog';
      if (isOwnDog || this.isPointSpottedByLocal(d.x, d.z, telemetry, false, hasLOS)) {
        this.minimapMemory.set(`wolf_${d.id}`, {
          id: `wolf_${d.id}`,
          kind: 'wolf',
          x: d.x,
          z: d.z,
          yaw: 0,
          lastSeenAt: now,
          isLive: true,
          isStunned: d.state === 'STUNNED',
          isChasing: d.state === 'CHASE',
          isOwnDog,
        });
      }
    }

    // 2c. Remote Human Players, Bot Thieves & Decoy Clones
    for (let i = 0; i < remotePlayers.length; i++) {
      const r = remotePlayers[i];
      const key = `remote_${r.socketId}`;
      if (r.role === 'guard') {
        if (this.isPointSpottedByLocal(r.x, r.z, telemetry, false, hasLOS)) {
          this.minimapMemory.set(key, {
            id: key,
            kind: 'guard',
            x: r.x,
            z: r.z,
            yaw: r.yaw,
            lastSeenAt: now,
            isLive: true,
          });
        }
      } else {
        const spottedNow = isGuard
          ? !r.isHiddenInBush &&
            (r.isSpotted ||
              r.isHarvestingNoise ||
              this.isPointSpottedByLocal(r.x, r.z, telemetry, false, hasLOS))
          : this.isPointSpottedByLocal(r.x, r.z, telemetry, false, hasLOS);
        if (spottedNow) {
          this.minimapMemory.set(key, {
            id: key,
            kind: 'thief',
            x: r.x,
            z: r.z,
            yaw: r.yaw,
            lastSeenAt: now,
            isLive: true,
            isHarvestingNoise: r.isHarvestingNoise,
          });
        }
      }
    }

    // 2d. Prune expired (> 2.0s) entries & draw active spotted + 2-second memory dots!
    const guardConePx = NPCManager.DETECT_RANGE * scaleX;
    const guardHalfFov = NPCManager.HALF_FOV_RAD;

    for (const [id, entry] of this.minimapMemory.entries()) {
      const ageMs = now - entry.lastSeenAt;
      if (!entry.isOwnDog && ageMs > MEMORY_DURATION_MS) {
        this.minimapMemory.delete(id);
        continue;
      }

      const alpha =
        entry.isOwnDog || ageMs <= 1350
          ? 1
          : Math.max(0.18, 1 - (ageMs - 1350) / (MEMORY_DURATION_MS - 1350));
      const ex = this.worldToMapX(entry.x);
      const ey = this.worldToMapY(entry.z);

      ctx.save();
      ctx.globalAlpha = alpha;

      if (entry.kind === 'thief') {
        // THIEF (Ăn Trộm): Vivid Crimson Red dot with crisp White outline!
        if (entry.isHarvestingNoise && entry.isLive) {
          ctx.beginPath();
          ctx.arc(ex, ey, 7.2, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        if (!entry.isLive) {
          // Subtle fading memory ring showing last-seen spot (2s countdown)
          ctx.beginPath();
          ctx.arc(ex, ey, 6.4, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 68, 92, 0.78)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([2, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.beginPath();
        ctx.arc(ex, ey, 4.3, 0, Math.PI * 2);
        ctx.fillStyle = '#ff2244';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (entry.kind === 'guard') {
        // GUARD (Bảo Vệ): Vivid Electric Sky Blue dot with crisp White outline!
        if (entry.isLive && !entry.isStunned) {
          const heading = Math.atan2(Math.cos(entry.yaw), Math.sin(entry.yaw));
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.arc(ex, ey, guardConePx, heading - guardHalfFov, heading + guardHalfFov);
          ctx.closePath();
          ctx.fillStyle = entry.isChasing
            ? 'rgba(56, 189, 248, 0.36)'
            : 'rgba(14, 165, 233, 0.22)';
          ctx.fill();
        }
        if (entry.isStunned) {
          ctx.beginPath();
          ctx.arc(ex, ey, 6.2, 0, Math.PI * 2);
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else if (!entry.isLive) {
          ctx.beginPath();
          ctx.arc(ex, ey, 6.4, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([2, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.beginPath();
        ctx.arc(ex, ey, 4.3, 0, Math.PI * 2);
        ctx.fillStyle = entry.isStunned ? '#fde047' : '#00b4ff';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        // WOLF / GUARD DOG (Sói): Vivid Orange diamond (Cyan if your own pet dog!)
        if (entry.isStunned) {
          ctx.beginPath();
          ctx.arc(ex, ey, 5.4, 0, Math.PI * 2);
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        } else if (entry.isOwnDog) {
          ctx.beginPath();
          ctx.arc(ex, ey, 5.8, 0, Math.PI * 2);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.translate(ex, ey);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = entry.isStunned
          ? '#fde047'
          : entry.isOwnDog
            ? '#38bdf8'
            : '#f97316';
        ctx.fillRect(-2.8, -2.8, 5.6, 5.6);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(-2.8, -2.8, 5.6, 5.6);
      }

      ctx.restore();
    }

    // 3. Tactical Overlays: Smoke Clouds, Bear Traps (Guard), Golden Durian Beacon, Whistle/Trap Marks!
    if (phaseB?.smokes) {
      for (const sm of phaseB.smokes) {
        const sx = this.worldToMapX(sm.x);
        const sy = this.worldToMapY(sm.z);
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(4, sm.radius * scaleX), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.fill();
      }
    }
    if (isGuard && phaseB?.traps) {
      for (const tr of phaseB.traps) {
        const tx = this.worldToMapX(tr.x);
        const ty = this.worldToMapY(tr.z);
        ctx.beginPath();
        ctx.arc(tx, ty, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    if (phaseB?.mapEvent?.kind === 'golden_durian' && phaseB.mapEvent.goldenDurian) {
      const gx = this.worldToMapX(phaseB.mapEvent.goldenDurian.x);
      const gy = this.worldToMapY(phaseB.mapEvent.goldenDurian.z);
      ctx.beginPath();
      ctx.arc(gx, gy, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(gx, gy, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#fef08a';
      ctx.fill();
    }
    if (isGuard && phaseB?.whistleMarks) {
      for (const wm of phaseB.whistleMarks) {
        const wx = this.worldToMapX(wm.x);
        const wy = this.worldToMapY(wm.z);
        ctx.beginPath();
        ctx.arc(wx, wy, 7.5, 0, Math.PI * 2);
        ctx.strokeStyle = wm.reason === 'trap' ? '#f43f5e' : '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(wx, wy, 4.0, 0, Math.PI * 2);
        ctx.fillStyle = '#ff2244';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // 4. Local Player Flashlight Beam Preview + LARGE HIGH-CONTRAST SELF MARKER!
    const px = this.worldToMapX(telemetry.position.x);
    const py = this.worldToMapY(telemetry.position.z);
    const camFwdX = -Math.sin(telemetry.yaw);
    const camFwdZ = -Math.cos(telemetry.yaw);
    const playerHeading = Math.atan2(camFwdZ, camFwdX);

    if (telemetry.isFlashlightOn) {
      const pBeamPx = telemetry.flashlightRange * scaleX;
      const pHalfFov = telemetry.flashlightHalfAngle;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, pBeamPx, playerHeading - pHalfFov, playerHeading + pHalfFov);
      ctx.closePath();
      ctx.fillStyle = isGuard
        ? 'rgba(125, 211, 252, 0.24)'
        : 'rgba(255, 248, 210, 0.18)';
      ctx.fill();
    }

    // Pulsing bright Neon-Lime halo around YOUR position so you spot yourself immediately!
    const selfPulse = 0.5 + 0.5 * Math.sin(now * 0.0075);
    ctx.beginPath();
    ctx.arc(px, py, 8.2 + selfPulse * 3.0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(74, 222, 128, ${(0.55 + selfPulse * 0.45).toFixed(2)})`;
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Large High-Contrast Neon-Lime Directional Arrow with bold Black outline & White core
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(playerHeading);
    ctx.beginPath();
    ctx.moveTo(9.4, 0);
    ctx.lineTo(-6.2, -5.8);
    ctx.lineTo(-3.4, 0);
    ctx.lineTo(-6.2, 5.8);
    ctx.closePath();
    ctx.fillStyle = '#4ade80';
    ctx.fill();
    ctx.strokeStyle = '#050a08';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0.4, 0, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }
}
