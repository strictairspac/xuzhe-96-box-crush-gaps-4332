<script setup lang="ts">
import { computed } from 'vue'
import type { PlanResult } from '../domain/packing'

const props = defineProps<{ plan: PlanResult; dense?: boolean }>()

const rows = computed(() => props.plan.rows)
function fmt(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}
function verdictTone(row: (typeof rows.value)[number]) {
  return row.compliant ? 'good' : 'warn'
}
function verdictText(row: (typeof rows.value)[number]) {
  if (row.compliant) return row.cls === 'rare' && row.crush > 0 ? '合格·有压缩' : '合格'
  return row.issues.join('；')
}
function crushPct() {
  return Math.round((props.plan.rows[0]?.crushRate ?? 0.1) * 100)
}
</script>

<template>
  <div class="table-scroll packing-table-wrap" :class="{ dense }">
    <table class="packing-table" data-testid="packing-review-table">
      <thead>
        <tr>
          <th>待交盒 / 书册</th>
          <th>轴</th>
          <th class="num">盒内净</th>
          <th class="num">托夹外廓</th>
          <th class="num">间隙 G</th>
          <th>近侧垫片</th>
          <th>远侧垫片</th>
          <th class="num">垫片原厚 S</th>
          <th class="num">平动余隙 / 限</th>
          <th class="num">压缩量</th>
          <th class="num">孤本一成上限</th>
          <th>判定</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="row in rows" :key="row.boxId + row.axis">
          <tr :class="{ 'row-bad': !row.compliant, 'box-start': row.axis === '长' }">
            <td class="box-cell">
              <strong>{{ row.boxName }}</strong>
              <small>{{ row.book }} · {{ row.cls === 'rare' ? '怕压孤本' : '普通盒' }} · 每面{{ row.layersPerFace }}层</small>
            </td>
            <td><span class="axis-tag">{{ row.axis }}轴</span></td>
            <td class="num">{{ fmt(row.inside) }}</td>
            <td class="num">{{ fmt(row.load) }}</td>
            <td class="num strong">{{ fmt(row.gap) }}</td>
            <td>
              <span class="face-spec" :data-testid="`shim-near-${row.boxId}-${row.axis}`">
                <span v-for="(spec, index) in row.faces.find(f => f.side === '近侧')?.specs ?? []" :key="index"
                  class="shim-chip" :class="`s${spec}`">{{ spec }}<i>mm</i></span>
              </span>
            </td>
            <td>
              <span class="face-spec" :data-testid="`shim-far-${row.boxId}-${row.axis}`">
                <span v-for="(spec, index) in row.faces.find(f => f.side === '远侧')?.specs ?? []" :key="index"
                  class="shim-chip" :class="`s${spec}`">{{ spec }}<i>mm</i></span>
              </span>
            </td>
            <td class="num strong">{{ fmt(row.shimThickness) }}</td>
            <td class="num" :class="{ 'over-limit': row.travel > row.travelLimit + 1e-9 }">
              {{ fmt(row.travel) }}<small> / {{ fmt(row.travelLimit) }}</small>
            </td>
            <td class="num" :class="{ 'over-limit': row.cls === 'rare' && row.crush > row.crushBudget + 1e-9 }">
              {{ fmt(row.crush) }}
            </td>
            <td class="num muted">{{ row.cls === 'rare' ? fmt(row.crushBudget) : '—' }}</td>
            <td><StatusPill :tone="verdictTone(row)">{{ verdictText(row) }}</StatusPill></td>
          </tr>
        </template>
        <tr v-if="plan.ok" class="totals-row" data-testid="packing-totals">
          <td colspan="8">
            领用合计：共 <b>{{ plan.totals.pieces }}</b> 片（按层规应领片数）；
            同规格领用不得超过库存
          </td>
          <td colspan="2" class="num" data-testid="total-n2">
            2mm × <b>{{ plan.totals.n2 }}</b><br /><small>可用 {{ plan.available[2] }} · 余 {{ plan.remaining[2] }}</small>
          </td>
          <td class="num" data-testid="total-n4">
            4mm × <b>{{ plan.totals.n4 }}</b><br /><small>可用 {{ plan.available[4] }} · 余 {{ plan.remaining[4] }}</small>
          </td>
          <td><StatusPill tone="good">明细合规</StatusPill></td>
        </tr>
      </tbody>
    </table>
  </div>
  <p v-if="!plan.ok" class="feedback" role="alert">{{ plan.issues.join('；') }}</p>
  <p class="table-note">
    读数口径：G=盒内净尺寸−托夹外廓；S=该轴近/远两面所领垫片原厚合计；平动余隙=max(0, G−S)，
    压缩量=max(0, S−G)。孤本压缩量须 ≤ 原厚 S 的 {{ crushPct() }}%；按平直、刚性盒壁估算，装箱前仍需现场试合。
  </p>
</template>

<style scoped>
.packing-table { min-width: 1060px; }
.packing-table :th, .packing-table :td { padding: 8px 9px; font-size: 12.5px; vertical-align: middle; white-space: normal; }
.packing-table .num { white-space: nowrap; }
.num { text-align: right; font-family: var(--code); font-variant-numeric: tabular-nums; white-space: nowrap; }
.strong { font-weight: 700; }
.box-cell { min-width: 158px; }
.box-cell strong { display: block; font-size: 13.5px; }
.box-cell small { display: block; color: var(--muted); font-size: 11.5px; margin-top: 2px; white-space: normal; }
.axis-tag { display: inline-block; background: var(--panel-strong); border: 1px solid var(--line); padding: 1px 8px; border-radius: 2px; font-size: 12px; }
.face-spec { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.shim-chip { display: inline-flex; align-items: baseline; gap: 1px; min-width: 26px; justify-content: center;
  border: 1px solid var(--line); border-radius: 2px; padding: 1px 5px; font-family: var(--code); font-size: 12px; font-weight: 700;
  background: var(--panel-strong); color: var(--fg); }
.shim-chip i { font-style: normal; font-size: 9.5px; color: var(--muted); font-weight: 400; }
.shim-chip.s4 { border-color: color-mix(in oklch, var(--accent), var(--line) 55%); background: var(--accent-soft); }
.layer-n { font-size: 10.5px; color: var(--muted); }
.over-limit { color: var(--warn); font-weight: 700; }
.row-bad { background: color-mix(in oklch, var(--warn), var(--panel) 92%) !important; }
.box-start td { border-top: 2px solid var(--line); }
.totals-row td { background: var(--panel-strong); font-weight: 600; }
.totals-row b { color: var(--accent); font-size: 15px; }
.totals-row small { font-weight: 400; color: var(--muted); }
.table-note { font-size: 12.5px; margin: 10px 2px 0; }
.dense .packing-table :th, .dense .packing-table :td { padding: 8px 9px; font-size: 12.5px; }
</style>
