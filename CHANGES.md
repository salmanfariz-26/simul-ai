# What changed

## 0.7.1

Antigravity, Claude Code and Codex finished their first app by themselves. [How it went](docs/report.md#the-second-live-run)

- Agents are told to start servers only at a free port and to leave other programs on your computer alone.
- The last check gets to know what a reviewer has already tried in the running app.
- Corrected: the check of the small test refused a page that was right.
- Corrected: bringing the parts together used up the corrections that you allowed.
- Corrected: after an early stop, finished parts were missing in the folder for trying out.
- The estimates of tokens come from two live runs instead of one.

## 0.7.0

Better use of tokens, and no lost work when they run out. [What was measured](docs/report.md#version-070)

- **A run plans with its tokens.** Before a part begins, its review, the bringing together and the last check have to be likely to fit too. The limit is divided between the kinds of work, and at 50, 70, 85 and 95 percent simul ai becomes more careful. You can change all of these numbers when you create a task.
- **When the tokens do not reach, everything is saved and put together by itself,** in a folder for trying out, with the result of the tests and a list of what is missing. You allow more with one button, and it goes on from there.
- **The tokens of Antigravity were counted wrong.** Its thinking counted twice. The first live run used 176,813 tokens and not 184,836. And simul ai now sees its tokens after each answer, not only at the end of a turn.
- The report shows the tokens of each agent, each kind of work and each turn, beside what was expected.
- Claude Code and Codex start with less text, and both conversations of an agent begin with the same words.
- An agent gets a whole folder of a teammate in one step.
- A page that its author cannot open is tried by a teammate in the running app.
- The small live test has a limit of 300,000 tokens, an estimate, and can go on after a stop. `node trial/compare.mjs` puts two runs beside each other.
- Before a live run, simul ai looks whether locked programs get stuck on your Mac at the moment, and then does not start by itself.
- Corrected: four ways of working had no name on the page of a project.

## 0.6.4

Two corrections, both found when 0.6.3 and this version were tested on a Mac.

- **Antigravity still cannot open a page of the project on a Mac.** 0.6.3 allowed it this computer in its settings, and its sandbox refuses the connection all the same. On Linux it worked before that change too. So the setting is gone again. Where nothing can connect to a server that Antigravity starts, it is now told so, and it leaves this check to a teammate instead of spending tokens on it.
- **The locked box could hang on a Mac, and then the tests of a project were not run.** While macOS writes down that a box was refused something, it can get stuck, and the program in the box waits without an end. Now these refusals are not written down any more. The box refuses exactly the same things as before.
- A check of the box that does not come to an end is made once more. If that does not help, simul ai says that the box did not answer, not only that it "did not start".
- When the test of the packed app does not see the agents, it now tells what it saw instead.

## 0.6.3

Corrections after the first run with the real agents and their real models. No new features. [What happened in that run](docs/report.md#the-first-live-run)

- **The preview of a live run named the wrong model for Codex.** It showed the one that OpenAI recommends, and Codex worked with the one in your own settings. Now it shows yours. The code of a yes also belongs to the models that were named, and a run stops when an agent opens with another one.
- **Antigravity could not read what the tools of the team are for.** It keeps these descriptions in its settings folder, and a rule of simul ai closed that whole folder. Now it can read exactly these descriptions, and still nothing beside them.
- **Antigravity could not open a page of the project on your Mac,** although Claude Code and Codex may do that. The sandbox of Antigravity cuts off this computer itself too, when nobody allows it. This was meant to be allowed now, and did not work. See 0.6.4.
- **A file of a teammate now also lies ready as a copy.** Before, an agent only got its text. Codex asked for one file five times and wrote four files down again, only to run its tests with them.
- **Tests that wait for a part of somebody else are no failures any more** in the report and in the 14 points of the small test.
- **A review could go to the author although somebody else was just coming back.** In the five seconds between the end of a plan limit and the return of an agent, nobody waited for it. A test that failed once showed this.
- The report also names files that were made and not brought together, tells written messages from files that were taken over, and no longer says that you stopped a trial that ended by its own limit.

## 0.6.2

Two corrections before the first live test. Nothing new to learn.

- **Another release of a model could pass for the one that was asked for.** `gemini-3-pro-20260201` counted as `gemini-3-pro-20260101`, because dates were left out when names were compared. Now the date counts. A name without a date stands for each release, but when you ask for a certain one, it is "could not be checked". Short names such as `opus` or `gemini-flash-latest` count only as far as their makers document them.
- **The memory limit could be missed on a Mac.** macOS squeezes memory together when it gets short, and Linux puts it on the disk. simul ai did not count these parts. Now it does. When the memory cannot be measured at all, nothing goes on without a limit.
- **A page that crashed** was only noticed after 25 seconds, and without the reason. Now it is noticed at once, and the test after it gets a new browser. The same holds after a page that never comes to an end.
- **A page test that failed with an empty text counted as passed.** Only a clear success counts now.
- The report about a small live test also has the seven verdicts, the 14 points that it has to show, the files of each agent, and the tokens of all together.

## 0.6.1

A correction, mostly about knowing which AI model worked.

Fixed:

- **An unknown model could pass for the right one,** also with the strict choice. The same happened with a name that only contains a known word, and with Gemma, which is made by Google and is no Gemini. Unknown is now its own result. It is never confirmed, and it is not called wrong either.
- **Only the last model of a turn was remembered.** Now every model of every turn counts, and a wrong one stays in the report when the right one works later.
- A question without an answer could keep simul ai awake for up to 150 seconds after a project was closed.

New:

- **You decide what a model must be:** any, one manufacturer, certain families, or exactly one. Usually Antigravity needs a Gemini model, Claude Code a Claude model and Codex a model of OpenAI.
- **More is known about Antigravity.** Its official hooks name the model for each call. They did not notice when another model answered, so its model still cannot be confirmed, and the app says that.
- **The report shows everything that is known about the models:** what was asked for, set, called, told and seen, with family, manufacturer, how sure it is, and changes.
- **A performance report for trials,** which keeps apart what was seen, told, estimated and not told.

Leaner:

- A clear task gets one shared plan, also when its text is long. Proposals of all three stay for tasks in which something is open, such as the architecture.
- A review no longer contains the lines of package lists such as `package-lock.json`. The reviewer is told that they changed.

## 0.6

Mostly about using less of your plans, and about proof that is hard to fool.

New:

- **How many agents does this need?** The window for a new task recommends one to three agents, with the reason for each one and the turns to expect. Your own choice always counts. A time is only shown when your own runs give enough reason for it.
- **Four more ways of working:** Three in parallel, Two in parallel, Two in parallel and a reviewer, One developer.
- **What became of each message.** Every question is followed to its own answer. One reply never closes several, and with an open question a project is not called verified.
- **Which models worked,** with six words for how sure that is. If you want, an agent with another or an unknown model gets no work.
- **Where the text to the agents came from,** in the report of every project.
- **A small live test** for three real agents, with small limits, ten steps, seven separate answers and a timeline. It has not been run yet. [How it works](docs/trials.md#the-small-test)
- **A test for two real computers.** It has not been passed yet. [How to run it](docs/computers.md#the-test-with-two-real-computers)
- **Trials with repetitions:** average, spread, and a warning when a difference may be chance.

Faster and leaner:

- An agent is told each fact once per conversation. In the simulated trial a team of three needs 19% less text and three turns less.
- For clear tasks one plan is enough, without three proposals. That saves three more turns.
- Each agent appears on the first page as soon as it is found. Before, all waited for the slowest.

Fixed:

- An answer to one question could count for other open questions too.
- When several agents began at the same moment, a run could go beyond its limit of turns.
- A limit of tokens only took effect after the turn. Now it stops running turns.
- The memory in our reports counted what several programs share more than once. Counted once, the app needs about 190 MB on a Mac and 400 MB on Linux. The old way shows 500 and 700 MB for the same moment.

## 0.5

Mostly about being right, being fast, and proof.

New:

- **A new look,** after a design of its own: a first page with your tasks and agents, a conversation for each project, and its options in one window. There you also switch messages between two agents on and off.
- **You see how far the word of the team goes.** Each part says whether it is fully reviewed, and if not, whose review is missing and why. You can require reviewers, and let the work stop without them. Each agent shows which model really answered and how that is known.
- **Finished is not the same as verified.** At the end stands what is proven and what is not, and a report that you can save: who did what, who talked to whom, which file was read by whom, and what the tests said.
- **Which model really answered** is saved with every turn, together with how that is known. When another model answers than the one that is set, you are told.
- **Trials and a live test.** The same task for one agent, two and three, with the same checks at the end. Without AI by default. A live run first says what it may use, and only starts with your yes. [How it works](docs/trials.md)
- **Numbers for every run:** where the time went, and which messages led to something.

Faster:

- Two agents no longer compare their proposals before the plan, because they could only name each other.
- An open question goes to one other agent instead of all, unless you choose "A lot".
- The old tests of a project run beside the first thinking, and the programs start while the plan is made.
- Between two computers only new files travel. Before, the whole project was sent with every turn.

Fixed:

- A reviewer who named only a part of the version of a file, or more than it, could count as somebody who had read it.
- A part could count as fully approved although one of the reviewers who were asked had given no approval.
- When the connection to a second computer broke, work that was done there after the last transfer was lost without a word.
- When simul ai was killed in the middle of the work, Claude Code went on alone and used up the plan. Now nothing goes on alone.

## 0.4

**The three coding agents on your computer work as one team.** Until now, simul ai asked AIs through API keys and wrote their files itself. Now Google Antigravity, Claude Code and OpenAI Codex plan, build, talk, review and test one project together, from one instruction, with the sign-ins that they already have. API keys are optional.

New:

- **The team.** Everyone proposes, the best supported plan wins, and all of them build at the same time, each in a copy of its own. [How it works](docs/how-it-works.md)
- **Messages that matter.** Agents ask each other, share interfaces, report mistakes and ask for help, also in the middle of a running turn. You can write to one of them or to all, and keep two of them apart.
- **Six ways of working:** Automatic, Team development, Builder and reviewers, Debate, Competition, One agent.
- **Real tests before every review,** in a locked box without internet.
- **Taking over.** When an agent reaches its limit or stops, another one goes on with its work. A run goes on after a restart.
- **Limits** in turns and tokens, and a share of each plan that is kept for you. Paid use never starts by itself.
- **A lighter model for small parts and a stronger one for hard parts,** if you choose them.
- **Several computers.** A second computer of yours lends its agents, over an encrypted connection.
- **Files that stay with you.** Files with passwords and keys do not go to the agents. A `.simulignore` names more of them, and you can give one to the team.
- **A desktop app** for Linux, macOS and Windows. Only the one for Linux was tried so far.
- **A practice run** that builds a small app with real files and real tests, without any AI and without cost.
- **Models on your own computer** in the classroom, with Ollama, LM Studio and others.
- **Guides** for everything, and an [engineering report](docs/report.md) with the tests, the measurements and the known limits.

Changed:

- simul ai opens with the team. The classroom from 0.3 is still there, on the start page under **Without these programs**, and works as before.
- The page needs a pass word now, which simul ai gives to your browser when it opens the page. In another browser, open the whole address from the Terminal once. After that, a bookmark works there too.
- You need Git now, and Node.js 20 or newer. The app brings its own Node.

Fixed:

- With a full disk or after a crash in the wrong moment, keys and choices could be lost.
- Two projects that were started at the same moment could get the same folder.

**Coming from 0.3:** replace the folder with the new one. Your projects, your keys and the record of results are in `simul-ai-projects` in your home folder and stay there.

## 0.3

A review of the first version named six problems. This is what became of each one.

| Problem | In the version before this one | Now |
|---|---|---|
| 1. Every AI got the whole project | Changing two files in a project of 200,000 characters sent 3.8 million characters to Claude and ChatGPT | 452,000. Each AI gets the files its step is about and those they depend on, and can ask for more |
| 2. Reviewers could miss the changed files | Fixed for each part, but the last check could still skip new files in a large project | The files to check always come first. What is too long is read page by page, and every page has to be approved |
| 3. An unclear review counted as approval | Still so in the last check, and a review that failed let the part pass | There are three answers: approved, changes required, could not check it. Only a clear "approved" counts. Otherwise the AI is asked again, then another AI |
| 4. Parts were built on unfinished work | A failed part still unlocked the next ones, and a need for a part that does not exist was dropped silently | A failed part holds back the parts that need it, after one more try by another AI. A plan that does not add up goes back to be corrected |
| 5. Small jobs took too many calls | 19 calls to change those two files | 5 in Fast, 18 in Balanced, 19 in Deep. The first AI picks one, or you do |
| 6. Nothing was run | Tests and pages already ran in a sandbox, and failures went back to be fixed | They also have limits on time, memory and file size. There is still no type checking, no build step and no installing of packages |

The numbers come from classes with pretend AIs. Real classes will differ.

Also fixed:

- What you type during a class now reaches the AIs.
- What was already wrong in a project you continue is reported separately and left alone, unless you ask for it.
- A repair that no AI can deliver no longer ends the whole class.
- Stopping or closing simul ai in the middle of a class no longer loses the end of the discussion.
