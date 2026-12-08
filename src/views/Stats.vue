<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { db } from '@/db'
import { computeStats, type StatsSummary } from '@/utils/stats'

const loading = ref(true)
const stats = ref<StatsSummary | null>(null)

onMounted(async () => {
  try {
    const [records, questions] = await Promise.all([db.records.toArray(), db.questions.toArray()])
    stats.value = computeStats(records, new Map(questions.map((q) => [q.id, q])))
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <h2>学习统计</h2>
          <span class="muted">数据来源：本地 records 表</span>
        </div>
      </template>

      <el-skeleton v-if="loading" :rows="5" animated />

      <el-empty v-else-if="!stats || stats.totalAnswers === 0" description="还没有答题记录，先去练几题">
        <el-button type="primary" @click="$router.push('/practice')">去答题</el-button>
      </el-empty>

      <template v-else>
        <div class="cards">
          <div class="stat-card">
            <div class="num">{{ stats.totalAnswers }}</div>
            <div class="label">总做题数</div>
          </div>
          <div class="stat-card">
            <div class="num" :class="stats.accuracy >= 60 ? 'good' : 'bad'">{{ stats.accuracy }}%</div>
            <div class="label">正确率</div>
          </div>
          <div class="stat-card">
            <div class="num">{{ stats.answeredQuestions }}</div>
            <div class="label">做过的题（去重）</div>
          </div>
          <div class="stat-card">
            <div class="num bad">{{ stats.wrongQuestionCount }}</div>
            <div class="label">当前错题</div>
          </div>
        </div>

        <h3 class="section-title">各章节正确率</h3>
        <el-table :data="stats.chapters" stripe style="width: 100%">
          <el-table-column prop="category" label="章节" min-width="180" />
          <el-table-column prop="total" label="做题数" width="100" align="center" />
          <el-table-column prop="correct" label="答对" width="100" align="center" />
          <el-table-column label="正确率" min-width="220">
            <template #default="{ row }">
              <div class="acc-cell">
                <el-progress
                  :percentage="row.accuracy"
                  :stroke-width="10"
                  :color="row.accuracy >= 60 ? '#67c23a' : '#f56c6c'"
                  :show-text="false"
                  class="acc-bar"
                />
                <span class="acc-text" :class="row.accuracy >= 60 ? 'good' : 'bad'">{{ row.accuracy }}%</span>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </template>
    </el-card>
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

.muted {
  font-size: 12px;
  color: #909399;
}

.cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 24px;
}

.stat-card {
  border: 1px solid #ebeef5;
  border-radius: 10px;
  padding: 18px;
  background: linear-gradient(180deg, #fafcff 0%, #fff 100%);
  text-align: center;
}

.num {
  font-size: 30px;
  font-weight: 700;
  color: #303133;
  line-height: 1.2;
}

.num.good {
  color: #67c23a;
}

.num.bad {
  color: #f56c6c;
}

.label {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

.section-title {
  font-size: 15px;
  margin: 0 0 12px;
  color: #303133;
}

.acc-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.acc-bar {
  flex: 1;
  min-width: 80px;
}

.acc-text {
  width: 44px;
  text-align: right;
  font-size: 13px;
}

.good {
  color: #67c23a;
}

.bad {
  color: #f56c6c;
}
</style>
