# ClassDesk 收口设计

## 目标与非目标

本次目标是统一项目收口口径，明确稳定基线、现役部署方向、腾讯云历史材料的归档边界、删除候选和后续合并门禁。

本设计不实施代码迁移、文件删除、测试、构建、部署或云资源操作，也不授权 commit、merge、push。它不代表 ClassDesk V1 已完成，也不代表云端已完成独立验证。

## 现役事实源

- `submissions` worktree 是当前稳定基线。
- 现役方向为 Cloudflare + `classdesk.date`。
- `workers.dev` 作为回退入口。
- 腾讯云方案已中止、未合并，不进入稳定主线。

## 文档统一范围

后续统一以下文档，使其采用同一事实口径：

- 仓库根目录 `HANDOFF.md`。
- `submissions` 中的 `docs/requirements.md`。
- `submissions` 中的 `docs/architecture.md`。

`HANDOFF.md` 中仍把下一阶段写成“腾讯云迁移准备”、仍要求指导创建 CloudBase 环境、仍把腾讯云 worktree 写成“原地保留待用户处置”，以及“腾讯云迁移完成后再考虑删除 Cloudflare 资源”等旧口径，必须删除或改写。统一后的内容应明确：Cloudflare + `classdesk.date` 是现役方向，`workers.dev` 是海外回退，腾讯云路线已中止；腾讯云源码按本设计归档，云资源保持现状并等待单独授权。

## `main` 精确合入清单

后续获得 merge 授权时，只允许把以下内容合入 `main`：

- `codex/submission-upload` 相对当前 `main` 已有的 4 个提交，按现有顺序为：
  1. `5e978a5 feat: add assignment submission workspace`
  2. `362182b feat: add assignment notes and recycle bin`
  3. `1555826 feat: add assignment submission management`
  4. `85cd6fc fix: support Cloudflare authentication runtime`
- 统一后的根目录 `HANDOFF.md`、`docs/requirements.md`、`docs/architecture.md`。
- 本文件 `docs/superpowers/specs/2026-09-16-classdesk-closeout-design.md`。
- 项目规范明确要求随本次收口保存的必要验证记录；只允许纳入实际产生、已审阅且不含敏感数据的记录，不新增占位记录。

明确排除：腾讯云历史分支及其归档内容、任何生成物，以及腾讯云或 Cloudflare 的云资源状态。归档分支不得通过 merge、cherry-pick 或复制文件进入 `main`。

## 腾讯云归档范围

归档来源固定为 `D:\project_codex\260912_classdesk_flow_schoolwork\.worktrees\tencent-cloudbase`。计划创建的历史分支名称固定为 `codex/archive/tencent-cloudbase-migration`；本文件只记录设计，不创建该分支。

该 worktree 中的唯一源码应归档为明确标注“已中止、不可合入 `main`”的历史材料，包括：

- `cloudbase/migrations/*.sql` 及对应的 `*.test.ts`。
- `server/*.ts` 及其 tests。
- CloudBase 适配涉及的 `src/`、`package.json`、`package-lock.json`、`tsconfig.json`、`tsconfig.server.json`、`.gitignore` 和 `cloudbase/functions/classdesk-api/` 中的 function wrapper 源文件及配置。
- 已中止迁移计划 `docs/superpowers/plans/2026-09-15-tencent-cloudbase-migration.md`。

归档明确排除：`node_modules/`、`dist/`、`.wrangler/`、生成 bundle、经逐项确认由构建复制出的静态发布物、密钥、凭证和真实数据。`cloudbase/functions/classdesk-api/public/` 当前状态为 **unresolved**：只有对其中具体文件逐项证明其由构建生成后，才可把该具体文件列入生成物删除清单；不得把整个目录直接列为可删除对象。

归档执行前必须生成纳入文件的规范化相对路径清单、文件总数和逐文件 SHA-256 清单；归档完成后从历史分支重新生成同样三项并逐项比较。路径清单、文件总数和 SHA-256 清单必须完全一致，差异未解释并解决前不得进入删除阶段。

历史分支必须包含 README 或等效状态说明，明确记录“腾讯云迁移已中止”“仅供历史追溯”“不可合入 `main`”。该状态标记本身属于归档内容，不改变 `main` 合入清单。

归档只保留历史依据，不构成待合并功能，不得进入 `main`。

## 已授权的顺序门禁与删除边界

用户已经明确授权以下顺序：**先归档腾讯云唯一源码并通过归档一致性校验，再删除已确认可重建的生成物**。这是一项顺序门禁：归档分支、状态标记、归档前后路径清单、文件数和 SHA-256 清单未全部完成并一致前，不得开始删除。

通过门禁后可删除的对象仅限已逐项确认可重建的生成物，例如：

- `node_modules/`
- `dist/`
- `.wrangler/`
- 已证明为生成 bundle 的具体文件，例如 `cloudbase/functions/classdesk-api/index.js`
- `cloudbase/functions/classdesk-api/public/` 中逐项证明由构建复制出的具体静态文件

本授权不包括删除腾讯云云资源、整个 `tencent-cloudbase` worktree 或任何分支；这些动作仍须用户另行明确授权。不得因为生成物删除已获授权而扩大到源码、未解决文件、目录整体或其他工作区内容。

## 未决项

- `worker/auth/password.ts` 的通用类型修复已裁决不移植：稳定基线无法复现类型错误，保持业务代码零改动。
- 腾讯云现存云资源如何处置。
- `classdesk.date` 的域名自动续费是否开启及由谁负责核对。

## 合并与推送门禁

任何进入 `main` 或远端的动作均须依次满足：

1. 完成敏感数据检查，确认无真实学生数据、凭据、令牌、作业文件、请假材料或本地数据库进入版本控制。
2. 合入内容与“`main` 精确合入清单”逐项一致，并确认排除项未进入 `main`。
3. 在目标稳定基线上通过相关 tests、typecheck、build 与 diff check，并审阅结果。
4. 用户分别明确授权 commit、merge、push；归档和生成物删除授权不得替代这些 Git 授权，任一 Git 授权也不得替代其他授权。
5. 推送前核对 remote 指向用户确认的 GitHub 私有仓库。

## 可观察完成条件

- 指定三类文档对稳定基线、Cloudflare 现役方向、`workers.dev` 回退和腾讯云中止状态的表述一致。
- `HANDOFF.md` 的旧腾讯云迁移准备、原地待处置和后续迁移口径已删除或改写。
- 腾讯云源码与计划被完整归档；归档前后的路径、文件数和逐文件 SHA-256 清单一致，历史分支明确标注为已中止、仅供追溯且不可合入 `main`。
- 只有归档一致性门禁通过后，才删除已逐项确认可重建的生成物；`cloudbase/functions/classdesk-api/public/` 未被整目录删除。
- 腾讯云云资源、整个 worktree 和分支均保持原状，除非用户另行明确授权。
- 未决项均保留为显式决策点，没有被默认处理。
- `main` 只接收精确合入清单，腾讯云归档内容、生成物和云资源状态均被排除；合并与推送仅在全部门禁通过并获得逐项授权后发生。
- 收口记录明确声明：V1 尚不能仅凭本设计判定完成，云端也尚未独立验证。
