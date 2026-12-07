![RoD](./rod-white.svg#gh-dark-mode-only)
![RoD](./rod-black.svg#gh-light-mode-only)

A comprehensive template for building decentralized games that use commit+reveal mechanics. This project demonstrates a fully functional on-chain game using zer0 backend, providing a foundation for building trustless, verifiable multiplayer games.

## 🎮 What is this?

**Reveal or Die** is both a working demo and a development template. It showcases how to build decentralized games using commit+reveal mechanics to prevent front-running and ensure fair gameplay. The game features:

- **Avatar-based gameplay** where players control digital avatars
- **Multi-zone world** exploration and interaction
- **Time-based cycles** with commit and reveal phases
- **Trustless state management** via smart contracts
- **Real-time web interface** built with Svelte and Pixi.js

## 🏗️ Architecture

This monorepo contains two main components:

### 🌐 Web Application (`/web`)

- **Framework**: Svelte + SvelteKit
- **Graphics**: Pixi.js for high-performance 2D rendering
- **Blockchain**: Viem for Ethereum interactions
- **UI**: TailwindCSS with custom game controls
- **Features**: Real-time game visualization, wallet integration, tutorial system

### ⛓️ Smart Contracts (`/contracts`)

- **Framework**: Hardhat v3 with TypeScript
- **Language**: Solidity ^0.8.0
- **Features**:
  - Commit-reveal game mechanics
  - Avatar system
  - Zone-based world system
  - Cycle-based time management
  - Multi-network deployment support

### 🛡️ No Server Required

The game runs entirely in the browser without requiring any centralized servers or indexers. All game state is stored and verified directly on the blockchain, ensuring:

- **True Decentralization**: No single point of failure
- **Trustless Gameplay**: All moves are cryptographically verifiable
- **Direct Blockchain Interaction**: Players interact directly with smart contracts
- **No Backend Dependencies**: The game works as long as blockchain networks are operational

## 🎯 Philosophy

**Reveal or Die** is designed with two core principles in mind:

- **No Server**: Everything operates on-chain. No centralized servers, no API dependencies, no indexers required. The game runs entirely in the browser and communicates directly with blockchain networks.

- **Not a Framework or Engine, but a Template**: This is not a rigid framework that constrains your design or forces you into specific patterns. Instead, it's a template where you modify what you want and keep what you want. Start with a working, complete game and customize every aspect - the game mechanics, visual style, user interface, blockchain interactions, or any other component to match your vision.

## 🚀 Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or later.
- [pnpm](https://pnpm.io/) 11. The exact version is `packageManager` in `package.json`; `corepack enable` (corepack ships with Node 24) makes `pnpm` that version in this folder.
- Optional: [Zellij](https://zellij.dev/), for `pnpm start`.
- Optional: [anvil](https://getfoundry.sh) 1.10 or later, only for a local chain that survives a restart (`pnpm localup start --persistent`, see [`dev/README.md`](dev/README.md)).

### Installation

There are two ways in, for two purposes.

#### A game of your own, started from this one

```bash
npm create offshoot@latest wighawag/reveal-or-die <your-app>
cd <your-app>
pnpm install
```

[offshoot](https://github.com/wighawag/offshoot) copies this repository into a new one of your own, with its name replaced by yours, and `npx offshoot update` later merges this repository's improvements into it ([`TEMPLATE-TREE.md`](TEMPLATE-TREE.md), "Taking the template's improvements"). GitHub's "Use this template" button is not the way in: it makes a repository with no link back to this one, which can never take an update.

#### This game itself

```bash
git clone https://github.com/wighawag/reveal-or-die.git
cd reveal-or-die
pnpm install
```

Installing also generates `web/src/lib/deployments.ts`, so that `pnpm web:check` and the web unit tests work before you have deployed anything. This repo commits no deployment records, so that file comes from a throwaway deploy onto a chain that exists only for the length of the install (`contracts/scripts/deploy-ephemeral.ts`): the app type-checks against the real ABIs and deploy parameters, and its addresses are on no chain. That file is gitignored (it names a chain and its addresses, so it belongs to whoever deployed rather than to the repo), and deploying overwrites it: an export for your own chain always wins, and nothing regenerates it while it exists. See `scripts/ensure-deployments.mjs`.

### Development

```bash
# Start the full development environment (requires Zellij)
pnpm start
```

That opens a local chain, compiles and deploys the contracts again on every change, and serves the app at <http://localhost:5173>; `pnpm stop` closes it. Without Zellij, run by hand, each in its own terminal, the scripts its panes run (`dev/zellij.kdl` lists them):

```bash
pnpm contracts:node:local        # a local chain
pnpm contracts:node:purgatory    # the endpoint the app and the deploy use, in front of it
pnpm contracts:faucet            # the dev faucet
pnpm contracts:compile:watch     # compile, again on every change
pnpm contracts:deploy:watch localhost --ts ../web/src/lib/deployments.ts   # deploy, again on every change
pnpm contracts:build:watch       # the contracts package's TypeScript, which the app imports
pnpm web:dev                     # the web application
pnpm web:check:watch             # the type checker, again on every change
```

[`dev/README.md`](dev/README.md) says more about the dev stack: the ports and how to move them, several checkouts side by side with `pnpm localup start`, and what to do when a browser wallet signs with a stale nonce after the local chain restarted.

### Checking, and updating from the template

`pnpm verify` is what a green tree means (the type check, the web unit tests, the contracts' types and tests), and `.github/workflows/test.yml` runs it with `pnpm format:check` on every push and pull request. In a fresh clone, run `pnpm exec offshoot tree fetch-stems` once before it: one of its tests compares this repository with the template it grows from, and fails until that has been fetched. A project made with `npm create offshoot` has no such comparison.

This game is built on [template-commit-reveal](https://github.com/wighawag/template-commit-reveal), its `with/all` branch, and merges that template's improvements with git: [`TEMPLATE-TREE-NODE.md`](https://github.com/wighawag/template-svelte/blob/main/TEMPLATE-TREE-NODE.md) says how, and [`TEMPLATE-TREE.md`](TEMPLATE-TREE.md) which templates there are and what a project inherits from them. The layers it inherits are described where they are kept: the pixi renderer in [`README.pixi-js.md`](https://github.com/wighawag/template-commit-reveal/blob/with/pixi-js/README.pixi-js.md), the token identity in [`README.nft-identity.md`](https://github.com/wighawag/template-commit-reveal/blob/with/nft-identity/README.nft-identity.md) and the two together in [`README.all.md`](https://github.com/wighawag/template-commit-reveal/blob/with/all/README.all.md), on those branches of template-commit-reveal; the chain in the tab and the local signer in jolly-roger's [`README.embedded-chain.md`](https://github.com/wighawag/jolly-roger/blob/with/embedded-chain/README.embedded-chain.md) and [`README.integration.md`](https://github.com/wighawag/jolly-roger/blob/integration/README.integration.md).

### Building

```bash
# Build everything
pnpm build

# Build specific components
pnpm web:build        # Build web application
pnpm contracts:build  # Compile, type-check and export contracts
```

## 🎯 Game Mechanics

### Commit-Reveal Cycle

The game operates in cycles with two distinct phases:

1. **Commit Phase**: Players submit hashed moves (commitments)
2. **Reveal Phase**: Players reveal their actual moves and secrets

This mechanism ensures:

- **Fairness**: No player can see others' moves before committing
- **Integrity**: All moves are verifiable on-chain
- **Security**: Prevents front-running and manipulation

### Core Game Loop

1. **Purchase Avatar**: Buy or mint your game avatar
2. **Join Game**: Connect your wallet and enter the game world
3. **Commit Move**: During commit phase, submit your intended action
4. **Reveal Move**: During reveal phase, execute your committed action
5. **Progress**: Watch your avatar move and interact in real-time

### World System

- **Zones**: The game world is divided into zones for organization
- **Avatars**: Player-owned characters that can move and interact
- **Cycles**: the numbered intervals, each a commit phase then a reveal phase, that govern game progression

## 🛠️ Development

### Project Structure

```
reveal-or-die/
├── web/                        # Web application
│   ├── src/
│   │   ├── lib/
│   │   │   ├── world/          # This game: its state, its turn, its rules on the client
│   │   │   │   ├── render/     # Graphics and rendering
│   │   │   │   └── ui/         # The game's interface (HUD, tutorial, loot)
│   │   │   ├── game/           # The commit-reveal framework, from the template
│   │   │   ├── core/           # Building blocks that do not know this app
│   │   │   └── ...
│   │   └── routes/             # SvelteKit routes
├── contracts/                  # Smart contracts
│   ├── src/
│   │   ├── game/               # Game logic contracts
│   │   ├── avatars/            # Avatar management
│   │   ├── commit-reveal/      # The commit-reveal base, from the template
│   │   └── utils/              # Utility contracts
│   ├── data/                   # The areas of the world, drawn as text
│   ├── deploy/                 # Deployment scripts
│   └── deployments/            # Network deployments, once there are any
└── dev/                        # The development stack (see dev/README.md)
```

### Key Technologies

- **Frontend**: Svelte, SvelteKit, Pixi.js, TailwindCSS
- **Blockchain**: Solidity, Hardhat, Viem
- **Graphics**: Pixi.js
- **State Management**: Custom stores with reactive updates
- **Development**: Zellij for terminal multiplexing

### Scripts

```bash
# Development
pnpm web:dev                        # Start web dev server
pnpm contracts:compile              # Compile contracts
pnpm test                           # Run contract tests
pnpm verify                         # Everything a green tree means

# Deployment
pnpm contracts:deploy <network>     # Deploy to the network named
pnpm contracts:verify <network>     # Verify contracts on its explorer

# Utility
pnpm format                         # Format code
pnpm format:check                   # Check code formatting
```

## On a LAN box, with no internet

`nix build .#lan` packages the game for [ethereum-lan-node](https://github.com/wighawag/ethereum-lan-node), a box that runs its own chain and serves games to the phones and laptops on its network, with no internet at all. The package is what the box's game module expects: the static site (`$out/web`), built for same-host urls (the chain at `//:8545`, the faucet at `//:34010`, a burner wallet in every browser, no ENS; a repo's own `web/.env.lan` replaces those), and a deploy command the box runs to put the contracts on its chain.

- **The build is ethereum-lan-node's**, not this repo's: `flake.nix` calls its `lib.mkRockethGame` with this repo, which reads this repo's values from the `"lan"` field of `package.json`, and [its README](https://github.com/wighawag/ethereum-lan-node#a-game-from-the-template-tree) says what it does. A fix to the package lands there and reaches every game with `nix flake update ethereum-lan-node`, without a template cascade.
- **The build has no network.** It compiles with the official solc WASM build, deploys into a throwaway chain with the box's chain id to learn the addresses, and builds the web app against them.
- **The box gets the same addresses**, because every contract goes through the CREATE2 factory the box's genesis predeploys (see "Deterministic deployments" below). The deploy command replays the recorded transactions with `cast`, skipping any contract already there, so the box can run it on every boot.
- **Everything game-specific is in the `"lan"` field of `package.json`**, as plain data: `flake.nix` is the same in every repo of the tree, so it never conflicts in a cascade. `pnpmDepsHash` is required: after any `pnpm-lock.yaml` change, including one merged from the template, set it to `sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=` and run `nix build git+file://$PWD#lan.pnpmDeps`, which fails with the right value (do not rely on a build passing: Nix trusts a hash it has already seen, so a stale one can quietly get another repo's packages). Optional: `preBuild` (shell run from the root before the contracts compile), `deployBin`, `solc` (`{"version", "hash"}` of the WASM build, when `hardhat.config.ts` compiles with another version than 0.8.28), `name`, `title`, `description`.
- **Two hooks stay in this repo**, since nothing outside it can supply them: `path: process.env.SOLC_PATH` in `contracts/hardhat.config.ts`, and `withGuardRecording` in `contracts/rocketh/deploy.ts` (see `contracts/rocketh/guard-recording.ts`).
- **A repo that never goes on a box** drops `flake.nix` and `flake.lock`, listed in `.offshoot-omissions` (the `"lan"` field is inert without them); the two hooks do nothing unless the LAN build switches them on.
- **Add it to a box** as `services.ethereumLanNode.games.<name> = { package = inputs.<this-repo>.packages.x86_64-linux.lan; webPort = <a port of its own>; };`.

The e2e run reads `package.json` the same way: a game whose app imports something it builds (a workspace package's `dist`) names it in an `"e2e": {"linkBuilt": [...]}` field, and the run links it into its worktree (see `web/TESTING.md`, "The run happens in a git worktree").

Anything the game needs at play time must come from the box: a font, an icon or a proving key fetched from a CDN is a page that breaks there.

**Rehearse it before an event** with `bash scripts/rehearse-lan.sh`: it builds the package and runs it as a box does, on this machine's LAN address (geth from the box's genesis, the package's deploy run twice, the box's faucet, caddy with the box's rule), then runs the e2e suite against it in a browser that can resolve no other host. By default that is `faucet.e2e.ts`, a player starting from an empty burner; name a game's own suites as arguments (`bash scripts/rehearse-lan.sh e2e/tests/<game>.e2e.ts`). The suite funds by transfer there, since geth has no `hardhat_setBalance`. It needs ports 8545, 34010 and 28600 free on that address.

### Deterministic deployments

Deploy every contract with `deterministic: true` (for `deployViaProxy`, it covers the proxy and the implementation; for `deployViaRouter`, the routes and the router). It deploys through the CREATE2 factory at `0x4e59b44847b379578588920ca78fbf26c0b4956c`, so an address depends only on the init code and not on the deployer's nonce. That is what lets the LAN package know the addresses before the box's chain exists, and what keeps them when anything else (a faucet paying from the deployer) sends a transaction first. Guard every other transaction a deploy script sends. A setup call (one contract told about another, a role granted) goes through rocketh's `execute` with a `guard`, the view call (or storage slot) that says whether it is still needed, as `contracts/deploy/020_deploy_sale.ts` does for the avatars' minter:

```typescript
await env.execute(Avatars, {
  account: admin,
  functionName: "setMinter",
  args: [AvatarsSale.address],
  guard: { kind: "call", functionName: "minter", equals: AvatarsSale.address },
});
```

The deploy skips the call when the guard already holds, so a redeploy repeats nothing, and the LAN package records the guard with the call: the box reads it before replaying the call and checks it after. An unguarded call is refused there, since a box running the deploy on every boot would repeat it. `nix build git+file://$PWD#lan` checks all of this, and names the transaction it refuses. (A contract test used to check it on every run; it went with the LAN package's move to ethereum-lan-node, and rocketh's `work/notes/ideas/replayable-deploys.md` is the idea that would bring it back.)

Under CREATE2 the deploying contract is the factory, so a constructor must never use `msg.sender` as the deployer (an owner, a mint): pass the account explicitly.

## 📖 Contract Documentation

The smart contracts are well-documented and follow modern Solidity patterns:

- **`IGame`**: Main game interface defining core functionality
- **`UsingGameInternal`**: Internal game logic and state management
- **`GameCommit`**: Commit phase implementation
- **`GameReveal`**: Reveal phase implementation
- **`Avatars`**: NFT-based avatar system

## 🎨 Customization

This template is designed to be easily customized:

1. **Game Logic**: Modify contract functions in `contracts/src/game/`
2. **Graphics**: Update rendering components in `web/src/lib/world/render/`
3. **UI/UX**: Customize components in `web/src/lib/world/ui/`
4. **World Design**: Define zones and areas in `contracts/data/`

## 🤝 Contributing

This template serves as a foundation for building various types of decentralized games. When extending or modifying:

1. Maintain the commit-reveal pattern for critical game mechanics
2. Keep all game state on-chain for verifiability
3. Ensure the web interface remains responsive and intuitive
4. Test thoroughly across different network configurations

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

**Ready to build your own decentralized game?** Start by customizing the game logic, graphics, and mechanics to create something unique while maintaining the trustless, verifiable foundation that makes decentralized gaming possible.
