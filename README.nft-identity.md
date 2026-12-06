# `with/nft-identity`

> This page describes the `with/nft-identity` branch of [template-commit-reveal](https://github.com/wighawag/template-commit-reveal/tree/with/nft-identity), where it is kept. Read anywhere else (a branch that merges this one, a project made from it), it describes where that code came from, and the paths it names are this branch's.

The reference game, keyed by a token instead of by an account. Same game, same board, same cycle: what changes is who a player IS, how they get one, and what they lose by going quiet.

`main` is deliberately an address game, so that `PlayerIdentity` is exercised as a type parameter rather than assumed. That is right, and it leaves identity ACQUISITION with no user on `main`, which is the gap this branch fills: most of the games this template exists for identify a player by a token they own (an avatar, a character, an empire). The decisions behind it are D2 and rules N1 to N6 of `work/specs/proposed/games-on-this-foundation.md`, under `repos/template-commit-reveal/` on jolly-roger's `work` branch. [`TEMPLATE-TREE.md`](TEMPLATE-TREE.md) lists the variants.

## The three things it changes, and nothing else

|                      | `main`                                     | here                                        |
| -------------------- | ------------------------------------------ | ------------------------------------------- |
| **the identity**     | the account, widened                       | an ERC721 token id                          |
| **acquisition**      | one call that mints an ERC20 and stakes it | one call that mints an avatar INTO the game |
| **what is at stake** | a bond taken out of a reserve              | custody of the avatar itself                |

It does **not** add several tokens per account. That is deferred but not precluded: the identity arrives through an active-identity STORE rather than being derived from the account, and everything keyed by "the player" is keyed by the identity (`web/src/lib/game/identity.ts`). Making the avatar a choice is a UI and a remembered preference, not a change of shape.

## What the branch adds

```
contracts/src/tokens/GameAvatars.sol               the ERC721, mintable by ONE address
contracts/src/tokens/GameAvatarSale.sol            one payable call: mint into the game + stipend
contracts/src/game/avatar/UsingAvatarIdentity.sol  _playerOf, _forfeit, and custody
contracts/src/game/avatar/AvatarRoutes.sol         the routes that inherit them
contracts/deploy/005_deploy_avatars.ts             the NFT
web/test/lib/game/identity.test.ts                 the identity provider, which `main` does not have
```

## What it changes from `main`

Each file is in `.offshoot-divergences`, under `[with/nft-identity]`, with its reason. They are of three kinds, and not the same kind of cost:

- **The seams, files that exist in order to differ**: `web/src/lib/game/identity.ts` (the alias is `bigint`, and the provider reads custody), and in `web/src/lib/placement/`, `stake.ts` (the stake's vocabulary: an avatar, not a bond), `reserve.ts` (what is at stake: custody, derived from the identity), `acquisition.ts` and `config.ts` (the sale's name and configuration), `context.ts` (the provider is handed what a chain read needs: an avatar game has to LOOK UP who is playing where an address game already knows). `web/src/lib/offline.ts` is here too, because an offline world has to HAND a player their stake before they start: it deploys the avatars as well, and mints each player one.
- **The contracts' deployment and tests**: `contracts/deploy/` (the avatar routes with `placementCost: 0`, the avatar sale under `main`'s file name, the lobby on the avatar game), `contracts/rocketh/config.ts`, and the suites whose assertions name the stake. **The game's shared sources are byte-identical to `main`'s**: the whole contract difference is the four new files above, two overrides (`_playerOf`, `_forfeit`) and the custody they read. A game varies by overriding a virtual internal, never by editing a store.
- **Fixtures and suites that name an identity concretely**, in `web/test/` and `web/e2e/`. A suite that instantiates the cycle with a concrete identity cannot be identity-agnostic, and `web/test/identity-boundary.test.ts` makes sure there are no OTHERS: the framework's own suites (`web/test/lib/game/core/`) are unchanged here.

`020_deploy_stake_sale.ts` keeps `main`'s file name deliberately: a rename is a delete plus an add, which arrives at every later update as a conflict. The sale is called `GameAvatarSale` so that the contracts page, which opens on the contract that sorts first, still opens on the Game.

## Acquisition costs something, and so does going quiet

**A stake that costs nothing to acquire is not a stake**, and a free mint voids the invariant the whole framework rests on: a player who disliked what they had committed to could go quiet, lose the avatar and mint another one for gas. Three things make it real here, each with a test that fails when it is removed:

- **`GameAvatars.mint` reverts unless the caller is `minter`**, and `minter` is zero until wired, so a deployment that forgets the sale mints nothing rather than minting for free. The suite asserts both halves: a stranger cannot mint, and the minter really is the sale the deploy script created.
- **`GameAvatarSale.purchase` charges exactly**, price plus stipend, checked in both directions. What paying MEANS lives in the sale, so charging in an ERC20 later is a new sale contract and one `setMinter` call.
- **Custody, not ownership.** The avatar lives in the game while it plays. If the game merely READ `ownerOf`, a player could sell the avatar inside the reveal window and walk away whole, leaving the buyer to be seized from. `withdrawAvatar` refuses while a commitment is open, in the current cycle (you committed) and in a past one (you are already forfeit).

## The reserve is still there, and is never funded

`placementCost` is `0` on this branch's deployment, which is what "custody instead of the bond" means in one number: a bond of zero is what lets a commitment be made against a reserve nothing ever fills. `GameToken` and the reserve mapping still exist, unused, because deleting them would mean editing shared contracts to remove something every update from `main` would bring back.

The visible consequence: a placement costs nothing, so this branch's board is claimed rather than bought, and the HUD's cost line always reads "none". The game is still a commit-reveal game, and what is at risk is the avatar.

**A known defect follows from it.** `_place` counts a claimant when the player's stake on the cell was zero, and at a placement cost of zero it is still zero afterwards, so EVERY placement counts again, by the same identity, on the same cell. `numClaimants` is therefore a placement count on this branch, not the number of distinct players. Nothing else reads the number today; the e2e asserts that it changed, which holds. The fix is a new storage slot in a contract file that is byte-identical across the branches, and is not made here (the finding `a-free-placement-is-counted-as-a-new-claim-every-time.md`, in `work/notes/findings/` of the same folder on jolly-roger's `work` branch).
