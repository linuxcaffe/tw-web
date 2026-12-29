// The pictures .tools/demo-shots.sh takes: an invented household on its scratch server. Run it through that.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { B, guard, playwright } = require('../tests/e2e/lib.cjs');
const [OUT, ...VIEWS] = process.argv.slice(2), DAY = 864e5, now = Date.now();
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const z = t => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const at = (n, h = 17) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return +d; };
// The same tasks every time, whenever it runs
let k = 0; const id = () => `${String(++k).padStart(8, '0')}-1111-4222-8333-444455556666`;
const all = [];
const add = (description, project, entry, x = {}) => all.push({ uuid: id(), description, project, entry: now - entry * DAY, ...x });
// still open
[['renew the library card', 'home', 12, { due: at(-2), priority: 'H', state: 'todo' }], ['fix the dripping kitchen tap', 'home.repairs', 30, { due: at(-1), priority: 'M', state: 'review', tags: ['tools'] }],
 ['book the band rehearsal room', 'band', 6, { due: at(1, 13), due_duration: 'PT1H', priority: 'H', tags: ['call'] }], ['water the ferns', 'garden', 3, { due: at(2, 8), due_duration: 'PT1H', tags: ['weekly'] }],
 ['send the choir newsletter', 'choir', 8, { due: at(3, 15), due_duration: 'PT2H', priority: 'M', state: 'review', tags: ['online'] }], ['order seed catalogues', 'garden', 15, { due: at(5, 10), due_duration: 'PT1H', tags: ['online'] }],
 ['return the borrowed ladder', 'home', 9, { due: at(6, 12), due_duration: 'PT1H', tags: ['errand'] }],
 ['learn the bridge of the new song', 'band', 20, { scheduled: at(1, 16), sched_duration: 'PT2H', state: 'started', start: now - 36e5 }], ['sand the garden bench', 'garden', 64, { state: 'todo', tags: ['outside'] }], ['label the spice jars', 'home', 120, { state: 'backlog' }],
 ['sort the photo boxes', 'home', 210, { state: 'backlog', scheduled: at(15, 14) }], ['plan the spring hike', 'travel', 26, { state: 'backlog', priority: 'L' }], ['compare train passes', 'travel', 4, { priority: 'M', scheduled: at(4, 11), sched_duration: 'PT2H', tags: ['online'] }],
 ['restring the old guitar', 'band', 48, { state: 'todo', scheduled: at(-4, 15), tags: ['tools'] }], ['write the bike co-op handout', 'bikes', 11, { state: 'review', scheduled: at(2, 10), sched_duration: 'PT3H', priority: 'M' }], ['true the rear wheel', 'bikes', 2, { state: 'todo', scheduled: at(0, 14), sched_duration: 'PT2H' }],
 ['descale the kettle', 'home', 5, { scheduled: at(-9, 9) }], ['build a cold frame', 'garden', 95, { state: 'backlog', priority: 'L', tags: ['outside'] }], ['prune the apple tree', 'garden', 18, { priority: 'M', scheduled: at(9, 13), tags: ['outside'] }],
 ['find a taller bookshelf', 'home', 75, { tags: ['errand'] }], ['scan the recipe cards', 'home', 400, { state: 'backlog' }], ['try the sourdough again', 'kitchen', 7, { state: 'started', start: now - 5 * 36e5, scheduled: at(0, 9), sched_duration: 'PT3H', tags: ['weekend'] }],
 ['swap the pantry light', 'home.repairs', 33, { state: 'todo', due: at(12), tags: ['errand'] }], ['draft the setlist', 'band', 1.2, { state: 'todo', tags: ['next'] }], ['pick a novel for book club', 'reading', 0.4, { scheduled: at(-2, 20) }]]
    .forEach(a => add(...a));
// done over the last 13 weeks
const things = { home: ['clean the gutters', 'tidy the hall closet', 'test the smoke alarm', 'hang the coat hooks'], garden: ['turn the compost', 'plant the tulip bulbs', 'mend the shed door', 'rake the leaves'], band: ['fix the amp', 'print the posters', 'mix the demo', 'tune the piano'],
 bikes: ['oil the chain', 'swap the brake pads', 'paint the tool board', 'patch the spare tube'], kitchen: ['defrost the freezer', 'sterilize the jam jars', 'make the soup stock', 'sharpen the knives'], choir: ['proof the programme', 'stack the chairs', 'copy the sheet music', 'book the hall'] };
for (let d = 178; d > 0; d--) for (let n = Math.floor(rnd() * 2.1 + (d < 45 ? 0.35 : 0)); n > 0; n--) {
    const p = Object.keys(things)[Math.floor(rnd() * 6)], what = things[p][Math.floor(rnd() * 4)];
    add(what, p, d + 2 + rnd() * 24, { end: now - d * DAY + rnd() * 6e7 });
}
add('oil the garden shears', 'garden', 9, { end: now - 25 * 6e4 }); add('print the setlist', 'band', 3, { end: Math.max(at(0, 0) + 6e4, now - 2 * 36e5) });
const line = (t, when) => JSON.stringify({ description: t.description, ...Object.fromEntries(['due', 'scheduled', 'start'].filter(f => t[f]).map(f => [f, z(t[f])])),
    ...Object.fromEntries(['priority', 'state', 'tags', 'due_duration', 'sched_duration'].filter(f => t[f]).map(f => [f, t[f]])), ...(t.end <= when ? { end: z(t.end) } : {}), entry: z(t.entry),
    modified: z(t.end <= when ? t.end : t.entry), project: t.project, status: t.end <= when ? 'completed' : 'pending', uuid: t.uuid }) + '\n';
(async () => {
    guard();
    const data = process.env.TASKDATA, rc = process.env.TASKRC;
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }, git = (e, ...a) => execFileSync('git', ['-C', data, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { env: { ...env, ...e } });
    const write = when => { const there = all.filter(t => t.entry <= when);
        fs.writeFileSync(path.join(data, 'pending.data'), there.filter(t => !(t.end <= when)).map(t => line(t, when)).join(''));
        fs.writeFileSync(path.join(data, 'completed.data'), there.filter(t => t.end <= when).map(t => line(t, when)).join('')); };
    const stamp = t => { const o = -new Date(t).getTimezoneOffset(), a = Math.abs(o), two = n => String(Math.floor(n)).padStart(2, '0');   // in this zone
        return `${Math.floor(t / 1000)} ${o < 0 ? '-' : '+'}${two(a / 60)}${two(a % 60)}`; };
    git({}, 'init', '-q');
    for (let d = 88; d >= 0; d--) { const w = now - d * DAY; write(w); git({}, 'add', 'pending.data', 'completed.data');
        git({ GIT_COMMITTER_DATE: stamp(w), GIT_AUTHOR_DATE: stamp(w) }, 'commit', '-qm', `sync\n\nStation: ${d % 3 ? 'laptop' : 'phone'}\nUser: sam`, '--allow-empty'); }
    const hol = [['Winter Fair', at(0)], ['Lantern Day', at(6)], ['Potluck at Robin’s', at(8, 18), 'mine']];
    const quarter = 29.530588 * DAY / 4, known = Date.UTC(2027, 0, 7, 20, 24);          // a new moon; the mean month is near enough here
    for (let q = Math.ceil((now - known) / quarter), i = 0; i < 5; i++) hol.push([['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'][(((q + i) % 4) + 4) % 4], known + (q + i) * quarter, 'moon']);
    const ymd = t => { const d = new Date(t); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
    fs.appendFileSync(rc, 'uda.state.type=string\nuda.sched_duration.type=duration\nuda.due_duration.type=duration\n' + ['garden', 'home', 'music', 'travel'].map(c => `context.${c}.read=${c === 'music' ? 'project:band or project:choir' : 'project:' + c}\n`).join('')
        + hol.map(([n, t, kind], i) => `holiday.d${i}.name=${n}\nholiday.d${i}.date=${ymd(t)}\n` + (kind ? `holiday.d${i}.kind=${kind}\nholiday.d${i}.at=${z(t)}\n` : '')).join(''));
    for (const d of ['config', 'scripts']) fs.mkdirSync(path.join(data, d), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '../tests/fixtures/tw_condition_lib.py'), path.join(data, 'scripts/tw_condition_lib.py'));
    fs.writeFileSync(path.join(data, 'config/smart-nag.rc'), 'condition.late.filter = +PENDING due.before:today\ncondition.late.msg = task <id> "<description>" is <due.age> overdue!\ncondition.late.sort = due+\n');
    const FILES = { list: '', kanban: 'kanban.html', agenda: 'agenda.html', calendar: 'calendar-planner.html', day: 'calendar-planner.html?view=day', month: 'calendar-planner.html?view=month', dashboard: 'dashboard.html', history: 'history.html' };
    const b = await playwright().chromium.launch();
    for (const view of VIEWS.length ? VIEWS : Object.keys(FILES)) {
        const [what, size] = view.split('@'), [name, ...looks] = what.split(':'), phone = size === 'phone';
        const [width, height] = (phone ? '390x844' : size || '1180x800').split('x').map(Number);
        if (!(name in FILES) || !width || looks.some(l => !['lines', 'mix', 'dark', 'virtual'].includes(l))) throw new Error('no such view: ' + view);
        const p = await (await b.newContext({ viewport: { width, height: height || 800 }, deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, locale: 'en-US' })).newPage();
        await p.addInitScript(looks => {                  // tasks as cards, as lines, or (Kanban) some lanes of each
            if (looks.includes('dark')) localStorage.setItem('tw-theme', 'dark');
            localStorage.setItem('tw-tags-mode', looks.includes('virtual') ? 'virtual' : 'active');
            const mix = looks.includes('mix');
            if (!mix && !looks.includes('lines')) return;
            localStorage.setItem('tw-view-mode', 'list');
            for (const lane of mix ? ['backlog', 'done'] : ['', 'backlog', 'todo', 'started', 'review', 'done']) localStorage.setItem('tw-kb-view-' + lane, 'list');
        }, looks);
        await p.goto(B + '/' + FILES[name]); await p.waitForSelector('#tw-nav-bar'); await p.waitForLoadState('load');
        if (name === 'dashboard') for (const [part, state] of [['#dash-nag', 'visible'], ['#dash-events', 'visible'], ['.trend', 'attached'], ['#dash-time:not(.busy)', 'attached']]) await p.waitForSelector(part, { state });
        await p.waitForTimeout(1500);
        // the scratch server's own "TASKRC override" notice, and the gold logo of changes not synced yet
        await p.addStyleTag({ content: '#notification, .notification, .tw-toast { display: none !important; } .tw-logo { filter: none !important; }' });
        const file = path.join(OUT, [name, ...looks].join('-') + (size ? '-' + size : '') + '.png');
        await p.screenshot({ path: file, fullPage: height === 0 }); console.log(file);
    }
    await b.close();
})().catch(e => { console.error(e.message); process.exit(1); });
