# 硬件方案设计：部署与验收

## 本次功能

登录后打开“智能工作台 → 科研工具 → 硬件方案设计”。输入项目名称和需求，选择“温湿度与环境气压采集”或“通用低压控制器”，点击“生成并保存草稿”。方案保存在 PostgreSQL，只有创建者可查看、编辑、删除和导出。器件和接线可手工增删改；JSON 导出包含当前编辑内容，Excel 导出会先保存修改，打印窗口可另存为 PDF。

已有 AI 权限的账户可勾选“AI 生成方案”，并单独同意把当前需求发送给配置的外部 AI。此模式沿用平台已有的 `OPENAI_API_KEY`、模型与预算控制设置；未配置或费用保护未启用时会返回错误，模板模式不受影响。生成的器件、引脚和价格均需人工核对；模板仅涵盖低压实验室原型，不提供动力系统或氢气管路设计。

## Railway 发布

1. 备份数据库和当前仓库；把更新包中的文件与正在使用的项目逐项比对后复制，不覆盖你另行维护的环境变量。
2. 在项目根目录执行：

   ```powershell
   git status
   git diff --check
   git add -A
   git commit -m "Add hardware design workspace"
   git push origin main
   ```

3. Railway 继续使用项目根目录的 `railway.json`。其预部署命令执行 `backend/scripts/bootstrap.py`，迁移从 `v4_7_teacher_role` 升级到 `v4_7_hardware_designs`（迁移 ID 20 字符）。不要手工改写 `alembic_version`。
4. 查看 Deploy Logs 中的新迁移及服务启动结果，并检查 `/api/ready`。登录普通用户，生成一个草稿、编辑器件和接线、保存后导出 Excel；再用另一个账户确认看不到该草稿。

## 预览

在项目根目录运行：

```powershell
python -m http.server 8765 --directory frontend_api_demo
```

打开 `http://localhost:8765/hardware-design-preview.html`。该预览使用从真实接口生成的示例数据，供查看页面和编辑交互；其中的保存只在演示页内生效。正式使用请登录平台。
