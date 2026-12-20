// On a phone the List, Agenda and Kanban cards use the screen's width: they sat in a panel inside a margin, 40 px
// a side on the List (dev task 129). They keep 8 px a side, so the due, scheduled and annotated stripes show. A wide window keeps the panel. The closed side menu
// casts no shadow on the page.
const { check, expect, B } = require('./lib.cjs');
const PAGES = [['List', '/', '#tasks-container .task-card'], ['Agenda', '/agenda.html', '#tasks-container .task-card'],
               ['Kanban', '/kanban.html', '.kb-col:not(.kb-col--hidden) .task-card']];
check(async pg => {
    const bad = [];
    for (const width of [360, 1280]) {
        await pg.setViewportSize({ width, height: 740 });
        for (const [name, url, sel] of PAGES) {
            await pg.goto(B + '/about.html');
            await pg.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });   // or / reopens the last view
            await pg.goto(B + url);
            await pg.waitForSelector(sel);
            const g = await pg.evaluate(s => {
                const r = [...document.querySelectorAll(s)].map(e => e.getBoundingClientRect()).filter(x => x.width);
                const w = document.documentElement.clientWidth;
                return { left: Math.min(...r.map(x => x.left)), right: w - Math.max(...r.map(x => x.right)),
                         sideways: document.documentElement.scrollWidth - w,
                         shadow: getComputedStyle(document.getElementById('tw-side-menu')).boxShadow };
            }, sel);
            const phone = width === 360;
            if (phone ? [g.left, g.right].some(x => x < 6 || x > 9) : Math.min(g.left, g.right) < 10)
                bad.push(`${name} at ${width}: ${g.left} px left, ${g.right} px right`);
            if (g.sideways > 0) bad.push(`${name} at ${width} scrolls sideways`);
            if (g.shadow !== 'none') bad.push(`${name} at ${width}: the closed menu's shadow shows`);
        }
    }
    await pg.click('#tw-logo-btn');
    const open = await pg.evaluate(() => getComputedStyle(document.getElementById('tw-side-menu')).boxShadow);
    if (open === 'none') bad.push('the open menu has no shadow');
    expect(!bad.length, bad.join('; '));
});
