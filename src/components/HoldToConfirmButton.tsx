import { useRef, useState } from 'react';

type Props = {
  onConfirm: () => void;
  label: string;
  className?: string;
  disabled?: boolean;
};

export default function HoldToConfirmButton({ onConfirm, label, className = '', disabled = false }: Props) {
  const timerRef = useRef<number | null>(null);
  const firedRef = useRef(false);
  const [holding, setHolding] = useState(false);

  const cancelHold = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    setHolding(false);
  };

  const startHold = () => {
    if (disabled) return;
    firedRef.current = false;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      firedRef.current = true;
      setHolding(false);
      onConfirm();
    }, 900);
  };

  return (
    <button
      type="button"
      className={className + (holding ? ' is-holding' : '')}
      disabled={disabled}
      aria-label={label}
      title={label}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onContextMenu={event => event.preventDefault()}
      onClick={event => {
        if (event.detail === 0 && !firedRef.current && !disabled) onConfirm();
      }}
    >
      {holding ? 'تابع الضغط…' : 'حذف'}
    </button>
  );
}
