import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

export function Section({ title, icon, children }: { title: string; icon?: IconName; children: ReactNode }) {
  return (
    <section className="section">
      <h3 className="label">{icon && <Icon name={icon} size={12} />}{title}</h3>
      {children}
    </section>
  );
}

interface ButtonProps {
  icon?: IconName;
  children?: ReactNode;
  title?: string;
  active?: boolean;
  /** Filled blue when active, as for the tool in use. */
  solid?: boolean;
  className?: string;
  disabled?: boolean;
  onClick(): void;
}

export function Button({ icon, children, title, active, solid, className = '', disabled, onClick }: ButtonProps) {
  const state = active ? (solid ? 'solid' : 'active') : '';
  return (
    <button type="button" className={`btn ${state} ${className}`} title={title} aria-label={children ? undefined : title}
      aria-pressed={active} disabled={disabled} onClick={onClick}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Where to draw small marks, as values. */
  ticks?: number[];
  tone?: 'plain' | 'season' | 'day';
  onChange(value: number): void;
}

export function Slider({ label, value, min, max, step, ticks = [], tone = 'plain', onChange }: SliderProps) {
  return (
    <label className="slider">
      <span className="label center">{label}</span>
      <span className={`track ${tone}`}>
        {ticks.map((t) => <i key={t} style={{ left: `${((t - min) / (max - min)) * 100}%` }} />)}
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
          onChange={(e) => onChange(e.target.valueAsNumber)} />
      </span>
    </label>
  );
}
