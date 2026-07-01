# Schema Cấu Hình

## Vị Trí Tệp

Thứ tự ưu tiên khi tìm tệp config:
1. `--config <path>` (tham số CLI)
2. Biến môi trường `CODEX_GW_CONFIG`
3. `~/.codex-gw/config.json` (mặc định)

## Các Trường Config

```json
{
  "host": "127.0.0.1",
  "port": 8765,
  "modelCatalogPath": "/Users/example/.codex-gw/model_catalog.json",
  "codexConfigPath": "/Users/example/.codex/config.toml",
  "providers": {},
  "models": [],
  "nativeModels": []
}
```

| Trường             | Kiểu     | Mặc định                          | Mô tả                                           |
| ------------------ | -------- | --------------------------------- | ----------------------------------------------- |
| `host`             | string   | `"127.0.0.1"`                     | Địa chỉ lắng nghe của gateway                   |
| `port`             | number   | `8765`                            | Cổng lắng nghe                                  |
| `modelCatalogPath` | string   | `~/.codex-gw/model_catalog.json`  | Đường dẫn catalog được ghi và đọc bởi Codex     |
| `codexConfigPath`  | string   | `~/.codex/config.toml`            | Ghi đè đường dẫn config Codex Desktop           |
| `providers`        | object   | `{}`                              | Map tên provider → cấu hình provider            |
| `models`           | array    | `[]`                              | Danh sách model tùy chỉnh được định tuyến       |
| `nativeModels`     | array    | `[]`                              | Model ID GPT native cho catalog (pass-through)  |

## Provider Entry

```json
{
  "baseUrl": "https://api.deepseek.com/v1",
  "apiKey": "$DEEPSEEK_API_KEY",
  "headers": { "X-Custom-Header": "value" },
  "deepseekThinkingReplay": true
}
```

| Trường                    | Bắt buộc | Mô tả                                                              |
| ------------------------- | -------- | ------------------------------------------------------------------ |
| `baseUrl`                 | Có       | Base URL OpenAI-compatible (không kèm `/chat/completions`)         |
| `apiKey`                  | Không    | Key literal hoặc tham chiếu biến môi trường `$ENV_NAME`            |
| `headers`                 | Không    | Headers bổ sung gửi kèm mọi yêu cầu đến provider                   |
| `deepseekThinkingReplay`  | Không    | Bật/tắt replay reasoning cho provider DeepSeek trong WS sessions   |

## Model Entry

```json
{
  "id": "deepseek-chat",
  "provider": "deepseek",
  "upstreamModel": "deepseek-chat",
  "displayName": "DeepSeek Chat",
  "deepseekThinkingReplay": true
}
```

| Trường                   | Bắt buộc | Mô tả                                                         |
| ------------------------ | -------- | ------------------------------------------------------------- |
| `id`                     | Có       | Model ID mà Codex Desktop gửi trong yêu cầu                   |
| `provider`               | Không    | Tên provider từ map `providers`; bỏ trống = native            |
| `upstreamModel`          | Không    | Model ID gửi đến provider (mặc định bằng `id`)                |
| `displayName`            | Không    | Tên hiển thị trong Codex model picker                         |
| `deepseekThinkingReplay` | Không    | Bật/tắt replay reasoning ở cấp model                          |

## Chuẩn Hóa Tự Động

`normalizeConfig()` trong `config.ts` xử lý:
- Chấp nhận cả `baseUrl` và `base_url` (snake_case)
- Chấp nhận cả `apiKey` và `api_key`
- Chấp nhận cả `deepseekThinkingReplay` và `deepseek_thinking_replay`
- Chấp nhận cả `upstreamModel` và `upstream_model`
- Bỏ qua provider thiếu `baseUrl`
- Bỏ qua model thiếu `id`

## Ghi Chú Về `deepseekThinkingReplay`

Gateway tự bật replay reasoning khi provider/model/base URL chứa chuỗi `deepseek`, trừ khi `deepseekThinkingReplay` được đặt thành `false`. Có thể bật thủ công bằng `true` cho provider hoặc model. Cơ chế này lưu reasoning theo `tool_call_id` trong bộ nhớ để các turn WebSocket sau có thể gửi lại `reasoning_content` cho DeepSeek khi assistant message trước đó có tool calls.
