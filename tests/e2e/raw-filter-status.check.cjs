// The command bar's filter takes the status that was active when it ran, unless it names one itself; the status
// buttons pressed afterwards don't change it (dev task 145, djp 2026-12-20). It used to drop status altogether,
// so a filter without one showed every status mixed.
const { check, expect, B, sleep, task, cardTexts } = require('./lib.cjs');
check(async pg => {
    task('/alpha/', 'done');                      // a completed work task beside two pending ones
    const shown = async () => (await cardTexts(pg)).map(t => t.split(' ')[0]).sort().join();
    const run = async cmd => {
        await pg.evaluate(c => window.twNav.setRawFilter(c), cmd);
        await sleep(1200);
    };
    const status = async id => { await pg.click(`.tw-status-btn[data-status="${id}"]`); await sleep(1200); };
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');

    await run('project:work');
    expect(await shown() === 'epsilon,zeta', `Pending + project:work: ${await shown()}`);
    const bar = await pg.locator('#tw-filter-bar').textContent();
    expect(/pending/i.test(bar), `the filter bar names the status it took: ${bar}`);
    await status('completed');
    expect(await shown() === 'epsilon,zeta', `the status button after it changed it: ${await shown()}`);

    await run('project:work');                    // run again, now with Completed active
    expect(await shown() === 'alpha', `Completed + project:work: ${await shown()}`);
    await run('project:work status:pending');     // named in the query: that one
    expect(await shown() === 'epsilon,zeta', `status:pending typed: ${await shown()}`);
});
