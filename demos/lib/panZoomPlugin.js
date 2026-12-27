const modifiers = {shift: 1, alt: 2, ctrl: 4, meta: 8};
const modMask = e => (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.ctrlKey ? 4 : 0) | (e.metaKey ? 8 : 0);
const valid = (min, max) => Number.isFinite(min) && Number.isFinite(max) && min < max;
const clip = p => Math.max(0, Math.min(1, p));
const hiddenCursor = {left: -10, top: -10};

export function panZoomPlugin({plotDrag, plotWheel = [], axisDrag = [], axisWheel = [], axisDblClick = [], keys = [], onChange} = {}) {

	const cleanups = new WeakMap();

	function ready(u) {
		const {over} = u;
		if (over == null) return;
		const win = over.ownerDocument.defaultView;
		const controller = new win.AbortController();
		const listen = {signal: controller.signal};

		const states = new Map();
		const queue = [];
		const ranges = Object.create(null);
		let frame = null, gesture, wheelRect, selecting = false;
		let drag = null, capture, pointerId, buttonMask, x0, y0, x1, y1;
		let turn = 0, renders = 0;

		function compile(rules, kind, axisKey) {
			const compiled = [];
			for (const r of rules) {
				const targets = [];
				for (const key of r.scales) {
					const sc = u.scales[key];
					if (sc == null || sc.from != null || (axisKey != null && axisKey !== key)) continue;
					let s = states.get(key);
					if (s == null) {
						s = {key, sc, vertical: sc.ori === 1, linear: sc.distr <= 2, initialMin: sc.min, initialMax: sc.max, result: [0, 0]};
						states.set(key, s);
					}
					if (!targets.includes(s)) targets.push(s);
					if (r.bounds === 'initial') s.bounded = true;
				}
				if (targets.length === 0) continue;
				const zoom = r.action === 'zoom';
				const factor = r.factor ?? (zoom && (kind === 'plotWheel' || kind === 'axisWheel' || kind === 'keys') ? .8 : 1);
				const anchor = r.anchor ?? (kind === 'keys' ? 'center' : 'cursor');
				const grab = r.zoomMode === 'grab';
				compiled.push({targets, kind, zoom, grab, factor, when: r.when, delta: r.delta, bounded: r.bounds === 'initial', step: r.step ?? .1,
					anchor: anchor === 'cursor' ? -1 : anchor === 'min' ? 0 : anchor === 'max' ? 1 : .5,
					mod: modifiers[r.mod] ?? 0, input: kind === 'keys' ? r.key : r.button ?? (kind === 'plotDrag' ? 1 : 0)});
			}
			return compiled;
		}

		// Work in fractions of the starting visual span. Only the commit needs data coordinates.
		function snapshot(s, rect) {
			const {sc} = s;
			const dim = s.vertical ? rect.height : rect.width;
			// A new gesture can flush a wheel frame before uPlot renders its requested ranges.
			const written = s.written === turn;
			s.min = written ? s.result[0] : sc.min;
			s.max = written ? s.result[1] : sc.max;
			if (!(dim > 0) || !valid(s.min, s.max)) return false;
			s.lo = 0;
			s.hi = 1;
			s.perPx = (s.vertical ? -sc.dir : sc.dir) / dim;
			if (s.bounded) {
				if (!valid(s.initialMin, s.initialMax)) { s.initialMin = s.min; s.initialMax = s.max; }
				if (s.linear) {
					s.limitLo = (s.initialMin - s.min) / (s.max - s.min);
					s.limitHi = (s.initialMax - s.min) / (s.max - s.min);
				}
				else {
					const p = u.valToPos(s.min, s.key), span = u.valToPos(s.max, s.key) - p;
					s.limitLo = (u.valToPos(s.initialMin, s.key) - p) / span;
					s.limitHi = (u.valToPos(s.initialMax, s.key) - p) / span;
				}
			}
			return true;
		}

		function cursorAnchor(s, px) {
			return clip((s.perPx < 0 ? 1 : 0) + px * s.perPx);
		}

		function stage(rule, s, lo, hi) {
			if (!valid(lo, hi)) return;
			if (rule.bounded) {
				const span = hi - lo;
				lo = Math.max(s.limitLo, Math.min(lo, s.limitHi - span));
				hi = Math.min(s.limitHi, lo + span);
			}
			s.lo = lo;
			s.hi = hi;
			if (!s.pending) { s.pending = true; queue.push(s); }
		}

		function clearHover() {
			const {cursor} = u;
			if (cursor.show && !cursor._lock && (cursor.left >= 0 || cursor.top >= 0))
				u.setCursor(hiddenCursor, true, true);
		}

		function rendered() { if (--renders === 0) turn++; }

		function commit() {
			if (drag != null) {
				for (let i = 0; i < drag.targets.length; i++) {
					const s = drag.targets[i];
					if (!s.active) continue;
					const delta = s.vertical ? y1 - y0 : x1 - x0;
					let shift;
					if (drag.grab) {
						// The span varies inversely with pointer distance. Stop one pixel short of crossing the anchor.
						const dist = Math.max(1, s.grabDist + delta * s.grabDir);
						shift = Math.min(s.maxGrowth, s.grabDist / dist - 1);
					}
					else {
						shift = -delta * s.perPx * drag.factor;
						// A fast drag past zero span stops at one starting CSS pixel, independent of frame rate.
						if (drag.zoom) shift = Math.max(shift, Math.min(1, Math.abs(s.perPx)) - 1);
					}
					const lo = drag.zoom ? -s.anchor * shift : shift;
					stage(drag, s, lo, drag.zoom ? 1 + (1 - s.anchor) * shift : 1 + shift);
				}
			}
			let changed = false, n = 0;
			for (let i = 0; i < queue.length; i++) {
				const s = queue[i];
				s.pending = false;
				let min, max;
				if (s.linear) {
					const span = s.max - s.min;
					min = s.min + s.lo * span;
					max = s.max + (s.hi - 1) * span;
				}
				else {
					// Project the original endpoints on the current scale, including after an earlier drag frame.
					const p = u.valToPos(s.min, s.key), span = u.valToPos(s.max, s.key) - p;
					min = s.lo === 0 ? s.min : u.posToVal(p + s.lo * span, s.key);
					max = s.hi === 1 ? s.max : u.posToVal(p + s.hi * span, s.key);
				}
				if (!valid(min, max)) continue;
				const different = s.written === turn ? min !== s.result[0] || max !== s.result[1] : min !== s.sc.min || max !== s.sc.max;
				// Reapplying an unchanged X would auto-range this chart and any synchronized peers.
				if (!different && s.key === xKey) continue;
				s.result[0] = min;
				s.result[1] = max;
				queue[n++] = s;
				changed ||= different;
			}

			if (changed) {
				// Include unchanged targeted axes: an X request alone would auto-range Y.
				for (let i = 0; i < n; i++) {
					const s = queue[i];
					s.written = turn;
					u.setRange(s.key, s.result[0], s.result[1]);
					if (onChange) ranges[s.key] = s.result;
				}
				if (onChange) {
					onChange(u, ranges, gesture);
					for (let i = 0; i < n; i++) delete ranges[queue[i].key];
				}
				renders++;
				queueMicrotask(rendered);
			}
			queue.length = 0;
		}

		function paint() { frame = null; commit(); }
		function schedule() { if (frame == null) frame = win.requestAnimationFrame(paint); }
		function cancel() { if (frame != null) win.cancelAnimationFrame(frame); frame = null; }
		function flush() { if (frame != null) { cancel(); commit(); } }

		function move(e) {
			if (e.pointerId !== pointerId) return;
			x1 = e.clientX; y1 = e.clientY;
			if (e.buttons & buttonMask) schedule();
			else { cancel(); commit(); release(); } // Another button can keep the pointer down.
		}
		function release() {
			if (drag == null) return;

			drag = null;
			capture.removeEventListener('pointermove', move);
			capture.removeEventListener('pointerup', end);
			capture.removeEventListener('pointercancel', end);
			capture.removeEventListener('lostpointercapture', end);
			if (capture.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
			capture = null;
		}
		function end(e) {
			if (e.pointerId !== pointerId) return;
			cancel();
			if (e.type === 'pointerup') { x1 = e.clientX; y1 = e.clientY; commit(); }
			release();
		}

		function bindDrag(el, rules) {
			if (!rules.length) return;
			el.addEventListener('pointerdown', e => {
				if (drag != null || e.pointerType !== 'mouse' || e.target !== el || e.defaultPrevented) return;
				flush();
				const mod = modMask(e);
				let rect;
				for (const r of rules) {
					if (r.mod !== mod || r.input !== e.button) continue;
					let active = false;
					for (const s of r.targets) {
						s.active = (!r.when || r.when(u, s.key)) && snapshot(s, rect ??= u.cursor.show ? u.rect : over.getBoundingClientRect());
						if (s.active) {
							const px = s.vertical ? e.clientY - rect.top : e.clientX - rect.left;
							s.anchor = r.anchor === -1 ? cursorAnchor(s, px) : r.anchor;
							if (r.grab) {
								const a = s.anchor;
								const offset = px - (s.perPx < 0 ? 1 - a : a) * (s.vertical ? rect.height : rect.width);
								s.grabDir = Math.sign(offset);
								s.grabDist = Math.abs(offset);
								if (s.grabDist < 1) { s.active = false; continue; }
								// Limit growth before stage() clamps the endpoints, so the anchor does not slide at a bound.
								s.maxGrowth = r.bounded && s.limitLo <= 0 && s.limitHi >= 1 ? Math.min(
									a === 0 ? Infinity : -s.limitLo / a, a === 1 ? Infinity : (s.limitHi - 1) / (1 - a)
								) : Infinity;
							}
							active = true;
						}
					}
					if (!active) continue;
					e.preventDefault(); // No compatibility mousedown for a claimed gesture.
					if (keys.length) over.focus({preventScroll: true});
					drag = r; gesture = r.kind; capture = el; pointerId = e.pointerId;
					buttonMask = e.button === 1 ? 4 : e.button === 2 ? 2 : 1 << e.button;
					x0 = x1 = e.clientX; y0 = y1 = e.clientY;
					el.setPointerCapture(pointerId);
					el.addEventListener('pointermove', move);
					el.addEventListener('pointerup', end);
					el.addEventListener('pointercancel', end);
					el.addEventListener('lostpointercapture', end);
					clearHover();
					return;
				}
			}, listen);
		}

		const xKey = u.mode === 2 ? u.series[1]?.facets[0].scale : u.series[0].scale;
		let hasWheel = false;
		bindDrag(over, compile(plotDrag ?? [{scales: [xKey], action: 'pan'}], 'plotDrag'));
		bindWheel(over, compile(plotWheel, 'plotWheel'));
		for (const axis of u.axes) {
			// Some axes have no DOM rectangle, so DOM order is not axis order.
			const el = axis._el;
			if (el == null) continue;
			bindDrag(el, compile(axisDrag, 'axisDrag', axis.scale));
			if (axisWheel.length) bindWheel(el, compile(axisWheel, 'axisWheel', axis.scale), axis);
			const action = axisDblClick.find(r => r.scales.includes(axis.scale))?.action;
			if (action) el.addEventListener('dblclick', e => {
				if (!axis._show || e.target !== el || e.button !== 0 || modMask(e) || e.defaultPrevented) return;
				e.preventDefault();
				flush();
				release(); // No later pointerup can overwrite the action's range.
				if (renders) queueMicrotask(() => { if (!controller.signal.aborted) action(u, axis.scale); });
				else if (!controller.signal.aborted) action(u, axis.scale);
			}, listen);
		}

		function discrete(r, rect, wheelEvent, delta, unit) {
			let growthFactor, anchor, x, y;
			if (r.zoom) {
				growthFactor = (delta > 0 ? 1 / r.factor : r.factor) - 1;
				anchor = r.anchor;
				if (anchor === -1) {
					if (wheelEvent) {
						x = wheelEvent.clientX - rect.left;
						y = wheelEvent.clientY - rect.top;
					}
					else {
						({left: x, top: y} = u.cursor);
						if (!(x >= 0 && x <= rect.width && y >= 0 && y <= rect.height)) anchor = .5;
					}
				}
			}
			let handled = false;
			for (let i = 0; i < r.targets.length; i++) {
				const s = r.targets[i];
				if (!s.pending && !snapshot(s, rect)) continue;
				const span = s.hi - s.lo;
				if (r.zoom) {
					const a = anchor === -1 ? cursorAnchor(s, s.vertical ? y : x) : anchor;
					const growth = span * growthFactor;
					stage(r, s, s.lo - a * growth, s.hi + (1 - a) * growth);
				}
				else {
					let step;
					if (wheelEvent) {
						const px = unit === 2 ? (s.vertical ? rect.height : rect.width) : unit === 1 ? 16 : 1;
						step = delta * px * s.perPx * r.factor;
					}
					else step = r.step;
					const shift = span * step;
					stage(r, s, s.lo + shift, s.hi + shift);
				}
				handled = true;
			}
			return handled;
		}

		function bindWheel(el, rules, axis) {
			if (!rules.length) return;
			hasWheel = true;
			const wheels = [];
			for (const r of rules) {
				const pair = wheels[r.mod] ??= {};
				if (r.delta == null || r.delta === 'x') pair.x ??= r;
				if (r.delta == null || r.delta === 'y') pair.y ??= r;
			}
			el.addEventListener('wheel', e => {
				if (drag != null || selecting || e.defaultPrevented) return;
				if (axis && (!axis._show || e.target !== el)) return;
				const pair = wheels[modMask(e)];
				if (!pair) return;
				const unit = e.deltaMode, dx = e.deltaX, dy = e.deltaY;
				let rule, delta;
				if (Math.abs(dx) > Math.abs(dy)) { rule = pair.x; delta = dx; }
				else                             { rule = pair.y; delta = dy; }
				if (!rule || !delta) return;
				if (gesture !== rule.kind) flush();
				if (frame == null) wheelRect = u.cursor.show ? u.rect : over.getBoundingClientRect();
				if (discrete(rule, wheelRect, e, delta, unit)) {
					e.preventDefault(); gesture = rule.kind; schedule();
					clearHover();
				}
			}, {passive: false, signal: controller.signal});
		}

		const bindings = compile(keys, 'keys');
		function stopSelection() {
			selecting = false;
			over.ownerDocument.removeEventListener('mouseup', stopSelection);
			win.removeEventListener('blur', stopSelection);
		}
		if ((hasWheel || bindings.length) && u.cursor.show && (u.cursor.drag.x || u.cursor.drag.y)) {
			// Do not change the viewport underneath a native selection. A claimed pointerdown emits no mousedown.
			over.addEventListener('mousedown', e => {
				if (e.button !== 0 || e.target !== over || drag != null) return;
				flush();
				selecting = true;
				over.ownerDocument.addEventListener('mouseup', stopSelection);
				win.addEventListener('blur', stopSelection);
			}, listen);
		}


		if (bindings.length) {
			if (!over.hasAttribute('tabindex')) over.tabIndex = 0;
			over.addEventListener('keydown', e => {
				if (drag != null || selecting || e.target !== over || e.defaultPrevented || e.isComposing) return;
				const mod = modMask(e);
				let rule;
				for (const r of bindings) {
					if (r.input !== e.key) continue;
					if (r.mod === mod) { rule = r; break; }
					// Shift can produce the printable key itself, e.g. '+'. An exact binding wins.
					if (mod === 1 && r.mod === 0 && e.key.length === 1) rule ??= r;
				}
				if (!rule) return;
				flush();
				if (discrete(rule, u.rect)) {
					e.preventDefault(); gesture = 'keys'; commit();
				}
			}, listen);
		}

		cleanups.set(u, () => { cancel(); release(); stopSelection(); controller.abort(); });
	}

	function destroy(u) {
		cleanups.get(u)?.();
		cleanups.delete(u);
	}

	return {hooks: {ready, destroy}};
}
