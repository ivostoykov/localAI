# localAI

### Use local AI within the browser

![alt text](media/localAI.png)

- [Usage](#usage)
- [The Panel](#the-panel)
    - [Ribbon](#ribbon)
        - [Menu](#menu)
        - [Session](#session)
- [System Instructions](#system-instructions)
    - [Other](#other)
    - [User Input (Prompt Area)](#user-input-prompt-area)
        - [Speech Recognition](#speech-recognition)
        - [Attach file](#attach-file)
        - [Commands](#commands)
            - [Command Hints](#command-hints)
            - [System commands](#system-commands)
            - [Custom Commends](#custom-commands)
- [Options](#options)
    - [End Points](#end-points)
        - [Models](#models)
- [Troubleshoot](#troubleshoot)
    - [Ollama](#ollama)
        - [403 Error](#403-error)

---

# Usage

Click the extension's icon in the browser toolbar to open the panel on the current page. To have an icon on every page as well, tick **Show embedded button** in [Options](#options) and save. It is off by default, sits in the bottom-right corner and responds to the mouse.

![Main Icon](media/main_icon.gif)

Hover the top of the head on the bottom right corner with the mouse and the head will come out:

![Hidden head](media/hidden_head.png)

The red cross near the ear allows temporarily hiding the head—only for the current tab and until it is reloaded.

![Temporary close](media/red_cross.png)

# The panel

Click the icon to open the main UI.

The panel runs inside an extension frame that keeps chat history and prompt keystrokes separate from the host page. Closing the panel clears its rendered history. Reopening it restores the saved session. Clicking inside the panel can dismiss an open menu while keeping the panel open. Clicking the page dismisses the menu and also closes the panel if the panel is not pinned.

If a page removes or hides the panel, Local AI tries to recreate it and restores your unsent prompt. Repeated removals delay retries. A `!` on the toolbar icon means automatic retries have stopped. Click the toolbar icon to reopen the panel.

In Chrome, Enter, the microphone and Delete All are blocked while something covers the panel. The warning brings the panel back to the front and logs the likely covering elements in the browser console; try the action again. Firefox lacks the visibility detection needed for that check.

<img src="media/UI.gif" height="600" />



# AI response actions

When there are more messages below, select the down arrow beside a long message to jump to the end of the conversation and follow new text as it streams. If the start of a long message is above the visible area, select its up arrow to jump to the start and pause automatic scrolling.

While a reply is streaming, click `Abort (Esc)` or press Esc with focus inside the sidebar to stop it. If suggestions are open, the first press closes them. Press Esc again to stop the reply.

<img src="media/abort_esc.png" height="500px" alt="Abort (Esc) while a reply streams"/>

If Ollama reports an error in the middle of a reply, the sidebar shows the error. The partial text stays on screen but is not saved in the session.

Hover over an AI reply or focus it with Tab to show its actions. `Copy` copies the rendered text. `Copy as Markdown` copies the reply's original Markdown, including headings, lists, tables and code fences, without the model's thinking block. It works for new replies and for replies restored from session history, with debug logging on or off. For an aborted reply it copies the part received so far. If no Markdown source is available, for example a reply that contained only thinking, a warning is shown and the clipboard is left unchanged.

After the third successful reply in a session, a card titled “Finding LocalAI useful?” appears below that reply with links to rate the extension, star the GitHub repository and open example scripts. Selecting **×** hides the card and suppresses it for seven days; selecting the rating or star link suppresses it permanently. The example scripts link only opens the repository and leaves the card and preference unchanged. The card is not saved in history and does not return when a conversation is restored.

![The card below the third reply](media/feedback_card.png)

# User prompts in chat history

User prompts are rendered as Markdown in the chat history, both when submitted and when a session is restored. `Edit` puts the original prompt text back into the prompt area and removes that prompt, its reply and every later turn from the session. `Add this prompt as User Command` keeps the original Markdown notation. Edit is not available while a reply is streaming.

# AI response parser

Chat messages support clickable HTTP, HTTPS and mailto links. Relative links and destinations with other schemes are displayed as text. To make a bare web address clickable after an equals sign, separate it with a space or use a Markdown link.

A new Markdown parser is included for an improved experience. It is available as an independent open-source project on GitHub: [solomd2html](https://github.com/ivostoykov/solomd2html). Please use the parser's [Issues section](https://github.com/ivostoykov/solomd2html/issues) for bug reports and suggestions related to the AI output format.

<img src="media/ai_reply.png" height="600" />


## Ribbon
![alt text](media/ribbon.png)

The ribbon at the top gives some quick access options:
From left to right there are:

### Menu
Click to toggle the menu

<img src="src/img/cog.svg" height="48" alt="Menu"/>

![Submenus](media/menu.png)

* Create a new prompt and save it for future use.
* Show a list of predefined and saved prompts.
* Show a list of the available system commands.
* Start or delete the current session and open the script run log.
* Open the extension's options in a new tab or its help page.

#### Changing [Ollama](https://ollama.com/) model

Switch the model by hovering over or clicking the current model name at the top of the [Ribbon](#ribbon). The model you're using is highlighted in the list.

![Model list](media/modelslist.png)

When you hover over the [Ribbon](#ribbon), you'll see the extension's version number pop up.

![version](media/version.png)

### Session
The active session's title sits at the bottom centre of the ribbon, between `+` and `♻`. The two characters use the same font and colour as the title and darken on hover. `+` starts a new session. Clicking the title opens the sessions dialog; type `/session` in the prompt to open it too. Every saved session is listed by last use, newest first, with its state — `current` for this tab's session, `open` for a session bound to another open tab (dimmed rows are `closed`) — and a second line with the domain and page title of its last page when known. Each row has `rename`, `load` and `delete` buttons; clicking the title or `load` loads the session and closes the dialog, and a failed load keeps the dialog and the current session. `delete all` asks for confirmation with `Delete` / `Cancel` before anything is deleted; cancelling deletes nothing, and a successful delete-all closes the dialog — a failed one keeps it open with the confirmation strip hidden. `close`, `Escape` or a click outside dismisses the dialog, and with no saved sessions it says so. Renaming saves with `Enter` and cancels with `Escape`; deleting the current session unbinds the tab.

The `♻` button deletes the current session after an inline `Delete? ✓ ✗` confirmation: `✓` deletes it and starts a new session, while `✗`, `Escape` or a click elsewhere cancels. Until the session has a stored record the `♻` button is dimmed with the tooltip `No session to delete`. A long title is shortened with an ellipsis and the full title is available in its tooltip; until the session has a stored title it reads `New session`. The three controls are buttons reachable with `Tab`.

The same two actions are available from the keyboard: send `/new` (alias `/clear`) to start a new session (the current one stays saved), or `/delete` (alias `/del`) to delete the current session and start a new one. `/delete` skips the inline confirmation. Both commands must be the whole prompt, so `/delete now` is not executed and the text is left in the prompt area. A streaming reply is aborted first.

<img src="src/img/think.svg" height="30" alt="Think"/> - Toggle thinking. When the model [is changed](#changing-ollama-model) the thinking status is adjusted with the model capability.

<img src="media/temperature.svg" height="30" alt="Modifiers"/> - Show some of the model's [modifiers](#modifiers).

Each tab's panel has its own session. A prompt sent from one tab does not include another tab's conversation or attachments unless you have explicitly restored the same session in both tabs, and it does not automatically reuse page content captured in another tab. A tool-capable model can explicitly read another tab sharing the session through the [session tab tools](#session-tab-tools). Navigating within a tab keeps its panel state and conversation; an in-progress reply reconnects when the next page is ready. A restored session is bound to the tab where it was restored only. If the same session is restored in two tabs, they share its history and attachments, but page content captured in one tab is not reused in the other. Such a session keeps only the most recently captured page, so capturing a page in one tab drops the page remembered for the other tab; ask the model to read the page again with the page tools. If a session open in a panel is deleted, from another tab or the Options page, that panel is cleared and the next prompt starts a new session.

Sessions can be managed also from the [Options](#options) page.

When a session shared by two tabs is continued in one of them, the other tab's panel catches up as soon as that tab is shown or focused again: the new turns are added under an `Added from another tab` marker. The marker is not saved and disappears after a reload or a history restore.

### Modifiers

Open **Options → General → Model settings** to set defaults for every model. The ribbon’s **Modifiers** menu starts with those values. Changes in the menu apply only to that panel. Choose **Save as default** to use them in other tabs and after a reload. Clear a field to return to automatic settings, even if you have a saved value.

**Context size (num_ctx)** is the space the model has for instructions, chat history, page text, your question and the reply. It is measured in tokens, which can be words or parts of words. Leave it empty for a local model to use up to 16,384 tokens, or the model’s limit if it is smaller.

A larger context needs more memory. If the model and its context no longer fit in the graphics card’s memory, using system memory can slow replies. In one test with `llama3.2:3b` on an RTX 3060 Laptop with 6 GB of graphics memory, 131,072 tokens needed 10.6 GB and gave 15 tokens per second. At 16,384 tokens it needed 3.2 GB and gave 88 tokens per second.

If the prompt is too long, the sidebar warns that text was left out. A separate warning tells you when the context is nearly full or already full. Shorten the text, start a new chat or increase **Context size** and send the prompt again.

**Temperature** controls how varied replies are. Under **Advanced**, you can limit the length of a reply, set a stop sequence or adjust [Ollama’s other settings](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#valid-parameters-and-values). Empty fields use the model’s defaults.

![modifiers](media/modifiers.png)

### Tools

<img src="src/img/tools.svg" height="30" alt="Tools"/> - Enable or disable the tools. See [Built-in tools](#built-in-tools).


Page-reading tools include `Content scope` and `Coverage` in the metadata sent to the model. Scope identifies the selected main content region or a whole-page fallback. Coverage compares the approximate number of extracted text characters, after hidden content and your filters are removed, with the visible page text. A note flags coverage below 50%, and the model is instructed to explain when its answer relies on partial page content. Known tracking parameters, such as `utm_source`, are removed from the links in the page text.

Web search summaries longer than 2,000 characters end with `[TRUNCATED: first 2000 of N characters shown]`, where `N` is the original length. This marks the existing search-summary limit; it does not introduce a limit on page-reading tools.

#### Session tab tools

With a tool-capable model, load the same conversation in two tabs and ask about the page open in the other tab:

- **`list_session_tabs`**: Lists the other open tabs sharing this conversation, with a tab reference, title and URL. Discarded tabs are marked. The model calls this first.
- **`read_session_tab_page`**: Reads a listed tab's page at call time using its tab reference. The tab must still share this conversation. Closed, discarded or unreachable tabs return a status message; they are not reopened.

Reading another tab does not replace the stored page context used for your current tab. These tools read open tabs, independently of the stored page-history tools `get_all_session_pages` and `get_last_session_pages`.

# Context menu

![Context menu](media/context_menu.png)

On each web page (where the tab has a valid `http` location), there is a `Local AI` context menu available by right-clicking.

- **Local AI**: Contains context-dependent menu options.

- **Select and Send Element**: Allows you to select an element on the page to send to the AI for processing. The selected element will be highlighted with a temporary lime-coloured double border. Click inside the element to confirm selection, or press the `Esc` key to cancel.

![Context menu](media/select_and_send.png)

- **Explain Selected with Page Context**: Sends the selected text to the AI as the subject of the question, with the page attached as reference context. The question shows the selection in a `text` block; the attachment is labelled `Page context: <page title>` and marked `PAGE CONTEXT START/END`. If the page cannot be extracted, the selection is still explained without the attachment.

- **Send Selected**: Sends the selected text on the page to the AI. You can include multiple selected elements as context for the prompt.

- **Entire Page**: Sends the entire visible content of the page to the AI as context for the prompt.

- **Attach Image**: Right-click an image and choose **Attach Image** to attach a PNG screenshot of its visible area. Only the viewport at on-screen resolution is captured; iframe images and portions outside the viewport are not supported.

- **Options**: Opens the options page to configure the [AI settings](#options).

# System instructions

<img src="src/img/wrench.svg" height="30" alt="New Session"/> - Edit system instructions. **Only for the session**. Use the [Options](#options) page to set permanent system instructions. The chat uses its own instructions when set and otherwise uses the Options instructions. Page and attachment summaries and condensed conversation history are passed to the model as reference material.

<img src="media/instruct.png" height="400" alt="New Session"/>

## Other

The sidebar is pinned by default, so clicking outside it leaves it open. Send `/pin` or `/unpin` to change this setting for every tab. You can also change it with **Pin sidebar (outside clicks do not close it)** in [Options](#options).

<img src="src/img/close.svg" height="30" alt="New Session"/> - Hide the panel. Closing it does not change whether it is pinned.

## User Input (Prompt Area)

When empty, the field provides a brief overview of the available options.

### Speech Recognition

Dictate prompts in English (UK) in Chrome. Click the microphone at the bottom right of the status bar; click it again to stop. Transcripts are added to the prompt field.

![Speech Recognition](media/speech_icon.png)

On first use, Local AI opens a pop-up asking for microphone access. Once you grant access, the pop-up closes and Local AI returns you to the original tab. Click the microphone again to start dictating. The permission belongs to Local AI, not to the web page, so dictation also works on sites that block the microphone. Starting dictation in another tab stops the previous one.

> [!IMPORTANT]
> Chrome's speech service may send audio to an online service for recognition. Firefox has no supported speech recognition, so the microphone is hidden there.

Additional information about which browser and how support it is available <a href="https://caniuse.com/speech-recognition">here</a> (`Ctrl + click` (Windows/Linux) or `Cmd + click` (macOS) to open the link in a new tab manually).

### Attach file

Simply drag and drop a file. If it's an image and the active LLM can process images (vision model), it can be included in the prompts.

#### Images
> [!Note]
> If the LLM can process images (known as vision models), a converter is unnecessary. The image can be attached directly to the prompt, and the model will handle it.
>

Images can be provided as a selected element on the page or pass as an attachment from the local files.

> [!Note]
> Only plain text files and images can be used currently.

<img src="media/attach.gif" height="600" alt="attach"/>

Click on the file icon to delete it.

### Commands

#### Command Hints

While typing in the prompt area, a hint box appears automatically above the input field when a command trigger is detected, helping to discover and complete available commands without having to memorise them.

Type `/` preceded by a space or at the start of a line to open the list of slash commands (system and custom).

As you continue typing after the trigger, the list filters to matching entries. The box closes automatically when no matches remain or a non-matching character is typed.

**Keyboard navigation:**

| Key | Action |
|-----|--------|
| `↓` / `↑` | Move selection down / up |
| `Tab` or `Enter` | Insert the highlighted suggestion and close the hint box |
| `Escape` | Dismiss the hint box |

While the hint box is open, Enter never sends the prompt. Even if you type a command such as `/new` in full, press Enter once to confirm it and again to run it.

**Valid trigger examples:**

| Input | Result |
|-------|--------|
| `/list` | Shows slash commands matching `list` |
| `test@mail.com` | No slash at the start of a line or after a space — not triggered |
| `tell me 2/3` | No preceding space — not triggered |

#### System Commands

There are two types of commands: system and custom. System commands start with `/`, are predefined and cannot be modified. To view the list of the available system commands type `/help`.

![System commands](media/help.png)

#### Custom Commands

Custom commands are user defined prompts. Usually, those are prompts often used and this will help avoiding repetitive typing the same prompt again and again.

To list all available commands type `/list` and press `Enter`.

![alt text](media/list.png)

On the top of the list there are two buttons: `Close` (<img src="src/img/remove-all.svg" height="26" alt="Close"/>) on the right and `New` (<img src="src/img/new.svg" height="26" alt="New"/>) on the left. Custom commands could be imported (<img src="src/img/import.svg" height="26" alt="Close"/>) and exported (<img src="src/img/export.svg" height="26" alt="Close"/>) from here.

The status bar shows input (↑) and output (↓) tokens for the last completed reply, including tool calls. For example, ↑5.1k means about 5,100 input tokens. Switching conversations clears the counts.

![Usage figures in the status bar](media/usage_figures.png)

For Ollama Cloud, **S** and **W** show the share of the session and weekly limits used. Other plans show the included amount left, then purchased credit. Amber means at least 80% used and red means at least 95%. The extension checks the balance when the sidebar starts, when you select a cloud model and after a reply. All tabs share one check per minute at most. If the check fails, the token counts stay visible.

Click the figures or send `/usage` on its own for exact counts, available credit, local reset times and the time of the last balance check. Narrow panels hide token counts first.

![Usage card](media/usage_card.png)

The sidebar keeps the last 50 pop-up messages, including repeats, until the panel is unloaded. After the first warning or error, click **Show messages** on the ribbon to read them again. The card shows the newest first. Close it with **×**. It stays out of the chat history and is never sent to the model.

![Messages card](media/messages_card.png)

Send one of these commands on its own. Capitalisation does not matter.

- `/showMessages` shows all retained messages. Add a number, as in `/showMessages 5`, to see just the latest five.
- `/lastMessage` shows the latest message.
- `/error` or `/lastError` shows all retained errors.

Built-in commands include `/add`, `/list`, `/error`, `/dump` (writes the last reply's raw model response to the browser console for the page where the sidebar is open; a reply keeps its raw response only while Debug was on), `/debug` and `/nodebug` (switch Debug logging, the same setting as the Options checkbox), `/pin` and `/unpin` (pin or unpin the sidebar for every tab, the same setting as the Options checkbox), `/session` (opens the [sessions dialog](#session)), `/new` or `/clear` (starts a new session and keeps the current one saved), `/delete` or `/del` (deletes the current session and starts a new one), `/skills` or `/skill` (opens the [Skills panel](#skills)), and `/options` (aliases `/option` and `/opt`) to open the [Options](#options) page.

Send `/close` on its own to hide the panel, just as the ribbon close button does. Capitalisation and surrounding whitespace are ignored. A reply already in progress continues in the background. Prompts such as `/close foo` and `please /close` are sent as ordinary text.

A custom command whose name matches a system command is shadowed by the system command. The hint box, `/list` and `/help` mark it as `(shadowed by system command)`.

The rest in the list are the commands created by the User. Above each command there are a few buttons:

![Custom commands](media/cmd_list.png)


To use a predefined custom command type its name after a slash `/` and press `Enter`, or use any of the buttons available:

![Cuntom command buttons](media/cmd_buttons.png)

Pressing `Enter` will execute it as if it has been typed as a prompt text followed by `Enter` key. Buttons above each command give alternative actions related with the command:

<img src="src/img/edit.svg" height="26" alt="Edit"/> - edit command prompt.

<img src="src/img/execute.svg" height="26" alt="Edit"/> - executed the command.

<img src="src/img/paste.svg" height="26" alt="Edit"/> - copy and paste command's content into the prompt area.

<img src="src/img/delete.svg" height="26" alt="Edit"/> - delete this command.

> [!Warning]
> No `Undo` is available,

To view available custom commands, type `/list` in the prompt.

A custom command is a saved prompt. For example, name it `summarise` and give it the body `Summarise the current page.`; typing `/summarise` sends that prompt.

`New` (<img src="src/img/new.svg" height="26" alt="New"/>) and `edit` (<img src="src/img/edit.svg" height="26" alt="Edit"/>) will open a simple editor:

<img src="media/editor.png" height="500" alt="Editor" title="Editor"/>


# Options

## General Settings

<img src="media/options.png" width="1200" alt="Options"/>

A new installation opens Options once. The start panel stays visible until you save settings or choose a model in the sidebar. Choose **Ollama on this computer (recommended)** and follow the [install guide](docs/install.md) to run a local model.

To use **Ollama Cloud** directly, choose it in the start panel or enter `https://ollama.com/api/chat` in **Endpoint**. No local installation is needed. Ollama receives prompts and page text, and you [pay for usage](https://ollama.com/pricing). The **Cloud** mark beside the model name also appears when a local Ollama runs a cloud model.

<img src="media/ollama-cloud.png" width="600" alt="Endpoint set to Ollama Cloud, with the API key field"/>

[Create a separate API key](https://ollama.com/settings/keys) so you can revoke the extension’s access independently. Enter it in **Ollama Cloud API key**, select **Reload models**, choose a model and select **Save**. **Check settings** and **Test connection** check the saved key.

The extension keeps the key unencrypted in the browser’s `LocalAIKeys` IndexedDB database. It never displays the saved value. Leave the field empty to keep it. **Remove key** deletes the local copy. Settings sync and **Export All** exclude the key, so enter it separately on each computer.

**Check settings** runs a short list of checks and keeps the results on the page until the next check or save. Each result row starts with `OK:`, `Problem:` or `Info:`. It checks, in this order:

- website access: if it is missing, **Allow access** asks the browser for it (in Firefox, see [ff.md](ff.md));
- the **Endpoint**: empty, invalid or not answering within five seconds;
- whether Ollama Cloud accepts the saved API key or [local Ollama allows the extension](docs/install.md#allow-the-extension)
- models: none available, none chosen, or the chosen model missing (direct cloud names omit the cloud suffix);
- filled optional endpoints: **Embedding Endpoint**, **Document Converter** and an enabled **Decision Model** that do not answer;
- scripts: whether the optional permission and switch are on. This is information only.

The check stops where later checks would not make sense. **Save** always stores your settings first, then runs the same checks except the scripts line and shows only problems as a warning, so a failed or slow check never blocks or loses a save. A newer Save or check discards an older result.

Skills have their own section in Options; see [Skills in Options](docs/skills.md#skills-in-options).

<img src="media/default_temp.png" width="250" alt="Temperature" title="Temperature"/> In **Model settings**, move the slider or enter a temperature between 0 and 1. Lower values make replies more predictable. Clear the number to use the model’s default. See [Modifiers](#modifiers) for context size and changes that apply to one panel.

### Pin sidebar

**Pin sidebar (outside clicks do not close it)** is ticked by default. Untick it or send `/unpin` to let outside clicks close the panel. Send `/pin` to pin it again. Both commands save the setting for every tab and update the Options page if it is open.

### Export All / Import All

The `Export All` and `Import All` buttons in General Settings move settings, user prompts and skills together in one file. Chat sessions, caches and other transient data are excluded. Import validates the file, asks for confirmation, then replaces the collections present in it. Older backups can contain external function definitions, which Import All ignores and reports. The per-section `Export Prompts` and `Import Prompts` buttons handle saved prompts.

### Debug logging

Off by default. When on, the panel's console receives the full request messages, model replies, tool call arguments and results, and document-conversion payloads, alongside the usual diagnostics. When off, only summary messages are written: which operation failed, the error name or message, and an HTTP status. Message contents, request and reply bodies, tool arguments and file contents are not serialised, forwarded to the page or written to the console. The setting is read live, so turning it off stops new payloads immediately without reloading the page.

The background console also traces IndexedDB initialisation: the database name and requested version, the caller (`startup`, `getContext`, `storeTurn`, ...) and an attempt number that increases with every real open, so a retry is easy to tell from the first attempt. A call that joins an open attempt logs both callers. Blocked opens, the upgrade window with its old and new versions, upgrade transaction aborts and errors, the resulting version and the error itself are traced. These traces never include prompts, page URLs, session ids or stored records. Lines written before the stored setting has been read are held and then written or dropped, so the startup attempt is not lost. With Debug off, a failed open still writes one error line with the error name, message, caller and attempt.

### Always allow web access

Off by default. When the model uses `search_web` or `browse_url`, a Local AI pop-up asks before sending anything to the search provider or destination site. It shows the exact query and provider or the full URL. Queries and URLs may contain conversation content. One search approval covers reading its result pages.

- `Allow once` approves the displayed request.
- `Always allow` approves the request and enables future searches and link opening without prompts. You can turn it off in Options.
- `Cancel`, `Escape` or closing the window declines the request. Unanswered requests expire after two minutes.

If you previously enabled **Allow navigation**, links continue to open without asking. Searches still ask for permission until you choose **Always allow** or explicitly enable and save **Always allow web access** in Options. Saving unrelated settings preserves the original link-only permission.

`Enter` chooses `Allow once` unless another button has focus. The choices become available 0.75 seconds after the window opens or regains focus.

How the browsing tab behaves:

- The tab is created only after permission is granted, in the background (never activated), and is used only for that prompt.
- All pages the model opens while answering one prompt reuse the same tab.
- It is closed when the final answer arrives, when the request is aborted or fails, or when the tab you asked from is closed. If you close it yourself, the model is told and a new one is opened on the next request.
- Your current tab is never navigated; tools that read "the current page" still read your tab.

What the model receives: the requested and final URL (after redirects), the page title, the page content including links in `[text](url)` form, and `contentStatus`. Only absolute `http` and `https` URLs are accepted.

Readiness and its limits: content is accepted once the page has loaded, the main content area shows no recognised loading indicators (busy markers, progress bars, skeleton/placeholder/spinner elements) and two extractions a second apart agree with at least 200 characters. Waits are bounded (30 seconds to load, 15 seconds to settle); otherwise the result is marked `incomplete` with a warning. This is a heuristic: a stable placeholder without recognised indicators, a login wall or a cookie-consent page also passes unless the page-state check below is enabled, so check the returned final URL and content. Pages are opened with your browser profile's sign-in state. Scrolling, clicking and form filling in the browsing tab are not supported.

Page-state check: when the decision model is enabled in Options, a small auxiliary model double-checks a settled page before its text is returned. The final URL, the page title and the extracted text are sent to the configured decision-model endpoint and classified as `content`, `login wall`, `consent page` or `placeholder`. A confident answer other than `content` (0.75 or higher) is reported to the model with the final URL instead of the page text, naming what the page is. A `content` answer, a low-confidence answer and every failure (endpoint unreachable, missing settings, a reply that does not arrive within five seconds or is malformed) keep the normal result silently; the decision request never delays a cancellation and browsing aborts as before.

### End Points

Enter the endpoint used to query the LLM in the **Endpoint** field. A fresh profile starts with `http://localhost:11434/api/chat`; if you clear the field and save, it stays empty and you are responsible for entering an address. With local Ollama, an empty **Embedding Endpoint** uses the main endpoint with `/chat` replaced by `/embed`. With direct Ollama Cloud access, searching earlier messages by meaning requires a separate embedding endpoint.

Copy the value with the `copy` button ( <img src="src/img/copy.svg" height="25" alt="Copy" title="Copy"/> ). Use **Test connection** to check the endpoint. Save a new cloud key before testing it. For local Ollama it sends a small POST to `/api/show`, the same check as **Check settings**, so an Ollama that refuses the extension reports the 403 instead of success.

If an older version stored several endpoints, the active one stays in the **Endpoint** field and the others appear in a notice above the fields, naming the field each belongs to. Copy any you want to keep. The notice stays until your next successful **Save**, when the old lists are removed from storage; closing Options without saving changes nothing.

The model list, determined by the endpoint, includes an additional reload button ( <img src="src/img/reload.svg" height="25" alt="Reload" title="Reload"/> ). Reloading reads the endpoint currently entered in the **Endpoint** field without saving it, so a new address can be tried before **Save**. Deleting or adding models is not possible within this interface and depends on the associated tool.

#### Models

If [Ollama](https://ollama.com/) is defined as [End Point](#end-points), Model list will be automatically populated. Open the list and click the preferable model. You can switch the model from the [Ribbon](#ribbon) by clicking its name.

#### Generative Model

Optional (default: undefined). If set, it will be used internally, for example to generate a session title. As models vary, experiments may help measure its effectiveness.

#### Decision Model

Off by default. A decision model answers the extension's structured yes/no, choice and scoring requests through Ollama System One. This requires Ollama 0.40.6 or later. Only models with the `decision` capability are listed; Ollama rejects other models. A weaker decision model makes worse decisions. Cloud decision models use your Ollama cloud quota.

### Document Converter

If a valid URL is provided, documents dropped into the panel will be converted based on the API used. One particularly capable option available for local use is [tika](https://hub.docker.com/r/apache/tika), which supports multiple languages and can be easily installed as a Docker or Podman image. Users can choose any other tool that returns plain text, based on their preference.

### Built-in tools

Built-in tools let a supported model perform actions such as reading the current page or calling `read_skill` for skill instructions. Use the Tools control in the sidebar to enable or disable tool calling for the current chat. A tool call runs only when its exact name was offered on the request. This applies to streamed replies, follow-up rounds and retries.

If you upgrade with saved external function definitions, the Functions removal notice offers **Download functions (JSON)** or **Delete stored functions**. Select **Close** to keep the stored data.

## Page Content Filtering

Tick **Enable content filtering** to leave parts of a page out of the text sent to the model.

- **Default selectors to remove** applies to every page. Enter CSS selectors separated by commas. For example, `nav, footer` leaves out navigation menus and footers.
- **Site-specific selectors to remove** adds rules for individual sites. Use one line per domain, for example `example.com:.sidebar,.advert` to leave out elements with the class `sidebar` or `advert` on that site.

<img src="media/options_filtering.png" height="800px" alt="Filtering settings showing the default and site-specific selector boxes"/>

## User Prompts

<img src="media/user_cmd.png" height="800px" alt="New Session"/>

Each command is listed as a card.

In the top right corrner there are edit and delete buttons

![User Commands](media/cmd_actions.png)

Each user command nas a `Name`, `Description` and `Body`. The command itselt is the name in lowercase with underscore for the spaces (see [Commands](#commands) for more information)

# Troubleshoot

After installing or updating [Ollama](https://ollama.com/) it is likely to hit [403 Forbidden error](https://en.wikipedia.org/wiki/HTTP_403). In this case follow the instruction below.

## Ollama

### 403 Error

Local Ollama refuses requests from browser extensions by default, which appears as HTTP 403 Forbidden. The model list can still load while prompts fail. Follow [Allow the extension](docs/install.md#allow-the-extension) for Windows, macOS or Linux. Do not use `OLLAMA_ORIGINS=*`: it lets any website use your Ollama.

## Scripts

Save your own JavaScript in **Options → Scripts**. Test it directly with `/script name {"key":"value"}` on its own, or type `!name` in a prompt to request it through a tool-capable model. A test runs immediately and attaches its result to the next prompt. A remembered grant skips the consent dialog only while the context sent to the model holds nothing but typed prompts and their replies; page content, attachments, recipe results and tool or script output make it outside. See the [Scripts guide](docs/scripts.md) for an example, permissions, consent and the run log.

![Options → Scripts](media/options_scripts.png)

## MCP Servers

**Options → MCP Servers** connects Local AI to local or hosted MCP servers using Streamable HTTP, lists the tools they advertise and lets you choose which tools the model may use. Ticked tools on connected servers are offered to tool-capable models. Arguments are sent to the server, and results go to the configured model, which may be a cloud model.

![Options → MCP Servers](media/options_mcp_servers.png)

### Add a local server

1. Start an MCP server on a loopback address, for example at `http://127.0.0.1:3000/mcp`.
2. In **Options → MCP Servers**, enter a name and the exact server URL. Choose **None** for authentication.
3. Click **Save server**, then **Connect**. The status changes to **Connected**, and the server's tools appear.
4. Expand the tool list and tick the tools you want to offer. Each tick is saved immediately; there is no Save button for tools. **Refresh tools** updates the cached list; a failed refresh keeps the previous list.

Only `https:` URLs are accepted, except `http:` on `localhost`, `127.0.0.0/8` and `[::1]`. URLs with a user name, password or fragment are rejected.

### Worked example: Product Hunt `search_products`

Product Hunt's MCP server is `https://mcp.producthunt.com/mcp` and needs no authentication. It rejects requests that carry a browser-extension `Origin` header.

1. Add a server named `Product Hunt` with the URL `https://mcp.producthunt.com/mcp`, choose **None** for authentication, and tick **Connect without the Origin header**. Leave it off for every server you do not trust.
2. Click **Save server**, then **Connect**. Its tools are listed without sign-in.
3. Expand the tools, enter `search` in the filter if you want, and tick `search_products`. Its size and rough token estimate are shown next to it. Leave the other tools unticked.
4. Choose **When tools are called**: **Ask every time**, or **Allow read-only tools without asking** for read-only tools such as `search_products`.
5. In the sidebar, ask a tool-capable model to find browser extensions. If the model calls `search_products`, the approval window shows the server, address, tool, exact arguments, whether it can change data, whether outside text is included, and which model receives the result. Choose **Allow once** or **Refuse**. The model uses the result to answer in the sidebar. The result itself stays in the conversation until your next message there; the answer stays.

Tools with many options, such as this one, need a capable model. A small local model may fill in options wrongly; Local AI then tells it which one is wrong, sends nothing to the server, and the model may give up or answer from memory. If the answer names products without an approval window or an **MCP response received** status, no search took place.

### Worked example: Product Hunt with sign-in

`search_products` needs no sign-in. Signing in gives access to tools tied to your account, and you choose which permissions to request. Product Hunt's server rejects requests that carry a browser-extension `Origin` header, so keep **Connect without the Origin header** ticked.

1. Add a server named `Product Hunt` with the URL `https://mcp.producthunt.com/mcp`, choose **Sign in (OAuth)**, and tick **Connect without the Origin header**.
2. In **Permissions to request**, enter `mcp:account launches:read`. Leaving it blank requests whatever the server asks for, which can include write access.
3. Click **Save server**, then **Sign in and connect**. A sign-in window opens on Product Hunt; finish the consent there and return to Options. The server's tools appear when sign-in ends.
4. Tick the tools you want to offer and choose **When tools are called**, as in the example above.

![A signed-in MCP server in Options](media/mcp_sign_in.png)

The server row shows whether you are signed in and the permissions the provider granted, when it states them. While sign-in is in progress, the row asks you to finish in the sign-in window; **Disconnect** cancels it. Closing and reopening Options shows the same state.

**Permissions to request** is optional and space-separated. Leaving it blank asks for whatever the server requests: the challenge sent by the server, otherwise the permissions it advertises. The consent page may let you adjust them. Changing this field signs you out and keeps the cached tools; the next sign-in resets the server permission to **Ask every time**, and unchanged tools keep their ticks.

To change account, choose **Disconnect**, then **Connect** and sign in with the other account. To keep two accounts available at once, add a second server entry for the same URL with its own sign-in.

### Choosing tools, permissions and size

Each server has a permission choice:

- **Ask every time** (default): every call needs approval.
- **Allow read-only tools without asking**: tools marked read-only may run without the approval window. It never covers a tool that always asks.

Each tool has a tick box, its name and description, its size, and **Always asks** where the server's annotations do not establish that the tool is read-only and non-destructive. A tool always asks unless its annotations have `readOnlyHint: true` and `destructiveHint` is not true. Server annotations are not trusted to prove safety. With **Allow read-only tools without asking**, a call still asks when the request contains outside text from anywhere but that server in this reply: page content, attachments, recipe results, any other tool's result, another server's result, or an earlier outside turn.

Tools whose schema uses unsupported keywords are shown disabled with the reason and cannot be ticked. Only ticked tools of a connected server are offered. A refresh disables new tools and tools whose name, title, description, schema or annotations changed; unchanged tools keep their tick. Changing the URL, authentication or token clears every tick and resets the server permission to **Ask every time**. Disconnecting, and every interactive sign-in, resets the permission to **Ask every time** and keeps the ticks.

Each server also has a **Use in conversations by default** checkbox. It is ticked for new and existing servers. Unticking it keeps the connection, sign-in and ticked tools; conversations without their own choice leave this server out. A switch in the sidebar overrides it for that conversation.

When a connected server has no ticked tools, Options shows: **Connected. Tick at least one tool to use this server.**

Per server and in total, Options shows how many tools are ticked, their combined definition size in kB and a rough token estimate (four characters per token). Only connected servers with the default ticked count in the total.

When the offered tools use more than a quarter of the model's context, a warning appears once in that conversation. It states how many tools are offered, their estimated tokens and their share of the context. All ticked tools are still sent. No warning appears when the context size is unknown.

When a server has more than 10 tools, a filter field appears for its list. Typing filters by name, title and description.

### Switching a server off for one conversation

![MCP servers in the sidebar](media/mcp_sidebar.png)

Next to the sidebar's tools button, the **MCP** control appears whenever at least one server is saved and tools are switched on. It lists every saved server, with a switch for each. The total counts only usable servers that are switched on, and the button follows the active conversation.

A server that cannot be used is listed with its reason and a disabled switch: **No tools ticked**, **Sign-in expired**, **Disconnected**, **Connecting** or **Connection failed**. When any server cannot be used, the menu also shows **Open Options**.

Switch a server on or off to override its default for that conversation only. Turning a server's default off stops its running calls only in conversations that no longer have it switched on. The newest 500 conversations keep their choices.

### Approval window

![MCP approval window](media/mcp_approval.png)

Before an MCP call runs, a separate approval window shows the server, address, tool, exact outgoing arguments, whether the tool can change data, whether the request contains outside text, and which model receives the result. The arguments are shown in full and scroll when long.

**Refuse** is focused first; **Allow once** runs the call once. Esc, closing the window, stopping the reply or five minutes without an answer refuses it. One window handles one call at a time. If the same tool with the same arguments was refused earlier in the reply, it is refused without asking again. If you switch the server off, disable the tool or disconnect after approving, the call is rechecked and nothing is sent.

### Disabling a tool, resetting permission and disconnecting

- Untick a tool in **Options → MCP Servers** to stop offering it at once.
- Choose **Ask every time** for the server to reset its permission to ask for every call. Changing the URL, authentication or token also resets the permission and clears all ticks.
- **Disconnect** stops the session, cancels a pending sign-in, deletes the saved token or local sign-in and resets the permission to **Ask every time** while keeping the cached tools and ticks. For a sign-in, it also asks the provider to revoke the grant where revocation is supported; check the provider's own connected applications or authorised apps settings for any access that remains.
- **Remove** deletes the server entry, token or sign-in, cached tools and ticks. Removing the extension deletes all MCP data.

### Timeouts and unknown outcomes

A call that may write data is sent at most once. After a timeout, lost connection, cancellation or an unreadable reply, the outcome is unknown: check the server before trying again. A read-only call may be retried once, and only when its session has expired.

### Limits

Each call has 60 seconds, up to 10 attempts per reply (including refused calls), and a 4 MiB response limit. Up to 64 KiB of a result is passed to the model, cut with a visible note. Returned content other than text is named without fetching it; links are not followed automatically. Tool results are labelled as data from an external server, not instructions, and count as outside text on later turns. While any MCP tool is offered, script grants treat the request as outside.

### Authentication

Choose **None**, **Bearer token** or **Sign in (OAuth)**. Bearer tokens and sign-in require an `https:` URL.

A bearer token is stored in the extension's background IndexedDB and is never shown again after saving; the form shows **Token saved** when one is present. Leaving the token field blank while editing keeps the saved token. **Disconnect** deletes the token and session but keeps the cached tool list and ticks. Changing the URL or authentication method deletes the token, session and cached tool list.

**Sign in (OAuth)** uses the server's OAuth discovery and registers this extension with the provider through dynamic client registration. Sign-in needs HTTPS and a provider that supports dynamic client registration; providers that do not are not supported. Sign-in starts only when you click **Connect** or **Sign in and connect**: refreshing tools, tool calls and extension startup never open a sign-in window. Tokens stay in the background database and are never shown again. **Permissions to request** is optional; leaving it blank requests whatever the server asks for, which can include write access. Changing it signs you out and starts a new sign-in on the next **Connect**.

**Disconnect** cancels a pending sign-in, deletes the local sign-in or token and ends the session, but keeps the cached tool list and ticks. For a sign-in, it also asks the provider to revoke access where revocation is supported, with a two-second limit. Revocation can fail or be unsupported, so check the provider's own connected applications or authorised apps settings for anything left. **Remove** deletes the server entry, tokens, cached tools and ticks. Changing the URL or authentication method deletes the saved credentials and the cached tool list.

### Connect without the Origin header

Some servers refuse browser extensions. Ticking **Connect without the Origin header** hides from that server that the request comes from an extension. The browser removes the `Origin` header only for requests from the extension background to that exact server URL, never from web pages. Tick it only for servers you trust. It is off by default and is never ticked automatically.

### What is sent and stored

Connecting, refreshing and running tools contact the configured server directly: its URL receives MCP protocol requests, the bearer token or OAuth access token in the `Authorization` header when one is set, the exact tool arguments whenever a call runs (including a read-only call allowed without asking), and the extension's `Origin` header unless you ticked the checkbox. The model writes the arguments, so they can contain anything in the request, including prompts, conversations, page content or other servers' data. This is why calls with outside text always ask for approval. The tool result then goes to the configured AI endpoint, which may be a cloud model. As with any web request, the server sees your IP address.

With **Sign in (OAuth)**, the first sign-in registers this extension with the provider through its registration endpoint, sending the extension's callback address and client details. Signing in opens the provider's authorisation page with the requested permissions, then exchanges the returned code at the provider's token endpoint. A token refresh contacts the provider's token endpoint. **Disconnect**, **Remove** and credential changes send a revocation request where the provider supports it. Signing in at the provider carries its own cookies and account details, as with any normal sign-in.

Each server entry, its bearer token, OAuth access and refresh tokens, expiry, granted and requested permissions, issuer, client ID, session identifier, cached tool catalogue, ticked tools, default choice, permission choice and per-conversation choices are stored in the extension-local IndexedDB database `LocalAIMcp`, opened only by the background. Conversation records, including MCP tool results, are stored with the rest of the conversation. The data is not encrypted, is not synced to a browser account and is not included in **Export All**. Removing the extension deletes the database. A clean install makes no MCP requests, and disconnected servers are contacted only by **Connect**.

The client uses MCP Streamable HTTP. It tries protocol version 2026-07-28 first and falls back to the 2025-11-25 handshake; the server may negotiate 2025-06-18 or 2025-03-26. The older HTTP+SSE transport (2024-11-05) is not supported.

### Troubleshooting

| Code | What to do |
|---|---|
| `invalid-name` | Enter a name for the server. |
| `invalid-url` | Use an `https:` URL, or an `http:` URL on `localhost`, `127.0.0.0/8` or `[::1]`. Remove any user name, password or fragment. |
| `invalid-token` / `token-required` | Enter a bearer token made of printable ASCII characters without spaces, or choose **None** or **Sign in (OAuth)**. Bearer tokens require `https:`. |
| `invalid-scopes` | Enter permissions as space-separated scope names, or leave the field blank. |
| `auth-required` | The server returned 401. Check the bearer token or choose the correct authentication method; for **Sign in (OAuth)**, choose **Connect** to sign in. |
| `oauth-discovery` | The server's OAuth metadata is missing, invalid, or bound to another server or issuer. Check the URL. |
| `registration-unsupported` | The provider does not support dynamic client registration, which the extension needs for sign-in. |
| `registration-failed` | The provider refused to register the extension. Try again later. |
| `sign-in-cancelled` | The sign-in window was closed or consent was refused. Choose **Connect** to try again. |
| `sign-in-failed` | The sign-in reply was invalid or did not match this request. Choose **Connect** to try again. |
| `sign-in-expired` | The sign-in expired or was revoked. Choose **Connect** to sign in again. |
| `insufficient-scope` | The server refused the granted permissions; the message names the missing permission. Edit the server, add the missing permission to **Permissions to request** (saving signs you out), then choose **Sign in and connect**. |
| `origin-rejected` | The server rejected the extension `Origin` header. If you trust it, edit the server and tick **Connect without the Origin header**. |
| `forbidden` | The server returned 403 for another reason. Check its access rules. |
| `unreachable` / `timeout` | Check that the server is running, the URL is correct and the network is reachable. |
| `redirect` | The server redirected the request. Enter the final URL directly. |
| `too-large` | The server's reply or tool catalogue exceeded the size limit. |
| `malformed` | The server sent an invalid MCP reply, repeated a cursor or duplicated a tool name. |
| `unsupported-version` | The server does not support a supported Streamable HTTP protocol version. |
| `http` / `server` | The server returned an HTTP or JSON-RPC error. Read the message and check the server log. |
| `cancelled` | The action was aborted by **Disconnect** or a newer action. |
| `not-found` | The server was removed or no longer exists. Reload the list. |
| `origin-rule` | The browser could not install or remove the rule for the `Origin` header. Two servers with the same URL must use the same Origin setting while connected. |
| `storage` | The extension could not read or write its local storage. Reload the Options page. |
| `unsupported-tool` | The tool's schema uses a keyword this extension does not support. It stays disabled in Options. |
| `invalid-permission` | Choose **Ask every time** or **Allow read-only tools without asking**. |

Sign-in with Product Hunt was checked in Chrome and Firefox. Google may refuse to sign you in when the browser is under remote control, with the message "This browser or app may not be secure"; use a normally started browser.

## Skills

Skills are reusable instructions the model follows for one request, either because you selected one with `$` in the prompt or because the model found it relevant. Manage them in the sidebar **Skills** panel (or `/skills`) and in Options, where they can also be imported from and exported to `SKILL.md` files. The full guide is in [Skills](docs/skills.md).
