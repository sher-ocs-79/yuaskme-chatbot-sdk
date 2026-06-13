/**
 * useChatbot — React hook that manages the Socket.IO connection to a
 * @yuaskme/chatbot-sdk server.
 *
 * Install:
 *   npm install socket.io-client
 *
 * Usage:
 *   const { messages, sendMessage, isConnected, isBotTyping, customerName } = useChatbot({
 *     serverUrl:  'http://localhost:3001',
 *     identifier: 'my-workspace',
 *     language:   'english',
 *   });
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';

/**
 * @typedef {object} ChatMessage
 * @property {string}  id        — unique message ID (Date.now())
 * @property {'user'|'assistant'} role
 * @property {string}  text      — message text (may contain HTML when isHtml is true)
 * @property {boolean} [isHtml]  — true when the server sent isHtml: true
 * @property {boolean} [ephemeral] — true for name-gate prompts (not stored in history)
 */

/**
 * @typedef {object} UseChatbotOptions
 * @property {string}  serverUrl          — URL of the chatbot Socket.IO server
 * @property {string}  [chatEvent='chat'] — socket event name to emit messages on
 * @property {object}  [payload={}]       — extra fields merged into every emitted message
 *                                          (e.g. identifier, language, user_personality)
 * @property {boolean} [autoConnect=true] — connect on mount automatically
 */

/**
 * @param {UseChatbotOptions} options
 * @returns {{
 *   messages:      ChatMessage[],
 *   sendMessage:   (text: string) => void,
 *   clearMessages: () => void,
 *   isConnected:   boolean,
 *   isBotTyping:   boolean,
 *   customerName:  string | null,
 *   connect:       () => void,
 *   disconnect:    () => void,
 * }}
 */
export function useChatbot({
    serverUrl,
    chatEvent     = 'chat',
    payload       = {},
    autoConnect   = true,
}) {
    const [messages,     setMessages]     = useState([]);
    const [isConnected,  setIsConnected]  = useState(false);
    const [isBotTyping,  setIsBotTyping]  = useState(false);
    const [customerName, setCustomerName] = useState(null);

    const socketRef  = useRef(null);
    // Keep payload in a ref so sendMessage closure always sees the latest value
    const payloadRef = useRef(payload);
    useEffect(() => { payloadRef.current = payload; }, [payload]);

    const connect = useCallback(() => {
        if (socketRef.current?.connected) return;

        const socket = io(serverUrl, {
            withCredentials: true,
            autoConnect: false,
        });

        socket.on('connect', () => {
            setIsConnected(true);
            console.log('[useChatbot] connected:', socket.id);
        });

        socket.on('disconnect', (reason) => {
            setIsConnected(false);
            setIsBotTyping(false);
            console.log('[useChatbot] disconnected:', reason);
        });

        socket.on('connect_error', (err) => {
            console.error('[useChatbot] connection error:', err.message);
        });

        // Main message event — text or { message, isHtml, ephemeral }
        socket.on('message', (data) => {
            setIsBotTyping(false);

            const text   = typeof data === 'string' ? data : data?.message ?? '';
            const isHtml = typeof data === 'object' ? (data.isHtml ?? false) : false;
            const ephemeral = typeof data === 'object' ? (data.ephemeral ?? false) : false;

            if (!text) return;

            setMessages(prev => [
                ...prev,
                {
                    id:        `bot-${Date.now()}-${Math.random()}`,
                    role:      'assistant',
                    text,
                    isHtml,
                    ephemeral,
                },
            ]);
        });

        // Name gate resolved — server confirmed the customer's name
        socket.on('name_updated', ({ name }) => {
            setCustomerName(name);
        });

        // Server broadcasts workspace metadata on connect (storeType, etc.)
        socket.on('workspace_meta', (meta) => {
            console.log('[useChatbot] workspace_meta:', meta);
            // Expose via a ref or extend the hook's return value if you need it in UI
        });

        socketRef.current = socket;
        socket.connect();
    }, [serverUrl]);

    const disconnect = useCallback(() => {
        socketRef.current?.disconnect();
    }, []);

    // Auto-connect on mount
    useEffect(() => {
        if (autoConnect) connect();
        return () => {
            // Remove listeners before disconnecting so stale React state setters
            // can't fire on the orphaned socket during the disconnect event.
            socketRef.current?.removeAllListeners();
            socketRef.current?.disconnect();
        };
    }, [autoConnect, connect]);

    const sendMessage = useCallback((text) => {
        const trimmed = text?.trim();
        if (!trimmed || !socketRef.current?.connected) return;

        // Optimistically add the user message to the list
        setMessages(prev => [
            ...prev,
            {
                id:   `user-${Date.now()}-${Math.random()}`,
                role: 'user',
                text: trimmed,
            },
        ]);

        setIsBotTyping(true);

        socketRef.current.emit(chatEvent, {
            ...payloadRef.current,
            message: trimmed,
        });
    }, [chatEvent]);

    const clearMessages = useCallback(() => {
        setMessages([]);
    }, []);

    return {
        messages,
        sendMessage,
        clearMessages,
        isConnected,
        isBotTyping,
        customerName,
        connect,
        disconnect,
    };
}
