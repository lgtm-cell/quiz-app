<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { db, type Question } from '@/db'
import QuestionCard from '@/components/QuestionCard.vue'

const router = useRouter()

const loading = ref(true)
const pool = ref<Question[]>([])
const deck = ref<Question[]>([])
const cursor = ref(0)
const phase = ref<'idle' | 'running' | 'finished'>('idle')
const mode = ref<'sequence' | 'random'>('sequence')

const answeredCount = ref(0)
const correctCount = ref(0)
const hasAnswered = ref(false)
const saving = ref(false)
/** 累计作答统计（来自 records 表） */
const summary = ref({ total: 0, correct: 0 })
const summaryAccuracy = computed(() =>
  summary.value.total ? Math.round((summary.value.correct / summary.value.total) * 100) : 0,
)

const current = computed(() => deck.value[cursor.value] ?? null)
const total = computed(() => deck.value.length)
const accuracy = computed(() =>
  answeredCount.value ? Math.round((correctCount.value / answeredCount.value) * 100) : 0,
)
const progressPct = computed(() =>
  total.value ? Math.round((answeredCount.value / total.value) * 100) : 0,
)
const isLast = computed(() => cursor.value + 1 >= total.value)

function byId(a: Question, b: Question): number {
  const na = Number(a.id)
  const nb = Number(b.id)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a.id.localeCompare(b.id)
}

function shuffle<T>(list: T[]): T[] {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

async function loadPool() {
  loading.value = true
  try {
    const [questions, records] = await Promise.all([db.questions.toArray(), db.records.toArray()])
    pool.value = questions.sort(byId)
    const correct = records.filter((r) => r.isCorrect).length
    summary.value = { total: records.length, correct }
  } finally {
    loading.value = false
  }
}

onMounted(loadPool)

function start() {
  const ordered = [...pool.value].sort(byId)
  deck.value = mode.value === 'random' ? shuffle(ordered) : ordered
  cursor.value = 0
  answeredCount.value = 0
  correctCount.value = 0
  hasAnswered.value = false
  phase.value = 'running'
}

async function onAnswered(payload: { isCorrect: boolean; userAnswer: string }) {
  const q = current.value
  if (!q) return
  saving.value = true
  try {
    await db.records.add({
      questionId: q.id,
      questionType: q.type,
      userAnswer: payload.userAnswer,
      isCorrect: payload.isCorrect ? 1 : 0,
      createdAt: Date.now(),
    })
    answeredCount.value += 1
    if (payload.isCorrect) correctCount.value += 1
    hasAnswered.value = true
    summary.value.total += 1
    if (payload.isCorrect) summary.value.correct += 1
  } catch (e) {
    console.error('[practice] 记录保存失败', e)
    ElMessage.error('答题记录保存失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    saving.value = false
  }
}

function next() {
  if (!hasAnswered.value) return
  if (isLast.value) {
    phase.value = 'finished'
    return
  }
  cursor.value += 1
  hasAnswered.value = false
}

function backToIdle() {
  phase.value = 'idle'
  hasAnswered.value = false
}
</script>

<template>
  <div class="page">
    <!-- 加载中 -->
    <el-card v-if="loading" shadow="never">
      <el-skeleton :rows="4" animated />
    </el-card>

    <!-- 题库为空 -->
    <el-card v-else-if="!pool.length" shadow="never">
      <h2>答题</h2>
      <el-empty description="题库还是空的，先去导入 我的题库.zip">
        <el-button type="primary" @click="router.push('/import')">去导入</el-button>
      </el-empty>
    </el-card>

    <!-- 开始页 -->
    <el-card v-else-if="phase === 'idle'" shadow="never">
      <h2>开始练习</h2>
      <p class="hint">题库共 {{ pool.length }} 题。选择出题顺序后开始，每题提交后会立刻判分并写入答题记录。</p>

      <div v-if="summary.total" class="summary-line">
        累计已答 <b>{{ summary.total }}</b> 次，正确率 <b>{{ summaryAccuracy }}%</b>
        <router-link class="link" to="/stats">查看统计</router-link>
      </div>

      <div class="mode-row">
        <span class="mode-label">出题顺序</span>
        <el-radio-group v-model="mode">
          <el-radio-button value="sequence">顺序</el-radio-button>
          <el-radio-button value="random">随机</el-radio-button>
        </el-radio-group>
      </div>

      <el-button class="start-btn" type="primary" size="large" @click="start">
        开始练习（{{ pool.length }} 题）
      </el-button>
    </el-card>

    <!-- 答题中 -->
    <template v-else-if="phase === 'running' && current">
      <el-card shadow="never" class="status-bar">
        <div class="status-inner">
          <span class="pos">第 {{ cursor + 1 }} / {{ total }} 题</span>
          <el-progress class="bar" :percentage="progressPct" :stroke-width="8" />
          <span class="stat">已答 {{ answeredCount }} · 正确 {{ correctCount }} · 正确率 {{ accuracy }}%</span>
        </div>
      </el-card>

      <QuestionCard
        :key="`${current.id}-${cursor}`"
        :question="current"
        @answered="onAnswered"
      />

      <div class="actions">
        <el-button v-if="hasAnswered" type="primary" size="large" :loading="saving" @click="next">
          {{ isLast ? '查看本轮结果' : '下一题' }}
        </el-button>
        <el-button size="large" @click="backToIdle">结束本轮</el-button>
      </div>
    </template>

    <!-- 本轮结束 -->
    <el-card v-else-if="phase === 'finished'" shadow="never">
      <h2>本轮完成</h2>
      <el-result icon="success" title="练习结束">
        <template #sub-title>
          <div class="summary">
            <div>共作答 {{ answeredCount }} / {{ total }} 题</div>
            <div>答对 {{ correctCount }} 题，正确率 <b>{{ accuracy }}%</b></div>
            <div class="muted">答题记录已写入本地 records 表</div>
          </div>
        </template>
        <template #extra>
          <el-button type="primary" @click="start">再来一轮</el-button>
          <el-button @click="backToIdle">返回</el-button>
        </template>
      </el-result>
    </el-card>

    <el-card v-else shadow="never">
      <el-empty description="当前没有进行中的练习">
        <el-button type="primary" @click="backToIdle">返回</el-button>
      </el-empty>
    </el-card>
  </div>
</template>

<style scoped>
.hint {
  color: #909399;
  font-size: 13px;
  margin: 0 0 18px;
}

.mode-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 20px;
}

.summary-line {
  margin: -6px 0 18px;
  font-size: 13px;
  color: #606266;
}

.summary-line b {
  color: #303133;
}

.link {
  margin-left: 8px;
  color: #409eff;
  text-decoration: none;
}

.link:hover {
  text-decoration: underline;
}

.mode-label {
  font-size: 14px;
  color: #606266;
}

.status-bar {
  padding: 4px 0;
}

.status-inner {
  display: flex;
  align-items: center;
  gap: 16px;
}

.pos {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  white-space: nowrap;
}

.bar {
  flex: 1;
  min-width: 120px;
}

.stat {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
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

.summary {
  line-height: 2;
  color: #606266;
}

.muted {
  color: #909399;
  font-size: 12px;
}

/* ------- 平板 ------- */
@media (min-width: 769px) and (max-width: 1024px) {
  .status-inner {
    gap: 12px;
  }
}

/* ------- 手机 ------- */
@media (max-width: 768px) {
  .mode-row {
    flex-wrap: wrap;
    gap: 10px;
  }

  .start-btn {
    width: 100%;
  }

  /* 状态栏换行：题号 / 统计一行，进度条独占一行 */
  .status-inner {
    flex-wrap: wrap;
    gap: 8px 12px;
  }

  .bar {
    order: 3;
    flex-basis: 100%;
    min-width: 0;
  }

  .stat {
    white-space: normal;
  }

  /* 底部操作区：手机端改为常规流式整行按钮，避免吸底浮层遮挡选项/解析 */
  .actions {
    position: static;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 10px 0 4px;
    background: transparent;
    backdrop-filter: none;
  }

  .actions :deep(.el-button) {
    width: 100%;
    margin: 0;
    margin-bottom: 0;
  }
}
</style>
