const routes = [
	['GET', '/demo/catalog'],
	['GET', '/demo/catalog/{item}'],
	['POST', '/demo/orders'],
];

// Keep each event's raw time and value; use the supplied RNG only for synthetic labels.
export function buildExemplarFrame(kind, events, step, random, bucketKey = 'le') {
	const classic = kind === 'classic';
	if (!classic && kind !== 'native') throw new RangeError('Expected a classic or native exemplar frame');

	const names = [
		'Time', 'Value', '__name__',
		...(classic ? ['asserts_env', 'asserts_metric_latency', 'asserts_request_context', 'asserts_request_type', 'asserts_source'] : []),
		'cluster', 'container', 'instance', 'job', ...(classic ? [bucketKey] : []),
		'method', 'namespace', 'pod', 'route', 'status_code', 'traceID', 'trace_id', 'ws',
	];
	const fields = names.map(name => ({
		name,
		type: name === 'Time' ? 'time' : name === 'Value' ? 'number' : 'string',
		typeInfo: {frame: name === 'Time' ? 'time.Time' : name === 'Value' ? 'float64' : 'string'},
		config: name === 'traceID' ? {links: [{title: 'Synthetic trace', url: '', internal: {
			datasourceUid: 'demo-tempo', datasourceName: 'Demo Tempo', query: {query: '${__value.raw}', queryType: 'traceql'},
		}}]} : {},
	}));
	const values = names.map(() => []);
	const metric = 'demo_request_duration_seconds' + (classic ? '_bucket' : '');
	const container = 'demo-api', namespace = 'demo-shop';
	const hexWord = () => Math.floor(random() * 2 ** 32).toString(16).padStart(8, '0');

	for (const {time, value, [bucketKey]: bound} of events) {
		const [method, route] = routes[Math.floor(random() * routes.length)];
		const pod = `${container}-${Math.floor(random() * 4)}`;
		const trace = 'd3a00001' + hexWord() + hexWord() + hexWord();
		const row = {
			Time: time, Value: value, __name__: metric,
			asserts_env: 'demo', asserts_metric_latency: 'histogram_seconds', asserts_request_context: route,
			asserts_request_type: 'inbound', asserts_source: container,
			cluster: 'demo-cluster', container, instance: pod, job: `${namespace}/${container}`,
			[bucketKey]: bound,
			method, namespace, pod, route, status_code: method === 'POST' ? '201' : '200',
			traceID: trace, trace_id: trace, ws: 'false',
		};
		names.forEach((name, i) => values[i].push(row[name]));
	}

	return {
		schema: {
			refId: 'A', name: 'exemplar',
			meta: {custom: {resultType: 'exemplar', calculatedMinStep: step, synthetic: true}, dataTopic: 'annotations', typeVersion: [0, 0]},
			fields,
		},
		data: {values},
	};
}
