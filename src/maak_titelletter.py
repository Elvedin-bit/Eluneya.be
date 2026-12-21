"""Maakt de titelletter 'Eluneya Display' uit Aboreto (SIL OFL 1.1, github.com/domija/Aboreto).
Aangepast: S, W, F en L naar voorbeeldfoto's; H, A, B, P en R met gebogen dwarsstreep (naar het woord INHOUD op een
voorbeeldfoto van Aida; alleen de H stond daarop, de rest is in dezelfde stijl getekend) en
een vraagteken met sterretje.
Gebruik (fonttools en brotli nodig): python src/maak_titelletter.py Aboreto-Regular.ttf"""
import sys
from pathlib import Path
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

f = TTFont(sys.argv[1])
glyf, cmap = f["glyf"], f.getBestCmap()
for t in ("fpgm", "prep", "cvt "):
    if t in f:
        del f[t]
for n in f.getGlyphOrder():
    glyf[n].removeHinting()

p = TTGlyphPen(None)
p.moveTo((130, 0)); p.lineTo((130, 700)); p.lineTo((198, 700)); p.lineTo((198, 262))
p.qCurveTo((290, 436), (490, 436)); p.qCurveTo((575, 436), (618, 416))
p.lineTo((618, 700)); p.lineTo((686, 700)); p.lineTo((686, 0)); p.lineTo((618, 0)); p.lineTo((618, 386))
p.qCurveTo((575, 408), (490, 408)); p.qCurveTo((300, 408), (198, 190)); p.lineTo((198, 0)); p.closePath()
glyf[cmap[ord("H")]] = p.glyph()

p = TTGlyphPen(None)  # boog van Aboreto, punt wordt een vierpuntige ster
p.moveTo((310, 375)); p.lineTo((207, 308)); p.lineTo((200, 173)); p.lineTo((180, 173)); p.lineTo((174, 312)); p.lineTo((274, 401))
p.qCurveTo((344, 462), (344, 552)); p.qCurveTo((344, 615), (278, 690), (223, 690)); p.qCurveTo((186, 690), (103, 656), (71, 624))
p.lineTo((65, 624)); p.lineTo((60, 678)); p.qCurveTo((95, 695), (182, 714), (223, 714)); p.qCurveTo((311, 714), (418, 628), (418, 557))
p.qCurveTo((418, 506), (360, 408), (310, 375)); p.closePath()
p.moveTo((190, 138)); p.qCurveTo((202, 66), (270, 52)); p.qCurveTo((202, 38), (190, -34)); p.qCurveTo((178, 38), (110, 52)); p.qCurveTo((178, 66), (190, 138)); p.closePath()
glyf[cmap[ord("?")]] = p.glyph()



def teken(letter, *contouren, breedte=None):
    """Contouren als tekst: M start, L lijn, Q/C kwadratische/kubische curve; overlap mag."""
    basis = TTGlyphPen(None)
    pen = Cu2QuPen(basis, 0.6)
    for c in contouren:
        for deel in c.split():
            pts = [tuple(float(v) for v in q.split(":")) for q in deel[1:].split(",")]
            {"M": pen.moveTo, "L": pen.lineTo, "Q": pen.qCurveTo, "C": pen.curveTo}[deel[0]](*pts)
        pen.closePath()
    naam = cmap[ord(letter)]
    glyf[naam] = basis.glyph()
    glyf[naam].recalcBounds(glyf)
    f["hmtx"][naam] = (breedte or f["hmtx"][naam][0], glyf[naam].xMin)


teken("A", "M26:0 L295:700 L357:700 L626:0 L553:0 L308:648 L302:648 L99:0",
      "M125:145 Q205:326,350:326 Q400:326,450:312 L455:284 Q400:300,350:300 Q225:300,115:85")
teken("S", "M358:714 C510:714,611:656,611:600 C611:565,601:546,582:540 C566:626,472:696,350:696 C214:696,130:618,130:527 C130:452,191:424,312:409 C502:385,634:330,634:186 C634:65,510:-14,358:-14 C183:-14,62:65,62:148 C62:194,95:221,148:200 C123:191,117:171,123:148 C141:57,244:3,358:3 C494:3,582:80,582:178 C582:285,494:327,365:342 C183:364,74:414,74:527 C74:634,191:714,358:714", breedte=690)
teken("W", "M30:700 L94:700 L384:0 L339:0", "M567:700 L629:700 L384:0 L356:10", "M319:700 L384:700 L671:0 L625:0", "M851:700 L915:700 L671:0 L643:10", breedte=945)
teken("F", "M130:0 L130:700 L545:700 L545:642 C430:673,340:684,225:684 C205:684,198:676,198:658 L198:404 C198:392,206:386,220:386 L490:386 L490:330 C400:357,320:368,225:368 C206:368,198:360,198:345 L198:0", breedte=570)
teken("L", "M130:700 L198:700 L198:48 C198:28,206:18,226:18 C340:18,430:32,545:62 L545:0 L130:0", breedte=575)
teken("P", "M130:0 L130:700 L255:700 Q376:700,510:597,510:505 Q510:413,420:310,330:310 Q240:310,198:150 L198:0",
      "M255:676 L198:676 L198:225 Q250:334,330:334 Q438:334,438:505 Q438:676,255:676")
teken("B", "M130:0 L130:700 L269:700 Q377:700,497:610,497:530 Q497:471,427:388,364:373 L364:367 Q450:356,547:259,547:185 Q547:98,413:0,292:0",
      "M270:676 L198:676 L198:265 Q245:376,320:376 Q427:376,427:526 Q427:676,270:676",
      "M320:352 Q235:352,198:195 L198:24 L292:24 Q475:24,475:188 Q475:352,320:352")
teken("R", "M130:0 L130:700 L255:700 Q370:700,490:605,490:520 Q490:432,405:338,320:338 Q238:338,198:175 L198:0",
      "M255:676 L198:676 L198:250 Q248:362,320:362 Q418:362,418:520 Q418:676,255:676",
      "M320:362 Q596:350,610:0 L542:0 Q530:326,320:338")

for r in f["name"].names:
    if r.nameID in (1, 3, 4, 6, 16):
        r.string = {4: "Eluneya Display Regular", 6: "EluneyaDisplay-Regular", 3: "EluneyaDisplay-Regular-1"}.get(r.nameID, "Eluneya Display")
f.flavor = "woff2"
f.save(Path(__file__).parent.parent / "site/assets/fonts/eluneya-display.woff2")
