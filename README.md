# <img src="assets/icon.png" width="24" alt=""> Thread Lens

**T3 Code on Even Realities G2 glasses.** Follow a running task, review an approval request or start a thread by voice. Thread Lens runs in Even Hub on your phone and connects directly to the T3 server you pair.

[Field guide](https://github.com/astorrer/threadlens/wiki) · [Setup](#setup) · [Full reference](docs/REFERENCE.md) · [Privacy](PRIVACY.md) · [Contribute](CONTRIBUTING.md)

<table>
  <tr><td width="50%"><b>Find the thread that needs you</b><br><img src="assets/screenshots/list.png" width="100%" alt="Threads with running and waiting states"></td><td width="50%"><b>Manage it from the glasses</b><br><img src="assets/screenshots/menu.png" width="100%" alt="Thread list menu with Settle, Snooze and Unpin"></td></tr>
  <tr><td width="50%"><b>Choose a project for a voice request</b><br><img src="assets/screenshots/compose.png" width="100%" alt="New thread with a project picker"></td><td width="50%"><b>Read a table without scrolling sideways</b><br><img src="assets/screenshots/table.png" width="100%" alt="Build results formatted as labelled rows"></td></tr>
  <tr><td width="50%"><b>Swipe through what needs you and each machine</b><br><img src="assets/screenshots/dashboard.png" width="100%" alt="Dashboard card listing two threads that need you"></td><td width="50%"><b>See what is left across your accounts</b><br><img src="assets/screenshots/usage.png" width="100%" alt="Usage limits for Claude and Codex accounts"></td></tr>
</table>

*Even Hub simulator captures using sample threads.*

## Development and releases

Run `npm run check` after `npm ci` to run the same lint, test, build and store checks as [GitHub Actions](https://github.com/astorrer/threadlens/actions/workflows/checks.yml). [Contributor workflow](CONTRIBUTING.md) · [Even Hub releases](docs/RELEASING.md) · [Security reporting](SECURITY.md)

## What’s new in 1.2.4

Since 1.0:

- **Hear replies.** Turn on **Voice → Read replies aloud** on the phone, and your phone reads replies through your Bluetooth headphones or the car. Read the latest reply, from the top of the screen, or one of your pages. The glasses light up the line being read. **Auto-read** reads new replies as threads finish. Your own T3 server makes the voice, so it needs T3 server 0.1.15 or later.
- **Review a voice message before it is sent.** Turn on **Voice → Review before sending**: letting go stops the recording, a tap sends it, a double tap discards it and a hold adds more.
- **Hear your message before sending.** With read aloud on as well, a swipe in review reads back what T3 heard, the same words that are sent.
- **Longer voice messages.** Set **Longest message** under Voice, from 1 to 10 minutes. The default is now 3 minutes instead of 1.
- **Name the project as you speak.** Start a new thread with “In storefront, add dark mode” and it goes to that project, this once. The name has to come first, followed by a pause or the word “project”.
- **T3’s thread groups in the list.** Threads you grouped in T3 share one row on the glasses, with how many need you or are running. Tap it to open the group, and double tap inside to close it. The thread you started comes first, marked coordinator. Turn it off under **Display → Show T3 groups**.
- **See who else is waiting on you.** In a thread, the top row counts other threads waiting on you (★2 waiting), and the menu opens the first one, ready to answer. Turn on **Alerts → Open on what needs me** to go there when the app opens.
- **Set the order of the glasses menus.** Under **Display → Glasses menu**, move items up or down for each screen. **Last pick first**, off by default, puts what you picked last at the top.
- **Read aloud is set per machine.** With several machines paired, pick one under **Settings for**: on or off, the voice, speed, skip code and auto-read are that machine’s own, and a thread is read with the settings of the machine it is on. Picking a voice no longer jumps back to the first one.
- **Star models and pick them on the glasses.** Star models in a machine's card under **Machines**. They come first in the Model picker, and on the New thread screen a tap reaches Model, where a swipe steps through them.
- **New-thread defaults moved to Machines.** Each machine has its own project, model and permissions for threads you start from the glasses, in its card under **Machines**, and **Start on** picks the machine. They are no longer at the bottom of Voice.
- **A thread that fails to load tries again.** It no longer sits on Loading…: the glasses say why and keep trying until it opens.
- **Finished threads open every time.** A thread that had not changed since you last opened it could fail to load in the Even app.
- **Add linked machines in one step.** Pair a machine with **Linked machines** on, and **Machines** lists the machines linked to it in T3, with each link’s access and status. **Add** pairs one at its own addresses, Tailscale and T3 Connect, with no code typed on it. See [Linked machines](docs/REFERENCE.md#linked-machines).
- **Fixes.** A recording waiting to be sent stays with its thread or page, so it can’t go to the wrong place. Projects named “Project X” or “The Tests” can be named by voice. A reading that breaks off says so. The model list on Machines names who serves each model, so look-alike models from OpenRouter and similar providers no longer show as copies. Threads with a long suggested reply open, scroll and take voice again, and a slow or stuck link to the glasses no longer freezes the screen.

[Earlier releases](CHANGELOG.md)

## Setup

Try the app with sample data before pairing. With Node 22 (22.13 or later) or Node 24+, run these commands in the checkout.

```sh
npm ci
npm run dev
```

Run `npm run simulate` in another terminal and tap the first screen for the demo. To build the Even Hub package, run `npm run pack`. It writes `thread-lens.ehpk`.

1. Start your T3 server. For Tailscale, put the computer and phone on the same tailnet and run `t3 pair --tailscale` on the running server.
2. In **Machines**, paste the pairing link. If pairing by address instead, use the HTTPS address and a fresh code from the command shown in the app.
3. On the glasses, swipe to it and tap to open. Hold to record, then release to start the countdown.

**T3 Connect is experimental.** Thread Lens pairs directly with an HTTPS relay address. Account sign-in and automatic discovery are unavailable. [Connection setup and limitations](docs/REFERENCE.md#setup) · [Revoking sessions](docs/wiki/Connections-and-privacy.md#revoke-access)

## On your phone

<table>
  <tr><td width="33%"><b>Follow and pin threads</b><br><img src="assets/screenshots/phone-threads.png" width="100%" alt="Threads"></td><td width="33%"><b>Pair a machine</b><br><img src="assets/screenshots/phone-machines.png" width="100%" alt="Machines"></td><td width="33%"><b>Get help</b><br><img src="assets/screenshots/phone-help.png" width="100%" alt="Help"></td></tr>
</table>

New installs use **Auto** for new threads. Set your preference in **Voice → Permissions**. Saved choices and existing threads keep their settings. Server transcription can start during the countdown, before the message goes to the thread.

[Gesture guide](docs/wiki/Glasses-controls.md) · [Pages, alerts and usage](docs/REFERENCE.md#on-the-glasses) · [Optional Dashboard widget](docs/REFERENCE.md#dashboard-widget-optional)

## Credits

| Contributor | Work included in Thread Lens |
| --- | --- |
| [Raj Sharma · xrehpicx](https://github.com/xrehpicx/t3-g2) | Original T3 Code G2 app, T3 client, glasses interface and voice workflow |
| [Aaron Storrer · astorrer](https://github.com/astorrer) | [Safer pairing and approvals](https://github.com/xrehpicx/t3-g2/pull/3), [machine and project picker](https://github.com/xrehpicx/t3-g2/pull/4), route handling and integration |
| [Kelvin Jardin](https://github.com/KelvinJardin/t3-g2) | [Project picker idea](https://github.com/xrehpicx/t3-g2/pull/2), [transcription](https://github.com/xrehpicx/t3-g2/pull/6), [widget](https://github.com/xrehpicx/t3-g2/pull/7), [machine toggle](https://github.com/xrehpicx/t3-g2/pull/8), [page turns](https://github.com/xrehpicx/t3-g2/pull/9), [pinning](https://github.com/KelvinJardin/t3-g2/commit/b8c9182), [reading replies aloud](https://github.com/astorrer/threadlens/pull/24), [longer voice messages](https://github.com/astorrer/threadlens/pull/25), [naming the project by voice](https://github.com/astorrer/threadlens/pull/27), [thread groups](https://github.com/astorrer/threadlens/pull/31), [the waiting count](https://github.com/astorrer/threadlens/pull/28), [menu order](https://github.com/astorrer/threadlens/pull/33), [review before sending](https://github.com/astorrer/threadlens/pull/29), [hearing a message before it is sent](https://github.com/astorrer/threadlens/pull/30), [glasses pop-ups from the bridge](https://github.com/astorrer/threadlens/pull/26) and [threads that open and scroll again](https://github.com/astorrer/threadlens/pull/55) |
| [Seth Rose · TheSethRose](https://github.com/TheSethRose/t3-g2) | [Settle, undo, snooze and stop](https://github.com/TheSethRose/t3-g2/commit/d672e1a) and their tests |
| [h3cz](https://github.com/h3cz/t3-g2) | [Reliable voice cancellation, destination capture and controller tests](https://github.com/xrehpicx/t3-g2/pull/5) |
| [tootster](https://github.com/tootster/t3-g2) | [Markdown table formatting](https://github.com/tootster/t3-g2/commit/865ad20) adapted to the Thread Lens reader |
| [Nick Schirmer · GlanceCode](https://github.com/sousyllc/glancecode) | [Ignoring repeated swipe reports](https://github.com/sousyllc/glancecode/blob/main/app/src/input.ts), adapted under its MIT license |

The idea of offering T3’s suggested reply on the glasses comes from [t3ven-realities](https://github.com/willgosnold/t3ven-realities). None of its code is used here.

Have a patch in another fork or a G2 to test with? [Join the shared effort](https://github.com/astorrer/threadlens/issues/1). We focus on T3 workflows that benefit from being on the glasses.

[MIT license](LICENSE) · [Notices](NOTICE). Independent of Even Realities and T3 Tools.
