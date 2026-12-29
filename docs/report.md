# Engineering report, version 0.7.1

This report says what simul ai can do, how that was checked, what was measured, and what is missing. It was written in December 2026, after the last change to the code.

**In short**

- **The three real agents built and finished a small app by themselves,** in their second live run: 4 minutes and 28 seconds, 8 turns, all parts reviewed and brought together by simul ai, nothing done by hand. It met 13 of 15 points. The two others failed because of a mistake in the check. With the corrected check, the same unchanged app meets all 15. [The second live run](#the-second-live-run)
- **It was not more economical.** It used 292,497 tokens of 300,000, and single steps needed more than in the first run.
- **In the first live run they did not finish,** because the limit of 150,000 tokens was reached before any part was brought together. [The first live run](#the-first-live-run)
- **The first run showed six mistakes of simul ai.** 0.6.3 corrects five of them. The sixth cannot be corrected on a Mac: Antigravity cannot open its own page in a browser there. 0.6.4 tells it so, and a teammate has to try the page. [What changed](#version-063)
- **The locked box could hang on a Mac.** Then the tests of a project were not run, and simul ai said so. 0.6.4 corrects that. [What happened](#the-locked-box-that-hung-on-a-mac)
- A team of three needs 19% less text than in version 0.5 for the same result, and 17 turns instead of 20. With one common plan it needs 14.
- An answer to one question no longer counts for others. A project with an open required question is not called verified.
- **0.6.0 could take an unknown model for the right one,** also with the strict choice. 0.6.1 corrects that and checks every model of every turn. The model of Antigravity still cannot be confirmed. [What changed](#version-061)
- **0.6.1 could take another release of a model for the one that was asked for, and could miss the memory limit on a Mac.** 0.6.2 corrects both. [What changed](#version-062)
- The finished app needs about 190 MB on a Mac and 400 MB on Linux. The old way of counting shows 500 and 700 MB for the same moment. That is a better measurement, not a saving. Most of it is the window itself.
- **Two physical computers were never connected.** There is a test for that now, which you can run.

**Contents**

- [The second live run](#the-second-live-run)
- [Version 0.7.1](#version-071)
- [The first live run](#the-first-live-run)
- [Version 0.7.0](#version-070)
- [Version 0.6.3](#version-063)
- [Version 0.6.2](#version-062)
- [Version 0.6.1](#version-061)
- [How far each thing is proven](#how-far-each-thing-is-proven)
- [What was wrong in 0.5](#what-was-wrong-in-05)
- [Less text, fewer turns](#less-text-fewer-turns)
- [How many agents a task needs](#how-many-agents-a-task-needs)
- [What became of each message](#what-became-of-each-message)
- [Which model worked](#which-model-worked)
- [The small live test](#the-small-live-test)
- [One, two or three agents](#one-two-or-three-agents)
- [Memory, start and idle use](#memory-start-and-idle-use)
- [Two computers](#two-computers)
- [The Mac](#the-mac)
- [How it was tested](#how-it-was-tested)
- [Measurements](#measurements)
- [Known limits and remaining risks](#known-limits-and-remaining-risks)
- [What comes next](#what-comes-next)
- [From version 0.5](#from-version-05)
- [From version 0.4](#from-version-04)

## The second live run

On 29 December 2026, once, on a Mac, with version 0.7.0, after an explicit yes. The same task, the same agents and the same 15 points as in the first run, with Antigravity 1.6.5, Claude Code 2.1.358 and Codex 0.179.0 on their own plans. The limits were 15 turns, 15 minutes and 300,000 tokens. **Two runs of one small task allow no general statement, and models do not do the same twice.**

| | First run | Second run |
|---|---|---|
| Finished | No, stopped at the limit | **Yes** |
| Points of the finished app | 0 of 15 | **13 of 15**, and 15 with the corrected check afterwards |
| Parts reviewed, and brought together by simul ai | 1 and 0 of 3 | **3 and 3 of 3**, no conflict |
| Seconds from the instruction to the end | 137.6 | 268.3 |
| Seconds with at least two at work | 99.7 | 181.3 |
| Turns, and turns that were cut off | 6, and 2 | 8, and **0** |
| Tokens that count for the limit | 176,813 of 150,000 | 292,497 of 300,000 |
| Read again from the cache | 1,167,659 | 1,818,454 |
| For the plan | 21,023 | 21,106 |
| For building | 109,756, not finished | 142,308 |
| For reviews | 46,034, one of two finished | 97,454 |
| For the last check | Not reached | 31,629 |
| Files asked for, and the same one again | 15, and 10 | **10, and 2** |
| Files made twice | 0 | 0 |
| Messages, and those with a visible effect | 25, and 20 | 23, and 18 |
| Corrections | 0 | 0 |

| Question | Answer |
|---|---|
| Did they talk in a way that mattered? | **Yes.** Antigravity asked Claude Code for three words that nobody could guess, got them, and used them in the page, which it saved after the answer |
| Did they keep to a common interface? | **Yes.** It was shared before the building began, and the parts fitted at the first try |
| Did somebody try the page? | **Yes,** Claude Code in its review, in a real browser: adding, ticking, loading again, deleting, HTML in a title, and a narrow window. The normal start of Chromium was refused by its sandbox. A mode of Chromium with one process worked inside of the sandbox |
| Which models worked? | Claude Code: claude-opus-5-6, named by the service. Codex: gpt-6.1-terra, named by its program. Antigravity: set to gemini-helium, **not confirmed** |

- **Single steps were not cheaper.** The server needed 41,910 tokens instead of 30,294, and the tests 32,429 instead of 25,721. The shorter start of 0.7.0 cannot be seen in these numbers. What can be seen is that files were asked for again less often.
- **One correction more would probably not have fitted** into 300,000 tokens. Nobody found a serious mistake, so the correcting was not shown.
- **Requests went to other programs of the user.** Claude Code tried its server at ports 4871 and 4872, where an older simul ai and the installed one were listening. The older one got requests to add, change and delete tasks and answered all recorded ones with 404. The other one refused a request without its pass word. No effect was found, but a part of the output was not recorded. Claude Code noticed it, wrote it into its report and used free ports from then on.

## Version 0.7.1

What the second live run showed, and two mistakes from the rehearsal after it. Each one has a test that failed before.

| Mistake | Now |
|---|---|
| The check of the finished page showed it invented tasks with numbers as ids. The team had agreed on text, so the page refused them | The page is shown tasks that its own server gave. The unchanged app of the live run gets 13 points with the old check and 15 with the new one |
| Agents could use a port at which another program of the user listens | They are told to take a free port, and to send requests only after their own server said that it listens. **This is an instruction and no lock.** No documented setting of Claude Code was found that allows only single ports of the same computer |
| The last check did not know what a reviewer had tried in the running app, and called it not checked | It gets that, with the name of the reviewer, as long as the files are still exactly the same |
| The estimates were too low, the run used 119% of them | They come from both live runs: about 282,000 tokens for the small test, and 36,000 for each correction |
| Bringing a part together with the rest counted as a correction. With one allowed correction, a mistake that only shows then was never corrected, and the run ended | Only what an agent has to correct counts |
| After an early stop, the folder for trying out left out the parts that were finished | It has all parts |

## The first live run

On 29 December 2026, once, on a Mac, with version 0.6.2, after an explicit yes. Antigravity 1.6.5, Claude Code 2.1.358 and Codex 0.179.0 were signed in with their own plans. The limits were 15 turns, 15 minutes and 150,000 tokens without what is only read again from the cache. **It is one run of one small task and allows no general statement.**

| Question | Answer |
|---|---|
| Did the app work? | **No.** Nothing was brought together, so 0 of 15 points were met |
| Did the three talk to each other in a way that mattered? | **Partly.** Real questions were asked and answered, and the answer is in the page. By the strict rule of simul ai it does not count, because the page was not finished |
| Did they work at the same time? | **Yes,** for 1 minute and 40 seconds of 2 minutes and 18 seconds |
| Which models worked? | Claude Code: claude-opus-5-6, named by the service. Codex: gpt-6.1-terra, named by its program. Antigravity: set to gemini-helium, **not confirmed** |

| | Antigravity | Claude Code | Codex |
|---|---|---|---|
| Made | `index.html` | The plan, the shared interface, `server.js`, `api.json`, `package.json`, a review | `api.test.js` |
| How far | Was trying its page out | Finished, its review was running | Finished and approved |
| Turns | 2 | 3 | 1 |
| Tokens that count for the limit | 81,212 | 69,880 | 25,721 |
| Tokens read again from the cache | 142,115 | 234,926 | 790,618 |

- **Why it ended.** The limit was too low for this work, as this report had feared. 176,813 tokens were used when all had stopped, 18% more than the limit. Antigravity does tell its tokens after each answer of its model, but simul ai did not read that and learned them only at the end of a turn. So the sum jumped over the limit. **Earlier versions of this report said 184,836.** simul ai had counted the thinking of Antigravity twice. [What was wrong](#how-the-tokens-are-counted)
- **What was close.** Codex got the unfinished files of the other two, put them together in a temporary folder and ran its tests there: 11 of 11 passed. After the run, the three unfinished parts were put together by hand, unchanged, and tried out with the same 15 points, also in a real browser: **all 15 were met.** So the parts fit each other. It is still no result of the run, because the team did not bring them together itself, and the page and the server had no finished review.
- **What simul ai did wrong** is in the next section.

## Version 0.7.0

This version answers the review after the first live run. No real model was asked for it. "Simulated" means scripts in the place of the agents. "Real programs" means Antigravity, Claude Code and Codex themselves, with a pretend service instead of a model.

### How the tokens are counted

The three programs do not count the same things. This was measured with the real programs and an answer of known size:

| | Antigravity 1.6.4 | Claude Code 2.1.358 | Codex 0.180.0 |
|---|---|---|---|
| Input | Without what comes from the cache | Without what comes from the cache, and what is written to it apart | **With** what comes from the cache |
| Output | With the thinking | With the thinking, which is not told apart | With the thinking |
| The numbers are for | One turn | One turn | The whole conversation |
| Told | After each answer of the model | After each answer of the model | After each answer of the model |

- **The mistake of the first run.** simul ai added the thinking of Antigravity to its output, which contains it already. So the parts were larger than the sum that Antigravity told, 89,235 instead of 81,212. The whole run used 176,813 tokens and not 184,836. The sum with the cache, 1,344,472, was right.
- Each program has its own rules and its own test now (`agents/usage.mjs`). When the parts and the sum of a program do not fit, the difference is written down and not hidden.
- The performance report shows new input, what was written to the cache, what was read from it, output and thinking apart, for each agent, each kind of work and each turn, with what was expected. What a program does not tell is "not told" and never 0.
- The limit counts new input and output. The numbers of the three are added for the limit only. They do not say which agent is more economical, and the report says so.
- **Not known by anybody:** what a call used that was cut off while the model still answered. Such turns are counted and named.

### Working within a budget

| Before | Now |
|---|---|
| A turn began while anything was left | A part begins only when its review, the bringing together and the last check are likely to fit too |
| Turns that ran did not count until they told something | They count with what they are likely to need, from their first moment |
| One sum for everything | Shares for planning, building, questions, reviews, bringing together and the last check. You can change them |
| Nothing happened before the end | At 50% the rest is added up. At 70% optional discussions are left out. At 85% only what is needed is done. At 95% everything is saved and the agents come to an end. You can change these too |

The estimates come from the turns of this run, then from earlier runs, and at first from the two live runs. They are guesses, and a turn that needs much more is still stopped. A required review or a test is never left out. When they do not fit, the work stops and asks.

### When the tokens do not reach

simul ai saves every part, also half-done files, with its author, version, tests, reviews, open questions, the interfaces and what is missing. It puts everything together in a folder of its own and runs the tests of the project there. No agent is asked for this. That folder never counts as finished and never gets into your project. The run goes on from there only after a new yes, and what is finished is not done again.

### The rehearsal

The small test with simulated agents, each turn as expensive as in the live run:

| Limit | What happened |
|---|---|
| 300,000 tokens | Finished with 250,000 tokens in 12 turns. All parts reviewed and brought together, one planted mistake found and corrected |
| 150,000 tokens, as in the live run | Stopped in order at 127,000 tokens. One part was in the project. The others were saved, with a list of what was missing. After more tokens were allowed, it went on from there and finished |

This rehearsal found three mistakes of the new budget itself, which are corrected and have tests: a part counted twice while its files were being saved, a correction that never began, and a correction that went to another agent only because that one was cheaper.

### Less text at the start

The first message of a conversation, in characters, with the real programs:

| | 0.6.4 | 0.7.0 | The same in both conversations of the agent |
|---|---|---|---|
| Antigravity | 55,663 | 55,762 | 53,195, before 46,723 |
| Claude Code | 40,770 | 36,861 (10% less) | All instructions and tools, before 14,602 |
| Codex | 46,989 | 39,361 (16% less) | 37,238, before 39,222 of a longer text |

- What is the same at the beginning can be read from the cache of the service. Whether that happens, only a live run shows.
- Codex starts without helpers, apps and its own browser, and Claude Code without its own notes. Both are documented settings.
- **Antigravity did not get smaller.** Almost all of its start are its own instructions and tools. The only documented way to leave them out is an agent of your own, and that would also drop its instructions for working well.
- In the live run, Codex asked for files of others 14 times, 10 times for one that it had already got. Now it can get everything of a teammate in one step, as copies in a folder. In the tests that needs one request. How real models use it is not known yet.

### A page whose author cannot open it

On a Mac, Antigravity cannot reach a server that it starts. When its page is reviewed, a teammate who can is preferred, and is asked to start the app and look at the page there. The last check names such parts again, and simul ai opens the finished page in a real browser itself.

### The two tests that timed out on the Mac

After 0.6.4, 34 of 36 tests with the real programs passed on the Mac. In the other two, Antigravity and Claude Code each had to start a server of the project, and nothing happened until the time was over.

| When | What was seen |
|---|---|
| Afternoon of 29 December | Programs in a sandbox hung on this Mac, usually the first four of a minute, while macOS wrote down what the sandbox had refused. Both tests timed out. They passed 3 of 3 times when the hangs of that minute were used up before |
| Evening of the same day, without a restart | No program hung any more, 0 of 24 with the look of simul ai and 0 of 156 in the old ways. **Both tests passed 16 of 16 times, each in 1.7 to 2.7 seconds** |

- **Very likely it was the hang of macOS,** because both came and went together. It is no proof: by then nothing hung, so it could not be seen where a program waits. A port, the start of a server or a program that was left over are not ruled out by evidence.
- **What the correction of 0.6.4 solves:** the own box of simul ai, in which the tests of a project run. With the old rules it hung 15 times, with the new ones 0 of 24 times, during the hang itself.
- **What it does not solve:** Claude Code and Antigravity make their own sandboxes. When the fault comes back, their commands can hang again.
- No time limit was made longer, and no test was made easier. Before a live run, simul ai now looks for the hang and does not start when it sees it. This look was written after the fault was gone, so it has never been seen to find one.
- The test with two computers had kept its program open for two minutes after it was finished, because of a timer that nobody cleared. That is corrected.

## Version 0.6.3

Everything here was found in the records of the live run. Each correction has a test that failed before.

**A wrong correction in 0.6.3.** It allowed `localhost` and `127.0.0.1` in the settings of Antigravity, and this report called the browser problem solved. The real program 1.6.5 on a Mac showed that nothing had changed: its sandbox refuses the connection with and without that rule, for a command and for a browser. On Linux its commands reach their own server without the rule too. So 0.6.4 takes the rule out again. Windows was not tried, and is treated like a Mac.

| Mistake | What happened in the run | Now | Tests |
|---|---|---|---|
| The preview took the recommended model of Codex for the usual one | It said gpt-6.3-astra, and gpt-6.1-terra worked, as set by the user | Codex is asked for its settings, which asks no model. The yes belongs to the named models, and another one ends the run | `agents`, `trial` |
| A rule closed the folder with the descriptions of the team's tools for Antigravity | It tried to read eight of them and got eight refusals | It can read exactly these. All that lies beside them stays closed, tried with the real program | `agents`, real programs |
| Antigravity tried its page in a browser, and nothing had told it that this cannot work on a Mac | The try ended with "access denied", and its request to leave the sandbox was refused | It is told before it starts, and names what it could not check. A teammate has to try that | `ledger`, `agents`, real programs |
| A file of a teammate came only as text | Codex asked for `server.js` five times and wrote four files down again. The reviewer of the tests wrote a server of its own, because it did not have the real one | The answer also names a copy, outside of all workspaces, that can only be read | `waste`, real programs |
| Tests of a part that needs a part of somebody else counted as failed, and also as tests of the common version | The report named two failed test runs, and there was no mistake. One of the ten steps counted as shown, and was not | They are told apart, and count for neither | `trial` |
| The report said "Files of Claude Code: none" and "You stopped the work" | Finished files were not named, and nobody had stopped it | Files that were not brought together are named as such, and a trial says that it ended itself | `trial` |

**One more, found by a test that failed once in the full run.** When the limit of a plan is over, simul ai waits five more seconds before the agent works again. A review that began in exactly these seconds was left to the author. Now it waits. This has nothing to do with the live run.

### The locked box that hung on a Mac

On 29 December, the test of the packed app suddenly failed on a Mac with macOS 27.2.1, with 0.6.3 and with 0.6.4 alike. Until that afternoon it had passed. simul ai said that the sandbox of the system did not start, and did not run the tests of the project.

- **What was seen.** Node waited before its first line, for more than 90 seconds, for the answer of macOS to a service that the box does not allow. Usually four programs hung, then all worked until about a minute after the first one, and then the next four hung. Shell commands never did.
- **What helps.** Rules that refuse the same things, but do not have the refusals written into the log of macOS. In the same minutes in which the old rules hung, these did not hang in 12 of 12 tries, and the whole check of the box, which also tries to get out, passed 9 of 9 times. The finished 0.6.4 was tried in four more such minutes: the old rules hung 15 times, the new ones not once in 24 tries. Allowing the two services that were asked for did not help every time, and would open more.
- **What stays.** Claude Code and Antigravity run commands in sandboxes of their own, and simul ai cannot change those. While the fault lasts, a Node or Python command of theirs can hang until its time limit. It is not known whether a restart of the Mac clears the fault.
- **What is not known.** Why it began on that day, and what exactly gets stuck inside macOS. The price of the correction: whoever looks for a mistake no longer finds the refusals in the log of macOS.

## Version 0.6.2

### Releases of a model

The review showed that `gemini-3-pro-20260201` counted as `gemini-3-pro-20260101`. That is confirmed: one function removed the date from every name before names were compared, and it was used for every comparison. Now a name is taken apart into the maker in front, the name and the day of the release, and each question has its own answer: manufacturer, family, short name, name, release. [All cases](how-it-works.md#which-model-answers)

- A name without a date stands for each release of it. When you ask for a certain release and the program only tells the name, the result is "could not be checked", and the strict choice stops the agent.
- Short names count only as far as their makers document them: those of [Claude Code](https://code.claude.com/docs/en/model-config.md), and [names that end with `-latest`](https://ai.google.dev/gemini-api/docs/models). Before, any single word out of a name was enough, so `mini` fitted `gpt-5.5-mini`.
- The dates of OpenAI (`-2026-04-01`) and Google Cloud (`@20260101`) are understood, which was not so before. They could have given a false alarm.
- A release that changes in the middle of the work is told, and stays in the report.

### The memory test that failed once

The test "a page that takes too much memory is stopped" got an empty explanation in one full run on a Mac.

**What happened.** The explanation was not lost. It was empty because the test page was never stopped: it waited for its 18 seconds and passed. The limit was missed, because simul ai asked `ps` for the memory, and `ps` leaves out what macOS has squeezed together. Measured on the same Mac with a page that held 2,400 MB:

| | Its whole memory, told by `top` | Seen by simul ai 0.6.1 |
|---|---|---|
| First run | about 2,570 MB | at most 2,097 MB, then down to 1,773 MB |
| Second run | about 2,570 MB | at most 2,218 MB, then down to 1,924 MB |

The limit of the test is 2,000 MB. How much is squeezed depends on what else the computer does, so the test usually passed. Nobody recorded the memory in the run that failed, so this is very likely the reason, and not proven for that one moment.

**This was more than a weak test.** The same measurement guards everything that simul ai runs. On Linux it could be missed too: a program with 500 MB on the disk was seen as 11 MB. Tried with real swap memory, it is now seen as 511 MB and stopped.

| Looked at | Result |
|---|---|
| How often it is looked at | Four times a second, which is enough. The closer look on a Mac takes 0.6 to 0.8 seconds, so it is taken with pauses, and every five seconds for a program that looks small |
| A busy computer | Not the reason. With 24 busy programs beside it the page took its memory just as fast |
| No answer from `ps` | Counted as 0 MB, so there was no limit at all. Now the run is stopped after about five seconds, with that reason |
| The browser ends while its memory is looked at | A late answer could still stop something. Now it changes nothing |
| A page that crashes | Was only noticed after 25 seconds, as "did not finish in time". Now it is noticed at once, and named |
| A page that never comes to an end | It went on working beside the next tests. Now its browser ends with it, and the next test gets a new one |
| An error without text | **Counted as passed.** Now only a clear success counts |
| The explanation | In words, and as data: which test, which limit, how much was allowed, how much was used |

The test takes its memory as slowly as before, so that it does not become easier to pass. It was repeated on Linux (3 times alone, 3 times beside 12 busy programs, once in the full run) and on the same Mac (5 times alone, 3 times beside 10 busy programs, twice in the full run). It passed all 17 times. On the Mac it took 2.4 to 7.9 seconds, and 20.7 seconds in the run that had failed. These busy programs used the processor. The memory of the Mac was not short on purpose, because that would have slowed down everything else on it.

### The report of the live test

It now also has the 14 points that the demonstration has to show, one by one, the files of each agent, the tokens of all together, and the verdicts. An app that works, agents that talk to each other, and a confirmed model stay three separate answers. The code for the approval now also belongs to one version of simul ai.

## Version 0.6.1

### The mistakes

| Mistake | What 0.6.0 did | What 0.6.1 does |
|---|---|---|
| Unknown manufacturer (found by the review) | Antigravity with the reported model `unlisted-v1` counted as confirmed, and the strict choice let it work. Repeated and confirmed | It could not be checked. The strict choice stops it |
| Manufacturer instead of family (found by the review) | `gemma-3` was fine for Antigravity, because Google makes it | It is no Gemini model, so it is wrong |
| A known word somewhere in the name | `fast-gemini-clone` counted as a model of Google | Only how a name begins counts. This one is unknown |
| Another known maker | `grok-4` was let through as unknown | It is known to be another maker, so it is wrong |
| Several models in one turn | Only the last one was remembered | All of them count |
| A wrong model early in a project | Hidden when the right one worked later | It stays, with the number of the turn |
| Claude Code's own notes, such as an error | Their made-up name `<synthetic>` could count as a model | It is ignored |
| An open question when a project is closed | It kept simul ai awake for up to 150 seconds | It ends at once |

The ten cases that the review asked for are tests now, in `test/models.test.mjs`.

### Antigravity

These interfaces were looked at in its documentation, and tried with the real version 1.6.4 and a pretend service:

| Interface | Does it name the model that answered? |
|---|---|
| The Agent Client Protocol (`agy acp`), which simul ai uses | No, only the one that is set |
| The answers of its [command line](https://antigravity.google/docs/cli/headless.md) as JSON | No, only one that was asked for |
| Its [hooks](https://antigravity.google/docs/hooks) | They name the model of each call. The service answered as `gemini-pretend`, and the hook still said `gemini-4-neon-high`. So this shows what was called, and not who answered |
| Its private files | The name of the answer is there. They are not documented, so simul ai does not read them |

simul ai now uses the hook. The best word for Antigravity is "called", which counts as low confidence and never as confirmed.

### Fewer turns and less text

| Idea | What came of it |
|---|---|
| One shared plan instead of three proposals | **Adopted for every clear task,** also for long ones and for those that only use a big word such as "platform". Proposals stay when something is open: the architecture, a rewrite, "which database", "not sure", or no named parts. Simulated: 14 turns instead of 17, 49,020 characters instead of 54,275, the same 13 of 13 points, and about one second less |
| Reviews that contain only what matters | **Adopted for package lists.** A `package-lock.json` with 400 entries was about 11,000 characters in every review. Now the reviewer reads that it changed. The benchmarks have no such file, so their numbers stay the same |
| Facts told once for each conversation, interfaces sent again only when they change, only changed files in a second review, a reviewer chosen by risk, a message when a needed part is ready | Already there since 0.5 and 0.6. Looked at again, nothing to change |
| Only the name and version of a new file instead of its text | **Not adopted.** The reviewer has to read the file anyway. Then its program reads it with a tool, which costs the same text and one more call of the model |
| A saved summary of the architecture | **Not adopted.** It can be out of date without anybody noticing. The plan and the interfaces already say what was settled |
| One conversation for each agent instead of two | **Open.** Opening a conversation is probably the largest cost of a small task. But then an agent could not answer while it builds. The performance report of the live test shows what the first turn of each conversation really costs, and that can decide it |

Fewer characters are not the same as fewer tokens on your bill. Programs add text of their own, read files, and take a part from a cache. Only a live run can show that.

The ten situations of `bench/team.mjs` were measured again. Turns are the same everywhere, and so is the text, except for differences by chance where many parts run at once.

## How far each thing is proven

There are seven kinds of proof here, and none of them stands for another one.

| Kind | What is real in it | What was proven |
|---|---|---|
| Scripted tests | Files, Git, processes, encrypted lines, locked boxes. The agents are scripts | 645 tests pass on Linux. On a Mac 640 pass with 0.7.0, and one does not apply there: planning, building at the same time, messages, reviews, merging, failures, limits, taking back |
| Tests with pretend services | The adapters, against stand-ins that speak the languages of the three programs, and against pretend services for the classroom | Sign-in states, limits, errors, broken lines, stopping. Part of the number above |
| Real programs with pretend models | Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.180.0 with their own sandboxes, on Linux, and also on a Mac with 1.6.5, 2.1.358 and 0.179.0. A script gives the answers of the model | All three start, get messages in the middle of a turn, build the same app together and pass its checks, also in the small test. All 46 tests pass on both |
| Live tests with signed-in models | Everything | **Twice, and finished once,** each time the same small app. Planning, building at the same time, questions with answers, reviews, bringing together and the last check worked. Correcting a mistake was not needed, so it was not seen. [The second live run](#the-second-live-run) |
| Two physical computers | Everything | **Not done.** The test is ready and was rehearsed on one computer |
| The packed app | The finished app with a practice team | Passed on Linux and on a Mac |
| Finished apps tried out | The app that a team built is started and used from the outside | 13 of 13 points, and 15 of 15 in the small test, with simulated developers and with the real programs and pretend models |

### Ready to use, as far as it could be tested

The team with all its ways of working, tests in the locked box, reviews, delivery and taking back, the practice run, the classroom, and the apps for Linux and Mac.

### Not production-ready, because the real thing was never tried to the end

- Signed-in agents with real models: two runs of one small app. How they do with a larger project is not known
- Two real computers in a real network
- A real Windows, and WSL 2
- The services behind API keys with real keys, and a real Ollama or LM Studio

## What was wrong in 0.5

| Mistake | What could happen | Now | Tests |
|---|---|---|---|
| One reply counted for every open question to the same agent | The report said that five questions were answered although only one was | An answer belongs to one question. Every other one stays open, with its reason | `track`, `trial` |
| The whole collaboration could count as successful with unanswered questions | A wrong success | A required question without its answer keeps a run from being verified | `track`, `report`, `trial` |
| Several agents that began at the same moment could go beyond the limit of turns | More use of the plans than was agreed | A turn is counted before it begins, one after the other | `limits` |
| A limit of tokens was looked at only after a turn | One long turn could use far more | Running turns are stopped when the sum is reached, as far as the programs tell it in time | `limits`, `agents` |
| The trial counted memory that programs share once for each program | The app and the teams looked twice as hungry as they are | Shared memory is counted once, on Linux and on a Mac | `watch` |
| The first page waited for the slowest agent before it showed any | Seconds without anything to see | Each agent appears as soon as it is found | `roster`, `hub` |

## Less text, fewer turns

simul ai writes down for every turn where its text comes from. In the simulated trial of version 0.5 with three agents, 67,359 characters were made up like this:

| Part | Share |
|---|---|
| Reviews: the task, the changes, the rules | 43% |
| Introductions and rules for each conversation | 17% |
| Your request, told again | 13% |
| Descriptions of the form of an answer | 9% |
| Everything else: tasks, messages, interfaces | 18% |

What was changed:

- Each conversation gets a fact once. It is told again only when it changed, when the program shortened the conversation, or when many turns lie between.
- Three agents vote about their proposals only when one of them finds the job large, or when you want a lot of discussion. That saves three turns.
- The rules at the start of a conversation are shorter, and each workplace and desk only gets those that matter there.
- For a clear task with several parts one agent writes the plan, instead of three proposals. That saves three more turns.

| All three agents, simulated | 0.5 | 0.6, with proposals | 0.6, with one plan |
|---|---|---|---|
| Characters sent | 67,359 | 54,275 | 49,020 |
| Turns | 20 | 17 | 14 |
| Points met | 13 of 13 | 13 of 13 | 13 of 13 |

Reviews and tests stayed as they were. No check was taken out to save text.

What simul ai writes is only a small part of what a model reads. Each real program adds its own instructions and tools. With the versions above, the first request of a conversation has between 47,000 and 60,000 characters, and a team of three opens up to six conversations. That is why fewer conversations and turns matter more than shorter texts.

## How many agents a task needs

"Automatic" chooses between one developer, one with a reviewer, two in parallel, two with a reviewer, three in parallel, a competition, and the full collaboration. It looks at the size of the task, the parts that can be built side by side, how often they depend on each other, who is ready, what is left of each plan, and what each agent was good at in your own projects. The window says for each agent why it takes part or stays out. Your own choice always counts.

**What it does not claim.** The turns follow from the way of working itself. A time is shown only after three finished runs of the same size and way, as the range that was seen. Before that it says that nobody knows. The rules were checked with 18 tests, but not yet against real projects.

## What became of each message

Every message has one of eight kinds and one of ten states, from "created" to "resolved" or "unresolved". [The list](how-it-works.md#messages). The report of a project names each question, who asked, who should have answered, what became of it, and if it changed something.

## Which model worked

| Program | The best that can be known | Seen with |
|---|---|---|
| Claude Code | The service named the model in its answers | Real program, pretend service that answered under another name |
| Codex | The program says which model did the turn, and when the service changed it | The same |
| Antigravity | A hook of the program names the model for each call. **Who answered cannot be confirmed** | The same |

Antigravity has to use a Gemini model, Claude Code a Claude model and Codex a model of OpenAI, unless you say something else. With the strict choice an agent with another or an unknown model gets no work. An agent that is signed in with a plan never changes to paid use by itself: Claude Code and Codex are stopped before that begins, and Antigravity is started with its credits switched off. This was tested with pretend services.

## The small live test

`node trial/index.mjs --live --setups S` prepares it, and starts only with the code that belongs to exactly this work. [What the agents have to do](trials.md#the-small-test)

| | With simulated developers | With the real programs and pretend models | Live |
|---|---|---|---|
| Programs started | No, there are none | **Shown** | **Shown** |
| Signed in with their own plans, real models known | No | No | Signed in: **shown**. Models: two of three |
| The ten steps, from the shared interface to the check of the app | 10 of 10 | 10 of 10 | 4 of 10. 0.6.2 counted 5, one of them wrongly |
| The app works | 15 of 15 points | 15 of 15 points | 0 of 15 points, nothing was brought together |
| Turns of 15 | 12 | 12 | 6, then the limit of tokens |

**Can the limits really be held?**

| Limit | Held? |
|---|---|
| 15 minutes, 15 turns, one correction for each part | Yes, exactly |
| 150,000 tokens | For Claude Code and Codex within one answer of the model. Since 0.7.0 for Antigravity too. In the live run, before that, it was 26,813 tokens beyond. No program tells what a call used that is cut off while the model still answers |
| 30 percent of each plan stays | Only where the program says what is left |
| No paid use, no API key | Yes. An agent that is signed in with a key keeps the test from starting |
| No second try | Yes. The test runs once |

**The 150,000 tokens of the first run were too few.** The live run used 176,813 and still needed the end of the page, two reviews, the last check, and maybe corrections. The second run finished with 292,497.

## One, two or three agents

The same task for one agent, two and three: a small app for tasks, in an empty folder, with the same 13 checks at the end. **Simulated developers, five runs of each setup.** They are scripts that need about 23 seconds of building for all parts together. No AI was asked.

The middle value of five runs, with the lowest and the highest behind it:

| Setup | Points | Whole time | First finished part | At least two at work | Turns | Characters sent |
|---|---|---|---|---|---|---|
| A: Claude Code alone | 13 of 13 | 36.2 s (36.2 to 36.6) | 36.2 s | 0 s | 1 | 1,393 |
| B: Antigravity alone | 13 of 13 | 36.3 s (36.1 to 36.5) | 36.3 s | 0 s | 1 | 1,393 |
| C: Codex alone | 13 of 13 | 36.2 s (36.2 to 36.5) | 36.2 s | 0 s | 1 | 1,393 |
| D: Claude Code and Codex | 13 of 13 | 28.8 s (27.9 to 29.1) | 12.7 s | 12.0 s | 16 | 47,072 |
| E: All three, with proposals | 13 of 13 | 25.3 s (24.7 to 25.4) | 12.7 s | 15.2 s | 17 | 54,275 |
| F: One builds, another one reviews | 13 of 13 | 38.0 s (37.8 to 38.6) | 37.7 s | 0 s | 2 | 23,176 |
| G: All three, with one plan | 13 of 13 | 24.3 s (24.2 to 24.7) | 11.9 s | 14.4 s | 14 | 49,020 |

All 35 runs met every point. The spread of the whole time was between 0.2 and 0.5 seconds.

**Where the time of a team goes** (all agents added up, middle values):

| | D | E | F | G |
|---|---|---|---|---|
| Planning | 3.0 s | 3.9 s | 0 s | 1.2 s |
| Building | 30.9 s | 41.0 s | 36.2 s | 41.1 s |
| Reviewing | 3.1 s | 3.1 s | 0.5 s | 3.1 s |
| Tests run by simul ai | 1.8 s | 1.7 s | 0.6 s | 1.6 s |
| Claude Code without work | 13.9 s | 10.2 s | 37.5 s | 10.1 s |
| Antigravity without work | | 8.9 s | | 8.8 s |
| Codex without work | 6.8 s | 9.5 s | 1.8 s | 9.4 s |

**What this shows, and what it does not:**

- For this task three took 0.70 times as long as one, and 0.67 times with one plan. Two took 0.79 times as long.
- They needed 35 to 39 times as much text from simul ai for it. In real use that costs a part of your plans.
- One builder with a reviewer was 5% slower than one alone. What a review is worth cannot be seen here, because the simulated developers make no real mistakes.
- **The memory cannot be compared.** The same setup needed between 59 and 215 MB, so the differences between setups say nothing. The computing time was 0 to 2 seconds everywhere.
- Tokens and the use of plans are unknown, because no model ran.
- It is one task with parts that suit a team. **From these numbers nobody can say that a team of real AIs is faster or better.** The live comparison is prepared and needs an approval of its own.

## Memory, start and idle use

Measured with `npm run measure` in the folder `desktop`, on Linux without a graphics card, with the finished apps of both versions and the three real programs, not signed in. The two apps took turns: 10 starts of 0.5 and 16 of 0.6. Middle values of each round, and behind them the lowest and the highest start.

| | 0.5 | 0.6 |
|---|---|---|
| The page is there | 0.7 to 1.0 s (0.63 to 1.08) | 0.8 to 0.9 s (0.71 to 1.11) |
| The first agent is shown | 1.5 to 1.9 s (1.47 to 1.95) | 1.0 to 1.1 s (0.92 to 1.19) |
| All three agents are shown | 1.5 to 1.9 s (1.48 to 1.96) | 1.2 to 1.4 s (1.16 to 1.46) |
| Quitting | 0.1 s, nothing is left running | the same |
| Memory after opening, shared memory counted once | 425 MB | 401 MB |
| The same moment, counted the old way | 758 MB | 697 MB |

- **The new way of counting saves no memory.** It only stops counting the same memory several times. The 24 MB between the versions are small, and their cause was not looked for, so please do not read them as a success.
- **Where the memory goes in 0.6:** graphics 93 MB, the window 87 MB, our page 77 MB, the engine 75 MB, and 60 MB for two helpers of Electron. In a comparison of its own an empty window without simul ai already needed 206 of 288 MB.
- **What made it faster:** agents are shown one by one, version and features are asked at the same time, Codex is started once instead of twice, and without a sign-in nobody waits for limits.
- **Tried and taken back:** looking for the agents before the page is there. It made the page appear later. Letting the page draw itself first, and looking for the agents after that, changed nothing.
- **The price:** the empty page can appear up to 0.2 seconds later than in 0.5, because more programs start at the same moment. The agents appear 0.2 to 0.5 seconds earlier for it.
- **Idle:** the engine used no computing time at all in 25 seconds of watching, and woke up once.
- **Long sessions:** a project with 40 instructions and 11,120 events opens in 0.4 seconds. After 30 visits to it the page used as much memory as after 10, and the engine kept no listener of a page that was closed.
- **Not reduced:** the memory of Electron itself. It would need another kind of window, and that is a rewrite for a small gain.

## Two computers

**The test with two physical computers has not been passed, because nobody has run it yet.** `node trial/two.mjs` is that test. It goes through 16 points: pairing, strangers, what the other computer can do, a part that is built there, files in both directions, only new files, messages, the finished project, a broken connection, work that is done twice, finding each other again, stopping, new starts of both sides, and a network that you switch off yourself. [How to run it](computers.md#the-test-with-two-real-computers)

A rehearsal with two programs on one computer showed 15 points, and the last one stays open there because nobody can switch off a network for it. The test sees that both are the same computer and says "Not passed".

What was tested before, with two homes on one computer and the real encrypted line between them:

| What | Tested |
|---|---|
| Pairing, a wrong or old invitation, a stranger | Yes |
| Which agents the other one offers, and lies about it | Yes |
| Work there and here at the same time | Yes, also with the real Codex program |
| Only new files travel | Yes |
| The line breaks in the middle, at random moments | Yes, and nothing is lost |
| It comes back, and either side starts again | Yes |
| A result twice, or an old result after newer work | Yes. It changes nothing |
| Stopping, and removing the helper | Yes |
| **Two physical computers, a real network, a sleeping laptop, a firewall** | **No** |

## The Mac

Versions 0.6.2 to 0.7.0 were tested, built, installed and opened on a Mac with an Apple chip.

| Checked for 0.7.0 | Result |
|---|---|
| `npm test`, one run of 177 s | 640 passed, none failed, 1 skipped, because it is only for Linux |
| The real programs with pretend models | 46 of 46 passed, with Antigravity 1.6.5, Claude Code 2.1.358 and Codex 0.179.0. The two that had run out of time [passed 16 more times](#the-two-tests-that-timed-out-on-the-mac) |
| The small test with simulated developers | 15 of 15 points |
| The window of the app, and the packed app | 4 of 4, and 2 of 2, each at the first try |
| The installed app | Answers as 0.7.0, finds all three agents, and says that it can run tests. The one project and the settings are unchanged |
| The preview of the small live test | Names the right models and the estimate. It waits for a yes |

| Checked for 0.6.4 | Result |
|---|---|
| `npm test`, one run of 215 s | 605 passed, none failed, 1 skipped, because it is only for Linux |
| The real programs with pretend models | 34 of 36 passed. For Antigravity and Claude Code, the test with a server of the project ran out of time. Both passed 3 of 3 times when the fault of macOS was not active, so [that](#the-locked-box-that-hung-on-a-mac) is very likely the reason |
| The window of the app | 4 of 4 |
| The packed app | 2 of 2, three times |
| The installed app | Answers as 0.6.4, finds all three agents, and says that it can run tests. The one project and the settings are unchanged |
| The preview of the small live test | Names the right models. It waits for a yes |

| Checked for 0.6.3 | Result |
|---|---|
| `npm test`, one run of 228 s | 603 passed, none failed, 1 skipped, because it is only for Linux |
| The real programs with pretend models, for the first time on a Mac | 35 of 36 passed. The one that failed: a command of Antigravity cannot connect to a server of the project. 0.6.4 is the answer to that |
| The window of the app | 4 of 4 |
| The packed app | The first time 1 of 2, then three times 2 of 2. Right after the build, the list of agents did not appear within 60 seconds. **The reason is not known.** The test tells more now if it happens again |
| The preview of the small live test | Names the right model for Codex. It waits for a yes |

| Checked for 0.6.2 | Result |
|---|---|
| `npm test`, two runs of 214 and 231 s | Both times 598 passed, none failed, 1 skipped, because it is only for Linux |
| The memory test | [Passed every time](#the-memory-test-that-failed-once) |
| The window of the app, and the packed app | 4 of 4, and 2 of 2 |
| The installed app | Answers as 0.6.2 and finds Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.179.0, all signed in with their plans |
| Projects and settings | There were none before and none after. The settings folder has the same files |
| The preview of the small live test | Ready, no hindrance. It waits for a yes |

These were the results of 0.6.1:

| Checked for 0.6.1 | Result |
|---|---|
| `npm test`, one run of 222 s | 583 passed, 1 failed, 1 skipped, because it is only for Linux |
| The one that failed: a page that takes too much memory is stopped | Its file was repeated alone, and all 67 passed. [The reason](#the-memory-test-that-failed-once) was found for 0.6.2 |
| The window of the app, and the packed app | 4 of 4, and 1 of 1 |
| The installed app | Answers and finds Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.179.0, all signed in with their plans |
| Projects and settings | There were none before, so it could only be seen that none appeared or went away. A project of 0.6.0 was opened with the new code on Linux |
| The preview of the small live test | Ready, no hindrance. It waits for a yes |

The first build on the Mac lacked npm, because of how the source was copied, and the test of the packed app did not notice. That test now starts the Node, npm and npx of the app.

These were the results of 0.6.0:

| Checked | Result |
|---|---|
| `npm test`, one run of 294 s | 562 passed, none failed, 1 skipped. The skipped one is about a way of counting memory that only Linux has |
| The window of the app, and the packed app | 4 of 4, and 1 of 1 |
| The installed app | Found Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.179.0, all signed in with their plans. No model was asked |
| What is left of the plans | Claude Code and Codex tell it. **Antigravity tells nothing** |
| The small live test | Ready. It refused to start without its code, as it should |

Both finished apps took turns, with 2 rounds of 3 starts each. The middle value of each round:

| | 0.5 | 0.6 |
|---|---|---|
| The page is there | 0.40 and 0.38 s | 0.47 and 0.42 s |
| The first agent is shown | 0.70 and 0.75 s | 0.49 and 0.44 s |
| All three agents are shown | 0.70 and 0.75 s | 0.70 and 0.73 s |
| Quitting | 0.26 and 0.23 s | 0.15 and 0.20 s |
| Memory without use, shared memory counted once | 191 and 189 MB | 190 and 191 MB |
| The same moment, counted the old way | 466 and 459 MB | 528 and 480 MB |

The first agent appears about 0.2 to 0.3 seconds sooner. **All three together, and the memory, are the same as in 0.5.** The measurement used an empty home folder, so it does not show how long the answers about your own sign-ins take. Six starts of each version are few, and small differences mean little.

## How it was tested

| Level | Result |
|---|---|
| All tests, `npm test` | Linux: 645 passed, none failed, none skipped. Mac: 640 passed, none failed, 1 skipped |
| The real programs with pretend models, `npm run test:real` | 46 of 46 passed, on Linux and on a Mac |
| The window of the app | 4 of 4 passed, on Linux and on a Mac |
| The packed app | 2 of 2 passed, on Linux and on a Mac. On the Mac, 0.6.3 failed once for a reason that is not known |

These tests use no account, no plan and no money. **They do not prove that the real services behave the same way.**

| File in `test/` | What it covers | Passed |
|---|---|---|
| `agents` | The connections to the three programs, and the guard | 64 |
| `leash` | Nothing goes on alone after a hard end | 2 |
| `roster` | Finding the programs, sign-in, connection tests | 13 |
| `models` | Manufacturer, family and model, what they have to be, and what is known for each turn. Names, short names and releases | 31 |
| `team` | History, messages, tools, tasks, reviews, memory | 35 |
| `work` | Whole projects, with trouble in the middle | 25 |
| `together` | Helping, disagreeing, testing, fixing | 31 |
| `review` | What a review and all reviews together are worth | 17 |
| `modes` | The ways of working | 8 |
| `advice` | How many agents a task needs | 18 |
| `limits` | Limits of plans, turns and tokens, budgets, choice of agent and model | 29 |
| `budget` | Estimates, shares, the four steps, and what is saved at a stop | 17 |
| `spending` | Tokens by agent and kind of work, and two runs beside each other | 4 |
| `waste` | No rounds that decide nothing, and nothing told twice | 16 |
| `ledger` | Where the text to the agents comes from | 6 |
| `track` | What became of every message | 19 |
| `measure` | The numbers of a run, and what its messages led to | 13 |
| `report` | Finished or verified, and the report | 11 |
| `repo` | Copies, merging, delivery, taking back | 25 |
| `checks` | Finding and running the tests of a project | 9 |
| `box` | The locked box, and the watch over the memory | 16 |
| `link` | The encrypted connection | 10 |
| `far` | Agents on another computer | 26 |
| `broken` | Broken lines, old files, and what travels | 8 |
| `hub` | Starting, saving, keys, choices, several projects | 28 |
| `server` | The server, its pass word, the previews | 9 |
| `story` | What the page shows | 33 |
| `app` | The engine inside of the app | 10 |
| `example` | The practice run | 3 |
| `trial` | The trials, their proof, the small test, the performance report, and the lock before a live run | 28 |
| `watch` | Shared memory counted once | 3 |
| `two` | The test with two computers, rehearsed on one | 2 |
| `room` | The classroom | 69 |
| `local` | Models on your own computer | 7 |
| **Together** | | **645** |

## Measurements

The agents and the AIs in these measurements are scripts that take a fixed time. The numbers show what simul ai itself does. **They say nothing about how fast or how good a real AI is.** `node bench/team.mjs`, `node bench/classroom.mjs`, `node --expose-gc bench/long.mjs` and `node trial/index.mjs` repeat them.

### The team in ten situations

To build or to fix a part takes 3 seconds here, and every other step half a second.

| | Situation | Result | Turns | All steps one after another | Time it took | First useful result | First part finished | Nobody works | Parts in work at once | Characters sent by simul ai | Of these told twice | Memory | Processor time |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | A small change in one file | done, 1 of 1 parts checked | 2 | 3.5 s | 4.0 s | 3.2 s | 3.8 s | 0.4 s | 1 | 4,643 | 0 | 77 MB | 0.4 s |
| B | A website of two parts, three agents | done, 2 of 2 parts checked | 9 | 9.5 s | 5.7 s | 4.2 s | 4.9 s | 0.5 s | 2 | 17,261 | 0 | 80 MB | 0.5 s |
| C | The same in a project of 200,000 characters | done, 2 of 2 parts checked | 9 | 9.5 s | 5.7 s | 4.2 s | 4.9 s | 0.5 s | 2 | 19,139 | 0 | 82 MB | 0.6 s |
| D | The same in a project of 400,000 characters | done, 2 of 2 parts checked | 9 | 9.5 s | 5.9 s | 4.3 s | 4.9 s | 0.6 s | 2 | 21,059 | 0 | 85 MB | 0.7 s |
| E | The same in a project of 3,000,000 characters | done, 2 of 2 parts checked | 9 | 9.5 s | 6.6 s | 4.5 s | 5.2 s | 0.9 s | 2 | 23,468 | 0 | 107 MB | 1.0 s |
| F | Six parts that do not need each other | done, 6 of 6 parts checked | 17 | 23.5 s | 9.1 s | 4.3 s | 5.0 s | 0.8 s | 3 | 25,229 | 1,125 | 93 MB | 1.0 s |
| G | An agent reaches its limit in the middle of a part | done, 6 of 6 parts checked | 18 | 25.0 s | 12.1 s | 4.2 s | 4.9 s | 0.8 s | 3 | 25,442 | 2,512 | 88 MB | 1.2 s |
| H | A computer goes away in the middle of a part | done, 6 of 6 parts checked | 18 | 25.0 s | 12.1 s | 4.3 s | 5.0 s | 0.6 s | 3 | 26,255 | 2,673 | 101 MB | 1.2 s |
| I | A website of two parts, two agents | done, 2 of 2 parts checked | 8 | 9.0 s | 5.6 s | 4.2 s | 4.8 s | 0.5 s | 2 | 14,541 | 0 | 80 MB | 0.5 s |
| J | Two parts with an open question each, in a project whose own tests take 2 s | done, 2 of 2 parts checked | 11 | 10.5 s | 11.6 s | 4.2 s | 6.9 s | 0.4 s | 2 | 18,101 | 220 | 81 MB | 0.6 s |

"Characters sent" is everything that simul ai writes to the agents. What they read with their own tools comes on top. "Told twice" counts lines that the same conversation had been told before.

### The classroom with API keys, next to its older versions

Three AIs. "Before" is the version before 0.3, measured by us. The independent review had measured an even earlier state with 15 calls and 2,409,287 characters.

| Situation | Calls before | Calls in 0.3 | Calls now | Characters before | Characters in 0.3 | Characters now | Less than before |
|---|---|---|---|---|---|---|---|
| A small change | 26 | 5 | 5 | 22,021 | 7,596 | 7,596 | 65.5% |
| Two parts, a new project | 26 | 19 | 19 | 22,084 | 19,634 | 19,632 | 11.1% |
| Two parts in a project of 200,000 characters | 26 | 19 | 19 | 5,170,786 | 117,731 | 117,729 | 97.7% |
| The same, every part debated (Deep) | 26 | 26 | 26 | 5,170,786 | 158,722 | 158,724 | 96.9% |
| Two parts that change files others need, 200,000 | 26 | 19 | 19 | 5,187,155 | 457,573 | 457,573 | 91.2% |
| Two parts in a project of 400,000 characters | 26 | 19 | 19 | 10,314,559 | 199,994 | 199,994 | 98.1% |

With 200,000 characters, the largest single prompt went from 199,629 characters to 7,453.

**Not measured,** because it needs real models: tokens, the use of the plans, the time until the first word, and the quality of the result.

## Known limits and remaining risks

- **How real models behave in it is unknown.** They may write reviews in a wrong form, ask too much, or ignore a message. simul ai has an answer for each of these. Most of them were tried only with scripts.
- **A plan is used up faster by three agents than by one.** No program says beforehand how much a run takes.
- **The memory limit is no wall.** simul ai looks at it in intervals, on a Mac about once a second for the squeezed part. A page that takes 1 GB in a second can go beyond its limit by about that much before it is stopped.
- **Agreeing is not the same as being right.** Reviews and tests find many mistakes, not all. "Verified" is about what was checked, and no promise that there is no mistake.
- **The model of Antigravity cannot be confirmed,** and it can have a limit for each model.
- **Antigravity on a Mac cannot reach a server that it starts itself.** A teammate has to try its page. The tests of simul ai run in another box and do not depend on it.
- **Antigravity with an API key:** the commands that it runs can see that key. With a sign-in this is not so.
- **Tests always run on the main computer,** and on Windows itself they do not run at all, because there is no locked box.
- **The team has no tests in a browser.** The trials look at the page once, without clicking.
- **A pause waits for the running turn.** A limit of tokens stops it after the next answer of its model. What a call used that was cut off is not known.
- **The estimates of the budget come from two live runs** of one small task. They get better with every run on your computer.
- **The recommendation is made of rules.** They were never compared with real projects, so it can be wrong. Then your own choice helps.
- **A changed "may be executed" mark** of a file is not delivered when nothing else in the file changed.
- **Small temporary folders** named `simul-run-` and `simul-prove-` can stay behind when the app is closed. The system clears them.
- **The app does not update itself,** and the Mac app is not registered with Apple.
- Limits of the protections stand in [Safety](safety.md#what-is-not-protected), and those of the three programs in [The agents](agents.md).

## What comes next

1. **Less use of tokens for each step.** Most of it is what the agents read and write themselves. Whether a lighter model for small parts, or fewer reviews of simple parts, keeps the quality can only be seen in live runs.
2. **The test with two real computers.** It needs a second computer of yours and about five minutes.
3. **The live comparison** of one, two and three agents, if the small test was worth it. It needs a yes of its own.
4. **The apps for Windows and older Macs,** built and tested by GitHub.

## From version 0.5

These parts are still true and are kept for reference.

## The confirmed mistakes of the review

| Mistake | What could happen | Now | Tests |
|---|---|---|---|
| `readReview()` compared versions of files loosely | A reviewer who named a part of a version, or one with more behind it, counted as somebody who had read exactly this file | Only the exact version counts. Every other form is a file that was not read, and the reviewer is asked again | `review` |
| `team/build.mjs` accepted fewer approvals than were asked for | A part could be VERIFIED with one approval although two were asked for, and nobody was told | Every part carries a verdict: `APPROVED` only with every approval that was asked for. Otherwise it says whose approval is missing and why. You can require reviewers, and choose that the work stops without them | `review`, `team`, `story` |

A run also ends in one of two ways now. **Finished** means that the work came to its end. **Verified** means that nothing is open: somebody else approved every part, the tests passed on exactly the last version, everything that was asked for was seen to work, and all of it got into the folder. The page shows them in different colours, and the report lists what is open.

## Mistakes found since then

| Mistake | How it was found | Now |
|---|---|---|
| When simul ai was killed, Claude Code went on alone. It used up the plan, and after a new start two of them could write into the same folder | A hard end with the three real programs in the middle of a turn. Antigravity and Codex ended by themselves | A small keeper beside simul ai ends everything that is left, within about two seconds. Tested with stand-ins that ignore every polite request, and with the real programs |
| When the line to a second computer broke, work done there after the last transfer was lost without a word | A test that cuts the line at random moments | It is fetched when the same part goes on there and nobody touched its files since. Otherwise it is kept on that computer, and you are told |
| Every turn on a second computer sent the whole project again | Counting what goes through the line | Only new files travel. In the test it was 4 MB for each turn before, and under 5,000 characters after |
| A part that only its author had checked was described with "its review is fine" | The new page showed it | The sentence is made from the facts |

Two tests of our own depended on the speed of the computer and failed once under load. They wait for the right moment now.

## Long use and hard ends in 0.5

**Mac.** Version 0.5.0 was built, installed and opened on a Mac with an Apple chip, with Node 26.5.0:

| Checked | Result |
|---|---|
| `npm test` | 483 of 483 passed, twice in a row (148 s and 164 s), none skipped |
| The first three runs, before the last correction | 481, 481 and 482 of 482. One test was unsteady, see below |
| The app opened without the settings of a terminal | Antigravity 1.6.4, Claude Code 2.1.358 and Codex 0.179.0 were found, signed in with their plans, and their connection tests passed. No model was asked |
| Five restarts | It answered after 0.4 to 0.8 s and ended in 0.4 to 0.6 s. No process of it was left |
| Memory of all processes of the app added up (shared memory counts more than once) | 450 MB after opening, 204 MB after 10 idle minutes |
| 20 projects one after another | All done. The server used 74 MB at the start, 130 MB at most and 68 MB at the end. 3 connections, no programs left |
| The same task with simulated developers, one run each | Claude Code alone 35.7 s, all three 25.6 s, both 13 of 13 points |

**The unsteady test** showed a mistake in the proof of the trials, not in the work. When a part is merged, those who build against it are told. If one of them had just finished building, nobody read that note any more, and the proof counted it as lost. Now it says that the note came too late to matter. A message that an agent missed although it went on building still counts against the run.

**Long use.** 40 practice projects one after another in one simul ai, on Linux. The memory of the server went from 63 MB to 115 MB in the first eight projects and then stayed between 118 and 119 MB. Open connections stayed at 4, and no program was left. The memory of the three real programs comes on top. Each one ends five minutes after its project is over.

**The failure inside of Node** that the independent rerun saw, together with refused network connections, did not appear in any of our runs on Linux or on the Mac. Without its message the cause cannot be named, and it is not known whether simul ai had a part in it.

## From version 0.4

These parts are still true and are kept for reference.

## The mistakes of the first version

The first independent review named these, and version 0.4 fixed them. All of them are fixed, and each fix has tests that would fail if the mistake came back.

| Mistake | How bad | Before | Now |
|---|---|---|---|
| Everybody got nearly the whole project, again and again | Critical | 2,409,287 characters sent for a project of 200,000, and 4,809,057 for one of 400,000 | The team sends about 19,139 and 21,059 characters, and the agents read files themselves. The classroom sends 117,729 and 199,994 |
| Reviewers were asked about files that they never got | Critical | New files fell out when the project was large, and the review still passed | A reviewer has the exact version in a folder. Each file has to be named with its version, or the review is not complete |
| Answers that were no reviews counted as approval | Critical | "Broken. Cannot verify the work." was counted as approved, by all three | Only a clear approval counts. Everything else is asked for again, and then somebody else is asked |
| Unfinished parts were marked as finished, and a need for a part that does not exist was removed in silence | Critical | Parts that build on them started anyway | A table says which step may follow which. A part without its files, its tests or its approval cannot be finished. A plan with such a need goes back with the reason |
| Simple jobs took too many calls | High | 15 calls for two parts | A small change takes 2 turns with the team and 5 calls in the classroom. Two parts take 9 turns with the team. In the classroom they take 19 calls, because the parts are debated there, as was asked for later |
| Nothing was run | High | Code was only read | Tests run in a locked box. When they cannot run, the result is "skipped", with the reason, and never "passed" |


### Mistakes that the tests of 0.4 found

- **A full disk.** With a real disk that was full for six seconds, all parts of a project failed although their work was done, and five events of its history were lost. Now the work waits, goes on by itself, and nothing is lost.
- **Half a result.** When writing the result into your folder failed in the middle, an old file could be gone. Now it is all or nothing, also when the computer goes off.
- **Two projects at the same moment** got the same folder.
- **Claude Code on Windows** got only the first line of its briefing, because the shell of Windows ends a command there. It reads the briefing from a file now.
- **A whole disk** could be chosen as a project on Windows.
- **Files that the plan names and nobody made** were noticed only when a reviewer looked for them.
- **The encrypted connection** does not work with the Node inside of Electron. The app brings the official Node.
- **Some tests of our own** contained dates that passed one day, and would have failed from then on. The whole collection now also ran with a clock three years ahead.

## Decisions that differ from the request

The request asked for reasons where another way seemed better.

| The request suggested | What was done | Why |
|---|---|---|
| A small database such as SQLite | One file to which every event is added | A crash can cost at most the last line. The page and the server work out the same state from it, and it needs no extra package |
| A limit in money | Limits in turns, in tokens, and as a share of the plan | Only Claude Code says what a turn costs. A limit that guesses the rest would be a wrong promise |
| Keys in the keychain of the system | A file that only your user can read | On three systems this needs an extra package, or a program that gets the key as a visible argument. Both would be worse. The sign-ins of the agents are not touched at all |
| Learning which AI is best | Simple marks: right at the first try, wins in a direct comparison, time | They can be read and checked, and they work from three results on. A learned model would need far more data than one person produces |
| A message system such as NATS or Redis for several computers | One encrypted connection of its own | There is nothing to install and no server that has to be kept safe |
| Tests on the other computers too | Tests run on the main computer | Only there it is certain that the box is the one that was tried out |
| Headless commands as a starting point (`agy -p`, `codex exec`) | The richer interfaces of the same programs | Only these take a message in the middle of a turn, and can stop a turn cleanly |


## The 45 required tests

Each line names a test that would fail without this behaviour. The files are in `test/`, without their ending.

| | What can go wrong | Tested by |
|---|---|---|
| 1 | The answer of a reviewer cannot be read | `work`: a review that cannot be read is asked for again, and never becomes an approval<br>`room`: an unclear verdict is asked for again, then another AI checks |
| 2 | An empty review | `team`: a review only counts as an approval when it is clear and covers every changed file in its exact version<br>`room`: verdicts: only a clear one counts |
| 3 | A reviewer gives no answer in time | `work`: a reviewer who gives no answer in time has approved nothing, and somebody else looks at the work |
| 4 | A reviewer does not get the files | `room`: the work under review always reaches the reviewer, however large the project is<br>`together`: what a reviewer could not try is accepted only when every file was read, and the user is told |
| 5 | Planned files are missing | `work`: a file that the plan names and nobody made is asked for once<br>`room`: a planned file that never arrives is reported, not hidden |
| 6 | All tries are used up | `limits`: a part that keeps failing gets a last try with the stronger model before it is given up<br>`room`: a repair that nobody can make does not end the class |
| 7 | A need for a part that does not exist | `team`: a plan is checked before anyone works by it, and each mistake is named<br>`room`: plans: parts that need something that does not exist are refused |
| 8 | Two parts with the same name | `team`: a plan is checked before anyone works by it, and each mistake is named |
| 9 | A part that needs itself | `team`: a plan is checked before anyone works by it, and each mistake is named |
| 10 | Parts that need each other in a circle | `team`: a plan is checked before anyone works by it, and each mistake is named<br>`room`: plans: circles are refused, shared files take turns, needed parts come first |
| 11 | A failed part holds back what needs it | `team`: when a task fails for good, what depends on it is skipped and says why |
| 12 | Other parts go on after a failure | `work`: when one part cannot be done, what does not need it is finished, and the project does not count as done |
| 13 | Two agents change the same file | `work`: two agents that changed the same lines solve it together, and nothing is lost<br>`repo`: work that does not touch the same lines is put together, and each step can be taken back |
| 14 | Work on an old version of a file | `repo`: a conflict is found, changes nothing in the common copy, and is solved in the copy of the author<br>`repo`: the result goes into the folder of the user, keeps what the user changed meanwhile, and can be undone |
| 15 | The room for context is used up | `team`: the memory gives a task what matters for it, with where it comes from, inside a fixed size<br>`local`: a prompt that is too long for the model is said, and never answered from a part of it |
| 16 | A large project | `room`: an AI gets the files it needs, not the whole project<br>`room`: tests run however large the project is |
| 17 | A file that is too large | `repo`: a snapshot takes the project and leaves out what is private or can be made again<br>`room`: work too large for one prompt is read in pieces, and one bad piece stops it |
| 18 | The same message twice | `team`: the same message is not sent twice, and a discussion has an end |
| 19 | An answer between agents comes too late | `team`: an answer that comes too late for the waiting tool arrives as a message<br>`together`: a question to someone who cannot answer comes back at once with a way on |
| 20 | Discussions without an end | `team`: a conversation that only answers or reviews cannot start new questions, so nobody waits in a circle<br>`modes`: a debate without an agreement ends in time, and says what stayed open |
| 21 | The connection to a service breaks | `work`: a short breakdown of the connection is tried again, and a program that crashed goes on where it was |
| 22 | A service slows down or reaches its limit | `room`: rate limits are retried<br>`together`: when everybody has reached a limit, the work waits and goes on by itself |
| 23 | Another agent takes over | `work`: when an agent reaches its limit in the middle of a task, another one goes on with what is there |
| 24 | You stop the work | `work`: a run can be stopped and continued later, also after simul ai was closed<br>`far`: it can be stopped, and its program stops there too |
| 25 | simul ai is started again | `team`: everything that happens is kept in a log, and the state is the same after a restart<br>`team`: messages survive a restart: what was waiting is still waiting |
| 26 | The limit in tokens is reached | `limits`: the work pauses at a limit in tokens, and goes on when more are allowed |
| 27 | The limit in cost is reached | `work`: a budget stops the work in time, and the user can allow more<br>`agents`: Claude Code: when the plan is used up and paid extra usage would start, the work stops<br>`agents`: Codex: when the plan is used up and credits would be spent, the work stops, unless the user agreed to that |
| 28 | A service is not set up correctly | `roster`: an old version, a missing sign-in and a reached limit each say what to do<br>`roster`: a test that fails says which step it was and why |
| 29 | Tests fail | `together`: the real tests of the project find a mistake, and the one who made it gets the exact failure<br>`work`: failing tests send the work back before anyone spends time on a review |
| 30 | A fix breaks something else | `together`: a part whose tests fail is not merged, also when they fail for two reasons at the same time<br>`room`: a test that worked before and fails now counts as the fault of the class |
| 31 | Another computer goes away | `far`: when the other computer goes away in the middle, somebody else goes on with what is there |
| 32 | It comes back | `far`: when only agents on other computers are there, the work waits until they are connected again<br>`far`: after a restart of either computer they find each other again |
| 33 | A result arrives twice | `link`: an answer that comes twice counts once, and one that nobody asked for changes nothing |
| 34 | No sign of life in time | `link`: a line on which nothing is heard any more ends by itself |
| 35 | Another computer says wrong things about itself | `far`: strange agents, states and events change nothing |
| 36 | Secrets stay out | `work`: files with secrets stay with the user, everybody knows it, and the user can give one of them to the team<br>`repo`: a private file that an agent made is not saved, and it is said which one |
| 37 | Going back | `hub`: a result is taken back and put there again, also when the team has gone home<br>`repo`: work that does not touch the same lines is put together, and each step can be taken back |
| 38 | A saved result is not used for changed files | `together`: the same content is tested once, and what changed is tested again |
| 39 | An approval ends when a file changes | `story`: for every changed file it is known who read exactly this version, and what is still open<br>`team`: a task only moves along the allowed steps, and a finished one needs its checks |
| 40 | Several projects at once | `hub`: two projects are worked on at the same time, and nothing gets from one into the other |
| 41 | You change the instruction in the middle | `together`: something the user adds for everybody in the middle becomes part of the plan at once<br>`work`: the user can say something to a working agent, and it counts for the whole project |
| 42 | There is no safe place to run code | `checks`: without a locked box nothing is run, and it is said<br>`box`: without a box nothing runs, and it says why |
| 43 | Answers that arrive in pieces | `team`: passing pieces of text are shown live but not kept<br>`agents`: a wire carries one JSON message per line and keeps everything else apart |
| 44 | simul ai or the computer goes off | `team`: a log that was cut off in the middle of a line still opens, and goes on cleanly<br>`repo`: a result that was only half written when the computer went off is taken back at the next start, and can be written again |
| 45 | Saving fails | `team`: when the disk is full nothing gets lost: it is written as soon as there is room again<br>`repo`: when a result cannot be written completely, the folder of the user is as it was before<br>`hub`: a full disk in the middle of saving does not cost a key or a choice |

