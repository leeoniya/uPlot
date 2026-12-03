import { createKeyedList } from './keyed-list.js';
import { createLegendTemplate } from './legend-dom-template.js';

function columnKeys(columns) {
	const keys = [];
	for (const key in columns)
		keys.push(key);
	return keys;
}

export function createLegend(self, parent, opts) {
	const {series, legend, mode} = opts;
	const markersShow = legend.markers.show;
	let keys = columnKeys(opts.columns);
	let multi = opts.multi;

	const orderWithX = [0];
	let template, rows;
	let destroyed = false;

	return {
		setColumns(columns, nextMulti) {
			if (destroyed)
				return;

			const nextKeys = columnKeys(columns);
			if (multi === nextMulti && keys.length === nextKeys.length && keys.every((key, i) => key === nextKeys[i]))
				return;

			keys = nextKeys;
			multi = nextMulti;
			rows?.destroy();
			template?.setColumns(keys, multi);
		},
		render(data, focus) {
			if (destroyed)
				return;

			const mount = template == null;
			if (mount) {
				template = createLegendTemplate(self, {...opts, multi}, keys, markersShow);
				rows = createKeyedList(template.body, index => series[index], template.createRow);
			}

			let order = legend.order;
			if (!multi && legend.live && mode != 2 && !template.timeHeader) {
				for (let i = 0; i < order.length; i++)
					orderWithX[i + 1] = order[i];
				orderWithX.length = order.length + 1;
				order = orderWithX;
			}
			template.update(data, focus);
			rows.update(order);

			if (mount) {
				parent.appendChild(template.node);
				legend.mount(self, template.node);
			}
		},
		destroy() {
			if (!destroyed) {
				destroyed = true;
				rows?.destroy();
				template?.destroy();
				template?.node.remove();
				rows = template = null;
			}
		},
	};
}
