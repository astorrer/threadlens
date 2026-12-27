# Changelog

What changed for people using Thread Lens. The newest release is also in the [README](README.md).

## 1.2.4

- **Star models and pick them on the glasses.** In a machine's card under **Machines**, open **Starred models** and star the ones you use. They come first in the Model picker, marked ★. On the glasses, a tap on the New thread screen reaches Model, and a swipe steps through the server default and your starred models. A star for a model the machine no longer offers stays listed on the phone so you can take it away, and the glasses skip it.

## 1.2.3

- **Add linked machines in one step.** Under **Machines**, pair a machine with the new **Linked machines** permission on, and Thread Lens lists the machines linked to it in T3, with each link’s access and whether it answers. **Add** pairs one with a code T3 makes for it, at its Tailscale address and, when it has one, its T3 Connect address as the fallback, with the same access as the machine it is linked to. The permission is off by default, as T3 asks for `access:read` and `access:write`, which can also manage that machine’s pairings and sessions. Pairing by hand works as before.

## 1.2.2

- **Threads with a long suggested reply open again.** The glasses refused the whole page of some finished threads, so they stayed on Loading…, would not scroll, and hold to talk lagged by seconds. Menu labels are now cut shorter, and a page the glasses still refuse is drawn without its menu, then without its pictures, and tries all of it again later.
- **A slow link no longer freezes the screen.** A call the glasses never answer no longer holds up the next, a text they miss is sent again, and a thread that takes too long to load is asked for again.
- **Quiet threads are no longer downloaded every 4 seconds**, and holding to talk no longer redraws the page as the microphone opens.

Thanks to Kelvin Jardin for finding and fixing this.

## 1.2.1

- **The model list names who serves each model.** Under **Machines**, a model from OpenRouter or a similar provider shows the company serving it, the way T3 does, so look-alike models no longer show as copies. Models T3 marks old or unavailable are left out.

## 1.2.0

The 1.1 updates together, with these fixes:

- **A waiting recording stays with its screen.** While a recording is being made, paused or in review, the glasses stay on its thread or page and say “Send or discard the recording first.” Before, opening another thread or page could send it there or lose it. A message counting down can still move with you.
- **The review menu always has Send and Discard**, also with read aloud off.
- **A reading that breaks off says so**, and stopping one that is still loading no longer shows an error later.
- **Read aloud for one machine** turned off no longer stops another machine’s reading.
- **Naming the project by voice** keeps a message that starts with “project”, and works for projects named “Project X” or “The Tests”.
- **A project saved for another machine** becomes No project on the phone’s Make page and in each machine’s defaults.
- **Your own widget bridge** can send glasses pop-ups while the app is closed (builds with a widget endpoint only). Pop-ups no longer repeat after a restart, and one slow machine no longer holds up the rest.

## 1.1.9

- **T3’s thread groups in the list.** Threads you grouped in T3 share one row on the glasses, with how many need you or are running. Tap it to open the group, and double tap inside to close it. The thread you started comes first, marked coordinator. Turn it off under **Display → Show T3 groups**.
- **See who else is waiting on you.** In a thread, the top row counts other threads waiting on you (★2 waiting), and the menu opens the first one, ready to answer. Turn on **Alerts → Open on what needs me** to go there when the app opens.
- **Set the order of the glasses menus.** Under **Display → Glasses menu**, move items up or down for each screen. **Last pick first**, off by default, puts what you picked last at the top.
- **Review a voice message before it is sent.** Turn on **Voice → Review before sending**: letting go stops the recording, a tap sends it, a double tap discards it and a hold adds more.
- **Hear your message before sending.** With read aloud on as well, a swipe in review reads back what T3 heard, the same words that are sent.

## 1.1.8

- **Name the project as you speak.** Start a new thread with “In storefront, add dark mode” and it goes to that project, this once. The name has to come first, followed by a pause or the word “project”.

## 1.1.7

- **Turn on sound answers at once.** The button goes away as soon as you tap it, instead of after the next screen update.

## 1.1.6

- **New-thread defaults moved to Machines.** Each machine has its own project, model and permissions for threads you start from the glasses, in its card under **Machines**, and **Start on** picks the machine. They are no longer at the bottom of Voice.

## 1.1.5

- **Read aloud is set per machine.** With several machines paired, pick one under **Settings for**: on or off, the voice, speed, skip code and auto-read are that machine’s own, and a thread is read with the settings of the machine it is on. Picking a voice no longer jumps back to the first one.

## 1.1.4

- **Pick whose voices to set.** With several machines paired, **Voices on** under Read aloud picks the machine whose voices you choose and test. The tab says when it is getting them, and why when a machine does not answer, instead of leaving **Test the voice** greyed out.

## 1.1.3

- **Read aloud sits under Voice messages** on the phone’s Voice tab, before Quick replies.

## 1.1.2

- **A thread that fails to load tries again.** It no longer sits on Loading…: the glasses say why and keep trying until it opens.

## 1.1.1

- **Finished threads open every time.** A thread that had not changed since you last opened it could fail to load in the Even app.

## 1.1.0

- **Hear replies.** Turn on **Voice → Read replies aloud** on the phone, and your phone reads replies through your Bluetooth headphones or the car. Read the latest reply, from the top of the screen, or one of your pages. The glasses light up the line being read. **Auto-read** reads new replies as threads finish. Your own T3 server makes the voice, so it needs T3 server 0.1.15 or later.
- **Longer voice messages.** Set **Longest message** under Voice, from 1 to 10 minutes. The default is now 3 minutes instead of 1.

## 1.0.0

- **First public release** on Even Hub.
- **Double tap always leaves** from the setup and offline screens, whichever page was open before.

## 0.4.0

- **Send what T3 suggests.** When a thread finishes, T3’s suggested next message shows in full under it and leads the menu. Turn on **Suggest next prompt** in T3 under Settings → Labs.
- **One swipe, one step.** If the glasses report a swipe twice, cards and lists no longer skip.
- **Swipe check** under Help shows what the glasses reported.

## 0.3.9

- **Safer approvals from the dashboard.** Allow and Deny stay with the thread you highlighted, even if another starts waiting or the request changes while the menu is open.
- **Run now runs the task you picked,** even if the list reorders.
- **Your threads stay in view when a machine is offline,** also when none are pinned.
- **New screenshots and guides** for the cards, project headings and in-app Help.

## 0.3.8

- **Help inside the app.** Gestures, the voice countdown, what the marks mean and common problems, without leaving Thread Lens.

## 0.3.6

- **Threads by project.** Turn on **Group by project** under Display on the phone to list threads under a heading for each project, on the glasses and the phone. What needs you and your pinned threads stay on top.

## 0.3.5

- **Swipe through your machines.** The dashboard is now cards: what needs you, all machines, then one per machine. Tap a machine to see only its threads.
- **More room for threads.** The large clock is gone. Time and counts sit on the left, and small squares beside the card show your place.
- **Limits per machine.** Machines signed in to different accounts of one provider stay separate, and a limit alert names the machine.
- **Pin threads from the phone,** or from the Threads menu on the glasses without opening them.

## 0.3.2

- **A phone app that looks at home in the Even app.** Settings sit behind tiles on one home screen, with your threads below. Dark mode follows your phone.
- **Shorter trips through the glasses menu.** Stop and your quick replies come first in a thread. Items that repeated a gesture are gone.
- **Yellow marks what needs you** in the phone's thread list.
- **Machines without hidden swipes.** Tap one to turn it off, test it or remove it.

## 0.3.1

- **Add T3 Connect without hunting for the address.** Once a machine is paired over Tailscale, Machines offers its T3 Connect address as a fallback.
- **Clearer pairing.** Copy the command, and see what to check when a machine can’t be reached.
- **All your threads on one page.** The glasses open on pinned threads, with the rest below. The separate Chats page is gone.
- **Threads get real names.** T3 names threads you start by voice from what you said, instead of “Glasses” and the time.
- **Tidier phone screens and a new icon.**

## 0.3.0

- **Manage your T3 queue.** Tap then hold to open the menu. Pin or unpin a thread, stop a run, settle a thread or snooze it until 8 a.m. tomorrow. Undo settle is available for six seconds.
- **Catch a voice message before it sends.** Tap during the countdown to pause. Hold to discard, swipe to send, or wait a minute and it expires. Changing the open thread on the phone keeps the original destination.
- **Read table rows as short bullets.** Column names stay beside their values. Fenced code stays separate.
- **Pair with fewer permissions.** Read and operate are the defaults. Read-only access, usage diagnostics and provider controls are available in the pairing form.
- **Prefer Tailscale.** Pair a second T3 Connect address to opt into automatic fallback and recovery. Each address keeps its own credentials.
