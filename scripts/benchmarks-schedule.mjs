import { demoDependencies } from '../bench/demo-dependencies.mjs';

export function expectedInstances({variants, operations, hoverVariants, warmups, rounds}) {
	const charts = variants.filter(variant => variant !== 'idle');
	const sessions = warmups + rounds;
	const windows = variants.reduce((sum, variant) => sum + operations.length - (hoverVariants.includes(variant) ? 0 : 1), 0);
	return {
		operationWindows: windows * sessions,
		samples: variants.length * sessions, warmupSamples: variants.length * warmups, measuredSamples: variants.length * rounds,
		chartCreations: charts.length * sessions, measuredChartCreations: charts.length * rounds,
		...Object.fromEntries(Object.keys(demoDependencies).filter(variant => variant !== 'idle').flatMap(variant => [
			[variant, charts.includes(variant) ? sessions : 0],
			['measured' + variant[0].toUpperCase() + variant.slice(1), charts.includes(variant) ? rounds : 0],
		])),
		perDprVariant: {warmup: warmups, measured: rounds},
		perChartCanvases: {uplot: 1, d3: 2, 'd3-minmax': 2, 'd3-svg-minmax': 0, chartjs: 1, echarts: 'renderer-managed layers', flot: 2, dygraphs: 2, idle: 0},
	};
}

// Only the slow tier commits after one warmup. The third fast-tier warmup
// gives the JIT more time without reopening the sampling decision.
export function sessionPlan(samples, {hover, timing}) {
	const spacingMs = (hover.count - 1) * hover.intervalMs;
	const warmupMs = samples.map(({phases}) => phases.reduce((sum, phase) =>
		sum + phase.windowMs - timing.settling.idleMs - (phase.operation === 'hover-10' ? spacingMs : 0), 0));
	const costMs = Math.min(...warmupMs);
	if (costMs >= 1000)
		return {warmupMs, costMs, warmups: 1, rounds: 2};
	if (warmupMs.length < 2)
		return null;
	const fast = costMs < 350;
	return {warmupMs, costMs, warmups: fast ? 3 : 2, rounds: fast ? 7 : 3};
}

// Both CDP and the browser-driven rAF path append to samples between turns.
export function* benchmarkRounds(config, metadata, samples) {
	for (let turn = 0; turn < config.warmups + config.rounds; turn++) {
		if (config.adaptive && turn > 0 && !metadata.sessionPlan) {
			const plan = sessionPlan(samples, metadata);
			if (plan) {
				metadata.sessionPlan = plan;
				config.warmups = plan.warmups;
				config.rounds = plan.rounds;
				metadata.expectedInstances = expectedInstances(config);
				// The first warmup's negative index depends on the final warmup count.
				for (const [i, sample] of samples.entries()) {
					sample.round = i - plan.warmups;
					for (const phase of sample.phases) phase.round = sample.round;
				}
			}
		}
		const offset = turn % config.variants.length;
		const ordered = [...config.variants.slice(offset), ...config.variants.slice(0, offset)];
		if (turn % 2) ordered.reverse();
		yield {round: turn - config.warmups, ordered};
	}
}
