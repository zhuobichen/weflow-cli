# docs/assets

README 首页字标（wordmark）等视觉资产。**用脚本生成，不手改。**

| 文件 | 说明 |
| --- | --- |
| `wordmark.svg` | 浅色模式字标（`#111` 纯黑，楷体轮廓已转 `<path>`） |
| `wordmark-dark.svg` | 深色模式字标（`#F2F2F2` 近白；README 用 `<picture>` + `prefers-color-scheme` 切换） |

当前用的是 **`--pick e`（纯黑）**。另有 `d`（品牌绿）可切换。

## 生成

```bash
python scripts/make_wordmark.py --pick d     # 只出选中的这一版并写入本目录
python scripts/make_wordmark.py              # 三个候选写到 tmp_test/wordmark/，用来对比效果
```

字体是 **霞鹜文楷 LXGW WenKai**（[lxgw/LxgwWenKai](https://github.com/lxgw/LxgwWenKai)，**OFL-1.1**）。
它**不随仓库分发**：生成脚本会在本地缓存目录（`%LOCALAPPDATA%\weflow-cli\fonts`）按需下载。
读者看 README 不需要这份字体 —— 字形已经转成路径。

## 为什么是 SVG 转路径，而不是 PNG 或 Unicode 伪粗体

- **PNG**：高分屏会糊，深色模式要再出一版，改字得重做；
- **Unicode 伪粗体**（数学字母）：不可搜索、复制出来是乱码字母、读屏软件读不出；
- **SVG 转路径**：矢量不糊、深浅两版、改字重跑一次即可，也不依赖读者机器上的字体。

README 里 `<picture>` 放在 `<h1>` 内，`alt` 写 `weflow-cli`，读屏与搜索都能拿到名字。
