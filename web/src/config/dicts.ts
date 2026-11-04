import type { DictItem } from '@/types'

// ─── 与 alfred-workflow constants.ts 保持一致 ────────────────────────────────
const MAFKA_BASE_URL = 'https://mafka.mws-test.sankuai.com'

async function proxyGet<T>(destUrl: string, extraHeaders: Record<string, string> = {}): Promise<T> {
  const res = await fetch('/proxy', {
    headers: { 'x-proxy-dest': destUrl, ...extraHeaders },
  })
  return res.json()
}

export interface ReadonlyDictConfig {
  key:        string
  name:       string
  fetchItems: () => Promise<DictItem[]>
  cacheTtl?:  number  // 毫秒，不传则不缓存
}

export const READONLY_DICTS: ReadonlyDictConfig[] = [
  {
    key:      'appkey',
    name:     'Appkey',
    cacheTtl: 7 * 24 * 60 * 60 * 1000,
    fetchItems: async () => {
      // 走后端 /api/alfred/dicts/appkey/remote?all=1：全量展示并带 disabled 标记，页内可切换禁用
      const res = await fetch('/api/alfred/dicts/appkey/remote?all=1')
      const json = await res.json()
      if (json.code !== 0) throw new Error(json.msg ?? 'appkey 拉取失败')
      return (json.data as Array<{ id: string; name: string; value: string; disabled: boolean }>).map(a => ({
        id: a.id, name: a.name, value: a.value, description: a.disabled ? '已禁用' : '',
        pinned: false, lastUsedAt: 0, disabled: a.disabled,
      }))
    },
  },
  {
    key:      'kafka_topic',
    name:     'Kafka Topic',
    cacheTtl: 24 * 60 * 60 * 1000,
    fetchItems: async () => {
      const data = await proxyGet<{
        code: number
        data: { list: Array<{ id: number; name: string; remark: string | null; status: number }> }
      }>(
        `${MAFKA_BASE_URL}/mafka/restful/topic/list?pageNum=1&limit=1000&type=3&content=&auth=2`,
        { 'm-appkey': 'fe_mafka-fe' }
      )
      if (data?.code === 0 && Array.isArray(data.data?.list)) {
        return data.data.list
          .filter(t => t.status === 1)
          .map(t => ({
            id:          String(t.id),
            name:        t.remark || t.name,
            value:       t.name,
            description: t.name,
            pinned:      false,
            lastUsedAt:  0,
          }))
      }
      return []
    },
  },
]
