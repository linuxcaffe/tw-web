// Menu → Dashboard: the totals agree with task's, a change elsewhere shows by itself, a past day (git's record of the
// data files) shows as it was and says so, the nav bar's filters
// apply, totals and bars open the List at the same tasks, the panels can be put in another order, and dashboard.rc
// chooses them and adds your own; smart-nag's pick follows the filters.
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { check, expect, task, B } = require('./lib.cjs');

check(async pg => {
    const data = process.env.TASKDATA, repo = path.join(data, '.git'), errors = [];
    const commit = back => { const when = new Date(Date.now() - back * 864e5).toISOString();
        for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']])
            execFileSync('git', ['-C', data, ...a], { env: { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } }); };
    pg.on('pageerror', e => errors.push(e.message));
    try {
        task('log', '--', 'finished just now');
        const count = (...f) => Number(task(...f, 'count').trim());
        const then = count('status:pending', '-WAITING');
        commit(10);
        task('add', 'project:dash', 'due:yesterday', '--', '<img src=x onerror=window.pwned=1>');
        commit(3);

        await pg.goto(B + '/kanban.html'); await pg.waitForSelector('#tw-nav-bar');
        await pg.click('#tw-logo-btn');
        expect(!await pg.$('[data-menu="dashboard"]'), 'the Dashboard is a view, not a menu item');
        // the title opens it from a view or a layer, and refreshes it once there
        for (const from of ['/kanban.html', '/history.html']) {
            await pg.goto(B + from); await pg.waitForSelector('#tw-brand[title=Dashboard]'); await pg.click('#tw-brand');
            await pg.waitForURL(/dashboard\.html/);
        }
        await pg.waitForSelector('#tw-brand[title=Refresh]');
        const [asked] = await Promise.all([pg.waitForRequest(/api\/dash$/), pg.click('#tw-brand')]);
        expect(asked && /dashboard\.html/.test(pg.url()), 'the title refreshes');
        await pg.waitForSelector('.trend', { state: 'attached' });
        const tile = i => pg.$eval(`#dash-tiles > :nth-child(${i}) .dash-value`, v => Number(v.textContent.replace(/\D/g, '')));
        const open = count('status:pending', '-WAITING');
        expect(open === then + 1 && await tile(1) === open, `open: ${await tile(1)}, task says ${open}`);
        expect(await tile(2) === count('status:pending', 'due.before:now'), 'overdue: ' + await tile(2));
        expect(await tile(5) === count('status:completed', 'end.after:today-84d'), 'completed: ' + await tile(5));
        expect(!(await pg.evaluate(() => window.pwned)) && !(await pg.$('.dash img')), 'task text was parsed as HTML');
        expect(await pg.isHidden('#dash-pastbar'), 'live: no bar about the past');

        // the heading: the date, each part a way into the Calendar
        const today = await pg.evaluate(() => { const d = new Date(), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`; });
        const links = await pg.$$eval('#dash-date a', a => a.map(x => x.getAttribute('href')));
        expect(links.join() === ['day', 'month', 'week'].map(v => `calendar-planner.html?date=${today}&view=${v}`).join(), 'the date: ' + links);
        expect(/^\w+ ?\w* \w{3,4} \d+(st|nd|rd|th), \d{4}$/.test((await pg.innerText('#dash-date')).trim()), 'reads as a date: ' + await pg.innerText('#dash-date'));
        for (const [v, type] of [['week', 'timeGridWeek'], ['day', 'timeGridDay'], ['month', 'dayGridMonth']]) {
            await pg.click(`#dash-date a[href$="view=${v}"]`); await pg.waitForSelector(`.fc-${type}-view`);
            expect(await pg.evaluate(() => Object.keys(_zoomAt).every(k => _zoomAt[k] === _zoomConf(k).default)), v + ' opened zoomed');
            await pg.goBack(); await pg.waitForSelector('.trend', { state: 'attached' });
        }

        // a change made elsewhere
        task('add', '--', 'made elsewhere');
        await pg.waitForFunction(() => /made elsewhere/.test(document.querySelector('#dash-recent').textContent), null, { timeout: 10000 });
        expect(await tile(1) === open + 1, 'the totals follow: ' + await tile(1));

        // the past
        await pg.click('#dash-earlier'); await pg.waitForSelector('#dash-pastbar', { state: 'visible' });
        expect(await tile(1) === open, 'three days ago: ' + await tile(1));
        await pg.click('#dash-earlier');
        await pg.waitForFunction(n => Number(document.querySelector('#dash-tiles .dash-value')?.textContent) === n, then);
        expect(!(await pg.$$eval('#dash-date a', a => a.map(x => x.getAttribute('href')))).join().includes(today), 'the heading is the past day');
        expect(/as of/.test(await pg.textContent('#dash-recentTitle')), 'the lists say which day');
        await pg.evaluate(() => scrollTo(0, 1e5));
        const stacked = async () => { await pg.evaluate(() => scrollTo(0, 1e5)); return pg.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), [n, c, p] = ['#tw-nav-bar', '#tw-btn-bar', '#dash-pastbar'].map(r);
            return scrollY > 100 && Math.abs(n.top) < 1 && Math.abs(c.top - n.bottom) < 1 && Math.abs(p.top - c.bottom) < 1; }); };
        const wide = pg.viewportSize();
        expect(await stacked(), 'nav bar, contexts and the bar about the past stay in sight, one under the other');
        await pg.setViewportSize({ width: 358, height: 760 }); await pg.waitForTimeout(250);
        expect(await stacked(), 'on a phone too');
        await pg.setViewportSize({ width: 760, height: 358 }); await pg.waitForTimeout(250); await pg.evaluate(() => scrollTo(0, 1e5));
        expect(await pg.evaluate(() => document.querySelector('#tw-btn-bar').getBoundingClientRect().bottom < 0
            && Math.abs(document.querySelector('#dash-pastbar').getBoundingClientRect().top - document.querySelector('#tw-nav-bar').getBoundingClientRect().bottom) < 1), 'a low screen keeps the room');
        await pg.setViewportSize(wide); await pg.waitForTimeout(250);
        await pg.click('#dash-today2'); await pg.waitForSelector('#dash-pastbar', { state: 'hidden' });
        expect(await tile(1) === open + 1, 'back to now');

        // the nav bar's filters: project in the page, the command bar's by task, on past days too
        const shows = n => pg.waitForFunction(n => Number(document.querySelector('#dash-tiles .dash-value')?.textContent) === n, n, { timeout: 8000 });
        await pg.fill('#tw-project-input', 'dash'); await shows(1);
        await pg.fill('#tw-project-input', ''); await shows(open + 1);
        await pg.evaluate(() => twNav.setRawFilter('project:dash')); await shows(1);
        expect(!/Pending/.test(await pg.textContent('#tw-filter-bar')), 'the page shows every status, so the bar names none');
        await pg.click('#dash-earlier'); await shows(1);
        await pg.click('#dash-earlier'); await shows(0);
        await pg.click('#dash-today2'); await shows(1);

        // a total opens the List at the same tasks, the filter with it
        await pg.click('#dash-tiles a >> nth=1');
        await pg.waitForSelector('.task-card');
        expect((await pg.$$('.task-card')).length === 1, 'Overdue in the List, filtered: ' + (await pg.$$('.task-card')).length);
        await pg.evaluate(() => twNav.clearRawFilter());
        await pg.goto(B + '/dashboard.html'); await shows(open + 1);
        for (const part of ['projects', 'ages', 'done']) {
            const [n, href] = await pg.$eval(`[data-part=${part}] svg a`, a => [Number(/: (\d+),/.exec(a.getAttribute('aria-label'))[1]), a.getAttribute('href')]);
            const f = new URLSearchParams(href.split('?')[1]).get('rawfilter');
            expect(count(...f.split(' ')) === n, `${part}: the page says ${n}, task says ${count(...f.split(' '))} for ${f}`);
        }

        // arrange: overdue comes right after the totals; a move is kept; the usual order comes back
        const order = () => pg.$$eval('[data-part]', p => p.map(x => x.dataset.part).join());
        const usual = 'nag,tiles,events,due,recent,time,done,projects,ages';
        expect(await order() === usual, 'order: ' + await order());
        await pg.click('#dash-arrange');
        await pg.click('[data-part=ages] .dash-handle button >> nth=0');
        expect(await order() === 'nag,tiles,events,due,recent,time,done,ages,projects', 'moved: ' + await order());
        const from = await (await pg.$('[data-part=projects] .dash-handle span:nth-child(2)')).boundingBox(), to = await (await pg.$('[data-part=ages] .dash-handle')).boundingBox();
        await pg.mouse.move(from.x + 5, from.y + 5); await pg.mouse.down(); await pg.mouse.move(to.x + 60, to.y + 8, { steps: 12 }); await pg.mouse.move(to.x + 20, to.y + 5, { steps: 5 }); await pg.waitForTimeout(250); await pg.mouse.up();
        await pg.waitForTimeout(250);
        expect(await order() === usual, 'dragged back: ' + await order());
        await pg.click('[data-part=due] .dash-handle button >> nth=1');
        await pg.reload(); await shows(open + 1);
        expect(await order() === 'nag,tiles,events,recent,due,time,done,projects,ages', 'kept: ' + await order());
        await pg.click('#dash-arrange'); await pg.click('#dash-reset'); await pg.click('#dash-arrange');
        expect(await order() === usual && !(await pg.$('.dash-handle')), 'the usual order');

        // dashboard.rc: your own panels, which the filters and past days apply to, and which panels there are
        fs.mkdirSync(path.join(data, 'config'), { recursive: true });
        fs.writeFileSync(path.join(data, 'config/dashboard.rc'), `dashboard.panels = tiles, mine, due, bad, finished, recent, nope
dashboard.panel.mine.title = <b>Mine</b>
dashboard.panel.mine.filter = project:dash or description.has:elsewhere
dashboard.panel.mine.limit = 1
dashboard.panel.finished.filter = status:completed
dashboard.panel.bad.filter = project:x and (
`);
        await pg.reload(); await shows(open + 1);
        const own = (id, re) => pg.waitForFunction(([id, re]) => new RegExp(re).test(document.querySelector('#dash-own-' + id)?.textContent), [id, re], { timeout: 8000 });
        const visible = () => pg.$$eval('[data-part]', p => p.filter(x => x.offsetParent).map(x => x.dataset.part).join());
        await own('mine', '^<b>Mine</b>2.*and 1 more');
        expect(await visible() === 'tiles,mine,due,bad,finished,recent', 'chosen: ' + await visible());
        await own('finished', 'finished just now'); await own('bad', "doesn't work: .+");
        expect(/no panel called nope/.test(await pg.textContent('#dash-rcnote')), 'the mistake is named');
        const link = new URLSearchParams((await pg.getAttribute('#dash-own-mine h2 a', 'href')).split('?')[1]).get('rawfilter');
        expect(count(...link.split(' ')) === 2, 'its title opens the List at them: ' + link);
        await pg.fill('#tw-project-input', 'dash'); await own('mine', 'Mine</b>1'); await pg.fill('#tw-project-input', '');
        await own('mine', 'Mine</b>2');
        fs.appendFileSync(path.join(data, 'config/dashboard.rc'), 'dashboard.panels = time, mine\n');
        await pg.reload(); await own('mine', 'Mine</b>2');
        await pg.click('#dash-earlier'); await own('mine', 'Mine</b>1');
        await pg.click('#dash-earlier'); await own('mine', 'No tasks here');
        await pg.click('#dash-today'); await own('mine', 'Mine</b>2');
        fs.rmSync(path.join(data, 'config/dashboard.rc'));
        await pg.reload(); await shows(open + 1); await pg.waitForSelector('.trend');
        expect(await visible() === usual.replace('nag,', '').replace('events,', ''), 'without the file, as before: ' + await visible());

        // the nag: smart-nag's first pick among what the filters leave, › the next; not on past days; none without smart-nag
        expect(await pg.isHidden('#dash-nag'), 'no nag without smart-nag');
        fs.mkdirSync(path.join(data, 'scripts'), { recursive: true });
        fs.copyFileSync(path.join(__dirname, '../fixtures/tw_condition_lib.py'), path.join(data, 'scripts/tw_condition_lib.py'));
        fs.writeFileSync(path.join(data, 'config/smart-nag.rc'), `condition.late.filter = +PENDING due.before:today
condition.late.msg = task <id> "<description>" is <due.age> overdue!
condition.late.sort = due+
condition.any.filter = +PENDING
condition.any.msg = task <id> "<description>" is one of {count}
condition.any.sort = urgency-
`);
        await pg.reload(); await pg.waitForSelector('#dash-nag', { state: 'visible' });
        const line = async () => (await pg.innerText('#dash-nagline')).replace(/\s+/g, ' ');
        const nags = re => pg.waitForFunction(re => new RegExp(re).test(document.querySelector('#dash-nagline').innerText.replace(/\s+/g, ' ')), re, { timeout: 8000 });
        const top = await line(); expect(/ is \d+\w+ overdue! ›$/.test(top), 'the nag: ' + top);
        await pg.click('#dash-nagline button'); expect(await line() !== top, 'the next one: ' + await line());
        await pg.fill('#tw-filter-input', 'elsewhere'); await nags('^● made elsewhere is one of 1$');
        await pg.fill('#tw-filter-input', 'no such task'); await nags('^Nothing to nag about');
        await pg.fill('#tw-filter-input', ''); await nags('overdue!');
        expect(await line() === top, 'a new filter starts at the top: ' + await line());
        await pg.evaluate(() => twNav.setRawFilter('project:dash')); await nags('<img src=x onerror=window.pwned=1> is 1d overdue!$');
        expect(!(await pg.evaluate(() => window.pwned)), 'task text was parsed as HTML');
        await pg.evaluate(() => twNav.clearRawFilter()); await shows(open + 1);
        await pg.waitForSelector('#dash-time:not(.busy)'); await pg.click('#dash-earlier'); await pg.waitForSelector('#dash-nag', { state: 'hidden' });
        await pg.click('#dash-today2'); await pg.waitForSelector('#dash-nag', { state: 'visible' });

        // phone width: nothing wider than the page
        await pg.setViewportSize({ width: 358, height: 760 });
        await pg.waitForTimeout(250);
        expect(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'wider than a phone');

        // a name opens the List at that task
        await pg.click('#dash-recent a');
        await pg.waitForSelector('.task-card');
        expect((await pg.$$('.task-card')).length === 1, 'the List shows that task');
        expect(!errors.length, 'page errors: ' + errors);
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
        for (const f of ['config/dashboard.rc', 'config/smart-nag.rc', 'scripts/tw_condition_lib.py']) fs.rmSync(path.join(data, f), { force: true });
    }
});
