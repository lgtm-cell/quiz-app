# 部署说明

纯静态站点：`npm run build` 产出 `dist/`，把整个目录上传到任意静态托管即可。
路由使用 hash 模式（`#/import`），不需要服务端重写规则。

## 已上线地址

- 线上：https://lgtm-cell.github.io/quiz-app/
- 仓库：https://github.com/lgtm-cell/quiz-app

### GitHub Pages 手动更新

```bat
npm run build
:: 把 dist 里的内容推到 gh-pages 分支（需要先把 dist 复制到临时目录并 git init）
git subtree push --prefix dist origin gh-pages
```

> 注意：Pages 默认走 Jekyll，会忽略 `_` 开头的文件（Vite 的 `_plugin-vue_export-helper*.js`），
> 所以 `npm run build` 后会自动生成 `dist/.nojekyll`（见 `scripts/postbuild.mjs`），不要删。

## 本地验证

```bat
npm install
npm run dev        :: 开发：http://127.0.0.1:5173/
npm run build      :: 产出 dist/
npm run preview    :: 本地预览 dist：http://127.0.0.1:4173/
```

## Vercel

1. 把项目推到 GitHub
2. Vercel → Add New Project → 选择仓库
3. Framework Preset 会自动识别 **Vite**（Build Command `npm run build`，Output `dist`）
4. Deploy

仓库里已有 `vercel.json`，即使不自动识别也能正确构建。

## Netlify

方式一（拖拽）：`npm run build` 后把 `dist` 文件夹直接拖到 Netlify 的 Deploys 页面。

方式二（Git 连接）：New site → Import from Git → 选择仓库，`netlify.toml` 已写好：

```
command = "npm run build"
publish = "dist"
```

## 其他静态托管

`dist/` 可放到任何位置（子目录也可以，`vite.config.ts` 里 `base: './'`）：

- GitHub Pages / 对象存储 / Nginx / 宝塔
- 直接双击 `dist/index.html` 不行（ES Module 受 file:// 限制），需要用 http 服务

## 注意事项

- 数据存在浏览器 **IndexedDB** 里，换浏览器 / 清缓存 / 换域名都会「丢数据」，请定期用「备份」页导出 ZIP。
- `dist` 里的资源是相对路径，部署到子目录（如 `https://xxx.com/quiz/`）也能正常加载。
