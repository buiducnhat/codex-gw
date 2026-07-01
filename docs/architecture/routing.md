# Kiến Trúc Định Tuyến (Routing)

## Tổng Quan

`codex-gw` là một gateway HTTP/WebSocket cục bộ đứng giữa Codex Desktop và các backend AI. Nó định tuyến yêu cầu theo hai hướng: **native pass-through** cho các model GPT chính thức và **custom provider** cho các model tùy chỉnh (DeepSeek, Ollama, v.v.).

## Sơ Đồ Luồng

```
Codex Desktop
    │
    ▼
codex-gw (127.0.0.1:8765)
    │
    ├─ model có trong config.models với provider?
    │       │
    │       ├─ Có → Custom Provider (DeepSeek, Ollama, ...)
    │       │         Responses API → Chat Completions API → provider
    │       │
    │       └─ Không → Native Pass-through
    │                   chatgpt-account-id header?
    │                       ├─ Có → https://chatgpt.com/backend-api/codex/...
    │                       └─ Không → https://api.openai.com/...
```

## Các Endpoint HTTP

| Endpoint                    | Mô tả                                     |
| --------------------------- | ----------------------------------------- |
| `GET /health`               | Kiểm tra trạng thái gateway               |
| `GET /v1/models`            | Danh sách model từ catalog                |
| `POST /v1/responses`        | Responses API (HTTP streaming)            |
| `POST /v1/chat/completions` | Chat Completions API                      |
| `WS /v1/responses`          | Responses API qua WebSocket               |

## Native Pass-through

Áp dụng khi model được yêu cầu không khớp với bất kỳ `models[].id` nào có `provider` trong config:

- **Nếu có header `chatgpt-account-id`**: chuyển tiếp đến `https://chatgpt.com/backend-api/codex/<subpath>`
- **Ngược lại**: chuyển tiếp đến `https://api.openai.com/<pathname>`

Token xác thực được lấy theo thứ tự ưu tiên:
1. Header `Authorization` trong yêu cầu gốc
2. `~/.codex/auth.json` (trường `tokens.access_token` hoặc `OPENAI_API_KEY`)
3. Biến môi trường `OPENAI_API_KEY`

## Custom Provider Routing

Áp dụng khi model khớp với một `models[].id` có `provider` được cấu hình:

1. **HTTP `/v1/responses`**: chuyển đổi Responses API sang Chat Completions API (qua `translator.ts`), gọi provider, chuyển đổi kết quả trả về.
2. **HTTP `/v1/chat/completions`**: thay model ID bằng `upstreamModel`, gọi thẳng provider.
3. **WebSocket `/v1/responses`**: xử lý toàn bộ giao thức Responses cục bộ — gửi preamble frames, quản lý lịch sử hội thoại, tuần tự hóa yêu cầu theo session.

## WebSocket: Xử Lý Session Custom

Đối với model tùy chỉnh qua WebSocket, gateway quản lý:

- **Lịch sử hội thoại**: lưu trong `customConversationHistory` (Map theo `sessionId`). Codex chỉ gửi tin nhắn mới sau turn đầu tiên; gateway duy trì ngữ cảnh đầy đủ.
- **Căn chỉnh theo `previous_response_id`**: cắt bỏ lịch sử cũ để phù hợp với turn hiện tại.
- **Tuần tự hóa**: `customSessionQueues` (Map<sessionId, Promise>) đảm bảo các yêu cầu trong cùng một session được xử lý tuần tự.
- **Prewarm**: yêu cầu với `request_kind: "prewarm"` hoặc input rỗng được trả lời ngay mà không gọi provider.
- **Rate-limit và metadata frames**: gửi `codex.rate_limits` và `codex.response.metadata` giả lập trước stream custom để Codex Desktop giữ đúng trạng thái turn.
- **DeepSeek reasoning replay**: lưu reasoning theo `tool_call_id` cho các model/provider DeepSeek, rồi gắn lại `reasoning_content` vào lịch sử khi cần gọi turn kế tiếp.
- **Độ trễ tối thiểu**: đợi ít nhất 1500ms trước khi kết thúc turn để Codex Desktop không rơi vào trạng thái lỗi.

## Chuyển Đổi Giao Thức (Protocol Translation)

Module `translator.ts` thực hiện hai chiều chuyển đổi:

| Hàm / Class                  | Mục đích                                                                    |
| ---------------------------- | --------------------------------------------------------------------------- |
| `responsesToChat()`          | Chuyển Responses API body sang Chat Completions format                      |
| `chatCompletionToResponse()` | Chuyển Chat Completions response sang Responses API format (non-streaming)  |
| `ResponsesStreamState`       | Quản lý trạng thái streaming SSE cho custom models                          |
| `SimpleResponsesStream`      | Streaming đơn giản hóa (ít dùng hơn)                                       |
| `extractNamespaceMap()`      | Trích xuất ánh xạ namespace → function từ danh sách tools                  |

Hàm `stripThink()` lọc bỏ các thẻ `<think>...</think>` trong nội dung phản hồi (dành cho các model có reasoning nội tuyến như DeepSeek R1).
