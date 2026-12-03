'use client';

import AiMentorChatSkeleton from '@/components/skeletons/AiMentorChatSkeleton';
import MarkdownContent from '@/components/ai/MarkdownContent';
import TypingIndicator from '@/components/ai/TypingIndicator';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  formatMentorSessionTitle,
  groupSessionsByRecency,
  MENTOR_SESSION_STORAGE_KEY,
  type MentorMessageItem,
  type MentorSessionSummary,
} from '@/lib/ai/chatUtils';
import { notify } from '@/lib/toast';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { useAppStore } from '@/store/useAppStore';
import {
  CheckCircle,
  ChevronDown,
  Compass,
  Copy,
  FileText,
  Languages,
  Maximize2,
  Menu,
  MessageSquareCode,
  Mic,
  MicOff,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

let localMsgCounter = 0;

function createLocalMessageId(prefix: string): string {
  localMsgCounter += 1;
  return `${prefix}-${localMsgCounter}`;
}

interface StoredMentorNavState {
  loginEpoch: string;
  activeSessionId: string | null;
}

const SUGGESTED_PROMPTS = [
  {
    label: 'Review my skill gaps',
    value: 'What are my top missing skills right now and how should I close them?',
  },
  {
    label: 'Next milestone tips',
    value: 'What should I focus on next in my active project milestone?',
  },
  {
    label: 'Architecture feedback',
    value: 'How can I structure tests and error handling for my current project?',
  },
];

function readStoredNavState(): StoredMentorNavState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(MENTOR_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMentorNavState>;
    if (typeof parsed.loginEpoch !== 'string') return null;
    return {
      loginEpoch: parsed.loginEpoch,
      activeSessionId:
        typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : null,
    };
  } catch {
    return null;
  }
}

function writeStoredNavState(state: StoredMentorNavState | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!state) {
      window.sessionStorage.removeItem(MENTOR_SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(MENTOR_SESSION_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
}

interface SidebarContentProps {
  sessions: MentorSessionSummary[];
  activeSessionId: string | null;
  isLoadingList: boolean;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, nextTitle: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onCloseDrawer?: () => void;
}

function SidebarContent({
  sessions,
  activeSessionId,
  isLoadingList,
  onNewChat,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onCloseDrawer,
}: SidebarContentProps) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const grouped = useMemo(() => groupSessionsByRecency(sessions), [sessions]);

  const submitRename = async (id: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    setBusyId(id);
    try {
      await onRenameSession(id, trimmed);
      setRenamingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (id: string) => {
    setBusyId(id);
    try {
      await onDeleteSession(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div
        className="p-4 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <Button
          variant="glow"
          className="flex-1 text-xs h-10 min-h-[40px] cursor-pointer"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={() => {
            onNewChat();
            onCloseDrawer?.();
          }}
        >
          New chat
        </Button>
        {onCloseDrawer && (
          <button
            type="button"
            onClick={onCloseDrawer}
            aria-label="Close sessions drawer"
            className="p-2 text-slate-400 hover:text-white rounded-lg bg-white/5 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        {isLoadingList ? (
          <div className="px-3 py-4 text-xs text-slate-500">Loading chats...</div>
        ) : grouped.length === 0 ? (
          <div className="px-3 py-4 text-xs text-slate-500">
            Past conversations will appear here after your first message.
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                {group.label}
              </div>
              {group.sessions.map((s) => {
                const isActive = activeSessionId === s.id;
                const isRenaming = renamingId === s.id;
                const isConfirmingDelete = confirmDeleteId === s.id;
                const isMenuOpen = menuOpenId === s.id;

                if (isConfirmingDelete) {
                  return (
                    <div
                      key={s.id}
                      className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 space-y-2"
                    >
                      <p className="text-[11px] font-semibold text-rose-200 truncate">
                        Delete &ldquo;{s.title}&rdquo;?
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === s.id}
                          onClick={() => void confirmDelete(s.id)}
                          className="flex-1 rounded-lg bg-rose-600 hover:bg-rose-500 px-2 py-1 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 px-2 py-1 text-[11px] text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                if (isRenaming) {
                  return (
                    <form
                      key={s.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitRename(s.id);
                      }}
                      className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-2 space-y-1.5"
                    >
                      <input
                        autoFocus
                        value={renameValue}
                        aria-label="Rename chat title"
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setRenamingId(null);
                          }
                        }}
                        className="w-full rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-2 py-1 text-xs text-white focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          className="rounded-md px-2 py-0.5 text-[10px] text-slate-300 hover:bg-white/10 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busyId === s.id}
                          className="rounded-md bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 text-[10px] font-bold text-white cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={s.id}
                    className={`relative flex items-center justify-between px-2.5 py-2 rounded-xl group text-xs font-medium transition-colors ${
                      isActive ? 'bg-indigo-600/15 text-indigo-300' : 'hover:bg-indigo-500/5'
                    }`}
                    style={!isActive ? { color: 'var(--text-secondary)' } : {}}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        onSelectSession(s.id);
                        onCloseDrawer?.();
                      }}
                      className="flex items-center space-x-2 truncate pr-2 flex-1 text-left cursor-pointer"
                    >
                      <MessageSquareCode className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{s.title}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`Chat options for ${s.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpenId((prev) => (prev === s.id ? null : s.id));
                      }}
                      className={`p-1 rounded-md hover:bg-white/10 transition-opacity cursor-pointer shrink-0 ${
                        isMenuOpen ? 'opacity-100 text-white' : 'opacity-60 sm:opacity-0 sm:group-hover:opacity-100'
                      }`}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>

                    {isMenuOpen && (
                      <div
                        className="absolute right-2 top-9 z-30 w-32 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] shadow-2xl overflow-hidden py-1"
                        onMouseLeave={() => setMenuOpenId(null)}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenId(null);
                            setRenameValue(s.title);
                            setRenamingId(s.id);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-white/10 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenId(null);
                            setConfirmDeleteId(s.id);
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </>
  );
}

export default function AiMentorChatPage() {
  const {
    isReadingMode,
    activeReadingMessageId,
    setReadingMode,
    translateLanguage,
    setTranslateLanguage,
    isGenerating,
    setIsGenerating,
    activeMentorSessionId,
    setActiveMentorSessionId,
    mentorLoginEpoch,
    setMentorLoginEpoch,
    mentorSessions,
    setMentorSessions,
    mentorMessagesBySession,
    setMentorMessagesForSession,
  } = useAppStore();

  const [mounted, setMounted] = useState(false);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [failedTurn, setFailedTurn] = useState<{
    sessionId: string | null;
    messagesPayload: Array<{ role: 'user' | 'assistant'; content: string }>;
    regenerate?: boolean;
    retryLastUserMessage?: boolean;
  } | null>(null);

  // Ephemeral unsaved draft messages while user starts a fresh chat before first response finishes
  const [draftMessages, setDraftMessages] = useState<MentorMessageItem[]>([]);
  const draftMessagesRef = useRef<MentorMessageItem[]>([]);
  const updateDraftMessages = useCallback(
    (
      updater:
        | MentorMessageItem[]
        | ((prev: MentorMessageItem[]) => MentorMessageItem[]),
    ) => {
      const next =
        typeof updater === 'function' ? updater(draftMessagesRef.current) : updater;
      draftMessagesRef.current = next;
      setDraftMessages(next);
    },
    [],
  );
  const [inputMessage, setInputMessage] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<{ name: string; size: string } | null>(null);
  const [isLangMenuOpen, setIsLangMenuOpen] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollAnchorRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);

  const sessions = useMemo(() => mentorSessions ?? [], [mentorSessions]);
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeMentorSessionId) ?? null,
    [sessions, activeMentorSessionId],
  );
  const activeMessages: MentorMessageItem[] = useMemo(() => {
    if (!activeMentorSessionId) return draftMessages;
    return mentorMessagesBySession[activeMentorSessionId] ?? [];
  }, [activeMentorSessionId, mentorMessagesBySession, draftMessages]);

  const loadSessionMessages = useCallback(
    async (sessionId: string) => {
      if (useAppStore.getState().mentorMessagesBySession[sessionId]) {
        return;
      }
      setIsLoadingMessages(true);
      setChatError(null);
      try {
        const res = await fetch(`/api/chat/${encodeURIComponent(sessionId)}`);
        if (!res.ok) {
          throw new Error('Unable to load chat messages.');
        }
        const json = (await res.json()) as {
          session?: {
            messages?: Array<{
              id: string;
              role: string;
              content: string;
              createdAt: string;
            }>;
          };
        };
        const mapped: MentorMessageItem[] = (json.session?.messages ?? []).map((m) => ({
          id: m.id,
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.content,
          createdAt: m.createdAt,
        }));
        setMentorMessagesForSession(sessionId, mapped);
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Unable to load chat messages.');
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [setMentorMessagesForSession],
  );

  // Initial session-list load: detects new login via loginEpoch and keeps current session across navigation.
  useEffect(() => {
    let active = true;

    const loadSessions = async () => {
      try {
        const res = await fetch('/api/chat');
        if (!res.ok) throw new Error('Unable to load chat history.');
        const json = (await res.json()) as {
          sessions?: MentorSessionSummary[];
          loginEpoch?: string;
        };
        if (!active) return;

        const fetchedSessions = Array.isArray(json.sessions) ? json.sessions : [];
        const serverEpoch = json.loginEpoch ?? 'default';
        setMentorSessions(fetchedSessions);

        const stored = readStoredNavState();
        const storeEpoch = useAppStore.getState().mentorLoginEpoch;
        const storeActiveId = useAppStore.getState().activeMentorSessionId;

        const isSameLogin =
          (storeEpoch && storeEpoch === serverEpoch) ||
          (stored && stored.loginEpoch === serverEpoch);

        if (!isSameLogin) {
          // New login -> always start fresh, empty chat with zero DB writes.
          setMentorLoginEpoch(serverEpoch);
          setActiveMentorSessionId(null);
          writeStoredNavState({ loginEpoch: serverEpoch, activeSessionId: null });
        } else {
          const preservedId =
            storeEpoch === serverEpoch ? storeActiveId : stored?.activeSessionId ?? null;
          const stillExists =
            preservedId && fetchedSessions.some((s) => s.id === preservedId);
          const resolvedId = stillExists ? preservedId : null;
          setMentorLoginEpoch(serverEpoch);
          setActiveMentorSessionId(resolvedId);
          writeStoredNavState({ loginEpoch: serverEpoch, activeSessionId: resolvedId });

          if (resolvedId) {
            void loadSessionMessages(resolvedId);
          }
        }
      } catch (err) {
        if (active) {
          setChatError(err instanceof Error ? err.message : 'Unable to load chat history.');
        }
      } finally {
        if (active) {
          setIsLoadingSessions(false);
          setMounted(true);
        }
      }
    };

    void loadSessions();
    return () => {
      active = false;
    };
  }, [
    loadSessionMessages,
    setActiveMentorSessionId,
    setMentorLoginEpoch,
    setMentorSessions,
  ]);

  // Voice input via Web Speech API
  const {
    isListening,
    isSupported: speechSupported,
    start: startListening,
    stop: stopListening,
  } = useSpeechRecognition({
    onResult: (text, isFinal) => {
      setInputMessage((prev) => {
        const base = prev.trimEnd();
        if (isFinal) {
          return base ? `${base} ${text}` : text;
        }
        return text;
      });
    },
    onError: (msg) => {
      notify.error(msg);
    },
  });

  // Smart auto-scroll: only scroll down when user has not scrolled up.
  useEffect(() => {
    if (shouldAutoScrollRef.current) {
      scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages, isGenerating]);

  const handleContainerScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
  };

  const handleCopyMessage = async (text: string, id: string) => {
    try {
      await copyTextToClipboard(text);
      setCopiedId(id);
      notify.success('Copied to clipboard');
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      notify.error('Could not copy message');
    }
  };

  const handleNewChat = () => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
    }
    setActiveMentorSessionId(null);
    updateDraftMessages([]);
    setChatError(null);
    setFailedTurn(null);
    shouldAutoScrollRef.current = true;
    const epoch = mentorLoginEpoch ?? 'default';
    writeStoredNavState({ loginEpoch: epoch, activeSessionId: null });
  };

  const handleSelectSession = (id: string) => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
    }
    setActiveMentorSessionId(id);
    updateDraftMessages([]);
    setChatError(null);
    setFailedTurn(null);
    shouldAutoScrollRef.current = true;
    const epoch = mentorLoginEpoch ?? 'default';
    writeStoredNavState({ loginEpoch: epoch, activeSessionId: id });
    void loadSessionMessages(id);
  };

  const handleRenameSession = async (id: string, nextTitle: string) => {
    const res = await fetch(`/api/chat/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: nextTitle }),
    });
    const json = (await res.json().catch(() => null)) as {
      title?: string;
      error?: string;
    } | null;
    if (!res.ok) {
      notify.error(json?.error || 'Could not rename chat.');
      return;
    }
    const finalTitle = json?.title || nextTitle;
    setMentorSessions((prev) =>
      (prev ?? []).map((s) => (s.id === id ? { ...s, title: finalTitle } : s)),
    );
  };

  const handleDeleteSession = async (id: string) => {
    const res = await fetch(`/api/chat/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      notify.error('Could not delete chat.');
      return;
    }
    setMentorSessions((prev) => (prev ?? []).filter((s) => s.id !== id));
    if (activeMentorSessionId === id) {
      handleNewChat();
    }
  };

  const streamReply = async (params: {
    sessionId: string | null;
    messagesPayload: Array<{ role: 'user' | 'assistant'; content: string }>;
    assistantPlaceholderId: string;
    regenerate?: boolean;
    retryLastUserMessage?: boolean;
  }) => {
    const {
      sessionId,
      messagesPayload,
      assistantPlaceholderId,
      regenerate,
      retryLastUserMessage,
    } = params;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);
    setChatError(null);
    setFailedTurn(null);

    let workingSessionId = sessionId;

    const updateAssistantText = (targetSessId: string | null, nextText: string) => {
      if (targetSessId) {
        setMentorMessagesForSession(targetSessId, (prev) =>
          prev.map((m) => (m.id === assistantPlaceholderId ? { ...m, content: nextText } : m)),
        );
      } else {
        updateDraftMessages((prev) =>
          prev.map((m) => (m.id === assistantPlaceholderId ? { ...m, content: nextText } : m)),
        );
      }
    };

    const removeEmptyPlaceholder = (targetSessId: string | null) => {
      if (targetSessId) {
        setMentorMessagesForSession(targetSessId, (prev) =>
          prev.filter((m) => !(m.id === assistantPlaceholderId && !m.content.trim())),
        );
      } else {
        updateDraftMessages((prev) =>
          prev.filter((m) => !(m.id === assistantPlaceholderId && !m.content.trim())),
        );
      }
    };

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          sessionId,
          messages: messagesPayload,
          translateLanguage,
          regenerate,
          retryLastUserMessage,
        }),
      });

      const headerSessionId = response.headers.get('X-Mentor-Session-Id');
      const headerSessionTitleRaw = response.headers.get('X-Mentor-Session-Title');
      const headerTitle = headerSessionTitleRaw
        ? decodeURIComponent(headerSessionTitleRaw)
        : formatMentorSessionTitle(messagesPayload[0]?.content ?? 'Mentor chat');

      if (!workingSessionId && headerSessionId) {
        workingSessionId = headerSessionId;
        const nowIso = new Date().toISOString();
        setActiveMentorSessionId(headerSessionId);
        const epoch = mentorLoginEpoch ?? 'default';
        writeStoredNavState({ loginEpoch: epoch, activeSessionId: headerSessionId });

        setMentorSessions((prev) => {
          const existing = prev ?? [];
          if (existing.some((s) => s.id === headerSessionId)) return existing;
          return [
            {
              id: headerSessionId,
              title: headerTitle,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            ...existing,
          ];
        });

        const snapshot = draftMessagesRef.current;
        if (snapshot.length > 0) {
          setMentorMessagesForSession(headerSessionId, snapshot);
        }
        updateDraftMessages([]);
      } else if (workingSessionId) {
        const nowIso = new Date().toISOString();
        setMentorSessions((prev) =>
          (prev ?? []).map((s) =>
            s.id === workingSessionId ? { ...s, updatedAt: nowIso } : s,
          ),
        );
      }

      if (response.status === 429) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: string;
          sessionId?: string | null;
        } | null;
        const msg = errBody?.error || 'Rate limit exceeded. Please wait a minute and retry.';
        throw new Error(msg);
      }

      if (!response.ok || !response.body) {
        const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
        const msg = errBody?.error || 'Sorry, something went wrong generating a response.';
        throw new Error(msg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let aiContent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        aiContent += decoder.decode(value, { stream: true });
        updateAssistantText(workingSessionId, aiContent);
      }

      // Flush final decoder bytes
      const trailing = decoder.decode();
      if (trailing) {
        aiContent += trailing;
        updateAssistantText(workingSessionId, aiContent);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        removeEmptyPlaceholder(workingSessionId);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to reach AI mentor. Please try again.';
      notify.error(message);
      setChatError(message);
      removeEmptyPlaceholder(workingSessionId);
      setFailedTurn({
        sessionId: workingSessionId,
        messagesPayload,
        regenerate,
        retryLastUserMessage: Boolean(workingSessionId),
      });
    } finally {
      abortControllerRef.current = null;
      setIsGenerating(false);
    }
  };

  const sendPrompt = async (rawPrompt?: string) => {
    const clean = (rawPrompt ?? inputMessage).trim();
    if ((!clean && !attachment) || isGenerating) return;

    const userText = clean || `Sent attachment: ${attachment?.name}`;
    const nowIso = new Date().toISOString();
    const userMsg: MentorMessageItem = {
      id: createLocalMessageId('msg-usr'),
      role: 'user',
      content: userText,
      createdAt: nowIso,
    };
    const aiMsgId = createLocalMessageId('msg-ai');
    const aiPlaceholder: MentorMessageItem = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      createdAt: nowIso,
    };

    const currentHistory = activeMentorSessionId
      ? mentorMessagesBySession[activeMentorSessionId] ?? []
      : draftMessages;

    const apiMessages = [...currentHistory, userMsg]
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    shouldAutoScrollRef.current = true;
    if (activeMentorSessionId) {
      setMentorMessagesForSession(activeMentorSessionId, (prev) => [
        ...prev,
        userMsg,
        aiPlaceholder,
      ]);
    } else {
      updateDraftMessages((prev) => [...prev, userMsg, aiPlaceholder]);
    }

    if (!rawPrompt) {
      setInputMessage('');
      setAttachment(null);
    }

    await streamReply({
      sessionId: activeMentorSessionId,
      messagesPayload: apiMessages,
      assistantPlaceholderId: aiMsgId,
    });
  };

  const handleRegenerate = async () => {
    if (isGenerating || activeMessages.length === 0) return;

    const lastUserIdx = [...activeMessages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const cutoff = activeMessages.length - 1 - lastUserIdx;
    const historyUpToLastUser = activeMessages.slice(0, cutoff + 1);

    const aiMsgId = createLocalMessageId('msg-ai');
    const aiPlaceholder: MentorMessageItem = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };

    shouldAutoScrollRef.current = true;
    if (activeMentorSessionId) {
      setMentorMessagesForSession(activeMentorSessionId, [...historyUpToLastUser, aiPlaceholder]);
    } else {
      updateDraftMessages([...historyUpToLastUser, aiPlaceholder]);
    }

    await streamReply({
      sessionId: activeMentorSessionId,
      messagesPayload: historyUpToLastUser.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      assistantPlaceholderId: aiMsgId,
      regenerate: true,
    });
  };

  const handleRetryFailed = async () => {
    if (!failedTurn || isGenerating) return;
    const aiMsgId = createLocalMessageId('msg-ai');
    const aiPlaceholder: MentorMessageItem = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };
    const targetId = failedTurn.sessionId;
    shouldAutoScrollRef.current = true;
    if (targetId) {
      setMentorMessagesForSession(targetId, (prev) => [...prev, aiPlaceholder]);
    } else {
      updateDraftMessages((prev) => [...prev, aiPlaceholder]);
    }

    await streamReply({
      sessionId: targetId,
      messagesPayload: failedTurn.messagesPayload,
      assistantPlaceholderId: aiMsgId,
      regenerate: failedTurn.regenerate,
      retryLastUserMessage: failedTurn.retryLastUserMessage,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendPrompt();
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setAttachment({
        name: file.name,
        size: `${Math.round(file.size / 1024)} KB`,
      });
    }
  };

  if (isLoadingSessions || !mounted) {
    return <AiMentorChatSkeleton />;
  }

  // Distraction-free Reading Mode
  if (isReadingMode && activeReadingMessageId) {
    const readingMsg = activeMessages.find((m) => m.id === activeReadingMessageId);
    if (readingMsg) {
      return (
        <div className="flex flex-col min-h-screen w-full px-6 sm:px-4 relative bg-[var(--background)] text-[var(--text-primary)] overflow-y-auto">
          <div className="dark:hidden absolute top-[10%] left-[10%] w-[250px] sm:w-[350px] h-[250px] sm:h-[350px] rounded-full bg-indigo-600/5 blur-[100px] sm:blur-[120px] pointer-events-none" />
          <div className="dark:hidden absolute bottom-[10%] right-[10%] w-[250px] sm:w-[350px] h-[250px] sm:h-[350px] rounded-full bg-purple-600/5 blur-[100px] sm:blur-[120px] pointer-events-none" />

          <header className="sticky top-0 z-30 flex items-center justify-between px-4 sm:px-8 py-3 sm:py-5 backdrop-blur-md border-b border-[var(--border-subtle)] bg-[var(--surface-primary)]/90">
            <div className="flex items-center space-x-2.5 sm:space-x-3.5">
              <div className="p-2 sm:p-2.5 bg-indigo-500/15 rounded-xl sm:rounded-2xl text-indigo-400 border border-indigo-500/20 shadow-md">
                <Compass className="w-4 h-4 sm:w-5 sm:h-5 animate-pulse" />
              </div>
              <div>
                <h2 className="text-xs sm:text-sm font-extrabold tracking-tight text-white">
                  AI Mentor Reading Focus
                </h2>
                <p className="text-[9px] sm:text-[10px] text-slate-400">
                  Distraction-free deep study mode
                </p>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              className="h-9 sm:h-10 px-3 sm:px-4 rounded-xl text-xs font-semibold cursor-pointer border-white/10 hover:border-indigo-500/30"
              onClick={() => setReadingMode(false, null)}
              leftIcon={<Minimize2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            >
              <span className="hidden sm:inline">Exit Reading Mode</span>
              <span className="sm:hidden">Exit</span>
            </Button>
          </header>

          <main className="flex-grow max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-16 relative z-10">
            <div className="space-y-6 sm:space-y-8">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pb-4 border-b border-white/5">
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-1 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 font-mono font-semibold text-[10px] sm:text-xs">
                    AI Assistant
                  </span>
                  <span>&bull;</span>
                  <span className="text-[11px] sm:text-xs">
                    {activeSession?.title || 'Mentor Response'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyMessage(readingMsg.content, readingMsg.id)}
                  className="flex items-center space-x-1 hover:text-white transition-colors cursor-pointer text-[11px]"
                >
                  {copiedId === readingMsg.id ? (
                    <>
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Content</span>
                    </>
                  )}
                </button>
              </div>

              <article className="max-w-none">
                <MarkdownContent content={readingMsg.content} />
              </article>
            </div>
          </main>
        </div>
      );
    }
  }

  const lastMessage = activeMessages[activeMessages.length - 1];
  const headerTitle =
    activeSession?.title ||
    (draftMessages[0]?.role === 'user'
      ? formatMentorSessionTitle(draftMessages[0].content)
      : 'AI Mentor');

  return (
    <div
      className="flex h-[calc(100vh-6rem)] min-h-[500px] border rounded-2xl sm:rounded-3xl overflow-x-hidden glass-panel relative"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {/* Left Desktop Panel: Grouped Session History */}
      <aside
        className="hidden md:flex flex-col w-64 border-r h-full shrink-0"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-secondary)',
        }}
      >
        <SidebarContent
          sessions={sessions}
          activeSessionId={activeMentorSessionId}
          isLoadingList={isLoadingSessions}
          onNewChat={handleNewChat}
          onSelectSession={handleSelectSession}
          onRenameSession={handleRenameSession}
          onDeleteSession={handleDeleteSession}
        />
      </aside>

      {/* Mobile Drawer / Sidebar */}
      {showMobileSidebar && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={() => setShowMobileSidebar(false)}
          />
          <div
            className="relative w-72 max-w-[82vw] h-full border-r flex flex-col shadow-2xl z-10"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-secondary)',
            }}
          >
            <SidebarContent
              sessions={sessions}
              activeSessionId={activeMentorSessionId}
              isLoadingList={isLoadingSessions}
              onNewChat={handleNewChat}
              onSelectSession={handleSelectSession}
              onRenameSession={handleRenameSession}
              onDeleteSession={handleDeleteSession}
              onCloseDrawer={() => setShowMobileSidebar(false)}
            />
          </div>
        </div>
      )}

      {/* Right panel: Active Chat Window */}
      <div className="flex-1 flex flex-col justify-between h-full bg-transparent relative min-w-0">
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileUpload}
          className="hidden"
        />

        {/* Top Header */}
        <div
          className="h-16 sm:h-18 border-b px-3 sm:px-6 flex items-center justify-between shrink-0 gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
            <button
              type="button"
              className="md:hidden p-2 -ml-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer shrink-0"
              onClick={() => setShowMobileSidebar(true)}
              aria-label="Open sessions drawer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden sm:flex w-8 h-8 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 items-center justify-center shrink-0">
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                className="text-xs sm:text-sm font-bold truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {headerTitle}
              </h3>
              <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                Context: Active Project, Missing Skills &amp; Readiness
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 sm:space-x-3 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsLangMenuOpen((prev) => !prev)}
                title="Translate AI responses"
                className={`flex items-center space-x-1 px-2.5 sm:px-3.5 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all border cursor-pointer ${
                  translateLanguage
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-white/5 text-slate-400 border-white/10 hover:bg-white/10 hover:text-slate-300'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {translateLanguage ? translateLanguage.toUpperCase() : 'TRANSLATE'}
                </span>
                <ChevronDown className="w-3 h-3" />
              </button>

              {isLangMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-36 sm:w-40 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-bg)] shadow-2xl overflow-hidden z-30"
                  onMouseLeave={() => setIsLangMenuOpen(false)}
                >
                  {[
                    { label: 'English (Off)', value: null },
                    { label: 'Telugu', value: 'Telugu' },
                    { label: 'Hindi', value: 'Hindi' },
                  ].map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => {
                        setTranslateLanguage(option.value);
                        setIsLangMenuOpen(false);
                      }}
                      className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                        translateLanguage === option.value
                          ? 'bg-emerald-500/10 text-emerald-300 font-semibold'
                          : 'text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Badge variant="glow" className="hidden lg:inline-flex text-[10px] font-mono">
              ONLINE
            </Badge>
          </div>
        </div>

        {/* Scrollable Messages / Welcome Screen */}
        <div
          ref={scrollContainerRef}
          onScroll={handleContainerScroll}
          className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-4 sm:space-y-6"
        >
          {isLoadingMessages ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Loading conversation messages...
            </div>
          ) : activeMessages.length === 0 ? (
            <div className="flex flex-col items-center justify-center min-h-[300px] h-full max-w-xl mx-auto text-center space-y-6 py-8">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 text-indigo-400 flex items-center justify-center">
                <Compass className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-white">
                  What are we working on today?
                </h2>
                <p className="text-xs sm:text-sm text-slate-400">
                  Ask about your active project, missing skills, architecture decisions, or test feedback.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt.label}
                    type="button"
                    onClick={() => void sendPrompt(prompt.value)}
                    className="rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 hover:border-indigo-500/30 p-3.5 text-left transition-all cursor-pointer space-y-1"
                  >
                    <span className="block text-xs font-bold text-white">{prompt.label}</span>
                    <span className="block text-[11px] text-slate-400 line-clamp-2">
                      {prompt.value}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            activeMessages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLast = idx === activeMessages.length - 1;
              const isWaitingForFirstToken =
                !isUser && !msg.content.trim() && isGenerating && isLast;

              if (isWaitingForFirstToken) {
                return (
                  <div key={msg.id} className="flex space-x-3 justify-start">
                    <TypingIndicator />
                  </div>
                );
              }

              if (!isUser && !msg.content.trim()) {
                return null;
              }

              return (
                <div
                  key={msg.id}
                  className={`flex space-x-2 sm:space-x-4 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
                      <Compass className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                  )}

                  <div className="max-w-[85%] sm:max-w-2xl space-y-1.5 min-w-0">
                    <div
                      className={`relative p-3.5 sm:p-4 rounded-2xl text-xs sm:text-sm leading-relaxed break-words ${
                        isUser
                          ? 'bg-indigo-600/15 text-indigo-200 border border-indigo-500/20 rounded-tr-none ml-auto'
                          : 'border rounded-tl-none pr-9 sm:pr-10'
                      }`}
                      style={
                        !isUser
                          ? {
                              backgroundColor: 'var(--hover-bg-strong)',
                              borderColor: 'var(--border-medium)',
                              color: 'var(--text-secondary)',
                            }
                          : {}
                      }
                    >
                      {!isUser && (
                        <button
                          type="button"
                          onClick={() => setReadingMode(true, msg.id)}
                          className="absolute top-2.5 right-2.5 p-1.5 rounded-lg border border-white/5 hover:border-indigo-500/30 bg-white/5 hover:bg-indigo-500/10 text-slate-400 hover:text-indigo-400 transition-all cursor-pointer"
                          title="Open in distraction-free Reading Mode"
                        >
                          <Maximize2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}

                      {isUser ? (
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                      ) : (
                        <MarkdownContent
                          content={msg.content}
                          isStreaming={Boolean(isGenerating && isLast)}
                        />
                      )}
                    </div>

                    {!isUser && !(isGenerating && isLast) && (
                      <div className="flex items-center gap-2 pl-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg.content, msg.id)}
                          aria-label="Copy assistant response"
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <CheckCircle className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        {isLast && lastMessage?.role === 'assistant' && (
                          <button
                            type="button"
                            onClick={() => void handleRegenerate()}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {isUser && (
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[var(--panel-bg)] border border-[var(--panel-border)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
                      <UserIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {chatError && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3">
              <span>{chatError}</span>
              {failedTurn && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRetryFailed()}
                  leftIcon={<RotateCcw className="w-3 h-3" />}
                >
                  Retry
                </Button>
              )}
            </div>
          )}

          <div ref={scrollAnchorRef} />
        </div>

        {/* Input Bar */}
        <div
          className="p-3 sm:p-3 border-t space-y-2 bg-[var(--surface-primary)] backdrop-blur-md shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {attachment && (
            <div className="flex items-center space-x-2 p-2 bg-indigo-500/10 border border-indigo-500/20 rounded-xl text-xs text-indigo-300 w-fit">
              <FileText className="w-4 h-4" />
              <span className="font-semibold truncate max-w-[150px] sm:max-w-[200px]">
                {attachment.name}
              </span>
              <span className="text-[10px] text-slate-400">({attachment.size})</span>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                className="p-0.5 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center space-x-2 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl sm:rounded-2xl p-1.5 sm:px-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
              title="Attach File"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={isListening ? 'Listening...' : 'Ask your AI Mentor...'}
              rows={1}
              className="flex-1 bg-transparent border-none text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none resize-none max-h-28 py-2"
            />

            {speechSupported && (
              <button
                type="button"
                onClick={isListening ? stopListening : startListening}
                className={`p-2 rounded-lg transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center ${
                  isListening
                    ? 'bg-rose-500/20 text-rose-400 animate-pulse'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
                title={isListening ? 'Stop Listening' : 'Voice Input'}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}

            {isGenerating ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => abortControllerRef.current?.abort()}
                aria-label="Stop generating"
                className="h-9 sm:h-10 px-3 text-xs font-semibold rounded-lg cursor-pointer min-h-[36px] border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                leftIcon={<Square className="w-3.5 h-3.5 fill-current" />}
              >
                Stop
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void sendPrompt()}
                variant="glow"
                disabled={!inputMessage.trim() && !attachment}
                className="h-9 sm:h-10 px-3 text-xs font-semibold rounded-lg cursor-pointer min-h-[36px]"
              >
                <Send className="w-4 h-4 sm:mr-1" />
                <span className="hidden sm:inline">Send</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
