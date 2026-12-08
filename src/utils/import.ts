import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import type { Question, QuestionOption, QuestionType, StoredImage } from '@/db'
import { compressImage } from './image'

export interface ImportIssue {
  row: number
  message: string
}

export interface ParsedBank {
  questions: Question[]
  images: StoredImage[]
  /** 阻断性问题（缺图、缺表头等） */
  issues: ImportIssue[]
  /** 非阻断提示（未知题型被跳过等） */
  warnings: string[]
  stats: {
    xlsxName: string
    sheetName: string
    dataRows: number
    skippedRows: number
    imageCount: number
    originalBytes: number
    compressedBytes: number
    byType: Record<string, number>
  }
}

export interface ParseProgress {
  phase: 'unzip' | 'parse' | 'image' | 'done'
  current: number
  total: number
  message: string
}

type OnProgress = (p: ParseProgress) => void

const QUESTION_TYPES: QuestionType[] = ['单选', '多选', '判断', '填空', '简答', '图片']

const TYPE_ALIASES: Record<string, QuestionType> = {
  单选: '单选',
  单选题: '单选',
  单项选择: '单选',
  单项选择题: '单选',
  多选: '多选',
  多选题: '多选',
  多项选择: '多选',
  多项选择题: '多选',
  判断: '判断',
  判断题: '判断',
  填空: '填空',
  填空题: '填空',
  简答: '简答',
  简答题: '简答',
  图片: '图片',
  图片题: '图片',
  识图题: '图片',
}

const JUDGE_TRUE = /^(A|正确|对|√|是|T|TRUE|Y|YES)$/
const JUDGE_FALSE = /^(B|错误|错|×|X|否|F|FALSE|N|NO)$/

/** 表头归一化：去掉所有空白与括号，便于容错匹配 */
function normHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .replace(/[（）()]/g, '')
}

function normPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase()
}

function baseName(path: string): string {
  const p = path.replace(/\\/g, '/')
  return (p.split('/').pop() ?? p).toLowerCase()
}

/** 保留原始大小写的文件名（导出时需要原样还原） */
function fileName(path: string): string {
  const p = path.replace(/\\/g, '/')
  return p.split('/').pop() ?? p
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

/** 判断题：正确/错误 → A/B */
export function toJudgeKey(raw: string): 'A' | 'B' | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (!s) return null
  if (JUDGE_TRUE.test(s)) return 'A'
  if (JUDGE_FALSE.test(s)) return 'B'
  return null
}

/** 填空题：按中文分号（兼容英文分号）拆分，去空格、丢空项 */
export function splitFillAnswers(raw: string): string[] {
  return raw
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 选择题答案：提取 A~D 字母，去重并按字母排序 */
export function extractLetters(raw: string): string[] {
  const letters = (raw.toUpperCase().match(/[A-Z]/g) ?? []).filter((l) => 'ABCD'.includes(l))
  return [...new Set(letters)].sort()
}

function cleanOptionText(text: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`^\\s*${escaped}\\s*[.、,，:：)）]?\\s*`), '').trim()
}

function normalizeType(raw: string): QuestionType | null {
  const key = raw.replace(/\s+/g, '')
  if (TYPE_ALIASES[key]) return TYPE_ALIASES[key]
  const hit = QUESTION_TYPES.find((t) => key.startsWith(t))
  return hit ?? null
}

/** 拆分「配图文件」列：支持多张图，用中英文分号 / 顿号 / 逗号 / 换行分隔 */
function splitImagePaths(raw: string): string[] {
  return raw
    .split(/[;；、,，\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

interface ResolvedImage {
  /** zip 内条目完整路径 */
  entryName: string
  /** Excel 里写的原始路径 */
  rawPath: string
  row: number
}

/**
 * 解析 我的题库.zip：
 * 1) 解压并定位 题目.xlsx（兼容外面多套一层目录）
 * 2) 读取第一个 Sheet，按表头映射成 Question[]
 * 3) 压缩 images/ 下的图片，生成 key
 */
export async function parseBank(file: Blob, onProgress?: OnProgress): Promise<ParsedBank> {
  const report = (p: ParseProgress) => onProgress?.(p)

  report({ phase: 'unzip', current: 0, total: 1, message: '正在解压 ZIP…' })
  const zip = await JSZip.loadAsync(file)

  const entries = Object.values(zip.files).filter((f) => !f.dir)
  const xlsxEntry =
    entries.find((f) => /\.xlsx$/i.test(f.name) && /题目/.test(baseName(f.name))) ??
    entries.find((f) => /\.xlsx$/i.test(f.name))

  if (!xlsxEntry) {
    throw new Error('ZIP 里没有找到 .xlsx 文件（期望 题目.xlsx）')
  }

  // 建索引：完整路径 / 去掉顶层目录后的路径 / 文件名，三种方式都能命中
  const imageEntries = entries.filter((f) => {
    const p = normPath(f.name)
    return p.includes('images/') || p.startsWith('images/')
  })

  const byPath = new Map<string, string>()
  const byStripped = new Map<string, string>()
  const byBase = new Map<string, string>()
  for (const entry of imageEntries) {
    const p = normPath(entry.name)
    byPath.set(p, entry.name)
    const stripped = p.split('/').slice(1).join('/')
    if (stripped && !byStripped.has(stripped)) byStripped.set(stripped, entry.name)
    const base = baseName(entry.name)
    if (!byBase.has(base)) byBase.set(base, entry.name)
  }

  report({ phase: 'parse', current: 0, total: 1, message: '正在解析 题目.xlsx…' })
  const xlsxBuf = await xlsxEntry.async('arraybuffer')
  const workbook = XLSX.read(xlsxBuf, { type: 'array' })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new Error('题目.xlsx 里没有可用的 Sheet')
  const sheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: false })

  // 找表头行：同时包含「序号」和「题干」的那一行（允许前面有标题行）
  const headerRowIndex = rows.findIndex(
    (row) => row.some((c) => normHeader(c) === '序号') && row.some((c) => normHeader(c) === '题干'),
  )
  if (headerRowIndex < 0) throw new Error('题目.xlsx 里找不到表头行（需要包含「序号」「题干」列）')

  const headerRow = rows[headerRowIndex]
  const col = new Map<string, number>()
  headerRow.forEach((h, i) => {
    const key = normHeader(h)
    if (key && !col.has(key)) col.set(key, i)
  })

  const required = ['序号', '题型', '题干', '答案']
  const missing = required.filter((k) => !col.has(k))
  if (missing.length) throw new Error(`题目.xlsx 缺少必需列：${missing.join('、')}`)

  const get = (row: unknown[], key: string): string => {
    const idx = col.get(key)
    return idx === undefined ? '' : str(row[idx])
  }

  const questions: Question[] = []
  const issues: ImportIssue[] = []
  const warnings: string[] = []
  const byType: Record<string, number> = {}
  const resolvedImages: ResolvedImage[] = []
  const imageKeyByEntry = new Map<string, string>()
  let skippedRows = 0
  let dataRows = 0

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r]
    const lineNo = r + 1 // Excel 行号（1 基）
    const id = get(row, '序号')
    const stem = get(row, '题干')
    if (!id && !stem) continue // 空行 / 章节分隔行

    dataRows++

    const rawType = get(row, '题型')
    const type = normalizeType(rawType)
    if (!type) {
      skippedRows++
      warnings.push(`第 ${lineNo} 行：未知题型「${rawType}」，已跳过`)
      continue
    }
    if (!id) {
      issues.push({ row: lineNo, message: '缺少「序号」，无法作为题目 id' })
      continue
    }
    if (!stem) {
      issues.push({ row: lineNo, message: `题目 ${id} 缺少「题干」` })
      continue
    }

    // 选项：单选 / 多选 / 图片题从 A~D 列读取
    let options: QuestionOption[] = []
    if (type === '单选' || type === '多选' || type === '图片') {
      options = (['A', 'B', 'C', 'D'] as const)
        .map((key) => ({ key, text: cleanOptionText(get(row, `选项${key}`), key) }))
        .filter((o) => o.text.length > 0)
      if (options.length < 2) {
        issues.push({ row: lineNo, message: `题目 ${id}（${type}）选项不足 2 个` })
        continue
      }
    }

    // 判断题：固定 A=正确 / B=错误，并把答案映射成 A/B
    let answer = get(row, '答案')
    let answerKeys: string[] = []

    if (type === '判断') {
      options = [
        { key: 'A', text: '正确' },
        { key: 'B', text: '错误' },
      ]
      const judgeKey = toJudgeKey(answer)
      if (!judgeKey) {
        issues.push({ row: lineNo, message: `题目 ${id}（判断）答案「${answer}」无法映射为正确/错误` })
        continue
      }
      answerKeys = [judgeKey]
    } else if (type === '单选' || type === '图片') {
      answerKeys = extractLetters(answer).slice(0, 1)
      if (answerKeys.length === 0) {
        issues.push({ row: lineNo, message: `题目 ${id}（${type}）答案「${answer}」不是 A~D` })
        continue
      }
    } else if (type === '多选') {
      answerKeys = extractLetters(answer)
      if (answerKeys.length === 0) {
        issues.push({ row: lineNo, message: `题目 ${id}（多选）答案「${answer}」不含 A~D` })
        continue
      }
    } else if (type === '填空') {
      answerKeys = splitFillAnswers(answer)
      if (answerKeys.length === 0) {
        issues.push({ row: lineNo, message: `题目 ${id}（填空）没有答案` })
        continue
      }
    } else {
      // 简答：自由评分，标准答案只作展示
      answerKeys = []
    }

    // 图片：优先「配图文件」，为空时用「题图」兜底
    const rawImageCell = get(row, '配图文件') || get(row, '题图')
    const paths = splitImagePaths(rawImageCell)
    const keys: string[] = []

    for (const rawPath of paths) {
      const entryName = findImageEntry(rawPath, byPath, byStripped, byBase)
      if (!entryName) {
        issues.push({
          row: lineNo,
          message: `题目 ${id} 的图片「${rawPath}」在 ZIP 的 images/ 中不存在`,
        })
        continue
      }
      resolvedImages.push({ entryName, rawPath, row: lineNo })
      const existingKey = imageKeyByEntry.get(entryName)
      if (existingKey) keys.push(existingKey)
      else {
        // 先占位，压缩完成后回填
        const placeholder = `pending:${entryName}`
        imageKeyByEntry.set(entryName, placeholder)
        keys.push(placeholder)
      }
    }

    byType[type] = (byType[type] ?? 0) + 1
    questions.push({
      id,
      type,
      category: get(row, '章节'),
      difficulty: get(row, '难度'),
      stem,
      options,
      answer,
      explain: get(row, '解析/评分要点') || get(row, '解析') || get(row, '解析/评分要点'),
      imagePaths: paths,
      imageKeys: keys,
      answerKeys,
      createdAt: Date.now(),
    })
  }

  // 压缩图片（同一张图只压一次）
  const uniqueEntries = [...imageKeyByEntry.keys()]
  const images: StoredImage[] = []
  let originalBytes = 0
  let compressedBytes = 0

  for (let i = 0; i < uniqueEntries.length; i++) {
    const entryName = uniqueEntries[i]
    report({
      phase: 'image',
      current: i,
      total: uniqueEntries.length,
      message: `正在压缩图片 ${i + 1}/${uniqueEntries.length}`,
    })
    const zipFile = zip.file(entryName)
    if (!zipFile) continue
    try {
      const raw = await zipFile.async('blob')
      const compressed = await compressImage(raw)
      const key = `img:${normPath(entryName)}`
      const stored: StoredImage = {
        key,
        name: fileName(entryName),
        mime: compressed.mime,
        blob: compressed.blob,
        width: compressed.width,
        height: compressed.height,
        originalSize: raw.size,
        size: compressed.blob.size,
        createdAt: Date.now(),
      }
      images.push(stored)
      imageKeyByEntry.set(entryName, key)
      originalBytes += raw.size
      compressedBytes += compressed.blob.size
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      warnings.push(`图片「${entryName}」压缩失败：${msg}`)
      imageKeyByEntry.delete(entryName)
    }
  }

  // 回填真实 key（去重、去掉压缩失败的）
  for (const q of questions) {
    q.imageKeys = (q.imageKeys ?? [])
      .map((k) => imageKeyByEntry.get(k.replace(/^pending:/, '')) ?? '')
      .filter(Boolean)
  }

  report({ phase: 'done', current: 1, total: 1, message: '解析完成' })

  return {
    questions,
    images,
    issues,
    warnings,
    stats: {
      xlsxName: xlsxEntry.name,
      sheetName,
      dataRows,
      skippedRows,
      imageCount: images.length,
      originalBytes,
      compressedBytes,
      byType,
    },
  }
}

function findImageEntry(
  rawPath: string,
  byPath: Map<string, string>,
  byStripped: Map<string, string>,
  byBase: Map<string, string>,
): string | null {
  const p = normPath(rawPath)
  if (byPath.has(p)) return byPath.get(p)!
  if (byStripped.has(p)) return byStripped.get(p)!
  // 去掉 Excel 里可能写的 "我的题库/" 前缀
  const stripped = p.split('/').slice(1).join('/')
  if (stripped && byStripped.has(stripped)) return byStripped.get(stripped)!
  const base = baseName(p)
  if (byBase.has(base)) return byBase.get(base)!
  return null
}
