/**
 * Microsoft Entra token acquisition.
 *
 * Authentication order: Windows WAM Broker -> Browser Loopback PKCE -> Device Code Flow.
 * Runs in a short-lived helper process with `windowsHide: true`, so no console window appears.
 */

import { execFile, spawn } from "node:child_process";
import { existsSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { AUTHORITY, CLIENT_ID, LOKI_RESOURCE, getMsalCachePath, loadState, saveState } from "./config.mjs";

const execFileAsync = promisify(execFile);
const HELPER = join(dirname(fileURLToPath(import.meta.url)), "wam-helper.mjs");
const EVENT_PREFIX = "__LOKI_AUTH_EVENT__";
const REFRESH_SKEW_SEC = 5 * 60;

function resolveNodeExecutable() {
	if (/\bnode(\.exe)?$/i.test(process.execPath)) return process.execPath;
	return process.platform === "win32" ? "node.exe" : "node";
}

function runHelper(args, timeoutMs, preferredMethod, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(resolveNodeExecutable(), [HELPER, ...args], {
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
			env: {
				...process.env,
				LOKI_CLIENT_ID: CLIENT_ID,
				LOKI_RESOURCE: LOKI_RESOURCE,
				LOKI_AUTHORITY: AUTHORITY,
				LOKI_MSAL_CACHE_PATH: getMsalCachePath(),
				...(preferredMethod ? { LOKI_PREFERRED_METHOD: preferredMethod } : {}),
			},
		});

		let stdout = "";
		let stderr = "";
		let stderrBuf = "";
		let settled = false;

		const done = (err, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			options.signal?.removeEventListener("abort", onAbort);
			if (err) reject(err);
			else resolve(value);
		};

		const onAbort = () => {
			child.kill();
			done(new Error("Authentication aborted."));
		};
		if (options.signal?.aborted) {
			child.kill();
			done(new Error("Authentication aborted."));
			return;
		}
		options.signal?.addEventListener("abort", onAbort, { once: true });

		const timer = setTimeout(() => {
			child.kill();
			done(new Error("Authentication timed out."));
		}, timeoutMs);
		timer.unref?.();

		child.stdout.on("data", (chunk) => {
			stdout += chunk.toString("utf8");
		});
		child.stderr.on("data", (chunk) => {
			stderrBuf += chunk.toString("utf8");
			const lines = stderrBuf.split(/\r?\n/);
			stderrBuf = lines.pop() ?? "";
			for (const line of lines) {
				if (line.startsWith(EVENT_PREFIX)) {
					try {
						options.onPrompt?.(JSON.parse(line.slice(EVENT_PREFIX.length)));
					} catch {}
				} else if (line) {
					stderr += `${line}\n`;
				}
			}
		});
		child.on("error", (err) => done(err));
		child.on("close", () => {
			if (stderrBuf.startsWith(EVENT_PREFIX)) {
				try {
					options.onPrompt?.(JSON.parse(stderrBuf.slice(EVENT_PREFIX.length)));
				} catch {}
			} else if (stderrBuf) {
				stderr += stderrBuf;
			}
			const lastLine = stdout.trim().split(/\r?\n/).pop()?.trim();
			if (!lastLine) {
				done(new Error(`Empty output from the auth helper. ${stderr}`.trim()));
				return;
			}
			try {
				done(null, JSON.parse(lastLine));
			} catch {
				done(new Error(`Invalid JSON output from the auth helper. ${stderr}`.trim()));
			}
		});
	});
}

export async function detectWindowsUpn(signal) {
	if (process.platform !== "win32") return undefined;
	try {
		const { stdout } = await execFileAsync("whoami.exe", ["/upn"], { windowsHide: true, timeout: 5_000, signal });
		const upn = stdout.trim();
		return upn.includes("@") ? upn : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Acquire a Loki access token.
 * `mode`: `silent`, `interactive` (WAM -> browser PKCE -> device code),
 * `interactive_only` (account picker), `browser`, or `device_code`.
 */
export async function acquireWamToken(mode, loginHint, signalOrOptions) {
	const options =
		signalOrOptions && typeof signalOrOptions === "object" && "aborted" in signalOrOptions
			? { signal: signalOrOptions }
			: signalOrOptions || {};

	const nowSec = Math.floor(Date.now() / 1000);
	const state = loadState();
	const hint =
		mode === "interactive_only" || mode === "device_code"
			? undefined
			: loginHint || state.account || (await detectWindowsUpn(options.signal));
	const sameAccount = !loginHint || (state.account && state.account.toLowerCase() === loginHint.toLowerCase());

	if (mode === "silent" && state.accessToken && state.expiresAt && nowSec + REFRESH_SKEW_SEC < state.expiresAt && sameAccount) {
		return {
			accessToken: state.accessToken,
			expiresAt: state.expiresAt,
			account: state.account || hint || "m365-user",
			authMethod: state.authMethod,
		};
	}

	const timeoutMs = mode === "silent" ? 25_000 : mode === "device_code" ? 300_000 : 180_000;
	const parsed = await runHelper([mode, hint || ""], timeoutMs, state.authMethod, options);
	if (typeof parsed.error === "string" || typeof parsed.access_token !== "string" || typeof parsed.exp !== "number") {
		throw new Error(typeof parsed.error === "string" ? parsed.error : "Invalid response from the auth helper.");
	}
	const authMethod =
		parsed.auth_method === "wam" || parsed.auth_method === "browser" || parsed.auth_method === "device_code"
			? parsed.auth_method
			: state.authMethod;
	const token = {
		accessToken: parsed.access_token,
		expiresAt: parsed.exp,
		account: typeof parsed.account === "string" ? parsed.account : hint || "m365-user",
		authMethod,
	};
	saveState(token);
	return token;
}

export function getValidToken(signal) {
	return acquireWamToken("silent", undefined, signal);
}

export function clearToken() {
	saveState({ accessToken: undefined, expiresAt: undefined, authMethod: undefined });
	const cachePath = getMsalCachePath();
	if (existsSync(cachePath)) {
		try {
			unlinkSync(cachePath);
		} catch {}
	}
}
