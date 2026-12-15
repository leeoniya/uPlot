import {
	change,
	dppxchange,
} from './strings.js';

export const domEnv = typeof window != 'undefined';

export const doc = domEnv ? document  : null;
export const win = domEnv ? window    : null;

export let pxRatio;

//export const canHover = domEnv && !win.matchMedia('(hover: none)').matches;

let query;

function setPxRatio() {
	let _pxRatio = devicePixelRatio;

	// during print preview, Chrome fires off these dppx queries even without changes
	if (pxRatio != _pxRatio) {
		pxRatio = _pxRatio;

		query && off(change, query, setPxRatio);
		query = matchMedia(`(min-resolution: ${pxRatio - 0.001}dppx) and (max-resolution: ${pxRatio + 0.001}dppx)`);
		on(change, query, setPxRatio);

		win.dispatchEvent(new CustomEvent(dppxchange));
	}
}

export function addClass(el, c) {
	if (c != null) {
		let cl = el.classList;
		!cl.contains(c) && cl.add(c);
	}
}

export function remClass(el, c) {
	let cl = el.classList;
	cl.contains(c) && cl.remove(c);
}

export function setStylePx(el, name, value) {
	el.style[name] = value + "px";
}

export function placeTag(tag, cls, targ, refEl) {
	let el = doc.createElement(tag);

	if (cls != null)
		addClass(el, cls);

	targ?.insertBefore(el, refEl);

	return el;
}

export function placeDiv(cls, targ) {
	return placeTag("div", cls, targ);
}

export function sizeCursorPoint(el, w, h = w, centered = true) {
	setStylePx(el, 'width', w);
	setStylePx(el, 'height', h);
	let margin = centered ? -w/2 + 'px' : 0;
	el.style.marginLeft = margin;
	el.style.marginTop = margin;
}

export function styleCursorPoint(pt, size, fill, stroke) {
	let {box, el} = pt;
	let centered = box == null;
	let w = centered ? size : box.width;
	let h = centered ? size : box.height;

	if (pt.w !== w || pt.h !== h || pt.centered !== centered) {
		pt.w = w;
		pt.h = h;
		pt.centered = centered;
		sizeCursorPoint(el, w, h, centered);
	}

	if (pt.fill !== fill) el.style.background = pt.fill = fill;
	if (pt.stroke !== stroke) el.style.borderColor = pt.stroke = stroke;
}

const evOpts = {passive: true};
const evOpts2 = {...evOpts, capture: true};

export function on(ev, el, cb, capt) {
	el.addEventListener(ev, cb, capt ? evOpts2 : evOpts);
}

export function off(ev, el, cb, capt) {
	el.removeEventListener(ev, cb, capt ? evOpts2 : evOpts);
}

domEnv && setPxRatio();