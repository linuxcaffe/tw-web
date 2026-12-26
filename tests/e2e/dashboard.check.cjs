// Menu → Dashboard: the totals agree with task's, a change elsewhere shows by itself, a past day (git's record of the
// data files) shows as it was and says so, a name opens the List. A layer over the view you came from, as History is.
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
        await pg.waitForFunction(n => Number(document.querySelector('#dash-tiles .dash-value').textContent) === n, then);
        expect(/as of/.test(await pg.textContent('#dash-recentTitle')), 'the lists say which day');
        await pg.evaluate(() => scrollTo(0, 1e5));
        const at = await pg.evaluate(() => [document.querySelector('#dash-pastbar').getBoundingClientRect().top, document.querySelector('#tw-nav-bar').getBoundingClientRect().bottom]);
        expect(at[0] >= at[1] - 1 && at[0] < innerHeightOf(pg), 'the bar stays in sight under the nav bar: ' + at);
        await pg.click('#dash-today2'); await pg.waitForSelector('#dash-pastbar', { state: 'hidden' });
        expect(await tile(1) === open + 1, 'back to now');

        // project
        await pg.selectOption('#dash-project', 'dash');
        expect(await tile(1) === 1, 'one project: ' + await tile(1));

        // phone width: nothing wider than the page
        await pg.setViewportSize({ width: 358, height: 760 });
        await pg.waitForTimeout(250);
        expect(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'wider than a phone');

        // a name opens the List at that task; Escape goes back to the view it came from
        await pg.click('#dash-recent a');
        await pg.waitForSelector('.task-card');
        expect((await pg.$$('.task-card')).length === 1, 'the List shows that task');
        await pg.goto(B + '/kanban.html'); await pg.goto(B + '/dashboard.html'); await pg.waitForSelector('.trend', { state: 'attached' });
        await pg.keyboard.press('Escape'); await pg.waitForURL(/kanban\.html/);
        expect(!errors.length, 'page errors: ' + errors);
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
    }
});
function innerHeightOf(pg) { return pg.viewportSize().height; }
