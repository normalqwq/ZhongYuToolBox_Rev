<template>
  <div class="sys-page">
    <!-- 待办事项 -->
    <el-card v-loading="loading.todo" class="block">
      <template #header>
        <div class="head">
          <span>待办事项</span>
          <el-button :icon="Refresh" size="small" :loading="loading.todo" @click="loadTodo">刷新</el-button>
        </div>
      </template>
      <div class="todo-grid">
        <div v-for="item in todoList" :key="item.key" class="todo-cell">
          <div class="num">{{ item.value }}</div>
          <div class="lab">{{ item.label }}</div>
        </div>
      </div>
    </el-card>

    <!-- 功能许可 -->
    <el-card v-loading="loading.ability" class="block">
      <template #header>
        <div class="head">
          <span>功能许可（相机 / 相册 / 截屏）</span>
          <el-button :icon="Refresh" size="small" :loading="loading.ability" @click="loadAbility">刷新</el-button>
        </div>
      </template>
      <p class="muted">该开关由学校管控平台下发，查询包名 <code>{{ packageName }}</code>。</p>
      <div class="ability-row">
        <div v-for="item in abilityList" :key="item.kind" class="ability-cell">
          <span class="lab">{{ item.label }}</span>
          <el-tag :type="item.allowed ? 'success' : 'danger'" size="small">
            {{ item.allowed ? '允许' : '禁止' }}
          </el-tag>
        </div>
      </div>
    </el-card>

    <!-- 系统消息 -->
    <el-card v-loading="loading.msg" class="block">
      <template #header>
        <div class="head">
          <span>系统消息</span>
          <div class="head-right">
            <el-tag
              v-for="item in unreadList"
              :key="item.type"
              class="tag"
              size="small"
              :type="item.count > 0 ? 'warning' : 'info'"
            >
              {{ messageTypeText(item.type) }} {{ item.count }}
            </el-tag>
            <el-button :icon="Refresh" size="small" :loading="loading.msg" @click="loadMessages">刷新</el-button>
          </div>
        </div>
      </template>
      <div v-if="messages.length" class="msg-list">
        <div v-for="(msg, idx) in messages" :key="idx" class="msg-item">
          <div class="msg-title">
            <el-tag v-if="!msg.isRead" type="danger" size="small">未读</el-tag>
            {{ msg.title || '(无标题)' }}
          </div>
          <div class="msg-sub">
            <span v-if="msg.senderInfo?.fullName">{{ msg.senderInfo.fullName }}</span>
            <span class="t">{{ msg.creationTime }}</span>
            <el-button v-if="msg.parameter?.id" link type="primary" size="small" @click="openNotice(msg.parameter.id)">
              查看公告
            </el-button>
          </div>
        </div>
      </div>
      <el-empty v-else description="暂无系统消息" />
    </el-card>

    <!-- 我的话题 -->
    <el-card v-loading="loading.topic" class="block">
      <template #header>
        <div class="head">
          <span>我的话题（学科）</span>
          <el-button :icon="Refresh" size="small" :loading="loading.topic" @click="loadTopics">刷新</el-button>
        </div>
      </template>
      <div v-if="topics.length" class="topic-row">
        <el-tag
          v-for="topic in topics"
          :key="topic.id"
          size="large"
          :color="topic.color"
          effect="dark"
          class="topic"
        >
          {{ topic.content || topic.name }}
        </el-tag>
      </div>
      <el-empty v-else description="暂无话题" />
    </el-card>

    <!-- 学校与系统设置 -->
    <el-card v-loading="loading.setting" class="block">
      <template #header>
        <div class="head">
          <span>学校与系统设置</span>
          <el-button :icon="Refresh" size="small" :loading="loading.setting" @click="loadSettings">刷新</el-button>
        </div>
      </template>
      <el-tabs>
        <el-tab-pane label="学校设置 (GetAllSettings)">
          <el-descriptions :column="descColumn" border size="small">
            <el-descriptions-item v-for="(val, key) in allSettings" :key="key" :label="String(key)">
              <span class="val">{{ displayValue(val) }}</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>
        <el-tab-pane label="系统开关 (GetSystemSettingsAsync)">
          <el-descriptions :column="descColumn" border size="small">
            <el-descriptions-item v-for="(val, key) in systemSettings" :key="key" :label="String(key)">
              <span class="val">{{ displayValue(val) }}</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>
        <el-tab-pane label="网址白名单">
          <p class="muted">服务端返回的是加密串，此处原样展示（长度 {{ whiteUrl.length }}）。</p>
          <el-input type="textarea" :rows="5" :model-value="whiteUrl" readonly />
          <p v-if="commonSites.length" class="muted">常用网站：{{ commonSites.length }} 条</p>
          <p v-else class="muted">常用网站：无</p>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <!-- 公告弹窗 -->
    <el-dialog v-model="noticeVisible" :title="notice?.title || '公告'" width="min(92vw, 640px)">
      <div v-if="notice" class="notice">
        <div class="muted">{{ notice.creationTime }}</div>
        <div class="notice-body" v-html="noticeHtml"></div>
      </div>
      <el-empty v-else description="公告不存在" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { useIsMobile } from '@/composables/useIsMobile'
import {
  getStudentTodo,
  getAllSettings,
  getSystemSettings,
  getUnreadMessageCount,
  getSystemMessageList,
  canIOpen,
  getMyTopics,
  getAllWhiteUrl,
  getAllCommonWebSite,
  getNotice
} from '@/api/system'

const auth = useAuthStore()
const { isMobile } = useIsMobile()
/** 窄屏下设置项单列展示，避免两列挤在一起 */
const descColumn = computed(() => (isMobile.value ? 1 : 2))

const loading = ref({ todo: false, ability: false, msg: false, topic: false, setting: false })

const todoList = ref<Array<{ key: string; label: string; value: number }>>([])
const packageName = ref('com.zykj.manage')
const abilityList = ref<Array<{ kind: string; label: string; allowed: boolean }>>([])
const unreadList = ref<Array<{ type: number; count: number }>>([])
const messages = ref<any[]>([])
const topics = ref<any[]>([])
const allSettings = ref<Record<string, any>>({})
const systemSettings = ref<Record<string, any>>({})
const whiteUrl = ref('')
const commonSites = ref<any[]>([])

const notice = ref<any>(null)
const noticeVisible = ref(false)

const TODO_LABELS: Record<string, string> = {
  homeworkCount: '作业',
  reviseCount: '订正',
  quoraCount: '随身答',
  unReadSpecialCount: '未读专题',
  unReplySpecialCount: '未回复专题'
}

const ABILITY_LABELS: Record<string, string> = {
  Camera: '相机',
  Album: '相册',
  ScreenShot: '截屏'
}

const MESSAGE_TYPES: Record<number, string> = { 1: '系统', 2: '专栏', 3: '其它' }

function messageTypeText(type: number): string {
  return MESSAGE_TYPES[type] || `类型${type}`
}

/** 极简净化：去掉脚本类标签、事件属性与 javascript: 协议 */
function sanitize(html: string): string {
  if (!html) return ''
  return html
    .replace(/<\s*(script|style|iframe|object|embed|form|link|meta)[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|form|link|meta)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')?\s*javascript:[^"'\s>]*("|')?/gi, '$1="#"')
}

const noticeHtml = computed(() => sanitize(notice.value?.content || ''))

async function loadTodo() {
  loading.value.todo = true
  try {
    const data = await getStudentTodo(auth.userId)
    todoList.value = Object.keys(TODO_LABELS).map((key) => ({
      key,
      label: TODO_LABELS[key],
      value: Number(data[key] ?? 0)
    }))
  } catch (e: any) {
    ElMessage.error('待办获取失败：' + (e?.message || e))
  } finally {
    loading.value.todo = false
  }
}

async function loadAbility() {
  loading.value.ability = true
  try {
    const kinds = ['Camera', 'Album', 'ScreenShot']
    const result = await Promise.all(
      kinds.map((kind) => canIOpen(kind, packageName.value).catch(() => false))
    )
    abilityList.value = kinds.map((kind, i) => ({
      kind,
      label: ABILITY_LABELS[kind],
      allowed: result[i]
    }))
  } finally {
    loading.value.ability = false
  }
}

async function loadMessages() {
  loading.value.msg = true
  try {
    const [unread, list] = await Promise.all([
      getUnreadMessageCount().catch(() => []),
      getSystemMessageList(0, 20).catch(() => [])
    ])
    unreadList.value = unread as Array<{ type: number; count: number }>
    messages.value = list
  } finally {
    loading.value.msg = false
  }
}

async function loadTopics() {
  loading.value.topic = true
  try {
    topics.value = await getMyTopics()
  } catch {
    /* ignore */
  } finally {
    loading.value.topic = false
  }
}

async function loadSettings() {
  loading.value.setting = true
  try {
    const [settings, sysSettings, white, sites] = await Promise.all([
      getAllSettings().catch(() => ({})),
      getSystemSettings().catch(() => ({})),
      getAllWhiteUrl().catch(() => ''),
      getAllCommonWebSite().catch(() => [])
    ])
    allSettings.value = settings
    systemSettings.value = sysSettings
    whiteUrl.value = white
    commonSites.value = sites
  } finally {
    loading.value.setting = false
  }
}

async function openNotice(id: string | number) {
  if (!id) return
  notice.value = null
  noticeVisible.value = true
  try {
    notice.value = await getNotice(id)
  } catch (e: any) {
    ElMessage.error('公告获取失败：' + (e?.message || e))
  }
}

function displayValue(val: any): string {
  if (val === null || val === undefined) return '—'
  if (typeof val === 'object') return JSON.stringify(val)
  const text = String(val)
  return text.length > 80 ? text.slice(0, 80) + '…' : text
}

onMounted(() => {
  loadTodo()
  loadAbility()
  loadMessages()
  loadTopics()
  loadSettings()
})
</script>

<style scoped>
.sys-page {
  max-width: 880px;
  margin: 0 auto;
}
.block {
  margin-bottom: 16px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.todo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
}
.todo-cell {
  text-align: center;
  padding: 12px 8px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
}
.todo-cell .num {
  font-size: 24px;
  font-weight: 600;
  color: var(--el-color-primary);
}
.todo-cell .lab {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
.ability-row {
  display: flex;
  gap: 20px;
  flex-wrap: wrap;
}
.ability-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ability-cell .lab {
  font-size: 14px;
}
.msg-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.msg-item {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.msg-item:last-child {
  border-bottom: none;
  padding-bottom: 0;
}
.msg-title {
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.msg-sub {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
.topic-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.val {
  word-break: break-all;
}
.muted {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.notice-body {
  margin-top: 8px;
  line-height: 1.7;
  word-break: break-word;
}
.notice-body :deep(img) {
  max-width: 100%;
}
.notice-body :deep(table) {
  max-width: 100%;
  border-collapse: collapse;
}
@media (max-width: 767px) {
  .sys-page {
    padding: 0 4px;
  }
}
</style>
