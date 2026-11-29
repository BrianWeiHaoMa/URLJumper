// What a settings view and its host agree on (G31; Composition, "Settings views"): each view is written once
// and shown by two hosts, the popup's settings and the options page, which give it only what is here. What
// differs by host is passed in, never worked out by the view. The options page opens on the view its
// fragment names (`#view=<id>`), with the Text view's caret on the line it names (`&line=N`); the popup's
// *Open in tab* names the view it shows, and its row editor's *Open in text* the Text view and the line. Both
// hosts show their own Text view on a line when the List view asks (`showTextView`), and let the view shown
// ask before another is shown in its place (`guardSwitch`).
import type { ComponentType } from 'react';
import type { DraftName } from '../draft';
import type { ListReturnRequest, ListReturnTarget } from './list-scroll';
import { draftInFragment, type DraftTransferRequest } from './session-draft';

/** A host's request to select 1-based `line` in the Text view; each accepted navigation carries a fresh `id`. */
export interface CaretLineRequest {
  line: number;
  id: number;
  /** Exact text of the target line from its source document (in-memory only, never placed in `#view=text&line=N`). */
  text?: string;
  /** True when `line` is already in the target draft's coordinates (e.g. dirty *Open in tab*) and must not re-resolve against stored text. */
  direct?: boolean;
}

/**
 * Hooks the active settings view registers with the popup host before handing off to a tab, going back,
 * or closing on Escape (G19, G31): each awaits any pending draft flush and can supply the active line /
 * kept draft identity or decline the exit (passing a `proceed` callback when the user confirms leaving).
 */
export interface SettingsExitHooks {
  /** Runs before *Open in tab*; returns `{ line, draft }` to hand off or `false` if a prompt is shown. */
  beforeOpenInTab?(proceedWithoutDraft: (line?: number) => void): Promise<{ line?: number; draft?: DraftName } | false>;
  /** Runs before popup `Back`; returns `false` if a prompt is shown (which invokes `proceed` on confirmation). */
  beforeBack?(proceed: () => void): Promise<boolean>;
  /** Runs before popup-closing Escape; returns `false` if a prompt is shown (which invokes `proceed` on confirmation). */
  beforeClose?(proceed: () => void): Promise<boolean>;
}

export interface SettingsViewProps {
  /** Called with what Enter does where the focus is in the view, whenever that changes; the popup's footer says it (L2). */
  sayWhatEnterDoes?(text: string): void;
  /**
   * On the options page at `#view=text&line=N`, or in either host after `showTextView(N)`: the line request
   * the Text view applies once per `id`.
   */
  caretLine?: CaretLineRequest;
  /** Shows the host's own Text view with the caret on the stored document's line N (carrying optional in-memory source text and List return state): the List view's *Fix in text*. */
  showTextView?(line: number, text?: string, listReturn?: ListReturnTarget): void;
  /** One-shot List return request from *Fix line N in text*, applied once per `id` on accepted return to List. */
  listReturn?: ListReturnRequest;
  /** Marks a `listReturn` request consumed so later List visits do not re-fire it. */
  onListReturnConsumed?(id: number): void;
  /**
   * In the popup alone: the tab it was opened on, with its address when Chrome granted it (E5), which the
   * Text view's *Copy tab URL* copies, as do the ones in the List view's *Add mapping* form and row editor
   * (G31). Absent on the options page, which has no such tab.
   */
  openerTab?: { url: string | undefined };
  /**
   * Given by both hosts: the place in the host's header, at the top right, where the view puts its own controls,
   * drawn as icons: the List view's *Add mapping*, the Text view's *Import…* and *Export…*. Null until the header
   * is drawn, when the view shows none.
   */
  headerControls?: HTMLElement | null;
  /**
   * Given by both hosts: the view registers what it asks before the host shows another view in its place, as
   * it is shown, and withdraws it (null) as it goes; the host consults it on every switch away from the view.
   * The Text view's asks before a switch to the List view over unsaved changes (G19).
   */
  guardSwitch?(guard: SwitchGuard | null): void;
  /** Given by the popup host: the view registers hooks to run before *Open in tab*, Back, or popup-closing Escape. */
  registerExitHooks?(hooks: SettingsExitHooks | null): void;
  /** Given by the options page: a same-session draft transfer carried by *Open in tab*, applied once per `id`. */
  transferDraft?: DraftTransferRequest;
  /** Given by the options page: enables native `beforeunload` warning only while Chrome failed to keep a draft. */
  warnOnUnload?: boolean;
  /** Given by the options page: renders visible labels beside the header action icons (*Add mapping*, *Import…*, *Export…*). */
  headerLabels?: boolean;
  /** Given by the popup host: moves focus once to the view's first interactive control after initial async load if focus is still on the view tab. */
  focusFirstOnReady?: boolean;
}

/** What a view asks before its host shows another view in its place (G19). */
export interface SwitchGuard {
  /**
   * Whether a switch to `to` asks the user first when there is something to ask, which the popup's footer says
   * on `to`'s button (L2): whether it asks now can change while the button has the focus, as a read lands.
   */
  mayAsk(to: SettingsView): boolean;
  /**
   * The user chose to show `to`: the view calls `proceed` when the switch is accepted, or `decline` when the
   * user stays or the switch fails so the host can restore its canonical fragment.
   */
  switching(to: SettingsView, proceed: () => void, decline?: () => void): void;
}

export interface SettingsView {
  /** The view's name in the options page's fragment. */
  id: string;
  title: string;
  View: ComponentType<SettingsViewProps>;
}

/** The view `hash`, a page's `location.hash`, names as `view=<id>`; the first of `views` when it names none of them. */
export function viewInFragment<V extends { id: string }>(hash: string, views: readonly [V, ...V[]]): V {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('view');
  return views.find((view) => view.id === id) ?? views[0];
}

/**
 * The line `hash` names as `line=<N>`: decimal digits naming a number from 1; undefined for anything else, a
 * sign, an exponent, or nothing, which the Text view ignores.
 */
export function lineInFragment(hash: string): number | undefined {
  const line = new URLSearchParams(hash.replace(/^#/, '')).get('line');
  if (line === null || !/^[0-9]+$/.test(line)) return undefined;
  const number = Number(line);
  if (number < 1) return undefined;
  return Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
}

/** The fragment that opens the options page on the view `id`, and for the Text view with its caret on `line` and optional transient draft transfer identity. */
export function settingsFragment(id: string, line?: number, draft?: DraftName): string {
  const params: Record<string, string> = { view: id };
  if (line !== undefined) params.line = `${line}`;
  if (id === 'text' && draft !== undefined) {
    params.draftView = draft.view;
    params.draftNumber = `${draft.number}`;
  }
  return `#${new URLSearchParams(params)}`;
}

/** The parsed destination for an options-page fragment: `line` and `draft` apply only when the target view is `text`. */
export function settingsDestination<V extends { id: string }>(
  hash: string,
  views: readonly [V, ...V[]],
): { view: V; line: number | undefined; draft: DraftName | undefined } {
  const view = viewInFragment(hash, views);
  return {
    view,
    line: view.id === 'text' ? lineInFragment(hash) : undefined,
    draft: view.id === 'text' ? draftInFragment(hash) : undefined,
  };
}
