export type Rule = { id: string, section: string, text: string }
export type Page = { title: string, rules: Rule[] }

export const sentences = (text: string) => text.split(/(?<=[.!?])\s+/)
export const numbered = (rules: Rule[]) => rules.map(r => `${r.id} [${r.section}] ${r.text}`).join('\n')

export async function fetchRules(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!response.ok || !response.body) throw new Error(`House rules returned HTTP ${response.status}`)
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > 200_000) throw new Error('House rules exceed 200 KB')
    chunks.push(chunk)
  }
  const markdown = Buffer.concat(chunks).toString('utf8')
  if (/^\s*<(?:!doctype|html|head|body|div|p|h1)\b/i.test(markdown))
    throw new Error('The house rules look like HTML. Use the raw URL.')
  return markdown
}

export function parseRules(markdown: string): Page {
  let title = '', section = '', pending = ''
  const rules: Rule[] = []
  const flush = () => {
    if (section && pending) rules.push({ id: 'R' + (rules.length + 1), section, text: pending })
    pending = ''
  }
  for (const raw of markdown.split('\n')) {
    const line = raw.trim()
    const heading = /^(#+)\s+(.+)/.exec(line)
    const bullet = /^(?:[-*+]|\d+[.)])\s+/.test(line)
    if (heading || bullet || !line) flush()
    const clean = (s: string) => s.replace(/[*_`]/g, '').trim()
    if (heading) {
      const name = clean(heading[2]!)
      if (heading[1] === '#') title = name.split(/ [—–|\-] /)[0]!
      else section = name
    } else if (section) {
      pending = (pending + ' ' + clean(line.replace(/^(?:[-*+]|\d+[.)])\s+/, ''))).trim()
    }
  }
  flush()
  if (!title || rules.length < 5) throw new Error('House rules need a title and at least five rules under headings.')
  return { title, rules }
}
