# codex-gw

File-configured CLI gateway that adds custom OpenAI-compatible model providers (DeepSeek, Ollama, local endpoints) to Codex Desktop while keeping native GPT traffic on the official backend.

→ [Full docs](docs/SUMMARY.md)

## Requirements

- Node.js >= 22

## Quick start

```bash
npm install && npm run build && npm link
codex-gw init                     # create ~/.codex-gw/config.json
# edit config.json to add your provider + models
codex-gw config sync --yes        # write catalog + patch ~/.codex/config.toml
codex-gw serve
```

## Config (`~/.codex-gw/config.json`)

```json
{
  "host": "127.0.0.1",
  "port": 8765,
  "providers": {
    "deepseek": {
      "baseUrl": "https://api.deepseek.com/v1",
      "apiKey": "$DEEPSEEK_API_KEY",
      "headers": {}
    }
  },
  "models": [
    {
      "id": "deepseek-chat",
      "provider": "deepseek",
      "upstreamModel": "deepseek-chat",
      "displayName": "DeepSeek Chat"
    }
  ],
  "nativeModels": ["gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini"]
}
```

- **`providers`** — map of named OpenAI-compatible backends (`baseUrl`, `apiKey`, optional `headers`).
- **`models`** — entries routed to a provider (`id`, `provider`, `upstreamModel`, `displayName`).
- **`modelCatalogPath` / `codexConfigPath`** — optional path overrides for generated catalog and Codex config patching.
- **`nativeModels`** — GPT model IDs used as catalog fallback and forwarded unchanged to OpenAI.
- API keys support `$ENV_VAR` references. Config resolved from `--config <path>` → `CODEX_GW_CONFIG` → `~/.codex-gw/config.json`.

## Key commands

```bash
codex-gw --help
codex-gw --json doctor                 # verify setup
codex-gw config sync --yes             # one-shot: catalog + config.toml patch
codex-gw serve --verbose               # start gateway with routing logs
codex-gw reset --yes                   # remove managed block from config.toml
codex-gw provider add <name> ...       # add provider + model from CLI
codex-gw provider remove <name>
codex-gw model list
```

All commands accept `--json` for script-friendly output.

## Routing

| Endpoint                    | Description              |
| --------------------------- | ------------------------ |
| `GET /health`               | Health check             |
| `GET /v1/models`            | Model list from catalog  |
| `POST /v1/responses`        | Responses API (HTTP)     |
| `POST /v1/chat/completions` | Chat Completions API     |
| `WS /v1/responses`          | Responses API (WebSocket)|

- **Custom models** — Responses→Chat Completions translation, forwarded to the matching provider.
- **Native pass-through** — GPT requests sent unchanged to `chatgpt.com` or `api.openai.com`.
- **WebSocket** — full protocol support including prewarm frames, rate-limit messages, and per-session history.

## Development

```bash
npm run build      # compile TypeScript
npm test           # build + run tests (Node --test)
npm start          # start with default config
```
