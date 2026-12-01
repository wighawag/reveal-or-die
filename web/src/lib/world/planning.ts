/**
 * Turning clicks into a plan.
 *
 * The plan itself lives in the framework's submission (it is what gets hashed,
 * it has to survive a reload), so this keeps no second copy. It only translates
 * "the player clicked here" into a new list of actions, and exposes that list
 * in the shape the view merge wants.
 *
 * The rules below are the CONTRACT'S rules, mirrored. That is the whole point
 * of doing it here: `_move` refusing a step sets `stopProcessing`, which drops
 * every remaining action in the same reveal, so one bad step planned by mistake
 * silently discards the rest of the turn and tells the player nothing. Refusing
 * to plan it is the only place that can be prevented.
 */
import type {GameIdentity} from '#lib/game/identity.js';
import {derived, get, type Readable} from 'svelte/store';
import type {
	SubmissionState,
	SubmissionStore,
} from '#lib/game/core/submission.js';
import {
	cellTypeAt,
	CellType,
	isObstacle,
	isValidMove,
	bigIntIDToXY,
	xyToBigIntID,
	ActionType,
	type Position,
} from 'reveal-or-die-contracts';
import type {Action} from './commit-reveal';
import {toPlannedActions, type LocalPlan} from './view';
import type {WorldConfig} from './config';
import {chooseBodies, collectRoom} from './loot';

/** The plan is only changeable while the submission is not committed. */
export function isPlannable(state: SubmissionState<Action>): boolean {
	return (
		state.step === 'Idle' ||
		state.step === 'Planning' ||
		state.step === 'Revealed' ||
		state.step === 'Missed' ||
		(state.step === 'Error' && state.during === 'commit')
	);
}

function actionsOf(state: SubmissionState<Action>): Action[] {
	if (!('actions' in state)) return [];
	return [...state.actions];
}

/**
 * Actions the reveal stops at, so nothing may be planned after one.
 *
 * `_enter` and `_exit` both set `stopProcessing`, and the loop in
 * `_forEachActions` breaks on it. Anything planned behind either is therefore
 * discarded on chain with no error and no event: the turn simply does less than
 * the player watched themselves plan. Refusing to plan it is the only place
 * that can be prevented.
 */
function endsTheTurn(action: Action): boolean {
	return (
		action.actionType === ActionType.Enter ||
		action.actionType === ActionType.Exit
	);
}

/**
 * A Collect ends the movement (stratagems' plan, step R2, R2-2b): the
 * contract's `_move` ends the turn at a Move after one, so a collector stays
 * on the body. More collects may follow it.
 */
function endsTheMovement(action: Action): boolean {
	return action.actionType === ActionType.Collect;
}

export type PlanningStore = {
	/** What the player has planned, for the view merge. */
	plan: Readable<LocalPlan>;
	/**
	 * The same, in the shape the contract is committed to.
	 *
	 * Exposed because recovering a lost turn offers the planned moves as a
	 * CANDIDATE for a commitment the chain already holds, and the component that
	 * offers them must not be the thing that converts the display shape back.
	 */
	actions: Readable<readonly Action[]>;
	/** Whether clicks currently change anything. */
	canPlan: Readable<boolean>;
	/** Moves still available this turn. */
	movesLeft: Readable<number>;
	/**
	 * Choose where to appear. Only meaningful for an avatar that is not in the
	 * world, and it is the WHOLE plan: `_enter` sets `stopProcessing`, so an
	 * Enter ends the reveal and anything planned after it would be discarded.
	 */
	enterAt(position: Position): boolean;
	/** Append one step. Must be adjacent to where the plan currently ends. */
	stepTo(position: Position): boolean;
	/**
	 * The same step, named as a direction rather than a destination.
	 *
	 * For input that says WHICH WAY rather than WHERE: a key, a d-pad, a stick.
	 * Resolved against the end of the plan here rather than by the caller,
	 * because where the plan ends is this module's own bookkeeping and a second
	 * copy of it would be a second answer.
	 *
	 * `y` grows DOWNWARDS, as it does on the board and in every position the
	 * contract stores, so north is `{x: 0, y: -1}`.
	 */
	stepBy(delta: Position): boolean;
	/**
	 * Whether leaving is possible right now: the affordance's own answer.
	 *
	 * Exposed rather than left to each caller, because "can this avatar leave"
	 * has to be asked in two places - the button that offers it and the function
	 * that does it - and two copies of a rule is how a button offers something
	 * the action then refuses.
	 */
	canExit: Readable<boolean>;
	/**
	 * Leave the world, from wherever the plan ends up.
	 *
	 * Ends the turn, like an Enter and for the same reason: `_exit` sets
	 * `stopProcessing`, so anything planned after it is silently dropped by the
	 * reveal. Unlike an Enter it may FOLLOW moves, which the contract resolves in
	 * order before it, so walking to the exit and leaving from it is one turn.
	 *
	 * ONLY FROM THE EXIT TILE, which is now the contract's rule as well as this
	 * one: `_exit` reads the cell the avatar is standing on and drops the action
	 * unless it is `CELL_EXIT`. It was neither for a while - the tile was drawn
	 * and leaving worked anywhere - and this mirrors the chain rather than
	 * leading it. `contracts/test/js/Game.test.ts` pins both sides.
	 */
	exitAt(): boolean;
	/**
	 * Name bodies lying where the plan ends, to share them (step R1a). At most
	 * `MAX_COLLECTS` a turn, the rest of the room chosen at random when more
	 * lie there ({@link chooseBodies}); returns how many were planned. The
	 * bodies are the caller's to find on the board ({@link bodiesAt}).
	 */
	collect(bodies: readonly bigint[]): number;
	/** How many more bodies this turn may name. */
	collectsLeft: Readable<number>;
	/** Where the plan currently ends, on the board: what a Collect names bodies at. */
	planEnd: Readable<Position | undefined>;
	/** Take back the last step. */
	undo(): void;
	clear(): void;
};

export function createPlanning(params: {
	submission: SubmissionStore<GameIdentity, Action>;
	config: WorldConfig;
	/** Where the avatar stands on chain; undefined when it is not in the world. */
	currentPosition: Readable<Position | undefined>;
	/**
	 * WHO IS PLAYING, the framework's own concept: this is `Game.activeIdentity`
	 * arriving. The field it feeds below keeps the game's word for it, because
	 * the VIEW is about avatars and the renderer asks "is this avatar mine".
	 */
	activeIdentity: Readable<GameIdentity | undefined>;
	/** The ACCOUNT that owns them, which is a different question. */
	player: Readable<`0x${string}` | undefined>;
	/**
	 * At a table, where the contract drops an Exit (stratagems' plan, step
	 * R1b, R1b-6): never offered.
	 */
	noExit?: boolean;
}): PlanningStore {
	const {submission, config, currentPosition, activeIdentity, player} = params;
	const noExit = params.noExit ?? false;

	const plannedStore = derived(submission, ($submission) =>
		actionsOf($submission),
	);

	const plan = derived(
		[plannedStore, activeIdentity, player],
		([$planned, $avatarID, $player]): LocalPlan => ({
			activeAvatarID: $avatarID,
			player: $player,
			planned: toPlannedActions($planned),
		}),
	);

	const actions = derived(
		plannedStore,
		($planned): readonly Action[] => $planned,
	);

	// AND ONLY ONCE THE SUBMISSION CAN TAKE A PLAN: after an account switch (a
	// hotseat handover's included) the new account's data loads, and until it
	// has the submission drops every plan (`SubmissionStore.ready`). Every
	// action below asks this, so none of them answers `true` for a plan that was
	// dropped, and the HUD reads it to say why a click did nothing.
	const canPlan = derived(
		[submission, submission.ready],
		([$submission, $ready]) => $ready && isPlannable($submission),
	);
	const plannableNow = () => get(canPlan);

	const movesLeft = derived(plannedStore, ($planned) => {
		if ($planned.some(endsTheMovement)) return 0;
		const moves = $planned.filter(
			(a) => a.actionType === ActionType.Move,
		).length;
		return Math.max(0, config.numMoves - moves);
	});

	/**
	 * Where the plan currently ends: the last planned step, else where it
	 * stands. A Collect names a body, not a cell, so it moves nothing and is
	 * skipped.
	 */
	function planEnd(
		planned: readonly Action[],
		onchain: Position | undefined,
	): Position | undefined {
		for (let i = planned.length - 1; i >= 0; i--) {
			if (planned[i].actionType !== ActionType.Collect) {
				return bigIntIDToXY(planned[i].data);
			}
		}
		return onchain;
	}

	function currentPlan() {
		return actionsOf(submission.value);
	}

	/**
	 * Whether an Exit could be planned right now, and the ONE statement of the
	 * rule: `exitAt` acts on it and `canExit` renders it.
	 *
	 * Every clause mirrors the contract. Nothing may follow an Enter or an Exit
	 * (both set `stopProcessing`); an avatar out of the world has nothing to
	 * leave, and `_exit` refuses that too because setting `left` for one would
	 * make `_removeFromZone` evict another player; and leaving happens on the
	 * EXIT TILE, which `_exit` now reads off the cell the avatar is standing on.
	 */
	function exitAllowed(
		state: SubmissionState<Action>,
		ready: boolean,
		planned: readonly Action[],
		onchain: Position | undefined,
	): Position | undefined {
		if (noExit || !ready || !isPlannable(state)) return undefined;
		if (planned.some(endsTheTurn)) return undefined;
		if (onchain === undefined) return undefined;
		// Where the avatar will be STANDING when the exit resolves, which is the
		// end of the plan rather than where it is now: the contract runs the moves
		// ahead of it first and then reads the cell under it.
		const from = planEnd(planned, onchain);
		if (!from) return undefined;
		if (cellTypeAt(from.x, from.y) !== CellType.Exit) return undefined;
		return from;
	}

	const canExit = derived(
		[submission, submission.ready, plannedStore, currentPosition],
		([$submission, $ready, $planned, $onchain]) =>
			exitAllowed($submission, $ready, $planned, $onchain) !== undefined,
	);

	function enterAt(position: Position): boolean {
		if (!plannableNow()) return false;

		let onchain: Position | undefined;
		currentPosition.subscribe((v) => (onchain = v))();
		// Already in the world: entering again is not a move it can make.
		if (onchain !== undefined) return false;

		// The contract does NOT check this (`_enter` carries a `TODO check valid
		// entry`), so an avatar can be spawned inside a wall and then find every
		// neighbour unwalkable. Refused here rather than relied on there.
		if (isObstacle(position.x, position.y)) return false;

		submission.plan([
			{
				actionType: ActionType.Enter,
				data: xyToBigIntID(position.x, position.y),
			},
		]);
		return true;
	}

	function stepTo(position: Position): boolean {
		if (!plannableNow()) return false;

		const planned = currentPlan();
		// An Enter or an Exit ends the reveal, so nothing can follow either.
		if (planned.some(endsTheTurn)) return false;
		// and a Collect ends the movement (stratagems' plan, step R2, R2-2b)
		if (planned.some(endsTheMovement)) return false;

		const moves = planned.filter(
			(a) => a.actionType === ActionType.Move,
		).length;
		if (moves >= config.numMoves) return false;

		let onchain: Position | undefined;
		currentPosition.subscribe((v) => (onchain = v))();
		const from = planEnd(planned, onchain);
		if (!from) return false;

		if (!isValidMove(from, position)) return false;

		submission.plan([
			...planned,
			{actionType: ActionType.Move, data: xyToBigIntID(position.x, position.y)},
		]);
		return true;
	}

	function stepBy(delta: Position): boolean {
		const planned = currentPlan();
		let onchain: Position | undefined;
		currentPosition.subscribe((v) => (onchain = v))();
		const from = planEnd(planned, onchain);
		// Nothing to step FROM: an avatar out of the world has no position for a
		// direction to be relative to. Where it appears is chosen by pointing at a
		// cell, which is `enterAt`.
		if (!from) return false;
		return stepTo({x: from.x + delta.x, y: from.y + delta.y});
	}

	function exitAt(): boolean {
		const planned = currentPlan();
		let onchain: Position | undefined;
		currentPosition.subscribe((v) => (onchain = v))();

		const from = exitAllowed(
			submission.value,
			get(submission.ready),
			planned,
			onchain,
		);
		if (!from) return false;

		// The position is carried for DISPLAY only: `_exit` ignores its action data
		// entirely and reads the cell under the avatar instead. It is what lets the
		// renderer draw the exit marker on the cell the turn ends at.
		submission.plan([
			...planned,
			{actionType: ActionType.Exit, data: xyToBigIntID(from.x, from.y)},
		]);
		return true;
	}

	const collectsLeft = derived(plannedStore, ($planned) =>
		collectRoom(
			$planned.filter((a) => a.actionType === ActionType.Collect).length,
		),
	);

	const planEndStore = derived(
		[plannedStore, currentPosition],
		([$planned, $onchain]) => planEnd($planned, $onchain),
	);

	function collect(bodies: readonly bigint[]): number {
		if (!plannableNow()) return 0;
		const planned = currentPlan();
		if (planned.some(endsTheTurn)) return 0;
		let onchain: Position | undefined;
		currentPosition.subscribe((v) => (onchain = v))();
		// only an avatar in the world collects (`_collectable`)
		if (onchain === undefined) return 0;
		const named = new Set(
			planned
				.filter((a) => a.actionType === ActionType.Collect)
				.map((a) => a.data),
		);
		const fresh = bodies.filter((body) => !named.has(body));
		const chosen = chooseBodies(fresh, collectRoom(named.size));
		if (chosen.length === 0) return 0;
		submission.plan([
			...planned,
			...chosen.map((body) => ({actionType: ActionType.Collect, data: body})),
		]);
		return chosen.length;
	}

	function undo() {
		if (!plannableNow()) return;
		const planned = currentPlan();
		if (planned.length === 0) return;
		submission.plan(planned.slice(0, -1));
	}

	function clear() {
		if (!plannableNow()) return;
		submission.plan([]);
	}

	return {
		plan,
		actions,
		canPlan,
		movesLeft,
		canExit,
		enterAt,
		stepTo,
		stepBy,
		exitAt,
		collect,
		collectsLeft,
		planEnd: planEndStore,
		undo,
		clear,
	};
}
