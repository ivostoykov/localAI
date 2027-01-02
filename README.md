# localAI

### Use local AI within the browser

![alt text](media/localAI.png)


## What is localAI?

localAI is a browser extension for Chrome and Firefox that adds a chat sidebar for [Ollama](https://ollama.com). Ask about the page you're reading, a selection or an image without copying text between windows.

## Why use it?

With a local model, your prompts and page text are processed on your own computer. You choose the model, and web searches and links need your approval. It's free and open source.

### Key Benefits:

* **Local Control:** Conversations, custom prompts, skills and scripts are stored only in your browser, and you can delete any session or all of them. Settings use the browser's sync storage, so your browser account may hold a copy if sync is on. Prompts and page content go to the AI endpoint you configure. They go elsewhere only if you use cloud models, web search, links, a document converter or dictation. See the [privacy policy](privacy.md).
* **Isolated Sidebar:** Chat history and prompt typing stay inside the extension frame. See [The panel](documentation.md#the-panel) for recovery and browser differences.
* **Task Assistance:** Need summaries or quick insights? LocalAI helps with tasks using the information in your active tab.
* **Attach Images:** Right-click an image and choose **Local AI → Attach Image** to attach a screenshot of its visible area. Only the viewport is captured at screen resolution; iframe images and off-screen portions are not included.
* **Web Search:** The AI can use your configured search provider in a temporary background tab. The Local AI pop-up shows the exact query and provider before sending it. One approval covers the search and its result pages. Captcha or consent pages stay open for you to resolve.
* **Read Links:** The AI can open a link in a separate background tab and read it. The pop-up shows the full destination URL. In both tools you can choose `Allow once`, `Cancel` or `Always allow`. See [Always allow web access](documentation.md#always-allow-web-access).
* **Session Tabs:** With a tool-capable model, `list_session_tabs` lists other open tabs sharing this conversation; `read_session_tab_page` reads a listed page on demand. Load the same conversation in both tabs first. See [Session tab tools](documentation.md#session-tab-tools).
* **Dictation (Chrome):** Dictate prompts with microphone access granted to Local AI, not to the web page. Chrome may process the audio online. See [Speech Recognition](documentation.md#speech-recognition).
* **Copy as Markdown:** Copy any AI reply as its original Markdown, including replies restored from history.
* **Markdown Chat History:** User prompts are rendered as Markdown in the chat history, and `Edit` and `Add this prompt as User Command` keep the original prompt text.
* **Sessions Dialog:** The header history button or `/session` opens a dialog listing every saved session by last use with its state (`current`, `open` or `closed`) and last page, and per-row `rename`, `load` and `delete`; `delete all` asks first.
* **Decision Model (optional):** Configure an Ollama System One decision model for structured choices and scores. It is off by default, requires Ollama 0.40.6 or later, and lists only decision-capable models; cloud models use Ollama cloud quota. A weaker model produces weaker decisions, and Ollama rejects non-decision models.
* **Custom Prompts:** Create, store, and execute your own prompts locally for a personalised experience.
* **[Scripts](docs/scripts.md)** let you run your own JavaScript in the current tab. Browse [examples to copy and paste](https://github.com/ivostoykov/localAI-scripts). Test a script with `/script` or name it with `!` in a prompt.
* **MCP Servers:** Connect Local AI to local or hosted MCP servers with a bearer token or OAuth sign-in, choose the tools to offer, approve calls, and switch servers on or off for a conversation from the sidebar. See [MCP Servers](documentation.md#mcp-servers).
* **Skills:** Save reusable instructions as named skills. Select one with `$` in the prompt, or let a tool-capable model read the relevant skill on its own. Manage them in the sidebar panel or in Options. See [Skills](docs/skills.md).
* **Backup and Transfer:** Export your settings, user prompts and skills to one file with `Export All` in the options and restore them with `Import All`. See [Export All / Import All](documentation.md#export-all--import-all).

## What do you need to use it?

Install the browser extension and choose how to reach Ollama.

* **Ollama on this computer (recommended).** Follow the [install guide](docs/install.md) to allow the extension and download a model. You can also sign in to the local Ollama app or CLI to use cloud models without saving an API key in the extension.
* **[Ollama Cloud](docs/install.md#use-ollama-cloud-directly).** Use an API key without installing Ollama or downloading a model. Ollama receives your prompts and page text and charges for usage. The sidebar shows how much of your allowance is used.

With a local endpoint the model picker loads two catalogues.

* **Local** models are fetched from your configured Ollama endpoint `/api/tags`.
* **Cloud** models are fetched from `https://ollama.com/api/tags`.

If Ollama Cloud access is a concern in your environment, note that opening the model list in the sidebar, or refreshing the models in Options, makes that external request. It sends no prompts or page content.

The same local daemon can back other AI tools you already use — [Claude Code](https://docs.ollama.com/integrations/claude-code) (`ollama launch claude`) and [Codex CLI](https://docs.ollama.com/integrations/codex) (`ollama launch codex`, or `codex --oss`) — so one local setup serves all of them.

> [!NOTE]
> **Other local runtimes**
>
> The extension uses Ollama’s own API format. LM Studio and llamafile do not work with it.

## Where to get it?

| | Browser | Extension |
|-|---------|-----------|
| <img src="media/chrome.png" height="48" alt="Chrome"/> | Chrome |  [link](https://chromewebstore.google.com/detail/local-ai-helper/mplpnjanhjddepeecpmjbglbiccdhnfp)|
| <img src="media/ff.png" height="48" alt="Firefox"/> | Firefox |  [link](https://addons.mozilla.org/addon/local-ai-helper/)|

Other Chromium-based browsers that can install extensions from the Chrome Web Store should work too, though some features, such as dictation, depend on the browser.

Many Firefox-based browsers should work too. Browsers that restrict extension storage, such as Tor Browser, may not.

----
> [!IMPORTANT]
>
> If you are a Firefox user, please read [this](ff.md).
>
----


Here is the [documentation](documentation.md) where you can get a deeper understanding.
