// A finger's drag in the console moves what a program shows there: less full-screen (pager.info=less -FR)
// gets arrow keys, a program that follows the mouse gets wheel steps. Sideways still pans the wide terminal.
const { check, expect, B, sleep, phone } = require('./lib.cjs');

const screen = p => p.evaluate(() => [...document.querySelectorAll('#tw-pty-container .xterm-rows > div')]
    .map(r => r.textContent.replace(/\u00a0/g, ' ').trimEnd()));
const until = async (fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
    return false;
};

check(async pg => {
    const { p, swipe, touch } = await phone(pg);
    // A finger's own pace: the terminal draws between the moves, and replaces the row under the finger
    const slow = async (x, y, dy, steps = 16) => {
        await touch('touchStart', x, y);
        for (let i = 1; i <= steps; i++) { await sleep(40); await touch('touchMove', x, y + dy * i / steps); }
        await touch('touchEnd');
        await sleep(400);
    };
    await p.goto(B + '/');
    await p.waitForSelector('.card-desc-text');
    const run = cmd => p.evaluate(c => { window.twNav.openPty(c, { kind: 'shell', autoClose: true }); }, cmd);
    const top = async () => ((await screen(p))[0] || '').split(' ')[0];
    const box = () => p.$eval('#tw-pty-container', e => { const r = e.getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; });

    await run('seq -f "%g the finger is on the text of a line, not beside it" 1 300 | less -R');   // xterm replaces the text as it draws
    expect(await until(async () => await top() === '1'), 'less starts at the top: ' + await top());
    let at = await box();
    const page = await p.evaluate(() => scrollY);
    await swipe(at.x, at.y + 60, 0, -100);
    await sleep(500);
    const down = +await top();
    expect(down >= 4 && down <= 9, 'up 100 px, some 6 lines on: top is ' + down);
    expect(await p.evaluate(() => scrollY) === page, 'the page stays where it is');
    await swipe(at.x, at.y - 60, 0, 40);
    await sleep(500);
    const back = +await top();
    expect(back < down && back >= down - 4, `and back a little: ${down} to ${back}`);
    await slow(at.x, at.y + 80, -160);
    const far = +await top();
    expect(far >= back + 8 && far <= back + 13, `160 px slowly, some 10 lines: ${back} to ${far}`);
    expect(await p.evaluate(() => scrollY) === page, 'a slow drag leaves the page where it is: ' + await p.evaluate(() => scrollY));
    await slow(at.x, at.y - 80, 160);
    await sleep(300);
    expect(+await top() === back, `and as far back: ${far} to ${await top()}`);
    await swipe(at.x + 100, at.y, -90, 4);
    await sleep(400);
    expect(+await top() === back, 'sideways moves no lines');
    await p.keyboard.press('q');
    expect(await until(() => p.evaluate(() => !document.getElementById('tw-cmd-output').classList.contains('active'))), 'q closes it');

    // what a command printed: xterm scrolls it, and at its end the page still doesn't move
    await run('seq -f "%g the finger is on the text of a line, not beside it" 1 100; read x');
    expect(await until(async () => (await screen(p)).some(l => l.startsWith('100 '))), 'the end of the output');
    at = await box();
    const end = +await top();
    await swipe(at.x, at.y - 40, 0, 80);
    await sleep(300);
    expect(+await top() < end, `a drag down shows what came before: ${end} to ${await top()}`);
    await slow(at.x, at.y - 60, 140);
    const up = +await top();
    expect(up <= end - 12, `a slow drag scrolls output as far: ${end} to ${up}`);
    for (let i = 0; i < 3; i++) await slow(at.x, at.y + 80, -160);
    expect(await p.evaluate(() => document.getElementById('tw-cmd-output').classList.contains('active')), 'still open');
    expect(await p.evaluate(() => scrollY) === page, 'at its end the page stays where it is');
    await p.keyboard.press('Enter');
    expect(await until(() => p.evaluate(() => !document.getElementById('tw-cmd-output').classList.contains('active'))), 'it closes');

    // the mouse's own reports, for a program that asks for them (vit): wheel steps, not arrow keys
    await run(`printf '\\033[?1000h\\033[?1006h'; stty raw -echo; dd bs=1 count=9 2>/dev/null | od -An -c | tr -d ' \\n'; printf '\\033[?1000l'; stty sane; echo; sleep 3`);
    await sleep(700);
    at = await box();
    await swipe(at.x, at.y + 60, 0, -60);
    expect(await until(async () => /\[<65;/.test((await screen(p)).join(''))), 'a wheel step down:\n' + (await screen(p)).join('\n'));
});
