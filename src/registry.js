// ─────────────────────────────────────────────────────────────────────────────
// Registry builders
//
// Each builder converts a flat definition array into an object that the
// pipeline steps can look up at runtime.  Edit the definitions array to add or
// remove plugins — the pipeline code never needs to change.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Builds a guard registry.
 * Multiple guards can target the same category; they run in definition order.
 *
 * Definition shape:  { for: string, guard: GuardFn }
 *
 * GuardFn signature:
 *   async ({ io, socket, message, sessionStore, ...ctx }) => boolean
 *   Return true  → message handled, pipeline stops.
 *   Return false → pass through to the next guard / pipeline step.
 *
 * @param {Array<{for: string, guard: function}>} definitions
 * @returns {Record<string, function[]>}
 *
 * @example
 * const guardRegistry = buildGuardRegistry([
 *   { for: 'customer_support', guard: outsideHoursGuard },
 *   { for: 'customer_support', guard: blacklistGuard },
 * ]);
 */
export function buildGuardRegistry(definitions = []) {
    const registry = {};
    for (const { for: category, guard } of definitions) {
        (registry[category] ??= []).push(guard);
    }
    return registry;
}

/**
 * Builds a dispatcher registry.
 * Each intent maps to exactly one dispatcher function.
 * Use 'default' as the intent key to handle unrecognised intents.
 * Multiple intents can share the same dispatcher function.
 *
 * Definition shape:  { intent: string, dispatcher: DispatcherFn }
 *
 * DispatcherFn signature:
 *   async ({ io, socket, message, responseData, sessionStore, ...ctx }) => void
 *
 * @param {Array<{intent: string, dispatcher: function}>} definitions
 * @returns {Record<string, function>}
 *
 * @example
 * const dispatcherRegistry = buildDispatcherRegistry([
 *   { intent: 'booking',   dispatcher: bookingDispatcher },
 *   { intent: 'chitchat',  dispatcher: chitchatDispatcher },
 *   { intent: 'greeting',  dispatcher: chitchatDispatcher },
 *   { intent: 'default',   dispatcher: defaultDispatcher },
 * ]);
 */
export function buildDispatcherRegistry(definitions = []) {
    const registry = {};
    for (const { intent, dispatcher } of definitions) {
        registry[intent] = dispatcher;
    }
    return registry;
}

/**
 * Builds an enricher registry.
 * Multiple enrichers can target the same category; they all run and their
 * injections are collected into an array.
 *
 * Definition shape:  { for: string, enricher: EnricherFn }
 *
 * EnricherFn signature:
 *   async ({ socket, message, sessionStore, ...ctx }) => any | null
 *   Return a value  → collected into the injections array.
 *   Return null     → skipped (logged as 'skipped').
 *
 * @param {Array<{for: string, enricher: function}>} definitions
 * @returns {Record<string, function[]>}
 *
 * @example
 * const enricherRegistry = buildEnricherRegistry([
 *   { for: 'order_taking', enricher: cartHistoryEnricher },
 * ]);
 */
export function buildEnricherRegistry(definitions = []) {
    const registry = {};
    for (const { for: category, enricher } of definitions) {
        (registry[category] ??= []).push(enricher);
    }
    return registry;
}

// ─────────────────────────────────────────────────────────────────────────────
// Registry runners
//
// These are pure functions — call them from inside your pipeline steps.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Runs guards for a category sequentially.
 * The first guard that returns true stops execution and reports "handled".
 *
 * @param {function[]} guards - array from guardRegistry[category]
 * @param {object} ctx - full pipeline context
 * @returns {Promise<boolean>} true if any guard handled the message
 */
export async function runGuards(guards = [], ctx) {
    for (const guard of guards) {
        const handled = await guard(ctx);
        console.log(`[guard] ${guard.name || 'anonymous'}: ${handled ? 'handled — pipeline stopped' : 'passed'}`);
        if (handled) return true;
    }
    return false;
}

/**
 * Runs the dispatcher for the given intent.
 * Falls back to the 'default' dispatcher if no match is found.
 *
 * @param {Record<string, function>} registry - built with buildDispatcherRegistry()
 * @param {string} intent - classified intent string
 * @param {object} ctx - full pipeline context
 */
export async function runDispatcher(registry, intent, ctx) {
    const dispatcher = registry[intent] ?? registry['default'];
    console.log(`[dispatcher] ${intent}: ${dispatcher?.name ?? 'not found'}`);
    if (dispatcher) await dispatcher(ctx);
}

/**
 * Runs all enrichers for a category, collecting their injections.
 *
 * @param {function[]} enrichers - array from enricherRegistry[category]
 * @param {object} ctx - full pipeline context
 * @returns {Promise<any[]>} array of non-null injection values
 */
export async function runEnrichers(enrichers = [], ctx) {
    const injections = [];
    for (const enricher of enrichers) {
        const injection = await enricher(ctx);
        console.log(`[enricher] ${enricher.name || 'anonymous'}: ${injection != null ? 'injected' : 'skipped'}`);
        if (injection != null) injections.push(injection);
    }
    return injections;
}
