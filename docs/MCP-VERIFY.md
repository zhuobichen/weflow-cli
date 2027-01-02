# 不接微信，验证 Agent 实际能拿到什么

先试两个可以独立核对的问题。日报只有一篇文章，另一处来源超时，助手能看出缺口吗？专题里一条已读、一条未读，预览未读会不会替我消掉提醒？

[客户端配置](MCP-CLIENTS.md) · [工具和权限矩阵](MCP.md) · [CI 记录](https://github.com/zhuobichen/weflow-cli/actions/workflows/ci.yml) · [工作流源码](../.github/workflows/ci.yml) · [Registry 清单](../server.json) · [验证脚本](../examples/verify-mcp.mjs)

## 从源码验证

在可信的项目副本中准备 Node 24、Python 3.12 和平台依赖，见 [安装说明](SETUP.md)。测试使用 PATH 上的 Python，在临时 HOME 下执行。依赖准备可能联网。已构建时只需最后一行。

```sh
npm ci
npm run build
node examples/verify-mcp.mjs
```

脚本以临时目录和合成输入启动编译后的 `cli.cjs mcp`，跑 stdio 握手、`tools/list` 和两次 `tools/call`。不要求微信登录或模型密钥。它只读取人工构造的日报和专题，结束时清理临时目录。运行环境分离不等于操作系统沙箱。脚本失败时返回非零状态。

| 核对项 | 含义 |
| --- | --- |
| `tools` | 服务实际返回的唯一工具数量。加 `--catalog` 输出本次完整工具定义，含参数和注解。 |
| `textGapWarning`、`hasSourceGap` | 文本与结构化结果都指出有来源缺口。保留下来的文章仍然可读。 |
| `unreadReturned`、`topicFileUnchanged` | 只返回 1 条未读，调用后专题文件与调用前逐字节一致。 |

## 从已安装包验证

在本脚本可用的源码目录，若已确认系统 PATH 指向预期安装，macOS 或 Linux 可加 `--path` 进行实际命令名启动。Windows 若无法直接执行 npm shim，在含本脚本的安装目录直接用 `node examples/verify-mcp.mjs`。旧版 npm **1.40.2** 不包含此脚本，提供的是文本结果。要用新脚本对照旧版，请在可信的新版源码目录运行 `node examples/verify-mcp.mjs --path --text-only`，仅核对文本和文件状态。请勿以此替代新版本的结构化验证。

## 可以独立检查的证据

| 审阅问题 | 证据 |
| --- | --- |
| 客户端到底启动什么、工具名有无重复 | [发布清单和真实 stdio 测试](../test/distribution-manifest.test.ts) · [入口实现](../bin/commands/mcp.ts) |
| 工具对来源缺口、空结果和缺失如何区分 | [结构化结果测试](../test/mcp-structured-results.test.ts) |
| 有哪些调用需要确认，能否联网或写文件 | [权限表](MCP.md) · [协议测试](../test/mcp-protocol.test.ts) · [服务端](../mcp-server/index.ts) |
| 能否按会话限制读取 | [可见性测试](../test/visibility.test.ts) · [问题与讨论](https://github.com/zhuobichen/weflow-cli/issues/31) |
| 安装包和源码是否同版 | 对比 [npm](https://registry.npmjs.org/weflow-cli/latest) 的 `gitHead`、[发布标签](https://github.com/zhuobichen/weflow-cli/releases) 与目标提交。相同版本号不保证主分支内容相同。 |

公开测试只说明给定提交和输入下的行为。请按提交打开 CI 的具体 job，检查失败、跳过、预览项与平台。此脚本没有验证真实聊天数据、五款客户端界面、全部工具、全平台安装或外部模型的行为。工具注解不能替代授权。

## For reviewers

Run `node examples/verify-mcp.mjs --catalog` after building. The probe performs a stdio handshake, lists schemas and checks a synthetic partial digest and a non-consuming unread preview. Inspect the workflow and linked tests at the exact commit under review. Keep client and model permissions under your own control.
