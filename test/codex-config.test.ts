// @ts-nocheck

import assert from "node:assert/strict";
import test from "node:test";
import {
	managedBlock,
	stripManagedBlocks,
	stripPublicSchemaDirective,
} from "../src/codex-config.js";

const config = {
	host: "127.0.0.1",
	port: 8765,
	modelCatalogPath: "/tmp/catalog.json",
	providers: {},
	models: [],
};
test("managed block contains gateway base url and catalog", () => {
	const block = managedBlock(config);
	assert.match(block, /model_catalog_json = "\/tmp\/catalog\.json"/);
	assert.match(block, /base_url = "http:\/\/127\.0\.0\.1:8765\/v1"/);
	assert.match(block, /\[model_providers\.codex-gw\]/);
});
test("stripManagedBlocks preserves user config", () => {
	const source = `${managedBlock(config)}\n\nmodel = "gpt-5"\n`;
	assert.equal(stripManagedBlocks(source), 'model = "gpt-5"\n');
});
test("stripPublicSchemaDirective removes public schema false positives", () => {
	const source =
		'#:schema https://developers.openai.com/codex/config-schema.json\npersonality = "pragmatic"\n';
	assert.equal(
		stripPublicSchemaDirective(source),
		'personality = "pragmatic"\n',
	);
});
