// i: the outlined task's info in the console, on every view; closed again, the keys are the tasks' and the outline stays.
const { check, expect, B, sleep, task } = require('./lib.cjs');
const lit = pg => pg.evaluate(() => { const c = document.querySelector('.tw-cursor'); return c && c.dataset.taskId; });
const screen = pg => pg.evaluate(() => [...document.querySelectorAll('#tw-pty-container .xterm-rows > div')]
    .map(r => r.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n'));
const until = async (fn, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
    return false;
};
check(async pg => {
    for (let i = 0; i < 25; i++) task('add', `filler ${i}`);
    await pg.setViewportSize({ width: 1200, height: 700 });
    const sent = [];
    pg.on('websocket', ws => ws.on('framesent', f => { if (String(f.payload).startsWith('{"kind')) sent.push(JSON.parse(f.payload)); }));
    for (const [page, down] of [['', 12], ['agenda.html', 1], ['kanban.html', 1], ['calendar-planner.html', 1], ['calendar-planner.html', 'u']]) {
        const at = `${page || 'list'} ${down}`;
        await pg.goto(`${B}/${page}`);
        await pg.waitForSelector('.tw-cursor');
        await sleep(1200);
        if (down === 'u') await pg.keyboard.press('u');
        else for (let i = 0; i < down; i++) await pg.keyboard.press('ArrowDown');
        await sleep(200);
        const id = await lit(pg);
        sent.length = 0;
        await pg.keyboard.press('i');
        expect(await until(async () => /any key to close/.test(await screen(pg))), `${at}: no info in the console`);
        expect(sent.length === 1 && sent[0].cmd === `${id} info`, `${at}: ran ${JSON.stringify(sent)}, not info of ${id}`);
        const box = await (await pg.$('#tw-pty-container')).boundingBox();
        expect(box.y >= 0 && box.y < 600, `${at}: the console is out of sight: ${JSON.stringify(box)}`);
        await pg.keyboard.press('i');                       // any key: closes, and opens nothing
        await sleep(1200);
        expect(!(await pg.$('#tw-cmd-output.pty-mode')) && sent.length === 1, `${at}: the closing key did more`);
        expect(await lit(pg) === id, `${at}: the outline moved from ${id} to ${await lit(pg)}`);
    }
});
