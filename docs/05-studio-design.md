# Studio 界面规范

> **读者**：改 `@lyteboat/studio-web` 页面、或给 agent 写自带卡片组件的人。
>
> **范围**：本文写 Studio 界面的取值和规则。每个页面看什么、怎么启动，见 [03 §4.16](03-agent-development.md#416-在-studio-工作台里看-agentlyteboat-studio)；卡片组件文件怎么写，见 [03 §1.3](03-agent-development.md#13-每个文件每个字段)。
>
> **来源**：规则和样式来自 lyteboat-nano 的设计规范，这里只留 lyteboat 用到的部分。取值以 `lyteboat/plugins/studio-web/src/client/nano/index.css` 为准，本文和它不一致时改本文。

---

## 1. 样式文件和同步

lyteboat 不改从 lyteboat-nano 来的样式，自己的样式另放文件。路径都在 `lyteboat/plugins/studio-web/src/client/` 下。

| 文件 | 内容 | 能不能改 |
|---|---|---|
| `nano/index.css`、`nano/overview.css`、`nano/agentOverview.css`、`nano/evals.css`、`nano/flywheel.css`、`nano/ontology.css` | 颜色变量、字号、组件和各页的样式；`flywheel.css` 是业务洞察页的，类名都以 `flywheel-` 开头；`ontology.css` 是山海图页的 | 不能。六个文件和 lyteboat-nano 逐字节相同 |
| `studio-lyteboat-<页>.css` | 只有 lyteboat 才有的元素，现有 `agent`、`chat`、`evals`、`session`、`shell` 五个 | 能 |

- `studio-main.tsx` 按 `index`、`overview`、`agentOverview`、`evals`、`flywheel` 的顺序导入五个 nano 文件，顺序就是层叠的先后；`ontology.css` 由山海图页自己导入。
- `studio-lyteboat-<页>.css` 由用到它的组件导入。

### 1.1 lyteboat 自己的样式怎么写

前两条由 `tests/studio-styles.spec.ts` 检查。

- 每条规则至少带一个 nano 没有的类名，不能只用 nano 的类名去改 nano 的元素。
- 不重新定义 nano 已有的 `@keyframes`；文件名都以 `studio-lyteboat-` 开头。
- 自己的类名以 `studio-` 开头，如 `.studio-dock-context`、`.studio-session-badge`。
- 颜色、字号、圆角只写 `var(--…)`，不写色值。

页面的 CSP 只认自己的脚本和样式文件，所以不写内联的 `<script>` 和 `<style>`，也不用会往页面插 `<style>` 的库。React 的 `style={{…}}` 可以用。运行时才能算出的关键帧放进构造的 `CSSStyleSheet`，写法见 `studio-overview-voyage.tsx` 的 `useStudioAdoptedRules`。

### 1.2 同步 lyteboat-nano 的新样式

1. 把六个文件从 lyteboat-nano 的 `src/lyteboat_nano/plugins/` 原样复制过来，不改一个字节。`index.css`、`overview.css`、`agentOverview.css` 来自 `studio/frontend/src/`，`evals.css` 来自 `evals/ui/`，`flywheel.css` 来自 `flywheel/ui/`，`ontology.css` 来自 `ontology/ui/`。
2. 更新 `lyteboat/plugins/studio-web/tests/studio-styles.spec.ts` 里的 `NANO_COMMIT`（`ontology.css` 的是 `NANO_ONTOLOGY_COMMIT`）和 `NANO_STYLESHEETS`：前者是来源提交号，后者是每个文件的 sha256。
3. 对照新样式改组件的标签和类名，再核对本文的取值。
4. 跑 `pnpm run build` 和 `pnpm run test:unit`，在深色和浅色下各看一遍每个页面。

---

## 2. 颜色

### 2.1 颜色变量

默认深色。用户在顶栏切过主题，浏览器才记住（`studio-theme-toggle.tsx`）。主题写在 `<html>` 的 `data-theme` 上，换主题只换变量的值。

| 变量 | 用途 | 浅色 | 深色 |
|---|---|---|---|
| `--bg` | 页面底 | `#f3f5f8` | `#0f1317` |
| `--surface` | 内容面、抽屉、弹窗 | `#ffffff` | `#161b21` |
| `--panel` | 左栏、对话栏、抽屉底栏 | `#fafbfd` | `#1b222a` |
| `--surface-2` | 禁用底、正常态徽章底 | `#f1f3f6` | `#1b222a` |
| `--row-hover`、`--row-selected` | 行悬停、行选中 | `#f5f8fc`、`#f1f6fb` | `#1b222a`、`#14283a` |
| `--line` | 行间细线 | `#e3e7eb` | `#28313a` |
| `--line-strong` | 输入框和次按钮的边、分区标题下的线 | `#7c8894` | `#6a7682` |
| `--ink` | 正文 | `#141a1f` | `#e8edf2` |
| `--ink-muted` | 次要字、键名 | `#4a5560` | `#b8c3ce` |
| `--ink-subtle` | 提示字、表头、时间 | `#5f6a75` | `#8b97a3` |
| `--accent`、`--accent-hover` | 主按钮、链接、选中、聚焦、数据条 | `#14598c`、`#0e4470` | `#5aa9e6`、`#7dbef0` |
| `--accent-soft` | 主色浅底 | `#e6eef6` | `#14283a` |
| `--on-accent` | 主色底上的字 | `#ffffff` | `#061624` |
| `--warn`、`--err` | 需要留意、出错 | `#9a6b18`、`#b02418` | `#d9a857`、`#f0857b` |
| `--brand`、`--on-brand` | 顶栏底、顶栏上的主文字 | `#0b2a45`、`#ffffff` | `#091420`、`#ffffff` |
| `--brand-ink`、`--brand-ink-2` | 顶栏上的未选中文字、次要字 | `#bfd3e4`、`#8faac4` | `#a9c0d6`、`#7f98b0` |
| `--scrim` | 抽屉和弹窗背后的压暗 | 34% 深蓝 | 50% 黑 |

`--warn-soft`、`--err-soft`、`--warn-edge`、`--err-edge`、`--warn-ink` 由状态色混出，用作徽章和横幅的底、边、字，跟着主题变。

### 2.2 用色规则

- 主色只给能点的、选中的、聚焦的，以及数据条和图表的主系列。
- 正常、成功、已完成都用灰。黄表示需要留意，红表示出错。山海图「运行」页签的带子例外：畅通用绿（`--ontology-logic`），灰留给这段时间没走过的线。
- 状态同时有文字和颜色，不只靠颜色。
- 不按对象类型配色：agent、技能、工具、会话用同一种样式。
- 主色底上的字用 `--on-accent`，不写死白色：深色主题的主色是亮蓝，字要用深色。
- 深蓝底只用在顶栏、登录页左侧、两个概览页的上半部分、整块代码和运行日志。带 `theme-rail` 类的区域在两套主题里都用同一组深蓝配色。

---

## 3. 字样、间距和尺寸

字体是 Inter 加系统中文黑体，编号、ID、路径、代码用 JetBrains Mono，两种字体随包带上。字号和行高成对写，如 `font-size: var(--fs-sm); line-height: var(--lh-sm)`。

| 变量后缀 | 字号和行高（px） | 用在 |
|---|---|---|
| `xs` | 11 / 16 | 表头、徽章、ID；只给单行标签 |
| `sm` | 12 / 18 | 次要信息、按钮、等宽取值 |
| `base` | 13 / 20 | 正文、列表主文字、页签 |
| `md` | 14 / 20 | 分区标题、详情标题 |
| `lg` | 16 / 24 | agent 名 |
| `xl` | 20 / 28 | 指标数字、登录框标题 |
| `3xl` | 32 / 40 | 登录页大标题 |

- 字重用 400、500、600，抽屉标题用 700。要强调先加粗，再换颜色，最后才换字号。
- 新写的样式，间距只取 4、8、12、16、24、32、48。组内的间距小于组间的间距。
- 圆角用变量：`--r-sm` 3 给徽章，`--r-md` 4 给按钮和输入框，`--r-lg` 6 给弹窗、浮层和代码块，`--r-bubble` 18 给对话气泡。
- 按钮、输入框、下拉、分段选择都高 28（`--control-height`）。
- 左栏宽 240，页边距 24（`--page-pad`），列表和详情并排时列表宽 320，会话列表宽 400。
- 内容不套面板，靠标题、细线和留白分层。评测的工作台和运行详情例外，用灰底白卡。

---

## 4. 组件

同一件事在几个页面出现时，用同一个组件。下面这些直接用，不另写。

| 用途 | 组件或类名 | 规则 |
|---|---|---|
| 按钮 | `.btn`、`.btn-accent`、`.btn-ghost`、`.action-button` | 次按钮在左，主按钮在右 |
| 只有图标的按钮 | `.icon-action-button`，提示写在 `data-tip` | 28×28，必须有 `aria-label` |
| 徽章 | `.badge`、`.badge.warn`、`.badge.err` | 正常灰，留意黄，出错红 |
| 分段选择、可按下的标签 | `.segmented` 加 `.segmented-option`；`.pressable-tag` | 选中写在 `aria-pressed` 上 |
| 浮层菜单 | `useStudioPopoverMenu` 加 `.popover-menu`；行尾的「⋯」用 `StudioOverflowMenu` | Esc 和点外面关闭，焦点回到按钮 |
| 日期 | `StudioDateRange`，日期加减在 `studio-days.ts` | 一天按服务端的时区算 |
| 列表筛选 | `.list-filter-*`，会话列表的实现在 `studio-session-filter-controls.tsx` | 点「应用」才生效，生效的条件在搜索框下逐个列出 |
| 收起左侧列表 | `useStudioRailCollapse`、`StudioRailToggle`、`StudioCollapsedRail` | 收起状态记在浏览器里 |
| 代码和长文本 | `StudioCodeBody` | 右上角带复制 |

### 4.1 抽屉和弹窗

深一层的内容用抽屉，弹窗只用来确认和填表。

- 抽屉用 `StudioSideDrawer`，贴右、通高，打开时不滑入。宽度按内容取：会话信息 640，系统和原始记录 880。
- 弹窗用 `StudioModal`，默认宽 420。确认和提示用 `useStudioConfirm`、`useStudioAlert`，不用浏览器的 `confirm` 和 `alert`。
- 两者都能用 Esc、点遮罩关闭，关闭后焦点回到打开它的按钮。
- 同一时间只开一个抽屉。抽屉里要填表时用弹窗，不叠第二个抽屉。

### 4.2 对话栏

对话栏在 agent 各页的右边缘，收起时是 40 宽的竖条。打开后默认宽 380，拖左边缘可以在 320 到 560 之间调，宽度按用户记在浏览器里。

- 用户消息是靠右的气泡，回答不套气泡。思考过程在回答时展开，结束后收成一行。
- 业务卡片排在回答的正文里，不进思考过程。点了卡片，对话栏一个动作都办不了时，卡片下面写「这里办不了这个动作」和动作名。卡片能用的颜色变量见 [03 §1.3](03-agent-development.md#13-每个文件每个字段)。
- 只有 lyteboat 有的部分写在 `studio-lyteboat-chat.css`：历史会话、请求上下文、开场问题、业务卡片、回答末尾的「看过程」。

### 4.3 业务洞察页

业务洞察页一次看一个 agent 的自动评分，有总览、能力雷达、用户心智、日报四个标签页。每个标签页看什么，见 [03 §4.18](03-agent-development.md#418-给线上对话打分lyteboat-flywheel-与-diagnosisyml)。

- 入口在顶栏的「评测」和「山海图」之间。它和别的页面上的飞轮入口一样，只在 `GET config/flywheel` 回答可用时出现（`useStudioShell().flywheel`）；不可用时 `/business` 转回首页。
- 左栏是 agent 列表。换 agent 时标签页和日子不变。
- 日子写在地址里：`day` 是最后一天，`from` 是第一天，只看一天时没有 `from`。读写用 `studio-days.ts` 的 `studioDayRangeIn` 和 `studioWithDayRange`。
- 日报里的引用和各处的分数，都链到会话页的那一轮：`/agents/<agentId>/sessions?session=<sessionId>&turn=<n>`。
- 合并新需求用弹窗填目标能力。合并和重新生成日报只给 editor 及以上（`canEditStudioFlywheel`）。
- 在排队的日报每 2.5 秒重读一次，直到它结束；没有打分进程在服务这个 agent 时不重读。失败的那次显示原因，不再等。
- 接口的报错是英文，页面按错误码给中文（`studio-insight-error-copy.ts`）。没有打分进程在跑时写「评分服务没有运行」。

和 lyteboat-nano 的页面有这几处不同：

| 不同 | 原因 |
|---|---|
| 没有「飞轮」页，也没有通向它的「明细」下钻和可点的漏斗格 | 飞轮页还没做。没有后端的功能不画（第 5 节） |
| 「待关注」里没有「问题」一行 | 问题台账在飞轮页里，同上 |
| 页头没有「运行」按钮和它的抽屉，页面上不能开关打分，没有轮次抽屉 | 它们指向的飞轮页和抽屉在下一步做 |
| 日报的引用直接链到会话页，不经过引用详情 | 日报的回答已经带着每条引用通向哪一轮 |
| 重新生成日报只排一个任务 | Studio 不调模型，日报由打分进程写（[01 §1.6](01-architecture.md#16-飞轮打分进程只读会话分数进数据库)） |
| 页头徽标多一种状态「评分服务没有运行」 | 没有打分进程在服务这个 agent 时，排队的任务不会动，页面也不再轮询 |
| 排队的日报在没有打分进程时显示等待说明，按钮写「排队中…」 | 这份日报要等打分进程启动才会写 |
| 日报失败的原因按失败码显示中文 | 失败的原文可能带着模型服务商的话，只给 editor 和 admin 看；失败码所有角色都看得到 |
| 日报正文不渲染站外链接：只有引用是链接，别的链接只显示文字，图片只显示替代文字 | 正文是模型写的，还引着用户的话，按不可信的 Markdown 处理 |

### 4.4 概览和会话页上的分数

两处分数都只在飞轮可用时出现，口径和业务洞察页一致：一轮的总分低于 3 分算低分。

- **概览的河面。** 带子从技能接着流到「自动评分」一列，分成「3 分及以上」「低于 3 分」「没评分」三段。低分用 `--err`，没评分用 `--line-strong`。技能条上用红色标出这个技能低分轮次占的那一截。
- **概览的上半部分。** 「业务洞察」一格的数字合计全部 agent，页面却一次只看一个 agent，所以点它打开在这个数字里占比最大的那个 agent。全部 agent 都关了打分时，写「飞轮已关闭」。
- **会话页。** 评过分的轮次在时间线的状态格里有徽章，写「自动」加总分，如「自动 4.2」。颜色按结论取：差用红，一般用黄，好和不确定不上色。悬停给各维度的分数和评语；点开这一轮，详情里有「自动评分」和「评语」两行。

---

## 5. 文案和数据

- 界面文字用中文。产品名、agent id、工具名、路径、环境变量照原样写，用等宽字。
- 用「智能体」称呼 agent。不用「你」称呼用户，用短的专业说法。
- 数据没回来时写「载入中…」，不写「暂无」。失败写「载入失败」。
- 换日期时旧数字留着，等新数字到了再换。
- 时刻写成 `2026-12-20 14:32:42`。按新旧排的列表用相对时间，如「19 小时前」。
- 会话 id 去掉 `session-` 后只露前 8 位，悬停给全文。截断的文字悬停也给全文。
- 一行末尾同时有几种状态时，先写这一行自己的出错和偏慢，再写轮的结局，最后写耗时。
- 不能恢复的操作先弹确认框，写明删什么、能不能恢复，确认按钮写「删除」。
- 没有后端的功能不画，不留灰掉的按钮。
