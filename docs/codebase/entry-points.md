# Điểm Khởi Đầu và Luồng Thực Thi

## CLI Entry Point

**Tệp**: `src/cli.ts`
**Binary**: `codex-gw` (khai báo trong `package.json` → `dist/src/cli.js`)

Được khởi động qua `npm link`. Sau khi biên dịch TypeScript (`npm run build`), điểm vào thực tế là `dist/src/cli.js`.

## Gateway Server

**Hàm**: `serveGateway(config, options)` trong `src/gateway.ts`

Được gọi từ lệnh `codex-gw serve`. Quy trình khởi động:
1. Tạo `http.Server`, lắng nghe trên `config.host:config.port`
2. Tạo `WebSocketServer` (noServer mode), gắn vào `server.on("upgrade")`
3. Ghi catalog trước khi serve (`writeModelCatalog`)

## Luồng Thực Thi Lệnh

```
codex-gw <command> [options]
    │
    ▼
program.parseAsync(process.argv)  ← commander
    │
    ├─ init        → ensureDefaultConfig()
    ├─ doctor      → loadConfig() + kiểm tra các tệp hệ thống
    ├─ serve       → loadConfig() → writeModelCatalog() → serveGateway()
    ├─ install     → loadConfig() → writeModelCatalog() → patchCodexConfig()
    ├─ reset       → loadConfig() → resetCodexConfig()
    ├─ config ...  → loadConfig() [+ patchCodexConfig() cho sync]
    ├─ provider ... → loadConfig() + đọc/ghi config.json
    ├─ models ...  → loadConfig() [+ writeModelCatalog() cho sync]
    └─ request ... → loadConfig() → fetch tới gateway đang chạy
```

## Cờ Toàn Cục

- `--json`: tất cả lệnh đều xuất JSON ra stdout thay vì text thường
- `-c, --config <path>`: ghi đè đường dẫn tệp config

## Biến Môi Trường

| Biến                | Mục đích                                                      |
| ------------------- | ------------------------------------------------------------- |
| `CODEX_GW_CONFIG`   | Ghi đè đường dẫn config (thứ 2 trong chuỗi ưu tiên)          |
| `OPENAI_API_KEY`    | API key dự phòng cho native pass-through                      |
| `$<PROVIDER>_KEY`   | Bất kỳ biến môi trường nào được tham chiếu trong config       |
