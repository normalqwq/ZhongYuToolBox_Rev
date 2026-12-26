/**
 * PDF 上传云笔记（App 原生格式 note_v2）
 *
 * 逻辑取自桌面版 2026-09-25 新版实现：
 * - PDF 在浏览器本地用 pdfjs 渲染成图片（不再依赖 pdf2img 远端服务）
 * - 每页基于 example/app-template 的 ObjectBox 模板（data.mdb / lock.mdb / snapshot.bin）
 *   做等长字节替换，生成官方 App 可识别的画板数据
 * - 每页上传 5 个文件：data.mdb、lock.mdb、snapshot.bin、{imgUuid}.jpg、screenshot.png
 * - 每页写入 5 条资源记录，最后保存笔记
 */
import { aesEncrypt } from '@/utils/crypto'
import { uploadFile, getOssDateStr } from '@/utils/oss'
import { blobToMd5, type PdfPageImage } from '@/utils/pdf'

/** 模板目录（public 下，根相对路径） */
const TEMPLATE_BASE = '/example/app-template/'
const TEMPLATE_FILES = ['data.mdb', 'snapshot.bin', 'lock.mdb'] as const

/** 模板中的占位 UUID / 哈希 / 路径，替换时必须等长 */
const TPL_PAGE_UUID = '663fa741-761a-4cdf-87e9-af9dbd3d65f4'
const TPL_IMG_UUID = '3c7e11a7-abf7-48b9-be95-92004685ca67'
const TPL_FILE_UUID = '7a9f2e3f-6cc3-49f0-8a75-8018e978c39e'
const TPL_SNAP_UUID = 'e9f509fe-9f71-45ea-b708-1cd22329bd2d'
const TPL_RES_UUID = 'f65f0cf8-e883-426d-87b8-9fb3428865dd'
const TPL_SHA256 = 'fbb9a1cb7b079c93a10893da1d35eb82fc9f17c008493dd0800e919dc0ce0079'
const TPL_NOTE_PATH = '2295/note/a90a7564ba884cc2928db8e072ff4368/1790279207798'
const TPL_NOTE_ID_LEN = 32

/** 模板内页面尺寸字段：srcWidth=1039、srcHeight=1920（int32 小端） */
const TPL_PAGE_W = 1039
const TPL_PAGE_H = 1920
const MIN_PAGE_H = 200
const MAX_PAGE_H = 8000

/** PDF 渲染参数 */
const TARGET_HEIGHT = 1039 * 2
const MIN_EDGE = 900
const MAX_AREA = 16 * 1024 * 1024

interface PageArtifact {
  pageNum: number
  blob: Blob
  width: number
  height: number
}

interface ResourceEntry {
  id: string
  fileId: string
  userId: number
  pageName: string
  pageIndex: number
  md5: string
  resourceType: number
  ossImageUrl: string
  createTimeStamp: string
  updateTimeStamp: string
  toBeUploaded: boolean
  wasDeleted: boolean
}

let templateCache: Record<string, ArrayBuffer> | null = null

/** 加载 App 模板文件（缓存） */
async function loadTemplates(): Promise<Record<string, ArrayBuffer>> {
  if (templateCache) return templateCache
  const cache: Record<string, ArrayBuffer> = {}
  for (const name of TEMPLATE_FILES) {
    const resp = await fetch(TEMPLATE_BASE + name)
    if (!resp.ok) throw new Error('加载 App 模板文件失败: ' + name)
    cache[name] = await resp.arrayBuffer()
  }
  templateCache = cache
  return cache
}

/** 等长字节替换（长度不一致直接报错，避免破坏 ObjectBox 结构） */
function replaceEqual(src: ArrayBufferLike, from: string, to: string): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const fromBytes = enc.encode(from)
  const toBytes = enc.encode(to)
  if (fromBytes.length !== toBytes.length) {
    throw new Error(`替换长度不一致: "${from}" -> "${to}"`)
  }
  const buf = new Uint8Array(src.byteLength)
  buf.set(new Uint8Array(src))
  outer: for (let i = 0; i <= buf.length - fromBytes.length; i++) {
    for (let j = 0; j < fromBytes.length; j++) {
      if (buf[i + j] !== fromBytes[j]) continue outer
    }
    buf.set(toBytes, i)
    i += fromBytes.length - 1
  }
  return buf
}

/** 按页面宽高比改写 data.mdb 里的画板高度（避免 App 内被拉伸） */
function patchPageSize(
  src: Uint8Array<ArrayBuffer>,
  width: number,
  height: number
): Uint8Array<ArrayBuffer> {
  if (!width || !height) return src
  const nextHeight = Math.min(
    MAX_PAGE_H,
    Math.max(MIN_PAGE_H, Math.round((TPL_PAGE_W * width) / height))
  )
  if (nextHeight === TPL_PAGE_H) return src
  const buf = new Uint8Array(src)
  const le = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255]
  const pattern = [...le(TPL_PAGE_W), ...le(TPL_PAGE_H)]
  const replacement = le(nextHeight)
  let hits = 0
  for (let i = 0; i + 8 <= buf.length; i++) {
    let match = true
    for (let j = 0; j < 8; j++) {
      if (buf[i + j] !== pattern[j]) {
        match = false
        break
      }
    }
    if (match) {
      buf.set(replacement, i + 4)
      hits++
      i += 7
    }
  }
  if (hits === 0) throw new Error('data.mdb 模板中未找到页面尺寸字段（1039/1920）')
  return buf
}

/** SHA-256（小写 hex） */
async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** 生成自定义 fileId（须含 g-z 字符） */
export function generateCustomFileId(prefix = 'h', length = 32): string {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz'
  for (;;) {
    let body = ''
    for (let i = 0; i < length - prefix.length; i++) {
      body += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    if (/[g-z]/.test(body)) return prefix + body
  }
}

/** 页目录名长度：与模板路径等长（userId 越长，pageHash 越短） */
function pageHashLength(userId: string): number {
  return Math.min(16, Math.max(8, 13 - (userId.length - 4)))
}

/** 取数字串末 N 位 */
function tailDigits(length: number, seed: number): string {
  const s = String(seed)
  return s.length >= length ? s.slice(s.length - length) : s.padStart(length, '1')
}

/** 本地时间戳 YYYY-MM-DD HH:mm:ss */
function formatTimestamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
}

/** 从 token 解析 userId */
function getUserIdFromToken(): string {
  const token = localStorage.getItem('token') || ''
  try {
    const payload = JSON.parse(atob(token.split('.')[1]))
    return payload.sub || payload.nameid || payload.userId || ''
  } catch {
    return ''
  }
}

/** token 是否有效（预留 5 分钟） */
export function isTokenValid(): boolean {
  const token = localStorage.getItem('token')
  if (!token) return false
  try {
    const payload = JSON.parse(atob(token.split('.')[1]))
    return !!payload.exp && payload.exp > Date.now() / 1000 + 300
  } catch {
    return false
  }
}

/** canvas 编码为 webp（失败回退 png） */
function canvasToImage(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('画布编码失败'))
        return
      }
      if (blob.type === 'image/webp') {
        resolve(blob)
        return
      }
      canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('画布编码失败'))), 'image/png')
    }, 'image/webp', 0.85)
  })
}

/** PDF 本地渲染为图片（pdfjs） */
async function renderPdfPages(
  file: File,
  onProgress?: (percent: number, current: number, total: number) => void
): Promise<PageArtifact[]> {
  const pdfjs: any = await import('pdfjs-dist/build/pdf.mjs')
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  if (!pdfjs.GlobalWorkerOptions.workerPort && !pdfjs.GlobalWorkerOptions.workerSrc) {
    try {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(workerUrl, { type: 'module' })
    } catch {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    }
  }
  onProgress?.(0.02, 0, 1)

  const data = new Uint8Array(await file.arrayBuffer())
  const doc = await pdfjs.getDocument({ data }).promise
  const total = doc.numPages
  const result: PageArtifact[] = []
  try {
    for (let n = 1; n <= total; n++) {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const byHeight = TARGET_HEIGHT / base.height
      const byEdge = MIN_EDGE / Math.min(base.width, base.height)
      let scale = Math.max(byHeight, byEdge)
      const area = base.width * scale * base.height * scale
      if (area > MAX_AREA) scale *= Math.sqrt(MAX_AREA / area)

      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('画布初始化失败')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport } as any).promise

      const blob = await canvasToImage(canvas)
      result.push({ pageNum: n, blob, width: canvas.width, height: canvas.height })
      onProgress?.(Math.min(0.98, n / total), n, total)
    }
  } finally {
    try {
      doc.destroy()
    } catch {
      /* ignore */
    }
  }
  onProgress?.(1, total, total)
  return result
}

/** 保存资源列表 */
async function saveResourceList(resourceList: ResourceEntry[]): Promise<void> {
  const token = localStorage.getItem('token')
  const resp = await fetch('/api/CloudNotes/api/Resources/AddOrUpdate', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json; charset=UTF-8'
    },
    body: aesEncrypt(JSON.stringify(resourceList))
  })
  const result = await resp.json()
  if (result.code !== 0) throw new Error('保存资源失败: ' + JSON.stringify(result))
}

/** 保存笔记 */
async function saveNote(
  userId: string,
  noteId: string,
  fileName: string,
  todayStr: string,
  ossRoot: string
): Promise<void> {
  const token = localStorage.getItem('token')
  const fileUrl = `${ossRoot}note_v2/res/${userId}/${todayStr}/${noteId}/`
  const resp = await fetch('/api/CloudNotes/api/Notes/AddOrUpdate', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json; charset=UTF-8'
    },
    body: aesEncrypt(
      JSON.stringify({
        fileId: noteId,
        fileName,
        parentId: '0',
        type: '12',
        fileUrl
      })
    )
  })
  const result = await resp.json()
  if (result.code !== 0) throw new Error('保存笔记失败: ' + JSON.stringify(result))
}

export interface UploadPdfOptions {
  file: File
  noteName: string
  /** 已转换好的图片（可跳过本地渲染） */
  images?: PdfPageImage[]
  onProgress?: (percent: number, text: string) => void
}

/** PDF 上传为云笔记主流程 */
export async function uploadPdfAsNote(opts: UploadPdfOptions): Promise<PdfPageImage[]> {
  const { file, noteName, onProgress } = opts
  const report = (p: number, t: string) => onProgress?.(p, t)

  if (!isTokenValid()) throw new Error('登录已过期，请重新登录')

  report(3, '正在加载模板文件...')
  const templates = await loadTemplates()

  report(10, '正在转换PDF...')
  const pages: PageArtifact[] =
    opts.images && opts.images.length
      ? opts.images.map((img, i) => ({
          pageNum: img.pageNum || i + 1,
          blob: img.blob,
          width: (img as any).width,
          height: (img as any).height
        }))
      : await renderPdfPages(file, (p, c, t) => report(10 + p * 25, `转换PDF：第 ${c}/${t} 页`))

  const userId = getUserIdFromToken()
  if (!userId) throw new Error('无法从登录凭据解析用户 ID，请重新登录后再试')

  const noteId = generateCustomFileId()
  const todayStr = getOssDateStr()
  const timestamp = formatTimestamp(new Date())
  const seedBase = Date.now()
  const hashLen = pageHashLength(userId)

  report(38, '正在生成画板数据...')

  interface PreparedPage {
    pageHash: string
    imgUuid: string
    resUuid: string
    dataMdb: Blob
    lockMdb: Blob
    snapshot: Blob
    imgBlob: Blob
    dataMd5: string
    lockMd5: string
    snapMd5: string
    imgMd5: string
  }

  const prepared: PreparedPage[] = []
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]
    const pageHash = tailDigits(hashLen, seedBase + i * 1000 + Math.floor(Math.random() * 500))
    const pageUuid = crypto.randomUUID()
    const imgUuid = crypto.randomUUID()
    const fileUuid = crypto.randomUUID()
    const snapUuid = crypto.randomUUID()
    const resUuid = crypto.randomUUID()

    const [imgMd5, imgSha] = await Promise.all([blobToMd5(page.blob), sha256Hex(page.blob)])

    let width = page.width
    let height = page.height
    if (!width || !height) {
      const bitmap = await createImageBitmap(page.blob)
      width = bitmap.width
      height = bitmap.height
      bitmap.close?.()
    }

    // data.mdb：6 处等长替换 + 路径替换 + 页面尺寸改写
    let mdb = replaceEqual(templates['data.mdb'], TPL_PAGE_UUID, pageUuid)
    mdb = replaceEqual(mdb.buffer, `${TPL_IMG_UUID}.jpg`, `${imgUuid}.jpg`)
    mdb = replaceEqual(mdb.buffer, `${TPL_FILE_UUID}_file.bin`, `${fileUuid}_file.bin`)
    mdb = replaceEqual(mdb.buffer, TPL_SNAP_UUID, snapUuid)
    mdb = replaceEqual(mdb.buffer, TPL_RES_UUID, resUuid)
    mdb = replaceEqual(mdb.buffer, TPL_SHA256, imgSha)
    mdb = replaceEqual(mdb.buffer, TPL_NOTE_PATH, `${userId}/note/${noteId}/${pageHash}`)
    mdb = patchPageSize(mdb, width, height)

    // snapshot.bin：4 处等长替换
    let snap = replaceEqual(templates['snapshot.bin'], TPL_PAGE_UUID, pageUuid)
    snap = replaceEqual(snap.buffer, `${TPL_IMG_UUID}.jpg`, `${imgUuid}.jpg`)
    snap = replaceEqual(snap.buffer, `${TPL_FILE_UUID}_file.bin`, `${fileUuid}_file.bin`)
    snap = replaceEqual(snap.buffer, TPL_SNAP_UUID, snapUuid)

    const dataMdb = new Blob([mdb], { type: 'application/octet-stream' })
    const snapshot = new Blob([snap], { type: 'application/octet-stream' })
    const lockMdb = new Blob([templates['lock.mdb']], { type: 'application/octet-stream' })

    const [dataMd5, lockMd5, snapMd5] = await Promise.all([
      blobToMd5(dataMdb),
      blobToMd5(lockMdb),
      blobToMd5(snapshot)
    ])

    prepared.push({
      pageHash,
      imgUuid,
      resUuid,
      dataMdb,
      lockMdb,
      snapshot,
      imgBlob: page.blob,
      dataMd5,
      lockMd5,
      snapMd5,
      imgMd5
    })
  }

  report(45, '正在上传页面数据...')

  const resources: ResourceEntry[] = []
  let ossRoot = ''
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i]
    const files: Array<[Blob, string]> = [
      [p.dataMdb, 'data.mdb'],
      [p.lockMdb, 'lock.mdb'],
      [p.snapshot, 'snapshot.bin'],
      [p.imgBlob, `${p.imgUuid}.jpg`],
      [p.imgBlob, 'screenshot.png']
    ]
    let firstUrl = ''
    for (const [blob, name] of files) {
      let url = ''
      try {
        url = await uploadFile(blob, userId, 'note_v2', noteId, `${p.pageHash}/${name}`)
      } catch {
        // STS 可能过期，重试一次
        url = await uploadFile(blob, userId, 'note_v2', noteId, `${p.pageHash}/${name}`)
      }
      if (!firstUrl) firstUrl = url
    }
    if (!ossRoot) {
      const u = new URL(firstUrl)
      ossRoot = u.protocol + '//' + u.host + '/'
    }
    const ossBase = `${ossRoot}note_v2/res/${userId}/${todayStr}/${noteId}/${p.pageHash}`
    const pageName = `/storage/emulated/0/Android/data/com.friday.cloudsnote/userNote/${userId}/note/${noteId}/${p.pageHash}`

    const push = (rel: string, ossName: string, md5: string, resourceType: number) => {
      resources.push({
        id: `${pageName}/${rel}`,
        fileId: noteId,
        userId: Number(userId) || 0,
        pageName,
        pageIndex: i,
        md5,
        resourceType,
        ossImageUrl: `${ossBase}/${ossName}`,
        createTimeStamp: timestamp,
        updateTimeStamp: timestamp,
        toBeUploaded: false,
        wasDeleted: false
      })
    }
    push('page_mdb/data.mdb', 'data.mdb', p.dataMd5, 1)
    push('page_mdb/lock.mdb', 'lock.mdb', p.lockMd5, 1)
    push(`${p.resUuid}/snapshot.bin`, 'snapshot.bin', p.snapMd5, 1)
    push(`${p.resUuid}/screenshot.png`, 'screenshot.png', p.imgMd5, 2)
    push(`res/image/${p.imgUuid}.jpg`, `${p.imgUuid}.jpg`, p.imgMd5, 0)

    report(45 + ((i + 1) / prepared.length) * 45, `已上传第 ${i + 1}/${prepared.length} 页`)
  }

  if (!ossRoot) throw new Error('未能解析 OSS 根地址')
  report(94, '正在保存资源...')
  await saveResourceList(resources)
  report(97, '正在保存笔记...')
  await saveNote(userId, noteId, noteName, todayStr, ossRoot)
  report(100, '上传完成！')

  return pages.map((p) => ({
    pageNum: p.pageNum,
    blob: p.blob,
    url: 'local://pdf/page-' + p.pageNum
  }))
}
