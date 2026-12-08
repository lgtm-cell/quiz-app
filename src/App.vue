<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()
const active = computed(() => route.path)

const menu = [
  { path: '/import', title: '题库导入' },
  { path: '/practice', title: '答题' },
  { path: '/wrongbook', title: '错题本' },
  { path: '/stats', title: '统计' },
  { path: '/backup', title: '备份' },
]
</script>

<template>
  <el-container class="layout">
    <el-aside width="200px" class="aside">
      <div class="brand">答题软件</div>
      <el-menu :default-active="active" router class="menu">
        <el-menu-item v-for="m in menu" :key="m.path" :index="m.path">
          {{ m.title }}
        </el-menu-item>
      </el-menu>
      <div class="aside-foot">v1.0.0 · 数据存本地浏览器</div>
    </el-aside>

    <el-container>
      <el-header class="header">
        <span class="header-title">{{ route.meta.title ?? '答题软件' }}</span>
        <span class="header-sub">Vue 3 · Vite · Element Plus · Dexie</span>
      </el-header>

      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>
