import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import uPlot from './helpers/with-path-cache.mjs';
import { barRects, recordPaths } from './helpers/bar-paths.mjs';
import { barChartPlugin } from '../demos/lib/barChartPlugin.js';
import { panZoomPlugin } from '../demos/lib/panZoomPlugin.js';
import { scatterPlugin } from '../demos/lib/scatterPlugin.js';

const demoDir = new URL('../demos/issues/', import.meta.url);
const AsyncFunction = (async () => {}).constructor;
const withoutImports = source => source.replace(/^import .+ from '[^']+';$/gm, '');
const resetDemo = 'issue-924-programmatic-reset.html';
const sliderDemo = 'issue-1063-scrollbar-set-scale.html';
const facetDemo = 'issue-1107-mode2-set-scale.html';
const gapDemo = 'issue-1109-linear-gap.html';

async function settle() {
	await Promise.resolve();
	await Promise.resolve();
}

function ranges(u) {
	return { x: [u.scales.x.min, u.scales.x.max], y: [u.scales.y.min, u.scales.y.max] };
}

async function loadDemo(filename, draw) {
	const html = readFileSync(new URL(filename, demoDir), 'utf8');
	const fixture = document.createElement('div');
	const [, body, module, script] = html.match(/<body>([\s\S]*?)<script( type="module")?>([\s\S]*?)<\/script>/);
	fixture.innerHTML = body;
	document.body.append(fixture);

	const plots = [];
	const Plot = new Proxy(uPlot, {
		construct(target, args) {
			const plot = Reflect.construct(target, args);
			if (draw)
				plot.hooks.draw.push(draw);
			plots.push(plot);
			return plot;
		},
	});

	function destroy() {
		plots.forEach(plot => plot.destroy());
		fixture.remove();
	}

	try {
		const doc = { body: fixture, querySelector: selector => fixture.querySelector(selector) };
		if (module && html.includes('src="issue-build.js"'))
			await new AsyncFunction('loadIssueBuild', 'document', script)(() => Plot, doc);
		else
			new Function('uPlot', 'document', 'barChartPlugin', 'panZoomPlugin', 'scatterPlugin', withoutImports(script))(
				Plot, doc, barChartPlugin, panZoomPlugin, scatterPlugin);
		await settle();
		await new Promise(requestAnimationFrame);
	}
	catch (error) {
		destroy();
		throw error;
	}

	const [u] = plots;
	// Happy DOM has no layout engine. Mouse coordinates use the applied overlay dimensions.
	for (const { over } of plots)
		over.getBoundingClientRect = () => new DOMRect(100, 100, parseFloat(over.style.width), parseFloat(over.style.height));

	let previous = [0, 0];
	function mouse(type, x, y, plot = u, ctrlKey = false) {
		const rect = plot.over.getBoundingClientRect();
		const clientX = rect.left + x * rect.width;
		const clientY = rect.top + y * rect.height;
		const event = new MouseEvent(type, {
			bubbles: type != 'mouseenter',
			cancelable: true,
			button: 0,
			buttons: type == 'mousedown' || type == 'mousemove' ? 1 : 0,
			ctrlKey,
			clientX,
			clientY,
		});
		Object.defineProperties(event, {
			movementX: { value: clientX - previous[0] },
			movementY: { value: clientY - previous[1] },
		});
		previous = [clientX, clientY];
		const target = type == 'mouseup' ? document : plot.over;
		target.dispatchEvent(event);
	}

	return {
		u,
		plots,
		fixture,
		status: () => JSON.parse(fixture.querySelector('#status').textContent),
		async drag(x0, y0, x1, y1, {plot = u, ctrlKey = false} = {}) {
			mouse('mouseenter', x0, y0, plot);
			mouse('mousedown', x0, y0, plot, ctrlKey);
			mouse('mousemove', x1, y1, plot, ctrlKey);
			mouse('mouseup', x1, y1, plot, ctrlKey);
			await settle();
		},
		async click(plot) {
			mouse('mousedown', .5, .5, plot);
			mouse('mouseup', .5, .5, plot);
			mouse('click', .5, .5, plot);
			await settle();
		},
		async reset(plot = u) {
			mouse('dblclick', 0.5, 0.5, plot);
			await settle();
		},
		async toggle(label, plot = u) {
			const item = [...plot.root.querySelectorAll('.u-label')].find(el => el.textContent == label);
			assert.ok(item, label);
			item.click();
			await settle();
		},
		destroy,
	};
}

// Sample a horizontal segment in the drawn trace, not the position predicted by the scale.
function assertTraceAt(u, xFraction, yFraction) {
	const { left, top, width, height } = u.bbox;
	const x = left + width * xFraction, y = top + height * yFraction;
	const stroke = u.series[1]._paths.stroke;
	const draw = u.ctx.log.slice(u.ctx.log.findLastIndex(([op]) => op === 'clearRect'));
	assert.ok(draw.some(([op, ...calls]) => op === 'stroke' && calls.some(([path]) => path === stroke)));
	const points = stroke.log.filter(([op]) => op === 'moveTo' || op === 'lineTo').flatMap(([, ...pts]) => pts);
	assert.ok(points.some(([x1, y1], i) => i > 0 && points[i - 1][0] <= x && x <= x1 &&
		Math.abs(points[i - 1][1] - y) <= 1 && Math.abs(y1 - y) <= 1), `expected trace at (${x}, ${y})`);
}

function assertRamGap(u, si, gap) {
	const ram = u.series[si], ys = u.data[si];
	assert.equal(ram.width, 3);
	assert.deepEqual(ys.slice(gap, gap + 3), [null, 0.1, 0.1]);
	const point = i => [ram.pxRound(u.valToPos(u.data[0][i], 'x', true)), ram.pxRound(u.valToPos(ys[i], ram.scale, true))];
	const [left, right, low, rise] = [gap - 1, gap + 1, gap + 2, gap + 3].map(point);
	assert.ok(right[1] - left[1] > right[0] - left[0] && rise[1] < low[1], 'steep drop across the gap, then a real rise');
	const aroundGap = ram._paths.stroke.log.flatMap(([op, ...points]) =>
		points.filter(([x]) => x >= left[0] && x <= rise[0]).map(p => [op, ...p]));
	assert.deepEqual(aroundGap, [['lineTo', ...left], ['moveTo', ...right], ['lineTo', ...low], ['lineTo', ...rise]]);
}

describe('standalone issue demos', () => {
	it('keeps example snippets valid and indented with two spaces', () => {
		for (const filename of readdirSync(demoDir).filter(name => name.endsWith('.html'))) {
			const html = readFileSync(new URL(filename, demoDir), 'utf8');
			// The minimal demos use the runnable script itself as the example.
			const module = html.includes('<script type="module">');
			const pattern = module ? /<script type="module">([\s\S]*?)<\/script>/g : /<pre><code>([\s\S]*?)<\/code><\/pre>/g;
			const snippets = [...html.matchAll(pattern)];
			assert.ok(snippets.length > 0, filename);

			for (const [, snippet] of snippets) {
				assert.doesNotThrow(() => module ? new AsyncFunction(withoutImports(snippet)) : new Function(snippet), filename);
				assert.ok(!snippet.includes('\t'), filename);
				for (const line of snippet.split('\n'))
					assert.equal(line.match(/^ */)[0].length % 2, 0, filename);
			}
		}
	});

	it('switches both build assets together and preserves the rest of the repro URL', async () => {
		const source = readFileSync(new URL('issue-build.js', demoDir), 'utf8');
		const init = new Function('document', 'location', 'window', source + '\nreturn loadIssueBuild;');
		const releaseUrl = 'file:///uplot/demos/issues/issue.html?keep=1#chart';
		const localUrl = releaseUrl.replace('#', '&build=local#');
		const location = { href: releaseUrl, assign(url) { this.href = url.href; } };
		for (const local of [false, true]) {
			const doc = {
				head: document.createDocumentFragment(), body: document.createDocumentFragment(),
				createElement: tag => document.createElement(tag),
			};
			const ready = init(doc, location, { uPlot })('1.6.31');
			const [css, js] = doc.head.children;
			const base = local ? '../../dist/' : 'https://cdn.jsdelivr.net/npm/uplot@1.6.31/dist/';
			assert.equal(css.getAttribute('href'), base + 'uPlot.min.css');
			assert.equal(js.getAttribute('src'), base + 'uPlot.iife.min.js');
			js.onload();
			css.onload();
			assert.equal(await ready, uPlot);
			doc.body.querySelector('button').click();
			assert.equal(location.href, local ? releaseUrl : localUrl);
		}
	});

	it('#489 draws grouped bars that touch at each shared timestamp', async t => {
		const f = await loadDemo('issue-489-stacked-bars-lines.html');
		t.after(() => f.destroy());
		const [, grouped] = f.plots;
		const rects = si => grouped.series[si]._paths.fill.log.find(([op]) => op === 'rect').slice(1);
		const left = rects(1), right = rects(2);
		assert.equal(left.length, 3);
		assert.equal(right.length, 16);
		left.forEach(([x, , width], i) => {
			const center = grouped.valToPos(grouped.data[0][i], 'x', true);
			assert.ok(x + width <= center && center <= right[i][0]);
			// Each centered stroke extends half its width beyond the rectangle.
			assert.equal(right[i][0] - (x + width), grouped.series[1].width * grouped.pxRatio);
		});
		await f.toggle('Class F Shares', grouped);
		assert.deepEqual(rects(1), left);
		assert.deepEqual(grouped._data[3], grouped.data[1]);
		assert.deepEqual(grouped._data[4], grouped.data[2]);
	});

	it('#677 draws scatter over lines in input order and identifies only hovered squares', async t => {
		const f = await loadDemo('issue-677-connected-scatter.html');
		t.after(() => f.destroy());
		const { u } = f;
		const label = f.fixture.querySelector('#label');
		for (let si = 1; si <= 3; si++)
			assert.equal(u.data[si], u.data[si + 3]);
		const { _paths, pxRound } = u.series[3];
		const vertices = _paths.stroke.log.flatMap(([, ...pts]) => pts);
		assert.deepEqual(vertices.slice(-3), [[10, 7], [8.5, 11], [6.5, 10]].map(([x, y]) =>
			[pxRound(u.valToPos(x, 'x', true)), pxRound(u.valToPos(y, 'y', true))]));
		assert.equal(u.cursor.idxs[6], 10);
		assert.equal(label.hidden, false);
		assert.equal(label.textContent, '10: 6.500E+00, 1.000E+01');

		const hover = (x, y) => u.setCursor({left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y')});
		hover(6, 7.6);
		assert.equal(label.textContent, '5: 6.000E+00, 7.600E+00');
		hover(6, 6);
		assert.equal(label.textContent, '6: 6.000E+00, 6.000E+00');
		hover(5.5, 5.5); // On the red line, between two squares.
		assert.equal(label.hidden, true);
	});

	it('#764 keeps February ticks on the same dates across a month boundary only with nice.first', async t => {
		const f = await loadDemo('issue-764-stable-time-ticks.html');
		t.after(() => f.destroy());
		let u = f.u;
		const first = f.fixture.querySelector('input');
		const ticks = () => u.axes[0]._splits.filter(ts => new Date(ts).getUTCMonth() == 1).map(ts => new Date(ts).getUTCDate());
		const start = [Date.UTC(2026, 0, 30), Date.UTC(2026, 2, 10)];
		assert.deepEqual(ranges(u).x, start);
		assert.equal(u.ctx.log.filter(([op]) => op === 'clearRect').length, 1, 'draw the initial view once');
		const rect = u.over.getBoundingClientRect();
		u.syncRect();

		async function pan(dx) {
			for (const [type, offset] of [['pointerdown', 0], ['pointerup', dx]])
				u.over.dispatchEvent(new window.PointerEvent(type, {
					bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true,
					button: 0, buttons: type == 'pointerdown' ? 1 : 0,
					clientX: rect.left + rect.width / 2 + offset, clientY: rect.top + rect.height / 2,
				}));
			await settle();
		}

		const dx = Math.round(rect.width / 13); // Three days in the 39-day view.
		assert.deepEqual(ticks(), [1, 8, 15, 22]);
		await pan(-dx);
		assert.deepEqual(ticks(), [8, 15, 22]);
		await pan(dx);
		assert.deepEqual(ticks(), [1, 8, 15, 22]);
		await pan(-dx);
		const before = ranges(u).x;
		assert.notDeepEqual(before, start);
		first.click();
		await settle();
		assert.equal(u.root.isConnected, false);
		u = f.plots.at(-1);
		u.over.getBoundingClientRect = () => rect;
		u.syncRect();
		assert.deepEqual(ranges(u).x, before);
		assert.deepEqual(ticks(), [8, 15, 22]);
		await pan(dx);
		assert.deepEqual(ticks(), [5, 12, 19, 26]);
		await pan(-dx);
		assert.deepEqual(ticks(), [8, 15, 22]);
		await f.reset(u);
		assert.deepEqual(ranges(u).x, start);
		assert.deepEqual(ticks(), [5, 12, 19, 26]);
	});

	it('#924 resets X and an explicitly zoomed automatic Y scale from the reset button', async t => {
		const f = await loadDemo(resetDemo);
		t.after(() => f.destroy());
		const { x, volts } = f.u.scales;
		const bounds = () => [[x.min, x.max], [volts.min, volts.max]];
		const initial = bounds();
		assert.deepEqual(initial[0], [0, 2]);

		f.fixture.querySelector('#zoom').click();
		await settle();
		assert.deepEqual(bounds(), [[1, 2], [2.5, 4]]);
		assert.notDeepEqual(initial[1], [2.5, 4]);

		f.fixture.querySelector('#reset').click();
		await settle();
		assert.deepEqual(bounds(), initial);
	});

	it('#1055 clears both highlights on a peer click and keeps both zoomed X ranges', async t => {
		const f = await loadDemo('issue-1055-synced-selection.html');
		t.after(() => f.destroy());
		const [a, b] = f.plots;
		const labels = () => Array.from(f.fixture.querySelectorAll('output'), el => el.textContent);
		const initial = labels();
		assert.deepEqual(initial, ['1.00 – 30.00', '1.00 – 30.00']);
		for (const [plot, peer] of [[a, b], [b, a]]) {
			await f.drag(.25, .5, .75, .5, {plot});
			const zoom = ranges(plot).x;
			assert.ok(zoom[0] > 1 && zoom[1] < 30);
			const label = zoom.map(v => v.toFixed(2)).join(' – ');
			assert.deepEqual(labels(), [label, label]);
			await f.drag(.2, .5, .6, .5, {plot, ctrlKey: true});
			assert.ok(Math.abs(plot.select.left - peer.select.left) <= 1);
			assert.ok(Math.abs(plot.select.width - peer.select.width) <= 1);
			for (const u of f.plots) {
				assert.deepEqual(ranges(u).x, zoom);
				assert.ok(u.select.width > 0 && u.select.height > 0);
			}
			await f.click(peer);
			for (const u of f.plots) {
				assert.deepEqual(ranges(u).x, zoom);
				assert.equal(u.select.width, 0);
				assert.equal(u.select.height, 0);
			}
			assert.deepEqual(labels(), [label, label]);
			await f.reset();
			assert.deepEqual(labels(), initial);
		}
	});

	it('#1063 keeps the slider window and reveals the rise after setScale then redraw', async t => {
		const f = await loadDemo(sliderDemo);
		t.after(() => f.destroy());
		assert.deepEqual(ranges(f.u).x, [0, 999]);
		assertTraceAt(f.u, 0.95, 2 / 3);

		const slider = f.fixture.querySelector('input[type=range]');
		slider.value = '100';
		slider.dispatchEvent(new Event('input', { bubbles: true }));
		await settle();
		assert.deepEqual(ranges(f.u).x, [100, 1099]);
		assertTraceAt(f.u, 0.95, 1 / 3);
	});

	it('#1079 draws both groups with independent Y ticks and only the frequency grid', async t => {
		const f = await loadDemo('issue-1079-grouped-bars.html', recordPaths);
		t.after(() => f.destroy());
		const { u } = f;
		const [, left, right] = u.axes;
		assert.ok(left.grid.show && !right.grid.show);
		assert.equal(u.scales.radius.max, 0.04);
		for (const i of [1, 2]) {
			const axis = u.axes[i], series = u.series[i];
			assert.equal(axis.scale, series.scale);
			assert.equal(axis.stroke(u, i), series.fill(u, i));
			const rects = barRects(u, i);
			assert.equal(rects.length, 2);
			assert.ok(rects.every(([, , w, h]) => w > 0 && h > 0));
		}
		function assertEdgeTicks() {
			for (const axis of [left, right]) {
				assert.ok(axis.ticks.show && !axis.exact);
				const { min, max } = u.scales[axis.scale];
				assert.equal(min, 0);
				assert.deepEqual([axis._splits[0], axis._splits.at(-1)], [min, max]);
			}
		}
		assertEdgeTicks();
		u.setSize({width: u.width, height: 280});
		await settle();
		assertEdgeTicks();
	});

	it('#1107 moves the mode-2 trace when the button changes its custom Y scale', async t => {
		const f = await loadDemo(facetDemo);
		t.after(() => f.destroy());
		const { u } = f;
		const { volts } = u.scales;
		assert.deepEqual([volts.min, volts.max], [0, 10]);
		const bbox = { ...u.bbox };
		assertTraceAt(u, 0.5, 0.5);

		f.fixture.querySelector('#zoom').click();
		await settle();
		assert.deepEqual([volts.min, volts.max], [0, 20]);
		assert.deepEqual(u.bbox, bbox, 'a layout change must not mask stale paths');
		assertTraceAt(u, 0.5, 0.75);
	});

	it('#1109 breaks the 3 px RAM stroke at the drop in the missing-data demo', async t => {
		const { default: groups } = await import('../demos/missing-data.js');
		const previous = globalThis.uPlot;
		globalThis.uPlot = uPlot;
		t.after(() => {
			if (previous === undefined) delete globalThis.uPlot;
			else globalThis.uPlot = previous;
		});
		const [u] = await groups[0].steps[0].render();
		t.after(() => u.destroy());

		const { data } = u, ram = u.series[2];
		data[2][92] = data[2][93] = 0.1;
		ram.width = 3;
		u.setData(data);
		await settle();

		assertRamGap(u, 2, 91);
	});

	it('#1109 leaves the gap open in the standalone repro without removing the next rise', async t => {
		const f = await loadDemo(gapDemo);
		t.after(() => f.destroy());
		assertRamGap(f.u, 1, f.u.data[0].indexOf(91));
	});

	it('#1177 draws each step along the matching bar in all eight plots', async t => {
		const f = await loadDemo('issue-1177-stepped-align.html');
		t.after(() => f.destroy());
		const row = [[0, 1], [0, -1], [1, -1], [1, 1]];
		assert.deepEqual(f.plots.map(({ scales: { x } }) => [x.ori, x.dir]), [...row, ...row]);

		for (const [i, u] of f.plots.entries()) {
			const { ori } = u.scales.x;
			const bars = u.series[1]._paths.fill.log.find(([op]) => op == 'rect').slice(1);
			const line = u.series[2]._paths.stroke.log.flatMap(([, ...pts]) => pts);
			for (let j = 0; j < 4; j++) {
				const mid = u.valToPos(j + 0.5, 'x', true);
				const y = u.valToPos(u.data[1][i < 4 ? j : j + 1], 'y', true);
				const bar = bars.find(r => r[ori] < mid && mid < r[ori] + r[ori + 2]);
				const end = line.findIndex(p => p[ori] > mid);
				assert.ok(Math.abs((ori ? bar[0] + bar[2] : bar[1]) - y) <= u.pxRatio);
				assert.equal(line[end - 1][1 - ori], Math.round(y));
				assert.equal(line[end][1 - ori], Math.round(y));
			}
		}
	});

	it('#823 keeps full-domain bounds and live status through drag and legend toggles', async () => {
		const f = await loadDemo('issue-823-full-domain-scan.html');
		try {
			assert.deepEqual(ranges(f.u).y, [10, 50]);
			await f.drag(0, 0.5, 0.25, 0.5);
			assert.deepEqual(ranges(f.u), { x: [0, 1], y: [10, 50] });

			for (const show of [true, false, true]) {
				await f.toggle('B');
				const y = show ? [10, 500] : [10, 50];
				assert.deepEqual(ranges(f.u), { x: [0, 1], y });
				assert.deepEqual(f.status(), { x: [0, 1], y, BVisible: show });
			}

			await f.reset();
			assert.deepEqual(f.status(), { x: [0, 4], y: [10, 500], BVisible: true });
		}
		finally {
			f.destroy();
		}
	});

	it('#808 expands the thick-stroke clip without extrema scanning or point markers', async () => {
		const f = await loadDemo('issue-808-static-range-scan.html');
		try {
			const { u } = f;
			assert.deepEqual(u.data[1], [-12, -12, 0, 0, 12, 12]);
			assert.deepEqual(ranges(u).y, [-12, 12]);
			assert.deepEqual([u.series[1].min, u.series[1].max], [null, null]);
			assert.equal(u.series[1].points.show(u, 1), false);
			const width = u.series[1].width * u.pxRatio;
			assert.equal(u.series[1].width, 5);
			const clip = u.ctx.log.find(entry => entry[0] == 'clip')[1][0];
			assert.deepEqual(clip.log.find(entry => entry[0] == 'rect')[1], [
				u.bbox.left - width / 2,
				u.bbox.top - width / 2,
				u.bbox.width + width,
				u.bbox.height + width,
			]);
		}
		finally {
			f.destroy();
		}
	});

	it('#915 restores both scales after mode-2 XY zoom without scanning Y', async () => {
		const f = await loadDemo('issue-915-static-range-reset.html');
		try {
			assert.equal(f.u.mode, 2);
			assert.deepEqual(ranges(f.u), { x: [0, 2], y: [1, 10] });
			await f.drag(0.25, 0.25, 0.75, 0.75);
			assert.deepEqual(ranges(f.u), { x: [0.5, 1.5], y: [3.25, 7.75] });
			await f.reset();
			assert.deepEqual(f.status(), { x: [0, 2], y: [1, 10] });
			assert.deepEqual([f.u.series[1].min, f.u.series[1].max], [null, null]);
		}
		finally {
			f.destroy();
		}
	});

	it('#648 preserves manual Y zoom on X-only drag and restores default padded ranges', async () => {
		const f = await loadDemo('issue-648-auto-reset-vs-zoom.html');
		try {
			assert.deepEqual(ranges(f.u).y, [8, 32]);
			await f.drag(0.25, 0.5, 0.75, 0.5);
			assert.deepEqual(ranges(f.u), { x: [0.5, 1.5], y: [8, 32] });
			await f.reset();
			await f.drag(0.25, 0.25, 0.75, 0.75);
			assert.deepEqual(ranges(f.u).y, [14, 26]);
			await f.drag(0.25, 0.5, 0.75, 0.5);
			assert.deepEqual(ranges(f.u).y, [14, 26]);
			const zoomed = ranges(f.u);
			for (let i = 0; i < 3; i++) {
				f.u.redraw();
				await settle();
				assert.deepEqual(ranges(f.u), zoomed);
			}

			await f.reset();
			assert.deepEqual(f.status(), { x: [0, 2], y: [8, 32] });
			f.fixture.querySelector('#new-data').click();
			await settle();
			assert.deepEqual(f.status(), { x: [0, 2], y: [80, 320] });
		}
		finally {
			f.destroy();
		}
	});

	it('#650 queries full-domain padded bounds after visibility changes without applying them', async () => {
		const f = await loadDemo('issue-650-candidate-range.html');
		try {
			assert.deepEqual(ranges(f.u).x, [0, 1]);
			for (const show of [false, true, false, true]) {
				if (f.u.series[2].show != show)
					await f.toggle('Outlier');

				const before = ranges(f.u);
				const extrema = f.u.series.map(s => [s.min, s.max]);
				f.fixture.querySelector('#calculate').click();
				assert.deepEqual(ranges(f.u), before);
				assert.deepEqual(f.u.series.map(s => [s.min, s.max]), extrema);
				assert.deepEqual(before.x, [0, 1]);
				const status = f.status();
				assert.deepEqual(status.viewBeforeQuery, before);
				assert.deepEqual(status.viewAfterQuery, before);
				assert.deepEqual(status.candidateRange, show ? [0, 330] : [8, 32]);

				const reference = new uPlot({
					width: 400,
					height: 300,
					scales: { x: { time: false } },
					series: [{}, { stroke: 'blue' }, { stroke: 'red', show }],
				}, f.u.data, document.body);
				try {
					await settle();
					assert.deepEqual(status.candidateRange, ranges(reference).y);
				}
				finally {
					reference.destroy();
				}
			}
		}
		finally {
			f.destroy();
		}
	});

	it('#655 retains concrete Y bounds and visible paths through X drag and reset', async () => {
		const f = await loadDemo('issue-655-fixed-auto-false.html');
		try {
			await f.drag(0, 0.5, 0.5, 0.5);
			assert.deepEqual(f.status(), { x: [0, 1], y: [-15, 15] });
			assert.equal(f.u.axes[1]._show, true);
			assert.ok(f.u.series[1]._paths.stroke);
			await f.reset();
			assert.deepEqual(f.status(), { x: [0, 2], y: [-15, 15] });
		}
		finally {
			f.destroy();
		}
	});
});
