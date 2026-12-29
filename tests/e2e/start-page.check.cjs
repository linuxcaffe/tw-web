// What tw-web opens on (djp 2026-12-29): where you left off, or the view named in Settings → Appearance →
// Start page, this browser's own. The List link, a reload and an address with a filter still get the List.
const { check, expect, B } = require('./lib.cjs');
check(async p => {
    const page = () => new URL(p.url()).pathname.slice(1) || 'index.html';
    const open = async (path = '/') => { await p.goto('about:blank'); await p.goto(B + path); await p.waitForSelector('#tw-nav-bar'); return page(); };
    const choose = async v => {
        if (!await p.$('#tws-start-page')) {
            await p.click('#tw-logo-btn'); await p.click('[data-menu="settings"]');
            await p.waitForSelector('#tws-start-page', { state: 'attached' });
        }
        await p.$eval('#tws-start-page', (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    };
    await open('/kanban.html');
    expect(await open() === 'kanban.html', `left off on Kanban, opened on ${page()}`);
    for (const v of ['dashboard.html', 'agenda.html', 'calendar-planner.html', 'kanban.html']) {
        await open('/agenda.html');
        await choose(v);
        expect(await open() === v, `start page ${v}, opened on ${page()}`);
    }
    await choose('dashboard.html');
    expect(await open('/?rawfilter=%2Bwork') === 'index.html', `an address with a filter went to ${page()}`);
    await open('/agenda.html');
    await p.click('a:text-is("List")');
    await p.waitForSelector('#tasks-container');
    expect(page() === 'index.html', `the List link went to ${page()}`);
    await p.reload(); await p.waitForSelector('#tw-nav-bar');
    expect(page() === 'index.html', `reloading the List went to ${page()}`);
    await choose('index.html');
    await open('/kanban.html');
    expect(await open() === 'index.html', `start page List, opened on ${page()}`);
    await choose('');
    await open('/agenda.html');
    expect(await open() === 'agenda.html', `back to where you left off, opened on ${page()}`);
});
