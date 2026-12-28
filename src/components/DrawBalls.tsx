import { pad2 } from '../lib/drawValidation';

interface DrawBallsProps {
  mainNumbers: number[];
  euroNumbers: number[];
  size?: 'sm' | 'md';
}

export function DrawBalls({ mainNumbers, euroNumbers, size = 'md' }: DrawBallsProps) {
  const ballClass =
    size === 'sm'
      ? 'w-7 h-7 text-xs'
      : 'w-8 h-8 text-[13px]';

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex items-center gap-1.5" aria-label={`Numere principale: ${mainNumbers.join(', ')}`}>
        {mainNumbers.map((num, idx) => (
          <span
            key={`m-${idx}-${num}`}
            className={`${ballClass} inline-flex items-center justify-center rounded-full bg-slate-900 text-white font-mono font-semibold tabular-nums select-all`}
          >
            {pad2(num)}
          </span>
        ))}
      </div>
      <span className="text-slate-300 font-light select-none" aria-hidden="true">
        +
      </span>
      <div className="flex items-center gap-1.5" aria-label={`Numere Euro: ${euroNumbers.join(', ')}`}>
        {euroNumbers.map((num, idx) => (
          <span
            key={`e-${idx}-${num}`}
            className={`${ballClass} inline-flex items-center justify-center rounded-full bg-amber-500 text-slate-950 font-mono font-bold tabular-nums select-all`}
          >
            {pad2(num)}
          </span>
        ))}
      </div>
    </div>
  );
}
