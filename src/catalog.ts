// @ts-nocheck
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CODEX_MODELS_CACHE_PATH, DEFAULT_CATALOG_PATH } from "./paths.js";
export function buildModelCatalog(config) {
	const native = nativeModelsFromCache(config.nativeModels || []);
	const custom = config.models.map((model) => customCatalogModel(model));
	return dedupeCatalog([...native, ...custom]);
}
export function writeModelCatalog(config) {
	const path = config.modelCatalogPath || DEFAULT_CATALOG_PATH;
	mkdirSync(dirname(path), { recursive: true });
	const catalog = buildModelCatalog(config);
	writeFileSync(path, `${JSON.stringify(catalog, null, 2)}\n`, "utf-8");
	return path;
}
export function readModelCatalog(path) {
	if (!existsSync(path)) return null;
	try {
		const parsed = JSON.parse(readFileSync(path, "utf-8"));
		if (parsed && Array.isArray(parsed.models)) return parsed;
	} catch {
		return null;
	}
	return null;
}
function nativeModelsFromCache(fallbackIds) {
	if (existsSync(CODEX_MODELS_CACHE_PATH)) {
		try {
			const parsed = JSON.parse(readFileSync(CODEX_MODELS_CACHE_PATH, "utf-8"));
			if (Array.isArray(parsed.models)) {
				return parsed.models
					.filter((item) => typeof item === "object" && item !== null)
					.map((item) => {
						const slug = String(item.slug || item.model || item.id || "");
						return {
							...item,
							slug,
							model: String(item.model || slug),
							display_name: String(item.display_name || item.name || slug),
							provider: "openai",
							backend_provider: undefined,
							backend_model: undefined,
						};
					})
					.filter((item) => item.slug);
			}
		} catch {
			// Use configured fallback below.
		}
	}
	return fallbackIds.map((id) => ({
		slug: id,
		model: id,
		display_name: id,
		provider: "openai",
		description: `Native GPT pass-through model: ${id}`,
		supported_in_api: true,
		visibility: "list",
		available_in_plans: [
			"free",
			"plus",
			"pro",
			"team",
			"business",
			"enterprise",
		],
	}));
}
function customCatalogModel(model) {
	const backendProvider = model.provider || "";
	const backendModel = model.upstreamModel || model.id;
	return {
		slug: model.id,
		model: model.id,
		display_name: model.displayName || model.id,
		provider: "codex-gw",
		backend_provider: backendProvider,
		backend_model: backendModel,
		description: `Custom OpenAI-compatible model: ${model.id}${backendProvider ? ` (${backendProvider}/${backendModel})` : ""}`,
		context_window: 200000,
		max_context_window: 1000000,
		auto_compact_token_limit: 160000,
		truncation_policy: { mode: "tokens", limit: 48000 },
		default_reasoning_level: "medium",
		supported_reasoning_levels: [{ effort: "medium", description: "Balanced" }],
		default_reasoning_summary: "none",
		reasoning_summary_format: "none",
		supports_reasoning_summaries: false,
		default_verbosity: "low",
		support_verbosity: false,
		apply_patch_tool_type: "freeform",
		web_search_tool_type: "text",
		supports_search_tool: false,
		supports_parallel_tool_calls: true,
		experimental_supported_tools: ["mcp"],
		input_modalities: ["text"],
		supports_image_detail_original: false,
		shell_type: "shell_command",
		visibility: "list",
		minimal_client_version: "0.0.1",
		supported_in_api: true,
		availability_nux: null,
		upgrade: null,
		priority: 100,
		prefer_websockets: false,
		available_in_plans: [
			"free",
			"plus",
			"pro",
			"team",
			"business",
			"enterprise",
		],
		base_instructions:
			"You are a coding agent running in Codex through a local file-configured gateway.",
		model_messages: {
			instructions_template:
				"You are Codex running on {model_name} through a local file-configured gateway. Be a helpful, direct coding collaborator.",
			instructions_variables: { model_name: backendModel },
		},
	};
}
function dedupeCatalog(models) {
	const seen = new Set();
	const result = [];
	for (const model of models) {
		if (!model.slug || seen.has(model.slug)) continue;
		seen.add(model.slug);
		result.push(model);
	}
	return { models: result };
}
