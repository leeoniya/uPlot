/** A column of numbers, in a JavaScript array or a numeric typed array. */
export type Column = ArrayLike<number>;

/** One axis of a uniform grid. Exactly one of `step` and `factor` specifies its spacing. */
export type GridAxis = {
	/** Source anchor of the first bin, even if that bin is empty. */
	start: number;
	/** Number of source bins, including empty bins but not display spacers. */
	bins: number;
	/** Anchor position: -1 for the upper edge, 0 for the center, 1 for the lower edge. Geometric centers lie halfway between edges in log space. */
	align: -1 | 0 | 1;
	/** Integer ranks on a unit grid. Numeric coordinates omit this flag, even on a unit grid. */
	ordinal?: true;
	/** Source strings in order: one per category center or one per source histogram edge. */
	labels?: string[];
	/** Source bounds of the bucket that straddles zero. */
	zeroBucket?: [lo: number, hi: number];
	/**
	 * Signed edges of the regular geometric bins nearest zero, excluding the zero bucket.
	 * A null entry means that side has no regular bins. An uninterrupted run or a lone zero bucket omits this pair.
	 */
	nearZero?: [negativeEdge: number | null, positiveEdge: number | null];
} & (
	| { step: number; factor?: never } // Arithmetic width > 0.
	| { factor: number; step?: never } // Geometric ratio > 1.
);

/**
 * A sparse frame for a mode-2 heatmap. `adaptHeatmapFrame(source)` returns this shape directly.
 * `plugin.config({grid})` stages only the grid. The caller passes `frame.data` to the plot constructor or to `u.setData()`.
 *
 * - The adapters always supply `grid.x.time`. A hand-built frame can omit it.
 * - On a time axis, X anchors and edges use Unix milliseconds, including the bounds from `cellAt(i)`.
 *   `grid.x.start` is a timestamp. An arithmetic `grid.x.step` is a duration in milliseconds.
 *   For a time plot, set `ms: 1` in the top-level uPlot options, not on the frame. A custom `tzDate` receives milliseconds.
 *   Numeric X and Y keep their source units. Ordinal axes use ranks.
 * - The three columns have equal lengths. Each index identifies one occupied cell by its finite X and Y anchors.
 *   Counts must be finite and positive. Fractions are valid. X increases between runs of equal X anchors.
 *   Y increases strictly within each run. Empty bins need no entries.
 * - All ordinal grids use `step: 1`. Centered categories use `start: 0` and `align: 0`.
 *   Ordinal `le` histograms use one-based upper-edge ranks (`start: 1`, `align: -1`).
 *   Ordinal `ge` histograms use zero-based lower-edge ranks (`start: 0`, `align: 1`).
 * - `adaptHeatmapFrame(source)` and `adaptHeatmapFrame(source, false)` return the ordinary representation.
 *   `adaptHeatmapFrame(source, true)` requests numeric coordinates. Unsupported histograms stay ordinal. Numeric grids stay numeric.
 *   Each adapter call returns one frame. To change representation, call the adapter again on the original source.
 * - Only dense histograms with `le` or `ge` bucket labels use `schema.meta.type: 'heatmap-rows'`. The automatic adapter requires this type.
 *   The first field supplies the shared X column. The remaining fields list every bucket in order, even empty buckets.
 * - Categorical frames omit `schema.meta.type`. The fields after X have no bucket bounds. Their names label centered Y categories.
 * - For histogram rows, every boundary contributes to the spacing decision. Y field intervals do not set the width.
 *   On a numeric request, regular bounds give one numeric bin per field. Two distinct finite edges give an arithmetic step.
 *   Irregular bounds or fewer than two finite edges keep the ordinal grid.
 * - If the series come from separate frames, align their timestamps first. Then merge them into one `timeseries-wide` frame before the adapter call.
 *   The frame has one shared time column. Each series has one field and one value column.
 *   Each field name labels one centered Y category in field order, even on a numeric request.
 * - For a raw source, the demo uses `numericY = inferHeatmapGrid(source, true).y` to find the available Y scales.
 *   Grid inference reads coordinates and field metadata, not counts or series values.
 *   With only a prepared frame, the demo uses `frame.grid.y` and cannot change the coordinate representation.
 *   For `y = numericY ?? frame.grid.y`, numeric Y requires `!y.ordinal`. Log Y requires `canLog(y)` from `heatmapGrid.js`.
 * - On a labeled arithmetic grid, log display requires a positive first upper edge and can clip the first lower edge.
 *   The source anchors and interval labels stay unchanged.
 *   Sparse cell grids can have unlisted numeric bins. Their source labels need no padding.
 *
 * @example Request numeric Y coordinates for a Prometheus classic histogram:
 * ```ts
 * import { adaptHeatmapFrame } from './heatmapFrameAdapters.js';
 * // Source edges: ['-Inf', '1.0', '2.0', '4.0', '8.0', '+Inf'].
 * const frame = adaptHeatmapFrame(source, true); // Numeric upper edges: 1, 2, 4, 8, 16.
 * ```
 * The numeric grid draws the last bin from 8 to 16. Its labels identify the source interval as `(8.0, +Inf]`.
 * Neither representation needs per-cell bounds or a separate tooltip label.
 */
export type HeatmapFrame = {
	data: [null, [xs: Column, ys: Column, counts: Column]];
	grid: {
		x: GridAxis & {
			/** True for Unix timestamps in milliseconds. False for numeric X in source units or ordinal X ranks. */
			time?: boolean;
		};
		y: GridAxis & {
			/** Unit of the source Y coordinates, not the ordinal ranks. */
			unit?: string;
		};
	};
	/** Unit of the count or value column. */
	valueUnit?: string;

};
