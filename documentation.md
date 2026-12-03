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

Upon installation of this extension, you'll see the icon in the bottom-right corner. It will respond to mouse hover/over.

![Main Icon](media/main_icon.gif)

Hover the top of the head on the bottom right corner with the mouse and the head will come out:

![Hidden head](media/hidden_head.png)

The red cross near the ear allows temporarily hiding the head—only for the current tab and until it is reloaded.

![Temporary close](media/red_cross.png)

# The panel

Click the icon to open the main UI.

The panel runs inside an extension frame that keeps chat history and prompt keystrokes separate from the host page. Closing the panel clears its rendered history. Reopening it restores the saved session. Clicking inside the panel can dismiss an open menu while keeping the panel open. Clicking the page dismisses the menu and also closes the panel if click-out closing is enabled and the panel is unpinned.

If a page removes or hides the panel, Local AI tries to recreate it and restores your unsent prompt. Repeated removals delay retries. A `!` on the toolbar icon means automatic retries have stopped. Click the toolbar icon to reopen the panel.

In Chrome, Enter and Delete All are blocked while the panel is covered. Firefox lacks the visibility detection needed for that check.

<img src="media/UI.gif" height="600" />



# AI response actions

When there are more messages below, select the down arrow beside a long message to jump to the end of the conversation and follow new text as it streams. If the start of a long message is above the visible area, select its up arrow to jump to the start and pause automatic scrolling.

Hover over an AI reply or focus it with Tab to show its actions. `Copy` copies the rendered text. `Copy as Markdown` copies the reply's original Markdown, including headings, lists, tables and code fences, without the model's thinking block. It works for new replies and for replies restored from session history, with debug logging on or off. For an aborted reply it copies the part received so far. If no Markdown source is available, for example a reply that contained only thinking, a warning is shown and the clipboard is left unchanged.

# User prompts in chat history

User prompts are rendered as Markdown in the chat history, both when submitted and when a session is restored. `Edit` puts the original prompt text back into the prompt area, and `Add this prompt as User Command` keeps the original Markdown notation.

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

The changes made here are temporary for the session, (until reload) and for the current tab only.

![Submenus](media/menu.png)

* On the top is the API endpoint where AI prompts are sent to.
* If [Ollama](https://ollama.com/) is used as an endpont, next dropdown will be populated with the available model names. **It is mandatory** to select one, otherwise an error will be trown.
* Create a new prompt and save it for future use.
* Show a list of predefiend and save prompts.
* Show a list of the availabel system commands.
* The last menu will open extension's options in a new tab.

#### Changing [Ollama](https://ollama.com/) model

You can switch models in two ways: through the [Menu](#menu) or by hover the mouse over the current model name at the top of the [Ribbon](#ribbon). The model you're using will have a checkmark beside it.

![Model list](media/modelslist.png)

When you hover over the [Ribbon](#ribbon), you'll see the extension's version number pop up.

![version](media/version.png)

### Session
The active session's title sits at the bottom centre of the ribbon, between `+` and `♻`. The two characters use the same font and colour as the title and darken on hover. `+` starts a new session. Clicking the title opens the sessions dialog; type `/session` in the prompt to open it too. Every saved session is listed by last use, newest first, with its state — `current` for this tab's session, `open` for a session bound to another open tab (dimmed rows are `closed`) — and a second line with the domain and page title of its last page when known. Each row has `rename`, `load` and `delete` buttons; clicking the title or `load` loads the session and closes the dialog, and a failed load keeps the dialog and the current session. `delete all` asks for confirmation with `Delete` / `Cancel` before anything is deleted; cancelling deletes nothing, and a successful delete-all closes the dialog — a failed one keeps it open with the confirmation strip hidden. `close`, `Escape` or a click outside dismisses the dialog, and with no saved sessions it says so. Renaming saves with `Enter` and cancels with `Escape`; deleting the current session unbinds the tab.

The `♻` button deletes the current session after an inline `Delete? ✓ ✗` confirmation: `✓` deletes it and starts a new session, while `✗`, `Escape` or a click elsewhere cancels. Until the session has a stored record the `♻` button is dimmed with the tooltip `No session to delete`. A long title is shortened with an ellipsis and the full title is available in its tooltip; until the session has a stored title it reads `New session`. The three controls are buttons reachable with `Tab`.

The same two actions are available from the keyboard: send `/new` to start a new session (the current one stays saved), or `/delete` (alias `/del`) to delete the current session and start a new one. `/delete` skips the inline confirmation. Both commands must be the whole prompt, so `/delete now` is not executed and the text is left in the prompt area. A streaming reply is aborted first.

<img src="src/img/think.svg" height="30" alt="Think"/> - Toggle thinking. When the model [is changed](#changing-ollama-model) the thinking status is adjusted with the model capability.

<img src="media/temperature.svg" height="30" alt="Modifiers"/> - Show some of the model's [modifiers](#modifiers).

Each tab's panel has its own session. A prompt sent from one tab does not include another tab's conversation or attachments unless you have explicitly restored the same session in both tabs, and it does not automatically reuse page content captured in another tab. A tool-capable model can explicitly read another tab sharing the session through the [session tab tools](#session-tab-tools). Navigating within a tab keeps its panel state and conversation; an in-progress reply reconnects when the next page is ready. A restored session is bound to the tab where it was restored only. If the same session is restored in two tabs, they share its history and attachments, but page content captured in one tab is not reused in the other. Such a session keeps only the most recently captured page, so capturing a page in one tab drops the page remembered for the other tab; use `@{{page}}` to include it again. If a session open in a panel is deleted, from another tab or the Options page, that panel is cleared and the next prompt starts a new session.

Sessions can be managed also from the [Options](#options) page.

When a session shared by two tabs is continued in one of them, the other tab's panel catches up as soon as that tab is shown or focused again: the new turns are added under an `Added from another tab` marker. The marker is not saved and disappears after a reload or a history restore.

### Modifiers

These options control how the AI gives answers. For example, the temperature changes how creative or random the answers are. A low number means more serious and focused replies; a higher one makes them more varied. The seed makes the answers repeatable—using the same seed gives the same result. Other settings help guide how long or detailed the reply should be, or how much it avoids repeating itself.

A helping table with short description is available [here](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#valid-parameters-and-values).

![modifiers](media/modifiers.png)

### Tools

<img src="src/img/tools.svg" height="30" alt="Tools"/> - Enable or disable the tools. Also avaliable in the [Options](#options) page - see [Tools](#functions-tools).


Page-reading tools include `Content scope` and `Coverage` in the metadata sent to the model. Scope identifies the selected main content region or a whole-page fallback. Coverage compares the approximate number of extracted text characters, after hidden content and your filters are removed, with the visible page text. A note flags coverage below 50%, and the model is instructed to explain when its answer relies on partial page content. LinkedIn job adverts report their site-specific scope without a percentage.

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

Click <img src="src/img/pushpin.svg" height="30" alt="New Session"/> to pin panel.

Click <img src="src/img/black_pushpin.svg" height="30" alt="New Session"/> to unpin panel.

If the pannel is not pinned (default) then clicking outside the panel will hide it. This behaviour can be changed from the [Options](#options) page.

<img src="src/img/close.svg" height="30" alt="New Session"/> - Hide the panel.

> [!Note]
> Clicking the hide button will unpin the panel first, then close it. This means it won’t be pinned the next time you open it.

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

There are two triggers:

- **`/`** — lists slash commands (system and custom). Type `/` preceded by a space or at the start of a line to open the list.
- **`@`** — lists context placeholders. Type `@` preceded by a space or at the start of a line to open the list. The trigger remains active while the input matches `@`, `@{`, or `@{{...`; any other character after `@` closes the box.

As you continue typing after the trigger, the list filters to matching entries. The box closes automatically when no matches remain or a non-matching character is typed.

**Keyboard navigation:**

| Key | Action |
|-----|--------|
| `↓` / `↑` | Move selection down / up |
| `Tab` | Append the highlighted completion to the input |
| `Escape` | Dismiss the hint box |

**Valid trigger examples:**

| Input | Result |
|-------|--------|
| `/list` | Shows slash commands matching `list` |
| `summarise @{{page}}` | `@` preceded by a space — valid trigger |
| `@{{now}}: do something` | `@` at line start — valid trigger |
| `test@mail.com` | No preceding space — not triggered |
| `tell me 2/3` | No preceding space — not triggered |

#### System Commands

There are two types of commands: system and custom. System commands start with `@` and are enclosed within double brackets `{{}}`. Those are predefined commands and cannot be modified. To view the list of the available system commands type `/help`.

![System commands](media/help.png)

#### Custom Commands

Custom commands are user defined prompts. Usually, those are prompts often used and this will help avoiding repetitive typing the same prompt again and again.

To list all available commands type `/list` and press `Enter`.

![alt text](media/list.png)

On the top of the list there are two buttons: `Close` (<img src="src/img/remove-all.svg" height="26" alt="Close"/>) on the right and `New` (<img src="src/img/new.svg" height="26" alt="New"/>) on the left. Custom commands could be imported (<img src="src/img/import.svg" height="26" alt="Close"/>) and exported (<img src="src/img/export.svg" height="26" alt="Close"/>) from here.

Built-in commands include `/add`, `/list`, `/error`, `/session` (opens the [sessions dialog](#session)), `/new` (starts a new session and keeps the current one saved), `/delete` or `/del` (deletes the current session and starts a new one), and `/skills` or `/skill` (opens the [Skills panel](#skills)).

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

Custom command can include system commands. Example:

```
summarise @{{page}}
```

This will send the content of the page from current active tab to the AI with a requiest to generate a summary.

`New` (<img src="src/img/new.svg" height="26" alt="New"/>) and `edit` (<img src="src/img/edit.svg" height="26" alt="Edit"/>) will open a simple editor:

<img src="media/editor.png" height="500" alt="Editor" title="Editor"/>


# Options

## General Settings

<img src="media/options.png" width="1200" alt="Options"/>

<img src="media/default_temp.png" width="250" alt="Temperature" title="Temperature"/> Use temperature slider to set default temperature, adjustable anytime from the [Ribbon](#ribbon). The short description is: the lower the value, the stricter the response; conversely, a higher value allows for a more relaxed and creative outcome. If you're interested in learning more about temperature, here is a [helpful article](https://www.hopsworks.ai/dictionary/llm-temperature), or you can simply Google it.

### Export All / Import All

The `Export All` and `Import All` buttons in the General Settings ribbon move your settings, user prompts and functions together in one file. Chat sessions, caches and other transient data are not included. Importing first validates the whole file, then asks for confirmation, and finally replaces only the collections present in it; anything absent from the file stays as it is. A file that fails validation, or a cancelled confirmation, changes nothing. The per-section buttons are labelled `Export Prompts` / `Import Prompts` and `Export Functions` / `Import Functions`; they continue to handle only their own collection.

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

Add the end point used to query the LLM. Use the buttons to `add` ( <img src="src/img/add.svg" height="25" alt="Add" title="Add"/> ), `delete` ( <img src="src/img/remove.svg" height="25" alt="Remove" title="Remove"/> ), `delete all` ( <img src="src/img/remove-all.svg" height="25" alt="Remove All" title="Remove All"/> ) `sort ascending` ( <img src="src/img/a-z.svg" height="25" alt="Sort Asc" title="Sort Asc"/> ) or `descending` ( <img src="src/img/z-a.svg" height="25" alt="Sort Desc" title="Sort Desc"/> ), and `copy` ( <img src="src/img/copy.svg" height="25" alt="Copy" title="Copy"/> ).

Check if the provided url is accessible using the `test connection` button ( <img src="src/img/testnet.svg" height="25" alt="test connection" title="test connection"/> )

The model list, determined by the endpoint, includes an additional reload button ( <img src="src/img/reload.svg" height="25" alt="Reload" title="Reload"/> ). Reloading reads the endpoint currently selected in the End Point list without saving it, so a newly added endpoint can be tried before `Save`. Deleting or adding models is not possible within this interface and depends on the associated tool.

#### Models

If [Ollama](https://ollama.com/) is defined as [End Point](#end-points), Model list will be automatically populated. Open the list and click the preferable model. You can temporary change it from the [Menu](#menu) in the [Ribbon](#ribbon).

#### Generative Model

Optional (default: undefined). If set, it will be used internally, for example to generate a session title. As models vary, experiments may help measure its effectiveness.

#### Decision Model

Off by default. A decision model answers the extension's structured yes/no, choice and scoring requests through Ollama System One. This requires Ollama 0.40.6 or later. Only models with the `decision` capability are listed; Ollama rejects other models. A weaker decision model makes worse decisions. Cloud decision models use your Ollama cloud quota.

### Document Converter

If a valid URL is provided, documents dropped into the panel will be converted based on the API used. One particularly capable option available for local use is [tika](https://hub.docker.com/r/apache/tika), which supports multiple languages and can be easily installed as a Docker or Podman image. Users can choose any other tool that returns plain text, based on their preference.

### Functions (Tools)

> [!WARNING]
> External tools are deprecated and will be removed in a future release. Open **Functions** and select **Export Functions** to save a copy of your function definitions.

![User Commands](media/functions.png)

> ![Note]
> This is experimental

Similar to [User Prompts](#user-prompts) container for [tool & functions](https://platform.openai.com/docs/guides/agents#tools). Here are all the tools your system has ready to serve.

As defined in OpenAI's specification, tools are defined functionalities the model can access to perform specific tasks beyond its typical capabilities. They act as interfaces to external systems or functions, enabling the model to execute commands, retrieve data, or perform calculations directly.

When a tool is included, during interaction, if the model determines a tool's usage is needed, it can call the tool with the specified parameters, facilitating tasks like accessing a database or invoking a web service.

Tools enhance the model's utility, allowing it to handle complex scenarios by integrating real-time data or operations that require exact execution, thus expanding its practical applications beyond generating text to include dynamic data manipulation.

> [!Note]
> A tool runs only if the exact name was offered to the model on the request that produced the reply. This holds for streamed replies, follow-up rounds and retries. With tools off, or with a model that does not support tools, no tool runs. An unknown name is rejected before any page read, navigation or external request.

Built-in tools such as `get_tab_info` are supplied by the extension. The Functions settings are for external tools.

> [!Note]
> As per [Llama3 documentation](https://www.llama.com/docs/model-cards-and-prompt-formats/llama3_1/#-tool-calling-(8b/70b/405b)-): *We recommend using Llama 70B-instruct or Llama 405B-instruct for applications that combine conversation and tool calling. **Llama 8B-Instruct can not reliably maintain a conversation alongside tool calling definitions**.*

#### Definition

[OpenAI Documentation](https://platform.openai.com/docs/guides/function-calling?api-mode=responses) provide description of definition structure. The extension includes the available definitions when tools are enabled and the model supports them.

#### External tools (deprecated)

> [!Warning]
> External tools are deprecated and will be removed in a future release. You can continue using configured endpoints during deprecation.

After an extension update, if you have configured functions, a reminder opens the Functions section. Tick **Do not show this message again** or use **Export Functions** to stop future reminders.

The **External tools** field on the options page holds an endpoint URL. When the model calls an external function, the call is sent as a POST to that URL followed by the function name as a single path segment. Use the final HTTP or HTTPS endpoint. The extension rejects redirects, path separators and dot segments.

For those seeking ideas on implementing the functions, I've created a small project available [here](https://github.com/ivostoykov/llmTools). It can be used "as is" or modified to suit specific needs. For any suggestions, issues, or assistance related to this project, please use the project's own [issue tracking system](https://github.com/ivostoykov/llmTools/issues).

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

Each user command nas a `Name`, `Description` and `Body`. The command itselt is the name in lowercase with underscore for the spaces (see [Commands](#Commands) for more information)

# Troubleshoot

After installing or updating [Ollama](https://ollama.com/) it is likely to hit [403 Forbidden error](https://en.wikipedia.org/wiki/HTTP_403). In this case follow the instruction below.

## Ollama

### 403 Error

1. Edit Ollama service
```
sudo nano /etc/systemd/system/ollama.service
```
or with the preferable editor, i.e.:
```
sudo vim /etc/systemd/system/ollama.service
```

2. Add this line in the mentioned section

```
[Service]
Environment="OLLAMA_ORIGINS=*"
```
3. Save and exit
4. restart the service

```
sudo systemctl daemon-reload && sudo systemctl restart ollama
```

## Skills

Select **Skills** in the sidebar or enter `/skills` (alias `/skill`) on its own to manage reusable instructions. The command keeps any streaming reply running. Select **New skill** (➕) and enter a unique name, a description of when to use the skill, and its instructions in Markdown. Names use up to 64 lowercase letters, digits and single hyphens between words. Descriptions can be up to 1,024 characters.

Select the import button (labelled **Import SKILL.md**) to load one Markdown file from disk. When the file starts with a `---` frontmatter block, its `name` and `description` fill the editor and the remaining text becomes the instructions unchanged; the editor opens for review and nothing is saved until you select **Save skill** (💾). Files over 256 KiB, empty files and files that cannot be read are rejected.

Use ✏️ to view or edit a skill, or select 🗑️ and confirm with ✔ to remove it. Saved skills are available when you reopen the sidebar or start a new session.

Models that support tools receive saved skill names and descriptions with each chat request. The model can ignore the catalogue or call `read_skill` to read the instructions for a relevant skill. This works with the sidebar Tools toggle off. Turn it on to let the model use ordinary tools alongside Skills.

To select a skill explicitly, type `$` at the start of a line or after a space. Keep typing to filter by name or description. Use the arrow keys to highlight a skill and press Tab to confirm, or Escape to dismiss the list. Delete the inserted `$name` token to remove the selection. Only a confirmed suggestion selects a skill. Explicit selections work with any chat model and apply to the next prompt.

With more than ten saved skills, the optional decision model can shortlist up to six using your request and recent conversation. The shortlist can be empty, and explicitly selected skills are always included. If the decision model is disabled, unavailable or returns an unusable result, the chat model receives the full catalogue.
