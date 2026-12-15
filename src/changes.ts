import { sentences, type Page } from './rules.ts'

type Who = 'everyone' | 'car' | 'pet' | 'children' | 'arriving'
export type Change = { section: string, who: Who, before: string[], after: string[], now: string[] }
export type Stay = { arrival: string, departure: string, car: number | null, pet: number | null, children: number | null }

function audience(section: string, text: string): Who {
  if (/^(parking|cars|vehicles|garage)$/i.test(section) || /^(cars|vehicles|a car|a vehicle)\b/i.test(text)) return 'car'
  if (/^(pets|dogs|animals)$/i.test(section) || /^(pets|dogs|cats|animals)\b/i.test(text)) return 'pet'
  if (/^children$/i.test(section) || /^(children|guests under 18)\b/i.test(text)) return 'children'
  if (/^check-in (opens|is)\b/i.test(text)) return 'arriving'
  return 'everyone'
}

function lines(page: Page) {
  const result = new Map<string, { section: string, text: string, sentence: string }>()
  for (const { section, text } of page.rules) for (const sentence of sentences(text)) {
    const key = sentence.toLowerCase().replace(/\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .replace(/[‐‑–—]/g, '-').replace(/[.!?;:,]+$/, '').trim()
    result.set(key, { section, text, sentence })
  }
  return result
}

export function changes(before: Page, after: Page) {
  const old = lines(before), current = lines(after)
  const groups = new Map<string, Change>()
  for (const [side, page, other] of [['before', old, current], ['after', current, old]] as const) {
    for (const [key, { section, text, sentence }] of page) {
      if (other.has(key)) continue
      const who = audience(section, sentence), group = who + ':' + section
      const change: Change = groups.get(group) ?? { section, who, before: [], after: [], now: [] }
      change[side].push(sentence)
      if (side === 'after' && !change.now.includes(text)) change.now.push(text)
      groups.set(group, change)
    }
  }
  return [...groups.values()]
}

export function affects({ who }: Change, stay: Stay, today: string) {
  if (stay.departure < today) return false
  if (who === 'arriving') return today <= stay.arrival
  return who === 'everyone' || stay[who] !== 0
}

export function messageFor(title: string, changes: Change[]) {
  const subject = changes.length === 1 ? 'a house rule' : 'some house rules'
  const blocks = changes.map(({ section, before, now }) => {
    const old = before.join(' '), current = now.join(' ')
    const detail = !old ? 'New: ' + current : !current ? 'No longer a rule: ' + old : `Now: ${current}\nBefore: ${old}`
    return section + '\n' + detail
  })
  return [`${title}: ${subject} changed since our last message.`, ...blocks].join('\n\n')
}
