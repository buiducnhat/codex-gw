// @ts-nocheck

import assert from "node:assert/strict";
import test from "node:test";
import {
	chatCompletionToResponse,
	extractNamespaceMap,
	ResponsesStreamState,
	responsesToChat,
} from "../src/translator.js";

test("converts a basic responses request to chat completions", () => {
	const chat = responsesToChat(
		{
			model: "custom",
			instructions: "Be concise",
			input: [
				{
					type: "message",
					role: "user",
					content: [{ type: "input_text", text: "Hello" }],
				},
			],
			max_output_tokens: 100,
		},
		"upstream",
	);
	assert.equal(chat.model, "upstream");
	assert.equal(chat.messages[0].role, "system");
	assert.equal(chat.messages[1].content, "Hello");
	assert.equal(chat.max_tokens, 100);
});
test("converts chat completions text to a responses body", () => {
	const response = chatCompletionToResponse(
		{
			id: "chatcmpl_1",
			choices: [{ message: { content: "Hi" } }],
		},
		"custom",
	);
	assert.equal(response.id, "chatcmpl_1");
	assert.equal(response.output[0].type, "message");
	assert.equal(response.output[0].content[0].text, "Hi");
});
test("converts namespace tools to chat completion functions", () => {
	const chat = responsesToChat(
		{
			model: "custom",
			input: "Read the file",
			tools: [
				{
					type: "namespace",
					name: "local_shell",
					functions: [
						{
							name: "exec_command",
							description: "Run a shell command",
							input_schema: {
								type: "object",
								properties: { cmd: { type: "string" } },
								required: ["cmd"],
							},
						},
					],
				},
			],
		},
		"upstream",
	);
	assert.equal(chat.tools[0].function.name, "local_shell_exec_command");
	assert.equal(chat.tools[0].function.parameters.required[0], "cmd");
});
test("streams chat tool calls as codex function_call items with namespace", async () => {
	const namespaceMap = extractNamespaceMap([
		{
			type: "namespace",
			name: "local_shell",
			functions: [{ name: "exec_command" }],
		},
	]);
	const state = new ResponsesStreamState("custom", namespaceMap);
	const events = [];
	const write = async (payload) => {
		events.push(payload);
	};
	await state.start(write);
	await state.writeChatDelta(write, {
		choices: [
			{
				delta: {
					tool_calls: [
						{
							index: 0,
							id: "call_1",
							function: {
								name: "local_shell_exec_command",
								arguments: '{"cmd":"sed -n \'1,120p\' README.md"}',
							},
						},
					],
				},
			},
		],
	});
	await state.finish(write);
	const done = events.find(
		(event) =>
			event.type === "response.output_item.done" &&
			event.item?.type === "function_call",
	);
	assert.equal(done.item.namespace, "local_shell");
	assert.equal(done.item.name, "exec_command");
	assert.match(done.item.arguments, /README\.md/);
});
