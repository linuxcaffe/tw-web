// Menu → Dashboard: the totals agree with task's, a change elsewhere shows by itself, a past day (git's record of the
// data files) shows as it was and says so, the nav bar's filters
// apply, totals and bars open the List at the same tasks, and the panels can be put in another order.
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
        await pg.click('#tw-logo-btn'); await pg.click('[data-menu="dashboard"]');
        await pg.waitForURL(/dashboard\.html/);
        await pg.waitForSelector('.trend', { state: 'attached' });
        const tile = i => pg.$eval(`#dash-tiles > :nth-child(${i}) .dash-value`, v => Number(v.textContent.replace(/\D/g, '')));
        const open = count('status:pending', '-WAITING');
        expect(open === then + 1 && await tile(1) === open, `open: ${await tile(1)}, task says ${open}`);
        expect(await tile(2) === count('status:pending', 'due.before:now'), 'overdue: ' + await tile(2));
        expect(await tile(5) === count('status:completed', 'end.after:today-84d'), 'completed: ' + await tile(5));
        expect(!(await pg.evaluate(() => window.pwned)) && !(await pg.$('.dash img')), 'task text was parsed as HTML');
        expect(await pg.isHidden('#dash-pastbar'), 'live: no bar about the past');

        // a change made elsewhere
        task('add', '--', 'made elsewhere');
        await pg.waitForFunction(() => /made elsewhere/.test(document.querySelector('#dash-recent').textContent), null, { timeout: 10000 });
        expect(await tile(1) === open + 1, 'the totals follow: ' + await tile(1));

        // the past
        await pg.click('#dash-earlier'); await pg.waitForSelector('#dash-pastbar', { state: 'visible' });
        expect(await tile(1) === open, 'three days ago: ' + await tile(1));
        await pg.click('#dash-earlier');
        await pg.waitForFunction(n => Number(document.querySelector('#dash-tiles .dash-value')?.textContent) === n, then);
        expect(/as of/.test(await pg.textContent('#dash-recentTitle')), 'the lists say which day');
        await pg.evaluate(() => scrollTo(0, 1e5));
        const at = await pg.evaluate(() => [document.querySelector('#dash-pastbar').getBoundingClientRect().top, document.querySelector('#tw-nav-bar').getBoundingClientRect().bottom]);
        expect(at[0] >= at[1] - 1 && at[0] < innerHeightOf(pg), 'the bar stays in sight under the nav bar: ' + at);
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
        const usual = 'tiles,due,recent,time,done,projects,ages';
        expect(await order() === usual, 'order: ' + await order());
        await pg.click('#dash-arrange');
        await pg.click('[data-part=ages] .dash-handle button >> nth=0');
        expect(await order() === 'tiles,due,recent,time,done,ages,projects', 'moved: ' + await order());
        const from = await (await pg.$('[data-part=projects] .dash-handle span:nth-child(2)')).boundingBox(), to = await (await pg.$('[data-part=ages] .dash-handle')).boundingBox();
        await pg.mouse.move(from.x + 5, from.y + 5); await pg.mouse.down(); await pg.mouse.move(to.x + 60, to.y + 8, { steps: 12 }); await pg.mouse.move(to.x + 20, to.y + 5, { steps: 5 }); await pg.waitForTimeout(250); await pg.mouse.up();
        await pg.waitForTimeout(250);
        expect(await order() === usual, 'dragged back: ' + await order());
        await pg.click('[data-part=due] .dash-handle button >> nth=1');
        await pg.reload(); await shows(open + 1);
        expect(await order() === 'tiles,recent,due,time,done,projects,ages', 'kept: ' + await order());
        await pg.click('#dash-arrange'); await pg.click('#dash-reset'); await pg.click('#dash-arrange');
        expect(await order() === usual && !(await pg.$('.dash-handle')), 'the usual order');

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
    }
});
function innerHeightOf(pg) { return pg.viewportSize().height; }
