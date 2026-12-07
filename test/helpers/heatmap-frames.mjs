// Single-series charts can commit the frame's data without adding any sibling facets.
export function applyHeatmapFrame(u, plugin, {grid, data}) {
	plugin.config({grid});
	u.setData(data);
}

// Grafana cell input, before adaptation. Times are upper edges in milliseconds.
export function cellsFrame(values, {interval = 60000, unit} = {}) {
	return {schema: {meta: {type: 'heatmap-cells'}, fields: [
		{name: 'xMax', config: {interval}}, {name: 'yMin', config: {unit}},
		{name: 'yMax', config: {unit}}, {name: 'count'},
	]}, data: {values}};
}

export function sparseFrames() {
	return [
		{ schema: { meta: { type: 'other' } } },
		{ schema: { meta: { type: 'heatmap-cells' }, fields: [
			{ name: 'count' }, { name: 'yMax' }, { name: 'xMax', config: { interval: 60000 } }, { name: 'yMin' },
		] }, data: { values: [[3, 29, 17], [2, 8, 8], [60000, 60000, 180000], [1, 4, 4]] } },
	];
}
