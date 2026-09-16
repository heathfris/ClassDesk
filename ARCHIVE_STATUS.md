# 腾讯云迁移历史归档

## 状态

腾讯云 CloudBase 迁移已中止。本 worktree 仅用于历史追溯；不得合入 `main`，也不得作为继续迁移、部署或云资源变更的授权依据。

## 来源与清单规则

- 来源 HEAD：`85cd6fc87b8dd22da458af87ae877e6359f6d43d`（`codex/tencent-cloudbase-migration`）
- 唯一源码范围：Task 1 manifest 指定的 43 个文件，路径、计数和 SHA-256 分别见 `archive/tencent-cloudbase-source-paths.txt`、`archive/tencent-cloudbase-source-count.txt` 与 `archive/tencent-cloudbase-source-sha256.txt`。
- 排除和公共静态文件的保留理由见 `archive/tencent-cloudbase-exclusions.md`。其中 `public/` 的 5 个文件无法由允许的输入证明可确定性重建，因此已随 43 个文件保留。

## 边界

- 本归档未执行任何云资源创建、修改、部署或删除；云资源状态未因本归档改变。
- 本归档不证明 ClassDesk V1 已完成，也不证明任何云端实现、迁移、测试或可用性已通过验证。
- 归档只保存 Task 1 判定的唯一源码和可追溯 manifest；不纳入 `node_modules/`、`dist/`、`.wrangler/`、生成 bundle、凭据或真实数据。
