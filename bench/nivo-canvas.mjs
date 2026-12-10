import {makeLineChart} from './nivo.mjs';
export {prepData, validateInput, destroyChart, updateChart, resizeChart} from './nivo.mjs';
export const makeChart = (data, host, wait) => makeLineChart('LineCanvas', data, host, wait);
