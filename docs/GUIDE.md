# Cuff Code user guide

<img src="guide/icon.svg" width="96" alt="The Cuff Code icon: a watch with a speech bubble on its screen">

A tour of the watch app, screen by screen. The numbers on each picture match the list under it.
Setup is in [SETUP.md](SETUP.md); how each part works behind the scenes is in
[ARCHITECTURE.md](ARCHITECTURE.md).

**Opening the app:** this icon is Cuff Code, in the watch's list of apps and on the phone.

The pictures are the app's real screens, drawn on a PC with made-up chats (see
[Updating the pictures](#updating-the-pictures)).

**Getting around:** tap a row to open it, swipe right to go back, and swipe up and down to
scroll. A long press does something extra where this guide says so. In a chat, swipe left for its
[tasks and background jobs](#tasks-and-background-jobs), and once more for the
[updates](#updates-switching-chats) of your other chats. On Home, the updates are one swipe left.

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

1. **New chat**: choose a provider and start a conversation ([New chat](#new-chat)).
2. **Projects**: your Claude Projects, newest first, with how many threads they have and whether
   any are working. Threads whose project the bridge can't tell sit together in a row called *Other
   project threads*, which opens as a plain list of threads, with no coordinator chat.
3. **Weekly usage ring**: how much of your plan's weekly limit is used, clockwise from 12
   o'clock. It turns amber at 75% and red at 90% (rose and red in the Amber [theme](#theme), where amber is the
   accent; gold and orange-red in Rose; gold and crimson in Clay), with a dot every 5%. Here it is the account the
   Claude app is signed in to; inside a chat it is that chat's own account
   ([Accounts](#accounts)).

<img src="guide/annotated/home-lower.png" width="340" alt="Home screen, further down">

1. **Your sessions**: your Claude desktop and terminal sessions by title, with their helpers and
   when they last changed. *Working…* means Claude is busy in it; *Waiting for permission* that it is
   blocked on a permission prompt ([in the chat](#answering-a-permission-prompt-in-the-chat)); *Paused* means it belongs to a
   claude.ai account the Claude app isn't signed in to, so it can't answer until you switch the app
   to that account. That is only a project's thread, or a chat of an account the bridge isn't signed in to
   either: any other chat the bridge answers itself, on the chat's own account. Long-press one to archive it.
2. **Another session**: open any of them to read and reply.
3. **Quick chats**: questions not tied to a folder. Below them are **Folders** and **Settings**.

Swipe left for the [updates](#updates-switching-chats) of all your chats; the two dots at the bottom
say which page is showing. Swipe right to come back to the list.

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

<img src="guide/screens/new-anthropic-chat.png" width="260" alt="Anthropic account and chat options"> <img src="guide/screens/new-codex-chat.png" width="260" alt="OpenAI account and Codex button">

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

The answer is the same as the notification's: whichever you answer first, in the chat, on the
notification or at the computer, counts, and the prompt leaves the other two. The chat says *Allowed ·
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

1. **Model badge**, as above.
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

[Codex conversations](OPENAI.md#tasks-and-background-work) use this page too. They show the goal, any shared plan steps, commands and helper agents. During a watch-started turn, **Queue** adds a follow-up. Stopping also clears the queue.

<img src="guide/annotated/chat-tasks.png" width="340" alt="A chat's tasks">

Swipe left (the finger moves from right to left) on a chat to open the page beside it. It shows
what Claude is working through, and stays current by itself while it is open. Swipe right to come back to the chat; one more swipe right goes back a screen, as ever.
The crown scrolls whichever page is showing. The page is made of sections, **Tasks** first.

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

1. **No tasks yet**: shown when the chat has no task list. Not every chat makes one.
2. **The dots**, as above.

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

1. **Updates**: the page's title. It lists up to eight chats, from the last day, and leaves out the
   chat you are in. Your own chats, a project's threads and a project's coordinator all show.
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

A chat at work is not listed: it shows when its turn ends (unless it stops to ask you
something). A chat is "seen" from the moment you open it on the watch; one you have only read at
the computer still shows as unread (and what changed before the app first got this page counts as seen). Updates come with the home list, so they cost nothing extra,
and conversation mode goes on as usual while the chat page is in front. How the bridge picks them:
[BRIDGE.md](BRIDGE.md#what-it-serves).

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

Add the **Cuff Code** tile from the watch face (long-press it, or swipe to the end of your tiles and
tap +). It shows the two most recently active chats or projects, each with a line like the lists'
(*Working…*, *Needs your answer*, or when it last changed), the weekly ring, and a **New chat**
button. Tap a chat to open it, or the title at the top to open the app on Home, whatever screen you
left it on. The weekly ring on the tile follows the **Weekly usage ring** setting
([Display](#display)), and its colours follow the [Theme](#theme).

The title is also the tile's status (kept short so that it fits):

- *1 needs you* (or *2 need you*): a chat or project has stopped on a question or a plan
  for you. This comes before working.
- *3 working*: how many chats and projects are busy.
- *Cuff Code*: nothing is working and the list is fresh.
- *Cuff Code offline*: the bridge couldn't be reached, so the list is the one the watch saved last.
- *Can't reach bridge*: no list has been saved either.
- *Set up the bridge*: the watch isn't paired yet ([SETUP.md](SETUP.md)).

With no list the button reads **Open** instead of New chat and just opens the app. With a list that
has no chats in it the tile says *Nothing yet* (*Open Cuff Code* before pairing).

The tile asks the bridge when it is shown, and the watch refreshes it about every ten minutes and
after a turn ends.

## Permission requests

When a session on your computer is about to ask for permission (to run a command or edit a file),
the watch shows a notification titled "Allow" and the tool and folder, with the command or file
name under it (a long command is cut at 300 characters, and says so). On a locked or dimmed watch it
only says *A chat needs you*: the command stays hidden until you open the notification.

1. **Allow** lets it go ahead; **Deny** refuses it ("Denied from the watch."). A short message on
   the watch confirms.
2. The same prompt waits on the computer, and in its chat on the watch, where it can be answered too,
   with the "don't ask again" choices the prompt offers as well
   ([Answering a permission prompt in the chat](#answering-a-permission-prompt-in-the-chat)).
   Whichever you answer first counts, and the notification leaves the watch however it was answered.
3. Left alone, nothing changes: the computer keeps asking, for up to 8 hours, and the chat says
   *Waiting for permission*.

A question Claude asks with options is not a permission request: there is no Allow for it, as that
would skip the question. It comes as a question notification, and you answer it
[in the chat](#answering-a-question-with-taps).

It needs the `cuff-code` plugin ([SETUP.md](SETUP.md#8-optional-notifications-and-replies-from-the-claude-app)),
**Push new replies** on ([Notifications](#notifications)) and notifications allowed for Claude on
the watch. How it works: [BRIDGE.md](BRIDGE.md#permission-prompts).

## Conversation mode

Conversation mode lets you talk with Claude hands-free: it reads replies aloud and opens the microphone
by itself for your answer, so the conversation flows back and forth like a talk. Switch it with a long
press on **Reply**. The four small bars beside its label show whether it is on: dim when conversation mode
is off, full strength when it is on.

<img src="guide/annotated/chat-voice-off.png" width="250" alt="Reply with conversation mode off"> <img src="guide/annotated/chat-voice-on.png" width="250" alt="Reply with conversation mode on">

- The reply to what you send is read as it arrives, paragraph by paragraph, without code blocks,
  tables or Markdown marks.
- When the reading is done, the microphone opens for your answer, promptly: as soon as the turn is
  reported done, or, when the reply asks you something (its last sentence ends in a question mark),
  after a short pause of about 2.5 seconds to be sure Claude isn't still adding text, even while
  background work keeps the turn open. This holds however long Claude took, but never late: if the
  reading ended long ago, or you have touched the chat, left it or tapped Reply since, the microphone
  stays shut. Tap Reply to speak sooner. If you say nothing, it closes after about 10 seconds; it
  holds on a little longer while the computer is still catching up with sound it has heard, but
  never past 25 seconds.
- When Claude speaks up on its own (a background helper finished and it reports, or it answers while
  its helpers still run) and you are in the chat, the reply is read too, and the microphone opens
  afterwards only if the reply asks you something: its last sentence ends in a question mark. A status
  line or an acknowledgement is just read. This happens only with the app in front and conversation mode on;
  if you tap to stop the reading, or the reply came while you were away, the microphone stays shut.
  A reply you open from a notification is read and treated the same way.
- Long-press one of Claude's messages to hear the chat from there, including what Claude adds while
  it works; tap the chat to stop.
- **Playback controls.** In conversation mode, while a reply is read aloud or paused, long-press the chat
  to open the playback controls over it: previous, pause or resume, and next. Nothing shows until you do,
  so the chat looks as ever while it reads. They close by themselves about four seconds after you opened
  them or last pressed one, when the reading ends, or when you tap outside the buttons; that tap only
  closes them (the reading goes on, and nothing under it opens). Reply stays at the bottom and works as
  usual. While nothing is read, a long press hears the chat from there as above; outside conversation
  mode it always does.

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

A message can be up to 5 minutes long: then the recording stops, as if you had tapped **Stop and
edit**, and you check the text and send it, or tap **More** to go on.

<img src="guide/annotated/dictation-starting.png" width="340" alt="Dictation while the speech server starts">

Choosing **Computer** in Settings starts the speech server at once, so it is usually ready before you
first dictate. If it was stopped since (the computer or the bridge restarted), a dictation starts it
again, and it can take a little while to load.
The microphone opens as soon as the screen does, without waiting for the computer: what you say
while it is checked and the connection is made is kept, up to 30 seconds of it, and goes in first, so the
first words are never lost. If the computer isn't ready, the screen waits for it, up to 30 seconds:

1. **Spinner**: the watch is waiting for the computer.
2. **Starting speech on your computer…** (dimmed: **Getting ready**): dictation carries on by itself when it is ready.
3. **Watch**: don't wait; use the watch's dictation now (what was kept is thrown away).

If the computer still isn't ready after those 30 seconds, or the phone isn't connected or can't reach
it, nothing is offered to tap: the watch hands over to its own dictation by itself, and to
the keyboard where the watch has none. What the microphone had kept for the computer is thrown away.
The setting stays on **Computer**: the next dictation tries the computer again.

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

The recording is sent to the computer marked as a voice sample, so it is only ever saved as your
voiceprint: it is never written down as text or sent as a message. If it isn't saved, the screen says
why, with **Again** to record once more and **Close** to leave:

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

Under it, **Screen timeout**: how long conversation mode keeps the screen lit after a touch, a turn of the
crown, a reply starting to be read or the microphone opening, on every screen of the conversation
(reading, waiting, dictating). **System default** to start with: the app holds nothing and the system
timeout applies, as before. Or 15 seconds, 30 seconds, 1 minute or 2 minutes (the row reads, say, *Lit for
30 seconds*); longer costs battery. Rolling your wrist over dims the screen at once whatever this is
([Conversation mode](#conversation-mode)).

#### Changing a setting

<img src="guide/annotated/choice-dictation.png" width="340" alt="The answers of the Dictation setting"> <img src="guide/annotated/choice-send-after-a-pause.png" width="340" alt="The answers of Send after a pause">

No setting changes when you tap its row. The row names what is in use, and a tap opens a screen with
every answer, some with a line saying what it does. Here, **Dictation** and **Send after a pause**:

1. **The answer in use**, in the theme's colour with a tick. Tap it to keep it.
2. **Another answer**. Tap it to change the setting: the tick moves to it and the screen stays, so
   you can see what is now in use. Swipe back and Settings is where you left it, not at its top. A
   longer list scrolls.

For **Dictation**, **Computer** first asks your computer whether the speech server is installed
(*Checking…*). If it is, the watch starts it there and then, so your first dictation doesn't wait, and
the row reads *Computer · starting…* until it is ready. **Watch** switches back at once.

Every setting works this way, the Background workers rows on a chat's Model screen and **Connection**
on the Bridge setup screen included. (**Voice match** records your voice on its first tap, and opens
**On** and **Off** after that.)

#### When it isn't installed

<img src="guide/annotated/not-set-up-dictation.png" width="340" alt="The dictation speech server isn't installed">

When the answer you pick needs something that isn't installed on your computer, the setting stays as
it was and the watch says what is missing:

1. **What is missing**: the dictation speech server (for **Dictation → Computer** and for **Voice
   match**), or the computer voice server (for **Use computer voice → On**, and for **Computer
   voice**).
2. **Install guide** opens the install steps for it ([SETUP.md](SETUP.md)) in your phone's browser.
3. **OK** goes back to Settings.

This only shows in Settings. A dictation or a reply read aloud never stops for it: when the computer
can't do it, the watch's dictation and the watch voice are used, with nothing to tap.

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
A row names what is in use; a tap opens its answers on a screen of their own
([Changing a setting](#changing-a-setting)).

### Display

<img src="guide/annotated/settings-1.png" width="340" alt="Settings: Display">

1. **Theme**: the colour scheme, named in the row ([Theme](#theme)).
2. **Weekly usage ring**: on or off, in the app and on the tile.
3. **Context ring**: on or off, in chats.

<img src="guide/annotated/settings-2.png" width="340" alt="Settings: text width and ring updates">

1. **Chat text width**: Wide, Medium, Narrow or Narrowest.
2. **Ring updates**: how often the watch asks for the rings' figures by itself, every 5, 15, 30 or
   60 minutes. While you chat, the replies bring the figures with them, so the rings follow along
   and nothing more is asked; this setting is for the rest, such as a chat sitting idle.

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

The picker scrolls: the second picture is its end.

A tap picks a scheme, and the whole app takes it at once: buttons, highlights, chat bubbles, the
usage rings, the voice screens, and the [tile](#tile) (which redraws a moment later). The background
stays black in all six, which saves power on an OLED watch, and the text on a coloured button is
dark, since the colours are light. The choice is kept on the watch. The same chat in each scheme:

<img src="guide/annotated/theme-clay.png" width="250" alt="A chat in Clay"> <img src="guide/annotated/theme-indigo.png" width="250" alt="A chat in Indigo"> <img src="guide/annotated/theme-amber.png" width="250" alt="A chat in Amber">

<img src="guide/annotated/theme-mint.png" width="250" alt="A chat in Mint"> <img src="guide/annotated/theme-rose.png" width="250" alt="A chat in Rose"> <img src="guide/annotated/theme-mono.png" width="250" alt="A chat in Mono">

### Dictation and Conversation mode

These two sections are explained under [Voice settings](#voice-settings).

### Notifications

<img src="guide/annotated/settings-6.png" width="340" alt="Settings: notifications">

1. **Reply notifications**: a notification when Claude or Codex answers something you sent from the
   watch, or stops to ask you a question, and that chat isn't open. Tapping it opens the chat (and reads it in conversation mode).
   Off to start with.

<img src="guide/annotated/settings-7.png" width="340" alt="Settings: push and backup check">

1. **Push new replies** (on to start with): notifications for replies you didn't just ask for, from any chat, and for
   questions: a session that stopped to ask you something or has a plan for you to approve, and a
   coordinator's new question cards. It
   also carries [permission requests](#permission-requests).
2. **Backup check**: how often the phone asks the bridge for what a paused push missed (never, or
   every 5, 15, 30 or 60 minutes; 15 to start with).

What a notification shows depends on who might see the watch. The commands, replies and chat names
are kept off a locked or dimmed watch: it shows only *A chat replied* or *A chat needs you* until
you open the notification. Android sorts them into four kinds under Cuff Code, each of which can
be switched off in the watch's notification settings: *Claude's replies*, *Permission requests*
(which vibrates), *Wake for conversation replies* ([Conversation mode](#conversation-mode)) and *Conversation mode in progress*, a
quiet ongoing one that shows while conversation mode waits for a reply, reads one or listens.

### Chats and projects

<img src="guide/annotated/settings-8.png" width="340" alt="Settings: chats and projects">

1. **Archived chats**: the chats you archived on the watch or in the Claude desktop app ([below](#archived-chats)).
2. **Haiku relay fallback**: off (to start with), project chats are read with the computer's own
   login only, which costs nothing. On, Haiku can step in when that fails.

<a id="archived-chats"></a>

<img src="guide/annotated/archived.png" width="340" alt="Archived chats">

1. **An archived chat**: tap to bring it back. Archiving a chat on the watch only hides it there; the
   Claude app's archive isn't changed. A chat archived in the Claude desktop app is put here by itself, and bringing
   it back here doesn't change it there. The number on a folder doesn't count archived chats.

### Background workers

**Background workers** limits the helper agents Claude starts, so long jobs don't turn into an
expensive swarm. It holds in every Claude session on your computer: chats the bridge runs, and,
through the cuff-code plugin, the Claude app and terminals. Claude Project threads are the
exception: a project sets its own rules for helpers, so these limits leave them alone. A chat's
Model screen has the same rows, to give that chat limits of its own (**Use default** goes back).
Claude still picks each worker's model and effort to fit the job, within these:

- **At once**: how many helpers each chat may have running at the same time (3 by default; every chat counts its own, from what its transcript shows still at work). One more is refused until one ends.
- **Strongest model** and **Highest effort**: a worker asking for more is lowered to these (Sonnet
  at high by default). Ask Claude in the chat for a stronger worker and it can go past them for that one.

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
   (The weekly ring shows the Claude app's account when no chat is open.)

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

1. **Paired with**: the bridge the watch uses. Nothing here is typed: the address, the token and
   the pin of the bridge's https key come only from pairing. Before the watch is paired this reads
   *Not paired*; a watch paired before the bridge used https reads so too, and says to pair again.
2. How to pair, or pair again: scan the code on the bridge's setup page with the phone app
   ([SETUP.md](SETUP.md#pair-the-watch-no-adb)). Before the watch is paired, this screen leaves by
   itself once the phone has sent the address, token and pin.
3. **Connection**: *Through phone* (the phone makes the watch's requests, however it reaches the
   computer) or *Watch Wi-Fi / LTE* (the watch reaches the computer itself); a tap opens both. Tap
   **Done** below when finished.

If you pair with an adb command instead of the phone app
([SETUP.md](SETUP.md#pair-with-adb-instead)), the watch first asks **Pair?** with the address it
would use and **Key** with the first 12 characters of the pin of the bridge's key (never the token).
Check that the key matches the one under **Checks** on the bridge's setup page, then tap **Pair** to
save it, or **Cancel**. The command carries the bridge's pairing link, as the setup page and
`pair.ps1` give it.

### About

<img src="guide/annotated/settings-12.png" width="340" alt="Settings: about">

The version of each part of Cuff Code; the three work best at the same version.

1. **Watch app**: this app's own version.
2. **Phone app**: the phone app's, as it last said it to the bridge. *Not known yet* means the
   bridge has not heard from it since it was updated.
3. **Bridge**: the bridge's, which also says when it is a release candidate or runs from a git
   checkout. *Not reachable* when the watch could not ask.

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
