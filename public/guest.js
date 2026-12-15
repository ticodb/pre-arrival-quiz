import { api, button, element, find, showError } from './shared.js'

const step = find('#step'), feedback = find('#feedback')
const path = 'attempts/' + location.pathname.split('/').pop()

function focus(node) {
  node.tabIndex = -1
  node.focus()
  node.scrollIntoView({ block: 'nearest' })
}

// Drop floating-point noise before rounding down (1.16 * 25 is just under 29).
const percent = value => Number((value * 25).toPrecision(15))

function show(attempt) {
  const { building, questions, score, passMark, passed, canRetake } = attempt
  step.replaceChildren()
  feedback.replaceChildren()
  find('#error').replaceChildren()
  const q = questions.find(item => !item.answer)
  const count = ['Five', 'Six', 'Seven', 'Eight'][questions.length - 5]
  find('h1').textContent = q ? building : passed ? "You're all set for " + building : 'A few rules to go over'
  find('#intro').textContent = q ? (q.position === 1
    ? count + ' quick questions about the house rules. It takes about two minutes.' : '')
    : `You scored ${Math.floor(percent(score))}%. The goal is ${percent(passMark)}%.`
  if (!q) {
    if (!passed) step.append(element('p', 'This does not affect your booking. The front desk will go over these with you at check-in.'))
    const missed = questions.filter(item => item.answer.points < 4).flatMap(item => item.answer.rules)
    if (missed.length) step.append(element('h2', 'Rules to review'))
    else step.append(element('p', 'You know the rules that matter for your stay. See you at check-in.'))
    for (const rule of new Set(missed)) step.append(element('blockquote', rule))
    if (canRetake) step.append(button('Try again', async event => {
      event.currentTarget.disabled = true
      try {
        const next = await api(path + '/retake', 'POST')
        location.assign('/q/' + next.id)
      } catch (error) { showError(error, load) }
    }))
    focus(find('h1'))
    return
  }

  const field = element('fieldset'), legend = element('legend', q.prompt)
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
    label.append(input, element('span', option.text))
    field.append(label)
    return input
  })
  const progress = element('progress')
  progress.max = questions.length
  progress.value = q.position
  progress.setAttribute('aria-label', 'Question number')
  step.append(element('strong', `Question ${q.position} of ${questions.length}`), progress, field, check)
  focus(legend)

  async function submit() {
    const selected = inputs.filter(i => i.checked).map(i => i.value)
    check.disabled = field.disabled = true
    try {
      const saved = await api(path + '/answers/' + q.id, 'PUT', { selected })
      const { correct, points, rules } = saved.questions[q.position - 1].answer
      for (const input of inputs) {
        if (correct.includes(input.value)) {
          input.parentNode.className = 'right'
          input.nextSibling.append(element('strong', input.checked ? 'Your answer: correct' : 'Correct answer'))
        } else if (input.checked) {
          input.parentNode.className = 'wrong'
          input.nextSibling.append(element('strong', 'Your answer: not correct'))
        }
      }
      check.remove()
      const verdict = element('h2', points === 4 ? "That's right" : points ? 'Partly right' : 'Not quite')
      if (points === 4) verdict.className = 'success'
      if (points === 0) verdict.className = 'miss'
      feedback.append(verdict, element('strong', 'The house rule'))
      for (const rule of rules) feedback.append(element('blockquote', rule))
      feedback.append(button(saved.score === null ? 'Next question' : 'See my result', () => show(saved)))
      focus(verdict)
    } catch (error) { showError(error, load) }
  }
}

async function load() {
  try {
    const attempt = await api(path)
    if (attempt.retakeId) return location.replace('/q/' + attempt.retakeId)
    show(attempt)
  } catch (error) { showError(error, load) }
}
load()
