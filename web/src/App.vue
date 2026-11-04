<template>
  <n-config-provider :theme="null" :theme-overrides="themeOverrides" :locale="zhCN" :date-locale="dateZhCN">
    <n-message-provider>
    <n-dialog-provider>

    <div class="flex h-screen overflow-hidden" style="background: var(--color-bg)">

      <!-- ── 侧边栏 ── -->
      <aside
        class="flex flex-col bg-white shrink-0 overflow-hidden transition-[width] duration-200 ease-in-out z-10"
        :style="{ width: collapsed ? '52px' : '208px', borderRight: '1px solid var(--color-border)' }"
      >
        <!-- Logo -->
        <div class="flex items-center gap-2.5 h-12 px-3 shrink-0 overflow-hidden"
             style="border-bottom: 1px solid var(--color-border)">
          <div class="w-7 h-7 rounded-md flex items-center justify-center shrink-0 text-white select-none"
               style="background: var(--color-strong)">
            <span style="font: 700 11px var(--font-mono)">A</span>
          </div>
          <!-- ✦ 文字淡入淡出（不再用 v-if 直接切断） -->
          <span
            class="whitespace-nowrap transition-all duration-200 overflow-hidden"
            :style="collapsed ? 'opacity:0;max-width:0' : 'opacity:1;max-width:180px'"
            style="font: 600 12.5px var(--font-sans); color: var(--color-text)"
          >
            Alfred Console
          </span>
        </div>

        <!-- 导航 -->
        <nav class="flex-1 p-2 space-y-0.5 overflow-y-auto overflow-x-hidden">
          <button
            v-for="item in navItems" :key="item.key"
            class="relative flex items-center w-full gap-2 px-2.5 py-1.5 rounded-md text-[12.5px] font-medium
                   transition-colors duration-100 cursor-pointer appearance-none bg-transparent border-0"
            :class="[
              activeMenu === item.key
                ? 'text-[color:var(--color-text)]'
                : 'text-[color:var(--color-text-muted)] hover:text-[color:var(--color-text)]',
              collapsed ? 'justify-center px-0' : ''
            ]"
            :style="activeMenu === item.key ? { background: 'var(--color-surface-2)' } : {}"
            :title="collapsed ? item.label : ''"
            @click="navigate(item.key)"
          >
            <span
              v-if="activeMenu === item.key"
              class="absolute left-0 top-1/2 -translate-y-1/2 rounded-full"
              style="width:2.5px;height:14px;background:var(--color-strong)"
            />
            <span v-if="!collapsed" class="mono shrink-0" style="font-size:8.5px;color:var(--color-text-faint)">{{ item.num }}</span>
            <component
              :is="item.icon"
              class="shrink-0"
              :size="15"
              :style="{ color: activeMenu === item.key ? 'var(--color-text)' : 'var(--color-text-faint)' }"
            />
            <!-- ✦ 标签也用 opacity 过渡 -->
            <span
              class="truncate transition-all duration-200 overflow-hidden"
              :style="collapsed ? 'opacity:0;max-width:0' : 'opacity:1;max-width:180px'"
            >{{ item.label }}</span>
          </button>
        </nav>

        <!-- ✦ 折叠按钮：图标旋转动画 -->
        <button
          class="flex items-center justify-center w-full h-9 shrink-0 cursor-pointer
                 appearance-none bg-transparent border-0 transition-colors duration-100"
          style="border-top: 1px solid var(--color-border); color: var(--color-text-faint)"
          @click="collapsed = !collapsed"
        >
          <component
            :is="ChevronLeft"
            :size="15"
            class="transition-transform duration-200"
            :class="collapsed ? 'rotate-180' : ''"
          />
        </button>
      </aside>

      <!-- ── 主内容 ── -->
      <main class="flex-1 overflow-hidden">
        <div class="h-full overflow-auto" style="padding: 24px clamp(20px, 3vw, 40px) 40px">
          <RouterView v-slot="{ Component }">
            <KeepAlive :include="keepAliveComponents">
              <component :is="Component" />
            </KeepAlive>
          </RouterView>
        </div>
      </main>

    </div>

    </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { BookOpen, History, Layers, Zap, BarChart2, Activity, Sliders, Network, Terminal, Radio, ChevronLeft, Gamepad2, Clock, Globe } from '@lucide/vue'
import type { Component } from 'vue'
import {
  NConfigProvider, NMessageProvider, NDialogProvider,
  zhCN, dateZhCN,
} from 'naive-ui'
import type { GlobalThemeOverrides } from 'naive-ui'

const router = useRouter()
const route  = useRoute()

// ✦ 折叠状态持久化到 localStorage
const collapsed = ref(localStorage.getItem('sidebar_collapsed') === 'true')
watch(collapsed, v => localStorage.setItem('sidebar_collapsed', String(v)))

const keepAliveComponents = computed(() =>
  router.getRoutes()
    .filter(r => r.meta?.keepAlive && r.meta?.componentName)
    .map(r => r.meta.componentName as string)
)

const themeOverrides: GlobalThemeOverrides = {
  common: {
    // 唯一强色即主色：近黑承载全部激活/主按钮语义
    primaryColor:        '#3b5bdb',
    primaryColorHover:   '#4c6ce7',
    primaryColorPressed: '#2c46a8',
    primaryColorSuppl:   '#3b5bdb',
    borderRadius:        '6px',
    borderRadiusSmall:   '5px',
    fontFamily:          '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif',
    fontSize:            '13px',
    fontSizeMedium:      '13px',
    fontSizeSmall:       '12px',
    textColor1:          '#17191c',
    textColor2:          '#374151',
    textColor3:          '#96999f',
    borderColor:          '#e3e5e8',
    dividerColor:         '#e3e5e8',
    bodyColor:           '#f6f7f8',
    cardColor:            '#ffffff',
  },
  DataTable: {
    thColor:       '#f7f8f9',
    thColorHover:  '#f0f1f2',
    tdColorHover:  '#f7f8f9',
    borderColor:   '#e3e5e8',
    thTextColor:   '#686b70',
    tdTextColor:   '#17191c',
    thFontWeight:  '600',
    fontSize:      '12.5px',
  },
  Input: {
    borderRadius:   '6px',
    border:         '1px solid #e3e5e8',
    borderFocus:    '1px solid #3b5bdb',
    borderHover:    '1px solid #cfd3d8',
    boxShadowFocus: '0 0 0 2px rgba(59,91,219,0.12)',
    color:          '#fff',
    colorFocus:     '#fff',
  },
  Button: {
    borderRadiusMedium: '6px',
    borderRadiusSmall:  '5px',
    borderRadiusTiny:   '4px',
    borderPrimary:      '1px solid #3b5bdb',
    borderHoverPrimary: '1px solid #4c6ce7',
    borderPressedPrimary: '1px solid #2c46a8',
    borderFocusPrimary: '1px solid #4c6ce7',
    textColorPrimary:     '#3b5bdb',
    textColorHoverPrimary: '#4c6ce7',
    textColorPressedPrimary: '#2c46a8',
    textColorFocusPrimary: '#4c6ce7',
  },
  Tag: {
    borderRadius:   '5px',
    fontSizeMedium: '11px',
    fontSizeSmall:  '10.5px',
  },
  Dialog: { borderRadius: '8px' },
  Modal:  { borderRadius: '8px', boxShadow: '0 16px 48px rgba(0,0,0,0.14)' },
  Card:   { borderRadius: '8px', borderColor: '#e3e5e8' },
  PageHeader: { titleFontSize: '15px' },
}

interface NavItem { key: string; num: string; label: string; icon: Component }

const navItems: NavItem[] = [
  { key: 'dicts', num: '01', label: '字典管理', icon: BookOpen  },
  { key: 'history', num: '02', label: '历史记录', icon: History   },
  { key: 'workspaces', num: '03', label: '工作区',   icon: Layers    },
  { key: 'aliases', num: '04', label: '别名',     icon: Zap       },
  { key: 'context', num: '05', label: '上下文',       icon: Activity  },
  { key: 'monitor', num: '06', label: '环境嗅探',     icon: BarChart2 },
  { key: 'lion', num: '07', label: 'Lion 配置',    icon: Sliders   },
  { key: 'shepherd', num: '08', label: 'Shepherd',     icon: Network   },
  { key: 'octo', num: '09', label: 'Octo RPC',     icon: Terminal  },
  { key: 'mafka', num: '10', label: 'Mafka',        icon: Radio     },
  { key: 'cran', num: '11', label: 'Crane 任务',   icon: Clock     },
  { key: 'playground', num: '12', label: 'Playground',   icon: Gamepad2  },
{ key: 'chrome', num: '13', label: 'Chrome 搜索',  icon: Globe     },
]

const activeMenu = computed(() => {
  const p = route.path
  if (p.startsWith('/dicts'))       return 'dicts'
  if (p.startsWith('/history'))     return 'history'
  if (p.startsWith('/workspaces'))  return 'workspaces'
  if (p.startsWith('/aliases'))     return 'aliases'
  if (p.startsWith('/context'))     return 'context'
  if (p.startsWith('/monitor'))     return 'monitor'
  if (p.startsWith('/lion'))        return 'lion'
  if (p.startsWith('/shepherd'))    return 'shepherd'
  if (p.startsWith('/octo'))        return 'octo'
  if (p.startsWith('/mafka'))       return 'mafka'
  if (p.startsWith('/cran'))        return 'cran'
  if (p.startsWith('/playground'))  return 'playground'
  if (p.startsWith('/chrome'))      return 'chrome'
  return 'dicts'
})

function navigate(key: string) { router.push('/' + key) }
</script>
