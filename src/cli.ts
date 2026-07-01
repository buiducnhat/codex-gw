#!/usr/bin/env node
// @ts-nocheck
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Command } from "commander";
import {
	buildModelCatalog,
	readModelCatalog,
	writeModelCatalog,
} from "./catalog.js";
import { patchCodexConfig, resetCodexConfig } from "./codex-config.js";
import { ensureDefaultConfig, loadConfig, resolveSecret } from "./config.js";
import { serveGateway } from "./gateway.js";
import { fail, printResult } from "./output.js";
import {
	CODEX_AUTH_PATH,
	CODEX_CONFIG_PATH,
	DEFAULT_CONFIG_PATH,
	resolveConfigPath,
} from "./paths.js";

const program = new Command();
program
	.name("codex-gw")
	.description(
		"Small file-configured Codex Desktop gateway with native GPT pass-through.",
	)
	.version("0.1.0")
	.option("--json", "emit stable JSON")
	.option("-c, --config <path>", "config file path");
program
	.command("init")
	.description("Create a starter config file.")
	.option("-f, --force", "overwrite existing config")
	.action((opts) =>
		withErrors(() => {
			const path = resolveConfigPath(globalOpts().config);
			if (existsSync(path) && !opts.force) {
				printResult(
					{ ok: true, path, created: false, message: "Config already exists" },
					globalOpts().json,
				);
				return;
			}
			ensureDefaultConfig(path);
			printResult({ ok: true, path, created: true }, globalOpts().json);
		}),
	);
program
	.command("doctor")
	.description("Verify config, auth source, catalog path, and provider setup.")
	.action(() =>
		withErrors(() => {
			const path = resolveConfigPath(globalOpts().config);
			const configExists = existsSync(path);
			const result = {
				ok: true,
				config: { path, exists: configExists },
				codex: {
					configPath: CODEX_CONFIG_PATH,
					configExists: existsSync(CODEX_CONFIG_PATH),
					authPath: CODEX_AUTH_PATH,
					authExists: existsSync(CODEX_AUTH_PATH),
				},
			};
			if (!configExists) {
				result.ok = false;
				result.missingSetup = "Run: codex-gw init";
				printResult(result, globalOpts().json);
				return;
			}
			const loaded = loadConfig(globalOpts().config);
			const catalogPath = loaded.config.modelCatalogPath;
			result.gateway = {
				host: loaded.config.host,
				port: loaded.config.port,
				baseUrl: `http://${loaded.config.host}:${loaded.config.port}/v1`,
			};
			result.catalog = {
				path: catalogPath,
				exists: catalogPath ? existsSync(catalogPath) : false,
			};
			result.providers = Object.entries(loaded.config.providers).map(
				([name, provider]) => {
					const secret = resolveSecret(provider.apiKey);
					return {
						name,
						baseUrl: provider.baseUrl,
						apiKeyAvailable: !!secret.value,
						authSource: secret.source,
					};
				},
			);
			result.models = loaded.config.models.map((model) => ({
				id: model.id,
				provider: model.provider || "native",
				upstreamModel: model.upstreamModel || model.id,
				routable: !model.provider || !!loaded.config.providers[model.provider],
			}));
			result.nativePassThrough = {
				enabled: true,
				authSource: existsSync(CODEX_AUTH_PATH)
					? "codex-auth"
					: process.env.OPENAI_API_KEY
						? "env"
						: "request-or-missing",
			};
			result.ok = result.models.every((model) => model.routable);
			printResult(result, globalOpts().json);
		}),
	);
program
	.command("serve")
	.description("Run the local gateway server.")
	.option("--verbose", "log routing decisions to stderr")
	.action((opts) =>
		withErrors(async () => {
			const { config } = loadConfig(globalOpts().config);
			writeModelCatalog(config);
			const server = await serveGateway(config, { verbose: opts.verbose });
			const address = server.address();
			const url =
				typeof address === "object" && address
					? `http://${address.address}:${address.port}/v1`
					: `http://${config.host}:${config.port}/v1`;
			if (globalOpts().json) printResult({ ok: true, listening: url }, true);
			else process.stderr.write(`codex-gw listening on ${url}\n`);
		}),
	);
program
	.command("install")
	.description("Patch ~/.codex/config.toml with the codex-gw managed block.")
	.option("--yes", "apply the change")
	.option("--dry-run", "print the patched config without writing")
	.action((opts) =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const catalogPath = writeModelCatalog(config);
			const dryRun = opts.dryRun || !opts.yes;
			const result = patchCodexConfig(config, { dryRun });
			printResult({ ...result, dryRun, catalogPath }, globalOpts().json);
		}),
	);
program
	.command("reset")
	.description("Remove the codex-gw managed block from ~/.codex/config.toml.")
	.option("--yes", "apply the change")
	.option("--dry-run", "print the reset config without writing")
	.action((opts) =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const dryRun = opts.dryRun || !opts.yes;
			const result = resetCodexConfig(config, { dryRun });
			printResult({ ...result, dryRun }, globalOpts().json);
		}),
	);
const configCmd = program
	.command("config")
	.description("Read config paths and config content.");
configCmd
	.command("path")
	.description("Print the resolved config path.")
	.action(() => {
		printResult(
			{ ok: true, path: resolveConfigPath(globalOpts().config) },
			globalOpts().json,
		);
	});
configCmd
	.command("show")
	.description("Print the normalized config with secrets redacted.")
	.action(() =>
		withErrors(() => {
			const loaded = loadConfig(globalOpts().config);
			const redacted = {
				...loaded.config,
				providers: Object.fromEntries(
					Object.entries(loaded.config.providers).map(([name, provider]) => [
						name,
						{
							...provider,
							apiKey: provider.apiKey ? redact(provider.apiKey) : undefined,
						},
					]),
				),
			};
			printResult(
				{ ok: true, path: loaded.path, config: redacted },
				globalOpts().json,
			);
		}),
	);
configCmd
	.command("sync")
	.description("Write the model catalog and patch Codex Desktop config.toml.")
	.option("--yes", "apply the config.toml change")
	.option("--dry-run", "show the config.toml change without writing it")
	.action((opts) =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const catalogPath = writeModelCatalog(config);
			const dryRun = opts.dryRun || !opts.yes;
			const result = patchCodexConfig(config, { dryRun });
			printResult({ ...result, dryRun, catalogPath }, globalOpts().json);
		}),
	);
const providers = program
	.command("provider")
	.description("Manage custom OpenAI-compatible providers in config.json.");
providers
	.command("list")
	.description("List configured providers with redacted auth.")
	.action(() =>
		withErrors(() => {
			const { path, config } = loadConfig(globalOpts().config);
			const items = Object.entries(config.providers).map(([name, provider]) => {
				const secret = resolveSecret(provider.apiKey);
				return {
					name,
					baseUrl: provider.baseUrl,
					apiKey: provider.apiKey ? redact(provider.apiKey) : undefined,
					apiKeyAvailable: !!secret.value,
					authSource: secret.source,
				};
			});
			printResult({ ok: true, path, providers: items }, globalOpts().json);
		}),
	);
providers
	.command("add <name>")
	.description("Add or update a provider and optionally expose a model.")
	.requiredOption(
		"--base-url <url>",
		"OpenAI-compatible base URL, for example https://api.deepseek.com/v1",
	)
	.option(
		"--api-key <value>",
		"literal key or env reference such as $DEEPSEEK_API_KEY",
	)
	.option("--model <id>", "model id to expose in Codex")
	.option(
		"--upstream-model <id>",
		"upstream provider model id; defaults to --model",
	)
	.option("--display-name <name>", "display name in Codex model picker")
	.action((name, opts) =>
		withErrors(() => {
			const loaded = loadConfig(globalOpts().config);
			loaded.config.providers[name] = {
				baseUrl: stripTrailingSlash(opts.baseUrl),
				apiKey: opts.apiKey,
			};
			if (opts.model) {
				upsertModel(loaded.config, {
					id: opts.model,
					provider: name,
					upstreamModel: opts.upstreamModel || opts.model,
					displayName: opts.displayName,
				});
			}
			saveConfig(loaded.path, loaded.config);
			printResult(
				{
					ok: true,
					path: loaded.path,
					provider: name,
					model: opts.model || null,
				},
				globalOpts().json,
			);
		}),
	);
providers
	.command("remove <name>")
	.description("Remove a provider and its configured custom model routes.")
	.option("--keep-models", "leave model entries in config")
	.action((name, opts) =>
		withErrors(() => {
			const loaded = loadConfig(globalOpts().config);
			const existed = !!loaded.config.providers[name];
			delete loaded.config.providers[name];
			if (!opts.keepModels) {
				loaded.config.models = loaded.config.models.filter(
					(model) => model.provider !== name,
				);
			}
			saveConfig(loaded.path, loaded.config);
			printResult(
				{
					ok: true,
					path: loaded.path,
					removed: existed,
					keptModels: !!opts.keepModels,
				},
				globalOpts().json,
			);
		}),
	);
const models = program
	.command("models")
	.description("List and sync Codex model catalog.");
models
	.command("list")
	.description("List configured third-party and native models.")
	.option("--full", "print full catalog entries")
	.action((opts) =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const catalog = readModelCatalog(config.modelCatalogPath || "") || {
				models: [],
			};
			const listed = opts.full
				? catalog.models
				: catalog.models.map((model) => ({
						id: model.slug,
						displayName: model.display_name,
						provider: model.backend_provider || model.provider,
						upstreamModel: model.backend_model || model.model,
						native: !model.backend_provider,
					}));
			printResult({ ok: true, models: listed }, globalOpts().json);
		}),
	);
models
	.command("sync")
	.description(
		"Write the model catalog file from config and Codex native cache.",
	)
	.action(() =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const path = writeModelCatalog(config);
			const catalog = readModelCatalog(path);
			printResult(
				{ ok: true, path, count: catalog?.models.length || 0 },
				globalOpts().json,
			);
		}),
	);
const model = program
	.command("model")
	.description("Manage model catalog entries.");
model
	.command("list")
	.description("List the model catalog Codex Desktop will see.")
	.option("--full", "print full catalog entries")
	.action((opts) =>
		withErrors(() => {
			const { config } = loadConfig(globalOpts().config);
			const catalog =
				readModelCatalog(config.modelCatalogPath || "") ||
				buildModelCatalog(config);
			const listed = opts.full
				? catalog.models
				: catalog.models.map((entry) => ({
						id: entry.slug,
						displayName: entry.display_name,
						provider: entry.backend_provider || entry.provider,
						upstreamModel: entry.backend_model || entry.model,
						native: !entry.backend_provider,
					}));
			printResult({ ok: true, models: listed }, globalOpts().json);
		}),
	);
const request = program
	.command("request")
	.description("Raw request against the running local gateway.");
request
	.command("get <path>")
	.description("GET a gateway path, for example /health or /v1/models.")
	.action((pathValue) => {
		withErrors(async () => {
			const { config } = loadConfig(globalOpts().config);
			await rawRequest(config, "GET", pathValue);
		});
	});
request
	.command("post <path>")
	.description("POST JSON to a gateway path.")
	.option("--body <json>", "inline JSON body")
	.option("--body-file <path>", "read JSON body from file")
	.action((pathValue, opts) => {
		withErrors(async () => {
			const { config } = loadConfig(globalOpts().config);
			const body = opts.bodyFile
				? readFileSync(opts.bodyFile, "utf-8")
				: opts.body || "{}";
			await rawRequest(config, "POST", pathValue, body);
		});
	});
program.parseAsync(process.argv).catch((error) => {
	const message = error instanceof Error ? error.message : String(error);
	fail(message, globalOpts().json);
});
function globalOpts() {
	const opts = program.opts();
	return { json: !!opts.json, config: opts.config };
}
async function rawRequest(config, method, pathValue, body) {
	const path = pathValue.startsWith("/") ? pathValue : `/${pathValue}`;
	const response = await fetch(`http://${config.host}:${config.port}${path}`, {
		method,
		headers: body ? { "Content-Type": "application/json" } : undefined,
		body,
	});
	const text = await response.text();
	let parsed = text;
	try {
		parsed = JSON.parse(text);
	} catch {}
	printResult(
		{ ok: response.ok, status: response.status, body: parsed },
		globalOpts().json,
	);
	if (!response.ok) process.exitCode = 1;
}
function redact(value) {
	if (value.startsWith("$")) return value;
	if (value.length <= 8) return "***";
	return `${value.slice(0, 3)}...${value.slice(-3)}`;
}
function saveConfig(path, config) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, "utf-8");
}
function upsertModel(config, model) {
	const index = config.models.findIndex((item) => item.id === model.id);
	if (index >= 0) config.models[index] = { ...config.models[index], ...model };
	else config.models.push(model);
}
function stripTrailingSlash(value) {
	return value.replace(/\/+$/, "");
}
function withErrors(fn) {
	Promise.resolve()
		.then(fn)
		.catch((error) => {
			const message = error instanceof Error ? error.message : String(error);
			fail(message, globalOpts().json);
		});
}
if (!existsSync(DEFAULT_CONFIG_PATH)) {
	// Keep startup cheap; commands that need config still report the missing setup.
}
