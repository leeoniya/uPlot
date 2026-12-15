import { h } from './h.js';
import { on, off } from './dom.js';
import { DETAIL, LEGEND, LEGEND_LIVE, LEGEND_INLINE, LEGEND_TABLE, LEGEND_SERIES, LEGEND_MARKER, LEGEND_LABEL, LEGEND_VALUE, LEGEND_SIDES, OFF, FOCUS } from './domClasses.js';
import { mouseenter, mouseleave, LEGEND_DISP } from './strings.js';

function textValue(value) {
	return value == null || value === false ? '' : String(value);
}

function setText(node, text) {
	// Keep the text node when clearing a value so hover transitions can reuse it.
	if (node.firstChild != null)
		node.firstChild.nodeValue = text;
	else
		node.textContent = text;
}

function createValueCells(keys, timeHeader = false) {
	const nodes = keys.map(() => timeHeader ? h('th', {colSpan: 2}) : h('td', {className: LEGEND_VALUE}));
	const previous = Array(keys.length).fill('');

	return {
		nodes,
		update(values) {
			for (let i = 0; i < keys.length; i++) {
				const text = textValue(values == null ? LEGEND_DISP : values[keys[i]]);
				if (text !== previous[i]) {
					setText(nodes[i], text);
					previous[i] = text;
				}
			}
		},
	};
}

// The adapter owns Y row order, table placement, legend.mount, and removal.
// Rows prepare their metadata on creation and own only their contents.
export function createLegendTemplate(self, opts, keys, markersShow, multi = opts.multi) {
	const {legend, cursorFocus, bind, emit, interactive = true} = opts;
	let inline, tableClasses;
	const baseClass = opts.tooltip ? 'u-tooltip' : LEGEND + ' ' + LEGEND_SIDES[opts.side ?? legend.side ?? 2];
	const rowMeta = new WeakMap();
	const body = h('tbody');
	const node = h('table', {className: DETAIL + ' ' + baseClass}, body);
	let head, timeCells, xRow;

	function setColumns(nextKeys, nextMulti) {
		keys = nextKeys;
		multi = nextMulti;
		inline = legend.mode == null ? !multi : legend.mode == 'inline';
		const transpose = !inline && legend.transpose;
		head?.remove();
		xRow?.destroy();
		xRow?.node.remove();

		// X stays in the header or ahead of the sortable Y rows until the columns change.
		const showX = !multi && legend.live && opts.mode != 2;
		timeCells = showX && (opts.tooltip || transpose) && !inline && self.scales[opts.series[0].scale].time ? createValueCells(keys, true) : null;
		xRow = showX && !timeCells ? createRow(0) : null;
		if (xRow)
			body.appendChild(xRow.node);
		head = timeCells ? h('thead', null, h('tr', null, timeCells.nodes)) : multi ? h('thead', null,
			h('tr', null,
				h('th'),
				keys.map(key => h('th', {className: LEGEND_LABEL}, key)),
			),
		) : null;
		if (head)
			node.insertBefore(head, body);
		// Subgrids share field heights; series order and column placement follow the DOM.
		node.style.gridTemplateRows = transpose ? `repeat(${keys.length + 1 + (timeCells != null)}, auto)` : '';

		// Only replace layout classes. A mount callback can add its own classes.
		if (tableClasses)
			node.classList.remove(...tableClasses);
		tableClasses = [inline ? LEGEND_INLINE : LEGEND_TABLE];
		if (inline && (legend.live || keys.length > 0))
			tableClasses.push(LEGEND_LIVE);
		if (transpose) {
			tableClasses.push('u-transpose');
			if (timeCells)
				tableClasses.push('u-time');
		}
		node.classList.add(...tableClasses);
	}

	setColumns(keys, multi);
	let values = [];
	let focused = null;

	function bindEvent(el, type, series, onlyTarget) {
		const bindType = type == 'focus' ? mouseenter : type == 'leave' ? mouseleave : type;
		const listener = bind[bindType](self, el, e => emit(type, series, e), onlyTarget);
		if (listener)
			on(bindType, el, listener);
		return listener;
	}

	let leave = interactive && cursorFocus ? bindEvent(node, 'leave', null, true) : null;

	function prepare(series, index) {
		let state = rowMeta.get(series);
		if (state == null) {
			const markers = legend.markers;
			let border = null, background = null, color = null;
			if (index > 0) {
				if (markersShow) {
					const width = markers.width(self, index);
					if (width)
						border = width + 'px ' + markers.dash(self, index) + ' ' + markers.stroke(self, index);
					background = markers.fill(self, index);
				}
				else
					color = series.width > 0 ? markers.stroke(self, index) : markers.fill(self, index);
			}
			const label = series.label;
			state = { label: label?.nodeType === 1 ? (interactive ? label : label.cloneNode(true)) : textValue(label), border, background, color };
			rowMeta.set(series, state);
		}
		return state;
	}

	function createRow(index) {
		const series = opts.series[index];
		const state = prepare(series, index);
		const cells = createValueCells(keys);
		const spanTime = !inline && !multi && index == 0 && self.scales[series.scale].time;
		if (spanTime)
			cells.nodes[0].colSpan = 2;
		let header, label;
		const row = h('tr', null,
			!spanTime && (header = h('th', null,
				markersShow && h('div', {
					className: LEGEND_MARKER,
					style: {border: state.border, background: state.background},
				}),
				label = h('div', {className: LEGEND_LABEL, style: {color: state.color}},
					state.label,
				),
			)),
			cells.nodes,
		);
		let click, focus;
		if (interactive && index > 0) {
			click = bindEvent(header, 'click', series, false);
			if (cursorFocus)
				focus = bindEvent(header, 'focus', series, false);
		}
		let className;

		return {
			node: row,
			update(index) {
				const nextClass = LEGEND_SERIES + (series.class ? ' ' + series.class : '') + (series.show ? '' : ' ' + OFF) + (index > 0 && series == focused ? ' ' + FOCUS : '');
				if (nextClass !== className) {
					row.className = className = nextClass;
				}

				cells.update(values[index]);
			},
			destroy() {
				if (click)
					off('click', header, click);
				if (focus)
					off(mouseenter, header, focus);
				// Keep the supplied label, not its discarded row and value cells.
				if (label && state.label.parentNode === label)
					label.removeChild(state.label);
			},
		};
	}

	return {
		node,
		body,
		createRow,
		setColumns,
		update(data, focusedSeries) {
			values = data;
			focused = focusedSeries;
			timeCells?.update(data[0]);
			xRow?.update(0);
		},
		destroy() {
			xRow?.destroy();
			if (leave)
				off(mouseleave, node, leave);
			leave = null;
		},
	};
}
