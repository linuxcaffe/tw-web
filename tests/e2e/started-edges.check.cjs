// A started card shows it with its colour on the top and bottom edges, never the sides: those are the due, scheduled
// and annotated stripes, which it painted over in the dark theme (dev task 128). On the List and on Kanban.
const { check, expect, task, B } = require('./lib.cjs');
const SHOTS = process.env.TW_E2E_SHOTS || '';
check(async pg => {
    task('rc.bulk=0', '1-7', 'start');
    task('2', 'annotate', 'a note'); task('3', 'annotate', 'a note');
    await pg.setViewportSize({ width: 390, height: 800 });
    const bad = [];
    for (const url of ['/', '/kanban.html']) {
        await pg.goto(B + '/about.html');
        await pg.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await pg.goto(B + url);
        await pg.waitForSelector('.task-card.task-started', { state: 'attached' });
        for (const theme of ['light', 'dark']) {
            await pg.evaluate(t => t === 'dark' ? document.documentElement.setAttribute('data-theme', 'dark')
                                                : document.documentElement.removeAttribute('data-theme'), theme);
            const cards = await pg.$$eval('.task-card.task-started', (els, theme) => els.map(e => {
                const s = getComputedStyle(e);
                return { name: e.querySelector('.card-desc-text').textContent.trim().split(' ')[0], due: e.dataset.type || '',
                         ann: 'annotated' in e.dataset, top: s.borderTopColor, bottom: s.borderBottomColor, width: s.borderTopWidth,
                         left: s.borderLeftColor, right: s.borderRightColor };
            }));
            const LEFT = { due: 'rgb(231, 76, 60)', scheduled: 'rgb(74, 144, 226)', both: 'rgb(74, 144, 226)', '': 'rgba(0, 0, 0, 0)' };
            for (const c of cards) {
                const at = `${url} ${theme} ${c.name}`;
                if (c.left !== LEFT[c.due]) bad.push(`${at}: left is ${c.left}, not ${c.due || 'clear'}`);
                if (c.ann ? c.right === c.top || c.right === LEFT[''] : c.right !== LEFT['']) bad.push(`${at}: right is ${c.right}`);
                if (!/249, 168, 37/.test(c.top) || c.bottom !== c.top || parseFloat(c.width) < 2) bad.push(`${at}: top ${c.width} ${c.top}`);
            }
            if (SHOTS) await pg.screenshot({ path: `${SHOTS}/started-${url === '/' ? 'list' : 'kanban'}-${theme}.png`,
                                             style: '#tw-notification { visibility: hidden !important; }' });
        }
    }
    expect(!bad.length, bad.join('; '));
});
