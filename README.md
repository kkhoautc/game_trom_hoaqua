# 🌙 ĐẠO CHÍCH NÔNG SẢN 3D

Game hành động lén lút (Night Stealth) góc nhìn thứ 3 trên trình duyệt web, xây dựng bằng **Vite + TypeScript + Three.js + Tailwind CSS v4** theo tiêu chí **100% Zero External Assets** (toàn bộ mô hình 3D Low-Poly và âm thanh Web Audio API đều được sinh bằng code thủ tục).

---

## ✨ Tính Năng Nổi Bật

### 🗺️ Bản Đồ Đêm Tối 4×4 (16 Ruộng Đan Xen)
- Không gian đêm tối đen (`#020408`) với sương mù dày (`Fog 6–44m`) và hệ thống ánh sáng thực.
- **16 khu ruộng** (`4×4`, mỗi ruộng `32m × 32m`) trồng đan xen **Ngô**, **Mía**, **Sầu Riêng**, ngăn cách bởi hàng rào gỗ `1.2m` (có thể nhảy vượt qua) và bụi cây hoang dã rậm rạp.
- Mỗi ván chơi người chơi xuất hiện **ngẫu nhiên giữa một rừng Ngô**, kèm **Người Thu Mua (Khu An Toàn)** đứng gần đó với ngọn đèn vàng treo cao làm mốc định hướng.

### 🌽 Lộ Trình Trộm Nông Sản & Nâng Cấp
| Nông sản | Giá bán | Yêu cầu dụng cụ | Hồi mọc |
| --- | --- | --- | --- |
| 🌽 **Bắp Ngô** | `$15 / bắp` | Hái tay miễn phí | 20 giây |
| 🎋 **Cây Mía** | `$30 / bó` | **Dao Chặt Mía** (`$60`) | 20 giây |
| 🍈 **Sầu Riêng** | `$80 / quả` | **Gậy Khều Sầu Riêng** (`$180`) | 20 giây |

- **4 hệ thống nâng cấp** (tối đa Cấp 5, tự động lưu `localStorage`):
  - 🎒 **Balo Lớn:** Tăng sức chứa (`12` → `52` ô).
  - ✨ **Mài Dụng Cụ & Giảm Ồn:** Tăng tốc độ hái (`+25%/cấp`) và giảm bán kính tiếng động (`12m → 9m → 7m → 5m → 4m → 3.5m`).
  - 👟 **Giày Chạy Bộ:** Tăng tốc chạy (`+10%/cấp`) và thể lực tối đa (`+20/cấp`).
  - 🛡️ **Áo Giáp Chống Đạn:** Giảm sát thương đạn từ bảo vệ (`-15%/cấp`).

### 🔦 Cơ Chế Lén Lút (Night Stealth) & Ẩn Nấp
- **Đèn pin `[F]` tầm xa `36m`** (góc mở `22°`): soi rõ đường trong đêm nhưng sẽ **báo động ngay lập tức** nếu bạn soi trực tiếp vào NPC **hoặc tia đèn pin của bạn chạm vào tia đèn pin của NPC**!
- **Bụi to ẩn nấp ở rìa ruộng:** Chui vào bụi cây lớn để **che chắn và né hoàn toàn Bảo vệ**, nhưng **Chó bảo vệ vẫn đánh hơi thấy bạn trong bụi cây**.
- **Nhảy vượt rào `[Space]`:** Vật lý trọng lực thực (đỉnh nhảy `1.75m`) giúp nhảy mượt qua hàng rào gỗ `1.2m`.

### 👮 24 NPC Bảo Vệ, Chó Tốc Độ 2× & Chiến Đấu Cận Chiến
- **16 Chủ ruộng (Áo Vàng — Nón lá):** Trông coi từng ruộng riêng biệt, chỉ hoạt động và truy đuổi trong phạm vi **1.5× diện tích ruộng của họ** (đèn pin tia vàng ấm).
- **8 Bảo vệ tuần tra (Áo Xanh — Mũ bảo vệ):** Di chuyển nhanh hơn, tuần tra liên hoàn trong **cụm hình vuông 2×2 gồm 4 ruộng** và biết tự nhảy qua hàng rào (đèn pin tia xanh cyan).
- **4 Chó bảo vệ:** Đi theo 4 đội tuần tra áo xanh ở 4 góc bản đồ, chạy **gấp 2× tốc độ chủ (`12 m/s`)**, biết nhảy rào và đánh hơi xuyên bụi ẩn nấp.
- **Đổi vũ khí & Đánh choáng (`[1]` / `[2]` + `[Q]` / Click):**
  - 🔪 **Dao (`[1]`):** Tầm đánh `3.5m` — làm choáng Chó **`3.5s`** hoặc Bảo vệ **`5s`**.
  - 🪵 **Gậy (`[2]`):** Tầm đánh dài `4.8m` — làm choáng Chó **`4.5s`** hoặc Bảo vệ **`5s`**.
- **Hệ quả bị hạ gục:** Khi HP về `0`, rơi `50%` nông sản trong balo, đặt lại toàn bộ NPC và hồi sinh cạnh Người Thu Mua với `100% HP`.

### 🔊 Âm Thanh Tổng Hợp (Web Audio API) & HUD 2D
- Không dùng file `.mp3`/`.wav`: tổng hợp trực tiếp tiếng chó sủa 3 tiếng dồn dập khi phát hiện, tiếng súng, tiếng bước chân, tiếng nhảy, tiếng sột soạt hái trộm, tiếng công tắc đèn pin, tiếng vung dao/gậy, tiếng đánh choáng và tiếng thu tiền.
- **Minimap 2D góc trên phải** hiển thị trực tiếp 16 ruộng, bụi to ẩn nấp, Khu An Toàn, chấm vàng (Chủ ruộng), chấm xanh (Tuần tra 4 ruộng), kim cương cam (Chó) và vòng vàng khi mục tiêu bị choáng.

---

## 🎮 Điều Khiển

| Phím / Thao tác | Chức năng |
| --- | --- |
| `W` `A` `S` `D` / Phím mũi tên | Di chuyển nhân vật |
| `Shift` | Chạy nhanh (tiêu hao Thể Lực) |
| `Space` | Nhảy vượt hàng rào gỗ (`1.2m`) |
| `Chuột` (Click / Kéo) / `Cuộn` | Xoay camera góc nhìn thứ 3 / Zoom |
| `F` | Bật / Tắt đèn pin (`36m`) |
| `E` (Bấm hoặc Giữ) | Hái trộm nông sản / Giao dịch tại Người Thu Mua |
| `1` / `2` (hoặc click trên HUD) | Đổi vũ khí: `[1]` Dao / `[2]` Gậy (sau khi mua) |
| `Q` / Click chuột trái / Nút `Đánh` | Vung Dao/Gậy đánh choáng Chó hoặc Bảo vệ |
| `B` | Mở / Đóng Cửa Hàng (trong Khu An Toàn) |
| `M` | Bật / Tắt âm thanh |
| `ESC` | Mở khóa chuột / Đóng Cửa Hàng |

---

## 🛠️ Công Nghệ & Tối Ưu Hiệu Năng

- **Stack:** Vite 6, TypeScript 5.8, Three.js, Tailwind CSS v4.
- **Tối ưu GPU 70–144+ FPS:**
  - Hình học Low-Poly gọn nhẹ + dùng chung `BufferGeometry` & `InstancedMesh`.
  - Chuyển toàn bộ vật liệu sang `MeshLambertMaterial` phẳng (tối đen tự nhiên khi thiếu sáng, giảm tải fragment shader).
  - Chia bản đồ 4×4 thành **16 cụm không gian (`sectorChunks`)** tự ẩn ngoài sương mù `44m`, cùng cơ chế ẩn NPC/Chó ở xa `> 52m`.
  - **Pool 2 `SpotLight` động** tự gán cho 2 bảo vệ gần nhất thay vì tạo 24 nguồn sáng riêng lẻ.
  - Cache nền Minimap 2D bằng offscreen canvas, lược bỏ `backdrop-blur` trên HUD để tránh nghẽn compositor.

---

## 📂 Cấu Trúc Dự Án

```text
├── index.html                  # Khung HTML chứa canvas WebGL và lớp HUD
├── package.json                # Script dev / build / preview và dependencies
├── vite.config.ts              # Cấu hình Vite + Tailwind CSS v4
└── src/
    ├── main.ts                 # Điểm khởi chạy & game loop chính
    ├── types.ts                # Toàn bộ kiểu dữ liệu (NPC, Dog, Crop, HUD...)
    ├── style.css               # Tailwind CSS entrypoint
    ├── game/
    │   ├── Engine.ts           # Renderer WebGL, camera, sương mù đêm & bảo vệ FPS
    │   ├── ProceduralAssets.ts # Dựng 3D Low-Poly (Ngô, Mía, Sầu riêng, NPC, Chó, Vũ khí...)
    │   ├── WorldBuilder.ts     # Bản đồ 4×4, spatial chunking, bụi ẩn nấp & va chạm
    │   ├── Player.ts           # Điều khiển TPS, nhảy rào, đèn pin 36m & cận chiến
    │   ├── NPCManager.ts       # AI 16 Áo Vàng + 8 Áo Xanh (2×2) + 4 Chó 2× tốc độ
    │   ├── GameState.ts        # Balo, tiền, mở khóa dụng cụ, nâng cấp & localStorage
    │   └── AudioSynth.ts       # Tổng hợp hiệu ứng âm thanh bằng Web Audio API
    └── ui/
        ├── HUD.ts              # Giao diện chiến đấu, thanh vũ khí [1/2] & Minimap 2D
        └── ShopModal.ts        # Cửa hàng bán nhanh nông sản & mua dụng cụ/nâng cấp
```

---

## 🚀 Cài Đặt & Chạy Local

Yêu cầu: **Node.js >= 18**.

```bash
# 1. Cài đặt thư viện
npm install

# 2. Chạy môi trường phát triển (Hot Reload)
npm run dev

# 3. Kiểm tra TypeScript và build bản production (dist/)
npm run build

# 4. Xem trước bản build production
npm run preview
```

---

## ☁️ Deploy Lên Vercel

Dự án chạy hoàn toàn phía client và tương thích trực tiếp với **Vercel**:

1. Đăng nhập https://vercel.com bằng GitHub → chọn **Add New... → Project**.
2. Import repository `game_trom_hoaqua`.
3. Giữ cấu hình mặc định của Vite:
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Bấm **Deploy**.
