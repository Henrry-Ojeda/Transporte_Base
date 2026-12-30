import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, X } from 'lucide-react';

export interface SelectOption {
  value: string | number;
  label: string;
  subLabel?: string;
  badge?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  options: SelectOption[];
  value: string | number | undefined | null;
  onChange: (value: any) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  className?: string;
  style?: React.CSSProperties;
  dropDirection?: 'auto' | 'down' | 'up';
  autoFocus?: boolean;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  options,
  value,
  onChange,
  placeholder = '-- Seleccionar opción --',
  searchPlaceholder,
  disabled = false,
  required = false,
  allowClear = true,
  className = '',
  style,
  dropDirection = 'down',
  autoFocus = false,
}) => {
  const selectedOption = options.find((opt) => String(opt.value) === String(value));

  const [isOpen, setIsOpen] = useState(false);
  const [inputText, setInputText] = useState(selectedOption?.label ?? '');
  const [isFiltering, setIsFiltering] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [dropUp, setDropUp] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionsListRef = useRef<HTMLDivElement>(null);
  const justSelectedRef = useRef(false);

  const updateMenuPosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;

    let openUp = false;
    if (dropDirection === 'up') {
      openUp = true;
    } else if (dropDirection === 'down') {
      // Incluso en modo 'down', abrir hacia arriba si abajo casi no cabe (<150px) y arriba hay mucho más espacio
      openUp = spaceBelow < 150 && spaceAbove > spaceBelow + 40;
    } else {
      openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    }

    const availHeight = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(120, Math.min(248, availHeight));
    const width = Math.min(Math.max(rect.width, 180), vw - 16);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const top = openUp ? Math.max(8, rect.top - 4) : Math.min(vh - 8, rect.bottom + 4);

    setDropUp(openUp);
    setMenuPos({ top, left, width, maxHeight });
  }, [dropDirection]);

  // Sincronizar texto mostrado cuando cambia value o options externamente y no se está escribiendo
  useEffect(() => {
    if (!isOpen || !isFiltering) {
      setInputText(selectedOption?.label ?? '');
    }
  }, [value, selectedOption?.label, isOpen, isFiltering]);

  // Calcular posición del portal al abrir y al hacer scroll o resize
  useEffect(() => {
    if (!isOpen || !containerRef.current) {
      setMenuPos(null);
      return;
    }
    const dialogHost = containerRef.current.closest('dialog') as HTMLElement | null;
    setPortalTarget(dialogHost || document.body);
    updateMenuPosition();

    const onScrollOrResize = () => updateMenuPosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen, updateMenuPosition]);

  // Cerrar al hacer clic fuera (considerando tanto el input como el menú en portal)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideTrigger = containerRef.current && containerRef.current.contains(target);
      const insideMenu = dropdownRef.current && dropdownRef.current.contains(target);
      if (!insideTrigger && !insideMenu) {
        setIsOpen(false);
        setIsFiltering(false);
        setInputText(selectedOption?.label ?? '');
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, selectedOption?.label]);

  const filteredOptions = options.filter((opt) => {
    if (!isFiltering || !inputText.trim()) return true;
    const term = inputText.toLowerCase();
    const matchesLabel = opt.label.toLowerCase().includes(term);
    const matchesSub = opt.subLabel ? opt.subLabel.toLowerCase().includes(term) : false;
    return matchesLabel || matchesSub;
  });

  // Asegurar que highlightedIndex esté en rango
  useEffect(() => {
    if (!isOpen) return;
    if (!isFiltering && selectedOption) {
      const idx = filteredOptions.findIndex((o) => String(o.value) === String(selectedOption.value));
      setHighlightedIndex(idx >= 0 ? idx : 0);
    } else {
      setHighlightedIndex((prev) => {
        if (filteredOptions.length === 0) return 0;
        return prev >= filteredOptions.length ? 0 : prev;
      });
    }
  }, [filteredOptions.length, isOpen, isFiltering, selectedOption?.value]);

  // Scroll automático hacia la opción destacada
  useEffect(() => {
    if (isOpen && optionsListRef.current) {
      const activeEl = optionsListRef.current.children[highlightedIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [highlightedIndex, isOpen]);

  const openDropdown = (selectText = true) => {
    if (disabled) return;
    setIsFiltering(false);
    setIsOpen(true);
    if (selectText) {
      setTimeout(() => {
        try {
          inputRef.current?.select();
        } catch {
          // ignore
        }
      }, 0);
    }
  };

  const handleSelect = (val: string | number) => {
    justSelectedRef.current = true;
    const chosen = options.find((o) => String(o.value) === String(val));
    setInputText(chosen?.label ?? '');
    setIsFiltering(false);
    setIsOpen(false);
    onChange(val);
    setTimeout(() => {
      justSelectedRef.current = false;
    }, 120);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setInputText('');
    setIsFiltering(false);
    onChange(undefined);
    inputRef.current?.focus();
    setIsOpen(true);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setInputText(val);
    setIsFiltering(true);
    setHighlightedIndex(0);
    if (!isOpen) setIsOpen(true);
    if (!val.trim() && allowClear && value !== undefined && value !== null && value !== '') {
      onChange(undefined);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;

    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      openDropdown(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < filteredOptions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : Math.max(0, filteredOptions.length - 1)));
    } else if (e.key === 'Enter') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        if (filteredOptions[highlightedIndex] && !filteredOptions[highlightedIndex].disabled) {
          handleSelect(filteredOptions[highlightedIndex].value);
        }
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setIsFiltering(false);
        setInputText(selectedOption?.label ?? '');
      }
    } else if (e.key === 'Tab') {
      if (isOpen && isFiltering && filteredOptions[highlightedIndex] && !filteredOptions[highlightedIndex].disabled) {
        handleSelect(filteredOptions[highlightedIndex].value);
      } else {
        setIsOpen(false);
        setIsFiltering(false);
        setInputText(selectedOption?.label ?? '');
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${className}`}
      style={{ position: 'relative', width: '100%', ...style }}
    >
      {/* Campo de entrada directo estilo V2_3_11_26 (escribe y filtra al instante sin segundo clic) */}
      <div
        onClick={() => {
          if (!disabled && !isOpen) {
            inputRef.current?.focus();
            openDropdown(true);
          }
        }}
        className={`form-input flex items-center justify-between transition ${
          disabled ? 'opacity-60 cursor-not-allowed bg-slate-100' : 'bg-white hover:border-blue-400'
        } ${isOpen ? 'ring-2 ring-blue-500 border-blue-500' : ''}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 10px 0 12px',
          minHeight: '38px',
          height: '38px',
          border: isOpen ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
          borderRadius: '8px',
          cursor: disabled ? 'not-allowed' : 'text',
          backgroundColor: disabled ? '#f1f5f9' : '#ffffff',
          gap: '6px',
        }}
      >
        <input
          ref={inputRef}
          type="text"
          value={inputText}
          onChange={handleInputChange}
          onFocus={() => {
            if (!disabled && !justSelectedRef.current) {
              openDropdown(true);
            }
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (!disabled && !isOpen) {
              openDropdown(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || searchPlaceholder}
          disabled={disabled}
          required={required && !selectedOption}
          autoFocus={autoFocus}
          autoComplete="off"
          style={{
            width: '100%',
            flex: 1,
            minWidth: 0,
            border: 'none',
            outline: 'none',
            backgroundColor: 'transparent',
            fontSize: '13.5px',
            fontWeight: selectedOption && !isFiltering ? 600 : 500,
            color: '#0f172a',
            padding: 0,
          }}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {allowClear && (selectedOption || inputText) && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={handleClear}
              style={{
                background: 'none',
                border: 'none',
                padding: '2px',
                cursor: 'pointer',
                color: '#94a3b8',
                display: 'flex',
                alignItems: 'center',
              }}
              className="hover:text-red-500 transition"
              title="Limpiar selección"
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (disabled) return;
              if (isOpen) {
                setIsOpen(false);
                setIsFiltering(false);
                setInputText(selectedOption?.label ?? '');
              } else {
                inputRef.current?.focus();
                openDropdown(true);
              }
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '2px',
              cursor: disabled ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <ChevronDown
              size={16}
              style={{
                color: '#64748b',
                transform: isOpen ? 'rotate(180deg)' : 'none',
                transition: 'transform 0.2s ease',
              }}
            />
          </button>
        </div>
      </div>

      {/* Lista de opciones desplegable en Portal (jamás se recorta dentro de modales con overflow) */}
      {isOpen && menuPos && portalTarget && createPortal(
        <div
          ref={dropdownRef}
          style={{
            position: 'fixed',
            top: `${menuPos.top}px`,
            left: `${menuPos.left}px`,
            width: `${menuPos.width}px`,
            transform: dropUp ? 'translateY(-100%)' : undefined,
            backgroundColor: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '10px',
            boxShadow: '0 14px 32px -6px rgba(15, 23, 42, 0.24), 0 6px 14px -6px rgba(15, 23, 42, 0.16)',
            zIndex: 999999,
            overflow: 'hidden',
          }}
        >
          <div
            ref={optionsListRef}
            style={{
              maxHeight: `${menuPos.maxHeight}px`,
              overflowY: 'auto',
              padding: '4px 0',
            }}
          >
            {filteredOptions.length === 0 ? (
              <div
                style={{
                  padding: '12px 16px',
                  textAlign: 'center',
                  fontSize: '12.5px',
                  color: '#94a3b8',
                }}
              >
                No se encontraron coincidencias
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = String(opt.value) === String(value);
                const isHighlighted = idx === highlightedIndex;
                return (
                  <div
                    key={opt.value}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (!opt.disabled) handleSelect(opt.value);
                    }}
                    style={{
                      padding: '8px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: opt.disabled ? 'not-allowed' : 'pointer',
                      fontSize: '13px',
                      backgroundColor: opt.disabled ? '#f8fafc' : isSelected ? '#eff6ff' : isHighlighted ? '#f1f5f9' : 'transparent',
                      color: opt.disabled ? '#94a3b8' : isSelected ? '#1d4ed8' : '#1e293b',
                      opacity: opt.disabled ? 0.65 : 1,
                      transition: 'background 0.15s ease',
                    }}
                    onMouseEnter={() => {
                      if (!opt.disabled) setHighlightedIndex(idx);
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <span style={{ fontWeight: isSelected ? 700 : 600, color: isSelected ? '#1d4ed8' : '#0f172a', fontSize: '13px' }}>
                        {opt.label}
                      </span>
                      {opt.subLabel && (
                        <span style={{ fontSize: '11px', color: isSelected ? '#3b82f6' : '#64748b' }}>
                          {opt.subLabel}
                        </span>
                      )}
                    </div>
                    {isSelected && <Check size={16} style={{ color: '#2563eb', flexShrink: 0 }} />}
                  </div>
                );
              })
            )}
          </div>
        </div>,
        portalTarget
      )}
    </div>
  );
};

export default SearchableSelect;
