// Compile-only regression: input axis options and normalized axis readback.
import uPlot from '../dist/uPlot.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type InputFont = Assert<Equal<uPlot.Axis['font'], string | undefined>>;
type ReadbackFont = Assert<Equal<uPlot.Axis.State['font'], string | uPlot.Axis.ComputedFont | undefined>>;
type GridStroke = Assert<Equal<uPlot.Axis.Computed['grid']['stroke'], Extract<uPlot.Axis.Stroke, Function>>>;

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
const stroke = axis.grid?.stroke;
if (typeof stroke === 'function') {
	const color: CanvasRenderingContext2D['strokeStyle'] = stroke(plot, 0);
}

// A visible axis, after initialization, normalizes selected callbacks at both levels.
declare const computed: uPlot.Axis.Computed;
const size: number = computed.size(plot, [], 0);
const space: number = computed.space(plot, 0, 0, 1, 400);
const values: uPlot.Axis.StaticValues = computed.values(plot, [0, 1], 0, 50, 1);
const gridColor: CanvasRenderingContext2D['strokeStyle'] = computed.grid.stroke(plot, 0);
const tickColor: CanvasRenderingContext2D['strokeStyle'] = computed.ticks.stroke(plot, 0);
const borderColor: CanvasRenderingContext2D['strokeStyle'] = computed.border.stroke(plot, 0);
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
