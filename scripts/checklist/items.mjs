// Every checklist item, keyed by its number in docs/CHECKLIST.md. Each section lives in its own file.

import { A } from "./items/a.mjs";
import { B } from "./items/b.mjs";
import { C } from "./items/c.mjs";
import { D, E } from "./items/d.mjs";
import { F, G } from "./items/f.mjs";
import { H, I } from "./items/h.mjs";
import { J } from "./items/j.mjs";
import { K } from "./items/k.mjs";
import { K2_ITEMS } from "./items/k2.mjs";
import { L } from "./items/l.mjs";
import { S } from "./items/s.mjs";

const ordered = { ...A, ...B, ...C, ...L, ...D, ...E, ...F, ...G, ...H, ...I, ...J, ...K2_ITEMS, ...K, ...S };

/** Item number to { title, run }, sorted by section in the document's order and by number inside a section. */
export const ITEMS = Object.fromEntries(
	Object.entries(ordered).sort(([a], [b]) => {
		const sections = "ABCLDEFGHIJKS";
		const bySection = sections.indexOf(a[0]) - sections.indexOf(b[0]);
		return bySection !== 0 ? bySection : Number(a.slice(1)) - Number(b.slice(1));
	}),
);
