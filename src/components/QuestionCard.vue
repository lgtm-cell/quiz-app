<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Question } from '@/db'
import { db } from '@/db'
import { expectedAnswerText, judgeAnswer, type JudgeResult } from '@/utils/judge'

const props = defineProps<{ question: Question; allowRetry?: boolean }>()
const emit = defineEmits<{
  (e: 'answered', payload: { isCorrect: boolean; userAnswer: string }): void
  (e: 'retry'): void
}>()

const q = computed(() => props.question)

const choice = ref('')
const multi = ref<string[]>([])
const fill = ref<string[]>(
  Array.from({ length: Math.max(1, props.question.answerKeys?.length ?? 0) }, () => ''),
)
const text = ref('')

const submitted = ref(false)
const result = ref<JudgeResult | null>(null)
const selfAssessed = ref<boolean | null>(null)
const emitted = ref(false)
const imageUrls = ref<Record<string, string>>({})

const isChoice = computed(() => ['单选', '多选', '判断', '图片'].includes(q.value.type))

const userAnswer = computed(() => {
  switch (q.value.type) {
    case '多选':
      return [...multi.value].sort().join('')
    case '填空':
      return fill.value.map((v) => v.trim()).join('；')
    case '简答':
      return text.value.trim()
    default:
      return choice.value
  }
})

const canSubmit = computed(() => {
  if (submitted.value) return false
  switch (q.value.type) {
    case '多选':
      return multi.value.length > 0
    case '填空':
      return fill.value.some((v) => v.trim() !== '')
    case '简答':
      return text.value.trim() !== ''
    default:
      return choice.value !== ''
  }
})

function optClass(key: string): string {
  if (!submitted.value) return ''
  const isAnswer = (q.value.answerKeys ?? []).includes(key)
  const chosen = q.value.type === '多选' ? multi.value.includes(key) : choice.value === key
  if (isAnswer) return 'is-correct'
  if (chosen) return 'is-wrong'
  return ''
}

function submit() {
  if (!canSubmit.value || submitted.value) return
  result.value = judgeAnswer(q.value, userAnswer.value)
  submitted.value = true
  // 客观题立刻判分；简答题等用户自评
  if (result.value.correct !== null) {
    emitOnce(result.value.correct)
  }
}

function selfAssess(correct: boolean) {
  if (selfAssessed.value !== null) return
  selfAssessed.value = correct
  emitOnce(correct)
}

/** 重答：清空本题的作答与判分状态，回到初始界面（由父组件负责撤销刚才那条记录） */
function retry() {
  choice.value = ''
  multi.value = []
  fill.value = Array.from({ length: Math.max(1, q.value.answerKeys?.length ?? 0) }, () => '')
  text.value = ''
  submitted.value = false
  result.value = null
  selfAssessed.value = null
  emitted.value = false
  emit('retry')
}

function emitOnce(correct: boolean) {
  if (emitted.value) return
  emitted.value = true
  emit('answered', { isCorrect: correct, userAnswer: userAnswer.value })
}

async function loadImages() {
  for (const url of Object.values(imageUrls.value)) URL.revokeObjectURL(url)
  imageUrls.value = {}
  const keys = q.value.imageKeys ?? []
  if (!keys.length) return
  const rows = await db.images.bulkGet(keys)
  const map: Record<string, string> = {}
  rows.forEach((row, i) => {
    if (row) map[keys[i]] = URL.createObjectURL(row.blob)
  })
  imageUrls.value = map
}

watch(() => q.value.id, loadImages, { immediate: true })

onBeforeUnmount(() => {
  for (const url of Object.values(imageUrls.value)) URL.revokeObjectURL(url)
})
</script>

<template>
  <el-card class="qcard" shadow="never">
    <div class="qhead">
      <el-tag size="small" type="primary">{{ q.type }}</el-tag>
      <span class="qid">#{{ q.id }}</span>
      <span class="meta">{{ q.category }}</span>
      <span class="meta">难度：{{ q.difficulty || '-' }}</span>
    </div>

    <div class="stem">{{ q.stem }}</div>

    <div v-if="q.imageKeys?.length" class="images">
      <template v-for="key in q.imageKeys" :key="key">
        <el-image
          v-if="imageUrls[key]"
          :src="imageUrls[key]"
          :preview-src-list="[imageUrls[key]]"
          fit="contain"
          class="img"
          preview-teleported
        />
      </template>
    </div>

    <div class="answer">
      <!-- 单选 / 图片题 -->
      <el-radio-group
        v-if="q.type === '单选' || q.type === '图片'"
        v-model="choice"
        :disabled="submitted"
        class="opt-group"
      >
        <div v-for="opt in q.options" :key="opt.key" class="opt" :class="optClass(opt.key)">
          <el-radio :value="opt.key">
            <span class="opt-key">{{ opt.key }}</span>
            <span>{{ opt.text }}</span>
          </el-radio>
        </div>
      </el-radio-group>

      <!-- 多选题 -->
      <el-checkbox-group
        v-else-if="q.type === '多选'"
        v-model="multi"
        :disabled="submitted"
        class="opt-group"
      >
        <div v-for="opt in q.options" :key="opt.key" class="opt" :class="optClass(opt.key)">
          <el-checkbox :value="opt.key">
            <span class="opt-key">{{ opt.key }}</span>
            <span>{{ opt.text }}</span>
          </el-checkbox>
        </div>
      </el-checkbox-group>

      <!-- 判断题 -->
      <el-radio-group
        v-else-if="q.type === '判断'"
        v-model="choice"
        :disabled="submitted"
        class="opt-group"
      >
        <div v-for="opt in q.options" :key="opt.key" class="opt" :class="optClass(opt.key)">
          <el-radio :value="opt.key">{{ opt.text }}</el-radio>
        </div>
      </el-radio-group>

      <!-- 填空题 -->
      <div v-else-if="q.type === '填空'" class="fill">
        <div v-for="(_, i) in fill" :key="i" class="fill-row">
          <span class="fill-no">第 {{ i + 1 }} 空</span>
          <el-input v-model="fill[i]" :disabled="submitted" placeholder="请输入答案" clearable />
        </div>
      </div>

      <!-- 简答题 -->
      <div v-else class="essay">
        <el-input
          v-model="text"
          type="textarea"
          :rows="6"
          :disabled="submitted"
          placeholder="请在此作答…"
        />
      </div>
    </div>

    <div class="footer">
      <el-button v-if="!submitted" type="primary" :disabled="!canSubmit" @click="submit">
        提交答案
      </el-button>
      <div v-else class="footer-row">
        <span v-if="q.type !== '简答'" class="done-tip">已提交，点击下方「下一题」继续</span>
        <el-button v-if="allowRetry" size="small" text type="primary" @click="retry">重答本题</el-button>
      </div>
    </div>

    <div v-if="submitted" class="result">
      <!-- 客观题结果 -->
      <template v-if="q.type !== '简答'">
        <el-alert
          :type="result?.correct ? 'success' : 'error'"
          :closable="false"
          show-icon
          :title="result?.correct ? '回答正确' : '回答错误'"
        />
        <div class="answer-line">
          <span class="label">正确答案</span>
          <span class="ans">{{ result?.expectedText ?? expectedAnswerText(q) }}</span>
          <span v-if="!result?.correct" class="mine">
            你的答案：{{ result?.userText || '（空）' }}
          </span>
        </div>
      </template>

      <!-- 简答题自评 -->
      <template v-else>
        <el-alert type="info" :closable="false" show-icon title="请对照参考答案自行评判" />
        <div class="block">
          <div class="block-title">参考答案</div>
          <div class="block-text">{{ q.answer || '（无）' }}</div>
        </div>
        <div class="self-assess">
          <el-button type="success" :disabled="selfAssessed !== null" @click="selfAssess(true)">
            我答对了
          </el-button>
          <el-button type="danger" :disabled="selfAssessed !== null" @click="selfAssess(false)">
            我答错了
          </el-button>
          <el-tag v-if="selfAssessed === true" type="success">已标记：答对</el-tag>
          <el-tag v-if="selfAssessed === false" type="danger">已标记：答错</el-tag>
        </div>
      </template>

      <div v-if="q.explain" class="block">
        <div class="block-title">解析 / 评分要点</div>
        <div class="block-text">{{ q.explain }}</div>
      </div>
    </div>
  </el-card>
</template>

<style scoped>
.qcard {
  border-radius: 10px;
}

.qhead {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.qid {
  font-weight: 600;
  color: #303133;
}

.meta {
  font-size: 12px;
  color: #909399;
}

.stem {
  font-size: 15px;
  line-height: 1.8;
  color: #303133;
  white-space: pre-wrap;
}

.images {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin: 12px 0;
}

.img {
  width: auto;
  max-width: min(100%, 520px);
  height: auto;
}

.img :deep(.el-image__inner) {
  display: block;
  width: auto;
  max-width: 100%;
  height: auto;
  margin: 10px auto;
}

.answer {
  margin-top: 16px;
}

.opt-group {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  width: 100%;
}

.opt {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
  transition: all 0.15s;
}

.opt :deep(.el-radio),
.opt :deep(.el-checkbox) {
  width: 100%;
  height: auto;
  align-items: flex-start;
}

.opt :deep(.el-radio__label),
.opt :deep(.el-checkbox__label) {
  white-space: normal;
  line-height: 1.6;
  font-size: 14px;
}

.opt:hover {
  border-color: #c6e2ff;
  background: #f5faff;
}

.opt.is-correct {
  border-color: #95d475;
  background: #f0f9eb;
}

.opt.is-wrong {
  border-color: #fab6b6;
  background: #fef0f0;
}

.opt-key {
  display: inline-block;
  min-width: 16px;
  margin-right: 4px;
  font-weight: 600;
}

.fill {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fill-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.fill-row :deep(.el-input) {
  flex: 1;
  min-width: 0;
}

.essay :deep(textarea) {
  width: 100%;
  min-height: 120px;
  line-height: 1.7;
}

.fill-no {
  flex: none;
  width: 56px;
  font-size: 13px;
  color: #909399;
}

.footer {
  margin-top: 16px;
}

.footer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

@media (max-width: 768px) {
  .footer-row {
    flex-wrap: wrap;
  }
}

.done-tip {
  font-size: 13px;
  color: #909399;
}

.result {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px dashed #e4e7ed;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.answer-line {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}

.label {
  padding: 1px 8px;
  border-radius: 4px;
  background: #ecf5ff;
  color: #337ecc;
  font-size: 12px;
}

.ans {
  font-weight: 600;
  color: #67c23a;
}

.mine {
  color: #f56c6c;
  font-size: 13px;
}

.block {
  background: #fafafa;
  border-radius: 8px;
  padding: 12px 14px;
}

.block-title {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 6px;
}

.block-text {
  font-size: 13px;
  line-height: 1.8;
  color: #4b5563;
  white-space: pre-wrap;
}

.self-assess {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* ------- 平板 ------- */
@media (min-width: 769px) and (max-width: 1024px) {
  .opt {
    padding: 12px;
    min-height: 44px;
  }
}

/* ------- 手机 ------- */
@media (max-width: 768px) {
  .qcard :deep(.el-card__body) {
    padding: 14px 12px;
  }

  .qhead {
    gap: 8px;
    flex-wrap: wrap;
  }

  /* 题干字号放大 */
  .stem {
    font-size: 16px;
    line-height: 1.75;
  }

  /* 配图不撑破屏幕 */
  .images {
    margin: 10px 0;
  }

  .img {
    max-width: 100%;
  }

  /* 选项：整行、至少 44px、文字换行 */
  .opt {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 12px;
  }

  .opt :deep(.el-radio),
  .opt :deep(.el-checkbox) {
    display: flex;
    align-items: center;
    min-height: 44px;
    height: auto;
  }

  .opt :deep(.el-radio__label),
  .opt :deep(.el-checkbox__label) {
    font-size: 15px;
    line-height: 1.6;
    white-space: normal;
    word-break: break-word;
  }

  /* 填空题：标签在上，输入框整行 */
  .fill-row {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }

  .fill-no {
    width: auto;
  }

  /* 简答题：整宽 + 最小高度 */
  .essay :deep(textarea) {
    width: 100%;
    min-height: 120px;
  }

  /* 提交按钮整行 */
  .footer :deep(.el-button) {
    width: 100%;
  }

  .answer-line {
    flex-wrap: wrap;
  }
}
</style>
