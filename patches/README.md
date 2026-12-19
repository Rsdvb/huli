# 固定版本补丁维护台账

以根目录 `package.json` 的 `pnpm.patchedDependencies` 为准。表内包名链接到实际差异。升级时逐项在**不带旧补丁**的候选版本上复测。上游已覆盖且回归通过，才删除对应映射和补丁。仍需保留时，用 `pnpm patch 包名@新版本` 和 `pnpm patch-commit 工作目录` 重新生成。同步审查 `pnpm-lock.yaml` 的版本和补丁哈希，最后在干净环境运行 `pnpm install --frozen-lockfile`。

以下命令在仓库根目录执行。交互项需在隔离开发实例验证，构建成功只说明能打包。

| 包与固定版本                                                           | 根因与保留理由                                                                                                               | 升级或移除的判据及回归验证                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [app-builder-lib@26.18.0](./app-builder-lib@26.18.0.patch)             | NSIS 拼接目录时可能重复反斜杠。临时包和 7z 展开目录占用系统盘，跨盘复制又慢。改用目标卷暂存、同盘移动，处理失败退出和清理。  | Windows 执行 `pnpm dist:win`。在测试机选带尾斜杠的非系统盘，验证全新安装、覆盖升级、文件占用重试及取消，确认路径正常且不残留 `._app-*`、`._7z`。上游同时解决路径、磁盘和清理问题才移除。                                               |
| [@pierre/theming@1.0.1](./@pierre__theming@1.0.1.patch)                | 发布版忽略 `@pierre/diffs@1.6.0` 传入的 `fallbackLoader` 和 `normalizeTheme`，内置主题会报未注册，与独立 worker 行为不一致。 | 执行下方主题探针，再用 `pnpm dev` 切换深浅主题查看同一差异。主线程和 worker 都能加载、规范化并复用主题后移除。                                                                                                                         |
| [@electron/notarize@2.5.0](./@electron__notarize@2.5.0.patch)          | 公证已成功时，装订票据仍可能瞬时失败。原回调没有将异常交给 `promise-retry`，配置的三次重试无效。                             | 在有签名配置的 macOS 发布环境运行 `pnpm dist:mac`，再执行 `xcrun stapler validate "/path/to/Kite.app"`。模拟首次装订失败，确认只重试装订、重试耗尽仍报错后移除。                                                                       |
| [@expo/serve-sim@0.13.3](./@expo__serve-sim@0.13.3.patch)              | iOS 模拟器服务额外弹出 Device Hub。补丁识别驱动传入的 `SERVE_SIM_DEVICE_HUB=0`，仅关闭自动开窗。                             | 运行 `pnpm exec vitest run ios-simulator` 测驱动，再在 Apple Silicon Mac 用 `pnpm dev` 连接模拟器。确认无额外窗口、画面和输入正常。上游提供同等开关且驱动已适配后移除。                                                                |
| [@shadcn/react@0.3.1](./@shadcn__react@0.3.1.patch)                    | 消息滚动器反复扫描子项和读取布局，尺寸变化与自动滚动相互干扰。补丁复用可见锚点、限制查找、合并尺寸更新并区分用户滚动。       | 用 `pnpm dev` 打开长会话，流式追加、缓慢上滚、前插历史、切换会话再返回。确认不抢滚动、不上跳，贴底仍跟随，性能记录中无逐项强制布局后移除。                                                                                             |
| [streamdown@2.7.1](./streamdown@2.7.1.patch)                           | 逐词动画在更新时重复包装旧文本、丢失进行中的动画并积压延迟。补丁复用活动状态与 React 键，允许最小间隔为零，收尾清除滤镜。    | 运行 `pnpm exec vitest run markdown` 和 `node src/renderer/src/lib/markdown-stream.bench.mjs` 核对解析。另在启用动画的示例中用 `pnpm dev` 检查快速追加、列表和局部改写，旧词不重播、新词无积压且结束后无模糊才移除。会话默认关闭动画。 |
| [pdfjs-dist@6.5.438](./pdfjs-dist@6.5.438.patch)                       | PDF.js 全局选区、按键和失焦事件会扫描或改写未被选中的文字层。只跟踪受影响的层，并跳过无变化的 DOM 写入。                     | 运行 `pnpm exec vitest run pdf-text-layer-patch`。升级时同步核对测试中的版本路径和哈希断言。用 `pnpm dev` 测试长 PDF 跨页选取、复制、失焦、外部输入。无关层无多余写入且选区正常后移除。                                                |
| [@xterm/addon-webgl@0.19.0](./@xterm__addon-webgl@0.19.0.patch)        | 空字形样式和多余空格会产生不稳定的 Canvas 字体简写。纹理图集和基础渲染层统一裁剪、过滤空项再拼接，源码、CJS、ESM 同步。      | 运行 `pnpm build:only`，再用 `pnpm dev` 检查 WebGL 终端常规、粗体、斜体、中英文及不同缩放。两个字体构造点及分发入口均正确、字号和字形一致后移除。                                                                                      |
| [react-resizable-panels@4.14.7](./react-resizable-panels@4.14.7.patch) | 指针拖拽时主动聚焦分隔条，抢走编辑器或终端焦点。CJS 和 ESM 均移除这次强制聚焦。                                              | 用 `pnpm dev` 在输入框或终端聚焦后拖动水平、垂直分隔条，直接继续输入，再用 Tab 和方向键调整。指针保留原焦点且键盘调整正常后移除。                                                                                                      |

## 主题探针

从差异包实际解析到的依赖加载，确认回退加载、规范化和缓存。若新版改变入口，先按新版的公开接口调整探针。

```sh
node --input-type=module -e "
  import assert from 'node:assert/strict'
  const entry = new URL('../../theming/dist/index.js', import.meta.resolve('@pierre/diffs'))
  const { createThemeResolver } = await import(entry)
  const resolver = createThemeResolver({
    fallbackLoader: name => ({ name }),
    normalizeTheme: theme => ({ ...theme, normalized: true })
  })
  const first = await resolver.resolveTheme('probe')
  assert.equal(first.normalized, true)
  assert.equal(await resolver.resolveTheme('probe'), first)
"
```
