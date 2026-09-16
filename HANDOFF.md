# ClassDesk 稳定基线接手文档

- 稳定功能基线：`codex/submission-upload@85cd6fc`
- 当前方向：Cloudflare + `classdesk.date`
- 回退入口：`*.workers.dev`（仅海外回退）
- 本文不代表 V1 已完成，也不代表本 worktree 已独立完成云端验收。

## 接手范围

ClassDesk 是潍坊学院 2023 级数字媒体技术班实训期间的单班级工作台，用于统一收作业、查看提交、考勤、请假、批量整理文件和导出老师沿用的 Excel。V1 不做通用 LMS、自动批改、催交、多班级或复杂 AI 功能。

全班保留 36 名学生、6 个小组；一至五组当前有 25 名默认应交学生，六组 11 名当前默认不应交学生仍须保留账号和历史记录。任务发布时保存应交名单与组别快照；文件只接受 `.zip`、`.rar`、`.7z`，上限 100 MiB，截止后保留 7×24 小时，提交记录与日志永久保留。完整业务规则以 `docs/requirements.md` 为准。

## 已有与未完成功能

稳定基线已有：账号与角色登录、任务草稿/发布/编辑/回收站、应交名单和组别快照、R2 直传与重新提交、提交状态，以及过期文件和上传尝试清理。

仍未完成：管理员单文件下载、任务批量 ZIP、完成率台账与 Excel、考勤、请假、考勤 Excel、36 人真实名单初始化、班长日志页面与导出。尚未实现的侧边栏入口不得视为可用功能。

## 部署与历史边界

- Cloudflare 的一个 Worker + Static Assets + D1 + 私有 R2 + Cron 是现役架构；正式入口为 `classdesk.date`，`workers.dev` 仅为海外回退。
- WorkBuddy 的云端验收已由项目负责人确认可信；本轮收口未重复云端验证，且不代表 V1 全量验收完成。
- 腾讯云迁移已中止，只保存在 `codex/archive/tencent-cloudbase-migration` 历史归档，不得合入 `main`。
- 本任务未授权删除、变更或部署腾讯云或 Cloudflare 的任何云资源；也未授权 commit、merge、push。

## 继续开发前

1. 阅读根目录 `AGENTS.md`、本文、`docs/requirements.md` 与 `docs/architecture.md`。
2. 检查 `git status`，保留既有用户改动和归档分支边界。
3. 以 `codex/submission-upload@85cd6fc` 继续剩余 V1 功能；每项先满足 `docs/requirements.md` 的对应验收条件。
4. 全班启用前，完成需求文档第 14 节的真实浏览器验收；不得以 WorkBuddy 外部证据替代该验收。

## 数据与授权边界

真实学生资料、模板、作业、导出文件、Cookie、Token 和云服务密钥不得进入 Git。Excel 必须基于模板副本生成，不能覆盖原模板；假条 AI 如未来启用，须先获用户对服务和数据流的明确许可。任何云资源操作、部署、Git commit、merge、push 或归档处理都需要单独明确授权。
