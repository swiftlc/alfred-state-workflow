<template>
  <div>
    <h1 class="text-lg font-semibold text-slate-800 mb-5 tracking-tight">Chrome 搜索配置</h1>
    <n-tabs type="line" animated>
      <n-tab-pane name="blacklist" tab="黑名单">
        <div class="flex gap-2 mb-3">
          <n-input v-model:value="blInput" placeholder="匹配串（url 或 title 含即命中）" size="small" />
          <n-button size="small" type="primary" @click="addBlacklist">添加</n-button>
        </div>
        <n-data-table :columns="blCols" :data="blacklist" :loading="loading" :bordered="false" size="small" />
      </n-tab-pane>
      <n-tab-pane name="annotations" tab="标注">
        <div class="flex gap-2 mb-3">
          <n-input v-model:value="annUrl" placeholder="URL 子串" size="small" />
          <n-input v-model:value="annTitle" placeholder="显示标题" size="small" />
          <n-button size="small" type="primary" @click="addAnnotation">添加</n-button>
        </div>
        <n-data-table :columns="annCols" :data="annotations" :loading="loading" :bordered="false" size="small" />
      </n-tab-pane>
      <n-tab-pane name="mergeRules" tab="归并规则">
        <div class="mb-3 flex justify-between items-center">
          <span class="text-xs text-slate-400">first-match-wins，按序生效；正则用 m[1]??m[0] 作 key</span>
          <n-button size="small" type="primary" @click="openMergeForm(null)">新建规则</n-button>
        </div>
        <n-data-table :columns="mrCols" :data="mergeRules" :loading="loading" :bordered="false" size="small" />
      </n-tab-pane>
    </n-tabs>

    <n-modal v-model:show="mergeFormShow" preset="card" :title="mergeForm.id ? '编辑归并规则' : '新建归并规则'" style="width:560px">
      <n-form label-placement="left" :show-feedback="false" class="flex flex-col gap-3">
        <n-form-item label="类型"><n-select v-model:value="mergeForm.matchType" :options="[{label:'regex',value:'regex'},{label:'contains',value:'contains'}]" /></n-form-item>
        <n-form-item label="pattern"><n-input v-model:value="mergeForm.pattern" type="textarea" :autosize="{minRows:2}" /></n-form-item>
        <n-form-item v-if="mergeForm.matchType==='regex'" label="flags"><n-input v-model:value="mergeForm.flags" placeholder="如 i，默认空" /></n-form-item>
        <n-form-item label="title"><n-input v-model:value="mergeForm.title" placeholder="可选覆盖标题" /></n-form-item>
        <n-form-item label="启用"><n-switch v-model:value="mergeForm.enabled" /></n-form-item>
      </n-form>
      <template #footer>
        <n-button @click="mergeFormShow=false">取消</n-button>
        <n-button type="primary" class="ml-2" @click="saveMergeForm">保存</n-button>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, h, onMounted } from 'vue'
import { Trash2 } from '@lucide/vue'
import { NTabs, NTabPane, NDataTable, NInput, NButton, NModal, NForm, NFormItem, NSelect, NSwitch, useMessage, useDialog } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import InlineEdit from '@/components/InlineEdit.vue'
import {
  getChromeConfig,
  createChromeBlacklist, updateChromeBlacklist, deleteChromeBlacklist,
  createChromeAnnotation, updateChromeAnnotation, deleteChromeAnnotation,
  createChromeMergeRule, updateChromeMergeRule, deleteChromeMergeRule,
} from '@/api/alfred'
import type { ChromeBlacklist, ChromeAnnotation, ChromeMergeRule } from '@/types'

const message = useMessage()
const dialog = useDialog()
const loading = ref(false)
const blacklist = ref<ChromeBlacklist[]>([])
const annotations = ref<ChromeAnnotation[]>([])
const mergeRules = ref<ChromeMergeRule[]>([])
const blInput = ref('')
const annUrl = ref('')
const annTitle = ref('')

async function load() {
  loading.value = true
  try {
    const cfg = await getChromeConfig()
    blacklist.value = cfg.blacklist
    annotations.value = cfg.annotations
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
async function addAnnotation() {
  if (!annUrl.value.trim() || !annTitle.value.trim()) { message.error('URL 与标题必填'); return }
  await createChromeAnnotation({ url: annUrl.value.trim(), title: annTitle.value.trim() })
  annUrl.value = ''; annTitle.value = ''
  message.success('已添加')
  await load()
}

function del(kind: 'blacklist' | 'annotation' | 'mergeRule', item: ChromeBlacklist | ChromeAnnotation | ChromeMergeRule) {
  const label = (item as any).matchText ?? (item as any).title ?? (item as any).pattern
  dialog.warning({
    title: '确认删除', content: `删除「${label}」？`,
    positiveText: '删除', negativeText: '取消',
    onPositiveClick: async () => {
      if (kind === 'blacklist') await deleteChromeBlacklist((item as ChromeBlacklist).id)
      else if (kind === 'annotation') await deleteChromeAnnotation((item as ChromeAnnotation).id)
      else await deleteChromeMergeRule((item as ChromeMergeRule).id)
      message.success('已删除')
      await load()
    },
  })
}

const mergeFormShow = ref(false)
const mergeForm = ref<any>({ matchType: 'regex', pattern: '', flags: '', title: '', enabled: true })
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

const blCols: DataTableColumns<ChromeBlacklist> = [
  { title: '匹配串', key: 'matchText', render: (r) => h(InlineEdit, { value: r.matchText, displayStyle: 'font-family:monospace;font-size:12px', onConfirm: async (v: string) => { await updateChromeBlacklist(r.id, { matchText: v }); message.success('已更新'); await load() } }) },
  { title: '来源', key: 'kind', width: 70, render: (r) => h('span', { style: r.kind === 'builtin' ? 'color:#9ca3af;font-size:12px' : 'color:#4f46e5;font-size:12px' }, r.kind) },
  { title: '启用', key: 'enabled', width: 70, render: (r) => h(NSwitch, { value: r.enabled, 'onUpdate:value': async (v: boolean) => { await updateChromeBlacklist(r.id, { enabled: v }); r.enabled = v } }) },
  { title: '', key: 'del', width: 44, render: (r) => h('span', { class: 'del-btn', style: 'cursor:pointer;color:#d1d5db', onClick: () => del('blacklist', r) }, [h(Trash2, { size: 14 })]) },
]
const annCols: DataTableColumns<ChromeAnnotation> = [
  { title: 'URL', key: 'url', render: (r) => h(InlineEdit, { value: r.url, displayStyle: 'font-family:monospace;font-size:12px;color:#4f46e5', onConfirm: async (v: string) => { await updateChromeAnnotation(r.id, { url: v }); message.success('已更新'); await load() } }) },
  { title: '标题', key: 'title', render: (r) => h(InlineEdit, { value: r.title, displayStyle: 'font-weight:500', onConfirm: async (v: string) => { await updateChromeAnnotation(r.id, { title: v }); message.success('已更新'); await load() } }) },
  { title: '', key: 'del', width: 44, render: (r) => h('span', { class: 'del-btn', style: 'cursor:pointer;color:#d1d5db', onClick: () => del('annotation', r) }, [h(Trash2, { size: 14 })]) },
]
const mrCols: DataTableColumns<ChromeMergeRule> = [
  { title: '类型', key: 'matchType', width: 80, render: (r) => h('span', { style: 'font-family:monospace;font-size:12px' }, r.matchType) },
  { title: 'pattern', key: 'pattern', render: (r) => h('span', { style: 'font-family:monospace;font-size:12px;color:#4f46e5;cursor:pointer', onClick: () => openMergeForm(r), title: '点击编辑' }, r.pattern) },
  { title: 'title', key: 'title', width: 140, render: (r) => h('span', { style: 'font-size:12px;color:#6b7280' }, r.title ?? '—') },
  { title: '启用', key: 'enabled', width: 70, render: (r) => h(NSwitch, { value: r.enabled, 'onUpdate:value': async (v: boolean) => { await updateChromeMergeRule(r.id, { enabled: v }); r.enabled = v } }) },
  { title: '', key: 'del', width: 44, render: (r) => h('span', { class: 'del-btn', style: 'cursor:pointer;color:#d1d5db', onClick: () => del('mergeRule', r) }, [h(Trash2, { size: 14 })]) },
]

onMounted(load)
</script>

<style scoped>
:deep(.del-btn:hover) { color: #ef4444 !important; }
</style>
