// Positive grammar for patterned shell allowances. Never send a rejected prefix to the allow matcher.
const reserved = new Set([
	"if",
	"then",
	"else",
	"elif",
	"fi",
	"for",
	"while",
	"until",
	"do",
	"done",
	"case",
	"esac",
	"select",
	"function",
	"time",
	"coproc",
	"in",
	"repeat",
	"foreach",
	"end",
	"nocorrect",
	"noglob",
	"always",
	"!",
	"{",
	"}",
]);

// These programs can give their arguments to another command interpreter or change the command to run.
const takesOperand = new Set(["timeout", "ssh", "flock", "chroot"]);
const interpreter = /^(?:python[\d.]*|perl|node|ruby)$/u;
const indirect = new Set([
	".",
	"eval",
	"exec",
	"source",
	"command",
	"builtin",
	"nohup",
	"sudo",
	"xargs",
	"env",
	"timeout",
	"nice",
	"stdbuf",
	"setsid",
	"doas",
	"busybox",
	"find",
	"watch",
	"parallel",
	"ssh",
	"flock",
	"chroot",
	"sh",
	"bash",
	"dash",
	"zsh",
	"ksh",
	"fish",
	"ash",
	"csh",
	"tcsh",
	"pwsh",
	"powershell",
	"invoke-expression",
	"iex",
	"start-process",
]);

function executable(name: string): string {
	return name
		.split(/[\\/]/u)
		.at(-1)!
		.toLowerCase()
		.replace(/\.(exe|cmd|com|bat)$/u, "");
}

function indirectExecution(words: string[]): boolean {
	const name = executable(words[0]);
	if (indirect.has(name) || /^[gmn]?awk$/u.test(name)) return true;
	if (interpreter.test(name)) {
		return words.some((arg) => /^-(?:[^-]*[ceE]|-eval)/u.test(arg));
	}
	return (
		name === "tar" && words.some((arg) => arg.startsWith("--to-command") || arg.startsWith("--checkpoint-action"))
	);
}

interface Command {
	argv: string[];
	text: string;
}

/** Keep quoting in rule text: one argument 'a b' is not the same as two arguments a b. */
export function allowanceTexts(tool: string, input: string): string[] | undefined {
	if (tool === "powershell") {
		if (!/^[ \t]*[a-zA-Z][a-zA-Z0-9_.-]*(?:[ \t]+[a-zA-Z0-9_./:-]+)*[ \t]*$/u.test(input)) return undefined;
		const words = input.trim().split(/[ \t]+/u);
		return indirectExecution(words) ? undefined : [words.join(" ")];
	}
	return tokenize(input)?.map((command) => command.text);
}

/** Argument vectors, before filesystem glob expansion, or undefined if any command is uncertain. */
export function simpleCommands(input: string): string[][] | undefined {
	return tokenize(input)?.map((command) => command.argv);
}

// A redirect takes a complete target. Only 2 can be an explicit descriptor, and only at a word boundary.
const redirection = /(?:2>&[ \t]*1|(?:2>|&>|>&|>|<)[ \t]*\/dev\/null)(?=$|[ \t\n;|&])/uy;
const wordPart = /[\p{L}\p{M}\p{N}_.,:@%+*/?=-]+|'[^']*'|"[^"$`\\]*"/uy;

function tokenize(input: string): Command[] | undefined {
	if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input.replace(/[\t\n]/gu, ""))) return undefined;
	const result: Command[] = [];
	let words: string[] = [];
	let spellings: string[] = [];
	let required = false;
	let i = 0;
	while (i < input.length) {
		const char = input[i];
		if (char === " " || char === "\t" || (char === "\n" && !words.length)) {
			i++;
			continue;
		}
		redirection.lastIndex = i;
		if (redirection.test(input)) {
			i = redirection.lastIndex;
			required = true;
			continue;
		}
		const pair = input.slice(i, i + 2);
		if (pair === "|&" || pair === ";&") return undefined;
		const double = pair === "&&" || pair === "||";
		if (double || char === "|" || char === ";" || char === "\n") {
			if (!words.length || indirectExecution(words)) return undefined;
			result.push({ argv: words, text: spellings.join(" ") });
			words = [];
			spellings = [];
			required = double || char === "|";
			i += double ? 2 : 1;
			continue;
		}
		const start = i;
		let word = "";
		wordPart.lastIndex = i;
		for (let part = wordPart.exec(input); part; part = wordPart.exec(input)) {
			const fragment = part[0];
			word += fragment[0] === "'" || fragment[0] === '"' ? fragment.slice(1, -1) : fragment;
			i = wordPart.lastIndex;
		}
		if (i === start || char === "=") return undefined;
		if (!words.length && (!/^[a-zA-Z0-9_.:+][a-zA-Z0-9_.:+-]*$/u.test(word) || reserved.has(word))) return undefined;
		const spelling = input.slice(start, i);
		if ((input[i] === ">" || input[i] === "<") && /^\d+$/u.test(spelling)) return undefined;
		words.push(word);
		spellings.push(spelling);
	}
	if (words.length) {
		if (indirectExecution(words)) return undefined;
		result.push({ argv: words, text: spellings.join(" ") });
	} else if (required) return undefined;
	return result.length ? result : undefined;
}

// Options of the wrappers, from their manual pages (macOS, plus the GNU long forms). A value option takes the next
// word, or the rest of its cluster; a flag takes none. Any other option is unknown: both readings are compared.
interface WrapperOptions {
	values: string;
	flags: string;
	longValues: string[];
	longFlags: string[];
}

const wrapperOptions = new Map<string, WrapperOptions>([
	[
		"sudo",
		{
			values: "CDghpRrTtUu",
			flags: "ABbEeHiKkLlNnPSsVv",
			longValues: [
				"close-from",
				"chdir",
				"group",
				"host",
				"prompt",
				"chroot",
				"role",
				"type",
				"command-timeout",
				"other-user",
				"user",
			],
			longFlags: [
				"askpass",
				"bell",
				"background",
				"preserve-env",
				"edit",
				"set-home",
				"help",
				"login",
				"remove-timestamp",
				"reset-timestamp",
				"list",
				"no-update",
				"non-interactive",
				"preserve-groups",
				"stdin",
				"shell",
				"version",
				"validate",
			],
		},
	],
	["doas", { values: "uC", flags: "nsL", longValues: [], longFlags: [] }],
	[
		"env",
		{
			values: "CPSu",
			flags: "0iv",
			longValues: ["unset", "chdir", "split-string"],
			longFlags: ["ignore-environment", "null", "debug", "help", "version"],
		},
	],
	["nice", { values: "n", flags: "", longValues: ["adjustment"], longFlags: ["help", "version"] }],
	[
		"timeout",
		{
			values: "ks",
			flags: "fpv",
			longValues: ["kill-after", "signal"],
			longFlags: ["foreground", "preserve-status", "verbose", "help", "version"],
		},
	],
	["stdbuf", { values: "eio", flags: "", longValues: ["input", "output", "error"], longFlags: ["help", "version"] }],
	[
		"xargs",
		{
			values: "adEIJLnPRSs",
			flags: "0oprtx",
			longValues: ["arg-file", "delimiter", "max-args", "max-procs", "max-chars", "process-slot-var"],
			// eof, replace and max-lines take a value only after =: alone they are flags.
			longFlags: [
				"null",
				"open-tty",
				"interactive",
				"no-run-if-empty",
				"verbose",
				"exit",
				"show-limits",
				"help",
				"eof",
				"replace",
				"max-lines",
			],
		},
	],
	[
		"watch",
		{
			values: "nq",
			flags: "bcdeghptvwx",
			longValues: ["interval", "equexit"],
			longFlags: ["beep", "color", "differences", "errexit", "chgexit", "precise", "no-title", "no-wrap", "exec"],
		},
	],
	[
		"flock",
		{
			values: "wE",
			flags: "sxunoFh",
			longValues: ["timeout", "wait", "conflict-exit-code"],
			longFlags: ["shared", "exclusive", "unlock", "nonblock", "nb", "close", "no-fork", "help", "version"],
		},
	],
	["ssh", { values: "BbcDEeFIiJLlmOoPpQRSWw", flags: "46AaCfGgKkMNnqsTtVvXxYyZ", longValues: [], longFlags: [] }],
	["chroot", { values: "Ggu", flags: "", longValues: ["userspec", "groups"], longFlags: ["skip-chdir"] }],
	["time", { values: "", flags: "p", longValues: [], longFlags: [] }],
	["command", { values: "", flags: "pvV", longValues: [], longFlags: [] }],
	["exec", { values: "a", flags: "cl", longValues: [], longFlags: [] }],
	["setsid", { values: "", flags: "cfw", longValues: [], longFlags: ["ctty", "fork", "wait"] }],
	// For every shell. -c is read on its own: it makes the first operand the script.
	[
		"sh",
		{
			values: "oO",
			flags: "abefhikmnprstuvxBCDEHlP",
			longValues: ["rcfile", "init-file"],
			longFlags: ["login", "noprofile", "norc", "posix", "restricted", "verbose", "version", "help", "noediting"],
		},
	],
]);

const shells = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "csh", "tcsh"]);
// Wrappers whose operand is the command they run: there the name must be known. Not shells, interpreters or "."
// (their operand is a script file) and not ssh (the remote shell reads its operand).
const runsCommand = new Set([
	"exec",
	"command",
	"builtin",
	"nohup",
	"sudo",
	"doas",
	"xargs",
	"env",
	"timeout",
	"nice",
	"stdbuf",
	"setsid",
	"busybox",
	"watch",
	"parallel",
	"flock",
	"chroot",
]);
// Keywords after which the rest of the command holds no command (a loop variable, a case word, a function name).
const noCommand = new Set(["for", "select", "case", "foreach"]);
// Keywords after which a command starts, so that case and [[ are still keywords there.
const leading = new Set(["if", "then", "else", "elif", "while", "until", "do", "time", "!", "{", "coproc"]);
// A script file under one of these names is the standard input, or another open here-document.
const standardInput = /^\/(?:dev\/(?:stdin|fd\/\d+)|proc\/[^/]+\/fd\/\d+)$/u;
const assignment = /^[A-Za-z_][A-Za-z_0-9]*(?:\[.*\])?\+?=/su;
// A path under the home directory, spelled literally: only the home directory expands.
const homePath = /^(?:~|\$(?:HOME|\{HOME\})|"\$(?:HOME|\{HOME\})")(?:\/[a-zA-Z0-9_.+-]+)+$/u;

// Compare both spellings: e.g. an exact restriction on the wrapped command still applies after 2>&1.
const removableRedirect = new RegExp(redirection.source, "gu");

/** Only for restrictions: recognise spellings even in text outside the grammar. Never grant from these. */
export function restrictionTexts(input: string): Set<string> {
	// The shell joins a line that ends in a backslash with the next one, also in the middle of a command name.
	const joined = input.replace(/\\\r?\n/gu, "");
	const scan: Scan = { texts: new Set([input, joined]), hidden: [], check: false };
	// Raw parts, cut also inside quotes, keep the earlier over-approximation; the shell's own reading follows.
	const pieces = [...scan.texts].flatMap((text) => text.split(/[;|\r\n`(){}]|(?<![<>])&(?!>)/u));
	for (const raw of pieces) {
		const stripped = raw.replace(removableRedirect, " ");
		if (stripped !== raw) scan.texts.add(raw.trim());
		const part = stripped.trim();
		if (!part) continue;
		scan.texts.add(part);
		const words = part.match(/(?:[^\s"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+/gu);
		if (words) findCommand(words, [], 0, scan);
	}
	analyse(input, 0, scan);
	return scan.texts;
}

/**
 * Command words whose name the shell builds at run time ($, backticks, braces, glob characters or a backslash
 * outside quotes), also behind wrappers and inside -c and eval bodies. One rule for everything else that decides
 * which command runs: a nested region is read, and what cannot be read to its end is listed too, as is a word that
 * may turn out to be a shell's -c option. Argument words are never listed.
 */
export function hiddenCommandNames(tool: string, input: string): string[] {
	if (tool === "powershell") return hiddenPowerShellNames(input);
	const scan: Scan = {
		texts: new Set(),
		hidden: [],
		check: true,
		homeChanged: mayWriteHome(input.replace(/\\\r?\n/gu, "")),
	};
	analyse(input, 0, scan);
	return scan.hidden;
}

/**
 * Whether the input may set HOME. Any mention but a plain read counts, and so does a command that sets a variable
 * by a computed name, runs text as code or evaluates arithmetic (which assigns through variable values).
 */
function mayWriteHome(text: string): boolean {
	const plain = text.replace(/["'\\]/gu, "").replace(/\$(?:HOME(?![A-Za-z0-9_])|\{#?HOME(?=\}|:?[-+?]))/gu, "");
	return (
		/HOME(?![A-Za-z0-9_])/u.test(plain) ||
		/(?:^|[\s;&|(){}`])(?:read|printf|declare|typeset|export|local|readonly|getopts|mapfile|readarray|unset|wait)\s[^;&|\n]*[$`]/u.test(
			plain,
		) ||
		/(?:^|[\s;&|(){}`])(?:eval|let|source|\.)(?=\s|$)|\(\(|\$\[/u.test(plain)
	);
}

interface Scan {
	texts: Set<string>;
	hidden: string[];
	/** Record hidden command words; off for the raw parts, which are cut without regard to quotes. */
	check: boolean;
	homeChanged?: boolean;
}

// Bodies inside bodies: past this depth the text is not read and its command counts as unknown.
const MAX_DEPTH = 6;

function analyse(text: string, depth: number, scan: Scan): void {
	if (depth > MAX_DEPTH) {
		if (scan.check) scan.hidden.push(text);
		return;
	}
	if (depth) scan.texts.add(text.trim());
	const nested: string[] = [];
	const reader: Reader = { text, budget: 20_000 + text.length * 8, level: 0, unresolved: false };
	for (const { words, heredocs } of lex(reader, 0, nested, false).commands) {
		scan.texts.add(words.join(" "));
		findCommand(words, heredocs, depth, scan);
	}
	if (scan.check && reader.unresolved) scan.hidden.push(text);
	for (const inner of nested) analyse(inner, depth + 1, scan);
}

const redirectWord = /^(?:\d+|\{[A-Za-z_][A-Za-z_0-9]*\})?(<<<|<<-|<<|<>|<&|>&|>>|>\||&>>|&>|<|>)(.*)$/su;

/** Where the reading of a command's words stands. */
interface Step {
	index: number;
	/** The wrapper whose options and operand come next. */
	wrapper?: string;
	/** False once the word that follows is a script file or a remote command: its name is not checked. */
	position: boolean;
	/** The wrapper takes an operand (a duration, a host, a lock file) before the command. */
	operand: boolean;
	/** xargs or parallel puts more arguments after the command. */
	appended: boolean;
}

/** Readings of one command that are followed; one with more unknown options than this is listed as unknown. */
const MAX_STEPS = 500;

/**
 * Adds the texts of the command that words run: assignments, redirections, keywords and wrappers with their
 * options are passed over. After an option of unknown arity both readings are followed.
 */
function findCommand(words: string[], heredocs: string[], depth: number, scan: Scan): void {
	// A redirection may stand anywhere, also between an option and its value: it is taken out before options are read.
	const inputs = [...heredocs, ...hereStrings(words)];
	const plain = withoutRedirections(words);
	const steps: Step[] = [{ index: 0, position: true, operand: false, appended: false }];
	const seen = new Set<string>();
	for (let step = steps.pop(); step; step = steps.pop()) {
		const key = `${step.index} ${step.wrapper} ${step.position} ${step.operand} ${step.appended}`;
		if (seen.has(key)) continue;
		if (seen.size === MAX_STEPS) {
			if (scan.check) scan.hidden.push(words[0]);
			return;
		}
		seen.add(key);
		followStep(step, plain, inputs, depth, scan, steps);
	}
}

function withoutRedirections(words: string[]): string[] {
	const kept: string[] = [];
	for (let index = 0; index < words.length; index++) {
		const redirect = redirectWord.exec(words[index]);
		if (!redirect) kept.push(words[index]);
		else if (!redirect[2]) index++;
	}
	return kept;
}

function followStep(
	{ index: start, wrapper, position, operand, appended }: Step,
	words: string[],
	inputs: string[],
	depth: number,
	scan: Scan,
	steps: Step[],
): void {
	let script = false;
	let ended = false;
	let stdin = false;
	// fish runs every -c body and its operands are arguments of them.
	let bodies = false;
	const readInput = () => {
		for (const body of inputs) analyse(body, depth + 1, scan);
	};
	for (let index = start; index < words.length; index++) {
		const raw = words[index];
		const word = raw.replace(/["'\\]/gu, "");
		// The script operand of -c is read whole, also when it starts like an assignment.
		if (!script && assignment.test(word)) continue;
		const name = executable(word);
		const shell = wrapper !== undefined && shells.has(wrapper);
		if (shell && !ended && !script && scan.check && mayBeOption(raw, word, scan)) {
			scan.hidden.push(raw);
			return;
		}
		if ((word.startsWith("-") || (shell && word.startsWith("+"))) && !ended) {
			if (index === start && !wrapper) scan.texts.add([name, ...words.slice(index + 1)].join(" "));
			if (!wrapper) continue;
			if (word === "--") {
				ended = true;
				continue;
			}
			const option = unquote(raw);
			const body = optionBody(wrapper, option);
			if (body) {
				const text = body.attached || unquote(words[index + 1] ?? "");
				const rest = words.slice(index + (body.attached ? 1 : 2));
				// env reads the string as its own further arguments.
				analyse(wrapper === "env" ? ["env", text, ...rest].join(" ") : text, depth + 1, scan);
				if (!body.continues) return;
				bodies ||= wrapper === "fish";
				if (!body.attached) index++;
				continue;
			}
			// An option this table does not know may carry a command in its attached value.
			const long = /^--([^=]+)=(.*)$/su.exec(option);
			if (long && longOption(wrapper, long[1]) === undefined) analyse(long[2], depth + 1, scan);
			const reading = readOption(wrapper, word);
			script ||= reading.script;
			stdin ||= reading.stdin;
			if (reading.unknown && index + 1 < words.length) {
				steps.push({ index: index + 1, position, operand: false, appended });
				steps.push({ index: index + 1, wrapper, position, operand, appended });
				index++;
			} else index += reading.values;
			continue;
		}
		if (bodies) return;
		// The operand comes after the wrapper's options.
		if (operand) {
			operand = false;
			continue;
		}
		if (script) {
			analyse(unquote(raw), depth + 1, scan);
			return;
		}
		// The commands come from the standard input: the words that follow are only arguments of the script.
		if ((shell || wrapper === "." || wrapper === "source") && (stdin || standardInput.test(word))) {
			readInput();
			return;
		}
		if (position && scan.check && uncertainCommand(raw, scan)) {
			scan.hidden.push(raw);
			return;
		}
		const wraps = reserved.has(name) || indirect.has(name) || interpreter.test(name);
		if (wraps && index === start) scan.texts.add([name, ...words.slice(index + 1)].join(" "));
		if (name === "function") {
			index++;
			continue;
		}
		if (name === "coproc" && words[index + 2] === "{") index++;
		if (noCommand.has(name)) {
			// for x do command: the list is left out.
			if (words[index + 2] === "do") steps.push({ index: index + 3, position, operand: false, appended });
			return;
		}
		if (name === "eval") {
			analyse(
				words
					.slice(index + 1)
					.map(unquote)
					.join(" "),
				depth + 1,
				scan,
			);
			return;
		}
		if (name === "trap") {
			// The first operand is run later; - and an empty text run nothing.
			const at = unquote(words[index + 1] ?? "") === "--" ? index + 2 : index + 1;
			const action = unquote(words[at] ?? "");
			if (!action.startsWith("-")) analyse(action, depth + 1, scan);
		}
		if (name === "find") {
			addTexts(scan, raw, words.slice(index + 1), depth);
			for (let next = index + 1; next < words.length; next++) {
				const arg = words[next];
				if (/^-(?:exec|execdir|ok|okdir)$/u.test(unquote(arg))) {
					steps.push({ index: next + 1, position, operand: false, appended });
				} else if (splits(arg, scan)) {
					// Word splitting or brace expansion can make -exec, its command and its end out of one word.
					if (scan.check) {
						scan.hidden.push(arg);
						return;
					}
				} else if (hiddenWord(arg) && next + 1 < words.length) {
					// One expanded word can be -exec: the word after it may be the command.
					addTexts(scan, words[next + 1], words.slice(next + 2), depth);
				}
			}
			return;
		}
		if (wraps) {
			wrapper = name;
			operand = takesOperand.has(name);
			appended ||= name === "xargs" || name === "parallel";
			position &&= reserved.has(name) || runsCommand.has(name);
			ended = false;
			stdin = false;
			continue;
		}
		addTexts(scan, raw, words.slice(index + 1), depth);
		if (appended) addTexts(scan, raw, [...words.slice(index + 1), "{}"], depth);
		return;
	}
	// A shell without -c and without a script file reads its standard input: a here-string or here-document.
	if (wrapper && shells.has(wrapper) && !script && !bodies) readInput();
}

function hereStrings(words: string[]): string[] {
	return words.flatMap((word, index) => {
		const redirect = redirectWord.exec(word);
		return redirect?.[1] === "<<<" ? [unquote(redirect[2] || (words[index + 1] ?? ""))] : [];
	});
}

/**
 * A word in a shell's option position that could expand to -c. Its value starts with an expansion, and word
 * splitting can cut it anywhere unless it is double-quoted: only "$dir/name" and a literal home path are a script file.
 */
function mayBeOption(raw: string, word: string, scan: Scan): boolean {
	if (!hiddenWord(raw)) return false;
	if (word.startsWith("-")) return /[$`{]/u.test(word);
	const value = raw.replace(/^(?:''|"")+/u, "");
	if (/^"[$`][^"]*\/[\w.-]+"$/u.test(value)) return false;
	if (homePath.test(value)) return scan.homeChanged === true;
	return word.startsWith("{") || /^"?[$`]/u.test(value);
}

/** An option whose value is command text: env -S, and fish -c and -C with their long names. */
function optionBody(wrapper: string, option: string): { attached: string; continues: boolean } | undefined {
	const long = /^--([a-z-]+)(?:=(.*))?$/su.exec(option);
	const means = (name: string, least: number) => !!long && long[1].length >= least && name.startsWith(long[1]);
	if (wrapper === "env") {
		const short = /^-[0iv]*S(.*)$/su.exec(option);
		if (short || means("split-string", 1)) return { attached: short?.[1] ?? long?.[2] ?? "", continues: false };
	} else if (shells.has(wrapper)) {
		// fish runs each of its -c and -C bodies, in order.
		const short = wrapper === "fish" ? /^-[abd-zABD-Z]*([cC])(.*)$/su.exec(option) : undefined;
		if (short) return { attached: short[2], continues: true };
		if (means("command", 1)) return { attached: long?.[2] ?? "", continues: wrapper === "fish" };
		if (means("init-command", 6)) return { attached: long?.[2] ?? "", continues: true };
	}
	return undefined;
}

interface OptionReading {
	/** How many of the next words are values of the option. */
	values: number;
	unknown: boolean;
	/** A shell's -c: the first operand is the script. */
	script: boolean;
	/** A shell's -s: the script is the standard input. */
	stdin: boolean;
}

function readOption(wrapper: string, word: string): OptionReading {
	const shell = shells.has(wrapper);
	if (word.startsWith("--")) {
		const [name, ...value] = word.slice(2).split("=");
		const kind = longOption(wrapper, name);
		return {
			values: kind === "value" && !value.length ? 1 : 0,
			unknown: kind === undefined,
			script: false,
			stdin: false,
		};
	}
	const table = wrapperOptions.get(shell ? "sh" : wrapper);
	const letters = word.slice(1);
	// nice -10: the old spelling of the adjustment.
	if (wrapper === "nice" && /^\d+$/u.test(letters)) return { values: 0, unknown: false, script: false, stdin: false };
	let script = false;
	let stdin = false;
	let values = 0;
	for (let at = 0; at < letters.length; at++) {
		const letter = letters[at];
		if (shell && letter === "c") script = true;
		else if (shell && letter === "s") stdin = true;
		// A shell reads the rest of the cluster on: bash -oc posix 'text' takes posix and runs text.
		else if (shell && table?.values.includes(letter)) values++;
		else if (table?.values.includes(letter))
			return { values: at === letters.length - 1 ? 1 : 0, unknown: false, script, stdin };
		else if (!table?.flags.includes(letter)) return { values, unknown: true, script, stdin };
	}
	return { values, unknown: false, script, stdin };
}

/** Whether a long option of the wrapper takes a value. An abbreviation counts as unknown: both readings are followed. */
function longOption(wrapper: string, name: string): "value" | "flag" | undefined {
	const table = wrapperOptions.get(shells.has(wrapper) ? "sh" : wrapper);
	if (table?.longValues.includes(name)) return "value";
	return table?.longFlags.includes(name) ? "flag" : undefined;
}

function addTexts(scan: Scan, raw: string, args: string[], depth: number): void {
	const word = raw.replace(/["'\\]/gu, "");
	const name = executable(word);
	if (name === "tar") {
		const commands = tarCommands(args);
		for (const text of commands.texts) analyse(text, depth + 1, scan);
		if (commands.uncertain && scan.check) scan.hidden.push([raw, ...args].join(" "));
	}
	const leaf = word.split(/[\\/]/u).at(-1)!;
	scan.texts.add([leaf, ...args].join(" "));
	scan.texts.add([name, ...args].join(" "));
	scan.texts.add([name, ...args].join(" ").replace(/["'\\]/gu, ""));
	// The name as the shell decodes it: $'\x72m', "r\<newline>m".
	scan.texts.add([executable(unquote(raw)), ...args.map(unquote)].join(" "));
}

// GNU tar options whose value is a command line, and the short options that take a value (I and F run one).
const tarCommandOptions = [
	"to-command",
	"checkpoint-action",
	"use-compress-program",
	"info-script",
	"new-volume-script",
	"rsh-command",
	"rmt-command",
];
const tarFlags = "AcdrtuxaBGhijJklmMOopPRsSUvWwzZ";
const tarValues = "bCfgHKLNTVXIF";

/**
 * The command texts tar runs, in every spelling: long options also abbreviated and with a separate value, -I and -F
 * also inside a cluster, and the old form without a dash. Uncertain when a cluster holds a letter not known here.
 */
function tarCommands(args: string[]): { texts: string[]; uncertain: boolean } {
	const texts: string[] = [];
	let uncertain = false;
	for (let at = 0; at < args.length; at++) {
		const arg = unquote(args[at]);
		const long = /^--([^=]+)(?:=(.*))?$/su.exec(arg);
		if (long) {
			// checkpoint is an option of its own, not short for checkpoint-action.
			const named = long[1] !== "checkpoint" && tarCommandOptions.some((option) => option.startsWith(long[1]));
			if (!named) continue;
			const value = long[2] ?? unquote(args[++at] ?? "");
			texts.push(long[1].startsWith("ch") ? (/^exec=(.*)$/su.exec(value)?.[1] ?? "") : value);
			continue;
		}
		const dash = arg.startsWith("-");
		if (!dash && at > 0) continue;
		const letters = dash ? arg.slice(1) : arg;
		if (!/[IF]/u.test(letters)) continue;
		// With a dash a value letter takes the rest of the cluster or the next word; without one, the next words in order.
		let next = at + 1;
		for (let index = 0; index < letters.length; index++) {
			const letter = letters[index];
			if (tarFlags.includes(letter)) continue;
			if (!tarValues.includes(letter)) {
				uncertain = true;
				texts.push(unquote(args[next] ?? ""));
				break;
			}
			const rest = dash ? letters.slice(index + 1) : "";
			const value = rest || unquote(args[next] ?? "");
			if (!rest) next++;
			if (letter === "I" || letter === "F") texts.push(value);
			if (dash) break;
		}
		if (!dash) at = next - 1;
		else if (next > at + 1) at = next - 1;
	}
	return { texts, uncertain };
}

/** An unquoted expansion that word splitting or brace expansion can turn into several words. */
function splits(raw: string, scan: Scan): boolean {
	if (/^\$(?:HOME|\{HOME\})(?:\/[\w.+-]*)*$/u.test(raw)) return scan.homeChanged === true;
	let quote = "";
	for (let i = 0; i < raw.length; i++) {
		const char = raw[i];
		if (quote) {
			if (char === "\\" && quote !== "'") i++;
			else if (char === quote.at(-1)) quote = "";
		} else if (char === "\\") i++;
		else if (char === "'" || char === '"') quote = char;
		else if (char === "$" && (raw[i + 1] === "'" || raw[i + 1] === '"')) quote = raw[++i] === "'" ? "$'" : '"';
		else if (char === "$" || char === "`") return true;
		else if (char === "{" && /^\{[^}]*(?:,|\.\.)/u.test(raw.slice(i))) return true;
	}
	return false;
}

// Only the directory expands. The restriction scan still compares the literal executable name.
function uncertainCommand(raw: string, scan: Scan): boolean {
	const path = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
	if (homePath.test(path)) return scan.homeChanged === true;
	return hiddenWord(raw);
}

function hiddenWord(raw: string): boolean {
	// [ and [[ are commands, { and } keywords: alone they expand to nothing else.
	if (raw === "[" || raw === "[[" || raw === "{" || raw === "}") return false;
	let quote = "";
	for (let i = 0; i < raw.length; i++) {
		const char = raw[i];
		if (quote === "'") {
			if (char === "'") quote = "";
		} else if (quote === '"') {
			if (char === '"') quote = "";
			else if (char === "\\") i++;
			else if (char === "$" || char === "`") return true;
		} else if (char === "'" || char === '"') quote = char;
		else if ("$`{}*?[]\\".includes(char)) return true;
	}
	return false;
}

interface Simple {
	words: string[];
	heredocs: string[];
}

interface Heredoc {
	delimiter: string;
	/** A quoted delimiter: the body is plain text. */
	plain: boolean;
	strip: boolean;
	into: string[];
}

interface Reader {
	text: string;
	/** Characters that may still be looked at, over all passes: hostile nesting must not take quadratic time. */
	budget: number;
	level: number;
	/** Set when a region has no end, or is nested too deep or too long to read. */
	unresolved: boolean;
}

/** Substitutions inside substitutions that are followed to find where the outer one ends. */
const MAX_LEVEL = 40;

function spend(reader: Reader): boolean {
	if (reader.budget-- > 0) return true;
	reader.unresolved = true;
	return false;
}

function unclosed(reader: Reader): number {
	reader.unresolved = true;
	return reader.text.length;
}

/**
 * Splits shell text into simple commands as the shell reads it: quotes, here-documents, the operands of [[ ]] and
 * arithmetic stay inside; the scripts of $(...), backticks and <(...) are added to nested, wherever they stand. A
 * case pattern is dropped. With `inner` the text is the inside of ( ): reading stops after its closing ).
 */
function lex(reader: Reader, from: number, nested: string[], inner: boolean): { commands: Simple[]; end: number } {
	const { text } = reader;
	const commands: Simple[] = [];
	const pending: Heredoc[] = [];
	// Open ( and case constructs, innermost last. `pattern` holds while a case pattern is read, `parens` its open (.
	// `listed` holds once the pattern list has an open ( or a |: esac there is a pattern, not the end of the case.
	const frames: ({ kind: "paren" } | { kind: "case"; pattern: boolean; parens: number; listed: boolean })[] = [];
	let words: string[] = [];
	let heredocs: string[] = [];
	let word = "";
	let open = false;
	let test = false;
	let subject = false;
	const append = (part: string) => {
		word += part;
		open = true;
	};
	const endWord = () => {
		if (!open) return;
		const ended = word;
		word = "";
		open = false;
		const top = frames.at(-1);
		if (subject && ended === "in") {
			frames.push({ kind: "case", pattern: true, parens: 0, listed: false });
			words = [];
			subject = false;
			return;
		}
		const pattern = top?.kind === "case" && top.pattern;
		if (ended === "[[" && !pattern && startsCommand(words)) test = true;
		else if (ended === "]]") test = false;
		else if (ended === "esac" && top?.kind === "case" && !words.length) {
			if (top.listed) reader.unresolved = true;
			else frames.pop();
		}
		words.push(ended);
		subject = !test && words.at(-2) === "case" && startsCommand(words.slice(0, -2));
	};
	const endCommand = () => {
		endWord();
		const top = frames.at(-1);
		if (words.length && !(top?.kind === "case" && top.pattern)) commands.push({ words, heredocs });
		words = [];
		heredocs = [];
		test = false;
	};
	let i = from;
	while (i < text.length && spend(reader)) {
		const char = text[i];
		const next = text[i + 1];
		const top = frames.at(-1);
		// ]] ends the test before an operator or line break that follows it directly: [[ a ]]&&cmd.
		if (test && open && word === "]]" && "&|;<>()\n".includes(char)) endWord();
		if (char === " " || char === "\t") {
			endWord();
			i++;
		} else if (char === "\n") {
			if (test) endWord();
			else endCommand();
			i = readHeredocs(reader, i + 1, pending, nested);
		} else if (char === "#" && !open) {
			const end = text.indexOf("\n", i);
			i = end < 0 ? text.length : end;
		} else if (char === "\\") {
			// A line that ends in a backslash goes on in the next one, also in the middle of a word.
			if (next !== "\n") append(text.slice(i, i + 2));
			i += 2;
		} else if (char === "'") {
			// Without a closing quote the rest is text of this word: no command is hidden in it.
			const end = text.indexOf("'", i + 1);
			const stop = end < 0 ? text.length : end + 1;
			append(text.slice(i, stop));
			i = stop;
		} else if (char === '"' || char === "`" || char === "$") {
			const stop = readExpansion(reader, i, nested, "plain");
			const part = text.slice(i, stop);
			append(char === '"' ? part.replaceAll("\\\n", "") : part);
			i = stop;
		} else if ((char === "<" || char === ">") && next === "(") {
			const stop = readScript(reader, i + 2, nested);
			append(text.slice(i, stop));
			i = stop;
		} else if (test && "&|<>()".includes(char)) {
			endWord();
			const operator = next === char && (char === "&" || char === "|") ? char + char : char;
			words.push(operator);
			i += operator.length;
		} else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
			const prefix = open && /^(?:\d+|\{[A-Za-z_][A-Za-z_0-9]*\})$/u.test(word) ? word : "";
			if (prefix) {
				word = "";
				open = false;
			} else endWord();
			const operator = /^(?:<<<|<<-|<<|<>|<&|>&|>>|>\||&>>|&>|<|>)/u.exec(text.slice(i, i + 3))![0];
			words.push(prefix + operator);
			i += operator.length;
			if (operator === "<<" || operator === "<<-") i = readDelimiter(reader, i, words, pending, heredocs, operator);
		} else if (
			char === "[" &&
			/^[A-Za-z_][A-Za-z_0-9]*$/u.test(word) &&
			words.every((part) => assignment.test(part))
		) {
			// The subscript of an assignment is arithmetic.
			const stop = closing(reader, i);
			if (stop !== undefined && /^\+?=/u.test(text.slice(stop, stop + 2))) {
				readSubstitutions(reader, i, stop, nested);
				append(text.slice(i, stop));
				i = stop;
			} else {
				append(char);
				i++;
			}
		} else if (char === "(" && open && word.endsWith("=")) {
			// An array assignment: its elements are words, not commands, but their substitutions run.
			const stop = readInner(reader, i + 1, nested);
			append(text.slice(i, stop));
			i = stop;
		} else if (char === "(" && top?.kind === "case" && top.pattern) {
			// The optional ( before a pattern, or one inside it.
			if (open || words.length) top.parens++;
			top.listed = true;
			endWord();
			i++;
		} else if (char === "(" && !open && arithmeticEnd(reader, i) !== undefined) {
			// (( arithmetic )) runs no command itself. What follows is a new one: for ((..)) do command.
			const stop = arithmeticEnd(reader, i)!;
			readSubstitutions(reader, i, stop, nested);
			endCommand();
			i = stop;
		} else if (char === "(") {
			endCommand();
			frames.push({ kind: "paren" });
			i++;
		} else if (char === ")") {
			if (top?.kind === "case" && top.pattern) {
				endWord();
				if (top.parens) top.parens--;
				else {
					words = [];
					top.pattern = false;
					top.listed = false;
					test = false;
				}
				i++;
				continue;
			}
			endCommand();
			i++;
			if (frames.at(-1)?.kind === "paren") frames.pop();
			else {
				if (frames.length || !inner) reader.unresolved = true;
				if (inner) return { commands, end: i };
			}
		} else if (char === ";" || char === "&" || char === "|") {
			endCommand();
			const after = frames.at(-1);
			if (after?.kind === "case" && after.pattern && char === "|") after.listed = true;
			if (after?.kind === "case" && char === ";" && (next === ";" || next === "&")) after.pattern = true;
			i += next === char || next === "&" ? 2 : 1;
		} else {
			append(char);
			i++;
		}
	}
	// The last word can be the one that closes a case or a [[.
	endWord();
	if (inner || frames.length || test) reader.unresolved = true;
	endCommand();
	return { commands, end: text.length };
}

/** Whether a word after these is still a command's first one: only keywords stand before it. */
function startsCommand(words: string[]): boolean {
	return (words[0] === "function" ? words.slice(2) : words).every((word) => leading.has(word));
}

/** Reads the inside of ( ) from its first character; the index after its closing ). */
function readInner(reader: Reader, from: number, nested: string[]): number {
	if (reader.level >= MAX_LEVEL) return unclosed(reader);
	reader.level++;
	const { end } = lex(reader, from, nested, true);
	reader.level--;
	return end;
}

/** Adds the script of a substitution, which starts at from, to nested; the index after its closing ). */
function readScript(reader: Reader, from: number, nested: string[]): number {
	const stop = readInner(reader, from, []);
	nested.push(reader.text.slice(from, reader.text[stop - 1] === ")" ? stop - 1 : stop));
	return stop;
}

/** The index after (( .. )) that opens at text[open]; undefined when these are two separate parentheses. */
function arithmeticEnd(reader: Reader, open: number): number | undefined {
	if (reader.text[open + 1] !== "(") return undefined;
	const stop = closing(reader, open + 1);
	return stop !== undefined && reader.text[stop] === ")" ? stop + 1 : undefined;
}

/** Adds the scripts of the substitutions in a region where quotes do not stop them: arithmetic, a here-document. */
function readSubstitutions(reader: Reader, from: number, to: number, nested: string[]): void {
	const { text } = reader;
	for (let i = from; i < to && spend(reader); i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === "`" || (text[i] === "$" && /[({[]/u.test(text[i + 1] ?? "")))
			i = readExpansion(reader, i, nested, "body") - 1;
	}
}

/** Reads the delimiter word after << and queues the here-document body that starts at the next line. */
function readDelimiter(
	reader: Reader,
	from: number,
	words: string[],
	pending: Heredoc[],
	into: string[],
	operator: string,
): number {
	const { text } = reader;
	let i = from;
	while (text[i] === " " || text[i] === "\t") i++;
	const start = i;
	while (i < text.length && !/[\s;&|<>()]/u.test(text[i])) {
		const quote = text[i] === "'" || text[i] === '"';
		const end = quote ? text.indexOf(text[i], i + 1) : text[i] === "\\" ? i + 1 : i;
		i = end < 0 ? text.length : end + 1;
	}
	const delimiter = text.slice(start, i);
	// A delimiter that goes on in the next line, or holds $ or a backtick (bash reads $'..' there in its own way),
	// is not followed. Otherwise the line that ends the body is the delimiter after quote removal.
	if (!delimiter || /[\n$`]/u.test(delimiter)) reader.unresolved = true;
	words.push(delimiter);
	const plain = /["'\\]/u.test(delimiter);
	pending.push({ delimiter: unquote(delimiter), plain, strip: operator === "<<-", into });
	return i;
}

/** Where an expansion stands: outside quotes, inside "..", or in a region where quotes are plain text. */
type Context = "plain" | "double" | "body";

/** The end of the quoted string or expansion at text[at]: "..", backticks, $'..', $"..", $(..), $((..)), $[..], ${..}. */
function readExpansion(reader: Reader, at: number, nested: string[], context: Context): number {
	const { text } = reader;
	const char = text[at];
	const next = text[at + 1];
	if (char === '"') return readQuoted(reader, at + 1, '"', nested, "double");
	if (char === "`") return readBacktick(reader, at + 1, nested, context);
	if (next === '"') return readQuoted(reader, at + 2, '"', nested, "double");
	if (next === "'") {
		for (let i = at + 2; i < text.length; i++) {
			if (text[i] === "\\") i++;
			else if (text[i] === "'") return i + 1;
		}
		return unclosed(reader);
	}
	if (next === "{") {
		const stop = readQuoted(reader, at + 2, "}", nested, context);
		// ${ cmd; } and ${| cmd; } (bash 5.3) run a script: it is read, and where it ends is not certain.
		if (/[\s|]/u.test(text[at + 2] ?? "")) {
			nested.push(text.slice(at + 3, stop - 1));
			reader.unresolved = true;
		}
		return stop;
	}
	if (next !== "(" && next !== "[") return at + 1;
	const stop = next === "[" ? closing(reader, at + 1) : arithmeticEnd(reader, at + 1);
	if (stop !== undefined) {
		if (reader.level >= MAX_LEVEL) return unclosed(reader);
		reader.level++;
		readSubstitutions(reader, at + 2, stop, nested);
		reader.level--;
		return stop;
	}
	return next === "[" ? at + 1 : readScript(reader, at + 2, nested);
}

/**
 * Reads "..." or ${...} from its first inner character. Expansions run in both; a bare { closes nothing. Outside
 * quotes a single quote in ${...} quotes up to the next one; elsewhere its meaning differs between shells.
 */
function readQuoted(reader: Reader, from: number, closer: '"' | "}", nested: string[], context: Context): number {
	const { text } = reader;
	if (reader.level >= MAX_LEVEL) return unclosed(reader);
	reader.level++;
	let end: number | undefined;
	for (let i = from; end === undefined && i < text.length && spend(reader); i++) {
		const char = text[i];
		if (char === "\\") i++;
		else if (char === closer) end = i + 1;
		else if (char === "'" && closer === "}") {
			if (context !== "plain") reader.unresolved = true;
			else {
				const close = text.indexOf("'", i + 1);
				i = close < 0 ? text.length : close;
			}
		} else if (char === "`" || char === "$" || (char === '"' && closer === "}")) {
			// In "..", $" and $' are a plain dollar sign before a quote.
			if (closer === "}" || char === "`" || /[({[]/u.test(text[i + 1] ?? ""))
				i = readExpansion(reader, i, nested, context) - 1;
		}
	}
	reader.level--;
	return end ?? unclosed(reader);
}

/** Inside "..", \" in backticks is a plain quote of the inner script. */
function readBacktick(reader: Reader, from: number, nested: string[], context: Context): number {
	const { text } = reader;
	let i = from;
	while (i < text.length && text[i] !== "`" && spend(reader)) i += text[i] === "\\" ? 2 : 1;
	nested.push(text.slice(from, i).replace(context === "double" ? /\\([\\`$"])/gu : /\\([\\`$])/gu, "$1"));
	return text[i] === "`" ? i + 1 : unclosed(reader);
}

/** The index after the bracket matching the ( or [ at text[open], passing over quotes and expansions. */
function closing(reader: Reader, open: number): number | undefined {
	const { text } = reader;
	const opener = text[open];
	const closer = opener === "(" ? ")" : "]";
	let level = 0;
	for (let i = open; i < text.length && spend(reader); i++) {
		const char = text[i];
		if (char === "\\") i++;
		else if (char === '"' || char === "`") i = readExpansion(reader, i, [], "body") - 1;
		else if (char === "'" && opener === "(") {
			// Arithmetic has no single quotes: bash may read (( '..' )) as nested subshells instead. Both are uncertain.
			reader.unresolved = true;
			return undefined;
		} else if (char === opener) level++;
		else if (char === closer && --level === 0) return i + 1;
	}
	return undefined;
}

function readHeredocs(reader: Reader, from: number, pending: Heredoc[], nested: string[]): number {
	const { text } = reader;
	let i = from;
	for (const { delimiter, plain, strip, into } of pending.splice(0)) {
		const start = i;
		let bodyEnd = text.length;
		let closed = false;
		let body = "";
		while (i < text.length && !closed) {
			const lineStart = i;
			let line = "";
			for (let more = true; more; ) {
				const end = text.indexOf("\n", i);
				const stop = end < 0 ? text.length : end;
				const part = text.slice(i, stop);
				i = stop + 1;
				// In a body that is expanded, a line that ends in a backslash goes on in the next one.
				more = !plain && end >= 0 && /(?<!\\)(?:\\\\)*\\$/u.test(part);
				line += more ? part.slice(0, -1) : part;
			}
			closed = (strip ? line.replace(/^\t+/u, "") : line) === delimiter;
			if (closed) bodyEnd = lineStart;
			else body += `${line}\n`;
		}
		if (!closed) reader.unresolved = true;
		if (!plain) readSubstitutions(reader, start, bodyEnd, nested);
		into.push(body);
	}
	return Math.min(i, text.length);
}

const ansiEscapes: Record<string, string> = {
	"\\": "\\",
	"'": "'",
	'"': '"',
	"?": "?",
	E: "\x1b",
	n: "\n",
	t: "\t",
	r: "\r",
	a: "\x07",
	b: "\b",
	e: "\x1b",
	f: "\f",
	v: "\v",
};

/** The literal value of a shell word: quotes removed, escapes decoded, expansions kept as written. */
function unquote(raw: string): string {
	let value = "";
	for (let i = 0; i < raw.length; i++) {
		const char = raw[i];
		if (char === "\\") {
			if (raw[i + 1] !== "\n") value += raw[i + 1] ?? "";
			i++;
		} else if (char === "'") {
			const end = raw.indexOf("'", i + 1);
			const stop = end < 0 ? raw.length : end;
			value += raw.slice(i + 1, stop);
			i = stop;
		} else if (char === "$" && raw[i + 1] === "'") {
			const decoded = ansiQuote(raw, i + 2);
			value += decoded.value;
			i = decoded.end;
		} else if (char === '"' || (char === "$" && raw[i + 1] === '"')) {
			for (i += char === "$" ? 2 : 1; i < raw.length && raw[i] !== '"'; i++) {
				if (raw[i] === "\\" && raw[i + 1] === "\n") i++;
				else {
					if (raw[i] === "\\" && '$`"\\'.includes(raw[i + 1])) i++;
					value += raw[i];
				}
			}
		} else value += char;
	}
	return value;
}

/**
 * The value of $'..' from its first inner character as bash decodes it, and the index of its closing quote: octal is
 * cut to 8 bits, \U takes up to 8 digits, \c makes a control character, and a NUL ends the value. An escape bash
 * does not know stays as written, and so does a code point out of range: the name then matches no rule and asks.
 */
function ansiQuote(raw: string, from: number): { value: string; end: number } {
	let value = "";
	let ended = false;
	let i = from;
	for (; i < raw.length && raw[i] !== "'"; i++) {
		let part = raw[i];
		if (part === "\\") {
			const code = /^(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|c(.))/su.exec(
				raw.slice(i + 1),
			);
			if (code?.[5] !== undefined) part = String.fromCharCode(code[5].toUpperCase().charCodeAt(0) & 0x1f);
			else if (code) {
				const number = code[4]
					? Number.parseInt(code[4], 8) & 0xff
					: Number.parseInt(code[1] ?? code[2] ?? code[3], 16);
				part = number > 0x10ffff ? `\\${code[0]}` : String.fromCodePoint(number);
			} else part = ansiEscapes[raw[i + 1]] ?? `\\${raw[i + 1] ?? ""}`;
			i += code ? code[0].length : 1;
		}
		if (part === "\0") ended = true;
		if (!ended) value += part;
	}
	return { value, end: i };
}

/**
 * PowerShell runs a command named by a value only through the call operator & or dot-sourcing, and runs text
 * through Invoke-Expression; a script block or an expression statement runs nothing by name.
 */
function hiddenPowerShellNames(input: string): string[] {
	const found: string[] = [];
	const tokens = powerShellTokens(input, found);
	for (const [index, token] of tokens.entries()) {
		const next = tokens[index + 1] ?? "";
		const caller = token === "&" || token === ".";
		const operand =
			caller &&
			(next.startsWith("$") || next === "(" || (/^@?"/u.test(next) && next.includes("$")) || isInvoke(next));
		if (operand) found.push(`${token} ${next}`);
		else if (/^[&.](?:[$(]|@?"[^"]*\$)/u.test(token) || (!/^[@'"]/u.test(token) && isInvoke(token)))
			found.push(token);
	}
	return found;
}

/** Invoke-Expression or iex, also module-qualified or as a quoted name after a call operator. */
function isInvoke(token: string): boolean {
	const name = token
		.replace(/^(['"])(.*)\1$/su, "$2")
		.split("\\")
		.at(-1)!;
	return /^(?:iex|invoke-expression)$/iu.test(name);
}

/**
 * Splits PowerShell text into words, strings and the separators ; | { } ( ) = ,: comments and here-strings are
 * passed over first, backtick escapes outside strings are removed, and the code in "$(..)" is read on its own.
 * Text whose quoting or comment does not end is reported whole.
 */
function powerShellTokens(text: string, found: string[]): string[] {
	const tokens: string[] = [];
	let word = "";
	const flush = () => {
		if (word) tokens.push(word);
		word = "";
	};
	const unended = () => {
		found.push(text);
		return tokens;
	};
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (/\s/u.test(char)) flush();
		else if (char === "#" && !word) {
			const end = text.indexOf("\n", i);
			i = end < 0 ? text.length : end;
		} else if (char === "<" && text[i + 1] === "#" && !word) {
			const end = text.indexOf("#>", i + 2);
			if (end < 0) return unended();
			i = end + 1;
		} else if (char === "@" && /^(['"])[ \t]*\r?\n/u.test(text.slice(i + 1)) && !word) {
			const quote = text[i + 1];
			const end = text.slice(i + 2).search(new RegExp(`\\n${quote}@`, "u"));
			if (end < 0) return unended();
			const stop = i + 2 + end + 3;
			if (quote === '"') subexpressions(text.slice(i + 2, stop - 2), found);
			tokens.push(text.slice(i, stop));
			i = stop - 1;
		} else if (char === "`") {
			if (text[i + 1] !== "\n") word += text[i + 1] ?? "";
			i++;
		} else if (char === "'" || char === '"') {
			const end = stringEnd(text, i);
			if (end < 0) return unended();
			if (char === '"') subexpressions(text.slice(i + 1, end), found);
			word += text.slice(i, end + 1);
			i = end;
		} else if (";|{}()=,".includes(char)) {
			flush();
			tokens.push(char);
		} else word += char;
	}
	flush();
	return tokens;
}

/** The index of the quote that closes the string opening at text[at]; -1 if it does not close. */
function stringEnd(text: string, at: number): number {
	const quote = text[at];
	for (let i = at + 1; i < text.length; i++) {
		if (text[i] === quote) {
			if (text[i + 1] !== quote) return i;
			i++;
		} else if (quote === '"' && text[i] === "`") i++;
		else if (quote === '"' && text[i] === "$" && text[i + 1] === "(") {
			const end = subexpressionEnd(text, i + 2);
			if (end < 0) return -1;
			i = end;
		}
	}
	return -1;
}

/** The index of the ) that closes $( opened just before from, passing over strings; -1 if it does not close. */
function subexpressionEnd(text: string, from: number): number {
	let level = 1;
	for (let i = from; i < text.length; i++) {
		const char = text[i];
		if (char === "'" || char === '"') {
			i = stringEnd(text, i);
			if (i < 0) return -1;
		} else if (char === "`") i++;
		else if (char === "(") level++;
		else if (char === ")" && --level === 0) return i;
	}
	return -1;
}

/** Reads the code of each $(..) in the inside of an expandable string. */
function subexpressions(inside: string, found: string[]): void {
	for (let i = 0; i < inside.length; i++) {
		if (inside[i] === "`") i++;
		else if (inside[i] === "$" && inside[i + 1] === "(") {
			const end = subexpressionEnd(inside, i + 2);
			if (end < 0) {
				found.push(inside);
				return;
			}
			found.push(...hiddenPowerShellNames(inside.slice(i + 2, end)));
			i = end;
		}
	}
}
