// user: and group: values show as symbols at the end of a line (user, 2026-12-22): a value's own, else the
// attribute's, never a plain letter. An open card spells them out instead. The page draws them by itself
// the first time it hears of them.
const fs = require('fs');
const { check, expect, task, B, sleep } = require('./lib.cjs');

check(async pg => {
    const rc = process.env.TASKRC, before = fs.readFileSync(rc, 'utf8');
    try {
        fs.writeFileSync(rc, before + 'uda.user.type=string\nuda.group.type=string\nuda.state.indicator=K\n' +
            'uda.user.indicator=👤\nuda.user.djp.indicator=🦫\nuda.group.dev.indicator=🛠\n');
        task('1', 'modify', 'user:djp', 'group:dev', 'state:todo');
        task('2', 'modify', 'user:x" onmouseover="window.hit=1');
        await pg.setViewportSize({ width: 1000, height: 800 });
        await pg.goto(B + '/');
        await pg.waitForSelector('.task-card');
        await pg.click('#view-list');
        await sleep(1500);
        const inds = text => pg.evaluate(t => {
            const c = [...document.querySelectorAll('#tasks-container .task-card')]
                .find(x => x.querySelector('.card-desc-text').textContent.startsWith(t));
            return [...c.querySelectorAll('.card-ind')].filter(e => e.offsetWidth)
                .map(e => e.textContent + e.title + (e.hasAttribute('onmouseover') ? ' INJECTED' : ''));
        }, text);
        const alpha = await inds('alpha'), beta = await inds('beta'), gamma = await inds('gamma');
        expect(alpha.join() === '🛠group:dev,🦫user:djp', `alpha: ${JSON.stringify(alpha)}`);
        expect(beta.join() === '👤user:x" onmouseover="window.hit=1', `beta: ${JSON.stringify(beta)}`);
        expect(gamma.length === 0, `gamma: ${JSON.stringify(gamma)}`);
        if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
        await pg.click('#view-card'); await sleep(400);
        const open = await inds('alpha');
        expect(open.length === 0, `an open card repeats them: ${JSON.stringify(open)}`);
    } finally { fs.writeFileSync(rc, before); }
});
