# The classroom

The classroom is the older way of simul ai, from before it could work with Antigravity, Claude Code and Codex. It needs none of these programs. Here the AIs are reached with API keys, or run on your own computer, and simul ai itself gives them files, saves what they write and runs the tests.

Use it when you do not have the three programs, when you want to pay per use, or when nothing may leave your network. In all other cases the [team](../README.md) is the better choice: its agents look at files, run commands and try things out by themselves.

You find it on the start page under **Without these programs**. Try **Start a practice run** there first. It is a fixed script without any AI.

## Who can join

| Choice | What you need |
|---|---|
| Claude | An API key from [platform.claude.com](https://platform.claude.com/settings/keys) |
| Claude subscription | Claude Code, installed and signed in on this computer. It uses the limits of your plan |
| Gemini | An API key from [aistudio.google.com](https://aistudio.google.com/apikey) |
| ChatGPT | An API key from [platform.openai.com](https://platform.openai.com/api-keys) |
| Local model | [Ollama](https://ollama.com), LM Studio, llama.cpp, vLLM, or another program with the same interface as OpenAI's chat completions |

With an API key every call costs money, and the service bills it to you. Two different AIs usually find more mistakes than the same one twice. You can also add the same service twice, with different models.

The subscription choice is for your own use, with your own sign-in. If you offer simul ai to other people, they have to use their own sign-in or an API key. [What the makers allow](agents.md)

### Local models

1. Start your program and load a model, for example with `ollama pull`.
2. In the classroom press **Add a local model**. Leave the address as it is for Ollama. LM Studio usually has `http://localhost:1234`.
3. Press **Connect** and choose the model.

- **Nothing leaves your network.** Only addresses on this computer or in a private network are accepted. Models that Ollama runs on its own servers are not offered.
- **Give the model enough room.** Ollama reads only about 4,000 tokens at once on computers with little graphics memory, and a class needs more. Start it with `OLLAMA_CONTEXT_LENGTH=32000`. When a prompt does not fit, simul ai says so and does not take an answer that was made from a part of it.
- **Small models** often do not keep to the form that a class needs. Then they are asked again, and another member of the class takes over when that does not help. Models made for coding do better.

## What happens in a class

1. **Size.** The first AI looks at the job and picks how much teamwork it needs.
2. **Ideas.** Each AI suggests its own way before it sees anyone else's.
3. **Plan.** One AI combines the best of all ideas, and others look for mistakes in it. Nobody owns a part yet. A plan that does not add up, for example a part that waits for something that does not exist, goes back.
4. **Debate and build.** The parts are debated one after another. The AIs say how they would build a part and score all ideas without knowing who wrote which. The best one builds it, and the next debate starts at once. Building, testing and fixing go on at the same time.
5. **Tests.** Another AI writes the tests from the plan, not from the code. Failures go back with the real error, up to three times, and somebody else takes the last try. A test that seems wrong can be disputed, and a different AI decides.
6. **Check.** Another AI reads every part and says one of three things: approved, changes required, or could not check it. Then all tests run on the whole project, every page is opened to look for errors, and the result is read against the list of needs.
7. **Finish.** You get a summary with the real test results and every problem that is left.

If an AI fails, another one takes over its work. You can write to the class at any time, and ask for changes afterwards.

## How much teamwork

| Choice | For | What happens |
|---|---|---|
| Automatic | Anything | The first AI looks at the job and picks one of the other three |
| Fast | One clear change | One AI plans and builds, another one tests and checks. About 5 calls |
| Balanced | Most projects | Two AIs debate each part, simple parts skip the debate, one AI checks each part and one reads the whole. About 20 calls for two parts |
| Deep | Difficult projects | Everybody debates every part, close calls are built twice and tested against each other, and everybody reads the result |

The number of calls has a limit, 150 unless you change it. It limits calls and not money, so set a spending limit at each service too.

## What counts as finished

- Only a clear "approved" counts, and only for the exact version that was read. An unclear answer is asked for again, then another AI checks. If nobody can, the part is not approved.
- A fix is checked again like new work.
- What is too long for one prompt is read page by page, and every page has to be approved.
- If a part fails, the parts that need it are not started. Another AI gets one more try first.
- Whatever is not finished is on the list of known problems at the end.

## How tests run here

- **Node and Python tests** run on a temporary copy of the project in the sandbox of the system. They have no network, cannot write outside of that copy and cannot read your home folder. simul ai tries to break out by itself first. If that works, these tests stay off. A test file that takes more than 30 seconds or 1 GB is stopped.
- **Page tests** run in Chrome, Edge, Brave or Chromium with an empty profile, so none of your sign-ins are in it. A page can use the internet there, like any web page. The limits are 25 seconds and 3 GB.

Nothing is installed for these tests. So code that needs extra packages is not tested here, and the summary says so. The team can do this, the classroom cannot.

## Your files and keys

- Projects are in `simul-ai-projects`. If you continue a project of yours, the class works on a copy, and your folder does not change.
- What you write, and the files of the project, go to the AIs in the class. Hidden files such as `.env` never do.
- Keys are in `simul-ai-projects/.keys.json`, a file that only your user can read. They are not encrypted.
