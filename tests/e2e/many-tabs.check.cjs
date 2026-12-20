// Many tabs (djp 2026-12-20, s5): every page holds an event stream, and a browser allows 6 connections to a
// site, so five or six tabs left open made the next page wait for ever, as if the server were down. A hidden
// page lets its stream go and takes it up again when shown. Headless tabs always count as visible, so this
// check says when one is hidden.
const { check, expect, task, B, sleep } = require('./lib.cjs');

const setHidden = (pg, hidden) => pg.evaluate(h => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

check(async pg => {
    const ctx = pg.context();
    const tabs = [];
    for (let i = 0; i < 6; i++) {
        const t = await ctx.newPage();
        await t.goto(B + '/kanban.html', { waitUntil: 'commit', timeout: 10000 });
        await t.waitForSelector('#tw-nav-bar', { timeout: 10000 });
        await sleep(400);
        await setHidden(t, true);
        tabs.push(t);
    }
    let opened = true;
    try { await pg.goto(B + '/agenda.html', { waitUntil: 'domcontentloaded', timeout: 8000 }); } catch { opened = false; }
    expect(opened, 'with six tabs in the background, the next page never loads');

    // shown again: the stream is back, so a change made elsewhere still arrives by itself
    await setHidden(tabs[0], false);
    await sleep(1500);
    task('add', 'made while watching', 'project:home', 'state:todo');
    await tabs[0].waitForFunction(() => document.body.textContent.includes('made while watching'), null, { timeout: 15000 })
        .catch(() => expect(false, 'a tab shown again no longer hears of changes'));
    for (const t of tabs) await t.close();
});
