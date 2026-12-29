# Install simul ai

There are two ways. The **app** has a window of its own and needs nothing else to show the practice run, except Git. **From the source**, simul ai opens in your browser. Both are the same program and use the same projects, and you can change between them at any time.

What works where:

| | Practice run and team | Tests in the locked box | Antigravity | Claude Code | Codex |
|---|---|---|---|---|---|
| macOS | Yes | Yes | Yes | Yes | Yes |
| Linux | Yes | Yes, with bubblewrap | Yes | Yes, with bubblewrap and socat | Yes |
| Windows, inside WSL 2 | Yes | Yes, as on Linux | Yes | Yes | Yes |
| Windows itself | Yes | No. simul ai says that nothing was tested | Yes, on Windows 11 24H2 or newer | No, because it has no sandbox there | Yes |

So far only the Linux column of this table was tried on a real computer. The others follow from the documentation of the systems and the programs, and the [engineering report](report.md) says exactly what was tested.

- [macOS](#macos)
- [Windows](#windows)
- [Linux](#linux)
- [From the source](#from-the-source)
- [Connect your agents](#connect-your-agents)
- [Build the app yourself](#build-the-app-yourself)
- [Remove it](#remove-it)
- [When something does not work](#when-something-does-not-work)

## macOS

1. Install Git, if you do not have it yet: open the Terminal and type `xcode-select --install`.
2. Get the file that ends in `.dmg` from the [releases](../../../releases), open it, and drag simul ai into your Applications folder.
3. Open simul ai. The first time, macOS says that it cannot check the app, because the app is not registered with Apple. Open **System Settings**, go to **Privacy & Security**, scroll down, and click **Open Anyway**. Apple describes [these steps](https://support.apple.com/en-euro/102445) too. This is needed once.

The registration with Apple needs a paid membership for developers, and this project has none. If you do not want to allow the app, [build it on your own Mac](#build-the-app-yourself). An app that was built on the same Mac opens without this question.

macOS asks before an app reads your Desktop, Documents or Downloads folder. simul ai needs that when your project is in one of them.

## Windows

**The best way is WSL 2.** This is the Linux that comes with Windows. All three agents can be locked into your project there, and simul ai can test what they build. Claude Code [has no sandbox on Windows itself](https://code.claude.com/docs/en/sandbox-setup.md), so simul ai does not use it there.

1. Open PowerShell as an administrator and type `wsl --install`. Restart the computer. [More about this step](https://learn.microsoft.com/en-us/windows/wsl/install)
2. Open Ubuntu from the start menu and follow [Linux](#linux) from there on, with [the source](#from-the-source) instead of the app. The page opens in your usual Windows browser.
3. Install the agents inside of Ubuntu too, and sign in there.

**Without WSL,** get the file that ends in `.exe` from the [releases](../../../releases) and open it. Windows may say that it protected your computer, because the app is not signed. Choose **More info** and then **Run anyway**. You also need [Git for Windows](https://git-scm.com/downloads). Antigravity and Codex can work there when your Windows is new enough. Tests are not run, and simul ai says so at every place where it matters.

## Linux

1. Install Git and the two programs that lock the agents and the tests in:

   ```
   sudo apt install git bubblewrap socat
   ```

2. Get the app from the [releases](../../../releases). The file that ends in `.deb` is for Ubuntu, Debian and their relatives: `sudo apt install ./simul-ai-*.deb`. The file that ends in `.AppImage` runs everywhere: allow it to be executed, and open it.

**On Ubuntu 24.04 or newer** one more step is needed. Ubuntu does not let bubblewrap make a sandbox until it has a permission for that. Without it, simul ai says that tests cannot run on this computer, and Claude Code cannot be locked in. These are [the steps that the documentation of Claude Code gives](https://code.claude.com/docs/en/sandbox-troubleshooting.md#add-an-apparmor-profile-for-bubblewrap):

```
sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo systemctl reload apparmor
```

Then open simul ai again.

## From the source

You need [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com/downloads). simul ai has no other parts to install.

```
cd simul-ai
node server.mjs
```

The page opens in your browser by itself, and simul ai runs until you press Ctrl and C in this window. If nothing opens, copy the whole address that the window shows. It ends with a private code, so that no other website and no other program can give orders to your team.

## Connect your agents

One agent is enough to start. Install the ones that you have a plan for:

| Agent | Install it | Sign in | Get a newer version |
|---|---|---|---|
| Google Antigravity | [Guide](https://antigravity.google/docs/cli/install) | `agy login` | `agy update` |
| Claude Code | [Guide](https://code.claude.com/docs/en/setup) | `claude auth login` | `claude update` |
| OpenAI Codex | [Guide](https://learn.chatgpt.com/docs/codex/cli) | `codex login` | `codex update` |

Then open simul ai, or press **Look again** if it is open. The list **Your team** shows each agent and what it needs. A button opens the sign-in or the update of the program in a window of its own. simul ai never sees what you type there.

**Test the connection** starts the agent and checks that it is locked into its folder. This asks no AI and uses nothing of your plan. Only when you choose **Ask it one short question too**, it answers a short question.

## Build the app yourself

You need [Node.js](https://nodejs.org) 22 or newer. The app is always built on the system it is for.

```
cd simul-ai/desktop
npm ci
npm run build
```

The finished app is in `desktop/dist`. The build gets the window (Electron) and the official Node from their makers and checks both against the published sums.

`npm run try` starts the finished app and lets the practice team build its project in it. `npm start` opens the window without building anything.

If the project is on GitHub, the workflow **Desktop app** builds and tries the apps for macOS, Windows and Linux there. A tag such as `v0.7.1` also makes a draft of a release with all installers, which nobody else sees until you publish it.

## Remove it

Delete the app like any other. Your projects stay in the folder `simul-ai-projects` in your home folder, or where you told simul ai to work. What simul ai saved about them is in the hidden folders next to them. [Settings, and where things are saved](settings.md) lists every place.

## When something does not work

| What you see | What helps |
|---|---|
| An agent is "Not installed", but you have it | simul ai looks in the usual places and in your search path. Open the agent in the list and enter the place of the program under **Other ways to connect** |
| "Cannot be locked here" | The program has no sandbox on this system. On Windows, use WSL 2 |
| "Plan limit reached" | The agent joins again by itself when its limit is over. The others go on until then |
| "Would cost money" | The program is signed in with an API key, so every use costs money. It stays out until you agree to that |
| "Tests cannot run on this computer" | The sentence says why. On Linux, install bubblewrap, and on Ubuntu 24.04 or newer do the step [above](#linux) |
| "Open simul ai from its own window" | The page was opened without its private code. Use the whole address that the Terminal window shows, or start simul ai again |
| The app says that simul ai has stopped | **Help > Show the log** shows what happened |
