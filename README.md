# 🏹 Stickman Archer – Parabolic Battle

> **Game bắn cung 2D góc nhìn ngang với cơ chế vật lý quỹ đạo parabol chân thực, hệ thống buff cộng dồn không giới hạn, quái vật tiến hóa theo wave và âm thanh tổng hợp trực tiếp bằng Web Audio API.**

![Tech](https://img.shields.io/badge/HTML5-Canvas%202D-orange?style=flat-square)
![CSS](https://img.shields.io/badge/CSS3-Glassmorphism%20UI-blue?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-ES6%2B%20Vanilla-yellow?style=flat-square)
![Dependencies](https://img.shields.io/badge/Dependencies-Zero-brightgreen?style=flat-square)

---

## ✨ Tính năng nổi bật

- **Vật lý Parabol chuẩn xác**: Vận tốc ban đầu phụ thuộc lực kéo (`380 – 1120 px/s`), chịu gia tốc trọng trường liên tục (`GRAVITY = 720 px/s²`), mũi tên xoay theo vector vận tốc thực tế và đường ngắm chấm đứt phản ánh chính xác quỹ đạo bay.
- **Va chạm Swept-Segment chống xuyên**: Kiểm tra giao cắt đoạn thẳng (`prevPos → currPos`) với hình tròn đầu và hộp thân, đảm bảo không bị lọt khung hình ở tốc độ cao, hỗ trợ **Headshot (`×2.0` sát thương)** và **Bodyshot**.
- **Hệ thống Buff không giới hạn (`18` Buff)**: Cho phép sở hữu đồng thời tất cả loại buff và cộng dồn cấp độ vô hạn sau mỗi wave, tạo ra các combo như *Triple Arrow + Fire Arrow + Homing Arrow + Piercing Arrow + Explosive Arrow*.
- **Lá chắn tạm thời, Hồi % Máu & Nâng cấp Attack**:
  - **Lá chắn tạm thời (`Shield`)**: Hấp thụ sát thương trước khi trừ vào HP trong `22s`, hiển thị vòm năng lượng xung quanh nhân vật và thanh phụ trên HUD.
  - **Hồi % Máu**: Tự động hồi `10%+` Max HP sau mỗi wave, hồi máu khi hạ gục địch với buff *Bloodlust*, hoặc mua hồi `25%` Max HP tại Trạm Nâng Cấp.
  - **Nâng cấp Attack & Vàng (`🪙`)**: Kiếm Vàng từ tiêu diệt địch/qua wave để nâng cấp `+12% ATK` vĩnh viễn trong lượt chơi.
  - **Ngọc Tiếp Tế trên không (`SupplyOrb`)**: Xuất hiện từ Wave 2+ (`🛡️ +25 Shield`, `💚 +15% HP`, `⚔️ +35% ATK` trong `11s`); mũi tên bắn trúng sẽ kích hoạt hiệu ứng mà vẫn xuyên tiếp qua quỹ đạo.
- **Wave vô hạn & Độ khó tăng tiến**: Bục đứng và vị trí nhân vật được random không chồng lấn sau mỗi wave; từ Wave 3+ xuất hiện vật cản giữa sân và máu quái tăng dần theo công thức kết hợp tuyến tính + cấp số nhân.
- **Hiệu ứng & Âm thanh Web Audio API**: Trail mũi tên, particle nguyên tố, sóng xung kích nổ, số sát thương/điểm thưởng nổi, screen shake và âm thanh tổng hợp thời gian thực không cần file audio rời.
- **Lưu trữ LocalStorage**: Lưu tự động High Score, Highest Wave, Tổng tiêu diệt, Tổng mũi tên bắn, Headshots, Độ chính xác và Lịch sử dùng Buff (kèm nút **Reset Statistics**).

---

## 🎮 Điều khiển

| Thao tác | Chức năng |
| --- | --- |
| **Chuột trái: nhấn giữ & kéo ngược** (hoặc cảm ứng) | Ngắm hướng bắn và điều chỉnh lực kéo cung |
| **Thả chuột/tay** | Bắn mũi tên theo quỹ đạo parabol |
| **Kéo sát về điểm xuất phát (`< 18px`)** | Hủy phát bắn không tốn mũi tên |
| **Chế độ Sinh tồn: `A/D` hoặc `←/→`** | Di chuyển trái/phải |
| **Chế độ Sinh tồn: `W` hoặc `↑`** | Nhảy tối đa hai lần trước khi chạm đất |
| **Chuột trái** | Nhấp để bắn về phía con trỏ, hoặc kéo ngược để ngắm và bắn |
| **Lên cấp: `1` / `2` / `3`** | Chọn buff tương ứng trên thẻ |
| **`Esc` / `P`** hoặc nút **`⏸`** | Tạm dừng / Tiếp tục trận đấu |
| Nút **`🔊 / 🔇`** | Bật / Tắt âm thanh Web Audio |

## 🌄 Chế độ Sinh tồn địa hình vô tận

Chọn **Sinh tồn địa hình vô tận** tại menu để chạy qua địa hình được tạo liên tục và camera bám theo nhân vật. Quái xuất hiện theo đợt 1–4 con ở level đầu; số lượng đợt, giới hạn quái đang sống và HP đều tăng theo level. Mỗi chủng quái có EXP riêng, EXP mỗi mạng tăng 20% theo mỗi level. Mỗi lần lên cấp, chọn buff bằng phím `1`, `2`, `3` hoặc nhấp thẻ. Aegis Shield cộng lá chắn theo cấp buff (`+55` mỗi cấp); mỗi level người chơi nhận lượng lá chắn theo cấp Aegis, lá chắn cộng dồn không giới hạn và hết sau 22 giây. Đạt level 2 sẽ tự nhận **Homing Arrow Lv.1** cùng lựa chọn buff. Va chạm có vòng xung kích và tia lửa; cơ chế bắn parabol, hiệu ứng nguyên tố và ngọc tiếp tế dùng chung với chế độ gốc.

---

## 👾 Hệ thống Kẻ địch (`5` Chủng loại)

| Chủng loại | Tên | HP gốc | Giáp | Đặc điểm | Điểm cơ bản |
| --- | --- | :---: | :---: | --- | :---: |
| `normal` | **Scout** | `58` | `0%` | Cân bằng, tuần tra trên bục và bắn cung chuẩn | `100` |
| `fast` | **Runner** | `42` | `0%` | Di chuyển nhanh, có khả năng **né tên** từ Wave 3+ | `135` |
| `armored` | **Sentinel** | `86` | `45%` | Mang khiên thép giảm sát thương mũi tên thường | `165` |
| `tank` | **Brute** | `155` | `18%` | Kích thước lớn, máu dày, ném đạn nặng sát thương cao | `220` |
| `elite` | **Warlord** | `135` | `22%` | Có **khiên năng lượng**, né tên và bắn **2 tia** luân phiên | `340` |

> **Tăng tiến HP theo Wave**:
>
> $$\text{waveScale} = (1 + 0.18 \times (\text{wave} - 1)) \times 1.09^{\max(0,\, \text{wave} - 1)}$$

---

## ✨ Danh sách `18` Buff

### 🔥 Nhóm Nguyên tố
- **Fire Arrow**: Cộng sát thương lửa ban đầu và thiêu đốt DPS trong `3.2s`.
- **Ice Arrow**: Cộng sát thương băng, làm chậm địch (tối đa `84%`) và có tỷ lệ đóng băng từ cấp 3+.
- **Poison Arrow**: Gây độc cộng dồn trong `4.0s`, **xuyên qua giáp** kẻ địch.

### 🎯 Nhóm Điều hướng
- **Homing Arrow**: Tự uốn nhẹ quỹ đạo về phía kẻ địch gần nhất trong tầm (giới hạn góc xoay theo cấp).
- **Piercing Arrow**: Mũi tên xuyên qua nhiều mục tiêu (giữ `75%` sát thương sau mỗi lần xuyên).

### 🏹 Nhóm Số lượng
- **Double Arrow**: Bắn thêm `+1` mũi tên song song.
- **Triple Arrow**: Bắn thêm `+2` mũi tên tỏa hình quạt.
- **Multi Shot**: Cộng dồn `+1` mũi tên mỗi cấp (tối đa `11` mũi tên trong một loạt bắn).

### 💥 Nhóm Sức mạnh & Tấn công
- **Power Shot**: `+20%` sát thương cơ bản mỗi cấp.
- **Critical Shot**: `+15%` tỷ lệ chí mạng (trần `95%`) và tăng hệ số chí mạng.
- **Explosive Arrow**: Kích nổ gây sát thương diện rộng khi va chạm địch hoặc địa hình.
- **Quick Draw**: Giảm thời gian kéo cung đạt lực tối đa và giảm hồi chiêu bắn.
- **Rapid Fire**: Giảm thời gian hồi giữa các loạt bắn (tăng tốc độ tối đa đến `3.5×`).
- **Long Range**: `+14%` vận tốc phóng ban đầu mỗi cấp, đường bay căng hơn.
- **Combo Fury**: Mỗi loạt bắn trúng liên tiếp tăng Attack (tối đa 5 tầng; bắn trượt toàn loạt sẽ reset).

### 🛡️ Nhóm Phòng thủ & Sinh tồn
- **Aegis Shield**: Trong Sinh tồn, mỗi lần lên level nhận `+55` Shield cho mỗi cấp Aegis đã chọn; cộng dồn không giới hạn trong `22s`. Chế độ Wave cũng nhận `+55` Shield mỗi cấp Aegis khi bắt đầu wave.
- **Bloodlust**: Hạ gục địch hồi `%` Max HP và tăng thêm `%` hồi máu khi qua wave.
- **Iron Will**: Tăng `+15%` Max HP mỗi cấp và giảm sát thương nhận vào (tối đa `65%`).

---

## 🏆 Hệ thống Tính điểm

Điểm mỗi wave được tính theo công thức tổng hợp với giới hạn min/max cho các hệ số:

$$\text{Wave Score} = \text{BaseScore} \times \text{EffMult} \times \text{SpeedMult} \times \text{DistMult} + \text{ComboBonus} + \text{BuffBonus}$$

- **BaseScore**: Điểm hạ gục địch + Điểm trúng đích (`+25`) + Thưởng Headshot (`+150`).
- **Efficiency Multiplier** (`1.00× – 1.60×`): Thưởng theo số mũi tên đã dùng; clear wave bằng **1 mũi tên** nhận thêm `ONE ARROW CLEAR +500`.
- **Speed Multiplier** (`1.00× – 1.50×`): Thưởng theo tốc độ clear wave; dưới `10s` nhận thêm `SPEED BONUS +200`.
- **Distance Multiplier** (`1.00× – 1.35×`): Thưởng theo khoảng cách bắn trung bình (`LONG DISTANCE +100` khi `≥ 660px`).
- **Combo & Buff Bonus**: Cộng thưởng `MULTI KILL +250`, `PIERCE`, `HS STREAK` và thưởng cộng hưởng đa hệ buff.

---

## 🗂️ Cấu trúc dự án

```text
archer/
├── index.html   # Cấu trúc HUD, Canvas Arena và 7 màn hình giao diện
├── style.css    # Thiết kế giao diện indie 2D, responsive, animation nút & thẻ buff
├── game.js      # Engine game ES6+: Physics, Collision, Wave, Buff, Scoring, Audio, Renderer
└── README.md    # Tài liệu dự án
```

### Kiến trúc module trong `game.js`
- `StorageManager`: Đọc/ghi thống kê `localStorage` (`stickman_archer_parabolic_stats_v1`).
- `AudioManager`: Bộ tổng hợp âm thanh Web Audio API (không cần file âm thanh ngoài).
- `BuffSystem`: Quản lý danh sách buff không giới hạn và tính toán modifier chiến đấu.
- `CollisionSystem`: Thuật toán va chạm đoạn thẳng (`segmentIntersectsCircle`, `segmentIntersectsRect`).
- `ScoreSystem`: Tính điểm đa yếu tố, combo streak và thông báo thưởng.
- `WaveManager`: Sinh bục đứng không chồng lấn, vật cản từ Wave 3+ và độ khó quái tăng tiến.
- `Renderer`: Render Canvas 2D độ phân giải cao theo `devicePixelRatio` trên hệ tọa độ chuẩn `1280×720`.
- `Game`: Vòng lặp `requestAnimationFrame` theo `deltaTime`, quản lý trạng thái và luồng chơi.

---

## 🚀 Cách chạy game

Không cần cài đặt Node.js, bundler hay server phụ trợ:

1. Mở trực tiếp file **[index.html](./index.html)** bằng trình duyệt hiện đại (Chrome, Edge, Firefox, Safari).
2. Nhấn **Bắt đầu chiến đấu** và kéo cung để trải nghiệm!
