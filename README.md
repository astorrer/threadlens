# <img src="assets/icon.png" width="24" alt=""> Thread Lens

**T3 Code on Even Realities G2 glasses.** Follow a running task, review an approval request or start a thread by voice. Thread Lens runs in Even Hub on your phone and connects directly to the T3 server you pair.

[Field guide](https://github.com/astorrer/threadlens/wiki) · [Setup](#setup) · [Full reference](docs/REFERENCE.md) · [Privacy](PRIVACY.md) · [Contribute](CONTRIBUTING.md)

| Find the thread that needs you | Manage it from the glasses |
| --- | --- |
| ![Threads with running and waiting states](assets/screenshots/list.png) | ![Open thread menu with Unpin, Settle and Stop](assets/screenshots/menu.png) |
| **Choose a project for a voice request** | **Read a table without scrolling sideways** |
| ![New thread with a project picker](assets/screenshots/compose.png) | ![Build results formatted as labelled rows](assets/screenshots/table.png) |

*Even Hub simulator captures using sample threads.*

## Development and releases

Run `npm run check` after `npm ci` to run the same lint, test, build and store checks as [GitHub Actions](https://github.com/astorrer/threadlens/actions/workflows/checks.yml). [Contributor workflow](CONTRIBUTING.md) · [Even Hub releases](docs/RELEASING.md) · [Security reporting](SECURITY.md)

## What’s new in 0.3.7

- **Swipe back after a reload.** If the phone app reloads on a settings screen, swiping back returns to the home screen instead of closing the app.

## New in 0.3.6

- **Threads by project.** Turn on **Group by project** under Display on the phone to list threads under a heading for each project, on the glasses and the phone. What needs you and your pinned threads stay on top.

## New in 0.3.5

- **Swipe through your machines.** The dashboard is now cards: what needs you, all machines, then one per machine. Tap a machine to see only its threads.
- **More room for threads.** The large clock is gone. Time and counts sit on the left, and small squares beside the card show your place.
- **Limits per machine.** Machines signed in to different accounts of one provider stay separate, and a limit alert names the machine.
- **Pin threads from the phone,** or from the Threads menu on the glasses without opening them.

## New in 0.3.2

- **A phone app that looks at home in the Even app.** Settings sit behind tiles on one home screen, with your threads below. Dark mode follows your phone.
- **Shorter trips through the glasses menu.** Stop and your quick replies come first in a thread. Items that repeated a gesture are gone.
- **Yellow marks what needs you** in the phone's thread list.
- **Machines without hidden swipes.** Tap one to turn it off, test it or remove it.

## New in 0.3.1

- **Add T3 Connect without hunting for the address.** Once a machine is paired over Tailscale, Machines offers its T3 Connect address as a fallback.
- **Clearer pairing.** Copy the command, and see what to check when a machine can’t be reached.
- **All your threads on one page.** The glasses open on pinned threads, with the rest below. The separate Chats page is gone.
- **Threads get real names.** T3 names threads you start by voice from what you said, instead of “Glasses” and the time.
- **Tidier phone screens and a new icon.**

## New in 0.3.0

- **Manage your T3 queue.** Tap then hold to open the menu. Pin or unpin a thread, stop a run, settle a thread or snooze it until 8 a.m. tomorrow. Undo settle is available for six seconds.
- **Catch a voice message before it sends.** Tap during the countdown to pause. Hold to discard, swipe to send, or wait a minute and it expires. Changing the open thread on the phone keeps the original destination.
- **Read table rows as short bullets.** Column names stay beside their values. Fenced code stays separate.
- **Pair with fewer permissions.** Read and operate are the defaults. Read-only access, usage diagnostics and provider controls are available in the pairing form.
- **Prefer Tailscale.** Pair a second T3 Connect address to opt into automatic fallback and recovery. Each address keeps its own credentials.

## Setup

Try the app with sample data before pairing. With Node 22 (22.13 or later) or Node 24+, run these commands in the checkout.

```sh
npm ci
npm run dev
```

Run `npm run simulate` in another terminal and tap the first screen for the demo. To build the Even Hub package, run `npm run pack`. It writes `thread-lens.ehpk`.

1. Start your T3 server. For Tailscale, put the computer and phone on the same tailnet and run `t3 pair --tailscale` on the running server.
2. In **Machines**, paste the pairing link. If pairing by address instead, use the HTTPS address and a fresh code from the command shown in the app.
3. Pin a thread in T3. On the glasses, swipe to it and tap to open. Hold to record, then release to start the countdown.

**T3 Connect is experimental.** Thread Lens pairs directly with an HTTPS relay address. Account sign-in and automatic discovery are unavailable. [Connection setup and limitations](docs/REFERENCE.md#setup) · [Revoking sessions](docs/wiki/Connections-and-privacy.md#revoke-access)

## On your phone

| Follow threads | Configure voice | Pair a machine |
| --- | --- | --- |
| ![Threads](assets/screenshots/phone-threads.png) | ![Voice](assets/screenshots/phone-voice.png) | ![Machines](assets/screenshots/phone-machines.png) |

New installs use **Auto** for new threads. Set your preference in **Voice → Permissions**. Saved choices and existing threads keep their settings. Server transcription can start during the countdown, before the message goes to the thread.

[Gesture guide](docs/wiki/Glasses-controls.md) · [Pages, alerts and usage](docs/REFERENCE.md#on-the-glasses) · [Optional Dashboard widget](docs/REFERENCE.md#dashboard-widget-optional)

## Credits

| Contributor | Work included in Thread Lens |
| --- | --- |
| [Raj Sharma · xrehpicx](https://github.com/xrehpicx/t3-g2) | Original T3 Code G2 app, T3 client, glasses interface and voice workflow |
| [Aaron Storrer · astorrer](https://github.com/astorrer) | [Safer pairing and approvals](https://github.com/xrehpicx/t3-g2/pull/3), [machine and project picker](https://github.com/xrehpicx/t3-g2/pull/4), route handling and integration |
| [Kelvin Jardin](https://github.com/KelvinJardin/t3-g2) | [Project picker idea](https://github.com/xrehpicx/t3-g2/pull/2), [transcription](https://github.com/xrehpicx/t3-g2/pull/6), [widget](https://github.com/xrehpicx/t3-g2/pull/7), [machine toggle](https://github.com/xrehpicx/t3-g2/pull/8), [page turns](https://github.com/xrehpicx/t3-g2/pull/9) and [pinning](https://github.com/KelvinJardin/t3-g2/commit/b8c9182) |
| [Seth Rose · TheSethRose](https://github.com/TheSethRose/t3-g2) | [Settle, undo, snooze and stop](https://github.com/TheSethRose/t3-g2/commit/d672e1a) and their tests |
| [h3cz](https://github.com/h3cz/t3-g2) | [Reliable voice cancellation, destination capture and controller tests](https://github.com/xrehpicx/t3-g2/pull/5) |
| [tootster](https://github.com/tootster/t3-g2) | [Markdown table formatting](https://github.com/tootster/t3-g2/commit/865ad20) adapted to the Thread Lens reader |

Have a patch in another fork or a G2 to test with? [Join the shared effort](https://github.com/astorrer/threadlens/issues/1). We focus on T3 workflows that benefit from being on the glasses.

[MIT license](LICENSE) · [Notices](NOTICE). Independent of Even Realities and T3 Tools.
