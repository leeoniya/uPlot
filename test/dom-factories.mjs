import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import { Window } from 'happy-dom';
import uPlot from '../src/uPlot.js';

const data = [[0, 1], [1, 2]];

describe('DOM factories and mounting', () => {
	const plots = [];

	function plot(options = {}, target = document.body) {
		return new uPlot({
			width: 300, height: 200, pxRatio: 1,
			axes: [{ show: false }, { show: false }],
			legend: { show: false },
			scales: { x: { time: false } },
			series: [{}, { stroke: 'blue', class: 'custom-series' }],
			plugins: [{ opts: self => { plots.push(self); } }],
			...options,
		}, data, target);
	}

	afterEach(() => {
		for (const u of plots)
			u.destroy?.();
		plots.length = 0;
	});

	it('creates default cursor points and mounts before init', () => {
		let initialized = 0;
		const u = plot({ hooks: { init: [self => {
			initialized++;
			assert.equal(self.root.parentNode, document.body);
		}] } });
		assert.equal(initialized, 1);
		assert.equal(u.over.querySelectorAll('.u-cursor-pt').length, 1);
	});

	for (const show of [false, true]) {
		it(`leaves cursor.points.show=${show} unwrapped and creates no points`, () => {
			const u = plot({ cursor: { points: { show } } });
			assert.equal(u.cursor.points.show, show);
			u.addSeries({ stroke: 'red' });
			u.setData([...data, [2, 3]]);
			assert.equal(u.over.querySelectorAll('.u-cursor-pt').length, 0);
		});
	}

	for (const value of [null, undefined]) {
		it(`accepts a cursor-point factory returning ${value}`, () => {
			const u = plot({ cursor: { points: { show: () => value } } });
			assert.equal(u.over.querySelectorAll('.u-cursor-pt').length, 0);
		});
	}

	it('calls cursor-point factories for construction and addSeries, not cursor updates or redraws', async () => {
		const calls = [];
		const show = (self, si) => {
			const point = document.createElement('div');
			calls.push({ self, si, point });
			return point;
		};
		const u = plot({ cursor: { points: { show } } });
		assert.equal(u.cursor.points.show, show);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].self, u);
		assert.equal(calls[0].si, 1);
		assert.equal(calls[0].point.parentNode, u.over);
		assert.ok(calls[0].point.classList.contains('custom-series'));
		await Promise.resolve();
		u.setCursor({ left: 20, top: 30 });
		u.redraw();
		await Promise.resolve();
		assert.equal(calls.length, 1);
		u.addSeries({ stroke: 'red' });
		u.setData([...data, [2, 3]]);
		await Promise.resolve();
		assert.equal(calls.length, 2);
		assert.equal(calls[1].si, 2);
		assert.equal(calls[1].point.parentNode, u.over);
	});

	it('accepts mount targets and cursor points without matching the global HTMLElement constructor', () => {
		const point = document.createElement('div');
		const original = globalThis.HTMLElement;
		// Happy DOM shares HTMLElement across windows; simulate the constructor mismatch.
		globalThis.HTMLElement = class HTMLElement {};
		try {
			assert.equal(document.body instanceof HTMLElement, false);
			assert.equal(point instanceof HTMLElement, false);
			const u = plot({ cursor: { points: { show: () => point } } });
			assert.equal(u.root.parentNode, document.body);
			assert.equal(u.over.querySelector('.u-cursor-pt'), point);
		}
		finally {
			globalThis.HTMLElement = original;
		}
	});

	it('lets a mounting callback defer init until after attachment', () => {
		let finish, initialized = 0, mounted = 0;
		const u = plot({ hooks: { init: [self => {
			initialized++;
			assert.equal(self.root.parentNode, document.body);
		}] } }, (self, init) => {
			mounted++;
			assert.equal(self.root.parentNode, null);
			finish = () => {
				document.body.appendChild(self.root);
				init();
			};
		});
		assert.equal(mounted, 1);
		assert.equal(initialized, 0);
		finish();
		assert.equal(initialized, 1);
		assert.equal(u.root.parentNode, document.body);
	});

	describe('mounting in a second document', () => {
		let popup;
		before(() => {
			popup = new Window();
			Object.defineProperty(popup, 'devicePixelRatio', { value: 2 });
		});
		after(() => popup.happyDOM.close());

		it('keeps the constructor DPR until manually refreshed from the mount window', async () => {
			const host = popup.document.body;
			const auto = plot({ pxRatio: undefined }, host);
			const explicit = plot({ pxRatio: 3 }, host);
			await Promise.resolve();
			assert.equal(auto.root.parentNode, host);
			function check(u, ratio) {
				assert.equal(u.pxRatio, ratio);
				assert.equal(u.root.querySelector('canvas').width, u.width * ratio);
			}
			check(auto, uPlot.pxRatio);
			check(explicit, 3);
			window.dispatchEvent(new Event('dppxchange'));
			await Promise.resolve();
			check(auto, uPlot.pxRatio);
			check(explicit, 3);
			explicit.setPxRatio();
			await Promise.resolve();
			check(explicit, 2);
		});

		it('preserves a pre-init DPR override and tracks drags in the adopted document', async () => {
			let init;
			const u = plot({ pxRatio: undefined }, (_, finish) => { init = finish; });
			u.setPxRatio(uPlot.pxRatio);
			popup.document.body.appendChild(u.root);
			init();
			await Promise.resolve();
			assert.equal(u.pxRatio, uPlot.pxRatio);

			u.over.dispatchEvent(new popup.MouseEvent('mousedown', { button: 0, clientX: 20 }));
			const move = { buttons: 1, clientX: 80, movementX: 60 };
			document.dispatchEvent(new MouseEvent('mousemove', move));
			assert.equal(u.select.width, 0);
			popup.document.dispatchEvent(new popup.MouseEvent('mousemove', move));
			assert.equal(u.select.width, 60);
			popup.document.dispatchEvent(new popup.MouseEvent('mouseup', { button: 0, clientX: 80 }));
			assert.equal(u.select.width, 0, 'release applies the drag zoom');
		});

		it('refreshes an active tooltip only in the owning window and stops on destroy', async t => {
			const u = plot({ tooltip: { show: true } }, popup.document.body);
			await Promise.resolve();
			const reads = t.mock.method(u.over, 'getBoundingClientRect').mock;
			popup.dispatchEvent(new popup.Event('resize'));
			assert.equal(reads.callCount(), 0);
			u.setCursor({ left: 20, top: 30 });
			reads.resetCalls();
			window.dispatchEvent(new Event('resize'));
			assert.equal(reads.callCount(), 0);
			popup.document.body.dispatchEvent(new popup.Event('scroll'));
			assert.equal(reads.callCount(), 1);
			u.destroy();
			popup.dispatchEvent(new popup.Event('resize'));
			assert.equal(reads.callCount(), 1);
		});

		it('invalidates only the owning window’s rect on scroll and resize', async () => {
			const local = plot();
			const remote = plot({}, popup.document.body);
			await Promise.resolve();
			for (const [win, own, other] of [[window, local, remote], [popup, remote, local]]) {
				for (const type of ['scroll', 'resize']) {
					const ownRect = own.rect, otherRect = other.rect;
					const target = type === 'scroll' ? win.document.body : win;
					target.dispatchEvent(new win.Event(type));
					assert.notEqual(own.rect, ownRect, type);
					assert.equal(other.rect, otherRect, type);
				}
			}
		});
	});

	it('initializes without a mount target', () => {
		let initialized = 0;
		const u = plot({ hooks: { init: [() => initialized++] } }, null);
		assert.equal(initialized, 1);
		assert.equal(u.root.parentNode, null);
	});
});
