import type { AnswerRecord, Question } from '@/db'

export interface ChapterStat {
  category: string
  total: number
  correct: number
  accuracy: number
}

export interface StatsSummary {
  /** 总做题数（作答次数） */
  totalAnswers: number
  correctAnswers: number
  /** 正确率（0-100，四舍五入） */
  accuracy: number
  /** 做过的题目数（去重） */
  answeredQuestions: number
  /** 错题数：每题以最近一次作答为准，最近一次答错的题数 */
  wrongQuestionCount: number
  chapters: ChapterStat[]
}

/** 每题只保留最近一条记录（优先按自增 id，其次 createdAt） */
export function latestByQuestion(records: AnswerRecord[]): Map<string, AnswerRecord> {
  const map = new Map<string, AnswerRecord>()
  for (const r of records) {
    const prev = map.get(r.questionId)
    const newer = !prev || (r.id ?? 0) > (prev.id ?? 0) || (r.id === undefined && r.createdAt >= prev.createdAt)
    if (newer) map.set(r.questionId, r)
  }
  return map
}

/** 汇总统计：总做题数、正确率、章节正确率 */
export function computeStats(records: AnswerRecord[], questions: Map<string, Question>): StatsSummary {
  const chapterBuckets = new Map<string, { total: number; correct: number }>()
  let correctAnswers = 0

  for (const r of records) {
    const q = questions.get(r.questionId)
    const category = q?.category?.trim() || '未知章节'
    const bucket = chapterBuckets.get(category) ?? { total: 0, correct: 0 }
    bucket.total += 1
    if (r.isCorrect) {
      bucket.correct += 1
      correctAnswers += 1
    }
    chapterBuckets.set(category, bucket)
  }

  const latest = latestByQuestion(records)
  const wrongQuestionCount = [...latest.values()].filter((r) => r.isCorrect === 0).length

  return {
    totalAnswers: records.length,
    correctAnswers,
    accuracy: records.length ? Math.round((correctAnswers / records.length) * 100) : 0,
    answeredQuestions: latest.size,
    wrongQuestionCount,
    chapters: [...chapterBuckets.entries()]
      .map(([category, b]) => ({
        category,
        total: b.total,
        correct: b.correct,
        accuracy: b.total ? Math.round((b.correct / b.total) * 100) : 0,
      }))
      .sort((a, b) => a.category.localeCompare(b.category, 'zh-CN', { numeric: true })),
  }
}
