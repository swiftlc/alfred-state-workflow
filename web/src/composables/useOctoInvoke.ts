import { computed, reactive, ref } from 'vue'
import { shortName } from '@/utils/search'
import { proxyGet } from '@/utils/proxy'
import { PARAM_PRESETS } from '@/config/paramPresets'
import { OCTO_BASE } from '@/types/octo'
import type { OctoMethodItem, OctoNode, ParsedInvokeResult } from '@/types/octo'

// 方法选择 + 参数编辑 + 调用执行 + 结果解析的领域状态
export function useOctoInvoke(getters: {
  getAppkey: () => string | null
  getTenantId: () => string | null
  getNode: () => OctoNode | null
}) {
  const selectedMethod = ref<OctoMethodItem | null>(null)
  const paramValues    = ref<string[]>([])
  const schemaOpen     = reactive<Record<number, boolean>>({})

  const invoking        = ref(false)
  const templateLoading = ref(false)
  const invokeResult    = ref<unknown>(undefined)
  const invokeError     = ref('')
  const invokeMs        = ref<number | null>(null)
  const copyResultDone  = ref(false)

  // preset 参数折叠状态（true = 折叠展示）
  const presetCollapsed = reactive<Record<number, boolean>>({})

  const parsedResult = computed((): ParsedInvokeResult | null => {
    const r = invokeResult.value
    if (r === undefined) return null
    if (!r || typeof r !== 'object') return { success: false, code: null, msg: null, traceId: '', returnStr: String(r) }

    const obj  = r as Record<string, unknown>
    const data = (obj.data && typeof obj.data === 'object') ? obj.data as Record<string, unknown> : null

    // traceId: data.traceId 优先，fallback obj.traceId
    const traceId = typeof data?.traceId === 'string' ? data.traceId
      : typeof obj.traceId === 'string' ? obj.traceId : ''

    // 返回值：data.return → data → obj.return → 原始 obj
    const rawReturn = data?.['return'] !== undefined ? data['return']
      : obj['return'] !== undefined ? obj['return']
      : (data ?? r)

    let returnStr = ''
    if (typeof rawReturn === 'string') {
      try { returnStr = JSON.stringify(JSON.parse(rawReturn), null, 2) } catch { returnStr = rawReturn }
    } else if (rawReturn !== null && rawReturn !== undefined) {
      returnStr = JSON.stringify(rawReturn, null, 2)
    }

    return {
      success:   obj.success === true || obj.code === 0 || obj.code === '0',
      code:      obj.code != null ? Number(obj.code) : null,
      msg:       typeof obj.msg === 'string' && obj.msg ? obj.msg : null,
      traceId,
      returnStr,
    }
  })

  // ─── 重置 ──────────────────────────────────────────────────────────────────────

  function clearResult() {
    invokeResult.value = undefined
    invokeError.value  = ''
    invokeMs.value     = null
    copyResultDone.value = false
  }

  function resetSelection() {
    selectedMethod.value = null
    paramValues.value    = []
  }

  // ─── 参数编辑辅助 ──────────────────────────────────────────────────────────────

  function hasSchema(paramIdx: number): boolean {
    const s = selectedMethod.value?.schema
    if (!s || typeof s !== 'object') return false
    return Object.keys(s as object).length > 0
  }

  function formatSchema(paramIdx: number): string {
    const schema = selectedMethod.value?.schema
    if (!schema) return ''
    if (Array.isArray(schema)) {
      const entry = schema[paramIdx]
      return JSON.stringify(entry ?? schema, null, 2)
    }
    return JSON.stringify(schema, null, 2)
  }

  function toggleSchema(i: number) {
    schemaOpen[i] = !schemaOpen[i]
  }

  function fillEmpty(i: number) {
    if (!paramValues.value[i]?.trim()) paramValues.value[i] = '{}'
  }

  function hasPreset(i: number): boolean {
    return !!PARAM_PRESETS[shortName(selectedMethod.value?.paramTypes[i] ?? '')]
  }

  // ✦ 复制结果 JSON
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  function copyResult() {
    if (!parsedResult.value?.returnStr) return
    navigator.clipboard.writeText(parsedResult.value.returnStr)
    copyResultDone.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copyResultDone.value = false }, 1500)
  }

  // ─── 参数模板自动填充 ──────────────────────────────────────────────────────────

  async function loadParamTemplate(m: OctoMethodItem) {
    const node = getters.getNode()
    const appkey = getters.getAppkey()
    if (!m.paramTypes.length || !node || !appkey) return
    templateLoading.value = true
    try {
      const { ip, port } = node
      const qs = new URLSearchParams({
        appkey,
        serviceName: m.serviceName,
        method:      m.methodKey,
        host:        ip,
        port:        String(port),
      })
      const json = await proxyGet<{ success: boolean; data?: string[]; msg?: string }>(
        `${OCTO_BASE}/paramTemplate?${qs}`
      )
      if (json.success && Array.isArray(json.data) && json.data.length) {
        // 有本地 preset 的参数不用 API 模板覆盖，由 applyParamPresets 保障
        paramValues.value = json.data.map((s, i) => {
          if (PARAM_PRESETS[shortName(m.paramTypes[i])]) return paramValues.value[i] ?? ''
          try { return JSON.stringify(JSON.parse(s), null, 2) } catch { return s }
        })
      }
    } catch { /* 静默失败，保留空白占位 */ }
    finally { templateLoading.value = false }
    applyParamPresets(m)
  }

  // 对 API 模板未覆盖的空参数，用本地 PARAM_PRESETS 填充（不覆盖已有值）
  // force=true 时无视已有值，强制覆盖（tenantId 变化时用）
  function applyParamPresets(m: OctoMethodItem, force = false) {
    const ctx = { tenantId: getters.getTenantId() ?? undefined }
    for (let i = 0; i < m.paramTypes.length; i++) {
      if (!force && paramValues.value[i]?.trim()) continue
      const presetFn = PARAM_PRESETS[shortName(m.paramTypes[i])]
      if (presetFn) paramValues.value[i] = JSON.stringify(presetFn(ctx), null, 2)
    }
  }

  // ─── 方法选择 ──────────────────────────────────────────────────────────────────

  function selectMethod(m: OctoMethodItem) {
    selectedMethod.value = m
    paramValues.value    = m.paramTypes.map(() => '')
    Object.keys(schemaOpen).forEach(k => { delete schemaOpen[Number(k)] })
    // preset 参数默认折叠
    Object.keys(presetCollapsed).forEach(k => { delete presetCollapsed[Number(k)] })
    m.paramTypes.forEach((type, i) => {
      if (PARAM_PRESETS[shortName(type)]) presetCollapsed[i] = true
    })
    clearResult()
    applyParamPresets(m)
    loadParamTemplate(m)
  }

  // ─── 调用 ──────────────────────────────────────────────────────────────────────

  async function doInvoke() {
    const m      = selectedMethod.value
    const node   = getters.getNode()
    const appkey = getters.getAppkey()?.trim()
    if (!m || !node || !appkey) return

    invoking.value     = true
    invokeResult.value = undefined
    invokeError.value  = ''
    invokeMs.value     = null

    const t0 = Date.now()
    try {
      const params = paramValues.value.map(v => v.trim() || '{}')

      const body = {
        appkey,
        env:       'test',
        serviceName: m.serviceName,
        method:    m.methodKey,
        params,
        nodeHost:    node.ip,
        nodePort:    node.port,
        nodeName:    node.name,
        nodeVersion: node.version ?? 'mtthrift-v2.11.2',
        nodeSwimlane: node.swimlane ?? '',
        nodeCell:    node.cell ?? '',
      }

      const res  = await fetch('/api/octo-invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      invokeMs.value     = Date.now() - t0
      invokeResult.value = await res.json()
    } catch (e) {
      invokeMs.value    = Date.now() - t0
      invokeError.value = (e as Error).message
    } finally {
      invoking.value = false
    }
  }

  return {
    selectedMethod, paramValues, schemaOpen, presetCollapsed,
    invoking, templateLoading, invokeResult, invokeError, invokeMs, copyResultDone, parsedResult,
    clearResult, resetSelection,
    hasSchema, formatSchema, toggleSchema, fillEmpty, hasPreset, copyResult,
    applyParamPresets, selectMethod, doInvoke,
  }
}
