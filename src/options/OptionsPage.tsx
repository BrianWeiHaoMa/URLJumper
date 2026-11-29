// The full settings page, `options.html`, which Chrome opens in a tab of its own (G31; Composition, "Settings
// views"): the same settings views as the popup's, listed from the one list, opened on the view its fragment
// names with the Text view's caret on the line it names; it keeps `location.hash` synchronized with accepted
// view switches (restoring the prior canonical hash when a guarded switch stays), handles live `hashchange`,
// and applies each accepted line jump once on a mounted Text view.
// Its header holds the title, then the list of views with, at their end, the view's own controls (the List view's
// *Add mapping*, the Text view's *Import…* and *Export…*). It shows the stored theme live, as the popup does. It
// holds none of the views' logic.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DraftName } from '../draft';
import { followStoredTheme } from '../preferences';
import { syncOptionsScrollClearance, useListReturn, type ListReturnTarget } from '../settings/list-scroll';
import { hasTransientFragmentParams, type DraftTransferRequest } from '../settings/session-draft';
import {
  settingsDestination,
  settingsFragment,
  type CaretLineRequest,
  type SettingsView,
  type SwitchGuard,
} from '../settings/settings-view';
import { SettingsNav } from '../settings/SettingsNav';
import { LIST_VIEW, SETTINGS_VIEWS, TEXT_VIEW } from '../settings/views';

type Destination = { view: SettingsView; line: number | undefined; draft: DraftName | undefined; text?: string; listReturn?: ListReturnTarget };

export function OptionsPage() {
  const initial = useRef<Destination | null>(null);
  if (initial.current === null) initial.current = settingsDestination(location.hash, SETTINGS_VIEWS);
  const [shown, setShown] = useState<SettingsView>(() => initial.current!.view);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const caretId = useRef(initial.current.line === undefined ? 0 : 1);
  const [caretLine, setCaretLine] = useState<CaretLineRequest | undefined>(() =>
    initial.current!.line === undefined
      ? undefined
      : { line: initial.current!.line, id: 1, direct: initial.current!.draft !== undefined ? true : undefined },
  );
  const transferId = useRef(initial.current.draft === undefined ? 0 : 1);
  const [transferDraft, setTransferDraft] = useState<DraftTransferRequest | undefined>(() =>
    initial.current!.draft === undefined ? undefined : { draft: initial.current!.draft, id: 1 },
  );
  const { listReturn, stage: stageListReturn, onAcceptedView: onAcceptedListReturnView, consume: consumeListReturn } = useListReturn();
  // Last accepted canonical hash (kept untouched on initial mount when bare, while stripping transient handoff params).
  const initialCanonical = hasTransientFragmentParams(location.hash)
    ? settingsFragment(initial.current.view.id, initial.current.view.id === TEXT_VIEW.id ? initial.current.line : undefined)
    : location.hash;
  const currentHash = useRef(initialCanonical);
  useEffect(() => {
    if (location.hash !== currentHash.current) {
      history.replaceState(null, '', currentHash.current || location.pathname + location.search);
    }
  }, []);
  // Where in the header the view shown puts its own controls, once drawn.
  const [viewControls, setViewControls] = useState<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  // Keep keyboard focus and scrollIntoView visibly below the sticky header and List filter bar, even if they wrap on narrow viewports (G32).
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (header === null) return;
    const sync = () => syncOptionsScrollClearance();
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(header);
    window.addEventListener('resize', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
      document.documentElement.style.scrollPaddingTop = '';
    };
  }, []);
  // What the view shown asks before another is shown in its place, as it registered it (G19).
  const switchGuard = useRef<SwitchGuard | null>(null);
  const guardSwitch = useCallback((guard: SwitchGuard | null) => {
    switchGuard.current = guard;
  }, []);
  // A switch the view asked about goes as the user answers, and the answer's control goes with the view: the
  // focus, left on nothing, goes to the shown view's button in the list (G32).
  const switched = useRef(false);
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('.settings-nav [aria-current="page"]')?.focus();
  }, [shown]);
  useEffect(followStoredTheme, []);

  const syncHash = (hash: string) => {
    if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
  };

  const requestDestination = (destination: Destination, source: 'nav' | 'hashchange') => {
    const { view, line, draft, text } = destination;
    const canonical = settingsFragment(view.id, view.id === TEXT_VIEW.id ? line : undefined);
    if (view === shownRef.current) {
      currentHash.current = canonical;
      syncHash(canonical);
      if (view.id === TEXT_VIEW.id && draft !== undefined) {
        transferId.current += 1;
        setTransferDraft({ draft, id: transferId.current });
      }
      if (view.id === TEXT_VIEW.id && line !== undefined) {
        caretId.current += 1;
        setCaretLine({ line, id: caretId.current, text, direct: draft !== undefined ? true : undefined });
      }
      return;
    }
    const priorHash = currentHash.current;
    const accept = () => {
      switched.current = true;
      currentHash.current = canonical;
      syncHash(canonical);
      if (view.id === TEXT_VIEW.id && draft !== undefined) {
        transferId.current += 1;
        setTransferDraft({ draft, id: transferId.current });
      } else setTransferDraft(undefined);
      if (view.id === TEXT_VIEW.id && line !== undefined) {
        caretId.current += 1;
        setCaretLine({ line, id: caretId.current, text, direct: draft !== undefined ? true : undefined });
      } else setCaretLine(undefined);
      if (view.id === TEXT_VIEW.id && destination.listReturn !== undefined) {
        stageListReturn(destination.listReturn);
      } else {
        onAcceptedListReturnView(view.id === LIST_VIEW.id);
      }
      setShown(view);
    };
    const decline = () => {
      syncHash(currentHash.current);
    };
    if (switchGuard.current === null) accept();
    else {
      if (source === 'hashchange') syncHash(priorHash);
      switchGuard.current.switching(view, accept, decline);
    }
  };
  const requestRef = useRef(requestDestination);
  requestRef.current = requestDestination;

  useEffect(() => {
    const onHashChange = () => requestRef.current(settingsDestination(location.hash, SETTINGS_VIEWS), 'hashchange');
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const show = (view: SettingsView) => requestDestination({ view, line: undefined, draft: undefined }, 'nav');
  const showTextView = (line: number, text?: string, ret?: ListReturnTarget) =>
    requestDestination({ view: TEXT_VIEW, line, text, draft: undefined, listReturn: ret }, 'nav');
  const { View } = shown;

  return (
    <main className="options-page">
      <header className="options-header" ref={headerRef}>
        <h1 className="options-title">URLJumper settings</h1>
        <div className="options-bar">
          <SettingsNav views={SETTINGS_VIEWS} shown={shown} onShow={show} />
          <span className="options-view-controls" ref={setViewControls} />
        </div>
      </header>
      <section className="options-view" aria-label={shown.title}>
        <View
          headerControls={viewControls}
          headerLabels
          caretLine={caretLine}
          listReturn={listReturn}
          onListReturnConsumed={consumeListReturn}
          transferDraft={transferDraft}
          warnOnUnload
          showTextView={showTextView}
          guardSwitch={guardSwitch}
        />
      </section>
    </main>
  );
}
