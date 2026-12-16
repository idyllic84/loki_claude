/**
 * Lightweight error-trace extraction and local logging for Loki HTTP failures.
 *
 * Extracts server-generated correlation headers (`request-id`, `x-correlationid`,
 * `ms-cv`) plus `X-ConversationId` without adding extra request headers or
 * logging sensitive payloads/tokens.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getErrorLogPath } from "./config.mjs";

const MAX_LOG_BYTES = 512 * 1024;

function getHeader(headers, name) {
	if (!headers) return undefined;
	if (typeof headers.get === "function") {
		const v = headers.get(name)?.trim();
		return v || undefined;
	}
	const low = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === low && typeof v === "string" && v.trim()) return v.trim();
	}
	return undefined;
}

export function extractLokiTrace(headers, conversationId) {
	return {
		requestId: getHeader(headers, "request-id") || getHeader(headers, "x-ms-request-id") || getHeader(headers, "x-request-id"),
		correlationId: getHeader(headers, "x-correlationid") || getHeader(headers, "x-ms-correlation-request-id"),
		msCv: getHeader(headers, "ms-cv"),
		conversationId: typeof conversationId === "string" && conversationId.trim() ? conversationId.trim() : undefined,
	};
}

export function formatLokiTrace(trace) {
	const parts = [];
	if (trace?.requestId) parts.push(`request-id=${trace.requestId}`);
	if (trace?.correlationId) parts.push(`x-correlationid=${trace.correlationId}`);
	if (trace?.msCv) parts.push(`ms-cv=${trace.msCv}`);
	if (trace?.conversationId) parts.push(`conversation-id=${trace.conversationId}`);
	return parts.length > 0 ? `[${parts.join(", ")}]` : "";
}

export function recordLokiError(record) {
	try {
		const path = getErrorLogPath();
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		if (existsSync(path) && statSync(path).size > MAX_LOG_BYTES) {
			const content = readFileSync(path, "utf8");
			const half = content.slice(Math.floor(content.length / 2));
			const nl = half.indexOf("\n");
			writeFileSync(path, nl >= 0 ? half.slice(nl + 1) : half, { encoding: "utf8", mode: 0o600 });
		}
		const trace = record.trace || {};
		const entry = {
			timestamp: new Date().toISOString(),
			operation: record.operation,
			...(record.endpoint ? { endpoint: record.endpoint } : {}),
			...(record.model ? { model: record.model } : {}),
			...(record.status !== undefined ? { status: record.status } : {}),
			...(trace.requestId ? { requestId: trace.requestId } : {}),
			...(trace.correlationId ? { correlationId: trace.correlationId } : {}),
			...(trace.msCv ? { msCv: trace.msCv } : {}),
			...(trace.conversationId ? { conversationId: trace.conversationId } : {}),
			message: String(record.message || "").slice(0, 500),
		};
		appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
	} catch {
		// Never break the main error path because local log writing failed.
	}
}
