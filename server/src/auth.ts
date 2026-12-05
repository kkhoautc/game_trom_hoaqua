import { Router, type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { isDatabaseReady, query } from './db';
import { ensureBothProfiles } from './profile';

export interface JwtPayload {
  userId: number;
  username: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: JwtPayload;
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: Date;
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET chưa được cấu hình trong server/.env');
  }
  return secret;
}

export function signJwtToken(payload: JwtPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '7d' });
}

export function verifyJwtToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as jwt.JwtPayload;
  if (typeof decoded.userId !== 'number' || typeof decoded.username !== 'string') {
    throw new Error('Token payload không hợp lệ');
  }
  return { userId: decoded.userId, username: decoded.username };
}

export function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Thiếu token xác thực (Bearer token).' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Token trống.' });
    return;
  }

  try {
    req.auth = verifyJwtToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
  }
}

function validateCredentials(
  usernameRaw: unknown,
  passwordRaw: unknown
): { ok: true; username: string; password: string } | { ok: false; error: string } {
  if (typeof usernameRaw !== 'string' || typeof passwordRaw !== 'string') {
    return { ok: false, error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' };
  }
  const username = usernameRaw.trim();
  const password = passwordRaw;

  if (username.length < 3 || username.length > 24) {
    return { ok: false, error: 'Tên đăng nhập phải từ 3 đến 24 ký tự.' };
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
    return {
      ok: false,
      error: 'Tên đăng nhập chỉ được dùng chữ cái không dấu, số, gạch dưới (_) hoặc gạch ngang (-).',
    };
  }
  if (password.length < 4 || password.length > 72) {
    return { ok: false, error: 'Mật khẩu phải có từ 4 đến 72 ký tự.' };
  }

  return { ok: true, username, password };
}

export const authRouter = Router();

// Guard all auth endpoints when database is not yet configured/connected
authRouter.use((_req, res, next) => {
  if (!isDatabaseReady()) {
    res.status(503).json({
      error: 'Server chưa kết nối được Neon PostgreSQL. Vui lòng kiểm tra DATABASE_URL trong server/.env.',
    });
    return;
  }
  next();
});

// POST /api/auth/register
authRouter.post('/register', async (req: Request, res: Response) => {
  try {
    const check = validateCredentials(req.body?.username, req.body?.password);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const { username, password } = check;

    const existing = await query<{ id: number }>(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [username]
    );
    if (existing.rows.length > 0) {
      res.status(409).json({ error: `Tên tài khoản "${username}" đã tồn tại. Hãy chọn tên khác!` });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const inserted = await query<UserRow>(
      `INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id, username, created_at`,
      [username, passwordHash]
    );
    const user = inserted.rows[0];
    const profiles = await ensureBothProfiles(user.id);
    const token = signJwtToken({ userId: user.id, username: user.username });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        username: user.username,
        createdAt: user.created_at,
      },
      profiles,
    });
  } catch (err) {
    console.error('[Auth] Register error:', err);
    res.status(500).json({ error: 'Lỗi máy chủ khi đăng ký tài khoản.' });
  }
});

// POST /api/auth/login
authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const usernameRaw = req.body?.username;
    const passwordRaw = req.body?.password;
    if (typeof usernameRaw !== 'string' || typeof passwordRaw !== 'string') {
      res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
      return;
    }

    const username = usernameRaw.trim();
    if (!username || !passwordRaw) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ thông tin đăng nhập.' });
      return;
    }

    const found = await query<UserRow>(
      'SELECT id, username, password_hash, created_at FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [username]
    );
    if (found.rows.length === 0) {
      res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      return;
    }

    const user = found.rows[0];
    const valid = await bcrypt.compare(passwordRaw, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      return;
    }

    const profiles = await ensureBothProfiles(user.id);
    const token = signJwtToken({ userId: user.id, username: user.username });

    res.status(200).json({
      token,
      user: {
        id: user.id,
        username: user.username,
        createdAt: user.created_at,
      },
      profiles,
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Lỗi máy chủ khi đăng nhập.' });
  }
});

// GET /api/auth/me — Returns logged-in user + profiles for both 'thief' and 'guard' roles
authRouter.get('/me', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const found = await query<Pick<UserRow, 'id' | 'username' | 'created_at'>>(
      'SELECT id, username, created_at FROM users WHERE id = $1 LIMIT 1',
      [auth.userId]
    );

    if (found.rows.length === 0) {
      res.status(404).json({ error: 'Tài khoản không còn tồn tại.' });
      return;
    }

    const user = found.rows[0];
    const profiles = await ensureBothProfiles(user.id);

    res.status(200).json({
      user: {
        id: user.id,
        username: user.username,
        createdAt: user.created_at,
      },
      profiles,
    });
  } catch (err) {
    console.error('[Auth] /me error:', err);
    res.status(500).json({ error: 'Lỗi máy chủ khi tải hồ sơ người chơi.' });
  }
});
