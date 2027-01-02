# Simul AI

**One project brief for Google Antigravity, Claude Code and OpenAI Codex.** Simul AI is a local multi-agent framework for software development. The agents can ask each other questions, work in separate Git workspaces, review changes and run tests before merging.

## Why I built it

When I split a project across three AI tools, I end up carrying messages between them. If the backend changes an API field, I have to tell the frontend developer and the test writer. I built Simul AI so the agents can settle that question directly and I can focus on what the software should do.

## Six design goals

1. **Save development time.** Start independent tasks in parallel and let the scheduler handle handoffs. A frontend task can begin as soon as the API contract is ready.
2. **Catch integration errors early.** Have agents compare assumptions, ask for missing details and test their decisions against the project requirements.
3. **Spread usage across plans.** Track reported token use and remaining allowances where available. Avoid exhausting one provider and measure the team's total consumption separately.
4. **Share decision-making.** Any agent can propose or challenge a solution. A coordinator written in JavaScript routes messages and enforces dependencies. No model is the permanent leader.
5. **Reduce defects before delivery.** Review the integrated project, send failures back for targeted fixes and rerun the relevant tests. Stop at the configured limits and report what remains unresolved.
6. **Assign work by demonstrated skill.** Use past results by task type to guide assignments. An agent that performs well at debugging can take that role on the next project, and the user can override assignments.

## What has worked so far

In the second live trial, three signed-in agents built a task manager in **4 minutes 28 seconds**. Simul AI reviewed and merged all three parts automatically. The app initially passed 13 of 15 checks. After a correction to the test harness, the unchanged app passed all 15.

That run used 292,497 tokens against a 300,000-token budget. Antigravity requested Gemini, but the responding model could not be independently confirmed. Whether the team consistently beats a single model on speed, cost or defects remains an open question. See the [engineering report](docs/report.md#the-second-live-run) for the results and limitations.

## Desktop preview

These screenshots show the Task Manager practice run in a newer desktop build than v0.7.1. The agents follow a script, so the demo makes no live AI calls.

| How the team splits the work | How the agents share details |
| --- | --- |
| [![Claude Code handles storage, Antigravity builds the page and Codex writes tests](docs/Simul-AI-01-Tasks.jpg)](docs/Simul-AI-01-Tasks.jpg) | [![Antigravity asks about the tasks API and Claude Code shares the endpoints and fields](docs/Simul-AI-02-Conversation.jpg)](docs/Simul-AI-02-Conversation.jpg) |

## Try it in two minutes

The practice run needs no account and no key.

**From the source.** You need [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com/downloads). There is nothing else to install.

```
git clone https://github.com/salmanfariz-26/simul-ai.git
cd simul-ai
node server.mjs
```

Then press **Start the practice run**.

## Use it with your own agents

| Agent | Program | Get it | Sign in with |
|---|---|---|---|
| Google Antigravity | `agy` | [Install Antigravity](https://antigravity.google/docs/cli/install) | `agy login` |
| Claude Code | `claude` | [Install Claude Code](https://code.claude.com/docs/en/setup) | `claude auth login` |
| OpenAI Codex | `codex` | [Install Codex](https://learn.chatgpt.com/docs/codex/cli) | `codex login` |

simul ai finds the programs by itself. For each one it shows whether it is ready, which plan it uses, and how much of its limit is used up. One agent is enough to start, and two or three make a team.

You sign in to each program yourself, in its own window. simul ai starts the unchanged programs through the interfaces that their makers document. It never sees a password or a sign-in. API keys work too, but you do not need them. [More about the connections and the terms](docs/agents.md)

## How a team works

```mermaid
flowchart TD
  brief[Project brief] --> clear{Requirements clear?}
  clear -->|Yes| plan[Shared plan]
  clear -->|No| debate[Compare independent proposals]
  debate --> plan
  plan --> build[Build in parallel]
  build --> check[Run tests and peer review]
  check -->|Changes needed| build
  check -->|Approved| merge[Merge and test the whole project]
  merge --> report[Deliver files and verification report]
```

- **Nobody is the boss.** For clear tasks one agent drafts a shared plan. For open questions the team compares proposals first. simul ai itself is plain code: it checks the plan, keeps the order, delivers messages, merges files and runs tests. It never asks an AI to do that.
- **Messages change what happens next.** A question, a changed interface or a reported mistake reaches the other agent in the middle of its work when its program allows that, and otherwise at its next step or its next turn. The page shows which of the three it was.
- **Nobody waits for nothing.** Each agent has a workplace where it builds, and a desk where it answers and reviews at the same time.
- **A small job stays small.** For a small change one agent builds and another one checks. That takes two turns.

## Ways of working

| Way | What happens | Good for |
|---|---|---|
| Automatic | simul ai picks the smallest group that makes sense, by simple rules, and tells you why for each agent | Anything |
| Team development | Everyone proposes, the best plan wins, and they build the parts at the same time | Real projects |
| Three in parallel | One writes the plan, all three build at the same time and check each other | Clear tasks with several parts |
| Two in parallel | Two build at the same time and check each other, with or without the third one as reviewer | Two clear parts |
| Builder and reviewers | One builds, the others check | Smaller changes |
| One developer | One builds everything, and nobody else reads it | Work that is not risky |
| Debate | They argue about a question until they agree or time is up. Nothing is built | Decisions |
| Competition | Each one builds a full solution alone. Tests and marks decide | Hard problems. It uses the most turns |
| One agent | You talk to a single agent. What it changes is still tested | Quick questions |

You can write to the team or to one agent at any time, pause, stop, and go on later, also after a restart.

## What counts as finished

- **Only a clear approval counts,** and only for the exact version of the files that was read. An empty, unclear or unreadable review never counts as one.
- **The tests come before the review.** simul ai runs them itself. It does not believe an agent who says that they pass.
- **A file that the plan names has to be there.** If it is missing, simul ai asks for it, and a part without it only counts when the reviewer agrees that it is not needed.
- **Failures go back** to the one who built the part, with the real output, up to three times. If the same failure comes back, somebody else looks at it.
- **A part that fails holds back the parts that need it.** The others go on.
- **Finished is not the same as verified.** Verified means that somebody else read every part, the tests passed on the last version, no question of an agent stayed without its answer, and everything you asked for was seen to work. If something of that is open, simul ai lists it.
- **A run that does not reach its goal delivers nothing** and says what is missing.
- **Everything can be taken back.** One click restores your folder as it was before the delivery. Files that you changed since then stay as they are.

## When an agent stops

A plan can reach its limit, a program can crash, a connection can break. The work so far is saved, and another agent takes the part over with everything that is there. When the limit is over, the first one joins again. If nobody is left, or the disk is full, the run waits instead of failing.

## Several computers

A second computer of yours can lend its agents to the same team. You carry one line of text from one to the other, and it works once, for ten minutes. simul ai never searches the network by itself. The connection is encrypted, the sign-ins stay where they are, and the tests always run on your main computer. [How to connect them, and a test for your two computers](docs/computers.md)

## What it costs

simul ai is free. The agents use the limits of the plans that you already have, and a team uses them up faster than one agent alone.

- It never switches to paid use by itself. When a plan is used up, that agent stops, even if its maker would go on and charge you for it.
- Before you start, simul ai says how many agents the task needs and how many turns to expect.
- You can limit the turns of a run (150 unless you change it) and its tokens, and you can keep a share of each plan for yourself.
- It shows no prices, because most of the programs do not report them, and a guess would be worse than nothing.

## Safety

The agents write code, and code can do damage. So they are locked in more than once.

- Each agent works in its own copy of the project, inside the sandbox of its own program. It cannot write anywhere else.
- Files that usually hold passwords or keys, and files in which a key is found, stay with you. You can name more in a `.simulignore`, and give one to the team when it is needed.
- Tests run in a locked box of simul ai, without internet and without your home folder. simul ai tries to break out of it at every start. If that works, or if there is no box, nothing is run, and it says so.
- Your project is never pushed or published anywhere.
- The page only answers on this computer, and only to the browser that simul ai opened.

[What is protected, and what is not](docs/safety.md)

## What is tested, and what is not

| | |
|---|---|
| Tested | The whole engine on Linux. The practice run with real files, real Git and real tests in the locked box. The apps for Linux and for Macs with an Apple chip |
| Tested with the real programs, but not with real AI models | Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.180.0 built the example together, once with Codex behind an encrypted connection, and passed every step of the integration test that needs no real model. The answers of the models came from a script, so no plan and no money was used |
| Live trials | Two runs of one task on a Mac. The second finished automatically. |
| Still unverified | Two physically separate computers and a native Windows installation. |

The [engineering report](docs/report.md) has every test, every measurement and every known limit.

## Without the three programs

The **classroom** is the first version of simul ai, and it is still in here. In it, AIs talk about a project and build it through API keys, or with models that run on your own computer, such as those of Ollama. [How the classroom works](docs/classroom.md)

## Read more

- [Install it](docs/install.md)
- [How it works inside](docs/how-it-works.md)
- [The agents: connections, limits and terms](docs/agents.md)
- [Safety and privacy](docs/safety.md)
- [Several computers](docs/computers.md)
- [Trials: is a team worth it?](docs/trials.md)
- [Settings, and where things are saved](docs/settings.md)
- [Engineering report](docs/report.md)
- [What changed](CHANGES.md)

## License and names

simul ai is free under the [MIT license](LICENSE). The typeface Inter is included under the [SIL Open Font License](public/INTER-LICENSE.txt).

Antigravity, Claude Code and Codex are products of Google, Anthropic and OpenAI. simul ai is an independent project. It is not made, checked or supported by any of them.

## GitHub Actions

The [workflow templates](docs/workflow-templates/) are inactive. To enable automated tests and desktop builds, review the two YAML files and move them into `.github/workflows/` with a GitHub account that can manage workflows.
