# 数据库缓存

## 概述

weflow-cli 支持将解密后的数据库缓存到本地，避免每次查询都重新扫描内存和解密。

**性能对比：**

| 场景 | 无缓存 | 有缓存（首次） | 有缓存（后续） |
|---|---|---|---|
| 扫描内存找密钥 | 8 s | 8 s | 0 s（直接读缓存密钥） |
| 解密 + 查询 | 实时解密 | 导出明文 20 s | 0 s（无解密开销） |
| 查询 1 万条消息 | ~2 s | ~2 s | **<0.1 s** |

**首次更慢**（要全量导出明文数据库），**后续更快**（无解密开销）。

---

## ⚠️ 安全风险

**开启缓存后，`~/.weflow-cli/cache/databases/` 下会存储完全明文的聊天记录。**

风险：
- 任何能读取该目录的进程都能看到聊天内容
- 比原始加密数据库的攻击面更大
- 缓存文件会一直保留，直到手动清理

**建议：**
- ✅ 仅在本地开发环境使用
- ❌ 不要把 `~/.weflow-cli/` 同步到云盘（OneDrive / iCloud 等）
- 🔒 定期清理缓存（`weflow-cli cache clear`）
- 🔒 离开电脑时锁屏

---

## 使用方法

### 开启缓存

```bash
weflow-cli cache enable
```

会显示安全警告，需要确认后才会开启。

### 关闭缓存

```bash
weflow-cli cache disable
```

**注意**：关闭后不会删除已有缓存，需要手动 `clear`。

### 查看缓存状态

```bash
weflow-cli cache status
```

输出示例：

```json
{
  "enabled": true,
  "cache_dir": "C:\\Users\\你的用户名\\.weflow-cli\\cache\\databases",
  "total_mb": 2048.5,
  "count": 12,
  "files": [
    { "name": "MSG0_a1b2c3d4e5f6.db", "size_mb": 512.3, "mtime": "2025-01-15T10:30:00Z" },
    ...
  ]
}
```

### 清空所有缓存

```bash
weflow-cli cache clear
```

会删除缓存目录下的所有 `.db` 文件。

### 列出缓存文件

```bash
weflow-cli cache list
```

输出每个缓存文件的路径、大小、修改时间。

### 清理旧缓存

```bash
# 删除超过 30 天未访问的缓存
weflow-cli cache prune 30

# 删除超过 7 天未访问的缓存
weflow-cli cache prune 7
```

---

## 工作原理

### 缓存键

缓存文件名基于 `hash(db_path, mtime, size, key)`：

```
MSG0_a1b2c3d4e5f6.db
^    ^
|    └─ hash(路径, 修改时间, 大小, 密钥) 的前 12 位
└─ 原始数据库文件名
```

**源文件变了或密钥变了，缓存自动失效。**

### 导出流程

1. **首次查询**：用 `sqlcipher3` 打开加密数据库，用 `sqlcipher_export()` 导出明文，缓存到 `~/.weflow-cli/cache/databases/`
2. **后续查询**：直接用 `sqlite3.connect()` 打开缓存（无需密钥、无解密开销）

### 文件权限

缓存文件权限设置为 `0600`（仅当前用户可读写），但**这不能防御拥有管理员权限的进程**。

---

## 常见问题

### Q: 缓存会占用多少磁盘空间？

A: 每个数据库翻倍。例如：
- 原始 `MSG0.db`（加密）：2 GB
- 缓存 `MSG0_xxx.db`（明文）：2 GB
- **总占用：4 GB**

建议定期 `prune` 清理旧缓存。

### Q: 缓存在哪里？

A: `~/.weflow-cli/cache/databases/`
- Windows：`C:\Users\你的用户名\.weflow-cli\cache\databases\`
- macOS/Linux：`~/.weflow-cli/cache/databases/`

### Q: 开启缓存后，每次查询都更快吗？

A: **首次更慢**（要导出明文，2 GB 数据库约 20 秒），**后续更快**（无解密开销）。

如果你只查一次就换数据库，**缓存会更慢**。

如果你反复查同一数据库（语义搜索、年度报告、导出多个时间段），**缓存会快很多**。

### Q: 如何确保缓存安全？

1. **默认关闭**（需要显式 `enable`）
2. **开启时警告**（必须确认风险）
3. **定期清理**（`weflow-cli cache clear` 或 `prune`）
4. **不要同步到云盘**（`.weflow-cli/` 不应该在 OneDrive / iCloud 同步目录下）

### Q: 缓存会过期吗？

A: **只有源文件变化时才失效**（mtime / size / 密钥变了）。

如果源文件没动，缓存会一直有效，直到你手动清理。

### Q: 可以改缓存目录吗？

A: 可以，设环境变量 `WEFLOW_CACHE_DIR` 指到你想放的目录。

不设时的默认顺序是：`%TEMP%/weflow-cli-cache/databases`（Windows）或
`/tmp/weflow-cli-cache/databases`；那个位置不可写时回退到**当前目录**下的
`weflow-cli-cache/databases`（沙箱/受限环境会走到这一档）。
实际用的目录以 `weflow-cli cache status` 打印的为准——它会直接告诉你路径。

---

## 开关只有一个：环境变量

**没有配置键。** 缓存开关是环境变量 `WEFLOW_CACHE_ENABLED`：

* `=1` → 开；
* 未设置或任何其他值 → **关**（默认）。

```powershell
# PowerShell（当前会话）
$env:WEFLOW_CACHE_ENABLED = '1'

# 持久化（Windows 用户环境变量）
setx WEFLOW_CACHE_ENABLED 1

# 验证（这条才是机器可读的：报开关状态、目录、大小、文件清单）
weflow-cli cache status --json
```

> 之前有过一个 `cacheDbEnabled` 配置键，但它**没有任何读取方**——写了不生效，
> 比没有更糟，所以删掉了。要改开关请认环境变量这一条。

---

## 实现细节

核心代码在 `scripts/database_cache.py`：

```python
class DatabaseCache:
    def get(self, db_path, key):
        """查缓存，命中返回明文路径，未命中返回 None"""
        ...

    def export_and_cache(self, conn_encrypted, db_path, key):
        """用 sqlcipher_export 导出明文到缓存"""
        ...

    def clear(self):
        """清空所有缓存"""
        ...

    def prune(self, days=30):
        """删除超过 N 天未访问的缓存"""
        ...
```

集成到 `scripts/nt_decrypt.py` 的 4 个 `require_sqlcipher().connect()` 调用点，优先读缓存。

---

## 相关文档

- [命令清单](./COMMANDS.md)
- [项目状态](./PROJECT_STATE.md)
