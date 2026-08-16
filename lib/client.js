window.__ModuleLoader__.load({
	id: "dsh-read-tokens",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");

		// #region shared helpers
		const STATE_URL = "/read-tokens/state";
		const CONFIG_URL = "/read-tokens/config";

		function fmtTokens(n) {
			if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
			if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
			if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
			return String(n);
		}

		function fmtTime(ts) {
			const d = new Date(ts);
			return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
		}

		function fmtDay(d) {
			return d ? d.slice(5).replace("-", "/") : "";
		}

		function todayStr() {
			const n = new Date();
			return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
		}

		function chip(text) {
			return React.createElement("span", { style: { padding: "1px 8px", borderRadius: 999, background: "rgba(128,128,128,.14)", fontWeight: 600 } }, text);
		}
		// #endregion

		// #region dock
		const dockBase = { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px 10px", fontSize: 12, lineHeight: 1.5, padding: "4px 10px", borderRadius: 8 };
		const hintStyle = { opacity: 0.6, fontSize: 11, marginTop: 4 };
		const btnStyle = { cursor: "pointer", border: "none", background: "transparent", color: "inherit", opacity: 0.7, fontSize: 12, padding: 0 };
		const panelStyle = { marginTop: 6, border: "1px solid rgba(128,128,128,.28)", borderRadius: 8, padding: "8px 12px 10px", background: "rgba(128,128,128,.06)" };

		function TokenDock() {
			const [data, setData] = React.useState(null);
			const [expanded, setExpanded] = React.useState(false);
			const [hover, setHover] = React.useState(-1);
			const [busy, setBusy] = React.useState(false);

			React.useEffect(() => {
				let alive = true;
				const load = async () => {
					try {
						const r = await fetch(STATE_URL, { cache: "no-store" });
						if (!r.ok) throw new Error("HTTP " + r.status);
						const s = await r.json();
						if (alive) setData(s);
					} catch (error) {
						if (alive) setData({ error: String((error && error.message) || error) });
					}
				};
				load();
				const id = setInterval(load, 30000);
				return () => { alive = false; clearInterval(id); };
			}, []);

			if (!data) return React.createElement("div", { style: dockBase }, "余额读取中…");

			const bal = data.balance;
			const hasBalance = bal && Number.isFinite(bal.value);
			const alert = hasBalance && bal.value < data.threshold;
			const dockStyle = alert ? Object.assign({}, dockBase, { background: "#d92d20", color: "#fff", animation: "rt-pulse 1.4s ease-in-out infinite" }) : dockBase;

			const refresh = async () => {
				setBusy(true);
				try {
					const r = await fetch(STATE_URL, { cache: "no-store" });
					if (r.ok) setData(await r.json());
				} catch (error) { /* keep old data */ }
				setBusy(false);
			};

			const cells = [];
			if (alert) cells.push(React.createElement("span", { key: "warn", style: { padding: "1px 8px", borderRadius: 999, background: "rgba(255,255,255,.22)", fontWeight: 600 } }, "⚠ 余额不足"));
			cells.push(React.createElement("span", { key: "bal", style: { fontWeight: 700 } },
				hasBalance ? `¥${bal.value.toFixed(2)}${bal.currency && bal.currency !== "CNY" ? " " + bal.currency : ""}` : "余额未知"));
			if (hasBalance && bal.updatedAt) {
				cells.push(React.createElement("span", { key: "upd", style: hintStyle }, `更新于 ${fmtTime(bal.updatedAt)}`));
			}
			if (hasBalance) {
				cells.push(React.createElement("span", { key: "thr", style: hintStyle }, `预警值 ¥${data.threshold.toFixed(2)}`));
			}
			if (data.balanceError && !hasBalance) {
				cells.push(React.createElement("span", { key: "err", style: { color: "#e0a33c" } }, `⚠ ${data.balanceError}`));
			}
			const days = data.days || [];
			const latest = days[0];
			if (latest) {
				cells.push(React.createElement("span", { key: "today", style: hintStyle },
					`${fmtDay(latest.day)}: ${fmtTokens(latest.inputTokens)} in / ${fmtTokens(latest.outputTokens)} out · ¥${latest.costYuan.toFixed(4)}`));
			}
			if (data.usageError && days.length === 0) {
				cells.push(React.createElement("span", { key: "uerr", style: { color: "#e0a33c" } }, `⚠ ${data.usageError}`));
			}
			cells.push(React.createElement("button", { key: "refresh", style: btnStyle, onClick: refresh, disabled: busy }, busy ? "刷新中…" : "刷新余额"));
			cells.push(React.createElement("button", { key: "toggle", style: btnStyle, onClick: () => setExpanded(!expanded) }, expanded ? "收起图表 ▴" : "近7日图表 ▾"));

			const children = [
				React.createElement("style", { key: "pulse", dangerouslySetInnerHTML: { __html: "@keyframes rt-pulse{0%,100%{box-shadow:0 0 0 0 rgba(217,45,32,.5)}50%{box-shadow:0 0 0 7px rgba(217,45,32,0)}}" } }),
				React.createElement("div", { key: "bar", style: dockStyle }, cells),
			];

			if (expanded) {
				if (days.length === 0) {
					children.push(React.createElement("div", { key: "panel", style: panelStyle },
						React.createElement("div", { style: hintStyle }, data.usageError ? `用量数据不可用：${data.usageError}` : "暂无 token 消耗记录")));
				} else {
					const asc = days.slice().reverse();
					const maxCost = Math.max.apply(null, asc.map((d) => d.costYuan).concat([0.001]));
					const today = todayStr();
					const bars = asc.map((d, i) => {
						const h = Math.max(3, Math.round((d.costYuan / maxCost) * 74));
						const isToday = d.day === today;
						const tip = hover === i ? React.createElement("div", {
							key: "tip",
							style: { position: "absolute", bottom: "calc(100% + 8px)", left: "50%", transform: "translateX(-50%)", background: "#1f2937", color: "#fff", padding: "6px 10px", borderRadius: 6, fontSize: 11, whiteSpace: "nowrap", zIndex: 5, boxShadow: "0 2px 10px rgba(0,0,0,.35)" },
						}, [
							React.createElement("div", { key: "d" }, `${d.day}${isToday ? "（今天）" : ""}`),
							React.createElement("div", { key: "c" }, `花费 ¥${d.costYuan.toFixed(4)}`),
							React.createElement("div", { key: "t" }, `输入 ${fmtTokens(d.inputTokens)} / 输出 ${fmtTokens(d.outputTokens)}`),
							React.createElement("div", { key: "h" }, `缓存 ${fmtTokens(d.cacheHitTokens)} · ${d.calls} 次调用`),
						]) : null;
						return React.createElement("div", {
							key: d.day,
							style: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%", width: 40, position: "relative" },
							onMouseEnter: () => setHover(i),
							onMouseLeave: () => setHover(-1),
						}, [
							tip,
							React.createElement("div", { key: "b", style: { width: 24, borderRadius: "4px 4px 0 0", background: isToday ? "#22c55e" : "#4e6ef2", height: h + "px", minHeight: 2 } }),
							React.createElement("div", { key: "l", style: { fontSize: 10, opacity: 0.7, marginTop: 4 } }, isToday ? "今天" : fmtDay(d.day)),
						]);
					});
					const sums = days.reduce((acc, d) => {
						acc.calls += d.calls; acc.inputTokens += d.inputTokens; acc.outputTokens += d.outputTokens; acc.cacheHitTokens += d.cacheHitTokens; acc.costYuan += d.costYuan;
						return acc;
					}, { calls: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, costYuan: 0 });
					const legendItem = (color, text) => React.createElement("span", { key: text }, [
						React.createElement("i", { key: "i", style: { display: "inline-block", width: 10, height: 10, borderRadius: 2, marginRight: 4, verticalAlign: -1, background: color } }),
						text,
					]);
					children.push(React.createElement("div", { key: "panel", style: panelStyle }, [
						React.createElement("div", { key: "chart", style: { display: "flex", alignItems: "flex-end", gap: 12, height: 104, padding: "10px 4px 0", position: "relative" } }, bars),
						React.createElement("div", { key: "legend", style: { display: "flex", gap: 12, fontSize: 11, opacity: 0.75, marginTop: 6 } }, [
							legendItem("#4e6ef2", "柱高 = 当日花费"),
							legendItem("#22c55e", "今天"),
							React.createElement("span", { key: "sum" }, `近7日合计：¥${sums.costYuan.toFixed(4)} · ${sums.calls} 次调用 · ${fmtTokens(sums.inputTokens + sums.outputTokens)} tokens`),
						]),
						React.createElement("div", { key: "hint", style: hintStyle }, "数据来自 DeepSeek 开放平台官方用量接口（每 5 分钟自动刷新，鼠标悬停柱子查看当日花费）"),
					]));
				}
			}
			return React.createElement("div", null, children);
		}
		// #endregion

		// #region settings
		function TokenSettings() {
			const [data, setData] = React.useState(null);
			const [threshold, setThreshold] = React.useState("5");
			const [busy, setBusy] = React.useState(false);
			const [saved, setSaved] = React.useState(false);
			const [errMsg, setErrMsg] = React.useState(null);

			React.useEffect(() => {
				let alive = true;
				fetch(STATE_URL, { cache: "no-store" })
					.then((r) => (r.ok ? r.json() : null))
					.then((s) => {
						if (!alive || !s) return;
						setData(s);
						setThreshold(String(s.threshold));
					})
					.catch(() => {});
				return () => { alive = false; };
			}, []);

			const refresh = async () => {
				setBusy(true);
				try {
					const r = await fetch(STATE_URL, { cache: "no-store" });
					if (r.ok) setData(await r.json());
				} catch (error) { /* keep old */ }
				setBusy(false);
			};

			const save = async () => {
				const n = Number(threshold);
				if (!Number.isFinite(n) || n < 0) {
					setErrMsg("请输入有效的非负数字");
					return;
				}
				setErrMsg(null);
				setBusy(true);
				try {
					const r = await fetch(CONFIG_URL, {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ threshold: n }),
					});
					const result = await r.json();
					if (!r.ok || !result.ok) {
						setErrMsg(String((result && result.error) || ("HTTP " + r.status)));
					} else {
						setData((prev) => Object.assign({}, prev || {}, { threshold: result.threshold }));
						setSaved(true);
						setTimeout(() => setSaved(false), 1500);
					}
				} catch (error) {
					setErrMsg(String((error && error.message) || error));
				}
				setBusy(false);
			};

			const bal = data && data.balance;
			const hasBalance = bal && Number.isFinite(bal.value);
			const alert = hasBalance && bal.value < (data.threshold || 5);
			const cardStyle = { margin: "8px 0", padding: "8px 12px", borderRadius: 8, background: alert ? "#d92d20" : "rgba(128,128,128,.08)", color: alert ? "#fff" : "inherit" };
			const boxStyle = { marginTop: 14, padding: "8px 10px", borderRadius: 8, border: "1px solid rgba(128,128,128,.25)" };

			return React.createElement("div", null, [
				React.createElement("h3", { key: "t" }, "Token 余额监控"),
				React.createElement("div", { key: "b", style: cardStyle }, [
					React.createElement("span", { key: "v", style: { fontWeight: 700, fontSize: 16 } }, hasBalance ? `¥${bal.value.toFixed(2)}` : "余额未知"),
					React.createElement("span", { key: "s", style: { opacity: 0.6, fontSize: 11 } },
						hasBalance && bal.updatedAt ? ` · 更新于 ${fmtTime(bal.updatedAt)}` : ""),
					data && data.balanceError ? React.createElement("span", { key: "e", style: { color: "#e0a33c" } }, ` · ${data.balanceError}`) : null,
				]),
				React.createElement("button", { key: "r", style: Object.assign({}, btnStyle, { marginBottom: 8 }), onClick: refresh, disabled: busy }, busy ? "刷新中…" : "立即刷新余额与用量"),
				React.createElement("div", { key: "thr", style: { display: "flex", alignItems: "center", gap: 10, margin: "8px 0" } }, [
					React.createElement("label", { key: "l", style: { width: 160 } }, "预警阈值（元）"),
					React.createElement("input", { key: "i", type: "number", step: "0.1", min: "0", value: threshold, onChange: (e) => setThreshold(e.target.value), style: { width: 110 } }),
					React.createElement("span", { key: "h", style: hintStyle }, "余额低于该值时状态条变红"),
				]),
				errMsg ? React.createElement("div", { key: "e", style: { color: "#e0a33c" } }, errMsg) : null,
				React.createElement("button", { key: "s", onClick: save, disabled: busy }, saved ? "✓ 已保存" : "保存设置"),
				React.createElement("div", { key: "st", style: boxStyle }, [
					React.createElement("div", { key: "t1" }, `平台用量接口：${data && data.platformTokenConfigured ? "已配置（DEEPSEEK_PLATFORM_TOKEN）" : "未配置"}`),
					data && data.usageError ? React.createElement("div", { key: "t2", style: { color: "#e0a33c" } }, `用量数据异常：${data.usageError}`) : null,
				]),
				React.createElement("div", { key: "h", style: Object.assign({}, hintStyle, { marginTop: 8 }) }, "余额来自 DeepSeek 余额接口（每 30 秒刷新）；每日 tokens 与花费来自 DeepSeek 开放平台官方用量接口（按 API Key，每 5 分钟刷新），无需自行估算单价。"),
			]);
		}
		// #endregion

		const inject = ["slots"];

		function apply(ctx) {
			const slots = ctx.get("slots");
			if (slots === undefined) return;
			slots.inject("conversation.composer.dock", () => slots.register(
				{ name: "conversation.composer.dock", id: "read-tokens", order: 5, label: "Token 余额" },
				() => React.createElement(TokenDock, null)
			));
			slots.inject("settings.section", () => slots.register(
				{ name: "settings.section", id: "read-tokens", order: 30, label: "Token 监控" },
				() => React.createElement(TokenSettings, null)
			));
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
