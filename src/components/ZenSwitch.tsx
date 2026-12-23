import React from 'react';

interface ZenSwitchProps {
  checked: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export const ZenSwitch: React.FC<ZenSwitchProps> = ({
  checked,
  disabled = false,
}) => {
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex h-[1.5rem] w-[2.75rem] shrink-0 items-center rounded-full border transition-colors duration-200 ${
        checked
          ? 'border-[#D4AF37] bg-[#D4AF37]'
          : 'border-[#3A3730] bg-[#131210]'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <span
        className={`inline-block h-[1.1rem] w-[1.1rem] rounded-full transition-transform duration-200 ${
          checked
            ? 'translate-x-[1.35rem] bg-[#181715]'
            : 'translate-x-[0.18rem] bg-[#7A7872]'
        }`}
      />
    </span>
  );
};
