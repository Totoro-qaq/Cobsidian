# DeepSeek Harness

Use this adapter when Cobsidian is running in DeepSeek Harness (DSH), either as a discovered Agent Skill or through the optional Cordis Bundle.

## Detection

1. Inspect the tools registered in the current DSH session.
2. If `cobsidian_scan`, `cobsidian_dry_run`, `cobsidian_prepare_write`, `cobsidian_apply_write`, and `cobsidian_rollback` are present, use the Bundle tools and map the host to `filesystem-only` after a successful scan and validation-capability check.
3. If the Bundle tools are absent but the Skill is discovered from `.agents/skills` or `.dsh/skills`, detect local shell, filesystem, and validation access normally.
4. Never infer write capability from the DSH product name alone.

## Native Bundle Workflow

1. Call `cobsidian_scan` before proposing a write.
2. Call `cobsidian_dry_run` and preserve its `create | append | blocked` decision.
3. Draft the exact Markdown, then call `cobsidian_prepare_write`.
4. Show the returned diff and plan ID to the user.
5. Call `cobsidian_apply_write` only with that exact approved plan ID. DSH will also request one-shot tool approval.
6. Report the transaction ID and validation outcome. If validation introduces new warnings, the deterministic writer automatically rolls back and returns `rolled-back-validation`.
7. Call `cobsidian_rollback` only when the user explicitly requests rollback of the exact transaction ID; DSH requests approval again.

## Safety Boundaries

- The Bundle is a thin host adapter. The canonical `SKILL.md` and Python backend remain the source of behavior.
- Note content is passed to Python through permission-restricted temporary files, not command-line arguments.
- Prepared plans are stored under the configured private DSH state directory and may contain intended note content. Do not commit or share that directory.
- The read-only MCP server remains read-only; installing the Bundle does not add MCP write tools.
- If any required native tool, vault path, validation path, or approval boundary is unavailable, fail closed and use the shared preflight degradation rules.
