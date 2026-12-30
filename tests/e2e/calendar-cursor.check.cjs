// The Calendar's Unscheduled list has the task cursor (task-cursor.js): the arrows, S d and the mouse as on the List.
const { check, expect, task, exportOne, B, sleep, cardTexts } = require('./lib.cjs');
const at = pg => pg.$$eval('.task-card.tw-cursor .card-desc-text', e => e.map(x => x.textContent).join('|'));
check(async pg => {
    for (let i = 0; i < 20; i++) task('add', `filler ${String(i).padStart(2, '0')}`);
    await pg.setViewportSize({ width: 1280, height: 700 });
    await pg.goto(B + '/calendar-planner.html');
    await pg.waitForSelector('#unplanned-tasks .task-card');
    await sleep(1500);
    const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await pg.keyboard.press(k); await sleep(150); };
    const texts = () => cardTexts(pg, '#unplanned-tasks');
    let now = await texts();
    expect(await at(pg) === now[0], `at first: "${await at(pg)}", not "${now[0]}"`);
    await press('ArrowDown', 2);
    expect(await at(pg) === now[2], 'two down: ' + await at(pg));

    // ← → stay the calendar's, and the cursor stays put
    const title = () => pg.evaluate(() => calendar.view.currentStart.getTime());
    const t = await title();
    await press('ArrowRight');
    await sleep(600);
    expect(await title() > t && await at(pg) === now[2], '→: the next week, the same task: ' + await at(pg));
    await press('ArrowLeft');

    // The list scrolls in its own box, not the page
    await press('ArrowDown', 14);
    const seen = await pg.$eval('.task-card.tw-cursor', e => { const r = e.getBoundingClientRect(),
        b = document.getElementById('unplanned-tasks').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; });
    expect(seen && await pg.evaluate(() => scrollY) === 0, 'the cursor is out of its list');

    const mine = await at(pg);
    await press('S');
    await sleep(1500);
    expect(exportOne('description:"' + mine + '"').start, 'S did not start ' + mine);
    expect(await at(pg) === mine, 'after S: ' + await at(pg));
    now = await texts();
    const i = now.indexOf(mine);
    await press('d');
    await sleep(1500);
    expect(exportOne('description:"' + mine + '"').status === 'completed', 'd did not complete ' + mine);
    expect(await at(pg) === now[i + 1], `after d: "${await at(pg)}", not "${now[i + 1]}"`);

    // One highlight: hovering moves the frame and draws no border of its own
    await pg.evaluate(() => { document.getElementById('unplanned-tasks').scrollTop = 0; });
    const card = (await pg.$$('#unplanned-tasks .task-card'))[1];
    const edge = () => card.evaluate(e => getComputedStyle(e).borderTopColor);
    const plain = await edge(), r = await card.boundingBox();
    await pg.mouse.move(r.x + 40, r.y - 60);
    await pg.mouse.move(r.x + 40, r.y + 12, { steps: 5 });
    await sleep(400);
    expect(await at(pg) === (await texts())[1], 'hover: ' + await at(pg));
    expect(await edge() === plain, 'hover still colours the card border: ' + await edge());

    // No column, no cursor: nothing unseen for the keys to act on
    await pg.setViewportSize({ width: 900, height: 700 });
    await sleep(300);
    const pending = task('status:pending', 'count').trim();
    await press('d');
    await sleep(800);
    expect(task('status:pending', 'count').trim() === pending, 'd acted on a hidden list');
    await pg.setViewportSize({ width: 1280, height: 700 });
    await sleep(300);
    expect(await at(pg) !== '', 'the column is back, the cursor is not');
});
