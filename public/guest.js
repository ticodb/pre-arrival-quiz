import { api, button, element, entry, errorMessage, find, rulesBySection, ruleText, showError } from './shared.js'
import { symbol } from './symbols.js'

const step = find('#step'), feedback = find('#feedback'), action = find('#action')
const path = 'attempts/' + location.pathname.split('/').pop()

function focus(node) {
  node.tabIndex = -1
  node.focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

// Drop floating-point noise before rounding down (1.16 * 25 is just under 29).
const percent = value => Number((value * 25).toPrecision(15))

function result({ building, questions, score, passMark, passed, canRetake }) {
  const heading = element('h1', passed ? "You're all set for " + building : 'A few rules to go over')
  const line = element('p', `You scored ${Math.floor(percent(score))}%. The goal is ${percent(passMark)}%.`, 'score')
  line.setAttribute('role', 'status')
  step.append(heading, line)
  if (!passed) step.append(element('p', 'This does not affect your booking. The front desk will go over these with you at check-in.'))

  const missed = rulesBySection(questions.filter(q => q.answer.points < 4)
    .map(q => ({ section: q.section, rules: q.answer.rules })))
  if (missed.size) {
    const plaque = element('section', '', 'plaque')
    plaque.append(element('h2', 'Rules to review'))
    for (const [section, rules] of missed) plaque.append(entry(section, rules))
    step.append(plaque)
  } else step.append(element('p', 'You know the rules that matter for your stay. See you at check-in.'))

  const known = element('ul')
  for (const section of new Set(questions.map(q => q.section))) {
    if (missed.has(section)) continue
    const item = element('li')
    item.append(symbol(section), section)
    known.append(item)
  }
  if (known.childElementCount) step.append(element('h2', 'Rules you know'), known)
  if (canRetake) {
    step.append(element('p', 'You can try once more.', 'again'))
    action.append(button('Try again', async event => {
      event.currentTarget.disabled = true
      try {
        const next = await api(path + '/retake', 'POST')
        location.assign('/q/' + next.id)
      } catch (error) { failed(error) }
    }))
  }
  focus(heading)
}

function show(attempt) {
  const { building, questions } = attempt
  const q = questions.find(item => !item.answer)
  step.replaceChildren()
  feedback.replaceChildren()
  action.replaceChildren()
  find('#error').replaceChildren()
  find('#intro').textContent = ''
  find('header').firstElementChild.replaceWith(element(q ? 'h1' : 'strong', building))
  find('#progress').textContent = q ? `Question ${q.position} of ${questions.length}` : ''
  document.body.style.setProperty('--step', q ? q.position - 1 : questions.length)
  find('footer').classList.toggle('sticky', !!q)
  if (!q) return result(attempt)

  const count = ['Five', 'Six', 'Seven', 'Eight'][questions.length - 5]
  if (q.position === 1) find('#intro').textContent = count + ' quick questions about the house rules. It takes about two minutes.'
  const field = element('fieldset'), legend = element('legend', q.prompt)
  if (q.prompt.length > 110) field.className = 'long'
  const check = button('Check answer', submit)
  check.disabled = true
  field.append(legend, element('p', q.choose > 1 ? 'Choose ' + q.choose : 'Choose one'))
  const inputs = q.options.map(option => {
    const label = element('label'), input = element('input')
    input.type = q.choose > 1 ? 'checkbox' : 'radio'
    input.name = 'choice'
    input.value = option.id
    input.onchange = () => {
      const full = inputs.filter(i => i.checked).length === q.choose
      check.disabled = !full
      if (q.choose > 1) inputs.forEach(i => { i.disabled = full && !i.checked })
    }
    label.append(element('span', option.text), input)
    field.append(label)
    return input
  })
  step.append(field)
  action.append(check)
  focus(legend)

  async function submit() {
    const selected = inputs.filter(i => i.checked).map(i => i.value)
    check.disabled = field.disabled = true
    try {
      const saved = await api(path + '/answers/' + q.id, 'PUT', { selected })
      showAnswer(saved.questions[q.position - 1])
      action.replaceChildren(button(saved.score === null ? 'Next question' : 'See my result', () => show(saved)))
    } catch (error) { failed(error) }
  }
}

function showAnswer({ answer, section, prompt, options }) {
  const { points, rules, correct, selected } = answer
  const verdict = element('h2', points === 4 ? "That's right" : points ? 'Partly right' : 'Not quite')
  const plaque = element('section', '', 'plaque')
  plaque.append(symbol(section), element('h3', section), ...rules.map(ruleText))
  find('#intro').textContent = ''
  step.replaceChildren()
  feedback.append(verdict, plaque, element('p', prompt))
  for (const { id, text } of options) {
    const right = correct.includes(id), picked = selected.includes(id)
    if (!right && !picked) continue
    const row = element('div', '', right ? 'right' : 'wrong')
    const option = element('span', text)
    const label = right ? (picked ? 'Your answer: correct' : 'Correct answer') : 'Your answer: not correct'
    option.append(element('strong', label))
    row.append(option)
    feedback.append(row)
  }
  focus(verdict)
}

function failed(error) {
  action.replaceChildren()
  showError(error, load)
  find('#error').scrollIntoView({ block: 'nearest' })
}

async function load() {
  try {
    const attempt = await api(path)
    if (attempt.retakeId) return location.replace('/q/' + attempt.retakeId)
    show(attempt)
  } catch (error) {
    if (step.hasChildNodes()) return failed(error)
    const [title, ...detail] = errorMessage(error).split('. ')
    const plaque = element('section', '', 'plaque')
    plaque.append(symbol(''), element('h1', title), element('p', detail.join('. '), 'rule'))
    find('#error').replaceChildren(plaque)
    action.replaceChildren()
    find('#intro').textContent = ''
    if (error.status !== 404) action.append(button('Try again', load))
  }
}
load()
