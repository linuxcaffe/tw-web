// Under the menu logo: tw-web's version, and when the server has fetched newer commits a pill,
// "Update (2 new)", whose tooltip lists them; tapping it updates and reloads the page. Stubbed:
// a real /api/update would git pull the folder the scratch server runs from.
const { check, expect, B, sleep } = require('./lib.cjs');
check(async pg => {
    await pg.setViewportSize({ width: 1280, height: 800 });
    let info = { version: 'v2.0.0-27', behind: 0, subjects: [], can_update: true, reason: '', checked: null };
    let updates = 0, sends = 0;
    await pg.route('**/api/version', r => r.fulfill({ json: info }));
    await pg.route('**/api/update/send-edits', r => { sends++; r.fulfill({ json: { success: true, version: 'v2.0.0-31' } }); });
    await pg.route('**/api/update', r => { updates++; r.fulfill({ json: { success: true, version: 'v2.0.0-29' } }); });
    await pg.goto(B + '/');
    await pg.waitForSelector('.card-desc-text');
    await pg.click('#tw-logo-btn');
    await sleep(400);
    expect((await pg.locator('#tw-cache-ver').textContent()) === 'v2.0.0-27', 'no version under the logo');
    const pill = pg.locator('#tw-update-pill');
    expect(!(await pill.isVisible()), 'pill shown with nothing new');

    // Checks that keep failing are told beside the version, or they'd look like "nothing new"
    const reopen = async () => { await pg.click('.tw-menu-header img'); await sleep(400); await pg.click('#tw-logo-btn'); await sleep(400); };
    const line = () => pg.locator('#tw-cache-ver').textContent();
    info = { ...info, stale_since: Date.now() / 1000 - 5 * 3600 - 60 };
    await reopen();
    expect(await line() === 'v2.0.0-27 · last update check 5 h ago', `failing checks: ${JSON.stringify(await line())}`);
    info = { ...info, stale_since: Date.now() / 1000 - 50 * 3600 };
    await reopen();
    expect(await line() === 'v2.0.0-27 · last update check 2 d ago', `for days: ${JSON.stringify(await line())}`);
    info = { ...info, stale_since: null };
    await reopen();
    expect(await line() === 'v2.0.0-27', 'the note stays after a check that worked');

    // Two commits upstream: the pill appears when the menu opens again
    info = { ...info, behind: 2, subjects: ['Sync: a feature', 'Calendar: a fix'] };
    await pg.click('.tw-menu-header img');          // the header closes the menu
    await sleep(400);
    await pg.click('#tw-logo-btn');
    await sleep(400);
    expect(await pill.isVisible(), 'no pill with 2 new commits');
    expect((await pill.textContent()) === 'Update (2 new)', `pill says ${JSON.stringify(await pill.textContent())}`);
    expect((await pill.getAttribute('title')).includes('Calendar: a fix'), 'pill tooltip lacks the commits');

    // Tapping it updates, then the page reloads (dialogs are accepted by the harness)
    let reloaded = false;
    pg.on('framenavigated', f => { if (f === pg.mainFrame()) reloaded = true; });
    await pill.click();
    await sleep(6000);
    expect(updates === 1, `update posted ${updates} times`);
    expect(reloaded, 'the page did not reload after the update');

    // Local edits (or another branch): the pill can't update, and tapping it says why (a phone
    // has no tooltip: a disabled pill did nothing at all, s5 2026-11-25)
    info = { ...info, can_update: false, reason: 'there are local changes' };
    await pg.waitForSelector('.card-desc-text');
    await pg.click('#tw-logo-btn');
    await sleep(400);
    expect((await pill.getAttribute('title')).includes('local changes'), 'tooltip does not say why');
    expect(await pill.evaluate(el => el.classList.contains('tw-cant-update')), 'pill does not look unavailable');
    await pill.click();
    await sleep(400);
    expect(updates === 1, `update posted over local changes (${updates})`);
    const note = await pg.locator('#tw-notification').textContent().catch(() => '');
    expect(/local changes/.test(note), `tapping did not say why (${JSON.stringify(note)})`);
    expect(sends === 0, 'sent code edits');

    // Help edits only (djp edits help on the phone): a tap offers to send them home, then update
    info = { ...info, can_update: false, can_send: true, edits: ['docs/help/tw-web/list.md'],
             reason: 'there are local changes' };
    await pg.click('.tw-menu-header img');
    await sleep(400);
    await pg.click('#tw-logo-btn');
    await sleep(400);
    expect(await pill.evaluate(el => !el.classList.contains('tw-cant-update')), 'help edits look like a dead end');
    expect((await pill.getAttribute('title')).includes('list.md'), 'tooltip does not name the help edits');
    let asked = '';
    pg.once('dialog', d => { asked = d.message(); });   // the harness accepts it
    reloaded = false;
    await pill.click();
    await sleep(6000);
    expect(/send/i.test(asked) && asked.includes('list.md'), `the question: ${JSON.stringify(asked)}`);
    expect(sends === 1 && updates === 1, `sends ${sends}, updates ${updates}`);
    expect(reloaded, 'the page did not reload after sending');
});
