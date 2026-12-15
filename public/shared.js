export const find = selector => document.querySelector(selector)

export function element(tag, text = '') {
  const node = document.createElement(tag)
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

export function showError(error, retry) {
  const message = error.status ? error.message : 'We could not connect. Check your connection and try again.'
  find('#intro')?.replaceChildren()
  const alert = find('#error')
  alert.replaceChildren(element('p', message))
  if (error.status !== 404) alert.append(button('Try again', retry))
}
