/**
 * 系统信息 / 公告相关接口
 * 与 App 端保持一致的请求头（AppName / AppVersion）
 */
import { request } from '@/utils/request'

const HEADERS = {
  Accept: 'application/json',
  AppName: 'com.zykj.manage',
  AppVersion: '32'
}

/** 学生待办统计 */
export async function getStudentTodo(studentId?: string | number): Promise<Record<string, any>> {
  let url = '/api/services/app/StudentUser/GetStudentUserTodoAsync'
  if (studentId !== undefined && studentId !== null && studentId !== '') {
    url += `?studentId=${encodeURIComponent(String(studentId))}`
  }
  const resp = await request<any>(url, { method: 'GET', headers: HEADERS })
  return resp?.result || {}
}

/** 学校设置（明文键值） */
export async function getAllSettings(): Promise<Record<string, any>> {
  const resp = await request<any>('/api/services/app/Setting/GetAllSettings', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || {}
}

/** 系统开关设置 */
export async function getSystemSettings(): Promise<Record<string, any>> {
  const resp = await request<any>('/api/services/app/Setting/GetSystemSettingsAsync', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || {}
}

/** 未读消息计数（按类型） */
export async function getUnreadMessageCount(): Promise<Array<{ type: number; count: number }>> {
  const resp = await request<any>('/api/services/app/Message/GetMyUnreadMessageCountAsync', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || []
}

/** 系统消息列表 */
export async function getSystemMessageList(skipCount = 0, maxResultCount = 20): Promise<any[]> {
  const resp = await request<any>('/api/services/app/Message/GetMyDefaultSystemMessageListAsync', {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ skipCount, maxResultCount })
  })
  return resp?.result || []
}

/** 功能许可查询（相机 / 相册 / 截屏等） */
export async function canIOpen(kind: string, packageName = 'com.zykj.manage'): Promise<boolean> {
  const resp = await request<any>(
    `/api/services/app/StoreAppControl/CanIOpen${kind}Async?packageName=${encodeURIComponent(packageName)}`,
    { method: 'GET', headers: HEADERS }
  )
  return resp?.result === true
}

/** 我的话题（学科） */
export async function getMyTopics(): Promise<any[]> {
  const resp = await request<any>('/api/services/app/User/GetMyTopics', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || []
}

/** 网址白名单（服务端返回加密串） */
export async function getAllWhiteUrl(): Promise<string> {
  const resp = await request<any>('/api/services/app/WebWhiteList/GetAllWhiteUrlAsync', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || ''
}

/** 常用网站 */
export async function getAllCommonWebSite(): Promise<any[]> {
  const resp = await request<any>('/api/services/app/WebWhiteList/GetAllCommonWebSiteAsync', {
    method: 'GET',
    headers: HEADERS
  })
  return resp?.result || []
}

/** 公告详情 */
export async function getNotice(id: string | number): Promise<any | null> {
  const resp = await request<any>(
    `/api/services/app/Notice/GetNoticeAsync?id=${encodeURIComponent(String(id))}`,
    { method: 'GET', headers: HEADERS }
  )
  return resp?.result ?? null
}
