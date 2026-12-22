# Even Hub store listing: Thread Lens

**Name** (matches `app.json` and the portal exactly): Thread Lens

**Tagline:** T3 Code threads and voice replies on G2

**Category:** Productivity

**Tags (max 5):** coding, agents, developer, voice, T3 Code

**Cover image (576×288):** `store/screenshots/2-live-thread.png`

**Screenshots (576×288, from the simulator):**
1. `1-list.png`: your threads with live status, pinned ones first
2. `2-live-thread.png`: a thread working, with the live activity line
3. `3-question.png`: answering an agent's question
4. `4-multi-select.png`: a multi-select answer
5. `5-answered.png`: the answer in the thread and the agent's reply
6. `6-dashboard.png`: the dashboard: what needs you (with approve or deny), what is running, machines, spend, limits
7. `7-usage.png`: usage across all your Claude and Codex accounts: how many are free, what resets first
8. `8-thread-page.png`: a page a thread made, with a chart, kept up to date
9. `10-usage-accounts.png`: each account's limits and when it comes back
10. `11-tasks.png`: scheduled tasks, run or pause from the glasses
11. `12-thread-actions.png` — pin, settle or stop a thread
12. `13-table.png` — a reply with a table
13. `14-new-thread.png` — choose a project for a new thread

**Icon (24×24, monochrome):** `store/icon.png`

## About (≤ 2000 characters)

Keep your coding agents moving from your glasses.

Thread Lens shows your T3 Code threads live: which agents are working, what each is doing right now, and replies as they stream in. Hold the touchpad to send a voice message that steers the running agent; your own T3 server turns it into text with its local speech model.

- Pages you choose and switch from the glasses menu: Threads, a Dashboard, Usage, Scheduled tasks
- Usage across all your Claude and Codex accounts, even behind a proxy: how many are free, which resets first, what is left, per-account limits, reset credits
- Dashboard: what needs you (allow or deny an approval from there), what is running, machines, spend, limits
- Your own pages: tell a thread what to show and it builds the page, charts too, and keeps it fresh
- Short alerts when a thread needs you, finishes or fails, or a limit runs low; a daily spend budget. All optional
- Speak answers to questions and tap to review approvals; quick replies from the menu
- Start a new thread by voice with the defaults you set on your phone
- Pin, settle, snooze or stop a thread from the glasses menu

Thread Lens connects only to T3 Code servers you run yourself (T3 Code is free and open source). Run the pairing command shown in Machines and enter the code. It prefers Tailscale and can switch to a separately paired T3 Connect address. It has no servers, accounts or analytics of its own.

No server yet? Tap on the first screen to try the demo.

Open source: https://github.com/astorrer/threadlens
An independent client; not affiliated with T3 Tools or Even Realities.

## Privacy

**Policy:** https://github.com/astorrer/threadlens/blob/main/PRIVACY.md

**Access permissions:** Microphone (push-to-talk and hands-free recording), network (your paired T3 servers)

**Data collection:** AI technology used. Your messages and voice recordings are sent to your own T3 Code server, where your AI coding agent processes them.

**Connections** — Traffic to a paired T3 Connect address passes through the managed tunnel.

## Release notes (0.3.7)

If the phone app reloads on a settings screen, swiping back now returns to the home screen instead of closing the app.

## Reviewer notes

The app needs a T3 Code server to connect to. To review without one, tap on the first screen ("Tap to try the demo"). The demo has sample threads, including one that is working live, one waiting for approval, and one asking two questions. Everything works with the glasses and ring alone: swipe to move, tap to open or choose, hold to record, double tap to go back. Double tap on the list exits.
