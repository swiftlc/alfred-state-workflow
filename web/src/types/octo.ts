export interface OctoNode {
  name: string; ip: string; port: number
  swimlane?: string; version?: string; cell?: string
}

export interface OctoMethodItem {
  serviceName: string
  methodKey: string   // 完整签名如 "methodName(Type1,...):ReturnType"
  methodName: string  // 仅方法名
  paramTypes: string[]
  returnType: string
  schema: unknown     // API 返回的原始 schema（可为 null/object）
}

export interface ParsedInvokeResult {
  success:   boolean
  code:      number | null
  msg:       string | null
  traceId:   string
  returnStr: string
}

export const OCTO_BASE = 'https://octo.mws-test.sankuai.com/api/octo/v2/thriftcheck'

export function parseMethodSig(sig: string): { methodName: string; paramTypes: string[]; returnType: string } {
  const parenOpen  = sig.indexOf('(')
  if (parenOpen === -1) return { methodName: sig, paramTypes: [], returnType: '' }
  const parenClose = sig.lastIndexOf(')')
  const methodName = sig.slice(0, parenOpen)
  const paramsStr  = parenClose > parenOpen ? sig.slice(parenOpen + 1, parenClose) : ''
  const returnType = parenClose < sig.length - 1 ? sig.slice(parenClose + 2) : ''
  const paramTypes = paramsStr ? paramsStr.split(',').map(s => s.trim()).filter(Boolean) : []
  return { methodName, paramTypes, returnType }
}
