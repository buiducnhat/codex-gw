# Quy Trình Phát Triển

## Thiết Lập Môi Trường

```bash
npm install        # cài dependencies (commander, ws, typescript)
npm run build      # biên dịch TypeScript → dist/
npm link           # đăng ký binary codex-gw toàn cục vào ~/.local/bin
```

## Lệnh Phát Triển

| Lệnh              | Mô tả                                        |
| ----------------- | -------------------------------------------- |
| `npm run build`   | `tsc` — biên dịch toàn bộ `src/` và `test/` |
| `npm test`        | build + chạy `node --test dist/test/*.js`    |
| `npm start`       | khởi động gateway với config mặc định        |

## Kiểm Tra Sau Khi Cài Đặt

```bash
codex-gw --json doctor
```

Lệnh này kiểm tra:
- Config tồn tại
- Codex config.toml và auth.json
- Đường dẫn catalog
- Từng provider và trạng thái API key
- Khả năng định tuyến của mỗi model

## Cấu Hình Lần Đầu

```bash
codex-gw init                  # tạo ~/.codex-gw/config.json mẫu
# Chỉnh sửa config thêm providers và models
codex-gw config sync --yes     # ghi catalog + vá config.toml
codex-gw serve --verbose       # khởi động gateway
```

## Output TypeScript

`tsconfig.json` cấu hình `outDir: "dist"`, `rootDir: "."` — cả `src/` và `test/` đều được biên dịch vào `dist/`, giữ nguyên cấu trúc thư mục. Thư mục `dist/` bị `.gitignore` bỏ qua.

## Dependencies

| Package       | Loại    | Mục đích                                      |
| ------------- | ------- | --------------------------------------------- |
| `commander`   | runtime | Phân tích cú pháp CLI commands và options      |
| `ws`          | runtime | WebSocket server và client                    |
| `typescript`  | dev     | Biên dịch TypeScript                          |
| `@types/node` | dev     | Type definitions cho Node.js                  |
| `@types/ws`   | dev     | Type definitions cho thư viện `ws`            |
