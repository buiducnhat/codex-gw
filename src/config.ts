// @ts-nocheck
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	DEFAULT_CATALOG_PATH,
	DEFAULT_CONFIG_PATH,
	resolveConfigPath,
} from "./paths.js";
export const EXAMPLE_CONFIG = {
	host: "127.0.0.1",
	port: 8765,
	modelCatalogPath: DEFAULT_CATALOG_PATH,
	providers: {
		deepseek: {
			baseUrl: "https://api.deepseek.com/v1",
			apiKey: "$DEEPSEEK_API_KEY",
		},
	},
	models: [
		{
			id: "deepseek-chat",
			provider: "deepseek",
			upstreamModel: "deepseek-chat",
			displayName: "DeepSeek Chat",
		},
	],
	nativeModels: ["gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini"],
};
export function ensureDefaultConfig(path = DEFAULT_CONFIG_PATH) {
	if (existsSync(path)) return path;
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(EXAMPLE_CONFIG, null, 2)}\n`, "utf-8");
	return path;
}
export function loadConfig(explicit) {
	const path = resolveConfigPath(explicit);
	if (!existsSync(path)) {
		throw new Error(`Config not found at ${path}. Run: codex-gw init`);
	}
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(path, "utf-8"));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Invalid JSON config at ${path}: ${message}`);
	}
	const config = normalizeConfig(parsed);
	return { path, config };
}
export function normalizeConfig(value) {
	if (!isRecord(value)) throw new Error("Config must be a JSON object");
	const host = stringOr(value.host, "127.0.0.1");
	const port = numberOr(value.port, 8765);
	const providers = normalizeProviders(value.providers);
	const models = normalizeModels(value.models);
	const nativeModels = Array.isArray(value.nativeModels)
		? value.nativeModels.filter(
				(item) => typeof item === "string" && item.length > 0,
			)
		: [];
	return {
		host,
		port,
		codexConfigPath:
			typeof value.codexConfigPath === "string"
				? value.codexConfigPath
				: undefined,
		modelCatalogPath:
			typeof value.modelCatalogPath === "string"
				? value.modelCatalogPath
				: DEFAULT_CATALOG_PATH,
		providers,
		models,
		nativeModels,
	};
}
export function modelRoute(config, id) {
	return config.models.find((model) => model.id === id);
}
export function resolveSecret(value) {
	if (!value) return { value: "", source: "missing" };
	if (value.startsWith("$")) {
		const envName = value.slice(1);
		return {
			value: process.env[envName] || "",
			source: process.env[envName] ? "env" : "missing",
		};
	}
	return { value, source: "config" };
}
function normalizeProviders(value) {
	if (!isRecord(value)) return {};
	const providers = {};
	for (const [name, provider] of Object.entries(value)) {
		if (!isRecord(provider)) continue;
		const baseUrl =
			typeof provider.baseUrl === "string"
				? provider.baseUrl
				: typeof provider.base_url === "string"
					? provider.base_url
					: "";
		if (!baseUrl) continue;
		const apiKey =
			typeof provider.apiKey === "string"
				? provider.apiKey
				: typeof provider.api_key === "string"
					? provider.api_key
					: undefined;
		const headers = isStringMap(provider.headers)
			? provider.headers
			: undefined;
		const deepseekThinkingReplay =
			typeof provider.deepseekThinkingReplay === "boolean"
				? provider.deepseekThinkingReplay
				: typeof provider.deepseek_thinking_replay === "boolean"
					? provider.deepseek_thinking_replay
					: undefined;
		providers[name] = { baseUrl, apiKey, headers, deepseekThinkingReplay };
	}
	return providers;
}
function normalizeModels(value) {
	if (!Array.isArray(value)) return [];
	const models = [];
	for (const item of value) {
		if (!isRecord(item) || typeof item.id !== "string" || !item.id) continue;
		models.push({
			id: item.id,
			provider: typeof item.provider === "string" ? item.provider : undefined,
			upstreamModel:
				typeof item.upstreamModel === "string"
					? item.upstreamModel
					: typeof item.upstream_model === "string"
						? item.upstream_model
						: item.id,
			displayName:
				typeof item.displayName === "string" ? item.displayName : undefined,
			deepseekThinkingReplay:
				typeof item.deepseekThinkingReplay === "boolean"
					? item.deepseekThinkingReplay
					: typeof item.deepseek_thinking_replay === "boolean"
						? item.deepseek_thinking_replay
						: undefined,
		});
	}
	return models;
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStringMap(value) {
	return (
		isRecord(value) &&
		Object.values(value).every((item) => typeof item === "string")
	);
}
function stringOr(value, fallback) {
	return typeof value === "string" && value ? value : fallback;
}
function numberOr(value, fallback) {
	return typeof value === "number" && Number.isInteger(value) && value > 0
		? value
		: fallback;
}
