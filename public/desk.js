import { api, button, element, find, showError } from './shared.js'

const select = find('select'), login = find('#login'), status = find('[role=status]')
const request = (path, body) => api(path, body ? 'POST' : 'GET', body, sessionStorage.staffToken)
const building = () => 'buildings/' + select.value

function report(selector, rows, empty, render) {
  const list = find(selector)
  list.replaceChildren()
  if (!rows.length) list.append(element('p', empty))
  for (const row of rows) {
    const item = element('article')
    render(item, row)
    list.append(item)
  }
}

async function refresh() {
  const guests = await request(building() + '/results')
  const { questions } = await request(building() + '/missed-questions')
  report('#guests', guests, 'No guest links yet. Create the first one below.', (item, guest) => {
    const score = guest.score === null ? 'No score yet' : Number(guest.score.toFixed(2)) + ' out of 4'
    item.append(element('strong', guest.reservation), element(guest.status === 'review at check-in' ? 'strong' : 'span', guest.status), element('span', score))
    if (guest.toReview.length) {
      const details = element('details')
      details.append(element('summary', 'Rules to go over'))
      for (const rule of new Set(guest.toReview.flatMap(q => q.rules))) details.append(element('blockquote', rule))
      item.append(details)
    }
  })
  report('#missed', questions, 'No missed answers on first attempts yet.', (item, q) => {
    const count = `${q.missed} of ${q.asked} ${q.asked === 1 ? 'guest' : 'guests'} missed this`
    item.append(element('strong', count), element('p', q.prompt))
    for (const rule of q.rules) item.append(element('blockquote', rule))
    if (q.mostChosenWrongOption) item.append(element('p', 'Most picked wrong answer: ' + q.mostChosenWrongOption.text))
  })
  find('#reports').hidden = false
}

async function run(message, action) {
  status.textContent = message
  find('#error').replaceChildren()
  find('#link').replaceChildren()
  const controls = document.querySelectorAll('button, select, input')
  controls.forEach(node => { node.disabled = true })
  try {
    await action()
    status.textContent = ''
  } catch (error) {
    status.textContent = ''
    find('#reports').hidden = true
    if (error.status === 401) {
      sessionStorage.removeItem('staffToken')
      login.hidden = false
      find('#controls').hidden = true
      find('#error').textContent = error.message
      return
    }
    showError(error, () => run(message, action))
  } finally { controls.forEach(node => { node.disabled = false }) }
}

function openDesk() {
  run('Loading guest results', async () => {
    const buildings = await request('buildings')
    select.replaceChildren(...buildings.map(b => new Option(b.title, b.slug)))
    login.hidden = true
    find('#controls').hidden = false
    await refresh()
  })
}

login.onsubmit = event => {
  event.preventDefault()
  sessionStorage.staffToken = find('#token').value.trim()
  login.reset()
  openDesk()
}
select.onchange = () => {
  find('#reports').hidden = true
  find('#send').reset()
  run('Loading guest results', refresh)
}
find('#rebuild').onclick = () => run('Building a new quiz', async () => {
  const quiz = await request(building() + '/quizzes', { force: true })
  select.selectedOptions[0].textContent = quiz.title
  await refresh()
})
find('#send').onsubmit = event => {
  event.preventDefault()
  run('Preparing the quiz link', async () => {
    const { url } = await request('attempts', { building: select.value, reservation: find('#code').value })
    await refresh()
    const link = element('a', url)
    link.href = url
    find('#link').append(link, button('Copy link', async event => {
      const copy = event.currentTarget
      try {
        await navigator.clipboard.writeText(url)
        copy.textContent = 'Copied'
      } catch { status.textContent = 'Select the link and copy it manually.' }
    }))
  })
}
if (sessionStorage.staffToken) openDesk()
