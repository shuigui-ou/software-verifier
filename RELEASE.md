# software-verifier · GitHub 发布配置（v1.0.0）

> 仓库：https://github.com/shuigui-ou/software-verifier
> 本文档给「发布美化」与「发下一版」用，内容可直接复制粘贴到 GitHub 网页端。

---

## 1. About 描述（仓库主页 ⚙ → Description）

```
像真人一样按说明书把软件功能全量验证一遍：解析说明书 → 本机无头 Edge/Electron/小程序/Appium 真机走查 → 截图+抓错+断言 → 出 ✅/❌ 报告。只验证不修复，带自进化知识库与贡献回流。
```

## 2. Topics（仓库主页 ⚙ → Topics，逐个添加）

```
software-testing
automation
ai-agent
self-improving
end-to-end-testing
playwright
verification
skill
```

## 3. Release v1.0.0 发布说明（Releases → Draft a new release）

- Tag：`v1.0.0`（基于 `master`）
- Title：`v1.0.0 · 软件功能全量验证器`
- 正文（直接复制）：

```markdown
## 软件功能全量验证器 v1.0.0

像真人一样按说明书把软件功能**全量验证**一遍，产出 ✅/❌ 报告。

### 核心特性
- 🚫 **只验证不修复**：跑完一次即出报告，是否修复由人决策（铁律）。
- 🤖 **多驱动**：`browser`（默认，无头 Edge）/ `electron` / `miniprogram` / `appium`。
- 📜 **步骤 DSL**：`clickText` / `clickSel` / `fillSel` / `fillNear` / `wait` / `exec` / `screenshot` / `assert` / `ai`。
- 💡 **自进化**：每次跑完把踩的坑沉淀成可复用解法；命中已知坑报告附解法，未命中自动建新坑。
- 🤝 **贡献回流**：本地新坑 `contribute.cjs --make` 打包 → 维护者 `--merge` 合并进共享 playbook。

### 快速开始
\`\`\`bash
node verify.cjs --spec your-spec.json --url http://localhost:3000 --ui-only
\`\`\`

### 配套
- 已上架 SkillHub：https://skillhub.cn/skills/software-verifier
- 许可：MIT
```

---

## 4. v1.0.1 预填清单（发下一版时逐项勾）

- [ ] 合并社区 PR / `contribute.cjs --merge <bundle>`（新增/修正坑）
- [ ] `node evolve.cjs --regen` 重算 Playbook（如坑有变动）
- [ ] 跑一次真实验证确认 18/18 仍通过（回归）
- [ ] 更新 `SKILL.md` 版本号 `version: 1.0.1`
- [ ] 本地提交：
      \`\`\`bash
      git add -A
      git commit -m "bump: v1.0.1 <一句话改动>"
      git tag v1.0.1
      git push && git push --tags
      \`\`\`
- [ ] 重新打包上架 SkillHub：`node pack.cjs` → skillhub.cn 重新上传 zip（图标表单单独传），版本 +0.0.1
- [ ] 在 GitHub 发 `v1.0.1` Release（套用第 3 节格式，更新标题与改动点）
- [ ] README / SkillHub 页面同步新版本号

---

## 5. 网页端操作路径速查

- **Topics / About**：仓库首页右上角 ⚙（About 旁的齿轮）
- **Release**：仓库首页 → 右侧 `Releases` → `Draft a new release`
- **打 Tag**：Release 页面 Tag 下拉填 `v1.0.0` 并选 `master` 作为 target

---

## 6. 无 git 通道：`gh api` 内容接口直传（GFW 环境首选）

本机 `git push` 到 github.com 可能被阻断，且可能缺 Git for Windows。可行替代：用 `gh api` 的 contents 接口逐文件上传（`gh auth login` 后即可）。推荐直接跑配套脚本 **`../gh_publish.py`**（逐文件上传；幂等：仓库已存在则跳过建仓、文件已存在则取 sha 后更新；支持 `--dry-run` 先出新增/更新清单）与 **`../gh_release.py`**（打 tag + 建 Release，纯 API；同样支持 `--dry-run`）。

### ⚠️ 关键坑：大文件不能用 `-f content=<base64>`

`gh api -X PUT ... -f content=<b64>` 会把整段 base64 放进命令行参数，**超过 Windows 命令行长度上限（约 32KB）即失败**——一个 500KB 的 PNG base64 后约 700KB，必挂。

正确做法：把请求体写成临时 JSON 文件，用 `--input` 传：

```bash
# body.json = {"message":"add icon.png","content":"<base64>","sha":"<若已存在>"}
gh api -X PUT repos/OWNER/REPO/contents/icon.png --input body.json
```

`gh_publish.py` 已按此实现（每个文件一个临时 body，用完即删）；`gh_release.py` 建 Release 走同一模式。

### Release / Topics 也走 API（免网页）

```bash
gh release create v1.3.0 --repo OWNER/REPO --title "v1.3.0 · <标题>" --notes-file NOTES.md
gh api -X PUT repos/OWNER/REPO/topics -H "Accept: application/vnd.github.mercy-preview+json" \
  -f names[]=software-testing -f names[]=automation ...
```

> v1.4.5 实测路径：tag 与 Release 都由 `../gh_release.py` 经纯 API 完成（POST `git/refs` → POST `releases`），**不依赖本地 git 仓库**。

### 校验（上传后务必核对，别只看"上传成功"）

```bash
gh api repos/OWNER/REPO --jq '.full_name+" | default_branch="+.default_branch'
gh api repos/OWNER/REPO/contents/SKILL.md --jq '.content'   # base64 解码后确认 version 正确
```

---

## 7. v1.4.0 Release 说明（已发，套用此格式发下一版）

> Tag：`v1.4.0`（基于 `master`）；Title：`v1.4.0 · 软件功能全量验证器`
> 同步方式：`gh_publish.py`（gh api contents 接口，58 文件 ok=58 fail=0）；Release 用纯 `gh api`（POST git/refs + POST releases）。

```markdown
## 软件功能全量验证器 v1.4.0

**去守门员化（G/P/I 双线贯通 + 读侧闭环）**

agent-evolution 不再只当 E 类错误的守门员：

- 新增 **期望落差(G) / 计划偏离(P) / 悬挂未完结(I)** 三类信号接入进化账本并落盘；
- 外部解法经 `advisory` 读回 `verify.cjs` 报告的「进化提示」段；
- 资料 → 经验 → 行为真正闭合成环，**解除只写不读**。

仓库已同步全部源码（lib/ 内 vendored 引擎与内核、evolution-host.cjs、verify.cjs 等 58 个文件）。

详见 `EVOLUTION.md` 与 `SKILL.md` 顶部说明。
```

> 注：`gh release create` 在本机（无 git repo）会报 `failed to run git: not a git repository`，改为 `gh api -X POST repos/OWNER/REPO/git/refs`（body `{ref:"refs/tags/v1.4.0",sha:<master 最新 commit sha>}`）+ `gh api -X POST repos/OWNER/REPO/releases`（body `{tag_name, name, body, target_commitish:"master"}`）。

---

## 8. v1.4.5 Release 说明（已发 2026-09-23）

> Tag：`v1.4.5`（基于 `master`）；Title：`v1.4.5 · 声称即实现 + download 真根因`
> 同步方式：`gh_publish.py`（gh api contents 接口，71 文件 ok=71 fail=0，耗时 238s）；Release 用 `gh_release.py`（纯 `gh api`：POST git/refs 打 tag → POST releases；不依赖本地 git 仓库）。tag `v1.4.5` → `6dccdf6382b9`。
> **发版前置**：GitHub 远端 SKILL.md 目前落后（1.4.3），v1.4.4/v1.4.5 需一并同步；SkillHub 需重传 zip（无图片，纯文本）。

```markdown
## 软件功能全量验证器 v1.4.5

**声称即实现 · 去掉"文档写了、代码没做"**

审计发现 spec 表格里列着的 `api` / `openapi` / `download` 三类步骤与断言，引擎实际落到"未实现"兜底分支。本版补齐为真实现，且**每项都有探针证据**（不是"文件存在"）：

- `api` 步骤/断言 —— PASS（需 `--allow-api` 显式开启）；
- `openapi` 断言 —— PASS（按 OpenAPI 文档做契约校验）；
- `download` 步骤 —— PASS，真实捕获到 40 字节文件并校验大小。

**download 的真根因**：此前必然 12s 超时，曾被归为"无头环境限制"。裸 playwright A/B 对照否证了该假设——事件确实派发（事件数=1）却没接到，根因是 `waitForEvent('download')` 注册在 `click` 之后，事件在点击期间已错过。修法：注册提前到 click 之前。

**打包加固**：市场包不再收录 `.bak_*` 等补丁残留（此前会把修复前代码发给消费者）。

**知识库**：新增坑条目 1 条（合计 52 条 / 1288 命中 / 43 条已共享），并在同一次对照中修正 1 条既有误配（短通用 pattern 抢走无关文本归属）。

```

---

## 9. v1.4.6 Release 说明（已发 2026-09-23）

> Tag：`v1.4.6`（基于 `master`）；Title：`v1.4.6 · 公开产物隐私修复`
> 同步方式：**仓库重建**（旧历史自始即含私有项目名，且 GitHub 上移出分支的提交仍可按 sha 访问，故只清 HEAD 不够）；推送用 `gh_publish.py`，tag/Release 用 `gh_release.py`。
> **发版前置**：SkillHub 需重传 zip（无图片，纯文本）；图标未换不必重传。

```markdown
## 软件功能全量验证器 v1.4.6

**公开产物隐私修复 —— 坑库不再携带私有宿主名**

**背景**：内容级审计发现，随包发布/上架的 `evolution/pitfalls.json`（52 条中 43 条已共享）里 `apps` 字段携带真实私有宿主名，与 `evolve.cjs` 文档中「坑库只存失败模式、剥离被测软件名」的承诺冲突。

**真根因（A/B 对照）**：`evolve.cjs` 在「命中已知坑」分支执行 `p.apps.push(r.name)`，与同文件新建坑写 `apps: ['<anon>']` 自相矛盾。同一夹具两臂对照：修复前写入 `["<真实宿主名>"]`（复现缺陷），修复后写入 `["<anon>"]`；两臂都确实发生写入，排除"没触发"的假绿。原始宿主名仍按设计只留本地 `learnings.jsonl`。

**修法**：新增 `APP_PLACEHOLDER` 常量统一新建/累加两处；把匿名化收口到 `contribute.sanitizePit`（make/share/merge 的唯一必经点），放行占位符与公开域名、其余归 `<anon>`；单测 30 项全绿，含 8 条反例防止规则退化成"全洗白"。

**存量清洗**：坑库 15 处真实名匿名化（条目数/命中数/共享数不变）；实名示例改名为 `examples/demo-spec.json` 并同步引用；4 处注释去点名。

**发布面加固**：运行态文件（`learnings.jsonl` / `evolution.md` / `last-evolution.json` / `contrib-ledger.json`）只留本地并已从仓库移除；三端门禁新增泄漏断言，远端含不可发布路径即报错（此前无感，是该问题长期潜伏的原因）。

**发布面二次加固（仓库重建当轮补获）**：

- `SKILL.md`「运行底座」段曾直接写出**本机绝对路径（含 Windows 账户名）**——既是隐私泄漏，内容本身也已过期（真实加载路径由 `PW_CORE` 决定）。改为描述 `PW_CORE` 契约，并声明**包内不硬编码任何本机绝对路径**。
- `skillhub.yaml` 的 `version` 停留在 `1.4.0`（`release.cjs:86` 本就负责同步它，历次发版漏跑）。已同步为 `1.4.6`，三处版本声明点（`SKILL.md` / `skillhub.yaml` / `skillhub_meta.json`）一致。
- 这两处**不在**上一轮审计的覆盖范围内：当时只查「私有项目名」与两个版本点；换成三面扫描（安装树 / 暂存树 / 包内 zip）后才暴露。

**仓库重建处置**：旧仓库历史自 v1.0.0 起即含实名内容，且 GitHub 上"移出分支"的提交仍可按 sha 匿名访问，故只清 HEAD 不够。处置：旧库改名为 `software-verifier-legacy` 并转私有（保留历史档案），同名公开库重建后仅推入清洗后的 71 个文件。公开面复核：未登录访问 legacy 的元数据/文件/分支全部 404，而同批公开库对照组返回 200（证明探测通道有效，404 不是误判）。

**知识库**：52 条 / 1288 命中 / 43 条已共享（本次只做匿名化，未增删条目）。
```


## 10. v1.12.4 Release 说明（已发 2026-12-23）

> Tag：`v1.12.4`（基于 `master`）；Title：`v1.12.4 · 层结构（先造层再操作）`
> 同步方式：`gh_publish.py`（102 文件 ok=102 fail=0）+ `gh_release.py --version 1.12.4`。
> **发版前置**：SkillHub 需重传 zip（无图片，纯文本）。

```markdown
## 软件功能全量验证器 v1.12.4

（版本号说明：上一轮已用 1.12.2/1.12.3 在 SkillHub 落地过文档补全；本轮层结构首次落地统一升到 1.12.4，避免与平台 1.12.3 版本回退。）

**层结构 —— 先造层再操作，点击坐标来自层 bbox**

**背景**：按 `D:\屏幕视觉` 宪章「任何要求，优先造层」，os 驱动进入未见界面的第一步是把界面切成层并落盘；此前 UIA 平铺 units + bounds 中心点击 + 写死 `clickAt` 坐标，属宪章判定的「跑偏」做法。

**层号（确定性口径，不依赖 VLM）**：L1 = 顶层容器（面积 ≥ 60% 窗口包络，或包含 ≥ 70% 其他元素）／L2 = 中间容器／L3 = 叶子（按钮、输入框、文本）。

**层资产**：`layers/layer_<window_class>.json`（`SV_LAYER_DIR` 可覆盖），字段 `{ref, role, name, layer, bbox, automation_id, class_name}` + `layer_totals` + `image_size/origin/scale`；只存几何不存截图。跨应用只复用方法、不复用层实例（按 `window_class` 精确匹配）。

**三态**：无资产 → 需造层（默认授权）；有资产且未 stale → `layer_reuse` 不重造；窗口尺寸变化 > 2px → `stale` 提示重造。

**命令行**：`--layer-build` 强制造层；`--layer` 只复用层；新增 `layer` 步骤（返回 `layer_totals`）；点击步骤记录 `coord_source: layer_bbox | uia_bounds`。

**修根因（本轮真机暴露）**：verify 启动段传 string「记事本」给 `setTarget`，而 `setTarget` 直接存 string → `ensureLayer` 检查 `target.title` 为 undefined → 报 `LAYER_NO_TARGET`。修法：`setTarget` 归一化（string → `{title, hwnd:null}`；object 保留）。同轮修 `os-input.cjs close()`：Windows 上 child.kill 后管道/句柄仍挂住事件循环 → verify 跑完 4 分钟不退出；修法：close 摘 listener + stdin.end + kill + SIGKILL + unref。

**真机证据**：`verify.cjs --driver os --os-input --target 记事本` → `result.layer={ok:true,source:'layer_reuse',reused:true,stale:false,layer_totals:{1:1,2:3,3:16},window_class:'Notepad'}`；步骤记录 `layer:layer_bbox` / `clickText:layer_bbox`；F01 PASS、exit 0；新增 `test/os-layer.test.cjs` 6/6 通过。
```
