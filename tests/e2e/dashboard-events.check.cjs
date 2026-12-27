// Dashboard, Coming up: the Calendar's holidays, events and moon for the next 30 days, by day; the kinds Settings →
// Calendar hides stay out; filters leave them alone; names are text; nothing at all without entries.
const { check, expect, B, withHolidays } = require('./lib.cjs');
check(async pg => {
    const errors = []; pg.on('pageerror', e => errors.push(e.message));
    const line = async () => (await pg.innerText('#dash-events')).replace(/\s+/g, ' ').trim();
    const set = body => pg.evaluate(b => fetch('api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()), body);
    const open = async () => { await pg.goto(B + '/dashboard.html'); await pg.waitForSelector('#dash-tiles .dash-value'); };
    await open(); await pg.waitForTimeout(600);
    expect(await pg.isHidden('#dash-events'), 'nothing without entries');
    await withHolidays([['Far Off', 31], ['Gone', -1], ['Next Day', 1], ['Week Off', -2, 3], ['<i>Today</i> & all', 0],
                        ['Full Moon', 9, 0, { kind: 'moon', time: '12:05' }], ['Party', 5, 0, { kind: 'mine' }]], async key => {
        await open(); await pg.waitForSelector('#dash-events', { state: 'visible' });
        const got = await line();
        expect(/^Coming up Today <i>Today<\/i> & all Today Week Off to \w+ \w+ Tomorrow Next Day \w+,? \w+ \w+ Party \w+,? \w+ \w+ 🌕 Full Moon 12:05$/.test(got), 'coming up: ' + got);
        expect(await pg.getAttribute('#dash-coming a >> text=Party', 'href') === `calendar-planner.html?date=${key(5)}&view=day`, 'a name opens its day');
        await pg.fill('#tw-filter-input', 'no such task'); await pg.waitForTimeout(300);
        expect(await line() === got, 'a filter leaves them alone');
        await pg.setViewportSize({ width: 358, height: 760 }); await pg.waitForTimeout(200);
        expect(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'wider than a phone');
        try {
            await set({ cal_moon: false }); await open(); await pg.waitForSelector('#dash-events', { state: 'visible' });
            expect(!/Moon/.test(await line()), 'the moon is off in Settings: ' + await line());
        } finally { await set({ cal_moon: true }); }
        await pg.click('#dash-arrange'); expect(await pg.isVisible('#dash-events .dash-handle'), 'it can be arranged');
    });
    await withHolidays(Array.from({ length: 10 }, (_, i) => ['Day ' + i, i + 1]), async () => {
        await open(); await pg.waitForSelector('#dash-events', { state: 'visible' });
        expect(/Day 7 and 2 more in the next 30 days$/.test(await line()), 'the first eight: ' + await line());
    });
    expect(!errors.length, 'page errors: ' + errors);
});
