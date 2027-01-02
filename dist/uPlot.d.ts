declare class uPlot {
	/** when passing a function for @targ, call init() after attaching self.root to the DOM */
	constructor(
		opts: uPlot.Options,
		data?: uPlot.DataInput | null,
		targ?: HTMLElement | ((self: uPlot, init: Function) => void)
	);

	/** unique instance id */
	readonly uid: string;

	/** chart root. With dom.uplot: false, context loss can replace this canvas. */
	readonly root: HTMLElement;

	/** Status stays 0 through the first draw. uPlot sets it to 1 just before the ready hook. */
	readonly status: 0 | 1;

	/** Width of the plot and axes in CSS pixels. Excludes the title and legend. */
	readonly width: number;

	/** Height of the plot and axes in CSS pixels. Excludes the title and legend. */
	readonly height: number;

	/** requested devicePixelRatio */
	readonly pxRatio: number;

	/** current context for plotting area + axes. Context recovery can replace it.
	 * Read it in each draw callback and preserve its state. */
	readonly ctx: CanvasRenderingContext2D;

	/** coords of plotting area in canvas pixels (relative to full canvas w/axes) */
	readonly bbox: uPlot.BBox;

	/** cached global DOMRect of plotting area in CSS pixels */
	get rect(): DOMRect | null;

	/** coords of selected region in CSS pixels (relative to plotting area) */
	readonly select: uPlot.BBox;

	/** cursor state & opts*/
	readonly cursor: uPlot.Cursor;

	readonly legend: uPlot.Legend;

	/** Alias for tooltips[0]. */
	readonly tooltip: uPlot.Tooltip;

	/** Tooltip options and values in priority order, highest first. */
	readonly tooltips: readonly uPlot.Tooltip[];

	/** Current series focus and merged focus options. */
	readonly focus: uPlot.FocusState;

	/** series state & opts */
	readonly series: uPlot.Series[];

	/** scales state & opts */
	readonly scales: {
		[key: string]: uPlot.Scale;
	};

	/** Axis readback: axes initialized while shown remain normalized when later hidden. */
	readonly axes: uPlot.Axis.State[];

	/** Current explicit or generated bands. Use setBands() to replace explicit bands. */
	readonly bands: readonly Readonly<uPlot.Band>[];

	/** hooks, including any added by plugins */
	readonly hooks: uPlot.Hooks.Arrays;

	/** current data */
	readonly data: uPlot.AlignedData;

	/** Increments before each setData hook, on series insertion or removal, and on data disposal. */
	readonly dataRev: number;

	/** .u-over dom element */
	readonly over: HTMLDivElement | null;

	/** .u-under dom element */
	readonly under: HTMLDivElement | null;

	/** Clears and redraws the canvas. With rebuildPaths = false, reuses valid paths and rebuilds missing paths.
	 * Set recalcAxes = true to refresh splits, values, and emphasis even if the scale bounds stay the same. */
	redraw(rebuildPaths?: boolean, recalcAxes?: boolean): void;

	/** Calls txn with the plot and commits pending updates synchronously. Hooks run at their usual points in the update. */
	batch(txn: Function): void;

	/** destroys DOM, removes resize & scroll listeners, etc. */
	destroy(): void;

	/** Sets the chart data. Missing series and columns get empty arrays. By default, resets scales and requests a redraw.
	 * After in-place edits, call setData with the same arrays. Every call advances dataRev, even with resetScales = false. */
	setData(data?: uPlot.DataInput | null, resetScales?: boolean): void;

	/**
	 * Sets the scale bounds and redraws. Two explicit bounds bypass scale.range() and lock the range.
	 * Visibility changes and X zoom preserve locked Y bounds. A full X reset refits Y if its auto policy allows it.
	 * Ordinal X bounds are index coordinates. Valid explicit bounds stay exact even for fractional values.
	 * Either null bound unlocks the scale. uPlot calculates each null bound and keeps the explicit side for that request.
	 */
	setRange(scaleKey: string, min: number | null, max: number | null): void;

	/**
	 * Accepts the bounds for setRange() as an object. It keeps valid explicit ordinal X index coordinates without snapping.
	 * Each null bound requests calculation under the same scan and range policy.
	 */
	setScale(scaleKey: string, limits: { min: number | null; max: number | null }): void;

	/** Sets the cursor position relative to the plot. Two negative coordinates hide the cursor and clear its indices without calling cursor.move. */
	setCursor(opts: {left: number, top: number}, fireHook?: boolean, publish?: boolean): void;

	/** Refreshes the live component and reselects the stats legend from cached values. {} leaves indices unchanged. */
	setLegend(opts: {idx?: number | null, idxs?: (number | null)[]}, fireHook?: boolean): void;

	// TODO: include other series style opts which are dynamically pulled?
	/** Changes series visibility or focus. Pass null to set visibility for all data series or clear focus.
	 * Index 0 and missing series indices have no effect and trigger no hooks or sync messages. */
	setSeries(seriesIdx: number | null, opts: uPlot.Series.Action, fireHook?: boolean, publish?: boolean): void;

	/** Adds a series at index 1 or greater. Appends by default. Index 0 is reserved. */
	addSeries(opts: uPlot.Series, seriesIdx?: number): void;

	/** Deletes a series at index 1 or greater. Index 0 is reserved. */
	delSeries(seriesIdx: number): void;

	/** Replaces all explicit bands and clears cached paths without scheduling a draw.
	 * Pass [] to clear the bands. With native stack groups, this method does nothing. */
	setBands(bands: readonly uPlot.Band[]): void;

	/** sets visually selected region without triggering setScale (zoom). (default fireHook = true) */
	setSelect(opts: {left?: number, top?: number, width?: number, height?: number}, fireHook?: boolean): void;

	/** Sets the size of the plot and axes in CSS pixels, without the title or legend.
	 * A synchronous call in legend.mount takes effect in the same commit. */
	setSize(opts: { width: number; height: number }): void;

	/** temporarily sets a user-defined devicePixelRatio that's different from window.devicePixelRatio */
	setPxRatio(pxRatio?: number | null): void;

	/** converts a CSS pixel position (relative to plotting area) to the closest data index */
	posToIdx(left: number, canvasPixels?: boolean): number;

	/** converts a CSS pixel position (relative to plotting area) to a value along the given scale */
	posToVal(leftTop: number, scaleKey: string, canvasPixels?: boolean): number;

	/** converts a value along the given scale to a CSS (default) or canvas pixel position. (default canvasPixels = false) */
	valToPos(val: number, scaleKey: string, canvasPixels?: boolean): number;

	/** converts a value along x to the closest data index */
	valToIdx(val: number): number;

	/** updates getBoundingClientRect() cache for cursor positioning. use when plot's position changes (excluding window scroll & resize) */
	syncRect(defer?: boolean): void;

	/** clears selected caches without a redraw. defaults to all categories. see docs for disposal restrictions */
	clearCache(targets?: uPlot.CacheOptions): void;


	/** Native path-builder factories. Treat returned geometry as read-only. Copy a path with new Path2D(path) before changing it. */
	static paths: uPlot.Series.PathBuilderFactories;

	/** a deep merge util fn */
	static assign(targ: object, ...srcs: object[]): object;

	/**
	 * Returns aggregate data extrema for an existing scale. Pass the scale key from the scale.scan callback.
	 * i0 and i1 are inclusive integer indices. Nullish indices default to the corresponding array bounds.
	 * Aligned X scans include nonpositive values on log scales. Other log scans use positive values only.
	 * asinh scales also return minAbs, even with an explicit asinh threshold.
	 * built-in scans use the scale.scan.minAbs cutoff captured at initialization.
	 * cache = true reuses and populates caches. default: false.
	 * cached callers must use the interval associated with the current series/facet caches; interval changes are not checked.
	 */
	static scan(self: uPlot, scaleKey: string, i0?: number | null, i1?: number | null, cache?: boolean): uPlot.ScanResult;

	/** expands/snaps numeric bounds with padding and optional zero affinity */
	static rangeNum(min: number, max: number, mult: number, zeroAffinity: boolean): uPlot.Range.MinMax;
	static rangeNum(min: number, max: number, cfg: uPlot.Range.Config): uPlot.Range.MinMax;

	/** re-ranges a given min/max outwards to nearest 10% of given min/max's magnitudes, unless fullMags = true */
	static rangeLog(min: number, max: number, base: uPlot.Scale.LogBase, fullMags: boolean): uPlot.Range.MinMax;

	/** re-ranges a given min/max outwards to nearest 10% of given min/max's magnitudes, unless fullMags = true */
	static rangeAsinh(min: number, max: number, base: uPlot.Scale.LogBase, fullMags: boolean): uPlot.Range.MinMax;

	/** Built-in axis size callback. A custom size callback can also call it to fit tick labels. */
	static axisSize: uPlot.Axis.SizeCallback;

	/** English formatter with comma grouping and up to three fraction digits by default.
	 * Pass 0–100 for a fixed number of fraction digits, or more than 100 for scientific notation.
	 * Use `values.map(v => uPlot.fmtNum(v))` to avoid passing the index as the precision. */
	static fmtNum(value: number, fractionDigits?: number): string;

	/** maximum decimal places needed for numeric splits */
	static numDec(splits: readonly (number | null)[]): number;

	/** With forceMin: true, ticks start at scaleMin or the first visible ordinal index. */
	static numSplits: uPlot.Axis.SplitsCallback;

	/** Built-in logarithmic splits. This callback ignores forceMin. */
	static logSplits: uPlot.Axis.SplitsCallback;

	/** Built-in asinh splits. forceMin applies only when the entire range is in the linear region. */
	static asinhSplits: uPlot.Axis.SplitsCallback;

	/** creates an efficient formatter for Date objects from a template string, e.g. {YYYY}-{MM}-{DD} */
	static fmtDate(tpl: string, names?: uPlot.DateNames): (date: Date) => string;

	/** returns the same instant with calendar fields for the given IANA zone; local time can use a native Date */
	static tzDate(dateOrTs: Date | number, tzName?: string | null): Date | uPlot.DateZoned;

	/** outerJoins multiple data tables on table[0] values */
	static join(tables: uPlot.AlignedData[], nullModes?: uPlot.JoinNullMode[][]): uPlot.AlignedData;

	static addGap: uPlot.Series.AddGap;

	static clipGaps: uPlot.Series.ClipPathBuilder;

	/** helper function for grabbing proper drawing orientation vars and fns for a plot instance (all dims in canvas pixels) */
	static orient(u: uPlot, seriesIdx: number, callback: uPlot.OrientCallback): any;

	/** returns a pub/sub instance shared by all plots using the provided key */
	static sync(key: string): uPlot.SyncPubSub;

	/** cached devicePixelRatio (faster than reading it from window.devicePixelRatio) */
	static pxRatio: number;
}

export = uPlot;

declare namespace uPlot {
	type OrientCallback = (
		series: Series,
		dataX: number[],
		dataY: (number | null)[],
		scaleX: Scale,
		scaleY: Scale,
		valToPosX: ValToPos,
		valToPosY: ValToPos,
		xOff: number,
		yOff: number,
		xDim: number,
		yDim: number,
		moveTo: MoveToH | MoveToV,
		lineTo: LineToH | LineToV,
		rect:   RectH   | RectV,
		arc:    ArcH    | ArcV,
		bezierCurveTo: BezierCurveToH | BezierCurveToV,
	) => any;

	type ValToPos = (val: number, scale: Scale, fullDim: number, offset: number) => number;

	type Drawable = Path2D | CanvasRenderingContext2D;

	type MoveToH        = (p: Drawable, x: number, y: number) => void;
	type MoveToV        = (p: Drawable, y: number, x: number) => void;
	type LineToH        = (p: Drawable, x: number, y: number) => void;
	type LineToV        = (p: Drawable, y: number, x: number) => void;
	type RectH          = (p: Drawable, x: number, y: number, w: number, h: number) => void;
	type RectV          = (p: Drawable, y: number, x: number, h: number, w: number) => void;
	type ArcH           = (p: Drawable, x: number, y: number, r: number, startAngle: number, endAngle: number) => void;
	type ArcV           = (p: Drawable, y: number, x: number, r: number, startAngle: number, endAngle: number) => void;
	type BezierCurveToH = (p: Drawable, bp1x: number, bp1y: number, bp2x: number, bp2y: number, p2x: number, p2y: number) => void;
	type BezierCurveToV = (p: Drawable, bp1y: number, bp1x: number, bp2y: number, bp2x: number, p2y: number, p2x: number) => void;

	export const enum JoinNullMode {
		/** use for series with spanGaps: true */
		Remove = 0,
		/** retain explicit nulls gaps (default) */
		Retain = 1,
		/** when X columns differ, extend nulls through adjacent undefined values; unchanged when all X columns match */
		Expand = 2,
	}

	export const enum Orientation {
		Horizontal = 0,
		Vertical   = 1,
	}

	export type TypedArray = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Uint8ClampedArray | Float32Array | Float64Array;

	export type AlignedData = TypedArray[] | [
		xValues: number[] | TypedArray,
		...yValues: ((number | null | undefined)[] | TypedArray)[],
	]

	type InputColumn = AlignedData[number] | null | undefined;
	type InputTuple = [x?: InputColumn, y?: InputColumn, ...extra: (unknown[] | TypedArray | null | undefined)[]];

	/** Input can omit columns in either mode, or entire series tuples in mode 2. */
	export type DataInput = TypedArray[] | [
		xValues?: number[] | TypedArray | null | undefined,
		...yValues: InputColumn[],
	] | [
		placeholder: null | undefined,
		...series: (InputTuple | null | undefined)[],
	];

	export class DateZoned extends Date {
		tz: string;
		#utc: boolean;
		// sön, 1972-10-15 17:25:23 GMT+01:00
		#str: string;
		setTimeZone: (tzName: string) => void;
	}

	export interface DateNames {
		/** long month names */
		MMMM: string[];

		/** short month names */
		MMM:  string[];

		/** long weekday names (0: Sunday) */
		WWWW: string[];

		/** short weekday names (0: Sun) */
		WWW:  string[];
	}

	export namespace Range {
		export type MinMax = [min: number | null, max: number | null];

		export type Function = (self: uPlot, initMin: number | null, initMax: number | null, scaleKey: string) => MinMax;

		export interface Limit {
			/** Minimum padding as a fraction of the data range. Defaults to 0 for tick-aware ranging and 0.1 for ordinary numeric ranging. */
			pad?: number;

			/** soft limit */
			soft?: number;

			/** hard limit */
			hard?: number;
		}

		export interface Config {
			min?: Range.Limit;
			max?: Range.Limit;

			/** zero-affinity threshold as a fraction of the data range. 0 disables */
			zeroIf?: number; // 0.1

			/** treat tiny data ranges as flat below this threshold */
			flat?: number; // 1e-7
		}
	}

	export interface Scales {
		[key: string]: Scale;
	}


	/**
	 * Automatic padding limits in CSS pixels, with 0 <= min <= max. Infinity removes the upper limit.
	 * min reserves an outer margin. Horizontal overflow can increase the padding up to max.
	 * Top/bottom sides use min. A finite max can allow label clipping.
	 * Overflow adjustment supports default alignment (align: 0) and alignTo: 1 only.
	 * It supports unrotated multiline labels. Rotation support is limited to single-line labels on bottom axes.
	 */
	export type PaddingLimits = [min: number, max: number];

	/**
	 * Outer padding in CSS pixels. A null entry uses the default for that physical side.
	 * Each occupied left or right side gets 12 pixels, regardless of the number of axes on that side.
	 * If the top or bottom is occupied, an empty left or right side gets 25 pixels. Otherwise it gets 0.
	 * Top and bottom defaults are unchanged. Each occupied top or bottom side gets 0.
	 * If the left or right is occupied, an empty top or bottom side gets 17 pixels. Otherwise it gets 0.
	 * A number sets fixed padding, including 0. A [min, max] tuple uses its own limits instead of the side default.
	 */
	export type PaddingSide = number | PaddingLimits | null;

	export type Padding = [top: PaddingSide, right: PaddingSide, bottom: PaddingSide, left: PaddingSide];

	export interface Legend {
		show?: boolean;	// true
		/** Live values follow the cursor. An enabled tooltip sets legend.live to false. */
		live?: boolean;	// true
		/** true selects table layout. false selects inline layout. With null or no option,
		 * tooltips use tables and legends use tables only for series.values output. */
		asTable?: boolean | null;
		/** Visually transposes table layout with CSS subgrid. DOM rows remain grouped by series. false by default. */
		transpose?: boolean;
		/** true selects series.values on every assigned Y series. false selects series.value.
		 * With null or no option, live legends and tooltips prefer series.values on the first assigned Y series.
		 * Non-live legends skip both callbacks by default. Either boolean selects stats instead.
		 * Stats can use the data and X range, but not final axis geometry or layout-dependent Y bounds. */
		useValues?: boolean | null;
		/** initial position outside chart width/height: 0 top, 1 right, 2 bottom (default), 3 left */
		side?: 0 | 1 | 2 | 3;
		/** switches primary interaction mode to toggle-one/toggle-all */
		isolate?: boolean; // false
		/** Retains Y series before sorting. Non-live legends run this after stats refresh, not on cursor moves.
				 * Indices refer to u.series, not display positions. Only live selection controls hover points. */
		filter?: (self: uPlot, seriesIdx: number) => boolean;
		/** Compares filtered Y series. Stats callbacks can read self.legend.values. Ties retain original series order. */
		sort?: (self: uPlot, seriesIdxA: number, seriesIdxB: number) => number;
		/** Selects a half-open range from sorted Y indices. An eligible X row stays outside this range. */
		limit?: (self: uPlot, seriesIdxs: readonly number[]) => readonly [start: number, end: number];
		/** selected Y indices in display order (readback-only, borrowed core-owned buffer).
		 * Mutations can leave selection pending; setLegend({}) refreshes it synchronously. */
		order?: readonly number[];
		/** filtered Y count before limiting (readback-only) */
		count?: number;
		/** effective nonnegative integer range, clamped to count (readback-only, borrowed buffer) */
		range?: readonly [start: number, end: number];
		/** series indicators */
		markers?: Legend.Markers;

		/** For a visible legend, uPlot calls legend.mount once with the populated legend in self.root.
		 * For any initial size, this precedes the first plot layout and canvas bitmap resize. self.status is 0.
		 * The callback can move the legend. Only legend.mount can call self.setSize() before initial layout.
		 * tooltip.mount runs after drawing and receives the tooltip in self.over. */
		mount?: (self: uPlot, el: HTMLElement) => void;

		/** current index (readback-only, not for init) */
		idx?: number | null;
		/** current indices (readback-only, not for init) */
		idxs?: (number | null)[];
		/** current values (readback-only, not for init) */
		values?: Legend.Values;
	}

	/** Only the active tooltip follows the cursor. Tooltips have no focus or toggle listeners. */
	export interface Tooltip extends Pick<Legend, 'asTable' | 'transpose' | 'useValues' | 'markers' | 'filter' | 'sort' | 'limit' | 'mount' | 'idx' | 'idxs' | 'values' | 'order' | 'count' | 'range'> {
		/** Requires overlay DOM and cursor.show. false by default. */
		show?: boolean;
		/** The first enabled tooltip that accepts a Y series owns it. Omit to accept all remaining series.
		 * Runs at initialization and after addSeries or delSeries, not on hover. */
		series?: (self: uPlot, seriesIdx: number) => boolean;
		/** Cursor gap in CSS pixels. 12 by default. */
		gap?: number;
	}

	export namespace Legend {
		export type Width  = number | ((self: uPlot, seriesIdx: number) => number);

		export type Stroke = CSSStyleDeclaration['borderColor'] | ((self: uPlot, seriesIdx: number) => CSSStyleDeclaration['borderColor']);

		export type Dash   = CSSStyleDeclaration['borderStyle'] | ((self: uPlot, seriesIdx: number) => CSSStyleDeclaration['borderStyle']);

		export type Fill   = CSSStyleDeclaration['background']  | ((self: uPlot, seriesIdx: number) => CSSStyleDeclaration['background']);

		export type Value  = {
			[key: string]: string | number;
		};

		export type Values = Value[];

		export interface Markers {
			show?: boolean;	// true
			/** series indicator line width */
			width?: Legend.Width;
			/** series indicator stroke (CSS borderColor) */
			stroke?: Legend.Stroke;
			/** series indicator fill */
			fill?: Legend.Fill;
			/** series indicator stroke style (CSS borderStyle) */
			dash?: Legend.Dash;
		}
	}

	export type DateFormatterFactory = (tpl: string) => (date: Date) => string;

	export type LocalDateFromUnix = (ts: number) => Date | DateZoned;

	export const enum DrawOrderKey {
		Axes   = 'axes',
		Series = 'series',
	}

	export const enum Mode {
		Aligned = 1,
		Faceted = 2,
	}

	export interface DOMOptions {
		/** creates the .uplot container. false creates only the canvas. */
		uplot?: boolean; // true
		/** creates the .u-over element */
		over?: boolean; // true
		/** creates the .u-under element */
		under?: boolean; // true
	}

	export interface CacheOptions {
		/** Series and point paths. By default, retention starts on redraw(false), a focus repaint, or a series visibility change.
		 * Set true to retain paths from the first draw, or false to discard them after every draw. Does not affect disp colors or point sizes. */
		paths?: boolean;
		/** retained data arrays and disp caches. disposes the source data, not a refresh */
		data?: boolean;
	}

	export namespace Stack {
		export interface Group {
			/** series indices ordered from zero outward */
			series: number[];

			/**
			 * 0 for bars (split by sign). 1/-1 for lines and areas (away from zero).
			 * Native 1/-1 stacks draw strokes in reverse group.series order within each band group.
			 * Fills, points, and hooks keep their existing order.
			 * Unstacked series, explicit bands, and dir: 0 bars keep their stroke order.
			 */
			dir: 1 | -1 | 0;
		}
	}

	export interface Stack {
		/** In mode 1, one or more native stack groups own all chart bands, even with no current bands. */
		groups: Stack.Group[];

		/** normalize each group to proportions */
		percent?: boolean;
	}

	/** After initialization, treat options as read-only, including options on the chart instance.
	 * Use setters or callbacks that read external state for later changes.
	 *
	 * Option callbacks read the chart and return the requested result. Do not change the same chart.
	 * Two synchronous layout requests are valid: setSize() in the regular legend.mount after measurement,
	 * and redraw(false, true) in hooks.setData for data-dependent ticks or labels. */
	export interface Options {
		/** 1: aligned & ordered, single-x / y-per-series, 2: unordered & faceted, per-series/per-point x,y,size,label,color,shape,etc. */
		mode?: Mode,

		/** chart title */
		title?: string;

		/** DOM elements to create */
		dom?: DOMOptions;

		/** id to set on chart root */
		id?: string;

		/** className to add to chart root */
		class?: string;

		/** Width of the plot and axes in CSS pixels. Excludes the title and legend.
		 * With width: 0 and height: 0, the legend still mounts. Layout and ready wait for two positive dimensions from setSize(). */
		width: number;

		/** Height of the plot and axes in CSS pixels. Excludes the title and legend. */
		height: number;

		/** initial devicePixelRatio, if different than window.devicePixelRatio */
		pxRatio?: number;

		/** Canvas 2D context attributes for creation */
		ctxAttrs?: CanvasRenderingContext2DSettings;

		/** data for chart, if none is provided as argument to constructor */
		data?: DataInput | null;

		/** converts a unix timestamp to Date that's time-adjusted for the desired timezone */
		tzDate?: LocalDateFromUnix;

		/** creates an efficient formatter for Date objects from a template string, e.g. {YYYY}-{MM}-{DD} */
		fmtDate?: DateFormatterFactory;

		/** Default numeric formatter. Axes pass the fraction digits for visible ticks (0–100).
		 * Legends and tooltips omit the second argument. */
		fmtNum?: (value: number, fractionDigits?: number) => string;

		/** timestamp multiplier that yields 1 millisecond */
		ms?: 1e-3 | 1; // 1e-3

		/** drawing order for axes/grid & series (default: ["axes", "series"]) */
		drawOrder?: DrawOrderKey[];

		/** whether vt & hz lines of series/grid/ticks should be crisp/sharp or sub-px antialiased */
		pxAlign?: boolean | number; // true

		series: Series[];

		/** Explicit bands. Mode-1 plots with a nonempty stack.groups list ignore this option. */
		bands?: Band[];

		/** cumulative stacking groups */
		stack?: Stack;

		scales?: Scales;

		axes?: Axis[];

		/** Outer padding in top, right, bottom, left order. Omission is equivalent to [null, null, null, null]. */
		padding?: Padding;

		select?: Select;

		legend?: Legend;

		/** Shorthand for tooltips: [tooltip]. */
		tooltip?: Tooltip;

		/** Takes precedence over tooltip. The first enabled tooltip with a hit on a visible Y series wins. */
		tooltips?: Tooltip[];

		cursor?: Cursor;

		focus?: Focus;

		/** Notifications for readback and custom drawing. Do not call mutating APIs on this chart from its hooks. */
		hooks?: Hooks.Arrays;

		plugins?: Plugin[];

		/** Cache retention after each draw. By default, uPlot retains data and starts to retain paths on demand. */
		cache?: CacheOptions;
	}

	export interface Focus {
		/** Opacity of unfocused series (default: 0.3). */
		alpha?: number;

		/** Paint the focused series or its band group last (default: false). */
		promote?: boolean;
	}

	export interface FocusState extends Readonly<Required<Focus & Cursor.Focus>> {
		/** Index of the focused Y series, or null when no series has focus. */
		readonly idx: number | null;

		/** Absolute distances by series before bias and proximity checks. Null when cursor.focus.prox < 0.
		 * uPlot updates this array in place. Unavailable distances and all entries for a hidden cursor are Infinity. */
		readonly dists: readonly number[] | null;
	}

	export interface BBox {
		show?: boolean;
		left: number;
		top: number;
		width: number;
		height: number;
	}

	export interface Select extends BBox {
		/** div into which .u-select will be placed: .u-over or .u-under */
		over?: boolean; // true
	}

	export interface SyncPubSub {
		key:   string;
		sub:   (client: uPlot) => void;
		unsub: (client: uPlot) => void;
		pub(...message: Cursor.Sync.Message): void;
		pub(type: string, client: uPlot, x: number, y: number, w: number, h: number, i: number): void;
		plots: uPlot[];
	}

	export namespace Cursor {
		export type LeftTop              = readonly [left: number, top: number];

		export type MouseListener        = (e: MouseEvent) => void;

		export type MouseListenerFactory<T extends HTMLElement | Document = HTMLElement> = (self: uPlot, targ: T, handler: MouseListener, onlyTarget?: boolean) => MouseListener | null;

		/** The series or cursor that supplies the callback is its receiver.
		 * Mode 1 supplies closestIdx and xValue. In mode 2, both arguments are undefined. */
		export type DataIdxRefiner       = (self: uPlot, seriesIdx: number, closestIdx: number, xValue: number) => number | null;

		export type MousePosRefiner      = (self: uPlot, mouseLeft: number, mouseTop: number) => LeftTop;

		export interface Bind {
			mousedown?:   MouseListenerFactory;
			mouseup?:     MouseListenerFactory<HTMLElement | Document>;
			click?:       MouseListenerFactory;
			dblclick?:    MouseListenerFactory;

			mousemove?:   MouseListenerFactory<HTMLElement | Document>;
			mouseleave?:  MouseListenerFactory;
			mouseenter?:  MouseListenerFactory;
		}

		export namespace Points {
			export type Show   = boolean | ((self: uPlot, seriesIdx: number) => HTMLElement);
			export type Size   = number  | ((self: uPlot, seriesIdx: number) => number);
			/** Returns cursor marker bounds in CSS pixels relative to the plot area. A zero width or height hides the marker. */
			export type BBox   = (self: uPlot, seriesIdx: number) => Readonly<uPlot.BBox>;
			export type Width  = number  | ((self: uPlot, seriesIdx: number, size: number) => number);
			export type Stroke = CanvasRenderingContext2D['strokeStyle'] | ((self: uPlot, seriesIdx: number) => CanvasRenderingContext2D['strokeStyle']);
			export type Fill   = CanvasRenderingContext2D['fillStyle']   | ((self: uPlot, seriesIdx: number) => CanvasRenderingContext2D['fillStyle']);
		}

		export interface Points {
			show?:   Points.Show;
			/** Defaults to `false` (one cursor marker per Y series). With `true`, at most one marker appears.
			 * With cursor focus enabled, the closest eligible series wins according to cursor.focus.
			 * Without cursor focus, the highest-index visible Y series with a valid hit wins.
			 * In that case, a marker change does not focus or promote a series or redraw the plot.
			 * Selection preserves `cursor.idxs`. If no series qualifies, the marker stays hidden. The winner can also hide its marker. */
			one?:    boolean;
			/** hover point diameter in CSS pixels */
			size?:   Points.Size;
			/** Default cursor marker bounds for series without a points.bbox callback. Without either callback, the marker uses size and centers on the point. */
			bbox?:   Points.BBox;
			/** hover point outline width in CSS pixels */
			width?:  Points.Width;
			/** hover point outline color, pattern or gradient */
			stroke?: Points.Stroke;
			/** hover point fill color, pattern or gradient */
			fill?:   Points.Fill;
		}

		export type DragSetRange = boolean | ((self: uPlot, scaleKey: string, min: number, max: number) => [min: number, max: number] | null);

		export interface Drag {
			/**
			 * With true (the default), drag zoom snaps ordinal X bounds to integer indices.
			 * A callback receives ordered bounds, in continuous index coordinates for ordinal X.
			 * A valid numeric pair sets the final bounds without further snapping. A null result cancels the change for that scale only.
			 */
			setRange?: DragSetRange; // true
			/** @deprecated Use setRange. */
			setScale?: boolean; // null
			/** toggles dragging along x */
			x?: boolean; // true
			/** toggles dragging along y */
			y?: boolean; // false
			/** min drag distance threshold */
			dist?: number; // 0
			/** when x & y are true, sets an upper drag limit in CSS px for adaptive/unidirectional behavior */
			uni?: number; // null
			/** post-drag "click" event proxy, default is to prevent these click events */
			click?: (self: uPlot, e: MouseEvent) => void;
		}

		export namespace Sync {
			export type Scales = [xScaleKey: string | null, yScaleKey: string | null];

			export type MouseMessage = [type: 'mousedown' | 'mousemove' | 'mouseup' | 'dblclick', client: uPlot, x: number, y: number, w: number, h: number, i: number | null | undefined];
			export type SeriesMessage = [type: 'setSeries', client: uPlot, seriesIdx: number | null, opts: Series.Action];
			export type Message = MouseMessage | [...SeriesMessage, w?: undefined, h?: undefined, i?: undefined];

			export interface Filter {
				(...message: MouseMessage): boolean;
				(...message: [...SeriesMessage, w: undefined, h: undefined, i: undefined]): boolean;
			}

			export interface Filters {
				/** Filters outgoing events only when a sync key is configured. */
				pub?: Filter;
				/** filters received events */
				sub?: Filter;
			}

			export type ScaleKeyMatcher = (subScaleKey: string | null, pubScaleKey: string | null) => boolean;

			/** Return a local series index, -1 to ignore the message, or null for bulk visibility or focus reset. */
			export type SeriesIdxMatcher = (sub: uPlot, pub: uPlot, pubSeriesIdx: number | null) => number | null;

			export type Match = [matchX: ScaleKeyMatcher, matchY: ScaleKeyMatcher, matchSeriesIdx?: SeriesIdxMatcher];

			export type Values = [xScaleValue: number | null, yScaleValue: number | null];
		}

		export interface Sync {
			/** sync key must match between all charts in a synced group */
			key: string;
			/** determines if series toggling and focus via cursor is synced across charts */
			setSeries?: boolean; // true
			/**
			 * Scale keys for cursor sync by value. A null publisher key selects relative (%) position for that dimension.
			 * If the publisher sends a value, the subscriber needs a non-null key that matches the publisher's key.
			 * Mode 1 defaults to the X scale and the first data series' Y scale.
			 * Mode 2 defaults to the X and Y facets of the first data series.
			 */
			scales?: Sync.Scales;
			/** fns that match x and y scale keys and seriesIdxs between publisher and subscriber */
			match?: Sync.Match;
			/** event filters */
			filters?: Sync.Filters;
			/** sync scales' values at the cursor position (exposed for read-back by subscribers) */
			values?: Sync.Values,
		}

		// options that compile the cursor.dataIdx callback (the index scanner)
		export interface Hover {
			/** minimum cursor proximity to datapoint in CSS pixels for point hover */
			prox?: number | null | ((self: uPlot, seriesIdx: number, closestIdx: number, xValue: number) => number | null); // null/Infinity
			/** when non-zero, will only proximity-test indices forward or backward */
			bias?: HoverBias; // 0
			/** what values to treat as non-hoverable and trigger scanning to another index */
			skip?: any[]; // [undefined]
		}

		export interface Focus {
			/** Maximum distance for focus, in CSS pixels by default. A negative value disables cursor focus and u.focus.dists (default: -1). */
			prox: number;
			/** when non-zero, will only focus next series towards or away from zero */
			bias?: FocusBias; // 0
			/** Measures distance from the cursor to the series, along the Y scale in CSS pixels by default.
			 * Focus compares absolute finite distances. At equal distances, the eligible series with the higher index wins. */
			dist?: (self: uPlot, seriesIdx: number, dataIdx: number, valPos: number, curPos: number) => number;
		}

		export const enum FocusBias {
			None          =  0,
			AwayFromZero  =  1,
			TowardsZero   = -1,
		}

		export const enum HoverBias {
			None     =  0,
			Forward  =  1,
			Backward = -1,
		}
	}

	export interface Cursor {
		/** cursor on/off */
		show?: boolean;

		/** vertical crosshair on/off */
		x?: boolean;

		/** horizontal crosshair on/off */
		y?: boolean;

		/** cursor position left offset in CSS pixels (relative to plotting area) */
		left?: number;

		/** cursor position top offset in CSS pixels (relative to plotting area) */
		top?: number;

		/** closest data index to cursor (closestIdx) */
		idx?: number | null;

		/** Returns the index for hover points and the legend, or null for no match. The default uses closestIdx and the cursor.hover options. */
		dataIdx?: Cursor.DataIdxRefiner;

		/** a series-matched array of indices returned by dataIdx() */
		idxs?: (number | null)[];

		/** fires on debounced mousemove events; returns refined [left, top] tuple to snap cursor position */
		move?: Cursor.MousePosRefiner;

		/** series hover points */
		points?: Cursor.Points;

		/** event listener proxies (can be overridden to tweak interaction behavior) */
		bind?: Cursor.Bind;

		/** determines vt/hz cursor dragging to set selection & setScale (zoom) */
		drag?: Cursor.Drag;

		/** sync cursor between multiple charts */
		sync?: Cursor.Sync;

		/** focus series closest to cursor (y) */
		focus?: Cursor.Focus;

		/** hover data points closest to cursor (x) */
		hover?: Cursor.Hover;

		/** lock cursor on mouse click in plotting area */
		lock?: boolean; // false

		/** the most recent mouse event */
		event?: MouseEvent;
	}

	/**
	 * Custom scanners for asinh scales must return [min, max, minAbs]. Reuse a tuple only for unchanged results.
	 * For built-in scans, minAbs is the smallest absolute value strictly greater than scale.scan.minAbs, or null if none qualifies.
	 * The cutoff does not exclude values from min/max.
	 * The third element is optional in this type to permit pairs for other distributions.
	 */
	export type ScanResult = readonly [min: number | null, max: number | null, minAbs?: number | null];

	export namespace Scale {
		export type Auto = boolean | ((self: uPlot, viaAutoScaleX: boolean) => boolean);

		/** Custom scanners for asinh scales must return all three ScanResult elements. */
		export type Scan = boolean | Scan.Config | ((self: uPlot, scaleKey: string, i0?: number | null, i1?: number | null, viaAutoScaleX?: boolean) => ScanResult);

		export namespace Scan {
			/** Selects the built-in cached scanner, like scan: true. */
			export interface Config {
				/**
				 * Exclusive lower magnitude cutoff for asinh minAbs (default: 0). Captured at initialization.
				 * Does not affect min/max, other distributions, or explicit asinh thresholds.
				 */
				minAbs?: number;
			}
		}

		export type Range = Range.MinMax | Range.Function | Range.Config;

		export const enum Distr {
			Linear      = 1,
			Ordinal     = 2,
			Logarithmic = 3,
			ArcSinh     = 4,
			Custom      = 100,
		}

		export type LogBase = 10 | 2;

		export type Clamp = number | ((self: uPlot, val: number, scaleMin: number, scaleMax: number, scaleKey: string) => number);
	}

	export interface Scale {
		/** is this scale temporal, with series' data in UNIX timestamps? */
		time?: boolean;

		/**
		 * Schedules implicit recalculation after data or X changes (default: true). X zoom preserves explicit Y bounds.
		 * Initial calculations and explicit requests do not consult auto for that scale. Use scan to control data scans.
		 */
		auto?: Scale.Auto;

		/**
		 * Calculates data extrema independently of auto. Defaults to true except for a range array with two fixed bounds.
		 * true or a configuration object selects the built-in cached scanner. false supplies [null, null] and disables adaptive asinh scans.
		 * Explicit uPlot.scan() calls still scan the data.
		 * The configuration is captured at initialization. Dependent scales inherit the cutoff unless they override scan.
		 * Custom callbacks must populate participating series/facet min/max caches.
		 * Custom scanners for asinh scales must return [min, max, minAbs]. Use null when no value qualifies.
		 * Adaptive asinh uses that minAbs without another data scan. null selects fallback 1.
		 */
		scan?: Scale.Scan;

		/** can define a static scale range or re-range an initially-determined range from series data */
		range?: Scale.Range;

		/**
		 * Axis index for tick-aware ranging of independent linear numeric scales.
		 * Supports both modes, except the primary X scale in mode 1. Requires a compatible axis and declarative range policy.
		 * The scale selects bounds and an increment before axis.splits selects ticks.
		 * Explicit bounds bypass ranging. A lock or pan retains the automatic increment until the span or axis length changes.
		 * Custom range functions, explicit axis.incrs and explicit vertical axis.space bypass tick-aware ranging.
		 * Mode 2 scans full facets, independent of X zoom.
		 */
		axis?: number;

		/** scale key from which this scale is derived */
		from?: string;

		/** scale distribution. 1: linear, 2: ordinal, 3: logarithmic, 4: arcsinh */
		distr?: Scale.Distr; // 1

		/** logarithmic base */
		log?: Scale.LogBase; // 10;

		/**
		 * For log scales only, replaces values <= 0 during positioning (default: scaleMin / 10).
		 * Accepts a number or callback and normalizes to a function. Has no effect on asinh scales.
		 */
		clamp?: Scale.Clamp;

		/** Arcsinh linear threshold (default: adaptive, or 1 with scan: false or a static range array). */
		asinh?: number | ((self: uPlot, scaleKey: string) => number);

		/** forward transform fn, with custom distr: 100 */
		fwd?: (v: number) => number;
		/** backward transform fn, with custom distr: 100 */
		bwd?: (v: number) => number;

		/** current min scale value */
		min?: number;

		/** current max scale value */
		max?: number;

		/** scale direction */
		dir?: 1 | -1;

		/** scale orientation - 0: hz, 1: vt */
		ori?: 0 | 1;

		/** own key (for read-back) */
		key?: string;
	}

	export namespace Series {
		export interface Paths {
			/** path to stroke. arrays in style maps paint shared group paths separately */
			stroke?: Path2D | Map<CanvasRenderingContext2D['strokeStyle'], Path2D | Path2D[]> | null;

			/** path to fill. arrays in style maps paint shared group paths separately */
			fill?: Path2D | Map<CanvasRenderingContext2D['fillStyle'], Path2D | Path2D[]> | null;

			/** Default gap clip for the fill and stroke. */
			clip?: Path2D | null;

			/** Replaces clip for fills to a baseline. Strokes and bands between two series still use clip. */
			fillClip?: Path2D | null;

			/** Replaces fill for a band clipped to another series. Exclude strips to the baseline. */
			bandFill?: Paths['fill'];

			/** yMin-ward (dir: -1) and/or yMax-ward (dir: 1) clips built using the stroke path (inverted dirs from band.dir fills) */
			band? : Path2D | null | [yMinClip: Path2D, yMaxClip: Path2D];

			/** Gap intervals in canvas pixels, or null when the series spans gaps. */
			gaps?: Gaps | null;

			/** Original data indices for the default point filter and mode 1 band strips.
			 * Return [] for a continuous edge. Omit or return null to disable both uses.
			 * The builder must include any strips to the baseline in fill. */
			isolated?: readonly number[] | null;

			/** fill style, if differs from series.fill (for dynamic rendering optimization) */
			_fill?: CanvasRenderingContext2D['fillStyle'];

			/** stroke style, if differs from series.stroke (for dynamic rendering optimization) */
			_stroke?: CanvasRenderingContext2D['strokeStyle'];

			/** Band clipping: 0 bypasses bands, 1 clips the fill, 2 clips the stroke, 3 clips both. */
			flags?: number;
		}

		export interface SteppedPathBuilderOpts {
			align?: -1 | 1; // 1

			alignGaps?: -1 | 0 | 1; // 0

			// whether to draw ascenders/descenders at null/gap boundaries
			ascDesc?: boolean; // false

			// extend hz lines to plot edges when x scale is beyond x data limits?
			extend?: boolean; // false
		}

		export const enum BarsPathBuilderFacetUnit {
			ScaleValue   = 1,
			PixelPercent = 2,
			Color        = 3,
		}

		export const enum BarsPathBuilderFacetKind {
			Unary      = 1,
			Discrete   = 2,
			Continuous = 3,
		}

		export type BarsPathBuilderFacetValue = number | null | undefined;

		export type BarsPathBuilderFacet<T = BarsPathBuilderFacetValue> = {
			/** unit of measure for output of values() */
			unit: BarsPathBuilderFacetUnit;
		} & PathBuilderFacet<T>;

		/** uniform bar width. variable widths, including log-scale X widths, are not yet supported */
		export type BarsPathBuilderSizeFacet = {unit: 1 | 2} & PathBuilderUnaryFacet<number>;

		export type PathBuilderColor = CanvasRenderingContext2D['fillStyle'] | null | undefined;

		/** enum values and per-datapoint indices, indexed by the original data index */
		export type PathBuilderDiscreteValues<T = unknown> = readonly [values: readonly T[], idxs: ArrayLike<number>];

		/** one value for the entire series */
		export interface PathBuilderUnaryFacet<T> {
			kind: BarsPathBuilderFacetKind.Unary;
			values: (self: uPlot, seriesIdx: number, idx0: number, idx1: number) => T;
		}

		/** kind selects the return format. omitted kind means Continuous */
		export type PathBuilderFacet<T> = PathBuilderUnaryFacet<T> | {
			kind: BarsPathBuilderFacetKind.Discrete;
			values: (self: uPlot, seriesIdx: number, idx0: number, idx1: number) => PathBuilderDiscreteValues<T>;
		} | {
			kind?: BarsPathBuilderFacetKind.Continuous;
			values: (self: uPlot, seriesIdx: number, idx0: number, idx1: number) => ArrayLike<T>;
		};

		export type PathBuilderColorValues = PathBuilderColor | ArrayLike<PathBuilderColor> | PathBuilderDiscreteValues<PathBuilderColor>;

		/** shared bar and point colors. bars group equal colors. points with disp paint individually unless batch is true.
		 *  each series caches full-range values (0..N-1) separately for bars and points until dataRev changes.
		 *  builders, descriptors and callbacks must remain stable. null/undefined colors suppress the channel.
		 *  bars and batched points group by fill when supplied, otherwise stroke. each group must have one fill/stroke combination.
		 *  the first drawn member supplies the counterpart style. mismatched groups are not detected or supported.
		 */
		export type PathBuilderColorFacet = {unit?: 3} & PathBuilderFacet<PathBuilderColor>;

		/** bbox in canvas pixels, including stroke. useful for a spatial index */
		export type PathBuilderEach = (self: uPlot, seriesIdx: number, idx: number, left: number, top: number, width: number, height: number) => void;

		/** custom per-datapoint styling and positioning. geometry callbacks run on each rebuild */
		export interface BarsPathBuilderDisplay {
			x0?: BarsPathBuilderFacet<number>;
		//	x1?: BarsPathBuilderFacet;
			y0?: BarsPathBuilderFacet;
			y1?: BarsPathBuilderFacet;
			size?: BarsPathBuilderSizeFacet;
			fill?: PathBuilderColorFacet;
			stroke?: PathBuilderColorFacet;
		}

		/** radii for bar end (at bar's value) and bar start (baseline, zero)  */
		export type BarsPathBuilderRadii = [endRadius: number, baseRadius: number];

		export type BarsPathBuilderRadius = number | BarsPathBuilderRadii | ((self: uPlot, seriesIdx: number) =>  BarsPathBuilderRadii);

		export interface BarsPathBuilderOpts {
			align?: -1 | 0 | 1; // 0

			size?: [factor?: number, max?: number, min?: number];

			// corner radius factor of bar size (0 - 0.5)
			radius?: BarsPathBuilderRadius; // 0

			/** Insets per bar in CSS pixels. A number g is equivalent to [0, g].
			 *  For align: 1 or -1, leading insets the anchored edge and trailing insets the opposite edge.
			 *  At the same X, opposite alignments add both leading insets. Use [g / 2, 0] on each bar for a gap of g.
			 *  Centered bars remain centered and use the sum of both insets.
			 */
			gap?: number | [leading: number, trailing: number];

			/** custom bar geometry and cached colors */
			disp?: BarsPathBuilderDisplay;

			/** called on path rebuild with the bar bounds in canvas pixels, including any visible stroke. skips bars with neither paint channel. */
			each?: PathBuilderEach;
		}

		/** finite CSS outer sizes (diameter or square side), including stroke, cached like colors. sizes <= stroke width skip the point */
		export type PointsPathBuilderSizeFacet = {unit?: 3} & PathBuilderFacet<number>;

		/** maps raw values through a native scale, independently of plot dimensions and orientation */
		export type PointsPathBuilderScaledSizeFacet = {
			unit?: 1;
			scale: string;
			/** ascending CSS outer sizes [minSize, maxSize] at the scale min/max. transformed values are clamped to this range. maxSize / 2 pads the center-culling window */
			range: [number, number];
		} & PathBuilderFacet<number>;

		/** custom per-point colors and sizes. positions come from the series data */
		export interface PointsPathBuilderDisplay {
			fill?: PathBuilderColorFacet;
			stroke?: PathBuilderColorFacet;
			/** supplying size clips fills and strokes strictly to the plot, even when all sizes are equal. omitted size retains expanded marker clipping */
			size?: PointsPathBuilderSizeFacet | PointsPathBuilderScaledSizeFacet;
		}

		export interface PointsPathBuilderOpts {
			/** custom point colors and sizes. draws directly and returns null, including when batch is true */
			disp?: PointsPathBuilderDisplay;

			/** shares one path per primary-color group between fill and stroke. defaults to true without disp, false with disp.
			 *  true paints all fills before all strokes and can change overlap order, opacity, and antialiasing.
			 *  false paints each point immediately, fill then stroke, in data/filter order and returns null.
			 */
			batch?: boolean;

			/** called with each drawn point's full bbox, including stroke, in canvas pixels. bounds are not truncated by plot clipping */
			each?: PathBuilderEach;
		}

		export interface LinearPathBuilderOpts {
			alignGaps?: -1 | 0 | 1; // 0
		}

		export interface SplinePathBuilderOpts {
			alignGaps?: -1 | 0 | 1; // 0
		}

		/** builder for series.points.paths. reads series.points options. scale-backed disp.size expands center inclusion by its maximum radius without changing scale ranges */
		export type PointsPathBuilderFactory  = (opts?: PointsPathBuilderOpts) => Points.PathBuilder;
		export type LinearPathBuilderFactory  = (opts?: LinearPathBuilderOpts) => Series.PathBuilder;
		export type SplinePathBuilderFactory  = (opts?: SplinePathBuilderOpts) => Series.PathBuilder;
		export type SteppedPathBuilderFactory = (opts?: SteppedPathBuilderOpts) => Series.PathBuilder;
		export type BarsPathBuilderFactory    = (opts?: BarsPathBuilderOpts) => Series.PathBuilder;

		export interface PathBuilderFactories {
			linear?:  LinearPathBuilderFactory;
			spline?:  SplinePathBuilderFactory;
			stepped?: SteppedPathBuilderFactory;
			bars?:    BarsPathBuilderFactory;
			points?:  PointsPathBuilderFactory;
		}

		export type Stroke = CanvasRenderingContext2D['strokeStyle'] | ((self: uPlot, seriesIdx: number) => CanvasRenderingContext2D['strokeStyle'] | null | undefined);

		export type Fill = CanvasRenderingContext2D['fillStyle'] | ((self: uPlot, seriesIdx: number) => CanvasRenderingContext2D['fillStyle'] | null | undefined);

		export type Cap = CanvasRenderingContext2D['lineCap'];

		export namespace Points {
			export interface Paths {
				/** path to stroke */
				stroke?: Path2D | null;

				/** path to fill */
				fill?: Path2D | null;

				/** path for clipping fill & stroke */
				clip?: Path2D | null;
			}

			export type Show = boolean | ((self: uPlot, seriesIdx: number, idx0: number, idx1: number, gaps?: null | Gaps) => boolean | undefined);

			export type Filter = readonly number[] | null | ((self: uPlot, seriesIdx: number, show: boolean | undefined, gaps?: null | Gaps) => readonly number[] | null);

			/** The default filter can share cached isolated indices. Copy filtIdxs before changing the selection. */
			export type PathBuilder = (self: uPlot, seriesIdx: number, idx0: number, idx1: number, filtIdxs?: readonly number[] | null) => Paths | null;
		}

		export const enum PointShape {
			Circle = 1,
			Square = 2,
		}

		export interface Points {
			/** With the default filter, true draws all markers and false draws only isolated samples.
			 * For custom markers, set your own styles on self.ctx, draw and return undefined. */
			show?: Points.Show;

			/** Overrides cursor.points.bbox for this series, even with points.show: false.
			 * Sets only the cursor marker bounds, in CSS pixels relative to the plot area. It does not select hits. */
			bbox?: Cursor.Points.BBox;

			/** Called after marker selection and color resolution. Native builders can reuse read-only paths across calls. */
			paths?: Points.PathBuilder;

			/** Overrides the default marker selection. An array selects indices even with show: false.
			 * Native builders cache geometry by array identity. If the selection changes, return a new array.
			 * To hide all markers, set show: false and filter: null. */
			filter?: Points.Filter;

			/** marker shape (default: Circle). used by the native points path builder */
			shape?: PointShape;

			/** outer diameter or square side length in CSS pixels, including the outline */
			size?: number;

			/** Minimum average spacing in CSS pixels for automatic visibility of non-isolated markers (default: size * 2). */
			space?: number;

			/** line width of point outline in CSS pixels */
			width?: number;

			/** Defaults to the resolved series stroke for this draw. An explicit callback runs independently.
			 * A nullish result uses the series fill. Canvas points and cursor markers share the draw-time colors. */
			stroke?: Stroke;

			/** line dash segment array */
			dash?: number[];

			/** line cap */
			cap?: Series.Cap;

			/** fill color of point (defaults to #fff) */
			fill?: Fill;
		}

		export interface Facet {
			scale: string;

			/** includes this facet in data scans */
			scan?: boolean; // true

			/** @deprecated Use scan. */
			auto?: boolean;

			sorted?: Sorted;

			/** cached data extrema */
			min?: number | null;
			max?: number | null;

			/** Cached asinh statistic above the scale.scan.minAbs cutoff. null means none qualifies. undefined means invalid or uncomputed. */
			minAbs?: number | null;
		}

		export type Gap = readonly [from: number, to: number];

		export type Gaps = readonly Gap[];

		export type GapsRefiner = Gaps | ((self: uPlot, seriesIdx: number, idx0: number, idx1: number, nullGaps: Gaps) => Gaps);

		/** Appends to a mutable list or updates its last pair when the start positions match. */
		export type AddGap = (gaps: [from: number, to: number][], from: number, to: number) => void;

		export type ClipPathBuilder = (gaps: Gaps, ori: Orientation, left: number, top: number, width: number, height: number) => Path2D | null;

		export type PathBuilder = (self: uPlot, seriesIdx: number, idx0: number, idx1: number) => Paths | null;

		export type MinMaxIdxs = [minIdx: number, maxIdx: number];

		export type Action = {show?: boolean, focus?: boolean};

		export type Value = string | ((self: uPlot, rawValue: number | null, seriesIdx: number, idx: number | null) => string | number | false | null | undefined);

		export type Values = (self: uPlot, seriesIdx: number, idx: number | null) => object | null | undefined;

		export type FillTo = number | ((self: uPlot, seriesIdx: number, dataMin: number, dataMax: number) => number);

		export const enum Sorted {
			Unsorted    =  0,
			Ascending   =  1,
			Descending  = -1,
		}
	}

	export interface Series {
		/** series on/off. when off, it will not affect its scale */
		show?: boolean;

		/** className to add to legend parts and cursor hover points */
		class?: string;

		/** scale key */
		scale?: string;

		/** includes this series in data scans (default: true for data series) */
		scan?: boolean;

		/** @deprecated Use scan. */
		auto?: boolean;

		/** if & how the data is pre-sorted (data scanning optimization) */
		sorted?: Series.Sorted;

		/** when true, null data values will not cause line breaks */
		spanGaps?: boolean;

		// 0: also erase interpolation to left and right of null regions, 1: to right only, -1: to left only
		alignGaps?: -1 | 0 | 1; // 0

		/** Fixed intervals in canvas pixels or a callback that replaces the detected gaps.
		 * Linear, stepped and spline paths call this callback before fillTo, even when nullGaps is empty.
		 * The callback must not modify nullGaps or its pairs. Return the input or a new list in ascending pixel order.
		 * With spanGaps: true, the series ignores this option. */
		gaps?: Series.GapsRefiner;

		/** whether path and point drawing should offset canvas to try drawing crisp lines */
		pxAlign?: number | boolean; // 1

		/** Replaces cursor.dataIdx for this series. A null result means no match, with no fallback to cursor.dataIdx. */
		dataIdx?: Cursor.DataIdxRefiner;

		/** Legend label. The tooltip deep-clones HTMLElement labels without their event listeners. */
		label?: string | HTMLElement;

		/** Scalar formatter for the legend or tooltip. For time scales, value can also be an fmtDate format string. */
		value?: Series.Value;

		/** Formatter for named values in the legend or tooltip. Stats use a null index. */
		values?: Series.Values;

		paths?: Series.PathBuilder;

		/** rendered datapoints */
		points?: Series.Points;

		/** facets */
		facets?: Series.Facet[];

		/** Fixed line width in CSS pixels. Changes after initialization can cause rendering artifacts. */
		width?: number;

		/** line & legend color */
		stroke?: Series.Stroke;

		/** Area fill and legend color. With unchanged gaps, isolated line, spline, and stepped samples fill a one-device-pixel strip to fillTo. */
		fill?: Series.Fill;

		/** area fill baseline (default: 0) */
		fillTo?: Series.FillTo;

		/** line dash segment array */
		dash?: number[];

		/** line cap */
		cap?: Series.Cap;

		/** alpha-transparancy */
		alpha?: number;

		/** current min and max data indices rendered */
		idxs?: Series.MinMaxIdxs;

		/** cached minimum data value */
		min?: number | null;

		/** cached maximum data value */
		max?: number | null;

		/** Cached asinh statistic above the scale.scan.minAbs cutoff. Mode 2 mirrors facet 1. null means none qualifies. undefined means invalid or uncomputed. */
		minAbs?: number | null;
	}

	export namespace Band {
		export type Fill = CanvasRenderingContext2D['fillStyle'] | ((self: uPlot, bandIdx: number, highSeriesFill: CanvasRenderingContext2D['fillStyle']) => CanvasRenderingContext2D['fillStyle']);

		export type Bounds = readonly [fromSeriesIdx: number, toSeriesIdx: number | null];
	}

	export interface Band {
		/** band on/off */
	//	show?: boolean;

		/** series indices of band edges. A null second edge fills to the scale limit selected by dir. */
		series: Band.Bounds;

		/** area fill style */
		fill?: Band.Fill;

		/** fill direction: towards yMin (-1, default) or yMax (+1) */
		dir?: 1 | -1; // -1
	}

	export namespace Axis {
		export interface Nice {
			/** aligns multi-hour ticks to local midnight across DST */
			dst?: boolean; // true
			/** includes month-start ticks for multi-day increments */
			first?: boolean; // false
		}

		/** must return an array of same length as splits, e.g. via splits.map() */
		export type Filter = (self: uPlot, splits: readonly number[], axisIdx: number, foundSpace: number, foundIncr: number) => readonly (number | null)[];

		/** Both orientations pass the formatted tick labels, or an empty array if there are no ticks. */
		export type SizeCallback = (self: uPlot, values: Axis.StaticValues, axisIdx: number) => number;

		/**
		 * Axis size in CSS pixels, excluding the title (labelSize). A number specifies a fixed size.
		 * An omitted, null, or undefined size selects the default for the side, regardless of the scale key.
		 * Left and right axes (sides 3 and 1) fit the ticks, gap, and selected labels. Top and bottom axes (sides 0 and 2) reserve 50 CSS pixels.
		 * To fit a horizontal axis, use uPlot.axisSize directly or call it from a size callback.
		 * Automatic sizing supports default alignment (align: 0) and alignTo: 1 only.
		 * It supports unrotated multiline labels. Rotation support is limited to single-line labels on bottom axes.
		 * Fixed sizes and custom size callbacks support other alignments and rotated multiline labels.
		 * Unrotated horizontal autosizing reads current label strings for height without measurement of their widths.
		 * Core measures widths only for vertical or rotated sizing, or automatic padding. Unchanged labels reuse cached widths.
		 *
		 * With only fixed horizontal heights, layout measures vertical widths before it selects horizontal ticks.
		 * If any active horizontal axis has a size callback, layout selects all horizontal ticks before it calls any size callback.
		 * This selection uses numeric vertical widths and reserves 50 CSS pixels for each automatic or custom vertical width.
		 * Layout adds space for each title separately. The final plot height is not yet available to horizontal callbacks.
		 * Each size callback runs once per layout. Later changes to width and padding do not cause another tick selection.
		 */
		export type Size = number | SizeCallback | null | undefined;

		export type Space = number | ((self: uPlot, axisIdx: number, scaleMin: number, scaleMax: number, plotDim: number) => number);

		export type Incrs = readonly number[] | ((self: uPlot, axisIdx: number, scaleMin: number, scaleMax: number, fullDim: number, minSpace: number) => readonly number[]);

		/** uPlot reuses splits for the same bounds, increment, pixel spacing, forceMin, and asinh threshold.
		 * After setData(), the callback runs again on the next layout. For changes to other inputs, call redraw(false, true). */
		export type SplitsCallback = (self: uPlot, axisIdx: number, scaleMin: number, scaleMax: number, foundIncr: number, foundSpace: number, forceMin?: boolean) => readonly number[];

		export type Splits = readonly number[] | SplitsCallback;

		export type StaticValues = readonly (string | number | null)[];

		/** Without a label filter, uPlot reuses values for the same splits and increment, even if foundSpace changes.
		 * For changes to other inputs, call redraw(false, true). */
		export type DynamicValues = (self: uPlot, splits: readonly number[], axisIdx: number, foundSpace: number, foundIncr: number) => StaticValues;

		export type TimeValuesConfig = (string | number | null)[][];

		export type TimeValuesTpl = string;

		export type Values = StaticValues | DynamicValues | TimeValuesTpl | TimeValuesConfig;

		export type Label = string | ((self: uPlot, axisIdx: number, foundIncr: number, foundSpace: number) => string);

		export type Stroke = CanvasRenderingContext2D['strokeStyle'] | ((self: uPlot, axisIdx: number) => CanvasRenderingContext2D['strokeStyle']);

		export const enum Side {
			Top    = 0,
			Right  = 1,
			Bottom = 2,
			Left   = 3,
		}

		export const enum Align {
			Default = 0,
			Left    = 1,
			Right   = 2,
		}

		export const enum AlignTo {
			/** axis gap is on the inside; text is placed at outer gap boundary */
			Inside  = 1,
			/** axis gap is on the outside; text is placed at inner gap boundary */
			Outside = 2,
		}

		export type Rotate = number | ((self: uPlot, values: readonly (string | number)[], axisIdx: number, foundSpace: number) => number);

		interface OrthoLines {
			/** on/off */
			show?: boolean; // true

			/** line color */
			stroke?: Stroke;

			/** line width in CSS pixels */
			width?: number;

			/** line dash segment array */
			dash?: number[];

			/** line cap */
			cap?: Series.Cap;
		}

		export interface Border extends OrthoLines {}

		export interface Emphasis {
			/** Select splits before label filtering and formatting. The callback receives a number on numeric scales and a Date in the chart time zone on time scales.
			 * splits[idx] always contains the original numeric value in the scale's units.
			 * uPlot reuses emphasis for the same splits and increment. For changes to other inputs, call redraw(false, true).
			 * On time scales, true selects the start of the next larger unit, such as midnight for hourly ticks.
			 * On numeric scales, true selects zero if it is a split. */
			show: boolean | ((self: uPlot, value: number | Date, idx: number, splits: readonly number[]) => boolean);
			/** Font for the selected labels. The base font sets the line height. */
			font?: CanvasRenderingContext2D['font'];
			/** Overrides for the selected ticks and grid lines. Each inherits its other properties from its own style. */
			stroke?: Stroke;
			width?: number;
			dash?: number[];
		}

		interface FilterableOrthoLines extends OrthoLines {
			/** can filter which splits render lines. e.g splits.map(v => v % 2 == 0 ? v : null) */
			filter?: Filter;
		}

		export interface Grid extends FilterableOrthoLines {}

		export interface Ticks extends FilterableOrthoLines {
			/** length of tick in CSS pixels */
			size?: number;
		}

		/** The scaled font string, scaled pixel size and original CSS pixel size.
		 * Fonts without a px size have only the string. */
		export type ComputedFont = readonly [font: string, scaledSize?: number, cssSize?: number];

		// Only these explicitly selected properties have been converted to callbacks.
		// Other properties retain their input type and optionality. UndefinedResult
		// selects properties for which explicit undefined overrides the default.
		type WithUndefinedResult<F> = F extends (...args: infer A) => infer R ? (...args: A) => R | undefined : never;
		type ComputedCallbacks<T, K extends keyof T, UndefinedResult extends K = never> = Omit<T, K> & {
			[P in K]-?: P extends UndefinedResult ? WithUndefinedResult<T[P]> : Extract<T[P], Function>;
		};

		/** An axis initialized while shown, including normalized nested line styles. Hiding it later does not undo normalization. */
		export type Computed = Omit<ComputedCallbacks<Axis, 'size' | 'space' | 'rotate' | 'incrs' | 'splits' | 'values' | 'stroke' | 'filter', 'space' | 'rotate' | 'stroke'>,
			'font' | 'labelFont' | 'emph' | 'grid' | 'ticks' | 'border'> & {
			font?: ComputedFont | '';
			labelFont?: ComputedFont | '';
			emph?: Omit<Emphasis, 'font'> & { font?: ComputedFont | '' };
			grid: ComputedCallbacks<Grid, 'stroke', 'stroke'>;
			ticks: ComputedCallbacks<Ticks, 'stroke', 'stroke'>;
			border: ComputedCallbacks<Border, 'stroke', 'stroke'>;
		};

		/** Initially hidden axes and the initial addSeries hooks can still expose input-shaped values. */
		export type State = Axis | Computed;
	}

	export interface Axis {
		/** axis on/off */
		show?: boolean;

		/** creates the .u-axis DOM rectangle */
		dom?: boolean; // true

		/** scale key */
		scale?: string;

		/** side of chart - 0: top, 1: rgt, 2: btm, 3: lft */
		side?: Axis.Side;

		/** Width for a vertical axis (automatic by default) or height for a horizontal axis (default: 50 CSS pixels). Excludes the title. */
		size?: Axis.Size;

		/** gap between axis values and axis baseline (or ticks, if enabled) in CSS pixels */
		gap?: number;

		/** font used for axis values. runtime changes to font, lineGap, and side are unsupported. */
		font?: CanvasRenderingContext2D['font'];

		/** Emphasize selected tick labels, ticks and grid lines. */
		emph?: Axis.Emphasis;

		/** font-size multiplier for multi-line axis values (similar to CSS line-height: 1.5em) */
		lineGap?: number; // 1.5

		/** color of axis label & values */
		stroke?: Axis.Stroke;

		/** Axis title. Without a title, the axis reserves no title space. */
		label?: Axis.Label;

		/**
		 * Total space for the axis title, including labelGap, in CSS pixels. An explicit size overrides the default, including 0.
		 * On the left (3) or right (1), the default is the nominal px size in labelFont plus the actual labelGap.
		 * If uPlot cannot read a px size from labelFont, it uses 12 for the font size. It does not use axis.font.
		 * On the top (0) or bottom (2), the default is 30.
		 */
		labelSize?: number;

		/** Gap between the title and tick labels in CSS pixels. The default is 8 on the left or right and 0 on the top or bottom. An explicit 0 removes the gap. */
		labelGap?: number;

		/** Font for the axis title. */
		labelFont?: CanvasRenderingContext2D['font'];

		/** Target grid and tick spacing in CSS pixels. Standard increment selection uses at least one CSS pixel.
		 * Automatic horizontal sizing uses provisional width, so final spacing can be smaller.
		 * Horizontal tick-aware ranging passes raw extrema to callbacks. */
		space?: Axis.Space;

		/** Interval count growth factor for tick-aware ranging. With 0, the default splitter returns both endpoints. */
		ramp?: number; // 1

		/** Enforces the interval count for the automatic range, not the number of ticks from custom splits. */
		exact?: boolean; // false

		/**
		 * On a log scale (distr: 3), space ticks uniformly in exponent space.
		 * With this option, incrs and foundIncr are exponent steps. Bounds and splits remain in data units.
		 * Default exponent steps are powers of 2 for log2, and 1, 2, or 5 times a power of 10 for log10.
		 */
		logExp?: boolean; // false

		/** available divisors for axis ticks, values, grid */
		incrs?: Axis.Incrs;

		/** calendar adjustments for built-in time-axis splits */
		nice?: Axis.Nice;

		/** Positions for ticks, labels and grid lines. Explicit splits do not disable tick-aware ranging.
		 * The designated axis receives forceMin: true at the automatic bounds and false after a pan. */
		splits?: Axis.Splits;

		/**
		 * Selects which splits reach axis.values(). Return null at a split's index to hide its label.
		 * Custom scales (distr: 100) pass all splits to axis.values() by default.
		 */
		filter?: Axis.Filter;

		/** formats values for rendering */
		values?: Axis.Values;

		/** values rotation in degrees off horizontal (only bottom axes w/ side: 2) */
		rotate?: Axis.Rotate;

		/** Text alignment of axis values: 0: default, 1: left, 2: right. Automatic sizing and tuple overflow support only 0. */
		align?: Axis.Align;

		/** Baseline for text alignment of axis values: 1: inside, 2: outside. Automatic sizing and tuple overflow support only 1. */
		alignTo?: Axis.AlignTo;

		/** gridlines to draw from this axis' splits */
		grid?: Axis.Grid;

		/** ticks to draw from this axis' splits */
		ticks?: Axis.Ticks;

		/** axis border/edge rendering */
		border?: Axis.Border;
	}

	export namespace Hooks {
		/** Hooks observe an update, including init and ready. Calling setters, redraw(), batch(), clearCache(),
		 * or destroy() on the same chart can lose updates or cause a feedback loop. */
		export interface Defs {
			/** fires after opts are defaulted & merged but data has not been set and scales have not been ranged */
			init?:       (self: uPlot, opts: Options, data: DataInput | null | undefined) => void;

			/** fires after each initial and subsequent series addition (discern via self.status == 0 or 1) */
			addSeries?:  (self: uPlot, seriesIdx: number) => void;

			/** fires after each series deletion */
			delSeries?:  (self: uPlot, seriesIdx: number) => void;

			/** fires after any scale has changed */
			setScale?:   (self: uPlot, scaleKey: string) => void;

			/** fires after the cursor is moved */
			setCursor?:  (self: uPlot) => void;

			/** Fires when the live legend or tooltip updates, or needs an update. */
			setLegend?:  (self: uPlot) => void;

			/** fires after a selection is completed */
			setSelect?:  (self: uPlot) => void;

			/** fires after a series is toggled or focused */
			setSeries?:  (self: uPlot, seriesIdx: number | null, opts: Series.Action) => void;

			/** Fires after uPlot installs the data. If ticks or labels change at the same scale bounds,
			 * a synchronous setData hook can call self.redraw(false, true) to recalculate axes in the same commit. */
			setData?:    (self: uPlot) => void;

			/** fires after chart size, plot geometry, or axes change */
			setSize?:    (self: uPlot) => void;

			/** fires at start of every redraw */
			drawClear?:  (self: uPlot) => void;

			/** fires after all axes are drawn */
			drawAxes?:   (self: uPlot) => void;

			/** fires after each series is drawn */
			drawSeries?: (self: uPlot, seriesIdx: number) => void;

			/** fires after everything is drawn */
			draw?:       (self: uPlot) => void;

			/** Fires once after the first draw, with self.status === 1. */
			ready?:      (self: uPlot) => void;

			/** fires after the chart is destroyed */
			destroy?:    (self: uPlot) => void;

			/** fires after .u-over's getBoundingClientRect() is called (due to scroll or resize events) */
			syncRect?:   (self: uPlot, rect: DOMRect) => void;
		}

		export type Arrays = {
			[P in keyof Defs]: Defs[P][]
		}

		export type ArraysOrFuncs = {
			[P in keyof Defs]: Defs[P][] | Defs[P]
		}
	}

	export interface Plugin {
		/** Modifies or replaces copied options before initialization. Use hooks.init for DOM access and chart readback. */
		opts?: (self: uPlot, opts: Options) => void | Options;
		hooks: Hooks.ArraysOrFuncs;
	}
}

export as namespace uPlot;
