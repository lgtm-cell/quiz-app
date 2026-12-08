import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import type { AnswerRecord, Question, StoredImage } from '@/db'
import { expectedAnswerText } from './judge'

/** 与最初上传的 题目.xlsx 完全一致的表头（顺序、空格都不能改） */
export const EXPORT_HEADERS = [
  '序号',
  '题型',
  '章节',
  '难度',
  '题干',
  '选项A',
  '选项B',
  '选项C',
  '选项D',
  '答案',
  '解析 / 评分要点',
  '配图文件',
  '题图',
] as const

/** ZIP 内的顶层目录，与原始包保持一致 */
const ROOT_DIR = '我的题库'

export interface ExportProgress {
  phase: 'image' | 'zip' | 'done'
  current: number
  total: number
  message: string
}

function byId(a: Question, b: Question): number {
  const na = Number(a.id)
  const nb = Number(b.id)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a.id.localeCompare(b.id)
}

function mimeForName(name: string): { mime: string; quality?: number } {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'jpg' || ext === 'jpeg') return { mime: 'image/jpeg', quality: 0.92 }
  if (ext === 'webp') return { mime: 'image/webp' }
  return { mime: 'image/png' }
}

/**
 * 把 IndexedDB 里的 webp 图重新编码回原始扩展名对应的格式，
 * 保证导出的 images/ 文件名、后缀与上传时一致。
 */
async function reencodeImage(img: StoredImage): Promise<Blob> {
  const { mime, quality } = mimeForName(img.name)
  if (img.mime === mime) return img.blob

  const bitmap = await createImageBitmap(img.blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建 Canvas 上下文')
    ctx.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('图片编码失败'))),
        mime,
        quality,
      )
    })
  } finally {
    bitmap.close()
  }
}

/** 生成 题目.xlsx 的二进制内容 */
export function buildWorkbook(questions: Question[]): ArrayBuffer {
  const rows: (string | number)[][] = [EXPORT_HEADERS.slice() as unknown as string[]]

  for (const q of [...questions].sort(byId)) {
    const opt = (key: string) => q.options.find((o) => o.key === key)?.text ?? ''
    rows.push([
      q.id,
      q.type,
      q.category,
      q.difficulty,
      q.stem,
      opt('A'),
      opt('B'),
      opt('C'),
      opt('D'),
      q.answer,
      q.explain,
      (q.imagePaths ?? []).join('；'),
      '',
    ])
  }

  const ws = XLSX.utils.aoa_to_sheet(rows)
  ws['!cols'] = [
    { wch: 6 }, { wch: 8 }, { wch: 16 }, { wch: 8 }, { wch: 60 },
    { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 14 },
    { wch: 60 }, { wch: 28 }, { wch: 10 },
  ]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '题库')
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
}

/**
 * 导出题库 ZIP：与上传时结构一致
 *   我的题库/题目.xlsx
 *   我的题库/images/xxx.png
 */
export async function buildBankZip(
  questions: Question[],
  images: StoredImage[],
  onProgress?: (p: ExportProgress) => void,
): Promise<Blob> {
  const zip = new JSZip()
  const root = zip.folder(ROOT_DIR)
  if (!root) throw new Error('创建 ZIP 目录失败')

  root.file('题目.xlsx', buildWorkbook(questions))

  const imageFolder = root.folder('images')
  if (!imageFolder) throw new Error('创建 images 目录失败')

  // 文件名以「配图文件」列里的原始路径为准，保证导出包与上传包的文件名（含大小写）一致
  const byKey = new Map(images.map((i) => [i.key, i]))
  const byName = new Map(images.map((i) => [i.name.toLowerCase(), i]))
  const plan: { name: string; img: StoredImage }[] = []
  const usedKeys = new Set<string>()
  const usedNames = new Set<string>()

  const push = (img: StoredImage, preferredName?: string) => {
    if (usedKeys.has(img.key)) return
    usedKeys.add(img.key)
    let name = preferredName || img.name
    if (usedNames.has(name.toLowerCase())) {
      const dot = name.lastIndexOf('.')
      const stem = dot > 0 ? name.slice(0, dot) : name
      const ext = dot > 0 ? name.slice(dot) : ''
      let n = 2
      while (usedNames.has(`${stem}_${n}${ext}`.toLowerCase())) n += 1
      name = `${stem}_${n}${ext}`
    }
    usedNames.add(name.toLowerCase())
    plan.push({ name, img })
  }

  for (const q of questions) {
    const paths = q.imagePaths ?? []
    const keys = q.imageKeys ?? []
    paths.forEach((path, idx) => {
      const base = path.split('/').pop() ?? path
      const img = (keys[idx] ? byKey.get(keys[idx]) : undefined) ?? byName.get(base.toLowerCase())
      if (img) push(img, base)
    })
  }
  for (const img of images) push(img)

  for (let i = 0; i < plan.length; i++) {
    const { name, img } = plan[i]
    onProgress?.({
      phase: 'image',
      current: i + 1,
      total: plan.length,
      message: `正在打包图片 ${i + 1}/${plan.length}`,
    })
    const blob = await reencodeImage(img)
    imageFolder.file(name, blob)
  }

  onProgress?.({ phase: 'zip', current: 1, total: 1, message: '正在压缩 ZIP…' })
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  onProgress?.({ phase: 'done', current: 1, total: 1, message: '打包完成' })
  return blob
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 答题记录 CSV（带 BOM，Excel 直接双击不乱码） */
export function buildRecordsCsv(records: AnswerRecord[], questions: Map<string, Question>): string {
  const header = ['记录ID', '题号', '题型', '章节', '题干', '我的答案', '正确答案', '是否正确', '作答时间']
  const lines = [header.join(',')]

  const sorted = [...records].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
  for (const r of sorted) {
    const q = questions.get(r.questionId)
    lines.push(
      [
        r.id ?? '',
        r.questionId,
        r.questionType,
        q?.category ?? '',
        q?.stem ?? '',
        r.userAnswer,
        q ? expectedAnswerText(q) : '',
        r.isCorrect ? '正确' : '错误',
        new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false }),
      ]
        .map(csvCell)
        .join(','),
    )
  }

  return '\ufeff' + lines.join('\r\n')
}

/** 触发浏览器下载 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function timestamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}
