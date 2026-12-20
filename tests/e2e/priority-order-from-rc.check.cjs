// The priority order is the taskrc's uda.priority.values: a page with no order stored, or an old one,
// takes it from /api/config and sorts again by itself. No priority comes where the empty value is.
const { check, expect, B, task, cardTexts } = require('./lib.cjs');
check(async pg => {
    task('1', 'modify', 'priority:5');
    task('2', 'modify', 'priority:M');
    task('3', 'modify', 'priority:H');
    await pg.goto(B + '/');
    await pg.evaluate(() => { localStorage.setItem('tw-sort-field', 'priority');
                              localStorage.setItem('tw-sort-reverse', 'true');
                              localStorage.setItem('tw-priority-values', '5,M,H,'); });
    await pg.reload();
    await pg.waitForSelector('.card-desc-text');
    await pg.waitForFunction(() => localStorage.getItem('tw-priority-values') === '1,2,H,3,4,M,,5,6,L');
    await pg.waitForTimeout(500);
    const order = (await cardTexts(pg)).map(t => t.split(' ')[0]);
    expect(order[0] === 'gamma' && order[1] === 'beta' && order[order.length - 1] === 'alpha' && order.length > 3,
           `H, M, the ones with none, then 5: ${JSON.stringify(order)}`);
});
