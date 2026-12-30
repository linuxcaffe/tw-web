// The Calendar's grid by keyboard: u hops between it and the Unscheduled list; there ↑ ↓ go through the tasks
// in time order, Enter opens the details, S e d x act (task-cursor.js, calendar-planner.js gridCursor).
const { check, expect, task, exportOne, B, sleep, withHolidays } = require('./lib.cjs');
const lit = pg => pg.$$eval('.tw-cursor', e => [...new Set(e.map(x => x.querySelector('.card-desc-text')?.textContent
    ?? 'grid:' + x.querySelector('[data-desc]').dataset.desc.replace(/^[^\w]+/, '')))].join('|'));
check(pg => withHolidays([['Grid Day', 0]], async () => {
    for (const id of [2, 3, 7]) task('rc.confirmation=no', 'rc.bulk=0', String(id), 'delete');
    // In a week of its own, away from the seeds and from today
    const at = (d, h) => { const x = new Date(); x.setDate(x.getDate() - (x.getDay() + 6) % 7 + 7 + d); x.setHours(h, 0, 0, 0);
        const p = n => String(n).padStart(2, '0');
        return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(h)}:00:00`; };
    task('add', 'tue nine', 'scheduled:' + at(1, 9));
    task('add', 'mon late', 'due:' + at(0, 23));
    task('add', 'mon early', 'scheduled:' + at(0, 1));
    task('add', 'mon allday', 'scheduled:' + at(0, 0));
    task('add', 'wed noon', 'scheduled:' + at(2, 12));
    task('add', 'later one', 'scheduled:' + at(8, 12));
    await pg.setViewportSize({ width: 1280, height: 700 });
    await pg.goto(B + '/calendar-planner.html');
    await pg.waitForSelector('#unplanned-tasks .task-card');
    await sleep(1500);
    const press = async (k, wait = 250) => { await pg.keyboard.press(k); await sleep(wait); };
    const inBand = () => pg.evaluate(() => { const r = document.querySelector('.tw-cursor').getBoundingClientRect(),
        s = document.querySelector('.fc-timegrid-body').closest('.fc-scroller').getBoundingClientRect();
        return r.bottom > s.top && r.top < s.bottom && r.top >= s.top - 1; });
    const column = await lit(pg);
    expect(column && !column.startsWith('grid:'), 'at first the column has the cursor: ' + column);

    await press('ArrowRight', 700);
    expect(await lit(pg) === column, 'a new week leaves the column its cursor: ' + await lit(pg));
    await press('u');
    expect(await lit(pg) === 'grid:mon allday', 'u: the first task of the week: ' + await lit(pg));
    await press('u');
    expect(await lit(pg) === column, 'u again: back where it was: ' + await lit(pg));
    await press('u');

    // Time order, whatever the order they were made in, scrolled into view
    for (const want of ['mon early', 'mon late', 'tue nine', 'wed noon', 'wed noon']) {
        await press('ArrowDown');
        expect(await lit(pg) === 'grid:' + want, `down: "${await lit(pg)}", not ${want}`);
        expect(await inBand(), want + ' is out of sight');
    }
    await press('ArrowUp');
    expect(await lit(pg) === 'grid:tue nine', 'up: ' + await lit(pg));

    // Another week and back: each keeps its own place
    await press('ArrowRight', 700);
    expect(await lit(pg) === 'grid:later one', 'the week after: ' + await lit(pg));
    await press('ArrowLeft', 700);
    expect(await lit(pg) === 'grid:tue nine', 'and back: ' + await lit(pg));
    await press('ArrowUp');             // mon late, 23:00: out of Day's opening hours
    await press('D', 700);              // Day opens on the week's first day, or today
    await press('W', 700);
    expect(await lit(pg) === 'grid:mon late' && await inBand(), 'Day and back, not in sight: ' + await lit(pg));
    await press('ArrowDown');
    await press('M', 700);
    expect(await lit(pg) === 'grid:tue nine', 'Month keeps the task: ' + await lit(pg));
    await press('W', 700);
    expect(await lit(pg) === 'grid:tue nine', 'Week again: ' + await lit(pg));

    // Enter opens the details, Enter or Esc closes them; meanwhile the grid's keys rest
    const open = () => pg.$eval('#task-detail-modal', m => getComputedStyle(m).display !== 'none');
    await press('Enter');
    expect(await open() && (await pg.textContent('#modal-task-title')) === 'tue nine', 'Enter opens the details');
    await press('ArrowDown');
    expect(await lit(pg) === 'grid:tue nine', 'the cursor moved behind the dialog');
    await press('Enter');
    expect(!await open(), 'Enter closes the details');
    await press('Enter');
    await press('Escape');
    expect(!await open(), 'Esc closes the details');
    await press('ArrowDown');
    expect(await lit(pg) === 'grid:wed noon', 'the keys are the grid\'s again after Esc: ' + await lit(pg));
    await press('ArrowUp');

    await press('S', 1500);
    expect(exportOne('description:"tue nine"').start, 'S did not start it');
    expect(await lit(pg) === 'grid:tue nine', 'after S: ' + await lit(pg));
    await press('S', 1500);
    expect(!exportOne('description:"tue nine"').start, 'S again did not stop it');
    await press('Enter');
    await press('S', 1500);
    expect(exportOne('description:"tue nine"').start && !await open(), 'S in the details did not start it');
    await press('e', 600);
    expect(await pg.$eval('#unified-task-editor', m => m.style.display === 'block'), 'e opens the editor');
    await press('Escape', 400);
    await press('d', 1500);
    expect(exportOne('description:"tue nine"').status === 'completed', 'd did not complete it');
    expect(await lit(pg) === 'grid:wed noon', 'after d, the next in time: ' + await lit(pg));
    await press('x', 1500);         // lib accepts the question
    expect(exportOne('description:"wed noon"').status === 'deleted', 'x did not delete it');
    expect(await lit(pg) === 'grid:mon late', 'after x of the last, the one before: ' + await lit(pg));

    // The mouse moves the same cursor, and takes the keys along
    const box = await (await pg.$('#unplanned-tasks .task-card')).boundingBox();
    await pg.mouse.move(box.x + 60, box.y + 40);
    await pg.mouse.move(box.x + 40, box.y + 12, { steps: 4 });
    await sleep(200);
    expect(!(await lit(pg)).startsWith('grid:') && await lit(pg), 'hover a card: ' + await lit(pg));

    // No column: the grid has the cursor
    await pg.setViewportSize({ width: 900, height: 700 });
    await sleep(500);
    expect((await lit(pg)).startsWith('grid:'), 'narrow, the grid: ' + await lit(pg));
    await press('u');
    expect((await lit(pg)).startsWith('grid:'), 'u went to a hidden column: ' + await lit(pg));
}));
