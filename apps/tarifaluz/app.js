// SPDX-FileCopyrightText: 2026 Thomas Steiner
// SPDX-License-Identifier: MIT

/* Show what electricity costs right now on a Spanish 2.0TD tariff: the
   current period (punta, pla, or vall), its price, and when it ends. The
   badge wakes at every period change and at midnight, so the screen always
   matches the price you pay. Prices, periods, holidays, region, and language
   come from `tarifaluz.json` (see `DEFAULTS` for its format). */
const CONFIG_FILE = "tarifaluz.json"; // written when installing
const STATE_FILE = "tarifaluz.state.json";
const TIME_URL = { host : "connectivitycheck.gstatic.com", port : 80, path : "/generate_204" };
const SYNC_HOURS = 6; // resync the clock at least this often, as it drifts in deep sleep
const MAX_SLEEP_MINS = 30; // longest single sleep on firmware before 2v29.491
const MIN = 60000, HOUR = 3600000, DAY = 86400000;

var http = require("http");
var log = print;

/* The national 2.0TD tariff. Prices are in EUR/kWh including taxes. Periods
   are [local start time, period] lists for each kind of day, the first
   starting at 00:00. Holidays are "MM-DD" (every year) or "YYYY-MM-DD". Only
   national holidays with a fixed date count for 2.0TD. `region` is
   "peninsula" (also the Balearic Islands, Ceuta, and Melilla) or "canarias". */
const DEFAULTS = {
  language : "es",
  region : "peninsula",
  prices : { P1 : 0.420094, P2 : 0.3073, P3 : 0.252774 },
  periods : {
    workday : [["00:00", "P3"], ["08:00", "P2"], ["10:00", "P1"], ["14:00", "P2"], ["18:00", "P1"], ["22:00", "P2"]],
    weekend : [["00:00", "P3"]],
    holiday : [["00:00", "P3"]]
  },
  holidays : ["01-01", "01-06", "05-01", "08-15", "10-12", "11-01", "12-06", "12-08", "12-25"]
};

/* Texts. Non-ASCII letters are written as escapes so they come out right
   with or without Unicode support in the firmware; the vector font covers
   ISO 8859-1. `w` describes a moment: `{ t : "22:00", d : "dl." }` where `d`
   is only set on another day, or `{ mid : true }` for midnight. */
const TEXTS = {
  ca : {
    names : ["PUNTA", "PLA", "VALL"],
    now : ["Ara \u00e9s car", "Ara, preu mitj\u00e0", "Ara \u00e9s barat"],
    more : "% m\u00e9s car que el preu m\u00e9s barat",
    cheapest : "Bon moment per als electrodom\u00e8stics grans",
    until : w => w.mid ? "fins a mitjanit" : "fins " + (w.d ? w.d + " " : "") + "a les " + w.t,
    next : w => "Despr\u00e9s: " + (w.mid ? "a partir de mitjanit" : w.d ? "a partir de " + w.d + " a les " + w.t : "a partir de les " + w.t),
    taxes : "amb impostos",
    updated : "actualitzat ",
    days : ["Diumenge", "Dilluns", "Dimarts", "Dimecres", "Dijous", "Divendres", "Dissabte"],
    short : ["dg.", "dl.", "dt.", "dc.", "dj.", "dv.", "ds."],
    date : (c, L) => L.days[c.w] + " " + c.d + " " + ["de gener", "de febrer", "de mar\u00e7", "d'abril", "de maig", "de juny",
      "de juliol", "d'agost", "de setembre", "d'octubre", "de novembre", "de desembre"][c.m - 1],
    holidays : { "01-01" : "Cap d'Any", "01-06" : "Reis", "05-01" : "Festa del Treball", "08-15" : "Assumpci\u00f3",
      "10-12" : "Festa Nacional d'Espanya", "11-01" : "Tots Sants", "12-06" : "Dia de la Constituci\u00f3",
      "12-08" : "Immaculada Concepci\u00f3", "12-25" : "Nadal" },
    holiday : "Festiu"
  },
  es : {
    names : ["PUNTA", "LLANO", "VALLE"],
    now : ["Ahora es caro", "Ahora, precio medio", "Ahora es barato"],
    more : "% m\u00e1s caro que el precio m\u00e1s barato",
    cheapest : "Buen momento para grandes consumos",
    until : w => w.mid ? "hasta medianoche" : "hasta " + (w.d ? "el " + w.d + " a " : "") + "las " + w.t,
    next : w => "Despu\u00e9s: " + (w.mid ? "desde medianoche" : "desde " + (w.d ? "el " + w.d + " a " : "") + "las " + w.t),
    taxes : "con impuestos",
    updated : "actualizado ",
    days : ["Domingo", "Lunes", "Martes", "Mi\u00e9rcoles", "Jueves", "Viernes", "S\u00e1bado"],
    short : ["dom.", "lun.", "mar.", "mi\u00e9.", "jue.", "vie.", "s\u00e1b."],
    date : (c, L) => L.days[c.w] + " " + c.d + " de " + ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
      "agosto", "septiembre", "octubre", "noviembre", "diciembre"][c.m - 1],
    holidays : { "01-01" : "A\u00f1o Nuevo", "01-06" : "Reyes", "05-01" : "Fiesta del Trabajo", "08-15" : "Asunci\u00f3n",
      "10-12" : "Fiesta Nacional de Espa\u00f1a", "11-01" : "Todos los Santos", "12-06" : "D\u00eda de la Constituci\u00f3n",
      "12-08" : "Inmaculada Concepci\u00f3n", "12-25" : "Navidad" },
    holiday : "Festivo"
  },
  en : {
    names : ["PEAK", "MID", "OFF-PEAK"],
    now : ["Expensive right now", "Medium right now", "Cheap right now"],
    more : "% more than the cheapest rate",
    cheapest : "Good time for big appliances",
    until : w => w.mid ? "until midnight" : "until " + (w.d ? w.d + " " : "") + w.t,
    next : w => "Next: from " + (w.mid ? "midnight" : (w.d ? w.d + " " : "") + w.t),
    taxes : "incl. taxes",
    updated : "updated ",
    days : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    short : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    date : (c, L) => L.days[c.w] + " " + c.d + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep",
      "Oct", "Nov", "Dec"][c.m - 1],
    holidays : { "01-01" : "New Year's Day", "01-06" : "Epiphany", "05-01" : "Labor Day", "08-15" : "Assumption Day",
      "10-12" : "National Day", "11-01" : "All Saints' Day", "12-06" : "Constitution Day",
      "12-08" : "Immaculate Conception", "12-25" : "Christmas Day" },
    holiday : "Holiday"
  }
};

/* Turn "HH:MM" into minutes since midnight */
function minutes(t) {
  t = t.split(":");
  return (+t[0]) * 60 + (+t[1]);
}

/* Read the configuration, falling back to `DEFAULTS` key by key, and turn
   it into the form the code uses: `prices[p]` for period `p` (1-3) and slot
   lists of [start minute, period]. Throws on mistakes, which then show on
   the error screen. */
function loadConfig() {
  let raw = require("Storage").read(CONFIG_FILE), c = {};
  if (raw) {
    try { c = JSON.parse(raw); } catch (e) { throw CONFIG_FILE + " is not valid JSON"; }
  }
  Object.keys(DEFAULTS).forEach(k => { if (c[k] === undefined) c[k] = DEFAULTS[k]; });
  let period = p => {
    let n = ["P1", "P2", "P3"].indexOf(p) + 1;
    if (!n) throw "Unknown period " + p + " (use P1, P2, or P3)";
    return n;
  };
  let slots = list => {
    if (!list || !list.length || list[0][0] != "00:00") throw "Every period list must start at 00:00";
    return list.map((s, i) => {
      let m = minutes(s[0]);
      if (!(m >= 0 && m < 1440) || (i && m <= minutes(list[i - 1][0]))) throw "Bad or unordered time " + s[0];
      return [m, period(s[1])];
    });
  };
  let prices = [null];
  ["P1", "P2", "P3"].forEach(p => {
    let v = +c.prices[p];
    if (!(v > 0)) throw "Missing price for " + p;
    prices.push(v);
  });
  if (!TEXTS[c.language]) throw "Unknown language " + c.language + " (use ca, es, or en)";
  if (c.region != "peninsula" && c.region != "canarias") throw "Unknown region " + c.region;
  let json = JSON.stringify(c);
  return {
    L : TEXTS[c.language], prices : prices, holidays : c.holidays,
    winter : c.region == "canarias" ? 0 : 60, // minutes east of UTC in winter
    workday : slots(c.periods.workday), weekend : slots(c.periods.weekend), holiday : slots(c.periods.holiday),
    key : json.length + ":" + E.CRC32(json) // tells when the configuration changed
  };
}
let CFG;

/* Inks: 0 black, 1 white, 2 yellow, 3 red. `col` is the ink of a period,
   `fg` the ink for text and hatching on top of it. */
const INKS = [null, { col : 3, fg : 1 }, { col : 2, fg : 0 }, { col : 0, fg : 1 }];

/* Calendar date of day `z` (days since 1970-01-01), with `w` the weekday
   (0 is Sunday). Plain arithmetic, so it does not depend on the firmware's
   time zone setting. */
function civil(z) {
  let w = ((z % 7) + 11) % 7; // 1970-01-01 was a Thursday
  z += 719468;
  let era = Math.floor(z / 146097), doe = z - era * 146097;
  let yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  let mp = Math.floor((5 * doy + 2) / 153);
  let d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return { y : yoe + era * 400 + (m <= 2 ? 1 : 0), m : m, d : d, w : w };
}

/* Days since 1970-01-01 of year `y`, month `m` (1-12), day `d` */
function dayNumber(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  let era = Math.floor(y / 400), yoe = y - era * 400;
  let doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

/* 01:00 UTC on the last Sunday of month `m` in year `y`, in ms. EU summer
   time starts and ends then. */
function lastSunday(y, m) {
  let last = dayNumber(y, m, 31); // only used for March and October, which have 31 days
  return (last - civil(last).w) * DAY + HOUR;
}

/* Local UTC offset in minutes at `utc` (ms) */
function utcOffset(utc) {
  let y = civil(Math.floor(utc / DAY)).y;
  let summer = utc >= lastSunday(y, 3) && utc < lastSunday(y, 10);
  return CFG.winter + (summer ? 60 : 0);
}
function toLocal(utc) { return utc + utcOffset(utc) * MIN; }
function toUtc(local) {
  let u = local - CFG.winter * MIN;
  return local - utcOffset(local - utcOffset(u) * MIN) * MIN;
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }

/* The periods of local day `day`, and the name of its holiday, if any */
function dayInfo(day) {
  let c = civil(day), md = pad2(c.m) + "-" + pad2(c.d);
  let isHoliday = CFG.holidays.indexOf(md) >= 0 || CFG.holidays.indexOf(c.y + "-" + md) >= 0;
  return {
    c : c, holiday : isHoliday ? CFG.L.holidays[md] || CFG.L.holiday : undefined,
    slots : isHoliday ? CFG.holiday : c.w == 0 || c.w == 6 ? CFG.weekend : CFG.workday
  };
}

/* The run of one period around local time `local` (ms), as `{ start, end, p }`
   in local ms. Every run ends at midnight at the latest. */
function segmentAt(local) {
  let day = Math.floor(local / DAY), slots = dayInfo(day).slots, t = (local - day * DAY) / MIN, i = 0;
  while (i + 1 < slots.length && slots[i + 1][0] <= t) i++;
  let end = i + 1 < slots.length ? slots[i + 1][0] * MIN : DAY;
  return { start : day * DAY + slots[i][0] * MIN, end : day * DAY + end, p : slots[i][1] };
}

/* Everything the screen shows at local time `local` */
function situation(local) {
  let seg = segmentAt(local), next = seg;
  // Find when the price actually changes, which may be days away
  for (let i = 0; i < 30 && next.p == seg.p; i++) next = segmentAt(next.end);
  let day = Math.floor(local / DAY);
  return { now : local, day : day, info : dayInfo(day), seg : seg, until : next.start, next : next };
}

function hhmm(local) {
  let t = ((local % DAY) + DAY) % DAY;
  return pad2(Math.floor(t / HOUR)) + ":" + pad2(Math.floor(t % HOUR / MIN));
}
function price(p) { return CFG.prices[p].toFixed(3).replace(".", ","); }

/* The moment `local` as the texts want it (see `TEXTS`) */
function moment(s, local) {
  let day = Math.floor(local / DAY);
  if (local % DAY == 0 && day == s.day + 1) return { mid : true };
  return { t : hhmm(local), d : day == s.day ? undefined : CFG.L.short[civil(day).w] };
}

/* What the period means for the wallet, compared with the cheapest one */
function advice(p) {
  let cheapest = Math.min(CFG.prices[1], CFG.prices[2], CFG.prices[3]);
  let more = Math.round((CFG.prices[p] / cheapest - 1) * 100);
  return more <= 0 ? CFG.L.cheapest : more + CFG.L.more;
}

/* Draw `text` 1px wider for a bolder look */
function bold(g, text, x, y) {
  g.drawString(text, x, y).drawString(text, x + 1, y);
  return g;
}

/* Set the largest vector font from `size` down to `min` in which `text` is
   at most `w` wide */
function fit(g, text, w, size, min) {
  while (size > min && g.setFont("Vector:" + size).stringWidth(text) > w) size -= 2;
  return g.setFont("Vector:" + size);
}

/* Fill a box with diagonal stripes, which mark the current period */
function hatch(g, x1, y1, x2, y2, ink) {
  g.setColor(ink);
  for (let c = Math.floor((x1 + y1) / 14) * 14; c <= x2 + y2; c += 14) {
    for (let k = 0; k < 5; k++) { // lines of x + y = cc, 5px wide
      let cc = c + k, xa = Math.max(x1, cc - y2), xb = Math.min(x2, cc - y1);
      if (xa <= xb) g.drawLine(xa, cc - xa, xb, cc - xb);
    }
  }
}

/* A box in the ink of period `p`, hatched if `current` */
function periodBox(g, x1, y1, x2, y2, p, current) {
  g.setColor(INKS[p].col).fillRect(x1, y1, x2, y2);
  if (current) hatch(g, x1, y1, x2, y2, INKS[p].fg);
}

const TL = { x : 40, y : 370, w : 720, h : 40 }; // timeline of the day

function draw(g, s) {
  let L = CFG.L, p = s.seg.p, ink = INKS[p], name = n => L.names[n - 1] + " (P" + n + ")";
  g.setBgColor(1).clear();

  // Header band in the color of the period
  g.setColor(ink.col).fillRect(0, 0, 799, 95);
  g.setColor(ink.fg).setFontAlign(-1, 0).setFont("Vector:60");
  bold(g, name(p), 30, 50);
  let until = L.until(moment(s, s.until));
  fit(g, until, 770 - 30 - g.stringWidth(name(p)) - 40, 40, 24).setFontAlign(1, 0);
  g.drawString(until, 770, 50);

  // The price
  g.setColor(0).setFontAlign(-1, -1).setFont("Vector:140");
  let pr = price(p);
  bold(g, pr, 30, 112);
  let px = 30 + g.stringWidth(pr) + 20;
  g.setFont("Vector:44").drawString("EUR", px, 136).drawString("/kWh", px, 186);
  g.setFont("Vector:20").drawString(L.taxes, px + 2, 236);
  g.setColor(p == 2 ? 0 : ink.col).setFont("Vector:32");
  bold(g, L.now[p - 1], 32, 262);
  g.setColor(0);
  fit(g, advice(p), 556, 26, 18).drawString(advice(p), 32, 304);

  // All three prices as bars in the colors of the periods, which makes them
  // the legend of the timeline too. The current one is hatched.
  let max = Math.max(CFG.prices[1], CFG.prices[2], CFG.prices[3]), bw = 48, base = 290;
  for (let i = 1; i <= 3; i++) {
    let x = 600 + (i - 1) * 64, h = Math.round(140 * CFG.prices[i] / max), cx = x + bw / 2;
    periodBox(g, x, base - h, x + bw, base, i, i == p);
    g.setColor(0).drawRect(x, base - h, x + bw, base);
    if (i == p) g.drawRect(x - 1, base - h - 1, x + bw + 1, base + 1).drawRect(x - 2, base - h - 2, x + bw + 2, base + 2);
    g.setFont("Vector:20").setFontAlign(0, 1).drawString(price(i), cx, base - h - 6);
    fit(g, L.names[i - 1], 62, 18, 12).setFontAlign(0, -1);
    if (i == p) bold(g, L.names[i - 1], cx, base + 6);
    else g.drawString(L.names[i - 1], cx, base + 6);
    g.setFont("Vector:16").drawString("P" + i, cx, base + 27);
  }

  // Today's periods on a timeline, the current one hatched
  let title = L.date(s.info.c, L) + (s.info.holiday ? " \u00b7 " + s.info.holiday : "");
  g.setColor(0).setFontAlign(-1, 1);
  fit(g, title, 540, 24, 16).drawString(title, TL.x, TL.y - 10);
  let hx = m => TL.x + Math.round(m * TL.w / 1440);
  s.info.slots.forEach((slot, i) => {
    let end = i + 1 < s.info.slots.length ? s.info.slots[i + 1][0] : 1440;
    let x1 = hx(slot[0]), x2 = hx(end), start = s.day * DAY + slot[0] * MIN;
    periodBox(g, x1, TL.y, x2, TL.y + TL.h, slot[1], start >= s.seg.start && start < s.seg.end);
    g.setColor(1).drawLine(x1, TL.y, x1, TL.y + TL.h); // gap between runs
    let label = slot[0] % 60 ? hhmm(slot[0] * MIN) : slot[0] / 60;
    g.setColor(0).setFont("Vector:18").setFontAlign(0, -1).drawString(label, x1, TL.y + TL.h + 4);
  });
  g.setColor(0).drawRect(TL.x, TL.y, TL.x + TL.w, TL.y + TL.h);
  g.setFont("Vector:18").setFontAlign(0, -1).drawString(24, hx(1440), TL.y + TL.h + 4);

  // What comes next
  let updated = L.updated + hhmm(s.now);
  g.setFont("Vector:16").setFontAlign(1, 1).drawString(updated, TL.x + TL.w, 470);
  let next = L.next(moment(s, s.until)).split(": ");
  next = next[0] + ": " + name(s.next.p) + " " + price(s.next.p) + " " + next[1];
  fit(g, next, TL.w - g.setFont("Vector:16").stringWidth(updated) - 24, 24, 16).setFontAlign(-1, 1);
  g.drawString(next, TL.x, 470);
}

/* Set the clock from the Date header of a tiny HTTP response */
function syncClock() {
  return new Promise((resolve, reject) => {
    let timeout = setTimeout(() => reject("Time sync timeout"), 20000);
    http.get(TIME_URL, res => {
      clearTimeout(timeout);
      let date = Date.parse(res.headers.Date);
      if (!(date > 0)) return reject("No Date header");
      setTime(date / 1000);
      log("Clock set to " + new Date(date).toString());
      resolve();
    }).on("error", e => { clearTimeout(timeout); reject(e); });
  });
}

/* Deep sleep until the timeout, or until either button is pressed. Waking on
   a timer and a button at once needs firmware 2v29.491 or later; older
   firmware only wakes on the timer. */
function canWakeOnButtons() {
  let v = process.env.VERSION.split("v"); // eg. "2v29.491"
  let major = +v[0], minor = parseInt(v[1]), build = +(v[1].split(".")[1] || 0);
  return major > 2 || (major == 2 && (minor > 29 || (minor == 29 && build >= 491)));
}

/* Deep sleep for `ms`. Older firmware takes the time as a 32-bit count of
   microseconds, which overflows after about 35 minutes, so a longer sleep is
   split up: `wakeAt` in the state file tells the next start to go straight
   back to sleep, without WiFi, until the time is up. */
function doze(ms) {
  Badge.setLEDs(); // off
  ms = Math.max(ms, 1000);
  log("Sleeping " + Math.round(ms / MIN) + " min");
  let state = require("Storage").readJSON(STATE_FILE, 1) || {};
  if (canWakeOnButtons()) {
    if (state.wakeAt) { delete state.wakeAt; require("Storage").writeJSON(STATE_FILE, state); }
    ESP32.deepSleep({ timeout : ms, ext1 : [BTN1, BTN2], ext1Level : false });
    return;
  }
  let chunk = Math.min(ms, MAX_SLEEP_MINS * MIN);
  if (ms > chunk) state.wakeAt = Date.now() + ms;
  else delete state.wakeAt;
  require("Storage").writeJSON(STATE_FILE, state);
  ESP32.deepSleep(chunk * 1000);
}

/* Time left of a split-up sleep, or 0. The clock keeps time through deep
   sleep, so it only fails this check after a power cycle. */
function stillDozing() {
  let state = require("Storage").readJSON(STATE_FILE, 1) || {}, now = Date.now();
  return state.wakeAt && now > 1.7e12 && now < state.wakeAt - MIN ? state.wakeAt - now : 0;
}

/* Sleep until the screen next needs to change, waking a little after the
   period starts so a slightly fast clock does not wake us early. Long waits
   are broken up to resync the clock. */
function sleepUntilNext(s) {
  let wake = toUtc(s.seg.end) + 15000, now = Date.now();
  doze(Math.min(wake - now, SYNC_HOURS * HOUR));
}

/* Sync the clock, then redraw if the period (or the day) changed since the
   last drawing, or if `force` is set */
function update(force) {
  // Espruino has no `Promise.race()`, so the timeout is built by hand
  new Promise((resolve, reject) => {
    CFG = loadConfig();
    let timeout = setTimeout(() => reject("WiFi timeout"), 40000);
    Badge.connectWiFi().then(syncClock).then(() => {
      clearTimeout(timeout);
      resolve();
    }, e => {
      clearTimeout(timeout);
      reject(e);
    });
  }).catch(e => {
    if (!CFG) throw e; // a mistake in the configuration
    log("No time sync: " + e);
    if (Date.now() < 1.7e12) throw "Can't set the clock: " + e; // never set since power on
  }).then(() => {
    let s = situation(toLocal(Date.now()));
    let key = s.seg.start + "|" + CFG.key;
    let state = require("Storage").readJSON(STATE_FILE, 1) || {};
    log("P" + s.seg.p + " " + CFG.L.until(moment(s, s.until)) + (state.shown == key ? ", already shown" : ""));
    if (state.shown == key && !force) return s;
    return Badge.showRendering(g => draw(g, s)).then(() => {
      state = require("Storage").readJSON(STATE_FILE, 1) || {};
      state.shown = key;
      require("Storage").writeJSON(STATE_FILE, state);
      return s;
    });
  }).then(s => {
    sleepUntilNext(s);
  }).catch(e => {
    Badge.showError(e).then(() => doze(5 * MIN)); // try again in 5 mins
  });
}

/* Holding either button for 1.5s at wakeup keeps the badge awake (LEDs blue)
   so you can connect over USB or Bluetooth. Pressing a button again then
   redraws. A short press redraws straight away. */
let pressed = BTN1.read() || BTN2.read();
let pressStart = getTime();
let pressCheck = setInterval(function() {
  if (!BTN1.read() && !BTN2.read()) {
    clearInterval(pressCheck);
    let left = pressed ? 0 : stillDozing();
    if (left) doze(left);
    else update(pressed);
  } else if (getTime() - pressStart > 1.5) {
    clearInterval(pressCheck);
    log("Staying awake for connection");
    Badge.setLEDs("#007");
    let next = () => { clearWatch(); update(true); };
    setWatch(next, BTN1, { edge : "rising", debounce : 50 });
    setWatch(next, BTN2, { edge : "rising", debounce : 50 });
  }
}, 50);
