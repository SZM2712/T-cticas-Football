// Kit de gráficos en SVG (sin librerías) para los tableros de análisis. Marcas finas, rejilla
// discreta, un solo eje Y por gráfico, leyenda con ≥ 2 series, tooltip al pasar y tabla de datos.
// Colores por función (tokens en styles.css): --series-1 (nosotros), --series-2 (rival / en contra),
// --series-ref (media de la liga, referencia neutra).

import { useId, useState, type ReactNode } from "react";

const W = 640;

export interface Series {
  name: string;
  color: "1" | "2" | "3" | "4" | "ref";
  values: (number | null)[];
}

interface Tip {
  x: number;
  /** Píxeles, o un porcentaje de la altura ("40%") en gráficos que escalan. */
  y: number | string;
  lines: string[];
}

/** Marco común: título (qué muestra), subtítulo, leyenda, gráfico, tooltip y botón de tabla. */
export function ChartCard({ title, subtitle, legend, children, table, tip, wide }: {
  title: string;
  subtitle?: string;
  legend?: { name: string; color: Series["color"]; dashed?: boolean }[];
  children: ReactNode;
  table?: { head: string[]; rows: (string | number)[][] };
  tip?: Tip | null;
  wide?: boolean;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <figure className={`chart-card${wide ? " wide" : ""}`}>
      <figcaption>
        <div>
          <strong>{title}</strong>
          {subtitle && <span className="hint"> · {subtitle}</span>}
        </div>
        {table && <button className="link" onClick={() => setShowTable(!showTable)}>{showTable ? "▦" : "☰"}</button>}
      </figcaption>
      {legend && legend.length > 1 && (
        <div className="chart-legend">
          {legend.map((l) => <span key={l.name}><i className={`swatch s-${l.color}${l.dashed ? " dashed" : ""}`} />{l.name}</span>)}
        </div>
      )}
      {showTable && table ? (
        <div className="chart-table">
          <table className="grid">
            <thead><tr>{table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 0 ? "left" : ""}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="chart-body">
          {children}
          {tip && (
            <div className="chart-tip" style={{ left: `${(tip.x / W) * 100}%`, top: tip.y }}>
              {tip.lines.map((l, i) => <div key={i} className={i === 0 ? "tip-title" : ""}>{l}</div>)}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

/** Escala lineal con un tope "redondo" para el eje. */
function niceMax(x: number): number {
  if (x <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const k of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= x) return k * p;
  return 10 * p;
}

/** Paso "redondo" (1, 2, 2,5, 5 × 10^k) para unas ~4 divisiones. */
function niceStep(span: number): number {
  const raw = span / 4 || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= raw) return k * p;
  return 10 * p;
}

/** Dominio ampliado a pasos redondos y sus marcas. */
function niceDomain(lo: number, hi: number): { lo: number; hi: number; ticks: number[] } {
  const step = niceStep(hi - lo);
  const a = Math.floor(lo / step) * step;
  const b = Math.max(a + step, Math.ceil(hi / step) * step);
  const ticks: number[] = [];
  for (let v = a; v <= b + step / 1e6; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { lo: a, hi: b, ticks };
}

const PAD = { l: 44, r: 12, t: 10, b: 24 };

/** Líneas en un eje común (con cruz y tooltip). `invert` pone el mínimo arriba (puesto en la tabla). */
export function LineChart({ title, subtitle, series, labels, height = 200, min, max, invert, format = (x) => String(x), tipLabel, refLine, step, tickValues }: {
  title: string;
  subtitle?: string;
  series: Series[];
  labels: string[];
  height?: number;
  min?: number;
  max?: number;
  invert?: boolean;
  format?: (x: number) => string;
  tipLabel?: (i: number) => string;
  refLine?: { value: number; name: string };
  /** Línea escalonada (acumulados). */
  step?: boolean;
  /** Marcas del eje Y fijadas a mano (p. ej. puestos 1, 5, 10…). */
  tickValues?: number[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values).filter((x): x is number => x !== null);
  const dom = niceDomain(min ?? Math.min(0, ...all, refLine?.value ?? 0), max ?? Math.max(...all, refLine?.value ?? 0, 1e-9));
  const lo = min ?? dom.lo;
  const hi = max ?? dom.hi;
  const yTicks = tickValues ?? (min !== undefined || max !== undefined ? dom.ticks.filter((t) => t >= lo && t <= hi) : dom.ticks);
  const n = labels.length;
  const x = (i: number) => PAD.l + (n <= 1 ? 0 : (i * (W - PAD.l - PAD.r)) / (n - 1));
  const y = (v: number) => {
    const f = (v - lo) / (hi - lo || 1);
    return PAD.t + (invert ? f : 1 - f) * (height - PAD.t - PAD.b);
  };
  const path = (vals: (number | null)[]) => {
    let d = "";
    let prev: number | null = null;
    vals.forEach((v, i) => {
      if (v === null) { prev = null; return; }
      if (prev === null) d += `M${x(i)},${y(v)}`;
      else d += step ? `H${x(i)}V${y(v)}` : `L${x(i)},${y(v)}`;
      prev = v;
    });
    return d;
  };
  const tip: Tip | null = hover === null ? null : {
    x: x(hover), y: 8,
    lines: [tipLabel ? tipLabel(hover) : labels[hover] ?? "", ...series.map((s) => `${s.name}: ${s.values[hover] === null || s.values[hover] === undefined ? "—" : format(s.values[hover]!)}`)],
  };
  const every = Math.max(1, Math.ceil(n / 10));
  return (
    <ChartCard title={title} {...(subtitle ? { subtitle } : {})} legend={[...series.map((s) => ({ name: s.name, color: s.color })), ...(refLine ? [{ name: refLine.name, color: "ref" as const, dashed: true }] : [])]}
      table={{ head: ["", ...series.map((s) => s.name)], rows: labels.map((l, i) => [tipLabel ? tipLabel(i) : l, ...series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "—" : format(s.values[i]!)))]) }} tip={tip}>
      <svg viewBox={`0 0 ${W} ${height}`} className="chart" onMouseLeave={() => setHover(null)}>
        {yTicks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.l - 6} y={y(t) + 4} textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % every === 0 && <text key={i} className="axis" x={x(i)} y={height - 6} textAnchor="middle">{l}</text>)}
        {refLine && <line className="ref-line" x1={PAD.l} x2={W - PAD.r} y1={y(refLine.value)} y2={y(refLine.value)} />}
        {hover !== null && <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={height - PAD.b} />}
        {series.map((s) => <path key={s.name} className={`line s-${s.color}`} d={path(s.values)} />)}
        {hover !== null && series.map((s) => s.values[hover] !== null && s.values[hover] !== undefined && (
          <circle key={s.name} className={`dot s-${s.color}`} cx={x(hover)} cy={y(s.values[hover]!)} r={4.5} />
        ))}
        {labels.map((_, i) => (
          <rect key={i} className="hit" x={x(i) - (W - PAD.l - PAD.r) / Math.max(1, n - 1) / 2} y={0} width={(W - PAD.l - PAD.r) / Math.max(1, n - 1)} height={height} onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
    </ChartCard>
  );
}

/** Barras enfrentadas por partido: a favor hacia arriba (serie 1), en contra hacia abajo (serie 2). */
export function MirrorBars({ title, subtitle, up, down, labels, upName, downName, tipLabel, height = 180 }: {
  title: string;
  subtitle?: string;
  up: number[];
  down: number[];
  labels: string[];
  upName: string;
  downName: string;
  tipLabel?: (i: number) => string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const m = niceMax(Math.max(1, ...up, ...down));
  const n = labels.length;
  const mid = PAD.t + (height - PAD.t - PAD.b) / 2;
  const half = (height - PAD.t - PAD.b) / 2;
  const slot = (W - PAD.l - PAD.r) / Math.max(1, n);
  const bw = Math.max(3, Math.min(22, slot - 2));
  const x = (i: number) => PAD.l + i * slot + (slot - bw) / 2;
  const h = (v: number) => (v / m) * half;
  const tip: Tip | null = hover === null ? null : { x: x(hover) + bw / 2, y: 8, lines: [tipLabel ? tipLabel(hover) : labels[hover] ?? "", `${upName}: ${up[hover]}`, `${downName}: ${down[hover]}`] };
  return (
    <ChartCard title={title} {...(subtitle ? { subtitle } : {})} legend={[{ name: upName, color: "1" }, { name: downName, color: "2" }]} tip={tip}
      table={{ head: ["", upName, downName], rows: labels.map((l, i) => [tipLabel ? tipLabel(i) : l, up[i] ?? 0, down[i] ?? 0]) }}>
      <svg viewBox={`0 0 ${W} ${height}`} className="chart" onMouseLeave={() => setHover(null)}>
        {[m, m / 2, 0, m / 2, m].map((t, i) => {
          const yy = PAD.t + (i * half) / 2;
          return <g key={i}><line className={i === 2 ? "base-line" : "grid-line"} x1={PAD.l} x2={W - PAD.r} y1={yy} y2={yy} /><text className="axis" x={PAD.l - 6} y={yy + 4} textAnchor="end">{t}</text></g>;
        })}
        {labels.map((_, i) => (
          <g key={i} className={hover === i ? "hovered" : ""}>
            {up[i]! > 0 && <path className="bar s-1" d={roundedBar(x(i), mid - h(up[i]!), bw, h(up[i]!), "up")} />}
            {down[i]! > 0 && <path className="bar s-2" d={roundedBar(x(i), mid, bw, h(down[i]!), "down")} />}
            <rect className="hit" x={PAD.l + i * slot} y={0} width={slot} height={height} onMouseEnter={() => setHover(i)} />
          </g>
        ))}
        {labels.map((l, i) => i % Math.max(1, Math.ceil(n / 10)) === 0 && <text key={i} className="axis" x={x(i) + bw / 2} y={height - 6} textAnchor="middle">{l}</text>)}
      </svg>
    </ChartCard>
  );
}

/** Barra con el extremo de datos redondeado (4px) y anclada a la base. */
function roundedBar(x: number, y: number, w: number, h: number, dir: "up" | "down" | "right"): string {
  const r = Math.min(4, w / 2, h);
  if (dir === "up") return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  if (dir === "down") return `M${x},${y}V${y + h - r}Q${x},${y + h} ${x + r},${y + h}H${x + w - r}Q${x + w},${y + h} ${x + w},${y + h - r}V${y}Z`;
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

/** Barras horizontales (una serie) con etiqueta directa del valor. Opcional: marca de referencia por fila. */
export function HBars({ title, subtitle, rows, format = (x) => String(x), color = "1", refName, seriesName }: {
  title: string;
  subtitle?: string;
  /** Nombre de la serie en la leyenda (si hay referencia). */
  seriesName?: string;
  rows: { label: string; value: number; ref?: number }[];
  format?: (x: number) => string;
  color?: Series["color"];
  refName?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const rowH = 26;
  const labelW = 170;
  const height = rows.length * rowH + 8;
  const m = niceMax(Math.max(1e-9, ...rows.map((r) => Math.max(Math.abs(r.value), r.ref ?? 0))));
  const x = (v: number) => (v / m) * (W - labelW - 80);
  const tip: Tip | null = hover === null ? null : {
    x: labelW + x(Math.abs(rows[hover]!.value)), y: hover * rowH,
    lines: [rows[hover]!.label, format(rows[hover]!.value), ...(rows[hover]!.ref !== undefined && refName ? [`${refName}: ${format(rows[hover]!.ref!)}`] : [])],
  };
  return (
    <ChartCard title={title} {...(subtitle ? { subtitle } : {})} tip={tip}
      {...(refName ? { legend: [{ name: seriesName ?? title, color }, { name: refName, color: "ref" as const, dashed: true }] } : {})}
      table={{ head: ["", title, ...(refName ? [refName] : [])], rows: rows.map((r) => [r.label, format(r.value), ...(refName ? [r.ref !== undefined ? format(r.ref) : "—"] : [])]) }}>
      <svg viewBox={`0 0 ${W} ${height}`} className="chart" onMouseLeave={() => setHover(null)}>
        {rows.map((r, i) => (
          <g key={i} className={hover === i ? "hovered" : ""}>
            <text className="label" x={labelW - 8} y={i * rowH + 17} textAnchor="end">{r.label.length > 24 ? `${r.label.slice(0, 23)}…` : r.label}</text>
            <path className={`bar s-${r.value < 0 ? "2" : color}`} d={roundedBar(labelW, i * rowH + 6, Math.max(2, x(Math.abs(r.value))), 14, "right")} />
            {r.ref !== undefined && <line className="ref-tick" x1={labelW + x(r.ref)} x2={labelW + x(r.ref)} y1={i * rowH + 2} y2={i * rowH + 24} />}
            <text className="value" x={labelW + Math.max(2, x(Math.abs(r.value))) + 6} y={i * rowH + 17}>{format(r.value)}</text>
            <rect className="hit" x={0} y={i * rowH} width={W} height={rowH} onMouseEnter={() => setHover(i)} />
          </g>
        ))}
      </svg>
    </ChartCard>
  );
}

/** Dispersión (una serie): cada punto un jugador; tooltip con su nombre. */
export function Scatter({ title, subtitle, points, xName, yName, formatX = (x) => String(x), formatY = (y) => String(y), height = 240 }: {
  title: string;
  subtitle?: string;
  points: { x: number; y: number; label: string }[];
  xName: string;
  yName: string;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  if (!points.length) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const dx = niceDomain(Math.min(...xs), Math.max(...xs));
  const dy = niceDomain(Math.min(...ys), Math.max(...ys));
  const [x0, x1, y0, y1] = [dx.lo, dx.hi, dy.lo, dy.hi];
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (v: number) => PAD.t + (1 - (v - y0) / (y1 - y0)) * (height - PAD.t - PAD.b - 10);
  const p = hover === null ? null : points[hover]!;
  const tip: Tip | null = p ? { x: sx(p.x), y: Math.max(0, sy(p.y) - 56), lines: [p.label, `${xName}: ${formatX(p.x)}`, `${yName}: ${formatY(p.y)}`] } : null;
  return (
    <ChartCard title={title} {...(subtitle ? { subtitle } : {})} tip={tip}
      table={{ head: ["", xName, yName], rows: points.map((q) => [q.label, formatX(q.x), formatY(q.y)]) }}>
      <svg viewBox={`0 0 ${W} ${height}`} className="chart" aria-labelledby={id} onMouseLeave={() => setHover(null)}>
        {dy.ticks.map((t) => <g key={t}><line className="grid-line" x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} /><text className="axis" x={PAD.l - 6} y={sy(t) + 4} textAnchor="end">{formatY(t)}</text></g>)}
        {dx.ticks.map((t) => <text key={t} className="axis" x={sx(t)} y={height - 14} textAnchor="middle">{formatX(t)}</text>)}
        <text className="axis-title" x={W - PAD.r} y={height - 2} textAnchor="end">{xName} →</text>
        <text className="axis-title" x={PAD.l} y={PAD.t - 1}>↑ {yName}</text>
        {points.map((q, i) => (
          <circle key={i} className={`dot s-1${hover === i ? " active" : ""}`} cx={sx(q.x)} cy={sy(q.y)} r={hover === i ? 6 : 4.5} onMouseEnter={() => setHover(i)}>
            <title>{q.label}</title>
          </circle>
        ))}
      </svg>
    </ChartCard>
  );
}

/** Cifra destacada (cuando la respuesta es un número, no un gráfico). */
export function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "ok" | "bad" }) {
  return (
    <div className="stat-tile">
      <span className="stat-label">{label}</span>
      <strong className={`stat-value${tone ? ` ${tone}` : ""}`}>{value}</strong>
      {note && <span className="hint">{note}</span>}
    </div>
  );
}

/** Bloque bloqueado: lo que verías con un departamento mejor. */

/** Eje del radar: valor en el centro (lo) y en el borde (hi); si lo > hi, menos es mejor. */
export interface RadarAxis {
  label: string;
  lo: number;
  hi: number;
  format: (x: number) => string;
}

/** Parte un rótulo largo en líneas de ~16 caracteres. */
function wrap(text: string, max = 16): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if (line && (line + " " + w).length > max) {
      out.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}

/**
 * Radar de comparación (estilo informe de scouting): cada eje tiene su propia escala, del centro
 * (percentil bajo de la referencia) al borde (percentil alto). Hasta 4 jugadores superpuestos.
 */
export function Radar({ title, subtitle, axes, series, extra }: {
  title: string;
  subtitle?: string;
  axes: RadarAxis[];
  series: { name: string; color: Series["color"]; values: (number | null)[]; note?: (number | undefined)[] }[];
  /** Texto bajo cada valor en el tooltip (p. ej. percentil). */
  extra?: (series: number, axis: number) => string | undefined;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const RW = 720;
  const RH = 520;
  const cx = RW / 2;
  const cy = RH / 2 + 4;
  const R = 160;
  const n = axes.length;
  const ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pos = (i: number, t: number) => [cx + Math.cos(ang(i)) * R * t, cy + Math.sin(ang(i)) * R * t] as const;
  const frac = (a: RadarAxis, v: number) => Math.max(0, Math.min(1, (v - a.lo) / (a.hi - a.lo || 1)));
  const radius = (a: RadarAxis, v: number | null) => (v === null ? 0.04 : 0.08 + 0.92 * frac(a, v));
  const rings = [0.25, 0.5, 0.75, 1];
  const tip: Tip | null = hover === null ? null : (() => {
    const a = axes[hover]!;
    const [x, y] = pos(hover, 1.05);
    return {
      x: (x / RW) * W,
      y: `${Math.max(0, Math.min(85, (y / RH) * 100))}%`,
      lines: [a.label, ...series.map((s, si) => {
        const v = s.values[hover];
        const e = extra?.(si, hover);
        return `${s.name}: ${v === null || v === undefined ? "—" : a.format(v)}${e ? ` · ${e}` : ""}`;
      })],
    };
  })();
  return (
    <ChartCard
      wide
      title={title}
      {...(subtitle ? { subtitle } : {})}
      legend={series.map((s) => ({ name: s.name, color: s.color }))}
      table={{ head: ["", ...series.map((s) => s.name)], rows: axes.map((a, i) => [a.label, ...series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "—" : a.format(s.values[i]!)))]) }}
      tip={tip}
    >
      <svg className="chart radar" viewBox={`0 0 ${RW} ${RH}`} role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
        {rings.map((t) => (
          <polygon key={t} className={`radar-ring${t === 1 ? " outer" : ""}`} points={axes.map((_, i) => pos(i, 0.08 + 0.92 * t).join(",")).join(" ")} />
        ))}
        {axes.map((a, i) => {
          const [x, y] = pos(i, 1);
          return (
            <g key={i}>
              <line className="grid-line" x1={cx} y1={cy} x2={x} y2={y} />
              {[0.5, 1].map((t) => {
                const [tx, ty] = pos(i, 0.08 + 0.92 * t);
                return <text key={t} className="radar-tick" x={tx} y={ty - 3} textAnchor="middle">{a.format(a.lo + (a.hi - a.lo) * t)}</text>;
              })}
            </g>
          );
        })}
        {series.map((s) => (
          <g key={s.name} className={`radar-series s-${s.color}`}>
            <polygon className="radar-area" points={axes.map((a, i) => pos(i, radius(a, s.values[i] ?? null)).join(",")).join(" ")} />
            {axes.map((a, i) => {
              const [x, y] = pos(i, radius(a, s.values[i] ?? null));
              return <circle key={i} className={`dot s-${s.color}${hover === i ? " active" : ""}`} cx={x} cy={y} r={4} />;
            })}
          </g>
        ))}
        {axes.map((a, i) => {
          const c = Math.cos(ang(i));
          const [x, y] = pos(i, 1.13);
          const anchor = c > 0.25 ? "start" : c < -0.25 ? "end" : "middle";
          const lines = wrap(a.label);
          const top = Math.sin(ang(i)) < -0.5 ? -(lines.length * 13 + 14) + 6 : Math.sin(ang(i)) > 0.5 ? 6 : -((lines.length * 13 + 14) / 2) + 6;
          return (
            <g key={i} className={hover === i ? "hovered" : ""}>
              <text className="label" x={x} y={y + top} textAnchor={anchor}>
                {lines.map((l, k) => <tspan key={k} x={x} dy={k ? 13 : 0}>{l}</tspan>)}
              </text>
              <text className="value" x={x} y={y + top + lines.length * 13 + 2} textAnchor={anchor}>
                {series.map((s, si) => {
                  const v = s.values[i];
                  return (
                    <tspan key={si}>
                      {si > 0 ? "  " : ""}
                      <tspan className={`radar-bullet s-${s.color}`}>●</tspan>
                      {` ${v === null || v === undefined ? "—" : a.format(v)}`}
                    </tspan>
                  );
                })}
              </text>
            </g>
          );
        })}
        {axes.map((_, i) => {
          const a0 = ang(i) - Math.PI / n;
          const a1 = ang(i) + Math.PI / n;
          const rr = R * 1.3;
          return (
            <path key={i} className="hit" d={`M${cx},${cy} L${cx + Math.cos(a0) * rr},${cy + Math.sin(a0) * rr} A${rr},${rr} 0 0 1 ${cx + Math.cos(a1) * rr},${cy + Math.sin(a1) * rr} Z`}
              onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
          );
        })}
      </svg>
      {/* En pantallas estrechas: una fila por eje con barras en la misma escala. */}
      <div className="radar-bars">
        {axes.map((a, i) => (
          <div key={i} className="radar-bar-row">
            <div className="radar-bar-label">{a.label}</div>
            {series.map((s, si) => {
              const v = s.values[i];
              const w = v === null || v === undefined ? 0 : Math.max(2, frac(a, v) * 100);
              const e = extra?.(si, i);
              return (
                <div key={si} className="radar-bar">
                  <span className="track"><span className={`fill s-${s.color}`} style={{ width: `${w}%` }} /></span>
                  <span className="val">{v === null || v === undefined ? "—" : a.format(v)}{e ? <span className="hint"> · {e}</span> : null}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </ChartCard>
  );
}
