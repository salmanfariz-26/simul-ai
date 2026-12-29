# How simul ai works inside

This is for people who want to read or change the code. simul ai has no dependencies: it is Node.js and what comes with it, about 7,900 lines for the engine, 2,800 for the page and 2,200 for the classroom, with 7,900 lines of tests. The desktop app in `desktop/` is the only part that uses other packages, and it is only a window.

## The big picture

```mermaid
flowchart TB
  page[The page<br>public/] <-- live events and orders --> server[The server<br>server/]
  server --> team[The team<br>team/]
  team --> seats[Conversations<br>agents/]
  seats <--> agy[Antigravity<br>agy acp]
  seats <--> claude[Claude Code<br>claude -p]
  seats <--> codex[Codex<br>codex app-server]
  agy & claude & codex -- tools of simul ai --> team
  team --> repo[(Repository with a copy<br>for each agent)]
  team --> box[Locked box<br>box/]
  team --> store[(One file<br>of events)]
  team <-- encrypted line --> far[Agents on another computer<br>link/]
  repo --> folder[Your folder]
```

simul ai is plain code that follows rules. It never asks an AI to plan the order, to pass something on, or to decide whether something is finished. The agents do what needs thinking: proposing, planning, building, reviewing and answering.

| Folder | What it does |
|---|---|
| `server/` | The page and its orders. It only listens on this computer, and only answers a page that knows its pass word |
| `agents/` | One adapter for each program, and what they have in common. `guard.mjs` answers when a program asks "may I?" |
| `team/` | The work itself: plans, tasks, messages, memory, copies, tests, reviews, ways of working |
| `box/` | The locked box in which tests run |
| `link/` | Agents on another computer |
| `public/` | The page, without a framework and without a build step |
| `classroom/` | The first version of simul ai, for AIs with API keys |
| `desktop/` | The window, the installers and their tests |
| `example/` | The practice run and the example of the tests: a small app for tasks with a server, a page, saved data and tests |
| `bench/` | The measurements that the report shows |
| `trial/` | The same task for one, two and three agents, and the evidence of the live test. [Trials](trials.md) |

## The agents

Each program has its own language. The adapters turn all three into the same few steps and events, so the team does not care who is who.

| | Interface | A message in the middle of a turn | Stopping |
|---|---|---|---|
| Antigravity | Agent Client Protocol, `agy acp` | A second prompt in the same session | `session/cancel` |
| Claude Code | Lines of JSON in both directions, `claude -p` | A further user message | An `interrupt` message |
| Codex | JSON-RPC, `codex app-server` | `turn/steer` | `turn/interrupt` |

An adapter can start a conversation, continue one after a restart, run a turn, bring in a message, stop, close, check the sign-in, and read the limits of the plan and the list of models. What a program does not offer is said and not imitated. Every conversation has a process of its own, and when it ends, everything that it started ends too.

Each agent has two places:

- the **workplace**, where it builds. It has a copy of its own, and one task at a time.
- the **desk**, where it proposes, answers, reviews and discusses. It reads the exact version that is meant, and cannot change anything.

Both can work at the same moment. That is why nobody waits until a colleague has finished before they get an answer.

## Messages

The three programs reach simul ai through tools, over the [Model Context Protocol](https://modelcontextprotocol.io). simul ai runs the server for that on this computer, and each conversation gets a pass word of its own, so it always knows who is speaking.

The tools are `send_message`, `receive_messages`, `ask_agent`, `answer_message`, `share_interface`, `request_file`, `get_finished_work`, `request_review`, `report_problem`, `request_assistance`, `update_task`, `save_decision`, `get_project_status` and `get_shared_decisions`.

A message reaches the other agent in one of three ways, and which one it was is written down and shown:

1. **Live.** It goes into the turn that is running. The agent reads it before its next step.
2. **With a tool.** It comes with the answer of the next simul ai tool that the agent uses.
3. **With the next turn.** It stands at the beginning of the next instruction.

Every tool has an effect. Some examples: a question starts a turn at the desk of the other agent, and the answer comes back into the same step of the one who asked. A new version of an interface is told to everybody who read the old one. A reported mistake opens the finished task again and gives it back to its author.

**What became of each message** is followed to its end (`team/track.mjs`). Each one has a kind: informational, optional or required question, blocking dependency, interface request, review request, correction request, or critical requirement. And it has a state: created, queued, delivered, acknowledged, answered, resolved, expired, cancelled, superseded or unresolved. An answer belongs to one question, so a single reply never closes several. A run in which a required question stayed open is not called verified, and the report names the question, who asked, who should have answered, and why it stayed open.

There are limits, so that nobody talks in circles: a thread has at most 12 messages, the same message is not sent twice, and a question waits at most 150 seconds.

You can keep two agents apart. Then neither of them writes to the other one, asks it or calls it for help, and an agent that tries hears at once what to do instead. What keeps the result right still goes through: the review of a finished part, a reported mistake, an interface that somebody builds on, a decision of the team, and the answer to a question that was asked before.

## Plans and tasks

A plan is a list of tasks with an owner, files, needs and a sentence that says when it is done. Before anybody starts, plain code looks for names that are used twice, owners that do not exist, needs that lead nowhere or in a circle, and two tasks that would change the same file at the same time. A plan with such a mistake goes back to its author with the exact reasons.

```mermaid
stateDiagram-v2
  [*] --> READY
  [*] --> BLOCKED: it needs another task
  BLOCKED --> READY: that one is merged
  BLOCKED --> SKIPPED: that one has failed
  READY --> RUNNING
  RUNNING --> VERIFYING: the tests run
  VERIFYING --> CHANGES_REQUIRED: they fail
  VERIFYING --> PENDING: they need a part that is not finished
  PENDING --> VERIFYING
  VERIFYING --> AWAITING_REVIEW
  AWAITING_REVIEW --> REVIEWING
  REVIEWING --> CHANGES_REQUIRED: something is wrong
  REVIEWING --> VERIFIED: clearly approved
  CHANGES_REQUIRED --> RETRYING: up to three times
  RETRYING --> RUNNING
  CHANGES_REQUIRED --> FAILED
  VERIFIED --> [*]
```

There are also CREATED and CANCELLED, and a finished task can be opened again. Which step may follow which is a table in `team/tasks.mjs`. A task cannot become VERIFIED while the reviews of its newest version are not enough or while its tests fail, whoever asks for it.

**Who builds what.** The plan names an owner. simul ai changes that only for a reason, and always shows the reason: you gave this kind of work to somebody, the owner has reached a limit, or somebody else is free and did this kind of work better in your own projects.

**Reviews.** The answer has to be `APPROVED`, `CHANGES_REQUIRED`, `PARTIALLY_VERIFIED` or `VERIFICATION_FAILED`, and it has to name the files with their exact versions. simul ai compares that with what was changed. The version has to match exactly: a part of it, or more than it, is another version. If a file is missing, if the version is another one, or if the answer cannot be read, it is not an approval. When a file changes later, its approval ends, also when that happens while somebody reads it. An approval stays when exactly the same files come back in a newer version of the project. If no answer comes in time, this is written down as `REVIEW_TIMEOUT`, and somebody else is asked. A file that the plan names and that was not made is on the same list, so the reviewer has to say about it, too.

**How many reviews.** "Little" asks for one approval. "As much as the work needs" asks for one, and for two when the part is dangerous. "A lot" asks for two. Reviewers that you require have to approve too. Who wrote a part, or a piece of it, is never one of its reviewers. What all reviews of a version say together is worked out by `judge()` in `team/review.mjs` and has one of these names:

| Name | What it means | Does the work go on? |
|---|---|---|
| `APPROVED` | Every approval that was asked for is there | Yes |
| `APPROVED_WITH_EXCEPTIONS` | Somebody else approved it, but not everybody who was asked for | Only if you did not choose "Stop" |
| `PARTIALLY_VERIFIED` | Others read every file and found nothing wrong, but could not check everything | Only if you did not choose "Stop" |
| `SELF_REVIEWED` | Only somebody who wrote it looked at it again | Only if you did not choose "Stop" |
| `CHANGES_REQUIRED` | Somebody wants a change | It is corrected first |
| `VERIFICATION_FAILED` | Nobody gave a review that counts | No |

Whenever something is lacking, simul ai says so at once, with the reason of each reviewer who gave no approval.

**Finished or verified.** A run that comes to its end is finished. It is only called verified when nothing is open: every part was approved by somebody who did not write it, the tests passed on exactly the last version, everything that you asked for was seen to work, and all of it got into your folder. Otherwise simul ai lists what is open. `proofOf()` in `team/report.mjs` decides this from the events, and never from what an agent claims.

**Two parts in one file.** When two parts changed the same file, Git can put both changes together without a conflict. The result is a file that nobody has read, so it is reviewed again before it gets into the project.

**When two do not agree,** a third agent decides. If there is none, the point is shown to you.

## Which model answers

You choose a model, or leave that to the program. What really answers can be another one. So simul ai keeps the ways of knowing apart, for every turn, and always shows the weakest one of a run:

| Word | What is known | How sure |
|---|---|---|
| Observed | The service named the model in its answers | high |
| Reported | The program says which model did this turn | medium |
| Called | The program names the model for each call, but does not notice when another one answers | low |
| Configured | The program says which model it is set to, but not which one answered | low |
| Requested | You asked for it, and nobody confirmed anything | low |
| Fallback | Another model than the one that was asked for did the work | |
| Unknown | Nobody said anything | none |

What each program tells was tried with the real programs (Claude Code 2.1.358, Codex 0.180.0, Antigravity 1.6.4) and with pretend services that answered under another name:

| Program | At best | Why |
|---|---|---|
| Claude Code | Observed | Every answer of the service names its model, and the program passes that on |
| Codex | Reported | The program names the model that it uses, and tells when the service answered with another one |
| Antigravity | Called | Its official [hooks](https://antigravity.google/docs/hooks) name the model for each call. When the service answered as another model, they still said the old name, and nothing else that is documented tells it |

simul ai uses that hook only in the settings folder that it keeps for Antigravity, never in your own. It writes down three things: the name of the model and the numbers of the two conversations. What was said is not kept. When Antigravity works with your usual settings, only the name that it is set to is known.

**Manufacturer, family, model.** A name tells three different things. Gemma is made by Google like Gemini, and is another family. simul ai reads the family from how a name begins, and the maker from the family or from an address in front of it. Versions are not looked at, so a new Gemini, Claude or GPT is known at once. A name that it does not know stays unknown.

**What a model has to be.** You can ask for any model, a manufacturer, certain families, or exactly one model. As long as you say nothing, it is this:

| Agent | Its model has to be |
|---|---|
| Antigravity | a Gemini model |
| Claude Code | a Claude model |
| Codex | a model of OpenAI |

**Comparing two names.** This is done in steps, from the outside to the inside: manufacturer, family, short name, name, day of the release.

| Asked for | Told | Result |
|---|---|---|
| `gemini-3-pro-20260101` | `gemini-3-pro-20260101` | The same |
| `gemini-3-pro-20260101` | `gemini-3-pro-20260201` | Another model |
| `gemini-3-pro` | `gemini-3-pro-20260201` | The same. A name without a day stands for each release |
| `gemini-3-pro-20260101` | `gemini-3-pro` | Could not be checked. Nobody said which release it was |
| `opus`, `best`, `gemini-flash-latest` | a model that the maker documents for this short name | The same |
| `claude-haiku-4-5` | `anthropic/claude-haiku-4-5` | The same. The maker in front changes nothing, as long as it fits |

When you choose a model by its name, that name counts instead. Every turn is checked, also when several models worked in one turn, and also for helpers that Antigravity starts by itself. There are three results, and they are never mixed:

| Result | When |
|---|---|
| Yes | The service or the program named the model for the turn, the name is known, and it is what it has to be |
| No | It is known to be something else, or another model than the chosen one answered. This stays in the report, also when the right one works later |
| Could not be checked | The name is unknown or does not say which release it is, or nobody named the model that answered. That is neither right nor wrong, and never counts as confirmed |

Usually the work goes on, and you are told. With the strict choice, an agent gets no work when its model is wrong, when its name is unknown, or when no model is named at all. A right name that is only called or configured is allowed, but the report still says that nobody confirmed it.

When two agents turn out to use models of the same maker, the report says so, because then a review by "somebody else" is worth less. What an agent says about itself in a text is never used.

## How many agents

Three agents use more of your plans than one. So in "Automatic" simul ai looks at the task first (`team/advice.mjs`): how large it is, how many parts can be built side by side, how often those parts have to agree with each other, who is ready, what is left of each plan, and who did such work well in your own projects. Then it takes the smallest group that makes sense, from one developer to the full team, and says for each agent why it takes part or not.

These are plain rules, so the choice costs no turn. It names the number of turns that this way needs by its nature. **A time is only shown after three finished runs of the same size and way,** and then as the range that was seen. Before that it says that it does not know. Your own choice always counts, also when simul ai would do something else.

## How much is discussed

Talking costs turns, so a round only happens when it can change something.

| Step | Little | As much as the work needs | A lot |
|---|---|---|---|
| Everyone makes a proposal | yes | yes | yes |
| They compare the proposals | no | only with three or more proposals. Two agents could only name each other | yes |
| An open question of a part | one other agent is asked | one other agent is asked | everybody is asked |
| Approvals for a part | one | one, two when it is dangerous | two |

Two things happen beside the thinking and not after it: the tests of an existing project run while the first proposals are made, and the programs of the agents start while the plan is written.

## What a run needed

`team/measure.mjs` works out the numbers of a run from its events: the time until the first useful result and the first finished part, the time for planning, talking, building, reviewing and testing, how long agents worked at the same time and how long nobody did, turns, text, tokens as far as the programs tell them, corrections and conflicts.

It also counts where the text to the agents came from: introductions and rules, your request, the task, messages, files, changes and answer formats, for each kind of turn. Each conversation gets a fact only once. When something is told again, it is counted as told twice (`team/ledger.mjs`).

It also looks at what became of each message between two agents. A message counts as useful when something can be seen afterwards: a question got its answer, something was decided, somebody built with it, or a mistake was found and corrected. That it was read is not enough. Questions, answers and tries that happened twice are counted too.

The report of a project (`team/report.mjs`) puts this together with who built, read and tested what. You find it under **Report** when the work is over, and can save it.

## Copies and files

simul ai keeps a Git repository of its own beside your project, never inside of it. If your project already uses Git, that repository is not touched.

- Each agent has a working copy, made with `git worktree`. Nobody sees half-finished files of somebody else.
- The copy "together" holds what is finished. Parts are merged one at a time, and the result is tested before it counts.
- Every merge is a point to which you can go back.
- The repository has no remote, and hooks and filters of the project are switched off, so nothing can be pushed and no code of the project runs by accident.

At the end, only the files that changed are written into your folder, all of them or none. simul ai first writes down how to take each one back. If something goes wrong in the middle, or the computer goes off, your folder becomes what it was. If you changed the same file in the meantime, both changes are put together, and if they touch the same lines, your version stays and simul ai tells you. One click takes the delivery back.

Files that usually hold passwords, files with something in them that looks like a key, and what you name in a `.simulignore` do not get into the repository, so the agents do not have them. simul ai says which files these are, and you can [give one to the team](safety.md#files-that-stay-with-you).

## Tests

simul ai finds the tests of a project itself (Node, Python, Go and Rust, or the command that the plan names) and runs them in the [locked box](safety.md#the-locked-box). The result belongs to one exact version of the files and is not used for another one.

- Tests that failed before the team began are known, and do not count against a task.
- Tests that need a part which is not finished yet make the task wait. They do not cause a fix that nobody needs.
- When tests cannot run, the result is "skipped", with the reason. It is never "passed".
- Real output goes back to the author. If the same failure comes back after a fix, the author of the part that looks responsible gets it, or an agent with a fresh view.

## Context: who gets to know what

Sending everything to everybody is expensive and makes the answers worse. So each conversation gets:

- once, at the start: the instruction, the plan, and its role,
- for a task: the goal, the files, the interfaces it uses, and the notes of the shared memory that fit, at most 6,000 characters of them,
- for a review: the changes, at most 60,000 characters, and the exact version in a folder in which the agent can read the rest itself.

The agents read files with their own tools, so the size of the project does not change what simul ai sends. With 200,000, 400,000 or 3,000,000 characters of files it sends between 17,000 and 24,000 characters for a small website, over all turns together. [The measurements](report.md#measurements)

The **shared memory** holds requirements, decisions, facts, lessons and interfaces, each with its author and its reason. When somebody decides against an older decision, it stays open until that is settled.

## What is saved

Everything that happens is one line in `events.jsonl`, only ever added at the end. The state of a project is worked out from these lines, by one file (`team/state.mjs`) that the server and the page both use. That has three effects: the page can never show something that did not happen, a project goes on after a crash, and the whole story can be played again.

While the disk is almost full, nobody begins anything new, because half of a file is worse than none. The work goes on by itself when there is room. What happened in the meantime waits in memory and is written then.

## Several computers

The agents of a second computer take part like the others. The instruction, the files of the copy and the messages travel through one encrypted line, and the program runs there, with the sign-in from there. Before and after each turn only the files travel that the other side does not have. Work that was left there when the line broke is fetched later, but only for the same part, and only when nobody changed these files since. [More about that](computers.md)

## The app

The app is a window (Electron) and beside it the same engine as from the source, run by the official Node that comes with the app. There are two reasons for a Node of its own. The Node inside of Electron uses another library for encryption, with which the line between two computers does not work. And JavaScript projects can be tested on a computer that has no Node.

The window has no access to files or programs. It shows the page, opens the dialog for a folder, asks before a working team is stopped, tells you when a team has finished, and starts the engine again after a crash. It does not call home, and it does not update itself.

## Decisions, and why

| Decision | Why |
|---|---|
| Use the three programs, not their models directly | They bring their own tools, their own sandbox and the sign-in of your plan. simul ai does not have to imitate them |
| The official interfaces, not the screen of the terminal | A message can reach a running turn, results are structured, and an update of the program does not break it as easily |
| Plain code leads the team | It costs nothing, it is the same every time, and it can be tested. An AI as a boss would be one more thing that can be wrong |
| An MCP server for messages | It is the one kind of tool that all three programs can use |
| Copies with Git | Agents can work at the same time and never write over each other. Merging is a solved problem |
| Tests before reviews | A test is cheaper than a review and never too polite |
| One file of events | Nothing is lost in a crash, and what the page shows is what happened |
| No framework, no dependencies | There is nothing to install, less to attack, and one command starts it |
| No exact limit of tokens | No program tells what a call will need, or what it used when it was cut off in the middle. So simul ai estimates before each turn and can stop a turn after an answer of the model, and not earlier |
| No limit in money | Only Claude Code reports what a turn costs. A limit that guesses the others would be a wrong promise. There are limits for turns, for tokens, and for the share of your plan |

## Work on it

```
node server.mjs                     starts it from the source
npm test                            all tests, no AI and no key needed
node --test test/team.test.mjs      one file of tests
npm run test:real                   the real programs, with pretend models behind them
node bench/team.mjs                 the measurements of the report
node --expose-gc bench/long.mjs     many projects one after another: does anything pile up?
node trial/index.mjs                one, two and three agents with the same task
node trial/two.mjs                  the test with two real computers
cd desktop && npm run measure       how fast the app opens, and how much memory it needs
```

The tests use stand-ins for the three programs that speak the same language. `npm run test:real` starts the programs that are installed on this computer, with an empty home folder, a made-up key and a pretend model on this computer, so it uses no account, no plan and no money.
