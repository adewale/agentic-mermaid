"""Generate the symbols a certificate may count as measured in bundled Inter.

A viewer shapes a line that holds non-ASCII text itself, so the certificate
knows where its ink ends only from what layout reserved: every non-ASCII glyph
takes NON_ASCII_RESERVE_EM (src/shared/prepared-text.ts). A symbol is listed
when, in all four bundled Inter weights, Inter has a glyph for it, its advance
is at most that reserve, and its ink stays inside the `natural` overhang of
Inter in TEXT_INK_OVERHANG (src/scene/bounds.ts) and the line box, 1em above to
0.3em below the baseline. A wider glyph is left out: nothing checks that a
label's ink stays inside its node, so only the reserve makes a pass honest.

Requires the system HarfBuzz shared library. No Python packages are required.
"""
import ctypes as C
import ctypes.util
import hashlib
import re
import unicodedata
from pathlib import Path

root = Path(__file__).resolve().parents[2]
hb = C.CDLL(ctypes.util.find_library('harfbuzz'))
FACES = ['Inter-Regular.ttf', 'Inter-Medium.ttf', 'Inter-SemiBold.ttf', 'Inter-Bold.ttf']
# Greek letters, then the symbol blocks. Spaces and format characters of
# General Punctuation before U+2010 are left out.
BLOCKS = [
    (0x0391, 0x03C9), (0x2010, 0x205E), (0x20A0, 0x20CF), (0x2100, 0x214F),
    (0x2190, 0x21FF), (0x2200, 0x22FF), (0x2300, 0x23FF), (0x2400, 0x243F),
    (0x2500, 0x257F), (0x25A0, 0x25FF), (0x2600, 0x26FF), (0x2700, 0x27BF),
]


def bind(name, result, *args):
    function = getattr(hb, name)
    function.restype, function.argtypes = result, args
    return function


class Extents(C.Structure):
    _fields_ = [(name, C.c_int32) for name in ['x_bearing', 'y_bearing', 'width', 'height']]


blob_create = bind('hb_blob_create_from_file_or_fail', C.c_void_p, C.c_char_p)
face_create = bind('hb_face_create', C.c_void_p, C.c_void_p, C.c_uint)
face_upem = bind('hb_face_get_upem', C.c_uint, C.c_void_p)
font_create = bind('hb_font_create', C.c_void_p, C.c_void_p)
set_funcs = bind('hb_ot_font_set_funcs', None, C.c_void_p)
set_scale = bind('hb_font_set_scale', None, C.c_void_p, C.c_int, C.c_int)
nominal_glyph = bind('hb_font_get_nominal_glyph', C.c_int, C.c_void_p, C.c_uint32, C.POINTER(C.c_uint32))
h_advance = bind('hb_font_get_glyph_h_advance', C.c_int32, C.c_void_p, C.c_uint32)
glyph_extents = bind('hb_font_get_glyph_extents', C.c_int, C.c_void_p, C.c_uint32, C.POINTER(Extents))


def constant(path, pattern):
    match = re.search(pattern, (root / path).read_text())
    if not match:
        raise RuntimeError('Cannot find ' + pattern + ' in ' + path)
    return [float(value) for value in match.groups()]


[reserve] = constant('src/shared/prepared-text.ts', r'NON_ASCII_RESERVE_EM = ([\d.]+)')
[left, right] = constant('src/scene/bounds.ts', r"'inter': \{.*natural: \[([\d.]+), ([\d.]+)\]")
fonts = []
hashes = []
for filename in FACES:
    path = root / 'assets/fonts' / filename
    blob = blob_create(str(path).encode())
    if not blob:
        raise RuntimeError('Cannot read ' + str(path))
    face = face_create(blob, 0)
    upem = face_upem(face)
    font = font_create(face)
    set_funcs(font)
    set_scale(font, upem, upem)
    fonts.append((font, upem))
    hashes.append('// ' + filename + ' sha256 ' + hashlib.sha256(path.read_bytes()).hexdigest() + '\n')


def fits(code):
    for font, upem in fonts:
        glyph, ink = C.c_uint32(), Extents()
        if not nominal_glyph(font, code, C.byref(glyph)) or not glyph_extents(font, glyph, C.byref(ink)):
            return False
        advance = h_advance(font, glyph)
        if (advance > reserve * upem or -ink.x_bearing > left * upem or ink.x_bearing + ink.width - advance > right * upem
                or ink.y_bearing > upem or -(ink.y_bearing + ink.height) > 0.3 * upem):
            return False
    return True


codes = [code for start, end in BLOCKS for code in range(start, end + 1)
         if unicodedata.category(chr(code))[0] not in 'CMZ' and fits(code)]
ranges = []
for code in codes:
    if ranges and ranges[-1][1] == code - 1:
        ranges[-1][1] = code
    else:
        ranges.append([code, code])
text = ''.join('\\\\u%04x' % start + ('' if start == end else '-\\\\u%04x' % end) for start, end in ranges)
(root / 'src/inter-symbols.ts').write_text(
    '// Runtime-consumed symbols whose advance and ink every bundled Inter weight keeps inside the\n'
    '// space layout reserves for a non-ASCII glyph. Regenerate with scripts/build/generate-inter-symbols.py,\n'
    '// which states the condition.\n'
    + ''.join(hashes)
    + '/** The reserve, in em, the list was generated against. */\n'
    + 'export const INTER_SYMBOLS_RESERVE_EM = ' + repr(reserve) + '\n'
    + '/** ' + str(len(codes)) + ' code points, as the inside of a regular-expression character class. */\n'
    + "export const INTER_SYMBOLS = '" + text + "'\n")
print(len(codes), 'symbols in', len(ranges), 'ranges')
