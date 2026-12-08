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

        <!-- 桌面 / 平板：表格 -->
        <el-table class="chapter-table" :data="stats.chapters" stripe style="width: 100%">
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

        <!-- 手机：卡片列表，避免表格横向滚动 -->
        <div class="chapter-cards">
          <div v-for="row in stats.chapters" :key="row.category" class="chapter-card">
            <div class="chapter-top">
              <span class="chapter-name">{{ row.category }}</span>
              <span class="acc-text" :class="row.accuracy >= 60 ? 'good' : 'bad'">{{ row.accuracy }}%</span>
            </div>
            <div class="chapter-meta">做题 {{ row.total }} · 答对 {{ row.correct }}</div>
            <el-progress
              :percentage="row.accuracy"
              :stroke-width="10"
              :color="row.accuracy >= 60 ? '#67c23a' : '#f56c6c'"
              :show-text="false"
            />
          </div>
        </div>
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

/* 手机专用卡片列表（桌面/平板隐藏） */
.chapter-cards {
  display: none;
}

/* ------- 平板 ------- */
@media (min-width: 769px) and (max-width: 1024px) {
  .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* ------- 手机 ------- */
@media (max-width: 768px) {
  .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 18px;
  }

  .stat-card {
    padding: 14px 8px;
  }

  .num {
    font-size: 24px;
  }

  .label {
    font-size: 11px;
  }

  .section-title {
    font-size: 14px;
    margin-bottom: 10px;
  }

  /* 表格换卡片，避免横向滚动 */
  .chapter-table {
    display: none;
  }

  .chapter-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .chapter-card {
    border: 1px solid #ebeef5;
    border-radius: 10px;
    padding: 12px;
    background: #fff;
  }

  .chapter-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .chapter-name {
    font-size: 14px;
    font-weight: 600;
    color: #303133;
  }

  .chapter-meta {
    margin: 6px 0 8px;
    font-size: 12px;
    color: #909399;
  }

  .chapter-card .acc-text {
    width: auto;
  }
}
</style>
