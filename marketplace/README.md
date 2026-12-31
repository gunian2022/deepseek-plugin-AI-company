# 上架到 DeepSeek Harness 插件市场

`deepseek-harness-market`（dsh-market）展示的目录来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。收录一个插件的方式是向该仓库提交一个 PR，新增下面这一个文件：

**已提交的收录 PR**：<https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/28482>（状态以 GitHub 页面为准）


```
data/plugins/gunian2022__deepseek-plugin-AI-company.yml
```

本目录里的 `gunian2022__deepseek-plugin-AI-company.yml` 已经按该格式写好。

## 提交前检查

- GitHub 仓库是公开的：<https://github.com/gunian2022/deepseek-plugin-AI-company>
- 仓库有 `dsh.bundle` 清单（本仓库的 `package.json` 已包含），并带有 `dsh-plugin` topic
- 仓库至少创建满 1 天（CI 自动检查；不足 1 天时 gate 会暂时失败，仓库变老后会自动重跑）
- 仓库里有真实、可运行的代码（本仓库即插件本体）

## 步骤

1. Fork [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。
2. 在 fork 里把 `marketplace/gunian2022__deepseek-plugin-AI-company.yml` 复制为 `data/plugins/gunian2022__deepseek-plugin-AI-company.yml`。
3. 不要修改生成的 README（维护者合并后会重新生成）。
4. 从 fork 的分支向上游 `main` 开 PR，标题例如 `Add gunian2022/deepseek-plugin-AI-company`。
5. 等待 CI 与维护者评审。

收录后，在 DeepSeek Harness 的插件市场（`deepseek-harness-market` / dsh-market）中搜索 `AI Company` 或 `deepseek-plugin-ai-company` 即可找到并安装。也可以给仓库加上 `dsh-plugin` topic，方便市场自动发现。

## 可选：发布 npm 包

```sh
npm login
npm publish
```

发布后用户也可以直接：

```sh
dsh plugin --profile desktop add deepseek-plugin-ai-company
```

注意：新发布的 npm 版本刚发布时可能不会立刻被 `dsh plugin add` 选中（pnpm 会选发布满 24 小时的版本），需要立即试用时可以写明确版本号：`deepseek-plugin-ai-company@0.1.0`。

## 参考

- [awesome-dsh-plugin 贡献指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)
- [DSH 插件索引官方文档](https://deepseek-harness.github.io/deepseek-harness/en/guide/plugin-market)
