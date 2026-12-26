<template>
  <div class="welcome-page">
    <el-card class="greet" shadow="never">
      <div class="greet-inner">
        <el-avatar :size="56" :src="auth.photo" />
        <div class="greet-text">
          <div class="hello">{{ hello }}，{{ auth.userName }}</div>
          <div class="sub">{{ todayText }}</div>
        </div>
      </div>
    </el-card>

    <div class="section-title">常用入口</div>
    <div class="entry-grid">
      <div v-for="item in entries" :key="item.path" class="entry" @click="go(item.path)">
        <el-icon class="entry-icon"><component :is="item.icon" /></el-icon>
        <div class="entry-title">{{ item.title }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  Picture,
  Document,
  EditPen,
  Notebook,
  ChatDotRound,
  Reading,
  Bell,
  Tools
} from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const auth = useAuthStore()

const hello = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})

const todayText = computed(() => {
  const d = new Date()
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${week}`
})

const entries = [
  { path: '/note', title: '云笔记', icon: Document },
  { path: '/picture', title: '图库', icon: Picture },
  { path: '/exam', title: '新测评', icon: EditPen },
  { path: '/mistake', title: '错题本', icon: Notebook },
  { path: '/quora', title: '随身答', icon: ChatDotRound },
  { path: '/lesson', title: '优客畅学', icon: Reading },
  { path: '/system', title: '系统信息', icon: Bell },
  { path: '/dev', title: '开发工具', icon: Tools }
]

function go(path: string) {
  router.push(path)
}
</script>

<style scoped>
.welcome-page {
  max-width: 880px;
  margin: 0 auto;
}
.greet {
  margin-bottom: 20px;
  border-radius: 12px;
}
.greet-inner {
  display: flex;
  align-items: center;
  gap: 14px;
}
.greet-text .hello {
  font-size: 20px;
  font-weight: 600;
  color: #303133;
}
.greet-text .sub {
  margin-top: 4px;
  font-size: 13px;
  color: #909399;
}
.section-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin: 0 0 10px 2px;
}
.entry-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}
.entry {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px;
  border-radius: 12px;
  background: #fff;
  border: 1px solid #ebeef5;
  cursor: pointer;
  transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
}
.entry:hover {
  transform: translateY(-2px);
  border-color: #c6e2ff;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.06);
}
.entry-icon {
  font-size: 22px;
  color: #409eff;
  flex-shrink: 0;
}
.entry-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}
@media (max-width: 767px) {
  .entry-grid {
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 8px;
  }
  .entry {
    padding: 12px;
  }
}
</style>
