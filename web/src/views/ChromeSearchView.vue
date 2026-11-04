<template>
  <div class="h-full">
    <div class="spec-eyebrow mb-1.5">CHROME / 搜索增强</div>
    <h1 class="text-lg font-semibold text-slate-800 mb-5 tracking-tight">Chrome 搜索配置</h1>
    <n-tabs v-model:value="activeTab" type="line" animated @update:value="onTabChange">
      <n-tab-pane name="blacklist" tab="黑名单">
        <div class="flex gap-2 mb-3">
          <n-input v-model:value="blInput" placeholder="匹配串（url 或 title 含即命中）" size="small" />
          <n-button size="small" type="primary" @click="addBlacklist">
            <template #icon><component :is="Plus" :size="13" /></template>
            添加
          </n-button>
        </div>
        <n-data-table :columns="blCols" :data="blacklist" :loading="loading" :bordered="false" :max-height="tableMaxHeight" size="small" />
      </n-tab-pane>
      <n-tab-pane name="mergeRules" tab="归并规则">
        <div class="mb-3 flex justify-between items-center">
          <span class="text-xs text-slate-400">first-match-wins，按序生效；正则用 m[1]??m[0] 作 key。拖动 <span class="text-slate-500 font-medium">⠿</span> 调整优先级</span>
          <n-button size="small" type="primary" @click="openMergeForm(null)">新建规则</n-button>
        </div>
        <n-data-table ref="mrTableRef" :columns="mrCols" :data="mergeRules" :loading="loading" :bordered="false" :max-height="tableMaxHeight" :row-key="rowKey" size="small" />
      </n-tab-pane>
    </n-tabs>

    <n-modal v-model:show="mergeFormShow" preset="card" :title="mergeForm.id ? '编辑归并规则' : '新建归并规则'" style="width:600px">
      <n-form label-placement="left" label-width="60" :show-feedback="false">
        <n-form-item label="类型"><n-select v-model:value="mergeForm.matchType" :options="[{label:'regex',value:'regex'},{label:'contains',value:'contains'}]" size="small" /></n-form-item>
        <n-form-item label="pattern">
          <MonacoEditor v-model:value="mergeForm.pattern" language="regex" height="100px" style="border:1px solid #e2e8f0;border-radius:6px;overflow:hidden" />
        </n-form-item>
        <n-form-item v-if="mergeForm.matchType==='regex'" label="flags">
          <n-input v-model:value="mergeForm.flags" placeholder="如 i，默认空" size="small" />
        </n-form-item>
        <n-form-item label="title">
          <div class="w-full">
            <MonacoEditor v-model:value="mergeForm.title" language="javascript" height="80px" style="border:1px solid #e2e8f0;border-radius:6px;overflow:hidden" />
            <div class="text-xs text-slate-400 mt-1">JS 脚本，可用 <code class="text-[color:var(--color-text-muted)]">url</code> / <code class="text-[color:var(--color-text-muted)]">match</code> 变量；多行需显式 <code class="text-[color:var(--color-text-muted)]">return</code>，纯文本写 <code class="text-[color:var(--color-text-muted)]">"…"</code></div>
          </div>
        </n-form-item>
      </n-form>
      <template #footer>
        <n-button size="small" @click="mergeFormShow=false">取消</n-button>
        <n-button size="small" type="primary" class="ml-2" @click="saveMergeForm">保存</n-button>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, h, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { Trash2, GripVertical, Plus } from '@lucide/vue'
import { NTabs, NTabPane, NDataTable, NInput, NButton, NModal, NForm, NFormItem, NSelect, NSwitch, NTag, NTooltip, useMessage, useDialog } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import Sortable from 'sortablejs'
import MonacoEditor from '@/components/MonacoEditor.vue'
import InlineEdit from '@/components/InlineEdit.vue'
import {
  getChromeConfig,
  createChromeBlacklist, updateChromeBlacklist, deleteChromeBlacklist,
  createChromeMergeRule, updateChromeMergeRule, deleteChromeMergeRule, reorderChromeMergeRules,
} from '@/api/alfred'
import type { ChromeBlacklist, ChromeMergeRule } from '@/types'

const message = useMessage()
const dialog = useDialog()
const loading = ref(false)
// 表格内部滚动高度：viewport - 标题/tab header/添加区/卡片 padding
const tableMaxHeight = 'calc(100vh - 240px)'
const blacklist = ref<ChromeBlacklist[]>([])
const mergeRules = ref<ChromeMergeRule[]>([])
const blInput = ref('')

// 记录内部 tab 切换 index，刷新页面保留
const TAB_KEY = 'chrome_search_active_tab'
const activeTab = ref(localStorage.getItem(TAB_KEY) || 'blacklist')
function onTabChange(v: string) {
  localStorage.setItem(TAB_KEY, v)
}

async function load() {
  loading.value = true
  try {
    const cfg = await getChromeConfig()
    blacklist.value = cfg.blacklist
    mergeRules.value = cfg.mergeRules
  } finally { loading.value = false }
}

async function addBlacklist() {
  const v = blInput.value.trim()
  if (!v) return
  await createChromeBlacklist({ matchText: v })
  blInput.value = ''
  message.success('已添加')
  await load()
}

function del(kind: 'blacklist' | 'mergeRule', item: ChromeBlacklist | ChromeMergeRule) {
  const label = (item as any).matchText ?? (item as any).pattern
  dialog.warning({
    title: '确认删除', content: `删除「${label}」？`,
    positiveText: '删除', negativeText: '取消',
    onPositiveClick: async () => {
      if (kind === 'blacklist') await deleteChromeBlacklist((item as ChromeBlacklist).id)
      else await deleteChromeMergeRule((item as ChromeMergeRule).id)
      message.success('已删除')
      await load()
    },
  })
}

const mergeFormShow = ref(false)
const mergeForm = ref<any>({ matchType: 'regex', pattern: '', flags: '', title: '', enabled: true })
function renderTitleCell(title: string | null | undefined) {
  if (!title) return h('span', { style: 'color:#d1d5db;font-size:12px' }, '—')
  return h(NTooltip, { placement: 'top', style: { maxWidth: '600px' } }, {
    trigger: () => h('code', {
      style: 'display:block;font-family:"JetBrains Mono","Fira Code",monospace;font-size:11px;color:var(--color-strong);background:var(--color-surface-2);padding:2px 8px;border-radius:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:default',
      title: '点击 pattern 列编辑',
    }, title),
    default: () => h('pre', {
      style: 'margin:0;font-family:"JetBrains Mono","Fira Code",monospace;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-all;max-width:560px;max-height:320px;overflow:auto',
    }, title),
  })
}
function openMergeForm(rule: ChromeMergeRule | null) {
  mergeForm.value = rule
    ? { id: rule.id, matchType: rule.matchType, pattern: rule.pattern, flags: rule.flags, title: rule.title ?? '', enabled: rule.enabled }
    : { matchType: 'regex', pattern: '', flags: '', title: '', enabled: true }
  mergeFormShow.value = true
}

async function saveMergeForm() {
  const f = mergeForm.value
  if (!f.pattern.trim()) { message.error('pattern 不能为空'); return }
  try {
    const body = { matchType: f.matchType, pattern: f.pattern, flags: f.flags, title: f.title || null, enabled: f.enabled }
    if (f.id) await updateChromeMergeRule(f.id, body)
    else await createChromeMergeRule(body)
    mergeFormShow.value = false
    message.success('已保存')
    await load()
  } catch (e: any) {
    message.error(e.message)
  }
}

// 拖拽手柄单元格
const rowKey = (row: any) => row.id
function renderHandle() {
  return h(GripVertical, {
    size: 14,
    class: 'chrome-drag-handle',
  })
}

const blCols: DataTableColumns<ChromeBlacklist> = [
  { title: '匹配串', key: 'matchText', render: (r) => h(InlineEdit, { value: r.matchText, displayStyle: 'font-family:monospace;font-size:12px', onConfirm: async (v: string) => { await updateChromeBlacklist(r.id, { matchText: v }); message.success('已更新'); await load() } }) },
  { title: '来源', key: 'kind', width: 70, render: (r) => h('span', { style: r.kind === 'builtin' ? 'color:#9ca3af;font-size:12px' : 'color:var(--color-strong);font-size:12px' }, r.kind) },
  { title: '启用', key: 'enabled', width: 70, render: (r) => h(NSwitch, { value: r.enabled, 'onUpdate:value': async (v: boolean) => { await updateChromeBlacklist(r.id, { enabled: v }); r.enabled = v } }) },
  { title: '', key: 'del', width: 44, render: (r) => h('span', { class: 'del-btn', style: 'cursor:pointer;color:#d1d5db', onClick: () => del('blacklist', r) }, [h(Trash2, { size: 14 })]) },
]
const mrCols: DataTableColumns<ChromeMergeRule> = [
  { title: '', key: 'sort', width: 36, align: 'center', render: () => renderHandle() },
  { title: '类型', key: 'matchType', width: 90, render: (r) => h(NTag, { size: 'small', type: r.matchType === 'regex' ? 'info' : 'warning', bordered: false, round: true }, () => r.matchType) },
  { title: 'pattern', key: 'pattern', render: (r) => h('span', { style: 'font-family:monospace;font-size:12px;color:var(--color-strong);cursor:pointer', onClick: () => openMergeForm(r), title: '点击编辑' }, r.pattern) },
  { title: 'title', key: 'title', width: 200, render: (r) => renderTitleCell(r.title) },
  { title: '启用', key: 'enabled', width: 70, render: (r) => h(NSwitch, { value: r.enabled, 'onUpdate:value': async (v: boolean) => { await updateChromeMergeRule(r.id, { enabled: v }); r.enabled = v } }) },
  { title: '', key: 'del', width: 44, render: (r) => h('span', { class: 'del-btn', style: 'cursor:pointer;color:#d1d5db', onClick: () => del('mergeRule', r) }, [h(Trash2, { size: 14 })]) },
]

// ─── 拖拽排序（仅归并规则，黑名单命中即返回无顺序） ───────────────────────────
const mrTableRef = ref<any>(null)
let mrSortable: Sortable | null = null

function tbodyOf(ref_: any): HTMLElement | null {
  const el = ref_?.$el as HTMLElement | undefined
  return el ? el.querySelector('tbody') : null
}

function applyReorder<T extends { id: string }>(list: T[], oldIndex: number, newIndex: number): T[] | null {
  if (oldIndex === newIndex || oldIndex < 0 || newIndex < 0) return null
  const next = list.slice()
  const [moved] = next.splice(oldIndex, 1)
  next.splice(newIndex, 0, moved)
  return next
}

function initSortable(
  ref_: any,
  reorderFn: (items: { id: string; sortOrder: number }[]) => Promise<null>,
) {
  const tbody = tbodyOf(ref_)
  if (!tbody) return
  mrSortable = Sortable.create(tbody, {
    handle: '.chrome-drag-handle',
    animation: 180,
    forceFallback: true,
    ghostClass: 'chrome-drag-ghost',
    chosenClass: 'chrome-drag-chosen',
    fallbackClass: 'chrome-drag-fallback',
    scroll: true,
    scrollSensitivity: 80,
    scrollSpeed: 10,
    onEnd: async (evt: Sortable.SortableEvent) => {
      const { oldIndex, newIndex, item, from } = evt
      if (oldIndex == null || newIndex == null || oldIndex === newIndex) return
      // 撤销 Sortable 对 DOM 的移动，交还给 Vue 按数据渲染，避免手动 DOM 与响应式渲染失同步
      if (item && from) {
        from.removeChild(item)
        const ref = from.children[oldIndex]
        if (ref) from.insertBefore(item, ref)
        else from.appendChild(item)
      }
      const reordered = applyReorder(mergeRules.value, oldIndex, newIndex)
      if (!reordered) return
      // 乐观更新：Vue 据新顺序自行移动行
      mergeRules.value = reordered
      try {
        await reorderFn(reordered.map((r, i) => ({ id: r.id, sortOrder: i })))
      } catch (e: any) {
        message.error('排序保存失败：' + (e?.message || ''))
        await load()
      }
    },
  })
}

async function refreshSortable() {
  await nextTick()
  mrSortable?.destroy(); mrSortable = null
  if (tbodyOf(mrTableRef.value)) initSortable(mrTableRef.value, reorderChromeMergeRules)
}

// 行数变化时（增删）重建 Sortable，确保 index 对齐
watch(() => mergeRules.value.length, () => { refreshSortable() })
// 切换 tab 后归并规则表格才挂进 DOM，需补一次初始化
watch(activeTab, () => { refreshSortable() })

onMounted(async () => {
  await load()
  await refreshSortable()
})

onBeforeUnmount(() => {
  mrSortable?.destroy()
})
</script>

<style scoped>
:deep(.del-btn:hover) { color: #ef4444 !important; }

/* 拖拽手柄：默认淡，悬停/按下加深，按下变抓取光标 */
:deep(.chrome-drag-handle) {
  color: #cbd5e1;
  cursor: grab;
  transition: color .15s ease;
  display: inline-flex;
}
:deep(.chrome-drag-handle:hover) { color: #64748b; }
:deep(.chrome-drag-handle:active) { cursor: grabbing; }

/* 被拖动的源行：半透明 */
:deep(.chrome-drag-ghost) {
  opacity: .35 !important;
  background: #f1f5f9 !important;
}
/* 选中态：淡蓝高亮边框 */
:deep(.chrome-drag-chosen td) {
  background: var(--color-surface-2) !important;
}
/* fallback 拖动幽灵：带阴影的浮动卡片 */
:deep(.chrome-drag-fallback) {
  box-shadow: 0 8px 24px rgba(15, 23, 42, .14);
  background: #fff !important;
  border-radius: 6px;
  opacity: .96;
}
</style>
