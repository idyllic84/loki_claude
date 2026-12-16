import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { acquireWamToken, clearToken } from "../src/wam.mjs";
import { fetchLokiModels } from "../src/catalog.mjs";

test("the WAM broker loads without keytar, which plugin installs cannot compile", () => {
	const pkg = import.meta.resolve("@azure/msal-node-extensions/package.json");
	const broker = readFileSync(fileURLToPath(new URL("dist/broker/NativeBrokerPlugin.mjs", pkg)), "utf8");
	assert.match(broker, /export \{[^}]*NativeBrokerPlugin/);
	assert.doesNotMatch(broker, /keytar/);
	const helper = readFileSync(new URL("../src/wam-helper.mjs", import.meta.url), "utf8");
	assert.match(helper, /dist\/broker\/NativeBrokerPlugin\.mjs/);
});

test("auth helper falls back WAM -> Browser -> Device Code and clearToken cleans MSAL cache", async () => {
	const dir = mkdtempSync(join(tmpdir(), "loki-claude-auth-"));
	const prevState = process.env.LOKI_CLAUDE_STATE;
	const prevWam = process.env.LOKI_DISABLE_WAM;
	const prevBrowser = process.env.LOKI_DISABLE_BROWSER;
	process.env.LOKI_CLAUDE_STATE = join(dir, "config.json");
	process.env.LOKI_DISABLE_WAM = "1";
	process.env.LOKI_DISABLE_BROWSER = "1";
	try {
		const ac = new AbortController();
		const events = [];
		await assert.rejects(
			() =>
				acquireWamToken("interactive", undefined, {
					signal: ac.signal,
					onPrompt: (ev) => {
						events.push(ev);
						if (ev.type === "device_code") ac.abort();
					},
				}),
			/aborted/i,
		);
		assert.ok(events.some((e) => e.type === "fallback" && e.from === "browser" && e.to === "device_code"));
		assert.ok(events.some((e) => e.type === "device_code" && e.userCode.length >= 6));

		const cacheFile = join(dir, "msal-cache.json");
		writeFileSync(cacheFile, "{}", "utf8");
		assert.equal(existsSync(cacheFile), true);
		clearToken();
		assert.equal(existsSync(cacheFile), false);
	} finally {
		if (prevState === undefined) delete process.env.LOKI_CLAUDE_STATE;
		else process.env.LOKI_CLAUDE_STATE = prevState;
		if (prevWam === undefined) delete process.env.LOKI_DISABLE_WAM;
		else process.env.LOKI_DISABLE_WAM = prevWam;
		if (prevBrowser === undefined) delete process.env.LOKI_DISABLE_BROWSER;
		else process.env.LOKI_DISABLE_BROWSER = prevBrowser;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("HTTP errors include server request-id / correlation headers and append to errors.log", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "loki-claude-err-"));
	const prevState = process.env.LOKI_CLAUDE_STATE;
	process.env.LOKI_CLAUDE_STATE = join(dir, "config.json");
	try {
		t.mock.method(globalThis, "fetch", async () =>
			new Response(JSON.stringify({ error: { code: "model_not_allowed", message: "Denied" } }), {
				status: 403,
				headers: {
					"Content-Type": "application/json",
					"request-id": "cc-req-1111",
					"x-correlationid": "cc-corr-2222",
					"ms-cv": "cc-cv.1",
				},
			}),
		);
		await assert.rejects(
			() => fetchLokiModels("TEST_TOKEN", "https://loki.delve.office.com/api/v1/llmapi"),
			(err) => {
				assert.match(err.message, /request-id=cc-req-1111/);
				assert.match(err.message, /x-correlationid=cc-corr-2222/);
				assert.match(err.message, /ms-cv=cc-cv\.1/);
				return true;
			},
		);
		const logPath = join(dir, "errors.log");
		assert.equal(existsSync(logPath), true);
		const row = JSON.parse(readFileSync(logPath, "utf8").trim());
		assert.equal(row.status, 403);
		assert.equal(row.requestId, "cc-req-1111");
		assert.equal(row.correlationId, "cc-corr-2222");
		assert.equal(row.msCv, "cc-cv.1");
	} finally {
		if (prevState === undefined) delete process.env.LOKI_CLAUDE_STATE;
		else process.env.LOKI_CLAUDE_STATE = prevState;
		rmSync(dir, { recursive: true, force: true });
	}
});
