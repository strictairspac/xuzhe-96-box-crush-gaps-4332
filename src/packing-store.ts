import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { packingWorkflow } from './core/packing-workflow'

export const usePacking = defineStore('packing', () => {
  const state = shallowRef(packingWorkflow.state())
  packingWorkflow.subscribe(() => {
    state.value = packingWorkflow.state()
  })
  return { state }
})

export { packingWorkflow }
