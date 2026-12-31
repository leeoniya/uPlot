import uPlot from '../dist/uPlot.js';

declare const opts: uPlot.Options;
declare const aligned: uPlot.AlignedData;
const xs = Float64Array.of(1, 2);
const plot = new uPlot(opts, [xs, null, [3, null], undefined]);
const revision: number = plot.dataRev;
// @ts-expect-error Only the chart can advance the data revision.
plot.dataRev++;
plot.setData(aligned);
plot.batch(() => plot.setData(aligned));
// @ts-expect-error batch accepts only the transaction.
plot.batch(() => plot.setData(aligned), true);
plot.setData([]);
plot.setData(null);
plot.setData();

const cells = [xs, [0, 1], [4, 5]];
const faceted: uPlot.DataInput = [null, cells, undefined];
new uPlot({...opts, mode: 2, data: faceted});
plot.setData([null, cells, null]);
plot.setData([null, [xs, undefined, ['a', 'b']]]);
// @ts-expect-error A supplied Y column must be numeric.
plot.setData([null, [xs, ['a', 'b']]]);
// Normalization does not make plot.data or its aligned columns nullable.
const count: number = plot.data[0].length;
