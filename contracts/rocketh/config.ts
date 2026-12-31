// ----------------------------------------------------------------------------
// Typed Config
// ----------------------------------------------------------------------------
import type {
	EnhancedEnvironment,
	UnknownDeployments,
	UserConfig,
} from 'rocketh/types';

import {parseEther} from 'viem';
import {COMMIT_GAS, REVEAL_GAS} from '../js/gas.js';

/**
 * How the cycle advances, as the contract's enum numbers them.
 *
 * A SHARED CONSTANT rather than a literal at each entry, because these numbers
 * cross three boundaries and are checked at none of them: the Solidity enum
 * ({UsingGameTypes-CyclePolicy}), this config, and the client's own
 * `['timed', 'manual', 'hybrid']` in `web/src/lib/game/core/cycle.ts`, which
 * indexes whatever the deployment's linked data declares. A `1n` typed here
 * would be a fourth place to get the order wrong.
 *
 * WHY IT IS DECLARED AT ALL, since until now it was inferred from the two
 * durations: that inference stood for two unrelated things, and asking for a
 * cycle pushed by hand silently also asked for a game with no commit phase.
 * The contract now refuses a configuration whose durations disagree with its
 * declared policy, so the two cannot drift apart again.
 */
export const CYCLE_POLICY = {
	Timed: 0,
	Manual: 1,
	/**
	 * The clock, brought forward when everyone has acted. The commit-reveal
	 * base's third policy, which this game has on the base for free; the
	 * tables play by it (`data.Table` below), the world does not.
	 */
	TimedWithEarlyAdvance: 2,
} as const;

/**
 * WHAT EVERY AVATAR CARRIES (step R1a), and what every seat at a table risks
 * (stratagems' plan, step R1b, R1b-4): one constant, so the sale's `stake` and
 * the tables' `stake` cannot drift apart. A deposit at a table is refused
 * unless the avatar carries exactly the table's stake.
 */
export const AVATAR_STAKE = parseEther('0.0001');

/**
 * The world's own game, on every chain but the offline world's (below).
 */
const GAME_DEFAULT = {
	commitPhaseDuration: 30n,
	revealPhaseDuration: 10n,
	cyclePolicy: CYCLE_POLICY.Timed,
	numMoves: 10n,
	numMissesAllowed: 3n,
	// The longest turn that can resolve, in one reveal: every move,
	// its collects (MAX_COLLECTS, 3), then an exit. The contract
	// refuses less.
	actionsPerReveal: 14n,
} as const;

/**
 * Every table's rules, on every chain but the offline world's (below).
 */
const TABLE_DEFAULT = {
	commitPhaseDuration: 30n,
	revealPhaseDuration: 10n,
	cyclePolicy: CYCLE_POLICY.TimedWithEarlyAdvance,
	numMoves: 10n,
	numMissesAllowed: 1n,
	// as the world's: every move, its collects, then an exit (which a
	// table drops, but the reveal's bound is the world's code)
	actionsPerReveal: 14n,
	stake: AVATAR_STAKE,
} as const;

/**
 * WHAT THE OFFLINE WORLD CHANGES, and it is one decision rather than three:
 * the Manual cycle, whose durations the contract requires to be zero. A chain
 * in a tab has no clock between transactions, and a world (or a table in it)
 * is closed phase by phase by its members (`web/src/lib/world/offline.ts`, point 1).
 */
function offline<T extends object>(
	entry: T,
): Omit<T, 'cyclePolicy' | 'commitPhaseDuration' | 'revealPhaseDuration'> & {
	readonly cyclePolicy: typeof CYCLE_POLICY.Manual;
	readonly commitPhaseDuration: 0n;
	readonly revealPhaseDuration: 0n;
} {
	return {
		...entry,
		cyclePolicy: CYCLE_POLICY.Manual,
		commitPhaseDuration: 0n,
		revealPhaseDuration: 0n,
	};
}

// we define our config and export it as "config"
export const config = {
	// Chain properties are exported with the deployments and read by the web app
	// (see web/src/lib/context/config.ts).
	//
	// Adding `creditsGasMultiplier` here is what denominates the local signer's
	// gas balance as CREDITS - "12 credits" instead of "0.0012 ETH" - so a player
	// reads how many moves they can still make rather than a wei figure. It is
	// the gas ONE user action costs, so for this game it is the worst-case gas
	// of a commit plus a reveal, and `creditsPerTopUp` (optional, default 100)
	// is how many credits a top-up buys. Neither is defaulted: half a
	// configuration would produce a confident, wrong move count, so
	// web/src/lib/core/connection/credits.ts falls back to native currency
	// unless it knows what an action actually costs.
	//
	// A chain that makes a block only when a transaction waits for one (playnet)
	// says `blocksOnDemand: true`, with `averageBlockTimeMs` for how long that
	// takes: its last block may be minutes old, so the app then goes by the clock
	// and asks the node as of now (web/src/lib/core/connection/chain-clock.ts).
	chains: {
		// A LAN box (github:wighawag/ethereum-lan-node): its dev chain, which no
		// public chain list knows. A game's LAN package (ethereum-lan-node's
		// lib.mkRockethGame, the `lan` output a game adds to a flake) deploys
		// for it at build time, as the `lan` environment, and describes it in
		// the export even without this entry; it is here for the properties
		// below, which the export keeps.
		19216801: {
			info: {
				id: 19216801,
				name: 'LAN',
				nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18},
				rpcUrls: {default: {http: ['http://ethereum.local:8545']}},
				testnet: true,
			},
			properties: {
				// The box's genesis starts the base fee at 1 gwei
				// (`baseFeePerGas` 0x3b9aca00 in ethereum-lan-node's
				// nix/genesis.json), and on a quiet dev chain it only falls from
				// there, so 1 gwei is the worst it charges. WITHOUT IT the chain
				// falls back on `defaultChainProperties`, a thousandth of a gwei:
				// credits were priced a million times too cheap and a purchase's
				// stipend for the playing key came to almost nothing, so the key
				// could not even authorise itself (measured in reveal-or-die's
				// LAN rehearsal, 2026-11-04).
				expectedWorstGasPrice: parseEther('1', 'gwei'),
				creditsGasMultiplier: COMMIT_GAS + REVEAL_GAS,
				supportsSendRawTransactionSync: false,
			},
		},
		31337: {
			properties: {
				// The worst gas price this chain is expected to charge, in wei.
				// Pessimistic on purpose: it makes a credit count a floor the
				// player always gets, rather than one that drifts down with the
				// mempool while they sit still.
				expectedWorstGasPrice: parseEther('1', 'gwei'), // TODO use same value from hardhat config
				// One turn, as `COMMIT_GAS + REVEAL_GAS` (js/gas.ts). It was in the
				// comment at the top of `config` and not here, so the local chain
				// (and the offline world, which copies these properties) had no
				// credit price at all.
				creditsGasMultiplier: COMMIT_GAS + REVEAL_GAS,
				supportsSendRawTransactionSync: false,
			},
			tags: ['local', 'memory', 'testnet'],
		},
		// mega-eth testnet
		6342: {
			properties: {
				expectedWorstGasPrice: parseEther('0.003', 'gwei'),
				supportsSendRawTransactionSync: false,
			},
		},
		// somnia testnet
		50312: {
			properties: {
				expectedWorstGasPrice: parseEther('8', 'gwei'),
				supportsSendRawTransactionSync: false,
			},
		},
		// celo sepolia testnet
		11142220: {
			properties: {
				expectedWorstGasPrice: parseEther('25', 'gwei'),
				supportsSendRawTransactionSync: false,
			},
		},
		// rise testnet, where this game was deployed until 2026-09-26 (its
		// records were then deleted: see the rename commit). Keyed by id, NOT by the name
		// 'rise-testnet' it used to carry: rocketh 0.19 looks `chains` up by
		// number only, so a name key is accepted by the types and then silently
		// never matched at runtime.
		11155931: {
			properties: {
				supportsSendRawTransactionSync: true,
				expectedWorstGasPrice: parseEther('0.00001', 'gwei'),
			},
		},
		// cronos testnet
		338: {
			deterministicDeployment: {
				deployer: '0x40f46c02D01bf02c703F7ABD0d7923F3A956515C',
				factory: '0x2B8f8bFdE1fF66616E7279F6f7069AF8E00f76A8',
				funding: '50000000000000000',
				signedTx:
					'0xf9043e8085746a528800830186a08080b903e96080604052348015600f57600080fd5b506103ca8061001f6000396000f3fe6080604052600436106100295760003560e01c8063360d0fad1461002e5780639881d19514610077575b600080fd5b34801561003a57600080fd5b5061004e610049366004610228565b61008a565b60405173ffffffffffffffffffffffffffffffffffffffff909116815260200160405180910390f35b61004e61008536600461029c565b6100ee565b6040517fffffffffffffffffffffffffffffffffffffffff000000000000000000000000606084901b166020820152603481018290526000906054016040516020818303038152906040528051906020012091506100e78261014c565b9392505050565b6040517fffffffffffffffffffffffffffffffffffffffff0000000000000000000000003360601b166020820152603481018290526000906054016040516020818303038152906040528051906020012091506100e734848461015e565b600061015882306101ce565b92915050565b60006f67363d3d37363d34f03d5260086018f3600052816010806000f58061018e5763301164256000526004601cfd5b8060145261d69460005260016034536017601e20915060008085516020870188855af1823b026101c65763301164256000526004601cfd5b509392505050565b60006040518260005260ff600b53836020527f21c35dbe1b344a2488cf3321d6ce542f8e9f305544ff09e4993a62319a497c1f6040526055600b20601452806040525061d694600052600160345350506017601e20919050565b6000806040838503121561023b57600080fd5b823573ffffffffffffffffffffffffffffffffffffffff8116811461025f57600080fd5b946020939093013593505050565b7f4e487b7100000000000000000000000000000000000000000000000000000000600052604160045260246000fd5b600080604083850312156102af57600080fd5b823567ffffffffffffffff8111156102c657600080fd5b8301601f810185136102d757600080fd5b803567ffffffffffffffff8111156102f1576102f161026d565b6040517fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe0603f7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe0601f8501160116810181811067ffffffffffffffff8211171561035d5761035d61026d565b60405281815282820160200187101561037557600080fd5b816020840160208301376000602092820183015296940135945050505056fea264697066735822122059dcc5dc6453397d13ff28021e28472a80a45bbd97f3135f69bd2650773aeb0164736f6c634300081a00338202c7a01820182018201820182018201820182018201820182018201820182018201820a01820182018201820182018201820182018201820182018201820182018201820',
			},
		},
		900: {
			properties: {
				supportsSendRawTransactionSync: false,
				expectedWorstGasPrice: parseEther('10', 'gwei'),
			},
		},
	},
	defaultChainProperties: {
		// if not specified, fallback on:
		expectedWorstGasPrice: parseEther('0.000001', 'gwei'),
		supportsSendRawTransactionSync: false,
	},
	accounts: {
		deployer: {
			default: 0,
		},
		admin: {
			default: 0, // TODO give the admin its own account
		},
	},
	environments: {
		localhost: {
			chain: 31337,
			overrides: {
				autoMine: true,
			},
		},
		'rise-testnet': {
			chain: 11155931,
		},
	},
	data: {
		/**
		 * What one avatar costs: `price`, the sale's fee, plus `stake`, which
		 * the avatar carries (step R1a).
		 *
		 * In the chain's own currency, and checked EXACTLY by the sale, so it
		 * belongs on the sale's deployment and nowhere else. The price is
		 * deliberately not zero: a free purchase would never exercise the value
		 * split that lets one transaction pay for the avatar and fund the key
		 * that plays with it.
		 *
		 * The stem carries an `amount` here too, for the reserve its own game
		 * stakes. This game's stake is in the avatar itself, `stake` below: the
		 * game holds the avatar, and a body's stake is what its collectors share.
		 */
		sale: {
			default: {
				price: parseEther('0.00000001'),
				// What every avatar carries, paid with the price and held in the
				// avatar until whoever holds it burns it (step R1a). A body is
				// worth its stake to whoever collects it.
				stake: AVATAR_STAKE,
			},
		},
		/**
		 * Phase durations.
		 *
		 * The reveal phase is the one to be careful with, and it used to be 3-4
		 * seconds. That is not survivable: a client has to NOTICE the phase turned
		 * over (the chain-synced clock ticks once a second), estimate gas, sign,
		 * broadcast, and then be MINED, all inside the window - and the contract
		 * judges the attempt by the timestamp of the block it lands in, not by when
		 * it was sent. Measured against a local node, a reveal fired the instant the
		 * phase opened still landed about 5 seconds later and reverted with
		 * `InCommitmentPhase`, forfeiting the bond.
		 *
		 * A missed reveal costs the player their stake, so this cannot be tuned
		 * optimistically. Size the reveal phase to comfortably exceed one block time
		 * plus a client round trip; ten seconds is generous on a local chain and is
		 * the floor to think from on a real one.
		 */
		Game: {
			localhost: {
				commitPhaseDuration: 30n,
				revealPhaseDuration: 10n,
				cyclePolicy: CYCLE_POLICY.Timed,
				numMoves: 10n,
				numMissesAllowed: 3n,
				// The longest turn that can resolve, in one reveal: every move,
				// its collects (MAX_COLLECTS, 3), then an exit. The contract
				// refuses less.
				actionsPerReveal: 14n,
			},
			/**
			 * THE OLD RISE TESTNET DEPLOYMENT WAS NOT THIS. Its routes carried
			 * {commitPhaseDuration: 40, revealPhaseDuration: 4, numMoves: 10}; a
			 * 4-second reveal phase is below the floor argued for above. Its
			 * records were deleted on 2026-09-26 (it had seen one transaction, its
			 * own deploy, and it predated the epoch -> cycle rename of the ABI), so
			 * the next deploy here is a FRESH one, not an upgrade.
			 */
			'rise-testnet': {
				commitPhaseDuration: 30n,
				revealPhaseDuration: 10n,
				cyclePolicy: CYCLE_POLICY.Timed,
				numMoves: 10n,
				numMissesAllowed: 3n,
				// The longest turn that can resolve, in one reveal: every move,
				// its collects (MAX_COLLECTS, 3), then an exit. The contract
				// refuses less.
				actionsPerReveal: 14n,
			},
			default: GAME_DEFAULT,
			/**
			 * THE OFFLINE WORLD'S (`web/src/lib/world/offline.ts`, which reads this
			 * entry): the Manual cycle with both durations zero, everything else
			 * the default's. Here rather than in the web, so that a contract test
			 * deploying under the `offline` environment deploys exactly what the
			 * tab does (stratagems' plan, step OT3).
			 */
			offline: offline(GAME_DEFAULT),
		},
		/**
		 * TABLES (stratagems' plan, step R1b): games for a fixed set of seats,
		 * created by anyone through `GameTableFactory` (030_deploy_tables.ts).
		 * The stake, the moves and the misses are every table's, fixed per
		 * deployment. The clock is NOT: each table carries its own, chosen by
		 * its creator, and the three clock fields here are only the clock a
		 * client offers first (`defaultTableClock` in the factory's
		 * `linkedData`).
		 *
		 * The world's durations and moves, under the base's third policy (a table
		 * of two need not wait out every phase), and ONE missed cycle allowed: the
		 * second in a row kills (R-6). `stake` is what every seat risks, the
		 * avatar's own in avatar mode and the ETH paid at `join` in ETH mode.
		 */
		Table: {
			default: TABLE_DEFAULT,
			/**
			 * A TABLE IN THE OFFLINE WORLD runs the world's clock, for the world's
			 * reason (`web/src/lib/world/offline.ts`, point 1): the Manual cycle with both
			 * durations zero, every phase closed by its members. The stake, the
			 * moves and the one miss allowed are the default's (stratagems' plan,
			 * step OT3, OT3-1).
			 */
			offline: offline(TABLE_DEFAULT),
		},
	},
} as const satisfies UserConfig;

// then we import each extensions we are interested in using in our deploy script or elsewhere

// this one provide a deploy function
import * as deployExtension from '@rocketh/deploy';
// this one provide read,execute functions
import * as readExecuteExtension from '@rocketh/read-execute';
// this one provide a deployViaProxy function that let you declaratively
//  deploy proxy based contracts
import * as deployProxyExtension from '@rocketh/proxy';
// this one provide a deployViaRouter function, used by the Game which is
//  split across several route contracts (see src/game/routes)
import * as deployRouterExtension from '@rocketh/router';
// this one provide a viem handle to clients and contracts
import * as viemExtension from '@rocketh/viem';

// and export them as a unified object
const extensions = {
	...deployExtension,
	...readExecuteExtension,
	...deployProxyExtension,
	...deployRouterExtension,
	...viemExtension,
};
export {extensions};

// then we also export the types that our config exhibit so other can use it

type Extensions = typeof extensions;
type Accounts = typeof config.accounts;
type Data = typeof config.data;
type Environment = EnhancedEnvironment<
	Accounts,
	Data,
	UnknownDeployments,
	Extensions
>;

export type {Extensions, Accounts, Data, Environment};
