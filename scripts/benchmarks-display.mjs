
import { stripVTControlCharacters } from 'node:util';
import { benchmarkVariantLabel } from '../bench/demo-dependencies.mjs';

const segments = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const dimension = value => Number.isInteger(value) && value > 0 ? value : 0;
const clean = value => stripVTControlCharacters(String(value))
	.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
const terminated = text => text && (text.endsWith('\n') ? text : `${text}\n`);

function* cellWidths(text) {
	for (const {segment} of segments.segment(text)) {
		const code = segment.codePointAt(0);
		if (/^[\p{Mark}\p{Default_Ignorable_Code_Point}]+$/u.test(segment))
			continue;
		const wide = code >= 0x1100 && (
			code <= 0x115f || code === 0x2329 || code === 0x232a ||
			(code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
			(code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) ||
			(code >= 0xfe10 && code <= 0xfe19) || (code >= 0xfe30 && code <= 0xfe6f) ||
			(code >= 0xff01 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6) ||
			(code >= 0x1b000 && code <= 0x1b2ff) || (code >= 0x20000 && code <= 0x3fffd)
		);
		yield wide || /\p{Emoji_Presentation}|\uFE0F|\u20E3/u.test(segment) ? 2 : 1;
	}
}

// Frames end in a newline. The cursor's empty line is not part of the frame.
// A line exactly columns cells wide does not wrap again when followed by LF.
export function countTerminalLines(text, columns) {
	columns = dimension(columns) || Infinity;
	const lines = clean(text).split('\n');
	if (lines.at(-1) === '')
		lines.pop();
	let count = 0;
	for (const line of lines) {
		count++;
		let used = 0;
		for (const width of cellWidths(line)) {
			if (used && used + width > columns) {
				count++;
				used = 0;
			}
			used += Math.min(width, columns);
		}
	}
	return count;
}

const spreadLimits = [1.5, 2, 4, 8, 16];
const scaleLabels = ['Minimum', ...spreadLimits.map(limit => `${limit}× cap`)];
const minScaleWidth = 61;
const scaleColors = [
	[34, 197, 94], [132, 204, 22], [250, 204, 21],
	[249, 115, 22], [239, 41, 41], [185, 28, 28],
];

// The first 16 terminal colors are configurable; use only the fixed xterm palette.
const xtermLevels = [0, 95, 135, 175, 215, 255];
const xtermColors = Array.from({length: 240}, (_, i) => i < 216
	? [xtermLevels[Math.floor(i / 36)], xtermLevels[Math.floor(i / 6) % 6], xtermLevels[i % 6]]
	: Array(3).fill(8 + 10 * (i - 216)));

function nearestXterm(rgb) {
	let nearest = 16;
	let distance = Infinity;
	for (const [i, color] of xtermColors.entries()) {
		const squared = color.reduce((sum, channel, j) => sum + (channel - rgb[j]) ** 2, 0);
		if (squared < distance) {
			nearest = i + 16;
			distance = squared;
		}
	}
	return nearest;
}

function metricStops(rows, column) {
	const values = rows.map(row => row[column]).filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
	if (!values.length || values[0] === 0)
		return null;
	const stops = [{value: values[0], log: Math.log(values[0])}];
	let start = 0;
	for (const multiplier of spreadLimits) {
		const previous = stops.at(-1);
		const minimum = values[start] ?? previous.value;
		const limit = minimum * multiplier;
		// Keep the log finite even if a cap exceeds Number.MAX_VALUE.
		const log = Number.isFinite(limit) ? Math.log(limit)
			: (Number.isFinite(minimum) ? Math.log(minimum) : previous.log) + Math.log(multiplier);
		stops.push({value: limit, log});
		while (start < values.length && values[start] <= limit)
			start++;
	}
	return stops;
}

const contextColors = new Map([
	['2d', {rgb: [96, 165, 250], palette: 75}],
	['svg', {rgb: [249, 115, 22], palette: 202}],
	['webgl', {rgb: [250, 204, 21], palette: 220}],
	['webgl2', {rgb: [244, 114, 182], palette: 212}],
	['webgpu', {rgb: [192, 132, 252], palette: 183}],
]);

// Unknown depth and basic 16-color terminals stay plain. FORCE_COLOR cannot
// override redirection, NO_COLOR (including an empty value), or TERM=dumb.
export function benchmarkDisplayColorDepth({stream = process.stdout, env = process.env} = {}) {
	if (!stream.isTTY || env.NO_COLOR !== undefined || env.TERM === 'dumb')
		return 0;
	const depth = typeof stream.getColorDepth === 'function' ? stream.getColorDepth(env) : 0;
	return Number.isFinite(depth) ? depth >= 24 ? 24 : depth >= 8 ? 8 : 0 : 0;
}

function colorText(text, color, colorDepth) {
	if (!color || !(colorDepth >= 8))
		return text;
	const {rgb, palette} = color;
	return `\x1b[${colorDepth >= 24 ? `38;2;${rgb.join(';')}` : `38;5;${palette ?? nearestXterm(rgb)}`}m${text}\x1b[39m`;
}

function blendColor(index, position) {
	return scaleColors[index].map((channel, j) => Math.round(channel * (1 - position) + scaleColors[index + 1][j] * position));
}

function formatColorScale(colorDepth, length) {
	const positions = scaleColors.map((_, i) => Math.round(i * (length - 1) / spreadLimits.length));
	const labels = Array(length).fill(' ');
	for (const [i, name] of scaleLabels.entries()) {
		const start = Math.max(0, Math.min(length - name.length, positions[i] - Math.floor(name.length / 2)));
		labels.splice(start, name.length, ...name);
	}
	const bar = Array.from({length}, (_, i) => {
		const index = Math.max(0, positions.findIndex(position => position >= i) - 1);
		const rgb = blendColor(index, (i - positions[index]) / (positions[index + 1] - positions[index]));
		return colorText('█', {rgb}, colorDepth);
	}).join('');
	return bar + '\n' + labels.join('') + '\n';
}

function metricColor(value, stops) {
	if (!stops || !Number.isFinite(value) || value <= 0)
		return;
	for (let i = 1; i < stops.length; i++) {
		if (value <= stops[i].value) {
			// Subtract logs rather than divide values: extreme ratios can overflow.
			const position = Math.max(0, Math.min(1,
				(Math.log(value) - stops[i - 1].log) / (stops[i].log - stops[i - 1].log)));
			return {rgb: blendColor(i - 1, position)};
		}
	}
	return {rgb: scaleColors.at(-1)};
}

function prepareTable(rows, verbose, colored) {
	const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
	const metadata = ['variant', 'version', 'context', 'sampling', 'lossy'];
	const columns = [...metadata.filter(key => keys.includes(key)),
		...keys.filter(key => !metadata.includes(key) && (verbose || !['main ms', 'gpu ms'].includes(key)))];
	const split = columns.indexOf('retained MB') + 1;
	const divided = split > 0 && ['resize ms', 'resize rAF ms', 'hover10 ms'].includes(columns[split]);
	// Only trace and combined rows contain main ms, even when the display hides it.
	const metrics = ['peak MB', 'retained MB', ...(keys.includes('main ms') ? ['init ms', 'update ms', 'present ms', 'resize ms', 'hover10 ms'] : [])];
	const scales = new Map();
	if (colored) {
		for (const column of metrics) {
			const stops = metricStops(rows, column);
			if (stops)
				scales.set(column, stops);
		}
	}
	const cell = value => clean(value).replace(/\n/g, ' ');
	const headers = columns.map(key => ({text: cell(key), left: metadata.includes(key)}));
	const cells = rows.map(row => columns.map(key => {
		const value = row[key];
		const text = key === 'variant' ? cell(benchmarkVariantLabel(value ?? ''))
			: key === 'sampling' && value === 'none' ? ''
			: key === 'lossy' ? cell(typeof value === 'string' ? value : value === true ? '*' : value === false ? '' : '?')
			: Number.isFinite(value) ? value.toFixed(1)
			: cell(typeof value === 'string' ? value : 'unavailable');
		const color = key === 'context' ? contextColors.get(value) : metricColor(value, scales.get(key));
		return {text, color};
	}));
	return {headers, cells, split: divided ? split : -1, hasScale: scales.size > 0};
}

function formatTable(rows, colorDepth, verbose, legendWidth) {
	const {headers, cells, split, hasScale} = prepareTable(rows, verbose, colorDepth >= 8);
	const width = text => [...cellWidths(text)].reduce((sum, size) => sum + size, 0);
	const widths = headers.map((header, i) => Math.max(width(header.text), ...cells.map(row => width(row[i].text))));
	const join = (values, middle, double) => values.map((value, i) =>
		(i ? i === split ? double : middle : '') + value).join('');
	const border = (left, middle, double, right) => left + join(widths.map(size => '─'.repeat(size + 2)), middle, double) + right + '\n';
	const line = values => '│ ' + join(values.map(({text, color}, i) => {
		const padding = ' '.repeat(widths[i] - width(text));
		const value = colorText(text, color, colorDepth);
		return headers[i].left ? value + padding : padding + value;
	}), ' │ ', ' │ │ ') + ' │\n';
	const top = border('┌', '┬', '┐ ┌', '┐');
	const scaleWidth = Math.max(minScaleWidth, dimension(legendWidth) || top.length - 1);
	return (hasScale ? formatColorScale(colorDepth, scaleWidth) : '') + top + line(headers) + border('├', '┼', '┤ ├', '┤') + cells.map(line).join('') + border('└', '┴', '┘ └', '┘');
}

function formatWarnings(warnings) {
	let text = '';
	const unique = [...new Set(warnings.map(warning => clean(warning).replace(/\s+/g, ' ').trim()).filter(Boolean))];
	for (const warning of unique) {
		const chars = Array.from(warning);
		text += `Warning: ${chars.length > 160 ? chars.slice(0, 157).join('') + '...' : warning}\n`;
	}

	return text;
}

export function formatBenchmarkDisplay({rows = [], status = '', warnings = []} = {}, {colorDepth = 0, verbose = false, legendWidth} = {}) {
	return (rows.length ? formatTable(rows, colorDepth, verbose, legendWidth) : '') + terminated(clean(status)) + formatWarnings(warnings);
}

const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function formatBenchmarkHtml({rows = [], warnings = []} = {}, {verbose = false} = {}) {
	const {headers, cells, split, hasScale} = prepareTable(rows, verbose, true);
	const line = (values, tag) => '<tr>' + values.map(({text, color}, i) => {
		const position = headers[i].left ? ' class="meta"' : i === split ? ' class="split"' : '';
		const style = color ? ` style="color:rgb(${color.rgb})"` : '';
		return `<${tag}${position}${style}>${escapeHtml(text)}</${tag}>`;
	}).join('') + '</tr>';
	const legend = hasScale ? `<caption>
	<div style="height:1em;background:linear-gradient(to right,${scaleColors.map(rgb => `rgb(${rgb})`).join(',')})"></div>
	<div class="labels">${scaleLabels.map(label => `<span>${label}</span>`).join('')}</div>
</caption>` : '';
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>uPlot benchmark results</title>
<style>
body { --bg: #101216; --line: 1px solid #a0a6ae; margin: 1rem; background: var(--bg); color: #e5e7eb; font: 14px/1.4 monospace; }
table { border-spacing: 0; }
.labels { display: grid; grid-template-columns: .5fr repeat(${scaleLabels.length - 2}, 1fr) .5fr; min-width: ${minScaleWidth}ch; text-align: center; white-space: nowrap; }
.labels :first-child, .meta { text-align: left; }
.labels :last-child, th, td { text-align: right; }
th, td { padding: 0 1ch; border-right: var(--line); font-weight: normal; white-space: pre; }
th:first-child, td:first-child { border-left: var(--line); }
th { border-top: var(--line); }
th, tr:last-child td { border-bottom: var(--line); }
.split { position: relative; padding-left: 2ch; }
.split::before { content: ""; position: absolute; inset: -1px auto -1px 0; width: 1ch; background: var(--bg); border-right: var(--line); }
pre { font: inherit; white-space: pre-wrap; }
</style>
</head>
<body>
${rows.length ? `<table>${legend}
<thead>${line(headers, 'th')}</thead>
<tbody>
${cells.map(row => line(row, 'td')).join('\n')}
</tbody>
</table>` : 'No benchmark results.'}
${warnings.length ? `<pre>${escapeHtml(formatWarnings(warnings))}</pre>` : ''}
</body>
</html>
`;
}

export function createBenchmarkDisplay({stream = process.stdout, env = process.env, verbose = false} = {}) {
	let previous = null;
	let finished = false;
	let legendWidth;

	return {
		update({rows = [], status = '', warnings = [], final = false} = {}) {
			if (finished)
				return;

			const tty = !!stream.isTTY;
			const columns = dimension(stream.columns);
			const height = dimension(stream.rows);
			const text = tty || final
				? formatBenchmarkDisplay({rows, status, warnings}, {colorDepth: benchmarkDisplayColorDepth({stream, env}), verbose, legendWidth})
				: terminated(clean(status));
			// Capture the first table's border once, even if no numeric scale is available yet.
			if (legendWidth === undefined && rows.length && (tty || final)) {
				const start = text.indexOf('┌');
				legendWidth = Math.max(minScaleWidth, text.indexOf('\n', start) - start);
			}
			let erase = '';

			// Resize/reflow behavior differs between terminals. Abandon the old
			// frame on a size change (or unknown size), rather than erase above it.
			if (tty && columns && height && previous?.columns === columns && previous.height === height) {
				// LF needs one screen row. Oversized frames can leave a prefix in
				// scrollback, which cursor movement cannot erase.
				const up = Math.min(previous.lines, height - 1);
				erase = (up ? `\x1b[${up}A` : '') + '\r\x1b[J';
			}

			if (erase || text)
				stream.write(erase + text);

			finished = final;
			previous = !final && tty && text ? {columns, height, lines: countTerminalLines(text, columns)} : null;
		},
	};
}
