export interface ChartSeries { name: string; color: string }
export interface ChartPoint { label: string; values: number[] }

/**
 * A stacked bar chart that needs no library: plain elements sized by percentage, so it scales on any screen and scrolls sideways inside
 * its own box when there are many bars. Every chart has a text description and a table alternative; colour is never the only signal.
 */
export function BarChart({ title, series, points, format = (n) => String(n) }: { title: string; series: ChartSeries[]; points: ChartPoint[]; format?: (n: number) => string }) {
  const totals = points.map((p) => p.values.reduce((a, b) => a + b, 0));
  const max = Math.max(0, ...totals);
  const sum = totals.reduce((a, b) => a + b, 0);
  const summary = `${title}. ${points.length} periods, total ${format(sum)}, highest ${format(max)}.`;
  return (
    <figure className="chart" aria-label={title}>
      <figcaption className="chart-title">{title}</figcaption>
      {max === 0 ? <p className="muted small chart-empty" role="status">No records in this period.</p> : (
        <>
          <ul className="chart-legend" aria-hidden="true">{series.map((s) => <li key={s.name}><span className="chart-swatch" style={{ background: s.color }} />{s.name}</li>)}</ul>
          <div className="chart-scroll">
            <div className="chart-bars" role="img" aria-label={summary} style={{ minWidth: `${Math.min(points.length * 14, 1100)}px` }}>
              {points.map((p, i) => (
                <div key={p.label + i} className="chart-col" title={`${p.label}: ${series.map((s, j) => `${s.name} ${format(p.values[j] ?? 0)}`).join(', ')}`}>
                  <div className="chart-stack" style={{ height: `${(totals[i]! / max) * 100}%` }}>
                    {p.values.map((v, j) => v > 0 && <span key={j} className="chart-seg" style={{ flexGrow: v, background: series[j]!.color }} />)}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="chart-axis muted small"><span>{points[0]?.label}</span><span>Highest {format(max)}</span><span>{points[points.length - 1]?.label}</span></div>
        </>
      )}
      <details className="chart-table">
        <summary>View as table</summary>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Period</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
            <tbody>{points.map((p, i) => <tr key={p.label + i}><td>{p.label}</td>{p.values.map((v, j) => <td key={j}>{format(v)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
