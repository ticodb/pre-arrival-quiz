import { api, button, element, entry, find, rulesBySection, ruleText, showError } from './shared.js'
import { symbol } from './symbols.js'

const select = find('select'), login = find('#login'), rebuild = find('#rebuild')
const send = find('#send'), linkStatus = find('#link-status')
const check = find('#check'), updateStatus = find('#update-status'), messages = find('#messages')
let hasQuiz = false
const request = (path, body) => api(path, body ? 'POST' : 'GET', body, sessionStorage.staffToken)
const building = () => 'buildings/' + select.value

function guestRow(guest) {
  const sections = rulesBySection(guest.toReview)
  const row = element(sections.size ? 'summary' : 'div', '', 'row')
  const status = guest.status[0].toUpperCase() + guest.status.slice(1)
  const marks = element('span', '', 'marks')
  if (sections.size) {
    marks.setAttribute('role', 'img')
    marks.setAttribute('aria-label', 'Rules to go over: ' + [...sections.keys()].join(', '))
    for (const section of sections.keys()) marks.append(symbol(section))
  }
  // Keep the first two of the four saved decimals so 2.9963 never appears as 3.
  const score = guest.score === null ? 'No score yet' : Number(guest.score.toFixed(4).slice(0, -2)) + ' out of 4'
  row.append(element('strong', guest.reservation),
    element(guest.status === 'review at check-in' ? 'strong' : 'span', status, 'status'),
    marks, element('span', score, 'score'))
  if (!sections.size) return row

  const details = element('details')
  details.append(row)
  for (const [section, rules] of sections) {
    for (const rule of rules) {
      const line = element('div')
      line.append(symbol(section), ruleText(rule))
      details.append(line)
    }
  }
  return details
}

function missedQuestion(q) {
  const row = entry(q.section, q.rules, q.prompt)
  if (q.mostChosenWrongOption)
    row.lastChild.append(element('p', 'Most picked wrong answer: ' + q.mostChosenWrongOption.text, 'picked'))
  const count = element('p', '', 'count')
  count.append(element('b', `${q.missed} of ${q.asked}`), q.asked === 1 ? 'guest missed this' : 'guests missed this',
    q.inCurrentQuiz ? '' : ', in an earlier quiz')
  row.append(count)
  return row
}

function updateRow({ id, reservation, message }) {
  const row = element('div', '', 'update')
  const actions = element('div')
  const mark = button('Mark as sent', () => run('Marking as sent.', async () => {
    await request('updates/' + id + '/sent', {})
    row.remove()
    return reservation + ': marked as sent.'
  }, check))
  const hint = element('p')
  const copy = button('Copy message', async () => {
    try {
      await navigator.clipboard.writeText(message)
      copy.textContent = 'Copied'
      hint.textContent = ''
    } catch {
      copy.textContent = 'Copy message'
      hint.textContent = 'Select the message and copy it manually.'
    }
  })
  actions.append(mark, copy)
  row.append(element('h3', reservation), ruleText(message), actions, hint)
  return row
}

function showUpdates({ toSend, skipped }) {
  messages.replaceChildren(...toSend.map(updateRow))
  if (!skipped) return
  if (!toSend.length) {
    const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    messages.append(element('p', `Checked at ${time}. Nobody needs an update.`))
  }
  if (!skipped.length) return
  const reasons = element('div', '', 'skipped')
  for (const [reason, guests] of Map.groupBy(skipped, guest => guest.reason)) {
    const who = guests.length > 4 ? guests.length + ' guests' : guests.map(g => g.reservation).join(', ')
    const line = element('p')
    line.append(element('strong', who), ': ' + reason[0].toLowerCase() + reason.slice(1))
    reasons.append(line)
  }
  messages.append(reasons)
}

async function refresh() {
  const [quiz, guests, { questions }, updates] = await Promise.all([
    request(building() + '/quiz'), request(building() + '/results'), request(building() + '/missed-questions'),
    request(building() + '/updates')
  ])
  find('#updates').hidden = !guests.length
  showUpdates(updates)
  hasQuiz = !!quiz
  find('#about').hidden = !hasQuiz
  const summary = find('#summary')
  if (quiz) {
    select.selectedOptions[0].textContent = quiz.title
    const built = new Date(quiz.createdAt.replace(' ', 'T') + 'Z')
    const date = built.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const time = built.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    const { llm, rules } = quiz.report.core
    find('#built').textContent = `Quiz built ${date}, ${time}: ${llm} ${llm === 1 ? 'question' : 'questions'} written by AI, ${rules} from the rules text.`
    const n = guests.filter(g => g.status === 'review at check-in').length
    summary.textContent = n === 0 ? 'Nobody needs rules explained right now.'
      : n === 1 ? '1 guest needs rules explained at check-in.' : n + ' guests need rules explained at check-in.'
  } else summary.textContent = 'No quiz yet. The first link builds it.'

  // Results arrive newest first. A stable sort keeps that order within each status.
  const rank = ['review at check-in', 'in progress', 'not started', 'passed']
  guests.sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status))
  const list = find('#guests'), missed = find('#missed')
  list.replaceChildren(...guests.map(guestRow))
  if (!guests.length) list.append(element('p', 'No guest links yet. Create the first one above.'))
  missed.classList.toggle('plaque', questions.length > 0)
  missed.replaceChildren(...questions.map(missedQuestion))
  if (!questions.length) missed.append(element('p', 'No missed answers on first attempts yet.'))
  find('#reservation').hidden = find('#reports').hidden = false
}

function clearReports() {
  find('#summary').textContent = ''
  find('#updates').hidden = true
  messages.replaceChildren()
  updateStatus.textContent = ''
  find('#reservation').hidden = find('#reports').hidden = find('#about').hidden = true
}

async function run(message, action, control = select) {
  const status = control === check ? updateStatus : control.form === send ? linkStatus : find('#status')
  find('#status').textContent = linkStatus.textContent = updateStatus.textContent = ''
  status.textContent = message
  status.className = 'busy'
  status.scrollIntoView({ block: 'nearest' })
  find('#error').replaceChildren()
  find('#link').replaceChildren()
  const controls = document.querySelectorAll('button, select, input')
  controls.forEach(node => { node.disabled = true })
  try {
    status.textContent = await action() || ''
  } catch (error) {
    status.textContent = ''
    if (error.status === 401) {
      clearReports()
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
  clearReports()
  send.reset()
  run('Loading guest results', refresh)
}
check.onclick = () => run('Reading the rules page. If a rule was reworded, this can take up to two minutes.', async () => {
  showUpdates(await request(building() + '/updates', {}))
}, check)
rebuild.onclick = () => run('Building a new quiz. This usually takes under a minute. Keep this page open.', async () => {
  await request(building() + '/quizzes', { force: true })
  await refresh()
  return 'New quiz ready. Guests who already started keep their questions.'
}, rebuild)
send.onsubmit = event => {
  event.preventDefault()
  const message = hasQuiz ? 'Preparing the link.' : "Building this building's first quiz. This usually takes under a minute."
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
