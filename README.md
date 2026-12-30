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
| **Di chuyển chuột & Bấm chuột trái** | Bấm là bắn ngay theo vị trí trỏ chuột (khi chưa có Homing Arrow hoặc chưa có địch), hoặc tự hướng về địch khi có Homing Arrow; giữ chuột để bắn liên tục |
| **Cảm ứng: kéo ngược & thả** | Kéo để chỉnh góc/lực ngắm quỹ đạo parabol; kéo về tâm để hủy |
| **Chế độ Sinh tồn: `A/D` hoặc `←/→`** | Di chuyển trái/phải |
| **Chế độ Sinh tồn: `W` hoặc `↑`** | Nhảy tối đa hai lần trước khi chạm đất |
| **Lên cấp (Địa hình vô tận): `1` / `2` / `3`** | Chỉ chọn buff bằng phím `1`, `2` hoặc `3` |
| **`Esc` / `P`** hoặc nút **`⏸`** | Tạm dừng / Tiếp tục trận đấu |
| Nút **`🔊 / 🔇`** | Bật / Tắt âm thanh Web Audio |

## 🌄 Chế độ Sinh tồn địa hình vô tận

Chọn **Sinh tồn địa hình vô tận** tại menu để chạy qua địa hình được tạo liên tục và camera bám theo nhân vật. Quái xuất hiện theo đợt tối đa **30 con/lượt** (giới hạn tổng quái sống không vượt quá **30**); cứ mỗi **5 level** xuất hiện **1 Boss Bé (`Mini Boss`)** và mỗi **10 level** xuất hiện **1 Boss Lớn (`Grand Boss`)** — người chơi có thể tiếp tục tích EXP lên cấp & chọn buff bình thường ngay cả khi Boss đang còn sống. Mỗi chủng quái có EXP riêng, EXP mỗi mạng tăng 20% theo mỗi level. Mỗi lần lên cấp, **chỉ có thể chọn buff bằng phím `1`, `2` hoặc `3`**. Aegis Shield cộng lá chắn theo cấp buff (`+55` mỗi cấp); mỗi level người chơi nhận lượng lá chắn theo cấp Aegis, lá chắn cộng dồn không giới hạn và hết sau 24 giây. Đạt level 2 sẽ tự nhận **Homing Arrow Lv.1**, nhưng **từ Level 5 trở đi `Homing Arrow` bị xóa khỏi buff đang sở hữu và danh sách chọn buff** để tăng thử thách kỹ năng ngắm bắn. Va chạm có vòng xung kích và tia lửa; cơ chế bắn parabol, hiệu ứng nguyên tố và ngọc tiếp tế dùng chung với chế độ gốc.

---

## 👾 Hệ thống Kẻ địch (`10` Chủng loại gồm Cận chiến & Boss + `18` Buff Địch)

| Chủng loại | Tên | HP gốc | Giáp | Đặc điểm & Kỹ năng riêng | Điểm cơ bản |
| --- | --- | :---: | :---: | --- | :---: |
| `normal` | **Scout** | `58` | `0%` | Cân bằng, tuần tra trên bục và bắn cung chuẩn | `100` |
| `fast` | **Runner** | `42` | `0%` | Di chuyển nhanh, có khả năng **né tên** từ Wave 3+ | `135` |
| `slayer` | **Blade Stalker** | `95` | `10%` | **Quái Cận chiến**: Áp sát ở chế độ Sinh tồn chém kiếm & tung sóng kiếm khí (`Blade Wave`) | `155` |
| `armored` | **Sentinel** | `86` | `45%` | Mang khiên thép giảm sát thương mũi tên thường | `165` |
| `tank` | **Brute** | `155` | `18%` | Kích thước lớn, máu dày, ném đạn nặng sát thương cao | `220` |
| `elite` | **Warlord** | `135` | `22%` | Có **khiên năng lượng**, né tên và bắn **2 tia** luân phiên | `340` |
| `miniboss` | **Phantom Mini Boss** | `950` | `30%` | Xuất hiện mốc **5, 25...**; 2 khiên, né tên, **Shadow Blink**, **Split Orb**, **Cuồng nộ** & gọi đệ | `850` |
| `melee_miniboss` | **Juggernaut Mini Boss** | `1180` | `35%` | **Mini Boss Cận chiến** mốc **15, 35...**; **Nhảy Bổ Địa Chấn** & **Xoáy Kiếm 3 Tia** | `920` |
| `boss` | **Celestial Grand Boss** | `2400` | `36%` | Boss Lớn tầm xa mốc **10, 30...**; 3 khiên (tự hồi khiên), **Mưa Thiên Thạch** & **Bão Đạn Hủy Diệt** | `1800` |
| `melee_boss` | **Titan Slayer Boss** | `2900` | `40%` | **Boss Lớn Cận chiến** mốc **20, 40...**; **Nhảy Bổ Địa Chấn**, **Bão Kiếm Khí** & chém kiếm | `2100` |
| `boss` / `melee_boss` *(bội số 20)* | **Apex Grand / Titan Boss** | `×108+` | `36–40%` | Xuất hiện tại **Wave/Level 20, 40, 60...**; 5 lớp khiên và **5 skill đặc biệt** hiển thị trực tiếp trên thanh Boss HUD | `5400+` |

### 😈 Hệ thống `18` Buff Phe Địch & Boss HUD Trực quan *(Không có Giáp Gai)*
- **🔥 Cuồng Bạo (`Berserk`)**: Tăng `+32%` sát thương và ra đòn nhanh hơn.
- **❄️ Băng Giá (`Frost Aura`)**: Đòn đánh / kiếm khí làm chậm người chơi nhẹ trong `2.0s` (`-25%` tốc chạy & `-15%` tốc độ nạp tên).
- **🌑 Ảo Ảnh (`Shadow Cloak`)**: Cho phép địch né pha ngắn có hồi chiêu (`3.4s`) kèm hiệu ứng chớp tím.
- **⚡ Quá Tải (`Overcharge`)**: Dưới `45%` HP kích hoạt tăng tốc độ, sát thương và (với Boss) nạp `+1` khiên năng lượng.
- **💚 Tái Sinh (`Regen`)**: Hồi `%` HP mỗi giây (có giới hạn tối đa cho Boss).
- **💨 Thần Tốc (`Haste`)**: Di chuyển & né tên nhanh hơn.
- **🛡️ Thiết Giáp (`Fortified`)**: Tăng thêm `+18%` giáp cơ bản.
- **🩸 Hút Máu (`Vampiric`)**: Đòn đánh / kiếm khí trúng người chơi hồi `%` HP cho địch.
- **⚔️ Liên Kích (`Swift Strike`)**: Giảm `25%` hồi chiêu tấn công và bắn/chém thêm `1` tia phụ xen kẽ.
- **🔮 Kết Giới (`Barrier Pulse`)**: Tự động tái tạo `+1` khiên năng lượng mỗi `8s`.
- **🔨 Chấn Động (`Heavy Impact`)**: Đòn đánh gây `+20%` sát thương và đẩy giật nhẹ người chơi.
- **🪨 Mình Đồng (`Iron Body`)**: Giảm `50%` sát thương DoT Cháy/Độc và giảm `60%` thời gian làm chậm/đóng băng.
- **☄️ Vũ Khí Lửa (`Flame Weapon`)**: Đòn trúng người chơi gây thiêu đốt âm ỉ trong `2.5s`.
- **🌪️ Lướt Gió (`Wind Step`)**: Tăng `+35%` tốc chạy và tăng tốc áp sát cận chiến.
- **🗿 Khổng Lồ (`Giant Growth`)**: Tăng kích thước `+18%`, `+28%` Max HP và `+12%` sát thương.
- **✨ Kháng Phép (`Arcane Ward`)**: Giảm `35%` sát thương nổ AoE và sét dây truyền.
- **💀 Khát Máu (`Blood Frenzy`)**: Khi HP địch hoặc người chơi dưới `50%`, tốc độ ra đòn tăng `+30%`.
- **🌌 Trọng Lực (`Gravity Shot`)**: Đạn to hơn `+25%` và kéo nhẹ người chơi về phía đạn bay.
- **Boss HUD Nâng cao**: Mọi **Mini Boss & Grand Boss** hiển thị đầy đủ trên màn hình: Tên, Hệ số HP, Trạng thái, **Thanh Máu**, **Toàn bộ Skill Đặc biệt** (tự sáng viền vàng khi Boss đang gồng chiêu đó!) và **Các Buff Địch đang sở hữu**.

> **Tăng tiến HP theo Wave & Hệ số Boss đột biến**:
>
> $$\text{waveScale} = (1 + 0.15 \times (\text{wave} - 1)) \times 1.065^{\max(0,\, \text{wave} - 1)}$$
>
> Riêng **Mini Boss & Grand Boss** nhân thêm hệ số đột biến theo mốc 5 (`4 × 3^(tier-1)`): Wave/Lv 5 **×4**, 10 **×12**, 15 **×36**, 20 **×108**, 25 **×324**... kèm thanh máu + danh sách skill Boss cố định trên màn hình.

---

## ✨ Danh sách `38` Buff Người Chơi & Buff Chỉ Số Khởi Đầu

> **Buff Chỉ số Khởi đầu (`CONFIG`)**: Người chơi bắt đầu mỗi trận với **`180 HP`**, **`56 ATK`**, **`45 🛡️ Shield`**, **`60 🪙 Gold`**, **`15%` Tỷ lệ Chí Mạng** (`2.0×` Crit DMG) và tốc độ nạp tên **`0.21s`**.

### 🔥 Nhóm Nguyên tố
- **Fire Arrow**: Cộng nổ lửa theo `% ATK` và thiêu đốt theo `% ATK + % Max HP địch/s` trong `3.5s`.
- **Ice Arrow**: Cộng sát thương băng theo `% ATK`, làm chậm tới `85%`, có tỷ lệ đóng băng ngay từ cấp 1 và khiến địch **chịu thêm sát thương (`Fragile`)**.
- **Poison Arrow**: Gây độc cộng dồn tối đa **8 tầng** theo `% ATK + % Max HP địch/s` trong `4.5s`, **xuyên giáp & khiên** và ăn mòn giáp địch.
- **Chain Lightning**: Tên trúng đích phóng tia sét lan sang tối đa `1 + cấp` mục tiêu gần đó, gây `35% + 14%/cấp` sát thương **xuyên giáp**.
- **Starfall (`☄️`)**: Xác suất gọi sao băng rơi giáng xuống mục tiêu khi trúng đòn, gây nổ AoE `65% + 25%/cấp` Attack diện rộng.
- **Bộc Phát Độc Lửa (`☣️ Venom Nova`)**: Hạ địch đang dính Cháy/Băng/Độc kích nổ lan toàn bộ trạng thái trong `260px` kèm `120% + 45%/cấp` ATK.
- **Vụ Nổ Băng Vĩnh Cửu (`🧊 Frost Nova`)**: Cứ mỗi `4` phát trúng (hoặc khi vỡ Shield) nổ vòng băng `280px` gây `75% + 30%/cấp` ATK & đóng băng quái thường.

### 🎯 Nhóm Điều hướng
- **Homing Arrow**: Tự uốn quỹ đạo truy đuổi mạnh và cộng thêm `+15%` sát thương chuẩn xác mỗi cấp *(bị xóa từ Lv.5 ở Sinh tồn vô tận)*.
- **Piercing Arrow**: Mũi tên xuyên qua tối đa `2× cấp` mục tiêu, xuyên giáp và **tăng `+12%` sát thương** sau mỗi mục tiêu xuyên qua.
- **Ricochet Arrow**: Mũi tên bật nảy (số lần = cấp buff) khi chạm địa hình/bục/vật cản và **tăng `+15%` sát thương** sau mỗi lần nảy.
- **Sunder Arrow (`🔨`)**: Phá `-15%` Giáp địch vĩnh viễn mỗi phát trúng và gây `+45% + 25%/cấp` sát thương lên địch có Giáp hoặc Khiên.
- **Sóng Xung Kích (`💥 Shockwave`)**: Đòn bắn tạo xung kích `145px` gây `45% + 20%/cấp` ATK xuyên giáp, đẩy lùi & ngắt gồng đòn địch.

### 🏹 Nhóm Số lượng
- **Double Arrow**: Bắn thêm `+1` mũi tên song song.
- **Triple Arrow**: Bắn thêm `+2` mũi tên tỏa hình quạt.
- **Multi Shot**: Cộng dồn `+2` mũi tên mỗi cấp (tối đa `15` mũi tên trong một loạt bắn).
- **Phantom Barrage (`👻`)**: Tỷ lệ triệu hồi thêm mũi tên Bóng Ma phóng cầu vồng gây `78%` sát thương mà không tính tiêu hao hiệu suất.

### 💥 Nhóm Sức mạnh & Tấn công
- **Power Shot**: Nhân sát thương cơ bản `×1.38` mỗi cấp (cộng dồn theo lũy thừa).
- **Critical Shot**: `+20%` tỷ lệ chí mạng mỗi cấp (vượt `100%` chuyển thành **Siêu Chí Mạng**), tăng hệ số chí mạng `+0.45×` mỗi cấp.
- **Headhunter (`💀`)**: Tăng `+35%/cấp` sát thương Headshot và kết liễu bằng Headshot hồi `+15×cấp` Shield.
- **Reaper's Mark (`🗡️`)**: Tăng sát thương theo máu mất của mục tiêu và **kết liễu tức thì** quái thường dưới `12% + 3%/cấp` HP (`+50%` burst lên Boss dưới `20% HP`).
- **Quá Tải Cung Nỏ (`⚡ Overclock`)**: Mỗi phát bắn thứ `5` thành **Siêu Phát Bắn** (`+80% + 35%/cấp` DMG, chắc chắn Chí Mạng & `+2` mũi tên).
- **Xạ Thủ Kiên Định (`🎯 Sniper Stance`)**: Tăng tối đa `+35% + 18%/cấp` sát thương theo khoảng cách & `+10%/cấp` Tỷ lệ Chí Mạng.
- **Liên Hoàn Chí Mạng (`💠 MultiCrit`)**: Đòn Chí Mạng phóng thêm `1` mũi tên cộng hưởng (`60% + 20%/cấp` ATK) nhắm mục tiêu gần & `+12%/cấp` Crit DMG.
- **Explosive Arrow**: Kích nổ diện rộng (`75–260px`) gây `70% + 25%/cấp` sát thương mũi tên (nổ lan cả chí mạng) kèm xung kích trực tiếp.
- **Quick Draw**: Giảm thời gian kéo cung đạt lực tối đa và tăng tốc độ ra tên (`+35%/cấp`).
- **Rapid Fire**: Tăng tốc độ bắn tới `5.0×` và cộng `+10%` Attack mỗi cấp.
- **Long Range**: `+18%` vận tốc phóng ban đầu mỗi cấp và cộng thưởng sát thương bắn xa (Sniper).
- **Combo Fury**: Mỗi phát bắn trúng tăng `+12% + 6%/cấp` Attack (tối đa **8 tầng**; bắn trượt chỉ mất 2 tầng).
- **Battle Fury (Berserker)**: Máu càng thấp Attack càng mạnh (tối đa `+45% + 25%/cấp` khi sắp cạn máu) và hút máu khi HP dưới `45%`.

### 🛡️ Nhóm Phòng thủ & Sinh tồn
- **Giáp Gai (`🌵 Thorns` — Độc quyền Người Chơi)**: Giảm `8%/cấp` (tối đa `45%`) sát thương nhận vào và phản **`80% + 40%/cấp` ATK sát thương chuẩn** về kẻ tấn công khi trúng đòn.
- **Aegis Shield**: Nhận `+55` Shield mỗi cấp khi qua wave/lên cấp; khi còn lá chắn tăng thêm `+(15 + 10×cấp)%` Attack.
- **Bloodlust**: Hạ địch hồi `%` Max HP (`+3% + 3%/cấp`), tăng hồi máu qua wave và tăng sát thương **Kết liễu** địch dưới `45% HP`.
- **Iron Will**: Tăng `+20%` Max HP mỗi cấp và giảm sát thương nhận vào (tối đa `75%`).
- **Guardian Aura**: Tự động hồi lá chắn mỗi `3s` tới ngưỡng tối đa và tăng tốc độ hồi chiêu bắn cung.
- **Wind Walker (`🦅`)**: Tăng `+18%/cấp` tốc chạy ở Sinh tồn, thêm lần nhảy không trung và `8% + 5%/cấp` tỷ lệ né đòn toàn phần.
- **Trái Tim Khổng Lồ (`❤️‍🔥 Titan Heart`)**: Tăng thẳng `+50 × cấp` Max HP gốc, `+15% × cấp` ATK cơ bản & tự hồi `2% + 1%/cấp` Max HP mỗi `5s`.
- **Thánh Khiên Hộ Mệnh (`🕊️ Holy Ward`)**: Chặn `1` đòn chí tử (giữ `30%` HP + tạo `100 × cấp` Shield, hồi `35s`) & tăng `+12%/cấp` mọi Shield nhận được.
- **Thợ Săn Kho Báu (`🪙 Gold Rush`)**: Tăng `+35%/cấp` Vàng & EXP hạ địch; mỗi `200` Vàng cộng thêm `+4%/cấp` Attack.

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
