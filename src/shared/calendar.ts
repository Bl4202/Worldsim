import type { TwcCalendar } from '../import/twcReader.ts';
import { DEG } from './geo.ts';

export interface WorldDate {
  year: number;
  month: number;
  /** 1-based, as people write it. */
  day: number;
  dayOfYear: number;
  hour: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Turns "days since the start of year 0" into dates of the world's own calendar. */
export class Calendar {
  readonly spec: TwcCalendar;
  readonly dayHours: number;
  readonly axialTilt: number;

  constructor(spec: TwcCalendar, dayHours: number, axialTilt: number) {
    this.spec = spec;
    this.dayHours = dayHours;
    this.axialTilt = axialTilt;
  }

  get yearLength(): number {
    return this.spec.yearLength;
  }

  /** `day` may have a fraction: the time of day. */
  dayOf(year: number, dayOfYear = 0, hour = 0): number {
    return year * this.yearLength + dayOfYear + hour / this.dayHours;
  }

  date(day: number): WorldDate {
    const whole = Math.floor(day + 1e-9);
    const year = Math.floor(whole / this.yearLength);
    const dayOfYear = whole - year * this.yearLength;
    let month = 0;
    let left = dayOfYear;
    while (month < this.spec.months.length - 1 && left >= this.spec.months[month].days) {
      left -= this.spec.months[month].days;
      month++;
    }
    return { year, month, day: left + 1, dayOfYear, hour: Math.max(0, day - whole) * this.dayHours };
  }

  monthName(month: number): string {
    return this.spec.months[month]?.name ?? `Month ${month + 1}`;
  }

  format(day: number, withTime = false): string {
    const d = this.date(day);
    const text = `${d.day} ${this.monthName(d.month)}, Year ${d.year}`;
    return withTime ? `${text}, ${formatHour(d.hour)}` : text;
  }

  /** 0 at the northern winter solstice, 0.25 at the spring equinox, 0.5 at the summer solstice. */
  season(day: number): number {
    return mod((mod(day, this.yearLength) - this.spec.equinoxDay) / this.yearLength + 0.25, 1);
  }

  seasonName(day: number, northern: boolean): string {
    const s = mod(this.season(day) + (northern ? 0 : 0.5), 1);
    // Each season runs from its solstice or equinox to the next one.
    return ['Winter', 'Spring', 'Summer', 'Autumn'][Math.floor(s * 4) % 4];
  }

  /** Latitude where the sun stands overhead, in degrees. */
  sunLatitude(day: number): number {
    return this.axialTilt * -Math.cos(this.season(day) * 2 * Math.PI);
  }

  /** Longitude where it is noon, in degrees. The clock shows the time at longitude 0. */
  sunLongitude(day: number): number {
    return mod(180 - (day - Math.floor(day)) * 360 + 180, 360) - 180;
  }

  /** Hours of daylight at a latitude, from 0 to a full day. */
  dayLength(day: number, lat: number): number {
    const x = -Math.tan(lat * DEG) * Math.tan(this.sunLatitude(day) * DEG);
    return (Math.acos(Math.max(-1, Math.min(1, x))) / Math.PI) * this.dayHours;
  }
}

export function formatHour(hour: number): string {
  const minutes = Math.floor(hour * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
