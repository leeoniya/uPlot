import {makeVisxCanvasChart} from './visx.mjs';
import {colors, keys} from './server-events.mjs';
export {prepData, updateChart, resizeChart, destroyChart} from './visx.mjs';

function CanvasSeries({data, x, percent, mb, width, height}) {
	const React = globalThis.benchmarkReact;
	const canvas = React.useRef(null);
	const dpr = devicePixelRatio;
	React.useLayoutEffect(() => {
		const ctx = canvas.current.getContext('2d');
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);
		keys.forEach((key, i) => {
			const y = i === 2 ? mb : percent;
			ctx.beginPath();
			benchmarkVisxShape.line({x: row => x(row.time), y: row => y(row[key])}).context(ctx)(data);
			ctx.strokeStyle = colors[i];
			ctx.stroke();
		});
	});
	return React.createElement('foreignObject', {width, height}, React.createElement('canvas', {
		ref: canvas, width: Math.round(width * dpr), height: Math.round(height * dpr), style: {width, height},
	}));
}

export function makeChart(data, host, wait) {
	return makeVisxCanvasChart(data, host, wait, CanvasSeries);
}
