# Fusion 360 rebuild: Export benchmark: plate with boss (STEP-import base)

- Run `build_part.py` from Fusion: Utilities > Add-Ins > Scripts and Add-Ins > Scripts > + (add this folder) > Run. It builds a parametric timeline (sketches on origin planes or offsets of them, extrudes, circular patterns, mirrors), exports `rebuilt.step` next to itself and shows the volume against the analysed part.
- Headless route: Autodesk Platform Services Design Automation for Fusion (Automation API) runs the same script as a TypeScript/Python work item on a hosted Fusion; wrap `run()` in its script entry point and upload `base.step` with it.
- Not run live yet: the API calls follow Autodesk's Fusion API reference but no Fusion install has executed this file. Unverified: extent sign for Positive/Negative directions, the profile choice (the region with the most loops), and that a STEP opened with importToNewDocument puts its body in the root component (if it lands in a sub-component, activate it first).
- The base body is `base.step` (a STEP import), so the rebuild starts from it.
- Analysed volume 57249.0 mm3: a correct rebuild matches it within 0.1 %.
