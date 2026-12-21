# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`@yuaskme/chatbot-sdk` is a **backend pipeline framework** for building real-time chatbots on Socket.IO. It was extracted from the production `yuaskme-node` chatbot system. It owns only the transport (Socket.IO) and message-routing structure — it does not include an AI provider, a database, or a widget UI. Consumers (like `yuaskme-node`, or the demo apps in `examples/`) bring their own AI classifier/responder and wire it into an ordered array of pipeline step functions.

This directory contains **two separate npm packages**:
- The SDK itself at the repo root (`package.json` name `@yuaskme/chatbot-sdk`).
- `examples/` — a standalone Express/Socket.IO demo backend, and `examples/react/` — a standalone Vite React demo frontend (the actual embeddable widget reference implementation). Each has its own `package.json`/`node_modules` and is not part of the published package.

**Where docs go:** feature, architecture and ops docs go in the sibling `yuaskme-docs` repo, not in this
repo. Keep here only what has to sit next to the code: this `CLAUDE.md` and `README.md` (the package's
npm readme).

## Commands

There are **no build, lint, or test scripts** for the SDK itself — it is plain, unbundled ESM JavaScript (`"type": "module"`), published to npm as-is via the `files` field (`index.js`, `src/`). There is no bundler config (no webpack/rollup/vite/esbuild) at the package root and no test runner configured. When asked to "build" or "test" the SDK, there is nothing to run — verify changes by reading/tracing the code or by running the example server.

To exercise it manually:

```bash
# Backend example (full pipeline: guards, enrichers, dispatchers, name gate)
cd examples && npm install && node server.js       # http://localhost:3001

# React widget example (Vite dev server)
cd examples/react && npm install && npm run dev    # http://localhost:5173
npm run build                                        # vite build, for the React demo only
```

Publishing the SDK is a plain `npm publish` from the repo root (`publishConfig.access: "public"`, peer dep `socket.io >=4.0.0`).

## Architecture

### The pipeline pattern

Every incoming socket message runs through an ordered array of `async (ctx) => ctx` step functions (`src/pipeline.js`, `runPipeline`). Each step reads/extends a shared context object and returns it; setting `ctx.done = true` stops all later steps. A step returning `null`/`undefined` throws (named after the offending step) — this is a deliberate guard against silently-swallowed steps. Steps are meant to be pure functions of `ctx`, with all cross-turn mutable state confined to `Map`s in `sessionStore` keyed by `socket.id`.

Three plugin types slot into consumer-defined pipeline steps at specific points, built via registries in `src/registry.js`:
- **Guards** (`buildGuardRegistry`, `runGuards`) — run pre-AI, per category, in registration order. First guard returning `true` stops the pipeline (message already handled). Convention: stateful guards read `sessionStore.lastIntent.get(socket.id)` to decide whether to intercept.
- **Enrichers** (`buildEnricherRegistry`, `runEnrichers`) — run pre-prompt-assembly, per category. All enrichers for a category run; non-null returns are collected into an injections array for the AI prompt.
- **Dispatchers** (`buildDispatcherRegistry`, `runDispatcher`) — run post-AI-response, keyed by intent (not category). One dispatcher per intent; falls back to the `'default'` key. Handle side effects (persist a record, emit extra UI events).

The SDK does not call guards/enrichers/dispatchers itself — the consumer's pipeline steps call `runGuards`/`runEnrichers`/`runDispatcher` explicitly and decide what `ctx.category` / `ctx.intent` means. This keeps the SDK agnostic to the AI/classification layer.

### Transport wiring

`createChatbotSocket(httpServer, config)` (`src/server.js`) is the main entry point: it creates a `socket.io` `Server`, and on every connection calls `initSocketSession`, builds a `createChatbotHandler` from the pipeline+registries+sessionStore, optionally wraps it with the name gate (`withNameGate`), attaches it to `chatEvent` (default `'chat'`), invokes `onConnection(io, socket, sessionStore)` if provided, then registers `disconnect` → `cleanupSocketSession`.

**Ordering guarantee to preserve**: `onConnection` runs *before* the SDK's own `disconnect` cleanup is registered, so any `disconnect` handler a consumer adds inside `onConnection` fires first (session data still intact), and SDK cleanup (`cleanupSocketSession` — deletes all `Map` entries for that socket) runs last. Consumers must add their own disconnect cleanup for custom session Maps inside `onConnection`, not before calling `createChatbotSocket`.

For consumers needing custom connection wiring (e.g. auth handshake before the socket handler is attached — see `examples/react/src/chatbot-client.ts` for a Bearer-key `apiKey` auth pattern), the lower-level `createChatbotHandler(io, socket, steps, registries, sessionStore, onError)` and `runPipeline(steps, initialCtx, onError)` are exported directly from `index.js`.

### Session store

`createSessionStore()` (`src/session.js`) returns a flat object of `Map`s all keyed by `socket.id` — one shared instance handles every concurrent connection with no external session infra (no Redis, no DB round-trip per message). Built-in keys mirror the `yuaskme-node` session contract exactly (see the Map list in `src/session.js` — includes `convoHistory`, `lastIntent`, `awaitingName`, `awaitingOrderConfirmation`, `pendingOrderNudgeTimers`, etc.). Consumers extend it by spreading `...createSessionStore()` and adding app-specific `Map`s (e.g. `cartItems`, `loyaltyTier`), then must pass that same instance into `createChatbotSocket({ sessionStore })` so pipeline steps and `onConnection` share it. `initSocketSession`/`cleanupSocketSession` only ever touch the SDK's own built-in Maps — custom Maps are the consumer's responsibility to seed/clean.

### Name gate

`withNameGate(socket, handler, { sessionStore, extractName, messages })` (`src/nameGate.js`) is chat-handler middleware that intercepts messages while `sessionStore.awaitingName.get(socket.id) === true`, using a consumer-supplied `extractName(text, context)` (must return `{ name, isRefusal }`) to pull a name out of free text before forwarding to the real pipeline handler. It emits `name_updated` on success. Two ways to use it: pass `extractName` directly to `createChatbotSocket` (SDK wraps every handler automatically), or call `withNameGate` manually inside `onConnection` when you need to inject dynamic context (e.g. a `business_id` resolved earlier in the connection) into the `extractName` call.

### Public API surface (`index.js`)

Everything the package exports: `createChatbotSocket`; low-level `runPipeline`, `createChatbotHandler`; registry builders/runners `buildGuardRegistry`, `buildDispatcherRegistry`, `buildEnricherRegistry`, `runGuards`, `runDispatcher`, `runEnrichers`; session `createSessionStore`, `initSocketSession`, `cleanupSocketSession`; and `withNameGate`. There is a single export path (`"."` → `./index.js`) — no subpath exports.

### Widget/embedding reference (examples/react)

`examples/react/src/chatbot-client.ts` is a framework-agnostic `ChatbotClient` class wrapping `socket.io-client` (connect/disconnect, `apiKey` Bearer auth, `onMessage`/`onTyping`/`onConnection`/`onAuthError`/`onNameUpdated` subscriptions, `sendMessage`). `examples/react/hooks/useChatbot.js` is a React hook adapting that client to component state (`messages`, `sendMessage`, `isConnected`, `isBotTyping`, `customerName`, `authError`). `examples/react/components/ChatWidget.jsx` provides both a drop-in `<ChatWidget serverUrl identifier language title placeholder />` component and a headless `ChatbotProvider`/`useChatbotContext` pair for bring-your-own-UI integration. These are reference/example code, not published as part of the npm package — a real embedding site would vendor or reimplement this client layer.

### Design intent (from README) — keep in mind when extending

The SDK intentionally does **not** own: AI/NLU (bring your own classifier/LLM call inside a pipeline step), persistence (bring your own DB inside guards/dispatchers), or the widget UI (transport + session only). It targets **persistent Socket.IO connections** specifically (not stateless webhooks) so session state can live in memory for the connection's lifetime. Guards/enrichers/dispatchers are plain testable functions — the pipeline runner itself is intentionally just a for-loop, no hidden magic.
