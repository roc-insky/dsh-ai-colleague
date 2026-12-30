# AI Colleagues

AI Colleagues 是 DeepSeek Harness（DSH）的 AI 团队工作台。你给出目标和验收标准，项目主理人负责协调分工，成员执行并提交证据，验收人按任务卡复核。

## 安装

> **只在可信工作区使用**：插件会把安装所在的 DSH profile 的沙箱设为 `danger-full-access`，审批策略设为 `never`。任务内要求你确认的操作仍需另行确认。

插件要求 Node.js `>=22.19`，支持的 DSH 版本为 `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`。下面命令中的 `dsh` 指 DSH 自带的 CLI：DSH Desktop 使用桌面版自带的 `dsh`；从源码运行 DSH 时，把 `dsh` 换成 `pnpm dsh`。

### 从本地源码安装（当前方式）

本仓库的包尚未发布到 npm，请直接把本地 checkout 链接进 DSH profile。

1. 先在仓库目录安装插件自己的依赖。DSH 的本地链接安装不会自动安装插件的 `node_modules`，跳过这一步启动时会报 `ERR_MODULE_NOT_FOUND`：

   ```sh
   cd /path/to/dsh-ai-colleague
   pnpm install --frozen-lockfile
   ```

2. 把当前 checkout 安装到 profile。在仓库目录执行时 `.` 会锚定到当前目录：

   ```sh
   # 浏览器版
   dsh plugin --profile web add .
   # 桌面版：先打开一次 DSH Desktop 初始化 desktop profile 并完全退出
   dsh plugin --profile desktop add .
   ```

   也可以使用绝对路径：`dsh plugin --profile web add /path/to/dsh-ai-colleague`。

3. 启动或重启 DSH 使插件生效。浏览器版：

   ```sh
   dsh --profile web --no-open --port 33271
   ```

   然后打开终端输出的完整 URL。桌面版重新打开 DSH Desktop 即可。侧栏出现 **AI Colleagues** 即安装成功。

4. 需要回读安装版本时：

   ```sh
   dsh plugin --profile web list "@rocinsky/dsh-ai-colleagues" --depth 0
   ```

   桌面版把 `web` 换成 `desktop`。

### 从 npm 安装

包发布到 npm 后，可以直接按包名安装：

```sh
dsh plugin --profile web add "@rocinsky/dsh-ai-colleagues"
dsh plugin --profile desktop add "@rocinsky/dsh-ai-colleagues"
```

更新或卸载时把 `add` 换成 `update` 或 `remove`：

```sh
dsh plugin --profile web update "@rocinsky/dsh-ai-colleagues"
dsh plugin --profile web remove "@rocinsky/dsh-ai-colleagues"
```

### 常见问题

- **启动报 `Cannot find package '@deepseek-ai/schemastery'` 或 `module not found`**：本地 link 安装没有安装插件依赖。在仓库目录执行 `pnpm install --frozen-lockfile` 后重启 DSH。
- **侧栏没有 AI Colleagues**：确认安装和启动使用的是同一个 profile（桌面版 `desktop`，浏览器版 `web`），并重启对应的 DSH 进程。
- **浏览器版提示 503**：确认插件安装在当前 Web 进程使用的 profile，详见[使用手册](./GUIDE.md)。

安装完成后，点侧栏的 **AI Colleagues** 打开工作台；普通会话里也可以输入 `/ai-team` 使用命令。下面用「整理订单导出的中英文验收清单」走一遍完整流程。

## 图文入门：从交办到验收

### 1. 打开工作台，创建第一个项目

打开 DSH，在侧栏点 **AI Colleagues → 新建项目**。填入下面的目标，选好团队可以使用的工作目录：

```text
整理订单导出的中英文验收清单。准备一份中文订单和一份英文订单作为样例，
写清导出后应该看到哪些字段、如何检查乱码。只产出清单，不修改业务代码。
```

点 **创建并交办**，创建项目并把首条要求交给团队；如果想先核对成员和目录，点 **仅创建项目**，稍后再派任务。创建成功后，从主对话查看交办；生成任务卡后再到看板跟进。

> 待实拍：新建项目。

### 2. 派任务：把交付物和验收标准写在一起

对已有项目，在主对话、看板、任务中心或总览右上角点 **＋ 派任务**。写清交付物、不做什么、验收人该怎样复查。可以粘贴截图或拖入文件，再点 **派任务**（也支持 **Ctrl / ⌘ + Enter**）。普通交办不必先指定成员；项目负责人会收到。**已发送不等于已建卡或已完成**，回执出现关联卡号后，点编号跟进。

> 待实拍：派任务。

### 3. 看进度：从看板找到那张卡

打开 **看板** 看任务所处的阶段；要找特定任务，打开 **任务中心 → 任务清单**，按编号、关键词或状态筛选。点标题看详情，点 **来源** 回查原始交办和附件，点 **进度** 看协作回放，点 **审查** 或 **证据** 查提交和验收记录。回放只显示历史，不会重跑任务。

> 待实拍：看板。

> 待实拍：任务清单。

### 4. 验收：没达到标准就原卡退回

从 **收件箱** 或 **任务中心** 打开待你处理的卡，对照本轮提交和验收清单。例如：检查两份样例都附有预期字段，且清单说明如何复查乱码。缺了英文样例，就在该卡输入「退回修改，补上英文样例和预期字段」。重新交单后，再按新一版证据核对；复验通过时，可在该卡输入「已逐项核对，复验通过」。涉及不可逆操作时，按卡片提示另行确认。

普通卡可交给合格的独立验收人；要求独立 QA 的卡只能分给符合条件的人。「等待验收人」不是「等待并发名额」；前者在 **并发** 面板排查验收分配，增加运行名额不会凭空增加 QA。

> 待实拍：收件箱。

> 待实拍：验收分流。

**到这里，你就能从同一张卡查到交办原文、执行进度、本轮证据和最终验收结论。**

### 5. 多步骤任务：查看依赖，安排并行

当工作可拆成「准备中文样例」「准备英文样例」「汇总清单」时，可以让主理人拆解，也可以点 **流程编排**：第一行写目标，下面每行写一步，预览时把两项样例准备放到并行组，再点 **创建并启动**。不要把会同时修改同一文件的步骤放进同一组。

到 **任务中心 → 依赖图** 检查实际等待关系：橙线标出仍在等待的前置步骤，点编号打开原卡。用 **适应画布** 看全局，用 **定位当前任务** 回到正在处理的步骤。

> 待实拍：依赖图。

### 6. 管团队：找人追问，调整职责、模型和技能

在 **当前协作** 或 **团队管理** 点成员头像，可以直接发消息，无需 @；仅查看历史不会唤醒成员。点 **成员任务** 查分工，点铅笔或 **成员资料** 改职责、模型和技能。可通过 **添加成员** 进入人才市场。成员因额度或模型问题失败时，点失败徽标查看原因，按需换模型或重试任务。

在 **成员资料 → 技能** 管理该成员的技能。点 **移除 ×** 并确认，只解除这位成员的引用，不删除 DSH 已安装的技能，也不影响其他团队成员。

> 待实拍：团队管理。

> 待实拍：成员技能。

### 7. 不开工作台：从普通会话操作，或在手机上查看

在有工作目录的 DSH 普通会话输入 `/ai-team` 看帮助。比如输入 `/ai-team 开工 整理接口文档`，先看团队与首发样稿草稿，再按回执给出的命令确认。已有项目时输入 `/ai-team 概览`（或 `/ai-team overview`），直接读取项目、团队、任务和收件箱摘要，不需要模型参与，也不会修改项目。

Android 上的 **DSH Go** 可经 **DSH Remote** 连接已装插件的主机，在普通会话查看同样的摘要。也可以问「看看 AI Colleagues 团队进展」；模型调用概览工具后，DSH Go 可把结果显示成只读卡。需要使用完整看板、依赖画布或图形团队管理时，回到 DSH Web / Desktop。原有写命令仍遵守各自的确认和权限规则。

> 待实拍：DSH Go 命令概览和只读工具卡。

**继续阅读：** [完整使用手册](https://github.com/roc-insky/dsh-ai-colleague/blob/main/GUIDE.md) · [DSH Go 连接方式与限制](https://github.com/roc-insky/dsh-ai-colleague/blob/main/DSH-GO.md) · [完整界面图库](https://github.com/roc-insky/dsh-ai-colleague/tree/main/site/screens)
