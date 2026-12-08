import { seedRecords } from './records'
import type { Role } from '../core/types'

/**
 * 15:30 装箱台批次：垫片配给与交接演算。
 *
 * 口径（与 src/domain/analysis.ts 的复核公式一致）：
 *   每轴原始间隙 G = 盒内净尺寸 inside - 托夹外廓 load
 *   两面垫层原厚合计 S = 该轴近/远两面所领垫片的原厚之和
 *   封盒余隙 c = G - S：c > 0 为轴向自由平动总量；c < 0 为封盒所需压缩量
 * 本批两面垫层即新领的 2mm/4mm 垫片；上午演练记录里的 near/far 旧垫层
 * 属于常规试合口径，不重复计入本批领用。
 *
 * 配层规则：怕压孤本每面垫两层（每轴两面共 4 片），普通盒每面一层（每轴共 2 片）。
 * 硬约束：三轴平动 c <= travelMax(4mm)；孤本压缩 crush <= rareCrushRate(10%) * S；
 * 同一规格累计领用不得超过库存。
 */

export type ShimSpec = 2 | 4
export type BoxClass = 'rare' | 'ordinary'
export type AxisName = '长' | '宽' | '高'
export type SideName = '近侧' | '远侧'

export interface PackingAxisInput {
  axis: AxisName
  inside: number
  load: number
}

export interface PackingBox {
  id: string
  recordGroup: string
  name: string
  book: string
  cls: BoxClass
  clsLabel: string
  batchNote: string
  axes: PackingAxisInput[]
}

export interface PackingPolicy {
  revision: number
  /** 库房台账库存（定额），领用扣减与退回走 ledger，可用量另算 */
  stock: Record<ShimSpec, number>
  /** 三轴最多允许平动 mm */
  travelMax: number
  /** 怕压孤本压缩量占两面垫片原厚合计的上限（小数，0.10 = 一成） */
  rareCrushRate: number
  updatedAt: string
}

export interface FaceAllocation {
  side: SideName
  /** 该面由外向内各层垫片的厚度（mm），长度等于每面层数 */
  specs: ShimSpec[]
}

export interface AxisPlanRow {
  boxId: string
  boxName: string
  book: string
  cls: BoxClass
  axis: AxisName
  inside: number
  load: number
  /** G = inside - load */
  gap: number
  layersPerFace: number
  piecesPerAxis: number
  faces: FaceAllocation[]
  n2: number
  n4: number
  /** S：两面垫片原厚合计 */
  shimThickness: number
  /** c = G - S */
  clearance: number
  /** 平动余隙 = max(0, c) */
  travel: number
  /** 压缩量 = max(0, -c) */
  crush: number
  /** 孤本压缩上限 = rareCrushRate * S */
  crushBudget: number
  travelLimit: number
  crushRate: number
  compliant: boolean
  issues: string[]
}

export interface BoxPlanSummary {
  id: string
  name: string
  book: string
  cls: BoxClass
  clsLabel: string
  n2: number
  n4: number
  pieces: number
  maxTravel: number
  maxCrush: number
  compliant: boolean
}

export interface PlanTotals {
  n2: number
  n4: number
  pieces: number
}

export interface PlanResult {
  ok: boolean
  objective: string
  rows: AxisPlanRow[]
  boxes: BoxPlanSummary[]
  totals: PlanTotals
  /** 演算时的当前可用库存（台账库存 + 流水净额） */
  available: Record<ShimSpec, number>
  remaining: Record<ShimSpec, number>
  issues: string[]
}

export const BATCH = {
  id: '20261208-1530',
  label: '2026-12-08 15:30 装箱台取盒批次',
  plannedAt: '2026-12-08T15:30:00+08:00',
  window: '三点半装箱台',
}

export const LAYERS_PER_FACE: Record<BoxClass, number> = { rare: 2, ordinary: 1 }
export const DEFAULT_STOCK: Record<ShimSpec, number> = { 2: 20, 4: 8 }
export const DEFAULT_TRAVEL_MAX = 4
export const DEFAULT_RARE_CRUSH_RATE = 0.1

export const DEFAULT_POLICY: PackingPolicy = {
  revision: 1,
  stock: { ...DEFAULT_STOCK },
  travelMax: DEFAULT_TRAVEL_MAX,
  rareCrushRate: DEFAULT_RARE_CRUSH_RATE,
  updatedAt: BATCH.plannedAt,
}

const AXIS_ORDER: AxisName[] = ['长', '宽', '高']

function axesFromSeedGroup(group: string): PackingAxisInput[] {
  return seedRecords
    .filter((item) => item.group === group)
    .sort((a, b) => AXIS_ORDER.indexOf(a.values.axis as AxisName) - AXIS_ORDER.indexOf(b.values.axis as AxisName))
    .map((item) => ({
      axis: item.values.axis as AxisName,
      inside: Number(item.values.inside),
      load: Number(item.values.load),
    }))
}

/**
 * 15:30 批次四只周转盒。
 * A/B/C 的盒内净尺寸与托夹外廓直接取自「三轴尺寸记录」的实测数据（单一数据源）；
 * D 为装箱台补测的第四只普通盒。
 * 两只怕压孤本判定：在 4mm 平动限与 2/4mm 垫片、普通盒每面一层（每轴最多 2 片、
 * 最大原厚 8mm）下，B 宽轴 G=16、C 高轴 G=13 仍会超过 4mm 平动；只有按孤本
 * 每面两层（每轴 4 片、最大原厚 16mm）才能合规，故 B、C 即本批两只孤本。
 */
export const PACKING_ROSTER: PackingBox[] = [
  {
    id: 'A',
    recordGroup: '竹纸册盒',
    name: '竹纸册周转盒',
    book: '竹纸册',
    cls: 'ordinary',
    clsLabel: '普通盒·每面一层',
    batchNote: '09:10 已抄录；三轴原始间隙 12/8/8mm，单层垫片即可满足 4mm 平动限。',
    axes: axesFromSeedGroup('竹纸册盒'),
  },
  {
    id: 'B',
    recordGroup: '线装图录盒',
    name: '线装图录周转盒',
    book: '线装图录',
    cls: 'rare',
    clsLabel: '怕压孤本·每面两层',
    batchNote: '宽轴 G=16mm，普通单层最大填 8mm 仍余 8mm 平动，必须按孤本双层配垫。',
    axes: axesFromSeedGroup('线装图录盒'),
  },
  {
    id: 'C',
    recordGroup: '函套样册盒',
    name: '函套样册周转盒',
    book: '函套样册',
    cls: 'rare',
    clsLabel: '怕压孤本·每面两层',
    batchNote: '高轴 G=13mm，普通单层最大填 8mm 仍余 5mm；长轴 G=8 受一成压缩限约束。',
    axes: axesFromSeedGroup('函套样册盒'),
  },
  {
    id: 'D',
    recordGroup: '旧藏方志盒',
    name: '旧藏方志周转盒',
    book: '旧藏方志',
    cls: 'ordinary',
    clsLabel: '普通盒·每面一层',
    batchNote: '15:30 装箱台补测登记的第四只周转盒：长/宽/高净间隙 12/9/12mm，配对固定。',
    axes: [
      { axis: '长', inside: 330, load: 318 },
      { axis: '宽', inside: 250, load: 241 },
      { axis: '高', inside: 88, load: 76 },
    ],
  },
]

export function rosterById(id: string): PackingBox | undefined {
  return PACKING_ROSTER.find((box) => box.id === id)
}

/** 台账可用库存 = 定额库存 + 流水净额（扣减为负、退回为正） */
export type LedgerLike = Array<{ qty2?: number; qty4?: number }>
export function availableStock(policy: PackingPolicy, ledger: LedgerLike = []): Record<ShimSpec, number> {
  const net2 = ledger.reduce((sum, entry) => sum + (entry.qty2 ?? 0), 0)
  const net4 = ledger.reduce((sum, entry) => sum + (entry.qty4 ?? 0), 0)
  return { 2: policy.stock[2] + net2, 4: policy.stock[4] + net4 }
}

interface AxisOption {
  n2: number
  n4: number
  specs: ShimSpec[]
  shimThickness: number
  clearance: number
  travel: number
  crush: number
  crushBudget: number
}

function axisOptions(box: PackingBox, axis: PackingAxisInput, policy: PackingPolicy): AxisOption[] {
  const gap = axis.inside - axis.load
  const layersPerFace = LAYERS_PER_FACE[box.cls]
  const piecesPerAxis = layersPerFace * 2
  const options: AxisOption[] = []
  for (let n4 = 0; n4 <= piecesPerAxis; n4 += 1) {
    const n2 = piecesPerAxis - n4
    const specs: ShimSpec[] = [...Array<ShimSpec>(n2).fill(2), ...Array<ShimSpec>(n4).fill(4)]
    const shimThickness = 2 * n2 + 4 * n4
    const clearance = gap - shimThickness
    const travel = Math.max(0, clearance)
    const crush = Math.max(0, -clearance)
    const crushBudget = policy.rareCrushRate * shimThickness
    const travelOk = clearance <= policy.travelMax + 1e-9
    const crushOk = box.cls !== 'rare' || crush <= crushBudget + 1e-9
    if (travelOk && crushOk) {
      options.push({ n2, n4, specs, shimThickness, clearance, travel, crush, crushBudget })
    }
  }
  // 规范优先：垫片原厚最小（薄垫优先、少用 4mm），其次压缩量最小
  options.sort((a, b) => a.shimThickness - b.shimThickness || a.crush - b.crush || a.n4 - b.n4)
  return options
}

/** 把一行的垫片规格分配到近/远两面：升序切分，较厚片落在远侧（与实测备注一致） */
export function distributeFaces(specs: ShimSpec[], layersPerFace: number): FaceAllocation[] {
  const sorted = [...specs].sort((a, b) => a - b)
  return [
    { side: '近侧', specs: sorted.slice(0, layersPerFace) },
    { side: '远侧', specs: sorted.slice(layersPerFace) },
  ]
}

interface Node {
  box: PackingBox
  axis: PackingAxisInput
  gap: number
  layersPerFace: number
  options: AxisOption[]
}

interface Partial {
  n2: number
  n4: number
  crushSum: number
  sSum: number
  /** 各轴 n4 选择序列（按演算顺序），用于同分时确定性取早轴少用厚片 */
  vector: number[]
  picked: Array<{ node: Node; option: AxisOption }>
}

/**
 * 对锁定盒集合求全局最优配垫。
 * 目标字典序：① 4mm 片总数最少（厚料稀缺）→ ② 压缩量合计最小 →
 * ③ 垫片原厚合计最小（最省料）→ ④ 各轴 n4 向量字典序最小（确定性）。
 * 硬约束：每轴可行 + 合计 n2/n4 不超过当前可用库存。
 */
export function solvePlan(lockedIds: Iterable<string>, policy: PackingPolicy, ledger: LedgerLike = []): PlanResult {
  const locked = new Set(lockedIds)
  const selected = PACKING_ROSTER.filter((box) => locked.has(box.id))
  const available = availableStock(policy, ledger)
  const issues: string[] = []

  if (!selected.length) {
    return {
      ok: false,
      objective: '薄垫优先、少用 4mm、压缩最小',
      rows: [],
      boxes: [],
      totals: { n2: 0, n4: 0, pieces: 0 },
      available,
      remaining: { ...available },
      issues: ['尚未锁定待签盒。'],
    }
  }

  const nodes: Node[] = selected.flatMap((box) =>
    box.axes.map((axis) => ({
      box,
      axis,
      gap: axis.inside - axis.load,
      layersPerFace: LAYERS_PER_FACE[box.cls],
      options: axisOptions(box, axis, policy),
    })),
  )

  for (const node of nodes) {
    if (!node.options.length) {
      issues.push(
        `${node.box.name}·${node.axis.axis}轴 G=${node.gap}mm：在平动限 ${policy.travelMax}mm` +
          (node.box.cls === 'rare' ? `、孤本压缩限 ${(policy.rareCrushRate * 100).toFixed(0)}%` : '') +
          ' 下，按规定层数无合规配法。',
      )
    }
  }

  // DP：按 (n2,n4) 归并，同一用量键保留 (压缩合计, 原厚合计, n4向量) 最优的部分解
  let dp = new Map<string, Partial>()
  dp.set('', { n2: 0, n4: 0, crushSum: 0, sSum: 0, vector: [], picked: [] })
  for (const node of nodes) {
    const next = new Map<string, Partial>()
    for (const partial of dp.values()) {
      for (const option of node.options) {
        const n2 = partial.n2 + option.n2
        const n4 = partial.n4 + option.n4
        const key = `${n2}:${n4}`
        const candidate: Partial = {
          n2,
          n4,
          crushSum: partial.crushSum + option.crush,
          sSum: partial.sSum + option.shimThickness,
          vector: [...partial.vector, option.n4],
          picked: [...partial.picked, { node, option }],
        }
        const existing = next.get(key)
        if (!existing || partialBetter(candidate, existing)) next.set(key, candidate)
      }
    }
    dp = next
  }

  let best: Partial | undefined
  for (const partial of dp.values()) {
    if (partial.n2 > available[2] + 1e-9 || partial.n4 > available[4] + 1e-9) continue
    if (!best || partialBetter(partial, best)) best = partial
  }

  if (!best) {
    const mandatedPieces = selected.reduce(
      (sum, box) => sum + box.axes.length * LAYERS_PER_FACE[box.cls] * 2,
      0,
    )
    const stockPieces = available[2] + available[4]
    if (mandatedPieces > stockPieces + 1e-9) {
      issues.push(
        `锁定 ${selected.length} 只盒按层规共需 ${mandatedPieces} 片垫片，` +
          `当前可用库存仅 ${stockPieces} 片（2mm ${available[2]}、4mm ${available[4]}），片数不足。`,
      )
    }
    if (!issues.length) issues.push('现有库存规格下无法同时满足各轴平动与压缩约束。')
    return {
      ok: false,
      objective: '薄垫优先、少用 4mm、压缩最小',
      rows: [],
      boxes: [],
      totals: { n2: 0, n4: 0, pieces: 0 },
      available,
      remaining: { ...available },
      issues,
    }
  }

  const rows: AxisPlanRow[] = best.picked.map(({ node, option }) => {
    const issuesList: string[] = []
    if (option.clearance > policy.travelMax + 1e-9) issuesList.push('平动超 4mm')
    if (node.box.cls === 'rare' && option.crush > option.crushBudget + 1e-9) issuesList.push('压缩超一成')
    return {
      boxId: node.box.id,
      boxName: node.box.name,
      book: node.box.book,
      cls: node.box.cls,
      axis: node.axis.axis,
      inside: node.axis.inside,
      load: node.axis.load,
      gap: node.gap,
      layersPerFace: node.layersPerFace,
      piecesPerAxis: node.layersPerFace * 2,
      faces: distributeFaces(option.specs, node.layersPerFace),
      n2: option.n2,
      n4: option.n4,
      shimThickness: option.shimThickness,
      clearance: option.clearance,
      travel: option.travel,
      crush: option.crush,
      crushBudget: option.crushBudget,
      travelLimit: policy.travelMax,
      crushRate: policy.rareCrushRate,
      compliant: issuesList.length === 0,
      issues: issuesList,
    }
  })

  const boxes: BoxPlanSummary[] = selected.map((box) => {
    const boxRows = rows.filter((row) => row.boxId === box.id)
    const n2 = boxRows.reduce((sum, row) => sum + row.n2, 0)
    const n4 = boxRows.reduce((sum, row) => sum + row.n4, 0)
    return {
      id: box.id,
      name: box.name,
      book: box.book,
      cls: box.cls,
      clsLabel: box.clsLabel,
      n2,
      n4,
      pieces: n2 + n4,
      maxTravel: Math.max(...boxRows.map((row) => row.travel)),
      maxCrush: Math.max(...boxRows.map((row) => row.crush)),
      compliant: boxRows.every((row) => row.compliant),
    }
  })

  const totals: PlanTotals = { n2: best.n2, n4: best.n4, pieces: best.n2 + best.n4 }
  return {
    ok: true,
    objective: '字典序：4mm 片数最少 → 压缩合计最小 → 原厚合计最小 → 轴序确定性',
    rows,
    boxes,
    totals,
    available,
    remaining: { 2: available[2] - totals.n2, 4: available[4] - totals.n4 },
    issues,
  }
}

function vectorKey(vector: number[]): string {
  return vector.join(',')
}

function partialBetter(candidate: Partial, current: Partial): boolean {
  if (candidate.n4 !== current.n4) return candidate.n4 < current.n4
  if (candidate.crushSum !== current.crushSum) return candidate.crushSum < current.crushSum
  if (candidate.sSum !== current.sSum) return candidate.sSum < current.sSum
  return vectorKey(candidate.vector) < vectorKey(current.vector)
}

export interface SubsetScore {
  ids: string[]
  rareCount: number
  boxCount: number
  plan: PlanResult
}

/** 枚举全部锁定子集，按业务优先级给出建议：先保两只孤本，再追求盒数 */
export function recommendLock(policy: PackingPolicy, ledger: LedgerLike = []): string[] {
  const scores: SubsetScore[] = []
  const ids = PACKING_ROSTER.map((box) => box.id)
  for (let mask = 1; mask < 1 << ids.length; mask += 1) {
    const subset = ids.filter((_, index) => mask & (1 << index))
    const plan = solvePlan(subset, policy, ledger)
    if (!plan.ok) continue
    scores.push({
      ids: subset,
      rareCount: PACKING_ROSTER.filter((box) => subset.includes(box.id) && box.cls === 'rare').length,
      boxCount: subset.length,
      plan,
    })
  }
  scores.sort((a, b) => b.rareCount - a.rareCount || b.boxCount - a.boxCount ||
    a.plan.totals.n4 - b.plan.totals.n4 || a.ids.join('').localeCompare(b.ids.join('')))
  return scores[0]?.ids ?? []
}

/** 决策对照：列出关键取舍方案（供交接单记录） */
export function decisionAlternatives(policy: PackingPolicy, ledger: LedgerLike = []) {
  const describe = (ids: string[]) => {
    const plan = solvePlan(ids, policy, ledger)
    return {
      ids,
      label: ids.map((id) => rosterById(id)?.name ?? id).join(' + '),
      rareCount: PACKING_ROSTER.filter((box) => ids.includes(box.id) && box.cls === 'rare').length,
      boxCount: ids.length,
      feasible: plan.ok,
      totals: plan.totals,
      remaining: plan.remaining,
      issues: plan.issues,
    }
  }
  return {
    recommended: describe(recommendLock(policy, ledger)),
    rarePairOnly: describe(['B', 'C']),
    maxCount: describe(['C', 'A', 'D']),
    rarePlusOneOrdinary: describe(['B', 'C', 'A']),
    allFour: describe(['A', 'B', 'C', 'D']),
    rareBOption: describe(['B', 'A', 'D']),
  }
}

export function roleCanWrite(role: Role): boolean {
  return role !== 'reader'
}
