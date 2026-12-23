import { createKeyedList } from './keyed-list.js';
import { createLegendTemplate } from './legend-dom-template.js';

function columnKeys(columns) {
	const keys = [];
	for (const key in columns)
		keys.push(key);
	return keys;
}

export function createLegend(self, parent, opts) {
	const {series, legend} = opts;
	const markersShow = legend.markers.show;
	let keys = columnKeys(opts.columns);
	let multi = opts.multi;

	let template, rows;

	return {
		setColumns(columns, nextMulti) {
			const nextKeys = columnKeys(columns);
			if (multi === nextMulti && keys.length === nextKeys.length && keys.every((key, i) => key === nextKeys[i]))
				return;

			keys = nextKeys;
			multi = nextMulti;
			rows?.destroy();
			template?.setColumns(keys, multi);
		},
		render(data, focus) {
			const mount = template == null;
			if (mount) {
				template = createLegendTemplate(self, opts, keys, markersShow, multi);
				rows = createKeyedList(template.body, index => series[index], template.createRow);
			}

			template.update(data, focus);
			rows.update(legend.order);

			if (mount) {
				parent.appendChild(template.node);
				legend.mount(self, template.node);
			}
		},
		destroy() {
			rows?.destroy();
			template?.destroy();
			template?.node.remove();
			rows = template = null;
		},
	};
}
