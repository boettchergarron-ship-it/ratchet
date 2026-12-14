# FreeCAD rebuild: Export benchmark: patterned plate (sketch base)

- Run `build_part.py` from FreeCAD (Macro > Macros... > Execute) or headless with `FreeCADCmd build_part.py`; it builds a PartDesign Body, prints the volume against the analysed part and writes `rebuilt.step`.
- Not run live yet (no FreeCAD here). Unverified: Pocket direction (Reversed=True cuts along the sketch normal), and datum-line/plane placement as pattern axis and mirror plane. A pattern of a pattern raises: PartDesign needs a MultiTransform.
- Analysed volume 53347.2 mm3: a correct rebuild matches it within 0.1 %.
