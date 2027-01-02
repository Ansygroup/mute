import * as React from 'react';
import { CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight } from './icons';
import { cn } from '../lib/utils';
import '../design/fields.css';

/*
 * The two controls the app kept borrowing from the browser: a list of choices and a day.
 *
 * A native <select> and a native date input bring the operating system's own chrome into a room
 * that has none: their own font, their own arrow, a calendar that belongs to the OS. These are the
 * same controls built from the room's own surfaces, so they take its ground, its type and its
 * focus ring, and the calendar is ours.
 */

export function Select<T extends string>({
  value,
  values,
  labels,
  onChange,
  ariaLabel,
  className,
  id,
  disabled = false,
}: {
  value: T;
  values: readonly T[];
  labels: Record<T, string>;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);
  const commit = (next: T) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <div className={cn('app-select', className)} ref={root}>
      <button
        id={id}
        type="button"
        className="app-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((shown) => !shown)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        <span className="app-select-value">{labels[value] ?? value}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="app-select-list">
          {values.map((item) => (
            <button
              key={item}
              type="button"
              className={cn('app-select-option', item === value && 'is-selected')}
              aria-pressed={item === value}
              onClick={() => commit(item)}
            >
              <span>{labels[item] ?? item}</span>
              {item === value && <Check size={13} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** The day a `YYYY-MM-DD` string names, at noon so a timezone can never move it. */
function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return Number.isNaN(day.getTime()) ? null : day;
}

function dayString(day: Date) {
  const month = `${day.getMonth() + 1}`.padStart(2, '0');
  const date = `${day.getDate()}`.padStart(2, '0');
  return `${day.getFullYear()}-${month}-${date}`;
}

function pretty(value: string) {
  const day = parseDay(value);
  return day ? `${day.getDate()} ${MONTHS[day.getMonth()].slice(0, 3)} ${day.getFullYear()}` : '';
}

export function DateField({
  value,
  onChange,
  min,
  ariaLabel,
  id,
  className,
  disabled = false,
}: {
  /** `YYYY-MM-DD`, or an empty string for no day. */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  ariaLabel?: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const selected = parseDay(value);
  const [month, setMonth] = React.useState(
    () =>
      new Date((selected ?? new Date()).getFullYear(), (selected ?? new Date()).getMonth(), 1, 12),
  );
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);
  React.useEffect(() => {
    if (!open) return;
    const day = parseDay(value);
    if (day) setMonth(new Date(day.getFullYear(), day.getMonth(), 1, 12));
  }, [open, value]);
  const floor = min ? parseDay(min) : null;
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from(
      { length: days },
      (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1, 12),
    ),
  ];
  const shift = (by: number) =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1, 12));
  return (
    <div className={cn('app-date', className)} ref={root}>
      <button
        id={id}
        type="button"
        className="app-date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((shown) => !shown)}
      >
        <span className={cn('app-date-value', !value && 'is-empty')}>
          {value ? pretty(value) : 'No date'}
        </span>
        <CalendarClock size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="app-date-pop" role="dialog" aria-label={ariaLabel ?? 'Pick a day'}>
          <div className="app-date-head">
            <button
              type="button"
              className="app-date-step"
              onClick={() => shift(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="app-date-month">
              {MONTHS[month.getMonth()]} {month.getFullYear()}
            </span>
            <button
              type="button"
              className="app-date-step"
              onClick={() => shift(1)}
              aria-label="Next month"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="app-date-week">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="app-date-grid">
            {cells.map((day, index) =>
              day ? (
                <button
                  key={dayString(day)}
                  type="button"
                  className={cn(
                    'app-date-day',
                    value === dayString(day) && 'is-selected',
                    index === 0 && 'is-first',
                  )}
                  disabled={Boolean(floor && day < floor)}
                  aria-pressed={value === dayString(day)}
                  onClick={() => {
                    onChange(dayString(day));
                    setOpen(false);
                  }}
                >
                  {day.getDate()}
                </button>
              ) : (
                <span key={`gap-${index}`} />
              ),
            )}
          </div>
          <div className="app-date-foot">
            <button
              type="button"
              className="app-date-clear"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
            >
              No date
            </button>
            <button
              type="button"
              className="app-date-today"
              onClick={() => {
                const today = new Date();
                const day = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
                if (!floor || day >= floor) {
                  onChange(dayString(day));
                  setOpen(false);
                }
              }}
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
