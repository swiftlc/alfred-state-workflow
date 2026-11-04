import { getDictItems } from '@/api/alfred'
import type { DictItem } from '@/types'

export type FetchItemsFn = (() => Promise<DictItem[]>) & { clearCache?: () => void }

export function makeFetchItems(key: string): FetchItemsFn {
  return () => getDictItems(key)
}
