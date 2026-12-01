/**
 * A commitment from a past cycle that was never revealed.
 *
 * This exists because of a guard this repo re-enabled. `_makeCommitment`
 * rejects a commitment left over from an EARLIER cycle with
 * `PreviousCommitmentNotRevealed`, so an avatar that went quiet cannot play
 * again until the player acknowledges it. Without something watching for that,
 * the only symptom is every commit failing with a bare revert.
 *
 * Note what this is NOT. The template's equivalent reports a FORFEIT: its
 * settlement burns the bond, so the store is telling the player what it cost
 * them. Here the settlement takes nothing more than the miss, which is already
 * counted by `lastCycleNumber` not moving (`UsingGameInternal._forfeit`), so
 * this is about UNBLOCKING play rather than reporting a loss. If missing a
 * reveal is made to kill, this is where it gets surfaced.
 *
 * `forfeitMissedReveal`, the settlement WITHOUT the actions, because it needs
 * nothing this browser might have lost: only the avatar, and a signer the owner
 * has delegated to. The other route (`acknowledgeMissedReveal`, shown the
 * actions) costs exactly the same in this game, so there is nothing to gain by
 * reaching for the stored turn first.
 *
 * ONE READ, TWO QUESTIONS, and the second one used to be thrown away. Asking
 * `getCommitment` answers "am I blocked?" - a commitment left over from an
 * EARLIER cycle - and it equally answers "is there a commitment for the
 * in progress that this browser knows nothing about?". The second is the one
 * that costs a turn and, three of them in a row, the avatar; it was being
 * reported as `Clear` and dropped, because blocking was the only thing anyone
 * had ever asked. It is published as {@link MissedRevealStore.commitment} now
 * and `world/recover-submission.ts` is what does something with it. Nothing extra is
 * fetched.
 */
import {get, writable, type Readable} from 'svelte/store';
import type {LiveCommitment} from '#lib/game/core/recovery.js';
import type {Context} from '#lib/context/types.js';
import {onchainIdentity} from '#lib/game/identity.js';
import {sendWorldTransaction} from './commit-reveal';
import type {CommitRevealDeps} from './commit-reveal';

export type MissedRevealState =
	| {step: 'Unknown'}
	| {step: 'Clear'}
	/** An unrevealed commitment from `cycleNumber` blocks every new commitment. */
	| {step: 'Blocked'; cycleNumber: number}
	| {step: 'Acknowledging'; cycleNumber: number}
	| {step: 'Failed'; cycleNumber: number; error: unknown};

export type MissedRevealStore = Readable<MissedRevealState> & {
	readonly value: MissedRevealState;
	/** Re-read the chain. One call. */
	check(): Promise<void>;
	/** Clear the stale commitment so the player can commit again. */
	acknowledge(): Promise<void>;
	/**
	 * The commitment the contract holds for the cycle NOW IN PROGRESS, if any.
	 *
	 * It blocks nothing, which is why the state above says `Clear` beside it.
	 * What it does say is that a reveal is owed this cycle whatever this browser
	 * happens to remember, and `world/recover-submission.ts` acts on that.
	 *
	 * Undefined whenever the read has not happened, failed, or found nothing: an
	 * absent answer is never evidence that no commitment exists.
	 */
	commitment: Readable<LiveCommitment | undefined>;
};

/**
 * Whether the player is currently barred from committing.
 *
 * `Failed` counts. An acknowledgement that did not go through leaves the
 * commitment exactly where it was, so treating the failure as "clear" would
 * let the submission try to commit and fail again on chain, which costs gas to
 * learn nothing.
 */
export function blocksCommitting(state: MissedRevealState): boolean {
	return (
		state.step === 'Blocked' ||
		state.step === 'Acknowledging' ||
		state.step === 'Failed'
	);
}

// `CommitRevealDeps` now carries `signerBalance`, and that is load-bearing here
// rather than incidental: acknowledging goes out through the same `send()`
// funnel as a move, signed by the same signer, so it must refuse for the same
// reason and would otherwise wedge the account the same way.
export type MissedRevealDeps = CommitRevealDeps &
	Pick<Context, 'deployments' | 'publicClient'>;

export function createMissedReveal(params: {
	deps: MissedRevealDeps;
	/** The avatar being played; undefined when none is chosen. */
	avatarID: Readable<bigint | undefined>;
	/** The cycle the game is in now. */
	currentCycleNumber: Readable<number>;
	onSettled?: () => void;
}): MissedRevealStore {
	const {deps, avatarID, currentCycleNumber} = params;

	const state = writable<MissedRevealState>({step: 'Unknown'});
	const commitment = writable<LiveCommitment | undefined>(undefined);
	let value: MissedRevealState = {step: 'Unknown'};
	state.subscribe((v) => (value = v));

	async function check() {
		const id = get(avatarID);
		if (id === undefined) {
			state.set({step: 'Unknown'});
			return;
		}
		// Do not stomp an acknowledgement that is in flight.
		if (value.step === 'Acknowledging') return;

		try {
			const Game = get(deps.deployments).contracts.Game;
			const onChain = (await deps.publicClient.readContract({
				address: Game.address,
				abi: Game.abi,
				functionName: 'getCommitment',
				args: [onchainIdentity(id)],
				// `cycleNumber` IS THE ABI'S COMPONENT NAME for `Commitment`, read BY
				// NAME through this cast: a cast spelling it any other way would read
				// `undefined` silently.
			})) as {hash: `0x${string}`; cycleNumber: bigint};

			const cycleNumber = Number(onChain.cycleNumber);
			// Cycle 0 means no commitment; one for the CURRENT cycle is the cycle in
			// progress and blocks nothing. Only an older one bars the way, which is
			// exactly the condition `_makeCommitment` tests.
			if (cycleNumber === 0) {
				commitment.set(undefined);
				state.set({step: 'Clear'});
				return;
			}
			if (cycleNumber === get(currentCycleNumber)) {
				// LIVE, and still worth saying: a reveal is owed for it, and this
				// browser may have no idea. See the note at the top of the file.
				commitment.set({cycleNumber, hash: onChain.hash});
				state.set({step: 'Clear'});
				return;
			}
			commitment.set(undefined);
			state.set({step: 'Blocked', cycleNumber});
		} catch {
			// A failed read is not evidence of being blocked, and claiming it was
			// would bar the player from playing because their node hiccuped.
			state.set({step: 'Unknown'});
		}
	}

	async function acknowledge() {
		const id = get(avatarID);
		const current = value;
		if (id === undefined) return;
		if (current.step !== 'Blocked' && current.step !== 'Failed') return;

		const cycleNumber = current.cycleNumber;
		state.set({step: 'Acknowledging', cycleNumber});
		try {
			const {connection, signerExecutor, deployments} = deps;
			await connection.ensureConnected();
			const $executor = get(signerExecutor);
			if ($executor.status !== 'ready') {
				throw new Error(
					'No signing key yet. Sign in so the game can play your moves without prompting you for each one.',
				);
			}
			const Game = get(deployments).contracts.Game;

			// Through the same funnel as a move, so it waits for inclusion and gets
			// the same out-of-gas classification. A settle that resolved on
			// BROADCAST would report the player unblocked while the chain still
			// says otherwise, and the next commit would fail.
			await sendWorldTransaction(
				deps,
				$executor,
				{
					address: Game.address,
					abi: Game.abi,
					functionName: 'forfeitMissedReveal',
					args: [onchainIdentity(id)],
					account: $executor.account,
					chain: null,
				},
				'The acknowledgement',
			);

			commitment.set(undefined);
			state.set({step: 'Clear'});
			params.onSettled?.();
		} catch (error) {
			state.set({step: 'Failed', cycleNumber, error});
		}
	}

	return {
		subscribe: state.subscribe,
		get value() {
			return value;
		},
		check,
		acknowledge,
		commitment: {subscribe: commitment.subscribe},
	};
}
