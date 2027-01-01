#!/usr/bin/env bash
# weflow-cli 一键安装脚本（P2-1）：检查 Node >=24（Node 24 LTS；Node 22 上游 EOL 2027-04-30，已提前退出支持）与 Python >=3.11（推荐 3.12），从官方 npm 源安装，
# 再运行 setup/check 并打印 MCP 配置与 Skill 入口提示。
# 只从 registry.npmjs.org 安装；不下载/执行任何额外脚本。用法：bash scripts/install.sh [--dry-run]
set -eu

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      echo "用法: bash scripts/install.sh [--dry-run]"
      echo "  --dry-run  只检查环境并打印将要执行的命令，不安装"
      exit 0
      ;;
    *)
      echo "未知参数: $arg" >&2
      exit 2
      ;;
  esac
done

fail() {
  echo "✗ $*" >&2
  exit 1
}

print_hints() {
  echo "  排查建议：" >&2
  echo "  - macOS: brew install node python  （或从 nodejs.org / python.org 安装）" >&2
  echo "  - Ubuntu/Debian: 通过 NodeSource 安装 Node 24+，并 sudo apt install python3 python3-pip" >&2
  echo "  - Windows: winget install OpenJS.NodeJS.LTS Python.Python.3.12（然后在 PowerShell 重跑 install.ps1）" >&2
  echo "  - 详细说明：docs/SETUP.md；环境诊断：weflow-cli check --report" >&2
}

command -v node >/dev/null 2>&1 || { echo "✗ 未找到 Node.js（需要 >=24）" >&2; print_hints; exit 1; }
node -e 'const major=Number(process.versions.node.split(".")[0]); process.exit(major>=24?0:1)' \
  || { echo "✗ Node.js 版本过低：$(node --version)（需要 >=24；Node 22 上游 EOL 2027-04-30，已提前退出支持）" >&2; print_hints; exit 1; }

PYTHON_BIN=""
for candidate in python3 python; do
  if command -v "$candidate" >/dev/null 2>&1; then
    if "$candidate" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; then
      PYTHON_BIN="$candidate"
      break
    fi
  fi
done
if [ -z "$PYTHON_BIN" ]; then
  echo "✗ 未找到 Python 3.11+（推荐 3.12；3.10 已结束维护且锁依赖要求 ≥3.11）" >&2
  print_hints
  exit 1
fi

command -v npm >/dev/null 2>&1 || { echo "✗ 未找到 npm（随 Node.js 安装）" >&2; print_hints; exit 1; }

echo "✓ 环境检查通过：Node $(node --version) · $("$PYTHON_BIN" --version 2>&1)"

if [ "$DRY_RUN" = "1" ]; then
  echo "（dry-run）将执行："
  echo "  npm install -g weflow-cli --registry=https://registry.npmjs.org"
  echo "  weflow-cli setup --json"
  echo "  weflow-cli check --json"
  echo "完成后：weflow-cli mcp-config  （写入 MCP 客户端配置）"
  echo "Skill 入口：skills/weflow-cli/SKILL.md；给 LLM 的索引：docs/llms.txt"
  exit 0
fi

echo "→ 从官方 npm 源安装 weflow-cli ..."
npm install -g weflow-cli --registry=https://registry.npmjs.org || {
  echo "✗ npm install 失败（检查网络/权限；不要 sudo 时可用 nvm 或修改 npm prefix）" >&2
  print_hints
  exit 1
}

echo "→ 安装 Python 依赖（weflow-cli setup）..."
weflow-cli setup --json || {
  echo "✗ weflow-cli setup 失败；可手动运行 weflow-cli setup 查看详情" >&2
  print_hints
  exit 1
}

echo "→ 环境检查（weflow-cli check）..."
weflow-cli check --json || {
  echo "✗ weflow-cli check 未通过；运行 weflow-cli check --report 查看脱敏诊断，再贴给 AI 或按 docs/FAQ.md 排查" >&2
  exit 1
}

echo ""
echo "✓ weflow-cli 已安装完成。下一步："
echo "  weflow-cli mcp-config          # 生成 MCP 客户端配置（写入前会确认）"
echo "  weflow-cli check --report      # 有问题时：脱敏诊断报告（不含路径/wxid/密钥）"
echo "  Skill 入口：skills/weflow-cli/SKILL.md"
echo "  给 LLM 的速查：docs/llms.txt · 安装/排障：docs/SETUP.md / docs/FAQ.md"
