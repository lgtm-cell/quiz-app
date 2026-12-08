// 构建后处理：GitHub Pages 默认用 Jekyll，会忽略以 _ 开头的文件（Vite 的 _plugin-vue_export-helper*.js），
// 必须放一个 .nojekyll 才能正常访问。
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

writeFileSync(join(process.cwd(), 'dist', '.nojekyll'), '')
console.log('[postbuild] dist/.nojekyll 已生成')
