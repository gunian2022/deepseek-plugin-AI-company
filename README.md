# AI 公司 · AI Company

![AI Company icon](assets/icon.png)

在 DeepSeek Harness 里经营一家虚拟 AI 公司：创建岗位、招聘员工 agent（每位员工是一个独立的可见会话）、设置 token 月薪与公司月度预算、派发目标，并让 CEO agent 按周期自动巡检、委派目标与汇报。

Run a virtual AI company inside DeepSeek Harness: hire employee agents as visible sessions, set monthly token salaries and a company budget, manage positions and objectives, and let a CEO agent run a periodic loop under owner approvals. All data stays local; the plugin makes no outbound network calls.

## 功能

- **公司**：公司名称、使命、月度 token 预算（默认 1,000,000 tokens/月）、自动巡检开关与间隔（默认 30 分钟，最小 5 分钟）。
- **岗位**：岗位模板与建议月薪。首次启动内置 CEO、产品经理、工程师、设计师、市场运营五个岗位，可增删改。
- **团队**：招聘、调薪、解雇、打开员工会话。每位员工是一个独立的 DSH 会话，拥有自己的角色提示词。
- **工资（token）**：设置员工月薪（tokens/月）。在岗员工月薪之和不得超过公司月度预算；招聘与调薪都受此约束。工资是插件内部的 token 预算设定，用于预算与账本，不涉及外部付款。
- **用量账本与硬预算**：监听员工会话的 `assistant/message` 用量，按「新增输入 + 输出 + 缓存写入」累计（缓存命中不计入），记入公司当月用量与账本，按自然月重置。达到月度预算后取消正在运行的员工会话并暂停派发；提高预算或下月重置后恢复。
- **目标**：创建目标并指派给员工或 CEO，可「立即执行」；员工用 `company_report` 汇报，状态更新为 in_progress / done / blocked。
- **审批**：单次招聘月薪超过公司月度预算的 20%，以及所有解雇，都会生成待审批项，必须由老板在 UI 中批准。
- **CEO 自动巡检**：开启后按间隔向 CEO 发送巡检提示，CEO 可以查看公司现状、委派目标、招聘员工、汇报。巡检只在 DSH 进程存活时运行。
- **CEO / 员工专属工具**：

  | 工具 | 可用者 | 作用 |
  | --- | --- | --- |
  | `company_info` | CEO、员工 | 查看预算与用量、团队、岗位、目标、待审批事项 |
  | `company_report` | CEO、员工 | 汇报目标进展或结果（员工只能汇报分配给自己的目标） |
  | `company_hire` | CEO | 招聘新员工（超过预算 20% 需审批；CEO 职位需空缺） |
  | `company_assign` | CEO | 创建目标并派发，或改派 / 重新派发已有目标 |
  | `company_fire` | CEO | 发起解雇审批（老板批准后生效） |

## 安装

需要 DeepSeek Harness `0.2.2-rc.5` 或更高的 `0.2.x` 版本。安装后如果界面没有立刻出现，刷新页面或重启 DSH Desktop。

### 从 GitHub 安装

```sh
dsh plugin --profile desktop add "git+https://github.com/gunian2022/deepseek-plugin-AI-company.git"
```

### 从本地目录安装

```sh
git clone https://github.com/gunian2022/deepseek-plugin-AI-company.git
dsh plugin --profile desktop add "F:/Projects/deepseek-plugin-AI-company"
```

也可以在 DSH 的 **Plugins → Add plugin** 中选择这个本地目录。

> `desktop` 是 DSH Desktop 的 profile 名；使用 `dsh web` 时通常是 `web`。把上面的 profile 换成你自己的即可。

### 从 npm 安装（发布后）

```sh
dsh plugin --profile desktop add deepseek-plugin-ai-company
```

## 使用

1. 打开侧边栏的 **AI 公司**。
2. 在「设置」确认公司名、使命与月度预算。
3. 到「团队」招聘一位 CEO（角色选 CEO）；在「岗位」里维护岗位模板。
4. 招聘员工；在「目标」里写下目标并指派给员工或 CEO，点「立即执行」。
5. 点击员工的「打开对话」可以直接看到 agent 的工作与结果；开启「自动巡检」后 CEO 会周期性推进公司目标。
6. 单次招聘月薪超过预算 20% 或发起解雇时，到「审批」页同意或拒绝。

## 数据

- 状态文件：`<DSH 默认工作目录>/AI-Company/.dsh-ai-company/company.json`
- 公司工作区：`<DSH 默认工作目录>/AI-Company/<公司名>/`
- 员工的会话与消息就是普通的 DSH 会话，可在会话列表中找到。

在 DSH Desktop 中，默认工作目录通常是 `~/.dsh/profiles/desktop`。

## 安全与权限

- 界面使用本机同源的 `GET /ai-company/api/state` 和 `POST /ai-company/api/op` 两个路由；请求必须通过 DSH connection 鉴权与同源校验。
- 审批只能在老板的 UI 中处理；agent 工具无法批准自己发起的审批。
- 插件不发起外网请求、不收集遥测；所有数据只写入上面的本地路径。

## 限制（M1）

- 只支持一家公司（单实例）。
- 目标执行是异步的：派发后不会等待员工完成；进展通过「打开对话」、`company_report` 和目标状态查看。
- 用量只统计员工自有会话，不包含其可能派生的子代理会话。
- 预算是硬上限：达到月度预算后系统取消员工会话并暂停派发；已排队的消息在取消后仍可能继续运行，因此派发入口也会拦截。
- 招聘按自然月工资计入预算；当前没有按天折算。
- 自动巡检运行在 DSH 进程存活期间；DSH 关闭后不会触发。
- 工资只是插件内部的 token 设定与账本，不构成真实费用结算。

## 开发

无运行时依赖，只需要 Node.js。

```sh
node --check index.js
node --check client.js
node test/plugin.test.mjs   # 35 项 host 侧检查（stubbed Cordis 上下文）
```

## 发布到插件市场

本仓库带有提交到 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（`deepseek-harness-market` 市场的目录源）的条目文件与步骤，见 [`marketplace/README.md`](marketplace/README.md)。

## 许可

[MIT](LICENSE) © 2026 gunian2022
