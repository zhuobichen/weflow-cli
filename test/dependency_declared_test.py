"""每个第三方导入都必须在 requirements.txt 里声明，或在"刻意不声明"名单里。

为什么要有这条：2026-11-01 做依赖审计时发现 `PIL`（6 个脚本）和 `requests`
一直没写进 `requirements.txt`——装了 `pip install -r requirements.txt` 的用户
会以为自己装齐了，实际到某个命令才 ImportError。这类漂移**没有任何东西会红**。

判据的三条设计：

1. **正向**：真实扫描 `scripts/*.py`，每个第三方顶层导入要么已声明、要么在允许名单里；
2. **反向（正对照）**：喂一段含虚构包的源码，必须被判为"未声明"——
   否则解析器坏了也会报"全部通过"；
3. **名单本身**：允许名单里的每一项都必须**真的被某个脚本导入**，
   以及出现在 requirements 的包不能重复出现在名单里——两边都不许腐化。
"""
import ast
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / 'scripts'

STDLIB = set(sys.stdlib_module_names)
LOCAL_MODULES = {p.stem for p in SCRIPTS.glob('*.py')}
# WP4：scripts/common/ 是本地公共子包（scripts 下带 __init__.py 的子目录都算本地模块）
LOCAL_MODULES |= {p.name for p in SCRIPTS.iterdir() if p.is_dir() and (p / '__init__.py').exists()}

# 导入名 → requirements 里的包名（有的不同名）
IMPORT_TO_PACKAGE = {
    'Crypto': 'pycryptodome',
    'Cryptodome': 'pycryptodome',
    'PIL': 'pillow',
    'fitz': 'pymupdf',
    'yaml': 'pyyaml',
    'bs4': 'beautifulsoup4',
    'dotenv': 'python-dotenv',
    'OpenSSL': 'pyopenssl',
    'win32crypt': 'pywin32',
}

# 刻意**不**声明在 requirements.txt 里的：要么可选（不装也能用主流程），
# 要么只在 Windows 上存在。新增条目必须写清理由。
ALLOWED_UNDECLARED = {
    'jieba': '年报自动词云，可选（未安装时退化本地 CJK 分段，不影响报告）',
    'faster_whisper': '语音转写，可选',
    'imageio_ffmpeg': '表情/视频抽帧，可选',
    'pilk': '语音格式转换，可选',
    'psutil': '3.x 密钥提取辅助，可选',
    'pywxdump': '3.x 密钥提取，可选',
    'win32crypt': 'Windows DPAPI，仅 Windows 有意义',
    'fitz': 'PDF 渲染，可选（check 里作为可选依赖提示）',
    # `read_document.py`（读用户给的 Office 文件）才需要，不进主流程依赖：
    # 装包里硬塞 python-docx/python-pptx 这类重依赖，对不读 Office 的人是白装。
    # 缺它们时脚本会明确 ImportError 而不是静默跳过。
    'bs4': '读 HTML/文档，可选（read_document.py）',
    'docx': '读 .docx，可选（read_document.py）',
    'openpyxl': '读 .xlsx/.xlsm，可选（read_document.py）',
    'pptx': '读 .pptx，可选（read_document.py）',
    'xlrd': '读老 .xls，可选（read_document.py）',
    # 只在**重新生成 README 字标**时需要（`scripts/make_wordmark.py`），主流程不碰；
    # 产品里已生成好的 SVG 是转成路径的，运行时不需要这份字体/库。
    'fontTools': '字标生成，维护者工具，可选（make_wordmark.py）',
}

# 已声明但可能被误加进名单的包
def read_requirements() -> set[str]:
    declared = set()
    for line in (ROOT / 'requirements.txt').read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        name = line.split('==')[0].split('>=')[0].split('[')[0].strip().lower()
        declared.add(name)
    return declared


# WP2：实际安装走三份平台锁文件（`weflow-cli setup` / CI / Release 共用），
# requirements.txt 是依赖总表。三份锁文件必须覆盖总表里的每个包，并钉死版本。
LOCK_FILES = {
    'win32': 'requirements-lock-win.txt',
    'linux': 'requirements-lock-linux.txt',
    'darwin': 'requirements-lock-macos.txt',
}
# requirements.txt 的包名 → 各平台锁文件里实际安装的包名。
# Windows 没有 sqlcipher3-binary 轮子、Linux 用 sqlcipher3-binary 预编译轮，import 名都还是 sqlcipher3。
LOCK_PACKAGE_NAME = {
    'sqlcipher3': {
        'win32': 'sqlcipher3-wheels',
        'linux': 'sqlcipher3-binary',
        'darwin': 'sqlcipher3',
    },
}
# 仅某个平台需要的包：不要求出现在其他平台锁文件里。
WINDOWS_ONLY = {'pymem'}
# 允许跨平台版本不同的包（键为 (platform, package)）；其余共用包在三份锁文件里版本必须一致。
LOCK_VERSION_OVERRIDES = {
    ('darwin', 'cryptography'): '41.0.7',  # macOS 旧 Python 3.9 需 <42 的 abi3 轮子（真机实测）
}
# 各平台装的是**不同的发行包**（见 LOCK_PACKAGE_NAME），版本号本来就不必相同。
LOCK_VERSION_DIFFERS_BY_DESIGN = {'sqlcipher3'}


def read_lock(rel_path: str) -> dict[str, str]:
    """读平台锁文件 → {包名: 版本}；未钉版本、重复声明都直接报错。"""
    pins: dict[str, str] = {}
    path = ROOT / rel_path
    for lineno, raw in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if '==' not in line:
            raise AssertionError(f'{rel_path}:{lineno} 没钉版本：{line}')
        name, version = line.split('==', 1)
        name = name.strip().lower()
        if name in pins:
            raise AssertionError(f'{rel_path}:{lineno} 重复声明 {name}')
        pins[name] = version.strip()
    return pins


def collect_imports(source: str) -> set[str]:
    """返回源码里的顶层第三方导入名（去掉标准库与本地模块）。"""
    tree = ast.parse(source)
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                names.add(alias.name.split('.')[0])
        elif isinstance(node, ast.ImportFrom):
            if node.level == 0 and node.module:
                names.add(node.module.split('.')[0])
    return {n for n in names if n not in STDLIB and n not in LOCAL_MODULES and not n.startswith('_')}


def undeclared(names: set[str], declared: set[str]) -> list[str]:
    """哪些导入既没声明、也不在允许名单里。"""
    bad = []
    for name in sorted(names):
        if name in ALLOWED_UNDECLARED:
            continue
        pkg = IMPORT_TO_PACKAGE.get(name, name).lower()
        if pkg in declared or name.lower() in declared:
            continue
        bad.append(name)
    return bad


class DependencyDeclaredTests(unittest.TestCase):
    def setUp(self):
        self.declared = read_requirements()
        self.assertIn('sqlcipher3', self.declared, 'requirements.txt 没读到内容 —— 下面的判据会失去意义')

    def test_control_undeclared_import_is_flagged(self):
        """正对照：解析器必须能抓到"未声明"——否则它坏掉时也会报全部通过。"""
        fake = 'import totally_fake_pkg_xyz\nimport json\n'
        names = collect_imports(fake)
        self.assertIn('totally_fake_pkg_xyz', names, '解析器没取到导入名')
        self.assertEqual(undeclared(names, self.declared), ['totally_fake_pkg_xyz'])

    def test_control_declared_import_is_accepted(self):
        """正对照 2：已声明的不能被误判。"""
        names = collect_imports('import sqlcipher3\nimport PIL.Image\n')
        self.assertEqual(undeclared(names, self.declared), [], 'PIL 已声明为 pillow，不该被判未声明')

    def test_every_script_import_is_declared_or_allowed(self):
        missing = {}
        for path in sorted(p for p in SCRIPTS.rglob('*.py') if '__pycache__' not in p.parts):
            bad = undeclared(collect_imports(path.read_text(encoding='utf-8')), self.declared)
            if bad:
                missing[path.name] = bad
        self.assertEqual(
            missing, {},
            '这些第三方导入既没在 requirements.txt 声明、也不在允许名单里：\n' +
            '\n'.join(f'  {k}: {", ".join(v)}' for k, v in missing.items()))

    def test_allowlist_entries_are_actually_used(self):
        """名单不许腐化：写了"刻意不声明"却没人导入，就该删掉。"""
        used = set()
        for path in sorted(p for p in SCRIPTS.rglob('*.py') if '__pycache__' not in p.parts):
            used |= collect_imports(path.read_text(encoding='utf-8'))
        stale = [name for name in ALLOWED_UNDECLARED if name not in used]
        self.assertEqual(stale, [], f'允许名单里这些条目已经没人导入了，请删除：{stale}')

    def test_allowlist_does_not_duplicate_requirements(self):
        """同一个包不能既声明又在名单里——那会让"未声明"永远判不出来。"""
        overlap = []
        for name in ALLOWED_UNDECLARED:
            pkg = IMPORT_TO_PACKAGE.get(name, name).lower()
            if pkg in self.declared or name.lower() in self.declared:
                overlap.append(name)
        self.assertEqual(overlap, [], f'这些已经在 requirements.txt 里了，不该再进允许名单：{overlap}')

    def test_platform_locks_cover_requirements_exactly(self):
        """三平台锁文件必须覆盖 requirements.txt 的每个包（平台特判只在允许的映射里），不多不少。"""
        locks = {platform: read_lock(rel) for platform, rel in LOCK_FILES.items()}
        for platform, pins in locks.items():
            expected = set()
            for pkg in self.declared:
                if pkg in WINDOWS_ONLY and platform != 'win32':
                    continue
                expected.add(LOCK_PACKAGE_NAME.get(pkg, {}).get(platform, pkg))
            self.assertEqual(
                set(pins), expected,
                f'{LOCK_FILES[platform]} 与 requirements.txt 不一致：'
                f'缺 {sorted(expected - set(pins))}，多 {sorted(set(pins) - expected)}')

    def test_platform_locks_pin_versions_and_agree_across_platforms(self):
        """共用包在三份锁里版本一致；平台特例（版本覆盖）必须显式登记且真的生效。"""
        locks = {platform: read_lock(rel) for platform, rel in LOCK_FILES.items()}
        # 反空扫：每份锁至少 10 个包、版本号非空
        for platform, pins in locks.items():
            self.assertGreaterEqual(len(pins), 10, f'{LOCK_FILES[platform]} 只读到 {len(pins)} 个包')
            for name, version in pins.items():
                self.assertRegex(version, r'^[0-9][A-Za-z0-9_.-]*$', f'{LOCK_FILES[platform]} 的 {name} 版本号异常：{version}')
        # 映射后的同一逻辑包跨平台版本比对
        logical: dict[str, dict[str, str]] = {}
        for platform, pins in locks.items():
            for pkg in self.declared:
                if pkg in WINDOWS_ONLY and platform != 'win32':
                    continue
                actual = LOCK_PACKAGE_NAME.get(pkg, {}).get(platform, pkg)
                logical.setdefault(pkg, {})[platform] = pins[actual]
        for pkg, by_platform in logical.items():
            if pkg in WINDOWS_ONLY or pkg in LOCK_VERSION_DIFFERS_BY_DESIGN:
                continue
            versions = set(by_platform.values())
            if len(versions) == 1:
                continue
            # 版本不同时，每个偏离点都必须在 LOCK_VERSION_OVERRIDES 里登记，且与登记值一致
            baseline = max(versions, key=list(by_platform.values()).count)
            for platform, version in by_platform.items():
                if version == baseline:
                    continue
                key = (platform, pkg)
                self.assertIn(
                    key, LOCK_VERSION_OVERRIDES,
                    f'{pkg} 在 {platform} 锁文件里是 {version}，与其他平台 {baseline} 不同且未登记原因')
                self.assertEqual(version, LOCK_VERSION_OVERRIDES[key],
                                 f'{key} 的平台覆盖值与锁文件不一致')


if __name__ == '__main__':
    unittest.main()
