import type {
  CropConfig,
  CropInventory,
  CropType,
  DeathDropSummary,
  EquippedWeapon,
  GameStateSnapshot,
  ToolUnlocks,
  UpgradeState,
} from '../types';

const SAVE_STORAGE_KEY = 'dao_chich_nong_san_save_v2';

export const CROP_CONFIGS: Record<CropType, CropConfig> = {
  corn: {
    type: 'corn',
    label: 'Bắp Ngô',
    unitLabel: 'bắp',
    sellPrice: 15,
    baseHarvestDuration: 1.05,
    respawnSeconds: 20,
    accentColor: '#f7c934',
  },
  sugarcane: {
    type: 'sugarcane',
    label: 'Cây Mía',
    unitLabel: 'bó',
    sellPrice: 30,
    baseHarvestDuration: 1.35,
    respawnSeconds: 20,
    accentColor: '#a6d453',
    requiredTool: 'knife',
  },
  durian: {
    type: 'durian',
    label: 'Sầu Riêng',
    unitLabel: 'quả',
    sellPrice: 80,
    baseHarvestDuration: 1.75,
    respawnSeconds: 20,
    accentColor: '#8ad43b',
    requiredTool: 'stick',
  },
};

export type UnlockToolKey = 'knife' | 'stick';

export interface UnlockToolDefinition {
  key: UnlockToolKey;
  title: string;
  description: string;
  icon: string;
  cost: number;
  unlocksCrop: CropType;
}

export const UNLOCK_TOOLS_CATALOG: UnlockToolDefinition[] = [
  {
    key: 'knife',
    title: 'Dao Chặt Mía',
    description:
      'Chặt trộm Cây Mía ($30/bó) & trang bị [1] để chém choáng Chó (3.5s) hoặc Bảo vệ (5s).',
    icon: '🔪',
    cost: 60,
    unlocksCrop: 'sugarcane',
  },
  {
    key: 'stick',
    title: 'Gậy Khều Sầu Riêng',
    description:
      'Khều trộm Sầu Riêng ($80/quả) & trang bị [2] để đánh tầm xa choáng Chó (4.5s) hoặc Bảo vệ (5s).',
    icon: '🪵',
    cost: 180,
    unlocksCrop: 'durian',
  },
];

export type UpgradeKey = keyof UpgradeState;

export interface UpgradeDefinition {
  key: UpgradeKey;
  title: string;
  description: string;
  icon: string;
  maxLevel: number;
  costs: number[];
  formatStat: (level: number) => string;
}

/** Harvest noise detection radius by Dao/Liềm level: Lv0=12m, Lv1=9m, Lv2=7m, Lv3=5m */
export const HARVEST_NOISE_RADII = [12, 9, 7, 5, 4, 3.5] as const;

export const UPGRADE_CATALOG: UpgradeDefinition[] = [
  {
    key: 'backpackLevel',
    title: 'Balo Lớn',
    description: 'Tăng sức chứa tối đa để gom nhiều nông sản hơn mỗi chuyến.',
    icon: '🎒',
    maxLevel: 5,
    costs: [35, 65, 115, 200, 340],
    formatStat: (lvl) => `${12 + lvl * 8} ô`,
  },
  {
    key: 'toolLevel',
    title: 'Mài Dụng Cụ & Giảm Ồn',
    description:
      'Giảm thời gian hái trộm (+25% tốc/cấp) và giảm bán kính tiếng động (12m → 9m → 7m → 5m).',
    icon: '✨',
    maxLevel: 5,
    costs: [45, 80, 140, 250, 440],
    formatStat: (lvl) => {
      const noise = HARVEST_NOISE_RADII[Math.min(lvl, HARVEST_NOISE_RADII.length - 1)];
      return `${(1 + lvl * 0.25).toFixed(2)}x · ồn ${noise}m`;
    },
  },
  {
    key: 'bootsLevel',
    title: 'Giày Chạy Bộ',
    description: 'Tăng tốc độ chạy (+10%/cấp) và thể lực tối đa (+20/cấp).',
    icon: '👟',
    maxLevel: 5,
    costs: [50, 85, 150, 270, 480],
    formatStat: (lvl) => `+${lvl * 10}% tốc · ${100 + lvl * 20} TL`,
  },
  {
    key: 'armorLevel',
    title: 'Áo Giáp Chống Đạn',
    description: 'Giảm sát thương đạn từ chủ vườn (-15%/cấp).',
    icon: '🛡️',
    maxLevel: 5,
    costs: [65, 115, 210, 370, 660],
    formatStat: (lvl) => {
      const dmg = Math.max(1, Math.round(20 * Math.max(0.35, 1 - lvl * 0.15)));
      return `${dmg} HP/viên`;
    },
  },
];

interface SavedProgress {
  money: number;
  inventory: CropInventory;
  upgrades: UpgradeState;
  tools: ToolUnlocks;
  equippedWeapon?: EquippedWeapon;
}

export interface GameStateEvents {
  onDamage?: (amount: number, remainingHp: number) => void;
  onDeath?: (summary: DeathDropSummary) => void;
  onCropCollected?: (type: CropType, amount: number) => void;
  onSold?: (earned: number, totalSold: number) => void;
  onUpgraded?: (key: UpgradeKey, newLevel: number) => void;
  onToolUnlocked?: (tool: UnlockToolKey) => void;
  onWeaponChanged?: (weapon: EquippedWeapon) => void;
}

export class GameState {
  public hp = 100;
  public readonly maxHp = 100;

  public stamina = 100;
  public money = 0;
  /** True whenever at least one Guard NPC is in ALERT or CHASE_SHOOT */
  public isBeingChased = false;

  public inventory: CropInventory = {
    corn: 0,
    sugarcane: 0,
    durian: 0,
  };

  public upgrades: UpgradeState = {
    backpackLevel: 0,
    toolLevel: 0,
    bootsLevel: 0,
    armorLevel: 0,
  };

  public tools: ToolUnlocks = {
    hasKnife: false,
    hasStick: false,
  };

  public equippedWeapon: EquippedWeapon = 'none';

  private readonly events: GameStateEvents;
  private safeHealDelay = 0;
  private isOnlineCloudMode = false;

  constructor(events: GameStateEvents = {}) {
    this.events = events;
    this.load();
    this.stamina = this.getMaxStamina();
  }

  public setOnlineCloudMode(enabled: boolean): void {
    this.isOnlineCloudMode = enabled;
    if (!enabled) {
      this.load();
      this.hp = this.maxHp;
      this.stamina = this.getMaxStamina();
    }
  }

  public setInventory(inv: CropInventory): void {
    this.inventory = {
      corn: Math.max(0, Math.floor(inv.corn)),
      sugarcane: Math.max(0, Math.floor(inv.sugarcane)),
      durian: Math.max(0, Math.floor(inv.durian)),
    };
  }

  public applyAuthoritativePvpHit(
    appliedDamage: number,
    remainingHp: number,
    killed: boolean,
    dropped: CropInventory,
    totalDropped: number,
    remainingInventory: CropInventory
  ): void {
    this.safeHealDelay = 2.0;
    this.hp = Math.max(0, Math.min(this.maxHp, remainingHp));
    this.events.onDamage?.(appliedDamage, this.hp);

    if (killed) {
      this.setInventory(remainingInventory);
      this.hp = this.maxHp;
      this.stamina = this.getMaxStamina();
      this.isBeingChased = false;
      this.safeHealDelay = 0;
      this.events.onDeath?.({ dropped, totalDropped });
    }
  }

  // ---------- Tool Progression Rules ----------

  public canHarvestCrop(type: CropType): { allowed: boolean; lockMessage?: string } {
    if (type === 'corn') {
      return { allowed: true };
    }
    if (type === 'sugarcane' && !this.tools.hasKnife) {
      return {
        allowed: false,
        lockMessage: 'Cần mua Dao Chặt Mía ($60) để trộm Mía!',
      };
    }
    if (type === 'durian' && !this.tools.hasStick) {
      return {
        allowed: false,
        lockMessage: 'Cần mua Gậy Khều Sầu Riêng ($180) để trộm Sầu Riêng!',
      };
    }
    return { allowed: true };
  }

  public hasTool(key: UnlockToolKey): boolean {
    return key === 'knife' ? this.tools.hasKnife : this.tools.hasStick;
  }

  public buyTool(key: UnlockToolKey): { ok: boolean; reason?: string } {
    const def = UNLOCK_TOOLS_CATALOG.find((t) => t.key === key);
    if (!def) return { ok: false, reason: 'Không tìm thấy dụng cụ.' };

    if (this.hasTool(key)) {
      return { ok: false, reason: 'Bạn đã sở hữu dụng cụ này!' };
    }
    if (this.money < def.cost) {
      return { ok: false, reason: `Cần $${def.cost} (còn thiếu $${def.cost - this.money})!` };
    }

    this.money -= def.cost;
    if (key === 'knife') {
      this.tools.hasKnife = true;
      this.equippedWeapon = 'knife';
    } else {
      this.tools.hasStick = true;
      this.equippedWeapon = 'stick';
    }

    this.save();
    this.events.onToolUnlocked?.(key);
    this.events.onWeaponChanged?.(this.equippedWeapon);
    return { ok: true };
  }

  public equipWeapon(weapon: EquippedWeapon): boolean {
    if (weapon === 'knife' && !this.tools.hasKnife) return false;
    if (weapon === 'stick' && !this.tools.hasStick) return false;
    if (this.equippedWeapon === weapon) return true;
    this.equippedWeapon = weapon;
    this.save();
    this.events.onWeaponChanged?.(weapon);
    return true;
  }

  // ---------- Computed Stats from Upgrades ----------

  public getBackpackCapacity(): number {
    return 12 + this.upgrades.backpackLevel * 8;
  }

  public getBackpackUsed(): number {
    return this.inventory.corn + this.inventory.sugarcane + this.inventory.durian;
  }

  public isBackpackFull(): boolean {
    return this.getBackpackUsed() >= this.getBackpackCapacity();
  }

  public getBackpackValue(): number {
    return (
      this.inventory.corn * CROP_CONFIGS.corn.sellPrice +
      this.inventory.sugarcane * CROP_CONFIGS.sugarcane.sellPrice +
      this.inventory.durian * CROP_CONFIGS.durian.sellPrice
    );
  }

  public getMaxStamina(): number {
    return 100 + this.upgrades.bootsLevel * 20;
  }

  public getMoveSpeedMultiplier(): number {
    return 1 + this.upgrades.bootsLevel * 0.1;
  }

  public getHarvestDuration(type: CropType): number {
    const base = CROP_CONFIGS[type].baseHarvestDuration;
    const speedFactor = 1 + this.upgrades.toolLevel * 0.25;
    return Math.max(0.35, base / speedFactor);
  }

  public getHarvestNoiseRadius(): number {
    const idx = Math.min(this.upgrades.toolLevel, HARVEST_NOISE_RADII.length - 1);
    return HARVEST_NOISE_RADII[idx];
  }

  public getDamageMultiplier(): number {
    return Math.max(0.35, 1 - this.upgrades.armorLevel * 0.15);
  }

  // ---------- Inventory & Economy ----------

  public addCrop(type: CropType, amount = 1): boolean {
    const space = this.getBackpackCapacity() - this.getBackpackUsed();
    if (space <= 0) return false;
    const actual = Math.min(amount, space);
    this.inventory[type] += actual;
    this.save();
    this.events.onCropCollected?.(type, actual);
    return true;
  }

  public sellCropType(type: CropType): { earned: number; totalSold: number } {
    const qty = this.inventory[type];
    if (qty <= 0) return { earned: 0, totalSold: 0 };
    const earned = qty * CROP_CONFIGS[type].sellPrice;
    this.money += earned;
    this.inventory[type] = 0;
    this.save();
    this.events.onSold?.(earned, qty);
    return { earned, totalSold: qty };
  }

  public sellAllCrops(): { earned: number; totalSold: number } {
    const totalSold = this.getBackpackUsed();
    if (totalSold <= 0) return { earned: 0, totalSold: 0 };
    const earned = this.getBackpackValue();
    this.money += earned;
    this.inventory.corn = 0;
    this.inventory.sugarcane = 0;
    this.inventory.durian = 0;
    this.save();
    this.events.onSold?.(earned, totalSold);
    return { earned, totalSold };
  }

  public getUpgradeCost(key: UpgradeKey): number | null {
    const def = UPGRADE_CATALOG.find((u) => u.key === key);
    if (!def) return null;
    const lvl = this.upgrades[key];
    if (lvl >= def.maxLevel) return null;
    return def.costs[lvl] ?? def.costs[def.costs.length - 1];
  }

  public buyUpgrade(key: UpgradeKey): { ok: boolean; reason?: string; newLevel?: number } {
    const def = UPGRADE_CATALOG.find((u) => u.key === key);
    if (!def) return { ok: false, reason: 'Không tìm thấy nâng cấp.' };

    const currentLevel = this.upgrades[key];
    if (currentLevel >= def.maxLevel) {
      return { ok: false, reason: 'Đã đạt cấp tối đa!' };
    }

    const cost = this.getUpgradeCost(key);
    if (cost === null || this.money < cost) {
      return { ok: false, reason: 'Chưa đủ tiền!' };
    }

    this.money -= cost;
    this.upgrades[key] = currentLevel + 1;

    if (key === 'bootsLevel') {
      this.stamina = this.getMaxStamina();
    }

    this.save();
    this.events.onUpgraded?.(key, this.upgrades[key]);
    return { ok: true, newLevel: this.upgrades[key] };
  }

  // ---------- Health, Damage & Respawn Penalty ----------

  public takeDamage(rawDamage: number): { applied: number; died: boolean } {
    if (this.hp <= 0) return { applied: 0, died: false };
    const applied = Math.max(1, Math.round(rawDamage * this.getDamageMultiplier()));
    this.hp = Math.max(0, this.hp - applied);
    this.safeHealDelay = 2.0;

    this.events.onDamage?.(applied, this.hp);

    if (this.hp <= 0) {
      const summary = this.applyDeathPenaltyAndRestore();
      this.events.onDeath?.(summary);
      return { applied, died: true };
    }

    return { applied, died: false };
  }

  private applyDeathPenaltyAndRestore(): DeathDropSummary {
    const totalBefore = this.getBackpackUsed();
    const dropped: CropInventory = { corn: 0, sugarcane: 0, durian: 0 };
    let totalDropped = 0;

    if (totalBefore > 0) {
      const targetDrop = Math.ceil(totalBefore * 0.5);
      const types: CropType[] = ['durian', 'sugarcane', 'corn'];
      for (const t of types) {
        const d = Math.floor(this.inventory[t] * 0.5);
        dropped[t] = d;
        this.inventory[t] -= d;
        totalDropped += d;
      }

      while (totalDropped < targetDrop) {
        let progressed = false;
        for (const t of types) {
          if (this.inventory[t] > 0 && totalDropped < targetDrop) {
            this.inventory[t] -= 1;
            dropped[t] += 1;
            totalDropped += 1;
            progressed = true;
          }
        }
        if (!progressed) break;
      }
    }

    this.hp = this.maxHp;
    this.stamina = this.getMaxStamina();
    this.isBeingChased = false;
    this.safeHealDelay = 0;
    this.save();

    return { dropped, totalDropped };
  }

  /** Passive HP regeneration inside the Buyer's Safe Zone */
  public updateSafeZoneRegen(dt: number, inSafeZone: boolean): void {
    if (!inSafeZone) {
      this.safeHealDelay = Math.max(this.safeHealDelay, 1.2);
      return;
    }
    if (this.safeHealDelay > 0) {
      this.safeHealDelay = Math.max(0, this.safeHealDelay - dt);
      return;
    }
    if (this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + 12 * dt);
    }
  }

  public getSnapshot(): GameStateSnapshot {
    return {
      hp: this.hp,
      maxHp: this.maxHp,
      stamina: this.stamina,
      maxStamina: this.getMaxStamina(),
      money: this.money,
      isBeingChased: this.isBeingChased,
      inventory: { ...this.inventory },
      backpackUsed: this.getBackpackUsed(),
      backpackCapacity: this.getBackpackCapacity(),
      backpackValue: this.getBackpackValue(),
      upgrades: { ...this.upgrades },
      tools: { ...this.tools },
      equippedWeapon: this.equippedWeapon,
    };
  }

  // ---------- Persistence (localStorage) ----------

  public save(): void {
    if (this.isOnlineCloudMode) return;
    try {
      const data: SavedProgress = {
        money: this.money,
        inventory: this.inventory,
        upgrades: this.upgrades,
        tools: this.tools,
        equippedWeapon: this.equippedWeapon,
      };
      window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage errors gracefully
    }
  }

  public load(): void {
    try {
      const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SavedProgress>;
      if (typeof parsed.money === 'number' && Number.isFinite(parsed.money)) {
        this.money = Math.max(0, Math.floor(parsed.money));
      }
      if (parsed.inventory) {
        this.inventory.corn = Math.max(0, Math.floor(Number(parsed.inventory.corn) || 0));
        this.inventory.sugarcane = Math.max(
          0,
          Math.floor(Number(parsed.inventory.sugarcane) || 0)
        );
        this.inventory.durian = Math.max(
          0,
          Math.floor(Number(parsed.inventory.durian) || 0)
        );
      }
      if (parsed.upgrades) {
        this.upgrades.backpackLevel = Math.max(
          0,
          Math.floor(Number(parsed.upgrades.backpackLevel) || 0)
        );
        this.upgrades.toolLevel = Math.max(
          0,
          Math.floor(Number(parsed.upgrades.toolLevel) || 0)
        );
        this.upgrades.bootsLevel = Math.max(
          0,
          Math.floor(Number(parsed.upgrades.bootsLevel) || 0)
        );
        this.upgrades.armorLevel = Math.max(
          0,
          Math.floor(Number(parsed.upgrades.armorLevel) || 0)
        );
      }
      if (parsed.tools) {
        this.tools.hasKnife = Boolean(parsed.tools.hasKnife);
        this.tools.hasStick = Boolean(parsed.tools.hasStick);
      }
      if (parsed.equippedWeapon === 'knife' && this.tools.hasKnife) {
        this.equippedWeapon = 'knife';
      } else if (parsed.equippedWeapon === 'stick' && this.tools.hasStick) {
        this.equippedWeapon = 'stick';
      } else if (this.tools.hasStick) {
        this.equippedWeapon = 'stick';
      } else if (this.tools.hasKnife) {
        this.equippedWeapon = 'knife';
      } else {
        this.equippedWeapon = 'none';
      }
    } catch {
      // Ignore corrupted localStorage cleanly
    }
  }

  public applyCloudThiefProfile(profile: {
    money: number;
    upgrades: {
      backpackLevel: number;
      toolLevel: number;
      bootsLevel: number;
      armorLevel: number;
      hasKnife: boolean;
      hasStick: boolean;
      equippedWeapon: EquippedWeapon;
    };
  }): void {
    this.money = Math.max(0, Math.floor(profile.money));
    this.upgrades.backpackLevel = Math.max(0, Math.min(5, Math.floor(profile.upgrades.backpackLevel)));
    this.upgrades.toolLevel = Math.max(0, Math.min(5, Math.floor(profile.upgrades.toolLevel)));
    this.upgrades.bootsLevel = Math.max(0, Math.min(5, Math.floor(profile.upgrades.bootsLevel)));
    this.upgrades.armorLevel = Math.max(0, Math.min(5, Math.floor(profile.upgrades.armorLevel)));
    this.tools.hasKnife = Boolean(profile.upgrades.hasKnife);
    this.tools.hasStick = Boolean(profile.upgrades.hasStick);
    if (profile.upgrades.equippedWeapon === 'knife' && this.tools.hasKnife) {
      this.equippedWeapon = 'knife';
    } else if (profile.upgrades.equippedWeapon === 'stick' && this.tools.hasStick) {
      this.equippedWeapon = 'stick';
    } else if (this.tools.hasStick) {
      this.equippedWeapon = 'stick';
    } else if (this.tools.hasKnife) {
      this.equippedWeapon = 'knife';
    } else {
      this.equippedWeapon = 'none';
    }
    this.stamina = this.getMaxStamina();
    this.events.onWeaponChanged?.(this.equippedWeapon);
  }

  public resetSave(): void {
    this.money = 0;
    this.hp = this.maxHp;
    this.inventory = { corn: 0, sugarcane: 0, durian: 0 };
    this.upgrades = { backpackLevel: 0, toolLevel: 0, bootsLevel: 0, armorLevel: 0 };
    this.tools = { hasKnife: false, hasStick: false };
    this.equippedWeapon = 'none';
    this.stamina = this.getMaxStamina();
    this.save();
    this.events.onWeaponChanged?.('none');
  }
}
