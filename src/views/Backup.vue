<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { db } from '@/db'
import { buildBankZip, buildRecordsCsv, downloadBlob, timestamp } from '@/utils/export'

const loading = ref(true)
const busy = ref<'' | 'zip' | 'csv'>('')
const progressText = ref('')

const counts = ref({ questions: 0, images: 0, records: 0 })

const canExportBank = computed(() => counts.value.questions > 0)
const canExportCsv = computed(() => counts.value.records > 0)

onMounted(load)

async function load() {
  loading.value = true
  try {
    const [questions, images, records] = await Promise.all([
      db.questions.count(),
      db.images.count(),
      db.records.count(),
    ])
    counts.value = { questions, images, records }
  } finally {
    loading.value = false
  }
}

async function exportBank() {
  if (!canExportBank.value) return
  busy.value = 'zip'
  progressText.value = '准备中…'
  try {
    const [questions, images] = await Promise.all([
      db.questions.toArray(),
      db.images.toArray(),
    ])
    const blob = await buildBankZip(questions, images, (p) => {
      progressText.value = p.message
    })
    downloadBlob(blob, `我的题库_备份_${timestamp()}.zip`)
    progressText.value = ''
    ElMessage.success(`已导出 ${questions.length} 题、${images.length} 张图`)
  } catch (e) {
    console.error('[export] 题库导出失败', e)
    ElMessage.error('导出失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    busy.value = ''
  }
}

async function exportCsv() {
  if (!canExportCsv.value) return
  busy.value = 'csv'
  try {
    const [records, questions] = await Promise.all([db.records.toArray(), db.questions.toArray()])
    const csv = buildRecordsCsv(records, new Map(questions.map((q) => [q.id, q])))
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `答题记录_${timestamp()}.csv`)
    ElMessage.success(`已导出 ${records.length} 条答题记录`)
  } catch (e) {
    console.error('[export] 记录导出失败', e)
    ElMessage.error('导出失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <h2>导出与备份</h2>
      </template>

      <el-skeleton v-if="loading" :rows="3" animated />

      <template v-else>
        <div class="counts">
          <div class="count-item"><b>{{ counts.questions }}</b><span>题目</span></div>
          <div class="count-item"><b>{{ counts.images }}</b><span>图片</span></div>
          <div class="count-item"><b>{{ counts.records }}</b><span>答题记录</span></div>
        </div>

        <div class="block">
          <div class="block-head">
            <div>
              <div class="title">题库备份（ZIP）</div>
              <div class="desc">
                重新打包为 <code>我的题库/题目.xlsx</code> + <code>我的题库/images/*.png</code>，
                表头、列顺序、文件名与你最初上传的包保持一致，可以直接再导入。
              </div>
            </div>
            <el-button type="primary" :disabled="!canExportBank" :loading="busy === 'zip'" @click="exportBank">
              导出题库 ZIP
            </el-button>
          </div>
          <div v-if="busy === 'zip' && progressText" class="progress">{{ progressText }}</div>
        </div>

        <el-divider />

        <div class="block">
          <div class="block-head">
            <div>
              <div class="title">答题记录（CSV）</div>
              <div class="desc">
                导出 records 表：记录ID、题号、题型、章节、题干、我的答案、正确答案、是否正确、作答时间。
                带 UTF-8 BOM，Excel 双击打开不乱码。
              </div>
            </div>
            <el-button :disabled="!canExportCsv" :loading="busy === 'csv'" @click="exportCsv">
              导出记录 CSV
            </el-button>
          </div>
        </div>

        <el-alert
          class="tip"
          type="info"
          :closable="false"
          show-icon
          title="图片说明"
          description="图片在导入时已压缩为 webp 存储；导出时会按原始文件名的扩展名重新编码回 PNG，保证 ZIP 结构可直接复用。"
        />
      </template>
    </el-card>
  </div>
</template>

<style scoped>
h2 {
  margin: 0;
  font-size: 18px;
}

.counts {
  display: flex;
  gap: 32px;
  padding: 4px 0 18px;
}

.count-item {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.count-item b {
  font-size: 26px;
  color: #303133;
}

.count-item span {
  font-size: 13px;
  color: #909399;
}

.block {
  padding: 6px 0;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}

.title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}

.desc {
  font-size: 13px;
  line-height: 1.7;
  color: #909399;
}

.desc code {
  padding: 1px 4px;
  border-radius: 3px;
  background: #f4f4f5;
  color: #606266;
}

.progress {
  margin-top: 10px;
  font-size: 12px;
  color: #409eff;
}

.tip {
  margin-top: 18px;
}
</style>
