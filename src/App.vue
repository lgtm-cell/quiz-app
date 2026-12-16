<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { ensureDefaultBank } from '@/utils/banks'

onMounted(() => {
  // 升级后第一次打开：把现有题库登记为默认题库；并校正当前题库 id
  ensureDefaultBank().catch((e) => console.error('[banks] 初始化失败', e))
})

const route = useRoute()
const active = computed(() => route.path)

const menu = [
  { path: '/import', title: '题库导入', short: '导入' },
  { path: '/practice', title: '答题', short: '答题' },
  { path: '/wrongbook', title: '错题本', short: '错题' },
  { path: '/stats', title: '统计', short: '统计' },
  { path: '/backup', title: '备份', short: '备份' },
  { path: '/prompt', title: 'AI提示词', short: 'AI' },
]
</script>

<template>
  <el-container class="layout">
    <!-- 桌面 / 平板：左侧导航 -->
    <el-aside class="aside">
      <div class="brand">答题软件</div>
      <el-menu :default-active="active" router class="menu">
        <el-menu-item v-for="m in menu" :key="m.path" :index="m.path">
          {{ m.title }}
        </el-menu-item>
      </el-menu>
      <div class="aside-foot">
        <svg
          class="foot-icon"
          viewBox="0 0 24 24"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <span>v1.0.0 · 数据存本地浏览器</span>
      </div>
    </el-aside>

    <el-container class="body">
      <el-header class="header">
        <span class="header-title">{{ route.meta.title ?? '答题软件' }}</span>
        <span class="header-sub">数据保存在本地设备</span>
      </el-header>

      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>

    <!-- 手机：底部导航 -->
    <nav class="bottom-nav">
      <router-link
        v-for="m in menu"
        :key="m.path"
        :to="m.path"
        class="bottom-item"
        :class="{ active: active === m.path }"
      >
        {{ m.short }}
      </router-link>
    </nav>
  </el-container>
</template>
