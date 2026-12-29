# Trials: is a team worth it?

Three agents use up your plans faster than one. A trial shows whether the result was worth that. Everybody builds the same small app from the same instruction in an empty folder, and at the end the same 13 points are tried out, whoever built it.

| | Who works |
|---|---|
| A | Claude Code alone |
| B | Antigravity alone |
| C | Codex alone |
| D | Claude Code and Codex as a team |
| E | All three as a team, with proposals of their own |
| F | One builds, the other reviews |
| G | All three, with one plan and no proposals |
| S | [The small test](#the-small-test) with all three. It has a task of its own, so it is not compared with the others |

An agent alone gets the instruction as it is, in one conversation of its own program. That is what you would do if you had only this one.

## Without AI and without cost

```
node trial/index.mjs                             A to E, once each
node trial/index.mjs --setups ABCDEFG --times 5  all of them, five times each
node trial/index.mjs --setups S                  rehearses the small test
```

The developers are scripts here. They write the same files, make the same two mistakes, and need a fixed time for each step. So this shows what working together costs and saves by itself: time, turns, messages and text. **It does not show whether real AIs give better results together.**

One measurement says little. With `--times`, the comparison shows the middle value, the lowest, the highest, the average and the standard deviation of every number. With fewer than five runs of a setup it says that they are too few. When the times of two setups overlap, it says that too, because then neither of them can be called faster.

## A live run

A live run uses the plans of your agents, so it never starts by itself:

```
node trial/index.mjs --live --setups E
```

This only looks. It says which agents are ready, what the run may use at most, and what is left of your plans as far as the programs tell it. No model is asked. At the end stands a code. Only with that code the run starts:

```
node trial/index.mjs --live --setups E --approved <code>
```

The code belongs to exactly this work. One more run, another model, also when you change it in the program itself, or a higher limit gives another code, so nothing can become bigger than what was agreed to.

| Limit | Without a word from you | Change it with |
|---|---|---|
| Turns of a team | 40 | `--turns` |
| Tokens of one run, without what is only read again from the cache | 1,500,000 | `--tokens` |
| Minutes of one run | 60 | `--minutes` |
| Share of each plan that stays with you, in percent | 30 | `--reserve` |

- API keys are never used, and neither is paid use beyond a plan. An agent that is signed in with a key keeps the run from starting.
- No turn begins beyond the limit of turns, also not when several agents want to begin at the same moment.
- Tokens are added up as soon as a program tells them, and running turns are stopped when the sum is reached. All three tell them after each answer of the model. **What a call used that is cut off while the model still answers, no program tells,** so the real use can be a little above the limit.
- A share of a plan can only be kept back when its program says how much is left. When it does not, only the other limits hold.
- When an agent is not ready, nothing starts. You get the reason, the version, the place of the program and the command that helps.
- When a plan reaches its limit in the middle, the run ends and says so. It does not wait for hours.

`--model codex=<name>` and `--effort codex=<level>` choose a model or an effort. Without them, each program uses what it is set to.

`--need` says what the model of an agent has to be: `antigravity=gemini`, `codex=openai`, `codex=gpt,reasoning`, `codex=model:<name>` or `codex=any`. Without it, the [usual rule](how-it-works.md#which-model-answers) counts. The preview shows the usual model of each program. When that is known to be a wrong one, nothing starts.

## The small test

`--live --setups S` is the cheapest way to see whether three real agents really work together. It was the first live run.

They build a very small task app. Each one has a fixed part, and one thing cannot be guessed: the developer of the server chooses three unusual words for the priority of a task, and does not write them into the shared interface.

| Agent | Has to |
|---|---|
| Claude Code | Build the server, share the interface, and answer the question about the words |
| Antigravity | Ask for the words, and build the page with the answer |
| Codex | Write the tests from the shared interface, without looking at the code of the server |

So the finished files show whether an answer arrived and was used. Ten steps are looked for in what was recorded, from the shared interface to the check of the whole app.

| Limit | |
|---|---|
| Turns of all agents together | 15 |
| Tokens, without what is only read again from the cache | 300,000 |
| Minutes | 15 |
| Corrections of each part | 1 |
| Share of each plan that stays with you | 30 percent |

**With the real agents, 150,000 tokens were not enough** in the first run. The second one [finished with 292,497](report.md#the-second-live-run). From both, about 282,000 are likely when every part is right at the first try, and about 36,000 more for each correction, so 300,000 are tight. 300,000 is a limit and no goal. `--tokens` sets another one.

It runs once and is never repeated by itself. When a limit ends it early, the report shows how far it came, and does not call it a success. All parts then lie together in a folder for trying out, and the report says how many points they meet there. This does not count as a result.

An unfinished run can go on. This says what that would do, and needs a code of its own:

```
node trial/index.mjs --live --setups S --continue <folder of the run>
```

Two runs of the same test beside each other, from their recordings:

```
node trial/compare.mjs <folder of the first run> <folder of the second run>
```

On a Mac, programs in the sandboxes of the agents can get stuck because of a fault of macOS 27.2. The preview tries that with a few harmless programs. When some get stuck, a live run does not start. `--anyway` starts it all the same. When none does, that is a good sign and no proof.

## The integration test

`--live --setups E` alone is the test of the whole integration. Antigravity gets the page, Claude Code the server and its API, and Codex the tests. The instruction leaves the names of the API open on purpose. So the one who builds the server has to settle them, and the others can only get them from there.

The report shows for each point what was recorded while it ran:

| Point | What counts as proof |
|---|---|
| The program of every agent was started | Its processes, seen in the list of the system |
| Signed in with its own plan | What the program says about its sign-in |
| The model is confirmed | In every turn, the name from the answers of the service or from the program, and it is what it has to be. One wrong model makes this a no. An unknown name, or one that is only called or set, leaves it open |
| Conversations of its own | Their numbers |
| Messages arrived | When and how each one arrived |
| Every required question was answered | Each question with its own answer. One reply never closes several, and an open question is named with its reason |
| What one said changed what another one built | Work after a message that used it, and the address of the API in files of others |
| Work at the same time | The seconds in which at least two had a running turn |
| Everybody changed files | Which files are from whom |
| The work was brought together | Merges and conflicts |
| The tests ran on the last version | The command and its result |
| A mistake went back and was corrected | Which part, why, and who. A run without a mistake has no occasion for this |
| The app does what was asked for | The 13 points, and two more about the priorities in the small test |

What an agent says about itself is no proof. A run with simulated developers or pretend models can never count as a live one: its report says so at the top, and the points about sign-in and models stay "Not shown".

### Seven answers instead of one

"It worked" can hide a lot. So the report answers seven questions, and a good answer to one never covers a bad answer to another:

1. Agent connectivity successful
2. Real model participation confirmed
3. Communication successful
4. Collaboration successful
5. Functional application successful
6. Fully verified
7. Partially verified

Because the model of Antigravity cannot be confirmed, the second answer is "could not be checked" for a run with it, and the run is "partially verified" at best. That takes nothing from the other answers. A run without real models can never be fully verified.

A **performance report**, `performance.md`, shows how it went: times, turns, messages, questions, files, tests, corrections, tokens, the use of your plans before and after, and what is still wrong. Each number stands under the way in which it is known: seen by simul ai, told by a program, estimated, or not available. One run allows no general statement.

A **timeline** shows what happened in order: who worked on what, who asked and answered, what was merged and what the tests said. It is made from recorded events. What a model thinks to itself is not in it.

## The 13 points

The server starts at the port it is told, there is a page, `api.json` says how the API is called, a new project is empty, a task can be added, ticked off and deleted, a task without a title is refused, a change to a missing task gives 404, tasks are still there after a new start, the page shows them in a real browser, HTML in a title does not run, and the project has tests of its own that pass.

The server only runs in the [locked box](safety.md#the-locked-box). The page is loaded in Chrome, Edge or Chromium, if one is there, against a small stand-in for the server and without internet. Nobody clicks in it. So whether the buttons work is only known from the tests of the project itself. Without a browser two points stay open, and an open point never counts as met.

## What is saved

Each run has a folder in `simul-ai-trials` in your home folder, or in the one that you name with `--out`:

| | |
|---|---|
| `report.md` | The evidence, the 13 points, the numbers, and the report of the team |
| `result.json` | The same for programs |
| `timeline.md` | What happened, in order, for runs of a team |
| `events.jsonl` | Everything that happened, for looking for the reason of a failure |
| `project/` | The finished app |
| `comparison.md`, one folder above | All runs beside each other |

The names of accounts are not in there, and the path of your home folder is written as `~`. What the programs do not tell, such as the tokens of some of them, stands there as unknown.

Computing time is measured twice a second over all programs of the run, and memory every two seconds. Short programs between two looks are missed, so both are lowest values. Memory that several programs share is counted once, on Linux and on a Mac. Where that is not possible, the report says so.
