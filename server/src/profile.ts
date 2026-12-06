import { query } from './db';

export type PlayerRole = 'thief' | 'guard';
export type CropType = 'corn' | 'sugarcane' | 'durian';
export type ThiefToolKey = 'knife' | 'stick';
export type ThiefUpgradeKey = 'backpackLevel' | 'toolLevel' | 'bootsLevel' | 'armorLevel';
export type GuardShopItemKey =
  | 'flashlightLevel'
  | 'buyDog'
  | 'dogLevel'
  | 'bootsLevel'
  | 'gunLevel';

export interface CropInventory {
  corn: number;
  sugarcane: number;
  durian: number;
}

export interface ThiefUpgrades {
  backpackLevel: number;
  toolLevel: number;
  bootsLevel: number;
  armorLevel: number;
  hasKnife: boolean;
  hasStick: boolean;
  equippedWeapon: 'none' | 'knife' | 'stick';
}

export interface GuardUpgrades {
  flashlightLevel: number;
  hasDog: boolean;
  dogLevel: number;
  bootsLevel: number;
  gunLevel: number;
}

export interface ThiefStats {
  cropsStolen: number;
  totalEarned: number;
  timesCaught: number;
}

export interface GuardStats {
  thievesCaught: number;
  hitsLanded: number;
  totalEarned: number;
}

export interface ThiefProfile {
  role: 'thief';
  money: number;
  upgrades: ThiefUpgrades;
  stats: ThiefStats;
}

export interface GuardProfile {
  role: 'guard';
  money: number;
  upgrades: GuardUpgrades;
  stats: GuardStats;
}

export interface UserProfiles {
  thief: ThiefProfile;
  guard: GuardProfile;
}

// =========================================================================
// SERVER-AUTHORITATIVE ECONOMY & UPGRADE CATALOGS (Matches PLAN_ONLINE.md)
// =========================================================================

export const CROP_SELL_PRICES: Record<CropType, number> = {
  corn: 15,
  sugarcane: 30,
  durian: 80,
};

export const THIEF_TOOL_COSTS: Record<ThiefToolKey, number> = {
  knife: 60,
  stick: 180,
};

export const THIEF_UPGRADE_COSTS: Record<ThiefUpgradeKey, readonly number[]> = {
  backpackLevel: [35, 65, 115, 200, 340],
  toolLevel: [45, 80, 140, 250, 440],
  bootsLevel: [50, 85, 150, 270, 480],
  armorLevel: [65, 115, 210, 370, 660],
};

export const GUARD_BUY_DOG_COST = 150;

export const GUARD_UPGRADE_COSTS = {
  flashlightLevel: [80, 160, 280, 450, 700] as readonly number[], // Lv 0->5
  dogLevel: [100, 200, 350, 550] as readonly number[], // Lv 1->5 (4 upgrades after buying Lv 1)
  bootsLevel: [90, 180, 300, 480, 700] as readonly number[], // Lv 0->5
  gunLevel: [120, 240, 400, 600, 850] as readonly number[], // Lv 0->5
};

export function getGuardDogStats(dogLevel: number): {
  speed: number;
  sniffRange: number;
  biteDamage: number;
  stunDurationSec: number;
} {
  const lvl = Math.max(1, Math.min(5, Math.floor(dogLevel)));
  return {
    speed: 10 + (lvl - 1) * 1.25, // 10 -> 15 m/s
    sniffRange: 14 + (lvl - 1) * 4, // 14m -> 30m through bushes
    biteDamage: Math.round(12 + (lvl - 1) * 3.5), // 12 -> 26 HP raw
    stunDurationSec: Math.max(1.5, 3.5 - (lvl - 1) * 0.5), // 3.5s -> 1.5s
  };
}

export function getThiefBackpackCapacity(backpackLevel: number): number {
  return 12 + Math.max(0, Math.min(5, backpackLevel)) * 8;
}

export function getThiefDamageMultiplier(armorLevel: number): number {
  return Math.max(0.35, 1 - Math.max(0, Math.min(5, armorLevel)) * 0.15);
}

export function getGuardGunStats(gunLevel: number): {
  cooldownMs: number;
  bulletSpeed: number;
  rawDamage: number;
} {
  const lvl = Math.max(0, Math.min(5, Math.floor(gunLevel)));
  return {
    cooldownMs: Math.round(Math.max(0.75, 1.2 - lvl * 0.09) * 1000),
    bulletSpeed: 34 + lvl * 4,
    rawDamage: 25,
  };
}

export const DEFAULT_THIEF_UPGRADES: ThiefUpgrades = {
  backpackLevel: 0,
  toolLevel: 0,
  bootsLevel: 0,
  armorLevel: 0,
  hasKnife: false,
  hasStick: false,
  equippedWeapon: 'none',
};

export const DEFAULT_THIEF_STATS: ThiefStats = {
  cropsStolen: 0,
  totalEarned: 0,
  timesCaught: 0,
};

export const DEFAULT_GUARD_UPGRADES: GuardUpgrades = {
  flashlightLevel: 0,
  hasDog: false,
  dogLevel: 0,
  bootsLevel: 0,
  gunLevel: 0,
};

export const DEFAULT_GUARD_STATS: GuardStats = {
  thievesCaught: 0,
  hitsLanded: 0,
  totalEarned: 0,
};

export function createDefaultUserProfiles(): UserProfiles {
  return {
    thief: {
      role: 'thief',
      money: 0,
      upgrades: { ...DEFAULT_THIEF_UPGRADES },
      stats: { ...DEFAULT_THIEF_STATS },
    },
    guard: {
      role: 'guard',
      money: 0,
      upgrades: { ...DEFAULT_GUARD_UPGRADES },
      stats: { ...DEFAULT_GUARD_STATS },
    },
  };
}

interface ProfileRow {
  user_id: number;
  role: PlayerRole;
  money: number;
  upgrades: Record<string, unknown> | null;
  stats: Record<string, unknown> | null;
}

function normalizeThiefProfile(row?: ProfileRow): ThiefProfile {
  const u = (row?.upgrades ?? {}) as Partial<ThiefUpgrades>;
  const s = (row?.stats ?? {}) as Partial<ThiefStats>;
  const hasKnife = Boolean(u.hasKnife);
  const hasStick = Boolean(u.hasStick);
  let equippedWeapon: 'none' | 'knife' | 'stick' = 'none';
  if (u.equippedWeapon === 'knife' && hasKnife) equippedWeapon = 'knife';
  else if (u.equippedWeapon === 'stick' && hasStick) equippedWeapon = 'stick';
  else if (hasKnife) equippedWeapon = 'knife';
  else if (hasStick) equippedWeapon = 'stick';

  return {
    role: 'thief',
    money: Math.max(0, Math.floor(Number(row?.money ?? 0))),
    upgrades: {
      backpackLevel: Math.max(0, Math.min(5, Math.floor(Number(u.backpackLevel ?? 0)))),
      toolLevel: Math.max(0, Math.min(5, Math.floor(Number(u.toolLevel ?? 0)))),
      bootsLevel: Math.max(0, Math.min(5, Math.floor(Number(u.bootsLevel ?? 0)))),
      armorLevel: Math.max(0, Math.min(5, Math.floor(Number(u.armorLevel ?? 0)))),
      hasKnife,
      hasStick,
      equippedWeapon,
    },
    stats: {
      cropsStolen: Math.max(0, Math.floor(Number(s.cropsStolen ?? 0))),
      totalEarned: Math.max(0, Math.floor(Number(s.totalEarned ?? 0))),
      timesCaught: Math.max(0, Math.floor(Number(s.timesCaught ?? 0))),
    },
  };
}

function normalizeGuardProfile(row?: ProfileRow): GuardProfile {
  const u = (row?.upgrades ?? {}) as Partial<GuardUpgrades>;
  const s = (row?.stats ?? {}) as Partial<GuardStats>;
  const hasDog = Boolean(u.hasDog);
  const dogLevel = hasDog ? Math.max(1, Math.min(5, Math.floor(Number(u.dogLevel ?? 1)))) : 0;

  return {
    role: 'guard',
    money: Math.max(0, Math.floor(Number(row?.money ?? 0))),
    upgrades: {
      flashlightLevel: Math.max(0, Math.min(5, Math.floor(Number(u.flashlightLevel ?? 0)))),
      hasDog,
      dogLevel,
      bootsLevel: Math.max(0, Math.min(5, Math.floor(Number(u.bootsLevel ?? 0)))),
      gunLevel: Math.max(0, Math.min(5, Math.floor(Number(u.gunLevel ?? 0)))),
    },
    stats: {
      thievesCaught: Math.max(0, Math.floor(Number(s.thievesCaught ?? 0))),
      hitsLanded: Math.max(0, Math.floor(Number(s.hitsLanded ?? 0))),
      totalEarned: Math.max(0, Math.floor(Number(s.totalEarned ?? 0))),
    },
  };
}

/**
 * Ensures both 'thief' and 'guard' profile rows exist for the given user in PostgreSQL
 * and returns both normalized profiles.
 */
export async function ensureBothProfiles(userId: number): Promise<UserProfiles> {
  await query(
    `
      INSERT INTO player_profiles (user_id, role, money, upgrades, stats)
      VALUES
        ($1, 'thief', 0, $2::jsonb, $3::jsonb),
        ($1, 'guard', 0, $4::jsonb, $5::jsonb)
      ON CONFLICT (user_id, role) DO NOTHING;
    `,
    [
      userId,
      JSON.stringify(DEFAULT_THIEF_UPGRADES),
      JSON.stringify(DEFAULT_THIEF_STATS),
      JSON.stringify(DEFAULT_GUARD_UPGRADES),
      JSON.stringify(DEFAULT_GUARD_STATS),
    ]
  );

  return getUserProfiles(userId);
}

export async function getUserProfiles(userId: number): Promise<UserProfiles> {
  const res = await query<ProfileRow>(
    `SELECT user_id, role, money, upgrades, stats FROM player_profiles WHERE user_id = $1`,
    [userId]
  );

  const thiefRow = res.rows.find((r) => r.role === 'thief');
  const guardRow = res.rows.find((r) => r.role === 'guard');

  return {
    thief: normalizeThiefProfile(thiefRow),
    guard: normalizeGuardProfile(guardRow),
  };
}

export async function savePlayerProfile(
  userId: number,
  role: PlayerRole,
  money: number,
  upgrades: ThiefUpgrades | GuardUpgrades,
  stats: ThiefStats | GuardStats
): Promise<void> {
  // Guest players use negative in-memory userIds; skip PostgreSQL writes until upgraded!
  if (userId < 0) return;
  await query(
    `
      INSERT INTO player_profiles (user_id, role, money, upgrades, stats)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
      ON CONFLICT (user_id, role)
      DO UPDATE SET
        money = EXCLUDED.money,
        upgrades = EXCLUDED.upgrades,
        stats = EXCLUDED.stats;
    `,
    [userId, role, Math.max(0, Math.floor(money)), JSON.stringify(upgrades), JSON.stringify(stats)]
  );
}

// =========================================================================
// AUTHORITATIVE SHOP PURCHASE & TRANSACTION MUTATORS (persist to Neon DB)
// =========================================================================

export async function applyThiefBuyTool(
  userId: number,
  profile: ThiefProfile,
  tool: ThiefToolKey
): Promise<{ ok: boolean; error?: string; profile: ThiefProfile }> {
  const cost = THIEF_TOOL_COSTS[tool];
  if (tool === 'knife' && profile.upgrades.hasKnife) {
    return { ok: false, error: 'Bạn đã sở hữu Dao Chặt Mía rồi!', profile };
  }
  if (tool === 'stick' && profile.upgrades.hasStick) {
    return { ok: false, error: 'Bạn đã sở hữu Gậy Khều Sầu Riêng rồi!', profile };
  }
  if (profile.money < cost) {
    return { ok: false, error: `Cần $${cost} (còn thiếu $${cost - profile.money})!`, profile };
  }

  profile.money -= cost;
  if (tool === 'knife') {
    profile.upgrades.hasKnife = true;
    profile.upgrades.equippedWeapon = 'knife';
  } else {
    profile.upgrades.hasStick = true;
    profile.upgrades.equippedWeapon = 'stick';
  }

  await savePlayerProfile(userId, 'thief', profile.money, profile.upgrades, profile.stats);
  return { ok: true, profile };
}

export async function applyThiefBuyUpgrade(
  userId: number,
  profile: ThiefProfile,
  key: ThiefUpgradeKey
): Promise<{ ok: boolean; error?: string; newLevel?: number; profile: ThiefProfile }> {
  const costs = THIEF_UPGRADE_COSTS[key];
  const cur = profile.upgrades[key];
  if (cur >= costs.length) {
    return { ok: false, error: 'Đã đạt cấp tối đa!', profile };
  }
  const cost = costs[cur];
  if (profile.money < cost) {
    return { ok: false, error: `Cần $${cost} (còn thiếu $${cost - profile.money})!`, profile };
  }

  profile.money -= cost;
  profile.upgrades[key] = cur + 1;
  await savePlayerProfile(userId, 'thief', profile.money, profile.upgrades, profile.stats);
  return { ok: true, newLevel: profile.upgrades[key], profile };
}

export async function applyGuardShopPurchase(
  userId: number,
  profile: GuardProfile,
  item: GuardShopItemKey
): Promise<{ ok: boolean; error?: string; newLevel?: number; profile: GuardProfile }> {
  if (item === 'buyDog') {
    if (profile.upgrades.hasDog) {
      return { ok: false, error: 'Bạn đã sở hữu Chó Bảo Vệ rồi!', profile };
    }
    if (profile.money < GUARD_BUY_DOG_COST) {
      return {
        ok: false,
        error: `Cần $${GUARD_BUY_DOG_COST} (còn thiếu $${GUARD_BUY_DOG_COST - profile.money})!`,
        profile,
      };
    }
    profile.money -= GUARD_BUY_DOG_COST;
    profile.upgrades.hasDog = true;
    profile.upgrades.dogLevel = 1;
    await savePlayerProfile(userId, 'guard', profile.money, profile.upgrades, profile.stats);
    return { ok: true, newLevel: 1, profile };
  }

  if (item === 'dogLevel') {
    if (!profile.upgrades.hasDog) {
      return { ok: false, error: 'Hãy mua Chó Bảo Vệ ($150) trước khi nâng cấp!', profile };
    }
    const cur = Math.max(1, profile.upgrades.dogLevel);
    if (cur >= 5) {
      return { ok: false, error: 'Chó Bảo Vệ đã đạt cấp tối đa (Cấp 5)!', profile };
    }
    const cost = GUARD_UPGRADE_COSTS.dogLevel[cur - 1];
    if (profile.money < cost) {
      return { ok: false, error: `Cần $${cost} (còn thiếu $${cost - profile.money})!`, profile };
    }
    profile.money -= cost;
    profile.upgrades.dogLevel = cur + 1;
    await savePlayerProfile(userId, 'guard', profile.money, profile.upgrades, profile.stats);
    return { ok: true, newLevel: profile.upgrades.dogLevel, profile };
  }

  const costs = GUARD_UPGRADE_COSTS[item];
  const cur = profile.upgrades[item];
  if (cur >= costs.length) {
    return { ok: false, error: 'Đã đạt cấp tối đa (Cấp 5)!', profile };
  }
  const cost = costs[cur];
  if (profile.money < cost) {
    return { ok: false, error: `Cần $${cost} (còn thiếu $${cost - profile.money})!`, profile };
  }
  profile.money -= cost;
  profile.upgrades[item] = cur + 1;
  await savePlayerProfile(userId, 'guard', profile.money, profile.upgrades, profile.stats);
  return { ok: true, newLevel: profile.upgrades[item], profile };
}
