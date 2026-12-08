import type { Field, Item } from '../core/types'

export const axes = ['长', '宽', '高']
export const fields: Field[] = [
  {key: 'axis', label: '测量轴', type: 'select', options: axes},
  {key: 'inside', label: '盒内净尺寸', type: 'number', unit: 'mm', min: 1, max: 2000, step: 0.1},
  {key: 'load', label: '带夹具外廓', type: 'number', unit: 'mm', min: 1, max: 2000, step: 0.1},
  {key: 'near', label: '近侧垫层原厚', type: 'number', unit: 'mm', min: 0, max: 150, step: 0.1},
  {key: 'far', label: '远侧垫层原厚', type: 'number', unit: 'mm', min: 0, max: 150, step: 0.1},
]

function dimension(id: string, group: string, axis: string, inside: number, load: number, near: number, far: number, note: string): Item {
  return {id, name: `${group} · ${axis}轴`, group, note, values: {axis, inside, load, near, far}}
}

export const seedRecords: Item[] = [
  dimension('A-L', '竹纸册盒', '长', 312, 300, 5, 5, '量长边两端之间的净尺寸。'),
  dimension('A-W', '竹纸册盒', '宽', 215, 207, 4, 4, '先扣除侧壁折边。'),
  dimension('A-H', '竹纸册盒', '高', 54, 46, 4, 4, '盒盖试合后测净高。'),
  dimension('B-L', '线装图录盒', '长', 364, 352, 6, 7, '提手位用较厚的远侧片。'),
  dimension('B-W', '线装图录盒', '宽', 265, 249, 5, 6, '宽向余隙留待推车试合。'),
  dimension('B-H', '线装图录盒', '高', 72, 60, 5, 6, '上下两面使用同一批垫材。'),
  dimension('C-L', '函套样册盒', '长', 386, 378, 4, 6, '书角托夹已装入，需核算压紧。'),
  dimension('C-W', '函套样册盒', '宽', 286, 275, 5, 5, '侧面没有凸出的夹具。'),
  dimension('C-H', '函套样册盒', '高', 91, 78, 6, 6, '底垫四角已摊平。'),
]
