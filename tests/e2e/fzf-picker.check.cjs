// The command bar's `fzf`: the picker (tw-fzf) in the console, at the console's size and in the nav bar's context.
// Needs fzf and tw-fzf; where they aren't installed, `fzf` stays a filter and that is what's checked.
const { check, expect, exportOne, B, sleep } = require('./lib.cjs');
const { execFileSync } = require('child_process');

const screen = pg => pg.evaluate(() => {
    const rows = document.querySelectorAll('#tw-pty-container .xterm-rows > div');
    return [...rows].map(r => r.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n');
});
const until = async (fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
    return false;
};
const open = pg => pg.evaluate(() => document.getElementById('tw-cmd-output').classList.contains('active'));
const pickers = () => {
    try { return execFileSync('pgrep', ['-f', 'tw-fzf --context=work'], { encoding: 'utf8' }).trim().split('\n'); } catch { return []; }
};

async function type(pg, text) {
    await pg.fill('#tw-cmd-input', text);
    await pg.press('#tw-cmd-input', 'Enter');
}

check(async pg => {
    const sent = [];
    pg.on('websocket', ws => ws.on('framesent', f => sent.push(f.payload)));
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');
    const has = await pg.evaluate(async () => (await (await fetch('api/commands')).json()).fzf);
    await pg.click('.tw-ctx-btn[data-ctx="work"]');
    await sleep(500);
    await pg.click('#tw-mode-toggle');
    await type(pg, 'fzf');
    if (!has) {
        await sleep(1000);
        expect(await pg.evaluate(() => sessionStorage.getItem('tw-raw-filter')) === 'fzf', 'without tw-fzf, fzf is a filter');
        return;
    }

    // The whole picker is on screen, with the context's tasks only
    await until(async () => /3\/3/.test(await screen(pg)));
    let s = await screen(pg);
    const first = JSON.parse(sent.find(x => String(x).startsWith('{')));
    expect(first.kind === 'fzf' && first.context === 'work', 'the first message: ' + JSON.stringify(first));
    expect(/^task>/.test(s) && /3\/3/.test(s) && /Context: work/.test(s), 'the prompt on top, three tasks, the context:\n' + s);
    expect(/alpha work task/.test(s) && !/beta home/.test(s), 'the tasks in the context:\n' + s);
    expect(s.split('\n').length === first.rows, `${s.split('\n').length} rows shown, ${first.rows} sent`);

    // A new size reaches it, and it draws itself again
    const grip = await (await pg.$('#tw-pty-resize-handle')).boundingBox();
    await pg.mouse.move(grip.x + 50, grip.y + 2); await pg.mouse.down();
    await pg.mouse.move(grip.x + 50, grip.y - 98, { steps: 4 }); await pg.mouse.up();
    await sleep(600);
    s = await screen(pg);
    expect(s.split('\n').length < first.rows && /^task>/.test(s) && /3\/3/.test(s), 'after a resize:\n' + s);

    // Type loosely, start it, and the List hears of it
    await pg.keyboard.type('alph tsk');
    expect(await until(async () => /1\/3/.test(await screen(pg))), 'a loose search finds one:\n' + await screen(pg));
    await pg.keyboard.press('Control+s');
    expect(await until(async () => /\[any key to close\]/.test(await screen(pg))), 'the command ran:\n' + await screen(pg));
    expect(exportOne(1).start, 'Ctrl-S started the task');
    await pg.keyboard.press('Space');
    expect(await until(async () => !(await open(pg)), 2000), 'a key closes the console');

    // A filter in front; Esc closes it at once
    await type(pg, '+PENDING fzf zeta');
    expect(await until(async () => /1\/3/.test(await screen(pg)) && /Filter: \+PENDING/.test(await screen(pg))), 'a filter and a search:\n' + await screen(pg));
    await pg.keyboard.press('Escape');
    expect(await until(async () => !(await open(pg)), 3000), 'Esc closes the console:\n' + await screen(pg));

    // × ends the picker on the server too
    const before = pickers().length;
    await type(pg, 'fzf');
    expect(await until(async () => /3\/3/.test(await screen(pg))), 'opens again');
    expect(pickers().length > before, 'the picker is running');
    await pg.click('#tw-cmd-output-close');
    expect(await until(() => pickers().length <= before, 4000), 'and gone after ×');
});
