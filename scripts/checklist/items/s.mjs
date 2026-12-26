// Section S: the security review. The verdicts come from one named model; this section checks the records.
// Needs SECURITY_REVIEW_DIR and SECURITY_REVIEW_MODEL (see scripts/security-review.mjs).

import { cleanEnv, run, verdict } from "../lib.mjs";

/** The one model whose verdicts count (the owner's rule); a run configured for another model does not pass. */
const REQUIRED_MODEL = "anthropic/claude-mythos-5-2";

async function status() {
	if (process.env.SECURITY_REVIEW_MODEL !== REQUIRED_MODEL || !process.env.SECURITY_REVIEW_DIR) {
		return { code: 2, text: [`SECURITY_REVIEW_MODEL must be ${REQUIRED_MODEL} and SECURITY_REVIEW_DIR must be set`] };
	}
	const result = await run(process.execPath, ["scripts/security-review.mjs", "status"], { env: cleanEnv({ SECURITY_REVIEW_DIR: process.env.SECURITY_REVIEW_DIR, SECURITY_REVIEW_MODEL: process.env.SECURITY_REVIEW_MODEL, SECURITY_REVIEW_PIECE_LIMIT: process.env.SECURITY_REVIEW_PIECE_LIMIT }) });
	const text = result.stdout;
	const summary = (pattern) => {
		const wholeLine = new RegExp(pattern.source, "u");
		const matches = text.split("\n").map((line) => wholeLine.exec(line)).filter((match) => match !== null && match[0] === match.input);
		return matches.length === 1 ? matches[0].slice(1).map(Number) : [];
	};
	const [files, unreviewed] = summary(/^changed code files: (\d+); not reviewed at current content in the latest round: (\d+)$/gm);
	const [pieces, invalid] = summary(/^pieces in the latest round: (\d+); invalid: (\d+); pieces in all rounds: \d+$/gm);
	const [findings, undecided, unrecorded] = summary(/^findings in ledger: (\d+); without a decision: (\d+); reported but not in the ledger: (\d+)$/gm);
	const [latestOpen] = summary(/^latest round: [a-z0-9][a-z0-9._-]{0,63}; findings of that round still needing a fix: (\d+)$/gm);
	return {
		code: result.code,
		text: text.trim().split("\n"),
		files, unreviewed, pieces, invalid, findings, undecided, unrecorded, latestOpen,
	};
}

export const S = {
	S1: {
		title: "scope: every code file added or changed since the pin was reviewed at its current content",
		run: async () => {
			const state = await status();
			return verdict(
				{ "the status command exits 0": state.code === 0, "there are changed code files to review": state.files > 0, "0 files not reviewed at their current content": state.unreviewed === 0 },
				state.text,
			);
		},
	},
	S2: {
		title: "only valid answers count: the required model, the stop reason stop, a verdict line",
		run: async () => {
			const state = await status();
			return verdict({ "the status command exits 0": state.code === 0, "the latest round has pieces": state.pieces > 0, "0 invalid pieces in the latest round": state.invalid === 0 }, state.text);
		},
	},
	S3: {
		title: "every finding is decided: fixed, or not applicable with a reason",
		run: async () => {
			const state = await status();
			return verdict(
				{ "the status command exits 0": state.code === 0, "0 findings without a decision": state.undecided === 0, "0 reported findings missing from the ledger": state.unrecorded === 0 },
				state.text,
			);
		},
	},
	S4: {
		title: "the review of the final candidate leaves no open finding",
		run: async () => {
			const state = await status();
			return verdict(
				{ "the status command exits 0": state.code === 0, "0 findings of the latest round still need a fix": state.latestOpen === 0 },
				state.text,
			);
		},
	},
};
