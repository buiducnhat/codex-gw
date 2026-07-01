// @ts-nocheck

import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { URL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { buildModelCatalog } from "./catalog.js";
import { modelRoute, resolveSecret } from "./config.js";
import { CODEX_AUTH_PATH } from "./paths.js";
import {
	chatCompletionToResponse,
	extractNamespaceMap,
	ResponsesStreamState,
	responsesToChat,
} from "./translator.js";

// Per-session state for custom (non-native) WS sessions
const customConversationHistory = new Map();
const customSessionQueues = new Map();
const deepseekReasoningBySession = new Map();
export async function serveGateway(config, options = {}) {
	const server = http.createServer((req, res) => {
		void handleRequest(config, req, res, options).catch((error) => {
			const message = error instanceof Error ? error.message : String(error);
			if (!res.headersSent) {
				json(res, 500, { error: { message } });
			} else {
				try {
					res.end();
				} catch {}
			}
		});
	});
	await new Promise((resolve) =>
		server.listen(config.port, config.host, resolve),
	);
	const wss = new WebSocketServer({ noServer: true });
	server.on("upgrade", (req, socket, head) => {
		const url = new URL(
			req.url || "/",
			`http://${req.headers.host || "localhost"}`,
		);
		if (
			url.pathname.startsWith("/v1/responses") ||
			url.pathname.includes("responses")
		) {
			wss.handleUpgrade(req, socket, head, (clientWs) => {
				handleResponsesWebSocket(config, req, clientWs, options);
			});
		} else {
			socket.destroy();
		}
	});
	return server;
}
async function handleRequest(config, req, res, options) {
	const url = new URL(
		req.url || "/",
		`http://${req.headers.host || `${config.host}:${config.port}`}`,
	);
	if (req.method === "GET" && url.pathname === "/health") {
		json(res, 200, { ok: true, service: "codex-gw" });
		return;
	}
	if (req.method === "GET" && url.pathname === "/v1/models") {
		const catalog = buildModelCatalog(config);
		json(res, 200, {
			object: "list",
			data: catalog.models.map((model) => ({
				id: model.slug,
				object: "model",
				owned_by: model.backend_provider ? "codex-gw" : "openai",
			})),
		});
		return;
	}
	const body = await readBody(req);
	if (req.method === "POST" && url.pathname === "/v1/responses") {
		await handleResponses(config, req, res, body, options);
		return;
	}
	if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
		await handleChatCompletions(config, req, res, body, options);
		return;
	}
	json(res, 404, { error: { message: "Endpoint not found" } });
}
async function handleResponses(config, req, res, rawBody, options) {
	const body = parseJson(rawBody);
	const requestedModel = String(body.model || "");
	const route = modelRoute(config, requestedModel);
	if (!route?.provider) {
		if (options.verbose)
			console.error(
				`[codex-gw] native pass-through responses model=${requestedModel || "(missing)"}`,
			);
		await passThroughNative(req, res, rawBody);
		return;
	}
	const provider = config.providers[route.provider];
	if (!provider) {
		json(res, 400, {
			error: {
				message: `Unknown provider '${route.provider}' for model '${requestedModel}'`,
			},
		});
		return;
	}
	const upstreamModel = route.upstreamModel || requestedModel;
	const namespaceMap = extractNamespaceMap(body.tools);
	const chatBody = responsesToChat(body, upstreamModel);
	if (options.verbose)
		console.error(
			`[codex-gw] responses ${requestedModel} -> ${route.provider}/${upstreamModel}`,
		);
	await callProviderForResponses(
		provider,
		chatBody,
		requestedModel,
		namespaceMap,
		res,
	);
}
async function handleChatCompletions(config, req, res, rawBody, options) {
	const body = parseJson(rawBody);
	const requestedModel = String(body.model || "");
	const route = modelRoute(config, requestedModel);
	if (!route?.provider) {
		if (options.verbose)
			console.error(
				`[codex-gw] native pass-through chat model=${requestedModel || "(missing)"}`,
			);
		await passThroughNative(req, res, rawBody);
		return;
	}
	const provider = config.providers[route.provider];
	if (!provider) {
		json(res, 400, {
			error: {
				message: `Unknown provider '${route.provider}' for model '${requestedModel}'`,
			},
		});
		return;
	}
	const upstreamBody = {
		...body,
		model: route.upstreamModel || requestedModel,
	};
	const response = await fetchProvider(
		provider,
		"/chat/completions",
		upstreamBody,
	);
	await pipeFetchResponse(response, res);
}
async function callProviderForResponses(
	provider,
	chatBody,
	requestedModel,
	namespaceMap,
	res,
) {
	if (chatBody.stream) {
		res.setHeader("Content-Type", "text/event-stream");
		res.setHeader("Cache-Control", "no-cache");
		res.setHeader("Connection", "keep-alive");
		res.writeHead(200);
		const state = new ResponsesStreamState(requestedModel, namespaceMap);
		const write = async (payload) => {
			res.write(`data: ${JSON.stringify(payload)}\n\n`);
		};
		await state.start(write);
		const response = await fetchProvider(
			provider,
			"/chat/completions",
			chatBody,
		);
		if (!response.ok) {
			const text = await response.text();
			await state.writeChatDelta(write, {
				choices: [
					{
						delta: {
							content: `\n[codex-gw upstream error] ${response.status}: ${text.slice(0, 500)}\n`,
						},
					},
				],
			});
			await state.finish(write);
			res.end();
			return;
		}
		const reader = response.body?.getReader();
		if (!reader) {
			await state.finish(write);
			res.end();
			return;
		}
		const decoder = new TextDecoder();
		let buffer = "";
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split("\n");
				buffer = lines.pop() || "";
				for (const line of lines) {
					const trimmed = line.trim();
					if (
						!trimmed ||
						trimmed === "data: [DONE]" ||
						!trimmed.startsWith("data:")
					)
						continue;
					try {
						await state.writeChatDelta(
							write,
							JSON.parse(trimmed.replace(/^data:\s*/, "")),
						);
					} catch {
						// Ignore partial or provider-specific stream lines.
					}
				}
			}
		} finally {
			reader.releaseLock();
		}
		await state.finish(write);
		res.end();
		return;
	}
	const response = await fetchProvider(provider, "/chat/completions", chatBody);
	const text = await response.text();
	let data;
	try {
		data = JSON.parse(text);
	} catch {
		data = { error: { message: text.slice(0, 500) } };
	}
	if (!response.ok) {
		json(res, response.status, data);
		return;
	}
	json(res, 200, chatCompletionToResponse(data, requestedModel, namespaceMap));
}
function handleResponsesWebSocket(config, req, clientWs, options) {
	const isChatGptAccount = Object.keys(req.headers).some(
		(k) => k.toLowerCase() === "chatgpt-account-id",
	);
	// Build pass-through target URL
	const url = new URL(
		req.url || "/",
		`http://${req.headers.host || "localhost"}`,
	);
	let targetUrl;
	if (isChatGptAccount) {
		let sub = url.pathname;
		if (sub.startsWith("/v1/")) sub = sub.slice(4);
		if (!sub.startsWith("codex/")) sub = `codex/${sub}`;
		targetUrl = `wss://chatgpt.com/backend-api/${sub}${url.search}`;
	} else {
		targetUrl = url.pathname.startsWith("/v1/")
			? `wss://api.openai.com${url.pathname}${url.search}`
			: `wss://chatgpt.com${url.pathname}${url.search}`;
	}
	// Forward headers to native target
	const fwdHeaders = {};
	for (const [k, v] of Object.entries(req.headers)) {
		const lower = k.toLowerCase();
		if (
			["host", "connection", "upgrade"].includes(lower) ||
			lower.startsWith("sec-websocket-")
		)
			continue;
		if (lower === "authorization") {
			const val = Array.isArray(v) ? v[0] : v || "";
			if (val && !val.includes("dummy")) fwdHeaders[k] = val;
			continue;
		}
		fwdHeaders[k] = Array.isArray(v) ? v[0] : v || "";
	}
	if (!fwdHeaders.authorization) {
		const token = readCodexAccessToken() || process.env.OPENAI_API_KEY || "";
		if (token) fwdHeaders.authorization = `Bearer ${token}`;
	}
	let nativeWs = null;
	let nativeOpen = false;
	const pendingToNative = [];
	let clientClosed = false;
	let nativeClosed = false;
	let isCustomSession = false;
	const ensureNativeWs = () => {
		if (nativeWs) return nativeWs;
		nativeWs = new WebSocket(targetUrl, { headers: fwdHeaders });
		nativeWs.on("open", () => {
			nativeOpen = true;
			if (!isCustomSession) {
				for (const msg of pendingToNative) {
					nativeWs.send(msg);
				}
				pendingToNative.length = 0;
			}
		});
		nativeWs.on("message", (data, isBinary) => {
			if (isCustomSession) return;
			if (clientWs.readyState === WebSocket.OPEN) {
				clientWs.send(isBinary ? data : data.toString(), { binary: isBinary });
			}
		});
		nativeWs.on("close", () => {
			nativeClosed = true;
			if (!clientClosed && !isCustomSession) clientWs.close();
		});
		nativeWs.on("error", (err) => {
			if (options.verbose)
				console.error(`[codex-gw] native ws error: ${err.message}`);
			if (!clientClosed && !isCustomSession) clientWs.close();
		});
		return nativeWs;
	};
	// Native Codex sessions expect the upstream websocket to be established early.
	// Custom sessions ignore this connection once the first model route is known.
	ensureNativeWs();
	clientWs.on("message", async (raw) => {
		let msg;
		try {
			msg = JSON.parse(raw.toString());
		} catch {
			return;
		}
		const rawText = raw.toString();
		if (msg?.type !== "response.create") {
			// Non-create messages (e.g. cancel) — forward to native
			if (isCustomSession) return;
			ensureNativeWs();
			if (nativeOpen && nativeWs?.readyState === WebSocket.OPEN) {
				nativeWs.send(rawText);
			} else {
				pendingToNative.push(rawText);
			}
			return;
		}
		const requestedModel = String(msg.model || "");
		const route = modelRoute(config, requestedModel);
		if (!route?.provider) {
			// Native model — pass through
			isCustomSession = false;
			if (options.verbose)
				console.error(
					`[codex-gw] ws native pass-through model=${requestedModel}`,
				);
			ensureNativeWs();
			if (nativeOpen && nativeWs?.readyState === WebSocket.OPEN) {
				nativeWs.send(rawText);
			} else {
				pendingToNative.push(rawText);
			}
			return;
		}
		// Custom model — handle locally
		isCustomSession = true;
		const provider = config.providers[route.provider];
		if (!provider) {
			clientWs.send(
				JSON.stringify({
					error: { message: `Unknown provider '${route.provider}'` },
				}),
			);
			return;
		}
		if (options.verbose) {
			console.error(
				`[codex-gw] ws custom model=${requestedModel} -> ${route.provider}/${route.upstreamModel || requestedModel}`,
			);
		}
		// Session ID: prefer client_metadata.session_id (same as opencodex)
		const sidHeader =
			req.headers["x-session-id"] || req.headers["session-id"] || "";
		const sessionId =
			msg.client_metadata?.session_id ||
			(Array.isArray(sidHeader) ? sidHeader[0] : sidHeader) ||
			"default";
		const sessionIdStr = String(sessionId);
		// Prewarm: check turn metadata and empty input (same as opencodex)
		let isPrewarm = false;
		const turnMetadataStr = msg.client_metadata?.["x-codex-turn-metadata"];
		if (turnMetadataStr) {
			try {
				if (JSON.parse(turnMetadataStr).request_kind === "prewarm")
					isPrewarm = true;
			} catch {}
		}
		if (
			!isPrewarm &&
			(!msg.input ||
				(Array.isArray(msg.input) && msg.input.length === 0) ||
				msg.input === "")
		) {
			isPrewarm = true;
		}
		if (isPrewarm) {
			await sendWsPrewarm(clientWs, requestedModel);
			return;
		}
		// Serialize per session — same as opencodex customSessionQueues
		const prev = customSessionQueues.get(sessionIdStr) || Promise.resolve();
		const current = prev
			.catch(() => {})
			.then(() =>
				handleCustomWsRequest(
					clientWs,
					msg,
					provider,
					route,
					route.upstreamModel || requestedModel,
					requestedModel,
					sessionIdStr,
					options,
				),
			);
		customSessionQueues.set(sessionIdStr, current);
		try {
			await current;
		} finally {
			if (customSessionQueues.get(sessionIdStr) === current)
				customSessionQueues.delete(sessionIdStr);
		}
	});
	clientWs.on("close", () => {
		clientClosed = true;
		if (!nativeClosed) nativeWs?.close();
	});
	clientWs.on("error", (err) => {
		if (options.verbose)
			console.error(`[codex-gw] client ws error: ${err.message}`);
		if (!nativeClosed) nativeWs?.close();
	});
}
async function sendWsPrewarm(ws, model) {
	const send = (p) => {
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(p));
	};
	const now = Math.floor(Date.now() / 1000);
	send({
		type: "codex.rate_limits",
		plan_type: "plus",
		rate_limits: {
			allowed: true,
			limit_reached: false,
			primary: {
				used_percent: 0,
				window_minutes: 300,
				reset_after_seconds: 3600,
				reset_at: now + 3600,
				limit_reached: false,
			},
		},
	});
	send({
		type: "codex.response.metadata",
		headers: {
			"x-codex-safety-buffering-enabled": "true",
			"x-codex-safety-buffering-faster-model": "gpt-5.6-luna",
		},
	});
	const streamState = new ResponsesStreamState(model);
	await streamState.start(send);
	await streamState.finish(send);
}
async function handleCustomWsRequest(
	ws,
	reqBody,
	provider,
	route,
	upstreamModel,
	requestedModel,
	sessionIdStr,
	options,
) {
	const startTime = Date.now();
	const send = async (payload) => {
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
	};
	const now = Math.floor(Date.now() / 1000);
	const rateLimitsMsg = {
		type: "codex.rate_limits",
		plan_type: "plus",
		rate_limits: {
			allowed: true,
			limit_reached: false,
			primary: {
				used_percent: 0,
				window_minutes: 300,
				reset_after_seconds: 3600,
				reset_at: now + 3600,
				limit_reached: false,
			},
		},
	};
	const metaMsg = {
		type: "codex.response.metadata",
		headers: {
			"x-codex-safety-buffering-enabled": "true",
			"x-codex-safety-buffering-faster-model": "gpt-5.6-luna",
		},
	};
	const responseMetadata = {
		session_id: reqBody.client_metadata?.session_id || sessionIdStr,
		thread_id: reqBody.client_metadata?.thread_id,
		turn_id: reqBody.client_metadata?.turn_id,
		"x-codex-turn-metadata": reqBody.client_metadata?.["x-codex-turn-metadata"],
	};
	const prevResponseId = reqBody.previous_response_id;
	const chatBody = responsesToChat(reqBody, upstreamModel);
	const namespaceMap = extractNamespaceMap(reqBody.tools);
	chatBody.stream = true;
	const shouldReplayDeepSeekThinking = isDeepSeekThinkingReplayEnabled(
		provider,
		route,
	);
	// Maintain local conversation history (Codex only sends new message after first turn)
	if (!prevResponseId) {
		customConversationHistory.set(sessionIdStr, chatBody.messages);
	} else {
		const existing = customConversationHistory.get(sessionIdStr) || [];
		if (existing.length === 0) {
			customConversationHistory.set(sessionIdStr, chatBody.messages);
		} else {
			// Align history by previous_response_id (same as opencodex)
			const index = existing.findIndex(
				(m) =>
					m.role === "assistant" &&
					(m.id === prevResponseId || m.response_id === prevResponseId),
			);
			const alignedHistory =
				index !== -1 ? existing.slice(0, index + 1) : existing;
			const incoming = chatBody.messages.filter((m) => m.role !== "system");
			customConversationHistory.set(
				sessionIdStr,
				mergeHistory(alignedHistory, incoming),
			);
		}
	}
	chatBody.messages = alignToolMessages(
		(customConversationHistory.get(sessionIdStr) || []).map((m) =>
			m.role === "assistant" &&
			!m.content &&
			(!m.tool_calls || m.tool_calls.length === 0)
				? { ...m, content: " " }
				: m,
		),
	);
	if (shouldReplayDeepSeekThinking) {
		replayDeepSeekReasoning(sessionIdStr, chatBody.messages);
	}
	const streamState = new ResponsesStreamState(
		requestedModel,
		namespaceMap,
		sessionIdStr,
		undefined,
		undefined,
		responseMetadata,
	);
	const secret = resolveSecret(provider.apiKey);
	const headers = {
		"Content-Type": "application/json",
		...(provider.headers || {}),
	};
	if (secret.value) headers.Authorization = `Bearer ${secret.value}`;
	const baseUrl = provider.baseUrl.replace(/\/+$/, "");
	await send(rateLimitsMsg);
	await send(metaMsg);
	await streamState.start(send);
	try {
		const response = await fetch(`${baseUrl}/chat/completions`, {
			method: "POST",
			headers,
			body: JSON.stringify(chatBody),
		});
		if (!response.ok) {
			const errText = await response.text();
			if (options.verbose)
				console.error(
					`[codex-gw] ws upstream error ${response.status}: ${errText.slice(0, 200)}`,
				);
			await streamState.writeChatDelta(send, {
				choices: [
					{ delta: { content: `[upstream error ${response.status}]` } },
				],
			});
		} else {
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split("\n");
				buffer = lines.pop() || "";
				for (const line of lines) {
					const trimmed = line.trim();
					if (
						!trimmed ||
						trimmed === "data: [DONE]" ||
						!trimmed.startsWith("data:")
					)
						continue;
					try {
						await streamState.writeChatDelta(
							send,
							JSON.parse(trimmed.replace(/^data:\s*/, "")),
						);
					} catch {
						/* ignore malformed chunks */
					}
				}
			}
		}
	} catch (err) {
		if (options.verbose)
			console.error(`[codex-gw] ws upstream fetch error: ${err.message}`);
		await streamState.writeChatDelta(send, {
			choices: [{ delta: { content: `[gateway error: ${err.message}]` } }],
		});
	}
	// Ensure minimum 1.5s before finalizing to align Codex turn state (same as opencodex)
	const elapsed = Date.now() - startTime;
	if (elapsed < 1500) await new Promise((r) => setTimeout(r, 1500 - elapsed));
	await streamState.finish(send);
	if (shouldReplayDeepSeekThinking) {
		rememberDeepSeekReasoning(sessionIdStr, streamState);
	}
	// Store assistant message in history for next turn
	const assistantMsg = streamState.getAssistantMessage();
	if (assistantMsg) {
		if (shouldReplayDeepSeekThinking && assistantMsg.tool_calls?.length) {
			assistantMsg.reasoning_content = streamState.getReasoningContent() || "";
		}
		assistantMsg.id = streamState.responseId;
		assistantMsg.response_id = streamState.responseId;
		const current = customConversationHistory.get(sessionIdStr) || [];
		customConversationHistory.set(sessionIdStr, current.concat(assistantMsg));
	}
}
function isDeepSeekThinkingReplayEnabled(provider, route) {
	if (
		route.deepseekThinkingReplay === false ||
		provider.deepseekThinkingReplay === false
	)
		return false;
	if (
		route.deepseekThinkingReplay === true ||
		provider.deepseekThinkingReplay === true
	)
		return true;
	const haystack = [
		route.provider,
		route.id,
		route.upstreamModel,
		provider.baseUrl,
	]
		.filter(Boolean)
		.join(" ")
		.toLowerCase();
	return haystack.includes("deepseek");
}
function replayDeepSeekReasoning(sessionId, messages) {
	const cache = deepseekReasoningBySession.get(sessionId) || new Map();
	for (const message of messages) {
		if (
			message.role !== "assistant" ||
			!Array.isArray(message.tool_calls) ||
			message.tool_calls.length === 0
		)
			continue;
		if (typeof message.reasoning_content === "string") continue;
		let reasoning = "";
		for (const call of message.tool_calls) {
			if (call?.id && cache.has(call.id)) {
				reasoning = cache.get(call.id) || "";
				break;
			}
		}
		message.reasoning_content = reasoning;
	}
}
function rememberDeepSeekReasoning(sessionId, streamState) {
	const reasoning = streamState.getReasoningContent();
	const toolCallIds = streamState.getToolCallIds();
	if (toolCallIds.length === 0) return;
	let cache = deepseekReasoningBySession.get(sessionId);
	if (!cache) {
		cache = new Map();
		deepseekReasoningBySession.set(sessionId, cache);
	}
	for (const id of toolCallIds) {
		cache.set(id, reasoning || "");
	}
	if (cache.size > 1024) {
		for (const key of cache.keys()) {
			cache.delete(key);
			if (cache.size <= 1024) break;
		}
	}
}
function isSameMessage(m1, m2) {
	if (m1.role !== m2.role) return false;
	const c1 = (typeof m1.content === "string" ? m1.content : "").trim();
	const c2 = (typeof m2.content === "string" ? m2.content : "").trim();
	if (m1.role === "tool")
		return m1.tool_call_id === m2.tool_call_id && c1 === c2;
	if (m1.role === "assistant") {
		if (c1 !== c2) return false;
		const tc1 = m1.tool_calls || [];
		const tc2 = m2.tool_calls || [];
		if (tc1.length !== tc2.length) return false;
		for (let i = 0; i < tc1.length; i++) {
			if (tc1[i].function?.name !== tc2[i].function?.name) return false;
			if (tc1[i].function?.arguments !== tc2[i].function?.arguments)
				return false;
		}
		return true;
	}
	return c1 === c2;
}
function mergeHistory(history, incoming) {
	let overlapLength = 0;
	for (let i = 1; i <= Math.min(history.length, incoming.length); i++) {
		let match = true;
		for (let j = 0; j < i; j++) {
			if (!isSameMessage(history[history.length - i + j], incoming[j])) {
				match = false;
				break;
			}
		}
		if (match) overlapLength = i;
	}
	return history.concat(incoming.slice(overlapLength));
}
function alignToolMessages(msgs) {
	const toolMap = new Map();
	const other = [];
	for (const m of msgs) {
		if (m.role === "tool" && m.tool_call_id) toolMap.set(m.tool_call_id, m);
		else other.push(m);
	}
	const result = [];
	const seen = new Set();
	for (const m of other) {
		result.push(m);
		if (m.role === "assistant" && m.tool_calls?.length) {
			for (const tc of m.tool_calls) {
				if (tc.id) {
					seen.add(tc.id);
					result.push(
						toolMap.get(tc.id) ?? {
							role: "tool",
							tool_call_id: tc.id,
							content: "Tool execution completed (no output returned).",
						},
					);
				}
			}
		}
	}
	return result;
}
async function passThroughNative(req, res, rawBody) {
	const url = new URL(
		req.url || "/",
		`http://${req.headers.host || "localhost"}`,
	);
	const isChatGptAccount = Object.keys(req.headers).some(
		(key) => key.toLowerCase() === "chatgpt-account-id",
	);
	let targetUrl;
	if (isChatGptAccount) {
		let subPath = url.pathname;
		if (subPath.startsWith("/v1/")) subPath = subPath.slice(4);
		if (!subPath.startsWith("codex/")) subPath = `codex/${subPath}`;
		targetUrl = `https://chatgpt.com/backend-api/${subPath}${url.search}`;
	} else {
		targetUrl = url.pathname.startsWith("/v1/")
			? `https://api.openai.com${url.pathname}${url.search}`
			: `https://chatgpt.com${url.pathname}${url.search}`;
	}
	const headers = passThroughHeaders(req.headers);
	if (!hasHeader(headers, "authorization")) {
		const token = readCodexAccessToken() || process.env.OPENAI_API_KEY || "";
		if (token) headers.authorization = `Bearer ${token}`;
	}
	const response = await fetch(targetUrl, {
		method: req.method || "POST",
		headers,
		body: rawBody.length > 0 ? bufferToArrayBuffer(rawBody) : undefined,
	});
	await pipeFetchResponse(response, res);
}
async function fetchProvider(provider, path, body) {
	const secret = resolveSecret(provider.apiKey);
	const headers = {
		"Content-Type": "application/json",
		...(provider.headers || {}),
	};
	if (secret.value) headers.Authorization = `Bearer ${secret.value}`;
	const baseUrl = provider.baseUrl.replace(/\/+$/, "");
	return fetch(`${baseUrl}${path}`, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
	});
}
async function pipeFetchResponse(response, res) {
	const headers = {};
	const contentType = response.headers.get("content-type");
	if (contentType) headers["Content-Type"] = contentType;
	res.writeHead(response.status, headers);
	if (response.body) {
		const reader = response.body.getReader();
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				res.write(Buffer.from(value));
			}
		} finally {
			reader.releaseLock();
		}
	}
	res.end();
}
function passThroughHeaders(input) {
	const headers = {};
	for (const [key, value] of Object.entries(input)) {
		const lower = key.toLowerCase();
		if (["host", "content-length", "accept-encoding"].includes(lower)) continue;
		if (Array.isArray(value)) headers[key] = value[0] || "";
		else if (value !== undefined) headers[key] = value;
	}
	return headers;
}
function hasHeader(headers, name) {
	return Object.keys(headers).some(
		(key) => key.toLowerCase() === name.toLowerCase(),
	);
}
function readCodexAccessToken() {
	if (!existsSync(CODEX_AUTH_PATH)) return "";
	try {
		const parsed = JSON.parse(readFileSync(CODEX_AUTH_PATH, "utf-8"));
		if (typeof parsed?.tokens?.access_token === "string")
			return parsed.tokens.access_token;
		if (typeof parsed?.OPENAI_API_KEY === "string")
			return parsed.OPENAI_API_KEY;
	} catch {
		return "";
	}
	return "";
}
async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(chunks);
}
function parseJson(rawBody) {
	try {
		return JSON.parse(rawBody.toString("utf-8") || "{}");
	} catch {
		const error = new Error("Invalid JSON body");
		error.status = 400;
		throw error;
	}
}
function json(res, status, value) {
	res.writeHead(status, { "Content-Type": "application/json" });
	res.end(JSON.stringify(value));
}
function bufferToArrayBuffer(buffer) {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	);
}
