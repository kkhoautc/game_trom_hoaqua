import type { PlayerRole } from './profile';

export type MatchPhase = 'playing' | 'summary';
export type MapEventKind = 'none' | 'golden_durian' | 'blood_moon';
export type TacticalGadgetKey = 'bait' | 'smoke' | 'clone' | 'trap' | 'whistle';
export type EmotePresetId = 'mercy' | 'taunt' | 'bark' | 'durian' | 'halt' | 'dance';

export interface MatchStateSnapshot {
  matchNumber: number;
  phase: MatchPhase;
  remainingSec: number;
  durationSec: number;
}

export interface MatchMvpThief {
  username: string;
  moneyEarned: number;
  duriansStolen: number;
  cropsStolen: number;
  isGuest?: boolean;
}

export interface MatchMvpGuard {
  username: string;
  thievesCaught: number;
  hitsLanded: number;
  moneyEarned: number;
  isGuest?: boolean;
}

export interface MatchScoreboardEntry {
  username: string;
  role: PlayerRole;
  moneyEarned: number;
  highlightLabel: string;
  isMvp: boolean;
}

export interface MatchSummaryPayload {
  matchNumber: number;
  roomCode: string;
  nextMatchInSec: number;
  thiefMvp: MatchMvpThief | null;
  guardMvp: MatchMvpGuard | null;
  scoreboard: MatchScoreboardEntry[];
}

export interface MapEventState {
  kind: MapEventKind;
  remainingSec: number;
  rewardMultiplier: number;
  wolfSpeedMultiplier: number;
  goldenDurian: {
    id: string;
    x: number;
    z: number;
    value: number;
  } | null;
}

export interface SerializedMeatBait {
  id: string;
  ownerSocketId: string;
  x: number;
  z: number;
  remainingSec: number;
}

export interface SerializedSmokeCloud {
  id: string;
  ownerSocketId: string;
  x: number;
  z: number;
  radius: number;
  remainingSec: number;
}

export interface SerializedDecoyClone {
  id: string;
  ownerSocketId: string;
  ownerName: string;
  modelFile: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  isJumping: boolean;
  remainingSec: number;
}

export interface SerializedBearTrap {
  id: string;
  ownerSocketId: string;
  x: number;
  z: number;
  remainingSec: number;
}

export interface SerializedWhistleMark {
  id: string;
  targetId: string;
  targetName: string;
  x: number;
  z: number;
  remainingSec: number;
  reason: 'whistle' | 'trap';
}

export interface TacticalWorldSnapshot {
  baits: SerializedMeatBait[];
  smokes: SerializedSmokeCloud[];
  clones: SerializedDecoyClone[];
  traps: SerializedBearTrap[];
  whistleMarks: SerializedWhistleMark[];
}

export interface EmoteBroadcastPayload {
  senderSocketId: string;
  senderName: string;
  role: PlayerRole;
  emoteId: EmotePresetId;
  text: string;
  x: number;
  z: number;
  danceSec: number;
}

export const EMOTE_PRESETS: Record<EmotePresetId, { text: string; danceSec: number }> = {
  mercy: { text: '😱 Tha em anh ơi!!', danceSec: 0 },
  taunt: { text: '😜 Lêu lêu bắt được không!', danceSec: 1.6 },
  bark: { text: '🐺 Gâu gâu! Chạy đi!', danceSec: 0 },
  durian: { text: '🍈 Sầu riêng của tao!', danceSec: 1.2 },
  halt: { text: '🚨 Đứng lại tên trộm kia!', danceSec: 0 },
  dance: { text: '💃 Nhảy múa trêu ngươi!', danceSec: 2.4 },
};
