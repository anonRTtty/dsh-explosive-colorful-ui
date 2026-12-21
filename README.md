# Explosive Colorful UI（会爆炸的彩色UI）

给 DeepSeek Harness 输入区的按钮加一层「长按蓄力 → 炸开 → 飞回拼好」的手感动效，
外加侧栏「新建会话」的「拉光成螺旋丸」特效。纯前端 bundle，不写宿主文件、不改宿主元素样式。

*Long-press a button in the composer and it charges, bursts into slices, then re-assembles itself — plus a spiral "rasengan" pulled out of the New Session button. Web bundle only; no host files touched.*

**v1.10.0 · DSH Web Bundle · 只用公开槽位与公开服务 · MIT**

## 演示

![长按发送按钮：蓄力抖动 → 切片炸开 → 飞回拼好](preview.gif)

（真实界面录制，系统级模拟长按；窗口内聊天内容已裁掉，只保留输入区。录的是生成进行中的「停止」态按钮，发送态同一套配色。）

## 三套长按特效

| 按钮 | 配色 | 长按表现 |
|---|---|---|
| 发送 / 停止（含审批卡的「允许一次」） | 蓝紫渐变 `#9db8ff → #5c7cf5`；「拒绝」换成暗红 | 蓄力抖动 + 放大 → 切片炸开飞散 → 飞回逐片拼好 → 同帧换回按钮 |
| 添加文件或调用指令（`+`） | 暗金 | 蓄力旋转（越快）→ 扇形碎片炸开 → 回拼 |
| 智能体团队协作开关 | 紫 | 蓄力抖动（三频正弦，不闪）→ 炸开 → 回拼；只在开态响应 |

三处共用同一套手势窗口（发送 / 停止 / `+` / 审批）：

- **< 140ms 松手**：正常点按（发送、停止生成、打开菜单）。
- **140–550ms 松手**：只收掉蓄力动画，并吞掉这一次 click —— 不发消息、不停生成、不开菜单。
- **≥ 550ms**：触发完整动画；松手之后的那次 click 也会被吞掉，动画放完才把按钮放回来。

蓄力抖动、炸开速度、归位过冲都做了常量化（`SEND_*` / `AUX_*` / `TEAM_*`），
改手感不用碰状态机。

## 「新建会话」的螺旋丸

按下后从按钮拉出一束细光丝跟着指针走；光丝越拉越细，靠近球体最后 1.2 个球径逐渐透明，
到球边完全消失（不会糊住球体）；按满 550ms 成形为一颗螺旋丸（径向球体 + 锥形旋臂 + 呼吸光，
1.15s 一圈，外层发光没有白边）。球贴住指针，出窗口会停在最后位置并自动回家；回位后按钮恢复本色，
不残留青光细框。低于 140ms 算普通点按，照常新建会话。

## 安装

**方式一：设置里添加（本地目录）**

1. 把仓库放到一个固定位置，例如 `~/dsh-plugins/dsh-explosive-colorful-ui`。
2. 桌面端：设置 → 插件 → 添加插件 → 选这个目录。
3. 启用后**彻底退出应用再打开**（见下面「为什么要冷启动」）。

**方式二：写进 profile 依赖（适合自己改源码）**

在 profile 的 `package.json` 里加一行依赖，指向仓库目录：

```json
"dsh-explosive-colorful-ui": "link:~/dsh-plugins/dsh-explosive-colorful-ui"
```

`link:` 让改源码即时生效；但 bundle 的 `rev` 在**启动时**由 `(mtimeMs, ctimeMs, size)` 算出，
响应头带 `immutable` 强缓存 —— 所以每改一次都必须**冷启动**，刷新页面不够。

**无构建步骤、无运行时依赖。** `client.js` 是手写 ESM，宿主直接注入进 `window.__DSH_BOOT__`。

## 依赖的槽位与服务

- 槽位：`conversation.input.right`（团队开关）、`conversation.input.left` /
  输入框「+」按钮（按 composer 内的 class 尾缀 `_add` 识别）、
  发送/停止按钮（composer 内 class 尾缀 `_primary`）、审批卡按钮；
  侧栏「新建会话」行（`div[class*="_newSessionRow"] button[class*="_newSession"]`）。
- 服务：`slots`、`locale`、`sessions`、`remote`、`remote.agentTeams`（任何一项缺失整个 apply 都不跑）。

## 文件

| 文件 | 说明 |
|---|---|
| `client.js` | 全部可见行为（三套特效 + 螺旋丸 + 团队开关），约 224 KB，无构建步骤 |
| `index.js` | 宿主半边（零注册，只为让 `dsh.client` 扫到 bundle） |
| `cordis.patch.yml` | 让插件成为 cordis 树上一行的 patch |
| `locale/{zh,en}.json` | 团队开关的文案 |
| `icon.svg` | 插件图标 |
| `test/client.test.mjs` | 114 项离线回归（最小 React + DOM stub，`node --test test/`） |
| `docs/DETAIL.md` | 行为细节、已知限制、人肉验点、0.3.0 → 1.10.0 逐版本变更记录 |

## 已知限制

- 只做**视觉**：不改宿主的响应时间、过渡时间、布局（不写 `duration` / `delay` / `transform` 给宿主元素）。
- 没有设置页，也没有开关：装上即启用。
- 依赖 CSS `:has()` 隐藏内置的团队协作文档行（Chromium 105+）。
- 按钮隐藏靠 `visibility:hidden`；若宿主把按钮换成别的节点，靠覆盖层自愈收尾。
- 选择器跟着宿主的 class 尾缀走，宿主改 DOM 结构时可能要跟着改。

## 卸载

设置 → 插件 → 停用/移除；或删掉 profile `package.json` 里那一行依赖后重启。

## 许可

MIT。`docs/DETAIL.md` 记了从第一版到现在的每一次手感调整，包括试过又撤掉的方案。