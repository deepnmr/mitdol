// Decides which layers are mounted and in which order, from their manifests alone.
// A refused layer never stops the others: it is left out with a code, and whatever needed it is left out too.

import { satisfies } from "semver";
import type { LayerErrorCode } from "./errors.ts";
import type { LayerManifest } from "./manifest.ts";

/** A layer found on disk with a valid manifest and a discovery-assigned source priority. */
export interface LayerCandidate {
	manifest: LayerManifest;
	source: string;
	/** Discovery trust order: installed=0, settings=1, launcher=2, command line=3. */
	sourcePriority?: number;
}

/** A candidate that will not be mounted, and why. */
export interface LayerRejection {
	candidate: LayerCandidate;
	code: LayerErrorCode;
	message: string;
}

/** The mount plan: `order` lists the accepted layers, lower levels first. */
export interface LayerPlan {
	order: LayerCandidate[];
	rejected: LayerRejection[];
}

/**
 * Builds the mount plan. The result depends only on the set of candidates, never on their input order:
 * duplicate identities are selected by source priority and path, then mounted by level and name.
 */
export function resolveLayers(candidates: readonly LayerCandidate[], engineApiVersion: string): LayerPlan {
	const sorted = [...candidates].sort(
		(a, b) =>
			(a.sourcePriority ?? 3) - (b.sourcePriority ?? 3) || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0),
	);
	const rejected: LayerRejection[] = [];
	const byName = new Map<string, LayerCandidate>();
	const incompatible = new Set<string>();
	for (const candidate of sorted) {
		const { manifest } = candidate;
		if (!satisfies(engineApiVersion, manifest.engine)) {
			incompatible.add(manifest.name);
			rejected.push(
				reject(
					candidate,
					"LAYER_ENGINE_API_MISMATCH",
					`needs layer API ${manifest.engine}, this engine provides ${engineApiVersion}`,
				),
			);
			continue;
		}
		const first = byName.get(candidate.manifest.name);
		if (first === undefined) byName.set(candidate.manifest.name, candidate);
		else {
			rejected.push(
				reject(
					candidate,
					"LAYER_NAME_CONFLICT",
					`layer ${candidate.manifest.name} at ${candidate.source} conflicts with ${first.source}`,
				),
			);
		}
	}

	const mountOrder = [...byName.values()].sort(compareCandidates);
	const refusedBy = new Map<string, LayerErrorCode>();
	for (const candidate of mountOrder) {
		const own = ownProblem(candidate, byName, incompatible);
		if (own !== undefined) {
			refusedBy.set(candidate.manifest.name, own.code);
			rejected.push(own);
		}
	}
	// A layer whose lower layer was refused cannot mount either. Levels strictly decrease along `requires`
	// (anything else was refused above), so one pass in level order reaches every dependent.
	for (const candidate of mountOrder) {
		if (refusedBy.has(candidate.manifest.name)) continue;
		for (const dependency of Object.keys(candidate.manifest.requires)) {
			const code = refusedBy.get(dependency);
			if (code === undefined) continue;
			refusedBy.set(candidate.manifest.name, "LAYER_DEPENDENCY_UNAVAILABLE");
			rejected.push(
				reject(candidate, "LAYER_DEPENDENCY_UNAVAILABLE", `required layer ${dependency} was refused (${code})`),
			);
			break;
		}
	}
	const order = mountOrder.filter((candidate) => !refusedBy.has(candidate.manifest.name));
	// An incompatible copy does not hold its name: say which folder is used under it instead.
	for (const rejection of rejected) {
		if (rejection.code !== "LAYER_ENGINE_API_MISMATCH") continue;
		const { manifest, source } = rejection.candidate;
		const used = order.find((candidate) => candidate.manifest.name === manifest.name);
		if (used !== undefined)
			rejection.message += `; layer ${manifest.name} at ${source} is passed over, ${used.source} is used instead`;
	}
	return { order, rejected };
}

/** Order of mounting and of every per-layer listing: level, then name, then source folder. */
function compareCandidates(a: LayerCandidate, b: LayerCandidate): number {
	if (a.manifest.level !== b.manifest.level) return a.manifest.level - b.manifest.level;
	if (a.manifest.name !== b.manifest.name) return a.manifest.name < b.manifest.name ? -1 : 1;
	if (a.source === b.source) return 0;
	return a.source < b.source ? -1 : 1;
}

/** The first rule a candidate breaks by itself, or undefined. A cycle is reported before a level violation. */
function ownProblem(
	candidate: LayerCandidate,
	byName: ReadonlyMap<string, LayerCandidate>,
	incompatible: ReadonlySet<string>,
): LayerRejection | undefined {
	const { manifest } = candidate;
	for (const dependency of Object.keys(manifest.requires)) {
		if (!byName.has(dependency)) {
			if (incompatible.has(dependency))
				return reject(
					candidate,
					"LAYER_DEPENDENCY_UNAVAILABLE",
					`required layer ${dependency} was refused (LAYER_ENGINE_API_MISMATCH)`,
				);
			return reject(candidate, "LAYER_DEPENDENCY_MISSING", `required layer ${dependency} is not installed`);
		}
	}
	if (requiresItselfIndirectly(manifest.name, byName)) {
		return reject(candidate, "LAYER_DEPENDENCY_CYCLE", "its `requires` chain leads back to itself");
	}
	for (const [dependency, range] of Object.entries(manifest.requires)) {
		const lower = byName.get(dependency);
		if (lower === undefined) continue;
		if (lower.manifest.level >= manifest.level) {
			return reject(
				candidate,
				"LAYER_LEVEL_VIOLATION",
				`level ${manifest.level} may only require lower levels, ${dependency} is level ${lower.manifest.level}`,
			);
		}
		// Versions like 2026.12.28-1 count as prereleases, which a plain range check never accepts.
		if (!satisfies(lower.manifest.version, range, { includePrerelease: true })) {
			return reject(
				candidate,
				"LAYER_DEPENDENCY_VERSION_MISMATCH",
				`needs ${dependency} ${range}, installed is ${lower.manifest.version}`,
			);
		}
	}
	return undefined;
}

/** True when following `requires` from `start` reaches `start` again. */
function requiresItselfIndirectly(start: string, byName: ReadonlyMap<string, LayerCandidate>): boolean {
	const seen = new Set<string>();
	const pending = Object.keys(byName.get(start)?.manifest.requires ?? {});
	for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
		if (next === start) return true;
		if (seen.has(next)) continue;
		seen.add(next);
		pending.push(...Object.keys(byName.get(next)?.manifest.requires ?? {}));
	}
	return false;
}

function reject(candidate: LayerCandidate, code: LayerErrorCode, message: string): LayerRejection {
	return { candidate, code, message };
}
