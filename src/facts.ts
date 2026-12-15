export const words = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ')
export const time = String.raw`\b(?:(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*[ap]m|(?:[01]?\d|2[0-3]):[0-5]\d)\b`
export const number = String.raw`\b(?:\d+(?:\.\d+)?|${words.slice(1).join('|')})\b`
export const money = String.raw`[$€£]\s*\d+(?:,\d{3})*(?:\.\d+)?`

export function minutes(value: string) {
  const [, hour, minute, period] = /^(\d+)(?::(\d+))?\s*([ap])?/i.exec(value.toLowerCase())!
  return (period ? Number(hour) % 12 + (period === 'p' ? 12 : 0) : Number(hour)) * 60 + Number(minute ?? 0)
}

export function factsIn(text: string) {
  const facts = new Set<string>()
  for (const [value] of text.toLowerCase().matchAll(new RegExp([time, money, number].join('|'), 'g'))) {
    if (value.includes(':') || /[ap]m$/.test(value)) facts.add('time:' + minutes(value))
    else if (/[$€£]/.test(value)) facts.add(value[0] + String(Number(value.slice(1).replace(/[, ]/g, ''))))
    else facts.add(String(words.includes(value) ? words.indexOf(value) : Number(value)))
  }
  return facts
}
