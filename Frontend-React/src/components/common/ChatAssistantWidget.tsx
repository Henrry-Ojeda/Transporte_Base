import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Swal from 'sweetalert2';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/authStore';
import { chatApi, type ChatActionDto, type ChatHistoryItemDto, type ChatResponseDto } from '@/api/chat.api';

interface Message {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  problemas?: string[];
  sugerencias?: string[];
  acciones?: ChatActionDto[];
  timestamp: string;
}

const escapeHtml = (str: string) =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatInline = (line: string): string => {
  let s = escapeHtml(line);
  s = s.replace(/\*\*(.*?)\*\*/g, '<strong style="color: #f8fafc; font-weight: 700;">$1</strong>');
  s = s.replace(/\*(.*?)\*/g, '<em style="color: #cbd5e1;">$1</em>');
  s = s.replace(
    /`([^`]+)`/g,
    '<code style="background: rgba(15, 23, 42, 0.7); color: #38bdf8; padding: 1px 6px; border-radius: 4px; font-size: 12px; border: 1px solid rgba(56, 189, 248, 0.25); font-family: monospace;">$1</code>'
  );
  return s;
};

const formatMarkdown = (texto: string): string => {
  if (!texto) return '';
  const lines = texto.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // Tabla Markdown (header | sep | rows)
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseCells(lines[i]));
        i++;
      }

      const ths = headers
        .map(
          (h) =>
            `<th style="padding:6px 8px; text-align:left; font-size:11px; color:#93c5fd; border-bottom:1px solid rgba(148,163,184,0.3); white-space:nowrap;">${formatInline(h)}</th>`
        )
        .join('');
      const trs = bodyRows
        .map(
          (r) =>
            `<tr>${r
              .map(
                (c) =>
                  `<td style="padding:5px 8px; font-size:11.5px; color:#e2e8f0; border-bottom:1px solid rgba(148,163,184,0.12);">${formatInline(c)}</td>`
              )
              .join('')}</tr>`
        )
        .join('');
      out.push(
        `<div style="overflow-x:auto; margin:8px 0; border-radius:8px; border:1px solid rgba(148,163,184,0.2); background:rgba(15,23,42,0.55);"><table style="width:100%; border-collapse:collapse;"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
      );
      continue;
    }

    if (trimmed.startsWith('#### ')) {
      out.push(
        `<h5 style="margin:10px 0 4px 0; color:#a5f3fc; font-size:13px; font-weight:700;">${formatInline(trimmed.slice(5))}</h5>`
      );
    } else if (trimmed.startsWith('### ')) {
      out.push(
        `<h4 style="margin:12px 0 6px 0; color:#38bdf8; font-size:14px; font-weight:800;">${formatInline(trimmed.slice(4))}</h4>`
      );
    } else if (trimmed.startsWith('## ')) {
      out.push(
        `<h3 style="margin:12px 0 6px 0; color:#60a5fa; font-size:15px; font-weight:800;">${formatInline(trimmed.slice(3))}</h3>`
      );
    } else if (/^[-*•]\s+/.test(trimmed)) {
      const content = trimmed.replace(/^[-*•]\s+/, '');
      out.push(
        `<div style="display:flex; gap:6px; margin-bottom:4px;"><span style="color:#38bdf8; font-weight:800;">&bull;</span><span>${formatInline(content)}</span></div>`
      );
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const match = trimmed.match(/^(\d+)\.\s+(.*)$/);
      if (match) {
        out.push(
          `<div style="display:flex; gap:8px; margin-bottom:5px; align-items:flex-start;"><span style="background:#2563eb; color:#fff; font-size:10.5px; font-weight:800; min-width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; margin-top:2px; flex-shrink:0;">${match[1]}</span><span>${formatInline(match[2])}</span></div>`
        );
      }
    } else if (trimmed === '') {
      out.push('<div style="height:6px;"></div>');
    } else {
      out.push(`<div style="margin-bottom:3px; line-height:1.48;">${formatInline(raw)}</div>`);
    }

    i++;
  }

  return out.join('');
};

const crearMensajeBienvenida = (): Message[] => [
  {
    id: 'msg-welcome',
    sender: 'bot',
    text: `¡Hola! 👋 Soy tu **Asistente Virtual de TrazaLac** con conexión en tiempo real a tu información autorizada.

Puedo ayudarte a:
- **Encontrar cualquier pantalla o función** (*"¿Dónde agrego abonos o deudas?"*, *"¿Dónde están los reportes?"*).
- **Explicar gráficos y métricas** de la pantalla que estás viendo.
- **Analizar datos reales** (viajes, mermas, calidad, flota y, si tienes permisos, finanzas y cobranzas).

Escribe tu pregunta o elige una sugerencia:`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  },
];

export const ChatAssistantWidget: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const hasTenantModule = useAuthStore((s) => s.hasTenantModule);
  const user = useAuthStore((s) => s.user);
  const habilitado = hasTenantModule('MOD_ASISTENTE_IA');
  const prevHabilitadoRef = useRef(habilitado);

  const storageKey = `trazalac_chat_history_${user?.id || 'anon'}`;
  const btnPosKey = `trazalac_chat_btn_pos_${user?.id || 'anon'}`;
  const minKey = `trazalac_chat_minimized_${user?.id || 'anon'}`;
  const minTopKey = `trazalac_chat_min_top_${user?.id || 'anon'}`;

  const [isOpen, setIsOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState<boolean>(() => {
    try {
      return localStorage.getItem(minKey) === 'true';
    } catch {
      return false;
    }
  });
  const [btnPos, setBtnPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const raw = localStorage.getItem(btnPosKey);
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p?.x === 'number' && typeof p?.y === 'number') return p;
      }
    } catch {}
    return null;
  });
  const [minTop, setMinTop] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(minTopKey));
      if (!isNaN(saved) && saved >= 80) return saved;
    } catch {}
    return typeof window !== 'undefined' ? Math.max(120, Math.round(window.innerHeight * 0.62)) : 320;
  });
  const [winPos, setWinPos] = useState<{ x: number; y: number } | null>(null);
  const [draggingTarget, setDraggingTarget] = useState<'btn' | 'win' | 'min' | null>(null);
  const dragMetaRef = useRef<{
    target: 'btn' | 'win' | 'min';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const winRef = useRef<HTMLDivElement | null>(null);
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return crearMensajeBienvenida();
  });
  const [sugerenciasDinamicas, setSugerenciasDinamicas] = useState<string[]>([]);
  const [inputVal, setInputVal] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Recargar historial propio si cambia de usuario (evita cruzar historial entre roles)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
          return;
        }
      }
    } catch {}
    setMessages(crearMensajeBienvenida());
  }, [storageKey]);

  // Guardar historial del usuario actual
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(messages.slice(-30)));
    } catch {}
  }, [messages, storageKey]);

  // Cargar sugerencias dinámicas respetando RBAC y pantalla actual
  useEffect(() => {
    if (!habilitado || !isOpen) return;
    let active = true;
    chatApi
      .getSugerencias(location.pathname)
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) {
          setSugerenciasDinamicas(list);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [habilitado, isOpen, location.pathname]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, loading]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen]);

  useEffect(() => {
    if (prevHabilitadoRef.current && !habilitado) {
      if (isOpen) setIsOpen(false);
      Swal.fire({
        icon: 'warning',
        title: 'Módulo Deshabilitado',
        html: `<b>El Asistente Virtual IA</b> ha sido deshabilitado para su empresa desde la plataforma SaaS.<br/><br/><span style="color:#e11d48;font-weight:800;font-size:15px;">Por favor recarga la página</span>`,
        confirmButtonColor: '#0284c7',
        confirmButtonText: 'Entendido',
      });
    }
    prevHabilitadoRef.current = habilitado;
  }, [habilitado, isOpen]);

  // Guardar estado minimizado
  useEffect(() => {
    try {
      localStorage.setItem(minKey, String(minimized));
    } catch {}
  }, [minimized, minKey]);

  // Mantener posiciones dentro del viewport al cambiar tamaño de ventana
  useEffect(() => {
    const clampAll = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setBtnPos((prev) => {
        if (!prev) return prev;
        return {
          x: Math.max(8, Math.min(vw - 54, prev.x)),
          y: Math.max(72, Math.min(vh - 54, prev.y)),
        };
      });
      setMinTop((prev) => Math.max(80, Math.min(vh - 96, prev)));
      setWinPos((prev) => {
        if (!prev) return prev;
        const w = winRef.current?.offsetWidth || 420;
        const h = winRef.current?.offsetHeight || 540;
        return {
          x: Math.max(8, Math.min(vw - Math.min(w, vw - 16) - 8, prev.x)),
          y: Math.max(70, Math.min(vh - Math.min(h, vh - 86) - 8, prev.y)),
        };
      });
    };
    window.addEventListener('resize', clampAll);
    return () => window.removeEventListener('resize', clampAll);
  }, []);

  // Gestión unificada de arrastre flotante (Botón, Pestaña Minimizada y Ventana)
  useEffect(() => {
    if (!draggingTarget) return;

    const onMove = (e: PointerEvent) => {
      const meta = dragMetaRef.current;
      if (!meta) return;
      const dx = e.clientX - meta.startX;
      const dy = e.clientY - meta.startY;
      if (!meta.moved && Math.hypot(dx, dy) > 5) {
        meta.moved = true;
      }
      if (!meta.moved) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (meta.target === 'btn') {
        const nx = Math.max(8, Math.min(vw - 54, meta.origX + dx));
        const ny = Math.max(72, Math.min(vh - 54, meta.origY + dy));
        setBtnPos({ x: nx, y: ny });
      } else if (meta.target === 'min') {
        const ny = Math.max(80, Math.min(vh - 96, meta.origY + dy));
        setMinTop(ny);
      } else if (meta.target === 'win') {
        const w = winRef.current?.offsetWidth || 420;
        const h = winRef.current?.offsetHeight || 560;
        const nx = Math.max(8, Math.min(vw - w - 8, meta.origX + dx));
        const ny = Math.max(68, Math.min(vh - h - 8, meta.origY + dy));
        setWinPos({ x: nx, y: ny });
      }
    };

    const onUp = () => {
      const meta = dragMetaRef.current;
      if (meta?.moved) {
        if (meta.target === 'btn') {
          setBtnPos((cur) => {
            if (cur) {
              try {
                localStorage.setItem(btnPosKey, JSON.stringify(cur));
              } catch {}
            }
            return cur;
          });
        } else if (meta.target === 'min') {
          setMinTop((cur) => {
            try {
              localStorage.setItem(minTopKey, String(cur));
            } catch {}
            return cur;
          });
        }
      }
      setDraggingTarget(null);
      setTimeout(() => {
        dragMetaRef.current = null;
      }, 0);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingTarget, btnPosKey, minTopKey]);

  if (!habilitado) return null;

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputVal).trim();
    if (!text || loading) return;

    const historialPrevio: ChatHistoryItemDto[] = messages
      .filter((m) => m.id !== 'msg-welcome')
      .slice(-6)
      .map((m) => ({
        role: m.sender === 'user' ? 'user' : 'model',
        text: m.text,
      }));

    const userMsg: Message = {
      id: `usr-${Date.now()}`,
      sender: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputVal('');
    setLoading(true);

    try {
      const res: ChatResponseDto = await chatApi.analizar(text, location.pathname, historialPrevio);

      const botMsg: Message = {
        id: `bot-${Date.now()}`,
        sender: 'bot',
        text: res.respuesta || 'Sin respuesta del sistema.',
        problemas: res.problemasDetectados,
        sugerencias: res.sugerencias,
        acciones: res.acciones,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      const errorMsg: Message = {
        id: `err-${Date.now()}`,
        sender: 'bot',
        text: `⚠️ **Error al consultar al Asistente IA:** ${err?.response?.data?.details || err?.message || 'Error de conexión con el servidor.'}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
    }
  };

  const handleClearChat = () => {
    setMessages(crearMensajeBienvenida());
    try {
      localStorage.removeItem(storageKey);
    } catch {}
    toast.success('Conversación reiniciada');
  };

  const handleCopiarMensaje = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Respuesta copiada (lista para pegar en WhatsApp)');
    } catch {
      toast.error('No se pudo copiar al portapapeles');
    }
  };

  const startDragButton = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    dragMetaRef.current = {
      target: 'btn',
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    setDraggingTarget('btn');
  };

  const startDragMinimized = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    dragMetaRef.current = {
      target: 'min',
      startX: e.clientX,
      startY: e.clientY,
      origX: 0,
      origY: minTop,
      moved: false,
    };
    setDraggingTarget('min');
  };

  const startDragWindow = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement;
    if (targetEl.closest('button')) return;
    const rect = winRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragMetaRef.current = {
      target: 'win',
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    setWinPos({ x: rect.left, y: rect.top });
    setDraggingTarget('win');
  };

  const handleToggleOpenFromTrigger = () => {
    if (dragMetaRef.current?.moved) return;
    setIsOpen((prev) => !prev);
  };

  const handleOpenFromMinimized = () => {
    if (dragMetaRef.current?.moved) return;
    setMinimized(false);
    setIsOpen(true);
  };

  const handleMinimizarAsistente = () => {
    setIsOpen(false);
    setMinimized(true);
  };

  return (
    <>
      {/* ESTADO MINIMIZADO: PESTAÑA ULTRA-DISCRETA EN BORDE DERECHO (ARRASTRABLE VERTICAL) */}
      {minimized && !isOpen ? (
        <button
          type="button"
          onPointerDown={startDragMinimized}
          onClick={handleOpenFromMinimized}
          title="Asistente IA minimizado — clic para abrir o arrastra para mover"
          aria-label="Restaurar Asistente Virtual IA"
          style={{
            position: 'fixed',
            right: 0,
            top: `${minTop}px`,
            zIndex: 9999,
            width: '32px',
            padding: '10px 4px',
            borderRadius: '12px 0 0 12px',
            background: 'linear-gradient(180deg, #0f172a 0%, #1e293b 100%)',
            border: '1px solid rgba(52, 211, 153, 0.45)',
            borderRight: 'none',
            boxShadow: '-4px 4px 16px rgba(2, 6, 23, 0.4)',
            color: '#f8fafc',
            cursor: draggingTarget === 'min' ? 'grabbing' : 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '5px',
            touchAction: 'none',
            userSelect: 'none',
          }}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '999px',
              background: '#10b981',
              boxShadow: '0 0 6px rgba(16, 185, 129, 0.85)',
            }}
          />
          <i className="fa-solid fa-robot" style={{ fontSize: '13px', color: '#38bdf8' }}></i>
          <span
            style={{
              fontSize: '9px',
              fontWeight: 900,
              letterSpacing: '0.5px',
              color: '#34d399',
            }}
          >
            IA
          </span>
        </button>
      ) : (
        /* BOTÓN FLOTANTE ARRASTRABLE + MICRO-BOTÓN MINIMIZAR */
        <div
          className="chatbot-container"
          style={
            btnPos
              ? {
                  left: `${btnPos.x}px`,
                  top: `${btnPos.y}px`,
                  right: 'auto',
                  bottom: 'auto',
                }
              : undefined
          }
        >
          <div style={{ position: 'relative', display: 'inline-flex' }}>
            <button
              type="button"
              className="chatbot-trigger-btn"
              onPointerDown={startDragButton}
              onClick={handleToggleOpenFromTrigger}
              title="Asistente Virtual IA (clic para abrir · arrastra para mover)"
              aria-label="Abrir Asistente Virtual IA"
              style={{
                cursor: draggingTarget === 'btn' ? 'grabbing' : 'grab',
                touchAction: 'none',
                userSelect: 'none',
              }}
            >
              <div className="chatbot-trigger-icon">
                <i className="fa-solid fa-robot"></i>
              </div>
              <span className="chatbot-online-indicator"></span>
            </button>
            {!isOpen && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleMinimizarAsistente();
                }}
                title="Minimizar asistente al borde derecho"
                aria-label="Minimizar asistente"
                style={{
                  position: 'absolute',
                  top: '-6px',
                  left: '-6px',
                  width: '18px',
                  height: '18px',
                  borderRadius: '999px',
                  background: '#0f172a',
                  border: '1px solid rgba(148, 163, 184, 0.5)',
                  color: '#e2e8f0',
                  fontSize: '9px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.45)',
                  zIndex: 2,
                }}
              >
                <i className="fa-solid fa-minus"></i>
              </button>
            )}
          </div>
        </div>
      )}

      {/* VENTANA FLOTANTE DEL CHAT (ARRASTRABLE DESDE EL ENCABEZADO) */}
      <div
        ref={winRef}
        className={`chatbot-window ${isOpen ? '' : 'hidden'}`}
        style={{
          ...(expanded
            ? {
                width: 'min(740px, calc(100vw - 32px))',
                height: 'min(82vh, 720px)',
                maxWidth: '740px',
              }
            : {}),
          ...(winPos
            ? {
                left: `${winPos.x}px`,
                top: `${winPos.y}px`,
                right: 'auto',
                bottom: 'auto',
              }
            : {}),
          ...(draggingTarget === 'win' ? { transition: 'none' } : {}),
        }}
      >
        {/* HEADER (ZONA DE ARRASTRE) */}
        <div
          className="chatbot-header"
          onPointerDown={startDragWindow}
          title="Arrastra desde aquí para mover la ventana"
          style={{
            cursor: draggingTarget === 'win' ? 'grabbing' : 'grab',
            userSelect: 'none',
            touchAction: 'none',
          }}
        >
          <div className="chatbot-header-info">
            <div className="chatbot-avatar">
              <i className="fa-solid fa-brain"></i>
            </div>
            <div>
              <div className="chatbot-title">
                Asistente Virtual TrazaLac
                <span className="chatbot-status-dot" title="En línea con acceso seguro por rol"></span>
              </div>
              <div className="chatbot-subtitle">
                Guía, análisis en vivo y navegación • {location.pathname || '/dashboard'}
              </div>
            </div>
          </div>
          <div className="chatbot-header-actions">
            <button
              type="button"
              className="chatbot-action-btn"
              onClick={handleMinimizarAsistente}
              title="Minimizar a pestaña lateral"
              aria-label="Minimizar asistente"
            >
              <i className="fa-solid fa-window-minimize"></i>
            </button>
            <button
              type="button"
              className="chatbot-action-btn"
              onClick={() => {
                setExpanded((e) => !e);
                setWinPos(null);
              }}
              title={expanded ? 'Tamaño normal' : 'Ampliar ventana'}
            >
              <i className={`fa-solid ${expanded ? 'fa-compress' : 'fa-expand'}`}></i>
            </button>
            <button
              type="button"
              className="chatbot-action-btn"
              onClick={handleClearChat}
              title="Reiniciar conversación"
            >
              <i className="fa-solid fa-trash-can"></i>
            </button>
            <button
              type="button"
              className="chatbot-action-btn"
              onClick={() => setIsOpen(false)}
              title="Cerrar chat"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        {/* HISTORIAL DE MENSAJES */}
        <div className="chatbot-messages">
          {messages.map((m) => (
            <div key={m.id} className={`chat-message ${m.sender}`}>
              {m.sender === 'bot' && (
                <div className="chat-avatar-mini">
                  <i className="fa-solid fa-robot"></i>
                </div>
              )}
              <div className="chat-bubble">
                <div
                  className="chat-sender"
                  style={{
                    color: m.sender === 'user' ? '#ffffff' : '#94a3b8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <span>{m.sender === 'user' ? 'TÚ' : 'Asistente TrazaLac IA'}</span>
                  {m.sender === 'bot' && m.id !== 'msg-welcome' && (
                    <button
                      type="button"
                      onClick={() => handleCopiarMensaje(m.text)}
                      title="Copiar respuesta para WhatsApp"
                      style={{
                        background: 'rgba(148, 163, 184, 0.14)',
                        border: '1px solid rgba(148, 163, 184, 0.25)',
                        color: '#cbd5e1',
                        borderRadius: '6px',
                        padding: '2px 7px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <i className="fa-regular fa-copy"></i> Copiar
                    </button>
                  )}
                </div>

                <div
                  className="chat-content"
                  dangerouslySetInnerHTML={{ __html: formatMarkdown(m.text) }}
                />

                {/* CHIPS DE NAVEGACIÓN DIRECTA */}
                {m.acciones && m.acciones.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px', paddingTop: '8px', borderTop: '1px solid rgba(148, 163, 184, 0.18)' }}>
                    {m.acciones.map((acc, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          navigate(acc.ruta);
                          if (!expanded) setIsOpen(false);
                        }}
                        style={{
                          background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.28), rgba(37, 99, 235, 0.35))',
                          border: '1px solid rgba(56, 189, 248, 0.5)',
                          color: '#e0f2fe',
                          padding: '5px 11px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <i className={`fa-solid ${acc.icono || 'fa-arrow-up-right-from-square'}`} style={{ fontSize: '11px', color: '#38bdf8' }}></i>
                        <span>{acc.label}</span>
                        <i className="fa-solid fa-arrow-up-right-from-square" style={{ fontSize: '9.5px', opacity: 0.85 }}></i>
                      </button>
                    ))}
                  </div>
                )}

                {m.problemas && m.problemas.length > 0 && (
                  <div className="chatbot-alert-box" style={{ marginTop: '8px', padding: '10px', background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', borderRadius: '8px' }}>
                    <strong style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <i className="fa-solid fa-triangle-exclamation"></i> Problemas Detectados:
                    </strong>
                    <ul style={{ margin: '6px 0 0 16px', padding: 0, color: '#fca5a5' }}>
                      {m.problemas.map((prob, idx) => (
                        <li key={idx}>{prob}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {m.sugerencias && m.sugerencias.length > 0 && (
                  <div
                    className="chatbot-tip-box"
                    style={{
                      marginTop: '10px',
                      padding: '10px',
                      background: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.45)',
                      borderRadius: '10px',
                    }}
                  >
                    <strong
                      style={{
                        color: '#34d399',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '11.5px',
                        marginBottom: '8px',
                      }}
                    >
                      <i className="fa-solid fa-hand-pointer"></i> Elige una opción rápida:
                    </strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {m.sugerencias.map((sug, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={loading}
                          onClick={() => handleSendMessage(sug)}
                          style={{
                            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(5, 150, 105, 0.3))',
                            border: '1px solid rgba(52, 211, 153, 0.55)',
                            color: '#ecfdf5',
                            padding: '6px 11px',
                            borderRadius: '999px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: loading ? 'not-allowed' : 'pointer',
                            textAlign: 'left',
                            opacity: loading ? 0.6 : 1,
                          }}
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* INDICADOR DE CARGA */}
          {loading && (
            <div className="chat-message bot">
              <div className="chat-avatar-mini">
                <i className="fa-solid fa-brain"></i>
              </div>
              <div className="chat-bubble" style={{ background: '#1e293b', color: '#94a3b8' }}>
                <div className="chat-sender">Asistente TrazaLac IA</div>
                <div className="chat-content" style={{ fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-spinner fa-spin"></i> Analizando tu consulta en tiempo real...
                </div>
              </div>
            </div>
          )}

          {/* SUGERENCIAS RÁPIDAS 100% DINÁMICAS (RBAC + PANTALLA ACTUAL) */}
          {!loading && sugerenciasDinamicas.length > 0 && (
            <div className="chatbot-quick-pills" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
              {sugerenciasDinamicas.map((sug, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="quick-pill"
                  onClick={() => handleSendMessage(sug)}
                  style={{
                    background: 'rgba(30, 41, 59, 0.9)',
                    border: '1px solid rgba(99, 102, 241, 0.4)',
                    color: '#c7d2fe',
                    padding: '5px 10px',
                    borderRadius: '12px',
                    fontSize: '11.5px',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    textAlign: 'left',
                  }}
                >
                  {sug}
                </button>
              ))}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* FOOTER INPUT */}
        <div className="chatbot-footer">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="chatbot-input-form"
          >
            <input
              ref={inputRef}
              type="text"
              className="chatbot-input"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              placeholder="Pregunta cómo ir a una vista, explica un gráfico o analiza datos..."
              disabled={loading}
              autoComplete="off"
            />
            <button
              type="submit"
              className="chatbot-send-btn"
              disabled={loading || !inputVal.trim()}
              title="Enviar"
            >
              <i className="fa-solid fa-paper-plane"></i>
            </button>
          </form>
        </div>
      </div>
    </>
  );
};

export default ChatAssistantWidget;
