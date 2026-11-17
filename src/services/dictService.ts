/**
 * 字典服务
 *
 * 接口规范：
 * 1. GET /api/v1/dicts           → 返回所有字典类型列表
 * 2. GET /api/v1/dicts/:key/items → 返回指定字典下的所有选项
 *
 * 扩展点（均在 DICTS 配置）：
 * - cacheTtl：缓存有效期，不填默认 0（永不过期），用户主动刷新
 * - fetchItems：自定义条目获取函数，配置后不走默认 REST 接口；抛出异常表示请求失败（不缓存）
 * - fallbackItems：接口不可用时的兜底数据
 * - copyValue：复制模式，'value' / 'json' / function
 * - readonly：禁止删除条目
 */

import CacheManager from '../core/CacheManager';
import {http} from '../core/HttpClient';
import type {DictCategory, DictItem, ContextData} from '../types';
import {PROXY_BASE_URL} from '../config/features';

const DEFAULT_CACHE_TTL = 0; // 永不过期，用户主动刷新

// ─── 字典定义 ────────────────────────────────────────────────────────────────────

interface ApiResponse<T> {
  code: number;
  data: T;
  message?: string;
}

const DICTS: DictCategory[] = [
  {
    key: 'tenant',
    name: '租户',
    fallbackItems: [
      { id: 't-001', name: '租户张三 (t-001)' },
      { id: 't-002', name: '租户李四 (t-002)' },
      { id: 't-003', name: '租户王五 (t-003)' },
    ],
  },
  {
    key: 'swimlane',
    name: '泳道',
    fallbackItems: [
      { id: 'base', name: '基础泳道 (base)' },
      { id: 'qa-01', name: '测试泳道 01 (qa-01)' },
      { id: 'perf-01', name: '压测泳道 01 (perf-01)' },
    ],
  },
  {
    key: 'appkey',
    name: 'appkey',
    copyValue: 'value',
  },
];

// ─── DictService ─────────────────────────────────────────────────────────────────

class DictService {
  /** 字典列表的统一缓存 key，外部需要清缓存时通过此方法获取，避免命名分散 */
  static getCacheKey(dictKey: string, suffix?: string): string {
    // v2：条目结构精简（仅 id/name/value/description），与旧缓存不兼容
    return suffix ? `dict_items_v2_${dictKey}:${suffix}` : `dict_items_v2_${dictKey}`;
  }

  /** 计算指定字典的实际缓存 key（供需要精确清缓存的调用方使用） */
  resolveItemsCacheKey(dictKey: string, contextData?: ContextData): string {
    const dictConfig = DICTS.find((d) => d.key === dictKey);
    return dictConfig?.getCacheKey
      ? dictConfig.getCacheKey(contextData)
      : DictService.getCacheKey(dictKey);
  }

  /** 获取所有字典类型 */
  async getDictionaries(): Promise<DictCategory[]> {
    return DICTS;
  }

  /**
   * 仅读取缓存，不发起网络请求。
   * 返回 null 表示缓存未命中（需要发起请求）。
   */
  async getCachedItems(dictKey: string, contextData?: ContextData): Promise<DictItem[] | null> {
    const dictConfig = DICTS.find((d) => d.key === dictKey);
    const cacheKey = dictConfig?.getCacheKey
      ? dictConfig.getCacheKey(contextData)
      : DictService.getCacheKey(dictKey);
    return CacheManager.get<DictItem[]>(cacheKey);
  }

  /**
   * 获取指定字典下的所有选项（优先缓存，缓存未命中则发起请求）。
   * fetchItems 抛出异常时：不写缓存，直接抛出，由调用方决定如何展示错误。
   */
  async getDictionaryItems(dictKey: string, contextData?: ContextData): Promise<DictItem[]> {
    const dictConfig = DICTS.find((d) => d.key === dictKey);
    const ttl = dictConfig?.cacheTtl ?? DEFAULT_CACHE_TTL;
    const cacheKey = dictConfig?.getCacheKey
      ? dictConfig.getCacheKey(contextData)
      : DictService.getCacheKey(dictKey);

    let fetchError: Error | null = null;
    const result = await CacheManager.get<DictItem[]>(
      cacheKey,
      async () => {
        if (dictConfig?.fetchItems) {
          try {
            return await dictConfig.fetchItems(contextData);
          } catch (err) {
            fetchError = err as Error;
            throw err;
          }
        }
        try {
          const response = await http.get<ApiResponse<DictItem[]>>(
            `${PROXY_BASE_URL}/dictionaries`,
            { params: { categoryKey: dictKey } }
          );
          if (response && response.code === 0 && Array.isArray(response.data)) {
            // 只保留进上下文的必要字段：整条字典行会被 Base64 编码进每个 Alfred item 的 arg，
            // metadata/createdAt/sortOrder 等冗余字段会让调试日志体积膨胀数倍
            return response.data.map((item) => ({
              id: String(item.id ?? ''),
              name: (item['title'] as string | undefined) ?? (item.value as string | undefined) ?? '',
              value: String(item.value ?? ''),
              description: (item.description as string | undefined) ?? '',
            }));
          }
          return dictConfig?.fallbackItems ?? [];
        } catch {
          return dictConfig?.fallbackItems ?? [];
        }
      },
      ttl
    );
    if (fetchError) throw fetchError;
    return result ?? [];
  }
}

export { DictService };
export default new DictService();
