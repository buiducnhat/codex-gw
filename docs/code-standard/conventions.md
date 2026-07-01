# Quy Ước Lập Trình

## Ngôn Ngữ và Runtime

- **TypeScript** với `strict: true`, target `ES2022`, module `NodeNext`
- **Node.js >= 22** (dùng `node:http`, `node:fs`, `node:url`, v.v. với prefix `node:`)
- **ESM** (`"type": "module"` trong `package.json`); import file phải có `.js` extension (quy tắc NodeNext)

## Cấu Trúc Module

- Mỗi file `src/*.ts` là một module đơn chức năng, không có file barrel (`index.ts`)
- Import nội bộ dùng đường dẫn tương đối với `.js` extension: `import { x } from "./config.js"`
- Tất cả file src hiện có `// @ts-nocheck` ở đầu (cho phép bỏ qua kiểm tra type tạm thời)

## Phong Cách Hàm

- Ưu tiên **export named functions** (không dùng default export)
- Hàm helper nội bộ (không export) đặt cuối file
- Không dùng `class` trừ khi cần quản lý trạng thái phức tạp (`ResponsesStreamState`, `SimpleResponsesStream`)

## Xử Lý Lỗi

- Hàm `withErrors(fn)` trong `cli.ts` bọc mọi action handler để bắt lỗi và gọi `fail()`
- Hàm `fail(message, json)` in lỗi và gọi `process.exit(1)`
- Không throw lỗi tường minh từ các hàm gateway HTTP — lỗi được bắt tại `handleRequest` và trả về JSON `500`

## Bí Mật (Secrets)

- API key không bao giờ được in ra stdout/stderr dạng đầy đủ
- Hàm `redact(value)` trong `cli.ts` hiện thị dạng `abc...xyz` cho key literal
- Biến môi trường dạng `$ENV_VAR` được hiển thị nguyên vẹn vì không chứa giá trị thực

## JSON Output

- Tất cả lệnh hỗ trợ cờ `--json`
- Định dạng thành công: `{ "ok": true, ... }`
- Định dạng lỗi: `{ "ok": false, "error": { "message": "..." } }`
- Dùng `printResult(value, isJson)` thay vì gọi `JSON.stringify` trực tiếp

## TypeScript Helpers

Các guard function nội bộ tái sử dụng (được định nghĩa lại trong từng module do không có file types chung):

```typescript
function isRecord(value): value is Record<string, unknown>
function isStringMap(value): value is Record<string, string>
```

## Test

- Test runner: **Node.js built-in** (`node --test`)
- Test file đặt trong `test/`, đặt tên theo pattern `<module>.test.ts`
- Build trước khi chạy test: `npm run build && node --test dist/test/*.js`
- Không có test framework bên ngoài (không Jest, Mocha, v.v.)
