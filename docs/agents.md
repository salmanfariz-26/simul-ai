# The agents: connections, limits and terms

simul ai starts three programs that you install and sign in to yourself. It uses only the interfaces that their makers document for this purpose. Everything on this page was checked in December 2026. The pages behind the links are the ones that count, and they can change.

| | Antigravity | Claude Code | Codex |
|---|---|---|---|
| Interface | [`agy acp`](https://antigravity.google/docs/cli), the Agent Client Protocol | [`claude -p`](https://code.claude.com/docs/en/headless) with lines of JSON | [`codex app-server`](https://learn.chatgpt.com/docs/app-server) |
| Tested with | 1.6.4 | 2.1.358 | 0.180.0 |
| Own sandbox | macOS, Linux, Windows 11 24H2 or newer | macOS, Linux, WSL 2 | macOS, Linux, Windows |
| A message in the middle of a turn | Yes | Yes | Yes |
| Goes on after a restart | Yes | Yes | Yes |
| Shows how much of the plan is used | Yes | Yes | Yes |
| Says what a turn costs | No | Yes | No |

"Tested" means: with the real program and a pretend model behind it. Signed-in programs with real models were not tested yet.

simul ai asks every program for its version and for the abilities that it needs. If something is missing, it says which, and offers the update of the program. If a program cannot be locked into your project on your system, simul ai does not use it.

## What simul ai switches on and off

The settings below are only for the conversations of simul ai. Your own settings of the programs are not changed.

**All three.** The program works in its own copy of the project and can write only there. It reaches the tools of simul ai, and the [official addresses of the package managers](safety.md#what-the-agents-can-reach). It cannot read the places where passwords, keys and sign-ins are kept.

**Antigravity.** It runs with its sandbox and without telemetry. Credits from Google AI are switched off. It uses settings of its own, away from yours. On computers where the sign-in belongs to the usual settings, it uses those without changing them, and then edits files with its own tools only.

**Claude Code.** It refuses to start without its sandbox. The settings, hooks and tool servers of the project are not loaded, because an unknown project could bring its own. Keys are hidden from the commands that it runs. It stops when its plan is used up and extra usage would begin.

**Codex.** It gets a permission profile that only opens the copy of the project, and simul ai checks that Codex confirmed it. Keys are removed from the environment of commands. It stops when the included limit is reached, because on Plus and Pro [eligible requests can use credits that you already have](https://learn.chatgpt.com/docs/pricing).

## Plans, limits and money

- Work in simul ai counts against the limits of your plans, like work in the programs themselves. Anthropic says so for its plans: ["Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription limits."](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- A team uses more than one agent alone, because plans, answers and reviews are turns too. For a small change it is two turns. The example with a server, a page and tests takes 20 turns with the real programs, over all three agents.
- simul ai reads how much of each plan is used and passes work on to the others before one is empty. You can keep a share of each plan for yourself.
- When a limit is reached, the agent stops and its work goes to somebody else. It joins again when the limit is over.
- simul ai never switches from a plan to a key, or from a plan to paid extras. If your program is signed in with an API key, simul ai asks you first, because every use costs money then.

## With API keys

An API key is an alternative for people without a plan. You enter it under **Other ways to connect**, for one agent at a time. It is saved in a file that only your user can read, it is never shown again except for its last four characters, and the program gets it through its environment, never as a visible argument.

One difference to know: with an API key, the commands that Antigravity runs can see the key. simul ai says this at the place where it matters. The commands of Claude Code and Codex cannot.

## What the makers allow

simul ai is made for one person who uses their own accounts on their own computers. That is what these rules are about, in short words. This is not legal advice.

- **Google.** Running the unmodified Antigravity through its supported interfaces is permitted, ["including wrapping it with a third-party UI (for example, via Agent Client Protocol)"](https://antigravity.google/docs/faq). Not permitted: using its tokens in other software, changing or bypassing it, using it as a raw model behind another agent, and sharing one account between people.
- **Anthropic.** Developers may not offer the sign-in of Claude in their own apps or pass requests through somebody's plan. This does not ["prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription"](https://code.claude.com/docs/en/legal-and-compliance). simul ai starts exactly this program, and you sign in there. The limits of the plans ["assume ordinary, individual usage"](https://code.claude.com/docs/en/legal-and-compliance).
- **OpenAI.** The app-server is documented for ["a deep integration inside your own product"](https://learn.chatgpt.com/docs/app-server). Signing in through it is not meant for commercial or hosted services. For automatic jobs without a person, OpenAI recommends [API keys](https://learn.chatgpt.com/docs/auth?surface=cli).

So these are the lines that simul ai keeps, and that you should keep when you change it:

- It never reads, copies or stores a sign-in, a cookie or a token of the programs.
- It never controls a website.
- It does not change the programs, and it does not switch off a way to sign in.
- It is for your own accounts. Do not run it as a service for others with your plan.

## Another agent

An agent is one file in `agents/` with two classes: one says how to find the program, check the sign-in and read the limits, the other one is a conversation. Everything else in simul ai works with any agent that can do this. `agents/practice.mjs` is the smallest example.
