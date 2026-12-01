interface DualTodoLogoProps {
  size?: 'sm' | 'lg';
}

/**
 * Colorful neo-brutalist brand mark + wordmark for Dual Todo.
 */
export function DualTodoLogo({ size = 'sm' }: DualTodoLogoProps) {
  const isLarge = size === 'lg';
  const iconSize = isLarge ? 36 : 26;

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        {/* Back block (Fern / Coral) */}
        <rect
          x="8"
          y="3"
          width="21"
          height="21"
          fill="#FF4D6D"
          stroke="var(--strong-color)"
          strokeWidth="2.5"
        />
        {/* Front block (Most / Cyan) */}
        <rect
          x="3"
          y="8"
          width="21"
          height="21"
          fill="#06B6D4"
          stroke="var(--strong-color)"
          strokeWidth="2.5"
        />
        {/* Accent highlight square */}
        <rect
          x="19"
          y="8"
          width="5"
          height="5"
          fill="#FACC15"
          stroke="var(--strong-color)"
          strokeWidth="2"
        />
        {/* Bold check */}
        <path
          d="M8.5 18.5L12 22L18.5 15"
          stroke="#FFFFFF"
          strokeWidth="3"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </svg>

      <span className="inline-flex flex-col leading-none">
        <span
          className={`font-archivo-black tracking-[-0.02em] text-[var(--fg-color)] ${
            isLarge ? 'text-[2.25rem] leading-none' : 'text-[1.2rem] leading-none'
          }`}
        >
          DUAL TODO
        </span>
        <span
          aria-hidden="true"
          className={`grid grid-cols-3 w-full ${isLarge ? 'h-[4px] mt-1.5' : 'h-[3px] mt-1'}`}
        >
          <span className="bg-[#FF4D6D]" />
          <span className="bg-[#FACC15]" />
          <span className="bg-[#06B6D4]" />
        </span>
      </span>
    </span>
  );
}
