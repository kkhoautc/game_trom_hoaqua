import './style.css';
import * as THREE from 'three';
import { AudioSynth } from './game/AudioSynth';
import { Engine } from './game/Engine';
import { GameState } from './game/GameState';
import { NPCManager, type PlayerStealthInput } from './game/NPCManager';
import { OfflineThiefBotManager } from './game/OfflineThiefBotManager';
import { OnlineBotManager } from './game/OnlineBotManager';
import { Player, type GuardAimHitInfo, type GuardAimResolution } from './game/Player';
import { PlayerDogManager } from './game/PlayerDogManager';
import { RemotePlayerManager } from './game/RemotePlayerManager';
import { TacticalManager } from './game/TacticalManager';
import { WorldBuilder } from './game/WorldBuilder';
import { ApiClient, type GuardProfile } from './network/ApiClient';
import { SocketClient } from './network/SocketClient';
import type {
  DetectionReason,
  EmotePresetId,
  GuardSensorAlert,
  MapEventState,
  MatchStateSnapshot,
  RoomRoster,
  TacticalGadgetKey,
  TacticalWorldSnapshot,
} from './types';
import { AuthOverlay, type OnlineSessionSelection } from './ui/AuthOverlay';
import { GuideModal } from './ui/GuideModal';
import { HUD } from './ui/HUD';
import { LeaderboardModal } from './ui/LeaderboardModal';
import { MatchSummaryModal } from './ui/MatchSummaryModal';
import { PauseMenuModal } from './ui/PauseMenuModal';
import { ShopModal } from './ui/ShopModal';
import { TouchControls } from './ui/TouchControls';

const MATCH_DURATION_SEC = 420; // 7 minutes per match (money & items reset each new match!)

const OFFLINE_EMOTE_TEXT: Record<EmotePresetId, { text: string; danceSec: number }> = {
  mercy: { text: '😱 Tha em anh ơi!!', danceSec: 0 },
  taunt: { text: '😜 Lêu lêu bắt được không!', danceSec: 1.6 },
  bark: { text: '🐺 Gâu gâu! Chạy đi!', danceSec: 0 },
  durian: { text: '🍈 Sầu riêng của tao!', danceSec: 1.2 },
  halt: { text: '🚨 Đứng lại tên trộm kia!', danceSec: 0 },
  dance: { text: '💃 Nhảy múa trêu ngươi!', danceSec: 2.4 },
};

const OFFLINE_DEFAULT_ROSTER: RoomRoster = {
  targetGuards: 10,
  humanGuards: 0,
  botGuards: 10,
  totalGuards: 10,
  targetThieves: 5,
  humanThieves: 1,
  botThieves: 4,
  totalThieves: 5,
};

function mergeGuardSensors(a: GuardSensorAlert, b: GuardSensorAlert): GuardSensorAlert {
  if (!a.active) return b;
  if (!b.active) return a;
  return a.distance <= b.distance ? a : b;
}

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const hudRoot = document.getElementById('hud-root');

  if (!canvasContainer || !hudRoot) {
    throw new Error('Missing #canvas-container or #hud-root in index.html');
  }

  // 1. Initialize Web Audio Synthesizer (Zero External Audio Files)
  const audio = new AudioSynth();

  // 2. Initialize 3D Night Engine (#020408 pitch-black night, dynamic fog matched to flashlight range)
  const engine = new Engine(canvasContainer);

  // 3. Build interwoven dense-bush 4x4 farm world (rebuilt deterministically with server mapSeed when Online)
  const world = new WorldBuilder(engine.scene);
  world.build();

  let gameStarted = false;
  let isOnlineConnected = false;
  let onlineSession: OnlineSessionSelection | null = null;
  let activeGuardProfile: GuardProfile | null = null;
  let currentRoster: RoomRoster | null = OFFLINE_DEFAULT_ROSTER;
  let currentRoomCode = '';
  let currentRoomIsPrivate = false;
  let currentUserIsGuest = false;
  let lastDamageSource = 'Trúng đạn!';

  // Phase B: 10-Minute Match Loop + Dynamic Map Events + Tactical World State (Match-Only Economy!)
  let currentMatchState: MatchStateSnapshot = {
    matchNumber: 1,
    phase: 'playing',
    remainingSec: MATCH_DURATION_SEC,
    durationSec: MATCH_DURATION_SEC,
  };
  let currentMapEvent: MapEventState = {
    kind: 'none',
    remainingSec: 0,
    rewardMultiplier: 1,
    wolfSpeedMultiplier: 1,
    goldenDurian: null,
  };
  let latestTacticalSnapshot: TacticalWorldSnapshot = {
    baits: [],
    smokes: [],
    clones: [],
    traps: [],
    whistleMarks: [],
  };
  let offlineMatchSec = MATCH_DURATION_SEC;
  let offlineEventCooldown = 75;
  let offlineEventToggle: 'golden_durian' | 'blood_moon' = 'golden_durian';
  let offlineEarnedInMatch = 0;
  let offlineCropsInMatch = 0;
  let offlineDuriansInMatch = 0;

  let player!: Player;
  let npcManager!: NPCManager;
  let onlineBotManager!: OnlineBotManager;
  let offlineThiefBotManager!: OfflineThiefBotManager;
  let remotePlayerManager!: RemotePlayerManager;
  let playerDogManager!: PlayerDogManager;
  let tacticalManager!: TacticalManager;
  let socketClient!: SocketClient;
  let shopModal!: ShopModal;
  let leaderboardModal!: LeaderboardModal;
  let matchSummaryModal!: MatchSummaryModal;
  let pauseMenuModal!: PauseMenuModal;
  let guideModal!: GuideModal;
  let hud!: HUD;
  let touchControls!: TouchControls;
  let authOverlay!: AuthOverlay;
  const apiClient = new ApiClient();

  const exitMatchToLobby = (notice?: string) => {
    player.exitPointerLock();
    hud.setEmoteMenuOpen(false);
    hud.setGameplayVisible(false);
    pauseMenuModal.close();
    shopModal.close();
    leaderboardModal.close();
    matchSummaryModal.hide();
    gameStarted = false;
    isOnlineConnected = false;
    currentRoomCode = '';
    currentRoomIsPrivate = false;
    player.setInputEnabled(false);
    socketClient.leaveRoom();
    remotePlayerManager.clearAll();
    playerDogManager.clearAll();
    onlineBotManager.clearAll();
    offlineThiefBotManager.setEnabled(false);
    tacticalManager.clearAll();
    engine.setBloodMoonMode(false);
    currentRoster = null;
    void authOverlay.refreshAndShowRoleSelect(notice);
  };

  const copyRoomInviteLink = async () => {
    if (!currentRoomCode) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(currentRoomCode)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const tmp = document.createElement('textarea');
        tmp.value = shareUrl;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        tmp.remove();
      }
      audio.playCashRegister();
      hud.pushToast(
        `🔗 Đã copy link mời Phòng ${currentRoomCode}! Gửi ngay cho bạn bè để vào chung.`,
        'crop'
      );
    } catch {
      hud.pushToast(`🔗 Mã phòng của bạn: ${currentRoomCode} (${shareUrl})`, 'info');
    }
  };

  const tryOpenShop = () => {
    if (!gameStarted) return;
    if (shopModal.isOpen()) {
      shopModal.close();
      return;
    }
    if (player.role === 'guard') {
      if (player.isStunned()) {
        audio.playError();
        hud.pushToast('💫 Đang bị đánh choáng — không thể mở cửa hàng!', 'danger');
        return;
      }
      shopModal.open();
      return;
    }
    if (!world.isInSafeZone(player.position.x, player.position.z)) {
      audio.playError();
      hud.pushToast('Hãy lại gần Người Thu Mua (đèn vàng) để giao dịch!', 'info');
      return;
    }
    shopModal.open();
  };

  const applyMapEventVisuals = (nextEvent: MapEventState, notify = true) => {
    const prevKind = currentMapEvent.kind;
    currentMapEvent = nextEvent;
    tacticalManager.setMapEventState(nextEvent);
    engine.setBloodMoonMode(nextEvent.kind === 'blood_moon');

    if (notify && prevKind !== nextEvent.kind) {
      if (nextEvent.kind === 'golden_durian' && nextEvent.goldenDurian) {
        audio.playGoldenDurianChime();
        hud.pushToast(
          `🌟 SỰ KIỆN: SẦU RIÊNG HOÀNG KIM ($${nextEvent.goldenDurian.value}) vừa mọc giữa bản đồ — Cả 2 phe mau tranh giành!`,
          'crop'
        );
      } else if (nextEvent.kind === 'blood_moon') {
        audio.playBloodMoonHowl();
        hud.pushToast(
          '🩸 SỰ KIỆN: ĐÊM TRĂNG MÁU (60s)! Sói chạy nhanh +35% — Tiền thưởng bán nông sản & bắt trộm X2!',
          'danger'
        );
      }
    }
  };

  const triggerTacticalGadget = async (gadget: TacticalGadgetKey) => {
    if (!gameStarted || shopModal.isOpen() || authOverlay.isOpen()) return;
    const dir = player.getAimForwardXZ();

    if (isOnlineConnected) {
      const res = await socketClient.useTacticalGadget(gadget, dir.x, dir.z);
      if (!res.ok) {
        audio.playError();
        if (res.error) hud.pushToast(res.error, 'danger');
        return;
      }
      if (res.cooldownSec) {
        tacticalManager.setLocalCooldown(gadget, res.cooldownSec);
      }
    } else {
      const res = tacticalManager.triggerOfflineGadget(
        gadget,
        player.position,
        dir.x,
        dir.z,
        player.getCharacterModel()
      );
      if (!res.ok) {
        audio.playError();
        if (res.error) hud.pushToast(res.error, 'danger');
        return;
      }
    }

    if (gadget === 'bait') {
      audio.playHarvest();
      hud.pushToast('🥩 Đã ném Mồi Thịt! Sói trong 22m sẽ bị đánh lạc hướng 4 giây!', 'crop');
    } else if (gadget === 'smoke') {
      audio.playSmokePoof();
      hud.pushToast('💨 Đã tung Bom Khói! Đứng trong khói để che đèn pin Bảo Vệ!', 'info');
    } else if (gadget === 'clone') {
      audio.playSmokePoof();
      hud.pushToast('🪞 Đã tạo Phân Thân chạy đánh lạc hướng Bảo Vệ & Sói (7s)!', 'crop');
    } else if (gadget === 'trap') {
      audio.playTrapSnap();
      hud.pushToast('🪤 Đã đặt Bẫy Kẹp Chân ẩn! Trộm giẫm phải sẽ bị khóa chân 2.5s!', 'info');
    } else if (gadget === 'whistle') {
      audio.playAlarmWhistle();
    }
  };

  const triggerEmote = (emoteId: EmotePresetId) => {
    if (!gameStarted) return;
    if (isOnlineConnected) {
      socketClient.sendEmote(emoteId);
      return;
    }
    const preset = OFFLINE_EMOTE_TEXT[emoteId];
    audio.playEmoteSound(emoteId);
    if (preset.danceSec > 0) player.triggerDance(preset.danceSec);
    tacticalManager.spawnEmoteBubble(
      {
        senderSocketId: 'local',
        senderName: 'Bạn',
        role: player.role,
        emoteId,
        text: preset.text,
        x: player.position.x,
        z: player.position.z,
        danceSec: preset.danceSec,
      },
      true
    );
  };

  const tryClaimGoldenDurian = async (): Promise<boolean> => {
    if (!gameStarted || player.role !== 'thief') return false;
    if (!tacticalManager.isNearGoldenDurian(player.position)) return false;

    if (isOnlineConnected) {
      const res = await socketClient.claimGoldenDurian();
      if (res.ok && res.profile) {
        gameState.applyCloudThiefProfile(res.profile);
        audio.playGoldenDurianChime();
        audio.playCashRegister();
        hud.pushToast(
          `🌟 BẠN ĐÃ GIẬT ĐƯỢC SẦU RIÊNG HOÀNG KIM! +$${res.reward ?? 150}!`,
          'crop'
        );
        return true;
      }
      if (res.error) hud.pushToast(res.error, 'danger');
      return false;
    }

    const reward = Math.round(150 * currentMapEvent.rewardMultiplier);
    gameState.money += reward;
    offlineEarnedInMatch += reward;
    offlineDuriansInMatch += 1;
    offlineCropsInMatch += 1;
    audio.playGoldenDurianChime();
    audio.playCashRegister();
    hud.pushToast(`🌟 BẠN ĐÃ GIẬT ĐƯỢC SẦU RIÊNG HOÀNG KIM! +$${reward}!`, 'crop');
    applyMapEventVisuals(
      { kind: 'none', remainingSec: 0, rewardMultiplier: 1, wolfSpeedMultiplier: 1, goldenDurian: null },
      false
    );
    offlineEventCooldown = 120;
    return true;
  };

  // 4. Initialize HUD (Dynamic 4x4 Minimap 2D, Guard/Thief Role UI, Sensor Alerts, Stun Overlay)
  hud = new HUD(
    hudRoot,
    {
      onToggleMute: () => audio.toggleMute(),
      onOpenShop: () => tryOpenShop(),
      onStartGame: () => {
        audio.unlock();
        gameStarted = true;
        hud.setGameplayVisible(true);
        player.setInputEnabled(true);
        hud.pushToast(
          'Bạn đang ở giữa Rừng Ngô! Hái Ngô rồi tìm ánh đèn vàng Người Thu Mua.',
          'info'
        );
      },
      onEquipWeapon: (weapon) => {
        if (!gameStarted || shopModal.isOpen() || player.role !== 'thief') return;
        player.switchWeapon(weapon);
      },
      onTriggerAttack: () => {
        if (!gameStarted || shopModal.isOpen()) return;
        player.triggerPrimaryAction();
      },
      onGuardReload: () => {
        if (!gameStarted || shopModal.isOpen()) return;
        player.triggerGuardReload(true);
      },
      onSwitchRole: () => {
        exitMatchToLobby();
      },
      onOpenPauseMenu: () => {
        if (gameStarted && !authOverlay.isOpen()) {
          pauseMenuModal.open();
        }
      },
      onShareRoom: () => {
        void copyRoomInviteLink();
      },
      onUpgradeGuest: () => {
        if (!currentUserIsGuest || !isOnlineConnected) return;
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        hud.setEmoteMenuOpen(false);
        shopModal.close();
        player.setInputEnabled(false);
        authOverlay.showUpgradeGuest(true);
      },
      onToggleTouchControls: () => {
        const nowOn = touchControls.toggleEnabled();
        hud.pushToast(
          nowOn ? '📱 Đã bật phím cảm ứng (Joystick Mobile)' : '⌨️ Đã tắt phím cảm ứng',
          'info'
        );
        return nowOn;
      },
      onUseGadget: (gadget) => {
        void triggerTacticalGadget(gadget);
      },
      onSendEmote: (emoteId) => {
        triggerEmote(emoteId);
      },
      onEmoteWheelOpenChange: (isOpen) => {
        player?.setCameraMousePaused(isOpen);
      },
      onClaimGoldenDurian: () => {
        void tryClaimGoldenDurian();
      },
      onOpenLeaderboard: () => {
        hud.setEmoteMenuOpen(false);
        player.exitPointerLock();
        leaderboardModal.open(player.role);
      },
    },
    audio.isMuted()
  );
  hud.hideStartScreen();
  hud.setGameplayVisible(false);

  leaderboardModal = new LeaderboardModal(hudRoot, apiClient, {
    onOpenChange: (isOpen) => {
      if (
        gameStarted &&
        !authOverlay.isOpen() &&
        !shopModal.isOpen() &&
        !pauseMenuModal.isOpen() &&
        !guideModal.isOpen()
      ) {
        player.setInputEnabled(!isOpen);
      }
    },
  });
  matchSummaryModal = new MatchSummaryModal(hudRoot, {
    onOpenLeaderboard: () => leaderboardModal.open(player.role),
  });
  pauseMenuModal = new PauseMenuModal(hudRoot, audio, {
    onOpenChange: (isOpen) => {
      if (isOpen) {
        hud.setEmoteMenuOpen(false);
        player.exitPointerLock();
      }
      if (
        gameStarted &&
        !authOverlay.isOpen() &&
        !shopModal.isOpen() &&
        !leaderboardModal.isOpen() &&
        !guideModal.isOpen()
      ) {
        player.setInputEnabled(!isOpen);
      }
    },
    onAudioChanged: (muted) => {
      hud.setMutedVisual(muted);
    },
    onOpenGuide: () => {
      guideModal.open(false);
    },
    onOpenLeaderboard: () => {
      leaderboardModal.open(player.role);
    },
    onToggleTouchControls: () => {
      const nowOn = touchControls.toggleEnabled();
      hud.pushToast(
        nowOn ? '📱 Đã bật phím cảm ứng (Joystick Mobile)' : '⌨️ Đã tắt phím cảm ứng',
        'info'
      );
      return nowOn;
    },
    getGraphicsQuality: () => engine.getGraphicsQuality(),
    onToggleGraphicsQuality: () => {
      const next = engine.toggleGraphicsQuality();
      hud.pushToast(
        next === 'ultra'
          ? '✨ Đã bật Đồ họa Cực Nét (ULTRA: HDR Bloom, Retina 2x, Bóng 2048px)'
          : '⚡ Đã chuyển Đồ họa Tiêu Chuẩn (Tối ưu cho máy yếu)',
        'info'
      );
      return next;
    },
    onExitMatch: () => {
      exitMatchToLobby('Đã thoát trận về sảnh chờ.');
    },
  });
  guideModal = new GuideModal(hudRoot, {
    onOpenChange: (isOpen) => {
      if (isOpen && gameStarted) {
        player.exitPointerLock();
      }
      if (
        gameStarted &&
        !authOverlay.isOpen() &&
        !shopModal.isOpen() &&
        !leaderboardModal.isOpen() &&
        !pauseMenuModal.isOpen()
      ) {
        player.setInputEnabled(!isOpen);
      }
    },
  });

  // 4b. Mobile Multi-Touch Virtual Joystick & Action Buttons
  touchControls = new TouchControls(hudRoot, {
    onMove: (right, forward) => {
      player.setVirtualMove(right, forward);
    },
    onSprintChange: (sprinting) => {
      player.setVirtualSprint(sprinting);
    },
    onCameraOrbit: (dx, dy) => {
      player.addCameraOrbitDelta(dx, dy);
    },
    onJump: () => {
      player.triggerJump();
    },
    onFlashlightToggle: () => {
      player.toggleFlashlight();
    },
    onInteractPress: () => {
      if (player.role === 'thief' && tacticalManager.isNearGoldenDurian(player.position)) {
        void tryClaimGoldenDurian();
        return;
      }
      player.setVirtualHarvestHeld(true);
      player.triggerInteractOrHarvest();
    },
    onInteractRelease: () => {
      player.setVirtualHarvestHeld(false);
    },
    onPrimaryAction: () => {
      player.triggerPrimaryAction();
    },
    onOpenShop: () => {
      tryOpenShop();
    },
    onCycleWeapon: () => {
      if (player.role !== 'thief') return;
      const next = gameState.equippedWeapon === 'knife' ? 'stick' : 'knife';
      player.switchWeapon(next);
    },
  });
  hud.setTouchToggleVisual(touchControls.isEnabled());

  // 5. Initialize GameState (Thief HP, Stamina, Money, Backpack, Upgrades, Offline localStorage / Online Cloud)
  const gameState = new GameState({
    onDamage: (applied) => {
      audio.playPlayerHit();
      hud.triggerDamageFlash(applied, lastDamageSource);
    },
    onDeath: (summary) => {
      shopModal.close();
      player.respawnAtSafeZone();
      if (!isOnlineConnected) {
        npcManager.resetAllAfterPlayerDeath();
      }
      gameState.isBeingChased = false;
      hud.notifyDeathRespawn(summary);
    },
    onCropCollected: (type, amount) => {
      audio.playHarvest();
      hud.notifyCropCollected(type, amount);
      if (!isOnlineConnected) {
        offlineCropsInMatch += amount;
        if (type === 'durian') offlineDuriansInMatch += amount;
      }
    },
    onSold: (earned) => {
      if (!isOnlineConnected) {
        offlineEarnedInMatch += earned;
      }
    },
  });

  // 6. Initialize Dual-Mode ShopModal (Thief Shop + Guard Shop — Match-Only Economy!)
  shopModal = new ShopModal(hudRoot, gameState, audio, {
    onOpenChange: (isOpen) => {
      if (isOpen) hud.setEmoteMenuOpen(false);
      player.setInputEnabled(gameStarted && !isOpen);
    },
    onNotice: (msg, kind) => {
      hud.pushToast(msg, kind);
    },
    onBlockedByChase: (msg) => {
      hud.showShopBlockedWarning(msg);
    },
    onOnlineThiefSell: async (cropType) => {
      const res = await socketClient.thiefSell(cropType);
      if (res.ok && res.profile && res.inventory) {
        gameState.applyCloudThiefProfile(res.profile);
        gameState.setInventory(res.inventory);
      }
      return res;
    },
    onOnlineThiefBuyTool: async (tool) => {
      const res = await socketClient.thiefBuyTool(tool);
      if (res.ok && res.profile) {
        gameState.applyCloudThiefProfile(res.profile);
        player.syncEquippedWeaponMesh();
      }
      return res;
    },
    onOnlineThiefBuyUpgrade: async (key) => {
      const res = await socketClient.thiefBuyUpgrade(key);
      if (res.ok && res.profile) {
        gameState.applyCloudThiefProfile(res.profile);
      }
      return res;
    },
    onOnlineGuardBuy: async (item) => {
      const res = await socketClient.guardBuy(item);
      if (res.ok && res.profile) {
        activeGuardProfile = res.profile;
        hud.updateGuardProfile(res.profile);
        shopModal.updateGuardProfile(res.profile);
        player.updateGuardUpgrades(res.profile.upgrades);
        engine.setNightVisibilityRange(player.flashlightRange);
        playerDogManager.configureLocalDog(
          res.profile.upgrades.hasDog,
          res.profile.upgrades.dogLevel,
          onlineSession?.user.username ?? 'Bảo Vệ',
          player.position,
          player.getCharacterYaw()
        );
      }
      return res;
    },
  });

  const guardAimOutVec = new THREE.Vector3();

  /**
   * Resolves the EXACT 3D point & hit target under the Guard's center FPS crosshair ray
   * (zero parallax + lag-compensated hitscan lock on visible Thief heads, torsos & decoy clones).
   */
  const resolveGuardAim = (
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    minCameraT: number
  ): GuardAimResolution => {
    let bestT = 76;
    let bestHit: GuardAimHitInfo | undefined;

    const raySphereT = (cx: number, cy: number, cz: number, r: number): number | null => {
      const ocx = rayOrigin.x - cx;
      const ocy = rayOrigin.y - cy;
      const ocz = rayOrigin.z - cz;
      const b = ocx * rayDir.x + ocy * rayDir.y + ocz * rayDir.z;
      const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
      const disc = b * b - c;
      if (disc < 0) return null;
      const sqrtD = Math.sqrt(disc);
      let tHit = -b - sqrtD;
      if (tHit < minCameraT) {
        tHit = -b + sqrtD;
      }
      return tHit >= minCameraT ? tHit : null;
    };

    const testHumanoid = (
      id: string,
      kind: 'human' | 'bot' | 'clone',
      x: number,
      y: number,
      z: number
    ) => {
      if (!world.hasLineOfSight(player.position.x, player.position.z, x, z)) return;

      // Head sphere (matches server Head hitbox) + Upper & lower body spheres
      const tHead = raySphereT(x, y + 1.56, z, 0.48);
      const tChest = raySphereT(x, y + 1.02, z, 0.58);
      const tLegs = raySphereT(x, y + 0.48, z, 0.52);

      let tBody: number | null = null;
      if (tChest !== null) tBody = tChest;
      if (tLegs !== null && (tBody === null || tLegs < tBody)) tBody = tLegs;

      // Prioritize Headshot cleanly when aiming at the head (even at slight downward pitch!)
      if (tHead !== null && (tBody === null || tHead <= tBody + 0.35)) {
        if (tHead < bestT) {
          bestT = tHead;
          bestHit = { targetId: id, targetKind: kind, isHeadshot: kind !== 'clone' };
        }
        return;
      }
      if (tBody !== null && tBody < bestT) {
        bestT = tBody;
        bestHit = { targetId: id, targetKind: kind, isHeadshot: false };
      }
    };

    if (isOnlineConnected) {
      const humanThieves = remotePlayerManager.getRemoteThiefTargets();
      for (let i = 0; i < humanThieves.length; i++) {
        const t = humanThieves[i];
        if (t.isHiddenInBush) continue;
        testHumanoid(t.socketId, 'human', t.x, t.y, t.z);
      }
      const botThieves = onlineBotManager.getBotThiefTargets();
      for (let i = 0; i < botThieves.length; i++) {
        const t = botThieves[i];
        if (t.isHiddenInBush) continue;
        testHumanoid(t.socketId, 'bot', t.x, t.y, t.z);
      }
    }
    const clones = tacticalManager.getCloneAimTargets();
    for (let i = 0; i < clones.length; i++) {
      const cl = clones[i];
      testHumanoid(cl.id, 'clone', cl.x, cl.y, cl.z);
    }

    // Fallback ground plane intersection if aiming downward with no thief under crosshair
    if (!bestHit && rayDir.y < -0.005) {
      const tGround = -rayOrigin.y / rayDir.y;
      if (tGround > minCameraT + 0.5 && tGround < bestT) {
        bestT = tGround;
      }
    }

    return {
      point: guardAimOutVec.copy(rayOrigin).addScaledVector(rayDir, bestT),
      hitTarget: bestHit,
    };
  };

  // 7. Spawn Low-Poly 3rd-person / Guard FPS Player (Thief or Playable Guard)
  player = new Player(
    engine.scene,
    engine.camera,
    engine.renderer.domElement,
    world,
    gameState,
    {
      resolveGuardAim,
      onFootstep: (isSprinting) => {
        audio.playFootstep(isSprinting);
      },
      onShopInteract: () => {
        tryOpenShop();
      },
      onFlashlightToggle: (isOn) => {
        audio.playFlashlightClick(isOn);
      },
      onJump: () => {
        audio.playJump();
      },
      onHarvestRustle: () => {
        audio.playHarvestRustle();
      },
      onHarvestBlocked: (message) => {
        audio.playError();
        hud.pushToast(message, 'danger');
      },
      onCropHarvested: (cropId, cropType) => {
        if (isOnlineConnected) {
          socketClient.emitCropHarvest(cropId, cropType);
        }
      },
      onWeaponSwitch: (weapon) => {
        audio.playWeaponEquip();
        if (isOnlineConnected && (weapon === 'knife' || weapon === 'stick')) {
          socketClient.emitThiefEquip(weapon);
        }
        if (weapon === 'knife') {
          hud.pushToast(
            '🔪 Đã cầm Dao [1] — Bấm Q / Click choáng Chó hoặc Bảo vệ!',
            'info'
          );
        } else if (weapon === 'stick') {
          hud.pushToast(
            '🪵 Đã cầm Gậy [2] — Bấm Q / Click choáng tầm xa Chó hoặc Bảo vệ!',
            'info'
          );
        }
      },
      onMeleeAttack: (origin, forwardDir, range, stunDuration, knockback, weapon) => {
        audio.playWeaponSwing(weapon);

        // PvP & Server Bot Melee (Online): stuns human Guards, human Wolves, Bot Cow Guards & Bot Wolves!
        if (isOnlineConnected) {
          socketClient.emitMelee(
            { x: origin.x, y: origin.y, z: origin.z },
            { x: forwardDir.x, z: forwardDir.z },
            weapon
          );
          return;
        }

        // Offline AI NPC Melee (10 Cow Guards + 4 Wolves)
        const res = npcManager.handlePlayerMeleeAttack(
          origin,
          forwardDir,
          range,
          stunDuration,
          knockback
        );
        if (res.guardHitCount > 0 && res.dogHitCount > 0) {
          audio.playGuardStunned();
          audio.playDogStunned();
          hud.pushToast(
            `💫 Đã đánh choáng Bảo vệ AI (${res.guardStunDuration}s) & Chó AI (${res.dogStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        } else if (res.guardHitCount > 0) {
          audio.playGuardStunned();
          hud.pushToast(
            `💫 Đã đánh choáng Bảo vệ AI (${res.guardStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        } else if (res.dogHitCount > 0) {
          audio.playDogStunned();
          hud.pushToast(
            `💫 Đã đánh choáng chó bảo vệ AI (${res.dogStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        }
      },
      onGuardShoot: (origin, dir, speed, aimHit) => {
        audio.playFpsRifleShot();
        hud.triggerFpsCrosshairKick();
        if (isOnlineConnected) {
          socketClient.emitShoot(origin, dir, speed, aimHit);
        }
      },
      onGuardReloadStart: () => {
        audio.playReloadStart();
        if (isOnlineConnected) {
          socketClient.emitReload();
        }
      },
      onGuardReloadComplete: () => {
        audio.playReloadComplete();
      },
      onPointerLockChange: (locked, byBrowserEscape) => {
        if (!gameStarted) return;
        if (
          !locked &&
          byBrowserEscape &&
          !authOverlay.isOpen() &&
          !shopModal.isOpen() &&
          !leaderboardModal.isOpen() &&
          !pauseMenuModal.isOpen() &&
          !hud.isEmoteMenuOpen() &&
          !guideModal.isOpen()
        ) {
          pauseMenuModal.open();
          return;
        }
        hud.pushToast(
          locked
            ? '🔒 Đã ghim chuột — Bấm [Ctrl] lần nữa để thoát chuột'
            : '🔓 Đã thoát chuột — Bấm [Ctrl] để ghim lại',
          'info'
        );
      },
    }
  );
  player.setInputEnabled(false);

  // 8. Spawn AI Guards & Companion Dogs (Full 24 Offline -> Hybrid 4 / 2 / 0 Online)
  npcManager = new NPCManager(engine.scene, world, {
    onGuardAlert: (_guardId, reason) => {
      audio.playDogBarkAlert();
      hud.triggerDogBarkAlert(reason);
    },
    onGuardShoot: () => {
      audio.playGunshot();
    },
    onPlayerHit: (rawDamage) => {
      lastDamageSource = 'Trúng đạn AI!';
      gameState.takeDamage(rawDamage);
    },
    onDogAlert: (_dogId, reason) => {
      audio.playDogBarkAlert();
      hud.triggerDogBarkAlert(reason);
    },
    onDogBite: (rawDamage) => {
      audio.playDogBarkAlert();
      lastDamageSource = 'Bị chó AI cắn!';
      gameState.takeDamage(rawDamage);
    },
  });

  // 8b. Remote Players + Player-Owned Wolves + Server Online Bots + Offline Pro Bot Thieves + Tactical 3D
  remotePlayerManager = new RemotePlayerManager(engine.scene, world);
  onlineBotManager = new OnlineBotManager(engine.scene, world);
  tacticalManager = new TacticalManager(engine.scene, world);
  offlineThiefBotManager = new OfflineThiefBotManager(engine.scene, world, {
    onBotMeleeAttack: (origin, forwardDir, range, wolfStunSec, knockback) => {
      const res = npcManager.handlePlayerMeleeAttack(
        origin,
        forwardDir,
        range,
        wolfStunSec,
        knockback
      );
      const distToPlayer = Math.hypot(origin.x - player.position.x, origin.z - player.position.z);
      if (distToPlayer <= 36) {
        if (res.dogHitCount > 0) audio.playDogStunned();
        if (res.guardHitCount > 0) audio.playGuardStunned();
      }
    },
    onBotUseGadget: (gadget, x, z, dirX, dirZ, ownerName, modelFile) => {
      tacticalManager.spawnOfflineBotGadget(gadget, x, z, dirX, dirZ, ownerName, modelFile);
      const distToPlayer = Math.hypot(x - player.position.x, z - player.position.z);
      if (distToPlayer <= 36) {
        if (gadget === 'smoke' || gadget === 'clone') audio.playSmokePoof();
      }
    },
  });
  playerDogManager = new PlayerDogManager(engine.scene, world, {
    onLocalDogBark: (x, z, inBush, thiefName) => {
      audio.playDogBarkAlert();
      if (isOnlineConnected) {
        socketClient.emitDogBark(x, z, inBush);
      }
      hud.pushToast(
        inBush
          ? `🐺 Sói của bạn đánh hơi thấy ${thiefName} ĐANG TRỐN TRONG BỤI CÂY!`
          : `🐺 Sói của bạn phát hiện kẻ trộm ${thiefName} và đang lao tới!`,
        'danger'
      );
    },
    onLocalDogBite: (targetSocketId) => {
      audio.playDogBarkAlert();
      if (isOnlineConnected) {
        socketClient.emitDogBite(targetSocketId);
      }
    },
  });

  // 8c. Realtime Socket.IO Client (Sync 20Hz Players + 12.5Hz 10/5 Bot Backfill + 10s Matchmaking + PvP)
  socketClient = new SocketClient({
    onMatchmakingStatus: (status) => {
      authOverlay.updateMatchmakingStatus(status);
    },
    onMatchmakingCancelled: (reason) => {
      hud.setGameplayVisible(false);
      authOverlay.showRoleSelect(reason ?? 'Đã hủy tìm trận.');
    },
    onRoomInit: (payload) => {
      authOverlay.hide();
      pauseMenuModal.close();
      isOnlineConnected = true;
      world.onlineCropSync = true;
      world.rebuild(payload.mapSeed);
      world.applyServerHarvestedCrops(payload.harvestedCrops);
      hud.resetMinimapCache();

      // In Online Mode, server BotEngine + OnlineBotManager authoritatively own ALL 10 Guards & 5 Thieves!
      npcManager.rebuildAfterWorldReset();
      npcManager.setHybridMode('online_disabled');
      offlineThiefBotManager.setEnabled(false);
      onlineBotManager.clearAll();
      tacticalManager.clearAll();
      matchSummaryModal.hide();
      if (payload.bots) {
        onlineBotManager.syncSnapshot(payload.bots);
      }
      currentRoster = payload.roster ?? payload.bots?.roster ?? null;
      if (payload.matchState) {
        currentMatchState = payload.matchState;
      }
      if (payload.mapEvent) {
        applyMapEventVisuals(payload.mapEvent, false);
      }
      if (payload.tactical) {
        latestTacticalSnapshot = payload.tactical;
        tacticalManager.syncSnapshot(payload.tactical);
      }

      activeGuardProfile = payload.profiles.guard;
      gameState.setOnlineCloudMode(true);
      gameState.setInventory({ corn: 0, sugarcane: 0, durian: 0 });
      gameState.hp = gameState.maxHp;

      if (payload.role === 'thief') {
        gameState.applyCloudThiefProfile(payload.profiles.thief);
        player.setRole('thief');
      } else {
        player.setRole('guard', activeGuardProfile.upgrades);
      }
      // Secret Thief Shop is ONLY visible to Thieves — completely hidden from Guards in 3D & Minimap!
      world.setBuyerVisible(payload.role === 'thief');
      hud.resetMinimapCache();
      engine.setNightVisibilityRange(player.flashlightRange);
      player.spawnAt(
        world.getSpawnPointForRole(payload.role),
        payload.role === 'thief'
      );

      playerDogManager.clearAll();
      if (payload.role === 'guard' && activeGuardProfile.upgrades.hasDog) {
        playerDogManager.configureLocalDog(
          true,
          activeGuardProfile.upgrades.dogLevel,
          payload.user.username,
          player.position,
          player.getCharacterYaw()
        );
      }
      playerDogManager.syncRemoteDogs(payload.players, payload.selfSocketId);

      remotePlayerManager.syncAllPlayers(payload.players, payload.selfSocketId);

      shopModal.setSessionContext(payload.role, true, activeGuardProfile);
      currentRoomCode = payload.roomCode;
      currentRoomIsPrivate = payload.isPrivate;
      currentUserIsGuest = Boolean(payload.user.isGuest);

      hud.setSessionMode(
        'online',
        payload.role,
        payload.user.username,
        activeGuardProfile,
        {
          roomCode: payload.roomCode,
          isPrivate: payload.isPrivate,
          isGuest: currentUserIsGuest,
        }
      );

      // Keep ?room=CODE in the address bar when inside a private room for easy sharing
      try {
        const nextUrl = payload.isPrivate
          ? `${window.location.pathname}?room=${encodeURIComponent(payload.roomCode)}`
          : window.location.pathname;
        window.history.replaceState(null, '', nextUrl);
      } catch {
        // Ignore history restrictions in sandboxed iframes
      }

      gameStarted = true;
      hud.setGameplayVisible(true);
      pauseMenuModal.setSessionLabel(
        payload.isPrivate ? `🔒 Phòng Riêng ${payload.roomCode}` : `🌐 Phòng ${payload.roomCode}`
      );
      player.setInputEnabled(true);

      const rosterInfo = currentRoster
        ? `👮 ${currentRoster.humanGuards} Người/${currentRoster.botGuards} Bot · 🥷 ${currentRoster.humanThieves} Người/${currentRoster.botThieves} Bot`
        : `${payload.players.length + 1} Online`;
      if (payload.isPrivate) {
        hud.pushToast(
          `🔒 Đã vào Phòng Riêng ${payload.roomCode}! Bấm "📋 Mời bạn" góc trên trái để copy link gửi bạn bè.`,
          'crop'
        );
      } else if (payload.role === 'guard') {
        hud.pushToast(
          `🔦 [${payload.user.username}] Phe Bảo Vệ • Đèn MAX 76m sẵn sàng! Bấm [Ctrl] ghim chuột FPS → Giữ Click/Q sấy nhanh, Chuột phải ngắm, bắn ĐẦU x3 sát thương!`,
          'info'
        );
      } else {
        hud.pushToast(
          `🌽 [${payload.user.username}] Phòng ${payload.roomCode} • Phe Ăn Trộm · ${rosterInfo}`,
          'crop'
        );
      }
    },
    onJoinError: (message) => {
      isOnlineConnected = false;
      gameStarted = false;
      hud.setGameplayVisible(false);
      player.setInputEnabled(false);
      audio.playError();
      hud.pushToast(message, 'danger');
      authOverlay.showRoleSelect(message);
    },
    onPlayerJoined: ({ player: joined, roster }) => {
      remotePlayerManager.addOrUpdatePlayer(joined, socketClient.getSelfSocketId());
      if (roster) currentRoster = roster;
      const roleIcon = joined.role === 'guard' ? '🔦 Bảo Vệ' : '🌽 Ăn Trộm';
      hud.pushToast(`${roleIcon} ${joined.username} đã vào phòng (đã tự động thay 1 Bot)!`, 'info');
    },
    onPlayerLeft: ({ socketId, username, roster }) => {
      remotePlayerManager.removePlayer(socketId);
      playerDogManager.removeRemoteDog(socketId);
      if (roster) currentRoster = roster;
      hud.pushToast(`${username} đã rời phòng (đã tự động bù 1 Bot).`, 'info');
    },
    onPlayersSync: (players) => {
      const selfId = socketClient.getSelfSocketId();
      remotePlayerManager.syncAllPlayers(players, selfId);
      playerDogManager.syncRemoteDogs(players, selfId);
    },
    onRoomBots: (snapshot) => {
      onlineBotManager.syncSnapshot(snapshot);
      currentRoster = snapshot.roster;
    },
    onBotAlert: ({ reason }) => {
      audio.playDogBarkAlert();
      hud.triggerDogBarkAlert(reason as DetectionReason);
    },
    onBotMeleeStun: ({ guardStunned, wolfStunned, wolfStunSec }) => {
      if (guardStunned > 0 && wolfStunned > 0) {
        audio.playGuardStunned();
        audio.playDogStunned();
        hud.pushToast(
          `💫 Đã đánh choáng Bảo Vệ Bò (5s) & Sói AI (${wolfStunSec.toFixed(1)}s) — Chạy ngay!`,
          'crop'
        );
      } else if (wolfStunned > 0) {
        audio.playDogStunned();
        hud.pushToast(
          `💫 Đã đánh choáng Sói Bảo Vệ AI (${wolfStunSec.toFixed(1)}s) — Chạy ngay!`,
          'crop'
        );
      } else if (guardStunned > 0) {
        audio.playGuardStunned();
        hud.pushToast('💫 Đã đánh choáng Bảo Vệ Bò AI (5.0s) — Chạy ngay!', 'crop');
      }
    },
    onCropHarvested: ({ cropId, bySocketId, remainingSec }) => {
      if (bySocketId !== socketClient.getSelfSocketId()) {
        world.setCropHarvested(cropId, true, remainingSec);
      }
    },
    onCropRespawn: ({ cropId }) => {
      world.respawnCropNow(cropId);
    },
    onCombatShot: (shot) => {
      remotePlayerManager.spawnRemoteShot(shot);
      const d = Math.hypot(
        shot.origin.x - player.position.x,
        shot.origin.z - player.position.z
      );
      if (d <= 55) {
        audio.playFpsRifleShot();
      }
    },
    onPvpHit: (hit) => {
      const selfId = socketClient.getSelfSocketId();
      const isHeadshot = Boolean(hit.isHeadshot);
      if (hit.victimSocketId === selfId) {
        lastDamageSource =
          hit.source === 'dog'
            ? `Chó của ${hit.attackerName} cắn!`
            : isHeadshot
              ? `💀 Bảo Vệ ${hit.attackerName} bắn HEADSHOT!`
              : `Bảo Vệ ${hit.attackerName} bắn!`;
        if (hit.source === 'gun') {
          audio.playFpsRifleShot();
        } else {
          audio.playDogBarkAlert();
        }
        gameState.applyAuthoritativePvpHit(
          hit.appliedDamage,
          hit.remainingHp,
          hit.killed,
          hit.dropped,
          hit.totalDropped,
          hit.remainingInventory
        );
      }

      if (hit.attackerSocketId === selfId) {
        activeGuardProfile = hit.guardProfile;
        hud.updateGuardProfile(hit.guardProfile);
        shopModal.updateGuardProfile(hit.guardProfile);

        // Pop a crisp floating damage number over the hit Thief (no Thief HP bar revealed!)
        const victimPos =
          remotePlayerManager.getPlayerPosition(hit.victimSocketId) ??
          onlineBotManager.getThiefWorldPosition(hit.victimSocketId);
        if (victimPos) {
          tacticalManager.spawnDamagePopup(
            victimPos.x,
            victimPos.y,
            victimPos.z,
            hit.appliedDamage,
            isHeadshot
          );
        }

        hud.triggerHitmarker(isHeadshot, hit.appliedDamage);
        audio.playHitmarker(isHeadshot);
        if (hit.killed) {
          audio.playCashRegister();
          hud.pushToast(
            isHeadshot
              ? `💀 HEADSHOT HẠ GỤC ${hit.victimName}! Thưởng +$${hit.totalGuardReward} (+$${hit.hitReward} đầu + $${hit.killBonus} + $${hit.droppedValue} đồ)!`
              : `🎯 Hạ gục ${hit.victimName}! Thưởng nóng +$${hit.totalGuardReward} (+$${hit.hitReward} + $${hit.killBonus} + $${hit.droppedValue} chiến lợi phẩm)!`,
            'crop'
          );
        } else if (isHeadshot) {
          hud.pushToast(
            `💀 HEADSHOT ${hit.victimName}! (-${hit.appliedDamage} HP · +$${hit.hitReward})`,
            'crop'
          );
        } else if (hit.source === 'dog') {
          hud.pushToast(
            `🐺 Chó cắn trúng ${hit.victimName} (-${hit.appliedDamage} HP)! +$${hit.hitReward}`,
            'crop'
          );
        }
      }
    },
    onPvpKill: (kill) => {
      const me = onlineSession?.user.username;
      if (me && me !== kill.guardName && me !== kill.thiefName) {
        hud.pushToast(
          `⚡ Bảo Vệ ${kill.guardName} vừa hạ gục Ăn Trộm ${kill.thiefName} (+$${kill.totalReward})!`,
          'info'
        );
      }
    },
    onPvpStunned: (evt) => {
      const selfId = socketClient.getSelfSocketId();
      if (evt.targetSocketId === selfId) {
        shopModal.close();
        player.applyStun(evt.durationSec);
        audio.playGuardStunned();
        hud.pushToast(
          `💫 Bạn bị ${evt.attackerName} đánh choáng ${evt.durationSec.toFixed(1)}s — Khóa di chuyển & súng!`,
          'danger'
        );
      } else if (evt.attackerSocketId === selfId) {
        audio.playGuardStunned();
        hud.pushToast(
          `💫 Đã đánh choáng Bảo Vệ ${evt.targetName} (${evt.durationSec.toFixed(1)}s) — Chạy ngay!`,
          'crop'
        );
      }
    },
    onDogStunned: (evt) => {
      const selfId = socketClient.getSelfSocketId();
      if (evt.ownerSocketId === selfId) {
        playerDogManager.applyLocalDogStun(evt.durationSec);
        audio.playDogStunned();
        hud.pushToast(
          `💫 Chó của bạn bị ${evt.attackerName} đánh choáng ${evt.durationSec.toFixed(1)}s!`,
          'danger'
        );
      } else if (evt.attackerSocketId === selfId) {
        audio.playDogStunned();
        hud.pushToast(
          `💫 Đã đánh choáng Chó của ${evt.ownerName} (${evt.durationSec.toFixed(1)}s)!`,
          'crop'
        );
      }
    },
    onDogBark: (bark) => {
      const d = Math.hypot(bark.x - player.position.x, bark.z - player.position.z);
      if (d <= 45) {
        audio.playDogBarkAlert();
        if (player.role === 'thief' && d <= 22) {
          hud.triggerDogBarkAlert(bark.inBush ? 'dog_bush_alert' : 'dog_alert');
        }
      }
    },
    onGuardSalary: ({ amount, money, profile }) => {
      if (profile) {
        activeGuardProfile = profile;
      } else if (activeGuardProfile) {
        activeGuardProfile = { ...activeGuardProfile, money };
      }
      if (activeGuardProfile) {
        hud.updateGuardProfile(activeGuardProfile);
        shopModal.updateGuardProfile(activeGuardProfile);
      }
      audio.playCashRegister();
      hud.pushToast(`💰 Lương tuần tra: +$${amount} (Tổng: $${money})`, 'crop');
    },
    onMatchState: (state) => {
      currentMatchState = state;
      if (state.phase === 'summary') {
        matchSummaryModal.updateCountdown(state.remainingSec);
      }
    },
    onMatchEnded: (summary) => {
      player.exitPointerLock();
      hud.setEmoteMenuOpen(false);
      shopModal.close();
      audio.playMatchFanfare();
      matchSummaryModal.show(summary);
    },
    onMatchStarted: ({ matchNumber, durationSec, resetProfiles }) => {
      matchSummaryModal.hide();
      shopModal.close();
      hud.setEmoteMenuOpen(false);
      tacticalManager.clearAll();
      engine.setBloodMoonMode(false);
      world.respawnAllCrops();

      // Match-only economy: wipe ALL money, backpack crops, tools, upgrades & Guard dogs!
      gameState.resetForNewMatch();
      const freshGuard: GuardProfile = resetProfiles?.guard ?? {
        role: 'guard',
        money: 0,
        upgrades: { flashlightLevel: 0, hasDog: false, dogLevel: 0, bootsLevel: 0, gunLevel: 0 },
        stats: activeGuardProfile?.stats ?? { thievesCaught: 0, hitsLanded: 0, totalEarned: 0 },
      };
      activeGuardProfile = freshGuard;

      if (player.role === 'thief') {
        if (resetProfiles?.thief) {
          gameState.applyCloudThiefProfile(resetProfiles.thief);
        }
        player.setRole('thief');
        player.syncEquippedWeaponMesh();
      } else {
        player.setRole('guard', freshGuard.upgrades);
        playerDogManager.clearAll();
      }

      world.setBuyerVisible(player.role === 'thief');
      hud.resetMinimapCache();
      engine.setNightVisibilityRange(player.flashlightRange);
      hud.updateGuardProfile(freshGuard);
      shopModal.updateGuardProfile(freshGuard);
      player.spawnAt(
        world.getSpawnPointForRole(player.role),
        player.role === 'thief'
      );

      const mins = Math.max(1, Math.round((durationSec || MATCH_DURATION_SEC) / 60));
      hud.pushToast(
        `🏁 VÁN ĐẤU #${matchNumber} (${mins} PHÚT) ĐÃ BẮT ĐẦU — Tiền & trang bị đã đặt lại về $0!`,
        'info'
      );
    },
    onMapEventState: (state) => {
      applyMapEventVisuals(state, true);
    },
    onEventClaimed: ({ winnerSocketId, winnerName, reward }) => {
      audio.playGoldenDurianChime();
      if (winnerSocketId !== socketClient.getSelfSocketId()) {
        hud.pushToast(
          `🌟 ${winnerName} đã giật được SẦU RIÊNG HOÀNG KIM (+$${reward})!`,
          'danger'
        );
      }
    },
    onTacticalSync: (snapshot) => {
      latestTacticalSnapshot = snapshot;
      tacticalManager.syncSnapshot(snapshot);
    },
    onClonePopped: ({ ownerName, shooterName, x, z, taunt }) => {
      audio.playSmokePoof();
      tacticalManager.spawnWorldTaunt(x, z, taunt);
      hud.pushToast(`🪞 ${shooterName} vừa bắn trúng PHÂN THÂN của ${ownerName}! ${taunt}`, 'info');
    },
    onTrapTriggered: ({ victimSocketId, victimName, ownerName, rootSec }) => {
      audio.playTrapSnap();
      if (victimSocketId === socketClient.getSelfSocketId()) {
        player.applyRoot(rootSec);
        hud.pushToast(
          `🪤 BẠN DÍNH BẪY KẸP CHÂN của ${ownerName}! Khóa chân ${rootSec.toFixed(1)}s (-10 HP)!`,
          'danger'
        );
      } else if (player.role === 'guard') {
        hud.pushToast(`🪤 ${victimName} vừa dính Bẫy Kẹp Chân của ${ownerName}!`, 'crop');
      }
    },
    onWhistle: ({ guardName, foundTargetName }) => {
      audio.playAlarmWhistle();
      if (player.role === 'guard') {
        hud.pushToast(
          foundTargetName
            ? `📢 ${guardName} thổi Còi Hú — Đánh dấu ${foundTargetName} trên Minimap 5s!`
            : `📢 ${guardName} thổi Còi Hú nhưng chưa thấy Trộm trong 55m!`,
          foundTargetName ? 'crop' : 'info'
        );
      } else {
        hud.pushToast(`📢 Bảo Vệ ${guardName} vừa thổi CÒI HÚ BÁO ĐỘNG — Coi chừng bị lộ!`, 'danger');
      }
    },
    onEmote: (evt) => {
      const isLocal = evt.senderSocketId === socketClient.getSelfSocketId();
      tacticalManager.spawnEmoteBubble(evt, isLocal);
      const dist = Math.hypot(evt.x - player.position.x, evt.z - player.position.z);
      if (isLocal || dist <= 45) {
        audio.playEmoteSound(evt.emoteId);
      }
      if (isLocal && evt.danceSec > 0) {
        player.triggerDance(evt.danceSec);
      }
    },
    onSessionReplaced: (reason) => {
      player.exitPointerLock();
      hud.setEmoteMenuOpen(false);
      hud.setGameplayVisible(false);
      pauseMenuModal.close();
      shopModal.close();
      isOnlineConnected = false;
      gameStarted = false;
      player.setInputEnabled(false);
      remotePlayerManager.clearAll();
      playerDogManager.clearAll();
      onlineBotManager.clearAll();
      offlineThiefBotManager.setEnabled(false);
      currentRoster = null;
      audio.playError();
      hud.pushToast(reason, 'danger');
      authOverlay.showRoleSelect(reason);
    },
    onDisconnect: () => {
      if (isOnlineConnected) {
        isOnlineConnected = false;
        hud.pushToast('⚠️ Mất kết nối tạm thời với máy chủ, đang kết nối lại...', 'danger');
      }
    },
  });

  // 8d. Initialize Auth & Role + 3D Character Selection Overlay
  authOverlay = new AuthOverlay(hudRoot, apiClient, {
    onPlayOffline: (characterModel) => {
      audio.unlock();
      onlineSession = null;
      isOnlineConnected = false;
      socketClient.leaveRoom();
      remotePlayerManager.clearAll();
      playerDogManager.clearAll();
      onlineBotManager.clearAll();
      tacticalManager.clearAll();
      engine.setBloodMoonMode(false);
      matchSummaryModal.hide();
      world.onlineCropSync = false;
      world.respawnAllCrops();
      gameState.setOnlineCloudMode(false);
      npcManager.setHybridMode('offline_full');
      offlineThiefBotManager.setEnabled(true, 4);
      currentRoster = OFFLINE_DEFAULT_ROSTER;
      currentMatchState = {
        matchNumber: 1,
        phase: 'playing',
        remainingSec: MATCH_DURATION_SEC,
        durationSec: MATCH_DURATION_SEC,
      };
      offlineMatchSec = MATCH_DURATION_SEC;
      offlineEventCooldown = 75;
      offlineEarnedInMatch = 0;
      offlineCropsInMatch = 0;
      offlineDuriansInMatch = 0;
      player.setRole('thief');
      world.setBuyerVisible(true);
      hud.resetMinimapCache();
      player.setCharacterModel(characterModel);
      player.spawnAt(world.getSpawnPointForRole('thief'), true);
      engine.setNightVisibilityRange(player.flashlightRange);
      shopModal.setSessionContext('thief', false, null);
      hud.setSessionMode('offline', 'thief');
      gameStarted = true;
      hud.setGameplayVisible(true);
      pauseMenuModal.setSessionLabel('🎮 Chế độ Offline');
      player.setInputEnabled(true);
      hud.pushToast(
        '🎮 Ván Offline 7 phút (10 Bảo vệ Bò + 4 Sói / 5 Trộm)! Đèn MAX 76m — Bấm [Ctrl] ghim chuột, [T] vòng Emoji.',
        'info'
      );
    },
    onSelectOnlineRole: (session) => {
      audio.unlock();
      onlineSession = session;
      activeGuardProfile = session.profiles.guard;
      currentUserIsGuest = Boolean(session.user.isGuest);
      player.setCharacterModel(session.characterModel);
      gameStarted = false;
      hud.setGameplayVisible(false);
      player.setInputEnabled(false);
      if (!session.roomOptions?.useMatchmaking) {
        hud.pushToast('🌐 Đang đồng bộ bản đồ & vào phòng chơi Online...', 'info');
      }
      socketClient.connectAndJoin(
        session.token,
        session.role,
        session.characterModel,
        session.roomOptions
      );
    },
    onGuestUpgraded: async ({ token, user, profiles, inActiveMatch }) => {
      currentUserIsGuest = false;
      activeGuardProfile = profiles.guard;
      if (onlineSession) {
        onlineSession = { ...onlineSession, token, user, profiles };
      }
      if (inActiveMatch && isOnlineConnected) {
        await socketClient.upgradeActiveSession(token);
        hud.setSessionMode(
          'online',
          player.role,
          user.username,
          activeGuardProfile,
          {
            roomCode: currentRoomCode,
            isPrivate: currentRoomIsPrivate,
            isGuest: false,
          }
        );
        player.setInputEnabled(true);
        audio.playCashRegister();
        hud.pushToast(
          `💾 Đã lưu tài khoản vĩnh viễn "${user.username}" lên Neon PostgreSQL!`,
          'crop'
        );
      }
    },
    onCloseUpgradeInMatch: () => {
      if (gameStarted) {
        player.setInputEnabled(true);
      }
    },
    onAuthenticated: (user) => {
      const userKey = user.isGuest ? 'guest_first' : `user_${user.id}`;
      guideModal.openIfFirstTime(userKey);
    },
    onOpenGuide: () => {
      guideModal.open(false);
    },
    onOpenLeaderboard: () => {
      leaderboardModal.open('thief');
    },
    onCancelMatchmaking: () => {
      socketClient.cancelMatchmaking();
    },
  });

  // Global shortcuts: [ESC] Pause Menu, [B] Shop, [M] Mute, [Z/X/C] Tactical Gadgets, [T] Emotes, [L] Leaderboard, [E] Golden Durian
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const target = e.target as HTMLElement | null;
    if (e.code === 'Escape' && guideModal.isOpen()) {
      e.preventDefault();
      guideModal.close();
      return;
    }
    if (
      guideModal.isOpen() ||
      authOverlay.isOpen() ||
      leaderboardModal.isOpen() ||
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA'
    ) {
      return;
    }

    if (e.code === 'Escape' && gameStarted) {
      if (pauseMenuModal.isOpen()) {
        e.preventDefault();
        pauseMenuModal.close();
        return;
      }
      if (!shopModal.isOpen() && !hud.isEmoteMenuOpen()) {
        e.preventDefault();
        pauseMenuModal.open();
        return;
      }
      return;
    }

    if (pauseMenuModal.isOpen()) return;

    if (e.code === 'KeyT' && gameStarted && !shopModal.isOpen()) {
      e.preventDefault();
      hud.handleKeyTDown();
      return;
    }
    if (hud.isEmoteMenuOpen()) return;
    if (e.code === 'KeyB' && gameStarted) {
      e.preventDefault();
      tryOpenShop();
    } else if (e.code === 'KeyL') {
      e.preventDefault();
      player.exitPointerLock();
      leaderboardModal.open(player.role);
    } else if (e.code === 'KeyZ' && gameStarted && !shopModal.isOpen()) {
      e.preventDefault();
      void triggerTacticalGadget(player.role === 'guard' ? 'trap' : 'bait');
    } else if (e.code === 'KeyX' && gameStarted && !shopModal.isOpen()) {
      e.preventDefault();
      void triggerTacticalGadget(player.role === 'guard' ? 'whistle' : 'smoke');
    } else if (e.code === 'KeyC' && gameStarted && !shopModal.isOpen() && player.role === 'thief') {
      e.preventDefault();
      void triggerTacticalGadget('clone');
    } else if (
      e.code === 'KeyE' &&
      gameStarted &&
      !shopModal.isOpen() &&
      player.role === 'thief' &&
      tacticalManager.isNearGoldenDurian(player.position)
    ) {
      e.preventDefault();
      void tryClaimGoldenDurian();
    } else if (e.code === 'KeyM') {
      const nowMuted = audio.toggleMute();
      hud.setMutedVisual(nowMuted);
      hud.pushToast(nowMuted ? 'Đã tắt âm thanh' : 'Đã bật âm thanh', 'info');
    }
  });

  (window as unknown as Record<string, unknown>).__GAME__ = {
    audio,
    engine,
    world,
    gameState,
    player,
    npcManager,
    onlineBotManager,
    offlineThiefBotManager,
    remotePlayerManager,
    playerDogManager,
    tacticalManager,
    socketClient,
    hud,
    touchControls,
    shopModal,
    leaderboardModal,
    matchSummaryModal,
    pauseMenuModal,
    guideModal,
    apiClient,
    authOverlay,
    getOnlineSession: () => onlineSession,
    getRoster: () => currentRoster,
    getCurrentRoomCode: () => currentRoomCode,
  };

  const stealthInput: PlayerStealthInput = {
    position: player.position,
    isFlashlightOn: player.isFlashlightOn,
    isHiddenInBush: player.isHiddenInBush,
    flashlightOrigin: player.flashlightOrigin,
    flashlightDirection: player.flashlightDirection,
    flashlightRange: player.flashlightRange,
    flashlightHalfAngle: player.flashlightHalfAngle,
    isHarvesting: false,
    harvestNoiseRadius: gameState.getHarvestNoiseRadius(),
  };

  let hudTimer = 0;
  let netSyncTimer = 0;
  let guardSensorSoundCooldown = 0;

  // 9. High-FPS game loop (paused cleanly while in Lobby / Matchmaking Queue!)
  engine.addUpdateListener((dt, elapsed) => {
    if (!gameStarted) {
      touchControls.update(player.getTelemetry(), gameState.getSnapshot(), false);
      return;
    }

    const cullRadius = Math.max(118, player.flashlightRange + 46);
    world.update(dt, elapsed, player.position, cullRadius);
    player.update(dt);

    {
      // Update 3D Tactical Gadgets, Map Events, Smoke Concealment & Floating Emotes
      tacticalManager.update(
        dt,
        elapsed,
        player.role,
        player.position,
        isOnlineConnected,
        (sid) => remotePlayerManager.getPlayerPosition(sid)
      );
      player.setSmokeConcealed(
        player.role === 'thief' &&
          tacticalManager.isPointInSmoke(player.position.x, player.position.z)
      );

      stealthInput.position = player.position;
      stealthInput.isFlashlightOn = player.isFlashlightOn;
      stealthInput.isHiddenInBush = player.isHiddenInBush;
      stealthInput.flashlightRange = player.flashlightRange;
      stealthInput.flashlightHalfAngle = player.flashlightHalfAngle;
      stealthInput.isHarvesting = player.isHarvesting();
      stealthInput.harvestNoiseRadius = gameState.getHarvestNoiseRadius();

      const wolfTacticalCtx = {
        wolfSpeedMultiplier: currentMapEvent.wolfSpeedMultiplier,
        baits: tacticalManager.getActiveBaits(),
      };

      if (isOnlineConnected) {
        onlineBotManager.update(
          dt,
          elapsed,
          player.role,
          player.position,
          engine.camera.position,
          player.isFlashlightOn,
          player.flashlightOrigin,
          player.flashlightDirection,
          player.flashlightRange,
          player.flashlightHalfAngle
        );

        remotePlayerManager.update(
          dt,
          player.role,
          player.position,
          player.isFlashlightOn,
          player.flashlightOrigin,
          player.flashlightDirection,
          player.flashlightRange,
          player.flashlightHalfAngle
        );

        // Guard's owned Wolf.gltf hunts BOTH Human Thieves AND Online Bot Thieves (and gets lured by Meat Bait!)
        const allThiefTargets = [
          ...remotePlayerManager.getRemoteThiefTargets(),
          ...onlineBotManager.getBotThiefTargets(),
        ];
        playerDogManager.update(
          dt,
          elapsed,
          player.position,
          player.getCharacterYaw(),
          player.flashlightRange,
          allThiefTargets,
          wolfTacticalCtx
        );

        if (player.role === 'guard') {
          gameState.isBeingChased = false;
          guardSensorSoundCooldown = Math.max(0, guardSensorSoundCooldown - dt);
          const sensor = mergeGuardSensors(
            mergeGuardSensors(
              remotePlayerManager.getGuardSensorAlert(),
              onlineBotManager.getGuardSensorAlert()
            ),
            tacticalManager.getGuardWhistleSensorAlert(player.position)
          );
          if (sensor.active && sensor.kind === 'harvest_noise' && guardSensorSoundCooldown <= 0) {
            audio.playHarvestRustle();
            guardSensorSoundCooldown = 1.8;
          }
        } else {
          gameState.isBeingChased = onlineBotManager.isAnyGuardHostileNear(player.position);
          const inSafe = world.isInSafeZone(player.position.x, player.position.z);
          gameState.updateSafeZoneRegen(dt, inSafe);
        }

        // 20Hz Realtime Position / Flashlight / Dog / Action Sync to Server
        netSyncTimer += dt;
        if (netSyncTimer >= 0.05) {
          netSyncTimer = 0;
          const telemetry = player.getTelemetry();
          socketClient.sendPlayerState({
            x: Number(player.position.x.toFixed(2)),
            y: Number(player.position.y.toFixed(2)),
            z: Number(player.position.z.toFixed(2)),
            yaw: Number(player.getCharacterYaw().toFixed(3)),
            isMoving: telemetry.isMoving,
            isSprinting: telemetry.isSprinting,
            isGrounded: telemetry.isGrounded,
            isFlashlightOn: telemetry.isFlashlightOn,
            flashlightRange: telemetry.flashlightRange,
            flashlightHalfAngle: telemetry.flashlightHalfAngle,
            isHiddenInBush: telemetry.isHiddenInBush,
            isHarvesting: telemetry.isHarvesting,
            harvestNoiseRadius: gameState.getHarvestNoiseRadius(),
            equippedWeapon: telemetry.equippedWeapon,
            isAttacking: telemetry.isAttacking,
            isStunned: player.isStunned(),
            hp: Math.round(gameState.hp),
            maxHp: gameState.maxHp,
          });

          if (player.role === 'guard') {
            const dogSync = playerDogManager.getLocalDogSync();
            if (dogSync) {
              socketClient.sendDogSync(dogSync);
            }
          }
        }
      } else {
        // Offline 6-Min Match Clock + Dynamic Map Events (Golden Durian & Blood Moon!)
        offlineMatchSec -= dt;
        if (currentMatchState.phase === 'playing') {
          if (currentMapEvent.kind !== 'none') {
            currentMapEvent.remainingSec -= dt;
            if (currentMapEvent.remainingSec <= 0) {
              applyMapEventVisuals(
                { kind: 'none', remainingSec: 0, rewardMultiplier: 1, wolfSpeedMultiplier: 1, goldenDurian: null },
                false
              );
              offlineEventCooldown = 120;
            }
          } else {
            offlineEventCooldown -= dt;
            if (offlineEventCooldown <= 0 && offlineMatchSec > 25) {
              const pick = offlineEventToggle;
              offlineEventToggle = pick === 'golden_durian' ? 'blood_moon' : 'golden_durian';
              if (pick === 'golden_durian') {
                const gx = (Math.random() - 0.5) * 22;
                const gz = (Math.random() - 0.5) * 22;
                applyMapEventVisuals(
                  {
                    kind: 'golden_durian',
                    remainingSec: 55,
                    rewardMultiplier: 1,
                    wolfSpeedMultiplier: 1,
                    goldenDurian: { id: 'offline_gd', x: gx, z: gz, value: 150 },
                  },
                  true
                );
              } else {
                applyMapEventVisuals(
                  {
                    kind: 'blood_moon',
                    remainingSec: 60,
                    rewardMultiplier: 2,
                    wolfSpeedMultiplier: 1.35,
                    goldenDurian: null,
                  },
                  true
                );
              }
            }
          }

          currentMatchState = {
            ...currentMatchState,
            remainingSec: Math.max(0, Math.ceil(offlineMatchSec)),
          };

          if (offlineMatchSec <= 0) {
            player.exitPointerLock();
            hud.setEmoteMenuOpen(false);
            shopModal.close();
            currentMatchState = { ...currentMatchState, phase: 'summary', remainingSec: 12 };
            offlineMatchSec = 12;
            const earnedMatch = offlineEarnedInMatch;
            audio.playMatchFanfare();
            matchSummaryModal.show({
              matchNumber: currentMatchState.matchNumber,
              roomCode: 'OFFLINE',
              nextMatchInSec: 12,
              thiefMvp: {
                username: 'Bạn (Offline)',
                moneyEarned: earnedMatch,
                duriansStolen: offlineDuriansInMatch,
                cropsStolen: offlineCropsInMatch,
              },
              guardMvp: {
                username: 'Bò Tuần Tra & Sói AI',
                thievesCaught: 0,
                hitsLanded: 0,
                moneyEarned: 0,
              },
              scoreboard: [
                {
                  username: 'Bạn (Offline)',
                  role: 'thief',
                  moneyEarned: earnedMatch,
                  highlightLabel: `$${earnedMatch} • ${offlineDuriansInMatch} Sầu · ${offlineCropsInMatch} nông sản`,
                  isMvp: true,
                },
              ],
            });
          }
        } else {
          currentMatchState = { ...currentMatchState, remainingSec: Math.max(0, Math.ceil(offlineMatchSec)) };
          matchSummaryModal.updateCountdown(offlineMatchSec);
          if (offlineMatchSec <= 0) {
            matchSummaryModal.hide();
            shopModal.close();
            hud.setEmoteMenuOpen(false);
            tacticalManager.clearAll();
            engine.setBloodMoonMode(false);
            world.respawnAllCrops();
            npcManager.resetAllAfterPlayerDeath();

            // Match-only economy: wipe ALL money, backpack crops, tools & upgrades on new match!
            gameState.resetForNewMatch();
            player.setRole('thief');
            player.syncEquippedWeaponMesh();
            player.spawnAt(world.getSpawnPointForRole('thief'), true);

            offlineMatchSec = MATCH_DURATION_SEC;
            offlineEventCooldown = 75;
            offlineEarnedInMatch = 0;
            offlineCropsInMatch = 0;
            offlineDuriansInMatch = 0;
            const nextMatchNum = currentMatchState.matchNumber + 1;
            currentMatchState = {
              matchNumber: nextMatchNum,
              phase: 'playing',
              remainingSec: MATCH_DURATION_SEC,
              durationSec: MATCH_DURATION_SEC,
            };
            hud.pushToast(
              `🏁 VÁN ĐẤU #${nextMatchNum} (7 PHÚT) ĐÃ BẮT ĐẦU — Tiền & trang bị đã đặt lại về $0!`,
              'info'
            );
          }
        }

        // Offline 10 Cow Guards + 4 Wolves + 4 Offline Bot Thieves (+ 1 Human Thief = 5 Thieves)
        npcManager.update(
          dt,
          elapsed,
          stealthInput,
          engine.camera.position,
          player.role,
          wolfTacticalCtx
        );
        offlineThiefBotManager.update(
          dt,
          player.position,
          npcManager.getGuardSnapshots(),
          npcManager.getDogSnapshots()
        );

        const chased = npcManager.isAnyGuardHostile();
        gameState.isBeingChased = chased;
        const inSafe = world.isInSafeZone(player.position.x, player.position.z);
        gameState.updateSafeZoneRegen(dt, inSafe);
      }
    }

    engine.updateShadowFocus(player.position);

    hudTimer += dt;
    if (hudTimer >= 0.05) {
      const hudDt = hudTimer;
      hudTimer = 0;

      const telemetry = player.getTelemetry();
      const snapshot = gameState.getSnapshot();
      const stats = engine.getStats();

      const danger = isOnlineConnected
        ? onlineBotManager.getDangerStatus(player.position)
        : npcManager.getDangerStatus(player.position);
      const guards = isOnlineConnected
        ? onlineBotManager.getGuardSnapshots()
        : npcManager.getGuardSnapshots();
      const allDogs = isOnlineConnected
        ? [...onlineBotManager.getWolfSnapshots(), ...playerDogManager.getMinimapDogs()]
        : npcManager.getDogSnapshots();
      const remoteSnapshots = isOnlineConnected
        ? [
            ...remotePlayerManager.getMinimapSnapshots(),
            ...onlineBotManager.getThiefBotMinimapSnapshots(),
            ...tacticalManager.getCloneMinimapSnapshots(),
          ]
        : [
            ...offlineThiefBotManager.getMinimapSnapshots(),
            ...tacticalManager.getCloneMinimapSnapshots(),
          ];
      const guardSensor = isOnlineConnected
        ? mergeGuardSensors(
            mergeGuardSensors(
              remotePlayerManager.getGuardSensorAlert(),
              onlineBotManager.getGuardSensorAlert()
            ),
            tacticalManager.getGuardWhistleSensorAlert(player.position)
          )
        : undefined;

      hud.setGuardAdsState(player.isGuardAds());
      hud.update(
        hudDt,
        telemetry,
        snapshot,
        danger,
        stats,
        guards,
        allDogs,
        world.fieldPatches,
        world.hidingBushes,
        world.mapExtent,
        world.safeZoneCenter,
        world.safeZoneRadius,
        shopModal.isOpen(),
        remoteSnapshots,
        guardSensor,
        currentRoster,
        {
          matchState: currentMatchState,
          mapEvent: currentMapEvent,
          gadgetCooldowns: tacticalManager.getAllCooldowns(),
          nearGoldenDurian: tacticalManager.isNearGoldenDurian(player.position),
          whistleMarks: tacticalManager.getWhistleMarks(),
          smokes: latestTacticalSnapshot.smokes,
          traps: latestTacticalSnapshot.traps,
          hasLineOfSight: (x1, z1, x2, z2) => world.hasLineOfSight(x1, z1, x2, z2),
        }
      );

      touchControls.update(
        telemetry,
        snapshot,
        gameStarted &&
          !shopModal.isOpen() &&
          !authOverlay.isOpen() &&
          !leaderboardModal.isOpen() &&
          !pauseMenuModal.isOpen() &&
          !guideModal.isOpen()
      );
    }
  });

  engine.start();
}

bootstrap();
