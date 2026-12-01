// Grafana cell input, before adaptation. Times are upper edges in milliseconds.
export function cellsFrame(values, {interval = 60000, unit} = {}) {
	return {schema: {meta: {type: 'heatmap-cells'}, fields: [
		{name: 'xMax', config: {interval}}, {name: 'yMin', config: {unit}},
		{name: 'yMax', config: {unit}}, {name: 'count'},
	]}, data: {values}};
}
