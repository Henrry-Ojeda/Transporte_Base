import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import { APP_VERSION } from '@/config/version';
import { NAV_GROUPS, type NavSubItem, type NavGroupDef } from '@/config/navigation';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

interface SearchableModuleEntry {
  item: NavSubItem;
  groupId: string;
  groupTitle: string;
  groupIconClass: string;
  groupColor: string;
  parentName?: string;
}

const SIDEBAR_COLLAPSED_KEY = 'transporte_sidebar_collapsed';

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export const Sidebar: React.FC<SidebarProps> = ({ isOpen, onClose }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { canAccessTab, hasTenantModule, user } = useAuthStore();
  const sidebarRef = useRef<HTMLElement>(null);
  const inlineSearchRef = useRef<HTMLInputElement>(null);
  const popoverSearchRef = useRef<HTMLInputElement>(null);

  const isItemVisible = useCallback(
    (item: NavSubItem): boolean => {
      if (item.subItems && item.subItems.length > 0) {
        return item.subItems.some((sub) => isItemVisible(sub));
      }
      if (item.requiredTenantModule && !hasTenantModule(item.requiredTenantModule)) {
        return false;
      }
      return canAccessTab(item.tabId);
    },
    [canAccessTab, hasTenantModule]
  );

  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map((grp) => ({
      ...grp,
      visibleItems: grp.items.filter(isItemVisible),
    })).filter((grp) => grp.visibleItems.length > 0);
  }, [isItemVisible, user]);

  // Índice plano de TODOS los módulos permitidos para búsqueda instantánea (100% RBAC dinámico)
  const searchableModules = useMemo<SearchableModuleEntry[]>(() => {
    const entries: SearchableModuleEntry[] = [];
    for (const grp of visibleGroups) {
      for (const item of grp.visibleItems) {
        if (item.subItems && item.subItems.length > 0) {
          for (const sub of item.subItems) {
            if (isItemVisible(sub) && sub.href) {
              entries.push({
                item: sub,
                groupId: grp.id,
                groupTitle: grp.title,
                groupIconClass: grp.iconClass,
                groupColor: grp.color,
                parentName: item.name,
              });
            }
          }
        } else if (item.href) {
          entries.push({
            item,
            groupId: grp.id,
            groupTitle: grp.title,
            groupIconClass: grp.iconClass,
            groupColor: grp.color,
          });
        }
      }
    }
    return entries;
  }, [visibleGroups, isItemVisible]);

  // Coincidencia exacta de ruta + query string (evita que /configuracion, ?tab=gps y ?tab=notificaciones se marquen activos a la vez)
  const isNavItemActive = useCallback(
    (href?: string): boolean => {
      if (!href || href === '#') return false;
      const [targetPath, targetQuery] = href.split('?');
      if (location.pathname !== targetPath) return false;

      const currentParams = new URLSearchParams(location.search);
      if (targetQuery) {
        const expectedParams = new URLSearchParams(targetQuery);
        for (const [key, val] of expectedParams.entries()) {
          if ((currentParams.get(key) || '').toLowerCase() !== val.toLowerCase()) {
            return false;
          }
        }
        return true;
      }

      // Ruta sin query string: solo activa si ningún hermano con query string específico coincide con la URL actual
      const hasMoreSpecificMatch = searchableModules.some((entry) => {
        const entryHref = entry.item.href || '';
        if (!entryHref.includes('?')) return false;
        const [ePath, eQuery] = entryHref.split('?');
        if (ePath !== targetPath) return false;
        const eParams = new URLSearchParams(eQuery);
        for (const [key, val] of eParams.entries()) {
          if ((currentParams.get(key) || '').toLowerCase() !== val.toLowerCase()) {
            return false;
          }
        }
        return true;
      });
      return !hasMoreSpecificMatch;
    },
    [location.pathname, location.search, searchableModules]
  );

  const isGroupActive = useCallback(
    (grp: NavGroupDef) => {
      return grp.items.some((it) => {
        if (it.subItems && it.subItems.length > 0) {
          return it.subItems.some((sub) => isItemVisible(sub) && isNavItemActive(sub.href));
        }
        return isItemVisible(it) && isNavItemActive(it.href);
      });
    },
    [isItemVisible, isNavItemActive]
  );

  // Colapsable (Opción 1): Dual-Rail expandido ⇄ Mini-Rail + Popover por clic
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (saved !== null) return saved === 'true';
    return window.innerWidth < 1280;
  });

  // Búsqueda rápida de módulos (Reel R7)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchPopoverOpen, setSearchPopoverOpen] = useState(false);
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);
  // Tooltip oculto explícitamente al presionar Escape (WCAG 1.4.13)
  const [tooltipDismissed, setTooltipDismissed] = useState(false);

  const toggleCollapse = (next?: boolean) => {
    setIsSidebarCollapsed((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(value));
      return value;
    });
    setPopoverGroupId(null);
    setSearchPopoverOpen(false);
  };

  // Grupo activo en el panel secundario (Dual-Rail)
  const [selectedGroupId, setSelectedGroupId] = useState<string>(() => visibleGroups[0]?.id || 'grp-operaciones');
  // Popover abierto por clic cuando está en modo Mini-Rail
  const [popoverGroupId, setPopoverGroupId] = useState<string | null>(null);
  // Sub-items anidados dentro de un grupo
  const [openSubMenus, setOpenSubMenus] = useState<Record<string, boolean>>({
    'Balance Silos': true,
    'Logísticas': true,
  });

  const isMobileDrawer = isOpen;
  const effectiveCollapsed = isSidebarCollapsed && !isMobileDrawer;
  const activeGroup = visibleGroups.find((g) => g.id === selectedGroupId) || visibleGroups[0];

  const normalizedQuery = useMemo(() => normalizeSearchText(searchQuery), [searchQuery]);

  const searchResults = useMemo(() => {
    if (!normalizedQuery) return searchableModules;
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    return searchableModules.filter((entry) => {
      const haystack = normalizeSearchText(
        `${entry.item.name} ${entry.groupTitle} ${entry.parentName || ''} ${entry.item.href || ''} ${entry.item.tabId}`
      );
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [searchableModules, normalizedQuery]);

  // Reiniciar índice seleccionado al cambiar resultados de búsqueda
  useEffect(() => {
    setActiveSearchIdx(0);
  }, [normalizedQuery]);

  // Sincronizar grupo activo al cambiar de ruta y cerrar popovers
  useEffect(() => {
    const matched = visibleGroups.find((g) => isGroupActive(g));
    if (matched) {
      setSelectedGroupId(matched.id);
    } else if (visibleGroups.length > 0 && !visibleGroups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(visibleGroups[0].id);
    }
    setPopoverGroupId(null);
    setSearchPopoverOpen(false);
  }, [location.pathname, location.search, location.key, visibleGroups.length]);

  // Enfocar buscador al abrir el popover flotante en Mini-Rail
  useEffect(() => {
    if (searchPopoverOpen) {
      const timer = window.setTimeout(() => {
        popoverSearchRef.current?.focus();
      }, 30);
      return () => window.clearTimeout(timer);
    }
  }, [searchPopoverOpen]);

  // Atajo global Ctrl+K / ⌘K y cierre con Escape o clic externo
  useEffect(() => {
    const handleOutside = (e: Event) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target as Node)) {
        setPopoverGroupId(null);
        setSearchPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (effectiveCollapsed) {
          setPopoverGroupId(null);
          setSearchPopoverOpen(true);
        } else {
          inlineSearchRef.current?.focus();
          inlineSearchRef.current?.select();
        }
        return;
      }
      if (e.key === 'Escape') {
        setPopoverGroupId(null);
        setSearchPopoverOpen(false);
        setTooltipDismissed(true);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [effectiveCollapsed]);

  const navigateToEntry = useCallback(
    (entry: SearchableModuleEntry) => {
      if (!entry.item.href) return;
      setSelectedGroupId(entry.groupId);
      setSearchQuery('');
      setPopoverGroupId(null);
      setSearchPopoverOpen(false);
      if (isMobileDrawer) onClose();
      navigate(entry.item.href);
    },
    [isMobileDrawer, navigate, onClose]
  );

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setActiveSearchIdx((prev) => (prev + 1) % searchResults.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setActiveSearchIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = searchResults[activeSearchIdx] || searchResults[0];
      if (target) {
        navigateToEntry(target);
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (searchQuery) {
        setSearchQuery('');
      } else {
        setSearchPopoverOpen(false);
        (e.currentTarget as HTMLInputElement).blur();
      }
    }
  };

  const renderSearchResults = (compact = false) => {
    if (searchResults.length === 0) {
      return (
        <div className="sidebar-search-empty">
          <i className="fa-solid fa-magnifying-glass text-base opacity-50 mb-1.5"></i>
          <div className="text-xs font-semibold" style={{ color: 'var(--t-text)' }}>
            Sin módulos para &ldquo;{searchQuery}&rdquo;
          </div>
          <div className="text-[11px] mt-0.5 mb-2.5" style={{ color: 'var(--t-muted)' }}>
            Solo se muestran módulos autorizados para tu rol.
          </div>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              (compact ? popoverSearchRef : inlineSearchRef).current?.focus();
            }}
            className="sidebar-search-reset-btn"
          >
            Limpiar búsqueda
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-1" role="listbox" aria-label="Resultados de módulos">
        {searchResults.map((entry, idx) => {
          const isCurrent = isNavItemActive(entry.item.href);
          const isKbdFocused = idx === activeSearchIdx;
          return (
            <button
              key={`${entry.groupId}-${entry.item.href || entry.item.tabId}`}
              type="button"
              role="option"
              aria-selected={isKbdFocused}
              onMouseEnter={() => setActiveSearchIdx(idx)}
              onClick={() => navigateToEntry(entry)}
              className={`nav-sub-item sidebar-search-result w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs cursor-pointer ${
                isKbdFocused ? 'is-kbd-active' : ''
              }`}
              style={{
                background: isCurrent ? 'var(--t-accent-soft)' : undefined,
                color: isCurrent ? 'var(--t-accent-text)' : 'var(--t-text)',
                fontWeight: isCurrent ? 700 : 500,
                border: isCurrent ? '1px solid var(--t-accent-soft)' : '1px solid transparent',
              }}
            >
              <i
                className={`${entry.item.icon} w-4 text-center text-xs shrink-0`}
                style={{ color: isCurrent ? 'var(--t-accent)' : entry.item.color || entry.groupColor || 'var(--t-muted)' }}
              ></i>
              <div className="min-w-0 flex-1">
                <div className="truncate leading-tight">{entry.item.name}</div>
                <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--t-muted)' }}>
                  {entry.groupTitle}
                  {entry.parentName ? ` · ${entry.parentName}` : ''}
                </div>
              </div>
              {isKbdFocused && (
                <i className="fa-solid fa-arrow-turn-down fa-rotate-90 text-[9px] opacity-60 shrink-0" aria-hidden="true"></i>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const renderNavLinks = (items: NavSubItem[]) =>
    items.map((item) => {
      if (item.subItems && item.subItems.length > 0) {
        const subOpen = !!openSubMenus[item.name];
        return (
          <div key={item.name} className="space-y-0.5">
            <button
              type="button"
              onClick={() => setOpenSubMenus((prev) => ({ ...prev, [item.name]: !prev[item.name] }))}
              className="nav-sub-item w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-semibold cursor-pointer"
              style={{ color: 'var(--t-text)' }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <i className={`${item.icon} w-4 text-center text-xs`} style={{ color: item.color || 'var(--t-accent)' }}></i>
                <span className="truncate">{item.name}</span>
              </span>
              <i className={`fa-solid fa-chevron-${subOpen ? 'down' : 'right'} text-[10px]`} style={{ color: 'var(--t-muted)' }}></i>
            </button>
            {subOpen && (
              <div className="pl-5 space-y-0.5">
                {item.subItems.filter(isItemVisible).map((sub) => {
                  const isActive = isNavItemActive(sub.href);
                  return (
                    <Link
                      key={sub.href || sub.tabId}
                      to={sub.href || '#'}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => {
                        setPopoverGroupId(null);
                        if (isMobileDrawer) onClose();
                      }}
                      className={`nav-sub-item flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs ${isActive ? 'is-active' : ''}`}
                      style={{
                        background: isActive ? 'var(--t-accent-soft)' : undefined,
                        color: isActive ? 'var(--t-accent-text)' : 'var(--t-muted)',
                        fontWeight: isActive ? 700 : 500,
                        textDecoration: 'none',
                      }}
                    >
                      <i className={`${sub.icon} w-3.5 text-center text-[11px]`}></i>
                      <span className="truncate">{sub.name}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      }

      const isActive = isNavItemActive(item.href);
      return (
        <Link
          key={item.href || item.tabId}
          to={item.href || '#'}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => {
            setPopoverGroupId(null);
            if (isMobileDrawer) onClose();
          }}
          className={`nav-sub-item flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs ${isActive ? 'is-active' : ''}`}
          style={{
            background: isActive ? 'var(--t-accent-soft)' : undefined,
            color: isActive ? 'var(--t-accent-text)' : 'var(--t-text)',
            fontWeight: isActive ? 700 : 500,
            border: isActive ? '1px solid var(--t-accent-soft)' : '1px solid transparent',
            textDecoration: 'none',
          }}
        >
          <i
            className={`${item.icon} w-4 text-center text-xs shrink-0`}
            style={{ color: isActive ? 'var(--t-accent)' : item.color || 'var(--t-muted)' }}
          ></i>
          <span className="truncate">{item.name}</span>
        </Link>
      );
    });

  return (
    <aside
      ref={sidebarRef}
      id="mainSidebar"
      onMouseMove={() => {
        if (tooltipDismissed) setTooltipDismissed(false);
      }}
      className={`sidebar sidebar-glass-shell ${isOpen ? 'open mobile-open' : ''} ${
        effectiveCollapsed ? 'is-collapsed' : 'dual-rail-sidebar'
      } ${tooltipDismissed ? 'tooltips-dismissed' : ''}`}
      style={{
        width: isMobileDrawer ? '284px' : effectiveCollapsed ? '64px' : '276px',
        minWidth: isMobileDrawer ? '284px' : effectiveCollapsed ? '64px' : '276px',
        maxWidth: isMobileDrawer ? '284px' : effectiveCollapsed ? '64px' : '276px',
        padding: 0,
        display: 'flex',
        flexDirection: 'row',
        flexShrink: 0,
        height: '100%',
        position: isMobileDrawer ? 'fixed' : 'relative',
        overflow: 'visible',
        background: 'transparent',
        borderRight: '1px solid var(--t-border)',
        transition: 'width 0.22s ease, min-width 0.22s ease, max-width 0.22s ease',
        zIndex: isMobileDrawer ? 9999 : 40,
      }}
    >
      {/* RAIL PRINCIPAL DE ICONOS (SIEMPRE VISIBLE - 64px · Frosted Glass) */}
      <div
        className="sidebar-glass-rail"
        style={{
          width: '64px',
          minWidth: '64px',
          color: 'var(--t-rail-text)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 6px',
          borderRight: effectiveCollapsed ? 'none' : '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div className="flex flex-col items-center gap-2 w-full">
          {/* Botón de Búsqueda Rápida en Mini-Rail (Reel R7) */}
          {effectiveCollapsed && (
            <div className="rail-btn-wrap" style={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}>
              <button
                type="button"
                aria-label="Buscar módulo (Ctrl+K)"
                aria-expanded={searchPopoverOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setPopoverGroupId(null);
                  setSearchPopoverOpen((prev) => !prev);
                }}
                className={`rail-item-btn rail-search-btn w-11 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
                  searchPopoverOpen ? 'is-highlighted' : ''
                }`}
                style={{
                  backgroundColor: searchPopoverOpen ? 'var(--t-accent)' : 'rgba(255, 255, 255, 0.08)',
                  color: searchPopoverOpen ? '#ffffff' : '#e2e8f0',
                  border: searchPopoverOpen ? '1px solid var(--t-accent)' : '1px solid rgba(255, 255, 255, 0.14)',
                }}
              >
                <i className="fa-solid fa-magnifying-glass text-[14px]"></i>
              </button>

              {!searchPopoverOpen && (
                <div className="rail-glass-tooltip" role="tooltip">
                  <span>Buscar módulo</span>
                  <kbd className="rail-tooltip-kbd">Ctrl+K</kbd>
                </div>
              )}

              {/* POPOVER FLOTANTE DE BÚSQUEDA (MINI-RAIL) */}
              {searchPopoverOpen && (
                <div
                  className="dual-rail-popover dual-rail-search-popover"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    left: '60px',
                    top: 0,
                    width: '272px',
                    maxHeight: 'calc(100vh - 96px)',
                    display: 'flex',
                    flexDirection: 'column',
                    zIndex: 9999,
                  }}
                >
                  <div className="flex items-center justify-between px-1 pb-2 mb-2" style={{ borderBottom: '1px solid var(--t-border)' }}>
                    <span className="text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--t-muted)' }}>
                      <i className="fa-solid fa-magnifying-glass text-[10px]" style={{ color: 'var(--t-accent)' }}></i>
                      Búsqueda rápida
                    </span>
                    <button
                      type="button"
                      onClick={() => setSearchPopoverOpen(false)}
                      className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer text-xs"
                      style={{ color: 'var(--t-muted)' }}
                      aria-label="Cerrar buscador"
                      title="Cerrar (Esc)"
                    >
                      ✕
                    </button>
                  </div>

                  <div className="sidebar-search-box mb-2.5">
                    <i className="fa-solid fa-magnifying-glass sidebar-search-icon" aria-hidden="true"></i>
                    <input
                      ref={popoverSearchRef}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Buscar módulo..."
                      aria-label="Buscar módulo en el menú"
                      className="sidebar-search-input"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          popoverSearchRef.current?.focus();
                        }}
                        className="sidebar-search-clear"
                        aria-label="Limpiar búsqueda"
                      >
                        ✕
                      </button>
                    ) : (
                      <kbd className="sidebar-search-kbd">Esc</kbd>
                    )}
                  </div>

                  <div style={{ overflowY: 'auto', maxHeight: '340px', paddingRight: '2px' }}>
                    {renderSearchResults(true)}
                  </div>
                </div>
              )}
            </div>
          )}

          {visibleGroups.map((grp, idx) => {
            const isSelected = activeGroup?.id === grp.id;
            const isCurrentRouteGroup = isGroupActive(grp);
            const isPopOpen = popoverGroupId === grp.id;
            const highlighted = effectiveCollapsed ? isPopOpen || isCurrentRouteGroup : isSelected;
            const alignBottom = idx >= Math.max(3, visibleGroups.length - 3);
            const moduleCount = grp.visibleItems.length;

            return (
              <div
                key={grp.id}
                className="rail-btn-wrap"
                style={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}
              >
                <button
                  type="button"
                  aria-label={grp.title}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearchPopoverOpen(false);
                    if (effectiveCollapsed) {
                      setPopoverGroupId((prev) => (prev === grp.id ? null : grp.id));
                      setSelectedGroupId(grp.id);
                    } else {
                      setSelectedGroupId(grp.id);
                      if (searchQuery) setSearchQuery('');
                    }
                  }}
                  className={`rail-item-btn w-11 h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    highlighted ? 'is-highlighted' : ''
                  }`}
                  style={{
                    backgroundColor: highlighted ? 'var(--t-accent)' : undefined,
                    color: highlighted ? '#ffffff' : 'var(--t-rail-text)',
                    border: isCurrentRouteGroup && !highlighted ? '1px solid var(--t-accent)' : '1px solid transparent',
                    boxShadow: highlighted ? '0 6px 16px rgba(0, 0, 0, 0.28)' : 'none',
                  }}
                >
                  <i className={`${grp.iconClass} text-[14px]`}></i>
                  <span style={{ fontSize: '7.5px', fontWeight: 700, letterSpacing: '0.02em', lineHeight: '9px' }}>
                    {grp.shortTitle.slice(0, 6)}
                  </span>
                </button>

                {/* Tooltip flotante frosted-glass en modo Mini-Rail */}
                {effectiveCollapsed && !isPopOpen && !searchPopoverOpen && (
                  <div className="rail-glass-tooltip" role="tooltip">
                    <span>{grp.title}</span>
                    <span className="rail-tooltip-count">{moduleCount}</span>
                  </div>
                )}

                {/* POPOVER ALINEADO AL ICONO CLICKEADO EN MODO COLAPSADO */}
                {effectiveCollapsed && isPopOpen && (
                  <div
                    className="dual-rail-popover"
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: 'absolute',
                      left: '60px',
                      ...(alignBottom ? { bottom: 0 } : { top: 0 }),
                      width: '238px',
                      maxHeight: 'calc(100vh - 100px)',
                      overflowY: 'auto',
                      zIndex: 9999,
                    }}
                  >
                    <div
                      className="flex items-center justify-between px-2 pb-2 mb-2"
                      style={{ borderBottom: '1px solid var(--t-border)' }}
                    >
                      <span className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: 'var(--t-muted)' }}>
                        {grp.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPopoverGroupId(null)}
                        className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer text-xs"
                        style={{ color: 'var(--t-muted)' }}
                        aria-label="Cerrar menú del grupo"
                        title="Cerrar"
                      >
                        ✕
                      </button>
                    </div>
                    <nav className="space-y-1">{renderNavLinks(grp.visibleItems)}</nav>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Control inferior del Rail: Colapsar/Expandir */}
        <div className="flex flex-col items-center gap-2 w-full">
          {!isMobileDrawer && (
            <div className="rail-btn-wrap" style={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}>
              <button
                type="button"
                onClick={() => toggleCollapse()}
                aria-label={effectiveCollapsed ? 'Expandir panel de menú' : 'Colapsar a Mini-Rail'}
                className="rail-collapse-btn w-10 h-9 rounded-xl flex items-center justify-center cursor-pointer transition-all"
                style={{
                  background: 'rgba(255,255,255,0.07)',
                  color: '#e2e8f0',
                  border: '1px solid rgba(255,255,255,0.12)',
                }}
              >
                <i className={`fa-solid fa-angles-${effectiveCollapsed ? 'right' : 'left'} text-xs`}></i>
              </button>
              {effectiveCollapsed && (
                <div className="rail-glass-tooltip" role="tooltip">
                  <span>Expandir menú</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* PANEL SECUNDARIO EXPANDIDO (FROSTED GLASS + BUSCADOR INTEGRADO · REEL R7) */}
      {!effectiveCollapsed && activeGroup && (
        <div
          className="sidebar-glass-panel"
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '12px 10px',
            overflowY: 'auto',
          }}
        >
          <div className="flex flex-col min-h-0">
            {/* Barra de búsqueda integrada (siempre visible en panel expandido y móvil) */}
            <div className="sidebar-search-box mb-3">
              <i className="fa-solid fa-magnifying-glass sidebar-search-icon" aria-hidden="true"></i>
              <input
                ref={inlineSearchRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar módulo..."
                aria-label="Buscar módulo en el menú"
                className="sidebar-search-input"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    inlineSearchRef.current?.focus();
                  }}
                  className="sidebar-search-clear"
                  aria-label="Limpiar búsqueda"
                  title="Limpiar"
                >
                  ✕
                </button>
              ) : (
                <kbd className="sidebar-search-kbd">Ctrl K</kbd>
              )}
            </div>

            <div
              className="flex items-center justify-between px-2 pb-2 mb-2"
              style={{ borderBottom: '1px solid var(--t-border)' }}
            >
              <span
                className="text-[11px] font-extrabold uppercase tracking-wider truncate"
                style={{ color: 'var(--t-muted)' }}
              >
                {normalizedQuery ? `Resultados (${searchResults.length})` : activeGroup.title}
              </span>
              {isMobileDrawer ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer text-sm font-bold"
                  style={{ border: '1px solid var(--t-border)', color: 'var(--t-muted)' }}
                  aria-label="Cerrar menú"
                  title="Cerrar menú"
                >
                  &times;
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => toggleCollapse(true)}
                  className="w-6 h-6 rounded-md flex items-center justify-center cursor-pointer text-[11px]"
                  style={{ border: '1px solid var(--t-border)', color: 'var(--t-muted)' }}
                  aria-label="Colapsar menú"
                  title="Colapsar menú"
                >
                  <i className="fa-solid fa-chevron-left"></i>
                </button>
              )}
            </div>

            <nav className="space-y-1" aria-label={normalizedQuery ? 'Resultados de búsqueda' : activeGroup.title}>
              {normalizedQuery ? renderSearchResults(false) : renderNavLinks(activeGroup.visibleItems)}
            </nav>
          </div>

          {/* Footer: Usuario & Versión */}
          <div className="pt-2.5 mt-3" style={{ borderTop: '1px solid var(--t-border)' }}>
            <div className="px-1.5 text-[11px]" style={{ color: 'var(--t-muted)' }}>
              <div className="font-semibold truncate" style={{ color: 'var(--t-text)' }}>
                {user?.nombreCompleto || user?.username || 'Sistema'}
              </div>
              <div className="text-[10px]">
                {APP_VERSION.startsWith('v') ? APP_VERSION : `v${APP_VERSION}`}
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};

export default Sidebar;
