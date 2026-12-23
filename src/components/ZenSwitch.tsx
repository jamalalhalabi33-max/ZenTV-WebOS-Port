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
      className={`relative inline-flex h-[28px] w-[50px] shrink-0 items-center rounded-full border transition-colors duration-200 ${
        checked
          ? 'border-[#D4AF37] bg-[#D4AF37]'
          : 'border-[#3A3730] bg-[#131210]'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <span
        className={`inline-block h-[20px] w-[20px] rounded-full transition-transform duration-200 ${
          checked
            ? 'translate-x-[25px] bg-[#181715]'
            : 'translate-x-[3px] bg-[#7A7872]'
        }`}
      />
    </span>
  );
};
