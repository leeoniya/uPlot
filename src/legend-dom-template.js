import { FEAT_TOOLTIP } from './feats.js';
import { on, off, placeTag, placeDiv } from './dom.js';
import { DETAIL, LEGEND, LEGEND_LIVE, LEGEND_INLINE, LEGEND_TABLE, LEGEND_SERIES, LEGEND_MARKER, LEGEND_LABEL, LEGEND_VALUE, LEGEND_SIDES, OFF, FOCUS } from './domClasses.js';
import { mouseenter, mouseleave, LEGEND_DISP } from './strings.js';

function textValue(value) {
	return value == null || value === false ? '' : String(value);
}

function setText(node, text) {
	// Keep the text node when clearing a value so hover transitions can reuse it.
	const child = node.firstChild;
	if (child != null)
		child.nodeValue = text;
	else
		node.textContent = text;
}

function createValueCells(row, keys, timeHeader = false) {
	const nodes = keys.map(() => {
		if (!timeHeader)
			return placeTag('td', LEGEND_VALUE, row);
		const cell = placeTag('th', null, row);
		cell.colSpan = 2;
		return cell;
	});
	const previous = Array(keys.length).fill('');

	return values => {
		for (let i = 0; i < keys.length; i++) {
			const text = textValue(values == null ? LEGEND_DISP : values[keys[i]]);
			if (text !== previous[i]) {
				setText(nodes[i], text);
				previous[i] = text;
			}
		}
	};
}

// The adapter owns Y row order, table placement, legend.mount, and removal.
// Rows prepare their metadata on creation and own only their contents.
export function createLegendTemplate(self, opts, keys, markersShow, multi = opts.multi) {
	const {legend, cursorFocus, bind, emit} = opts;
	const tooltip = FEAT_TOOLTIP && opts.tooltip;
	let inline, tableClasses;
	const baseClass = tooltip ? 'u-tooltip' : LEGEND + ' ' + LEGEND_SIDES[opts.side ?? legend.side ?? 2];
	const rowMeta = new WeakMap();
	const node = placeTag('table', DETAIL + ' ' + baseClass);
	const body = placeTag('tbody', null, node);
	let head, updateTime, xRow;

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
		const timeHeader = showX && (tooltip || transpose) && !inline && self.scales[opts.series[0].scale].time;
		xRow = showX && !timeHeader ? createRow(0) : null;
		if (xRow)
			body.appendChild(xRow.node);

		updateTime = null;
		head = timeHeader || multi ? placeTag('thead') : null;
		if (head) {
			const row = placeTag('tr', null, head);
			if (timeHeader)
				updateTime = createValueCells(row, keys, true);
			else {
				placeTag('th', null, row);
				for (let key of keys)
					placeTag('th', LEGEND_LABEL, row).textContent = key;
			}
			node.insertBefore(head, body);
		}

		// Subgrids share field heights; series order and column placement follow the DOM.
		node.style.gridTemplateRows = transpose ? `repeat(${keys.length + 1 + (updateTime != null)}, auto)` : '';

		// Only replace layout classes. A mount callback can add its own classes.
		if (tableClasses)
			node.classList.remove(...tableClasses);
		tableClasses = [inline ? LEGEND_INLINE : LEGEND_TABLE];
		if (inline && (legend.live || keys.length > 0))
			tableClasses.push(LEGEND_LIVE);
		if (transpose) {
			tableClasses.push('u-transpose');
			if (updateTime)
				tableClasses.push('u-time');
		}
		node.classList.add(...tableClasses);
	}

	setColumns(keys, multi);
	let values = [];
	let focused = null;

	function bindEvent(el, type, series, bindType = type, onlyTarget = false) {
		const listener = bind[bindType](self, el, e => emit(type, series, e), onlyTarget);
		if (listener)
			on(bindType, el, listener);
		return listener;
	}

	let leave = !tooltip && cursorFocus ? bindEvent(node, 'leave', null, mouseleave, true) : null;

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
			state = { label: label?.nodeType === 1 ? (tooltip ? label.cloneNode(true) : label) : textValue(label), border, background, color };
			rowMeta.set(series, state);
		}
		return state;
	}

	function createRow(index) {
		const series = opts.series[index];
		const {label: content, border, background, color} = prepare(series, index);
		const row = placeTag('tr');
		const spanTime = !inline && !multi && index == 0 && self.scales[series.scale].time;
		let header, label;
		if (!spanTime) {
			header = placeTag('th', null, row);
			if (markersShow) {
				const marker = placeDiv(LEGEND_MARKER, header);
				if (border != null)
					marker.style.border = border;
				if (background != null)
					marker.style.background = background;
			}
			label = placeDiv(LEGEND_LABEL, header);
			if (color != null)
				label.style.color = color;
			if (content !== '')
				label.append(content);
		}

		const updateValues = createValueCells(row, keys);
		if (spanTime)
			row.firstChild.colSpan = 2;

		let click, focus;
		if (!tooltip && index > 0) {
			click = bindEvent(header, 'click', series);
			if (cursorFocus)
				focus = bindEvent(header, 'focus', series, mouseenter);
		}
		let prevClass, prevShow, prevFocus;

		return {
			node: row,
			update(index) {
				const cls = series.class || '';
				const show = !!series.show;
				const isFocused = index > 0 && series == focused;
				// Most updates change values only. Build the class string only when a class changes.
				if (cls !== prevClass || show !== prevShow || isFocused !== prevFocus) {
					row.className = LEGEND_SERIES + (cls ? ' ' + cls : '') + (show ? '' : ' ' + OFF) + (isFocused ? ' ' + FOCUS : '');
					prevClass = cls;
					prevShow = show;
					prevFocus = isFocused;
				}

				updateValues(values[index]);
			},
			destroy() {
				if (click)
					off('click', header, click);
				if (focus)
					off(mouseenter, header, focus);
				// Keep the supplied label, not its discarded row and value cells.
				if (label && content.parentNode === label)
					label.removeChild(content);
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
			updateTime?.(data[0]);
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
