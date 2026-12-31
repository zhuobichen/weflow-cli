# @weflow-cli/wcdb-win32-x64

`weflow-cli` 的 **Windows x64 可选平台包**，只包含 WCDB 原生运行库（`resources/wcdb/win32/x64/`）：
`WCDB.dll`、`wcdb_api.dll`、`SDL2.dll` 与 VC++ 运行库。

- 由主包 `weflow-cli` 通过 `optionalDependencies` 携带；`os: ["win32"]` / `cpu: ["x64"]`，
  其他平台安装时不会下载（也不会触发失败）。
- 主包在 Windows 上由 `src/core/wcdbCore.ts` 的 `getDllPath()` 自动从本包 `resources/` 下解析；
  仍支持 `WCDB_DLL_PATH` / `WCDB_RESOURCES_PATH` 手工覆盖，以及源码仓库中的 `resources/wcdb/` 旧布局回退。
- 版本与主包同步（当前 1.40.0）；由 `.github/workflows/release.yml` 随主包一并发布。
