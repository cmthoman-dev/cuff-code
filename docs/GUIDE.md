# Cuff Code user guide

<img src="guide/icon.svg" width="96" alt="The Cuff Code icon: a watch with a speech bubble on its screen">

Open **Cuff Code** from the app list on your watch or phone. If you haven’t paired your
watch yet, start with [Setup](SETUP.md).

Tap a row to open it. Swipe up or down to scroll and right to go back. Some rows have
extra options when you press and hold them.

- From Home, swipe left to see [updates from other chats](#updates-switching-chats).
- In a chat, swipe left for [tasks and background jobs](#tasks-and-background-jobs).
  Swipe left again for updates.

The numbers in each screenshot match the steps below it. The screenshots use
[sample conversations](#updating-the-pictures) rendered on a PC. For details on how
the apps work together, see [Architecture](ARCHITECTURE.md).

## Contents

- [Home](#home)
  - [Archiving a chat](#archiving-a-chat)
- [New chat](#new-chat)
- [Projects](#projects)
  - [Threads](#threads)
- [Chats](#chats)
  - [Answering a question with taps](#answering-a-question-with-taps)
  - [Answering a permission prompt in the chat](#answering-a-permission-prompt-in-the-chat)
  - [Model and effort](#model-and-effort)
  - [Tasks and background jobs](#tasks-and-background-jobs)
  - [Updates: switching chats](#updates-switching-chats)
  - [Details and Rename](#details-and-rename)
  - [Helpers](#helpers)
- [Folders](#folders)
- [Tile](#tile)
- [Permission requests](#permission-requests)
- [Conversation mode](#conversation-mode)
  - [Dictation](#dictation)
    - [Checking before you send](#checking-before-you-send)
    - [Recording your voice](#recording-your-voice)
  - [Voice settings](#voice-settings)
  - [Computer voice](#computer-voice)
- [Settings](#settings)
  - [Display](#display)
  - [Theme](#theme)
  - [Dictation and Conversation mode](#dictation-and-conversation-mode)
  - [Notifications](#notifications)
  - [Chats and projects](#chats-and-projects)
  - [Background workers](#background-workers)
  - [Bridge](#bridge)
  - [Accounts](#accounts) and [Account](#account)
  - [Bridge setup](#bridge-setup)
  - [About](#about)
- [Updating the pictures](#updating-the-pictures)

## Home

<img src="guide/annotated/home.png" width="340" alt="Home screen">

1. Tap **[New chat](#new-chat)** to choose a provider and start a conversation.
2. **Projects** lists your Claude Projects, newest first. Each row shows the thread count
   and whether any threads are active. If Cuff Code can’t identify a thread’s project, you’ll
   find it under *Other project threads*. That list has no coordinator chat.
3. The **Weekly usage ring** fills clockwise from the top, with a dot every 5%. On Home,
   it follows the [account](#accounts) signed in to Claude desktop by default. You can choose
   another account for Home and the tile in [Display](#display). In a chat,
   it shows usage for that chat’s account. The ring changes colour at 75% and 90%.
   Most [themes](#theme) use amber and red. Amber uses rose and red, Rose uses gold and
   orange-red, and Clay uses gold and crimson.

<img src="guide/annotated/home-lower.png" width="340" alt="Home screen, further down">

1. **Your sessions** lists desktop and terminal sessions by title, along with their helpers
   and last activity. The newest 40 appear by default. Choose a shorter list in
   [Display](#display) to reach Settings faster. Press and hold a session to archive it.
2. Tap any session to read the conversation or reply.
3. **Quick chats** are conversations without a project folder. Scroll down for **Folders**
   and **Settings**.

*Working…* means Claude is busy. *Waiting for permission* means you need to
[review a request](#answering-a-permission-prompt-in-the-chat). If a chat says *Paused*,
switch Claude desktop to that chat’s account. This applies to project threads and chats
whose account isn’t signed in on the bridge. For other chats, the bridge uses the chat’s
own account automatically.

Swipe left for [updates](#updates-switching-chats) from all your chats. The dots at the
bottom show which page you’re on. Swipe right to return to Home.

<img src="guide/annotated/home-updates.png" width="340" alt="Home's updates">

1. **Updates**, the same page as in a chat.
2. **The dots**: Home has two pages.

### Archiving a chat

<img src="guide/annotated/archive.png" width="340" alt="Archive a chat">

Long-press one of your sessions or a quick chat:

1. **The chat** you're about to archive.
2. **Archive** takes it off the watch's lists; **Cancel** (below) keeps it. Settings → Archived
   chats brings it back. A project's threads can't be archived here.

## New chat

<img src="guide/annotated/new-chat.png" width="340" alt="New chat">

The watch lists each provider with a signed-in account, even when only one provider is available.

1. **Anthropic** offers **Chat** for a quick question and **Claude Code** for a coding session in a folder.
2. **OpenAI** offers **Codex** for a new conversation through the computer's [Codex installation](OPENAI.md).
3. **Google** offers **Antigravity** for a new Gemini conversation through [Google Antigravity](GEMINI.md).

<img src="guide/screens/new-anthropic-chat.png" width="260" alt="Anthropic account and chat options"> <img src="guide/screens/new-codex-chat.png" width="260" alt="OpenAI account and Codex button"> <img src="guide/screens/new-antigravity-chat.png" width="260" alt="Google account and Antigravity button">

Check the selected account, email, plan and usage before starting. The watch shows the figures the bridge can read. The outer ring follows the selected account's weekly usage. **Switch account** appears only when that provider has multiple accounts. Tap to cycle through them. The watch remembers each provider's choice separately. Swipe back to choose another provider.

If two Claude logins refer to the same account, the watch counts it once. You can sign in to another account on the [bridge setup page](SETUP.md). Open existing conversations from Home or Folders.

## Projects

<img src="guide/annotated/project.png" width="340" alt="A project's chat with its coordinator">

A project opens on the chat with its coordinator.

1. **Threads**: the project's threads ([below](#threads)).
2. **Chat**: what you sent, the coordinator's replies, and what its threads notified you of.
   Tap a line about a thread to open that thread.
3. **Status**: when the chat was last checked for new messages.
4. **Reply**: message the coordinator by keyboard or voice. Long-press it to switch conversation mode (replies read aloud, the microphone opening for your answer).
   For a project of an account the bridge isn't signed in to (*Other account* in the list) it
   reads *View only*: you can read the chat but not reply.
5. **The dots** just above Reply: a project's chat has two pages, the chat and the
   [updates](#updates-switching-chats) beside it; swipe left for the second.

**Question cards.** When the coordinator asks you a question as a card (several can wait at once;
a coordinator with seven questions posts seven cards), they show under the chat, one at a time:
*Question 2 of 6*, the question with what each option leads to, and a button for each option (the
one the coordinator recommends in colour). Tap an option and your answer goes to the coordinator as
a message from the watch, which closes the card; the next question shows. **Next question** steps
on without answering. You can also answer in words with Reply, as in the Claude app; the card stays
until the coordinator closes it. The project's row in lists and its row on the
[Updates page](#updates-switching-chats) read *needs you* while a card waits, with the first
question as the snippet (and how many more). In conversation mode the dimmed screen reads *Needs your
answer* with the question and its options under it (see [Conversation mode](#conversation-mode)), and Reply
opens the microphone for your answer in words.

When the project has no *Watch relay* thread, a **Set up relay** row shows in its chat:

<img src="guide/annotated/project-relay.png" width="340" alt="A project's chat with the Set up relay row">

1. **Set up relay**: tap it and the bridge asks the coordinator to start the thread, which lets the
   watch switch models and stop threads
   ([SETUP.md](SETUP.md#5-optional-the-watch-relay-thread)). The row then reads *Relay asked for*,
   with when.
2. **Status**, as above.

A project's chat has the [updates page](#updates-switching-chats) too, as its second page. A
project's threads are chats like any other, with their own tasks page and updates page.

### Threads

<img src="guide/annotated/threads.png" width="340" alt="A project's threads">

1. **Groups**: *Working*, *Idle* and *Resolved*, like the Claude app's overview, each heading with
   its count (*Working · 2*).
2. **A thread** with its status line. Open it to read its conversation and reply; your message is
   queued in the thread the way the Claude app sends it.
3. **Idle and resolved threads** follow. *Resolved* shows the newest five, then **Show N more**.
   Threads idle for three days or more are kept out of the way in a row, **Show N older** (*Idle
   for 3+ days*); tap it to list them under *Older*. The list ends with a note that these are the
   threads that ran on this computer.

## Chats

### Reply while Codex works

<img src="guide/screens/codex-reply.png" width="260" alt="Reply while Codex is working">

Tap **Reply** and speak or type as usual. With **Steer with watch replies** enabled in bridge setup, Codex can use your message during the current watch turn. If another app is running the turn, your message waits until it finishes.

<img src="guide/annotated/chat-top.png" width="340" alt="Top of a chat">

1. **Model badge**: the provider initial, a short model name and effort bars. Tap to change them
   ([Model and effort](#model-and-effort)).
2. **Title** of the chat. Scrolled to the top, it stops clear of the model badge. Tap it for the
   chat's details ([Details and Rename](#details-and-rename)). A Claude Code chat from the watch
   also shows in the Claude mobile app, the desktop app and claude.ai/code (Remote Control), under
   Claude's own title; what you write there shows here.
3. **Your message**, as you sent it.
4. **Context ring** (dashed, inside the weekly ring): how full this chat's context window is. The
   weekly ring outside it is the weekly usage of this chat's own account, when the bridge is
   signed in to more than one.

When you return to a chat, the watch shows the last known model, effort and context while
it checks for changes. The dashed ring appears once the bridge reports context usage.

The helper agents and sessions a chat started are in its [Model and effort](#model-and-effort)
menu, under **Background workers**; what is running in the background right now is a swipe to the
left ([Tasks and background jobs](#tasks-and-background-jobs)), and the other chats' news one swipe
further ([Updates](#updates-switching-chats)). The dots just above **Reply** say which of the
chat's pages you are on.

<img src="guide/annotated/chat-reply.png" width="340" alt="Claude's reply">

1. **Claude's reply**, laid out as Markdown: headings, lists, bold, code and quotes. Tables show
   one row at a time. In conversation mode, long-press a message to hear the chat from there.
2. **Reply** stays pinned at the bottom wherever you scroll. Tap it to answer by keyboard or
   voice; long-press it to switch conversation mode. The four small bars beside it (like the dictation
   screen's level meter) are bright while conversation mode is on and dim while it is off. In a new Claude
   Code chat that has no session yet, the button reads **Message** until you have sent the first one.

<img src="guide/annotated/chat-cards.png" width="340" alt="Cards under a reply">

1. **Tasks**: the session's task list as it stood at the end of that message. Its current list,
   and what is running in the background, is on the chat's own page: swipe left
   ([Tasks and background jobs](#tasks-and-background-jobs)).
2. **Next step**: the box a turn ends with. When it asks something, its buttons send their words
   as your reply. A box with nothing to ask is titled **Recap**.
3. **Reply**, as above.

<img src="guide/annotated/chat-plan.png" width="340" alt="A plan card">

1. **Plan**: a plan Claude wants approved, laid out like any message. Approving it happens in the
   Claude app.

<img src="guide/annotated/chat-file.png" width="340" alt="A file card with a picture">

1. **File**: files Claude sent you. A picture (PNG, JPEG, GIF, BMP or WebP) shows in the card, made
   small by your computer for the watch: as wide as the card, no taller than most of the screen, a
   long thin one at least a finger's width high. A grey box says *Loading picture…* until it
   arrives; when it can't be shown, the card has the file's name and why (the file is gone, cut
   short, too big to send). Opening the chat again tries once more.

Pictures you pasted into a message show under it in a **Picture** card. Pictures a tool handed
Claude (a screenshot, an image file it read) show as a small **Claude looked at a picture** card:
tap *Picture · tap to show* to see one. See [BRIDGE.md](BRIDGE.md#pictures) for which pictures the
bridge serves.

<img src="guide/annotated/chat-working.png" width="340" alt="A chat while Claude works">

1. **Model badge** (here Sonnet).
2. **Messages**: each thing Claude writes along the way comes in as a message of its own, so you
   can follow what it is doing.
3. **Claude is working…** while the turn runs. The chat stays current by itself: the bridge sends
   what is new as it is written ([BRIDGE.md](BRIDGE.md#what-it-serves)).
4. **Stop** ends the turn.
5. **Reply** still works while Claude does: your message is queued, and Claude reads it between
   steps without stopping. Long jobs (builds, big edits) Claude starts in the background and then
   ends its turn, so you can keep talking; it reports back when they finish.

<img src="guide/annotated/chat-question.png" width="340" alt="A chat that needs your answer">

1. **Needs your answer**: Claude stopped to ask you something (a question with options, or a
   plan to approve). The question shows here, with its options.
2. **Where to answer**: a plan is approved in the Claude app on your computer or phone, and so is a
   question the watch can't answer ([below](#answering-a-question-with-taps)).
3. **Needs you** replaces Reply while the question is open. In lists, the chat shows *Needs your
   answer* too.

#### Answering a question with taps

When Claude stops on a question with options (one to four questions in one go), the options show as
buttons under the chat, one question at a time (*Question 2 of 3*, with the question's short heading):

- A question that takes **one choice**: tap the option. Your answer is kept and the next question
  shows; the last tap sends all the answers together.
- A question that takes **several**: tap each option you want (a tick shows on it, a second tap takes
  it off), then **Next question**, or **Send answer** on the last.
- **Other…**: say your own answer. It opens the same dictation as Reply (your voice is matched as
  there, and you read the text and send it); where the phone can't do that, the watch's own speech or
  typing opens instead. For a one-choice question your words are the answer; for a several-choice
  question they are added to the options you ticked.
- **Back** returns to the question before, with what you chose kept.

*Answer sent* shows once the answer is on its way; Claude carries on, and the chat goes back to
*Claude is working…*. If you answered at the computer first, the buttons go away by themselves and a
tap that comes too late says the question is no longer waiting.

This needs the *cuff-code* plugin running in that session (it is how the answer reaches Claude
Code; see [the bridge](BRIDGE.md#answering-a-sessions-question-from-the-watch)), and the bridge
running since before the question was asked. Where it isn't, the question shows as text with *Answer
at the computer or in the Claude app*, as a plan to approve always does. Typing your answer into Reply
isn't offered while a question waits.

#### Answering a permission prompt in the chat

When Claude is about to do something it needs your permission for (run a command, edit a file), the
[notification](#permission-requests) comes, and the prompt also shows in the chat it belongs to, under
the last message, for as long as it waits. So a notification you dismissed or missed is not the end of
it: open the chat.

<img src="guide/annotated/chat-permission.png" width="340" alt="A chat waiting for permission">

1. **Waiting for permission**, and the folder the chat works in. The chat shows this instead of
   *Claude is working…*, and so do the lists ([below](#waiting-for-permission-in-the-lists)).
2. **What it asks**: *Allow* and the tool, with the command or file name under it (a long command is
   cut at 300 characters, and says so). When more prompts of the chat wait behind this one, it says how
   many; the next shows once this one is answered.

<img src="guide/annotated/chat-permission-lower.png" width="340" alt="The answers to a permission prompt">

1. **Allow**: just this once.
2. **The choices the prompt offers**, if any: *Always allow* a command like this one in this
   project, *Allow this session*, or *Allow all edits* for this session. These are the "Yes, and don't
   ask again" lines of the prompt at the computer, and do the same. The button shows all of what the
   choice allows, over as many lines as it takes, and where it applies (*this project*, *everywhere*)
   on the last line, never cut. (They need the *cuff-code* plugin
   from this release; with an older one only Allow and Deny show.)
3. **Deny**: Claude is told no ("Denied from the watch.").

You can respond in the chat, from the notification or on your computer. Your first answer
counts, and the prompt disappears from the other two places. The chat says *Allowed ·
Claude carries on* (or *Denied*) and goes back to *Claude is working…*. A tap that comes after the prompt
was answered elsewhere says *Already answered*.

<img src="guide/annotated/chat-dim-permission.png" width="340" alt="A dimmed chat waiting for permission">

Dimmed in conversation mode:

1. **Waiting for permission** is the chat's status line.
2. **What it asks**, as on the card. Tap to light the screen and answer.

##### Waiting for permission in the lists

<img src="guide/annotated/home-permission.png" width="340" alt="A chat waiting for permission in the list">

1. **Waiting for permission**: a chat blocked on a prompt says so in Your sessions, a project's
   threads say so in *Threads*, and the project's row says *waiting for permission*. The
   [tile](#tile) counts it among the chats that need you, and the [Updates](#updates-switching-chats)
   page lists it first, as *Asks permission*.

### Model and effort

<img src="guide/annotated/model.png" width="340" alt="Model and effort">

Tap the model badge at the top of a chat. The chat's title at the top of this screen opens its
details too.

1. **Usage**, as numbers: the week, the five-hour window (on plans that have one), the **Fable**
   models' own weekly limit (on plans that report one: here *Fable 12%*) and this chat's context.
   These are the figures of this chat's own account, which is also what the rings at the edge
   show on this screen.
2. **Current model and effort** of this chat.
3. **Model**: pick another (the current one is marked).

The Fable figure is a weekly limit that applies to the Fable models alone, so it can sit well
below the week's. A figure that is missing from the line is one the plan doesn't report.

On plans with a five-hour limit, a thin bar under the model badge at the top of a chat shows how
much of it is used; it turns red past 90%.

<img src="guide/annotated/chat-bar.png" width="340" alt="The five-hour bar under the model badge">

1. **Model badge** shows the provider (**C** for Claude or **G** for GPT), model and effort bars.
2. **Five-hour bar**: here 40% of the window is used.

<img src="guide/annotated/model-lower.png" width="340" alt="Effort and Apply">

1. **Effort**, further down: low, medium, high, xhigh or max. Here *Max* is picked.
2. **Apply** shows once you pick something different. A change applies from the chat's next turn.
   For a session the Claude app has open, the change goes through a Watch relay thread
   ([SETUP.md](SETUP.md#5-optional-the-watch-relay-thread)), and the app may ask you to approve it
   on the computer: the screen then reads *Asked for Opus 5.5 · high. Waiting for the Claude app…*
   until it has. Where a session is open in the Claude app and the project has no relay thread, the
   model and effort rows are greyed out, with no Apply: set it up first, or change them in the app.

<img src="guide/annotated/model-compact.png" width="340" alt="Compact in the model menu">

For a chat started from the watch (the bridge runs it):

1. **Apply**, as above, when you have picked something different.
2. **Compact**, under **Context**, sums the conversation up so far, freeing its context, as Claude
   Code's `/compact` does. Tap it, then tap again to confirm (*Tap again to compact*); it reads
   *Compacting…* while it is under way and *Compacting in the chat* once it is sent. Not
   while Claude is working.

A chat the Claude app runs is compacted in the app (a `/compact` sent to it from outside arrives as
a plain message, not as the command).

<img src="guide/annotated/model-workers.png" width="340" alt="Background workers in the model menu">

Below that, **Background workers**:

1. **Helpers**: the helper agents and sessions this chat started ([Helpers](#helpers)). It shows
   once the chat has started any.
2. **At once**, **Strongest model** and **Highest effort**: this chat's own limits on its helpers,
   over the defaults in [Settings](#background-workers) (**Use default** goes back). A Claude
   Project's threads don't have these: their project sets the rules for helpers.

### Tasks and background jobs

[Codex conversations](OPENAI.md#tasks-and-background-work) and [Google Antigravity conversations](GEMINI.md#watch-and-phone-app) use this page too. Codex shows its goal, shared plan steps, commands and helper agents; Antigravity shows its `update_steps` checklist, daemon commands and spawned subagents. Tap **Reply** to send a follow-up. Stopping a watch turn also clears its queue.

<img src="guide/annotated/chat-tasks.png" width="340" alt="A chat's tasks">

Swipe left (the finger moves from right to left) on a chat to open the page beside it. It shows
what Claude is working through, and stays current by itself while it is open. Swipe right to come back to the chat; one more swipe right goes back a screen, as ever.
Turn the crown to scroll. **Tasks** appears first.

1. **Tasks**: the chat's task list as Claude last wrote it (for a thread of a Claude Project, its
   progress checklist, the list the Claude phone app shows). The task being worked on is first,
   bold, with a filled dot; waiting tasks follow with an empty ring, and finished ones last, with
   a tick, dimmer. A task that waits on another says *Blocked*, and one given to a helper names its
   owner.
2. **Waiting tasks**, in the order Claude listed them.
3. **The dots** at the bottom: the left one is the chat, the right one this page.

<img src="guide/annotated/chat-tasks-jobs.png" width="340" alt="Background jobs">

1. **Background jobs**: commands and helper agents the chat started in the background, below the
   tasks (it shows once the chat has started any). Running ones come first, then the ones that
   ended, newest first.
2. **A job**: what it is for, whether it is a command or a helper agent, and how it stands:
   *running* with the time so far, *done*, *failed* or *stopped* with how long it ran. One that
   never reported back for half a day reads *no report* (its session was probably cut off).
   Tap a helper agent's job to read its own chat (read only), as from [Helpers](#helpers); Back
   returns to this page. A command's job has nothing to open.
3. **The helper's model and effort**, a small line under a helper agent's job: what it ran on,
   such as *Sonnet 5.5 · medium*, as its own record says (else what Claude asked for). Left out
   when the bridge can't tell, and for commands.
4. **The dots**, as above.

<img src="guide/annotated/chat-tasks-empty.png" width="340" alt="No tasks yet">

1. **Task list** stays empty until Claude creates a task. Some chats never need one.
2. The dots show which page you’re on.

The bridge reads the list and the jobs from the chat's transcript, so it works for chats started
on the watch, in the Claude app and in a terminal alike. A helper agent's own chat (opened from
[Helpers](#helpers) or from its job here) has no such page. How it works: [BRIDGE.md](BRIDGE.md#what-it-serves).

### Updates: switching chats

<img src="guide/annotated/chat-updates.png" width="340" alt="A chat's updates">

You don't have to go back to Home to see that another chat has answered. Every chat has a last
page, one swipe left past its tasks (a project's chat has it as its second page, and a new chat
that has no tasks page yet has it right beside the chat). It lists the other chats that lately
replied or finished a turn, or that need you, with the newest news first, and stays current by
itself while it is open. Tap a chat to switch to it **in place of this one**: Back then goes to
where you were before this chat, not through every chat you looked at. The crown scrolls the page.

1. **Updates** lists up to eight chats from the last day by default. You can adjust the limit
   in [Display](#display). It leaves out the chat you are in. Your own chats, a project's threads
   and a project's coordinator all show.
   A coordinator with question cards waiting on you counts as needing you.
2. **A chat that needs you**, with a red dot and a bold title: it stopped on a question, a plan to
   approve, or a permission prompt. These come first, whatever the time.
3. **What it needs, and how long ago**, in red; under the title is a snippet of the question or of
   what Claude last said. For a project's thread the project's name comes before the time.
4. **The dots**: the right one is this page.

<img src="guide/annotated/chat-updates-lower.png" width="340" alt="Unread and seen updates">

1. **Unread**: a blue dot and a bold title. A chat is unread when it changed since you last had it
   open on the watch. These follow the chats that need you, newest first.
2. **A snippet**: what Claude last said in that chat, cut to two lines.
3. **Seen**: no dot, normal weight; the chats you have opened since they changed, newest first,
   after the unread ones.
4. **The dots**, as above.

Home has the same page, one swipe left of its list, with every chat's news. Back from a chat opened
there returns to it.

When anything is unread, **Mark all as read** at the end of the list clears every blue dot, in
listed chats and the rest. What needs you keeps its red dot until it is answered.

<img src="guide/annotated/project-updates.png" width="340" alt="A project chat's updates">

1. **Updates**, the same page in a project's chat.
2. **The dots**: a project's chat has two pages.

A chat appears here when a turn ends or when you need to answer a question. Open it on
your watch to mark it as read. Reading it on your computer won’t clear the unread indicator.
When you first open Updates, earlier activity counts as read.

Updates load with Home without an extra request. Conversation mode stays active while
you’re viewing the chat. For details on which chats appear, see [BRIDGE.md](BRIDGE.md#what-it-serves).

### Details and Rename

<img src="guide/annotated/details.png" width="340" alt="Chat details">

Tap a chat's title to see what it is and where it runs:

1. **Rename**: type a new name for the chat. The title changes here and in your lists.
2. **Name**: the full name, which the title at the top may cut short.
3. **Folder**: the folder the chat works in.

Scroll down for **Runs in** (the Claude app, or the bridge), **Model**, **Account**, **Started** and
**Last active**. Facts the bridge doesn't know are left out.

### Helpers

<img src="guide/annotated/helpers.png" width="340" alt="Helpers">

Open it from **Helpers** in a chat's [Model and effort](#model-and-effort) menu.

1. **A helper agent** the chat started, with its kind and when it last changed.
2. Open one to read its work (read only). The model and effort it ran on are in the cap at the
   top edge, as in a chat. A helper started in the background also has a job on the chat's
   [tasks page](#tasks-and-background-jobs), which opens the same view.

## Folders

<img src="guide/annotated/folders.png" width="340" alt="Folders">

1. **A folder** (a repository on your computer) with how many threads it has.
2. **Another folder**.

<img src="guide/annotated/folder.png" width="340" alt="A folder">

1. **New thread** starts a Claude Code session in this folder.
2. **Its threads**, newest first. Open one to continue it; you can pick it up at your desk too.
   Long-press one to archive it, as on Home.

## Tile

Press and hold the watch face, or swipe to the end of your tiles and tap **+**.
Add **Cuff Code** to see your two most recently active chats or projects and their status.

Tap a chat to open it, tap **New chat** to start one or tap the title to return to Home.
The tile uses your [weekly ring setting](#display) and [theme](#theme).

The title shows what needs attention first.

- *1 needs you* or *2 need you* means a question or plan is waiting for your response.
  This takes priority over the number of active chats.
- *3 working* means three chats or projects are busy.
- *Cuff Code* means the list is current and no chats are busy.
- *Cuff Code offline* means you’re seeing the last saved list.
- *Can't reach bridge* means there’s no connection and no saved list.
- *Set up the bridge* means you still need to [pair your watch](SETUP.md).

If there’s no list, **Open** launches the app. An empty list shows *Nothing yet*.
Before pairing, you’ll see *Open Cuff Code*.

The tile refreshes when you open it, roughly every ten minutes and after a turn ends.

## Permission requests

When Claude needs permission to run a command or edit a file, the notification shows the
tool, folder and command or filename. Commands longer than 300 characters are marked as
truncated. If your watch is locked or dimmed, you’ll see *A chat needs you* until you open it.

1. Tap **Allow** to approve the request or **Deny** to reject it. You’ll see a confirmation.
2. You can also answer on your computer or [in the chat](#answering-a-permission-prompt-in-the-chat).
   Open the chat to see any “don’t ask again” options. Your first answer counts and clears
   the notification.
3. If you leave the request unanswered, the chat shows *Waiting for permission* for up to
   eight hours.

Questions with multiple choices have their own notification. Open the chat to
[choose an answer](#answering-a-question-with-taps).

For permission alerts, install the [Cuff Code plugin](SETUP.md#8-optional-notifications-and-replies-from-the-claude-app),
turn on [Push new replies](#notifications) and allow notifications for Claude on your watch.
See [how permission prompts work](BRIDGE.md#permission-prompts).

## Conversation mode

**Press and hold Reply** to turn conversation mode on or off. The four bars beside
**Reply** light up when it’s on. You’ll hear replies aloud, then the microphone will
open so you can answer hands-free.

<img src="guide/annotated/chat-voice-off.png" width="250" alt="Reply with conversation mode off"> <img src="guide/annotated/chat-voice-on.png" width="250" alt="Reply with conversation mode on">

- **Listening to replies.** You’ll hear each paragraph as it arrives. Cuff Code skips
  code blocks, tables and Markdown formatting.
- **Taking your turn.** After playback, the microphone opens when the turn ends. If the
  last sentence ends in a question mark, Cuff Code waits about 2.5 seconds for more text,
  then lets you answer even if work continues in the background. Tap **Reply** to speak sooner.
- **If you pause.** After about 10 seconds of silence, the microphone closes. If your
  computer is still processing audio, it can stay open for up to 25 seconds. It won’t open
  unexpectedly if playback ended a while ago or you’ve touched the chat, left it or tapped
  **Reply** since then.
- **Background updates.** While the chat is open, you’ll hear progress reports and follow-ups.
  Only a question ending in a question mark opens the microphone. The same rule applies
  when you open a reply from a notification. Stopping playback or leaving the chat keeps
  the microphone closed.
- **Replaying messages.** Press and hold a message from Claude to listen from that point,
  including new text as it arrives. Tap the chat to stop.
- **Playback controls.** During playback or while paused in conversation mode, press and
  hold the chat to show the controls. **Reply** stays available. Tap outside the controls
  to hide them without stopping playback. They also disappear when playback ends or after
  about four seconds of inactivity.

  <img src="guide/annotated/chat-reading.png" width="250" alt="A chat reading a reply aloud, with the playback controls open"> <img src="guide/annotated/chat-reading-paused.png" width="250" alt="The same chat with the reading paused"> <img src="guide/annotated/project-reading.png" width="250" alt="A project's chat reading a reply aloud, with the playback controls open">

  1. **Playback controls**, left to right, under the status (*Reading* or *Paused*):
     - **Previous message**: starts the message being read again; near its start (its first three seconds
       or so), or once the reading has ended, it goes back to the message before and reads that, and on
       from there. The message before is the reply before it in the chat, also one you heard before you
       opened the chat or before your last answer (up to ten back).
     - **Pause** and **Resume** (the middle button, in the accent colour; second picture): resuming carries
       on mid-message, from the start of the sentence it paused in, so no word is lost; in a long sentence
       (a list read in one breath, say) from the part of it it had got to, not from its start. While paused the
       dimmed status reads *Paused*, and the microphone doesn't open. A pause left for ten minutes ends the
       reading.
     - **Next message**: skips the rest of the message being read (one you have already read on screen,
       say) and goes on to the next; on the last one the reading ends.

  Previous and Next also resume a paused reading. A message here is one piece of reading: a reply, or the
  new replies read together when several came at once.
- **The dial changes the volume** while a reply is read aloud or paused (in conversation mode or not): turn
  the crown or bezel clockwise for louder, anticlockwise for quieter, about one volume step per click. The
  level shows for a moment as a thin arc along the right edge, beside the crown, and fades about a second
  after the last change. It is the watch's media volume, so it sets the speaker or, with earbuds paired
  to the watch, the earbuds. When nothing is being read the dial scrolls the chat as usual. On the dimmed
  screen it doesn't change the volume: wake the screen first.

  <img src="guide/annotated/chat-reading-volume.png" width="250" alt="The reading's volume at the right edge while the dial changes it">
- **Earbuds and headset buttons** do the same without touching the watch, for any reading (in
  conversation mode or not): reading aloud is a media session, like a music app's. Play/pause (a single tap on most earbuds) pauses or resumes, next and
  previous (often a double or triple tap) skip between messages, and stop ends the reading. The watch's
  media controls show it too, as *Claude* with the message's first words. When the reading ends the
  buttons stay with Cuff Code for a minute, so Previous can still hear the last message again, then go back
  to whatever played before. They do nothing while the microphone is open for your answer.
- How long the screen stays lit is one setting for all of conversation mode, **Screen timeout**
  ([Voice settings](#voice-settings)): reading a reply, waiting for one and dictating alike. It is **System default** to start
  with: the system timeout, and everything below holds as written. Set to 15 or 30 seconds, 1 or 2
  minutes, the app keeps the screen lit that long after you last touched the screen or turned the crown,
  a reply started to be read or the microphone opened (each starts the count again), then lets it dim.
  The system timeout still applies on top, so a choice shorter than it changes nothing. Longer
  times cost battery.
- **Roll your wrist over to dim the screen.** Turn the watch face down (the screen facing the ground,
  past about 40 degrees from straight down) and hold it there for a moment (0.4 seconds): the screen
  dims at once and the Screen timeout count ends; the conversation carries on dimmed as below. Raise
  your wrist, touch the screen or turn the crown and it is back as usual. It works the same with any
  Screen timeout, System default included, and only in conversation mode, in a chat or on the
  dictation screen; the motion sensor is listened to only then, while the screen is lit. It doesn't
  dim the dictation screen while sending by itself is paused (below).
- The screen stays dim through the whole conversation (unless you chose a Screen timeout). With the watch's always-on display on, conversation
  mode never lights it: the reply is read,
  the microphone opens (with a short buzz so you know to answer without looking, only when it opens by
  itself, not when you tap Reply) and your answer is heard, all with the watch in its dimmed always-on
  state. While it waits for a reply, reads one or listens, the app shows a small status icon, which
  keeps it from going back to the watch face. Its text says which (*Waiting for the reply*, *Reading the
  reply*, *Reading paused* while you have paused it, *Listening for you* only while the microphone is open), and it goes as soon as that is over, or
  when you leave the app (a reply still awaited keeps it, with reply notifications on). With the screen
  awake and nothing going on there is none. The icon is a notification, so turning conversation mode on
  asks to allow notifications if they are not allowed yet (Android 13 and later). It turns on either way, but
  without notifications the watch may leave the chat when the screen dims, and it says so. If you say no, it
  asks again the next time you turn conversation mode on, until Android stops showing the question. While dimmed, the dictation screen is plain: the status
  and the last words in grey on black, no buttons. When a pause is about to send your answer, the
  seconds left show at the top in a thin ring that runs out, and the status reads *Sending*; text waiting to be checked reads *Touch to send*. Touch the screen or turn the crown to wake it when
  you want to see more or use the buttons. Waking it while it listens also pauses sending by itself,
  so you have time to back up or fix a word; hold Send to resume, or tap it to send. While sending by
  itself is paused, the screen stays lit with its buttons showing, since nothing would send from a
  dimmed screen, whatever the Screen timeout; it dims again once you resume or send. Without the always-on display the screen goes fully dark while you wait,
  and listening stops as it always has when the screen goes off; but when the reply arrives the
  watch lights the screen to read it. That is a notification, *Reading the reply* (channel *Wake
  for conversation replies*), that opens the chat in front; the reading and the microphone then carry on
  as above. It needs **Reply notifications** on ([Notifications](#notifications)) and, on Android
  14 and later, Cuff Code allowed to use full-screen notifications in the watch's app settings;
  without that the reply comes as an ordinary notification.
- While the watch is dimmed, a chat (a session's, and a project's coordinator chat) is plain too: black,
  with the time at the top, the chat's title under it, a grey status line and an outlined Reply, all in
  dim grey inside the edge. No list, reply text or animation. It is redrawn only when the state changes,
  and the time moves on with the watch's own once-a-minute update of its dimmed screen (no timer of
  the app's own), in the watch's 12- or 24-hour setting.
  The status is *Listening* while the microphone is open, *Reading* while a reply is read, *Paused*
  while its reading is paused,
  *Sending*, *Claude is working* (*Thread is working* for a Remote Control thread) while the turn
  runs, *Waiting for Claude* after you have sent something, *Needs your answer* when it stopped on
  a question, *Loading* while the chat is still loading, the error's own words if something went
  wrong, and *Your turn* when it is up to you. A project's chat has the same list without
  *Claude is working* and *Loading*. The chat
  carries on underneath as ever (reading, the microphone opening, the wait), only its drawing is
  swapped. A touch anywhere but Reply, or the crown, wakes the normal chat (and does nothing else: no
  reading, no dictation). Outside conversation mode a dimmed chat is the usual
  dimmed picture.

  <img src="guide/annotated/chat-dim.png" width="260" alt="A chat, dimmed in conversation mode, at your turn">
  <img src="guide/annotated/chat-dim-working.png" width="260" alt="A chat, dimmed in conversation mode, while Claude works">
  <img src="guide/annotated/chat-dim-question.png" width="260" alt="A chat, dimmed in conversation mode, with a question waiting">

  1. **Time**, at the top, as the watch shows it (12 or 24 hours).
  2. **Chat title**, on one line, cut with an ellipsis if long (a project's chat shows the project's
     name): which chat you left off on.
  3. **Status**: where the conversation is.
  4. **Reply**, drawn as a thin outline and tappable: it does what the chat's own Reply does in conversation
     mode, opening dictation (still dimmed) at once. Its touch area is at least 48 dp tall. The reply's
     words aren't shown dimmed, to save the battery: touch the screen elsewhere or turn the crown to
     brighten it and read, and the full chat is there.
  5. **The question**, only while the status is *Needs your answer* (third picture): the question
     and its options, one to a line, in the same dim grey, under the status. It is kept short: a long
     line or list is cut with an ellipsis, and where several questions wait it shows the first and how
     many more (*+1 more*; a project's chat says *3 questions* above its first). The chat's title
     gives way to it. Say the answer with Reply, or brighten the screen to tap an option.
  6. **Reading controls**, only while a reply is read aloud or paused (fourth and fifth pictures): previous,
     pause or resume, and next, as thin outlines just above Reply, each with a touch area 48 dp across. They
     do what the playback controls of the lit chat do and need no long press (nothing is covered here); the
     title and status move up to make room. A control works the moment you touch it. Most watches light
     the screen at a touch on the dimmed screen: the chat then comes back with the playback controls already
     open, so you can press again (back another message, say) without a long press. They close by
     themselves as ever.

  <img src="guide/annotated/chat-dim-reading.png" width="260" alt="A chat, dimmed in conversation mode, reading a reply aloud">
  <img src="guide/annotated/chat-dim-paused.png" width="260" alt="A chat, dimmed in conversation mode, with the reading paused">
- Reading stops when you leave the app. Back in the chat, what came in meanwhile is read.
- Each chat remembers what you've heard, even after the app or watch restarts. Open it again in
  conversation mode and the reading picks up from where it stopped, then the microphone opens. A chat you
  haven't opened in conversation mode before starts fresh, without reading its history.

### Dictation

Tap **Reply** and speak. Where your words become text is a setting, **Settings → Dictation**
([Voice settings](#voice-settings)):

- **Watch**, to start with: the watch's dictation. It needs nothing set up on the computer. (A watch updated from
  a version before this setting starts on **Computer** when the speech server is installed there, as before.)
- **Computer**: the speech server on your computer
  ([SETUP.md](SETUP.md#6-optional-dictation-on-your-computer)). The rest of this section is about it.

With **Computer**, your voice goes to your computer, where a speech model
(Whisper) turns it into text and punctuates it. With the watch on Wi-Fi it goes there directly,
without the phone; otherwise it goes through the phone (which is faster over Bluetooth than when the
two are only linked through the internet). The words appear on
the watch while you are still talking.

<img src="guide/annotated/dictation-listening.png" width="340" alt="Dictation while you speak">

1. **Level meter** along the top edge: it moves with your voice.
2. **Your words**, as they are heard. They are re-read with more care as you go, so a word may
   change a moment later. Scroll up to reread a long message.
3. **Cancel** (✕): close without sending.
4. **Backspace** (⌫): take the last word off. Keep talking and new words follow on. With
   Send after a pause on, it also makes the pause wait 10 seconds from the tap; the countdown shows
   only the last 3 of them. Nothing is sent to the computer for it, and words you say next are
   never hidden by it.
5. **Stop and edit** (✎): stop listening and check the text first ([below](#checking-before-you-send)).
6. **Send**.

<img src="guide/annotated/dictation-countdown.png" width="340" alt="Dictation counting down to send">

With **Send after a pause** on (Settings), you don't need to tap anything:

1. **Stop talking** and the message waits for the pause you set. The pause counts only once the
   computer has read everything you said: when it is busy and a few seconds behind, nothing counts
   down until it has caught up (so late words never start the countdown over), and then the whole
   pause runs. If it never catches up, the pause counts after ten seconds of quiet anyway. Nor does
   the countdown start while the text is still settling: the last words aren't final yet, or the
   computer is still re-reading them carefully. It starts once the text has settled, so what is sent
   is what you see. Talking again starts the pause over, as ever.
2. **Send counts down** its last three seconds, with a ring in the theme's colour. Tap it once for 10 more
   seconds (a second tap sends at once), or hold it to stop sending by itself for this message
   (hold again to resume). While it is held, a note under the wave says *Auto-send paused, hold ➤
to resume*.

With **Voice match** on, only your own voice counts as talking, so someone chatting nearby
doesn't hold the countdown off or end up in your message. The computer takes a moment to tell
whose voice it was, so any sound the watch hears holds the countdown for up to three seconds
meanwhile: speaking just before it runs out never loses to that wait.

After five minutes, recording stops and you can review the text, just as if you’d tapped
**Stop and edit**. Send the message or tap **More** to keep dictating.

<img src="guide/annotated/dictation-starting.png" width="340" alt="Dictation while the speech server starts">

Choosing **Computer** in Settings starts the speech server at once, so it is usually ready before you
first dictate. If it was stopped since (the computer or the bridge restarted), a dictation starts it
again, and it can take a little while to load.
Start speaking as soon as the dictation screen opens. Your watch keeps up to 30 seconds
of audio while it connects, then sends that audio first. If your computer takes a moment
to get ready, you’ll see these controls for up to 30 seconds.

1. **Spinner**: the watch is waiting for the computer.
2. **Starting speech on your computer…** (dimmed: **Getting ready**): dictation carries on by itself when it is ready.
3. **Watch**: don't wait; use the watch's dictation now (what was kept is thrown away).

If the computer still isn't ready after those 30 seconds, or the phone isn't connected or can't reach
it, nothing is offered to tap: the watch hands over to its own dictation by itself, and to
the keyboard where the watch has none. What the microphone had kept for the computer is thrown away.
**Computer** stays selected. The next time you dictate, the watch will try your computer again.

<img src="guide/annotated/dictation-failed.png" width="340" alt="Dictation that didn't work">

When the recording itself goes wrong, a plain screen says what happened (*Didn't catch that*, *The
microphone stopped*, or the error the phone reported):

1. **What happened**. If some words had already come through, you get the check screen
   ([below](#checking-before-you-send)) with a *Stopped* note instead, and **More** to carry on.
2. **Again** tries the computer once more.
3. **Watch** uses the watch's dictation instead.

#### Checking before you send

<img src="guide/annotated/dictation-review.png" width="340" alt="Checking a message before sending">

After **Stop and edit**, or when the speech can't be finished cleanly:

1. **Your message**, as the computer finally read it. Tap it to change it with the keyboard.
2. **Send** it.
3. **More**: keep talking; what you say is added to the end.
4. **Cancel**: close without sending.

#### Recording your voice

<img src="guide/annotated/dictation-enroll.png" width="340" alt="Recording a voice sample">

1. **Recording your voice for Voice match** (Settings → Voice match, the first tap; it needs the
   computer's speech server, whatever Dictation is set to): read the
   passage aloud in your normal voice, about 15 seconds.
2. **Cancel**: close without saving a sample (so does swiping the screen away).
3. **Send** saves it. Voice match turns on by itself once the sample is saved.

This screen has just Cancel and Send, side by side at the bottom.

Your computer saves a voiceprint from the sample. It never transcribes the recording or
sends it as a message. If the recording fails, you’ll see what went wrong. Tap **Again** to
retry or **Close** to leave.

- *Voice match isn't set up on your computer: its voice model is missing.* The model is downloaded the
  first time, and only the exact file is used. **Install guide** (in place of Again) opens the setup guide
  on your phone at the part that says what to do ([SETUP.md](SETUP.md#6-optional-dictation-on-your-computer)).
- *Nothing was saved: your computer didn't answer in time.*
- The speech server's reason, such as *Not enough speech*: read the whole passage aloud, then **Again**.

### Voice settings

These are the **Dictation** and **Conversation mode** sections of [Settings](#settings).

<img src="guide/annotated/settings-3.png" width="340" alt="Dictation settings">

1. **Dictation**: where your words become text, **Watch** (to start with) or **Computer**. The row
   names the one in use; a tap opens both ([below](#changing-a-setting)).
2. **Pause before new sentence**: how long a pause ends a sentence (1, 2, 3 or 5 seconds; 2 to
   start with).

The rows from **Pause before new sentence** to **Match strictness** are for dictation on the computer.

<img src="guide/annotated/settings-4.png" width="340" alt="Send after a pause and Voice match settings">

1. **Send after a pause**: how many seconds of quiet send your message by themselves (off, or 5, 8,
   10, 15, 20 or 30 seconds; off to start with).
2. **Voice match**: keeps only your voice, so people talking nearby aren't written down and don't
   hold off the pause timers. The first tap records a sample: read the text on screen aloud for
   about 15 seconds. After that a tap opens **On** (only your voice) and **Off** (every voice), and a
   long press records again. With no speech server installed on the computer, the tap says so
   ([below](#when-it-isnt-installed)).
3. **Match strictness**: how closely speech must match your voice to be kept: Strict, Normal,
   Loose or Very loose. If it misses your words, go looser; if other voices
   get through, go stricter. A short first word ("Okay") that scores just under the bar is kept
   when what you say right after it clearly is you.

<img src="guide/annotated/settings-5.png" width="340" alt="Conversation mode settings">

1. **Use computer voice**: read replies with a natural voice generated on your computer
   ([SETUP.md](SETUP.md#7-optional-a-natural-voice-from-your-computer)). On to start with. A tap opens
   **On** (the computer reads replies) and **Off** (the watch voice reads, and the computer frees its
   voice model). With no voice server installed on the computer, **On** says so and it stays off
   ([below](#when-it-isnt-installed)).
2. **Computer voice**: pick the voice, its speaking style, and the model ([below](#computer-voice)).

Just below it, **Watch voice** lists the watch's voices by number; picking one reads a line in it.

<img src="guide/annotated/settings-screen-timeout.png" width="340" alt="Screen timeout setting"> <img src="guide/annotated/choice-screen-timeout.png" width="340" alt="The answers of Screen timeout">

**Screen timeout** controls how long the screen stays on in [conversation mode](#conversation-mode).
The timer restarts when you touch the screen, turn the crown, hear a new reply or start dictating.

Choose **System default** to use your watch’s usual timeout, or select 15 seconds, 30 seconds,
1 minute or 2 minutes. The row shows your choice, for example *Stays on for 30 seconds*.
Longer timeouts use more battery. Turning your wrist away always dims the screen immediately.

#### Changing a setting

<img src="guide/annotated/choice-dictation.png" width="340" alt="Dictation options"> <img src="guide/annotated/choice-send-after-a-pause.png" width="340" alt="Send after a pause options">

Tap a setting to see its options. Opening the list keeps your current choice.

1. A tick and your theme colour mark the current option.
2. Tap another option to apply it. The tick moves and the list stays open so you can check
   your choice. Swipe right to return to the same spot in Settings.

When you choose **Computer** for dictation, you’ll see *Checking…* while Cuff Code looks
for the speech server. If it’s installed, Cuff Code starts it right away. The row shows
*Computer · starting…* until it’s ready. Choosing **Watch** takes effect immediately.

You can change **Background workers** in a chat’s Model screen and **Connection** in
Bridge setup the same way. The first time you tap **Voice match**, you’ll record a sample.
After that, tapping it opens the **On** and **Off** options.

#### When it isn't installed

<img src="guide/annotated/not-set-up-dictation.png" width="340" alt="The dictation speech server isn't installed">

If a feature needs software that’s missing from your computer, Cuff Code keeps your
current setting.

1. The message tells you what to install. **Computer** dictation and **Voice match** need
   the speech server. Computer voices need Tontaube.
2. Tap **Install guide** to open the relevant [setup instructions](SETUP.md) on your phone.
3. Tap **OK** to return to Settings.

You’ll only see this prompt in Settings. During dictation or playback, the watch automatically
uses its built-in dictation or voice if your computer is unavailable.

### Computer voice

<img src="guide/annotated/voices.png" width="340" alt="Computer voice">

1. **Model**: *Natural* (on the graphics card, every voice and style), *Natural (CPU)* (the same
   voices and styles on the processor, leaving the graphics card free; only about as fast as speech,
   so long readings may pause) or *Flash* (on the processor, one voice, ready in about ten seconds).
   Below are the **Speaking style** and the **Voice**; a tap reads a sample.

How much speech the computer makes before it starts sending, and how much sound the watch collects
before it plays, are set on the bridge's setup page, not on the watch: more gives fewer pauses
mid-reading and a later start ([settings](BRIDGE.md#settings), `CUFF_TTS_*`). Setting up the
voices: [SETUP.md](SETUP.md#7-optional-a-natural-voice-from-your-computer).

## Settings

Open **Settings** at the bottom of the home screen. It is split into sections: Display (with Theme),
Dictation, Conversation mode, Notifications, Chats and projects, Background workers, Bridge and About.
Each row shows the current setting. Tap it to [see your options](#changing-a-setting).

### Display

<img src="guide/annotated/settings-1.png" width="340" alt="Settings: Display">

1. **Theme**: the colour scheme, named in the row ([Theme](#theme)).
2. **Weekly usage ring** lets you choose which account to follow outside chats and on the tile.
   **Automatic** follows the Claude desktop account. **Off** hides the weekly ring everywhere.
3. **Context ring**: on or off, in chats.

<img src="guide/annotated/settings-2.png" width="340" alt="Settings: text width and ring updates">

1. **Chat text width**: Wide, Medium, Narrow or Narrowest.
2. **Ring updates**: how often the watch asks for the rings' figures by itself, every 5, 15, 30 or
   60 minutes. While you chat, the replies bring the figures with them, so the rings follow along
   and nothing more is asked; this setting is for the rest, such as a chat sitting idle.

<img src="guide/annotated/weekly-account.png" width="340" alt="Weekly ring set to ChatGPT"> <img src="guide/annotated/history-settings.png" width="340" alt="Separate limits for Home sessions and Updates">

The weekly ring picker shows each signed-in account and its weekly usage when available.
If the selected account is unavailable, the ring stays hidden until its usage returns.
Choosing an account here leaves your new chat preferences alone. An open chat or the new
chat account picker still shows its own account’s usage.

- **Home sessions** shows up to 5, 10, 15, 20, 30 or 40 chats under **Your sessions**.
  Projects and folders stay available.
- **Updates** shows up to 3, 5, 8 or 10 chats on the swipe page, including the one on Home.
  Chats that need your attention come first. A chat’s own page omits that chat, so you may
  see fewer than 10 entries.

These choices change only the lists on your watch. They leave chat history and reply
notifications alone.

### Theme

<img src="guide/annotated/themes.png" width="340" alt="Theme picker"> <img src="guide/annotated/themes-2.png" width="340" alt="Theme picker, scrolled to the end">

1. **Clay**: clay orange on dark warm brown. The one you start with. The usage rings warn in gold at
   75% and turn crimson at 90% here, since the usual amber and red sit too near the orange.
2. **Indigo**: soft indigo on deep navy.
3. **Amber**: warm golden amber on charcoal. The usage rings warn in rose at 75% here, since amber is
   already the accent.
4. **Mint**: fresh mint green on graphite.
5. **Rose**: soft pink on deep plum. The usage rings warn in gold at 75% and turn orange-red at 90%
   here, since the usual amber and red sit too near the pink.
6. **Mono**: off-white on graphite, in greys only. The usage rings keep their usual amber and red, which
   stand out against it.

Scroll down to see the remaining themes in the second screenshot.

Tap a colour scheme to apply it across the app. The tile updates a moment later.
All six themes use a black background to save power on OLED screens and dark text
on light buttons. Your watch remembers your choice.

Here’s the same chat in all six themes.

<img src="guide/annotated/theme-clay.png" width="250" alt="A chat in Clay"> <img src="guide/annotated/theme-indigo.png" width="250" alt="A chat in Indigo"> <img src="guide/annotated/theme-amber.png" width="250" alt="A chat in Amber">

<img src="guide/annotated/theme-mint.png" width="250" alt="A chat in Mint"> <img src="guide/annotated/theme-rose.png" width="250" alt="A chat in Rose"> <img src="guide/annotated/theme-mono.png" width="250" alt="A chat in Mono">

### Dictation and Conversation mode

These two sections are explained under [Voice settings](#voice-settings).

### Notifications

<img src="guide/annotated/settings-6.png" width="340" alt="Settings: notifications">

1. Turn on **Reply notifications** to get an alert when Claude, Codex or Antigravity answers a message
   you sent from your watch or asks a question while the chat is closed. Tap the alert to open
   the chat. In conversation mode, you’ll also hear the reply. Alerts are off by default.

<img src="guide/annotated/settings-7.png" width="340" alt="Settings: push and backup check">

1. **Push new replies** is on by default. It covers replies from any chat, questions,
   plans awaiting approval, coordinator cards and [permission requests](#permission-requests).
2. **Backup check** lets your phone check for missed updates every 5, 15, 30 or 60 minutes.
   The default is 15 minutes. Choose **Never** to turn it off.

While your watch is locked or dimmed, you’ll see *A chat replied* or *A chat needs you*.
Open the notification to see the chat name, command or reply.

In your watch’s notification settings, you can turn off any of four Cuff Code categories.
*Claude's replies* covers replies and *Permission requests* vibrates when you need to decide.
*Wake for conversation replies* wakes the watch in [conversation mode](#conversation-mode).
*Conversation mode in progress* is a silent notification that stays visible while the app
waits, reads aloud or listens.

### Chats and projects

<img src="guide/annotated/settings-8.png" width="340" alt="Settings: chats and projects">

1. **Archived chats**: the chats you archived on the watch or in the Claude desktop app ([below](#archived-chats)).
2. **Haiku relay fallback**: off (to start with), project chats are read with the computer's own
   login only, which costs nothing. On, Haiku can step in when that fails.

<a id="archived-chats"></a>

<img src="guide/annotated/archived.png" width="340" alt="Archived chats">

1. Tap an archived chat to restore it. Archiving or restoring a chat here only changes what
   you see on your watch. Chats you archive in Claude desktop also appear in this list.
   Folder counts exclude archived chats.

### Background workers

Use **Background workers** to limit how many helpers Claude can run and which models
they can use. The limits apply to sessions the bridge runs and, through the Cuff Code
plugin, to sessions in the Claude app and terminal. Claude Projects set their own limits.

To change the limits for one chat, open its **Model** screen. Tap **Use default** to
restore your settings.

- **At once** sets the number of helpers each chat can run at a time. The default is three.
  Once a chat reaches its limit, a helper must finish before another can start.
- **Strongest model** and **Highest effort** cap the model and effort Claude selects for
  each helper. The defaults are Sonnet and high. You can ask Claude for a stronger helper
  for a specific task.

<img src="guide/annotated/settings-9.png" width="340" alt="Settings: background workers">

1. **At once**: 1, 2, 3, 4 or 6 helpers.
2. **Strongest model**: Haiku, Sonnet, Opus or Fable.

<img src="guide/annotated/settings-10.png" width="340" alt="Settings: highest effort">

1. **Highest effort**: low, medium, high, xhigh or max.

### Bridge

<img src="guide/annotated/settings-11.png" width="340" alt="Settings: bridge">

1. **Accounts**: the claude.ai accounts the bridge is signed in to ([below](#accounts)).
2. **Bridge setup**: how the watch reaches your computer ([below](#bridge-setup)).

### Accounts

<img src="guide/annotated/accounts.png" width="340" alt="Accounts">

1. **The account the Claude app uses**, highlighted, with its weekly usage and, on a plan with a
   separate Fable limit, the **Fable** figure (*42% week · Fable 12%*). Tap a row to open the account.
2. **Another account**, with the same short summary. Where the bridge can't read an account's
   usage, the row shows its email instead.

Each row is a short summary, so it is never cut off; everything else is on the account's own screen.
Add or remove accounts on the computer, on the bridge's setup page
([SETUP.md](SETUP.md#9-optional-a-second-claudeai-account)).

#### Account

<img src="guide/annotated/account.png" width="340" alt="Account">

1. **Email**: the login this account is signed in with.
2. **Claude app**: whether the Claude app uses this account (*Uses this account*) or another one.
   [Display](#display) controls which account the weekly ring follows outside chats.

Scroll down for the usage windows:

<img src="guide/annotated/account-lower.png" width="340" alt="Account: usage">

1. **Week**: usage of the week and when it resets. A reset today shows just the time (*14:41*),
   a later one the day too (*Fri 12:41*).
2. **5-hour window**: usage of the five-hour window and its reset, on a plan that has one; left out
   otherwise.
3. **Fable only, week**: the Fable models' own weekly limit and its reset, on a plan that has one;
   left out otherwise.

Below these, **Checked** says how long ago the bridge read the figures. Once a window's reset time has
passed, the figure shows 0% (the window has started again) without its reset time. The screen
updates by itself when the bridge has new figures; it asks for nothing on a timer.

### Bridge setup

<img src="guide/annotated/bridge-setup.png" width="340" alt="Bridge setup">

1. **Paired with** shows the bridge address. If you see *Not paired*, pair your watch.
   You’ll also need to pair again if you set up Cuff Code before it used HTTPS.
2. On your phone, [scan the pairing code](SETUP.md#pair-the-watch-no-adb) from the bridge
   setup page. The setup screen closes once your watch receives the address, token and key fingerprint.
3. Tap **Connection**. Choose **Through phone** to use your phone’s network or
   **Watch Wi-Fi / LTE** to connect directly. Tap **Done**.

If you [pair with adb](SETUP.md#pair-with-adb-instead), check the address and the first
12 characters of the key fingerprint on your watch against **Checks** on your computer.
Tap **Pair** only if you started pairing and both match. Otherwise, tap **Cancel**.

### About

<img src="guide/annotated/settings-12.png" width="340" alt="Settings: about">

For best results, use the same version of Cuff Code on all three devices.

1. **Watch app** shows the installed version.
2. **Phone app** shows the last version your phone reported. *Not known yet* means
   the bridge hasn’t received a version since the update.
3. **Bridge** shows the version and flags release candidates and Git checkouts.
   *Not reachable* means your watch couldn’t connect.

The phone app lists the same under **Versions**, and the bridge's setup page too. Below them,
**Licences**: the open-source libraries the watch app is built from, each with its licence, as
a plain scrolling list. The phone app has the same list.

## Updating the pictures

The pictures are drawn from the app's own screens by
[GuideScreens.kt](../app/src/test/java/dev/cuffcode/GuideScreens.kt), which runs them on the PC
(Robolectric and Roborazzi) against a pretend bridge with made-up chats, so no watch is needed and
none of your own chats appear.
[DictationScreens.kt](../app/src/test/java/dev/cuffcode/DictationScreens.kt) does the same for
the dictation screen, standing in for the phone and the microphone. After changing a screen:

```powershell
.\gradlew.bat :app:recordRoborazziDebug
python docs\guide\annotate.py
```

The first command writes `docs/guide/screens`; the second (it needs Pillow) adds the numbered
markers and writes `docs/guide/annotated`. Where the markers point is set in
[annotate.py](guide/annotate.py), one point per numbered item in the lists above, in order; look at
each picture after re-running it to check that every marker lands on what its item describes. The
same test is a quick way to look at any screen without the
watch: add a line to it that opens the screen you want.
