// Files the content-search tool never shows: the credential files of the agent folder. A search may cover a
// folder above them (a home folder, for example); it is not refused, the files are left out of its result.

import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** A protected file by identity: the same file under any name (link, other spelling) has the same pair. */
interface FileIdentity {
	dev: bigint;
	ino: bigint;
	/** Whether a file has more than one name. False for a folder, which cannot be another name of a file. */
	linked: boolean;
}

/** What a path is on this disk: a file, nothing ("missing"), or something that could not be looked at. */
type Lookup = FileIdentity | "missing" | "unreadable";

const protectedFiles = new Map<string, FileIdentity[]>();
const tokenFolders = new Set<string>();

type FolderState = { dev: bigint; ino: bigint; ctimeNs: bigint } | "missing" | "unreadable";

/** What the last walk of the token folders found, and the state of each folder that decides whether it still holds. */
interface TokenListing {
	/** False when a folder could not be listed: an unknown token may exist. */
	complete: boolean;
	/** The token folders and the folders of the protected files. */
	folders: Map<string, FolderState>;
	/** Protected files that are links: their target can be replaced without a change in these folders. */
	links: string[];
	/** False when a folder changed so shortly before the walk that a later change could carry the same time. */
	reusable: boolean;
}

let listing: TokenListing | undefined;

/** Coarser than the time stamps of the file systems in use. */
const TIME_STAMP_MARGIN_MS = 2000;

/** Credential roots shared by direct checks and all local searches. Tokens may appear after startup. */
export function protectCredentials(agentDirs: readonly string[]): string[] {
	const files = agentDirs.flatMap((dir) =>
		["auth.json", "mcp-auth.json", "models.json"].map((name) => join(dir, name)),
	);
	for (const file of files) if (!protectedFiles.has(file)) protectedFiles.set(file, []);
	const tokens = agentDirs.map((dir) => join(dir, "opened-tokens"));
	for (const dir of tokens) tokenFolders.add(dir);
	refreshTokens();
	return [...files, ...tokens];
}

// Only "no such file" means there is nothing local to compare; any other lookup failure is treated as protected.
function missing(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function refreshTokens(): TokenListing {
	const startedAt = Date.now();
	const folders = new Map<string, FolderState>();
	const pending = [...tokenFolders];
	let complete = true;
	while (pending.length) {
		const dir = pending.pop()!;
		// The state is read before the names: a change in between makes the listing outdated, never wrongly current.
		folders.set(dir, folderState(dir));
		try {
			const entries = readdirSync(dir, { withFileTypes: true });
			for (const entry of entries) {
				const path = join(dir, entry.name);
				// A link to a folder is not walked (it may lead out of the token tree); its target is remembered as it is.
				if (entry.isDirectory()) pending.push(path);
				else if (!protectedFiles.has(path)) protectedFiles.set(path, []);
			}
		} catch (error) {
			if (!missing(error)) complete = false;
		}
	}
	const links: string[] = [];
	for (const [path, known] of protectedFiles) {
		const dir = dirname(path);
		if (!folders.has(dir)) folders.set(dir, folderState(dir));
		try {
			const entry = lstatSync(path);
			if (entry.isSymbolicLink()) links.push(path);
		} catch {
			// Recheck unknown entries on every use, just like links.
			links.push(path);
		}
		rememberIdentity(path, known);
	}
	const reusable = [...folders.values()].every(
		(state) => typeof state === "string" || Number(state.ctimeNs / 1_000_000n) < startedAt - TIME_STAMP_MARGIN_MS,
	);
	listing = { complete, folders, links, reusable };
	return listing;
}

/** The last listing while no folder it depends on changed, else a new one. */
function currentTokens(): TokenListing {
	if (!listing?.reusable) return refreshTokens();
	for (const [dir, state] of listing.folders) {
		if (!sameFolder(state, folderState(dir))) return refreshTokens();
	}
	for (const path of listing.links) rememberIdentity(path, protectedFiles.get(path)!);
	return listing;
}

function folderState(dir: string): FolderState {
	try {
		const { dev, ino, ctimeNs } = statSync(dir, { bigint: true });
		return { dev, ino, ctimeNs };
	} catch (error) {
		return missing(error) ? "missing" : "unreadable";
	}
}

function sameFolder(left: FolderState, right: FolderState): boolean {
	if (typeof left === "string" || typeof right === "string") return left === right;
	return left.dev === right.dev && left.ino === right.ino && left.ctimeNs === right.ctimeNs;
}

function under(root: string, path: string): boolean {
	const suffix = relative(root, path);
	return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
}

function canonical(path: string): string {
	// Remote results can have a missing tail below an existing local alias.
	for (let parent = path; ; parent = dirname(parent)) {
		try {
			return resolve(realpathSync(parent), relative(parent, path));
		} catch (error) {
			if (!missing(error) || dirname(parent) === parent) return path;
		}
	}
}

/** Names the files to leave out of search results. Files that do not exist yet are looked up again at use. */
export function protectFromSearch(paths: readonly string[]): void {
	for (const path of paths) {
		if (!protectedFiles.has(path)) protectedFiles.set(path, []);
	}
	refreshTokens();
}

/**
 * True when the file at this path is one of the protected files, whatever name it was reached by: a symbolic
 * link is followed and a hard link has the same identity. For a path a local search just read: one that cannot
 * be looked up any more (it disappeared, or cannot be read) counts as protected, its identity being unknown.
 */
export function isProtectedFromSearch(path: string): boolean {
	return protectedFiles.size > 0 && protectedLookup(lookupIdentity(path));
}

function protectedLookup(found: Lookup): boolean {
	if (found === "missing" || found === "unreadable") return true;
	// A token created since enumeration can also appear outside its folder via a new hard link.
	return namesCredential(found, currentTokens());
}

/** New write destinations have no inode. Existing hard links still name the protected credential. */
export function isCredentialAlias(path: string): boolean {
	const found = lookupIdentity(path);
	if (found === "missing") return false;
	if (found === "unreadable") return true;
	return namesCredential(found, refreshTokens());
}

/** With an incomplete listing, a file with several names may be a token that is not known. */
function namesCredential(found: FileIdentity, tokens: TokenListing): boolean {
	if (found.linked && !tokens.complete) return true;
	for (const known of protectedFiles.values()) {
		if (known.some((identity) => identity.dev === found.dev && identity.ino === found.ino)) return true;
	}
	return false;
}

function rememberIdentity(path: string, known: FileIdentity[]): void {
	const current = identityOf(path);
	if (current && !known.some((identity) => identity.dev === current.dev && identity.ino === current.ino)) {
		known.push(current);
	}
}

/** The notice depends on the search scope, never on credential contents or matching lines. */
export function searchContainsProtectedFile(root: string): boolean {
	// A root that is not on this disk (a custom operation searches another machine) holds no local credential.
	const found = lookupIdentity(root);
	if (found === "missing") return false;
	if ((protectedFiles.size > 0 && protectedLookup(found)) || inTokenFolder(root)) return true;
	let resolvedRoot: string;
	try {
		resolvedRoot = realpathSync(root);
	} catch {
		return false;
	}
	for (const file of [...protectedFiles.keys(), ...tokenFolders]) {
		try {
			if (under(resolvedRoot, realpathSync(file))) return true;
		} catch {
			// A credential file that does not exist is outside the current search scope.
		}
	}
	return false;
}

/** The line a search result carries when protected files were left out of it. */
export const SEARCH_EXCLUSION_NOTICE = "Credential files were left out of this search";

/** The line a search result carries when a token folder could not be listed as the search started. */
export const TOKEN_LISTING_NOTICE =
	"A credential folder could not be listed, so files with more than one hard link were left out";

function lookupIdentity(path: string): Lookup {
	try {
		const stats = statSync(path, { bigint: true });
		return { dev: stats.dev, ino: stats.ino, linked: stats.nlink > 1n && !stats.isDirectory() };
	} catch (error) {
		return missing(error) ? "missing" : "unreadable";
	}
}

function identityOf(path: string): FileIdentity | undefined {
	const found = lookupIdentity(path);
	return found === "missing" || found === "unreadable" ? undefined : found;
}

// An alternate mount can preserve its spelling through realpath. Compare the actual ancestor directories
// with the current token folders, including ones that did not exist when this search started.
function inTokenFolder(path: string): boolean {
	const roots = [...tokenFolders].map(identityOf).filter((root) => root !== undefined);
	if (!roots.length) return false;
	for (let dir = path; ; dir = dirname(dir)) {
		const current = lookupIdentity(dir);
		if (current === "unreadable") return true;
		if (current !== "missing" && roots.some((root) => root.dev === current.dev && root.ino === current.ino))
			return true;
		if (dirname(dir) === dir) return false;
	}
}

interface ResultPolicy {
	allows(path: string): boolean;
	covers(root: string): boolean;
}

type SearchTool = "find" | "grep" | "ls";
const policies = new WeakMap<object, Partial<Record<SearchTool, ResultPolicy>>>();

/** A host and its children use their own rules. Concurrent sessions must not replace one another's filters. */
export function setSearchPolicy(session: object, policy: Partial<Record<SearchTool, ResultPolicy>>): void {
	policies.set(session, policy);
}

/** Build one filter per search. Its notices depend on the root, never on the files that matched. */
export function searchExclusions(tool: SearchTool, root: string, session: object | undefined) {
	const policy = session && policies.get(session)?.[tool];
	const notices: string[] = [];
	if (!refreshTokens().complete) notices.push(TOKEN_LISTING_NOTICE);
	if (searchContainsProtectedFile(root)) notices.push(SEARCH_EXCLUSION_NOTICE);
	if (policy && (policy.covers(root) || policy.covers(canonical(root)))) {
		notices.push("Results were left out by permission rules");
	}
	const tokenRoots = [...tokenFolders].map(canonical);
	const active = !!policy || protectedFiles.size > 0;
	const realRoot = canonical(root);
	const names = new Set([...protectedFiles.keys()].flatMap((file) => [file, canonical(file)]));
	// A name that is not on this disk has no identity to compare: only its text can name a protected file.
	const protectedName = (path: string) => {
		if (protectedFiles.size === 0) return false;
		const found = lookupIdentity(path);
		return found === "missing" ? names.has(path) || names.has(canonical(path)) : protectedLookup(found);
	};
	const excluded = (result: string, isProtected: (path: string) => boolean) => {
		if (!active) return false;
		const path = resolve(root, result);
		const actual = resolve(realRoot, result);
		if (isProtected(actual)) return true;
		if (!policy && tokenRoots.length === 0) return false;
		const real = canonical(actual);
		if (tokenRoots.some((dir) => under(dir, real)) || inTokenFolder(real)) return true;
		return policy !== undefined && (!policy.allows(path) || (real !== path && !policy.allows(real)));
	};
	return {
		root: realRoot,
		/** Put exclusions after caller globs. Explicit file arguments bypass rg globs and are checked separately. */
		restrictGrep(args: string[]) {
			args.push("--no-follow");
			for (const target of [...protectedFiles.keys(), ...tokenFolders]) {
				const path = canonical(target);
				if (!under(realRoot, path) || realRoot === path) continue;
				const pattern = relative(realRoot, path)
					.split(sep)
					.join("/")
					.replace(/[\\*?{}[\]]/gu, "\\$&");
				args.push("--glob", `!/${pattern}`);
			}
		},
		active,
		notices,
		empty(text: string) {
			return notices.length ? `${text}\n\n[${notices.join(". ")}]` : text;
		},
		/**
		 * For a result the tool read from this disk (ripgrep, fd): one that cannot be looked up any more is left
		 * out. A listing is judged like a listed name: ls looks at each entry itself afterwards and skips one that
		 * disappeared, and its custom operations list the names of another machine.
		 */
		excludes: (result: string) => excluded(result, tool === "ls" ? protectedName : isProtectedFromSearch),
		/** For a name a custom operation listed: it may live on another machine and not exist on this disk. */
		keepsListed: (result: string) => !excluded(result, protectedName),
	};
}
