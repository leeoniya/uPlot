import { it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import '../../scripts/instrument.mjs';

// Override one switch at a time without changing src/feats.js or dist/.
async function buildWithout(flag) {
	const build = await rolldown({
		input: fileURLToPath(new URL('../../src/uPlot.js', import.meta.url)),
		plugins: [{
			name: 'disable-feature',
			transform(code, id) {
				if (id.endsWith('/feats.js'))
					return code.replace(new RegExp(`${flag}\\s*= true;`), `${flag} = false;`);
			},
		}],
	});
	try {
		const { output } = await build.generate({ format: 'iife', name: 'uPlot', minify: true });
		return output[0].code;
	}
	finally { await build.close(); }
}

for (const flag of ['FEAT_TOOLTIP', 'FEAT_LEGEND']) {
	it(`omits tooltip code and keeps cursor indices without ${flag}`, async () => {
		const code = await buildWithout(flag);
		const hasLegend = flag === 'FEAT_TOOLTIP';
		assert.ok(!code.includes('u-tooltip') && !code.includes('ResizeObserver'));
		assert.equal(code.includes('u-legend'), hasLegend);
		const Plot = new Function(code + '\nreturn uPlot;')();

		for (const live of [true, false]) {
			const tooltip = { show: true, series: () => assert.fail('tooltip membership') };
			let legendUpdates = 0;
			const u = new Plot({
				width: 400, height: 200, axes: [], scales: { x: { time: false } },
				series: [{}, { stroke: 'red' }, { stroke: 'blue' }],
				legend: { live, valueSrc: 'value', sort: (u, a, b) => b - a },
				hooks: { setLegend: [() => legendUpdates++] },
				...(live ? { tooltip } : { tooltips: [tooltip] }),
			}, [[0, 1, 2], [3, 4, 5], [6, 7, 8]], document.body);
			try {
				await Promise.resolve();
				u.setCursor({ left: u.valToPos(1, 'x'), top: 30 });
				assert.deepEqual(u.cursor.idxs, [1, 1, 1]);
				assert.equal(u.tooltip, undefined);
				assert.equal(u.tooltips, undefined);
				assert.equal(u.root.querySelector('.u-legend') != null, hasLegend);
				if (hasLegend) {
					assert.equal(u.legend.live, live);
					assert.deepEqual(u.legend.idxs, live ? [1, 1, 1] : [null, null, null]);
					assert.deepEqual(u.legend.order, [2, 1]);
				}
				else assert.equal(u.legend, undefined);

				const before = legendUpdates;
				u.setLegend({ idxs: [2, 2, 0] });
				assert.deepEqual(u.cursor.idxs, [2, 2, 0]);
				assert.equal(legendUpdates, before + 1);
			}
			finally { u.destroy(); }
		}
	});
}
