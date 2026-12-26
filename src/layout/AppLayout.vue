<template>
  <div class="layout-root">
    <!-- 背景封面氛围 -->
    <div class="bg-cover" :style="{ backgroundImage: `url(${bgUrl})` }"></div>

    <!-- ===== 移动端顶栏（置顶，二级页面隐藏） ===== -->
    <header v-if="isMobile && !hideHeader" class="mobile-topbar">
      <el-button text :icon="Menu" class="menu-btn" @click="drawer = true" />
      <span class="mb-title">{{ currentTitle }}</span>
      <div class="mb-right">
        <el-tag v-if="proxyLocal" type="success" size="small" effect="dark">加速</el-tag>
        <el-button text :icon="User" @click="goLogin" />
        <el-dropdown trigger="click" @command="onMobileCommand">
          <el-button text :icon="More" />
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item :icon="User" command="user">个人中心</el-dropdown-item>
              <el-dropdown-item :icon="SwitchButton" command="logout">退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>

    <el-container class="main-container" :class="{ 'is-mobile': isMobile }">
      <!-- 侧边栏（桌面端常驻） -->
      <el-aside v-if="!isMobile" :width="collapsed ? '64px' : '220px'" class="aside">
        <div class="brand">
          <img src="/icon.png" class="brand-icon" alt="中育ToolBox" />
        </div>
        <SideMenu :collapse="collapsed" />
      </el-aside>

      <!-- 主区域 -->
      <el-container>
        <!-- 桌面端顶栏（二级页面隐藏） -->
        <el-header v-if="!isMobile && !hideHeader" class="header">
          <el-icon class="collapse-btn" @click="collapsed = !collapsed">
            <Expand v-if="collapsed" />
            <Fold v-else />
          </el-icon>
          <span class="header-title">{{ currentTitle }}</span>
          <div class="header-right">
            <el-tag v-if="proxyLocal" type="success" size="small" effect="dark">本地加速已启用</el-tag>
            <el-button text :icon="User" @click="goLogin">
              {{ auth.isLoggedIn ? auth.userName : '未登录' }}
            </el-button>
          </div>
        </el-header>

        <el-main class="content" :class="{ flush: hideHeader }" ref="mainRef">
          <!-- 访问说明条：委婉提醒本站仅向名单内的同学开放（二级全屏页面不显示） -->
          <div v-if="!hideHeader" class="access-notice">
            <span class="notice-icon">🌱</span>
            <span class="notice-text">
              小提示：本站是和指定同学分享的小工具箱，仅向名单内的同学开放，链接就不要外传啦～
            </span>
          </div>
          <router-view v-slot="{ Component, route }">
            <transition name="fade" mode="out-in">
              <keep-alive v-if="route.meta.keepAlive">
                <component :is="Component" />
              </keep-alive>
              <component :is="Component" v-else />
            </transition>
          </router-view>
        </el-main>
      </el-container>
    </el-container>

    <!-- 移动端侧边抽屉 -->
    <el-drawer
      v-model="drawer"
      title="中育ToolBox"
      direction="ltr"
      size="72%"
      class="mobile-drawer"
    >
      <SideMenu :collapse="false" @select="drawer = false" />
    </el-drawer>

    <!-- 更新通知（登录后首次进入自动弹出；勾选「不再提示」后同一版本不再弹） -->
    <el-dialog
      v-model="updateVisible"
      title="更新通知"
      class="update-dialog"
      width="92vw"
      append-to-body
      :close-on-click-modal="false"
      @close="onUpdateClose"
    >
      <div class="update-body">
        <p class="update-date">2026-12-26</p>
        <ul class="update-list">
          <li>
            <b>新增欢迎首页</b>：登录后进入首页，头像问候 + 常用入口卡片，点一下直达（左侧菜单第一项也是它）。
          </li>
          <li>
            <b>新增「系统信息」页</b>：待办事项、功能许可、系统消息与学校公告、我的话题、学校设置一览，都收在一个页面里（左侧菜单 → 系统信息）。
          </li>
          <li>
            <b>云笔记 PDF 上传换新机制</b>：和 App 端一致的分页上传方式，大文件更稳、页码更准。
          </li>
        </ul>
      </div>
      <template #footer>
        <div class="update-footer">
          <el-checkbox v-model="dontShowAgain">不再提示</el-checkbox>
          <el-button type="primary" @click="onUpdateClose">知道了</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 返回顶部 -->
    <transition name="fade">
      <el-button
        v-show="showBackTop && !isMobile"
        class="back-top"
        circle
        :icon="CaretTop"
        @click="scrollToTop"
      />
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  Menu,
  Fold,
  Expand,
  CaretTop,
  User,
  More,
  SwitchButton
} from '@element-plus/icons-vue'
import SideMenu from './SideMenu.vue'
import { useAuthStore } from '@/stores/auth'
import { useProxyStore } from '@/stores/proxy'
import { startProxyPolling, stopProxyPolling, getProxyBaseUrl } from '@/utils/proxy'
import { useIsMobile } from '@/composables/useIsMobile'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const proxy = useProxyStore()
const { isMobile } = useIsMobile()

const collapsed = ref(false)
const drawer = ref(false)
const bgUrl = ref(`${import.meta.env.BASE_URL}bg3.jpg`)

const currentTitle = computed(() => (route.meta.title as string) || '中育ToolBox')
/** 二级页面（如笔记预览）隐藏布局顶栏，由页面自身的顶栏接管 */
const hideHeader = computed(() => !!route.meta.hideLayoutHeader)
const proxyLocal = computed(() => proxy.localEnabled)

const mainRef = ref()
const showBackTop = ref(false)

function onScroll() {
  const el = document.querySelector('.content')
  const top = el ? el.scrollTop : window.scrollY
  showBackTop.value = top > 300
}
function scrollToTop() {
  const el = document.querySelector('.content')
  if (el) el.scrollTo({ top: 0, behavior: 'smooth' })
  else window.scrollTo({ top: 0, behavior: 'smooth' })
}
function goLogin() {
  router.push('/login')
}
function onMobileCommand(cmd: string) {
  if (cmd === 'user') {
    router.push('/login')
  } else if (cmd === 'logout') {
    auth.logout()
    router.push('/login')
  }
}

function onProxyStatusChange(localOk: boolean, isWindows: boolean) {
  proxy.setStatus(localOk, getProxyBaseUrl())
  if (localOk) {
    ElMessage.success('本地加速服务已启用')
  } else if (isWindows) {
    ElMessage.warning('未检测到加速插件，建议下载 tbHelper 以提升加载速度')
  }
}

onMounted(() => {
  startProxyPolling(onProxyStatusChange)
  const content = document.querySelector('.content')
  content?.addEventListener('scroll', onScroll)
  // 让接管顶栏的二级页面（如在线专栏）也能唤起移动端侧栏抽屉
  window.addEventListener('app:open-drawer', onOpenDrawer)
})
onUnmounted(() => {
  stopProxyPolling()
  const content = document.querySelector('.content')
  content?.removeEventListener('scroll', onScroll)
  window.removeEventListener('app:open-drawer', onOpenDrawer)
})

function onOpenDrawer() {
  drawer.value = true
}

/* ===== 更新通知：登录后自动弹一次，勾选「不再提示」后永久不再弹 ===== */
const UPDATE_VERSION = '2026-12-26'
const UPDATE_SEEN_KEY = 'toolbox_update_seen'
const UPDATE_SESSION_KEY = 'toolbox_update_shown'
const updateVisible = ref(false)
const dontShowAgain = ref(false)

function checkUpdate() {
  if (!auth.isLoggedIn) return
  if (route.path === '/login') return
  // 已勾选「不再提示」：同一版本永久跳过
  if (localStorage.getItem(UPDATE_SEEN_KEY) === UPDATE_VERSION) return
  // 本次会话已弹过：不重复打扰，下次打开网站再弹
  if (sessionStorage.getItem(UPDATE_SESSION_KEY) === UPDATE_VERSION) return
  sessionStorage.setItem(UPDATE_SESSION_KEY, UPDATE_VERSION)
  updateVisible.value = true
}

function onUpdateClose() {
  if (dontShowAgain.value) {
    localStorage.setItem(UPDATE_SEEN_KEY, UPDATE_VERSION)
  }
  updateVisible.value = false
}

onMounted(checkUpdate)
watch(() => route.fullPath, checkUpdate)
</script>

<style scoped>
.layout-root {
  height: 100vh;
  overflow: hidden;
  position: relative;
}
.bg-cover {
  position: absolute;
  inset: 0;
  background-size: cover;
  background-position: center;
  filter: brightness(0.6);
  z-index: 0;
  pointer-events: none;
}
.main-container {
  position: relative;
  z-index: 1;
  height: 100%;
}
.aside {
  background: #1f2937;
  transition: width 0.25s ease;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  position: relative;
  z-index: 2;
  scrollbar-width: none; /* Firefox 隐藏滚动条 */
}
.aside::-webkit-scrollbar {
  display: none; /* Chrome/Safari/Edge 隐藏滚动条 */
}
.aside {
  -ms-overflow-style: none; /* IE/旧 Edge 隐藏滚动条 */
}
.brand {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 18px;
  font-weight: 600;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  padding: 8px 0;
}
.brand-icon {
  width: 28px;
  height: 28px;
  border-radius: 6px;
}
.header {
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  border-bottom: 1px solid #ebeef5;
  padding: 0 16px;
}
.collapse-btn {
  font-size: 20px;
  cursor: pointer;
  margin-right: 12px;
  color: #303133;
}
.header-title {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}
.header-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 12px;
}
.content {
  background: rgba(245, 247, 250, 0.82);
  overflow-y: auto;
  padding: 20px;
  position: relative;
}
/* 二级页面（顶栏接管）去除内容区内边距，让顶栏贴顶贴边 */
.content.flush {
  padding: 0;
}
/* ===== 访问说明条（暖色、委婉、不吓人） ===== */
.access-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
  padding: 9px 14px;
  border-radius: 10px;
  background: linear-gradient(90deg, #fff7ed 0%, #fefce8 100%);
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 13px;
  line-height: 1.5;
}
.access-notice .notice-icon {
  font-size: 16px;
  flex-shrink: 0;
}
.access-notice .notice-text {
  flex: 1;
}
/* 移动端非二级页面收紧左右内边距，避免列表等页面两侧空隙过大 */
@media (max-width: 767px) {
  .content:not(.flush) {
    padding: 8px;
  }
  .access-notice {
    margin-bottom: 8px;
    padding: 8px 10px;
    font-size: 12px;
  }
}
.back-top {
  position: fixed;
  right: 32px;
  bottom: 32px;
  z-index: 2000;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}
/* ===== 更新通知 ===== */
/* 宽度：桌面上限 520，窄屏跟随屏幕并留边，避免出现横向滑动 */
:deep(.update-dialog) {
  max-width: 520px;
  margin-left: auto;
  margin-right: auto;
  --el-dialog-padding-primary: 16px;
}
.update-date {
  margin: 0 0 8px;
  font-size: 12px;
  color: #909399;
}
.update-list {
  margin: 0;
  padding-left: 18px;
  font-size: 14px;
  line-height: 1.75;
  color: #303133;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.update-list li + li {
  margin-top: 10px;
}
.update-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* ===== 移动端顶栏（置顶） ===== */
.mobile-topbar {
  position: sticky;
  top: 0;
  z-index: 100;
  height: 50px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid #ebeef5;
}
.mobile-topbar .menu-btn {
  font-size: 20px;
}
.mobile-topbar .mb-title {
  flex: 1;
  text-align: center;
  font-size: 16px;
  font-weight: 600;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 8px;
}
.mobile-topbar .mb-right {
  display: flex;
  align-items: center;
  gap: 4px;
}
/* 移动端主容器占满高度 */
.main-container.is-mobile {
  height: calc(100% - 50px);
}
/* 移动端抽屉宽度：按比例并限制最大宽度，避免在大屏手机上过宽 */
.mobile-drawer.el-drawer {
  max-width: 320px;
}
</style>
