// Who owns which registered name. One rule for every kind of name (tool, command, flag, shortcut, provider):
// the first owner keeps it; a higher level may take it over only by saying `override: true`.

/** The kinds of names layers register. */
export type NameKind = "tool" | "command" | "flag" | "shortcut" | "provider";

/** The owner of a name. Level 0 is the engine itself. */
export interface NameOwner {
	layer: string;
	level: number;
}

/** Result of asking for a name. */
export type NameClaim =
	| { kind: "granted"; replaced: NameOwner | undefined }
	| { kind: "refused"; holder: NameOwner; reason: "same_level" | "override_missing" | "lower_level" };

/** Owner name used for names the engine holds. */
export const ENGINE_OWNER = "engine";
const engineIdentity: NameOwner = Object.freeze({ layer: ENGINE_OWNER, level: 0 });

/** The names registered in one session. */
export class NameRegistry {
	private owners = new Map<string, NameOwner>();
	private previous = new Map<string, NameOwner[]>();

	/** Marks names as held by the engine (level 0). */
	reserve(kind: NameKind, names: Iterable<string>): void {
		for (const name of names) this.owners.set(key(kind, name), engineIdentity);
	}

	/**
	 * Asks for a name. Granted when nobody holds it, when the claimant already holds it, or when the claimant is
	 * on a higher level than the holder and passes `override`.
	 */
	claim(kind: NameKind, name: string, claimant: NameOwner, override: boolean): NameClaim {
		const id = key(kind, name);
		const holder = this.owners.get(id);
		if (claimant.layer === ENGINE_OWNER || claimant.level <= 0)
			return { kind: "refused", holder: holder ?? engineIdentity, reason: "lower_level" };
		if (holder === undefined || (holder !== engineIdentity && holder.layer === claimant.layer)) {
			this.owners.set(id, claimant);
			return { kind: "granted", replaced: undefined };
		}
		if (claimant.level < holder.level) return { kind: "refused", holder, reason: "lower_level" };
		if (claimant.level === holder.level) return { kind: "refused", holder, reason: "same_level" };
		if (!override) return { kind: "refused", holder, reason: "override_missing" };
		const previous = this.previous.get(id) ?? [];
		previous.push(holder);
		this.previous.set(id, previous);
		this.owners.set(id, claimant);
		return { kind: "granted", replaced: holder };
	}

	/** Gives back every name a layer holds (its setup failed). */
	release(layer: string): void {
		if (layer === ENGINE_OWNER) return;
		for (const [id, owner] of this.owners) {
			const previous = (this.previous.get(id) ?? []).filter((entry) => entry.layer !== layer);
			if (owner !== engineIdentity && owner.layer === layer) {
				const restored = previous.pop();
				if (restored === undefined) this.owners.delete(id);
				else this.owners.set(id, restored);
			}
			if (previous.length === 0) this.previous.delete(id);
			else this.previous.set(id, previous);
		}
	}

	owner(kind: NameKind, name: string): NameOwner | undefined {
		return this.owners.get(key(kind, name));
	}

	/** Names of one kind with their owners, in registration order. */
	list(kind: NameKind): { name: string; owner: NameOwner }[] {
		const prefix = `${kind}\n`;
		const result: { name: string; owner: NameOwner }[] = [];
		for (const [id, owner] of this.owners) {
			if (id.startsWith(prefix)) result.push({ name: id.slice(prefix.length), owner });
		}
		return result;
	}
}

/** Shortcut keys compare without case; every other name is exact. */
function key(kind: NameKind, name: string): string {
	if (kind !== "shortcut") return `${kind}\n${name}`;
	let remaining = name.toLowerCase();
	const modifiers = new Set<string>();
	const order = ["ctrl", "alt", "shift", "super"];
	while (true) {
		const modifier = order.find((entry) => remaining.startsWith(`${entry}+`));
		if (modifier === undefined) break;
		if (modifiers.has(modifier)) throw new Error(`invalid shortcut: ${name}`);
		modifiers.add(modifier);
		remaining = remaining.slice(modifier.length + 1);
	}
	if (remaining === "" || (remaining.includes("+") && remaining !== "+")) throw new Error(`invalid shortcut: ${name}`);
	if (remaining === "esc") remaining = "escape";
	if (remaining === "return") remaining = "enter";
	return `${kind}\n${[...order.filter((modifier) => modifiers.has(modifier)), remaining].join("+")}`;
}
