// Menu → Apps: the fleet from /api/apps (answers made up here), its boxes, and tw commands in the console.
// WebSocket is faked: no tw command ever runs from a check.
const { check, expect, B, sleep } = require('./lib.cjs');
const app = (name, status, more) => ({ name, status, installed: status === 'available' ? null : '1.0', version: '1.0',
    type: 'hook', description: `What ${name} does <b>&`, repo: 'https://github.com/x/' + name, tags: ['one'], files: [['on-add_x.py', 'hook'], ['README.md', 'doc']],
    notes: [], readme: null, ...more });
const APPS = [
    app('alpha', 'update', { version: '1.1', readme: '~/.task/docs/alpha_README.md' }),
    app('beta', 'available'), app('gamma', 'not-here', { notes: ['hooks = off here'] }),
    app('powerline-taskwarrior', 'installed'), app('tw-web', 'installed'), app('zold', 'unlisted', { repo: null }),
];
const README = '# Alpha\n\n<p align="center"><img src="https://evil.invalid/a.png"></p>\n\n' +
    '[![badge](https://evil.invalid/b.svg)](https://x.invalid) Text [doc](docs/x.md) [bad](java\tscript:alert(1)) [bad2](javascript:alert(1)) [down](#more)\n\n' +
    '<script>window.pwned = 1</script>\n\n## More\n\nend\n';
check(async pg => {
    const outside = [];
    pg.on('request', r => { if (r.url().includes('.invalid')) outside.push(r.url()); });
    await pg.addInitScript(() => {
        window.sent = [];
        window.WebSocket = class { constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 20); }
            send(m) { window.sent.push(m); } close() {} };
        window.WebSocket.OPEN = 1;
    });
    let answer = { success: true, tw: null, usable: false, need: '2.25.0', apps: [] };
    await pg.route('**/api/apps', r => r.fulfill({ json: answer }));
    await pg.route('**/api/apps/readme/alpha', r => r.fulfill({ json:
        { success: true, name: 'alpha', repo: 'https://github.com/x/alpha', markdown: README } }));
    const open = async () => {
        await pg.click('#tw-logo-btn');
        await pg.click('.tw-menu-item[data-menu="apps"]');
        await pg.waitForSelector('#tw-panel-body .tw-app-none, #tw-panel-body .tw-app-row');
    };
    const back = () => pg.click('#tw-panel-back');
    const text = () => pg.$eval('#tw-panel-body', el => el.innerText);

    await pg.goto(B + '/');
    await pg.waitForSelector('.task-card');
    await sleep(1500);

    // No tw, then an old one: one entry, saying why and how
    await open();
    let t = await text();
    expect(/package manager/.test(t) && /install\.sh \| bash/.test(t), 'no tw: the entry should say why and how: ' + t);
    expect(!(await pg.$('.tw-app-row')), 'no tw: no apps listed');
    await back();
    answer = { ...answer, tw: '2.24.0' };
    await pg.click('.tw-menu-item[data-menu="apps"]');
    await pg.waitForSelector('.tw-app-none');
    t = await text();
    expect(/2\.24\.0/.test(t) && /2\.25\.0/.test(t) && /install\.sh/.test(t), 'an old tw: both versions and the line: ' + t);
    await back();

    // The list: names only, one box open at a time
    answer = { success: true, tw: '2.25.0', usable: true, need: '2.25.0', registry: true, apps: APPS };
    await pg.click('.tw-menu-item[data-menu="apps"]');
    await pg.waitForSelector('.tw-app-row');
    const rows = await pg.$$eval('.tw-app-row', els => els.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    expect(rows.length === 6 && rows[0] === '↑ alpha' && rows[1] === '○ beta', 'rows are a mark and a name: ' + JSON.stringify(rows));
    const row = n => pg.click(`.tw-app-row:has-text("${n}")`);
    const acts = () => pg.$$eval('.tw-app-act', els => els.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
    await row('alpha');
    expect((await acts()).join('|') === 'Update tw -u alpha|Remove tw -r alpha', 'alpha: ' + await acts());
    expect((await pg.$eval('.tw-app-box', e => e.innerText)).includes('What alpha does <b>&'), 'the description is text');
    if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT });
    await row('beta');
    expect((await pg.$$('.tw-app-box')).length === 1, 'one box open at a time');
    expect((await acts()).join('|') === 'Install tw -I beta', 'beta: ' + await acts());
    expect(/on-add_x\.py \(hook\)/.test(await pg.$eval('.tw-app-box', e => e.innerText)), 'the files, as tw -i lists them');
    await pg.click('.tw-app-box p');
    expect(!(await pg.$('.tw-app-box')) && await pg.$eval('.tw-app-row[data-app="1"]',
        e => e.getAttribute('aria-expanded')) === 'false', 'a click in the box closes it');
    await row('gamma');
    expect((await pg.$eval('.tw-app-box', e => e.innerText)).includes('hooks = off here'), 'gamma: its note');
    await row('tw-web');
    expect((await acts()).length === 0, 'tw-web has no buttons: ' + await acts());
    await row('tw-web');
    expect(!(await pg.$('.tw-app-box')), 'a second click closes the box');
    const wide = await pg.$eval('#tw-panel-body', e => e.scrollWidth - e.clientWidth);
    expect(wide <= 0, 'the panel scrolls sideways by ' + wide);

    // Remove asks; no is no
    await row('alpha');
    await pg.evaluate(() => { window.confirm = q => { window.asked = q; return false; }; });
    await pg.click('.tw-app-act[data-app-act="-r"]');
    await sleep(300);
    expect(/tw -r alpha/.test(await pg.evaluate(() => window.asked)), 'Remove did not ask first');
    expect((await pg.evaluate(() => window.sent)).length === 0, 'Remove, answered no, sent a command');

    // Install: the menu closes, the console opens with tw's own command
    await row('beta');
    await pg.click('.tw-app-act[data-app-act="-I"]');
    await pg.waitForSelector('#tw-pty-container');
    await sleep(600);
    const sent = (await pg.evaluate(() => window.sent)).map(m => JSON.parse(m));
    expect(sent.length === 1 && sent[0].kind === 'tw' && sent[0].cmd === '-I beta', 'sent: ' + JSON.stringify(sent));
    expect(!(await pg.$('#tw-side-menu.open')), 'the menu is still open');
    expect((await pg.$eval('#tw-pty-titlebar', e => e.innerText)).includes('tw -I beta'), 'the console names the command');
    await pg.click('#tw-cmd-output-close');

    // README: the Help page's reader, nothing of the README's own HTML or addresses let in
    await open();
    await row('alpha');
    await pg.click('.tw-app-box a:has-text("README")');
    await pg.waitForSelector('#help-page h1:has-text("Alpha")');
    const md = await pg.$eval('#help-page .help-md', e => ({ text: e.innerText, imgs: e.querySelectorAll('img, script').length,
        links: [...e.querySelectorAll('a')].map(a => a.getAttribute('href')) }));
    expect(!md.imgs && !/<p|<script/.test(md.text) && !(await pg.evaluate(() => window.pwned)), 'raw HTML: ' + JSON.stringify(md));
    expect(md.links.includes('https://github.com/x/alpha/blob/HEAD/docs/x.md') && md.links.includes('#apps/alpha/more'), 'links: ' + md.links);
    expect(!md.links.some(h => /script:/i.test(h || '')), 'a script link: ' + md.links);
    expect(!outside.length, 'loaded from outside: ' + outside);
    if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT.replace('.png', '-readme.png') });
    // Back: the Apps list again, open at that app; a reload doesn't open it again
    await pg.click('.help-back');
    await pg.waitForSelector('#tw-side-menu.open .tw-app-box', { timeout: 8000 });
    expect(await pg.$eval('.tw-app-row[aria-expanded="true"]', e => /alpha/.test(e.innerText)), 'Back: not at the app');
    expect(!/apps=/.test(pg.url()), 'Back left its mark in the address: ' + pg.url());
    await pg.click('#tw-panel-back');
    expect(await pg.isVisible('.tw-menu-item[data-menu="apps"]'), 'the panel goes back to the menu');
});
