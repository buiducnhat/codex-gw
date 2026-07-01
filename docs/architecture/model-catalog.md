# Model Catalog

## Mục Đích

Model catalog là tập tin JSON mà Codex Desktop đọc để hiển thị danh sách model trong giao diện chọn model. `codex-gw` tạo và ghi catalog này, kết hợp các model native GPT với các model tùy chỉnh.

## Vị Trí Tập Tin

Mặc định: `~/.codex-gw/model_catalog.json`

Có thể ghi đè bằng trường `modelCatalogPath` trong config.

## Cấu Trúc Catalog

```json
{
  "models": [
    {
      "slug": "model-id",
      "model": "model-id",
      "display_name": "Tên Hiển Thị",
      "provider": "openai | codex-gw",
      "backend_provider": "deepseek | ...",
      "backend_model": "deepseek-chat",
      ...
    }
  ]
}
```

## Nguồn Dữ Liệu

Catalog được xây dựng từ hai nguồn, gộp theo thứ tự:

1. **Native models** (từ `~/.codex/models_cache.json`): Nếu tệp tồn tại, đọc mảng `models` và giữ nguyên cấu trúc (chỉ chuẩn hóa các trường `slug`, `model`, `display_name`). Nếu không tồn tại, tạo các entry tối giản từ danh sách `nativeModels` trong config.

2. **Custom models** (từ `config.models`): Mỗi entry được bổ sung đầy đủ các trường catalog bao gồm `backend_provider`, `backend_model`, `context_window`, `apply_patch_tool_type`, v.v.

Các model trùng `slug` bị loại bỏ (giữ entry đầu tiên).

## Tích Hợp Với Codex Config

Lệnh `config sync --yes` (hoặc `install --yes`):
1. Ghi catalog vào `modelCatalogPath`
2. Vá `~/.codex/config.toml` với khối managed của `codex-gw`:
   - `model_catalog_json` trỏ đến catalog
   - `openai_base_url` trỏ đến gateway cục bộ
   - Khai báo `model_providers.codex-gw`

Lệnh `reset --yes` chỉ xóa khối managed, không xóa catalog.
