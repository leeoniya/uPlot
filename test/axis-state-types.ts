// Compile-only regression: input axis options and normalized axis readback.
import uPlot from '../dist/uPlot.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type InputFont = Assert<Equal<uPlot.Axis['font'], string | undefined>>;
type ReadbackFont = Assert<Equal<uPlot.Axis.State['font'], string | uPlot.Axis.ComputedFont | undefined>>;
type OptionalStroke = CanvasRenderingContext2D['strokeStyle'] | undefined;
type ComputedStroke = Assert<Equal<ReturnType<uPlot.Axis.Computed['stroke']>, OptionalStroke>>;
type ComputedGridStroke = Assert<Equal<ReturnType<uPlot.Axis.Computed['grid']['stroke']>, OptionalStroke>>;
type ComputedTickStroke = Assert<Equal<ReturnType<uPlot.Axis.Computed['ticks']['stroke']>, OptionalStroke>>;
type ComputedBorderStroke = Assert<Equal<ReturnType<uPlot.Axis.Computed['border']['stroke']>, OptionalStroke>>;
type ComputedSpace = Assert<Equal<ReturnType<uPlot.Axis.Computed['space']>, number | undefined>>;
type ComputedRotate = Assert<Equal<ReturnType<uPlot.Axis.Computed['rotate']>, number | undefined>>;

const opts: uPlot.Options = {
	width: 400,
	height: 300,
	series: [{}, {}],
	axes: [
		{ font: '12px serif', labelFont: 'bold 1em serif', size: 40,
			space: 50, grid: { stroke: '#ccc' }, ticks: { stroke: () => '#aaa' } },
		{ show: false, font: '13px serif', border: { stroke: '#000' } },
	],
};
const plot = new uPlot(opts, [[0, 1], [1, 2]]);

// Input options still accept CSS font strings and optional/static/callback values.
const input: uPlot.Axis = { font: '12px serif', size: null, grid: { stroke: '#ccc' } };
const callbackInput: uPlot.Axis = { size: () => 40, grid: { stroke: () => '#ccc' } };
const explicitUndefined: uPlot.Axis = { space: undefined, rotate: undefined, stroke: undefined,
	grid: { show: false, stroke: undefined }, ticks: { show: false, stroke: undefined },
	border: { show: false, stroke: undefined } };
// @ts-expect-error A parsed font tuple is readback state, not an input font.
const invalidInput: uPlot.Axis = { font: ['12px serif', 12, 12] };

// Before axis initialization and for initially hidden axes, some properties
// retain their input shape. Narrow readback before using normalized values.
const axis = plot.axes[0];
// @ts-expect-error Readback may contain a parsed font, unlike constructor options.
const readbackAsInput: uPlot.Axis = axis;
// @ts-expect-error Readback no longer has an exclusively string-shaped font.
const readbackFontString: string | undefined = axis.font;
const font = axis.font;
if (font !== undefined && typeof font !== 'string') {
	const [scaledFont, scaledSize, cssSize] = font;
	const text: string = scaledFont;
	const scaled: number | undefined = scaledSize;
	const original: number | undefined = cssSize;
	// @ts-expect-error The parsed font tuple is internal readback, not an input setter.
	font[0] = '13px serif';
}
// A previously normalized axis can be hidden without undoing normalization.
if (axis.show === false) {
	// @ts-expect-error Hiding an initialized axis does not restore its input font.
	const hiddenFont: string | undefined = axis.font;
}
if (axis.show === undefined) {
	// @ts-expect-error An omitted visibility value is not proof of input-shaped readback.
	const hiddenFont: string | undefined = axis.font;
}
const stroke = axis.grid?.stroke;
if (typeof stroke === 'function') {
	const color: CanvasRenderingContext2D['strokeStyle'] | undefined = stroke(plot, 0);
	// @ts-expect-error An explicitly undefined input may normalize to a callback returning undefined.
	const requiredColor: CanvasRenderingContext2D['strokeStyle'] = stroke(plot, 0);
}

// An axis initialized while shown normalizes selected callbacks at both levels.
declare const computed: uPlot.Axis.Computed;
const size: number = computed.size(plot, [], 0);
computed.show = false; // Normalized readback remains normalized while hidden.
computed.show = undefined;
const space: number | undefined = computed.space(plot, 0, 0, 1, 400);
const rotate: number | undefined = computed.rotate(plot, [], 0, 50);
const values: uPlot.Axis.StaticValues = computed.values(plot, [0, 1], 0, 50, 1);
const axisColor: CanvasRenderingContext2D['strokeStyle'] | undefined = computed.stroke(plot, 0);
const gridColor: CanvasRenderingContext2D['strokeStyle'] | undefined = computed.grid.stroke(plot, 0);
const tickColor: CanvasRenderingContext2D['strokeStyle'] | undefined = computed.ticks.stroke(plot, 0);
const borderColor: CanvasRenderingContext2D['strokeStyle'] | undefined = computed.border.stroke(plot, 0);
// @ts-expect-error Some callback returns can be undefined even after normalization.
const requiredSpace: number = computed.space(plot, 0, 0, 1, 400);
// @ts-expect-error A normalized grid always has a stroke callback.
computed.grid.stroke = '#ccc';
// @ts-expect-error Static numeric size is an input option, not normalized state.
computed.size = 40;
// Unlike normalized callbacks, labels can still be static or callbacks, and
// optional nested dash/width options must not all become required.
const label: uPlot.Axis.Label | undefined = computed.label;
const dash: number[] | undefined = computed.grid.dash;
// @ts-expect-error Hidden/uninitialized readback may still have raw values.
const assumedComputed: uPlot.Axis.Computed = axis;
