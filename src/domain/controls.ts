import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  {key: 'freeTravel', label: '最多允许轴向平动', unit: 'mm', type: 'number', min: 0, max: 50, step: 0.1},
  {key: 'maxCrush', label: '垫层最大压缩率', unit: '%', type: 'number', min: 0, max: 60, step: 1},
]
export const scenarios: Scenario[] = [
  {name: '常规试合', description: '放在装箱台上检查，平动限 5 mm，原厚允许压缩两成。', values: {freeTravel: 5, maxCrush: 20}},
  {name: '近距离推车', description: '把平动限收紧至 3 mm，怕压的托夹将压缩率收紧至 15%。', values: {freeTravel: 3, maxCrush: 15}},
  {name: '硬垫改配', description: '硬垫原厚只允许压缩一成，平动也应控制在 2 mm 内。', values: {freeTravel: 2, maxCrush: 10}},
]
