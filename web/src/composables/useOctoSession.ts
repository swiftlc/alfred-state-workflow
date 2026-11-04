import { computed, ref } from 'vue'
import { makeFetchItems } from '@/utils/dict'
import { parseMethodSig } from '@/types/octo'
import type { OctoNode, OctoMethodItem } from '@/types/octo'
import type { FetchItemsFn } from '@/utils/dict'
import type { ContextDataItem } from '@/types'

const LS_KEY = 'octo_query'

interface SessionMessage { warning: (msg: string) => void; error: (msg: string) => void }

// appkey / 泳道 / 节点 / 方法目录的会话状态
// onReset：刷新节点或切换节点时，由调用方重置方法选择与调用结果（时机在 loadMethods 之前）
export function useOctoSession(options: {
  message: SessionMessage
  onReset: () => void
}) {
  const appkeyInput        = ref<string | null>(null)
  const tenantIdInput      = ref<string | null>(null)
  const swimlanePreference = ref<string | null>(null)

  const nodesLoading = ref(false)
  const allNodes     = ref<OctoNode[]>([])
  const currentNode  = ref<OctoNode | null>(null)

  const methodsLoading = ref(false)
  const methodGroups   = ref<Map<string, OctoMethodItem[]>>(new Map())

  // 显示值：优先实际节点泳道，节点未加载时降级展示存储偏好
  const swimlaneDisplay = computed(() => currentNode.value?.swimlane ?? swimlanePreference.value ?? null)

  // ✦ methods 缓存：key = `${appkey}:${ip}:${port}`
  const methodsCache = ref(new Map<string, Map<string, OctoMethodItem[]>>())

  const allMethods = computed((): OctoMethodItem[] => {
    const result: OctoMethodItem[] = []
    for (const methods of methodGroups.value.values()) result.push(...methods)
    return result
  })

  const totalMethodCount = computed(() => allMethods.value.length)

  // ─── 字典加载（供 ContextItem 使用）─────────────────────────────────────────────

  // 直接使用 makeFetchItems 返回值，保留 .clearCache 等附属属性
  const fetchAppkeyItems = makeFetchItems('appkey')
  const fetchTenantItems = makeFetchItems('tenant')

  const fetchNodeItems: FetchItemsFn = () =>
    Promise.resolve(allNodes.value.map(n => ({
      id:          `${n.ip}:${n.port}`,
      name:        `${n.ip}:${n.port}`,
      value:       `${n.ip}:${n.port}`,
      description: n.name || '',
      tags:        n.swimlane ? [{ label: n.swimlane, color: 'indigo' as const }] : [],
      pinned:      false,
      lastUsedAt:  0,
    })))

  // 泳道选项：从已加载节点的 swimlane 字段实时派生（支持手写 allowInput）
  const fetchSwimlaneItems: FetchItemsFn = () => {
    const unique = [...new Set(allNodes.value.map(n => n.swimlane).filter((s): s is string => !!s))]
    return Promise.resolve(unique.map(s => ({ id: s, name: s, value: s, description: '', pinned: false, lastUsedAt: 0 })))
  }

  // ─── localStorage 持久化 ──────────────────────────────────────────────────────

  function saveLs() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        appkey:    appkeyInput.value,
        tenantId:  tenantIdInput.value,
        swimlane:  swimlanePreference.value,
      }))
    } catch { /* ignore */ }
  }

  function restoreLs() {
    try {
      const raw = localStorage.getItem(LS_KEY)
      if (!raw) return
      const { appkey, tenantId, swimlane } = JSON.parse(raw)
      if (appkey)   appkeyInput.value        = appkey
      if (tenantId) tenantIdInput.value      = tenantId
      if (swimlane) swimlanePreference.value = swimlane
    } catch { /* ignore */ }
  }

  function isCurrentNode(node: OctoNode): boolean {
    return currentNode.value?.ip === node.ip && currentNode.value?.port === node.port
  }

  // ─── 方法加载 ──────────────────────────────────────────────────────────────────

  async function loadMethods() {
    if (!currentNode.value || !appkeyInput.value) return
    const { ip, port } = currentNode.value
    const cacheKey = `${appkeyInput.value}:${ip}:${port}`

    // ✦ 缓存命中：直接复用，不重复 fetch
    if (methodsCache.value.has(cacheKey)) {
      methodGroups.value = methodsCache.value.get(cacheKey)!
      return
    }

    methodsLoading.value = true
    try {
      const qs  = new URLSearchParams({ appkey: appkeyInput.value, host: ip, port: String(port) })
      const res  = await fetch(`/api/octo-invoke/methods?${qs}`)
      const json = await res.json() as { success: boolean; data?: Record<string, Record<string, unknown>>; msg?: string }
      if (!json.success) throw new Error(json.msg || '加载方法失败')

      const groups = new Map<string, OctoMethodItem[]>()
      for (const [svcName, methodsObj] of Object.entries(json.data ?? {})) {
        const items: OctoMethodItem[] = Object.entries(methodsObj).map(([methodKey, schema]) => {
          const { methodName, paramTypes, returnType } = parseMethodSig(methodKey)
          return { serviceName: svcName, methodKey, methodName, paramTypes, returnType, schema }
        })
        groups.set(svcName, items)
      }
      methodGroups.value = groups
      methodsCache.value.set(cacheKey, groups)  // ✦ 写入缓存
    } catch (e) {
      options.message.error(`加载方法失败: ${(e as Error).message}`)
    } finally {
      methodsLoading.value = false
    }
  }

  // ─── 节点查询 ──────────────────────────────────────────────────────────────────

  async function doQueryNodes(): Promise<boolean> {
    const appkey = appkeyInput.value?.trim()
    if (!appkey) return false

    nodesLoading.value   = true
    currentNode.value    = null
    methodGroups.value   = new Map()
    methodsCache.value   = new Map()   // ✦ 刷新节点时清空 methods 缓存
    options.onReset()

    try {
      const qs = new URLSearchParams({ appkey, env: 'test' })
      const res  = await fetch(`/api/octo-invoke/nodes?${qs}`)
      const json = await res.json() as { success: boolean; data: OctoNode[]; msg?: string }
      if (!json.success) throw new Error(json.msg || '查询节点失败')

      allNodes.value = json.data
      if (!json.data.length) { options.message.warning('未找到匹配节点'); return false }

      const preferred = swimlanePreference.value
        ? json.data.find(n => n.swimlane === swimlanePreference.value) ?? json.data[0]
        : json.data[0]
      currentNode.value = preferred
      saveLs()
      await loadMethods()
      return true
    } catch (e) {
      options.message.error(`查询节点失败: ${(e as Error).message}`)
      return false
    } finally {
      nodesLoading.value = false
    }
  }

  async function switchNode(node: OctoNode) {
    if (isCurrentNode(node)) return
    currentNode.value        = node
    swimlanePreference.value = node.swimlane ?? null
    saveLs()
    options.onReset()
    await loadMethods()
  }

  function onSwimlaneEdit(item: ContextDataItem) {
    swimlanePreference.value = item.value?.trim() || null
    saveLs()
    // 立即在已加载节点中切换到匹配的节点
    if (allNodes.value.length && swimlanePreference.value) {
      const matched = allNodes.value.find(n => n.swimlane === swimlanePreference.value)
      if (matched && !isCurrentNode(matched)) switchNode(matched)
    }
  }

  return {
    appkeyInput, tenantIdInput, swimlanePreference, swimlaneDisplay,
    nodesLoading, allNodes, currentNode, methodsLoading,
    allMethods, totalMethodCount,
    fetchAppkeyItems, fetchTenantItems, fetchNodeItems, fetchSwimlaneItems,
    saveLs, restoreLs, isCurrentNode, switchNode, doQueryNodes, onSwimlaneEdit, loadMethods,
  }
}
