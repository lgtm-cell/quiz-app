# 答题软件

纯前端刷题工具：导入 Excel 题库 ZIP，按题型答题、自动判分、错题重做、统计导出。
**没有后端**，所有数据（题目、图片、答题记录）都存在浏览器 IndexedDB 里。

## 功能

- **题库导入**：上传 `我的题库.zip`（内含 `题目.xlsx` + `images/`），自动解析 6 种题型，图片压缩为 webp 存库
- **答题**：顺序 / 随机出题，单选、多选、判断、填空、简答、图片题各自的作答方式，提交即判分
- **错题本**：按「最近一次作答」判定错题，弹窗重做，答对自动移出
- **统计**：总做题数、正确率、章节正确率
- **备份**：把库里的题目 + 图片重新打包成原始格式的 ZIP；答题记录导出 CSV

## 技术栈

Vue 3 · TypeScript · Vite · Element Plus · Vue Router（hash）· Pinia · Dexie(IndexedDB) · JSZip · SheetJS(xlsx)

## 本地运行

```bat
npm install
npm run dev        :: http://127.0.0.1:5173/
```

需要 Node.js **≥ 20**（Vite 8 要求）。

## 构建与预览

```bat
npm run build      :: 产出 dist/
npm run preview    :: 预览构建结果 http://127.0.0.1:4173/
```

## 部署

`dist/` 是纯静态文件，可直接放任意静态托管：

- **Vercel**：导入 Git 仓库即可，`vercel.json` 已配置
- **Netlify**：把 `dist` 拖到 Deploys 页面，或连 Git（`netlify.toml` 已配置）
- 子目录部署也没问题（`base: './'` + hash 路由）

详见 [DEPLOY.md](./DEPLOY.md)。

## 数据说明

- 数据只存在**当前浏览器**：换浏览器、清缓存、换域名都会读不到旧数据
- 重要数据请用「备份」页导出 ZIP 留存
- 导出的 ZIP 结构与上传时一致，可以直接重新导入

## 多设备同步（可选）

默认是纯本地版，不同步。要开启云同步需要自己建一个 Supabase 免费项目：

1. https://supabase.com 注册（可用 GitHub 登录）→ New project（Region 选 Singapore / Tokyo）
2. 打开 **SQL Editor**，把 `supabase/schema.sql` 整段贴进去执行
   - 会创建 `sync_spaces` 表
   - RLS 全关，只开放 `sync_pull` / `sync_push` 两个函数，必须知道完整同步码才能读写
3. 项目设置里复制 `Project URL` 和 `anon public key`
4. 复制 `.env.example` 为 `.env.local`，填入这两个值
5. `npm run build` 重新构建并部署

之后在「备份」页就能看到「多设备同步」：生成同步码 → 上传；另一台设备输入同一个码 → 下载。

> 注意：同步是**整份覆盖**（后上传的覆盖云端），不合并多端各自的答题记录。


## 目录结构

```
src/
├── components/QuestionCard.vue   通用题目卡片（6 种题型渲染 + 判题展示）
├── db/index.ts                   Dexie：questions / records / images
├── router/index.ts               路由
├── utils/
│   ├── import.ts                 ZIP + Excel 解析、图片匹配
│   ├── judge.ts                  判题规则
│   ├── export.ts                 xlsx / ZIP / CSV 导出
│   ├── stats.ts                  统计汇总
│   └── image.ts                  Canvas 压缩
└── views/                        Import / Practice / WrongBook / Stats / Backup
```

## 开发约定

见 [PROJECT.md](./PROJECT.md)：数据结构、字段映射、判题规则以该文件为准。
