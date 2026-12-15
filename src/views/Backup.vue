<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import QRCode from 'qrcode'
import { db } from '@/db'
import { buildBankZip, buildRecordsCsv, downloadBlob, timestamp } from '@/utils/export'
import {
  fetchRemotePayload,
  generateCode,
  importSelectedBanks,
  isValidCode,
  loadLastSync,
  loadSavedCode,
  localCounts,
  normalizeCode,
  pushAllToCloud,
  saveCode,
  summarizeBanks,
  syncConfigured,
  type RemoteBankSummary,
  type SyncPayload,
} from '@/utils/sync'

const route = useRoute()

const loading = ref(true)
const busy = ref<'' | 'zip' | 'csv'>('')
const progressText = ref('')

const counts = ref({ questions: 0, images: 0, records: 0 })

const canExportBank = computed(() => counts.value.questions > 0)
const canExportCsv = computed(() => counts.value.records > 0)

onMounted(async () => {
  await load()
  const fromQuery = route.query.code
  if (typeof fromQuery === 'string' && fromQuery) {
    const code = normalizeCode(fromQuery)
    if (isValidCode(code)) {
      syncCode.value = code
      saveCode(code)
      ElMessage.success('已从二维码填入同步码')
    }
  }
})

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

/* ---------------- 多设备同步 ---------------- */

const syncCode = ref(loadSavedCode())
const lastSync = ref(loadLastSync())
const syncing = ref<'' | 'up' | 'down'>('')
const qrDialog = ref(false)
const qrDataUrl = ref('')

const lastSyncText = computed(() => {
  if (!lastSync.value) return ''
  const d = new Date(lastSync.value)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false })
})

function newCode() {
  syncCode.value = generateCode()
}

async function copyCode() {
  const code = normalizeCode(syncCode.value)
  if (!isValidCode(code)) {
    ElMessage.warning('同步码格式不对，应为 ABCD-2345 这种 8 位')
    return
  }
  try {
    await navigator.clipboard.writeText(code)
    ElMessage.success('同步码已复制')
  } catch {
    ElMessage.info('复制失败，请手动记下：' + code)
  }
}

async function showQr() {
  const code = normalizeCode(syncCode.value)
  if (!isValidCode(code)) {
    ElMessage.warning('请先输入或生成一个同步码')
    return
  }
  const url = `${location.origin}${location.pathname}#/backup?code=${encodeURIComponent(code)}`
  try {
    qrDataUrl.value = await QRCode.toDataURL(url, { width: 320, margin: 1, errorCorrectionLevel: 'M' })
    qrDialog.value = true
  } catch (e) {
    ElMessage.error('二维码生成失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

async function pushToCloudAction() {
  const code = normalizeCode(syncCode.value)
  syncCode.value = code
  if (!isValidCode(code)) {
    ElMessage.warning('请先输入或生成一个同步码')
    return
  }

  const local = await localCounts()
  if (!local.questions) {
    ElMessage.warning('本机还没有题目，先导入题库')
    return
  }

  try {
    await ElMessageBox.confirm(
      `将把本机全部题库（当前题库 ${local.questions} 题、${local.images} 张图、${local.records} 条记录，以及其它已保存的题库）整份上传，覆盖同步码 ${code} 原来的数据。`,
      '上传到云端',
      { type: 'warning', confirmButtonText: '上传', cancelButtonText: '取消' },
    )
  } catch {
    return
  }

  syncing.value = 'up'
  try {
    const done = await pushAllToCloud(code)
    lastSync.value = loadLastSync()
    ElMessage.success(`已上传 ${done.bankCount} 个题库：${done.questions} 题、${done.images} 张图、${done.records} 条记录`)
  } catch (e) {
    console.error('[sync] 上传失败', e)
    ElMessage.error('上传失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    syncing.value = ''
  }
}

/* 下载：先拉云端题库列表，勾选后再导入 */
const remoteDialog = ref(false)
// 必须用 shallowRef：payload 里含图片 Blob / 大量对象，被 Vue 包成响应式 Proxy 后
// IndexedDB 写入会抛 DataCloneError（#<Object> could not be cloned）
const remotePayload = shallowRef<SyncPayload | null>(null)
const remoteBanks = ref<RemoteBankSummary[]>([])
const selectedRemoteIds = ref<string[]>([])
const importingRemote = ref(false)

function fmtRemoteTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function pullFromCloudAction() {
  const code = normalizeCode(syncCode.value)
  syncCode.value = code
  if (!isValidCode(code)) {
    ElMessage.warning('请先输入或生成一个同步码')
    return
  }

  syncing.value = 'down'
  try {
    const payload = await fetchRemotePayload(code)
    remotePayload.value = payload
    remoteBanks.value = summarizeBanks(payload)
    selectedRemoteIds.value = remoteBanks.value.map((b) => b.id)
    remoteDialog.value = true
  } catch (e) {
    console.error('[sync] 读取云端失败', e)
    ElMessage.error('读取云端失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    syncing.value = ''
  }
}

async function confirmRemoteImport() {
  const payload = remotePayload.value
  if (!payload) return
  const ids = selectedRemoteIds.value
  if (!ids.length) {
    ElMessage.warning('请至少勾选一个题库')
    return
  }

  importingRemote.value = true
  try {
    const done = await importSelectedBanks(payload, ids)
    await load()
    lastSync.value = loadLastSync()
    remoteDialog.value = false
    ElMessage.success(
      `已导入 ${done.bankCount} 个题库：${done.questions} 题、${done.images} 张图、${done.records} 条记录`,
    )
  } catch (e) {
    console.error('[sync] 导入失败', e)
    ElMessage.error('导入失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    importingRemote.value = false
  }
}
</script>

<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="title-row">
          <svg
            class="title-icon"
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3v11" />
            <path d="m7 10 5 5 5-5" />
            <path d="M5 21h14" />
          </svg>
          <h2>导出与备份</h2>
        </div>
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
                导出格式与你最初上传的 ZIP 包完全一致，包含 Excel 题库和所有图片，可用于数据备份或换设备导入。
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

        <el-divider />

        <div class="block">
          <div class="block-head">
            <div>
              <div class="title">多设备同步</div>
              <div class="desc">
                一个同步码对应<b>全部题库</b>（题目、图片、答题记录一起同步）。上传会整份覆盖云端；
                下载时会先列出云端的题库，你可以勾选要导入哪几个。
              </div>
            </div>
          </div>

          <div v-if="!syncConfigured" class="sync-off">
            同步服务尚未配置（需要在构建时填入 Supabase 的地址与 anon key）。
          </div>

          <div v-else class="sync-box">
            <div class="sync-row">
              <el-input
                v-model="syncCode"
                class="sync-input"
                maxlength="9"
                placeholder="同步码，如 ABCD-2345"
                @blur="syncCode = normalizeCode(syncCode)"
              />
              <el-button text type="primary" :disabled="!syncCode" @click="copyCode">复制</el-button>
              <el-button text :disabled="!syncCode" @click="showQr">二维码</el-button>
              <el-button text @click="newCode">生成新码</el-button>
            </div>

            <div class="sync-actions">
              <el-button
                type="primary"
                :loading="syncing === 'up'"
                :disabled="!!syncing"
                @click="pushToCloudAction"
              >
                上传到云端
              </el-button>
              <el-button :loading="syncing === 'down'" :disabled="!!syncing" @click="pullFromCloudAction">
                从云端下载
              </el-button>
            </div>

            <div class="sync-hint">
              <span v-if="lastSyncText">最近一次同步：{{ lastSyncText }}</span>
              <span v-else>还没有同步过</span>
              <span class="sync-warn">换设备时：先在旧设备「上传」，再到新设备「下载」</span>
            </div>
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

    <el-dialog v-model="qrDialog" title="扫码同步" width="min(360px, 90vw)" class="qr-dialog">
      <div class="qr-box">
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="同步码二维码" class="qr-img" />
        <div class="qr-code">{{ syncCode }}</div>
        <div class="qr-tip">用手机相机扫一下，会自动打开本页并填好同步码，再点「从云端下载」即可</div>
      </div>
    </el-dialog>

    <el-dialog v-model="remoteDialog" title="选择要导入的题库" width="min(560px, 92vw)">
      <div class="remote-hint">
        云端共有 {{ remoteBanks.length }} 个题库，勾选要导入到本机的（已存在的同名/同来源题库会被覆盖，本地其它题库保留）：
      </div>
      <el-checkbox-group v-model="selectedRemoteIds" class="remote-list">
        <el-checkbox v-for="b in remoteBanks" :key="b.id" :value="b.id" class="remote-item">
          <div class="remote-item-main">
            <div class="remote-item-name">
              {{ b.name }}
              <el-tag v-if="b.active" size="small" type="success">云端当前题库</el-tag>
            </div>
            <div class="remote-item-meta">
              {{ b.questionCount }} 题 · {{ b.imageCount }} 图 · {{ b.recordCount }} 条记录 ·
              {{ fmtRemoteTime(b.updatedAt) }}
            </div>
          </div>
        </el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="remoteDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="importingRemote"
          :disabled="!selectedRemoteIds.length"
          @click="confirmRemoteImport"
        >
          导入所选（{{ selectedRemoteIds.length }}）
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
h2 {
  margin: 0;
  font-size: 18px;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title-icon {
  color: #409eff;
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

/* 多设备同步 */
.sync-off {
  margin-top: 10px;
  font-size: 13px;
  color: #e6a23c;
}

.sync-box {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sync-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sync-input {
  max-width: 220px;
}

.sync-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.sync-hint {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: #909399;
}

.sync-warn {
  color: #c0c4cc;
}

@media (max-width: 768px) {
  .sync-input {
    max-width: none;
    width: 100%;
  }

  .sync-row,
  .sync-actions {
    width: 100%;
  }

  .sync-actions :deep(.el-button) {
    flex: 1;
    margin: 0;
  }
}

/* 同步码二维码 */
.qr-dialog :deep(.el-dialog__body) {
  padding-top: 6px;
}

.qr-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 4px 0 8px;
}

.qr-img {
  width: 240px;
  height: 240px;
  max-width: 100%;
  border-radius: 8px;
  background: #fff;
}

.qr-code {
  font-family: Consolas, 'Courier New', monospace;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 2px;
  color: #303133;
}

.qr-tip {
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
  text-align: center;
}

/* 云端题库选择 */
.remote-hint {
  font-size: 13px;
  color: #606266;
  line-height: 1.7;
  margin-bottom: 10px;
}

.remote-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 50vh;
  overflow-y: auto;
}

.remote-item {
  width: 100%;
  height: auto;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
  box-sizing: border-box;
}

.remote-item :deep(.el-checkbox__label) {
  white-space: normal;
  flex: 1;
  min-width: 0;
}

.remote-item-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.remote-item-name {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.remote-item-meta {
  font-size: 12px;
  font-weight: 400;
  color: #909399;
}
</style>
