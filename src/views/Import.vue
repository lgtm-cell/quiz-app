<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadFile } from 'element-plus'
import { checkDb, db, type BankMeta, type DbStatus } from '@/db'
import { formatBytes } from '@/utils/image'
import { parseBank, type ParsedBank, type ParseProgress } from '@/utils/import'
import { useIsMobile } from '@/composables/useIsMobile'
import {
  addBankFromImport,
  deleteBank as deleteBankApi,
  ensureDefaultBank,
  getActiveBankId,
  listBanks,
  renameBank as renameBankApi,
  switchBank,
} from '@/utils/banks'

const isMobile = useIsMobile()

const parsing = ref(false)
const importing = ref(false)
const progress = ref({ percent: 0, message: '' })
// 注意：必须用 shallowRef。解析结果里含 Blob，若被 Vue 包成响应式 Proxy，
// IndexedDB 的 structured clone 会抛 DataCloneError（#<Object> could not be cloned）。
const result = shallowRef<ParsedBank | null>(null)
const parseError = ref('')
const dbStatus = ref<DbStatus | null>(null)
const importedCount = ref<number | null>(null)

/** key -> objectURL，用于导入前的图片预览 */
const imageUrls = ref(new Map<string, string>())
const fileName = ref('')

const previewQuestions = computed(() => result.value?.questions.slice(0, 10) ?? [])
const hasBlockingIssues = computed(() => (result.value?.issues.length ?? 0) > 0)
const typeStats = computed(() =>
  Object.entries(result.value?.stats.byType ?? {}).sort((a, b) => b[1] - a[1]),
)

async function refreshDbStatus() {
  try {
    dbStatus.value = await checkDb()
  } catch {
    dbStatus.value = null
  }
}

/* ---------------- 多题库 ---------------- */

const banks = ref<BankMeta[]>([])
const activeBankId = ref(getActiveBankId())
const bankBusy = ref('')

async function loadBanks() {
  try {
    banks.value = await listBanks()
    activeBankId.value = getActiveBankId()
  } catch (e) {
    console.error('[banks] 读取失败', e)
    banks.value = []
  }
}

onMounted(async () => {
  try {
    await ensureDefaultBank()
  } catch (e) {
    console.error('[banks] 初始化失败', e)
  }
  await Promise.all([refreshDbStatus(), loadBanks()])
})

onBeforeUnmount(() => {
  for (const url of imageUrls.value.values()) URL.revokeObjectURL(url)
  imageUrls.value.clear()
})

function resetPreview() {
  for (const url of imageUrls.value.values()) URL.revokeObjectURL(url)
  imageUrls.value = new Map()
  result.value = null
  parseError.value = ''
  importedCount.value = null
  progress.value = { percent: 0, message: '' }
}

function onProgress(p: ParseProgress) {
  const ratio = p.total > 0 ? p.current / p.total : 0
  const base = p.phase === 'unzip' ? 5 : p.phase === 'parse' ? 20 : p.phase === 'image' ? 25 : 100
  const span = p.phase === 'unzip' ? 15 : p.phase === 'parse' ? 5 : p.phase === 'image' ? 70 : 0
  progress.value = { percent: Math.min(100, Math.round(base + span * ratio)), message: p.message }
}

async function onFileChange(uploadFile: UploadFile) {
  const raw = uploadFile.raw
  if (!raw) return
  if (!/\.zip$/i.test(raw.name)) {
    ElMessage.error('请上传 .zip 压缩包（我的题库.zip）')
    return
  }

  resetPreview()
  fileName.value = raw.name
  parsing.value = true
  progress.value = { percent: 0, message: '准备中…' }

  try {
    const parsed = await parseBank(raw, onProgress)
    result.value = parsed

    // 建预览 URL（同一 key 只建一次）
    const urls = new Map<string, string>()
    for (const img of parsed.images) urls.set(img.key, URL.createObjectURL(img.blob))
    imageUrls.value = urls

    if (parsed.issues.length) {
      ElMessage.warning(`解析完成，但有 ${parsed.issues.length} 个问题需要处理`)
    } else {
      ElMessage.success(`解析完成：${parsed.questions.length} 题、${parsed.images.length} 张图`)
    }
  } catch (e) {
    parseError.value = e instanceof Error ? e.message : String(e)
    ElMessage.error(parseError.value)
  } finally {
    parsing.value = false
    progress.value = { percent: 100, message: '完成' }
  }
}

async function confirmImport() {
  const parsed = result.value
  if (!parsed) return
  if (hasBlockingIssues.value) {
    ElMessage.error('存在阻断性问题（如缺图），请修复 ZIP 后重新上传')
    return
  }

  importing.value = true
  try {
    const existing = await db.questions.count()
    if (existing > 0) {
      await ElMessageBox.confirm(
        `当前题库已有 ${existing} 道题。导入会新建一个题库并切换过去，旧题库会保留，可随时在题库列表里切回。`,
        '导入为新题库',
        { type: 'info', confirmButtonText: '导入并切换', cancelButtonText: '取消' },
      )
    }

    const baseName = fileName.value.replace(/\.zip$/i, '').trim() || '导入题库'
    const meta = await addBankFromImport(baseName, parsed.questions, parsed.images)

    importedCount.value = parsed.questions.length
    await Promise.all([refreshDbStatus(), loadBanks()])
    ElMessage.success(`已导入为题库「${meta.name}」：${parsed.questions.length} 题、${parsed.images.length} 张图`)
  } catch (e) {
    // 用户点了取消也会走到这里
    if (e !== 'cancel' && e !== 'close') {
      console.error('[import] 写入失败', e)
      ElMessage.error(e instanceof Error ? e.message : String(e))
    }
  } finally {
    importing.value = false
  }
}

function fmtBankTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function switchToBank(b: BankMeta) {
  if (b.id === activeBankId.value || bankBusy.value) return
  try {
    await ElMessageBox.confirm(
      `切换到「${b.name}」？当前题库的答题进度与记录会自动保存，然后加载该题库的题目、图片和记录。`,
      '切换题库',
      { type: 'info', confirmButtonText: '切换', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  bankBusy.value = `switch:${b.id}`
  try {
    await switchBank(b.id)
    await Promise.all([loadBanks(), refreshDbStatus()])
    ElMessage.success(`已切换到「${b.name}」`)
  } catch (e) {
    console.error('[banks] 切换失败', e)
    ElMessage.error('切换失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    bankBusy.value = ''
  }
}

async function renameBankAction(b: BankMeta) {
  let name = ''
  try {
    const res = await ElMessageBox.prompt('输入新的题库名称', '重命名题库', {
      inputValue: b.name,
      confirmButtonText: '保存',
      cancelButtonText: '取消',
      inputValidator: (v: string) => (v && v.trim() ? true : '名称不能为空'),
    })
    name = res.value
  } catch {
    return
  }
  try {
    await renameBankApi(b.id, name)
    await loadBanks()
    ElMessage.success('已重命名')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function removeBankAction(b: BankMeta) {
  try {
    await ElMessageBox.confirm(
      `删除题库「${b.name}」？其中的题目、图片和答题记录都会一起删除，不可恢复。`,
      '删除题库',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  bankBusy.value = `delete:${b.id}`
  try {
    await deleteBankApi(b.id)
    await loadBanks()
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    bankBusy.value = ''
  }
}

function imageUrl(key: string): string | undefined {
  return imageUrls.value.get(key)
}
</script>

<template>
  <div class="page">
    <el-card shadow="never" class="bank-card">
      <template #header>
        <div class="card-head">
          <span class="bank-title">我的题库<span class="bank-hint">按导入先后固定编号</span></span>
          <el-tag v-if="banks.length" size="small" type="info">共 {{ banks.length }} 套</el-tag>
        </div>
      </template>

      <div v-if="!banks.length" class="muted">还没有题库，导入一个 ZIP 开始吧</div>
      <div v-else class="bank-list">
        <div
          v-for="(b, index) in banks"
          :key="b.id"
          class="bank-item"
          :class="{ 'is-active': b.id === activeBankId }"
        >
          <div class="bank-main">
            <div class="bank-name-row">
              <span class="bank-index" :title="`第 ${index + 1} 套（按导入先后固定编号）`">
                第{{ index + 1 }}套
              </span>
              <span class="bank-name">{{ b.name }}</span>
              <el-tag v-if="b.id === activeBankId" size="small" type="success">当前使用</el-tag>
            </div>
            <div class="bank-meta">
              {{ b.questionCount }} 题 · {{ b.imageCount }} 图 · {{ b.recordCount }} 条记录
              <span class="bank-time">导入于 {{ fmtBankTime(b.createdAt) }}</span>
            </div>
          </div>
          <div class="bank-ops">
            <el-button
              v-if="b.id !== activeBankId"
              size="small"
              type="primary"
              :loading="bankBusy === 'switch:' + b.id"
              @click="switchToBank(b)"
            >
              切换
            </el-button>
            <el-button size="small" text @click="renameBankAction(b)">重命名</el-button>
            <el-button
              v-if="b.id !== activeBankId"
              size="small"
              text
              type="danger"
              :loading="bankBusy === 'delete:' + b.id"
              @click="removeBankAction(b)"
            >
              删除
            </el-button>
          </div>
        </div>
      </div>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <h2>题库导入</h2>
          <el-tag v-if="dbStatus" size="small" type="info">
            当前库内 {{ dbStatus.questionCount }} 题 · {{ dbStatus.imageCount }} 图
          </el-tag>
        </div>
      </template>

      <el-upload
        drag
        accept=".zip"
        :auto-upload="false"
        :show-file-list="false"
        :disabled="parsing || importing"
        :on-change="onFileChange"
      >
        <div class="upload-inner">
          <div class="upload-icon">📦</div>
          <div class="upload-text">把 <b>我的题库.zip</b> 拖到这里，或点击选择文件</div>
          <div class="upload-tip">ZIP 内需包含 题目.xlsx 与 images/ 目录</div>
        </div>
      </el-upload>

      <el-progress
        v-if="parsing"
        class="progress"
        :percentage="progress.percent"
        :stroke-width="10"
        striped
        striped-flow
      />
      <div v-if="parsing" class="progress-msg">{{ progress.message }}</div>
      <div v-if="fileName && !parsing" class="file-name">已选择：{{ fileName }}</div>

      <el-alert
        v-if="parseError"
        class="mt12"
        type="error"
        :closable="false"
        show-icon
        :title="`解析失败：${parseError}`"
      />
    </el-card>

    <template v-if="result">
      <el-card shadow="never">
        <template #header>
          <div class="card-head">
            <span>解析结果</span>
            <el-tag size="small" :type="hasBlockingIssues ? 'danger' : 'success'">
              {{ hasBlockingIssues ? `${result.issues.length} 个问题` : '可以导入' }}
            </el-tag>
          </div>
        </template>

        <el-descriptions :column="isMobile ? 1 : 3" border size="small">
          <el-descriptions-item label="Excel">{{ result.stats.xlsxName }}</el-descriptions-item>
          <el-descriptions-item label="Sheet">{{ result.stats.sheetName }}</el-descriptions-item>
          <el-descriptions-item label="数据行">{{ result.stats.dataRows }}</el-descriptions-item>
          <el-descriptions-item label="题目">{{ result.questions.length }}</el-descriptions-item>
          <el-descriptions-item label="图片">
            {{ result.stats.imageCount }} 张 /
            {{ formatBytes(result.stats.originalBytes) }} → {{ formatBytes(result.stats.compressedBytes) }}
          </el-descriptions-item>
          <el-descriptions-item label="跳过">{{ result.stats.skippedRows }} 行</el-descriptions-item>
          <el-descriptions-item label="题型分布" :span="3">
            <el-tag v-for="[t, n] in typeStats" :key="t" size="small" class="mr6">{{ t }} {{ n }}</el-tag>
          </el-descriptions-item>
        </el-descriptions>

        <el-alert
          v-for="issue in result.issues"
          :key="`i-${issue.row}-${issue.message}`"
          class="mt8"
          type="error"
          :closable="false"
          show-icon
          :title="`第 ${issue.row} 行：${issue.message}`"
        />
        <el-alert
          v-for="warn in result.warnings"
          :key="`w-${warn}`"
          class="mt8"
          type="warning"
          :closable="false"
          show-icon
          :title="warn"
        />
      </el-card>

      <el-card shadow="never">
        <template #header>
          <div class="card-head">
            <span>导入预览（前 {{ previewQuestions.length }} 题）</span>
            <span class="muted">共 {{ result.questions.length }} 题</span>
          </div>
        </template>

        <div v-if="result.images.length" class="sample">
          <div class="sample-head">
            配图抽样（共 {{ result.images.length }} 张，展示前 {{ Math.min(3, result.images.length) }} 张）
          </div>
          <div class="sample-list">
            <figure v-for="img in result.images.slice(0, 3)" :key="img.key" class="sample-item">
              <el-image
                :src="imageUrl(img.key)"
                :preview-src-list="[imageUrl(img.key)!]"
                fit="contain"
                class="sample-image"
                preview-teleported
              />
              <figcaption class="sample-cap">
                {{ img.name }} · {{ img.width }}×{{ img.height }} ·
                {{ formatBytes(img.originalSize) }} → {{ formatBytes(img.size) }}
              </figcaption>
            </figure>
          </div>
        </div>

        <div class="preview-list">
          <div v-for="q in previewQuestions" :key="q.id" class="q-card">
            <div class="q-head">
              <el-tag size="small" type="primary">{{ q.type }}</el-tag>
              <span class="q-id">#{{ q.id }}</span>
              <span class="q-meta">{{ q.category }}</span>
              <span class="q-meta">难度：{{ q.difficulty || '-' }}</span>
            </div>

            <div class="q-stem">{{ q.stem }}</div>

            <div v-if="q.imageKeys?.length" class="q-images">
              <el-image
                v-for="key in q.imageKeys"
                :key="key"
                :src="imageUrl(key)"
                :preview-src-list="[imageUrl(key)!]"
                fit="contain"
                class="q-image"
                preview-teleported
              />
            </div>

            <div v-if="q.options.length" class="q-options">
              <div v-for="opt in q.options" :key="opt.key" class="q-option">
                <span class="opt-key">{{ opt.key }}</span>
                <span class="opt-text">{{ opt.text }}</span>
              </div>
            </div>

            <div class="q-answer">
              <span class="label">答案</span>
              <span class="answer-text">{{ q.answer }}</span>
              <span v-if="q.answerKeys?.length && q.type === '判断'" class="muted">
                （映射为 {{ q.answerKeys[0] }}）
              </span>
            </div>
            <div v-if="q.explain" class="q-explain">{{ q.explain }}</div>
          </div>
        </div>
      </el-card>

      <div class="actions">
        <el-button type="primary" size="large" :loading="importing" :disabled="hasBlockingIssues" @click="confirmImport">
          确认导入（{{ result.questions.length }} 题）
        </el-button>
        <el-button size="large" :disabled="importing" @click="resetPreview">清空重选</el-button>
        <el-tag v-if="importedCount !== null" type="success" size="large">
          已写入 {{ importedCount }} 题
        </el-tag>
      </div>
    </template>

    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <span>本地数据库状态</span>
          <el-tag v-if="dbStatus" size="small" type="success">
            已连接 · {{ dbStatus.questionCount }} 题
          </el-tag>
          <el-tag v-else size="small" type="info">检测中…</el-tag>
        </div>
      </template>

      <div v-if="dbStatus" class="db-summary">
        <span class="db-dot" aria-hidden="true"></span>
        数据保存在本机浏览器（IndexedDB），换设备请先导出备份
      </div>

      <el-collapse v-if="dbStatus" class="db-detail">
        <el-collapse-item name="detail">
          <template #title>
            <span class="db-detail-title">查看技术详情</span>
          </template>
          <div id="db-status" class="db-line" data-ok="1">
            DB_OK name={{ dbStatus.name }} v{{ dbStatus.version }} tables={{ dbStatus.tables.join(',') }}
            questions={{ dbStatus.questionCount }} records={{ dbStatus.recordCount }} images={{ dbStatus.imageCount }}
          </div>
        </el-collapse-item>
      </el-collapse>
    </el-card>
  </div>
</template>

<style scoped>
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.card-head h2 {
  margin: 0;
  font-size: 18px;
}

.upload-inner {
  padding: 18px 0;
}

.upload-icon {
  font-size: 34px;
  line-height: 1;
  margin-bottom: 10px;
}

.upload-text {
  font-size: 14px;
  color: #303133;
}

.upload-tip {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

.progress {
  margin-top: 16px;
}

.progress-msg,
.file-name {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
}

.mt8 {
  margin-top: 8px;
}

.mt12 {
  margin-top: 12px;
}

.mr6 {
  margin-right: 6px;
}

.muted {
  color: #909399;
  font-size: 12px;
}

.preview-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sample {
  margin-bottom: 16px;
  padding-bottom: 14px;
  border-bottom: 1px dashed #e4e7ed;
}

.sample-head {
  font-size: 13px;
  color: #606266;
  margin-bottom: 10px;
}

.sample-list {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

.sample-item {
  margin: 0;
  width: 240px;
}

.sample-image {
  width: 240px;
  height: 150px;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  background: #fff;
}

.sample-cap {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}

.q-card {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 14px 16px;
  background: #fafcff;
}

.q-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.q-id {
  font-weight: 600;
  color: #303133;
}

.q-meta {
  font-size: 12px;
  color: #909399;
}

.q-stem {
  font-size: 14px;
  line-height: 1.7;
  color: #303133;
  white-space: pre-wrap;
}

.q-images {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 10px;
}

.q-image {
  width: 220px;
  height: 150px;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  background: #fff;
}

.q-options {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 16px;
}

.q-option {
  display: flex;
  gap: 8px;
  font-size: 13px;
  color: #4b5563;
  line-height: 1.6;
}

.opt-key {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #e8f2ff;
  color: #337ecc;
  font-size: 12px;
  text-align: center;
  line-height: 18px;
}

.q-answer {
  margin-top: 10px;
  font-size: 13px;
  color: #303133;
}

.q-answer .label {
  display: inline-block;
  padding: 1px 6px;
  margin-right: 8px;
  border-radius: 4px;
  background: #ecf5ff;
  color: #337ecc;
  font-size: 12px;
}

.answer-text {
  font-weight: 600;
  color: #67c23a;
}

.q-explain {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #e4e7ed;
  font-size: 12px;
  color: #909399;
  line-height: 1.7;
  white-space: pre-wrap;
}

.actions {
  display: flex;
  align-items: center;
  gap: 12px;
  position: sticky;
  bottom: 0;
  padding: 12px 0;
  background: #f5f7fa;
}

.db-line {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  color: #4b5563;
  word-break: break-all;
}

.db-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #606266;
}

.db-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #67c23a;
  box-shadow: 0 0 0 3px rgba(103, 194, 58, 0.15);
}

.db-detail {
  margin-top: 12px;
  border-top: 1px solid #f0f2f5;
  border-bottom: none;
}

.db-detail :deep(.el-collapse-item__header) {
  height: 36px;
  line-height: 36px;
  border-bottom: none;
  font-size: 12px;
  color: #909399;
}

.db-detail :deep(.el-collapse-item__wrap) {
  border-bottom: none;
}

.db-detail-title {
  color: #909399;
}

/* ------- 平板 ------- */
@media (min-width: 769px) and (max-width: 1024px) {
  .q-image {
    width: 180px;
    height: 120px;
  }

  .sample-item,
  .sample-image {
    width: 200px;
  }

  .sample-image {
    height: 130px;
  }
}

/* ------- 手机 ------- */
@media (max-width: 768px) {
  /* 标题和右侧标签允许换行 */
  .card-head {
    flex-wrap: wrap;
    gap: 8px;
  }

  /* 上传区收紧，避免超出屏幕 */
  .upload-inner {
    padding: 10px 0;
  }

  .upload-icon {
    font-size: 26px;
    margin-bottom: 6px;
  }

  .upload-text {
    font-size: 13px;
    line-height: 1.6;
    padding: 0 6px;
  }

  .upload-tip {
    font-size: 11px;
    padding: 0 6px;
  }

  /* 解析结果描述列表：单列 */
  .el-descriptions :deep(.el-descriptions__label) {
    min-width: 72px;
  }

  /* 预览卡片：选项单列、图片自适应 */
  .q-options {
    grid-template-columns: 1fr;
    gap: 4px;
  }

  .q-image {
    width: 100%;
    height: auto;
    max-height: 220px;
  }

  .q-images {
    gap: 8px;
  }

  .sample-list {
    gap: 10px;
  }

  .sample-item,
  .sample-image {
    width: 100%;
  }

  .sample-image {
    height: 160px;
  }

  /* 操作区：常规流式整行按钮 */
  .actions {
    position: static;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 10px 0 4px;
    background: transparent;
  }

  .actions :deep(.el-button) {
    width: 100%;
    margin: 0;
  }

  .db-line {
    font-size: 11px;
  }
}

/* ------- 多题库列表 ------- */
.bank-title {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.bank-hint {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
  color: #909399;
}

.bank-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bank-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
}

.bank-item.is-active {
  border-color: #b3e19d;
  background: #f6fcf1;
}

.bank-main {
  min-width: 0;
}

.bank-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.bank-index {
  flex: none;
  padding: 1px 7px;
  border-radius: 10px;
  background: #ecf5ff;
  color: #409eff;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.bank-name {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  word-break: break-all;
}

.bank-meta {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
}

.bank-time {
  margin-left: 8px;
  color: #c0c4cc;
}

.bank-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

@media (max-width: 768px) {
  .bank-item {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .bank-ops {
    justify-content: flex-end;
    flex-wrap: wrap;
  }

  .bank-time {
    display: block;
    margin-left: 0;
    margin-top: 2px;
  }
}
</style>
