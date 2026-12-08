import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
// 全局基础样式：先引入 Element Plus，再引入项目样式（后者可覆盖前者）
import 'element-plus/dist/index.css'
import './style.css'
import App from './App.vue'
import router from './router'

const app = createApp(App)

app.use(createPinia())
app.use(router)
// 全局默认尺寸：default（移动端如需更紧凑，后续可改为 small）
app.use(ElementPlus, { locale: zhCn, size: 'default' })

app.mount('#app')
