import { db, type AnswerRecord, type Question } from '@/db'
import { exportAllBanks, getActiveBankId, importBanks, type BankFull } from './banks'

/**
 * 云同步（Supabase）—— 整库同步
 *
 * 一个同步码对应「全部题库」（题目 + 图片 + 答题记录）。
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

export interface SyncBank {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  questions: Question[]
  images: SyncImage[]
  records: AnswerRecord[]
}

export interface SyncPayload {
  version: 2
  updatedAt: string
  activeBankId: string
  banks: SyncBank[]
}

/** 云端题库摘要（下载选择用） */
export interface RemoteBankSummary {
  id: string
  name: string
  questionCount: number
  imageCount: number
  recordCount: number
  updatedAt: number
  active: boolean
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

export function saveLastSyncTime(iso: string) {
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

/** 本地数据概况（当前题库），用于确认弹窗 */
export async function localCounts(): Promise<{ questions: number; images: number; records: number }> {
  const [questions, images, records] = await Promise.all([
    db.questions.count(),
    db.images.count(),
    db.records.count(),
  ])
  return { questions, images, records }
}

/** 收集本地全部题库（当前题库 + 其它题库快照） */
export async function buildPayload(): Promise<SyncPayload> {
  const all = await exportAllBanks()
  const banks: SyncBank[] = []

  for (const b of all) {
    // 跳过完全空的题库（例如还没导入过的默认题库）
    if (!b.questions.length && !b.records.length) continue
    const images: SyncImage[] = []
    for (const img of b.images) {
      images.push({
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
    banks.push({
      id: b.id,
      name: b.name,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      questions: b.questions,
      images,
      records: b.records,
    })
  }

  return { version: 2, updatedAt: new Date().toISOString(), activeBankId: getActiveBankId(), banks }
}

export interface PushResult {
  bankCount: number
  questions: number
  images: number
  records: number
}

/** 上传：全部题库整份覆盖云端 */
export async function pushAllToCloud(code: string): Promise<PushResult> {
  const payload = await buildPayload()
  if (!payload.banks.length) throw new Error('本地还没有题目，先导入题库')
  await rpc<unknown>('sync_push', { p_code: normalizeCode(code), p_data: payload })
  saveCode(normalizeCode(code))
  saveLastSyncTime(payload.updatedAt)
  return {
    bankCount: payload.banks.length,
    questions: payload.banks.reduce((n, b) => n + b.questions.length, 0),
    images: payload.banks.reduce((n, b) => n + b.images.length, 0),
    records: payload.banks.reduce((n, b) => n + b.records.length, 0),
  }
}

/** 拉取云端原始数据（兼容老的 v1 单题库格式） */
export async function fetchRemotePayload(code: string): Promise<SyncPayload> {
  const raw = await rpc<unknown>('sync_pull', { p_code: normalizeCode(code) })
  if (!raw) throw new Error('这个同步码对应的云端数据为空（或者不存在）')

  const p = raw as Record<string, unknown>
  if (p.version === 2 && Array.isArray(p.banks)) {
    return p as unknown as SyncPayload
  }

  // 兼容旧版本（v1）：只有一个题库
  if (Array.isArray(p.questions) && (p.questions as unknown[]).length) {
    const now = Date.now()
    const bank: SyncBank = {
      id: 'cloud-bank',
      name: '云端题库',
      createdAt: now,
      updatedAt: now,
      questions: p.questions as Question[],
      images: (p.images as SyncImage[]) ?? [],
      records: (p.records as AnswerRecord[]) ?? [],
    }
    return {
      version: 2,
      updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
      activeBankId: bank.id,
      banks: [bank],
    }
  }

  throw new Error('云端数据格式无法识别')
}

/** 把云端题库列表转成摘要（用于勾选界面） */
export function summarizeBanks(payload: SyncPayload): RemoteBankSummary[] {
  return payload.banks.map((b) => ({
    id: b.id,
    name: b.name,
    questionCount: b.questions?.length ?? 0,
    imageCount: b.images?.length ?? 0,
    recordCount: b.records?.length ?? 0,
    updatedAt: b.updatedAt,
    active: b.id === payload.activeBankId,
  }))
}

/** 把选中的云端题库解码成可写入的本地结构（图片 base64 → Blob） */
export async function materializeBanks(payload: SyncPayload, ids: string[]): Promise<BankFull[]> {
  const out: BankFull[] = []
  for (const b of payload.banks) {
    if (!ids.includes(b.id)) continue
    const images = await Promise.all(
      (b.images ?? []).map(async (img) => ({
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
    out.push({
      id: b.id,
      name: b.name,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      questions: b.questions ?? [],
      images,
      records: b.records ?? [],
    })
  }
  return out
}

/** 导入选中的云端题库到本地（合并：同 id 覆盖，本地独有保留） */
export async function importSelectedBanks(
  payload: SyncPayload,
  ids: string[],
): Promise<{ bankCount: number; questions: number; images: number; records: number; activeId: string }> {
  const selected = await materializeBanks(payload, ids)
  const { activeId } = await importBanks(selected, payload.activeBankId)
  saveLastSyncTime(payload.updatedAt)
  return {
    bankCount: selected.length,
    questions: selected.reduce((n, b) => n + b.questions.length, 0),
    images: selected.reduce((n, b) => n + b.images.length, 0),
    records: selected.reduce((n, b) => n + b.records.length, 0),
    activeId,
  }
}
