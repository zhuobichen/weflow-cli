#!/usr/bin/env node
// MCP stdio 入口（供 npm 安装用户使用）。
//
// 为什么单独一个 bin：`weflow-cli` 无参数启动的是交互式菜单，不是 MCP server；
// 而旧配置 `npx tsx mcp-server/index.ts` 依赖 devDependency 的 tsx 与源码路径，
// npm 全局安装的用户跑不起来。这里调用编译产物的显式启动函数，等价于
// `node dist/mcp-server/index.js`，不需要 tsx，也不依赖 cwd 指向源码目录。
//
// 不能直接 `import './dist/mcp-server/index.js'`：那个模块只在"被当脚本直接跑"时才
// 自动启动（guard 防止测试 import 时挂起），从别的入口 import 不会启动。
//
// 源码开发者仍可用 `npx tsx mcp-server/index.ts`（或 `mcp-config --source`）。
import { startServer } from './dist/mcp-server/index.js'

startServer().catch((e) => {
  console.error('无法启动 MCP server：' + (e && e.message ? e.message : String(e)))
  console.error('请确认已安装完整包（含 dist/）；源码检出请先运行 npm run build。')
  process.exit(1)
})
