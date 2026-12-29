# Settings

Everything has a default that works. This page lists what you can change, and where simul ai keeps its files.

- [Before a project starts](#before-a-project-starts)
- [Your agents](#your-agents)
- [While they work](#while-they-work)
- [Limits that are built in](#limits-that-are-built-in)
- [Where everything is saved](#where-everything-is-saved)
- [Settings from the environment](#settings-from-the-environment)

## Before a project starts

On the start page, below your instruction:

| Setting | What it does | Default |
|---|---|---|
| How they work | One of the [ways of working](../README.md#ways-of-working). As soon as you have written what you want, the window recommends one, with the reason for each agent and the number of turns to expect. Your own choice always counts | Automatic |
| Work in a folder I already have | The team continues a project of yours. It works on copies, and your folder changes once, at the end | A new folder |
| Stop and ask me after … turns | A turn is one piece of work of one agent: a proposal, a part, a review, an answer. No turn begins beyond the limit, also not when several agents want to begin at the same moment. Everything is saved, and you decide | 150 |
| Also after … million tokens | As the programs count them. Text that a program reads again from its cache is not counted. When the sum is reached, running turns are stopped in the middle. All three programs tell their tokens after each answer of the model, so a running turn can pass the limit by about one answer. [How simul ai plans with it](#how-the-tokens-are-divided) | No limit |
| How the tokens are divided | The share of each kind of work, and from which percent on simul ai becomes careful | See below |
| Keep back … of each plan | An agent stops when only this share of its plan is left, so that you can still work with it yourself. The others take over its work | Nothing |
| Discussing and checking | "As much as the work needs", "Little" with one reviewer for each part, or "A lot" with two | As much as the work needs |
| Reviewers you require | These agents have to approve everything that is not their own work. Nobody can stand in for them without it being said | Nobody in particular |
| When a review is missing | "Go on and tell me": the work goes on, and the part is marked as not fully reviewed. "Stop": the part does not get into the project until every review is there | Go on and tell me |
| When a model is not what it must be | "Go on and tell me", or "The agent gets no work". The strict choice also keeps out an agent when nobody can tell what kind of model it has. [How the model is known](how-it-works.md#which-model-answers) | Go on and tell me |
| Roles | Who does a kind of work: pages, design, server, data, tests, documentation, setup | They decide |

There is no limit in money. Only one of the three programs reports what a turn cost, and simul ai does not show prices that it would have to invent. With API keys, set a spending limit at the service itself.

## How the tokens are divided

This counts only when you set a limit of tokens. simul ai cannot know what a turn will need, because an agent decides by itself how much it reads and thinks. So it estimates: first from the turns of the same kind in this run, then from earlier runs on this computer, and when there are none, from the first live run. A part begins only when its review, the bringing together and the last check are likely to fit too.

| Kind of work | Share |
|---|---|
| Planning | 10% |
| Building | 45% |
| Questions and answers | 5% |
| Reviews | 22% |
| Bringing together | 6% |
| Last check | 12% |

A share that is not used up stays for the others. When nothing else can be done meanwhile, a part may also use what was kept back, as long as its review and the last check are still likely to fit.

| From | What happens |
|---|---|
| 50% | simul ai adds up what is left to do and what it is likely to need, and tells you whether that fits |
| 70% | Optional discussions are left out, and texts leave out what does not belong to the task |
| 85% | Only what is needed is built, tested and brought together |
| 95% | Everything is saved, and those who build are asked to come to an end |

You can change the shares and the percentages under "Limits and roles". **No step ever leaves out a required review or a test.** When they do not fit, the work stops and asks you.

**When the tokens are used up,** nothing is lost. simul ai keeps every file, also those that are only half done, with who made it, what was tested and reviewed, and what is missing. It puts all parts together in a folder for trying out and runs the tests of the project there. This asks no agent and uses no tokens. Nothing of it gets into your project, because it is not finished. Under Numbers you see all of it, and one button allows more and goes on from there.

## Your agents

Next to each agent on the start page:

- **takes part** switches it on or off for new projects.
- **Model** lets you choose the model, and how much effort it makes. simul ai asks the program which ones it has. You can choose another one for small parts and another one for hard parts. The plan says which part is which, and when the model for small parts does not get one right, the usual one takes over.
- **When the chosen model cannot be used,** the agent stays out, the page says why and names the models that the program has, and the others do its work. If you allow it, the agent goes on with its usual model instead. Who pays never changes by this.
- **Its model must be** says what is allowed: the usual (Gemini for Antigravity, Claude for Claude Code, OpenAI for Codex), any model, one manufacturer, certain families, or exactly one. A name with a date, such as `gemini-3-pro-20260101`, means only this release. simul ai checks it for every turn and tells you when it is something else.
- **Which model really answers** stands next to what you chose. [How simul ai knows it](how-it-works.md#which-model-answers) is different for each program.
- **Test the connection** starts the program and checks that it is locked into its folder. This uses nothing of your plan. After that you can also ask it for a short answer.
- **Other ways to connect** is for a program in an unusual place, and for an API key instead of your plan. simul ai never switches to a key by itself.

**Who is good at what** shows how often the work of each agent passed its tests and its review at the first try, for each kind of work, on your own projects. The team uses this once there are three results.

## While they work

- **Pause** lets everybody finish the turn that is running. **Stop** ends it at once. **Continue** goes on in both cases, also after a restart of the computer.
- The line at the bottom sends a message to the whole team or to one agent. A change of the instruction reaches agents in the middle of their work where the program can do that, and the conversation says how it arrived.
- **Files** shows which files stay with you, and lets you give one to the team. To keep more away, name them in a [`.simulignore`](safety.md#files-that-stay-with-you) in the folder of the project.
- At the end, one click takes the result out of your folder again, and another one puts it back.

## Limits that are built in

These keep a project from going on for ever. They are not on the page. In the code they stand in `team/team.mjs`.

| What | Limit |
|---|---|
| One piece of building | 60 minutes |
| One answer or one review | 20 minutes |
| No sign of life from a program | 15 minutes |
| A question to another agent waits | 150 seconds, then the asking agent goes on with a sensible assumption |
| Messages in one conversation between agents | 12 |
| Corrections of one part | 3. When the same mistake comes back, somebody else looks at it. A small live test allows one |
| New tries after a problem of a service | After 5, 20 and 60 seconds, then another agent takes over |
| Tests of one part | 5 minutes |
| Programs that have nothing to do | Closed after 5 minutes |
| Free room on the disk | With less than 300 MB the work waits, and goes on by itself when there is room again |

## Where everything is saved

In `simul-ai-projects` in your home folder:

| Path | What |
|---|---|
| `<name>/` | A new project. Projects in your own folders stay there |
| `_teams/<name>/` | What belongs to the team: the story (`events.jsonl`), the copies (`repo.git`, `work`), the packages for the tests, and what is needed to take the result back |
| `_lent/` | Copies for another computer that this one helps |
| `.agents/` | Your choices, the connected computers, and the pass word of the page |
| `.keys.json` | API keys, if you use any |
| `.team-record.json`, `.record.json` | Who is good at what, for the team and for the classroom |
| `.team-runs.json` | How long finished runs took and how many turns they needed, for the recommendation. No text of your projects is in it |

To remove one project, close simul ai and delete its folder and the folder of the same name in `_teams`. To remove everything, delete `simul-ai-projects`. Nothing is kept anywhere else.

## Settings from the environment

For the start from the Terminal, for example `PORT=5000 node server.mjs`:

| Name | What it does |
|---|---|
| `SIMUL_HOME` | Another place for `simul-ai-projects` |
| `PORT` | Another port for the page. The usual one is 4870, and the preview of the projects uses the next one |
| `SIMUL_NO_BROWSER=1` | Does not open the browser |
| `SIMUL_AGY_BIN`, `SIMUL_CLAUDE_BIN`, `SIMUL_CODEX_BIN` | Where the program of an agent is. It can also be set on the page |
| `SIMUL_PRACTICE_SPEED` | Plays the practice run faster. With 4 it takes a quarter of the time |
| `SIMUL_DEBUG=1` | Adds technical details to the message when a project fails |

Only for the [classroom](classroom.md):

| Name | What it does |
|---|---|
| `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` | Keys that are used when none is saved on the page. The three agents never take a key from here |
| `SIMUL_LOCAL_URL` | The address of your local models |
| `SIMUL_CHROME` | Which browser tests the pages |
