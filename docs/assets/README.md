# docs/assets

README 首页字标（wordmark）等视觉资产。**用脚本生成，不手改。**

| 文件 | 说明 |
| --- | --- |
| `hero.svg` / `hero-dark.svg` | **README 首页用这张**：吉祥物 + 字标合成一张（吉祥物内嵌 base64，180px；字标按墨迹垂直居中） |
| `wordmark.svg` / `wordmark-dark.svg` | 只有字标（不带吉祥物），适合放文档页眉或面板 |

当前用的是 **`--pick e`（纯黑）**。另有 `d`（品牌绿）可切换。

**为什么合成一张**：GitHub 会给 `<table>` 的每个 `<td>` 画边框（`border="0"` 压不住它的 CSS），
而 flex/grid 又被过滤掉；把两张图合成一张，既没有边框、也不依赖表格，垂直居中一次算好。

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
