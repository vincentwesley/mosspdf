"""Makes a large IFC model for MossPDF's size check (IFC to PDF on a 50 MB+ file). Not committed as a fixture.

Everything here is written by this script: no real project, client model or third-party sample is used, so the
file carries no licence of anyone else's. Standard library only. Run from the repo root:
    python3 -I scripts/cad/make-large-ifc.py [out_dir] [storeys] [units_per_side]
Defaults (24 storeys, 15 x 15 flats per storey) give a file of about 61 MB (59,424 elements, 5,400 rooms).

The model is an apartment block in millimetres (IFC4): per storey a floor slab, and per flat four walls with a door
and a window opening (filled by IfcDoor and IfcWindow), two columns, a bed, a table, a sofa as a small
triangulated mesh (IfcTriangulatedFaceSet, so web-ifc meshes more than boxes) and a named room with its area.
"""
import hashlib
import sys
from pathlib import Path

OUT_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/mosspdf-large-ifc")
STOREYS = int(sys.argv[2]) if len(sys.argv) > 2 else 24
SIDE = int(sys.argv[3]) if len(sys.argv) > 3 else 15
GUID_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"


class Ifc:
    def __init__(self, fh):
        self.fh = fh
        self.n = 0

    def add(self, text):
        self.n += 1
        self.fh.write(f"#{self.n}={text};\n")
        return f"#{self.n}"

    def guid(self, seed):
        h = int.from_bytes(hashlib.sha256(seed.encode()).digest()[:17], "big")
        out = GUID_CHARS[h % 4]
        h //= 4
        for _ in range(21):
            out += GUID_CHARS[h % 64]
            h //= 64
        return f"'{out}'"


def f(v):
    return f"{float(v):.1f}"


def build(fh):
    fh.write("\n".join([
        "ISO-10303-21;", "HEADER;",
        "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1');",
        f"FILE_NAME('large-block.ifc','2026-12-21T00:00:00',('MossPDF tests'),('MossPDF'),'make-large-ifc.py','make-large-ifc.py','');",
        "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;", ""]))
    m = Ifc(fh)
    pt = lambda x, y, z: m.add(f"IFCCARTESIANPOINT(({f(x)},{f(y)},{f(z)}))")
    pt2 = lambda x, y: m.add(f"IFCCARTESIANPOINT(({f(x)},{f(y)}))")
    zdir = m.add("IFCDIRECTION((0.,0.,1.))")
    ydir2 = m.add("IFCDIRECTION((0.,1.))")
    world = m.add(f"IFCAXIS2PLACEMENT3D({pt(0, 0, 0)},{zdir},{m.add('IFCDIRECTION((1.,0.,0.))')})")
    ctx = m.add(f"IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,{world},$)")
    body = m.add(f"IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,{ctx},$,.MODEL_VIEW.,$)")
    units = [m.add("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)"), m.add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"), m.add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)")]
    ua = m.add(f"IFCUNITASSIGNMENT(({','.join(units)}))")
    project = m.add(f"IFCPROJECT({m.guid('project')},$,'Large block',$,$,$,$,({ctx}),{ua})")

    def placement(rel, x=0, y=0, z=0):
        return m.add(f"IFCLOCALPLACEMENT({rel or '$'},{m.add(f'IFCAXIS2PLACEMENT3D({pt(x, y, z)},$,$)')})")

    def box(cx, cy, dx, dy, z0, h, along_y=False):
        at2 = m.add(f"IFCAXIS2PLACEMENT2D({pt2(cx, cy)},{ydir2 if along_y else '$'})")
        prof = m.add(f"IFCRECTANGLEPROFILEDEF(.AREA.,$,{at2},{f(dx)},{f(dy)})")
        solid = m.add(f"IFCEXTRUDEDAREASOLID({prof},{m.add(f'IFCAXIS2PLACEMENT3D({pt(0, 0, z0)},$,$)')},{zdir},{f(h)})")
        rep = m.add(f"IFCSHAPEREPRESENTATION({body},'Body','SweptSolid',({solid}))")
        return m.add(f"IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))")

    def mesh(x0, y0, w, d, h, rings=6):
        """A rounded block as a triangle mesh: a ring of points at the bottom and the top, capped."""
        import math
        pts = []
        for z in (0.0, h):
            for i in range(rings * 4):
                a = 2 * math.pi * i / (rings * 4)
                pts.append((x0 + w / 2 + w / 2 * math.cos(a), y0 + d / 2 + d / 2 * math.sin(a), z))
        n = rings * 4
        coords = m.add("IFCCARTESIANPOINTLIST3D((" + ",".join(f"({f(a)},{f(b)},{f(c)})" for a, b, c in pts) + "),$)")
        tris = []
        for i in range(n):
            j = (i + 1) % n
            tris += [(i + 1, j + 1, n + j + 1), (i + 1, n + j + 1, n + i + 1)]
        for i in range(1, n - 1):
            tris += [(1, i + 2, i + 1), (n + 1, n + i + 1, n + i + 2)]
        fs = m.add("IFCTRIANGULATEDFACESET(" + coords + ",$,.T.,(" + ",".join(f"({a},{b},{c})" for a, b, c in tris) + "),$)")
        rep = m.add(f"IFCSHAPEREPRESENTATION({body},'Body','Tessellation',({fs}))")
        return m.add(f"IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))")

    site_plc = placement(None)
    site = m.add(f"IFCSITE({m.guid('site')},$,'Site',$,$,{site_plc},$,$,.ELEMENT.,$,$,$,$,$)")
    bldg_plc = placement(site_plc)
    bldg = m.add(f"IFCBUILDING({m.guid('building')},$,'Block',$,$,{bldg_plc},$,$,.ELEMENT.,$,$,$)")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-project')},$,$,$,{project},({site}))")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-site')},$,$,$,{site},({bldg}))")

    U, T, H = 6000.0, 200.0, 3000.0
    storeys = []
    for level in range(STOREYS):
        name = "Ground floor" if level == 0 else f"Level {level}"
        plc = placement(bldg_plc, 0, 0, level * H)
        s = m.add(f"IFCBUILDINGSTOREY({m.guid('storey' + name)},$,'{name}',$,$,{plc},$,$,.ELEMENT.,{f(level * H)})")
        storeys.append(s)
        items, spaces = [], []
        k = [0]

        def tag(what):
            k[0] += 1
            return m.guid(f"{name}/{what}/{k[0]}")

        def element(kind, what, shape, extra=""):
            e = m.add(f"{kind}({tag(what)},$,'{what}',$,$,{placement(plc)},{shape},${extra})")
            items.append(e)
            return e

        element("IFCSLAB", "Floor slab", box(SIDE * U / 2, SIDE * U / 2, SIDE * U, SIDE * U, -200, 200), ",.FLOOR.")
        for ux in range(SIDE):
            for uy in range(SIDE):
                X, Y = ux * U, uy * U
                flat = f"{level:02d}-{ux:02d}{uy:02d}"
                south = element("IFCWALL", f"Wall {flat} S", box(X + U / 2, Y + T / 2, U, T, 0, H - 200), ",.STANDARD.")
                element("IFCWALL", f"Wall {flat} N", box(X + U / 2, Y + U - T / 2, U, T, 0, H - 200), ",.STANDARD.")
                element("IFCWALL", f"Wall {flat} W", box(X + T / 2, Y + U / 2, U - 2 * T, T, 0, H - 200, True), ",.STANDARD.")
                element("IFCWALL", f"Wall {flat} E", box(X + U - T / 2, Y + U / 2, U - 2 * T, T, 0, H - 200, True), ",.STANDARD.")
                for what, x0, w, z0, h, kind, extra in [
                    ("Door", X + 800, 900, 0, 2100, "IFCDOOR", ",2100.,900.,.DOOR.,.SINGLE_SWING_LEFT.,$"),
                    ("Window", X + 3000, 1800, 900, 1200, "IFCWINDOW", ",1200.,1800.,.WINDOW.,.SINGLE_PANEL.,$"),
                ]:
                    o = m.add(f"IFCOPENINGELEMENT({tag(what + ' opening')},$,'{what} opening',$,$,{placement(plc)},{box(x0 + w / 2, Y + T / 2, w, T, z0, h)},$,.OPENING.)")
                    m.add(f"IFCRELVOIDSELEMENT({tag('voids')},$,$,$,{south},{o})")
                    d = element(kind, what, box(x0 + w / 2, Y + T / 2, w, 60, z0, h), extra)
                    m.add(f"IFCRELFILLSELEMENT({tag('fills')},$,$,$,{o},{d})")
                for i, (cx, cy) in enumerate([(X + T + 200, Y + T + 200), (X + U - T - 200, Y + U - T - 200)]):
                    element("IFCCOLUMN", f"Column {flat}/{i + 1}", box(cx, cy, 250, 250, 0, H - 200), ",.COLUMN.")
                element("IFCFURNITURE", "Bed", box(X + 1500, Y + 4000, 1600, 2000, 0, 450), ",.BED.")
                element("IFCFURNITURE", "Table", box(X + 4200, Y + 2500, 1200, 800, 700, 40), ",.TABLE.")
                element("IFCFURNITURE", "Sofa", mesh(X + 3600, Y + 4300, 1800, 800, 700), ",.SOFA.")
                sp = m.add(f"IFCSPACE({tag('space')},$,'{flat}',$,$,{placement(plc)},{box(X + U / 2, Y + U / 2, U - 2 * T, U - 2 * T, 0, H - 200)},'Flat {flat}',.ELEMENT.,.INTERNAL.,$)")
                spaces.append(sp)
                q = m.add(f"IFCQUANTITYAREA('NetFloorArea',$,$,{(U - 2 * T) ** 2 / 1e6:.2f},$)")
                eq = m.add(f"IFCELEMENTQUANTITY({tag('qto')},$,'Qto_SpaceBaseQuantities',$,$,({q}))")
                m.add(f"IFCRELDEFINESBYPROPERTIES({tag('defq')},$,$,$,({sp}),{eq})")
        m.add(f"IFCRELCONTAINEDINSPATIALSTRUCTURE({tag('contains')},$,$,$,({','.join(items)}),{s})")
        m.add(f"IFCRELAGGREGATES({tag('spaces')},$,$,$,{s},({','.join(spaces)}))")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-building')},$,$,$,{bldg},({','.join(storeys)}))")
    fh.write("ENDSEC;\nEND-ISO-10303-21;\n")


if __name__ == "__main__":
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / "large-block.ifc"
    with out.open("w", encoding="ascii", newline="\n") as fh:
        build(fh)
    print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB)")
