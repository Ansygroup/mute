import { Area, AreaChart } from '@bklit/ui';

/*
 * The month's spending as an area, drawn by the chart vocabulary rather than by hand.
 *
 * Measured and not yet mounted. The chart it would replace is a working slider: pointer and
 * keyboard select a day, the summary follows, and the cursor and the selected point are drawn. This
 * one draws a gradient and a curve and nothing interactive, so swapping it would draw less than the
 * hand-drawn chart does - which is the one thing the swap was not allowed to do. It stays here,
 * wired and typed, for the screen where the vocabulary adds something the app does not already
 * have, and for the day the interactive chart is rebuilt on it.
 *
 * The look is the room's, not the library's: the fill and the line take the room's own tokens and
 * no Bklit stylesheet is imported, so what arrives is the drawing - scales, gradient, the curve -
 * and not a second design language. The interactive day selection stays with the caller: this is
 * the picture, and the element around it keeps the slider semantics it always had.
 */
export function UsageSpendChart({
  daily,
  elapsedDays,
  limit,
}: {
  daily: number[];
  elapsedDays: number;
  limit?: number;
}) {
  const points = daily.map((spend, index) => ({
    day: String(index + 1),
    spend,
    limit: limit ?? 0,
  }));
  return (
    <div className="usage-spend-chart" aria-hidden="true">
      <AreaChart
        data={points}
        xDataKey="day"
        aspectRatio="6 / 1"
        margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
      >
        <Area
          dataKey="spend"
          fill="var(--accent)"
          stroke="var(--foreground)"
          strokeWidth={2}
          fillOpacity={0.18}
          gradientToOpacity={0}
          animate={false}
          showHighlight={false}
          showMarkers={false}
        />
        {limit !== undefined && (
          <Area
            dataKey="limit"
            fill="transparent"
            stroke="var(--warning)"
            strokeWidth={1}
            showLine
            animate={false}
            showHighlight={false}
            showMarkers={false}
          />
        )}
      </AreaChart>
      <span className="usage-spend-chart-elapsed" data-days={elapsedDays} />
    </div>
  );
}
