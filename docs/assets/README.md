# docs/assets

项目视觉资产。**新版品牌资产由脚本生成，不手改 PNG/SVG 源码；旧版资产保留作回退。**

## 当前使用（README 首页 / npm 图标）

| 文件 | 尺寸 | 说明 |
| --- | --- | --- |
| `brand/source.png` | 2174×723 RGBA | 源图：新蓝发吉祥物 + 终端气泡（`>_` + 青色光标）+ `weflow-cli` 字标；透明底。由维护者提供，不含个人数据 |
| `hero-light.png` | 2174×723 RGBA | README 浅色头图：源图原样（深海军蓝 `weflow` + 亮蓝 `-cli`），透明底；按 600px 宽展示 |
| `hero-dark.png` | 2174×723 RGBA | README 暗色头图：`weflow` 改为 `#f2f6ff`、`-cli` 改为 `#6fa1ff`，吉祥物背后加一层很淡的浅色光晕（避免深色墨线融进暗色页面）；透明底 |
| `../../../logo.png`（仓库根，仅仓库保留，不进 npm 包） | 1024×1024 RGBA | 方形 Logo：只保留吉祥物、发夹、终端气泡、青色光标与星光；去掉右侧字标；按源图 alpha 区域独立构图居中，不拉伸、不硬裁。README 已改用 hero 图，该文件不再被 npm 包或运行时引用（WP3） |
| `icon-bubble.svg` | 128×128 矢量 | 极简小图标：**仅**终端气泡 + 白色 `>` + 青色 `_`，无吉祥物/文字；用于 32/64/128px 小尺寸与 favicon 类场景 |

README 用 `<picture>` 自动切换浅/暗：`prefers-color-scheme: dark` 选 `hero-dark.png`，否则 `hero-light.png`，并设 `width="600"`；GitHub 会按容器宽度缩放，移动端自适应。

**动画**：当前资产是静态图，未保留眨眼/光标动画（因此不需要 `prefers-reduced-motion` 分支）。若以后加动画，只做轻微眨眼 + 光标闪烁，并在 `prefers-reduced-motion: reduce` 下退回静态图。

## 生成

```bash
python scripts/make_brand.py          # 生成 hero-light/dark.png、logo.png、icon-bubble.svg
python scripts/make_brand.py --check  # 只校验源图尺寸与几何约定
```

- 依赖：`pillow`、`numpy`（均在仓库 `requirements.txt` 中）。
- 源图几何（脚本常量，改源图后需同步）：吉祥物/气泡/左侧星光在 `x<=468`，头部右侧小星光在 `x<=525, y<=290`，字标 `weflow-cli` 从 `x>=472, y>=288` 开始。`logo.png` 用 alpha 区域取吉祥物（含右侧星光），不是矩形裁切；随后按等比放大约 1.5× 加轻微 unsharp，居中到 1024×1024 透明画布。
- 暗色头图按颜色区分字标：`-cli` 的蓝（`B-G > 45`）改亮蓝，其余字标像素改浅色；吉祥物颜色保持不动，仅加光晕。
- 输出：`docs/assets/hero-light.png`、`docs/assets/hero-dark.png`、仓库根 `logo.png`、`docs/assets/icon-bubble.svg`。
- 脚本**不会**写旧资产路径；改版后请勿用旧脚本覆盖新素材。

## 旧版资产（回退保留，不再被 README 引用）

| 文件 | 说明 |
| --- | --- |
| `hero.svg` / `hero-dark.svg` | 旧 README 头图：旧吉祥物 + LXGW 文楷字标合成（由 `scripts/make_wordmark.py` 生成） |
| `wordmark.svg` / `wordmark-dark.svg` | 旧纯字标 |
| `../legacy/logo-1254.png` | 旧方形 Logo（1254×1254，白底；原仓库根 `logo.png` 的备份） |

旧版由 `scripts/make_wordmark.py` 维护：它只写 `wordmark*.svg` / `hero*.svg`，**不会**改 `hero-light.png` / `hero-dark.png` / 根 `logo.png` / `icon-bubble.svg`，所以仍可作为回退方案独立重生成。旧的 `docs/assets/README` 说明保留在下方历史段落中，供对照。

## 历史：为什么旧版用 SVG 转路径

旧版 `wordmark*.svg` / `hero*.svg` 用「字体转路径」生成：矢量不糊、深浅两版、不依赖读者机器上的字体、可搜索且读屏可读；`hero` 把吉祥物内嵌 base64 与字标合成一张，避免 GitHub 给表格加边框。旧版字体为霞鹜文楷 LXGW WenKai（OFL-1.1，不随仓库分发，生成脚本按需缓存）。

新版改为位图（源图即整张透明 banner）：吉祥物与字标的蓝/青/深海军蓝来自同一张插画，直接按颜色生成暗色版比重新拼字更贴近原画；源图 2174px 宽，按 600px 展示与 1024 方形图标都足够。`icon-bubble.svg` 保留矢量，用于小尺寸。
