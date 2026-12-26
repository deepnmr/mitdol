// Background jobs and durable, once-only delivery into the owning session.

import { randomUUID } from "node:crypto";
import type { LayerJob, LayerJobs, LayerRunState } from "./api-types.ts";
import { LayerError } from "./errors.ts";
import type { HostServices, LayerFeature } from "./host-services.ts";
import { REDELIVERED_NOTE } from "./wake.ts";

type JobResult = Awaited<ReturnType<LayerJob["result"]>>;

export interface JobsFeature extends LayerFeature<LayerJobs> {
	dispose(): Promise<void>;
	resume(): void;
	/**
	 * Hands a settled result to the session once. Across a crash between handing it over and recording that, the
	 * next resume hands it over again, once, flagged `redelivered` under the same id.
	 */
	deliverJobResult(id: string): void;
}

function textOf(data: unknown): string | undefined {
	// Ledger data is persisted JSON and must be checked on replay.
	if (typeof data !== "object" || data === null || !("text" in data)) return undefined;
	return typeof data.text === "string" ? data.text : undefined;
}

/** What a job result may add to the conversation at most; the full text stays in the ledger. */
const RESULT_LIMIT = 16_000;

function bounded(text: string): string {
	return text.length <= RESULT_LIMIT
		? text
		: `${text.slice(0, RESULT_LIMIT)}\n... ${text.length - RESULT_LIMIT} characters not shown ...`;
}

export function createJobsFeature(host: HostServices): JobsFeature {
	const jobs = new Map<string, { layer: string; job: LayerJob; settlement: Promise<void> }>();
	let disposed = false;

	function deliverJobResult(id: string): void {
		const ledger = host.ledger();
		const record = ledger.get(id);
		if (!record || record.kind !== "job" || (record.state !== "completed" && record.state !== "failed")) return;
		const delivered = `job:${id}`;
		if (ledger.claimed(delivered)) return;
		// Two durable steps: "delivering" before the hand-over, "delivered" after it. Only a crash between them
		// leaves the first without the second; the next resume then delivers once more, flagged.
		const redelivered = !ledger.claim(`${delivered}:delivering`);
		host.pi.sendMessage(
			{
				customType: "layer_job",
				content: `${redelivered ? REDELIVERED_NOTE : ""}${JSON.stringify({
					id,
					title: record.title.slice(0, 200),
					state: record.state,
					text: bounded(textOf(record.data) ?? ""),
				})}`,
				details: { id, redelivered },
				display: true,
			},
			{ triggerTurn: true, deliverAs: "steer" },
		);
		ledger.claim(delivered);
	}

	return {
		deliverJobResult,
		resume() {
			// A result is handed to the session only for a layer that is mounted now: a record of a layer that is
			// gone (or a line someone put into the file under another name) stays in the ledger, undelivered.
			for (const record of host.ledger().list("job")) {
				if (!host.isMounted(record.layer)) continue;
				try {
					deliverJobResult(record.id);
				} catch (error) {
					host.report(record.layer, "LAYER_HANDLER_FAILED", "job:deliver", error);
				}
			}
		},
		async dispose() {
			disposed = true;
			for (const { job } of jobs.values()) job.cancel();
			await Promise.all([...jobs.values()].map((entry) => entry.settlement));
		},
		forLayer: (layer) => ({
			start(spec) {
				if (disposed) throw new LayerError("LAYER_NO_SESSION", "Jobs feature is disposed");
				const id = randomUUID();
				const ledger = host.ledger();
				ledger.add({
					id,
					kind: "job",
					layer: layer.name,
					title: spec.title,
					state: "running",
					data: { text: undefined },
				});
				// A suppressed delivery remains suppressed after a process restart.
				if (spec.deliver === false) ledger.claim(`job:${id}`);
				const controller = new AbortController();
				let resolve!: (result: JobResult) => void;
				const result = new Promise<JobResult>((done) => {
					resolve = done;
				});
				const job: LayerJob = {
					id,
					state: () => ledger.get(id)!.state as LayerRunState,
					cancel() {
						const record = ledger.get(id);
						if (controller.signal.aborted || (record && record.state !== "running")) return;
						controller.abort();
						try {
							ledger.update(id, { state: "cancelled", data: { text: "" } });
						} catch (error) {
							host.report(layer.name, "LAYER_HANDLER_FAILED", "job:cancel", error);
						} finally {
							resolve({ id, state: "cancelled", text: "" });
						}
					},
					result: () => result,
				};
				const settlement = Promise.resolve().then(async () => {
					if (controller.signal.aborted) return;
					let state: "completed" | "failed" = "completed";
					let text: string;
					try {
						text = await spec.run(controller.signal);
					} catch (error) {
						text = error instanceof Error ? error.message : String(error);
						state = "failed";
						if (!controller.signal.aborted) host.report(layer.name, "LAYER_HANDLER_FAILED", "job:run", error);
					}
					if (controller.signal.aborted) return;
					try {
						ledger.update(id, { state, data: { text } });
						if (spec.deliver !== false) deliverJobResult(id);
					} catch (error) {
						host.report(layer.name, "LAYER_HANDLER_FAILED", "job:deliver", error);
					} finally {
						resolve({ id, state, text });
					}
				});
				jobs.set(id, { layer: layer.name, job, settlement });
				return job;
			},
			get(id) {
				const entry = jobs.get(id);
				if (entry?.layer === layer.name) return entry.job;
				const record = host.ledger().get(id);
				if (!record || record.kind !== "job" || record.layer !== layer.name) return undefined;
				return {
					id,
					state: () => record.state as LayerRunState,
					cancel: () => {},
					result: () =>
						Promise.resolve({ id, state: record.state as JobResult["state"], text: textOf(record.data) ?? "" }),
				};
			},
			list: () =>
				host
					.ledger()
					.list("job")
					.filter((record) => record.layer === layer.name)
					.map((record) => ({
						id: record.id,
						title: record.title,
						state: record.state as LayerRunState,
						text: textOf(record.data),
					})),
		}),
	};
}
