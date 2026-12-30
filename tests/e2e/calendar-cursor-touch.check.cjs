// The task cursor on the grid follows the keys only: on a phone, a new week by the buttons or a swipe leaves the
// page scrolled where it was (the page used to go to the cursor's task, which a finger never sees).
const { check, expect, task, phone, B, sleep } = require('./lib.cjs');
check(async pg => {
    task('add', 'next week early', 'scheduled:today+7d+1h');
    const { p } = await phone(pg);
    await p.goto(B + '/calendar-planner.html');
    await p.waitForSelector('.fc-timegrid-event');
    await sleep(1500);
    const was = await p.evaluate(() => scrollY);
    expect(was > 200, 'the page opens at the start hour: ' + was);
    await p.evaluate(() => calendar.next());
    await sleep(800);
    const now = await p.evaluate(() => scrollY);
    expect(Math.abs(now - was) < 40, `a new week scrolled the page from ${was} to ${now}`);
});
