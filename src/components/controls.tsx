"use client";

type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  def: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  log?: boolean; // logarithmic mapping (frequencies, times)
  disabled?: boolean;
};

/** Labelled slider. Double-click resets to default. */
export function Slider({ label, value, min, max, step, def, format, onChange, log, disabled }: SliderProps) {
  const toPos = (v: number) => (log ? (Math.log(v / min) / Math.log(max / min)) * 1000 : v);
  const fromPos = (p: number) => (log ? min * Math.pow(max / min, p / 1000) : p);
  return (
    <label className={`slider ${disabled ? "disabled" : ""}`} onDoubleClick={() => onChange(def)} title="Double-click to reset">
      <span className="slider-label">{label}</span>
      <input
        type="range"
        min={log ? 0 : min}
        max={log ? 1000 : max}
        step={log ? 1 : step}
        value={toPos(value)}
        onChange={(e) => {
          const v = fromPos(Number(e.target.value));
          onChange(log ? Number(v.toPrecision(3)) : v);
        }}
      />
      <span className="slider-value">{format ? format(value) : value}</span>
    </label>
  );
}

export const fmtDb = (v: number) => (v <= -60 ? "-∞ dB" : `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`);
export const fmtPan = (v: number) => (Math.abs(v) < 0.005 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);
export const fmtHz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`);
export const fmtMs = (v: number) => (v >= 1 ? `${v.toFixed(2)} s` : `${Math.round(v * 1000)} ms`);
export const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
