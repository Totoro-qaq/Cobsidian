# DeepSeek Harness Adapter

## Detect Capabilities

Inspect the actual available tools before choosing a capability level. Check separately for the native `cobsidian_scan`, `cobsidian_dry_run`, `cobsidian_prepare_write`, `cobsidian_apply_write`, and `cobsidian_rollback` tools, plus vault resolution and a runnable validation path. If the Cordis Bundle is absent but the Skill is discovered from `.agents/skills` or `.dsh/skills`, detect local shell, filesystem, MCP, and validation access normally. Do not infer any capability from the DeepSeek Harness product name.

## Capability Mapping

- Use `full-local` only when MCP-backed scan and dry-run plus an approved write path are actually available through detected tools.
- Use `filesystem-only` only when local or Bundle-backed scan and dry-run plus an approved write path are actually available without MCP.
- Use `mcp-readonly` when scan and dry-run are available but there is no approved write path, including local read-only operation without MCP.
- Use `chat-only` when no scan path can reach the target vault.

The historical name `mcp-readonly` is retained for compatibility; it is the transport-neutral effective read-only level, including a local read-only host without MCP.

Capability level records the effective scan/write transport. Report validation capability independently through `validation_available`. If write exists but validation does not, keep `full-local` or `filesystem-only`, set `validation_available=false`, and let preflight block readiness with `validation_capability_unavailable`.

Record the selected level through [preflight](../preflight.md); never promote it because a Bundle, Skill, or tool is expected but absent.

## Execution Path

With the native Bundle, call `cobsidian_scan`, then `cobsidian_dry_run`, preserve its `create | append | blocked` decision, draft the exact Markdown, and call `cobsidian_prepare_write`. Show the returned diff and ask `Apply this reviewed change?`; keep the plan ID as internal tool metadata. After the user approves, call `cobsidian_apply_write` with the exact ID associated with that displayed preview. DSH requests one-shot tool approval with a human-readable prompt, while the deterministic writer verifies the internal ID, target hash, validation result, and rollback boundary.

Report transaction and validation status without surfacing the transaction ID unless the user asks for audit or troubleshooting details. Call `cobsidian_rollback` only after the user explicitly approves rollback of the identified target change; pass the associated transaction ID internally.

## Degradation

Without an approved write path, return the concrete dry-run and reviewed change plan under `mcp-readonly`; do not claim a vault edit. If write exists but validation is unavailable, retain the write-capable level and report the independent validation block. Without a scan path, use `chat-only` and return a portable draft or request one usable vault or config path. If native tools are missing, fall back to the detected Skill/local path rather than inventing Bundle results.

## Safety

Use [preflight](../preflight.md) as the readiness authority. The Bundle is a thin host adapter: the canonical `SKILL.md` and Python backend remain the source of behavior. Note content travels through permission-restricted temporary files, and prepared plans remain in the configured private DSH state directory; do not commit or share it. Installing the Bundle does not add write tools to the read-only MCP server. Never ask the user to copy a hash, never bind approval to an undisplayed or ambiguous plan, and fail closed when the vault, validation, or approval boundary is unavailable.
