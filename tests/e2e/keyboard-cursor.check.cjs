// The task cursor (task-cursor.js): one task lit from the start, the arrows move it, the keys act on it.
const { check, expect, task, exportOne, B, sleep, cardTexts } = require('./lib.cjs');
const at = pg => pg.$$eval('.task-card.tw-cursor .card-desc-text', e => e.map(x => x.textContent).join('|'));
check(async pg => {
    const asked = [];
    pg.on('dialog', d => asked.push(d.message()));
    for (let i = 0; i < 30; i++) task('add', `filler ${String(i).padStart(2, '0')}`);
    await pg.setViewportSize({ width: 1000, height: 600 });
    await pg.goto(B + '/kanban.html');
    await pg.waitForSelector('.task-card', { state: 'attached' });
    await pg.keyboard.press('L');
    await pg.waitForSelector('#tasks-container .task-card');
    await sleep(1500);
    const names = await cardTexts(pg);
    expect(await at(pg) === names[0], `at first: "${await at(pg)}", not the top task "${names[0]}"`);

    const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await pg.keyboard.press(k); await sleep(150); };
    await press('ArrowDown', 2);
    expect(await at(pg) === names[2], `two down: ${await at(pg)}`);
    await press('ArrowUp', 5);
    expect(await at(pg) === names[0], `up stops at the top: ${await at(pg)}`);

    // Card view and line view: Enter opens and closes; the button the mouse left focused doesn't take it
    const cls = () => pg.$eval('.task-card.tw-cursor', e => e.className);
    await press('Enter');
    expect(/collapsed/.test(await cls()), 'Enter in card view: ' + await cls());
    await press('Enter');
    expect(!/collapsed/.test(await cls()), 'Enter again: ' + await cls());
    await pg.click('#view-list');
    await press('Enter');
    expect(/expanded/.test(await cls()), 'Enter in line view: ' + await cls());

    // S starts and stops; the cursor stays with its task, open as it was, wherever the sort puts it
    await press('ArrowDown', 1);
    await press('Enter');
    const mine = await at(pg);
    await press('S');
    await sleep(1500);
    expect(exportOne('description:"' + mine + '"').start, 'S did not start ' + mine);
    expect(await at(pg) === mine && /expanded/.test(await cls()), `after S: "${await at(pg)}" ${await cls()}`);
    await press('S');
    await sleep(1500);
    expect(!exportOne('description:"' + mine + '"').start, 'S again did not stop it');

    // e edits; Escape comes back to the task, not to the menu button
    await press('e');
    await pg.waitForSelector('#unified-task-editor', { state: 'visible' });
    await sleep(500);
    await pg.evaluate(() => document.activeElement.blur());
    await press('d');
    expect(exportOne('description:"' + mine + '"').status === 'pending', 'd behind the open dialog completed the task');
    await press('Escape');
    expect(!(await pg.isVisible('#unified-task-editor')), 'Escape left the editor open');
    const was = await cls();
    await press('Enter');
    expect(!(await pg.$('#tw-side-menu.open')), 'Enter after the editor opened the menu');
    expect(await cls() !== was, 'Enter after the editor did nothing');

    // d completes, x deletes (after asking); the next task is then lit
    let now = await cardTexts(pg), i = now.indexOf(mine);
    await press('d');
    await sleep(1500);
    expect(exportOne('description:"' + mine + '"').status === 'completed', 'd did not complete ' + mine);
    expect(await at(pg) === now[i + 1], `after d: "${await at(pg)}", not the next one "${now[i + 1]}"`);
    const gone = now[i + 1];
    await press('x');
    await sleep(1500);
    expect(asked.length === 1 && exportOne('description:"' + gone + '"').status === 'deleted', 'x: asked ' + asked);
    expect(await at(pg) === now[i + 2], `after x: "${await at(pg)}"`);

    // Down the page: always in sight, clear of the nav bar; scrolled away, no key acts on it unseen
    const seen = () => pg.$eval('.task-card.tw-cursor', e => { const r = e.getBoundingClientRect();
        return r.top >= document.getElementById('tw-nav-bar').getBoundingClientRect().bottom - 1 && r.bottom <= innerHeight + 1; });
    await press('ArrowDown', 25);
    expect(await seen(), 'the cursor went out of sight');
    await press('ArrowUp', 12);
    expect(await seen(), 'on the way up it is under the nav bar');
    const far = await at(pg);
    await pg.evaluate(() => scrollTo(0, 0));
    await sleep(200);
    await press('d');
    await sleep(800);
    expect(exportOne('description:"' + far + '"').status === 'pending' && await seen(), 'd acted on a task out of sight');

    // S on a task far down: the sort takes it up the page, and the view goes with it
    await press('ArrowDown', 25);
    const low = await at(pg);
    await press('S');
    await sleep(1500);
    expect(await at(pg) === low && await seen(), 'after S the task is out of sight: ' + await at(pg));
    await press('S');
    await sleep(1500);

    // The mouse moves the same cursor: one task lit, never two
    await pg.evaluate(() => scrollTo(0, 0));
    await sleep(200);
    const boxes = await pg.$$('#tasks-container .task-card');
    const r = await boxes[3].boundingBox();
    await pg.mouse.move(r.x + 50, r.y - 20);
    await pg.mouse.move(r.x + 50, r.y + 8, { steps: 4 });
    await sleep(100);
    now = await cardTexts(pg);
    expect(await at(pg) === now[3], `hover: "${await at(pg)}", not "${now[3]}"`);

    // A new filter starts from its top
    await press('Escape');
    await pg.fill('#tw-filter-input', 'kanban');
    await sleep(900);
    expect(await at(pg) === (await cardTexts(pg))[0], 'after filtering: ' + await at(pg));
    await press('d');
    expect((await pg.inputValue('#tw-filter-input')).endsWith('d'), 'd in an input is a letter');
    await pg.fill('#tw-filter-input', '');
    await sleep(900);

    // Agenda and Kanban have it too
    await press('Escape');
    await press('A');
    await pg.waitForSelector('#tasks-container .task-card');
    await sleep(1000);
    expect(await at(pg) === (await cardTexts(pg))[0], 'Agenda: ' + await at(pg));
    await press('K');
    await pg.waitForSelector('#kb-board .task-card', { state: 'attached' });
    await sleep(1000);
    const lane = () => pg.$$eval('.kb-col--focused .card-desc-text', e => e.map(x => x.textContent));
    await press('ArrowLeft', 6);
    let l = await lane();
    expect(l.length > 1 && await at(pg) === l[0], `Kanban: "${await at(pg)}" of ${l.slice(0, 3)}`);
    await press('ArrowDown');
    expect(await at(pg) === l[1], 'Kanban down: ' + await at(pg));
    await press('ArrowRight');
    l = await lane();
    expect(await at(pg) === (l[0] || ''), `next lane: "${await at(pg)}" of ${l}`);
    await press('ArrowLeft');
    expect(await at(pg) === (await lane())[1], 'back in the lane, where it was: ' + await at(pg));

    await press('!');
    await pg.waitForURL(/dashboard/, { timeout: 4000 }).catch(() => {});
    expect(/dashboard/.test(pg.url()), '! did not open the Dashboard: ' + pg.url());
});
