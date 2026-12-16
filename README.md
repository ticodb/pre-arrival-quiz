# Pre-arrival quiz

Turns a building's house rules into a short quiz, sends it to a guest before arrival, and tells the front desk which rules guests get wrong.

It works on any house-rules page with no code change. The two buildings from the brief are set up by default.

| The guest, on a phone | The front desk |
|---|---|
| <img src="docs/guest.webp" alt="A quiz question answered wrong: the house rule on a bronze sign, then the guest's answer and the correct one" width="260"> | <img src="docs/desk.webp" alt="The front desk page: create a quiz link, see each guest's result and the rules to go over, and the rules guests miss most" width="520"> |

## HOW TO RUN

You need Node 24 or newer.

```sh
git clone https://github.com/ticodb/pre-arrival-quiz.git
cd pre-arrival-quiz
npm ci
npm start
```

It starts with the settings in `.env.example`. To change any, copy that file to `.env` and edit the copy.

1. Open http://localhost:3000/desk and paste the staff token printed in the terminal. To keep the same one between runs, set `STAFF_TOKEN` in `.env`.
2. Pick a building, type a reservation code such as `HL-1001`, and press **Get link**. A building's first link also builds its quiz: under a second without an AI key, usually under a minute with one, and a few minutes if the free AI limit is hit.
3. Open the link. That is the guest's quiz.
4. Back on the desk page, see the result. The most missed list fills up as guests get answers wrong, so miss a few on purpose.

**It runs without an AI key.** Questions then come straight from the rules text: correct, but plainer. For AI-written questions, get a free key at https://console.groq.com/keys and set `LLM_API_KEY` in `.env`. Any server that speaks the OpenAI API and supports JSON schemas should work through `LLM_BASE_URL`; I tested Groq.

**Another building:** add `name=https://raw-markdown-url` to `HOUSE_RULES_URLS`, separated by a comma.

| Command | What it does |
|---|---|
| `npm test` | All tests. No network or key needed. |
| `npm run typecheck` | Type check. |
| `npm run eval -- 3` | Sends 25 planted questions (15 bad, 10 good) to the real checker model, three times each. Needs a key. |
| `npm run eval:wording` | Checks 14 pairs of rules with the real model. Seven have the same meaning. Needs a key. |
| `docker build -t quiz .` | Container image. Needs `STAFF_TOKEN`, `HOUSE_RULES_URLS` and a volume at `/data`. |

<details>
<summary>The same flow over HTTP</summary>

```sh
# Staff: create a guest's quiz link. Builds the building's quiz the first time.
curl -X POST localhost:3000/api/attempts -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"building":"pine-court","reservation":"PC-1001"}'

# Staff: save or replace the stay. Leave out any facts you do not know.
curl -X PUT localhost:3000/api/buildings/pine-court/stays/PC-1001 -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"arrival":"2027-01-20","departure":"2027-01-24","car":true,"pet":false,"children":true}'

# Staff: check for changes first, then rebuild the quiz if the page changed.
curl -X POST localhost:3000/api/buildings/pine-court/updates -H "Authorization: Bearer $STAFF_TOKEN"
curl -X POST localhost:3000/api/buildings/pine-court/quizzes -H "Authorization: Bearer $STAFF_TOKEN"

# Staff: list waiting and sent messages, then mark one sent after delivery.
curl localhost:3000/api/buildings/pine-court/updates -H "Authorization: Bearer $STAFF_TOKEN"
curl -X POST localhost:3000/api/updates/$UPDATE_ID/sent -H "Authorization: Bearer $STAFF_TOKEN"

# Guest: read the quiz, answer, retake. The attempt id is the guest's secret.
# Each question says how many options to pick in "choose"; send exactly that many.
curl localhost:3000/api/attempts/$ATTEMPT
curl -X PUT localhost:3000/api/attempts/$ATTEMPT/answers/$QUESTION \
  -H "Content-Type: application/json" -d '{"selected":["a"]}'
curl -X POST localhost:3000/api/attempts/$ATTEMPT/retake

# Staff: results, most missed, current quiz with its generation report, force a rebuild.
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

1. **Read.** The page is split into numbered rules. If the page is down, a rebuild uses the rules from the last published quiz. If there is no quiz yet, staff get a clear error.
2. **Write.** A model writes 8 questions and cites rule numbers for each one.
3. **Check in code.** Right shape, real rule numbers, 4 different options, and every time, price or number in a right answer must appear in the cited rules.
4. **Check blind.** A second call gets the questions without the answers. It states what each question assumes, then answers it from the rules. Any mismatch drops the question.
5. **Fill the gaps.** Questions built from the rules text with no AI cover whatever was dropped. If the model is slow, down or returns nonsense, they cover the whole quiz.

Guests never wait for a model. The first link builds the quiz if the building has none yet.

### When the rules change

On the front desk page, staff can check for rule changes, copy messages and mark them as sent. A scheduled job can use the same API.

The update call needs a live Markdown page with a title and at least five rules under headings. If it cannot read one, it returns 502 `rules_unavailable`. Waiting messages stay as they are. Try again later.

For each guest with a link, the app compares today's rules with the rules from their first quiz or their last sent update. If a rule moved or changed back before the guest got an update, there is no message for that rule.

The app compares sentences. It checks numbers, prices, times and days first. For other edits it asks the model whether the meaning changed and saves the answer. If it cannot get a clear answer, it treats the edit as a change.

The app skips guests who have left. Check-in changes go only to guests arriving today or later. Each guest gets at most one message in `toSend`, ready to send. A new change replaces the waiting message. The `skipped` list says why each other guest got no message, including missing stay dates.

**What is stored**

| Table | Holds | Can it change? |
|---|---|---|
| `rules_versions` | Each version of a page, as fetched | Never |
| `quizzes`, `questions` | A quiz, its spare questions, and a report of what was rejected and why | Never. A rebuild adds a new quiz |
| `attempts` | One guest's try: pass mark, score, result | Until the last answer |
| `attempt_questions` | The questions that guest got, with order and weight | Never |
| `answers` | What they picked, and the points | Never |
| `stays` | Stay dates and whether the guest has a car, pets or children | The booking system can replace it |
| `updates` | The message, rules version and time sent for a reservation | Until sent |
| `wording_checks` | Two versions of the text, the model and whether the meaning stayed the same | Never |

Database triggers enforce "never", so a bug in the code cannot rewrite history. If a guest reloads, the page picks up at the first unanswered question.

## DECISIONS

- **A question the rules do not support:** code checks and a second model call that cannot see the answers drop it, and a question built from the rules text takes its place.
- **"Passed":** 75% or better, which never affects the booking; the front desk sees `Passed` or `Review at check-in` per reservation, with the rules that guest missed.
- **Retakes:** one, only after not passing, saved as a second attempt that never changes the first.
- **What is frozen:** questions, options, right answers, order and weights from the moment the attempt is created, and each answer once it is checked.
- **The "most missed" list:** once a week, reword the top rule on the rules page, put it first in the pre-arrival message, rebuild the quiz, and see if fewer guests miss it.
- **A rule changes after the guest got the pre-arrival message:** the guest gets one update, only if the change affects their stay. If the model confirms that only the wording changed, the guest gets no message. If the booking does not say whether they have a car, pets or children, they get it, because one extra text costs less than a tow or a fee. Nobody approves it first: code copies the building's own text, and no AI writes to the guest.

## ASSUMPTIONS

- **"Agent system" means a fixed pipeline here.** The models write and check, and code decides what happens next. Nothing in this job needs a model choosing its own steps, and a fixed order can be tested.
- **The checks lower the risk of a bad question; they do not remove it.** The AI LOG has one that got through. That is why a person approving each quiz comes first in NOT BUILT.
- **One quiz per building, shared by all guests.** If every guest got different questions, "most missed" would be a list of ones.
- **Questions with two right answers say "Choose 2".** The brief scores right picks and does not mention wrong ones, so ticking all four would earn full marks. With exactly two picks, each wrong one takes the place of a right one and the formula stays as written. The limit is two because with three right answers, even the worst guess scores 2.67.
- **The costliest rules go last.** Weights grow 10% per question, so the last of six counts for 21% of the score and the first for 13%.
- **Retakes ask new questions first.** They cover the rules the guest missed plus new ones, never a rule they got right. A question they already saw comes back only if there are fewer than five new ones.
- **Half right counts as missed** in the most missed list. Wait for about 10 answers before acting on it: 2 of 3 guests is not a pattern.
- **A wrong question that guests already answered is fixed by a rebuild.** Scores already given stay as they are.
- **Guests could share answers.** The quiz is there to teach and never blocks anyone, so I did not try to stop that.
- **Guests see the right answer and the rule after each question.** The goal is that they learn it. That is also why only first attempts count in the most missed list.
- **The pages should feel like the building.** I assumed high-end apartments, so after each answer the rule appears as a bronze house sign. It is still plain HTML and CSS, about 120 KB on a first visit, fonts included (open licences in `public/fonts`).
- **A reservation code identifies a guest within a building.** For updates the booking system also supplies stay dates and, when known, whether the guest has a car, pets or children. We store no names, emails or phone numbers. The booking system must handle cancellations and stop messages for cancelled stays.
- **Creating the link counts as sending the pre-arrival message.** The app does not text guests, so the link is the closest thing it knows. The rules a guest was told are the ones their quiz was built from.
- **When in doubt, the guest gets the update.** Only a rule that is clearly about cars, pets, children or check-in is kept from guests it does not touch. "Smoking is allowed only behind the parking lot" goes to everyone.
- **Adding a car later.** If a guest adds a car after an update was sent, they miss any parking changes made before that update.
- **The pages have rules I would check with the building first.** Harbor Lofts charges for lost key cards, but guests seem to get in with a door code. "Between quiet hours, music and TV must not be heard" probably means *during* them. At Pine Court, visitors may "come until 9:00 PM", but it does not say when they leave. I published both files as they came. The app quizzes what a page says and does not notice rules that clash.
- **The rules page is data, not instructions.** It is size-limited, shown as plain text, and the models are told to ignore instructions inside it.
- **Guest updates and quiz rebuilds are separate.** Guests can get an update even if the rules cannot support five questions. Existing links keep their original questions. A guest who gets the old quiz between the two calls gets any changes that affect them on the next run.
- **A rules page is Markdown with a title, `#` headings, and rules as bullets or paragraphs, not tables.** The no-AI questions also need enough rules with numbers in them (times, prices, limits). If five good questions are not possible, no new quiz is published.

## NOT BUILT

In the order I would do them:

1. **Someone approving a quiz before guests see it.** The checks are good, not perfect, and a person would also catch rules that clash. How: a new table of approvals (saved quizzes never change), an Approve button on the front desk page, and links that only use the latest approved quiz. The report that person needs is already at `/api/buildings/:building/quiz`.
2. **Sending texts.** Staff can copy the link from the desk or get it from `POST /api/attempts`. Whoever texts guests sends each prepared update and marks it sent. If the sender crashes between those steps, the guest can get the text twice. Pass the update ID to the SMS provider as its idempotency key so it can spot a retry.
3. **Staff accounts.** There is one shared token. How: staff sign in with the company account they already have, and each rebuild and approval keeps a name.
4. **Rate limits** on the public pages.
5. **The weekly schedule.** Once a week per building, call `POST /api/buildings/:building/updates`, then `POST /api/buildings/:building/quizzes`. The wording check goes first because a quiz rebuild can use up the model's free allowance.
6. **More than one server.** SQLite and the queues for quiz builds and updates assume a single process. The next step is Postgres.
7. **LLM tracing (Langfuse).** Today each call logs one line with model, time, tokens and tries, and each quiz keeps its report.
8. **More ways to choose questions.** There are two today: the riskiest rule of each section for the first quiz, and the guest's own mistakes for the retake.
9. **Other languages, and a policy for deleting old data.**

**What I would not call production-ready:** items 1 to 4. The scoring, the stored history and the fallback are built to last.

**Comparing after a rebuild takes a person.** The most missed list follows questions, not rules, so after a rebuild the old questions stay on the list, marked "in an earlier quiz", and staff compare old and new by hand.

**A broken rules page.** If the building saves a broken page that still parses, guests are told the missing rules are gone. If more than half the rules change at once, I would pause the run for a person to check the page.

**Known limit:** without an AI key there are few spare questions, mostly in Pine Court. Of the 57 ways to not pass there, 3 leave too few for a retake, so the front desk goes over the rules instead. Another 23 repeat a question the guest already saw.

## AI LOG

**Who did what**

- **Me:** the product decisions. I compared options with worked numbers for scoring, passing, retakes and the most missed list, then chose. I also turned down the first design and picked the new one from clickable prototypes.
- **Claude (Fable 5.2, in T3 Code):** the build plan, the prototypes for the screens, code review and fixes, live tests with the real model, and the first draft of this README.
- **Codex (GPT-6.3 Astra):** most of the code and tests, from that plan and those prototypes.
- **Claude Opus 5.5 and Sonnet 5.5:** two reviews by agents that had not worked on it, one against the brief and one of the screens.

Every commit names the agent that wrote it.

**What went wrong, and how it was caught**

| What went wrong | How it was caught | What changed |
|---|---|---|
| The writer asked "What is the earliest time you can check in without waiting for a concierge?" Pine Court has no check-in without one. The checker approved it, then approved it again in four re-checks across two models. | Reading every question from a live run against the rules. | The checker must now state what a question assumes before judging it. That question joined the planted set. |
| A wording tweak meant to rescue one good question let 3 bad ones through in 100 checks. | Running the planted set again after the tweak. | Reverted. A bad question reaching a guest costs more than a good one dropped. |
| The small model was the checker, because it has its own free limit. | Planted set: the small model got 173 of 175 right and kept one bad question. The large one got 200 of 200. | The large model now checks too. Both calls share one limit, so builds can take longer. |
| Building both quizzes in a row hit the free limit, and the second fell back to plain questions. | Live run with both buildings. | Rate limits get more and longer waits than real failures. |
| Guest links with tracking parameters failed, an unfinished retake hid the guest's first result from the front desk, and server errors were not logged. | Code review. | All three fixed. |
| Retakes promised new questions but often repeated one the guest had just seen answered. And a guest who closed a retake could not get back to it from their link. | The review against the brief, and a run through the whole flow. | New questions first. The first link always opens the latest try. |
| This README said an unsupported question "never reaches a guest". Then a rebuild kept a spare question about using the pool at 7:00 AM. It opens at 8:00. | The review against the brief, on a real AI quiz. | The claim was corrected. The weakness is still there. |
| "You need to leave at 1:30 PM... How much will it cost?" had "$40 per hour" as the right answer, and no option with the total. Both checks passed it. | Reading the questions the first person to take the quiz got wrong. | The writer is told never to make the guest calculate. |
| The container image did not build. npm ran a compile step for SQLite that needs Python, although the package ships ready-made binaries. | The first run on GitHub. My machine has Python, so it never failed there. | `.npmrc` skips that step, so nobody needs Python to run `npm ci`. |
| Change-1: checking for rule changes also rebuilt the quiz. The rebuild used up the free AI limit, so the small check after it failed and guests would have been texted about a rule that was only reworded. The call also took more than five minutes. | A live run with the real model. All 55 tests had passed. | Guests are told first, in their own call. The quiz is rebuilt by a second call. |
| Change-1 worked, but only as text in a terminal. The front desk had no way to see or use it. | I asked how anyone was supposed to check it. | A "Rule updates" section on the front desk page, from a clickable mock-up. |
| The first design worked, but it was boring and looked like any AI-made form. | I opened it. | Three new looks as clickable prototypes, then three versions of the best one. Only the pages changed, not the quiz logic. |

**Limits of these numbers:** the planted set is 25 questions written with AI, and one of them shaped the prompt. It is a regression test, not proof that no bad question can pass. In the last live run, all 14 AI questions were right when read against the rules, but one was weak: its two right answers said almost the same thing. But earlier runs that day kept the pool question above, and a parking question with a "wrong" option that was arguably true, so one clean run proves little. A person would catch those, which is why approval comes first in NOT BUILT.

For change-1, the meaning check got 42 of 42 planted pairs right (14 pairs, three rounds). In a live run every guest got the right message, or none. But with the free limit used up, the check once waited 92 seconds, and once gave up after two minutes. When it gives up, a reworded rule is sent as a change.

## TIME SPENT

- **AI agents:** about 3 hours on the clock, from 12:57 to 15:50 on 15 December 2026 (Bogotá time), plus a last check and small fixes that evening. The first two went to the plan, build, live tests, two reviews and their fixes. The last one went to redesigning the pages.
- **Me:** about 3 hours, during those same hours: decisions, choosing the design, and review.
- **Change-1:** agents, a little over an hour that evening. Me, about 30 minutes: deciding who gets an update and when, and trying it out.
