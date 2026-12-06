import crypto from 'crypto';
import { createDefaultUserProfiles, type UserProfiles } from './profile';

export interface GuestSessionRecord {
  guestId: string;
  userId: number; // Always negative (< 0) so it never collides with PostgreSQL serial user IDs
  username: string;
  profiles: UserProfiles;
  createdAt: string;
  lastSeenAt: number;
}

const GUEST_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours idle cleanup

class GuestStoreImpl {
  private readonly byGuestId = new Map<string, GuestSessionRecord>();
  private nextGuestUserId = -1;

  constructor() {
    setInterval(() => {
      this.cleanupExpired();
    }, 15 * 60 * 1000).unref();
  }

  private sanitizeNickname(raw?: unknown): string {
    if (typeof raw === 'string') {
      const cleaned = raw
        .trim()
        .replace(/[^a-zA-Z0-9_\-\sÀ-ỹ]/g, '')
        .slice(0, 18)
        .trim();
      if (cleaned.length >= 2) return cleaned;
    }
    const num = Math.floor(1000 + Math.random() * 9000);
    return `Khach_${num}`;
  }

  public createGuest(nicknameRaw?: unknown): GuestSessionRecord {
    const guestId = `g_${crypto.randomBytes(6).toString('hex')}`;
    const userId = this.nextGuestUserId--;
    const username = this.sanitizeNickname(nicknameRaw);
    const now = Date.now();
    const record: GuestSessionRecord = {
      guestId,
      userId,
      username,
      profiles: createDefaultUserProfiles(),
      createdAt: new Date(now).toISOString(),
      lastSeenAt: now,
    };
    this.byGuestId.set(guestId, record);
    return record;
  }

  public getOrRestoreGuest(
    guestId: string,
    userId: number,
    username: string
  ): GuestSessionRecord {
    const existing = this.byGuestId.get(guestId);
    if (existing) {
      existing.lastSeenAt = Date.now();
      return existing;
    }
    // If server restarted while client still held a valid signed guest JWT, restore seamlessly!
    const safeUserId = userId < 0 ? userId : this.nextGuestUserId--;
    if (safeUserId <= this.nextGuestUserId) {
      this.nextGuestUserId = safeUserId - 1;
    }
    const now = Date.now();
    const restored: GuestSessionRecord = {
      guestId,
      userId: safeUserId,
      username: this.sanitizeNickname(username),
      profiles: createDefaultUserProfiles(),
      createdAt: new Date(now).toISOString(),
      lastSeenAt: now,
    };
    this.byGuestId.set(guestId, restored);
    return restored;
  }

  public getGuest(guestId: string): GuestSessionRecord | undefined {
    const rec = this.byGuestId.get(guestId);
    if (rec) rec.lastSeenAt = Date.now();
    return rec;
  }

  public deleteGuest(guestId: string): void {
    this.byGuestId.delete(guestId);
  }

  private cleanupExpired(): void {
    const cutoff = Date.now() - GUEST_TTL_MS;
    for (const [id, rec] of this.byGuestId.entries()) {
      if (rec.lastSeenAt < cutoff) {
        this.byGuestId.delete(id);
      }
    }
  }
}

export const guestStore = new GuestStoreImpl();
