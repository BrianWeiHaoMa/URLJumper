// The fields of a form that writes one mapping line, the Name form or the row editor (G7, G31, G32, L2):
// Name, URL, and Note inputs in DOM order followed by their three Copy buttons, placed by CSS grid so each
// Copy button sits visually at its field's right while Tab walks Name -> URL -> Note before the Copy buttons.
// Each Copy button puts its field's value as it stands on the clipboard, typed or not, whatever its problem,
// storing and opening nothing. The form that draws the fields says what a copy came to.
import { Fragment, useId, useRef, type RefObject } from 'react';
import type { MappingFields } from '../document/validation';
import { chromeMessage } from '../requests';
import { useFieldLine } from './field-line';

export type FieldName = keyof MappingFields;

const FIELDS: readonly FieldName[] = ['name', 'url', 'note'];
const LABEL: Record<FieldName, string> = { name: 'Name', url: 'URL', note: 'Note' };
const WORD: Record<FieldName, string> = { name: 'name', url: 'URL', note: 'note' };
const COPY_ICON = 'M5.5 10.5H4A1.5 1.5 0 0 1 2.5 9V4A1.5 1.5 0 0 1 4 2.5h5A1.5 1.5 0 0 1 10.5 4v1.5M7 5.5h5A1.5 1.5 0 0 1 13.5 7v5a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 12V7A1.5 1.5 0 0 1 7 5.5Z';

interface MappingFieldsGroupProps {
  values: MappingFields;
  invalid: Record<FieldName, boolean>;
  /** Per-field `aria-describedby` IDs so each invalid field references only its own active error or taken-name message (G32). */
  describedBy: Partial<Record<FieldName, string>>;
  /** The fields take no typing while a change awaits its reply (G21). */
  readOnly?: boolean;
  /** The copy buttons are offered but wait while a change awaits its reply (G21). */
  waiting: boolean;
  nameInput: RefObject<HTMLInputElement | null>;
  onChange(field: FieldName, value: string): void;
  /** Called inside the user's click or key, which the clipboard needs (S14). */
  onCopy(field: FieldName): void;
  /** Called with the field as its copy button gains the focus, and with null as it loses it. */
  onCopyFocus?(field: FieldName | null): void;
}

export function MappingFieldsGroup({ values, invalid, describedBy, readOnly, waiting, nameInput, onChange, onCopy, onCopyFocus }: MappingFieldsGroupProps) {
  const baseId = useId();
  const urlInput = useRef<HTMLInputElement>(null);
  const noteInput = useRef<HTMLInputElement>(null);
  const refs: Record<FieldName, RefObject<HTMLInputElement | null>> = { name: nameInput, url: urlInput, note: noteInput };
  useFieldLine(nameInput);
  useFieldLine(urlInput);
  useFieldLine(noteInput);

  return (
    <div className="mapping-fields">
      {FIELDS.map((field) => {
        const id = `${baseId}-${field}`;
        const url = field === 'url';
        return (
          <Fragment key={field}>
            <label className={`field-label field-label-${field}`} htmlFor={id}>
              {LABEL[field]}
            </label>
            <input
              ref={refs[field]}
              id={id}
              className={url ? `field-input field-url field-input-${field}` : `field-input field-input-${field}`}
              type="text"
              inputMode={url ? 'url' : undefined}
              autoComplete="off"
              autoCapitalize={url ? 'off' : undefined}
              spellCheck={false}
              readOnly={readOnly}
              aria-invalid={invalid[field]}
              aria-describedby={describedBy[field] || undefined}
              value={values[field]}
              onChange={(event) => onChange(field, event.target.value)}
            />
          </Fragment>
        );
      })}
      {FIELDS.map((field) => {
        const copy = `Copy ${WORD[field]}`;
        return (
          <button
            key={`copy-${field}`}
            type="button"
            className={`form-button field-copy field-copy-${field}`}
            data-control={`copy-${field}`}
            aria-label={copy}
            title={copy}
            aria-disabled={waiting}
            onClick={() => onCopy(field)}
            onFocus={() => onCopyFocus?.(field)}
            onBlur={() => onCopyFocus?.(null)}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <path d={COPY_ICON} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

/** What Enter does with the focus on `field`'s copy button (L2). */
export function copySays(field: FieldName): string {
  return `Enter copies the ${WORD[field]}`;
}

/** What a copy came to, or what a form's last action came to when it stored nothing. */
export interface Said {
  text: string;
  alert: boolean;
}

/** Puts `value`, `field`'s as it stands, on the clipboard, saying what came of it. */
export function copyField(field: FieldName, value: string, say: (said: Said | null) => void) {
  copyText(value, `Copied the ${WORD[field]}`, say);
}

/** Puts `text` on the clipboard (G31), saying `copied`, or Chrome's message when it refuses. */
export function copyText(text: string, copied: string, say: (said: Said | null) => void) {
  say(null);
  navigator.clipboard.writeText(text).then(
    () => say({ text: copied, alert: false }),
    (error: unknown) => say({ text: `Not copied. Chrome said: ${chromeMessage(error)}`, alert: true }),
  );
}
