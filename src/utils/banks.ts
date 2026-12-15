import { db, type AnswerRecord, type BankMeta, type Question, type StoredImage } from '@/db'

/**
 * 多题库管理
 *
 * 设计：同一时刻只有一套「当前题库」放在 questions / images / records 三张工作表里；
 * 其它题库以完整快照的形式存在 bankData 表里（含题目、图片 blob、答题记录）。
 * 切换题库时：先把当前工作区快照存回旧题库 → 再把目标题库加载进工作区。
 * 这样页面组件完全不用改，统计 / 错题本 / 答题记录天然按题库隔离。
 */

const ACTIVE_KEY = 'quiz-active-bank'
const DEFAULT_ID = 'default'
const DEFAULT_NAME = '默认题库'

interface Snapshot {
  questions: Question[]
  images: StoredImage[]
  records: AnswerRecord[]
}

export function getActiveBankId(): string {
  return localStorage.getItem(ACTIVE_KEY) || DEFAULT_ID
}

function setActiveBankId(id: string) {
  localStorage.setItem(ACTIVE_KEY, id)
}

async function readWorking(): Promise<Snapshot> {
  const [questions, images, records] = await Promise.all([
    db.questions.toArray(),
    db.images.toArray(),
    db.records.toArray(),
  ])
  return { questions, images, records }
}

function buildMeta(id: string, name: string, createdAt: number, s: Snapshot): BankMeta {
  return {
    id,
    name,
    createdAt,
    updatedAt: Date.now(),
    questionCount: s.questions.length,
    imageCount: s.images.length,
    recordCount: s.records.length,
  }
}

/**
 * 启动时调用：老用户升级后第一次进来没有题库记录，
 * 把当前工作区里的题目登记为「默认题库」；并保证 active id 有效。
 */
export async function ensureDefaultBank(): Promise<void> {
  const banks = await db.banks.toArray()
  if (!banks.length) {
    const working = await readWorking()
    await db.banks.put(buildMeta(DEFAULT_ID, DEFAULT_NAME, Date.now(), working))
    setActiveBankId(DEFAULT_ID)
    return
  }
  if (!banks.some((b) => b.id === getActiveBankId())) {
    const newest = [...banks].sort((a, b) => b.updatedAt - a.updatedAt)[0]
    setActiveBankId(newest.id)
  }
}

export async function listBanks(): Promise<BankMeta[]> {
  // 按「导入先后」固定排序：第一个导入的永远是第 1 套，编号不会因答题/切换而变化
  const all = await db.banks.toArray()
  return all.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
}

export function newBankId(): string {
  return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function uniqueName(base: string, existing: BankMeta[]): string {
  const name = base.trim() || '未命名题库'
  if (!existing.some((b) => b.name === name)) return name
  let n = 2
  while (existing.some((b) => b.name === `${name} (${n})`)) n += 1
  return `${name} (${n})`
}

/** 把当前工作区快照存回「当前题库」，切换 / 导入前调用 */
async function stashActive(): Promise<void> {
  const activeId = getActiveBankId()
  const meta = await db.banks.get(activeId)
  if (!meta) return
  const working = await readWorking()
  await db.transaction('rw', db.bankData, db.banks, async () => {
    await db.bankData.put({ id: activeId, ...working })
    await db.banks.put(buildMeta(activeId, meta.name, meta.createdAt, working))
  })
}

/** 导入：新建一个题库并切换过去，旧题库保留 */
export async function addBankFromImport(
  name: string,
  questions: Question[],
  images: StoredImage[],
  records: AnswerRecord[] = [],
): Promise<BankMeta> {
  const existing = await db.banks.toArray()
  await stashActive()

  // 如果当前是空的「默认题库」（还没练过），直接复用它，避免多出一个空题库
  const activeMeta = await db.banks.get(getActiveBankId())
  const working = await readWorking()
  const reuseDefault =
    activeMeta &&
    activeMeta.name === DEFAULT_NAME &&
    working.questions.length === 0 &&
    working.records.length === 0

  const id = reuseDefault && activeMeta ? activeMeta.id : newBankId()
  const now = Date.now()
  const others = existing.filter((b) => b.id !== id)
  const meta: BankMeta = {
    id,
    name: uniqueName(name, others),
    createdAt: reuseDefault && activeMeta ? activeMeta.createdAt : now,
    updatedAt: now,
    questionCount: questions.length,
    imageCount: images.length,
    recordCount: records.length,
  }

  await db.transaction('rw', db.banks, db.bankData, db.questions, db.images, db.records, async () => {
    await db.questions.clear()
    await db.images.clear()
    await db.records.clear()
    if (questions.length) await db.questions.bulkPut(questions)
    if (images.length) await db.images.bulkPut(images)
    if (records.length) await db.records.bulkPut(records)
    await db.banks.put(meta)
    // 新题库成为当前题库，不需要单独快照
    await db.bankData.delete(id)
  })
  setActiveBankId(id)
  return meta
}

/** 切换当前题库：保存当前进度与记录，加载目标题库及其记录 */
export async function switchBank(targetId: string): Promise<BankMeta> {
  const currentId = getActiveBankId()
  if (targetId === currentId) {
    const meta = await db.banks.get(targetId)
    if (!meta) throw new Error('题库不存在')
    return meta
  }

  const targetMeta = await db.banks.get(targetId)
  const target = await db.bankData.get(targetId)
  if (!targetMeta || !target) throw new Error('目标题库的数据不存在')

  await stashActive()

  await db.transaction('rw', db.banks, db.bankData, db.questions, db.images, db.records, async () => {
    await db.questions.clear()
    await db.images.clear()
    await db.records.clear()
    if (target.questions.length) await db.questions.bulkPut(target.questions)
    if (target.images.length) await db.images.bulkPut(target.images)
    if (target.records.length) await db.records.bulkPut(target.records)
    // 目标题库已加载为当前题库，快照可以释放
    await db.bankData.delete(targetId)
  })

  setActiveBankId(targetId)
  return targetMeta
}

export async function deleteBank(id: string): Promise<void> {
  if (id === getActiveBankId()) {
    throw new Error('不能删除当前正在使用的题库，请先切换到别的题库')
  }
  await db.transaction('rw', db.banks, db.bankData, async () => {
    await db.banks.delete(id)
    await db.bankData.delete(id)
  })
}

export async function renameBank(id: string, name: string): Promise<void> {
  const meta = await db.banks.get(id)
  if (!meta) throw new Error('题库不存在')
  const trimmed = name.trim()
  if (!trimmed) throw new Error('题库名称不能为空')
  await db.banks.put({ ...meta, name: trimmed, updatedAt: Date.now() })
}

/* ---------------- 整库导出 / 导入（云同步用） ---------------- */

export interface BankFull {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  questions: Question[]
  images: StoredImage[]
  records: AnswerRecord[]
}

/** 导出所有题库（当前题库取工作区，其余取快照） */
export async function exportAllBanks(): Promise<BankFull[]> {
  const activeId = getActiveBankId()
  const metas = await db.banks.toArray()
  const working = await readWorking()
  const out: BankFull[] = []

  const activeMeta = metas.find((b) => b.id === activeId)
  if (activeMeta) {
    out.push({
      id: activeMeta.id,
      name: activeMeta.name,
      createdAt: activeMeta.createdAt,
      updatedAt: activeMeta.updatedAt,
      ...working,
    })
  }

  for (const m of metas) {
    if (m.id === activeId) continue
    const data = await db.bankData.get(m.id)
    out.push({
      id: m.id,
      name: m.name,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      questions: data?.questions ?? [],
      images: data?.images ?? [],
      records: data?.records ?? [],
    })
  }
  return out
}

/**
 * 合并导入若干题库（云端选中的那些）：
 * - 同 id 的本地题库被覆盖（包括当前题库，覆盖后会重新加载）
 * - 本地独有的题库保留
 * - remoteActiveId 在导入列表中时，自动切换到它
 */
export async function importBanks(
  incoming: BankFull[],
  remoteActiveId?: string,
): Promise<{ ids: string[]; activeId: string }> {
  if (!incoming.length) return { ids: [], activeId: getActiveBankId() }

  await stashActive()
  const currentActive = getActiveBankId()

  await db.transaction('rw', db.banks, db.bankData, async () => {
    for (const b of incoming) {
      const meta: BankMeta = {
        id: b.id,
        name: b.name,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt || Date.now(),
        questionCount: b.questions.length,
        imageCount: b.images.length,
        recordCount: b.records.length,
      }
      await db.banks.put(meta)
      await db.bankData.put({
        id: b.id,
        questions: b.questions,
        images: b.images,
        records: b.records,
      })
    }
  })

  const ids = incoming.map((b) => b.id)

  // 当前题库被覆盖：重新从快照加载最新内容到工作区
  if (ids.includes(currentActive)) {
    const data = await db.bankData.get(currentActive)
    if (data) {
      await db.transaction('rw', db.questions, db.images, db.records, db.bankData, async () => {
        await db.questions.clear()
        await db.images.clear()
        await db.records.clear()
        if (data.questions.length) await db.questions.bulkPut(data.questions)
        if (data.images.length) await db.images.bulkPut(data.images)
        if (data.records.length) await db.records.bulkPut(data.records)
        await db.bankData.delete(currentActive)
      })
    }
  }

  const targetActive = remoteActiveId && ids.includes(remoteActiveId) ? remoteActiveId : currentActive
  if (targetActive !== currentActive) {
    await switchBank(targetActive)
  }

  return { ids, activeId: getActiveBankId() }
}
