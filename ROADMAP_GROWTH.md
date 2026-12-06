# Kế Hoạch Phát Triển, Thu Hút Người Chơi & Kiếm Tiền — Đạo Chích Nông Sản 3D

> **Lợi thế cốt lõi hiện tại:** Chủ đề *trộm ngô / mía / sầu riêng lúc nửa đêm bị bò & sói rượt* cực kỳ gần gũi, dễ gây cười; chạy trực tiếp trên trình duyệt (không cần tải app); đã có sẵn 52 skin `.gltf`, chế độ PvP 2 phe **10 Bảo Vệ / 5 Trộm** tự động bù Bot thời gian thực (1 người vào cũng chơi vui ngay), lưu tiến trình trên Neon PostgreSQL.

---

## 1. Lộ Trình Tính Năng Tiếp Theo (Theo Thứ Tự Ưu Tiên)

### Giai đoạn A — Chặn rớt người chơi ngay lúc mới vào *(Ưu tiên cao nhất trước khi kéo traffic)*

1. **Chơi Ngay Không Cần Đăng Ký (Quick-Play Guest):**
   - Với web game, yêu cầu đăng ký tài khoản ngay màn hình đầu làm rớt **70–80%** người chơi mới.
   - Bổ sung nút **"Chơi Ngay (Khách)"** vào trận Online trong ~3 giây bằng guest token tạm.
   - Chỉ khi người chơi muốn giữ tiền lâu dài, đua top hoặc mở skin VIP mới hiện gợi ý *"Liên kết / Lưu tài khoản vĩnh viễn"*.

2. **Điều Khiển Mobile (Touch Joystick & Nút Hành Động):**
   - Hơn **70%** lượng truy cập từ TikTok / Facebook Reels / Zalo mở link bằng điện thoại.
   - Bổ sung cần gạt di chuyển ảo (Virtual Joystick bên trái), vuốt xoay camera bên phải, cùng cụm nút nhanh: **Nhảy, Chạy, Đèn pin, Hái/Shop, Đánh/Bắn**, kèm tối ưu FPS cho GPU di động.

3. **Hệ Thống Nhiều Phòng (Multi-Room) & Link Mời Bạn (`?room=ABCD`):**
   - Tách server từ 1 phòng đơn thành nhiều phòng song song (mỗi phòng chuẩn **15 người: 10 Bảo Vệ / 5 Trộm**, đầy tự mở phòng mới).
   - Bổ sung **Phòng Riêng + Nút Copy Link Mời Bạn** để nhóm bạn học, đồng nghiệp, Discord hoặc Streamer rủ nhau vào chơi chung trong 1 cú click.

---

### Giai đoạn B — Tăng độ giữ chân (Retention) & tạo khoảnh khắc viral

4. **Chế Độ Ván Đấu 6 Phút + Bảng Tổng Kết MVP + Bảng Xếp Hạng (Leaderboard Neon DB):**
   - Chia thành từng trận có đồng hồ đếm ngược (5–7 phút), cuối trận hiện bảng vinh danh:
     - **Vua Đạo Chích** (kiếm nhiều tiền / trộm nhiều Sầu Riêng nhất trận).
     - **Khắc Tinh Của Trộm** (bắt/hạ gục nhiều Trộm nhất trận).
   - Lưu **Bảng Xếp Hạng Tuần / Tháng** trên Neon PostgreSQL để người chơi cày điểm và chụp ảnh khoe.

5. **Sự Kiện Ngẫu Nhiên Trong Trận (Dynamic Map Events):**
   - Mỗi 2–3 phút kích hoạt 1 sự kiện làm nóng bản đồ:
     - **Sầu Riêng Hoàng Kim ($150):** Mọc phát sáng giữa bản đồ, hiện ký hiệu cho cả 2 phe đổ xô tới tranh giành.
     - **Đêm Trăng Máu:** Sói chạy nhanh hơn, tiền thưởng bán nông sản và bắt trộm nhân đôi (`x2`) trong 60 giây.

6. **Vật Phẩm Chiến Thuật & Quick-Chat / Emote Hài Hước:**
   - **Phe Trộm:**
     - *Mồi thịt:* Ném đánh lạc hướng Sói trong 4 giây.
     - *Bom khói:* Che chắn tầm nhìn tia đèn pin Bảo Vệ.
     - *Đá ném:* Tạo tiếng động giả ở hướng khác để lừa cảm biến Bảo Vệ.
   - **Phe Bảo Vệ:**
     - *Bẫy kẹp chân:* Đặt ẩn gần ruộng Sầu Riêng để giữ chân Trộm 2.5 giây.
     - *Còi hú báo động:* Đánh dấu vị trí Trộm gần nhất cho toàn đội Bảo Vệ trong 5 giây.
   - **Quick-Chat & Emote âm thanh hài:** Phím tắt hô câu vui (*"Tha em anh ơi!"*, *"Gâu gâu!"*, *"Lêu lêu!"*) kèm điệu nhảy trên 52 model `.gltf` để dễ tạo clip viral.

---

## 2. Chiến Lược Thu Hút Người Chơi (Marketing 0 Đồng)

### Kênh 1 — Video Ngắn (TikTok / YouTube Shorts / Facebook Reels)
- **Thế mạnh:** Chủ đề *đi trộm sầu riêng/ngô bị sói rượt* cực hợp văn hóa giải trí Việt Nam và dễ tạo clip 15–30 giây.
- **2 format nội dung hiệu quả nhất:**
  1. **Nhật ký Dev (Devlog):** *"Ngày 1 tự code game 3D đi trộm sầu riêng lúc nửa đêm chơi chung trên web..."* → cộng đồng cực thích góp ý tính năng và vào test thử.
  2. **Highlight hài hước cùng nhóm bạn:** Nấp bụi cây nín thở khi đèn pin Bảo Vệ quét ngang, tưởng thoát thì bị Sói đánh hơi lao vào cắn chạy tán loạn.
- **Thông điệp gắn kèm:** *"Miễn phí — Bấm link chơi ngay trên Web, không cần tải, chơi được cả trên máy tính trường/công ty!"*

### Kênh 2 — Các Cổng Web Game Quốc Tế (Traffic Tự Nhiên Khổng Lồ)
- Làm thêm tùy chọn chuyển ngôn ngữ **Tiếng Anh** (ví dụ: *Midnight Farm Heist 3D*), sau đó nộp game lên:
  - **[CrazyGames](https://developer.crazygames.com)** & **[Poki](https://sdk.poki.com):** 2 nền tảng lớn nhất cho web game 3D WebGL/Three.js; nếu được duyệt, nền tảng tự phân phối **hàng chục nghìn lượt chơi/ngày** miễn phí.
  - **itch.io**, **Y8**, **Newgrounds**.
  - **Discord Activities:** Cho phép người chơi mở game trực tiếp ngay trong phòng voice chat Discord cùng bạn bè.

### Kênh 3 — Cộng Đồng & Micro-Streamers
- Chia sẻ vào các hội nhóm tìm *game web chơi chung cùng bạn bè* (tệp người chơi *Gartic.io, Krunker.io, Among Us, Goose Goose Duck*).
- Nhắn tin gửi link mời các YouTuber / TikToker tầm trung (5k–50k follow) tổ chức **Custom Room 15 người (10 Bảo Vệ vs 5 Trộm)** chơi trực tiếp cùng viewer trên livestream.

---

## 3. Cách Kiếm Tiền Bền Vững (Monetization — Không Pay-to-Win)

### Cách 1 — Quảng Cáo Có Thưởng (Rewarded Video Ads) *(Ra tiền sớm nhất)*
- **Nguyên tắc:** Không đặt banner che màn hình chơi, không popup đột ngột gây khó chịu.
- Tích hợp **Rewarded Video Ads** (qua **CrazyGames SDK / Poki SDK** khi lên cổng game, hoặc **Google AdSense for Games / AdinPlay** trên web tự host). Người chơi **tự nguyện** xem video 15–30s để đổi thưởng:
  - **x2 tiền** cho chuyến bán nông sản vừa hoàn thành.
  - **Hồi sinh không bị rơi 50% balo** (giới hạn 1 lần/trận).
  - **Dùng thử Sói Lv.5 hoặc Skin hiếm** trong 10 phút.
- *Lưu ý doanh thu:* Lượt chơi từ Mỹ/Châu Âu trên CrazyGames/Poki có eCPM (~$5–$15) cao gấp **5–10 lần** traffic chỉ ở Việt Nam.

### Cách 2 — Bán Vật Phẩm Mỹ Phẩm (Cosmetics)
- Tận dụng sẵn kho **52 model `.gltf`** hiện có:
  - Miễn phí ~15–20 nhân vật cơ bản.
  - ~30 nhân vật đẹp/độc (Ninja, Pirate, Knight, Superhero...) cho mở khóa bằng **Tiền cày trong game** hoặc **Nạp mở nhanh**.
- Mở rộng thêm mặt hàng chỉ mang tính thẩm mỹ (giữ game công bằng):
  - **Màu tia đèn pin VIP** (tím neon, đỏ máu, cầu vồng, ánh vàng hoàng kim).
  - **Skin Sói & Bò đặc biệt** (Sói Tuyết, Sói Bóng Đêm, Bò Giáp Vàng).
  - **Hiệu ứng bước chạy, Emote đặc biệt & Huy hiệu VIP cạnh tên.**
- **Cổng thanh toán:**
  - Việt Nam: **VietQR / PayOS / SePay** (webhook tự động cộng vật phẩm vào Neon DB trong ~5 giây).
  - Quốc tế: **Stripe / Xsolla / Discord In-App Purchases**.

### Cách 3 — Chia Sẻ Doanh Thu (Rev-Share) & Ủng Hộ (Donate)
- **Ngắn hạn:** Đặt nút nhỏ *"Mời dev ly cà phê (VietQR / BuyMeACoffee)"*, tặng **Huy hiệu Nhà Tài Trợ** cạnh tên nhân vật.
- **Trung & dài hạn:** Ký chia sẻ doanh thu (thường 50/50) với **CrazyGames / Poki**, hoặc phát hành trên **Discord Activities** (tích hợp sẵn thanh toán của Discord).

---

## 4. Lưu Ý Hạ Tầng Khi Có Người Chơi Thật

- **Tránh lỗi ngủ đông (Cold Start) trên Render Free Tier:** Gói miễn phí sẽ tắt server sau 15 phút không có truy cập khiến người chơi mới phải chờ 30–50 giây (rất dễ thoát trang). Khi bắt đầu đăng video kéo traffic, nên chuyển backend lên gói chạy 24/7 giá rẻ (**$5–$7/tháng** trên Render Starter, Railway, Fly.io hoặc VPS Singapore/Việt Nam để ping `< 30ms`).
- **Tối ưu phòng & băng thông:** Giới hạn tối đa 15 người/phòng (Multi-room) để giữ tải CPU và băng thông Socket.IO ổn định khi lượng người chơi tăng đột biến.
- **Giữ bản Offline luôn hoạt động:** Đảm bảo dù server bảo trì hay quá tải, người chơi mới vẫn vào trải nghiệm được chế độ Offline 10 Bảo Vệ / 5 Trộm ngay lập tức.
