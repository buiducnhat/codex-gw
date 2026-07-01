# Mục Tiêu Sản Phẩm

## Vấn Đề Cần Giải Quyết

Codex Desktop chỉ hỗ trợ các model GPT chính thức của OpenAI theo mặc định. Người dùng muốn sử dụng các model OpenAI-compatible khác (DeepSeek, Ollama, các endpoint cục bộ) bên trong Codex Desktop mà không cần thay đổi Codex Desktop.

## Mục Tiêu

- Cho phép Codex Desktop sử dụng bất kỳ provider OpenAI-compatible nào thông qua một gateway cục bộ
- Không làm gián đoạn luồng hoạt động với các model GPT chính thức (native pass-through)
- Cấu hình hoàn toàn qua tệp JSON không cần GUI
- Triển khai và quản lý đơn giản bằng CLI

## Phạm Vi

**Trong phạm vi**:
- Gateway HTTP/WebSocket cục bộ nhận yêu cầu từ Codex Desktop
- Chuyển đổi Responses API (Codex) sang Chat Completions API (OpenAI-compatible)
- Quản lý lịch sử hội thoại cho custom providers qua WebSocket
- CLI để cấu hình provider, đồng bộ catalog, và vá `config.toml`
- Hỗ trợ API key từ biến môi trường

**Ngoài phạm vi**:
- GUI quản lý
- Hỗ trợ provider không tương thích với OpenAI API (ví dụ: Anthropic native format)
- Quản lý nhiều tài khoản Codex Desktop
- Proxy hai chiều (chỉ từ Codex Desktop ra ngoài)

## Ràng Buộc Kỹ Thuật

- Chạy cục bộ trên máy người dùng, không có server từ xa
- Không lưu trữ dữ liệu hội thoại lâu dài (in-memory, mất khi gateway tắt)
- Phải giữ nguyên headers và semantics của Codex Desktop protocol (rate-limit frames, prewarm, metadata frames)
- Node.js >= 22 (dùng `fetch` built-in, `node:http`, và các API hiện đại)
