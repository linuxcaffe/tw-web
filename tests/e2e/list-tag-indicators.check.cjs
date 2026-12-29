// A tag with tag.<tag>.indicator shows that symbol on a line, in place of its name, and its name on an open card
// (user, 2026-12-29). Tags without one show their names in both.
const fs = require('fs');
const { check, expect, task, B, sleep } = require('./lib.cjs');

check(async pg => {
    const rc = process.env.TASKRC, before = fs.readFileSync(rc, 'utf8');
    try {
        fs.writeFileSync(rc, before + 'tag.car.indicator=🚗\ntag.home.indicator=🏠\ntag.bug.indicator=B\n');
        task('1', 'modify', 'tags:car,home,zoo,bug');
        await pg.setViewportSize({ width: 1000, height: 800 });
        await pg.goto(B + '/');
        await pg.waitForSelector('.task-card');
        await pg.click('#view-list');
        await sleep(1500);
        const shown = () => pg.evaluate(() => {
            const c = [...document.querySelectorAll('#tasks-container .task-card')]
                .find(x => x.querySelector('.card-desc-text').textContent.startsWith('alpha'));
            return [...c.querySelectorAll('.card-tag, .card-ind')].filter(e => e.offsetWidth)
                .map(e => e.textContent + (e.title ? `(${e.title})` : '')).sort().join(' ');
        });
        const line = await shown();
        expect(line === '+bug +zoo 🏠(+home) 🚗(+car)', `line: ${line}`);
        if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
        await pg.click('#view-card'); await sleep(400);
        const open = await shown();
        expect(open === '+bug +car +home +zoo', `open card: ${open}`);
    } finally { fs.writeFileSync(rc, before); }
});
