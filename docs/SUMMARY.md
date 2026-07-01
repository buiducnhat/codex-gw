# Documentation Summary

codex-gw — Gateway HTTP/WebSocket cục bộ cho Codex Desktop. Cho phép sử dụng các provider OpenAI-compatible tùy chỉnh như DeepSeek, Ollama, hoặc endpoint cục bộ trong khi vẫn chuyển tiếp nguyên vẹn các yêu cầu GPT native đến OpenAI.

**Stack**: Node.js >= 22, TypeScript (strict, ESM, NodeNext), `commander`, `ws`.

## Agent Context Guide

Before planning or implementing, read this `docs/SUMMARY.md` file first. Load only the detail docs relevant to the current task, and prioritize `Code Standard` docs for implementation conventions. If docs conflict with code or user intent, use the available question tool before making broad changes.

## Architecture

Thiết kế hệ thống, luồng định tuyến, chuyển đổi giao thức, và model catalog.

| File                            | Description                                                           |
| ------------------------------- | --------------------------------------------------------------------- |
| `architecture/routing.md`       | Luồng định tuyến HTTP/WebSocket, native pass-through, custom routing  |
| `architecture/model-catalog.md` | Cấu trúc catalog, nguồn dữ liệu, tích hợp với Codex config.toml       |

## Codebase

Cấu trúc thư mục, điểm khởi đầu, và mô tả từng module.

| File                              | Description                                                    |
| --------------------------------- | -------------------------------------------------------------- |
| `codebase/directory-structure.md` | Cây thư mục, mô tả từng file `src/*.ts`                        |
| `codebase/entry-points.md`        | CLI entry point, luồng thực thi lệnh, biến môi trường          |

## Code Standard

Quy ước TypeScript, xử lý lỗi, bí mật, và quy trình phát triển.

| File                                    | Description                                                 |
| --------------------------------------- | ----------------------------------------------------------- |
| `code-standard/conventions.md`          | Phong cách TypeScript, cấu trúc module, guard functions     |
| `code-standard/development-workflow.md` | Thiết lập môi trường, lệnh build/test, dependencies         |

## Project PDR

Mục tiêu sản phẩm, tình huống sử dụng, và schema cấu hình.

| File                           | Description                                                        |
| ------------------------------ | ------------------------------------------------------------------ |
| `project-pdr/product-goals.md` | Vấn đề, mục tiêu, phạm vi, ràng buộc kỹ thuật                      |
| `project-pdr/use-cases.md`     | Các tình huống sử dụng cụ thể (DeepSeek, Ollama, kết hợp, v.v.)    |
| `project-pdr/config-schema.md` | Schema đầy đủ cho config.json, provider entry, model entry         |
