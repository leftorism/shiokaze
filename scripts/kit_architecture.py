'''Build the island architecture in game metres, Y up and Z towards the street.'''

from collections import defaultdict
from functools import lru_cache
from math import atan, cos, pi, sin, sqrt, tau
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


OUTPUT = Path(__file__).resolve().parents[1] / 'public' / 'models' / 'architecture.glb'
HOUSES = ('PostOffice', 'TownInn', 'FisheryHouse', 'WatermillHouse', 'OnsenRyokan', 'GlassWorkshop')
ROOTS = HOUSES + ('Lighthouse', 'TaikoBridge', 'Waterwheel', 'ShishiOdoshi', 'HinokiBath',
                  'NodateParasol', 'ScenicBench')
SIDES = (-1, 1)
INK, WALNUT, TIMBER, CEDAR, HONEY = '382738', '66392c', '995130', 'c2743c', 'e69a4a'
PINE, PAPER, GOLD, BRASS, RICE = 'f8c67b', 'fff1c9', 'ffc457', 'ba773c', 'fff9e8'
RED, SCARLET, WINE, PINK = 'e64124', 'ff6436', '982738', 'e66c74'
BLUE, NAVY, TILE, SEA, JADE = '295a76', '203e55', '306675', '53c4c0', '318475'
STONE, SLATE, MIST = '8d9990', '566771', 'bdc6af'
BAMBOO, LEAF, REED = '96af47', '537f3e', 'd3c865'
ORIGIN = (0, 0, 0)


@lru_cache(None)
def linear(color):
    def channel(offset):
        value = int(color[offset:offset + 2], 16) / 255
        return value / 12.92 if value < .04045 else ((value + .055) / 1.055) ** 2.4
    return tuple(channel(offset) for offset in (0, 2, 4)) + (1,)


@lru_cache(None)
def circle(count):
    return [(cos(tau * index / count), sin(tau * index / count)) for index in range(count)]


def geometry():
    return [], [], []


class Part:
    def __init__(self, name, matrix=None, cages=None):
        self.name = name
        self.matrix = matrix if matrix is not None else Matrix.Identity(4)
        self.cages = cages if cages is not None else defaultdict(geometry)

    def at(self, pos=ORIGIN, *, tilt=0, yaw=0, roll=0):
        rotation = Euler((tilt, yaw, roll)).to_matrix().to_4x4()
        return Part(self.name, self.matrix @ Matrix.Translation(pos) @ rotation, self.cages)

    def loft(self, color, rings, style=None, material='Pigment', loop=False):
        points, faces, colors = self.cages[material, style]
        start = len(points)
        count = len(rings[0])
        for ring in rings:
            assert len(ring) == count
            for vertex in ring:
                east, up, south = self.matrix @ Vector(vertex)
                points.append((east, -south, up))
        colors.extend([linear(color)] * (len(points) - start))
        for row in range(len(rings) if loop else len(rings) - 1):
            lower = start + row * count
            upper = start + (row + 1) % len(rings) * count
            for index in range(count):
                nxt = (index + 1) % count
                faces.append((lower + index, lower + nxt, upper + nxt, upper + index))
        if not loop:
            faces.extend((tuple(reversed(range(start, start + count))),
                          tuple(range(len(points) - count, len(points)))))

    def box(self, color, pos, size, bevel=None, *, material='Pigment'):
        east, up, south = pos
        width, height, depth = (length / 2 for length in size)
        self.loft(color, [[(east + width * side, up + height * level, south + depth * end)
                           for side, end in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                          for level in SIDES], bevel, material)

    def turn(self, color, pos, profile, count=12, *, soft=False, loop=False, material='Pigment'):
        east, up, south = pos
        rings = [[(east + radius * lateral, up + level, south + radius * forward)
                  for lateral, forward in circle(count)] for level, radius in profile]
        self.loft(color, rings, 'soft' if soft else None, material, loop)

    def oval(self, color, pos, scale, count=8, *, soft=False, material='Pigment'):
        east, up, south = pos
        width, height, depth = scale
        self.loft(color, [[(east + width * lateral * cos(angle), up + height * sin(angle),
                            south + depth * forward * cos(angle)) for lateral, forward in circle(count)]
                          for angle in (-1.4, -.77, 0, .77, 1.4)], 'soft' if soft else None, material)

    def tube(self, color, path, radius, count=7, *, material='Pigment'):
        path = list(map(Vector, path))
        guide = Vector((0, 0, 1))
        rings = []
        for index, center in enumerate(path):
            tangent = (path[min(index + 1, len(path) - 1)] - path[max(0, index - 1)]).normalized()
            if abs(tangent.dot(guide)) > .98:
                guide = Vector((1, 0, 0))
            across = tangent.cross(guide).normalized()
            guide = across.cross(tangent).normalized()
            width = radius[index] if isinstance(radius, tuple) else radius
            rings.append([center + width * (across * lateral + guide * normal)
                          for lateral, normal in circle(count)])
        self.loft(color, rings, material=material)

    def hoop(self, color, pos, radius, thickness, count=24, sides=5):
        self.turn(color, pos, [(thickness * vertical, radius + thickness * horizontal)
                               for horizontal, vertical in circle(sides)], count, loop=True)


def post_mark(part, size, color=PAPER):
    for level in (.33, .045):
        part.box(color, (0, level * size, 0), (size, size * .14, .018))
    part.box(color, (0, -.232 * size, 0), (.15 * size, .46 * size, .019))


def lantern(part, color):
    part.tube(INK, [(0, .38, 0), (0, .73, 0)], .023)
    part.turn(color, ORIGIN, [(-.41, .15), (-.36, .245), (-.23, .29), (.23, .29),
                              (.36, .245), (.41, .15)], 8, soft=True)
    for side in SIDES:
        part.turn(INK, (0, side * .397, 0), [(-.05, .182), (.05, .182)], 10)
        part.turn(WINE, (0, side * .24, 0), [(-.018, .273), (.018, .273)], 10)
    part.oval(PAPER, (0, 0, .264), (.113, .136, .022))
    part.tube(GOLD, [(0, -.43, 0), (0, -.56, 0)], (.018, .047))


def mailbox(part):
    part.turn(SLATE, ORIGIN, [(0, .46), (.12, .46), (.2, .38)], 16)
    part.turn(RED, ORIGIN, [(.14, .41), (.25, .41), (.29, .37), (1.79, .37), (1.86, .43),
                            (1.89, .48), (1.98, .48), (2.09, .39), (2.16, .22), (2.17, .08)], 20)
    for level, radius in ((.3, .38), (1.78, .383), (1.9, .488)):
        part.turn(WINE, ORIGIN, [(level, radius), (level + .039, radius)], 20)
    part.box(WINE, (0, 1.546, .356), (.58, .31, .148), .035)
    part.box(INK, (0, 1.545, .436), (.472, .103, .035), .012)
    part.box(SCARLET, (0, 1.687, .433), (.63, .075, .185), .022)
    post_mark(part.at((0, 1.154, .381)), .37)
    part.box(WINE, (0, .671, .352), (.413, .42, .067), .024)
    part.box(PAPER, (0, .683, .395), (.3, .19, .018))
    for level in (.648, .712):
        part.box(TIMBER, (0, level, .406), (.213, .023, .01))
    part.tube(GOLD, [(.15, .512, .38), (.15, .512, .413)], .031)


def roof(part, half, front, eaves, tiles, trim):
    mill = part.name == 'WatermillHouse'
    bark = part.name == 'OnsenRyokan'
    edge, reach = half + .8, front + .85
    peak = eaves + reach * .52
    stations = [-edge, -half - .47, -half, half, half + .47, edge]

    def lift(east):
        return .27 * (max(0, abs(east) - half) / .8) ** 2

    street_reach = front + .225 if mill else reach
    for shade, inset, bottom, top in ((WALNUT, .078, -.226, .002), (tiles, 0, -.008, .2)):
        back, street = -reach + inset, street_reach - inset
        section = ((back, bottom), (0, bottom), (street, bottom), (street, top), (0, top), (back, top))
        part.loft(shade, [[(east, peak + lift(east) - .52 * abs(forward) + offset, forward)
                           for forward, offset in section] for east in stations])
    for side in SIDES:
        run = street_reach if side == 1 else reach

        def strip(color, start, stop, bottom, top):
            part.loft(color, [[(east, peak + lift(east) - .52 * distance + offset, side * distance)
                               for distance, offset in ((start, bottom), (start, top),
                                                        (stop, top), (stop, bottom))] for east in stations])

        strip(TIMBER, run - .146, run - .068, -.176, -.105)
        strip(trim, run - .042, run + .012, .018, .142)
        for course in range(1, round(run / .41)):
            distance = course * .41
            strip(trim if bark or course % 3 == 0 else tiles, distance - .065, distance, .175, .229)
        rows = round(2 * edge / (.73 if bark else .384))
        for index in range(rows + 1):
            east = edge * (2 * index / rows - 1)
            level = peak + lift(east) + .163
            shade = trim if index % 4 == 1 else tiles
            if bark:
                part.at((east, level - .26 * run, side * run / 2), tilt=side * atan(.52)).box(
                    shade, (0, .036, 0), (.105, .114, run * 1.127), .022)
            else:
                part.tube(shade, [(east, level, 0), (east, level - .52 * run, side * run)], .095, 8)
                if index % 4 == 1:
                    part.tube(NAVY, [(east, level - .52 * run, side * (run - .02)),
                                     (east, level - .52 * run, side * (run + .044))], .057, 6)
            if index % 2 == 1:
                part.box(CEDAR, (east, level - .52 * run - .38, side * (run - .27)), (.121, .143, .43))
        for end in SIDES:
            east = end * edge
            part.at((east, peak + lift(east) - .26 * run - .129, side * run / 2),
                    tilt=side * atan(.52)).box(WALNUT, ORIGIN, (.148, .303, run * 1.126), .035)
    part.tube(tiles, [(east, peak + .086 + lift(east), 0) for east in stations], .184, 12)
    for end in SIDES:
        tip = part.at((end * edge, peak + lift(edge) + .096, 0), yaw=end * pi / 2)
        tip.tube(trim, [(0, 0, -.22), (0, .077, .085), (0, .148, .19)], (.2, .255, .248), 10)
        tip.tube(NAVY if not bark else WALNUT, [(0, .144, .168), (0, .144, .242)], .175, 10)
        tip.tube(GOLD, [(0, .144, .217), (0, .144, .266)], .086, 8)


def window(part, width, height, shade, columns=4, crystal=False):
    part.box(WALNUT, ORIGIN, (width + .17, height + .16, .105))
    part.box(shade, (0, 0, .061), (width, height, .041))
    if crystal:
        part.box('8ce8ed', (0, 0, .104), (width, height, .032), material='Glass')
        for index in range(columns):
            center = width * ((index + .5) / columns - .5)
            part.at((center, height * .23, .124), roll=-.42).box('c0fff5', ORIGIN, (.057, .52, .012))
    for index in range(1, columns):
        part.box(TIMBER, (width * (index / columns - .5), 0, .116), (.052, height, .06))
    for offset in ((-.18, .18) if height > 1 else (0,)):
        part.box(TIMBER, (0, height * offset, .121), (width, .054, .069))
    part.box(CEDAR, (0, -height / 2 - .069, .089), (width + .28, .107, .231), .022)


def noren(part, color):
    part.tube(WALNUT, [(-1.302, .533, 0), (1.302, .533, 0)], .05, 8)
    for index in (-1, 0, 1):
        flap = part.at((index * .721, 0, 0), roll=index * .033)
        flap.loft(color, [[(east, level, forward + ripple) for east, forward in
                           ((-.336, -.031), (-.336, .031), (.336, .031), (.336, -.031))]
                          for level, ripple in ((-.47, .054), (-.25, .015), (.27, .005), (.531, .044))], .017)
        flap.box(PAPER, (0, -.367, .087), (.659, .032, .023))
        if part.name == 'PostOffice':
            post_mark(flap.at((0, .066, .057)), .369)
        elif part.name == 'OnsenRyokan':
            flap.tube(PAPER, [(-.196, -.044, .065), (-.119, -.121, .067), (0, -.147, .068),
                              (.119, -.121, .067), (.196, -.044, .065)], .026, 5)
            for offset in (-.11, 0, .11):
                flap.tube(PAPER, [(offset + delta, level, .065) for delta, level in
                                  ((.014, -.02), (-.018, .064), (.024, .155), (0, .24))], .02, 5)
        elif part.name == 'FisheryHouse':
            flap.oval(PAPER, (-.032, .046, .065), (.174, .094, .027))
            flap.tube(PAPER, [(.094, .046, .061), (.219, .046, .061)], (.018, .099), 4)
            flap.oval(NAVY, (-.112, .068, .093), (.022, .022, .012), 5)
        else:
            flap.at((0, .061, .077), roll=pi / 4).box(PAPER, ORIGIN, (.294, .294, .025), .012)
            flap.tube(color, [(0, .061, .088), (0, .061, .117)], .087, 8)


def fishery(part):
    net = part.at((-2.13, 2.91, 1.04))

    def knot(column, row):
        offset = (column - 4) * .226
        return offset, -.37 * (1 - offset ** 2) - row * .19, .14 * sin(pi * row / 8)

    for side in SIDES:
        for start in range(-8, 9, 2):
            strand = [knot(4 + side * (row + start - 4), row) for row in range(9) if 0 <= row + start <= 8]
            if len(strand) > 1:
                net.tube('dfb77a', strand, .022, 5)
    net.tube(TIMBER, [knot(column, 0) for column in range(0, 9, 2)], .046, 6)
    for column in (0, 8):
        net.tube(TIMBER, [knot(column, 0), ((column - 4) * .226, .281, 0)], .037, 6)
    for column in range(0, 9, 2):
        net.oval(RED if column % 4 else PAPER, knot(column, 0), (.093, .145, .09), 6)
    for east, level, angle in ((1.756, .371, .08), (2.725, .371, -.135), (2.57, .971, .032)):
        crate = part.at((east, level, .736), yaw=angle)
        crate.box(TIMBER, (0, .25, 0), (.8, .49, .66), .026)
        for side in SIDES:
            for height in (.115, .305, .495):
                crate.box(HONEY, (0, height, side * .333), (.848, .16, .06))
            crate.box(CEDAR, (side * .39, .302, 0), (.092, .595, .794))
        crate.box(NAVY, (0, .53, 0), (.666, .07, .607))
        for offset in (-.15, .15):
            crate.oval('92d7d3', (-.04, .585, offset), (.231, .083, .098))
            crate.tube(BLUE, [(.123, .574, offset), (.29, .59, offset)], (.021, .113), 5)
            crate.oval(INK, (-.16, .646, offset), (.029, .019, .026), 5)


def workshop(part):
    for index, color in enumerate((SEA, GOLD, PINK, JADE, SEA)):
        chime = part.at(((index - 2) * .407 + 2.13, 3.157 - (index % 2) * .139, .985))
        chime.tube(WALNUT, [(0, .143, 0), (0, -.602, 0)], .012, 5)
        chime.turn(color, ORIGIN, [(-.382, .166), (-.24, .192), (-.153, .159), (-.078, .072)],
                   10, material='Glass')
        chime.turn(color, ORIGIN, [(-.395, .171), (-.35, .176)], 10)
        chime.oval(RICE, (.079, -.209, .141), (.036, .059, .025), 6)
        chime.oval(GOLD, (0, -.432, 0), (.046, .06, .046), 6)
        chime.at((.033, -.721, 0), roll=.18).box(color, ORIGIN, (.133, .384, .025))
    table = part.at((-2.077, .365, .743))
    table.box(CEDAR, (0, .833, 0), (1.89, .137, .776), .035)
    for side in SIDES:
        table.box(WALNUT, (.743 * side, .409, 0), (.147, .82, .63), .026)
    table.box(TIMBER, (0, .27, 0), (1.5, .124, .532))
    for index, color in enumerate((JADE, BLUE, PINK, SEA)):
        level = (.35, .62, .47, .52)[index]
        bottle = table.at((index * .411 - .613, .89, (-1) ** index * .095))
        bottle.turn(color, ORIGIN, [(0, .105), (.054, .143), (level * .5, .153),
                                    (level * .72, .074), (level, .068), (level + .022, .088)], 10)
        bottle.oval(RICE, (.063, level * .43, .132), (.024, .077, .017), 6)
        bottle.turn(GOLD, ORIGIN, [(level, .084), (level + .034, .083)], 8)


def balcony(part):
    for side in SIDES:
        window(part.at((side * 1.464, 3.704, .035)), 2.421, .914, 'ffd695', 6)
        for offset in (.205, .54, .876):
            part.box(WALNUT, (side * 3.04, 3.51, offset), (.086, .759, .086))
        part.box(TIMBER, (side * 3.04, 3.887, .553), (.124, .135, 1.084), .022)
    part.box(WALNUT, (0, 3.087, .475), (6.39, .214, 1.109), .035)
    part.box(CEDAR, (0, 3.211, .481), (6.43, .085, 1.141), .017)
    for index in range(-10, 11):
        width = .129 if index % 5 == 0 else .071
        part.box(WALNUT, (index * .304, 3.57, 1), (width, .807, width))
    part.box(TIMBER, (0, 3.883, 1), (6.342, .14, .16), .035)
    part.box(CEDAR, (0, 3.346, 1), (6.18, .086, .104))
    for side in SIDES:
        part.box(BLUE, (side * 2.228, 3.595, 1.1), (.737, .726, .058), .017)
        part.box(PAPER, (side * 2.228, 3.354, 1.134), (.728, .051, .023))


def mill_front(part):
    for index in range(-9, 10):
        part.box(CEDAR if index % 3 else HONEY, (index * .327, 2.212, .053), (.304, 3.605, .079))
    for side in SIDES:
        part.at((side * 1.46, 1.628, .129), roll=side * .861).box(WALNUT, ORIGIN, (.245, 3.55, .153))
        window(part.at((side * 2.31, 3.217, .1)), 1.148, .876, 'ffca69', 4)
    part.box(WALNUT, (0, 2.6, .14), (1.42, 1.335, .229), .035)
    part.tube(SLATE, [(0, 2.6, .18), (0, 2.6, .39)], .58, 12)
    entry = part.at((3.301, 0, -2.3), yaw=pi / 2)
    entry.box(WALNUT, (0, 1.62, .083), (1.91, 2.75, .223))
    for index in range(-3, 4):
        entry.box(TIMBER, (index * .241, 1.517, .196), (.207, 2.33, .1))
    entry.box(TIMBER, (0, .143, .392), (2.58, .286, .866), .035)
    entry.at((0, 3.192, .4), tilt=.203).box(TILE, ORIGIN, (2.637, .163, 1.06), .035)
    for index in range(2):
        sack = entry.at((-1.35 - index * .413, 0, .616 + index * .434), roll=index * -.141)
        sack.turn(PINE, ORIGIN, [(0, .267), (.087, .348), (.576, .36), (.809, .113),
                                 (.886, .097), (.964, .193)], 8, soft=True)
        sack.turn(TIMBER, ORIGIN, [(.78, .167), (.859, .143)], 9)


def house(part):
    post = part.name == 'PostOffice'
    inn = part.name == 'TownInn'
    mill = part.name == 'WatermillHouse'
    glass = part.name == 'GlassWorkshop'
    half, front, eaves = (4.1, 2.7, 4.9) if post else (3.3, 2.3, 4.1)
    wall, tiles, trim, curtain, light = {
        'PostOffice': (RICE, TILE, '4e8993', RED, 'ffda80'),
        'TownInn': ('f3bf85', '314e6a', '497589', '224379', 'ffbd68'),
        'FisheryHouse': ('e9c18a', '267b7c', '469797', JADE, '8bcaca'),
        'WatermillHouse': ('c98845', '3c6063', '628278', TIMBER, 'ffd77d'),
        'OnsenRyokan': (PAPER, '745348', '936e58', 'ac3856', 'ffcf82'),
        'GlassWorkshop': ('ffe1ad', '24606a', '43868c', '328f9a', '459eae'),
    }[part.name]
    width, depth = half * 2, front * 2
    peak = eaves + (front + .85) * .52
    part.box(STONE, (0, .19, 0), (width + .306, .38, depth + .267), .06)
    part.loft(wall, [[(side * half, level, forward) for level, forward in
                      ((.34, -front), (.34, front), (eaves + .281, front),
                       (peak - .161, 0), (eaves + .281, -front))] for side in SIDES])
    for side in SIDES:
        face = part.at((0, 0, side * front), yaw=0 if side > 0 else pi)
        face.box(TIMBER, (0, .72, .029), (width, .681, .094))
        for level in (.433, 1.063, 3.041, eaves - .136):
            face.box(WALNUT, (0, level, .062), (width + .259, .144, .167))
        for east in (-half, -1.168, 1.168, half):
            face.box(WALNUT, (east, eaves / 2 + .086, .037), (.176, eaves, .217), .022)
        if side < 0:
            window(face.at((0, 2.066, .038)), 1.735, 1.293, light, 5)
        if not (mill and side > 0):
            for end in SIDES:
                window(face.at((end * (half + 1.168) / 2, 2.008, .037)), half - 1.694,
                       1.526, light if side > 0 else 'ddab73', 5 if post else 4, glass)
        gable = part.at((side * half, 0, 0), yaw=side * pi / 2)
        gable.box(TIMBER, (0, .733, .032), (depth, .74, .085))
        for level in (.432, 1.073, 3.037, eaves - .117):
            gable.box(WALNUT, (0, level, .063), (depth + .194, .176, .185))
        for index in range(-2, 3):
            height = peak - eaves - abs(index) * .397
            gable.box(TIMBER, (index * .763, eaves + height / 2 - .138, .061), (.139, height, .146))
        gable.at((0, eaves + .556, .166), roll=pi / 4).box(tiles, ORIGIN, (.68, .68, .106), .035)
        gable.tube(GOLD, [(0, eaves + .556, .213), (0, eaves + .556, .246)], .142, 8)
        if not (mill and side > 0):
            window(gable.at((0, 2.061, .049)), front * 1.06, 1.397, light, 6, glass)
        for end in SIDES:
            gable.box(WALNUT, (end * front * .675, eaves / 2 + .119, .027), (.137, eaves, .165))
    roof(part, half, front, eaves, tiles, trim)
    street = part.at((0, 0, front))
    if mill:
        mill_front(street)
        return
    street.box(WALNUT, (0, 1.663, .106), (2.307, 2.747, .205))
    for index in range(-4, 5):
        street.box(TIMBER, (index * .233, 1.618, .213), (.195, 2.427, .081))
    for level in (.751, 1.842):
        street.box(CEDAR, (0, level, .249), (2.084, .095, .092))
    for side in SIDES:
        street.box(BRASS, (side * .148, 1.453, .273), (.085, .343, .068), .017)
    street.box(WALNUT, (0, .185, .49), (width + .122, .353, 1.13), .035)
    for index in range(4):
        street.box(CEDAR if index % 2 else 'b36837', (0, .342, .155 + index * .291),
                   (width + .186, .07, .282), .017)
    for index in range(2):
        street.box(TIMBER if index else CEDAR, (0, .061 * (2 - index), 1.221 + index * .277),
                   (3.123 + index * .39, .122 * (2 - index), .402), .035)
    awning = 3.103 if inn else (3.537 if post else 3.347)
    noren(street.at((0, awning - .69, .439)), curtain)
    if inn:
        balcony(street)
    else:
        canopy = street.at((0, awning, .523), tilt=.193)
        canopy.box(WALNUT, (0, -.101, 0), (width + .305, .175, 1.415), .035)
        canopy.box(tiles, (0, .014, 0), (width + .494, .156, 1.541), .035)
        for index in range(-8, 9):
            canopy.box(trim, (index * half / 8, .098, 0), (.086, .071, 1.529), .017)
    for end in SIDES:
        street.box(WALNUT, (end * (half - .148), awning / 2, .924), (.157, awning - .291, .177), .022)
        if part.name not in ('FisheryHouse', 'GlassWorkshop'):
            lantern(street.at((end * (half - .874), awning - .831, .918)), RED if post else 'ff9148')
    if post:
        street.box(WALNUT, (0, 4.279, .187), (1.707, 1.224, .206), .06)
        street.box(RED, (0, 4.279, .298), (1.513, 1.047, .09), .035)
        post_mark(street.at((0, 4.313, .346)), .955)
        mailbox(street.at((3.15, 0, 1.59)))
    elif part.name == 'FisheryHouse':
        fishery(street)
    elif glass:
        workshop(street)
    elif part.name == 'OnsenRyokan':
        for end in SIDES:
            pot = street.at((end * 2.674, .37, .713))
            pot.turn(JADE, ORIGIN, [(0, .213), (.355, .311), (.464, .343)], 10)
            for index in range(5):
                sprig = pot.at((0, .372, 0), yaw=index * 2.39, roll=.122 * index)
                sprig.oval(LEAF if index % 2 else BAMBOO, (0, .426, 0), (.095, .553, .116), 6)


def lighthouse(part):
    part.turn(SLATE, ORIGIN, [(0, 1.87), (.081, 1.9), (.424, 1.9), (.503, 1.846)], 32)
    part.turn(RICE, ORIGIN, [(.43, 1.827), (.55, 1.867), (.683, 1.824), (.75, 1.78),
                             (7.62, 1.192), (7.837, 1.234), (8.16, 1.606)], 32)
    part.turn(RED, ORIGIN, [(6.138, 1.339), (6.184, 1.354), (7.238, 1.264), (7.27, 1.239)], 32)
    part.turn(BLUE, ORIGIN, [(8, 1.474), (8.154, 1.884), (8.29, 1.891), (8.345, 1.84)], 32)
    part.turn(NAVY, ORIGIN, [(8.33, 1.847), (8.404, 1.847)], 32)
    part.turn(PAPER, ORIGIN, [(8.4, 1.167), (8.561, 1.167), (8.635, 1.074)], 24)
    for index in range(16):
        strut = part.at(yaw=index * tau / 16)
        strut.tube(NAVY, [(0, 8.379, 1.746), (0, 9.238, 1.746)], .041, 6)
        if index % 2 == 0:
            strut.tube(BLUE, [(0, 7.651, 1.149), (0, 8.152, 1.713)], .073, 6)
            strut.oval(GOLD, (0, 9.244, 1.746), (.068, .081, .068), 6)
            strut.box(NAVY, (0, 9.289, 1.062), (.091, 1.502, .13), .017)
    for level, radius in ((8.705, .029), (9.217, .051)):
        part.hoop(NAVY, (0, level, 0), 1.746, radius, 32)
    part.turn('fff19a', ORIGIN, [(8.592, 1.057), (9.989, 1.057)], 16, material='Glass')
    part.turn(BRASS, ORIGIN, [(8.58, .552), (8.751, .334), (9.827, .334), (9.971, .552)], 16)
    part.turn('fff4a1', ORIGIN, [(8.729, .41), (8.935, .67), (9.22, .749),
                                (9.47, .749), (9.74, .635), (9.891, .38)], 16)
    for index in range(5):
        level = 8.936 + index * .183
        radius = .794 - .026 * (index - 2) ** 2
        part.turn('ffcf56' if index % 2 else RICE, ORIGIN,
                  [(level - .062, radius), (level, radius + .063), (level + .054, radius)], 16)
    part.turn(NAVY, ORIGIN, [(9.937, 1.149), (10.049, 1.232), (10.126, 1.502)], 24)
    part.turn(RED, ORIGIN, [(10.103, 1.494), (10.17, 1.546), (10.244, 1.523), (10.352, 1.312),
                            (10.628, 1.227), (10.877, 1.065), (11.095, .843), (11.247, .575)], 32)
    part.turn(SCARLET, ORIGIN, [(10.171, 1.553), (10.245, 1.539)], 32)
    for index in range(8):
        part.at(yaw=index * pi / 4).tube(WINE, [(0, 10.241, 1.51), (0, 10.353, 1.316),
                                                (0, 10.631, 1.23), (0, 10.88, 1.069),
                                                (0, 11.1, .848), (0, 11.239, .562)], .03, 6)
    part.turn(BRASS, ORIGIN, [(11.222, .613), (11.278, .607), (11.3, .542)], 24)
    for index in range(4):
        level = 3.569 + (index % 2) * 1.016
        radius = 1.78 - (level - .75) * .588 / 6.87
        portal = part.at(yaw=index * pi / 2).at((0, level, radius), tilt=.0854)
        portal.tube(NAVY, [(0, 0, -.101), (0, 0, .093)], .401, 16)
        portal.tube('6fcad5', [(0, 0, .073), (0, 0, .116)], .302, 16)
        portal.at((0, 0, .116), tilt=pi / 2).hoop(GOLD, ORIGIN, .31, .038, 16)
        portal.box(BLUE, (0, 0, .128), (.055, .566, .046))
        portal.box(BLUE, (0, 0, .129), (.566, .055, .046))
    for index, color in enumerate((PAPER, NAVY, BLUE)):
        radius = .677 - .094 * index
        arch = [(-radius, .256), (radius, .256)] + [
            (radius * cos(angle * pi / 10), 1.926 + radius * sin(angle * pi / 10)) for angle in range(11)]
        part.loft(color, [[(east, level, forward + index * .074 - .085 * level)
                           for east, level in arch] for forward in (1.515, 1.902)])
    part.tube(GOLD, [(0, 1.89, 1.868), (0, 1.89, 1.955)], .227, 12)
    part.tube(SEA, [(0, 1.89, 1.948), (0, 1.89, 1.969)], .157, 12)
    part.oval(GOLD, (.312, 1.198, 1.961), (.082, .082, .076))
    for step in range(2):
        part.box(STONE if step else MIST, (0, .079 * (2 - step), 2.084 + step * .329),
                 (1.508 + step * .277, .158 * (2 - step), .506), .035)


def bridge_rise(east):
    return .95 * (1 - (east / 5) ** 2)


def bridge(part):
    def arc(color, stations, forward, width, low, high, bevel=None):
        part.loft(color, [[(east, bridge_rise(east) + level, forward + side * width / 2)
                           for level, side in ((low, -1), (low, 1), (high, 1), (high, -1))]
                          for east in stations], bevel)

    stations = [index / 3 for index in range(-15, 16)]
    joints = [east for east in stations if abs(east) > .36] + [-.17, .17]
    joints.sort()
    for index, (start, end) in enumerate(zip(joints, joints[1:])):
        plank = [start, 0, end] if start < 0 < end else [start, end]
        arc((TIMBER, 'ad5931', 'bd6936', 'ab5533')[index % 4], plank, 0, 2.2, -.182, 0, .017)
    for side in SIDES:
        forward = side * .958
        arc(RED, stations, forward, .206, -.408, -.09, .035)
        arc(WINE, stations, forward, .181, -.44, -.348)
        arc(RED, stations, forward, .106, .302, .398, .017)
        arc(RED, stations, forward, .168, .795, .946, .035)
        arc(SCARLET, stations, forward, .115, .936, .97, .012)
        for index in range(-9, 10):
            east = 4.856 * index / 9
            post = part.at((east, bridge_rise(east), forward))
            if index % 3:
                post.box(RED, (0, .591, 0), (.079, .486, .079), .012)
                continue
            post.box(RED, (0, .348, 0), (.194, 1.555, .207), .022)
            post.box(WINE, (0, .113, 0), (.237, .178, .237), .022)
            post.box(NAVY, (0, 1.061, 0), (.232, .151, .228), .022)
            post.turn(BRASS, ORIGIN, [(1.126, .135), (1.173, .142), (1.211, .086)], 10)
            post.turn(GOLD, ORIGIN, [(1.196, .081), (1.232, .123), (1.307, .129),
                                     (1.355, .098), (1.409, .041), (1.483, .017)], 10)
            post.tube(BRASS, [(0, -.183, side * .079), (0, -.183, side * .129)], .054, 6)


def wheel(part):
    hub = part.at(tilt=pi / 2)
    hub.turn(TIMBER, ORIGIN, [(-.881, .302), (-.814, .362), (.814, .362), (.881, .302)], 16)
    for side in SIDES:
        cheek = hub.at((0, side * .443, 0))
        cheek.turn(WALNUT, ORIGIN, [(-.088, 2.49), (-.088, 2.764), (.088, 2.764), (.088, 2.49)], 48, loop=True)
        cheek.turn(CEDAR, (0, side * .084, 0), [(-.018, 2.532), (-.018, 2.71),
                                               (.018, 2.71), (.018, 2.532)], 48, loop=True)
        cheek.turn(WALNUT, ORIGIN, [(-.102, .487), (-.073, .562), (.084, .562), (.124, .498)], 16)
        cheek.turn(SLATE, (0, side * .278, 0), [(-.093, .405), (.093, .405)], 16)
        cheek.turn(HONEY, (0, side * .432, 0), [(-.035, .217), (.035, .217)], 12)
        cheek.box(WALNUT, (0, side * .476, 0), (.185, .074, .185), .017)
    for index in range(16):
        spoke = part.at(roll=index * tau / 16)
        for side in SIDES:
            spoke.box(CEDAR if index % 2 else TIMBER, (0, 1.519, side * .382), (.147, 2.344, .166), .022)
            spoke.box(WALNUT, (0, 2.844, side * .461), (.215, .527, .157), .022)
            spoke.tube(GOLD, [(0, 2.62, side * .521), (0, 2.62, side * .576)], .063, 7)
            spoke.tube(BRASS, [(0, .454, side * .531), (0, .454, side * .577)], .044, 6)
        blade = spoke.at((0, 2.868, 0), roll=.156)
        blade.box(HONEY if index % 2 else 'd5843c', ORIGIN, (.144, .459, 1.17), .022)
        blade.box(PINE, (-.011, .194, 0), (.167, .079, 1.18), .017)
        spoke.at(roll=pi / 16).box(TIMBER, (0, 2.526, 0), (.162, .146, .912), .022)


def bamboo(part, length, radius, slant=0):
    part.loft(BAMBOO, [[(east * width, level + east * cut, forward * width)
                       for east, forward in circle(12)] for level, width, cut in
                      ((0, radius, 0), (length, radius, slant), (length, radius * .74, slant * .74),
                       (length - radius * 1.6, radius * .74, 0))])
    part.turn(LEAF, ORIGIN, [(length - radius * 1.63, radius * .796),
                             (length - radius * 1.54, radius * .796)], 12)
    for junction in (.218, .718):
        part.turn(REED, (0, length * junction, 0), [(-.028, radius), (-.019, radius * 1.129),
                                                   (.017, radius * 1.129), (.028, radius)], 12)


def fountain(part, height, reach, floor):
    bamboo(part, height, .126, .034)
    outlet = part.at((0, height - .194, 0), tilt=pi / 2 + .172)
    bamboo(outlet, reach, .087, .036)
    for offset in (-.31, -.083):
        part.turn(WALNUT, (0, height + offset, 0), [(0, .138), (.049, .138)], 12)
    tip = height - .194 - sin(.172) * reach
    forward = cos(.172) * reach
    flow = [(0, tip, forward - .021), (0, tip - .038, forward + .063),
            (0, tip - .123, forward + .104), (0, floor, forward + .145)]
    part.tube('7ae8e8', flow, (.037, .034, .027, .023), 7, material='Glass')
    part.tube('cffff5', flow, .014, 5)


def garden(part):
    basin = part.at((.341, 0, 0))
    basin.turn(STONE, ORIGIN, [(0, .485), (.103, .587), (.397, .753), (.59, .726),
                               (.64, .671), (.638, .47), (.53, .403), (.356, .31)], 14, soft=True)
    basin.turn(SLATE, ORIGIN, [(.034, .525), (.121, .603), (.189, .609)], 14)
    basin.turn(JADE, ORIGIN, [(.456, .376), (.5, .405)], 20)
    basin.turn('83ddd4', ORIGIN, [(.502, .396), (.568, .437)], 20, material='Glass')
    basin.hoop('b4fff1', (0, .571, 0), .192, .012, 16)
    fountain(part.at((-1.995, 0, 0), yaw=pi / 2), 1.753, .446, 1.067)
    for side in SIDES:
        post = part.at((-.893, 0, side * .195))
        bamboo(post, 1.107, .081, .053)
        for level in (.808, .854, .994):
            post.turn(TIMBER, ORIGIN, [(level, .09), (level + .036, .09)], 10)
    part.tube(WALNUT, [(-.893, .91, -.347), (-.893, .91, .347)], .048, 8)
    rocker = Part('ShishiOdoshiTube').at(roll=pi / 2 - .319).at((0, -.782, 0))
    bamboo(rocker, 1.412, .133, -.131)
    rocker.turn(WALNUT, ORIGIN, [(.718, .146), (.837, .146)], 12)
    part.rocker = rocker
    for index, (east, forward, radius) in enumerate(((-1.873, .213, .294), (-1.577, -.266, .329),
                                                    (-.36, -.427, .244), (-.232, .516, .196),
                                                    (.992, -.278, .236), (-1.112, .379, .216))):
        pebble = part.at((east, radius * .278, forward), yaw=index * 1.94)
        pebble.oval(SLATE if index % 2 else STONE, ORIGIN, (radius, radius * .65, radius * .849), 7, soft=True)
        if index % 2 == 0:
            pebble.oval(LEAF, (0, radius * .418, 0), (radius * .807, radius * .248, radius * .51), 6)


def bath(part):
    part.turn(WALNUT, ORIGIN, [(0, 1.449), (.385, 1.449), (.39, 1.36), (.08, 1.36)], 32)
    for index in range(32):
        stave = part.at(yaw=index * tau / 32)
        stave.box((HONEY, 'e79a50', PINE, 'e9a15c')[index % 4], (0, .228, 1.409), (.279, .456, .154), .017)
    part.turn(PINE, ORIGIN, [(.396, 1.49), (.451, 1.5), (.47, 1.474), (.47, 1.348),
                             (.451, 1.315), (.402, 1.323)], 48, loop=True)
    for level in (.081, .313):
        part.turn(SLATE, (0, level, 0), [(0, 1.482), (0, 1.498), (.052, 1.498), (.052, 1.482)], 48, loop=True)
    part.turn('38adba', ORIGIN, [(.093, 1.353), (.176, 1.353)], 40)
    part.turn('78ebe6', ORIGIN, [(.183, 1.331), (.247, 1.331)], 40, material='Glass')
    for index in range(3):
        part.at((.024 * index, 0, 1.644 + index * .293), yaw=.083 - .064 * index).box(
            (STONE, MIST, SLATE)[index], (0, .057 * (3 - index), 0),
            (1.132 + .177 * index, .114 * (3 - index), .414), .035)
    tap = part.at(yaw=-.767).at((0, 0, -1.574))
    fountain(tap, 1.217, .734, .24)
    for radius in (.121, .254):
        tap.hoop('befbf5', (0, .251, .867), radius, .011, 18)
    for side in SIDES:
        tap.oval(STONE, (side * .216, .097, -.1), (.314, .198, .247), 8, soft=True)
    bucket = part.at((-.416, .218, .124), tilt=.076, yaw=.634, roll=-.061)
    bucket.turn(HONEY, ORIGIN, [(0, .192), (.219, .235), (.245, .23), (.245, .196),
                                (.22, .192), (.036, .163)], 16)
    for level in (.041, .158):
        bucket.hoop(WALNUT, (0, level, 0), .201 + .19 * level, .014, 16)
    bucket.tube(PINE, [(.219 * cos(index * pi / 10), .182 + .221 * sin(index * pi / 10), 0)
                       for index in range(11)], .02, 6)
    bucket.box(RICE, (.09, .267, 0), (.168, .053, .467), .017)
    bucket.box(PAPER, (.09, .207, .231), (.168, .163, .052), .017)
    bucket.box(SEA, (.09, .156, .256), (.171, .023, .015))


def cup(part):
    part.turn(TIMBER, ORIGIN, [(0, .112), (.023, .136), (.034, .131)], 12)
    part.turn(RICE, ORIGIN, [(.029, .059), (.054, .074), (.171, .089), (.186, .085),
                             (.186, .074), (.132, .068)], 12)
    part.turn(JADE, ORIGIN, [(.079, .079), (.115, .085)], 12)
    part.turn('85a33c', ORIGIN, [(.139, .069), (.164, .072)], 12)


def tea_service(part):
    part.box(INK, (0, .037, 0), (.759, .074, .937), .035)
    part.box(WINE, (0, .079, 0), (.689, .031, .863), .012)
    pot = part.at((-.046, .095, -.126), yaw=-.189)
    pot.turn(JADE, ORIGIN, [(0, .134), (.069, .206), (.192, .202), (.276, .135)], 12, soft=True)
    pot.turn(TILE, ORIGIN, [(.235, .144), (.268, .178), (.287, .154), (.313, .048)], 12)
    pot.oval(GOLD, (0, .332, 0), (.051, .046, .051))
    pot.tube(JADE, [(-.115, .093, 0), (-.232, .142, 0), (-.275, .267, 0)], (.085, .056, .046), 8)
    pot.tube(TILE, [(.143, .145, 0), (.355, .207, 0)], (.047, .072), 9)
    for side in SIDES:
        cup(part.at((side * .168, .096, .239)))


def sweets(part):
    part.turn(WINE, ORIGIN, [(0, .287), (.061, .353), (.079, .346)], 16)
    part.turn(PAPER, ORIGIN, [(.073, .26), (.084, .293)], 16)
    for side in SIDES:
        skewer = part.at((side * .096, .165, 0), yaw=-.216 * side)
        skewer.tube(BRASS, [(0, 0, -.311), (0, 0, .409)], .014, 6)
        for index, color in enumerate(('f48d9b', RICE, '9ac758')):
            skewer.oval(color, (0, 0, (index - 1) * .157), (.088, .086, .087), 8)


def parasol(part):
    part.turn(SLATE, ORIGIN, [(0, .51), (.102, .525), (.206, .431), (.236, .241)], 16)
    part.turn(WALNUT, ORIGIN, [(.2, .106), (4.699, .097)], 12)
    part.turn(GOLD, ORIGIN, [(3.279, .146), (3.342, .189), (3.473, .179), (3.531, .14)], 12)

    def silk(color, profile):
        part.loft(color, [[(radius * east, level - (index % 2) * radius * .014, radius * forward)
                           for index, (east, forward) in enumerate(circle(48))]
                          for radius, level in profile], loop=True)

    silk('db2c31', [(.136, 4.688), (1.593, 4.354), (3.16, 3.862), (3.624, 3.627),
                    (3.624, 3.563), (3.16, 3.806), (1.593, 4.298), (.136, 4.628)])
    silk('ffb96a', [(3.213, 3.851), (3.294, 3.81), (3.294, 3.774), (3.213, 3.815)])
    silk(WINE, [(3.552, 3.682), (3.635, 3.642), (3.635, 3.545), (3.552, 3.586)])
    for index in range(24):
        rib = part.at(yaw=index * tau / 24)
        rib.tube('ff7851', [(0, 4.663, .106), (0, 4.352, 1.593), (0, 3.857, 3.16),
                            (0, 3.616, 3.637)], .026, 5)
        rib.tube(PINE, [(0, 4.591, .147), (0, 4.292, 1.588), (0, 3.789, 3.16),
                        (0, 3.565, 3.66)], .03, 6)
        rib.tube(HONEY, [(0, 3.396, .138), (0, 4.298, 1.578)], .029, 6)
    part.turn(WINE, ORIGIN, [(4.524, .397), (4.652, .458), (4.722, .277), (4.748, .157)], 24)
    part.turn(GOLD, ORIGIN, [(4.712, .157), (4.792, .152), (4.88, .079)], 12)
    for side in SIDES:
        seat = part.at((side * 1.59, 0, 0))
        seat.box(TIMBER, (0, .485, 0), (.89, .163, 3.6), .035)
        seat.box('dc2437', (0, .585, 0), (.924, .1, 3.377), .035)
        seat.box(WALNUT, (0, .216, 0), (.132, .119, 2.901), .017)
        for end in SIDES:
            seat.box(WALNUT, (0, .215, end * 1.424), (.707, .43, .164), .022)
            seat.box(RED, (0, .637, end * 1.548), (.92, .014, .105))
            seat.box(WINE, (end * .451, .467, 0), (.054, .282, 3.336), .017)
            seat.box('ffbd74', (end * .481, .374, 0), (.014, .025, 3.292))
        if side < 0:
            sweets(seat.at((0, .635, 1.053), yaw=.124))
        else:
            tea_service(seat.at((0, .635, -1.037)))


def bench(part):
    for end in SIDES:
        foot = part.at((end * .696, 0, 0))
        foot.box(WALNUT, (0, .311, 0), (.167, .126, .627), .022)
        for side in SIDES:
            foot.at((0, .171, side * .192), tilt=-side * .117).box(TIMBER, ORIGIN, (.129, .349, .137), .022)
        foot.at((0, .558, -.267), tilt=-.14).box(WALNUT, ORIGIN, (.104, .831, .103), .017)
    part.box(CEDAR, (0, .217, 0), (1.511, .102, .108), .017)
    for index, shade in enumerate((HONEY, 'd78842', 'ebb05c')):
        part.box(shade, (0, .417, (index - 1) * .181 + .037), (1.9, .086, .169), .022)
    for index, shade in enumerate((CEDAR, HONEY)):
        plank = part.at((0, .68 + index * .187, -.209 - index * .027), tilt=-.14)
        plank.box(shade, ORIGIN, (1.9, .161, .084), .022)
        for side in SIDES:
            plank.tube(BRASS, [(side * .696, 0, .032), (side * .696, 0, .053)], .022, 8)
    tray = part.at((.724, .46, .058), yaw=-.113)
    tray.box(WALNUT, (0, .023, 0), (.377, .046, .339), .012)
    cup(tray.at((0, .046, 0)))


def enamel(name):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    material = bpy.data.materials.new(name)
    material.diffuse_color = (1, 1, 1, 1)
    material.roughness = .77
    material.use_backface_culling = False
    if name == 'Glass':
        material.use_nodes = True
        shader = material.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = (1, 1, 1, 1)
        shader.inputs['Alpha'].default_value = .38
        shader.inputs['Roughness'].default_value = .14
        shader.inputs['Emission Color'].default_value = (1, .92, .72, 1)
        shader.inputs['Emission Strength'].default_value = .12
        material.surface_render_method = 'BLENDED'
    return material


def add_color(mesh, colors):
    layer = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
    for attr, color in zip(layer.data, colors, strict=True):
        attr.color = color
    mesh.color_attributes.active_color_index = 0


def bake(data, style, destination):
    points, faces, colors = data
    source = bpy.data.meshes.new('Cages')
    source.from_pydata(points, [], faces)
    edit = bmesh.new()
    edit.from_mesh(source)
    bmesh.ops.recalc_face_normals(edit, faces=list(edit.faces))
    edit.to_mesh(source)
    edit.free()
    add_color(source, colors)
    obj = bpy.data.objects.new('Finish', source)
    bpy.context.scene.collection.objects.link(obj)
    if style == 'soft':
        modifier = obj.modifiers.new('Catmull-Clark', 'SUBSURF')
        modifier.subdivision_type = 'CATMULL_CLARK'
        modifier.levels = 1
    elif style:
        modifier = obj.modifiers.new('Soft arrises', 'BEVEL')
        modifier.width = style
        modifier.segments = 2 if style >= .06 else 1
        modifier.limit_method = 'ANGLE'
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    result, polygons, shades = destination
    start = len(result)
    result.extend(tuple(vertex.co) for vertex in mesh.vertices)
    polygons.extend(tuple(index + start for index in face.vertices) for face in mesh.polygons)
    shades.extend(tuple(attr.color) for attr in mesh.color_attributes['Color'].data)
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(source)


def assemble(part, pivot=None):
    root = pivot or bpy.data.objects.new(part.name, None)
    if pivot is None:
        bpy.context.scene.collection.objects.link(root)
    merged = defaultdict(geometry)
    for (material, style), data in part.cages.items():
        bake(data, style, merged[material])
    for material, (points, faces, colors) in merged.items():
        name = part.name if pivot else part.name + '_' + material
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(points, [], faces)
        assert not mesh.validate(), name
        edit = bmesh.new()
        edit.from_mesh(mesh)
        assert all(edge.is_manifold and edge.is_contiguous for edge in edit.edges), name
        assert all(face.calc_area() > 1e-10 for face in edit.faces), name
        edit.free()
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=1.23)
        mesh.materials.append(enamel(material))
        add_color(mesh, colors)
        obj = bpy.data.objects.new(name, mesh)
        obj.parent = root
        bpy.context.scene.collection.objects.link(obj)
    if part.name == 'ShishiOdoshi':
        hinge = bpy.data.objects.new('ShishiOdoshiPivot', None)
        hinge.location = (-.893, 0, .91)
        hinge.parent = root
        bpy.context.scene.collection.objects.link(hinge)
        assemble(part.rocker, hinge)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    builders = dict.fromkeys(HOUSES, house)
    builders.update(Lighthouse=lighthouse, TaikoBridge=bridge, Waterwheel=wheel, ShishiOdoshi=garden,
                    HinokiBath=bath, NodateParasol=parasol, ScenicBench=bench)
    for name in ROOTS:
        part = Part(name)
        builders[name](part)
        assemble(part)
    OUTPUT.parent.mkdir(exist_ok=True, parents=True)
    status = bpy.ops.export_scene.gltf(filepath=str(OUTPUT), export_format='GLB', export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE',
        export_normals=True, export_texcoords=False, export_extras=False)
    assert status == {'FINISHED'}, status
    print('Exported:', OUTPUT, OUTPUT.stat().st_size, 'bytes')


def check_surface(name, points, triangles):
    from mathutils.bvhtree import BVHTree

    tree = BVHTree.FromPolygons(points.tolist(), triangles.tolist(), all_triangles=True)

    def height(east, forward):
        hit = tree.ray_cast((east, 15, forward), (0, -1, 0))[0]
        assert hit is not None, (name, east, forward)
        return hit.y

    if name in HOUSES:
        half, front, eaves = (4.1, 2.7, 4.9) if name == 'PostOffice' else (3.3, 2.3, 4.1)
        for east in (-half, -.471, 0, .91, half):
            for index in range(-10, 11):
                forward = front * index / 10
                level = eaves + .52 * (front + .85 - abs(forward)) + .27
                assert abs(height(east, forward) - level) < .08, (name, east, forward)
    elif name == 'TaikoBridge':
        assert abs(height(0, 0) - .95) < .0001
        assert abs(max(points[:, 0]) - 5) < .0001 and abs(max(points[:, 2]) - 1.1) < .0001
        for index in range(-99, 100):
            assert abs(height(index / 20, 0) - bridge_rise(index / 20)) < .021, index
    elif name == 'Lighthouse':
        assert abs(points[:, 1].max() - 11.3) < .0001
        assert abs(height(0, 0) - 11.3) < .0001
    elif name == 'ScenicBench':
        assert abs(height(0, 0) - .46) < .0001 and abs(max(points[:, 0]) - .95) < .0001
    elif name == 'HinokiBath':
        assert abs(max(points[points[:, 1] == .451, 0]) - 1.5) < .0001
    elif name == 'Waterwheel':
        assert abs(max(sqrt(east ** 2 + up ** 2) for east, up, _ in points) - 3.1) < .025
        assert all(abs(points[:, axis].max() + points[:, axis].min()) < .001 for axis in range(3))


def verify():
    '''Audit the binary actually consumed by the game, including split normal seams.'''
    import json
    import struct
    import numpy as np

    raw = OUTPUT.read_bytes()
    assert 300_000 <= len(raw) <= 3_500_000, len(raw)
    magic, version, size, length, kind = struct.unpack_from('<4sIII4s', raw)
    assert (magic, version, size, kind) == (b'glTF', 2, len(raw), b'JSON')
    doc = json.loads(raw[20:20 + length])
    nodes = doc['nodes']
    roots = [nodes[index] for index in doc['scenes'][doc['scene']]['nodes']]
    assert sorted(root['name'] for root in roots) == sorted(ROOTS)
    materials = {material['name']: material for material in doc['materials']}
    assert set(materials) == {'Pigment', 'Glass'} and materials['Glass']['alphaMode'] == 'BLEND'

    def data(index):
        accessor = doc['accessors'][index]
        view = doc['bufferViews'][accessor['bufferView']]
        offset = 28 + length + view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
        fields = {'VEC3': 3, 'VEC4': 4, 'SCALAR': 1}[accessor['type']]
        dtype = {5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: 'u1'}[accessor['componentType']]
        return np.frombuffer(raw, dtype, accessor['count'] * fields, offset).reshape(-1, fields)

    total = draws = 0
    for root in roots:
        name = root['name']
        slots = set()
        count = 0
        for child in root['children']:
            node = nodes[child]
            if node['name'] == 'ShishiOdoshiPivot':
                assert name == 'ShishiOdoshi' and np.allclose(node['translation'], [-.893, .91, 0])
                tube, = node['children']
                node = nodes[tube]
                assert node['name'] == 'ShishiOdoshiTube'
            assert not any(key in obj for obj in (node, root) for key in ('matrix', 'scale', 'rotation', 'translation'))
            primitive, = doc['meshes'][node['mesh']]['primitives']
            slot = doc['materials'][primitive['material']]['name']
            key = node['name'] if node['name'] == 'ShishiOdoshiTube' else slot
            assert key not in slots and primitive.get('mode', 4) == 4
            slots.add(key)
            attrs = primitive['attributes']
            points, normals, colors = [data(attrs[key]) for key in ('POSITION', 'NORMAL', 'COLOR_0')]
            triangles = data(primitive['indices']).reshape(-1, 3)
            assert len(points) == len(colors) == len(normals) and np.isfinite(points).all()
            assert np.allclose(np.linalg.norm(normals, axis=1), 1, atol=1e-4), name
            first, second, third = points[triangles].transpose(1, 0, 2)
            cross = np.cross(second - first, third - first)
            assert np.all(np.linalg.norm(cross, axis=1) > 1e-10), name
            assert np.all((normals[triangles] * cross[:, None]).sum(axis=2) > 0), name
            welded = np.unique(points, axis=0, return_inverse=True)[1].reshape(-1)[triangles]
            ends = np.roll(welded, -1, axis=1)
            outward = np.sort((welded * len(points) + ends).ravel())
            inward = np.sort((ends * len(points) + welded).ravel())
            assert np.array_equal(outward, inward), name
            if slot == 'Pigment':
                check_surface(name, points, triangles)
            count += len(triangles)
            draws += 1
        assert 'Pigment' in slots and count > 0
        if name == 'ShishiOdoshi':
            assert 'ShishiOdoshiTube' in slots
        print(name, count, 'triangles,', len(slots), 'primitives')
        total += count
    assert total < 130_000
    print('PASS:', len(raw), 'bytes,', len(roots), 'roots,', draws, 'primitives,', total, 'triangles')


if __name__ == '__main__':
    build()
    verify()
