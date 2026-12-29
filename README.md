# localAI

### Use local AI within the browser

![alt text](media/localAI.png)


## What is LocalAI?

LocalAI is designed to bridge the gap where traditional tools fall short—offering access to web content, local files, and on-the-go resource fetching.

## Why use it?

If you value privacy but still want the power of LLMs, LocalAI is for you. There’s no need to install applications, deal with configurations, or handle version compatibility issues. It works seamlessly with Chrome, Firefox, and their derivatives.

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
* **MCP Servers:** Connect Local AI to local or hosted MCP servers with a bearer token or OAuth sign-in, choose the tools to offer, approve calls, and switch servers off for a conversation from the sidebar. See [MCP Servers](documentation.md#mcp-servers).
* **Skills:** Save reusable instructions as named skills. Select one with `$` in the prompt, or let a tool-capable model read the relevant skill on its own. Manage them in the sidebar panel or in Options. See [Skills](docs/skills.md).
* **Backup and Transfer:** Export your settings, user prompts and skills to one file with `Export All` in the options and restore them with `Import All`. See [Export All / Import All](documentation.md#export-all--import-all).

## What do you need to use it?

You’ll need enough hardware power, preferably with a GPU.

A local AI tool—these are easy to set up, usually just download and run:

* [Ollama](https://ollama.com/) — the recommended runtime, used as the API endpoint. New to Ollama? Follow the [install guide](docs/install.md) to install it, allow the extension and download a model.

Ollama is local-first: everything runs on your machine, and the same endpoint can serve cloud models when you need more, without reconfiguring the extension or storing API keys in it.

If you use [Ollama Cloud](https://ollama.com/), the preferred setup is still the local Ollama endpoint. Sign in with the Ollama app or CLI first, then keep the extension pointed at your local `/api/*` endpoint. Cloud-tagged models exposed by the signed-in local daemon can then be used without storing API keys in the extension.

The model picker loads two catalogues:

* **Local** models are fetched from your configured Ollama endpoint `/api/tags`.
* **Cloud** models are fetched from `https://ollama.com/api/tags`.

If Ollama Cloud access is a concern in your environment, note that opening the model list in the sidebar, or refreshing the models in Options, makes that external request. It sends no prompts or page content.

The same local daemon can back other AI tools you already use — [Claude Code](https://docs.ollama.com/integrations/claude-code) (`ollama launch claude`) and [Codex CLI](https://docs.ollama.com/integrations/codex) (`ollama launch codex`, or `codex --oss`) — so one local setup serves all of them.

> [!NOTE]
> **Other local runtimes**
>
> Ollama is the default choice. [LM Studio](https://lmstudio.ai/) and [Mozilla LlamaFile](https://github.com/Mozilla-Ocho/llamafile) are the alternative local runtimes this project has worked with.

And the browser extension.

It’s easy—give it a try and let us know your thoughts!

## Where to get it?

| | Browser | Extension |
|-|---------|-----------|
| <img src="media/chrome.png" height="48" alt="Chrome"/> | Chrome |  [link](https://chromewebstore.google.com/detail/local-ai-helper/mplpnjanhjddepeecpmjbglbiccdhnfp)|
| <img src="media/ff.png" height="48" alt="Firefox"/> | Firefox |  [link](https://addons.mozilla.org/addon/local-ai-helper/)|

----
> [!IMPORTANT]
>
> If you are a Firefox user, please read [this](ff.md).
>
----


Here is the [documentation](documentation.md) where you can get a deeper understanding.
