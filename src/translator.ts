// @ts-nocheck
export function extractNamespaceMap(tools) {
	if (!Array.isArray(tools)) return {};
	const nsMap = {};
	for (const tool of tools) {
		if (!isRecord(tool) || tool.type !== "namespace") continue;
		const namespaceName = tool.name || "";
		const funcs = tool.functions || tool.tools || [];
		for (const f of funcs) {
			if (isRecord(f) && f.name) nsMap[f.name] = namespaceName;
		}
	}
	return nsMap;
}
function unflattenToolCall(name, namespaceMap = {}) {
	if (name in namespaceMap) return [name, namespaceMap[name]];
	for (const [fnName, namespace] of Object.entries(namespaceMap)) {
		if (name === `${namespace}_${fnName}` || name === `${namespace}__${fnName}`)
			return [fnName, namespace];
	}
	if (name.includes("__")) {
		const parts = name.split("__");
		const fnName = parts.pop();
		return [fnName || name, parts.join("__") || null];
	}
	return [name, null];
}
function patchToolCallArguments(_fnName, argumentsStr) {
	return argumentsStr || "";
}
export function responsesToChat(body, upstreamModel) {
	const messages = [];
	const instructions = contentToText(body.instructions || "");
	if (instructions) messages.push({ role: "system", content: instructions });
	for (const item of responsesInputToMessages(body.input)) {
		messages.push(item);
	}
	const chat = {
		model: upstreamModel,
		messages: normalizeMessages(messages),
		stream: !!body.stream,
	};
	copyIfPresent(body, chat, "temperature");
	copyIfPresent(body, chat, "top_p");
	if (body.max_output_tokens !== undefined)
		chat.max_tokens = body.max_output_tokens;
	else copyIfPresent(body, chat, "max_tokens");
	copyIfPresent(body, chat, "parallel_tool_calls");
	copyIfPresent(body, chat, "reasoning_effort");
	const tools = responsesToolsToChatTools(body.tools);
	if (tools.length > 0) {
		chat.tools = tools;
		copyIfPresent(body, chat, "tool_choice");
	}
	return chat;
}
export function chatCompletionToResponse(
	payload,
	requestedModel,
	namespaceMap,
) {
	const choice = (payload.choices || [{}])[0];
	const message = choice.message || {};
	const output = [];
	const reasoning = message.reasoning_content || message.reasoning;
	if (reasoning) {
		output.push({
			id: "reasoning_0",
			type: "reasoning",
			status: "completed",
			summary: [{ type: "summary_text", text: String(reasoning) }],
		});
	}
	const text = stripThink(String(message.content || ""));
	if (text) {
		output.push({
			id: "msg_0",
			type: "message",
			status: "completed",
			role: "assistant",
			phase: "final_answer",
			content: [{ type: "output_text", text, annotations: [] }],
		});
	}
	const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
	for (const call of toolCalls) {
		const fn = call.function || {};
		const [name, namespace] = unflattenToolCall(fn.name || "", namespaceMap);
		const item = {
			id: call.id || "call_0",
			type: "function_call",
			status: "completed",
			call_id: call.id || "call_0",
			name,
			arguments: patchToolCallArguments(name, fn.arguments || ""),
		};
		if (namespace) item.namespace = namespace;
		output.push({
			...item,
		});
	}
	if (output.length === 0) {
		output.push({
			id: "msg_0",
			type: "message",
			status: "completed",
			role: "assistant",
			phase: "final_answer",
			content: [{ type: "output_text", text: " ", annotations: [] }],
		});
	}
	return {
		id: payload.id || `resp_${Date.now()}`,
		object: "response",
		created_at: payload.created || Math.floor(Date.now() / 1000),
		completed_at: Math.floor(Date.now() / 1000),
		status: "completed",
		model: requestedModel,
		output,
		usage: payload.usage,
	};
}
function generateRandomHex(length) {
	let result = "";
	const chars = "0123456789abcdef";
	for (let i = 0; i < length; i++)
		result += chars[Math.floor(Math.random() * chars.length)];
	return result;
}
export class ResponsesStreamState {
	responseId;
	messageItemId;
	model;
	messageIndex = null;
	messageText = "";
	messageOpened = false;
	messageClosed = false;
	nextOutputIndex = 0;
	sequenceNumber = 1;
	metadata;
	reasoningState = null;
	toolCalls = {};
	namespaceMap;
	constructor(
		model,
		namespaceMap,
		_sessionId,
		_onTextChunk,
		_onTextDone,
		metadata,
	) {
		this.responseId = `resp_${generateRandomHex(48)}`;
		this.messageItemId = `msg_${generateRandomHex(48)}`;
		this.model = model;
		this.metadata = metadata;
		this.namespaceMap = namespaceMap || {};
	}
	wrap(writeSse) {
		return (payload) => {
			payload.sequence_number = this.sequenceNumber++;
			writeSse(payload);
		};
	}
	getAssistantMessage() {
		const toolCalls = Object.keys(this.toolCalls)
			.map(Number)
			.sort((a, b) => a - b)
			.map((index) => {
				const call = this.toolCalls[index];
				return {
					id: call.call_id,
					type: "function",
					function: { name: call.name, arguments: call.arguments || "" },
				};
			});
		return {
			role: "assistant",
			content: this.messageText || null,
			tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
		};
	}
	getReasoningContent() {
		return this.reasoningState?.text || "";
	}
	getToolCallIds() {
		return Object.keys(this.toolCalls)
			.map(Number)
			.sort((a, b) => a - b)
			.map((index) => this.toolCalls[index]?.call_id)
			.filter(Boolean);
	}
	async start(writeSse) {
		const write = this.wrap(writeSse);
		write({
			type: "response.created",
			response: this._response("in_progress"),
		});
		write({
			type: "response.in_progress",
			response: this._response("in_progress"),
		});
	}
	async writeChatDelta(writeSse, chunk) {
		const write = this.wrap(writeSse);
		const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
		if (!choice) return;
		const delta = choice.delta || {};
		const reasoning = delta.reasoning_content || delta.reasoning;
		const content = delta.content;
		if (reasoning) {
			await this._reasoningDelta(write, reasoning);
		}
		if (content) {
			// Close reasoning block before text starts
			if (this.reasoningState && !this.reasoningState.closed) {
				await this._closeReasoning(write);
			}
			const filtered = stripThink(content);
			if (filtered) await this._textDelta(write, filtered);
		}
		const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
		for (const call of toolCalls) {
			await this._toolDelta(write, call);
		}
	}
	async finish(writeSse) {
		const write = this.wrap(writeSse);
		if (this.reasoningState && !this.reasoningState.closed)
			await this._closeReasoning(write);
		if (!this.messageOpened && Object.keys(this.toolCalls).length === 0)
			await this._openMessage(write);
		if (this.messageOpened && !this.messageClosed)
			await this._closeMessage(write);
		for (const key of Object.keys(this.toolCalls)
			.map(Number)
			.sort((a, b) => a - b)) {
			const state = this.toolCalls[key];
			if (!state.added) await this._openTool(write, state);
			if (!state.closed) await this._closeTool(write, state);
		}
		const finalResp = this._response("completed", true);
		write({ type: "response.completed", response: finalResp });
		write({ type: "response.done", response: finalResp });
	}
	async _reasoningDelta(writeSse, text) {
		if (!text) return;
		if (!this.reasoningState) {
			const outputIndex = this.nextOutputIndex++;
			const itemId = `rs_${generateRandomHex(16)}`;
			this.reasoningState = {
				id: itemId,
				outputIndex,
				text: "",
				closed: false,
			};
			writeSse({
				type: "response.output_item.added",
				output_index: outputIndex,
				item: {
					id: itemId,
					type: "reasoning",
					status: "in_progress",
					summary: [],
					content: [],
					encrypted_content: null,
				},
			});
			writeSse({
				type: "response.content_part.added",
				item_id: itemId,
				output_index: outputIndex,
				content_index: 0,
				part: { type: "reasoning_text", text: "" },
			});
		}
		this.reasoningState.text += text;
		writeSse({
			type: "response.reasoning_text.delta",
			item_id: this.reasoningState.id,
			output_index: this.reasoningState.outputIndex,
			content_index: 0,
			delta: text,
		});
		writeSse({
			type: "response.reasoning_summary_text.delta",
			item_id: this.reasoningState.id,
			output_index: this.reasoningState.outputIndex,
			summary_index: 0,
			delta: text,
		});
	}
	async _closeReasoning(writeSse) {
		if (!this.reasoningState || this.reasoningState.closed) return;
		this.reasoningState.closed = true;
		const s = this.reasoningState;
		writeSse({
			type: "response.reasoning_text.done",
			item_id: s.id,
			output_index: s.outputIndex,
			content_index: 0,
			text: s.text,
		});
		writeSse({
			type: "response.reasoning_summary_text.done",
			item_id: s.id,
			output_index: s.outputIndex,
			summary_index: 0,
			text: s.text,
		});
		writeSse({
			type: "response.output_item.done",
			output_index: s.outputIndex,
			item: {
				id: s.id,
				type: "reasoning",
				summary: s.text ? [{ type: "summary_text", text: s.text }] : [],
				content: [],
				encrypted_content: null,
			},
		});
	}
	async _openMessage(writeSse) {
		this.messageIndex = this.nextOutputIndex++;
		this.messageOpened = true;
		writeSse({
			type: "response.output_item.added",
			output_index: this.messageIndex,
			item: {
				id: this.messageItemId,
				type: "message",
				status: "in_progress",
				role: "assistant",
				phase: "final_answer",
				content: [],
			},
		});
		writeSse({
			type: "response.content_part.added",
			item_id: this.messageItemId,
			output_index: this.messageIndex,
			content_index: 0,
			part: { type: "output_text", text: "", annotations: [] },
		});
	}
	async _closeMessage(writeSse) {
		if (!this.messageOpened || this.messageClosed || this.messageIndex === null)
			return;
		this.messageClosed = true;
		writeSse({
			type: "response.output_text.done",
			item_id: this.messageItemId,
			output_index: this.messageIndex,
			content_index: 0,
			text: this.messageText,
		});
		writeSse({
			type: "response.content_part.done",
			item_id: this.messageItemId,
			output_index: this.messageIndex,
			content_index: 0,
			part: { type: "output_text", text: this.messageText, annotations: [] },
		});
		writeSse({
			type: "response.output_item.done",
			output_index: this.messageIndex,
			item: this._messageItem("completed"),
		});
	}
	async _textDelta(writeSse, text) {
		if (!text) return;
		if (!this.messageOpened) await this._openMessage(writeSse);
		this.messageText += text;
		writeSse({
			type: "response.output_text.delta",
			item_id: this.messageItemId,
			output_index: this.messageIndex,
			content_index: 0,
			delta: text,
		});
	}
	async _toolDelta(writeSse, call) {
		const index = Number(call.index || 0);
		const fn = call.function || {};
		let state = this.toolCalls[index];
		if (!state) {
			const callId = call.id || `call_${generateRandomHex(12)}`;
			state = {
				id: callId,
				call_id: callId,
				name: fn.name || "",
				arguments: "",
				added: false,
				closed: false,
				outputIndex: null,
			};
			this.toolCalls[index] = state;
		} else if (fn.name) {
			state.name += fn.name;
		}
		if (state.name && !state.added) await this._openTool(writeSse, state);
		const argDelta = fn.arguments || "";
		if (argDelta) {
			state.arguments += argDelta;
			writeSse({
				type: "response.function_call_arguments.delta",
				item_id: state.id,
				output_index: state.outputIndex,
				delta: argDelta,
			});
		}
	}
	async _openTool(writeSse, state) {
		if (state.added) return;
		state.added = true;
		state.outputIndex = this.nextOutputIndex++;
		if (this.messageOpened && !this.messageClosed)
			await this._closeMessage(writeSse);
		const [name, namespace] = unflattenToolCall(state.name, this.namespaceMap);
		const item = {
			id: state.id,
			type: "function_call",
			status: "in_progress",
			call_id: state.call_id,
			name,
			arguments: "",
		};
		if (namespace) item.namespace = namespace;
		writeSse({
			type: "response.output_item.added",
			output_index: state.outputIndex,
			item,
		});
	}
	async _closeTool(writeSse, state) {
		await this._openTool(writeSse, state);
		state.closed = true;
		const [name] = unflattenToolCall(state.name, this.namespaceMap);
		state.arguments = patchToolCallArguments(name, state.arguments);
		writeSse({
			type: "response.function_call_arguments.done",
			item_id: state.id,
			output_index: state.outputIndex,
			arguments: state.arguments,
		});
		writeSse({
			type: "response.output_item.done",
			output_index: state.outputIndex,
			item: this._toolItem(state, "completed"),
		});
	}
	_messageItem(status) {
		return {
			id: this.messageItemId,
			type: "message",
			status,
			role: "assistant",
			phase: "final_answer",
			content: this.messageText
				? [{ type: "output_text", text: this.messageText, annotations: [] }]
				: [],
		};
	}
	_toolItem(state, status) {
		const [name, namespace] = unflattenToolCall(state.name, this.namespaceMap);
		const item = {
			id: state.id,
			type: "function_call",
			status,
			call_id: state.call_id,
			name,
			arguments: state.arguments || "",
		};
		if (namespace) item.namespace = namespace;
		return item;
	}
	_response(status, final = false) {
		const now = Math.floor(Date.now() / 1000);
		const output = [];
		if (final) {
			if (this.reasoningState) {
				output.push({
					id: this.reasoningState.id,
					type: "reasoning",
					summary: this.reasoningState.text
						? [{ type: "summary_text", text: this.reasoningState.text }]
						: [],
					content: [],
					encrypted_content: null,
				});
			}
			if (this.messageOpened || Object.keys(this.toolCalls).length === 0)
				output.push(this._messageItem("completed"));
			for (const key of Object.keys(this.toolCalls)
				.map(Number)
				.sort((a, b) => a - b)) {
				output.push(this._toolItem(this.toolCalls[key], "completed"));
			}
		}
		return {
			id: this.responseId,
			object: "response",
			created_at: now,
			completed_at: final ? now : null,
			status,
			model: this.model,
			output,
			metadata: this.metadata,
			usage: final
				? { input_tokens: 0, output_tokens: 0, total_tokens: 0 }
				: undefined,
		};
	}
}
export class SimpleResponsesStream {
	model;
	responseId = `resp_${Date.now()}`;
	messageId = `msg_${Date.now()}`;
	createdAt = Math.floor(Date.now() / 1000);
	text = "";
	constructor(model) {
		this.model = model;
	}
	async start(write) {
		await write({
			type: "response.created",
			response: this.response("in_progress"),
		});
		await write({
			type: "response.in_progress",
			response: this.response("in_progress"),
		});
		await write({
			type: "response.output_item.added",
			output_index: 0,
			item: {
				id: this.messageId,
				type: "message",
				status: "in_progress",
				role: "assistant",
				phase: "final_answer",
				content: [],
			},
		});
		await write({
			type: "response.content_part.added",
			item_id: this.messageId,
			output_index: 0,
			content_index: 0,
			part: { type: "output_text", text: "", annotations: [] },
		});
	}
	async delta(write, chunk) {
		const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
		const delta = choice?.delta || {};
		const content =
			typeof delta.content === "string" ? stripThink(delta.content) : "";
		const reasoning =
			typeof delta.reasoning_content === "string"
				? delta.reasoning_content
				: "";
		if (!content && !reasoning) return;
		if (content) {
			this.text += content;
			await write({
				type: "response.output_text.delta",
				item_id: this.messageId,
				output_index: 0,
				content_index: 0,
				delta: content,
			});
		} else {
			// Keep stream alive during reasoning phase — emit as a no-op delta
			await write({
				type: "response.output_text.delta",
				item_id: this.messageId,
				output_index: 0,
				content_index: 0,
				delta: "",
			});
		}
	}
	async finish(write) {
		await write({
			type: "response.output_text.done",
			item_id: this.messageId,
			output_index: 0,
			content_index: 0,
			text: this.text || " ",
		});
		await write({
			type: "response.content_part.done",
			item_id: this.messageId,
			output_index: 0,
			content_index: 0,
			part: { type: "output_text", text: this.text || " ", annotations: [] },
		});
		await write({
			type: "response.output_item.done",
			output_index: 0,
			item: {
				id: this.messageId,
				type: "message",
				status: "completed",
				role: "assistant",
				phase: "final_answer",
				content: [
					{ type: "output_text", text: this.text || " ", annotations: [] },
				],
			},
		});
		const finalResponse = this.response("completed", true);
		await write({ type: "response.completed", response: finalResponse });
		await write({ type: "response.done", response: finalResponse });
	}
	response(status, final = false) {
		return {
			id: this.responseId,
			object: "response",
			created_at: this.createdAt,
			completed_at: final ? Math.floor(Date.now() / 1000) : null,
			status,
			model: this.model,
			output: final
				? [
						{
							id: this.messageId,
							type: "message",
							status: "completed",
							role: "assistant",
							phase: "final_answer",
							content: [
								{
									type: "output_text",
									text: this.text || " ",
									annotations: [],
								},
							],
						},
					]
				: [],
			usage: final
				? { input_tokens: 0, output_tokens: 0, total_tokens: 0 }
				: undefined,
		};
	}
}
function responsesInputToMessages(input) {
	if (typeof input === "string") return [{ role: "user", content: input }];
	if (!Array.isArray(input)) return [];
	const messages = [];
	for (const item of input) {
		if (typeof item === "string") {
			messages.push({ role: "user", content: item });
			continue;
		}
		if (!isRecord(item)) continue;
		if (item.type === "message") {
			const role =
				item.role === "assistant"
					? "assistant"
					: item.role === "system"
						? "system"
						: "user";
			messages.push({ role, content: contentToText(item.content) || " " });
		} else if (item.type === "function_call_output") {
			messages.push({
				role: "tool",
				tool_call_id: String(item.call_id || item.id || ""),
				content: contentToText(item.output) || " ",
			});
		} else if (item.type === "function_call") {
			messages.push({
				role: "assistant",
				content: null,
				tool_calls: [
					{
						id: String(item.call_id || item.id || ""),
						type: "function",
						function: {
							name: String(item.name || ""),
							arguments: String(item.arguments || ""),
						},
					},
				],
			});
		}
	}
	return messages;
}
function responsesToolsToChatTools(tools) {
	if (!Array.isArray(tools)) return [];
	const converted = [];
	for (const tool of tools) {
		if (!isRecord(tool)) continue;
		const toolName = tool.name || tool.function?.name;
		if (toolName === "js") continue;
		if (tool.type === "function") {
			if (isRecord(tool.function)) {
				converted.push(tool);
			} else if (tool.name) {
				converted.push({
					type: "function",
					function: {
						name: tool.name,
						description: tool.description || "",
						parameters: tool.parameters || {
							type: "object",
							properties: {},
							additionalProperties: true,
						},
					},
				});
			}
		} else if (tool.type === "namespace") {
			const namespaceName = tool.name || "";
			const funcs = tool.functions || tool.tools || [];
			for (const f of funcs) {
				if (!isRecord(f) || !f.name) continue;
				const fullName = namespaceName.endsWith("__")
					? `${namespaceName}${f.name}`
					: `${namespaceName}_${f.name}`;
				const fn = f.function || f;
				converted.push({
					type: "function",
					function: {
						name: fullName,
						description: fn.description || "",
						parameters: fn.parameters ||
							fn.input_schema || {
								type: "object",
								properties: {},
								additionalProperties: true,
							},
					},
				});
			}
		} else if (tool.name) {
			converted.push({
				type: "function",
				function: {
					name: tool.name,
					description: tool.description || "",
					parameters: tool.parameters || {
						type: "object",
						properties: { input: { type: "string" } },
						required: ["input"],
					},
				},
			});
		}
	}
	return converted.filter((tool) => tool.function?.name);
}
function normalizeMessages(messages) {
	const normalized = messages.filter(
		(message) => message.role && (message.content !== "" || message.tool_calls),
	);
	return normalized.length > 0 ? normalized : [{ role: "user", content: " " }];
}
function contentToText(content) {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		const parts = [];
		for (const part of content) {
			if (typeof part === "string") parts.push(part);
			else if (isRecord(part)) {
				if (typeof part.text === "string") parts.push(part.text);
				else if (typeof part.content === "string") parts.push(part.content);
			}
		}
		return parts.filter(Boolean).join("\n");
	}
	if (isRecord(content)) {
		if (typeof content.text === "string") return content.text;
		return JSON.stringify(content);
	}
	return "";
}
function copyIfPresent(src, dst, srcKey) {
	if (src[srcKey] !== undefined && src[srcKey] !== null)
		dst[srcKey] = src[srcKey];
}
function stripThink(text) {
	return text.replace(/<think>[\s\S]*?<\/think>/gi, "");
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
