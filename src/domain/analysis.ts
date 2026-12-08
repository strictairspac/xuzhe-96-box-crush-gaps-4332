import type { Finding, Item, Mark, Parameters, Result } from '../core/types'
import { axes } from './records'

const decimal = (value: number) => value.toFixed(1)
function bound(value: string | number | undefined, fallback: number, maximum: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, Math.min(maximum, parsed)) : fallback
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const allowedTravel = bound(parameters.freeTravel, 5, 50)
  const allowedCrush = bound(parameters.maxCrush, 20, 60) / 100
  const boxes = new Map<string, Item[]>()
  for (const item of items) {
    const box = boxes.get(item.group) ?? []
    box.push(item)
    boxes.set(item.group, box)
  }
  const findings: Finding[] = []
  const marks: Mark[] = []
  let ready = 0
  let missing = 0
  let loose = 0
  let compressed = 0

  for (const [name, box] of boxes) {
    const complete = box.length === axes.length && axes.every(axis => box.filter(row => row.values.axis === axis).length === 1)
    if (!complete) {
      missing += 1
      findings.push({id: 'box-' + name, title: name, value: '轴位待核', detail: '一只周转盒须各有一条长、宽、高记录，先处理缺项或重复轴位。', tone: 'warn'})
    }
    let fit = complete
    for (const item of box) {
      const [inside, load, near, far] = [item.values.inside, item.values.load, item.values.near, item.values.far].map(Number)
      if (![inside, load, near, far].every(Number.isFinite) || inside <= 0 || load <= 0 || near < 0 || far < 0
          || inside > 2000 || load > 2000 || near > 150 || far > 150) {
        fit = false
        findings.push({id: item.id, title: item.name, value: '尺寸待核', detail: '盒内净尺寸和托夹外廓须大于零，垫层原厚不得为负。', tone: 'warn'})
        continue
      }
      const pads = near + far
      const clearance = inside - load - pads
      const crush = Math.max(0, -clearance)
      const crushBudget = pads * allowedCrush
      const needsPad = clearance > allowedTravel + 1e-9
      const tooTight = crush > crushBudget + 1e-9
      fit = fit && !needsPad && !tooTight
      if (needsPad) loose += 1
      if (tooTight) compressed += 1
      marks.push({label: item.name, group: clearance < 0 ? '压缩' : '平动', value: clearance, limit: clearance < 0 ? -crushBudget : allowedTravel})
      const detail = clearance < 0
        ? `封盒需压缩 ${decimal(crush)} mm，本轮最多 ${decimal(crushBudget)} mm。`
        : `两向可平动 ${decimal(clearance)} mm，本轮最多 ${decimal(allowedTravel)} mm。`
      findings.push({id: item.id, title: item.name, value: needsPad ? '余隙需补垫' : tooTight ? '压紧量超额' : '尺寸可试合',
        detail: `盒内净尺寸 ${decimal(inside)} mm，托夹 ${decimal(load)} mm，两面原厚 ${decimal(pads)} mm。` + detail,
        tone: needsPad || tooTight ? 'warn' : 'good'})
    }
    if (fit) ready += 1
  }
  return {
    headline: boxes.size ? `${ready} 盒可试装，${boxes.size - ready} 盒需调整` : '请先登记一只周转盒的三轴尺寸',
    summary: '正值显示轴向平动区间的总长度，负值显示闭盒需要的垫层压缩量。三轴齐备且全部满足界限时可安排试合。',
    metrics: [
      {label: '余隙过大', value: `${loose} 轴`, detail: '需增加垫层或换小盒'},
      {label: '压紧超额', value: `${compressed} 轴`, detail: '需减少垫层或换大盒'},
      {label: '轴位待核', value: `${missing} 盒`, detail: '三轴记录缺项或重复'},
    ],
    findings,
    plot: {title: '三轴余隙与压紧量', unit: 'mm', variant: 'range', marks},
  }
}
