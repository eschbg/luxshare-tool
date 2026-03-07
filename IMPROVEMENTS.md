# Đề xuất cải tiến ưu tiên – Luxshare Form Tool

Danh sách theo mức độ ưu tiên: **P0 (cao)** → **P1 (trung bình)** → **P2 (thấp)**. Mỗi mục có mô tả ngắn và gợi ý triển khai.

---

## P0 – Ưu tiên cao (ổn định & bảo mật)

### 1. Persistence dữ liệu (records)

**Vấn đề:** Restart server = mất toàn bộ danh sách và trạng thái submit.

**Đề xuất:**
- Lưu `records` vào file JSON (ví dụ `data/records.json`) mỗi khi có thay đổi (sau upload, CRUD, sau mỗi kết quả submit trong stream).
- Khi khởi động server: nếu có file thì load vào `records`, không thì `records = []`.
- Có thể thêm flag `--no-persist` để chạy chế độ in-memory (dev/test).

**File liên quan:** `server.js` (biến `records`, các route `/api/records`, `/api/upload`, `/api/submit-stream`).

---

### 2. Bảo mật mật khẩu Admin

**Vấn đề:** Mật khẩu lưu plaintext trong `config.json`, dễ lộ khi backup/share config.

**Đề xuất:**
- Hash mật khẩu bằng `bcrypt` (hoặc `argon2`) trước khi lưu; so sánh bằng `compare` khi đăng nhập.
- Lần đầu tạo config: lưu hash của `admin` (hoặc mật khẩu mặc định). Khi đổi mật khẩu qua Admin: lưu hash mới.
- Giữ backward compatibility: nếu trong config là chuỗi plaintext (không match format hash) thì so sánh trực tiếp một lần, nếu đúng thì ghi lại thành hash và xóa plaintext.

**File liên quan:** `server.js` (load/save config, `POST /api/admin/auth`, `POST /api/admin/config`).

---

### 3. Hủy batch submit (cancel SSE)

**Vấn đề:** Khi submit tất cả, không có cách dừng giữa chừng; stream chạy đến hết.

**Đề xuất:**
- Dùng biến `isCancelled` (đã có trong server): thêm endpoint `POST /api/submit-cancel` set `isCancelled = true`.
- Trong vòng lặp `/api/submit-stream`, mỗi record kiểm tra `if (isCancelled) { ... break; }` rồi gửi event `type: 'cancelled'` và `res.end()`.
- Khi bắt đầu stream: set `isCancelled = false`. Frontend: thêm nút "Dừng submit", gọi `/api/submit-cancel` và đóng EventSource; khi nhận `cancelled` thì cập nhật UI và set `isSubmitting = false`.

**File liên quan:** `server.js` (submit-stream, biến isCancelled), `public/app.js` (nút cancel, EventSource).

---

## P1 – Ưu tiên trung bình (chất lượng & bảo trì)

### 4. Refactor trùng lặp: hàm điền form dùng chung

**Vấn đề:** Logic điền form bị copy hai lần (lần đầu + lần re-fill khi retry CAPTCHA) trong `form-submitter.js`.

**Đề xuất:**
- Tách thành method `async fillFormFields(page, record)`: điền toàn bộ input (name, idCode, gender, birthday, address, effectiveStartDate, effectiveEndDate). Không bao gồm CAPTCHA.
- Trong `submitRecord`: gọi `fillFormFields` một lần sau khi reload; trong nhánh retry sau lỗi CAPTCHA chỉ cần `page.goto` + `waitForSelector` rồi gọi lại `fillFormFields(page, record)`.

**File liên quan:** `services/form-submitter.js`.

---

### 5. Cấu hình port và giới hạn upload

**Vấn đề:** Port 3000 cứng; không giới hạn kích thước file hoặc số bản ghi.

**Đề xuất:**
- Đọc port từ `process.env.PORT` hoặc `systemConfig.port`, mặc định 3000; lưu vào `config.json` nếu muốn chỉnh qua UI.
- Multer: thêm `limits: { fileSize: 10 * 1024 * 1024 }` (10MB) và xử lý lỗi `MulterError` để trả message thân thiện.
- (Tùy chọn) Giới hạn số bản ghi mỗi lần upload (ví dụ tối đa 2000): sau `parseExcel` nếu `newRecords.length > 2000` thì trả 400 với message rõ ràng.

**File liên quan:** `server.js`, `config.json` (thêm field `port` nếu cần).

---

### 6. Validate dữ liệu Excel / record trước khi submit

**Vấn đề:** Thiếu validate CCCD (12 chữ số), ngày hợp lệ, tên/CCCD bắt buộc ở backend.

**Đề xuất:**
- Trong `excel-parser.js`: sau khi tạo `record`, gọi hàm `validateRecord(record)` (hoặc trả thêm `warnings[]`). Ví dụ: CCCD chỉ số và đúng 12 ký tự; ngày parse được và không quá tương lai; name/idCode không rỗng.
- Trong `server.js`: trước khi gọi `submitter.submitRecord(record)` có thể kiểm tra lại nhanh (ví dụ required fields). Nếu fail validation trả 400 với message cụ thể.
- Frontend: hiển thị cảnh báo khi import (ví dụ "3 bản ghi thiếu CCCD") và có thể disable nút submit cho record lỗi hoặc highlight dòng.

**File liên quan:** `services/excel-parser.js`, `server.js` (POST /api/submit/:id và submit-stream), `public/app.js` (hiển thị warning).

---

### 7. Sửa Promise anti-pattern trong clickSubmit

**Vấn đề:** `new Promise(async (resolve) => { ... })` không cần thiết và dễ gây lỗi.

**Đề xuất:**
- Chuyển `clickSubmit` sang async/await: bọc logic trong hàm async, dùng `try/finally` và một biến `let resolved = false` để chỉ resolve một lần. Hoặc dùng `Promise.race` giữa timeout và logic bắt response/dialog.
- Giữ nguyên hành vi: timeout 15s, ưu tiên response API, fallback dialog.

**File liên quan:** `services/form-submitter.js` (hàm `clickSubmit`).

---

## P2 – Ưu tiên thấp (tùy chọn)

### 8. Health check endpoint

- Thêm `GET /api/health` trả `{ status: 'ok', uptime }` để load balancer hoặc script kiểm tra.
- **File:** `server.js`.

---

### 9. Rate limit cho API

- Dùng `express-rate-limit` cho `/api/upload`, `/api/submit/:id`, `/api/submit-stream`, `/api/admin/*` (ví dụ 100 req/15 phút cho IP) để tránh lạm dụng.
- **File:** `server.js`.

---

### 10. CORS rõ ràng

- Cấu hình `cors` (package `cors`): production chỉ cho phép origin cụ thể (ví dụ `http://localhost:3000` hoặc domain công bố); dev có thể `origin: true`.
- **File:** `server.js`.

---

### 11. Map cột Excel linh hoạt (optional)

- Cho phép cấu hình mapping tên cột → field (ví dụ "Họ tên" → name, "CCCD" → idCode) lưu trong config hoặc đọc header dòng đầu để suy ra mapping. Fallback vẫn giữ thứ tự cột hiện tại.
- **File:** `services/excel-parser.js`, `config.json` hoặc UI cấu hình.

---

### 12. TypeScript hoặc JSDoc

- Chuyển dần sang TypeScript (hoặc ít nhất JSDoc với `@param`, `@returns`) cho `server.js` và `services/*` để giảm lỗi refactor và tự gợi ý API.
- Có thể bắt đầu với `services/logger.js`, `excel-parser.js` rồi đến form-submitter và captcha-solver.

---

## Thứ tự triển khai gợi ý

1. **P0-1** Persistence (file JSON) – tránh mất dữ liệu.
2. **P0-2** Hash mật khẩu Admin – bảo mật tối thiểu.
3. **P0-3** Cancel batch submit – trải nghiệm và tài nguyên.
4. **P1-4** Refactor fillFormFields – giảm trùng lặp, dễ sửa form sau này.
5. **P1-5** Port + limit upload – vận hành an toàn hơn.
6. **P1-6** Validate record/Excel – giảm submit lỗi.
7. **P1-7** Sửa clickSubmit – code sạch hơn.
8. Sau đó làm P2 tùy nhu cầu (health, rate limit, CORS, mapping cột, TypeScript/JSDoc).

---

*Tài liệu tham chiếu từ phân tích source; có thể cập nhật khi yêu cầu nghiệp vụ thay đổi.*
