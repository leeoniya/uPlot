import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../', import.meta.url);

describe('legend build artifacts', function() {
	it('loads source and every distribution without a DOM or Intl formatters and exposes public utilities', { timeout: 6000 }, function(t) {
		// Exercise Node's package resolution, including the dist package scope.
		const cwd = mkdtempSync(join(tmpdir(), 'uplot-package-'));
		t.after(() => rmSync(cwd, {recursive: true, force: true}));
		const pkg = join(cwd, 'node_modules', 'uplot');
		cpSync(new URL('dist/', root), join(pkg, 'dist'), {recursive: true});
		copyFileSync(new URL('package.json', root), join(pkg, 'package.json'));

		writeFileSync(join(cwd, 'consumer.mjs'), `
				import assert from 'node:assert/strict';
				import { readFileSync } from 'node:fs';
				import { createRequire } from 'node:module';
				import { runInNewContext } from 'node:vm';

				const require = createRequire(import.meta.url);

				Intl.NumberFormat = function() { throw new Error('unexpected Intl.NumberFormat construction'); };
				Intl.DateTimeFormat = function() { throw new Error('unexpected Intl.DateTimeFormat construction'); };

				function checkNoDOM(scope) {
					for (const key of ['window', 'document', 'Node', 'Element'])
						assert.equal(typeof scope[key], 'undefined', key + ' must be absent');
				}

				function check(uPlot, filename) {
					assert.equal(typeof uPlot, 'function', filename + ': constructor');
					for (const key of ['assign', 'fmtNum', 'rangeNum', 'rangeLog', 'rangeAsinh', 'scan', 'join', 'fmtDate', 'tzDate', 'sync'])
						assert.equal(typeof uPlot[key], 'function', filename + ': ' + key);
					assert.equal(typeof uPlot.paths.linear, 'function', filename + ': paths.linear');
					assert.equal(uPlot.fmtNum(1234.5678), '1,234.568', filename + ': fmtNum result');
					assert.equal(uPlot.fmtNum(1234.5, uPlot.numDec([0, .25, .5])), '1,234.50', filename + ': fixed precision');
					assert.deepEqual([1.2345, -0, 1e21].map(v => uPlot.fmtNum(v)), ['1.235', '-0', '1,000,000,000,000,000,000,000']);
					const date = new Date(2020, 0, 2);
					assert.equal(uPlot.tzDate(date), date, filename + ': local Date identity');
					assert.equal(uPlot.tzDate(date.getTime(), null).getTime(), date.getTime(), filename + ': local timestamp');
					assert.equal(uPlot.fmtDate('{YYYY}')(date), '2020', filename + ': fmtDate result');
					const range = uPlot.rangeNum(0, 100, 0.1, true);
					assert.equal(range.length, 2, filename + ': rangeNum length');
					assert.ok(range[0] <= 0 && range[1] >= 100, filename + ': rangeNum bounds');
				}

				checkNoDOM(globalThis);
				check((await import(process.argv[2])).default, 'src/uPlot.js');
				check((await import('uplot/dist/uPlot.esm.js')).default, 'dist/uPlot.esm.js');

				const uPlot = require('uplot');
				check(uPlot, 'uplot');
				assert.equal(require('uplot/dist/uPlot.cjs.js'), uPlot);
				assert.equal((await import('uplot')).default, uPlot);
				require.resolve('uplot/dist/uPlot.min.css');

				for (const filename of ['uplot/dist/uPlot.iife.js', 'uplot/dist/uPlot.iife.min.js']) {
					const context = { queueMicrotask, setTimeout, clearTimeout, Intl };
					checkNoDOM(context);
					runInNewContext(readFileSync(require.resolve(filename), 'utf8'), context, { filename, timeout: 1000 });
					check(context.uPlot, filename);
					checkNoDOM(context);
				}
				checkNoDOM(globalThis);
				console.log('DOM-free loading passed');
		`);

		const output = execFileSync(process.execPath, [
			'--max-old-space-size=128', 'consumer.mjs', new URL('src/uPlot.js', root).href,
		], {
			cwd,
			env: { ...process.env, NODE_OPTIONS: '' },
			encoding: 'utf8',
			timeout: 5000,
		});

		assert.equal(output.trim(), 'DOM-free loading passed');
	});

});
