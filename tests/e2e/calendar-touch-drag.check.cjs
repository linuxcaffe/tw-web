// Touch drag on a phone (user 2026-10-24: "after grabbing a task to move it, and dragging it up or
// down, the timescale will drag with it", in all three views, in Brave). FullCalendar starts an event
// drag only after a long press; a real finger wobbles a few px during it, which used to start the
// page's own scroll, and once that runs FullCalendar can't stop it. A hold with a wobble must drag
// the task with the page staying put, in Week, Day and Month; a quick swipe over a task must still scroll.
const { check, expect, task, phone, B, sleep } = require('./lib.cjs');
check(async pg => {
    // The only task there is: with others, a reload between looking and touching could swap two at the same
    // hour, and the finger took the wrong one. One at 21:00 can't go 150 px down: nothing moved (2026-12-29).
    task('rc.confirmation=no', 'rc.bulk=0', 'status:pending', 'delete');
    task('add', 'scheduled:today+10h', '--', 'Drag me');
    const { p, touch } = await phone(pg);
    async function gesture(view, hold, wobble) {
        await p.goto(B + '/calendar-planner.html');
        await p.waitForSelector('.fc-event:not(.layer-event)');
        await p.evaluate(v => calendar.changeView(v), view);
        await sleep(300);
        await p.$eval('.fc-event:not(.layer-event)', e => e.scrollIntoView({ block: 'center' }));
        await sleep(500);
        const ev = await p.$eval('.fc-event:not(.layer-event)', e => { const r = e.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + 8 }; });
        const before = await p.evaluate(() => scrollY);
        // 150 px down; in Month one week, up from the lower half of the screen: below the last week is no day
        const row = await p.evaluate(() => document.querySelector('.fc-daygrid-day')?.offsetHeight);
        const dy = view !== 'dayGridMonth' ? 150 : ev.y > 370 ? -row : row;
        const down = i => touch('touchMove', ev.x, ev.y + dy * i / 15);
        if (hold) {
            await touch('touchStart', ev.x, ev.y);
            // a finger is never still: back and forth by `wobble` px, until the task is grabbed
            for (let t = 0; t < 100 && (t < hold / 50 || !await p.evaluate(() => _fcDragging)); t++) {
                await touch('touchMove', ev.x + (t % 2 ? wobble / 2 : 0), ev.y + (t % 2 ? wobble : 0));
                await sleep(50);
            }
            for (let i = 1; i <= 15; i++) { await down(i); await sleep(40); }
        } else {             // quick: the first moves go with the touch, before the press timer can run out
            await Promise.all([touch('touchStart', ev.x, ev.y), down(1), down(2), down(3)]);
            for (let i = 4; i <= 15; i++) { await down(i); await sleep(40); }
            await p.waitForFunction(y => scrollY < y - 50, before, { timeout: 3000 }).catch(() => {});
        }
        const during = await p.evaluate(() => ({ y: scrollY, mirror: !!document.querySelector('.fc-event-mirror, .fc-event-dragging') }));
        // the answer, not just the request: a write still on its way would undo the reset below
        const put = p.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/modify'), { timeout: hold ? 10000 : 2000 })
            .then(r => r.request(), () => null);
        await touch('touchEnd');
        return { scrolled: during.y - before, mirror: during.mirror, put: await put };
    }

    for (const view of ['timeGridWeek', 'timeGridDay', 'dayGridMonth']) {
        const drag = await gesture(view, 500, 8);
        expect(drag.mirror, `${view}: a 500 ms hold did not start a drag`);
        expect(Math.abs(drag.scrolled) < 5, `${view}: the page scrolled ${drag.scrolled} px during the drag`);
        expect(drag.put, `${view}: the task was not moved`);
        if (view !== 'dayGridMonth')
            expect(/"scheduled":"\d{4}-\d\d-\d\dT1[1-9]:/.test(drag.put.postData()),
                   `${view}: the task was not moved later: ${drag.put.postData()}`);
        task('rc.confirmation=no', 'Drag', 'modify', 'scheduled:today+10h');
    }

    const swipe = await gesture('timeGridWeek', 0, 0);
    expect(!swipe.mirror && !swipe.put, 'a quick swipe over a task dragged it');
    expect(swipe.scrolled < -50, `a quick swipe did not scroll the page (${swipe.scrolled} px)`);
});
