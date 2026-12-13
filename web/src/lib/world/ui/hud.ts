/**
 * Everything the HUD renders, as one derived store.
 *
 * The components that show this are deliberately logic-less: they take a
 * finished model and lay it out. All the deciding - which phase label to show,
 * whether committing is still possible, what a failure means - happens here, in
 * plain TypeScript that can be read and tested without a browser.
 *
 * Ported from the template's `placement/ui/hud.ts`, and the differences are all
 * the same difference: what is at stake here is an AVATAR the contract holds,
 * not a token reserve bonded per cycle. So there is no cost and no reserve
 * line, the setup gate ends in "deposit" rather than "stake", and a missed
 * reveal is reported as something that BLOCKS play rather than as a forfeit,
 * because settling one takes nothing more than the miss (`_forfeit` in
 * `UsingGameInternal`).
 */
import {derived, readable, type Readable} from 'svelte/store';
import type {Context} from '#lib/context/types.js';
import type {SubmissionState} from '#lib/game/core/submission.js';

import type {Action} from '../commit-reveal';
import {isAtRisk, type DepositedState} from '../deposited';
import {blocksCommitting, type MissedRevealState} from '../missed-reveal';
import type {RecoveryState} from '#lib/game/core/recovery.js';
import type {CycleAdvanceState} from '#lib/game/core/advance.js';
import type {AutoRecoveryState} from '../recover-submission';
import {SignerOutOfFundsError} from '../errors';
import type {CyclePhase, SetupAction, SetupNeeded} from '#lib/world/context.js';
import type {RevealOutcome} from '../reveal-outcome';
import {causeOfDeath, explainDeath, type DeathCause} from '../death';
import {opensAWallet, type AcquisitionState} from '#lib/game/acquire/index.js';
import {purchaseValue} from 'reveal-or-die-contracts';
import {formatBalance} from '#lib/core/utils/format/balance.js';
import {tableStopsPlay, type WorldTableState} from '../table';

/** One avatar the player could switch to. */
export type AvatarChoice = {
	avatarID: bigint;
	/** Short enough to fit on a button: an avatar id is an address plus 96 bits. */
	label: string;
	inGame: boolean;
	life: number;
	active: boolean;
};

export type HudModel = {
	phaseLabel: string;
	/**
	 * The four parts of a cycle, not two.
	 *
	 * The old model folded the commit lock and the reveal into one "wait",
	 * which was fine to play on and useless to debug against, and had no word
	 * at all for the catch-up at the boundary. See `CyclePhase` in
	 * `#lib/world/context.js` for the reasoning.
	 */
	phase: CyclePhase;
	/**
	 * ONE countdown, and it answers the only question a player has about the
	 * parts they cannot act in: how long until they can play again.
	 *
	 * During the wait it spans the commit lock AND the reveal as a single
	 * countdown to the window opening, rather than restarting at each step - a
	 * player does not care which half of the wait they are in. During the
	 * catch-up it shows the play window it is holding up, so "when can I move"
	 * keeps ticking and only the label changes when the data lands.
	 */
	secondsLeft: number;
	/** How far through the countdown, 0..1, for a progress dial. */
	progress: number;
	cycleNumber: number;
	/**
	 * Set when this build has NO LOCAL SIGNER, so every move has to be signed in
	 * the wallet. Said once, up front, rather than discovered one prompt at a
	 * time.
	 */
	walletSigningNotice?: string;
	/**
	 * Set while the player cannot take a turn yet. The HUD shows THIS instead of
	 * the planning controls: offering "plan your moves" to someone with no avatar
	 * invites them to lay out a whole turn that cannot be committed, and the
	 * failure only arrives when the cycle is already closing.
	 */
	setup?: {
		headline: string;
		detail: string;
		action?: SetupAction;
		/** The words on the button, which for a purchase carry the price. */
		actionLabel?: string;
		/** The purchase is in flight, so the button says so and does nothing. */
		busy?: boolean;
		/**
		 * What it is doing, while it is busy.
		 *
		 * The step matters to the player because they are different KINDS of wait:
		 * a signature they have to answer, a transaction they have paid for and
		 * are waiting on, and a third one being sent on their behalf that they
		 * were never prompted for. One spinner reading "Buying..." across all
		 * three makes the last look like a hang.
		 */
		busyLabel?: string;
		/** Set when the last attempt failed, in words the player can act on. */
		error?: string;
	};

	/** Which avatar this client is playing, and which others it could play. */
	avatarLabel?: string;
	/**
	 * The avatar line under the phase, finished.
	 *
	 * One string rather than parts, because what it says CHANGES with the
	 * situation rather than only filling in a number: an avatar out of the world
	 * has no move allowance to report, and a component assembling this from
	 * pieces would be the one deciding that.
	 */
	avatarLine?: string;
	avatarChoices: readonly AvatarChoice[];
	/** In the world already, so a click is a step rather than a spawn. */
	inWorld: boolean;
	/**
	 * One of this account's avatars has been killed and is still standing in the
	 * world.
	 *
	 * NOT "the active avatar died", which is what the pre-port UI asked. It cannot
	 * be: `chooseActiveAvatar` refuses a dead avatar, so by the time the death is
	 * readable the active one has already moved on and the question answers itself
	 * negatively forever. Asked about the ACCOUNT instead, which is the fact that
	 * is actually true and stays true for good: a dead avatar cannot be withdrawn.
	 *
	 * Read from the account's own avatars rather than off the board, which is
	 * camera-scoped: a player who panned away would not be told.
	 */
	/**
	 * Carries the ID and the death cycle, not just the label, because the
	 * acknowledgement of a death is recorded per DEATH: `lastCycleNumber` only
	 * advances on reveals, so the avatar being re-bought and dying again is a
	 * strictly later cycle, which is what lets one stored acknowledgement settle
	 * an old death while still letting a new one through. See
	 * `ui/death-ack.ts`.
	 */
	died?: {
		label: string;
		avatarID: bigint;
		deathCycleNumber: number;
		/**
		 * WHY it died, and the sentence for it.
		 *
		 * A notice that only says "your avatar died" leaves the player to guess
		 * whether they were killed, cheated, or hit a bug - and the answer here is
		 * none of those: they stopped playing, which this game treats as forfeiting
		 * the thing at stake. Nothing on chain records a cause (`life` is computed,
		 * and there is no event), so the client assembles it; see `world/death.ts`,
		 * including what a second cause of death would need before it could be told
		 * from this one.
		 */
		cause: DeathCause;
		explanation: string;
	};

	/** How many actions are planned, and how many moves the turn has left. */
	plannedCount: number;
	movesLeft: number;
	/**
	 * Whether the turn can end by leaving the world, which it can only do from
	 * the exit tile.
	 *
	 * `planning.canExit`, passed through rather than re-derived: the button that
	 * offers leaving and the call that does it must not be able to disagree.
	 */
	canLeave: boolean;
	/** What a click will do right now, in one line. */
	instruction: string;

	submissionLabel: string;
	submissionTone: 'idle' | 'busy' | 'good' | 'bad';
	canCommit: boolean;
	/**
	 * Whether "Stay put" is offered: an empty turn, committed now (see
	 * {@link canStayPut}).
	 */
	canStayPut: boolean;
	canReveal: boolean;
	canClear: boolean;
	/**
	 * Set when the move failed because the key that signs moves has no gas.
	 * The one failure the player can fix, so it is named and given a button
	 * rather than left as a transaction error.
	 */
	outOfGas?: {detail: string};
	/**
	 * Set when this client could not push the cycle on for a reason a top-up
	 * does not fix. It retries by itself; this says why the board is still.
	 */
	advanceFailed?: {detail: string};

	/**
	 * Set when an unrevealed commitment is blocking play, with what has to be
	 * done about it.
	 */
	/**
	 * Set when the chain holds a turn for the cycle in progress that this
	 * browser has lost, AND the app could not work it out for itself.
	 *
	 * Deliberately absent while the search is still running: asking a player to
	 * re-enter a turn the app is a quarter of a second from finding is worse
	 * than either doing it silently or asking outright.
	 */
	recovery?: {
		headline: string;
		detail: string;
		busy: boolean;
		/** Whether there is a turn planned on the board to offer. */
		canRecover: boolean;
	};

	missedReveal?: {
		headline: string;
		detail: string;
		busy: boolean;
		canAcknowledge: boolean;
	};
};

/** An avatar id is an address shifted left 96 bits; show the tail of it. */
export function avatarLabel(avatarID: bigint): string {
	return `#${(avatarID & 0xffffffffn).toString(16).padStart(8, '0')}`;
}

export function describeSubmission(
	state: SubmissionState<Action>,
	/**
	 * What the submission is ABOUT, which the submission itself cannot know.
	 *
	 * A turn belonging to an avatar that is not in the world is a turn about
	 * appearing, and the reveal that ends one is not "your avatar has moved".
	 * Both facts live outside the framework's submission, so they arrive here
	 * than being guessed at from the step.
	 */
	about: {inWorld: boolean; outcome?: RevealOutcome},
): {
	label: string;
	tone: HudModel['submissionTone'];
} {
	switch (state.step) {
		case 'Idle':
			return about.inWorld
				? {label: 'Nothing planned', tone: 'idle'}
				: // NOT "nothing planned", which is true and useless: what the player
					// needs to know is that there is nothing of theirs on the board yet,
					// and the instruction line under this says how to fix it.
					{label: 'Your avatar is not in the world', tone: 'idle'};
		case 'Planning':
			return {
				label: about.inWorld
					? 'Planned, not yet committed'
					: 'Where to appear, planned but not yet committed',
				tone: 'idle',
			};
		case 'Committing':
			return {label: 'Sending commitment...', tone: 'busy'};
		case 'Committed':
			return {label: 'Committed. Reveal is owed this cycle.', tone: 'busy'};
		case 'Revealing':
			return {label: 'Revealing...', tone: 'busy'};
		case 'Revealed':
			// WHAT THE TURN ACTUALLY DID. It said "your avatar has moved" after
			// every reveal, including the empty ones the submission commits by itself
			// keep an idle avatar alive, so a player standing still was told they
			// had moved once a cycle forever - and one who left the world was told
			// the same thing about an avatar that is no longer on the board.
			//
			// It describes what was REVEALED rather than what the chain accepted, so
			// "moved" is the player's intent: a step into a wall is refused, and the
			// only place that shows is the `ActionsResolved` log, which carries the
			// accepted prefix and which nothing here reads yet. See
			// ../reveal-outcome.ts.
			switch (about.outcome) {
				case 'entered':
					return {
						label: 'Revealed. Your avatar is in the world.',
						tone: 'good',
					};
				case 'left':
					return {
						label: 'Revealed. Your avatar left the world.',
						tone: 'good',
					};
				case 'stayed':
					return {
						label: 'Revealed. Your avatar stayed where it was.',
						tone: 'good',
					};
				case 'moved':
					return {label: 'Revealed. Your avatar has moved.', tone: 'good'};
				default:
					// A reveal nothing here watched happen, which is what a page opened
					// after the fact sees. Saying only that it landed beats guessing.
					return {label: 'Revealed. Your turn is on chain.', tone: 'good'};
			}
		case 'Missed':
			return {
				// NOT "the bond is forfeit", which is what the template says here.
				// This game bonds nothing per cycle, so claiming a loss would be a
				// lie; what it actually costs is the turn AND the next one, until the
				// commitment is acknowledged. That is the part worth stating.
				label: `Missed the reveal for cycle ${state.cycleNumber}. Those moves are lost, and the next turn is blocked until you acknowledge it.`,
				tone: 'bad',
			};
		case 'Error':
			// The type, not upstream's classifier: by the time an error reaches the
			// submission it has been through `send()` in ../commit-reveal, which is
			// where
			// the node's wording is read. Asking again here would re-derive an
			// answer the app already committed to, and could disagree with it.
			if (state.error instanceof SignerOutOfFundsError) {
				return {
					// NOT `INSUFFICIENT_FUNDS_SUMMARY`, though the barrel exports it and
					// it says the same thing about the same failure. Upstream's sentence
					// is "this account does not have enough funds", which is exactly
					// right for a transaction the player initiated from their wallet and
					// wrong here: the account is a signer they were never told about, so
					// "this account" reads as their wallet, which is probably funded.
					// Upstream names the failure; the game names whose it is.
					label:
						state.during === 'commit'
							? 'Your moves could not be sent: no gas left to play with.'
							: 'Your reveal could not be sent: no gas left to play with.',
					tone: 'bad',
				};
			}
			return {
				label:
					state.during === 'commit'
						? `Commit failed: ${state.message}`
						: `Reveal failed: ${state.message}. Retry before the phase ends.`,
				tone: 'bad',
			};
	}
}

/**
 * What to tell the player about a commitment they never revealed.
 *
 * Phrased as a blockage rather than a loss, which is the honest reading of this
 * contract: settling a missed reveal forfeits nothing beyond the miss itself
 * (`_forfeit` in `UsingGameInternal`), so the only consequence is that a new
 * commitment is rejected with `PreviousCommitmentNotRevealed` until it is
 * settled. If missing a reveal is made to kill, this sentence is where it gets
 * said.
 */
/**
 * What to tell a player whose browser has lost a turn the chain still holds.
 *
 * Three sentences, and which one is right depends on why the search did not
 * answer - not on the search having failed, which is the reading to avoid. An
 * ENTRY was never searchable at all; an exhausted search says the commitment is
 * not a turn from where this avatar stands, which usually means it belongs to a
 * different avatar; giving up says the map was more open than the budget.
 *
 * It never says the avatar is lost. It is not, yet - a reveal is still owed and
 * can still be made - and that is the whole reason for showing anything.
 */
export function describeRecovery(
	recovery: RecoveryState,
	auto: AutoRecoveryState,
	plannedCount: number,
): HudModel['recovery'] {
	if (recovery.step === 'Idle') return undefined;
	// Working on it. Say nothing yet: see the note on the field.
	if (auto.step === 'Searching') return undefined;
	if (auto.step === 'Idle' && recovery.step === 'Found') return undefined;

	const headline = `This browser has lost the moves you committed for cycle ${recovery.cycleNumber}.`;
	if (recovery.step === 'Checking') {
		return {headline, detail: 'Checking...', busy: true, canRecover: false};
	}

	const detail =
		recovery.step === 'Refused'
			? 'Those are not the moves that were committed. Try again: nothing is spent, and the reveal can still be made until this cycle ends.'
			: recovery.step === 'Failed'
				? // NOT a wrong turn. The app could not ask, which is a different
					// thing with a different remedy - press again.
					`Those moves could not be checked: ${recovery.message}. Nothing is lost yet - try again.`
				: auto.step === 'AskThePlayer' && auto.reason === 'not-searchable'
					? 'Your avatar was entering the world, and where it was going to appear is not something this browser can work out. Point at the cell you chose and recover the turn.'
					: 'The commitment is still on chain and can still be revealed, but only this cycle. Re-enter the same moves and recover the turn.';

	return {headline, detail, busy: false, canRecover: plannedCount > 0};
}

export function describeMissedReveal(
	state: MissedRevealState,
): HudModel['missedReveal'] {
	if (state.step === 'Clear' || state.step === 'Unknown') return undefined;

	const headline = `You never revealed your moves for cycle ${state.cycleNumber}.`;

	if (state.step === 'Acknowledging') {
		return {
			headline,
			detail: 'Acknowledging...',
			busy: true,
			canAcknowledge: false,
		};
	}
	if (state.step === 'Failed') {
		return {
			headline,
			// The commitment is exactly where it was, so this is still a blockage
			// and the button still has something to do.
			detail: 'That could not be acknowledged. Try again.',
			busy: false,
			canAcknowledge: true,
		};
	}
	return {
		headline,
		detail:
			'Those moves are gone, and the contract will refuse every new commitment until the old one is cleared.',
		busy: false,
		canAcknowledge: true,
	};
}

/**
 * What the purchase is doing right now, in the player's terms.
 *
 * Four waits that feel different: one they must answer, one they have paid for,
 * one sent on their behalf without a prompt, and one this browser is not running
 * at all.
 *
 * The WORDS are this game's, which is why they stayed here when the rail moved
 * upstream: the rail exports the state, and "your avatar" is one game's name for
 * what another calls a stake or a pass. Parameterising the nouns would produce a
 * sentence that fits nobody well.
 */
export function purchaseBusyLabel(state: AcquisitionState): string | undefined {
	switch (state.step) {
		case 'Authorising':
			// ONLY THE ROUTE THAT ACTUALLY OPENS A WALLET is told to look at one.
			// This used to say so unconditionally, with a comment claiming a hosted
			// account never got here; it does get here, its credential is simply
			// handed back without a prompt, and it was being sent to a window that
			// was never going to open.
			return opensAWallet(state.authorisation)
				? 'Confirm in your wallet to authorise this browser...'
				: 'Authorising this browser...';
		case 'Acquiring':
			return 'Buying your avatar...';
		case 'ChoosingPayer':
			return 'Choose how to pay...';
		case 'Consent':
			return 'Confirm to continue...';
		case 'Funding':
			// The faucet route: this browser's key pays, once the faucet funds it.
			return state.claiming
				? 'Waiting for the faucet...'
				: 'Get test funds to continue...';
		case 'Registering':
			// No prompt for this one: the signer sends it itself, out of the stipend
			// the purchase just gave it. Unexplained it looks like a hang after the
			// money has already gone.
			return 'Setting up your play key...';
		case 'Pending':
			// A FOURTH kind of wait, and the one that needs saying most: this browser
			// is not doing anything, and the player has no memory of starting it in
			// this tab, because they reloaded. What they must not be told is "buy an
			// avatar", which is what they were told before this existed - and they
			// would have, for a second time, with their own money.
			return state.landed
				? 'Your avatar has been bought. Getting it onto the board...'
				: 'Finishing a purchase you already paid for...';
		default:
			return undefined;
	}
}

/** What the player has to do before they can take a turn. */
export function describeSetup(
	setup: SetupNeeded | undefined,
	options?: {
		priceLabel?: string;
		busyLabel?: string;
		/**
		 * At an ETH-mode table a seat is joined for the stake, not bought
		 * (stratagems' plan, step R1b): the same acquisition rail, so the same
		 * action, and the total (the stake and the key's stipend) on the button.
		 */
		join?: {totalLabel: string};
	},
): HudModel['setup'] {
	if (!setup) return undefined;
	if (setup.step === 'deposit' && options?.join) {
		return {
			headline: 'Take a seat at this table',
			detail:
				'At this table a seat is paid in ETH: the stake is what you risk, and your character is your own, drawn from your address. Survive to take it back with your share of the dead.',
			action: 'buy',
			actionLabel: `Join for ${options.join.totalLabel}`,
			busyLabel: options.busyLabel,
		};
	}
	switch (setup.step) {
		case 'sign-in':
			return {
				headline: 'Sign in to play',
				detail:
					'Signing in gives the game a key of its own, so your moves are sent without a wallet prompt every turn.',
			};
		case 'authorise':
			return {
				headline: 'Let this browser play for you',
				// Says what it does AND what it does not do, because "authorise" is
				// the word every drainer uses. What is granted is narrow and the
				// contract enforces it: the key can commit and reveal for avatars this
				// account owns, and it cannot withdraw them.
				detail:
					'Your moves are signed here by a key this browser made, so no turn needs a wallet prompt. Authorising lets it play as you and pays it some gas. It can never withdraw your avatars, and you can take the permission back at any time.',
				action: 'authorise',
			};
		case 'deposit':
			return {
				headline: 'Get an avatar and start playing',
				// Says where the avatar GOES, because "buy" suggests it lands in the
				// player's wallet and it does not: `AvatarsSale.purchase` mints it
				// straight into the Game, which is what having something at stake
				// means here. Somebody expecting to see an NFT appear in their wallet
				// should be told beforehand rather than go looking.
				// Says what the ONE transaction covers, because the player is about to
				// approve something that does three things: it buys the avatar into
				// the game's custody, it sends this browser's key enough gas to play
				// with, and it is what lets that key be authorised without a second
				// transaction. Saying only "buy" would make the wallet prompt look
				// bigger than the price.
				detail:
					'One transaction sets you up: it puts an avatar straight into the game, ready to move, and funds the key this browser plays with. The avatar will not appear in your wallet, and you can withdraw it whenever it is not in the world.',
				action: 'buy',
				actionLabel: options?.priceLabel
					? `Buy an avatar for ${options.priceLabel}`
					: 'Buy an avatar',
				busyLabel: options?.busyLabel,
			};
	}
}

/** What to tell the player while the play window is closed. */
export function instructionOutsidePlay(phase: CyclePhase): string {
	switch (phase) {
		case 'commit':
			return 'This cycle is closed and its moves are being committed. Nothing can be planned until the next window opens.';
		case 'reveal':
			return 'Moves are being revealed. Nothing can be planned until the next window opens - where your avatar ends up is exactly what is being decided right now.';
		case 'catching-up':
			return 'Bringing the board up to date after the reveal. Nothing can be planned until it is.';
		case 'play':
			return '';
	}
}

/** The clock's one line for each part of the cycle. */
export function phaseLabelOf(phase: CyclePhase): string {
	switch (phase) {
		case 'play':
			return 'Your move window';
		case 'commit':
			return 'Committing this turn';
		case 'reveal':
			return 'Revealing moves';
		case 'catching-up':
			return 'Catching up on last cycle';
	}
}

/**
 * WHETHER THE PERSON MAY STAY PUT THIS CYCLE: commit an empty turn now, with
 * nothing planned (stratagems' plan, step P1).
 *
 * An avatar in the world goes on living only by acting each cycle, so the
 * submission commits an empty turn for it by itself (`commitWhenIdle`) when
 * the commit phase is about to close. That needs a clock. Under the MANUAL
 * cycle (the offline world, and a table in it) there is none: a phase closes
 * only once everyone has acted, the automatic empty turn never comes, and a
 * person who wanted to stand still had no way to act at all, so the cycle
 * waited for them for ever. "Commit now" needs a plan, which standing still
 * is not.
 *
 * So the HUD offers the empty turn as a press, on every policy (under a clock
 * it also lets a table advance early instead of waiting out the phase), on
 * exactly the terms the submission takes it: an avatar at risk (in the world
 * and alive), nothing pending for this cycle, a table that still plays, the
 * commit phase open, no unrevealed commitment in the way, the account's data
 * loaded. A Planning submission commits its plan instead ("Commit now").
 */
export function canStayPut(params: {
	submission: SubmissionState<Action>;
	currentCycleNumber: number;
	atRisk: boolean;
	tableStopsPlay: boolean;
	blocked: boolean;
	playable: boolean;
	ready: boolean;
}): boolean {
	const {submission} = params;
	const nothingPending =
		submission.step === 'Idle' ||
		((submission.step === 'Revealed' || submission.step === 'Missed') &&
			submission.cycleNumber < params.currentCycleNumber);
	return (
		nothingPending &&
		params.atRisk &&
		!params.tableStopsPlay &&
		!params.blocked &&
		params.playable &&
		params.ready
	);
}

/**
 * The instruction while the account's data loads: the submission takes no plan
 * until it has (`SubmissionStore.ready`, stratagems' port plan, step H1b).
 */
export const LOADING_ACCOUNT =
	"Loading your account's data: a move clicked now is not planned. A moment.";

export function createHud(context: Context): Readable<HudModel> {
	const {game} = context;

	return derived(
		[
			game.phase,
			game.twoPhase,
			game.submission,
			game.planning.movesLeft,
			game.planning.plan,
			game.planning.canExit,
			game.deposited,
			game.activeIdentity,
			game.currentPosition,
			game.cycleInfo,
			game.missedReveal,
			game.setup,
			game.purchase,
			game.revealOutcome,
			game.recovery,
			game.autoRecovery,
			game.cycleAdvance,
			game.submission.ready,
			game.worldTable ??
				readable<WorldTableState>({step: 'Unloaded'} as WorldTableState),
		],
		([
			$phase,
			$two,
			$submission,
			$movesLeft,
			$plan,
			$canExit,
			$deposited,
			$avatarID,
			$position,
			$cycle,
			$missedReveal,
			$setup,
			$purchase,
			$revealOutcome,
			$recovery,
			$autoRecovery,
			$advance,
			$ready,
			$table,
		]): HudModel => {
			const table = $table as WorldTableState;
			const atTable = game.worldTable !== undefined;
			const symbol = context.deployments.get().chain.nativeCurrency.symbol;
			const deposited = $deposited as DepositedState;
			const advance = $advance as CycleAdvanceState;
			const advanceOutOfGas =
				advance.step === 'Failed' &&
				advance.error instanceof SignerOutOfFundsError;
			const blocked = blocksCommitting($missedReveal as MissedRevealState);

			const phase = $phase as CyclePhase;
			const playable = phase === 'play';

			// `twoPhase` on a manually advanced chain has no clock, only a phase.
			const timed = $two as {
				phase?: string;
				timeLeft?: number;
				duration?: number;
			};
			const timeLeft = 'timeLeft' in timed ? timed.timeLeft! : 0;
			const duration = 'duration' in timed ? timed.duration! : 0;

			const purchase = $purchase as AcquisitionState;
			const needsSetup = describeSetup($setup as SetupNeeded | undefined, {
				busyLabel: purchaseBusyLabel(purchase),
				// THE TOTAL, not the price. The wallet is about to ask for
				// `price + stipend`, and the two differ by four orders of magnitude
				// here: the button read "Buy an avatar for >0 ETH" (the price rounds
				// to nothing) while MetaMask asked for 0.51. A button that
				// understates what is about to be charged is worse than one with no
				// number on it.
				priceLabel: `${formatBalance(
					purchaseValue({
						price: game.config.sale.price,
						stake: game.config.sale.stake,
						stipend: game.config.sale.stipend,
					}),
				)} ${symbol}`,
				...(table.step === 'Loaded' && table.table.mode === 'eth'
					? {
							join: {
								totalLabel: `${formatBalance(
									table.table.stake + game.config.sale.stipend,
								)} ${symbol}`,
							},
						}
					: {}),
			});
			if (needsSetup?.action === 'buy') {
				needsSetup.busy = purchaseBusyLabel(purchase) !== undefined;
				needsSetup.error =
					purchase.step === 'Error' ? purchase.message : undefined;
			}

			const avatars =
				deposited.step === 'Loaded' ? deposited.avatars : ([] as const);
			const inWorld = $position !== undefined;
			// `lastCycleNumber` is when the avatar last acted, so a kill in the cycle
			// just resolved only becomes readable once the next one has begun.
			const casualty = avatars.find(
				(a) =>
					a.life === 0 &&
					a.inGame &&
					$cycle.currentCycleNumber >= Number(a.lastCycleNumber) + 1,
			);
			// EVERY ACTION, Collects included: a Collect names a body, so it is not
			// on the plan's path (`$plan.planned`), and a turn that only collects
			// (the common case since a body appears the cycle after its death,
			// stratagems' plan, step R2) is still a turn to commit.
			const plannedCount =
				'actions' in $submission
					? ($submission as {actions: readonly unknown[]}).actions.length
					: $plan.planned.length;
			const canLeave = $canExit as boolean;
			const submission = describeSubmission($submission, {
				inWorld,
				outcome: $revealOutcome as RevealOutcome | undefined,
			});

			// ONE LABEL PER PART OF THE CYCLE, which is the point of the four-phase
			// model: the old single "Resolving the round" covered a lock, a reveal
			// and a catch-up, and told a debugging player nothing about which.
			//
			// Never invite a move the player cannot make: while they are still
			// being set up the clock is just a clock, and during the catch-up the
			// board is not the board yet. "Make your move" is also wrong for an
			// avatar that is not in the world: it has no move to make, and the only
			// thing it can do this cycle is choose where to appear.
			const phaseLabel = needsSetup
				? phase === 'play'
					? 'Cycle in progress'
					: phaseLabelOf(phase)
				: playable
					? inWorld
						? 'Make your move'
						: 'Choose where to appear'
					: phaseLabelOf(phase);

			return {
				phaseLabel,
				phase,
				secondsLeft: Math.max(0, Math.ceil(timeLeft)),
				progress:
					duration > 0 ? Math.min(1, Math.max(0, 1 - timeLeft / duration)) : 0,
				cycleNumber: $cycle.currentCycleNumber,
				setup: needsSetup,
				// `hasLocalSigner` is `TARGET_STEP === 'SignedIn'`, and NOTHING ELSE.
				// It is not about hosted sign-in: a wallet-only sign-in has no host
				// and still derives a signer, so testing the host would get it wrong.
				// See core/connection/mode.ts, where the predicate is defined.
				walletSigningNotice: context.hasLocalSigner
					? undefined
					: "This build does not sign in, so there is no local signing key and every commit and reveal needs a wallet signature. Set TARGET_STEP to 'SignedIn' in core/connection/mode.ts to play with one.",

				avatarLabel:
					$avatarID === undefined ? undefined : avatarLabel($avatarID),
				// A MOVE ALLOWANCE MEANS NOTHING OUT OF THE WORLD. "3 moves left" was
				// shown to an avatar that cannot take a step at all, next to a clock
				// inviting it to move; entering is the whole turn, and the allowance
				// only starts mattering once it is standing somewhere.
				avatarLine:
					$avatarID === undefined
						? undefined
						: inWorld
							? `Avatar ${avatarLabel($avatarID)} \u00b7 ${$movesLeft} move${
									$movesLeft === 1 ? '' : 's'
								} left`
							: `Avatar ${avatarLabel($avatarID)} \u00b7 not in the world`,
				avatarChoices: avatars.map((a) => ({
					avatarID: a.avatarID,
					label: avatarLabel(a.avatarID),
					inGame: a.inGame,
					life: a.life,
					active: a.avatarID === $avatarID,
				})),
				inWorld,
				died:
					casualty &&
					(() => {
						const {avatarID, lastCycleNumber} = casualty;
						const cause = causeOfDeath(game.config);
						return {
							label: avatarLabel(avatarID),
							avatarID,
							deathCycleNumber: Number(lastCycleNumber),
							cause,
							explanation: explainDeath(cause),
						};
					})(),

				plannedCount,
				movesLeft: $movesLeft,
				canLeave,
				// Nothing can be planned outside the play window any more, and the
				// instruction says why rather than letting the clicks look broken.
				// During the reveal the avatar's next position is exactly the thing
				// being decided, and during the catch-up the board has not caught
				// up with the cycle that just resolved: a plan built from either is
				// built from a guess.
				instruction: needsSetup
					? ''
					: phase !== 'play'
						? instructionOutsidePlay(phase)
						: !$ready
							? // After an account switch (a hotseat handover's included),
								// until the new account's data has loaded the submission
								// drops every plan: said, so a click does not look broken.
								LOADING_ACCOUNT
							: !inWorld
								? 'Click anywhere to choose where to appear. Entering is the whole turn, so nothing can follow it.'
								: canLeave
									? // Standing on the way out. Said here because the button that
										// does it is enabled for the first time at this exact moment,
										// and nothing else on screen marks the difference.
										'Your turn ends on the exit tile, so you can leave the world from here. Or keep stepping: a click, the arrow keys, or the pad.'
									: // Says the arrow keys exist, because nothing else on screen
										// does: the d-pad shows what can be pressed but not what can be
										// typed, and a player who never discovers the keyboard plays a
										// slower game than the one that was built. And says where the
										// way out is, because leaving is the one action with no cell to
										// click on and the exit tile is otherwise just scenery.
										`Click a neighbouring cell to step onto it, or use the arrow keys. Only a legal step is accepted: the contract stops processing at the first move it refuses, which would silently drop the rest of your turn. ${
											atTable
												? 'There is no exit at a table: survive to the end.'
												: 'To leave the world, walk onto the exit tile.'
										}`,

				submissionLabel: submission.label,
				submissionTone: submission.tone,
				missedReveal: describeMissedReveal($missedReveal as MissedRevealState),
				recovery: describeRecovery(
					$recovery as RecoveryState,
					$autoRecovery as AutoRecoveryState,
					plannedCount,
				),
				// Committing early is allowed the whole time the phase is open; the
				// submission commits by itself if the player leaves it too late. An
				// unrevealed commitment blocks it entirely: the contract would reject
				// it, so offering the button would only spend gas to be told no.
				// A failed commit can be tried again while the phase is open: the
				// plan is still here and nothing was spent.
				canCommit:
					!blocked &&
					($submission.step === 'Planning' ||
						($submission.step === 'Error' &&
							$submission.during === 'commit')) &&
					plannedCount > 0 &&
					playable,
				canStayPut: canStayPut({
					submission: $submission as SubmissionState<Action>,
					currentCycleNumber: $cycle.currentCycleNumber,
					atRisk: isAtRisk(deposited, $avatarID as bigint | undefined),
					tableStopsPlay: tableStopsPlay(table),
					blocked,
					playable,
					ready: $ready === true,
				}),
				// Offered as a fallback only. The submission reveals on its own, because
				// missed reveal loses the turn and blocks the next one, and the
				// window can be seconds long.
				canReveal:
					$submission.step === 'Error' && $submission.during === 'reveal',
				canClear: $submission.step === 'Planning' && plannedCount > 0,
				// Two things spend the play key: the player's own move, and (under a
				// manual cycle) pushing the cycle on. Either can run it dry, and the
				// remedy is the same top-up, so they share the notice; the wording
				// says which one stopped. A move's failure wins, being the player's.
				outOfGas:
					$submission.step === 'Error' &&
					$submission.error instanceof SignerOutOfFundsError
						? {
								detail:
									'Moves are signed by a key held for you, and it has run out of gas. Top it up and this turn carries on by itself.',
							}
						: advanceOutOfGas
							? {
									detail:
										'The cycle is moved on by a key held for you, and it has run out of gas, so nothing can happen until it has more. Top it up and the cycle carries on by itself.',
								}
							: undefined,
				advanceFailed:
					advance.step === 'Failed' && !advanceOutOfGas
						? {
								detail: `The cycle could not be moved on, and this client will keep trying: ${advance.message}`,
							}
						: undefined,
			};
		},
	);
}
