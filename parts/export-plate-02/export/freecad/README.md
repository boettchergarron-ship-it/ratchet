# FreeCAD rebuild: Export benchmark: plate with boss (STEP-import base)

- Run `build_part.py` from FreeCAD (Macro > Macros... > Execute) or headless with `FreeCADCmd build_part.py`; it builds a PartDesign Body, prints the volume against the analysed part and writes `rebuilt.step`.
- Not run live yet (no FreeCAD here). Unverified: Pocket direction (Reversed=True cuts along the sketch normal), and datum-line/plane placement as pattern axis and mirror plane. A pattern of a pattern raises: PartDesign needs a MultiTransform.
- The base body is `base.step` (a STEP import), so the rebuild starts from it.
- Analysed volume 57249.0 mm3: a correct rebuild matches it within 0.1 %.
