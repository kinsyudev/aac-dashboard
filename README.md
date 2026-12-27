# aac-dashboard

A dashboard for ArcheAge Classic — tracks item prices and crafting recipes.

## Stack

- **[Turborepo](https://turborepo.com)** — monorepo build system
- **[TanStack Start](https://tanstack.com/start)** — web app (React 19, Tailwind v4)
- **[tRPC v11](https://trpc.io)** — end-to-end typesafe API
- **[Drizzle ORM](https://orm.drizzle.team)** + **[Supabase](https://supabase.com)** — database
- **[Better Auth](https://www.better-auth.com)** — authentication (Discord OAuth)

## Structure

```
apps
  ├─ tanstack-start   Web app
  └─ sync             Data sync scripts
packages
  ├─ api              tRPC router
  ├─ auth             Better Auth configuration
  ├─ db               Drizzle schema & client
  └─ ui               Shared UI components (shadcn)
tooling
  ├─ eslint
  ├─ prettier
  ├─ tailwind
  └─ typescript
```

## Setup

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Fill in the required values:

| Variable | Description |
|---|---|
| `DATABASE_URL` | Supabase Postgres connection string |
| `AUTH_SECRET` | Random secret — generate with `openssl rand -base64 32` |
| `AUTH_DISCORD_ID` | Discord OAuth app client ID |
| `AUTH_DISCORD_SECRET` | Discord OAuth app client secret |
| `AUTH_DISCORD_GUILD_ID` | Discord server ID required for non-bypass logins |
| `AUTH_DISCORD_ROLE_ID` | Discord role ID required for non-bypass logins |
| `AUTH_ALLOWED_DISCORD_IDS` | Comma-separated Discord user IDs with full bypass access |
| `AAC_AUTH` | Auth JWT for aa-classic.com API (required for item sync) |

### 3. Push database schema

```bash
pnpm db:push
```

### 4. Generate Better Auth schema

```bash
pnpm --filter @acme/auth generate
```

This reads `packages/auth/script/auth-cli.ts` and outputs the auth tables schema to `packages/db/src/auth-schema.ts`.

### 5. Game data

Items, Recipes and Market Data are not stored in the database. They are read on demand from the public aa-classic.com API (`packages/game-data`) and kept in memory only as long as that API's `Cache-Control` allows. The only local amendments live in `packages/game-data`:

- `src/data/craft-proficiencies.json`: each Recipe's proficiency, which the API does not provide. `pnpm --filter @acme/sync classify-proficiencies` classifies new Recipes and adds them to it.
- `src/custom-crafts.ts`: Recipes the API does not list.

New-item Discord alerts compare the API's item index with the `item_discoveries` table:

```bash
# Once, to record every current item as already known
pnpm --filter @acme/sync check-new-items:seed

# On a schedule, to record and announce new items
pnpm --filter @acme/sync check-new-items
```

## Authentication

This project uses [Better Auth](https://www.better-auth.com) with Discord OAuth.

Access rules:

- `/` is public
- `/craft*`, `/item*`, `/shoplist*`, `/shoplists*`, and `/profile` require a `member` role
- `/simulator*` requires an `admin` role

Non-allowlisted users must be in the configured Discord server and hold the configured Discord role at login time. Allowlisted Discord IDs bypass both the Discord admission check and app-level role checks.

App roles are stored in the `app_user_role` table. Non-allowlisted users are auto-provisioned as `member` on first successful login. `admin` is assigned manually in the database for now.

For more on the Better Auth CLI, see the [official docs](https://www.better-auth.com/docs/concepts/cli#generate).

## Discord Farm Bot

The farm bot lives in `apps/discord-bot` and runs as a single long-running worker.

Use `/plant crop:larder` for a Multi-Purpose Aging Larder, or select Herb Larder,
Cheese Larder, or Honey Larder from autocomplete. All larders default to **3 days**
on AA Classic, overriding older imported descriptions that say 5 days. Start the
timer when ingredients are added. An explicit `duration` or saved
`/farm crop-override` takes precedence over the default.

Larders use the existing advance reminder, ready notification, `/timers`,
`/timer cancel`, and Replant flows. These track one aging cycle; they do not track
empty-container expiry. Crop and larder reminders, timer creation confirmations,
and Replant confirmations show the item's icon from
`https://aa-classic.com/game/icons/` when an icon filename is available.

Required environment variables:

- `DATABASE_URL`
- `AAC_DISCORD_BOT_TOKEN`
- `AAC_DISCORD_GUILD_ID` for development guild command registration when needed

Useful commands:

```bash
pnpm -F @acme/discord-bot build
pnpm -F @acme/discord-bot validate-env
pnpm -F @acme/discord-bot dev
pnpm -F @acme/discord-bot start
pnpm -F @acme/discord-bot test
pnpm -F @acme/discord-bot typecheck
pnpm -F @acme/discord-bot lint
```

The bot's `build` loads the root `.env`, validates its T3 environment schema
(including in CI), and runs TypeScript checking. It exits with an error if required
configuration is missing or invalid, without connecting to Discord or the database.
Turbo always reruns this build so environment validation cannot be skipped by a
cached result. The bot continues to run TypeScript through `tsx`; this build does
not emit a JavaScript bundle.
