"""The README's pictures, from made-up tasks: five views with three phones, and four phones. OUT is where
demo-shots.sh put its pictures:
    .tools/demo-shots.sh OUT list:lines@1200x800 kanban:mix:dark@1200x800 agenda:lines:dark:virtual@1200x800 \\
        calendar@1200x800 dashboard@1200x800 agenda:dark@phone list:lines@phone kanban:dark@phone \\
        list:lines:dark@phone kanban@phone calendar:dark@phone dashboard@phone
    python3 .tools/demo-hero.py OUT
Look at both in OUT, then cp OUT/*.webp images/. Small on purpose (182 and 75 KB): people read this on phones.
"""
import sys
from PIL import Image, ImageDraw

D, GAP, BACK = sys.argv[1], 40, '#5b6770'      # between the page's light and dark, so both stand out


def shot(name, width=None, height=None):
    im = Image.open(f'{D}/{name}.png').convert('RGB')
    width = width or round(im.width * height / im.height)
    return im.resize((width, height or round(im.height * width / im.width)), Image.LANCZOS)


def paste(sheet, im, x, y, radius):
    mask = Image.new('L', im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, im.width - 1, im.height - 1), radius, fill=255)
    sheet.paste(im, (x, y), mask)


def save(im, width, name):
    im.resize((width, round(im.height * width / im.width)), Image.LANCZOS).save(f'{D}/{name}.webp', quality=80, method=6)


W, H = 2400, 1600
views = ['list-lines-1200x800', 'kanban-mix-dark-1200x800', 'agenda-lines-dark-virtual-1200x800', 'calendar-1200x800',
         'dashboard-1200x800']
hero = Image.new('RGB', (2 * W + 3 * GAP, 3 * H + 4 * GAP), BACK)
for i, name in enumerate(views):
    paste(hero, shot(name, W, H), GAP + i % 2 * (W + GAP), GAP + i // 2 * (H + GAP), 20)
three = [shot(n, height=H) for n in ('agenda-dark-phone', 'list-lines-phone', 'kanban-dark-phone')]
between = (W - sum(p.width for p in three)) // 2
for i, p in enumerate(three):
    paste(hero, p, 2 * GAP + W + i * (p.width + between), 3 * GAP + 2 * H, 50)
save(hero, 1700, 'hero-five-views')

four = [shot(n, width=600) for n in ('list-lines-dark-phone', 'kanban-phone', 'calendar-dark-phone', 'dashboard-phone')]
row = Image.new('RGB', (4 * 600 + 5 * GAP, four[0].height + 2 * GAP), BACK)
for i, p in enumerate(four):
    paste(row, p, GAP + i * (600 + GAP), GAP, 40)
save(row, 1400, 'phones')
