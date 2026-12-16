import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/import' },
  {
    path: '/import',
    name: 'Import',
    component: () => import('@/views/Import.vue'),
    meta: { title: '题库导入' },
  },
  {
    path: '/practice',
    name: 'Practice',
    component: () => import('@/views/Practice.vue'),
    meta: { title: '答题' },
  },
  {
    path: '/wrongbook',
    name: 'WrongBook',
    component: () => import('@/views/WrongBook.vue'),
    meta: { title: '错题本' },
  },
  {
    path: '/stats',
    name: 'Stats',
    component: () => import('@/views/Stats.vue'),
    meta: { title: '学习统计' },
  },
  {
    path: '/backup',
    name: 'Backup',
    component: () => import('@/views/Backup.vue'),
    meta: { title: '导出与备份' },
  },
  {
    path: '/prompt',
    name: 'Prompt',
    component: () => import('@/views/Prompt.vue'),
    meta: { title: 'AI提示词' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/import' },
]

const router = createRouter({
  // hash 模式：静态托管 / 直接双击打开都不会 404
  history: createWebHashHistory(),
  routes,
})

router.afterEach((to) => {
  const title = (to.meta.title as string | undefined) ?? '答题软件'
  document.title = `${title} · 答题软件`
})

export default router
