// The menu and every panel in it, with the keys alone. The apps are made up; nothing is installed.
const { check, expect, task, B, sleep } = require('./lib.cjs');
const app = (name, status) => ({ name, status, installed: status === 'available' ? null : '1.0', version: '1.0', type: 'hook',
    description: 'x', repo: 'https://github.com/x/' + name, tags: [], files: [], notes: [], readme: null });
check(async pg => {
    task('add', 'a leak', 'project:home.fix');
    await pg.route('**/api/apps', r => r.fulfill({ json: { success: true, tw: '2.25.0', usable: true, need: '2.25.0',
        registry: true, apps: [app('alpha', 'installed'), app('beta', 'available')] } }));
    await pg.setViewportSize({ width: 1000, height: 700 });
    await pg.goto(B + '/');
    await pg.waitForSelector('.task-card');
    await sleep(1500);
    const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await pg.keyboard.press(k); await sleep(150); };
    const on = () => pg.evaluate(() => { const e = document.activeElement;
        return e === document.body ? 'nothing' : (e.innerText || e.id || e.type || '').replace(/\s+/g, ' ').trim(); });
    const open = () => pg.$('#tw-side-menu.open');
    const go = async name => { for (let i = 0; i < 14 && await on() !== name; i++) await press('ArrowDown');
        expect(await on() === name, `can't reach ${name}: on "${await on()}"`); await press('Enter'); await sleep(700); };

    // Closed, the menu's buttons aren't in the Tab order
    await press('Escape');
    await pg.evaluate(() => document.getElementById('tw-logo-btn').focus());
    await pg.keyboard.press('Shift+Tab');
    expect(!(await pg.evaluate(() => document.activeElement.closest('#tw-side-menu'))), 'Tab goes into the closed menu: ' + await on());

    await press('Escape');
    await press('Enter');
    expect(await on() === 'About', 'the menu opens on: ' + await on());
    await go('Apps');
    expect(/Back/.test(await on()), 'Apps opens on: ' + await on());
    await press('ArrowDown');
    expect(await on() === '● alpha', 'first down in Apps: ' + await on());
    await press('ArrowDown');
    await press('Enter');
    expect(await pg.$('.tw-app-box'), 'Enter did not open the box');
    await press('ArrowDown', 3);
    expect(/Install tw -I beta/.test(await on()), 'into the box, past its links: ' + await on());
    await press('ArrowLeft');
    expect(await on() === '○ beta' && !(await pg.$('.tw-app-box')), 'left closes the box: ' + await on());

    // Escape: one step back, onto the heading it came from; again: closed
    await press('Escape');
    expect(await open() && await on() === 'Apps', 'Escape in a panel: ' + await on());
    await press('Escape');
    expect(!(await open()), 'Escape in the menu left it open');

    // Projects: a list that redraws keeps its place
    await press('Enter');
    await go('Projects');
    await go('all');
    expect(await on() === 'all', 'after "all" redrew the panel: ' + await on());
    for (let i = 0; i < 14 && !/^▼ ?home/.test(await on()); i++) await press('ArrowDown');
    expect(/^▼ ?home/.test(await on()), 'no parent project: ' + await on());
    await press('ArrowLeft');
    expect(/^▶ ?home/.test(await on()), 'left folds it, and stays: ' + await on());
    await press('ArrowRight');
    expect(/^▼ ?home/.test(await on()), 'right unfolds it: ' + await on());
    await press('Enter');           // a parent's name picks it, as a click does
    expect(!(await open()), 'picking a project left the menu open');
    expect(await pg.inputValue('#tw-project-input') === 'home', 'project: ' + await pg.inputValue('#tw-project-input'));
    // and the arrows are the tasks' again
    await press('ArrowDown');
    expect((await pg.$$('.task-card.tw-cursor')).length === 1 && await on() === 'nothing', 'back in the List: ' + await on());

    // Settings: headings and boxes; a list of choices keeps the arrows for itself
    await press('Escape');
    await press('Enter');           // the menu, still at Projects, as for the mouse
    await press('Escape');
    expect(await on() === 'Projects', 'Escape from Projects: ' + await on());
    await go('Settings');
    for (let i = 0; i < 40 && !/Appearance/i.test(await on()); i++) await press('ArrowDown');
    expect(/Appearance/i.test(await on()), 'Settings: ' + await on());
    await press('Enter');
    await press('ArrowDown');
    expect(/Switch to/.test(await on()), 'into the section: ' + await on());
    await press('Escape', 2);
    expect(!(await open()), 'Escape twice from Settings');

    // The footer is the end of the list
    await press('Enter');
    await press('ArrowDown', 20);
    expect(await on() === 'Stop', 'the last one: ' + await on());
});
