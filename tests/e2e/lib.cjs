// Shared helpers for tests/e2e/*.check.cjs. Run through tests/e2e/run.py, which sets
// TW_WEB_PORT, TASKRC and TASKDATA for a scratch server and seeds it before each check.
//
//   const { check, expect, task, exportOne, B, sleep, cardTexts } = require('./lib.cjs');
//   check(async pg => { await pg.goto(B + '/'); expect(cond, 'what went wrong'); });
//
// Exit codes: 0 pass, 1 an expect() failed (the bug is there), 2 the check itself broke
// (timeout, missing selector, Playwright not found). run.py never counts 2 as an expected
// failure, so a broken check can't hide behind xfail.txt.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

class Expectation extends Error {}

function expect(cond, message) {
    if (!cond) throw new Expectation(message);
}

// Playwright: $TW_E2E_PLAYWRIGHT, else this repo's node_modules, else nb-web-tests' copy.
function loadPlaywright() {
    const candidates = [
        process.env.TW_E2E_PLAYWRIGHT,
        path.join(__dirname, '..', '..', 'node_modules', 'playwright'),
        path.join(os.homedir(), 'dev', 'nb-web-tests', 'e2e', 'node_modules', 'playwright'),
    ].filter(Boolean);
    for (const c of candidates) {
        if (fs.existsSync(path.join(c, 'package.json'))) return require(c);
    }
    throw new Error('Playwright not found; set TW_E2E_PLAYWRIGHT to its package folder');
}

// Refuse anything that could be the live server or the real task database.
function guard() {
    const port = process.env.TW_WEB_PORT || '';
    const rc   = process.env.TASKRC || '';
    const data = process.env.TASKDATA || '';
    const sets = process.env.TW_WEB_SETTINGS || '';   // its own settings.json, not the folder's
    if (!port || port === '5000' || !rc.includes('/tw-web-scratch.') ||
        data.startsWith(path.join(os.homedir(), '.task')) || !sets.includes('/tw-web-scratch.')) {
        throw new Error(`not a scratch server (port ${port}, TASKRC ${rc}); run through tests/e2e/run.py`);
    }
}

const B = `http://localhost:${process.env.TW_WEB_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function task(...args) {
    guard();
    return execFileSync('task', ['rc.verbose=nothing', ...args], { encoding: 'utf8', env: process.env });
}

// Holidays as tw-holidata writes them, appended to the scratch taskrc for one check and taken
// out again after it (run.py re-seeds the data between checks, not the taskrc).
// days: [[name, offsetFromToday, lastOffset?, moment?]] or [[name, 'YYYYMMDD']];
// moment {kind: 'moon'|'season'|'mine', time: 'HH:MM' local} makes it a tw-events entry (.kind, .at UTC);
// {kind: 'mine'} with no time is one of your own all-day events
async function withHolidays(days, fn) {
    guard();
    const rc = process.env.TASKRC;
    const before = fs.readFileSync(rc, 'utf8');
    const key = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
        return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
    const lines = days.flatMap(([name, a, b, moment], i) => {
        const k = `holiday.hde2e${i}`;
        const first = typeof a === 'string' ? a : key(a);
        if (moment && !moment.time) return [`${k}.name=${name}`, `${k}.date=${first}`, `${k}.kind=${moment.kind}`];
        if (moment) {
            const d = new Date(+first.slice(0, 4), +first.slice(4, 6) - 1, +first.slice(6, 8),
                               ...moment.time.split(':').map(Number));
            const at = d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
            return [`${k}.name=${name}`, `${k}.date=${first}`, `${k}.kind=${moment.kind}`, `${k}.at=${at}`];
        }
        return b === undefined ? [`${k}.name=${name}`, `${k}.date=${first}`, `${k}.region=E2E`]
                               : [`${k}.name=${name}`, `${k}.start=${first}`, `${k}.end=${key(b)}`];
    });
    fs.writeFileSync(rc, before + lines.join('\n') + '\n');
    try { return await fn(key); } finally { fs.writeFileSync(rc, before); }
}

// recurrence-overhaul's hooks for one check: copied from its repo ($TW_E2E_RECURRENCE, else
// ~/dev/tw-recurrence_overhaul-hook) into the scratch dir, with its recurrence.rc (the r, type,
// rend… UDAs), and the taskrc put back afterwards. The hooks keep their spool and logs in
// TW_TASK_DIR (else ~/.task): the scratch data dir here, as on the scratch server.
// { hooks: false }: the UDAs alone, a station that doesn't run the hook (s5).
// Without hooks: a 2.6 station that has none (Taskwarrior 2.7's own recurrence is switched off), or
// with builtin, a 2.7 one.
async function withRecurrence(fn, { hooks: withHooks = true, builtin = false } = {}) {
    guard();
    const repo = process.env.TW_E2E_RECURRENCE || path.join(os.homedir(), 'dev', 'tw-recurrence_overhaul-hook');
    if (!fs.existsSync(path.join(repo, 'on-add_recurrence.py')))
        throw new Error(`recurrence-overhaul not found at ${repo}; set TW_E2E_RECURRENCE`);
    const rc = process.env.TASKRC;
    const before = fs.readFileSync(rc, 'utf8');
    if (!withHooks) {
        fs.writeFileSync(rc, before + `include ${path.join(repo, 'recurrence.rc')}\nrecurrence.rules=${builtin ? 1 : 0}\n`);
        try { return await fn(); } finally { fs.writeFileSync(rc, before); }
    }
    const hooks = path.join(path.dirname(rc), 'hooks');
    fs.rmSync(hooks, { recursive: true, force: true });
    fs.mkdirSync(hooks);
    for (const f of ['on-add_recurrence.py', 'on-exit_recurrence.py', 'recurrence_common_hook.py', 'recurrence_rules.py'])
        fs.copyFileSync(path.join(repo, f), path.join(hooks, f));
    for (const f of ['on-add_recurrence.py', 'on-exit_recurrence.py']) fs.chmodSync(path.join(hooks, f), 0o755);
    fs.symlinkSync('on-add_recurrence.py', path.join(hooks, 'on-modify_recurrence.py'));
    process.env.TW_TASK_DIR = process.env.TASKDATA;
    delete process.env.TW_DEBUG;
    fs.writeFileSync(rc, before + `hooks=on\nhooks.location=${hooks}\ninclude ${path.join(repo, 'recurrence.rc')}\n`);
    try { return await fn(); } finally { fs.writeFileSync(rc, before); fs.rmSync(hooks, { recursive: true, force: true }); }
}

function exportOne(filter) {
    return JSON.parse(task(filter, 'export'))[0];
}

async function cardTexts(pg, scope = '#tasks-container') {
    return pg.$$eval(`${scope} .card-desc-text`, els => els.map(e => e.textContent));
}

// A phone-sized page and its finger. The page judges a touch by the events' own times (a swipe is quick, a
// hold is long), so swipe() stamps them itself, 16 ms apart, and sends them in one go: on a busy machine the
// same swipe used to take longer than a swipe may, or its first move came after the press timer.
async function phone(pg) {
    const ctx = await pg.context().browser().newContext({ viewport: { width: 390, height: 740 }, isMobile: true,
                                                          hasTouch: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('dialog', d => d.accept());
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y, at) => cdp.send('Input.dispatchTouchEvent',
        { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }], ...(at && { timestamp: at / 1000 }) });
    // no slide running and nothing gliding on after a swipe: a touch before that is ignored, or stops the glide
    const still = () => p.evaluate(async () => {
        const at = () => [scrollX, scrollY, ...[...document.querySelectorAll('.fc-view-harness, #kb-board, #kb-board *')]
            .flatMap(e => [e.scrollTop, e.scrollLeft])].join() + (document.querySelector('.fc-view-harness, #kb-board')?.style.transform || '');
        const busy = () => (typeof _sliding !== 'undefined' && _sliding) || (typeof _kbSliding !== 'undefined' && _kbSliding);
        for (let was = null, same = 0, n = 0; same < 4 && n < 100; n++) {
            const now = at();
            same = now === was && !busy() ? same + 1 : 0;
            was = now;
            await new Promise(r => setTimeout(r, 50));
        }
    });
    async function swipe(x, y, dx, dy, steps = 8) {
        await still();
        const t0 = Date.now(), sent = [touch('touchStart', x, y, t0)];
        for (let i = 1; i <= steps; i++) sent.push(touch('touchMove', x + dx * i / steps, y + dy * i / steps, t0 + 16 * i));
        sent.push(touch('touchEnd', 0, 0, t0 + 16 * (steps + 1)));
        await Promise.all(sent);
        await still();
    }
    return { p, touch, swipe, still };
}

function check(fn) {
    (async () => {
        guard();
        const { chromium } = loadPlaywright();
        const browser = await chromium.launch();
        try {
            const ctx = await browser.newContext();
            // never the real nb-web: tw-web looks for it at its usual port where the page is
            // (localhost:5001), where yoga's container listens. A check that wants it there
            // routes it itself (a page's route wins over this one).
            await ctx.route(/^http:\/\/(localhost|127\.0\.0\.1):5001\//, r => r.abort());
            const pg = await ctx.newPage();
            pg.on('dialog', d => d.accept());
            await fn(pg);
        } finally {
            await browser.close();
        }
    })().then(
        () => { console.log('ok'); process.exit(0); },
        e => {
            const failed = e instanceof Expectation;
            console.log((failed ? 'expected: ' : 'error: ') + e.message);
            process.exit(failed ? 1 : 2);
        });
}

module.exports = { check, expect, task, exportOne, B, sleep, cardTexts, withHolidays, withRecurrence, phone, guard, playwright: loadPlaywright };
