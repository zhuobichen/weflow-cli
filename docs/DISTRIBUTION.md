# 分发清单（npm · Official MCP Registry · Glama · Docker · awesome）

本文件记录 `weflow-cli` 的分发物与外部提交状态。**外部提交前先把文案给维护者过目**；
`npm publish` 与 Release 需要维护者按 `docs/RELEASING.md` 决定时机，本文不替用户执行发布。

## 已入库的分发物

| 项 | 文件 | 作用 |
| --- | --- | --- |
| npm 包归属标记 | `package.json` → `mcpName: io.github.zhuobichen/weflow-cli` | Official MCP Registry 校验 npm 包属于该 server 名；**必须在已发布的 npm 包里**，只改本地不算 |
| Registry 元数据 | `server.json` | 名称/版本/`packages[0]` 与 package.json/lock 同步；`transport: stdio`，参数 `mcp` |
| 自动发布 job | `.github/workflows/release.yml` → `mcp-registry` | tag push 或 `workflow_dispatch` 且 `publish=true` 时，在 npm 发布后以 GitHub OIDC 发布 Registry；先等 npm `weflow-cli@<version>` 返回 200，验证 `mcpName`/版本一致；`mcp-publisher` 固定 `v1.8.42`，cosign 校验 Sigstore bundle（installer 固定 commit SHA） |
| Glama 维护者声明 | `glama.json` | `{"$schema": ".../server.json", "maintainers": ["zhuobichen"]}` |
| 容器入口 | `Dockerfile` | Node 22.13 bookworm-slim + Python3；`npm ci`/`npm run build`；装 `sqlcipher3-binary` 等运行时依赖；`ENTRYPOINT ["node", "mcp-entry.mjs"]`（stdio） |
| 容器忽略 | `.dockerignore` | 排除 `.git`、`node_modules`、`output`、模型/临时文件，避免把本地数据打进镜像 |

## 发布顺序（维护者批准后）

1. 同步版本：`package.json` / `package-lock.json` / `server.json`（以及 `server.json.packages[0].version`）为同一版本；`mcpName` 与 `server.json.name` 一致（`release.yml` 的 preflight + `test/release-workflow.test.ts` 会拦）。
2. 本地验证：`npm run build`、`npm test`、`python -m pytest test/ -q`、`python scripts/check_readme_commands.py`、`git diff --check`。
3. 打 tag 并推送：`git tag vX.Y.Z && git push origin vX.Y.Z`。`release.yml` 会按顺序跑测试 → npm 发布（已存在则跳过）→ GitHub Release → `mcp-registry`。
4. `mcp-registry` 成功后可验证：
   ```bash
   curl -sS "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.zhuobichen/weflow-cli"
   ```
   Registry 版本不可变；重跑已发布版本可能报 already exists，属于预期，不要再改已发布产物。
5. 手工兜底（无 Actions 时）：
   ```bash
   ./mcp-publisher validate
   ./mcp-publisher login github        # 浏览器设备流；CI 用 github-oidc
   ./mcp-publisher publish
   ```
   注意：npm 包上的 `mcpName` 必须已经发布，否则 registry 拒绝校验。

## Glama / 目录收录

- Glama 从仓库读取 `glama.json` + `Dockerfile`；在 <https://glama.ai/mcp/servers> 认领/添加仓库 `zhuobichen/weflow-cli`，以实际页面状态为准（不以本地文件存在冒充已收录）。
- Docker 镜像本轮只提供**可构建的 Dockerfile**，尚未推送到任何 registry；如后续要推 GHCR/Docker Hub，应单独加发布步骤并在发布说明中标注镜像名与 digest。
- awesome 列表（**待维护者批准后再提 PR**，当前没有提交）：
  - `punkpeye/awesome-mcp-servers`：加到 **Local / Desktop / WeChat** 相关节或合适的「 Miscellaneous / Local」条目（按其 CONTRIBUTING 的格式：`[weflow-cli](https://github.com/zhuobichen/weflow-cli) - ...`）；先 fork、按其要求跑链接检查。
  - `fritx/awesome-wechat`：WeChat 工具列表；若其分类允许 TypeScript/Python CLI，则提交 `weflow-cli`（不伪称 Rust 项目）。
  - 其他目录（Glama、MCP Registry、mcp.so 等）：优先生成/认领自动索引，不投重复 issue，不在别人的 issue 里粘贴链接。
  - PR 文案草稿（提交前再核对下一行格式）：
    ```text
    Add weflow-cli: local-first WeChat data toolkit (CLI + MCP)

    - local chat query/export, official-account daily brief, personal knowledge base
    - stdio + optional loopback HTTP MCP server; read-only by default for MCP tools
    - MIT; npm: weflow-cli; CLI + MCP (current tool/command counts via `weflow-cli capabilities --json`)
    - repo: https://github.com/zhuobichen/weflow-cli
    ```
    统计数字以提交当时的 `README`/`capabilities --json` 为准，不写会过期的数字。

## 检查与边界

- `npm pack --dry-run` 不要求把 `Dockerfile`/`glama.json` 打进 npm 包（它们在仓库根目录用于元数据/容器构建）；`server.json` 在 npm 包内。
- 不把 wxid、密钥、本机路径、真实聊天内容放进镜像、文档、PR 或 registry 记录。
- Registry/Glama 收录是**分发元数据**，不是审计、兼容性保证或安全认证。
