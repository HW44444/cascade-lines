# Where the scanned assets come from

| File | Source | Licence | Real scan? |
|---|---|---|---|
| `js/scan-rock.js` | ambientCG "Rock04" photogrammetry, thinned | CC0 | Yes, shape |
| `rock.webp`, `rock-nh.webp` | Poly Haven `rock_05` | CC0 | Yes, surface |
| `snow-nh.webp` | ambientCG `Snow003` height, cracks from Poly Haven `sandstone_cracks` | CC0 | Yes, combined |
| `bark.webp`, `bark-n.webp` | Poly Haven `bark_brown_02` | CC0 | Yes |
| `fabric-n.webp` | ambientCG `Fabric026` | CC0 | Yes |
| `pine.webp` | npm `@dgreenheck/ez-tree` `pine_color.png` | MIT (`pine-LICENSE.txt`); the picture's own origin is not stated there | Photo-like branch cutout |
| `js/scan-rider.js`, `skin.webp` | MakeHuman base mesh and skin, via npm `ara3d-data` | CC0 | No: a modelled human, kit shaped by `tools/build-rider.py` |

The Poly Haven and ambientCG files were taken from the npm package
`aframe-enviropacks`, which redistributes them. The trees are grown in code
(`js/scan.js`) from the bark and branch pictures; they are not scans of trees.

Rebuild with the scripts in `tools/`; each says what it needs at the top.
