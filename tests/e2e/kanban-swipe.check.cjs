// A decided sideways swipe on the Kanban board moves to the next or previous lane, as on the Calendar
// (user 2026-11-23). A short flick, a mostly vertical swipe and a held card dragged sideways don't;
// past the last lane it springs back.
const { check, expect, phone, B, sleep } = require('./lib.cjs');
check(async pg => {
    const { p, touch, swipe, still } = await phone(pg);
    const lane = () => p.$eval('.kb-col--focused', e => e.dataset.col);
    const shown = () => p.$$eval('.kb-col:not(.kb-col--hidden)', els => els.map(e => e.dataset.col).join());
    await p.goto(B + '/kanban.html');
    await p.waitForSelector('.kb-col[data-col="todo"] .card-desc-text');
    const y = 600;   // below the cards
    expect(await lane() === 'todo', `opens on ${await lane()}`);

    await swipe(300, y, -200, 10);
    expect(await lane() === 'started' && await shown() === 'started',
        `a swipe to the left went to ${await lane()} (showing ${await shown()}), not started`);
    await swipe(100, y, 200, -10);
    expect(await lane() === 'todo' && await shown() === 'todo', `a swipe to the right went to ${await lane()}`);

    // and one that starts on a card
    await swipe(300, 400, -200, 10);
    expect(await lane() === 'started', `a swipe on a card went to ${await lane()}, not started`);
    await swipe(100, y, 200, -10);

    await swipe(200, y, -40, 0);
    expect(await lane() === 'todo', 'a 40 px flick changed the lane');
    await swipe(200, 400, -90, 200);
    expect(await lane() === 'todo', 'a mostly vertical swipe changed the lane');

    // past the last lane: nothing to go to, and the board springs back
    await p.evaluate(() => _kbSetFocus(document.querySelectorAll('.kb-col').length - 1));
    await sleep(200);
    const last = await lane();
    await swipe(300, y, -200, 0);
    expect(await lane() === last, `a swipe past the last lane went to ${await lane()}`);
    const tf = await p.$eval('#kb-board', e => e.style.transform);
    expect(!tf, `the board stayed shifted (${tf})`);

    // a held card dragged sideways is a drag, not a swipe
    await p.evaluate(() => _kbSetFocus([...document.querySelectorAll('.kb-col')].findIndex(c => c.dataset.col === 'todo')));
    await sleep(200);
    const card = await p.$eval('.kb-col[data-col="todo"] .task-card', e => { const r = e.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + 10 }; });
    await touch('touchStart', card.x, card.y);
    await sleep(400);
    for (let i = 1; i <= 12; i++) { await touch('touchMove', card.x - 5 * i, card.y); await sleep(16); }
    await touch('touchEnd');
    await still();
    expect(await lane() === 'todo', `dragging a held card sideways changed the lane to ${await lane()}`);
});
