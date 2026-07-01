// @ts-nocheck

import assert from "node:assert/strict";
import test from "node:test";
import { normalizeConfig, resolveSecret } from "../src/config.js";

test("normalizes camelCase and snake_case provider fields", () => {
	const config = normalizeConfig({
		providers: {
			deepseek: {
				base_url: "https://api.example/v1",
				api_key: "$DEEPSEEK_API_KEY",
			},
		},
		models: [
			{ id: "coder", provider: "deepseek", upstream_model: "deepseek-chat" },
		],
	});
	assert.equal(config.host, "127.0.0.1");
	assert.equal(config.port, 8765);
	assert.equal(config.providers.deepseek.baseUrl, "https://api.example/v1");
	assert.equal(config.providers.deepseek.apiKey, "$DEEPSEEK_API_KEY");
	assert.equal(config.models[0].upstreamModel, "deepseek-chat");
});
test("resolves env secrets without exposing missing values", () => {
	delete process.env.CODEX_GW_TEST_KEY;
	assert.deepEqual(resolveSecret("$CODEX_GW_TEST_KEY"), {
		value: "",
		source: "missing",
	});
	process.env.CODEX_GW_TEST_KEY = "secret";
	assert.deepEqual(resolveSecret("$CODEX_GW_TEST_KEY"), {
		value: "secret",
		source: "env",
	});
	assert.deepEqual(resolveSecret("literal"), {
		value: "literal",
		source: "config",
	});
});
