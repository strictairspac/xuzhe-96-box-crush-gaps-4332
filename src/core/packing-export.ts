import { BATCH } from '../domain/packing'
import type { PackingOrder, PackingState } from './packing-workflow'

/** 组装交接单凭证对象（可导出 JSON，也可作为存档事实） */
export function buildPackingHandoffDocument(order: PackingOrder, state: PackingState) {
  const rareBoxes = order.plan.boxes.filter((box) => box.cls === 'rare').map((box) => box.id)
  const ordinaryBoxes = order.plan.boxes.filter((box) => box.cls === 'ordinary').map((box) => box.id)
  return {
    document: '夹函书室·15:30 装箱台垫片交接单',
    brand: '夹函书室',
    batch: BATCH,
    code: order.code,
    status: order.status,
    createdAt: order.createdAt,
    signedAt: order.signedAt ?? null,
    signerRole: order.signerRole ?? null,
    note: order.note,
    revision: order.revision,
    policy: order.policySnapshot,
    currentPolicyRevision: state.policy.revision,
    stale: order.revision !== state.policy.revision || order.status === 'voided',
    decision: {
      lockedBoxIds: order.lockedBoxIds,
      rareBoxes,
      ordinaryBoxes,
      priority: '两只怕压孤本尽量都交；在库存与规则硬约束下取可行且优先孤本的盒组',
      objective: order.plan.objective,
    },
    inventory: {
      declaredStock: state.policy.stock,
      ledger: state.ledger,
    },
    requisition: {
      n2: order.plan.totals.n2,
      n4: order.plan.totals.n4,
      pieces: order.plan.totals.pieces,
      deducted: order.deducted ?? null,
    },
    compliance: {
      allAxesTravelWithinLimit: order.plan.rows.every((row) => row.travel <= row.travelLimit + 1e-9),
      allRareCrushWithinTenPercent: order.plan.rows
        .filter((row) => row.cls === 'rare')
        .every((row) => row.crush <= row.crushBudget + 1e-9),
      stockRespected:
        order.plan.totals.n2 <= order.policySnapshot.stock[2] + 1e-9 &&
        order.plan.totals.n4 <= order.policySnapshot.stock[4] + 1e-9,
      rows: order.plan.rows.map((row) => ({
        boxId: row.boxId,
        boxName: row.boxName,
        book: row.book,
        cls: row.cls,
        axis: row.axis,
        inside: row.inside,
        load: row.load,
        gap: row.gap,
        layersPerFace: row.layersPerFace,
        nearFace: row.faces[0]?.specs ?? [],
        farFace: row.faces[1]?.specs ?? [],
        shimThickness: row.shimThickness,
        clearance: row.clearance,
        travel: row.travel,
        crush: row.crush,
        crushBudget: Number(row.crushBudget.toFixed(3)),
        compliant: row.compliant,
      })),
      boxes: order.plan.boxes,
    },
    workflowGuardrails: {
      lockBeforeRequisition: true,
      deductionIdempotencyKey: order.deducted?.key ?? null,
      retryDoesNotRededuct: true,
      policyUpdateVoidsOldOrders: true,
    },
    caveat: '按平直、刚性盒壁估算，装箱前仍需现场试合；如现场试合偏差，以复核页更新参数后作废重算的新单为准。',
  }
}

export function downloadPackingHandoff(order: PackingOrder, state: PackingState) {
  const text = JSON.stringify(buildPackingHandoffDocument(order, state), null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: `packing-handoff-${order.code}.json`,
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
