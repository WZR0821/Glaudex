# Local coding tools in Glaudex 4

Open Settings from the gear beside Refresh, then enable the providers you use. Each additional provider starts disabled. Tools can keep their existing data directories. No local proxy, prompt forwarding or change to the coding client is required.

## Where Glaudex looks

| Tool | Default locations | Records used |
| --- | --- | --- |
| Kimi Code | `~/.kimi-code/sessions`, `~/.kimi/sessions` | Agent and legacy `wire.jsonl` files, with session metadata from `state.json`. Turn-scoped usage records and legacy status updates are counted. Session totals are omitted. |
| DeepSeek Harness | `~/.dsh/sessions`, including `.segments/sessions.sqlite`, and recognized tables in `~/.dsh/data.db` | Highest available JSONL generation per session, plain or Zstandard. The SQLite reader prefers the call view and skips inherited rows where the session summary supplies the boundary. |
| Qwen Code | `~/.qwen/projects/*/chats/*.jsonl` | Usage and usageMetadata records with input, cache, output and reasoning fields |
| MiniMax | `~/.mmx/sessions` | JSONL usage records, plus MiniMax and ABAB models found in shared tools |
| GLM | Shared client logs and an optional directory in Settings | GLM and CodeGeeX records with recognizable model names |
| OpenCode | `~/.local/share/opencode/opencode.db` and `storage/message` beneath the same data directory | Assistant messages with recorded model IDs and token counts |

Environment overrides include `KIMI_CODE_HOME`, `KIMI_DATA_DIR`, `DSH_HOME` and `QWEN_DATA_DIR`. Finder-launched apps may have a different environment from your shell. DeepSeek and GLM also accept a supplemental log directory in Settings, using an absolute path or a path beginning with `~/`. Select only a directory of logs intended for this provider.

For DeepSeek, the file layout follows the [JSONL session backend](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session/session-persistence-jsonl/README.md) and the [SQLite session backend](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/session/session-persistence-sqlite/README.md). The reader understands multiple compressed frames and retains complete records before a truncated final frame. It does not modify the vendor database or log. If an import leaves both formats, records with the same session, turn and step are counted once.

## Keys and account queries

Saved keys take priority. To change one, enter the replacement and press Return or move focus away. Clearing the saved key still allows discovery from supported client files and environment variables. Disable the provider to stop its account queries.

| Provider | Other sources and behavior |
| --- | --- |
| Kimi | `KIMI_CODING_API_KEY`, then Kimi TOML configurations with `api.kimi.com` preferred, then `KIMI_API_KEY`. A general API key may lack Coding Plan access. |
| DeepSeek | `~/.config/deepseek/api_key`, the DSH JSON or YAML configuration, then `DEEPSEEK_API_KEY`. The account query reads the [balance endpoint](https://api-docs.deepseek.com/api/get-user-balance). |
| GLM | `GLM_API_KEY` or `ZHIPU_API_KEY`. To reuse Claude Code configuration, choose **Import GLM key from Claude Code**. The import checks `settings.local.json` and `settings.json` under `CLAUDE_CONFIG_DIR` or `~/.claude`. It accepts only the official BigModel and Z.AI Anthropic endpoints. |
| MiniMax | Supported configuration fields under `~/.mmx` or `MINIMAX_API_KEY`. The client tries the international and mainland plan endpoints. |
| Qwen | The app detects local configuration and provides a [console link](https://bailian.console.aliyun.com/). No key is required for local statistics. |

The configuration reader handles common key fields. It does not execute shell expressions, refresh every client’s OAuth session or resolve custom provider aliases automatically.

## Interpreting estimates

Local totals cover usage recorded on this Mac. For example, Claude Code can call GLM. The original client supplies the session and project while the recorded model assigns that call to GLM. Unidentified models stay with a known native client. Shared OpenCode messages without a recognized destination are omitted.

DeepSeek’s local monthly budget uses calendar months in the Mac’s time zone. Zero disables it. The app estimates spending from recorded model prices, using model-specific reference ratios for supported CNY estimates. Discounts, billing regions, calls on other devices and missing logs can all affect the difference from an invoice. The local budget is still available when a balance query fails. A partial estimate excludes missing or unpriced records. It never limits calls or changes account settings.

The reference table uses [DeepSeek V3](https://api-docs.deepseek.com/news/news1226/), [DeepSeek R1](https://api-docs.deepseek.com/news/news250120/), [Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/model-pricing) and [LiteLLM](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) prices. The bundled rates are estimates. A compatible dynamic rate takes priority when available.

## Troubleshooting

- **Quota without activity**  Confirm that the client writes usage records on this Mac and that the configured directory matches its current profile. Refresh after completing a turn.
- **Activity without quota**  Check the plan, region and key. A local session may exist even if its account no longer permits a quota query.
- **Incomplete history**  Leave Glaudex open during the initial scan. A damaged file or unsupported schema can leave gaps. Previously archived daily totals can outlive the detailed project logs.
- **Missing provider button**  Scroll horizontally in the provider strip, or use the mouse wheel over it. The selected provider moves into view.
