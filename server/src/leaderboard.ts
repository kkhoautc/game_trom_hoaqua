import { isDatabaseReady, query } from './db';
import type { PlayerRole } from './profile';

export type LeaderboardPeriod = 'week' | 'month';

export interface LeaderboardRow {
  rank: number;
  userId: number;
  username: string;
  role: PlayerRole;
  moneyEarned: number;
  duriansStolen: number;
  thievesCaught: number;
  mvpWins: number;
  matchesPlayed: number;
}

export async function recordMatchLeaderboardEntry(entry: {
  userId: number;
  username: string;
  role: PlayerRole;
  moneyEarned: number;
  duriansStolen: number;
  thievesCaught: number;
  isMvp: boolean;
}): Promise<void> {
  if (!isDatabaseReady() || entry.userId < 0) return;
  if (
    entry.moneyEarned <= 0 &&
    entry.duriansStolen <= 0 &&
    entry.thievesCaught <= 0 &&
    !entry.isMvp
  ) {
    return;
  }

  try {
    await query(
      `
        INSERT INTO match_leaderboard_entries
          (user_id, username, role, money_earned, durians_stolen, thieves_caught, mvp_wins)
        VALUES ($1, $2, $3, $4, $5, $6, $7);
      `,
      [
        entry.userId,
        entry.username,
        entry.role,
        Math.max(0, Math.floor(entry.moneyEarned)),
        Math.max(0, Math.floor(entry.duriansStolen)),
        Math.max(0, Math.floor(entry.thievesCaught)),
        entry.isMvp ? 1 : 0,
      ]
    );
  } catch (err) {
    console.error('[Leaderboard] Failed recording match entry:', err);
  }
}

export async function getLeaderboard(
  period: LeaderboardPeriod,
  role: PlayerRole,
  limit = 20
): Promise<LeaderboardRow[]> {
  if (!isDatabaseReady()) return [];

  const days = period === 'month' ? 30 : 7;
  const orderClause =
    role === 'thief'
      ? 'SUM(money_earned) DESC, SUM(durians_stolen) DESC, SUM(mvp_wins) DESC'
      : 'SUM(thieves_caught) DESC, SUM(money_earned) DESC, SUM(mvp_wins) DESC';

  const res = await query<{
    user_id: number;
    username: string;
    money_earned: string;
    durians_stolen: string;
    thieves_caught: string;
    mvp_wins: string;
    matches_played: string;
  }>(
    `
      SELECT
        e.user_id,
        MAX(e.username) AS username,
        SUM(e.money_earned)::TEXT AS money_earned,
        SUM(e.durians_stolen)::TEXT AS durians_stolen,
        SUM(e.thieves_caught)::TEXT AS thieves_caught,
        SUM(e.mvp_wins)::TEXT AS mvp_wins,
        COUNT(*)::TEXT AS matches_played
      FROM match_leaderboard_entries e
      WHERE e.role = $1
        AND e.created_at >= NOW() - ($2::INT * INTERVAL '1 day')
      GROUP BY e.user_id
      ORDER BY ${orderClause}
      LIMIT $3;
    `,
    [role, days, Math.min(50, Math.max(1, limit))]
  );

  if (res.rows.length > 0) {
    return res.rows.map((r, idx) => ({
      rank: idx + 1,
      userId: Number(r.user_id),
      username: r.username,
      role,
      moneyEarned: Number(r.money_earned) || 0,
      duriansStolen: Number(r.durians_stolen) || 0,
      thievesCaught: Number(r.thieves_caught) || 0,
      mvpWins: Number(r.mvp_wins) || 0,
      matchesPlayed: Number(r.matches_played) || 0,
    }));
  }

  // Friendly fallback to lifetime player_profiles stats if no timed matches completed yet in this window
  const fallbackOrder =
    role === 'thief'
      ? `COALESCE((p.stats->>'totalEarned')::INT, p.money) DESC, p.money DESC`
      : `COALESCE((p.stats->>'thievesCaught')::INT, 0) DESC, COALESCE((p.stats->>'totalEarned')::INT, p.money) DESC`;

  const fb = await query<{
    user_id: number;
    username: string;
    money_earned: string;
    crops_stolen: string;
    thieves_caught: string;
  }>(
    `
      SELECT
        u.id AS user_id,
        u.username,
        GREATEST(p.money, COALESCE((p.stats->>'totalEarned')::INT, 0))::TEXT AS money_earned,
        COALESCE((p.stats->>'cropsStolen')::INT, 0)::TEXT AS crops_stolen,
        COALESCE((p.stats->>'thievesCaught')::INT, 0)::TEXT AS thieves_caught
      FROM player_profiles p
      JOIN users u ON u.id = p.user_id
      WHERE p.role = $1
        AND (
          p.money > 0
          OR COALESCE((p.stats->>'totalEarned')::INT, 0) > 0
          OR COALESCE((p.stats->>'thievesCaught')::INT, 0) > 0
          OR COALESCE((p.stats->>'cropsStolen')::INT, 0) > 0
        )
      ORDER BY ${fallbackOrder}
      LIMIT $2;
    `,
    [role, Math.min(50, Math.max(1, limit))]
  );

  return fb.rows.map((r, idx) => ({
    rank: idx + 1,
    userId: Number(r.user_id),
    username: r.username,
    role,
    moneyEarned: Number(r.money_earned) || 0,
    duriansStolen: 0,
    thievesCaught: Number(r.thieves_caught) || 0,
    mvpWins: 0,
    matchesPlayed: 0,
  }));
}
