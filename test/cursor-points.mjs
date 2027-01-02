import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import uPlot from './helpers/with-path-cache.mjs';

const data = [[0, 16.05, 50, 73.2, 100], [0, 66.63, 50, 90, 100]];

async function plot({ one = false, pxRatio = 1, pxAlign = 1, pointWidth = 1, ori = 0, dir = 1, mode = 1, axisSize = 37, bbox, legendLive = true, cursorOpts = {}, seriesOpts = { stroke: 'green' } } = {}) {
	let xSide, ySide, xPos;
	if (ori == 0) {
		xSide = 2;
		ySide = 3;
		xPos = 'left';
	}
	else {
		xSide = 3;
		ySide = 2;
		xPos = 'top';
	}

	let values, dataIdx, filter;
	if (mode == 1) {
		values = data;
		dataIdx = null;
		filter = null;
	}
	else {
		values = [null, data];
		dataIdx = self => {
			const x = self.posToVal(self.cursor[xPos], 'x');
			return data[0].reduce((best, value, i) => Math.abs(value - x) < Math.abs(data[0][best] - x) ? i : best, 0);
		};
		filter = () => data[0].map((value, i) => i);
	}

	const u = new uPlot({
		mode, width: 203, height: 197, pxRatio,
		// A per-series override must take precedence over this chart-wide value.
		pxAlign: pxAlign == 1 ? 0 : 1,
		padding: [5.3, 7.2, 4.1, 11.4],
		legend: { show: false, live: legendLive },
		cursor: {
			focus: { prox: one ? Infinity : -1 },
			points: { one, bbox },
			dataIdx,
			...cursorOpts,
		},
		scales: {
			x: { time: false, ori, dir, range: [0, 100] },
			y: { ori: 1 - ori, dir, range: [0, 100] },
		},
		axes: [{ side: xSide, size: 23 }, { side: ySide, size: axisSize }],
		series: [{}, { ...seriesOpts, width: 3, pxAlign, points: {
			show: true, size: 7, width: pointWidth,
			filter,
		} }],
	}, values, (self, init) => {
		self.ctx.measureText = text => ({ width: String(text).length * 8 });
		document.body.appendChild(self.root);
		init();
	});
	await Promise.resolve();
	return u;
}

function hover(u, idx, si = 1) {
	let dx, dy;
	if (u.mode == 1) {
		dx = u.data[0];
		dy = u.data[si];
	}
	else {
		dx = u.data[si][0];
		dy = u.data[si][1];
	}

	const x = u.valToPos(dx[idx], 'x');
	const y = u.valToPos(dy[idx], 'y');
	if (u.scales.x.ori == 0)
		u.setCursor({ left: x, top: y });
	else
		u.setCursor({ left: y, top: x });
}

// Read the actual arc and drawing transform, independently of the positioning
// helpers under test. The shared mock groups consecutive calls in one log entry.
function drawnCenter(u, idx, si) {
	// The mode 2 fixture has one series and filters its points, so it has no cached path.
	const path = u.mode === 2
		? u.ctx.log.findLast(([name]) => name === 'fill').at(-1)[0]
		: u.series[si].points._paths.fill;
	const arc = path.log.filter(entry => entry[0] == 'arc').flatMap(entry => entry.slice(1))[idx];
	let shift = [0, 0];
	let center;
	const stack = [];
	for (const [name, ...calls] of u.ctx.log) {
		for (const args of calls) {
			if (name == 'save')
				stack.push(shift.slice());
			else if (name == 'restore')
				shift = stack.pop();
			else if (name == 'translate')
				shift = [shift[0] + args[0], shift[1] + args[1]];
			else if ((name == 'fill' || name == 'stroke') && args[0] === path)
				center = [arc[0] + shift[0], arc[1] + shift[1]];
		}
	}
	assert.ok(center, 'point path was drawn');
	return center;
}

function assertAligned(u, idx, si = 1) {
	const pt = u.over.querySelectorAll('.u-cursor-pt')[u.cursor.points.one ? 0 : si - 1];
	assert.ok(!pt.classList.contains('u-off'), 'selected point stays visible, including at plot edges');
	const translate = pt.style.transform.match(/-?[\d.]+(?:e[+-]?\d+)?/gi).map(Number);
	const canvas = u.root.querySelector('canvas');
	const wrap = canvas.parentNode;
	const actual = [
		(translate[0] + parseFloat(pt.style.marginLeft) + parseFloat(pt.style.width) / 2 + parseFloat(u.over.style.left)) * canvas.width / parseFloat(wrap.style.width),
		(translate[1] + parseFloat(pt.style.marginTop) + parseFloat(pt.style.height) / 2 + parseFloat(u.over.style.top)) * canvas.height / parseFloat(wrap.style.height),
	];
	const expected = drawnCenter(u, idx, si);
	for (let i = 0; i < 2; i++)
		assert.ok(Math.abs(actual[i] - expected[i]) < 1e-9, `${i == 0 ? 'x' : 'y'} center: DOM ${actual[i]}, canvas ${expected[i]}`);
}

for (const [pointWidth, paint] of [[1, 'stroke'], [0, 'fill']]) {
	it(`uses the area color for the point ${paint} and hover marker on a fill-only series`, async t => {
		const u = await plot({ pointWidth, seriesOpts: { fill: 'red' } });
		t.after(() => u.destroy());

		const path = u.series[1].points._paths[paint];
		const stack = [];
		let style, color;
		for (const [name, ...calls] of u.ctx.log) {
			for (const args of calls) {
				if (name == 'save')
					stack.push(style);
				else if (name == 'restore')
					style = stack.pop();
				else if (name == paint + 'Style')
					style = args;
				else if (name == paint && args[0] === path)
					color = style;
			}
		}
		assert.equal(color, 'red', `canvas point ${paint}`);

		hover(u, 2);
		const point = u.over.querySelector('.u-cursor-pt');
		assert.ok(!point.classList.contains('u-off'));
		assert.equal(point.style.borderColor, 'red');
		assert.equal(point.style.background, 'red');
	});
}

for (const [name, hover, value, expected] of [
	['keeps null by default', {}, null, [1, 1]],
	['skips null when configured', { skip: [null] }, null, [0, 3]],
	['matches NaN in a custom skip list', { skip: [NaN] }, NaN, [0, 3]],
]) {
	it(`hover ${name} and always skips undefined`, async t => {
		const u = await plot({ cursorOpts: { hover } });
		t.after(() => u.destroy());
		u.setData([data[0], [0, value, undefined, 90, 100]]);
		await Promise.resolve();
		for (const idx of [1, 2]) {
			u.setCursor({ left: u.valToPos(data[0][idx], 'x'), top: 50 });
			assert.equal(u.cursor.idx, idx);
			assert.equal(u.cursor.idxs[1], expected[idx - 1]);
		}
	});
}

it('uses the current hover distance limit when choosing a neighbor across a gap', async t => {
	let limit;
	const u = await plot({ cursorOpts: { hover: { skip: [50], prox: () => limit } } });
	t.after(() => u.destroy());

	hover(u, 2);
	assert.equal(u.cursor.idxs[1], 1, 'equal index distances favor the left neighbor');
	limit = u.valToPos(data[0][3], 'x') - u.valToPos(data[0][2], 'x') + 1;
	hover(u, 2);
	assert.equal(u.cursor.idxs[1], 3, 'the right neighbor is closer in pixels');
	limit = 1;
	hover(u, 2);
	assert.equal(u.cursor.idxs[1], null);
});

for (const bias of [-1, 1]) {
	it(`limits gap searches to the requested side (bias ${bias}) and includes the exact pixel boundary`, async t => {
		let limit;
		const u = await plot({ cursorOpts: { hover: { skip: [0, 50, 100], bias, prox: () => limit } } });
		t.after(() => u.destroy());
		const neighbor = 2 + bias;
		hover(u, 2);
		assert.equal(u.cursor.idxs[1], neighbor);
		hover(u, bias == -1 ? 0 : 4);
		assert.equal(u.cursor.idxs[1], null, 'never fall back to the opposite side');
		limit = Math.abs(u.valToPos(data[0][neighbor], 'x') - u.valToPos(50, 'x'));
		hover(u, 2);
		assert.equal(u.cursor.idxs[1], neighbor);
		limit -= .01;
		hover(u, 2);
		assert.equal(u.cursor.idxs[1], null);
	});
}

it('applies hover proximity to direct hits and still skips alignment holes with no skip list', async t => {
	const u = await plot({ cursorOpts: { hover: { skip: null, prox: 5 } } });
	t.after(() => u.destroy());
	const left = u.valToPos(50, 'x');
	for (const offset of [5, 6]) {
		u.setCursor({ left: left + offset, top: 50 });
		assert.equal(u.cursor.idx, 2);
		assert.equal(u.cursor.idxs[1], offset == 5 ? 2 : null);
	}
	u.setData([data[0], [0, 10, undefined, 90, 100]]);
	await Promise.resolve();
	u.setCursor({ left, top: 50 });
	assert.equal(u.cursor.idx, 2);
	assert.equal(u.cursor.idxs[1], null);
});

describe('programmatic cursor hide', () => {
	function assertVisible(u, visible) {
		for (const part of ['x', 'y', 'pt'])
			assert.equal(!u.over.querySelector(`.u-cursor-${part}`).classList.contains('u-off'), visible, `cursor ${part} visibility`);
	}

	for (const synced of [false, true]) {
		it(`hides despite cursor.move clamping on the ${synced ? 'synced peer' : 'source'}`, async t => {
			const sync = { key: 'cursor-hide' };
			const move = (_, left, top) => [Math.max(24, left), Math.max(18, top)];
			const u = await plot({ cursorOpts: { sync, move } });
			t.after(() => u.destroy());
			const source = synced ? await plot({ cursorOpts: { sync } }) : u;
			if (synced)
				t.after(() => source.destroy());

			const seen = [];
			u.hooks.setCursor = [({ cursor }) => seen.push([cursor.idx, ...cursor.idxs])];
			for (const [pos, hideAt] of [[2, -10], [0, -0.25]]) {
				seen.length = 0;
				source.setCursor({ left: pos, top: pos }, true, true);
				assert.deepEqual([u.cursor.left, u.cursor.top], [24, 18]);
				assertVisible(u, true);
				source.setCursor({ left: hideAt, top: hideAt }, true, true);
				assert.ok(u.cursor.left < 0 && u.cursor.top < 0, 'clamping must not turn a hide into a hover');
				assertVisible(u, false);
				assert.deepEqual(seen, [[1, 1, 1], [null, null, null]]);
			}
		});
	}

	for (const pos of [-10, -0.25]) {
		it(`restores the same point after hiding at (${pos}, ${pos}) without live tracking`, async t => {
			const u = await plot({ legendLive: false });
			t.after(() => u.destroy());
			const seen = [];
			u.hooks.setCursor = [({ cursor }) => seen.push([cursor.idx, ...cursor.idxs])];
			hover(u, 1);
			assertVisible(u, true);
			u.setCursor({ left: pos, top: pos });
			assert.ok(u.cursor.left < 0 && u.cursor.top < 0);
			assertVisible(u, false);
			hover(u, 1);
			assertVisible(u, true);
			assert.deepEqual(seen, [[1, 1, 1], [null, null, null], [1, 1, 1]]);
		});
	}
});

describe('shared cursor point ownership', () => {
	const values = [[0, 1, 2, 3, 4], [20, 20, 20, 20, null], [0, 60, null, 60, 60]];
	const upperIdxs = [1, 0, 2, null, null];

	async function sharedPlot(t, { focus = {}, bbox } = {}) {
		const u = new uPlot({
			width: 400, height: 100, pxRatio: 1, pxAlign: 0, padding: [0, 0, 0, 0],
			axes: [{ show: false }, { show: false }], legend: { show: false },
			scales: { x: { time: false, range: [0, 4] }, y: { range: [0, 100] } },
			cursor: { focus, points: { one: true, bbox }, dataIdx: (u, si, idx) => idx },
			series: [{}, { stroke: 'red' }, { stroke: 'blue', dataIdx: (u, si, idx) => upperIdxs[idx] }],
		}, values, document.body);
		t.after(() => u.destroy());
		await Promise.resolve();
		return u;
	}

	function move(u, x, y = 20) {
		u.setCursor({ left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y') });
	}

	function expectMarker(u, si, idx) {
		const pts = u.over.querySelectorAll('.u-cursor-pt');
		assert.equal(pts.length, 1, 'one DOM marker for all series');
		assert.equal(pts[0].classList.contains('u-off'), si == null);
		if (si != null) {
			const x = u.valToPos(values[0][idx], 'x');
			const y = u.valToPos(values[si][idx], 'y');
			assert.equal(pts[0].style.transform, `translate(${x}px,${y}px)`, `series ${si}, data index ${idx}`);
		}
	}

	it('uses the last visible hit without focusing or redrawing on cursor motion', async t => {
		const u = await sharedPlot(t);
		let draws = 0, focusEvents = 0;
		u.hooks.draw = [() => draws++];
		u.hooks.setSeries = [() => focusEvents++];
		for (const [x, upperIdx, owner, ownerIdx] of [
			[0, 1, 2, 1],       // Cursor is over series 1; series 2 hits a different X.
			[1, 0, 2, 0],       // Both the winning index and Y are zero.
			[2, 2, 1, 2],       // A resolved index with a null Y is not a hit.
			[3, null, 1, 3],    // A null index is not a hit, even with data at cursor X.
			[4, null, null, null],
			[0, 1, 2, 1],
		]) {
			move(u, x);
			assert.deepEqual(u.cursor.idxs, [x, x, upperIdx]);
			expectMarker(u, owner, ownerIdx);
			assert.equal(u.focus.idx, null);
			assert.ok(u.series.slice(1).every(s => s.alpha == 1));
		}
		u.setCursor({ left: -10, top: -10 });
		expectMarker(u, null);
		move(u, 0);
		expectMarker(u, 2, 1);
		await new Promise(requestAnimationFrame);
		assert.equal(draws, 0, 'marker ownership changes do not repaint the canvas');
		assert.equal(focusEvents, 0, 'marker ownership changes do not emit setSeries');
	});

	it('transfers ownership when the winning series is hidden or shown', async t => {
		const u = await sharedPlot(t);
		move(u, 0);
		expectMarker(u, 2, 1);
		u.setSeries(2, { show: false });
		await Promise.resolve();
		expectMarker(u, 1, 0);
		u.setSeries(2, { show: true });
		await Promise.resolve();
		expectMarker(u, 2, 1);
		u.setSeries(1, { show: false });
		await Promise.resolve();
		expectMarker(u, 2, 1);
	});

	it('does not fall back when a valid winner returns an empty bbox', async t => {
		let winnerBox = { left: 20, top: 10, width: 8, height: 8 };
		const u = await sharedPlot(t, {
			focus: { prox: -2 },
			bbox: (u, si) => si == 2 ? winnerBox : { left: 10, top: 10, width: 8, height: 8 },
		});
		const pt = u.over.querySelector('.u-cursor-pt');
		for (const width of [8, 0, 8]) {
			winnerBox = { ...winnerBox, width };
			move(u, 0);
			assert.equal(pt.classList.contains('u-off'), width == 0);
			if (width > 0)
				assert.equal(pt.style.transform, 'translate(20px,10px)');
		}
		move(u, 4);
		expectMarker(u, null); // Positive bbox dimensions cannot make missing data a hit.
	});

	it('keeps the focused marker bounds when a later series returns different bounds', async t => {
		const u = await sharedPlot(t, {
			focus: { prox: 30 },
			bbox: (u, si) => ({ left: si * 10, top: 10, width: 8, height: 8 }),
		});
		const pt = u.over.querySelector('.u-cursor-pt');
		move(u, 0, 20);
		assert.equal(pt.style.transform, 'translate(10px,10px)');
		move(u, 0, 60);
		assert.equal(pt.style.transform, 'translate(20px,10px)');
	});

	for (const bias of [-1, 1]) {
		it(`uses each facet’s Y scale for focus bias ${bias}`, async t => {
			const u = new uPlot({
				mode: 2, width: 200, height: 200, padding: [0, 0, 0, 0], axes: [{ show: false }, { show: false }],
				scales: { x: { time: false, range: [0, 1] }, y: { range: [0, 1] }, hi: { range: [0, 100] } },
				series: [{}, ...['y', 'hi'].map(scale => ({ facets: [{ scale: 'x' }, { scale }] }))],
				cursor: { points: { one: true }, focus: { prox: 100, bias }, dataIdx: () => 0 },
			}, [null, [[0.5], [0.75]], [[0.5], [49]]], document.body);
			t.after(() => u.destroy());
			await Promise.resolve();
			// The closer point at 49 is below the cursor on its own scale.
			u.setCursor({ left: 100, top: 100 });
			assert.equal(u.focus.idx, bias == 1 ? 1 : 2);
		});
	}

	it('keeps the shared marker and focus hook in sync at the proximity limit and on exit', async t => {
		const u = await sharedPlot(t, { focus: { prox: 20 } });
		const focused = [];
		u.hooks.setSeries = [(self, si) => focused.push(si)];

		move(u, 0, 40);
		assert.deepEqual(u.focus.dists, [Infinity, 20, 20]);
		expectMarker(u, 2, 1);
		move(u, 0, 100);
		assert.deepEqual(u.focus.dists, [Infinity, 80, 40]);
		expectMarker(u, null);
		move(u, 0, 20);
		u.setCursor({ left: -10, top: -10 });
		expectMarker(u, null);
		assert.deepEqual(focused, [2, null, 1, null]);
	});

	it('still follows focus distance, later-index ties, bias, and proximity when focus is enabled', async t => {
		const normal = await sharedPlot(t, { focus: { prox: 30 } });
		const biased = await sharedPlot(t, { focus: { prox: 30, bias: -1 } });
		for (const [y, bias, owner] of [[20, 0, 1], [40, 0, 2], [50, -1, 1], [100, 0, null], [60, 0, 2]]) {
			const u = bias == 0 ? normal : biased;
			move(u, 0, y);
			assert.equal(u.focus.idx, owner);
			expectMarker(u, owner, owner == 1 ? 0 : 1);
		}
	});
});

describe('series.points.bbox', () => {
	async function plotWithBounds(t, one, seriesBBox, chartBBox) {
		const u = await plot({ one, pxRatio: 1.5, bbox: chartBBox, cursorOpts: { focus: { prox: one ? 5 : -1 } } });
		t.after(() => u.destroy());
		u.addSeries({ stroke: 'blue', points: { bbox: seriesBBox } });
		u.setData([...data, [20, 35, 65, 15, 80]]);
		await Promise.resolve();
		return u;
	}

	function expectBounds(pt, { left, top, width, height }) {
		assert.ok(!pt.classList.contains('u-off'));
		assert.equal(pt.style.transform, `translate(${left}px,${top}px)`);
		assert.equal(pt.style.width, `${width}px`);
		assert.equal(pt.style.height, `${height}px`);
		assert.equal(pt.style.marginLeft, '0px');
		assert.equal(pt.style.marginTop, '0px');
	}

	function expectCentered(u, pt) {
		assertAligned(u, 1, 1);
		const size = u.series[1].points.size;
		assert.equal(pt.style.width, `${size}px`);
		assert.equal(pt.style.height, `${size}px`);
		assert.equal(pt.style.marginLeft, `${-size / 2}px`);
		assert.equal(pt.style.marginTop, `${-size / 2}px`);
	}

	it('switches one shared marker between series bounds, a centered point, and no winner', async t => {
		let box = { left: -1.25, top: 10.5, width: 7, height: 7 };
		const u = await plotWithBounds(t, true, () => box);
		const pts = u.over.querySelectorAll('.u-cursor-pt');
		assert.equal(pts.length, 1);
		const pt = pts[0];
		hover(u, 1, 2);
		expectBounds(pt, box);
		hover(u, 1, 1);
		expectCentered(u, pt); // Same size as the box; only the anchor changes.
		hover(u, 1, 2);
		expectBounds(pt, box);
		box = { ...box, top: box.top + 4 };
		hover(u, 1, 2);
		expectBounds(pt, box);

		u.setCursor({ left: u.cursor.left, top: 0 }); // Both series are outside focus proximity.
		assert.ok(pt.classList.contains('u-off'));
		u.setPxRatio(2);
		await Promise.resolve();
		assert.ok(pt.classList.contains('u-off'));
		hover(u, 1, 1);
		expectCentered(u, pt);
	});

	for (const chartBounds of [false, true]) {
		it(`updates independent markers at the same index with chart bbox=${chartBounds}`, async t => {
			let box = { left: 12.25, top: 23.5, width: 8.5, height: 12.75 };
			const fallback = { left: 32.5, top: 6.25, width: 18, height: 9 };
			const u = await plotWithBounds(t, false, (self, si) => {
				assert.equal(self, u);
				assert.equal(si, 2);
				return box;
			}, chartBounds ? (self, si) => {
				assert.equal(self, u);
				assert.equal(si, 1, 'only the series without an override uses the chart bbox');
				return fallback;
			} : undefined);
			const pts = u.over.querySelectorAll('.u-cursor-pt');
			assert.equal(pts.length, 2);
			for (const width of [8.5, 0, 16.25]) {
				box = { ...box, width };
				hover(u, 1, 2);
				if (chartBounds) expectBounds(pts[0], fallback);
				else expectCentered(u, pts[0]);
				if (width == 0) assert.ok(pts[1].classList.contains('u-off'), 'empty series bounds hide only this marker');
				else expectBounds(pts[1], box);
			}
		});
	}
});

describe('cursor point alignment', () => {
	it('refreshes the shared marker and distance on the next layout with cursor focus enabled', async t => {
		const u = await plot({ one: true });
		t.after(() => u.destroy());
		hover(u, 1);
		assert.equal(u.focus.dists[1], 0);
		u.setData([data[0], [0, undefined, undefined, 90, 100]], false);
		u.setPxRatio(1.5);
		await Promise.resolve();
		assert.equal(u.cursor.idxs[1], 0);
		assert.equal(u.focus.dists[1], Math.abs(u.valToPos(0, 'y') - u.cursor.top));
		assertAligned(u, 0);
	});

	for (const one of [false, true]) {
		for (const pxRatio of [1, 1.25, 1.5, 2, 3]) {
			it(`matches canvas centers with one=${one} at DPR ${pxRatio}`, async () => {
				for (const pxAlign of [0, 0.5, 1]) {
					for (const pointWidth of [0, 1, 1.5, 2]) {
						const u = await plot({ one, pxRatio, pxAlign, pointWidth });
						try {
							for (const idx of [1, 2, 3, 0, 4]) {
								hover(u, idx);
								assert.equal(u.cursor.idxs[1], idx);
								assertAligned(u, idx);
							}
						}
						finally { u.destroy(); }
					}
				}
			});
		}

		it(`reprojects stationary points after resize, axis sizing, and DPR changes with one=${one}`, async () => {
			let axisSize = 37;
			const u = await plot({ one, axisSize: () => axisSize });
			try {
				hover(u, 1);
				assertAligned(u, 1);
				for (const change of [
					() => u.setSize({ width: 311, height: 253 }),
					() => { axisSize = 63; u.redraw(false, true); },
					() => u.setPxRatio(1.25),
					() => u.setPxRatio(2),
				]) {
					change();
					// Requested dimensions/ratio must not affect a marker before commit.
					assertAligned(u, 1);
					await Promise.resolve();
					assert.equal(u.cursor.idxs[1], 1);
					assertAligned(u, 1);
					hover(u, 1);
					assertAligned(u, 1);
				}
			}
			finally { u.destroy(); }
		});

		it(`keeps points on plot edges visible after a resize with one=${one}`, async () => {
			// This size ratio puts the right (idx 4) and bottom (idx 0) edges slightly out of bounds due to floating-point error.
			for (const idx of [4, 0]) {
				const u = await plot({ one });
				try {
					hover(u, idx);
					u.setSize({ width: 207, height: 201 });
					await Promise.resolve();
					assertAligned(u, idx);
				}
				finally { u.destroy(); }
			}
		});

		it(`keeps missing values hidden and restores their markers with one=${one}`, async () => {
			const u = await plot({ one, pxRatio: 2 });
			try {
				hover(u, 1);
				const pt = u.over.querySelector('.u-cursor-pt');
				const missing = [data[0], data[1].slice()];
				missing[1][1] = null;
				u.setData(missing);
				await Promise.resolve();
				assert.ok(pt.classList.contains('u-off'));
				u.setSize({ width: 307, height: 251 });
				u.setPxRatio(1.25);
				await Promise.resolve();
				assert.ok(pt.classList.contains('u-off'));
				u.setData(data);
				await Promise.resolve();
				assertAligned(u, 1);
				u.setCursor({ left: -10, top: -10 });
				u.setPxRatio(2);
				await Promise.resolve();
				assert.ok(pt.classList.contains('u-off'));
				hover(u, 1);
				assertAligned(u, 1);
			}
			finally { u.destroy(); }
		});

		for (const custom of [false, true]) {
			it(`keeps a hidden cursor hidden on layout updates with one=${one}, custom bbox=${custom}, and no live legend`, async () => {
				const u = await plot({ one, legendLive: false, bbox: custom ? () => ({ left: 12, top: 23, width: 8, height: 12 }) : undefined });
				try {
					hover(u, 1);
					const pt = u.over.querySelector('.u-cursor-pt');
					assert.ok(!pt.classList.contains('u-off'));
					u.setCursor({ left: -10, top: -10 });
					assert.ok(pt.classList.contains('u-off'));
					u.setPxRatio(1.5);
					await Promise.resolve();
					assert.ok(pt.classList.contains('u-off'));
					u.setSize({ width: 311, height: 251 });
					await Promise.resolve();
					assert.ok(pt.classList.contains('u-off'));
					hover(u, 2);
					assert.ok(!pt.classList.contains('u-off'));
				}
				finally { u.destroy(); }
			});
		}

		it(`handles stale data indices during layout-only updates with one=${one}`, async () => {
			const u = await plot({ one, cursorOpts: { focus: { prox: -1 } } });
			try {
				const pt = u.over.querySelector('.u-cursor-pt');
				for (const replacement of [[], [[0], [0]], [data[0], [0, null, 50, 90, 100]]]) {
					hover(u, 1);
					assertAligned(u, 1);
					u.setData(replacement, false);
					u.setPxRatio(u.pxRatio == 1 ? 1.5 : 1);
					await Promise.resolve();
					assert.ok(pt.classList.contains('u-off'));
					u.setData(data);
					await Promise.resolve();
				}
			}
			finally { u.destroy(); }
		});

		it(`refreshes custom bounds without changing the selected index or legend with one=${one}`, async () => {
			let bounds = { left: 12, top: 23, width: 8, height: 12 };
			const u = await plot({ one, pxRatio: 1.5, bbox: () => bounds });
			try {
				hover(u, 1);
				let legendUpdates = 0;
				(u.hooks.setLegend ??= []).push(() => legendUpdates++);
				bounds = { left: 18.2, top: 31.4, width: 16.5, height: 24.75 };
				hover(u, 1);
				const pt = u.over.querySelector('.u-cursor-pt');
				assert.equal(u.cursor.idxs[1], 1);
				assert.equal(pt.style.transform, 'translate(18.2px,31.4px)');
				assert.equal(pt.style.width, '16.5px');
				assert.equal(pt.style.height, '24.75px');
				assert.equal(legendUpdates, 0, 'geometry changes do not require legend updates');
			}
			finally { u.destroy(); }
		});

		it(`keeps custom bounds uncentered across size changes with one=${one}`, async () => {
			let bounds = { left: 10, top: 20, width: 7, height: 7 };
			const u = await plot({ one, bbox: () => bounds });
			try {
				hover(u, 1);
				const style = u.over.querySelector('.u-cursor-pt').style;
				hover(u, 2);
				assert.equal(parseFloat(style.marginLeft), 0);
				assert.equal(parseFloat(style.marginTop), 0);

				for (const [width, height] of [[1, 23], [12, 3]]) {
					bounds = { ...bounds, width, height };
					hover(u, 2);
					assert.equal(style.width, `${width}px`);
					assert.equal(style.height, `${height}px`);
				}
			}
			finally { u.destroy(); }
		});

		it(`uses rectangle intersection for custom bbox visibility with one=${one}`, async () => {
			let bounds = { left: -0.03, top: -0.07, width: 8.5, height: 12.75 };
			const u = await plot({ one, pxRatio: 1.5, bbox: () => bounds });
			try {
				const pt = u.over.querySelector('.u-cursor-pt');
				const width = parseFloat(u.over.style.width);
				const height = parseFloat(u.over.style.height);
				for (const [name, left, top, w, h, visible] of [
					['overlaps left', -0.03, 23.4, 8.5, 12.75, true],
					['overlaps top', 12.3, -0.07, 8.5, 12.75, true],
					['overlaps top-left', -0.03, -0.07, 8.5, 12.75, true],
					['overlaps bottom-right', width - 0.03, height - 0.07, 8.5, 12.75, true],
					['outside left', -8.6, 23.4, 8.5, 12.75, false],
					['touches left', -8.5, 23.4, 8.5, 12.75, false],
					['outside top', 12.3, -12.8, 8.5, 12.75, false],
					['touches top', 12.3, -12.75, 8.5, 12.75, false],
					['outside right', width + 0.03, 23.4, 8.5, 12.75, false],
					['touches right', width, 23.4, 8.5, 12.75, false],
					['outside bottom', 12.3, height + 0.07, 8.5, 12.75, false],
					['touches bottom', 12.3, height, 8.5, 12.75, false],
					['empty width', 12.3, 23.4, 0, 12.75, false],
					['empty height', 12.3, 23.4, 8.5, 0, false],
					['empty box', 12.3, 23.4, 0, 0, false],
					['restored box', 12.3, 23.4, 8.5, 12.75, true],
				]) {
					bounds = { left, top, width: w, height: h };
					hover(u, 1);
					assert.equal(!pt.classList.contains('u-off'), visible, name);
					assert.equal(pt.style.transform, `translate(${left}px,${top}px)`, name);
					assert.equal(pt.style.width, `${w}px`, name);
					assert.equal(pt.style.height, `${h}px`, name);
				}

				bounds = { ...bounds, left: -0.03, top: -0.07 };
				hover(u, 1);
				assert.ok(!pt.classList.contains('u-off'));
				u.setCursor({ left: -10, top: 23.4 });
				assert.ok(pt.classList.contains('u-off'), 'negative cursor left still hides an intersecting bbox');
				hover(u, 1);
				assert.ok(!pt.classList.contains('u-off'));
				assert.equal(pt.style.transform, 'translate(-0.03px,-0.07px)');
			}
			finally { u.destroy(); }
		});

		it(`does not read custom bbox dimensions back from styles with one=${one}`, async () => {
			let bounds = { left: -0.03, top: -0.07, width: 8.5, height: 12.75 };
			const u = await plot({ one, pxRatio: 1.25, bbox: () => bounds });
			const pt = u.over.querySelector('.u-cursor-pt');
			const style = pt.style;
			const descriptor = Object.getOwnPropertyDescriptor(pt, 'style');
			Object.defineProperty(pt, 'style', { configurable: true, value: new Proxy(style, {
				get(target, key) {
					assert.ok(key != 'width' && key != 'height', `unexpected style.${String(key)} read`);
					return Reflect.get(target, key, target);
				},
				set: (target, key, value) => Reflect.set(target, key, value, target),
			}) });
			try {
				for (const [width, height, visible] of [[8.5, 12.75, true], [0, 12.75, false], [8.5, 0, false], [16.5, 24.75, true]]) {
					bounds = Object.freeze({ ...bounds, width, height });
					hover(u, 1);
					assert.equal(!pt.classList.contains('u-off'), visible);
					assert.equal(style.width, `${width}px`);
					assert.equal(style.height, `${height}px`);
				}
				for (const change of [
					() => u.setSize({ width: 311, height: 253 }),
					() => u.setPxRatio(1.5),
				]) {
					change();
					await Promise.resolve();
					assert.ok(!pt.classList.contains('u-off'));
					hover(u, 2);
					assert.equal(pt.style.transform, 'translate(-0.03px,-0.07px)');
				}
			}
			finally {
				if (descriptor) Object.defineProperty(pt, 'style', descriptor);
				else delete pt.style;
				u.destroy();
			}
		});

		it(`preserves custom bbox positioning with one=${one}`, async () => {
			const u = await plot({ one, pxRatio: 1.25, bbox: () => ({ left: 12.3, top: 23.4, width: 8.5, height: 12.75 }) });
			try {
				hover(u, 1);
				const pt = u.over.querySelector('.u-cursor-pt');
				for (const change of [
					() => {},
					() => u.setSize({ width: 311, height: 253 }),
					() => u.setPxRatio(1.5),
				]) {
					change();
					await Promise.resolve();
					hover(u, 2);
					assert.ok(!pt.classList.contains('u-off'));
					assert.equal(pt.style.transform, 'translate(12.3px,23.4px)');
					assert.equal(pt.style.marginLeft, '0px');
					assert.equal(pt.style.marginTop, '0px');
					assert.equal(pt.style.width, '8.5px');
					assert.equal(pt.style.height, '12.75px');
				}
			}
			finally { u.destroy(); }
		});
	}

	for (const mode of [1, 2]) {
		for (const dir of [1, -1]) {
			it(`aligns rotated axes with mode=${mode} and dir=${dir}`, async () => {
				const u = await plot({ mode, dir, ori: 1, pxRatio: 1.25 });
				try {
					for (const idx of [0, 1, 3, 4]) {
						hover(u, idx);
						assertAligned(u, idx);
					}
				}
				finally { u.destroy(); }
			});
		}
	}

	it('uses the selected series snapping and stroke offset for a shared hover marker', async () => {
		const u = await plot({ one: true, pxRatio: 1.25 });
		try {
			u.addSeries({ stroke: 'blue', pxAlign: 0.5, points: { show: true, size: 9, width: 2.5 } });
			u.setData([...data, [20, 35, 65, 15, 80]]);
			await Promise.resolve();
			for (const si of [1, 2, 1]) {
				hover(u, 1, si);
				assert.equal(u.focus.idx, si);
				assertAligned(u, 1, si);
				await Promise.resolve();
				u.setPxRatio(u.pxRatio == 1.25 ? 2 : 1.25);
				await Promise.resolve();
				assertAligned(u, 1, si);
			}
		}
		finally { u.destroy(); }
	});

	it('does not reveal hidden points during layout or DPR changes', async () => {
		const u = await plot();
		try {
			hover(u, 1);
			u.setSeries(1, { show: false });
			await Promise.resolve();
			u.setSize({ width: 301, height: 211 });
			u.setPxRatio(1.5);
			await Promise.resolve();
			assert.ok(u.over.querySelector('.u-cursor-pt').classList.contains('u-off'));
		}
		finally { u.destroy(); }
	});
});
