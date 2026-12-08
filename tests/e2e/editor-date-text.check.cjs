// Due, scheduled, wait and until are text, sent to task as typed (eom, friday, due-2d): task is
// the judge, and its refusal shows. A calendar button fills a plain date. Stored dates show as
// 2030-01-20 (midnight) or 2030-01-20T14:30. On a template, wait/scheduled/until show the
// hook's offset (due-1w) with the date it gives; an offset goes to rwait as typed (due-1mo:
// calendar months), anything else to wait for the hook to convert.
const { check, expect, task, B, sleep, withRecurrence } = require('./lib.cjs');

const all = () => JSON.parse(task('rc.hooks=off', 'export'));
const toast = pg => pg.locator('#tw-notif-text').textContent();
const tw = s => { const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s);
                  return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])); };
const open = async (pg, t) => {
    await pg.evaluate(t => taskEditor.show(t), t || null);
    await pg.waitForFunction(() => document.activeElement?.id === 'task-editor-description');
};
const DATES = ['due', 'scheduled', 'wait', 'until'];

check(async pg => withRecurrence(async () => {
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');

    // Text fields, each with a calendar button
    await open(pg);
    for (const f of DATES) {
        const type = await pg.locator('#task-editor-' + f).getAttribute('type');
        expect(type === 'text', `${f} is ${type}, not text`);
        expect(await pg.locator(`.te-pick[data-fills="task-editor-${f}"]`).count() === 1, `${f} has no calendar button`);
    }

    // Words and references, as typed; wait refers to the due typed after it
    await pg.fill('#task-editor-description', 'date text eom');
    await pg.fill('#task-editor-wait', 'due-2d');
    await pg.fill('#task-editor-due', 'eom');
    await pg.click('#task-editor-save');
    await sleep(2000);
    let t = all().find(x => x.description === 'date text eom');
    expect(t, 'not added: ' + await toast(pg));
    const due = tw(t.due), now = new Date();
    expect(due.getMonth() === now.getMonth() && due.getHours() === 23 &&
           new Date(due.getTime() + 86400000).getDate() === 1, 'due not eom: ' + t.due);
    expect(due - tw(t.wait) === 2 * 86400000, `wait not due-2d: ${t.wait} / ${t.due}`);

    // Shown readable: a time, or the date alone at midnight
    await open(pg, t);
    await sleep(300);
    const shown = await pg.inputValue('#task-editor-due');
    expect(/^\d{4}-\d{2}-\d{2}T23:59$/.test(shown), 'due shown as ' + shown);
    await pg.fill('#task-editor-due', '2030-01-20');
    await pg.click('#task-editor-save');
    await sleep(1500);
    t = all().find(x => x.uuid === t.uuid);
    await open(pg, t);
    await sleep(300);
    expect(await pg.inputValue('#task-editor-due') === '2030-01-20', 'midnight shown as ' + await pg.inputValue('#task-editor-due'));
    expect(await pg.inputValue('#task-editor-wait') !== '', 'wait lost');

    // The calendar button fills a plain date
    const pick = async (f, v) => {
        await pg.locator(`.te-pick[data-fills="task-editor-${f}"] input`).evaluate((el, v) => {
            el.value = v; el.dispatchEvent(new Event('change', { bubbles: true }));
        }, v);
        return pg.inputValue('#task-editor-' + f);
    };
    expect(await pick('scheduled', '2030-03-04T00:00') === '2030-03-04', 'picked midnight');
    expect(await pick('until', '2030-03-04T09:30') === '2030-03-04T09:30', 'picked time');
    await pg.evaluate(() => taskEditor.hide());

    // A date task can't read: task's words, the dialog stays open
    await open(pg);
    await pg.fill('#task-editor-description', 'date text bad');
    await pg.fill('#task-editor-due', 'garbage');
    await pg.click('#task-editor-save');
    await sleep(1500);
    const msg = await toast(pg);
    expect(msg.includes('not a valid date'), "task's refusal not shown: " + msg);
    expect(await pg.locator('#task-editor-save').isVisible(), 'dialog closed on a refusal');
    expect(!all().some(x => x.description === 'date text bad'), 'a bad date was saved');
    await pg.evaluate(() => taskEditor.hide());

    // A template: the offset as text, with the date it gives
    task('add', 'date text tpl', 'r:1mo', 'due:2030-01-31T09:00');
    await sleep(500);
    let tpl = all().find(x => x.description === 'date text tpl' && x.status === 'recurring');
    expect(tpl, 'no template');
    task('rc.hooks=off', tpl.uuid, 'modify', 'rwait:due-604800s');
    tpl = all().find(x => x.uuid === tpl.uuid);
    await open(pg, tpl);
    await sleep(300);
    expect(await pg.inputValue('#task-editor-wait') === 'due-1w', 'template wait shown as ' + await pg.inputValue('#task-editor-wait'));
    const resolved = await pg.locator('.te-dt-resolved[data-for="task-editor-wait"]').textContent();
    expect(resolved.includes('2030-01-24'), 'no resolved date: ' + resolved);

    // An offset goes to rwait as typed: calendar months
    await pg.fill('#task-editor-wait', 'due-1mo');
    await pg.click('#task-editor-save');
    await sleep(2500);
    tpl = all().find(x => x.uuid === tpl.uuid);
    expect(tpl.rwait === 'due-1mo' && !tpl.wait, 'offset not kept: ' + JSON.stringify(tpl));

    // Anything else to wait, for the hook to convert (it would keep the old rwait over it)
    await open(pg, tpl);
    await sleep(300);
    await pg.fill('#task-editor-wait', '2030-01-21T09:00');
    await pg.click('#task-editor-save');
    await sleep(2500);
    tpl = all().find(x => x.uuid === tpl.uuid);
    expect(tpl.rwait === 'due-864000s' && !tpl.wait, 'date not converted: ' + JSON.stringify(tpl) + ' ' + await toast(pg));

    // A new template: an offset goes as typed too (task alone would make due-1mo 30 days)
    await open(pg);
    await pg.fill('#task-editor-description', 'date text new tpl');
    await pg.fill('#task-editor-due', '2030-03-31T09:00');
    await pg.fill('#task-editor-wait', 'due-1mo');
    await pg.fill('#task-editor-r', '1mo');
    await pg.click('#task-editor-save');
    await sleep(2500);
    const nt = all().find(x => x.description === 'date text new tpl' && x.status === 'recurring');
    expect(nt && nt.rwait === 'due-1mo', 'new template offset: ' + JSON.stringify(nt) + ' ' + await toast(pg));

    // Screenshots for a look (not compared)
    if (process.env.TW_E2E_SHOTS) {
        for (const w of [1100, 390]) {
            await pg.setViewportSize({ width: w, height: 900 });
            await open(pg, nt);
            await sleep(500);
            await pg.screenshot({ path: `${process.env.TW_E2E_SHOTS}/date-text-${w}.png` });
            await pg.evaluate(() => taskEditor.hide());
        }
    }
}));
