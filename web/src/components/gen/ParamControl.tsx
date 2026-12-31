import type { ReactNode } from 'react';
import { Slider, Tooltip } from '@mantine/core';
import { formatSeconds, genUsd, optionPrice, optionsWith, ratioOf, settingOf, GEN_COUNT_PARAM, type GenGiven, type GenModel, type GenParam, type GenValues } from '@lines/shared';
import { PillSwitch } from '../PillSwitch';
import { QuietMenu } from '../QuietMenu';
import { EffortMenu } from '../EffortMenu';
import styles from '../Composer.module.css';
import './gen.css';

/** A ratio as a small frame of that shape, all about the same area; `auto` is dashed. */
function RatioGlyph({ ratio }: { ratio: string }) {
  const known = ratioOf(ratio);
  const r = known ?? 1;
  const side = (n: number) => Math.max(3, Math.min(14, Math.round(9 * n)));
  return (
    <span
      aria-hidden
      style={{
        width: side(Math.sqrt(r)),
        height: side(1 / Math.sqrt(r)),
        flexShrink: 0,
        boxSizing: 'border-box',
        border: `1.2px ${known ? 'solid' : 'dashed'} currentColor`,
        borderRadius: 1.5,
        opacity: 0.75,
      }}
    />
  );
}

/** Chat's effort control, with the model's levels. A model without one keeps it in place, on Auto and disabled. */
export function GenEffort({
  model,
  param,
  value,
  onChange,
  inline,
}: {
  model: string;
  param?: GenParam;
  value?: string;
  onChange: (value: string) => void;
  inline?: boolean;
}) {
  return (
    <EffortMenu
      options={param?.options ?? [{ value: 'auto', label: 'Auto' }]}
      // What it was set to may not be on offer with what is attached now.
      value={param ? settingOf(param, value === undefined ? {} : { [param.id]: value }) : 'auto'}
      onChange={onChange}
      disabled={!param}
      inline={inline}
      tooltip={param ? 'How hard the model plans before it draws' : `${model} has no effort setting`}
    />
  );
}

/** How many to make, beside the model: it belongs to the run, so every model has it. */
export function CountSwitch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <PillSwitch aria-label={GEN_COUNT_PARAM.label} value={value} onChange={onChange} items={GEN_COUNT_PARAM.options!} />;
}

/** A short slider on the pills' track, with the value beside it. */
function RangeControl({ param, value, onChange }: { param: GenParam; value: string; onChange: (value: string) => void }) {
  const range = param.range!;
  const at = Number(value);
  // Many stops are held to, not drawn: thirty notches are a line of their own.
  const notches = (range.marks?.length ?? 0) <= 8;
  return (
    <Tooltip label={param.label} openDelay={400}>
      <div className="lines-gen-range">
        <Slider
          aria-label={param.label}
          w={104}
          size={3}
          thumbSize={11}
          color="var(--composer-strong)"
          min={range.min}
          max={range.max}
          step={range.step}
          marks={range.marks?.map((m) => ({ value: m }))}
          restrictToMarks={!!range.marks}
          label={null}
          value={at}
          onChange={(v) => onChange(String(v))}
          styles={{
            thumb: { background: 'var(--composer-text)', border: 0 },
            // Stops: small notches in the track, not beads on it.
            mark: { width: 3, height: 3, border: 0, borderRadius: 2, background: 'var(--composer-faint)', display: notches ? undefined : 'none' },
          }}
        />
        <span className="lines-gen-range-value">{range.unit === 'seconds' ? formatSeconds(at) : String(Math.round(at * 100) / 100)}</span>
      </div>
    </Tooltip>
  );
}

/** One control per kind of setting, so a setting looks the same on every model. */
export function ParamControl({
  model,
  values,
  given,
  param,
  onChange,
  inline,
  position,
}: {
  model: GenModel;
  /** All of the draft's: what a choice costs depends on the others. */
  values: GenValues;
  /** What the model is given: that can change the price as well. */
  given: GenGiven;
  param: GenParam;
  onChange: (value: string) => void;
  /** In a popover: menus open in place. */
  inline?: boolean;
  position: 'top-start' | 'bottom-start' | 'bottom-end';
}) {
  const value = param.text !== undefined ? (values[param.id] ?? param.initial) : settingOf(param, values);
  if (param.range) return <RangeControl param={param} value={value} onChange={onChange} />;
  if (param.long)
    return <textarea className="lines-gen-text lines-gen-long" rows={6} value={value} placeholder={param.text} aria-label={param.label} onChange={(e) => onChange(e.currentTarget.value)} />;
  if (param.text !== undefined)
    return (
      <input
        className="lines-gen-text"
        value={value}
        placeholder={param.text}
        aria-label={param.label}
        spellCheck={false}
        inputMode={param.numeric ? 'numeric' : undefined}
        onChange={(e) => onChange(param.numeric ? e.currentTarget.value.replace(/[^\d.-]/g, '') : e.currentTarget.value)}
      />
    );
  const options = optionsWith(param, values);
  const hintFor = (v: string, hint?: string): string | undefined => {
    if (hint) return hint;
    // Speech is priced by the text: a tier's own price says nothing there.
    const price = model.makes === 'speech' ? null : optionPrice(model, values, param, v, given);
    return price === null ? undefined : genUsd(price);
  };
  // Two or three short choices of the model's own: pills. What models share is always a dropdown.
  if (!param.concept && options.length <= 3 && options.every((o) => o.label.length <= 8)) {
    return (
      <PillSwitch
        aria-label={param.label}
        value={value}
        onChange={onChange}
        items={options.map((o) => {
          const hint = hintFor(o.value, o.hint);
          return { value: o.value, label: o.label, tooltip: hint ? `${param.label} · ${hint}` : param.label };
        })}
      />
    );
  }
  const chosen = options.find((o) => o.value === value);
  return (
    <QuietMenu
      title={param.label}
      tooltip={param.concept ? param.label : undefined}
      // "Low" says nothing in a row of settings; "Low quality" does.
      display={param.concept === 'quality' && chosen ? `${chosen.label} ${param.label.toLowerCase()}` : undefined}
      value={value}
      onChange={onChange}
      width={param.concept === 'aspect' ? 176 : undefined}
      options={options.map((o) => ({
        value: o.value,
        label: o.label,
        hint: hintFor(o.value, o.hint),
        icon: param.concept === 'aspect' ? <RatioGlyph ratio={o.value} /> : undefined,
      }))}
      inline={inline}
      position={position}
    />
  );
}

/** `tall`: the control stands below its name, as wide as the list. */
export function SettingRow({ label, tall, children }: { label: string; tall?: boolean; children: ReactNode }) {
  return (
    <div className="lines-gen-setting" data-tall={tall || undefined}>
      <span className="lines-gen-setting-label">{label}</span>
      {children}
    </div>
  );
}

/** What a group of settings is about, as the composer's menus head theirs. */
export const SettingGroup = ({ children }: { children: ReactNode }) => <div className="lines-gen-group">{children}</div>;

/** A line of a frosted menu that is not a Mantine menu's: it stays open. */
export function MenuLine({ icon, label, onClick, phone }: { icon: ReactNode; label: string; onClick: () => void; phone?: boolean }) {
  return (
    <button type="button" className={`${styles.menuItem} lines-gen-line`} data-phone={phone || undefined} onClick={onClick}>
      <span className={styles.menuItemLabel}>
        {icon}
        {label}
      </span>
    </button>
  );
}
