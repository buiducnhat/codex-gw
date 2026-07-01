# Cấu Trúc Thư Mục

## Tổng Quan

```
codex-gw/
├── src/                    # Source TypeScript
│   ├── cli.ts              # Entry point CLI, khai báo tất cả lệnh
│   ├── gateway.ts          # HTTP server và WebSocket handler
│   ├── translator.ts       # Chuyển đổi Responses API ↔ Chat Completions
│   ├── catalog.ts          # Xây dựng và đọc/ghi model catalog JSON
│   ├── config.ts           # Đọc, validate và chuẩn hóa config.json
│   ├── codex-config.ts     # Vá và khôi phục ~/.codex/config.toml
│   ├── paths.ts            # Hằng số đường dẫn tệp
│   ├── output.ts           # Hàm in kết quả ra stdout/stderr
│   └── types.ts            # (Placeholder, hiện trống)
├── test/                   # Test TypeScript (Node built-in test runner)
│   ├── config.test.ts      # Test cho config.ts
│   ├── codex-config.test.ts# Test cho codex-config.ts
│   └── translator.test.ts  # Test cho translator.ts
├── dist/                   # Output TypeScript biên dịch (bị .gitignore bỏ qua)
├── package.json
├── tsconfig.json
└── README.md
```

## Các Module Chính

### `src/cli.ts` — Entry Point

File khởi động CLI, sử dụng thư viện `commander`. Khai báo tất cả các lệnh:
- `init`, `doctor`, `serve`, `install`, `reset`
- Nhóm `config` (path, show, sync)
- Nhóm `provider` (list, add, remove)
- Nhóm `models` / `model` (list, sync)
- Nhóm `request` (get, post)

Ghi chú: hiện code có cả nhóm `models` và `model`. `models sync` ghi lại catalog, còn `models list` và `model list` đều liệt kê model catalog theo dạng rút gọn hoặc `--full`.

### `src/gateway.ts` — Server HTTP + WebSocket

Khởi động HTTP server Node.js (`http.createServer`) và WebSocket server (`ws`). Chứa toàn bộ logic:
- Định tuyến yêu cầu HTTP đến handler tương ứng
- Native pass-through (`passThroughNative`)
- Gọi custom provider (`callProviderForResponses`, `fetchProvider`)
- Xử lý WebSocket Responses protocol cho custom models

### `src/translator.ts` — Protocol Translation

Chứa các hàm chuyển đổi giữa Responses API (Codex) và Chat Completions API (OpenAI-compatible):
- `responsesToChat()` — Responses request → Chat Completions request
- `chatCompletionToResponse()` — Chat response → Responses response (non-streaming)
- `ResponsesStreamState` — Quản lý trạng thái SSE streaming đầy đủ
- `SimpleResponsesStream` — Stream đơn giản (ít tính năng hơn)
- `extractNamespaceMap()` — Ánh xạ namespace tools

### `src/catalog.ts` — Model Catalog

Đọc `~/.codex/models_cache.json` để lấy danh sách native models, kết hợp với custom models từ config, ghi ra `model_catalog.json`.

### `src/config.ts` — Config Management

Đọc và chuẩn hóa `~/.codex-gw/config.json`. Module này nhận cả camelCase và một số snake_case tương đương (`base_url`, `api_key`, `upstream_model`, `deepseek_thinking_replay`), hỗ trợ `headers` tùy chỉnh, và dùng `resolveSecret()` cho API key dạng literal hoặc tham chiếu biến môi trường (`$ENV_VAR`).

### `src/codex-config.ts` — Codex Config Patch

Vá `~/.codex/config.toml` bằng cách chèn/thay thế một khối managed được đánh dấu bằng comment. Tạo bản sao lưu `.bak_<timestamp>` trước khi ghi.

### `src/paths.ts` — File Paths

Hằng số đường dẫn cho tất cả các tệp hệ thống: `APP_DIR`, `DEFAULT_CONFIG_PATH`, `DEFAULT_CATALOG_PATH`, `CODEX_CONFIG_PATH`, `CODEX_AUTH_PATH`, `CODEX_MODELS_CACHE_PATH`.

### `src/output.ts` — Output Helpers

`printResult()` và `fail()`: định dạng kết quả ra JSON (nếu có cờ `--json`) hoặc text thường.
