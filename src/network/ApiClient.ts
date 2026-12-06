import type { LeaderboardEntry, RoomRoster } from '../types';

export type PlayerRole = 'thief' | 'guard';

export interface AuthUser {
  id: number;
  username: string;
  isGuest?: boolean;
  createdAt: string;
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

export interface AuthResponse {
  token: string;
  user: AuthUser;
  profiles: UserProfiles;
}

export interface MeResponse {
  user: AuthUser;
  profiles: UserProfiles;
}

export interface HealthResponse {
  ok: boolean;
  service?: string;
  dbReady: boolean;
  timestamp?: string;
}

export interface RoomSummary {
  roomCode: string;
  isPrivate: boolean;
  playerCount: number;
  maxPlayers: number;
  mapSeed: number;
  roster: RoomRoster;
}

export interface RoomsListResponse {
  ok: boolean;
  totalOnlinePlayers: number;
  maxPlayersPerRoom: number;
  rooms: RoomSummary[];
}

const JWT_STORAGE_KEY = 'dao_chich_online_jwt_v1';

export class ApiClient {
  public readonly baseUrl: string;

  constructor(baseUrl?: string) {
    const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
    this.baseUrl = (baseUrl || envUrl || 'http://localhost:3001').replace(/\/+$/, '');
  }

  public getToken(): string | null {
    try {
      return window.localStorage.getItem(JWT_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  public setToken(token: string): void {
    try {
      window.localStorage.setItem(JWT_STORAGE_KEY, token);
    } catch {
      // Ignore storage quota errors
    }
  }

  public clearToken(): void {
    try {
      window.localStorage.removeItem(JWT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
    withAuth = false
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    };

    if (withAuth) {
      const token = this.getToken();
      if (!token) {
        throw new Error('Chưa có phiên đăng nhập.');
      }
      headers.Authorization = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers,
      });
    } catch {
      throw new Error(
        `Không thể kết nối máy chủ Online (${this.baseUrl}). Hãy kiểm tra server hoặc bấm "Chơi Offline".`
      );
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      if (response.status === 401 && withAuth) {
        this.clearToken();
      }
      const errMsg =
        body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `Yêu cầu thất bại (HTTP ${response.status}).`;
      throw new Error(errMsg);
    }

    return body as T;
  }

  public async checkHealth(): Promise<HealthResponse> {
    try {
      return await this.request<HealthResponse>('/api/health', { method: 'GET' });
    } catch {
      return { ok: false, dbReady: false };
    }
  }

  public async guestQuickPlay(nickname?: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/api/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ nickname }),
    });
    this.setToken(data.token);
    return data;
  }

  public async upgradeGuestAccount(
    username: string,
    password: string
  ): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      '/api/auth/upgrade-guest',
      {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      },
      true
    );
    this.setToken(data.token);
    return data;
  }

  public async register(username: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    this.setToken(data.token);
    return data;
  }

  public async login(username: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    this.setToken(data.token);
    return data;
  }

  public async getMe(): Promise<MeResponse> {
    return this.request<MeResponse>('/api/auth/me', { method: 'GET' }, true);
  }

  public async listRooms(): Promise<RoomsListResponse> {
    try {
      return await this.request<RoomsListResponse>('/api/rooms', { method: 'GET' });
    } catch {
      return { ok: false, totalOnlinePlayers: 0, maxPlayersPerRoom: 15, rooms: [] };
    }
  }

  public async getRoomInfo(
    roomCode: string
  ): Promise<{ ok: boolean; room?: RoomSummary; error?: string }> {
    try {
      return await this.request<{ ok: boolean; room: RoomSummary }>(
        `/api/rooms/${encodeURIComponent(roomCode.trim().toUpperCase())}`,
        { method: 'GET' }
      );
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Không tìm thấy phòng.',
      };
    }
  }

  public async createPrivateRoom(): Promise<{
    ok: boolean;
    room: RoomSummary;
    sharePath: string;
  }> {
    return this.request<{ ok: boolean; room: RoomSummary; sharePath: string }>('/api/rooms', {
      method: 'POST',
    });
  }

  public async getLeaderboard(
    period: 'week' | 'month',
    role: PlayerRole
  ): Promise<{
    ok: boolean;
    period: 'week' | 'month';
    role: PlayerRole;
    dbReady: boolean;
    entries: LeaderboardEntry[];
  }> {
    try {
      return await this.request(
        `/api/leaderboard?period=${encodeURIComponent(period)}&role=${encodeURIComponent(role)}`,
        { method: 'GET' }
      );
    } catch {
      return { ok: false, period, role, dbReady: false, entries: [] };
    }
  }
}
