# 科研工具界面：部署与验收

本次增加了智能工作台中的“科研工具”页。用户可在 MATLAB、Ansys、COMSOL 三种界面间切换，编辑初步项目配置，在当前浏览器保存草稿并导出 JSON。计算按钮在远程计算节点接入前保持禁用；本版本不执行软件求解，也不会上传所选本地文件。

## 本地查看界面

打开 `frontend_api_demo/research-tools-preview.html` 可查看独立预览。建议在项目根目录运行静态文件服务，例如：

```powershell
python -m http.server 8765 --directory frontend_api_demo
```

然后访问 `http://localhost:8765/research-tools-preview.html`，依次切换三个软件和左侧功能栏目，编辑字段并尝试“保存草稿”“导出项目配置”。草稿位于当前浏览器，清除站点数据后会丢失。

## 发布到现有 Railway 项目

1. 备份当前项目和数据库。把交付包解压到现有项目目录，在覆盖文件前检查差异，保留你在部署过程中已经修改过的配置与业务文件。
2. 在项目根目录执行：

   ```powershell
   git status
   git diff --check
   git add -A
   git commit -m "Add research software workspace UI"
   git push origin main
   ```

3. 确认 Railway 服务连接的是该仓库的 `main` 分支，并从项目根目录读取 `railway.json`。该文件使用 `bash deploy/railway_start.sh` 启动服务。
4. 在 Railway 的 Deploy Logs 确认容器启动且 `/api/ready` 健康检查通过。登录平台，打开“智能工作台 → 科研工具”，检查三个界面、草稿保存及 JSON 导出。旧的“仿真集成”入口仍可使用。

本次没有新增数据库迁移或环境变量。实际运行 MATLAB、Ansys 和 COMSOL 还需要持有相应授权的软件计算机、受控的远程任务服务、结果存储以及平台端任务接口；本版本的前端不会向这些软件发送计算请求。
