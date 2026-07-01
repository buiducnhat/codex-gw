// @ts-nocheck
import { homedir } from "node:os";
import { join, resolve } from "node:path";
export const APP_DIR = join(homedir(), ".codex-gw");
export const DEFAULT_CONFIG_PATH = join(APP_DIR, "config.json");
export const DEFAULT_CATALOG_PATH = join(APP_DIR, "model_catalog.json");
export const CODEX_CONFIG_PATH = join(homedir(), ".codex", "config.toml");
export const CODEX_AUTH_PATH = join(homedir(), ".codex", "auth.json");
export const CODEX_MODELS_CACHE_PATH = join(
	homedir(),
	".codex",
	"models_cache.json",
);
export function resolveConfigPath(explicit) {
	if (explicit) return resolve(explicit);
	if (process.env.CODEX_GW_CONFIG) return resolve(process.env.CODEX_GW_CONFIG);
	return DEFAULT_CONFIG_PATH;
}
