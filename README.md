# dsh-read-tokens

DSH（DeepSeek Harness）常驻插件：**实时监控 DeepSeek API 余额**，余额低于预警值时**红色高亮提醒**（阈值可自定义，默认 ¥5），并在输入框下方以**柱状图**展示近 7 日每日 token 消耗量与花费（数据来自 DeepSeek 开放平台官方用量接口，无需自行估算）。

![插件效果](docs/screenshot.png)

## ✨ 功能特性

- 🔴 **实时余额**：每 30 秒自动刷新当前 API 余额（DeepSeek 官方余额接口），支持手动「刷新余额」
- 🚨 **余额预警**：余额低于预警值（默认 ¥5，可在「设置 → Token 监控」中修改并持久化保存）时，状态条整条变为亮红色并脉冲闪烁，显示「⚠ 余额不足」
- 📊 **近 7 日消耗图表**：柱状图展示每日花费（官方金额），鼠标悬停柱子查看当日明细（日期、花费、输入/输出/缓存 tokens、调用次数）
- 💰 **官方费用口径**：花费直接来自 DeepSeek 开放平台按 API Key 的用量接口，与官网「用量」页一致，无需自行估算单价
- ♻️ **常驻运行**：作为 DSH 组合中的内置插件随 `dsh web` 启动，重启后自动加载，无需手动激活
- 🔒 **本地优先**：数据接口仅监听本机回环地址，API Key 与平台令牌只存于 DSH 凭据文件，不出现在进程参数或页面中

## 🔧 安装（DSH 常驻插件）

1. **克隆仓库**（或直接复制到本机任意目录）：

   ```bash
   git clone https://github.com/<你的用户名>/dsh-read_tokens_pulgin.git
   # 或手动复制到工作目录，例如 ~/code_work/read-tokens
   ```

2. **接线 web profile**：编辑 `~/.dsh/profiles/web/package.json`，在 `dsh.profile.bundles` 中添加包名，在 `dependencies` 中添加 link 依赖：

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": [
           "@deepseek-ai/dsh-base",
           "@deepseek-ai/dsh-web-app",
           "dsh-read-tokens"
         ]
       }
     },
     "dependencies": {
       "dsh-read-tokens": "link:/绝对路径/read-tokens"
     }
   }
   ```

3. **安装依赖**：

   ```bash
   cd ~/.dsh/profiles/web && pnpm install
   ```

4. **重启 `dsh web`**（Ctrl+C 后重新运行）。插件自动加载：
   - 输入框下方出现余额状态条 + 近 7 日图表
   - 「设置 → Token 监控」出现配置页

> 依赖解析说明：插件包需要在自身 `node_modules/@deepseek-ai/` 下放置指向 DSH 安装目录的符号链接（`schemastery`、`dsh-settings`），可参照部署内其他本地插件的做法。

## 🔑 凭据准备

插件读取 DSH 凭据文件（`~/.dsh/.credentials.yaml`）中的两个值：

| 凭据 | 用途 | 获取方式 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 余额查询（官方余额接口） | DeepSeek 开放平台 → API Keys |
| `DEEPSEEK_PLATFORM_TOKEN` | 用量/花费查询（平台仪表盘接口） | 登录 https://platform.deepseek.com 后，浏览器 DevTools → Console 执行 `localStorage.getItem('userToken')`，将 `{"value":"...","__version":"0"}` 中的 value 写入凭据文件 |

```yaml
# ~/.dsh/.credentials.yaml
DEEPSEEK_API_KEY: sk-xxxxx
DEEPSEEK_PLATFORM_TOKEN: xxxxx
```

> ⚠️ 平台 `userToken` 是登录态令牌，过期后需重新获取（状态条会提示「用量数据异常」）。该令牌仅保存在本机凭据文件中，不会上传或外发。

## ⚙️ 配置

### 组合行 config（`cordis.patch.yml` 或 profile 覆盖）

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `threshold` | `5` | 预警阈值（元） |
| `balanceIntervalMs` | `30000` | 余额刷新间隔（毫秒） |
| `usageIntervalMs` | `300000` | 用量刷新间隔（毫秒） |
| `days` | `7` | 图表天数（1–31） |

### 设置页（运行时可调）

- **预警阈值**：输入数值后点「保存设置」，持久化到 `settings.yaml`，重启不丢
- **立即刷新余额与用量**：手动触发一次数据更新

## 📡 数据来源

| 数据 | 接口 | 鉴权 |
| --- | --- | --- |
| 余额 | `GET https://api.deepseek.com/user/balance` | `DEEPSEEK_API_KEY` |
| 每日 tokens 用量 | `GET https://platform.deepseek.com/api/v0/usage/by_api_key/amount?start=&end=&tz=` | `DEEPSEEK_PLATFORM_TOKEN` |
| 每日花费 | `GET https://platform.deepseek.com/api/v0/usage/by_api_key/cost?start=&end=&tz=` | `DEEPSEEK_PLATFORM_TOKEN` |

> ⚠️ 用量/花费接口为平台私有仪表盘接口（按 API Key 维度、按天分桶、需本地时区对齐的时间戳参数），DeepSeek 官方可能随时调整；若接口变更，插件状态条会提示异常。
>
> 提示：平台接口对请求有 WAF 防护，插件请求会携带浏览器 User-Agent，否则会被拦截返回 HTML。

## 🛡️ 安全与隐私

- 所有数据接口（`/read-tokens/state`、`/read-tokens/config`）仅允许**本机回环地址**访问
- API Key 与平台令牌通过 DSH `credentials` 服务读取，不硬编码在代码中，也不出现在命令行参数里
- 每日汇总数据按天聚合，插件不读取、不存储任何对话内容

## 🐛 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 状态条显示「未配置 DEEPSEEK_API_KEY」 | 凭据文件中缺少该值，按上文补充 |
| 状态条显示「用量数据不可用 / 未配置 DEEPSEEK_PLATFORM_TOKEN」 | 平台令牌缺失或已过期，重新登录 platform.deepseek.com 并更新凭据 |
| 状态条显示「接口返回非 JSON（可能被拦截）」 | 平台接口被 WAF 拦截，确认网络环境后点「刷新余额」重试 |
| 重启后插件消失 | 说明仍在使用动态插件（`cordis_define` 方式）；本仓库是常驻插件，按「安装」一节接线后随 `dsh web` 自动加载 |

## 📄 许可证

[MITNC-1.1](LICENSE)
