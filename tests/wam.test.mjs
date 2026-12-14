import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { acquireWamToken, clearToken } from "../src/wam.mjs";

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
