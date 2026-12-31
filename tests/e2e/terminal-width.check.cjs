// The terminal (t, Menu → Terminal) is as wide as the page, and follows it: vit and wide reports need the columns.
// A command's output keeps 80.
const { check, expect, B, sleep } = require('./lib.cjs');
const { execFileSync } = require('child_process');
const cols = pg => pg.evaluate(() => {
    const rows = document.querySelector('#tw-pty-container .xterm-screen'), box = document.getElementById('tw-pty-container');
    return { screen: rows.getBoundingClientRect().width, box: box.clientWidth };
});
const screen = pg => pg.evaluate(() => [...document.querySelectorAll('#tw-pty-container .xterm-rows > div')]
    .map(r => r.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n'));
let asked = 0;
const told = async pg => {                                  // the width a program in it is told
    const n = ++asked;                                      // not the last answer, still on the screen
    await pg.keyboard.type(`clear; echo "W${n}=$(stty size)="\n`);
    for (let i = 0; i < 50; i++) { const m = new RegExp(`W${n}=(\\d+) (\\d+)=`).exec(await screen(pg)); if (m) return +m[2]; await sleep(100); }
    return null;
};
check(async pg => {
    const sizes = [];
    pg.on('websocket', ws => ws.on('framesent', f => { const m = /"cols":(\d+)/.exec(String(f.payload)); if (m) sizes.push(+m[1]); }));
    await pg.setViewportSize({ width: 1400, height: 800 });
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');
    await sleep(800);
    await pg.keyboard.press('t');
    await pg.waitForSelector('#tw-pty-container .xterm-screen');
    await sleep(1500);
    let c = await cols(pg);
    expect(c.screen > c.box * 0.93 && c.screen <= c.box, `the terminal fills the page: ${JSON.stringify(c)}`);
    expect(await told(pg) === sizes.at(-1) && sizes.at(-1) > 150, `programs are told ${await told(pg)}, sent ${sizes}`);
    for (const width of [900, 390]) {                       // the window gets narrower; a phone
        await pg.setViewportSize({ width, height: 800 });
        await sleep(800);
        c = await cols(pg);
        expect(c.screen > c.box * 0.88 && c.screen <= c.box, `at ${width}: ${JSON.stringify(c)}`);
        expect(await told(pg) === sizes.at(-1), `at ${width}, programs are told ${await told(pg)}, sent ${sizes}`);
    }
    await pg.keyboard.type('exit\n');
    await sleep(1500);
    await pg.setViewportSize({ width: 1400, height: 800 });
    sizes.length = 0;
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');
    await pg.click('#tw-mode-toggle');
    await pg.fill('#tw-cmd-input', 'projects');
    await pg.press('#tw-cmd-input', 'Enter');
    await sleep(2000);
    expect(sizes[0] === 80, `a command has 80 columns: ${sizes}`);
});
