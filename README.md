# loki_claude

Connect **Claude Code** to Loki using your corporate Microsoft 365 account. Select Claude models and reasoning effort directly from Claude Code's native `/model` picker, and search or read webpages via the bundled `loki-web` MCP server.

## Prerequisites

- A corporate Microsoft 365 account with access to the Loki service.
- Node.js 22 or higher.
- Claude Code `2.1.292` or higher (verified on `2.1.346`).
- On Windows, sign-in uses Windows WAM SSO by default (required for tenants with Entra Token Protection). On macOS, Linux, or Windows environments where WAM is unavailable, sign-in automatically falls back to **Browser PKCE** or **Device Code Flow**.

> This plugin is not an official Microsoft or Anthropic product. Installing it does not grant access to Loki; all requests are sent using your corporate identity and are subject to upstream service and organizational policies.

## Step 1: Install the Plugin

Run in PowerShell:

```powershell
claude plugin install loki --marketplace idyllic84/loki_claude
```

## Step 2: Sign In to Loki

**Before first use, run in PowerShell:**

```powershell
claude -p "/loki-login"
```

If your Windows machine is already signed in to your corporate account, sign-in usually completes silently via WAM and prints the available models for the active endpoint. To specify an account, open the account picker, or explicitly select a non-WAM flow:

```powershell
claude -p "/loki-login user@example.com"
claude -p "/loki-login picker"
claude -p "/loki-login browser"
claude -p "/loki-login device-code"
```

Once signed in, all Claude Code sessions route through Loki. You can also run `/loki-login` inside an interactive Claude Code session to re-authenticate or switch accounts.

## Step 3: Launch Claude Code and Choose a Model with `/model`

```powershell
claude
```

Inside the session, run:

```text
/model
```

1. Use **Up/Down arrows** to select a model such as `Claude Opus 5.5`, `Claude Sonnet 5.5`, or `Claude Haiku 5.5` (labeled `Loki · 1M context`).
2. Use **Left/Right arrows** to adjust reasoning effort (`Low`, `Medium`, `High`, `xHigh`, `Max`).
3. Press **Enter** to set it as your default model, or press **s** to use it for the current session only.

The model list is synced live from Loki on each session start. Because Claude Code only supports Claude models, only Loki's Claude models are listed.

## Other Common Features

### Check Cloud Usage

```text
/loki-usage
```

Shows `ai_credits` consumed in the current billing period, estimated USD value, quota status, and reset time.

### Switch Endpoints

The default endpoint is **prod** (production) and typically does not need to be changed.

```text
/loki-endpoint
/loki-endpoint prod
/loki-endpoint msit
/loki-endpoint df
```

Switching endpoints takes effect immediately and refreshes the model list for that environment.

### Web Search and Webpage Reading (`/mcp`)

The plugin bundles the **`loki-web`** MCP server. Run `/mcp` inside Claude Code to inspect it (shown as `plugin:loki:loki-web`). It provides two tools:

| Tool | Description |
|---|---|
| `web` | Search for webpage titles, URLs, and dates |
| `browse` | Fetch readable text from a single URL (up to 20,000 characters) |

For example, you can ask Claude:

```text
Use loki-web to search for the latest TypeScript release notes.
```

## Updating

```powershell
claude plugin update loki@loki
```

Then restart Claude Code.

## Troubleshooting

### Launching `claude` prompts for Claude account sign-in

You have not signed in to Loki yet. Press `Esc` to exit, run `claude -p "/loki-login"` in PowerShell, then start `claude` again.

### `/loki-login` command is not found

Run `claude plugin list` to verify that `loki@loki` is installed and enabled, then run `/reload-plugins` in a session or restart Claude Code.

### Requests return HTTP 401 or sign-in fails

Run `/loki-login picker` and select a corporate account with Loki access.

## Privacy & Uninstall

- Sign-in state and cached tokens are stored in `~/.claude/loki-state/config.json` (and `~/.claude/loki-state/msal-cache.json` for non-WAM refresh tokens). Do not share or commit these files.
- Failed Loki plugin API requests record non-sensitive trace metadata (`request-id`, `x-correlationid`, `ms-cv`, `conversation-id`) in `~/.claude/loki-state/errors.log`.
- Signing in updates `~/.claude/settings.json` with Loki's `apiKeyHelper`, `env.ANTHROPIC_BASE_URL`, `env.ANTHROPIC_CUSTOM_HEADERS`, `modelOverrides`, and `modelPicker`, and disables Loki-incompatible beta features (`/advisor` and refusal fallback); no token is written to `settings.json`. Running `/loki-logout` restores your previous settings from backup.
- Do not include unauthorized data in prompts, search queries, or URLs; never point `/loki-endpoint` to an untrusted host.

To uninstall:

```powershell
claude -p "/loki-logout"
claude plugin uninstall loki@loki
```
