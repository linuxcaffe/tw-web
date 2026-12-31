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
    const { p, swipe } = await phone(pg);
    await p.goto(B + '/');
    await p.waitForSelector('.card-desc-text');
    const run = cmd => p.evaluate(c => { window.twNav.openPty(c, { kind: 'shell', autoClose: true }); }, cmd);
    const top = async () => (await screen(p))[0];
    const box = () => p.$eval('#tw-pty-container', e => { const r = e.getBoundingClientRect(); return { x: r.x + 120, y: r.y + r.height / 2 }; });

    await run('seq 1 300 | less -R');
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
    await swipe(at.x + 100, at.y, -90, 4);
    await sleep(400);
    expect(+await top() === back, 'sideways moves no lines');
    await p.keyboard.press('q');
    expect(await until(() => p.evaluate(() => !document.getElementById('tw-cmd-output').classList.contains('active'))), 'q closes it');

    // what a command printed: xterm scrolls it, and at its end the page still doesn't move
    await run('seq 1 100; read x');
    expect(await until(async () => (await screen(p)).includes('100')), 'the end of the output');
    at = await box();
    const end = +await top();
    await swipe(at.x, at.y - 40, 0, 80);
    await sleep(300);
    expect(+await top() < end, `a drag down shows what came before: ${end} to ${await top()}`);
    for (let i = 0; i < 3; i++) await swipe(at.x, at.y + 60, 0, -120);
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
