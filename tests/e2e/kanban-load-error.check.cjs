// When the tasks can't be read (a damaged data file, say), Kanban says so. It showed empty lanes, as if there
// were no tasks (2026-12-26, found with tw-locker's messy scene).
const { check, expect, B, sleep } = require('./lib.cjs');
check(async pg => {
    const said = 'Failed to retrieve tasks: <b>Unrecognized</b> Taskwarrior file format';
    const refuse = r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: said }) });
    const tasks = /\/api\/tasks\?/;
    await pg.route(tasks, refuse);
    await pg.goto(B + '/kanban.html');
    const box = pg.locator('#kb-board .error-message');
    await box.waitFor({ timeout: 5000 });
    expect((await box.textContent()).includes(said), 'the reason, as text: ' + await box.textContent());
    expect((await box.boundingBox()).height < 120, 'a slab, not a line');
    expect(await pg.locator('.kb-col-body').count() === 0, 'no empty lanes beside it');
    expect(await pg.locator('#kb-board .tw-loading-fill').count() === 0, 'still says it is loading');
    await pg.setViewportSize({ width: 390, height: 844 });   // a phone; nothing breaks without lanes
    await sleep(300);
    await pg.setViewportSize({ width: 1280, height: 800 });
    // readable again
    await pg.unroute(tasks);
    await pg.reload();
    await pg.waitForSelector('.kb-col-body .task-card', { state: 'attached' });
    expect(await box.count() === 0, 'the error stayed');
});
