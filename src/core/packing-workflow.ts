import { meta } from './workspace'
import type { Role } from './types'
import {
  BATCH,
  DEFAULT_POLICY,
  PACKING_ROSTER,
  recommendLock,
  solvePlan,
  availableStock,
  type PackingPolicy,
  type PlanResult,
} from '../domain/packing'

/**
 * 15:30 垫片交接工作流状态（站点 localStorage 持久化）。
 *
 * 关键语义：
 * - 先锁定待签盒（locked），再由锁定集合生成交接单草稿（订单快照含演算结果）。
 * - 签发即按交接单明细扣减库存；扣减以 `deduct:<orderId>` 为幂等键并写台账，
 *   签发中途失败后的重试只会进入签发步骤，不会重复扣减。
 * - 库存定额或压缩/平动规则更新 -> 修订号 +1，所有未作废旧单一律作废；
 *   已扣减的旧单同步冲回台账，随后按新参数重算。
 */

const KEY = meta.slug + ':packing:v1'

export type PackingOrderStatus = 'draft' | 'signed' | 'voided'

export interface DeductionRecord {
  key: string
  orderId: string
  at: string
  kind: 'deduct' | 'reverse'
  qty2: number
  qty4: number
  note: string
}

export interface PackingOrder {
  id: string
  code: string
  batchLabel: string
  createdAt: string
  revision: number
  policySnapshot: PackingPolicy
  lockedBoxIds: string[]
  plan: PlanResult
  note: string
  status: PackingOrderStatus
  /** 扣减只发生一次；重试时凭此与台账幂等键跳过扣减 */
  deducted?: { n2: number; n4: number; at: string; key: string }
  issueFailed?: boolean
  signedAt?: string
  signerRole?: Role
  voidedAt?: string
  voidReason?: string
}

export interface PackingState {
  version: 1
  policy: PackingPolicy
  locked: string[]
  orders: PackingOrder[]
  ledger: DeductionRecord[]
  orderSeq: number
  simulateFailure: boolean
}

export interface ActionResult {
  ok: boolean
  message: string
}

function initialState(): PackingState {
  return {
    version: 1,
    policy: structuredClone(DEFAULT_POLICY),
    locked: [],
    orders: [],
    ledger: [],
    orderSeq: 0,
    simulateFailure: false,
  }
}

function normalize(raw: unknown): PackingState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const data = raw as Partial<PackingState>
  if (!data.policy || !Array.isArray(data.orders) || !Array.isArray(data.ledger) || !Array.isArray(data.locked)) {
    return undefined
  }
  const base = initialState()
  return {
    ...base,
    ...data,
    version: 1,
    policy: { ...base.policy, ...data.policy, stock: { ...base.policy.stock, ...(data.policy.stock ?? {}) } },
    orderSeq: typeof data.orderSeq === 'number' ? data.orderSeq : data.orders.length,
    simulateFailure: Boolean(data.simulateFailure),
  }
}

function readState(): PackingState | undefined {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return undefined
  }
}

function writeState(state: PackingState): string {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

const clampNumber = (value: unknown, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback
}

export function createPackingWorkflow() {
  let current: PackingState = readState() ?? initialState()
  const observers = new Set<() => void>()

  function commit(next: PackingState): ActionResult {
    const error = writeState(next)
    if (error) return { ok: false, message: error }
    current = next
    for (const refresh of observers) refresh()
    return { ok: true, message: '' }
  }

  function voidOrderInState(order: PackingOrder, reason: string, now: string): PackingOrder {
    const next: PackingOrder = { ...order, status: 'voided', voidedAt: now, voidReason: reason, issueFailed: false }
    return next
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => {
        observers.delete(refresh)
      }
    },

    setLocked(ids: string[], role: Role): ActionResult {
      if (role === 'reader') return { ok: false, message: '访客仅可查看，不能锁定待签盒。' }
      const valid = new Set(PACKING_ROSTER.map((box) => box.id))
      const locked = ids.filter((id) => valid.has(id))
      return commit({ ...current, locked })
    },

    toggleLock(id: string, role: Role): ActionResult {
      if (role === 'reader') return { ok: false, message: '访客仅可查看，不能锁定待签盒。' }
      const locked = current.locked.includes(id)
        ? current.locked.filter((item) => item !== id)
        : [...current.locked, id]
      return commit({ ...current, locked })
    },

    /** 按当前规则与库存给出优先级最高的可行锁定组合（默认即两只孤本 B+C） */
    applyRecommendation(role: Role): ActionResult {
      if (role === 'reader') return { ok: false, message: '访客仅可查看。' }
      const recommended = recommendLock(current.policy, current.ledger)
      if (!recommended.length) return { ok: false, message: '当前库存/规则下没有可合规交付的盒组，请先更新库存或规则。' }
      return commit({ ...current, locked: recommended })
    },

    setSimulateFailure(value: boolean): ActionResult {
      return commit({ ...current, simulateFailure: value })
    },

    /** 库存定额或压缩/平动规则更新：修订号 +1，旧交接单全部作废并冲回已扣垫片 */
    updatePolicy(input: {
      stock2?: number | string
      stock4?: number | string
      travelMax?: number | string
      rareCrushPct?: number | string
    }, role: Role): ActionResult {
      if (role === 'reader') return { ok: false, message: '访客仅可查看，不能更新库存或规则。' }
      const now = new Date().toISOString()
      const revision = current.policy.revision + 1
      // 先作废所有未作废旧单；已扣减的按台账冲回
      const extraLedger: DeductionRecord[] = []
      const orders = current.orders.map((order) => {
        if (order.status === 'voided') return order
        if (order.deducted && !current.ledger.some((entry) => entry.key === 'reverse:' + order.id)) {
          extraLedger.push({
            key: 'reverse:' + order.id + ':' + now,
            orderId: order.id,
            at: now,
            kind: 'reverse',
            qty2: order.deducted.n2,
            qty4: order.deducted.n4,
            note: '旧交接单因库存/规则更新作废，已领垫片冲回库房',
          })
        }
        return voidOrderInState(order, `库存或压缩规则已更新（修订 #${revision}），旧交接单作废，须按新参数重新演算。`, now)
      })
      const policy: PackingPolicy = {
        revision,
        stock: {
          2: Math.round(clampNumber(input.stock2, current.policy.stock[2], 0, 9999)),
          4: Math.round(clampNumber(input.stock4, current.policy.stock[4], 0, 9999)),
        },
        travelMax: clampNumber(input.travelMax, current.policy.travelMax, 0, 50),
        rareCrushRate: clampNumber(input.rareCrushPct, current.policy.rareCrushRate * 100, 0, 60) / 100,
        updatedAt: now,
      }
      return commit({ ...current, policy, orders, ledger: [...current.ledger, ...extraLedger] })
    },

    /** 手工作废某张交接单（同样冲回已扣垫片） */
    voidOrder(orderId: string, role: Role): ActionResult {
      if (role === 'reader') return { ok: false, message: '访客仅可查看。' }
      const order = current.orders.find((item) => item.id === orderId)
      if (!order) return { ok: false, message: '交接单不存在。' }
      if (order.status === 'voided') return { ok: true, message: '该交接单已是作废状态。' }
      const now = new Date().toISOString()
      const ledger = [...current.ledger]
      if (order.deducted && !ledger.some((entry) => entry.key === 'reverse:' + order.id)) {
        ledger.push({
          key: 'reverse:' + order.id + ':' + now,
          orderId,
          at: now,
          kind: 'reverse',
          qty2: order.deducted.n2,
          qty4: order.deducted.n4,
          note: '手工作废交接单，已领垫片冲回库房',
        })
      }
      const orders = current.orders.map((item) =>
        item.id === orderId ? voidOrderInState(item, '复核员手工作废，须重新锁定并生成交接单。', now) : item,
      )
      return commit({ ...current, orders, ledger })
    },

    /** 由当前锁定集合生成交接单草稿（演算快照，不扣库存） */
    generateOrder(note: string, role: Role): ActionResult & { orderId?: string } {
      if (role === 'reader') return { ok: false, message: '访客仅可查看，不能生成交接单。' }
      if (!current.locked.length) return { ok: false, message: '请先锁定待签盒。' }
      const plan = solvePlan(current.locked, current.policy, current.ledger)
      if (!plan.ok) return { ok: false, message: plan.issues.join('；') }
      const seq = current.orderSeq + 1
      const now = new Date().toISOString()
      const order: PackingOrder = {
        id: crypto.randomUUID(),
        code: `JJ-1208-1530-${String(seq).padStart(3, '0')}`,
        batchLabel: BATCH.label,
        createdAt: now,
        revision: current.policy.revision,
        policySnapshot: structuredClone(current.policy),
        lockedBoxIds: [...current.locked],
        plan,
        note: note.trim(),
        status: 'draft',
      }
      const result = commit({ ...current, orderSeq: seq, orders: [order, ...current.orders] })
      return result.ok ? { ok: true, message: '交接单已生成，请核对明细后签发。', orderId: order.id } : result
    },

    /**
     * 签发交接单并按单扣减垫片。
     * 幂等：同一 order 已有 deducted/台账扣减记录时，重试只完成签发，不再扣减。
     * simulateFailure 用于离线演练“签发失败 -> 重试”：扣减落账后、签发完成前失败。
     */
    issueOrder(
      orderId: string,
      options: { note: string; simulateFailure: boolean; role: Role },
    ): ActionResult {
      if (options.role !== 'reviewer') {
        return { ok: false, message: '请切换到复核员身份后签发交接单。' }
      }
      const order = current.orders.find((item) => item.id === orderId)
      if (!order) return { ok: false, message: '交接单不存在。' }
      if (order.status === 'voided') return { ok: false, message: '该交接单已作废，请重新演算生成新单。' }
      if (order.status === 'signed') return { ok: true, message: '该交接单已签发，无需重复操作。' }
      if (!options.note.trim()) return { ok: false, message: '请填写交接说明。' }

      let state: PackingState = current
      let nextOrder: PackingOrder = { ...order, note: options.note.trim() }

      // 1) 幂等扣减（仅首次签发执行）
      if (!order.deducted) {
        const available = availableStock(state.policy, state.ledger)
        const { n2, n4 } = order.plan.totals
        if (n2 > available[2] + 1e-9 || n4 > available[4] + 1e-9) {
          return {
            ok: false,
            message: `库存不足：本单需 2mm×${n2}、4mm×${n4}，当前可用 2mm×${available[2]}、4mm×${available[4]}。`,
          }
        }
        const now = new Date().toISOString()
        const key = `deduct:${order.id}`
        const deduction: DeductionRecord = {
          key,
          orderId: order.id,
          at: now,
          kind: 'deduct',
          qty2: -n2,
          qty4: -n4,
          note: `签发 ${order.code}，按交接单领用 2mm×${n2}、4mm×${n4}`,
        }
        nextOrder = { ...nextOrder, deducted: { n2, n4, at: now, key } }
        state = {
          ...state,
          ledger: [...state.ledger, deduction],
          orders: state.orders.map((item) => (item.id === order.id ? nextOrder : item)),
        }
        // 扣减先落账并持久化——即使随后签发失败，重试也不会重复扣减
        const deductedCommit = commit(state)
        if (!deductedCommit.ok) return deductedCommit
        current = state
      }

      // 2) 演练注入的签发失败（扣减已持久化）
      if (options.simulateFailure && !order.deducted) {
        const failed: PackingOrder = { ...nextOrder, issueFailed: true }
        const failedState: PackingState = {
          ...current,
          orders: current.orders.map((item) => (item.id === order.id ? failed : item)),
          simulateFailure: false,
        }
        commit(failedState)
        return {
          ok: false,
          message: '签发失败（演练注入：签发通道超时）。垫片已按交接单扣减并记入台账；请取消失败演练后重试签发，已领垫片不会重复扣减。',
        }
      }

      // 3) 完成签发
      const now = new Date().toISOString()
      const signed: PackingOrder = {
        ...nextOrder,
        status: 'signed',
        signedAt: now,
        signerRole: options.role,
        issueFailed: false,
      }
      const signedState: PackingState = {
        ...current,
        orders: current.orders.map((item) => (item.id === order.id ? signed : item)),
      }
      const result = commit(signedState)
      return result.ok ? { ok: true, message: `交接单 ${order.code} 已签发，垫片扣减已入账。` } : result
    },

    resetAll(): ActionResult {
      return commit(initialState())
    },
  }
}

export const packingWorkflow = createPackingWorkflow()
