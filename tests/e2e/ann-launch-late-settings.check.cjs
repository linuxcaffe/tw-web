// The cards can be drawn before the settings arrive. A note's link was then plain text, and stayed so until
// something redrew the card (found 2026-12-31: nb-note-fallback failed about one time in twenty).
const { check, expect, task, B, sleep } = require('./lib.cjs');

check(async pg => {
    task('/epsilon/', 'annotate', '--', 'nb: home:late &lt; & co');
    task('/alpha/', 'annotate', '--', 'see https://example.org/x and nolauncher: thing');
    let arrive;
    const held = new Promise(r => { arrive = r; });
    // Several scripts ask for the settings, and the page draws again on another's answer: hold the links' own
    await pg.addInitScript(() => {
        const real = window.fetch;
        window.fetch = (url, ...a) => real(/_getLaunchers/.test(new Error().stack) ? 'api/config?links' : url, ...a);
    });
    await pg.route('**/api/config?links', async r => { await held; await r.continue(); });
    await pg.goto(B + '/', { waitUntil: 'commit' });
    await pg.waitForSelector('.card-ann');
    await sleep(1500);
    const launch = pg.locator('.card-ann a.ann-launch');
    expect(await launch.count() === 0, 'a launcher link before the settings: this check no longer checks anything');
    arrive();
    await launch.first().waitFor({ timeout: 4000 }).catch(() => {});
    expect(await launch.count() === 1, `launcher links once the settings are there: ${await launch.count()}`);
    expect(await launch.textContent() === 'nb: home:late &lt; & co', 'its text: ' + await launch.textContent());
    expect(await launch.getAttribute('data-value') === 'home:late &lt; & co', 'its value: ' + await launch.getAttribute('data-value'));
    const other = pg.locator('.task-card', { hasText: 'alpha work task' }).locator('.card-ann');
    expect(await other.textContent() === 'see https://example.org/x and nolauncher: thing', 'the other note: ' + await other.textContent());
    expect(await other.locator('a.ann-link').count() === 1, 'its web link is still one link');
});
