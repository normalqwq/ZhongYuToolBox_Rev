/**
 * 阿里云 OSS 直传封装（1:1 复刻 index.js 的 uploadFile / fetchOssBaseUrl）
 *
 * 改造说明：
 * - STS 凭证请求改为同源 /api/ 前缀，由 functions/api 反代转发
 * - ali-oss 客户端不传 endpoint，由 region + bucket 自动拼接（避免 bucket 名重复）
 * - 所有 URL 强制 https，避免 mixed-content
 */
import OSS from 'ali-oss'
import CryptoJS from 'crypto-js'

/** 上传类型 -> fc 数值映射（复刻 V_MAP） */
const V_MAP: Record<string, number> = {
  note_v2: 1,
  eval_v2: 2,
  quora_v2: 3,
  mistake_v2: 4,
  study_v2: 5,
  column_v2: 6,
  paper_v2: 7,
  revise_v2: 8,
  selection_v2: 9,
  manage_v2: 19
}
/** 资源分类 -> fr 数值映射（复刻 G_MAP） */
const G_MAP: Record<string, number> = { res: 1 }
const FR = 'res'
const FT = 2
const FE = ''
const FO = '0'

/** 缓存的 OSS 根地址 */
let ossBaseUrl = ''
export function getOssBaseUrl(): string {
  return ossBaseUrl
}
export function setOssBaseUrl(url: string): void {
  ossBaseUrl = url
}

/** MD5 大写（复刻 index.js md5） */
function md5Upper(str: string): string {
  return CryptoJS.MD5(str).toString().toUpperCase()
}

/**
 * 生成 OSS 路径用的日期（yyyyMMdd，东八区）
 * 注意：不能用 toISOString()，那是 UTC 日期。东八区 0:00-8:00 时 UTC 还停在前一天，
 * 会拼出「昨天」的目录，与学校服务器按东八区签发、只允许写当天目录的 STS 策略不匹配，
 * 导致 OSS 返回 403（表现为上传失败）。
 */
export function getOssDateStr(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
}

/** 生成 UUID 风格 nonce（复刻 generateNonce） */
export function generateNonce(): string {
  return (String(1e7) + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
    (
      (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))) as number
    ).toString(16)
  )
}

export interface StsCredential {
  region?: string
  accessKeyId: string
  accessKeySecret: string
  securityToken: string
  bucket?: string
  endpoint?: string
}

/** 拼接 OSS 访问 URL（强制 https，bucket + region 自动拼接） */
function buildOssUrl(cred: StsCredential, remoteFile: string): string {
  const bucket = cred.bucket || 'ezy-sxz'
  const region = cred.region || 'oss-cn-hangzhou'
  return `https://${bucket}.${region}.aliyuncs.com/${remoteFile}`
}

/** 请求 STS 临时凭证（同源 /api/ 前缀，由反代转发到 sxz.api.zykj.org） */
export async function generateStsToken(
  userId: string,
  fc: string,
  nonce: string
): Promise<StsCredential> {
  const ts = Date.now()
  const rawStr = `${userId}+${fc}+${FR}+${FT}+${FE}+${FO}+${nonce}+${ts}`
  const sign = md5Upper(rawStr)
  const token = localStorage.getItem('token')
  const resp = await fetch('/api/services/app/ObjectStorage/GenerateTokenV2Async', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      fc: V_MAP[fc],
      fr: G_MAP[FR],
      ft: FT,
      fe: FE,
      fo: FO,
      nonce,
      ts,
      sign
    })
  })
  if (!resp.ok) {
    const errorText = await resp.text()
    throw new Error(`服务器响应错误(${resp.status}): ${errorText.substring(0, 100)}`)
  }
  const responseText = await resp.text()
  let data: any
  try {
    data = JSON.parse(responseText)
  } catch {
    throw new Error('服务器返回数据格式错误，请重新登录后再试')
  }
  if (!data.result) throw new Error('获取 token 失败: ' + JSON.stringify(data))
  return data.result as StsCredential
}

/**
 * 上传文件到 OSS（复刻 uploadFile，返回文件完整 URL）
 * @param file 文件/Blob
 * @param userId 用户 ID
 * @param fc 上传类型前缀，如 note_v2
 * @param nonceInput 指定 nonce，留空自动生成
 * @param fileNameInput 指定远端文件名（可含子路径），留空用 file.name
 */
export async function uploadFile(
  file: Blob | File,
  userId: string,
  fc: string,
  nonceInput = '',
  fileNameInput = ''
): Promise<string> {
  const nonce = nonceInput.trim() || generateNonce()
  const remoteFileName = fileNameInput.trim() || (file as File).name
  const dateStr = getOssDateStr()
  const result = await generateStsToken(userId, fc, nonce)
  // 不传 endpoint，让 ali-oss 根据 region 自动拼默认 endpoint
  // （传 endpoint 会重复 bucket 名：ezy-sxz.ezy-sxz.oss-...）
  const client = new OSS({
    region: result.region || 'oss-cn-hangzhou',
    accessKeyId: result.accessKeyId,
    accessKeySecret: result.accessKeySecret,
    stsToken: result.securityToken,
    bucket: result.bucket,
    secure: true
  })
  const remoteFile = `${fc}/${FR}/${userId}/${dateStr}/${nonce}/${remoteFileName}`
  await client.put(remoteFile, file as any)
  return buildOssUrl(result, remoteFile)
}

/** 获取并缓存 OSS 根地址（复刻 fetchOssBaseUrl） */
export async function fetchOssBaseUrl(userId: string): Promise<string> {
  if (ossBaseUrl) return ossBaseUrl
  const token = localStorage.getItem('token')
  if (!token) throw new Error('未登录')
  const nonce = generateNonce()
  const ts = Date.now()
  const rawStr = `${userId}+note_v2+res+1++0+${nonce}+${ts}`
  const sign = md5Upper(rawStr)
  const resp = await fetch('/api/services/app/ObjectStorage/GenerateTokenV2Async', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fc: 1, fr: 1, ft: 2, fe: '', fo: '0', nonce, ts, sign })
  })
  const data = await resp.json()
  if (!data.result) throw new Error('获取 OSS 配置失败')
  ossBaseUrl = buildOssUrl(data.result, '')
  return ossBaseUrl
}

/** 从服务端获取当前登录用户 ID（复刻 getUserId） */
export async function fetchUserId(): Promise<string> {
  const token = localStorage.getItem('token')
  if (!token) throw new Error('localStorage 中未找到 token')
  const resp = await fetch('/api/services/app/User/GetInfoAsync', {
    method: 'GET',
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      Authorization: `Bearer ${token}`
    }
  })
  if (!resp.ok) throw new Error('请求用户信息失败: ' + resp.status)
  const data = await resp.json()
  if (data.result && data.result.id) return String(data.result.id)
  throw new Error('无法获取用户ID: ' + JSON.stringify(data))
}
