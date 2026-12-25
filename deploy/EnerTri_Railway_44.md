# EnerTri 4.7.0-webprep.44 升级与试用

适用于现有 GitHub 主分支与 Railway 项目。此版沿用平台的登录、模板库、个人论文库和 AI 费用控制。无需另购第三方写作或填表服务。

## 1　先确认版本

包内的 `enertri_database_platform_v4.7` 是完整源码，`EnerTri_43_to_44.patch` 只含本次变动，`studio_trial` 是离线试用材料。已有 .43 版本建议走补丁路径。不要把解压后的外层文件夹直接放到项目根目录。

1. 为当前 Railway PostgreSQL 和保存上传文件的 Volume 各留一份可恢复备份。记下当前正常运行的提交号。
2. 将下载包解压到桌面上的 `EnerTri44`，使补丁文件直接位于这个目录中。
3. 在 PowerShell 切换到自己的 Git 仓库。下面沿用此前的目录名，若已移动请替换路径。

```powershell
Set-Location "C:\Users\dorae\Desktop\enertri_database_platform_v4.2"
git status
git branch --show-current
git remote -v
Get-Content .\VERSION
git log -1 --oneline
```

确认分支是 Railway 关联的 `main`，工作区干净，版本为 `4.7.0-webprep.43`。有本地修改时先另行保存。旧版本、手工合并过的分支或补丁检查不通过时，请用完整源码逐项比对并保留自己改过的部分。不要删除 .git、.env、挂载卷、媒体目录或数据库。

## 2　检查并应用补丁

```powershell
$patch = Join-Path $env:USERPROFILE "Desktop\EnerTri44\EnerTri_43_to_44.patch"
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw "Pull failed" }
git apply --stat "$patch"
git apply --check --index "$patch"
if ($LASTEXITCODE -ne 0) { throw "Patch conflict. No changes applied." }
git apply --index "$patch"
if ($LASTEXITCODE -ne 0) { throw "Patch failed" }
git diff --cached --check
git diff --cached --stat
git status
```

补丁会将本次改动放入暂存区。若 Git 提示冲突，先看报错指出的文件，不要强制覆盖。检查文件清单后再提交和推送。

```powershell
git commit -m "Add source-based writing and template submission workflows"
if ($LASTEXITCODE -ne 0) { throw "Commit failed" }
git push origin main
git log -1 --oneline
```

只执行 git add 并 push 不会产生新提交。出现连接重置时保留当前提交，网络恢复后重试 push。若使用完整源码手工合并，先核对 git diff，再单独 git add 本次文件，执行相同的 commit 和 push。不要上传测试用论文、密钥或整个压缩包。

## 3　核对 Railway

沿用原服务的数据库连接、Volume、密钥、工作进程和项目根目录。保持 `railway.json` 与 `railpack.json` 生效。此补丁没有修改启动配置。

| 检查位置 | 应看到的结果 |
| --- | --- |
| 对应部署的 Git 提交 | 与刚推送的提交号一致 |
| 预部署命令 | `python /app/backend/scripts/bootstrap.py` |
| 迁移日志 | `v4_7_hardware_designs -> v4_7_studio` |
| 启动命令 | `bash deploy/railway_start.sh` |
| 平台域名后的 `/api/ready` | HTTP 200，ok 为 true，schema.current_revision 和 schema.expected_revision 均为 `v4_7_studio` |

新增 4 张表保存稿件版本、模板配置、个人副本和回执，另为 workspace_files 新增默认关闭的学生写作授权字段。迁移 ID 长 11 字符，预部署会检查整条迁移链的 32 字符上限。无需手动建表、改版本号或扩大数据库字段。若显示旧界面，先确认部署 SHA，再用 Ctrl + F5 刷新。

迁移失败时查看预部署日志中的第一条异常。不要执行 stamp head，不要清库。若迁移未提交，可回到原部署并核对 /api/ready。若迁移已提交，旧服务会检查旧版本号，优先修复并重新发布当前版本。需要还原时先保留升级后的数据，再协调恢复旧提交及匹配的数据库和文件备份。降级会丢失新增的稿件、草稿及回执。

## 4　论文写作

1. 登录普通学生账号，在个人论文知识库上传试用目录的 6 份 study 文件，等待结构化完成。这些文件是合成材料，不得作为科研引用。
2. 点击“基于所选文献写作”，只勾选研究 1 至 5。输入“稀疏观测下的温度场重建综述”，要求中写“比较 300 K 稳态工况下不同测点数量的重建误差”。每次可选 1 至 30 篇。
3. 选择体裁、语言、目标篇幅和参考文献样式。生成大纲后修改章节标题，再确认大纲并逐节生成。未开启外部 AI 时，系统用固定体裁大纲和相关原文摘录，保留原文语言，不自动翻译或扩写。
4. 点击正文中的 [序号] 或展开引文核查。核对原句、页码和单位。研究 1、2、3 的误差应分别为 3.4%、4.4%、5.4%。未选研究 6 的 8.4% 不应出现。PDF 可打开原文页，Word 页码是解析器逻辑页。仅有摘要、OCR、表格和图注分开标识。
5. 点击“保存版本”，可从上方历史版本恢复。更换文献并重拟大纲会开启同一稿件的新版本，旧引文不沿用。原文丢失、授权失效或内容变化后，相关旧版本无法继续生成或导出，需重新选文。
6. 支持 Word、PDF、LaTeX 源码。引文样式使用现有元数据，缺少作者或期刊时不会补造。数字与因果提示基于规则，发表前须核查原文、元数据、单位与研究结论。实验论文的第三节保留为实验结果，只写入本人确认的 UTF-8 TXT 或 CSV 记录，最多 5,000 字。该步骤不调用外部模型。

## 5　在线填写与交付

**教师发布**　教师上传自己的模板，或由管理员处理现有模板。打开“模板库 → 在线填写”，核对候选字段的名称、类型、必填状态和填写人，选定站内审核人，点击“确认并发布”。PDF 可点选页面新增字段，再调整坐标与大小。Word、Excel 可点选可填写的空白位置。再次发布会启用新版本，旧草稿不会自动迁移。先通知在填人员保存副本。

**学生填写**　登录两个不同的普通账号，分别打开同一模板。检查姓名和研究方向，学号由本人输入。选中“阶段进展”等字段，展开“从科研记录起草”，勾选本人已核验的记录，编辑建议后确认采用。仅在有可用记录时出现入口。建议由本地整理记录生成。个人草稿保存在服务器，导师评语和签字栏应设为教师填写。

**预览和提交**　可以直接下载个人副本，也可以进入“预览与提交”。PDF 显示实际文件，Word 和 Excel 显示结构化预览，并提供原格式文件下载核对。检查完整附件、收件人和用途后确认。指定审核人在“模板库 → 提交与审核”填写教师栏并回传。提交人可分别下载原提交件和审核件。教师签字为文字字段，不提供可信电子签章服务。

**样表**　annual-review.docx 可检验合并单元格和日期，monthly.xlsx 可检验下拉框、隐藏表和公式，progress.pdf 可检验页面定位。先用样表确认两个学生互相看不到草稿、教师栏无法越权修改、公共模板仍为空白。提交件和审核件占用数据库空间，应留意用量和备份。

支持 12 MB 以内的 DOCX、XLSX、未加密 PDF。PDF 最多 24 页，扫描识别尝试前 5 页的无文字页，需要 Tesseract 中英文语言包，可手动标注。PDF 导出为写入页面的静态文件。Word 重点支持常规段落、占位符和表格，Excel 支持中小型工作表的可见单元格。复杂嵌套、跨页、控件、外链、绘图、签章及特殊字体请用学校原样表另行验证。原有 PPT 和旧版 Office 的预览与下载入口保留。

## 6　可选配置

### 外部 AI

在 Railway 服务的 Variables 中复用已有 `OPENAI_API_KEY`、`OPENAI_MODEL` 与 `AI_BUDGET_MODEL`，两个模型名应一致。按已开通模型的实际计价设置正数 `AI_INPUT_USD_PER_MILLION` 和 `AI_OUTPUT_USD_PER_MILLION`。确认单次、个人和全局预算后启用 `AI_BUDGET_ENABLED=true`。普通学习账号另需 `STUDENT_WRITING_AI_ENABLED=true`。不要将密钥写进前端或 Git。

只在获授权的公开或内部材料上使用。学生需在上述开关生效后上传论文时勾选“允许外部 AI”，使用时再次明确同意。重复上传不会放宽旧文件的授权，旧文件可继续本地摘录。保密、严格保密、未授权以及知识库策略不允许的论文不会进入外部写作请求。写作仅发送题目、要求和选文片段，实验记录与填表内容不参与写作调用。

### 指定邮箱

默认仅使用下载和站内提交。需要邮箱时由管理员配置下列 Railway 变量，先用校内测试邮箱核对。SMTP 服务须支持隐式 TLS。

| 变量 | 内容 |
| --- | --- |
| FORM_EMAIL_TO | 允许接收文件的地址，多个地址用英文逗号分隔 |
| FORM_SMTP_HOST | 邮件服务器主机名 |
| FORM_SMTP_PORT | 隐式 TLS 端口，默认 465 |
| FORM_SMTP_USER | 邮件登录账号 |
| FORM_SMTP_PASSWORD | 邮箱服务授权凭据 |
| FORM_SMTP_FROM | 发件地址 |

邮箱发送和站内审核是不同目的地。需要教师填写的模板应优先走站内审核。邮件服务器接收不保证进入最终收件箱。同一副本版本重复提交到同一目的地会返回原回执。明确失败可从回执重试，结果不明时应先核查邮件服务器，避免重复发送。

## 7　测试记录

在独立环境验证了 PostgreSQL 从 .43 到 .44 的迁移、权限、版本、原格式文件、失败重试和浏览器流程。外部 AI 与邮件服务均用模拟响应，未对真实学生文件或线上 Railway 服务执行操作。运行预览来自本地虚拟账号与合成材料。
