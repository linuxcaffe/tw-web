// A line whose description and pills don't fit together puts the pills on a second line:
// they stay at the right edge there, as on a one-line row (user, 2026-12-22).
const { check, expect, task, B } = require('./lib.cjs');

check(async pg => {
  task('add', 'metaright a description long enough that its pills have no room left beside it at this width',
       'project:demo', 'due:tomorrow', '+one', '+two');
  await pg.setViewportSize({ width: 640, height: 900 });
  await pg.goto(B + '/');
  await pg.waitForSelector('.task-card');
  await pg.evaluate(() => document.querySelector('#tasks-container').classList.add('list-view'));
  const rows = await pg.$$eval('#tasks-container .task-card', cards => cards.map(c => {
    const main = c.querySelector('.card-main'), desc = c.querySelector('.card-desc'), meta = c.querySelector('.card-meta');
    if (!main || !desc || !meta) return null;
    const m = main.getBoundingClientRect(), d = desc.getBoundingClientRect(), t = meta.getBoundingClientRect();
    return { text: desc.textContent.trim().slice(0, 20), wrapped: t.top >= d.bottom - 1,
             gap: Math.round(m.right - parseFloat(getComputedStyle(main).paddingRight) - t.right) };
  }).filter(Boolean));
  const long = rows.find(r => r.text.includes('metaright'));
  expect(long && long.wrapped, 'the long row should have its pills on a second line: ' + JSON.stringify(rows));
  expect(rows.every(r => Math.abs(r.gap) <= 1), 'pills not at the right edge: ' + JSON.stringify(rows));
});
