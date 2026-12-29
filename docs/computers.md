# Several computers

One computer is enough for simul ai. If you have a second one, its agents can join the same team: with the sign-ins that are there, and with its own processor.

## Connect two computers

Both need simul ai, in the same version, and both must be in the same network. The computer on which you work is the main one. The other one helps.

1. On the main computer, open **Other computers** on the start page and press **Connect a computer**. A line of text appears, such as

   ```
   simul 4872 K7QXD-9M2PA-4TREN-WH3CZ-B6YFV 192.168.1.20
   ```

2. Carry this line to the other computer. A message to yourself is fine. The line works once and ends after ten minutes. Whoever has it can connect a computer, so give it to nobody else.
3. On the other computer, start simul ai, open **Let this computer help another one**, paste the line and press **Connect**.

From then on, the main computer lists the agents of the helper, for example "Codex on Studio", and you switch them on for a project like the others. After a restart, the two find each other again by themselves.

To end it, press **Remove** on the main computer or **Stop helping** on the other one.

## When they do not find each other

The helper is the one that connects, and the main computer waits for it on port 4872. So these are the places to look:

| Where | What to check |
|---|---|
| The helper is a Mac with macOS 15 or later | macOS asks whether simul ai may find devices on your local network. Allow it, then press **Connect** again. Later you find it under System Settings, Privacy & Security, Local Network. When you start simul ai from the Terminal, macOS does not ask. ([Apple](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)) |
| The main computer is a Mac with its firewall switched on | macOS may ask whether incoming connections are allowed. ([Apple](https://support.apple.com/guide/mac-help/change-firewall-settings-on-mac-mh11783/mac)) |
| The main computer runs Windows or Linux with a firewall | Allow connections to TCP port 4872 from your own network |
| simul ai runs inside of WSL 2 | Other computers do not reach a program in WSL 2 by themselves. The easiest way is to make the other computer the main one. With Windows 11 22H2 or later you can also switch on the mirrored network of WSL and open the port in its firewall. ([Microsoft](https://learn.microsoft.com/en-us/windows/wsl/networking)) |
| Guest networks, and networks in offices or hotels | Many of them keep computers apart. Use your own network |

simul ai does not search the network, and it only accepts addresses of private networks. It cannot be reached from the internet, and a connection over the internet is not planned.

## What travels, and what stays

| Goes to the helper | Stays where it is |
|---|---|
| The files of the project as they are now, without their history | The files that [stay with you](safety.md#files-that-stay-with-you) |
| The instruction, the messages, and the task of the agent | Sign-ins and API keys, on both computers |
| Finished work, in both directions | The other projects on both computers |

- The project may have up to 1 GB.
- The agent works on the helper in a copy under `_lent` in the folder of simul ai. The copy is removed five minutes after the project is finished, when you stop helping, or when nobody used it for seven days.
- The helper decides for itself which program is started, in which folder, with which sign-in, and what stays secret. The main computer can only give work to the agents that are switched on there.
- The connection is encrypted with a key that only these two computers have. [More about safety](safety.md#several-computers)

**Tests always run on the main computer,** in one place and under the same conditions for everybody.

## When the connection breaks

Both computers show each other every 5 seconds that they are there. After 25 seconds without a sign, the agents of the helper count as gone. The others go on, and a part that was in work there goes to somebody else, together with everything that had been saved of it. When the helper comes back, its agents take part again.

What the agent had changed there after the last transfer is not lost either. When the same part goes on at that helper and nobody has touched its files here since then, the main computer fetches these files first. In every other case they are not used, because they could write older work over newer work. They are kept on the helper, and simul ai tells you so.

Only files that the helper does not have yet are sent, before each turn and after it.

If a team has agents only on the helper, it pauses until the helper is back. Nothing is lost by that.

In our measurement with an artificial break in the middle of the work, somebody else was at the open part 6 seconds after simul ai knew about the break, and the project took one turn more. [The numbers](report.md#measurements)

## Whose computers, whose accounts

This is meant for your own computers and your own accounts. Do not use it to share one account among several people or to collect accounts against the limits of the plans. The makers of the agents do not allow that. [What they allow](agents.md)

## The test with two real computers

Everything above was tested with two copies of simul ai on one computer, over the real encrypted connection, and with the real programs of the three makers. The connection was also cut at random moments in the middle of the work, again and again, and every time the project ended with the right files. **It has not been passed with two real computers yet.** This is the test for that. It takes about five minutes, uses no plan and no API key, and changes nothing in your projects, because the developers in it are scripts.

You need two computers in the same network, for example your Mac and a computer with Windows or Linux. Both need the folder of simul ai in the same version, [Git](https://git-scm.com/downloads) and [Node.js](https://nodejs.org) 20 or later.

1. On the main computer, open a Terminal in the folder of simul ai and enter

   ```
   node trial/two.mjs
   ```

   It shows a line for the other computer.
2. On the other computer, open a Terminal in the folder of simul ai and enter that line. It looks like this:

   ```
   node trial/two.mjs --helper "simul 4873 K7QXD-9M2PA-4TREN-WH3CZ-B6YFV 192.168.1.20"
   ```

3. Wait. The main computer shows each point as soon as it is settled.
4. Near the end the main computer asks you to **switch off the network of the other computer**, and a little later to switch it on again. That is the one thing that a program cannot do honestly by itself.
5. The main computer writes the report and tells where it is. Press Ctrl+C on the other computer.

| Points | How they are shown |
|---|---|
| Pairing, and who may come in | The invitation works once. A wrong key and a used invitation are refused |
| What the other computer can do | Its system, its version of simul ai and its agents are known on the main computer |
| Work and files | A part is built there. A file of 4 MB goes there, one of 1 MB comes back, and both are compared by their checksum |
| Only what is new | After a change of 4 bytes, the bytes on the line are counted |
| Messages | The developer there asks for a word that only the developer here knows, and it has to stand in the file that is built there |
| Breaks | The connection is closed in the middle of a part. The part must be in the project once in the end, not twice and not never |
| Stopping | Stopping on the main computer has to end the work on the other one, which counts that itself |
| New starts | First the program on the other computer ends in the middle of a part and starts again, then the one on the main computer |
| A real break | The same with the network that you switched off |

It says **Passed** only when all 16 points are shown and the two are different computers. simul ai compares their network cards for that, without telling the numbers. On one computer it always says "Not passed: this was a rehearsal". A virtual machine has network cards of its own, so please do not count one.

If the line shows an address that the other computer cannot reach, start the test with `--address` and the right one, such as `node trial/two.mjs --address 192.168.1.20`. For everything else, see [When they do not find each other](#when-they-do-not-find-each-other). This test uses port 4873, so simul ai itself can stay open.

What it does not show is how the agents with your real sign-ins work together over two computers. That would use your plans, and needs your word first.
