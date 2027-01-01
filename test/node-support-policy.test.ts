/**
 * WF27-11 / D-300：Node 22 退出与 Node 24 下限政策守卫。
 *
 * 验收：同步安装说明、CI、安装脚本、镜像与版本策略；推荐环境均在维护期，旧用户有迁移说明。
 * 这份政策散落在 engines / REQUIRES / 安装脚本 / CI / Release / Docker / 多份文档里——
 * 任何一处还写着 Node 22.13 作为支持版本，或把 Node 26 变成阻塞门槛，都应在这里红。
 * 只读文件 + 本地 Node 版本断言，不联网、不执行安装。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { REQUIRES } from '../src/services/cliContract.js'

const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')

function job(ci: string, name: string, next: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`)
  const end = ci.indexOf(`\n  ${next}:\n`, start + 1)
  assert.ok(start >= 0 && end > start, `没找到 ci.yml 的 ${name} job 边界（next=${next}）`)
  return ci.slice(start, end)
}

test('最低 Node 为 24.0.0：engines 与 REQUIRES 一致，文档不再写 Node 22.13+ 作为支持版本', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.engines?.node, '>=24.0.0', 'package.json engines.node 应为 >=24.0.0（WF27-11）')
  assert.equal(REQUIRES.node, '>=24.0.0', 'REQUIRES.node 应与 engines 同口径')

  const downstream = read('docs/DOWNSTREAM.md')
  assert.ok(downstream.includes('>=24.0.0'), 'DOWNSTREAM 必须写 REQUIRE 的精确值 >=24.0.0')
  assert.match(downstream, /Node 22.*2027-04-30.*提前退出支持|Node 22 已.*退出支持/, 'DOWNSTREAM 应说明 Node 22 已退出')
  assert.match(downstream, /1\.40\.2/, 'DOWNSTREAM 应说明最后支持 Node 22 的发布线')

  assert.match(read('README.md'), /Node\.js 24\+（Node 24 LTS；26 为 CI 前瞻）/)
  assert.match(read('README.md'), /Node 22 上游维护结束日 2027-04-30，经负责人指示已于 2027-01-01 提前退出支持/)
  assert.match(read('README.en.md'), /Node\.js 24\+ \(Node 24 LTS; Node 26 previewed in CI\)/)
  assert.match(read('README.en.md'), /Node 22's upstream maintenance ends on 2027-04-30; by maintainer decision it is dropped early on 2027-01-01/)
  assert.match(read('docs/SETUP.md'), /Node\.js 24\+/)
  assert.match(read('docs/ops/KEY_AND_INIT.md'), /Node\.js 24\+（Node 24 LTS；26 前瞻；Node 22 上游 EOL 2027-04-30，已提前退出支持）/)
  assert.match(read('docs/llms.txt'), /Node\.js >= 24 \(Node 24 LTS; 26 previewed in CI; Node 22 EOL 2027-04-30/)
  assert.match(read('docs/MCP.md'), /install Node\.js 24\+/)
  assert.match(read('docs/UPGRADING.md'), /`node -v` ≥ 24\.0\.0/)
  assert.match(read('docs/PROJECT_STATE.md'), /Node \*\*>= 24\.0\.0\*\*/)
  assert.match(read('docs/PROJECT_STATE.md'), /Node 22 上游 EOL 2027-04-30，经负责人指示已于 2027-01-01 提前退出支持/)

  for (const file of ['README.md', 'README.en.md', 'docs/SETUP.md', 'docs/MCP.md', 'docs/UPGRADING.md', 'docs/ops/KEY_AND_INIT.md']) {
    assert.doesNotMatch(read(file), /Node\.js 22\.13\+|Node 22\.13\+（推荐 24）/, `${file} 不应再把 Node 22.13+ 写成支持版本`)
  }
})

test('安装脚本门槛 Node >=24：不再接受/宣传 Node 22.13，保留 Python 3.11 门槛', () => {
  for (const file of ['scripts/install.sh', 'scripts/install.ps1']) {
    const text = read(file)
    assert.match(text, /major>=24/, `${file} 的 Node 版本判断应为 major>=24`)
    assert.match(text, /需要 >=24/, `${file} 的报错提示应写 >=24`)
    assert.doesNotMatch(text, /22\.13/, `${file} 不应再出现 22.13`)
    assert.doesNotMatch(text, /\(a>22\)|a===22/, `${file} 不应保留旧 Node 22 判断`)
    assert.match(text, /\(3, 11\)/, `${file} 的 Python 门槛仍为 3.11`)
    assert.match(text, /Node 22.*退出支持|Node 22 已.*支持|Node 22 已 EOL/, `${file} 应说明 Node 22 已退出`)
  }
  assert.match(read('scripts/install.sh'), /NodeSource 安装 Node 24\+/)
  assert.equal(Number(process.versions.node.split('.')[0]) >= 24, true, '本地 Node 应满足新下限（>=24）')
})

test('CI / Release / Docker 全用 Node 24；旧 node24 对照 job 已合并；Node 26 保持非阻塞前瞻', () => {
  const ci = read('.github/workflows/ci.yml')
  const release = read('.github/workflows/release.yml')
  const docker = read('Dockerfile')
  assert.doesNotMatch(ci, /node-version: '22/, 'CI 不应再有 Node 22 job')
  assert.doesNotMatch(release, /node-version: '22/, 'Release 不应再用 Node 22')
  assert.doesNotMatch(ci, /\n  node24:\n/, '重复的 node24 对照 job 已合并进 node')
  assert.match(docker, /FROM node:24-bookworm-slim/, 'Dockerfile 应为 Node 24')
  assert.doesNotMatch(docker, /node:22\.13/)

  const main = job(ci, 'node', 'node26-preview')
  assert.match(main, /node-version: '24'/)
  assert.match(main, /npm test/, 'node job 跑全量 npm test')
  assert.doesNotMatch(main, /continue-on-error:\s*true/, 'Node 24 主力是阻塞 job')
  assert.match(main, /python-version: '3\.12'/)

  const preview = job(ci, 'node26-preview', 'windows')
  assert.match(preview, /node-version: '26'/)
  assert.match(preview, /continue-on-error:\s*true/, 'Node 26 仍是非阻塞前瞻')
  assert.match(preview, /test\/help-startup\.test\.ts/)

  for (const [name, next] of [
    ['windows', 'python'], ['python', 'python311-legacy'], ['python311-legacy', 'python313-preview'],
    ['python313-preview', 'release-consistency'], ['release-consistency', 'linux-write-path'],
    ['linux-write-path', 'macos'],
  ] as const) {
    assert.match(job(ci, name, next), /node-version: '24'/, `${name} job 的 Node 应为 24`)
  }
  const macos = ci.slice(ci.indexOf('\n  macos:\n'))
  assert.match(macos, /node-version: '24'/)
  assert.match(release, /node-version: '24'/, 'Release 发布 job 用 Node 24（自带 npm 11.x）')
})

test('证据文档：Node 22 最后验证版本、EOL、迁移/回退与 OIDC 前置齐全', () => {
  const doc = 'docs/ops/2027-11-node22-exit.md'
  assert.ok(existsSync(join(root, doc)), '缺少 WF27-11 证据文档')
  const text = read(doc)
  for (const needle of [
    '22.13.1', '22.22.1', '2027-04-30', '1.40.2', 'npm 11.6.2', 'Trusted Publisher',
    '回退', 'nvm install 24', 'D-300', '2027-01-01',
  ]) {
    assert.ok(text.includes(needle), `证据文档缺少 ${needle}`)
  }
  assert.match(text, /最后验证|最后支持|last verified/i)
  assert.match(text, /Node 26/)
  assert.match(text, />=24\.0\.0|Node 24 下限|最低 Node 24/)
})

test('迁移与回退说明写入 SETUP / UPGRADING / RELEASING，历史演练标注后续', () => {
  const setup = read('docs/SETUP.md')
  assert.match(setup, /Node 支持范围与 22 退出/)
  assert.match(setup, /最后验证版本/)
  assert.match(setup, /回退/)
  assert.match(setup, /1\.40\.2/)
  assert.match(setup, /2027-04-30/)

  const up = read('docs/UPGRADING.md')
  assert.match(up, /Node 22 → Node 24/)
  assert.match(up, /nvm install 24/)
  assert.match(up, /weflow-cli@1\.40\.2/)
  assert.match(up, /24\.0\.0/)

  const rel = read('docs/RELEASING.md')
  assert.match(rel, /Node 22 退出|Node 22 已退出|Node 22 退出支持/)
  assert.match(rel, /Node 24/)
  assert.match(rel, /Trusted Publisher/)

  for (const hist of ['docs/ops/2027-runtime-migration.md', 'docs/ops/2027-16-recovery-and-release-identity.md']) {
    assert.match(read(hist), /2027-11-node22-exit\.md/, `${hist} 应注明 WF27-11 后续更新并指向新证据`)
  }
})

test('2027 进度表：WF27-11 已标记完成并指向证据/决策', () => {
  const tracker = read('docs/ops/2027-plan-progress.md')
  const row = tracker.split('\n').find(l => l.startsWith('| WF27-11 |')) || ''
  assert.match(row, /\| ✅ \|/, 'WF27-11 行应为 ✅')
  assert.ok(row.includes('2027-11-node22-exit.md'), 'WF27-11 行应链接证据文档')
  assert.ok(row.includes('D-300'), 'WF27-11 行应引用 D-300')
  assert.match(tracker, /WF27-11.*已完成|WF27-11.*提前执行|可执行维护项已全部完成/, '下一步应说明 WF27-11 已完成')
})
