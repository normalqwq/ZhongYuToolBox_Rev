<template>
  <div class="exam-detail">
    <div class="appbar">
      <el-icon class="back" @click="goBack"><ArrowLeft /></el-icon>
      <span class="appbar-title">{{ name || '试题详情' }}</span>
      <!-- 桌面端：按钮平铺 -->
      <div class="appbar-actions desktop-only">
        <el-button size="small" :icon="List" @click="toggleSummary">答案速览</el-button>
        <el-button size="small" :icon="DataLine" @click="goOverview">概览</el-button>
        <el-button size="small" :icon="TrendCharts" @click="goAnalysis">题目分析</el-button>
        <el-button size="small" type="success" :icon="Download" :loading="exporting" @click="exportAnswers">
          导出班级作答答案
        </el-button>
        <el-dropdown trigger="click" @command="paperCommand">
          <el-button size="small" type="primary" plain :icon="Printer" :loading="paperBusy">
            导出试卷
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="word">下载 Word（.docx）</el-dropdown-item>
              <el-dropdown-item command="print">打印 / 另存为 PDF</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button v-if="false" size="small" :icon="Share" @click="shareExam">分享</el-button>
      </div>
      <!-- 移动端：三个点触发底部弹层 -->
      <button v-if="isMobile" type="button" class="more-btn mobile-only" @click="mobileMenuVisible = true">
        <el-icon><MoreFilled /></el-icon>
      </button>
    </div>

    <!-- 移动端底部二级菜单（与图片/笔记详情一致） -->
    <Teleport to="body">
      <div v-if="mobileMenuVisible" class="actions-mask" @click="mobileMenuVisible = false" />
      <div v-if="mobileMenuVisible" class="actions-sheet">
        <div class="actions-item" @click="sheetCommand('summary')">
          <el-icon><List /></el-icon><span>答案速览</span>
        </div>
        <div class="actions-item" @click="sheetCommand('overview')">
          <el-icon><DataLine /></el-icon><span>概览</span>
        </div>
        <div class="actions-item" @click="sheetCommand('analysis')">
          <el-icon><TrendCharts /></el-icon><span>题目分析</span>
        </div>
        <div class="actions-item" @click="sheetCommand('export')">
          <el-icon><Download /></el-icon><span>导出班级作答答案</span>
        </div>
        <div class="actions-item" @click="sheetCommand('paper-word')">
          <el-icon><Printer /></el-icon><span>导出试卷 · Word</span>
        </div>
        <div class="actions-item" @click="sheetCommand('paper-print')">
          <el-icon><Printer /></el-icon><span>导出试卷 · PDF（打印）</span>
        </div>
        <div v-if="false" class="actions-item" @click="sheetCommand('share')">
          <el-icon><Share /></el-icon><span>分享</span>
        </div>
        <div class="actions-cancel" @click="mobileMenuVisible = false">取消</div>
      </div>
    </Teleport>

    <el-scrollbar class="detail-scroll" v-loading="loading">
      <div class="detail-body">
        <el-empty v-if="!loading && questions.length === 0" description="没有题目" />
        <el-card
          v-if="summaryOpen && questions.length"
          class="summary-card"
          shadow="never"
        >
          <template #header>
            <div class="summary-head">
              <span>答案速览 · {{ loadedCount }}/{{ totalQuestions }} 题</span>
              <el-button text size="small" @click="summaryOpen = false">收起</el-button>
            </div>
          </template>
          <div class="summary-grid">
            <el-tooltip
              v-for="q in questions"
              :key="q.number"
              :content="tooltipText(q)"
              placement="top"
              :show-after="300"
            >
              <button type="button" class="ans-chip" :class="{ 'no-ans': !q.answer }" @click="scrollToQst(q.number)">
                <span class="chip-no">{{ q.number }}</span>
                <span class="chip-ans">{{ shortAnswer(q.answer) }}</span>
              </button>
            </el-tooltip>
          </div>
        </el-card>
        <el-card
          v-for="q in questions"
          :id="'qst-' + q.number"
          :key="q.number"
          class="qst-card"
          shadow="never"
        >
          <template #header>
            <span class="qst-no">题目 {{ q.number }}</span>
          </template>
          <div class="qst-block"><strong>题干:</strong><div v-html="q.stem" /></div>
          <div class="qst-block" v-if="q.answer"><strong>答案:</strong><div v-html="q.answer" /></div>
          <div class="qst-block" v-if="q.explanation"><strong>解析:</strong><div v-html="q.explanation" /></div>
          <div class="qst-block" v-if="q.knowledge"><strong>知识点:</strong><div v-html="q.knowledge" /></div>
        </el-card>
      </div>
    </el-scrollbar>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElLoading } from 'element-plus'
import { ArrowLeft, DataLine, TrendCharts, Download, Share, MoreFilled, List, Printer } from '@element-plus/icons-vue'
import { useIsMobile } from '@/composables/useIsMobile'
import {
  getExamTask,
  getQstAnswerView,
  exportObjectiveAnswers,
  parseExamQuestions,
  type ParsedQuestion
} from '@/api/exam'
import { downloadPaperDocx, printPaper } from '@/utils/examExport'

const route = useRoute()
const router = useRouter()
const { isMobile } = useIsMobile()
const taskId = computed(() => Number(route.params.taskId))

const name = ref(String(route.query.name || ''))
const loading = ref(false)
const questions = ref<ParsedQuestion[]>([])
const examId = ref<number | null>(null)
const totalQuestions = ref(0)
const summaryOpen = ref(true)
const loadedCount = computed(() => questions.value.length)

async function load() {
  loading.value = true
  questions.value = []
  totalQuestions.value = 0
  try {
    const exam = await getExamTask(taskId.value)
    examId.value = Number(exam?.examId ?? exam?.examTaskId ?? taskId)
    if (!name.value && exam?.examName) name.value = exam.examName
    const groups = exam?.groups || exam?.result?.groups || []
    totalQuestions.value = groups.reduce((s: number, g: any) => s + (g.questions?.length || 0), 0)
    // 边加载边渲染：每解析完一题立即插入并按题号排序，避免全部加载完才显示
    questions.value = await parseExamQuestions(exam, getQstAnswerView, (q) => {
      questions.value.push(q)
      questions.value.sort((a, b) => a.number - b.number)
    })
  } catch (err: any) {
    ElMessage.error('加载题目失败：' + (err.message || err))
  } finally {
    loading.value = false
  }
}

function goBack() {
  if (window.history.length > 1) router.back()
  else router.push('/exam')
}
function goOverview() {
  if (examId.value == null) return
  router.push(`/exam/${taskId.value}/overview${name.value ? `?name=${encodeURIComponent(name.value)}` : ''}`)
}
function goAnalysis() {
  if (examId.value == null) return
  router.push(`/exam/${taskId.value}/analysis${name.value ? `?name=${encodeURIComponent(name.value)}` : ''}`)
}

const exporting = ref(false)
async function exportAnswers() {
  if (examId.value == null) return
  exporting.value = true
  try {
    const blob = await exportObjectiveAnswers(examId.value)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${name.value || 'exam'}_客观题答案.xlsx`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    ElMessage.success('已导出')
  } catch (e: any) {
    ElMessage.error('导出失败：' + (e.message || e))
  } finally {
    exporting.value = false
  }
}
function shareExam() {
  if (examId.value == null) {
    ElMessage.warning('暂无可导出的测评')
    return
  }
  router.push(`/share?type=evaluation&id=${examId.value}`)
}

/* ===== 导出试卷（只含题干，不含答案） ===== */
const paperBusy = ref(false)

/** 导出前确认题目已全部加载完 */
function ensureQuestionsReady(): boolean {
  if (loading.value) {
    ElMessage.info('题目还在加载中，请稍候再导出')
    return false
  }
  if (!questions.value.length) {
    ElMessage.warning('没有可导出的题目')
    return false
  }
  return true
}

function paperCommand(cmd: string) {
  if (cmd === 'word') exportPaperWord()
  else if (cmd === 'print') exportPaperPrint()
}

async function exportPaperWord() {
  if (!ensureQuestionsReady() || paperBusy.value) return
  paperBusy.value = true
  const loadingInstance = ElLoading.service({ lock: true, text: '正在生成试卷…' })
  try {
    const count = await downloadPaperDocx(name.value || '试卷', questions.value)
    ElMessage.success(`已导出 ${count} 道题目`)
  } catch (e: any) {
    ElMessage.error('导出失败：' + (e?.message || e))
  } finally {
    loadingInstance.close()
    paperBusy.value = false
  }
}

function exportPaperPrint() {
  if (!ensureQuestionsReady()) return
  try {
    printPaper(name.value || '试卷', questions.value)
  } catch (e: any) {
    ElMessage.error('导出失败：' + (e?.message || e))
  }
}

/** 从答案 HTML 中提取纯文本，截断后用于速览标签 */
function shortAnswer(html: string): string {
  if (!html) return '—'
  const tmp = document.createElement('div')
  tmp.innerHTML = html
  const text = (tmp.textContent || '').replace(/\s+/g, ' ').trim()
  if (!text) return '—'
  return text.length > 14 ? text.slice(0, 14) + '…' : text
}

/** 悬停提示的完整答案文本 */
function tooltipText(q: ParsedQuestion): string {
  const tmp = document.createElement('div')
  tmp.innerHTML = q.answer || ''
  const text = (tmp.textContent || '').replace(/\s+/g, ' ').trim()
  return text ? `第 ${q.number} 题：${text}` : `第 ${q.number} 题：暂无答案（主观题）`
}

/** 点击速览标签，平滑滚动到对应题目卡片 */
function scrollToQst(n: number) {
  const el = document.getElementById('qst-' + n)
  if (!el) return
  const wrap = document.querySelector('.detail-scroll .el-scrollbar__wrap') as HTMLElement | null
  if (!wrap) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  // 吸顶的速览面板会遮住滚动区顶部，必须把目标位置上移一个面板高度，
  // 否则目标题会被面板盖住，视觉上就像跳到了下一题。
  const summary = document.querySelector('.summary-card') as HTMLElement | null
  const offset = (summary ? summary.offsetHeight : 0) + 8
  const wrapRect = wrap.getBoundingClientRect()
  const elRect = el.getBoundingClientRect()
  const top = wrap.scrollTop + (elRect.top - wrapRect.top) - offset
  wrap.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}

/** 展开/收起答案速览面板，展开时回到顶部 */
function toggleSummary() {
  summaryOpen.value = !summaryOpen.value
  if (summaryOpen.value) {
    const wrap = document.querySelector('.detail-scroll .el-scrollbar__wrap') as HTMLElement | null
    if (wrap) wrap.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

const mobileMenuVisible = ref(false)
function sheetCommand(cmd: string) {
  mobileMenuVisible.value = false
  if (cmd === 'summary') toggleSummary()
  else if (cmd === 'overview') goOverview()
  else if (cmd === 'analysis') goAnalysis()
  else if (cmd === 'export') exportAnswers()
  else if (cmd === 'paper-word') exportPaperWord()
  else if (cmd === 'paper-print') exportPaperPrint()
  else if (cmd === 'share') shareExam()
}

onMounted(load)
// keep-alive 会复用同一组件实例，切换不同考试任务时需重新加载
watch(
  () => [route.params.taskId, route.query.name],
  () => load()
)
</script>

<style scoped>
.exam-detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #f5f7fa;
}
.appbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--el-border-color-light);
  background: var(--el-bg-color);
  flex-shrink: 0;
}
.appbar .back {
  font-size: 20px;
  cursor: pointer;
}
.appbar-title {
  font-weight: 600;
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.appbar-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
/* 移动端默认隐藏桌面按钮，显示三个点下拉 */
.mobile-only {
  display: none;
  margin-left: auto;
}
/* 三个点按钮（与图片/笔记详情一致） */
.more-btn {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  color: var(--el-text-color-primary);
  border: none;
  padding: 0;
  cursor: pointer;
  border-radius: 50%;
  background: transparent;
  transition: background 0.2s;
  flex-shrink: 0;
}
.more-btn:hover {
  background: var(--el-fill-color-light);
}
/* 移动端底部弹出面板（带遮罩，与图片/笔记详情一致） */
.actions-mask {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: rgba(0, 0, 0, 0.45);
}
.actions-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2001;
  padding: 8px 0 calc(8px + env(safe-area-inset-bottom));
  background: var(--el-bg-color);
  border-top-left-radius: 14px;
  border-top-right-radius: 14px;
  box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.12);
}
.actions-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 15px 20px;
  font-size: 16px;
  color: var(--el-text-color-primary);
  cursor: pointer;
}
.actions-item:active {
  background: var(--el-fill-color-light);
}
.actions-cancel {
  margin-top: 6px;
  padding: 15px 20px;
  text-align: center;
  font-size: 16px;
  color: var(--el-text-color-secondary);
  border-top: 1px solid var(--el-border-color-lighter);
  cursor: pointer;
}
.detail-scroll {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}
/* 让 el-scrollbar 内部 wrap/view 撑满，避免内容不足一屏时底部留白条 */
.detail-scroll :deep(.el-scrollbar__wrap),
.detail-scroll :deep(.el-scrollbar__view) {
  height: 100%;
}
.detail-body {
  padding: 14px;
  width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 900px;
  margin: 0 auto;
}
.qst-card {
  border-radius: 10px;
}
.qst-no {
  font-weight: 600;
}
.qst-block {
  margin-bottom: 8px;
}
.qst-block :deep(img) {
  max-width: 100%;
  height: auto;
}
/* 答案速览面板 */
.summary-card {
  border-radius: 10px;
  position: sticky;
  top: 0;
  z-index: 5;
}
.summary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}
.summary-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ans-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  background: var(--el-fill-color-blank);
  cursor: pointer;
  font-size: 13px;
  transition: all 0.15s;
  font-family: inherit;
}
.ans-chip:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
  transform: translateY(-1px);
}
.ans-chip.no-ans {
  opacity: 0.55;
}
.chip-no {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.chip-ans {
  font-weight: 600;
  color: var(--el-color-primary);
}

@media (max-width: 767px) {
  .detail-body {
    padding: 12px;
    max-width: 100%;
  }
  .appbar-actions.desktop-only {
    display: none;
  }
  .mobile-only {
    display: inline-flex;
  }
}
</style>
