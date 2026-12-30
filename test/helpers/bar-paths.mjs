// Observe the last draw without asking the chart to retain paths between draws.
export const drawnPaths = new WeakMap();

export function recordPaths(u) {
	for (let si = 1; si < u.series.length; si++) {
		const s = u.series[si];
		drawnPaths.set(s, s._paths);
		drawnPaths.set(s.points, s.points._paths);
	}
}

export const barRects = (u, si) => drawnPaths.get(u.series[si]).fill.log
	.filter(entry => entry[0] === 'rect').flatMap(entry => entry.slice(1));
