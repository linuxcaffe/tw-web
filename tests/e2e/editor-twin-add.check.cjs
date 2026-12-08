// A double tap on + gives one Add dialog that stays open and closes with Cancel, on a slow
// server too (the template still loading when the taps land used to build a second dialog
// whose buttons were never bound). A second Add while one is open keeps what's typed.
const { check, expect, B, sleep } = require('./lib.cjs');
const state = pg => pg.evaluate(() => ({
    modals:  document.querySelectorAll('.task-editor-modal').length,
    visible: [...document.querySelectorAll('.task-editor-modal')].filter(m => getComputedStyle(m).display !== 'none').length,
    forms:   document.querySelectorAll('#task-editor-form').length,
    tmpls:   document.querySelectorAll('template#task-editor-modal').length,
}));
const one = (c, what) => expect(c.modals === 1 && c.forms === 1 && c.tmpls === 1 && c.visible === 1,
                                 `${what}: ${JSON.stringify(c)}`);
async function dbl(pg, gap) {
    const b = await pg.locator('#tw-add-btn').boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await pg.mouse.click(x, y); await sleep(gap); await pg.mouse.click(x, y);
}
check(async pg => {
    await pg.setViewportSize({ width: 400, height: 760 });
    for (const page of ['/', '/kanban.html', '/agenda.html', '/calendar-planner.html']) {
        // fast server: the second tap lands on the backdrop of the dialog the first opened
        await pg.goto(B + page);
        await sleep(800);
        await dbl(pg, 120);
        await sleep(500);
        one(await state(pg), `${page} double tap`);
        await pg.fill('#task-editor-description', 'half typed');
        await pg.evaluate(() => document.dispatchEvent(new CustomEvent('tw-open-add')));   // `a`
        await sleep(300);
        expect(await pg.inputValue('#task-editor-description') === 'half typed', `${page}: a second Add cleared the form`);
        await pg.click('#task-editor-cancel');
        await sleep(300);
        expect((await state(pg)).visible === 0, `${page}: Cancel didn't close it`);
    }

    // slow server: both taps land before the template does
    await pg.route(/task-editor-templates\.html/, async r => { await sleep(2000); await r.continue(); });
    await pg.goto(B + '/', { waitUntil: 'domcontentloaded' });
    await pg.waitForSelector('#tw-add-btn');
    await dbl(pg, 900);
    await sleep(3500);
    one(await state(pg), 'slow double tap');
    await pg.click('#task-editor-cancel');
    await sleep(300);
    expect((await state(pg)).visible === 0, `slow: Cancel didn't close it: ${JSON.stringify(await state(pg))}`);
});
