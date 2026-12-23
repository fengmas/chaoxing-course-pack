# 学习通课程资料打包下载

![学习通课程资料打包下载界面](https://i.ibb.co/fGVhJ3Qj/panel-overview.png)

独立用户脚本：`chaoxing-course-pack.user.js`  
当前版本：`1.0.1`  
许可证：MIT

## GitHub 地址

| 用途 | 地址 |
| --- | --- |
| 公开仓库 | [fengmas/chaoxing-course-pack](https://github.com/fengmas/chaoxing-course-pack) |
| 脚本页面 | [chaoxing-course-pack.user.js](https://github.com/fengmas/chaoxing-course-pack/blob/main/chaoxing-course-pack.user.js) |
| 直接安装 | [通过 GitHub Raw 安装脚本](https://github.com/fengmas/chaoxing-course-pack/raw/refs/heads/main/chaoxing-course-pack.user.js) |
| 问题反馈 | [提交 Issue](https://github.com/fengmas/chaoxing-course-pack/issues) |

用于学习通课程“资料”页面：选择当前目录中的文件或文件夹，递归展开子目录，并把多个文件合并成一个 ZIP 下载。脚本运行在浏览器本地，不依赖第三方服务器。

## 功能

1. 进入新版“资料”页时自动切换到旧版资料页，并保存“返回新版”和“禁用自动切换”入口。
2. 读取当前目录及所有分页内容，支持多选、全选和按名称筛选。
3. 选择文件夹时递归扫描子目录，并覆盖多页目录。
4. 逐个文件解析真实下载地址，按 Range 分块读取，再写入同一个 ZIP。
5. 显示当前文件、总进度、失败数量和“取消任务”，下载期间遮罩并锁定资料列表。
6. 支持 Chromium 的流式保存；无法流式保存时回退到内存 ZIP，默认上限 480 MB。
7. 自动清理非法路径字符和重复文件名，保留中文文件名与零字节文件。

## 界面说明

![功能按钮编号标注](https://i.ibb.co/hx3bXMX2/panel-annotated.png)

| 编号 | 控件 | 说明 |
| --- | --- | --- |
| 1 | 筛选当前目录 | 输入关键字，只显示名称匹配的文件或文件夹 |
| 2 | 全选当前目录 | 选中当前列表中显示的项目；筛选后只作用于筛选结果 |
| 3 | 清除选择 | 清空当前选择，不改变服务器上的资料 |
| 4 | 勾选项目 | 文件和文件夹都可以选择；文件夹会递归收集子文件 |
| 5 | 已选项目计数 | 显示当前选择的顶层项目数量 |
| 6 | 开始打包 | 生成一个 ZIP；生成期间会显示进度遮罩并禁用原页面列表 |

> 标注图中的 7 号位置用于说明下载时的临时进度遮罩；该遮罩只在任务执行期间出现，不是普通待机界面的固定控件。

![下载完成后的 ZIP 提示](https://i.ibb.co/spLdHDDK/download-progress.png)

下载结束后会显示任务结果；有失败文件时会显示失败数量。任务执行期间的进度遮罩包含当前文件名和取消按钮。

## 安装

### 脚本猫（ScriptCat）

1. 在 Edge 或 Chrome 中安装脚本猫（ScriptCat）扩展。
2. 打开[直接安装地址](https://github.com/fengmas/chaoxing-course-pack/raw/refs/heads/main/chaoxing-course-pack.user.js)，确认由脚本猫接收安装。
3. 在脚本猫安装弹窗中确认保存并启用。
4. 首次下载时，如果脚本猫询问是否允许访问 `chaoxing.com` 或 `cldisk.com`，选择允许。

### 手动导入

如果浏览器把 `.user.js` 当作普通文本打开：

1. 打开 [脚本页面](https://github.com/fengmas/chaoxing-course-pack/blob/main/chaoxing-course-pack.user.js) 或本地 `chaoxing-course-pack.user.js`。
2. 在脚本猫管理面板中新建脚本。
3. 粘贴全文并保存。
4. 刷新学习通资料页面。

## 使用教程

1. 打开学习通课程，进入“资料”页面。
2. 新版资料页会自动切换到旧版；如果不想切换，可在新版页右下角禁用自动跳转。
3. 点击右下角“打包下载资料”。
4. 在面板中勾选文件、文件夹，或点击“全选当前目录”。
5. 点击“开始打包”，选择 ZIP 保存位置。
6. 保持页面开启直到显示“下载完成”。中途可点击“取消任务”，已生成的未完成文件会被清理。

下载期间浏览器无法绝对阻止用户强制关闭标签页；脚本会显示离开确认提示，并持续显示固定进度遮罩。

## 下载与失败处理

- 下载地址由学习通批量接口即时返回，避免长时间任务复用已过期链接。
- 优先使用 `HEAD` 获取文件大小；当 CDN 返回 `405`、`501` 或不提供 `Content-Range` 时，改用 Range 二分探测。
- 如果服务器不支持分段下载，会使用完整响应写入 ZIP。
- 单个文件写入失败时不会继续拼接错误偏移；会标记任务失败并提供可读错误。
- 未取得下载地址的文件会计入失败数量，其余可下载文件仍会写入 ZIP。
- 单个文件上限 4 GB，ZIP 上限 4 GB，文件数上限 65534。

## 权限与隐私

| 权限 | 用途 |
| --- | --- |
| `GM_xmlhttpRequest` | 请求课程目录、批量下载接口和跨域 CDN 文件 |
| `GM_getValue` / `GM_setValue` | 保存自动跳转设置和返回新版地址 |
| `unsafeWindow` | 读取学习通页面的课程上下文并提供测试桥 |
| `@connect chaoxing.com` | 请求学习通目录与下载接口 |
| `@connect cldisk.com` | 读取课程资料的 CDN 文件 |
| `@connect *` | 兼容学习通返回的其他文件存储域名 |

脚本不会上传文件内容，不会读取账号密码，不会修改课程进度、作业、考试或账号设置。请求只发往当前学习通页面及其 CDN 下载地址。

## 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| 没有“打包下载资料”按钮 | 确认当前在学习资料页，脚本已启用，并刷新页面 |
| 文件夹显示但下载失败 | 检查控制台的 `[学习通资料打包]` 日志；旧版 CDN 可能拒绝 `HEAD`，脚本会自动改用 Range 探测 |
| 提示“未取得下载地址” | 登录状态、课程权限或文件状态可能已变化，重新登录并刷新 |
| 中文文件名显示异常 | 确认使用 UTF-8 解压工具；脚本写入 ZIP 时会设置 UTF-8 文件名标志 |
| 大文件被限制 | Chromium 支持流式保存；不支持时只允许 480 MB 内存 ZIP |
| 保存对话框取消后无反应 | 重新打开选择面板后再次点击“开始打包” |
| 无法切回旧版 | 在新版资料页右下角关闭“禁用自动切换到旧版”后刷新 |

## 浏览器兼容性

| 浏览器 | 推荐管理器 | 支持情况 |
| --- | --- | --- |
| Microsoft Edge | 脚本猫（ScriptCat） | 推荐 |
| Google Chrome | 脚本猫（ScriptCat） | 推荐 |
| Firefox | 脚本猫（ScriptCat） | 支持，流式保存能力取决于浏览器版本 |

## 项目文件

```text
.
├── chaoxing-course-pack.user.js
├── README.md
├── LICENSE
├── tests
│   ├── chaoxing-course-pack.test.mjs
│   └── chaoxing-course-pack.browser.cjs
└── docs
    └── images
        ├── panel-overview.png
        ├── panel-annotated.png
        └── download-progress.png
```

## 本地验证

```powershell
node --check chaoxing-course-pack.user.js
node tests/chaoxing-course-pack.test.mjs
```

浏览器端到端测试需要本机 Node.js、Python 与 Playwright：

```powershell
$env:NODE_PATH = '<你的 Playwright node_modules 路径>'
node tests/chaoxing-course-pack.browser.cjs
```

测试会验证旧版目录解析、批量地址配对、`HEAD 405` 后的 Range 大小探测、零字节文件、Range 分块读取以及 Python `zipfile` 解包结果。

## 版本记录

### 1.0.1

- 修复 CDN `HEAD` 返回 `405/501` 时文件夹下载失败。
- 增加 `Content-Range` 解析和 Range 二分大小探测。
- 支持零字节文件和服务器不支持分段下载时的完整响应回退。
- 增加浏览器端到端 ZIP 解包测试。

### 1.0.0

- 独立实现课程资料目录扫描、文件夹递归、多选和单 ZIP 打包。
- 增加自动跳转旧版、返回新版和自动跳转开关。
- 增加进度遮罩、取消任务、失败统计和离开页面提醒。

## 许可证

MIT
