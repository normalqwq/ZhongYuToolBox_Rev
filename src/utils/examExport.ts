/**
 * 新测评 · 导出试卷（只含题干，不含答案/解析）
 * - 打印 / 另存为 PDF：新窗口输出 A4 试卷版式，调起浏览器打印对话框
 * - 下载 Word (.docx)：用 JSZip 现场组装最小 docx，题干图片经 /imgproxy 取回后内嵌
 */
import JSZip from 'jszip'
import { proxyImgSrc, proxyFetchUrl } from '@/utils/proxy'
import type { ParsedQuestion } from '@/api/exam'

/** 导出用题目（题号重新连续编号，跳过上游返回「暂无题干」的题） */
export interface PaperQuestion {
  number: number
  stem: string
}

/* ======================= 公共工具 ======================= */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 题干是否真的有内容（有图片或非空文本）；无题干的测评导出时跳过 */
function hasStemContent(html: string): boolean {
  if (!html) return false
  if (/<img\b/i.test(html)) return true
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return (doc.body.textContent || '').replace(/[\s\u00a0\u200b]/g, '').length > 0
}

/** 过滤掉无题干的题，并重新连续编号 */
export function collectPaperQuestions(questions: ParsedQuestion[]): PaperQuestion[] {
  const out: PaperQuestion[] = []
  for (const q of questions) {
    if (hasStemContent(q.stem)) out.push({ number: out.length + 1, stem: q.stem })
  }
  return out
}

/** 统一题干里的图片地址：alicdn 换 OSS 域名、http 升级 https（https 页面下避免混合内容被拦） */
function normalizeStemHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__stem_root__">${html}</div>`, 'text/html')
  const root = doc.getElementById('__stem_root__')
  if (!root) return html
  root.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || ''
    if (src) img.setAttribute('src', proxyImgSrc(src).replace(/^http:\/\//i, 'https://'))
  })
  return root.innerHTML
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

function safeFileName(name: string): string {
  return (name || '试卷').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim() || '试卷'
}

/* ======================= 打印 / PDF ======================= */

const PAPER_CSS = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Times New Roman', 'SimSun', 'Microsoft YaHei', Arial, sans-serif; font-size: 10.5pt; line-height: 1.75; color: #000; }
h1 { font-size: 16pt; text-align: center; margin: 0 0 6pt; font-weight: 700; }
.meta { text-align: center; font-size: 10.5pt; margin: 0 0 14pt; }
.q { position: relative; padding-left: 2em; margin-bottom: 10pt; }
.q-no { position: absolute; left: 0; top: 0; font-weight: 700; }
.q-stem p, .q-stem div { margin: 0; }
.q-stem img { max-width: 100%; height: auto; }
.q-stem table { border-collapse: collapse; }
.q-stem td, .q-stem th { border: 1px solid #999; padding: 3px 6px; }
`

export function buildPaperHtml(examName: string, list: PaperQuestion[]): string {
  const title = escapeHtml(examName || '试卷')
  const body = list
    .map(
      (q) =>
        `<div class="q"><span class="q-no">${q.number}．</span><div class="q-stem">${normalizeStemHtml(q.stem)}</div></div>`
    )
    .join('\n')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${title}</title>
<style>${PAPER_CSS}</style>
</head>
<body>
<h1>${title}</h1>
<p class="meta">姓名：____________　　班级：____________　　得分：__________</p>
${body}
</body>
</html>`
}

const PRINT_FRAME_ID = '__paper_print_frame__'

/**
 * 按 A4 试卷版式调起浏览器打印。
 * 用页面内隐藏 iframe 承载试卷（不弹新窗口，避免被浏览器拦截弹窗）；
 * 在打印对话框里选「另存为 PDF」即可保存成 PDF 文件。
 */
export function printPaper(examName: string, questions: ParsedQuestion[]): void {
  const list = collectPaperQuestions(questions)
  if (!list.length) throw new Error('这套测评没有可导出的题干')
  const html = buildPaperHtml(examName || '试卷', list)

  const old = document.getElementById(PRINT_FRAME_ID)
  if (old) old.remove()

  const iframe = document.createElement('iframe')
  iframe.id = PRINT_FRAME_ID
  // 放在屏幕外：不用 display:none（部分浏览器会把隐藏 iframe 打成空白）
  iframe.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px;border:0;'
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    throw new Error('无法创建打印视图')
  }
  doc.open()
  doc.write(html)
  doc.close()

  // 等图片全部加载完再调起打印，否则图片还没出来就被打成空白
  const imgs = Array.from(doc.images)
  const waitImgs = imgs.map(
    (img) =>
      new Promise<void>((resolve) => {
        if (img.complete) return resolve()
        img.onload = () => resolve()
        img.onerror = () => resolve()
        // 兜底：最多等 8 秒，避免个别图片卡住整个流程
        setTimeout(resolve, 8000)
      })
  )
  Promise.all(waitImgs).then(() => {
    setTimeout(() => {
      try {
        win.focus()
        win.print()
      } catch {
        /* 个别移动端浏览器不支持 print，忽略 */
      }
    }, 200)
  })
  // 打印对话框关闭后清理 iframe
  win.addEventListener('afterprint', () => {
    setTimeout(() => iframe.remove(), 1000)
  })
}

/* ======================= Word (.docx) ======================= */

const EMU_PER_PX = 9525
/** 页面可用宽度约 6.69in ≈ 634px，留一点余量 */
const MAX_IMG_WIDTH_PX = 600

interface MediaInfo {
  rid: string
  fileName: string
  ext: string
  data: Uint8Array
  /** 原始尺寸（EMU） */
  cx: number
  cy: number
}

interface DocxContext {
  mediaBySrc: Map<string, MediaInfo | null>
  mediaList: MediaInfo[]
  nextDocPrId: number
}

interface RunStyle {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  sub?: boolean
  sup?: boolean
  /** 字号（半磅），默认 21 = 10.5pt（五号） */
  size?: number
}

type InlineNode =
  | { kind: 'text'; text: string; style: RunStyle }
  | { kind: 'br' }
  | { kind: 'img'; src: string; widthPx?: number; heightPx?: number }

type BlockNode =
  | { kind: 'p'; inlines: InlineNode[] }
  | { kind: 'table'; rows: InlineNode[][][] }

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'UL',
  'OL',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'SECTION',
  'ARTICLE',
  'CENTER',
  'PRE',
  'HR'
])

function parseStylePx(el: HTMLElement, prop: 'width' | 'height'): number | undefined {
  const attr = el.getAttribute(prop)
  if (attr && /^\d+(\.\d+)?$/.test(attr.trim())) return Number(attr.trim())
  const style = el.getAttribute('style') || ''
  const m = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([\\d.]+)px`, 'i'))
  if (m) return Number(m[1])
  return undefined
}

function flushPending(pending: InlineNode[], blocks: BlockNode[]): void {
  if (!pending.length) return
  const meaningful = pending.some((n) => {
    if (n.kind === 'img') return true
    if (n.kind === 'br') return false
    return n.text.replace(/[\s\u00a0\u200b]/g, '').length > 0
  })
  if (meaningful) blocks.push({ kind: 'p', inlines: pending.slice() })
  pending.length = 0
}

function cellToInlines(cell: Element): InlineNode[] {
  const pending: InlineNode[] = []
  const blocks: BlockNode[] = []
  walkNodes(cell.childNodes, pending, blocks, {})
  flushPending(pending, blocks)
  const out: InlineNode[] = []
  blocks.forEach((b, i) => {
    if (b.kind !== 'p') return
    if (i > 0 && out.length) out.push({ kind: 'br' })
    out.push(...b.inlines)
  })
  return out
}

function parseTable(table: Element): BlockNode | null {
  const rows: InlineNode[][][] = []
  Array.from(table.querySelectorAll('tr')).forEach((tr) => {
    const cells: InlineNode[][] = []
    Array.from(tr.children).forEach((cell) => {
      const tag = cell.tagName.toUpperCase()
      if (tag !== 'TD' && tag !== 'TH') return
      cells.push(cellToInlines(cell))
    })
    if (cells.length) rows.push(cells)
  })
  if (!rows.length) return null
  return { kind: 'table', rows }
}

function walkNodes(
  nodes: NodeListOf<ChildNode> | ChildNode[],
  pending: InlineNode[],
  blocks: BlockNode[],
  style: RunStyle
): void {
  for (const node of Array.from(nodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || ''
      if (text) pending.push({ kind: 'text', text, style })
      continue
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const el = node as HTMLElement
    const tag = el.tagName.toUpperCase()
    if (tag === 'SCRIPT' || tag === 'STYLE') continue
    if (tag === 'BR') {
      pending.push({ kind: 'br' })
      continue
    }
    if (tag === 'IMG') {
      const src = (el.getAttribute('src') || '').trim()
      if (src) {
        pending.push({
          kind: 'img',
          src,
          widthPx: parseStylePx(el, 'width'),
          heightPx: parseStylePx(el, 'height')
        })
      }
      continue
    }
    if (tag === 'TABLE') {
      flushPending(pending, blocks)
      const table = parseTable(el)
      if (table) blocks.push(table)
      continue
    }
    if (BLOCK_TAGS.has(tag)) {
      flushPending(pending, blocks)
      const inner: InlineNode[] = []
      walkNodes(el.childNodes, inner, blocks, style)
      flushPending(inner, blocks)
      continue
    }
    // 行内标签：span / a / b / strong / i / em / u / sub / sup / font / label ...
    const nextStyle: RunStyle = { ...style }
    if (tag === 'B' || tag === 'STRONG') nextStyle.bold = true
    if (tag === 'I' || tag === 'EM') nextStyle.italic = true
    if (tag === 'U') nextStyle.underline = true
    if (tag === 'SUB') nextStyle.sub = true
    if (tag === 'SUP') nextStyle.sup = true
    walkNodes(el.childNodes, pending, blocks, nextStyle)
  }
}

function parseStemBlocks(html: string): BlockNode[] {
  const doc = new DOMParser().parseFromString(`<div id="__stem_root__">${html}</div>`, 'text/html')
  const root = doc.getElementById('__stem_root__')
  const blocks: BlockNode[] = []
  if (!root) return blocks
  const pending: InlineNode[] = []
  walkNodes(root.childNodes, pending, blocks, {})
  flushPending(pending, blocks)
  return blocks
}

function runPropsXml(style: RunStyle): string {
  const size = style.size ?? 21
  // 子元素顺序必须符合 OOXML 架构：rFonts → b/bCs → i/iCs → u → sz/szCs → vertAlign
  const parts: string[] = [
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/>'
  ]
  if (style.bold) parts.push('<w:b/><w:bCs/>')
  if (style.italic) parts.push('<w:i/><w:iCs/>')
  if (style.underline) parts.push('<w:u w:val="single"/>')
  parts.push(`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`)
  if (style.sub) parts.push('<w:vertAlign w:val="subscript"/>')
  if (style.sup) parts.push('<w:vertAlign w:val="superscript"/>')
  return `<w:rPr>${parts.join('')}</w:rPr>`
}

function runXml(text: string, style: RunStyle = {}): string {
  return `<w:r>${runPropsXml(style)}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`
}

function paraXml(runs: string, opts: { align?: string; spacingAfter?: number } = {}): string {
  const pPr: string[] = [`<w:spacing w:before="0" w:after="${opts.spacingAfter ?? 80}" w:line="340" w:lineRule="auto"/>`]
  if (opts.align) pPr.push(`<w:jc w:val="${opts.align}"/>`)
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${runs}</w:p>`
}

async function convertToPng(
  blob: Blob
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  try {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.src = url
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('decode failed'))
    })
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d || !canvas.width || !canvas.height) {
      URL.revokeObjectURL(url)
      return null
    }
    ctx2d.drawImage(img, 0, 0)
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    URL.revokeObjectURL(url)
    if (!pngBlob) return null
    return {
      bytes: new Uint8Array(await pngBlob.arrayBuffer()),
      width: canvas.width,
      height: canvas.height
    }
  } catch {
    return null
  }
}

async function loadMedia(src: string, ctx: DocxContext): Promise<MediaInfo | null> {
  let blob: Blob | null = null
  // 先走同源 /imgproxy（补 CORS 头），再退回直连（https 升级后）
  const candidates = [proxyFetchUrl(src), src.replace(/^http:\/\//i, 'https://')]
  for (const u of candidates) {
    try {
      const resp = await fetch(u)
      if (resp.ok) {
        const b = await resp.blob()
        if (b.size > 0) {
          blob = b
          break
        }
      }
    } catch {
      /* 换下一个地址再试 */
    }
  }
  if (!blob) return null

  let width = 0
  let height = 0
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(blob)
    width = bitmap.width
    height = bitmap.height
  } catch {
    /* 某些格式 createImageBitmap 不支持，转 png 时再取尺寸 */
  }

  const type = (blob.type || '').toLowerCase()
  const supported = ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/bmp'].includes(type)
  let ext = supported
    ? type === 'image/jpeg' || type === 'image/jpg'
      ? 'jpeg'
      : type.split('/')[1]
    : 'png'
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer())

  // Word 不认 webp 等格式，统一转成 png
  if (!supported || !width || !height) {
    const converted = await convertToPng(blob)
    if (converted) {
      bytes = converted.bytes
      ext = 'png'
      width = converted.width
      height = converted.height
    } else if (!width || !height) {
      if (bitmap) bitmap.close()
      return null
    }
  }
  if (bitmap) bitmap.close()

  const index = ctx.mediaList.length + 1
  const info: MediaInfo = {
    rid: `rId${10 + index}`,
    fileName: `image${index}.${ext}`,
    ext,
    data: bytes,
    cx: width * EMU_PER_PX,
    cy: height * EMU_PER_PX
  }
  ctx.mediaList.push(info)
  return info
}

async function resolveImage(src: string, ctx: DocxContext): Promise<MediaInfo | null> {
  if (ctx.mediaBySrc.has(src)) return ctx.mediaBySrc.get(src)!
  let info: MediaInfo | null = null
  try {
    info = await loadMedia(src, ctx)
  } catch {
    info = null
  }
  ctx.mediaBySrc.set(src, info)
  return info
}

function imageRunXml(
  media: MediaInfo,
  widthPx: number | undefined,
  heightPx: number | undefined,
  ctx: DocxContext
): string {
  let cx = media.cx
  let cy = media.cy
  const ratio = media.cy / media.cx
  if (widthPx && heightPx) {
    cx = widthPx * EMU_PER_PX
    cy = heightPx * EMU_PER_PX
  } else if (widthPx) {
    cx = widthPx * EMU_PER_PX
    cy = Math.round(cx * ratio)
  } else if (heightPx) {
    cy = heightPx * EMU_PER_PX
    cx = Math.round(cy / ratio)
  }
  const maxCx = MAX_IMG_WIDTH_PX * EMU_PER_PX
  if (cx > maxCx) {
    const k = maxCx / cx
    cx = Math.round(cx * k)
    cy = Math.round(cy * k)
  }
  const id = ctx.nextDocPrId++
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${media.fileName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${media.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
}

async function inlinesToRuns(inlines: InlineNode[], ctx: DocxContext): Promise<string> {
  let xml = ''
  for (const node of inlines) {
    if (node.kind === 'text') {
      xml += runXml(node.text, node.style)
    } else if (node.kind === 'br') {
      xml += '<w:r><w:br/></w:r>'
    } else if (node.kind === 'img') {
      const media = await resolveImage(node.src, ctx)
      if (media) xml += imageRunXml(media, node.widthPx, node.heightPx, ctx)
    }
  }
  return xml
}

function tableXml(rows: string[][]): string {
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(border)
    .join('')}</w:tblBorders>`
  const body = rows
    .map(
      (cells) =>
        `<w:tr>${cells
          .map(
            (runs) =>
              `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="300" w:lineRule="auto"/></w:pPr>${runs}</w:p></w:tc>`
          )
          .join('')}</w:tr>`
    )
    .join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr>${body}</w:tbl>`
}

/**
 * 生成并下载 Word 试卷（.docx）。
 * 返回实际导出的题目数量。
 */
export async function downloadPaperDocx(
  examName: string,
  questions: ParsedQuestion[],
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const list = collectPaperQuestions(questions)
  if (!list.length) throw new Error('这套测评没有可导出的题干')

  const ctx: DocxContext = { mediaBySrc: new Map(), mediaList: [], nextDocPrId: 1 }
  const bodyParts: string[] = []

  // 标题 + 姓名栏
  bodyParts.push(paraXml(runXml(examName || '试卷', { bold: true, size: 32 }), { align: 'center', spacingAfter: 120 }))
  bodyParts.push(
    paraXml(runXml('姓名：____________　　班级：____________　　得分：__________'), {
      align: 'center',
      spacingAfter: 240
    })
  )

  for (let i = 0; i < list.length; i++) {
    const q = list[i]
    const blocks = parseStemBlocks(normalizeStemHtml(q.stem))
    let first = true
    for (const b of blocks) {
      if (b.kind === 'p') {
        let runs = await inlinesToRuns(b.inlines, ctx)
        if (first) runs = runXml(`${q.number}．`, { bold: true }) + runs
        bodyParts.push(paraXml(runs, { spacingAfter: 80 }))
      } else {
        const rows: string[][] = []
        for (const row of b.rows) {
          const cells: string[] = []
          for (const cell of row) cells.push(await inlinesToRuns(cell, ctx))
          rows.push(cells)
        }
        if (first) bodyParts.push(paraXml(runXml(`${q.number}．`, { bold: true }), { spacingAfter: 40 }))
        bodyParts.push(tableXml(rows))
        bodyParts.push('<w:p/>')
      }
      first = false
    }
    onProgress?.(i + 1, list.length)
  }

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${bodyParts.join(
    ''
  )}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`

  const extSet = Array.from(new Set(ctx.mediaList.map((m) => m.ext)))
  const defaults = extSet
    .map((ext) => {
      const ct = ext === 'jpeg' || ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
      return `<Default Extension="${ext}" ContentType="${ct}"/>`
    })
    .join('')
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaults}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ctx.mediaList
    .map(
      (m) =>
        `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`
    )
    .join('')}</Relationships>`

  const zip = new JSZip()
  zip.file('[Content_Types].xml', contentTypes)
  zip.folder('_rels')!.file('.rels', rootRels)
  const word = zip.folder('word')!
  word.file('document.xml', docXml)
  word.folder('_rels')!.file('document.xml.rels', docRels)
  const media = word.folder('media')!
  for (const m of ctx.mediaList) media.file(m.fileName, m.data)

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  })
  saveBlob(blob, `${safeFileName(examName)}_试卷.docx`)
  return list.length
}
