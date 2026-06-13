/**
 * ChatWidget — Drop-in React chat UI for a @yuaskme/chatbot-sdk server.
 *
 * Usage:
 *   <ChatWidget
 *     serverUrl="http://localhost:3001"
 *     identifier="my-workspace"
 *     language="english"
 *   />
 *
 * Props:
 *   serverUrl   {string}  URL of the chatbot Socket.IO server (required)
 *   identifier  {string}  Workspace identifier forwarded in every message payload
 *   language    {string}  Preferred response language (default: 'english')
 *   chatEvent   {string}  Socket event name (default: 'chat')
 *   placeholder {string}  Input placeholder text
 *   title       {string}  Header title
 */

import React, { useState, useRef, useEffect, createContext, useContext } from 'react';
import { useChatbot } from '../hooks/useChatbot.js';

// ── Inline styles ──────────────────────────────────────────────────────────
// Replace with your own CSS / Tailwind / CSS-in-JS as needed.
const styles = {
    launcher: {
        position:       'fixed',
        bottom:         '24px',
        right:          '24px',
        zIndex:         9999,
        fontFamily:     'system-ui, sans-serif',
        fontSize:       '14px',
    },
    button: {
        width:          '56px',
        height:         '56px',
        borderRadius:   '50%',
        background:     '#6366f1',
        border:         'none',
        cursor:         'pointer',
        display:        'flex',
        alignItems:     'center',
        justifyContent: 'center',
        boxShadow:      '0 4px 12px rgba(0,0,0,0.2)',
        color:          '#fff',
        fontSize:       '22px',
    },
    window: {
        position:       'absolute',
        bottom:         '68px',
        right:          '0',
        width:          '360px',
        height:         '520px',
        borderRadius:   '16px',
        background:     '#fff',
        boxShadow:      '0 8px 32px rgba(0,0,0,0.18)',
        display:        'flex',
        flexDirection:  'column',
        overflow:       'hidden',
    },
    header: {
        background:     '#6366f1',
        color:          '#fff',
        padding:        '14px 16px',
        display:        'flex',
        alignItems:     'center',
        justifyContent: 'space-between',
        fontWeight:     600,
        fontSize:       '15px',
    },
    statusDot: (connected) => ({
        width:          '8px',
        height:         '8px',
        borderRadius:   '50%',
        background:     connected ? '#4ade80' : '#f87171',
        display:        'inline-block',
        marginRight:    '8px',
    }),
    messages: {
        flex:           1,
        overflowY:      'auto',
        padding:        '16px',
        display:        'flex',
        flexDirection:  'column',
        gap:            '10px',
    },
    bubble: (role) => ({
        maxWidth:       '78%',
        padding:        '10px 14px',
        borderRadius:   role === 'user' ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
        background:     role === 'user' ? '#6366f1' : '#f3f4f6',
        color:          role === 'user' ? '#fff' : '#111',
        alignSelf:      role === 'user' ? 'flex-end' : 'flex-start',
        lineHeight:     '1.5',
        wordBreak:      'break-word',
    }),
    typingBubble: {
        alignSelf:      'flex-start',
        background:     '#f3f4f6',
        borderRadius:   '16px 16px 16px 4px',
        padding:        '10px 14px',
        color:          '#6b7280',
        fontSize:       '18px',
        letterSpacing:  '2px',
    },
    form: {
        display:        'flex',
        borderTop:      '1px solid #e5e7eb',
        padding:        '10px 12px',
        gap:            '8px',
    },
    input: {
        flex:           1,
        border:         '1px solid #e5e7eb',
        borderRadius:   '8px',
        padding:        '8px 12px',
        fontSize:       '14px',
        outline:        'none',
    },
    sendBtn: (disabled) => ({
        background:     disabled ? '#c7d2fe' : '#6366f1',
        color:          '#fff',
        border:         'none',
        borderRadius:   '8px',
        padding:        '8px 14px',
        cursor:         disabled ? 'not-allowed' : 'pointer',
        fontWeight:     600,
        fontSize:       '14px',
        transition:     'background 0.15s',
    }),
};

// ── Component ──────────────────────────────────────────────────────────────

export function ChatWidget({
    serverUrl,
    identifier,
    language    = 'english',
    chatEvent   = 'chat',
    placeholder = 'Type a message…',
    title       = 'Chat with us',
}) {
    const [open,  setOpen]  = useState(false);
    const [input, setInput] = useState('');
    const bottomRef         = useRef(null);

    const { messages, sendMessage, isConnected, isBotTyping, customerName } = useChatbot({
        serverUrl,
        chatEvent,
        payload: { identifier, language },
    });

    // Scroll to latest message whenever the list changes
    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, isBotTyping]);

    const handleSubmit = (e) => {
        e.preventDefault();
        const trimmed = input.trim();
        if (!trimmed) return;
        sendMessage(trimmed);
        setInput('');
    };

    const handleKeyDown = (e) => {
        // Submit on Enter, allow Shift+Enter for newlines
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit(e);
        }
    };

    const sendDisabled = !isConnected || !input.trim();

    return (
        <div style={styles.launcher}>
            {/* Floating toggle button */}
            <button
                style={styles.button}
                onClick={() => setOpen(o => !o)}
                aria-label={open ? 'Close chat' : 'Open chat'}
            >
                {open ? '✕' : '💬'}
            </button>

            {/* Chat window */}
            {open && (
                <div style={styles.window} role="dialog" aria-label="Chat window">
                    {/* Header */}
                    <div style={styles.header}>
                        <span>
                            <span style={styles.statusDot(isConnected)} />
                            {customerName ? `Hi, ${customerName}` : title}
                        </span>
                        <button
                            onClick={() => setOpen(false)}
                            style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '16px' }}
                            aria-label="Close"
                        >
                            ✕
                        </button>
                    </div>

                    {/* Message list */}
                    <div style={styles.messages} aria-live="polite">
                        {messages.length === 0 && (
                            <p style={{ color: '#9ca3af', textAlign: 'center', marginTop: '40px' }}>
                                How can we help you today?
                            </p>
                        )}

                        {messages.map((msg) => (
                            <div key={msg.id} style={styles.bubble(msg.role)}>
                                {msg.isHtml
                                    ? <span dangerouslySetInnerHTML={{ __html: msg.text }} />
                                    : msg.text
                                }
                            </div>
                        ))}

                        {isBotTyping && (
                            <div style={styles.typingBubble} aria-label="Bot is typing">
                                ●●●
                            </div>
                        )}

                        <div ref={bottomRef} />
                    </div>

                    {/* Input form */}
                    <form onSubmit={handleSubmit} style={styles.form}>
                        <input
                            style={styles.input}
                            value={input}
                            onChange={e => setInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder={isConnected ? placeholder : 'Connecting…'}
                            disabled={!isConnected}
                            aria-label="Message input"
                            autoFocus
                        />
                        <button
                            type="submit"
                            style={styles.sendBtn(sendDisabled)}
                            disabled={sendDisabled}
                            aria-label="Send message"
                        >
                            Send
                        </button>
                    </form>
                </div>
            )}
        </div>
    );
}

// ── Headless variant ───────────────────────────────────────────────────────
// Use ChatbotProvider + useChatbotContext when you want to build your own UI
// but still use the hook through React context.

const ChatbotContext = createContext(null);

export function ChatbotProvider({ children, serverUrl, chatEvent = 'chat', payload = {} }) {
    const chatbot = useChatbot({ serverUrl, chatEvent, payload });
    return (
        <ChatbotContext.Provider value={chatbot}>
            {children}
        </ChatbotContext.Provider>
    );
}

export function useChatbotContext() {
    const ctx = useContext(ChatbotContext);
    if (!ctx) throw new Error('useChatbotContext must be used inside <ChatbotProvider>');
    return ctx;
}
