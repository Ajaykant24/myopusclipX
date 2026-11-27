# vendor/

A pruned copy of `fonttools` (pure Python, only what `fontTools.ttLib` needs to read font metrics),
installed with `pip install --target vendor "fonttools>=4.40"`, then the packages the engine never imports
(varLib, feaLib, qu2cu, cu2qu, ufoLib, subset, designspaceLib, colorLib, merge, mtiLib, otlLib, t1Lib, voltLib,
webUtils) and the compiled extensions were removed. `backend/caption_kit.js` puts this folder on `PYTHONPATH`
when it runs the engine. If the system already has fontTools, either works.

Changes to the kit as shipped (none affect how a template looks):
- `Word.sentence_end` / `sentence_end` in `load_words`: lets an app that shows words without punctuation keep
  sentence breaks (`group()` also breaks on it; a trailing `. ? !` still counts).
