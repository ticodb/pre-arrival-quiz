import { symbol } from './symbols.js'

export const find = selector => document.querySelector(selector)

export function element(tag, text = '', className = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = text
  return node
}

export function button(text, click) {
  const node = element('button', text)
  node.type = 'button'
  node.onclick = click
  return node
}

export async function api(url, method = 'GET', body, token) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = 'Bearer ' + token
  const response = await fetch('/api/' + url, { method, headers, body: JSON.stringify(body) })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error.message)
    error.status = response.status
    throw error
  }
  return data
}

export function errorMessage(error) {
  return error.status ? error.message : 'We could not connect. Check your connection and try again.'
}

export function showError(error, retry) {
  const alert = find('#error')
  alert.replaceChildren(element('p', errorMessage(error)))
  if (error.status !== 404) alert.append(button('Try again', retry))
}

const FACT = /(\$\d[\d,.]*\d?(?: per \w+)?|\d{1,2}:\d{2} [AP]M(?: (?:to|and) \d{1,2}:\d{2} [AP]M)?|\b\d+ (?:days|hours|kg)\b)/g

export function ruleText(text) {
  const line = element('p', '', 'rule')
  text.split(FACT).forEach((part, i) => line.append(i % 2 ? element('b', part) : part))
  return line
}

export function rulesBySection(questions) {
  const sections = new Map()
  for (const { section, rules } of questions) {
    if (!sections.has(section)) sections.set(section, new Set())
    for (const rule of rules) sections.get(section).add(rule)
  }
  return sections
}

export function entry(section, rules, prompt) {
  const row = element('article')
  const text = element('div')
  text.append(element('h3', section))
  if (prompt) text.append(element('p', prompt, 'prompt'))
  for (const rule of rules) text.append(ruleText(rule))
  row.append(symbol(section), text)
  return row
}
