# npm 发布 — 速查与故障对照

只讲 npm 这一侧。**流程清单**在 [RELEASING.md](RELEASING.md)，这里只解决
「命令跑完了，现在到底算成功没有」。

单个环节按需查，不必通读。

> **平台包（WP3）**：Windows x64 的 WCDB 原生库已拆到独立可选包 `weflow-cli-wcdb-win32-x64`
> （源码在 `packages/wcdb-win32-x64/`，**不是** npm workspace——workspace 链接会让非 Windows 的 `npm ci` 报 EBADPLATFORM）。`release.yml` 会先发它（`npm publish ./packages/wcdb-win32-x64`）、再发主包；手工发布时
> 顺序相反会导致主包装出来的 Windows 用户暂时缺 WCDB（可选依赖失败会被跳过，4.x 读库不受影响）。
> 主包 `npm pack` 不再包含 `resources/wcdb`、`src/`、`bin/`、`dist/**/*.d.ts`/`.map`。

## 0. 省上下文（先看这条）

发布命令会打印几百行 `Tarball Contents`。**永远加过滤**，否则整个文件清单
会灌进上下文，既没用又挤掉真正要看的信息：

```bash
npm publish --registry=https://registry.npmjs.org 2>&1 \
  | grep -vE "^npm notice [0-9.]+[kMB]+ |^npm notice [0-9.]+B " | tail -25
```

`npm pack --dry-run` 同理。要看文件清单时**输出到文件再 grep**，不要直接打印：

```bash
npm pack --dry-run 2>&1 | grep "npm notice [0-9]" > /tmp/packlist.txt
grep -c " dist/" /tmp/packlist.txt     # 注意: 行首是体积, 不是路径
```

## 1. 唯一可靠的判据

**别信命令的输出，信 registry 的 `versions` 表：**

下面用 `X.Y.Z` 代表这次要发的版本，**照抄时换成实际版本号**——写死在这里的版本
过几天就是错的。

```bash
V=X.Y.Z
curl -s "https://registry.npmjs.org/weflow-cli?nocache=$RANDOM" --max-time 30 \
| python -c "
import json,sys,os
d=json.load(sys.stdin)
print('latest:', d['dist-tags']['latest'])
print('目标版本存在:', os.environ['V'] in d['versions'])" V="$V"
```

- `目标版本存在: True` → **发布成功**，剩下只是传播
- `False` → 没发出去，看第 2 节

`npm view` 会读到客户端缓存，`--prefer-online` 或上面的 `nocache` 才准。

## 2. 症状 → 含义 → 动作

| 现象 | 含义 | 动作 |
| --- | --- | --- |
| `+ weflow-cli@X.Y.Z` | 已被接受 | 继续，等传播 |
| `being processed and may take a few minutes` | 正常提示 | 等，别重发 |
| `npm view` 仍是旧版本 | CDN 传播中 | **不是失败**，等 2–5 分钟 |
| 重发报 `409 Conflict - Cannot publish over previously staged version` | **已经发布成功了** | 别再发，去等传播 |
| tarball `404`（`/-/weflow-cli-X.Y.Z.tgz`） | 元数据已发布，tarball 还在传播 | 等，不是失败 |
| `install` 报 `ETARGET No matching version` | 客户端缓存了旧 packument | 加 `--prefer-online` 重试 |
| `install` 报 `404` | 元数据在、tarball 未到 | 等传播 |
| `403 ... bypass 2fa enabled is required` | token 没勾 Bypass 2FA | 重新生成 token（见第 3 节） |
| `E404` 发布时 | 包名或权限问题 | 查 `npm whoami` |

> **404 / 409 / ETARGET 在发布后的几分钟内都是传播现象，不是错误。**
> 唯一例外：`403` 和发布时的 `E404`。

### 实测：`409 ... previously staged version` 出现时，发布其实已经成功（2026-11-05）

这条单独写出来是因为**它连续误判了三次**（1.21.8 / 1.21.9 / 1.21.10），
每次都以为「发布失败、需要人工批准」，实际都是**几分钟后自己上线**：

```
20:19  npm publish           → 409 Cannot publish over previously staged version "1.21.10"
20:25  registry 查 1.21.10   → 404（此时看起来确实像失败）
20:32  收到 npm 邮件          → "Successfully published weflow-cli@1.21.10"
20:39  registry 再查         → HTTP 200，dist-tags.latest = 1.21.10
```

结论（给未来的自己）：

- 看到 409 staged：**不要重发**，也不要向用户要验证码 / 让用户去点邮件批准——
  这个账号的发布本来就会自动完成，只需要等（实测 5–15 分钟）。
- 判据是**两件事同时成立**才算成功：registry 上 `GET /weflow-cli/<version>` 返回 200，
  且 `dist-tags.latest` 指向它。`npm view` 命中的可能是本地缓存，不可靠。
- 等待期间该干别的：CI、文档、下一件事。不要在这个点上反复轮询或打扰用户。

### 再实测一次：包大时窗口会明显变长（1.25.0，2026-12-03）

同一套流程，这次是 **747 个文件 / 14.1 MB** 的包：

```
19:00:57  npm publish        → PUT 202（上传本身花了 30.4 s）
19:11:46  重发               → 409 previously staged version "1.25.0"
19:25      registry 查       → 仍然 404（此时 npm status 显示 All Systems Operational）
```

比上面那次（5–15 分钟）长。记下来是为了下次不被"已经半小时了"吓到：
**202 之后的等待时间与包体量相关**，判据不变（200 + dist-tags 指向它），期间不要重发。



## 2.5 发布当天网络会抖：两个源分开等，推送用后台重试

2026-12-03 发 1.26.0 时实测到的三件事，都会让人误判成"发布失败"：

1. **npm 与 GitHub 是两条独立的路。** npm 发布返回 202 后可能几十分钟才上架，
   期间 `registry.npmjs.org/weflow-cli/<version>` 一直 404；而 GitHub 可能同时在抽风。
   两者互不影响，不要因为一边慢就重发另一边。
2. **GitHub 的三种连接各有脾气。** 那天 `git@github.com:22` 直接超时；改走
   `https://x-access-token:<gh auth token>@github.com/...` 时通时 reset；
   `gh` 自己的 Go 客户端连 `api.github.com` 报 `TLS handshake timeout`，
   同一时刻 `curl` 打 REST 却成功（本次那条 issue 评论就是 curl 发出去的）。
   **判据是"这次连接通不通"，不是"工具坏了"。**
3. **不要手动反复轮询。** 用后台作业：一个每 60 秒重试 push（成功后顺手推 tag），
   一个每 90 秒查 registry、上架即触发 `npmmirror` 同步。人去看别的，作业写日志。

```powershell
# push 重试（后台）
for ($i=1; $i -le 20; $i++) {
  git push "https://x-access-token:$token@github.com/<owner>/<repo>.git" master
  if ($LASTEXITCODE -eq 0) { git push "https://x-access-token:$token@github.com/<owner>/<repo>.git" vX.Y.Z; break }
  Start-Sleep -Seconds 60
}
# registry 监视（后台）：200 就 PUT 一次 syncs
```

注意：后台 push 推的是**作业运行时**的 HEAD。如果在它成功之后又提交了东西，
要再推一次——别以为"推送成功"是永久的。

## 2.6 预发布：给下游先试一版

想让下游（MCP 客户端、子进程封装）先试还没正式发的东西，用 `next` 标签，**不动 `latest`**：

```bash
npm run release:next      # 版本号 1.29.0 → 1.29.0-next.0，发布到 next 标签
npm view weflow-cli dist-tags   # latest 应仍是正式版，next 指向预发布
```

下游这样装：

```bash
npm i -g weflow-cli@next
```

注意事项：

- 预发布版本**不进 `latest`**，没装 `@next` 的人不受影响；
- 预发布不写 CHANGELOG 的正式版本段（写进 Unreleased 即可）；
- 正式发布时把 `version` 改回正式号再 `npm publish`，`latest` 才会前进。

## 3. 凭据自检

不打印 token 本身：

```bash
npm whoami --registry=https://registry.npmjs.org

TOKEN=$(sed -n 's/.*_authToken=//p' ~/.npmrc | tr -d '\r\n')
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://registry.npmjs.org/-/npm/v1/tokens" --max-time 30 \
| python -c "
import json,sys
for t in (json.load(sys.stdin).get('objects') or []):
    print(t.get('tokenId','')[:12], 'bypass_2fa=', t.get('bypass2fa'), 'created=', t.get('created'))"
```

`bypass_2fa` 必须是 `True`，否则发布会要 OTP。

## 4. 触发国内镜像同步

```bash
curl -s -X PUT "https://registry.npmmirror.com/-/package/weflow-cli/syncs" --max-time 40
```

`{"ok":true,...,"state":"waiting"}` 即受理，**约 5 分钟**生效。

两个源不一致时，先怀疑镜像同步，不要怀疑包：

```bash
npm view weflow-cli version --registry=https://registry.npmjs.org
npm view weflow-cli version --registry=https://registry.npmmirror.com
```

## 5. 装一份下来验（最终确认）

```bash
mkdir -p /tmp/verify && cd /tmp/verify && npm init -y >/dev/null
npm install weflow-cli@X.Y.Z --registry=https://registry.npmjs.org --prefer-online --no-audit --no-fund
node -e "console.log(require('./node_modules/weflow-cli/package.json').version)"
```

装不上但第 1 节显示版本存在 → 就是 tarball 传播中，等。

## 6. 打包安全检查（发布前，不能跳）

```bash
npm pack --dry-run 2>&1 | grep "npm notice [0-9]" > /tmp/packlist.txt
grep -E "output/|models/|node_modules|\.env|\.db$|\.dat$|_env\.json|secret|credential|\.key$|\.pem$" /tmp/packlist.txt
```

**这条必须没有输出。** 有输出就停下查。

再确认新增文件确实**在**包里（`files` 白名单按目录配，容易漏）：

```bash
for f in scripts/health_check.py docs/llms.txt cli.cjs dist/bin/weflow-cli.js resources/panel/index.html; do
  grep -qF "$f" /tmp/packlist.txt && echo "✓ $f" || echo "✗ 缺失 $f"
done
```

再确认主包没把源码与平台原生库带回去（应当无输出）：

```bash
grep -E "^[^ ]+ (src/|bin/|mcp-server/|resources/wcdb/)|dist/.*\.(map|d\.ts)$" /tmp/packlist.txt
```

平台包单独验：`cd packages/wcdb-win32-x64 && npm pack --dry-run`，应只含 `resources/wcdb/**`、`README.md`、`LICENSE`。

## 已知坑

- **`bin` 会被 npm 改写**：`"bin": {"weflow-cli": "./cli.cjs"}` 发布时报
  `script name cli.cjs was invalid and removed`，同时 `repository.url` 被规范化。
  是 warning，不影响发布结果，但要知道它每次都出现，不是本次引入的问题。
- **`.gitignore` 里 `*.md` 默认忽略、逐个放行**：新增文档必须同时加
  `!docs/<名字>.md`，否则 `git add` 会被挡。
