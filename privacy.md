# Privacy Policy for Local AI helper

Effective date: 2 January 2027

This policy covers the Local AI helper browser extension (localAI) for Chrome, Firefox and browsers based on them.

## In short

- The developer receives no data from the extension. It has no accounts, analytics, advertising or tracking.
- Your conversations stay in your browser until you delete them.
- Your prompts, and any page content used with them, go to the AI endpoint you configure. Other services receive data only in the cases listed below.

## What is stored, and where

**Only in your browser** (extension storage and IndexedDB):

- conversations, including page content, attachments, tool results (including MCP tool results) used in them, and the addresses and titles of the pages
- text captured from the current page, kept while its tab is open
- data derived from your conversations to help the model find earlier parts of them (embeddings and summaries)
- custom prompts, skills and scripts
- the script run log: up to 1,000 entries for up to 90 days, with the site, time, script name, decision, outcome and up to 1 KiB of parameters, but not the results
- the optional Ollama Cloud API key, kept unencrypted in the extension’s IndexedDB database `LocalAIKeys`. It is never synced or exported. **Remove key** deletes this browser’s copy.
- the latest cloud balance, server address and check time in browser session storage
- cached model lists and small interface preferences
- MCP server entries, bearer tokens, OAuth access and refresh tokens, token expiry, granted and requested permissions, issuer, client ID, session identifiers, cached tool catalogues, selected tools, approval permissions and per-conversation server switches in the extension-local IndexedDB database `LocalAIMcp`, kept unencrypted and not synced

**In the browser's sync storage:** the settings from the Options page, such as endpoint addresses, model names, system instructions, personal information you enter there and page filters. If you are signed in to your browser and sync is on, the browser may copy these settings to your Google, Mozilla or other browser account, under that provider's terms.

The extension does not encrypt the data it stores. Anyone with access to your browser profile may be able to read it.

## What leaves your browser

| When | What is sent | To whom |
|---|---|---|
| You send a prompt | The prompt, the conversation, your instructions, and page content, attachments, skills or results used with it | The AI endpoint you configure |
| Session titles, memory and optional decision requests | The text needed for that request | The AI endpoint, or the separate endpoint you configure for that feature |
| You connect directly to Ollama Cloud | The API key with requests to `https://ollama.com`, including connection checks and model lookups. Chat sends the prompt data listed above. Session titles and optional decision requests send the text they need when configured to use this endpoint. | Ollama Cloud |
| The sidebar starts with a cloud model, you select one or a reply finishes with one selected | A balance request at most once a minute across all tabs. It contains no prompts or page content. Direct requests include your Ollama Cloud API key. | Your configured Ollama server or Ollama Cloud directly |
| You choose a cloud model through a local Ollama | The same data as for a prompt | Ollama Cloud, through your Ollama |
| You open the model list in the sidebar or refresh the models in Options | A request for the public list of cloud models, without prompts or page content | ollama.com |
| The model searches the web and you allow it | The search query | The search provider you choose |
| The model opens a link and you allow it | A normal page visit | The website |
| You attach a document that needs converting | The document | The document converter you configure |
| You dictate a prompt (Chrome) | Your voice, which the browser may process online | The browser's speech service |
| You run a script | Whatever the script itself sends, if anything | Decided by the script you saved |
| You connect to an MCP server, refresh its tools or disconnect | MCP protocol requests for discovery and the tool list; the bearer token or OAuth access token if you have one; the extension's `Origin` header unless you chose to omit it | The MCP server you configure |
| You first sign in to an MCP server with OAuth | A registration request containing the extension's callback address and client details | The provider's registration endpoint |
| You sign in to an MCP server with OAuth | An authorisation request with the requested permissions, then a token request with the authorisation code; the provider handles the sign-in in its own window | The provider's authorisation and token endpoints |
| An OAuth token is refreshed | The refresh token and client ID | The provider's token endpoint |
| You disconnect, remove an OAuth server or change its credentials | A revocation request carrying the token | The provider's revocation endpoint, where supported |
| An MCP tool runs (after your approval, or a read-only tool under **Allow read-only tools without asking**) | The tool name and exact arguments written by the model; they can contain prompts, conversations, page content or other servers' data; the bearer token or OAuth access token if the server uses one; the extension's `Origin` header unless you chose to omit it | The MCP server you configure |
| An MCP tool returns a result | The result used to continue the reply | The AI endpoint you configure, which may be a cloud model |

The endpoint is normally on your own computer. If you set one elsewhere, its operator receives the data. As with any web request, a service you contact can see your IP address. Its own privacy policy applies.

Web searches and links ask for your permission first, unless you chose **Always allow**. You can turn that off in Options. Searches and links open in a normal browser tab, so the site can use the cookies you already have there.

## Permissions

- **Access to websites, active tab and scripting:** to show the sidebar, read the page when you ask about it or a tool-capable model needs it, and read pages you allowed the model to open.
- **Tabs (Chrome):** to run allowed searches, open allowed links and read other tabs that share a conversation.
- **Context menus:** for the right-click actions.
- **Storage:** for the data described above.
- **Offscreen document (Chrome) and microphone:** for dictation, only after you grant microphone access.
- **User scripts (optional):** to run the scripts you saved. Requested only when you enable scripts.
- **Declarative Net Request with host access:** to remove the `Origin` header for a server where you opted in to **Connect without the Origin header**. The rule matches only that exact server URL and only requests from the extension background, never web pages.
- **Identity:** to open a provider's sign-in window for an MCP server and receive the redirect back to the extension.

## Use of data

The extension uses data only to provide the features described here. The developer does not collect, sell or share it, and does not use it for advertising, profiling or creditworthiness. The use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Your control

- Delete one conversation or all of them in the sessions dialog.
- Delete prompts, skills and scripts, and clear the script run log, in Options.
- Disable an MCP tool, reset its server’s permission or disconnect the server in Options. Switch a server off for one conversation in the sidebar. Disconnect cancels a pending sign-in, deletes the token or local sign-in and the session, and asks the provider to revoke OAuth access where supported; Remove deletes the entry, tokens and cached tools. Check the provider's own connected applications or authorised apps settings for any access that remains. MCP data is not synced and is not included in **Export All**. An MCP result stays in its conversation until your next message there; answers based on it remain until you delete the conversation.
- Export your settings, prompts, skills and scripts with **Export All**.
- Removing the extension removes the data it stored in that browser. Settings already copied to a browser account are managed there.

Data already sent to an endpoint or service has to be deleted there.

## Changes

Changes to this policy are published on this page with a new effective date. Earlier versions remain in the repository history.

## Contact

Questions and concerns: [localAI issues](https://github.com/ivostoykov/localAI/issues). Issues are public, so please do not include personal data.
