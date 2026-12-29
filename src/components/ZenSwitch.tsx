import React from 'react';

interface ZenSwitchProps {
  checked: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}

/**
 * 1:1 Android ZenRiveSwitchView proportions & palette:
 * Outer footprint 54dp x 36dp (3.375rem x 2.25rem), inner track ~48dp x 31dp (3rem x 1.9375rem),
 * ON track #E3B923 + #F4D35E rim + #14120E dark knob, OFF track #282520 + #564F43 rim + #E5DFD3 cream knob.
 */
export const ZenSwitch: React.FC<ZenSwitchProps> = ({
  checked,
  disabled = false,
}) => {
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex h-[2.25rem] w-[3.375rem] shrink-0 items-center rounded-full border-[1.5px] transition-colors duration-200 ${
        checked
          ? 'border-[#F4D35E] bg-[#E3B923]'
          : 'border-[#564F43] bg-[#282520]'
      } ${disabled ? 'opacity-50' : ''}`}
      style={{ transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
    >
      <span
        className={`inline-block h-[1.5rem] w-[1.5rem] rounded-full shadow-sm transition-transform duration-200 ${
          checked
            ? 'translate-x-[1.4375rem] bg-[#14120E]'
            : 'translate-x-[0.25rem] bg-[#E5DFD3]'
        }`}
        style={{ transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
    </span>
  );
};
