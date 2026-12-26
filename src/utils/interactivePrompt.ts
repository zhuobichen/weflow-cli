/**
 * 交互提示的**延迟加载**入口。
 *
 * 为什么不让各命令在文件顶部静态 `import inquirer`：`inquirer` 会带起 rxjs 等约 260 个模块，
 * 实测单这一条链就让 `--help` / `sessions --json` 这类根本不会弹提示的冷启动多付约 200ms。
 * `--help` 仍然需要注册所有命令（才能列出完整命令表），所以把「弹提示」这一步推迟到真的
 * 要问用户时：命令定义照常加载，只有走到确认门 / 选择列表的那条路径才 `import('inquirer')`。
 *
 * 用法与原来的 `inquirer.prompt` 一致（`await prompt([...])`）；需要 `inquirer.Separator` 之类
 * 其它成员时用 `loadInquirer()`。
 */
export type InquirerModule = typeof import('inquirer').default

let cached: InquirerModule | undefined

/** 只加载一次；同一进程里后续提示直接复用已加载的模块。 */
export async function loadInquirer(): Promise<InquirerModule> {
  if (!cached) cached = (await import('inquirer')).default
  return cached
}

/**
 * `inquirer.prompt` 的延迟版本。问题数组与返回值的类型沿用 inquirer 自己的宽松签名
 * （各调用点本来就用 `as any` 处理 select 等类型），这里只关心「先加载、再问」。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function prompt<T = Record<string, any>>(questions: any): Promise<T> {
  const inquirer = await loadInquirer()
  return inquirer.prompt(questions) as Promise<T>
}
