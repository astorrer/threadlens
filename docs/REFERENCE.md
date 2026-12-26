# Thread Lens reference

[Quick start](wiki/Install-and-pair.md) · [Contributing](../CONTRIBUTING.md) · [Credits](../NOTICE)

## On the glasses

The glasses have pages. Tap, then hold, to open the menu and switch; double tap goes back to the page they open on. Small squares at the top show which page you are on. Choose which pages to show, and which one to open on, on the phone.

- **Threads**: the page the glasses open on. Your pinned threads, then every other open thread, newest first (see List below).
- **Dashboard**: a stack of cards, one at a time; swipe to move through them. **Needs you** comes first while something is waiting, then **All machines** (with more than one), then a card per machine: its threads, CPU and memory, its own accounts' limits, today's spend and next scheduled run. Tap a machine to see only its threads and start new ones there. The time, how many need you, how many are running, and today's spend stay on the left.
- **Usage**: every provider's limits, pooled across all its accounts. With a usage-limit source (a proxy holding several Claude and Codex subscriptions) it shows, per provider, how many accounts are free, which account frees up first, and what is left in each window (session, weekly, per model) as a meter. Tap a provider to list its accounts with each window's use and time to reset: free ones first, then blocked ones by when they come back. Tap an account that has a reset credit, then tap again, to spend it. Below that: spend and tokens for today and the last 7 days, and the most expensive models. An account reported by several machines is counted once. Machines signed in to the same provider with different accounts stay separate, named by machine, and each machine's dashboard card shows its own limits. A limit alert says which machine it is about.
- **Scheduled tasks**: your T3 scheduled tasks and when each runs next; tap twice to run one now; pause or resume it from the menu.
- **Your own pages**: a page is a thread whose latest reply is the page. Say what you want ("my open PRs and CI") with **New page by voice** in the menu, or on the phone, and a thread builds it and keeps it current: on a timer, when something happens (a webhook it sets up), or only when you ask (**Update this page** in the menu). Hold to talk on the page to change it. If the reply includes a small inline `<svg>` (light strokes on a transparent background), the glasses draw it as a picture beside the text.
- **Alerts**: a short message replaces the top row (on the dashboard, the bottom row) for a few seconds when a thread needs you, finishes or fails, when a page of yours is rewritten, or when a usage limit passes the percentage you set. Accounts behind a proxy are judged together; an account signed in on a machine by itself. While it shows, the menu (tap, then hold) has an item to open the thread (or the Usage page). A header note appears once today's spend reaches your daily budget. All of it is optional.
- **Answer from the dashboard**: the **Needs you** card says what each thread is waiting on. If there are several, tap, then swipe to one. Tap an approval twice to allow it. Allow and Deny are in the menu after you choose a thread, or after the first tap when only one is waiting. If the request is answered somewhere else first, nothing is sent. A question opens its thread.
- **Threads waiting on you**: while you are in a thread, the top row counts the others that wait (`★2 waiting`), and the menu opens the first one, ready to answer. With **Open on what needs me** on (under **Alerts** on the phone; off by default), the app goes straight to that question when it opens, or when you come back after 30 seconds away.
- **Thread actions** — Highlight a thread to settle it or snooze until 8 a.m. tomorrow. Pin or unpin it there too, or from the open thread, where you can also settle it or stop a running turn. The menu offers Undo settle for six seconds. Changes apply to T3 on all devices.
- **Menu order**: under **Display** on the phone, move the items of each menu up or down (thread list, open thread, dashboard, Usage, Scheduled tasks, your pages). **Last pick first**, off by default, puts the item you picked last on that kind of screen at the top until the app closes; Stop is never moved up. While the page stays the same, the glasses open the menu where you left it, so the item moves up only when the page is next redrawn. An alert, Allow and Deny, Undo settle, and a recording or send in progress always stay above the rest.
- **Quick replies**: in a thread, tap then hold opens the menu with canned replies ("Continue", "Ship it", …) that you set on the phone; one pick sends it.
- **Suggested reply**: with **Suggest next prompt** on in T3 (**Settings → Labs**), T3 predicts your next message when a Claude or Codex thread finishes. It shows in full at the bottom of the thread and first among the quick replies as **Send: …**. Suggestions too long for that row are left out, and nothing is sent if it changed while the menu was open. Needs permission to send. Reopen Thread Lens after changing the setting.
- **Repeated swipes**: a second report of a swipe the same way within 220 ms counts as the same swipe, except when a thread scrolls by lines. **Help → Swipe check** on the phone lists the latest reports.

- **List**: your pinned threads, then the others under a divider (not settled or snoozed), ten at a time, loading the next ten as you reach the end, each with a status mark (in each part, threads waiting on you first, then ones with a new reply), and a right-hand column: `▶ 3:12` running with its timer, `★` waiting for you, `●` new reply, `○` done, `■` failed. `+ New thread` is always first. Threads you grouped in T3 share one row with the group's name, how many threads it has, and how many need you or are running. Tap it to open the group in place; tap it again, or double tap inside it, to close it. When agents started threads in the group, the one you started comes first in it, marked `coordinator`. Pinned threads stay at the top on their own, and a group with one thread left shows as that thread. Turn this off with **Show T3 groups** (under **Display** on the phone). With **Group by project** on (under **Display** on the phone), threads that need you come first, then pinned threads, then the rest under a heading for each project; the phone's list follows it too. On the New thread screen, swipe to pick the project ("No project" included), or start with its name: "In storefront, add dark mode" goes to storefront. With more than one machine paired, tap switches between Machine and Project. Star models on a machine's card under **Machines** on the phone, and a tap also reaches Model, where a swipe steps through the server default and the starred models.
- **Thread**: the latest messages, newest at the bottom, with a live line under them showing what the agent is doing (`▅ $ pnpm test`, `▃ edit auth.ts`, `▇ thinking`).
- **Scrolling** follows new output. Swipe up to read back; it stops following and shows `▼ 3 new · tap for latest`. Tap, or swipe back to the bottom, to resume. To move faster, set **Each swipe scrolls** to **A whole screen** on the phone (under **Display**): each swipe then turns a page, in threads and in your own pages.
- **Questions and approvals**: when an agent asks something, the live line says `★ a question for you · tap to answer`. Tap to answer one question at a time: swipe to an option, tap to pick (or tick, for multi-select), or hold to say your answer. Approvals (run a command, change files) work the same way with the agent's own options.
- **Messages from other agents** show as a single line: `▷ sending thread: message`.
- **Voice**: hold the touchpad, speak, release to send. The message steers the running turn if there is one. Empty, too-short or silent recordings are never sent. A recording stops and sends at the **Longest message** set on the phone (3 minutes by default, 1 to 10). After you release there is a short wait (3 seconds by default, set on the phone, or none): the bottom line counts down, a swipe sends straight away, and tap, then hold cancels it (so does **Cancel voice send** in the menu). The tap stops the countdown, so the message waits until you swipe to send or hold to cancel; with neither for a minute it is discarded. A queued message keeps its original destination: a reply goes to the thread you recorded it in, and a new thread or page starts on the machine and project chosen when you recorded it, even if you open another thread or change those settings while it waits. Before that, while a recording is being made, paused or in review, you stay on its thread or page: other pages, threads and **New page by voice** leave the menu, and the glasses say **Send or discard the recording first.** If its page was removed or its machine unpaired by then, the message is discarded; if its thread was deleted, the send fails and says so. Tap, then hold, opens the glasses menu: **Record hands-free** keeps recording after you let go (tap sends, double tap pauses). A double tap mid-recording (for example to dismiss a notification) pauses it: hold to continue, tap to send, swipe to discard. With **Review before sending** on (under **Voice** on the phone; off by default), letting go, a tap hands-free, or reaching the longest message stops the recording for review: tap to send, double tap to discard, hold to add more, and swipes still scroll the thread instead of discarding. With **Read replies aloud** on as well, a swipe reads it back instead: the voice says what your T3 server heard, and those words are what is sent. Without speech to text you hear the recording itself. A double tap stops the voice (yours, or a reply still being read), and the next one discards the recording and leaves the review. The review menu always has **Send recording** and **Discard recording**. A reading that breaks off part way says so.
- **Read aloud**: off until you turn on **Voice → Read replies aloud** on the phone. It needs T3 server 0.1.15 or later, with a voice set up in T3 (see [Read aloud](#read-aloud) under Setup). The T3 server makes the voice and the phone plays it, so it comes out of your Bluetooth headphones or the car; the glasses have no speaker. In a thread, tap then hold for **Read latest reply** or **Read from here** (from the top of the screen to the end of the thread); on your own pages, **Read this page**. The screen scrolls along and lights up the line being read, until you swipe. While it reads, a tap in a thread or on your own pages pauses or resumes, unless a question or approval waits: then it opens the answer. On the list it opens the thread as usual. A double tap stops. A question or approval waiting in the thread is read after the reply. With **Auto-read** on, a reply is read when its thread finishes: the open thread's, or every pinned thread's, one after the other. Code blocks are skipped unless you ask for them.

| Gesture | List | Thread | Dashboard | Usage | Tasks | Your pages |
|---|---|---|---|---|---|---|
| Swipe | move | scroll history | next card, or pick what needs you | pick a provider or account | pick a task | scroll |
| Tap | open | answer a question, or jump to latest | open the card; twice on an approval: allow | open a provider; twice on an account: use a reset credit | twice: run now | |
| Hold, release | jump to top | record, send | | | | record a change, send |
| Tap, then hold (menu) | settle, snooze, pin, pages, new page | hands-free, stop, quick replies, settle, pin, cancel send | allow, deny, pages | pages, refresh | pause or resume, pages | update now, hands-free, pages |
| Double tap | first page, then exit | back | first page | back to overview, then first page | first page | first page |

## On the phone

The app's page in the Even Realities app holds everything the glasses don't. Its home screen lists your threads (tap one to open it on the glasses; a yellow star needs you; the pin beside it pins or unpins it), under a tile for each group of settings, and **Help** with the gestures and common problems:

| Pages | Display | Alerts | Voice | Machines |
|---|---|---|---|---|
| Turn pages on or off, pick the page to open on, make pages from a description, set how each updates | Density, scroll by lines or whole screens, the clock, what the list shows beside each title, whether threads are grouped by project, and whether per-model limits (like Fable) show on Usage | What to be alerted about, whether to open on what needs you, the limit warning level, the daily budget | Time to cancel a voice message, longest message, read aloud (per machine), quick replies, voice instructions | Paired machines, which machine new threads start on, connection test, pairing; tap a machine for its new-thread project, model and permissions, to turn it off (its threads, stats and alerts are hidden, it stays paired) or remove it |

<table>
  <tr><td width="25%"><b>Pages</b><br><img src="../assets/screenshots/phone-pages.png" width="100%" alt="Pages"></td><td width="25%"><b>Display</b><br><img src="../assets/screenshots/phone-display.png" width="100%" alt="Display"></td><td width="25%"><b>Alerts</b><br><img src="../assets/screenshots/phone-alerts.png" width="100%" alt="Alerts"></td><td width="25%"><b>Voice</b><br><img src="../assets/screenshots/phone-voice.png" width="100%" alt="Voice"></td></tr>
</table>

**Try it without a server:** tap on the glasses' first screen, or "Try the demo" on the phone.

## Setup

1. Run T3 Code with an HTTPS address your phone can reach. With [Tailscale](https://tailscale.com) on both devices:
   ```sh
   t3 serve --tailscale-serve     # or, for a running server: t3 pair --tailscale
   ```
   Live updates need a secure WebSocket, so use the `https://<machine>.<tailnet>.ts.net` address rather than a `100.x` IP.

   **T3 Connect address (experimental)** — run `t3 up --connect` on the machine. It gets a public HTTPS address like `https://prod-<id>.t3coderelay.com`, which you pair with exactly like a `ts.net` address. If the machine is already paired over Tailscale, **Machines** shows **Add T3 Connect** with the address filled in. Pairings made before 0.3.1 need a fresh code first. Otherwise, ask the running tunnel (macOS or Linux, needs `lsof`):
   ```sh
   pid=$(pgrep -f 'cloudflared tunnel.* run' | head -1)
   port=$(lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN | grep -o '127.0.0.1:[0-9]*' | head -1)
   curl -s "http://$port/config" | grep -o '[a-z0-9-]*\.t3coderelay\.com' | head -1
   ```
   The address doesn't rotate. T3 derives it from your T3 account and the machine's environment, so it survives restarts and updates. It changes if you link a different account or reset T3's data. After about two hours offline T3 removes the tunnel, and recreates it at the same address when the machine returns.

   Treat the address as public. Keep codes short-lived (the default is 5 minutes) and revoke sessions you no longer use with `t3 auth session list` / `revoke`.
2. Make a pairing code on that machine:
   ```sh
   t3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope relay:read
   ```
   `relay:read` only lets the phone look up the machine's T3 Connect address. The default requests only thread reading and operation, even with a broader pairing code. To watch only, expand **Pairing permissions** and choose **Read only**. Enable **Usage and diagnostics** for spend and token reporting or **Manage providers** to spend reset credits. Use the updated command shown in the form. The server grants only scopes included in the code. Existing sessions keep their permissions until replaced or revoked.
3. Open Thread Lens in the Even Realities app, enter the address and code. Pair more machines the same way; their pinned threads are merged.

New installations use **Auto** for threads started from the glasses. To choose another mode, open **Voice → Permissions**. Existing threads and saved preferences keep their settings.

### Automatic switching

In **Machines**, choose **Add a machine or another address** and pair the second address with a fresh code. Use the same scopes for both. Each address keeps its own session and permissions. When the environment IDs match, the two addresses appear as one machine. Pairing another address of the same type replaces that route.

Thread Lens follows [T3’s route order](https://github.com/pingdotgg/t3code/blob/main/packages/client-runtime/src/connection/routes.ts) for the two HTTPS networks Even Hub permits. It prefers Tailscale, checks the paired relay if Tailscale is unreachable and periodically checks for Tailscale recovery. Switching restarts subscriptions without replaying sends. Removing the machine forgets both sessions.

This is direct pairing over a relay hostname. It requires a tunnel that accepts T3 pairing and WebSocket requests. Hosted T3 account sign-in and account-based machine discovery are unavailable. Relay operation still needs verification on Even Hub.

### Linked machines

Machines you linked in T3 (`t3 environment link`, or **Settings → Sharing & access**) can be paired from the one they are linked to, without a code made on each. Under **Pairing permissions**, turn on **Linked machines** and pair the main machine with the command shown, which adds `--scope access:read --scope access:write`. T3 asks for `access:write` before it makes a pairing code for a linked machine, and for `access:read` to list each link's access and status. They also let the phone manage that machine's pairings and sessions, so the option is off by default.

Each time the main machine connects, **Machines** shows **N linked machines found**, leaving out machines already paired, with each link's access and whether it answers (for example *Full access · Online*). A pairing made without **Linked machines** still lists the linked machines by name, and says to pair again to add them.

**Add** asks the main machine for a one-time code for that machine and pairs it at its own address, with the same access as the main machine. When the linked machine has both a Tailscale and a T3 Connect address, a second code pairs the other one too. The result is the same as [Automatic switching](#automatic-switching): one machine with two routes, Tailscale first. With only one allowed address, only that one is paired. If the second address fails, the first stays paired and a notice says why; add the second under **Add a machine or another address**. **Add all** adds every machine that can be added.

A machine added this way doesn't get `access:read` or `access:write`, so it can't add the machines linked to it in turn. Pair it by hand with **Linked machines** on to do that.

A linked machine can't be added when:

- the main machine was paired without **Linked machines**;
- the link has less than full access in T3 (link it again with full access);
- the link expired (link it again in T3);
- the linked machine runs a T3 too old to make codes for linked clients, or refuses;
- the main machine can't reach it now. A link shown as *Offline* can still be tried, for example after the machine wakes;
- it has no `.ts.net` or `.t3coderelay.com` address, the only two Even Hub allows.

Pairing by hand works as before.

### Removing a machine

Tap the machine, then **Remove**, to close connections and forget both local tokens. T3 [prevents a session from revoking itself](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/auth/EnvironmentAuth.ts). Run the displayed commands on the host to finish revocation. For older pairings without a saved session ID, use `t3 auth session list` to identify the Thread Lens sessions, then `t3 auth session revoke <session-id>` for each. Turning a machine off keeps it paired.

### Voice

Voice messages are transcribed by the T3 server itself, with the speech model you install in T3 under **Settings → Voice** (the same one T3's dictation button uses, for example Parakeet). The words are sent as your message, so the agent does no transcription and no Even AI is involved. While the send countdown runs, the bottom line shows what was heard, so you can cancel a bad transcript. If the server has no speech model (or **Transcribe on my T3 machine** is off on the phone), the WAV is attached instead and the agent transcribes it, for example with [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and a model in `~/.cache/whisper-models`; the instructions sent with a recording can be edited on the phone. A note on how many lines of reply fit the screen (fewer when comfortable, more when compact) is added to every voice message; edit it, or empty it, under **Voice → Added to voice messages** on the phone (`{lines}` and `{chars}` are filled in). The glasses hide it in the chat.

### Read aloud

Reading replies aloud needs **T3 server 0.1.15 or later**. Older servers have no speech API, so it does not work there. Thread Lens makes no audio itself: T3 makes the voice and the phone plays it.

1. In T3, open **Settings → Voice**. Download a local voice model, or add an API key for a cloud voice (Grok TTS, OpenRouter or ElevenLabs).
2. On the phone, turn on **Voice → Read replies aloud**. With several machines paired, pick one under **Settings for**: everything under Read aloud (on or off, the voice, speed, skip code and auto-read) is that machine’s own, and a thread is read with the settings of the machine it is on. A machine you have not set up yet uses the settings from before 1.1.5. Pick **Voice from**, the model, the voice and the speed, then tap **Test the voice**.

With **Local model**, the default, the text never leaves your T3 machine. With a cloud voice, T3 sends the text to that provider with the key saved in T3; the phone never sees the key. If the chosen model is not available, T3's default model is used, or else the first one installed.

The phone receives the voice as one MP3 stream and starts playing before it has all arrived. Word timings from T3 let the glasses light up the line being read. The last 5 replies (at most 50 MB) are kept on the phone for an hour, so hearing one again needs no new voice; see [Privacy](../PRIVACY.md).

## Dashboard widget (optional)

A T3 Code widget for the glasses Dashboard.

- **Card:** how many threads need you and how many are running, the most urgent thread (the newest one waiting on you, else the newest one running, else your top pinned one) with what it waits on, today's spend, and how much of each provider's limit is left.
- **Expanded:** the waiting, running and pinned threads, one per line, then the limits.

The Even Realities app fetches widget data itself, about once a minute while it runs, and it cannot send a T3 token. So the widget reads from a small **bridge** that you run next to T3 (`src/bridge/server.ts`). The bridge holds a read-only T3 token, reads your machines every 30 seconds, and answers the widget's request when it carries your widget key. The glasses app works the same without it.

You need: Node 22 or later on the machine that runs the bridge, an HTTPS address for the bridge that your phone can reach (Tailscale is the easy route), Even Realities app 2.5.0 or later, and evenhub CLI 0.3.1 or later to pack.

### 1. Build the bridge

```sh
git clone https://github.com/astorrer/threadlens && cd threadlens
npm ci
npm run bridge:build          # writes build/bridge/server.js (one file, no node_modules needed to run it)
```

### 2. Configure it

```sh
mkdir -p ~/.config
cp tools/bridge/bridge.env.example ~/.config/thread-lens-bridge.env
chmod 600 ~/.config/thread-lens-bridge.env
```

Fill in `~/.config/thread-lens-bridge.env`:

- `WIDGET_KEY`: a random secret of 16 characters or more, for example from `openssl rand -hex 24`.
- `BRIDGE_PATH`: a second secret, the path the bridge answers under, for example `/` followed by `openssl rand -hex 16`. Glasses pop-ups (step 7) carry no `WIDGET_KEY`, so without it anyone who can reach the bridge and knows your phone's Even ID can read them. The bridge warns when it starts without one. The steps below write it as `/<path>`.
- `T3_TOKEN`: a read-only token, made on the T3 machine:
  ```sh
  t3 auth session issue --scope orchestration:read --scope diagnostics:read --ttl 365d --label "G2 widget bridge" --token-only
  ```
  `diagnostics:read` adds today's spend; leave it out and the spend line is left out. The token cannot send messages or change anything.
- `T3_ORIGIN`: where T3 listens, as seen from the bridge (`http://127.0.0.1:3773` when they share a machine).
- For several machines, set `T3_MACHINES` to a JSON list instead (see the example file); their threads are merged.

### 3. Run it

To try it in the foreground:

```sh
set -a; . ~/.config/thread-lens-bridge.env; set +a; npm run bridge
curl "http://127.0.0.1:8790$BRIDGE_PATH/widget?key=$WIDGET_KEY"     # the widget's text, as JSON
```

To keep it running on Linux, install the systemd user service (the steps are at the top of `tools/bridge/thread-lens-bridge.service`):

```sh
mkdir -p ~/.local/share/thread-lens-bridge ~/.config/systemd/user
cp build/bridge/server.js ~/.local/share/thread-lens-bridge/
cp tools/bridge/thread-lens-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now thread-lens-bridge
loginctl enable-linger "$USER"     # keep it running while you are logged out
```

After you pull a new version, run `npm run bridge:build`, copy `server.js` again, then `systemctl --user restart thread-lens-bridge`. On macOS, use a launchd agent or any process manager that loads the same settings.

### 4. Give it an HTTPS address

The bridge listens on `127.0.0.1:8790` only. Put HTTPS in front of it, for example with Tailscale:

```sh
sudo tailscale serve --bg --https=8444 http://127.0.0.1:8790
curl https://<machine>.<tailnet>.ts.net:8444/<path>/health      # {"ok":true}
```

Any HTTPS reverse proxy works the same. Keep it private to your tailnet or VPN where you can: the key protects the data, but the bridge has no rate limit.

### 5. Build the app with the widget

The widget's address is fixed when the app is built, so each person builds their own copy. Add your bridge to `.env.personal.local` (git-ignored), next to `VITE_T3_CANDIDATES`:

```sh
VITE_WIDGET_ENDPOINT=https://<machine>.<tailnet>.ts.net:8444/<path>/widget
```

Then either:

- **Preview:** run `npm run dev`. In the Even app, open **Developer hub → Widget preview** and scan a QR code of `http://<your computer's LAN or Tailscale IP>:5173`.
- **Install:** run `npm run pack:personal`. It builds and packs `thread-lens.ehpk`, and it adds the bridge's origin to the network whitelist.

Without `VITE_WIDGET_ENDPOINT`, builds have no widget, as before.

### 6. Turn it on

1. On the phone, open **Display** in the app and paste the same `WIDGET_KEY` under **Dashboard widget**.
2. Add the T3 Code widget to the glasses Dashboard in the Even app. Turn on **Expand widget** for the larger view.

Until the key is set, the widget says "Set the widget key on the phone". If it shows "T3 offline", the bridge cannot reach T3: run `curl "https://…:8444/<path>/health?key=$WIDGET_KEY"` to see each machine, and `journalctl --user -u thread-lens-bridge` for errors.

### 7. Glasses pop-ups

The bridge can also send pop-ups that show while Thread Lens is closed: a thread asks something, a pinned thread finishes, a thread fails, a limit passes or today's spend passes your budget. The Even app asks the bridge for them about once a minute, and holds them while an Even Hub app is open on the glasses.

1. Finish the widget setup above. A phone gets pop-ups only after it has loaded the widget with the right key.
2. In the Even app, turn on glasses notifications for Thread Lens.
3. On the phone, open **Alerts → Glasses pop-ups** to choose what to hear about, quiet hours, and whether to show a short summary or only the thread's name.
4. Send a test: `curl "https://…:8444/notify-test?key=$WIDGET_KEY"`. Add `&all=1` for one of each kind, or `&delay=30` to wait 30 seconds.

If you proxy only `/widget`, also proxy `/notify`. Unlike `/widget`, `/notify` does not carry `WIDGET_KEY`: the Even app sends only your phone's Even ID, so anyone who can reach the bridge and knows that ID can read its waiting pop-ups and mark them as seen. Keep the bridge private to your tailnet or VPN, and set `BRIDGE_PATH` as in step 2, with `VITE_WIDGET_ENDPOINT=https://…:8444/<path>/widget`, so every route (including `/notify`) requires that secret path prefix. The bridge remembers the phones, their choices and the pop-ups each one already showed in `~/.local/state/thread-lens-bridge/notify.json` (set `NOTIFY_STATE` to move it).

## Develop

```sh
npm ci
npm run dev            # http://localhost:5173
npm run simulate       # Even Hub simulator (separate terminal)
npm test
npm run pack           # thread-lens.ehpk with the public manifest
```

Open the simulator at `http://localhost:5173/#demo` for sample data, or `#server=<https origin>&token=<pairing code>` to pair in one step. Those hashes are read only by `npm run dev`. A packed build ignores them.

**Your own machines.** Even Hub restricts network access to the whitelist in `app.json`. The public manifest allows HTTPS and secure WebSockets on `*.ts.net` and `*.t3coderelay.com`. To add your own addresses, and have the phone page offer them as "found nearby", list them in `.env.personal.local` (git-ignored):

```sh
VITE_T3_CANDIDATES=https://my-mac.my-tailnet.ts.net,https://my-server.my-tailnet.ts.net
```

and build with `npm run pack:personal`.

### Layout

```
src/
  main.ts              boot: SDK bridge, storage, phone page, glasses
  fleet.ts             every paired machine, merged pinned list, settings
  t3/                  T3 Code client: pairing, HTTP, WebSocket RPC + streams, voice send, demo machine
  glasses/             glasses UI: screens, measured font metrics, scrolling, controller
  phone/               phone page (React + even-toolkit)
  audio/               push-to-talk recorder (pause/resume) and WAV encoding
tools/calibrate.html   measures the firmware font's glyph widths in the simulator
```

### How it talks to T3

- `POST /oauth/token` exchanges the one-time pairing code for a bearer session.
- `orchestration.subscribeShell` (thread list) and `orchestration.subscribeThread` (messages and activity) stream over WebSocket; it falls back to polling if sockets are blocked.
- Dashboard, usage and tasks: `server.refreshProviders` (a machine's own provider limits), the `subscribeServerConfig` stream with `usageLimitSources` (accounts behind a limit source such as a proxy), `server.getUsageSummary` (spend and tokens), `server.getHostResources`, `scheduledTasks.list` / `runNow` / `setEnabled`, and `provider.consumeResetCredit` to reset a limit (for a source account, with the account and credit ids).
- Read aloud (T3 0.1.15 or later): `GET /api/voice/synthesis/<provider>/models` lists the voices, `POST /api/voice/synthesis/<provider>/stream` starts a voice and returns a token, the MP3 comes from `/api/voice/synthesis/audio?token=…`, and `POST /api/voice/synthesis/timings` gives the word timings.
- Voice uses `/api/voice/transcribe` when enabled. For audio fallback, use `attachments.createUploadUrl`, upload the WAV, then `message.dispatch` with `deliveryIntent: steer`, or `orchestration.launchThread` for new threads.

## Privacy

See [PRIVACY.md](../PRIVACY.md). In short: the app only talks to servers you pair, and audio only goes to your own machine.

## License

MIT. Not affiliated with Even Realities or T3 Tools. "T3 Code" is the name of their product; this is an independent client for it.
