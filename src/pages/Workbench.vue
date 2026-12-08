<script setup lang="ts">
import { computed, ref } from 'vue'
import { meta } from '../core/workspace'
import { controls, scenarios } from '../domain/controls'
import { recommendLock, solvePlan } from '../domain/packing'
import { useWorkspace, workspace } from '../store'
import { usePacking } from '../packing-store'
import FieldInput from '../components/FieldInput.vue'
import ResultPanel from '../components/ResultPanel.vue'
import ScenarioPicker from '../components/ScenarioPicker.vue'
import SectionHead from '../components/SectionHead.vue'
import PackingReviewTable from '../components/PackingReviewTable.vue'

const app = useWorkspace()
const packing = usePacking()
const scenarioIndex = ref(0)
const values = ref({ ...scenarios[0].values })
const excluded = ref<string[]>([])
const error = ref('')
const run = computed(() => app.state.runs[0])
/** 15:30 垫片批次：按库房定额库存与当前规则给出的建议锁定方案（默认两只孤本 B+C） */
const batchPlan = computed(() => {
  const policy = packing.state.policy
  const ids = recommendLock(policy)
  return solvePlan(ids, policy)
})
function choose(index: number) {
  scenarioIndex.value = index
  values.value = { ...scenarios[index].values }
  error.value = ''
}
function toggle(id: string) {
  excluded.value = excluded.value.includes(id) ? excluded.value.filter(value => value !== id) : [...excluded.value, id]
}
function submit() {
  const selected = app.state.items.filter(item => !excluded.value.includes(item.id)).map(item => item.id)
  error.value = workspace.run(values.value, scenarios[scenarioIndex.value].name, selected)
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[2]" hint="选择方案与输入记录，生成可以复核的结果。" />
    <div class="work-grid">
      <form class="panel" novalidate @submit.prevent="submit">
        <h2>演算方案</h2><ScenarioPicker :active="scenarioIndex" @choose="choose" />
        <div class="form-grid compact">
          <FieldInput v-for="field in controls" :key="field.key" :field="field" :value="values[field.key] ?? ''"
            @change="values[field.key] = $event" />
        </div>
        <fieldset class="checklist"><legend>输入记录</legend>
          <label v-for="item in app.state.items" :key="item.id"><input type="checkbox" :checked="!excluded.includes(item.id)" @change="toggle(item.id)" />{{ item.name }}</label>
        </fieldset>
        <div class="actions"><AppButton primary type="submit" :disabled="app.state.role === 'reader'">{{ meta.action }}</AppButton>
          <RouterLink v-if="app.state.runs.length >= 2" class="app-link" to="/compare">{{ meta.modules[4] }}</RouterLink>
          <RouterLink v-if="run" class="app-link" to="/handoff">转到{{ meta.modules[3] }}</RouterLink>
        </div>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>
      </form>
      <ResultPanel v-if="run" :result="run.result" />
      <section v-else class="panel"><h2>等待演算</h2><p>{{ meta.method }}</p></section>
    </div>

    <section class="panel batch-review" data-testid="workbench-batch-review">
      <div class="actions batch-review-head">
        <div>
          <h2>15:30 装箱台批次 · 垫片配给复核</h2>
          <p>按「孤本每面两层、普通盒每面一层」列每盒每轴垫片、平动余隙与压缩量；当前为库存 2mm×{{ packing.state.policy.stock[2] }} / 4mm×{{ packing.state.policy.stock[4] }}、平动限 {{ packing.state.policy.travelMax }}mm、孤本压缩限 {{ Math.round(packing.state.policy.rareCrushRate * 100) }}% 下的建议方案（优先两只孤本）。</p>
        </div>
        <RouterLink class="app-link" to="/packing" data-testid="goto-packing">锁定并生成交接单 →</RouterLink>
      </div>
      <PackingReviewTable :plan="batchPlan" dense />
    </section>
  </main>
</template>
