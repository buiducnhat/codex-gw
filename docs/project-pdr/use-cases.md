# Các Tình Huống Sử Dụng

## UC-1: Thêm Provider DeepSeek

**Người dùng**: Developer muốn dùng DeepSeek trong Codex Desktop.

**Các bước**:
1. `codex-gw init` — tạo config mẫu
2. `codex-gw provider add deepseek --base-url https://api.deepseek.com/v1 --api-key '$DEEPSEEK_API_KEY' --model deepseek-chat`
3. `codex-gw config sync --yes` — ghi catalog và vá `~/.codex/config.toml`
4. Khởi động lại Codex Desktop → model `deepseek-chat` xuất hiện trong model picker

**Luồng gateway**:
- Codex Desktop gửi yêu cầu WebSocket đến `ws://127.0.0.1:8765/v1/responses`
- Gateway nhận diện `deepseek-chat`, xử lý cục bộ (không chuyển tiếp native)
- Dịch sang Chat Completions, gửi đến `https://api.deepseek.com/v1/chat/completions`
- Stream kết quả trở lại Codex Desktop theo Responses protocol

## UC-2: Sử Dụng Ollama Cục Bộ

**Người dùng**: Developer muốn chạy model offline với Ollama.

**Các bước**:
1. Chạy Ollama (`ollama run llama3`)
2. `codex-gw provider add ollama --base-url http://localhost:11434/v1 --model llama3`
3. `codex-gw config sync --yes`
4. `codex-gw serve --verbose`

**Lưu ý**: Ollama không cần API key; bỏ qua `--api-key`.

## UC-3: Kết Hợp GPT và Custom Model

**Người dùng**: Muốn dùng cả GPT-4.1 (native) và DeepSeek trong cùng một phiên Codex Desktop.

Config:
```json
{
  "nativeModels": ["gpt-4.1", "gpt-4.1-mini"],
  "providers": { "deepseek": { ... } },
  "models": [{ "id": "deepseek-chat", "provider": "deepseek" }]
}
```

- Yêu cầu `gpt-4.1` → native pass-through đến OpenAI
- Yêu cầu `deepseek-chat` → custom routing đến DeepSeek

## UC-4: Xem Trạng Thái Hệ Thống

```bash
codex-gw --json doctor
```

Trả về JSON kiểm tra:
- Config tồn tại và hợp lệ
- Trạng thái auth (codex-auth, env, hoặc thiếu)
- Từng provider và API key có sẵn không
- Từng model có thể định tuyến không

## UC-5: Gỡ Cài Đặt

```bash
codex-gw reset --yes     # xóa khối managed khỏi config.toml
```

Không xóa catalog hay config.json. Codex Desktop quay về sử dụng cấu hình gốc.

## UC-6: Kiểm Tra Thủ Công Gateway Đang Chạy

```bash
codex-gw serve --verbose &
codex-gw request get /health
codex-gw request get /v1/models
codex-gw request post /v1/chat/completions --body '{"model":"deepseek-chat","messages":[{"role":"user","content":"hello"}]}'
```
