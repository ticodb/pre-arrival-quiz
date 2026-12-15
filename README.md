# Pre-arrival quiz

Turns a building's house rules into a short quiz, sends it to a guest before arrival, and tells the front desk which rules guests get wrong.

It works on any house-rules page with no code change. The two buildings from the brief are set up by default.

## HOW TO RUN

You need Node 24 or newer.

```sh
git clone https://github.com/ticodb/pre-arrival-quiz.git
cd pre-arrival-quiz
npm ci
cp .env.example .env
npm start
```

1. Open http://localhost:3000/desk and paste the staff token printed in the terminal. Set `STAFF_TOKEN` in `.env` to keep the same one between runs.
2. Pick a building, type a reservation code such as `HL-1001`, and press **Get link**.
3. Open the link. That is the guest's quiz.
4. Back on the desk page, see the result and the most missed rules.

**It runs without an AI key.** Questions then come straight from the rules text: correct, but plainer. For AI-written questions, get a free key at https://console.groq.com/keys and set `LLM_API_KEY`. Any server that speaks the OpenAI API and supports JSON schemas should work through `LLM_BASE_URL`; I tested Groq.

**Another building:** add `name=https://raw-markdown-url` to `HOUSE_RULES_URLS`, separated by a comma.

| Command | What it does |
|---|---|
| `npm test` | All tests. No network or key needed. |
| `npm run typecheck` | Type check. |
| `npm run eval -- 3` | Sends 25 planted questions (15 bad, 10 good) to the real checker model, three times each. Needs a key. |
| `docker build -t quiz .` | Container image. Needs `STAFF_TOKEN`, `HOUSE_RULES_URLS` and a volume at `/data`. |

<details>
<summary>The same flow over HTTP</summary>

```sh
# Staff: create a guest's quiz link. Builds the building's quiz the first time.
curl -X POST localhost:3000/api/attempts -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"building":"pine-court","reservation":"PC-1001"}'

# Guest: read the quiz, answer, retake. The attempt id is the guest's secret.
curl localhost:3000/api/attempts/$ATTEMPT
curl -X PUT localhost:3000/api/attempts/$ATTEMPT/answers/$QUESTION \
  -H "Content-Type: application/json" -d '{"selected":["a"]}'
curl -X POST localhost:3000/api/attempts/$ATTEMPT/retake

# Staff: results, most missed, current quiz with its generation report, rebuild.
curl localhost:3000/api/buildings/pine-court/results -H "Authorization: Bearer $STAFF_TOKEN"
curl localhost:3000/api/buildings/pine-court/missed-questions -H "Authorization: Bearer $STAFF_TOKEN"
curl localhost:3000/api/buildings/pine-court/quiz -H "Authorization: Bearer $STAFF_TOKEN"
curl -X POST localhost:3000/api/buildings/pine-court/quizzes -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"force":true}'
```

</details>

## HOW IT WORKS

```
rules page -> numbered rules -> writer model -> code checks -> checker model -> quiz
                           \-> questions built from the text, no AI -----------/
```

1. **Read.** The page is split into numbered rules. If it is down, the last good copy is used.
2. **Write.** A model writes 8 questions and cites rule numbers for each one.
3. **Check in code.** Right shape, real rule numbers, 4 different options, and every time, price or number in a right answer must appear in the cited rules.
4. **Check blind.** A second call gets the questions without the answers. It states what each question assumes, then answers it from the rules. Any mismatch drops the question.
5. **Fill the gaps.** Questions built from the rules text with no AI cover whatever was dropped. If the model is slow, down or returns nonsense, they cover the whole quiz.

Guests never wait for a model. The quiz is built when staff create the first link.

**What is stored**

| Table | Holds | Can it change? |
|---|---|---|
| `rules_versions` | Each version of a page, as fetched | Never |
| `quizzes`, `questions` | A quiz, its spare questions, and a report of what was rejected and why | Never. A rebuild adds a new quiz |
| `attempts` | One guest's try: pass mark, score, result | Until the last answer |
| `attempt_questions` | The questions that guest got, with order and weight | Never |
| `answers` | What they picked, and the points | Never |

Database triggers enforce "never", so a bug in the code cannot rewrite history. If a guest reloads, the page picks up at the first unanswered question.

## DECISIONS

- **A question the rules do not support:** it never reaches a guest. It is dropped, the reason is saved in the quiz report, and a question built from the rules text takes its place.
- **"Passed":** 3 out of 4 or better (75%). With six questions, that means at most one full miss. It never affects the booking. The front desk sees `Passed` or `Review at check-in` per reservation, with the exact rules that guest missed, even if they passed.
- **Retakes:** one, only after not passing. It asks about the missed rules plus new ones, never a rule the guest got right. The first attempt is never changed.
- **What is frozen:** questions, options, right answers, order and weights, from the moment the attempt is created. Each answer is final once checked.
- **The "most missed" list:** once a week, take the top rule, reword it on the rules page, move it to the top of the pre-arrival message, rebuild the quiz, and see if fewer guests miss it. Wait for about 10 answers first: 2 of 3 guests is not a pattern.

## ASSUMPTIONS

- **One quiz per building, shared by all guests.** If every guest got different questions, "most missed" would be a list of ones.
- **Questions with two right answers say "Choose 2".** The brief scores right picks and does not mention wrong ones, so ticking all four would earn full marks. With a limit, each wrong pick takes the place of a right one and the formula stays as written. The limit is two because with three right answers, even the worst guess scores 2.67.
- **The costliest rules go last.** Weights grow 10% per question, so the last of six counts for 21% of the score and the first for 13%.
- **Guests see the right answer and the rule after each question.** The goal is that they learn it. That is also why only first attempts count in the most missed list.
- **A reservation code is enough to identify a guest.** No names, emails or phone numbers are stored.
- **The rules page is data, not instructions.** It is size-limited, shown as plain text, and the models are told to ignore instructions inside it.
- **When the rules change, staff rebuild the quiz.** Guests who already started keep the questions they were given.
- **A rules page has a title, headings, and enough rules with numbers in them** (times, prices, limits) for the no-AI questions. If five good questions are not possible, nothing is published.

## NOT BUILT

In the order I would do them:

1. **Someone approving a quiz before guests see it.** The checks are good, not perfect. The report they would need is already at `/api/buildings/:building/quiz`.
2. **Sending the link.** Staff copy it by hand. Next step: create it from the booking system and text it.
3. **Staff accounts.** There is one shared token.
4. **Rate limits** on the public pages.
5. **Rebuilding when the rules page changes.** The publish call does nothing if the page is the same, so a daily scheduled call is enough.
6. **More than one server.** SQLite and the lock that stops two builds at once both assume a single process. The next step is Postgres.
7. **LLM tracing (Langfuse).** Today each call logs one line with model, time, tokens and tries, and each quiz keeps its report.
8. **Other ways to choose questions.** Today: highest risk first, one per section. Retakes start from that guest's mistakes.
9. **Other languages, and a policy for deleting old data.**

**What I would not call production-ready:** items 1 to 4. The scoring, the stored history and the fallback are built to last.

**Known limit:** without an AI key, Pine Court has few spare questions. In 14 of the 57 ways to not pass, there are fewer than five new ones left, so no retake is offered and the front desk goes over the rules instead.

## AI LOG

**Who did what**

- **Me:** the product decisions. I compared options with worked numbers for scoring, passing, retakes and the most missed list, then chose.
- **Claude (Fable 5.2, in T3 Code):** the build plan, code review and fixes, live tests with the real model, and the first draft of this README.
- **Codex (GPT-6.3 Astra):** most of the code and tests, from that plan.

Every commit names the agent that wrote it.

**What went wrong, and how it was caught**

| What went wrong | How it was caught | What changed |
|---|---|---|
| The writer asked "What is the earliest time you can check in without waiting for a concierge?" Pine Court has no check-in without one. The checker approved it, then approved it again in four re-checks across two models. | Reading every question from a live run against the rules. | The checker must now state what a question assumes before judging it. That question joined the planted set. |
| A wording tweak meant to rescue one good question let 3 bad ones through in 100 checks. | Running the planted set again after the tweak. | Reverted. A bad question reaching a guest costs more than a good one dropped. |
| The small model was the checker, because it has its own free limit. | Planted set: the small model got 173 of 175 right and kept one bad question. The large one got 200 of 200. | The large model now checks too. Both calls share one limit, so builds can take longer. |
| Building both quizzes in a row hit the free limit, and the second fell back to plain questions. | Live run with both buildings. | Rate limits get more and longer waits than real failures. |
| Guest links with tracking parameters failed, because the plan said to validate every input. | Code review. | Extra parameters are ignored. |
| A guest who started a retake and left hid their first result from the front desk. | Code review. | The first result stays until the retake is finished. |
| Unexpected server errors were not logged. | Code review. | They are logged, without the guest's private link. |
| "You need to leave at 1:30 PM... How much will it cost?" had "$40 per hour" as the right answer, and no option with the total. Both checks passed it. | Reading the questions the first person to take the quiz got wrong. | The writer is told never to make the guest calculate. |
| The container image did not build. npm ran a compile step for SQLite that needs Python, although the package ships ready-made binaries. | The first run on GitHub. My machine has Python, so it never failed there. | `.npmrc` skips that step, so nobody needs Python to run `npm ci`. |

**Limits of these numbers:** the planted set is 25 questions written with AI, and one of them shaped the prompt. It is a regression test, not proof that no bad question can pass. In the last live run, all 15 AI questions had the right answer marked, but a parking question also had a "wrong" option that is arguably true. A person would catch that, which is why approval comes first in NOT BUILT.

## TIME SPENT

- **AI agents:** a little over 1 hour, from 12:57 to 14:07 on 15 December 2026 (Bogotá time): plan, build, review, live tests, README draft and the GitHub checks.
- **Me:** [TICO: YOUR HOURS HERE BEFORE SENDING]
