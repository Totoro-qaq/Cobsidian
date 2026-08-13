# 集成说明

Cobsidian 是一个独立的本地 Agent 工作流，用来维护 Markdown 知识库。它可以配合 Obsidian vault、Codex skill 和 MCP host 使用，但它不是这些产品的一部分。

这页只说明 Cobsidian 如何接入这些工具。产品本身的安装、账号和环境配置，请以官方文档为准，不要把本仓库当作那些产品的安装文档。

## 官方参考

- Codex CLI: <https://developers.openai.com/codex/cli>
- Codex skills: <https://developers.openai.com/codex/skills>
- Codex MCP 与配置文档: <https://developers.openai.com/codex/mcp>
- Kimi Code skills: <https://moonshotai.github.io/kimi-code/en/customization/skills>
- Kimi Code MCP: <https://moonshotai.github.io/kimi-code/en/customization/mcp>
- OpenCode skills: <https://opencode.ai/docs/skills>
- OpenCode MCP servers: <https://opencode.ai/docs/mcp-servers>
- Pi coding agent: <https://github.com/badlogic/pi-mono/tree/main/packages/coding-agent>
- Antigravity skills: <https://antigravity.google/docs/skills>
- Antigravity MCP: <https://antigravity.google/docs/mcp>
- GitHub Copilot CLI skills: <https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/copilot-cli/customize-copilot/add-skills>
- Claude Code skills: <https://code.claude.com/docs/en/slash-commands>
- Claude Code MCP: <https://code.claude.com/docs/en/mcp>
- DeepSeek Harness: <https://github.com/deepseek-ai/deepseek-harness>
- Obsidian vault 管理: <https://obsidian.md/help/manage-vaults>
- Obsidian Brand Guidelines: <https://obsidian.md/brand>

## 自适应 Host 路径

先对当前会话实际暴露的工具做 capability detection（能力检测），不要根据产品名推断访问权限。Cobsidian 通过 capability-based degradation（按能力降级）映射四个级别：

| Level | 接入路径 |
|---|---|
| `full-local` | 使用 MCP 扫描/dry-run，并具备批准写入路径。 |
| `filesystem-only` | 不使用 MCP，通过本地扫描/dry-run 与批准写入路径执行。 |
| `mcp-readonly` | 可以扫描和 dry-run，但没有批准写入路径，因此只返回改动计划；与 transport 无关。 |
| `chat-only` | 返回可移植草稿，或请求可用 vault/config 路径；不声称完成扫描或写入。 |

Capability level 只记录有效 scan/write transport；校验通过 `validation_available` independently（独立）报告。写入能力存在但校验不可用时，保留 `full-local` 或 `filesystem-only`，设置 `validation_available=false`，并报告 `validation_capability_unavailable`。历史名称 `mcp-readonly` 为兼容而保留；它表示 transport-neutral effective read-only level（传输无关的实际只读级别），包括不依赖 MCP 的本地只读运行。这仍是 zero-write MCP 设计：Cobsidian MCP server 只提供检查与规划，dry-run 始终返回 `writes: []`，也不会因为传入 `capability_level` 而获得写权限。`ready` 表示当前 host 完成检查并能在批准后继续，不表示已经写入。

完整 capability 表见 [Agent 兼容性](agent-compatibility.zh-CN.md)，参数 parity 和 fail-closed 错误见 [MCP Server](mcp-server.zh-CN.md)。

## 配合 Obsidian Vault 使用

Cobsidian 可以配合 Obsidian vault 使用，是因为 Obsidian vault 本质上是一个本地 Markdown 文件夹。

1. 在 Obsidian 里创建或打开 vault。
2. 复制 vault 文件夹路径。
3. 把路径写进 Agent 提示词、`cobsidian.config.yml` 或 `COBSIDIAN_VAULT`。
4. 让 Agent 先做 dry run，再确认是否写入。

配置示例：

```yaml
vault:
  path: "/absolute/path/to/obsidian-vault"
```

检查示例：

```bash
python skills/cobsidian/scripts/scan_vault.py --config cobsidian.config.yml --json
python skills/cobsidian/scripts/dry_run.py --config cobsidian.config.yml --topic "RAG" --text "RAG and vector search notes" --json
```

不要把私人 vault 内容、截图、私有路径、API key 或未公开笔记提交到 GitHub issue、示例提示词或 bug report 里。

## 安装到支持的 CLI

仓库内的安装器会按各家官方发现目录，把 Cobsidian 安装到 Kimi Code、OpenCode、Pi、Antigravity、GitHub Copilot CLI、Codex CLI 和 Claude Code CLI。先预览，再复制：

```bash
python install_cobsidian.py --host all --scope user --dry-run --json
python install_cobsidian.py --host all --scope user
```

项目级安装使用 `--scope project --project /path/to/workspace`；开发 checkout 可加 `--symlink`；已有安装只有显式 `--force` 才替换。共享 host 会合并成一份 `~/.agents/skills/cobsidian`，Antigravity 与 Claude Code 使用各自的全局目录。

| CLI | 用户级 skill | 项目级 skill | MCP |
|---|---|---|---|
| Kimi Code | `~/.agents/skills/cobsidian` | `.agents/skills/cobsidian` | 原生 local stdio MCP |
| OpenCode | `~/.agents/skills/cobsidian` | `.agents/skills/cobsidian` | `opencode.json` 原生 local MCP |
| Pi | `~/.agents/skills/cobsidian` | `.agents/skills/cobsidian` | 无内置 MCP，仅 extension |
| Antigravity | `~/.gemini/config/skills/cobsidian` | `.agents/skills/cobsidian` | 原生全局/workspace MCP 配置 |
| GitHub Copilot CLI | `~/.agents/skills/cobsidian` | `.agents/skills/cobsidian` | 原生 local stdio MCP |
| Codex CLI | `~/.agents/skills/cobsidian` | `.agents/skills/cobsidian` | 原生 local stdio MCP |
| Claude Code CLI | `~/.claude/skills/cobsidian` | `.claude/skills/cobsidian` | 原生 local stdio MCP |

仍可手工复制一份共享 skill：

Linux 或 macOS：

```bash
mkdir -p ~/.agents/skills
cp -r skills/cobsidian ~/.agents/skills/cobsidian
```

Windows PowerShell：

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.agents\skills" | Out-Null
Copy-Item -Recurse -Force .\skills\cobsidian "$env:USERPROFILE\.agents\skills\cobsidian"
```

Codex、Kimi Code、OpenCode、Pi 和 GitHub Copilot CLI 都支持共享 `.agents/skills` 约定。安装器选用最小的可移植路径集合。

打开新的 CLI 会话，并明确点名 Cobsidian：

```text
Use Cobsidian to organize this material into my Obsidian vault.
Vault: /absolute/path/to/obsidian-vault
Run a dry run first, check for duplicate notes, suggest backlinks, and wait for confirmation before writing.
```

如果使用固定配置文件，可以在提示词里写：

```text
Use Cobsidian and follow /absolute/path/to/cobsidian.config.yml.
```

## 作为 DeepSeek Harness Cordis Bundle 使用

DSH 可以直接从 `.agents/skills` 发现 canonical Cobsidian Agent Skill。可选的 [Cordis Bundle](../integrations/dsh/README.md) 在保留该 Skill 作为工作流说明来源的同时，增加原生集成：

```bash
cd integrations/dsh
npm install
npm run build
dsh plugin --profile web add .
export COBSIDIAN_VAULT="/absolute/path/to/obsidian-vault"
dsh web
```

Bundle 注册 typed scan、dry-run、prepare、apply 与 rollback 工具。Apply / rollback 使用一次性、可读的 DSH 批准界面，在后台携带精确 ID；Cobsidian 仍会校验目标哈希与写后结果，并在新增告警时自动回滚。用户不需要复制确认哈希。它不会改变其他 host adapter，也不会给只读 MCP server 增加写入能力。

## 作为本地 MCP Server 使用

Cobsidian 也提供本地 MCP server。当前只暴露只读和规划工具，不暴露写入工具。

Vault 扫描带分页（默认 `limit=100`，最大 `500`），相似标题比较达到上限时会明确报告。反链建议与 CLI、dry-run 共用正文感知的多语言排名器。

安装 MCP 依赖：

```bash
python -m pip install -r requirements-mcp.txt
```

用绝对路径配置 MCP host：

```json
{
  "mcpServers": {
    "cobsidian": {
      "command": "python",
      "args": ["/absolute/path/to/Cobsidian/skills/cobsidian/mcp_server.py"],
      "cwd": "/absolute/path/to/Cobsidian",
      "env": {
        "PYTHONUTF8": "1",
        "COBSIDIAN_CONFIG": "/absolute/path/to/cobsidian.config.yml"
      }
    }
  }
}
```

不同 MCP host 的配置文件位置不同。保留这个 server block，只调整外层 host 配置即可。

各 host 推荐入口：

- Kimi Code：`kimi mcp add --env COBSIDIAN_CONFIG=/absolute/path/to/cobsidian.config.yml cobsidian -- python /absolute/path/to/Cobsidian/skills/cobsidian/mcp_server.py`
- OpenCode：在 `opencode.json` 的 `mcp` 下添加 `type: "local"` 的相同 Python 命令。
- Antigravity：写入全局 `~/.gemini/config/mcp_config.json` 或 workspace `.agents/mcp_config.json`。
- GitHub Copilot CLI：`copilot mcp add cobsidian --env COBSIDIAN_CONFIG=/absolute/path/to/cobsidian.config.yml -- python /absolute/path/to/Cobsidian/skills/cobsidian/mcp_server.py`。
- Codex CLI：`codex mcp add cobsidian --env COBSIDIAN_CONFIG=/absolute/path/to/cobsidian.config.yml -- python /absolute/path/to/Cobsidian/skills/cobsidian/mcp_server.py`。
- Claude Code CLI：`claude mcp add --transport stdio --scope user --env COBSIDIAN_CONFIG=/absolute/path/to/cobsidian.config.yml cobsidian -- python /absolute/path/to/Cobsidian/skills/cobsidian/mcp_server.py`。
- Pi：默认直接使用本地 scripts 和确定性写入器；只有明确安装了实现 MCP 的 Pi extension 才走 MCP。


工具、资源、prompt 和安全边界见 [MCP Server](mcp-server.zh-CN.md)。

## 配合其他 Agent 使用

Hermes、Claude Code、Cursor 或其他 coding agent 使用时，adapter 应该保持很薄：

1. 让 Agent 读取 `skills/cobsidian/SKILL.md`。
2. 要求它检测实际扫描、写入、MCP 和校验能力。
3. 给出 vault 路径或 `cobsidian.config.yml`。
4. 有本地执行能力时，允许它运行 `skills/cobsidian/scripts/` 里的辅助脚本。
5. 写入前要求输出 Knowledge Read、preflight 和 dry-run 摘要。
6. 最终汇报里必须包含重复检查、反链建议和校验结果。

通用提示词：

```text
Use the Cobsidian workflow in skills/cobsidian/SKILL.md.
Vault: /path/to/my/obsidian-vault
Organize the following material into linked Markdown notes.
Search existing notes first, prefer append over duplicate notes, add useful wiki links, and run validation.
```

## 排错

| 现象 | 常见原因 | 处理方式 |
|---|---|---|
| Agent 没提到 Cobsidian | skill 没加载、会话没重启，或提示词没点名 | 重新安装 skill，并开启新的 Agent 会话。 |
| 笔记写到了错误目录 | vault 路径缺失，或相对路径基准不对 | 使用绝对 vault 路径或 `cobsidian.config.yml`。 |
| MCP host 启动不了 server | Python 路径不对、依赖缺失，或使用了相对路径 | 安装 `requirements-mcp.txt`，并使用绝对路径。 |
| Agent 想直接写入 | 提示词没有强调 dry-run 流程 | 先要求 dry run，确认后再写入。 |

## 商标和独立性声明

Cobsidian 是独立开源项目。OpenAI、Codex、Obsidian、Claude、Cursor、Hermes 以及其他名称均属于各自权利人。本项目不隶属于这些权利人，也未获得其背书或赞助。
