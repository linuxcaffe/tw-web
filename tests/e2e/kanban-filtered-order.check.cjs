// Reordering Unassigned under a nav filter keeps the hidden cards' places (2026-11-23: a drag saved
// only the visible cards, so the rest lost their order). Since 2026-12-07 the filter narrows Unassigned only.
const { check, expect, exportOne, B, sleep } = require('./lib.cjs');
check(async pg => {
    const u = d => exportOne(`description:"${d}"`).uuid;
    const [beta, alpha, gamma] = ['beta home due', 'alpha work task', 'gamma home sched'].map(u);

    await pg.goto(B + '/kanban.html');
    await pg.evaluate(o => fetch('api/kanban/order', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ col: '', order: o }) }), [beta, alpha, gamma]);
    await pg.evaluate(() => window.twNav.setState({ project: 'home' }));
    await pg.reload();
    await pg.waitForSelector('.kb-col[data-col=""] .card-desc-text', { state: 'attached' });

    // the drag's result: two visible home cards swapped
    await pg.evaluate(([a, b]) => _kbReordered('', [a, b]), [gamma, beta]);
    await sleep(300);
    const saved = await pg.evaluate(() => fetch('api/kanban/order').then(r => r.json()).then(d => d.order['']));
    await pg.evaluate(() => window.twNav.setState({ project: '' }));
    expect(JSON.stringify(saved.slice(0, 3)) === JSON.stringify([gamma, alpha, beta]),
        `saved order ${JSON.stringify(saved)}, want gamma, alpha (hidden, kept in place), beta first`);
});
