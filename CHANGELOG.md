# Changelog

Every release of URLJumper, newest first. The version is `version` in `manifest.config.ts`. From 2.0.0 on, each release is tagged `v<version>`; the 1.x releases are tagged `v<version>-release`, and their entries are drawn from those tags and the commit messages of the time.

Changes merged since the last release are listed under *Unreleased* as they land, in the same sections (*Added*, *Changed*, *Fixed*); a release moves them under its own version heading, following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

## 2.4.0 — 2026-11-29

### Added

- **Note search**: what you type in the popup or after `uj` in the address bar also matches mapping notes. Note matches are listed after name matches and before address matches, with the matched text marked, and only they show their note.
- **Jumps in a background tab**: Ctrl+Enter, Ctrl+click (⌘ on macOS), or a middle-click on a popup row opens the mapping in a tab behind the current one and keeps the popup open, so you can open several in a row.
- **Paging**: Page Down and Page Up step through the popup's list, and the mouse wheel scrolls it smoothly.
- **Moving to another section**: when the document has headings, the List view's row editor has a Section choice that moves a mapping in one step, with Undo.
- **List view filter bar**: a bar that stays at the top filters rows by name, URL, note, or line number (rows keep their line numbers), shows only unreadable lines with one click when there are any, and jumps to a section.
- **Line numbers in the Text view**: a line-number column beside the text, in the popup and on the settings page. *Open in text*, *Fix in text*, and *Open in tab* scroll to and select their line, in saved text and in a draft alike.
- **Text view aids**: Ctrl+S (⌘S) saves; a *Line N, Col M* readout sits beside Save; errors update as you type and clear once fixed; *Discard changes* appears beside unsaved or imported text; Export says when unsaved edits were left out.
- **Drafts and merges**: the offer of an unsaved draft shows what it changes, with a preview; a notice appears when another view saves the document under your unsaved text; the merge offer has *Cancel*, which returns to your text without losing the choices made so far.
- **Undo for the example mappings**: *Load example mappings* on first run can be undone, back to the empty document, and first run shows a tip about `uj` in the address bar.
- **What's new** in Preferences, in the popup and on the settings page, opens the what's-new page, which now has *Open Chrome shortcuts* and *Open Preferences* buttons.
- **Warnings while editing**: a row editor says at once when another view changes or removes its line; on the settings page a move arrow that cannot be used says why; the Name form warns, without blocking, before saving a `javascript:` or `blob:` URL; Search explains a document that holds only comments or unreadable lines.

### Changed

- **Escape** cancels the open form or question (a row editor, a question that can be cancelled, a Name form you edited or opened from the popup) instead of closing the popup; an untouched Name form opened by its shortcut or the right-click menu still closes it. The popup's Name form and row editor also have a Back button.
- **Settings tab and drafts**: *Open in tab* and *Open in text* reuse a settings tab already open in the same window. Coming back to the Text view in the same popup or tab, or taking a draft along with *Open in tab*, restores your unsaved text directly with *Discard*, and leaving the Text view asks only when Chrome could not keep your text.
- **Merging in the Text view**: added lines that give the same name in both versions are offered as conflicts pair by pair, not as one block.
- **Undo** of a deletion, rename, or URL change also restores what Smart order had learned about that mapping.
- **Name form and row editor**: spaces at either end of a URL are trimmed before saving; empty fields are not marked as errors until edited or submitted; each field reports its own problem; the Section choice is shorter and labels repeated headings with their line numbers.
- **This page is "…"** recognizes a site's bare address with or without its final `/`, says *(+N more)* when several mappings share the URL, and *Cancel*, *Back*, or Escape from an editor opened there returns to the Name form.
- **Settings page**: wider List and Text views under a header that stays in place, with labeled *Add mapping*, *Import…*, and *Export…* buttons; a click on a List row opens its editor; an empty List view offers *Add mapping*.
- **Buttons**: the main action of each step stands out, and actions that delete or replace are marked as such; focus rings appear for keyboard use only; *Reset learned order* is disabled when nothing is learned and asks before resetting; Import over unsaved text focuses *Keep the unsaved text* first; buttons say what they are doing (*Saving…*, *Deleting…*) while they work; Copy confirms in place.
- **Hints**: an alias's argument hint sits on the name line so the URL keeps its width; Preferences › Shortcuts lists Ctrl+E and Shift+Enter; first run notes when Chrome has left Alt+Shift+N unassigned.
- **Error messages** are in plain language and say whether Chrome refused, the extension's check failed, or no reply came; a URL with a backslash suggests `%5C`.
- **Look**: the header's controls and icons are drawn alike, the settings gear is symmetric, the 16-pixel toolbar icon is sharper, corners are rounded alike, and a row's pencil stands out from its row when hovered.

### Fixed

- **Smart order** counts a use only once Chrome has opened the page, so a refused URL is not counted, and the selected row stays selected when the list reorders.
- **Popup mode**: repeated shortcuts or window focus changes no longer lose *This tab* or Name mode or reopen a popup closed with Escape; a blank `uj` in the address bar never starts a search.
- **Undo** confirmations no longer shift the popup's rows, Delete focuses Undo, a held Enter no longer repeats an action, and saving a row editor with nothing changed writes nothing.
- **Merging in the Text view**: unreadable duplicate lines no longer cause false deletion conflicts, and the same lines added on both sides of an empty document are kept once.
- **Screen readers**: the update notice is announced without moving focus, and the selected search row is followed when the top match changes.

## 2.3.1 — 2026-11-06

### Fixed

- **One tab per Enter**: while the popup is opening a mapping, a second Enter, a held Enter, or a click opens nothing more. The update notice's link still opens the what's-new page meanwhile.
- **Name form**: its fields and Section choice cannot change while Save is under way, so the line stored is the line previewed.
- **Merging in the Text view**: a mapping line that one view moved or added again while another deleted it no longer comes back silently: the merge offers it as a conflict to settle, or keeps the deletion.
- **Import** in a Text view with unsaved text asks in that view before anything is replaced. *Keep the draft and switch* keeps that view's text as the draft offered back, and stays in the view with a message when Chrome does not keep it.
- **Drafts across two Text views**: when one view's newer edit replaced the other's unsaved text as the draft, the replaced text becomes the draft again once the newer edit is saved, while its own view is still open.
- **Upgrade from 1.x**: the what's-new page promises your theme and shortcuts only after an update from 1.1.0 or later; 1.0.x kept them under other names.

## 2.3.0 — 2026-10-27

### Changed

- The **address-bar keyword** is `uj` instead of `j`: type `uj`, a space, and a name. Chrome lets an extension's keyword take over a site search you made yourself with the same shortcut, so `j` hid any `j` shortcut of your own; it works again.

## 2.2.0 — 2026-10-25

### Added

- **Search from the address bar**: after `j` and a space, text that matches no mapping offers a search with Chrome's configured default search engine. Enter searches the text after `j`, in the current tab or the new foreground or background tab Chrome's modifier selects. Nothing is sent before Enter, and blank input opens nothing.
- The **search** permission, so Chrome can use your default search engine. A search changes neither your mappings nor their learned order.

## 2.1.0 — 2026-10-22

### Added

- **Popup settings open on**: a choice in Preferences, below Theme, of the view the popup's settings open on: *Preferences*, *List*, or *Text*. It starts at Preferences and applies to the popup's settings only.
- **Note** in the Name form, wherever it opens (Name this page, Name this link, the Name row, Add mapping): empty to start, saved as the new line's note.
- A **copy button** at the right of the name, URL, and note fields of the Name form and of every row editor: it copies the field's value as it stands, typed or not, and stores and opens nothing.
- **Copy tab URL** in more of the popup: in the row editor a search row opens, in the List view's row editor, and in the Add mapping form, copying the address of the tab the popup was opened on so it can be pasted over a URL.
- **Import…** and **Export…** in the popup's settings as well as on the settings page.
- Every icon button shows a short title on hover.

### Changed

- The popup's *Name this page* is a plus in the header, left of the gear, so it stays in one place however many rows are listed; the bar below the list is gone. In the popup's settings, *Open in tab* is an icon.
- In the List view, *Add mapping* is a plus at the top right and opens its form at the top of the view; activated while the form is open, it returns to the form's name field. A row editor's *Move up* and *Move down* are arrows, on one line with *Cancel*.
- *Import…* and *Export…* are icon buttons at the top right of the Text view, in both settings hosts, and are no longer in Preferences. Import opens the Text view afresh with the file as the unsaved text, asking first over unsaved text as before; while Chrome is not keeping the view's unsaved text, Import takes nothing and says so instead of replacing it.
- A note typed in the Name form or a row editor may hold a backslash, as a note written in the Text view already could; a line break is still refused.
- The List view's row editor no longer offers *Copy link*: the URL field's copy button copies what it showed. The row editor a search row opens keeps *Copy link*, which copies an argument row's filled URL.

## 2.0.0 — 2026-10-20

Version 2.0 is a new implementation, built from `PRODUCT_SPECIFICATION.md` and `TECHNICAL_SPECIFICATION.md`; nothing of the 1.x code remains. An install of 1.x keeps its stored document byte for byte. From 1.1.0 on, 1.x stored the theme and named its commands as 2.0 does, so a user's theme and assigned shortcuts stay as well; 1.0.x used other names for both, and an update from one starts with the System theme and the suggested shortcuts.

### Added

- **Name this page**: Alt+Shift+N (suggested), the right-click items *Name this page in URLJumper* and *Name this link in URLJumper*, the popup's *Name this page* button, and the popup's last row when what is typed matches no name. A form writes one line into the document, at its end or in a chosen section, and offers Undo.
- **Argument aliases**: `%s` in a URL takes the text typed after the name, percent-encoded; without an argument, `%s` is removed.
- **Address-bar keyword** `j`: Chrome's address bar lists the mappings for the typed text in the popup's order, and Enter opens the selected one.
- **Smart order**: an optional search order that lists recently used mappings first, with *Reset learned order*. New installs start in it; an upgrade keeps Document order.
- **Address matches**: mappings whose URL contains the typed text, listed below the name matches.
- **List view**, in the popup's settings and on the settings page: the document line by line, with headings, notes, and line numbers; each row can be renamed, deleted, moved up or down, or have its destination copied, each change saved at once with Undo. A line the extension cannot read is shown as it is, with *Fix in text*.
- **Row editor** in the popup: the pencil on a row (or Ctrl+E on the selected row) opens name, URL, and note fields with *Save*, *Delete*, *Copy link*, and *Open in text*.
- **Text view**: Save lists every error with its line number and moves the caret to a line when its error is activated; a Save that finds the stored document changed elsewhere offers to bring the change in before anything is overwritten; an unsaved draft survives the popup closing and is offered back.
- A full settings page in a tab of its own (*Open in tab*), with Preferences, Import, and Export.
- **First run**: an empty document offers *Name this page* and *Load example mappings*.
- **Upgrade notice**: the first popup after an update from 1.x shows a one-line notice that opens a what's-new page.
- Every control can be reached with the keyboard and by a screen reader; text meets a 4.5:1 contrast ratio in both themes.

### Changed

- The extension is named **URLJumper** (it was *URL Jumper*) in the manifest and every string.
- A name typed in full is listed first, even when an earlier line's name starts with it.
- Whitespace at the end of the typed text is ignored.
- A URL containing `%s` is opened with `%s` filled or removed; 1.x opened it with `%s` literally.
- The popup opens in New tab mode from the toolbar button and Alt+N and in This tab mode from Alt+M, shown by a chip that a click flips; Shift+Enter and Shift+click open in the other mode. With the box blank, Enter opens nothing.
- The theme is chosen in Preferences as *System*, *Light*, or *Dark*.
- Chrome 127 or later is required.
- The `contextMenus` permission is added for the right-click items; it carries no install warning, so a user of 1.1.0 or later accepts nothing at the update. 1.0.x did not declare `clipboardWrite`, so an update from one may ask.

## 1.3.0 — 2026-07-02

- An edit button on the right of each suggested item.
- The Copy URL button moves the caret to the end of the mappings text only when the text area has not been focused yet.

## 1.2.3 — 2026-06-13

- At most seven suggestions at a time, down from eight, keeping the popup within Chrome's 600-pixel height limit.

## 1.2.2 — 2026-05-19

- The tab-mode label and the settings button swap places.

## 1.2.1 — 2026-05-18

- Names may contain spaces.
- A URL must start with a protocol.
- The Copy URL button moves to the bottom.

## 1.1.1 — 2026-05-12

- Suggestions matched inside a name are listed below those matched from its start; the selection wraps around at the ends; scrolling through the suggestions is smoother.

## 1.1.0 — 2026-05-12

- The suggestion window scrolls one row at a time.

## 1.0.5 — 2025-12-14

- The Jump and Jump to New Tab buttons use the first autocompleted name.

## 1.0.4 — 2025-03-14

- Documentation.

## 1.0.3 — 2025-01-01

- Scrollbars restyled in the text areas; the mappings text always ends with a newline.

## 1.0.2 — 2024-11-28

- Enter jumps to the first result at once.
- The current URL is copied to the clipboard by a button.

## 1.0.1 — 2024-11-15

- A text area in the settings for copying the current URL.

## 1.0.0 — 2024-11-15

- First release: a popup that opens a URL by its alias, with autocomplete, and a settings page holding the alias and URL pairs.
