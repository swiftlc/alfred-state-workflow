<template>
  <div>
    <div class="flex items-end justify-between mb-4">
      <div>
        <div class="spec-eyebrow mb-1.5">DICTIONARIES / 本地维护</div>
        <h1 class="text-lg font-semibold tracking-tight" style="color: var(--color-text)">字典管理</h1>
      </div>
      <div class="flex items-center gap-2">
        <n-button type="primary" size="small" @click="openAddCategoryModal">
            <template #icon><component :is="Plus" :size="13" /></template>
            新增分类
          </n-button>
        <n-input
          v-model:value="searchText"
          placeholder="搜索 Key / 名称…"
          clearable
          size="small"
          style="width:220px"
        />
      </div>
    </div>

    <n-spin :show="loading">
      <template v-if="dictsFiltered.length">
        <n-data-table
          :columns="columns"
          :data="dictsFiltered"
          :bordered="false"
          :single-line="false"
          :row-props="rowProps"
          size="small"
          style="cursor:pointer"
        />
      </template>

      <!-- 无结果 -->
      <div v-if="!loading && !dictsFiltered.length"
           class="text-center text-slate-400 text-sm py-12">
        未找到「{{ searchText }}」
      </div>
    </n-spin>

    <!-- 新增分类 Modal -->
    <n-modal v-model:show="addCategory.show" preset="dialog" title="新增字典分类"
             positive-text="创建" negative-text="取消"
             :positive-loading="addCategory.loading"
             @positive-click="submitAddCategory">
      <n-form style="margin-top: 12px">
        <n-form-item label="Key *">
          <n-input v-model:value="addCategory.key" placeholder="小写字母开头，仅字母/数字/下划线，如 biz_domain" />
        </n-form-item>
        <n-form-item label="显示名">
          <n-input v-model:value="addCategory.name" placeholder="如 Kafka Topic（默认同 Key）" />
        </n-form-item>
      </n-form>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, h, reactive } from 'vue'
import { useRouter } from 'vue-router'
import { NDataTable, NSpin, NInput, NButton, NModal, NForm, NFormItem, useMessage } from 'naive-ui'
import { Plus } from '@lucide/vue'
import type { DataTableColumns } from 'naive-ui'
import { getDicts, getDictItems, createDictCategory } from '@/api/alfred'
import { matchQuery } from '@/utils/search'

interface DictRow { key: string; name: string; count: number }

const router     = useRouter()
const message    = useMessage()
const loading    = ref(false)
const searchText = ref('')
const dicts      = ref<DictRow[]>([])

const dictsFiltered = computed(() => {
  const q = searchText.value.trim()
  return q ? dicts.value.filter(d => matchQuery(q, d.key, d.name)) : dicts.value
})

const columns: DataTableColumns<DictRow> = [
  { title: 'Key',  key: 'key',  width: 180 },
  { title: '名称', key: 'name' },
  {
    title: '条目数',
    key: 'count',
    width: 100,
    render: (row) => row.count === 0
      ? h('span', { style: 'color:#9ca3af' }, '0（空）')
      : row.count > 0 ? String(row.count) : h('span', { style: 'opacity:0.3' }, '—'),
  },
]

function rowProps(row: DictRow) {
  return { onClick: () => router.push(`/dicts/${row.key}`) }
}

// ─── 新增分类 ─────────────────────────────────────────────────────────────────
const addCategory = reactive({ show: false, loading: false, key: '', name: '' })

function openAddCategoryModal() {
  Object.assign(addCategory, { show: true, key: '', name: '' })
}

async function submitAddCategory() {
  const key = addCategory.key.trim()
  if (!/^[a-z][a-z0-9_]*$/.test(key)) { message.error('Key 必须是小写字母开头的标识符'); return false }
  addCategory.loading = true
  try {
    await createDictCategory(key, addCategory.name.trim() || key)
    message.success(`分类 ${key} 已创建`)
    addCategory.show = false
    await loadDicts()
  } catch (e) {
    message.error((e as Error).message || '创建失败')
    return false
  } finally {
    addCategory.loading = false
  }
}

// ─── 数据加载 ─────────────────────────────────────────────────────────────────
async function loadDicts() {
  loading.value = true
  try {
    const list = await getDicts()
    // 拉每个字典的条目数用于展示；0 条仍展示（保留新增入口），拉取失败显示 —
    dicts.value = await Promise.all(list.map(async d => {
      try {
        const items = await getDictItems(d.key)
        return { key: d.key, name: d.name, count: items.length }
      } catch {
        return { key: d.key, name: d.name, count: -1 }
      }
    }))
  } finally { loading.value = false }
}

onMounted(loadDicts)
</script>
