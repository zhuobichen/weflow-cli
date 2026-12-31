# 数据读取、导出、媒体与知识库

> 由根目录 [OPERATIONS.md](../../OPERATIONS.md) 按场景分卷；本卷内容自原手册迁出（命令保持原样）。遇到问题先跑 `weflow-cli check --report`；总导航见 [OPERATIONS.md](../../OPERATIONS.md)。

## 3. 数据读取验证

```powershell
weflow-cli config show
weflow-cli sessions -n 10
weflow-cli contacts -k "关键词"
weflow-cli contact-schema -n 3                 # 读群 ext_buffer 里**已验证**的字段（成员/status/inviter）
weflow-cli contact-schema --contacts -n 5      # 改看联系人：地区码 / 服务类型 / 资料更新时间（#4/#9 是账号资料文本，不打印）
weflow-cli messages "联系人A" -n 10
```

看到 `WCDB 初始化失败: -1006` 时，先不要反复登录或删除全部配置。先运行 `check`，确认 Python、数据路径和 NT 数据库状态；然后检查 `config show` 是否只显示“已设置”，不要把密钥复制到 Issue 或日志中。若配置失效，再按第二节执行 `init --refresh`。

### 关键词检索（`search-messages`）

```powershell
weflow-cli search-messages -q "研究生准入"                 # 全部会话、默认 20 条
weflow-cli search-messages -q "部署 上线" --since 30d       # 多词是 OR，限最近 30 天
weflow-cli search-messages -q "合同" --scope chatroom       # 只看群聊（private / official 同理）
weflow-cli search-messages -q "会议" --talker "环境学院"   # 只在名字含"环境学院"的会话里找
weflow-cli search-messages -q "合同" --with-text            # 带正文（每条 ≤1500 字）
weflow-cli search-messages -q "报表" --with-media           # 标出是图片/文件/语音
weflow-cli search-messages -q "纪要" --expand-forward       # 合并转发展开成条目
weflow-cli search-messages -q "PhD Student" --all   # 所有词都要命中（默认是任一）
weflow-cli search-messages -q "会议 招聘" --sort relevance # 按命中词数排，而不是时间
```

数据来自微信自带的 **明文全文索引**（`message_fts.db`），不解密消息分片，本机实测
4 张分表约 **140–210 ms**；`--with-media` / `--expand-forward` 才会按需打开对应分片。

**覆盖范围**：微信的索引不收录纯媒体消息（图片/语音/视频/文件内容），本机实测
**74,580 / 100,763 = 74.0%**。要覆盖到 100%，建一次本地补充索引：

```powershell
weflow-cli search-messages --build-index        # 首次约 1-2 秒；按消息库变更自动重建
weflow-cli search-messages --index-status      # 看条数与是否过期
```

建完后检索会把两边命中合并去重，`coverage` 变成 100%，**按文件名找文件**（如
`-q "行测-试卷"`）也能命中了。索引存在 `~/.weflow-cli/search-index.db`（本机明文
SQLite，只存可检索文本与类型，不存图片/二进制）；删掉它即回到"只有微信 FTS"的状态。

**注意**：每次检索都会在输出里带一行 `索引覆盖 …`；`--json` 里是
`coverage` 字段。**零命中时也会带**，并写明「未命中不能证明这件事没有发生」——
覆盖率是全库索引的比例，不是本次查询的召回率；拿不到覆盖统计时显示「覆盖未知」。
要按文件名找文件，命中靠的是消息里带的文件名文本，不是文件内容。

两条边界：

- **纯本地、不出网**。同义改写查不到是设计如此（只做字面匹配）；要"按意思找"用助手里的
  `search_chats`（会让判断模型挑词）或 `search_semantic`（需要索引）
- **图片只报类型**，不回传二进制；要取图用 `export` 或 `media`

## 4. 导出聊天记录

```powershell
weflow-cli export "联系人A" html --output ./output
weflow-cli export "联系人A" json --output ./output
```

支持 `json`、`txt`、`html`、`md` 和 `excel` 五种。**媒体匹配只做一遍**：`md` 导出是那个"抽取者"——
图片落盘到 `<输出>/<会话>_assets/`、**文档本体按原名与扩展名拷进 `<会话>_assets/files/`**，同时写一份
`manifest.json`；随后在同一输出目录里导出 `json`/`txt`/`excel`，它们会**自动**带上同样的路径（`json`
每条多 `media`，文档还多 `mediaKind`/`mediaName`；`txt` 里是 `[图片: <相对路径>]` / `[文件: 名字 (路径)]`；
`excel` 多一列「媒体」）。**不想分两步就给 `--media`**：`json`/`txt`/`excel` 会先自己抽一次（同一份清单，
且**吃同一个 `--limit`/`--date`**），命令只有一条：
`weflow-cli export "某人" json --media`。没跑过 `md` 导出也没给 `--media` 时，这三种格式与从前一致
（图片位置是 `[图片]` 这样的占位）。清单的键是 `local_id:create_time` —— **`local_id` 会在分片之间重复**（同一会话
的表可能存在于多个分片、各片自己编号），只按它会引用到别的消息的图。清单 schema 是 `weflow-media-manifest/v2`
（值是带 `kind` 的对象）；磁盘上留着的 v1（裸字符串）仍读得出来，升级不必重跑导出。

**文档本体是纯拷贝，不重编码、不改名**（只清洗文件名里的非法字符）。消息里只有名字与 md5，文件在账号目录的
`msg/file/YYYY-MM/` 下，按 `(归一化名, 字节数)` 对上，同名多份时用 md5 定。本机实测 1,855 条文件消息里
**1,643 条对得上（88.6%）**，其余 212 条本地确实没有那份文件（没下载过或已清理）—— 这些消息仍是
`[文件] 名字` 的标签，不清单里凑数、也不猜。导出的计数里 `exported` 是"这份文档在 assets 里"，
`written`（清单里叫 `documents.copied`）才是"这次新拷了几个"，别把后者当成前者的成绩。
另外 `--media` 配 `html` 不生效（HTML 不写文档本体），CLI 会提示一句而不是静默忽略。

**语音原音频也随 `--media` 导出（SILK→WAV）**。语音在 `media_*.db` 里是 SILK v3，浏览器与 ffmpeg 都播不了，
所以导出把它解码成 16kHz 单声道 WAV（`pilk`，与转写 pass 同款解码器）落到 `<会话>_assets/voice_<id>_<hash>.wav`——
WAV 浏览器原生可播。`md` 写成指向 wav 的链接（文字"语音原音频"），`json` 该条带 `mediaKind:'voice'`，清单顶部多
`voice{written,decoded,unavailable}` 计数；没下载过/解不出的语音如实计 `unavailable`，不静默当成"没有语音"。
转写（文字）仍是另一条独立可续跑的 pass（`wechat_voice`/`voice_transcribe`），与原音频导出互不依赖。

### 打成一个 ZIP（可加密）

```bash
weflow-cli export "联系人A" html --zip
weflow-cli export "联系人A" html --zip --password "你的口令"
```

**只打包本次产物**：导出文件 + 它的 `<会话>_assets/` + 媒体报告。输出目录里以前导的其它会话不会被带进去。

带 `--password` 时用 **WinZip AES-256**（需要 `pip install pyzipper`）；没装会**明确报错**，不会静默打成明文——那比不加密更糟。加密包用 7-Zip / WinRAR / Bandizip 输口令即可打开。

### 批量导出

```bash
weflow-cli export-batch html --batch 1,2,5           # 按序号
weflow-cli export-batch html --batch "联系人A,群B"    # 按昵称/备注/wxid
weflow-cli export-batch md --all --max 20            # 全部会话（有上限）
weflow-cli export-batch html --batch 1,2 --zip --password "口令"
```

- **失败隔离**：某个会话解析不了或导出失败，只记一条失败，后面的照常跑
- **退出码**：全部失败才 `1`；部分成功是 `0`，失败项在汇总里逐条列出
- `--zip` 是**每个会话各打一个包**（不是合成一个大包）；`--json` 时 stdout 只有汇总 JSON，进度走 stderr

### 表情包导出

```bash
weflow-cli emoji export -o ./output/emoji
```

导出**收藏表情**与**专辑表情本体**，输出 `index.html`（离线浏览）与 `manifest.json`（清单+说明）。

- 需要**管理员终端**：4.x 把表情密钥的 seed 放在微信进程内存里，导出时要扫一次（`pymem`）
- 查不到 seed、或某个专辑本地没有整包文件时，该专辑状态标 `unavailable` 并在 `manifest.json` 写原因，**不会产出空目录或 `.bin` 垃圾**

### 朋友圈归档

```bash
weflow-cli sns export -o ./output/sns
weflow-cli sns export -o ./output/sns --since 2026-01-01 --until 2026-06-30
weflow-cli sns export -o ./output/sns -n 100
```

输出 `index.html`（离线时间线）、`posts.json`（结构化）、`manifest.json`（统计与说明）。

**这一版只归档文字与媒体地址，不塞本地缓存图**。原因分两层，都实测过：

1. 动态里的媒体只有远程 URL，没有本地 md5 字段；缓存文件名虽是 32 位十六进制，
   但 `md5(url)`、`md5(去 query)`、`md5(路径)` 三种推导命中率都是 **0/141**，
   且 `SnsTimeLine.content` 里的 1477 个十六进制值与 1644 个缓存文件名**交集为 0**。
2. 缓存文件本身是 **V2 加密**（头 `\x07\x08V2`）——用已有的 V2 解码器能还原成 JPEG，
   但"能解"不等于"知道属于哪条动态"。

错配的图比没有图更糟，所以媒体只列地址并标注可能过期。
- 说明文字取本机数据库里的标题；未缓存的表情（微信里没点开过）不会凭空出现

md 里指向文档的链接**把路径里的空格、括号等字符做了百分号编码**（如 `报告%282%29.pdf`），链接文字仍是原名。
这不是洁癖：文档名里带半角括号时（`报告(2).pdf` 这种），链接目标会被任何 markdown 渲染器在**第一个 `)`
处截断**，点开是空的（2026-10-13 重导时实测到；同一批里还有一份超长标题被 80 字符上限连 `.pdf` 一起截掉，
落成一个没有扩展名的文件——那条也修了）。

**HTML 导出（含 `--full-images`）不写文件本体**：HTML 的用法是"单文件可分享"，把几 MB 的 PDF 内嵌成
base64 既没人打得开、也把网页撑大。要在文件本体上要文档，用 `md` 或 `json|txt|excel --media`。
（`--media` 会把文档拷进输出目录，几百份的时代价几十到几百 MB，先看一眼 `msg/file` 的规模再按整段历史跑。）

**动图（GIF）会照原样带出来**：落盘的文件名按**字节**定扩展名（`.gif`/`.png`/`.jpg`/`.webp`），内容不动 ——
实测一段真实会话里 556 张图有 87 个是 GIF（带动画扩展的 84 个），markdown 里就是 `.gif`、HTML 里是
`data:image/gif`。`--full-images` 那档也**不会**把动画 GIF 压成静态图（`wechat_image.shrink` 对动画 GIF
直接原样穿过，理由写在它的注释里：PIL 只解第一帧，重编码会把"发的人看到在动"变成一张静止图）。

HTML 导出会尽力匹配本地图片、表情、公众号卡片和其他媒体（内嵌，单文件可分享，并给出一份媒体覆盖报告）；
匹配不到时应显示类型或占位信息，不应从其他会话猜图。`.pdf`/`.docx` 这类文件消息在 HTML 里是一张标题卡片
（HTML 刻意不嵌文件本体，理由见上一段）；文件本体走 `md` 或 `--media`。跨分片数据尤其要保留
原始导出和完整上下文，导出后请人工抽查发送者、时间和媒体对应关系。

### 导出耗时与远程媒体

HTML 导出的时间几乎全部花在远程媒体上（公众号封面、B 站封面、表情 CDN）。这些结果按 URL 缓存在输出目录的 `.cover-cache/`，**成功和失败都会记**——多数是已失效的微信 CDN 链接，不记负结果的话每次重导都要把几百次请求重跑一遍。因此：

- 同一会话的**重复导出接近瞬时**（实测 1614 条约 2 秒）；首次导出才是真正要付网络成本的。
- 首次导出会先做一遍**只记录 URL、不联网**的扫描，再用 24 线程并发取回，最后用热缓存正式生成。逐条串行取回会慢一个数量级。
- `.cover-cache/` 可以随时删除，删了只会退回「首次导出」的耗时，不会影响产出内容。
- 默认嵌入的是微信缓存里的**缩略图**；加 `--full-images` 会改用**原图作为来源**（原图常有 5–24MB、3000+px，
  `wechat_image.shrink` 处理它们要数分钟）。**两档嵌入前都会按上限缩放**，所以导出物体积不会因为这一档变成几百 MB
  ——2026-10-13 实测同一会话两档：HTML 体积 2.0 MB vs 1.5 MB、图片像素分布基本一致（`--full-images` 让 4 张的来源
  从缓存缩略图换成了原图 ⇒ 720px 的那批从 10 张变成 14 张）。它的价值在**那几张缩略图本来就小**的会话上。

### 图片显示为 `[图片]`、群聊看不出谁在说话

导出会同时合并两个索引：**会话缓存**（`cache/YYYY-MM/Message/<会话md5>/`，只有最近几个月）和**账号媒体索引**（`msg/attach/<会话md5>/`，历史图片都在这里）。只有前者时，去年的群图片命中率是 0，全部退化成光秃秃的 `[图片]`。

群聊的发言人从联系人库解析：**备注 > 昵称 > 别名**。都取不到时显示 wxid 本身——它仍能区分是谁，比留空或写群名有用。

以下情况是**数据本身不在本机**，改代码也解决不了，导出会如实标注而不是猜：

- 视频显示为 `[视频 10″]` 而没有封面图。微信只在视频被完整下载过之后才在本地留下封面（`msg/video/<月份>/<md5>_thumb.jpg`）；没下载过就没有，而 `cdnthumburl` 是加密标识、不是能直接下载的地址，离线拿不到。
- 图片显示为 `[图片]` 且无图：该图片从未在这台设备上下载过。
- `[位置]` 只有地名、没有地图：位置消息本身不携带地图图片。

每次 HTML 导出还会在输出目录里写一份 **`<会话名>_media.json`**，逐项记录每个媒体的状态与原因，不用再靠肉眼比对：

| status | 含义 |
| --- | --- |
| `embedded` | 已内嵌进页面，`mediaKey` 说明按哪个键命中 |
| `cached` | 用了本地缓存 |
| `remote-fetched` | 从网络取回的（封面/链接图） |
| `missing` | 没有可用媒体，`reason` 说明为什么 |
| `unsupported` | 该类型暂不支持（如语音不在媒体索引里） |

`missing` 的常见 reason：`not-in-local-cache`（本机没有）、`no-reliable-identity`（这条消息没有可靠身份可匹配——按 D-014 宁缺毋滥，不会拿相邻消息或裸 localId 去猜）、`budget-exhausted`（本次远程抓取配额用完）、`download-failed`（链接失效）。

### 同步检查点与覆盖范围

`sync` 用重叠时间窗增量读取，并在本机记下覆盖到哪：

```powershell
weflow-cli sync run <会话> --since 2026-09-01   # 首次需要 --since 或 --full
weflow-cli sync run <会话>                      # 之后从上次检查点继续
weflow-cli sync status                          # 不访问数据库，数据库被占用时也能看
weflow-cli sync verify <会话>                   # 重读记录范围并与当前数据比对
```

每次运行都给出 `coverage`：

| coverage | 含义 |
| --- | --- |
| `complete` | 扫到的分片全部打开、打开的都读成功 |
| `unverified` | 有分片**打不开**——读到的部分可信，但那几个分片里有没有本会话消息**无法判断** |
| `partial` | 已打开的分片没能按请求读完、或还有更多未读。**不算成功**，退出码 1，且不推进"上次成功时间" |

看到 `unverified` 时，`sync status` 的 `warnings` 会点名是哪个分片。这通常意味着该分片的密钥没解开——先排查 `init` 是否覆盖了全部分片。

`partial` 的 `warnings` 有三种，都意味着**那个分片的这段范围没读到**，对应处理方式不同：

| 警告 | 含义 | 怎么办 |
| --- | --- | --- |
| `shard-read-failed:<分片>` | 打开成功但读到一半出错 | 数据库可能损坏或被占用；重试，仍失败则视为该分片不可信 |
| `shard-not-read:<分片>:SCHEMA_MISMATCH` | 表里的列没有一个能认出来 | 微信表结构变了，需要更新读库代码；先别把这次同步当完整 |
| `shard-not-read:<分片>:WINDOW_UNAVAILABLE` | 表里没有 `create_time`，时间窗无法表达 | 同上；此时**不会**返回未筛选的行来充数 |

另有一类**不算** partial 的警告：`shard-columns-missing:<分片>:<列名>`——行都读回来了，只是少了某个字段。`coverage` 仍是 `complete`，因为要问的"有没有读全"答案是"读全了"。

**没有"稳定游标"**：`sync` 提供的是重叠窗口 + 本地去重，不是可直接续传的游标（D-027 要求所有后端都支持后才能宣称）。边界消息被重复读取是**预期行为**，会被去重吸收。

## 导出本地缓存的图片与视频（只读，不联网）

```powershell
weflow-cli media-export --dry-run                  # 先看有多少
weflow-cli media-export --since 2026-11            # 只导这个月
weflow-cli media-export --out D:\media             # 指定输出目录
```

输出布局：

```
output/media/images/<YYYY-MM>/<md5>[_t|_h].jpg    # 解密后的图片
output/media/videos/<YYYY-MM>/<md5>.mp4           # 视频（本来就没加密）
```

**它解的是什么**：微信 4.x 把聊天图片存成 `msg/attach/<账号哈希>/<月份>/Img/*.dat`，
格式叫 V2——头 15 字节 + AES-128-ECB 段 + 16 字节分隔符 + 单字节 XOR 段。
密钥不写在任何配置里，但可以**离线推出来**：

```
AES key = MD5(str(UIN) + wxid)[:16] 的 ASCII 字节
XOR key = UIN & 0xFF
UIN     = %APPDATA%\Tencent\xwechat\{net,net_1}\kvcomm\ 下文件名里的数字之一
```

本命令不猜 UIN：把候选全试一遍，用**缩略图解码后是不是图片**当判据（首次运行会打印
`密钥标定: UIN=… wxid=…`）。标定不出来就直接报错退出，不会拿一堆解不开的文件充数。

两个已知边界（会打印 `[WARN]`，不算失败）：

| 情况 | 说明 |
| --- | --- |
| **WxAM 原图** | 解密后魔数是 `wxgf`，里面是 HEVC。**装了 ffmpeg 就能解**（单帧出 `.png`、多帧出 `.gif`）；没有 ffmpeg 时跳过并提示 |
| **V2 布局差异** | 少数 `_h` 文件头里 `xor_size` 与文件长度不符（实测 1 MB 对 1.34 MB），各种切法都拼不回完整图片 |

原图解码要 ffmpeg，按这个顺序找：`--ffmpeg <路径>` > 环境变量 `WEFLOW_FFMPEG` >
与 Python 同目录 > PATH。没有它也不影响缩略图：

```powershell
$env:WEFLOW_FFMPEG = 'D:\ffmpeg\bin\ffmpeg.exe'
weflow-cli media-export --since 2026-11
weflow-cli media-export --no-wxam        # 明确不要原图，只出缩略图
```

**视频不用解密**：`msg/video/<YYYY-MM>/*.mp4` 是明文，直接复制。

> 别把 `output/media` 当备份：它只是把客户端已经缓存在本地的文件换了个可读形态。
> 客户端清理过的（`--missing-only` 能查出来）这里也没有。

## 知识库体检（本地，不联网）

- **断链**：`## 来源` 里指向的卡片没了（卡片删了或改名）——这是**真坏了**；
- **还没建页的相关概念**：`## 相关概念` 里模型提出、但当前 `--limit` 还没轮到建页的——
  这是**扩张候选，不是错误**（实测首次跑：38 个候选、0 个断链）。两类分开报，是为了让你
  还能信任这份报告；混在一起报成"40 条死链"，下次就没人看了；
- **孤儿**：连卡片都没提到过它（卡片链接也算入链，否则每张页都会被误报）；
- **空页**：没有定义或要点——多半是那次模型返回不完整，重跑 `wiki compile` 就好；
- **同名 / 大小写同名**：同一个名字有多张页，或名字只差大小写——Windows 上后者是同一个文件；
- **退化字段**：整列几乎同一个值（实测 `topic: AI` 占 18,474/22,374 页）——那个字段等于没携带
  信息，**别照着信**；
- **同一个节点的不同写法**（2026-09-28 起）：规范化之后同名，也就是只差空格/连字符/大小写/
  英文复数尾。判据与 `wiki compile --merge-duplicates` 是**同一份实现**（`_utils.normalize_concept_name`），
  所以这份名单是**可以直接执行的**。22,374 张页时实测 314 组；同日按这份名单合并掉 **341 张页**
  （文章线 338、聊天线 3），现在剩 **0 组**。合并后 `wiki lint` 的断链仍是 0——`aliases` 把指向
  旧名字的链接全接住了。**按目录跑**（两个目录是两个知识库），跨线同名由下一节报；
- **一个名字是另一个加了限定**（同日新增）：实测 378 组，**这条是线索不是结论**——人工抽样大约
  一半是真重复（`Agent Harness` / `Agent Harness研讨会`），另一半是"主概念 vs 它的子话题"
  （`国家自然科学基金` / `国家自然科学基金申请书`），那些**不该合并**。判据里专门挡了"枢纽"
  （短名字已被 ≥5 个别名包含，如 `agent` 被 731 个名字包含），但挡不干净，删哪张由人定。

  这两档取代了旧的"标题高度相似"判据：那条（公共子串 ≥5 字且占较短标题 ≥40%）在 5,062 张页
  时合理，到 22,374 张页时报出 **424,697 组**、完全失去分辨力。换判据的实测记录在
  `near_duplicate_titles` 的 docstring 里（包括被否掉的另外两个方向）。

**两条线都是默认增量**：`article-notes` 只处理还没卡的（原笔记改了才重做，`--refresh` 强制重做），
`chat-notes` 的卡是滚动快照（本来就该覆盖）。所以"补新的"不会把旧的再问一遍。

### 检索与重排

```powershell
weflow-cli search "PM2.5 对植物用水效率的影响"
weflow-cli search "..." --no-rerank     # 只按向量/关键词相似度，不调决策模型
weflow-cli search "HYSPLIT 后向轨迹" --no-hybrid   # 只按向量排（默认融合本地关键词名次，见下）
weflow-cli search "暗访" --from 红星新闻        # 只查这个公众号（属性筛，不走语义）
weflow-cli search "项目排期" --line chat   # 只看聊天那条线
weflow-cli search "..." --line all         # 两条线一起（默认只搜文章线）
```

**`--line wiki|chat|all` 四处都有**（`search` 语义检索、`chat` RAG、`vault search`、`vault rag`），
助手的 `search_semantic` / `search_knowledge` 也有同名参数。两条知识库分开之后，**默认只搜
文章线**，要把聊天那条也搜上就显式给 `all`。输出里每一处都会写明这一趟搜的是哪条线，空了
还会说清"是没命中还是这条线在索引里根本没有记录"——不写的话，"这条线里没有"会被读成
"整个知识库里没有"。

检索分两段：第一段算相似度取回 20 条候选，第二段用**一次**决策请求给每条候选问一个
"是否真的回答了这个问题"，按概率重排后返回 `--top-k` 条（默认 10）。第二段约 1 秒，
与候选数基本无关。`--line` 的过滤发生在**取候选之前**（不是取完再筛），所以不会出现
"要 10 条只回 3 条"或者"另一条线的结果混进来还标着本线的名字"。

- 返回里 `score` 仍是相似度（含义没变），重排的分数在 `rerankScore`。
- **返回里的 `vector` 字段告诉你这次到底走没走向量**：`{"used": true/false, "fallback": null/<原因>}`。
  另有可选的顶层 `meta`（WP5，纯增量）：`{vectorUsed, reranked, degraded, degradeReason}`——`vectorUsed` 表示这次真的走向量，`reranked` 表示重排确实成功（不是只尝试过），`degraded` 为任一降级时为真，`degradeReason` 给出原因（无降级时为 `null`）。既有 `vector` / `rerank` / `results` 字段与排序不变；向量索引冷查询改用只读 `mmap`，返回后释放文件句柄。
  `used: false` 时 `fallback` 会写明原因（embedding 上游失败 / numpy 不可用 / embedding 为空或全零…）——
  这条以前没有，于是"只搜到关键词结果"和"关键词结果就长这样"在输出里一模一样。
  `hybrid` 的含义**没变**（"融合开关是开的"），两者要一起读。
- 没配 `typesafeApiKey`、连接失败或服务过载（529）时，**原序返回并打一行 WARN**，
  检索本身不会因此失败。瞬时错误会自动重试最多 2 次。
- **本机实测重排是不生效的**（2026-10-15）：Typesafe 返回 `HTTP 451: not available in your region`，
  所以顺序就是裸相似度，等同 `--no-rerank`。而这行 WARN 只有**直接跑 Python 脚本**时看得见——CLI 没转发
  子进程的 stderr，`search` 看起来一切正常。这是已知缺口，别把"没报错"读成"重排过了"。
- 想确认重排有没有帮上忙：同一个查询跑一次带重排、一次 `--no-rerank` 对比顺序即可。
- **重排现在是真在工作**（2026-10-15 起）：先试 Jev/Typesafe 契约，失败或不可用就退到**配置里的对话模型**
  （本机能连上的那个）。两段都失败就保持原序，并把 `provider` / `degraded` / `error` / `scored` 写进 JSON 的
  `rerank` 字段 —— 别把"没重排"读成"重排过了"。送进模型前会先**清洗段落**（去加粗标记、公众号套话、署名行、
  图片与链接语法），因为摘录只有 300 字。
- **代价**：每次检索多一次模型调用（池 100 时约 20k tokens，**约 9 秒**、约 ¥0.01）；`search`、助手的
  `search_semantic`、MCP 的 `search_knowledge`、`chat` 共享同一条路，所以一起受影响。
  **这 9 秒不要省**——它是全流程最大的质量杠杆。实测（2026-10-18，同 40 题同种子）：

  | 重排 | hit@1 | recall@5 | recall@10 | MRR | nDCG |
  | --- | --- | --- | --- | --- | --- |
  | 关 | 0.550 | 0.650 | 0.750 | 0.594 | 0.630 |
  | **池 20** | 0.675 | 0.800 | 0.825 | 0.733 | 0.756 |
  | **池 100（默认）** | **0.825** | **0.925** | **0.950** | **0.863** | **0.884** |

  ⇒ **池子从 100 降到 20 会掉一大截**（hit@1 −0.15），拿它换速度不划算（D-123）。
  离线批处理或赶时间时手动 `--rerank-pool 20` 可以，默认别改。
- **默认会融合一次本地关键词名次**（门控 BM25 + RRF，2026-10-15 起；`--no-hybrid` 关掉）。它解决的是一种具体的失效：问句里
  最稀有的那个词被出现最多的词带走 —— 实测「卫星遥感反演气溶胶光学厚度」在纯向量下把"基于遥感的 PM2.5 反演"
  排到第 3，开了它到第 2。但它在**另外 4 条实测问句上都不优于纯向量**（「有没有讲遥感…」被挤出前五、
  「后向轨迹 HYSPLIT 怎么用」被"怎么用"这类虚词带偏），所以默认不关它是不划算的：**问句里确实有稀有词时才开**。
  两点要知道：关键词侧全本地、不联网、不花钱（16k 条约 31 ms）；开了之后 `score`（余弦）可能不再单调，
  顺序来自融合名次而不是分数。

- **重排看多少条候选：`--rerank-pool`（默认 100）**。这是 2026-10-16 量出来的**最大杠杆**：重排只能重排
  它拿到的候选，池子 20 时正确答案只要在融合排名 21 名以外就永远进不来。同一批 40 题：池子 20 → 100 让
  **recall@10 0.82 → 0.95、MRR@10 0.72 → 0.80、最弱的"碎片/文章"格 0.70 → 1.00**；100 → 200 只剩噪声级增益。
  代价是每次重排的提示从约 2.5k tokens 涨到约 20k（≈ ¥0.01/次 + 几秒）；嫌贵就 `--rerank-pool 20`，
  这比整个 `--no-rerank` 温和。
- **同文本转载默认折叠**：同一篇文章被几个号转发时，结果里只出现一次（`duplicateCount` 告诉你有几个号发过）。
  实测 20 条问句的 top-5 里 7% 是这类重复（"环境监测新规"那类通稿能一次占掉 4 个名额）。`--no-dedup` 关掉。
  它**只改展示、不改排序**（不影响 recall 指标），也不需要在建索引时去重 —— 索引侧去重会破坏 `--from <公众号>`。
- **要正文就加 `--with-text`**：默认返回的是"用来匹配的摘录"（标题 + 前 500 字），不是内容。加上它，每条会多给
  `fullText`（能读的正文：去标记/图片语法/公众号套话，保留段落）、`sourceFile`（本地日报 md 路径）、`url`（原文链接）。
  正文本地就有两处、**取更长的那份**：日报 md，以及正文缓存 `output/.cache/fetch/`（回填/日报抓来的完整正文）。
  聊天记录里索引那段**本来就是消息全文**。`--with-text 2000` 可限每条字数（默认 4000）；读不到的会留 `None`
  并保留 `sourceFile`，不会假装成"这篇没正文"。常用组合：`search "…" --top-k 3 --with-text`。
- **正文太薄就按 url 抓：`--fetch-missing [N]`**（默认关；不写字数时最多抓 3 条）。判据是"本地正文短于 300 字
  且记录里有 `url`"，抓到的写回 `fullText` 并标 `fetchedFromUrl`；它**复用日报的同一份缓存**
  （`output/.cache/fetch/`，只缓存成功），所以抓过的日报重跑直接命中。实测：某条 201 字的"好文回顾"→ 965 字
  （完整摘要与结论），而同一趟里本地已 3,020 字的那条**没有被碰**（只抓薄的）。
  与日报的 8–12 秒批量节流不同：那是几百篇的礼貌，这是几条的按需 —— 这个差异是刻意的。
- **`--mmr` 压近似邻居（默认关，2026-10-16 量过）**：把最终结果按 MMR（λ=0.7，照 WeKnora）去冗余，
  压掉"讲同一件事"的近似条目。它确实让结果更不重复（top-10 两两余弦 0.627 → 0.559），但**判官口径下的准确率
  掉了**（严格相关 40% → 30%，宽松 68% → 64%），recall@5 也掉 0.03 —— 因为这份语料里的"重复"多是
  **多个号转载同一件事**，MMR 把有用的重复一起删了。所以默认关；要"同一件事只留一条"用默认的
  **同文本折叠**（免费、不损信息），别用 MMR。
### 决策模型走哪条通路（地区限制 + OpenRouter）

判断这一层（日报的主题/相关度、检索重排、欠话台账、草稿回复、路由选词）用的是**同一个**客户端，
所以它换通路是**一处开关替掉整层**：

```powershell
weflow-cli config show                                     # 看当前值（没有 config get，是 show）
weflow-cli config set judgeProvider chat                   # 国内对话模型（推荐，见下）
weflow-cli config set judgeProvider openrouter             # 或走 OpenRouter
weflow-cli config set openrouterJudgeModel typesafe/jev-router   # 默认就是这个
# key 用 set-env 设，别让密钥出现在命令参数里：
$env:OPENROUTER_KEY = '<key>'; weflow-cli config set-env openrouterApiKey OPENROUTER_KEY
```

**推荐 `judgeProvider=chat`**：它复用配置里**已有的**对话模型（`aiBaseUrl` 中转站 / `aiModel` / `deepseekApiKey`），
所以不需要新厂商、新 key，一句话就打开。**"已有的"到底指谁看 `aiEngine`**：

| `aiEngine` | `judgeProvider=chat` 往哪发 |
| --- | --- |
| `deepseek`（默认）/ 未配置 | `aiBaseUrl` 中转站，没配就直连 DeepSeek |
| `local` / `ollama` | 本机检测到的本地服务（Ollama / LM Studio 等），`provider=chat-local` |
| `local` 但没检测到服务 | **不发**，只打 WARN，这批判断走 LLM 路径（**不会退回云端**） |
| `claude` | 明确拒绝；要云端判断请改 `judgeProvider=openrouter` |

本地引擎分支有单测（假引擎验分派与契约），**没有**对真实 Ollama/LM Studio 跑过端到端（D-124）。

本机实测（2026-10-17，同一篇真实文章）：

| 模型 | 延迟 | 契约 | relevance / 收录概率 |
| --- | --- | --- | --- |
| **`deepseek-chat`** | **1.0 s** | ✅ 通过 | 1 / 0.15 —— 成本量级 **¥1/天**（500 篇） |
| `deepseek-reasoner` | 7.2 s | ✅ 通过 | 1 / 0.05 |
| `qwen-plus`（百炼） | 2.3 s | ✅ 通过 | **2 / 0.85** |
| `qwen-turbo` | — | HTTP 429（账号速率限制） | — |

⚠️ **契约一致不等于判断一致**：同一篇文章 `deepseek-chat` 与 `qwen-plus` 给的相关度与收录概率
差得很远（0.15 vs 0.85），而下游阈值是对着 Jev 拍的。所以换判断器要当成**换了一把尺子**：
`relevanceScore` / `includeScore` 与 `usage.model` 都落盘，就是为了这种时候能看出"是谁判的"。

⚠️ **地区限制是「按模型」的，不是「按网站」的 —— 这是 2026-10-17 在本机实测的**：

| 目标 | 结果 |
| --- | --- |
| `api.typesafe.ai`（原生 Jev） | **HTTP 451** "not available in your region" —— 本机一直是死的 |
| `typesafe/jev-router`（OpenRouter 上同一个模型） | ✅ 通 |
| `:free` 结尾的免费模型 | ✅ 通（零成本；免费额度 **50 次/天**，一天 500 篇只够约 10%） |
| `openai/gpt-4o-mini` 等付费通用模型 | **HTTP 403** "This model is not available in your region." |

所以**换模型必须在本机重测一次**（`python scripts/jev_probe.py --limit 1 --yes` 或任何一次真实调用），
不能假定"能调一个就能调所有"。

**代价（实测，不是估算）**：一篇真实文章 + 4 个候选主题的一次调用花 **$0.014**（当时路由到 `x-ai/grok-4.7`），
其中推理 token 1535。**路由到谁每次都可能不同**（另一次是 `z-ai/glm-5.3-flash`），所以要按最坏估：
**一天 500 篇 ≈ $7/天**。`max_tokens` 管不住这个成本。想压价只有两条路：换更便宜的模型，或只对一部分文章用。

**四种失败要分开读**（它们的处置完全不同）：

| 报错 | 含义 | 怎么办 |
| --- | --- | --- |
| 402 额度不足 | OpenRouter 按 `max_tokens × 单价` 预检，余额不够就拒 | 充值，或换免费模型 |
| 403 + "region" | 这个模型在本地区不可用 | **换模型**（换 key 没用） |
| 401 鉴权被拒 | key 不对/过期 | 换 key |
| 空正文（`content` 为空） | 推理 token 吃光了预算 | 调大 `OPENROUTER_MAX_TOKENS` |

**不许从这条路推断"与原生判断一致"**：原生在本机调不通，**没法对拍**。能声明的只有
"契约成立（过了仓库自己的 `_check_choice`）、分数落盘、成本可查"。

> 旁注：曾有一封自称来自 `nace.ai`、送 $25 额度、推销"最快的决策模型 Drex"的邮件。
> 实测：OpenRouter 的 **466 个模型里没有** `drex` / `nace`，那个 key 的账号 `total_credits` 是 **0**。
> 这类邮件的价值判断别靠邮件本身。

#### 原样定位：`search --phrase`（哪个号在哪天原样写过这句话）

上面那条路（向量 + BM25 + 重排）回答的是"**意思上**最像的是哪几篇"。它答不了另一种问句：
**哪篇里原样写过这个名字 / 这句话**——专有名词、代码名（`std::vector`）、政策原文、引文核对。

```powershell
weflow-cli search-index --phrase              # 建/重建短语索引（本地，不联网、不花钱）
weflow-cli search "沙箱逃逸" --phrase          # 原样定位；不需要 --yes
weflow-cli search "PM2.5" --phrase --from 生态环境部 --top-k 3 --json
```

⚠️ `--phrase` 只认 `--top-k` / `--line` / `--from` 这几个参数。**向量检索的那些旗标
（`--no-rerank`、`--rerank-pool`、`--no-hybrid`、`--no-dedup`、`--mmr`、`--with-text`、
`--fetch-missing`）在这条路上不生效**，CLI 会直接报 `INVALID_ARGUMENT` 而不是默默忽略——
静默忽略会让人把默认行为当成"调过参数的结果"。直接调 `scripts/semantic_search.py` 时
则会打一行 `[WARN] ... ignored: ...`。

返回里除了命中行（带 `【原文串】` 上下文、号名、日期、标题），还有 `groups`：按
**（账号/会话 × 日期）**分组计数——"哪个号在哪天写过"直接读它。

四条边界必须知道（都是实测的）：

| 情形 | 行为 | 为什么 |
| --- | --- | --- |
| 查询 **< 3 字**（如"光伏"） | 返回 `tooShort: true` + 说明，**不报 0 命中** | `trigram` 切不出词项。把"查不了"说成"没有"是这条腿最坏的失效方式 |
| 查询含标点（`PM2.5`/`C++`/`GPT-4`） | 正常 | 整串当**字面量**（加引号），不是 FTS 语法 |
| 索引没建 | 返回 `error` + `hint` | 别让人以为"库里没有这句话" |
| 同义改写 / 全角半角 / 断行 | **查不到** | 它只认**原样**。要"意思上"就用不带 `--phrase` 的那条路 |

- **纯本地**：不联网、不花钱、不需要 key，所以也**不需要 `--yes`**（那道确认门是为出境设的）。
- 索引是**派生**产物（`output/.phrase_index/`，约 97 MB，全量重建约 11 秒），**由语义索引派生**：
  语义索引更新了它就得重建（目前没有排期）。
- `--from` 的口径与语义那条路一致（**文件名子串**），所以命中的号名可能与你筛的词不同——
  号名常出现在标题里。要精确按号，命中的 `label` 就是号名本身。

### 检索质量怎么量（评测台）

改了检索（换模型、调窗口、动排名）之后，"变好还是变坏"要用同一批题量，不能靠手工试问：

```powershell
python scripts/recall_eval.py --records 30 --yes      # 自动造题：碎片 + 标题，各线各 30 条
python scripts/recall_eval.py --records 30 --dedup --yes   # 顺便量"同文本多号转载"吃掉多少名额
python scripts/recall_eval.py --queries-file D:/q.tsv --records 0 --yes   # 只用你手写的问句
```

指标是标准口径：Recall@1/5/10、MRR@10、nDCG@10、Hit@1，外加**覆盖**（答案在库里根本不存在时不算
排序失败）。`--queries-file` 的格式是 TSV：`问题<TAB>答案里必然出现的字面量<TAB>线`，**请放在仓库外**
（锚串取自你的语料）。它要花钱（每题一次 embedding）且问句出境，所以必须 `--yes`；不写任何文件。

2026-10-15 的基线（索引 15,995 条）：标题/开头 30 字 recall@10 = 0.97–1.00；12 字正文碎片
recall@10 = 1.00、hit@1 = 0.80（**这是门控融合开了之后的数**，纯向量是 0.91/0.60）。

### 语音消息转文字

HTML 里放不出语音：微信语音是 **SILK v3** 格式，浏览器不支持，ffmpeg 也没有 SILK 解码器（只有 AMR）。所以语音转文字是让语音消息在导出里能携带信息的唯一办法。

**它是独立的、可断点续跑的一步，不在导出过程里。** 导出只读转写缓存；缓存没有的语音显示为 `[语音 6″]`。这样可以随时跑、随时停，跑过一遍就永久命中（按语音内容的 md5 缓存，同一条语音被转发到别处也只识别一次）。

安装（可选，较重）：

```powershell
python -m pip install -r requirements-voice.txt
```

下载模型。**这一步对粤语是必须的**：原版 Whisper 遇到粤语会输出通顺但完全是编造的普通话——看着像真句子，实际什么都没说过，比不转写更危险。粤语微调版才转得出真正的粤语：

```powershell
$env:HF_ENDPOINT = "https://hf-mirror.com"; $env:HF_HUB_DISABLE_XET = "1"
python -c "from huggingface_hub import snapshot_download; snapshot_download('alvanlii/whisper-small-cantonese', allow_patterns=['cts/*'], local_dir='models/whisper-small-cantonese')"
```

> `HF_HUB_DISABLE_XET=1` 是必需的：hf-mirror 不代理 HuggingFace 的 Xet 传输，不加会报 401。

模型放好后会自动被优先使用（`models/whisper-small-cantonese/cts` 存在即可，该目录已在 `.gitignore` 中）。跑转写：

```powershell
python scripts/wechat_voice.py --db "<message_0.db>" --key <key> --salt <salt> `
  --passphrase <passphrase> --talker "<会话id>" --cache-dir "output\.voice-cache"
```

- **`--from <公众号>` 按号筛，走的是属性不是语义。** 号名不住在嵌入文本里（它住在 `id`/文件名
  `<公众号>-<标题>.md` 里），所以按号查必须精确筛。实测窗口 2026-09-12..10-13（10,759 篇 / 413 个号）：
  红星新闻 908 篇、政事儿 632 篇、新京报 529 篇，而不筛号直接搜号名时，前 10 条里只有 0–3 条真是那个号。
  三点要知道：`--from` 是**子串匹配**（给"红星"也认）；聊天消息没有"公众号"这个属性，所以它实际只作用于
  文章线；筛不到时会明确说"索引里没有这个号的记录"，而不是安静返回空。**它给对的池子，不保证池子里的排序**
  —— 号内检索仍是语义最近邻（实测一个综合新闻号里搜"暗访"，前五条有两三条是别的主题）。
- **有 NVIDIA GPU 时自动走 GPU**，约快 30 倍（实测 0.07 秒/条 vs 2.0 秒/条）；GPU 不可用则退回 CPU，不会报错。需要 `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12`。
- 语言**自动检测**。强制 `--language yue` 在粤语模型上会返回空，别加。
- 中断后重跑会从缓存未命中的地方继续，不会从头再来。
- 实测：1775 条语音（约 2.5 小时音频）全量约 9 分钟。

> **⚠️ 粤语/方言的准确率有限，务必当作草稿。** 实测一个钦州/东兴一带的家族群
> （疑为钦廉片白话）1777 条语音：模型输出的是**粤语形态的文字，但相当一部分句子
> 意思不成立**——音对、词不对。公开的粤语微调模型基本训练于广府片（香港/广州话），
> 与钦廉片差异明显，这很可能是主因。
>
> 排除了这些可能：SILK 解码（三种采样率结果一致、`\x02` 前缀处理无差别）、
> 音频质量（峰值/RMS/过零率均为正常语音特征）、模型置信度（`avg_logprob` 中位
> -0.25，模型对自己输出的内容很有把握——这恰恰说明它错得自信）。
>
> 因此导出的每条转写都标注「机器转写·粤语欠准」，页脚也写明**不可作为原话引用**。
> 需要确证时以录音为准。若某个会话不需要转写，删掉输出目录下的 `.voice-cache`
> 即可，导出会退回只显示 `[语音 N″]`。

实测对比（同一条粤语语音）：

| 设置 | 输出 |
| --- | --- |
| 原版 small，`zh` | 有些人在拍攝,我們都很懶拍七六歲 ← 编造 |
| large-v3，自动检测 | `Các bạn hãy đăng ký kênh...` ← 幻觉成越南语 |
| **粤语 small，自动检测** | 你所以東興人沒處來囉，東興人沒處來開囉 ← 正确识别出地名 |

### 自定义表情包（表情包/贴纸）

自定义表情包是 AES 加密的，密钥由一个**账号级 seed** 参与派生。该 seed 只存在于微信进程内存中：

- 导出时如果 `emoticonSeed` 未配置，会自动扫描微信内存反推（用真实缓存文件验证，误报基本不可能），结果记在输出目录的 `.sticker-cache/seed`，只需扫一次。
- 扫描要求**微信正在运行**，且账号曾在微信里查看过表情包。否则自定义表情包会退回 CDN 或显示为 `[表情]`（若其后紧跟图片，说明已渲染成功，`[表情]` 只是标签文字）。
- 固化：`weflow-cli config set emoticonSeed <值>`，之后不再需要扫描。导出日志里会直接给出这条命令。
- wxgf（H.265）贴纸需要 ffmpeg，由 `imageio-ffmpeg` 提供；缺失时这类贴纸无法解码。
