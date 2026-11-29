// The what's-new page, `whats-new.html` (G25, P2; Composition, "What's-new page"): static text in the package,
// opened in a tab from the popup's notice or from Preferences. Its script follows the stored theme live and
// wires the *Open Chrome shortcuts* and *Open Preferences* buttons without React or storage writes.
import '../theme.css';
import './whats-new.css';
import { followStoredTheme } from '../preferences';
import { chromeMessage } from '../requests';
import { openChromeShortcuts, openOptionsTab } from '../settings/open-options-tab';

followStoredTheme();

const alertBox = document.getElementById('whats-new-alert');
const showError = (message: string) => {
  if (alertBox === null) return;
  alertBox.textContent = message;
  alertBox.hidden = false;
};
const clearError = () => {
  if (alertBox === null) return;
  alertBox.textContent = '';
  alertBox.hidden = true;
};

document.getElementById('open-shortcuts')?.addEventListener('click', () => {
  clearError();
  openChromeShortcuts().catch((error: unknown) => showError(error instanceof Error ? error.message : String(error)));
});

document.getElementById('open-preferences')?.addEventListener('click', () => {
  clearError();
  openOptionsTab('#view=preferences').catch((error: unknown) => showError(`Preferences did not open. Chrome said: ${chromeMessage(error)}`));
});
