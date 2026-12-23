# Scripts

A script is a JavaScript function body you save in **Options → Scripts**. It runs in the top frame of the tab that started the request. It can read and change the page, including private information and forms. Review the source before running or importing a script. Only use scripts you trust.

Browse [example scripts](https://github.com/ivostoykov/localAI-scripts) to see how to write and test your own. Each file starts with a comment listing the fields to fill in under **New script**. Copy the code below it into **JavaScript body**, save it and try the listed `/script` command on a supported page.

## Try a script

![Options → Scripts](../media/options_scripts.png)

1. Select **Enable scripts** and grant the optional permission. Use Chrome 135 or later with user scripts allowed in the extension details, or Firefox 153 or later. If the browser does not provide the execution API, the model receives no script tools. In Chrome the **Allow User Scripts** switch is in the extension's details page (`chrome://extensions`); reinstalling the extension turns it off again. The **Enable scripts** tick is cleared while the permission or the switch is missing, your choice is kept, and scripts work again once both are back.
2. Select **New script**. Enter `headings` for the name and `List headings on the current page` for the description. Names are case-sensitive and take 1 to 61 ASCII letters, digits, underscores or hyphens.
3. Paste this into **JavaScript body** and choose **Save script**.

```js
const limit = Number.isInteger(params.limit) ? Math.min(20, Math.max(0, params.limit)) : 5;
return Array.from(document.querySelectorAll('h1, h2'))
    .slice(0, limit)
    .map(heading => heading.textContent.trim());
```

Open the sidebar on a page with headings. Type `/script` followed by a space to list saved scripts. Start typing to filter the list and press Tab or Enter to insert the selected name.

![Script names listed after /script](../media/script_suggestions.png)

Parameters and schemas require strict JSON with double quotes around keys and strings. Send this command on its own.

```text
/script headings {"limit":3}
```

The command runs immediately without a consent dialog. Omit the JSON to pass an empty object. A successful test adds a **script headings result** chip to the next prompt. Hover to inspect it or select it to remove it. An error leaves the result unattached.

The script receives a JSON object called `params` and must return a JSON value. Each has a 64 KiB limit. You can use `await`. The browser runs the code in its user script world. There are no `GM_*` APIs. The optional JSON schema describes the parameters to the model. Check the values in your code too. For the example above you could use

```json
{"type":"object","properties":{"limit":{"type":"integer","minimum":0,"maximum":20}}}
```

## Ask the model

Enable tools and choose a model that supports them. Type `!headings` or select it from the suggestions, then ask for the headings. The model sees a tool called `headings_js`. It chooses whether to call it and supplies the parameters. The extension sends the result to the model as page data. Review the destination of your model requests before sending private information.

A name counts at the start of a prompt or after whitespace, outside inline and fenced code. A skill you select with `$` can name a script too. A skill the model reads by itself cannot.

## Consent

By default, check the script names, source hashes, tab, session and parameters each time. One dialog covers all script calls in a reply. Cancel, closing the window or waiting five minutes refuses the request. Firefox only offers **Allow once**.

On Chrome, **Allow remembered grants** adds **This browser session** and **Always** for scripts you named. A grant can skip the dialog only for the same source, when you name the script and the conversation sent to the model holds nothing but your typed prompts and their replies. The context counts as outside material as soon as it carries page content or a page summary, an attachment (including a `/script` result you attach), a skill recipe result, or any tool or script output, and every later reply to a request containing one of those stays outside too. A message saved before the extension recorded this provenance also counts as outside. A script chosen by the model always needs one-off approval. Remembered grants can apply on other sites with different parameters. Leave this setting off for scripts that change data or handle secrets.

Changing the source invalidates the grant. To revoke every grant at once, turn off **Allow remembered grants**: it clears all session and Always grants, and the dialog offers **Allow once** only until you turn it on again. Turning off **Enable scripts** does not revoke anything. It only stops scripts being offered and run, and the grants apply again when you turn scripts back on. Importing scripts replaces the library and clears grants, including through **Import All**. **Export All** includes source code. Keep the export private.

## Run log

Open **Script run log** in the sidebar menu for the current session, or **Options → Scripts** for all sessions. The local log keeps up to 1,000 entries for 90 days. It records the site, session, time, name, hash, origin, decision, outcome, result size in bytes and up to 1 KiB of parameters. Parameters can contain sensitive data. Results stay out of the log, although sent results can appear in chat history. Export the log separately as JSON or clear it in Options.
