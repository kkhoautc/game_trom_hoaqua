import './style.css';
import { AudioSynth } from './game/AudioSynth';
import { Engine } from './game/Engine';
import { GameState } from './game/GameState';
import { NPCManager, type PlayerStealthInput } from './game/NPCManager';
import { Player } from './game/Player';
import { WorldBuilder } from './game/WorldBuilder';
import { HUD } from './ui/HUD';
import { ShopModal } from './ui/ShopModal';

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const hudRoot = document.getElementById('hud-root');

  if (!canvasContainer || !hudRoot) {
    throw new Error('Missing #canvas-container or #hud-root in index.html');
  }

  // 1. Initialize Web Audio Synthesizer (Zero External Audio Files)
  const audio = new AudioSynth();

  // 2. Initialize 3D Night Engine (#020408 pitch-black night, fog 6..44m for 36m flashlight)
  const engine = new Engine(canvasContainer);

  // 3. Build redesigned interwoven dense-bush farm world (random Corn spawn + random Safe Buyer NPC)
  const world = new WorldBuilder(engine.scene);
  world.build();

  let gameStarted = false;
  let lastDamageSource = 'Trúng đạn!';
  let player!: Player;
  let npcManager!: NPCManager;
  let shopModal!: ShopModal;
  let hud!: HUD;

  const tryOpenShop = () => {
    if (!gameStarted) return;
    if (shopModal.isOpen()) {
      shopModal.close();
      return;
    }
    if (!world.isInSafeZone(player.position.x, player.position.z)) {
      audio.playError();
      hud.pushToast('Hãy lại gần Người Thu Mua (đèn vàng) để giao dịch!', 'info');
      return;
    }
    shopModal.open();
  };

  // 4. Initialize HUD (Start Screen, Dynamic Interwoven Minimap 2D, Flashlight 36m, Tool Badges)
  hud = new HUD(
    hudRoot,
    {
      onToggleMute: () => audio.toggleMute(),
      onOpenShop: () => tryOpenShop(),
      onStartGame: () => {
        audio.unlock();
        gameStarted = true;
        player.setInputEnabled(true);
        hud.pushToast('Bạn đang ở giữa Rừng Ngô! Hái Ngô rồi tìm ánh đèn vàng Người Thu Mua.', 'info');
      },
      onEquipWeapon: (weapon) => {
        if (!gameStarted || shopModal.isOpen()) return;
        player.switchWeapon(weapon);
      },
      onTriggerAttack: () => {
        if (!gameStarted || shopModal.isOpen()) return;
        player.triggerMeleeAttack();
      },
    },
    audio.isMuted()
  );

  // 5. Initialize GameState (Knife/Stick progression unlocks, HP, Stamina, Money, Backpack, localStorage)
  const gameState = new GameState({
    onDamage: (applied) => {
      audio.playPlayerHit();
      hud.triggerDamageFlash(applied, lastDamageSource);
    },
    onDeath: (summary) => {
      shopModal.close();
      player.respawnAtSafeZone();
      npcManager.resetAllAfterPlayerDeath();
      gameState.isBeingChased = false;
      hud.notifyDeathRespawn(summary);
    },
    onCropCollected: (type, amount) => {
      audio.playHarvest();
      hud.notifyCropCollected(type, amount);
    },
  });

  // 6. Initialize ShopModal (Quick sell + Knife/Stick unlocks + 4 Upgrades + exitPointerLock)
  shopModal = new ShopModal(hudRoot, gameState, audio, {
    onOpenChange: (isOpen) => {
      player.setInputEnabled(gameStarted && !isOpen);
    },
    onNotice: (msg, kind) => {
      hud.pushToast(msg, kind);
    },
    onBlockedByChase: (msg) => {
      hud.showShopBlockedWarning(msg);
    },
  });

  // 7. Spawn Low-Poly 3rd-person Player randomly amidst a dense Corn forest (paused until Start pressed)
  player = new Player(
    engine.scene,
    engine.camera,
    engine.renderer.domElement,
    world,
    gameState,
    {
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
      onWeaponSwitch: (weapon) => {
        audio.playWeaponEquip();
        if (weapon === 'knife') {
          hud.pushToast('🔪 Đã cầm Dao [1] — Bấm Q / Click choáng Chó (3.5s) hoặc Bảo vệ (5s)', 'info');
        } else if (weapon === 'stick') {
          hud.pushToast('🪵 Đã cầm Gậy [2] — Bấm Q / Click choáng tầm xa Chó (4.5s) hoặc Bảo vệ (5s)', 'info');
        }
      },
      onMeleeAttack: (origin, forwardDir, range, stunDuration, knockback, weapon) => {
        audio.playWeaponSwing(weapon);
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
            `💫 Đã đánh choáng Bảo vệ (${res.guardStunDuration}s) & Chó (${res.dogStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        } else if (res.guardHitCount > 0) {
          audio.playGuardStunned();
          hud.pushToast(
            `💫 Đã đánh choáng Bảo vệ (${res.guardStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        } else if (res.dogHitCount > 0) {
          audio.playDogStunned();
          hud.pushToast(
            `💫 Đã đánh choáng chó bảo vệ (${res.dogStunDuration}s) — Chạy ngay!`,
            'crop'
          );
        }
      },
    }
  );
  player.setInputEnabled(false);

  // 8. Spawn 8 Armed Night Guards (1.5x field territory, 3 accompanied by 2x-speed Guard Dogs)
  npcManager = new NPCManager(engine.scene, world, {
    onGuardAlert: (_guardId, reason) => {
      audio.playDogBarkAlert();
      hud.triggerDogBarkAlert(reason);
    },
    onGuardShoot: () => {
      audio.playGunshot();
    },
    onPlayerHit: (rawDamage) => {
      lastDamageSource = 'Trúng đạn!';
      gameState.takeDamage(rawDamage);
    },
    onDogAlert: (_dogId, reason) => {
      audio.playDogBarkAlert();
      hud.triggerDogBarkAlert(reason);
    },
    onDogBite: (rawDamage) => {
      audio.playDogBarkAlert();
      lastDamageSource = 'Bị chó cắn!';
      gameState.takeDamage(rawDamage);
    },
  });

  // Global shortcuts: [B] toggle Shop inside Buyer Safe Zone, [M] toggle Mute
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyB' && gameStarted) {
      e.preventDefault();
      tryOpenShop();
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
    hud,
    shopModal,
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

  // 9. Register high-FPS game loop (with 4x4 spatial culling around player!)
  engine.addUpdateListener((dt, elapsed) => {
    world.update(dt, elapsed, player.position);
    player.update(dt);

    if (gameStarted) {
      stealthInput.position = player.position;
      stealthInput.isFlashlightOn = player.isFlashlightOn;
      stealthInput.isHiddenInBush = player.isHiddenInBush;
      stealthInput.isHarvesting = player.isHarvesting();
      stealthInput.harvestNoiseRadius = gameState.getHarvestNoiseRadius();

      npcManager.update(dt, elapsed, stealthInput, engine.camera.position);

      const chased = npcManager.isAnyGuardHostile();
      gameState.isBeingChased = chased;

      const inSafe = world.isInSafeZone(player.position.x, player.position.z);
      gameState.updateSafeZoneRegen(dt, inSafe);
    }

    engine.updateShadowFocus(player.position);

    hudTimer += dt;
    if (hudTimer >= 0.05) {
      const hudDt = hudTimer;
      hudTimer = 0;

      const telemetry = player.getTelemetry();
      const snapshot = gameState.getSnapshot();
      const danger = npcManager.getDangerStatus(player.position);
      const stats = engine.getStats();
      const guards = npcManager.getGuardSnapshots();
      const dogs = npcManager.getDogSnapshots();

      hud.update(
        hudDt,
        telemetry,
        snapshot,
        danger,
        stats,
        guards,
        dogs,
        world.fieldPatches,
        world.hidingBushes,
        world.mapExtent,
        world.safeZoneCenter,
        world.safeZoneRadius,
        shopModal.isOpen()
      );
    }
  });

  engine.start();
}

bootstrap();
