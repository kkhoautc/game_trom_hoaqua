# PLAN: Nâng Cấp "ĐẠO CHÍCH NÔNG SẢN 3D" Lên Online Multiplayer (2 Phe + Neon PostgreSQL)

## 1. Kiến trúc tổng thể (Client-Server Realtime)
- **Frontend (giữ nguyên gốc dự án hiện tại):** Vite 6 + TypeScript + Three.js + Tailwind CSS v4 + `socket.io-client`.
- **Backend (tạo mới thư mục `/server`):** Node.js + TypeScript (`tsx`) + Express + `socket.io` + `pg` (Neon PostgreSQL) + `bcryptjs` + `jsonwebtoken` + `cors` + `dotenv`.
- **Biến môi trường:**
  - `server/.env`: `DATABASE_URL=...`, `JWT_SECRET=...`, `PORT=3001`, `CLIENT_ORIGIN=http://localhost:5173`
  - `.env` (frontend): `VITE_SERVER_URL=http://localhost:3001`
- **Lưu ý kết nối Neon:** Cấu hình `pg.Pool` với `connectionString: process.env.DATABASE_URL` và `ssl: { rejectUnauthorized: false }` để tương thích tốt với Neon pooler.

## 2. Cơ sở dữ liệu PostgreSQL (Tự động khởi tạo bảng khi Server chạy)
Tạo script `server/src/db.ts` tự chạy `CREATE TABLE IF NOT EXISTS`:
1. **`users`**:
   - `id` (SERIAL PRIMARY KEY)
   - `username` (VARCHAR(32) UNIQUE NOT NULL)
   - `password_hash` (TEXT NOT NULL)
   - `created_at` (TIMESTAMP DEFAULT NOW())
2. **`player_profiles`** (lưu tiến trình riêng cho từng phe của mỗi tài khoản):
   - `user_id` (INT REFERENCES users(id) ON DELETE CASCADE)
   - `role` (VARCHAR(16) CHECK (role IN ('thief', 'guard')))
   - `money` (INT DEFAULT 0)
   - `upgrades` (JSONB DEFAULT '{}') — Lưu cấp độ dụng cụ, đèn pin, chó, balo, giày, giáp...
   - `stats` (JSONB DEFAULT '{}') — Số nông sản trộm được / số tên trộm đã bắt.
   - `PRIMARY KEY (user_id, role)`

## 3. Luồng Đăng nhập & Chọn Phe (`AuthOverlay.ts`)
- Khi vào web, hiển thị màn hình Đăng nhập / Đăng ký (Username + Password) ngay trên nền 3D đêm tối mờ phía sau.
- Hỗ trợ nút **"Chơi Offline (1 người)"** để giữ khả năng chơi như bản cũ nếu server chưa bật.
- Sau khi đăng nhập thành công (lưu JWT vào `localStorage`):
  - Hiện màn hình **Chọn Phe**:
    1. **Phe Ăn Trộm (Thief):** Hiện số tiền & cấp độ đồ trộm đã lưu trong DB.
    2. **Phe Bảo Vệ (Guard):** Hiện số tiền, cấp độ đèn pin & trạng thái Chó đã lưu trong DB.
  - Chọn phe xong -> kết nối Socket.IO vào phòng chơi chung (`join_game` kèm JWT + `role`).

## 4. Gameplay 2 Phe & Hệ thống Nâng cấp

### A. Phe Ăn Trộm (`role: 'thief'`)
- **Giữ nguyên 100% cơ chế hiện tại:** Hái Ngô ($15), mua Dao chặt Mía ($60 -> bán $30), mua Gậy khều Sầu Riêng ($180 -> bán $80), nâng cấp Balo / Mài dụng cụ giảm ồn / Giày / Áo giáp, bật/tắt đèn pin `[F]` (36m), chui bụi cây ẩn nấp, nhảy rào `[Space]`, đánh choáng `[1]/[2] + [Q]/Click` (làm choáng cả Người chơi Bảo Vệ lẫn Chó bảo vệ).
- Khi bán nông sản hoặc mua nâng cấp -> gửi yêu cầu lên Server để xác thực và lưu thẳng vào bảng `player_profiles` trên PostgreSQL (thay cho `localStorage`).

### B. Phe Bảo Vệ (`role: 'guard'`)
- **Trang bị mặc định:**
  - **Đèn pin Bảo Vệ (`[F]`):** Mặc định BẬT khi vào game, tia sáng xanh cyan, tầm chiếu cơ bản `36m`.
  - **Súng tuần tra (Click chuột trái / `[Q]`):** Bắn đạn phát sáng về hướng tâm ngắm (cooldown `1.2s`, tốc độ đạn nhanh, sát thương `25 HP` trước giáp).
  - **Thính giác & Cảm biến:** Nhận cảnh báo (vòng sóng âm + tiếng chó sủa nhẹ / chỉ hướng) nếu có Ăn Trộm đang hái nông sản trong bán kính tiếng ồn của họ, hoặc khi tia đèn pin của Ăn Trộm soi trúng Bảo Vệ / giao cắt tia đèn pin.
  - **Bị đánh choáng:** Nếu bị Ăn Trộm đánh trúng bằng Dao hoặc Gậy, Bảo Vệ bị choáng `3.5s` (khóa di chuyển và không bắn được, màn hình rung/mờ nhẹ).
  - **Nhảy rào (`[Space]`):** Có thể nhảy qua hàng rào gỗ `1.2m` giống Ăn Trộm.
- **Kinh tế Bảo Vệ:**
  - Bắn trúng Ăn Trộm: `+$15`.
  - Hạ gục Ăn Trộm (HP về 0): `+$80` + `50%` giá trị nông sản trong balo Ăn Trộm rơi ra.
  - Lương tuần tra: `+$10` mỗi 25 giây khi đang di chuyển ngoài trạm.
- **Cửa Hàng Bảo Vệ (`[B]` tại Trạm Bảo Vệ / Khu An Toàn):**
  | Vật phẩm / Nâng cấp | Tác dụng | Giá |
  | --- | --- | --- |
  | 🔦 **Nâng cấp Đèn Pin** (Cấp 0 → 5) | Tăng khoảng cách chiếu sáng (`36m → 44m → 52m → 60m → 68m → 76m`) & mở rộng góc chiếu (`22° → 32°`) | `$80 / $160 / $280 / $450 / $700` |
  | 🐕 **Mua Chó Bảo Vệ** | Mở khóa 1 chú Chó đi theo Bảo Vệ, tự động đánh hơi xuyên bụi cây ẩn nấp và lao vào cắn Ăn Trộm gần nhất | `$150` |
  | 🦴 **Nâng cấp Chó** (Cấp 1 → 5) | Tăng tốc độ chạy (`10 → 15 m/s`), tầm đánh hơi xuyên bụi (`14m → 30m`), sát thương cắn (`12 → 26 HP`) và giảm thời gian bị Ăn Trộm đánh choáng (`3.5s → 1.5s`) | `$100 / $200 / $350 / $550` |
  | 👟 **Giày Tuần Tra** (Cấp 0 → 5) | Tăng tốc chạy (`+8%/cấp`) & thể lực tối đa (`+20/cấp`) | `$90 / $180 / $300 / $480 / $700` |
  | 🔫 **Nâng cấp Súng** (Cấp 0 → 5) | Giảm thời gian hồi đạn (`1.2s → 0.75s`) & tăng tốc độ đạn | `$120 / $240 / $400 / $600 / $850` |

## 5. Đồng bộ Realtime (Socket.IO) & Chống giật lag
- **Map Seed đồng bộ:** Server tạo 1 `mapSeed` cố định cho phòng. `WorldBuilder.ts` dùng bộ sinh số ngẫu nhiên theo seed (Mulberry32) để mọi client dựng bản đồ 4x4 giống hệt nhau 100%.
- **Đồng bộ Trạng thái Nông sản:** Mỗi cây có `cropId`. Khi Ăn Trộm hái xong -> emit `crop:harvest` -> Server ẩn quả ở mọi client khác và tự phát sự kiện `crop:respawn` sau 20 giây.
- **Đồng bộ Nhân vật (20Hz):** Client gửi vị trí `(x, y, z)`, góc xoay `yaw`, trạng thái (`isMoving`, `isSprinting`, `isFlashlightOn`, `flashlightRange`, `isHidingInBush`, `activeWeapon`, `isStunned`, `hp`) mỗi `50ms`. Các client khác dùng **Linear Interpolation (lerp)** để vẽ người chơi khác mượt ở 60-144 FPS.
- **Ẩn nấp bụi cây Online:** Nếu Ăn Trộm đang ở trong bụi (`isHidingInBush = true`), người chơi Bảo Vệ sẽ **không thấy tên/chấm trên minimap** và nhân vật bị ẩn mờ trong bụi; nhưng **Chó của Bảo Vệ** vẫn đánh hơi được, sủa báo động và lao thẳng tới bụi cây đó!
- **Chó của Bảo Vệ:** Khi Bảo Vệ đã mua Chó, client Bảo Vệ (hoặc Server) điều khiển AI Chó bám theo chủ, phát hiện Ăn Trộm trong tầm đánh hơi (xuyên bụi), nhảy rào đuổi cắn và đồng bộ vị trí Chó qua `dog:sync` cho mọi người chơi cùng thấy.
- **Chiến đấu PvP:**
  - Bảo Vệ bắn -> emit `combat:shoot` -> Server phát tia đạn cho mọi client & xử lý trúng đạn (`player:hit`), trừ HP, cộng tiền cho Bảo Vệ, xử lý rơi 50% nông sản khi Ăn Trộm chết.
  - Ăn Trộm đánh Dao/Gậy -> emit `combat:melee` -> nếu trong tầm đánh trúng Bảo Vệ hoặc Chó -> áp dụng hiệu ứng choáng (`stunnedUntil`).
- **AI NPC dự phòng (Hybrid Mode):** Khi số người chơi Bảo Vệ online `< 3`, vẫn giữ lại một số ít NPC AI (ví dụ 4 bảo vệ tuần tra) để bản đồ không bị trống trải khi test 1-2 người; tự động giảm bớt AI khi có nhiều người chơi Bảo Vệ tham gia.

## 6. Cấu trúc thư mục mở rộng
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example
│   └── src/
│       ├── index.ts          # Express + Socket.IO server
│       ├── db.ts             # Kết nối Neon PostgreSQL & auto-migrate bảng
│       ├── auth.ts           # API /api/auth/register, /api/auth/login, JWT middleware
│       ├── profile.ts        # API & helper load/save tiền và nâng cấp theo role
│       └── GameRoom.ts       # Quản lý phòng, mapSeed, đồng bộ vị trí, nông sản, chiến đấu PvP, Chó
└── src/
    ├── network/
    │   ├── ApiClient.ts      # Gọi REST API đăng nhập, đăng ký, lấy profile
    │   └── SocketClient.ts   # Quản lý Socket.IO, gửi/nhận trạng thái 20Hz & sự kiện PvP
    ├── game/
    │   ├── RemotePlayerManager.ts # Render & nội suy (lerp) người chơi khác + Chó của Bảo Vệ + Pool SpotLight
    │   ├── SeededRandom.ts   # PRNG Mulberry32 cho WorldBuilder đồng bộ giữa mọi client
    │   └── ... (cập nhật WorldBuilder, Player, GameState, ProceduralAssets, NPCManager)
    └── ui/
        ├── AuthOverlay.ts    # Màn hình Đăng nhập / Đăng ký + Chọn Phe (Ăn Trộm / Bảo Vệ)
        └── ShopModal.ts      # Hỗ trợ 2 chế độ Shop riêng cho Ăn Trộm và Bảo Vệ