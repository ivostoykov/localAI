# Skills

A skill is a saved instruction you can attach to a prompt. The model follows it for that request only when you select it or when the model decides the skill is relevant.

Skills are stored in the extension's local storage. Their names and descriptions go with every chat request to a model that supports tools, and to the decision model when it shortlists. A skill's instructions are sent only when you select it or the model reads it with `read_skill`, and all of it goes only to the endpoints you configured.

## What a skill is

Each skill has three parts:

- **Name**: the handle you type after `$`. Use up to 64 lowercase letters, digits and single hyphens between words, for example `review-notes`. Names are unique, ignoring case.
- **Description**: when to use the skill, up to 1,024 characters. The model reads this to decide whether the skill applies.
- **Instructions (Markdown)**: what the model should do. The text is sent unchanged; Markdown is not parsed by the extension.

The instructions cannot be empty. Saved skills appear in the sidebar panel, in the `$` list in the prompt, and in Options, and the three stay in step without a reload.

## The Skills panel

Open the panel with the **Skills** button in the prompt ribbon, or type `/skills` (alias `/skill`) on its own and press Enter. The command leaves a streaming reply running.

![The Skills panel in the sidebar](../media/skills/sidebar-skills-panel.png)

Select **New skill** (➕) to open the editor. The name is lowercased and spaces become hyphens as you type.

![The skill editor in the sidebar](../media/skills/sidebar-skill-editor.png)

Select **Save skill** (💾) to store the skill. **Cancel editing** (↩) or Escape discards the draft.

Select **Import SKILL.md** (the download icon) to load one Markdown file of up to 256 KiB. When the file starts with a `---` frontmatter block, its `name` and `description` fill the editor and the remaining text becomes the instructions unchanged; other frontmatter fields are ignored. The editor opens for review, and nothing is saved until you select **Save skill**. Empty files, files over 256 KiB and files that cannot be read are rejected. A file without frontmatter loads as instructions only, so you can enter the name and description yourself.

Select ✏️ to view or edit a skill. Renaming works, as long as the new name is still unique. Select 🗑️ to remove a skill: the row shows **Delete?** with ✓ and ✗. Select ✓ to delete, ✗ or Escape to cancel, or click elsewhere. Only one confirmation is open at a time.

![Inline delete confirmation](../media/skills/sidebar-delete-confirmation.png)

Escape closes the editor first, then the panel. ✖ closes the panel in one step, and focus returns to the button that opened it.

## Select a skill in a prompt

Type `$` at the start of a line or after a space. A list of saved skills appears above the prompt, and your typing filters it by name prefix, by any part of the name, or by the description. Prefix matches are listed first.

![Skill suggestions in the prompt](../media/skills/composer-skill-suggestions.png)

Use the arrow keys to move through the list, then press Tab to insert the skill as `$name `. Escape dismisses the list without changing the prompt. Enter sends the prompt; only Tab confirms a suggestion, so a half-typed filter is not a selection.

Delete the `$name` token to deselect the skill. The extension drops any selection whose token is no longer in the prompt when you send it.

Explicit selections work with every chat model. The instructions of each selected skill are added to that one request as reference material, with a note that you chose the skill. The selection is cleared after sending.

## How the model finds skills

A model that supports tools also receives the name and description of each skill available for the request, with guidance to call `read_skill` for a relevant one. The model may ignore the list. A `read_skill` call returns the skill's instructions, which the model then follows.

This works with the **Tools** toggle off: the catalogue and `read_skill` are offered whenever the request has skills to offer, and the toggle controls only the other tools. A model that does not support tools receives no catalogue; it can still follow skills you select.

## Recipes

A skill can carry a read-only extraction recipe. Add a fenced block with the info string `lai-recipe` to the instructions, containing JSON. The block is ordinary text: it survives SKILL.md import and export, Options, backups and `read_skill` unchanged.

```json
{
  "match": ["https://www.linkedin.com/jobs/*"],
  "items": "li.jobs-search-results__list-item",
  "fields": {
    "title": { "selector": "a.job-card-list__title" },
    "company": { "selector": ".job-card-container__primary-description" },
    "link": { "selector": "a.job-card-list__title", "attr": "href" }
  },
  "limit": { "items": 50, "chars": 20000 }
}
```

`match` lists the page patterns the recipe applies to; only `http` and `https` are accepted, and the port is ignored, as in WebExtension match patterns. `items` selects the repeated element. Without `items`, each field reads the first match in the document. A field reads `textContent` with whitespace collapsed, or one attribute from `href`, `src`, `alt`, `title`, `datetime`, `aria-label` and `data-*`. `href` and `src` are resolved to absolute URLs. A recipe cannot run code, click, scroll or fill forms.

Limits: at most 20 fields, selectors up to 300 characters, up to 200 items (default 50) and 50,000 characters (default 20,000). An invalid recipe is refused when the skill is saved or imported, with the reason.

Select **▶** on a skill row to run its recipe against the current page. The button appears only for a valid recipe, and is disabled with the reason in its title when the page does not match `match`. Extraction reads the top document only, and the address is checked again immediately before it runs. The click is the consent; nothing is stored.

The panel shows a bounded preview with the item count and the first rows, and names the limit when it truncated the result. **Attach** adds the result to the next prompt as reference material labelled with the skill name and page URL; **Discard** drops it. Nothing else runs a recipe: `$` selection, ranking, the catalogue, `read_skill`, model tool calls and the prompt text are inert.

## Shortlisting with the decision model

With up to ten saved skills, every request offers the model the full set. Nothing is ranked.

With more than ten skills, the optional decision model can shortlist them:

1. In [Options](../documentation.md#options) → General Settings, tick **Enable** next to **Decision model**, then choose its endpoint and model.
2. The decision model scores each skill from 0 to 2 against your request and the recent conversation.
3. Skills scoring below 1.25 are dropped, and at most six are sent, highest score first. The shortlist can be empty.

![The decision model setting](../media/skills/options-decision-model.png)

Skills you select explicitly are not scored. They are always kept and count towards the six, so fewer ranked skills are added, and they are listed before the ranked ones.

If the decision model is disabled, unconfigured, unavailable or returns an unusable answer, the request falls back to the full catalogue. The same fallback applies when more than 64 skills would need scoring.

## Skills in Options

Open Options and select **Skills** in the left menu. The section manages the same library as the sidebar.

![Skills in Options](../media/skills/options-skills.png)

- **New** opens the editor dialog. **Edit** on a row opens it with the skill filled in.
- **Export SKILL.md** on a row downloads `name.SKILL.md`, with `name` and `description` in frontmatter and the instructions below.
- **Import SKILL.md** accepts several files at once. The report above the list shows one line per file: imported, a duplicate name, a validation error, too large, empty or unreadable. Files that fail do not stop the rest.
- **Delete** on a row asks **Delete?** with ✓ and ✗.
- **Delete All** removes every skill after a confirmation. This cannot be undone.

Changes made here appear in the sidebar immediately. Changes made in the sidebar appear here.

### Editor dialog

![The Options skill editor](../media/skills/options-skill-editor.png)

The dialog has the same three fields as the sidebar editor. Validation errors appear inside the dialog, and the dialog closes only after a successful save.

### Export JSON

**Export JSON** downloads `localAI_skills_YYYYMMDD.json`. The file is a full-export envelope, the same structure as **Export All** in General Settings, and it contains only the skills collection. Load it with [Import All](../documentation.md#export-all--import-all). Importing replaces all current skills with the list in the file, and leaves your settings, prompts and functions untouched because the file does not contain them.

## Backup and transfer

[Export All / Import All](../documentation.md#export-all--import-all) includes skills alongside settings, user prompts and functions. Import All replaces only the collections present in the file. A full export therefore restores skills, and a skills-only export replaces just the skills.
