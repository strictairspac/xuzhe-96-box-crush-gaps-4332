<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SectionHead from '../components/SectionHead.vue'
import PackingReviewTable from '../components/PackingReviewTable.vue'
import { useWorkspace } from '../store'
import { usePacking, packingWorkflow } from '../packing-store'
import {
  BATCH,
  PACKING_ROSTER,
  decisionAlternatives,
  recommendLock,
  solvePlan,
  availableStock,
  type PackingPolicy,
  type PlanResult,
} from '../domain/packing'
import type { PackingOrder } from '../core/packing-workflow'
import { downloadPackingHandoff } from '../core/packing-export'

const app = useWorkspace()
const pack = usePacking()
const role = computed(() => app.state.role)
const isReviewer = computed(() => role.value === 'reviewer')
const canWrite = computed(() => role.value !== 'reader')

const feedback = ref('')
const notice = ref('')
const policyMsg = ref('')
function flash(result: { ok: boolean; message: string }) {
  if (result.ok) {
    notice.value = result.message
    feedback.value = ''
  } else {
    feedback.value = result.message
    notice.value = ''
  }
}

const state = computed(() => pack.state)
const policy = computed<PackingPolicy>(() => state.value.policy)
const available = computed(() => availableStock(policy.value, state.value.ledger))

/** 当前锁定集合的实时演算（按台账可用库存；签发扣减后会如实反映余量） */
const preview = computed(() => solvePlan(state.value.locked, policy.value, state.value.ledger))
/** 批次建议方案：按库房定额库存与当前规则演算（决策对照口径，不受本会话扣减流水影响） */
const recommendedIds = computed(() => recommendLock(policy.value))
const recommendedPlan = computed(() => solvePlan(recommendedIds.value, policy.value))
/** 复核表优先展示选中交接单的快照明细；无单时展示当前锁定实时演算；未锁定展示建议 */
const tablePlan = computed<PlanResult>(() => {
  if (order.value) return order.value.plan
  if (state.value.locked.length) return preview.value
  return recommendedPlan.value
})
const tableSource = computed(() => {
  if (order.value) {
    const statusLabel = { draft: '待签发', signed: '已签发', voided: '已作废' }[order.value.status]
    return `交接单 ${order.value.code} 逐轴明细快照 · ${statusLabel} · 规则 r${order.value.revision}`
  }
  return state.value.locked.length ? '当前锁定实时演算' : '建议方案预览（未锁定）'
})
const tableTone = computed(() => (tablePlan.value.ok ? 'good' : 'warn'))
/** 取舍对照按批次定额库存与当前规则评估 */
const alternatives = computed(() => decisionAlternatives(policy.value))
const alphaBadge = computed(() => {
  const current = order.value
  if (current && current.lockedBoxIds.join('') === 'BC' && current.status !== 'voided') {
    return { tone: 'good' as const, text: current.status === 'signed' ? '本单已签发' : '采用中' }
  }
  return alternatives.value.rarePairOnly.feasible
    ? { tone: 'good' as const, text: '建议采用' }
    : { tone: 'warn' as const, text: '定额不足' }
})
const betaBadge = computed(() =>
  alternatives.value.maxCount.feasible
    ? { tone: 'neutral' as const, text: '备选' }
    : { tone: 'warn' as const, text: '不可行' },
)

function boxLocked(id: string) {
  return state.value.locked.includes(id)
}
function lockPlanFor(id: string) {
  // 优先展示选中交接单快照里该盒的轴计划；无单据时用当前锁定的实时演算
  const selected = order.value
  if (selected && selected.plan.ok && selected.lockedBoxIds.includes(id)) {
    return selected.plan.rows.filter((row) => row.boxId === id)
  }
  return preview.value.rows.filter((row) => row.boxId === id)
}
function toggleLock(id: string) {
  flash(packingWorkflow.toggleLock(id, role.value))
}
function applyRecommendation() {
  flash(packingWorkflow.applyRecommendation(role.value))
}
function clearLocks() {
  flash(packingWorkflow.setLocked([], role.value))
}

/* 规则 / 库存表单 */
const stock2 = ref(policy.value.stock[2])
const stock4 = ref(policy.value.stock[4])
const travelMax = ref(policy.value.travelMax)
const rareCrushPct = ref(Math.round(policy.value.rareCrushRate * 100))
function syncPolicyForm() {
  stock2.value = state.value.policy.stock[2]
  stock4.value = state.value.policy.stock[4]
  travelMax.value = state.value.policy.travelMax
  rareCrushPct.value = Math.round(state.value.policy.rareCrushRate * 100)
}
watch(() => state.value.policy.revision, syncPolicyForm)
function updatePolicy() {
  const result = packingWorkflow.updatePolicy(
    { stock2: stock2.value, stock4: stock4.value, travelMax: travelMax.value, rareCrushPct: rareCrushPct.value },
    role.value,
  )
  policyMsg.value = result.ok
    ? `已更新至规则修订 #${state.value.policy.revision}：所有旧交接单已作废${state.value.ledger.some(e => e.kind === 'reverse') ? '，已扣垫片已冲回台账' : ''}，请重新锁定并演算。`
    : result.message
  if (result.ok) syncPolicyForm()
}

/* 交接单 */
const DEFAULT_NOTE = '15:30 装箱台取 B 线装图录盒、C 函套样册盒两只怕压孤本；按交接单明细领用 2mm×20、4mm×4，三轴平动均不超过 4mm，孤本压缩量为 0。装箱前现场试合。'
const note = ref(DEFAULT_NOTE)
const selectedOrderId = ref('')
const order = computed<PackingOrder | undefined>(
  () => state.value.orders.find((item) => item.id === selectedOrderId.value) ?? state.value.orders[0],
)
watch(() => state.value.orders[0]?.id, (id) => {
  if (id && !selectedOrderId.value) selectedOrderId.value = id
})
function chooseOrder(id: string) {
  selectedOrderId.value = id
  const target = state.value.orders.find((item) => item.id === id)
  note.value = target?.note || DEFAULT_NOTE
  feedback.value = ''
  notice.value = ''
}
function generateOrder() {
  const result = packingWorkflow.generateOrder(note.value, role.value)
  flash(result)
  if (result.orderId) {
    selectedOrderId.value = result.orderId
    note.value = note.value || DEFAULT_NOTE
  }
}
function issueOrder() {
  if (!order.value) return
  flash(packingWorkflow.issueOrder(order.value.id, {
    note: note.value,
    simulateFailure: state.value.simulateFailure,
    role: role.value,
  }))
}
function voidSelected() {
  if (order.value) flash(packingWorkflow.voidOrder(order.value.id, role.value))
}
function exportSelected() {
  if (order.value) downloadPackingHandoff(order.value, state.value)
}
function toggleFailure(event: Event) {
  packingWorkflow.setSimulateFailure((event.target as HTMLInputElement).checked)
}
function resetDemo() {
  if (window.confirm('确定清空本机浏览器中的垫片交接演示状态（锁定、交接单与台账）？')) {
    packingWorkflow.resetAll()
    selectedOrderId.value = ''
    note.value = DEFAULT_NOTE
    syncPolicyForm()
    feedback.value = ''
    notice.value = ''
    policyMsg.value = ''
  }
}
function fmtTime(value?: string) {
  return value ? new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value)) : '—'
}
const issueLabel = computed(() => {
  if (!order.value) return '签发交接单'
  if (order.value.status === 'signed') return '已签发'
  if (order.value.deducted) return '重试签发（已领垫片不重复扣减）'
  return '签发交接单并按单领用垫片'
})
</script>

<template>
  <main class="packing-page">
    <SectionHead :title="'垫片复核与交接'" :hint="BATCH.label + '。先锁定待签盒，复核每盒每轴垫片、平动余隙与压缩量，再生成并签发交接单。'">
      <AppButton class="reset-btn" secondary @click="resetDemo">重置演示状态</AppButton>
    </SectionHead>

    <section class="panel batch-banner" data-testid="batch-banner">
      <div class="banner-main">
        <span class="banner-kicker">{{ BATCH.window }} · {{ BATCH.id }}</span>
        <h2>四只周转盒 · 两只怕压孤本 · 库存 2mm×20 / 4mm×8</h2>
        <p>盒内净尺寸与托夹外廓已量好，盒夹配对固定不再调整。规则：孤本每面垫两层，普通盒每面一层；三轴平动 ≤ {{ policy.travelMax }}mm；孤本压缩 ≤ 原厚 {{ Math.round(policy.rareCrushRate * 100) }}%；同规格领用不得超过库存。</p>
      </div>
      <div class="banner-stock">
        <div class="stock-chip" data-testid="stock-2">
          <small>2mm 可用</small><strong>{{ available[2] }}</strong><span>定额 {{ policy.stock[2] }}</span>
        </div>
        <div class="stock-chip" data-testid="stock-4">
          <small>4mm 可用</small><strong>{{ available[4] }}</strong><span>定额 {{ policy.stock[4] }}</span>
        </div>
        <div class="stock-chip rev">
          <small>规则修订</small><strong>#{{ policy.revision }}</strong><span>更新即作废旧单</span>
        </div>
      </div>
    </section>

    <div class="packing-grid">
      <div class="control-stack">
        <!-- ① 锁定待签盒 -->
        <section class="panel" data-testid="lock-panel">
          <div class="actions panel-title-row">
            <h2>① 锁定待签盒</h2>
            <StatusPill :tone="state.locked.length ? 'good' : 'neutral'">已锁 {{ state.locked.length }} / 4 盒</StatusPill>
          </div>
          <p class="panel-hint">锁定范围就是交接单的演算范围；锁定后右侧列出每盒每轴配垫明细。</p>
          <div class="roster-list">
            <label v-for="box in PACKING_ROSTER" :key="box.id" class="roster-card"
              :class="{ locked: boxLocked(box.id), 'is-rare': box.cls === 'rare' }"
              :data-testid="`lock-box-${box.id}`">
              <input type="checkbox" :checked="boxLocked(box.id)" :disabled="!canWrite"
                :aria-label="`锁定 ${box.name}`" @change="toggleLock(box.id)" />
              <div class="roster-info">
                <div class="roster-head">
                  <span class="box-id">{{ box.id }}</span>
                  <strong>{{ box.name }}</strong>
                  <StatusPill :tone="box.cls === 'rare' ? 'warn' : 'neutral'">{{ box.clsLabel }}</StatusPill>
                </div>
                <small>{{ box.book }} · 三轴 G：{{ box.axes.map(a => a.inside - a.load).join(' / ') }} mm</small>
                <small class="roster-note">{{ box.batchNote }}</small>
                <div v-if="boxLocked(box.id) && lockPlanFor(box.id)" class="roster-plan">
                  <span v-for="row in lockPlanFor(box.id)" :key="row.axis" class="mini-axis"
                    :class="{ bad: !row.compliant }">
                    {{ row.axis }}：2×{{ row.n2 }}、4×{{ row.n4 }}，余隙 {{ row.travel }}，压缩 {{ row.crush }}
                  </span>
                </div>
              </div>
            </label>
          </div>
          <div class="actions action-row">
            <AppButton primary :disabled="!canWrite" data-testid="lock-recommend" @click="applyRecommendation">
              采用建议：锁定{{ recommendedIds.join(' + ') || '—' }}
            </AppButton>
            <AppButton secondary :disabled="!canWrite || !state.locked.length" @click="clearLocks">清空锁定</AppButton>
          </div>
          <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>
        </section>

        <!-- 规则与库存更新 -->
        <section class="panel" data-testid="policy-panel">
          <h2>库存 / 压缩规则更新</h2>
          <p class="panel-hint">修改后提交会生成新修订号，并把所有旧交接单标记作废、冲回已扣垫片，须重新锁定演算。</p>
          <div class="policy-form">
            <label class="field"><span>2mm 垫片库存定额<small>片</small></span>
              <input v-model.number="stock2" type="number" min="0" max="9999" step="1" data-testid="policy-stock2" /></label>
            <label class="field"><span>4mm 垫片库存定额<small>片</small></span>
              <input v-model.number="stock4" type="number" min="0" max="9999" step="1" data-testid="policy-stock4" /></label>
            <label class="field"><span>三轴平动上限<small>mm</small></span>
              <input v-model.number="travelMax" type="number" min="0" max="50" step="0.1" data-testid="policy-travel" /></label>
            <label class="field"><span>孤本压缩率上限<small>%</small></span>
              <input v-model.number="rareCrushPct" type="number" min="0" max="60" step="1" data-testid="policy-crush" /></label>
          </div>
          <div class="actions action-row">
            <AppButton secondary :disabled="!canWrite" data-testid="policy-update" @click="updatePolicy">更新并作废旧单、重算</AppButton>
          </div>
          <p v-if="policyMsg" class="notice" role="status">{{ policyMsg }}</p>
        </section>

        <!-- 交接单 -->
        <section class="panel" data-testid="order-panel">
          <div class="actions panel-title-row">
            <h2>③ 交接单与签发</h2>
            <StatusPill :tone="order ? (order.status === 'signed' ? 'good' : order.status === 'voided' ? 'warn' : 'neutral') : 'neutral'"
              data-testid="order-status">
              {{ order ? { draft: '待签发', signed: '已签发', voided: '已作废' }[order.status] : '尚无交接单' }}
            </StatusPill>
          </div>

          <div class="actions new-order-bar">
            <AppButton primary :disabled="!canWrite || !state.locked.length" data-testid="order-generate" @click="generateOrder">
              生成交接单（按当前锁定与规则演算）
            </AppButton>
            <small v-if="!state.locked.length" class="muted">请先在 ① 锁定待签盒</small>
            <small v-else class="muted">当前锁定 {{ state.locked.join(' + ') }} · 规则修订 r{{ policy.revision }} · 可用 2mm×{{ available[2] }} / 4mm×{{ available[4] }}</small>
          </div>
          <p v-if="feedback && !order" class="feedback" role="alert">{{ feedback }}</p>

          <div v-if="state.orders.length" class="run-list order-list">
            <button v-for="item in state.orders" :key="item.id" type="button" class="run-choice"
              :aria-pressed="order?.id === item.id" :data-testid="`order-choice-${item.id}`"
              @click="chooseOrder(item.id)">
              <strong>{{ item.code }} · {{ { draft: '待签发', signed: '已签发', voided: '已作废' }[item.status] }}</strong>
              <small>{{ fmtTime(item.createdAt) }} · 锁定 {{ item.lockedBoxIds.join('+') }} ·
                领 2mm×{{ item.plan.totals.n2 }}、4mm×{{ item.plan.totals.n4 }} · 规则 r{{ item.revision }}</small>
            </button>
          </div>

          <div v-if="order" class="order-card" :class="`is-${order.status}`">
            <div class="order-meta">
              <span>单号 <b>{{ order.code }}</b></span>
              <span>生成 {{ fmtTime(order.createdAt) }}</span>
              <span v-if="order.signedAt">签发 {{ fmtTime(order.signedAt) }}（{{ order.signerRole === 'reviewer' ? '复核员' : order.signerRole }}）</span>
            </div>
            <p v-if="order.status === 'voided'" class="void-reason" role="alert">
              已作废：{{ order.voidReason }}
            </p>
            <div v-if="order.deducted" class="deduction-line" data-testid="deduction-line">
              <StatusPill tone="good">已扣减（仅一次）</StatusPill>
              2mm×{{ order.deducted.n2 }}、4mm×{{ order.deducted.n4 }} @ {{ fmtTime(order.deducted.at) }}
              <small>幂等键 {{ order.deducted.key }}</small>
            </div>
            <p v-else-if="order.issueFailed" class="feedback">上次签发失败，扣减已落账；重试不会重复扣减。</p>

            <label class="field order-note"><span>交接说明</span>
              <textarea v-model="note" rows="3" :disabled="!isReviewer || order.status === 'signed' || order.status === 'voided'"
                data-testid="order-note" /></label>

            <label class="fail-inject">
              <input type="checkbox" :checked="state.simulateFailure" :disabled="order.status === 'signed' || order.status === 'voided'"
                data-testid="fail-inject" @change="toggleFailure" />
              演练：下一次签发模拟失败（验证「失败重试不重复扣减」）
            </label>

            <div class="actions action-row">
              <AppButton primary :disabled="!isReviewer || order.status === 'signed' || order.status === 'voided'"
                data-testid="order-issue" @click="issueOrder">{{ issueLabel }}</AppButton>
              <AppButton secondary :disabled="order.status === 'voided' || !canWrite" data-testid="order-void" @click="voidSelected">作废此单</AppButton>
              <AppButton secondary :disabled="order.status !== 'signed' || role === 'reader'" data-testid="order-export" @click="exportSelected">导出交接凭证 JSON</AppButton>
            </div>
            <p v-if="!isReviewer" class="panel-hint">签发与扣减需切换到「复核员」身份（页头演示身份）。</p>
            <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>
            <p v-if="notice" class="notice" role="status">{{ notice }}</p>
          </div>

          <div v-else class="empty order-empty">
            尚未生成交接单：先在上方锁定待签盒，再点「生成交接单」。
          </div>

          <div v-if="state.ledger.length" class="ledger">
            <h3>垫片台账（扣减 / 退回）</h3>
            <ul>
              <li v-for="entry in [...state.ledger].reverse()" :key="entry.key">
                <span :class="entry.kind === 'deduct' ? 'led-deduct' : 'led-reverse'">
                  {{ entry.kind === 'deduct' ? '领用扣减' : '作废退回' }}
                </span>
                {{ fmtTime(entry.at) }} · {{ entry.note }}
                <b>{{ entry.qty2 > 0 ? '+' : '' }}{{ entry.qty2 }}×2mm / {{ entry.qty4 > 0 ? '+' : '' }}{{ entry.qty4 }}×4mm</b>
              </li>
            </ul>
          </div>
        </section>
      </div>

      <div class="review-stack">
        <!-- ② 复核明细 -->
        <section class="panel" data-testid="review-panel">
          <div class="actions panel-title-row">
            <h2>② 每盒每轴垫片 · 平动余隙 · 压缩量</h2>
            <StatusPill :tone="tableTone" data-testid="review-source">{{ tableSource }}</StatusPill>
          </div>
          <PackingReviewTable :plan="tablePlan" />
        </section>

        <!-- 取舍对照 -->
        <section class="panel" data-testid="tradeoff-panel">
          <h2>交付取舍对照（取舍由当班复核决定）</h2>
          <p class="panel-hint">
            层规决定片数：孤本每只 12 片（6 面×2 层），普通盒每只 6 片；库存合计 28 片。
            业务优先级：两只孤本尽量都交，其次提高交付盒数。卡片按批次定额库存与当前规则评估；
            已生成交接单的逐轴明细以上方单据快照为准，扣减流水只影响新单可用量。
          </p>
          <div class="alt-grid">
            <div class="alt-card recommended" data-testid="alt-alpha">
              <div class="alt-head"><strong>方案 α · 优先保两只孤本</strong><StatusPill :tone="alphaBadge.tone">{{ alphaBadge.text }}</StatusPill></div>
              <p>{{ alternatives.rarePairOnly.label }}</p>
              <p class="alt-nums">2 盒（孤本 2）· 领 2mm×{{ alternatives.rarePairOnly.totals.n2 }}、4mm×{{ alternatives.rarePairOnly.totals.n4 }}
                · 余 2mm×{{ alternatives.rarePairOnly.remaining[2] }}、4mm×{{ alternatives.rarePairOnly.remaining[4] }}</p>
              <small>全部轴平动 0–4mm，孤本压缩均为 0，满足一成限。</small>
            </div>
            <div class="alt-card" data-testid="alt-beta">
              <div class="alt-head"><strong>方案 β · 盒数最多</strong><StatusPill :tone="betaBadge.tone">{{ betaBadge.text }}</StatusPill></div>
              <p>{{ alternatives.maxCount.label }}</p>
              <p class="alt-nums">3 盒（孤本仅 C 1 只）· 领 2mm×{{ alternatives.maxCount.totals.n2 }}、4mm×{{ alternatives.maxCount.totals.n4 }}
                · 余 2mm×{{ alternatives.maxCount.remaining[2] }}、4mm×{{ alternatives.maxCount.remaining[4] }}</p>
              <small>用完全部 4mm；但放弃宽轴 G=16 的孤本 B。</small>
            </div>
            <div class="alt-card bad" data-testid="alt-gamma">
              <div class="alt-head"><strong>2 孤本 + 1 普通</strong><StatusPill tone="warn">不可行</StatusPill></div>
              <p>{{ alternatives.rarePlusOneOrdinary.label }}</p>
              <small>{{ alternatives.rarePlusOneOrdinary.issues[0] ?? '片数超过库存' }}</small>
            </div>
            <div class="alt-card bad" data-testid="alt-delta">
              <div class="alt-head"><strong>孤本 B + 两只普通</strong><StatusPill tone="warn">不可行</StatusPill></div>
              <p>{{ alternatives.rareBOption.label }}</p>
              <small>{{ alternatives.rareBOption.issues[0] ?? '4mm 用量超过库存' }}</small>
            </div>
          </div>
          <p class="decision-line">
            <b>当班决定：</b>采用方案 α，先锁定 B、C 两只怕压孤本并签发交接单；A、D 两只普通盒随下一批垫片到货后再交。
            理由：α 在全部硬约束下可完整交付两只孤本且库存规格不超限；β 虽多交 1 盒，却要放弃优先级最高的孤本 B，
            与「两只孤本尽量都交」相悖。剩余 4mm×4 片不足以按层规配齐任何一只普通盒（需 6 片且 A 长轴强制 2×4mm）。
          </p>
          <div class="actions">
            <RouterLink class="app-link" to="/workbench">回到余隙与压紧复核页</RouterLink>
            <RouterLink class="app-link" to="/handoff">常规演算交接页</RouterLink>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>

<style scoped>
.packing-page { max-width: 1380px; }
.reset-btn { min-height: 34px; padding-inline: 12px !important; font-size: 13px; }
.batch-banner { display: flex; gap: 24px; align-items: center; justify-content: space-between; margin-bottom: 20px;
  border-top: 7px solid var(--accent); }
.banner-main { min-width: 0; }
.banner-kicker { color: var(--accent); font: 600 12px var(--code); letter-spacing: .08em; }
.banner-main h2 { font-size: clamp(19px, 2vw, 25px); margin: 6px 0 8px; }
.banner-main p { margin: 0; max-width: 88ch; font-size: 14px; }
.banner-stock { display: flex; gap: 10px; flex-shrink: 0; }
.stock-chip { display: grid; gap: 2px; justify-items: center; min-width: 92px; padding: 12px 14px;
  border: 1px solid var(--line); background: var(--bg); border-radius: 3px; }
.stock-chip small { color: var(--muted); font-size: 12px; }
.stock-chip strong { font: 700 30px var(--code); color: var(--accent); line-height: 1.1; }
.stock-chip span { font-size: 11.5px; color: var(--muted); }
.stock-chip.rev strong { font-size: 22px; }
.packing-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; align-items: start; }
.control-stack { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; align-items: start; min-width: 0; }
.review-stack { display: grid; gap: 20px; min-width: 0; }
.control-stack .panel { height: 100%; }
.panel-title-row { justify-content: space-between; margin-bottom: 6px; }
.panel-title-row h2 { margin: 0; font-size: 20px; }
.panel-hint { font-size: 13px; margin: 6px 0 14px; }
.roster-list { display: grid; gap: 10px; }
.roster-card { display: flex; gap: 12px; padding: 13px 14px; border: 1px solid var(--line); background: var(--bg);
  border-radius: 3px; cursor: pointer; transition: border-color .15s, background .15s; }
.roster-card:hover { border-color: var(--accent); }
.roster-card.locked { border-color: var(--accent); background: var(--accent-soft); }
.roster-card.is-rare.locked { box-shadow: inset 3px 0 0 var(--warn); }
.roster-card input { margin-top: 3px; width: 17px; height: 17px; flex-shrink: 0; }
.roster-info { min-width: 0; display: grid; gap: 3px; }
.roster-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.box-id { font: 700 12px var(--code); background: var(--panel-strong); border: 1px solid var(--line); padding: 1px 7px; border-radius: 2px; }
.roster-head strong { font-size: 15px; }
.roster-info small { color: var(--muted); font-size: 12px; }
.roster-note { line-height: 1.5; }
.roster-plan { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.mini-axis { font: 12px var(--code); background: var(--panel); border: 1px solid var(--line); padding: 2px 7px; border-radius: 2px; }
.mini-axis.bad { color: var(--warn); border-color: var(--warn); }
.policy-form { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.order-list { margin-bottom: 14px; max-height: 230px; overflow: auto; }
.new-order-bar { margin-bottom: 14px; padding-bottom: 14px; border-bottom: 1px dashed var(--line); }
.new-order-bar small { font-size: 12.5px; }
.order-card { border: 1px solid var(--line); padding: 14px; background: var(--bg); border-radius: 3px; display: grid; gap: 12px; }
.order-card.is-voided { opacity: .85; border-style: dashed; }
.order-meta { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 12.5px; color: var(--muted); font-family: var(--code); }
.order-meta b { color: var(--fg); }
.void-reason { color: var(--warn); font-size: 13px; margin: 0; padding: 8px 10px; border: 1px solid currentColor; border-radius: 2px; }
.deduction-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.deduction-line small { color: var(--muted); font-family: var(--code); }
.order-note { margin: 0; }
.fail-inject { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); cursor: pointer; }
.fail-inject input { width: 16px; height: 16px; }
.notice { color: var(--good); font-size: 14px; margin: 12px 0 0; }
.order-empty { margin: 0; font-size: 14px; }
.ledger h3 { font-size: 14px; margin: 16px 0 8px; }
.ledger ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 190px; overflow: auto; }
.ledger li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12.5px; color: var(--muted);
  padding: 6px 9px; background: var(--bg); border: 1px solid var(--line); border-radius: 2px; }
.ledger li b { margin-left: auto; font-family: var(--code); color: var(--fg); }
.led-deduct { color: var(--warn); font-weight: 700; }
.led-reverse { color: var(--good); font-weight: 700; }
.alt-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(255px, 1fr)); gap: 12px; }
.alt-card { border: 1px solid var(--line); border-radius: 3px; padding: 13px 15px; background: var(--bg); display: grid; gap: 6px; }
.alt-card.recommended { border-color: var(--good); box-shadow: inset 3px 0 0 var(--good); }
.alt-card.bad { border-style: dashed; }
.alt-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.alt-head strong { font-size: 14.5px; }
.alt-card p { margin: 0; font-size: 13px; }
.alt-card .alt-nums { font-family: var(--code); font-size: 12.5px; color: var(--fg); }
.alt-card small { color: var(--muted); font-size: 12px; line-height: 1.5; }
.decision-line { margin: 14px 0 12px; padding: 13px 15px; background: var(--accent-soft); border-radius: 3px; font-size: 14px; color: var(--fg); }
.decision-line b { color: var(--accent); }
@media (max-width: 1180px) {
  .control-stack { grid-template-columns: minmax(0, 1fr); }
  .batch-banner { flex-direction: column; align-items: stretch; }
  .banner-stock { flex-wrap: wrap; }
}
@media (max-width: 720px) {
  .policy-form, .alt-grid { grid-template-columns: 1fr; }
  .stock-chip { flex: 1; min-width: 80px; }
}
</style>
