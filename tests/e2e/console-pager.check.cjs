// Task info in the console, through less (Taskwarrior 2.7's pager.info): it starts at the top of a short
// window, one q closes the console, and × leaves no pager behind. Before 2.7: any key closes, as ever.
const { check, expect, task, B, sleep } = require('./lib.cjs');
const { execFileSync } = require('child_process');
const fs = require('fs');

const screen = pg => pg.evaluate(() => [...document.querySelectorAll('#tw-pty-container .xterm-rows > div')]
    .map(r => r.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n'));
const open = pg => pg.evaluate(() => document.getElementById('tw-cmd-output').classList.contains('active'));
const pagers = () => { try { return execFileSync('pgrep', ['-f', 'less -FRX.*tw-web-console-'], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const until = async (fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
    return false;
};

check(async pg => {
    const rc = process.env.TASKRC, before = fs.readFileSync(rc, 'utf8');
    const v = execFileSync('task', ['--version'], { encoding: 'utf8' });
    fs.writeFileSync(rc, before + '\npager.info=less -FRX\n');
    try {
        await pg.goto(B + '/');
        await pg.waitForSelector('.card-desc-text');
        await pg.click('#tw-mode-toggle');
        const run = async text => { await pg.fill('#tw-cmd-input', text); await pg.press('#tw-cmd-input', 'Enter'); };
        if (!/^2\.([7-9]|\d\d)/.test(v)) {
            await run('1');
            expect(await until(async () => /any key to close/.test(await screen(pg))), 'a key closes it:\n' + await screen(pg));
            return;
        }
        for (const cmd of ['1', '1 info rc.journal.info=0']) {      // the second may fit on one screen
            await run(cmd);
            expect(await until(async () => /Description +alpha/.test(await screen(pg))), `${cmd}: the top is shown:\n` + await screen(pg));
            await sleep(1500);
            const s = await screen(pg);
            expect(/^Name +Value/m.test(s) && !/any key/.test(s), `${cmd}: it stays at the top:\n` + s);
            await pg.keyboard.press('q');
            expect(await until(async () => !await open(pg), 4000), `${cmd}: one q closes the console:\n` + await screen(pg));
        }
        await run('1');
        await until(async () => /Description/.test(await screen(pg)));
        await pg.click('#tw-cmd-output-close');
        expect(await until(() => !pagers(), 4000), 'x leaves a pager running: ' + pagers());
        await run('projects');
        expect(await until(async () => /any key to close/.test(await screen(pg))), 'other commands wait for a key:\n' + await screen(pg));
        expect(!/override/.test(await screen(pg)), "the console's own rc. settings are not announced:\n" + await screen(pg));
    } finally {
        fs.writeFileSync(rc, before);
    }
});
