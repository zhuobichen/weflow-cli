# weflow-cli 一键安装脚本（P2-1，Windows PowerShell）
# 检查 Node >=24（Node 24 LTS；Node 22 上游 EOL 2027-04-30，已提前退出支持）与 Python >=3.11（推荐 3.12），从官方 npm 源安装，再运行 setup/check 并打印 MCP 配置与 Skill 入口。
# 只从 registry.npmjs.org 安装；不下载/执行任何额外脚本。用法：powershell -ExecutionPolicy Bypass -File scripts/install.ps1 [-DryRun]
param(
  [switch]$DryRun
)

$ErrorActionPreference = 'Continue'

function Print-Hints {
  Write-Host '  排查建议：' -ForegroundColor Yellow
  Write-Host '  - Windows: winget install OpenJS.NodeJS.LTS Python.Python.3.12（或从 nodejs.org / python.org 安装）'
  Write-Host '  - 详细说明：docs/SETUP.md；环境诊断：weflow-cli check --report'
}

function Fail([string]$Message) {
  Write-Host "✗ $Message" -ForegroundColor Red
  Print-Hints
  exit 1
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail '未找到 Node.js（需要 >=24）' }
node -e "const major=Number(process.versions.node.split('.')[0]); process.exit(major>=24?0:1)"
if ($LASTEXITCODE -ne 0) { Fail "Node.js 版本过低：$(node --version)（需要 >=24；Node 22 上游 EOL 2027-04-30，已提前退出支持）" }

$python = $null
foreach ($candidate in @('python', 'python3', 'py')) {
  $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
  if ($cmd) {
    & $candidate -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" 2>$null
    if ($LASTEXITCODE -eq 0) { $python = $candidate; break }
  }
}
if (-not $python) { Fail '未找到 Python 3.11+（推荐 3.12；3.10 已结束维护且锁依赖要求 ≥3.11）' }

$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npm) { Fail '未找到 npm（随 Node.js 安装）' }

Write-Host "✓ 环境检查通过：Node $(node --version) · $(& $python --version 2>&1)"

if ($DryRun) {
  Write-Host '（dry-run）将执行：'
  Write-Host '  npm install -g weflow-cli --registry=https://registry.npmjs.org'
  Write-Host '  weflow-cli setup --json'
  Write-Host '  weflow-cli check --json'
  Write-Host '完成后：weflow-cli mcp-config  （写入 MCP 客户端配置）'
  Write-Host 'Skill 入口：skills/weflow-cli/SKILL.md；给 LLM 的索引：docs/llms.txt'
  exit 0
}

Write-Host '→ 从官方 npm 源安装 weflow-cli ...'
npm install -g weflow-cli --registry=https://registry.npmjs.org
if ($LASTEXITCODE -ne 0) { Fail 'npm install 失败（检查网络/权限；可尝试修改 npm prefix 或使用 nvm-windows）' }

Write-Host '→ 安装 Python 依赖（weflow-cli setup）...'
weflow-cli setup --json
if ($LASTEXITCODE -ne 0) { Fail 'weflow-cli setup 失败；可手动运行 weflow-cli setup 查看详情' }

Write-Host '→ 环境检查（weflow-cli check）...'
weflow-cli check --json
if ($LASTEXITCODE -ne 0) {
  Write-Host '✗ weflow-cli check 未通过；运行 weflow-cli check --report 查看脱敏诊断，再贴给 AI 或按 docs/FAQ.md 排查' -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host '✓ weflow-cli 已安装完成。下一步：' -ForegroundColor Green
Write-Host '  weflow-cli mcp-config          # 生成 MCP 客户端配置（写入前会确认）'
Write-Host '  weflow-cli check --report      # 有问题时：脱敏诊断报告（不含路径/wxid/密钥）'
Write-Host '  Skill 入口：skills/weflow-cli/SKILL.md'
Write-Host '  给 LLM 的速查：docs/llms.txt · 安装/排障：docs/SETUP.md / docs/FAQ.md'
