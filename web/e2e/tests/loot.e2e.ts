import type {Page, TestInfo} from '@playwright/test';
import {
	createPublicClient,
	createWalletClient,
	encodeAbiParameters,
	http,
	parseAbiItem,
	type Abi,
	type Hash,
} from 'viem';
import {generatePrivateKey, privateKeyToAccount} from 'viem/accounts';
import {
	avatarIDFor,
	bigIntIDToXY,
	CellType,
	cellTypeAt,
	commitmentHash,
	isObstacle,
	ActionType,
	salePriceOf,
	xyToBigIntID,
	zoneID,
	type Action,
} from 'reveal-or-die-contracts';
import {test, expect, describe} from '../fixtures/test';
import {
	authoriseToPlay,
	boardState,
	clearAnyMissedReveal,
	skipTutorial,
	stakeAnAvatar,
} from '../fixtures/board';

/**
 * A BODY, COLLECTED AND PAID OUT, in a real browser (step R1a of stratagems'
 * plan; reveal-or-die `work`: `stake-in-the-avatar`).
 *
 * Another player's avatar enters the world beside ours and is left to die (a
 * node account plays it, then goes quiet); our avatar walks onto the body and
 * collects it from the HUD, takes its share once the cycle is over, walks to
 * the exit and leaves, and is taken out of the game, which pays what it
 * collected. Its own stake is untouched throughout: the avatar leaves whole.
 *
 * About nine cycles of the local clock (30 + 10 s), most of them waiting for
 * the body to fall more than `numMissesAllowed` cycles behind.
 *
 * EVERY COPY HAS A PLACE OF ITS OWN (reveal-or-die `work`:
 * `the-loot-e2e-is-flaky`). Copies of this test run at the same time on one
 * chain (`--repeat-each` at two workers, or a retry), and the collect button
 * collects whatever bodies lie on the cell, so two copies sharing a cell
 * collected each other's bodies and were paid for them. So each copy lays its
 * body on a cell of its own (`placeOf`), and the body has an owner of its own (a
 * fresh key, which also keeps one copy's commit off another's nonce).
 */

const RPC_URL =
	(globalThis as any).process.env.E2E_RPC_URL ||
	`http://127.0.0.1:${(globalThis as any).process.env.E2E_RPC_PORT ?? 8545}`;

const SECRET = `0x${'b0d1'.padStart(64, '0')}` as const;
const ZERO = '0x0000000000000000000000000000000000000000' as const;

type Cell = {x: number; y: number};

/** The way out of the centre zone. */
const EXIT: Cell = {x: 3, y: 5};
const SIDES = [
	{x: 0, y: 1},
	{x: 1, y: 0},
	{x: 0, y: -1},
	{x: -1, y: 0},
];
const keyOf = (c: Cell) => `${c.x},${c.y}`;
/** The centre zone: walls on every side, so a walk inside it stays inside. */
const inCentre = (c: Cell) => c.x >= -8 && c.x <= 7 && c.y >= -8 && c.y <= 7;

/**
 * The cells a body can lie on: in the centre zone (the only one bomber-world
 * lets an avatar enter, see its `world/spawn.ts`), on floor, not the exit, and
 * near enough to it that one turn walks from there and out. Each with the walk.
 * Farthest from the origin first: the other suites enter around the origin.
 */
function bodyCells(numMoves: number): {body: Cell; toTheExit: Cell[]}[] {
	// breadth first from the exit: `towards` is the next step on the way to it
	const towards = new Map<string, Cell | undefined>([[keyOf(EXIT), undefined]]);
	const found: Cell[] = [];
	for (let queue = [EXIT]; queue.length > 0;) {
		const next: Cell[] = [];
		for (const cell of queue) {
			for (const side of SIDES) {
				const near = {x: cell.x + side.x, y: cell.y + side.y};
				if (!inCentre(near) || isObstacle(near.x, near.y)) continue;
				if (towards.has(keyOf(near))) continue;
				towards.set(keyOf(near), cell);
				next.push(near);
			}
		}
		found.push(...next);
		queue = next;
	}
	function walkOf(from: Cell | undefined): Cell[] {
		const walk: Cell[] = [];
		for (let at = from && towards.get(keyOf(from)); at;) {
			walk.push(at);
			at = towards.get(keyOf(at));
		}
		return walk;
	}
	return found
		.filter((body) => walkOf(body).length <= numMoves)
		.sort(
			(a, b) =>
				Math.abs(b.x) + Math.abs(b.y) - (Math.abs(a.x) + Math.abs(a.y)) ||
				a.x - b.x ||
				a.y - b.y,
		)
		.map((body) => ({body, toTheExit: walkOf(body)}));
}

type Deployment = {address: `0x${string}`; abi: Abi; linkedData?: unknown};

/**
 * This copy's cells: where its body lies, where its own avatar enters beside
 * it, and the walk from the body's cell out by the exit.
 *
 * Every copy that can be in flight on the chain at once (every repeat, and
 * every retry of it) has a lane, and takes only the cells of its lane, so two
 * copies never pick the same one. Within its lane it takes the first cell where
 * nothing stands or lies, so what an earlier copy or another suite left on the
 * chain is stepped around rather than collected.
 */
async function placeOf(
	testInfo: TestInfo,
	numMoves: number,
	occupied: Set<string>,
) {
	const lanes = testInfo.project.repeatEach * (testInfo.project.retries + 1);
	const lane =
		testInfo.retry * testInfo.project.repeatEach + testInfo.repeatEachIndex;
	const cells = bodyCells(numMoves);
	for (let i = lane; i < cells.length; i += lanes) {
		const {body, toTheExit} = cells[i];
		if (occupied.has(keyOf(body))) continue;
		const ours = SIDES.map((side) => ({
			x: body.x + side.x,
			y: body.y + side.y,
		})).find(
			(c) =>
				inCentre(c) &&
				!isObstacle(c.x, c.y) &&
				cellTypeAt(c.x, c.y) !== CellType.Exit,
		);
		if (ours) return {body, ours, toTheExit};
	}
	throw new Error(
		`no free cell for a body in lane ${lane} of ${lanes} (${cells.length} cells, ${occupied.size} occupied)`,
	);
}

const READ = `
	const read = (store) => {
		let value;
		const stop = store.subscribe((v) => (value = v));
		if (typeof stop === 'function') stop(); else stop.unsubscribe();
		return value;
	};
`;

async function deploymentsOf(page: Page) {
	return (await page.evaluate(`(() => {
		const {contracts} = globalThis.context.deployments.get();
		const pick = (c) => ({address: c.address, abi: c.abi, linkedData: c.linkedData});
		return {Game: pick(contracts.Game), AvatarsSale: pick(contracts.AvatarsSale), Avatars: pick(contracts.Avatars)};
	})()`)) as {Game: Deployment; AvatarsSale: Deployment; Avatars: Deployment};
}

async function playingAvatar(page: Page): Promise<bigint> {
	const id = (await page.evaluate(`(() => {
		${READ}
		const id = read(globalThis.context.game.activeIdentity);
		return id === undefined ? undefined : id.toString();
	})()`)) as string | undefined;
	if (!id) throw new Error('no avatar is playing');
	return BigInt(id);
}

/** Plan with the planning store, as a key or a click would. */
async function plan(page: Page, script: string): Promise<unknown> {
	return page.evaluate(`(() => {
		const planning = globalThis.context.game.planning;
		${script}
	})()`);
}

/** Wait until a turn can be planned, plan it, commit it, and wait for its reveal. */
async function playTurn(page: Page, planIt: () => Promise<unknown>) {
	await expect
		.poll(async () => (await boardState(page)).readyToPlay, {
			message: 'the board should take a turn',
			timeout: 120_000,
		})
		.toBe(true);
	// the welcome overlay arrives once the board can play, over the buttons
	await page
		.getByRole('button', {name: /^skip$/i})
		.waitFor({timeout: 5_000})
		.catch(() => {});
	await skipTutorial(page);
	await expect
		.poll(
			async () => {
				const step = (await boardState(page)).step;
				return step === 'Idle' || step === 'Planning' || step === 'Revealed';
			},
			{message: 'the submission should take a plan', timeout: 120_000},
		)
		.toBe(true);
	await planIt();
	const commit = page.getByRole('button', {name: /commit now/i});
	await expect(commit, 'the turn should be committable').toBeEnabled({
		timeout: 30_000,
	});
	await commit.click();
	await expect
		.poll(async () => (await boardState(page)).step, {
			message: 'the turn should be revealed',
			timeout: 120_000,
		})
		.toBe('Revealed');
}

describe('A body', () => {
	// one open commitment per account per cycle: an account of its own
	test.use({walletAccountIndex: 9});

	test('is collected, shared, and paid out when the avatar is taken out, which keeps its own stake', async ({
		connectedPage,
		authoriseBrowser,
	}, testInfo) => {
		test.setTimeout(900_000);
		const page = connectedPage;
		await authoriseToPlay(page, authoriseBrowser);
		await clearAnyMissedReveal(page);
		await stakeAnAvatar(page);
		const ours = await playingAvatar(page);
		const {Game, AvatarsSale, Avatars} = await deploymentsOf(page);

		const node = createPublicClient({transport: http(RPC_URL)});
		const bodyOwner = privateKeyToAccount(generatePrivateKey());
		const owner = createWalletClient({
			account: bodyOwner,
			transport: http(RPC_URL),
			chain: {
				id: await node.getChainId(),
				name: 'e2e',
				nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18},
				rpcUrls: {default: {http: [RPC_URL]}},
			},
		});
		/**
		 * Mined, and SUCCEEDED. The e2e node runs `--network local`, which does not
		 * throw on a failed transaction, so a mined revert is only seen here; left
		 * unchecked it surfaced one step later as something else.
		 */
		const mined = async (hash: Hash, what: string) => {
			const receipt = await node.waitForTransactionReceipt({hash});
			expect(receipt.status, `${what} should succeed`).toBe('success');
		};
		const read = (
			contract: Deployment,
			functionName: string,
			args: unknown[] = [],
		) =>
			node.readContract({
				...contract,
				functionName,
				args,
			} as never) as Promise<any>;
		const stake = BigInt(
			(AvatarsSale.linkedData as {stakeAmount: string}).stakeAmount,
		);
		expect(await read(Avatars, 'stakeOf', [ours])).toBe(stake);
		// every avatar in the centre zone, standing or lying, at the time of the
		// choice (`getAvatarsInZone` pages through all it ever held)
		const occupied = new Set<string>();
		for (let from = 0n, more = true; more;) {
			const [avatars, hasMore] = (await read(Game, 'getAvatarsInZone', [
				zoneID(0, 0),
				from,
				100n,
			])) as [{position: bigint}[], boolean];
			for (const avatar of avatars)
				occupied.add(keyOf(bigIntIDToXY(avatar.position)));
			from += BigInt(avatars.length);
			more = hasMore && avatars.length > 0;
		}
		const config = (await read(Game, 'getConfig')) as {numMoves: bigint};
		const place = await placeOf(testInfo, Number(config.numMoves), occupied);

		// THE BODY: bought into the game by a key of its own, entered beside ours.
		await node.request({
			method: 'hardhat_setBalance' as never,
			params: [bodyOwner.address, '0x56BC75E2D63100000'] as never,
		});
		const subID = BigInt(Date.now());
		const body = avatarIDFor(bodyOwner.address, subID);
		await mined(
			await owner.writeContract({
				...AvatarsSale,
				functionName: 'purchase',
				args: [
					Game.address,
					subID,
					encodeAbiParameters([{type: 'address'}], [bodyOwner.address]),
					ZERO,
					0n,
					ZERO,
				],
				value: salePriceOf(AvatarsSale.linkedData),
			} as never),
			"the body's purchase",
		);
		const enter: Action[] = [
			{
				actionType: ActionType.Enter,
				data: xyToBigIntID(place.body.x, place.body.y),
			},
		];
		const cycleOf = async () =>
			(await read(Game, 'getCycleNumber')) as [bigint, boolean];
		// AT THE START OF A COMMIT PHASE, so the commit is mined inside it. Read
		// in an arbitrary moment of the phase, the node (a block a second) could
		// mine it after the phase had already turned to reveal.
		await expect
			.poll(async () => (await cycleOf())[1], {timeout: 60_000})
			.toBe(false);
		await expect
			.poll(async () => (await cycleOf())[1], {timeout: 60_000})
			.toBe(true);
		const [cycle] = await cycleOf();
		await mined(
			await owner.writeContract({
				...Game,
				functionName: 'commit',
				args: [body, commitmentHash(SECRET, enter), ZERO],
			} as never),
			"the body's commit",
		);
		await expect
			.poll(async () => (await cycleOf())[1], {timeout: 60_000})
			.toBe(false);
		expect((await cycleOf())[0]).toBe(cycle);
		await mined(
			await owner.writeContract({
				...Game,
				functionName: 'reveal',
				args: [body, enter, SECRET, ZERO],
			} as never),
			"the body's reveal",
		);

		// OURS enters beside it, and plays on (an idle avatar commits empty turns
		// by itself) while the body falls behind and dies.
		await playTurn(page, () =>
			plan(page, `return planning.enterAt(${JSON.stringify(place.ours)});`),
		);
		await expect
			.poll(async () => (await boardState(page)).position, {timeout: 60_000})
			.toEqual(place.ours);
		await expect
			.poll(async () => Number((await read(Game, 'getAvatar', [body])).life), {
				message: 'the body should be dead once it has missed enough cycles',
				timeout: 600_000,
				intervals: [5_000],
			})
			.toBe(0);
		// A BODY APPEARS THE CYCLE AFTER THE DEATH (stratagems' plan, step R2,
		// R2-2a): it died in the cycle after its resolved `lastCycleNumber`.
		const diedIn =
			Number((await read(Game, 'getAvatar', [body])).lastCycleNumber) + 1;
		await expect
			.poll(async () => Number((await cycleOf())[0]), {
				message:
					'the body should be collectable from the cycle after its death',
				timeout: 120_000,
				intervals: [2_000],
			})
			.toBeGreaterThan(diedIn);

		// COLLECTED FROM THE HUD: step onto it, and the panel offers it.
		await playTurn(page, async () => {
			await plan(
				page,
				`return planning.stepTo(${JSON.stringify(place.body)});`,
			);
			const collect = page.getByTestId('loot-collect');
			await expect(collect, 'the panel should offer the body').toBeEnabled({
				timeout: 30_000,
			});
			await collect.click();
		});
		expect(Number(await read(Game, 'getClaim', [ours, body]))).toBeGreaterThan(
			0,
		);

		// ITS SHARE, once the cycle it was collected in is over: alone, the whole.
		const take = page.getByTestId('loot-settle');
		await expect(take, 'the share should be offered once final').toBeEnabled({
			timeout: 120_000,
		});
		await take.click();
		await expect
			.poll(async () => (await read(Game, 'getCarried', [ours])) as bigint, {
				timeout: 60_000,
			})
			.toBe(stake);
		await expect(page.getByTestId('loot-carried')).toBeVisible();

		// OUT BY THE EXIT, then out of the game, which pays what it carries.
		await playTurn(page, () =>
			plan(
				page,
				`for (const p of ${JSON.stringify(place.toTheExit)}) planning.stepTo(p); return planning.exitAt();`,
			),
		);
		await expect
			.poll(async () => (await boardState(page)).position, {timeout: 60_000})
			.toBeUndefined();
		const fromBlock = await node.getBlockNumber();
		const withdraw = page.getByTestId('loot-withdraw');
		await expect(withdraw).toBeEnabled({timeout: 60_000});
		await withdraw.click();
		const confirm = page.locator('[data-testid="confirmation-confirm"]');
		if (await confirm.isVisible({timeout: 5_000}).catch(() => false)) {
			await confirm.click();
		}
		await expect
			.poll(
				async () =>
					(
						await node.getLogs({
							address: Game.address,
							event: parseAbiItem(
								'event CarriedPaid(uint256 indexed avatarID, address indexed to, uint256 amount)',
							),
							args: {avatarID: ours},
							fromBlock,
						})
					).map((log) => log.args.amount),
				{
					message: 'taking the avatar out should pay what it collected',
					timeout: 90_000,
				},
			)
			.toEqual([stake]);
		expect(await read(Game, 'getCarried', [ours])).toBe(0n);
		// and the avatar left whole: exactly its own stake, back in the account
		expect(await read(Avatars, 'stakeOf', [ours])).toBe(stake);
		await expect(page.getByTestId('loot-burn').first()).toBeVisible({
			timeout: 60_000,
		});
	});
});
