# Even Hub store listing: Thread Lens

**Name** (matches `app.json` and the portal exactly): Thread Lens

**Tagline:** T3 Code threads and voice replies on G2

**Category:** Productivity

**Tags (max 5):** coding, agents, developer, voice, T3 Code

**Cover image (576×288):** `store/cover.png`, greyscale: the store rejects colour here

**Screenshots (576×288, from the simulator, transparent background):**
1. `1-list.png`: your threads with live status, pinned ones first
2. `2-live-thread.png`: a thread working, with the live activity line
3. `3-question.png`: answering an agent's question
4. `4-multi-select.png`: a multi-select answer
5. `5-answered.png`: the answer in the thread and the agent's reply
6. `6-dashboard.png`: the dashboard, a card for what needs you and one for each machine
7. `7-usage.png`: usage across all your Claude and Codex accounts: how many are free, what resets first
8. `8-thread-page.png`: a page a thread made, with a chart, kept up to date
9. `9-usage-accounts.png`: each account's limits and when it comes back
10. `10-tasks.png`: scheduled tasks, run or pause from the glasses
11. `11-thread-actions.png`: settle, snooze or unpin a thread
12. `12-table.png`: a reply with a table
13. `13-new-thread.png`: choose a project for a new thread
14. `14-suggested-reply.png`: the next message T3 suggests, ready to send

**Icon (24×24, monochrome):** `store/icon.png`

## About (≤ 2000 characters)

Keep your coding agents moving from your glasses.

Thread Lens shows your T3 Code threads live: which agents are working, what each is doing right now, and replies as they stream in. Hold the touchpad to send a voice message that steers the running agent; your own T3 server turns it into text with its local speech model.

- Pages you choose and switch from the glasses menu: Threads, a Dashboard, Usage, Scheduled tasks
- Usage across all your Claude and Codex accounts, even behind a proxy: how many are free, which resets first, what is left, per-account limits, reset credits
- Dashboard cards to swipe: what needs you (allow or deny an approval from there), then each machine with its threads, load, spend and limits
- Your own pages: tell a thread what to show and it builds the page, charts too, and keeps it fresh
- Short alerts when a thread needs you, finishes or fails, or a limit runs low; a daily spend budget. All optional
- Speak answers to questions and tap to review approvals; quick replies from the menu, and T3's own suggested next message
- Start a new thread by voice with the defaults you set on your phone
- Have replies read aloud through your headphones or car, the glasses following along. Optional
- Pin, settle, snooze or stop a thread from the glasses menu; list threads by project if you like

Thread Lens connects only to T3 Code servers you run yourself (T3 Code is free and open source). Run the pairing command shown in Machines and enter the code. It prefers Tailscale and can switch to a separately paired T3 Connect address. It has no servers, accounts or analytics of its own.

No server yet? Tap on the first screen to try the demo.

Open source: https://github.com/astorrer/threadlens
An independent client; not affiliated with T3 Tools or Even Realities.

## Privacy

**Policy:** https://github.com/astorrer/threadlens/blob/main/PRIVACY.md

**Access permissions:** Microphone (push-to-talk and hands-free recording), network (your paired T3 servers)

**Data collection:** AI technology used. Your messages and voice recordings are sent to your own T3 Code server, where your AI coding agent processes them. With Read aloud on, reply text is sent to that server to make the voice.

**Connections:** Traffic to a paired T3 Connect address passes through the managed tunnel.

## Release notes (1.2.4)

Hear replies read aloud through your headphones or car, set per machine. Check a voice message before it goes, and hear it back. Messages can run up to 10 minutes. Start a thread with “In <project>, …” to send it there. T3 thread groups share one row, and a thread shows how many others wait on you. Star models on the phone and pick them on the glasses. Pair one machine to add the others linked to it in T3. Threads open and scroll reliably, and a waiting recording stays with its thread.

## Reviewer notes

No server is needed to review. On the first screen, tap ("Tap to try the demo"). The demo has sample threads: one working live, one waiting for approval, one asking two questions, and one with a suggested reply. It makes no network requests.

- Controls: swipe to move, tap to open or choose, hold to record, tap then hold for the menu, double tap to go back. Double tap on the first page opens the system exit dialog. So does a double tap on the setup and offline screens.
- Network: people run T3 Code on their own computers, so each has a different address. Tailscale addresses end in ts.net and T3 Connect addresses end in t3coderelay.com, which is why the whitelist has a wildcard for each. The app only contacts addresses the user pairs. We run no server.
- Read aloud (off by default, under Voice on the phone) needs a paired T3 server to make the voice, so in the demo it only shows a note and plays no sound.
- The phone page has one outside link, to the project on GitHub, under Help. It opens in the browser only when tapped, and the app never requests it.
