import Dexie, { type Table } from 'dexie'

/** 题型：与 Excel「题型」列一一对应 */
export type QuestionType = '单选' | '多选' | '判断' | '填空' | '简答' | '图片'

export interface QuestionOption {
  key: string
  text: string
}

/** 题目表（对应 Excel 一行） */
export interface Question {
  /** 对应 Excel「序号」，如 "1"、"2" */
  id: string
  type: QuestionType
  /** 章节 */
  category: string
  /** 难度 */
  difficulty: string
  /** 题干 */
  stem: string
  /** A~D 选项；判断题由渲染层固定生成，填空题/简答题为空数组 */
  options: QuestionOption[]
  /** 原始答案文本（判断题为「正确 / 错误」原文） */
  answer: string
  /** 解析 / 评分要点 */
  explain: string
  /** Excel「配图文件」列的原始路径，如 ["images/01_OSI分层.png"] */
  imagePaths: string[]
  /** 图片入库后生成的唯一 key，指向 images 表（阶段二写入） */
  imageKeys?: string[]
  /**
   * 结构化标准答案（阶段二导入时由 answer 推导，供后续判题直接使用）：
   * - 单选 / 图片 / 多选：字母数组，如 ["B"]、["A","B","C","D"]
   * - 判断：["A"]（正确）或 ["B"]（错误）
   * - 填空：按中文分号拆分后的各空答案，如 ["OSI","TCP/IP"]
   * - 简答：[]（自评，无固定答案）
   */
  answerKeys?: string[]
  /** 导入时间戳 */
  createdAt?: number
}

/** 答题记录表 */
export interface AnswerRecord {
  /** 自增主键 */
  id?: number
  /** 关联 questions.id */
  questionId: string
  questionType: QuestionType
  /** 用户作答（选择题为字母串，填空为分号拼接，简答为文本） */
  userAnswer: string
  /** 1 = 答对，0 = 答错（IndexedDB 不能索引 boolean，故用数字） */
  isCorrect: 0 | 1
  /** 作答时间戳 */
  createdAt: number
}

/** 图片表：ZIP 中的原图经 Canvas 压缩后的 webp Blob */
export interface StoredImage {
  /** 唯一 key，如 "img:images/01_osi分层.png" */
  key: string
  /** 原始文件名，如 "01_OSI分层.png" */
  name: string
  /** 压缩后的 MIME，正常为 image/webp */
  mime: string
  /** 压缩后的二进制 */
  blob: Blob
  width: number
  height: number
  /** 压缩前字节数 */
  originalSize: number
  /** 压缩后字节数 */
  size: number
  createdAt: number
}

/** 题库元信息（多题库列表展示用，不含题目和图片本体） */
export interface BankMeta {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  questionCount: number
  imageCount: number
  recordCount: number
}

/** 非当前题库的完整快照（当前题库的数据放在 questions / images / records 三张表里） */
export interface BankData {
  id: string
  questions: Question[]
  images: StoredImage[]
  records: AnswerRecord[]
}

export class QuizDB extends Dexie {
  questions!: Table<Question, string>
  records!: Table<AnswerRecord, number>
  images!: Table<StoredImage, string>
  /** 多题库：元信息（列表用，不含大字段） */
  banks!: Table<BankMeta, string>
  /** 多题库：非当前题库的完整快照 */
  bankData!: Table<BankData, string>

  constructor() {
    super('quiz-app')

    this.version(1).stores({
      // 主键 id；按题型 / 章节 / 难度建立索引
      questions: 'id, type, category, difficulty',
      // 自增主键 id；记录按题目、时间、对错查询
      records: '++id, questionId, createdAt, isCorrect',
    })

    this.version(2).stores({
      questions: 'id, type, category, difficulty, createdAt',
      records: '++id, questionId, createdAt, isCorrect',
      // 主键 key；按导入时间查询
      images: 'key, createdAt',
    })

    this.version(3).stores({
      questions: 'id, type, category, difficulty, createdAt',
      records: '++id, questionId, createdAt, isCorrect',
      images: 'key, createdAt',
      // 多题库：banks 只存摘要，bankData 存非当前题库的完整数据
      banks: 'id, updatedAt',
      bankData: 'id',
    })

    this.on('ready', () => {
      console.info(
        `[quiz-db] ${this.name} v${this.verno} ready, tables = ${this.tables.map((t) => t.name).join(', ')}`,
      )
    })
  }
}

export const db = new QuizDB()

// 开发期挂到 window，方便在浏览器控制台直接检查：
//   __db.tables.map(t => t.name)   // ["questions", "records", "images"]
//   await __db.questions.count()
if (import.meta.env.DEV) {
  ;(window as unknown as { __db: QuizDB }).__db = db
}

export interface DbStatus {
  name: string
  version: number
  tables: string[]
  questionCount: number
  recordCount: number
  imageCount: number
}

/** 打开数据库并返回状态，用于启动自检 / 开发期验证 */
export async function checkDb(): Promise<DbStatus> {
  await db.open()
  const [questionCount, recordCount, imageCount] = await Promise.all([
    db.questions.count(),
    db.records.count(),
    db.images.count(),
  ])
  return {
    name: db.name,
    version: db.verno,
    tables: db.tables.map((t) => t.name),
    questionCount,
    recordCount,
    imageCount,
  }
}

export default db
