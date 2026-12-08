<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { db, type AnswerRecord, type Question } from '@/db'
import { latestByQuestion } from '@/utils/stats'
import { expectedAnswerText } from '@/utils/judge'
import QuestionCard from '@/components/QuestionCard.vue'

interface WrongItem {
  question: Question
  latest: AnswerRecord
  wrongCount: number
}

const loading = ref(true)
const items = ref<WrongItem[]>([])
const dialogVisible = ref(false)
const active = ref<WrongItem | null>(null)

const totalWrong = computed(() => items.value.length)

onMounted(load)

async function load() {
  loading.value = true
  try {
    const [records, questions] = await Promise.all([db.records.toArray(), db.questions.toArray()])
    const questionMap = new Map(questions.map((q) => [q.id, q]))
    const latest = latestByQuestion(records)

    const wrongCounts = new Map<string, number>()
    for (const r of records) {
      if (!r.isCorrect) wrongCounts.set(r.questionId, (wrongCounts.get(r.questionId) ?? 0) + 1)
    }

    items.value = [...latest.values()]
      .filter((r) => r.isCorrect === 0)
      .map((latestRecord) => {
        const question = questionMap.get(latestRecord.questionId)
        if (!question) return null
        return {
          question,
          latest: latestRecord,
          wrongCount: wrongCounts.get(latestRecord.questionId) ?? 1,
        }
      })
      .filter((v): v is WrongItem => v !== null)
      .sort((a, b) => (b.latest.id ?? 0) - (a.latest.id ?? 0))
  } finally {
    loading.value = false
  }
}

function openPractice(item: WrongItem) {
  active.value = item
  dialogVisible.value = true
}

async function onAnswered(payload: { isCorrect: boolean; userAnswer: string }) {
  const item = active.value
  if (!item) return
  try {
    await db.records.add({
      questionId: item.question.id,
      questionType: item.question.type,
      userAnswer: payload.userAnswer,
      isCorrect: payload.isCorrect ? 1 : 0,
      createdAt: Date.now(),
    })
    if (payload.isCorrect) {
      ElMessage.success('答对了，已自动从错题本移除')
      dialogVisible.value = false
      active.value = null
    } else {
      ElMessage.warning('还是答错了，记录已更新')
    }
    await load()
  } catch (e) {
    console.error('[wrongbook] 保存失败', e)
    ElMessage.error('答题记录保存失败：' + (e instanceof Error ? e.message : String(e)))
  }
}

/** 手动移出：清空该题的全部作答记录 */
async function removeItem(item: WrongItem) {
  try {
    await ElMessageBox.confirm(
      `移出后该题（#${item.question.id}）的 ${item.wrongCount} 条错题记录与历史作答都会被删除，确定？`,
      '移出错题本',
      { type: 'warning', confirmButtonText: '移出', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  await db.records.where('questionId').equals(item.question.id).delete()
  ElMessage.success('已移出错题本')
  await load()
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
</script>

<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <h2>错题本</h2>
          <el-tag type="danger" size="small">共 {{ totalWrong }} 题</el-tag>
        </div>
      </template>
      <p class="hint">
        每题以「最近一次作答」为准：最近一次答错即进入错题本；重做答对后自动移出，也可以手动移出。
      </p>

      <el-skeleton v-if="loading" :rows="4" animated />

      <el-empty v-else-if="!items.length" description="错题本是空的，去答题页练几题吧" />

      <div v-else class="list">
        <div v-for="item in items" :key="item.question.id" class="item">
          <div class="item-head">
            <el-tag size="small" type="primary">{{ item.question.type }}</el-tag>
            <span class="qid">#{{ item.question.id }}</span>
            <span class="meta">{{ item.question.category }}</span>
            <span class="meta">难度：{{ item.question.difficulty || '-' }}</span>
            <span class="meta">错 {{ item.wrongCount }} 次</span>
            <span class="meta time">{{ fmtTime(item.latest.createdAt) }}</span>
          </div>

          <div class="stem">{{ item.question.stem }}</div>

          <div class="answer-row">
            <span class="label">正确答案</span>
            <span class="right">{{ expectedAnswerText(item.question) }}</span>
            <span class="label mine-label">你上次答</span>
            <span class="mine">{{ item.latest.userAnswer || '（空）' }}</span>
          </div>

          <div class="ops">
            <el-button type="primary" size="small" @click="openPractice(item)">重做</el-button>
            <el-button size="small" @click="removeItem(item)">移出错题本</el-button>
          </div>
        </div>
      </div>
    </el-card>

    <el-dialog
      v-model="dialogVisible"
      title="错题重做"
      width="min(760px, 92vw)"
      destroy-on-close
    >
      <QuestionCard v-if="active" :key="active.question.id" :question="active.question" @answered="onAnswered" />
      <template #footer>
        <el-button @click="dialogVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-head h2 {
  margin: 0;
  font-size: 18px;
}

.hint {
  margin: 0 0 16px;
  font-size: 13px;
  color: #909399;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.item {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 14px 16px;
  background: #fff;
}

.item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.qid {
  font-weight: 600;
  color: #303133;
}

.meta {
  font-size: 12px;
  color: #909399;
}

.time {
  margin-left: auto;
}

.stem {
  font-size: 14px;
  line-height: 1.7;
  color: #303133;
  white-space: pre-wrap;
}

.answer-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  font-size: 13px;
}

.label {
  padding: 1px 6px;
  border-radius: 4px;
  background: #ecf5ff;
  color: #337ecc;
  font-size: 12px;
}

.mine-label {
  background: #fef0f0;
  color: #f56c6c;
}

.right {
  font-weight: 600;
  color: #67c23a;
}

.mine {
  color: #f56c6c;
}

.ops {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

/* ------- 手机 ------- */
@media (max-width: 768px) {
  .item {
    padding: 12px;
  }

  .item-head {
    gap: 6px;
  }

  /* 时间换行显示，不挤在一行 */
  .time {
    margin-left: 0;
    width: 100%;
  }

  .stem {
    font-size: 15px;
    line-height: 1.7;
  }

  .answer-row {
    flex-wrap: wrap;
    row-gap: 6px;
  }

  .ops {
    flex-direction: column;
    gap: 8px;
  }

  .ops :deep(.el-button) {
    width: 100%;
    margin: 0;
  }
}
</style>
