/**
 * Auto-generated & curated manifest of all 3D .gltf/.glb character models
 * located in `/public/gltf/` (exact case-sensitive filenames for Linux/Vercel!).
 */

export interface CharacterModelEntry {
  id: string;
  fileName: string;
  url: string;
  displayName: string;
  /** Optional per-model Y-axis facing offset in radians (0 = faces +Z). */
  rotationY: number;
  /** Normalized height in meters (feet grounded at y = 0). */
  targetHeight: number;
  category: 'civilian' | 'guard' | 'fantasy' | 'animal' | 'special';
}

const RAW_GLTF_FILES: readonly string[] = [
  'BaseCharacter.gltf',
  'BlueSoldier_Female.gltf',
  'BlueSoldier_Male.gltf',
  'Casual2_Female.gltf',
  'Casual2_Male.gltf',
  'Casual3_Female.gltf',
  'Casual3_Male.gltf',
  'Casual_Bald.gltf',
  'Casual_Female.gltf',
  'Casual_Male.gltf',
  'Chef_Female.gltf',
  'Chef_Hat.gltf',
  'Chef_Male.gltf',
  'Cow.gltf',
  'Cowboy_Female.gltf',
  'Cowboy_Hair.gltf',
  'Cowboy_Male.gltf',
  'Doctor_Female_Old.gltf',
  'Doctor_Female_Young.gltf',
  'Doctor_Male_Old.gltf',
  'Doctor_Male_Young.gltf',
  'Elf.gltf',
  'Goblin_Female.gltf',
  'Goblin_Male.gltf',
  'Kimono_Female.gltf',
  'Kimono_Male.gltf',
  'Knight_Golden_Female.gltf',
  'Knight_Golden_Male.gltf',
  'Knight_Male.gltf',
  'Ninja_Female.gltf',
  'Ninja_Male.gltf',
  'Ninja_Male_Hair.gltf',
  'Ninja_Sand.gltf',
  'Ninja_Sand_Female.gltf',
  'OldClassy_Female.gltf',
  'OldClassy_Male.gltf',
  'Pirate_Female.gltf',
  'Pirate_Male.gltf',
  'Pug.gltf',
  'Soldier_Female.gltf',
  'Soldier_Male.gltf',
  'Suit_Female.gltf',
  'Suit_Male.gltf',
  'VikingHelmet.gltf',
  'Viking_Female.gltf',
  'Viking_Male.gltf',
  'Witch.gltf',
  'Wizard.gltf',
  'Wolf.gltf',
  'Worker_Female.gltf',
  'Worker_Male.gltf',
  'Zombie_Female.gltf',
  'Zombie_Male.gltf',
] as const;

/**
 * Per-file rotationY overrides (radians) in case any newly dropped .gltf faces -Z instead of +Z.
 * Verified via node matrix inspection: Cow.gltf, Wolf.gltf, and all Quaternius characters face +Z (0).
 */
export const MODEL_ROTATION_Y_OVERRIDES: Record<string, number> = {
  'Wolf.gltf': 0,
  'Cow.gltf': 0,
};

function formatDisplayName(fileName: string): string {
  return fileName
    .replace(/\.(gltf|glb)$/i, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyCategory(fileName: string): CharacterModelEntry['category'] {
  const low = fileName.toLowerCase();
  if (low.includes('cow.') || low.includes('pug') || low.includes('dog') || low.includes('wolf')) {
    return 'animal';
  }
  if (low.includes('soldier') || low.includes('knight') || low.includes('viking')) {
    return 'guard';
  }
  if (
    low.includes('elf') ||
    low.includes('goblin') ||
    low.includes('witch') ||
    low.includes('wizard') ||
    low.includes('zombie') ||
    low.includes('ninja') ||
    low.includes('pirate')
  ) {
    return 'fantasy';
  }
  if (low.includes('chef') || low.includes('doctor') || low.includes('worker') || low.includes('cowboy')) {
    return 'special';
  }
  return 'civilian';
}

export const CHARACTER_CATALOG: CharacterModelEntry[] = RAW_GLTF_FILES.map((fileName) => {
  const id = fileName.replace(/\.(gltf|glb)$/i, '');
  const isWolf = fileName === 'Wolf.gltf';
  return {
    id,
    fileName,
    url: `/gltf/${fileName}`,
    displayName: formatDisplayName(fileName),
    rotationY: MODEL_ROTATION_Y_OVERRIDES[fileName] ?? 0,
    targetHeight: isWolf ? 0.85 : 1.7,
    category: classifyCategory(fileName),
  };
});

/** Pool of random models for Bot Thieves (all models EXCEPT Cow.gltf and Wolf.gltf). */
export const THIEF_BOT_MODEL_FILES: string[] = CHARACTER_CATALOG.filter(
  (e) => e.fileName !== 'Cow.gltf' && e.fileName !== 'Wolf.gltf'
).map((e) => e.fileName);

const BY_EXACT_FILE = new Map<string, CharacterModelEntry>();
const BY_LOWER_KEY = new Map<string, CharacterModelEntry>();

for (const entry of CHARACTER_CATALOG) {
  BY_EXACT_FILE.set(entry.fileName, entry);
  BY_LOWER_KEY.set(entry.fileName.toLowerCase(), entry);
  BY_LOWER_KEY.set(entry.id.toLowerCase(), entry);
}

/**
 * Finds the first matching model entry by case-insensitive exact stem or keyword list.
 */
export function findCatalogModelByKeywords(keywords: string[]): CharacterModelEntry | null {
  for (const kw of keywords) {
    const exact = BY_LOWER_KEY.get(kw.toLowerCase());
    if (exact) return exact;
  }
  for (const kw of keywords) {
    const low = kw.toLowerCase();
    const partial = CHARACTER_CATALOG.find((e) => e.id.toLowerCase().includes(low));
    if (partial) return partial;
  }
  return null;
}

/** Resolves any filename or id (case-insensitive) to a valid catalog entry, or null. */
export function resolveCatalogEntry(nameOrFile?: string | null): CharacterModelEntry | null {
  if (!nameOrFile) return null;
  const trimmed = nameOrFile.trim();
  if (!trimmed) return null;
  return BY_EXACT_FILE.get(trimmed) ?? BY_LOWER_KEY.get(trimmed.toLowerCase()) ?? null;
}

// Auto-matched default models (exact case-sensitive filenames for Linux/Vercel!)
export const DEFAULT_NPC_MODEL_ENTRY: CharacterModelEntry | null =
  resolveCatalogEntry('Cow.gltf') ?? findCatalogModelByKeywords(['cow']);

export const DEFAULT_DOG_MODEL_ENTRY: CharacterModelEntry | null =
  resolveCatalogEntry('Wolf.gltf') ??
  findCatalogModelByKeywords(['wolf', 'dog', 'husky', 'pug', 'hound']);

export const DEFAULT_THIEF_MODEL_ENTRY: CharacterModelEntry =
  resolveCatalogEntry('Casual_Male.gltf') ?? CHARACTER_CATALOG[0];

export const DEFAULT_GUARD_MODEL_ENTRY: CharacterModelEntry =
  resolveCatalogEntry('BlueSoldier_Male.gltf') ?? CHARACTER_CATALOG[0];

const CHARACTER_STORAGE_KEY = 'dao_chich_selected_character_v1';

export function getSavedCharacterFileName(): string {
  try {
    const stored = window.localStorage.getItem(CHARACTER_STORAGE_KEY);
    const resolved = resolveCatalogEntry(stored);
    if (resolved) return resolved.fileName;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_THIEF_MODEL_ENTRY.fileName;
}

export function saveCharacterFileName(fileName: string): string {
  const resolved = resolveCatalogEntry(fileName) ?? DEFAULT_THIEF_MODEL_ENTRY;
  try {
    window.localStorage.setItem(CHARACTER_STORAGE_KEY, resolved.fileName);
  } catch {
    // Ignore storage errors
  }
  return resolved.fileName;
}
