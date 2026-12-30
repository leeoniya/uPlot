import {
	FEAT_TIME,
} from './feats.js';
import { abs, floor } from './utils.js';

const months = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

const days = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];

function slice3(str) {
	return str.slice(0, 3);
}

const days3 = FEAT_TIME && days.map(slice3);

const months3 = FEAT_TIME && months.map(slice3);

const engNames = {
	MMMM: months,
	MMM:  months3,
	WWWW: days,
	WWW:  days3,
};

function zeroPad2(int) {
	return (int < 10 ? '0' : '') + int;
}

function zeroPad3(int) {
	return (int < 10 ? '00' : int < 100 ? '0' : '') + int;
}

/*
function suffix(int) {
	let mod10 = int % 10;

	return int + (
		mod10 == 1 && int != 11 ? "st" :
		mod10 == 2 && int != 12 ? "nd" :
		mod10 == 3 && int != 13 ? "rd" : "th"
	);
}
*/

export const getFullYear = d => d.getFullYear();
export const getMonth = d => d.getMonth();
export const getDate = d => d.getDate();
export const getHours = d => d.getHours();
export const getMinutes = d => d.getMinutes();
export const getSeconds = d => d.getSeconds();

const subs = {
	// 2019
	YYYY:	getFullYear,
	// 19
	YY:		d => (getFullYear(d)+'').slice(2),
	// July
	MMMM:	(d, names) => names.MMMM[getMonth(d)],
	// Jul
	MMM:	(d, names) => names.MMM[getMonth(d)],
	// 07
	MM:		d => zeroPad2(getMonth(d)+1),
	// 7
	M:		d => getMonth(d)+1,
	// 09
	DD:		d => zeroPad2(getDate(d)),
	// 9
	D:		getDate,
	// Monday
	WWWW:	(d, names) => names.WWWW[d.getDay()],
	// Mon
	WWW:	(d, names) => names.WWW[d.getDay()],
	// 03
	HH:		d => zeroPad2(getHours(d)),
	// 3
	H:		getHours,
	// 9 (12hr, unpadded)
	h:		d => (getHours(d) + 11) % 12 + 1,
	// AM
	AA:		d => getHours(d) >= 12 ? 'PM' : 'AM',
	// am
	aa:		d => getHours(d) >= 12 ? 'pm' : 'am',
	// a
	a:		d => getHours(d) >= 12 ? 'p' : 'a',
	// 09
	mm:		d => zeroPad2(getMinutes(d)),
	// 9
	m:		getMinutes,
	// 09
	ss:		d => zeroPad2(getSeconds(d)),
	// 9
	s:		getSeconds,
	// 374
	fff:	d => zeroPad3(d.getMilliseconds()),

	/*
	// this really only makes sense for DateZoned
	// -05:00
	tzo:    d => {
		let o = d.getTimezoneOffset();
		let s = o > 0 ? '-' : '+';
		o = abs(o);
		let hh = zeroPad2(floor(o / 60));
		let mm = zeroPad2(o % 60);
		return `${s}${hh}:${mm}`;
	}
	*/
};

// export const iso8601 = fmtDate('{YYYY}-{MM}-{DD}T{HH}:{mm}:{ss}.{fff}{tzo}');

export function fmtDate(tpl, names) {
	names = names || engNames;
	let parts = [];

	let R = /\{([a-z]+)\}|[^{]+/gi, m;

	while (m = R.exec(tpl))
		parts.push(m[1] == null ? m[0] : subs[m[1]]);

	return d => {
		let out = '';

		for (let part of parts)
			out += typeof part == "string" ? part : part(d, names);

		return out;
	}
}

let localTz;

export function tzDate(dateOrTs, tz) {
	if (tz == null || tz == (localTz ??= new Intl.DateTimeFormat().resolvedOptions().timeZone)) {
		// Only an explicit local zone should replace a zoned input's getters.
		if (typeof dateOrTs == 'number' || (tz != null && dateOrTs instanceof DateZoned))
			return new Date(dateOrTs);
		return dateOrTs;
	}

	let d = new DateZoned(dateOrTs);
	d.setTimeZone(tz);
	return d;
}

const twoDigit = '2-digit';
const tzFmt = {};

function getFormatter(timeZone) {
	return tzFmt[timeZone] ??= new Intl.DateTimeFormat('sv', {
		timeZone,
		weekday: 'short',
		year: 'numeric',
		month: twoDigit,
		day: twoDigit,
		hour: twoDigit,
		minute: twoDigit,
		second: twoDigit,
		timeZoneName: 'longOffset',
	}).format;
}

// UTC uses native getters and never needs a formatted timestamp.
const UTC_STAMP = '';

export class DateZoned extends Date {
	tz = null;
	// null for local time, UTC_STAMP for UTC, or e.g. sön, 1972-10-15 17:25:23 GMT+01:00
	#str = null;

	constructor(...args) {
		super(...args);

		const src = args[0];
		if (src instanceof DateZoned) {
			this.tz = src.tz;
			this.#str = src.#str;
		}
	}

	setTimeZone(tz) {
		this.tz = tz;

		if (tz == 'UTC' || tz == 'Etc/UTC')
			this.#str = UTC_STAMP;
		else {
			let str = getFormatter(tz)(this);
			// Keep GMT±hh:mm unchanged. Pad bare GMT and drop :ss from historical offsets.
			this.#str = str.at(-7) == 'T' ? str :
				str.at(-1) == 'T' ? str + '+00:00' :
				str.slice(0, -3);
		}
	}

	static {
		// Resolve native methods once. Offsets count from the end of the Swedish timestamp.
		for (const [part, from, to, add = 0] of FEAT_TIME ? [
			['FullYear',     -29, -25],
			['Month',        -24, -22, -1],
			['Date',         -21, -19],
			['Hours',        -18, -16],
			['Minutes',      -15, -13],
			['Seconds',      -12, -10],
		] : []) {
			const name = 'get' + part;
			const local = Date.prototype[name];
			const utc = Date.prototype['getUTC' + part];
			Object.defineProperty(this.prototype, name, {
				configurable: true,
				writable: true,
				value() {
					const s = this.#str;
					return s === UTC_STAMP ? utc.call(this) : s == null ? local.call(this) : +s.slice(from, to) + add;
				},
			});
		}
	}

	getDay() {
		let s = this.#str;
		return s === UTC_STAMP ? this.getUTCDay() : s == null ? super.getDay() : (
			s[0] == 's' ? 0 : // sön
			s[0] == 'm' ? 1 : // mån
			s[1] == 'i' ? 2 : // tis
			s[0] == 'o' ? 3 : // ons
			s[1] == 'o' ? 4 : // tors
			s[0] == 'f' ? 5 : // fre
			s[0] == 'l' ? 6 : // lör
			-1
		);
	}

	getTimezoneOffset() {
		let s = this.#str;
		if (s === UTC_STAMP)
			return 0;
		if (s == null)
			return super.getTimezoneOffset();

		// Date uses UTC minus local time. Check '+' since Intl can use either '-' or '−'.
		let mins = 60 * Number(s.slice(-5, -3)) + Number(s.slice(-2));
		return mins != 0 && s.at(-6) == '+' ? -mins : mins;
	}
}

function getDayOfYear(date) {
	let y = getFullYear(date);
	let m = getMonth(date);
	let d = getDate(date);

	// https://stackoverflow.com/a/27790471
	return m*31-(m>1?(1054267675>>m*3-6&7)-(y&3||!(y%25)&&y&15?0:1):0)+d;
}


// these can be done through just incrRoundDn of 1e3 or 60 * 1e3
// export const PERIOD_SECOND = 0;
// export const PERIOD_MINUTE = 1;

// this might be needed for tzs where DST is not whole hours?
// otherwise incrRoundDn of 3600 * 1e3
// export const PERIOD_HOUR = 2;

// thse need special handling due to day length changing due to DST
export const PERIOD_DAY = 3;
export const PERIOD_MONTH = 4;
export const PERIOD_YEAR = 5;
// export const PERIOD_WEEK;

// Signed minutes to the nearest midnight, including fractional-hour DST shifts.
export function midnightOffset(date) {
	let mins = getHours(date) * 60 + getMinutes(date);
	return (mins >= 720 ? 1440 : 0) - mins;
}

// Start of the period at the input date's UTC offset, before DST correction.
export function guessSOP(dz, per) {
	return dz.getTime() - (
		dz.getMilliseconds()       +
		getSeconds(dz)      * 1e3 +
		getMinutes(dz) * 60 * 1e3 +
		getHours(dz) * 3600 * 1e3 +
		(
			(
				per == PERIOD_MONTH ? getDate(dz) - 1:
				per == PERIOD_YEAR  ? getDayOfYear(dz) - 1:
				0
			)
			* 24 * 3600 * 1e3
		)
	);
}

export function resolveMidnight(ts, tz) {
	let date = tzDate(ts, tz);
	let adjust = midnightOffset(date);
	return adjust ? tzDate(ts + adjust * 60 * 1e3, tz) : date;
}

// get start of period for a local Date or DateZoned
export function floorSOP(dz, per) {
	return resolveMidnight(guessSOP(dz, per), dz.tz);
}

// tweaks the time by +/- 1hr to make sure it lands on 12am
// used for correcting optimistically-computed ticks from adding fixed increments
// export function sopNear(dz, per) {}

/*
let fmt = fmtDate('{YYYY}-{MM}-{DD}T{HH}:{mm}:{ss}.{fff}{tzo}');

{
	let d = new DateZoned(1554274800000); // post-roll date
	d.setTimeZone('Europe/London');
	let sod = getSOP(d, PERIOD_DAY);
	console.log(sod.getTime() / 1e3);
	console.log(fmt(sod));
}

{
	let d = new DateZoned(1554274800000); // post-roll date
	d.setTimeZone('America/Chicago');
	let sod = getSOP(d, PERIOD_DAY);
	console.log(sod.getTime() / 1e3);
	console.log(fmt(sod));
}

{
	let d = new DateZoned(1554004800000); // few hours after london spring forward
	d.setTimeZone('Europe/London');
	let sod = getSOP(d, PERIOD_DAY);
	console.log(sod.getTime() / 1e3);
	console.log(fmt(sod));
}

{
	let d = new DateZoned(1572156000000); // few hours after london fall back
	d.setTimeZone('Europe/London');
	let sod = getSOP(d, PERIOD_DAY);
	console.log(sod.getTime() / 1e3);
	console.log(fmt(sod));
}
*/


/*
TODO:

2024 - leap year
  start of year before feb vs after
  start of month in dst fwd month / bwd month
  start of day in dst fwd day / bwd day

Australia/Darwin
*/