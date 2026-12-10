import type { Question } from '@/db'
import { extractLetters, splitFillAnswers, toJudgeKey } from './import'

export interface JudgeResult {
  /** true = 答对，false = 答错，null = 需要用户自评（简答题） */
  correct: boolean | null
  /** 展示用的标准答案 */
  expectedText: string
  /** 用户作答（归一化后） */
  userText: string
}

/** 标准答案的展示文本 */
export function expectedAnswerText(q: Question): string {
  switch (q.type) {
    case '判断':
      return q.answerKeys?.[0] === 'A' ? '正确' : q.answerKeys?.[0] === 'B' ? '错误' : q.answer
    case '单选':
    case '多选':
    case '图片':
      return (q.answerKeys ?? []).join('') || q.answer
    case '填空':
      return (q.answerKeys ?? []).join('；') || q.answer
    default:
      return q.answer
  }
}

/** 用户作答的展示文本 */
export function userAnswerText(q: Question, userAnswer: string): string {
  switch (q.type) {
    case '判断':
      return userAnswer === 'A' ? '正确' : userAnswer === 'B' ? '错误' : userAnswer
    case '填空':
      return splitFillAnswers(userAnswer).join('；')
    default:
      return userAnswer
  }
}

/**
 * 判题用的文本归一化：
 * - 全角字母/数字/符号 → 半角（１ → 1，Ａ → A，～ → ~）
 * - 各种波浪线 / 横线统一成 "-"（1～4094 = 1-4094 = 1~4094）
 * - 去掉末尾的中英文标点（用户名 与 用户名。 视为相同）
 * - 忽略大小写
 */
export function normalizeAnswerText(raw: string): string {
  return raw
    .trim()
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u301C\u2010-\u2015]/g, '-')
    .replace(/[~]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[。，、；：,;:!?！？.]+$/g, '')
    .toLowerCase()
}

/**
 * 判题（严格按 PROJECT.md）：
 * - 单选 / 图片：比对字母
 * - 多选：拆字母、排序后逐位比对
 * - 判断：正确/错误 ↔ A/B 映射后比对
 * - 填空：按中文分号拆分，逐空归一化后比对（忽略空白、大小写、全半角、尾部标点）
 * - 简答：返回 null，交给用户自评
 */
export function judgeAnswer(q: Question, userAnswer: string): JudgeResult {
  const expectedText = expectedAnswerText(q)

  switch (q.type) {
    case '单选':
    case '图片': {
      const user = extractLetters(userAnswer)[0] ?? ''
      return { correct: user !== '' && user === (q.answerKeys?.[0] ?? ''), expectedText, userText: user }
    }

    case '多选': {
      const user = extractLetters(userAnswer)
      const expected = [...(q.answerKeys ?? [])].sort()
      const correct =
        user.length > 0 &&
        user.length === expected.length &&
        user.every((letter, i) => letter === expected[i])
      return { correct, expectedText, userText: user.join('') }
    }

    case '判断': {
      const user = toJudgeKey(userAnswer) ?? extractLetters(userAnswer)[0] ?? ''
      return { correct: user !== '' && user === (q.answerKeys?.[0] ?? ''), expectedText, userText: user }
    }

    case '填空': {
      const user = splitFillAnswers(userAnswer)
      const expected = q.answerKeys ?? []
      const correct =
        expected.length > 0 &&
        user.length === expected.length &&
        user.every((v, i) => normalizeAnswerText(v) === normalizeAnswerText(expected[i]))
      return { correct, expectedText, userText: user.join('；') }
    }

    default:
      // 简答：无标准答案，等用户点「我答对了 / 我答错了」
      return { correct: null, expectedText, userText: userAnswer.trim() }
  }
}
