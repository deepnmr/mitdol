// `nul` is the null device of cmd.exe. Git Bash takes it for a file name, and Windows can hardly delete that file again.

/** Text that is no redirect: an escaped character, quoted text, a comment. */
const NOT_A_REDIRECT = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<=^|[\s;&|()])#[^\n]*/;
/** An output redirect whose whole target is `nul`: `> nul`, `2>nul`, `>>NUL`, `>|nul`, `&>nul`, `>&nul`. */
const NUL_REDIRECT = /(>[>|&]?[ \t]*)nul(?=$|[\s;|&()<>])/;
const TOKENS = new RegExp(`(${NOT_A_REDIRECT.source})|${NUL_REDIRECT.source}`, "gi");

/** Syntax where a `>` can mean something else or quotes nest: heredocs, tests, arithmetic, expansions, `$'...'`. */
const UNREADABLE = /<<|\[\[|\(\(|\$[[{']/;
const SUBSTITUTION_IN_QUOTES = /^"[\s\S]*(?:`|\$\()/;

/** `command` with output redirects to `nul` sent to `/dev/null`; unchanged when it holds syntax this cannot read. */
export function redirectNulToDevNull(command: string): string {
	if (!/nul/i.test(command) || UNREADABLE.test(command)) return command;
	let readable = true;
	const redirected = command.replace(TOKENS, (match, skipped: string | undefined, operator: string) => {
		if (skipped === undefined) return `${operator}/dev/null`;
		if (SUBSTITUTION_IN_QUOTES.test(skipped)) readable = false;
		return match;
	});
	return readable ? redirected : command;
}
