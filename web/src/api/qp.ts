const BASE = '/api/qp'

interface ApiResponse<T> { code: number; data: T; msg?: string }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      signal: controller.signal,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('请求超时，请稍后重试')
    throw new Error(`网络错误：${(e as Error).message}`)
  } finally {
    clearTimeout(timer)
  }
  const json = (await res.json().catch(() => null)) as ApiResponse<T> | null
  if (!json) throw new Error(`HTTP ${res.status}`)
  if (json.code !== 0) throw new Error(json.msg ?? `API error ${json.code}`)
  return json.data
}

const get = <T>(path: string) => request<T>('GET', path)
const post = <T>(path: string, body: unknown) => request<T>('POST', path, body)
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body)
const del = <T>(path: string) => request<T>('DELETE', path)

export type QpEnv = 'test' | 'stg' | 'prod'
export type QpStatus = 'active' | 'retired'

export interface QpAccount {
  id: string
  label: string
  username: string
  password: string
  env: QpEnv
  system: string
  tenantId: string | null
  accountId: string | null
  tenantName: string | null
  tenantRegistered: boolean
  tags: string[]
  note: string
  status: QpStatus
  pwdUpdatedAt: string | null
  lastUsedAt: string | null
  createdAt: string
}

export interface QpAccountInput {
  label?: string
  username?: string
  password?: string
  env?: QpEnv
  system?: string
  tenantId?: string | null
  accountId?: string | null
  tags?: string[]
  note?: string
  status?: QpStatus
}

export interface QpTenant {
  id: string
  tenantId: string
  name: string
  env: QpEnv
  note: string
  accountCount: number
  createdAt: string
}

export interface QpTenantInput {
  tenantId?: string
  name?: string
  env?: QpEnv
  note?: string
}

export const listAccounts = () => get<QpAccount[]>('/accounts')
export const createAccount = (body: QpAccountInput) => post<QpAccount>('/accounts', body)
export const updateAccount = (id: string, body: QpAccountInput) => put<QpAccount>(`/accounts/${id}`, body)
export const deleteAccount = (id: string) => del<null>(`/accounts/${id}`)
export const bulkAccounts = (ids: string[], patch: { env?: QpEnv; status?: QpStatus; addTags?: string[] }) =>
  post<{ affected: number }>('/accounts/bulk', { ids, patch })

export const listTenants = () => get<QpTenant[]>('/tenants')
export const createTenant = (body: QpTenantInput) => post<QpTenant>('/tenants', body)
export const updateTenant = (id: string, body: QpTenantInput) => put<QpTenant>(`/tenants/${id}`, body)
export const deleteTenant = (id: string) => del<{ affectedAccounts: number }>(`/tenants/${id}`)
