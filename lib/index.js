import z from "@deepseek-ai/schemastery";
import { settingsNamespace } from "@deepseek-ai/dsh-settings";

/**
 * dsh-read-tokens: real-time DeepSeek API balance + official usage/cost.
 *
 * Data sources:
 *   - Balance: `GET {baseURL}/user/balance` with the DEEPSEEK_API_KEY
 *     credential (default base URL https://api.deepseek.com, overridable via
 *     the `llm-deepseek` settings namespace).
 *   - Usage & cost: the DeepSeek platform dashboard endpoints
 *     `/api/v0/usage/by_api_key/amount` and `/api/v0/usage/by_api_key/cost`
 *     (day-aligned ranges, tz-aware), authenticated with the
 *     DEEPSEEK_PLATFORM_TOKEN credential (the platform's `userToken` from
 *     localStorage at https://platform.deepseek.com). These are private
 *     dashboard endpoints and may change without notice.
 *
 * The plugin polls balance every 30s and usage every 5min, and serves the
 * state to the web client through two loopback-only HTTP routes:
 *   GET  /read-tokens/state   -> JSON snapshot
 *   POST /read-tokens/config  -> { threshold } (persisted via settings)
 * @module dsh-read-tokens
 */

/** Plugin identity; the loader row `name` must match this. */
const name = "read-tokens";

/** Hard dependencies: timers, subprocess (curl), credentials, settings
 * (persisted threshold), and the web server (client data routes). */
const inject = ["timer", "subprocess", "credentials", "settings", "webServer"];

/** Plugin configuration schema (all keys optional; defaults below). */
const Config = z.object({
	/** Low-balance alert threshold in CNY. */
	threshold: z.number().min(0).default(5),
	/** Balance refresh interval (ms). */
	balanceIntervalMs: z.number().min(5000).default(30000),
	/** Usage/cost refresh interval (ms). */
	usageIntervalMs: z.number().min(60000).default(300000),
	/** How many recent days the chart shows. */
	days: z.number().min(1).max(31).default(7),
});

/** Browser User-Agent required by the platform WAF (plain curl is blocked). */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** JSON response helper for node:http. */
function sendJson(res, status, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
	res.end(body);
}

/** True when the request socket is loopback (absent socket counts as local). */
function isLoopback(req) {
	const address = req.socket?.remoteAddress;
	if (address === undefined) return true;
	return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

/** Read a request body up to a byte cap. */
async function readRequestBody(req, cap) {
	let size = 0;
	const chunks = [];
	for await (const chunk of req) {
		size += chunk.length;
		if (size > cap) throw new Error(`request body over ${cap} bytes`);
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function dayKeyFromSec(sec) {
	const d = new Date(sec * 1000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function curlJson(subprocess, url, token) {
	const handle = subprocess.spawn({
		argv: [
			"curl", "-sS", "--max-time", "15",
			"-H", `Authorization: Bearer ${token}`,
			"-H", "Accept: application/json",
			"-H", `User-Agent: ${UA}`,
			url
		],
		cwd: "/",
		stdio: { stdin: "ignore", stdout: { maxBytes: 1048576 }, stderr: { maxBytes: 65536 } },
		graceMs: 4000,
	});
	const outcome = await handle.done;
	const out = handle.collected.stdout ? handle.collected.stdout.readFrom(0) : null;
	if (outcome.exitCode !== 0 || !out) throw new Error(`curl 退出码 ${outcome.exitCode}`);
	let parsed;
	try {
		parsed = JSON.parse(out.text);
	} catch (error) {
		const preview = out.text.slice(0, 150).replace(/\s+/g, " ");
		throw new Error(`接口返回非 JSON（可能被拦截）：${preview}`);
	}
	return parsed;
}

function apply(ctx, config) {
	const resolved = Config(config ?? {});
	const scope = ctx.settings.register(settingsNamespace("read-tokens"), z.object({
		threshold: z.number().min(0).default(resolved.threshold)
	}));

	const state = {
		balance: null,
		balanceError: null,
		days: [],
		usageError: null,
		usageUpdatedAt: null,
		platformTokenConfigured: false,
		threshold: scope.get().threshold,
	};
	scope.watch((next) => {
		state.threshold = next.threshold;
	});

	// ---------- 余额（API Key） ----------
	async function fetchBalance() {
		const credentials = ctx.credentials;
		try {
			const hit = await credentials.resolve("DEEPSEEK_API_KEY");
			if (!hit) {
				state.balanceError = "未配置 DEEPSEEK_API_KEY";
				state.balance = null;
				return null;
			}
			let baseURL = "https://api.deepseek.com";
			try {
				const ns = ctx.settings.get("llm-deepseek");
				if (ns && typeof ns.baseURL === "string" && ns.baseURL) baseURL = ns.baseURL;
			} catch (error) { /* namespace absent */ }
			const parsed = await curlJson(ctx.subprocess, `${baseURL}/user/balance`, hit.value);
			const infos = parsed && Array.isArray(parsed.balance_infos) ? parsed.balance_infos : [];
			const info = infos.find((b) => b.currency === "CNY") || infos[0];
			if (!info || !Number.isFinite(Number(info.total_balance))) {
				state.balanceError = "余额接口响应格式异常";
				state.balance = null;
				return null;
			}
			state.balance = { value: Number(info.total_balance), currency: info.currency, updatedAt: Date.now() };
			state.balanceError = null;
			return state.balance;
		} catch (error) {
			state.balanceError = String((error && error.message) || error);
			state.balance = null;
			return null;
		}
	}

	// ---------- 用量与花费（平台 userToken，官方数据） ----------
	async function fetchUsage() {
		try {
			const hit = await ctx.credentials.resolve("DEEPSEEK_PLATFORM_TOKEN");
			if (!hit) {
				state.platformTokenConfigured = false;
				state.usageError = "未配置 DEEPSEEK_PLATFORM_TOKEN";
				return null;
			}
			state.platformTokenConfigured = true;
			const tz = -new Date().getTimezoneOffset() * 60;
			const now = new Date();
			const dayStartSec = (d) => Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
			const start = dayStartSec(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (resolved.days - 1)));
			const end = dayStartSec(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
			const base = "https://platform.deepseek.com";
			const [amt, cost] = await Promise.all([
				curlJson(ctx.subprocess, `${base}/api/v0/usage/by_api_key/amount?start=${start}&end=${end}&tz=${tz}`, hit.value),
				curlJson(ctx.subprocess, `${base}/api/v0/usage/by_api_key/cost?start=${start}&end=${end}&tz=${tz}`, hit.value),
			]);
			const amtBiz = amt && amt.data && amt.data.biz_data;
			const costBiz = cost && cost.data && cost.data.biz_data;
			if (!amtBiz) {
				state.usageError = `用量接口异常：${(amt && amt.data && amt.data.biz_msg) || "空响应"}`;
				return null;
			}
			const map = new Map();
			const rowOf = (sec) => {
				let row = map.get(sec);
				if (!row) {
					row = { calls: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, costYuan: 0 };
					map.set(sec, row);
				}
				return row;
			};
			for (const series of amtBiz.series || []) {
				for (const bucket of series.buckets || []) {
					const usage = bucket.usage || {};
					const row = rowOf(bucket.time);
					row.calls += usage.REQUEST || 0;
					row.inputTokens += (usage.PROMPT_CACHE_MISS_TOKEN || 0) + (usage.PROMPT_CACHE_HIT_TOKEN || 0);
					row.outputTokens += usage.RESPONSE_TOKEN || 0;
					row.cacheHitTokens += usage.PROMPT_CACHE_HIT_TOKEN || 0;
				}
			}
			if (costBiz && Array.isArray(costBiz.data)) {
				for (const currency of costBiz.data) {
					for (const series of currency.series || []) {
						for (const bucket of series.buckets || []) {
							const value = Number(bucket.cost);
							if (Number.isFinite(value)) rowOf(bucket.time).costYuan += value;
						}
					}
				}
			}
			state.days = [...map.entries()]
				.map(([sec, row]) => ({
					day: dayKeyFromSec(sec),
					calls: row.calls,
					inputTokens: row.inputTokens,
					outputTokens: row.outputTokens,
					cacheHitTokens: row.cacheHitTokens,
					costYuan: Number(row.costYuan.toFixed(4)),
				}))
				.sort((a, b) => (a.day < b.day ? 1 : -1))
				.slice(0, resolved.days);
			state.usageError = null;
			state.usageUpdatedAt = Date.now();
			return state.days;
		} catch (error) {
			state.usageError = String((error && error.message) || error);
			return null;
		}
	}

	// ---------- 客户端数据路由（仅本机） ----------
	const webServer = ctx.webServer;
	ctx.effect(() => webServer.register({
		kind: "exact",
		path: "/read-tokens/state",
		handler: (req, res) => {
			if (req.method !== "GET" && req.method !== "HEAD") {
				res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
				res.end("method not allowed");
				return;
			}
			sendJson(res, 200, {
				balance: state.balance,
				balanceError: state.balanceError,
				threshold: state.threshold,
				days: state.days,
				usageError: state.usageError,
				usageUpdatedAt: state.usageUpdatedAt,
				platformTokenConfigured: state.platformTokenConfigured,
			});
		}
	}));
	ctx.effect(() => webServer.register({
		kind: "exact",
		path: "/read-tokens/config",
		handler: async (req, res) => {
			if (req.method !== "POST") {
				res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
				res.end("method not allowed");
				return;
			}
			if (!isLoopback(req)) {
				sendJson(res, 403, { ok: false, error: "仅允许本机访问" });
				return;
			}
			let payload;
			try {
				const text = await readRequestBody(req, 8192);
				payload = JSON.parse(text);
			} catch (error) {
				sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
				return;
			}
			try {
				if (typeof payload.threshold === "number" && Number.isFinite(payload.threshold) && payload.threshold >= 0) {
					await scope.update({ threshold: payload.threshold });
					sendJson(res, 200, { ok: true, threshold: state.threshold });
				} else {
					sendJson(res, 400, { ok: false, error: "threshold 必须是非负数字" });
				}
			} catch (error) {
				sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
			}
		}
	}));

	// ---------- 定时刷新 ----------
	ctx.timeout(() => { fetchBalance(); fetchUsage(); }, 500);
	ctx.interval(() => fetchBalance(), resolved.balanceIntervalMs);
	ctx.interval(() => fetchUsage(), resolved.usageIntervalMs);
}

export { apply, inject, name, Config };
