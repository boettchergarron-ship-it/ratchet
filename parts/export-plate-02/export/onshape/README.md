# Onshape rebuild: Export benchmark: plate with boss (STEP-import base)

- `features.json` holds the Part Studio features in order as addPartStudioFeature bodies (BTMSketch-151 sketches, BTMFeature-134 cPlane/extrude/circularPattern/mirror). `@key` strings stand for the featureId of an earlier entry; push.py fills them in.
- `ONSHAPE_ACCESS_KEY=... ONSHAPE_SECRET_KEY=... python push.py` (stdlib only, API keys from the Onshape Developer Portal) creates a document, imports `base.step` when there is one, adds the features, exports the Part Studio as `rebuilt.step` and prints its volume against the analysed one (exit 0 match, 1 mismatch, 2 API error).
- Not run live yet (no key here). Endpoints and payload shapes follow onshape-public.github.io (Features, Import & Export, API Keys) and the FeatureScript std library parameter names; the unverified parts are marked in push.py and here: origin-plane sketch axes (Top x=X y=Y, Front x=X y=Z, Right x=Y y=Z), line/arc startParam/endParam meaning, interpolated-spline fields, qCreatedBy on REST featureIds, the pattern axis as a sketch line edge, and finding the Part Studio a STEP import creates.
- The base body is `base.step` (a STEP import), so the rebuild starts from it.
- Analysed volume 57249.0 mm3: a correct rebuild matches it within 0.1 %.
