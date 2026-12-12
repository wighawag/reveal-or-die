/**
 * THE GAME, AS THE FRAMEWORK SEES IT: everything the framework needs from the
 * game, in one module, reached only through the `#app-specific` import.
 *
 * Same mechanism as `#ui` (see the `imports` of web/package.json): the framework
 * imports `#app-specific`, never a game's own folder, so a game that is not this
 * one points the import at its own module and the framework compiles against that
 * instead, without a framework file being edited. A game supplies exactly what this file
 * exports. The names are jolly-roger's (`createAppContext`, `AppMembers`,
 * `MAIN_PAGE`, `APP_OVERLAYS`, `CONNECTION_FLOW_VIEWS`), the template's own
 * addition is `lobby`, and the two contract choices are the same as upstream's.
 *
 * The two contract choices are FUNCTIONS OF THE TYPED DEPLOYMENTS and not
 * names, so naming a contract the deployment does not have is a compile error
 * here, in the game, rather than a string the framework looks up and gets
 * `undefined` for. Only an address crosses into the framework: what is called
 * on the delegation registry is typed by `DELEGATION_ABI`, which is the
 * delegation surface whichever contract implements it.
 */
import type {Component} from 'svelte';
import type {TypedDeployments} from '#lib/deployments-store.js';
import type {ConnectionFlowViews} from '#lib/core/connection/connection-flow-state.js';
import type {GameContext} from './context';
import Diagnostics from './Diagnostics.svelte';

export {createGameContext as createAppContext, SIGNER_GRANT} from './context';

/**
 * What this game adds to the app context: every member of `GameContext`
 * except its lifecycle. `#lib/context/types.js` adds this to `Context`, so the
 * framework names no game type.
 */
export type AppMembers = Omit<GameContext, 'start'>;

/**
 * THIS GAME'S TABLES (stratagems' plan, step R1b): exported, so the framework
 * offers "Tables" and composes a table's page (`#lib/game/lobby/table.js`).
 */
export {revealOrDieLobby as lobby} from './table';

/**
 * The game's app-wide components, mounted once for the session by
 * `context/AcrossPages.svelte` (jolly-roger's seam): here only the trace
 * `?debug` turns on (`./Diagnostics.svelte`, which renders nothing).
 */
export const APP_OVERLAYS: Component[] = [Diagnostics];

/**
 * The game's own views for the connection flow's modals (jolly-roger's seam,
 * the `views` of `ConnectionFlow`). None here: every modal is core's.
 */
export const CONNECTION_FLOW_VIEWS: ConnectionFlowViews = {};

/**
 * The contract that records who may act for whom (`UsingDelegation`). In this
 * game the Game is the registry.
 */
export function delegationRegistry(
	deployments: TypedDeployments,
): `0x${string}` {
	return deployments.contracts.Game.address;
}

/**
 * The contract whose address scopes this browser's local operation records.
 * One whose address is stable for the deployment's lifetime (a proxy, not an
 * implementation).
 */
export function operationScope(deployments: TypedDeployments): `0x${string}` {
	return deployments.contracts.Game.address;
}

/**
 * The game's page, as the inherited chrome links to it: the navbar's link
 * (`name`) and the home page's link to the online game (`homeLink`), both to
 * `route`. jolly-roger's seam (`MAIN_PAGE` of its `context/app.ts`), so a
 * game that moves or renames its page does it here and edits no shared file.
 * The e2e suites name the same page in `MAIN_PAGE` of `web/e2e/routes.ts`.
 */
export const MAIN_PAGE = {
	name: 'Play',
	route: '/play/',
	homeLink: 'Online',
} as const;
