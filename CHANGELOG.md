# Local AI - Changelog

## [1.35.25] - 2027-01-02

### Fixes

- The usage figures no longer overlap the prompt toolbar. The toolbar or status text, the figures and the microphone are now side by side in one row (#262).

## [1.35.24] - 2027-01-02

### New

- The status bar shows the input and output tokens of the last reply, including tool calls (#258).
- With an Ollama Cloud model it also shows how much of your allowance is used: the session and weekly limits, or the amount left. Amber means at least 80% used, red at least 95% (#258).
- Click the figures, or send `/usage` on its own, for exact numbers and reset times (#258).
- The extension asks Ollama for the balance only when a cloud model is selected, at most once a minute for all tabs (#258).

## [1.35.23] - 2027-01-02

### New

- The sidebar keeps its last 50 messages. After the first warning or error, a button in the ribbon opens them in a card, and so does `/showMessages`. `/showMessages 5` shows only the latest five (#257).
- **Use in conversations by default** in Options → MCP Servers decides whether conversations use a server. The **MCP** menu in the sidebar can change it for one conversation (#257).
- The **MCP** menu lists every saved server and says why one cannot be used, for example because its sign-in has expired (#257).

### Changes

- The **MCP** button is visible whenever a server is saved and tools are on (#257).
- The MCP size warning now depends on the model's context. It appears once in a conversation, when the ticked tools use more than a quarter of the context (#257).
- `/error`, `/lastError` and `/lastMessage` open the card, and run only when sent on their own. In a longer prompt they are ordinary text (#257).

### Fixes

- `/lastMessage` shows the right message after a repeated one (#257).
- An open sidebar follows changes to MCP servers in Options straight away (#257).
- Options says that a newly connected server needs at least one ticked tool (#257).

## [1.35.22] - 2026-12-30

### New

- **Ollama Cloud without a local Ollama.** Choose **Ollama Cloud** in the start panel, or enter `https://ollama.com/api/chat` as the endpoint, and save an API key. Ollama receives your prompts and page text and charges for use. Ollama on your own computer stays the recommended choice (#247).
- The key stays in this browser. It is not synced or exported, and it is sent only to `https://ollama.com`. **Remove key** deletes it (#247).
- **Check settings** and **Test connection** report a missing or refused key (#247).
- The sidebar shows **Cloud** beside the model name when the model runs in Ollama Cloud, also through a local Ollama (#247).

### Changes

- With Ollama Cloud and no separate embedding endpoint, the model cannot search earlier messages by meaning, because the service offers no embeddings. Conversations are saved as before (#247).
- The README no longer says that LM Studio and llamafile work. The extension speaks only Ollama's own format (#247).

### Fixes

- Searching earlier messages no longer fails in sessions that used another embedding model (#247).
- Options no longer writes Ctrl+Shift key presses to the browser console (#247).

## [1.35.21] - 2026-12-30

### New

- **Model settings** in Options sets the context size, temperature and other model options for every model and tab. An empty field means automatic (#249).
- **Save as default** in the sidebar's modifiers menu saves that panel's values. Without it, a change applies to that panel only (#249).
- The sidebar warns when a prompt does not fit in the context and Ollama leaves out part of the text, and when the context is nearly full (#249).

### Changes

- Local models now get a context of up to 16,384 tokens by default instead of their maximum. The maximum often did not fit in graphics memory, which made replies slow. Set **Context size** to use more (#249).
- Without a saved temperature, the model's own default applies instead of 0.5. A temperature saved earlier is kept (#249).

### Fixes

- The first reply in a session no longer makes Ollama load the same model again to create the title (#249).
- The **stop** modifier now works. Before, Ollama rejected every prompt that used it (#249).
- The install guide gives the correct download size for Gemma 4 E2B, about 4.6 GB (#249).

## [1.35.20] - 2026-12-30

### Fixes

- When a model asks for several tools in one reply, all of them now run. Before, only the last could run if Ollama sent the requests separately (#250).
- An error from Ollama in the middle of a reply is now shown. Before, it was ignored and the partial text was saved as a complete reply (#250).

## [1.35.19] - 2026-12-29

### New

- A new installation opens Options with a short start panel: install Ollama, check the settings, choose a model (#243).
- **Check settings** in Options says what is missing and how to fix it: website access, the endpoint, a refusal by Ollama (HTTP 403), the model and the optional endpoints. The same check runs after each save and shows only problems; it never blocks saving (#243).
- [Install guide](docs/install.md) for Ollama on Windows, macOS and Linux (#243).

### Changes

- The guide now allows only browser extensions in Ollama instead of `OLLAMA_ORIGINS=*`, which lets any website use it (#243).
- The [Firefox guide](ff.md) is rewritten, with new screenshots (#243).

### Fixes

- **Test connection** on the main endpoint no longer reports success when Ollama refuses the extension (#243).

## [1.35.18] - 2026-12-29

### Changes

- In Options, **Endpoint** and **Embedding Endpoint** are now plain address fields instead of lists. Your current addresses stay. Any others you saved appear in a notice so that you can copy them; they are removed when you next save (#240).
- A new installation starts with the usual local Ollama address, `http://localhost:11434/api/chat` (#240).
- The endpoint, model and webhook lists are gone from the sidebar menu. Choose the model by its name at the top of the sidebar, which now says **Choose a model** until you pick one (#240).

### Fixes

- Saving an address without `http://` or `https://` now shows which field is wrong. Before, Save could do nothing without saying why (#240).

## [1.35.17] - 2026-12-29

### New

- **Sign in (OAuth)** in **Options → MCP Servers** connects to servers that need an account, such as Product Hunt, without pasting a key (#236). See the [guide](documentation.md#worked-example-product-hunt-with-sign-in).
- **Permissions to request** limits what the extension asks the provider for. Left blank, it asks for whatever the server wants, which can include write access (#236).
- **Disconnect** deletes the sign-in and asks the provider to withdraw access where it supports that. Each new sign-in returns the server to **Ask every time** (#236).

### Changes

- New permission `identity`, used only to open the provider's sign-in window (#236).
- An old connection error no longer stays on screen while a new connection is running (#236).

## [1.35.16] - 2026-12-28

### New

- Models can now use tools from your MCP servers. Tick the tools to offer in **Options → MCP Servers**; none is ticked at first, and the page shows how much of the model's context they take (#237). See the [guide](documentation.md#mcp-servers).
- Before a tool runs, a separate window shows the server, the tool and the exact arguments, and you allow it once or refuse. **Allow read-only tools without asking** skips the window for tools the server marks as read-only, unless the request contains text from elsewhere, such as a page or an attachment (#237).
- The **MCP** button in the sidebar switches a server off for one conversation (#237).

### Changes

- While MCP tools are offered, scripts you allowed to run without asking will ask again (#237).

## [1.35.15] - 2026-12-28

### New

- **Options → MCP Servers** connects to local or hosted MCP servers and lists their tools. Tools cannot be used in chat yet (#235). See the [guide](documentation.md#mcp-servers).
- Some servers, such as Product Hunt, refuse browser extensions. **Connect without the Origin header** lets you connect to one you trust. It is off by default and applies only to that server's address (#235).

### Changes

- New permission `declarativeNetRequestWithHostAccess`, used only for the option above (#235).

## [1.35.14] - 2026-12-24

### Fixes

- Text that a page shows but hides from screen readers is no longer lost when the page is read, for example job titles in a LinkedIn search. Where the page also has a copy for screen readers, the text appears once (#231).

### Changes

- Links in the page text no longer carry known tracking parameters, so they take less of the model's context. They still open the same page (#231).

## [1.35.13] - 2026-12-24

### Changes

- The built-in LinkedIn parser is gone: it no longer matched LinkedIn's pages. LinkedIn is now read like any other site. For structured job or profile data, use a script such as `li-job` or `li-profile` from the [example scripts](https://github.com/ivostoykov/localAI-scripts) (#230).

## [1.35.12] - 2026-12-23

### Fixes

- The version watermark no longer shows through prompts and replies in the chat (#226).

## [1.35.11] - 2026-12-23

### Changes

- The rating and GitHub links at the top of the chat are gone. A small card with them appears once, below the third successful reply in a session. × hides it for seven days; following either link hides it for good (#210).
- The card and **Options → Scripts** link to the [example scripts](https://github.com/ivostoykov/localAI-scripts) (#211).

## [1.35.10] - 2026-12-23

### Changes

- Scripts that are enabled but cannot run, because the browser permission or **Allow User Scripts** is missing, now say so in Options, after `/script` and when a prompt names a script. Your choice is kept, and scripts work again once both are back (#207).

## [1.35.9] - 2026-12-23

### Changes

- While the hint box is open, Enter inserts the highlighted item, like Tab, and no longer sends the prompt. A command typed in full takes two Enters: one to confirm it and one to run it (#217).

## [1.35.8] - 2026-12-23

### Fixes

- Firefox: the sidebar lists your scripts after `!` and `/script`. The list was always empty. In both browsers it now also refreshes when you click into the prompt (#221).

## [1.35.7] - 2026-12-23

### Changes

- Typing `/script` and a space lists your scripts; Tab inserts the name. `/script !name` now works like `/script name`, and no suggestions open while you type the parameters (#216).

## [1.35.6] - 2026-12-23

### Fixes

- The `/help` popup takes at most half the sidebar height and its command list scrolls, with the mouse or the keyboard. Its top and close button are no longer cut off (#215).

## [1.35.5] - 2026-12-23

### Changes

- Esc no longer closes the sidebar, pinned or not. It still stops a streaming reply, cancels element selection and closes suggestions, dialogs and editors. The Options label is now `Pin sidebar (outside clicks do not close it)` (#214).

## [1.35.4] - 2026-12-23

### New

- `/unpin` lets outside clicks and Esc close the sidebar. `/pin` now always pins it instead of toggling (#208).

### Changes

- Pinning is now one saved setting for every tab. The Options checkbox `Close Sidebar when clicking outside` is now `Pin sidebar (outside clicks and Esc do not close it)`, with the opposite meaning. Your saved choice is kept, and `/pin` and `/unpin` change the same setting (#208).
- The sidebar is pinned by default. This applies only where no choice has been saved (#208).
- The close button no longer unpins the sidebar (#208).

### Removed

- The pin button on the ribbon and the temporary pinned state behind it (#208).

## [1.35.3] - 2026-12-23

### Removed

- The `Close after Send To` and `Close Sidebar after copy` checkboxes in Options. Neither had any effect. Values saved by earlier versions are ignored (#209).

## [1.35.2] - 2026-12-18

### Changes

- **Scripts.** Remembered grants (This browser session, Always) now work after the first message of a session. Each stored turn records whether it came from outside text. A named script skips the dialog while the context sent to the model holds only typed prompts and their replies. Page content, attachments (including `/script` results), recipe results, and tool or script output still force the dialog, and so does every reply built on them. Messages saved before this version count as outside. Firefox still offers Allow once only (#203).

## [1.35.1] - 2026-12-18

### New

- Press Esc with focus in the sidebar to stop a streaming reply. If suggestions are open, the first press closes them. Holding Esc cannot close the sidebar after the abort. The button now reads `Abort (Esc)` (#204).
- `/clear` is an alias for `/new` (#204).

## [1.35.0] - 2026-12-17

### New

- **Scripts.** Save your own JavaScript in Options → Scripts and run it in the current tab through the browser's `userScripts` API (Chrome 135+ with "Allow User Scripts" on in the extension details, Firefox 153+). The permission is optional and asked for when you enable scripts. See [Scripts](docs/scripts.md) (#181).
  - Each script is offered to a tool-capable model as its own tool. Name one with `!name` in the prompt (with suggestions), or let the model pick it.
  - Every run the model requests needs your consent in one dialog per reply, showing the script, who asked for it, the parameters and a source hash. A script the model picked by itself always needs Allow once.
  - In Chrome, "Allow remembered grants" (off by default) adds This browser session and Always for scripts you named. A grant skips the dialog only for unchanged source and a context with no outside material (page data, attachments, history, tool output). Turning the option off clears every grant. Firefox offers Allow once only for now.
  - `/script name {"key":"value"}`, sent on its own, runs a script straight away and attaches its result to the next prompt as a removable chip. Parameters and schemas are strict JSON; errors explain the expected form.
  - A local run log (90 days, up to 1,000 entries, no results stored) in Options and per session in the sidebar menu, with JSON export.
  - Scripts are included in Export All / Import All. Importing scripts clears their grants.

### Removed

- The one-off Functions removal notice from 1.33.0, its settings flags and the remaining Functions code. On update, leftover Functions definitions and the old Functions endpoint setting are deleted (#175).

## [1.34.7] - 2026-12-09

### Removed

- The `@{{…}}` prompt placeholders (`@{{page}}`, `@{{now}}`, `@{{today}}`, `@{{time}}`, `@{{dump}}`, `@{{debug}}`, `@{{nodebug}}`, `@{{tools}}`, `@{{notools}}`, `@{{help}}` and `@{{?}}`) and the `@` hint list. A typed `@{{page}}` is now sent to the model as plain text. Ask the model to read the page instead (page tools); every request already carries the current date and time (#198).

### Changes

- New `/dump` command. It writes the last reply's raw model response to the console. A reply keeps its raw response only when Debug was on; otherwise `/dump` says so (#198).
- `/debug` and `/nodebug` now work. They switch the Debug option, the same setting as the Options checkbox, without a reload. An open Options page and the sidebar Debug button follow the change (#198).

## [1.34.6] - 2026-12-09

### Changes

- New `/close` command. Sent on its own, it hides the panel, as the close button in the ribbon does. A reply in progress continues in the background. Any other text with it, for example `/close foo`, is sent to the model as ordinary text (#197).

## [1.34.5] - 2026-12-06

### Fixes

- After a reply finishes, is aborted or fails, the prompt has focus again, so you can type straight away. Focus stays put if you have moved to the page or opened a dialog in the sidebar (#195).
- The prompt no longer jumps to a fixed tall size when it gets focus, which covered the end of long replies. It now grows with its text up to 40% of the panel height and then scrolls (#195).

## [1.34.4] - 2026-12-06

### Changes

- When an action is blocked because something on the page covers the sidebar, the panel is brought back to the front and the message says to try again. The details go to the console: the page console lists the likely covering elements (top-layer elements, including those in other extensions' shadow roots in Chrome, and what sits under the panel), and the sidebar console logs the blocked action and the visibility state. The report runs at most once every two seconds (#187).

## [1.34.3] - 2026-12-06

### Fixes

- Editing a prompt now removes that prompt, its reply and every later turn from the saved session and the session memory, as it already did on screen. Before, only the prompt was removed, and the old reply came back on the next send and went to the model as history (#188).
- Edit is refused with a warning, and nothing is changed, while a reply is still streaming or when the prompt cannot be matched to the saved session (#188).

## [1.34.2] - 2026-12-06

### Changes

- New command `/options` (also `/option` and `/opt`) opens the Options page. Like the other session commands, it runs only when it is the whole prompt (#189).

## [1.34.1] - 2026-12-06

### Fixes

- Send is no longer blocked with "The sidebar is not fully visible" when another extension, such as KeePassXC-Browser, puts an invisible layer over the page. The open panel now sits in the browser's top layer and moves back to the top when you click or focus it. It also sits above the page's own dialogs while open (#186).

## [1.34.0] - 2026-12-05

### Changes

- A skill can carry a read-only extraction recipe: a fenced `lai-recipe` JSON block that lists page patterns and the fields to read. An invalid recipe is refused on save or import with the reason (#165).
- The **▶** button on a skill row runs its recipe on the current page, only when the page matches. The panel shows a bounded preview with **Attach** and **Discard**; an attached result goes to the next prompt as labelled reference material and survives a background restart for ten minutes. Nothing else runs a recipe (#165).
- The Skills guide in `docs/skills.md` has a Recipes section (#165).
- New commands copy or download the active session: `/copy` and `/copy_md` copy it as plain text or Markdown, `/export` (`/exp`) and `/export_md` (`/exp_md`) save it as `<title>_YYYYMMDD.txt` or `.md`. The model's reasoning, page context and tool output are left out; attachments sent from now on are listed by name (#179).

### Fixes

- The background console helpers work again: `dbHelpers.getSessions()` and `dbHelpers.dump()` read the real session list, and `debugShowMemory()` without an id shows the most recently used session (#180).

## [1.33.0] - 2026-12-04

### Removed

- External tools (Functions), deprecated in 1.31.15, have been removed: the Options Functions section, its import and export, the **External tools** endpoint setting and the external tool calls. Built-in tools and `read_skill` work as before (#164).
- Export All no longer includes functions. Import All still accepts older files that contain them and ignores that part (#164).

### Changes

- After the update, users who still have stored functions see a one-off notice with **Download functions (JSON)** and **Delete stored functions**. Closing it keeps the data (#164).

## [1.32.0] - 2026-12-04

### Fixes

- The prompt suggestion list for `$`, `/` and `@` shows several rows instead of one, and the input keeps at least three lines (#172).

### Changes

- The sidebar Skills button lets you create, view, edit and delete reusable Markdown instructions (#147).
- Added `/skills` (`/skill`), the `/del` alias for `/delete`, and pictogram controls in the Skills panel (#157).
- Tool-capable chat models can discover Skills by name and description and read relevant instructions on demand (#149).
- Skills can import one SKILL.md file: `name` and `description` from frontmatter prefill the editor and the body stays unchanged until the user saves (#148).
- Type `$` in the composer and confirm a suggestion to use that skill with any chat model (#150).
- With more than ten saved skills, the optional decision model can shortlist relevant skills for chat (#151).
- Options has a Skills section to create, edit, delete, import several SKILL.md files and export skills; Export All / Import All now include skills, and changes appear in the sidebar without a reload (#163).
- New Skills guide in `docs/skills.md`, linked from the README and the documentation (#169).
- Each Skills panel row shows the name and actions on one line; delete asks for confirmation inline on that row (#167).

## [1.31.17] - 2026-12-02

### Fixes

- Insert Prompt now opens the predefined prompt picker and keeps it within the sidebar at narrow widths (#146).

### Changes

- Removed the outer sidebar margin and obsolete commented-out CSS (#146).

## [1.31.16] - 2026-11-30

### Changes

- New `/new` and `/delete` prompt commands: `/new` starts a session like `+`, and `/delete` deletes the current session after aborting a streaming reply, then starts a new one like `♻` → `✓`. Both are matched only as the whole prompt, in any case; `/delete now` and `/new idea` are left unsent with a hint. A custom command named `new` or `delete` is now shadowed by the system command and marked in the hint box, `/list` and `/help` (#142).
- Session deletion now reports whether it happened. A failed deletion leaves the conversation and the session record untouched and shows an error, and a sessions-dialog row is kept when its delete fails (#142).

## [1.31.15] - 2026-11-30

### Changes

- After an extension update, users with configured external functions see a deprecation reminder in the Functions section. They can stop future reminders by ticking the checkbox or exporting their functions (#143).

## [1.31.14] - 2026-11-29

### Fixes

- Chrome Web Store package republished with the Chrome manifest; 1.31.13 was uploaded with the Firefox manifest, so Chrome started no background worker and the toolbar icon did not open the sidebar. No code changes.

## [1.31.13] - 2026-11-29

### Fixes

- Copy now works in the Chrome sidebar for code blocks, plain text and Markdown. Code blocks show a tick on success, and the sidebar reports clipboard errors (#139).

### Changes

- The tool functions toggle now sits next to the thinking toggle in the ribbon (#139).

## [1.31.12] - 2026-11-28

### Changes

- The two SVG icons around the ribbon session title are now text characters: `+` starts a new session and `♻` deletes the current session after the inline confirmation. Both use the title's font and colour and darken on hover, with the disabled state unchanged. The unused plus, recycle and history SVGs are removed, and the documentation image links point to `src/img/` (#137).

## [1.31.11] - 2026-11-28

### Changes

- The session title at the bottom centre of the ribbon is now the session control: `+` starts a new session, clicking the title opens the sessions dialog, and a bin deletes the current session after an inline `Delete? ✓ ✗` confirmation. The bin is dimmed with the tooltip `No session to delete` until the active session has a stored record. The cog menu's renamed `Delete Current Session` uses the same confirmation. The separate New Session, Session history and Delete Current Session ribbon buttons are removed (#135).

## [1.31.10] - 2026-11-27

### Changes

- The background console now traces IndexedDB initialisation while Debug is on: the database name and requested version, the caller (`startup`, `getContext`, ...), an attempt number that tells a retry from the first attempt, blocked opens, the upgrade window with its old and new versions, upgrade aborts and errors, and the resulting version. Lines written at startup are held until the Debug setting has been read. With Debug off, a failed open still writes one line with the error name, message, caller and attempt. The traces contain no prompts, page URLs, session ids or stored records (#118).

## [1.31.9] - 2026-11-27

### Changes

- Use the arrows beside long User and AI messages to jump to the end of the conversation or to the start of a message that is partly out of view. Jumping to the end follows replies as they stream (#131).

## [1.31.8] - 2026-11-27

### Changes

- The active session's title is shown at the bottom centre of the ribbon. A long title is shortened with an ellipsis and the full title is available in its tooltip; it reads `New session` until the session has a stored title (#130).

## [1.31.7] - 2026-11-26

### Changes

- Microphone access is requested in a small Local AI pop-up window instead of a new tab. After you allow it, the pop-up closes and you return to the original tab (#128).

## [1.31.6] - 2026-11-26

### Fixes

- Dictation works again in Chrome, including on sites that block the microphone. Speech recognition runs in Local AI's own background page; on first use a Local AI tab asks for microphone access (#122).
- Speech errors are logged as well as shown (#122).

### Changes

- The microphone is hidden in browsers without supported speech recognition, such as Firefox (#122).

## [1.31.5] - 2026-11-26

### Fixes

- Pages with cross-origin frames no longer report an "Access denied to frame!" extension error for each frame (#124).

## [1.31.4] - 2026-11-26

### Fixes

- Web search waits for the results page and each result page to finish loading, instead of reading the previous or blank page (#123).

## [1.31.3] - 2026-11-26

### Fixes

- Reconnecting the sidebar keeps your reading position when the current session is already open (#104).

## [1.31.2] - 2026-11-26

### Fixes

- Includes 1.30.26: a streamed reply no longer pulls the chat back to the bottom after you scroll up (#120).

## [1.31.1] - 2026-11-26

### Fixes

- The panel no longer shows "Local AI could not connect" about 35-40 seconds after opening; it reconnects when the extension background goes idle and restarts (#104).
- The panel's left edge shows a resize cursor again; the grip no longer overlaps the panel, which in Chrome blocked sending with "The sidebar is not fully visible" (#104).
- Launcher and ribbon layout adjusted for the framed panel (#104).
- After the extension is reloaded or updated, tabs that were already open remove their stale panel instead of logging errors; reload the tab to use Local AI again (#104).

## [1.31.0] - 2026-11-26

### Changes

- The sidebar now opens in its own extension frame, keeping chat history and typing separate from the web page (#104).
- The sidebar frame is the only extension resource that web pages can load. Chrome gives it a dynamic URL (#102).
- Local AI recreates the panel if a page removes or hides it and keeps your unsent prompt. Repeated removals delay retries and eventually stop them, with a `!` on the toolbar icon (#104).
- In Chrome, Enter and Delete All are blocked while the panel is covered. Firefox lacks the visibility detection used for this check (#104).
- The panel attempts to reconnect when the extension background restarts (#104).

## [1.30.26] - 2026-11-25 - latest

### Fixes

- A streamed reply no longer pulls the chat back to the bottom after you scroll up; it follows again once you return to the bottom, and the finished reply keeps your position (#120).

## [1.30.25] - 2026-11-23

### Changes

- Removed the unused Firefox `webRequest` permission; the add-on now requests only the access it uses (#102).
- Updated development dependencies, including the test runner and its HTML/CSS tooling. Nothing shipped in the extension changed (#102).

## [1.30.24] - 2026-11-23

### Fixes

- Local AI asks before sending a model-generated search query or opening a link. The shared web access setting covers both, and existing link permission still requires approval for searches (#98).
## [1.30.23] - 2026-11-23

### Fixes

- `Explain Selected with Page Context` sends the selection as the subject of the question in its own `text` block, with the page attached separately as labelled page context. The selection is no longer labelled as a page snippet, and the page context still reaches the model with tools off. If the page cannot be extracted, the selection is explained without the attachment (#106).

## [1.30.22] - 2026-11-23

### Fixes

- Chat history is rendered only while the panel is open and removed from the page when it closes. Menu and click-out handling has been reworked (#103).

## [1.30.21] - 2026-11-23

### Fixes

- Debug logging now decides whether full request messages, model replies, tool arguments and results, and file contents reach the console. With it off, only summary error messages are logged and payloads are neither serialised nor forwarded; turning it off takes effect immediately, without reloading the page (#107).

## [1.30.20] - 2026-11-22

### Fixes

- Markdown links open only HTTP, HTTPS and mailto destinations. Other schemes are displayed as text (#99).

## [1.30.19] - 2026-11-22

### Fixes

- Command names and descriptions, help entries and aborted-reply notices are rendered as plain text, so pasted or imported markup is displayed literally (#101).

## [1.30.18] - 2026-11-22

### Fixes

- Only your chat or Options instructions receive the system role. Page summaries, attachment summaries and condensed history are supplied as reference material (#105).

## [1.30.17] - 2026-11-22

### Fixes

- Attached HTML files are parsed in a separate, inert document before their text is extracted (#100).

## [1.30.16] - 2026-11-22

### Fixes

- A tool call now runs only when the exact tool name was offered on the request that produced the reply. This covers streamed replies, follow-up rounds and retries. With tools off or an unsupported model, no tool runs. Unknown names are rejected before any read, navigation or external request, and external tool requests must stay within the configured endpoint (#97)

### Changes

- External tools are deprecated and will be removed in a future release. The options page shows a notice. Configured external tools keep working during deprecation (#97)

## [1.30.15] - 2026-11-18

### Changes

- Removed the "Insert in page" button from chat messages; use Copy and paste instead (#95)

### Fixes

- Copy and Copy as Markdown on an AI reply now copy the answer only, without the Thought block or its reasoning; a reply with only reasoning shows a warning instead of copying (#95)

## [1.30.14] - 2026-11-16

### Fixes

- The header icons and their spacing now shrink with the panel width instead of crowding together; from about 440px wide the header looks as before (#93)

## [1.30.13] - 2026-11-16

### Fixes

- The "Rate this extension" and "Star on GitHub" links now sit in a strip directly under the header while the chat is empty, so the prompt area no longer covers them; they disappear once the chat has messages (#87)

## [1.30.12] - 2026-11-16

### Features

- New context-menu item **Local AI → Attach Image**: right-click an image to attach a screenshot of what you see. Only the visible part of the page is captured, at screen resolution; images inside frames are not supported (#84)

## [1.30.11] - 2026-11-16

### Changes

- The empty chat shows "Rate this extension" and "Star on GitHub" links below the version; the rating link opens the add-on page for your browser (Firefox Add-ons or the Chrome Web Store) (#87)

## [1.30.10] - 2026-11-16

### Fixes

- Web searches now use a separate background tab per run and close it after results are prepared; captcha or consent pages stay open and trigger a warning in the originating tab (#85)

## [1.30.9] - 2026-11-16

### Fixes

- Confirming "delete all" in the sessions dialog now closes the dialog once every session is deleted; if deletion fails, the dialog stays open and shows the error (#86)

## [1.30.8] - 2026-11-15

### Fixes

- Clicking an attachment icon deletes it on the first click; pressing on the icon no longer takes focus from the prompt, so the input area does not shrink under the pointer (#77)
- Attachment icons can be reached with Tab and deleted with Enter or Space; screen readers announce them as "Delete attachment"

## [1.30.7] - 2026-11-15

### Fixes

- Deleted attachments stay removed when a session has no messages, and the empty attachment ribbon closes. (#76)

## [1.30.6] - 2026-11-15

### Changes

- "Insert Selected into Prompt" wraps the selection in a fenced `text` block on its own line, so the quoted page text stays separate from your own words and keeps its layout; the cursor is placed below the block (#75)

### Fixes

- Code blocks close only on a fence of the same kind and at least the same length as the one that opened them, so a block quoting a shorter fence renders as one block
- Lines starting with backticks inside a code block are no longer split by extra blank lines

## [1.30.5] - 2026-11-15

### Fixes

- Selection highlights now clear reliably, including inside same-origin frames. (#73)

## [1.30.4] - 2026-11-15

### Fixes

- Text selected on a page and sent through the context menu keeps its line breaks in "Insert Selected into Prompt", "Send Selected" and "Explain"; previously it arrived as a single line (#74)
- Runs of blank lines in the selection are reduced to one and repeated spaces inside a line are collapsed

## [1.30.3] - 2026-11-15

### Fixes

- Fixed repeated page start-up causing selection highlights to remain on elements. (#72)

## [1.30.2] - 2026-11-13

### Maintenance

- Removed the start-up clean-up of the `activeModel` storage key left by builds before 1.29; it was temporary since 1.29.60 and scheduled for removal in 1.30

## [1.30.1] - 2026-11-13

### Sessions

- The session history menu is replaced by a sessions dialog, opened from the header history button or with the new `/session` command (#64)
- Sessions are listed by last use, newest first, each with its state (`current`, `open` in another tab, or `closed`) and the domain and title of its last page
- Each row has `rename`, `load` and `delete`; clicking the title loads the session
- `delete all` now asks for confirmation

## [1.29.100] - 2026-11-13

### Sessions

- Each session now remembers the domain and title of the page its last prompt was sent from; no full address is stored (#63)
- Groundwork for the sessions dialog: the panel can ask which sessions are currently open in a tab. No visible change yet

## [1.29.99] - 2026-11-13

### Tools

- New `list_session_tabs` and `read_session_tab_page` tools: with a tool-capable model, a conversation loaded in several tabs can list the other tabs sharing it and read one of their pages on demand (#62)
- Only tabs bound to the same session are reachable; closed, discarded or unreachable tabs return a status message and are never reopened

## [1.29.98] - 2026-11-13

### Sessions

- A panel whose session was continued in another tab now catches up when its tab is shown or focused again: the new turns are added under an `Added from another tab` marker, without a reload (#61)
- The marker is view-only and disappears after a reload or a history restore; an aborted or unsent reply shown only in that panel is kept

## [1.29.97] - 2026-11-12

### Page extraction

- Page content now reports its scope and approximate coverage in the metadata sent to the model, with a note when less than half of the visible page is included (#35)
- LinkedIn job adverts identify their site-specific scope without claiming whole-page coverage
- Web search summaries now state when they have been cut to the existing 2,000-character limit

## [1.29.96] - 2026-11-12

### Chat history

- User prompts are rendered as Markdown in the chat history, identically when submitted and when a session is restored (#41)
- `Edit` and `Add this prompt as User Command` use the original prompt text instead of the rendered text
- Code block titles in user prompts copy the code, as in AI replies

## [1.29.95] - 2026-11-12

### Page extraction

- Inline text is joined using the live computed display, preserving spaces between inline elements while keeping line breaks at block boundaries and `<br>` (#36)
- Inline code is rendered with backticks inside sentences; links spanning inline children are rendered as one Markdown link
- Linked or formatted headings now open sections, including headings without body content

## [1.29.94] - 2026-11-11

### Page extraction

- Lists, tables, code blocks and image descriptions are now sent to the model in the order they appear on the page instead of grouped by type at the end of each section (#37)

## [1.29.93] - 2026-11-11

### Sidebar

- The tools and thinking switches, and the model label, now follow a model or endpoint change made in the sidebar, the Options page or another tab without a page reload (#32)
- A capability check that finishes after the model has changed again no longer overwrites the switch state

## [1.29.92] - 2026-11-11

### Sessions

- Navigating within a tab now restores its panel state, conversation and an in-progress reply without sharing them with another tab (#40)
- Captured page context is refreshed for a different document in the same tab; fragment-only URL changes retain it
- A reply that ends while the next page is loading is shown from the saved conversation; an aborted or failed one keeps its partial text and marker
- Returning to a page through the browser's back/forward cache re-synchronises its panel with the tab's current session

## [1.29.91] - 2026-11-11

### Streaming

- Model streams continue while a page navigation temporarily removes the content script; the completed response is still saved to its chat session (#39)
- Stream delivery is scoped to the prompt request, so an earlier page's reply cannot render into a later page's chat

## [1.29.90] - 2026-11-10

### Dependencies

- Removed the unused `@ankimcp/anki-mcp-server` runtime dependency; nothing in the extension imported it, and its Express/NestJS/MCP SDK tree (including `proxy-addr` 2.0.7, GHSA-jqcg-44mw-7w3h) accounted for most `npm audit` findings. The packaged extension is unchanged

## [1.29.89] - 2026-11-10

### Session Titles

- Generated session titles now discard reasoning leaked into a model's response content and skip truncated title responses (#30)
- Title requests use Ollama's `num_predict` safety limit instead of the ignored `max_tokens` option

## [1.29.88] - 2026-11-10

### Options

- Reload models now reads the endpoint currently selected in Options without saving it first, so a newly chosen server lists its own models before Save (#31)
- The background returns structured errors for missing, invalid and unreachable endpoints and the Options page shows the returned message instead of failing silently; the ribbon keeps its existing message behaviour
- The decision-model availability check runs against the unsaved endpoint and decision-model URL form values, and endpoint overrides are accepted only from the Options page

## [1.29.87] - 2026-11-10

### Accessibility

- Reply action icons are now named buttons that work with keyboard focus and activation; hidden action bars appear when a reply action receives focus (#34)

## [1.29.86] - 2026-11-09

### URL Browsing

- `browse_url` now confirms a settled page's state with the decision model when it is enabled in Options: one choice question classifies the page as `content`, `login wall`, `consent page` or `placeholder`, and a confident answer other than `content` (0.75 or higher) is reported to the model with the page URL instead of the page text (#46)
- A `content` answer, a low-confidence answer and every failure (feature disabled, endpoint unreachable, missing settings, a reply that does not arrive within five seconds or is malformed) keep the current `browse_url` result; the check never delays a cancellation and never turns the feature on by itself
- The page text sent for the check is shortened to a 60 000-byte UTF-8 budget, cut at a character boundary, so non-Latin pages stay under the endpoint's 64 KiB request limit

## [1.29.85] - 2026-11-09

### Options

- Added optional System One decision-model settings, with Ollama-version and model-capability checks (#45)

## [1.29.84] - 2026-11-08

### Models

- A retired or unavailable model now reports the daemon's status and message, for example `deepseek-v4-flash:0731-cloud: 410 Gone – deepseek-v4-flash:0731 was retired on September 25, 2026. Try glm-5.3-flash:cloud.`, instead of the last variant's `400 Bad Request` (#43)
- Model-info resolution probes another candidate only after `404 Not Found`; any other response stops it and is reported with the requested model, the HTTP status and Ollama's error text
- When every candidate is missing, the error reports the exact-name failure rather than the last variant
- A name that already has a tag gains only the `-cloud` routing suffix, and only when it does not already end in `-cloud`; `name:tag:latest` and `name:tag:cloud` are no longer requested, and `-cloud` is never stripped before a request
- Terminal model-info failures (a `410` retirement or a `400` invalid name) are remembered for ten minutes per endpoint and model, so repeat callers and service-worker restarts no longer re-probe a retired model; transient responses such as `401`, `429` or `5xx` stop the probe, report the message and are retried on the next call, and the memory clears on a forced refresh and when the model list is reloaded
- A prompt sent with an unavailable model shows that message in the panel instead of a generic failure

## [1.29.83] - 2026-11-08

### Streaming

- Fixed Abort marking completed reply cards as aborted: only the aborted reply shows the marker, and each reply removes its own Abort and rendering listeners when it completes, fails or is cancelled (#33)
- Cancelled requests now report an aborted status consistently, including when cancellation occurs in the model tool loop (#33)

## [1.29.82] - 2026-11-06

### Sessions and Privacy

- Fixed chat context leaking between tabs (#29): the active session was one browser-wide pointer, so a prompt from one tab could include another tab's earlier turns, page summary or page content, and pending attachments, even though its panel showed an empty history
- Each tab's panel now owns its session; every prompt, image upload and conversation-history tool call names its session explicitly, and the background never picks another tab's session
- Reloading or navigating a page starts the panel with a new, empty session; restoring a session from the list binds it to that tab only
- Stored page content and page summaries are reused only in the tab that captured them, including when the same session is restored in two tabs; such a session keeps only the most recently captured page
- Session saves no longer remove other tabs' new, empty sessions: each save writes only its own session into the latest session list, and the background serialises its session-list updates, so first prompts sent from two tabs at once keep both sessions and histories
- A prompt is stopped with an error if its session cannot be saved, instead of continuing with an unsaved turn
- Empty sessions are removed at start-up only after a day without use
- A panel whose session is deleted from another tab or the Options page clears its history and pending attachments and starts a new session with the next prompt
- `search_conversation_history` with the `current_tab` scope is limited to the current session
- A request without a session, for example from a page loaded before an update, is refused with a message asking to reload the page
- The legacy `activeSessionId` storage key is removed once when the extension starts instead of on every page load

## [1.29.81] - 2026-11-03

### Options

- Added `Export All` and `Import All` to the main Options ribbon: settings, user prompts and functions are exported together in one versioned JSON file (chat sessions and caches are not included)
- `Import All` validates the whole file before writing anything, asks for confirmation, then replaces only the collections present in the file and refreshes the page
- Per-section buttons are relabelled `Export Prompts` / `Import Prompts` and `Export Functions` / `Import Functions`; their behaviour and file format are unchanged
- The `User Commands` menu item is renamed `User Prompts`
- The same file can now be selected again after a cancelled or completed import

## [1.29.80] - 2026-11-03

### Page Content Extraction

- Fixed generic page extraction returning a single block, such as one comment of a discussion thread, as the whole page: the largest-block guess is removed and all matching content regions (`main`, `[role="main"]`, `article`, common content classes) are kept together
- Layout tables (nested, single row or column, or `role="presentation"`) are now read as text instead of being flattened into Markdown tables; unheaded tables of 10 cells or fewer are also read as text, and layout tables with header cells are still rendered as tables
- Content inside an already-extracted list or table is no longer extracted a second time
- Nested lists inside a list item are all kept, including several sibling lists and lists wrapped in another element
- When no main content region is found, or the matching regions only share the page body, the main-content tool returns the whole page marked `CONTENT SCOPE: whole page (no main content region detected)` instead of an error message
- Web search summaries still skip pages without a detected main content region
- Structured content inside list items, such as code blocks and tables, is flattened into the item text; the text is retained but not formatted separately
- The `get_main_content` tool description now states that the whole page, marked with the scope note, is returned when no main content area is detected
- Filtered hidden page content using live computed styles while preserving visible descendants, visible content in `display: contents` wrappers, and zero-size elements
- Preserved ordinary custom elements and their light-DOM text during extension-element cleanup

### Markdown Rendering

- Fixed absolute Markdown links and bare URLs being corrupted by later inline formatting
- Preserved literal URLs and emphasis markers inside inline code, and bold and italic text inside link labels
- Kept bare URLs separate from immediately adjacent inline code and labelled links

### Options

- All four Options sections (General Settings, Filtering, User Commands and Functions) now scroll within the viewport when their content is taller than the window, with the section ribbons kept in place

## [1.29.76] - 2026-10-24

### URL Browsing

- Added the built-in `browse_url` tool: the model can open an absolute http or https URL in an inactive background tab and receive its final URL, title and enhanced content, including links
- Added the `Allow navigation` option (off by default); while off, an extension-owned pop-up window asks before each navigation with `Allow always` (persists the option), `Allow this time` (this one navigation only) and `Cancel`. `Enter` chooses `Allow this time`, `Escape` or closing the window cancels, and an unanswered request is declined after two minutes
- Consent answers are accepted only from that pop-up's own extension page, tab and window for the matching request; messages from web pages or content scripts are rejected, and scripted clicks or key presses in the pop-up are ignored, as is any input in the first moment after the pop-up opens or regains focus
- Pending permission pop-ups are closed when their request ends, including when several requests from the same tab are pending and the tab closes
- Every request is tracked from its first step, and after each awaited step it checks that it was not aborted and that its originating tab is still open; a cancelled request does not save the chat, call the model, open a permission pop-up, save `Allow always` or open a browsing tab
- One browsing tab per prompt's tool loop is created lazily, reused for later calls and closed when the loop completes, is aborted, fails or its originating tab closes; it is kept separate from the web-search tab and from other concurrent requests
- Pages are read after loading once the main content shows no loading indicators and two consecutive extractions agree, within bounded waits; otherwise the result is marked `incomplete`. Redirects, unreachable pages, timeouts, manual tab closure and extraction failures are returned as explicit tool results
- The originating tab is never navigated; current-page tools still read it
- A finishing request no longer removes the abort controller of a newer request from the same tab

### Chat History Actions

- Added "Copy as Markdown" button to AI response cards, positioned after the existing Copy button
- Copies the response's original Markdown, recorded when the response is rendered or a session is restored, so it works with debug logging off; raw debug chunks are used only as a fallback
- When no Markdown source is available, a warning is shown and the clipboard is left unchanged

### Documentation

- Documented `Allow navigation`, the permission pop-up, browsing-tab lifetime and readiness limits, and Copy as Markdown in `README.md`, `documentation.md`, `ff.md` and the privacy notes

### Streaming

- A valid thinking-only final response is again left unrendered; the content streamed so far is used only when the final response is missing, malformed or aborted, so partial answers survive an abort

## [1.29.72] - 2026-04-29

### User Input Controls

- Fixed the mic toggle becoming unreachable while the user input has focus
- Kept the status bar visible during focused input so the existing mic control remains available
- Positioned the user-input ribbon above the left side of the status bar while reserving space for the mic button
- Prevented mouseleave from hiding the user-input ribbon while the textarea still has focus

### Validation

- Live Chrome sidebar validation confirmed the focused input ribbon remains visible and the mic button stays accessible

## [1.29.70] - 2026-04-29

### Ribbon Menus

- Replaced generic dropdown close clicks with explicit menu close helpers for the model picker and session history
- Fixed stale model-list state so clicking the active model closes the picker reliably
- Fixed session-history cleanup so deleting the final session row closes the menu instead of leaving an empty misplaced list
- Simplified sidebar click-out detection around the shadow-root host using the composed event path

### Session Titles

- Moved first-turn title generation to run after `streamEnd` so the user sees the response before title work starts
- Title updates now target the original session id instead of whichever session is active later
- Manual session titles are still protected from automatic overwrites

### Markdown Rendering

- Fixed pipe-table normalisation so one Markdown table renders as one HTML table instead of one table per row
- Table headers and cells now render inline Markdown such as bold labels, italic values, links, and code spans
- Improved inline italic handling for emphasis at the start or end of a text fragment

### Validation

- Added focused `solomd2html` regression coverage for table grouping and inline formatting
- Focused suites pass for `tests/background.test.js`, `tests/ribbon.test.js`, and `tests/solomd2html.test.js`
- Live Chrome sidebar validation confirmed the LinkedIn extraction table renders as one table with the expected rows

## [1.29.65] - 2026-04-21

### Element Attachments

- Fixed `Select And Attach Element` so newly attached snippets are sent in full to the model even on later turns
- Current attachments are now included directly with the model-facing final user message for better model attention
- Separated transient model context from persisted UI chat history so restored sessions show only the user prompt and model answer
- Added a compatibility filter for older sessions that may already contain model-only page or attachment context blocks

### Validation

- Focused background-memory and background regression suites pass at `89/89`

## [1.29.63] - 2026-04-19

### Cloud Model Picker

- Cloud models are now fetched live from `ollama.com/api/tags` whenever the picker opens
- Cached cloud data is now used only as a fallback when the live cloud fetch fails
- Cloud tab shows the active model by default when the active model is cloud-routed
- Cloud rows already known by the local daemon are badged without duplicating them in Local
- Removed a stale commented model-switch handler from the ribbon code

### Validation

- Verified live in Chrome against the pinned LinkedIn sidebar: full remote cloud list visible, locally available cloud models badged, active model ticked, and model switching plus prompting working end-to-end
- Focused regression suite now passes at `87/87`

## [1.29.59] - 2026-04-18

### Cloud Model List

- Cloud tab now shows the full Ollama cloud catalogue, not only previously used models
- Last cloud model list update timestamp stored in local storage
- Cloud tab title attribute shows staleness: "Cloud models updated today", "last updated N days ago", or "never loaded — click to refresh"
- Timestamp is written and title updated automatically after every successful cloud fetch

### Model Switch Fix

- Fixed false "Failed to load model" error on every model switch
- Replaced status checks so any 2xx response is treated as success

## [1.29.56] - 2026-04-16

### Session Rename

- Added inline rename button to each session history menu item
- Separated session title to handle properly the click, confirmed on Enter or blur
- Added `renameSession` — saves the new title and prevent later auto-title overwriting
- Session element structure refactored to accommodate the rename button
- Added separate styles for the buttons to distinguish it from each other

### Session Title Generation

- Title generation is now fire-and-forget so it no longer blocks the UI after the first turn
- No longer appends a stale session fragment — the generated title replaces it wholesale
- Added clean raw model output: strips leading `title:` labels, removes punctuation and quotes, limits to 5 words
- Title generation prompt rewritten for plain-word, no-punctuation output
- Title generation temperature lowered to `0.1` and `top_p` to `0.2` for more deterministic title output
- `-cloud` suffix is no longer stripped before the title API call — Ollama uses the full name (e.g. `gpt-oss:120b-cloud`) to route cloud models
- Auto-title is now skipped when `titleManual` is set

### Model Catalogue

- `getModelCatalogue` now accepts an `includeCloud` flag; cloud fetch is isolated so a cloud failure does not block local models
- Catalogue response now carries an `errors` map so callers can distinguish partial failures
- `scope` field added to the cached catalogue (`'local'` or `'all'`) to avoid cache misses when cloud was not originally requested
- `fetchModelCataloguePayload` now accepts a direct `https://.../api/tags` URL in addition to a base API URL
- Cloud model list can be independently refreshed via the new button
- `getModelSummary` and `getModelInfoFromApi` propagate `includeCloud` based on the `-cloud` suffix

### Stream Handling

- Stream Response now accepts an `AbortSignal` and checks `signal.aborted` on each iteration, throwing `AbortError` immediately
- `streamFinished` flag added so the block only cancels the reader on premature exit, not on normal completion
- Early-return guard removed — abort message now always reaches the background

### Debug Helpers

- Added `globalThis.localAIHelpers.getLastRawResponse` and `dumpLastRawResponse` for in-browser debugging
- Now raw response is kept in sync after each chunk and reset
- Noisy stream-chunk debug log replaced with a commented-out block

## [1.29.53] - 2026-04-16

### Abort Handling Fixes

- Fixed abort button having no effect during streaming — early-return guard which is set from the first chunk, blocking the abort message from ever reaching the background
- Fixed `streamAbort` switch case falling due to incorrect case ordering
- Fixed returning early with no content on abort — added fallback when response body carries no content (as abort messages do)
- Fixed Stream Response continuing to process buffered chunks after abort
- Fixed cancelling the reader on normal completion instead of premature exit
- Fixed `streamEnd` being delayed until after title generation — title generation is now fire-and-forget so it no longer blocks the UI notification
- Fixed "no such model" error in session title generation for cloud models — `-cloud` suffix is now stripped before the title-generator API call

## [1.29.50] - 2026-04-14

### Model List Refactor

- The static model-list structure is no longer recreated on every open
- Extracted tab-click and refresh-button handlers into standalone functions and registered them properly
- Model List now receives the full response payload and splits models into local/cloud group once; both panels are targeted and repopulated in place instead of being recreated
- Active tab is now always derived from where the active model lives
- Active Tab is now synced on every list open, not only on tab click
- Bug fixed with refresh button location - now it is resolved from the shadow DOM
- The model list tab resolves now properly on click
- Active model indicator refactored to be consistent
- Guard for missing model name moved before filling the name
- Refresh button spin animation fixed

## [1.29.45] - 2026-04-13

### Models And Ollama Cloud

- Added a provider-aware model catalogue backed by Ollama with cached per-model metadata
- Added grouped local and cloud model browsing in the sidebar and options page
- Added remembered local/cloud model-tab state in the sidebar model picker
- Added a safe cloud fallback state instead of failing when no cloud models are available
- Documented the signed-in local Ollama path for Ollama Cloud usage without storing API keys in the extension

### Context Window

- Added automatic context selection for local models when the active model exposes a context length and the user has not set it manually
- Left cloud models on provider defaults for the first pass

### Streaming

- Added streamed Ollama chat response handling in the background worker
- Added live plain-text progress in the sidebar while a reply is being generated
- Kept the final rich markdown render as a single completion-step render
- Kept raw streamed payloads available for debugging when debug mode is enabled

### Validation

- Added unit coverage for the new model catalogue, automatic context window, and streamed response helpers
- Verified the local/cloud model browser live in Chrome
- Verified the new streamed response behaviour live in Chrome

## [1.29.37] - 2026-03-30

### Message Passing Fixes

- Fixed content-extractor message passing so extracted page content is returned reliably to the worker instead of occasionally resolving to a bare `true`
- Refactored the content-script runtime message handler to use a single response path
- Removed redundant `sendResponse` handling, which now returns extracted content directly

### Context Handling

- Removed duplicated page-context injection for `@{{page}}` so non-tool models no longer receive the same page content twice

## [1.29.34] - 2026-03-29

### Browser-Session Web Search

- Added `search_web` internal tool allowing the LLM to search the web using the user's configured search engine
- Search opens a reusable background tab (visible, non-active) and reuses it across requests — tab ID persisted in `chrome.storage.session`
- Added search engine registry with URL builders, SERP CSS selectors, and URL filters/decoders for DuckDuckGo, Google, and Bing
- Added web search orchestrator handling tab lifecycle, SERP scraping, result page content extraction, captcha/consent detection, and result assembly
- Added search engine setting (default: DuckDuckGo) and search result count setting (default: 3, max: 5) to General Settings
- Fixed save settings in options page not persisting plain values

## [1.29.28] - 2026-03-27

### Bug Fixes

- Fixed internal tools silently returning empty results
- Fixed grouped LinkedIn experience entries mislabelling bare tenure strings
- Fixed emitting multi-paragraph promotional blurbs

## [1.29.27] - 2026-03-27

### LinkedIn Experience Section Normalisation
- Added self-contained LinkedIn profile extractor
- Detects LinkedIn profile pages and replaces the raw section with normalised output
- Handles grouped layout (company header + role list) and standalone layout (role-first entries)
- Uses stable selectors
- Filters "Show all" / "Show less" LinkedIn UI noise
- Updated LinkedIn related content output format

### Page Content — On-Demand Extraction
- Removed eager page-content pre-load on navigation and tab activation
- `@{{page}}` parameter now extracts content fresh from the live DOM at request time
- Page content is persisted to session history only after it is actually sent to the model
- Removed `redundant message handlers
- Simplified page read from session DB only
- Purge stale page storage keys left by earlier installations — called once at service-worker startup; planned for removal after v1.31.x

## [1.29.20] - 2026-03-23
- Fixed content filtering missing some pre-defined elements
- Fixed prompt placeholder bug causing casual empty content
- Other minor fixes

## [1.29.18] - 2026-03-22

### New Features
- Added thinking/reasoning display support for models with thinking capabilities
- Thinking content now rendered as collapsible "🤔 Thought" sections in UI
- Thinking is not stored in database or session history

### Bug Fixes
- Fixed rendering in thinking blocks
- Fixed critical message passing bug preventing proper returning results
- Fixed await async responses bug
- Enhanced tool error messages
- Tool error messages now list available tools to guide model selection
- Fixed on-demand page capture failure during startup
- Fixed thinking-only replies persistence mismatch
- Thinking-only responses now skipped during display to match history persistence behaviour
- Messages without content or tool_calls are not saved to history
- Eliminated unnecessary latency on first page-tool request for uncached tabs
- Removed duplicate functions
- Unified functions with automatic context detection in utils.js
- Detects service worker context
- Automatically uses proper message depending on the execution context

### Code Refactoring
- Fixed functions naming conflicts
- Fixed race condition in model capability detection during model swap
- Centralised some helper functions

### Tests
- Added comprehensive tests (14 test cases)
- Added test for thinking-only response skipping behaviour
- Added test for thinking display when tool_calls present but no content
- Updated existing test to verify thinking-only responses are skipped
- Added test coverage for page-capture functions in sessions.test.js (3 test cases)

## [1.29.15] - 2026-03-18

### Page Data Retrieval Fix
- Fixed "no page available" error when model requests page content with `@{{page}}` placeholder
- Added utility to handle missing or invalid tab IDs with fallback to active tab
- Added utility to validate tabs support content scripts (http/https only)
- Transformed Page Data getter from passive retriever to active data provider
- Added a trigger to capture the page data when data missing
- Added return success/failure status for data capture
- Added tab ID validation at all entry points
- Added capture Page Data message handler in content script
- Imported required script into background service worker
- Added comprehensive test coverage for new validation functions (12 new test cases)
- Fixed storage key mismatch issue caused by undefined tab IDs
- Improved error handling for non-http(s) tabs (chrome://, about:, extension pages)

## [1.29.10] - 2026-03-04

### Thinking Response Handling Fix
- Fixed thinking-only responses causing empty content display in UI
- Thinking-only responses no longer sent to frontend, only logged in worker console
- Added status bar feedback "Thinking completed, awaiting response..." for thinking-only replies
- Simplified frontend extraction logic

## [1.29.08] - 2026-03-03

### Thinking Response Handling
- Fixed `thinking` only responses (without `content`) to be handled properly
- Thinking-only replies are not stored in the history
- Updated the UI response handler rendering `Empty content!` when thinking reply occurs
- Output thinking in worker debug console

## [1.28.98] - 2026-03-01

### Session Title Generation
- Refactored session title generation to execute in background worker after first turn
- Removed redundant message passing between worker and content script for title generation
- Removed obsolete userPrompt message flow and related functions (storeLastGeneratedPrompt, dumpRawContent)
- Added titleGenerated flag to sessions to prevent repeated title generation
- Cleaned up legacy pre-session-handling code
- Added navigation facilitation shortcuts in the options page

### Options Page Enhancements
- Added Title Generator model selector to allow using a different model for generating session titles
- Added Archived Session Retention Period field (days) with 0=forever option
- Added keyboard navigation shortcuts:
  - Ctrl+Home: Jump to first section (General)
  - Ctrl+End: Jump to last section (Functions)
  - Ctrl+Shift+PgUp: Previous section (with wrap-around)
  - Ctrl+Shift+PgDn: Next section (with wrap-around)
  - Ctrl+S: Save settings (existing)
- Added keyboard shortcuts hint panel in sidebar with styled kbd elements

### Session Management
- Session archiving now respects user-defined retention period
- If retention is set to 0, archived sessions are kept forever (no purging)
- If retention is not set, defaults to 2 days (ARCHIVE_RETENTION_DAYS)

## [1.28.97] - 2026-02-28
- Sanitising and bug fixing.

## [1.28.90] - 2026-02-24

### Page Content Filtering Commands
- Added page content filtering command
- Added Page filter toggle button to status bar with text

### Bug Fixes
- Fixed page content extraction message passing
- Added automatic page data refresh on tab activation

## [1.28.87] - 2026-02-22

### Enhanced Content Extraction System
- **Intelligent selective content extraction tools** allowing AI to query specific page elements instead of extracting everything
- **Six new internal tools** for structured page analysis
- **Metadata extraction** from Open Graph tags, JSON-LD, and meta tags including author, publish date, description, and keywords
- **Smart main content detection** using semantic HTML5 elements and heuristics to isolate article content from navigation
- **Structured data preservation** maintaining hierarchy for lists, markdown formatting for tables, and language detection for code blocks
- **Token efficiency gains** of 70-90% for specific queries through selective extraction vs full page dumps
- **Service worker to content script communication** architecture ensuring DOM access whilst maintaining extension security model

### Files Added
- Content extractor module with selective and full-page extraction capabilities
- Console test helpers for validating extraction quality on any webpage
- Comprehensive documentation of extraction tools and usage patterns

## [1.28.82] - 2026-02-22

- **Implemented model metadata caching** to reduce redundant API calls
- **Added dedicated embedding endpoint and model configuration**
- **Reorganised options page into two-column grid layout**
- **Fixed cross-tab contamination**: Page content is now scoped by tab ID to prevent Tab A's content from appearing in Tab B's session
- **IndexedDB schema upgraded** from version 1 to 2 with new EMBEDDINGS store
- **`search_conversation_history`**: Semantic search across conversation history with scope
- **`get_conversation_turn`**: Retrieve specific conversation turn by number from current session
- **`list_recent_sessions`**: List recent chat sessions sorted by last access time with titles and timestamps

### Bug Fixes
- Fixed `Cannot read properties of null (reading 'pageContent')` error in internal tools
- Modified internal tools to accept `tabId` parameter
- Added null-safety checks using optional chaining in url and page content tools

### Session Archiving and Cleanup
- **Session timestamps**: Added timestamps to all sessions
- **Archive system**: Implemented session archiving with 2-day retention policy

## [1.28.73] - 2026-02-18

- Added command hint box above the input area, triggered by `/` (slash commands) or `@` (context placeholders)
- Hint box filters the matching list as the user types and hides on non-matching input
- Arrow keys navigate the list; Tab appends the completion suffix; Escape dismisses
- Fixed `rootElement.getElementById` error in `getARIAContext` — replaced with `querySelector`
- Fixed missing closing bracket and misplaced `return` in `getARIAContext`
- Fixed typo `$err.message` → `err.message` in `getARIAContext` error handler

## [1.28.58] - 2026-02-15

- Refactored the session management.
- Refactored context management.
- Split UI and context history for clarity
- Added additional commands to user input
- Added internal tool call handling for page browsing
- Separated internal from user tools (external resources)
- Added global page filtering to reduce context noise
- Added per domain filtering for fine-tuning what page content will be included in the context
- Added image format validation using magic byte detection to prevent misidentified file formats
- Added support for GIF images alongside PNG and JPEG formats
- Enhanced image handling to detect actual format regardless of file extension or MIME type
- Fixed issue where WebP images disguised as PNG files would crash Ollama's llava:7b model
- Improved error messages for unsupported image formats

## [1.28.28] - 2025-08-04

- bug preventing communication with the server fixed

## [1.28.25] - 2025-08-01

- Action ribbon is now globally available and supports injecting predefined prompts even when the input area is inactive.
- Fixed an issue where menus could unexpectedly close.
- The "Thinking Mode" button now checks whether the active model supports thinking mode.
- The "Tools Mode" button now verifies if the active model can handle external tools.

## [1.28.22] - 2025-07-18

- Added new prompt area button ribbon for quick access to features
- Added quick prompt menu for direct prompt injection
    - Included prompt filter for easy prompt search by name
    - Enabled quick access to stored prompts with enhanced manipulation options
- Added library button (reserved for future use)
- Added erase button to clear the user input area

## [1.28.15] 2025-07-12

- Added hot reload after extension update.
- Removed redundant snippets

## [1.28.10] 2025-07-11

- Added more information in the background messages logged in the front space
- Simplified the log entry by shortening the location.
- Refactored messaging communication to mitigate "The message port closed before a response was received." messages.
- Removed redundant snippets.

## [1.28.05] 2025-07-10

- Added a new command to pull active model information
- Added a new command to show last message
- Added links to documentation for some of the elements
- Added a help menu

## [1.28.0] 2025-07-01
- New extension settings page
- Changes in the General Settings section are detected and the window won't be closed if there are changes not saved yet.
- Added links to the help documentation
- Bug fixes
- Improved model capability detection (if server provides information)
- Documentation updated

## [1.27.93] 2025-06-29
- Model tool usage detection is now available.
- Detection of model thinking capabilities was added.
- Bug fixes

## [1.27.90] 2025-06-28
- Added the ability to switch thinking on or off (available in Ollama).
- Added session name generating calls
- Tool availability is now tied to the session.
- Extension options updated
- Instead of storing status, the model is checked on the fly for tool support. If it supports tools, they’re included; if not, they’re left out.

## [1.27.85] 2025-06-26
- Message exchange bug fixed
- Dynamic setting Model options bug fixed
- Added Help in the main menu
- Added help in the model settings menu

## [1.27.80] 2025-06-25

- Fixed a bug that was duplicating attachment icons
- Refactored model calls to simplify the code base
- Fixed Firefox select element bug when document has iframes
- Added some useful Model modifiers menu

## [1.27.72] 2025-06-12

- Attachments are now visible when the input field is focused.
- AI session title generation has been added.
- The session menu can now be scrolled.
- If a session menu item's title is too long to fit, it will be displayed as a tooltip.

## [1.27.70] 2025-05-20

- Main menu not closing - fixed
- Page content scrapping improved
- Fix problem with changing the model when the active one has been deleted
- Adjusted the list of models.


## [1.27.68] 2025-04-27

- replace session index with unique id
- fixed bug in deleting session by index
- attachment are now kept in the session history
- user input support some markdown formating
- fixed layout to be independent from the layout of the page rendered in the active tab
- fixed `rendering` event to avoid gaps on longer text chunks

## [1.27.60] 2025-04-26

- hooks removed
- undefined context fixed
- overlapping the sidebar fixed

## [1.27.58] 2025-04-25
- Optimised menu button click handlers.
- Added delete individual history record from the history menu
- Separated AbortControllers per‑tab replacing a single global controller/abort flag.
- AbortController now cancels only the current tab’s request.
- Removed obsolete objects and logic.
- Enhanced session management with lazy creation with fallbacks to avoid undefined errors.
- Refactored session storage helpers to handle return of undefined on error.
- Fixed Options storage call.
- Corrected error handling and return values from storage get/set.
- User Import listens for change, and cleans up the element after use.
- Added imports guard against missing file, parses JSON safely, uses proper error variables, and always removes the input.
- Export As File revokes object URL after download, and removes the temporary link element.
- Refactored element positioning calculation.
- Simplified get Line Number used in console messages.
- fixed Recycle Current Session Btn event listener to avoid errors when element is missing.
- Spinner ensure side bar exists before operations, and improved error logging.
- Show Message now catches errors from asynchronously opening the sidebar when displaying messages and logs them to avoid silent failures.
- Restoring Options now displays an error message and falls back to default options if loading stored options fails.
- Extension Main Button now guards against undefined button elements, logs an error, and returns early to avoid appending `undefined`.
- Improved menu close behaviour.
- Fixed session creation logic to correctly identify when no session exists.
- hooks were replaced by tools and functions
- Session now stores the model as well
- Additional menu added to insert selection into the prompt box

## [1.27.45] 2025-04-14

- fixed ordered links rendering bug
- transformed the version label
- fixed rendering event bug
- fixed normalization of markdown source

## [1.27.41] 2025-04-12

- fixed autoscroll
- fixed bug in fonts and colours in some pages
- fixed rendering event bubbling
 - fixed scrolling behaviour separating extension and page scrolling behaviour.
- enhanced rendering of output from reasoning models.

## [1.27.30] 2025-04-06

- Improved event raised by the markdown parser
- Added built-in function allowing to query the active tab URL and loaded page content
- fixed some bugs related to function calls
- optimised function calls
- optimised messages shown to the user for better understanding
- Added dynamic enabling and disabling of the tools for optimisation of the interaction with the AI
- fixed some bugs with chat parts buttons

## [1.27.22] 2025-04-06

- Completely rewrote the session management.
- Added the ability to name session history for easier restoration.
- Synced chat history changes with the active session.
- Redesigned dynamic chat menus.
- Implemented the newest Markdown parser features.
- Introduced internal tool functions for rendering the active page in the current tab.
- Enhanced the options page.
- Improved the import, export, and deletion functions for user commands.
- Improved the import, export, and deletion functions for user tool functions.
- Moved related button from the "General" section to the associated script.
- Designated Ollama as the primary API endpoint, deprecating others.

## [1.24.52] 2025-03-31

- Replaced the Markdown processor to improve output handling.
- Bug fixed

## [1.24.33] 2025-03-29
- Added tool functions to extend LLMs that support them as part of the prompt, such as Llama 3.2.
- Enhanced image functionality: users can now select an image on the page and/or attach an image as context for the prompt.
- Extended user input edit allowing to exeute the prompt again after adjusting contents
- Sync session with the edit
- Added global option to set default prompt temperature.
- Added per-prompt temperature control, temporary until tab reload or user adjustment.
- Documentation page was updated withe the latest changes.
- fixed missing system instructions
- fixed some false error messages
- fixed missing attaching icon for pages and sections
- improved prompt context
- fixed adding images to the prompt

## [1.22.58] 2025-01-30
- Attachments bug fixes
- Custom commands bug fixes
- Accepts selection of multiple page snippets

## [1.22.47] 2024-12-16
- `Select and Send Element` now separate image from text elements and prompt them accordingly. Processing images required LLM that supports it, like llama3.2-vision
- Some bugs were fixed.

## [1.22.37] 2024-12-09
### Options page
- Added `test connection` button
- Added converting binary to text service and point
- Added list of user prompt
- Added ability to add, edit and delete prompts
- Added user prompts import and export
- Added connection check

### Side panel
- Improved injecting active tab's page into the context
- Removed binary content handler and replaced it with converting it to text
- Fixed issues with `Ask AI To Explain Selected` action
- Fixed issues with `Select and Send Element`
- Selected element is not added in the context rather in the user input field
- More than one selection may be added to the context.
- The response is possible to be inserted in element allowing input by point-and-click
- Response formatting parser has some improvements
- Added endpoint for document processing
- A number of bugs fixed
- Improved showing background messages to the user

## [1.17.68] 2024-09-01

- added a new predefined user command - `udump` - sending the raw content to the console with the generated prompt combining all included resources
- added check if any broken extension prevents loading
- added a finite (5) attempts to rebuilt the extension in case anything external breaks it.
- several small bugs fixed

## [1.17.33] 2024-08-27

- copy to clipboard looses formatting was fixed
- AI response now stored as a row content and could be reviewed in the console
- added new predefined user command - `dump` - sending the raw content to the console
- minor bugs fixed
- added information specific for the Firefox speech settings in case of problems

## [1.16.36] 2024-08-20

- Added Speech recognition (sound-to-text or STT)
- Updated documentation

## [1.15.86] 2024-08-15

- Fixed file type check when dropped
- Refactored request JSON composition reducing the iterations
- Improved error reporting
- External resource missing content bug fixed
- Facilitated model change for Ollama API
- Added more menus in the cog button.
- Added `/hook` command to list the available functions available on the given webHook server
- Command `/hook` added to the predefined commands
- Added a status bar providing information about various statuses
- Added separate documentation

## [1.13.3] 2024-07-27

- fixed issue with context menu
- fixed permission issue for external resources call
- resolved issue with calling external resources
- improved error handling and notification for background issues

## [1.12.90] 2024-07-25

* Fixed bug in getting the selection used by "Ask AI to Explain Selected" context menu.
* Fixed bug related to text structure when Select and Send Element is used.
* Simplified communication between frontend and backend.
* Added external resources endpoint calls

## [1.12.3] 2024-07-16
* lost contact with the background when executing some prompts has been fixed.
* Added user commands `import` and `export` to the main menu.
* Added user commands `import` and `export` to the cog menu.

## [1.11.51] 2024-07-15
* some bugs fixed
* added buttons to increase or decrease font-size for individual chat block
* added `new` button to create a custom command from executed prompt.
* chat related buttons positioned better to avoid overlapping the content.

### Custom commands
* fixed a bug preventing change of the command name
* added `edit` to directly load custom command in the editor

## [1.10.13]

### Options
* added multiple API endpoints
* added model list - automatically populated with all available models related with `Ollama`

### UI
* added menu to switch AI API endpoints and models
* added support for custom commands - predefined prompts labelled from the user
* added dynamic help options
* added attachments
* added custom commands related actions - edit, delete, paste, execute


## [1.8.10]

* added contex menu "Explain" with current page context
* changed @{{page}} to represent content
* added @{{source}} to represent html

## [1.7.30]

* added user command import and export
* added session export
* added removing sessions
* added removing user commands
* more buttons in the ribbon


## [1.6.50]

* added user commands
* added user command editor
* added user command list
* added buttons to user command list

## [1.5.90]

* added attachements
