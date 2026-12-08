import { db, type AnswerRecord, type Question } from '@/db'

/**
 * 云同步（Supabase）
 *
 * 数据量估算：143 题 JSON ~200KB + 14 张 webp ~400KB → base64 后约 1MB/次。
 * 走「同步码」模式：不需要注册账号，8 位随机码就是这份数据的钥匙。
 *
 * 安全说明：数据库表对 anon 角色完全关闭（无 RLS policy），
 * 只开放两个 SECURITY DEFINER 函数（sync_pull / sync_push），
 * 必须知道完整同步码才能读写，无法遍历全部数据。
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

export const syncConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)

const CODE_KEY = 'quiz-sync-code'
const LAST_SYNC_KEY = 'quiz-sync-last'

export interface SyncImage {
  key: string
  name: string
  mime: string
  width: number
  height: number
  originalSize: number
  size: number
  createdAt: number
  /** base64（不含 data: 前缀） */
  data: string
}

export interface SyncPayload {
  version: 1
  updatedAt: string
  questions: Question[]
  images: SyncImage[]
  records: AnswerRecord[]
}

export interface SyncCounts {
  questions: number
  images: number
  records: number
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** 生成 XXXX-XXXX 形式的同步码（去掉容易混淆的 I/O/0/1） */
export function generateCode(): string {
  const pick = () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('')
  return `${pick()}-${pick()}`
}

export function normalizeCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export function isValidCode(raw: string): boolean {
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizeCode(raw))
}

export function loadSavedCode(): string {
  return localStorage.getItem(CODE_KEY) ?? ''
}

export function saveCode(code: string) {
  localStorage.setItem(CODE_KEY, code)
}

export function loadLastSync(): string {
  return localStorage.getItem(LAST_SYNC_KEY) ?? ''
}

function saveLastSync(iso: string) {
  localStorage.setItem(LAST_SYNC_KEY, iso)
}

async function rpc<T>(fn: 'sync_pull' | 'sync_push', body: Record<string, unknown>): Promise<T> {
  if (!syncConfigured) throw new Error('同步服务尚未配置')
  const key = SUPABASE_ANON_KEY as string

  // 新版 publishable key（sb_publishable_…）不是 JWT，只能放 apikey 头；
  // 老的 anon key（eyJ…）是 JWT，apikey + Authorization 都要带。
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: key,
  }
  if (!key.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${key}`
  }

  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`同步服务返回 ${res.status}：${text.slice(0, 120)}`)
  }
  return (await res.json()) as T
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('图片读取失败'))
    reader.readAsDataURL(blob)
  })
}

async function base64ToBlob(data: string, mime: string): Promise<Blob> {
  const res = await fetch(`data:${mime};base64,${data}`)
  return res.blob()
}

/** 收集本地全部数据 */
export async function buildPayload(): Promise<SyncPayload> {
  const [questions, images, records] = await Promise.all([
    db.questions.toArray(),
    db.images.toArray(),
    db.records.toArray(),
  ])

  const syncImages: SyncImage[] = []
  for (const img of images) {
    syncImages.push({
      key: img.key,
      name: img.name,
      mime: img.mime,
      width: img.width,
      height: img.height,
      originalSize: img.originalSize,
      size: img.size,
      createdAt: img.createdAt,
      data: await blobToBase64(img.blob),
    })
  }

  return { version: 1, updatedAt: new Date().toISOString(), questions, images: syncImages, records }
}

/** 本地数据概况，用于确认弹窗 */
export async function localCounts(): Promise<SyncCounts> {
  const [questions, images, records] = await Promise.all([
    db.questions.count(),
    db.images.count(),
    db.records.count(),
  ])
  return { questions, images, records }
}

/** 上传（整份覆盖云端） */
export async function pushToCloud(code: string): Promise<SyncCounts> {
  const payload = await buildPayload()
  await rpc<unknown>('sync_push', { p_code: normalizeCode(code), p_data: payload })
  saveCode(normalizeCode(code))
  saveLastSync(payload.updatedAt)
  return {
    questions: payload.questions.length,
    images: payload.images.length,
    records: payload.records.length,
  }
}

/** 下载（整份覆盖本地） */
export async function pullFromCloud(code: string): Promise<SyncCounts> {
  const payload = (await rpc<SyncPayload | null>('sync_pull', { p_code: normalizeCode(code) })) ?? null
  if (!payload || !payload.questions?.length) {
    throw new Error('这个同步码对应的云端数据为空（或者不存在）')
  }

  const imageRows = await Promise.all(
    (payload.images ?? []).map(async (img) => ({
      key: img.key,
      name: img.name,
      mime: img.mime,
      width: img.width,
      height: img.height,
      originalSize: img.originalSize,
      size: img.size,
      createdAt: img.createdAt,
      blob: await base64ToBlob(img.data, img.mime),
    })),
  )

  await db.transaction('rw', db.questions, db.images, db.records, async () => {
    await db.questions.clear()
    await db.images.clear()
    await db.records.clear()
    await db.questions.bulkPut(payload.questions)
    if (imageRows.length) await db.images.bulkPut(imageRows)
    if (payload.records?.length) await db.records.bulkPut(payload.records)
  })

  saveCode(normalizeCode(code))
  saveLastSync(payload.updatedAt)
  return {
    questions: payload.questions.length,
    images: payload.images?.length ?? 0,
    records: payload.records?.length ?? 0,
  }
}
