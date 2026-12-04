# PLAN: Game 3D "Đạo Chích Nông Sản" (Three.js + TypeScript)

## 1. Tech Stack & Nguyên tắc bắt buộc
- **Framework:** Vite + TypeScript + Three.js + Tailwind CSS.
- **Zero External Assets:** KHÔNG dùng file .glb, .fbx, .png, .mp3 từ ngoài.
  - Toàn bộ mô hình 3D dựng bằng Procedural Geometry trong Three.js (Low-Poly style, flatShading: true).
  - Toàn bộ âm thanh tổng hợp bằng Web Audio API (`AudioContext`).
- **Tối ưu hiệu năng:** Dùng `THREE.InstancedMesh` hoặc tái sử dụng Geometry/Material cho hàng trăm cây ngô, mía, sầu riêng để giữ ổn định 60 FPS.
- **Lưu tiến trình:** Lưu tiền, nâng cấp vào `localStorage`.

## 2. Cấu trúc thư mục
src/
├── main.ts                 # Khởi tạo app, gắn canvas và UI
├── types.ts                # Interface: CropType, UpgradeState, NPCState
├── game/
│   ├── Engine.ts           # Scene, Camera, Renderer, Ánh sáng chiều tà/đêm, GameLoop
│   ├── ProceduralAssets.ts # Factory tạo mesh 3D: Nhân vật, NPC có súng, Ngô, Mía, Sầu riêng, Quầy Shop, Hàng rào
│   ├── WorldBuilder.ts     # Dựng mặt đất, phân vùng 4 khu vực, sinh cây có tọa độ & collision đơn giản
│   ├── Player.ts           # Di chuyển WASD, Shift (Stamina), Camera TPS bám sau, Animation chân tay, Hái trộm [E]
│   ├── NPCManager.ts       # AI FSM (PATROL -> ALERT -> CHASE_SHOOT -> RETURN), tầm nhìn hình nón, bắn đạn tracer
│   ├── AudioSynth.ts       # Web Audio API: Tiếng chó sủa cảnh báo, tiếng súng, bước chân, hái đồ, tiếng xu
│   └── GameState.ts        # Quản lý Tiền, Balo, HP, Stamina, Upgrade stats, Save/Load
└── ui/
    ├── HUD.ts              # Thanh HP, Stamina, Balo, Tiền, Cảnh báo nguy hiểm, Thanh progress khi hái, Minimap 2D
    └── ShopModal.ts        # Modal bán nông sản nhanh & mua nâng cấp dụng cụ

## 3. Chi tiết kỹ thuật các module quan trọng

### A. Đồ họa Procedural (`ProceduralAssets.ts`)
- **Cây Ngô:** Thân trụ xanh lá + lá mảnh xòe ra + 1-2 bắp ngô vàng hình trụ bo đầu. Khi bị hái -> ẩn bắp ngô và đếm ngược 20s để mọc lại.
- **Cây Mía:** Cụm 3-4 đốt trụ xanh vàng/tím xếp sát nhau + tán lá nhọn trên đỉnh.
- **Cây Sầu Riêng:** Thân gỗ nâu cao + tán lá cầu đa giác xanh đậm + 2-3 quả cầu gai (IcosahedronGeometry xanh vàng) treo dưới tán hoặc rụng gốc.
- **Nhân vật & NPC:** Kiểu khối hộp Low-Poly (đầu, thân, 2 tay, 2 chân). NPC đội nón lá hoặc mũ bảo vệ, tay cầm khẩu súng (2 khối trụ ghép chữ L), trên đầu có biểu tượng cảnh báo (`!` màu đỏ khi phát hiện).
- **Khu Cửa Hàng:** Mái tôn/nhà nhỏ, bảng hiệu sáng, vòng tròn phát sáng trên mặt đất đánh dấu Safe Zone.

### B. AI NPC & Hệ thống Bắn (`NPCManager.ts`)
- **FSM 4 trạng thái:**
  1. `PATROL`: Đi tuần qua danh sách điểm (waypoints) quanh ruộng được phân công.
  2. `ALERT`: Khi người chơi vào vùng phát hiện (khoảng cách <= 18m và góc nhìn <= 110 độ, không bị vật cản che) và không ở trong Safe Zone -> Phát ngay âm thanh **chó sủa cảnh báo**, hiện dấu `!` trên đầu NPC, khựng 0.5s rồi chuyển sang `CHASE_SHOOT`.
  3. `CHASE_SHOOT`: Chạy đuổi theo người chơi. Khi khoảng cách <= 14m, cứ mỗi 1.5s bắn 1 viên đạn (mesh tia sáng vàng bay nhanh hướng về người chơi, có độ lệch nhẹ để người chơi né được khi chạy zic-zac). Trúng đạn mất 20 HP (giảm theo áo giáp) + nháy đỏ màn hình.
  4. `RETURN`: Nếu người chơi chạy vào Safe Zone hoặc ra khỏi tầm truy đuổi (> 30m) trong 4 giây -> Ngừng đuổi, quay về tuần tra.
- **Xử lý khi hết máu (0 HP):** Rơi mất 50% nông sản trong balo, hồi sinh ngay tại Safe Zone với 100% HP (không mất tiền hay dụng cụ đã mua).

### C. Âm thanh Procedural (`AudioSynth.ts`)
- **Tiếng chó sủa cảnh báo (`playDogBarkAlert`):** Tạo chuỗi 3 tiếng sủa dồn dập (mỗi tiếng cách nhau 180ms). Mỗi tiếng dùng oscillator `sawtooth` trượt tần số nhanh từ 380Hz xuống 110Hz trộn với bandpass white noise để ra âm sắc gầm gừ/sủa rõ ràng, đủ giật mình để báo người chơi chạy.
- **Tiếng súng (`playGunshot`):** White noise burst có decay nhanh 150ms + sub-bass punch 120Hz -> 30Hz.
- **Tiếng thu hoạch / Bán đồ:** Âm thanh pop ngắn và chuỗi 2 nốt cao (C6 -> E6) kiểu máy tính tiền.

## 4. Lộ trình triển khai (6 Phases)
- **Phase 1:** Setup Vite + TS + Three.js + Tailwind. Tạo `Engine.ts`, mặt đất, ánh sáng hoàng hôn, nhân vật Low-Poly đi lại được (WASD + Shift + chuột xoay góc nhìn thứ 3).
- **Phase 2:** Xây dựng `ProceduralAssets.ts` & `WorldBuilder.ts` gồm Safe Zone, Ruộng Ngô, Ruộng Mía, Vườn Sầu Riêng với cây cối 3D rõ ràng và tối ưu FPS.
- **Phase 3:** Hệ thống thu hoạch (`Player.ts` + `GameState.ts` + `HUD.ts`): Lại gần cây hiện gợi ý `[E]`, giữ/nhấn `E` chạy thanh tiến trình, cộng vào balo, cây hết quả sẽ hồi sau 20s.
- **Phase 4:** Hệ thống AI NPC (`NPCManager.ts`): Tuần tra, phát hiện người chơi, đuổi theo, bắn đạn có va chạm trừ máu, hiệu ứng nháy đỏ, hồi sinh khi chết, tôn trọng Safe Zone.
- **Phase 5:** Hệ thống Âm thanh (`AudioSynth.ts`): Tích hợp tiếng chó sủa khi bị phát hiện, tiếng súng, bước chân, thu hoạch, giao dịch.
- **Phase 6:** Cửa hàng (`ShopModal.ts`) + Minimap 2D góc trên + Polish hiệu ứng (mũi tên chỉ về Safe Zone, nút tắt mở âm thanh, lưu `localStorage`).