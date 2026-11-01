# Warren voice: things to say, and how to read the log

Open the voice pill (Ctrl+Space, or the pill at the bottom of any page). The microphone stays on after each answer, so say the next thing without pressing anything. Esc or the Stop button stops Warren at once; Ctrl+Space turns the microphone off.

Everything below was checked against the built-in reader and the real decision model. Anything that changes money shows a card first: nothing is saved until you press Confirm.

## 1. Questions about your own records (answered from your data)

Every answer says which dates it used. Say "last month", "this week", "in October", "since January", "yesterday".

| Say | What you get |
|---|---|
| How much did I spend this month? | Total money out for the month |
| How much did I spend on groceries last month? | Total for that category (and what is inside it) |
| How much did I spend on Swiggy this week? | Total for that payee |
| How much did I spend on coffee this month? | Category "coffee" **or** any payment with "coffee" in its name |
| What was my biggest expense last month? | The largest payment, with date and payee |
| What are my top 5 expenses this month? | A ranked list |
| When did I last pay the electricity bill? | Date and amount of the latest match |
| Did I pay rent this month? | Yes or no, with the payment |
| How many times did I order from Zomato this year? | A count |
| Which category do I spend the most on? | Categories ranked by money out |
| Who did I pay the most last month? | Payees ranked |
| How much money came in this month? | Total money in |
| Compare this month with last month | Both totals and the difference |
| What is my balance in HDFC? / How much cash do I have? | Account balances |
| Show my last 5 transactions | The newest five |
| How am I doing on my budgets? | Budget progress |
| What is my net worth? | Net worth |
| How many of my transactions are uncategorised? | Count of payments with no category yet (all dates unless you say some) |
| Show me the uncategorised payments | The newest of them |
| How many accounts do I have? / How many bank accounts? | The count, with names |
| How many categories do I have? | The count |
| How much can I spend this month? | Left to spend |
| What bills are due this week? | Bills to pay |

If it finds nothing it says so and tells you the dates it searched, so you can tell a wrong date from a wrong word.

## 2. Things to ask it to do (a card appears; you confirm)

| Say | Result |
|---|---|
| Add 450 rupees for coffee | Money-out card for 450 |
| I spent 1200 on groceries | Money-out card in Groceries |
| Add 300 to groceries yesterday | Card dated yesterday |
| Record income of 50000 from salary | Money-in card |
| Set a budget of 5000 for groceries | Budget card |
| I want to set a budget of 20,000 for food and dining for December | Budget card for that month |
| Set a budget of 20000 for next month, then answer "food and dining" when asked which category | Warren asks one short question; your short answer completes the request |
| Set the groceries budget to 6000 for next month | Budget card for next month |
| Copy last month's budget to this month | Budget copy card |
| Create a category called Pets | Category card |
| Create a rule that puts Swiggy in dining out | Rule card |
| Change the category of the coffee payment to groceries | Recategorise card |
| Move the last transaction to dining out | Update card |
| Delete the last transaction | Delete card |

## 3. Things it does straight away (no card)

| Say | Result |
|---|---|
| Open the budgets page / go to transactions / take me to the dashboard / show my accounts / open settings | Opens that page |
| Switch to dark mode / switch to light mode | Changes the theme |
| Make a backup of my data / export my data | Opens Settings where it is done |
| What can you do? | Lists what Warren can do |

Goals, transfers and new accounts open the right page rather than making a card; fill them in there.

## 4. Conversation and stopping

1. Say "How much did I spend this month?". While Warren is answering, press **Esc** or **Stop**: the voice stops at once.
2. Say a second thing right after the answer, without touching anything. It should be heard and answered.
3. Stay silent for about 45 seconds: the microphone switches itself off and says so.
4. Say "stop" or "cancel" while Warren is speaking: it stops, and it also stops if you simply start talking over it. The microphone stays open while Warren speaks (louder sounds are needed), and anything that is only Warren's own voice coming back is dropped. Headphones make this most reliable.

## 5. The voice log (so errors can be found)

Settings → Voice → **Keep a voice log on this computer**. It is local only and digits are masked. It is **on** while we are testing; switch it off here, and it must default to off before any installer is built. Use **Download** to save it and **Clear** to empty it.

Each line is one event, with the time. What to look for:

| Event | Means |
|---|---|
| `listen_start` / `listen_stop` | The microphone opened / closed (with the reason) |
| `phrase_start` / `phrase_end` | You started / finished a sentence; `phrase_end` carries **what was heard** |
| `partial` | Live words while you speak |
| `send` / `ask` | The text sent to Warren |
| `answer` | The reply, with `debug.path` (which reader answered: data, rule, decision model, or the agent) |
| `speak` / `stop` | Reading aloud began / was stopped |
| `phrase_error`, `ask_error`, `mic_error`, `idle_stop` | Something went wrong, or the idle timer ended listening |

How to diagnose:

* **Heard wrongly** (`phrase_end` text is not what you said): dictation accuracy. Note the line; this is what justifies trying a larger speech model.
* **Heard right, answered wrongly**: look at `answer.debug.path` and `detail` to see which reader took it.
* **No `phrase_start` at all**: the microphone or the level is too low; check `mic_error` and `listen_start`.
* **Not listening after an answer**: look for `listen_stop` right after `answer` and its reason.

On Docker the file is `/data/logs/voice-debug.jsonl`; send me the last lines and I can read it.
