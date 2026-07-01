// @ts-nocheck
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CODEX_CONFIG_PATH, DEFAULT_CATALOG_PATH } from "./paths.js";

const TOP_START = "# >>> codex-gw managed >>>";
const TOP_END = "# <<< codex-gw managed <<<";
const PUBLIC_SCHEMA_DIRECTIVE =
	"#:schema https://developers.openai.com/codex/config-schema.json";
export function managedBlock(config) {
	const host = config.host || "127.0.0.1";
	const port = config.port || 8765;
	const catalogPath = config.modelCatalogPath || DEFAULT_CATALOG_PATH;
	return `${TOP_START}
model_catalog_json = "${escapeToml(catalogPath)}"
openai_base_url = "http://${host}:${port}/v1"

[model_providers.codex-gw]
name = "Codex GW"
base_url = "http://${host}:${port}/v1"
wire_api = "responses"
requires_openai_auth = true
experimental_bearer_token = "dummy"
request_max_retries = 3
stream_max_retries = 3
stream_idle_timeout_ms = 600000
${TOP_END}`;
}
export function stripManagedBlocks(content) {
	const pattern = new RegExp(
		`${escapeRegExp(TOP_START)}[\\s\\S]*?${escapeRegExp(TOP_END)}\\n?`,
		"g",
	);
	return content.replace(pattern, "").trimStart();
}
export function stripPublicSchemaDirective(content) {
	return content
		.split("\n")
		.filter((line) => line.trim() !== PUBLIC_SCHEMA_DIRECTIVE)
		.join("\n")
		.trimStart();
}
export function patchCodexConfig(config, opts = {}) {
	const path = opts.path || config.codexConfigPath || CODEX_CONFIG_PATH;
	const current = existsSync(path) ? readFileSync(path, "utf-8") : "";
	const stripped = stripPublicSchemaDirective(
		stripManagedBlocks(current),
	).trimEnd();
	const next = `${managedBlock(config)}\n\n${stripped ? `${stripped}\n` : ""}`;
	if (opts.dryRun) {
		return { ok: true, path, changed: next !== current, content: next };
	}
	mkdirSync(dirname(path), { recursive: true });
	let backupPath;
	if (existsSync(path)) {
		backupPath = `${path}.bak_${Date.now()}`;
		writeFileSync(backupPath, current, "utf-8");
	}
	writeFileSync(path, next, "utf-8");
	return { ok: true, path, changed: next !== current, backupPath };
}
export function resetCodexConfig(config, opts = {}) {
	const path = opts.path || config.codexConfigPath || CODEX_CONFIG_PATH;
	if (!existsSync(path)) return { ok: true, path, changed: false };
	const current = readFileSync(path, "utf-8");
	const next = stripManagedBlocks(current);
	if (opts.dryRun)
		return { ok: true, path, changed: next !== current, content: next };
	const backupPath = `${path}.bak_${Date.now()}`;
	writeFileSync(backupPath, current, "utf-8");
	writeFileSync(path, next, "utf-8");
	return { ok: true, path, changed: next !== current, backupPath };
}
function escapeToml(value) {
	return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
