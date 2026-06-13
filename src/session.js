/**
 * Creates a fresh session store for use across all socket connections.
 * Each Map is keyed by socket.id so a single store instance handles
 * many concurrent connections without state collisions.
 *
 * Call createSessionStore() once at server startup and pass the result
 * into createChatbotSocket() or createChatbotHandler().
 *
 * Built-in keys mirror the yuaskme-node session contract.
 * Add any application-specific Maps to the returned object before use.
 *
 * @returns {SessionStore}
 */
export function createSessionStore() {
    return {
        // Conversation history sent to the AI on each turn (user messages only)
        convoHistory:    new Map(),

        // All messages (user + assistant) buffered until disconnect for persistence
        allMessages:     new Map(),

        // Rolling window of recent assistant responses for deduplication
        prevResponses:   new Map(),

        // Last assistant message (for guard access)
        lastResponse:    new Map(),

        // Intent classified on the previous turn — used by stateful guards
        lastIntent:      new Map(),

        // Resolved customer / user ID
        userId:          new Map(),

        // Customer display name (collected via name gate or nameChangeGuard)
        userName:        new Map(),

        // Workspace / business identifier (set during context load)
        identifiers:     new Map(),

        // Active transaction / order ID
        transactionId:   new Map(),

        // Chat surface type ('widget' | 'web' | 'bot' | custom)
        chatType:        new Map(),

        // True while the pipeline is waiting for the user to provide their name
        awaitingName:    new Map(),

        // Active chat session document ID (for session-level persistence)
        currentSessionId: new Map(),

        // Guest session token (guest-mode sockets only)
        guestSessionToken: new Map(),

        // Rooms / availability options cached after an availability fetch
        availabilityRooms: new Map(),

        // External context (e.g. current order state) synced from the host page
        externalContext: new Map(),

        // True while the pipeline is waiting for the user to confirm their order
        awaitingOrderConfirmation: new Map(),

        // True while the pipeline is waiting for payment confirmation
        awaitingOrderPayment: new Map(),

        // True while the pipeline is waiting for a reservation cancellation ref
        awaitingCancellationRef: new Map(),

        // True while the pipeline is waiting for reservation confirmation
        awaitingReservationConfirmation: new Map(),

        // True while the pipeline is waiting for human-assistance confirmation
        awaitingHumanAssistanceConfirmation: new Map(),

        // setTimeout IDs for pending-order nudge reminders — cleared on confirm
        pendingOrderNudgeTimers: new Map(),

        // Whether upsell has been attempted this session
        upselled: new Map(),

        // Whether the user has pressed the human-assistance button
        pressedAssistance: new Map(),
    };
}

/**
 * Initialises per-socket state in the session store when a socket connects.
 * Call this at the top of your connection handler.
 *
 * @param {SessionStore} store
 * @param {string} socketId
 */
export function initSocketSession(store, socketId) {
    store.convoHistory.set(socketId, []);
    store.allMessages.set(socketId, []);
    store.prevResponses.set(socketId, []);
    store.awaitingName.set(socketId, false);
    store.upselled.set(socketId, false);
    store.pressedAssistance.set(socketId, false);
}

/**
 * Cleans up all per-socket state from the session store when a socket disconnects.
 *
 * @param {SessionStore} store
 * @param {string} socketId
 */
export function cleanupSocketSession(store, socketId) {
    for (const value of Object.values(store)) {
        if (value instanceof Map) value.delete(socketId);
    }
}
