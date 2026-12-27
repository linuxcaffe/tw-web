"""The README's four-view picture, from made-up tasks. OUT is where demo-shots.sh put its pictures:
    .tools/demo-shots.sh OUT list:lines@1100x780 kanban:mix@1300x780 agenda@1100x780 month@1300x780
    python3 .tools/demo-hero.py OUT
    pngquant --quality 80-98 --force -o images/hero-four-views.png OUT/hero.png
"""
import sys
from PIL import Image

d=sys.argv[1]; g=20
a,b,c,e=(Image.open(f'{d}/{n}.png').convert('RGB') for n in ('list-lines-1100x780','kanban-mix-1300x780','agenda-1100x780','month-1300x780'))
W=a.width+b.width+3*g*2; H=a.height+c.height+3*g*2; o=Image.new('RGB',(W,H),'#22272b'); G=g*2
o.paste(a,(G,G)); o.paste(b,(2*G+a.width,G)); o.paste(c,(G,2*G+a.height)); o.paste(e,(2*G+a.width,2*G+a.height))
o.resize((2840,round(H*2840/W)),Image.LANCZOS).save(f'{d}/hero.png')
