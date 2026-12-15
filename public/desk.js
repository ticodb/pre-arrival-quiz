import { api, button, element, find, showError } from './shared.js'

const select = find('select'), login = find('#login'), rebuild = find('#rebuild')
const send = find('#send'), linkStatus = find('#link-status')
let hasQuiz = false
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
  const [quiz, guests, { questions }] = await Promise.all([
    request(building() + '/quiz'), request(building() + '/results'), request(building() + '/missed-questions')
  ])
  hasQuiz = !!quiz
  find('#note').hidden = !hasQuiz
  find('#about').hidden = false
  if (quiz) {
    select.selectedOptions[0].textContent = quiz.title
    const built = new Date(quiz.createdAt.replace(' ', 'T') + 'Z')
    const date = built.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const time = built.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    const { llm, rules } = quiz.report.core
    find('#built').textContent = `Quiz built ${date}, ${time}: ${llm} ${llm === 1 ? 'question' : 'questions'} written by AI, ${rules} from the rules text.`
  } else find('#built').textContent = 'No quiz yet. The first link builds it.'

  // Results arrive newest first. A stable sort keeps that order within each status.
  const rank = ['review at check-in', 'in progress', 'not started', 'passed']
  guests.sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status))
  find('#columns').hidden = !guests.length
  report('#guests', guests, 'No guest links yet. Create the first one above.', (item, guest) => {
    const review = guest.status === 'review at check-in'
    const status = element(review ? 'strong' : 'span', guest.status)
    if (review) status.className = 'miss'
    if (guest.status === 'passed') status.className = 'success'
    // Keep the first two of the four saved decimals so 2.9963 never appears as 3.
    const score = guest.score === null ? 'No score yet' : Number(guest.score.toFixed(4).slice(0, -2)) + ' out of 4'
    item.append(element('strong', guest.reservation), status, element('span', score))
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

async function run(message, action, control = select) {
  const status = control.form === send ? linkStatus : find('#status')
  find('#status').textContent = linkStatus.textContent = ''
  status.textContent = message
  status.className = 'busy'
  status.scrollIntoView({ block: 'nearest' })
  find('#error').replaceChildren()
  find('#link').replaceChildren()
  const controls = document.querySelectorAll('button, select, input')
  controls.forEach(node => { node.disabled = true })
  try {
    await action()
    status.textContent = control === rebuild ? 'New quiz ready. Guests who already started keep their questions.' : ''
  } catch (error) {
    status.textContent = ''
    if (error.status === 401) {
      find('#reports').hidden = find('#about').hidden = true
      sessionStorage.removeItem('staffToken')
      login.hidden = false
      find('#controls').hidden = true
      find('#error').textContent = error.message
      return
    }
    showError(error, () => run(message, action, control))
  } finally {
    status.className = ''
    controls.forEach(node => { node.disabled = false })
    const target = login.hidden ? find('#link a') || control : find('#token')
    target.focus()
    if (status.textContent) status.scrollIntoView({ block: 'nearest' })
  }
}

function openDesk() {
  run('Loading guest results', async () => {
    const buildings = await request('buildings')
    select.replaceChildren(...buildings.map(({ title, slug }) => {
      const name = slug.replaceAll('-', ' ').replace(/\b\w/g, c => c.toUpperCase())
      return new Option(title === slug ? name : title, slug)
    }))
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
  find('#reports').hidden = find('#about').hidden = true
  send.reset()
  run('Loading guest results', refresh)
}
rebuild.onclick = () => run('Building a new quiz. This can take up to a minute. Keep this page open.', async () => {
  await request(building() + '/quizzes', { force: true })
  await refresh()
}, rebuild)
send.onsubmit = event => {
  event.preventDefault()
  const message = hasQuiz ? 'Preparing the link.' : "Building this building's first quiz. This can take up to a minute."
  run(message, async () => {
    const { url } = await request('attempts', { building: select.value, reservation: find('#code').value })
    await refresh()
    const link = element('a', url)
    link.href = url
    find('#link').append(link, button('Copy link', async event => {
      const copy = event.currentTarget
      try {
        await navigator.clipboard.writeText(url)
        copy.textContent = 'Copied'
      } catch { linkStatus.textContent = 'Select the link and copy it manually.' }
    }))
  }, find('#send button'))
}
if (sessionStorage.staffToken) openDesk()
